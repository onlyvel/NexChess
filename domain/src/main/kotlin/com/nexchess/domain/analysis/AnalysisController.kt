package com.nexchess.domain.analysis

import com.nexchess.domain.chess.ChessRules
import com.nexchess.domain.chess.Fen
import com.nexchess.domain.chess.Game
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.chess.San
import com.nexchess.domain.engine.AnalysisEvent
import com.nexchess.domain.engine.AnalysisRequest
import com.nexchess.domain.engine.ChessEngine
import com.nexchess.domain.engine.EngineUnavailableException
import com.nexchess.domain.engine.PrincipalVariation
import com.nexchess.domain.engine.Score
import com.nexchess.domain.position.PositionRepository
import com.nexchess.domain.settings.AnalysisLimits
import com.nexchess.domain.settings.SettingsRepository
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

/** An engine line whose moves have been checked against the chess rules. */
data class AnalysisLine(
    val variation: PrincipalVariation,
    /** The first moves of the line in algebraic notation. */
    val san: List<String>,
) {
    val firstMove: Move get() = variation.moves.first()
}

data class AnalysisState(
    /** True while the user wants analysis; it follows the board until stopped. */
    val enabled: Boolean = false,
    val searching: Boolean = false,
    /** The position the results belong to. Never show them for another one. */
    val position: Position? = null,
    /** Best line first. */
    val lines: List<AnalysisLine> = emptyList(),
    val bestMove: Move? = null,
    val bestMoveSan: String? = null,
    val error: String? = null,
    /**
     * Threats against the side to move, derived from the rules of [position] rather
     * than from the search, so they are right from the first frame.
     */
    val threats: ThreatReport? = null,
    /** What the recommended move would leave en prise, once it has been worked out. */
    val vulnerableAfterBest: List<AttackedPiece> = emptyList(),
    /** The verdict for the move that produced [position], when it could be judged. */
    val lastMove: MoveAssessment? = null,
) {
    /** These results if they describe [current], otherwise only the on/off state. */
    fun forPosition(current: Position): AnalysisState =
        if (position == current) this else AnalysisState(enabled = enabled, error = error)
}

/** The settings a search depends on, so a change in either one restarts it. */
private data class SearchPreferences(
    val limits: AnalysisLimits,
    val thresholds: MoveQualityThresholds,
)

/** What the position before a played move said, kept until the reply is judged. */
private data class PendingMove(
    val ply: Int,
    val move: Move,
    val before: Position,
    val beforeScore: Score,
    val beforeDepth: Int,
    val bestMove: Move?,
)

/**
 * Runs the engine on whatever is on the board while analysis is switched on.
 * A new position or new limits cancel the running search before starting another.
 *
 * It also judges the moves already played: while it followed the position before
 * the move it kept that position's best evaluation, and it compares that with the
 * evaluation of the position the move produced. A move is only classified once
 * both searches reached the configured minimum depth, and the verdict is stored
 * in [review].
 */
class AnalysisController(
    private val engine: ChessEngine,
    private val positions: PositionRepository,
    private val settings: SettingsRepository,
    private val scope: CoroutineScope,
    /** Keeps the verdicts of the current game; in memory unless one is supplied. */
    private val review: MoveReviewRepository = InMemoryMoveReviewRepository(),
    /** A small built-in book, so standard opening moves are not called mistakes. */
    private val book: OpeningBook = OpeningBook.standard,
) {
    private val mutableState = MutableStateFlow(AnalysisState())
    val state: StateFlow<AnalysisState> = mutableState.asStateFlow()

    /** Identifies the current search, so a cancelled one can no longer publish. */
    private val generation = AtomicLong()
    private var job: Job? = null

    /** The move waiting for the reply's evaluation before it can be judged. */
    private var pending: PendingMove? = null

    /** The recommended move the vulnerability list was last worked out for. */
    private var vulnerableFor: Move? = null

    @Synchronized
    fun start() {
        if (job?.isActive == true && mutableState.value.enabled) return
        job?.cancel()
        mutableState.update { it.copy(enabled = true, error = null) }
        job = scope.launch {
            val limits = settings.settings
                .map { SearchPreferences(it.analysis, it.quality) }
                .distinctUntilChanged()
            combine(positions.game, limits) { game, current -> game to current }
                .distinctUntilChanged()
                .collectLatest { (game, current) -> search(game, current) }
        }
    }

    /** Stops searching and keeps the latest results on screen. */
    @Synchronized
    fun stop() {
        generation.incrementAndGet()
        job?.cancel()
        job = null
        pending = null
        mutableState.update { it.copy(enabled = false, searching = false) }
    }

    /** Stops and also releases the engine, for when the app leaves the foreground. */
    fun release() {
        stop()
        scope.launch { engine.shutdown() }
    }

    private suspend fun search(game: Game, preferences: SearchPreferences) {
        val id = generation.incrementAndGet()
        fun publish(change: (AnalysisState) -> AnalysisState) {
            mutableState.update { if (generation.get() == id) change(it) else it }
        }

        val position = game.position
        val over = game.status.isOver
        // Verdicts belong to the moves on the board: undo, reset or a new position drops them.
        review.retain(game.moves.size)
        pending = pendingMove(game, preferences)
        vulnerableFor = null

        publish {
            AnalysisState(
                enabled = true,
                searching = !over,
                position = position,
                threats = ThreatReport.of(position),
            )
        }
        if (over) return

        val request = AnalysisRequest(
            fen = Fen.format(game.startPosition),
            moves = game.moves.map { it.move },
            multiPv = preferences.limits.multiPv,
            maxDepth = preferences.limits.depth,
            moveTimeMillis = preferences.limits.moveTimeSeconds * 1_000L,
        )
        try {
            engine.analyze(request).collect { event ->
                when (event) {
                    is AnalysisEvent.Line -> {
                        val line = toLine(position, event.variation) ?: return@collect
                        publish { it.withLine(line) }
                        judgePlayedMove(position, line, preferences, ::publish)
                        trackVulnerability(position, line, ::publish)
                    }
                    is AnalysisEvent.Finished -> {
                        val best = event.bestMove?.takeIf { it in ChessRules.legalMoves(position) }
                        publish {
                            it.copy(
                                searching = false,
                                bestMove = best,
                                bestMoveSan = best?.let { move -> San.format(position, move) },
                            )
                        }
                        // Both extra scans are bounded and run once per position.
                        judgePlayedMove(position, null, preferences, ::publish)
                        publish { current ->
                            current.copy(
                                threats = current.threats?.copy(
                                    dangerousReplies = ThreatReport.dangerousReplies(position),
                                ),
                            )
                        }
                    }
                }
            }
        } catch (error: EngineUnavailableException) {
            publish { it.copy(enabled = false, searching = false, error = error.message) }
        }
    }

    /**
     * The move that produced the position now on the board has to be compared with
     * the evaluation of the position before it. That data comes from the state the
     * previous search left behind, so no extra search of the earlier position is
     * needed; without it nothing is classified.
     */
    private fun pendingMove(game: Game, preferences: SearchPreferences): PendingMove? {
        val played = game.moves.lastOrNull() ?: return null
        val previous = mutableState.value
        if (previous.position != played.positionBefore) return null
        val top = previous.lines.firstOrNull { it.variation.multiPv == 1 } ?: return null
        if (top.variation.depth < preferences.thresholds.coerced().minimumDepth) return null
        return PendingMove(
            ply = game.moves.size - 1,
            move = played.move,
            before = played.positionBefore,
            beforeScore = top.variation.score,
            beforeDepth = top.variation.depth,
            bestMove = previous.bestMove,
        )
    }

    /**
     * Judges the pending move with the best line the current position has produced
     * so far. Called for every update of the best line and once more when the search
     * finishes, so the verdict always rests on the deepest evidence available.
     */
    private fun judgePlayedMove(
        position: Position,
        bestLine: AnalysisLine?,
        preferences: SearchPreferences,
        publish: ((AnalysisState) -> AnalysisState) -> Unit,
    ) {
        val waiting = pending ?: return
        val line = (bestLine?.takeIf { it.variation.multiPv == 1 } ?: mutableState.value.lines.firstOrNull {
            it.variation.multiPv == 1
        }) ?: return
        if (line.variation.depth < preferences.thresholds.coerced().minimumDepth) return
        val comparison = MoveComparison(
            move = waiting.move,
            before = waiting.beforeScore,
            beforeDepth = waiting.beforeDepth,
            bestMove = waiting.bestMove,
            after = line.variation.score,
            afterDepth = line.variation.depth,
        )
        val assessment = MoveClassifier.assess(
            ply = waiting.ply,
            before = waiting.before,
            comparison = comparison,
            thresholds = preferences.thresholds,
            book = book,
        ) ?: return
        if (review.review.value.at(assessment.ply)?.depth ?: -1 >= assessment.depth) {
            // Nothing newer than what is already stored.
            publish { it.copy(lastMove = assessment) }
            return
        }
        review.record(assessment)
        publish { it.copy(lastMove = assessment) }
    }

    /** What the recommended move would leave en prise, worked out when it changes. */
    private fun trackVulnerability(
        position: Position,
        line: AnalysisLine,
        publish: ((AnalysisState) -> AnalysisState) -> Unit,
    ) {
        if (line.variation.multiPv != 1) return
        val move = line.firstMove
        if (vulnerableFor?.let { MoveClassifier.sameMove(it, move) } == true) return
        vulnerableFor = move
        val vulnerable = ThreatReport.afterMove(position, move)
        publish { it.copy(vulnerableAfterBest = vulnerable) }
    }

    private fun AnalysisState.withLine(line: AnalysisLine): AnalysisState {
        val updated = (lines.filter { it.variation.multiPv != line.variation.multiPv } + line)
            .sortedBy { it.variation.multiPv }
        val best = updated.first()
        return copy(lines = updated, bestMove = best.firstMove, bestMoveSan = best.san.first())
    }

    /** Null when not even the first move is legal here. */
    private fun toLine(start: Position, variation: PrincipalVariation): AnalysisLine? {
        var position = start
        val san = mutableListOf<String>()
        for (move in variation.moves.take(MAX_SAN_PLIES)) {
            if (move !in ChessRules.legalMoves(position)) break
            san += San.format(position, move)
            position = ChessRules.apply(position, move)
        }
        return if (san.isEmpty()) null else AnalysisLine(variation, san)
    }

    private companion object {
        const val MAX_SAN_PLIES = 10
    }
}
