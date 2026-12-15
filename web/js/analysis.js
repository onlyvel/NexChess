/**
 * Analysis logic for the NexChess web app: the browser port of
 * `domain/analysis` and `domain/engine` of the Android app.
 *
 * Everything in this module is pure: it takes a FEN (and engine output) and returns
 * data. No DOM, no network, no engine. That is what makes it testable in Node and what
 * lets the floating panel show the chess-rule threats before the engine says a word.
 */
import {
  legalMoves,
  movesFor,
  applyUci,
  sanOf,
  positionKey,
  sideToMove,
  opposite,
  pieceAt,
  kingSquare,
  isValidFen,
} from './rules.js';

/** A mate is worth more than any material score, so mates rank above everything. */
export const MATE_CP = 30000;

/** Material values, used only to compare what a capture wins or loses. */
export const MATERIAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 20000 };

/** Differences smaller than this, in centipawns, are called equal. */
export const EQUAL_BAND_CP = 30;

/** Longest continuation carried by an arrow. */
export const MAX_CONTINUATION_PLIES = 6;

/** How many opponent replies may be reported as dangerous at once. */
export const MAX_DANGEROUS_REPLIES = 3;

/**
 * Scores are `{ type: 'cp', value }` or `{ type: 'mate', moves }`, always from the point
 * of view of the side to move, which is how UCI reports them.
 */
export function centipawns(score) {
  if (!score) return 0;
  if (score.type === 'cp') return score.value;
  return score.moves > 0 ? MATE_CP - score.moves : -MATE_CP + Math.abs(score.moves);
}

/** Formats a score from White's point of view, the usual convention on screen. */
export function formatScore(score, side) {
  if (!score) return null;
  const sign = side === 'w' ? 1 : -1;
  if (score.type === 'cp') {
    const value = score.value * sign;
    if (value === 0) return '0.00';
    const text = (Math.abs(value) / 100).toFixed(2);
    return `${value > 0 ? '+' : '-'}${text}`;
  }
  if (score.moves === 0) return '#';
  return `${score.moves * sign > 0 ? 'M' : '-M'}${Math.abs(score.moves)}`;
}

/** A score flipped to the other side's point of view. */
export function flipScore(score) {
  if (!score) return score;
  if (score.type === 'cp') return { type: 'cp', value: -score.value };
  return { type: 'mate', moves: -score.moves };
}

// ---------------------------------------------------------------------------
// Move quality
// ---------------------------------------------------------------------------

export const MOVE_QUALITIES = ['BEST', 'EXCELLENT', 'GOOD', 'BOOK', 'INACCURACY', 'MISTAKE', 'BLUNDER'];

export const MOVE_QUALITY_LABELS = {
  BEST: 'Terbaik',
  EXCELLENT: 'Sangat baik',
  GOOD: 'Baik',
  BOOK: 'Pembukaan',
  INACCURACY: 'Kurang tepat',
  MISTAKE: 'Kesalahan',
  BLUNDER: 'Blunder',
};

export const DEFAULT_THRESHOLDS = Object.freeze({
  excellentLossCp: 20,
  goodLossCp: 50,
  inaccuracyLossCp: 100,
  mistakeLossCp: 200,
  minimumDepth: 12,
});

export const MINIMUM_DEPTH_RANGE = Object.freeze([4, 30]);

/**
 * The same thresholds, ordered and clamped, so a hand-edited setting can never invert
 * the ladder: the four losses are sorted and the depth is brought into range.
 */
export function coerceThresholds(thresholds = DEFAULT_THRESHOLDS) {
  const losses = [
    thresholds.excellentLossCp,
    thresholds.goodLossCp,
    thresholds.inaccuracyLossCp,
    thresholds.mistakeLossCp,
  ]
    .map((value) => Math.max(0, Number(value) || 0))
    .sort((a, b) => a - b);
  const depth = Math.min(
    MINIMUM_DEPTH_RANGE[1],
    Math.max(MINIMUM_DEPTH_RANGE[0], Number(thresholds.minimumDepth) || DEFAULT_THRESHOLDS.minimumDepth),
  );
  return {
    excellentLossCp: losses[0],
    goodLossCp: losses[1],
    inaccuracyLossCp: losses[2],
    mistakeLossCp: losses[3],
    minimumDepth: depth,
  };
}

/**
 * A small built-in book of the first moves of the main openings, so standard opening
 * moves are not called inaccuracies. Four positions only; every later move is judged
 * from engine output alone.
 */
const BOOK_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';
const BOOK_AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq';
const BOOK_AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq';
const BOOK_AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq';

export const OPENING_BOOK = new Map([
  [BOOK_START, new Set(['e2e4', 'd2d4', 'g1f3', 'c2c4'])],
  [BOOK_AFTER_E4, new Set(['e7e5', 'c7c5', 'e7e6', 'c7c6'])],
  [BOOK_AFTER_D4, new Set(['d7d5', 'g8f6'])],
  [BOOK_AFTER_E4_E5, new Set(['g1f3', 'f1c4', 'b1c3'])],
]);

export function bookAllows(fen, uci) {
  const entry = OPENING_BOOK.get(positionKey(fen));
  return entry ? entry.has(uci) : false;
}

export function sameMove(first, second) {
  if (!first || !second) return false;
  return first.slice(0, 4) === second.slice(0, 4) && (first[4] ?? '') === (second[4] ?? '');
}

/**
 * Classifies a played move from the engine's evaluation of the position before it and
 * of the position it produced. Returns null when the searches were not deep enough to
 * judge the move. Nothing is guessed.
 */
export function classifyMove(beforeFen, comparison, thresholds = DEFAULT_THRESHOLDS, useBook = true) {
  const limits = coerceThresholds(thresholds);
  const depth = Math.min(comparison.beforeDepth ?? 0, comparison.afterDepth ?? 0);
  if (depth < limits.minimumDepth) return null;
  if (useBook && bookAllows(beforeFen, comparison.move)) return 'BOOK';

  // The second score is from the opponent's point of view, so it is flipped before it
  // can be compared with the evaluation the mover started from.
  const loss = centipawns(comparison.before) + centipawns(comparison.after);
  if (comparison.bestMove && sameMove(comparison.bestMove, comparison.move)) return 'BEST';
  if (loss <= limits.excellentLossCp) return 'EXCELLENT';
  if (loss <= limits.goodLossCp) return 'GOOD';
  if (loss <= limits.inaccuracyLossCp) return 'INACCURACY';
  if (loss <= limits.mistakeLossCp) return 'MISTAKE';
  return 'BLUNDER';
}

/** The verdict for one ply, with everything it was based on. */
export function assessMove(ply, beforeFen, comparison, thresholds = DEFAULT_THRESHOLDS, useBook = true) {
  const quality = classifyMove(beforeFen, comparison, thresholds, useBook);
  if (!quality) return null;
  const loss = centipawns(comparison.before) + centipawns(comparison.after);
  return {
    ply,
    move: comparison.move,
    san: comparison.san ?? sanOf(beforeFen, comparison.move) ?? comparison.move,
    quality,
    lossCp: Math.max(0, loss),
    depth: Math.min(comparison.beforeDepth ?? 0, comparison.afterDepth ?? 0),
  };
}

export function isMistakeOrWorse(quality) {
  return quality === 'INACCURACY' || quality === 'MISTAKE' || quality === 'BLUNDER';
}

// ---------------------------------------------------------------------------
// Threats (chess rules only, never engine output)
// ---------------------------------------------------------------------------

/** Legal captures `by` has; the en passant capture is included. */
export function legalCaptures(fen, by) {
  return movesFor(fen, by).filter((move) => Boolean(move.captured));
}

/** True when `owner` has any legal move landing on `square`, i.e. a capture back. */
export function canRecapture(fenAfterCapture, owner, square) {
  return movesFor(fenAfterCapture, owner).some((move) => move.to === square);
}

/**
 * Pieces of `owner` that the opponent can legally capture. A square that several
 * attackers cover is reported once, with all of them. Kings are never listed.
 */
export function attackedPieces(fen, owner) {
  const attacker = opposite(owner);
  const groups = new Map();
  for (const move of legalCaptures(fen, attacker)) {
    const victim = pieceAt(fen, move.to);
    if (!victim || victim.type === 'k') continue; // a king is never captured
    const attackerPiece = pieceAt(fen, move.from);
    if (!attackerPiece || attackerPiece.color !== attacker) continue;
    if (!groups.has(move.to)) groups.set(move.to, []);
    groups.get(move.to).push({ from: move.from, piece: attackerPiece, after: move.after });
  }
  const report = [];
  for (const [square, list] of groups) {
    const victim = pieceAt(fen, square);
    if (!victim) continue;
    const cheapest = Math.min(...list.map((entry) => MATERIAL[entry.piece.type] ?? 0));
    const recapture = canRecapture(list[0].after, owner, square);
    const expectedGain = recapture ? (MATERIAL[victim.type] ?? 0) - cheapest : (MATERIAL[victim.type] ?? 0);
    report.push({
      square,
      piece: victim,
      attackers: list.map((entry) => entry.from),
      canRecapture: recapture,
      expectedGain,
      hanging: !recapture,
      profitable: expectedGain > 0,
    });
  }
  return report.sort((a, b) => b.expectedGain - a.expectedGain);
}

/** Opponent moves that would win material one move later. Bounded and sorted. */
export function dangerousReplies(fen, maximum = MAX_DANGEROUS_REPLIES) {
  const mover = sideToMove(fen);
  const opponent = opposite(mover);
  const alreadyLosing = new Set(
    attackedPieces(fen, mover)
      .filter((piece) => piece.profitable)
      .map((piece) => piece.square),
  );
  const found = [];
  for (const reply of movesFor(fen, opponent)) {
    const after = reply.after;
    const targets = attackedPieces(after, mover).filter(
      (piece) => piece.profitable && !alreadyLosing.has(piece.square),
    );
    if (targets.length === 0) continue;
    found.push({
      move: reply.lan,
      san: reply.san,
      gain: Math.max(...targets.map((target) => target.expectedGain)),
      targets: targets.map((target) => target.square),
    });
  }
  return found.sort((a, b) => b.gain - a.gain).slice(0, maximum);
}

/** Threats against the side to move, read from the rules of this position. */
export function threatReport(fen) {
  const side = sideToMove(fen);
  const square = kingSquare(fen, side);
  const attackers = square
    ? movesFor(fen, opposite(side)).filter((move) => move.to === square).map((move) => move.from)
    : [];
  return {
    position: fen,
    side,
    underAttack: attackedPieces(fen, side),
    capturesAvailable: legalCaptures(fen, side).map((move) => move.lan),
    kingAttackers: attackers,
    kingInCheck: attackers.length > 0,
    dangerousReplies: [],
  };
}

/** The mover's own pieces the opponent could win material from once `uci` is played. */
export function vulnerableAfterMove(fen, uci) {
  if (!isValidFen(fen)) return [];
  const after = applyUci(fen, uci);
  if (!after) return [];
  const mover = sideToMove(fen);
  return attackedPieces(after, mover).filter((piece) => piece.profitable);
}

export function withDangerousReplies(report, maximum = MAX_DANGEROUS_REPLIES) {
  if (!report) return report;
  return { ...report, dangerousReplies: dangerousReplies(report.position, maximum) };
}

// ---------------------------------------------------------------------------
// Arrows
// ---------------------------------------------------------------------------

/** The longest prefix of `moves` that is really playable from `fen`. */
function legalTail(fen, moves, limit = MAX_CONTINUATION_PLIES) {
  let current = fen;
  const playable = [];
  for (const uci of moves.slice(0, limit)) {
    const after = applyUci(current, uci);
    if (!after) break;
    playable.push(uci);
    current = after;
  }
  return playable;
}

function arrowFor(line, best, fen) {
  const first = line.moves[0];
  const after = fen ? applyUci(fen, first) : null;
  return {
    move: first,
    best,
    rank: line.multiPv ?? 1,
    continuation: after ? legalTail(after, line.moves.slice(1)) : [],
    mate: Boolean(line.score && line.score.type === 'mate' && line.score.moves > 0),
  };
}

/**
 * The arrows to draw: the best move first in priority, then one per distinct first move
 * of the other lines. Every arrow and every continuation move is checked against the
 * legal moves of the position, so an arrow can never point at a move that is not
 * playable.
 */
export function analysisArrows(state, includeAlternatives = true) {
  if (!state || !state.enabled) return [];
  const best = state.bestMove;
  if (!best) return [];
  const fen = state.position;
  const legal = fen ? legalMoves(fen) : null;
  const playable = (uci) => (legal ? legal.some((move) => move.lan === uci) : true);
  if (!playable(best)) return [];

  const lines = (state.lines ?? []).filter((line) => line.moves && line.moves.length > 0 && playable(line.moves[0]));
  const bestLine = lines.find((line) => line.multiPv === 1) ?? lines.find((line) => sameMove(line.moves[0], best));
  const alternatives = includeAlternatives
    ? lines
        .filter((line) => line.multiPv !== 1)
        .filter((line) => !sameMove(line.moves[0], best))
        .filter((line, index, all) => all.findIndex((other) => other.moves[0].slice(0, 4) === line.moves[0].slice(0, 4)) === index)
        .map((line) => arrowFor(line, false, fen))
    : [];
  const bestArrow = bestLine ? arrowFor(bestLine, true, fen) : { move: best, best: true, rank: 1, continuation: [], mate: false };
  // Alternatives first so the best arrow is drawn on top.
  return [...alternatives, bestArrow];
}

// ---------------------------------------------------------------------------
// Verdicts and the evaluation bar
// ---------------------------------------------------------------------------

export const VERDICTS = [
  'NONE',
  'EQUAL',
  'WHITE_ADVANTAGE',
  'BLACK_ADVANTAGE',
  'FORCED_MATE_WHITE',
  'FORCED_MATE_BLACK',
  'CHECKMATE_WHITE_WON',
  'CHECKMATE_BLACK_WON',
  'DRAW',
];

export const VERDICT_LABELS = {
  NONE: 'Belum dianalisis',
  EQUAL: 'Posisi seimbang',
  WHITE_ADVANTAGE: 'Putih unggul',
  BLACK_ADVANTAGE: 'Hitam unggul',
  FORCED_MATE_WHITE: 'Putih mate paksa',
  FORCED_MATE_BLACK: 'Hitam mate paksa',
  CHECKMATE_WHITE_WON: 'Skakmat — Putih menang',
  CHECKMATE_BLACK_WON: 'Skakmat — Hitam menang',
  DRAW: 'Seri',
};

/** What the numbers say, in words the panel can label. */
export function verdictOf(score, sign) {
  if (!score) return 'NONE';
  if (score.type === 'mate') {
    if (score.moves === 0) return 'NONE';
    return score.moves * sign > 0 ? 'FORCED_MATE_WHITE' : 'FORCED_MATE_BLACK';
  }
  if (score.value * sign > EQUAL_BAND_CP) return 'WHITE_ADVANTAGE';
  if (score.value * sign < -EQUAL_BAND_CP) return 'BLACK_ADVANTAGE';
  return 'EQUAL';
}

/** Maps a score to White's share of the bar: logistic in centipawns, full for mate. */
export function whiteShare(score, side) {
  const sign = side === 'w' ? 1 : -1;
  if (!score) return 0.5;
  if (score.type === 'mate') {
    if (score.moves === 0) return sign === 1 ? 0 : 1;
    return score.moves * sign > 0 ? 1 : 0;
  }
  const raw = 1 / (1 + Math.exp((-score.value * sign) / 400));
  return Math.min(0.98, Math.max(0.02, raw));
}

/** Moves to mate, positive when White mates. Null unless the engine found a forced mate. */
export function mateIn(score, side) {
  if (!score || score.type !== 'mate') return null;
  const sign = side === 'w' ? 1 : -1;
  const value = score.moves * sign;
  return value === 0 ? null : value;
}

// ---------------------------------------------------------------------------
// The model behind the analysis window
// ---------------------------------------------------------------------------

export const RUN_STATUS = Object.freeze({
  PAUSED: 'PAUSED',
  SEARCHING: 'SEARCHING',
  FINISHED: 'FINISHED',
  GAME_OVER: 'GAME_OVER',
  ERROR: 'ERROR',
});

export const RUN_STATUS_LABELS = {
  PAUSED: 'Dijeda',
  SEARCHING: 'Mencari…',
  FINISHED: 'Selesai',
  GAME_OVER: 'Permainan usai',
  ERROR: 'Kesalahan mesin',
};

/**
 * Everything the analysis window shows, derived from real analysis state only.
 *
 * `analysis` is `{ enabled, searching, error, lines, bestMove, bestMoveSan, threats,
 * vulnerableAfterBest, lastMove }`; `lines` entries are `{ multiPv, depth, score,
 * moves, san }`. Returns null when the position is not a set-up position.
 */
export function floatingModel({ fen, over = false, gameStatus = null, analysis, showArrows = true, showAlternatives = true }) {
  if (!fen) return null;
  const side = sideToMove(fen);
  const sign = side === 'w' ? 1 : -1;
  const lines = analysis?.lines ?? [];

  if (over) {
    const checkmate = Boolean(gameStatus?.checkmate);
    return {
      position: fen,
      status: RUN_STATUS.GAME_OVER,
      verdict: checkmate ? (side === 'w' ? 'CHECKMATE_BLACK_WON' : 'CHECKMATE_WHITE_WON') : 'DRAW',
      evalText: null,
      bestMove: null,
      bestMoveSan: null,
      depth: null,
      mateIn: null,
      whiteShare: checkmate ? (side === 'w' ? 0 : 1) : 0.5,
      lines: [],
      arrows: [],
      error: analysis?.error ?? null,
      threats: analysis?.threats ?? null,
      vulnerableAfterBest: [],
      lastMove: analysis?.lastMove ?? null,
    };
  }

  const top = lines[0] ?? null;
  const score = top?.score ?? null;
  const status = analysis?.error
    ? RUN_STATUS.ERROR
    : !analysis?.enabled
      ? RUN_STATUS.PAUSED
      : analysis.searching
        ? RUN_STATUS.SEARCHING
        : RUN_STATUS.FINISHED;

  const arrowState = {
    enabled: Boolean(analysis?.enabled),
    position: fen,
    bestMove: analysis?.bestMove ?? null,
    lines: lines.map((line) => ({ multiPv: line.multiPv ?? 1, score: line.score, moves: line.moves ?? [] })),
  };

  return {
    position: fen,
    status,
    verdict: verdictOf(score, sign),
    evalText: formatScore(score, side),
    bestMove: analysis?.bestMove ?? null,
    bestMoveSan: analysis?.bestMoveSan ?? null,
    depth: top?.depth ?? null,
    mateIn: mateIn(score, side),
    whiteShare: score ? whiteShare(score, side) : null,
    lines: lines.map((line) => ({
      rank: line.multiPv ?? 1,
      evalText: formatScore(line.score, side),
      san: line.san ?? [],
      firstMove: line.moves?.[0] ?? null,
    })),
    arrows: showArrows ? analysisArrows(arrowState, showAlternatives) : [],
    error: analysis?.error ?? null,
    threats: analysis?.threats ?? null,
    vulnerableAfterBest: analysis?.vulnerableAfterBest ?? [],
    lastMove: analysis?.lastMove ?? null,
  };
}

/** Centipawns as pawns for the threat lists, e.g. 320 -> "+3.20". */
export function materialText(cp) {
  const value = cp / 100;
  return `${value > 0 ? '+' : ''}${value.toFixed(2)}`;
}
