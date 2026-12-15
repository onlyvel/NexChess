/** Chess rules: the vendored chess.js wrapper is checked with perft counts. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyUci,
  asIfToMove,
  isValidFen,
  kingSquare,
  legalMoves,
  perft,
  positionKey,
  sanOf,
  sideToMove,
  statusOf,
  uciToMove,
} from '../js/rules.js';
import { isDarkSquare } from '../js/board.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// Standard perft suite (Kiwipete) exercises castling, en passant and promotion.
const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
const POSITION_3 = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
const PROMOTION = 'n1n5/PPPk4/8/8/8/8/4Kppp/5N1N b - - 0 1';

test('perft matches the published counts', () => {
  assert.equal(perft(START, 1), 20);
  assert.equal(perft(START, 2), 400);
  assert.equal(perft(START, 3), 8902);
  assert.equal(perft(KIWIPETE, 1), 48);
  assert.equal(perft(KIWIPETE, 2), 2039);
  assert.equal(perft(POSITION_3, 1), 14);
  assert.equal(perft(POSITION_3, 2), 191);
  assert.equal(perft(POSITION_3, 3), 2812);
  assert.equal(perft(PROMOTION, 2), 496);
  assert.equal(perft(PROMOTION, 3), 9483);
});

test('square colours follow the chessboard', () => {
  assert.equal(isDarkSquare('a1'), true);
  assert.equal(isDarkSquare('h1'), false);
  assert.equal(isDarkSquare('a8'), false);
  assert.equal(isDarkSquare('h8'), true);
});

test('get and set the side to move', () => {
  assert.equal(sideToMove(START), 'w');
  assert.equal(sideToMove(asIfToMove(START, 'b')), 'b');
  assert.equal(asIfToMove(START, 'w'), START);
});

test('position keys ignore counters and the en passant square', () => {
  assert.equal(positionKey(START), 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq');
  assert.equal(
    positionKey('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 3'),
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq',
  );
});

test('applies moves and writes algebraic notation', () => {
  const after = applyUci(START, 'e2e4');
  assert.equal(after, 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
  assert.equal(sanOf(START, 'e2e4'), 'e4');
  assert.equal(sanOf(START, 'e2e5'), null, 'an illegal move produces nothing');
  assert.deepEqual(uciToMove('e7e8q'), { from: 'e7', to: 'e8', promotion: 'q' });
  assert.deepEqual(uciToMove('e2e4'), { from: 'e2', to: 'e4' });
});

test('finds kings and reports game status', () => {
  assert.equal(kingSquare(START, 'w'), 'e1');
  assert.equal(kingSquare(START, 'b'), 'e8');
  const mate = '6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1';
  assert.equal(sanOf(mate, 'a1a8'), 'Ra8#');
  const after = applyUci(mate, 'a1a8');
  assert.equal(statusOf(after).checkmate, true);
  assert.equal(statusOf(START).over, false);
  const stalemate = statusOf('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
  assert.equal(stalemate.stalemate, true);
  assert.equal(stalemate.over, true);
});

test('rejects FEN strings that are not positions', () => {
  assert.equal(isValidFen(START), true);
  assert.equal(isValidFen('not a fen at all'), false);
  assert.equal(isValidFen(''), false);
});

test('en passant and castling are legal moves', () => {
  const ep = 'rnbqkbnr/ppp1p1pp/8/3pPp2/8/8/PPPP1PPP/RNBQKBNR w KQkq f6 0 3';
  assert.ok(legalMoves(ep).some((move) => move.lan === 'e5f6'));
  const castling = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
  const names = legalMoves(castling).map((move) => move.lan);
  assert.ok(names.includes('e1g1'));
  assert.ok(names.includes('e1c1'));
});
