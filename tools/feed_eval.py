"""Home feed evaluation: variety across refreshes, channel spread, topic coverage, served fatigue.

Runs on a COPY of the DB only:
  T=$(mktemp -d); sqlite3 var/yt.db ".backup $T/yt.db"; ln -s /srv/youtube/var/cache $T/cache; ln -s /srv/youtube/var/models $T/models
  set -a; . /srv/youtube/yt.env; set +a; YT_VAR=$T .venv/bin/python tools/feed_eval.py [--impl old_reco.py]
--impl loads another reco.py (e.g. `git show HEAD~1:app/reco.py`) as app.reco_impl to compare before/after.
"""
import argparse
import importlib.util
import inspect
import itertools
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app import config, db  # noqa: E402

TUNA = "836f52c834e466f0deda8b2c967be184"
LIVE = Path("/srv/youtube/var/yt.db").resolve()


def load_impl(path):
    if not path:
        from app import reco
        return reco
    spec = importlib.util.spec_from_file_location("app.reco_impl", path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules["app.reco_impl"] = mod
    spec.loader.exec_module(mod)
    return mod


def call(reco, con, uid, seed, page=0, log=False, now=None, mode=None):
    params = inspect.signature(reco.build_feed).parameters
    kw = {"page": page, "seed": seed}
    if "log" in params:
        kw["log"] = log
    if "now" in params and now is not None:
        kw["now"] = now
    if "mode" in params and mode:
        kw["mode"] = mode
    t = time.perf_counter()
    d = reco.build_feed(con, uid, **kw)
    return d["items"], (time.perf_counter() - t) * 1000


def watched_topics(con, uid, ix):
    """primary category of every engaged video (in-catalog: card; outside: nearest catalog video)."""
    from app import reco
    rows = con.execute("""SELECT x.vid, x.rating, x.watch_s, v.title, v.channel FROM user_video x LEFT JOIN videos v ON v.vid=x.vid
                          WHERE x.uid=? AND (x.rating>0 OR COALESCE(x.watch_s,0)>=60)""", (uid,)).fetchall()
    cats = {}
    for r in rows:
        if r["vid"] in ix.row:
            m = ix.metas[ix.row[r["vid"]]]
            c = m["cats"][0] if m["cats"] else None
        else:
            s = ix.E @ reco._topic_vec(f"{r['title'] or ''} {r['channel'] or ''}"[:300])
            m = ix.metas[int(s.argmax())]
            c = m["cats"][0] if m["cats"] else None
        if c:
            cats[c] = cats.get(c, 0) + 1
    return cats


def stats(items, ix, wcats):
    k = items[:24]
    chans, cats, areas = {}, set(), set()
    for it in k:
        key = it.get("channel_id") or it.get("channel")
        chans[key] = chans.get(key, 0) + 1
        if it["vid"] in ix.row:
            m = ix.metas[ix.row[it["vid"]]]
            if m["cats"]:
                cats.add(m["cats"][0])
            areas.update(m["areas"][:1])
    covered = set()
    for it in k:
        if it["vid"] in ix.row:
            covered.update(set(ix.metas[ix.row[it["vid"]]]["cats"]) & set(wcats))
    pools = {}
    for it in k:
        pools[it["pool"]] = pools.get(it["pool"], 0) + 1
    top_ch = max(chans.items(), key=lambda kv: kv[1]) if chans else (None, 0)
    return {"max_per_channel": top_ch[1], "top_channel": next((it["channel"] for it in k if (it.get("channel_id") or it.get("channel")) == top_ch[0]), None),
            "distinct_channels": len(chans), "distinct_topics": len(cats), "distinct_areas": len(areas),
            "watched_topics_hit": len(covered), "pools": pools}


def overlap(a, b):
    a, b = {x["vid"] for x in a[:24]}, {x["vid"] for x in b[:24]}
    return len(a & b) / 24


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--uid", default=TUNA)
    ap.add_argument("--impl", help="path to an alternative reco.py")
    ap.add_argument("--n", type=int, default=5)
    ap.add_argument("--mode")
    ap.add_argument("--show", type=int, default=12, help="print the first N cards of the first feed")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    if Path(config.DB_PATH).resolve() == LIVE:
        sys.exit("refusing to run on the live DB: set YT_VAR to a directory holding a copy (see docstring)")
    db.init()
    reco = load_impl(a.impl)
    con = db.connect()
    ix = reco.index()
    from app import reco as cur
    wcats = watched_topics(con, a.uid, cur.index())
    has_log = con.execute("SELECT 1 FROM sqlite_master WHERE name='feed_served'").fetchone()
    mark = con.execute("SELECT COALESCE(MAX(rowid),0) FROM feed_served").fetchone()[0] if has_log else 0
    seeds = [f"eval{i}" for i in range(a.n)]
    call(reco, con, a.uid, "warm", mode=a.mode)  # warm caches (embedding model, index)

    # A) refreshes with different seeds, nothing logged: pure sampling variety
    feeds, ms = [], []
    for s in seeds:
        it, t = call(reco, con, a.uid, s, mode=a.mode)
        feeds.append(it)
        ms.append(t)
    pair = [overlap(x, y) for x, y in itertools.combinations(feeds, 2)]
    per = [stats(f, ix, wcats) for f in feeds]
    # B) consecutive refreshes with the served log on (same day, then +1 day, then +7 days)
    t0 = time.time()
    sim, seen_union, prev = [], set(), None
    for j, (label, dt) in enumerate([("t+0", 0), ("t+10min", 600), ("t+20min", 1200), ("t+1day", 86400), ("t+7days", 7 * 86400)]):
        it, _ = call(reco, con, a.uid, f"sim{j}-{int(t0)}", log=True, now=t0 + dt, mode=a.mode)
        vids = {x["vid"] for x in it[:24]}
        sim.append({"refresh": label, "overlap_prev": round(len(vids & prev) / 24, 3) if prev is not None else None,
                    "overlap_any_earlier": round(len(vids & seen_union) / 24, 3) if seen_union else None})
        seen_union |= vids
        prev = vids
    if has_log:  # the copy keeps no trace of the simulation, so runs stay comparable
        con.execute("DELETE FROM feed_served WHERE rowid>?", (mark,))
    res = {
        "impl": a.impl or "app/reco.py", "uid": a.uid[:8], "mode": a.mode, "ms_per_call": [round(x) for x in ms],
        "watched_topics": len(wcats),
        "refresh_overlap_first24": {"mean": round(sum(pair) / len(pair), 3), "max": round(max(pair), 3)},
        "max_per_channel": max(p["max_per_channel"] for p in per),
        "max_per_channel_feeds": [f"{p['max_per_channel']} ({p['top_channel']})" for p in per],
        "distinct_channels_mean": round(sum(p["distinct_channels"] for p in per) / len(per), 1),
        "distinct_topics_mean": round(sum(p["distinct_topics"] for p in per) / len(per), 1),
        "distinct_areas_mean": round(sum(p["distinct_areas"] for p in per) / len(per), 1),
        "watched_topics_hit_mean": round(sum(p["watched_topics_hit"] for p in per) / len(per), 1),
        "pools_first_feed": per[0]["pools"],
        "served_simulation": sim,
    }
    if a.json:
        print(json.dumps(res, ensure_ascii=False, indent=1))
    else:
        for k, v in res.items():
            print(f"{k:28s} {v}")
    if a.show:
        print("\nfirst feed:")
        for x in feeds[0][:a.show]:
            print(f"  [{x['pool']:9s}] {x['title'][:55]:55s} | {(x['channel'] or '')[:18]:18s} | {x['why']}")


if __name__ == "__main__":
    main()
