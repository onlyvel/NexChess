package com.nexchess.app.ui.components

import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.Color
import com.nexchess.domain.analysis.BoardArrow
import com.nexchess.domain.analysis.BoardGeometry
import com.nexchess.domain.chess.Square
import kotlin.math.hypot

/** Best move: green and bold. Alternatives: yellow and lighter. */
private val BestColor = Color(0xE62FB866)
private val AlternativeColor = Color(0xAAF2C94C)

/** Arrows from source square to destination, drawn over the pieces. */
@Composable
internal fun BoardArrows(
    arrows: List<BoardArrow>,
    flipped: Boolean,
    modifier: Modifier = Modifier,
) {
    val bestOutline = Color(0x99082012)

    Canvas(modifier) {
        val cell = size.width / 8
        fun centre(square: Square) = Offset(
            x = (BoardGeometry.column(square, flipped) + 0.5f) * cell,
            y = (BoardGeometry.row(square, flipped) + 0.5f) * cell,
        )

        // Weaker moves first, so the best arrow stays readable where they cross.
        for (arrow in arrows.sortedBy { it.best }) {
            val from = centre(arrow.move.from)
            val to = centre(arrow.move.to)
            val length = hypot(to.x - from.x, to.y - from.y)
            if (length == 0f) continue
            val direction = (to - from) / length
            val normal = Offset(-direction.y, direction.x)

            val width = cell * if (arrow.best) 0.17f else 0.10f
            val headLength = cell * if (arrow.best) 0.40f else 0.30f
            val start = from + direction * (cell * 0.22f)
            val neck = to - direction * headLength
            val head = Path().apply {
                moveTo(to.x, to.y)
                val left = neck + normal * (headLength * 0.62f)
                val right = neck - normal * (headLength * 0.62f)
                lineTo(left.x, left.y)
                lineTo(right.x, right.y)
                close()
            }
            if (arrow.best) {
                drawLine(bestOutline, start, neck, width + cell * 0.05f, StrokeCap.Round)
            }
            val color = if (arrow.best) BestColor else AlternativeColor
            drawLine(color, start, neck, width, StrokeCap.Butt)
            drawPath(head, color)

            // The rest of the line the engine expects, faint and without a head, so
            // the recommended move itself stays the clearest thing on the board.
            val followColor = color.copy(alpha = 0.32f)
            var followFrom = arrow.move.to
            for (next in arrow.continuation) {
                drawLine(
                    followColor,
                    centre(followFrom),
                    centre(next.to),
                    width * 0.5f,
                    StrokeCap.Round,
                )
                followFrom = next.to
            }
        }
    }
}
