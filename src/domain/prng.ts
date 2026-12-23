/**
 * Matiks Solo — Deterministic seeded PRNG.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / Math.random imports.
 *
 * Every random choice in the app flows through an `Rng` created here, so a
 * given seed always reproduces the exact same session. This is what makes
 * generators, daily challenges and bot simulations testable.
 *
 * Algorithm: Mulberry32 — a 32-bit state generator with a good enough
 * distribution for game content and no dependencies.
 */

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface Rng {
  /** Next float in [0, 1). */
  next(): number;
  /** Uniform integer in the inclusive range [min, max]. */
  int(min: number, max: number): number;
  /** Uniform float in [min, max). */
  float(min: number, max: number): number;
  /** True with probability `probability` (clamped to [0, 1]). */
  chance(probability: number): boolean;
  /** A random element of `items`; throws on an empty array. */
  pick<T>(items: readonly T[]): T;
  /** A new shuffled array (Fisher-Yates); the input is never mutated. */
  shuffle<T>(items: readonly T[]): T[];
  /** A shuffled copy with at most `count` elements. */
  sample<T>(items: readonly T[], count: number): T[];
  /** Pick an item with probability proportional to its weight. */
  weighted<T>(items: readonly T[], weights: readonly number[]): T;
  /** The current internal state — useful for snapshotting/debugging. */
  readonly state: number;
}

export type RngSeed = number | string;

/* ------------------------------------------------------------------ */
/* Seed handling                                                       */
/* ------------------------------------------------------------------ */

const MAX_U32 = 0x1_0000_0000;

/**
 * FNV-1a string hash, folded into a 32-bit integer.
 * Deterministic across runs and platforms, unlike hash tricks that rely on
 * floating-point arithmetic.
 */
export function hashSeedString(input: string): number {
  let hash = 0x811c9dc5;

  for (let i = 0; i < input.length; i += 1) {
    hash = (hash ^ input.charCodeAt(i)) >>> 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }

  return hash >>> 0;
}

/**
 * Normalise any seed into a 32-bit unsigned integer.
 * Strings are hashed; finite numbers are folded; anything non-finite falls
 * back to 0 so a bad seed degrades deterministically instead of throwing.
 */
export function normalizeSeed(seed: RngSeed): number {
  if (typeof seed === 'string') return hashSeedString(seed) >>> 0;
  if (!Number.isFinite(seed)) return 0;

  // Fold fractional / out-of-range numbers into 32 bits deterministically.
  return (((Math.trunc(seed) % MAX_U32) + MAX_U32) % MAX_U32) >>> 0;
}

/* ------------------------------------------------------------------ */
/* Core                                                                */
/* ------------------------------------------------------------------ */

/**
 * Mulberry32 step. Pure: takes state, returns the next state and a float.
 */
export function mulberry32Step(state: number): { state: number; value: number } {
  let t = (state + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1) >>> 0;
  t = (t + Math.imul(t ^ (t >>> 7), t | 61)) >>> 0;

  const value = ((t ^ (t >>> 14)) >>> 0) / MAX_U32;

  return { state: t >>> 0, value };
}

/**
 * Create a deterministic RNG from any seed.
 *
 * The same seed always yields the same sequence; different seeds diverge
 * immediately. State lives in a closure, so nothing global is touched.
 */
export function createRng(seed: RngSeed): Rng {
  let state = normalizeSeed(seed);

  const next = (): number => {
    const step = mulberry32Step(state);
    state = step.state;
    return step.value;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new Error(`Rng.int received non-finite bounds: ${min}, ${max}`);
    }

    const low = Math.ceil(Math.min(min, max));
    const high = Math.floor(Math.max(min, max));

    // Inclusive upper bound.
    return low + Math.floor(next() * (high - low + 1));
  };

  const float = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new Error(`Rng.float received non-finite bounds: ${min}, ${max}`);
    }
    return min + next() * (max - min);
  };

  const chance = (probability: number): boolean => {
    const p = Math.min(1, Math.max(0, Number.isFinite(probability) ? probability : 0));
    return next() < p;
  };

  const pick = <T>(items: readonly T[]): T => {
    if (items.length === 0) throw new Error('Rng.pick received an empty array');
    const index = Math.min(items.length - 1, Math.max(0, Math.floor(next() * items.length)));
    const item = items[index];
    if (item === undefined) throw new Error('Rng.pick returned undefined');
    return item;
  };

  const shuffle = <T>(items: readonly T[]): T[] => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = Math.floor(next() * (i + 1));
      const a = out[i];
      const b = out[j];
      if (a === undefined || b === undefined) continue;
      out[i] = b;
      out[j] = a;
    }
    return out;
  };

  const sample = <T>(items: readonly T[], count: number): T[] => {
    if (count <= 0) return [];
    return shuffle(items).slice(0, Math.min(count, items.length));
  };

  const weighted = <T>(items: readonly T[], weights: readonly number[]): T => {
    if (items.length === 0) throw new Error('Rng.weighted received no items');
    if (weights.length !== items.length) {
      throw new Error('Rng.weighted: weights length must match items length');
    }

    let total = 0;
    for (const w of weights) total += Number.isFinite(w) && w > 0 ? w : 0;
    if (total <= 0) return pick(items);

    let roll = next() * total;
    for (let i = 0; i < items.length; i += 1) {
      const w = weights[i];
      roll -= Number.isFinite(w) && w > 0 ? w : 0;
      if (roll < 0) {
        const item = items[i];
        if (item === undefined) throw new Error('Rng.weighted returned undefined');
        return item;
      }
    }

    // Floating-point safety net.
    const last = items[items.length - 1];
    if (last === undefined) throw new Error('Rng.weighted returned undefined');
    return last;
  };

  return {
    next,
    int,
    float,
    chance,
    pick,
    shuffle,
    sample,
    weighted,
    get state(): number {
      return state;
    },
  };
}

/**
 * Derive a child RNG from a parent by consuming one draw.
 * Gives each round its own independent stream while keeping the whole session
 * reproducible from a single root seed.
 */
export function deriveRng(rng: Rng): Rng {
  rng.next();
  return createRng(rng.state);
}

/**
 * Build a stable numeric seed from arbitrary parts (e.g. a date key plus a
 * game id). Same parts always produce the same seed.
 */
export function seedFromString(...parts: readonly (string | number)[]): number {
  return hashSeedString(parts.map((p) => String(p)).join('|')) >>> 0;
}