import type { ExpoConfig } from 'expo/config';

// Same ids as the WebView shells in ../ios and ../android by default, so this app arrives as an update of
// "HackerTune" in TestFlight (existing App Store record, certificate and profile) and installs over the Android
// shell when signed with the same key. Set HT_APP_ID=xyz.tunapro.hackertune.native to install both side by side
// (iOS then needs its own App ID, App Store record and provisioning profile).
const APP_ID = process.env.HT_APP_ID || 'xyz.tunapro.hackertune';
// Build number: CI passes a number above the shell's builds (see mobile/README.md).
const BUILD = Math.max(1, Number(process.env.HT_BUILD_NUMBER || 1));

const config: ExpoConfig = {
  name: 'HackerTune',
  slug: 'hackertune',
  scheme: 'hackertune',
  version: '2.0.0',
  orientation: 'default',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  backgroundColor: '#0d0d10',
  ios: {
    bundleIdentifier: APP_ID,
    buildNumber: String(BUILD),
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      UIBackgroundModes: ['audio'],
      NSCameraUsageDescription: 'Scan the sync QR code from HackerTune on another device.',
    },
  },
  android: {
    package: APP_ID,
    versionCode: 100 + BUILD,
    adaptiveIcon: {
      backgroundColor: '#14796f',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: true,
    // Links to the site open the app (Android asks once; no assetlinks.json on the server, so no autoVerify).
    intentFilters: [
      {
        action: 'VIEW',
        category: ['BROWSABLE', 'DEFAULT'],
        data: [
          { scheme: 'https', host: 'ht.tunapro.xyz', pathPrefix: '/s/' },
          { scheme: 'https', host: 'ht.tunapro.xyz', pathPrefix: '/v/' },
          { scheme: 'https', host: 'ht.tunapro.xyz', pathPrefix: '/c/' },
        ],
      },
    ],
  },
  web: { favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    ['expo-video', { supportsBackgroundPlayback: true, supportsPictureInPicture: true }],
    [
      'expo-camera',
      {
        cameraPermission: 'Scan the sync QR code from HackerTune on another device.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: true,
      },
    ],
    'expo-secure-store',
    'expo-image',
    './plugins/withReleaseSigning',
  ],
  experiments: { typedRoutes: true },
  extra: { serverUrl: 'https://ht.tunapro.xyz' },
};

export default config;
