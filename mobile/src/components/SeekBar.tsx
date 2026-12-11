import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';

import { fmtDur } from '@/lib/format';

type Props = {
  time: number;
  duration: number;
  buffered?: number;
  color: string;
  onSeek: (t: number) => void;
  onScrubbing?: (active: boolean) => void;
  showTimes?: boolean;
};

/** Drag or tap anywhere on the bar; the thumb grows while scrubbing and the target time is shown. */
export function SeekBar({ time, duration, buffered = 0, color, onSeek, onScrubbing, showTimes = true }: Props) {
  const width = useRef(1);
  const [scrub, setScrub] = useState<number | null>(null);
  const latest = useRef({ duration, onSeek, onScrubbing });
  latest.current = { duration, onSeek, onScrubbing };

  const frac = (x: number) => Math.max(0, Math.min(1, x / width.current));
  const startX = useRef(0);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (e) => {
        latest.current.onScrubbing?.(true);
        startX.current = e.nativeEvent.locationX;
        setScrub(frac(startX.current));
      },
      // locationX is only reliable at the start; follow the finger with dx from there
      onPanResponderMove: (_e, g) => setScrub(frac(startX.current + g.dx)),
      onPanResponderRelease: (_e, g) => {
        const f = frac(startX.current + g.dx);
        setScrub(null);
        latest.current.onScrubbing?.(false);
        if (latest.current.duration) latest.current.onSeek(f * latest.current.duration);
      },
      onPanResponderTerminate: () => {
        setScrub(null);
        latest.current.onScrubbing?.(false);
      },
    }),
  ).current;

  const shown = scrub != null ? scrub : duration ? time / duration : 0;
  const buf = duration ? Math.min(1, buffered / duration) : 0;
  return (
    <View>
      {showTimes ? (
        <View style={styles.times}>
          <Text style={styles.time}>{fmtDur(scrub != null ? scrub * duration : time)}</Text>
          <Text style={styles.time}>{fmtDur(duration)}</Text>
        </View>
      ) : null}
      <View
        style={styles.hit}
        onLayout={(e) => {
          width.current = Math.max(1, e.nativeEvent.layout.width);
        }}
        {...pan.panHandlers}>
        <View style={styles.track} pointerEvents="none">
          <View style={[styles.buf, { width: `${buf * 100}%` }]} />
          <View style={[styles.fill, { width: `${shown * 100}%`, backgroundColor: color }]} />
        </View>
        <View
          pointerEvents="none"
          style={[
            styles.thumb,
            { left: `${shown * 100}%`, backgroundColor: color },
            scrub != null && { width: 18, height: 18, marginLeft: -9, top: 6 },
          ]}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  times: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 2 },
  time: { color: '#fff', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'], textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 3 },
  hit: { height: 30, justifyContent: 'center' },
  track: { height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' },
  buf: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: 'rgba(255,255,255,0.45)' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  thumb: { position: 'absolute', width: 12, height: 12, borderRadius: 9, marginLeft: -6, top: 9 },
});
