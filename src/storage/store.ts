/**
 * store.ts — App-wide persistence singletons.
 *
 * Two independent backends live here:
 *   - `store`   the authoritative v2 save document
 *   - `sidecar` additive telemetry (rating history, daily progress)
 *
 * They are separate on purpose: telemetry can be lost without endangering the
 * player's ratings, history or streak.
 */

import { createLocalStore } from './localStore';

export const store = createLocalStore();

export type {
  MatiksSaveDataV2 as PersistedState,
  ThemePreference,
  ResolvedTheme,
  QuestionHistory,
} from './schema';
export { THEME_PREFERENCES, isThemePreference, resolveTheme } from './schema';
export type { LoadOutcome, SaveOutcome, ImportOutcome, RawReadResult } from './localStore';

export { sidecar, createSidecarStore, createEmptySidecar, clampDailyCompleted } from './sidecar';
export type { SidecarData, SidecarStore, RatingSnapshot, DailyProgress } from './sidecar';
export { SIDECAR_KEY, DAILY_TARGET, RATING_HISTORY_CAP } from './sidecar';
