/**
 * Watch history, reported exactly like the web player (POST /api/video/<vid>/progress with pos, dur, delta, hidden,
 * mode, session). Reports that can't be sent (offline, server down) wait in a queue in AsyncStorage and are sent in
 * order later; `delta` and `hidden` are additive on the server, so late delivery keeps the totals right.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { api, ApiError, type ProgressBody } from './api';

const QKEY = 'ht.progressQueue';
const MAX = 2000;

type Entry = { vid: string; body: ProgressBody; at: number };

let queue: Entry[] | null = null;
let flushing = false;

async function load(): Promise<Entry[]> {
  if (queue) return queue;
  try {
    const raw = await AsyncStorage.getItem(QKEY);
    queue = raw ? (JSON.parse(raw) as Entry[]) : [];
  } catch {
    queue = [];
  }
  return queue;
}

async function save() {
  try {
    await AsyncStorage.setItem(QKEY, JSON.stringify(queue ?? []));
  } catch {}
}

const retryable = (e: unknown) => !(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 429;

export async function reportProgress(vid: string, body: ProgressBody) {
  const q = await load();
  if (q.length) {
    // keep the order: this report goes behind the waiting ones
    q.push({ vid, body, at: Date.now() / 1000 });
    if (q.length > MAX) q.splice(0, q.length - MAX);
    await save();
    flushProgressQueue();
    return;
  }
  try {
    await api.progress(vid, body);
  } catch (e) {
    if (!retryable(e)) return; // e.g. 404: the video is gone from the catalog
    q.push({ vid, body, at: Date.now() / 1000 });
    await save();
  }
}

export async function flushProgressQueue() {
  if (flushing) return;
  flushing = true;
  try {
    const q = await load();
    while (q.length) {
      const e = q[0];
      try {
        await api.progress(e.vid, e.body);
      } catch (err) {
        if (retryable(err)) break;
      }
      q.shift();
      await save();
    }
  } finally {
    flushing = false;
  }
}

export async function pendingProgressCount(): Promise<number> {
  return (await load()).length;
}
