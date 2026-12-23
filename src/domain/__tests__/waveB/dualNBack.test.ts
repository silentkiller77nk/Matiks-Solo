/**
 * G05 `dual_n_back` engine tests.
 *
 * Every assertion here is deterministic: plans come from an explicit seed and
 * responses are constructed, never random. That is what lets the match-rate
 * band and the spam-resistance numbers be pinned exactly rather than sampled.
 */

import { describe, expect, it } from 'vitest';

import {
  DUAL_N_BACK_CATEGORY_ID,
  DUAL_N_BACK_GAME_ID,
  DUAL_N_BACK_SUB_TYPE,
  DUAL_N_BACK_TECHNIQUE_ID,
  MAX_N_BACK,
  MAX_TRIAL_COUNT,
  MATCH_RATE_CEIL,
  MATCH_RATE_FLOOR,
  MIN_N_BACK,
  MIN_TRIAL_COUNT,
  N_BACK_GRID_CELLS,
  N_BACK_MAX_DIGIT,
  N_BACK_MAX_POSITION,
  N_BACK_MIN_DIGIT,
  NO_RESPONSE,
  SPAM_PENALTY_WEIGHT,
  TARGET_MATCH_RATE,
  createDualNBackPlan,
  dualNBackTrialRecords,
  eligibleStepCount,
  evaluateDualNBack,
  isDualMatch,
  isNumberMatch,
  isPositionMatch,
  nBackForLevel,
  spamFactorFor,
  spamPenaltyFor,
  targetMatchCount,
  trialCountForLevel,
} from '../../waveB/dualNBack';
import type { DualNBackPlan, NBackResponse } from '../../waveB/dualNBack';
import {
  getCategoryForSubType,
  getGame,
  getSubType,
  getTechniqueIdForSubType,
} from '../../registry';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const SEEDS = ['s1', 's2', 's3', 's4', 's5', 's6', 11, 22, 33, 44, 55, 66] as const;

/** Press exactly on the targets — the theoretically perfect player. */
function perfectResponses(plan: DualNBackPlan): NBackResponse[] {
  return plan.steps.map((_, index) => {
    const pos = isPositionMatch(plan, index);
    const num = isNumberMatch(plan, index);
    return { posPressed: pos, numPressed: num, latencyMs: pos || num ? 420 : null };
  });
}

/** Press both buttons on literally every step — blind spam. */
function spamResponses(plan: DualNBackPlan): NBackResponse[] {
  return plan.steps.map(() => ({ posPressed: true, numPressed: true, latencyMs: 200 }));
}

/** Never press anything. */
function idleResponses(plan: DualNBackPlan): NBackResponse[] {
  return plan.steps.map(() => ({ ...NO_RESPONSE }));
}

/** Press position matches only, ignoring the number stream entirely. */
function positionOnlyResponses(plan: DualNBackPlan): NBackResponse[] {
  return plan.steps.map((_, index) => ({
    posPressed: isPositionMatch(plan, index),
    numPressed: false,
    latencyMs: isPositionMatch(plan, index) ? 300 : null,
  }));
}

function eligibleIndices(plan: DualNBackPlan): number[] {
  const out: number[] = [];
  for (let i = plan.n; i < plan.steps.length; i += 1) out.push(i);
  return out;
}
/* ------------------------------------------------------------------ */
/* Identity — must match the registry exactly                          */
/* ------------------------------------------------------------------ */

describe('G05 dual_n_back identity', () => {
  it('is wired to the real registry game, category, sub-type and technique', () => {
    expect(DUAL_N_BACK_GAME_ID).toBe('dual_n_back');
    expect(DUAL_N_BACK_SUB_TYPE).toBe('dual_n_back');
    expect(DUAL_N_BACK_CATEGORY_ID).toBe('memory');
    expect(DUAL_N_BACK_TECHNIQUE_ID).toBe('dual_n_back');

    expect(getGame('dual_n_back').id).toBe(DUAL_N_BACK_GAME_ID);
    expect(getGame('dual_n_back').primaryCategory).toBe(DUAL_N_BACK_CATEGORY_ID);
    expect(getGame('dual_n_back').code).toBe('G05');
    expect(getSubType('dual_n_back').gameId).toBe(DUAL_N_BACK_GAME_ID);
    expect(getTechniqueIdForSubType('dual_n_back')).toBe(DUAL_N_BACK_TECHNIQUE_ID);
    expect(getCategoryForSubType('dual_n_back')).toBe(DUAL_N_BACK_CATEGORY_ID);
  });

  it('stamps every plan with the registry-resolved identity', () => {
    const plan = createDualNBackPlan({ seed: 'identity', level: 5 });

    expect(plan.gameId).toBe(DUAL_N_BACK_GAME_ID);
    expect(plan.subType).toBe(DUAL_N_BACK_SUB_TYPE);
    expect(plan.categoryId).toBe(DUAL_N_BACK_CATEGORY_ID);
    expect(plan.techniqueId).toBe(DUAL_N_BACK_TECHNIQUE_ID);
  });

  it('dual_n_back is an exclusive technique — no other game moves it', () => {
    expect(getGame('dual_n_back').techniques).toEqual(['dual_n_back']);
  });
});

/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

describe('G05 difficulty scaling', () => {
  it('maps levels to n = 1 / 2 / 3 in the documented bands', () => {
    expect(nBackForLevel(1)).toBe(1);
    expect(nBackForLevel(2)).toBe(1);
    expect(nBackForLevel(3)).toBe(1);
    expect(nBackForLevel(4)).toBe(2);
    expect(nBackForLevel(5)).toBe(2);
    expect(nBackForLevel(6)).toBe(2);
    expect(nBackForLevel(7)).toBe(2);
    expect(nBackForLevel(8)).toBe(3);
    expect(nBackForLevel(9)).toBe(3);
    expect(nBackForLevel(10)).toBe(3);
  });

  it('never leaves the 1..3 band, even for out-of-range levels', () => {
    for (const level of [-5, 0, 1, 3.4, 7.5, 10, 99]) {
      const n = nBackForLevel(level);
      expect(n).toBeGreaterThanOrEqual(MIN_N_BACK);
      expect(n).toBeLessThanOrEqual(MAX_N_BACK);
    }
  });

  it('scales trial count inside 12..20 and grows with level', () => {
    for (const level of LEVELS) {
      const count = trialCountForLevel(level);
      expect(count).toBeGreaterThanOrEqual(MIN_TRIAL_COUNT);
      expect(count).toBeLessThanOrEqual(MAX_TRIAL_COUNT);
    }

    expect(trialCountForLevel(1)).toBe(MIN_TRIAL_COUNT);
    expect(trialCountForLevel(10)).toBe(MAX_TRIAL_COUNT);
    expect(trialCountForLevel(10)).toBeGreaterThan(trialCountForLevel(1));
  });

  it('always leaves at least one judgeable step', () => {
    for (const level of LEVELS) {
      const n = nBackForLevel(level);
      const count = trialCountForLevel(level);
      expect(eligibleStepCount(count, n)).toBe(count - n);
      expect(eligibleStepCount(count, n)).toBeGreaterThan(0);
    }
  });

  it('derives a match count that stays near the 30% target', () => {
    // Only pools the generator can actually produce (>= 9 eligible steps) are
    // bound by the published band; see the "never zero" test below.
    for (let eligible = MIN_TRIAL_COUNT - MAX_N_BACK; eligible <= 40; eligible += 1) {
      const rate = targetMatchCount(eligible) / eligible;
      expect(rate).toBeGreaterThanOrEqual(MATCH_RATE_FLOOR - 0.06);
      expect(rate).toBeLessThanOrEqual(MATCH_RATE_CEIL + 0.06);
    }
  });

  it('never returns zero matches for a non-empty pool', () => {
    // A degenerate 1-2 step pool cannot honour a 30% rate, but it must still
    // offer the player something to press rather than an empty session.
    for (let eligible = 1; eligible <= 4; eligible += 1) {
      expect(targetMatchCount(eligible)).toBeGreaterThanOrEqual(1);
      expect(targetMatchCount(eligible)).toBeLessThanOrEqual(eligible);
    }

    expect(targetMatchCount(0)).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Plan generation                                                     */
/* ------------------------------------------------------------------ */

describe('G05 plan generation', () => {
  it('is deterministic for a given seed, level and trial count', () => {
    const a = createDualNBackPlan({ seed: 'duel', level: 6 });
    const b = createDualNBackPlan({ seed: 'duel', level: 6 });

    expect(a.steps).toEqual(b.steps);
    expect(a.positionMatchIndices).toEqual(b.positionMatchIndices);
    expect(a.numberMatchIndices).toEqual(b.numberMatchIndices);
    expect(a.dualMatchIndices).toEqual(b.dualMatchIndices);
  });

  it('diverges for different seeds', () => {
    const a = createDualNBackPlan({ seed: 'alpha', level: 5 });
    const b = createDualNBackPlan({ seed: 'beta', level: 5 });

    expect(a.steps).not.toEqual(b.steps);
  });

  it('emits exactly trialCount steps with in-range stimuli', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: `bounds-${level}`, level });

      expect(plan.steps).toHaveLength(plan.trialCount);
      expect(plan.trialCount).toBe(trialCountForLevel(level));

      plan.steps.forEach((step, index) => {
        expect(step.index).toBe(index);
        expect(step.position).toBeGreaterThanOrEqual(0);
        expect(step.position).toBeLessThanOrEqual(N_BACK_MAX_POSITION);
        expect(Number.isInteger(step.position)).toBe(true);
        expect(step.digit).toBeGreaterThanOrEqual(N_BACK_MIN_DIGIT);
        expect(step.digit).toBeLessThanOrEqual(N_BACK_MAX_DIGIT);
        expect(Number.isInteger(step.digit)).toBe(true);
      });
    }
  });

  it('honours an explicit trial-count override', () => {
    const plan = createDualNBackPlan({ seed: 'override', level: 4, trialCount: 20 });
    expect(plan.trialCount).toBe(20);
    expect(plan.steps).toHaveLength(20);
  });

  it('clamps a nonsense trial count back into range', () => {
    expect(createDualNBackPlan({ seed: 'x', level: 1, trialCount: 0 }).trialCount).toBe(
      MIN_TRIAL_COUNT,
    );
    expect(createDualNBackPlan({ seed: 'x', level: 1, trialCount: 9999 }).trialCount).toBe(
      MAX_TRIAL_COUNT,
    );
  });
});

/* ------------------------------------------------------------------ */
/* Match-rate control                                                  */
/* ------------------------------------------------------------------ */

describe('G05 match-rate control', () => {
  it('keeps BOTH stream rates inside 25%-35% for every level and seed', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createDualNBackPlan({ seed, level });

        expect(plan.positionMatchRate).toBeGreaterThanOrEqual(MATCH_RATE_FLOOR);
        expect(plan.positionMatchRate).toBeLessThanOrEqual(MATCH_RATE_CEIL);
        expect(plan.numberMatchRate).toBeGreaterThanOrEqual(MATCH_RATE_FLOOR);
        expect(plan.numberMatchRate).toBeLessThanOrEqual(MATCH_RATE_CEIL);
      }
    }
  });

  it('never produces an empty session at any level', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createDualNBackPlan({ seed, level });
        expect(plan.positionMatchIndices.length).toBeGreaterThan(0);
        expect(plan.numberMatchIndices.length).toBeGreaterThan(0);
      }
    }
  });

  it('places the announced number of matches, exactly', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: 'exact', level });
      const eligible = eligibleIndices(plan);

      expect(plan.eligibleSteps).toBe(eligible.length);
      expect(plan.positionMatchIndices).toHaveLength(targetMatchCount(eligible.length));
      expect(plan.numberMatchIndices).toHaveLength(targetMatchCount(eligible.length));
    }
  });

  it('targets a 30% rate', () => {
    expect(TARGET_MATCH_RATE).toBe(0.3);
  });
});
/* ------------------------------------------------------------------ */
/* Verification helpers                                                */
/* ------------------------------------------------------------------ */

describe('G05 match verification', () => {
  it('independent recomputation agrees with the precomputed index lists', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createDualNBackPlan({ seed, level });

        const recomputedPos: number[] = [];
        const recomputedNum: number[] = [];

        for (const index of eligibleIndices(plan)) {
          if (isPositionMatch(plan, index)) recomputedPos.push(index);
          if (isNumberMatch(plan, index)) recomputedNum.push(index);
        }

        expect(recomputedPos).toEqual([...plan.positionMatchIndices]);
        expect(recomputedNum).toEqual([...plan.numberMatchIndices]);
      }
    }
  });

  it('a non-matching step is PROVABLY different from its anchor', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: `nonmatch-${level}`, level });
      const posSet = new Set(plan.positionMatchIndices);
      const numSet = new Set(plan.numberMatchIndices);

      for (const index of eligibleIndices(plan)) {
        const step = plan.steps[index];
        const anchor = plan.steps[index - plan.n];
        if (!step || !anchor) continue;

        if (!posSet.has(index)) expect(step.position).not.toBe(anchor.position);
        else expect(step.position).toBe(anchor.position);

        if (!numSet.has(index)) expect(step.digit).not.toBe(anchor.digit);
        else expect(step.digit).toBe(anchor.digit);
      }
    }
  });

  it('reports no match for warm-up steps and out-of-range indices', () => {
    const plan = createDualNBackPlan({ seed: 'warmup', level: 9 }); // n = 3

    for (let i = 0; i < plan.n; i += 1) {
      expect(isPositionMatch(plan, i)).toBe(false);
      expect(isNumberMatch(plan, i)).toBe(false);
      expect(isDualMatch(plan, i)).toBe(false);
    }

    expect(isPositionMatch(plan, -1)).toBe(false);
    expect(isNumberMatch(plan, plan.steps.length)).toBe(false);
    expect(isDualMatch(plan, 999)).toBe(false);
  });

  it('guarantees at least one dual match so the combined case is exercised', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createDualNBackPlan({ seed, level });
        expect(plan.dualMatchIndices.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('detects dual matches exactly', () => {
    const plan = createDualNBackPlan({ seed: 'dual-detect', level: 8 });

    const recomputedDual = eligibleIndices(plan).filter((index) => isDualMatch(plan, index));
    expect(recomputedDual).toEqual([...plan.dualMatchIndices]);

    for (const index of plan.dualMatchIndices) {
      expect(isPositionMatch(plan, index)).toBe(true);
      expect(isNumberMatch(plan, index)).toBe(true);

      const step = plan.steps[index];
      const anchor = plan.steps[index - plan.n];
      if (!step || !anchor) continue;
      expect(step.position).toBe(anchor.position);
      expect(step.digit).toBe(anchor.digit);
    }
  });

  it('keeps the position and number match sets the same size', () => {
    // `forceOneDualMatch` swaps rather than adds, so the rate stays controlled.
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: 'same-size', level });
      expect(plan.numberMatchIndices).toHaveLength(plan.positionMatchIndices.length);
    }
  });
});
/* ------------------------------------------------------------------ */
/* Stimulus space constants                                            */
/* ------------------------------------------------------------------ */

describe('G05 stimulus space', () => {
  it('is a 3x3 grid of positions and digits 1..9', () => {
    expect(N_BACK_GRID_CELLS).toBe(9);
    expect(N_BACK_MAX_POSITION).toBe(N_BACK_GRID_CELLS - 1);
    expect(N_BACK_MIN_DIGIT).toBe(1);
    expect(N_BACK_MAX_DIGIT).toBe(9);
  });
});

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

describe('G05 evaluation', () => {
  it('judges exactly trialCount - n steps', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: `eval-${level}`, level });
      const evaluation = evaluateDualNBack({ plan, responses: idleResponses(plan) });

      expect(evaluation.evaluatedSteps).toBe(plan.trialCount - plan.n);
      expect(evaluation.trials).toHaveLength(plan.trialCount - plan.n);
      expect(evaluation.position.evaluated).toBe(plan.trialCount - plan.n);
      expect(evaluation.number.evaluated).toBe(plan.trialCount - plan.n);
    }
  });

  it('a perfect player scores a full 1.0', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: `perfect-${level}`, level });
      const evaluation = evaluateDualNBack({ plan, responses: perfectResponses(plan) });

      expect(evaluation.balancedAccuracy).toBeCloseTo(1, 10);
      expect(evaluation.position.f1).toBeCloseTo(1, 10);
      expect(evaluation.number.f1).toBeCloseTo(1, 10);
      expect(evaluation.position.misses).toBe(0);
      expect(evaluation.position.falseAlarms).toBe(0);
      expect(evaluation.number.misses).toBe(0);
      expect(evaluation.number.falseAlarms).toBe(0);
      expect(evaluation.spamPenalty).toBe(0);
      expect(evaluation.spamFactor).toBe(1);
    }
  });

  it('BLIND SPAM CANNOT SCORE HIGH', () => {
    for (const level of LEVELS) {
      const plan = createDualNBackPlan({ seed: `spam-${level}`, level });
      const evaluation = evaluateDualNBack({ plan, responses: spamResponses(plan) });

      // Pressing everything is detected as maximum spam...
      expect(evaluation.pressRate).toBeCloseTo(1, 10);
      expect(evaluation.spamPenalty).toBeCloseTo(1, 10);
      expect(evaluation.spamFactor).toBeCloseTo(1 - SPAM_PENALTY_WEIGHT, 10);

      // ...and the resulting score lands far below any passing bar.
      expect(evaluation.balancedAccuracy).toBeLessThan(0.35);
      expect(evaluation.balancedAccuracy).toBeGreaterThan(0);

      // Spamming manufactures false alarms on every non-match.
      expect(evaluation.position.falseAlarms).toBe(
        evaluation.evaluatedSteps - plan.positionMatchIndices.length,
      );
      expect(evaluation.number.falseAlarms).toBe(
        evaluation.evaluatedSteps - plan.numberMatchIndices.length,
      );
      // Precision collapses to the true match rate.
      expect(evaluation.position.precision).toBeCloseTo(plan.positionMatchRate, 10);
    }
  });

  it('spam scores strictly worse than perfect play', () => {
    const plan = createDualNBackPlan({ seed: 'compare', level: 7 });

    const perfect = evaluateDualNBack({ plan, responses: perfectResponses(plan) });
    const spam = evaluateDualNBack({ plan, responses: spamResponses(plan) });
    const idle = evaluateDualNBack({ plan, responses: idleResponses(plan) });

    expect(spam.balancedAccuracy).toBeLessThan(perfect.balancedAccuracy);
    expect(spam.balancedAccuracy).toBeGreaterThan(idle.balancedAccuracy);
  });

  it('a passive player scores zero', () => {
    const plan = createDualNBackPlan({ seed: 'idle', level: 5 });
    const evaluation = evaluateDualNBack({ plan, responses: idleResponses(plan) });

    expect(evaluation.balancedAccuracy).toBe(0);
    expect(evaluation.position.hits).toBe(0);
    expect(evaluation.position.misses).toBe(plan.positionMatchIndices.length);
    expect(evaluation.position.falseAlarms).toBe(0);
    expect(evaluation.avgLatencyMs).toBe(0);
  });
  it('counts dual hits exactly', () => {
    const plan = createDualNBackPlan({ seed: 'dual-hits', level: 6 });
    const evaluation = evaluateDualNBack({ plan, responses: perfectResponses(plan) });

    expect(evaluation.dualHits).toBe(plan.dualMatchIndices.length);
    expect(evaluation.trials.filter((t) => t.dual)).toHaveLength(plan.dualMatchIndices.length);
  });

  it('grades each stream independently', () => {
    const plan = createDualNBackPlan({ seed: 'independent', level: 5 });
    const evaluation = evaluateDualNBack({ plan, responses: positionOnlyResponses(plan) });

    expect(evaluation.position.f1).toBeCloseTo(1, 10);
    expect(evaluation.number.f1).toBe(0);
    expect(evaluation.number.hits).toBe(0);
    expect(evaluation.number.misses).toBe(plan.numberMatchIndices.length);
    // The headline blends the two, so it cannot be a perfect score.
    expect(evaluation.balancedAccuracy).toBeLessThan(1);
    expect(evaluation.balancedAccuracy).toBeGreaterThan(0);
  });

  it('reports the four signal-detection outcomes per stream', () => {
    const plan = createDualNBackPlan({ seed: 'outcomes', level: 4 });
    const evaluation = evaluateDualNBack({ plan, responses: perfectResponses(plan) });

    const totals = evaluation.position;
    expect(totals.hits + totals.misses + totals.falseAlarms + totals.correctRejections).toBe(
      totals.evaluated,
    );
    expect(totals.correctRejections).toBe(totals.evaluated - plan.positionMatchIndices.length);
  });

  it('treats missing responses as no response', () => {
    const plan = createDualNBackPlan({ seed: 'short', level: 5 });

    const full = evaluateDualNBack({ plan, responses: perfectResponses(plan) });
    const truncated = evaluateDualNBack({
      plan,
      responses: perfectResponses(plan).slice(0, plan.n + 1),
    });
    const empty = evaluateDualNBack({ plan, responses: [] });

    expect(truncated.evaluatedSteps).toBe(full.evaluatedSteps);
    expect(truncated.position.hits).toBeLessThan(full.position.hits);
    expect(empty.position.hits).toBe(0);
    expect(empty.balancedAccuracy).toBe(0);
  });

  it('averages latency only over steps that were actually pressed', () => {
    const plan = createDualNBackPlan({ seed: 'latency', level: 5 });

    const responses = perfectResponses(plan).map((response) =>
      response.posPressed || response.numPressed
        ? { ...response, latencyMs: 500 }
        : { ...response, latencyMs: 9999 },
    );

    const evaluation = evaluateDualNBack({ plan, responses });
    expect(evaluation.avgLatencyMs).toBe(500);
  });

  it('never lets a negative latency into the average', () => {
    const plan = createDualNBackPlan({ seed: 'negative', level: 5 });
    const responses = plan.steps.map(() => ({
      posPressed: true,
      numPressed: false,
      latencyMs: -500,
    }));

    const evaluation = evaluateDualNBack({ plan, responses });
    expect(evaluation.avgLatencyMs).toBe(0);
  });

  it('produces one review row per judged step, in order', () => {
    const plan = createDualNBackPlan({ seed: 'review', level: 6 });
    const evaluation = evaluateDualNBack({ plan, responses: perfectResponses(plan) });

    expect(evaluation.trials.map((t) => t.index)).toEqual(eligibleIndices(plan));

    for (const trial of evaluation.trials) {
      expect(trial.step).toBe(plan.steps[trial.index]);
      expect(trial.posExpected).toBe(isPositionMatch(plan, trial.index));
      expect(trial.numExpected).toBe(isNumberMatch(plan, trial.index));
      expect(trial.dual).toBe(isDualMatch(plan, trial.index));
    }
  });

  it('spamPenaltyFor / spamFactorFor behave at the boundaries', () => {
    expect(spamPenaltyFor(0, 0.3)).toBe(0);
    expect(spamPenaltyFor(1, 0.3)).toBe(1);
    expect(spamPenaltyFor(0.3, 0.3)).toBe(0);
    // A degenerate "every step is a target" block cannot be spammed.
    expect(spamPenaltyFor(1, 1)).toBe(0);

    expect(spamFactorFor(0)).toBe(1);
    expect(spamFactorFor(1)).toBeCloseTo(1 - SPAM_PENALTY_WEIGHT, 10);
    expect(spamFactorFor(2)).toBeCloseTo(1 - SPAM_PENALTY_WEIGHT, 10);
  });
});

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

describe('G05 recording bridge', () => {
  it('emits exactly one row per judged step', () => {
    const plan = createDualNBackPlan({ seed: 'records', level: 5 });
    const evaluation = evaluateDualNBack({ plan, responses: perfectResponses(plan) });

    const records = dualNBackTrialRecords(evaluation);
    expect(records).toHaveLength(evaluation.evaluatedSteps);
    expect(records.every((r) => r.correct)).toBe(true);
    expect(records.every((r) => r.latencyMs >= 0)).toBe(true);
  });

  it('marks a step correct only when BOTH streams were handled', () => {
    const plan = createDualNBackPlan({ seed: 'records-strict', level: 5 });
    const evaluation = evaluateDualNBack({ plan, responses: positionOnlyResponses(plan) });

    const records = dualNBackTrialRecords(evaluation);
    expect(records).toHaveLength(evaluation.evaluatedSteps);

    // Every step carrying a NUMBER match is missed on that stream, so
    // position-only play can never mark it correct.
    const numberMatchSet = new Set<number>(plan.numberMatchIndices);
    evaluation.trials.forEach((trial, position) => {
      const record = records[position];
      if (!record) return;
      if (numberMatchSet.has(trial.index)) expect(record.correct).toBe(false);
    });

    // A correct REJECTION is still a correct handling of the stream, so a
    // non-match step handled by both streams counts as clean.
    const nonMatchStep = evaluation.trials.find(
      (t) => !t.posExpected && !t.numExpected,
    );
    if (nonMatchStep) {
      const position = evaluation.trials.indexOf(nonMatchStep);
      expect(records[position]?.correct).toBe(true);
    }

    // And it strictly under-performs a perfect player on the same plan.
    const perfectRecords = dualNBackTrialRecords(
      evaluateDualNBack({ plan, responses: perfectResponses(plan) }),
    );
    const correctCount = (rows: readonly { readonly correct: boolean }[]): number =>
      rows.filter((r) => r.correct).length;

    expect(correctCount(records)).toBeLessThan(correctCount(perfectRecords));
  });

  it('never emits a negative latency', () => {
    const plan = createDualNBackPlan({ seed: 'records-neg', level: 3 });

    const nullLatency = evaluateDualNBack({
      plan,
      responses: plan.steps.map(() => ({
        posPressed: true,
        numPressed: true,
        latencyMs: null,
      })),
    });

    for (const record of dualNBackTrialRecords(nullLatency)) {
      expect(record.latencyMs).toBe(0);
    }

    // A hostile negative value is clamped at the bridge, not just at evaluation.
    const negative = evaluateDualNBack({
      plan,
      responses: plan.steps.map(() => ({
        posPressed: true,
        numPressed: true,
        latencyMs: -900,
      })),
    });

    const records = dualNBackTrialRecords(negative);
    expect(records.length).toBeGreaterThan(0);
    expect(records.every((r) => r.latencyMs === 0)).toBe(true);
  });
});