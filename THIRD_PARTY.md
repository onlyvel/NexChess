# Third-party components

## Android application

| Component | Version | Licence | Source |
|---|---|---|---|
| Stockfish | 19 (`edb0d9db6731067ec50ce619ff372b463bc4dd5d`) | GPL-3.0 | https://github.com/official-stockfish/Stockfish |
| Stockfish neural network | `nn-1a298aa575a0.nnue` | Distributed by the Stockfish project | https://github.com/official-stockfish/networks |
| Manrope | | SIL OFL 1.1 | `app/src/main/assets/licenses/` |
| JetBrains Mono | | SIL OFL 1.1 | `app/src/main/assets/licenses/` |

Stockfish is built from unmodified sources (the `third_party/Stockfish` submodule) by
`scripts/build-stockfish.sh`. NexChess is distributed under GPL-3.0; see `LICENSE`.
Anyone who receives an APK is entitled to the matching source, so publish the commit
that each distributed APK was built from.

## Web app (`web/`)

| Component | Version | Licence | Source | Files |
|---|---|---|---|---|
| Stockfish (WebAssembly build) | 19.0.2 | GPL-3.0 | https://github.com/nmrugg/stockfish.js | `web/engine/stockfish-19-lite-single.js`, `web/engine/stockfish-19-lite-single.wasm`, `web/engine/Stockfish-Copying.txt` |
| chess.js | 1.4.0 | BSD-2-Clause | https://github.com/jhlywa/chess.js | `web/vendor/chess.js` |

The web app runs the same Stockfish 19 as the Android app, compiled to WebAssembly by the
stockfish.js project (Nathan Rugg, who credits exoticorn, ddugovic, niklasf and hi-ogawa).
The **lite single-threaded** flavour is vendored: it carries a smaller neural network and
needs no `SharedArrayBuffer`, so it works from any static host with no cross-origin
isolation headers, and it is small enough (about 1.7 MB) to precache for offline use. Its
licence text ships next to it as `web/engine/Stockfish-Copying.txt`; the engine source for
this exact build is published at the URL above.

chess.js provides the legal move generator, FEN handling and algebraic notation. It is
vendored unmodified as an ES module. It is MIT/BSD-2-Clause and compatible with the
GPL-3.0 that covers the rest of NexChess.

`web/assets/icons/*.png` are generated from `web/tools/make-icons.mjs` and are part of
NexChess itself, not a third-party asset.
