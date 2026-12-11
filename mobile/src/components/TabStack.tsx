import { Stack } from 'expo-router';
import type { ReactNode } from 'react';
import { Platform, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useColors } from '@/lib/theme';

import { MiniPlayer } from './MiniPlayer';

/** iOS 26+ shows the mini player in the native tab bar's bottom accessory. */
export const ACCESSORY = Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26;

/** Bottom padding for lists in tabs, so the floating mini player never covers the last row. */
export const LIST_BOTTOM = ACCESSORY ? 24 : 88;

/** A tab's native stack: large titles on iOS, plus the floating mini player where there is no tab accessory. */
export function TabStack({ children }: { children: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const ios = Platform.OS === 'ios';
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack
        screenOptions={{
          headerLargeTitle: ios,
          headerTransparent: ios,
          headerShadowVisible: false,
          headerLargeTitleShadowVisible: false,
          headerBackButtonDisplayMode: 'minimal',
          headerStyle: ios ? undefined : { backgroundColor: c.bg },
          headerTintColor: c.accent,
          headerTitleStyle: { color: c.ink },
          contentStyle: { backgroundColor: c.bg },
        }}>
        {children}
      </Stack>
      {!ACCESSORY ? (
        // iOS < 26: the content runs under the translucent tab bar (49 pt); Android stops above it
        <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: ios ? insets.bottom + 49 + 8 : 8 }}>
          <MiniPlayer floating />
        </View>
      ) : null}
    </View>
  );
}
