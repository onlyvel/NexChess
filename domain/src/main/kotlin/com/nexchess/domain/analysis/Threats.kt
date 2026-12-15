package com.nexchess.domain.analysis

import com.nexchess.domain.chess.ChessRules
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Piece
import com.nexchess.domain.chess.PieceColor
import com.nexchess.domain.chess.PieceType
import com.nexchess.domain.chess.Position
import com.nexchess.domain.chess.San
import com.nexchess.domain.chess.Square
import kotlin.math.abs

/** Material values, used only to compare what a capture wins or loses. */
object MaterialValue {
    fun of(type: PieceType): Int = when (type) {
        PieceType.PAWN -> 100
        PieceType.KNIGHT -> 320
        PieceType.BISHOP -> 330
        PieceType.ROOK -> 500
        PieceType.QUEEN -> 900
        PieceType.KING -> 20_000
    }
}

/** A piece of one side that the other side can legally capture in this position. */
data class AttackedPiece(
    val square: Square,
    val piece: Piece,
    /** Squares of the enemy pieces that can capture on [square]. */
    val attackers: List<Square>,
    /** True when the owner has a legal capture back on [square] after the first capture. */
    val canRecapture: Boolean,
    /**
     * Material the attacker wins with the first capture and, when [canRecapture],
     * the recapture that answers it, in centipawns. Deeper exchanges are not counted.
     */
    val expectedGain: Int,
) {
    /** Nothing can be captured back: the piece is simply lost if it stays. */
    val hanging: Boolean get() = !canRecapture

    /** The capture wins material even when the owner can recapture. */
    val profitable: Boolean get() = expectedGain > 0

    val canCapture: Boolean get() = attackers.isNotEmpty()
}

/** A move of the opponent that would win material one move later if nothing answers it. */
data class DangerousReply(
    val move: Move,
    val san: String,
    val gain: Int,
    /** Squares of the side under threat that the move attacks profitably. */
    val targets: List<Square>,
)

/**
 * Threats around one position, always read from the point of view of one side.
 *
 * Everything here is derived from the chess rules of the position itself - the same
 * legal move generator the board uses - so nothing is reported that the position
 * does not support. It is one move deep: [dangerousReplies] shows what the opponent
 * threatens next if the threat is not answered. It never uses engine output, so it
 * is available before the search says anything.
 */
data class ThreatReport(
    /** The position the report was read from; it is never shown for another one. */
    val position: Position,
    /** The side the report is written for. */
    val side: PieceColor,
    /** Pieces of [side] the opponent can capture right now. */
    val underAttack: List<AttackedPiece>,
    /** Legal captures [side] has available, whatever the material outcome. */
    val capturesAvailable: List<Move>,
    /** Enemy pieces attacking the king of [side]; empty means no check. */
    val kingAttackers: List<Square>,
    val dangerousReplies: List<DangerousReply> = emptyList(),
) {
    /** Pieces that would be lost outright if the opponent captured. */
    val hanging: List<AttackedPiece> get() = underAttack.filter { it.hanging }

    /** Captures that win material for the opponent even against a recapture. */
    val losingMaterial: List<AttackedPiece> get() = underAttack.filter { it.profitable }

    val kingInCheck: Boolean get() = kingAttackers.isNotEmpty()

    val hasThreats: Boolean
        get() = losingMaterial.isNotEmpty() || dangerousReplies.isNotEmpty()

    companion object {
        /**
         * Threats against [side] in [position], whoever is to move: used for the
         * position on the board and for the position after a candidate move.
         */
        fun forSide(position: Position, side: PieceColor): ThreatReport {
            val kingSquare = position.kingSquare(side)
            val kingAttackers =
                kingSquare?.let { ChessRules.attackersOf(position, it, side.opposite) }.orEmpty()
            val underAttack = attackedPieces(position, side, legalCaptures(position, side.opposite))
            return ThreatReport(
                position = position,
                side = side,
                underAttack = underAttack,
                capturesAvailable = legalCaptures(position, side),
                kingAttackers = kingAttackers,
            )
        }

        /** Threats against the side to move in [position]. */
        fun of(position: Position): ThreatReport = forSide(position, position.sideToMove)

        /**
         * The mover's own pieces the opponent could win material from once [move] is
         * played: the "becomes vulnerable" question, answered for a candidate move.
         */
        fun afterMove(position: Position, move: Move): List<AttackedPiece> {
            if (move !in ChessRules.legalMoves(position)) return emptyList()
            val mover = position.sideToMove
            val after = ChessRules.apply(position, move)
            return attackedPieces(after, mover, legalCaptures(after, mover.opposite))
                .filter { it.profitable }
        }

        /**
         * Opponent moves that win material one move later. Bounded and sorted by
         * how much they win, so it can be run when a search finishes without
         * scanning the whole tree.
         */
        fun dangerousReplies(position: Position, maximum: Int = 3): List<DangerousReply> {
            val mover = position.sideToMove
            val opponent = mover.opposite
            val replies = ChessRules.legalMoves(asIfToMove(position, opponent))
            // Threats that are already on the board are not news: only squares that
            // this reply is the first to attack are reported.
            val alreadyLosing = attackedPieces(position, mover, legalCaptures(position, opponent))
                .filter { it.profitable }
                .map { it.square }
                .toSet()
            val found = replies.mapNotNull { reply ->
                val after = ChessRules.apply(asIfToMove(position, opponent), reply)
                val targets = attackedPieces(after, mover, legalCaptures(after, opponent))
                    .filter { it.profitable && it.square !in alreadyLosing }
                if (targets.isEmpty()) {
                    null
                } else {
                    DangerousReply(
                        move = reply,
                        san = San.format(asIfToMove(position, opponent), reply),
                        gain = targets.maxOf { it.expectedGain },
                        targets = targets.map { it.square },
                    )
                }
            }
            return found.sortedByDescending { it.gain }.take(maximum)
        }

        /**
         * Pieces of [owner] that the opponent can legally capture. A square that
         * several attackers cover is reported once, with all of them.
         */
        internal fun attackedPieces(
            position: Position,
            owner: PieceColor,
            captures: List<Move>,
        ): List<AttackedPiece> {
            val attackerSide = owner.opposite
            val attackerPosition = asIfToMove(position, attackerSide)
            return captures
                .filter { position[it.from]?.color == attackerSide && position[it.to] != null }
                .groupBy { it.to }
                .mapNotNull { (square, moves) ->
                    // A king is never captured, so it is not a material threat.
                    val victim = position[square]?.takeIf { it.type != PieceType.KING }
                        ?: return@mapNotNull null
                    val attackers = moves.map { it.from }
                    val cheapest = attackers
                        .mapNotNull { position[it] }
                        .minOfOrNull { MaterialValue.of(it.type) }
                        ?: return@mapNotNull null
                    val after = ChessRules.apply(attackerPosition, moves.first())
                    val recapture = canRecapture(after, owner, square)
                    AttackedPiece(
                        square = square,
                        piece = victim,
                        attackers = attackers,
                        canRecapture = recapture,
                        expectedGain = if (recapture) {
                            MaterialValue.of(victim.type) - cheapest
                        } else {
                            MaterialValue.of(victim.type)
                        },
                    )
                }
        }

        /** Legal captures [by] has: the pieces, plus en passant when it applies. */
        private fun legalCaptures(position: Position, by: PieceColor): List<Move> {
            val forBy = asIfToMove(position, by)
            return ChessRules.legalMoves(forBy).filter { move ->
                position[move.to] != null || move.to == forBy.enPassantTarget
            }
        }

        /** True when [owner] has any legal move landing on [square], i.e. a capture back. */
        private fun canRecapture(position: Position, owner: PieceColor, square: Square): Boolean {
            val forOwner = asIfToMove(position, owner)
            return forOwner[square] != null &&
                ChessRules.legalMoves(forOwner).any { it.to == square }
        }

        /**
         * [position] with [by] to move. Only used to ask what moves [by] would have
         * here; the en passant square is dropped because it describes the other
         * side's last move, not this one's rights.
         */
        internal fun asIfToMove(position: Position, by: PieceColor): Position =
            if (position.sideToMove == by) {
                position
            } else {
                position.copy(sideToMove = by, enPassantTarget = null)
            }

        /** Distance in full moves to a mate score, for describing a mate threat. */
        internal fun mateDistance(score: com.nexchess.domain.engine.Score): Int? =
            (score as? com.nexchess.domain.engine.Score.Mate)?.let { abs(it.moves) }
    }
}
