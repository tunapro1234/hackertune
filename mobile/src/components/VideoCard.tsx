import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { openVideo, videoMenu } from '@/lib/actions';
import type { Card } from '@/lib/api';
import { downloads } from '@/lib/downloads';
import { dateAgo, fmtViews, joinDot } from '@/lib/format';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

import { Thumb } from './Thumb';

type Props = {
  item: Card;
  variant?: 'large' | 'row';
  showWhy?: boolean;
  inHistory?: boolean;
  onRemoved?: (vid: string) => void;
  onPress?: (c: Card) => void;
};

function DlBadge({ vid }: { vid: string }) {
  const st = useStore(downloads, (s) => s.items[vid]?.status);
  const p = useStore(downloads, (s) => s.items[vid]?.progress ?? 0);
  if (!st) return null;
  if (st === 'done') return '⤓ Saved';
  if (st === 'preparing') return `Preparing ${Math.round(p * 100)}%`;
  if (st === 'downloading') return `⤓ ${Math.round(p * 100)}%`;
  return null;
}

function VideoCardBase({ item, variant = 'large', showWhy, inHistory, onRemoved, onPress }: Props) {
  const c = useColors();
  const [later, setLater] = useState(!!item.later);
  const dlStatus = useStore(downloads, (s) => s.items[item.vid]?.status);
  const card = { ...item, later };
  const progress = item.pos && (item.dur || item.duration) ? item.pos / (item.dur || item.duration || 1) : null;
  const meta = joinDot(item.channel, fmtViews(item.views), dateAgo(item.upload_date));
  const press = () => (onPress ? onPress(card) : openVideo(card));
  const longPress = () => videoMenu(card, { inHistory, onRemoved: () => onRemoved?.(item.vid), onLaterChange: setLater });
  const badge = dlStatus ? <DlBadge vid={item.vid} /> : null;

  if (variant === 'row') {
    return (
      <Pressable
        onPress={press}
        onLongPress={longPress}
        delayLongPress={350}
        style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
        <Thumb vid={item.vid} duration={item.duration} progress={progress} radius={8} style={styles.rowThumb} />
        <View style={styles.rowText}>
          <Text numberOfLines={3} style={[styles.rowTitle, { color: c.ink }]}>
            {item.title || item.vid}
          </Text>
          <Text numberOfLines={1} style={[styles.meta, { color: c.ink3 }]}>
            {item.channel}
          </Text>
          {badge || later ? (
            <Text numberOfLines={1} style={[styles.meta, { color: c.accent }]}>
              {badge}
              {badge && later ? ' · ' : ''}
              {later ? 'Watch later' : ''}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <Pressable onPress={press} onLongPress={longPress} delayLongPress={350} style={({ pressed }) => [styles.large, pressed && { opacity: 0.85 }]}>
      <Thumb vid={item.vid} duration={item.duration} progress={progress} />
      <View style={styles.largeText}>
        <Text numberOfLines={2} style={[styles.title, { color: c.ink }]}>
          {item.title || item.vid}
        </Text>
        <Text numberOfLines={1} style={[styles.meta, { color: c.ink3 }]}>
          {meta}
        </Text>
        {showWhy && (item.pool_name || item.why) ? (
          <Text numberOfLines={1} style={[styles.why, { color: c.accent }]}>
            {item.pool_name || item.why}
          </Text>
        ) : null}
        {badge || later ? (
          <Text numberOfLines={1} style={[styles.meta, { color: c.accent }]}>
            {badge}
            {badge && later ? ' · ' : ''}
            {later ? 'Watch later' : ''}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

export const VideoCard = memo(VideoCardBase);

const styles = StyleSheet.create({
  large: { paddingHorizontal: 16, paddingBottom: 22 },
  largeText: { paddingTop: 10, gap: 3 },
  title: { fontSize: 16, fontWeight: '600', lineHeight: 21 },
  meta: { fontSize: 13 },
  why: { fontSize: 12, fontWeight: '500' },
  row: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 7, gap: 12 },
  rowThumb: { width: 160 },
  rowText: { flex: 1, gap: 3, paddingTop: 1 },
  rowTitle: { fontSize: 14, fontWeight: '600', lineHeight: 19 },
});
