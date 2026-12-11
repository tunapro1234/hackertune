import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { urls } from '@/lib/api';
import { localThumb } from '@/lib/downloads';
import { playerState, stop, toggle } from '@/lib/player';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

/** What's playing, above the tab bar. Tap to open the watch page. */
export function MiniPlayer({ floating }: { floating?: boolean }) {
  const c = useColors();
  const item = useStore(playerState, (s) => s.item);
  const playing = useStore(playerState, (s) => s.playing);
  const frac = useStore(playerState, (s) => (s.duration ? Math.round((s.time / s.duration) * 200) / 200 : 0));
  const busy = useStore(playerState, (s) => s.status === 'loading' || s.status === 'preparing');
  if (!item) return null;
  const open = () =>
    router.push({
      pathname: '/v/[vid]',
      params: { vid: item.vid, title: item.title ?? '', channel: item.channel ?? '', duration: String(item.duration ?? '') },
    });
  return (
    <View
      style={[
        styles.bar,
        floating && [styles.floating, { backgroundColor: c.elevated, borderColor: c.line }],
      ]}>
      <Pressable onPress={open} style={styles.main} accessibilityLabel="Open the player">
        <Image source={{ uri: localThumb(item.vid) || urls.thumb(item.vid) }} style={styles.thumb} contentFit="cover" recyclingKey={item.vid} />
        <View style={styles.text}>
          <Text numberOfLines={1} style={[styles.title, { color: c.ink }]}>
            {item.title || item.vid}
          </Text>
          <Text numberOfLines={1} style={[styles.sub, { color: c.ink3 }]}>
            {busy ? 'Loading…' : item.channel}
          </Text>
        </View>
      </Pressable>
      <Pressable onPress={toggle} hitSlop={8} style={styles.icon} accessibilityLabel={playing ? 'Pause' : 'Play'}>
        <Ionicons name={playing ? 'pause' : 'play'} size={24} color={c.ink} />
      </Pressable>
      <Pressable onPress={() => stop()} hitSlop={8} style={styles.icon} accessibilityLabel="Stop">
        <Ionicons name="close" size={22} color={c.ink2} />
      </Pressable>
      <View style={[styles.track, { backgroundColor: c.line }]} pointerEvents="none">
        <View style={{ width: `${frac * 100}%`, height: 2, backgroundColor: c.accent }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', paddingLeft: 10, paddingRight: 4, height: 56, overflow: 'hidden' },
  floating: {
    position: 'absolute',
    left: 8,
    right: 8,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  thumb: { width: 64, height: 36, borderRadius: 6, backgroundColor: '#222' },
  text: { flex: 1 },
  title: { fontSize: 14, fontWeight: '600' },
  sub: { fontSize: 12 },
  icon: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 },
});
