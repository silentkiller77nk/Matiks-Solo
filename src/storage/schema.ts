/**
 * Matiks Solo — Persistence schema (v2) and validation.
 *
 * This module knows about *shapes*, never about *where* they live. The
 * actual localStorage access lives in `localStore.ts`.
 */

import { CATEGORY_IDS } from '../domain/types';
import type { AttemptLog, CategoryId, DateKey, SessionLog } from '../domain/types';
import { createInitialRatingTable } from '../domain/elo';
import type { RatingTable } from '../domain/elo';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import type { AdaptiveProfile } from '../domain/adaptive';
import { createInitialStreakState } from '../domain/streak';
import type { StreakState } from '../domain/streak';
import type { WeaknessTable } from '../domain/weakness';
import type { ScheduleDay } from '../domain/schedule';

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
 * Deeply validate a v2 document.
 *
 * Any structural problem is reported rather than thrown, so the store can
 * fall back to a safe default instead of corrupting the player's data.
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
  if (!isPlainObject(profile)) {
    errors.push({ code: 'MISSING_FIELD', path: 'profile' });
  } else {
    if (typeof profile['displayName'] !== 'string') {
      errors.push({
        code: 'BAD_TYPE',
        path: 'profile.displayName',
        found: typeof profile['displayName'],
      });
    }
    if (typeof profile['createdAt'] !== 'string') {
      errors.push({
        code: 'BAD_TYPE',
        path: 'profile.createdAt',
        found: typeof profile['createdAt'],
      });
    }
  }

  /* --- economy ---------------------------------------------------- */
  const economy = input['economy'];
  if (!isPlainObject(economy)) {
    errors.push({ code: 'MISSING_FIELD', path: 'economy' });
  } else {
    for (const key of ['xp', 'pi'] as const) {
      const value = economy[key];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        errors.push({ code: 'OUT_OF_RANGE', path: `economy.${key}` });
      }
    }
  }

  /* --- streak ----------------------------------------------------- */
  const streak = input['streak'];
  if (!isPlainObject(streak)) {
    errors.push({ code: 'MISSING_FIELD', path: 'streak' });
  } else {
    for (const key of ['current', 'best', 'shields'] as const) {
      const value = streak[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        errors.push({ code: 'BAD_TYPE', path: `streak.${key}`, found: typeof value });
      }
    }
    const last = streak['lastActiveDate'];
    if (last !== null && typeof last !== 'string') {
      errors.push({ code: 'BAD_TYPE', path: 'streak.lastActiveDate', found: typeof last });
    }
  }

  /* --- ratings ---------------------------------------------------- */
  const ratings = input['ratings'];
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
      if (typeof rating !== 'number' || !Number.isFinite(rating)) {
        errors.push({ code: 'BAD_TYPE', path: `ratings.${id}.rating`, found: typeof rating });
      }
      const games = entry['gamesPlayed'];
      if (typeof games !== 'number' || !Number.isFinite(games)) {
        errors.push({
          code: 'BAD_TYPE',
          path: `ratings.${id}.gamesPlayed`,
          found: typeof games,
        });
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
  if (!isPlainObject(logs)) {
    errors.push({ code: 'MISSING_FIELD', path: 'logs' });
  } else {
    if (!Array.isArray(logs['attempts'])) {
      errors.push({ code: 'BAD_TYPE', path: 'logs.attempts', found: typeof logs['attempts'] });
    }
    if (!Array.isArray(logs['sessions'])) {
      errors.push({ code: 'BAD_TYPE', path: 'logs.sessions', found: typeof logs['sessions'] });
    }
  }

  /* --- settings --------------------------------------------------- */
  const settings = input['settings'];
  if (!isPlainObject(settings)) {
    errors.push({ code: 'MISSING_FIELD', path: 'settings' });
  } else {
    for (const key of ['soundEnabled', 'hapticsEnabled', 'reduceMotion'] as const) {
      if (typeof settings[key] !== 'boolean') {
        errors.push({ code: 'BAD_TYPE', path: `settings.${key}`, found: typeof settings[key] });
      }
    }
    if (typeof settings['dailyTargetMinutes'] !== 'number') {
      errors.push({
        code: 'BAD_TYPE',
        path: 'settings.dailyTargetMinutes',
        found: typeof settings['dailyTargetMinutes'],
      });
    }
    if (settings['theme'] !== undefined && !isThemePreference(settings['theme'])) {
      errors.push({
        code: 'BAD_TYPE',
        path: 'settings.theme',
        found: typeof settings['theme'],
      });
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  // Structural checks passed — the object is shaped like a v2 document.
  return { ok: true, data: input as unknown as MatiksSaveDataV2 };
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
    const check = validateSaveData(input);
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