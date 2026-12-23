/**
 * Matiks Solo — Sidecar persistence (Phase 3, additive).
 *
 * The v2 save document is deliberately left alone: `validateSaveData()` is a
 * strict shape check with its own test suite, and widening it here would risk
 * both. The two slices below are therefore stored under a SEPARATE key and are
 * purely additive telemetry:
 *
 *   - rating history snapshots (drives the Progress rating curve)
 *   - daily-challenge attempt progress (the 0/6 ring)
 *
 * Losing this data is non-fatal — the app degrades to "no history" / "0/6" —
 * which is exactly the property that justifies keeping it out of the save doc.
 */

import type { CategoryId, DateKey, GameMode } from '../domain/types';
import { resolveLocalStorage } from './localStore';
import type { StorageLike } from './localStore';

/** Storage key for the sidecar document. Distinct from the save key. */
export const SIDECAR_KEY = 'matiks-solo:telemetry';

/** Rating snapshots are capped so the sidecar can never grow without bound. */
export const RATING_HISTORY_CAP = 400;

/** Daily-challenge size, mirrored from `sessionBuilder.DAILY_CHALLENGE_SIZE`. */
export const DAILY_TARGET = 6;

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

/** One rating observation, written when a match settles. */
export interface RatingSnapshot {
  /** ISO timestamp of the settlement. */
  readonly at: string;
  readonly categoryId: CategoryId;
  readonly rating: number;
  /** Elo delta applied by that match. */
  readonly delta: number;
  /** Whether the match moved the ladder (`practice_bot` never does). */
  readonly rated: boolean;
  readonly mode: GameMode;
}

/** Daily-challenge progress, valid for exactly one local day. */
export interface DailyProgress {
  readonly dateKey: DateKey;
  /** Rounds completed today, clamped to [0, DAILY_TARGET]. */
  readonly completed: number;
}

export interface SidecarData {
  readonly ratingHistory: readonly RatingSnapshot[];
  /** `null` when no challenge has been started today. */
  readonly daily: DailyProgress | null;
  /**
   * Default duel mode preselected in the Arena.
   *
   * This is the ONE preference with no home in the v2 document: `SettingsState`
   * carries sound/haptics/reduceMotion/dailyTargetMinutes but no match-mode
   * field, and widening that schema would churn `validateSaveData` and its test
   * suite. Sound/haptics/reduceMotion are therefore read from and written to the
   * authoritative v2 `settings`, and only this single UI preference rides here.
   */
  readonly defaultMode: GameMode;
  /**
   * Opt-in for the daily challenge pool to include Wave B game ids.
   *
   * Off by default so the daily bundle stays byte-identical to Wave A unless
   * the player explicitly turns it on in Settings. Lives in the sidecar for
   * the same reason as `defaultMode`: it is a UI preference with no home in
   * the strict v2 save schema.
   */
  readonly includeWaveBInDaily: boolean;
}

/* ------------------------------------------------------------------ */
/* Factory                                                             */
/* ------------------------------------------------------------------ */

export interface SidecarStore {
  load(): SidecarData;
  /** Append one rating snapshot; never throws, never grows past the cap. */
  appendRating(snapshot: RatingSnapshot): void;
  /** Record daily progress for `dateKey`, resetting when the day rolls over. */
  setDailyProgress(dateKey: DateKey, completed: number): void;
  /** Persist the default duel mode. */
  setDefaultMode(mode: GameMode): void;
  /** Persist the daily-challenge Wave B opt-in. */
  setIncludeWaveBInDaily(enabled: boolean): void;
  clear(): void;
}

export function createEmptySidecar(): SidecarData {
  return {
    ratingHistory: [],
    daily: null,
    defaultMode: 'ranked_bot',
    includeWaveBInDaily: false,
  };
}

/** Clamp a completed-round count into the valid range. */
export function clampDailyCompleted(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(DAILY_TARGET, Math.max(0, Math.floor(value)));
}

export function createSidecarStore(
  options: { readonly storage?: StorageLike | null; readonly key?: string } = {},
): SidecarStore {
  const storage = options.storage !== undefined ? options.storage : resolveLocalStorage();
  const key = options.key ?? SIDECAR_KEY;

  function read(): SidecarData {
    if (!storage) return createEmptySidecar();

    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      return createEmptySidecar();
    }

    if (raw === null || raw.length === 0) return createEmptySidecar();

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return createEmptySidecar();
    }

    if (typeof parsed !== 'object' || parsed === null) return createEmptySidecar();
    const record = parsed as Record<string, unknown>;

    const history = Array.isArray(record['ratingHistory'])
      ? (record['ratingHistory'] as RatingSnapshot[]).filter(
          (entry) =>
            typeof entry === 'object' &&
            entry !== null &&
            typeof entry['rating'] === 'number' &&
            Number.isFinite(entry['rating']),
        )
      : [];

    const dailyRaw = record['daily'];
    let daily: DailyProgress | null = null;
    if (
      typeof dailyRaw === 'object' &&
      dailyRaw !== null &&
      typeof (dailyRaw as Record<string, unknown>)['dateKey'] === 'string'
    ) {
      const d = dailyRaw as unknown as DailyProgress;
      daily = { dateKey: d.dateKey, completed: clampDailyCompleted(d.completed) };
    }

    // Only the two bot-duel modes are meaningful here; anything else falls back.
    const modeRaw = record['defaultMode'];
    const defaultMode: GameMode =
      modeRaw === 'practice_bot' || modeRaw === 'ranked_bot' ? modeRaw : 'ranked_bot';

    return {
      ratingHistory: history.slice(-RATING_HISTORY_CAP),
      daily,
      defaultMode,
      includeWaveBInDaily: record['includeWaveBInDaily'] === true,
    };
  }

  function write(data: SidecarData): void {
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(data));
    } catch {
      // A failed telemetry write must never surface as a user-facing error.
    }
  }

  function load(): SidecarData {
    return read();
  }

  function appendRating(snapshot: RatingSnapshot): void {
    const current = read();
    const next = [...current.ratingHistory, snapshot].slice(-RATING_HISTORY_CAP);
    write({ ...current, ratingHistory: next });
  }

  function setDailyProgress(dateKey: DateKey, completed: number): void {
    const current = read();
    // A stored day that is no longer today is stale: start a fresh counter.
    const carried =
      current.daily !== null && current.daily.dateKey === dateKey
        ? current.daily.completed
        : 0;
    const next = Math.max(carried, clampDailyCompleted(completed));
    write({ ...current, daily: { dateKey, completed: next } });
  }

  function setDefaultMode(mode: GameMode): void {
    const current = read();
    write({ ...current, defaultMode: mode });
  }

  function setIncludeWaveBInDaily(enabled: boolean): void {
    const current = read();
    write({ ...current, includeWaveBInDaily: enabled === true });
  }

  function clear(): void {
    write(createEmptySidecar());
  }

  return { load, appendRating, setDailyProgress, setDefaultMode, setIncludeWaveBInDaily, clear };
}

/** App-wide sidecar instance. */
export const sidecar = createSidecarStore();