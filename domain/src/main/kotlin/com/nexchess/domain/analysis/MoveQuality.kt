package com.nexchess.domain.analysis

import com.nexchess.domain.chess.Fen
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.chess.San
import com.nexchess.domain.engine.Score
import kotlin.math.abs

/** How good a played move was, judged only from engine search results. */
enum class MoveQuality {
    BEST,
    EXCELLENT,
    GOOD,
    BOOK,
    INACCURACY,
    MISTAKE,
    BLUNDER,
}

/**
 * The evaluation a move may give away before it is called anything worse, in
 * centipawns from the point of view of the side that played it.
 *
 * [minimumDepth] is the search depth both positions need before a move is judged at
 * all: below it the comparison is not evidence, so no label is produced.
 */
data class MoveQualityThresholds(
    val excellentLossCp: Int = 20,
    val goodLossCp: Int = 50,
    val inaccuracyLossCp: Int = 100,
    val mistakeLossCp: Int = 200,
    val minimumDepth: Int = 12,
) {
    /**
     * The same thresholds, ordered and clamped. Stored values are normalised
     * through this, so a hand-edited setting can never invert the ladder: the four
     * losses are sorted and the depth is brought into range.
     */
    fun coerced(): MoveQualityThresholds {
        val losses = listOf(excellentLossCp, goodLossCp, inaccuracyLossCp, mistakeLossCp)
            .map { it.coerceAtLeast(0) }
            .sorted()
        return MoveQualityThresholds(
            excellentLossCp = losses[0],
            goodLossCp = losses[1],
            inaccuracyLossCp = losses[2],
            mistakeLossCp = losses[3],
            minimumDepth = minimumDepth.coerceIn(MINIMUM_DEPTH_RANGE),
        )
    }

    companion object {
        val DEFAULTS = MoveQualityThresholds()
        val MINIMUM_DEPTH_RANGE = 4..30
    }
}

/**
 * The evidence for one played move. [before] belongs to the mover, [after] to the
 * opponent who is to move in the position the move produced; both depths are the
 * depths the engine actually reached, so a comparison can be refused.
 */
data class MoveComparison(
    val move: Move,
    val before: Score,
    val beforeDepth: Int,
    /** The engine's own choice in the position before the move, when it named one. */
    val bestMove: Move?,
    val after: Score,
    val afterDepth: Int,
)

/** The verdict for one ply of the game, with everything it was based on. */
data class MoveAssessment(
    /** Zero for the first move of the game. */
    val ply: Int,
    val move: Move,
    val san: String,
    val quality: MoveQuality,
    /** Centipawns given away by the mover. 0 or negative means nothing was lost. */
    val lossCp: Int,
    /** The shallower of the two search depths behind the verdict. */
    val depth: Int,
) {
    val isMistakeOrWorse: Boolean
        get() = quality == MoveQuality.INACCURACY ||
            quality == MoveQuality.MISTAKE ||
            quality == MoveQuality.BLUNDER
}

/**
 * A small built-in book of the first moves of the main openings, so standard
 * opening moves are not called inaccuracies. It holds four positions only: the
 * starting position, the position after 1.e4, the position after 1.d4, and the
 * position after 1.e4 e5. Every later move is judged from engine output alone.
 */
class OpeningBook private constructor(private val entries: Map<String, Set<String>>) {
    fun allows(position: Position, move: Move): Boolean =
        entries[key(position)].orEmpty().contains(move.uci)

    private fun key(position: Position): String =
        // Placement, side to move and castling rights; move counters and the en
        // passant square cannot change which opening this is.
        Fen.format(position).split(' ').take(3).joinToString(" ")

    companion object {
        private const val START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq"
        private const val AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq"
        private const val AFTER_D4 = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq"
        private const val AFTER_E4_E5 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq"

        val standard = OpeningBook(
            mapOf(
                START to setOf("e2e4", "d2d4", "g1f3", "c2c4"),
                AFTER_E4 to setOf("e7e5", "c7c5", "e7e6", "c7c6"),
                AFTER_D4 to setOf("d7d5", "g8f6"),
                AFTER_E4_E5 to setOf("g1f3", "f1c4", "b1c3"),
            ),
        )

        /** A book that knows nothing, for comparisons and tests. */
        val empty = OpeningBook(emptyMap())
    }
}

object MoveClassifier {
    /** A mate is worth more than any material score, so mates rank above everything. */
    const val MATE_CP = 30_000

    /**
     * A score as centipawns, from the point of view of the side the score describes.
     * Mates stay ordered among themselves: the quicker mate is the larger number.
     */
    fun centipawns(score: Score): Int = when (score) {
        is Score.Centipawns -> score.value
        is Score.Mate -> if (score.moves > 0) MATE_CP - score.moves else -MATE_CP + abs(score.moves)
    }

    /**
     * Classifies [comparison] played from [before], or returns null when the searches
     * behind it were not deep enough to judge the move. Nothing is guessed.
     */
    fun classify(
        before: Position,
        comparison: MoveComparison,
        thresholds: MoveQualityThresholds = MoveQualityThresholds(),
        book: OpeningBook = OpeningBook.standard,
    ): MoveQuality? {
        val depth = minOf(comparison.beforeDepth, comparison.afterDepth)
        if (depth < thresholds.minimumDepth) return null
        val valid = thresholds.coerced()

        if (book.allows(before, comparison.move)) return MoveQuality.BOOK

        val beforeCp = centipawns(comparison.before)
        // The second score is from the opponent's point of view, so it is flipped
        // before it can be compared with the evaluation the mover started from.
        val loss = beforeCp - (-centipawns(comparison.after))

        if (comparison.bestMove != null && sameMove(comparison.bestMove, comparison.move)) {
            return MoveQuality.BEST
        }
        return when {
            loss <= valid.excellentLossCp -> MoveQuality.EXCELLENT
            loss <= valid.goodLossCp -> MoveQuality.GOOD
            loss <= valid.inaccuracyLossCp -> MoveQuality.INACCURACY
            loss <= valid.mistakeLossCp -> MoveQuality.MISTAKE
            else -> MoveQuality.BLUNDER
        }
    }

    /** The assessment for the move in [comparison], or null when it cannot be judged. */
    fun assess(
        ply: Int,
        before: Position,
        comparison: MoveComparison,
        thresholds: MoveQualityThresholds = MoveQualityThresholds(),
        book: OpeningBook = OpeningBook.standard,
    ): MoveAssessment? {
        val quality = classify(before, comparison, thresholds, book) ?: return null
        val loss = centipawns(comparison.before) - (-centipawns(comparison.after))
        return MoveAssessment(
            ply = ply,
            move = comparison.move,
            san = San.format(before, comparison.move),
            quality = quality,
            lossCp = loss.coerceAtLeast(0),
            depth = minOf(comparison.beforeDepth, comparison.afterDepth),
        )
    }

    fun sameMove(first: Move, second: Move): Boolean =
        first.from == second.from && first.to == second.to && first.promotion == second.promotion
}
