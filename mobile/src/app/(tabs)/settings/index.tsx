import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import Constants from 'expo-constants';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Pressable, ScrollView, Share, StyleSheet, Switch, Text, TextInput, View } from 'react-native';

import { showActions } from '@/components/ActionSheet';
import { LIST_BOTTOM } from '@/components/TabStack';
import { api, type Me } from '@/lib/api';
import { syncUrl } from '@/lib/auth';
import { downloads, downloadsSize, removeAllDownloads } from '@/lib/downloads';
import { fmtBytes } from '@/lib/format';
import { setRate } from '@/lib/player';
import { pendingProgressCount } from '@/lib/progress';
import { DEFAULT_SERVER, RATES, settings, updateSettings } from '@/lib/settings';
import { useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

function Section({ title, footer, children }: { title?: string; footer?: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={styles.section}>
      {title ? <Text style={[styles.sectionTitle, { color: c.ink3 }]}>{title}</Text> : null}
      <View style={[styles.group, { backgroundColor: c.surface }]}>{children}</View>
      {footer ? <Text style={[styles.footer, { color: c.ink3 }]}>{footer}</Text> : null}
    </View>
  );
}

function Row({
  label,
  value,
  onPress,
  right,
  danger,
  icon,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  right?: ReactNode;
  danger?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.row, { borderBottomColor: c.line }, pressed && onPress && { backgroundColor: c.line }]}>
      {icon ? <Ionicons name={icon} size={20} color={danger ? c.danger : c.accent} style={{ marginRight: 12 }} /> : null}
      <Text style={[styles.label, { color: danger ? c.danger : onPress && !value && !right ? c.accent : c.ink }]}>{label}</Text>
      {value ? (
        <Text style={[styles.value, { color: c.ink3 }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {right}
      {onPress && value ? <Ionicons name="chevron-forward" size={16} color={c.ink3} style={{ marginLeft: 4 }} /> : null}
    </Pressable>
  );
}

export default function SettingsScreen() {
  const c = useColors();
  const s = useStore(settings, (x) => x);
  const dlMap = useStore(downloads, (x) => x.items);
  const size = useMemo(() => downloadsSize(), [dlMap]);
  const count = Object.keys(dlMap).length;
  const [me, setMe] = useState<Me | null>(null);
  const [pending, setPending] = useState(0);
  const [server, setServer] = useState(s.serverUrl);
  const link = syncUrl() ?? '';

  useEffect(() => {
    api.me().then(setMe).catch(() => {});
    pendingProgressCount().then(setPending).catch(() => {});
  }, []);

  const copy = async () => {
    await Clipboard.setStringAsync(link);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    Alert.alert('Sync link copied', 'Open it on another device to use the same profile there.');
  };

  const switchAccount = () =>
    Alert.alert(
      'Use another profile?',
      'Keep your sync link first: without it this profile cannot be opened again on this phone. Downloads stay.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Copy link first', onPress: copy },
        { text: 'Continue', style: 'destructive', onPress: () => router.push('/login') },
      ],
    );

  const chooseRate = () =>
    showActions(
      'Default speed',
      RATES.map((r) => ({
        label: `${r}×${r === s.rate ? '  ✓' : ''}`,
        onPress: () => {
          updateSettings({ rate: r });
          setRate(r);
        },
      })),
    );

  const saveServer = () => {
    const v = server.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s/]+/.test(v)) {
      Alert.alert('Not a server address', 'It should look like https://ht.tunapro.xyz');
      setServer(s.serverUrl);
      return;
    }
    if (v !== s.serverUrl) updateSettings({ serverUrl: v });
  };

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ paddingBottom: LIST_BOTTOM }} keyboardDismissMode="on-drag">
      <Section
        title="Profile"
        footer="There are no passwords. This link is your profile: open it on the web or another phone to sync likes, history and Watch later.">
        <Row icon="link" label="Copy sync link" onPress={copy} />
        <Row icon="share-outline" label="Share sync link" onPress={() => Share.share({ message: link, url: link }).catch(() => {})} />
        {me ? <Row label="Follows" value={`${me.channels} channels · ${me.liked} liked · ${me.later} later`} /> : null}
        <Row icon="swap-horizontal" label="Use another profile" onPress={switchAccount} />
      </Section>

      <Section title="Playback">
        <Row label="Default speed" value={`${s.rate}×`} onPress={chooseRate} />
        <Row label="Captions" right={<Switch value={s.captions} onValueChange={(v) => updateSettings({ captions: v })} trackColor={{ true: c.accent }} />} />
        <Row
          label="Play the next video automatically"
          right={<Switch value={s.autoplayNext} onValueChange={(v) => updateSettings({ autoplayNext: v })} trackColor={{ true: c.accent }} />}
        />
      </Section>

      <Section
        title="Downloads"
        footer={pending ? `${pending} watch progress update${pending === 1 ? '' : 's'} recorded offline will be sent when you are back online.` : undefined}>
        <Row
          label="Download over cellular"
          right={<Switch value={s.cellularDownloads} onValueChange={(v) => updateSettings({ cellularDownloads: v })} trackColor={{ true: c.accent }} />}
        />
        <Row label="On this phone" value={`${count} video${count === 1 ? '' : 's'} · ${fmtBytes(size)}`} onPress={() => router.navigate({ pathname: '/library', params: { tab: 'downloads' } })} />
        {count ? (
          <Row
            icon="trash-outline"
            danger
            label="Delete all downloads"
            onPress={() =>
              Alert.alert('Delete all downloads?', 'They are removed from this phone only.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: removeAllDownloads },
              ])
            }
          />
        ) : null}
      </Section>

      <Section title="Server" footer="Only change this if you run your own HackerTune server.">
        <View style={[styles.row, { borderBottomColor: c.line }]}>
          <TextInput
            value={server}
            onChangeText={setServer}
            onEndEditing={saveServer}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            placeholder={DEFAULT_SERVER}
            placeholderTextColor={c.ink3}
            style={[styles.input, { color: c.ink }]}
          />
        </View>
        {s.serverUrl !== DEFAULT_SERVER ? (
          <Row
            label="Reset to default"
            onPress={() => {
              setServer(DEFAULT_SERVER);
              updateSettings({ serverUrl: DEFAULT_SERVER });
            }}
          />
        ) : null}
      </Section>

      <Text style={[styles.version, { color: c.ink3 }]}>
        HackerTune {Constants.expoConfig?.version ?? ''} · build {Constants.nativeBuildVersion ?? 'dev'}
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 22, paddingHorizontal: 16 },
  sectionTitle: { fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 6, marginLeft: 14 },
  group: { borderRadius: 12, overflow: 'hidden' },
  footer: { fontSize: 13, lineHeight: 18, marginTop: 6, marginHorizontal: 14 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  label: { fontSize: 16, flexShrink: 1 },
  value: { fontSize: 15, flex: 1, textAlign: 'right', marginLeft: 12 },
  input: { flex: 1, fontSize: 16, paddingVertical: 4 },
  version: { textAlign: 'center', fontSize: 12, marginTop: 28 },
});
