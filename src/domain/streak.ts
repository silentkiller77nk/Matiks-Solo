/**
 * Matiks Solo — Daily streak engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * All date math works on LOCAL calendar days (`YYYY-MM-DD`), never on raw
 * millisecond deltas, so a session that crosses midnight or a DST boundary
 * still resolves to the correct gap.
 *
 * Gap rules (gap = calendar days between last active day and today):
 *   0     -> no change (already trained today)
 *   1     -> streak + 1
 *   2     -> auto-consume a shield (cap 1) and keep the streak,
 *            otherwise the streak resets to 1 and a 24h Pi repair offer opens
 *   >= 3  -> streak resets to 1, no repair offer
 */

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** A player can hold at most one streak shield. */
export const SHIELD_CAP = 1;

/** Streaks restart at 1 after a break. */
export const STREAK_RESET_VALUE = 1;

/** Pi cost = `REPAIR_PI_PER_STREAK_DAY * min(prevStreak, REPAIR_MAX_DAYS)`. */
export const REPAIR_PI_PER_STREAK_DAY = 100;
export const REPAIR_MAX_DAYS = 10;

/** The repair offer is live for 24 hours from the moment the break is detected. */
export const REPAIR_WINDOW_MS = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type StreakOutcome =
  | 'started' // first ever training day
  | 'noop' // already trained today
  | 'advanced' // consecutive day, +1
  | 'shielded' // gap of 2 absorbed by a shield
  | 'broken'; // gap of 2 with no shield, or gap >= 3

export interface RepairOffer {
  /** Pi required to restore the previous streak. */
  readonly cost: number;
  /** ISO timestamp after which the offer expires. */
  readonly expiresAt: string;
  /** The streak value that will be restored if the offer is taken. */
  readonly restoreStreak: number;
}

export interface StreakState {
  readonly current: number;
  readonly best: number;
  /** Local `YYYY-MM-DD` of the last training day, or null if never trained. */
  readonly lastActiveDate: string | null;
  /** Available shields, 0..{@link SHIELD_CAP}. */
  readonly shields: number;
  /** Pending repair offer, if one is open. */
  readonly repairOffer: RepairOffer | null;
}

export interface StreakTransition {
  readonly state: StreakState;
  readonly outcome: StreakOutcome;
  /** Calendar-day gap that was resolved (0 when the outcome is `noop`). */
  readonly gap: number;
  /** Pi spent, if any. */
  readonly piSpent: number;
}

/* ------------------------------------------------------------------ */
/* Date helpers                                                        */
/* ------------------------------------------------------------------ */

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Format a Date as a LOCAL `YYYY-MM-DD` key. */
export function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** Parse a `YYYY-MM-DD` key into a local-midnight Date. Throws on bad input. */
export function parseDateKey(key: string): Date {
  const match = DATE_KEY_PATTERN.exec(key);
  if (!match) throw new Error(`Invalid date key: ${key}`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day);
  // Reject impossible dates such as 2025-02-30.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    throw new Error(`Invalid date key: ${key}`);
  }
  return date;
}

export function isValidDateKey(key: string): boolean {
  try {
    parseDateKey(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whole calendar days from `fromKey` to `toKey`.
 * Negative when `toKey` precedes `fromKey` (e.g. a device clock moved back).
 */
export function daysBetween(fromKey: string, toKey: string): number {
  const from = parseDateKey(fromKey);
  const to = parseDateKey(toKey);

  // Normalise both to UTC midnight on the same calendar date, which makes the
  // subtraction immune to DST shifts and local timezone offsets.
  const fromUtc = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const toUtc = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());

  return Math.round((toUtc - fromUtc) / 86_400_000);
}

/** Classify a gap into the four streak branches. */
export function gapBranch(gap: number): 'noop' | 'consecutive' | 'grace' | 'broken' {
  if (gap <= 0) return 'noop';
  if (gap === 1) return 'consecutive';
  if (gap === 2) return 'grace';
  return 'broken';
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

/** A pristine streak state for a brand-new player. */
export function createInitialStreakState(): StreakState {
  return {
    current: 0,
    best: 0,
    lastActiveDate: null,
    shields: 0,
    repairOffer: null,
  };
}

/**
 * Pi cost to repair a broken streak: `100 * min(prevStreak, 10)`.
 * A zero-length streak costs nothing to rebuild, so it returns 0.
 */
export function repairCostForStreak(previousStreak: number): number {
  if (!Number.isFinite(previousStreak) || previousStreak <= 0) return 0;
  return REPAIR_PI_PER_STREAK_DAY * Math.min(Math.floor(previousStreak), REPAIR_MAX_DAYS);
}

/**
 * Grant a shield, respecting the hard cap of {@link SHIELD_CAP}.
 * Extra shields beyond the cap are discarded.
 */
export function grantShield(state: StreakState, amount = 1): StreakState {
  const granted = Number.isFinite(amount) ? Math.floor(amount) : 0;
  if (granted <= 0) return state;
  const shields = Math.min(SHIELD_CAP, state.shields + granted);
  if (shields === state.shields) return state;
  return { ...state, shields };
}

/* ------------------------------------------------------------------ */
/* Core transition                                                     */
/* ------------------------------------------------------------------ */

/**
 * Resolve today's training day against the stored streak.
 *
 * `nowIso` is injected (rather than read from the clock) so the module stays
 * pure and the 24h repair window is deterministic under test.
 */
export function applyTrainingDay(
  state: StreakState,
  todayKey: string,
  nowIso: string,
): StreakTransition {
  /* --- first ever session --------------------------------------- */
  if (state.lastActiveDate === null) {
    const next: StreakState = {
      current: STREAK_RESET_VALUE,
      best: Math.max(state.best, STREAK_RESET_VALUE),
      lastActiveDate: todayKey,
      shields: state.shields,
      repairOffer: null,
    };
    return { state: next, outcome: 'started', gap: 0, piSpent: 0 };
  }

  const gap = daysBetween(state.lastActiveDate, todayKey);

  /* --- gap <= 0: already trained today (or clock skew) ----------- */
  if (gap <= 0) {
    return { state, outcome: 'noop', gap: 0, piSpent: 0 };
  }

  /* --- gap === 1: consecutive ------------------------------------ */
  if (gap === 1) {
    const current = state.current + 1;
    const next: StreakState = {
      current,
      best: Math.max(state.best, current),
      lastActiveDate: todayKey,
      shields: state.shields,
      // A repair offer is moot once the streak is alive again.
      repairOffer: null,
    };
    return { state: next, outcome: 'advanced', gap, piSpent: 0 };
  }

  /* --- gap === 2: grace window — shield or break ----------------- */
  if (gap === 2) {
    if (state.shields >= 1) {
      const current = state.current + 1;
      const next: StreakState = {
        current,
        best: Math.max(state.best, current),
        lastActiveDate: todayKey,
        shields: state.shields - 1,
        repairOffer: null,
      };
      return { state: next, outcome: 'shielded', gap, piSpent: 0 };
    }

    // No shield: break the streak but open a 24h Pi repair offer.
    const restoreStreak = state.current;
    const cost = repairCostForStreak(restoreStreak);
    const expiresAt = new Date(new Date(nowIso).getTime() + REPAIR_WINDOW_MS).toISOString();

    const next: StreakState = {
      current: STREAK_RESET_VALUE,
      best: state.best,
      lastActiveDate: todayKey,
      shields: state.shields,
      repairOffer: { cost, expiresAt, restoreStreak },
    };
    return { state: next, outcome: 'broken', gap, piSpent: 0 };
  }

  /* --- gap >= 3: hard reset, no repair offer --------------------- */
  const next: StreakState = {
    current: STREAK_RESET_VALUE,
    best: state.best,
    lastActiveDate: todayKey,
    shields: state.shields,
    repairOffer: null,
  };
  return { state: next, outcome: 'broken', gap, piSpent: 0 };
}

/* ------------------------------------------------------------------ */
/* Repair                                                              */
/* ------------------------------------------------------------------ */

/** True when a repair offer still exists and has not expired. */
export function isRepairOfferActive(state: StreakState, nowIso: string): boolean {
  const offer = state.repairOffer;
  if (!offer) return false;
  return new Date(nowIso).getTime() < new Date(offer.expiresAt).getTime();
}

/**
 * Spend Pi to restore a broken streak.
 *
 * Returns the new state plus the Pi spent. Fails (no state change, 0 spent)
 * when there is no active offer, the window has expired, or the balance is
 * insufficient.
 */
export function repairStreak(
  state: StreakState,
  piBalance: number,
  nowIso: string,
): StreakTransition {
  const offer = state.repairOffer;
  if (!offer) return { state, outcome: 'noop', gap: 0, piSpent: 0 };
  if (!isRepairOfferActive(state, nowIso)) {
    return { state, outcome: 'noop', gap: 0, piSpent: 0 };
  }
  if (!Number.isFinite(piBalance) || piBalance < offer.cost) {
    return { state, outcome: 'noop', gap: 0, piSpent: 0 };
  }

  const restored = Math.max(offer.restoreStreak, state.current);
  const next: StreakState = {
    ...state,
    current: restored,
    best: Math.max(state.best, restored),
    repairOffer: null,
  };

  return { state: next, outcome: 'advanced', gap: 0, piSpent: offer.cost };
}