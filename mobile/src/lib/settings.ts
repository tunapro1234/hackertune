import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';

import { createStore } from './store';

export type Settings = {
  rate: number;
  captions: boolean;
  autoplayNext: boolean;
  cellularDownloads: boolean;
  serverUrl: string;
};

export const DEFAULT_SERVER: string =
  (Constants.expoConfig?.extra?.serverUrl as string | undefined) || 'https://ht.tunapro.xyz';

export const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];

const KEY = 'ht.settings';

export const settings = createStore<Settings & { loaded: boolean }>({
  rate: 1,
  captions: false,
  autoplayNext: true,
  cellularDownloads: false,
  serverUrl: DEFAULT_SERVER,
  loaded: false,
});

export async function loadSettings() {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const saved = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    settings.set({ ...saved, loaded: true });
  } catch {
    settings.set({ loaded: true });
  }
}

export function updateSettings(patch: Partial<Settings>) {
  settings.set(patch);
  const { loaded: _loaded, ...rest } = settings.get();
  AsyncStorage.setItem(KEY, JSON.stringify(rest)).catch(() => {});
}

export function serverBase(): string {
  return (settings.get().serverUrl || DEFAULT_SERVER).replace(/\/+$/, '');
}
