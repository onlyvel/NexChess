package com.nexchess.domain.analysis

import com.nexchess.domain.chess.Fen
import com.nexchess.domain.chess.Move
import com.nexchess.domain.chess.PieceColor
import com.nexchess.domain.chess.PieceType
import com.nexchess.domain.chess.Position
import com.nexchess.domain.chess.Square
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

private fun pos(fen: String): Position = Fen.parse(fen).getOrThrow()
private fun uci(text: String): Move = Move.fromUci(text)!!
private fun square(name: String): Square = Square.parse(name)!!

class ThreatsTest {

    private val fork = pos("4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1")

    /** A knight on e4 that the d5 pawn can take and nothing can take back. */
    private val hangingKnight = pos("4k3/8/8/3p4/4N3/8/8/4K3 w - - 0 1")

    /** The same knight, now defended by the f3 pawn. */
    private val defendedKnight = pos("4k3/8/8/3p4/4N3/5P2/8/4K3 w - - 0 1")

    @Test
    fun anUndefendedPieceUnderAttackIsHanging() {
        val report = ThreatReport.of(hangingKnight)
        assertEquals(PieceColor.WHITE, report.side)
        assertEquals(1, report.underAttack.size)
        val knight = report.underAttack.single()
        assertEquals(square("e4"), knight.square)
        assertEquals(PieceType.KNIGHT, knight.piece.type)
        assertEquals(listOf(square("d5")), knight.attackers)
        assertFalse(knight.canRecapture)
        assertTrue(knight.hanging)
        assertEquals(MaterialValue.of(PieceType.KNIGHT), knight.expectedGain)
        assertTrue(report.losingMaterial.contains(knight))
        assertTrue(report.hasThreats)
    }

    @Test
    fun aDefendedPieceUnderAttackIsNotHangingButStillLosesMaterial() {
        val report = ThreatReport.of(defendedKnight)
        val knight = report.underAttack.single()
        assertTrue(knight.canRecapture)
        assertFalse(knight.hanging)
        // Knight for pawn: the defender wins 220 centipawns even though it can take back.
        assertEquals(
            MaterialValue.of(PieceType.KNIGHT) - MaterialValue.of(PieceType.PAWN),
            knight.expectedGain,
        )
        assertTrue(knight.profitable)
    }

    @Test
    fun theKingIsNeverReportedAsAPieceThatCouldBeCaptured() {
        val check = pos("4k3/8/8/8/8/8/4r3/4K3 w - - 0 1")
        val report = ThreatReport.of(check)
        assertTrue(report.kingInCheck)
        assertEquals(listOf(square("e2")), report.kingAttackers)
        assertTrue(report.underAttack.none { it.piece.type == PieceType.KING })
    }

    @Test
    fun aCheckWithNoOtherThreatLeavesTheMaterialListEmpty() {
        val report = ThreatReport.of(pos("4k3/8/8/8/8/8/4r3/4K3 w - - 0 1"))
        assertTrue(report.underAttack.isEmpty())
        assertTrue(report.hanging.isEmpty())
        assertFalse(report.hasThreats)
    }

    @Test
    fun availableCapturesAreTheLegalOnesInThisPosition() {
        val report = ThreatReport.of(pos("4k3/8/8/8/8/8/4p3/4R1K1 w - - 0 1"))
        assertEquals(listOf(uci("e1e2")), report.capturesAvailable)
        assertTrue(report.underAttack.isEmpty())
    }

    @Test
    fun aCandidateMoveThatWalksAwayFromADefenderLeavesThePieceEnPrise() {
        // f3f4 keeps the pawn but stops it covering e4, so the knight is simply lost.
        val vulnerable = ThreatReport.afterMove(defendedKnight, uci("f3f4"))
        assertEquals(listOf(square("e4")), vulnerable.map { it.square })
        assertTrue(vulnerable.single().hanging)
        assertFalse(vulnerable.single().canRecapture)
    }

    @Test
    fun aCandidateMoveThatKeepsTheDefenderStillWinsMaterialForTheOpponent() {
        val vulnerable = ThreatReport.afterMove(defendedKnight, uci("e1d1"))
        assertEquals(listOf(square("e4")), vulnerable.map { it.square })
        assertFalse(vulnerable.single().hanging)
        assertTrue(vulnerable.single().profitable)
    }

    @Test
    fun aCandidateMoveThatIsNotLegalIsRefusedInsteadOfInventingThreats() {
        assertTrue(ThreatReport.afterMove(defendedKnight, uci("e4e5")).isEmpty())
        assertTrue(ThreatReport.afterMove(defendedKnight, uci("e7e5")).isEmpty())
    }

    @Test
    fun dangerousRepliesNameOnlyNewMaterialThreats() {
        // Nb3 and Nd3 both attack the loose c1 rook: a knight fork worth a whole rook.
        val report = ThreatReport.of(pos("4k3/8/8/2n5/8/8/8/2R1K3 w - - 0 1"))
        val replies = ThreatReport.dangerousReplies(fork)
        assertTrue(replies.isNotEmpty())
        assertEquals(MaterialValue.of(PieceType.ROOK), replies.maxOf { it.gain })
        assertTrue(replies.any { square("c1") in it.targets })
        assertTrue(replies.all { it.gain >= MaterialValue.of(PieceType.PAWN) })
        replies.forEach { reply ->
            assertNotNull(Move.fromUci(reply.move.uci))
            assertTrue(reply.move in com.nexchess.domain.chess.ChessRules.legalMoves(
                ThreatReport.asIfToMove(fork, PieceColor.BLACK),
            ))
        }
    }

    @Test
    fun aThreatAlreadyOnTheBoardIsNotPresentedAsANewOne() {
        val position = defendedKnight
        val existing = ThreatReport.of(position).underAttack.map { it.square }.toSet()
        assertTrue(square("e4") in existing)
        val replies = ThreatReport.dangerousReplies(position)
        assertTrue(replies.none { square("e4") in it.targets })
    }
}
