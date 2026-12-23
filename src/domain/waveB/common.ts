/**
 * Matiks Solo — Wave B shared infrastructure.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Wave B games (G05, G06, G07, G09) are continuous, trial-based cognitive
 * tasks. They are deliberately NOT modelled as `GeneratedItem` duels: a Dual
 * N-Back block is a single stream of steps, not five independent questions,
 * and forcing it into the 3x4 keypad shape would destroy the mechanic.
 *
 * What Wave B DOES share with Wave A is the discipline: every random choice
 * flows through an injected `Rng`, every timestamp is passed in as `nowMs`,
 * and every rate/count is controlled EXACTLY rather than left to chance.
 */

import type { Rng } from '../prng';

/* ------------------------------------------------------------------ */
/* Numeric helpers                                                     */
/* ------------------------------------------------------------------ */

/** Clamp a finite number into an inclusive integer range. */
export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  const low = Math.min(min, max);
  const high = Math.max(min, max);
  return Math.min(high, Math.max(low, Math.round(value)));
}

/** Clamp into [0, 1], mapping non-finite input to 0. */
export function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Safe division that returns `fallback` instead of `NaN`/`Infinity`. */
export function safeDivide(numerator: number, denominator: number, fallback = 0): number {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return fallback;
  }
  return numerator / denominator;
}

/**
 * Median of a numeric list.
 *
 * Even-length lists average the two central values, so the reported median is
 * always the true statistical median rather than a lower-central pick.
 * Returns 0 for an empty list — "no data" must not surface as `NaN`.
 */
export function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const high = sorted[mid];
  if (high === undefined) return 0;

  if (sorted.length % 2 === 1) return high;

  const low = sorted[mid - 1];
  if (low === undefined) return high;
  return (low + high) / 2;
}

/** Mean of a numeric list; 0 when empty. */
export function meanOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const value of values) sum += Number.isFinite(value) ? value : 0;
  return sum / values.length;
}

/** Share of `values` that satisfy `predicate`, in [0, 1]; 0 when empty. */
export function rateOf(values: readonly number[], predicate: (value: number) => boolean): number {
  if (values.length === 0) return 0;
  let hits = 0;
  for (const value of values) if (predicate(value)) hits += 1;
  return hits / values.length;
}

/* ------------------------------------------------------------------ */
/* Exact-count selection                                               */
/* ------------------------------------------------------------------ */

/**
 * Pick exactly `count` distinct indices from `[0, poolSize)`, sorted ascending.
 *
 * EXACT count control is the whole point. Every Wave B task needs a *guaranteed*
 * rate of targets (N-back matches, Stroop incongruents, No-Go trials) so a
 * session is never trivially empty and never degenerate. Drawing each slot
 * independently would leave the realized rate at the mercy of the binomial,
 * which for a 12-trial block can easily land at 0% or 60%.
 */
export function chooseExactIndices(rng: Rng, poolSize: number, count: number): number[] {
  if (poolSize <= 0 || count <= 0) return [];

  const pool: number[] = [];
  for (let i = 0; i < poolSize; i += 1) pool.push(i);

  return rng.sample(pool, Math.min(count, poolSize)).sort((a, b) => a - b);
}

/**
 * Round a target rate into a match count that is guaranteed to stay inside the
 * task's published tolerance band.
 *
 * The rounding is deliberately conservative: it never returns 0 for a non-empty
 * pool, and never exceeds the pool size.
 */
export function exactCountForRate(poolSize: number, rate: number): number {
  if (poolSize <= 0) return 0;
  return clampInt(Math.round(poolSize * clampUnit(rate)), 1, poolSize);
}

/* ------------------------------------------------------------------ */
/* Distinct redraws                                                    */
/* ------------------------------------------------------------------ */

/**
 * Pick a value in `[0, count)` that is NOT `excluded`.
 *
 * Used to build the *non-matching* side of an N-back block: a forced
 * non-match must be provably different from its anchor, not merely "probably".
 * Returns `excluded` unchanged when there is no alternative (count <= 1).
 */
export function pickExcluding(rng: Rng, excluded: number, count: number): number {
  if (count <= 1) return excluded;

  const roll = rng.int(0, count - 2);
  return roll >= excluded ? roll + 1 : roll;
}