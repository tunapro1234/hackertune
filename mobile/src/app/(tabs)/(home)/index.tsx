import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';

import { Loading, Message } from '@/components/States';
import { LIST_BOTTOM } from '@/components/TabStack';
import { VideoCard } from '@/components/VideoCard';
import { api, isOffline, type Card } from '@/lib/api';
import { useColors } from '@/lib/theme';

const newSeed = () => String(Math.floor(Math.random() * 1e6));

export default function Home() {
  const c = useColors();
  const [items, setItems] = useState<Card[]>([]);
  const [more, setMore] = useState(true);
  const [error, setError] = useState<{ msg: string; offline: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const page = useRef(0);
  const seed = useRef(newSeed());
  const busy = useRef(false);

  const load = useCallback(async (reset: boolean) => {
    if (busy.current) return;
    busy.current = true;
    if (reset) {
      page.current = 0;
      seed.current = newSeed();
    }
    setLoading(true);
    try {
      const d = await api.feed(page.current, seed.current);
      setItems((prev) => {
        const base = reset ? [] : prev;
        const have = new Set(base.map((x) => x.vid));
        return [...base, ...d.items.filter((x) => !have.has(x.vid))];
      });
      setMore(d.more);
      setError(null);
      page.current += 1;
    } catch (e: any) {
      setError({ msg: e?.message ?? String(e), offline: isOffline(e) });
    } finally {
      busy.current = false;
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load(true);
  }, [load]);

  const remove = useCallback((vid: string) => setItems((xs) => xs.filter((x) => x.vid !== vid)), []);

  if (!items.length && loading) return <Loading label="Building your feed…" />;
  if (!items.length && error)
    return (
      <Message
        icon={error.offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
        title={error.offline ? 'You are offline' : 'The feed did not load'}
        body={error.offline ? 'Downloaded videos still play.' : error.msg}
        actions={[
          { label: 'Try again', onPress: () => load(true) },
          { label: 'Downloads', onPress: () => router.navigate({ pathname: '/library', params: { tab: 'downloads' } }) },
        ]}
      />
    );

  return (
    <FlatList
      data={items}
      keyExtractor={(x) => x.vid}
      renderItem={({ item }) => <VideoCard item={item} showWhy onRemoved={remove} />}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingTop: 8, paddingBottom: LIST_BOTTOM }}
      onEndReached={() => more && !error && load(false)}
      onEndReachedThreshold={1.5}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          tintColor={c.accent}
          colors={[c.accent]}
          onRefresh={() => {
            setRefreshing(true);
            load(true);
          }}
        />
      }
      ListFooterComponent={
        loading ? (
          <View style={{ padding: 24 }}>
            <ActivityIndicator color={c.accent} />
          </View>
        ) : undefined
      }
      windowSize={7}
      initialNumToRender={4}
    />
  );
}
