/* Behaviour log for ranking models: page views and dwell, card impressions (>=50% visible >=1 s) and what was scrolled
   past, clicks and menu actions, searches, and playback in detail (play/pause/seek/rate/buffering/errors/quit and which
   5-second buckets were actually played). Batched in memory, sent to POST /api/ev (app/telemetry.py) every 10 s and with
   sendBeacon when the page hides. Loaded after app.js; reads its globals (P, state, ytBlocked, isPhone) and only wraps
   methods (P.play/next/stop, media play(), fetch, history.pushState) without changing what they do. */
"use strict";
(() => {
  const BS = 5;                      // coverage bucket, seconds
  const SEL = ".card,.hrow,.rel,.rv-v,.evrow";
  const VIDRE = /^\/v\/([A-Za-z0-9_-]{11})/;
  const now = () => Date.now();
  const r1 = (x) => Math.round(x * 10) / 10;
  const vis = () => document.visibilityState;
  const rid = () => Math.random().toString(36).slice(2, 12);
  const pathVid = (p = location.pathname) => (p.match(VIDRE) || [])[1] || null;

  /* ---------- session + queue ---------- */
  let sidv = null, sidAt = 0;
  const sid = () => {  // one per tab; a new one after 30 min idle
    if (!sidv) { try { const s = JSON.parse(sessionStorage.getItem("htSid") || "null"); if (s) { sidv = s.id; sidAt = s.at; } } catch (e) {} }
    if (!sidv || now() - sidAt > 30 * 60e3) sidv = rid();
    sidAt = now();
    try { sessionStorage.setItem("htSid", JSON.stringify({ id: sidv, at: sidAt })); } catch (e) {}
    return sidv;
  };
  let q = [];
  function log(k, v, p, d) {
    q.push({ t: now(), k, v: v || null, p: p == null || !isFinite(p) ? null : r1(p), d });
    if (q.length >= 80) send();
  }
  function send(beacon = false) {
    if (!q.length) return;
    const all = q; q = [];
    const s = sid();
    for (let i = 0; i < all.length; i += 100) {
      const evs = all.slice(i, i + 100), body = JSON.stringify({ sid: s, now: now(), events: evs });
      if (beacon && navigator.sendBeacon && body.length < 60000) {
        try { if (navigator.sendBeacon("/api/ev", new Blob([body], { type: "text/plain" }))) continue; } catch (e) {}
      }
      fetchO("/api/ev", { method: "POST", headers: { "Content-Type": "text/plain" }, body, keepalive: body.length < 60000 })
        .then((r) => { if (r.status >= 500) back(evs); }, () => back(evs));
    }
  }
  const back = (evs) => { q = evs.concat(q).slice(-1000); };  // network failure: retry with the next flush

  /* ---------- pages: view, dwell, scroll depth ---------- */
  const pg = { path: null };
  function pageStart(nav) {
    const path = location.pathname + location.search, prev = pg.last || null;
    Object.assign(pg, { path, t0: now(), vis: 0, visAt: vis() === "visible" ? now() : 0, maxY: 0, maxPct: 0, nImp: 0, seen: new Set(), chat: false });
    const lc = lastClick && lastClick.vid === pathVid() && now() - lastClick.at < 10000 ? lastClick : null;
    log("pv", pathVid(), null, { path, prev, nav, from: lc ? lc.surf : undefined, iid: lc ? lc.iid : undefined, req: lc ? lc.req : undefined });
    if (ytEnd && now() - ytEnd.at < 4000 && pathVid()) log("next", pathVid(), null, { auto: true, prev: ytEnd.vid });  // YouTube player autoplay
    ytEnd = null;
  }
  function pageEnd() {
    if (!pg.path) return;
    const vid = pathVid(pg.path.split("?")[0]);
    if (yt) { try { if (ytp() && ytp().getPlayerState() === 0) yt.ended = true; } catch (e) {}
      quit(yt, yt.ended ? "ended" : "route"); if (yt.ended) ytEnd = { at: now(), vid: yt.vid }; yt = null; }
    for (const el of [...spans.keys()]) spanEnd(el);
    const sk = [];
    for (const el of pg.seen) { const m = meta.get(el); if (m && !m.imp && sk.length < 200) sk.push([m.vid, m.surf, m.rank, m.ms, m.iid, m.req]); io.unobserve(el); }
    if (sk.length) log("skim", null, null, { path: pg.path, l: sk });
    inView.clear();
    if (pg.visAt) pg.vis += now() - pg.visAt;
    log("leave", vid, null, { path: pg.path, ms: now() - pg.t0, vis_ms: pg.vis, max_y: Math.round(pg.maxY), max_pct: r1(pg.maxPct), n_imp: pg.nImp });
    pg.last = pg.path; pg.path = null;
  }
  const onNav = (nav) => { pageEnd(); pageStart(nav); };
  const hPush = history.pushState, hRep = history.replaceState;
  history.pushState = function () { const r = hPush.apply(this, arguments); onNav("push"); return r; };
  history.replaceState = function () { const r = hRep.apply(this, arguments); if (pg.path) pg.path = location.pathname + location.search; return r; };
  // a #hash-only change (a bottom sheet's history entry) is not a page view
  window.addEventListener("popstate", () => { if (pg.path && location.pathname + location.search === pg.path) return; onNav("pop"); });
  let scrollRaf = 0;
  window.addEventListener("scroll", () => {
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const y = window.scrollY, h = document.documentElement.scrollHeight;
      pg.maxY = Math.max(pg.maxY || 0, y);
      if (h) pg.maxPct = Math.max(pg.maxPct || 0, Math.min(100, (100 * (y + window.innerHeight)) / h));
    });
  }, { passive: true });

  /* ---------- cards: impressions, skims, clicks, menus ---------- */
  const meta = new WeakMap(), inView = new Set(), spans = new Map(), feedPage = new Map();
  const served = new Map();  // vid -> {req, pol} from the latest response that listed it (feed, search, related, showcase, ...)
  const POL = ["pool", "policy", "model", "score", "pool_score", "p", "rand", "team"];  // ranking fields an item may carry
  const DEV = isPhone() ? (Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet") : "desktop";
  let lastClick = null;  // {vid, surf, iid, req, at}: joins the impression to the page view and the playback it led to
  function info(el) {
    let m = meta.get(el); if (m) return m;
    const p = location.pathname;
    const vid = el.dataset.vid || ((el.getAttribute("href") || "").match(VIDRE) || [])[1] || null;
    let surf, shelf;
    if (el.matches(".rel")) surf = "related";
    else if (el.matches(".rv-v")) surf = "channel_review";
    else if (el.matches(".evrow")) surf = "subs";
    else if (el.matches(".hrow")) surf = "history";
    else if (p === "/") surf = "feed";
    else if (p === "/showcase") { const s = el.closest(".shelf"); surf = "showcase_" + (s ? s.classList[1] : ""); shelf = s ? [...s.parentElement.children].indexOf(s) : null; }
    else if (p === "/search") { const s = el.closest("#srCat,#srYt,#srLoose"); surf = "search_" + ({ srCat: "cat", srYt: "yt", srLoose: "loose" }[s && s.id] || ""); }
    else if (p.startsWith("/c/")) surf = "channel";
    else if (p === "/library") surf = "library_" + (new URLSearchParams(location.search).get("t") || "later");
    else surf = p.slice(1) || "other";
    const sib = el.parentElement ? [...el.parentElement.children].filter((x) => x.matches(SEL)) : [];
    const sv = served.get(vid) || {};
    m = { vid, surf, shelf, rank: sib.indexOf(el), iid: rid(), req: sv.req || null, pol: sv.pol || {}, ms: 0, imp: false, frac: 0 };
    m.pool = el.dataset.pool || m.pol.pool || null;
    el.dataset.iid = m.iid;
    if (m.req) el.dataset.req = m.req;
    for (const k in m.pol) if (k !== "pool") el.dataset[k] = m.pol[k];
    if (surf === "feed") { m.seed = state.seed; m.area = state.area; m.page = feedPage.get(vid); }
    meta.set(el, m);
    return m;
  }
  const base = (m) => ({ ...m.pol, surf: m.surf, rank: m.rank, pool: m.pool, shelf: m.shelf, seed: m.seed, area: m.area,
    page: m.surf === "feed" ? m.page ?? feedPage.get(m.vid) : undefined, iid: m.iid, req: m.req, row: m.row, col: m.col, cols: m.cols,
    dev: DEV, vw: window.innerWidth });
  function grid(el, m) {  // row/column from layout: cards whose top matches the first sibling's make up one row
    if (m.cols != null || !el.parentElement) return;
    const sib = [...el.parentElement.children].filter((x) => x.matches(SEL)); if (!sib.length) return;
    const top0 = sib[0].getBoundingClientRect().top;
    let cols = 0;
    for (const x of sib) { if (Math.abs(x.getBoundingClientRect().top - top0) < 2) cols++; else break; }
    m.cols = Math.max(1, cols); m.row = Math.floor(m.rank / m.cols); m.col = m.rank % m.cols;
  }
  const spanStart = (el) => { if (!spans.has(el)) { spans.set(el, now()); grid(el, info(el)); } };
  function spanEnd(el) {
    const t0 = spans.get(el); if (t0 == null) return;
    spans.delete(el);
    const m = info(el), ms = now() - t0;
    m.ms += ms;
    if (ms >= 1000) { m.imp = true; pg.nImp++; log("imp", m.vid, null, { ...base(m), ms, frac: r1(m.frac) }); }
  }
  const io = new IntersectionObserver((ens) => {
    for (const en of ens) {
      const el = en.target;
      if (en.isIntersecting && en.intersectionRatio >= 0.5) { inView.add(el); if (vis() === "visible") spanStart(el); const m = info(el); m.frac = Math.max(m.frac, en.intersectionRatio); }
      else { inView.delete(el); spanEnd(el); }
    }
  }, { threshold: [0, 0.5, 1] });
  const watchCard = (el) => { if (!pg.seen || pg.seen.has(el)) return; info(el); pg.seen.add(el); io.observe(el); };
  const hooked = new WeakSet();
  function scan(n) {
    if (n.nodeType !== 1) return;
    if (n.matches(SEL)) watchCard(n);
    n.querySelectorAll(SEL).forEach(watchCard);
    if (n.tagName === "VIDEO") hookVideo(n); else n.querySelectorAll("video").forEach(hookVideo);
  }
  function unscan(n) {
    if (n.nodeType !== 1) return;
    const els = n.matches(SEL) ? [n] : [...n.querySelectorAll(SEL)];
    for (const el of els) { spanEnd(el); inView.delete(el); io.unobserve(el); }
  }
  new MutationObserver((ms) => { for (const m of ms) { m.addedNodes.forEach(scan); m.removedNodes.forEach(unscan); } })
    .observe(document.getElementById("main"), { childList: true, subtree: true });

  let lastMenu = null, moreAt = 0;
  const ACT = [["#bgBtn", "bg"], ["#toVideo", "to_video"], ["#tapPlay", "tap_play"], [".actions a[href*='youtube.com']", "yt"],
    ["#subBtn", "subscribe"], ["#scRefresh", "showcase_refresh"], ["[data-scroll]", "shelf_scroll"], ["#rvBtn", "channel_review"],
    ["#fbtn", "filters"], [".chip[data-area]", "area"], ["[data-sort]", "sort"], ["#wx", "welcome_close"], ["#themeBtn", "theme"],
    [".wmenu [data-standin]", null], [".wmenu a[href*='youtube.com']", "yt"], ["[data-share]", "share"], ["[data-copyt]", "copy_t"]];
  const MINI = { miniClose: "close", miniThumb: "expand", miniTitle: "expand", miniBack: "back", miniFwd: "fwd", miniNext: "next", miniRate: "rate" };
  const watchVid = () => pathVid() || (P.cur && P.cur.vid) || null;
  document.addEventListener("click", (e) => {
    const t = e.target.closest("button,a,[data-menu]"); if (!t) return;
    if (t.closest("[data-menu]")) {
      const c = t.closest(SEL); if (c) { lastMenu = c; const m = info(c); log("menu_open", m.vid, null, base(m)); }
      return;
    }
    if (t.matches(".popmenu [data-do]")) {
      const m = lastMenu ? info(lastMenu) : {}, act = t.dataset.do;
      const vid = t.closest(".popmenu").dataset.vid;
      if (act === "listen") lastClick = { vid, surf: m.surf, iid: m.iid, req: m.req, at: now() };
      // the only hide the UI offers is "Not interested"; a finer reason (channel/topic/seen) goes here when the menu has one
      log("menu", vid, null, { act, ...base(m), on: act === "later" && lastMenu ? lastMenu.dataset.later !== "1" : undefined,
        hide_reason: act === "hide" ? t.dataset.reason || "not_interested" : undefined });
      return;
    }
    if (t.closest("#mini")) {
      const a = MINI[t.id] || (t.closest("#miniThumb,#miniTitle") ? "expand" : t.id === "miniPlay" ? (P.a.paused ? "play" : "pause") : null);
      if (a) log("mini", P.cur && P.cur.vid, P.a.currentTime, { a });
      return;
    }
    const card = t.closest(SEL);
    if (card && t.closest("a")) {
      const m = info(card), a = t.closest("a"), c = a.classList;
      const part = c.contains("thumb") ? "thumb" : c.contains("title") || c.contains("t") ? "title" : c.contains("chan") ? "chan" : "row";
      lastClick = { vid: m.vid, surf: m.surf, iid: m.iid, req: m.req, at: now() };
      log("click", m.vid, null, { ...base(m), part, imp_ms: m.ms + (spans.has(card) ? now() - spans.get(card) : 0) });
      return;
    }
    if (t.matches(".actions [data-r]")) {
      const dis = t.dataset.r !== "1";
      log("act", watchVid(), P.a.currentTime, { a: dis ? "dislike" : "like", on: !t.classList.contains("on"), hide_reason: dis ? "less_like_this" : undefined });
      return;
    }
    if (t.matches(".actions [data-later]")) { log("act", watchVid(), null, { a: "later", on: !t.classList.contains("on") }); return; }
    if (t.matches(".ts")) { log("act", watchVid(), null, { a: t.closest(".resume") ? "start_over" : t.closest(".chat") ? "ts_chat" : "ts", t: t.dataset.t }); return; }
    if (t.matches(".chat [data-new]")) { log("chat_new", pathVid(), null, { kind: pathVid() ? "video" : "steer" }); return; }
    if (t.matches(".chat .sugg button")) { log("chat_send", pathVid(), null, { kind: pathVid() ? "video" : "steer", len: t.textContent.length, sugg: true }); return; }
    if (t.id === "more") { moreAt = now(); return; }
    for (const [s, a] of ACT) if (t.matches(s)) {
      if (!a) return;  // a stand-in: the click it forwards to the real button is logged
      log("act", pathVid(), null, { a, on: a === "subscribe" ? t.textContent.trim() === "Subscribe" : undefined, x: t.dataset.area ?? t.dataset.sort ?? t.dataset.scroll });
      return;
    }
  }, true);
  document.addEventListener("change", (e) => {
    const t = e.target;
    if (t.id === "autonext" || t.id === "autoBg") log("setting", null, null, { name: t.id, on: t.checked });
    else if (t.id === "miniSeek") log("mini", P.cur && P.cur.vid, null, { a: "seek" });
  }, true);
  document.addEventListener("focusin", (e) => {
    if (e.target.matches && e.target.matches(".chat textarea") && pg.path && !pg.chat) { pg.chat = true; log("chat_open", pathVid(), null, { kind: pathVid() ? "video" : "steer" }); }
  }, true);
  const chatSend = (ta) => { const n = ta.value.trim().length; if (n) log("chat_send", pathVid(), null, { kind: pathVid() ? "video" : "steer", len: n, sugg: false }); };
  document.addEventListener("submit", (e) => { const ta = e.target.closest(".chat") && e.target.querySelector("textarea"); if (ta) chatSend(ta); }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !isPhone() && e.target.matches && e.target.matches(".chat textarea")) chatSend(e.target);
  }, true);

  /* ---------- feed pages and search results (seen at the fetch) ---------- */
  const fetchO = window.fetch.bind(window);
  const LISTS = /^\/api\/(feed|search(?:\/youtube)?|video\/[A-Za-z0-9_-]{11}|showcase|channel\/(?!.*\/review)[^?]+|list\/\w+)(?:\?|$)/;
  window.fetch = function (u, o) {
    const pr = fetchO.apply(window, arguments);
    const s = typeof u === "string" ? u : "";
    if ((o && o.method && o.method !== "GET") || !LISTS.test(s)) return pr;
    return pr.then(async (r) => { try { if (r.ok) onApi(s, await r.clone().json()); } catch (e) {} return r; });
  };
  const polOf = (i) => { const o = {}; for (const k of POL) if (i[k] != null && typeof i[k] !== "object") o[k] = i[k]; return o; };
  function onApi(s, d) {
    if (!d || typeof d !== "object") return;
    const u = new URL(s, location.origin), kind = u.pathname.match(LISTS)[1].split("/")[0];
    const items = (kind === "video" ? d.related || [] : kind === "showcase" ? (d.shelves || []).flatMap((x) => (x.items || []).map((i) => ({ pool: x.kind, ...i }))) : d.items || []).filter((i) => i && i.vid);
    const req = d.req || rid(), x = { req, n: items.length, l: items.slice(0, 120).map((i) => [i.vid, i.pool || i.source || null]) };
    items.forEach((i) => served.set(i.vid, { req, pol: polOf(i) }));
    if (kind === "feed") {
      const page = Number(u.searchParams.get("page")) || 0;
      items.forEach((i) => feedPage.set(i.vid, page));
      Object.assign(x, { surf: "feed", page, seed: u.searchParams.get("seed"), area: u.searchParams.get("area"), more: d.more,
        how: page === 0 ? "first" : now() - moreAt < 3000 ? "button" : "scroll" });
    } else if (kind === "search") {
      Object.assign(x, { surf: u.pathname.endsWith("/youtube") ? "search_yt" : "search_cat", q: (u.searchParams.get("q") || "").slice(0, 200),
        n_strong: items.filter((i) => i.strong).length });
    } else if (kind === "video") x.surf = "related";
    else Object.assign(x, { surf: kind === "list" ? "library_" + u.pathname.split("/").pop() : kind, status: d.status });
    log("served", kind === "video" ? d.vid : null, null, x);
  }

  /* ---------- playback: one tracker per play (audio player session or YouTube player on the watch page) ---------- */
  const A = P.a;
  let cur = null, yt = null, ytEnd = null, startAt = 0, waitAt = 0, endedAt = 0, nextReason = null, lastSeek = null, bgInfo = null;
  const track = (src, vid, ps, dur, extra) => {
    const lc = lastClick && lastClick.vid === vid && now() - lastClick.at < 30 * 60e3 ? lastClick : {};
    return { src, vid, ps, dur, t0: now(), iv: [], open: null, lastT: null, lastW: 0, max: 0, played: 0, ended: false, segAt: now(),
      iid: lc.iid, req: lc.req, from_surf: lc.surf, seeks: 0, buf_ms: 0, n_buf: 0, start_ms: null, err: null, errAt: 0, okAt: 0, pauseHidden: false, ...extra };
  };
  const END = { switch: "navigated", route: "navigated", next: "next", auto_next: "next_auto", close: "closed", to_audio: "to_audio" };
  function sample(tr, t, playing, rate) {  // continuous play extends the open interval; a jump, pause or seek closes it
    const w = now();
    if (playing && tr.lastT != null && t >= tr.lastT && t - tr.lastT <= ((w - tr.lastW) / 1000) * (rate || 1) + 2) {
      const h = vis() === "hidden";
      if (tr.open && tr.open[2] === h) tr.open[1] = t;
      else { cut(tr); tr.open = [tr.lastT, t, h]; }
      tr.max = Math.max(tr.max, t);
    } else cut(tr);
    tr.lastT = t; tr.lastW = w;
  }
  function cut(tr) { if (tr.open && tr.open[1] - tr.open[0] >= 0.3) tr.iv.push(tr.open); tr.open = null; }
  function segOut(tr) {  // coverage since the last seg: second ranges and the 5 s buckets they touch (one range each, so replays count)
    const iv = tr.iv; tr.iv = [];
    if (tr.open && tr.open[1] - tr.open[0] >= 0.3) { iv.push(tr.open.slice()); tr.open = [tr.open[1], tr.open[1], tr.open[2]]; }
    tr.segAt = now();
    if (!iv.length) return;
    let n = 0;
    const s = iv.map(([a, b, h]) => { n += b - a; return h ? [r1(a), r1(b), 1] : [r1(a), r1(b)]; });
    const b = iv.map(([a, z]) => { const b0 = Math.floor(a / BS); return [b0, Math.max(b0, Math.ceil(z / BS) - 1)]; });
    tr.played += n;
    log("seg", tr.vid, tr.lastT, { src: tr.src, ps: tr.ps, bs: BS, s, b, dur: durOf(tr) });
  }
  const durOf = (tr) => { const d = tr.src === "audio" ? A.duration : yt === tr && ytp() && ytp().getDuration ? ytp().getDuration() : 0; return r1(isFinite(d) && d > 0 ? d : tr.dur || 0) || null; };
  const posOf = (tr) => tr.src === "audio" ? A.currentTime : tr.lastT || 0;
  function quit(tr, reason) {
    if (!tr || tr.done) return;
    if (tr.src === "audio" && P.cur && P.cur.vid === tr.vid) sample(tr, A.currentTime, !A.paused, A.playbackRate);
    tr.done = true;
    const pos = posOf(tr), dur = durOf(tr);
    segOut(tr); cut(tr);
    // end_reason separates leaving from technical failure: error = failed and never played again; sleep = paused while the page was hidden
    const end = tr.ended ? "ended" : tr.errAt && tr.okAt < tr.errAt ? "error" : reason === "pagehide" ? "tab_closed"
      : tr.pauseHidden && (tr.src !== "audio" || A.paused) ? "sleep" : END[reason] || reason;
    log("quit", tr.vid, pos, { src: tr.src, reason, end_reason: end, dur, ratio: dur ? Math.round((1000 * pos) / dur) / 1000 : null, played: r1(tr.played), max: r1(tr.max),
      wall: Math.round((now() - tr.t0) / 1000), ended: tr.ended, ps: tr.ps, buf_ms: tr.buf_ms, n_buf: tr.n_buf, start_ms: tr.start_ms, err: tr.err,
      player: tr.src === "yt" ? (ytBlocked ? "proxy_video" : "youtube") : "proxy_audio", mode: tr.src === "audio" ? tr.mode : "video",
      iid: tr.iid, req: tr.req, from: tr.from_surf });
  }
  const modeNow = () => (P.cur && P.withVideo === P.cur.vid ? "video" : "audio");

  // P (the global audio player): wrap its entry points; the original runs unchanged and synchronously (iOS tap rule)
  const pPlay = P.play, pNext = P.next, pStop = P.stop;
  P.play = function (v, start, queue, auto) {
    const prev = cur;
    if (prev) quit(prev, nextReason || "switch");
    const r = pPlay.apply(this, arguments);
    if (this.cur) {
      cur = track("audio", this.cur.vid, this.session, this.cur.duration, { auto: !!auto, from: start || 0, mode: modeNow() });
      startAt = now(); waitAt = 0; lastSeek = null;
      if (nextReason) log("next", this.cur.vid, null, { auto: nextReason === "auto_next", prev: prev && prev.vid });
    }
    nextReason = null;
    return r;
  };
  // auto: the watch page end screen countdown ran out; no argument right after an end: the app's own autoplay;
  // an explicit false is a user choice (end screen "Play now", the card)
  P.next = function (auto) { nextReason = auto === true || (auto === undefined && endedAt && now() - endedAt < 3000) ? "auto_next" : "next"; try { return pNext.apply(this, arguments); } finally { nextReason = null; } };
  P.stop = function () { if (cur) quit(cur, "close"); cur = null; return pStop.apply(this, arguments); };

  const failAt = {};
  const wrapPlay = (el, name) => {
    const op = el.play;
    el.play = function () {
      const pr = op.apply(this, arguments);
      if (pr && pr.catch) pr.catch((e) => {
        if (!e || e.name === "AbortError" || !(this.getAttribute("src") || "").startsWith("/api/")) return;
        const key = name + e.name + this.getAttribute("src"); if (now() - (failAt[key] || 0) < 30000) return;  // sync() retries every 0.7 s
        failAt[key] = now();
        if (name === "audio" && cur) { cur.err = e.name; cur.errAt = now(); }
        log("play_fail", name === "audio" ? P.cur && P.cur.vid : pathVid(), this.currentTime, { el: name, name: e.name, msg: String(e.message || "").slice(0, 300), vis: vis() });
      });
      return pr;
    };
  };
  wrapPlay(A, "audio");
  const mediaErr = (el, name, vid) => {
    const e = el.error; if (!e || !(el.getAttribute("src") || "").startsWith("/api/")) return;
    let ahead = null;
    try { for (let i = 0; i < el.buffered.length; i++) if (el.buffered.start(i) <= el.currentTime && el.currentTime <= el.buffered.end(i)) ahead = r1(el.buffered.end(i) - el.currentTime); } catch (x) {}
    if (el === A && cur) { cur.err = e.code; cur.errAt = now(); }
    log("err", vid, el.currentTime, { el: name, code: e.code, msg: String(e.message || "").slice(0, 300), net: el.networkState, ready: el.readyState, vis: vis(), ahead });
  };
  A.addEventListener("error", () => mediaErr(A, "audio", P.cur && P.cur.vid));
  A.addEventListener("play", () => {
    if (!P.cur || !cur) return;
    cur.pauseHidden = false;
    if (vsBackAt && now() - vsBackAt < 1500) { vsBackAt = 0; return; }  // the sound came back from the native full screen video: no new play
    log("play", cur.vid, A.currentTime, { src: "audio", vis: vis(), rate: A.playbackRate, ps: cur.ps, mode: modeNow(), muted: A.muted, vol: A.volume });
  });
  A.addEventListener("playing", () => {
    if (!P.cur || !cur) return;
    if (startAt) { cur.start_ms = now() - startAt; log("start", cur.vid, A.currentTime, { ms: cur.start_ms, auto: cur.auto, from: r1(cur.from), iid: cur.iid, req: cur.req }); startAt = 0; }
    else if (waitAt) { const ms = now() - waitAt; cur.buf_ms += ms; cur.n_buf++; log("buffer", cur.vid, A.currentTime, { src: "audio", ms, seek: lastSeek && now() - lastSeek.at < ms + 1000 ? 1 : undefined }); }
    waitAt = 0; cur.okAt = now();
    cur.lastT = A.currentTime; cur.lastW = now();
  });
  A.addEventListener("waiting", () => { if (P.cur && !startAt) waitAt = waitAt || now(); });
  A.addEventListener("stalled", () => { if (P.cur && cur) log("stall", cur.vid, A.currentTime, { src: "audio" }); });
  A.addEventListener("timeupdate", () => {
    if (!P.cur || !cur || A.seeking) return;
    sample(cur, A.currentTime, !A.paused, A.playbackRate);
    const m = modeNow();
    if (m !== cur.mode) { segOut(cur); cur.mode = m; log("mode", cur.vid, A.currentTime, { video: m === "video" }); }
  });
  A.addEventListener("pause", () => {
    if (!P.cur || !cur || now() - cur.t0 < 500) return;  // the pause a source change fires
    if (P.vSound) { sample(cur, A.currentTime, true, A.playbackRate); return; }  // the sound moved to the <video> (below), it did not stop
    sample(cur, A.currentTime, true, A.playbackRate); segOut(cur); cut(cur);
    if (bgInfo) bgInfo.pauses++;
    cur.pauseHidden = vis() === "hidden";
    log("pause", cur.vid, A.currentTime, { src: "audio", vis: vis(), dur: durOf(cur), ps: cur.ps });
  });
  A.addEventListener("seeking", () => {
    if (!P.cur || !cur) return;
    const to = A.currentTime, from = cur.lastT;
    if (lastSeek && now() - lastSeek.at < 3000 && Math.abs(lastSeek.to - to) < 2) return;  // P.seek retrying the same target
    lastSeek = { at: now(), to };
    segOut(cur); cut(cur); cur.lastT = null;
    if (from == null || Math.abs(to - from) < 1) return;
    log("seek", cur.vid, to, { src: "audio", from: r1(from), to: r1(to), ps: cur.ps, auto: cur.from > 1 && !cur.seeks++ && Math.abs(to - cur.from) < 3 ? 1 : undefined });
  });
  let rateWas = A.playbackRate;
  A.addEventListener("ratechange", () => { const r = A.playbackRate; if (P.cur && cur && r !== rateWas && now() - cur.t0 > 500) log("rate", P.cur.vid, A.currentTime, { from: rateWas, to: r }); rateWas = r; });
  document.addEventListener("ended", (e) => {  // capture on document: runs before app.js's own handler calls P.next()
    if (e.target !== A || !P.cur || !cur) return;
    if (P._seekT != null && now() - P._seekAt < 20000 && isFinite(A.duration) && P._seekT < A.duration - 10) return;  // app.js treats this as a fake end
    sample(cur, A.currentTime, true, A.playbackRate); segOut(cur);
    cur.ended = true; endedAt = now();
    log("ended", cur.vid, A.currentTime, { src: "audio", dur: durOf(cur) });
  }, true);

  /* iPhone native full screen: the watch page's <video> is the sound (P.vSound) and its own controls drive it. Its
     play/pause/seek/rate and coverage count for the same audio session (src audio, el video), so one play stays one. */
  let vsBackAt = 0;
  const vsHooked = new WeakSet();
  const vsOn = (vd) => P.vSound === vd && P.cur && cur;
  function hookVs(vd) {
    if (vsHooked.has(vd)) return; vsHooked.add(vd);
    vd.addEventListener("timeupdate", () => { if (vsOn(vd) && !vd.seeking) sample(cur, vd.currentTime, !vd.paused, vd.playbackRate); });
    vd.addEventListener("play", () => {
      if (!vsOn(vd)) return;
      cur.pauseHidden = false;
      log("play", cur.vid, vd.currentTime, { src: "audio", el: "video", vis: vis(), rate: vd.playbackRate, ps: cur.ps, mode: modeNow(), muted: vd.muted });
    });
    vd.addEventListener("pause", () => {
      if (!vsOn(vd) || vd.ended) return;
      sample(cur, vd.currentTime, true, vd.playbackRate); segOut(cur); cut(cur);
      if (bgInfo) bgInfo.pauses++;
      cur.pauseHidden = vis() === "hidden";
      log("pause", cur.vid, vd.currentTime, { src: "audio", el: "video", vis: vis(), dur: durOf(cur), ps: cur.ps });
    });
    vd.addEventListener("seeking", () => {
      if (!vsOn(vd)) return;
      const to = vd.currentTime, from = cur.lastT;
      segOut(cur); cut(cur); cur.lastT = null;
      if (from == null || Math.abs(to - from) < 1) return;  // (the hand-over's own seek to the sound's second)
      lastSeek = { at: now(), to };
      log("seek", cur.vid, to, { src: "audio", el: "video", from: r1(from), to: r1(to), ps: cur.ps });
    });
    vd.addEventListener("ratechange", () => { if (vsOn(vd) && vd.playbackRate !== rateWas && vd.playbackRate > 0) { log("rate", cur.vid, vd.currentTime, { from: rateWas, to: vd.playbackRate, el: "video" }); rateWas = vd.playbackRate; } });
  }
  document.addEventListener("ht:vsound", (e) => {
    const d = e.detail || {}, vd = d.vd; if (!vd) return;
    if (d.on) { hookVs(vd); if (P.cur && cur) sample(cur, A.currentTime, !A.paused, A.playbackRate); return; }
    // back to <audio>: the open interval goes on from the video's second; its play() is the same playback
    if (P.cur && cur) { sample(cur, vd.currentTime, !vd.paused, vd.playbackRate); cur.lastT = vd.currentTime; }
    vsBackAt = d.playing ? now() : 0;
  });

  // the watch page's picture element (muted <video> of NativePlayer): errors, captions, fullscreen, picture-in-picture
  function hookVideo(vd) {
    if (hooked.has(vd) || vd === A) return; hooked.add(vd);
    wrapPlay(vd, "video");
    vd.addEventListener("error", () => mediaErr(vd, "video", pathVid()));
    const tt = vd.textTracks && vd.textTracks[0];
    if (tt) { let was = tt.mode === "showing"; vd.textTracks.addEventListener("change", () => { const on = tt.mode === "showing"; if (on !== was) { was = on; log("cc", pathVid(), vd.currentTime, { on }); } }); }
    vd.addEventListener("webkitbeginfullscreen", () => log("fs", pathVid(), vd.currentTime, { on: true }));
    vd.addEventListener("webkitendfullscreen", () => log("fs", pathVid(), vd.currentTime, { on: false }));
    vd.addEventListener("enterpictureinpicture", () => log("pip", pathVid(), vd.currentTime, { on: true }));
    vd.addEventListener("leavepictureinpicture", () => log("pip", pathVid(), vd.currentTime, { on: false }));
  }
  const fsOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  document.addEventListener("fullscreenchange", () => log("fs", pathVid(), null, { on: fsOn() }));
  document.addEventListener("ht:fs", (e) => log("fs", pathVid(), null, { on: !!(e.detail && e.detail.on), pseudo: true }));
  document.addEventListener("webkitfullscreenchange", () => { if (!("onfullscreenchange" in document)) log("fs", pathVid(), null, { on: fsOn() }); });

  // the watch page's own player when it plays by itself (YouTube iframe with ?proxy=0, or the picture before hybrid): polled
  const ytp = () => (window.__ytp && window.__ytp()) || null;
  setInterval(() => {
    const yp = ytp(), vid = pathVid();
    const live = yp && vid && yp.getPlayerState && !(window.__hybrid && window.__hybrid());
    if (!live) { if (yt && !yt.done && (!vid || vid !== yt.vid || (window.__hybrid && window.__hybrid()))) { quit(yt, "to_audio"); yt = null; } return; }
    let st, t, rate;
    try { st = yp.getPlayerState(); t = yp.getCurrentTime() || 0; rate = yp.getPlaybackRate ? yp.getPlaybackRate() : 1; } catch (e) { return; }
    if (!yt || yt.vid !== vid || yt.done) { if (st !== 1) return; yt = track("yt", vid, rid(), null, { playing: false }); }
    const playing = st === 1;
    if (st === 3) yt.bufAt = yt.bufAt || now();
    else if (yt.bufAt) { yt.buf_ms += now() - yt.bufAt; yt.n_buf++; yt.bufAt = 0; }
    if (playing) { yt.okAt = now(); yt.pauseHidden = false; } else if (st === 2) yt.pauseHidden = vis() === "hidden";
    if (yt.lastT != null && st !== 3) {
      const exp = yt.lastT + (yt.playing && playing ? ((now() - yt.lastW) / 1000) * rate : 0);
      if (Math.abs(t - exp) > 3) { segOut(yt); cut(yt); log("seek", vid, t, { src: "yt", from: r1(yt.lastT), to: r1(t), ps: yt.ps }); yt.lastT = null; }
    }
    if (playing !== yt.playing && st !== 3) {
      if (playing) log("play", vid, t, { src: "yt", vis: vis(), rate, ps: yt.ps });
      else { sample(yt, t, true, rate); segOut(yt); cut(yt); if (st === 0) { yt.ended = true; log("ended", vid, t, { src: "yt", dur: durOf(yt) }); } else log("pause", vid, t, { src: "yt", vis: vis(), ps: yt.ps }); }
      yt.playing = playing;
    }
    if (st !== 3) sample(yt, t, playing, rate);
  }, 1000);

  /* ---------- screen off / app switch, periodic flush, page exit ---------- */
  document.addEventListener("visibilitychange", () => {
    if (vis() === "hidden") {
      for (const el of [...spans.keys()]) spanEnd(el);
      if (pg.visAt) { pg.vis += now() - pg.visAt; pg.visAt = 0; }
      if (cur && P.cur) { sample(cur, A.currentTime, !A.paused, A.playbackRate); segOut(cur); cut(cur); }
      if (yt) { segOut(yt); cut(yt); }
      bgInfo = { at: now(), playing: P.playing(), t: P.cur ? A.currentTime : null, vid: P.cur && P.cur.vid, pauses: 0 };
      log("bg", (P.cur && P.cur.vid) || pathVid(), P.cur ? A.currentTime : null, { playing: P.playing(), path: location.pathname });
      send(true);
    } else {
      pg.visAt = now();
      inView.forEach(spanStart);
      if (bgInfo) {
        const same = P.cur && P.cur.vid === bgInfo.vid;
        log("fg", (P.cur && P.cur.vid) || pathVid(), P.cur ? A.currentTime : null, { ms: now() - bgInfo.at, was_playing: bgInfo.playing, playing: P.playing(),
          adv: same && bgInfo.t != null ? r1(A.currentTime - bgInfo.t) : null, pauses: bgInfo.pauses });
        bgInfo = null;
      }
    }
  });
  setInterval(() => {
    for (const tr of [cur, yt]) if (tr && !tr.done && now() - tr.segAt > 60000) segOut(tr);
    send();
  }, 10000);
  const exit = () => { pageEnd(); if (cur) { quit(cur, "pagehide"); cur = null; } if (yt) { quit(yt, "pagehide"); yt = null; } send(true); };
  window.addEventListener("pagehide", exit);
  window.addEventListener("pageshow", (e) => {
    if (!e.persisted) return;  // back from the bfcache: start counting again
    pageStart("restore");
    if (P.cur) cur = track("audio", P.cur.vid, P.session, P.cur.duration, { mode: modeNow() });
  });
  new MutationObserver(() => { const on = !$("#mini").hidden; if (on !== miniOn) { miniOn = on; if (on) log("mini", P.cur && P.cur.vid, null, { a: "open" }); } })
    .observe($("#mini"), { attributes: true, attributeFilter: ["hidden"] });
  let miniOn = !$("#mini").hidden;

  /* ---------- start ---------- */
  let conn = null;
  try { conn = navigator.connection ? navigator.connection.effectiveType : null; } catch (e) {}
  log("boot", null, null, { w: window.innerWidth, h: window.innerHeight, dpr: window.devicePixelRatio, phone: isPhone(),
    standalone: matchMedia("(display-mode: standalone)").matches || navigator.standalone === true, proxy: ytBlocked, fmt: P.fmt(), hls: useHls,
    lang: navigator.language, tz: (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) { return null; } })(), conn });
  pageStart("load");
  document.querySelectorAll("#main " + SEL.split(",").join(",#main ")).forEach(watchCard);
  document.querySelectorAll("#main video").forEach(hookVideo);
  window.htTrack = { log, send, queue: () => q };  // for tests
})();
