package com.nexchess.domain.settings

import com.nexchess.domain.analysis.MoveQualityThresholds
import kotlinx.coroutines.flow.Flow

enum class ThemeMode { SYSTEM, DARK, LIGHT }

data class UserSettings(
    val themeMode: ThemeMode = ThemeMode.DARK,
    val showCoordinates: Boolean = true,
    val showLegalMoves: Boolean = true,
    val showEngineArrows: Boolean = true,
    val analysis: AnalysisLimits = AnalysisLimits(),
    val floating: FloatingSettings = FloatingSettings(),
    /** How much evaluation a move may give away before it is called a mistake. */
    val quality: MoveQualityThresholds = MoveQualityThresholds(),
)

/** Options of the floating analysis window. Arrows on/off is [UserSettings.showEngineArrows]. */
data class FloatingSettings(
    val showAlternativeArrows: Boolean = true,
    val expandedByDefault: Boolean = false,
)

/**
 * How hard the engine works on each position. A search ends at whichever of
 * [depth] and [moveTimeSeconds] is reached first, which bounds battery use.
 */
data class AnalysisLimits(
    val depth: Int = 18,
    val multiPv: Int = 3,
    val moveTimeSeconds: Int = 5,
) {
    /** Brings stored values back into the supported ranges. */
    fun coerced() = AnalysisLimits(
        depth = depth.coerceIn(DEPTH_RANGE),
        multiPv = multiPv.coerceIn(MULTI_PV_RANGE),
        moveTimeSeconds = moveTimeSeconds.coerceIn(TIME_CHOICES.first(), TIME_CHOICES.last()),
    )

    companion object {
        val DEPTH_RANGE = 6..30
        val MULTI_PV_RANGE = 1..5
        val TIME_CHOICES = listOf(1, 3, 5, 10, 30)
    }
}

interface SettingsRepository {
    val settings: Flow<UserSettings>

    suspend fun setThemeMode(mode: ThemeMode)

    suspend fun setShowCoordinates(show: Boolean)

    suspend fun setShowLegalMoves(show: Boolean)

    suspend fun setShowEngineArrows(show: Boolean)

    suspend fun setAnalysisLimits(limits: AnalysisLimits)

    suspend fun setShowAlternativeArrows(show: Boolean)

    suspend fun setFloatingExpandedByDefault(expanded: Boolean)

    /**
     * Move quality thresholds. Implementations that store settings persist these;
     * the default body keeps a read-only implementation working unchanged.
     */
    suspend fun setMoveQualityThresholds(thresholds: MoveQualityThresholds) = Unit
}
