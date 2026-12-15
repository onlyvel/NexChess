/**
 * NexChess web app: wires the board, the engine, the analysis model and the panels.
 *
 * The app is the browser counterpart of the Android application. It keeps the same
 * behaviour: one search at a time, following the position on the board, verdicts only
 * when both searches were deep enough, threats read from the chess rules, and arrows
 * checked against the legal moves.
 */
import { Board } from './board.js';
import { UciEngine } from './engine.js';
import {
  DEFAULT_THRESHOLDS,
  MOVE_QUALITY_LABELS,
  assessMove,
  floatingModel,
  formatScore,
  isMistakeOrWorse,
  threatReport,
  vulnerableAfterMove,
  withDangerousReplies,
} from './analysis.js';
import {
  applyUci,
  isValidFen,
  kingSquare,
  legalMoves,
  positionKey,
  sanOf,
  statusOf,
} from './rules.js';
import { FloatingPanel } from './floating.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const PROMOTION_PIECES = [
  { uci: 'q', label: 'Menteri' },
  { uci: 'r', label: 'Benteng' },
  { uci: 'b', label: 'Uskup' },
  { uci: 'n', label: 'Kuda' },
];

function replay(startFen, moves) {
  let fen = startFen;
  for (const move of moves) {
    const next = applyUci(fen, move);
    if (!next) return startFen;
    fen = next;
  }
  return fen;
}

function sanList(startFen, moves) {
  const list = [];
  let fen = startFen;
  for (const move of moves) {
    const text = sanOf(fen, move);
    const next = applyUci(fen, move);
    if (!next) break;
    list.push(text ?? move);
    fen = next;
  }
  return list;
}

class NexChessApp {
  constructor(root) {
    this.root = root;
    this.board = new Board(root.querySelector('#board'), {
      onMove: (uci) => this.tryMove(uci),
      onSelect: (square) => this.updateLegalTargets(square),
    });
    this.engine = new UciEngine({ onStatus: (text, status) => this.setEngineStatus(text, status) });
    this.floating = new FloatingPanel({
      root: root.querySelector('#floating-panel'),
      onClose: () => this.toggleFloating(false),
      onReset: () => {},
    });

    this.state = {
      startFen: START_FEN,
      moves: [],
      fen: START_FEN,
      sanList: [],
      orientation: 'w',
      analysisOn: false,
      searching: false,
      engineStatus: 'Belum dimuat',
      engineState: 'idle',
      lines: [],
      bestMove: null,
      bestMoveSan: null,
      error: null,
      thresholds: { ...DEFAULT_THRESHOLDS },
      settings: { depth: 16, multiPv: 2, moveTimeSeconds: 1.5, useBook: true },
      review: [],
      threats: null,
      vulnerable: [],
      lastMove: null,
      results: new Map(),
      pending: null,
      promotion: null,
    };
    this.token = 0;
    this.deferred = 0;
    this.bindChrome();
    this.render();
    this.registerServiceWorker();
  }

  // -- chrome ---------------------------------------------------------------

  bindChrome() {
    const on = (selector, handler) => {
      const el = this.root.querySelector(selector);
      if (el) el.addEventListener('click', handler);
    };
    on('#action-analysis', () => this.toggleAnalysis());
    on('#action-undo', () => this.undo());
    on('#action-reset', () => this.reset());
    on('#action-flip', () => this.flip());
    on('#action-copy-fen', () => this.copyFen());
    on('#action-load-fen', () => this.root.querySelector('#fen-dialog')?.showModal());
    on('#fen-apply', () => this.applyFenFromDialog());
    on('#fen-cancel', () => this.root.querySelector('#fen-dialog')?.close());
    on('#action-float', () => this.toggleFloating(!this.floating.visible));

    const bindRange = (selector, key, scale = 1) => {
      const el = this.root.querySelector(selector);
      if (!el) return;
      el.value = String(this.state.settings[key]);
      const label = this.root.querySelector(`${selector}-value`);
      const show = () => {
        if (label) label.textContent = key === 'moveTimeSeconds' ? `${Number(el.value).toFixed(1)} s` : el.value;
      };
      show();
      el.addEventListener('input', () => {
        this.state.settings[key] = Number(el.value) * scale;
        show();
        if (this.state.analysisOn) this.runAnalysis();
      });
    };
    bindRange('#setting-depth', 'depth');
    bindRange('#setting-multipv', 'multiPv');
    bindRange('#setting-time', 'moveTimeSeconds');

    const minDepth = this.root.querySelector('#setting-mindepth');
    if (minDepth) {
      const label = this.root.querySelector('#setting-mindepth-value');
      const show = () => {
        if (label) label.textContent = minDepth.value;
      };
      show();
      minDepth.addEventListener('input', () => {
        this.state.thresholds.minimumDepth = Number(minDepth.value);
        show();
      });
    }

    const book = this.root.querySelector('#setting-book');
    if (book) {
      book.checked = this.state.settings.useBook;
      book.addEventListener('change', () => {
        this.state.settings.useBook = book.checked;
      });
    }

    const promotion = this.root.querySelector('#promotion-dialog');
    if (promotion) {
      promotion.addEventListener('click', (event) => {
        const button = event.target.closest('[data-promotion]');
        if (!button) return;
        promotion.close();
        const pending = this.state.promotion;
        this.state.promotion = null;
        if (pending) this.playMove(`${pending}${button.dataset.promotion}`);
      });
    }
  }

  setEngineStatus(text, status) {
    this.state.engineStatus = text;
    this.state.engineState = status;
    this.render();
  }

  async registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
    try {
      const registration = await navigator.serviceWorker.register('sw.js');
      this.state.serviceWorker = registration.scope;
      this.render();
    } catch (error) {
      this.state.serviceWorkerError = String(error && error.message);
      this.render();
    }
  }

  // -- game -----------------------------------------------------------------

  get status() {
    return statusOf(this.state.fen);
  }

  updateLegalTargets(square) {
    if (!square) {
      this.board.setLegalTargets(new Map());
      return;
    }
    const targets = new Map();
    for (const move of legalMoves(this.state.fen)) {
      if (move.from !== square) continue;
      const existing = targets.get(move.to);
      if (!existing || (move.promotion === 'q' && existing.promotion !== 'q')) targets.set(move.to, move);
    }
    this.board.setLegalTargets(targets);
  }

  tryMove(uci) {
    const from = uci.slice(0, 2);
    const to = uci.slice(2, 4);
    const options = legalMoves(this.state.fen).filter((move) => move.from === from && move.to === to);
    if (options.length === 0) return;
    if (options.some((move) => move.promotion)) {
      this.state.promotion = `${from}${to}`;
      this.board.clearSelection();
      this.root.querySelector('#promotion-dialog')?.showModal();
      return;
    }
    this.playMove(options[0].lan);
  }

  playMove(uci) {
    const beforeFen = this.state.fen;
    const snapshot = this.state.results.get(positionKey(beforeFen));
    const after = applyUci(beforeFen, uci);
    if (!after) return;
    const ply = this.state.moves.length;
    this.state.moves.push(uci);
    this.state.fen = after;
    this.state.sanList = sanList(this.state.startFen, this.state.moves);
    this.state.pending =
      snapshot && snapshot.score
        ? {
            ply,
            move: uci,
            san: sanOf(beforeFen, uci) ?? uci,
            beforeFen,
            beforeScore: snapshot.score,
            beforeDepth: snapshot.depth,
            bestMove: snapshot.bestMove,
          }
        : null;
    this.state.lastMove = null;
    this.board.clearSelection();
    this.board.setLastMove(uci.slice(0, 2), uci.slice(2, 4));
    this.resetResult();
    this.render();
    if (this.state.analysisOn) this.runAnalysis();
  }

  undo() {
    if (this.state.moves.length === 0) return;
    this.state.moves.pop();
    this.state.fen = replay(this.state.startFen, this.state.moves);
    this.state.sanList = sanList(this.state.startFen, this.state.moves);
    const plies = this.state.moves.length;
    this.state.review = this.state.review.filter((entry) => entry.ply < plies);
    this.state.pending = null;
    this.state.lastMove = this.state.review.at(-1) ?? null;
    const last = this.state.moves.at(-1);
    this.board.setLastMove(last ? last.slice(0, 2) : null, last ? last.slice(2, 4) : null);
    this.resetResult();
    this.render();
    if (this.state.analysisOn) this.runAnalysis();
  }

  reset() {
    this.state.startFen = START_FEN;
    this.state.moves = [];
    this.state.fen = START_FEN;
    this.state.sanList = [];
    this.state.review = [];
    this.state.pending = null;
    this.state.lastMove = null;
    this.state.results = new Map();
    this.board.setLastMove(null, null);
    this.engine.newGame();
    this.resetResult();
    this.render();
    if (this.state.analysisOn) this.runAnalysis();
  }

  flip() {
    this.state.orientation = this.state.orientation === 'w' ? 'b' : 'w';
    this.board.setOrientation(this.state.orientation);
    this.render();
  }

  copyFen() {
    const text = this.state.fen;
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).catch(() => {});
    const field = this.root.querySelector('#current-fen');
    if (field) field.textContent = text;
  }

  applyFenFromDialog() {
    const dialog = this.root.querySelector('#fen-dialog');
    const input = this.root.querySelector('#fen-input');
    const error = this.root.querySelector('#fen-error');
    const value = (input?.value ?? '').trim();
    if (!isValidFen(value)) {
      if (error) error.textContent = 'FEN tidak sah. Periksa kembali.';
      return;
    }
    if (error) error.textContent = '';
    this.state.startFen = value;
    this.state.moves = [];
    this.state.fen = value;
    this.state.sanList = [];
    this.state.review = [];
    this.state.pending = null;
    this.state.lastMove = null;
    this.state.results = new Map();
    this.board.setLastMove(null, null);
    this.engine.newGame();
    dialog?.close();
    this.resetResult();
    this.render();
    if (this.state.analysisOn) this.runAnalysis();
  }

  resetResult() {
    this.state.lines = [];
    this.state.bestMove = null;
    this.state.bestMoveSan = null;
    this.state.error = null;
    this.state.vulnerable = [];
    this.state.threats = threatReport(this.state.fen);
  }

  toggleAnalysis() {
    this.state.analysisOn = !this.state.analysisOn;
    if (!this.state.analysisOn) {
      this.engine.stop();
      this.token += 1;
      this.state.searching = false;
      this.board.setArrows([]);
      this.render();
      return;
    }
    this.runAnalysis();
  }

  toggleFloating(show) {
    if (show === false || (show === undefined && this.floating.visible)) {
      this.floating.hide();
    } else {
      this.floating.show();
      this.render();
    }
  }

  // -- engine ---------------------------------------------------------------

  async runAnalysis() {
    if (!this.state.analysisOn) return;
    const token = (this.token += 1);
    const fen = this.state.fen;
    const key = positionKey(fen);
    this.state.searching = true;
    this.state.error = null;
    this.state.threats = threatReport(fen);
    this.render();

    // The dangerous-reply scan walks every opponent move, so it runs after the frame.
    clearTimeout(this.deferred);
    this.deferred = setTimeout(() => {
      if (token !== this.token) return;
      this.state.threats = withDangerousReplies(this.state.threats);
      this.render();
    }, 0);

    try {
      const result = await this.engine.analyze({
        startFen: this.state.startFen,
        moves: this.state.moves,
        multiPv: this.state.settings.multiPv,
        depth: this.state.settings.depth,
        moveTimeMs: Math.round(this.state.settings.moveTimeSeconds * 1000),
        onUpdate: (lines) => {
          if (token !== this.token) return;
          this.applyLines(fen, lines);
          this.rememberResult(key);
          this.render();
        },
      });
      if (token !== this.token) return;
      this.applyLines(fen, result.lines);
      this.state.bestMove = result.bestMove;
      this.state.bestMoveSan = result.bestMove ? sanOf(fen, result.bestMove) : null;
      this.rememberResult(key);
      this.judgePending();
      if (result.bestMove) {
        this.state.vulnerable = vulnerableAfterMove(fen, result.bestMove);
      }
    } catch (error) {
      if (token === this.token) this.state.error = String(error?.message ?? error);
    }
    if (token === this.token) {
      this.state.searching = false;
      this.render();
    }
  }

  /**
   * Keeps the deepest evaluation seen so far for a position.
   *
   * A search only finishes when it reaches the configured depth or the think time runs
   * out. Remembering the position only at that point meant a move played while the engine
   * was still thinking was never reviewed at all: `playMove` finds nothing to compare the
   * move against, so the verdict is silently missing rather than withheld. Recording every
   * update keeps the deepest line for the position, so such a move is still judged from the
   * depth that had really been reached - and `classifyMove` still refuses a verdict when
   * that depth is below the configured minimum, because nothing is guessed.
   */
  rememberResult(key) {
    const top = this.state.lines.find((line) => line.multiPv === 1) ?? this.state.lines[0];
    if (!top?.score) return;
    const previous = this.state.results.get(key);
    if (previous && (previous.depth ?? -1) >= (top.depth ?? -1)) return;
    this.state.results.set(key, {
      score: top.score,
      depth: top.depth ?? null,
      bestMove: this.state.bestMove,
      lines: this.state.lines,
    });
  }

  applyLines(fen, lines) {
    this.state.lines = lines
      .slice()
      .sort((a, b) => a.multiPv - b.multiPv)
      .map((line) => ({
        multiPv: line.multiPv,
        depth: line.depth,
        score: line.score,
        moves: line.moves,
        san: sanList(fen, line.moves).slice(0, 10),
      }));
    const best = this.state.lines[0];
    if (best) {
      this.state.bestMove = best.moves[0];
      this.state.bestMoveSan = best.san[0];
    }
  }

  judgePending() {
    const pending = this.state.pending;
    if (!pending) return;
    const top = this.state.lines.find((line) => line.multiPv === 1);
    if (!top?.score) return;
    const assessment = assessMove(
      pending.ply,
      pending.beforeFen,
      {
        move: pending.move,
        san: pending.san,
        before: pending.beforeScore,
        beforeDepth: pending.beforeDepth,
        bestMove: pending.bestMove,
        after: top.score,
        afterDepth: top.depth,
      },
      this.state.thresholds,
      this.state.settings.useBook,
    );
    if (!assessment) return;
    this.state.review = [...this.state.review.filter((entry) => entry.ply !== assessment.ply), assessment].sort(
      (a, b) => a.ply - b.ply,
    );
    this.state.lastMove = assessment;
    this.state.pending = null;
  }

  // -- rendering ------------------------------------------------------------

  analysisSnapshot() {
    return {
      enabled: this.state.analysisOn,
      searching: this.state.searching,
      error: this.state.error,
      lines: this.state.lines,
      bestMove: this.state.bestMove,
      bestMoveSan: this.state.bestMoveSan,
      threats: this.state.threats,
      vulnerableAfterBest: this.state.vulnerable,
      lastMove: this.state.lastMove,
    };
  }

  render() {
    const status = this.status;
    this.board.setFen(this.state.fen);
    this.board.setCheckSquare(status.check ? kingSquare(this.state.fen, sideToMoveOf(this.state.fen)) : null);

    const model = floatingModel({
      fen: this.state.fen,
      over: status.over,
      gameStatus: status,
      analysis: this.analysisSnapshot(),
      showArrows: this.state.analysisOn,
      showAlternatives: this.state.settings.multiPv > 1,
    });
    if (model) {
      this.board.setArrows(model.arrows);
      this.board.setInteractive(!status.over);
      this.floating.update(model);
    }
    this.renderEval(model, status);
    this.renderLines();
    this.renderReview();
    this.renderThreats();
    this.renderStatus(status);
  }

  renderEval(model, status) {
    const score = this.root.querySelector('#eval-score');
    const depth = this.root.querySelector('#eval-depth');
    const verdict = this.root.querySelector('#eval-verdict');
    const bar = this.root.querySelector('#eval-bar-white');
    const side = sideToMoveOf(this.state.fen);
    if (score) score.textContent = model?.evalText ?? formatScore(this.state.lines[0]?.score, side) ?? '–';
    if (depth) depth.textContent = this.state.lines[0]?.depth ? `d${this.state.lines[0].depth}` : '';
    if (verdict) {
      verdict.textContent = status?.over ? (status.checkmate ? 'Skakmat' : 'Seri / selesai') : model ? verdictLabel(model.verdict) : '';
    }
    if (bar) bar.style.height = `${((model?.whiteShare ?? 0.5) * 100).toFixed(1)}%`;
  }

  renderLines() {
    const container = this.root.querySelector('#lines');
    if (!container) return;
    if (!this.state.lines.length) {
      container.innerHTML = '<p class="muted">Jalankan analisis untuk melihat variasi.</p>';
      return;
    }
    container.innerHTML = this.state.lines
      .map(
        (line) =>
          `<article class="line"><header><span class="rank">${line.multiPv}</span><span class="score">${formatScore(line.score, sideToMoveOf(this.state.fen)) ?? '–'}</span><span class="depth">d${line.depth ?? '–'}</span></header><p class="pv">${line.san.join(' ') || line.moves.join(' ')}</p></article>`,
      )
      .join('');
  }

  renderReview() {
    const container = this.root.querySelector('#review');
    if (!container) return;
    const assessments = new Map(this.state.review.map((entry) => [entry.ply, entry]));
    if (this.state.sanList.length === 0) {
      container.innerHTML = '<p class="muted">Belum ada langkah. Mainkan langkah atau muat FEN.</p>';
      return;
    }
    const rows = [];
    for (let ply = 0; ply < this.state.sanList.length; ply += 2) {
      const white = this.state.sanList[ply];
      const black = this.state.sanList[ply + 1];
      const cell = (san, index) => {
        if (!san) return '<td class="empty"></td>';
        const assessment = assessments.get(index);
        const cls = assessment ? `q-${assessment.quality.toLowerCase()}` : '';
        const badge = assessment ? `<span class="badge ${cls}">${MOVE_QUALITY_LABELS[assessment.quality] ?? assessment.quality}</span>` : '';
        const loss = assessment && assessment.lossCp > 0 ? `<span class="loss">−${(assessment.lossCp / 100).toFixed(2)}</span>` : '';
        return `<td class="move ${cls}"><span class="san">${san}</span>${badge}${loss}</td>`;
      };
      rows.push(`<tr><th>${ply / 2 + 1}</th>${cell(white, ply)}${cell(black, ply + 1)}</tr>`);
    }
    const mistakes = this.state.review.filter((entry) => isMistakeOrWorse(entry.quality)).length;
    container.innerHTML = `<table class="review-table">${rows.join('')}</table><p class="muted small">${
      this.state.review.length
        ? `${this.state.review.length} langkah dinilai, ${mistakes} kurang tepat atau lebih buruk.`
        : 'Verdict muncul setelah kedua pencarian mencapai kedalaman minimum.'
    }</p>`;
  }

  renderThreats() {
    const container = this.root.querySelector('#threats');
    if (!container) return;
    const threats = this.state.threats;
    if (!threats) {
      container.innerHTML = '<p class="muted">Belum dihitung.</p>';
      return;
    }
    const side = threats.side === 'w' ? 'Putih' : 'Hitam';
    const parts = [];
    if (threats.kingInCheck) {
      parts.push(`<p class="threat danger"><strong>Raja ${side} diserang</strong> oleh ${threats.kingAttackers.join(', ')}.</p>`);
    }
    const losing = threats.underAttack.filter((piece) => piece.profitable);
    if (losing.length) {
      parts.push(
        `<ul class="threat-items">${losing
          .map(
            (piece) =>
              `<li><span class="threat-loss">−${(piece.expectedGain / 100).toFixed(2)}</span> ${pieceName(piece.piece)} di <strong>${piece.square}</strong>${
                piece.hanging ? ' — tidak bisa dibalas' : ' — bisa dibalas'
              }</li>`,
          )
          .join('')}</ul>`,
      );
    }
    const replies = threats.dangerousReplies ?? [];
    if (replies.length) {
      parts.push(
        `<p class="threat-heading">Ancaman berikutnya</p><ul class="threat-items">${replies
          .map((reply) => `<li><strong>${reply.san}</strong> menyerang ${reply.targets.join(', ')} (+${(reply.gain / 100).toFixed(2)})</li>`)
          .join('')}</ul>`,
      );
    }
    if (parts.length === 0) parts.push(`<p class="muted">Tidak ada ancaman material terhadap ${side}.${this.state.analysisOn ? '' : ''}</p>`);
    container.innerHTML = parts.join('');
  }

  renderStatus(status) {
    const badge = this.root.querySelector('#engine-status');
    if (badge) {
      badge.textContent = this.state.error ? `Kesalahan: ${this.state.error}` : this.state.engineStatus;
      badge.dataset.state = this.state.error ? 'error' : this.state.engineState;
    }
    const toggle = this.root.querySelector('#action-analysis');
    if (toggle) {
      toggle.textContent = this.state.analysisOn ? (this.state.searching ? 'Menganalisis…' : 'Hentikan analisis') : 'Mulai analisis';
      toggle.dataset.active = String(this.state.analysisOn);
    }
    const fenField = this.root.querySelector('#current-fen');
    if (fenField) fenField.textContent = this.state.fen;
    const stateText = this.root.querySelector('#game-state');
    if (stateText) {
      stateText.textContent = status.over
        ? status.checkmate
          ? 'Skakmat'
          : status.stalemate
            ? 'Buntu (stalemate)'
            : status.insufficientMaterial
              ? 'Seri — materi tidak cukup'
              : status.threefold
                ? 'Seri — pengulangan tiga kali'
                : 'Seri'
        : `${status.check ? 'Skak — ' : ''}${this.state.moves.length} langkah`;
    }
  }
}

function sideToMoveOf(fen) {
  return String(fen).trim().split(/\s+/)[1] === 'w' ? 'w' : 'b';
}

function verdictLabel(verdict) {
  const labels = {
    NONE: '',
    EQUAL: 'Seimbang',
    WHITE_ADVANTAGE: 'Putih unggul',
    BLACK_ADVANTAGE: 'Hitam unggul',
    FORCED_MATE_WHITE: 'Mate paksa untuk Putih',
    FORCED_MATE_BLACK: 'Mate paksa untuk Hitam',
    CHECKMATE_WHITE_WON: 'Skakmat — Putih menang',
    CHECKMATE_BLACK_WON: 'Skakmat — Hitam menang',
    DRAW: 'Seri',
  };
  return labels[verdict] ?? '';
}

function pieceName(piece) {
  const names = { p: 'Pion', n: 'Kuda', b: 'Uskup', r: 'Benteng', q: 'Menteri', k: 'Raja' };
  return `${names[piece.type] ?? 'Bidak'} ${piece.color === 'w' ? 'putih' : 'hitam'}`;
}

export function start(root = document) {
  const app = new NexChessApp(root);
  window.nexchess = app;
  return app;
}

if (typeof document !== 'undefined') {
  const boot = () => start(document);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
}
