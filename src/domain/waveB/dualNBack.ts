/**
 * Matiks Solo — G05 `dual_n_back` engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * MECHANIC
 * --------
 * A 3x3 grid position and a digit 1..9 are presented one after another every
 * trial. After `n` trials the player must press when the CURRENT position or
 * digit matches the one presented `n` steps earlier — two independent streams,
 * judged separately, with a "dual match" when both line up at once.
 *
 * WHY THE MATCH RATE IS CONTROLLED EXACTLY
 * ----------------------------------------
 * A naive generator draws each step at random, which leaves the number of true
 * matches to the binomial. On a 12-trial block at n=3 that is 9 eligible steps
 * and a 30% target — but the realized rate could just as easily be 0% (a dead
 * session with nothing to press on) or 55% (a session that rewards spamming).
 *
 * So the target match COUNT is computed first, placed at seeded-random eligible
 * indices, and every remaining eligible step is then constructed to be
 * provably NOT a match. The realized rate is therefore deterministic and always
 * inside the published band, while the *positions* of the matches stay random.
 */

import { createRng, seedFromString } from '../prng';
import type { Rng, RngSeed } from '../prng';
import { clampLevel, levelT } from '../generators';
import {
  chooseExactIndices,
  clampInt,
  clampUnit,
  exactCountForRate,
  meanOf,
  pickExcluding,
  safeDivide,
} from './common';
import type { CategoryId, DifficultyLevel, GameId, SubType, TechniqueId } from '../types';

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export const DUAL_N_BACK_GAME_ID: GameId = 'dual_n_back';
export const DUAL_N_BACK_SUB_TYPE: SubType = 'dual_n_back';
export const DUAL_N_BACK_CATEGORY_ID: CategoryId = 'memory';
export const DUAL_N_BACK_TECHNIQUE_ID: TechniqueId = 'dual_n_back';

/* ------------------------------------------------------------------ */
/* Stimulus space                                                      */
/* ------------------------------------------------------------------ */

/** The position stream lives on a 3x3 grid: indices 0..8, row-major. */
export const N_BACK_GRID_CELLS = 9;
export const N_BACK_MAX_POSITION = N_BACK_GRID_CELLS - 1;

/** The number stream is the digits 1..9. `0` is excluded: it is visually rare. */
export const N_BACK_MIN_DIGIT = 1;
export const N_BACK_MAX_DIGIT = 9;

/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

export const MIN_N_BACK = 1;
export const MAX_N_BACK = 3;

export const MIN_TRIAL_COUNT = 12;
export const MAX_TRIAL_COUNT = 20;

/**
 * Target share of eligible steps carrying a match, per stream.
 *
 * The band is verified by `dualNBack.test.ts` across every level and every
 * eligible-step count the generator can produce.
 */
export const TARGET_MATCH_RATE = 0.3;
export const MATCH_RATE_FLOOR = 0.25;
export const MATCH_RATE_CEIL = 0.35;

/**
 * N-back depth for a level.
 *
 *   L1–L3  -> n = 1
 *   L4–L7  -> n = 2
 *   L8–L10 -> n = 3
 */
export function nBackForLevel(level: DifficultyLevel): number {
  const l = clampLevel(level);
  if (l <= 3) return MIN_N_BACK;
  if (l <= 7) return 2;
  return MAX_N_BACK;
}

/** Trial count for a level: 12 at L1 growing smoothly to 20 at L10. */
export function trialCountForLevel(level: DifficultyLevel): number {
  const t = levelT(clampLevel(level));
  return clampInt(
    MIN_TRIAL_COUNT + t * (MAX_TRIAL_COUNT - MIN_TRIAL_COUNT),
    MIN_TRIAL_COUNT,
    MAX_TRIAL_COUNT,
  );
}

/** Steps that can actually be judged: everything from index `n` onwards. */
export function eligibleStepCount(trialCount: number, n: number): number {
  return Math.max(0, trialCount - n);
}

/** Match count for a given eligible-step count, clamped to [1, poolSize]. */
export function targetMatchCount(eligibleSteps: number): number {
  return exactCountForRate(eligibleSteps, TARGET_MATCH_RATE);
}

/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */

/** One presented stimulus. */
export interface NBackStep {
  /** 0-based position in the block. */
  readonly index: number;
  /** 0..8 on the 3x3 grid. */
  readonly position: number;
  /** 1..9. */
  readonly digit: number;
}

export interface DualNBackPlan {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  /** 1, 2 or 3. */
  readonly n: number;
  readonly seed: RngSeed;
  /** Exactly `trialCount` steps, in presentation order. */
  readonly steps: readonly NBackStep[];
  readonly trialCount: number;
  /** Indices `>= n` that carry a position match. */
  readonly positionMatchIndices: readonly number[];
  /** Indices `>= n` that carry a number match. */
  readonly numberMatchIndices: readonly number[];
  /** Indices carrying BOTH a position and a number match. */
  readonly dualMatchIndices: readonly number[];
  readonly eligibleSteps: number;
  /** Realized `positionMatchIndices.length / eligibleSteps`. */
  readonly positionMatchRate: number;
  readonly numberMatchRate: number;
}

export interface CreateDualNBackPlanInput {
  readonly seed: RngSeed;
  readonly level: DifficultyLevel;
  /** Override the level-derived block length (still clamped to 12..20). */
  readonly trialCount?: number;
  /** Injected RNG; derived from `seed` when omitted. */
  readonly rng?: Rng;
}

/* ------------------------------------------------------------------ */
/* Generation                                                          */
/* ------------------------------------------------------------------ */

function pickDifferentPosition(rng: Rng, excluded: number): number {
  return pickExcluding(rng, excluded, N_BACK_GRID_CELLS);
}

function pickDifferentDigit(rng: Rng, excluded: number): number {
  const digitCount = N_BACK_MAX_DIGIT - N_BACK_MIN_DIGIT + 1;
  const offset = pickExcluding(rng, excluded - N_BACK_MIN_DIGIT, digitCount);
  return offset + N_BACK_MIN_DIGIT;
}

/**
 * Guarantee at least one DUAL match without changing the number-match count.
 *
 * Position and number matches are sampled independently, so the intersection is
 * only ~9% of eligible steps by chance and can easily be empty on a short
 * block. Since "both streams at once" is the skill the game actually trains, one
 * is forced in by swapping it for the last non-dual number match.
 */
function forceOneDualMatch(
  numberMatchIndices: readonly number[],
  dualCandidate: number | undefined,
): number[] {
  if (dualCandidate === undefined || numberMatchIndices.length === 0) {
    return [...numberMatchIndices];
  }

  const kept = new Set<number>(numberMatchIndices);

  // Already a dual match: there is nothing to force, and the set size MUST NOT
  // change. Deleting a different element here and re-adding one that is already
  // present would silently shrink the set and drag the realized number-match
  // rate below the published floor.
  if (kept.has(dualCandidate)) return [...kept].sort((a, b) => a - b);

  // Otherwise swap the last non-dual number match for the dual candidate, which
  // preserves the set size — and therefore the realized rate — exactly.
  for (let i = numberMatchIndices.length - 1; i >= 0; i -= 1) {
    const candidate = numberMatchIndices[i];
    if (candidate === undefined || candidate === dualCandidate) continue;
    kept.delete(candidate);
    break;
  }

  kept.add(dualCandidate);
  return [...kept].sort((a, b) => a - b);
}

/**
 * Build a deterministic Dual N-Back block.
 *
 * Deterministic in `(seed, level, trialCount)`: the same inputs always produce
 * the identical step sequence, match placement and therefore identical score.
 */
export function createDualNBackPlan(input: CreateDualNBackPlanInput): DualNBackPlan {
  const level = clampLevel(input.level);
  const n = nBackForLevel(level);
  const rng = input.rng ?? createRng(seedFromString('dual-n-back', String(input.seed), level, n));

  const requested = input.trialCount ?? trialCountForLevel(level);
  const trialCount = clampInt(requested, MIN_TRIAL_COUNT, MAX_TRIAL_COUNT);

  /* --- decide WHICH eligible steps are matches --------------------- */
  const eligible: number[] = [];
  for (let i = n; i < trialCount; i += 1) eligible.push(i);

  const positionTarget = targetMatchCount(eligible.length);
  const numberTarget = targetMatchCount(eligible.length);

  const positionMatchIndices = chooseExactIndices(rng, eligible.length, positionTarget).map(
    (offset) => eligible[offset],
  );

  const sampledNumber = chooseExactIndices(rng, eligible.length, numberTarget).map(
    (offset) => eligible[offset],
  );

  const numberMatchIndices = forceOneDualMatch(sampledNumber, positionMatchIndices[0]);

  const positionSet = new Set<number>(positionMatchIndices);
  const numberSet = new Set<number>(numberMatchIndices);

  /* --- build the stimulus stream ----------------------------------- */
  const steps: NBackStep[] = [];

  for (let i = 0; i < trialCount; i += 1) {
    // Only steps at index >= n have an anchor to match against.
    const anchor = i >= n ? steps[i - n] : undefined;

    let position: number;
    let digit: number;

    if (!anchor) {
      // Warm-up: nothing to match yet, so draw both streams freely.
      position = rng.int(0, N_BACK_MAX_POSITION);
      digit = rng.int(N_BACK_MIN_DIGIT, N_BACK_MAX_DIGIT);
    } else {
      position = positionSet.has(i)
        ? anchor.position
        : pickDifferentPosition(rng, anchor.position);
      digit = numberSet.has(i) ? anchor.digit : pickDifferentDigit(rng, anchor.digit);
    }

    steps.push({ index: i, position, digit });
  }

  const dualMatchIndices = positionMatchIndices.filter((index) => numberSet.has(index));
  const eligibleSteps = eligible.length;

  return {
    gameId: DUAL_N_BACK_GAME_ID,
    subType: DUAL_N_BACK_SUB_TYPE,
    categoryId: DUAL_N_BACK_CATEGORY_ID,
    techniqueId: DUAL_N_BACK_TECHNIQUE_ID,
    level,
    n,
    seed: input.seed,
    steps,
    trialCount,
    positionMatchIndices,
    numberMatchIndices,
    dualMatchIndices,
    eligibleSteps,
    positionMatchRate: safeDivide(positionMatchIndices.length, eligibleSteps),
    numberMatchRate: safeDivide(numberMatchIndices.length, eligibleSteps),
  };
}

/* ------------------------------------------------------------------ */
/* Verification helpers                                                */
/* ------------------------------------------------------------------ */

/**
 * True when step `index` repeats the position from `n` steps earlier.
 *
 * Recomputed from `steps` rather than read off `positionMatchIndices`, so it is
 * an INDEPENDENT check: the tests assert the two agree, which is what catches a
 * generator that mislabels its own targets.
 */
export function isPositionMatch(plan: DualNBackPlan, index: number): boolean {
  if (index < plan.n || index >= plan.steps.length) return false;
  const current = plan.steps[index];
  const anchor = plan.steps[index - plan.n];
  if (!current || !anchor) return false;
  return current.position === anchor.position;
}

/** True when step `index` repeats the DIGIT from `n` steps earlier. */
export function isNumberMatch(plan: DualNBackPlan, index: number): boolean {
  if (index < plan.n || index >= plan.steps.length) return false;
  const current = plan.steps[index];
  const anchor = plan.steps[index - plan.n];
  if (!current || !anchor) return false;
  return current.digit === anchor.digit;
}

/** True when step `index` matches on BOTH streams at once. */
export function isDualMatch(plan: DualNBackPlan, index: number): boolean {
  return isPositionMatch(plan, index) && isNumberMatch(plan, index);
}

/* ------------------------------------------------------------------ */
/* Player response                                                     */
/* ------------------------------------------------------------------ */

/**
 * What the player did on one step.
 *
 * `posPressed` / `numPressed` are the two independent buttons; `latencyMs` is
 * the time from that step appearing to the first press, or `null` when the
 * player pressed nothing at all.
 */
export interface NBackResponse {
  readonly posPressed: boolean;
  readonly numPressed: boolean;
  readonly latencyMs: number | null;
}

/** A response with both buttons idle — the "no opinion" default. */
export const NO_RESPONSE: NBackResponse = {
  posPressed: false,
  numPressed: false,
  latencyMs: null,
};

/** The four classical signal-detection outcomes for one stream on one step. */
export type NBackOutcome = 'hit' | 'miss' | 'false_alarm' | 'correct_rejection';

/** Per-stream confusion counts. */
export interface NBackStreamStats {
  readonly hits: number;
  readonly misses: number;
  readonly falseAlarms: number;
  readonly correctRejections: number;
  readonly evaluated: number;
  /** `(hits + correctRejections) / evaluated` — raw balanced accuracy. */
  readonly accuracy: number;
  /** `hits / (hits + falseAlarms)` — 0 when nothing was pressed. */
  readonly precision: number;
  /** `hits / (hits + misses)` — 0 when there were no targets. */
  readonly recall: number;
  /** Harmonic mean of precision and recall; 0 when either is 0. */
  readonly f1: number;
}

/** One row of the per-trial review breakdown. */
export interface NBackTrialReview {
  readonly index: number;
  readonly step: NBackStep;
  readonly posExpected: boolean;
  readonly numExpected: boolean;
  /** True when BOTH streams matched on this step. */
  readonly dual: boolean;
  readonly posOutcome: NBackOutcome;
  readonly numOutcome: NBackOutcome;
  readonly posPressed: boolean;
  readonly numPressed: boolean;
  readonly latencyMs: number | null;
}

/* ------------------------------------------------------------------ */
/* Spam resistance                                                     */
/* ------------------------------------------------------------------ */

/**
 * How hard blind spam-pressing is punished.
 *
 * Raw `(TP + TN) / total` already collapses for a spammer (it equals the true
 * match rate, ~0.30), and F1 collapses further (~0.46). This weight sharpens
 * the gap so a player who presses everything cannot land anywhere near a
 * passing score, while a perfect player is completely unaffected.
 */
export const SPAM_PENALTY_WEIGHT = 0.5;

/**
 * Penalty in [0, 1] for pressing more often than the targets actually appear.
 *
 *   0  -> the player pressed exactly as often as targets appeared
 *   1  -> the player pressed on literally every eligible step
 */
export function spamPenaltyFor(pressRate: number, trueMatchRate: number): number {
  const span = 1 - clampUnit(trueMatchRate);
  if (span <= 0) return 0;
  return clampUnit((clampUnit(pressRate) - clampUnit(trueMatchRate)) / span);
}

/** Multiplier applied to the raw balanced score; 1 when there is no spam. */
export function spamFactorFor(penalty: number): number {
  return 1 - SPAM_PENALTY_WEIGHT * clampUnit(penalty);
}

/* ------------------------------------------------------------------ */
/* Evaluation primitives                                               */
/* ------------------------------------------------------------------ */

function outcomeFor(pressed: boolean, expected: boolean): NBackOutcome {
  if (pressed && expected) return 'hit';
  if (!pressed && expected) return 'miss';
  if (pressed) return 'false_alarm';
  return 'correct_rejection';
}

function streamStatsFrom(
  outcomes: readonly NBackOutcome[],
): NBackStreamStats {
  let hits = 0;
  let misses = 0;
  let falseAlarms = 0;
  let correctRejections = 0;

  for (const outcome of outcomes) {
    if (outcome === 'hit') hits += 1;
    else if (outcome === 'miss') misses += 1;
    else if (outcome === 'false_alarm') falseAlarms += 1;
    else correctRejections += 1;
  }

  const evaluated = outcomes.length;
  const precision = safeDivide(hits, hits + falseAlarms);
  const recall = safeDivide(hits, hits + misses);
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    hits,
    misses,
    falseAlarms,
    correctRejections,
    evaluated,
    accuracy: safeDivide(hits + correctRejections, evaluated),
    precision,
    recall,
    f1,
  };
}

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export interface DualNBackEvaluation {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  readonly n: number;
  /** Steps that could actually be judged (`trialCount - n`). */
  readonly evaluatedSteps: number;
  readonly position: NBackStreamStats;
  readonly number: NBackStreamStats;
  /** Steps where BOTH streams matched and BOTH were pressed. */
  readonly dualHits: number;
  /** Presses per stream per eligible step; 1.0 means blind spamming. */
  readonly pressRate: number;
  /** True target rate across both streams. */
  readonly trueMatchRate: number;
  readonly spamPenalty: number;
  readonly spamFactor: number;
  /**
   * The headline number, in [0, 1]: spam-penalised blend of the two streams'
   * F1 scores. A perfect player scores 1; a spammer scores roughly 0.23.
   */
  readonly balancedAccuracy: number;
  /** Mean latency across steps where at least one button was pressed. */
  readonly avgLatencyMs: number;
  readonly trials: readonly NBackTrialReview[];
}

export interface EvaluateDualNBackInput {
  readonly plan: DualNBackPlan;
  /**
   * One response per step, in presentation order. A shorter array is allowed:
   * missing entries are treated as {@link NO_RESPONSE} rather than crashing,
   * because a player who abandons a block should still get a score.
   */
  readonly responses: readonly NBackResponse[];
}

/**
 * Score a completed Dual N-Back block.
 *
 * Both streams are judged SEPARATELY — a player who is good at positions but
 * blind to digits gets a position score that reflects it, which is the entire
 * point of a *dual* task. The headline `balancedAccuracy` then blends the two.
 */
export function evaluateDualNBack(input: EvaluateDualNBackInput): DualNBackEvaluation {
  const { plan, responses } = input;

  const posOutcomes: NBackOutcome[] = [];
  const numOutcomes: NBackOutcome[] = [];
  const trials: NBackTrialReview[] = [];

  const latencies: number[] = [];
  let presses = 0;
  let dualHits = 0;

  for (let i = plan.n; i < plan.steps.length; i += 1) {
    const step = plan.steps[i];
    if (!step) continue;

    const response = responses[i] ?? NO_RESPONSE;

    const posExpected = isPositionMatch(plan, i);
    const numExpected = isNumberMatch(plan, i);

    const posOutcome = outcomeFor(response.posPressed, posExpected);
    const numOutcome = outcomeFor(response.numPressed, numExpected);

    posOutcomes.push(posOutcome);
    numOutcomes.push(numOutcome);

    if (response.posPressed) presses += 1;
    if (response.numPressed) presses += 1;
    if (posOutcome === 'hit' && numOutcome === 'hit') dualHits += 1;

    if (response.latencyMs !== null && (response.posPressed || response.numPressed)) {
      latencies.push(Math.max(0, response.latencyMs));
    }

    trials.push({
      index: i,
      step,
      posExpected,
      numExpected,
      dual: posExpected && numExpected,
      posOutcome,
      numOutcome,
      posPressed: response.posPressed,
      numPressed: response.numPressed,
      latencyMs: response.latencyMs,
    });
  }

  const position = streamStatsFrom(posOutcomes);
  const number = streamStatsFrom(numOutcomes);

  const evaluatedSteps = posOutcomes.length;
  const pressRate = safeDivide(presses, evaluatedSteps * 2);

  let targets = 0;
  for (let i = plan.n; i < plan.steps.length; i += 1) {
    if (isPositionMatch(plan, i)) targets += 1;
    if (isNumberMatch(plan, i)) targets += 1;
  }
  const trueMatchRate = safeDivide(targets, evaluatedSteps * 2);

  const spamPenalty = spamPenaltyFor(pressRate, trueMatchRate);
  const spamFactor = spamFactorFor(spamPenalty);

  const rawBalanced = (position.f1 + number.f1) / 2;
  const balancedAccuracy = clampUnit(rawBalanced * spamFactor);

  return {
    gameId: plan.gameId,
    subType: plan.subType,
    categoryId: plan.categoryId,
    techniqueId: plan.techniqueId,
    level: plan.level,
    n: plan.n,
    evaluatedSteps,
    position,
    number,
    dualHits,
    pressRate,
    trueMatchRate,
    spamPenalty,
    spamFactor,
    balancedAccuracy,
    avgLatencyMs: meanOf(latencies),
    trials,
  };
}

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

/**
 * One `AttemptLog`-shaped row per judged step.
 *
 * A step counts as `correct` only when BOTH streams were handled correctly —
 * a hit or a correct rejection on position AND on number. That is strict on
 * purpose: it is the honest definition of a clean dual n-back trial, and it
 * keeps the `memory` category sample count equal to the number of stimuli
 * presented rather than double-counting each step as two attempts.
 */
/** A per-step scoring result, before the session-level sub-type/level are attached. */
export interface NBackTrialOutcomeRecord {
  readonly correct: boolean;
  readonly latencyMs: number;
}

export function dualNBackTrialRecords(
  evaluation: DualNBackEvaluation,
): readonly NBackTrialOutcomeRecord[] {
  return evaluation.trials.map((trial) => {
    const posOk =
      trial.posOutcome === 'hit' || trial.posOutcome === 'correct_rejection';
    const numOk =
      trial.numOutcome === 'hit' || trial.numOutcome === 'correct_rejection';

    return {
      correct: posOk && numOk,
      // Clamped here, not just in the evaluator: a durable `AttemptLog` must
      // never carry a negative duration.
      latencyMs: Math.max(0, trial.latencyMs ?? 0),
    };
  });
}