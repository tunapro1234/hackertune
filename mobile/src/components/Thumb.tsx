import { Image } from 'expo-image';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { urls } from '@/lib/api';
import { localThumb } from '@/lib/downloads';
import { fmtDur } from '@/lib/format';
import { useColors } from '@/lib/theme';

type Props = {
  vid: string;
  duration?: number | null;
  /** watched fraction 0..1 */
  progress?: number | null;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  badge?: string | null;
};

export function Thumb({ vid, duration, progress, radius = 12, style, badge }: Props) {
  const c = useColors();
  const src = localThumb(vid) || urls.thumb(vid);
  return (
    <View style={[styles.box, { borderRadius: radius, backgroundColor: c.surface }, style]}>
      <Image
        source={{ uri: src }}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        transition={150}
        recyclingKey={vid}
        cachePolicy="memory-disk"
      />
      {duration ? (
        <View style={styles.dur}>
          <Text style={styles.durText}>{fmtDur(duration)}</Text>
        </View>
      ) : null}
      {badge ? (
        <View style={[styles.badge, { backgroundColor: c.accent }]}>
          <Text style={[styles.durText, { color: c.accentInk }]}>{badge}</Text>
        </View>
      ) : null}
      {progress && progress > 0.01 ? (
        <View style={styles.track}>
          <View style={[styles.fill, { width: `${Math.min(100, progress * 100)}%`, backgroundColor: c.accent }]} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { aspectRatio: 16 / 9, overflow: 'hidden' },
  dur: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    backgroundColor: 'rgba(0,0,0,0.78)',
    borderRadius: 4,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  badge: { position: 'absolute', left: 6, bottom: 6, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  durText: { color: '#fff', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  track: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 3, backgroundColor: 'rgba(255,255,255,0.35)' },
  fill: { height: 3 },
});
