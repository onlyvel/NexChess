package com.nexchess.domain.analysis

import com.nexchess.domain.chess.ChessRules
import com.nexchess.domain.chess.Fen
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.chess.Square
import com.nexchess.domain.engine.AnalysisEvent
import com.nexchess.domain.engine.AnalysisRequest
import com.nexchess.domain.engine.ChessEngine
import com.nexchess.domain.engine.EngineStatus
import com.nexchess.domain.engine.PrincipalVariation
import com.nexchess.domain.engine.Score
import com.nexchess.domain.position.InMemoryPositionRepository
import com.nexchess.domain.settings.AnalysisLimits
import com.nexchess.domain.settings.SettingsRepository
import com.nexchess.domain.settings.ThemeMode
import com.nexchess.domain.settings.UserSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Engine that answers every request with the first legal move of the position it
 * was given, at a fixed depth and a score chosen by how many moves were played.
 * It is therefore always a legal line, and always the same line for the same ply.
 */
private class ScriptedEngine(
    private val depth: Int,
    private val scoreForPly: (Int) -> Score,
) : ChessEngine {
    override val status: StateFlow<EngineStatus> = MutableStateFlow(EngineStatus.Idle)

    override fun analyze(request: AnalysisRequest): Flow<AnalysisEvent> = flow {
        var position = Fen.parse(request.fen).getOrThrow()
        for (move in request.moves) position = ChessRules.apply(position, move)
        val move = ChessRules.legalMoves(position).first()
        emit(
            AnalysisEvent.Line(
                PrincipalVariation(1, depth, scoreForPly(request.moves.size), listOf(move)),
            ),
        )
        emit(AnalysisEvent.Finished(move))
    }

    override suspend fun shutdown() = Unit
}

private class QualitySettings : SettingsRepository {
    override val settings = MutableStateFlow(UserSettings(analysis = AnalysisLimits(depth = 8, multiPv = 1)))
    override suspend fun setThemeMode(mode: ThemeMode) = Unit
    override suspend fun setShowCoordinates(show: Boolean) = Unit
    override suspend fun setShowLegalMoves(show: Boolean) = Unit
    override suspend fun setShowEngineArrows(show: Boolean) = Unit
    override suspend fun setAnalysisLimits(limits: AnalysisLimits) = Unit
    override suspend fun setShowAlternativeArrows(show: Boolean) = Unit
    override suspend fun setFloatingExpandedByDefault(expanded: Boolean) = Unit
}

class MoveReviewIntegrationTest {

    private var scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    @After
    fun tearDown() = scope.cancel()

    private fun controller(
        engine: ChessEngine,
        positions: InMemoryPositionRepository,
        review: MoveReviewRepository = InMemoryMoveReviewRepository(),
    ): AnalysisController {
        scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        return AnalysisController(engine, positions, QualitySettings(), scope, review, OpeningBook.empty)
    }

    private fun await(condition: () -> Boolean) = runBlocking {
        withTimeout(10_000) { while (!condition()) delay(10) }
    }

    @Test
    fun aPlayedMoveIsJudgedByComparingTheEvaluationBeforeWithTheOneAfter() {
        val positions = InMemoryPositionRepository()
        val review = InMemoryMoveReviewRepository()
        val controller = controller(
            ScriptedEngine(depth = 16) { ply -> if (ply == 0) Score.Centipawns(30) else Score.Centipawns(-20) },
            positions,
            review,
        )
        controller.start()
        await { controller.state.value.bestMove != null && !controller.state.value.searching }

        assertTrue(positions.play(Move.fromUci("d2d4")!!))
        await { controller.state.value.lastMove != null }

        val assessment = controller.state.value.lastMove!!
        // The first move of the game is ply zero; it stays while it is on the board.
        assertEquals(0, assessment.ply)
        assertEquals("d4", assessment.san)
        assertEquals(MoveQuality.EXCELLENT, assessment.quality)
        // 30 centipawns before, 20 for the mover after the reply: ten given away.
        assertEquals(10, assessment.lossCp)
        assertEquals(16, assessment.depth)
        assertEquals(assessment, review.review.value.at(0))
    }

    @Test
    fun aThrownAwayMateIsABlunderRatherThanADrawingLine() {
        val positions = InMemoryPositionRepository()
        val controller = controller(
            ScriptedEngine(depth = 16) { ply -> if (ply == 0) Score.Centipawns(30) else Score.Mate(2) },
            positions,
        )
        controller.start()
        await { controller.state.value.bestMove != null && !controller.state.value.searching }

        assertTrue(positions.play(Move.fromUci("d2d4")!!))
        await { controller.state.value.lastMove != null }
        assertEquals(MoveQuality.BLUNDER, controller.state.value.lastMove!!.quality)
    }

    @Test
    fun aMoveIsNotJudgedWhileTheSearchesAreTooShallow() {
        val positions = InMemoryPositionRepository()
        val review = InMemoryMoveReviewRepository()
        val controller = controller(
            ScriptedEngine(depth = 6) { Score.Centipawns(30) },
            positions,
            review,
        )
        controller.start()
        await { controller.state.value.bestMove != null && !controller.state.value.searching }

        assertTrue(positions.play(Move.fromUci("d2d4")!!))
        await { !controller.state.value.searching && controller.state.value.position == positions.game.value.position }
        runBlocking { delay(50) }
        assertNull(controller.state.value.lastMove)
        assertTrue(review.review.value.plies.isEmpty())
    }

    @Test
    fun undoDropsTheVerdictOfAMoveThatIsNoLongerOnTheBoard() {
        val positions = InMemoryPositionRepository()
        val review = InMemoryMoveReviewRepository()
        val controller = controller(
            ScriptedEngine(depth = 16) { ply -> if (ply == 0) Score.Centipawns(30) else Score.Centipawns(-20) },
            positions,
            review,
        )
        controller.start()
        await { controller.state.value.bestMove != null && !controller.state.value.searching }
        assertTrue(positions.play(Move.fromUci("d2d4")!!))
        await { review.review.value.at(0) != null }

        positions.undo()
        await { review.review.value.plies.isEmpty() }
        assertNull(controller.state.value.lastMove)
    }

    @Test
    fun threatsComeFromTheRulesOfThePositionThatIsOnTheBoard() {
        val positions = InMemoryPositionRepository()
        val controller = controller(ScriptedEngine(depth = 16) { Score.Centipawns(0) }, positions)
        controller.start()
        assertTrue(positions.loadFen("4k3/8/8/3p4/4N3/8/8/4K3 w - - 0 1").isSuccess)

        await { controller.state.value.threats?.position == positions.game.value.position }
        val report = controller.state.value.threats!!
        assertNotNull(report)
        assertEquals(com.nexchess.domain.chess.PieceColor.WHITE, report.side)
        assertEquals(listOf(Square.parse("e4")), report.hanging.map { it.square })
        assertTrue(report.dangerousReplies.isEmpty() || report.hasThreats)
    }

    @Test
    fun theThreatsAreRefreshedWhenThePositionChanges() {
        val positions = InMemoryPositionRepository()
        val controller = controller(ScriptedEngine(depth = 16) { Score.Centipawns(0) }, positions)
        controller.start()
        await { controller.state.value.threats != null }
        assertTrue(controller.state.value.threats!!.hanging.isEmpty())

        positions.play(Move.fromUci("e2e4")!!)
        await { controller.state.value.position == positions.game.value.position }
        await { controller.state.value.threats?.side == com.nexchess.domain.chess.PieceColor.BLACK }
        assertEquals(
            com.nexchess.domain.chess.PieceColor.BLACK,
            controller.state.value.threats!!.side,
        )
    }

    @Test
    fun dangerousRepliesAreAddedOnceTheSearchForThePositionHasFinished() {
        val positions = InMemoryPositionRepository()
        val controller = controller(ScriptedEngine(depth = 16) { Score.Centipawns(0) }, positions)
        controller.start()
        assertTrue(positions.loadFen("4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1").isSuccess)

        await { controller.state.value.searching.not() && controller.state.value.threats?.position == positions.game.value.position }
        val replies = controller.state.value.threats!!.dangerousReplies
        assertTrue(replies.isNotEmpty())
        assertTrue(replies.all { it.gain >= MaterialValue.of(com.nexchess.domain.chess.PieceType.PAWN) })
        assertTrue(replies.any { Square.parse("c1") in it.targets })
    }
}
