package com.nexchess.domain.analysis

import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.Position
import com.nexchess.domain.engine.Score
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Test

private fun mv(text: String): Move = Move.fromUci(text)!!

class MoveQualityTest {

    private val start: Position = Position.initial
    /** The engine's own choice in the starting position; never the move under test. */
    private val engineChoice = mv("e2e4")
    private val played = mv("a2a3")

    private fun comparison(
        before: Score,
        after: Score,
        beforeDepth: Int = 16,
        afterDepth: Int = 16,
        move: Move = played,
    ) = MoveComparison(move, before, beforeDepth, engineChoice, after, afterDepth)

    @Test
    fun scoresBecomeComparableCentipawnsAndMatesStayOrdered() {
        assertEquals(50, MoveClassifier.centipawns(Score.Centipawns(50)))
        assertEquals(-50, MoveClassifier.centipawns(Score.Centipawns(-50)))
        assertEquals(MoveClassifier.MATE_CP - 2, MoveClassifier.centipawns(Score.Mate(2)))
        assertEquals(-MoveClassifier.MATE_CP, MoveClassifier.centipawns(Score.Mate(0)))
        // A mate in two is worth more than a mate in five.
        assertTrue(
            MoveClassifier.centipawns(Score.Mate(2)) > MoveClassifier.centipawns(Score.Mate(5))
        )
        assertTrue(
            MoveClassifier.centipawns(Score.Mate(-5)) > MoveClassifier.centipawns(Score.Mate(-2))
        )
    }

    @Test
    fun theEngineChoiceIsBestAndAnythingElseIsJudgedByWhatItGaveAway() {
        val best = MoveClassifier.classify(
            start,
            comparison(Score.Centipawns(30), Score.Centipawns(30), move = engineChoice),
            book = OpeningBook.empty,
        )
        assertEquals(MoveQuality.BEST, best)
    }

    @Test
    fun thresholdsDecideLabelAndTheirBoundariesAreInclusive() {
        fun qualityFor(loss: Int): MoveQuality? = MoveClassifier.classify(
            start,
            // The second score is the opponent's point of view, so a positive loss
            // for the mover arrives as a negative number.
            // A mover loss of L is the opponent's gain of L, and the reply score
            // is reported from the opponent's side.
            comparison(Score.Centipawns(0), Score.Centipawns(loss)),
        )

        assertEquals(MoveQuality.EXCELLENT, qualityFor(0))
        assertEquals(MoveQuality.EXCELLENT, qualityFor(20))
        assertEquals(MoveQuality.GOOD, qualityFor(21))
        assertEquals(MoveQuality.GOOD, qualityFor(50))
        assertEquals(MoveQuality.INACCURACY, qualityFor(51))
        assertEquals(MoveQuality.INACCURACY, qualityFor(100))
        assertEquals(MoveQuality.MISTAKE, qualityFor(101))
        assertEquals(MoveQuality.MISTAKE, qualityFor(200))
        assertEquals(MoveQuality.BLUNDER, qualityFor(201))
    }

    @Test
    fun thresholdsCanBeReconfiguredAndAreStoredInRange() {
        val loose = MoveQualityThresholds(excellentLossCp = 50, goodLossCp = 100, inaccuracyLossCp = 150, mistakeLossCp = 250)
        assertEquals(
            MoveQuality.EXCELLENT,
            MoveClassifier.classify(start, comparison(Score.Centipawns(0), Score.Centipawns(-40)), loose),
        )
        val coerced = MoveQualityThresholds(
            excellentLossCp = -5, goodLossCp = 10, inaccuracyLossCp = 5, mistakeLossCp = 0, minimumDepth = 99,
        ).coerced()
        assertEquals(listOf(0, 0, 5, 10), listOf(coerced.excellentLossCp, coerced.goodLossCp, coerced.inaccuracyLossCp, coerced.mistakeLossCp))
        assertTrue(coerced.excellentLossCp <= coerced.goodLossCp)
        assertTrue(coerced.goodLossCp <= coerced.inaccuracyLossCp)
        assertTrue(coerced.inaccuracyLossCp <= coerced.mistakeLossCp)
        assertEquals(MoveQualityThresholds.MINIMUM_DEPTH_RANGE.last, coerced.minimumDepth)
    }

    @Test
    fun theEvaluationIsReadFromTheMoverAndNotFromWhoeverIsToMove() {
        // +50 for the mover, then +40 for the mover again after the move.
        assertEquals(
            MoveQuality.EXCELLENT,
            MoveClassifier.classify(start, comparison(Score.Centipawns(50), Score.Centipawns(-40))),
        )
        // The same numbers with the opposite sign for the reply are a real loss.
        assertEquals(
            MoveQuality.INACCURACY,
            MoveClassifier.classify(start, comparison(Score.Centipawns(50), Score.Centipawns(40))),
        )
    }

    @Test
    fun aMateThatIsThrownAwayIsABlunderAndAFoundMateIsExcellent() {
        val thrownAway = MoveClassifier.classify(
            start,
            comparison(Score.Mate(2), Score.Centipawns(0)),
        )
        assertEquals(MoveQuality.BLUNDER, thrownAway)

        val found = MoveClassifier.classify(
            start,
            // The opponent is the side to move after the move, and is being mated.
            comparison(Score.Centipawns(10), Score.Mate(-2)),
        )
        assertEquals(MoveQuality.EXCELLENT, found)
        assertNotEquals(MoveQuality.BLUNDER, found)
    }

    @Test
    fun aMoveIsNotJudgedWhenEitherSearchWasTooShallow() {
        assertNull(
            MoveClassifier.classify(
                start,
                comparison(Score.Centipawns(30), Score.Centipawns(900), beforeDepth = 8),
            ),
        )
        assertNull(
            MoveClassifier.classify(
                start,
                comparison(Score.Centipawns(30), Score.Centipawns(900), afterDepth = 5),
            ),
        )
        assertEquals(
            MoveQuality.BLUNDER,
            MoveClassifier.classify(
                start,
                comparison(Score.Centipawns(30), Score.Centipawns(900), beforeDepth = 12, afterDepth = 12),
            ),
        )
    }

    @Test
    fun standardOpeningMovesAreBookAndOthersAreNot() {
        assertEquals(
            MoveQuality.BOOK,
            MoveClassifier.classify(start, comparison(Score.Centipawns(20), Score.Centipawns(-900), move = mv("d2d4"))),
        )
        assertEquals(
            MoveQuality.BOOK,
            MoveClassifier.classify(
                com.nexchess.domain.chess.Fen.parse("rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2").getOrThrow(),
                comparison(Score.Centipawns(0), Score.Centipawns(0), move = mv("g1f3")),
            ),
        )
        assertNotEquals(
            MoveQuality.BOOK,
            MoveClassifier.classify(start, comparison(Score.Centipawns(20), Score.Centipawns(900), move = played)),
        )
        assertEquals(
            MoveQuality.BLUNDER,
            MoveClassifier.classify(
                start,
                comparison(Score.Centipawns(20), Score.Centipawns(900), move = played),
                book = OpeningBook.empty,
            ),
        )
    }

    @Test
    fun theAssessmentKeepsTheMoveTheNotationAndTheDepthsItRestsOn() {
        val assessment = MoveClassifier.assess(
            ply = 1,
            before = start,
            comparison = comparison(Score.Centipawns(30), Score.Centipawns(-20)),
            book = OpeningBook.empty,
        )!!
        assertEquals(1, assessment.ply)
        assertEquals("a3", assessment.san)
        assertEquals(MoveQuality.EXCELLENT, assessment.quality)
        assertEquals(10, assessment.lossCp)
        assertEquals(16, assessment.depth)
        assertEquals(false, assessment.isMistakeOrWorse)
    }

    @Test
    fun anAssessmentOfTheSamePlyReplacesTheEarlierOne() {
        val review = MoveReview()
        val first = MoveClassifier.assess(1, start, comparison(Score.Centipawns(30), Score.Centipawns(-20)), book = OpeningBook.empty)!!
        val refined = first.copy(quality = MoveQuality.BLUNDER, lossCp = 900, depth = 20)
        review.with(first)
        assertEquals(first, review.with(first).at(1))
        assertEquals(refined, review.with(first).with(refined).at(1))
        assertEquals(1, review.with(first).with(refined).plies.size)
    }
}
