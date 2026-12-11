"""Behaviour log: the browser (static/track.js) sends batches of events to POST /api/ev; they land in the `ev` table
for ranking models. `python -m app.telemetry summary <uid-prefix>` prints per-video aggregates.

Batch: {"sid": str, "now": client ms, "events": [{"t": client ms, "k": kind, "v": vid|null, "p": pos|null, "d": {...}}]}
Works with sendBeacon (any content type, body parsed as JSON)."""
import asyncio
import json
import math
import re
import sys
import time

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from . import config, db

router = APIRouter()

# kind -> fields in data (documentation; data is stored as sent, size-capped)
KINDS = {
    "boot": "w h dpr phone standalone proxy lang tz conn ua(server)",   # page load
    "pv": "path prev nav from iid req",                                 # page view (nav: load|push|pop|restore); from/iid/req: card clicked
    "leave": "path ms vis_ms max_y max_pct n_imp",                      # page left: dwell + scroll depth
    # a list shown to the user; req joins it to imp/click/quit. surf: feed|search_cat|search_yt|related|showcase|channel|library_*
    "served": "req surf n l=[[vid,pool|source],..] page seed area more how(first|button|scroll) q n_strong status",
    # CARD fields: surf rank row col cols dev vw iid req pool shelf seed area page, plus the policy fields (policy model score
    # pool_score p rand team) when the API sends them. iid = impression id (one per card per render), req = served list id
    "imp": "CARD ms frac",                                              # card >=50% visible >=1 s; ms visible, frac = max share visible
    "skim": "path l=[[vid,surf,rank,ms,iid,req],..]",                   # cards never >=50% visible for 1 s (per page)
    "click": "CARD part imp_ms",                                        # card opened (part: thumb|title|chan|row)
    "menu_open": "CARD",                                                # card menu opened
    "menu": "CARD act on hide_reason",                                  # card menu: listen|later|hide|forget|yt; hide_reason not_interested
    "act": "a on hide_reason x",                                        # page action: like|dislike|later|bg|yt|ts|start_over|subscribe|...
    "setting": "name on",                                               # autonext / autoBg toggles
    "play": "src vis rate ps mode muted vol",                           # playback started/resumed (src: audio|yt)
    "pause": "src vis dur ps",
    "seek": "src from to ps auto",                                      # from -> to (to-from > 0 = skip forward)
    "rate": "from to",
    "buffer": "src ms seek",                                            # waiting -> playing (seek=1: right after a seek)
    "stall": "src",
    "start": "ms auto from iid req",                                    # P.play() -> first 'playing'
    "err": "el code msg net ready vis ahead",                           # media element error
    "play_fail": "el name msg vis",                                     # play() promise rejected
    "ended": "src dur",
    # a playback closed. reason: switch|next|auto_next|close|pagehide|route|to_audio; end_reason: ended|next|next_auto|navigated|
    # closed|error|sleep|tab_closed|to_audio (error/sleep = technical or background stop, not abandonment)
    "quit": "src reason end_reason dur ratio played max wall ended ps buf_ms n_buf start_ms err player mode iid req from",
    "next": "auto prev",                                                # next video started (vid = new one)
    "seg": "src ps bs b=[[b0,b1],..] s=[[t0,t1,hidden?],..] dur",       # played coverage since the last seg
    "mode": "video",                                                    # sound with picture on screen (true) or audio only
    "mini": "a",                                                        # mini player: open|close|expand|play|back|fwd|next|rate|seek
    "bg": "playing path",                                               # page hidden (screen off / app switch)
    "fg": "ms playing was_playing adv pauses",                          # page visible again (adv = media s advanced)
    "cc": "on", "fs": "on", "pip": "on",
    "chat_open": "kind", "chat_send": "kind len sugg", "chat_new": "kind",
}
MAX_BODY = 128 * 1024
MAX_EVENTS = 300
MAX_DATA = 6000
RATE = (6000, 600)   # at most 6000 events per uid per 10 minutes
VID = re.compile(r"^[A-Za-z0-9_-]{11}$")
_rate = {}


def _allow(uid, n):
    now = time.time()
    w = _rate.get(uid)
    if not w or now - w[0] > RATE[1]:
        w = _rate[uid] = [now, 0]
    if w[1] + n > RATE[0]:
        return False
    w[1] += n
    if len(_rate) > 5000:
        for k in [k for k, v in _rate.items() if now - v[0] > RATE[1]]:
            _rate.pop(k, None)
    return True


def _num(x, lo=-1e9, hi=1e12):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    return min(hi, max(lo, x)) if math.isfinite(x) else None


def rows(b, uid, ua, now=None):
    """Validated rows for the ev table from one batch."""
    now = now or time.time()
    sid = str(b.get("sid") or "")[:40]
    cnow = _num(b.get("now"), 0, 1e14)
    off = now - cnow / 1000 if cnow else 0.0   # client clock skew
    if abs(off) > 365 * 86400:
        off = 0.0
    out = []
    for e in (b.get("events") or [])[:MAX_EVENTS]:
        if not isinstance(e, dict):
            continue
        k = e.get("k")
        if k not in KINDS:
            continue
        t = _num(e.get("t"), 0, 1e14)
        ts = t / 1000 + off if t else now
        if not (now - 7 * 86400 < ts < now + 60):
            ts = now
        v = e.get("v")
        v = v if isinstance(v, str) and VID.match(v) else None
        d = e.get("d")
        if k == "boot":
            d = dict(d or {}) if isinstance(d, dict) else {}
            d["ua"] = ua
        ds = json.dumps(d, ensure_ascii=False, separators=(",", ":")) if d not in (None, {}) else None
        if ds and len(ds) > MAX_DATA:
            ds = json.dumps({"_trunc": len(ds)})
        out.append((round(ts, 3), uid, sid, k, v, _num(e.get("p"), 0, 1e6), ds))
    return out


def store(r):
    con = db.connect()
    try:
        with db.tx(con):
            con.executemany("INSERT INTO ev(ts,uid,sid,kind,vid,pos,data) VALUES(?,?,?,?,?,?,?)", r)
    finally:
        con.close()


@router.post("/api/ev")
async def ev(request: Request):
    if not request.cookies.get(config.COOKIE):  # no identity yet (the cookie arrives with the page): drop
        return {"ok": True, "n": 0}
    body = await request.body()
    if len(body) > MAX_BODY:
        return JSONResponse({"error": "too large"}, status_code=413)
    try:
        b = json.loads(body)
    except Exception:
        return JSONResponse({"error": "bad json"}, status_code=400)
    if not isinstance(b, dict):
        return JSONResponse({"error": "bad batch"}, status_code=400)
    uid = request.state.uid
    r = rows(b, uid, (request.headers.get("user-agent") or "")[:200])
    if not r:
        return {"ok": True, "n": 0}
    if not _allow(uid, len(r)):
        return JSONResponse({"error": "rate"}, status_code=429)
    await asyncio.to_thread(store, r)
    return {"ok": True, "n": len(r)}


# ---------------- read side ----------------

def _ranges_len(s):
    return sum(max(0.0, (x[1] or 0) - (x[0] or 0)) for x in s or [] if isinstance(x, list) and len(x) >= 2)


def summary(con, uid, since=0.0):
    """Per-video aggregates for one user: impressions, clicks, playback, coverage of 5 s buckets, seeks, quits."""
    vs = {}
    for r in con.execute("SELECT ts, kind, vid, pos, data FROM ev WHERE uid=? AND ts>=? AND vid IS NOT NULL ORDER BY id",
                         (uid, since)):
        d = db.jload(r["data"], {}) or {}
        a = vs.setdefault(r["vid"], {"vid": r["vid"], "imp": 0, "imp_ms": 0, "click": 0, "play": 0, "played_s": 0.0,
                                     "buckets": {}, "dur": None, "seek_fwd": 0, "seek_back": 0, "skipped_s": 0.0,
                                     "quit": 0, "last_ratio": None, "last_end": None, "ended": 0, "err": 0, "buffer": 0, "hidden_s": 0.0,
                                     "first": r["ts"], "last": r["ts"]})
        a["last"] = r["ts"]
        k = r["kind"]
        if k == "imp":
            a["imp"] += 1
            a["imp_ms"] += int(d.get("ms") or 0)
        elif k == "click":
            a["click"] += 1
        elif k == "play":
            a["play"] += 1
        elif k == "seg":
            bs = d.get("bs") or 5
            a["dur"] = d.get("dur") or a["dur"]
            for x in d.get("s") or []:
                if not (isinstance(x, list) and len(x) >= 2):
                    continue
                a["played_s"] += max(0.0, x[1] - x[0])
                if len(x) > 2 and x[2]:
                    a["hidden_s"] += max(0.0, x[1] - x[0])
            for x in d.get("b") or []:
                if isinstance(x, list) and len(x) == 2:
                    for i in range(int(x[0]), min(int(x[1]), int(x[0]) + 5000) + 1):
                        a["buckets"][i] = a["buckets"].get(i, 0) + 1
            a["bs"] = bs
        elif k == "seek":
            f, t = d.get("from"), d.get("to")
            if isinstance(f, (int, float)) and isinstance(t, (int, float)) and not d.get("auto"):
                if t > f:
                    a["seek_fwd"] += 1
                    a["skipped_s"] += t - f
                else:
                    a["seek_back"] += 1
        elif k == "quit":
            a["quit"] += 1
            a["last_ratio"] = d.get("ratio")
            a["last_end"] = d.get("end_reason") or d.get("reason")
            a["dur"] = d.get("dur") or a["dur"]
        elif k == "ended":
            a["ended"] += 1
        elif k in ("err", "play_fail"):
            a["err"] += 1
        elif k == "buffer":
            a["buffer"] += 1
    out = []
    for a in vs.values():
        bk = a.pop("buckets")
        bs = a.pop("bs", 5)
        nb = math.ceil(a["dur"] / bs) if a["dur"] else None
        a["covered"] = round(len(bk) / nb, 3) if nb else None
        a["replayed_buckets"] = sum(1 for c in bk.values() if c > 1)
        a["played_s"] = round(a["played_s"], 1)
        a["hidden_s"] = round(a["hidden_s"], 1)
        a["skipped_s"] = round(a["skipped_s"], 1)
        a["coverage"] = _bar(bk, nb) if nb else ""
        out.append(a)
    out.sort(key=lambda x: -x["last"])
    return out


def _bar(bk, nb, width=60):
    """Coverage strip: one char per slice of the video. ' ' never played, '.' played once, ':' twice, '#' more."""
    if not nb:
        return ""
    cells = min(width, nb)
    s = ""
    for c in range(cells):
        lo, hi = c * nb // cells, max(c * nb // cells + 1, (c + 1) * nb // cells)
        m = max((bk.get(i, 0) for i in range(lo, hi)), default=0)
        s += " .:#"[min(3, m)]
    return s


def _uid(con, pref):
    r = con.execute("SELECT DISTINCT uid FROM ev WHERE uid LIKE ? LIMIT 2", (pref + "%",)).fetchall()
    if len(r) != 1:
        raise SystemExit(f"uid prefix {pref!r}: {'no match' if not r else 'ambiguous'}")
    return r[0]["uid"]


USAGE = """python -m app.telemetry summary <uid-prefix> [days]   per-video aggregates
python -m app.telemetry tail [uid-prefix] [n]           latest events
python -m app.telemetry kinds [days]                    event counts per kind and user"""


def main(argv):
    if not argv:
        print(USAGE)
        return 2
    con = db.connect()
    cmd = argv[0]
    if cmd == "summary" and len(argv) >= 2:
        uid = _uid(con, argv[1])
        since = time.time() - float(argv[2]) * 86400 if len(argv) > 2 else 0
        titles = {}
        rows_ = summary(con, uid, since)
        if rows_:
            q = ",".join("?" * len(rows_))
            titles = {r["vid"]: r["title"] for r in con.execute(f"SELECT vid,title FROM videos WHERE vid IN ({q})",
                                                               [x["vid"] for x in rows_])}
        print(f"{'vid':11} {'imp':>3} {'clk':>3} {'play':>4} {'played':>7} {'cov':>5} {'rep':>3} {'fwd':>3} {'back':>4} "
              f"{'ratio':>5} {'end':>10} {'err':>3}  title / coverage")
        for a in rows_:
            cov = "-" if a["covered"] is None else f"{a['covered']:.0%}"
            ratio = "-" if not isinstance(a["last_ratio"], (int, float)) else f"{a['last_ratio']:.2f}"
            end = str(a["last_end"] or "-")[:10]
            print(f"{a['vid']:11} {a['imp']:>3} {a['click']:>3} {a['play']:>4} {a['played_s']:>7.0f} {cov:>5} "
                  f"{a['replayed_buckets']:>3} {a['seek_fwd']:>3} {a['seek_back']:>4} {ratio:>5} {end:>10} "
                  f"{a['err']:>3}  {(titles.get(a['vid']) or '')[:60]}")
            if a["coverage"]:
                print(f"{'':68}|{a['coverage']}|")
        return 0
    if cmd == "tail":
        uid = _uid(con, argv[1]) if len(argv) > 1 else None
        n = int(argv[2]) if len(argv) > 2 else 50
        q = "SELECT * FROM ev" + (" WHERE uid=?" if uid else "") + " ORDER BY id DESC LIMIT ?"
        for r in reversed(con.execute(q, ((uid,) if uid else ()) + (n,)).fetchall()):
            print(time.strftime("%m-%d %H:%M:%S", time.localtime(r["ts"])), r["uid"][:8], r["sid"][:6], f"{r['kind']:9}",
                  r["vid"] or "-", "" if r["pos"] is None else f"@{r['pos']:.0f}", r["data"] or "")
        return 0
    if cmd == "kinds":
        since = time.time() - float(argv[1]) * 86400 if len(argv) > 1 else 0
        for r in con.execute("SELECT substr(uid,1,8) u, kind, COUNT(*) n FROM ev WHERE ts>=? GROUP BY u, kind ORDER BY u, n DESC",
                             (since,)):
            print(r["u"], f"{r['kind']:10}", r["n"])
        return 0
    print(USAGE)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
