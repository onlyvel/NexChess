/**
 * UCI client for the offline Stockfish 19 that ships with the web app.
 *
 * The engine runs in a Web Worker, so a long search never freezes the page, and it
 * speaks the same UCI protocol the Android app uses over pipes. The build is
 * `stockfish-19-lite-single.js`: single-threaded WebAssembly, so it needs no
 * `SharedArrayBuffer` and therefore no cross-origin isolation headers.
 *
 * See THIRD_PARTY.md for the Stockfish notice (GPL-3.0).
 */

export const ENGINE_URL = new URL('../engine/stockfish-19-lite-single.js', import.meta.url).href;

/** One `info` line, or null when the line is not an engine result. */
export function parseInfo(line) {
  if (!line.startsWith('info ')) return null;
  const tokens = line.split(/\s+/);
  let depth = null;
  let multiPv = 1;
  let score = null;
  let moves = [];
  let nodes = null;
  let nps = null;
  let time = null;
  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token === 'depth') depth = Number(tokens[(index += 1)]);
    else if (token === 'multipv') multiPv = Number(tokens[(index += 1)]);
    else if (token === 'nodes') nodes = Number(tokens[(index += 1)]);
    else if (token === 'nps') nps = Number(tokens[(index += 1)]);
    else if (token === 'time') time = Number(tokens[(index += 1)]);
    else if (token === 'score') {
      const kind = tokens[(index += 1)];
      const value = Number(tokens[(index += 1)]);
      if (kind === 'cp') score = { type: 'cp', value };
      else if (kind === 'mate') score = { type: 'mate', moves: value };
    } else if (token === 'pv') {
      moves = tokens.slice(index + 1);
      break;
    }
  }
  if (!score) return null;
  return { depth, multiPv, score, moves, nodes, nps, time };
}

export class UciEngine {
  constructor({ url = ENGINE_URL, onStatus = () => {} } = {}) {
    this.url = url;
    this.onStatus = onStatus;
    this.worker = null;
    this.ready = false;
    this.generation = 0;
    this.listeners = new Set();
    this.search = null;
  }

  _emit(line) {
    for (const listener of [...this.listeners]) listener(line);
  }

  _send(command) {
    if (this.worker) this.worker.postMessage(command);
  }

  /** Resolves with the first message line that satisfies `match`. */
  _once(match, timeoutMs = 120000) {
    return new Promise((resolve, reject) => {
      const listener = (line) => {
        if (match(line)) {
          this.listeners.delete(listener);
          resolve(line);
        }
      };
      this.listeners.add(listener);
      setTimeout(() => {
        this.listeners.delete(listener);
        reject(new Error(`Engine did not answer within ${timeoutMs} ms`));
      }, timeoutMs);
    });
  }

  async load() {
    if (this.worker) return this;
    this.onStatus('Memuat mesin Stockfish 19…', 'loading');
    const worker = new Worker(this.url);
    this.worker = worker;
    worker.onmessage = (event) => this._emit(String(event.data));
    worker.onerror = (event) => {
      this.ready = false;
      this.onStatus(`Mesin gagal dimuat: ${event.message || 'kesalahan tidak dikenal'}`, 'error');
    };
    const uciok = this._once((line) => line === 'uciok');
    this._send('uci');
    await uciok;
    this._send('setoption name UCI_AnalyseMode value true');
    this._send('setoption name Hash value 32');
    const readyok = this._once((line) => line === 'readyok');
    this._send('isready');
    await readyok;
    this.ready = true;
    this.onStatus('Mesin siap', 'ready');
    return this;
  }

  /** Forgets the game history the engine keeps for repetition detection. */
  newGame() {
    this._send('ucinewgame');
    this._send('isready');
  }

  /**
   * Searches one position. `startFen` plus `moves` is what the engine is given, so it
   * can see repetitions; `onUpdate` is called with every result line that arrives.
   * Resolves with `{ bestMove, lines }` when the engine reports `bestmove`.
   */
  async analyze({ startFen, moves = [], multiPv = 1, depth = null, moveTimeMs = null, onUpdate = () => {} }) {
    await this.load();
    this.stop();
    const generation = (this.generation += 1);
    const lines = new Map();

    const listener = (line) => {
      if (generation !== this.generation) return;
      const info = parseInfo(line);
      if (info && info.multiPv <= multiPv) {
        lines.set(info.multiPv, info);
        onUpdate([...lines.values()].sort((a, b) => a.multiPv - b.multiPv));
      }
    };
    this.listeners.add(listener);

    this._send(`setoption name MultiPV value ${multiPv}`);
    const position = moves.length ? `position fen ${startFen} moves ${moves.join(' ')}` : `position fen ${startFen}`;
    this._send(position);
    const go = [];
    if (moveTimeMs) go.push(`movetime ${moveTimeMs}`);
    if (depth) go.push(`depth ${depth}`);
    if (go.length === 0) go.push('depth 14');

    const done = this._once((line) => line.startsWith('bestmove'));
    this._send(`go ${go.join(' ')}`);
    const final = await done;
    this.listeners.delete(listener);
    if (generation !== this.generation) return { bestMove: null, lines: [], stale: true };
    const bestMove = final.split(/\s+/)[1];
    return {
      bestMove: bestMove && bestMove !== '(none)' ? bestMove : null,
      lines: [...lines.values()].sort((a, b) => a.multiPv - b.multiPv),
      stale: false,
    };
  }

  /** Asks the engine to stop; the running search still resolves with its `bestmove`. */
  stop() {
    this.generation += 1;
    if (this.worker && this.ready) this._send('stop');
  }

  quit() {
    this.generation += 1;
    if (this.worker) {
      try {
        this._send('quit');
        this.worker.terminate();
      } catch (error) {
        /* the worker is already gone */
      }
      this.worker = null;
      this.ready = false;
    }
  }
}
