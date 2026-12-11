# HackerTune mobile app (iOS + Android)

A native app for HackerTune (ht.tunapro.xyz), built with Expo SDK 58 / React Native 0.88, TypeScript and Expo Router.
It replaces the WebView shells in `../ios` and `../android`. Those stay untouched; this app reuses their ids and
signing so it installs as an update of them.

> **Distribution: TestFlight (internal testers) and Android sideload only.** Apple rejects apps that download
> YouTube videos (App Review Guideline 5.2.3). Google Play does the same. Do not submit this app for App Store or
> Play review. TestFlight internal testing (up to 100 people from the team, no review) and installing the APK
> directly are fine.

## What it does

| Screen | |
|---|---|
| Home | The `/api/feed` feed: infinite scroll; pull to refresh gets a new seed |
| Watch (`/v/<id>`) | Native player: background audio, lock screen / Now Playing, Picture in Picture, hold for 2×, double-tap ±10 s, captions, speed, "sound only" mode, resume from the last position, highlights jump to their second, up-next autoplay |
| Search | Catalog search as you type, "Search YouTube" on request, paste a YouTube link to open it |
| Library | Watch later / Liked / History (the stop position is kept) / Downloads |
| Channel (`/c/<ref>`) | Avatar, banner, follow/unfollow, the channel's videos |
| Settings | Sync link (copy/share), use another profile, default speed, captions, autoplay, download over cellular, storage, server address |
| Sign in | Paste the sync link, type it, scan it as a QR code, open a `https://ht.tunapro.xyz/s/<token>` link, or "Start fresh" |

Long-press any video for Listen / Watch later / Download / Channel / Share / Not interested (or Remove from history).

### Identity

There are no accounts. The profile is the `yt_tok` token, the same one the web keeps in a cookie. The app stores it
in the Keychain/Keystore (expo-secure-store). It sends it as a `Cookie: yt_tok=…` header with
`credentials: 'omit'`, which turns off the native cookie jars, so only the signed-in profile is ever sent.

### Playback

All media comes from this server. The app never contacts a YouTube host: thumbnails go through `/api/img`, and
video and sound go through the existing `/api/audio/<id>.mp4|.m4a` stream proxy.

Sources, in order (`src/lib/player.ts`):

1. **Downloaded file**, if the video is saved on the phone.
2. **HLS** `/api/hls/<id>.m3u8`. The master playlist has separate video and audio renditions. Each media playlist
   is a list of byte ranges (EXT-X-BYTERANGE, version 7) into the proxied DASH fMP4 streams, read from their
   `sidx` box. Nothing is stored or transcoded: AVPlayer/ExoPlayer fetch the ranges through the proxy.
3. **Server mux** `/api/download/<id>.mp4`, a 720p mp4 made on the server, used if HLS fails twice.
4. **Sound only** `/api/audio/<id>.m4a`.

Watch progress is reported exactly like the web (`pos, dur, delta, hidden, mode, session` every 15 s and on
pause, end, background and video change). Progress recorded offline is queued in AsyncStorage and sent later.

### Downloads

1. `POST /api/download/<id>`: the server runs yt-dlp for 720p H.264 + AAC (itags 136/135/134 + 140), merges them
   with ffmpeg `-c copy` and `+faststart`, and checks both streams with ffprobe.
2. The app polls `GET /api/download/<id>` (status + progress), then fetches `GET /api/download/<id>.mp4`
   (Range-capable) with a background `URLSession` / download task. The thumbnail and captions are saved too.
3. Files live in the app's documents folder (`downloads/<id>.mp4|.jpg|.vtt`). Library → Downloads lists them
   with size and progress. Settings has "Delete all" and the cellular switch.

## Server side (`../app/download.py`)

The only server change: a FastAPI router, mounted in `app/web.py` with one import and one `include_router` line.

| Endpoint | |
|---|---|
| `POST /api/download/{id}` | Start (or join) the mux job. 404 if the video is not in the catalog, 413 if it is longer than 4 h |
| `GET /api/download/{id}` | `{status: none\|queued\|running\|merging\|ready\|error, progress, size?, url?, error?}` |
| `GET /api/download/{id}.mp4` | The muxed file (Range / 206). 404 with the status JSON if it is not ready |
| `GET /api/hls/{id}.m3u8` | HLS master playlist |
| `GET /api/hls/{id}/video.m3u8`, `/audio.m3u8` | Byte-range media playlists over `/api/audio/…` |

Cache: `var/dl/`. Files are kept until older than `YT_DL_MAX_AGE_H` (72) hours since last fetch, or until the
folder exceeds `YT_DL_MAX_GB` (6). Jobs refuse to start below `YT_DL_MIN_FREE_GB` (8) free. At most
`YT_DL_MAX_JOBS` (2) muxes run at once. The new routes are live after the next normal `yt-web` restart.

## Develop

```sh
cd mobile
npm ci
npm run typecheck          # tsc --noEmit
npm run export             # JS bundles for iOS + Android (checks that everything resolves)
npx expo prebuild --clean  # generates ios/ and android/ (git-ignored); needed for a native build
```

There is no Expo Go: background audio, PiP, the camera and background downloads need a development build
(`npx expo run:ios` on a Mac, `npx expo run:android` with the Android SDK, or the EAS `development` profile).

## Build and install

### iPhone (TestFlight)

The workflow `.github/workflows/mobile-ios.yml` uses the same secrets, certificate and profile as the shell's
`ios.yml` (see `../ios/README.md`). The bundle id is the same (`xyz.tunapro.hackertune`), so the build arrives as
HackerTune **2.0.0 (1000+run)** in the existing TestFlight app.

1. Push the branch: `git push origin <branch>`. The workflow is `workflow_dispatch` only, so it has to exist on
   the default branch to show up in the Actions tab. Either merge to `main` first, or run it on the branch with
   `gh workflow run mobile-ios.yml --ref <branch>` after `main` has the file.
2. Actions → `mobile-ios` → Run workflow. It runs `npm ci`, `tsc`, `expo prebuild` (which also runs CocoaPods),
   archives with the imported certificate and uploads with `altool`.
3. After 5-30 minutes of processing, the TestFlight app on the iPhone offers the update (same internal group as
   the shell).

Alternative with EAS (needs an Expo account and `eas login`, which this repo does not set up):
`npx eas-cli build -p ios --profile production`, then `npx eas-cli submit -p ios`.

### Android (APK sideload)

- **CI:** Actions → `mobile-android` → Run workflow, then download the `hackertune-native-<n>` artifact.
  With the `SIGNING_*` secrets it is signed like the shell and installs over it. Without them it is debug-signed:
  uninstall the shell first.
- **On a machine with the Android SDK:**
  ```sh
  cd mobile && npm ci
  npx expo prebuild -p android --clean --no-install
  cd android && ./gradlew assembleRelease     # app/build/outputs/apk/release/app-release.apk
  ```
  `plugins/withReleaseSigning.js` signs with `SIGNING_STORE_FILE`, `SIGNING_STORE_PASSWORD`,
  `SIGNING_KEY_ALIAS`, `SIGNING_KEY_PASSWORD`, or the properties file at `$CFV_KEYSTORE_PROPS` (default
  `/root/.config/cfv-phone/keystore/release.properties`, the same one the shell uses). Otherwise it falls back to
  the debug key.
- **Install:** copy the APK to the phone and open it (allow "install unknown apps" for the file manager or
  browser), or run `adb install -r app-release.apk`. On MIUI, set Battery saver → "No restrictions" for
  HackerTune so background audio is not killed.

`HT_APP_ID=xyz.tunapro.hackertune.native` builds a side-by-side copy instead. On iOS that needs its own App ID,
App Store record and profile.

## Not tested yet

Everything native has only been checked by `tsc`, `expo export` and `expo prebuild` on Linux. Nothing has run on a
device or simulator yet. To check on the first install:

- HLS byte-range playback on AVPlayer and ExoPlayer, and seeking far into a video. ffmpeg 6.1 mis-seeks these
  playlists, but plays them from the start. The mp4 fallback is there in case.
- Background audio with the screen locked, lock-screen controls, PiP, and autoplay of the next video while locked.
- Downloads continuing while the app is in the background, and resuming after the app is killed (an
  interrupted download shows "Tap to retry").
- NativeTabs (the iOS 26 bottom accessory mini player, and the floating mini player elsewhere), the QR scanner,
  and `https://ht.tunapro.xyz/s/…` links opening the app on Android.
- The web has no QR code for the sync link yet. Paste, the link and the scanner work, but something has to show
  the QR. A small addition to the web's About page would do it.
