# NexChess

A native Android chess analysis application, built with Kotlin and Jetpack Compose.

[![Android build](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml/badge.svg)](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml)

**Current stage: Phase 1.** Stockfish 19 runs on the device, fully offline.

There is also a browser build of the same analyser in `web/` - an installable web app
that needs no APK and no signing. See [Web app (PWA)](#web-app-pwa-no-apk) below.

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
- Threat detection read from the chess rules rather than from the engine: the pieces the
  opponent can win material from now, whether a capture can be answered by a capture back
  and what the exchange wins, which pieces attack your king, and the opponent replies that
  would win material one move later. It is available before the first search result,
  because it never waits for the engine.
- A verdict for the move you played - Best, Excellent, Good, Book, Inaccuracy, Mistake or
  Blunder - from comparing the engine's evaluation of the position before it with the
  evaluation of the position it produced. A move is only judged when both searches reached
  the configured minimum depth.
- Arrows that carry the rest of the line: the continuation the engine expects after a
  recommended move is drawn as a faint trail, and every arrow and continuation move is
  checked against the legal moves of the position on the board.
- Floating analysis window (Settings, "Floating analysis"): a compact or expanded window
  over other apps showing the engine's best move, evaluation, depth, forced-mate
  information, the verdict for the move you last played and the threats in the position,
  with green best-move and yellow alternative arrows on an expanded board.
  It analyses only the NexChess board or a FEN you type on the Analysis screen. It does
  not read the screen or other apps, and never starts by itself.

### Permissions

Requested only when you turn Floating analysis on: `SYSTEM_ALERT_WINDOW` (display over
other apps, granted in system settings after an explanation), `FOREGROUND_SERVICE` and
`FOREGROUND_SERVICE_SPECIAL_USE` (the window runs as a foreground service with a
notification offering Open and Stop) and `POST_NOTIFICATIONS` (Android 13+, so that
notification is visible). The app has no internet permission.

## Not implemented yet

Saved history and screenshot import. The current game is held in memory and is lost when
Android ends the app process, and the move review of the current game goes with it. The
move quality thresholds are stored and honoured, but there is no settings control for them
yet; they are written through `SettingsRepository.setMoveQualityThresholds`.

## Install and try the engine

1. Download and install the APK (below). Allow roughly 250 MB of free space.
2. Open **Analysis** and tap **Start analysis**. The first start copies the neural
   network out of the APK, which takes a few seconds.
3. To check mate detection, open **Board**, tap **Load FEN** and paste
   `6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1`. The analysis should show `M1` and `Ra8#`.
4. Turn on aeroplane mode to confirm it works offline. The app has no internet permission.

## Get the APK

Open the [Actions tab](https://github.com/kaeldev55/NexChess/actions/workflows/android-build.yml),
select a successful run and download `app-debug.apk` under **Artifacts** (sign-in
required). The download is the APK itself — there is no ZIP to extract — so it installs
directly on Android 9 (API 28) or newer.

CI signs every APK with `apksigner` from the Android build-tools (`scripts/sign-apk.sh`):
zipalign, then `apksigner sign`, then `apksigner verify --print-certs`. The key is always
the standard Android debug key - alias `androiddebugkey`, password `android`, taken from
`$HOME/.android/debug.keystore` and generated there with those parameters when it is
missing - and the step fails if the APK comes out signed with anything else. No keystore
secret is read and no release key is used. A debug key is not the same certificate on every
machine, so uninstall an older build before installing a newer one.

Each run also uploads `ui-screenshots`: the main screens rendered on the JVM with
Robolectric at several sizes. They help review layout but do not replace a device test.

## Web app (PWA, no APK)

The same analysis is also available as an installable web app in `web/`, for when
installing an APK is not possible or not wanted. Stockfish 19 still runs on the device -
the WebAssembly build, inside a Web Worker - so it works offline. The analysis features
come with it: threat detection read from the chess rules, verdicts for the moves you play,
recommendation arrows with the continuation trail, and a compact/expanded analysis panel.

Three things differ from the Android app, and they are worth stating plainly:

- **The floating window is a panel inside the page**, not a window over other apps. A web
  page cannot draw over other applications, and `SYSTEM_ALERT_WINDOW` has no browser
  equivalent; `web/js/floating.js` keeps the content and the compact/expanded modes.
- **It has to be served over HTTPS** (or `localhost`) for the service worker to register
  and the app to be installable. A copy opened from `file://` runs but never installs or
  caches, so it will not work offline.
- The engine is the **lite single-threaded** WebAssembly build, about 1.8 MB, rather than
  the full neural network. The full browser build is roughly 99 MB, which is impractical to
  precache; the lite single-threaded build also needs no cross-origin isolation headers,
  so it runs from any static host.

It needs Node 20 or newer and nothing else:

```bash
cd web
npm install
npm run serve      # http://localhost:8080
```

On Android, open that address in Chrome, then menu - **Add to Home screen**. `web/README.md`
documents the tests, the build, and every hosting option.

**GitHub Pages is not available for this repository.** It is private and the account is on
the Free plan, so enabling it is refused with HTTP 422 ("Your current plan does not support
GitHub Pages for this repository"). The **Web PWA** workflow therefore always builds the
site and uploads the finished `dist/` directory as an artifact, and its Pages job stays
behind the repository variable `NEXCHESS_PAGES_ENABLED` until the repository is made
public, the plan is upgraded, or another static host is used. `web/README.md` lists those
options and how to turn publishing on.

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

## Move review and threats

`ThreatReport` reads the position with the same legal move generator the board uses, so
every line it produces is a chess fact about the position on the board: the pieces the
other side can capture right now, whether a capture can be answered by a capture back (and
what that exchange is worth), how many pieces attack the king, and the opponent replies
that win material one move later. It is not engine output and it does not wait for the
search, which is why the floating window can show it before the first result arrives. The
king is never listed as a piece that can be taken, a reply that only repeats a threat
already on the board is not presented as a new one, and a candidate move that is not legal
here is refused instead of being given invented threats.

`MoveClassifier` judges the move that produced the position now on the board by comparing
the mover's evaluation of the position before it with the evaluation of the position it
produced. The engine reports the second one from the side that is to move after the move,
so it is flipped back to the mover's point of view before the two are compared; a mate
score is kept as a mate instead of being turned into a number. The ladder lives in
`MoveQualityThresholds` - Best for the engine's own move, then Excellent (20 cp given away),
Good (50), Inaccuracy (100), Mistake (200), Blunder (more) - and is persisted, normalised
so an edited setting cannot invert it. A verdict is only produced when both searches
reached `minimumDepth` (12 by default), and the shallower of the two depths is stored with
the verdict as the evidence behind it.

The built-in `OpeningBook` knows four positions - the starting position, and the positions
after 1.e4, 1.d4 and 1.e4 e5 - and calls only moves it lists Book; every later move is
judged from the engine alone. `MoveReview` keeps the verdicts of the moves on the board in
memory and drops the ones for moves that are taken back or reset away.

Limits worth knowing: threat detection is one move deep, so a fork that needs a quiet move
first is not seen; the material values are the usual 1/3/3/5/9 approximations; the
decline-or-recapture test looks at one capture and one capture back rather than at longer
sequences; dangerous replies are reported at most three at a time, sorted by what they win;
and a verdict depends on how deep the two searches really went, which the window shows.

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
