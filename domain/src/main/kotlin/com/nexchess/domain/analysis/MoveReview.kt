package com.nexchess.domain.analysis

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update

/** Every move of the game on the board that could be judged, oldest first. */
data class MoveReview(val plies: List<MoveAssessment> = emptyList()) {
    val last: MoveAssessment? get() = plies.lastOrNull()

    fun at(ply: Int): MoveAssessment? = plies.firstOrNull { it.ply == ply }

    val mistakes: List<MoveAssessment> get() = plies.filter { it.isMistakeOrWorse }

    /** Replaces the verdict for the same ply instead of storing it twice. */
    fun with(assessment: MoveAssessment): MoveReview = MoveReview(
        (plies.filter { it.ply != assessment.ply } + assessment).sortedBy { it.ply },
    )

    /** Drops verdicts for plies that are no longer on the board, after undo or reset. */
    fun retaining(plyCount: Int): MoveReview = MoveReview(plies.filter { it.ply < plyCount })
}

/** Where the move verdicts of the current game are kept. */
interface MoveReviewRepository {
    val review: StateFlow<MoveReview>

    fun record(assessment: MoveAssessment)

    fun retain(plyCount: Int)

    fun clear()
}

class InMemoryMoveReviewRepository : MoveReviewRepository {
    private val state = MutableStateFlow(MoveReview())

    override val review: StateFlow<MoveReview> = state.asStateFlow()

    override fun record(assessment: MoveAssessment) = state.update { it.with(assessment) }

    override fun retain(plyCount: Int) = state.update { it.retaining(plyCount) }

    override fun clear() = state.update { MoveReview() }
}
