/**
 * Matiks Solo — XP & level curve.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 */

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** XP awarded for each event kind. */
export const XP_AWARDS = {
  /** Won a ranked match. */
  win: 30,
  /** Lost a ranked match — participation credit. */
  loss: 10,
  /** Any single correct answer. */
  correct: 2,
  /** Completing the daily training schedule. */
  daily: 50,
} as const;

export type XpAwardKind = keyof typeof XP_AWARDS;

/** Streak bonus: `min(20 * streak, 400)`. */
export const STREAK_XP_PER_DAY = 20;
export const STREAK_XP_CAP = 400;

/** Level 1 is the first level; level 0 means "not yet started". */
export const MIN_LEVEL = 0;
export const MAX_LEVEL = 100;

/** Base coefficient of the curve: `100 * n^1.5`. */
export const XP_BASE = 100;
export const XP_EXPONENT = 1.5;

/* ------------------------------------------------------------------ */
/* Curve                                                               */
/* ------------------------------------------------------------------ */

/**
 * Total XP required to REACH level `n`.
 *   xpForLevel(n) = round(100 * n^1.5)
 */
export function xpForLevel(level: number): number {
  if (!Number.isFinite(level) || level <= 0) return 0;
  return Math.round(XP_BASE * level ** XP_EXPONENT);
}

/**
 * Inverse of {@link xpForLevel}: the highest level whose threshold is
 * `<= xp`. Guaranteed to round-trip — `levelForXp(xpForLevel(n)) === n`
 * for every `n >= 1`.
 */
export function levelForXp(xp: number): number {
  if (!Number.isFinite(xp) || xp <= 0) return MIN_LEVEL;

  // Curve is strictly increasing for n >= 1, so a binary search is exact.
  let low = MIN_LEVEL;
  let high = MAX_LEVEL;

  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (xpForLevel(mid) <= xp) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return Math.min(MAX_LEVEL, low);
}

/** XP still needed to reach the next level from `xp`. 0 at max level. */
export function xpToNextLevel(xp: number): number {
  const level = levelForXp(xp);
  if (level >= MAX_LEVEL) return 0;
  return Math.max(0, xpForLevel(level + 1) - xp);
}

export interface LevelProgress {
  readonly level: number;
  /** XP already banked inside the current level. */
  readonly xpIntoLevel: number;
  /** XP required to clear the current level. */
  readonly xpForLevelSpan: number;
  /** `xpIntoLevel / xpForLevelSpan`, clamped to [0, 1]. */
  readonly ratio: number;
  readonly isMaxLevel: boolean;
}

/** Progress bar data for the current level. */
export function getLevelProgress(xp: number): LevelProgress {
  const level = levelForXp(xp);
  const isMaxLevel = level >= MAX_LEVEL;

  const floorXp = xpForLevel(level);
  const ceilingXp = isMaxLevel ? floorXp : xpForLevel(level + 1);
  const span = Math.max(1, ceilingXp - floorXp);
  const into = Math.max(0, xp - floorXp);

  return {
    level,
    xpIntoLevel: into,
    xpForLevelSpan: ceilingXp - floorXp,
    ratio: isMaxLevel ? 1 : Math.min(1, into / span),
    isMaxLevel,
  };
}

/* ------------------------------------------------------------------ */
/* Awards                                                              */
/* ------------------------------------------------------------------ */

/** Streak bonus XP: `min(20 * streak, 400)`. Negative streaks yield 0. */
export function streakXp(streak: number): number {
  if (!Number.isFinite(streak) || streak <= 0) return 0;
  return Math.min(STREAK_XP_PER_DAY * Math.floor(streak), STREAK_XP_CAP);
}

/** Resolve the XP value for an award kind. */
export function xpForAward(kind: XpAwardKind): number {
  return XP_AWARDS[kind];
}

/**
 * Apply one or more awards to a running total.
 * Passing a negative total is treated as 0 so the ledger can never go below zero.
 */
export function applyAwards(
  currentXp: number,
  awards: ReadonlyArray<XpAwardKind | { readonly kind: 'streak'; readonly streak: number }>,
): number {
  const base = Number.isFinite(currentXp) && currentXp > 0 ? Math.floor(currentXp) : 0;
  let total = base;

  for (const award of awards) {
    if (typeof award === 'string') {
      total += XP_AWARDS[award];
    } else if (award.kind === 'streak') {
      total += streakXp(award.streak);
    }
  }

  return total;
}

/** True when adding XP crosses into a new level. */
export function didLevelUp(beforeXp: number, afterXp: number): boolean {
  return levelForXp(afterXp) > levelForXp(beforeXp);
}