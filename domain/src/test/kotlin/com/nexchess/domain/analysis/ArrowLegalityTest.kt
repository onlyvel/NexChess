package com.nexchess.domain.analysis

import com.nexchess.domain.chess.ChessRules
import com.nexchess.domain.chess.Fen
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.engine.PrincipalVariation
import com.nexchess.domain.engine.Score
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private fun m(text: String): Move = Move.fromUci(text)!!
private fun p(fen: String): Position = Fen.parse(fen).getOrThrow()

private fun line(multiPv: Int, moves: List<String>, score: Score = Score.Centipawns(20)): AnalysisLine =
    AnalysisLine(PrincipalVariation(multiPv, 16, score, moves.map(::m)), listOf("pv"))

private fun state(
    position: Position?,
    lines: List<AnalysisLine>,
    best: Move? = lines.firstOrNull()?.firstMove,
): AnalysisState = AnalysisState(
    enabled = true,
    searching = false,
    position = position,
    lines = lines,
    bestMove = best,
)

class ArrowLegalityTest {

    private val start = Position.initial

    @Test
    fun theContinuationStopsWhereTheLineCeasesToBePlayable() {
        val playable = analysisArrows(state(start, listOf(line(1, listOf("e2e4", "e7e5", "f1c4")))))
        val arrow = playable.single()
        assertTrue(arrow.best)
        assertEquals(listOf("e7e5", "f1c4"), arrow.continuation.map { it.uci })

        // e7e4 is not a move, so the preview stops at the move before it.
        val broken = analysisArrows(state(start, listOf(line(1, listOf("e2e4", "e7e4", "f1c4")))))
        assertTrue(broken.single().continuation.isEmpty())
    }

    @Test
    fun anAlternativeThatIsNotLegalForTheSideToMoveIsNotDrawn() {
        val afterE4 = ChessRules.apply(start, m("e2e4"))
        val arrows = analysisArrows(
            state(
                afterE4,
                listOf(
                    line(1, listOf("e7e5")),
                    // White's move in a position where Black is to move.
                    line(2, listOf("e2e4")),
                    line(3, listOf("g8f6")),
                ),
            ),
        )
        assertEquals(listOf("g8f6", "e7e5"), arrows.map { it.move.uci })
        assertTrue(arrows.none { it.move.from == m("e2e4").from && it.move.to == m("e2e4").to })
    }

    @Test
    fun nothingIsDrawnWhenTheRecommendedMoveIsNotPlayableHere() {
        val arrows = analysisArrows(state(start, listOf(line(1, listOf("e7e5"))), best = m("e7e5")))
        assertTrue(arrows.isEmpty())
    }

    @Test
    fun aMatingLineIsMarkedAsSuchAndKeepsItsRank() {
        val arrow = analysisArrows(state(start, listOf(line(1, listOf("e2e4", "e7e5"), Score.Mate(3))))).single()
        assertTrue(arrow.mate)
        assertEquals(1, arrow.rank)
        assertEquals(listOf("e7e5"), arrow.continuation.map { it.uci })

        val quiet = analysisArrows(state(start, listOf(line(1, listOf("e2e4"), Score.Centipawns(30))))).single()
        assertFalse(quiet.mate)
    }

    @Test
    fun alternativesAreDistinctAndTheBestArrowComesLast() {
        val arrows = analysisArrows(
            state(
                start,
                listOf(line(1, listOf("e2e4")), line(2, listOf("d2d4")), line(3, listOf("d2d4"))),
            ),
        )
        assertEquals(2, arrows.size)
        assertFalse(arrows.first().best)
        assertTrue(arrows.last().best)
    }

    @Test
    fun withoutAPositionTheArrowsAreStillProducedAndLegalityIsSimplyNotChecked() {
        val arrows = analysisArrows(state(null, listOf(line(1, listOf("e2e4", "e7e5")))))
        assertEquals(1, arrows.size)
        // No position means the continuation cannot be verified, so none is offered.
        assertTrue(arrows.single().continuation.isEmpty())
    }
}
