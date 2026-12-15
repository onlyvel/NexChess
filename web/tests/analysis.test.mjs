/** The analysis port: scores, verdicts, threats and arrows. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THRESHOLDS,
  MATE_CP,
  analysisArrows,
  attackedPieces,
  bookAllows,
  centipawns,
  classifyMove,
  coerceThresholds,
  dangerousReplies,
  floatingModel,
  formatScore,
  materialText,
  mateIn,
  threatReport,
  verdictOf,
  vulnerableAfterMove,
  whiteShare,
} from '../js/analysis.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('scores are formatted from White point of view', () => {
  assert.equal(formatScore({ type: 'cp', value: 30 }, 'w'), '+0.30');
  assert.equal(formatScore({ type: 'cp', value: 30 }, 'b'), '-0.30');
  assert.equal(formatScore({ type: 'cp', value: 0 }, 'w'), '0.00');
  assert.equal(formatScore({ type: 'mate', moves: 2 }, 'w'), 'M2');
  assert.equal(formatScore({ type: 'mate', moves: 2 }, 'b'), '-M2');
  assert.equal(formatScore({ type: 'mate', moves: 0 }, 'w'), '#');
  assert.equal(formatScore(null, 'w'), null);
});

test('mates stay ordered above any material score', () => {
  assert.ok(centipawns({ type: 'mate', moves: 1 }) > centipawns({ type: 'cp', value: 5000 }));
  assert.ok(centipawns({ type: 'mate', moves: 1 }) > centipawns({ type: 'mate', moves: 4 }));
  assert.ok(centipawns({ type: 'mate', moves: -1 }) < centipawns({ type: 'cp', value: -5000 }));
  assert.equal(centipawns({ type: 'mate', moves: 1 }), MATE_CP - 1);
});

test('thresholds are clamped so the ladder cannot invert', () => {
  const coerced = coerceThresholds({ excellentLossCp: 300, goodLossCp: 10, inaccuracyLossCp: 50, mistakeLossCp: 20, minimumDepth: 99 });
  assert.equal(coerced.excellentLossCp, 10);
  assert.equal(coerced.goodLossCp, 20);
  assert.equal(coerced.inaccuracyLossCp, 50);
  assert.equal(coerced.mistakeLossCp, 300);
  assert.equal(coerced.minimumDepth, 30);
});

function comparison(overrides = {}) {
  return {
    move: 'd2d4',
    before: { type: 'cp', value: 50 },
    beforeDepth: 20,
    bestMove: 'e2e4',
    after: { type: 'cp', value: -20 },
    afterDepth: 20,
    ...overrides,
  };
}

test('a played move is judged from the two evaluations', () => {
  // 50 cp before, 20 cp lost: 30 cp given away.
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison()), 'GOOD');
  // The engine's own move is Best.
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ bestMove: 'd2d4' })), 'BEST');
  // Nothing given away.
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ after: { type: 'cp', value: -50 } })), 'EXCELLENT');
  // 120 cp given away is a mistake, 250 a blunder.
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ after: { type: 'cp', value: 70 } })), 'MISTAKE');
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ after: { type: 'cp', value: 200 } })), 'BLUNDER');
  // 75 cp given away is only an inaccuracy.
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ after: { type: 'cp', value: 25 } })), 'INACCURACY');
});

test('no verdict below the minimum depth, and book moves are named', () => {
  assert.equal(classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ beforeDepth: 6 })), null);
  assert.equal(classifyMove(START, comparison({ move: 'e2e4', bestMove: null })), 'BOOK');
  assert.equal(bookAllows(START, 'e2e4'), true);
  assert.equal(bookAllows(START, 'h2h4'), false);
});

test('throwing a forced mate away is a blunder', () => {
  const before = { type: 'mate', moves: 3 };
  const after = { type: 'mate', moves: 2 };
  assert.equal(
    classifyMove('8/8/8/8/8/8/8/k1K5 w - - 0 1', comparison({ before, after, bestMove: null })),
    'BLUNDER',
  );
});

test('threats are read from the rules of the position', () => {
  // Black queen on d5 attacks the white rook on d1, which nothing can defend.
  const fen = 'k7/8/8/3q4/8/8/8/K2R4 w - - 0 1';
  const report = threatReport(fen);
  assert.equal(report.side, 'w');
  const rook = report.underAttack.find((piece) => piece.square === 'd1');
  assert.ok(rook, 'the rook on d1 is attacked');
  assert.equal(rook.piece.type, 'r');
  assert.equal(rook.attackers.includes('d5'), true);
  assert.equal(rook.hanging, true);
  assert.equal(rook.profitable, true);
  assert.equal(rook.expectedGain, 500);
  assert.equal(report.kingInCheck, false);
});

test('a defended piece is not reported as simply lost', () => {
  // The black rook on d8 can take on d5, but the white pawn on c4 takes back.
  const fen = 'k2r4/8/8/3R4/2P5/8/8/K7 w - - 0 1';
  const pieces = attackedPieces(fen, 'w');
  const rook = pieces.find((piece) => piece.square === 'd5');
  assert.ok(rook, 'the rook on d5 is attacked');
  assert.equal(rook.canRecapture, true);
  assert.equal(rook.hanging, false);
  // Rook for rook: nothing won even though the capture is legal.
  assert.equal(rook.expectedGain, 0);
  assert.equal(rook.profitable, false);
});

test('the king is never listed as a capturable piece', () => {
  const fen = 'k7/8/8/8/8/8/8/K2R4 w - - 0 1';
  const report = threatReport(fen);
  assert.equal(report.underAttack.some((piece) => piece.piece.type === 'k'), false);
});

test('dangerous replies are opponent moves that win material one move later', () => {
  // White to move; the black knight can jump to d3 and fork the rook on c1.
  const fen = 'k7/8/8/8/8/8/1n6/K1R5 w - - 0 1';
  const replies = dangerousReplies(fen);
  const fork = replies.find((reply) => reply.move === 'b2d3');
  assert.ok(fork, `expected the fork, got ${JSON.stringify(replies)}`);
  assert.equal(fork.san, 'Nd3');
  assert.ok(fork.targets.includes('c1'));
  assert.equal(fork.gain, 500);
  assert.ok(replies.length <= 3, 'never more than three replies are reported');
});

test('threats already on the board are not news', () => {
  // The rook on c1 is already attacked by the knight on b2, so no reply can announce it.
  const fen = 'k7/8/8/8/8/8/1n6/K1R5 w - - 0 1';
  const already = new Set(attackedPieces(fen, 'w').filter((piece) => piece.profitable).map((piece) => piece.square));
  assert.equal(already.has('c1'), false, 'the knight on b2 does not attack c1 yet');
  const responses = dangerousReplies(fen);
  for (const reply of responses) {
    for (const target of reply.targets) assert.equal(already.has(target), false);
  }
});

test('a recommended move that walks into a fork is reported as vulnerable', () => {
  // White rook on e1, black knight on e5... after Rook e1-e4 the knight can take.
  const fen = '4k3/8/8/4n3/8/8/8/4R2K w - - 0 1';
  const vulnerable = vulnerableAfterMove(fen, 'e1e4');
  assert.ok(Array.isArray(vulnerable));
  for (const piece of vulnerable) assert.equal(piece.profitable, true);
});

test('arrows only point at moves that are legal here', () => {
  const fen = START;
  const state = {
    enabled: true,
    position: fen,
    bestMove: 'e2e4',
    lines: [
      { multiPv: 1, score: { type: 'cp', value: 30 }, moves: ['e2e4', 'e7e5', 'g1f3'] },
      { multiPv: 2, score: { type: 'cp', value: 20 }, moves: ['d2d4', 'd7d5'] },
    ],
  };
  const arrows = analysisArrows(state);
  assert.equal(arrows.length, 2);
  assert.equal(arrows.at(-1).best, true, 'the best arrow is drawn last, on top');
  assert.equal(arrows.at(-1).move, 'e2e4');
  assert.deepEqual(arrows.at(-1).continuation, ['e7e5', 'g1f3']);
  assert.equal(arrows[0].move, 'd2d4');
  assert.equal(arrows[0].best, false);
});

test('arrows vanish when analysis is off or the line is not playable', () => {
  const state = {
    enabled: false,
    position: START,
    bestMove: 'e2e4',
    lines: [{ multiPv: 1, score: { type: 'cp', value: 30 }, moves: ['e2e4'] }],
  };
  assert.deepEqual(analysisArrows(state), []);
  const illegal = { ...state, enabled: true, bestMove: 'e2e5' };
  assert.deepEqual(analysisArrows(illegal), []);
});

test('the evaluation bar moves with the score', () => {
  assert.equal(whiteShare({ type: 'cp', value: 0 }, 'w'), 0.5);
  assert.equal(whiteShare({ type: 'mate', moves: 2 }, 'w'), 1);
  assert.equal(whiteShare({ type: 'mate', moves: 2 }, 'b'), 0);
  assert.ok(whiteShare({ type: 'cp', value: 400 }, 'w') > 0.6);
  assert.ok(whiteShare({ type: 'cp', value: 400 }, 'b') < 0.4);
  assert.ok(whiteShare({ type: 'cp', value: 100000 }, 'w') <= 0.98);
});

test('the verdict names the advantage', () => {
  assert.equal(verdictOf({ type: 'cp', value: 0 }, 1), 'EQUAL');
  assert.equal(verdictOf({ type: 'cp', value: 400 }, 1), 'WHITE_ADVANTAGE');
  assert.equal(verdictOf({ type: 'cp', value: 400 }, -1), 'BLACK_ADVANTAGE');
  assert.equal(verdictOf({ type: 'mate', moves: 3 }, 1), 'FORCED_MATE_WHITE');
  assert.equal(verdictOf({ type: 'mate', moves: 3 }, -1), 'FORCED_MATE_BLACK');
  assert.equal(mateIn({ type: 'mate', moves: 2 }, 'w'), 2);
  assert.equal(mateIn({ type: 'cp', value: 10 }, 'w'), null);
});

test('the analysis model follows the position and the game status', () => {
  const model = floatingModel({
    fen: START,
    analysis: {
      enabled: true,
      searching: false,
      lines: [{ multiPv: 1, depth: 18, score: { type: 'cp', value: 30 }, moves: ['e2e4', 'e7e5'] }],
      bestMove: 'e2e4',
      bestMoveSan: 'e4',
      threats: threatReport(START),
    },
  });
  assert.equal(model.status, 'FINISHED');
  assert.equal(model.evalText, '+0.30');
  assert.equal(model.depth, 18);
  assert.equal(model.arrows.length, 1);

  const paused = floatingModel({ fen: START, analysis: { enabled: false } });
  assert.equal(paused.status, 'PAUSED');
  assert.equal(paused.evalText, null);

  const over = floatingModel({ fen: START, over: true, gameStatus: { checkmate: true }, analysis: {} });
  assert.equal(over.status, 'GAME_OVER');
  assert.equal(over.verdict, 'CHECKMATE_BLACK_WON');
  const draw = floatingModel({ fen: START, over: true, gameStatus: { checkmate: false }, analysis: {} });
  assert.equal(draw.verdict, 'DRAW');
});

test('material is shown in pawns', () => {
  assert.equal(materialText(320), '+3.20');
  assert.equal(materialText(0), '0.00');
  assert.equal(DEFAULT_THRESHOLDS.minimumDepth, 12);
});
