/**
 * Chess rules helpers for the NexChess web app.
 *
 * Everything here is a thin, pure wrapper over the vendored chess.js library, so the
 * rest of the app never touches the library directly and the same functions can run in
 * a browser and in Node for the tests. The semantics mirror `domain/chess` of the
 * Android app. See THIRD_PARTY.md for the chess.js notice.
 */
import { Chess } from '../vendor/chess.js';

export { Chess };

export const WHITE = 'w';
export const BLACK = 'b';

/** The FEN with move counters; `positionKey` drops them. */
export function fenParts(fen) {
  return String(fen).trim().split(/\s+/);
}

export function opposite(color) {
  return color === WHITE ? BLACK : WHITE;
}

export function sideToMove(fen) {
  return fenParts(fen)[1] === WHITE ? WHITE : BLACK;
}

/**
 * Placement, side to move and castling rights only: the move counters and the en
 * passant square cannot change which position this is.
 */
export function positionKey(fen) {
  return fenParts(fen).slice(0, 3).join(' ');
}

export function colorName(color) {
  return color === WHITE ? 'White' : 'Black';
}

/** A new position with `color` to move; the en passant square is dropped. */
export function asIfToMove(fen, color) {
  const parts = fenParts(fen);
  if (parts[1] === color) return String(fen).trim();
  parts[1] = color;
  parts[3] = '-';
  return parts.join(' ');
}

/** A bare {from, to, promotion} move object, the shape chess.js moves by. */
export function uciToMove(uci) {
  const move = { from: uci.slice(0, 2), to: uci.slice(2, 4) };
  if (uci.length > 4) move.promotion = uci[4];
  return move;
}

export function uciOf(move) {
  return move.lan;
}

function withChess(fen, run) {
  let chess;
  try {
    chess = new Chess(String(fen).trim());
  } catch (error) {
    return null;
  }
  return run(chess);
}

/** Every legal move in the position, as chess.js verbose move objects. */
export function legalMoves(fen) {
  return withChess(fen, (chess) => chess.moves({ verbose: true })) ?? [];
}

/** Every legal move `color` would have if it were its turn. */
export function movesFor(fen, color) {
  return legalMoves(asIfToMove(fen, color));
}

export function isLegal(fen, uci) {
  return legalMoves(fen).some((move) => move.lan === uci);
}

/**
 * The position after `uci`, or null when the move is not legal here.
 * chess.js throws on an illegal move, so the call is guarded: an engine that reports a
 * move this position does not allow must yield nothing rather than break the page.
 */
export function applyUci(fen, uci) {
  return withChess(fen, (chess) => {
    try {
      const move = chess.move(uciToMove(uci));
      return move ? chess.fen() : null;
    } catch (error) {
      return null;
    }
  });
}

/** Algebraic notation for `uci` in this position, or null when it is not legal. */
export function sanOf(fen, uci) {
  return withChess(fen, (chess) => {
    try {
      const move = chess.move(uciToMove(uci));
      return move ? move.san : null;
    } catch (error) {
      return null;
    }
  });
}

/** `{ type, color }` of the piece on a square, or null when the square is empty. */
export function pieceAt(fen, square) {
  return withChess(fen, (chess) => chess.get(square) || null);
}

/** The square of `color`'s king, or null. */
export function kingSquare(fen, color) {
  const placement = fenParts(fen)[0];
  const rows = placement.split('/');
  const target = color === WHITE ? 'K' : 'k';
  for (let row = 0; row < 8; row += 1) {
    let file = 0;
    for (const symbol of rows[row]) {
      if (symbol >= '1' && symbol <= '8') {
        file += Number(symbol);
      } else {
        if (symbol === target) return `${'abcdefgh'[file]}${8 - row}`;
        file += 1;
      }
    }
  }
  return null;
}

export function statusOf(fen) {
  return withChess(fen, (chess) => ({
    over: chess.isGameOver(),
    checkmate: chess.isCheckmate(),
    stalemate: chess.isStalemate(),
    draw: chess.isDraw(),
    insufficientMaterial: chess.isInsufficientMaterial(),
    threefold: chess.isThreefoldRepetition(),
    check: chess.isCheck(),
  })) ?? { over: true, checkmate: false, stalemate: false, draw: true, insufficientMaterial: false, threefold: false, check: false };
}

export function isValidFen(fen) {
  return withChess(fen, () => true) === true;
}

/** Perft: the number of leaf nodes at `depth`. Used by the tests. */
export function perft(fen, depth) {
  if (depth === 0) return 1;
  const moves = legalMoves(fen);
  if (depth === 1) return moves.length;
  let nodes = 0;
  for (const move of moves) {
    nodes += perft(move.after, depth - 1);
  }
  return nodes;
}
