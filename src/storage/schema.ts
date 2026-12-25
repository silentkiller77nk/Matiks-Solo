/**
 * Matiks Solo — Persistence schema (v2) and validation.
 *
 * This module knows about *shapes*, never about *where* they live. The
 * actual localStorage access lives in `localStore.ts`.
 */

import { CATEGORY_IDS, GAME_IDS } from '../domain/types';
import type { AttemptLog, CategoryId, DateKey, GameId, SessionLog } from '../domain/types';
import { createInitialRatingTable } from '../domain/elo';
import type { RatingEntry, RatingTable } from '../domain/elo';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import type { AdaptiveProfile } from '../domain/adaptive';
import { createInitialStreakState } from '../domain/streak';
import type { StreakState } from '../domain/streak';
import type { WeaknessTable } from '../domain/weakness';
import type { ScheduleDay } from '../domain/schedule';
import { QUESTION_HISTORY_LIMIT, appendFingerprints } from '../domain/questionUniqueness';
import type { QuestionHistory } from '../domain/questionUniqueness';

export type { QuestionHistory } from '../domain/questionUniqueness';

/* ------------------------------------------------------------------ */
/* Version                                                             */
/* ------------------------------------------------------------------ */

/** The schema this build writes. */
export const SCHEMA_VERSION = 2 as const;

/** Oldest schema we can still migrate forward from. */
export const MIN_SUPPORTED_VERSION = 1;

/* ------------------------------------------------------------------ */
/* v2 shape                                                            */
/* ------------------------------------------------------------------ */

export interface ProfileState {
  readonly displayName: string;
  /** ISO timestamp of first launch. */
  readonly createdAt: string;
}

export interface EconomyState {
  /** Total XP; level is derived, never stored. */
  readonly xp: number;
  /** Premium currency spent on streak repairs and boosts. */
  readonly pi: number;
}

export type ThemePreference = 'dark' | 'light' | 'system';

export type ResolvedTheme = 'dark' | 'light';

export const THEME_PREFERENCES: readonly ThemePreference[] = ['dark', 'light', 'system'];

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'dark' || value === 'light' || value === 'system';
}

export function resolveTheme(pref: ThemePreference, prefersLight: boolean): ResolvedTheme {
  if (pref === 'light') return 'light';
  if (pref === 'dark') return 'dark';
  return prefersLight ? 'light' : 'dark';
}

export interface SettingsState {
  readonly soundEnabled: boolean;
  readonly hapticsEnabled: boolean;
  readonly reduceMotion: boolean;
  /** Preferred daily training target in minutes. */
  readonly dailyTargetMinutes: number;
  /** UI theme preference; optional for backward compatibility with older v2 saves. */
  readonly theme?: ThemePreference;
}

export interface LogState {
  readonly attempts: readonly AttemptLog[];
  readonly sessions: readonly SessionLog[];
}

/** The canonical v2 save document. */
export interface MatiksSaveDataV2 {
  readonly schemaVersion: typeof SCHEMA_VERSION;
  readonly profile: ProfileState;
  readonly economy: EconomyState;
  readonly streak: StreakState;
  readonly ratings: RatingTable;
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
  /** Per-day schedule records keyed by local `YYYY-MM-DD`. */
  readonly schedule: Readonly<Record<DateKey, ScheduleDay>>;
  readonly logs: LogState;
  readonly settings: SettingsState;
  /**
   * Bounded per-game ring buffer of recently played question fingerprints
   * (Phase 5A). Optional so older v2 documents without it remain valid;
   * hydration always materialises it as `{}` when absent.
   */
  readonly questionHistory?: QuestionHistory;
  /** ISO timestamp of the last successful write. */
  readonly updatedAt: string;
}

/* ------------------------------------------------------------------ */
/* v1 (legacy) shape                                                   */
/* ------------------------------------------------------------------ */

/**
 * The shape written by the previous single-file build. It carried no
 * `schemaVersion` field at all and used flatter, lossier structures.
 */
export interface MatiksSaveDataV1 {
  readonly version?: 1;
  readonly profile?: { readonly name?: string; readonly created?: string };
  readonly xp?: number;
  readonly pi?: number;
  readonly streak?: {
    readonly current?: number;
    readonly best?: number;
    readonly lastDate?: string | null;
  };
  /** Flat rating numbers with no games-played counter. */
  readonly ratings?: Readonly<Partial<Record<CategoryId, number>>>;
  readonly attempts?: readonly AttemptLog[];
  readonly sessions?: readonly SessionLog[];
  readonly settings?: Partial<SettingsState>;
  readonly updatedAt?: string;
}

export type LegacySaveData = MatiksSaveDataV1;

/* ------------------------------------------------------------------ */
/* Defaults                                                            */
/* ------------------------------------------------------------------ */

export function createEmptySaveData(nowIso: string = new Date().toISOString()): MatiksSaveDataV2 {
  return {
    schemaVersion: SCHEMA_VERSION,
    profile: { displayName: 'Player', createdAt: nowIso },
    economy: { xp: 0, pi: 0 },
    streak: createInitialStreakState(),
    ratings: createInitialRatingTable(),
    adaptive: createInitialAdaptiveProfile(),
    weakness: {},
    schedule: {},
    logs: { attempts: [], sessions: [] },
    settings: {
      soundEnabled: true,
      hapticsEnabled: true,
      reduceMotion: false,
      dailyTargetMinutes: 20,
      theme: 'dark',
    },
    questionHistory: {},
    updatedAt: nowIso,
  };
}

/* ------------------------------------------------------------------ */
/* Migration                                                           */
/* ------------------------------------------------------------------ */

/**
 * Upgrade a v1 document to v2.
 *
 * Lossy by nature: v1 stored flat rating numbers with no game counts and had
 * no adaptive/weakness/schedule state, so those sections are seeded with
 * safe defaults while everything v1 *did* capture is preserved.
 */
export function migrateV1ToV2(legacy: MatiksSaveDataV1, nowIso: string): MatiksSaveDataV2 {
  const base = createEmptySaveData(nowIso);

  const ratings = { ...createInitialRatingTable() };
  if (legacy.ratings) {
    for (const id of CATEGORY_IDS) {
      const value = legacy.ratings[id];
      if (typeof value === 'number' && Number.isFinite(value)) {
        ratings[id] = { rating: value, gamesPlayed: 0 };
      }
    }
  }

  const legacyStreak = legacy.streak;
  const streak: StreakState = legacyStreak
    ? {
        current: Number.isFinite(legacyStreak.current) ? Number(legacyStreak.current) : 0,
        best: Number.isFinite(legacyStreak.best) ? Number(legacyStreak.best) : 0,
        lastActiveDate:
          typeof legacyStreak.lastDate === 'string' ? legacyStreak.lastDate : null,
        // v1 had no shield concept.
        shields: 0,
        repairOffer: null,
      }
    : base.streak;

  const legacySettings = legacy.settings ?? {};
  const legacyName = legacy.profile?.name;

  return {
    ...base,
    profile: {
      displayName:
        typeof legacyName === 'string' && legacyName.length > 0
          ? legacyName
          : base.profile.displayName,
      createdAt:
        typeof legacy.profile?.created === 'string'
          ? legacy.profile.created
          : base.profile.createdAt,
    },
    economy: {
      xp: Number.isFinite(legacy.xp) ? Number(legacy.xp) : 0,
      pi: Number.isFinite(legacy.pi) ? Number(legacy.pi) : 0,
    },
    streak,
    ratings,
    logs: {
      attempts: Array.isArray(legacy.attempts) ? [...legacy.attempts] : [],
      sessions: Array.isArray(legacy.sessions) ? [...legacy.sessions] : [],
    },
    settings: {
      soundEnabled: legacySettings.soundEnabled ?? base.settings.soundEnabled,
      hapticsEnabled: legacySettings.hapticsEnabled ?? base.settings.hapticsEnabled,
      reduceMotion: legacySettings.reduceMotion ?? base.settings.reduceMotion,
      dailyTargetMinutes:
        legacySettings.dailyTargetMinutes ?? base.settings.dailyTargetMinutes,
      theme: isThemePreference(legacySettings.theme) ? legacySettings.theme : 'dark',
    },
    updatedAt: typeof legacy.updatedAt === 'string' ? legacy.updatedAt : nowIso,
  };
}

/** True when a document looks like the unversioned v1 shape. */
export function isLegacyV1(value: unknown): value is MatiksSaveDataV1 {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;

  // An explicit v2 document is never legacy.
  if (record['schemaVersion'] === SCHEMA_VERSION) return false;
  if (typeof record['schemaVersion'] === 'number' && record['schemaVersion'] > 1) return false;

  // Recognise v1 by any of its distinctive keys.
  return 'ratings' in record || 'streak' in record || 'xp' in record || record['version'] === 1;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

export type ValidationError =
  | { readonly code: 'NOT_OBJECT' }
  | { readonly code: 'BAD_VERSION'; readonly found: unknown }
  | { readonly code: 'MISSING_FIELD'; readonly path: string }
  | { readonly code: 'BAD_TYPE'; readonly path: string; readonly found: string }
  | { readonly code: 'OUT_OF_RANGE'; readonly path: string };

export type ValidationResult =
  | { readonly ok: true; readonly data: MatiksSaveDataV2 }
  | { readonly ok: false; readonly errors: readonly ValidationError[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Sanitise an arbitrary `questionHistory` value into a bounded, well-typed
 * history (Phase 5A).
 *
 * Used on the load path BEFORE validation, so a legacy document carrying a
 * malformed history hydrates to a clean bounded history instead of failing
 * validation and triggering corrupt-storage recovery. Unknown game keys,
 * non-array values and non-string entries are dropped; every surviving list
 * is de-duplicated and capped at {@link QUESTION_HISTORY_LIMIT} newest-first
 * by the same domain ring buffer the store action uses.
 */
export function sanitizeQuestionHistory(value: unknown): QuestionHistory {
  if (!isPlainObject(value)) return {};

  const out: Partial<Record<GameId, readonly string[]>> = {};
  for (const gameId of GAME_IDS) {
    const list = value[gameId];
    if (!Array.isArray(list)) continue;

    const entries: string[] = [];
    for (const entry of list) {
      if (typeof entry === 'string' && entry.length > 0) entries.push(entry);
    }

    const bounded = appendFingerprints({}, gameId, entries);
    const boundedList = bounded[gameId];
    if (boundedList !== undefined) out[gameId] = boundedList;
  }
  return out;
}

/**
 * Deeply validate a v2 document.
 *
 * Any structural problem is reported rather than thrown, so the store can
 * fall back to a safe default instead of corrupting the player's data.
 *
 * On success the document is REBUILT field-by-field from the validated
 * values (Phase 5A): sections the validator has always checked are
 * constructed from their checked parts, and sections it has never checked
 * (adaptive internals, weakness, schedule, streak repair offer, log rows,
 * `updatedAt`) are carried through unchanged — exactly the semantics the
 * previous whole-document cast had, minus the cast.
 */
export function validateSaveData(input: unknown): ValidationResult {
  const errors: ValidationError[] = [];

  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ code: 'NOT_OBJECT' }] };
  }

  const version = input['schemaVersion'];
  if (version !== SCHEMA_VERSION) {
    errors.push({ code: 'BAD_VERSION', found: version });
  }

  /* --- profile ---------------------------------------------------- */
  const profile = input['profile'];
  let displayName: string | null = null;
  let createdAt: string | null = null;
  if (!isPlainObject(profile)) {
    errors.push({ code: 'MISSING_FIELD', path: 'profile' });
  } else {
    if (typeof profile['displayName'] === 'string') {
      displayName = profile['displayName'];
    } else {
      errors.push({
        code: 'BAD_TYPE',
        path: 'profile.displayName',
        found: typeof profile['displayName'],
      });
    }
    if (typeof profile['createdAt'] === 'string') {
      createdAt = profile['createdAt'];
    } else {
      errors.push({
        code: 'BAD_TYPE',
        path: 'profile.createdAt',
        found: typeof profile['createdAt'],
      });
    }
  }

  /* --- economy ---------------------------------------------------- */
  const economy = input['economy'];
  let economyXp: number | null = null;
  let economyPi: number | null = null;
  if (!isPlainObject(economy)) {
    errors.push({ code: 'MISSING_FIELD', path: 'economy' });
  } else {
    const xp = economy['xp'];
    if (typeof xp === 'number' && Number.isFinite(xp) && xp >= 0) {
      economyXp = xp;
    } else {
      errors.push({ code: 'OUT_OF_RANGE', path: 'economy.xp' });
    }
    const pi = economy['pi'];
    if (typeof pi === 'number' && Number.isFinite(pi) && pi >= 0) {
      economyPi = pi;
    } else {
      errors.push({ code: 'OUT_OF_RANGE', path: 'economy.pi' });
    }
  }

  /* --- streak ----------------------------------------------------- */
  const streak = input['streak'];
  let streakCurrent: number | null = null;
  let streakBest: number | null = null;
  let streakShields: number | null = null;
  let streakLastActiveDate: string | null = null;
  if (!isPlainObject(streak)) {
    errors.push({ code: 'MISSING_FIELD', path: 'streak' });
  } else {
    const current = streak['current'];
    if (typeof current === 'number' && Number.isFinite(current)) {
      streakCurrent = current;
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'streak.current', found: typeof current });
    }
    const best = streak['best'];
    if (typeof best === 'number' && Number.isFinite(best)) {
      streakBest = best;
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'streak.best', found: typeof best });
    }
    const shields = streak['shields'];
    if (typeof shields === 'number' && Number.isFinite(shields)) {
      streakShields = shields;
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'streak.shields', found: typeof shields });
    }
    const last = streak['lastActiveDate'];
    if (last === null || typeof last === 'string') {
      streakLastActiveDate = last;
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'streak.lastActiveDate', found: typeof last });
    }
  }

  /* --- ratings ---------------------------------------------------- */
  const ratings = input['ratings'];
  const ratingEntries: Partial<Record<CategoryId, RatingEntry>> = {};
  if (!isPlainObject(ratings)) {
    errors.push({ code: 'MISSING_FIELD', path: 'ratings' });
  } else {
    for (const id of CATEGORY_IDS) {
      const entry = ratings[id];
      if (!isPlainObject(entry)) {
        errors.push({ code: 'MISSING_FIELD', path: `ratings.${id}` });
        continue;
      }
      const rating = entry['rating'];
      const games = entry['gamesPlayed'];
      const ratingOk = typeof rating === 'number' && Number.isFinite(rating);
      const gamesOk = typeof games === 'number' && Number.isFinite(games);
      if (!ratingOk) {
        errors.push({ code: 'BAD_TYPE', path: `ratings.${id}.rating`, found: typeof rating });
      }
      if (!gamesOk) {
        errors.push({
          code: 'BAD_TYPE',
          path: `ratings.${id}.gamesPlayed`,
          found: typeof games,
        });
      }
      if (ratingOk && gamesOk) {
        ratingEntries[id] = { rating, gamesPlayed: games };
      }
    }
  }

  /* --- adaptive --------------------------------------------------- */
  const adaptive = input['adaptive'];
  if (!isPlainObject(adaptive) || !isPlainObject(adaptive['categories'])) {
    errors.push({ code: 'MISSING_FIELD', path: 'adaptive.categories' });
  }

  /* --- logs ------------------------------------------------------- */
  const logs = input['logs'];
  let logAttempts: readonly AttemptLog[] | null = null;
  let logSessions: readonly SessionLog[] | null = null;
  if (!isPlainObject(logs)) {
    errors.push({ code: 'MISSING_FIELD', path: 'logs' });
  } else {
    if (Array.isArray(logs['attempts'])) {
      logAttempts = logs['attempts'];
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'logs.attempts', found: typeof logs['attempts'] });
    }
    if (Array.isArray(logs['sessions'])) {
      logSessions = logs['sessions'];
    } else {
      errors.push({ code: 'BAD_TYPE', path: 'logs.sessions', found: typeof logs['sessions'] });
    }
  }

  /* --- settings --------------------------------------------------- */
  const settings = input['settings'];
  let soundEnabled: boolean | null = null;
  let hapticsEnabled: boolean | null = null;
  let reduceMotion: boolean | null = null;
  let dailyTargetMinutes: number | null = null;
  let theme: ThemePreference | null = null;
  if (!isPlainObject(settings)) {
    errors.push({ code: 'MISSING_FIELD', path: 'settings' });
  } else {
    for (const key of ['soundEnabled', 'hapticsEnabled', 'reduceMotion'] as const) {
      const value = settings[key];
      if (typeof value === 'boolean') {
        if (key === 'soundEnabled') soundEnabled = value;
        else if (key === 'hapticsEnabled') hapticsEnabled = value;
        else reduceMotion = value;
      } else {
        errors.push({ code: 'BAD_TYPE', path: `settings.${key}`, found: typeof value });
      }
    }
    const minutes = settings['dailyTargetMinutes'];
    if (typeof minutes === 'number') {
      dailyTargetMinutes = minutes;
    } else {
      errors.push({
        code: 'BAD_TYPE',
        path: 'settings.dailyTargetMinutes',
        found: typeof minutes,
      });
    }
    const themeValue = settings['theme'];
    if (themeValue === undefined) {
      // Optional: absent is valid (legacy v2 documents).
    } else if (isThemePreference(themeValue)) {
      theme = themeValue;
    } else {
      errors.push({
        code: 'BAD_TYPE',
        path: 'settings.theme',
        found: typeof themeValue,
      });
    }
  }

  /* --- questionHistory (Phase 5A) ---------------------------------- */
  const historyInput = input['questionHistory'];
  let questionHistory: QuestionHistory = {};
  if (historyInput !== undefined) {
    if (!isPlainObject(historyInput)) {
      errors.push({ code: 'BAD_TYPE', path: 'questionHistory', found: typeof historyInput });
    } else {
      const validated: Partial<Record<GameId, readonly string[]>> = {};
      for (const key of Object.keys(historyInput)) {
        const gameId = GAME_IDS.find((id) => id === key);
        if (gameId === undefined) {
          errors.push({ code: 'BAD_TYPE', path: `questionHistory.${key}`, found: 'unknown game id' });
          continue;
        }
        const list = historyInput[key];
        if (!Array.isArray(list)) {
          errors.push({ code: 'BAD_TYPE', path: `questionHistory.${gameId}`, found: typeof list });
          continue;
        }
        const entries: string[] = [];
        let invalidEntry = false;
        for (const entry of list) {
          if (typeof entry !== 'string' || entry.length === 0) {
            invalidEntry = true;
            break;
          }
          entries.push(entry);
        }
        if (invalidEntry) {
          errors.push({
            code: 'BAD_TYPE',
            path: `questionHistory.${gameId}`,
            found: 'non-string entry',
          });
          continue;
        }
        if (entries.length > QUESTION_HISTORY_LIMIT) {
          errors.push({ code: 'OUT_OF_RANGE', path: `questionHistory.${gameId}` });
          continue;
        }
        validated[gameId] = entries;
      }
      questionHistory = validated;
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  /* --- assemble ---------------------------------------------------- */
  // Unreachable fallbacks (`??`) satisfy the compiler; validation above has
  // already guaranteed every checked value is present.
  const ratingsOut: Record<CategoryId, RatingEntry> = { ...createInitialRatingTable() };
  for (const id of CATEGORY_IDS) {
    const entry = ratingEntries[id];
    if (entry !== undefined) ratingsOut[id] = entry;
  }

  const data: MatiksSaveDataV2 = {
    schemaVersion: SCHEMA_VERSION,
    profile: {
      displayName: displayName ?? '',
      createdAt: createdAt ?? '',
    },
    economy: {
      xp: economyXp ?? 0,
      pi: economyPi ?? 0,
    },
    streak: {
      current: streakCurrent ?? 0,
      best: streakBest ?? 0,
      shields: streakShields ?? 0,
      lastActiveDate: streakLastActiveDate,
      // Never validated before; carried through unchanged.
      repairOffer: (isPlainObject(streak) ? streak['repairOffer'] : null) as StreakState['repairOffer'],
    },
    ratings: ratingsOut,
    // Adaptive content beyond the categories object was never validated;
    // the original value is carried through unchanged (asserted straight from
    // the untyped input, exactly like weakness/schedule/updatedAt below).
    adaptive: input['adaptive'] as AdaptiveProfile,
    // Neither weakness nor schedule has ever been validated; carried as-is.
    weakness: input['weakness'] as WeaknessTable,
    schedule: input['schedule'] as Readonly<Record<DateKey, ScheduleDay>>,
    logs: {
      attempts: logAttempts ?? [],
      sessions: logSessions ?? [],
    },
    settings: {
      soundEnabled: soundEnabled ?? false,
      hapticsEnabled: hapticsEnabled ?? false,
      reduceMotion: reduceMotion ?? false,
      dailyTargetMinutes: dailyTargetMinutes ?? 0,
      ...(theme !== null ? { theme } : {}),
    },
    questionHistory,
    // Never validated before; carried through unchanged.
    updatedAt: input['updatedAt'] as string,
  };

  return { ok: true, data };
}

/**
 * Normalise any stored document into a valid v2 object.
 * Returns null when nothing recognisable is present (fresh install).
 */
export function normalizeSaveData(
  input: unknown,
  nowIso: string = new Date().toISOString(),
): MatiksSaveDataV2 | null {
  if (typeof input !== 'object' || input === null) return null;

  const record = input as Record<string, unknown>;

  if (record['schemaVersion'] === SCHEMA_VERSION) {
    // Phase 5A: sanitise the question history BEFORE validating, so a legacy
    // document with a malformed history hydrates to a clean bounded history
    // and NEVER triggers corrupt-storage recovery. An absent history
    // sanitises to `{}`, which validation then materialises on the document.
    const candidate: Record<string, unknown> = {
      ...record,
      questionHistory: sanitizeQuestionHistory(record['questionHistory']),
    };

    const check = validateSaveData(candidate);
    if (!check.ok) return null;
    if (check.data.settings.theme !== undefined) return check.data;
    return {
      ...check.data,
      settings: {
        ...check.data.settings,
        theme: 'dark',
      },
    };
  }

  if (isLegacyV1(record)) {
    return migrateV1ToV2(record as MatiksSaveDataV1, nowIso);
  }

  // Nothing recognisable — treat as a fresh install.
  return null;
}