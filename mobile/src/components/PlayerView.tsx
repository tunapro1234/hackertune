import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { VideoView } from 'expo-video';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';

import { urls } from '@/lib/api';
import { localThumb } from '@/lib/downloads';
import {
  captionAt,
  ensureCaptions,
  getPlayer,
  playerState,
  retry,
  seekBy,
  seekTo,
  setBoost,
  setMode,
  setPip,
  setRate,
  toggle,
} from '@/lib/player';
import { RATES, settings, updateSettings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

import { showActions } from './ActionSheet';
import { SeekBar } from './SeekBar';

const DOUBLE_MS = 300;

function Btn({ icon, onPress, size = 22, label }: { icon: keyof typeof Ionicons.glyphMap; onPress: () => void; size?: number; label: string }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityLabel={label} style={({ pressed }) => [styles.btn, pressed && { opacity: 0.5 }]}>
      <Ionicons name={icon} size={size} color="#fff" />
    </Pressable>
  );
}

export function PlayerView({ fill, onToggleFullscreen, onBack }: { fill?: boolean; onToggleFullscreen?: () => void; onBack?: () => void }) {
  const c = useColors();
  const player = getPlayer();
  const viewRef = useRef<VideoView>(null);
  const item = useStore(playerState, (s) => s.item);
  const status = useStore(playerState, (s) => s.status);
  const playing = useStore(playerState, (s) => s.playing);
  const time = useStore(playerState, (s) => s.time);
  const duration = useStore(playerState, (s) => s.duration);
  const buffered = useStore(playerState, (s) => s.buffered);
  const rate = useStore(playerState, (s) => s.rate);
  const boost = useStore(playerState, (s) => s.boost);
  const mode = useStore(playerState, (s) => s.mode);
  const error = useStore(playerState, (s) => s.error);
  const preparing = useStore(playerState, (s) => s.preparing);
  const captionsReady = useStore(playerState, (s) => s.captionsFor);
  const captionsOn = useStore(settings, (s) => s.captions);

  const [controls, setControls] = useState(true);
  const [scrubbing, setScrubbing] = useState(false);
  const [flash, setFlash] = useState<{ side: 'l' | 'r'; secs: number } | null>(null);
  const width = useRef(1);
  const lastTap = useRef<{ at: number; side: 'l' | 'r'; controlsBefore: boolean } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // auto-hide the controls while playing
  useEffect(() => {
    if (!controls || !playing || scrubbing) return;
    const t = setTimeout(() => setControls(false), 3200);
    return () => clearTimeout(t);
  }, [controls, playing, scrubbing, time > 0]);

  useEffect(() => {
    if (captionsOn) ensureCaptions();
  }, [captionsOn, item?.vid]);

  const onTap = (e: GestureResponderEvent) => {
    const side: 'l' | 'r' = e.nativeEvent.locationX < width.current / 2 ? 'l' : 'r';
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.at < DOUBLE_MS && prev.side === side) {
      // double (or continued) tap: seek ±10 s and undo the single tap's control toggle
      setControls(prev.controlsBefore);
      seekBy(side === 'l' ? -10 : 10);
      Haptics.selectionAsync().catch(() => {});
      setFlash((f) => ({ side, secs: f && f.side === side ? f.secs + 10 : 10 }));
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), 700);
      lastTap.current = { at: now, side, controlsBefore: prev.controlsBefore };
      return;
    }
    lastTap.current = { at: now, side, controlsBefore: controls };
    setControls((v) => !v);
  };

  const chooseRate = () =>
    showActions(
      'Playback speed',
      RATES.map((r) => ({
        label: `${r}×${r === rate ? '  ✓' : ''}`,
        onPress: () => {
          setRate(r);
          updateSettings({ rate: r });
        },
      })),
    );

  const caption = captionsOn && captionsReady === item?.vid ? captionAt(time) : '';
  const busy = status === 'loading' || status === 'preparing';
  const thumb = item ? localThumb(item.vid) || urls.thumb(item.vid) : undefined;

  return (
    <View
      style={[styles.root, fill ? styles.fill : styles.aspect]}
      onLayout={(e) => {
        width.current = e.nativeEvent.layout.width;
      }}>
      <VideoView
        ref={viewRef}
        player={player}
        style={StyleSheet.absoluteFill}
        nativeControls={false}
        contentFit="contain"
        allowsPictureInPicture
        startsPictureInPictureAutomatically={mode === 'video'}
        onPictureInPictureStart={() => setPip(true)}
        onPictureInPictureStop={() => setPip(false)}
      />
      {mode === 'audio' && thumb ? (
        <View style={StyleSheet.absoluteFill}>
          <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={Platform.OS === 'ios' ? 18 : 8} />
          <View style={[StyleSheet.absoluteFill, styles.audioCover]}>
            <Ionicons name="headset" size={30} color="#fff" />
            <Text style={styles.audioText}>Sound only</Text>
          </View>
        </View>
      ) : null}

      {/* gesture layer: tap = controls, double tap = ±10 s, hold = 2× */}
      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={onTap}
        delayLongPress={400}
        onLongPress={() => {
          if (!playing) return;
          setBoost(true);
          setControls(false);
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
        }}
        onPressOut={() => {
          if (playerState.get().boost) setBoost(false);
        }}
      />

      {flash ? (
        <View pointerEvents="none" style={[styles.flash, flash.side === 'l' ? { left: 0 } : { right: 0 }]}>
          <Ionicons name={flash.side === 'l' ? 'play-back' : 'play-forward'} size={22} color="#fff" />
          <Text style={styles.flashText}>{flash.secs} s</Text>
        </View>
      ) : null}
      {boost ? (
        <View pointerEvents="none" style={styles.boost}>
          <Text style={styles.boostText}>2× ▸▸</Text>
        </View>
      ) : null}
      {caption ? (
        <View pointerEvents="none" style={[styles.captionWrap, { bottom: controls ? 54 : 14 }]}>
          <Text style={styles.caption}>{caption}</Text>
        </View>
      ) : null}

      {busy && !error ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.center]}>
          <ActivityIndicator color="#fff" size="large" />
          {status === 'preparing' ? (
            <>
              <Text style={styles.note}>Preparing video on the server… {Math.round((preparing ?? 0) * 100)}%</Text>
              <Pressable onPress={() => setMode('audio')} style={styles.pill}>
                <Text style={styles.pillText}>Listen meanwhile</Text>
              </Pressable>
            </>
          ) : null}
        </View>
      ) : null}
      {error ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: 'rgba(0,0,0,0.7)' }]}>
          <Text style={styles.note}>{error}</Text>
          <Pressable onPress={retry} style={styles.pill}>
            <Text style={styles.pillText}>Try again</Text>
          </Pressable>
        </View>
      ) : null}

      {controls && !error ? (
        <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.overlay]}>
          <View style={styles.top} pointerEvents="box-none">
            {onBack ? <Btn icon="chevron-down" size={26} label="Close" onPress={onBack} /> : null}
            <Btn
              icon={mode === 'audio' ? 'videocam-outline' : 'headset-outline'}
              label={mode === 'audio' ? 'Show video' : 'Sound only'}
              onPress={() => setMode(mode === 'audio' ? 'video' : 'audio')}
            />
            <View style={{ flex: 1 }} pointerEvents="none" />
            <Btn
              icon={captionsOn ? 'chatbox-ellipses' : 'chatbox-ellipses-outline'}
              label="Captions"
              onPress={() => updateSettings({ captions: !captionsOn })}
            />
            <Pressable onPress={chooseRate} hitSlop={10} style={styles.btn} accessibilityLabel="Speed">
              <Text style={styles.rate}>{rate}×</Text>
            </Pressable>
            {mode === 'video' ? (
              <Btn icon="albums-outline" label="Picture in picture" onPress={() => viewRef.current?.startPictureInPicture().catch(() => {})} />
            ) : null}
            <Btn
              icon={fill ? 'contract' : 'expand'}
              label="Full screen"
              onPress={() => (onToggleFullscreen ? onToggleFullscreen() : viewRef.current?.enterFullscreen().catch(() => {}))}
            />
          </View>
          <View style={styles.middle} pointerEvents="box-none">
            <Btn icon="play-back" size={30} label="Back 10 seconds" onPress={() => seekBy(-10)} />
            <Pressable onPress={toggle} hitSlop={12} style={styles.playBtn} accessibilityLabel={playing ? 'Pause' : 'Play'}>
              <Ionicons name={playing ? 'pause' : 'play'} size={40} color="#fff" />
            </Pressable>
            <Btn icon="play-forward" size={30} label="Forward 10 seconds" onPress={() => seekBy(10)} />
          </View>
          <View style={styles.bottom}>
            <SeekBar time={time} duration={duration} buffered={buffered} color={c.accent} onSeek={seekTo} onScrubbing={setScrubbing} />
          </View>
        </View>
      ) : (
        <View pointerEvents="none" style={styles.miniTrack}>
          <View style={[styles.miniFill, { width: `${duration ? (time / duration) * 100 : 0}%`, backgroundColor: c.accent }]} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: '#000', overflow: 'hidden' },
  aspect: { width: '100%', aspectRatio: 16 / 9 },
  fill: { flex: 1 },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 },
  overlay: { backgroundColor: 'rgba(0,0,0,0.38)', justifyContent: 'space-between' },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6, paddingTop: 4 },
  middle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 44 },
  bottom: { paddingHorizontal: 12, paddingBottom: 2 },
  btn: { padding: 8, minWidth: 40, alignItems: 'center' },
  playBtn: { width: 64, height: 64, alignItems: 'center', justifyContent: 'center' },
  rate: { color: '#fff', fontSize: 15, fontWeight: '700' },
  note: { color: '#fff', fontSize: 14, textAlign: 'center' },
  pill: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 },
  pillText: { color: '#fff', fontWeight: '600' },
  flash: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: '38%',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.12)',
    gap: 4,
  },
  flashText: { color: '#fff', fontWeight: '700' },
  boost: { position: 'absolute', top: 10, alignSelf: 'center', backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  boostText: { color: '#fff', fontWeight: '700' },
  captionWrap: { position: 'absolute', left: 16, right: 16, alignItems: 'center' },
  caption: {
    color: '#fff',
    fontSize: 16,
    lineHeight: 21,
    textAlign: 'center',
    backgroundColor: 'rgba(0,0,0,0.72)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 4,
    overflow: 'hidden',
  },
  audioCover: { alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.45)', gap: 6 },
  audioText: { color: '#fff', fontWeight: '600' },
  miniTrack: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, backgroundColor: 'rgba(255,255,255,0.2)' },
  miniFill: { height: 2 },
});
