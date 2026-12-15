package com.nexchess.app.ui.floating

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.nexchess.app.R
import com.nexchess.app.ui.components.ChessBoard
import com.nexchess.domain.analysis.FloatingAnalysisModel
import com.nexchess.domain.analysis.MoveQuality
import com.nexchess.domain.analysis.RunStatus
import com.nexchess.domain.analysis.Verdict
import com.nexchess.domain.chess.PieceType
import com.nexchess.domain.chess.Position
import com.nexchess.domain.overlay.FloatingLayoutSpec
import kotlinx.coroutines.flow.StateFlow

/** Everything the floating window draws; built from real analysis state only. */
data class FloatingUi(
    val model: FloatingAnalysisModel,
    val position: Position,
    val expanded: Boolean,
    val flipped: Boolean,
    val engineMissing: Boolean,
    val layout: FloatingLayoutSpec,
    val multiPv: Int,
)

private val Sage = Color(0xFF8CC79A)
private val Charcoal = Color(0xF2171B19)

@Composable
fun FloatingAnalysisContent(
    ui: StateFlow<FloatingUi?>,
    onToggleAnalysis: () -> Unit,
    onToggleExpanded: () -> Unit,
    onFlip: () -> Unit,
    onClose: () -> Unit,
    onDrag: (Float, Float) -> Unit,
) {
    val current: FloatingUi? by ui.collectAsState()
    val state = current ?: return
    Surface(
        shape = MaterialTheme.shapes.large,
        color = Charcoal,
        border = BorderStroke(1.dp, Color(0xFF3A423D)),
        modifier = Modifier.width(state.layout.windowWidthDp.dp).testTag("floating-window"),
    ) {
        Column(Modifier.padding(horizontal = 12.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Header(state, onToggleExpanded, onClose, onDrag)
            if (state.expanded) {
                if (state.layout.sideBySide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        BoardBlock(state)
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Summary(state, expanded = true)
                            Lines(state)
                            Controls(state, onToggleAnalysis, onFlip)
                        }
                    }
                } else {
                    BoardBlock(state)
                    Summary(state, expanded = true)
                    Lines(state)
                    Controls(state, onToggleAnalysis, onFlip)
                }
            } else {
                Summary(state, expanded = false)
                Controls(state, onToggleAnalysis, onFlip = null)
            }
        }
    }
}

@Composable
private fun Header(ui: FloatingUi, onToggleExpanded: () -> Unit, onClose: () -> Unit, onDrag: (Float, Float) -> Unit) {
    val drag = stringResource(R.string.floating_drag)
    Row(
        Modifier
            .fillMaxWidth()
            .height(40.dp)
            // The whole header moves the window; the buttons keep their own taps.
            .pointerInput(Unit) {
                detectDragGestures { change, amount ->
                    change.consume()
                    onDrag(amount.x, amount.y)
                }
            }
            .semantics { contentDescription = drag }
            .testTag("floating-drag"),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(painterResource(R.drawable.ic_knight), null, tint = Sage, modifier = Modifier.size(20.dp))
        Column(Modifier.weight(1f).padding(start = 8.dp)) {
            Text(
                stringResource(R.string.floating_name),
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                statusLabel(ui.model.status),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("floating-status"),
            )
        }
        Icon(
            painterResource(R.drawable.ic_drag), null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(20.dp),
        )
        val toggle = stringResource(if (ui.expanded) R.string.floating_collapse else R.string.floating_expand)
        IconButton(onClick = onToggleExpanded, modifier = Modifier.size(40.dp).testTag("floating-expand")) {
            Icon(
                painterResource(if (ui.expanded) R.drawable.ic_collapse else R.drawable.ic_expand),
                toggle, modifier = Modifier.size(20.dp),
            )
        }
        IconButton(onClick = onClose, modifier = Modifier.size(40.dp).testTag("floating-close")) {
            Icon(painterResource(R.drawable.ic_close), stringResource(R.string.floating_close), modifier = Modifier.size(20.dp))
        }
    }
}

@Composable
private fun statusLabel(status: RunStatus) = stringResource(
    when (status) {
        RunStatus.PAUSED -> R.string.floating_status_paused
        RunStatus.SEARCHING -> R.string.floating_status_searching
        RunStatus.FINISHED -> R.string.floating_status_finished
        RunStatus.GAME_OVER -> R.string.floating_status_game_over
        RunStatus.ERROR -> R.string.floating_status_error
    },
)

@Composable
private fun verdictLabel(model: FloatingAnalysisModel): String? = when (model.verdict) {
    Verdict.NONE -> null
    Verdict.EQUAL -> stringResource(R.string.verdict_equal)
    Verdict.WHITE_ADVANTAGE -> stringResource(R.string.verdict_white)
    Verdict.BLACK_ADVANTAGE -> stringResource(R.string.verdict_black)
    Verdict.FORCED_MATE_WHITE, Verdict.FORCED_MATE_BLACK -> stringResource(R.string.verdict_forced_mate)
    Verdict.CHECKMATE_WHITE_WON -> stringResource(R.string.verdict_checkmate_white)
    Verdict.CHECKMATE_BLACK_WON -> stringResource(R.string.verdict_checkmate_black)
    Verdict.DRAW -> stringResource(R.string.verdict_draw)
}

/** Best move, evaluation, mate and depth. No result means no number. */
@Composable
private fun Summary(ui: FloatingUi, expanded: Boolean) {
    val model = ui.model
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (model.status == RunStatus.GAME_OVER) {
            Text(
                verdictLabel(model).orEmpty(),
                style = MaterialTheme.typography.titleMedium,
                color = Sage,
                modifier = Modifier.testTag("floating-verdict"),
            )
            return
        }
        if (!model.hasResult) {
            Text(
                model.error ?: stringResource(
                    if (model.status == RunStatus.PAUSED) R.string.floating_press_start else R.string.floating_thinking,
                ),
                style = MaterialTheme.typography.bodySmall,
                color = if (model.error != null) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag("floating-empty"),
            )
            if (model.error == null) {
                // Threats come from the rules of the position, so they are already
                // known before the engine has said anything.
                ReviewLines(model, expanded = expanded, engineAnswered = false)
            }
            return
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.Bottom) {
            Metric(stringResource(R.string.floating_best), model.bestMoveSan ?: "—", "floating-best", Sage)
            Metric(stringResource(R.string.floating_eval), model.evalText ?: "—", "floating-eval")
            Metric(stringResource(R.string.floating_depth), model.depth?.toString() ?: "—", "floating-depth")
        }
        verdictLabel(model)?.let {
            Text(it, style = MaterialTheme.typography.labelLarge, color = Sage, modifier = Modifier.testTag("floating-verdict"))
        }
        val mate = model.mateIn
        if (mate != null) {
            Text(
                stringResource(
                    if (mate > 0) R.string.floating_mate_in_white else R.string.floating_mate_in_black,
                    kotlin.math.abs(mate),
                ),
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.testTag("floating-mate"),
            )
            if (expanded) {
                Text(
                    stringResource(R.string.floating_mate_caveat),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else if (expanded && model.status == RunStatus.FINISHED) {
            Text(
                stringResource(R.string.floating_no_mate),
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        ReviewLines(model, expanded = expanded, engineAnswered = true)
    }
}

/**
 * The move that led here and the threats around it. The verdict for the move and
 * the threat list are both optional: nothing is shown when the engine has not
 * reached the depth a verdict needs, or when the position holds no threat.
 */
@Composable
private fun ReviewLines(model: FloatingAnalysisModel, expanded: Boolean, engineAnswered: Boolean) {
    val quality = model.lastMove
    if (engineAnswered && quality != null) {
        Text(
            stringResource(
                R.string.floating_last_move,
                quality.san,
                qualityName(quality.quality),
                if (quality.lossCp > 0) stringResource(R.string.floating_loss_suffix, quality.lossCp) else "",
            ),
            style = MaterialTheme.typography.bodySmall,
            color = if (quality.isMistakeOrWorse) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("floating-quality"),
        )
    }
    if (!expanded) return
    val threats = model.threats
    threats?.losingMaterial?.maxByOrNull { it.expectedGain }?.let { piece ->
        Text(
            stringResource(
                R.string.floating_threats,
                pieceName(piece.piece.type),
                piece.square.name,
                piece.expectedGain,
            ),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("floating-threats"),
        )
    }
    if (threats != null && threats.kingInCheck) {
        Text(
            stringResource(R.string.floating_threats_check, threats.kingAttackers.size),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
            modifier = Modifier.testTag("floating-threats-check"),
        )
    }
    threats?.dangerousReplies?.maxByOrNull { it.gain }?.let { reply ->
        Text(
            stringResource(
                R.string.floating_threats_reply,
                reply.san,
                reply.targets.firstOrNull()?.name ?: "?",
                reply.gain,
            ),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("floating-threats-reply"),
        )
    }
    model.vulnerableAfterBest.maxByOrNull { it.expectedGain }?.let { piece ->
        Text(
            stringResource(
                R.string.floating_vulnerable,
                model.bestMoveSan ?: "?",
                pieceName(piece.piece.type),
                piece.square.name,
            ),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.testTag("floating-vulnerable"),
        )
    }
}

@Composable
private fun pieceName(type: PieceType): String = stringResource(pieceNameResource(type))

private fun pieceNameResource(type: PieceType): Int = when (type) {
    PieceType.PAWN -> R.string.piece_pawn
    PieceType.KNIGHT -> R.string.piece_knight
    PieceType.BISHOP -> R.string.piece_bishop
    PieceType.ROOK -> R.string.piece_rook
    PieceType.QUEEN -> R.string.piece_queen
    PieceType.KING -> R.string.piece_king
}

@Composable
private fun qualityName(quality: MoveQuality): String = stringResource(qualityResource(quality))

private fun qualityResource(quality: MoveQuality): Int = when (quality) {
    MoveQuality.BEST -> R.string.quality_best
    MoveQuality.EXCELLENT -> R.string.quality_excellent
    MoveQuality.GOOD -> R.string.quality_good
    MoveQuality.BOOK -> R.string.quality_book
    MoveQuality.INACCURACY -> R.string.quality_inaccuracy
    MoveQuality.MISTAKE -> R.string.quality_mistake
    MoveQuality.BLUNDER -> R.string.quality_blunder
}

@Composable
private fun Metric(label: String, value: String, tag: String, accent: Color = Color.Unspecified) {
    Column {
        Text(
            value,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            color = accent,
            maxLines = 1,
            modifier = Modifier.testTag(tag),
        )
        Text(label, style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun BoardBlock(ui: FloatingUi) {
    val best = ui.model.arrows.firstOrNull { it.best }?.move
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        EvalBar(ui.model.whiteShare, ui.layout.boardDp)
        // Read-only (no click handler), so taps and drags never move pieces.
        ChessBoard(
            position = ui.position,
            modifier = Modifier.width((ui.layout.boardDp - 10).dp),
            flipped = ui.flipped,
            showCoordinates = false,
            highlighted = best?.let { setOf(it.from, it.to) }.orEmpty(),
            arrows = ui.model.arrows,
        )
    }
}

@Composable
private fun EvalBar(whiteShare: Float?, heightDp: Int) {
    val share = whiteShare ?: 0.5f
    Column(
        Modifier
            .width(10.dp)
            .height((heightDp - 10).dp)
            .clip(MaterialTheme.shapes.extraSmall)
            .testTag("floating-evalbar"),
    ) {
        Box(Modifier.fillMaxWidth().weight(1f - share + 0.0001f).background(Color(0xFF2B2F2D)))
        Box(Modifier.fillMaxWidth().weight(share + 0.0001f).background(Color(0xFFE6EAE6)))
    }
}

@Composable
private fun Lines(ui: FloatingUi) {
    val lines = ui.model.lines.take(ui.multiPv)
    if (lines.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            stringResource(R.string.floating_alternatives),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        lines.forEach { line ->
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    line.evalText,
                    style = MaterialTheme.typography.labelMedium,
                    color = if (line.rank == 1) Sage else Color(0xFFF2C94C),
                    modifier = Modifier.width(44.dp),
                )
                Text(
                    line.san.take(4).joinToString(" "),
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

@Composable
private fun Controls(ui: FloatingUi, onToggleAnalysis: () -> Unit, onFlip: (() -> Unit)?) {
    val running = ui.model.status == RunStatus.SEARCHING || ui.model.status == RunStatus.FINISHED
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Button(
            onClick = onToggleAnalysis,
            enabled = !ui.engineMissing && ui.model.status != RunStatus.GAME_OVER,
            modifier = Modifier.weight(1f).height(40.dp).testTag("floating-toggle"),
        ) {
            Icon(
                painterResource(if (running) R.drawable.ic_pause else R.drawable.ic_play),
                null, modifier = Modifier.size(18.dp),
            )
            Text(
                stringResource(if (running) R.string.floating_pause else R.string.floating_start),
                modifier = Modifier.padding(start = 6.dp),
            )
        }
        if (onFlip != null) {
            IconButton(onClick = onFlip, modifier = Modifier.size(40.dp).testTag("floating-flip")) {
                Icon(painterResource(R.drawable.ic_flip), stringResource(R.string.floating_flip), modifier = Modifier.size(20.dp))
            }
        }
    }
}
