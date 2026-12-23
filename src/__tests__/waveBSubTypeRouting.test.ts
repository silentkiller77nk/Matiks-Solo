/**
 * Wave B UI -> store helper -> domain settlement routing proof.
 *
 * The React boards hold presentation state only. The exact selected sub-type
 * must travel intact through the settlement fold (`applyWaveBSessionToSaveData`,
 * the pure helper behind `useAppStore.commitWaveBSession`) so that:
 *
 *   G05 dual_n_back      -> memory    + dual_n_back
 *   G06 color_word_conflict -> attention + stroop_test
 *   G06 selective_probe  -> attention + selective_attention
 *   G07 simple/choice    -> speed     + reaction_time
 *   G09 shape_recall     -> memory    + mental_visualization  (spatial metric!)
 *   G09 grid_recall      -> memory    + sequence_recall       (working-memory metric!)
 *
 * The rating table is carried through BY REFERENCE: Wave B solo sessions can
 * never move the Elo ladder, and the persisted document must prove it.
 */

import { describe, expect, it } from 'vitest';

import {
  attachSessionIdentity,
  correctAnswerForTrial,
  createDualNBackPlan,
  createReactionPlan,
  createReactionState,
  createStroopSessionPlan,
  createVisualMemoryPlan,
  dualNBackTrialRecords,
  evaluateDualNBack,
  evaluateStroop,
  evaluateVisualMemory,
  isNumberMatch,
  isPositionMatch,
  reactionReducer,
  reactionTrialRecords,
  settleWaveBSession,
  stroopTrialRecords,
  visualMemoryTrialRecords,
} from '../domain/waveB';
import type { ReactionAction, ReactionState, WaveBTrialRecord } from '../domain/waveB';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import { createInitialRatingTable } from '../domain/elo';
import { computeDashboardMetrics } from '../domain/metrics';
import { createInitialStreakState, toLocalDateKey } from '../domain/streak';
import { CATEGORY_IDS } from '../domain/types';
import type { GameId, SubType } from '../domain/types';
import { STORAGE_KEY, createLocalStore, createMemoryStorage } from '../storage/localStore';
import { createEmptySaveData } from '../storage/schema';
import type { MatiksSaveDataV2 } from '../storage/schema';
import { createSidecarStore } from '../storage/sidecar';
import { applyWaveBSessionToSaveData } from '../state/waveBSettlement';

/* ------------------------------------------------------------------ */
/* Fixtures & real-engine play helpers                                 */
/* ------------------------------------------------------------------ */

const START_MS = 1_770_000_000_000;
const END_MS = START_MS + 90_000;
const NOW_ISO = new Date(END_MS).toISOString();
const DAY_KEY = toLocalDateKey(new Date(START_MS));

function freshData(): MatiksSaveDataV2 {
  return createEmptySaveData(NOW_ISO);
}

function mustReaction(state: ReactionState, action: ReactionAction): ReactionState {
  const result = reactionReducer(state, action);
  if (!result.ok) throw new Error(`reaction reducer rejected ${action.type}: ${result.message}`);
  return result.state;
}

function playG05(level: number, seed: string): readonly WaveBTrialRecord[] {
  const plan = createDualNBackPlan({ seed, level });
  const responses = plan.steps.map((_, index) => ({
    posPressed: isPositionMatch(plan, index),
    numPressed: isNumberMatch(plan, index),
    latencyMs: 480,
  }));
  const evaluation = evaluateDualNBack({ plan, responses });
  return attachSessionIdentity(dualNBackTrialRecords(evaluation), 'dual_n_back', level);
}

function playG06(
  level: number,
  seed: string,
  subType: 'color_word_conflict' | 'selective_probe',
): readonly WaveBTrialRecord[] {
  const plan = createStroopSessionPlan({ seed, level, subType });
  const responses = plan.trials.map((trial) => ({
    answer: correctAnswerForTrial(trial),
    latencyMs: subType === 'color_word_conflict' ? 780 : 620,
  }));
  const evaluation = evaluateStroop({ plan, responses });
  return attachSessionIdentity(stroopTrialRecords(evaluation), subType, level);
}

function playG07(
  level: number,
  seed: string,
  subType: 'simple_reaction' | 'choice_reaction',
): readonly WaveBTrialRecord[] {
  const plan = createReactionPlan({ seed, level, subType });
  let state = mustReaction(createReactionState(plan), { type: 'START', nowMs: 0 });

  plan.trials.forEach((trial) => {
    if (trial.stimulusKind === 'go') {
      state = mustReaction(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 280 });
    } else {
      state = mustReaction(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
    }
    state = mustReaction(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 });
  });

  return attachSessionIdentity(reactionTrialRecords(state), subType, level);
}

function playG09(
  level: number,
  seed: string,
  subType: 'shape_recall' | 'grid_recall',
): readonly WaveBTrialRecord[] {
  const plan = createVisualMemoryPlan({ seed, level, subType });
  const evaluation = evaluateVisualMemory({
    plan,
    recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs - 200 },
  });
  return attachSessionIdentity(visualMemoryTrialRecords(evaluation), subType, level);
}

interface CommitCase {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: number;
  readonly trials: readonly WaveBTrialRecord[];
  readonly score?: number;
}

/** The exact fold `useAppStore.commitWaveBSession` applies before persisting. */
function commit(prev: MatiksSaveDataV2, input: CommitCase) {
  return applyWaveBSessionToSaveData(prev, {
    gameId: input.gameId,
    subType: input.subType,
    level: input.level,
    startedAtMs: START_MS,
    endedAtMs: END_MS,
    dayKey: DAY_KEY,
    trials: input.trials,
    score: input.score,
  });
}

function metricsFor(data: MatiksSaveDataV2) {
  return computeDashboardMetrics({
    attempts: data.logs.attempts,
    sessions: data.logs.sessions,
    dayKey: DAY_KEY,
  });
}

/* ------------------------------------------------------------------ */
/* Exact sub-type routing through the UI settlement fold               */
/* ------------------------------------------------------------------ */

describe('Wave B sub-type routing through the settlement fold', () => {
  it('G09 shape_recall -> memory + mental_visualization, populates Spatial Reasoning (not Working Memory)', () => {
    const before = freshData();
    const trials = playG09(6, 'route-shape', 'shape_recall');
    expect(trials.length).toBeGreaterThan(0);

    const applied = commit(before, {
      gameId: 'visual_memory',
      subType: 'shape_recall',
      level: 6,
      trials,
    });

    expect(applied.info.categoryId).toBe('memory');
    expect(applied.info.techniqueId).toBe('mental_visualization');
    expect(applied.info.attemptsCount).toBe(trials.length);

    // Only the owning category / technique slice changed.
    expect(applied.next.adaptive.categories.memory).not.toBe(before.adaptive.categories.memory);
    expect(applied.next.adaptive.categories.logic).toBe(before.adaptive.categories.logic);
    expect(applied.next.adaptive.categories.puzzle).toBe(before.adaptive.categories.puzzle);
    expect(applied.next.adaptive.techniques.mental_visualization).toBeDefined();
    expect(applied.next.adaptive.techniques.sequence_recall).toBeUndefined();
    expect(applied.next.adaptive.techniques.dual_n_back).toBeUndefined();

    // Durable logs carry the exact sub-type all the way through.
    expect(applied.next.logs.attempts).toHaveLength(trials.length);
    expect(
      applied.next.logs.attempts.every(
        (attempt) =>
          attempt.gameId === 'visual_memory' &&
          attempt.subType === 'shape_recall' &&
          attempt.categoryId === 'memory' &&
          attempt.techniqueId === 'mental_visualization',
      ),
    ).toBe(true);

    // Dashboard: feeds Spatial Reasoning, NOT Working Memory.
    const metrics = metricsFor(applied.next);
    expect(metrics.spatialReasoningPerformance.sampleCount).toBe(trials.length);
    expect(metrics.spatialReasoningPerformance.value).toBeGreaterThan(0);
    expect(metrics.workingMemoryScore.sampleCount).toBe(0);
    expect(metrics.attentionPerformance.sampleCount).toBe(0);
    expect(metrics.processingSpeed.sampleCount).toBe(0);
    expect(metrics.cognitiveFlexibility.sampleCount).toBe(0);
  });

  it('G09 grid_recall -> memory + sequence_recall, populates Working Memory (not Spatial)', () => {
    const before = freshData();
    const trials = playG09(6, 'route-grid', 'grid_recall');
    expect(trials.length).toBeGreaterThan(0);

    const applied = commit(before, {
      gameId: 'visual_memory',
      subType: 'grid_recall',
      level: 6,
      trials,
    });

    expect(applied.info.categoryId).toBe('memory');
    expect(applied.info.techniqueId).toBe('sequence_recall');
    expect(applied.next.adaptive.categories.memory.attempts).toBe(trials.length);
    expect(applied.next.adaptive.techniques.sequence_recall.attempts).toBe(trials.length);
    expect(applied.next.adaptive.techniques.mental_visualization).toBeUndefined();
    expect(
      applied.next.logs.attempts.every(
        (attempt) =>
          attempt.subType === 'grid_recall' &&
          attempt.categoryId === 'memory' &&
          attempt.techniqueId === 'sequence_recall',
      ),
    ).toBe(true);

    const metrics = metricsFor(applied.next);
    expect(metrics.workingMemoryScore.sampleCount).toBe(trials.length);
    expect(metrics.workingMemoryScore.value).toBeGreaterThan(0);
    expect(metrics.spatialReasoningPerformance.sampleCount).toBe(0);
  });

  it('G06 selective_probe -> attention + selective_attention, populates Attention', () => {
    const before = freshData();
    const trials = playG06(5, 'route-probe', 'selective_probe');
    expect(trials.length).toBeGreaterThan(0);

    const applied = commit(before, {
      gameId: 'stroop_challenge',
      subType: 'selective_probe',
      level: 5,
      trials,
    });

    expect(applied.info.categoryId).toBe('attention');
    expect(applied.info.techniqueId).toBe('selective_attention');
    expect(applied.next.adaptive.techniques.selective_attention).toBeDefined();
    // Must not be mis-billed to the pure Stroop technique.
    expect(applied.next.adaptive.techniques.stroop_test).toBeUndefined();
    expect(applied.next.adaptive.techniques.dual_n_back).toBeUndefined();
    expect(applied.next.adaptive.categories.memory).toBe(before.adaptive.categories.memory);
    expect(
      applied.next.logs.attempts.every(
        (attempt) =>
          attempt.gameId === 'stroop_challenge' &&
          attempt.subType === 'selective_probe' &&
          attempt.categoryId === 'attention' &&
          attempt.techniqueId === 'selective_attention',
      ),
    ).toBe(true);

    const metrics = metricsFor(applied.next);
    expect(metrics.attentionPerformance.sampleCount).toBe(trials.length);
    expect(metrics.attentionPerformance.value).toBeGreaterThan(0);
    expect(metrics.workingMemoryScore.sampleCount).toBe(0);
    expect(metrics.spatialReasoningPerformance.sampleCount).toBe(0);
  });

  it('G06 color_word_conflict -> attention + stroop_test (distinct from selective_probe)', () => {
    const trials = playG06(5, 'route-conflict', 'color_word_conflict');
    const applied = commit(freshData(), {
      gameId: 'stroop_challenge',
      subType: 'color_word_conflict',
      level: 5,
      trials,
    });

    expect(applied.info.categoryId).toBe('attention');
    expect(applied.info.techniqueId).toBe('stroop_test');
    expect(applied.next.adaptive.techniques.stroop_test).toBeDefined();
    expect(applied.next.adaptive.techniques.selective_attention).toBeUndefined();
    expect(metricsFor(applied.next).attentionPerformance.sampleCount).toBe(trials.length);
  });

  it('G07 choice_reaction -> speed + reaction_time, populates Processing Speed', () => {
    const before = freshData();
    const trials = playG07(5, 'route-choice', 'choice_reaction');
    expect(trials.length).toBeGreaterThan(0);

    const applied = commit(before, {
      gameId: 'reaction_master',
      subType: 'choice_reaction',
      level: 5,
      trials,
    });

    expect(applied.info.categoryId).toBe('speed');
    expect(applied.info.techniqueId).toBe('reaction_time');
    expect(applied.next.adaptive.techniques.reaction_time).toBeDefined();
    expect(applied.next.adaptive.categories.mathematics).toBe(before.adaptive.categories.mathematics);
    expect(applied.next.adaptive.categories.logic).toBe(before.adaptive.categories.logic);
    expect(applied.next.adaptive.categories.puzzle).toBe(before.adaptive.categories.puzzle);
    expect(applied.next.adaptive.categories.memory).toBe(before.adaptive.categories.memory);
    expect(applied.next.adaptive.categories.attention).toBe(before.adaptive.categories.attention);
    expect(
      applied.next.logs.attempts.every(
        (attempt) =>
          attempt.gameId === 'reaction_master' &&
          attempt.subType === 'choice_reaction' &&
          attempt.categoryId === 'speed' &&
          attempt.techniqueId === 'reaction_time',
      ),
    ).toBe(true);

    const metrics = metricsFor(applied.next);
    expect(metrics.processingSpeed.sampleCount).toBe(trials.length);
    expect(metrics.processingSpeed.value).toBeGreaterThan(0);
    expect(metrics.workingMemoryScore.sampleCount).toBe(0);
    expect(metrics.attentionPerformance.sampleCount).toBe(0);
    expect(metrics.cognitiveFlexibility.sampleCount).toBe(0);
  });

  it('G05 dual_n_back -> memory + dual_n_back, populates Working Memory', () => {
    const trials = playG05(4, 'route-nback');
    const applied = commit(freshData(), {
      gameId: 'dual_n_back',
      subType: 'dual_n_back',
      level: 4,
      trials,
    });

    expect(applied.info.categoryId).toBe('memory');
    expect(applied.info.techniqueId).toBe('dual_n_back');
    expect(applied.next.adaptive.techniques.dual_n_back).toBeDefined();
    expect(metricsFor(applied.next).workingMemoryScore.sampleCount).toBe(trials.length);
  });
});

/* ------------------------------------------------------------------ */
/* Elo untouched by reference + persistence round trip                 */
/* ------------------------------------------------------------------ */

describe('Wave B solo sessions never move Elo', () => {
  it('applyWaveBSessionToSaveData carries ratings by reference and LocalStore round-trips it', () => {
    const before = freshData();
    const ratingsRef = before.ratings;
    const trials = playG09(6, 'elo-ref', 'shape_recall');

    const applied = commit(before, {
      gameId: 'visual_memory',
      subType: 'shape_recall',
      level: 6,
      trials,
    });

    expect(applied.next.ratings).toBe(ratingsRef);
    for (const categoryId of CATEGORY_IDS) {
      expect(applied.next.ratings[categoryId]).toBe(ratingsRef[categoryId]);
    }

    const storage = createMemoryStorage();
    const local = createLocalStore({ storage, now: () => NOW_ISO });
    expect(local.save(applied.next).ok).toBe(true);
    expect(storage.getItem(STORAGE_KEY)).toBeTruthy();

    const reloaded = local.load();
    expect(reloaded.status).toBe('loaded');
    expect(reloaded.data.ratings).toEqual(before.ratings);
    expect(reloaded.data.logs.attempts).toHaveLength(trials.length);
    expect(reloaded.data.logs.sessions).toHaveLength(1);

    const metrics = metricsFor(reloaded.data);
    expect(metrics.spatialReasoningPerformance.sampleCount).toBe(trials.length);
    expect(metrics.workingMemoryScore.sampleCount).toBe(0);
  });

  it('settleWaveBSession directly passes ratings through by reference with mode practice_bot', () => {
    const ratings = createInitialRatingTable();
    const trials = playG07(4, 'direct-settle', 'choice_reaction');

    const result = settleWaveBSession({
      gameId: 'reaction_master',
      subType: 'choice_reaction',
      level: 4,
      mode: 'practice_bot',
      startedAtMs: START_MS,
      endedAtMs: END_MS,
      dayKey: DAY_KEY,
      trials,
      adaptive: createInitialAdaptiveProfile(),
      weakness: {},
      economy: { xp: 0, pi: 0 },
      ratings,
      streak: createInitialStreakState(),
    });

    expect(result.nextState.ratings).toBe(ratings);
    for (const categoryId of CATEGORY_IDS) {
      expect(result.nextState.ratings[categoryId]).toBe(ratings[categoryId]);
    }
    expect(result.recording.categoryId).toBe('speed');
    expect(result.recording.techniqueId).toBe('reaction_time');
    expect(result.recording.attempts.every((a) => a.subType === 'choice_reaction')).toBe(true);
    expect(result.recording.session.mode).toBe('practice_bot');
    expect(result.rewards.xpGained).toBeGreaterThan(0);
  });

  it('rejects a mis-attributed game/sub-type instead of silently mis-billing it', () => {
    const prev = freshData();
    const trials = playG09(5, 'mismatch', 'shape_recall');

    // Sub-type belongs to another game.
    expect(() =>
      commit(prev, { gameId: 'reaction_master', subType: 'choice_reaction', level: 5, trials }),
    ).toThrow();

    // Game id is not even Wave B.
    expect(() =>
      commit(prev, { gameId: 'mental_math_arena', subType: 'chain_sum', level: 2, trials }),
    ).toThrow();

    // The original document is untouched after rejected calls.
    expect(prev.logs.attempts).toHaveLength(0);
    expect(prev.logs.sessions).toHaveLength(0);
  });
});

/* ------------------------------------------------------------------ */
/* Daily challenge opt-in preference (sidecar, additive)               */
/* ------------------------------------------------------------------ */

describe('Daily Challenge Wave B opt-in preference', () => {
  it('defaults off and persists the toggle in the sidecar without touching the v2 save', () => {
    const storage = createMemoryStorage();
    const sidecar = createSidecarStore({ storage });

    expect(sidecar.load().includeWaveBInDaily).toBe(false);
    sidecar.setIncludeWaveBInDaily(true);
    expect(sidecar.load().includeWaveBInDaily).toBe(true);
    sidecar.setIncludeWaveBInDaily(false);
    expect(sidecar.load().includeWaveBInDaily).toBe(false);
    // No v2 save document is written by a UI telemetry preference.
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
  });
});
