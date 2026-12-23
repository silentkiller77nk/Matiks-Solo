import { describe, expect, it } from 'vitest';

import {
  DEMOTE_ACCURACY,
  MAX_LEVEL,
  MIN_LEVEL,
  PROMOTE_ACCURACY,
  WINDOW_SIZE,
  accuracyOfWindow,
  clampLevel,
  createInitialAdaptiveProfile,
  evaluateSkill,
  getCategoryLevel,
  getCategorySkillState,
  getTechniqueLevel,
  meanOf,
  pushLatencies,
  pushWindow,
  recordAttempt,
  recordCategoryAttempt,
} from '../adaptive';
import { CATEGORY_IDS } from '../types';

type Profile = ReturnType<typeof createInitialAdaptiveProfile>;

/**
 * How many consecutive correct attempts (at a latency inside the target) it
 * takes to walk up from level 1 to `target`.
 *
 * The window must first fill ({@link WINDOW_SIZE} attempts) before the first
 * promotion, and afterwards EVERY attempt re-evaluates the full window — so
 * each further attempt is one more promotion.
 *
 *   target 1 ->  0 attempts (already there)
 *   target 2 -> 10 attempts (10th attempt promotes)
 *   target 3 -> 11 attempts
 *   target 8 -> 16 attempts
 */
function attemptsToReachLevel(target: number): number {
  if (target <= 1) return 0;
  return WINDOW_SIZE + (target - 2);
}

/** Drive a category with `count` attempts of the given outcome. */
function drive(
  profile: Profile,
  categoryId: (typeof CATEGORY_IDS)[number],
  count: number,
  correct: boolean,
  latencyMs: number,
): Profile {
  let next = profile;
  for (let i = 0; i < count; i += 1) {
    next = recordCategoryAttempt(next, { categoryId, correct, latencyMs }).profile;
  }
  return next;
}

describe('constants', () => {
  it('matches the documented thresholds', () => {
    expect(WINDOW_SIZE).toBe(10);
    expect(PROMOTE_ACCURACY).toBe(0.85);
    expect(DEMOTE_ACCURACY).toBe(0.6);
    expect(MIN_LEVEL).toBe(1);
    expect(MAX_LEVEL).toBe(10);
  });
});

describe('pure helpers', () => {
  it('pushes newest-first and caps at the window size', () => {
    let history: readonly boolean[] = [];
    for (let i = 0; i < 15; i += 1) {
      history = pushWindow(history, i % 2 === 0);
    }
    expect(history).toHaveLength(WINDOW_SIZE);
    expect(history[0]).toBe(true); // index 14 -> 14 % 2 === 0
  });

  it('caps latencies the same way', () => {
    let latencies: readonly number[] = [];
    for (let i = 0; i < 12; i += 1) latencies = pushLatencies(latencies, i * 100);
    expect(latencies).toHaveLength(WINDOW_SIZE);
    expect(latencies[0]).toBe(1100);
  });

  it('computes means and accuracy safely', () => {
    expect(meanOf([])).toBe(0);
    expect(meanOf([100, 200, 300])).toBe(200);
    expect(accuracyOfWindow([])).toBe(0);
    expect(accuracyOfWindow([true, false, true, true])).toBe(0.75);
  });

  it('clamps levels into range', () => {
    expect(clampLevel(0)).toBe(MIN_LEVEL);
    expect(clampLevel(-5)).toBe(MIN_LEVEL);
    expect(clampLevel(99)).toBe(MAX_LEVEL);
    expect(clampLevel(Number.NaN)).toBe(MIN_LEVEL);
  });
});

describe('evaluateSkill', () => {
  const allTrue = Array.from({ length: WINDOW_SIZE }, () => true);
  const allFalse = Array.from({ length: WINDOW_SIZE }, () => false);

  it('promotes at >= 0.85 accuracy AND latency within target', () => {
    expect(evaluateSkill(allTrue, 1000, 1000)).toBe('promote');
    expect(evaluateSkill(allTrue, 500, 1000)).toBe('promote');
  });

  it('holds when accuracy is high but latency misses the target', () => {
    expect(evaluateSkill(allTrue, 1001, 1000)).toBe('hold');
    expect(evaluateSkill(allTrue, 5000, 1000)).toBe('hold');
  });

  it('holds until the window has enough samples', () => {
    // A single correct answer is 100% accuracy but is not evidence yet.
    expect(evaluateSkill([true], 100, 1000)).toBe('hold');
    expect(evaluateSkill(Array.from({ length: 9 }, () => true), 100, 1000)).toBe('hold');
    expect(evaluateSkill(Array.from({ length: 10 }, () => true), 100, 1000)).toBe('promote');
  });

  it('promotes at exactly 0.85 accuracy', () => {
    // 17/20 = exactly the threshold.
    const history = [
      ...Array.from({ length: 17 }, () => true),
      ...Array.from({ length: 3 }, () => false),
    ];
    expect(accuracyOfWindow(history)).toBe(0.85);
    expect(evaluateSkill(history, 900, 1000)).toBe('promote');
  });

  it('demotes below 0.60 accuracy', () => {
    expect(evaluateSkill(allFalse, 100, 1000)).toBe('demote');

    const fourOfTen = [
      ...Array.from({ length: 4 }, () => true),
      ...Array.from({ length: 6 }, () => false),
    ];
    expect(evaluateSkill(fourOfTen, 100, 1000)).toBe('demote');
  });

  it('holds at exactly 0.60 accuracy', () => {
    const sixOfTen = [
      ...Array.from({ length: 6 }, () => true),
      ...Array.from({ length: 4 }, () => false),
    ];
    expect(evaluateSkill(sixOfTen, 5000, 1000)).toBe('hold');
  });

  it('holds between the thresholds even when fast', () => {
    const sevenOfTen = [
      ...Array.from({ length: 7 }, () => true),
      ...Array.from({ length: 3 }, () => false),
    ];
    expect(evaluateSkill(sevenOfTen, 10, 1000)).toBe('hold');
  });
});

describe('initial profile', () => {
  it('starts every category at level 1', () => {
    const profile = createInitialAdaptiveProfile();
    for (const id of CATEGORY_IDS) {
      expect(getCategoryLevel(profile, id)).toBe(1);
    }
    expect(Object.keys(profile.techniques)).toHaveLength(0);
  });
});

describe('promotion and demotion', () => {
  it('promotes after a clean, fast streak', () => {
    const promoted = drive(createInitialAdaptiveProfile(), 'mathematics', WINDOW_SIZE, true, 1000);
    expect(getCategoryLevel(promoted, 'mathematics')).toBe(2);
  });

  it('demotes after a poor streak', () => {
    let profile = drive(createInitialAdaptiveProfile(), 'memory', WINDOW_SIZE, true, 1000);
    expect(getCategoryLevel(profile, 'memory')).toBe(2);

    profile = drive(profile, 'memory', WINDOW_SIZE, false, 1000);
    expect(getCategoryLevel(profile, 'memory')).toBe(1);
  });

  it('never demotes below level 1', () => {
    let profile = createInitialAdaptiveProfile();
    for (let round = 0; round < 20; round += 1) {
      profile = drive(profile, 'speed', WINDOW_SIZE, false, 1000);
    }
    expect(getCategoryLevel(profile, 'speed')).toBe(MIN_LEVEL);
  });

  it('never promotes above level 10', () => {
    let profile = createInitialAdaptiveProfile();
    for (let round = 0; round < 40; round += 1) {
      profile = drive(profile, 'attention', WINDOW_SIZE, true, 100);
    }
    expect(getCategoryLevel(profile, 'attention')).toBe(MAX_LEVEL);
  });

  it('reports the evaluation details', () => {
    const { evaluation } = recordCategoryAttempt(createInitialAdaptiveProfile(), {
      categoryId: 'logic',
      correct: true,
      latencyMs: 500,
    });

    expect(evaluation.previousLevel).toBe(1);
    expect(evaluation.action).toBe('hold');
    expect(evaluation.sampleSize).toBe(1);
  });

  it('exposes rolling stats for rendering', () => {
    const profile = drive(createInitialAdaptiveProfile(), 'puzzle', 4, true, 800);
    const state = getCategorySkillState(profile, 'puzzle');

    expect(state.attempts).toBe(4);
    expect(state.accuracy).toBe(1);
    expect(state.avgLatencyMs).toBe(800);
    expect(state.recent).toHaveLength(4);
  });
});

describe('STRICT ISOLATION — categories never bleed into each other', () => {
  it('leaves every other category numerically untouched', () => {
    const before = createInitialAdaptiveProfile();
    const snapshot: Record<string, number> = {};
    for (const id of CATEGORY_IDS) snapshot[id] = getCategoryLevel(before, id);

    const after = drive(before, 'mathematics', WINDOW_SIZE * 3, true, 100);

    expect(getCategoryLevel(after, 'mathematics')).toBeGreaterThan(1);
    for (const id of CATEGORY_IDS) {
      if (id === 'mathematics') continue;
      expect(getCategoryLevel(after, id), `${id} level changed`).toBe(snapshot[id]);
    }
  });

  it('shares untouched category objects by reference', () => {
    const before = createInitialAdaptiveProfile();
    const after = recordCategoryAttempt(before, {
      categoryId: 'memory',
      correct: true,
      latencyMs: 100,
    }).profile;

    expect(after.categories.memory).not.toBe(before.categories.memory);
    for (const id of CATEGORY_IDS) {
      if (id === 'memory') continue;
      // Identical reference proves no write happened at all.
      expect(after.categories[id]).toBe(before.categories[id]);
    }
  });

  it('does not mutate the profile passed in', () => {
    const before = createInitialAdaptiveProfile();
    const frozenCopy = JSON.parse(JSON.stringify(before)) as unknown;

    drive(before, 'logic', WINDOW_SIZE, true, 100);

    expect(before).toEqual(frozenCopy);
  });

  it('drives Mathematics to level 8 while Logic stays at level 3', () => {
    // Establish Logic at level 3 first.
    let profile = drive(
      createInitialAdaptiveProfile(),
      'logic',
      attemptsToReachLevel(3),
      true,
      1000,
    );
    expect(getCategoryLevel(profile, 'logic')).toBe(3);

    const logicBefore = profile.categories.logic;

    // Now hammer Mathematics all the way to level 8.
    profile = drive(profile, 'mathematics', attemptsToReachLevel(8), true, 1000);

    expect(getCategoryLevel(profile, 'mathematics')).toBe(8);
    // Logic is untouched: same value AND the very same object reference.
    expect(getCategoryLevel(profile, 'logic')).toBe(3);
    expect(profile.categories.logic).toBe(logicBefore);
  });

  it('demoting one category cannot move another', () => {
    let profile = drive(
      createInitialAdaptiveProfile(),
      'memory',
      attemptsToReachLevel(3),
      true,
      100,
    );
    expect(getCategoryLevel(profile, 'memory')).toBe(3);

    const puzzleBefore = profile.categories.puzzle;

    // A full window of failures drives memory back down to the floor.
    profile = drive(profile, 'memory', WINDOW_SIZE, false, 100);

    expect(getCategoryLevel(profile, 'memory')).toBe(MIN_LEVEL);
    expect(getCategoryLevel(profile, 'puzzle')).toBe(1);
    expect(profile.categories.puzzle).toBe(puzzleBefore);
  });
});

describe('technique-level isolation', () => {
  const driveTechnique = (
    profile: Profile,
    techniqueId: 'logical_deduction' | 'dual_n_back',
    count: number,
    correct: boolean,
    latencyMs: number,
  ): Profile => {
    let next = profile;
    for (let i = 0; i < count; i += 1) {
      next = recordAttempt(next, {
        categoryId: 'logic',
        techniqueId,
        correct,
        latencyMs,
      }).profile;
    }
    return next;
  };

  it('tracks techniques independently of categories', () => {
    // logical_deduction target is 9000ms, so 1000ms is comfortably within it.
    const profile = driveTechnique(
      createInitialAdaptiveProfile(),
      'logical_deduction',
      WINDOW_SIZE,
      true,
      1000,
    );

    expect(getTechniqueLevel(profile, 'logical_deduction')).toBe(2);
  });

  it('does not promote a technique before the window is full', () => {
    const profile = driveTechnique(
      createInitialAdaptiveProfile(),
      'logical_deduction',
      WINDOW_SIZE - 1,
      true,
      1000,
    );
    expect(getTechniqueLevel(profile, 'logical_deduction')).toBe(MIN_LEVEL);
  });

  it('leaves other techniques untouched', () => {
    let profile = driveTechnique(
      createInitialAdaptiveProfile(),
      'dual_n_back',
      WINDOW_SIZE,
      true,
      100,
    );

    expect(getTechniqueLevel(profile, 'dual_n_back')).toBe(2);
    expect(getTechniqueLevel(profile, 'sequence_recall')).toBe(MIN_LEVEL);
    expect(profile.techniques['sequence_recall']).toBeUndefined();

    // A later attempt on a different technique must not disturb the first.
    const before = profile.techniques['dual_n_back'];
    profile = recordAttempt(profile, {
      categoryId: 'memory',
      techniqueId: 'sequence_recall',
      correct: true,
      latencyMs: 100,
    }).profile;

    expect(profile.techniques['dual_n_back']).toBe(before);
  });

  it('defaults an untrained technique to level 1', () => {
    expect(getTechniqueLevel(createInitialAdaptiveProfile(), 'stroop_test')).toBe(MIN_LEVEL);
  });
});