import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Message } from '@/components/States';
import { signIn, tokenFrom } from '@/lib/auth';

/** Scan the sync link as a QR code (any QR app or page that encodes https://ht.tunapro.xyz/s/<token>). */
export default function Scan() {
  const [perm, ask] = useCameraPermissions();
  const done = useRef(false);

  if (!perm) return <View style={{ flex: 1, backgroundColor: '#000' }} />;
  if (!perm.granted)
    return (
      <Message
        icon="camera-outline"
        title="Camera access"
        body="HackerTune uses the camera only to read the QR code of your sync link."
        actions={[{ label: perm.canAskAgain ? 'Allow camera' : 'Close', onPress: perm.canAskAgain ? ask : () => router.back() }]}
      />
    );

  return (
    <View style={{ flex: 1, backgroundColor: '#000' }}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={async ({ data }) => {
          if (done.current) return;
          const tok = tokenFrom(data);
          if (!tok) return;
          done.current = true;
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          try {
            await signIn(tok);
            router.dismissAll();
            router.replace('/');
          } catch {
            done.current = false;
          }
        }}
      />
      <View pointerEvents="none" style={styles.frameWrap}>
        <View style={styles.frame} />
        <Text style={styles.hint}>Point at the QR code of your sync link</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  frameWrap: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', gap: 20 },
  frame: { width: 240, height: 240, borderRadius: 24, borderWidth: 3, borderColor: 'rgba(255,255,255,0.9)' },
  hint: { color: '#fff', fontSize: 15, fontWeight: '600', textShadowColor: '#000', textShadowRadius: 4 },
});
