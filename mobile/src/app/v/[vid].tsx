import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PlayerView } from '@/components/PlayerView';
import { VideoCard } from '@/components/VideoCard';
import { download, openChannel, shareVideo, toggleLater } from '@/lib/actions';
import { api, isOffline, type Card, type VideoDetail } from '@/lib/api';
import { cancelDownload, downloads, removeDownload } from '@/lib/downloads';
import { dateAgo, fmtDur, fmtViews, joinDot } from '@/lib/format';
import { play, playerState, seekTo, setMode, setQueue } from '@/lib/player';
import { settings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

type Params = { vid: string; title?: string; channel?: string; duration?: string };

function Action({ icon, label, onPress, active, busy }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; active?: boolean; busy?: boolean }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.action, { backgroundColor: active ? c.accentSoft : c.surface }, pressed && { opacity: 0.6 }]}>
      {busy ? <ActivityIndicator size="small" color={c.accent} /> : <Ionicons name={icon} size={18} color={active ? c.accent : c.ink} />}
      <Text style={[styles.actionText, { color: active ? c.accent : c.ink }]}>{label}</Text>
    </Pressable>
  );
}

export default function Watch() {
  const c = useColors();
  const p = useLocalSearchParams<Params>();
  const vid = String(p.vid);
  const { width, height } = useWindowDimensions();
  const landscape = width > height;
  const scroll = useRef<ScrollViewInstance>(null);

  const [detail, setDetail] = useState<VideoDetail | null>(null);
  const [err, setErr] = useState<{ msg: string; offline: boolean } | null>(null);
  const [rating, setRating] = useState(0);
  const [later, setLater] = useState(false);
  const [more, setMore] = useState(false);

  const mode = useStore(playerState, (s) => s.mode);
  const nowVid = useStore(playerState, (s) => s.item?.vid ?? null);
  const advancedTo = useStore(playerState, (s) => s.advancedTo);
  const notice = useStore(playerState, (s) => s.notice);
  const dl = useStore(downloads, (s) => s.items[vid]?.status ?? null);
  const dlProgress = useStore(downloads, (s) => s.items[vid]?.progress ?? 0);
  const autoplayNext = useStore(settings, (s) => s.autoplayNext);

  const card: Card = {
    vid,
    title: detail?.title ?? p.title ?? null,
    channel: detail?.channel ?? p.channel ?? null,
    channel_id: detail?.channel_id ?? null,
    duration: detail?.duration ?? (p.duration ? Number(p.duration) : null),
    later,
  };

  // start playing this video (unless it is already the one playing, e.g. opened from the mini player)
  useEffect(() => {
    if (playerState.get().item?.vid !== vid) play(card);
    scroll.current?.scrollTo({ y: 0, animated: false });
    setDetail(null);
    setErr(null);
    setMore(false);
    let alive = true;
    api
      .video(vid)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        setRating(d.state.rating ?? 0);
        setLater(!!d.state.later);
        // resume where this profile stopped (on any device), unless the video is nearly finished
        const pos = d.state.pos ?? 0;
        const dur = d.state.dur ?? d.duration ?? 0;
        const st = playerState.get();
        if (st.item?.vid === vid && pos > 10 && (!dur || pos < dur - 20) && st.time < 5) seekTo(pos);
        if (st.item?.vid === vid) playerState.set({ item: { ...st.item, title: d.title, channel: d.channel, channel_id: d.channel_id, duration: d.duration } });
      })
      .catch((e) => alive && setErr({ msg: e?.message ?? String(e), offline: isOffline(e) }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vid]);

  // related videos are the up-next queue
  useEffect(() => {
    if (detail && nowVid === vid) setQueue(autoplayNext ? detail.related : []);
  }, [detail, nowVid, vid, autoplayNext]);

  // the player moved on by itself: follow it
  useEffect(() => {
    if (advancedTo && advancedTo !== vid && nowVid === advancedTo) {
      const it = playerState.get().item;
      router.setParams({ vid: advancedTo, title: it?.title ?? '', channel: it?.channel ?? '', duration: String(it?.duration ?? '') });
    }
  }, [advancedTo, nowVid, vid]);

  const rate = async (r: number) => {
    const next = rating === r ? 0 : r;
    setRating(next);
    Haptics.selectionAsync().catch(() => {});
    try {
      await api.setState(vid, { rating: next });
    } catch {
      setRating(rating);
    }
  };

  const openRelated = (r: Card) => {
    play(r);
    router.setParams({ vid: r.vid, title: r.title ?? '', channel: r.channel ?? '', duration: String(r.duration ?? '') });
  };

  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  if (landscape)
    return (
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <StatusBar hidden />
        <PlayerView fill onBack={back} />
      </View>
    );

  const meta = joinDot(fmtViews(detail?.views), dateAgo(detail?.upload_date), fmtDur(card.duration));
  const ev = detail?.eval;
  const quote = detail?.ht?.quote?.text;
  const hn = detail?.ht?.hn;

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <StatusBar style="light" />
      <SafeAreaView edges={['top']} style={{ backgroundColor: '#000' }}>
        <PlayerView onBack={back} />
      </SafeAreaView>
      {notice ? (
        <Pressable onPress={() => playerState.set({ notice: null })} style={[styles.notice, { backgroundColor: c.accentSoft }]}>
          <Text style={{ color: c.ink, flex: 1, fontSize: 13 }}>{notice}</Text>
          <Ionicons name="close" size={16} color={c.ink2} />
        </Pressable>
      ) : null}
      <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={styles.pad}>
          <Text style={[styles.title, { color: c.ink }]} selectable>
            {card.title || (detail ? vid : '')}
          </Text>
          {meta ? <Text style={[styles.meta, { color: c.ink3 }]}>{meta}</Text> : null}
        </View>

        {card.channel ? (
          <Pressable onPress={() => openChannel(card)} style={({ pressed }) => [styles.channel, pressed && { opacity: 0.6 }]}>
            <View style={[styles.avatar, { backgroundColor: c.accentSoft }]}>
              <Text style={{ color: c.accent, fontWeight: '700' }}>{card.channel.slice(0, 1).toUpperCase()}</Text>
            </View>
            <Text style={[styles.channelName, { color: c.ink }]} numberOfLines={1}>
              {card.channel}
            </Text>
            <Ionicons name="chevron-forward" size={16} color={c.ink3} />
          </Pressable>
        ) : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
          <Action icon={rating === 1 ? 'thumbs-up' : 'thumbs-up-outline'} label="Like" active={rating === 1} onPress={() => rate(1)} />
          <Action icon={rating === -1 ? 'thumbs-down' : 'thumbs-down-outline'} label="Dislike" active={rating === -1} onPress={() => rate(-1)} />
          <Action
            icon={later ? 'time' : 'time-outline'}
            label={later ? 'Saved' : 'Later'}
            active={later}
            onPress={() => {
              setLater(!later);
              toggleLater(card, !later);
            }}
          />
          <Action
            icon={dl === 'done' ? 'checkmark-circle' : 'arrow-down-circle-outline'}
            label={
              dl === 'done'
                ? 'Downloaded'
                : dl === 'preparing' || dl === 'downloading'
                  ? `${Math.round(dlProgress * 100)}%`
                  : dl === 'error' || dl === 'interrupted'
                    ? 'Retry download'
                    : 'Download'
            }
            busy={dl === 'preparing' || dl === 'downloading'}
            active={dl === 'done'}
            onPress={() => {
              if (dl === 'preparing' || dl === 'downloading') cancelDownload(vid);
              else if (dl === 'done') router.navigate({ pathname: '/library', params: { tab: 'downloads' } });
              else {
                if (dl) removeDownload(vid);
                download(card);
              }
            }}
          />
          <Action
            icon={mode === 'audio' ? 'videocam-outline' : 'headset-outline'}
            label={mode === 'audio' ? 'Video' : 'Listen'}
            active={mode === 'audio'}
            onPress={() => (nowVid === vid ? setMode(mode === 'audio' ? 'video' : 'audio') : play(card, { mode: 'audio' }))}
          />
          <Action icon="share-outline" label="Share" onPress={() => shareVideo(card)} />
        </ScrollView>

        {err && !detail ? (
          <Text style={[styles.pad, styles.body, { color: c.ink3 }]}>
            {err.offline ? 'Offline: details will load when you are back online.' : `Details did not load: ${err.msg}`}
          </Text>
        ) : !detail ? (
          <ActivityIndicator style={{ margin: 20 }} color={c.accent} />
        ) : null}

        {detail?.card?.summary || ev?.verdict ? (
          <Pressable onPress={() => setMore(!more)} style={[styles.box, { backgroundColor: c.surface }]}>
            {detail?.card?.summary ? (
              <Text style={[styles.body, { color: c.ink }]} numberOfLines={more ? undefined : 4}>
                {detail.card.summary}
              </Text>
            ) : null}
            {more && ev?.verdict ? (
              <Text style={[styles.body, { color: c.ink2, marginTop: 8 }]}>
                <Text style={{ fontWeight: '700' }}>Verdict: </Text>
                {ev.verdict}
                {ev.reasoning ? ` ${ev.reasoning}` : ''}
              </Text>
            ) : null}
            {more && hn?.mentions ? (
              <Text style={[styles.small, { color: c.ink3, marginTop: 8 }]}>
                Shared on Hacker News {hn.mentions} time{hn.mentions === 1 ? '' : 's'}
                {hn.first_year ? ` since ${hn.first_year}` : ''}
              </Text>
            ) : null}
            <Text style={[styles.small, { color: c.accent, marginTop: 6, fontWeight: '600' }]}>{more ? 'Less' : 'More'}</Text>
          </Pressable>
        ) : null}

        {ev?.highlights?.length ? (
          <View style={styles.pad}>
            <Text style={[styles.h2, { color: c.ink }]}>Highlights</Text>
            {ev.highlights.map((h) => (
              <Pressable
                key={`${h.t}-${h.note}`}
                onPress={() => (nowVid === vid ? seekTo(h.t) : play(card, { start: h.t }))}
                style={({ pressed }) => [styles.hl, pressed && { opacity: 0.6 }]}>
                <Text style={[styles.hlTime, { color: c.accent }]}>{fmtDur(h.t)}</Text>
                <Text style={[styles.body, { color: c.ink, flex: 1 }]}>{h.note}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {quote ? (
          <View style={[styles.box, { backgroundColor: c.surface, borderLeftColor: c.accent, borderLeftWidth: 3 }]}>
            <Text style={[styles.body, { color: c.ink2, fontStyle: 'italic' }]}>“{quote}”</Text>
            <Text style={[styles.small, { color: c.ink3, marginTop: 4 }]}>Hacker News{detail?.ht?.quote?.year ? `, ${detail.ht.quote.year}` : ''}</Text>
          </View>
        ) : null}

        {detail?.related?.length ? (
          <View style={{ marginTop: 8 }}>
            <Text style={[styles.h2, styles.pad, { color: c.ink }]}>Up next</Text>
            {detail.related.map((r) => (
              <VideoCard key={r.vid} item={r} variant="row" onPress={openRelated} />
            ))}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: 16 },
  title: { fontSize: 19, fontWeight: '700', lineHeight: 25, marginTop: 12 },
  meta: { fontSize: 13, marginTop: 4 },
  channel: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 10 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  channelName: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  actions: { gap: 8, paddingHorizontal: 16, paddingVertical: 6 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 36, borderRadius: 18 },
  actionText: { fontSize: 14, fontWeight: '600' },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 8 },
  box: { marginHorizontal: 16, marginTop: 12, padding: 12, borderRadius: 12 },
  body: { fontSize: 14, lineHeight: 20 },
  small: { fontSize: 12 },
  h2: { fontSize: 17, fontWeight: '700', marginTop: 18, marginBottom: 6 },
  hl: { flexDirection: 'row', gap: 12, paddingVertical: 7 },
  hlTime: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 48 },
});
