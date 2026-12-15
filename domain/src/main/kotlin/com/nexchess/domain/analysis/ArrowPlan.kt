package com.nexchess.domain.analysis

import com.nexchess.domain.chess.ChessRules
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.engine.Score

/**
 * A recommended move. The [best] one is drawn green and bold, the others yellow.
 * Every arrow carries the rest of the line it came from and whether that line
 * proves a mate for the side to move, so the board can distinguish a forced
 * mate from an ordinary alternative.
 */
data class BoardArrow(
    val move: Move,
    val best: Boolean,
    /** The continuation the engine expects after [move], already checked for legality. */
    val continuation: List<Move> = emptyList(),
    /** The engine's line number: 1 is the best line. */
    val rank: Int = 1,
    /** True when this line ends in a mate for the side to move. */
    val mate: Boolean = false,
)

/**
 * The arrows to draw for [state]: the best move first in priority, then one
 * yellow arrow per distinct first move of the other lines.
 *
 * Nothing is drawn unless analysis is on and there is a result for the position
 * [state] describes, so pausing or loading a new position clears them at once.
 * When the state names its position, every arrow and every continuation move is
 * checked against the legal moves of that position, so an arrow can never point
 * at a move that is not playable.
 */
fun analysisArrows(state: AnalysisState, includeAlternatives: Boolean = true): List<BoardArrow> {
    if (!state.enabled) return emptyList()
    val best = state.bestMove ?: return emptyList()
    val position = state.position
    val legal = position?.let { ChessRules.legalMoves(it) }

    fun playable(move: Move) = legal?.any { MoveClassifier.sameMove(it, move) } ?: true
    if (!playable(best)) return emptyList()

    val lines = state.lines.filter { playable(it.firstMove) }
    val bestLine = lines.firstOrNull { it.variation.multiPv == 1 || MoveClassifier.sameMove(it.firstMove, best) }
    val alternatives = if (includeAlternatives) {
        lines.filter { it.variation.multiPv != 1 }
            .filter { !MoveClassifier.sameMove(it.firstMove, best) }
            .distinctBy { it.firstMove.from to it.firstMove.to }
            .map { arrow(it, best = false, position = position) }
    } else {
        emptyList()
    }
    val bestArrow = bestLine?.let { arrow(it, best = true, position = position) }
        ?: BoardArrow(best, best = true)
    // Alternatives first so the best arrow is drawn on top.
    return alternatives + bestArrow
}

private fun arrow(line: AnalysisLine, best: Boolean, position: Position?): BoardArrow {
    val variation = line.variation
    val tail = variation.moves.drop(1)
    return BoardArrow(
        move = line.firstMove,
        best = best,
        continuation = if (position == null) {
            emptyList()
        } else {
            legalTail(ChessRules.apply(position, line.firstMove), tail)
        },
        rank = variation.multiPv,
        mate = (variation.score as? Score.Mate)?.let { it.moves > 0 } == true,
    )
}

/** The longest prefix of [moves] that is really playable from [position]. */
private fun legalTail(position: Position, moves: List<Move>, limit: Int = MAX_CONTINUATION_PLIES): List<Move> {
    var current = position
    val playable = mutableListOf<Move>()
    for (move in moves.take(limit)) {
        val legal = ChessRules.legalMoves(current)
        val match = legal.firstOrNull { MoveClassifier.sameMove(it, move) } ?: break
        playable += match
        current = ChessRules.apply(current, match)
    }
    return playable
}

private const val MAX_CONTINUATION_PLIES = 6
