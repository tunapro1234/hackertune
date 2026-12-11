"""Değerlendirme işlerini bp ile açılmış Claude Code agent'larına (tmux) dağıtır.

Akış: worker bir iş (jobs satırı) oluşturur → `bp msg <agent> "İş #N ..."` → agent `ytctl job N` ile işi okur,
`ytctl meta/transcript/hn/similar/channel N` ile araştırır, `ytctl submit N` ile sonucu yazar. Agent'ın Bash'i bir
PreToolUse kancasıyla yalnızca ytctl'e kilitli (agents/<ad>/.claude/settings.local.json).
"""
import json
import os
import re
import subprocess
import time

from . import channel, config, db, english, pipeline, showcase, tools

BP = os.environ.get("YT_BP_BIN", "/usr/local/bin/bp")
YTCTL = str(config.ROOT / "bin" / "ytctl")

# ad -> yapabildiği iş türleri. yt.env: YT_AGENTS="youtube-eval-1:deep,...,youtube-curator:curate"
DEFAULT_AGENTS = ("youtube-eval-1:deep,youtube-eval-2:deep,youtube-triage:triage+fit+translate,"
                  "youtube-curator:chanrev+curate")
AGENTS = {}
for part in (os.environ.get("YT_AGENTS") or DEFAULT_AGENTS).split(","):
    if ":" in part:
        name, kinds = part.split(":", 1)
        AGENTS[name.strip()] = set(kinds.strip().split("+"))

TIMEOUT = {"deep": 25 * 60, "triage": 12 * 60, "fit": 12 * 60, "translate": 12 * 60, "curate": 45 * 60,
           "chanrev": 20 * 60}
KIND_NAME = {"deep": "deep evaluation", "triage": "triage", "fit": "personal fit scoring",
             "translate": "rewrite stored texts in English", "curate": "showcase curation",
             "chanrev": "channel review"}
LANG_LINE = ("LANGUAGE: from now on write ALL text you produce (cards, verdicts, reasoning, highlights, reasons, "
             "titles, whys) in English, even if the video or older examples are in Turkish or another language.\n")

_status_cache = {"at": 0, "data": {}}


def agent_states(max_age=15):
    """bp status --json → {ad: 'idle'|'working'|'closed'|...}. bp'nin kendi gözlemi; ekran deseni aramıyoruz."""
    if time.time() - _status_cache["at"] < max_age:
        return _status_cache["data"]
    out = {}
    try:
        p = subprocess.run([BP, "status", "--json"], capture_output=True, text=True, timeout=30)
        data = json.loads(p.stdout)
        rows = data if isinstance(data, list) else data.get("agents", [])
        for r in rows:
            if r.get("name") in AGENTS:
                t = r.get("tmux")  # systemd altından tmux gözlemi 'unknown' dönebiliyor; o zaman kayıt durumuna düş
                out[r["name"]] = "closed" if r.get("status") == "closed" else (t if t and t != "unknown" else r.get("status") or "unknown")
    except Exception as e:
        out = {"_error": str(e)[:200]}
    _status_cache.update(at=time.time(), data=out)
    return out


def send(agent, text):
    p = subprocess.run([BP, "msg", agent, text], capture_output=True, text=True, timeout=60)
    out = (p.stdout + p.stderr).strip()
    m = re.search(r"CHANNEL=(\S+)", out)
    ok = p.returncode == 0 and ("RESULT=" in out or "deliver" in out.lower() or "queued" in out.lower())
    return ok, (m.group(1) if m else None), out[:300]


def job_get(con, jid):
    r = con.execute("SELECT * FROM jobs WHERE id=?", (int(jid),)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["payload"] = db.jload(r["payload"], {})
    d["calls"] = db.jload(r["calls"], [])
    return d


def _new_job(con, kind, payload, agent):
    cur = con.execute("INSERT INTO jobs(kind,payload,agent,status,calls,created_at,sent_at) VALUES(?,?,?,?,?,?,?)",
                      (kind, json.dumps(payload, ensure_ascii=False), agent, "sent", "[]", time.time(), time.time()))
    return cur.lastrowid


def _release(con, job, note):
    """Biten/başarısız işin videolarını kuyruğa geri koy."""
    p = job["payload"]
    if job["kind"] == "deep":
        r = con.execute("SELECT attempts FROM videos WHERE vid=?", (p["vid"],)).fetchone()
        st = "failed" if r and (r["attempts"] or 0) >= 1 else "triage_pass"
        con.execute("UPDATE videos SET status=?, attempts=attempts+1, updated_at=? WHERE vid=? AND status='evaluating'",
                    (st, time.time(), p["vid"]))
    elif job["kind"] == "triage":
        con.execute(f"UPDATE videos SET status='new' WHERE status='triaging' AND vid IN ({','.join('?' * len(p['vids']))})",
                    p["vids"])
    con.execute("UPDATE jobs SET status='failed', note=?, done_at=? WHERE id=?", (note[:500], time.time(), job["id"]))
    db.event(con, job["kind"], p.get("vid"), f"agent job #{job['id']} ({job['agent']}) failed: {note[:200]}")


def finish(con, jid, note=None):
    con.execute("UPDATE jobs SET status='done', note=?, done_at=? WHERE id=?", (note, time.time(), jid))


def _make_job(con, agent, kinds):
    if pipeline.eval_budget_left(con) <= 0:
        return None
    if "triage" in kinds:
        rows = pipeline.triage_rows(con, 30)
        if rows:
            vids = [r["vid"] for r in rows]
            con.execute(f"UPDATE videos SET status='triaging' WHERE vid IN ({','.join('?' * len(vids))})", vids)
            return "triage", {"vids": vids}
    if "deep" in kinds:
        _, n = db.spent(con, ["deep"])
        if n < config.DEEP_MAX_PER_DAY:
            r = con.execute("""SELECT v.vid FROM videos v WHERE v.status='triage_pass' ORDER BY
                               (SELECT COUNT(*) FROM user_channels u WHERE u.channel_id=v.channel_id) DESC, v.pos, v.created_at
                               LIMIT 1""").fetchone()
            if r:
                con.execute("UPDATE videos SET status='evaluating' WHERE vid=?", (r["vid"],))
                return "deep", {"vid": r["vid"]}
    if "fit" in kinds:
        job, _ = pipeline.fit_select(con, 25)
        if job:
            return "fit", job
    if "translate" in kinds:
        english.fix_rule_reasons(con)
        english.fix_changelogs(con)
        job = english.select(con)
        if job:
            return "translate", job
    return None


def claim(con, agent):
    """Agent'ın açık işi varsa onu, yoksa yeni bir iş döndürür (yoksa None). ytctl next çağırır."""
    with db.tx(con):
        r = con.execute("SELECT id FROM jobs WHERE status='sent' AND agent=? ORDER BY id LIMIT 1", (agent,)).fetchone()
        if r:
            return r["id"]
        # vitrin ve kanal incelemesi işleri web/worker tarafından kuyruğa konur (status='queued'); inceleme önce
        # (kullanıcı sayfada bekliyor)
        for qk in [k for k in ("chanrev", "curate") if k in AGENTS[agent]]:
            q = con.execute("""SELECT id FROM jobs WHERE kind=? AND status='queued'
                               ORDER BY COALESCE(json_extract(payload,'$.prio'),1), id LIMIT 1""", (qk,)).fetchone()
            if q:
                con.execute("UPDATE jobs SET status='sent', agent=?, sent_at=? WHERE id=?", (agent, time.time(), q["id"]))
                db.event(con, qk, None, f"job #{q['id']} → {agent} ({KIND_NAME[qk]})")
                return q["id"]
        mk = _make_job(con, agent, AGENTS[agent])
        if not mk:
            return None
        kind, payload = mk
        jid = _new_job(con, kind, payload, agent)
        what = (f"vid={payload['vid']}" if kind == "deep" else f"{len(payload['keys'])} texts" if kind == "translate"
                else f"{len(payload['vids'])} videos")
        db.event(con, kind, payload.get("vid"), f"job #{jid} → {agent} ({KIND_NAME[kind]}, {what})")
    return jid


def has_work(con, agent):
    """Would `ytctl next <agent>` get a job? Read-only approximation of claim(): returns the kind of work, or None."""
    kinds = AGENTS[agent]
    if con.execute("SELECT 1 FROM jobs WHERE status='sent' AND agent=? LIMIT 1", (agent,)).fetchone():
        return "open"
    for qk in [k for k in ("chanrev", "curate") if k in kinds]:
        if con.execute("SELECT 1 FROM jobs WHERE kind=? AND status='queued' LIMIT 1", (qk,)).fetchone():
            return qk
    if not kinds & {"triage", "deep", "fit", "translate"} or pipeline.eval_budget_left(con) <= 0:
        return None
    if "triage" in kinds and con.execute("SELECT 1 FROM videos WHERE status='new' LIMIT 1").fetchone():
        return "triage"
    if "deep" in kinds and db.spent(con, ["deep"])[1] < config.DEEP_MAX_PER_DAY and \
            con.execute("SELECT 1 FROM videos WHERE status='triage_pass' LIMIT 1").fetchone():
        return "deep"
    if "fit" in kinds and con.execute("""
            SELECT 1 FROM user_channels uc JOIN videos v ON v.channel_id=uc.channel_id JOIN users u ON u.uid=uc.uid
            LEFT JOIN user_video x ON x.uid=uc.uid AND x.vid=v.vid
            WHERE ((v.source='sub' AND v.status='evaluated' AND v.quality >= ?) OR v.source='ht')
              AND (x.fit IS NULL OR x.fit_version IS NOT u.profile_version)
              AND COALESCE(x.hidden,0)=0 AND x.watched_at IS NULL LIMIT 1""",
                                         (config.QUALITY_THRESHOLD - 1,)).fetchone():
        return "fit"
    if "translate" in kinds:
        tried = db.kv_get(con, "translate_tried", {}) or {}
        if any(tried.get(k, 0) < english.MAX_TRIES for k, _ in english._items(con)):
            return "translate"
    return None


# Agents are woken only when there is work (Tuna/ada, 11 Dec 2026): an in-session timer that asks every 10 minutes
# costs a full-context request each time even when the answer is "No jobs". The worker checks cheaply instead and
# sends one bp message to an idle agent that has work; the agent then drains the queue with `ytctl next`.
WAKE_EVERY = 60          # seconds between checks
WAKE_GAP = 10 * 60       # at most one wake per agent per this many seconds
_wake = {"at": 0}


def wake(con):
    now = time.time()
    if now - _wake["at"] < WAKE_EVERY:
        return
    _wake["at"] = now
    states = agent_states(30)
    woken = db.kv_get(con, "agent_woken", {}) or {}
    seen = db.kv_get(con, "agent_seen", {}) or {}
    deep_left = None
    for a in AGENTS:
        if states.get(a) != "idle" or now - woken.get(a, 0) < WAKE_GAP:
            continue
        if now - (seen.get(a) or {}).get("at", 0) < 120:  # it just polled itself
            continue
        try:
            work = has_work(con, a)
        except Exception as e:
            db.event(con, "wake", None, f"has_work({a}) failed: {e}")
            continue
        if not work:
            continue
        if work == "deep":  # one triage_pass video is one job: don't wake every eval agent for it
            if deep_left is None:
                deep_left = con.execute("SELECT COUNT(*) FROM videos WHERE status='triage_pass'").fetchone()[0]
            if deep_left <= 0:
                continue
            deep_left -= 1
        ok, ch, out = send(a, f"run {YTCTL} next {a} and follow the instructions")
        woken[a] = now
        db.event(con, "wake", None, f"woke {a} ({work}): {'ok' if ok else out[:120]}")
    db.kv_set(con, "agent_woken", woken)


def touch(con, agent, what="poll"):
    seen = db.kv_get(con, "agent_seen", {}) or {}
    seen[agent] = {"at": time.time(), "what": what}
    db.kv_set(con, "agent_seen", seen)


def step(con):
    """Worker döngüsünden: zaman aşımına uğrayan işleri kuyruğa geri koyar, agent durumunu kaydeder."""
    busy = False
    now = time.time()
    for r in con.execute("SELECT id FROM jobs WHERE status='sent'").fetchall():
        j = job_get(con, r["id"])
        if now - (j["sent_at"] or now) > TIMEOUT.get(j["kind"], 1200):
            with db.tx(con):
                _release(con, j, "timed out")
            busy = True
    states = agent_states(60)
    db.kv_set(con, "agent_states", {"at": now, "states": states})
    wake(con)
    return busy


def summary(con):
    st = db.kv_get(con, "agent_states", {}) or {}
    seen = db.kv_get(con, "agent_seen", {}) or {}
    out = []
    for a, kinds in AGENTS.items():
        j = con.execute("SELECT id, kind, payload, sent_at FROM jobs WHERE agent=? AND status='sent'", (a,)).fetchone()
        done = con.execute("SELECT COUNT(*) FROM jobs WHERE agent=? AND status='done' AND done_at>?",
                           (a, time.time() - 86400)).fetchone()[0]
        out.append({"name": a, "kinds": sorted(kinds), "state": (st.get("states") or {}).get(a, "?"), "done_24h": done,
                    "last_poll": (seen.get(a) or {}).get("at"),
                    "job": {"id": j["id"], "kind": j["kind"], "since": j["sent_at"],
                            "vid": db.jload(j["payload"], {}).get("vid")} if j else None})
    return out


# ---------------- agent'ın gördüğü iş metinleri ----------------

def _cmds(jid, kind):
    c = YTCTL
    if kind == "deep":
        return f"""COMMANDS (Bash; only ytctl is allowed, anything else is blocked):
  {c} meta {jid}
  {c} transcript {jid} [offset] [max_chars<=20000]     (next_offset ile devam)
  {c} hn {jid} [serbest sorgu]
  {c} similar {jid} [metin]
  {c} channel {jid}
  {c} submit {jid} <<'EOF'
  {{ ...card JSON... }}
  EOF
  {c} fail {jid} "reason"        (video unavailable/deleted etc.)"""
    return f"""COMMANDS (Bash; only ytctl is allowed):
  {c} submit {jid} <<'EOF'
  [ ...JSON array... ]
  EOF
  {c} fail {jid} "reason\""""


def job_text(con, j):
    jid, kind, p = j["id"], j["kind"], j["payload"]
    if kind == "curate" and j["status"] == "sent":
        return showcase.job_text(con, j)
    if kind == "chanrev" and j["status"] == "sent":
        return channel.job_text(con, j)
    head = f"JOB #{jid} — {KIND_NAME[kind]}  (status: {j['status']})\n"
    if j["status"] != "sent":
        return head + "This job is no longer open; do nothing."
    head += LANG_LINE
    if kind == "deep":
        r = con.execute("SELECT * FROM videos WHERE vid=?", (p["vid"],)).fetchone()
        info = (f"vid={p['vid']}\nTitle: {r['title']}\nChannel: {r['channel']}\n"
                f"Length: {round((r['duration'] or 0) / 60)} min\n"
                f"Triage note: {(db.jload(r['triage'], {}) or {}).get('reason')}\n")
        sysm = pipeline.DEEP_SYSTEM.replace("{TAXONOMY}", pipeline._taxonomy_compact())
        sysm = sysm.replace("using your tools (you have no other tools)", "using the ytctl subcommands below")
        sysm = sysm.replace("Finish with one short sentence after submit succeeds.",
                            "submit requires meta, hn, similar (and transcript if one exists) to have been called. "
                            "Finish with one short sentence after submit succeeds.")
        return head + info + "\n" + _cmds(jid, kind) + "\n\n" + sysm
    if kind == "triage":
        items = pipeline.triage_items(con, p["vids"])
        return (head + _cmds(jid, kind) + "\n\n" + pipeline.TRIAGE_SYSTEM +
                "\n\nVIDEOS:\n" + json.dumps(items, ensure_ascii=False, indent=0))
    if kind == "fit":
        ctx = pipeline.fit_context(con, p["uid"], p["vids"])
        return head + _cmds(jid, kind) + "\n\n" + pipeline.FIT_SYSTEM + "\n\nINPUT:\n" + json.dumps(ctx, ensure_ascii=False)
    if kind == "translate":
        items = english.job_items(con, p["keys"])
        return (head + _cmds(jid, kind) + "\n\n" + english.TRANSLATE_SYSTEM + "\n\nITEMS:\n" +
                json.dumps(items, ensure_ascii=False, indent=0))
    return head


def record_call(con, jid, name, ok=True):
    j = job_get(con, jid)
    calls = j["calls"] + [{"tool": name, "ok": ok, "at": round(time.time())}]
    con.execute("UPDATE jobs SET calls=? WHERE id=?", (json.dumps(calls), jid))


def submit(con, j, data):
    jid, kind, p = j["id"], j["kind"], j["payload"]
    by = f" — {j['agent']}"
    if kind == "deep":
        vid = p["vid"]
        called = {c["tool"] for c in j["calls"] if c["ok"]}
        need = {"meta", "hn", "similar"}
        if tools.yt.transcript(vid)["lines"]:
            need.add("transcript")
        missing = sorted(need - called)
        if missing:
            return {"ok": False, "errors": [f"Run these first: {', '.join(missing)}"]}
        if not isinstance(data, dict):
            return {"ok": False, "errors": ["the card must be a JSON object"]}
        res = tools.tool_submit(vid, data.get("card") if isinstance(data.get("card"), dict) else data,
                                model=f"agent:{j['agent']}")
        if not res.get("ok"):
            return res
        row = con.execute("SELECT eval, quality FROM videos WHERE vid=?", (vid,)).fetchone()
        ev = db.jload(row["eval"], {})
        used = [c["tool"] for c in j["calls"]]
        ev.update({"agent": j["agent"], "job": jid, "tools": used, "seconds": round(time.time() - j["sent_at"])})
        with db.tx(con):
            con.execute("UPDATE videos SET status='evaluated', eval=?, updated_at=? WHERE vid=?",
                        (json.dumps(ev, ensure_ascii=False), time.time(), vid))
            db.add_spend(con, "deep", 0.0, 1)
            db.event(con, "deep", vid, f"score {row['quality']} — {ev.get('verdict', '')} "
                                       f"[{j['agent']}, job #{jid}, {len(used)} commands: {', '.join(dict.fromkeys(used))}]")
            finish(con, jid)
        return {"ok": True, "message": "Saved. Job done; run ytctl next again."}
    if kind == "curate":
        return showcase.submit(con, j, data)
    if kind == "chanrev":
        return channel.submit(con, j, data)
    if not isinstance(data, list):
        return {"ok": False, "errors": ["expected a JSON array"]}
    if kind == "translate":
        n = english.apply(con, p["keys"], data)
        with db.tx(con):
            finish(con, jid, f"{n}/{len(p['keys'])} rewritten")
        return {"ok": True, "message": f"{n}/{len(p['keys'])} items saved. Job done."}
    if kind == "triage":
        n, npass = pipeline.triage_apply(con, p["vids"], data, f"agent:{j['agent']}", 0.0, by)
        with db.tx(con):
            finish(con, jid, f"{n} triaged, {npass} passed")
        miss = len(p["vids"]) - n
        return {"ok": True, "message": f"{n} videos saved ({npass} to deep evaluation)."
                                       + (f" {miss} videos were missing and went back to the queue." if miss else "")
                                       + " Job done."}
    if kind == "fit":
        n = pipeline.fit_apply(con, p, data, 0.0, by)
        with db.tx(con):
            finish(con, jid, f"{n} scored")
        return {"ok": True, "message": f"{n} videos scored. Job done."}
    return {"ok": False, "errors": ["unknown job kind"]}


def fail(con, j, reason):
    with db.tx(con):
        _release(con, j, f"agent gave up: {reason}")
    return {"ok": True, "message": "Noted, job closed."}
