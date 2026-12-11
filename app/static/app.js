"use strict";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const main = $("#main");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const state = { area: null, seed: String(Math.floor(Math.random() * 1e6)), areas: null, me: null };
const TITLE = "HackerTune";
const ls = { get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
const isPhone = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

/* "You're offline" once per offline period: the first failed fetch says it, later ones stay quiet until a fetch works
   again or the browser reports it is back online. */
let offlineSaid = false;
window.addEventListener("online", () => { offlineSaid = false; });
async function api(path, opts = {}) {
  const o = { headers: {}, ...opts };
  if (o.body && typeof o.body !== "string") { o.body = JSON.stringify(o.body); o.headers["Content-Type"] = "application/json"; }
  let r;
  try { r = await fetch(path, o); } catch (e) {
    if (e && e.name === "TypeError" && !offlineSaid) { offlineSaid = true; toast("You're offline"); }
    throw e;
  }
  offlineSaid = false;
  let d = null;
  try { d = await r.json(); } catch (e) {}
  if (!r.ok) { const e = new Error((d && (d.error || d.detail)) || `HTTP ${r.status}`); e.status = r.status; throw e; }
  return d;
}
function toast(msg, ms = 2600) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), ms);
}
const fmtDur = (s) => { if (!s && s !== 0) return ""; s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}` : `${m}:${String(x).padStart(2, "0")}`; };
const fmtTs = fmtDur;
const fmtDate = (d) => d ? new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8))).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const ago = (ts) => { const s = Date.now() / 1000 - ts; if (s < 60) return "just now"; if (s < 3600) return `${plural(Math.floor(s / 60), "minute")} ago`; if (s < 86400) return `${plural(Math.floor(s / 3600), "hour")} ago`; if (s < 30 * 86400) return `${plural(Math.floor(s / 86400), "day")} ago`; if (s < 365 * 86400) return `${plural(Math.floor(s / (30 * 86400)), "month")} ago`; return `${plural(Math.floor(s / (365 * 86400)), "year")} ago`; };
const dateAgo = (d) => d ? ago(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000) : "";
const fmtViews = (n) => { if (n == null) return ""; const f = (x) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 1 : 0 }); if (n >= 1e9) return `${f(n / 1e9)}B views`; if (n >= 1e6) return `${f(n / 1e6)}M views`; if (n >= 1e3) return `${f(n / 1e3)}K views`; return plural(n, "view"); };
/* By default the browser never contacts YouTube: pictures come through /api/img and video and sound through this
   server's stream proxy (see NativePlayer). A home DNS can count or block YouTube hosts (a daily YouTube quota), and
   HackerTune must neither spend that quota nor break when it runs out. ?proxy=0 brings back the YouTube iframe player
   for this tab (it also falls back to the proxy if YouTube can't be reached); ?proxy=1 switches back. */
let ytBlocked = (() => {
  try {
    const q = new URLSearchParams(location.search).get("proxy");
    if (q === "0" || q === "1") sessionStorage.setItem("htProxy", q);
    return sessionStorage.getItem("htProxy") !== "0";
  } catch (e) { return true; }
})();
/* Safari (iPhone, iPad, Mac) gets sound and picture as HLS: WebKit misreads the length of YouTube's raw DASH files
   (sidx-indexed fMP4; 4220 s reported for a 2912 s video), and seeks, the progress bar and resume all ride on that
   timeline. The server's playlists (/api/hls, byte ranges into the same proxied files) carry the exact durations.
   ?hls=0 brings back the raw files for this tab, ?hls=1 forces HLS. */
const useHls = (() => {
  try {
    const q = new URLSearchParams(location.search).get("hls");
    if (q === "0" || q === "1") sessionStorage.setItem("htHls", q);
    const s = sessionStorage.getItem("htHls"); if (s) return s === "1";
  } catch (e) {}
  const ua = navigator.userAgent, webkit = /iPhone|iPad|iPod/.test(ua) || (/Safari\//.test(ua) && !/Chrome|Chromium|Android|Edg\//.test(ua));
  try { return webkit && !!document.createElement("audio").canPlayType("application/vnd.apple.mpegurl"); } catch (e) { return false; }
})();
/* Resume points also kept on the device, so a tap on play right after a reload starts at the right second without
   waiting for /api/video (the server's point wins if it differs, see pageWatch). */
const resumeOf = (pos, dur) => pos && (!dur || pos < dur - 20) && pos > 15 ? Math.floor(pos) : 0;
const localPos = {
  get(vid) { const e = ls.get("htPos", {})[vid]; return e ? resumeOf(e[0], e[1]) : 0; },
  set(vid, pos, dur) { const m = ls.get("htPos", {}); delete m[vid]; m[vid] = [Math.floor(pos), dur ? Math.round(dur) : null]; const k = Object.keys(m); for (let i = 0; i < k.length - 50; i++) delete m[k[i]]; ls.set("htPos", m); },
};
const yimg = (u) => ytBlocked && u ? `/api/img?u=${encodeURIComponent(u)}` : u;
const thumbUrl = (vid) => yimg(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`);
/* the big poster: the largest size that exists, probed one at a time (a layered background fetches every layer);
   elements carry data-poster and get the picture when the probe ends */
const posterBest = new Map();
const posterBg = (vid) => {
  if (!ytBlocked) return `url(${thumbUrl(vid)})`;
  const b = posterBest.get(vid);
  if (typeof b === "string") return `url(${b})`;
  if (!b) {
    const ks = ["maxresdefault", "sddefault", "hqdefault"];
    posterBest.set(vid, new Promise((res) => {
      const next = (i) => {
        if (i >= ks.length) { res(thumbUrl(vid)); return; }
        const u = yimg(`https://i.ytimg.com/vi/${vid}/${ks[i]}.jpg`), im = new Image();
        im.onload = () => res(u); im.onerror = () => next(i + 1); im.src = u;
      };
      next(0);
    }).then((u) => { posterBest.set(vid, u); for (const el of document.querySelectorAll(`[data-poster="${vid}"]`)) el.style.backgroundImage = `url(${u})`; }));
  }
  return "none";
};
function thumbErr(img) {  // hq2 (no letterbox) -> hqdefault -> this server's proxy -> give up
  const n = img.dataset.n = (Number(img.dataset.n) || 0) + 1, hq = `https://i.ytimg.com/vi/${img.dataset.vid}/hqdefault.jpg`;
  if (n === 1 && !ytBlocked) img.src = hq;
  else if (n <= 2) img.src = `/api/img?u=${encodeURIComponent(hq)}`;
  else img.onerror = null;
}
function imgErr(img) { img.onerror = null; if (img.src.startsWith("https://")) img.src = `/api/img?u=${encodeURIComponent(img.src)}`; }
const thumb = (vid) => `<img loading="lazy" alt="" data-vid="${vid}" src="${ytBlocked ? thumbUrl(vid) : `https://i.ytimg.com/vi/${vid}/hq2.jpg`}" onerror="thumbErr(this)">`;
const STATUS = { new: "queued", triaging: "screening", triage_pass: "queued for review", triage_skip: "filtered out", evaluating: "agent reviewing…", evaluated: "reviewed", failed: "failed", unavailable: "unavailable" };
const I = {
  later: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7z"/></svg>',
  hide: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM4 12a8 8 0 0 1 12.9-6.3L5.7 16.9A7.9 7.9 0 0 1 4 12zm8 8a7.9 7.9 0 0 1-4.9-1.7L18.3 7.1A8 8 0 0 1 12 20z"/></svg>',
  listen: '<svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0-9 9v7a2 2 0 0 0 2 2h3v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h3a2 2 0 0 0 2-2v-7a9 9 0 0 0-9-9z"/></svg>',
  yt: '<svg viewBox="0 0 24 24"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7h-2v7zM14 3v2h3.6l-9.8 9.8 1.4 1.4L19 6.4V10h2V3h-7z"/></svg>',
  share: '<svg viewBox="0 0 24 24"><path d="M14 9V5l7 7-7 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11z"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M3.9 12a3.1 3.1 0 0 1 3.1-3.1h4V7H7a5 5 0 0 0 0 10h4v-1.9H7A3.1 3.1 0 0 1 3.9 12zM8 13h8v-2H8v2zm9-6h-4v1.9h4a3.1 3.1 0 0 1 0 6.2h-4V17h4a5 5 0 0 0 0-10z"/></svg>',
  dots: '<svg viewBox="0 0 24 24"><path d="M12 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm0 6a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M2 21h4V9H2v12zm20-11a2 2 0 0 0-2-2h-6.3l1-4.6v-.3c0-.4-.2-.8-.4-1.1L13.2 1 6.6 7.6C6.2 8 6 8.5 6 9v10a2 2 0 0 0 2 2h9c.8 0 1.5-.5 1.8-1.2l3-7.1c.1-.2.2-.5.2-.7v-2z"/></svg>',
  down: '<svg viewBox="0 0 24 24"><path d="M22 3h-4v12h4V3zM2 14a2 2 0 0 0 2 2h6.3l-1 4.6v.3c0 .4.2.8.4 1.1l1.1 1L17.4 16.4c.4-.4.6-.9.6-1.4V5a2 2 0 0 0-2-2H7c-.8 0-1.5.5-1.8 1.2l-3 7.1c-.1.2-.2.5-.2.7v2z"/></svg>',
  filt: '<svg viewBox="0 0 24 24"><path d="M10 18h4v-2h-4v2zM3 6v2h18V6H3zm3 7h12v-2H6v2z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>',
  video: '<svg viewBox="0 0 24 24"><path d="M10 8v8l6-4-6-4zm11-5H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm0 16H3V5h18v14z"/></svg>',
  home: '<svg viewBox="0 0 24 24"><path d="M12 3 2 12h3v8h6v-6h2v6h6v-8h3z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path d="M12 2l2.4 6.9H21l-5.4 4.1 2 7L12 15.8 6.4 20l2-7L3 8.9h6.6z"/></svg>',
  subs: '<svg viewBox="0 0 24 24"><path d="M4 6h16v2H4zm2-4h12v2H6zm14 8H4a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2zm-10 9v-6l5 3z"/></svg>',
  algo: '<svg viewBox="0 0 24 24"><path d="M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z"/></svg>',
  right: '<svg viewBox="0 0 24 24"><path d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path d="M12 1l2.2 6.8L21 10l-6.8 2.2L12 19l-2.2-6.8L3 10l6.8-2.2zM19 15l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/></svg>',
  list: '<svg viewBox="0 0 24 24"><path d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>',
  dive: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16zm1-13h-2v6l5 3 1-1.7-4-2.3z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24"><path d="M17.65 6.35A8 8 0 1 0 19.73 14h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>',
};

/* ---------- menu, theme ---------- */
const setMenu = (open) => { document.body.classList.toggle("menu-open", open); $("#scrim").hidden = !open; $("#menuBtn").setAttribute("aria-expanded", open); };
const menuIsDrawer = () => matchMedia("(max-width: 1000px)").matches || document.body.classList.contains("watching");
$("#menuBtn").addEventListener("click", () => {
  if (menuIsDrawer()) setMenu(!document.body.classList.contains("menu-open"));
  else document.body.classList.toggle("side-collapsed");
});
$("#scrim").addEventListener("click", () => setMenu(false));
// the theme button shows where a click takes you: a sun in dark mode, a moon in light mode
const THEME_ICON = { moon: "M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36A5.5 5.5 0 0 1 13.36 3.1 9 9 0 0 0 12 3z",
  sun: "M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10zM11 1h2v3h-2zm0 19h2v3h-2zM1 11h3v2H1zm19 0h3v2h-3zM4.22 5.64l1.42-1.42 2.12 2.12-1.42 1.42zm12.02 12.02 1.42-1.42 2.12 2.12-1.42 1.42zM4.22 18.36l2.12-2.12 1.42 1.42-2.12 2.12zM16.24 6.34l2.12-2.12 1.42 1.42-2.12 2.12z" };
const isDark = () => document.documentElement.dataset.theme === "dark";
const themeIcon = () => { const p = $("#themePath"); if (p) p.setAttribute("d", isDark() ? THEME_ICON.sun : THEME_ICON.moon); };
themeIcon();
$("#themeBtn").addEventListener("click", () => {
  const t = isDark() ? "light" : "dark"; document.documentElement.dataset.theme = t; try { localStorage.setItem("theme", t); } catch (e) {}  // raw string: the inline script in index.html reads it before app.js
  themeIcon();
});

/* ---------- router ---------- */
const ALIAS = { "/abonelikler": "/subscriptions", "/algoritma": "/algorithm", "/liste": "/library", "/hakkinda": "/about", "/gecmis": "/history", "/kategoriler": "/topics", "/ara": "/search" };
function go(path, replace = false) {
  if (replace) history.replaceState({}, "", path); else history.pushState({}, "", path);
  route();
}
/* A click on a link to another video starts its sound inside the click (iOS gesture rule), then navigates; the watch
   page picks up the playing sound (handoff, see below). Everything else is a plain in-app navigation. */
const VLINK = /^\/v\/([A-Za-z0-9_-]{11})(?:\?(.*))?$/;
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-link]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.origin !== location.origin || e.defaultPrevented) return;
  e.preventDefault(); setMenu(false);
  const href = a.getAttribute("href"), m = href.match(VLINK);
  if (m && canHandoff(m[1], a)) {
    const vi = vinfoOf(a, m[1]), t = Number(new URLSearchParams(m[2] || "").get("t")) || 0;
    handoff(vi, t || localPos.get(vi.vid) || vi.pos || 0, { href });
    return;
  }
  go(href, location.hash === "#sheet");  // a link inside a bottom sheet replaces the sheet's history entry (one Back leaves)
});
history.scrollRestoration = "manual";
let navPop = false;
window.addEventListener("popstate", () => {
  /* a change of the #hash only (a bottom sheet's history entry): never re-render the page; a sheet whose entry is
     gone (the back gesture) closes */
  if (location.pathname + location.search === lastPathKey) { if (location.hash !== "#sheet") closeSheet(false); return; }
  navPop = true; route();
});
const YT_LINK = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/;
$("#searchForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $("#q").value.trim(); if (!q) return;
  $("#q").blur();
  const m = q.match(YT_LINK);  // a pasted YouTube link opens the video directly
  go(m ? `/v/${m[1]}` : `/search?q=${encodeURIComponent(q)}`);
});

let cleanup = null, navSeq = 0, lastPathKey = null;
const pathVid = () => (location.pathname.match(/^\/v\/([A-Za-z0-9_-]{11})/) || [])[1] || null;
async function route() {
  const my = ++navSeq, pop = navPop; navPop = false;
  if (cleanup) { if (location.pathname.startsWith("/v/")) P._keepFs = fsKeep(); try { cleanup(); } catch (e) {} cleanup = null; }
  if (!location.pathname.startsWith("/v/")) dropFs();
  closePop(); closeSheet(true);
  if (ALIAS[location.pathname]) history.replaceState({}, "", ALIAS[location.pathname] + location.search + location.hash);
  if (location.hash === "#sheet") history.replaceState({}, "", location.pathname + location.search);  // a stale sheet entry
  lastPathKey = location.pathname + location.search;
  const p = location.pathname, qs = new URLSearchParams(location.search);
  const nav = p === "/" ? "home" : p === "/showcase" ? "showcase" : p === "/subscriptions" ? "subs" : p === "/algorithm" ? "algo" : p === "/library" ? (qs.get("t") === "liked" ? "liked" : qs.get("t") === "hidden" ? "" : "later") : p === "/history" ? "history" : p === "/topics" ? "cats" : p === "/about" ? "about" : "";
  $$("#side a").forEach((a) => a.classList.toggle("on", a.dataset.nav === nav));
  document.body.classList.toggle("watching", p.startsWith("/v/"));
  document.documentElement.classList.toggle("watch-phone", p.startsWith("/v/"));
  if (!p.startsWith("/v/")) document.body.classList.remove("theatre-on", "audio-cover");
  P.miniVis();
  document.title = TITLE;
  if (!(pop && p === "/" && feedFresh())) window.scrollTo(0, 0);  // a fresh feed puts back its own scroll position on Back
  try {
    if (p === "/") await pageFeed(qs.get("area"), qs.get("mode"), pop);
    else if (p === "/showcase") await pageShowcase();
    else if (p.startsWith("/v/")) await pageWatch(p.slice(3), qs.has("t") ? Number(qs.get("t")) || 0 : null, my);
    else if (p.startsWith("/c/")) await pageChannel(decodeURIComponent(p.slice(3)), qs.get("sort") || "latest");
    else if (p === "/search") await pageSearch(qs.get("q") || "");
    else if (p === "/subscriptions") await pageSubs();
    else if (p === "/algorithm") await pageAlgo();
    else if (p === "/library") await pageList(qs.get("t") || "later");
    else if (p === "/history") await pageHistory();
    else if (p === "/topics") await pageCats();
    else if (p === "/about") await pageAbout();
    else main.innerHTML = `<div class="empty">Page not found. <a href="/" data-link>Back to the feed</a></div>`;
  } catch (e) {
    if (my === navSeq) { dropFs(); main.innerHTML = `<div class="empty">Something went wrong: ${esc(e.message)}</div>`; }
  }
}

/* ---------- cards ---------- */
function metaLine(it) {
  const a = [];
  if (it.views != null) a.push(fmtViews(it.views));
  else if (it.recs) a.push(`${plural(it.recs, "HN recommendation")}`);
  if (it.upload_date) a.push(dateAgo(it.upload_date));
  else if (it.hn_first) a.push(`on HN since ${it.hn_first}`);
  return a.join(" · ");
}
const chanHref = (it) => it.channel_id ? `/c/${it.channel_id}` : it.channel ? `/c/name:${encodeURIComponent(it.channel)}` : "";
const chanLink = (it, cls = "chan") => it.channel ? `<a class="${cls}" href="${chanHref(it)}" data-link>${esc(it.channel)}</a>` : "";
const posOf = (it) => { const d = it.dur || it.duration, p = it.pos; return p > 0 && d && p < 0.95 * d ? Math.floor(p) : 0; };
const vattrs = (it) => {
  posCache.set(it.vid, { title: it.title, channel: it.channel, duration: it.duration || it.dur || null, pos: posOf(it) });
  return `data-vid="${it.vid}" data-title="${esc(it.title || "")}" data-channel="${esc(it.channel || "")}" data-dur="${it.duration || it.dur || ""}" data-pos="${posOf(it)}"`;
};
function cardHTML(it, o = {}) {
  const prog = it.pos && it.dur ? `<span class="prog"><i style="width:${Math.min(100, (100 * it.pos) / it.dur)}%"></i></span>` : "";
  const why = [it.pool_name, it.why].filter(Boolean).join(": ");
  return `<article class="card" ${vattrs(it)} data-later="${it.later ? 1 : 0}"${it.pool ? ` data-pool="${esc(it.pool)}"` : ""}>
    <a class="thumb" href="/v/${it.vid}" data-link>${thumb(it.vid)}${o.num ? `<span class="num">${o.num}</span>` : ""}${it.duration ? `<span class="dur">${fmtDur(it.duration)}</span>` : ""}${prog}</a>
    <div class="info">
      <div><a class="title" href="/v/${it.vid}" data-link title="${esc(it.title)}">${esc(it.title)}</a>
        <div class="meta"><div>${o.noChan ? "" : chanLink(it)}</div><div title="${esc(why)}">${it.source === "sub" ? `<span class="badge sub" title="From your subscriptions; agent score">${(it.quality ?? 0).toFixed(1)}</span>` : ""}${esc(metaLine(it))}</div></div>
        ${o.why && it.why ? `<div class="why">${esc(it.why)}</div>` : ""}</div>
      <button class="menu-btn" data-menu aria-label="Options">${I.dots}</button>
    </div>
  </article>`;
}
let popEl = null;
function closePop() { if (popEl) { popEl.remove(); popEl = null; } }
document.addEventListener("click", (e) => { if (popEl && !e.target.closest(".popmenu") && !e.target.closest("[data-menu]")) closePop(); });
function bindCards(root) {
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-menu]");
    if (b) {
      e.preventDefault();
      const card = b.closest(".card,.hrow");
      if (popEl && popEl.dataset.vid === card.dataset.vid) return closePop();
      closePop();
      const later = card.dataset.later === "1";
      popEl = document.createElement("div");
      popEl.className = "popmenu"; popEl.dataset.vid = card.dataset.vid;
      popEl.innerHTML = `<button data-do="listen">${I.listen}Listen in background</button>
        <button data-do="later">${I.later}${later ? "Remove from Watch later" : "Save to Watch later"}</button>
        ${card.classList.contains("hrow") ? `<button data-do="forget">${I.trash}Remove from history</button>` : `<button data-do="hide">${I.hide}Not interested</button>`}
        <button data-do="yt">${I.yt}Open on YouTube</button>`;
      document.body.appendChild(popEl);
      const r = b.getBoundingClientRect();
      const w = 236, left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w + window.scrollX));
      let top = r.bottom + window.scrollY + 4;
      if (r.bottom + 200 > window.innerHeight) top = r.top + window.scrollY - popEl.offsetHeight - 4;
      popEl.style.left = left + "px"; popEl.style.top = top + "px";
      popEl.addEventListener("click", async (ev) => {
        const x = ev.target.closest("[data-do]"); if (!x) return;
        const vid = card.dataset.vid; closePop();
        if (x.dataset.do === "listen") {
          P.play({ vid, title: card.dataset.title, channel: card.dataset.channel, duration: Number(card.dataset.dur) || null }, Number(card.dataset.pos) || 0);
        } else if (x.dataset.do === "later") {
          await api(`/api/video/${vid}/state`, { method: "POST", body: { later: !later } });
          card.dataset.later = later ? "0" : "1"; toast(!later ? "Saved to Watch later" : "Removed from Watch later");
        } else if (x.dataset.do === "hide") {
          await api(`/api/video/${vid}/state`, { method: "POST", body: { hidden: true, rating: -1 } });
          card.style.opacity = ".25"; card.style.pointerEvents = "none"; toast("Got it. You'll see less like this");
        } else if (x.dataset.do === "forget") {
          await api(`/api/history/${vid}`, { method: "DELETE" }); card.remove(); toast("Removed from history");
        } else if (x.dataset.do === "yt") window.open(`https://www.youtube.com/watch?v=${vid}`, "_blank", "noopener");
      });
    }
  });
}

/* =====================================================================
   BACKGROUND LISTENING: an <audio> element + Media Session that keeps
   playing with the screen off
   ===================================================================== */
/* Media events for telemetry: a document "htmedia" CustomEvent per play/pause/waiting/stalled/error and
   background-pause-detected (sound stopped while the page was hidden without the user asking); problems also go to
   the console. */
function htMedia(type, m, extra) {
  m = m || P.a;
  const isA = m === P.a, err = type === "error" && m.error;
  const detail = Object.assign({ type, el: isA ? "audio" : "video", vid: isA ? (P.cur && P.cur.vid) : m.dataset.vid, t: Math.round((m.currentTime || 0) * 10) / 10,
    paused: m.paused, ready: m.readyState, net: m.networkState, rate: m.playbackRate, hidden: document.visibilityState === "hidden", ts: Date.now() },
    err ? { code: m.error.code, message: m.error.message || "" } : {}, extra || {});
  try { document.dispatchEvent(new CustomEvent("htmedia", { detail })); } catch (e) {}
  if (!/^(play|pause|waiting)$/.test(type)) console.warn("[htmedia]", type, JSON.stringify(detail));
}
function watchMedia(m, on = () => true) {
  for (const k of ["play", "pause", "waiting", "stalled", "error"]) m.addEventListener(k, () => { if (on()) htMedia(k, m); });
}

const P = {
  a: $("#audio"), cur: null, wantPlay: false, pauseAsked: 0, hiddenAt: 0, playingAtHide: false, queue: [], session: null, played: 0, playedHidden: 0, wasHidden: false, lastW: null, lastT: null, lastSent: 0, unlocked: false, auto: false,
  rates: [1, 1.25, 1.5, 1.75, 2, 0.75],
  fmt() { return this.a.canPlayType('audio/mp4; codecs="mp4a.40.2"') ? "m4a" : "webm"; },
  src(vid, t = 0) { return (useHls ? `/api/hls/${vid}/audio.m3u8` : `/api/audio/${vid}.${this.fmt()}`) + (t > 1 ? `#t=${Math.floor(t)}` : ""); },
  // NOTE: on iOS play() must be called inside the user's tap, with no await in between.
  play(v, start = 0, queue = null, auto = false) {
    this.flush();
    if (this.cur && this.cur.vid !== v.vid) {
      this._lastPos = null;
      if (!this._goingBack) { const c = this.cur; this.back = (this.back || []).filter((x) => x.vid !== c.vid && x.vid !== v.vid).concat([{ vid: c.vid, title: c.title, channel: c.channel, duration: c.duration }]).slice(-50); }
    }
    this.cur = v; this.auto = auto;
    this.hist = (this.hist || []).filter((h) => h.vid !== v.vid).concat([{ vid: v.vid, title: v.title, channel: v.channel, duration: v.duration }]).slice(-50); this.played = 0; this.playedHidden = 0; this.lastT = null; this.lastW = null;
    this.wantPlay = true; this._errN = 0; this._pre = false; this._started = false; this._seekT = null;
    this.lastSent = Date.now();  // first history write after 15 s, not on the first timeupdate (it would overwrite the saved point with ~0)
    this.session = Math.random().toString(36).slice(2);
    if (queue) this.queue = queue.filter((q) => q.vid !== v.vid);
    const a = this.a;
    a.src = this.src(v.vid, start);
    a.muted = !!this.userMuted; a.playbackRate = ls.get("rate", 1);  // mute lasts for the session, like YouTube
    this._start = start;
    const pr = a.play();
    const quiet = this.quietOnce; this.quietOnce = false;
    if (pr) pr.catch((e) => { if (e.name !== "AbortError" && !quiet) toast("Couldn't start audio: " + e.message); });
    this.ui(); this.meta();
    if (!queue && !this.queue.length) this.fill();
    document.dispatchEvent(new CustomEvent("audiochange"));
    return pr;
  },
  async fill() {  // up next: the video's related videos
    if (!this.cur) return;
    try { const d = await api(`/api/video/${this.cur.vid}`); if (!this.queue.length) this.queue = upNext(d.related.map((r) => ({ vid: r.vid, title: r.title, channel: r.channel, duration: r.duration }))); } catch (e) {}
  },
  next(auto = false) {
    const n = this.queue.shift();
    if (!n) { toast("Nothing up next"); return; }
    return this.play(n, 0, null, auto === true);
  },
  /* the mini shows while a sound plays outside its own watch page (route-based, so no flash during a handoff) */
  miniVis() {
    const c = this.cur, b = document.body;
    const own = !!c && (this._handoff === c.vid || (b.classList.contains("watching") && pathVid() === c.vid && !b.classList.contains("audio-cover")));
    const m = $("#mini"), hide = !c || own;
    if (m.hidden !== hide) m.hidden = hide;
    b.classList.toggle("mini-on", !hide);
  },
  // a pause the user asked for (buttons, lock screen, the video's own controls); any other pause is the system's
  pause() { this.wantPlay = false; this.pauseAsked = Date.now(); this.a.pause(); },
  resume() { this.wantPlay = true; return this.a.play(); },
  reload(t) {  // same item, fresh request (after a network error or a stall); keeps the history session
    if (!this.cur) return;
    const a = this.a; this._start = t;
    a.src = this.src(this.cur.vid, t);
    a.playbackRate = ls.get("rate", 1);
    if (this.wantPlay) a.play().catch(() => {});
  },
  stop() { this.flush(); this.wantPlay = false; this.pauseAsked = Date.now(); this.a.pause(); this.a.removeAttribute("src"); this.a.load(); this.cur = null; this._handoff = null; this.miniVis(); if ("mediaSession" in navigator) navigator.mediaSession.metadata = null; document.dispatchEvent(new CustomEvent("audiochange")); },
  playing() { return !!this.cur && !this.a.paused; },
  seek(t) {  // some engines seek to the wrong place (end of file) in fragmented MP4: verified on 'seeked' and retried
    const d = this.a.duration; t = Math.max(0, isFinite(d) && d ? Math.min(t, d - 0.5) : t);
    this._seekT = t; this._seekAt = Date.now(); this._seekTry = 0;
    if (this.a.readyState < 1) { this._start = t; return; }  // nothing loaded yet (WebKit ignores the seek): loadedmetadata seeks
    this.a.currentTime = t;
  },
  ui() {
    const v = this.cur; if (!v) return;
    this.miniVis();
    $("#miniThumb").style.backgroundImage = `url(${thumbUrl(v.vid)})`;
    $("#miniThumb").href = $("#miniTitle").href = `/v/${v.vid}`;
    $("#miniTitle").textContent = v.title || v.vid;
    $("#miniRate").textContent = (ls.get("rate", 1) + "×").replace("0.", ".");
    this.tick();
  },
  tick() {
    const a = this.a, v = this.cur; if (!v) return;
    const d = a.duration && isFinite(a.duration) ? a.duration : v.duration;
    $("#miniSub").textContent = `${v.channel ? v.channel + " · " : ""}${fmtDur(a.currentTime)}${d ? " / " + fmtDur(d) : ""}`;
    if (d && !this._drag) { const sk = $("#miniSeek"); sk.value = Math.round((1000 * a.currentTime) / d); sk.style.setProperty("--p", (sk.value / 10) + "%"); }
    $("#mini").classList.toggle("paused", a.paused);
    $("#miniPlayPath").setAttribute("d", a.paused ? "M8 5v14l11-7z" : "M6 19h4V5H6v14zm8-14v14h4V5h-4z");
  },
  meta() {
    if (!("mediaSession" in navigator) || !this.cur) return;
    const v = this.cur;
    navigator.mediaSession.metadata = new MediaMetadata({ title: v.title || v.vid, artist: v.channel || "", album: "HackerTune",
      artwork: [{ src: thumbUrl(v.vid), sizes: "480x360", type: "image/jpeg" }, { src: yimg(`https://i.ytimg.com/vi/${v.vid}/mqdefault.jpg`), sizes: "320x180", type: "image/jpeg" }] });
  },
  pos() {
    const a = this.a, d = a.duration;
    if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState || !d || !isFinite(d)) return;
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(a.currentTime, d), playbackRate: a.playbackRate }); } catch (e) {}
  },
  /* the element the sound comes from: <audio>, or the watch page's <video> while it plays in the iPhone's native full
     screen (vSound, set by mountControls; the native controls then drive what is heard) */
  el() { return this.vSound || this.a; },
  account() {  // accumulate time actually played. JS may sleep on a locked screen: an interval counts if it fits the elapsed wall clock
    const m = this.el(), t = m.currentTime, now = performance.now();
    if (this.lastT != null && !m.paused) {
      const d = t - this.lastT, wall = (now - (this.lastW || now)) / 1000;
      if (d > 0 && d <= wall * (m.playbackRate || 1) + 3) {
        const s = d / (m.playbackRate || 1);
        this.played += s;
        if (document.visibilityState === "hidden" || this.wasHidden) this.playedHidden += s;
      }
    }
    if (document.visibilityState === "visible") this.wasHidden = false;
    this.lastT = t; this.lastW = now;
  },
  flush(beacon = false) {  // write to watch history
    if (!this.cur || !this.session) return;
    this.account();
    const pos = this.vSound ? this.vSound.currentTime : this._seekT != null && Date.now() - this._seekAt < 20000 ? this._seekT : this.a.currentTime || this._start || 0, dur = (isFinite(this.a.duration) && this.a.duration) || this.cur.duration || null;
    // nothing new since the last write of this session: send nothing (a handoff never writes a 0-second row)
    if (this.played === 0 && this.playedHidden === 0 && this._lastPos != null && this._lastSession === this.session && Math.abs(pos - this._lastPos) < 1) return;
    if (this.played === 0 && this.playedHidden === 0 && this._lastPos == null && !this._started && pos < 1) return;
    this._lastPos = pos; this._lastSession = this.session;
    localPos.set(this.cur.vid, pos, dur);
    const body = JSON.stringify({ pos, dur, delta: Math.round(this.played * 10) / 10, hidden: Math.round(this.playedHidden * 10) / 10, mode: this.withVideo === this.cur.vid ? "video" : "audio", session: this.session });
    this.played = 0; this.playedHidden = 0; this.lastSent = Date.now();
    sendProgress(this.cur.vid, body, beacon);
  },
  unlock() {  // iOS: treat the audio element as user-started on the first tap, for the automatic switch when the screen locks
    // (YouTube iframe only: the proxy player starts the sound in the tap itself, so no early src swaps there)
    if (this.unlocked || this.cur || ytBlocked) return; this.unlocked = true;
    const a = this.a; a.muted = true;
    a.src = "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=";
    const pr = a.play(); const done = () => { a.muted = false; if ((a.getAttribute("src") || "").startsWith("data:")) { a.pause(); a.removeAttribute("src"); } };
    if (pr) pr.then(done, done); else done();
  },
};
function sendProgress(vid, body, beacon) {
  if (beacon && navigator.sendBeacon) { navigator.sendBeacon(`/api/video/${vid}/progress`, new Blob([body], { type: "application/json" })); return; }
  fetch(`/api/video/${vid}/progress`, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
}
(() => {
  const a = P.a;
  watchMedia(a, () => !!P.cur);
  a.addEventListener("timeupdate", () => {
    if (!P.cur) return;
    P.account(); P.tick();
    if (Date.now() - P.lastSent > 15000) P.flush();
    if (!P._posT || Date.now() - P._posT > 5000) { P._posT = Date.now(); P.pos(); }
    if (P._errN && a.currentTime - P._errT > 60) P._errN = 0;
    // warm the server's stream URL for the next item, so autoplay on a locked phone starts without a long silent gap
    const d = a.duration, n = P.queue[0];
    if (!P._pre && n && isFinite(d) && d - a.currentTime < 90 && ls.get("autonext", true)) {
      P._pre = true; fetch(P.src(n.vid), useHls ? {} : { headers: { Range: "bytes=0-1" } }).then((r) => r.body && r.body.cancel()).catch(() => {});
    }
  });
  a.addEventListener("playing", () => {
    if (!P.cur) return;
    P._started = true; P.everPlayed = true;
    if (P._clickStart && P._clickStart.vid === P.cur.vid) { P._clickStart = null; }
    if (P._handoff === P.cur.vid) { P._handoff = null; P.miniVis(); }
  });
  a.addEventListener("loadedmetadata", () => { if (P._start > 1 && Math.abs(a.currentTime - P._start) > 3) P.seek(P._start); P.pos(); P.tick(); });
  a.addEventListener("seeked", () => {
    if (P._seekT == null || Date.now() - P._seekAt > 20000) return;
    if (Math.abs(a.currentTime - P._seekT) > 5 && P._seekTry < 3) { P._seekTry++; a.currentTime = P._seekT; } else P._seekT = null;
  });
  a.addEventListener("play", () => { if (P.cur) { P.wantPlay = true; P.lastT = a.currentTime; P.tick(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "playing"; document.dispatchEvent(new CustomEvent("audiochange")); } });
  a.addEventListener("pause", () => {
    if (!P.cur) return;
    P.flush(); P.tick(); if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; document.dispatchEvent(new CustomEvent("audiochange"));
    if (document.visibilityState === "hidden" && !a.ended && Date.now() - P.pauseAsked > 1500 && !P._bgSeen) {
      P._bgSeen = true; const since = Date.now() - P.hiddenAt;
      htMedia("background-pause-detected", a, { sinceHidden: since });
      // paused by the lock / app switch itself: try once to keep going (a call or Siri pauses later and is left alone)
      if (since < 4000) setTimeout(() => { if (P.cur && a.paused && P.wantPlay && document.visibilityState === "hidden") a.play().then(() => htMedia("background-resume", a), (e) => htMedia("background-resume-failed", a, { message: e.message })); }, 400);
    }
  });
  a.addEventListener("ended", () => {
    if (!P.cur) return;
    if (P._seekT != null && Date.now() - P._seekAt < 20000 && isFinite(a.duration) && P._seekT < a.duration - 10) { a.currentTime = P._seekT; a.play().catch(() => {}); return; }  /* fake end */ P.flush();
    if (P.endHook && P.endHook()) { P.tick(); return; }  // the watch page shows its end screen (countdown to the next video)
    if (ls.get("autonext", true) && P.queue.length) P.next(); else P.tick(); });
  a.addEventListener("error", () => {
    if (!P.cur || !a.error) return;
    const t = a.currentTime || P._start || 0;
    if ((P._errN = (P._errN || 0) + 1) <= 3) { P._errT = t; setTimeout(() => { if (P.cur && a.error) P.reload(t); }, 1000 * P._errN); return; }
    document.dispatchEvent(new CustomEvent("ht:audioerr", { detail: { code: a.error.code, message: a.error.message || "" } }));
    if (!(document.body.classList.contains("watching") && pathVid() === P.cur.vid)) toast("Audio stream error (" + a.error.code + "). Try again.");
  });
  // a stream that stopped delivering (e.g. a request that died while the phone was locked): fresh request, same spot
  setInterval(() => {
    if (!P.cur || a.paused || a.ended || !P._started) { P._stallAt = 0; return; }
    if (P._stallPos !== a.currentTime || !P._stallAt) { P._stallPos = a.currentTime; P._stallAt = Date.now(); return; }
    if (Date.now() - P._stallAt > 20000 && a.readyState < 3) { htMedia("stall-reload", a); P._stallAt = 0; P.reload(a.currentTime); }
  }, 5000);
  $("#miniPlay").onclick = () => { if (!P.cur) return; a.paused ? P.resume() : P.pause(); };
  $("#miniBack").onclick = () => P.seek(a.currentTime - 10);
  $("#miniFwd").onclick = () => P.seek(a.currentTime + 10);
  $("#miniNext").onclick = () => P.next();
  document.addEventListener("audiochange", () => P.miniVis());
  $("#miniClose").onclick = () => P.stop();
  $("#miniRate").onclick = () => { const r = ls.get("rate", 1); const n = P.rates[(P.rates.indexOf(r) + 1) % P.rates.length]; ls.set("rate", n); a.playbackRate = n; P.ui(); };
  const sk = $("#miniSeek");
  sk.addEventListener("input", () => { P._drag = true; sk.style.setProperty("--p", sk.value / 10 + "%"); });
  sk.addEventListener("change", () => { P._drag = false; const d = a.duration || (P.cur && P.cur.duration); if (d) P.seek((sk.value / 1000) * d); });
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession, h = (k, f) => { try { ms.setActionHandler(k, f); } catch (e) {} };
    // (iPhone native full screen: the <video> is the sound, so the lock screen / Control Center buttons drive it)
    const vs = () => P.vSound, vsSeek = (t) => { const v = vs(); try { v.currentTime = Math.max(0, Math.min(t, (v.duration || t + 1) - 0.25)); } catch (e) {} };
    h("play", () => { if (vs()) vs().play().catch(() => {}); else P.resume(); }); h("pause", () => { if (vs()) vs().pause(); else P.pause(); });
    h("seekbackward", (d) => { const s = (d && d.seekOffset) || 10; if (vs()) vsSeek(vs().currentTime - s); else P.seek(a.currentTime - s); });
    h("seekforward", (d) => { const s = (d && d.seekOffset) || 10; if (vs()) vsSeek(vs().currentTime + s); else P.seek(a.currentTime + s); });
    h("seekto", (d) => { if (vs()) { vsSeek(d.seekTime); return; } P.seek(d.seekTime); P.pos(); });
    // a watch page on screen moves itself to the next video (handoff: no stale page, no mini card flash, full screen kept)
    h("nexttrack", () => { if (!(document.visibilityState === "visible" && P.nextHook && P.nextHook())) P.next(); });
    h("previoustrack", () => { if (vs()) vsSeek(0); else P.seek(0); });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { P.hiddenAt = Date.now(); P.playingAtHide = P.playing(); P._bgSeen = false; P.account(); P.wasHidden = true; P.flush(true); return; }
    if (!P.cur) return;
    P.account(); P.flush();
    if (P.playingAtHide && a.paused && !a.ended && P.pauseAsked < P.hiddenAt && !P._bgSeen) htMedia("background-pause-detected", a, { onWake: true, hiddenMs: Date.now() - P.hiddenAt });
  });
  window.addEventListener("pagehide", () => P.flush(true));
  const unlock = () => { P.unlock(); document.removeEventListener("touchend", unlock, true); document.removeEventListener("click", unlock, true); };
  document.addEventListener("touchend", unlock, true); document.addEventListener("click", unlock, true);
})();

/* ---------- handoff: start a video's sound inside the click, then show its page ---------- */
const posCache = new Map();  // vid -> {title, channel, duration, pos} from every rendered card, for Back/Forward starts
const upNext = (q) => { const seen = new Set((P.hist || []).map((h) => h.vid)); return (q || []).filter((x) => !seen.has(x.vid)); };
function vinfoOf(a, vid) {
  const el = a.closest("[data-vid]") || a;
  const d = el.dataset || {}, c = posCache.get(vid) || {};
  return { vid, title: d.title || a.dataset.title || c.title || "", channel: d.channel || c.channel || "",
    duration: Number(d.dur) || c.duration || null, pos: Number(d.pos) || 0 };
}
function canHandoff(vid, a) {
  if (!ytBlocked) return false;
  return !(P.cur && P.cur.vid === vid);
}
/* full screen across a video change: handoff/route note it here before the old page's cleanup; the next mountControls
   takes it over (P._keepFs = "real": <html> is element-fullscreen; "pseudo": the CSS layout only) */
const fsEl = () => document.fullscreenElement || document.webkitFullscreenElement;
const exitFs = () => { try { const r = (document.exitFullscreen || document.webkitExitFullscreen).call(document); if (r && r.catch) r.catch(() => {}); } catch (e) {} };
const fsKeep = () => (document.documentElement.classList.contains("pfs") ? (fsEl() ? "real" : "pseudo") : null);
function dropFs() {
  P._keepFs = null;
  if (!document.documentElement.classList.contains("pfs")) return;
  document.documentElement.classList.remove("pfs");
  if (fsEl() === document.documentElement) exitFs();
}
function handoff(vi, start, o = {}) {
  P._keepFs = fsKeep();
  if (cleanup) { try { cleanup(); } catch (e) {} cleanup = null; }
  P._handoff = vi.vid;
  P.withVideo = vi.vid;
  P.quietOnce = true;
  const pr = o.viaNext ? P.next(o.auto) : P.play({ vid: vi.vid, title: vi.title, channel: vi.channel, duration: vi.duration }, start || 0, [], o.auto === true);
  if (!P.cur) { P._handoff = null; dropFs(); return; }
  P._clickStart = { vid: P.cur.vid, rejected: false, start: start || 0 };
  const cs = P._clickStart;
  if (pr) pr.catch(() => { if (P._clickStart === cs) { cs.rejected = true; if (P._handoff === cs.vid) P._handoff = null; document.dispatchEvent(new CustomEvent("ht:startfail")); } });
  go(o.href || `/v/${P.cur.vid}`, location.hash === "#sheet");  // from inside a bottom sheet: the link replaces its #sheet entry
}

// the autoplay switch (player bar or Up next header): one delegated listener remembers it
document.addEventListener("change", (e) => { if (e.target && e.target.id === "autonext") ls.set("autonext", e.target.checked); });

/* ---------- bottom sheets (phone / touch): description, comments ---------- */
let sheetEl = null;
function sheetTop() {
  const pl = $("#player");
  document.documentElement.style.setProperty("--sheet-top", (pl && isPhoneW() ? Math.max(0, Math.round(pl.getBoundingClientRect().bottom)) : 0) + "px");
}
const isPhoneW = () => matchMedia("(max-width: 640px)").matches;
const sheetMode = () => matchMedia("(pointer: coarse), (max-width: 640px)").matches;
function sheet(title, node, onClose) {
  closeSheet(true);
  sheetTop();
  const scrim = document.createElement("div"); scrim.className = "sheet-scrim";
  const el = document.createElement("div"); el.className = "bsheet"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="sheet-hd"><b>${esc(title)}</b><button class="ib sheet-x" aria-label="Close">${I.close}</button></div><div class="sheet-bd"></div>`;
  el.querySelector(".sheet-bd").appendChild(node);
  document.body.append(scrim, el);
  document.documentElement.classList.add("sheet-open");
  sheetEl = { el, scrim, onClose, back: document.activeElement };
  const bd = el.querySelector(".sheet-bd"); bd.tabIndex = -1;  // focus in the sheet: Space / arrows scroll it, not the player behind
  try { bd.focus({ preventScroll: true }); } catch (e) {}
  const close = () => closeSheet(false, true);
  scrim.addEventListener("click", close);
  el.querySelector(".sheet-x").addEventListener("click", close);
  let y0 = null; const hd = el.querySelector(".sheet-hd");
  hd.addEventListener("touchstart", (e) => { y0 = e.touches[0].clientY; }, { passive: true });
  hd.addEventListener("touchend", (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 80) close(); y0 = null; });
  if (location.hash !== "#sheet") location.hash = "sheet";
  return el;
}
/* fromRoute: the page is going away (no history step). byUser: X/scrim/Escape: step back over the #sheet entry. */
function closeSheet(fromRoute, byUser) {
  if (!sheetEl) return;
  const s = sheetEl; sheetEl = null;
  try { if (s.onClose) s.onClose(); } catch (e) {}
  s.el.remove(); s.scrim.remove();
  document.documentElement.classList.remove("sheet-open");
  if (!fromRoute && s.back && s.back !== document.body && document.body.contains(s.back)) try { s.back.focus({ preventScroll: true }); } catch (e) {}
  if (byUser && location.hash === "#sheet") history.back();
}
window.addEventListener("hashchange", () => { if (location.hash !== "#sheet") closeSheet(false); });
window.addEventListener("resize", () => { if (sheetEl) sheetTop(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheetEl) closeSheet(false, true); });

/* ---------- YouTube IFrame API ---------- */
let ytReady = null;
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res, rej) => {
    if (window.YT && window.YT.Player) return res(window.YT);
    const fail = () => { ytBlocked = true; rej(new Error("YouTube unreachable")); };
    if (ytBlocked) return fail();  // proxy mode: never load YouTube's script
    const t = setTimeout(fail, 10000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(t); res(window.YT); };
    const s = document.createElement("script"); s.src = "https://www.youtube.com/iframe_api"; s.async = true;
    s.onerror = () => { clearTimeout(t); fail(); };
    document.head.appendChild(s);
  });
  ytReady.catch(() => {});
  return ytReady;
}

/* Stand-in for YT.Player when YouTube is unreachable: a muted <video> fed by this server's stream proxy. It is picture
   only; the sound always comes from the <audio> player, so the watch page runs in hybrid mode. Implements the calls the
   watch page makes. */
class NativePlayer {
  constructor(id, o) {
    const vd = document.createElement("video"), ev = o.events || {}, start = (o.playerVars || {}).start || 0;
    // muted as attribute too: an element that is never audible never competes with <audio> for the OS media session
    vd.id = id; vd.muted = vd.defaultMuted = true; vd.setAttribute("muted", ""); vd.playsInline = true; vd.setAttribute("playsinline", ""); vd.preload = "metadata";
    vd.dataset.vid = o.videoId; watchMedia(vd);
    // no native controls: the watch page draws its own (mountControls), which drive the sound player P
    vd.controls = false; vd.disableRemotePlayback = true; vd.disablePictureInPicture = false;
    /* HLS: the master playlist (picture + its sound rendition). Muted here, but the iPhone's native full screen unmutes
       it and hands it the sound (mountControls); the raw .mp4 picture file has no sound track (data-sound empty). */
    vd.poster = thumbUrl(o.videoId); vd.src = useHls ? `/api/hls/${o.videoId}.m3u8` : `/api/audio/${o.videoId}.mp4`;
    vd.dataset.sound = useHls ? "1" : "";
    // captions from YouTube's caption track, through the server; turned on/off with the player's CC button, remembered
    const tr = document.createElement("track");
    tr.kind = "subtitles"; tr.label = "Captions"; tr.src = `/api/captions/${o.videoId}.vtt`; vd.appendChild(tr);
    document.getElementById(id).replaceWith(vd);
    const tt = vd.textTracks[0];
    if (tt) { tt.mode = ls.get("cc", false) ? "showing" : "hidden"; vd.textTracks.addEventListener("change", () => ls.set("cc", tt.mode === "showing")); }
    this.v = vd; this.st = -1;
    const set = (st) => { if (st === this.st) return; this.st = st; if (ev.onStateChange) ev.onStateChange({ data: st, target: this }); };
    vd.addEventListener("playing", () => set(1)); vd.addEventListener("pause", () => set(2));
    vd.addEventListener("ended", () => set(0)); vd.addEventListener("waiting", () => set(3));
    this.initSeekAt = 0;
    vd.addEventListener("loadedmetadata", () => { if (start && vd.currentTime < 1) { this.initSeekAt = Date.now(); vd.currentTime = start; } }, { once: true });
    setTimeout(() => { if (ev.onReady) ev.onReady({ target: this }); }, 0);
  }
  getPlayerState() { return this.st; }
  getCurrentTime() { return this.v.currentTime || 0; }
  getDuration() { return this.v.duration || 0; }
  seekTo(t) { try { this.v.currentTime = t; } catch (e) {} }
  playVideo() { this.v.play().catch(() => {}); }
  pauseVideo() { this.v.pause(); }
  mute() { this.v.muted = true; }
  isMuted() { return this.v.muted; }  // the real flag: sync() re-mutes a picture that got its sound back by itself
  getPlaybackRate() { return this.v.playbackRate; }
  setPlaybackRate(r) { this.v.playbackRate = r; }
  destroy() { this.v.removeAttribute("src"); this.v.load(); }
}

/* ---------- feed (home) ---------- */
const segBar = (on, extra = "") => `<div class="bar-top"><nav class="seg" aria-label="View"><a href="/" data-link class="${on === "feed" ? "on" : ""}">${I.home}Feed</a><a href="/showcase" data-link class="${on === "showcase" ? "on" : ""}">${I.star}Showcase</a></nav>${extra}</div>`;
const welcomeHTML = () => `<section class="welcome" id="welcome">
  <button class="ib x" id="wx" aria-label="Dismiss">${I.close}</button>
  <h2>Welcome to HackerTune</h2>
  <p>Your feed starts with the videos Hacker News readers have been recommending to each other since 2007. Three ways to make it yours:</p>
  <div class="steps3">
    <a class="step" href="/subscriptions" data-link><span class="ic">${I.subs}</span><span><b>Bring your subscriptions</b><span>Agents watch new uploads from your channels and only let the good ones through.</span></span></a>
    <a class="step" href="/algorithm" data-link><span class="ic">${I.algo}</span><span><b>Tell the algorithm what you want</b><span>In plain words, like “more hardware, less politics”.</span></span></a>
    <a class="step" href="/showcase" data-link><span class="ic">${I.star}</span><span><b>Open your showcase</b><span>Series and surprising picks your curator agent chose for you.</span></span></a>
  </div>
</section>`;
/* Back to the feed puts back the same cards at the same scroll position (no refetch), within the seed's 10 minutes */
let feedCache = null;
const feedFresh = () => !!feedCache && feedCache.key === location.href && Date.now() - feedCache.at < 10 * 60e3;
async function pageFeed(area, mode, pop) {
  state.area = area || null;
  state.mode = mode === "explore" ? "explore" : null;
  const fc = feedCache;
  const restore = pop && feedFresh();
  if (restore) { state.seed = fc.seed; state.seedAt = fc.seedAt; }
  // a new feed session (seed) when coming back after a while: the server skips cards it already showed
  if (!state.seedAt || Date.now() - state.seedAt > 10 * 60e3) { state.seed = String(Math.floor(Math.random() * 1e6)); state.seedAt = Date.now(); }
  if (!state.areas) state.areas = await api("/api/areas").catch(() => []);
  const me = await api("/api/me").catch(() => null);
  state.me = me;
  const first = me && !me.channels && !me.liked && !(me.profile && (me.profile.more || []).length) && !ls.get("welcomeDone", false);
  const showF = !!state.area || ls.get("filtersOpen", false);
  main.innerHTML = `
    ${first ? welcomeHTML() : ""}
    ${segBar("feed", `<button class="fbtn ${showF ? "on" : ""}" id="fbtn">${I.filt}Filters</button>
      <button class="fbtn ${state.mode ? "on" : ""}" id="xbtn" title="Fields you haven't explored yet">${I.spark}Explore</button>
      <div class="chips" id="areas" ${showF ? "" : "hidden"}>
        <button class="chip ${!state.area ? "on" : ""}" data-area="">All</button>
        ${state.areas.map((a) => `<button class="chip ${state.area === a.id ? "on" : ""}" data-area="${a.id}">${esc(a.name)}</button>`).join("")}
      </div>`)}
    <div class="grid" id="grid">${Array.from({ length: 9 }, () => `<div><div class="skel" style="aspect-ratio:16/9"></div></div>`).join("")}</div>
    <button class="btn more" id="more" hidden>Load more</button>`;
  if ($("#wx")) $("#wx").onclick = () => { ls.set("welcomeDone", true); $("#welcome").remove(); };
  $("#fbtn").onclick = () => { const h = !$("#areas").hidden; $("#areas").hidden = h; $("#fbtn").classList.toggle("on", !h); ls.set("filtersOpen", !h); };
  $("#areas").addEventListener("click", (e) => { const c = e.target.closest(".chip"); if (!c) return; go(c.dataset.area ? `/?area=${c.dataset.area}${state.mode ? "&mode=explore" : ""}` : (state.mode ? "/?mode=explore" : "/")); });
  $("#xbtn").onclick = () => { const q = new URLSearchParams(); if (state.area) q.set("area", state.area); if (!state.mode) q.set("mode", "explore"); go(q.toString() ? `/?${q}` : "/"); };
  bindCards($("#grid"));
  let page = 0, loading = false;
  if (restore) {
    const g = $("#grid"); g.innerHTML = fc.html; page = fc.page; $("#more").hidden = !fc.more;
    const h = P.hist && P.hist[P.hist.length - 1], card = h && g.querySelector(`.card[data-vid="${h.vid}"]`);
    if (card && P.cur && P.cur.vid === h.vid) {
      const d = (isFinite(P.a.duration) && P.a.duration) || Number(card.dataset.dur) || 0, t = P.a.currentTime || 0;
      if (d && t > 0) {
        let bar = card.querySelector(".prog i");
        if (!bar) { card.querySelector("a.thumb").insertAdjacentHTML("beforeend", `<span class="prog"><i></i></span>`); bar = card.querySelector(".prog i"); }
        bar.style.width = Math.min(100, (100 * t) / d) + "%"; card.dataset.pos = t < 0.95 * d ? Math.floor(t) : 0;
      }
    }
    requestAnimationFrame(() => window.scrollTo(0, fc.y));
  }
  const fkey = location.href;
  const save = () => { const g = $("#grid"); if (g) feedCache = { key: fkey, html: g.innerHTML, page, more: !$("#more").hidden, seed: state.seed, seedAt: state.seedAt, y: window.scrollY, at: Date.now() }; };
  const load = async () => {
    if (loading) return; loading = true;
    const d = await api(`/api/feed?page=${page}&seed=${state.seed}${state.area ? `&area=${state.area}` : ""}${state.mode ? "&mode=explore" : ""}`);
    const g = $("#grid"); if (!g) return;
    if (page === 0) g.innerHTML = "";
    g.insertAdjacentHTML("beforeend", d.items.map((it) => cardHTML(it)).join("") || (page === 0 ? `<div class="empty">No videos left with this filter.</div>` : ""));
    $("#more").hidden = !d.more; page++; loading = false;
  };
  if (!restore) await load();
  if (!$("#more")) return;
  $("#more").onclick = load;
  const io = new IntersectionObserver((en) => { if (en[0].isIntersecting && !$("#more").hidden) load(); }, { rootMargin: "800px" });
  io.observe($("#more"));
  cleanup = () => { io.disconnect(); save(); };
}

/* ---------- showcase: shelves curated by the personal curator agent ---------- */
const KIND = { picks: ["Picked for you", I.star], series: ["Series", I.list], wildcard: ["Wildcards", I.spark], deep_dive: ["Deep dive", I.dive] };
async function pageShowcase() {
  document.title = `Showcase - ${TITLE}`;
  main.innerHTML = `${segBar("showcase")}
    <div class="sc-head"><div><h1>Showcase</h1><p>Hand-picked by your curator agent from what you watch, like and tell it, plus a few things you would never have searched for.</p></div>
      <div class="sc-meta"><span id="scWhen"></span><button class="btn small" id="scRefresh">${I.refresh}New edition</button></div></div>
    <div id="sc"><div class="sc-wait"><div class="spinner"></div></div></div>`;
  let timer = null, asked = false;
  const shelf = (s) => {
    const [label, icon] = KIND[s.kind] || [s.kind, I.star];
    const items = (s.items || []).filter((x) => x && x.vid);
    if (!items.length) return "";
    return `<section class="shelf ${esc(s.kind)}">
      <div class="shelf-hd"><div><span class="kind">${icon}${esc(label)}</span><h2>${esc(s.title)}</h2>${s.blurb ? `<p>${esc(s.blurb)}</p>` : ""}</div>
        <div class="shelf-nav"><button class="ib" data-scroll="-1" aria-label="Scroll left">${I.left}</button><button class="ib" data-scroll="1" aria-label="Scroll right">${I.right}</button></div></div>
      <div class="rowx">${items.map((it, i) => cardHTML(it, { why: true, num: s.kind === "series" ? i + 1 : 0 })).join("")}</div></section>`;
  };
  const draw = (d) => {
    const sc = $("#sc"); if (!sc) return;
    $("#scWhen").textContent = d.status === "pending" ? "Curator is preparing a new edition…" : d.generated_at ? `Updated ${ago(d.generated_at)}` : "";
    $("#scRefresh").disabled = d.status === "pending";
    const list = [...(d.shelves || [])], wi = list.findIndex((s) => s.kind === "wildcard");
    if (wi > 1) list.splice(1, 0, list.splice(wi, 1)[0]);  // the surprising shelf goes second, not buried at the bottom
    const shelves = list.map(shelf).join("");
    if (shelves) { sc.innerHTML = shelves; return; }
    sc.innerHTML = `<div class="sc-wait"><div class="spinner"></div><b>Your curator is picking videos</b><span>It reads your history, likes and algorithm notes, then looks well beyond them. This usually takes a few minutes; the page updates by itself.</span></div>`;
  };
  const load = async () => {
    const d = await api("/api/showcase").catch(() => ({ status: "none", shelves: [] }));
    if (!$("#sc")) return;
    if (d.status === "none" && !(d.shelves || []).length && !asked) { asked = true; await api("/api/showcase/refresh", { method: "POST" }).catch(() => {}); d.status = "pending"; }
    draw(d);
    clearTimeout(timer); if (d.status === "pending") timer = setTimeout(load, 15000);
  };
  $("#scRefresh").onclick = async () => {
    try { const r = await api("/api/showcase/refresh", { method: "POST" }); toast(r.error === "rate_limited" ? "A new edition was made recently. Try again in a bit" : "Your curator is preparing a new edition"); } catch (e) { toast(e.message); }
    load();
  };
  main.addEventListener("click", scrollHandler);
  function scrollHandler(e) { const b = e.target.closest("[data-scroll]"); if (!b) return; const row = b.closest(".shelf").querySelector(".rowx"); row.scrollBy({ left: Number(b.dataset.scroll) * row.clientWidth * 0.9, behavior: "smooth" }); }
  bindCards($("#sc"));
  await load();
  cleanup = () => { clearTimeout(timer); main.removeEventListener("click", scrollHandler); };
}

async function pageSearch(q) {
  $("#q").value = q;
  document.title = `${q} - ${TITLE}`;
  main.innerHTML = `<div class="srch"><section id="srCat" hidden></section>
    <section><div class="shelf-hd"><div><span class="kind">YouTube</span></div></div>
      <div id="srYt"><div class="sc-wait"><div class="spinner"></div>Searching YouTube</div></div></section>
    <section id="srLoose" hidden></section></div>`;
  const sec = (title, sub, items) => `<div class="shelf-hd"><div><span class="kind">${title}</span>${sub ? `<p>${sub}</p>` : ""}</div></div>
    <div class="grid">${items.map((it) => cardHTML(it)).join("")}</div>`;
  bindCards(main.firstElementChild);
  const [cat, ytr] = await Promise.allSettled([api(`/api/search?q=${encodeURIComponent(q)}`), api(`/api/search/youtube?q=${encodeURIComponent(q)}`)]);
  if (!$("#srYt")) return;  // navigated away
  const items = cat.status === "fulfilled" ? cat.value.items : [];
  const strong = items.filter((i) => i.strong), loose = items.filter((i) => !i.strong);
  const ytItems = ytr.status === "fulfilled" ? ytr.value.items : null;
  if (strong.length) { $("#srCat").hidden = false; $("#srCat").innerHTML = sec("On HackerTune", "From the curated catalog", strong.slice(0, 16)); }
  $("#srYt").innerHTML = ytItems == null ? `<div class="empty">YouTube search failed: ${esc(ytr.reason?.message || "error")}</div>`
    : ytItems.length ? `<div class="grid">${ytItems.map((it) => cardHTML(it)).join("")}</div>` : `<div class="empty">Nothing on YouTube for that.</div>`;
  if (!strong.length && (ytItems == null || !ytItems.length) && loose.length) {
    $("#srLoose").hidden = false; $("#srLoose").innerHTML = sec("Loosely related on HackerTune", "", loose.slice(0, 12));
  }
}

async function pageChannel(ref, sort) {
  main.innerHTML = `<div class="chpage"><div class="sc-wait"><div class="spinner"></div>Reading the channel</div></div>`;
  const d = await api(`/api/channel/${encodeURIComponent(ref)}`);
  const ch = d.channel, cid = ch.channel_id, st = d.stats;
  if (ref !== cid) history.replaceState({}, "", `/c/${cid}${location.search}`);
  document.title = `${ch.name} - ${TITLE}`;
  const chips = [
    ch.followers ? `${fmtViews(ch.followers).replace(/ views?$/, "")} subscribers` : "",
    st.listed ? plural(st.listed, "video") + (st.listed >= 200 ? "+" : "") : "",
    st.hn_videos ? `<span class="hnchip">${plural(st.hn_videos, "video")} recommended on HN</span>` : "",
    st.evaluated ? `agent avg ${st.avg_score}/10 over ${plural(st.evaluated, "video")}` : "",
  ].filter(Boolean);
  const SORTS = [["latest", "Latest"], ["popular", "Popular"], ["hn", "HN picks"]].filter(([k]) => k !== "hn" || st.hn_videos || st.evaluated);
  if (!SORTS.some(([k]) => k === sort)) sort = "latest";
  const sortItems = (s) => {
    const a = [...d.items];
    if (s === "popular") return a.sort((x, y) => (y.views || 0) - (x.views || 0));
    if (s === "hn") return a.filter((x) => x.hn || x.source === "sub").sort((x, y) => (y.recs || 0) - (x.recs || 0) || (y.quality || 0) - (x.quality || 0));
    return a.sort((x, y) => x.pos - y.pos);
  };
  main.innerHTML = `<div class="chpage">
    <header class="ch-hd">
      ${ch.avatar ? `<img class="ch-av" src="${esc(yimg(ch.avatar))}" alt="" referrerpolicy="no-referrer" onerror="imgErr(this)">` : `<div class="ch-av ph">${esc((ch.name || "?")[0])}</div>`}
      <div class="ch-id"><h1>${esc(ch.name)}</h1>
        <div class="ch-sub">${[ch.handle ? esc(ch.handle) : "", ...chips].filter(Boolean).join(" · ")}</div>
        ${ch.description ? `<p class="ch-desc" id="chDesc" title="Show more">${esc(ch.description)}</p>` : ""}</div>
      <div class="ch-act"><button class="btn ${d.subscribed ? "" : "accent"}" id="subBtn">${d.subscribed ? "Subscribed" : "Subscribe"}</button>
        <a class="btn" href="https://www.youtube.com/channel/${cid}" target="_blank" rel="noopener">${I.yt}YouTube</a></div>
    </header>
    <section class="panel review" id="review"></section>
    <div class="bar-top"><nav class="seg" aria-label="Sort">${SORTS.map(([k, n]) => `<a href="?sort=${k}" data-sort="${k}" class="${k === sort ? "on" : ""}">${n}</a>`).join("")}</nav></div>
    <div class="grid" id="grid"></div></div>`;
  const draw = () => {
    const items = sortItems(sort);
    $("#grid").innerHTML = items.map((it) => cardHTML(it, { noChan: true })).join("") || `<div class="empty">No videos here.</div>`;
  };
  main.querySelector(".seg").addEventListener("click", (e) => {
    const a = e.target.closest("[data-sort]"); if (!a) return;
    e.preventDefault(); sort = a.dataset.sort;
    $$(".chpage .seg a").forEach((x) => x.classList.toggle("on", x === a));
    history.replaceState({}, "", `/c/${cid}?sort=${sort}`);
    draw();
  });
  $("#chDesc")?.addEventListener("click", (e) => e.currentTarget.classList.toggle("open"));
  $("#subBtn").onclick = async (e) => {
    const b = e.currentTarget; b.disabled = true;
    try {
      if (d.subscribed) { await api(`/api/subs/${cid}`, { method: "DELETE" }); d.subscribed = false; toast("Unsubscribed"); }
      else {
        const r = await api(`/api/channel/${cid}/subscribe`, { method: "POST" }); d.subscribed = true;
        toast(r.new ? `Subscribed · ${plural(r.new, "new video")} going to your agents` : "Subscribed");
      }
      b.textContent = d.subscribed ? "Subscribed" : "Subscribe"; b.classList.toggle("accent", !d.subscribed);
    } catch (err) { toast(err.message); }
    b.disabled = false;
  };

  const byVid = Object.fromEntries(d.items.map((x) => [x.vid, x]));
  let timer = null;
  const poll = (r) => { clearTimeout(timer); timer = setTimeout(async () => renderReview(await api(`/api/channel/${cid}/review`).catch(() => r)), 15000); };
  const vlink = (vid, why) => {
    const x = byVid[vid] || {};
    return `<a class="rv-v" href="/v/${vid}" data-link><span class="rv-th">${thumb(vid)}</span><span class="rv-vt"><b>${esc(x.title || vid)}</b>${why ? `<span>${esc(why)}</span>` : ""}</span></a>`;
  };
  const li = (a) => (a || []).map((x) => `<li>${esc(x)}</li>`).join("");
  function renderReview(r) {
    const el = $("#review"); if (!el) return;
    if (r.status === "pending" && !r.review) {
      el.innerHTML = `<div class="rv-wait"><div class="spinner"></div><div><b>Your curator is reviewing this channel</b><span>${r.started ? "Sampling a few videos and reading what HN said. Usually 2–5 minutes." : "Queued; it starts in a moment."} Keep browsing, it appears here.</span></div></div>`;
      poll(r);
      return;
    }
    if (!r.review) {
      el.innerHTML = `<div class="rv-wait"><div><b>No review yet</b><span>Ask your curator what this channel is and whether it suits you.</span></div><button class="btn accent small" id="rvBtn">Review this channel</button></div>`;
    } else {
      const v = r.review, fit = v.fit || {}, sc = Number(fit.score ?? 0);
      const subTxt = { yes: "Worth subscribing", maybe: "Maybe subscribe", no: "No need to subscribe" }[v.subscribe] || "";
      const when = r.created_at ? `Written ${ago(r.created_at)}` : "";
      el.innerHTML = `<div class="rv-top"><span class="kind">${I.star}Curator's review</span>
          <span class="rv-fit ${sc >= 7 ? "hi" : sc >= 4 ? "mid" : "lo"}">Fit ${fit.score ?? "?"}/10</span>
          <span class="rv-sub ${esc(v.subscribe || "")}">${subTxt}</span></div>
        <p class="rv-sum">${esc(v.summary || "")}</p>
        <p class="rv-style">${esc(v.style || "")}</p>
        <p class="rv-fitv"><b>For you:</b> ${esc(fit.verdict || "")}${v.subscribe_why ? ` <span class="muted">${esc(v.subscribe_why)}</span>` : ""}</p>
        <div class="rv-cols"><div><h3>Good</h3><ul>${li(v.strengths)}</ul></div>${(v.caveats || []).length ? `<div><h3>Watch out</h3><ul>${li(v.caveats)}</ul></div>` : ""}</div>
        ${(v.start_here || []).length ? `<h3>Start here</h3><div class="rv-list">${v.start_here.map((s) => vlink(s.vid, s.why)).join("")}</div>` : ""}
        ${(v.series || []).map((s) => `<h3>Series · ${esc(s.title)}</h3><div class="rv-list">${s.vids.map((x) => vlink(x)).join("")}</div>`).join("")}
        ${(v.similar_channels || []).length ? `<h3>Similar channels</h3><ul class="rv-sim">${v.similar_channels.map((c) => `<li><a href="/c/name:${encodeURIComponent(c.name)}" data-link>${esc(c.name)}</a> <span class="muted">${esc(c.why)}</span></li>`).join("")}</ul>` : ""}
        <div class="rv-foot">${when}${r.status === "pending" ? " · a fresh review is on its way" : r.can_regenerate ? ` · <button class="linkbtn" id="rvBtn">Write a fresh one</button>` : ""}</div>`;
      if (r.status === "pending") poll(r);
    }
    $("#rvBtn")?.addEventListener("click", async () => {
      const x = await api(`/api/channel/${cid}/review`, { method: "POST" }).catch((e) => ({ error: e.message }));
      if (x.error) toast(x.error);
      renderReview(await api(`/api/channel/${cid}/review`));
    });
  }
  renderReview(d.review);
  draw();
  bindCards($("#grid"));
  bindCards($("#review"));
  cleanup = () => clearTimeout(timer);
}

async function pageCats() {
  if (!state.areas) state.areas = await api("/api/areas").catch(() => []);
  document.title = `Topics - ${TITLE}`;
  main.innerHTML = `<div class="page"><h1>Topics</h1><p class="lead">HackerTube's topic tree. Pick an area and the feed narrows to it.</p>
    <div class="cats">${state.areas.map((a) => `<section class="panel"><h2><a href="/?area=${a.id}" data-link>${esc(a.name)}</a> <span class="small muted">${plural(a.count, "video")}</span></h2>
      <ul>${a.categories.map((c) => `<li>${esc(c.name)}</li>`).join("")}</ul></section>`).join("")}</div></div>`;
}

/* ---------- markdown-lite ---------- */
function md(s) {
  let h = esc(s);
  h = h.replace(/```([\s\S]*?)```/g, (_, c) => `<pre><code>${c}</code></pre>`);
  h = h.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  h = h.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
  h = h.replace(/(^|[\s(])\*([^*\n]+)\*/g, "$1<i>$2</i>");
  h = h.replace(/\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g, (_, t) => `<button class="ts" data-t="${t}">[${t}]</button>`);
  h = h.replace(/(https?:\/\/[^\s<)]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');
  const lines = h.split("\n"); let out = "", inList = false;
  for (const l of lines) {
    const m = l.match(/^\s*(?:[-*•]|\d+\.)\s+(.*)/);
    if (m) { if (!inList) { out += "<ul>"; inList = true; } out += `<li>${m[1]}</li>`; continue; }
    if (inList) { out += "</ul>"; inList = false; }
    const hm = l.match(/^#{1,4}\s+(.*)/);
    if (hm) out += `<p><b>${hm[1]}</b></p>`; else if (l.trim()) out += `<p>${l}</p>`;
  }
  if (inList) out += "</ul>";
  return out;
}
const tsToSec = (t) => t.split(":").map(Number).reduce((a, b) => a * 60 + b, 0);

/* ---------- chat component ---------- */
function chatBox({ kind, vid, title, intro, suggestions, onChange, messages, signal }) {
  const el = document.createElement("section");
  el.className = "chat";
  el.innerHTML = `<div class="hd"><b>${esc(title)}</b><button class="btn small" data-new title="New conversation">New</button></div>
    <button type="button" class="pill small earlier" hidden></button>
    <div class="msgs" aria-live="polite"></div>
    <div class="sugg">${(suggestions || []).map((s) => `<button type="button">${esc(s)}</button>`).join("")}</div>
    <form><textarea rows="1" placeholder="Ask or tell…" aria-label="Message"></textarea><button class="btn primary" type="submit">Send</button></form>`;
  const box = $(".msgs", el), ta = $("textarea", el), form = $("form", el);
  const add = (role, html, cls = "") => { const d = document.createElement("div"); d.className = `msg ${role} ${cls}`; d.innerHTML = html; box.appendChild(d); box.scrollTop = box.scrollHeight; return d; };
  const addChange = (ch) => { if (!ch || !ch.length) return; const d = document.createElement("div"); d.className = "change"; d.innerHTML = `<b>Algorithm updated:</b> ${ch.map(esc).join(" · ")} · <a href="/" data-link>see the feed</a>`; box.appendChild(d); box.scrollTop = box.scrollHeight; };
  /* A flat chat (watch page) has no inner scroll: while an answer streams in, the window follows its end until the
     user scrolls by themselves. */
  let follow = false;
  const stopFollow = () => { follow = false; };
  // window listeners end with the page (signal); a chat dropped without one removes them at the next event
  const ac = new AbortController(); if (signal) signal.addEventListener("abort", () => ac.abort(), { once: true });
  let wasIn = false;
  for (const k of ["wheel", "touchmove", "keydown"]) window.addEventListener(k, (e) => {
    if (el.isConnected) wasIn = true; else if (wasIn) { ac.abort(); return; }
    if (k !== "keydown" || !el.contains(e.target)) stopFollow();
  }, { passive: true, signal: ac.signal });
  const keepInView = (node) => {
    if (!follow || !el.classList.contains("flat") || !document.body.contains(node)) return;
    const vv = window.visualViewport, bottom = vv ? vv.offsetTop + vv.height : innerHeight;
    const d = node.getBoundingClientRect().bottom - (bottom - 24);
    if (d > 0) window.scrollBy(0, d);
  };
  const LAST = 30;
  const render = (msgs) => {
    box.innerHTML = "";
    if (!msgs.length && intro) add("assistant", md(intro));
    const older = msgs.length > LAST ? msgs.slice(0, msgs.length - LAST) : [];
    const eb = $(".earlier", el); eb.hidden = !older.length; eb.textContent = `Show earlier (${older.length})`;
    eb.onclick = () => { eb.hidden = true; const first = box.firstChild; for (const m of older) { const d = document.createElement("div"); d.className = `msg ${m.role}`; d.innerHTML = m.role === "user" ? esc(m.content) : md(m.content); box.insertBefore(d, first); } };
    for (const m of msgs.slice(-LAST)) { add(m.role, m.role === "user" ? esc(m.content) : md(m.content)); if (m.meta) addChange(m.meta.profile_changes); }
    $(".sugg", el).hidden = msgs.length > 0;
  };
  render(messages || []);
  let busy = false;
  const send = async (text) => {
    if (busy || !text.trim()) return;
    busy = true; $(".sugg", el).hidden = true;
    add("user", esc(text)); ta.value = ""; ta.style.height = ""; follow = true;
    const a = add("assistant", `<span class="typing">thinking…</span>`);
    let full = "";
    try {
      const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, vid, text }) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2);
          if (!line.startsWith("data: ")) continue;
          const ev = JSON.parse(line.slice(6));
          if (ev.t === "status") a.innerHTML = `<span class="typing">${esc(ev.x)}</span>`;
          else if (ev.t === "delta") { full += ev.x; const vis = full.split("<profil>")[0]; a.innerHTML = md(vis) || `<span class="typing">writing…</span>`; box.scrollTop = box.scrollHeight; keepInView(a); }
          else if (ev.t === "done") { a.innerHTML = md(ev.x); addChange(ev.changes); keepInView(a); if (ev.changes && onChange) onChange(ev.changes); }
          else if (ev.t === "error") { a.innerHTML = `<span style="color:var(--bad)">${esc(ev.x)}</span>`; }
        }
      }
    } catch (e) { a.innerHTML = `<span style="color:var(--bad)">Connection error: ${esc(e.message)}</span>`; }
    busy = false;
  };
  form.addEventListener("submit", (e) => { e.preventDefault(); send(ta.value); });
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !isPhone()) { e.preventDefault(); send(ta.value); } });
  ta.addEventListener("input", () => { ta.style.height = ""; ta.style.height = Math.min(140, ta.scrollHeight) + "px"; });
  $(".sugg", el).addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) send(b.textContent); });
  $("[data-new]", el).addEventListener("click", async () => { await api("/api/chat/new", { method: "POST", body: { kind, vid } }); render([]); $(".sugg", el).hidden = false; });
  return el;
}

/* ---------- watch page player controls (proxy mode) ----------
   A YouTube-style control layer over the muted picture (NativePlayer). Every control acts on the SOUND player P
   (play/pause/seek/rate/volume); the picture follows through the watch page's sync(), which pauses while the bar is
   being dragged (the picture then previews the drag position). Gestures: click = play/pause (desktop), tap = show/hide
   the controls (touch), double click = fullscreen, double tap on the left/right third = -/+10 s, press and hold = 2x.
   o: { pl, vd, v, queue, hybrid(), same(), start(t), ytSeek(t), sync(), theatre(on), isTheatre(), resumeAt } */
const PI = {
  play: "M8 5v14l11-7z",
  pause: "M6.5 5h3.75v14H6.5zm7.25 0h3.75v14h-3.75z",
  replay: "M12 5V1L7 6l5 5V7a6 6 0 1 1-6 6H4a8 8 0 1 0 8-8z",
  next: "M5 18l8.5-6L5 6v12zm10.5-12v12H18V6h-2.5z",
  prev: "M19 6v12l-8.5-6L19 6zM8.5 6v12H6V6h2.5z",
  volHi: "M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.47 4.47 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06a9 9 0 0 0 0-17.54z",
  volLo: "M18.5 12A4.5 4.5 0 0 0 16 7.97v8.05A4.47 4.47 0 0 0 18.5 12zM5 9v6h4l5 5V4L9 9H5z",
  volOff: "M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12a9 9 0 0 0-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25A6.9 6.9 0 0 1 14 18.7v2.06a9 9 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z",
  cc: "M19 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm-8 7H9.5v-.5h-2v3h2V13H11v1a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1zm7 0h-1.5v-.5h-2v3h2V13H18v1a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1z",
  gear: "M19.14 12.94a7.07 7.07 0 0 0 0-1.88l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.03 7.03 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.47.47 0 0 0-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.48.48 0 0 0-.59.22L2.74 8.87a.47.47 0 0 0 .12.61l2.03 1.58a6.9 6.9 0 0 0 0 1.88l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.48.48 0 0 0-.12-.61l-2.01-1.58zM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2z",
  theatre: "M2 6h20v12H2V6zm2 2v8h16V8H4z",
  theatreOff: "M5 7.5h14v9H5v-9zm2 2v5h10v-5H7z",
  fs: "M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z",
  fsExit: "M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z",
  pip: "M19 11h-8v6h8v-6zm4 8V5a2 2 0 0 0-2-2H3a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2zm-2 0H3V5h18v14z",
  chevR: "M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z",
  chevL: "M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z",
  speed: "M20.38 8.57l-1.23 1.85a8 8 0 0 1-.22 7.58H5.07A8 8 0 0 1 15.58 6.85l1.85-1.23A10 10 0 0 0 3.35 19a2 2 0 0 0 1.72 1h13.85a2 2 0 0 0 1.74-1 10 10 0 0 0-.27-10.44zm-9.79 6.84a2 2 0 0 0 2.83 0l5.66-8.49-8.49 5.66a2 2 0 0 0 0 2.83z",
  hd: "M3 17v2h6v-2H3zM3 5v2h10V5H3zm10 16v-2h8v-2h-8v-2h-2v6h2zM7 9v2H3v2h4v2h2V9H7zm14 4v-2H11v2h10zm-6-4h2V7h4V5h-4V3h-2v6z",
  ffw: "M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z",
  rew: "M11 18V6l-8.5 6 8.5 6zm.5-6 8.5 6V6l-8.5 6z",
};
const pIcon = (k, extra = "") => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${PI[k]}"/>${extra}</svg>`;
const RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const rateName = (r) => (r === 1 ? "Normal" : String(r));

function mountControls(o) {
  const { pl, vd } = o, v = o.v(), touch = isPhone();
  const K = (l) => (touch ? l.replace(/ \([^()]+\)$/, "") : l);  // touch: labels without the keyboard shortcut
  const tt = vd.textTracks && vd.textTracks[0], trEl = vd.querySelector("track");
  const chapters = (v.chapters || []).filter((c) => c && c.title != null).sort((a, b) => a.start - b.start);
  const btn = (cls, tip, icon, extra = "", inner = "") => `<button type="button" class="cx-b ${cls}" aria-label="${K(tip)}" data-tip="${K(tip)}" ${extra}>${pIcon(icon)}${inner}</button>`;
  const autoBtn = `<label class="cx-b cx-auto" data-tip="Autoplay"><input type="checkbox" id="autonext" role="switch" aria-label="Autoplay" ${ls.get("autonext", true) ? "checked" : ""}><span class="cx-sw"><b>${pIcon("play")}</b></span></label>`;
  const ccBtn = btn("cx-ccb", "Subtitles/closed captions (c)", "cc", 'aria-pressed="false"');
  const gearBtn = btn("cx-gear", "Settings", "gear", 'aria-haspopup="menu"', `<span class="cx-hdg" aria-hidden="true">HD</span>`);
  const fsBtn = btn("cx-fsb", "Full screen (f)", "fs");
  const timeEl = `<div class="cx-time"><span class="cx-cur">0:00</span><span class="cx-sep"> / </span><span class="cx-dur">${fmtDur(v.duration || 0)}</span></div>`;
  const prog = `<div class="cx-prog" role="slider" aria-label="Seek" tabindex="0" aria-valuemin="0">
      <div class="cx-rail"><i class="cx-buf"></i><i class="cx-hov"></i><i class="cx-played"></i>${chapters.length > 1 ? `<span class="cx-gaps"></span>` : ""}</div>
      <b class="cx-knob"></b><div class="cx-ptip" hidden><span class="cx-pch"></span><span class="cx-ptm"></span></div></div>`;
  const cx = document.createElement("div");
  cx.className = "cx"; cx.id = "cx";
  cx.innerHTML = `<div class="cx-subs" aria-hidden="true"></div><div class="cx-hit"></div><div class="cx-shade"></div>
    <div class="cx-end" hidden></div>
    <div class="cx-bezel"></div><div class="cx-spin"></div><div class="cx-note"></div>
    <div class="cx-grad-t"></div><div class="cx-grad"></div>
    <div class="cx-top"><div class="cx-title">${esc(v.title || "")}</div>${touch ? `<div class="cx-topr">${autoBtn}${ccBtn}${gearBtn}</div>` : ""}</div>
    ${touch ? `<div class="cx-mid"><button type="button" class="cx-b cx-prev" aria-label="Previous video">${pIcon("prev")}</button><button type="button" class="cx-b cx-play cx-big" aria-label="Play">${pIcon("play")}</button><button type="button" class="cx-b cx-next cx-nextm" aria-label="Next video">${pIcon("next")}</button></div>` : ""}
    <div class="cx-picstall" hidden><i></i>Picture catching up</div><div class="cx-err" hidden></div>
    <div class="cx-bot">${touch ? "" : prog}
      <div class="cx-row">
        ${touch ? `${timeEl}<span class="cx-sp"><span class="cx-hint" hidden>Double-tap the sides to skip 10 s</span></span>${fsBtn}`
          : `${btn("cx-play", "Play (k)", "play")}${btn("cx-next", "Next (Shift+N)", "next")}
          <div class="cx-vol">${btn("cx-mute", "Mute (m)", "volHi")}<div class="cx-vs" role="slider" aria-label="Volume" aria-valuemin="0" aria-valuemax="100" tabindex="0"><div class="cx-vt"><i></i><b></b></div></div></div>
          ${timeEl}${chapters.length ? `<div class="cx-chap"><span class="cx-dot">•</span><span class="cx-cht"></span></div>` : ""}<span class="cx-sp"></span>
          ${autoBtn}${ccBtn}${gearBtn}${document.pictureInPictureEnabled || vd.webkitSupportsPresentationMode ? btn("cx-pip", "Miniplayer (i)", "pip") : ""}${btn("cx-th", "Theatre mode (t)", "theatre")}${fsBtn}`}
      </div>${touch ? prog : ""}
    </div><div class="cx-tip" hidden></div>`;
  pl.appendChild(cx);
  const menu = document.createElement("div");  // outside .cx (a size container): on phones it is a fixed bottom sheet
  menu.className = "cx-menu" + (touch ? " sheet" : ""); menu.hidden = true; menu.setAttribute("role", "menu");
  const scrim = document.createElement("div"); scrim.className = "cx-scrim"; scrim.hidden = true;
  // touch: a bottom sheet over everything (header, pseudo-fullscreen), so it lives in <body>; inside #player only
  // while #player is the element-fullscreen element (only that subtree renders then)
  const menuHome = () => (touch ? document.body : pl);
  const placeMenu = () => { const h = menuHome(); if (menu.parentNode !== h) h.append(scrim, menu); };
  placeMenu();
  pl.classList.add("cx-on"); if (touch) pl.classList.add("cx-touch");
  vd.classList.add("owncc");
  const q = (s) => cx.querySelector(s), qa = (s) => [...cx.querySelectorAll(s)];
  const E = { hit: q(".cx-hit"), prog: q(".cx-prog"), played: q(".cx-played"), buf: q(".cx-buf"), hov: q(".cx-hov"), knob: q(".cx-knob"),
    ptip: q(".cx-ptip"), pch: q(".cx-pch"), ptm: q(".cx-ptm"), cur: q(".cx-cur"), dur: q(".cx-dur"), plays: qa(".cx-play"), next: qa(".cx-next"),
    mute: q(".cx-mute"), vs: q(".cx-vs"), vol: q(".cx-vol"), ccb: qa(".cx-ccb"), gear: qa(".cx-gear"), auto: qa(".cx-auto"), prev: q(".cx-prev"), hint: q(".cx-hint"), stall: q(".cx-picstall"), err: q(".cx-err"), fs: qa(".cx-fsb"),
    th: q(".cx-th"), pip: q(".cx-pip"), bezel: q(".cx-bezel"), note: q(".cx-note"), end: q(".cx-end"), subs: q(".cx-subs"), tip: q(".cx-tip"),
    chap: q(".cx-chap"), cht: q(".cx-cht"), bot: q(".cx-bot"), gaps: q(".cx-gaps") };

  /* ---- state ---- */
  const same = () => o.same(), hyb = () => o.hybrid() && o.same();
  const dur = () => { const d = same() ? P.a.duration : NaN; return isFinite(d) && d > 0 ? d : isFinite(vd.duration) && vd.duration > 0 ? vd.duration : o.v().duration || 0; };
  let pendingT = o.resumeAt || 0;  // before play: where the tap will start (seek keys move it, nothing plays)
  const cur = () => (same() ? P.a.currentTime : pendingT);
  const playing = () => hyb() && !P.a.paused;
  const ended = () => hyb() && P.a.ended;
  let hintShown = !!ls.get("dtapHint", 0);
  let shownUntil = Date.now() + 3000, forced = false, over = false, scrub = null, menuPage = null, vdrag = false, lastPtr = "mouse", raf = 0, endT = null, held = false;

  /* ---- actions: all on the sound; the picture follows (sync) ---- */
  const play = () => {
    hideEnd();
    if (!hyb()) { o.start(same() ? P.a.currentTime : pendingT); return; }
    if (P.a.ended) P.seek(0);
    const pr = P.resume(); if (pr) pr.catch(() => {});
    o.sync();
  };
  const pause = () => { if (hyb()) { P.pause(); o.sync(); } };
  const toggle = (flash) => { const p = playing(); p ? pause() : play(); if (flash) bezel(p ? "pause" : "play"); show(); };
  const seekTo = (t, keepEnd) => {
    const d = dur(); t = Math.max(0, d ? Math.min(t, d - 0.25) : t);
    if (!keepEnd) hideEnd();
    if (!hyb()) { if (same()) { P.seek(t); o.ytSeek(t); } else { pendingT = t; o.setPending(t); } render(); return; }
    const wasEnded = P.a.ended;
    P.seek(t); o.ytSeek(t);
    if (wasEnded) { const pr = P.resume(); if (pr) pr.catch(() => {}); }
    render();
  };
  const seekBy = (s, total, ripple) => {
    seekTo(cur() + s);
    if (ripple === false) return;
    pl.querySelectorAll(".dtap").forEach((x) => x.remove());
    const el = document.createElement("div"); el.className = "dtap " + (s < 0 ? "l" : "r");
    el.innerHTML = `<span>${pIcon(s < 0 ? "rew" : "ffw")}${Math.abs(total)} seconds</span>`;
    pl.appendChild(el); setTimeout(() => el.remove(), 700);
  };
  const setRate = (r) => {
    ls.set("rate", r);
    if (same()) { P.a.playbackRate = r; P.ui(); }
    try { vd.playbackRate = r; } catch (e) {}
    note(`${r === 1 ? "1" : r}×`);
  };
  const setVol = (x, muted) => {
    x = Math.max(0, Math.min(1, x));
    P.a.volume = x; P.a.muted = P.userMuted = muted != null ? muted : x === 0;
    if (x > 0 && !vdrag) ls.set("vol", x);  // a drag saves once, at its end (Unmute after a drag to 0 restores the level before it)
    renderVol();
  };
  const volIcon = () => (P.a.muted || P.a.volume === 0 ? "volOff" : P.a.volume < 0.5 ? "volLo" : "volHi");
  const toggleMute = () => { if (P.a.muted || P.a.volume === 0) setVol(P.a.volume || ls.get("vol", 1) || 1, false); else setVol(P.a.volume, true); };
  const ccOk = () => !!tt && pl.dataset.cc !== "none";
  const ccOn = () => !!tt && tt.mode === "showing";
  const setCC = (on) => {
    if (!ccOk()) { note("Captions unavailable"); return; }
    tt.mode = on ? "showing" : "hidden";  // NativePlayer remembers it ("cc"); track.js logs the change
    renderCC(); drawSubs();
    note(on ? "Captions on" : "Captions off");
  };
  const autoOn = () => ls.get("autonext", true);

  /* Full screen = the player fills the viewport with CSS (.cx-pfs). Where the browser allows it, <html> also goes
     element-fullscreen: <html> outlives the move to the next video (handoff rebuilds #player), so autoplay, Next and
     Previous stay full screen like YouTube. The iPhone has no element fullscreen: there the <video> goes into the
     system's own full screen player (nfsOn below); the CSS layout alone only where neither exists. */
  const root = document.documentElement;
  let realFs = false;
  const setPfs = (on, quiet) => {
    if (pl.classList.contains("cx-pfs") === on) return;
    pl.classList.toggle("cx-pfs", on); root.classList.toggle("pfs", on);
    if (!on) realFs = false;
    if (!quiet) document.dispatchEvent(new CustomEvent("ht:fs", { detail: { on } }));  // track.js: pseudo fs (real fs logs itself)
    renderFs(); show();
  };
  const canFs = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) && !!(root.requestFullscreen || root.webkitRequestFullscreen);
  /* iPhone: native video full screen. Its controls act on the <video> itself, so while it shows, the <video> is the
     sound: unmuted, <audio> paused at the same second, sync() off (P.vSound). Leaving it (Done, swipe, lock, the end)
     hands the time, play state and speed back to <audio> and mutes the picture again. All in the tap (iOS rule). */
  const canNfs = !canFs && typeof vd.webkitEnterFullscreen === "function";
  let nfsPauseAt = 0, nfsLate = 0;  // the picture's last pause in native full screen; a hand-back right after one (a lock?)
  /* only a picture with a sound track can take the sound over; one without (raw .mp4, ?hls=0) goes full screen muted and
     the watch page mirrors its native play/pause/seek/speed onto <audio> (onStateChange, "seeking", "ratechange") */
  const vdSound = () => vd.dataset.sound === "1" && !(vd.audioTracks && vd.readyState >= 1 && vd.audioTracks.length === 0);
  const nfsOn = () => {
    if (!hyb()) play();  // not started yet: start the sound in this tap, then hand it to the picture
    const t = P._seekT != null && Date.now() - P._seekAt < 3000 ? P._seekT : P.a.readyState < 1 ? P._start || 0 : P.a.currentTime;
    const go = !P.a.paused && !P.a.ended;
    try { vd.webkitEnterFullscreen(); } catch (e) { return false; }  // no metadata yet etc.: the CSS layout instead
    if (!vdSound()) return true;  // no sound in the picture: <audio> keeps playing, mirrored
    P.vSound = vd; nfsPauseAt = 0; nfsLate = 0;
    document.dispatchEvent(new CustomEvent("ht:vsound", { detail: { on: true, vd } }));  // before the pause: track.js keeps one session
    try { if (Math.abs(vd.currentTime - t) > 0.25) vd.currentTime = t; } catch (e) {}
    try { vd.playbackRate = P.a.playbackRate; } catch (e) {}
    vd.muted = !!P.a.muted;
    P.a.pause();  // not P.pause(): the sound only moved (wantPlay stays for the hand-back)
    if (go) vd.play().catch(() => {}); else vd.pause();
    return true;
  };
  const nfsOff = (why) => {
    if (P.vSound !== vd) {  // already handed back: a lock right after a pause there was the OS's pause, keep the sound going
      if (why === "hidden" && nfsLate && Date.now() - nfsLate < 1500 && hyb() && P.a.paused && !P.a.ended) { nfsLate = 0; P.resume().catch(() => {}); }
      return;
    }
    const ended = vd.ended, t = vd.currentTime, r = vd.playbackRate;
    // the OS pauses the picture when the screen locks (just before or after "hidden"): that pause is not the user's
    const sysPause = !!nfsPauseAt && Date.now() - nfsPauseAt < 1500;
    const go = ended || !vd.paused || (why === "hidden" && sysPause);
    nfsLate = !go && sysPause ? Date.now() : 0;
    P.vSound = null;
    vd.muted = true;
    if (r > 0 && r !== P.a.playbackRate && RATES.includes(r)) { ls.set("rate", r); P.a.playbackRate = r; P.ui(); }
    // (playing: the sound just carries on; after the OS's lock pause track.js saw a pause, so <audio>'s play is logged)
    document.dispatchEvent(new CustomEvent("ht:vsound", { detail: { on: false, vd, playing: ended || !vd.paused } }));
    if (Math.abs(P.a.currentTime - t) > 0.3 || ended) P.seek(t);  // (an end: P.seek stops 0.5 s short, <audio> ends by itself)
    if (go) { const pr = P.resume(); if (pr) pr.catch(() => {}); } else { P.wantPlay = false; vd.pause(); }
    if (why !== "end" && vd.webkitDisplayingFullscreen) try { vd.webkitExitFullscreen(); } catch (e) {}
    if (why !== "destroy") { o.sync(); render(); }
  };
  vd.addEventListener("pause", () => { if (P.vSound === vd) nfsPauseAt = Date.now(); });
  vd.addEventListener("play", () => { if (P.vSound === vd) nfsPauseAt = 0; });
  vd.addEventListener("timeupdate", () => { if (P.vSound === vd) { P.account(); if (Date.now() - P.lastSent > 15000) P.flush(); } });
  vd.addEventListener("ended", () => { if (P.vSound === vd) nfsOff("ended"); });  // the end screen and autoplay run on <audio>
  const toggleFs = () => {
    if (fsEl()) { exitFs(); return; }  // onFs drops the layout
    if (P.vSound === vd) { nfsOff("button"); return; }
    if (canNfs && !pl.classList.contains("cx-pfs") && nfsOn()) return;
    if (canFs) {
      realFs = true; setPfs(true, true);
      const r = (root.requestFullscreen || root.webkitRequestFullscreen).call(root, { navigationUI: "hide" });
      const lock = () => { try { if (touch && screen.orientation && screen.orientation.lock && (vd.videoWidth || 16) >= (vd.videoHeight || 9)) screen.orientation.lock("landscape").catch(() => {}); } catch (e) {} };
      const failed = () => { if (!fsEl() && realFs) setPfs(false, true); };
      if (r && r.then) r.then(lock, failed); else { lock(); setTimeout(failed, 1000); }
      return;
    }
    setPfs(!pl.classList.contains("cx-pfs"));
  };
  // the previous video's player was full screen (handoff): this one takes the screen over, with no flash and no new event
  { const keep = P._keepFs; P._keepFs = null;
    if (keep && (keep === "pseudo" || fsEl() === root)) { pl.classList.add("cx-pfs"); root.classList.add("pfs"); realFs = keep === "real"; }
    else if (keep) { pl.classList.remove("cx-pfs"); dropFs(); } }
  const pipNow = () => document.pictureInPictureElement === vd || vd.webkitPresentationMode === "picture-in-picture";
  const togglePip = () => {
    try {
      if (pipNow()) { if (document.exitPictureInPicture && document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {}); else vd.webkitSetPresentationMode("inline"); return; }
      if (!hyb()) play();
      if (vd.requestPictureInPicture) vd.requestPictureInPicture().catch((e) => toast("Picture-in-picture failed: " + e.message));
      else if (vd.webkitSetPresentationMode) vd.webkitSetPresentationMode("picture-in-picture");
    } catch (e) {}
  };
  // never a video already played in this session (upNext filters P.hist); nothing left: the end screen offers Replay only
  const nextItem = () => (hyb() && P.queue.length ? P.queue[0] : upNext(o.queue())[0]) || null;
  const goNext = (auto) => { if (!nextItem()) { toast("Nothing up next"); return; } hideEnd(); o.next(auto === true); };

  /* ---- feedback: centre flash, note, controls visibility ---- */
  function bezel(k) {
    E.bezel.innerHTML = pIcon(k);
    E.bezel.classList.remove("go"); void E.bezel.offsetWidth; E.bezel.classList.add("go");
  }
  let noteT = null;
  function note(html) { E.note.innerHTML = html; E.note.classList.add("on"); clearTimeout(noteT); noteT = setTimeout(() => E.note.classList.remove("on"), 900); }
  function show(ms) { forced = false; shownUntil = Date.now() + (ms || (touch ? 3000 : 2500)); render(); if (touch && hyb() && !hintShown) hint(); }
  function hideNow() { forced = true; render(); }
  const kbFocus = () => { const a = document.activeElement; try { return !!a && a !== pl && cx.contains(a) && a.matches(":focus-visible"); } catch (e) { return false; } };
  // hold-2x: only the "2x" pill shows (like YouTube)
  const isHidden = () => held || (!menuPage && !scrub && !vdrag && !kbFocus() && (forced || (playing() && !over && Date.now() > shownUntil)));

  /* ---- render ---- */
  let lastSec = -1, lastDur = -1, lastPlay = null, lastBuf = 0, bufSince = 0, stallSince = 0, stallReload = false;
  function render() {
    const d = dur(), t = scrub ? scrub.t : cur(), p = playing(), hidden = isHidden();
    const f = d ? Math.max(0, Math.min(1, t / d)) : 0;
    E.played.style.transform = `scaleX(${f})`; E.knob.style.left = `${f * 100}%`;
    if (same()) {
      const b = P.a.buffered; let be = 0;
      try { for (let i = 0; i < b.length; i++) if (b.start(i) <= P.a.currentTime + 0.5 && b.end(i) >= P.a.currentTime) be = b.end(i); } catch (e) {}
      if (Math.abs(be - lastBuf) > 0.2) { lastBuf = be; E.buf.style.transform = `scaleX(${d ? Math.min(1, be / d) : 0})`; }
    }
    const s = Math.floor(t);
    if (s !== lastSec) { lastSec = s; E.cur.textContent = fmtDur(t); E.prog.setAttribute("aria-valuenow", s); E.prog.setAttribute("aria-valuetext", fmtDur(t)); if (E.cht) E.cht.textContent = chapterAt(t) || ""; }
    if (Math.round(d) !== lastDur) { lastDur = Math.round(d); E.dur.textContent = fmtDur(d); E.prog.setAttribute("aria-valuemax", lastDur); drawGaps(); }
    const st = ended() ? "replay" : p ? "pause" : "play";
    if (st !== lastPlay) {
      lastPlay = st;
      for (const b of E.plays) { b.innerHTML = pIcon(st); const l = K(st === "replay" ? "Replay" : st === "pause" ? "Pause (k)" : "Play (k)"); b.setAttribute("aria-label", l); b.dataset.tip = l; }
    }
    if (E.prev) { const ok = !!o.prevItem(); E.prev.classList.toggle("dis", !ok); E.prev.setAttribute("aria-disabled", String(!ok)); }
    // the picture fell behind the sound (slow video stream): a small pill, never blocking; reload after 20 s
    const lag = hyb() && !scrub && !P.a.paused && document.visibilityState === "visible" && vd.readyState > 0 ? P.a.currentTime - vd.currentTime : 0;
    const now = Date.now();
    // (either way: a picture stuck ahead of the sound, e.g. a hung seek, needs the reload too)
    if (Math.abs(lag) > 2) { if (!stallSince) stallSince = now; } else if (Math.abs(lag) < 1) { stallSince = 0; stallReload = false; }
    const stalled = !!stallSince && now - stallSince > 3000 && now - stallSince < 15000;  // capped: a lasting drift is not news
    if (E.stall.hidden === stalled) E.stall.hidden = !stalled;
    if (stallSince && now - stallSince > 20000 && !stallReload) { stallReload = true; try { vd.load(); o.ytSeek(P.a.currentTime); } catch (e) {} }
    // buffering: the sound waits, or the picture waits while the sound plays; shown after 350 ms so sync nudges don't flash it
    const waiting = hyb() && !P.a.paused && !P.a.ended && (P.a.readyState < 3 || P.a.seeking) && !scrub;
    if (waiting) { if (!bufSince) bufSince = Date.now(); } else bufSince = 0;
    pl.classList.toggle("cx-buffering", !!bufSince && Date.now() - bufSince > 500);
    pl.classList.toggle("cx-idle", hidden);
    pl.classList.toggle("cx-paused", !p);
  }
  /* redraw on media events, every 250 ms while something moves (playing, buffering, the auto-hide timer), and per frame
     only while the bar is dragged */
  const kick = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; render(); }); };
  const tickIv = setInterval(() => {
    if (document.visibilityState !== "visible") return;
    if (playing() || bufSince || stallSince || scrub || Date.now() < shownUntil + 300) render();
  }, 250);
  const MEV = ["play", "pause", "playing", "waiting", "seeking", "seeked", "ended", "timeupdate", "durationchange", "loadedmetadata", "progress", "ratechange", "volumechange"];
  for (const k of MEV) P.a.addEventListener(k, kick);
  function renderVol() {
    if (!E.mute) return;
    const m = P.a.muted || P.a.volume === 0, x = m ? 0 : P.a.volume;
    E.mute.innerHTML = pIcon(volIcon()); const l = K(m ? "Unmute (m)" : "Mute (m)"); E.mute.setAttribute("aria-label", l); E.mute.dataset.tip = l;
    E.vs.querySelector("i").style.width = `${x * 100}%`; E.vs.querySelector("b").style.left = `${x * 100}%`;
    E.vs.setAttribute("aria-valuenow", Math.round(x * 100));
  }
  function renderCC() {
    for (const b of E.ccb) { b.setAttribute("aria-pressed", ccOn()); b.classList.toggle("off", !ccOk()); b.dataset.tip = K(ccOk() ? "Subtitles/closed captions (c)" : "Subtitles/closed captions unavailable"); }
  }
  function renderAuto() { for (const b of E.auto) { const on = autoOn(), cb = b.querySelector("input"); if (cb && cb.checked !== on) cb.checked = on; b.classList.toggle("on", on); b.dataset.tip = `Autoplay is ${on ? "on" : "off"}`; b.querySelector("b").innerHTML = pIcon(on ? "play" : "pause"); } }
  function renderFs() {
    const on = pl.classList.contains("cx-pfs");
    pl.classList.toggle("cx-fs", on);
    for (const b of E.fs) { b.innerHTML = pIcon(on ? "fsExit" : "fs"); const l = K(on ? "Exit full screen (f)" : "Full screen (f)"); b.setAttribute("aria-label", l); b.dataset.tip = l; }
  }
  function renderTh() { if (!E.th) return; const on = o.isTheatre(); E.th.innerHTML = pIcon(on ? "theatreOff" : "theatre"); const l = on ? "Default view (t)" : "Theatre mode (t)"; E.th.setAttribute("aria-label", l); E.th.dataset.tip = l; }
  const chapterAt = (t) => { let c = null; for (const x of chapters) { if (x.start <= t + 0.01) c = x; else break; } return c ? c.title : ""; };
  function drawGaps() {
    if (!E.gaps) return; const d = dur(); if (!d) return;
    E.gaps.innerHTML = chapters.filter((c) => c.start > 0 && c.start < d).map((c) => `<i style="left:${(100 * c.start) / d}%"></i>`).join("");
  }

  /* ---- captions: drawn by us (so they move above the bar and look the same everywhere); native ones hidden by CSS ---- */
  function drawSubs() {
    if (!tt || !ccOn() || !tt.activeCues || !tt.activeCues.length) { E.subs.innerHTML = ""; return; }
    const lines = [];
    for (const c of tt.activeCues) {
      let txt = "";
      try { txt = c.getCueAsHTML ? c.getCueAsHTML().textContent : c.text; } catch (e) { txt = c.text || ""; }
      for (const l of String(txt).split("\n")) if (l.trim()) lines.push(l.trim());
    }
    E.subs.innerHTML = lines.slice(-3).map((l) => `<span>${esc(l)}</span>`).join("<br>");
  }
  if (tt) tt.addEventListener("cuechange", drawSubs);
  const onTracks = () => { renderCC(); drawSubs(); };
  if (vd.textTracks) vd.textTracks.addEventListener("change", onTracks);
  if (trEl) {
    const chk = () => { if (tt && tt.cues && tt.cues.length === 0) { pl.dataset.cc = "none"; renderCC(); } };
    trEl.addEventListener("load", chk); trEl.addEventListener("error", () => { pl.dataset.cc = "none"; renderCC(); });
    if (trEl.readyState === 2) chk(); else if (trEl.readyState === 3) pl.dataset.cc = "none";
  }
  // native full screen (iPhone) shows the <track> itself, with the same on/off choice
  vd.addEventListener("webkitbeginfullscreen", () => vd.classList.remove("owncc"));
  vd.addEventListener("webkitendfullscreen", () => { vd.classList.add("owncc"); nfsOff("end"); o.sync(); });

  /* ---- progress bar: hover tooltip, drag to seek (the picture previews the drag) ---- */
  const tAt = (e) => { const r = E.prog.getBoundingClientRect(), d = dur(); return d ? Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d : 0; };
  function ptip(e, t) {
    const r = E.prog.getBoundingClientRect(), pr = pl.getBoundingClientRect(), d = dur();
    E.ptm.textContent = fmtDur(t); const ch = chapterAt(t); E.pch.textContent = ch; E.pch.hidden = !ch;
    E.ptip.hidden = false;
    const w = E.ptip.offsetWidth, x = Math.max(8 + w / 2, Math.min(pr.width - 8 - w / 2, e.clientX - pr.left));
    E.ptip.style.left = `${x - (r.left - pr.left)}px`;
    if (d) { const f = t / d; E.hov.style.transform = `scaleX(${f})`; }
  }
  let prevAt = 0, prevT = null;
  const preview = (t) => { prevT = t; const now = Date.now(); if (now - prevAt < 120 || vd.seeking) return; prevAt = now; prevT = null; try { o.ytSeek(t); } catch (e) {} };
  E.prog.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    try { E.prog.setPointerCapture(e.pointerId); } catch (x) {}
    scrub = { t: tAt(e), id: e.pointerId }; pl.classList.add("cx-scrub"); hideTip();
    ptip(e, scrub.t); preview(scrub.t); render();
  });
  E.prog.addEventListener("pointermove", (e) => {
    if (scrub) { scrub.t = tAt(e); ptip(e, scrub.t); preview(scrub.t); render(); return; }
    if (e.pointerType === "mouse") ptip(e, tAt(e));
  });
  const endScrub = (e, commit) => {
    if (!scrub) return;
    const t = scrub.t; scrub = null; pl.classList.remove("cx-scrub");
    if (e.pointerType !== "mouse" || !E.prog.matches(":hover")) E.ptip.hidden = true;
    if (commit) seekTo(t); else o.sync();
    show();
  };
  E.prog.addEventListener("pointerup", (e) => endScrub(e, true));
  E.prog.addEventListener("pointercancel", (e) => endScrub(e, false));
  E.prog.addEventListener("lostpointercapture", (e) => { if (scrub) endScrub(e, true); });
  E.prog.addEventListener("pointerleave", () => { if (!scrub) E.ptip.hidden = true; });
  const prevIv = setInterval(() => { if (scrub && prevT != null && !vd.seeking) preview(prevT); }, 150);

  /* ---- volume slider ---- */
  if (E.vs) {
    const vAt = (e) => { const r = E.vs.querySelector(".cx-vt").getBoundingClientRect(); return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); };
    E.vs.addEventListener("pointerdown", (e) => { e.preventDefault(); e.stopPropagation(); try { E.vs.setPointerCapture(e.pointerId); } catch (x) {} vdrag = true; E.vol.classList.add("drag"); setVol(vAt(e)); });
    E.vs.addEventListener("pointermove", (e) => { if (vdrag) setVol(vAt(e)); });
    const vend = () => { if (!vdrag) return; vdrag = false; E.vol.classList.remove("drag"); if (P.a.volume > 0 && !P.a.muted) ls.set("vol", P.a.volume); };
    E.vs.addEventListener("pointerup", vend); E.vs.addEventListener("pointercancel", vend);
    E.vs.addEventListener("wheel", (e) => { e.preventDefault(); setVol(P.a.volume + (e.deltaY < 0 ? 0.05 : -0.05), false); }, { passive: false });
  }

  /* ---- settings menu ---- */
  function openMenu(page) {
    menuPage = page; hideTip();
    const r = ls.get("rate", 1), rows = [];
    if (page === "main") {
      rows.push(`<button type="button" class="cx-mi" data-go="cc">${pIcon("cc")}<span>Subtitles/CC</span><span class="v">${!ccOk() ? "Unavailable" : ccOn() ? "On" : "Off"}${ccOk() ? pIcon("chevR") : ""}</span></button>`);
      rows.push(`<button type="button" class="cx-mi" data-go="speed">${pIcon("speed")}<span>Playback speed</span><span class="v">${rateName(r)}${pIcon("chevR")}</span></button>`);
      const h = vd.videoHeight;
      rows.push(`<div class="cx-mi static">${pIcon("hd")}<span>Quality</span><span class="v">${h ? `${h}p${h >= 720 ? `<sup class="cx-hdb">HD</sup>` : ""}` : "Auto"}</span></div>`);
    } else {
      rows.push(`<button type="button" class="cx-mi hd" data-go="main">${pIcon("chevL")}<span>${page === "speed" ? "Playback speed" : "Subtitles/CC"}</span></button>`);
      const opts = page === "speed" ? RATES.map((x) => [x, rateName(x), x === r]) : [[0, "Off", !ccOn()], [1, "On", ccOn()]];
      for (const [val, name, on] of opts) rows.push(`<button type="button" class="cx-mi opt${on ? " on" : ""}" role="menuitemradio" aria-checked="${on}" data-${page}="${val}"><span class="ck">${on ? pIcon("check") : ""}</span><span>${name}</span></button>`);
    }
    menu.innerHTML = rows.join("");
    placeMenu(); menu.hidden = false; scrim.hidden = !touch;
    for (const b of E.gear) b.classList.add("open");
    render();
  }
  function closeMenu() { if (!menuPage) return; menuPage = null; menu.hidden = true; scrim.hidden = true; for (const b of E.gear) b.classList.remove("open"); show(); }
  menu.addEventListener("click", (e) => {
    e.stopPropagation();
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.go) { openMenu(b.dataset.go); return; }
    if (b.dataset.speed != null) { setRate(Number(b.dataset.speed)); closeMenu(); return; }
    if (b.dataset.cc != null) { setCC(b.dataset.cc === "1"); closeMenu(); }
  });
  scrim.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); closeMenu(); menuShutAt = Date.now(); });
  let menuShutAt = 0;
  // (the touch scrim closes the menu on its own click, so the tap never reaches what lies under it)
  const onDocDown = (e) => { if (menuPage && !menu.contains(e.target) && e.target !== scrim && !e.target.closest(".cx-gear")) { closeMenu(); menuShutAt = Date.now(); } };
  document.addEventListener("pointerdown", onDocDown, true);

  /* ---- tooltips (mouse only) ---- */
  function hideTip() { E.tip.hidden = true; }
  cx.addEventListener("pointerover", (e) => {
    const b = e.target.closest("[data-tip]"); if (!b || touch || e.pointerType !== "mouse" || menuPage) return;
    E.tip.textContent = b.dataset.tip; E.tip.hidden = false;
    const r = b.getBoundingClientRect(), pr = pl.getBoundingClientRect(), w = E.tip.offsetWidth;
    E.tip.style.left = `${Math.max(8, Math.min(pr.width - w - 8, r.left - pr.left + r.width / 2 - w / 2))}px`;
    E.tip.style.top = `${r.top - pr.top - E.tip.offsetHeight - 6}px`;
  });
  cx.addEventListener("pointerout", (e) => { if (e.target.closest("[data-tip]") && !(e.relatedTarget && e.target.closest("[data-tip]").contains(e.relatedTarget))) hideTip(); });

  cx.addEventListener("focusin", () => { if (kbFocus()) show(); });  // Tab into the controls brings them up

  /* ---- buttons ---- */
  cx.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || !cx.contains(b)) return;
    e.stopPropagation(); hideTip();
    if (e.detail) { try { pl.focus({ preventScroll: true }); } catch (x) { b.blur(); } }  // a mouse click: no focus ring; the keys keep driving the player
    const c = b.classList;
    if (c.contains("cx-play")) { const p = playing(); if (ended()) play(); else p ? pause() : play(); show(); }
    else if (c.contains("cx-next")) goNext(false);
    else if (c.contains("cx-mute")) toggleMute();
    else if (c.contains("cx-ccb")) setCC(!ccOn());
    else if (c.contains("cx-gear")) menuPage ? closeMenu() : openMenu("main");
    else if (c.contains("cx-fsb")) toggleFs();
    else if (c.contains("cx-th")) { o.theatre(); renderTh(); }
    else if (c.contains("cx-pip")) togglePip();
    else if (c.contains("cx-prev")) { if (o.prevItem()) o.prev(); }
    else if (c.contains("cx-retry")) { E.err.hidden = true; pl.classList.remove("cx-error"); P._errN = 0; P.wantPlay = true; P.reload(P.a.currentTime || pendingT); }
    else if (c.contains("cx-replay")) { hideEnd(); seekTo(0); play(); }
    else if (c.contains("cx-cancel")) { stopCountdown(); showEnd(false); }
    else if (c.contains("cx-playnow")) goNext(false);
  });
  E.end.addEventListener("click", (e) => {
    const a = e.target.closest(".cx-ncard"); if (!a) return;
    e.preventDefault(); e.stopPropagation(); goNext(false);
  });

  for (const b of E.auto) b.addEventListener("click", (e) => { if (e.detail) { hideTip(); setTimeout(() => { const cb = b.querySelector("input"); if (cb && document.activeElement === cb) cb.blur(); }, 0); } });

  /* ---- the picture: click / tap / double click; hold = 2x; double tap on the sides = -/+10 s ----
     Listeners on #player in the capture phase see a gesture before the controls do, so the end of a hold or a seek
     tap is swallowed before it counts as a click (play/pause or show/hide). */
  const badge = $("#hold2x", pl);
  let hold = null, eatUntil = 0, lastTap = null, chain = null, touchAt = 0;
  const eat = (e) => { if (e.cancelable) e.preventDefault(); e.stopPropagation(); };
  const hitRect = (e) => (e.target === E.hit || e.target === vd ? pl.getBoundingClientRect() : null);
  const endHold = () => {
    if (hold) clearTimeout(hold.t);
    hold = null;
    if (!held) return false;
    held = false; badge.hidden = true; eatUntil = Date.now() + 500; render();
    for (const k of ["pointerup", "mouseup", "touchend", "touchcancel", "blur"]) window.removeEventListener(k, endHold, true);
    const r = ls.get("rate", 1); P.a.playbackRate = r; try { vd.playbackRate = r; } catch (e) {}
    return true;
  };
  const onDown = (e) => {
    lastPtr = e.pointerType || "mouse";
    if (lastPtr === "touch") touchAt = Date.now();
    if (held || (e.pointerType === "mouse" && e.button !== 0)) return;
    const r = hitRect(e); if (!r) return;
    if (hold) clearTimeout(hold.t);
    hold = { x: e.clientX, y: e.clientY, r, type: e.pointerType, moved: false, shown: !isHidden(), t: setTimeout(() => {
      if (!hold || hold.moved || !playing()) return;
      held = true; badge.hidden = false; hideTip(); render();
      P.a.playbackRate = 2; try { vd.playbackRate = 2; } catch (x) {}
      // a release anywhere ends it (a mouse can leave the player while pressed)
      for (const k of ["pointerup", "mouseup", "touchend", "touchcancel", "blur"]) window.addEventListener(k, endHold, true);
      if (navigator.vibrate) try { navigator.vibrate(10); } catch (x) {}
    }, 450) };
  };
  pl.addEventListener("pointerdown", onDown, true);
  const onMoveCap = (e) => { if (hold && !held && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 12) { hold.moved = true; clearTimeout(hold.t); } };
  pl.addEventListener("pointermove", onMoveCap, true);
  const onEnd = (e) => {
    const h = hold;
    // touch: a pointercancel comes when the browser takes over (long press menu); the finger is still down, keep holding
    if (e.type === "pointercancel" && e.pointerType === "touch") return;
    if (endHold()) { eat(e); return; }
    if (e.type === "pointerup" && e.pointerType === "touch" && h && !h.moved) {  // double tap on the sides
      const side = h.x < h.r.left + h.r.width / 3 ? -1 : h.x > h.r.right - h.r.width / 3 ? 1 : 0, now = Date.now();
      if (side && chain && chain.side === side && now < chain.until) { chain.total += 10; chain.until = now + 700; seekBy(10 * side, chain.total); eatUntil = now + 400; }
      else if (side && lastTap && lastTap.side === side && now - lastTap.t < 320) {
        chain = { side, total: 10, until: now + 700 }; seekBy(10 * side, 10); eatUntil = now + 400;
        if (lastTap.shown) show(); else hideNow();  // undo the first tap's show/hide
        lastTap = null;
      } else { lastTap = side ? { side, t: now, shown: h.shown } : null; chain = null; }
    }
    if (Date.now() < eatUntil) eat(e);
  };
  for (const k of ["pointerup", "pointercancel", "touchend", "touchcancel", "mouseup", "click", "dblclick"]) pl.addEventListener(k, onEnd, true);
  const onCtx = (e) => { if (held || hold || Date.now() - touchAt < 1500) e.preventDefault(); };
  pl.addEventListener("contextmenu", onCtx, true);
  E.hit.addEventListener("click", (e) => {
    if (menuPage) { closeMenu(); return; }
    if (Date.now() - menuShutAt < 600) return;  // this click only closed the settings menu
    if (lastPtr === "touch" || lastPtr === "pen") {
      if (isHidden()) { show(); pl.classList.add("cx-fresh"); setTimeout(() => pl.classList.remove("cx-fresh"), 350); }
      else hideNow();
      return;
    }
    toggle(true);
  });
  E.hit.addEventListener("dblclick", (e) => { if (lastPtr === "mouse") { e.preventDefault(); toggleFs(); } });
  const onMove = (e) => { if (e.pointerType === "mouse") show(); };
  pl.addEventListener("pointermove", onMove);
  pl.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !scrub) { shownUntil = 0; over = false; render(); } });
  E.bot.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") over = true; });
  E.bot.addEventListener("pointerleave", () => { over = false; show(); });

  /* ---- end screen: next video with a countdown when autoplay is on, and replay ---- */
  /* autoplay on: one "Up next in 8" card with Cancel / Play now. Off (or after Cancel): Replay and a grid of related
     videos, like YouTube's end screen. The tiles are plain video links (the click handler hands the sound off). */
  function showEnd(auto) {
    const n = nextItem();
    stopCountdown();
    pl.classList.add("cx-ended");
    const N = 8;
    const nth = (x, ring) => `<span class="cx-nth" style="background-image:url(${thumbUrl(x.vid)})">${ring ? `<svg class="cx-ring" viewBox="0 0 44 44"><circle cx="22" cy="22" r="20"/><circle class="arc" cx="22" cy="22" r="20" style="animation-duration:${N}s"/></svg>` : ""}<span class="cx-nplay">${pIcon("play")}</span>${x.duration ? `<span class="dur">${fmtDur(x.duration)}</span>` : ""}</span>`;
    const tiles = () => {
      const seen = new Set(), list = [];
      for (const x of [n, ...(hyb() ? P.queue : []), ...upNext(o.queue())]) if (x && !seen.has(x.vid) && list.length < 6) { seen.add(x.vid); list.push(x); }
      return list;
    };
    if (auto && n) {
      E.end.innerHTML = `<div class="cx-endin auto">
        <div class="cx-upl">Up next in <b class="cx-cd">${N}</b></div>
        <a class="cx-ncard" href="/v/${n.vid}" data-link>${nth(n, true)}<span class="cx-ntx"><b>${esc(n.title || "")}</b><span>${esc(n.channel || "")}</span></span></a>
        <div class="cx-ebtns"><button type="button" class="cx-eb cx-cancel">Cancel</button><button type="button" class="cx-eb pri cx-playnow">Play now</button></div>
      </div>`;
    } else {
      const ts = tiles();
      E.end.innerHTML = ts.length ? `<div class="cx-endg">
        <div class="cx-eghd"><span>${n ? "Up next" : "More videos"}</span><button type="button" class="cx-eb cx-replay">${pIcon("replay")}Replay</button></div>
        <div class="cx-tiles">${ts.map((x) => `<a class="cx-tile" href="/v/${x.vid}" data-link data-vid="${x.vid}" data-title="${esc(x.title || "")}" data-channel="${esc(x.channel || "")}" data-dur="${x.duration || ""}">${nth(x)}<span class="cx-tt"><b>${esc(x.title || "")}</b><span>${esc(x.channel || "")}</span></span></a>`).join("")}</div>
      </div>` : `<button type="button" class="cx-eb big cx-replay">${pIcon("replay")}Replay</button>`;
    }
    E.end.hidden = false;
    if (auto && n) {
      let left = N; const cd = q(".cx-cd");
      endT = setInterval(() => {
        left--; if (cd) cd.textContent = left;
        if (left <= 0) { stopCountdown(); if (document.visibilityState === "visible" && ended()) goNext(true); }
      }, 1000);
    }
    show();
  }
  function stopCountdown() { clearInterval(endT); endT = null; }
  function hideEnd() { stopCountdown(); if (!E.end.hidden) { E.end.hidden = true; E.end.innerHTML = ""; } pl.classList.remove("cx-ended"); }
  P.nextHook = () => { if (!hyb() || !document.body.contains(pl) || !nextItem()) return false; hideEnd(); o.next(false); return true; };
  P.endHook = () => {
    if (!hyb() || document.visibilityState !== "visible" || !document.body.contains(pl)) return false;
    showEnd(autoOn() && !!nextItem());
    return true;
  };
  const onAPlay = () => { if (same() && !P.a.ended) hideEnd(); show(); };
  const onASeek = () => { if (same() && !P.a.ended && !E.end.hidden) hideEnd(); };
  P.a.addEventListener("play", onAPlay); P.a.addEventListener("seeking", onASeek);
  const onAPause = () => show();
  P.a.addEventListener("pause", onAPause);

  /* ---- keyboard (like YouTube; not while typing) ---- */
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !document.body.contains(pl)) return;
    if (sheetEl) return;  // a bottom sheet (description, comments) is modal: its keys scroll it (Escape closes it)
    const tg = e.target, k = e.key, inPl = !!tg && pl.contains(tg);
    const sw = inPl && tg.matches && tg.matches("input[type=checkbox]");  // the autoplay switch: Space/Enter toggle it, the other keys work
    if (tg && tg.closest && tg.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']") && !sw) return;
    if ((k === " " || k === "Enter") && (sw || (tg && tg.closest && tg.closest("button, a, summary, [role=slider], [role=button], [tabindex='0']") && !inPl))) return;
    if (k === "Enter" && inPl) return;
    // Space on a focused control presses it (Mute, CC, Settings...), like any button; on the picture it plays/pauses
    if (k === " " && inPl && tg.closest && tg.closest("button, [role=button]")) return;
    if (k === " " && inPl && tg.closest && tg.closest("a[href]")) { e.preventDefault(); tg.closest("a[href]").click(); return; }  // end-screen tiles open
    if (E.vs && tg === E.vs && /^Arrow(Left|Right|Up|Down)$/.test(k)) {  // the focused volume slider: arrows change the volume
      const x = Math.round((P.a.muted ? 0 : P.a.volume) * 100) + (k === "ArrowRight" || k === "ArrowUp" ? 5 : -5);
      setVol(x / 100, false); show(); e.preventDefault(); e.stopPropagation(); return;
    }
    let done = true;
    if (k === "Escape") { if (menuPage) closeMenu(); else if (pl.classList.contains("cx-pfs") && !fsEl()) setPfs(false); else done = false; }
    else if (k === "k" || k === "K" || k === " ") toggle(true);
    else if (k === "j" || k === "J") seekBy(-10, 10);
    else if (k === "l" || k === "L") seekBy(10, 10);
    else if (k === "ArrowLeft") seekBy(-5, 5);
    else if (k === "ArrowRight") seekBy(5, 5);
    else if ((k === "ArrowUp" || k === "ArrowDown") && (inPl || pl.classList.contains("cx-pfs"))) { const x = Math.round((P.a.muted ? 0 : P.a.volume) * 100) + (k === "ArrowUp" ? 5 : -5); setVol(x / 100, false); note(`${pIcon(volIcon())}${Math.max(0, Math.min(100, x))}%`); }
    else if (k === "m" || k === "M") { toggleMute(); note(`${pIcon(volIcon())}${P.a.muted ? "Muted" : Math.round(P.a.volume * 100) + "%"}`); }
    else if (k === "f" || k === "F") toggleFs();
    else if ((k === "t" || k === "T") && !touch && !matchMedia("(max-width: 1000px)").matches) { o.theatre(); renderTh(); }
    else if (k === "c" || k === "C") setCC(!ccOn());
    else if (k === "i" || k === "I") { if (E.pip) togglePip(); else done = false; }
    else if (k === "N" && e.shiftKey) goNext(false);
    else if (k === "P" && e.shiftKey) { if (o.prevItem()) o.prev(); }
    else if (k === ">" || k === "<") { const r = ls.get("rate", 1), i = RATES.indexOf(r) < 0 ? 3 : RATES.indexOf(r); setRate(RATES[Math.max(0, Math.min(RATES.length - 1, i + (k === ">" ? 1 : -1)))]); }
    else if (/^[0-9]$/.test(k) && !e.shiftKey) seekTo((dur() * Number(k)) / 10);
    else if ((k === "," || k === ".") && !playing()) seekTo(cur() + (k === "." ? 1 / 30 : -1 / 30));
    else if (k === "Home") seekTo(0);
    else if (k === "End") seekTo(dur());
    else done = false;
    if (!done) return;
    e.preventDefault(); e.stopPropagation();
    if (!/^[kK ]$/.test(k)) show();
  };
  document.addEventListener("keydown", onKey);

  /* ---- fullscreen / theatre / misc ---- */
  const onFs = () => {
    if (!fsEl() && realFs) setPfs(false, true);  // Esc / the browser left full screen
    renderFs(); show();
    if (!fsEl()) { try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch (e) {} }
  };
  document.addEventListener("fullscreenchange", onFs); document.addEventListener("webkitfullscreenchange", onFs);
  const vol0 = ls.get("vol", null); if (typeof vol0 === "number" && vol0 > 0 && vol0 <= 1) P.a.volume = vol0;
  const renderHd = () => { for (const b of E.gear) b.classList.toggle("hd", vd.videoHeight >= 720); };  // the HD badge only for 720p and up
  vd.addEventListener("loadedmetadata", renderHd); vd.addEventListener("resize", renderHd);
  renderVol(); renderCC(); renderAuto(); renderFs(); renderTh(); renderHd(); drawGaps(); render();
  const onAuto = (e) => {
    if (!e.target || e.target.id !== "autonext") return;
    renderAuto();
    if (!E.end.hidden && ended()) showEnd(autoOn() && !!nextItem());
  };
  /* sound stream failed after its retries: an in-player panel (the picture alone has no sound to fall back on) */
  const onAErr = (e) => {
    if (!same()) return;
    const d = (e && e.detail) || {};
    E.err.innerHTML = `<div><b>Couldn't play this video</b><span title="${esc(d.message || "")}">${d.code === 2 ? "The connection dropped." : "The stream didn't load."} Error ${esc(String(d.code || "?"))}</span><p><button type="button" class="cx-eb pri cx-retry">Try again</button><a class="cx-eb" href="https://www.youtube.com/watch?v=${v.vid}" target="_blank" rel="noopener">Open on YouTube</a></p></div>`;
    E.err.hidden = false; pl.classList.add("cx-error");
  };
  document.addEventListener("ht:audioerr", onAErr);
  const onVErr = () => { if (hyb() && !P.a.paused) note("Picture unavailable, sound continues"); };
  vd.addEventListener("error", onVErr);
  /* the locked phone / hidden tab cannot count down: go to the next item at once (the page follows on return) */
  const onHide = () => { if (document.visibilityState === "hidden" && endT && autoOn() && nextItem() && ended()) { stopCountdown(); P.next(true); } };
  document.addEventListener("visibilitychange", onHide);
  /* one-time hint on phones: seeking is a double tap */
  function hint() { if (hintShown || !E.hint) return; hintShown = true; ls.set("dtapHint", 1); E.hint.hidden = false; setTimeout(() => { E.hint.hidden = true; }, 4000); }
  document.addEventListener("change", onAuto);

  return {
    endHold, seekBy, show, toggle, toggleFs, nfsOff, setRate, setCC, openMenu, closeMenu, pendingT: () => pendingT,
    scrubbing: () => !!scrub, theatre: renderTh,
    destroy() {
      cancelAnimationFrame(raf); clearInterval(tickIv); for (const k of MEV) P.a.removeEventListener(k, kick); clearInterval(prevIv); endHold(); stopCountdown(); closeMenu();
      nfsOff("destroy");  // native full screen ends with its video (the sound goes back to <audio> first)
      if (P._keepFs) pl.classList.remove("cx-pfs");  // the next video's player keeps the screen (html.pfs, <html> fullscreen)
      else { const wasReal = realFs; setPfs(false, wasReal); if (wasReal && fsEl() === root) exitFs(); }
      menu.remove(); scrim.remove();
      document.removeEventListener("ht:audioerr", onAErr); document.removeEventListener("visibilitychange", onHide); vd.removeEventListener("error", onVErr);
      vd.removeEventListener("loadedmetadata", renderHd); vd.removeEventListener("resize", renderHd);
      P.endHook = null; P.nextHook = null;
      document.removeEventListener("keydown", onKey); document.removeEventListener("pointerdown", onDocDown, true);
      document.removeEventListener("fullscreenchange", onFs); document.removeEventListener("webkitfullscreenchange", onFs);
      document.removeEventListener("change", onAuto);
      P.a.removeEventListener("play", onAPlay); P.a.removeEventListener("seeking", onASeek); P.a.removeEventListener("pause", onAPause);
    },
  };
}

/* ---------- watch ---------- */
const playIcon = `<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>`;
/* o: { tap: poster with the play button, cs: click-start poster (sound already started, waiting for the picture),
        np: unplayable poster, resume: 0..1 resume bar, iframe: YouTube iframe mode (floating theatre button) } */
const playerHTML = (vid, o = {}) => `<div class="player" id="player" tabindex="-1"><div id="ytp"></div>${o.tap ? tapHTML(vid, o.resume) : ""}${o.cs ? `<div class="cx-poster" data-poster="${vid}" style="background-image:${posterBg(vid)}"><span class="cx-pspin"></span></div>` : ""}${o.np ? npHTML(vid) : ""}<div class="audio-cover" id="cover" hidden style="background-image:url(${thumbUrl(vid)})"><div><b>Playing in the background</b><span class="small">You can turn the screen off; the sound keeps going.</span><br><br><button class="btn" id="toVideo">${I.video}Switch to video</button></div></div>${o.iframe ? `<button class="theatre-btn" id="theatreBtn" aria-label="Theatre mode (t)" title="Theatre mode (t)"><svg viewBox="0 0 24 24"><path d="M2 6h20v12H2V6zm2 2v8h16V8H4z"/></svg></button>` : ""}<div class="hold2x" id="hold2x" hidden>2x <svg viewBox="0 0 24 24"><path d="M4 18l8.5-6L4 6v12zm9-12v12l8.5-6L13 6z"/></svg></div></div>`;
const tapHTML = (vid, resume) => `<button class="tapplay" id="tapPlay" data-poster="${vid}" style="background-image:${posterBg(vid)}" aria-label="Play"><span class="pc">${playIcon}</span>${resume > 0 ? `<span class="rbar"><i style="width:${Math.min(100, resume * 100)}%"></i></span>` : ""}</button>`;
const npHTML = (vid) => `<div class="np-poster" style="background-image:url(${thumbUrl(vid)})"><div><span class="np-msg">Can't play here</span><a class="np-yt" href="https://www.youtube.com/watch?v=${vid}" target="_blank" rel="noopener">Open on YouTube</a></div></div>`;
const unplayable = (v) => !!v && (v.live_status === "is_live" || v.live_status === "is_upcoming" || (v.availability && !/^(public|unlisted)$/.test(v.availability)) || (v.age_limit || 0) >= 18);
const AV_TINTS = 8;
const avatarHTML = (v) => {
  const name = v.channel || "?", letter = esc((name.match(/[\p{L}\p{N}]/u) || ["?"])[0].toUpperCase());
  let h = 0; for (const ch of name) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const ci = v.channel_info || {}, href = chanHref(v);
  const inner = ci.avatar ? `<img alt="" src="${esc(yimg(ci.avatar))}" onerror="this.remove()">` : "";
  return `<${href ? `a href="${href}" data-link` : "span"} class="wav av${h % AV_TINTS}" aria-label="${esc(name)}"><span>${letter}</span>${inner}</${href ? "a" : "span"}>`;
};
const fmtSubs = (n) => { if (n == null) return ""; const f = (x) => x.toLocaleString("en-US", { maximumFractionDigits: x < 10 ? 2 : x < 100 ? 1 : 0 }); return `${n >= 1e6 ? f(n / 1e6) + "M" : n >= 1e3 ? f(n / 1e3) + "K" : n} subscriber${n === 1 ? "" : "s"}`; };
const shortAgo = (d) => { if (!d) return ""; const s = Date.now() / 1000 - Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 1000; return s < 86400 ? "today" : s < 7 * 86400 ? `${Math.floor(s / 86400)}d ago` : s < 30 * 86400 ? `${Math.floor(s / (7 * 86400))}w ago` : s < 365 * 86400 ? `${Math.floor(s / (30 * 86400))}mo ago` : `${Math.floor(s / (365 * 86400))}y ago`; };
const tagLink = (t) => `<a class="htag" href="/search?q=${encodeURIComponent("#" + t)}" data-link>#${esc(t)}</a>`;
/* plain text -> HTML: escaped, URLs as links (shown without the scheme), m:ss / h:mm:ss as seek buttons, #tags as searches */
function richText(text) {
  const out = []; const re = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g; let i = 0, m;
  const plain = (x) => esc(x)
    .replace(/(^|[\s(\[])((?:\d{1,2}:)?\d{1,2}:\d{2})(?=$|[\s)\].,;:!?-])/g, (_, a, t) => `${a}<button class="ts" data-t="${t}">${t}</button>`)
    .replace(/(^|\s)#([\p{L}\p{N}_]{2,40})/gu, (_, a, t) => `${a}${tagLink(t)}`);
  while ((m = re.exec(text))) {
    out.push(plain(text.slice(i, m.index)));
    const u = m[0], shown = u.replace(/^https?:\/\/(www\.)?/, "");
    out.push(`<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(shown.length > 60 ? shown.slice(0, 59) + "…" : shown)}</a>`);
    i = m.index + u.length;
  }
  out.push(plain(text.slice(i)));
  return out.join("");
}
const initials = (n) => esc(((n || "?").match(/[\p{L}\p{N}]/gu) || ["?"]).slice(0, 2).join("").toUpperCase());
const SKEL_BODY = `<div class="wskel"><i style="width:80%"></i><i style="width:50%"></i><div class="wskel-row"><b></b><i style="width:120px"></i><i style="width:100px;border-radius:18px"></i></div><i class="d"></i></div>`;
const SKEL_SIDE = `<div class="upnext-hd">Up next</div>${Array.from({ length: 8 }, () => `<div class="rel skel-rel"><span class="thumb skel"></span><span><i></i><i></i></span></div>`).join("")}`;

async function pageWatch(vid, tParam, my = navSeq) {
  const alive = () => my === navSeq;
  /* Back/Forward, a pasted URL, the history page: while this tab already plays something, the new video's sound starts
     here, before the first await (still inside the user's gesture where there was one). */
  if (ytBlocked && P.everPlayed && P.cur && P.cur.vid !== vid && P._handoff !== vid && !(P._clickStart && P._clickStart.vid === vid)) {
    const c = posCache.get(vid) || {}, start = tParam != null ? tParam : localPos.get(vid) || c.pos || 0;
    P._handoff = vid; P.withVideo = vid; P.quietOnce = true;
    const pr = P.play({ vid, title: c.title || "", channel: c.channel || "", duration: c.duration || null }, start, []);
    const cs = P._clickStart = { vid, rejected: false, start };
    if (pr) pr.catch(() => { if (P._clickStart === cs) { cs.rejected = true; if (P._handoff === vid) P._handoff = null; P.miniVis(); document.dispatchEvent(new CustomEvent("ht:startfail")); } });
    P.miniVis();
  }
  const sameAudio = () => !!P.cur && P.cur.vid === vid;
  const lifeAc = new AbortController();  // listeners that end with this page (chat, visualViewport)
  let cs = P._clickStart && P._clickStart.vid === vid && sameAudio() ? P._clickStart : null;
  const csLive = () => cs && !cs.rejected;
  let mine = csLive() ? P.cur : null;  // the sound item this page started before its details came (click/Back start, early tap)
  const pc = posCache.get(vid) || {};
  const early = ytBlocked;
  const wide = matchMedia("(min-width: 1001px)");
  const th0 = wide.matches && ls.get("theatre", false);
  document.body.classList.toggle("theatre-on", th0);
  // the page shell: the player first (it never moves), skeletons for the rest
  main.innerHTML = `<div class="watch${th0 ? " theatre" : ""}"><div class="wmain">${early
    ? playerHTML(vid, { tap: !sameAudio() && !csLive(), cs: csLive(), resume: pc.pos && pc.duration ? pc.pos / pc.duration : 0 })
    : `<div class="player skel" id="player"></div>`}<div class="wbody">${SKEL_BODY}</div></div><aside class="wside">${SKEL_SIDE}</aside></div>`;
  if (P._keepFs) { if (early) $("#player").classList.add("cx-pfs", "cx-fs"); else dropFs(); }  // still full screen from the last video
  // the device's own resume point first (kept by P.flush): a tap right after a reload starts at the right second
  let earlyTap = false, pendingStart = tParam != null ? tParam : localPos.get(vid) || pc.pos || 0;
  const earlyPlay = () => {  // a tap before the details came: the sound starts in the tap (iOS rule)
    if (!alive()) return;
    earlyTap = true; const tp = $("#tapPlay"); if (tp) tp.remove();
    P.withVideo = vid;
    const pr = P.play({ vid, title: pc.title || vid, channel: pc.channel || "", duration: pc.duration || null }, pendingStart, null); if (pr) pr.catch(() => {});
    mine = P.cur;
  };
  if (early && $("#tapPlay")) $("#tapPlay").onclick = earlyPlay;
  const ytOk = early ? Promise.resolve(false) : loadYT().then(() => true, () => false);
  let v = null, failMsg = null;
  const fetchDetails = async () => {
    for (let i = 0; ; i++) {
      // a hung request never rejects: cap each try so the retry (and the error) can happen
      const sig = window.AbortSignal && AbortSignal.timeout ? { signal: AbortSignal.timeout(12000) } : {};
      try { return await api(`/api/video/${encodeURIComponent(vid)}`, sig); } catch (e) {
        if (!alive()) throw e;
        if (e.status === 404 || /not in the catalog|not found/i.test(e.message)) { e.gone = true; throw e; }
        if (i < 2) { await new Promise((r) => setTimeout(r, 1500 * (i + 1))); continue; }
        throw e;
      }
    }
  };
  /* The sound started before the details: give it its title, queue and the server's resume point when they arrive,
     even if the user has left this page by then. The server's point wins if it differs and the sound has not moved on. */
  const adopt = (d) => {
    if (!mine || P.cur !== mine || !d) return;
    if (!alive()) {
      P.cur = { vid: d.vid, title: d.title, channel: d.channel, duration: d.duration };
      P.queue = upNext(d.related.map((r) => ({ vid: r.vid, title: r.title, channel: r.channel, duration: r.duration }))); P.meta(); P.ui();
    }
    const st = d.state || {}, r = tParam == null ? resumeOf(st.pos, st.dur) : 0, t = P._seekT != null ? P._seekT : P.a.currentTime;
    if (r && Math.abs(t - r) > 10 && t - (P._start || 0) < 10) { P.seek(r); if (cs) cs.start = r; }
  };
  try { v = await fetchDetails(); adopt(v); } catch (e) {
    if (!alive()) return;
    if (e.gone) {
      if (sameAudio() && (P._handoff === vid || csLive())) P.stop();
      dropFs();
      main.innerHTML = `<div class="empty gone"><b>This video isn't available</b><p><a class="pill" href="https://www.youtube.com/watch?v=${esc(vid)}" target="_blank" rel="noopener">${I.yt}Open on YouTube</a></p><p><a href="/" data-link>Back to the feed</a></p></div>`;
      return;
    }
    failMsg = e.message;
  }
  if (!alive()) return;
  const proxy = !(await ytOk);  // YouTube unreachable: picture and sound both come through this server (always hybrid)
  if (!alive()) return;
  if (!v) v = { vid, title: pc.title || "", channel: pc.channel || "", duration: pc.duration || null, chapters: [], related: [], mentions: [], card: {}, state: {}, _partial: true };
  document.title = `${v.title || vid} - ${TITLE}`;
  const st = v.state || {};
  const resumeAt = tParam != null ? tParam : csLive() ? cs.start || 0 : resumeOf(st.pos, st.dur);
  if (!earlyTap) pendingStart = resumeAt;
  let vinfo = { vid: v.vid, title: v.title, channel: v.channel, duration: v.duration };
  let queue = v.related.map((r) => ({ vid: r.vid, title: r.title, channel: r.channel, duration: r.duration }));
  const autoBg = ls.get("autoBg", true);
  const hybridOk = proxy || (isPhone() && autoBg);  // on phones: sound from <audio>, picture from a muted iframe (sound keeps going when locked)
  const np = proxy && unplayable(v);
  if (!early) {
    $("#player").outerHTML = playerHTML(v.vid, { tap: hybridOk && !sameAudio(), iframe: true });
  } else if (np) {
    if (sameAudio() && (P._handoff === vid || csLive() || earlyTap)) P.stop();
    dropFs();
    const pl0 = $("#player"); pl0.classList.remove("cx-pfs", "cx-fs"); pl0.querySelectorAll(".tapplay,.cx-poster").forEach((x) => x.remove()); pl0.insertAdjacentHTML("beforeend", npHTML(vid));
  } else if (!earlyTap && !sameAudio() && !$("#tapPlay")) {  // a click start was rejected before we got here
    const pl0 = $("#player"); pl0.querySelectorAll(".cx-poster").forEach((x) => x.remove());
    pl0.insertAdjacentHTML("beforeend", tapHTML(vid, resumeAt && v.duration ? resumeAt / v.duration : 0));
  } else if ($("#tapPlay") && resumeAt && v.duration && !$("#tapPlay .rbar")) {
    $("#tapPlay").insertAdjacentHTML("beforeend", `<span class="rbar"><i style="width:${Math.min(100, (100 * resumeAt) / v.duration)}%"></i></span>`);
  }

  /* --- player: YouTube iframe (video) ⇄ <audio> (background) --- */
  let ytp = null, vSession = Math.random().toString(36).slice(2), vPlayed = 0, vLast = null, vTimer = null, vLastSent = Date.now(), vSentPos = resumeAt || 0;
  let hybrid = false, ourSeek = 0, syncT = null, ytPauseAt = 0, wakeAt = 0, sysPauseAt = 0, ctl = null, fsPauseAt = 0;
  let tightUntil = 0, stuckSince = 0, stuckTries = 0;  // lip sync: a closer match just after a start; a picture seek that hangs
  const native = () => ytp instanceof NativePlayer;
  const pipOn = () => native() && (document.pictureInPictureElement === ytp.v || ytp.v.webkitPresentationMode === "picture-in-picture");
  const showCover = () => { const c = $("#cover"); if (c) c.hidden = !sameAudio() || hybrid; document.body.classList.toggle("audio-cover", !!c && !c.hidden); P.miniVis(); };
  const vAccount = () => { if (hybrid) return; if (!ytp || !ytp.getCurrentTime) return; const t = ytp.getCurrentTime(); if (vLast != null && ytp.getPlayerState() === 1) { const d = t - vLast; if (d > 0 && d < 5) vPlayed += d; } vLast = t; };
  const vFlush = (beacon = false) => {
    if (!ytp || !ytp.getCurrentTime || hybrid) return;
    vAccount(); const pos = ytp.getCurrentTime();
    if (vPlayed < 0.5 && Math.abs(pos - vSentPos) < 1) return;  // if the video didn't play (e.g. audio was playing), don't overwrite the position
    vSentPos = pos;
    sendProgress(v.vid, JSON.stringify({ pos, dur: ytp.getDuration() || v.duration, delta: Math.round(vPlayed * 10) / 10, mode: "video", session: vSession }), beacon);
    vPlayed = 0; vLastSent = Date.now();
  };
  const qOrNull = () => (v._partial ? null : upNext(queue));
  const toAudio = (auto = false) => {
    let t = resumeAt;
    try { if (ytp && ytp.getCurrentTime) { t = ytp.getCurrentTime() || t; vFlush(); ytp.pauseVideo(); } } catch (e) {}
    const pr = P.play(vinfo, t, qOrNull(), auto);
    showCover();
    return pr;
  };
  const toVideo = () => {
    if (proxy) { startHybrid(P.a.currentTime || 0); return; }  // the proxied video has no sound of its own
    const t = P.a.currentTime || 0; P.stop(); showCover();
    if (ytp && ytp.seekTo) { ytp.seekTo(t, true); ytp.playVideo(); }
  };
  const ytSeek = (t) => { ourSeek = Date.now(); if (ytp && ytp.seekTo) ytp.seekTo(t, true); };
  /* While the watch page shows the picture, the sound player's history counts as "video" (seen on screen); only
     sound without the picture (mini player, background) is "audio". Flush before switching so seconds land right. */
  const setHybrid = (on) => {
    const want = on ? v.vid : null;
    if (P.withVideo !== want) { if (P.cur) P.flush(); P.withVideo = want; }
    hybrid = on;
  };
  const startHybrid = (t0) => {
    if (!alive() || np) return;
    setHybrid(true); const tp = $("#tapPlay"); if (tp) tp.remove();
    const at = typeof t0 === "number" ? t0 : pendingStart;
    if (sameAudio() && typeof t0 === "number" && Math.abs(P.a.currentTime - t0) > 1) P.seek(t0);
    const pr = sameAudio() ? (P.a.paused ? P.resume() : null) : P.play(vinfo, at, qOrNull());
    if (pr) pr.catch(() => {});
    if (ytp && ytp.mute) { ytp.mute(); ytSeek(at || P.a.currentTime || 0); ytp.playVideo(); }
    tightUntil = Date.now() + 8000; showCover(); sync();
  };
  // back on the watch page while its sound plays (proxy: also when paused; the picture shows the spot and the controls drive the sound)
  if (hybridOk && !np && sameAudio() && (proxy || !P.a.paused || csLive())) setHybrid(true);
  const sync = () => {
    clearTimeout(syncT); if (!alive()) return; syncT = setTimeout(sync, 700);
    if (P.vSound) return;  // iPhone native full screen: the picture is the sound, its own controls rule
    if (!hybrid || !ytp || !ytp.getPlayerState || (document.visibilityState !== "visible" && !pipOn()) || (ctl && ctl.scrubbing())) return;
    if (!P.cur) { setHybrid(false); ytp.pauseVideo(); showCover(); return; }               // mini player was closed
    if (!sameAudio()) { go(`/v/${P.cur.vid}`); return; }                                  // audio moved on to the next video
    if (!ytp.isMuted()) ytp.mute();
    // (native: the element's own paused flag, which turns before its "pause" event; a quick pause-play must not leave it paused)
    const s0 = ytp.getPlayerState(), s2 = native() && s0 === 1 && ytp.v.paused ? 2 : s0, at = P.a.currentTime, yt = ytp.getCurrentTime();
    if (P.a.paused) { if (s2 === 1) ytp.pauseVideo(); return; }
    // (iframe only: the user may be pausing in YouTube's own UI; in proxy mode a paused picture is always our own pause)
    if (!native() && s2 === 2 && Date.now() - ytPauseAt < 1500) return;
    /* the native picture can hang in a seek (a seek into the last second, then a replay): seek again, then reload it */
    if (native() && ytp.v.seeking && Math.abs(yt - at) > 2) {
      if (!stuckSince) stuckSince = Date.now();
      else if (Date.now() - stuckSince > 2000) {
        stuckSince = Date.now(); stuckTries++;
        try { if (stuckTries === 2 || stuckTries % 5 === 0) ytp.v.load(); } catch (e) {}
        ytSeek(at); ytp.playVideo(); return;
      }
    } else { stuckSince = 0; if (s2 === 1) stuckTries = 0; }
    if (s2 !== 1 && s2 !== 3) { ytSeek(at); ytp.playVideo(); return; }
    if (s2 === 1) {
      const d = yt - at;
      if (!native() && Math.abs(d) > 2.5 && Date.now() - ourSeek > 4000 && Date.now() - wakeAt > 4000 && Date.now() - (P._seekAt || 0) > 4000) { P.seek(yt); ourSeek = Date.now(); return; }
      // a picture ahead goes back to the sound; one behind gets a little lead for the seek itself
      if (Math.abs(d) > (Date.now() < tightUntil ? 0.3 : 0.6) && Date.now() - ourSeek > 1500) ytSeek(d > 0 ? at : at + 0.2);
      if (ytp.getPlaybackRate() !== P.a.playbackRate) ytp.setPlaybackRate(P.a.playbackRate);
    }
  };
  const onWake = () => { if (document.visibilityState === "visible" && hybrid) { wakeAt = Date.now(); ourSeek = 0; sync(); } };
  document.addEventListener("visibilitychange", onWake);
  if ($("#tapPlay")) $("#tapPlay").onclick = () => startHybrid();
  $("#toVideo").onclick = toVideo;
  document.addEventListener("audiochange", showCover);
  showCover();
  // click start: the poster with a spinner until the picture shows its first frame; a rejected start gets the play button
  const dropPoster = () => { const p0 = $("#player .cx-poster"); if (p0) p0.remove(); };
  const onStartFail = () => {
    if (!alive() || np) return;
    dropPoster(); setHybrid(false);
    if (!$("#tapPlay")) { $("#player").insertAdjacentHTML("beforeend", tapHTML(vid, resumeAt && v.duration ? resumeAt / v.duration : 0)); $("#tapPlay").onclick = () => startHybrid(); }
    P.miniVis();
  };
  document.addEventListener("ht:startfail", onStartFail);
  if (cs && cs.rejected) onStartFail();
  // the sound (re)starts after loading or a stall: match the picture closely for a few seconds
  P.a.addEventListener("playing", () => { if (hybrid && sameAudio()) tightUntil = Date.now() + 8000; }, { signal: lifeAc.signal });
  const onVis = () => {
    if (document.visibilityState !== "hidden" || !ytp || !ytp.getPlayerState) return;
    if (ctl) { ctl.endHold(); ctl.nfsOff("hidden"); }  // locked in native full screen: the sound goes back to <audio> first
    // (muted native full screen, mirrored: the OS pauses the picture as the screen locks; that pause is not the user's)
    if (hybrid && fsPauseAt && Date.now() - fsPauseAt < 1500 && P.a.paused && !P.a.ended && sameAudio()) { fsPauseAt = 0; P.resume().catch(() => {}); }
    /* Hidden page (lock, app or tab switch): stop the muted picture so the sound is the page's only playing media. */
    if (hybrid) { if (!pipOn()) { sysPauseAt = Date.now(); try { ytp.pauseVideo(); } catch (e) {} } return; }
    if (!ls.get("autoBg", true) || !isPhone()) return;
    if (ytp.getPlayerState() === 1 && !sameAudio()) { const pr = toAudio(true); if (pr) pr.catch(() => {}); }
  };
  document.addEventListener("visibilitychange", onVis);
  // Previous walks back through the videos played before this one (P.back), each from where it was left
  const prevItem = () => { const b = P.back || []; for (let i = b.length - 1; i >= 0; i--) if (b[i].vid !== v.vid) return b[i]; return null; };
  const goPrev = () => {
    const p = prevItem(); if (!p) return;
    P.back = P.back.slice(0, P.back.lastIndexOf(p));
    P._goingBack = true;
    try { handoff(p, localPos.get(p.vid) || 0); } finally { P._goingBack = false; }
  };
  const ctlNext = (auto) => {
    if (hybrid && sameAudio() && P.queue.length) { handoff(P.queue[0], 0, { auto, viaNext: true }); return; }
    const n = upNext(queue)[0]; if (n) handoff(n, 0, { auto });
  };
  if (!np) (proxy ? Promise.resolve({ Player: NativePlayer }) : loadYT()).then((YT) => {
    if (!alive() || !$("#ytp")) return;
    ytp = new YT.Player("ytp", {
      host: "https://www.youtube-nocookie.com", videoId: v.vid,
      playerVars: { start: resumeAt || 0, rel: 0, playsinline: 1, modestbranding: 1, autoplay: sameAudio() || hybridOk ? 0 : 1 },
      events: {
        onReady: () => { if (alive() && hybrid) { ytp.mute(); ytSeek(P.a.currentTime || resumeAt || 0); ytp.playVideo(); tightUntil = Date.now() + 8000; sync(); } },
        onStateChange: (e) => {
          if (!alive()) return;
          if (hybrid) {
            if (P.vSound) return;  // iPhone native full screen: the picture is the sound itself (mountControls)
            /* The user paused the picture from outside our controls (PiP window, iOS fullscreen): pause the sound too.
               Never for a pause the OS makes when the screen locks, nor the one a double-click fullscreen causes. */
            if (e.data === 2) {
              const at = ytPauseAt = Date.now();
              if (Date.now() - sysPauseAt < 1000 || P.a.paused) return;
              // (not the pause at the picture's own end: the sound runs out by itself and the end screen follows)
              if (native()) { if ((pipOn() || ytp.v.webkitDisplayingFullscreen) && !ytp.v.ended) { if (!pipOn()) fsPauseAt = at; P.pause(); } return; }
              setTimeout(() => {
                if (alive() && hybrid && document.visibilityState === "visible" && P.hiddenAt < at && Date.now() - wakeAt > 2000 && ytp.getPlayerState() === 2 && !P.a.paused && Date.now() - ourSeek > 1500) P.pause();
              }, 700);
            }
            if (e.data === 1 && P.a.paused && !native() && (document.visibilityState === "visible" || pipOn())) P.resume().catch(() => {});
            if (e.data === 1 && P.a.paused && native() && (pipOn() || ytp.v.webkitDisplayingFullscreen)) P.resume().catch(() => {});
            return;
          }
          if (proxy && e.data === 1) { startHybrid(P.a.currentTime && sameAudio() ? P.a.currentTime : pendingStart); return; }
          if (e.data === 1) { vLast = ytp.getCurrentTime(); if (sameAudio() && !P.a.paused) P.a.pause(); clearInterval(vTimer); vTimer = setInterval(() => { vAccount(); if (Date.now() - vLastSent > 15000) vFlush(); }, 1000); }
          else { clearInterval(vTimer); if (e.data === 2 || e.data === 0) vFlush(); }
          if (e.data === 0 && ls.get("autonext", true) && queue[0]) go(`/v/${queue[0].vid}`);
        },
      },
    });
    if (native()) {
      const vd = ytp.v;
      vd.poster = thumbUrl(v.vid);
      const firstFrame = () => { if (vd.currentTime > 0) dropPoster(); };
      vd.addEventListener("playing", firstFrame); vd.addEventListener("timeupdate", firstFrame);
      vd.addEventListener("error", dropPoster);  // no picture: the sound plays on, no endless spinner
      /* A seek in the picture's own UI (PiP window, iOS fullscreen) moves the sound; never an engine's own jump. */
      vd.addEventListener("seeking", () => {
        if (!hybrid || P.vSound || Date.now() - ourSeek < 800 || Date.now() - ytp.initSeekAt < 800 || (ctl && ctl.scrubbing())) return;
        if (!pipOn() && !vd.webkitDisplayingFullscreen) return;
        P.seek(vd.currentTime); ourSeek = Date.now();
      });
      // native full screen play (muted picture): the sound starts at once, not at "playing" (it may wait for data first);
      // our own play() calls never come while <audio> is paused (sync), so a "play" here is the user's
      vd.addEventListener("play", () => { if (hybrid && !P.vSound && vd.webkitDisplayingFullscreen && P.a.paused && !P.a.ended) P.resume().catch(() => {}); });
      vd.addEventListener("ratechange", () => {  // the native full screen speed menu (muted picture): the sound follows
        const r = vd.playbackRate;
        if (!hybrid || P.vSound || !vd.webkitDisplayingFullscreen || !(r > 0) || r === P.a.playbackRate || !RATES.includes(r)) return;
        ls.set("rate", r); P.a.playbackRate = r; P.ui();
      });
      if (!alive()) return;
      ctl = mountControls({ pl: $("#player"), vd, v: () => v, queue: () => queue, resumeAt: pendingStart, setPending: (t) => { if (!earlyTap) pendingStart = t; },
        hybrid: () => hybrid, same: sameAudio, start: startHybrid,
        ytSeek: (t) => ytSeek(t), sync: () => sync(), theatre: () => theatre(), isTheatre: () => $(".watch").classList.contains("theatre"),
        next: ctlNext, prev: goPrev, prevItem });
      window.__cx = ctl;
      if (csLive() && cs.start > 0) resumedNote(cs.start);
    }
  });
  const resumedNote = (t) => {
    const n = document.createElement("div"); n.className = "cx-resumed resume";
    n.innerHTML = `Resumed at ${fmtDur(t)} · <button class="ts" data-t="0:00">Start over</button>`;
    $("#player").appendChild(n); setTimeout(() => n.remove(), 5000);
  };

  /* theatre mode (wide windows only): a CSS-only layout switch, the player node never moves. */
  const theatre = (on) => {
    if (!wide.matches) return;
    on = on == null ? !$(".watch").classList.contains("theatre") : on;
    $(".watch").classList.toggle("theatre", on); document.body.classList.toggle("theatre-on", on); ls.set("theatre", on);
    if ($("#theatreBtn")) $("#theatreBtn").setAttribute("aria-pressed", on);
    if (ctl) ctl.theatre();
    stick();
  };
  const onWide = () => {  // widened past 1000 px: the saved theatre choice comes back (a narrow render never set it)
    if (wide.matches) theatre(!!ls.get("theatre", false));
    else document.body.classList.remove("theatre-on");
    stick();
  };
  wide.addEventListener("change", onWide);
  if ($("#theatreBtn")) {
    $("#theatreBtn").setAttribute("aria-pressed", $(".watch").classList.contains("theatre"));
    $("#theatreBtn").onclick = (e) => { e.stopPropagation(); theatre(); };
  }
  const onKey = (e) => {  // YouTube iframe mode only; the proxy player's own keys live in mountControls
    if (ctl || e.key !== "t" || e.ctrlKey || e.metaKey || e.altKey || isPhone()) return;
    const t = e.target; if (t.closest && t.closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault(); theatre();
  };
  document.addEventListener("keydown", onKey);

  /* --- sticky columns: the shorter column scrolls until its end is in view, then stays (no empty column) --- */
  const stick = () => {
    const w = $(".watch"); if (!w) return;
    const th = w.classList.contains("theatre");
    const cols = [th ? $(".wbody") : $(".wmain"), $(".wside")], other = th ? $(".wmain") : $(".wbody");
    if (other) other.style.removeProperty("--st");
    const top0 = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--top")) || 64) + 24;
    for (const el of cols) {
      if (!el) continue;
      if (!wide.matches) { el.style.removeProperty("--st"); continue; }
      const h = el.offsetHeight;
      el.style.setProperty("--st", `${h + top0 + 24 <= innerHeight ? top0 : innerHeight - h - 24}px`);
    }
  };
  const ro = new ResizeObserver(() => stick());
  ro.observe($(".wmain")); ro.observe($(".wside")); ro.observe($(".wbody"));
  window.addEventListener("resize", stick);

  /* --- seek links (.ts): description, key moments, chapters, the resume note; also inside sheets --- */
  const seekHandler = (e) => {
    const b = e.target.closest(".ts"); if (!b || !(main.contains(b) || b.closest(".bsheet"))) return;
    e.preventDefault();
    const t = tsToSec(b.dataset.t);
    if (b.closest(".bsheet")) closeSheet(false, true);
    if (np) return;
    if (sameAudio()) { P.seek(t); if (hybrid && ytp && ytp.seekTo) ytSeek(t); if (P.a.paused) P.resume().catch(() => {}); }
    else if (proxy) startHybrid(t);
    else if (ytp && ytp.seekTo) { ytp.seekTo(t, true); ytp.playVideo(); }
    if (isPhoneW() || $("#player").getBoundingClientRect().bottom < 0) $("#player").scrollIntoView({ behavior: "smooth", block: "start" });
  };
  document.addEventListener("click", seekHandler);

  let cleaned = false;
  cleanup = () => {
    cleaned = true;
    if (ctl) ctl.destroy(); if (window.__cx === ctl) window.__cx = null; document.removeEventListener("keydown", onKey);
    lifeAc.abort();
    vFlush(); clearInterval(vTimer); clearTimeout(syncT); setHybrid(false);
    document.removeEventListener("visibilitychange", onWake);
    document.removeEventListener("visibilitychange", onVis); document.removeEventListener("audiochange", showCover);
    document.removeEventListener("ht:startfail", onStartFail);
    document.removeEventListener("click", seekHandler);
    wide.removeEventListener("change", onWide); window.removeEventListener("resize", stick); ro.disconnect();
    document.body.classList.remove("theatre-on", "audio-cover");
    closeWmenu();
    try { if (ytp && ytp.destroy) ytp.destroy(); } catch (e) {}
  };
  window.__ytp = () => ytp;  // for tests
  window.__hybrid = () => hybrid;

  /* --- the details below the player and the Up next column --- */
  const fill = (d) => {
    if (!alive() || cleaned) return;
    v = d; vinfo = { vid: v.vid, title: v.title, channel: v.channel, duration: v.duration };
    queue = v.related.map((r) => ({ vid: r.vid, title: r.title, channel: r.channel, duration: r.duration }));
    document.title = `${v.title} - ${TITLE}`;
    if (sameAudio()) { P.cur = Object.assign({}, P.cur, vinfo); P.queue = upNext(queue); P.meta(); P.ui(); }
    renderBody(); renderSide(); stick();
  };
  const renderSide = () => {
    // the same order Next / autoplay use (upNext skips what this session already played): the top card plays next
    const seen = new Set((P.hist || []).map((h) => h.vid)), rels = [...upNext(v.related), ...v.related.filter((r) => seen.has(r.vid))];
    const sw = !ctl && !np && !proxy ? `<label class="sw"><input type="checkbox" id="autonext" role="switch" ${ls.get("autonext", true) ? "checked" : ""}><i></i>Autoplay</label>` : "";
    $(".wside").innerHTML = `<div class="upnext-hd"><span>Up next</span>${sw}</div>
      <div id="rels">${rels.length ? rels.map((r) => `<a class="rel${seen.has(r.vid) ? " watched" : ""}" href="/v/${r.vid}" data-link ${vattrs(r)}><span class="thumb">${thumb(r.vid)}${seen.has(r.vid) ? `<span class="wtag">Watched</span>` : ""}${r.duration ? `<span class="dur">${fmtDur(r.duration)}</span>` : ""}${posOf(r) ? `<span class="prog"><i style="width:${(100 * posOf(r)) / (r.duration || r.dur)}%"></i></span>` : ""}</span><span class="rt"><span class="t">${esc(r.title)}</span><span class="m">${esc(r.channel || "")}</span><span class="m">${esc(metaLine(r))}</span><span class="m pm">${esc([r.channel, metaLine(r)].filter(Boolean).join(" · "))}</span></span></a>`).join("")
        : `<p class="small muted">No related videos yet. <a href="/" data-link>Back to the feed</a></p>`}</div>`;
  };
  const renderBody = () => {
    const c = v.card || {}, ev = v.eval, ht = v.ht && v.ht.hn, s2 = v.state || {}, ci = v.channel_info || {};
    const tags = [...new Set([...(c.tags || []), ...((v.description || "").match(/(^|\s)#([\p{L}\p{N}_]{2,40})/gu) || []).map((x) => x.trim().slice(1))])];
    const views = v.views ? fmtViews(v.views) : "";
    const dm = [views, v.upload_date ? dateAgo(v.upload_date) : ""].filter(Boolean).join(" · ");
    const dmX = [views, v.upload_date ? fmtDate(v.upload_date) : ""].filter(Boolean).join(" · ");
    const body = [c.summary ? `<p class="dsum">${esc(c.summary)}</p>` : "", v.description ? `<div class="dtxt">${richText(v.description)}</div>` : ""].join("");
    const chapters = (v.chapters || []).filter((x) => x && x.title);
    // the description already lists the chapters as timestamps (most do): no second copy
    const dts = new Set(((v.description || "").match(/(?:\d{1,2}:)?\d{1,2}:\d{2}/g) || []).map((x) => x.split(":").reduce((a, n) => a * 60 + Number(n), 0)));
    const chapInText = chapters.length > 1 && chapters.filter((x) => dts.has(Math.floor(x.start))).length >= 0.8 * chapters.length;
    const extra = [
      c.why ? `<p><b>${v.source === "ht" ? "Why HN loves it:" : "Why watch:"}</b> ${esc(c.why)}</p>` : "",
      chapters.length && !chapInText ? `<div class="dsec"><h4>Chapters</h4><div class="chaps">${chapters.map((x) => `<button class="ts chap" data-t="${fmtTs(x.start)}"><span>${fmtTs(x.start)}</span><b>${esc(x.title)}</b></button>`).join("")}</div></div>` : "",
      ev && (ev.highlights || []).length ? `<div class="dsec"><h4>Key moments</h4><ul class="hl">${ev.highlights.map((h) => `<li><button class="ts" data-t="${fmtTs(h.t)}">${fmtTs(h.t)}</button> ${esc(h.note)}</li>`).join("")}</ul></div>` : "",
      ev ? `<div class="dsec rev"><h4>Agent review</h4><div class="evalhead"><span class="score">${(v.quality ?? 0).toFixed(1)}<small>/10</small></span><b>${esc(ev.verdict || "")}</b></div>
        <p>${esc(ev.reasoning || "")}</p>${ev.audience ? `<p class="small muted"><b>For:</b> ${esc(ev.audience)}</p>` : ""}${ev.hn_signal ? `<p class="small muted"><b>HN signal:</b> ${esc(ev.hn_signal)}</p>` : ""}
        <p class="small muted">${ev.agent ? `Claude Code agent <code>${esc(ev.agent)}</code>` : esc(ev.model || "")} · ${plural((ev.tools || []).length, "tool call")}${ev.seconds ? ` · ${ev.seconds}s` : ""}</p></div>` : "",
      ht && ht.recommenders > 0 ? `<p class="dsec">Recommended by ${plural(ht.recommenders, "person").replace("persons", "people")} on HN across ${plural(ht.rec_months, "month")} (${ht.first_year}-${ht.last_year})</p>` : "",
      c.content_type || c.level || (c.categories || []).length || tags.length ? `<div class="dsec"><h4>Topics</h4><p class="muted">${esc([c.content_type, c.level, ...(c.categories || []).map((x) => x.name)].filter(Boolean).join(" · "))}</p>${tags.length ? `<p>${tags.map(tagLink).join(" ")}</p>` : ""}</div>` : "",
    ].filter(Boolean).join("");
    const empty = !body && !extra;
    const hashLine = tags.slice(0, 3).map(tagLink).join(" ");
    const descInner = (x) => `<div class="dm">${esc(x ? dmX : dm)}${hashLine ? ` <span class="dtags">${hashLine}</span>` : ""}</div>${body ? `<div class="dbody">${body}</div>` : ""}${extra ? `<div class="dx">${extra}</div>` : ""}`;
    const mentions = v.mentions || [];
    const stanceChip = { strong_rec: "Strongly recommends", critical: "Critical" };
    const cmHTML = (m) => `<div class="cm" data-at="${esc(m.month || "")}"><span class="cav">${initials(m.author)}</span><div><div class="cmh"><b>${esc(m.author)}</b> · ${esc(m.month || "")}${stanceChip[m.stance] ? ` <span class="chip-s ${m.stance}">${stanceChip[m.stance]}</span>` : ""}</div>
      <div class="cmt">${esc(m.text).replace(/\[VIDEO\]/g, "<i>[this video]</i>").replace(/\[LINK\]/g, "<i>[link]</i>")}</div><button type="button" class="cmore" hidden>Read more</button>
      <div class="cml"><a href="https://news.ycombinator.com/item?id=${m.hn_comment_id}" target="_blank" rel="noopener">Open on HN ↗</a>${m.story_title ? `<span>in “${esc(m.story_title)}”</span>` : ""}</div></div></div>`;
    const order = { strong_rec: 0, rec: 1, reference: 2, critical: 3, joke: 4 };
    const top = [...mentions].sort((a, b) => (order[a.stance] ?? 5) - (order[b.stance] ?? 5));
    const subOn = !!ci.subscribed;
    $(".wbody").innerHTML = `<h1 class="wtitle">${esc(v.title || "")}</h1>
      <button type="button" class="dline"><span>${esc([v.views ? fmtViews(v.views) : "", shortAgo(v.upload_date)].filter(Boolean).join(" · "))}</span>${tags.slice(0, 2).map((t) => `<span class="dl-t">#${esc(t)}</span>`).join("")}<b>…more</b></button>
      <div class="wrow">
        <div class="wch">${avatarHTML(v)}<div class="nm">${v.channel ? `<a class="cn" href="${chanHref(v)}" data-link>${esc(v.channel)}</a>` : ""}${ci.followers != null ? `<span class="subs">${fmtSubs(ci.followers)}</span>` : ""}</div>
          ${v.channel_id ? `<button type="button" id="subBtn" class="subbtn${subOn ? " on" : ""}">${subOn ? "Subscribed" : "Subscribe"}</button>` : ""}</div>
        <div class="actions">
          <div class="seg2"><button type="button" class="pill${s2.rating > 0 ? " on" : ""}" data-r="1" aria-label="Like">${I.up}<span>Like</span></button><i></i><button type="button" class="pill ic${s2.rating < 0 ? " on" : ""}" data-r="-1" aria-label="Not for me" title="Show less like this">${I.down}</button></div>
          <button type="button" class="pill a-share" data-share aria-label="Share">${I.share}<span>Share</span></button>
          <button type="button" class="pill a-save${s2.later ? " on" : ""}" data-later aria-label="Save">${I.later}<span>Save</span></button>
          <a class="pill a-yt" href="https://www.youtube.com/watch?v=${v.vid}" target="_blank" rel="noopener" aria-label="Open on YouTube">${I.yt}<span>YouTube</span></a>
          <button type="button" class="pill ic a-more" data-more aria-label="More actions" aria-haspopup="menu">${I.dots}</button>
        </div>
      </div>
      ${failMsg ? `<div class="dfail">Couldn't load the details. <button type="button" class="pill small" id="dRetry">Try again</button></div>` : ""}
      <section class="desc${empty ? " empty" : ""}" tabindex="0">${descInner(false)}${!empty ? `<button type="button" class="dmore">…more</button><button type="button" class="dless">Show less</button>` : ""}</section>
      <section class="wchat collapsed"><button type="button" class="wchat-t"><b>Ask about this video</b><span>${esc(lastAssistant(v.chat) || "Summaries, claims, what to watch next")}</span><svg viewBox="0 0 24 24"><path d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z"/></svg></button><button type="button" class="ib wchat-x" aria-label="Close the chat">${I.close}</button></section>
      ${mentions.length ? `<section class="wcm">
        <button type="button" class="wcm-t"><span class="wcm-h"><b>Comments</b> ${mentions.length}</span><span class="wcm-f"><span class="cav sm">${initials(top[0].author)}</span><span class="wcm-x">${esc(top[0].text).replace(/\[VIDEO\]/g, "[this video]").replace(/\[LINK\]/g, "[link]")}</span></span></button>
        <div class="wcm-full"><div class="wcm-hd"><h2>${plural(mentions.length, "comment")} from Hacker News</h2><div class="sortp"><button type="button" class="pill small on" data-sort="top">Top</button><button type="button" class="pill small" data-sort="new">Newest</button></div></div>
          ${v.ht && v.ht.quote ? `<blockquote class="cq">“${esc(v.ht.quote.text)}”${v.ht.quote.author ? `<small>— ${esc(v.ht.quote.author)}</small>` : ""}</blockquote>` : ""}
          <div class="cms">${top.map(cmHTML).join("")}</div></div>
      </section>` : ""}
      <div class="wkeep" hidden>${proxy ? `<input type="checkbox" id="autoBg" ${autoBg ? "checked" : ""}>` : ""}</div>`;
    bindBody(top, cmHTML, descInner, empty, tags);
  };
  const lastAssistant = (msgs) => { const m = (msgs || []).filter((x) => x.role === "assistant").pop(); return m ? m.content.replace(/[#*_`>]/g, "").slice(0, 140) : ""; };

  /* --- the "…" menu: Open on YouTube, Copy link at current time, stand-ins for the actions the row hides --- */
  let wmenu = null;
  let wmTrig = null;
  function closeWmenu(refocus) {
    if (!wmenu) return;
    wmenu.remove(); wmenu = null; document.removeEventListener("pointerdown", wmOut, true); document.removeEventListener("keydown", wmKey, true);
    if (wmTrig) wmTrig.setAttribute("aria-expanded", "false");
    if (refocus && wmTrig && document.body.contains(wmTrig)) wmTrig.focus();
  }
  const wmItems = () => (wmenu ? [...wmenu.querySelectorAll("[role=menuitem], input")] : []);
  const wmKey = (e) => {  // Escape closes (focus back on "…"), arrows / Home / End walk the items, Tab leaves
    if (!wmenu) return;
    const it = wmItems(), i = it.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeWmenu(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); const n = it.length; if (n) it[(i < 0 ? (e.key === "ArrowDown" ? 0 : n - 1) : i + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); if (it.length) it[e.key === "Home" ? 0 : it.length - 1].focus(); }
    else if (e.key === "Tab") closeWmenu(false);
  };
  const wmOut = (e) => { if (wmenu && !wmenu.contains(e.target) && !e.target.closest("[data-more]")) closeWmenu(); };
  const openWmenu = (b) => {
    if (wmenu) { closeWmenu(); return; }
    const rows = [];
    for (const x of $$(".actions > [data-share], .actions > [data-later]")) {
      if (getComputedStyle(x).display !== "none") continue;
      const lab = x.hasAttribute("data-share") ? "Share" : x.classList.contains("on") ? "Saved" : "Save";
      rows.push(`<button type="button" role="menuitem" data-standin="${x.hasAttribute("data-share") ? "share" : "later"}" class="${x.classList.contains("on") ? "on" : ""}">${x.hasAttribute("data-share") ? I.share : I.later}${lab}</button>`);
    }
    rows.push(`<a role="menuitem" href="https://www.youtube.com/watch?v=${v.vid}" target="_blank" rel="noopener">${I.yt}Open on YouTube</a>`);
    rows.push(`<button type="button" role="menuitem" data-copyt>${I.link}Copy link at current time</button>`);
    if (!proxy && isPhone()) rows.push(`<button type="button" role="menuitem" id="bgBtn">${I.listen}Listen in background</button><label class="wm-sw"><span>Keep playing with the screen off</span><input type="checkbox" id="autoBg" role="switch" ${ls.get("autoBg", true) ? "checked" : ""}></label>`);
    wmenu = document.createElement("div"); wmenu.className = "wmenu"; wmenu.setAttribute("role", "menu");
    wmenu.innerHTML = rows.join("");
    document.body.appendChild(wmenu);
    const r = b.getBoundingClientRect(), w = wmenu.offsetWidth, h = wmenu.offsetHeight;
    wmenu.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, r.right - w)) + scrollX}px`;
    wmenu.style.top = `${(r.bottom + 4 + h > innerHeight ? r.top - h - 4 : r.bottom + 4) + scrollY}px`;
    document.addEventListener("pointerdown", wmOut, true); document.addEventListener("keydown", wmKey, true);
    wmTrig = b; b.setAttribute("aria-expanded", "true");
    const first = wmItems()[0]; if (first) first.focus({ preventScroll: true });
    wmenu.addEventListener("click", (e) => {
      const x = e.target.closest("[data-standin],[data-copyt],#bgBtn,a"); if (!x) return;
      if (x.dataset.standin) { const o = $(x.dataset.standin === "share" ? ".actions > [data-share]" : ".actions > [data-later]"); closeWmenu(); if (o) o.click(); return; }
      if (x.hasAttribute("data-copyt")) { const t = Math.floor(sameAudio() ? P.a.currentTime : pendingStart); copyLink(`${location.origin}/v/${v.vid}${t > 0 ? `?t=${t}` : ""}`); closeWmenu(); return; }
      if (x.id === "bgBtn") { closeWmenu(); if (hybrid || sameAudio()) { toast("Already playing in the background"); return; } toAudio(false); toast("Playing in the background. You can turn the screen off"); return; }
      closeWmenu();
    });
    const ab = $("#autoBg", wmenu); if (ab) ab.onchange = (e) => ls.set("autoBg", e.target.checked);
  };
  const copyLink = (u) => {
    const done = () => toast("Link copied");
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(u).then(done, () => { prompt("Copy this link", u); });
    else prompt("Copy this link", u);
  };

  const bindBody = (top, cmHTML, descInner, empty, tags) => {
    const wb = $(".wbody");
    // like / not for me
    $$(".actions [data-r]").forEach((b) => b.addEventListener("click", async () => {
      const r = Number(b.dataset.r), on = !b.classList.contains("on");
      try { await api(`/api/video/${v.vid}/state`, { method: "POST", body: { rating: on ? r : 0 } }); } catch (e) { toast(e.message); return; }
      $$(".actions [data-r]").forEach((x) => x.classList.remove("on")); if (on) b.classList.add("on");
      toast(on ? (r > 0 ? "Liked. You'll see more like this" : "OK. You'll see less like this") : "Undone");
    }));
    $(".actions [data-later]").addEventListener("click", async (e) => {
      const b = e.currentTarget, on = !b.classList.contains("on");
      try { await api(`/api/video/${v.vid}/state`, { method: "POST", body: { later: on } }); } catch (er) { toast(er.message); return; }
      b.classList.toggle("on", on); b.querySelector("span").textContent = on ? "Saved" : "Save";
      toast(on ? "Saved to Watch later" : "Removed from Watch later");
    });
    if ($(".actions [data-later].on span")) $(".actions [data-later].on span").textContent = "Saved";
    $(".actions [data-share]").addEventListener("click", () => {
      const u = `${location.origin}/v/${v.vid}`;
      if (navigator.share && matchMedia("(pointer: coarse)").matches) navigator.share({ url: u, title: v.title }).catch(() => {});
      else copyLink(u);
    });
    $(".actions [data-more]").addEventListener("click", (e) => openWmenu(e.currentTarget));
    // subscribe: optimistic, disabled while the request runs (it can take a while), reverted on error
    const sb = $("#subBtn");
    if (sb) sb.addEventListener("click", async () => {
      const was = sb.textContent === "Subscribed", want = !was;
      sb.textContent = want ? "Subscribed" : "Subscribe"; sb.classList.toggle("on", want); sb.disabled = true; sb.setAttribute("aria-busy", "true");
      try {
        if (want) await api(`/api/channel/${encodeURIComponent(v.channel_id)}/subscribe`, { method: "POST" });
        else await api(`/api/subs/${encodeURIComponent(v.channel_id)}`, { method: "DELETE" });
        toast(want ? `Subscribed to ${v.channel}` : `Unsubscribed from ${v.channel}`);
      } catch (e) {
        sb.textContent = was ? "Subscribed" : "Subscribe"; sb.classList.toggle("on", was);
        toast(e && e.message && !/^HTTP|fetch/i.test(e.message) ? e.message : "Couldn't subscribe");
      } finally { sb.disabled = false; sb.removeAttribute("aria-busy"); }
    });
    // description: inline expand on mouse windows, a sheet on touch / phones
    const desc = $(".desc", wb);
    const descSheet = () => {
      const n = document.createElement("div"); n.className = "dsheet";
      const ht = v.ht && v.ht.hn, y = v.upload_date;
      n.innerHTML = `<h2>${esc(v.title || "")}</h2><div class="dstats">${v.views ? `<div><b>${esc(fmtViews(v.views).replace(/ views?$/, ""))}</b><span>views</span></div>` : ""}${y ? `<div><b>${y.slice(0, 4)}</b><span>${esc(fmtDate(y).replace(/, \d{4}$/, ""))}</span></div>` : ""}${ht && ht.recommenders > 0 ? `<div><b>${ht.recommenders}</b><span>HN recs</span></div>` : ""}</div><div class="desc open">${descInner(true)}</div>`;
      const dm = $(".desc .dm", n);
      if (dm && $(".dstats > div", n)) { const tg = $(".dtags", dm); if (tg) dm.replaceChildren(tg); else dm.remove(); }
      sheet("Description", n);
    };
    const openDesc = () => { if (sheetMode()) { descSheet(); return; } desc.classList.add("open"); renderDm(true); fixMore(); stick(); };
    const fixMore = () => { const db = $(".dbody", desc), dm = $(".dmore", desc); if (!dm) return; dm.hidden = desc.classList.contains("open") || !(db && db.scrollHeight > db.clientHeight + 1) && !$(".dx", desc); };
    desc.addEventListener("click", (e) => {
      if (e.target.closest("a, .ts, .dless")) { if (e.target.closest(".dless")) { e.stopPropagation(); desc.classList.remove("open"); renderDm(false); fixMore(); stick(); desc.scrollIntoView({ block: "nearest" }); } return; }
      if (!desc.classList.contains("open") && !empty) { openDesc(); if (e.detail) desc.blur(); }
    });
    const renderDm = (x) => { desc.querySelector(".dm").innerHTML = `${esc([v.views ? fmtViews(v.views) : "", v.upload_date ? (x ? fmtDate(v.upload_date) : dateAgo(v.upload_date)) : ""].filter(Boolean).join(" · "))}${tags.length ? ` <span class="dtags">${tags.slice(0, 3).map(tagLink).join(" ")}</span>` : ""}`; };
    desc.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === desc && !desc.classList.contains("open") && !empty) { e.preventDefault(); openDesc(); } });
    requestAnimationFrame(fixMore);
    $(".dline", wb).addEventListener("click", descSheet);
    // chat: created once, never moved; a collapsed teaser on narrow windows
    const wc = $(".wchat", wb);
    const cb = chatBox({
      kind: "video", vid: v.vid, title: "Ask about this video", messages: v.chat, signal: lifeAc.signal,
      intro: "Ask for a summary, check a claim, or say “more like this” to tune your feed. I read the transcript and the HN comments.",
      suggestions: ["Summarize this in 5 bullets", "Strongest and weakest argument?", "Is it worth watching? Which parts?", "Show me more like this"],
    });
    cb.classList.add("flat"); wc.appendChild(cb); $(".hd", cb).appendChild($(".wchat-x", wc));  // close: an X in the chat's header (phones)
    $(".wchat-t", wc).addEventListener("click", () => { wc.classList.remove("collapsed"); stick(); const ta = $("textarea", cb); if (ta && !sheetMode()) ta.focus(); });
    $(".wchat-x", cb).addEventListener("click", () => { wc.classList.add("collapsed"); stick(); });
    const ta = $("textarea", cb);
    const keepTa = () => {  // phones: the textarea stays between the sticky player and the keyboard
      if (document.activeElement !== ta) return;
      const vv = window.visualViewport, r = ta.getBoundingClientRect(), pb = $("#player").getBoundingClientRect().bottom;
      const bottom = vv ? vv.offsetTop + vv.height : innerHeight;
      if (r.bottom > bottom - 8) window.scrollBy(0, r.bottom - (bottom - 8));
      else if (isPhoneW() && r.top < pb + 8) window.scrollBy(0, r.top - (pb + 8));
    };
    ta.addEventListener("focus", () => setTimeout(keepTa, 300));
    if (window.visualViewport) { const o2 = { signal: lifeAc.signal }; visualViewport.addEventListener("resize", keepTa, o2); visualViewport.addEventListener("scroll", keepTa, o2); }
    // HN comments: inline list (wide / mouse), teaser + sheet (touch)
    const wcm = $(".wcm", wb);
    if (wcm) {
      const full = $(".wcm-full", wcm), list = $(".cms", wcm);
      const clampCheck = () => { for (const c of $$(".cm", list)) { const t = $(".cmt", c), m = $(".cmore", c); if (!c.classList.contains("open")) m.hidden = !(t.scrollHeight > t.clientHeight + 1); } };
      list.addEventListener("click", (e) => { const m = e.target.closest(".cmore"); if (!m) return; const c = m.closest(".cm"); c.classList.toggle("open"); m.textContent = c.classList.contains("open") ? "Show less" : "Read more"; stick(); });
      $(".sortp", wcm).addEventListener("click", (e) => {
        const b = e.target.closest("[data-sort]"); if (!b) return;
        $$(".sortp .pill", wcm).forEach((x) => x.classList.toggle("on", x === b));
        const items = b.dataset.sort === "new" ? [...top].sort((a, b2) => String(b2.month || "").localeCompare(String(a.month || ""))) : top;
        list.innerHTML = items.map(cmHTML).join(""); clampCheck();
      });
      $(".wcm-t", wcm).addEventListener("click", () => {
        if (!sheetMode()) { wcm.classList.add("open"); clampCheck(); stick(); return; }
        const home = document.createComment("wcm"), h2 = $(".wcm-hd h2", full), h2t = h2.textContent;
        full.replaceWith(home); h2.textContent = "From Hacker News";
        sheet(`Comments ${top.length}`, full, () => { h2.textContent = h2t; home.replaceWith(full); });
        requestAnimationFrame(clampCheck);
      });
      requestAnimationFrame(clampCheck);
    }
    if ($("#dRetry")) $("#dRetry").addEventListener("click", async (e) => {
      e.target.disabled = true;
      try { const d = await api(`/api/video/${encodeURIComponent(vid)}`); failMsg = null; fill(d); } catch (er) { e.target.disabled = false; toast("Still couldn't load the details"); }
    });
  };

  if (failMsg) { renderBody(); renderSide(); if (!alive()) return; if (sameAudio() && !P.queue.length) P.fill(); stick(); }
  else fill(v);
}

/* ---------- history ---------- */
async function pageHistory() {
  document.title = `History - ${TITLE}`;
  main.innerHTML = `<div class="hist"><h1>History</h1><p class="lead">Everything you watched or listened to, with the spot where you stopped. Open one to pick up from there. Watched videos also drop out of your feed.</p><div id="hl"></div></div>`;
  const d = await api("/api/list/history");
  if (!d.items.length) { $("#hl").innerHTML = `<div class="empty">Nothing watched yet.</div>`; return; }
  const dayKey = (ts) => { const dt = new Date(ts * 1000), now = new Date(); const diff = Math.floor((new Date(now.toDateString()) - new Date(dt.toDateString())) / 86400000); return diff === 0 ? "Today" : diff === 1 ? "Yesterday" : dt.toLocaleDateString("en-US", { weekday: diff < 7 ? "long" : undefined, day: "numeric", month: "long", year: dt.getFullYear() === now.getFullYear() ? undefined : "numeric" }); };
  let html = "", last = null;
  for (const it of d.items) {
    const k = dayKey(it.seen_at || 0);
    if (k !== last) { html += `<div class="hday">${esc(k)}</div>`; last = k; }
    const dur = it.dur || it.duration;
    const prog = it.pos && dur ? `<span class="prog"><i style="width:${Math.min(100, (100 * it.pos) / dur)}%"></i></span>` : "";
    html += `<div class="hrow" data-vid="${it.vid}" data-title="${esc(it.title)}" data-channel="${esc(it.channel || "")}" data-dur="${dur || ""}" data-pos="${Math.floor(it.pos || 0)}" data-later="${it.later ? 1 : 0}">
      <a class="thumb" href="/v/${it.vid}" data-link>${thumb(it.vid)}${dur ? `<span class="dur">${fmtDur(dur)}</span>` : ""}${prog}</a>
      <div><a class="t" href="/v/${it.vid}" data-link>${esc(it.title)}</a>
        <div class="m">${esc(it.channel || "")}</div>
        <div class="m">${dur && it.pos >= dur - 20 ? "Finished" : it.pos ? `Stopped at ${fmtDur(it.pos)}${dur ? " / " + fmtDur(dur) : ""}` : "Opened"}${it.watch_s ? ` · watched ${Math.max(1, Math.round(it.watch_s / 60))} min` : ""} · ${ago(it.seen_at)}</div></div>
      <button class="ib" data-menu aria-label="Options">${I.dots}</button></div>`;
  }
  $("#hl").innerHTML = html;
  bindCards($("#hl"));
}

/* ---------- subscriptions ---------- */
const BOOKMARKLET = `(()=>{const s=new Set();const add=h=>{if(!h)return;const m=h.match(/\\/(@[^/?#]+|channel\\/UC[\\w-]{22})/);if(m)s.add('https://www.youtube.com/'+m[1])};document.querySelectorAll('ytd-channel-renderer a, ytd-grid-channel-renderer a').forEach(a=>add(a.getAttribute('href')));if(!s.size)document.querySelectorAll('ytd-guide-entry-renderer a').forEach(a=>add(a.getAttribute('href')));const t=[...s].join('\\n');if(!s.size){alert('No channels found. On youtube.com/feed/channels, scroll all the way down and try again.');return}const w=window.open('${location.origin}/subscriptions#ice='+encodeURIComponent(t),'_blank');if(!w){navigator.clipboard.writeText(t).then(()=>alert(s.size+' channels copied to the clipboard; paste them into HackerTune.'),()=>prompt('Copy:',t))}})()`;

function agentsHTML(p) {
  if (!p.agents || !p.agents.length) return "";
  const kindEn = { deep: "deep review", triage: "screening", fit: "personal fit", curate: "showcase curation" };
  return `<h3 style="margin-top:16px">Review agents (Claude Code, bp)</h3>${p.agents.map((a) => `<div class="agent"><b>${esc(a.name)}</b><span class="st ${a.job ? "working" : a.state === "closed" ? "closed" : "idle"}">${a.job ? "working" : a.state === "closed" ? "closed" : "idle"}</span>
    <span class="d">${a.kinds.map((k) => kindEn[k] || k).join(" + ")} · ${plural(a.done_24h, "job")} in the last 24h${a.job ? ` · now: job #${a.job.id} (${kindEn[a.job.kind] || a.job.kind}${a.job.vid ? `, <a href="/v/${a.job.vid}" data-link>${a.job.vid}</a>` : ""}), started ${ago(a.job.since)}` : ""}${a.last_poll ? ` · last checked the queue ${ago(a.last_poll)}` : ""}</span></div>`).join("")}`;
}

async function pageSubs() {
  document.title = `Subscriptions - ${TITLE}`;
  main.innerHTML = `<div class="page"><h1>Subscriptions</h1><p class="lead">No YouTube login needed: give us your channel list and background Claude Code agents scan new uploads, watch and score them; those above the bar (≥ 6/10) join your feed. The list isn't public; it's tied to this browser (and your sync link).</p>
  <div class="two">
    <section class="panel"><h2>Import</h2>
      <textarea class="big" id="imp" placeholder="One channel per line: https://www.youtube.com/@3blue1brown, @veritasium, a UC… id. Or paste a Takeout subscriptions.csv / OPML file"></textarea>
      <div class="row" style="margin-top:10px"><button class="btn primary" id="impGo">Import</button>
        <label class="btn" for="impFile">Choose file (CSV/OPML)</label><input id="impFile" type="file" accept=".csv,.opml,.xml,.txt" hidden>
        <span class="small muted" id="impMsg"></span></div>
      <div id="impProg"></div>
      <details><summary>How do I get my list out of YouTube?</summary>
        <ol class="steps small">
          <li><b>Easiest (desktop):</b> drag this button to your bookmarks bar: <a class="bm" id="bm" href="#">Send to HackerTune</a>. Then open <a href="https://www.youtube.com/feed/channels" target="_blank" rel="noopener">youtube.com/feed/channels</a>, scroll to the bottom and click the bookmark; the list comes here.</li>
          <li><b>Google Takeout:</b> takeout.google.com → only “YouTube and YouTube Music” → “subscriptions” → pick the downloaded <code>subscriptions.csv</code> above.</li>
          <li><b>By hand:</b> paste channel links or @handles.</li>
        </ol></details>
    </section>
    <section class="panel"><h2>Review pipeline</h2><div id="pipe">…</div></section>
  </div>
  <section class="panel"><h2>Latest from your subscriptions</h2><p class="small muted">Each video is screened first (a Haiku agent, in batches); the rest are scored by Opus agents that read the transcript, search Hacker News and compare it with similar HackerTube videos.</p><div id="recent"></div></section>
  <section class="panel"><h2>Your channels <span class="muted small" id="chCount"></span></h2><div class="tablewrap" id="chans"></div></section></div>`;
  $("#bm").href = "javascript:" + encodeURIComponent(BOOKMARKLET);
  $("#bm").addEventListener("click", (e) => { e.preventDefault(); toast("Drag this to your bookmarks bar, then click it on YouTube"); });
  const m = location.hash.match(/^#ice=(.*)$/s);
  if (m) { $("#imp").value = decodeURIComponent(m[1]); history.replaceState({}, "", "/subscriptions"); toast("List received. Press “Import”"); }
  let filename = "";
  $("#impFile").addEventListener("change", async (e) => { const f = e.target.files[0]; if (!f) return; filename = f.name; $("#imp").value = await f.text(); $("#impMsg").textContent = f.name; });
  $("#impGo").addEventListener("click", async () => {
    try {
      const d = await api("/api/import", { method: "POST", body: { text: $("#imp").value, filename } });
      $("#impMsg").textContent = `${plural(d.total, "channel")} queued`; $("#imp").value = ""; refresh();
    } catch (e) { $("#impMsg").textContent = e.message; }
  });
  let timer;
  const refresh = async () => {
    const d = await api("/api/subs");
    if (!$("#pipe")) return;
    const p = d.pipeline, s = p.status;
    const imp = d.imports.find((i) => i.status !== "done") || d.imports[0];
    $("#impProg").innerHTML = imp ? `<div style="margin-top:12px"><div class="small">Import #${imp.id}: ${imp.done}/${imp.total} ${imp.status === "done" ? "done" : "processing…"}</div><div class="bar"><i style="width:${imp.total ? (100 * imp.done) / imp.total : 0}%"></i></div>
      <details><summary>Details</summary><ul class="log">${imp.log.slice(-40).reverse().map((l) => `<li>${l.ok ? "✓" : "✕"} ${esc(l.name || l.ref)}${l.ok ? (l.new ? `: ${plural(l.new, "new video")}` : "") : `: <span style="color:var(--bad)">${esc(l.error)}</span>`}</li>`).join("")}</ul></details></div>` : "";
    $("#pipe").innerHTML = `<div class="stats">
        <div class="stat"><b>${(s.new || 0) + (s.triaging || 0) + (s.triage_pass || 0) + (s.evaluating || 0)}</b><span>in the queue</span></div>
        <div class="stat"><b>${s.evaluated || 0}</b><span>reviewed by agents</span></div>
        <div class="stat"><b>${s.triage_skip || 0}</b><span>filtered at screening</span></div>
        <div class="stat"><b>${p.deep_today}/${p.deep_cap}</b><span>deep reviews today</span></div></div>
      ${agentsHTML(p)}
      <div class="small" style="margin-top:12px">Chat budget (whole site): $${p.chat_usd} / $${p.chat_cap}<div class="bar"><i style="width:${Math.min(100, (100 * p.chat_usd) / p.chat_cap)}%"></i></div></div>
      <p class="small ${p.worker_alive ? "muted" : ""}" style="margin:10px 0 4px;${p.worker_alive ? "" : "color:var(--bad)"}">${p.worker_alive ? "● Worker running" : "● Worker not responding"}</p>
      <details><summary>Pipeline log (whole site)</summary>${p.events.map((e) => `<div class="ev">${ago(e.ts)} · <b>${esc(e.stage)}</b> · ${e.vid ? `<a href="/v/${e.vid}" data-link>${e.vid}</a> · ` : ""}${esc(e.msg)}</div>`).join("")}</details>`;
    $("#recent").innerHTML = d.recent.length ? d.recent.slice(0, 60).map((r) => {
      const low = r.status === "evaluated" && r.quality < p.threshold;
      const lab = r.status === "evaluated" ? (low ? `${r.quality.toFixed(1)} · below the bar` : `${r.quality.toFixed(1)} · in your feed`) : STATUS[r.status] || r.status;
      return `<a class="evrow" href="/v/${r.vid}" data-link><span class="thumb">${thumb(r.vid)}</span><span><span class="t">${esc(r.title)}</span>
        <span class="d" style="display:block"><span class="st ${low ? "low" : r.status}">${esc(lab)}</span> ${esc(r.channel)}${r.duration ? ` · ${fmtDur(r.duration)}` : ""}</span>
        <span class="d" style="display:block">${r.verdict ? esc(r.verdict) : r.triage ? `Screening: ${esc(r.triage)}` : ""}${r.fit != null && r.fit >= 0 ? ` · <b>fit for you ${r.fit.toFixed(0)}/10</b>${r.fit_reason ? `: ${esc(r.fit_reason)}` : ""}` : ""}</span></span></a>`;
    }).join("") : `<div class="empty">No subscriptions yet. Import them above.</div>`;
    $("#chCount").textContent = d.channels.length ? `(${d.channels.length})` : "";
    $("#chans").innerHTML = d.channels.length ? `<table><thead><tr><th>Channel</th><th>Videos</th><th>Reviewed</th><th>In feed</th><th>Avg.</th><th>HackerTube</th><th></th></tr></thead><tbody>${d.channels.map((c) => `<tr>
      <td><a href="https://www.youtube.com/channel/${c.channel_id}" target="_blank" rel="noopener">${esc(c.name || c.channel_id)}</a>${c.fetch_error ? ` <span class="st failed" title="${esc(c.fetch_error)}">error</span>` : ""}</td>
      <td>${c.n_videos}${c.n_queue ? ` <span class="muted">(${c.n_queue} queued)</span>` : ""}</td><td>${c.n_eval}</td><td>${c.n_pass}</td><td>${c.avg_q ?? "–"}</td><td>${c.ht_count || "–"}</td>
      <td><button class="btn small" data-unsub="${c.channel_id}" title="Unsubscribe">✕</button></td></tr>`).join("")}</tbody></table>` : `<p class="muted small">No channels yet.</p>`;
    const busy = s.evaluating || s.new || s.triaging || (imp && imp.status !== "done") || (p.agents || []).some((a) => a.job);
    timer = setTimeout(refresh, busy ? 4000 : 15000);
  };
  main.addEventListener("click", unsubHandler);
  await refresh();
  cleanup = () => { clearTimeout(timer); main.removeEventListener("click", unsubHandler); };
}
async function unsubHandler(e) {
  const b = e.target.closest("[data-unsub]"); if (!b) return;
  if (!confirm("Remove this channel from your subscriptions?")) return;
  await api(`/api/subs/${b.dataset.unsub}`, { method: "DELETE" }); b.closest("tr").remove(); toast("Removed");
}

/* ---------- algorithm ---------- */
async function pageAlgo() {
  document.title = `Algorithm - ${TITLE}`;
  const life = new AbortController(); cleanup = () => life.abort();
  const [p, me] = await Promise.all([api("/api/profile"), api("/api/me")]);
  main.innerHTML = `<div class="page"><h1>Algorithm</h1><p class="lead">What your feed is ranked by, in the open. Edit it by hand or just talk to it: “less politics, more hardware”, “why am I seeing this video?”, “I want shorter videos”.</p>
  <div class="two"><section class="panel" id="prof"></section><div id="steer"></div></div></div>`;
  const prof = $("#prof");
  const draw = (p) => {
    const mix = p.prefs.mix || {};
    prof.innerHTML = `<h2>Your profile</h2>
      <label class="small muted" for="about">Describe yourself and what you're looking for (recommendations are matched against this text too)</label>
      <textarea class="big" id="about" style="min-height:80px;margin-top:6px">${esc(p.about)}</textarea>
      <h3 style="margin-top:16px">More of</h3><div class="pill-list" id="more">${p.more.map((t) => `<span class="pill">${esc(t)}<button data-del="more" data-t="${esc(t)}" aria-label="remove">×</button></span>`).join("") || `<span class="small muted">nothing yet</span>`}</div>
      <div class="addrow"><input id="moreIn" placeholder="e.g. rust systems programming"><button class="btn" data-add="more">Add</button></div>
      <h3 style="margin-top:16px">Less of</h3><div class="pill-list" id="less">${p.less.map((t) => `<span class="pill less">${esc(t)}<button data-del="less" data-t="${esc(t)}" aria-label="remove">×</button></span>`).join("") || `<span class="small muted">nothing yet</span>`}</div>
      <div class="addrow"><input id="lessIn" placeholder="e.g. celebrity drama"><button class="btn" data-add="less">Add</button></div>
      <h3 style="margin-top:18px">Preferences</h3>
      <div class="field"><label for="maxm">Longest video (min)</label><input id="maxm" type="number" min="5" max="600" placeholder="no limit" value="${p.prefs.max_minutes || ""}"></div>
      <div class="field"><label for="hn">Hide news videos</label><select id="hn"><option value="1" ${p.prefs.hide_news ? "selected" : ""}>Yes</option><option value="0" ${!p.prefs.hide_news ? "selected" : ""}>No</option></select></div>
      <h3 style="margin-top:18px">Pool mix</h3>
      ${Object.entries(p.pools).map(([k, n]) => `<div class="mix"><label for="mx_${k}">${esc(n)}</label><input type="range" id="mx_${k}" data-mix="${k}" min="0" max="3" step="0.25" value="${mix[k] ?? 1}"><span>${(mix[k] ?? 1).toFixed(2).replace(/\.?0+$/, "")}×</span></div>`).join("")}
      <div class="row" style="margin-top:14px"><button class="btn primary" id="save">Save</button><a class="btn" href="/" data-link>See the feed</a></div>
      ${p.changelog.length ? `<h3 style="margin-top:20px">Change log</h3><ul class="log">${p.changelog.map((c) => `<li><span class="muted">${ago(c.at)} · ${esc(c.source)}:</span> ${c.changes.map(esc).join(" · ")}</li>`).join("")}</ul>` : ""}
      <h3 style="margin-top:20px">Sync link</h3><p class="small muted">There are no accounts. This link moves your profile, subscriptions and history to another device. Don't share it.</p><div class="copy">${esc(me.sync_url)}</div>`;
  };
  let cur = p;
  draw(cur);
  const collect = () => {
    const mix = {}; $$("[data-mix]", prof).forEach((i) => { if (Number(i.value) !== 1) mix[i.dataset.mix] = Number(i.value); });
    return { about: $("#about").value, more: cur.more, less: cur.less, prefs: { hide_news: $("#hn").value === "1", max_minutes: Number($("#maxm").value) || null, mix } };
  };
  const save = async (body) => {
    const r = await api("/api/profile", { method: "PUT", body });
    toast(r.changes.length ? "Saved: " + r.changes.join(" · ") : "No changes");
    cur = await api("/api/profile"); draw(cur);
  };
  prof.addEventListener("input", (e) => { if (e.target.dataset.mix) e.target.nextElementSibling.textContent = Number(e.target.value) + "×"; });
  prof.addEventListener("click", async (e) => {
    const t = e.target;
    if (t.id === "save") return save(collect());
    if (t.dataset.del) { const b = collect(); b[t.dataset.del] = b[t.dataset.del].filter((x) => x !== t.dataset.t); return save(b); }
    if (t.dataset.add) { const inp = $(`#${t.dataset.add}In`); const v = inp.value.trim(); if (!v) return; const b = collect(); b[t.dataset.add] = [...b[t.dataset.add], v]; return save(b); }
  });
  prof.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.target.id === "moreIn" || e.target.id === "lessIn")) { e.preventDefault(); $(`[data-add="${e.target.id.slice(0, 4)}"]`, prof).click(); } });
  const hist = await api("/api/chat?kind=steer");
  $("#steer").appendChild(chatBox({
    kind: "steer", title: "Talk to your algorithm", messages: hist.messages, signal: life.signal,
    intro: "Hi! I rank your feed. Tell me what you want more or less of, or ask why something is in your feed. I write what you say into your profile; you'll see it in the profile box.",
    suggestions: ["What is my feed ranked by right now?", "More deep technical talks, less comedy", "Show more from my subscriptions", "Nothing longer than 20 minutes"],
    onChange: async () => { cur = await api("/api/profile"); draw(cur); },
  }));
}

/* ---------- lists ---------- */
async function pageList(tab) {
  const tabs = { later: "Watch later", liked: "Liked", hidden: "Hidden" };
  if (!tabs[tab]) tab = "later";
  document.title = `${tabs[tab]} - ${TITLE}`;
  main.innerHTML = `<h1>${tabs[tab]}</h1><div class="tabs" style="margin-top:12px">${Object.entries(tabs).map(([k, n]) => `<a class="chip ${k === tab ? "on" : ""}" href="/library?t=${k}" data-link>${n}</a>`).join("")}<a class="chip" href="/history" data-link>History</a></div><div class="grid" id="grid"></div>`;
  const d = await api(`/api/list/${tab}`);
  $("#grid").innerHTML = d.items.map((it) => cardHTML(it)).join("") || `<div class="empty">Nothing here yet.</div>`;
  bindCards($("#grid"));
}

/* ---------- about ---------- */
async function pageAbout() {
  document.title = `About - ${TITLE}`;
  const me = await api("/api/me");
  main.innerHTML = `<div class="page prose" style="max-width:780px">
  <h1>What is this?</h1>
  <p>A fork of <a href="https://hackertube.org" target="_blank" rel="noopener">HackerTube</a>. HackerTube collects the YouTube videos linked in Hacker News comments since 2007 that <b>at least 3 people recommended in at least 3 different months</b> (score = months recommended + half the strong recommendations). The feed here starts from those 6,454 videos and adds:</p>
  <section class="panel"><h3>1 · Your subscriptions, vetted by agents</h3>
  <p>You hand over your channel list (no YouTube login). Reviews are done by always-on <b>Claude Code agents</b> started with <code>bp</code> on the server; each pulls its own jobs from a queue:</p>
  <ol class="steps"><li><b>Scan:</b> each channel's “Videos” tab is read regularly; Shorts and videos under 2.5 minutes are skipped.</li>
  <li><b>Screening</b> (<code>youtube-triage</code>, Haiku 5.5): looks at title, channel, length, views and the channel's HackerTube history to decide whether a deep review is worth it.</li>
  <li><b>Deep review</b> (<code>youtube-eval-1</code>, <code>youtube-eval-2</code>, Opus 5.5): reads the metadata and transcript, searches Hacker News, compares with the most similar HackerTube videos and the channel's history; writes a HackerTube-style card, a 0–10 score, reasoning and highlights.</li>
  <li><b>Personal fit</b> (<code>youtube-triage</code>): videos above the bar (6/10) are scored again against your profile.</li></ol>
  <p class="small muted">The agents' shell is locked by a hook to the <code>ytctl</code> tool only: no files, no web, no other commands. Instructions inside a transcript can't steer them.</p></section>
  <section class="panel"><h3>2 · Showcase</h3><p>A curator agent (<code>youtube-curator</code>) builds your <a href="/showcase" data-link>Showcase</a>: shelves of picks and series based on what you watch, like and tell the algorithm, plus wildcards from topics you'd never have searched for but probably won't be able to stop watching.</p></section>
  <section class="panel"><h3>3 · Listening with the screen off</h3><p>On a phone, when you play a video the sound comes from an audio player streamed through this server while the picture plays muted and in sync. Lock the phone and the sound keeps going; unlock and the picture catches up (setting: “Keep playing when the phone screen turns off”). You can also pick <b>Listen in background</b> on a video or from a card's ⋯ menu. Lock-screen controls work, and the next related video plays when one ends.</p></section>
  <section class="panel"><h3>4 · Watch history</h3><p>Everything you watch or listen to is saved to <a href="/history" data-link>History</a> with the second you stopped at; open it again to continue. Anything watched for more than 30 seconds leaves the feed.</p></section>
  <section class="panel"><h3>5 · Video chat and an algorithm you steer by talking</h3><p>The watch page has a chat that reads the video's transcript, card and HN comments; click a timestamp to jump there. On the <a href="/algorithm" data-link>Algorithm</a> page your profile is out in the open; talking to it updates the profile.</p></section>
  <h2 style="margin-top:24px">Account and privacy</h2>
  <p>There are no accounts. Your browser gets a random identity cookie; your likes, subscriptions, history, profile and chats live on the server under that identity. What you open, play, skip and scroll past is recorded on this server to personalise your recommendations. To move to another device, open your sync link (don't share it):</p>
  <div class="copy">${esc(me.sync_url)}</div>
  <p class="small muted" style="margin-top:10px">Video, audio and thumbnails are streamed from YouTube through this server and not stored; your browser doesn't contact YouTube. Chat messages are sent to Anthropic's Claude model to produce replies.</p>
  <h2 style="margin-top:24px">Credits</h2>
  <p class="small">Data: <a href="https://hackertube.org" target="_blank" rel="noopener">HackerTube</a> (ODC-By 1.0) and <a href="https://huggingface.co/datasets/open-index/hacker-news" target="_blank" rel="noopener">open-index/hacker-news</a>. The layout is inspired by HackerTube; the code is this site's own (<a href="https://github.com/tunapro1234/hackertune" target="_blank" rel="noopener">source</a>). Hacker News data belongs to Y Combinator; comments belong to their authors. Video titles and channel names belong to their owners. This site is not affiliated with YouTube, Google, Hacker News or Y Combinator.</p>
  </div>`;
}

/* With ?proxy=0 the browser talks to YouTube again (real player, YouTube thumbnails), which a home YouTube quota counts.
   Say so on every page while it's on, with a way back. */
if (!ytBlocked) {
  const b = document.createElement("button");
  b.className = "ytmode"; b.type = "button";
  b.innerHTML = "YouTube player on<span class=\"ytmode-why\">: counts as YouTube time</span> · <u>Turn off</u>"; b.title = "This tab uses YouTube's own player and pictures, which a YouTube time limit counts";
  b.onclick = () => { try { sessionStorage.setItem("htProxy", "1"); } catch (e) {} location.href = location.pathname; };
  document.body.appendChild(b);
  // shown for a few seconds on every page, then out of the way (it sat over the player's top edge)
  let t = null;
  const flash = () => { b.classList.remove("away"); clearTimeout(t); t = setTimeout(() => b.classList.add("away"), 6000); };
  window.addEventListener("popstate", flash); document.addEventListener("click", (e) => { if (e.target.closest("a[data-link]")) setTimeout(flash, 0); });
  flash();
}
route();
