package com.nexchess.domain.chess

import kotlin.math.abs

/** Legal move generation and move application. Stateless and thread safe. */
object ChessRules {

    private val knightSteps = listOf(
        1 to 2, 2 to 1, 2 to -1, 1 to -2, -1 to -2, -2 to -1, -2 to 1, -1 to 2,
    )
    private val straightSteps = listOf(1 to 0, -1 to 0, 0 to 1, 0 to -1)
    private val diagonalSteps = listOf(1 to 1, 1 to -1, -1 to 1, -1 to -1)
    private val allSteps = straightSteps + diagonalSteps
    private val promotionTypes =
        listOf(PieceType.QUEEN, PieceType.ROOK, PieceType.BISHOP, PieceType.KNIGHT)

    fun legalMoves(position: Position): List<Move> =
        pseudoLegalMoves(position).filter { move ->
            !isInCheck(applyUnchecked(position, move), position.sideToMove)
        }

    /** Applies a legal move; throws [IllegalArgumentException] for anything else. */
    fun apply(position: Position, move: Move): Position {
        require(move in legalMoves(position)) { "Illegal move ${move.uci}" }
        return applyUnchecked(position, move)
    }

    fun isInCheck(position: Position, color: PieceColor): Boolean {
        val king = position.kingSquare(color) ?: return false
        return isAttacked(position, king, color.opposite)
    }

    fun isAttacked(position: Position, target: Square, by: PieceColor): Boolean {
        fun holds(square: Square?, type: PieceType) =
            square != null && position[square] == Piece(by, type)

        val pawnRank = if (by == PieceColor.WHITE) -1 else 1
        if (holds(target.offset(-1, pawnRank), PieceType.PAWN)) return true
        if (holds(target.offset(1, pawnRank), PieceType.PAWN)) return true
        if (knightSteps.any { (f, r) -> holds(target.offset(f, r), PieceType.KNIGHT) }) return true
        if (allSteps.any { (f, r) -> holds(target.offset(f, r), PieceType.KING) }) return true

        fun slidingAttack(steps: List<Pair<Int, Int>>, type: PieceType) = steps.any { (f, r) ->
            var square = target.offset(f, r)
            while (square != null && position[square] == null) square = square.offset(f, r)
            holds(square, type) || holds(square, PieceType.QUEEN)
        }
        return slidingAttack(straightSteps, PieceType.ROOK) ||
            slidingAttack(diagonalSteps, PieceType.BISHOP)
    }

    /**
     * The squares holding a [by] piece that attacks [target]. It answers the same
     * question as [isAttacked] but names the attackers, which is what threat
     * detection has to show; the boolean version stays as the fast path for
     * move generation, so legality checking does not allocate.
     */
    fun attackersOf(position: Position, target: Square, by: PieceColor): List<Square> {
        val attackers = mutableListOf<Square>()
        fun holds(square: Square?, type: PieceType) =
            square != null && position[square] == Piece(by, type)

        val pawnRank = if (by == PieceColor.WHITE) -1 else 1
        for (fileDelta in listOf(-1, 1)) {
            val from = target.offset(fileDelta, pawnRank)
            if (holds(from, PieceType.PAWN)) attackers += from!!
        }
        for ((f, r) in knightSteps) {
            val from = target.offset(f, r)
            if (holds(from, PieceType.KNIGHT)) attackers += from!!
        }
        for ((f, r) in allSteps) {
            val from = target.offset(f, r)
            if (holds(from, PieceType.KING)) attackers += from!!
        }
        fun slidingAttack(steps: List<Pair<Int, Int>>, type: PieceType) {
            for ((f, r) in steps) {
                var square = target.offset(f, r)
                while (square != null && position[square] == null) square = square.offset(f, r)
                if (holds(square, type) || holds(square, PieceType.QUEEN)) attackers += square!!
            }
        }
        slidingAttack(straightSteps, PieceType.ROOK)
        slidingAttack(diagonalSteps, PieceType.BISHOP)
        return attackers
    }

    private fun pseudoLegalMoves(position: Position): List<Move> = buildList {
        for (from in Square.all) {
            val piece = position[from] ?: continue
            if (piece.color != position.sideToMove) continue
            when (piece.type) {
                PieceType.PAWN -> addPawnMoves(position, from, piece.color)
                PieceType.KNIGHT -> addSteps(position, from, piece.color, knightSteps)
                PieceType.BISHOP -> addSlides(position, from, piece.color, diagonalSteps)
                PieceType.ROOK -> addSlides(position, from, piece.color, straightSteps)
                PieceType.QUEEN -> addSlides(position, from, piece.color, allSteps)
                PieceType.KING -> {
                    addSteps(position, from, piece.color, allSteps)
                    addCastling(position, from, piece.color)
                }
            }
        }
    }

    private fun MutableList<Move>.addPawnMoves(position: Position, from: Square, color: PieceColor) {
        val forward = if (color == PieceColor.WHITE) 1 else -1
        val startRank = if (color == PieceColor.WHITE) 1 else 6
        val lastRank = if (color == PieceColor.WHITE) 7 else 0

        fun addTo(to: Square) {
            if (to.rank == lastRank) {
                promotionTypes.forEach { add(Move(from, to, it)) }
            } else {
                add(Move(from, to))
            }
        }

        val oneStep = from.offset(0, forward)
        if (oneStep != null && position[oneStep] == null) {
            addTo(oneStep)
            val twoSteps = from.offset(0, 2 * forward)
            if (from.rank == startRank && twoSteps != null && position[twoSteps] == null) {
                add(Move(from, twoSteps))
            }
        }
        for (fileDelta in listOf(-1, 1)) {
            val to = from.offset(fileDelta, forward) ?: continue
            val victim = position[to]
            if ((victim != null && victim.color != color) || to == position.enPassantTarget) addTo(to)
        }
    }

    private fun MutableList<Move>.addSteps(
        position: Position,
        from: Square,
        color: PieceColor,
        steps: List<Pair<Int, Int>>,
    ) {
        for ((f, r) in steps) {
            val to = from.offset(f, r) ?: continue
            if (position[to]?.color != color) add(Move(from, to))
        }
    }

    private fun MutableList<Move>.addSlides(
        position: Position,
        from: Square,
        color: PieceColor,
        steps: List<Pair<Int, Int>>,
    ) {
        for ((f, r) in steps) {
            var to = from.offset(f, r)
            while (to != null) {
                val occupant = position[to]
                if (occupant?.color == color) break
                add(Move(from, to))
                if (occupant != null) break
                to = to.offset(f, r)
            }
        }
    }

    private fun MutableList<Move>.addCastling(position: Position, from: Square, color: PieceColor) {
        val rank = if (color == PieceColor.WHITE) 0 else 7
        if (from != Square.at(4, rank)) return
        val enemy = color.opposite
        if (isAttacked(position, from, enemy)) return

        val rights = position.castlingRights
        val kingSide =
            if (color == PieceColor.WHITE) rights.whiteKingSide else rights.blackKingSide
        val queenSide =
            if (color == PieceColor.WHITE) rights.whiteQueenSide else rights.blackQueenSide
        val rook = Piece(color, PieceType.ROOK)

        fun empty(vararg files: Int) = files.all { position[Square.at(it, rank)] == null }
        fun safe(vararg files: Int) = files.none { isAttacked(position, Square.at(it, rank), enemy) }

        if (kingSide && position[Square.at(7, rank)] == rook && empty(5, 6) && safe(5, 6)) {
            add(Move(from, Square.at(6, rank)))
        }
        if (queenSide && position[Square.at(0, rank)] == rook && empty(1, 2, 3) && safe(2, 3)) {
            add(Move(from, Square.at(2, rank)))
        }
    }

    private fun applyUnchecked(position: Position, move: Move): Position {
        val board = position.board.toMutableList()
        val piece = requireNotNull(board[move.from.index])
        val isPawn = piece.type == PieceType.PAWN
        val isEnPassant = isPawn && move.to == position.enPassantTarget
        val isCapture = board[move.to.index] != null || isEnPassant

        board[move.from.index] = null
        board[move.to.index] = move.promotion?.let { Piece(piece.color, it) } ?: piece
        if (isEnPassant) board[Square.at(move.to.file, move.from.rank).index] = null

        if (piece.type == PieceType.KING && abs(move.to.file - move.from.file) == 2) {
            val rank = move.from.rank
            val kingSide = move.to.file == 6
            val rookFrom = Square.at(if (kingSide) 7 else 0, rank)
            val rookTo = Square.at(if (kingSide) 5 else 3, rank)
            board[rookTo.index] = board[rookFrom.index]
            board[rookFrom.index] = null
        }

        // A right is lost once its king or rook square is left or captured on.
        fun untouched(name: String): Boolean {
            val square = Square.parse(name)
            return move.from != square && move.to != square
        }
        val rights = position.castlingRights
        val newRights = CastlingRights(
            whiteKingSide = rights.whiteKingSide && untouched("e1") && untouched("h1"),
            whiteQueenSide = rights.whiteQueenSide && untouched("e1") && untouched("a1"),
            blackKingSide = rights.blackKingSide && untouched("e8") && untouched("h8"),
            blackQueenSide = rights.blackQueenSide && untouched("e8") && untouched("a8"),
        )

        val isDoublePush = isPawn && abs(move.to.rank - move.from.rank) == 2
        return Position(
            board = board,
            sideToMove = position.sideToMove.opposite,
            castlingRights = newRights,
            enPassantTarget = if (isDoublePush) {
                Square.at(move.from.file, (move.from.rank + move.to.rank) / 2)
            } else {
                null
            },
            halfmoveClock = if (isPawn || isCapture) 0 else position.halfmoveClock + 1,
            fullmoveNumber = position.fullmoveNumber +
                if (position.sideToMove == PieceColor.BLACK) 1 else 0,
        )
    }
}
