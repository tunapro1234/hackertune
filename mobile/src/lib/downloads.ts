/**
 * Offline downloads. Two steps per video:
 *   1. the server joins picture + sound into one 720p mp4 (POST /api/download/<vid>, polled until ready),
 *   2. the phone fetches it with a background download task (keeps going on iOS when the app is suspended).
 * Files live in <documents>/downloads/<vid>.mp4 (+ .jpg thumbnail, .vtt captions); the index is in AsyncStorage.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths, type DownloadTask } from 'expo-file-system';
import * as Network from 'expo-network';

import { api, urls, type Card } from './api';
import { settings } from './settings';
import { createStore } from './store';

export type DlStatus = 'preparing' | 'downloading' | 'done' | 'error' | 'interrupted';

export type DlItem = {
  vid: string;
  title: string | null;
  channel: string | null;
  channel_id: string | null;
  duration: number | null;
  status: DlStatus;
  /** 0..1 for the current step */
  progress: number;
  bytes: number;
  total: number;
  error?: string;
  savedAt: number;
  hasThumb?: boolean;
  hasVtt?: boolean;
};

const KEY = 'ht.downloads';
const dir = new Directory(Paths.document, 'downloads');

export const downloads = createStore<{ loaded: boolean; items: Record<string, DlItem> }>({ loaded: false, items: {} });

const tasks = new Map<string, DownloadTask>();
const cancelled = new Set<string>();

function ensureDir() {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
}

const fileOf = (vid: string, ext: 'mp4' | 'jpg' | 'vtt') => new File(dir, `${vid}.${ext}`);

let saveTimer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    AsyncStorage.setItem(KEY, JSON.stringify(downloads.get().items)).catch(() => {});
  }, 500);
}

function patch(vid: string, p: Partial<DlItem>) {
  const cur = downloads.get().items[vid];
  if (!cur) return;
  downloads.set((s) => ({ items: { ...s.items, [vid]: { ...cur, ...p } } }));
  persist();
}

export async function loadDownloads() {
  let items: Record<string, DlItem> = {};
  try {
    const raw = await AsyncStorage.getItem(KEY);
    items = raw ? JSON.parse(raw) : {};
  } catch {}
  for (const it of Object.values(items)) {
    if (it.status === 'done') {
      if (!fileOf(it.vid, 'mp4').exists) it.status = 'interrupted';
    } else if (it.status === 'preparing' || it.status === 'downloading') {
      // the app was closed mid-download; JS can't reattach to the old task, so it starts over when retried
      it.status = 'interrupted';
    }
  }
  downloads.set({ loaded: true, items });
  persist();
}

/** file:// URI of a finished download, or null. */
export function localVideo(vid: string): string | null {
  const it = downloads.get().items[vid];
  if (!it || it.status !== 'done') return null;
  const f = fileOf(vid, 'mp4');
  return f.exists ? f.uri : null;
}

export function localThumb(vid: string): string | null {
  const it = downloads.get().items[vid];
  return it?.hasThumb ? fileOf(vid, 'jpg').uri : null;
}

export async function localCaptions(vid: string): Promise<string | null> {
  const it = downloads.get().items[vid];
  if (!it?.hasVtt) return null;
  try {
    return await fileOf(vid, 'vtt').text();
  } catch {
    return null;
  }
}

/** true when the phone is on cellular data and the user hasn't allowed downloads there */
export async function blockedByCellular(): Promise<boolean> {
  if (settings.get().cellularDownloads) return false;
  try {
    const n = await Network.getNetworkStateAsync();
    return n.type === Network.NetworkStateType.CELLULAR;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function startDownload(card: Pick<Card, 'vid' | 'title' | 'channel' | 'channel_id' | 'duration'>) {
  const vid = card.vid;
  const cur = downloads.get().items[vid];
  if (cur && (cur.status === 'preparing' || cur.status === 'downloading' || cur.status === 'done')) return;
  cancelled.delete(vid);
  const item: DlItem = {
    vid,
    title: card.title ?? null,
    channel: card.channel ?? null,
    channel_id: card.channel_id ?? null,
    duration: card.duration ?? null,
    status: 'preparing',
    progress: 0,
    bytes: 0,
    total: 0,
    savedAt: Date.now() / 1000,
  };
  downloads.set((s) => ({ items: { ...s.items, [vid]: item } }));
  persist();
  try {
    ensureDir();
    // 1. server-side mux
    let job = await api.downloadStart(vid);
    let fails = 0;
    while (job.status !== 'ready') {
      if (cancelled.has(vid)) return;
      if (job.status === 'error') throw new Error(job.error || 'The server could not prepare this video');
      patch(vid, { progress: job.progress || 0 });
      await sleep(2000);
      try {
        job = await api.downloadStatus(vid);
        fails = 0;
        if (job.status === 'none') job = await api.downloadStart(vid); // server restarted: ask again
      } catch (e) {
        if (++fails > 5) throw e;
      }
    }
    if (cancelled.has(vid)) return;
    // 2. device download
    patch(vid, { status: 'downloading', progress: 0, total: job.size || 0 });
    const dest = fileOf(vid, 'mp4');
    if (dest.exists) dest.delete();
    let last = 0;
    const task = File.createDownloadTask(urls.download(vid), dest, {
      sessionType: 'background',
      onProgress: ({ bytesWritten, totalBytes }) => {
        const now = Date.now();
        if (now - last < 400) return;
        last = now;
        const total = totalBytes > 0 ? totalBytes : job.size || 0;
        patch(vid, { bytes: bytesWritten, total, progress: total ? bytesWritten / total : 0 });
      },
    });
    tasks.set(vid, task);
    const f = await task.downloadAsync();
    tasks.delete(vid);
    if (!f) throw new Error('Download paused');
    const size = f.size || job.size || 0;
    patch(vid, { status: 'done', progress: 1, bytes: size, total: size, error: undefined });
    // extras for offline viewing (best effort)
    try {
      await File.downloadFileAsync(urls.thumb(vid), fileOf(vid, 'jpg'), { idempotent: true });
      patch(vid, { hasThumb: true });
    } catch {}
    try {
      await File.downloadFileAsync(urls.captions(vid), fileOf(vid, 'vtt'), { idempotent: true });
      patch(vid, { hasVtt: true });
    } catch {}
  } catch (e: any) {
    tasks.delete(vid);
    if (cancelled.has(vid)) return;
    patch(vid, { status: 'error', error: e?.message || String(e) });
  }
}

export function cancelDownload(vid: string) {
  cancelled.add(vid);
  tasks.get(vid)?.cancel();
  tasks.delete(vid);
  removeDownload(vid);
}

export function removeDownload(vid: string) {
  for (const ext of ['mp4', 'jpg', 'vtt'] as const) {
    try {
      const f = fileOf(vid, ext);
      if (f.exists) f.delete();
    } catch {}
  }
  downloads.set((s) => {
    const items = { ...s.items };
    delete items[vid];
    return { items };
  });
  persist();
}

export function removeAllDownloads() {
  for (const vid of Object.keys(downloads.get().items)) cancelDownload(vid);
}

export function downloadsSize(): number {
  return Object.values(downloads.get().items).reduce((n, it) => n + (it.status === 'done' ? it.bytes || 0 : 0), 0);
}

export function asCard(it: DlItem): Card {
  return { vid: it.vid, title: it.title, channel: it.channel, channel_id: it.channel_id, duration: it.duration };
}
