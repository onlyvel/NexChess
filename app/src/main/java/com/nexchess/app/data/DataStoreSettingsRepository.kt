package com.nexchess.app.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.nexchess.domain.analysis.MoveQualityThresholds
import com.nexchess.domain.settings.AnalysisLimits
import com.nexchess.domain.settings.FloatingSettings
import com.nexchess.domain.settings.SettingsRepository
import com.nexchess.domain.settings.ThemeMode
import com.nexchess.domain.settings.UserSettings
import java.io.IOException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map

private val Context.settingsStore: DataStore<Preferences> by preferencesDataStore("settings")

class DataStoreSettingsRepository(private val context: Context) : SettingsRepository {

    override val settings: Flow<UserSettings> = context.settingsStore.data
        .catch { error ->
            if (error is IOException) emit(emptyPreferences()) else throw error
        }
        .map { preferences ->
            val defaults = UserSettings()
            UserSettings(
                themeMode = ThemeMode.entries.firstOrNull { it.name == preferences[THEME] }
                    ?: defaults.themeMode,
                showCoordinates = preferences[COORDINATES] ?: defaults.showCoordinates,
                showLegalMoves = preferences[LEGAL_MOVES] ?: defaults.showLegalMoves,
                showEngineArrows = preferences[ENGINE_ARROWS] ?: defaults.showEngineArrows,
                analysis = AnalysisLimits(
                    depth = preferences[DEPTH] ?: defaults.analysis.depth,
                    multiPv = preferences[MULTI_PV] ?: defaults.analysis.multiPv,
                    moveTimeSeconds = preferences[MOVE_TIME] ?: defaults.analysis.moveTimeSeconds,
                ).coerced(),
                floating = FloatingSettings(
                    showAlternativeArrows = preferences[ALT_ARROWS]
                        ?: defaults.floating.showAlternativeArrows,
                    expandedByDefault = preferences[FLOATING_EXPANDED]
                        ?: defaults.floating.expandedByDefault,
                ),
                quality = MoveQualityThresholds(
                    excellentLossCp = preferences[QUALITY_EXCELLENT]
                        ?: defaults.quality.excellentLossCp,
                    goodLossCp = preferences[QUALITY_GOOD] ?: defaults.quality.goodLossCp,
                    inaccuracyLossCp = preferences[QUALITY_INACCURACY]
                        ?: defaults.quality.inaccuracyLossCp,
                    mistakeLossCp = preferences[QUALITY_MISTAKE] ?: defaults.quality.mistakeLossCp,
                    minimumDepth = preferences[QUALITY_MINIMUM_DEPTH]
                        ?: defaults.quality.minimumDepth,
                ).coerced(),
            )
        }

    override suspend fun setThemeMode(mode: ThemeMode) {
        context.settingsStore.edit { it[THEME] = mode.name }
    }

    override suspend fun setShowCoordinates(show: Boolean) {
        context.settingsStore.edit { it[COORDINATES] = show }
    }

    override suspend fun setShowLegalMoves(show: Boolean) {
        context.settingsStore.edit { it[LEGAL_MOVES] = show }
    }

    override suspend fun setShowEngineArrows(show: Boolean) {
        context.settingsStore.edit { it[ENGINE_ARROWS] = show }
    }

    override suspend fun setAnalysisLimits(limits: AnalysisLimits) {
        val valid = limits.coerced()
        context.settingsStore.edit {
            it[DEPTH] = valid.depth
            it[MULTI_PV] = valid.multiPv
            it[MOVE_TIME] = valid.moveTimeSeconds
        }
    }

    override suspend fun setShowAlternativeArrows(show: Boolean) {
        context.settingsStore.edit { it[ALT_ARROWS] = show }
    }

    override suspend fun setFloatingExpandedByDefault(expanded: Boolean) {
        context.settingsStore.edit { it[FLOATING_EXPANDED] = expanded }
    }

    override suspend fun setMoveQualityThresholds(thresholds: MoveQualityThresholds) {
        val valid = thresholds.coerced()
        context.settingsStore.edit {
            it[QUALITY_EXCELLENT] = valid.excellentLossCp
            it[QUALITY_GOOD] = valid.goodLossCp
            it[QUALITY_INACCURACY] = valid.inaccuracyLossCp
            it[QUALITY_MISTAKE] = valid.mistakeLossCp
            it[QUALITY_MINIMUM_DEPTH] = valid.minimumDepth
        }
    }

    private companion object {
        val THEME = stringPreferencesKey("theme_mode")
        val COORDINATES = booleanPreferencesKey("show_coordinates")
        val LEGAL_MOVES = booleanPreferencesKey("show_legal_moves")
        val ENGINE_ARROWS = booleanPreferencesKey("show_engine_arrows")
        val ALT_ARROWS = booleanPreferencesKey("show_alternative_arrows")
        val FLOATING_EXPANDED = booleanPreferencesKey("floating_expanded_default")
        val DEPTH = intPreferencesKey("analysis_depth")
        val MULTI_PV = intPreferencesKey("analysis_multi_pv")
        val MOVE_TIME = intPreferencesKey("analysis_move_time_seconds")
        val QUALITY_EXCELLENT = intPreferencesKey("quality_excellent_loss_cp")
        val QUALITY_GOOD = intPreferencesKey("quality_good_loss_cp")
        val QUALITY_INACCURACY = intPreferencesKey("quality_inaccuracy_loss_cp")
        val QUALITY_MISTAKE = intPreferencesKey("quality_mistake_loss_cp")
        val QUALITY_MINIMUM_DEPTH = intPreferencesKey("quality_minimum_depth")
    }
}
