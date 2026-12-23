/**
 * G01 -> pattern_recognition spillover regression.
 *
 * Before Phase 2, G01 (`mental_math_arena`) declared `pattern_recognition` as
 * its technique and its arithmetic sub-types inherited it. Because G03
 * (`logic_challenge`) uses that SAME technique for `pattern_completion`, ten
 * arithmetic answers silently:
 *   1. promoted/demoted the shared `pattern_recognition` SkillState, and
 *   2. graded arithmetic latency against Logic's pattern target.
 *
 * These tests pin the fix: arithmetic is category-only and can never touch a
 * technique SkillState or a Logic metric/bucket.
 */

import { describe, expect, it } from 'vitest';

import {
  createInitialAdaptiveProfile,
  getCategoryLevel,
  getCategorySkillState,
  getTechniqueLevel,
  recordSubTypeAttempt,
  recordSubTypeAttempts,
} from '../adaptive';
import type { AdaptiveProfile, CategorySkillState } from '../adaptive';
import { TECHNIQUE_IDS } from '../types';
import type { TechniqueId } from '../types';
import {
  getGame,
  getCategoryForSubType,
  getSubType,
  getTargetLatencyMsForSubType,
  getTechniqueIdForSubType,
  validateRegistry,
} from '../registry';
import {
  computeLogicalReasoningAccuracy,
  computeMathematicalAccuracy,
} from '../metrics';
import { analyzeWeaknesses, makeBucketKey, recordBucketAttempts } from '../weakness';
import type { AttemptLog } from '../types';

const G01_SUB_TYPES = ['chain_sum', 'mul_grid', 'cross_math', 'division_round'] as const;

/**
 * Seed Logic's pattern_recognition SkillState to a distinctive level.
 *
 * The window must fill (10 attempts) before the first promotion, and every
 * later attempt promotes again — so `10 + (target - 2)` clean answers land
 * exactly on `target`.
 */
function seedLogicHigh(profile: AdaptiveProfile, targetLevel: number): AdaptiveProfile {
  const attempts = Math.max(0, 10 + (targetLevel - 2));
  let next = profile;
  for (let i = 0; i < attempts; i += 1) {
    next = recordSubTypeAttempt(next, {
      subType: 'pattern_completion',
      correct: true,
      latencyMs: 1000,
    }).profile;
  }
  return next;
}

/** Build a G01 arithmetic attempt-log entry. */
function arithmeticAttempt(index: number, correct: boolean): AttemptLog {
  return {
    id: `g01-${index}`,
    at: '2026-03-15T10:00:00.000Z',
    gameId: 'mental_math_arena',
    subType: G01_SUB_TYPES[index % G01_SUB_TYPES.length] ?? 'chain_sum',
    level: 3,
    categoryId: 'mathematics',
    techniqueId: null,
    correct,
    latencyMs: 2500,
  };
}

/** Answer 10 G01 arithmetic questions against a profile. */
function answerTen(
  profile: AdaptiveProfile,
  correctFn: (index: number) => boolean,
): AdaptiveProfile {
  let next = profile;
  for (let i = 0; i < 10; i += 1) {
    next = recordSubTypeAttempt(next, {
      subType: G01_SUB_TYPES[i % G01_SUB_TYPES.length] ?? 'chain_sum',
      correct: correctFn(i),
      latencyMs: 2500,
    }).profile;
  }
  return next;
}

describe('registry: G01 is technique-free', () => {
  it('declares no techniques at all', () => {
    expect(getGame('mental_math_arena').techniques).toEqual([]);
  });

  it('maps every G01 sub-type to a null technique', () => {
    for (const subType of G01_SUB_TYPES) {
      expect(getSubType(subType).gameId).toBe('mental_math_arena');
      expect(getTechniqueIdForSubType(subType)).toBeNull();
    }
  });

  it('still lets G03 own pattern_recognition', () => {
    expect(getTechniqueIdForSubType('pattern_completion')).toBe('pattern_recognition');
    expect(getTechniqueIdForSubType('number_pattern')).toBe('pattern_recognition');
  });

  it('routes G01 sub-types to the mathematics category only', () => {
    for (const subType of G01_SUB_TYPES) {
      expect(getCategoryForSubType(subType)).toBe('mathematics');
    }
  });

  it('grades arithmetic against the mathematics default, not a Logic target', () => {
    // mathematics default is 6000ms; pattern_recognition is 5000ms.
    for (const subType of G01_SUB_TYPES) {
      expect(getTargetLatencyMsForSubType(subType)).toBe(6000);
    }
    expect(getTargetLatencyMsForSubType('pattern_completion')).toBe(5000);
  });

  it('leaves the registry internally consistent', () => {
    expect(validateRegistry()).toEqual([]);
  });
});

describe('adaptive: 10 G01 arithmetic answers do not spill over', () => {
  it('leaves the pattern_recognition SkillState byte-identical', () => {
    const seeded = seedLogicHigh(createInitialAdaptiveProfile(), 5);
    const patternBefore = seeded.techniques['pattern_recognition'];
    expect(getTechniqueLevel(seeded, 'pattern_recognition')).toBe(5);

    const after = answerTen(seeded, (i) => i % 2 === 0);

    // Same value AND the very same object reference: nothing was written.
    expect(getTechniqueLevel(after, 'pattern_recognition')).toBe(5);
    expect(after.techniques['pattern_recognition']).toBe(patternBefore);
  });

  it('leaves every other technique SkillState untouched', () => {
    const seeded = createInitialAdaptiveProfile();
    const before: Readonly<Record<TechniqueId, CategorySkillState>> = seeded.techniques;

    const after = answerTen(seeded, () => true);

    expect(Object.keys(after.techniques)).toEqual(Object.keys(before));
    for (const key of TECHNIQUE_IDS) {
      expect(after.techniques[key]).toBe(before[key]);
    }
  });

  it('leaves the Logic category level and window untouched', () => {
    const seeded = seedLogicHigh(createInitialAdaptiveProfile(), 5);
    const logicLevelBefore = getCategoryLevel(seeded, 'logic');
    const logicStateBefore = seeded.categories.logic;

    const after = answerTen(seeded, () => true);

    expect(getCategoryLevel(after, 'logic')).toBe(logicLevelBefore);
    expect(after.categories.logic).toBe(logicStateBefore);
  });

  it('advances Mathematics, proving the attempt was recorded somewhere', () => {
    const after = answerTen(createInitialAdaptiveProfile(), () => true);

    // 10 clean fast answers => window fills => at least one promotion.
    expect(getCategoryLevel(after, 'mathematics')).toBeGreaterThan(1);
    expect(getCategorySkillState(after, 'mathematics').attempts).toBe(10);
  });

  it('reports wroteTechnique=false and names no technique', () => {
    const result = recordSubTypeAttempt(createInitialAdaptiveProfile(), {
      subType: 'chain_sum',
      correct: true,
      latencyMs: 1200,
    });

    expect(result.wroteTechnique).toBe(false);
    expect(result.techniqueId).toBeNull();
    expect(result.categoryId).toBe('mathematics');
  });

  it('does not mutate the input profile', () => {
    const seeded = seedLogicHigh(createInitialAdaptiveProfile(), 5);
    const snapshot = JSON.parse(JSON.stringify(seeded)) as unknown;

    answerTen(seeded, (i) => i % 3 === 0);

    expect(seeded).toEqual(snapshot);
  });

  it('batch recording passes the technique store through by reference', () => {
    const seeded = createInitialAdaptiveProfile();

    const batch = recordSubTypeAttempts(seeded, [
      { subType: 'chain_sum', correct: true, latencyMs: 1200 },
      { subType: 'mul_grid', correct: false, latencyMs: 4000 },
      { subType: 'cross_math', correct: true, latencyMs: 1500 },
      { subType: 'division_round', correct: true, latencyMs: 1100 },
    ]);

    expect(batch.results.every((r) => r.wroteTechnique === false)).toBe(true);
    expect(batch.profile.techniques).toBe(seeded.techniques);
  });

  it('contrasts with a G03 answer, which DOES write the technique', () => {
    const seeded = createInitialAdaptiveProfile();
    const techniqueBefore = seeded.techniques;

    const logicResult = recordSubTypeAttempt(seeded, {
      subType: 'pattern_completion',
      correct: true,
      latencyMs: 1200,
    });

    expect(logicResult.wroteTechnique).toBe(true);
    expect(logicResult.techniqueId).toBe('pattern_recognition');
    expect(logicResult.profile.techniques).not.toBe(techniqueBefore);
    expect(getTechniqueLevel(logicResult.profile, 'pattern_recognition')).toBe(1);
  });
});

describe('metrics: G01 answers do not skew Logic', () => {
  const logicAttempts: AttemptLog[] = Array.from({ length: 20 }, (_, i) => ({
    id: `logic-${i}`,
    at: '2026-03-15T10:00:00.000Z',
    gameId: 'logic_challenge',
    subType: 'pattern_completion',
    level: 3,
    categoryId: 'logic',
    techniqueId: 'pattern_recognition',
    correct: i < 16,
    latencyMs: 4000,
  }));

  it('reports the same logicalReasoningAccuracy with and without G01 noise', () => {
    const withoutG01 = computeLogicalReasoningAccuracy(logicAttempts);

    const g01Noise = Array.from({ length: 10 }, (_, i) => arithmeticAttempt(i, i % 2 === 0));
    const withG01 = computeLogicalReasoningAccuracy([...g01Noise, ...logicAttempts]);

    expect(withG01.value).toBe(withoutG01.value);
    expect(withG01.sampleCount).toBe(withoutG01.sampleCount);
  });

  it('counts G01 answers under mathematics, never logic', () => {
    const g01Noise = Array.from({ length: 10 }, (_, i) => arithmeticAttempt(i, i < 8));

    const mathResult = computeMathematicalAccuracy(g01Noise);
    expect(mathResult.sampleCount).toBe(10);
    expect(mathResult.value).toBe(80);

    expect(computeLogicalReasoningAccuracy(g01Noise).sampleCount).toBe(0);
  });

  it('keeps the logic metric intact alongside arithmetic noise', () => {
    const g01Noise = Array.from({ length: 10 }, (_, i) => arithmeticAttempt(i, true));
    const result = computeLogicalReasoningAccuracy([...g01Noise, ...logicAttempts]);

    expect(result.value).toBe(80);
    expect(result.sampleCount).toBe(20);
  });
});

describe('weakness: G01 answers do not pollute Logic buckets', () => {
  it('keys arithmetic buckets under G01 and logic buckets under G03', () => {
    // Buckets need >= 5 attempts before they are judged at all.
    const arithmeticBatch = Array.from({ length: 10 }, (_, i) => ({
      gameId: 'mental_math_arena' as const,
      subType: 'chain_sum' as const,
      level: 3,
      correct: i < 3, // 30% accuracy -> weak
      latencyMs: 4000,
    }));

    const logicBatch = Array.from({ length: 10 }, (_, i) => ({
      gameId: 'logic_challenge' as const,
      subType: 'pattern_completion' as const,
      level: 3,
      correct: i < 9, // 90% accuracy -> healthy
      latencyMs: 4000,
    }));

    let table = recordBucketAttempts({}, arithmeticBatch);

    const logicKey = makeBucketKey('logic_challenge', 'pattern_completion', 3);
    expect(table[logicKey]).toBeUndefined();
    expect(Object.keys(table)).toHaveLength(1);

    table = recordBucketAttempts(table, logicBatch);
    expect(Object.keys(table)).toHaveLength(2);

    const analysis = analyzeWeaknesses(table);
    expect(analysis.allBuckets).toHaveLength(2);

    // Arithmetic is weak on its own merits; the logic bucket is healthy.
    const arithmetic = analysis.weakSubTypes.find((r) => r.gameId === 'mental_math_arena');
    const logic = analysis.allBuckets.find((r) => r.gameId === 'logic_challenge');

    expect(arithmetic?.isWeak).toBe(true);
    expect(logic?.isWeak).toBe(false);
    expect(analysis.weakSubTypes).toHaveLength(1);
  });

  it('grades arithmetic buckets against the mathematics target', () => {
    // 10 slow arithmetic answers: 9000ms vs the 6000ms mathematics default.
    const table = recordBucketAttempts(
      {},
      Array.from({ length: 10 }, () => ({
        gameId: 'mental_math_arena' as const,
        subType: 'chain_sum' as const,
        level: 3,
        correct: true,
        latencyMs: 9000,
      })),
    );

    const report = analyzeWeaknesses(table).allBuckets[0];
    expect(report?.targetLatencyMs).toBe(6000);
    expect(report?.isSlow).toBe(true);
    // Accuracy is perfect, so it must NOT be flagged weak.
    expect(report?.isWeak).toBe(false);
  });
});