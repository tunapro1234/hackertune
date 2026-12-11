"""Recommendation engine: HackerTube-style pool mix, topic-based interest, served-log fatigue.

- Interest is a topic profile, not nearest neighbours of single videos: likes, watch engagement (completion, minutes,
  screen-off listening, returns), saves, profile topics and negatives (hides, dislikes, quick abandons) are spread over
  the 150 HackerTube categories and ~96 embedding clusters. Channel affinity is a separate, capped bonus.
- Every pool is a seeded sample (Gumbel top-k = sampling without replacement from softmax(score/T)), so refreshes
  differ while staying relevant. The mixer interleaves pools by weight, then per slot re-ranks a small window:
  channel decay x0.5 per earlier card (floor 0.25, X 2026) plus a hard cap per page, Steck calibration of the area
  mix toward the user's topic distribution, and MMR spacing on embeddings.
- Explore = Thompson sampling over rarely touched categories (Beta per category from explore impressions/clicks),
  quality >= 7, intro/intermediate first. Two "random" slots per page are drawn from softmax with a logged
  propensity `p` for off-policy evaluation.
- Cards returned to the client are logged in feed_served (req, rank, pool, score, p, policy); later refreshes
  decay them (impression fatigue, YouTube 2016 / X 2026).
"""
import uuid
import re
import json
import math
import threading
import time
import zlib
from collections import Counter
from functools import lru_cache

import numpy as np

from . import config, db, embed
from .ingest_ht import ht_quality

POOLS = {
    "subs": ("Your subscriptions", 0.24),
    "foryou": ("For you", 0.28),
    "cohort": ("Same HN crowd", 0.09),
    "classics": ("Classics", 0.11),
    "gems": ("Hidden gems", 0.09),
    "fresh": ("New favorites", 0.07),
    "explore": ("Explore", 0.07),
    "community": ("From the community", 0.05),
    "random": ("Wildcard", 0.0),  # not mixed by weight: RANDOM_SLOTS per page
}
POLICY = "h2-2026-12"            # ranking policy version, logged with every card
RANDOM_SLOTS = 2                # randomised slots per page (known propensity, for off-policy evaluation)
RANDOM_T, RANDOM_TOP = 0.15, 400  # their softmax temperature over relevance, among the top-400 eligible
MODES = {"explore": 0.7}       # mode -> share of slots for the explore pool

K_CLUSTERS = 96
CAT_W = (0.55, 0.3, 0.15)       # weight of a card's 1st/2nd/3rd category
# signal weights (before time decay); likes stay stronger than any plain watch (max 1.8)
W_LIKE, W_LATER, W_TOPIC, W_ABOUT = 3.0, 0.8, 2.0, 1.0
W_DISLIKE, W_HIDE, W_ABANDON, W_LESS = -3.0, -2.0, -0.5, -2.0
CHANNEL_CAP = 2                 # cards per channel per page
CHANNEL_DECAY, CHANNEL_FLOOR = 0.5, 0.25  # k-th card of a channel in the feed: x0.5^(k-1), floor 0.25
CALIB_L = 0.6                   # Steck calibration weight (KL gain of the page's area mix vs the user's)
EXPLORE_Q = 7.0                 # explore: min quality
CHANNEL_BONUS = 0.12            # max channel affinity bonus (interest is 0..1)
LEVEL_B = {"intro": 0.25, "intermediate": 0.2, "general": 0.1, "advanced": 0.0}
TYPE_B = {"lecture": 0.15, "course": 0.15, "explainer": 0.15, "tutorial": 0.12, "documentary": 0.12, "talk": 0.08,
          "interview": 0.05, "podcast": 0.05, "demo": 0.03, "commentary": 0.0, "other": -0.05, "comedy": -0.15,
          "music": -0.3, "news": -0.3}


def meta_of(r):
    """videos satırı -> öneri motorunun video sözlüğü (Index ve vitrin aynı biçimi kullanır)."""
    card = db.jload(r["card"], {}) or {}
    ht = db.jload(r["ht"], {}) or {}
    ev = db.jload(r["eval"], {}) or {}
    hn = ht.get("hn") or {}
    return {
        "vid": r["vid"], "source": r["source"], "title": r["title"], "channel": r["channel"],
        "channel_id": r["channel_id"], "duration": r["duration"], "upload_date": r["upload_date"],
        "views": r["views"], "quality": r["quality"] if r["quality"] is not None else
        (ht_quality(r["ht_score"]) if r["source"] == "ht" else None),
        "ht_score": r["ht_score"], "hn": hn, "quote": ht.get("quote"), "summary": card.get("summary"),
        "why": card.get("why"), "content_type": card.get("content_type"), "level": card.get("level"),
        "shelf_life": card.get("shelf_life"), "topic": card.get("primary_topic"),
        "cats": [c["id"] for c in card.get("categories") or []],
        "cat_names": [c["name"] for c in card.get("categories") or []],
        "areas": list(dict.fromkeys(c["area"] for c in card.get("categories") or [])),
        "verdict": ev.get("verdict"),
    }


def chan_key(channel, channel_id=None):
    """channel identity across sources (many HN rows lack channel_id, so the name leads)."""
    return (channel or channel_id or "").strip().lower()


def _kmeans(E, k, iters=12, seed=0):
    rng = np.random.default_rng(seed)
    C = E[rng.choice(len(E), k, replace=False)].copy()
    for _ in range(iters):
        a = (E @ C.T).argmax(1)
        for j in range(k):
            m = a == j
            if m.any():
                c = E[m].sum(0)
                C[j] = c / (np.linalg.norm(c) or 1)
    return C


def _soft_member(S, top=3, temp=0.05):
    """similarity to centroids -> sparse soft membership (top-3, softmax)."""
    S = np.atleast_2d(S)
    idx = np.argpartition(-S, top, axis=1)[:, :top]
    v = np.take_along_axis(S, idx, 1) / temp
    v = np.exp(v - v.max(1, keepdims=True))
    v /= v.sum(1, keepdims=True)
    M = np.zeros_like(S, dtype=np.float32)
    np.put_along_axis(M, idx, v.astype(np.float32), 1)
    return M


def _upload_ts(d):
    try:
        return time.mktime(time.strptime(d, "%Y%m%d"))
    except Exception:
        return np.nan


class Index:
    def __init__(self):
        self.lock = threading.Lock()
        self.loaded_at = 0
        self.version = None
        self.load()

    def load(self):
        con = db.connect()
        ids, ht_emb = embed.load_ht()
        ht_row = {v: i for i, v in enumerate(ids)}
        rows = con.execute("""SELECT vid, source, title, channel, channel_id, duration, upload_date, views, card, ht, ht_score, quality,
                              status, emb, eval, triage FROM videos WHERE (source='ht' AND status='ht') OR (source='sub' AND status='evaluated'
                              AND emb IS NOT NULL)""").fetchall()
        vids, metas, embs = [], [], []
        for r in rows:
            if r["source"] == "ht":
                i = ht_row.get(r["vid"])
                if i is None:
                    continue
                e = ht_emb[i]
            else:
                e = np.frombuffer(r["emb"], dtype=np.float32)
            metas.append(meta_of(r))
            vids.append(r["vid"])
            embs.append(e)
        rel = {r["vid"]: json.loads(r["related"]) for r in con.execute("SELECT vid, related FROM related")}
        E = np.vstack(embs).astype(np.float32)
        topics = self._topics(metas, E)
        with self.lock:
            self.vids, self.metas = vids, metas
            self.row = {v: i for i, v in enumerate(vids)}
            self.E = E
            self.related = rel
            self.quality = np.array([m["quality"] or 0 for m in metas], dtype=np.float32)
            self.is_ht = np.array([m["source"] == "ht" for m in metas])
            self.news = np.array([m["shelf_life"] == "news" for m in metas])
            self.__dict__.update(topics)
            self._area_mask, self._proj = {}, {}
            self.loaded_at = self.built_at = time.time()
            self.version = db.kv_get(con, "emb_version")

    @staticmethod
    def _topics(metas, E):
        """category matrix, embedding clusters and per-video arrays used by build_feed."""
        N = len(metas)
        names = {}
        for m in metas:
            for c, n in zip(m["cats"], m["cat_names"]):
                names.setdefault(c, n)
        cat_ids = sorted(names)
        cix = {c: j for j, c in enumerate(cat_ids)}
        C = np.zeros((N, len(cat_ids)), dtype=np.float32)
        prim = np.full(N, -1, dtype=np.int32)
        for i, m in enumerate(metas):
            for k, c in enumerate(m["cats"][:3]):
                C[i, cix[c]] += CAT_W[k]
            if m["cats"]:
                prim[i] = cix[m["cats"][0]]
        C /= np.maximum(C.sum(1, keepdims=True), 1e-6)
        cent = _kmeans(E, min(K_CLUSTERS, N))
        M = _soft_member(E @ cent.T)
        hard = M.argmax(1)
        clu_label = []
        for k in range(len(cent)):
            p = prim[(hard == k) & (prim >= 0)]
            clu_label.append(names[cat_ids[np.bincount(p).argmax()]] if len(p) else "this topic")
        try:
            tax = json.load(open(config.DATA / "taxonomy.json"))["areas"]
            c2a = {c["id"]: a["id"] for a in tax for c in a["categories"]}
        except Exception:
            c2a = {}
        area_ids = sorted(set(c2a.get(c, c) for c in cat_ids))
        aix = {a: j for j, a in enumerate(area_ids)}
        cat_area = np.zeros((len(cat_ids), len(area_ids)), np.float32)
        for j, c in enumerate(cat_ids):
            cat_area[j, aix[c2a.get(c, c)]] = 1
        catcent = C.T @ E
        catcent /= np.maximum(np.linalg.norm(catcent, axis=1, keepdims=True), 1e-6)
        ckeys = [chan_key(m["channel"], m["channel_id"]) for m in metas]
        code = {}
        chan = np.array([code.setdefault(k, len(code)) for k in ckeys], dtype=np.int32)
        hn = [m["hn"] or {} for m in metas]
        return {
            "cat_ids": cat_ids, "cat_names": [names[c] for c in cat_ids], "C": C, "prim": prim,
            "cat_area": cat_area, "Ar": C @ cat_area, "area_prior": (C @ cat_area).mean(0),
            "cent": cent, "M": M, "clu_label": clu_label, "catcent": catcent,
            "chan": chan, "chan_code": code,
            "hs": np.array([m["ht_score"] or 0 for m in metas], dtype=np.float32),
            "recs": np.array([h.get("recommenders", 0) or 0 for h in hn], dtype=np.float32),
            "strong": np.array([h.get("strong_recs", 0) or 0 for h in hn], dtype=np.float32),
            "first": np.array([h.get("first_year") or 0 for h in hn], dtype=np.int32),
            "beginner": np.array([m["level"] in ("intro", "intermediate") for m in metas]),
            "level_b": np.array([LEVEL_B.get(m["level"], 0.05) for m in metas], dtype=np.float32),
            "type_b": np.array([TYPE_B.get(m["content_type"], 0.0) for m in metas], dtype=np.float32),
            "dur": np.array([m["duration"] or 0 for m in metas], dtype=np.float32),
            "uploaded": np.array([_upload_ts(m["upload_date"]) if m["upload_date"] else np.nan for m in metas]),
            "chan_id": np.array([m["channel_id"] or "" for m in metas], dtype=object),
        }

    def area_mask(self, area):
        m = self._area_mask.get(area)
        if m is None:
            m = np.array([area in x["areas"] for x in self.metas])
            if len(self._area_mask) < 64:
                self._area_mask[area] = m
        return m

    def project_text(self, text):
        """free text (a title outside the catalog, a profile topic) -> (embedding, category vector, cluster membership)."""
        if text not in self._proj:
            e = _topic_vec(text)
            self._proj[text] = (e, *self.project(e))
        return self._proj[text]

    def project(self, e):
        """an embedding outside the catalog -> (category vector, cluster membership) via its nearest catalog videos."""
        s = self.E @ e
        top = np.argpartition(-s, 10)[:10]
        w = np.exp((s[top] - s[top].max()) / 0.05)
        w /= w.sum()
        return w @ self.C[top], _soft_member(self.cent @ e)[0]

    def maybe_reload(self):
        if time.time() - self.loaded_at < 20:
            return
        con = db.connect()
        v = db.kv_get(con, "emb_version")
        if v != self.version or time.time() - self.built_at > 600:  # süre/silinme bilgisi yavaşça dolduğu için 10 dk'da bir
            self.load()
        else:
            self.loaded_at = time.time()


_index = None
_ilock = threading.Lock()


def index():
    global _index
    with _ilock:
        if _index is None:
            _index = Index()
    _index.maybe_reload()
    return _index


@lru_cache(maxsize=4096)
def _topic_vec(text):
    return embed.embed([text])[0]


def _decay(age_s, half_days, floor=0.0):
    return max(floor, 0.5 ** (max(0.0, age_s) / 86400 / half_days))


def user_ctx(con, uid, now=None):
    """user state + `events`: signed, time-decayed interest signals (likes, watches, saves, hides, abandons)."""
    from .pipeline import get_profile
    now = now or time.time()
    prof = get_profile(con, uid)
    uv = con.execute("""SELECT x.vid, x.rating, x.later, x.hidden, x.watched_at, x.seen_at, x.watch_s, x.dur, x.rated_at,
                        x.later_at, x.fit, x.fit_reason, v.title, v.channel, v.channel_id, v.duration
                        FROM user_video x LEFT JOIN videos v ON v.vid=x.vid WHERE x.uid=? ORDER BY COALESCE(x.rated_at, 0)""",
                     (uid,)).fetchall()
    ws = {r["vid"]: r for r in con.execute("""SELECT vid, SUM(seconds) s, COUNT(DISTINCT CAST(started_at/86400 AS INT)) days
                                              FROM watch WHERE uid=? GROUP BY vid""", (uid,))}
    chans = {r["channel_id"] for r in con.execute("SELECT channel_id FROM user_channels WHERE uid=?", (uid,))}
    ctx = {"profile": prof, "channels": chans, "liked": [], "disliked": [], "seen": set(), "fit": {}, "later": set(),
           "events": []}
    ev = ctx["events"]
    for r in uv:
        base = {"vid": r["vid"], "title": r["title"] or "", "channel": chan_key(r["channel"], r["channel_id"]),
                "text": f"{r['title'] or ''} {r['channel'] or ''}"}
        if r["rating"] > 0:
            ctx["liked"].append(r["vid"])
            ev.append(base | {"kind": "like", "w": W_LIKE * _decay(now - (r["rated_at"] or now), 120, 0.4)})
        if r["rating"] < 0:
            ctx["disliked"].append(r["vid"])
            ev.append(base | {"kind": "dislike", "w": W_DISLIKE * _decay(now - (r["rated_at"] or now), 180, 0.5)})
        if r["hidden"] and r["rating"] >= 0:
            ev.append(base | {"kind": "hide", "w": W_HIDE})
        if r["watched_at"] or r["seen_at"] or r["hidden"] or r["rating"] < 0:
            ctx["seen"].add(r["vid"])
        if r["later"]:
            ctx["later"].add(r["vid"])
            if r["rating"] <= 0:
                ev.append(base | {"kind": "later", "w": W_LATER * _decay(now - (r["later_at"] or now), 60, 0.3)})
        if r["fit"] is not None and r["fit"] >= 0:
            ctx["fit"][r["vid"]] = (r["fit"], r["fit_reason"])
        # watching: seconds include screen-off/background listening at full weight
        w = ws.get(r["vid"])
        secs = max(r["watch_s"] or 0, (w["s"] if w else 0) or 0)
        if not secs or r["hidden"] or r["rating"] < 0:
            continue
        dur = r["dur"] or r["duration"]
        comp = min(1.0, secs / dur) if dur else min(1.0, secs / 600)
        last = r["seen_at"] or r["watched_at"] or now
        if secs >= 60 or comp >= 0.3:
            eng = 0.8 * min(1.0, comp / 0.5) + 0.7 * min(1.0, secs / 900) + (0.3 if w and w["days"] >= 2 else 0)
            ev.append(base | {"kind": "watch", "w": max(0.3, eng) * _decay(now - last, 30, 0.25), "secs": secs})
        elif comp < 0.15 and now - last > 1800:  # quick abandon (not a session still in progress)
            ev.append(base | {"kind": "abandon", "w": W_ABANDON * _decay(now - last, 30)})
    return ctx


def _signals(ix, ctx):
    """events + profile topics -> topic interest model.
    Returns dict with per-video `interest` (0..1), `topic_pen`, `aversion` (embedding), channel bonus and why labels."""
    prof = ctx["profile"]
    items = []  # (w, kind, label, title, channel, cvec, mvec, emb)
    for e in ctx["events"]:
        if e["vid"] in ix.row:
            i = ix.row[e["vid"]]
            emb, cv, mv = ix.E[i], ix.C[i], ix.M[i]
        else:
            emb, cv, mv = ix.project_text(e["text"][:300])
        items.append((e["w"], e["kind"], None, e["title"], e["channel"], cv, mv, emb))
    for t in prof.get("more") or []:
        emb, cv, mv = ix.project_text(t)
        items.append((W_TOPIC, "topic", t, None, None, cv, mv, emb))
    about = (prof.get("about") or "").strip()
    if about:
        emb, cv, mv = ix.project_text(about[:500])
        items.append((W_ABOUT, "about", "your profile", None, None, cv, mv, emb))
    for t in prof.get("less") or []:
        emb, cv, mv = ix.project_text(t)
        items.append((W_LESS, "less", t, None, None, cv, mv, emb))

    ncat, K = ix.C.shape[1], ix.M.shape[1]
    A, B = np.zeros(ncat, np.float32), np.zeros(K, np.float32)
    chw = {}
    # why bookkeeping: per category/cluster, contribution by kind + counts + a title/topic to quote
    by_kind_c = {}
    by_kind_k = {}
    u = np.zeros(ix.E.shape[1], np.float32)
    neg_emb, neg_lab = [], []
    pos_emb, pos_lab = [], []  # positive items, quoted by `why` when one of them is really close to the card
    for w, kind, lab, title, ch, cv, mv, emb in items:
        A += w * cv
        B += w * mv
        if ch:
            chw[ch] = chw.get(ch, 0.0) + w
        if w > 0:
            u += w * emb
            pos_emb.append(emb)
            pos_lab.append(lab or title or "")
            for store, vec in ((by_kind_c, cv), (by_kind_k, mv)):
                j = int(vec.argmax())
                d = store.setdefault(j, {}).setdefault(kind, {"w": 0.0, "n": 0, "items": []})
                d["w"] += w * float(vec[j])
                d["n"] += 1
                d["items"].append(len(pos_emb) - 1)
        elif kind in ("dislike", "hide", "less"):
            neg_emb.append(emb)
            neg_lab.append(lab or title)
    pos_a, pos_b = np.clip(A, 0, None), np.clip(B, 0, None)
    sc_a, sc_b = max(pos_a.max(), 1.0), max(pos_b.max(), 1.0)
    a, b = np.sqrt(pos_a / sc_a), np.sqrt(pos_b / sc_b)  # sqrt flattens: one heavy topic must not own the feed
    na, nb = np.clip(-A / max(sc_a, 3.0), 0, 1), np.clip(-B / max(sc_b, 3.0), 0, 1)
    cat_part, clu_part = ix.C @ a, ix.M @ b
    interest = 0.5 * cat_part + 0.5 * clu_part
    topic_pen = 0.3 * (0.5 * (ix.C @ na) + 0.5 * (ix.M @ nb))
    N = len(ix.vids)
    aversion, best_neg = np.zeros(N, np.float32), np.full(N, -1)
    if neg_emb:
        S = ix.E @ np.vstack(neg_emb).T
        best_neg = S.argmax(1)
        aversion = np.clip((S.max(1) - 0.62) / 0.18, 0, 1)
    chb = np.zeros(len(ix.chan_code), np.float32)
    for k, v in chw.items():
        if k in ix.chan_code:
            chb[ix.chan_code[k]] = CHANNEL_BONUS * float(np.clip(v / 3.0, -1, 1))
    nu = np.linalg.norm(u)
    area_p = pos_a @ ix.cat_area
    area_p = 0.8 * area_p / area_p.sum() + 0.2 * ix.area_prior if area_p.sum() > 0 else ix.area_prior
    return {"pos_emb": np.vstack(pos_emb) if pos_emb else None, "pos_lab": pos_lab, "area_p": area_p,
            "pos_cat": pos_a,"interest": interest.astype(np.float32), "a": a, "b": b, "topic_pen": topic_pen, "aversion": aversion,
            "best_neg": best_neg, "neg_lab": neg_lab, "chb": chb[ix.chan], "u": u / nu if nu else None,
            "by_cat": by_kind_c, "by_clu": by_kind_k, "has_pos": bool(nu)}


def _why_label(info, name, sig, e):
    """{kind: {w, n, items}} of one category/cluster -> a human reason; quotes the closest source item only if it
    is genuinely similar to the card (e = card embedding)."""
    kind = max(info, key=lambda k: info[k]["w"])
    d = info[kind]
    n = d["n"]
    sims = sig["pos_emb"][d["items"]] @ e
    j = int(sims.argmax())
    lab = sig["pos_lab"][d["items"][j]][:60]
    close = sims[j] >= 0.72  # bge-small: random pairs reach ~0.69 at p99
    if kind == "topic":
        return f"Close to your interest: “{lab}”"
    if kind == "about":
        return f"Matches your profile: {name}"
    verb = {"like": "liked", "later": "saved"}.get(kind, "watched")
    if n == 1:
        return f"Because you {verb} “{lab}”" if close else f"Because you {verb} a video on {name}"
    return f"Because you {verb} {n} videos on {name}"


def _why_interest(ix, sig, i):
    cc = ix.C[i] * sig["a"]
    kc = ix.M[i] * sig["b"]
    c, k = int(cc.argmax()), int(kc.argmax())
    e = ix.E[i]
    if sig["by_cat"].get(c) and cc[c] >= 0.6 * kc[k]:
        return _why_label(sig["by_cat"][c], ix.cat_names[c], sig, e)
    if sig["by_clu"].get(k):
        return _why_label(sig["by_clu"][k], ix.clu_label[k], sig, e)
    for j in np.argsort(-cc)[:3]:
        if sig["by_cat"].get(int(j)):
            return _why_label(sig["by_cat"][int(j)], ix.cat_names[int(j)], sig, e)
    return "Close to topics you watch"


def _served(con, uid, seed, now, ix):
    """impressions from other feed sessions, last 30 days ->
    fat: score penalty (same day 0.6 + decaying count, half-life 4 days, capped: never a permanent ban),
    drop: served in >= 2 other sessions in the last 24 h without a click (X 2026 previously-served filter),
    explore: {category: impressions} of explore cards (Thompson failures)."""
    N = len(ix.vids)
    fat, acc, n24 = np.zeros(N, np.float32), np.zeros(N, np.float32), np.zeros(N, np.int32)
    recent = np.zeros(N, bool)
    explore = {}
    try:
        # same seed within 2 h = the session being paged now (no fatigue, pages stay consistent)
        rows = con.execute("""SELECT vid, MAX(ts) ts, MIN(rank) rank, MAX(pool='explore') ex FROM feed_served
                              WHERE uid=? AND ts>? AND ts<=? AND NOT (seed=? AND ts>?) GROUP BY vid, seed""",
                           (uid, now - 30 * 86400, now, seed or "", now - 7200)).fetchall()
    except Exception:  # table missing on an old DB
        return fat, np.zeros(N, bool), explore, set()
    ex_vids = set()
    for r in rows:
        i = ix.row.get(r["vid"])
        if i is None:
            continue
        age = now - r["ts"]
        acc[i] += (1.0 if r["rank"] < 24 else 0.6) * 0.5 ** (age / 86400 / 4)
        if age < 18 * 3600:
            recent[i] = True
        if age < 86400:
            n24[i] += 1
        if r["ex"] and ix.prim[i] >= 0:
            c = int(ix.prim[i])
            explore[c] = explore.get(c, 0) + 1
            ex_vids.add(r["vid"])
    fat = np.minimum(0.45, 0.12 * acc) + 0.6 * recent
    return fat, n24 >= 2, explore, ex_vids


def _rng(uid, seed, name):
    return np.random.default_rng(zlib.crc32(f"{uid}:{seed}:{name}".encode()))


def _gumbel(cand, s, T, rng):
    """cand ordered by a sample without replacement from softmax(s / T)."""
    if not len(cand):
        return cand
    return cand[np.argsort(-(s[cand] / T + rng.gumbel(size=len(cand))))]


def log_served(con, uid, seed, req, items, start, now=None):
    now = now or time.time()
    rows = [(uid, it["vid"], now, it.get("pool"), start + j, seed or "", req, it.get("score"), it.get("p"), POLICY)
            for j, it in enumerate(items)]
    try:
        with db.tx(con):
            con.executemany("INSERT INTO feed_served(uid,vid,ts,pool,rank,seed,req,score,p,policy) VALUES(?,?,?,?,?,?,?,?,?,?)",
                            rows)
    except Exception:
        pass  # the feed never fails on logging


def _kl(p, q):
    return float((p * np.log(p / q)).sum())


def build_feed(con, uid, page=0, seed=None, area=None, per_page=24, mode=None, log=False, now=None):
    """Home feed page. mode='explore' gives most slots to the explore pool. log=True records the returned cards in
    feed_served (only the web endpoint logs; internal callers like the chat steering preview do not)."""
    ix = index()
    now = now or time.time()
    mode = mode if mode in MODES else None
    ctx = user_ctx(con, uid, now)
    prof = ctx["profile"]
    prefs = prof.get("prefs") or {}
    N = len(ix.vids)
    sig = _signals(ix, ctx)
    interest, aversion = sig["interest"], sig["aversion"]

    ok = np.ones(N, dtype=bool)
    for v in ctx["seen"]:
        if v in ix.row:
            ok[ix.row[v]] = False
    if prefs.get("hide_news", True):
        ok &= ~ix.news
    ok &= aversion < 0.8
    maxm = prefs.get("max_minutes")
    if maxm:
        ok &= ~(ix.dur > maxm * 60)
    if area:
        ok &= ix.area_mask(area)
    # sub videoları: yalnız kendi kanalların (subs) ya da topluluk eşiğini geçenler (community)
    mine = np.array([c in ctx["channels"] for c in ix.chan_id]) if ctx["channels"] else np.zeros(N, bool)
    ok &= ix.is_ht | mine | (ix.quality >= config.COMMUNITY_THRESHOLD)
    ok &= ix.is_ht | (ix.quality >= config.QUALITY_THRESHOLD)  # eşiği geçmeyen abonelik videosu akışa girmez

    fat, drop, ex_imp, ex_vids = _served(con, uid, seed, now, ix)
    ok &= ~drop
    pen = 0.35 * aversion + sig["topic_pen"]
    q01 = np.clip((ix.quality - 3) / 7, 0, 1)
    boost = 0.45 * interest + sig["chb"] - pen - fat          # added to quality-driven pools
    rel = 0.55 * interest + 0.25 * q01 + sig["chb"] - pen - fat
    hs = ix.hs
    pools = {}  # name -> (ordered candidate indices, why(i), score array)

    def sample(name, mask, s, T, why, limit=400):
        cand = np.nonzero(ok & mask)[0]
        if len(cand) > limit:
            cand = cand[np.argpartition(-s[cand], limit)[:limit]]
        pools[name] = (_gumbel(cand, s, T, _rng(uid, seed, name)), why, s)

    # 1) subscriptions
    if mine.any():
        fit = np.array([ctx["fit"][v][0] / 10 if v in ctx["fit"] else np.nan for v in ix.vids], dtype=np.float32)
        fit = np.where(np.isnan(fit), q01, fit)
        days = (now - ix.uploaded) / 86400
        rec = np.where(days < 14, 0.3, np.where(days < 60, 0.16, np.where(days < 365, 0.06, 0.0)))
        rec = np.nan_to_num(rec).astype(np.float32)

        def why_sub(i):
            m = ix.metas[i]
            f = ctx["fit"].get(m["vid"])
            if f and f[1]:
                return f"quality {m['quality']:.1f} · fit for you {f[0]:.0f}/10 — {f[1]}"
            if m["source"] == "sub":
                return f"agent score {m['quality']:.1f}/10 — {m['verdict'] or ''}"
            return f"{m['channel']} · also recommended on HN in {m['hn'].get('rec_months', 0)} different months"
        sample("subs", mine, 0.3 * q01 + 0.4 * fit + rec + boost, 0.07, why_sub)

    # 2) for you: topic interest
    if sig["has_pos"]:
        sample("foryou", (interest > 0.15) & (ix.is_ht | (ix.quality >= config.COMMUNITY_THRESHOLD) | mine), rel, 0.06,
               lambda i: _why_interest(ix, sig, i))

    # 3) same HN crowd: related lists of liked and well-watched videos
    agg, src = {}, {}
    for e in ctx["events"]:
        if e["w"] >= 1.0:
            for r in ix.related.get(e["vid"], [])[:20]:
                j = ix.row.get(r["vid"])
                if j is not None:
                    agg[j] = agg.get(j, 0.0) + r["shared_recommenders"] * e["w"]
                    src.setdefault(j, e["title"])
    if agg:
        coh = np.zeros(N, np.float32)
        for j, v in agg.items():
            coh[j] = 0.12 * math.log1p(v)
        sample("cohort", coh > 0, coh + 0.2 * q01 + boost, 0.08,
               lambda i: f"People who recommended “{src[i][:50]}” also recommended this")

    # 4) HN shelves
    sample("classics", ix.is_ht & (hs >= 9), 0.25 * np.minimum(1, (hs - 9) / 10) + boost, 0.08,
           lambda i: f"Recommended on HN by {ix.metas[i]['hn'].get('recommenders')} people "
                     f"in {ix.metas[i]['hn'].get('rec_months')} different months")
    sample("gems", ix.is_ht & (hs >= 3.5) & (hs < 9) & (ix.recs <= 7) & (ix.strong >= 2),
           0.2 * np.minimum(ix.strong, 5) / 5 + boost, 0.08,
           lambda i: f"Recommended by {ix.metas[i]['hn'].get('recommenders')} people, "
                     f"{ix.metas[i]['hn'].get('strong_recs')} of them enthusiastically")
    sample("fresh", ix.is_ht & (ix.first >= 2024) & (hs >= 3), 0.15 * np.minimum(1, hs / 10) + boost, 0.08,
           lambda i: f"Recommended on HN since {ix.metas[i]['hn'].get('first_year')}")
    # 5) community: high-scoring videos from other users' subscriptions
    sample("community", ~ix.is_ht & ~mine & (ix.quality >= config.COMMUNITY_THRESHOLD), 0.3 * q01 + boost, 0.08,
           lambda i: f"From another user's subscriptions, agent score {ix.quality[i]:.1f}/10")

    # 6) explore: Thompson sampling over categories the user rarely touches; quality >= 7, intro/intermediate first
    a = sig["a"]
    nov = 1 - a
    if sig["u"] is not None:
        nov = nov * np.clip((0.85 - ix.catcent @ sig["u"]) / 0.3, 0, 1)
    edu = 0.3 * q01 + 0.2 * np.minimum(ix.strong, 5) / 5 + ix.level_b + ix.type_b - pen - fat
    base = ok & (ix.prim >= 0) & (ix.quality >= EXPLORE_Q) & (interest < 0.35) & (nov[np.maximum(ix.prim, 0)] >= 0.3) \
        & (fat < 0.6)  # explore arms are thin: never repeat a card shown in the last 18 h
    tier1 = base & ix.beginner
    tier2 = base & ~ix.beginner & (ix.type_b >= 0.08) & (ix.level_b > 0)  # general-level lectures/explainers: fallback
    erng = _rng(uid, seed, "explore")
    # Beta(1 + clicks, 1 + 0.5 * unclicked impressions) per category
    hits = {}
    for e in ctx["events"]:
        if e["vid"] in ex_vids and e["w"] > 0 and e["vid"] in ix.row:
            c = int(ix.prim[ix.row[e["vid"]]])
            hits[c] = hits.get(c, 0) + 1
    cats = np.nonzero(nov >= 0.3)[0]
    theta = np.array([erng.beta(1 + hits.get(int(c), 0), 1 + 0.5 * max(0, ex_imp.get(int(c), 0) - hits.get(int(c), 0)))
                      for c in cats])
    cats = cats[np.argsort(-theta)]
    per_cat = 3 if mode == "explore" else 1
    ex = []
    for tier in (tier1, tier2):
        by_cat = {}
        for i in _gumbel(np.nonzero(tier)[0], edu, 0.12, erng):
            lst = by_cat.setdefault(int(ix.prim[i]), [])
            if len(lst) < per_cat:
                lst.append(i)
        ex += [by_cat[int(c)][r] for r in range(per_cat) for c in cats if len(by_cat.get(int(c), [])) > r]
    pools["explore"] = (np.array(ex, dtype=np.int64),
                        lambda i: f"New field for you: {ix.cat_names[ix.prim[i]]}"
                                  + (" · beginner-friendly" if ix.metas[i]["level"] == "intro" else ""), edu)

    # mix: smooth weighted round-robin of pools; each slot re-ranks a small window of the chosen pool
    mix = prefs.get("mix") or {}
    weights = {k: w * float(mix.get(k, 1.0)) for k, (_, w) in POOLS.items() if k in pools and len(pools[k][0])}
    if "subs" in weights:  # a pool can't hold a big share it can't fill with different channels (1 sub = ~1 card/page)
        weights["subs"] *= min(1.0, len(set(ix.chan[pools["subs"][0]].tolist())) / 6)
    weights = {k: w for k, w in weights.items() if w > 0}
    if mode in MODES and "explore" in weights:
        rest = sum(w for k, w in weights.items() if k != "explore") or 1
        share = MODES[mode]
        weights = {k: (share if k == "explore" else (1 - share) * w / rest) for k, w in weights.items()}
    out = []
    cur = {k: 0.0 for k in weights}
    ptr = {k: 0 for k in weights}
    need = (page + 1) * per_page
    blocked, relax, pg, recent = set(), False, -1, []
    chan_log = np.log([1.0, CHANNEL_DECAY, max(CHANNEL_FLOOR, CHANNEL_DECAY ** 2)])  # 0, 1, 2+ earlier cards
    pc_n = np.zeros(len(ix.cat_ids) + 1, np.float32)  # primary-category counts on the page (index -1 = none)
    kl_now = [0.0]
    area_p = sig["area_p"]
    area_q = np.zeros_like(area_p)
    rand_rng = _rng(uid, seed, "random")
    rand_slots = set()
    used_m = np.zeros(N, bool)
    chan_n = np.zeros(len(ix.chan_code), np.int32)  # cards per channel on the current page
    feed_n = np.zeros(len(ix.chan_code), np.int32)  # ... in the whole feed so far (decay)

    def window_scores(c):
        """channel decay (log x0.5^n, floor 0.25) + Steck calibration gain + MMR spacing for candidates c."""
        s = chan_log[np.minimum(feed_n[ix.chan[c]], 2)]
        tot = area_q.sum()
        if tot > 0:
            q1 = 0.99 * (area_q + ix.Ar[c]) / (tot + 1) + 0.01 * area_p  # Ar rows sum to 1
            s += CALIB_L * (kl_now[0] - (area_p * np.log(area_p / q1)).sum(1))
        if recent:
            s -= 1.2 * np.maximum(0.0, (ix.E[c] @ ix.E[recent[-3:]].T).max(1) - 0.45)
            s -= 0.08 * pc_n[ix.prim[c]]
        return s

    def pick(k):
        """best of the next few unused, under-cap candidates of pool k. Returns (index | None, exhausted)."""
        lst = pools[k][0]
        while ptr[k] < len(lst) and used_m[lst[ptr[k]]]:
            ptr[k] += 1
        if ptr[k] >= len(lst):
            return None, True
        win = []
        for j in range(ptr[k], len(lst)):
            i = lst[j]
            if used_m[i] or (not relax and chan_n[ix.chan[i]] >= CHANNEL_CAP):
                continue
            win.append(i)
            if len(win) >= 6:
                break
        if not win:
            return None, False
        c = np.array(win)
        return int(c[np.argmax(window_scores(c) - 0.06 * np.arange(len(c)))]), False

    def pick_random():
        """softmax(rel / RANDOM_T) over every eligible, unused, under-cap video; returns (index, propensity)."""
        cand = np.nonzero(ok & ~used_m & (chan_n[ix.chan] < CHANNEL_CAP))[0]
        if not len(cand):
            return None, None
        if len(cand) > RANDOM_TOP:
            cand = cand[np.argpartition(-rel[cand], RANDOM_TOP)[:RANDOM_TOP]]
        w = np.exp((rel[cand] - rel[cand].max()) / RANDOM_T)
        w /= w.sum()
        j = rand_rng.choice(len(cand), p=w)
        return int(cand[j]), float(w[j])

    def add(i, k, why, score, p=None):
        used_m[i] = True
        chan_n[ix.chan[i]] += 1
        feed_n[ix.chan[i]] += 1
        recent.append(i)
        pc_n[ix.prim[i]] += 1
        if k not in ("explore", "random"):  # deliberate off-profile picks don't count toward calibration
            area_q[:] += ix.Ar[i]
            kl_now[0] = _kl(area_p, 0.99 * area_q / area_q.sum() + 0.01 * area_p)
        if aversion[i] > 0.3 and sig["best_neg"][i] >= 0:
            why += " (note: a bit like “" + str(sig["neg_lab"][sig["best_neg"][i]])[:40] + "”)"
        out.append(card_out(ix.metas[i], pool=k, why=why, later=ix.vids[i] in ctx["later"])
                   | {"score": round(float(score), 4), "p": p, "policy": POLICY})

    while len(out) < need and weights:
        if len(out) // per_page != pg:
            pg, blocked, relax = len(out) // per_page, set(), False
            pc_n[:] = 0
            area_q[:] = 0
            chan_n[:] = 0
            n_rand = 0 if mode else RANDOM_SLOTS
            rand_slots = {pg * per_page + int(x) for x in rand_rng.choice(np.arange(3, per_page), n_rand, replace=False)}
        if len(out) in rand_slots:
            i, p = pick_random()
            if i is not None:
                add(i, "random", "Wildcard: a random pick so the feed keeps learning", rel[i], p)
                continue
        avail = [k for k in weights if k not in blocked]
        if not avail:
            if relax:
                break
            relax, blocked = True, set()  # every pool is capped out on this page: allow repeats of channels
            continue
        total = sum(weights[k] for k in avail)
        for k in avail:
            cur[k] += weights[k]
        k = max(avail, key=cur.get)
        cur[k] -= total
        i, done = pick(k)
        if i is None:
            if done:
                weights.pop(k)
                cur.pop(k)
            else:
                blocked.add(k)
            continue
        add(i, k, pools[k][1](i), pools[k][2][i])
    items = out[page * per_page:need]
    req = uuid.uuid4().hex[:16]
    for it in items:
        it["req"] = req
    if log and items:
        log_served(con, uid, seed, req, items, page * per_page, now)
    return {"items": items, "more": len(out) >= need, "req": req, "policy": POLICY, "mode": mode,
            "pools": {k: POOLS[k][0] for k in pools if len(pools[k][0])}}


def card_out(m, pool=None, why=None, later=False):
    return {"vid": m["vid"], "title": m["title"], "channel": m["channel"], "channel_id": m.get("channel_id"),
            "duration": m["duration"],
            "quality": round(m["quality"], 1) if m["quality"] is not None else None, "source": m["source"],
            "summary": m["summary"], "type": m["content_type"], "topic": m["topic"],
            "pool": pool, "pool_name": POOLS.get(pool, ("",))[0] if pool else None, "why": why,
            "recs": (m["hn"] or {}).get("recommenders"), "hn_first": (m["hn"] or {}).get("first_year"),
            "later": later, "upload_date": m["upload_date"], "views": m.get("views")}


def search(con, uid, q, k=40):
    """Catalog search. Each item gets `strong`: a text match (whole query, or every word, in the title/channel) or a high
    embedding score. Weak hits are only loosely related (names like "artem kirsanov" land on random talks at ~0.6)."""
    ix = index()
    qv = _topic_vec(q.strip()[:300])
    s = ix.E @ qv
    ql = q.lower().strip()
    words = [w for w in re.findall(r"\w+", ql) if len(w) > 1]

    def text_hit(m):
        hay = f"{m['title'] or ''} {m['channel'] or ''}".lower()
        return bool(ql) and (ql in hay or (words and all(w in hay for w in words)))

    hits = np.array([text_hit(m) for m in ix.metas])
    total = s + hits * 0.15 + ix.quality * 0.01
    top = np.argsort(-total)[:k]
    return [card_out(ix.metas[i], why=f"Search match {s[i]:.2f}") | {"strong": bool(hits[i] or s[i] >= 0.70)} for i in top]


def similar_text(text, k=10, exclude=()):
    """Catalog videos close to a free text (title of a video outside the catalog)."""
    ix = index()
    s = ix.E @ _topic_vec(text[:300])
    return [card_out(ix.metas[i], why=f"Similar on HackerTune {s[i]:.2f}") for i in np.argsort(-s)[:k + len(exclude)]
            if ix.vids[i] not in exclude and not ix.news[i]][:k]


def similar(vid, k=8):
    ix = index()
    out = []
    if vid in ix.related:
        for r in ix.related[vid][:6]:
            if r["vid"] in ix.row:
                out.append(card_out(ix.metas[ix.row[r["vid"]]], why=f"Recommended by {r['shared_recommenders']} of the same HN users"))
    if vid in ix.row:
        s = ix.E @ ix.E[ix.row[vid]]
        have = {o["vid"] for o in out} | {vid}
        for i in np.argsort(-s)[1:k + 6]:
            if ix.vids[i] not in have and len(out) < k + 4 and not ix.news[i]:
                out.append(card_out(ix.metas[i], why=f"Content similarity {s[i]:.2f}"))
                have.add(ix.vids[i])
    return out
