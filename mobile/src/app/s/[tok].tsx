import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';

import { Loading, Message } from '@/components/States';
import { signIn, tokenFrom } from '@/lib/auth';

/** Opening a sync link (https://ht.tunapro.xyz/s/<token> or hackertune://s/<token>) signs the app in as that profile. */
export default function SyncLink() {
  const { tok } = useLocalSearchParams<{ tok: string }>();
  const [state, setState] = useState<'busy' | 'ok' | 'bad'>('busy');

  useEffect(() => {
    const t = tokenFrom(String(tok ?? ''));
    if (!t) return setState('bad');
    signIn(t).then(
      () => setState('ok'),
      () => setState('bad'),
    );
  }, [tok]);

  if (state === 'ok') return <Redirect href="/" />;
  if (state === 'bad') return <Message title="This sync link is not valid" actions={[{ label: 'OK', onPress: () => setState('ok') }]} />;
  return <Loading label="Signing in…" />;
}
