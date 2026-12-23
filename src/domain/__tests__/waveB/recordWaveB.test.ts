/**
 * Wave B recording-bridge tests — the cross-category isolation proof.
 *
 * These tests drive the REAL engines end to end (generate a plan, answer it,
 * evaluate it, attach session identity, record it) and then assert, by OBJECT
 * REFERENCE, that categories and techniques the session does not own were never
 * touched at all. `toBe` on an untouched slice is the strongest available
 * proof: a single accidental write would produce a different object.
 *
 * It also proves the four dashboard metrics populate from Wave B alone, and
 * that the three metrics belonging to games that were NOT played stay empty.
 */

import { describe, expect, it } from 'vitest';

import {
  attachSessionIdentity,
  computeWaveBRewards,
  recordWaveBSession,
  settleWaveBSession,
  validateWaveBRegistry,
} from '../../waveB/recordWaveB';
import type { WaveBRecordRequest } from '../../waveB/recordWaveB';
import {
  WAVE_B_GAME_IDS,
  WAVE_B_REGISTRY_BINDINGS,
  WAVE_B_SUB_TYPES,
  isWaveBGame,
  isWaveBSubType,
  waveBCategoryForGame,
  waveBGameCode,
  waveBSubTypesForGame,
} from '../../waveB/types';
import type { WaveBTrialRecord } from '../../waveB/types';

import { createInitialAdaptiveProfile, getCategoryLevel, getTechniqueLevel } from '../../adaptive';
import type { AdaptiveProfile } from '../../adaptive';
import { DEFAULT_RATING, createInitialRatingTable } from '../../elo';
import { createInitialStreakState, toLocalDateKey } from '../../streak';
import { validateRegistry } from '../../registry';
import { makeBucketKey, parseBucketKey } from '../../weakness';
import { CATEGORY_IDS, TECHNIQUE_IDS } from '../../types';
import type { CategoryId, GameId, SubType, TechniqueId } from '../../types';

import { computeDashboardMetrics } from '../../metrics';
import { XP_AWARDS, levelForXp, streakXp } from '../../xp';
import type { WeaknessTable } from '../../weakness';

/* The real engines — this test drives them end to end, with no mocks. */
import {
  createDualNBackPlan,
  dualNBackTrialRecords,
  evaluateDualNBack,
  isNumberMatch,
  isPositionMatch,
} from '../../waveB/dualNBack';
import {
  correctAnswerForTrial,
  createStroopSessionPlan,
  evaluateStroop,
  stroopTrialRecords,
} from '../../waveB/stroopChallenge';
import {
  createReactionPlan,
  createReactionState,
  defaultReactionSubTypeForLevel,
  reactionReducer,
  reactionTrialRecords,
} from '../../waveB/reactionMaster';
import type {
  ReactionAction,
  ReactionState,
  ReactionSubType,
} from '../../waveB/reactionMaster';
import {
  createVisualMemoryPlan,
  defaultVisualMemorySubTypeForLevel,
  evaluateVisualMemory,
  visualMemoryTrialRecords,
} from '../../waveB/visualMemory';
import type { VisualMemorySubType } from '../../waveB/visualMemory';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const START_MS = 1_770_000_000_000;
const END_MS = START_MS + 90_000;
const NOW_ISO = new Date(END_MS).toISOString();
/**
 * Derived from `START_MS` rather than hard-coded, so the daily-duration metric
 * assertion stays correct regardless of the machine's timezone.
 */
const DAY_KEY = toLocalDateKey(new Date(START_MS));
const NEXT_DAY_KEY = toLocalDateKey(new Date(END_MS + 86_400_000));

/** Techniques that NO Wave B game may write. */
const UNTOUCHABLE_TECHNIQUES: readonly TechniqueId[] = [
  'pattern_recognition',
  'spatial_rotation',
  'logical_deduction',
  'attention_switching',
  'task_switching',
  'reverse_memory',
];

/** Categories that a single-game session may never move. */
const UNTOUCHABLE_CATEGORIES: readonly CategoryId[] = [
  'mathematics',
  'logic',
  'puzzle',
];
/* ------------------------------------------------------------------ */
/* Driving the real engines                                            */
/* ------------------------------------------------------------------ */

function mustReaction(state: ReactionState, action: ReactionAction): ReactionState {
  const result = reactionReducer(state, action);
  if (!result.ok) throw new Error(`reaction reducer rejected ${action.type}: ${result.message}`);
  return result.state;
}

/** G05: answer every judged step perfectly. */
function playG05(level: number, seed: string): readonly WaveBTrialRecord[] {
  const plan = createDualNBackPlan({ seed, level });

  const responses = plan.steps.map((_, index) => ({
    posPressed: isPositionMatch(plan, index),
    numPressed: isNumberMatch(plan, index),
    latencyMs: 420,
  }));

  const evaluation = evaluateDualNBack({ plan, responses });

  return attachSessionIdentity(dualNBackTrialRecords(evaluation), 'dual_n_back', level);
}

/** G06: answer with the ink / the target colour, i.e. perfectly. */
function playG06(
  level: number,
  seed: string,
  subType: 'color_word_conflict' | 'selective_probe',
): readonly WaveBTrialRecord[] {
  const plan = createStroopSessionPlan({ seed, level, subType });

  const responses = plan.trials.map((trial) => ({
    answer: correctAnswerForTrial(trial),
    latencyMs: subType === 'color_word_conflict' ? 780 : 640,
  }));

  const evaluation = evaluateStroop({ plan, responses });

  return attachSessionIdentity(stroopTrialRecords(evaluation), subType, level);
}

/**
 * G07: tap every Go in time, withhold on every No-Go.
 *
 * The sub-type is stamped onto the returned trials from the SAME variable the
 * plan was built with, so a session can never be billed under one G07 sub-type
 * while its attempts carry another.
 */
function playG07(
  level: number,
  seed: string,
  subType: ReactionSubType = defaultReactionSubTypeForLevel(level),
): readonly WaveBTrialRecord[] {
  const plan = createReactionPlan({ seed, level, subType });

  let state = mustReaction(createReactionState(plan), { type: 'START', nowMs: 0 });

  plan.trials.forEach((trial) => {
    if (trial.stimulusKind === 'go') {
      state = mustReaction(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 300 });
    } else {
      state = mustReaction(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
    }
    state = mustReaction(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 });
  });

  return attachSessionIdentity(reactionTrialRecords(state), subType, level);
}

/**
 * G09: recall every board perfectly, inside the recall budget.
 *
 * The sub-type is stamped from the SAME variable the plan was built with. This
 * matters: `shape_recall` and `grid_recall` train DIFFERENT techniques
 * (`mental_visualization` vs `sequence_recall`), so letting the plan default
 * silently choose would bill a spatial session into the working-memory metric.
 */
function playG09(
  level: number,
  seed: string,
  subType: VisualMemorySubType = defaultVisualMemorySubTypeForLevel(level),
): readonly WaveBTrialRecord[] {
  const plan = createVisualMemoryPlan({ seed, level, subType });

  const evaluation = evaluateVisualMemory({
    plan,
    recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs - 200 },
  });

  return attachSessionIdentity(visualMemoryTrialRecords(evaluation), subType, level);
}

/** Several G09 boards, so the memory/spatial metrics get a real sample. */
function playG09Session(
  level: number,
  boards: number,
  subType?: VisualMemorySubType,
): WaveBTrialRecord[] {
  const out: WaveBTrialRecord[] = [];
  for (let i = 0; i < boards; i += 1) out.push(...playG09(level, `board-${i}`, subType));
  return out;
}

/* ------------------------------------------------------------------ */
/* Request builder                                                     */
/* ------------------------------------------------------------------ */

function makeRequest(input: {
  gameId: GameId;
  subType: SubType;
  level: number;
  trials: readonly WaveBTrialRecord[];
  adaptive?: AdaptiveProfile;
  weakness?: WeaknessTable;
  score?: number;
}): WaveBRecordRequest {
  return {
    gameId: input.gameId,
    subType: input.subType,
    level: input.level,
    // Wave B is single-player, so `practice_bot` is the only non-rated GameMode.
    // `settleWaveBSession` passes the rating table through untouched regardless.
    mode: 'practice_bot',
    startedAtMs: START_MS,
    endedAtMs: END_MS,
    dayKey: DAY_KEY,
    trials: [...input.trials],
    adaptive: input.adaptive ?? createInitialAdaptiveProfile(),
    weakness: input.weakness ?? {},
    ...(input.score === undefined ? {} : { score: input.score }),
  };
}
/* ------------------------------------------------------------------ */
/* Registry integrity                                                  */
/* ------------------------------------------------------------------ */

describe('Wave B registry wiring', () => {
  it('the global registry is internally consistent', () => {
    expect(validateRegistry()).toEqual([]);
  });

  it('every Wave B sub-type key matches registry.ts exactly', () => {
    // This is the headline requirement: `validateRegistry()` returns [] AND the
    // Wave B binding table agrees with it sub-type by sub-type.
    expect(validateWaveBRegistry()).toEqual([]);
  });

  it('binds all seven Wave B sub-types across the four games', () => {
    expect(WAVE_B_GAME_IDS).toHaveLength(4);
    expect(WAVE_B_SUB_TYPES).toHaveLength(7);
    expect(WAVE_B_REGISTRY_BINDINGS).toHaveLength(7);

    const bound = new Set(WAVE_B_REGISTRY_BINDINGS.map((b) => b.subType));
    expect([...bound].sort()).toEqual([...WAVE_B_SUB_TYPES].sort());
  });

  it('every registry sub-type of a Wave B game is bound', () => {
    for (const gameId of WAVE_B_GAME_IDS) {
      expect(isWaveBGame(gameId)).toBe(true);

      const declared = waveBSubTypesForGame(gameId);
      expect(declared.length).toBeGreaterThan(0);

      for (const subType of declared) {
        expect(isWaveBSubType(subType)).toBe(true);
        const binding = WAVE_B_REGISTRY_BINDINGS.find((b) => b.subType === subType);
        expect(binding?.gameId).toBe(gameId);
        expect(binding?.categoryId).toBe(waveBCategoryForGame(gameId));
      }
    }
  });

  it('maps each game to its human code from the registry', () => {
    expect(waveBGameCode('dual_n_back')).toBe('G05');
    expect(waveBGameCode('stroop_challenge')).toBe('G06');
    expect(waveBGameCode('reaction_master')).toBe('G07');
    expect(waveBGameCode('visual_memory')).toBe('G09');
  });

  it('excludes Wave A games and G08 from the Wave B catalog', () => {
    for (const gameId of ['mental_math_arena', 'sequence_memory', 'logic_challenge', 'grid_puzzle', 'spatial_rotation', 'attention_switch']) {
      expect(isWaveBGame(gameId as GameId)).toBe(false);
      expect(waveBSubTypesForGame(gameId as GameId)).toEqual([]);
    }
  });
});

/* ------------------------------------------------------------------ */
/* THE isolation proof: G07 may only touch speed / reaction_time       */
/* ------------------------------------------------------------------ */

describe('G07 cross-category isolation', () => {
  it('moves ONLY the speed category and the reaction_time technique', () => {
    const before = createInitialAdaptiveProfile();
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'simple_reaction',
        level: 3,
        trials: playG07(3, 'isolation'),
        // The SAME instance is handed in, so reference identity is comparable.
        adaptive: before,
      }),
    );

    const after = result.adaptive;

    // --- the two slices that SHOULD move are new objects -----------------
    expect(after.categories.speed).not.toBe(before.categories.speed);
    expect(after.techniques.reaction_time).not.toBe(before.techniques.reaction_time);
    expect(getCategoryLevel(after, 'speed')).toBeGreaterThanOrEqual(1);
    expect(getTechniqueLevel(after, 'reaction_time')).toBeGreaterThanOrEqual(1);

    // --- everything else is the IDENTICAL object reference ----------------
    for (const categoryId of UNTOUCHABLE_CATEGORIES) {
      expect(after.categories[categoryId]).toBe(before.categories[categoryId]);
    }
    // `memory` and `attention` belong to other Wave B games.
    expect(after.categories.memory).toBe(before.categories.memory);
    expect(after.categories.attention).toBe(before.categories.attention);

    for (const techniqueId of UNTOUCHABLE_TECHNIQUES) {
      expect(after.techniques[techniqueId]).toBe(before.techniques[techniqueId]);
    }
    // Techniques owned by other Wave B games must not move either.
    for (const techniqueId of [
      'dual_n_back',
      'stroop_test',
      'selective_attention',
      'mental_visualization',
      'sequence_recall',
    ] as const) {
      expect(after.techniques[techniqueId]).toBe(before.techniques[techniqueId]);
    }
  });

  it('never writes a technique SkillState that did not already exist', () => {
    const before = createInitialAdaptiveProfile();
    expect(before.techniques.reaction_time).toBeUndefined();

    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'choice_reaction',
        level: 6,
        trials: playG07(6, 'new-tech'),
      }),
    );

    // Only `reaction_time` appears; no orphan keys are invented.
    expect(Object.keys(result.adaptive.techniques)).toEqual(['reaction_time']);
    expect(result.techniqueId).toBe('reaction_time');
    expect(result.categoryId).toBe('speed');
  });

  it('reports the registry-resolved category and technique', () => {
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'choice_reaction',
        level: 4,
        trials: playG07(4, 'identity', 'choice_reaction'),
      }),
    );

    expect(result.categoryId).toBe('speed');
    expect(result.techniqueId).toBe('reaction_time');
    expect(result.evaluations).toHaveLength(result.attempts.length);
    expect(result.evaluations.every((e) => e.wroteTechnique)).toBe(true);
    expect(result.evaluations.every((e) => e.categoryId === 'speed')).toBe(true);
  });

  it('does not mutate the caller’s adaptive profile', () => {
    const before = createInitialAdaptiveProfile();
    const snapshot = JSON.parse(JSON.stringify(before)) as AdaptiveProfile;

    recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'simple_reaction',
        level: 2,
        trials: playG07(2, 'immutability'),
        adaptive: before,
      }),
    );

    expect(JSON.parse(JSON.stringify(before))).toEqual(snapshot);
  });
});
/* ------------------------------------------------------------------ */
/* Isolation across ALL seven Wave B sub-types                         */
/* ------------------------------------------------------------------ */

interface IsolationCase {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly play: (level: number) => readonly WaveBTrialRecord[];
}

const ISOLATION_CASES: readonly IsolationCase[] = [
  {
    gameId: 'dual_n_back',
    subType: 'dual_n_back',
    categoryId: 'memory',
    techniqueId: 'dual_n_back',
    play: (level) => playG05(level, 'iso'),
  },
  {
    gameId: 'stroop_challenge',
    subType: 'color_word_conflict',
    categoryId: 'attention',
    techniqueId: 'stroop_test',
    play: (level) => playG06(level, 'iso', 'color_word_conflict'),
  },
  {
    gameId: 'stroop_challenge',
    subType: 'selective_probe',
    categoryId: 'attention',
    techniqueId: 'selective_attention',
    play: (level) => playG06(level, 'iso', 'selective_probe'),
  },
  {
    gameId: 'reaction_master',
    subType: 'simple_reaction',
    categoryId: 'speed',
    techniqueId: 'reaction_time',
    play: (level) => playG07(level, 'iso', 'simple_reaction'),
  },
  {
    gameId: 'reaction_master',
    subType: 'choice_reaction',
    categoryId: 'speed',
    techniqueId: 'reaction_time',
    play: (level) => playG07(level, 'iso'),
  },
  {
    gameId: 'visual_memory',
    subType: 'shape_recall',
    categoryId: 'memory',
    techniqueId: 'mental_visualization',
    play: (level) => playG09(level, 'iso', 'shape_recall'),
  },
  {
    gameId: 'visual_memory',
    subType: 'grid_recall',
    categoryId: 'memory',
    techniqueId: 'sequence_recall',
    play: (level) => playG09(level, 'iso', 'grid_recall'),
  },
] as const;

describe('Wave B per-sub-type isolation', () => {
  for (const testCase of ISOLATION_CASES) {
    it(`${testCase.gameId}/${testCase.subType} moves only ${testCase.categoryId} + ${testCase.techniqueId}`, () => {
      const before = createInitialAdaptiveProfile();
      const trials = testCase.play(5);

      expect(trials.length).toBeGreaterThan(0);

      const result = recordWaveBSession(
        makeRequest({
          gameId: testCase.gameId,
          subType: testCase.subType,
          level: 5,
          trials,
          // The SAME instance is handed in, so reference identity is comparable.
          adaptive: before,
        }),
      );

      expect(result.categoryId).toBe(testCase.categoryId);
      expect(result.techniqueId).toBe(testCase.techniqueId);

      const after = result.adaptive;

      // Every category EXCEPT the owning one is the identical object.
      for (const categoryId of CATEGORY_IDS) {
        if (categoryId === testCase.categoryId) {
          expect(after.categories[categoryId]).not.toBe(before.categories[categoryId]);
        } else {
          expect(after.categories[categoryId]).toBe(before.categories[categoryId]);
        }
      }

      // Every technique EXCEPT the owning one is the identical object.
      for (const techniqueId of TECHNIQUE_IDS) {
        if (techniqueId === testCase.techniqueId) {
          expect(after.techniques[techniqueId]).not.toBe(before.techniques[techniqueId]);
        } else {
          expect(after.techniques[techniqueId]).toBe(before.techniques[techniqueId]);
        }
      }

      // And no orphan keys were invented on either side.
      expect(Object.keys(after.categories).sort()).toEqual([...CATEGORY_IDS].sort());
      expect(Object.keys(after.techniques)).toEqual([testCase.techniqueId]);
    });
  }

  it('G07 never bills to mathematics, logic or puzzle', () => {
    // The exact scenario called out in the Phase 4A brief.
    const before = createInitialAdaptiveProfile();
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'choice_reaction',
        level: 7,
        trials: playG07(7, 'no-bleed', 'choice_reaction'),
        adaptive: before,
      }),
    );

    expect(result.adaptive.categories.mathematics).toBe(before.categories.mathematics);
    expect(result.adaptive.categories.logic).toBe(before.categories.logic);
    expect(result.adaptive.categories.puzzle).toBe(before.categories.puzzle);

    for (const attempt of result.attempts) {
      expect(attempt.categoryId).toBe('speed');
      expect(attempt.techniqueId).toBe('reaction_time');
      expect(attempt.gameId).toBe('reaction_master');
    }
  });
});
/* ------------------------------------------------------------------ */
/* Durable logs & weakness buckets                                     */
/* ------------------------------------------------------------------ */

describe('Wave B durable logs', () => {
  it('writes one AttemptLog per trial with registry-resolved routing', () => {
    const trials = playG06(5, 'logs', 'color_word_conflict');
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'stroop_challenge',
        subType: 'color_word_conflict',
        level: 5,
        trials,
      }),
    );

    expect(result.attempts).toHaveLength(trials.length);

    for (const attempt of result.attempts) {
      expect(attempt.gameId).toBe('stroop_challenge');
      expect(attempt.subType).toBe('color_word_conflict');
      expect(attempt.level).toBe(5);
      expect(attempt.categoryId).toBe('attention');
      expect(attempt.techniqueId).toBe('stroop_test');
      expect(attempt.at).toBe(new Date(START_MS).toISOString());
      expect(attempt.latencyMs).toBeGreaterThanOrEqual(0);
      expect(typeof attempt.correct).toBe('boolean');
    }

    // Ids are deterministic and unique within the session.
    const ids = new Set(result.attempts.map((a) => a.id));
    expect(ids.size).toBe(result.attempts.length);
  });

  it('writes one SessionLog summarising the whole session', () => {
    const trials = playG07(4, 'session-log');
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'simple_reaction',
        level: 4,
        trials,
      }),
    );

    const session = result.session;
    const correct = trials.filter((t) => t.correct).length;

    expect(session.gameId).toBe('reaction_master');
    expect(session.categoryId).toBe('speed');
    expect(session.mode).toBe('practice_bot');
    expect(session.startedAt).toBe(new Date(START_MS).toISOString());
    expect(session.endedAt).toBe(new Date(END_MS).toISOString());
    expect(session.durationMs).toBe(END_MS - START_MS);
    expect(session.roundsPlayed).toBe(trials.length);
    expect(session.correct).toBe(correct);
    // Score defaults to the accuracy percentage when the caller omits it.
    expect(session.score).toBe(Math.round((correct / trials.length) * 100));
  });

  it('honours an explicit session score', () => {
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'dual_n_back',
        subType: 'dual_n_back',
        level: 3,
        trials: playG05(3, 'score'),
        score: 42,
      }),
    );

    expect(result.session.score).toBe(42);
  });

  it('files every attempt under `${gameId}::${subType}::L${level}`', () => {
    const trials = playG09(6, 'buckets');
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'visual_memory',
        subType: 'grid_recall',
        level: 6,
        trials,
      }),
    );

    const expectedKey = makeBucketKey('visual_memory', 'grid_recall', 6);
    expect(Object.keys(result.weakness)).toEqual([expectedKey]);
    expect(parseBucketKey(expectedKey)).toEqual({
      gameId: 'visual_memory',
      subType: 'grid_recall',
      level: 6,
    });

    const bucket = result.weakness[expectedKey];
    expect(bucket?.attempts).toBe(trials.length);
    expect(bucket?.correct).toBe(trials.filter((t) => t.correct).length);
    expect(bucket?.wrong).toBe(0);
  });

  it('accumulates into an existing weakness table without touching other buckets', () => {
    const existing = makeBucketKey('mental_math_arena', 'chain_sum', 2);
    const weakness: WeaknessTable = {
      [existing]: { attempts: 3, correct: 2, wrong: 1, totalLatencyMs: 9000 },
    };

    const result = recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'simple_reaction',
        level: 1,
        trials: playG07(1, 'accumulate'),
        weakness,
      }),
    );

    // The Wave A bucket is carried through untouched.
    expect(result.weakness[existing]).toBe(weakness[existing]);
    expect(Object.keys(result.weakness)).toHaveLength(2);
  });

  it('clamps a negative latency instead of poisoning the bucket', () => {
    const result = recordWaveBSession(
      makeRequest({
        gameId: 'dual_n_back',
        subType: 'dual_n_back',
        level: 1,
        trials: [
          { subType: 'dual_n_back', level: 1, correct: true, latencyMs: -5000 },
          { subType: 'dual_n_back', level: 1, correct: false, latencyMs: 100 },
        ],
      }),
    );

    for (const attempt of result.attempts) expect(attempt.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.attempts[0]?.latencyMs).toBe(0);

    const key = makeBucketKey('dual_n_back', 'dual_n_back', 1);
    expect(result.weakness[key]?.totalLatencyMs).toBe(100);
  });
});
/* ------------------------------------------------------------------ */
/* Mis-attribution is rejected, never silently mis-billed              */
/* ------------------------------------------------------------------ */

describe('Wave B mis-attribution guard', () => {
  const base = {
    gameId: 'reaction_master' as GameId,
    subType: 'simple_reaction' as SubType,
    level: 2,
    trials: playG07(2, 'guard'),
  };

  it('refuses a non-Wave-B game', () => {
    expect(() =>
      recordWaveBSession(makeRequest({ ...base, gameId: 'mental_math_arena' })),
    ).toThrow();
  });

  it('refuses a sub-type that belongs to a different game', () => {
    expect(() =>
      recordWaveBSession(makeRequest({ ...base, subType: 'dual_n_back' })),
    ).toThrow();
  });

  it('refuses a trial whose sub-type belongs to another game', () => {
    expect(() =>
      recordWaveBSession(
        makeRequest({
          ...base,
          trials: [{ subType: 'chain_sum', level: 2, correct: true, latencyMs: 10 }],
        }),
      ),
    ).toThrow();
  });

  it('accepts a correctly attributed session', () => {
    expect(() => recordWaveBSession(makeRequest(base))).not.toThrow();
  });
});

/* ------------------------------------------------------------------ */
/* XP & streak eligibility                                             */
/* ------------------------------------------------------------------ */

describe('Wave B XP and streak', () => {
  it('awards correct-trial XP plus the streak bonus on a first training day', () => {
    const correctCount = 7;
    const rewards = computeWaveBRewards({
      xp: 0,
      streak: createInitialStreakState(),
      dayKey: DAY_KEY,
      nowIso: NOW_ISO,
      correctCount,
    });

    expect(rewards.streakEligible).toBe(true);
    expect(rewards.streakResult.outcome).toBe('started');
    expect(rewards.streakResult.state.current).toBe(1);
    expect(rewards.streakXpGranted).toBe(streakXp(1));

    expect(rewards.xpBefore).toBe(0);
    expect(rewards.xpAfter).toBe(correctCount * XP_AWARDS.correct + streakXp(1));
    expect(rewards.xpGained).toBe(rewards.xpAfter);
    expect(rewards.levelBefore).toBe(levelForXp(0));
    expect(rewards.leveledUp).toBe(rewards.levelAfter > rewards.levelBefore);
  });

  it('does not double-count the streak on a second session the same day', () => {
    const streak = {
      ...createInitialStreakState(),
      current: 3,
      best: 3,
      lastActiveDate: DAY_KEY,
    };

    const rewards = computeWaveBRewards({
      xp: 100,
      streak,
      dayKey: DAY_KEY,
      nowIso: NOW_ISO,
      correctCount: 5,
    });

    expect(rewards.streakResult.outcome).toBe('noop');
    expect(rewards.streakEligible).toBe(false);
    expect(rewards.streakXpGranted).toBe(0);
    // Only the per-correct awards land.
    expect(rewards.xpAfter).toBe(100 + 5 * XP_AWARDS.correct);
  });

  it('advances the streak on the next calendar day', () => {
    const streak = {
      ...createInitialStreakState(),
      current: 3,
      best: 3,
      lastActiveDate: DAY_KEY,
    };

    const rewards = computeWaveBRewards({
      xp: 100,
      streak,
      dayKey: NEXT_DAY_KEY,
      nowIso: new Date(END_MS + 86_400_000).toISOString(),
      correctCount: 2,
    });

    expect(rewards.streakResult.outcome).toBe('advanced');
    expect(rewards.streakEligible).toBe(true);
    expect(rewards.streakResult.state.current).toBe(4);
    expect(rewards.xpAfter).toBe(100 + 2 * XP_AWARDS.correct + streakXp(4));
  });

  it('never awards negative XP and floors a garbage balance at zero', () => {
    const rewards = computeWaveBRewards({
      xp: -500,
      streak: createInitialStreakState(),
      dayKey: DAY_KEY,
      nowIso: NOW_ISO,
      correctCount: -3,
    });

    expect(rewards.xpBefore).toBe(0);
    expect(rewards.xpAfter).toBeGreaterThanOrEqual(0);
    expect(rewards.xpGained).toBeGreaterThanOrEqual(0);
  });
});
/* ------------------------------------------------------------------ */
/* Atomic settlement                                                   */
/* ------------------------------------------------------------------ */

describe('Wave B settlement', () => {
  it('writes economy, streak, adaptive and weakness', () => {
    const trials = playG05(4, 'settle');
    const ratings = createInitialRatingTable();

    const result = settleWaveBSession({
      ...makeRequest({
        gameId: 'dual_n_back',
        subType: 'dual_n_back',
        level: 4,
        trials,
      }),
      economy: { xp: 25, pi: 500 },
      ratings,
      streak: createInitialStreakState(),
    });

    expect(result.recording.attempts).toHaveLength(trials.length);
    expect(result.nextState.economy.xp).toBe(result.rewards.xpAfter);
    expect(result.nextState.economy.xp).toBeGreaterThan(25);
    expect(result.nextState.economy.pi).toBe(500);
    expect(result.nextState.streak.current).toBe(1);

    const key = makeBucketKey('dual_n_back', 'dual_n_back', 4);
    expect(result.nextState.weakness[key]?.attempts).toBe(trials.length);
    expect(getCategoryLevel(result.nextState.adaptive, 'memory')).toBeGreaterThanOrEqual(1);
  });

  it('CARRIES THE RATING TABLE THROUGH BY REFERENCE - Wave B has no opponent', () => {
    const ratings = createInitialRatingTable();

    const result = settleWaveBSession({
      ...makeRequest({
        gameId: 'dual_n_back',
        subType: 'dual_n_back',
        level: 4,
        trials: playG05(4, 'ratings'),
      }),
      economy: { xp: 0, pi: 0 },
      ratings,
      streak: createInitialStreakState(),
    });

    // Single-player training can never move the ladder.
    expect(result.nextState.ratings).toBe(ratings);
    for (const categoryId of CATEGORY_IDS) {
      expect(result.nextState.ratings[categoryId]).toBe(ratings[categoryId]);
    }
  });

  it('does not mutate the caller’s inputs', () => {
    const adaptive = createInitialAdaptiveProfile();
    const streak = createInitialStreakState();
    const ratings = createInitialRatingTable();

    settleWaveBSession({
      ...makeRequest({
        gameId: 'stroop_challenge',
        subType: 'selective_probe',
        level: 3,
        trials: playG06(3, 'settle-immutable', 'selective_probe'),
        adaptive,
      }),
      economy: { xp: 0, pi: 0 },
      ratings,
      streak,
    });

    expect(getCategoryLevel(adaptive, 'attention')).toBe(1);
    expect(adaptive.categories.attention.attempts).toBe(0);
    expect(adaptive.techniques.selective_attention).toBeUndefined();
    expect(streak.current).toBe(0);
    expect(streak.lastActiveDate).toBeNull();
    expect(ratings.attention.rating).toBe(DEFAULT_RATING);
  });
});

/* ------------------------------------------------------------------ */
/* Engine output -> trial records                                      */
/* ------------------------------------------------------------------ */

describe('attachSessionIdentity', () => {
  it('stamps sub-type and level onto engine outcome rows', () => {
    const records = attachSessionIdentity(
      [
        { correct: true, latencyMs: 100 },
        { correct: false, latencyMs: 200 },
      ],
      'grid_recall',
      7,
    );

    expect(records).toEqual([
      { subType: 'grid_recall', level: 7, correct: true, latencyMs: 100 },
      { subType: 'grid_recall', level: 7, correct: false, latencyMs: 200 },
    ]);
  });

  it('clamps a negative latency', () => {
    const records = attachSessionIdentity([{ correct: true, latencyMs: -42 }], 'shape_recall', 1);
    expect(records[0]?.latencyMs).toBe(0);
  });

  it('maps an empty engine output to an empty record list', () => {
    expect(attachSessionIdentity([], 'dual_n_back', 1)).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Dashboard metrics populate from Wave B alone                        */
/* ------------------------------------------------------------------ */

describe('Wave B dashboard metrics', () => {
  const results = [
    recordWaveBSession(
      makeRequest({
        gameId: 'dual_n_back',
        subType: 'dual_n_back',
        level: 5,
        trials: playG05(5, 'metric-g05'),
      }),
    ),
    recordWaveBSession(
      makeRequest({
        gameId: 'stroop_challenge',
        subType: 'color_word_conflict',
        level: 5,
        trials: playG06(5, 'metric-g06a', 'color_word_conflict'),
      }),
    ),
    recordWaveBSession(
      makeRequest({
        gameId: 'stroop_challenge',
        subType: 'selective_probe',
        level: 5,
        trials: playG06(5, 'metric-g06b', 'selective_probe'),
      }),
    ),
    recordWaveBSession(
      makeRequest({
        gameId: 'reaction_master',
        subType: 'simple_reaction',
        level: 5,
        trials: playG07(5, 'metric-g07', 'simple_reaction'),
      }),
    ),
    recordWaveBSession(
      makeRequest({
        gameId: 'visual_memory',
        subType: 'shape_recall',
        level: 6,
        trials: playG09(6, 'metric-g09a', 'shape_recall'),
      }),
    ),
    recordWaveBSession(
      makeRequest({
        gameId: 'visual_memory',
        subType: 'grid_recall',
        level: 6,
        trials: playG09Session(6, 8, 'grid_recall'),
      }),
    ),
  ];

  const attempts = results.flatMap((r) => [...r.attempts]);
  const sessions = results.map((r) => r.session);

  it('produces a real sample from the four Wave B games', () => {
    expect(attempts.length).toBeGreaterThan(30);
    expect(sessions).toHaveLength(6);

    // Every attempt is internally consistent: game, sub-type and category agree.
    for (const attempt of attempts) {
      expect(WAVE_B_GAME_IDS).toContain(attempt.gameId);
      expect(isWaveBSubType(attempt.subType)).toBe(true);
      expect(attempt.categoryId).toBe(waveBCategoryForGame(attempt.gameId));
      expect(attempt.latencyMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('populates working memory, processing speed, attention and spatial', () => {
    const metrics = computeDashboardMetrics({ attempts, sessions, dayKey: DAY_KEY });

    // G05 (dual_n_back) + G09 grid_recall (sequence_recall)
    expect(metrics.workingMemoryScore.sampleCount).toBeGreaterThan(0);
    expect(metrics.workingMemoryScore.value).toBeGreaterThan(0);

    // G07 (speed category / reaction_time)
    expect(metrics.processingSpeed.sampleCount).toBeGreaterThan(0);
    expect(metrics.processingSpeed.value).toBeGreaterThan(0);

    // G06 (attention category / stroop_test + selective_attention)
    expect(metrics.attentionPerformance.sampleCount).toBeGreaterThan(0);
    expect(metrics.attentionPerformance.value).toBeGreaterThan(0);

    // G09 shape_recall (mental_visualization)
    expect(metrics.spatialReasoningPerformance.sampleCount).toBeGreaterThan(0);
    expect(metrics.spatialReasoningPerformance.value).toBeGreaterThan(0);

    // A perfect player on every game lands at or near the top of the scale.
    expect(metrics.workingMemoryScore.value).toBeLessThanOrEqual(100);
    expect(metrics.attentionPerformance.value).toBeLessThanOrEqual(100);
  });

  it('leaves the metrics of games that were NOT played completely empty', () => {
    const metrics = computeDashboardMetrics({ attempts, sessions, dayKey: DAY_KEY });

    // No G01 -> mathematics stays at zero with no samples.
    expect(metrics.mathematicalAccuracy.sampleCount).toBe(0);
    expect(metrics.mathematicalAccuracy.value).toBe(0);

    // No G03 -> logic stays at zero.
    expect(metrics.logicalReasoningAccuracy.sampleCount).toBe(0);
    expect(metrics.logicalReasoningAccuracy.value).toBe(0);

    // No G10 -> cognitive flexibility stays at zero.
    expect(metrics.cognitiveFlexibility.sampleCount).toBe(0);
    expect(metrics.cognitiveFlexibility.value).toBe(0);
  });

  it('reports the daily training duration from the Wave B sessions', () => {
    const metrics = computeDashboardMetrics({ attempts, sessions, dayKey: DAY_KEY });

    expect(metrics.dailyTrainingDurationSec.sampleCount).toBe(sessions.length);
    expect(metrics.dailyTrainingDurationSec.value).toBe(
      Math.round((sessions.length * (END_MS - START_MS)) / 1000),
    );
    expect(metrics.dailyTrainingDurationSec.unit).toBe('seconds');
  });

  it('ignores sessions recorded on a different day', () => {
    const metrics = computeDashboardMetrics({
      attempts,
      sessions,
      dayKey: '1999-01-01',
    });

    expect(metrics.dailyTrainingDurationSec.sampleCount).toBe(0);
    expect(metrics.dailyTrainingDurationSec.value).toBe(0);
  });
});
/* __APPEND__ */