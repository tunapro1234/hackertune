/**
 * There are no accounts: the identity is the random `yt_tok` token. The web shows it as a sync link
 * (https://ht.tunapro.xyz/s/<token>); pasting, scanning or opening that link here signs the app in as the same
 * profile. "Start fresh" asks the server for a new identity (GET /api/me without a cookie).
 */
import * as SecureStore from 'expo-secure-store';

import { serverBase } from './settings';
import { createStore } from './store';

const KEY = 'yt_tok';
const TOKEN_RE = /^[A-Za-z0-9_-]{20,100}$/;

export const auth = createStore<{ ready: boolean; token: string | null }>({ ready: false, token: null });

export async function loadAuth() {
  let t: string | null = null;
  try {
    t = await SecureStore.getItemAsync(KEY);
  } catch {}
  auth.set({ ready: true, token: t && TOKEN_RE.test(t) ? t : null });
}

/** The token from a sync link (…/s/<token>, with or without ?next=…), a hackertune:// link, or a bare token. */
export function tokenFrom(text: string): string | null {
  const t = text.trim();
  if (TOKEN_RE.test(t)) return t;
  const m = t.match(/\/s\/([A-Za-z0-9_-]{20,100})(?=$|[?#/\s])/);
  return m ? m[1] : null;
}

export async function signIn(token: string) {
  if (!TOKEN_RE.test(token)) throw new Error('That is not a HackerTune sync link');
  await SecureStore.setItemAsync(KEY, token);
  auth.set({ token });
}

export async function startFresh() {
  const r = await fetch(`${serverBase()}/api/me`, { credentials: 'omit', headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`The server answered HTTP ${r.status}`);
  const me = (await r.json()) as { sync_url?: string };
  const tok = tokenFrom(me.sync_url || '');
  if (!tok) throw new Error('The server did not return a sync link');
  await signIn(tok);
}

export function syncUrl(): string | null {
  const t = auth.get().token;
  return t ? `${serverBase()}/s/${t}` : null;
}
