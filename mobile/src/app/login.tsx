import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { auth, signIn, startFresh, tokenFrom } from '@/lib/auth';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

export default function Login() {
  const c = useColors();
  const signedIn = useStore(auth, (s) => !!s.token);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'link' | 'fresh' | null>(null);

  const done = () => router.replace('/');

  const use = async (value: string) => {
    const tok = tokenFrom(value);
    if (!tok) {
      Alert.alert('Not a sync link', 'Copy the sync link from HackerTune on the web (About page, or the bottom of the Algorithm page). It looks like https://ht.tunapro.xyz/s/…');
      return;
    }
    setBusy('link');
    try {
      await signIn(tok);
      done();
    } catch (e: any) {
      Alert.alert('Could not sign in', e?.message ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  const paste = async () => {
    const v = await Clipboard.getStringAsync();
    setText(v);
    if (tokenFrom(v)) use(v);
    else Alert.alert('Nothing to paste', 'The clipboard does not hold a HackerTune sync link.');
  };

  const fresh = async () => {
    setBusy('fresh');
    try {
      await startFresh();
      done();
    } catch (e: any) {
      Alert.alert('Could not reach the server', e?.message ?? String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
          {signedIn ? (
            <Pressable onPress={() => router.back()} style={styles.close} hitSlop={10} accessibilityLabel="Close">
              <Ionicons name="close" size={26} color={c.ink2} />
            </Pressable>
          ) : null}
          <Image source={require('../../assets/icon.png')} style={styles.logo} />
          <Text style={[styles.h1, { color: c.ink }]}>HackerTune</Text>
          <Text style={[styles.lead, { color: c.ink2 }]}>Talks and lectures Hacker News keeps sharing, picked for you.</Text>

          <View style={[styles.card, { backgroundColor: c.surface }]}>
            <Text style={[styles.cardTitle, { color: c.ink }]}>Already use HackerTune on the web?</Text>
            <Text style={[styles.cardBody, { color: c.ink3 }]}>Open its sync link here to bring your likes, history and Watch later.</Text>
            <Pressable onPress={paste} style={({ pressed }) => [styles.primary, { backgroundColor: c.accent }, pressed && { opacity: 0.8 }]}>
              {busy === 'link' ? <ActivityIndicator color={c.accentInk} /> : <Ionicons name="clipboard-outline" size={18} color={c.accentInk} />}
              <Text style={[styles.primaryText, { color: c.accentInk }]}>Paste sync link</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/scan')} style={({ pressed }) => [styles.secondary, { borderColor: c.line }, pressed && { opacity: 0.7 }]}>
              <Ionicons name="qr-code-outline" size={18} color={c.ink} />
              <Text style={[styles.secondaryText, { color: c.ink }]}>Scan a QR code</Text>
            </Pressable>
            <TextInput
              value={text}
              onChangeText={setText}
              onSubmitEditing={() => use(text)}
              placeholder="or type the link here"
              placeholderTextColor={c.ink3}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="go"
              style={[styles.input, { color: c.ink, borderColor: c.line }]}
            />
          </View>

          <Pressable onPress={fresh} style={({ pressed }) => [styles.fresh, pressed && { opacity: 0.6 }]} disabled={!!busy}>
            {busy === 'fresh' ? <ActivityIndicator color={c.accent} /> : null}
            <Text style={[styles.freshText, { color: c.accent }]}>New here? Start fresh</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 24, alignItems: 'stretch', gap: 12, flexGrow: 1, justifyContent: 'center' },
  close: { position: 'absolute', top: 8, right: 16, zIndex: 1 },
  logo: { width: 72, height: 72, borderRadius: 16, alignSelf: 'center' },
  h1: { fontSize: 28, fontWeight: '800', textAlign: 'center' },
  lead: { fontSize: 15, textAlign: 'center', lineHeight: 21, marginBottom: 12 },
  card: { borderRadius: 16, padding: 16, gap: 10 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  cardBody: { fontSize: 14, lineHeight: 19 },
  primary: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', height: 46, borderRadius: 23, marginTop: 4 },
  primaryText: { fontSize: 16, fontWeight: '700' },
  secondary: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', height: 46, borderRadius: 23, borderWidth: 1 },
  secondaryText: { fontSize: 16, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, height: 42, fontSize: 14 },
  fresh: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', padding: 14 },
  freshText: { fontSize: 15, fontWeight: '600' },
});
