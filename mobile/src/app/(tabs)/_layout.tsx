import { NativeTabs } from 'expo-router/native-tabs';

import { MiniPlayer } from '@/components/MiniPlayer';
import { ACCESSORY } from '@/components/TabStack';
import { playerState } from '@/lib/player';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

// iOS 26+: the mini player sits in the tab bar's bottom accessory (like Music). Elsewhere each tab's stack layout
// floats it above the tab bar (components/TabStack.tsx).

export default function TabsLayout() {
  const c = useColors();
  const playing = useStore(playerState, (s) => !!s.item);
  return (
    <NativeTabs tintColor={c.accent} minimizeBehavior="onScrollDown">
      {ACCESSORY && playing ? (
        <NativeTabs.BottomAccessory>
          <MiniPlayer />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="search">
        <NativeTabs.Trigger.Icon sf="magnifyingglass" md="search" />
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library">
        <NativeTabs.Trigger.Icon sf={{ default: 'books.vertical', selected: 'books.vertical.fill' }} md="video_library" />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} md="settings" />
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
