# HackerTune for Android

A thin native shell around https://ht.tunapro.xyz: one full-screen `WebView` (Kotlin, no AppCompat), the Android
counterpart of the iOS shell in `../ios`.

- Background audio: sound comes from the site's `<audio>` element. The shell never calls `WebView.onPause()` /
  `pauseTimers()`, keeps the renderer process important while invisible, and runs a `mediaPlayback` foreground
  service with a `MediaSession`, so playback continues with the screen off or the app in the background.
- Lock-screen / notification / headset controls (play-pause, -15 s, +30 s, next, close) drive the site's own
  Media Session handlers. No site change needed (see "Media Session bridge" below).
- Inline playback, autoplay without a tap, fullscreen video, Picture in Picture (16:9) when leaving the app on a
  watch page (`/v/...`) while something plays, or from fullscreen video.
- Persistent cookies (identity cookie survives restarts); third-party cookies allowed for the embedded player.
- Links to other sites open outside the app (YouTube links open the YouTube app if installed); the site and the
  embedded YouTube player hosts stay inside (same rules as iOS `LinkPolicy`).
- Back goes back in history, otherwise sends the app to the background (audio keeps playing).
- Offline / HTTP 5xx screen with retry; light/dark follows the system; edge-to-edge (Android 15) aware.
- User agent ends in ` HackerTuneApp/1.0`.

Package `xyz.tunapro.hackertune`, minSdk 28 (Android 9), targetSdk 35. No pull-to-refresh (unlike iOS), to avoid
fighting the page's own scrolling.

Layout: `app/src/main/java/xyz/tunapro/hackertune/` — `MainActivity.kt` (WebView, links, PiP, fullscreen),
`MediaBridge.kt` (JS shim + state), `PlaybackService.kt` (foreground service, MediaSession, notification),
`LinkPolicy.kt`.

## Media Session bridge

Android WebView does not surface `navigator.mediaSession` to the system (lock screen, notification, headset). At document start
(`WebViewCompat.addDocumentStartJavaScript`, only for the `https://ht.tunapro.xyz` / `yt.tunapro.xyz` origins) the
shell injects a small script that replaces `navigator.mediaSession` with a wrapper:

- `metadata`, `playbackState`, `setPositionState()` and `setActionHandler()` still reach the real object (if any), and are
  also posted to native code as JSON through `HTNative.postMessage` (`WebViewCompat.addWebMessageListener`,
  restricted to the same origins and the main frame, so the YouTube iframe cannot use it).
- `PlaybackService` mirrors that into a `MediaSessionCompat` + `MediaStyle` notification (artwork from
  `metadata.artwork[0]`), holds a partial wake lock and a Wi-Fi lock while playing.
- Native buttons call `window.__htMedia.act(action, {seekTime})`, which invokes the handler the page registered
  (falling back to `play()`/`pause()` on the first media element).
- The service starts when the page reports `playing` with metadata, stays in the foreground while paused (Android
  12+ forbids re-entering the foreground from the background) and ends on "Close", when the page clears its
  metadata, or when the task is swiped away.

Anything the page already does for iOS / Chrome (Media Session metadata + handlers) is enough.

## Build

Needs JDK 17+ and the Android SDK (platform 35, build-tools 35.0.1), via `ANDROID_HOME` or `local.properties`
(`sdk.dir=...`).

```sh
./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk
```

Signing is never in the repo. Provide either environment variables (CI secrets)
`SIGNING_STORE_FILE`, `SIGNING_STORE_PASSWORD`, `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`, or a properties file
(`storeFile`, `storePassword`, `keyAlias`, `keyPassword`) at `$CFV_KEYSTORE_PROPS`. Without either, the release
APK is unsigned. Updates only install over an existing copy when signed with the same key.

## Test on the device

1. Lock the phone, let a track end: does the next one start (same risk as noted in the iOS README)?
2. Lock-screen / notification buttons, headset button, a phone call interrupting playback.
3. MIUI: Settings → Apps → HackerTune → Battery saver → "No restrictions", otherwise MIUI may kill the service.
