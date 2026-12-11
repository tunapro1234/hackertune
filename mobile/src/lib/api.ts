/**
 * HackerTune server API (app/web.py). Identity is the `yt_tok` cookie; the app keeps the token itself and sends it
 * as a Cookie header with `credentials: 'omit'`, which turns off the native cookie jars (NSHTTPCookieStorage /
 * OkHttp) so a stale cookie can never override the account the user signed in with.
 *
 * Every URL here points at this server: thumbnails go through /api/img, video and sound through the stream proxy.
 * The app never contacts a YouTube host (the owner's home DNS limits them).
 */
import { auth } from './auth';
import { serverBase } from './settings';

export type Card = {
  vid: string;
  title?: string | null;
  channel?: string | null;
  channel_id?: string | null;
  duration?: number | null;
  quality?: number | null;
  source?: string | null;
  summary?: string | null;
  type?: string | null;
  topic?: string | null;
  pool?: string | null;
  pool_name?: string | null;
  why?: string | null;
  recs?: number | null;
  later?: boolean;
  upload_date?: string | null;
  views?: number | null;
  // history / library lists
  pos?: number | null;
  dur?: number | null;
  seen_at?: number | null;
  watch_s?: number | null;
  // channel page
  watched?: boolean;
  // search
  strong?: boolean;
};

export type Feed = { items: Card[]; more: boolean };

export type VideoState = {
  rating?: number | null;
  later?: number | null;
  hidden?: number | null;
  pos?: number | null;
  dur?: number | null;
  watched_at?: number | null;
  seen_at?: number | null;
};

export type VideoDetail = {
  vid: string;
  source: string;
  title: string | null;
  channel: string | null;
  channel_id: string | null;
  duration: number | null;
  views: number | null;
  upload_date: string | null;
  status: string | null;
  quality: number | null;
  card: {
    summary?: string;
    why?: string;
    content_type?: string;
    level?: string;
    primary_topic?: string;
    tags?: string[];
  } | null;
  ht: {
    hn?: { mentions?: number; recommenders?: number; first_year?: number; last_year?: number };
    quote?: { text?: string; year?: string };
  } | null;
  eval: {
    verdict?: string;
    reasoning?: string;
    audience?: string;
    highlights?: { t: number; note: string }[];
  } | null;
  related: Card[];
  state: VideoState;
};

export type Me = { sync_url: string; uid: string; channels: number; liked: number; later: number };

export type ChannelPage = {
  channel: {
    channel_id: string | null;
    name: string | null;
    handle?: string | null;
    description?: string | null;
    followers?: number | null;
    verified?: boolean | null;
    avatar?: string | null;
    banner?: string | null;
  };
  subscribed: boolean;
  stats: { listed: number; hn_videos: number; evaluated: number; avg_score: number | null };
  items: Card[];
};

export type DownloadJob = {
  vid: string;
  status: 'none' | 'queued' | 'running' | 'merging' | 'ready' | 'error';
  progress: number;
  size?: number;
  error?: string;
};

export type ProgressBody = {
  pos: number;
  dur: number | null;
  delta: number;
  hidden: number;
  mode: 'video' | 'audio';
  session: string;
};

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** status 0 = no answer from the server (offline, DNS, timeout) */
export const isOffline = (e: unknown) => e instanceof ApiError && e.status === 0;

async function req<T>(method: string, path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const tok = auth.get().token;
  if (tok) headers.Cookie = `yt_tok=${tok}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let r: Response;
  try {
    r = await fetch(serverBase() + path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      credentials: 'omit',
      signal: ctl.signal,
    });
  } catch (e: any) {
    throw new ApiError(e?.name === 'AbortError' ? 'The server took too long to answer' : "Can't reach the server", 0);
  } finally {
    clearTimeout(timer);
  }
  let d: any = null;
  try {
    d = await r.json();
  } catch {}
  if (!r.ok) throw new ApiError((d && (d.error || d.detail)) || `HTTP ${r.status}`, r.status);
  return d as T;
}

const enc = encodeURIComponent;

export const api = {
  me: () => req<Me>('GET', '/api/me'),
  feed: (page: number, seed: string) => req<Feed>('GET', `/api/feed?page=${page}&seed=${enc(seed)}`, undefined, 40000),
  video: (vid: string) => req<VideoDetail>('GET', `/api/video/${vid}`, undefined, 40000),
  setState: (vid: string, patch: { rating?: number; later?: boolean; hidden?: boolean; watched?: boolean }) =>
    req<VideoState>('POST', `/api/video/${vid}/state`, patch),
  progress: (vid: string, body: ProgressBody) => req<{ ok: boolean }>('POST', `/api/video/${vid}/progress`, body),
  search: (q: string) => req<{ items: Card[] }>('GET', `/api/search?q=${enc(q)}`),
  searchYoutube: (q: string) => req<{ items: Card[] }>('GET', `/api/search/youtube?q=${enc(q)}`, undefined, 40000),
  channel: (ref: string) => req<ChannelPage>('GET', `/api/channel/${enc(ref)}`, undefined, 40000),
  subscribe: (cid: string) => req<{ ok: boolean }>('POST', `/api/channel/${enc(cid)}/subscribe`, {}),
  unsubscribe: (cid: string) => req<{ ok: boolean }>('DELETE', `/api/subs/${enc(cid)}`),
  list: (kind: 'later' | 'liked' | 'history' | 'hidden') => req<{ items: Card[] }>('GET', `/api/list/${kind}`),
  forget: (vid: string) => req<{ ok: boolean }>('DELETE', `/api/history/${vid}`),
  downloadStart: (vid: string) => req<DownloadJob>('POST', `/api/download/${vid}`, {}),
  downloadStatus: (vid: string) => req<DownloadJob>('GET', `/api/download/${vid}`),
};

export const urls = {
  img: (u: string) => `${serverBase()}/api/img?u=${enc(u)}`,
  // hqdefault is 4:3 with letterbox bars; shown with contentFit="cover" in a 16:9 box the bars are cropped away
  thumb: (vid: string) => urls.img(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`),
  hls: (vid: string) => `${serverBase()}/api/hls/${vid}.m3u8`,
  audio: (vid: string) => `${serverBase()}/api/audio/${vid}.m4a`,
  download: (vid: string) => `${serverBase()}/api/download/${vid}.mp4`,
  captions: (vid: string) => `${serverBase()}/api/captions/${vid}.vtt`,
  share: (vid: string) => `${serverBase()}/v/${vid}`,
};

/** A YouTube image URL (avatars, banners) through the proxy; anything else is dropped. */
export function proxied(u?: string | null): string | undefined {
  if (!u) return undefined;
  const url = u.startsWith('//') ? `https:${u}` : u;
  return /^https:\/\/(i\.ytimg\.com|yt3\.ggpht\.com|yt3\.googleusercontent\.com)\//.test(url) ? urls.img(url) : undefined;
}

/** A video id from a pasted YouTube / HackerTune link or a bare id. */
export function videoIdFrom(text: string): string | null {
  const t = text.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(t)) return t;
  const m =
    t.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/|\/v\/)([A-Za-z0-9_-]{11})/) ||
    null;
  return m ? m[1] : null;
}
