import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { ActionSheetHost } from '@/components/ActionSheet';
import { auth, loadAuth } from '@/lib/auth';
import { loadDownloads } from '@/lib/downloads';
import { getPlayer } from '@/lib/player';
import { flushProgressQueue } from '@/lib/progress';
import { loadSettings, settings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { palette } from '@/lib/theme';

let booted = false;
async function boot() {
  if (booted) return;
  booted = true;
  await Promise.all([loadSettings(), loadDownloads()]);
  await loadAuth();
  getPlayer();
  flushProgressQueue();
}

export default function RootLayout() {
  const scheme = useColorScheme();
  const authReady = useStore(auth, (s) => s.ready);
  const settingsReady = useStore(settings, (s) => s.loaded);
  const ready = authReady && settingsReady;
  const signedIn = useStore(auth, (s) => !!s.token);
  const c = scheme === 'dark' ? palette.dark : palette.light;

  useEffect(() => {
    boot();
  }, []);
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(c.bg).catch(() => {});
  }, [c.bg]);

  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = {
    ...base,
    colors: { ...base.colors, primary: c.accent, background: c.bg, card: c.bg, text: c.ink, border: c.line },
  };

  if (!ready) return null; // the splash screen stays up until settings + token are read

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: c.bg } }}>
        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="v/[vid]" options={{ headerShown: false }} />
          <Stack.Screen name="c/[ref]" options={{ title: '' }} />
        </Stack.Protected>
        <Stack.Screen name="login" options={{ headerShown: false, gestureEnabled: signedIn }} />
        <Stack.Screen name="scan" options={{ presentation: 'modal', title: 'Scan sync code' }} />
        <Stack.Screen name="s/[tok]" options={{ headerShown: false }} />
      </Stack>
      <ActionSheetHost />
    </ThemeProvider>
  );
}
