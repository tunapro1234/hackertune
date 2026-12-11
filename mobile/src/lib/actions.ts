import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Alert, Share } from 'react-native';

import { showActions, type SheetAction } from '@/components/ActionSheet';

import { api, urls, type Card } from './api';
import { blockedByCellular, cancelDownload, downloads, removeDownload, startDownload } from './downloads';
import { play } from './player';

export const channelRef = (c: Pick<Card, 'channel' | 'channel_id'>) =>
  c.channel_id ? c.channel_id : c.channel ? `name:${c.channel}` : null;

export function openChannel(c: Pick<Card, 'channel' | 'channel_id'>) {
  const ref = channelRef(c);
  if (ref) router.push({ pathname: '/c/[ref]', params: { ref } });
}

export function openVideo(c: Card) {
  router.push({
    pathname: '/v/[vid]',
    params: { vid: c.vid, title: c.title ?? '', channel: c.channel ?? '', duration: String(c.duration ?? '') },
  });
}

export async function download(card: Card) {
  if (await blockedByCellular()) {
    Alert.alert('You are on cellular data', 'Downloads over cellular are turned off in Settings.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Download anyway', onPress: () => startDownload(card) },
    ]);
    return;
  }
  Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  startDownload(card);
}

export function shareVideo(c: Card) {
  const url = urls.share(c.vid);
  Share.share({ message: c.title ? `${c.title}\n${url}` : url, url }).catch(() => {});
}

export async function toggleLater(c: Card, later: boolean) {
  try {
    await api.setState(c.vid, { later });
    Haptics.selectionAsync().catch(() => {});
  } catch (e: any) {
    Alert.alert('Could not update Watch later', e?.message ?? String(e));
  }
}

export function videoMenu(c: Card, opts: { onRemoved?: () => void; inHistory?: boolean; onLaterChange?: (v: boolean) => void } = {}) {
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
  const dl = downloads.get().items[c.vid];
  const actions: SheetAction[] = [
    { label: 'Listen (sound only)', onPress: () => play(c, { mode: 'audio' }) },
    {
      label: c.later ? 'Remove from Watch later' : 'Save to Watch later',
      onPress: () => {
        toggleLater(c, !c.later);
        opts.onLaterChange?.(!c.later);
      },
    },
    !dl || dl.status === 'error' || dl.status === 'interrupted'
      ? { label: 'Download', onPress: () => download(c) }
      : dl.status === 'done'
        ? { label: 'Remove download', destructive: true, onPress: () => removeDownload(c.vid) }
        : { label: 'Cancel download', destructive: true, onPress: () => cancelDownload(c.vid) },
  ];
  if (channelRef(c)) actions.push({ label: `Go to ${c.channel || 'channel'}`, onPress: () => openChannel(c) });
  actions.push({ label: 'Share', onPress: () => shareVideo(c) });
  if (opts.inHistory) {
    actions.push({
      label: 'Remove from history',
      destructive: true,
      onPress: async () => {
        try {
          await api.forget(c.vid);
          opts.onRemoved?.();
        } catch (e: any) {
          Alert.alert('Could not remove it', e?.message ?? String(e));
        }
      },
    });
  } else {
    actions.push({
      label: 'Not interested',
      destructive: true,
      onPress: async () => {
        try {
          await api.setState(c.vid, { hidden: true, rating: -1 });
          opts.onRemoved?.();
        } catch (e: any) {
          Alert.alert('Could not hide it', e?.message ?? String(e));
        }
      },
    });
  }
  showActions(c.title ?? null, actions);
}
