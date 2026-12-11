import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Message } from '@/components/States';
import { LIST_BOTTOM } from '@/components/TabStack';
import { VideoCard } from '@/components/VideoCard';
import { openVideo } from '@/lib/actions';
import { api, videoIdFrom, type Card } from '@/lib/api';
import { useColors } from '@/lib/theme';

type Row =
  | { kind: 'header'; key: string; title: string }
  | { kind: 'video'; key: string; item: Card }
  | { kind: 'youtube'; key: string }
  | { kind: 'open'; key: string; vid: string };

export default function Search() {
  const c = useColors();
  const [q, setQ] = useState('');
  const [catalog, setCatalog] = useState<Card[] | null>(null);
  const [yt, setYt] = useState<Card[] | null>(null);
  const [busy, setBusy] = useState<'catalog' | 'youtube' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  // catalog search as you type (debounced); YouTube only on request (it costs the server a yt-dlp call)
  useEffect(() => {
    const query = q.trim();
    setYt(null);
    if (!query) {
      setCatalog(null);
      return;
    }
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setBusy('catalog');
      try {
        const d = await api.search(query);
        if (my === seq.current) {
          setCatalog(d.items);
          setError(null);
        }
      } catch (e: any) {
        if (my === seq.current) setError(e?.message ?? String(e));
      } finally {
        if (my === seq.current) setBusy(null);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q]);

  const searchYoutube = async () => {
    const my = seq.current;
    setBusy('youtube');
    try {
      const d = await api.searchYoutube(q.trim());
      if (my === seq.current) setYt(d.items);
    } catch (e: any) {
      if (my === seq.current) setError(e?.message ?? String(e));
    } finally {
      if (my === seq.current) setBusy(null);
    }
  };

  const rows: Row[] = [];
  const linked = q.trim() ? videoIdFrom(q) : null;
  if (linked) rows.push({ kind: 'open', key: 'open', vid: linked });
  const strong = (catalog ?? []).filter((x) => x.strong);
  const loose = (catalog ?? []).filter((x) => !x.strong);
  if (strong.length) {
    rows.push({ kind: 'header', key: 'h1', title: 'On HackerTune' });
    strong.forEach((x) => rows.push({ kind: 'video', key: 'c' + x.vid, item: x }));
  }
  if (yt) {
    rows.push({ kind: 'header', key: 'h3', title: 'From YouTube' });
    yt.forEach((x) => rows.push({ kind: 'video', key: 'y' + x.vid, item: x }));
  } else if (q.trim()) rows.push({ kind: 'youtube', key: 'yt' });
  if (loose.length) {
    rows.push({ kind: 'header', key: 'h2', title: 'Loosely related' });
    loose.slice(0, 15).forEach((x) => rows.push({ kind: 'video', key: 'l' + x.vid, item: x }));
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: 'Search videos or paste a link',
            autoCapitalize: 'none',
            hideWhenScrolling: false,
            onChangeText: (e) => setQ(e.nativeEvent.text),
            onSearchButtonPress: (e) => setQ(e.nativeEvent.text),
            onCancelButtonPress: () => setQ(''),
          },
        }}
      />
      <FlatList
        data={rows}
        keyExtractor={(r) => r.key}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: LIST_BOTTOM, flexGrow: 1 }}
        ListEmptyComponent={
          busy ? (
            <View style={{ padding: 32 }}>
              <ActivityIndicator color={c.accent} />
            </View>
          ) : error ? (
            <Message title="Search failed" body={error} />
          ) : q.trim() ? (
            <Message icon="search-outline" title="Nothing found" />
          ) : (
            <Message icon="search-outline" title="Search HackerTune" body="The curated catalog first, then YouTube if you ask. Paste a YouTube link to open it here." />
          )
        }
        renderItem={({ item: r }) => {
          if (r.kind === 'header')
            return <Text style={[styles.header, { color: c.ink2 }]}>{r.title}</Text>;
          if (r.kind === 'video') return <VideoCard item={r.item} variant="row" />;
          if (r.kind === 'open')
            return (
              <Pressable style={styles.action} onPress={() => openVideo({ vid: r.vid })}>
                <Ionicons name="play-circle" size={22} color={c.accent} />
                <Text style={[styles.actionText, { color: c.accent }]}>Open this video</Text>
              </Pressable>
            );
          return (
            <Pressable style={styles.action} onPress={searchYoutube} disabled={busy === 'youtube'}>
              {busy === 'youtube' ? <ActivityIndicator color={c.accent} /> : <Ionicons name="logo-youtube" size={20} color={c.accent} />}
              <Text style={[styles.actionText, { color: c.accent }]} numberOfLines={1}>
                Search YouTube for “{q.trim()}”
              </Text>
            </Pressable>
          );
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  header: { fontSize: 13, fontWeight: '600', textTransform: 'uppercase', letterSpacing: 0.4, paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 14 },
  actionText: { fontSize: 15, fontWeight: '600', flex: 1 },
});
