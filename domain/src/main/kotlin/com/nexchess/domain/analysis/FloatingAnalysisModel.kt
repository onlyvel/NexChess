package com.nexchess.domain.analysis

import com.nexchess.domain.chess.Game
import com.nexchess.domain.chess.GameStatus
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.PieceColor
import com.nexchess.domain.engine.Score
import com.nexchess.domain.engine.ScoreText
import kotlin.math.exp

enum class RunStatus { PAUSED, SEARCHING, FINISHED, GAME_OVER, ERROR }

/** What the numbers say, in words the window can label. */
enum class Verdict {
    NONE,
    EQUAL,
    WHITE_ADVANTAGE,
    BLACK_ADVANTAGE,
    FORCED_MATE_WHITE,
    FORCED_MATE_BLACK,
    CHECKMATE_WHITE_WON,
    CHECKMATE_BLACK_WON,
    DRAW,
}

data class LineSummary(
    val rank: Int,
    val evalText: String,
    val san: List<String>,
    val firstMove: Move,
)

/** Everything the floating window shows, derived from real analysis state only. */
data class FloatingAnalysisModel(
    val status: RunStatus,
    val verdict: Verdict,
    /** White's point of view, e.g. `+0.30`, `M2`, `-M3`. Null when there is no result. */
    val evalText: String?,
    val bestMoveSan: String?,
    val depth: Int?,
    /** Moves to mate, positive when White mates. Only for a forced mate found by the engine. */
    val mateIn: Int?,
    /** Share of the bar White owns, 0..1, or null without a result. */
    val whiteShare: Float?,
    val lines: List<LineSummary>,
    val arrows: List<BoardArrow>,
    val error: String?,
    /** Threats against the side to move, from the chess rules of this position. */
    val threats: ThreatReport? = null,
    /** Pieces the recommended move would leave en prise, when that was worked out. */
    val vulnerableAfterBest: List<AttackedPiece> = emptyList(),
    /** The verdict for the move that led to this position, when it could be judged. */
    val lastMove: MoveAssessment? = null,
) {
    val hasResult: Boolean get() = evalText != null

    companion object {
        /** Differences smaller than this, in centipawns, are called equal. */
        const val EQUAL_BAND_CP = 30

        fun from(
            state: AnalysisState,
            game: Game,
            showArrows: Boolean = true,
            showAlternatives: Boolean = true,
        ): FloatingAnalysisModel {
            val position = game.position
            val gameStatus = game.status
            if (gameStatus.isOver) return gameOver(gameStatus, position.sideToMove, state)

            val current = state.forPosition(position)
            val top = current.lines.firstOrNull()
            val sign = if (position.sideToMove == PieceColor.WHITE) 1 else -1
            val score = top?.variation?.score
            val status = when {
                current.error != null -> RunStatus.ERROR
                !current.enabled -> RunStatus.PAUSED
                current.searching -> RunStatus.SEARCHING
                else -> RunStatus.FINISHED
            }
            val arrows = if (showArrows) analysisArrows(current, showAlternatives) else emptyList()
            return FloatingAnalysisModel(
                status = status,
                verdict = score?.let { verdict(it, sign) } ?: Verdict.NONE,
                evalText = score?.let { ScoreText.format(it, position.sideToMove) },
                bestMoveSan = current.bestMoveSan.takeIf { current.bestMove != null },
                depth = top?.variation?.depth,
                mateIn = (score as? Score.Mate)?.let { it.moves * sign }?.takeIf { it != 0 },
                whiteShare = score?.let { EvalBar.whiteShare(it, position.sideToMove) },
                lines = current.lines.map {
                    LineSummary(
                        rank = it.variation.multiPv,
                        evalText = ScoreText.format(it.variation.score, position.sideToMove),
                        san = it.san,
                        firstMove = it.firstMove,
                    )
                },
                arrows = arrows,
                error = current.error,
                threats = current.threats,
                vulnerableAfterBest = current.vulnerableAfterBest,
                lastMove = current.lastMove,
            )
        }

        private fun gameOver(status: GameStatus, sideToMove: PieceColor, state: AnalysisState) =
            FloatingAnalysisModel(
                status = RunStatus.GAME_OVER,
                verdict = when {
                    status != GameStatus.CHECKMATE -> Verdict.DRAW
                    // The side to move is the one that has been mated.
                    sideToMove == PieceColor.WHITE -> Verdict.CHECKMATE_BLACK_WON
                    else -> Verdict.CHECKMATE_WHITE_WON
                },
                evalText = null,
                bestMoveSan = null,
                depth = null,
                mateIn = null,
                whiteShare = when {
                    status != GameStatus.CHECKMATE -> 0.5f
                    sideToMove == PieceColor.WHITE -> 0f
                    else -> 1f
                },
                lines = emptyList(),
                arrows = emptyList(),
                error = state.error,
            )

        private fun verdict(score: Score, sign: Int): Verdict = when (score) {
            is Score.Mate -> when {
                score.moves == 0 -> Verdict.NONE
                score.moves * sign > 0 -> Verdict.FORCED_MATE_WHITE
                else -> Verdict.FORCED_MATE_BLACK
            }
            is Score.Centipawns -> when {
                score.value * sign > EQUAL_BAND_CP -> Verdict.WHITE_ADVANTAGE
                score.value * sign < -EQUAL_BAND_CP -> Verdict.BLACK_ADVANTAGE
                else -> Verdict.EQUAL
            }
        }
    }
}

object EvalBar {
    /** Maps a score to White's share of the bar: logistic in centipawns, full for mate. */
    fun whiteShare(score: Score, sideToMove: PieceColor): Float {
        val sign = if (sideToMove == PieceColor.WHITE) 1 else -1
        return when (score) {
            is Score.Mate -> when {
                score.moves == 0 -> if (sign == 1) 0f else 1f
                score.moves * sign > 0 -> 1f
                else -> 0f
            }
            is Score.Centipawns ->
                (1.0 / (1.0 + exp(-score.value * sign / 400.0))).toFloat().coerceIn(0.02f, 0.98f)
        }
    }
}
