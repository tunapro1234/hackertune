/**
 * One app-wide native player (expo-video: AVPlayer on iOS, ExoPlayer/Media3 on Android). It outlives screens, so
 * sound keeps going when you leave the watch page, lock the phone or switch apps; the system's Now Playing /
 * media notification controls it.
 *
 * Sources, in order of preference:
 *   local  a finished download (file://), works offline
 *   hls    /api/hls/<vid>.m3u8: the server's video-only + audio proxy streams joined as one HLS item (no waiting)
 *   mp4    /api/download/<vid>.mp4: one muxed file made on the server (fallback if HLS fails; takes a moment)
 *   audio  /api/audio/<vid>.m4a: sound only ("Listen" mode, or last resort)
 *
 * Watch progress is accounted like the web player (app/static/app.js, P.account/P.flush) and sent every ~15 s,
 * on pause, on end, when the app goes to the background and when the video changes.
 */
import { createVideoPlayer, type ContentType, type VideoPlayer, type VideoPlayerStatus } from 'expo-video';
import { AppState } from 'react-native';

import { api, urls } from './api';
import { localCaptions, localThumb, localVideo } from './downloads';
import { flushProgressQueue, reportProgress } from './progress';
import { settings } from './settings';
import { createStore } from './store';
import { cueAt, parseVtt, type Cue } from './vtt';

export type NowPlaying = {
  vid: string;
  title?: string | null;
  channel?: string | null;
  channel_id?: string | null;
  duration?: number | null;
};
export type Mode = 'video' | 'audio';
export type SourceKind = 'local' | 'hls' | 'mp4' | 'audio';

export type PlayerUi = {
  item: NowPlaying | null;
  mode: Mode;
  source: SourceKind | null;
  status: VideoPlayerStatus | 'preparing';
  playing: boolean;
  time: number;
  duration: number;
  buffered: number;
  rate: number;
  boost: boolean;
  error: string | null;
  notice: string | null;
  /** server mux progress 0..1 while source === 'mp4' is being prepared */
  preparing: number | null;
  pip: boolean;
  captionsFor: string | null;
  captionCount: number;
  /** set when the player moved on to the next video by itself */
  advancedTo: string | null;
};

export const playerState = createStore<PlayerUi>({
  item: null,
  mode: 'video',
  source: null,
  status: 'idle',
  playing: false,
  time: 0,
  duration: 0,
  buffered: 0,
  rate: 1,
  boost: false,
  error: null,
  notice: null,
  preparing: null,
  pip: false,
  captionsFor: null,
  captionCount: 0,
  advancedTo: null,
});

let player: VideoPlayer | null = null;
let queue: NowPlaying[] = [];
let pendingSeek: number | null = null;
let loadSeq = 0;
let cues: Cue[] = [];
let boostPrev = 1;
let hlsFailures = 0;

// progress accounting (same rules as the web player)
const acc = { session: '', played: 0, hidden: 0, lastT: null as number | null, lastW: 0, wasHidden: false, lastSent: 0 };

const newSession = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const round1 = (x: number) => Math.round(x * 10) / 10;
const isHidden = () => AppState.currentState !== 'active' && !playerState.get().pip;

function account() {
  const p = player;
  if (!p) return;
  const t = p.currentTime;
  const now = Date.now();
  if (acc.lastT != null && p.playing) {
    const d = t - acc.lastT;
    const wall = (now - (acc.lastW || now)) / 1000;
    const rate = p.playbackRate || 1;
    // JS can sleep in the background: an interval only counts if it fits the elapsed wall clock
    if (d > 0 && d <= wall * rate + 3) {
      const s = d / rate;
      acc.played += s;
      if (isHidden() || acc.wasHidden) acc.hidden += s;
    }
  }
  if (!isHidden()) acc.wasHidden = false;
  acc.lastT = t;
  acc.lastW = now;
}

function flush() {
  const st = playerState.get();
  const p = player;
  if (!p || !st.item || !acc.session) return;
  account();
  const dur = (isFinite(p.duration) && p.duration > 0 ? p.duration : 0) || st.item.duration || null;
  const body = {
    pos: p.currentTime || st.time || 0,
    dur,
    delta: round1(acc.played),
    hidden: round1(Math.min(acc.hidden, acc.played)),
    mode: st.mode,
    session: acc.session,
  };
  acc.played = 0;
  acc.hidden = 0;
  acc.lastSent = Date.now();
  reportProgress(st.item.vid, body);
}

export function getPlayer(): VideoPlayer {
  if (player) return player;
  const p = createVideoPlayer(null);
  player = p;
  p.staysActiveInBackground = true;
  p.showNowPlayingNotification = true;
  p.timeUpdateEventInterval = 0.5;
  p.audioMixingMode = 'doNotMix';
  p.keepScreenOnWhilePlaying = true;

  p.addListener('statusChange', ({ status, error }) => {
    playerState.set({ status });
    if (status === 'readyToPlay') {
      if (playerState.get().source === 'hls') hlsFailures = 0;
      if (pendingSeek != null) {
        p.currentTime = pendingSeek;
        pendingSeek = null;
      }
      if (isFinite(p.duration) && p.duration > 0) playerState.set({ duration: p.duration });
    } else if (status === 'error') {
      fallback(error?.message || 'Playback failed');
    }
  });
  p.addListener('playingChange', ({ isPlaying }) => {
    playerState.set({ playing: isPlaying });
    if (isPlaying) {
      acc.lastT = p.currentTime;
      acc.lastW = Date.now();
    } else flush();
  });
  p.addListener('timeUpdate', ({ currentTime, bufferedPosition }) => {
    const d = isFinite(p.duration) && p.duration > 0 ? p.duration : playerState.get().duration;
    playerState.set({ time: currentTime, buffered: bufferedPosition, duration: d });
    account();
    if (Date.now() - acc.lastSent > 15000) flush();
  });
  p.addListener('playbackRateChange', ({ playbackRate }) => playerState.set({ rate: playbackRate }));
  p.addListener('playToEnd', () => {
    flush();
    const st = playerState.get();
    if (settings.get().autoplayNext && queue.length) {
      const next = queue.shift()!;
      play(next, { mode: st.mode }).then(() => playerState.set({ advancedTo: next.vid }));
    }
  });

  AppState.addEventListener('change', (s) => {
    if (s === 'active') {
      account();
      if (playerState.get().playing) flush();
      flushProgressQueue();
    } else {
      account();
      acc.wasHidden = true;
      flush();
    }
  });
  return p;
}

function sourceFor(vid: string, mode: Mode): SourceKind {
  if (localVideo(vid)) return 'local';
  if (mode === 'audio') return 'audio';
  return hlsFailures >= 2 ? 'mp4' : 'hls';
}

async function waitForMux(vid: string, seq: number) {
  let job = await api.downloadStart(vid);
  while (job.status !== 'ready') {
    if (seq !== loadSeq) return;
    if (job.status === 'error') throw new Error(job.error || 'The server could not prepare this video');
    playerState.set({ preparing: job.progress || 0 });
    await new Promise((r) => setTimeout(r, 1500));
    job = await api.downloadStatus(vid);
    if (job.status === 'none') job = await api.downloadStart(vid);
  }
}

async function load(item: NowPlaying, kind: SourceKind, start: number) {
  const seq = ++loadSeq;
  const p = getPlayer();
  playerState.set({ source: kind, status: 'loading', preparing: null, error: null });
  let uri: string;
  let contentType: ContentType = 'progressive';
  if (kind === 'local') {
    uri = localVideo(item.vid) || urls.hls(item.vid);
  } else if (kind === 'hls') {
    uri = urls.hls(item.vid);
    contentType = 'hls';
  } else if (kind === 'audio') {
    uri = urls.audio(item.vid);
  } else {
    p.pause();
    playerState.set({ status: 'preparing', preparing: 0 });
    try {
      await waitForMux(item.vid, seq);
    } catch (e: any) {
      if (seq === loadSeq) fallback(e?.message || 'The server could not prepare this video');
      return;
    }
    if (seq !== loadSeq) return;
    uri = urls.download(item.vid);
  }
  pendingSeek = start > 1 ? start : null;
  try {
    await p.replaceAsync({
      uri,
      contentType,
      metadata: {
        title: item.title || item.vid,
        artist: item.channel || 'HackerTune',
        artwork: localThumb(item.vid) || urls.thumb(item.vid),
      },
    });
  } catch (e: any) {
    if (seq === loadSeq) fallback(e?.message || 'Could not open the stream');
    return;
  }
  if (seq !== loadSeq) return;
  p.playbackRate = playerState.get().boost ? 2 : settings.get().rate;
  p.play();
}

/** The current source failed: try the next one down the list. */
function fallback(message: string) {
  const st = playerState.get();
  if (!st.item) return;
  const t = player?.currentTime || st.time || 0;
  if (st.source === 'local') return void load(st.item, st.mode === 'audio' ? 'audio' : 'hls', t);
  if (st.source === 'hls') {
    hlsFailures++;
    playerState.set({ notice: 'Preparing the video on the server…' });
    return void load(st.item, 'mp4', t);
  }
  if (st.source === 'mp4') {
    playerState.set({ mode: 'audio', notice: 'Video is unavailable; playing the sound only.' });
    return void load(st.item, 'audio', t);
  }
  playerState.set({ error: message, playing: false });
}

async function loadCaptions(vid: string) {
  if (playerState.get().captionsFor === vid) return;
  cues = [];
  playerState.set({ captionsFor: null, captionCount: 0 });
  let text = await localCaptions(vid);
  if (!text) {
    try {
      const r = await fetch(urls.captions(vid), { credentials: 'omit' });
      text = r.ok ? await r.text() : null;
    } catch {
      text = null;
    }
  }
  if (playerState.get().item?.vid !== vid) return;
  cues = text ? parseVtt(text) : [];
  playerState.set({ captionsFor: vid, captionCount: cues.length });
}

export function captionAt(t: number): string {
  return cueAt(cues, t);
}

export function ensureCaptions() {
  const it = playerState.get().item;
  if (it) loadCaptions(it.vid);
}

// ---------------- commands ----------------

export async function play(item: NowPlaying, opts: { mode?: Mode; start?: number; queue?: NowPlaying[] } = {}) {
  const p = getPlayer();
  const st = playerState.get();
  const same = st.item?.vid === item.vid;
  const mode: Mode = opts.mode ?? (same ? st.mode : 'video');
  if (opts.queue) queue = opts.queue.filter((q) => q.vid !== item.vid);
  if (same && st.mode === mode && !st.error && st.source) {
    if (opts.start != null) p.currentTime = opts.start;
    if (st.status !== 'preparing') p.play();
    return;
  }
  if (same && st.mode !== mode && !st.error && st.source) return setMode(mode);
  flush();
  acc.session = newSession();
  acc.played = acc.hidden = 0;
  acc.lastT = null;
  acc.lastSent = Date.now();
  playerState.set({
    item: { ...item },
    mode,
    time: opts.start ?? 0,
    duration: item.duration ?? 0,
    playing: false,
    notice: null,
    error: null,
    advancedTo: null,
  });
  if (settings.get().captions) loadCaptions(item.vid);
  await load(item, sourceFor(item.vid, mode), opts.start ?? 0);
}

export function setQueue(items: NowPlaying[]) {
  const cur = playerState.get().item?.vid;
  queue = items.filter((q) => q.vid !== cur);
}

export function upNext(): NowPlaying | null {
  return queue[0] ?? null;
}

export function playNext() {
  const next = queue.shift();
  if (next) return play(next, { mode: playerState.get().mode });
}

/** Switch between picture and sound-only for the current video, keeping the position. */
export function setMode(mode: Mode) {
  const st = playerState.get();
  if (!st.item || st.mode === mode) return;
  flush();
  acc.session = newSession();
  playerState.set({ mode, notice: null });
  if (st.source === 'local') return; // one file has both
  load(st.item, mode === 'audio' ? 'audio' : sourceFor(st.item.vid, 'video'), player?.currentTime || st.time);
}

export function retry() {
  const st = playerState.get();
  if (!st.item) return;
  hlsFailures = 0;
  load(st.item, sourceFor(st.item.vid, st.mode), st.time);
}

export function toggle() {
  const p = getPlayer();
  const st = playerState.get();
  if (st.error) return retry();
  if (p.playing) p.pause();
  else {
    if (st.duration && st.time >= st.duration - 0.5) p.currentTime = 0;
    p.play();
  }
}

export function seekTo(t: number) {
  const p = getPlayer();
  const d = playerState.get().duration;
  p.currentTime = Math.max(0, d ? Math.min(t, d - 0.5) : t);
  playerState.set({ time: p.currentTime });
}

export function seekBy(dt: number) {
  seekTo((player?.currentTime ?? playerState.get().time) + dt);
}

export function setRate(r: number) {
  const p = getPlayer();
  if (!playerState.get().boost) p.playbackRate = r;
}

/** Hold-to-2×: on while the finger is down. */
export function setBoost(on: boolean) {
  const p = getPlayer();
  const st = playerState.get();
  if (on === st.boost) return;
  if (on) {
    boostPrev = p.playbackRate || settings.get().rate;
    p.playbackRate = 2;
  } else p.playbackRate = boostPrev;
  playerState.set({ boost: on });
}

export function setPip(on: boolean) {
  playerState.set({ pip: on });
}

export async function stop() {
  flush();
  loadSeq++;
  const p = getPlayer();
  p.pause();
  acc.session = '';
  queue = [];
  playerState.set({ item: null, source: null, status: 'idle', playing: false, time: 0, duration: 0, error: null, notice: null });
  try {
    await p.replaceAsync(null);
  } catch {}
}

export function dismissNotice() {
  playerState.set({ notice: null });
}
