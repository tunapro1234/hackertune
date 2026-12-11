import { ActionSheetIOS, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { createStore, useStore } from '@/lib/store';
import { useColors } from '@/lib/theme';

export type SheetAction = { label: string; destructive?: boolean; onPress: () => void };

const sheet = createStore<{ title: string | null; actions: SheetAction[] | null }>({ title: null, actions: null });

/** iOS: the system action sheet. Android: a bottom sheet (ActionSheetHost in the root layout). */
export function showActions(title: string | null, actions: SheetAction[]) {
  if (Platform.OS === 'ios') {
    const labels = [...actions.map((a) => a.label), 'Cancel'];
    const destructiveButtonIndex = actions.map((a, i) => (a.destructive ? i : -1)).filter((i) => i >= 0);
    ActionSheetIOS.showActionSheetWithOptions(
      { title: title ?? undefined, options: labels, cancelButtonIndex: labels.length - 1, destructiveButtonIndex },
      (i) => {
        if (i < actions.length) actions[i].onPress();
      },
    );
    return;
  }
  sheet.set({ title, actions });
}

export function ActionSheetHost() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const actions = useStore(sheet, (s) => s.actions);
  const title = useStore(sheet, (s) => s.title);
  const close = () => sheet.set({ actions: null, title: null });
  return (
    <Modal visible={!!actions} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <Pressable style={styles.scrim} onPress={close} />
      <View style={[styles.sheet, { backgroundColor: c.elevated, paddingBottom: insets.bottom + 8 }]}>
        <View style={[styles.grip, { backgroundColor: c.line }]} />
        {title ? (
          <Text numberOfLines={2} style={[styles.title, { color: c.ink2 }]}>
            {title}
          </Text>
        ) : null}
        {(actions ?? []).map((a) => (
          <Pressable
            key={a.label}
            android_ripple={{ color: c.line }}
            style={styles.row}
            onPress={() => {
              close();
              setTimeout(a.onPress, 50);
            }}>
            <Text style={[styles.label, { color: a.destructive ? c.danger : c.ink }]}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, paddingTop: 8 },
  grip: { width: 36, height: 4, borderRadius: 2, alignSelf: 'center', marginBottom: 8 },
  title: { fontSize: 13, paddingHorizontal: 20, paddingVertical: 8 },
  row: { paddingHorizontal: 20, paddingVertical: 15 },
  label: { fontSize: 16 },
});
