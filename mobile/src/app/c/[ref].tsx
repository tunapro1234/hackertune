import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Loading, Message } from '@/components/States';
import { VideoCard } from '@/components/VideoCard';
import { api, isOffline, proxied, type ChannelPage } from '@/lib/api';
import { useColors } from '@/lib/theme';

function fmtFollowers(n?: number | null) {
  if (!n) return '';
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M subscribers`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K subscribers`;
  return `${n} subscribers`;
}

export default function Channel() {
  const c = useColors();
  const { ref } = useLocalSearchParams<{ ref: string }>();
  const [page, setPage] = useState<ChannelPage | null>(null);
  const [error, setError] = useState<{ msg: string; offline: boolean } | null>(null);
  const [subbed, setSubbed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const d = await api.channel(String(ref));
      setPage(d);
      setSubbed(d.subscribed);
    } catch (e: any) {
      setError({ msg: e?.message ?? String(e), offline: isOffline(e) });
    }
  }, [ref]);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSub = async () => {
    const cid = page?.channel.channel_id;
    if (!cid || busy) return;
    setBusy(true);
    try {
      if (subbed) await api.unsubscribe(cid);
      else await api.subscribe(cid);
      setSubbed(!subbed);
      Haptics.selectionAsync().catch(() => {});
    } catch {
    } finally {
      setBusy(false);
    }
  };

  const ch = page?.channel;
  const name = ch?.name || (String(ref).startsWith('name:') ? String(ref).slice(5) : '');

  return (
    <>
      <Stack.Screen options={{ title: name }} />
      {!page && !error ? (
        <Loading />
      ) : !page && error ? (
        <Message
          icon={error.offline ? 'cloud-offline-outline' : 'alert-circle-outline'}
          title={error.offline ? 'You are offline' : 'This channel did not load'}
          body={error.offline ? undefined : error.msg}
          actions={[{ label: 'Try again', onPress: load }]}
        />
      ) : (
        <FlatList
          data={page!.items}
          keyExtractor={(x) => x.vid}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ paddingBottom: 40 }}
          ListHeaderComponent={
            <View>
              {proxied(ch?.banner) ? <Image source={{ uri: proxied(ch?.banner) }} style={styles.banner} contentFit="cover" /> : null}
              <View style={styles.head}>
                {proxied(ch?.avatar) ? (
                  <Image source={{ uri: proxied(ch?.avatar) }} style={styles.avatar} />
                ) : (
                  <View style={[styles.avatar, { backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center' }]}>
                    <Text style={{ color: c.accent, fontSize: 24, fontWeight: '700' }}>{name.slice(0, 1).toUpperCase()}</Text>
                  </View>
                )}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.name, { color: c.ink }]} numberOfLines={2}>
                    {name}
                    {ch?.verified ? ' ✓' : ''}
                  </Text>
                  <Text style={[styles.sub, { color: c.ink3 }]} numberOfLines={1}>
                    {[ch?.handle, fmtFollowers(ch?.followers)].filter(Boolean).join(' · ')}
                  </Text>
                  <Text style={[styles.sub, { color: c.ink3 }]}>
                    {page!.stats.listed} on HackerTune
                    {page!.stats.hn_videos ? ` · ${page!.stats.hn_videos} shared on HN` : ''}
                  </Text>
                </View>
              </View>
              {ch?.channel_id ? (
                <Pressable
                  onPress={toggleSub}
                  style={({ pressed }) => [
                    styles.subBtn,
                    { backgroundColor: subbed ? c.surface : c.accent },
                    (pressed || busy) && { opacity: 0.6 },
                  ]}>
                  <Text style={{ color: subbed ? c.ink : c.accentInk, fontWeight: '700' }}>{subbed ? 'Following' : 'Follow'}</Text>
                </Pressable>
              ) : null}
              {ch?.description ? (
                <Text style={[styles.desc, { color: c.ink2 }]} numberOfLines={3}>
                  {ch.description}
                </Text>
              ) : null}
            </View>
          }
          ListEmptyComponent={<Message icon="film-outline" title="No videos listed yet" />}
          renderItem={({ item }) => <VideoCard item={item} variant="row" />}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  banner: { width: '100%', aspectRatio: 6, backgroundColor: '#222' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 16 },
  avatar: { width: 64, height: 64, borderRadius: 32 },
  name: { fontSize: 20, fontWeight: '700' },
  sub: { fontSize: 13 },
  subBtn: { marginHorizontal: 16, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  desc: { fontSize: 13, lineHeight: 18, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4 },
});
