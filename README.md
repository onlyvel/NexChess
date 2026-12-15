# NexChess

A native Android chess analysis application, built with Kotlin and Jetpack Compose.

[![Android build](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml/badge.svg)](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml)

**Current stage: Phase 1.** Stockfish 19 runs on the device, fully offline.

## What works now

- Interactive board with full legal move validation, including castling, en passant,
  promotion, check, checkmate, stalemate and the draw rules
- Move list in algebraic notation, undo, reset and board flip
- FEN import (validated) and copy
- Dark, light and system themes; board display settings are saved
- Animated piece movement
- Portrait and landscape layouts, with a side navigation rail in landscape
- Home, Chessboard, Analysis, History and Settings screens

- Offline Stockfish 19 analysis: best move, evaluation, depth, mate scores,
  Multi-PV lines and arrows on the board, following the position as it changes
- Settings for depth, number of lines and thinking time
- Floating analysis window (Settings, "Floating analysis"): a compact or expanded window
  over other apps showing the engine's best move, evaluation, depth and forced-mate
  information, with green best-move and yellow alternative arrows on an expanded board.
  It analyses only the NexChess board or a FEN you type on the Analysis screen. It does
  not read the screen or other apps, and never starts by itself.

### Permissions

Requested only when you turn Floating analysis on: `SYSTEM_ALERT_WINDOW` (display over
other apps, granted in system settings after an explanation), `FOREGROUND_SERVICE` and
`FOREGROUND_SERVICE_SPECIAL_USE` (the window runs as a foreground service with a
notification offering Open and Stop) and `POST_NOTIFICATIONS` (Android 13+, so that
notification is visible). The app has no internet permission.

## Not implemented yet

Safe move evaluation, threat detection, saved history and screenshot import. The current game is held in memory and is lost when Android ends
the app process.

## Install and try the engine

1. Download and install the APK (below). Allow roughly 250 MB of free space.
2. Open **Analysis** and tap **Start analysis**. The first start copies the neural
   network out of the APK, which takes a few seconds.
3. To check mate detection, open **Board**, tap **Load FEN** and paste
   `6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1`. The analysis should show `M1` and `Ra8#`.
4. Turn on aeroplane mode to confirm it works offline. The app has no internet permission.

## Get the APK

Open the [Actions tab](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml),
select a successful run and download `nexchess-debug-apk` under **Artifacts** (sign-in
required). The download is `app-debug.apk` itself — there is no ZIP to extract — so it
installs directly on Android 10 (API 29) or newer.

CI signs every APK with `apksigner` from the Android build-tools (`scripts/sign-apk.sh`):
zipalign, then `apksigner sign`, then `apksigner verify --print-certs`. Without a keystore
in the repository secrets the script generates a fresh debug key per run, so uninstall an
older build before installing a newer one. Set `NEXCHESS_KEYSTORE_BASE64`,
`NEXCHESS_KEYSTORE_PASSWORD`, `NEXCHESS_KEY_ALIAS` and `NEXCHESS_KEY_PASSWORD` as secrets
to sign with your own key instead, which is what you need to update an installed build.

Each run also uploads `ui-screenshots`: the main screens rendered on the JVM with
Robolectric at several sizes. They help review layout but do not replace a device test.

## Build locally

Requires JDK 17+, the Android SDK with platform 36, NDK 28.2.13676358, `make`, `bash`
and `curl`, on Linux, macOS or WSL. The first build downloads the neural network.

```bash
git clone --recurse-submodules https://github.com/kaeldev55/NexChess
./gradlew :app:assembleDebug                      # app/build/outputs/apk/debug/
./gradlew :domain:test :engine:test :app:testDebugUnitTest :app:lintDebug
./gradlew :app:connectedDebugAndroidTest          # on a device or emulator
```

`assembleDebug` already signs with the debug key. To sign the built APK explicitly with
the same tool CI uses, and to check the result:

```bash
scripts/sign-apk.sh app/build/outputs/apk/debug/app-debug.apk
```

The real-engine tests in `:engine` run when `STOCKFISH_PATH` and `STOCKFISH_NET`
point to a Stockfish built for your machine and its network file.

## Architecture

Clean Architecture with MVVM. Dependencies point inwards: `app` depends on `engine` and
`domain`, `engine` depends on `domain`, and `domain` is plain Kotlin that cannot import Android.

```
domain/                       Pure Kotlin (JVM)
  chess/                      Position, FEN, legal moves, SAN, game status
  position/                   The game currently on the board
  engine/                     ChessEngine contract and analysis models
  analysis/                   AnalysisController: search follows the board
  history/                    HistoryRepository contract
  overlay/                    floating window controller, placement and layout
  settings/                   User settings contract
engine/                       Pure Kotlin (JVM): UCI parsing and process lifecycle
app/                          Android application
  data/                       Repository and controller implementations
  di/                         AppContainer (manual dependency injection)
  ui/<feature>/               Screen and ViewModel per feature
  ui/components/              Board, pieces, shared layout
  ui/theme/                   Colours, typography, shapes
  ui/navigation/              Bottom bar and navigation graph
```

State flows one way: repositories expose `Flow`, ViewModels expose `StateFlow`, and
Compose screens send events back.

## How the engine runs

`scripts/build-stockfish.sh` compiles the pinned Stockfish submodule with its own
Makefile for `arm64-v8a` (plain and dot product), `armeabi-v7a` and `x86_64`. Each
build is an executable packaged as `libstockfish*.so` and run as a child process
that speaks UCI over pipes. A separate process, not JNI, so that an engine failure
cannot crash the app. The neural network ships once in the assets.

One process and one search exist at a time. A search ends at the depth or time
limit, is cancelled when the position changes, and the engine is shut down when the
app leaves the foreground. Threads are half the CPU cores, at most four.

## Extension points

**History.** Implement `HistoryRepository` with Room and add save operations to the contract.

## Fair play

NexChess is for study, post-game review and other permitted analysis. Using engine help
during a live game against another person is cheating and breaks the rules of chess
platforms. Features such as the floating window must be designed around this.

## Licence

NexChess is licensed under the **GNU GPL, version 3** (`LICENSE`), as required for
distributing Stockfish with it. Whoever receives an APK is entitled to its source.
Third-party components are listed in `THIRD_PARTY.md`, and their notices are shown
in the app under Settings.
