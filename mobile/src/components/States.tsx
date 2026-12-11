import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useColors } from '@/lib/theme';

export function Loading({ label }: { label?: string }) {
  const c = useColors();
  return (
    <View style={styles.center}>
      <ActivityIndicator color={c.accent} />
      {label ? <Text style={[styles.sub, { color: c.ink3 }]}>{label}</Text> : null}
    </View>
  );
}

type Btn = { label: string; onPress: () => void };

export function Message({
  icon = 'alert-circle-outline',
  title,
  body,
  actions = [],
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  body?: string;
  actions?: Btn[];
}) {
  const c = useColors();
  return (
    <View style={styles.center}>
      <Ionicons name={icon} size={40} color={c.ink3} />
      <Text style={[styles.title, { color: c.ink }]}>{title}</Text>
      {body ? <Text style={[styles.sub, { color: c.ink3 }]}>{body}</Text> : null}
      <View style={styles.actions}>
        {actions.map((a, i) => (
          <Pressable
            key={a.label}
            onPress={a.onPress}
            style={({ pressed }) => [
              styles.btn,
              i === 0 ? { backgroundColor: c.accent } : { backgroundColor: c.surface },
              pressed && { opacity: 0.7 },
            ]}>
            <Text style={[styles.btnText, { color: i === 0 ? c.accentInk : c.ink }]}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8, minHeight: 280 },
  title: { fontSize: 17, fontWeight: '600', textAlign: 'center', marginTop: 4 },
  sub: { fontSize: 14, textAlign: 'center', lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 12, flexWrap: 'wrap', justifyContent: 'center' },
  btn: { paddingHorizontal: 18, paddingVertical: 10, borderRadius: 20 },
  btnText: { fontSize: 15, fontWeight: '600' },
});
