/**
 * Matiks Solo — Adaptive difficulty engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * STRICT ISOLATION GUARANTEE
 * --------------------------
 * Every entry point takes an immutable snapshot and returns a NEW snapshot.
 * The only category (and technique) touched is the one named in the input;
 * all other entries are carried over by reference. Updating `mathematics`
 * can therefore never mutate a `logic` level or rating.
 */

import {
  CATEGORY_IDS,
  type CategoryId,
  type SubType,
  type TechniqueId,
} from './types';
import {
  getCategory,
  getCategoryForSubType,
  getTargetLatencyMs,
  getTechniqueIdForSubType,
} from './registry';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Size of the rolling evaluation window. */
export const WINDOW_SIZE = 10;

/**
 * Minimum number of samples required before a level change may happen.
 *
 * A partially filled window is not evidence: one correct answer out of one
 * is 100% accuracy, which would promote on the very first try. Requiring the
 * full {@link WINDOW_SIZE} keeps promotions statistically meaningful.
 */
export const MIN_SAMPLES = WINDOW_SIZE;

/** Promote when accuracy >= this AND mean latency <= target. */
export const PROMOTE_ACCURACY = 0.85;

/** Demote when accuracy < this. */
export const DEMOTE_ACCURACY = 0.6;

/** Difficulty bounds. */
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 10;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type SkillAction = 'promote' | 'demote' | 'hold';

export interface SkillState {
  readonly level: number;
  /** Most recent attempts first. Capped at {@link WINDOW_SIZE}. */
  readonly recent: readonly boolean[];
  /** Mean latency in ms over {@link WINDOW_SIZE}; 0 when empty. */
  readonly avgLatencyMs: number;
  /** Rolling accuracy in [0, 1]; 0 when empty. */
  readonly accuracy: number;
  readonly attempts: number;
}

/** Per-category adaptive state. */
export interface CategorySkillState {
  readonly level: number;
  readonly window: readonly boolean[];
  readonly latencies: readonly number[];
  readonly attempts: number;
}

/** Per-technique adaptive state (finer-grained than category). */
export type TechniqueSkillState = Readonly<Record<TechniqueId, CategorySkillState>>;

/**
 * The full adaptive profile. `categories` and `techniques` are completely
 * independent stores — a technique update never rewrites a category level.
 */
export interface AdaptiveProfile {
  readonly categories: Readonly<Record<CategoryId, CategorySkillState>>;
  readonly techniques: TechniqueSkillState;
}

export interface EvaluationResult {
  readonly action: SkillAction;
  readonly previousLevel: number;
  readonly newLevel: number;
  readonly accuracy: number;
  readonly avgLatencyMs: number;
  readonly targetLatencyMs: number;
  readonly sampleSize: number;
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

function createCategorySkillState(level = MIN_LEVEL): CategorySkillState {
  return { level, window: [], latencies: [], attempts: 0 };
}

/** A fresh profile: every category and technique starts at level 1. */
export function createInitialAdaptiveProfile(): AdaptiveProfile {
  const categories = {} as Record<CategoryId, CategorySkillState>;
  for (const id of CATEGORY_IDS) {
    categories[id] = createCategorySkillState();
  }
  return { categories, techniques: {} as TechniqueSkillState };
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

/**
 * Push a result into a fixed-size rolling window (newest first).
 *
 * The parameter is called `history` rather than `window` on purpose: this
 * module must never shadow (or be mistaken for) the DOM global.
 */
export function pushWindow(
  history: readonly boolean[],
  correct: boolean,
): readonly boolean[] {
  return [correct, ...history].slice(0, WINDOW_SIZE);
}

/** Push a latency into a fixed-size rolling window (newest first). */
export function pushLatencies(
  latencies: readonly number[],
  latencyMs: number,
): readonly number[] {
  return [Math.max(0, latencyMs), ...latencies].slice(0, WINDOW_SIZE);
}

/** Mean of a numeric window; 0 when empty. */
export function meanOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  let sum = 0;
  for (const v of values) sum += v;
  return sum / values.length;
}

/** Accuracy of a boolean window; 0 when empty. */
export function accuracyOfWindow(history: readonly boolean[]): number {
  if (history.length === 0) return 0;
  let hits = 0;
  for (const v of history) if (v) hits += 1;
  return hits / history.length;
}

/** Clamp a level into [MIN_LEVEL, MAX_LEVEL]. */
export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return MIN_LEVEL;
  return Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.round(level)));
}

/**
 * Decide promote / demote / hold.
 *
 *   promote : accuracy >= 0.85 AND avgLatencyMs <= targetLatencyMs
 *   demote  : accuracy <  0.60
 *   hold    : everything else
 */
export function evaluateSkill(
  history: readonly boolean[],
  avgLatencyMs: number,
  targetLatencyMs: number,
): SkillAction {
  // Not enough evidence yet — never change level on a partial window.
  if (history.length < MIN_SAMPLES) return 'hold';

  const accuracy = accuracyOfWindow(history);

  if (accuracy >= PROMOTE_ACCURACY && avgLatencyMs <= targetLatencyMs) return 'promote';
  if (accuracy < DEMOTE_ACCURACY) return 'demote';
  return 'hold';
}

/**
 * Resolve the target latency for a technique.
 *
 * Without a technique there is no latency benchmark to hold the player to, so
 * this returns `Infinity` — meaning promotion is gated on accuracy alone.
 */
export function resolveTargetLatency(techniqueId: TechniqueId | undefined): number {
  if (!techniqueId) return Number.POSITIVE_INFINITY;
  return getTargetLatencyMs(techniqueId);
}

/* ------------------------------------------------------------------ */
/* Mutation — category scoped                                         */
/* ------------------------------------------------------------------ */

export interface RecordAttemptInput {
  readonly categoryId: CategoryId;
  readonly correct: boolean;
  readonly latencyMs: number;
  /** Optional technique used to resolve the latency target. */
  readonly techniqueId?: TechniqueId;
  /**
   * Explicit latency target, overriding whatever the technique implies.
   * Used for technique-free drills so they are graded against their category
   * default instead of an unbounded target.
   */
  readonly targetLatencyMs?: number;
}

/**
 * Record one attempt against a single category.
 *
 * Returns `{ profile, evaluation }`. The returned profile is a new object in
 * which every category EXCEPT `input.categoryId` is the identical reference
 * from the input profile — this is the isolation guarantee, and
 * `adaptive.test.ts` asserts it with `toBe`.
 */
export function recordCategoryAttempt(
  profile: AdaptiveProfile,
  input: RecordAttemptInput,
): { readonly profile: AdaptiveProfile; readonly evaluation: EvaluationResult } {
  const previous = profile.categories[input.categoryId] ?? createCategorySkillState();
  const targetLatencyMs =
    input.targetLatencyMs ?? resolveTargetLatency(input.techniqueId);

  const history = pushWindow(previous.window, input.correct);
  const latencies = pushLatencies(previous.latencies, input.latencyMs);
  const accuracy = accuracyOfWindow(history);
  const avgLatencyMs = meanOf(latencies);

  const action = evaluateSkill(history, avgLatencyMs, targetLatencyMs);
  const previousLevel = previous.level;

  let newLevel = previousLevel;
  if (action === 'promote') newLevel = clampLevel(previousLevel + 1);
  if (action === 'demote') newLevel = clampLevel(previousLevel - 1);

  const nextCategory: CategorySkillState = {
    level: newLevel,
    window: history,
    latencies,
    attempts: previous.attempts + 1,
  };

  const evaluation: EvaluationResult = {
    action,
    previousLevel,
    newLevel,
    accuracy,
    avgLatencyMs,
    targetLatencyMs,
    sampleSize: history.length,
  };

  return {
    profile: {
      categories: { ...profile.categories, [input.categoryId]: nextCategory },
      techniques: profile.techniques,
    },
    evaluation,
  };
}

/**
 * Record the same attempt against a category AND a technique.
 * Both stores are updated independently; neither rewrite touches the other.
 */
export function recordAttempt(
  profile: AdaptiveProfile,
  input: RecordAttemptInput & { readonly techniqueId: TechniqueId },
): { readonly profile: AdaptiveProfile; readonly evaluation: EvaluationResult } {
  const byCategory = recordCategoryAttempt(profile, input);

  const previousTech =
    profile.techniques[input.techniqueId] ?? createCategorySkillState();
  const targetLatencyMs = getTargetLatencyMs(input.techniqueId);

  const history = pushWindow(previousTech.window, input.correct);
  const latencies = pushLatencies(previousTech.latencies, input.latencyMs);
  const accuracy = accuracyOfWindow(history);
  const avgLatencyMs = meanOf(latencies);

  const action = evaluateSkill(history, avgLatencyMs, targetLatencyMs);
  const previousLevel = previousTech.level;

  let newLevel = previousLevel;
  if (action === 'promote') newLevel = clampLevel(previousLevel + 1);
  if (action === 'demote') newLevel = clampLevel(previousLevel - 1);

  return {
    profile: {
      categories: byCategory.profile.categories,
      techniques: {
        ...profile.techniques,
        [input.techniqueId]: {
          level: newLevel,
          window: history,
          latencies,
          attempts: previousTech.attempts + 1,
        },
      },
    },
    evaluation: {
      action,
      previousLevel,
      newLevel,
      accuracy,
      avgLatencyMs,
      targetLatencyMs,
      sampleSize: history.length,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Sub-type routed recording (the spillover choke point)               */
/* ------------------------------------------------------------------ */

export interface RecordSubTypeAttemptInput {
  readonly subType: SubType;
  readonly correct: boolean;
  readonly latencyMs: number;
}

export interface RecordSubTypeResult {
  readonly profile: AdaptiveProfile;
  readonly evaluation: EvaluationResult;
  /**
   * Whether a technique SkillState was written.
   * `false` means the sub-type is a pure drill (e.g. G01 arithmetic) and only
   * the owning category advanced.
   */
  readonly wroteTechnique: boolean;
  readonly techniqueId: TechniqueId | null;
  readonly categoryId: CategoryId;
}

/**
 * Record an attempt attributed by **sub-type**, resolving both the category and
 * the technique from the registry.
 *
 * This is the only sanctioned way to record a generated item, and it is what
 * makes cross-game technique spillover impossible: when a sub-type declares no
 * technique (`techniqueId === null`, e.g. G01 arithmetic) the technique store
 * is returned untouched by reference, so no other game's SkillState can move.
 *
 * Drill sub-types are still judged against their category's default latency
 * target rather than an unbounded one, so promotion stays meaningful.
 */
export function recordSubTypeAttempt(
  profile: AdaptiveProfile,
  input: RecordSubTypeAttemptInput,
): RecordSubTypeResult {
  const categoryId = getCategoryForSubType(input.subType);
  const techniqueId = getTechniqueIdForSubType(input.subType);

  // No technique: category-only update. `techniques` is passed through by
  // reference, which is the isolation guarantee.
  if (techniqueId === null) {
    const targetLatencyMs = getCategory(categoryId).defaultTargetLatencyMs;
    const result = recordCategoryAttempt(profile, {
      categoryId,
      correct: input.correct,
      latencyMs: input.latencyMs,
      targetLatencyMs,
    });

    return {
      profile: result.profile,
      evaluation: result.evaluation,
      wroteTechnique: false,
      techniqueId: null,
      categoryId,
    };
  }

  const result = recordAttempt(profile, {
    categoryId,
    techniqueId,
    correct: input.correct,
    latencyMs: input.latencyMs,
  });

  return {
    profile: result.profile,
    evaluation: result.evaluation,
    wroteTechnique: true,
    techniqueId,
    categoryId,
  };
}

/**
 * Record a batch of sub-type attempts in order. Returns the final profile plus
 * one evaluation row per attempt, for post-round review.
 */
export function recordSubTypeAttempts(
  profile: AdaptiveProfile,
  attempts: readonly RecordSubTypeAttemptInput[],
): { readonly profile: AdaptiveProfile; readonly results: readonly RecordSubTypeResult[] } {
  let next = profile;
  const results: RecordSubTypeResult[] = [];

  for (const attempt of attempts) {
    const result = recordSubTypeAttempt(next, attempt);
    next = result.profile;
    results.push(result);
  }

  return { profile: next, results };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** Current level for a category (1 when untrained). */
export function getCategoryLevel(profile: AdaptiveProfile, categoryId: CategoryId): number {
  return profile.categories[categoryId]?.level ?? MIN_LEVEL;
}

/** Current level for a technique (1 when untrained). */
export function getTechniqueLevel(
  profile: AdaptiveProfile,
  techniqueId: TechniqueId,
): number {
  return profile.techniques[techniqueId]?.level ?? MIN_LEVEL;
}

/** Rolling stats for a category, safe to render directly. */
export function getCategorySkillState(
  profile: AdaptiveProfile,
  categoryId: CategoryId,
): SkillState {
  const state = profile.categories[categoryId];
  if (!state) {
    return { level: MIN_LEVEL, recent: [], avgLatencyMs: 0, accuracy: 0, attempts: 0 };
  }
  return {
    level: state.level,
    recent: state.window,
    avgLatencyMs: meanOf(state.latencies),
    accuracy: accuracyOfWindow(state.window),
    attempts: state.attempts,
  };
}