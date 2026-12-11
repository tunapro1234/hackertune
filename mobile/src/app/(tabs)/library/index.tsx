import SegmentedControlBase, { type SegmentedControlProps } from '@react-native-segmented-control/segmented-control';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import { showActions } from '@/components/ActionSheet';
import { Loading, Message } from '@/components/States';
import { LIST_BOTTOM } from '@/components/TabStack';
import { Thumb } from '@/components/Thumb';
import { VideoCard } from '@/components/VideoCard';
import { openVideo } from '@/lib/actions';
import { api, isOffline, type Card } from '@/lib/api';
import { asCard, cancelDownload, downloads, downloadsSize, removeDownload, startDownload, type DlItem } from '@/lib/downloads';
import { fmtBytes, fmtDur, joinDot } from '@/lib/format';
import { play } from '@/lib/player';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

// the package's class typings predate React 19's JSX types; the component itself is fine
const SegmentedControl = SegmentedControlBase as unknown as React.ComponentType<SegmentedControlProps>;

const TABS = ['later', 'liked', 'history', 'downloads'] as const;
type Tab = (typeof TABS)[number];
const LABELS = ['Later', 'Liked', 'History', 'Downloads'];

export default function Library() {
  const c = useColors();
  const params = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>('later');
  useEffect(() => {
    if (params.tab && (TABS as readonly string[]).includes(params.tab)) setTab(params.tab as Tab);
  }, [params.tab]);

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      {tab === 'downloads' ? <Downloads header={<Tabs tab={tab} setTab={setTab} />} /> : <ServerList key={tab} kind={tab} header={<Tabs tab={tab} setTab={setTab} />} />}
    </View>
  );
}

function Tabs({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  return (
    <View style={styles.tabs}>
      <SegmentedControl values={LABELS} selectedIndex={TABS.indexOf(tab)} onChange={(e) => setTab(TABS[e.nativeEvent.selectedSegmentIndex])} />
    </View>
  );
}

function ServerList({ kind, header }: { kind: 'later' | 'liked' | 'history'; header: React.ReactElement }) {
  const c = useColors();
  const [items, setItems] = useState<Card[] | null>(null);
  const [error, setError] = useState<{ msg: string; offline: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.list(kind);
      setItems(d.items);
      setError(null);
    } catch (e: any) {
      setError({ msg: e?.message ?? String(e), offline: isOffline(e) });
    } finally {
      setRefreshing(false);
    }
  }, [kind]);

  // reload when the tab comes back into view (a video may have been saved or watched meanwhile)
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  const remove = useCallback((vid: string) => setItems((xs) => (xs ? xs.filter((x) => x.vid !== vid) : xs)), []);
  const empty =
    kind === 'later'
      ? { icon: 'time-outline' as const, title: 'Nothing saved for later', body: 'Long-press a video and choose “Save to Watch later”.' }
      : kind === 'liked'
        ? { icon: 'thumbs-up-outline' as const, title: 'No liked videos yet' }
        : { icon: 'refresh-outline' as const, title: 'No history yet', body: 'Videos you watch or listen to appear here with the second you stopped at.' };

  return (
    <FlatList
      data={items ?? []}
      keyExtractor={(x) => x.vid}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: LIST_BOTTOM, flexGrow: 1 }}
      ListHeaderComponent={header}
      renderItem={({ item }) => (
        <VideoCard
          item={item}
          variant="row"
          inHistory={kind === 'history'}
          onRemoved={remove}
          onPress={(card) => {
            // continue where you stopped
            const resume = item.pos && item.dur && item.pos < item.dur - 20 ? item.pos : undefined;
            if (resume) play(card, { start: resume });
            openVideo(card);
          }}
        />
      )}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.accent}
          colors={[c.accent]}
          onRefresh={() => {
            setRefreshing(true);
            load();
          }}
        />
      }
      ListEmptyComponent={
        items == null && !error ? (
          <Loading />
        ) : error ? (
          <Message
            icon={error.offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
            title={error.offline ? 'You are offline' : 'Could not load this list'}
            body={error.offline ? 'Your downloads still play.' : error.msg}
            actions={[{ label: 'Try again', onPress: load }]}
          />
        ) : (
          <Message {...empty} />
        )
      }
    />
  );
}

function Downloads({ header }: { header: React.ReactElement }) {
  const c = useColors();
  const map = useStore(downloads, (s) => s.items);
  const items = useMemo(() => Object.values(map).sort((a, b) => b.savedAt - a.savedAt), [map]);
  const size = useMemo(() => downloadsSize(), [map]);

  const menu = (it: DlItem) => {
    const acts = [];
    if (it.status === 'done') acts.push({ label: 'Play', onPress: () => openVideo(asCard(it)) });
    if (it.status === 'done') acts.push({ label: 'Listen (sound only)', onPress: () => play(asCard(it), { mode: 'audio' }) });
    if (it.status === 'error' || it.status === 'interrupted')
      acts.push({
        label: 'Try again',
        onPress: () => {
          removeDownload(it.vid);
          startDownload(asCard(it));
        },
      });
    acts.push(
      it.status === 'preparing' || it.status === 'downloading'
        ? { label: 'Cancel download', destructive: true, onPress: () => cancelDownload(it.vid) }
        : { label: 'Delete download', destructive: true, onPress: () => removeDownload(it.vid) },
    );
    showActions(it.title, acts);
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(x) => x.vid}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingBottom: LIST_BOTTOM, flexGrow: 1 }}
      ListHeaderComponent={
        <View>
          {header}
          {items.length ? (
            <Text style={[styles.note, { color: c.ink3 }]}>
              {items.length} video{items.length === 1 ? '' : 's'} · {fmtBytes(size)} on this phone
            </Text>
          ) : null}
        </View>
      }
      ListEmptyComponent={
        <Message
          icon="arrow-down-circle-outline"
          title="No downloads"
          body="Long-press a video, or use Download on the watch page, to keep it for offline viewing."
        />
      }
      renderItem={({ item: it }) => {
        const status =
          it.status === 'done'
            ? fmtBytes(it.bytes)
            : it.status === 'preparing'
              ? `Preparing on the server… ${Math.round(it.progress * 100)}%`
              : it.status === 'downloading'
                ? `Downloading… ${Math.round(it.progress * 100)}%${it.total ? ` of ${fmtBytes(it.total)}` : ''}`
                : it.status === 'interrupted'
                  ? 'Interrupted. Tap to retry'
                  : `Failed: ${it.error ?? 'unknown error'}`;
        return (
          <Pressable
            onPress={() => {
              if (it.status === 'done') openVideo(asCard(it));
              else if (it.status === 'error' || it.status === 'interrupted') {
                removeDownload(it.vid);
                startDownload(asCard(it));
              } else menu(it);
            }}
            onLongPress={() => menu(it)}
            style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
            <Thumb vid={it.vid} duration={it.duration} radius={8} style={{ width: 140 }} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text numberOfLines={2} style={[styles.title, { color: c.ink }]}>
                {it.title || it.vid}
              </Text>
              <Text numberOfLines={1} style={[styles.meta, { color: c.ink3 }]}>
                {joinDot(it.channel, fmtDur(it.duration))}
              </Text>
              <Text numberOfLines={2} style={[styles.meta, { color: it.status === 'error' ? c.danger : it.status === 'done' ? c.ink3 : c.accent }]}>
                {status}
              </Text>
              {it.status === 'preparing' || it.status === 'downloading' ? (
                <View style={[styles.bar, { backgroundColor: c.line }]}>
                  <View style={{ height: 3, width: `${Math.round(it.progress * 100)}%`, backgroundColor: c.accent }} />
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  tabs: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 10 },
  note: { fontSize: 13, paddingHorizontal: 16, paddingBottom: 8 },
  row: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 8 },
  title: { fontSize: 14, fontWeight: '600', lineHeight: 19 },
  meta: { fontSize: 12 },
  bar: { height: 3, borderRadius: 2, overflow: 'hidden', marginTop: 4 },
});
