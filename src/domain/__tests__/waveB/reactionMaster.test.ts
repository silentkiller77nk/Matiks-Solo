/**
 * G07 `reaction_master` engine tests.
 *
 * Two things are under test here beyond ordinary correctness:
 *
 *   1. The state machine. Every phase transition, every rejection, and the
 *      lazy WAITING -> STIMULUS promotion that keeps a late-graded tap honest
 *      when the UI forgot to dispatch SHOW_STIMULUS.
 *   2. That mindless tapping FAILS. On a `choice_reaction` plan, hammering the
 *      button must produce commission errors and a low accuracy, never a high
 *      score — otherwise the sub-type would reward the exact behaviour it
 *      exists to punish.
 *
 * All timestamps are explicit `nowMs` values; nothing reads a clock.
 */

import { describe, expect, it } from 'vitest';

import {
  ANTICIPATION_FLOOR_MS,
  FOREPERIOD_MAX_MS,
  FOREPERIOD_MIN_MS,
  MAX_REACTION_TRIALS,
  MIN_REACTION_TRIALS,
  NO_GO_RATIO_AT_L1,
  NO_GO_RATIO_AT_L10,
  REACTION_CATEGORY_ID,
  REACTION_EVENT_KINDS,
  REACTION_GAME_ID,
  REACTION_GONOGO_MIN_LEVEL,
  REACTION_PHASES,
  REACTION_SUB_TYPES,
  REACTION_TECHNIQUE_FOR_SUB_TYPE,
  REACTION_TECHNIQUE_ID,
  REACTION_TRANSITIONS,
  RESPONSE_WINDOW_MS,
  canReactionTransition,
  createReactionPlan,
  createReactionState,
  defaultReactionSubTypeForLevel,
  foreperiodBoundsForLevel,
  noGoCountFor,
  noGoRatioForLevel,
  reactionReducer,
  reactionTrialCountForLevel,
  reactionTrialRecords,
  summarizeReaction,
} from '../../waveB/reactionMaster';
import type {
  ReactionResult,
  ReactionSessionPlan,
  ReactionState,
} from '../../waveB/reactionMaster';
import {
  getCategoryForSubType,
  getGame,
  getSubType,
  getTechniqueIdForSubType,
} from '../../registry';
import { SUB_TYPE_IDS, TECHNIQUE_IDS } from '../../types';
/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const SEEDS = ['r1', 'r2', 'r3', 'r4', 42, 'go-nogo'] as const;

/** Unwrap a reducer result, throwing on a rejection the test did not expect. */
function mustOk(result: ReactionResult): ReactionState {
  if (!result.ok) throw new Error(`Unexpected rejection: ${result.reason} - ${result.message}`);
  return result.state;
}

function dispatch(
  state: ReactionState,
  action: Parameters<typeof reactionReducer>[1],
): ReactionState {
  return mustOk(reactionReducer(state, action));
}

/**
 * Drive a whole session, tapping `tapOffsetMs` after every stimulus onset.
 *
 * A small offset produces `anticipatory` events on Go trials; a comfortable one
 * produces `valid_hit` on Go and `commission_error` on No-Go.
 */
function driveSession(
  plan: ReactionSessionPlan,
  tapOffsetMs: number,
  startAtMs = 0,
): ReactionState {
  let state = dispatch(createReactionState(plan), { type: 'START', nowMs: startAtMs });

  for (let i = 0; i < plan.trialCount; i += 1) {
    const trial = plan.trials[i];
    if (!trial) break;

    const tapAtMs = trial.stimulusAtMs + tapOffsetMs;
    state = dispatch(state, { type: 'TAP', nowMs: tapAtMs });
    state = dispatch(state, { type: 'ADVANCE', nowMs: tapAtMs + 100 });
  }

  return state;
}

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

describe('G07 identity', () => {
  it('is wired to the real registry game, category and technique', () => {
    expect(REACTION_GAME_ID).toBe('reaction_master');
    expect(REACTION_CATEGORY_ID).toBe('speed');
    expect(REACTION_TECHNIQUE_ID).toBe('reaction_time');

    expect(getGame('reaction_master').id).toBe(REACTION_GAME_ID);
    expect(getGame('reaction_master').primaryCategory).toBe(REACTION_CATEGORY_ID);
    expect(getGame('reaction_master').code).toBe('G07');
    expect(getGame('reaction_master').techniques).toEqual(['reaction_time']);
  });

  it('maps both sub-types to `reaction_time` and to real registry sub-types', () => {
    expect(REACTION_SUB_TYPES).toEqual(['simple_reaction', 'choice_reaction']);

    for (const subType of REACTION_SUB_TYPES) {
      expect(SUB_TYPE_IDS).toContain(subType);
      expect(getSubType(subType).gameId).toBe(REACTION_GAME_ID);
      expect(getTechniqueIdForSubType(subType)).toBe(REACTION_TECHNIQUE_FOR_SUB_TYPE[subType]);
      expect(getCategoryForSubType(subType)).toBe(REACTION_CATEGORY_ID);
    }

    expect(REACTION_TECHNIQUE_FOR_SUB_TYPE.simple_reaction).toBe('reaction_time');
    expect(REACTION_TECHNIQUE_FOR_SUB_TYPE.choice_reaction).toBe('reaction_time');
  });

  it('the Go/No-Go sub-type is the registry key `choice_reaction`', () => {
    // Reconciled in Phase 4A: the registry declares `choice_reaction`, not a
    // `go_nogo` key. Wave B maps Go/No-Go onto the real registry id.
    expect(SUB_TYPE_IDS).toContain('choice_reaction');
    expect(SUB_TYPE_IDS).not.toContain('go_nogo');
    expect(TECHNIQUE_IDS).toContain('reaction_time');
  });

  it('reaction_time belongs to G07 alone', () => {
    expect(getGame('reaction_master').techniques).toEqual(['reaction_time']);
  });
});
/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

describe('G07 difficulty scaling', () => {
  it('keeps every foreperiod window safely inside 1200..4500ms', () => {
    for (const level of [...LEVELS, -3, 0, 99]) {
      const bounds = foreperiodBoundsForLevel(level);

      expect(bounds.min).toBeGreaterThanOrEqual(FOREPERIOD_MIN_MS);
      expect(bounds.max).toBeLessThanOrEqual(FOREPERIOD_MAX_MS);
      expect(bounds.min).toBeLessThan(bounds.max);
    }
  });

  it('widens the window as level rises, so timing gets harder to predict', () => {
    const l1 = foreperiodBoundsForLevel(1);
    const l10 = foreperiodBoundsForLevel(10);

    expect(l1.min).toBe(FOREPERIOD_MIN_MS);
    expect(l10.max).toBe(FOREPERIOD_MAX_MS);
    expect(l10.min).toBeGreaterThan(l1.min);
    expect(l10.max - l10.min).toBeGreaterThan(l1.max - l1.min);
  });

  it('scales trial count inside 10..24', () => {
    for (const level of LEVELS) {
      const count = reactionTrialCountForLevel(level);
      expect(count).toBeGreaterThanOrEqual(MIN_REACTION_TRIALS);
      expect(count).toBeLessThanOrEqual(MAX_REACTION_TRIALS);
    }

    expect(reactionTrialCountForLevel(1)).toBe(MIN_REACTION_TRIALS);
    expect(reactionTrialCountForLevel(10)).toBe(MAX_REACTION_TRIALS);
  });

  it('defaults to simple reaction below L5 and Go/No-Go from L5 up', () => {
    for (let level = 1; level < REACTION_GONOGO_MIN_LEVEL; level += 1) {
      expect(defaultReactionSubTypeForLevel(level)).toBe('simple_reaction');
    }
    for (let level = REACTION_GONOGO_MIN_LEVEL; level <= 10; level += 1) {
      expect(defaultReactionSubTypeForLevel(level)).toBe('choice_reaction');
    }
  });

  it('has a zero No-Go ratio for simple reaction', () => {
    for (const level of LEVELS) {
      expect(noGoRatioForLevel(level, 'simple_reaction')).toBe(0);
      expect(noGoCountFor(20, level, 'simple_reaction')).toBe(0);
    }
  });

  it('scales the No-Go ratio from 15% to 40% for Go/No-Go', () => {
    expect(noGoRatioForLevel(1, 'choice_reaction')).toBeCloseTo(NO_GO_RATIO_AT_L1, 10);
    expect(noGoRatioForLevel(10, 'choice_reaction')).toBeCloseTo(NO_GO_RATIO_AT_L10, 10);

    for (const level of LEVELS) {
      const ratio = noGoRatioForLevel(level, 'choice_reaction');
      expect(ratio).toBeGreaterThanOrEqual(NO_GO_RATIO_AT_L1 - 1e-9);
      expect(ratio).toBeLessThanOrEqual(NO_GO_RATIO_AT_L10 + 1e-9);
    }
  });
});
/* ------------------------------------------------------------------ */
/* Plan generation                                                     */
/* ------------------------------------------------------------------ */

describe('G07 plan generation', () => {
  it('is deterministic for a given seed, level and sub-type', () => {
    const a = createReactionPlan({ seed: 'rx', level: 6 });
    const b = createReactionPlan({ seed: 'rx', level: 6 });

    expect(a.trials).toEqual(b.trials);
    expect(a.goCount).toBe(b.goCount);
    expect(a.nogoCount).toBe(b.nogoCount);
  });

  it('diverges for different seeds', () => {
    const a = createReactionPlan({ seed: 'alpha', level: 6 });
    const b = createReactionPlan({ seed: 'beta', level: 6 });
    expect(a.trials).not.toEqual(b.trials);
  });

  it('stamps the registry identity onto every plan', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createReactionPlan({ seed, level });

        expect(plan.gameId).toBe(REACTION_GAME_ID);
        expect(plan.categoryId).toBe(REACTION_CATEGORY_ID);
        expect(plan.techniqueId).toBe(REACTION_TECHNIQUE_ID);
        expect(plan.subType).toBe(defaultReactionSubTypeForLevel(level));
      }
    }
  });

  it('emits trialCount trials with cumulative, in-bounds foreperiods', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createReactionPlan({ seed, level });
        const bounds = foreperiodBoundsForLevel(level);

        expect(plan.trialCount).toBe(reactionTrialCountForLevel(level));
        expect(plan.trials).toHaveLength(plan.trialCount);

        let expectedOnset = 0;
        plan.trials.forEach((trial, index) => {
          expect(trial.index).toBe(index);
          expect(trial.foreperiodMs).toBeGreaterThanOrEqual(bounds.min);
          expect(trial.foreperiodMs).toBeLessThanOrEqual(bounds.max);

          expectedOnset += trial.foreperiodMs;
          expect(trial.stimulusAtMs).toBe(expectedOnset);
          expect(trial.responseDeadlineMs).toBe(expectedOnset + RESPONSE_WINDOW_MS);
        });
      }
    }
  });

  it('places No-Go trials by EXACT count', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const subType = defaultReactionSubTypeForLevel(level);
        const plan = createReactionPlan({ seed, level, subType });

        const expected = noGoCountFor(plan.trialCount, level, subType);
        const actual = plan.trials.filter((t) => t.stimulusKind === 'nogo').length;

        expect(actual).toBe(expected);
        expect(plan.nogoCount).toBe(expected);
        expect(plan.goCount).toBe(plan.trialCount - expected);
        expect(plan.realizedNoGoRatio).toBeCloseTo(expected / plan.trialCount, 10);
      }
    }
  });

  it('never mixes a No-Go into a simple_reaction block', () => {
    for (const level of LEVELS) {
      const plan = createReactionPlan({ seed: 'simple', level, subType: 'simple_reaction' });
      expect(plan.trials.every((t) => t.stimulusKind === 'go')).toBe(true);
      expect(plan.nogoCount).toBe(0);
    }
  });

  it('always includes at least one No-Go from L5 up', () => {
    for (let level = REACTION_GONOGO_MIN_LEVEL; level <= 10; level += 1) {
      const plan = createReactionPlan({ seed: `gonogo-${level}`, level });
      expect(plan.nogoCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('honours an explicit trial-count override', () => {
    const plan = createReactionPlan({ seed: 'override', level: 5, trialCount: 24 });
    expect(plan.trialCount).toBe(24);
    expect(plan.trials).toHaveLength(24);
  });

  it('clamps a nonsense trial count back into range', () => {
    expect(createReactionPlan({ seed: 'x', level: 1, trialCount: 0 }).trialCount).toBe(
      MIN_REACTION_TRIALS,
    );
    expect(createReactionPlan({ seed: 'x', level: 1, trialCount: 9999 }).trialCount).toBe(
      MAX_REACTION_TRIALS,
    );
  });
});
/* ------------------------------------------------------------------ */
/* State machine                                                       */
/* ------------------------------------------------------------------ */

describe('G07 state machine', () => {
  it('declares the five phases and a closed transition table', () => {
    expect(REACTION_PHASES).toEqual(['IDLE', 'WAITING', 'STIMULUS', 'FEEDBACK', 'COMPLETE']);

    expect(canReactionTransition('IDLE', 'WAITING')).toBe(true);
    expect(canReactionTransition('WAITING', 'STIMULUS')).toBe(true);
    expect(canReactionTransition('WAITING', 'FEEDBACK')).toBe(true);
    expect(canReactionTransition('STIMULUS', 'FEEDBACK')).toBe(true);
    expect(canReactionTransition('FEEDBACK', 'WAITING')).toBe(true);
    expect(canReactionTransition('FEEDBACK', 'COMPLETE')).toBe(true);

    // Terminal state, and no skipping the foreperiod.
    expect(canReactionTransition('COMPLETE', 'WAITING')).toBe(false);
    expect(canReactionTransition('IDLE', 'STIMULUS')).toBe(false);
    expect(canReactionTransition('WAITING', 'COMPLETE')).toBe(false);
    expect(canReactionTransition('STIMULUS', 'WAITING')).toBe(false);

    for (const phase of REACTION_PHASES) {
      expect(REACTION_TRANSITIONS[phase]).toBeDefined();
    }
  });

  it('starts IDLE and moves to WAITING on START', () => {
    const plan = createReactionPlan({ seed: 'sm', level: 3 });
    const idle = createReactionState(plan);

    expect(idle.phase).toBe('IDLE');
    expect(idle.trialIndex).toBe(0);
    expect(idle.trialStartedAtMs).toBeNull();
    expect(idle.stimulusShownAtMs).toBeNull();
    expect(idle.events).toHaveLength(0);

    const waiting = dispatch(idle, { type: 'START', nowMs: 5000 });

    expect(waiting.phase).toBe('WAITING');
    expect(waiting.trialStartedAtMs).toBe(5000);
    expect(waiting.stimulusShownAtMs).toBeNull();
  });

  it('rejects START twice and every action in the wrong phase', () => {
    const plan = createReactionPlan({ seed: 'reject', level: 3 });
    const idle = createReactionState(plan);

    const first = reactionReducer(idle, { type: 'START', nowMs: 0 });
    expect(first.ok).toBe(true);

    const second = reactionReducer(mustOk(first), { type: 'START', nowMs: 10 });
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe('ILLEGAL_PHASE');

    // TAP / TIMEOUT / ADVANCE are all illegal before START.
    for (const action of [
      { type: 'TAP' as const, nowMs: 0 },
      { type: 'TIMEOUT' as const, nowMs: 0 },
      { type: 'ADVANCE' as const, nowMs: 0 },
      { type: 'SHOW_STIMULUS' as const, nowMs: 0 },
    ]) {
      const result = reactionReducer(idle, action);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.reason).toBe('ILLEGAL_PHASE');
    }
  });

  it('SHOW_STIMULUS pins latency to the SCHEDULED onset, not to the poll time', () => {
    const plan = createReactionPlan({ seed: 'show', level: 3 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 1000 });

    // The UI polls late: the stimulus was due 200ms ago.
    state = dispatch(state, { type: 'SHOW_STIMULUS', nowMs: trial0.stimulusAtMs + 1200 });

    expect(state.phase).toBe('STIMULUS');
    expect(state.stimulusShownAtMs).toBe(trial0.stimulusAtMs);

    // Latency is measured from the real onset, so the late poll is not charged.
    const tapped = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs + 300 });
    const event = tapped.events[0];

    expect(event?.kind).toBe('valid_hit');
    expect(event?.latencyMs).toBe(300);
  });

  it('promotes WAITING -> STIMULUS lazily when SHOW_STIMULUS is never sent', () => {
    const plan = createReactionPlan({ seed: 'lazy', level: 3 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });

    // Still inside the foreperiod: a tap here is a false start, not a hit.
    const early = reactionReducer(state, { type: 'TAP', nowMs: trial0.stimulusAtMs - 1 });
    expect(early.ok).toBe(true);
    if (!early.ok) return;
    expect(early.state.phase).toBe('FEEDBACK');
    expect(early.state.events[0]?.kind).toBe('false_start');

    // Fresh state: now tap AFTER the onset without ever showing the stimulus.
    state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    const late = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs + 260 });

    expect(late.events[0]?.kind).toBe('valid_hit');
    expect(late.events[0]?.latencyMs).toBe(260);
  });
});
describe('G07 trial outcomes', () => {
  it('classifies a tap during WAITING as a false start with NO latency', () => {
    const plan = createReactionPlan({ seed: 'false-start', level: 3 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs - 400 });

    expect(state.phase).toBe('FEEDBACK');
    expect(state.events).toHaveLength(1);

    const event = state.events[0];
    expect(event?.kind).toBe('false_start');
    expect(event?.correct).toBe(false);
    expect(event?.anticipatory).toBe(false);
    // No stimulus appeared, so there is nothing to differ against — the latency
    // is null rather than a negative number that would have to be clamped.
    expect(event?.latencyMs).toBeNull();

    const summary = summarizeReaction(state);
    expect(summary.falseStarts).toBe(1);
    expect(summary.validHits).toBe(0);
    expect(summary.validLatenciesMs).toHaveLength(0);
    expect(summary.accuracy).toBe(0);
  });

  it('records an exact latency for a correct Go tap', () => {
    const plan = createReactionPlan({ seed: 'hit', level: 2 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs + 275 });

    const event = state.events[0];
    expect(event?.kind).toBe('valid_hit');
    expect(event?.correct).toBe(true);
    expect(event?.latencyMs).toBe(275);
    expect(summarizeReaction(state).meanLatencyMs).toBe(275);
  });

  it('flags a sub-80ms tap as anticipatory instead of silently dropping it', () => {
    const plan = createReactionPlan({ seed: 'anticipatory', level: 2 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs + 40 });

    const event = state.events[0];
    expect(event?.kind).toBe('anticipatory');
    expect(event?.correct).toBe(false);
    expect(event?.anticipatory).toBe(true);
    // Kept for diagnosis, but excluded from the honest speed statistics.
    expect(event?.latencyMs).toBe(40);

    const summary = summarizeReaction(state);
    expect(summary.anticipations).toBe(1);
    expect(summary.validHits).toBe(0);
    expect(summary.validLatenciesMs).toHaveLength(0);
    expect(summary.bestLatencyMs).toBe(0);
    expect(summary.accuracy).toBe(0);
  });

  it('treats exactly 80ms as a valid hit (the floor is exclusive)', () => {
    const plan = createReactionPlan({ seed: 'floor', level: 2 });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs + ANTICIPATION_FLOOR_MS });

    expect(state.events[0]?.kind).toBe('valid_hit');
    expect(state.events[0]?.latencyMs).toBe(ANTICIPATION_FLOOR_MS);
  });

  it('records a commission error when a No-Go is tapped', () => {
    const plan = createReactionPlan({ seed: 'nogo', level: 10, subType: 'choice_reaction' });
    const nogoIndex = plan.trials.findIndex((t) => t.stimulusKind === 'nogo');
    expect(nogoIndex).toBeGreaterThanOrEqual(0);

    const state = driveSession(plan, 300);

    const event = state.events[nogoIndex];
    expect(event?.kind).toBe('commission_error');
    expect(event?.correct).toBe(false);
    expect(event?.stimulusKind).toBe('nogo');
    // The latency is reported for diagnosis but never counted as a hit.
    expect(event?.latencyMs).toBe(300);

    const summary = summarizeReaction(state);
    expect(summary.commissionErrors).toBe(plan.nogoCount);
    expect(summary.validLatenciesMs).toHaveLength(plan.goCount);
  });
  it('counts an unanswered Go as a miss', () => {
    // A simple_reaction plan is all-Go, so every expiry is a miss.
    const plan = createReactionPlan({ seed: 'miss', level: 1, subType: 'simple_reaction' });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TIMEOUT', nowMs: trial0.responseDeadlineMs + 1 });

    const event = state.events[0];
    expect(event?.kind).toBe('miss');
    expect(event?.correct).toBe(false);
    expect(event?.latencyMs).toBeNull();
    expect(summarizeReaction(state).misses).toBe(1);
  });

  it('counts a withheld No-Go as CORRECT, not as a miss', () => {
    const plan = createReactionPlan({ seed: 'withhold', level: 10, subType: 'choice_reaction' });
    const nogoIndex = plan.trials.findIndex((t) => t.stimulusKind === 'nogo');
    if (nogoIndex < 0) throw new Error('plan has no No-Go trials');

    // Expire every trial before the No-Go, then withhold on the No-Go itself.
    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });

    for (let i = 0; i < nogoIndex; i += 1) {
      const trial = plan.trials[i];
      if (!trial) break;
      state = dispatch(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
      state = dispatch(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 });
    }

    const nogoTrial = plan.trials[nogoIndex];
    if (!nogoTrial) throw new Error('plan has no No-Go trials');

    const settled = dispatch(state, { type: 'TIMEOUT', nowMs: nogoTrial.responseDeadlineMs + 1 });

    const last = settled.events[settled.events.length - 1];
    expect(last?.kind).toBe('withheld');
    expect(last?.correct).toBe(true);
    expect(last?.stimulusKind).toBe('nogo');

    const summary = summarizeReaction(settled);
    expect(summary.withheld).toBe(1);
    expect(summary.misses).toBe(nogoIndex);
  });

  it('advances through every trial and finishes COMPLETE', () => {
    const plan = createReactionPlan({ seed: 'full', level: 4 });
    const state = driveSession(plan, 300);

    expect(state.phase).toBe('COMPLETE');
    expect(state.events).toHaveLength(plan.trialCount);
    expect(state.events.map((e) => e.trialIndex)).toEqual(plan.trials.map((t) => t.index));

    // COMPLETE is terminal.
    const again = reactionReducer(state, { type: 'ADVANCE', nowMs: 999_999 });
    expect(again.ok).toBe(false);
  });

  it('never leaves trialIndex pointing past the end of the plan', () => {
    const plan = createReactionPlan({ seed: 'bounds', level: 3, trialCount: 10 });
    const state = driveSession(plan, 200);

    expect(state.phase).toBe('COMPLETE');
    expect(plan.trials[state.trialIndex]).toBeDefined();
  });
});
/* ------------------------------------------------------------------ */
/* Summary statistics                                                  */
/* ------------------------------------------------------------------ */

/** Drive a session with an explicit per-trial tap offset. */
function driveWithOffsets(plan: ReactionSessionPlan, offsets: readonly number[]): ReactionState {
  let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });

  for (let i = 0; i < plan.trialCount; i += 1) {
    const trial = plan.trials[i];
    if (!trial) break;

    const tapAtMs = trial.stimulusAtMs + (offsets[i] ?? 300);
    state = dispatch(state, { type: 'TAP', nowMs: tapAtMs });
    state = dispatch(state, { type: 'ADVANCE', nowMs: tapAtMs + 100 });
  }

  return state;
}

describe('G07 session summary', () => {
  it('computes median / mean / best / worst over valid hits only', () => {
    const plan = createReactionPlan({
      seed: 'stats',
      level: 1,
      subType: 'simple_reaction',
    });

    // L1 yields the 10-trial minimum, so all ten offsets are used.
    const summary = summarizeReaction(
      driveWithOffsets(plan, [300, 100, 200, 400, 500, 600, 700, 800, 900, 1000]),
    );

    expect(summary.resolved).toBe(10);
    expect(summary.validHits).toBe(10);
    expect([...summary.validLatenciesMs].sort((a, b) => a - b)).toEqual([
      100, 200, 300, 400, 500, 600, 700, 800, 900, 1000,
    ]);
    expect(summary.medianLatencyMs).toBe(550);
    expect(summary.meanLatencyMs).toBe(550);
    expect(summary.bestLatencyMs).toBe(100);
    expect(summary.worstLatencyMs).toBe(1000);
    expect(summary.accuracy).toBe(1);
  });

  it('truly AVERAGES the two central values for an even-length median', () => {
    const plan = createReactionPlan({
      seed: 'even',
      level: 1,
      subType: 'simple_reaction',
    });

    // Central pair is (200, 300) -> median 250, a value that appears NOWHERE in
    // the sample. Mean is 3400 / 10 = 340. If the median merely picked an
    // endpoint, or if median and mean shared a code path, this would fail.
    const summary = summarizeReaction(
      driveWithOffsets(plan, [100, 100, 100, 100, 200, 300, 400, 500, 600, 1000]),
    );

    expect(summary.medianLatencyMs).toBe(250);
    expect(summary.meanLatencyMs).toBe(340);
    expect(summary.validLatenciesMs).not.toContain(250);
    expect(summary.bestLatencyMs).toBe(100);
    expect(summary.worstLatencyMs).toBe(1000);
  });

  it('excludes false starts, misses and commissions from the latency stats', () => {
    const plan = createReactionPlan({
      seed: 'mixed',
      level: 1,
      subType: 'simple_reaction',
      trialCount: 10,
    });

    // Offsets below the anticipation floor are kept for diagnosis but must not
    // pollute median/mean/best.
    const summary = summarizeReaction(
      driveWithOffsets(plan, [10, 20, 30, 200, 300, 400, 500, 600, 700, 800]),
    );

    expect(summary.anticipations).toBe(3);
    expect(summary.validLatenciesMs).toHaveLength(7);
    expect(summary.bestLatencyMs).toBe(200);
    expect(summary.medianLatencyMs).toBe(500);
  });

  it('scores accuracy as (valid hits + withheld) / resolved', () => {
    const plan = createReactionPlan({ seed: 'acc', level: 10, subType: 'choice_reaction' });
    const summary = summarizeReaction(driveSession(plan, 300));

    expect(summary.resolved).toBe(plan.trialCount);
    expect(summary.validHits).toBe(plan.goCount);
    expect(summary.commissionErrors).toBe(plan.nogoCount);
    expect(summary.accuracy).toBeCloseTo(plan.goCount / plan.trialCount, 10);
    // Tapping every Go still cannot reach 1.0 while No-Go trials exist.
    expect(summary.accuracy).toBeLessThan(1);
  });

  it('reports a count for every declared outcome kind, summing to resolved', () => {
    const plan = createReactionPlan({ seed: 'counts', level: 8 });
    const summary = summarizeReaction(driveSession(plan, 300));

    for (const kind of REACTION_EVENT_KINDS) {
      expect(typeof summary.outcomeCounts[kind]).toBe('number');
    }

    const total = REACTION_EVENT_KINDS.reduce(
      (sum, kind) => sum + (summary.outcomeCounts[kind] ?? 0),
      0,
    );
    expect(total).toBe(summary.resolved);
    expect(summary.trialCount).toBe(plan.trialCount);
  });

  it('reports zeros rather than NaN for an empty session', () => {
    const plan = createReactionPlan({ seed: 'empty', level: 3 });
    const summary = summarizeReaction(createReactionState(plan));

    expect(summary.resolved).toBe(0);
    expect(summary.medianLatencyMs).toBe(0);
    expect(summary.meanLatencyMs).toBe(0);
    expect(summary.bestLatencyMs).toBe(0);
    expect(summary.accuracy).toBe(0);
  });
});
/* ------------------------------------------------------------------ */
/* Mindless tapping must fail                                          */
/* ------------------------------------------------------------------ */

describe('G07 mindless tapping fails', () => {
  it('a player who pre-fires every foreperiod scores nothing', () => {
    const plan = createReactionPlan({ seed: 'pre-fire', level: 8, subType: 'choice_reaction' });

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    for (let i = 0; i < plan.trialCount; i += 1) {
      const trial = plan.trials[i];
      if (!trial) break;
      // Tap 200ms BEFORE the stimulus: a false start on every trial.
      state = dispatch(state, { type: 'TAP', nowMs: trial.stimulusAtMs - 200 });
      state = dispatch(state, { type: 'ADVANCE', nowMs: trial.stimulusAtMs - 100 });
    }

    const summary = summarizeReaction(state);
    expect(summary.falseStarts).toBe(plan.trialCount);
    expect(summary.validHits).toBe(0);
    expect(summary.accuracy).toBe(0);
    expect(summary.bestLatencyMs).toBe(0);
  });

  it('a player who taps everything at 40ms scores nothing', () => {
    const plan = createReactionPlan({
      seed: 'fast-spam',
      level: 10,
      subType: 'choice_reaction',
    });

    // 40ms is under the anticipation floor, so every Go is flagged and every
    // No-Go is a commission error. Nothing is silently dropped.
    const summary = summarizeReaction(driveSession(plan, 40));

    expect(summary.anticipations).toBe(plan.goCount);
    expect(summary.commissionErrors).toBe(plan.nogoCount);
    expect(summary.validHits).toBe(0);
    expect(summary.accuracy).toBe(0);
  });

  it('a disciplined Go/No-Go player strictly beats a spammer', () => {
    const plan = createReactionPlan({
      seed: 'disciplined',
      level: 10,
      subType: 'choice_reaction',
    });

    const spam = summarizeReaction(driveSession(plan, 40));
    const disciplined = summarizeReaction(driveSession(plan, 400));

    expect(disciplined.validHits).toBe(plan.goCount);
    expect(disciplined.accuracy).toBeGreaterThan(spam.accuracy);
    expect(disciplined.medianLatencyMs).toBeGreaterThan(0);
    expect(spam.medianLatencyMs).toBe(0);
  });

  it('withholding on No-Go is what a perfect Go/No-Go score requires', () => {
    const plan = createReactionPlan({
      seed: 'perfect-gonogo',
      level: 10,
      subType: 'choice_reaction',
    });

    // Tap every Go on time, withhold on every No-Go.
    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });

    plan.trials.forEach((trial, index) => {
      if (trial.stimulusKind === 'go') {
        state = dispatch(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 250 });
      } else {
        state = dispatch(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
      }
      state = dispatch(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 + index });
    });

    const summary = summarizeReaction(state);
    expect(summary.validHits).toBe(plan.goCount);
    expect(summary.withheld).toBe(plan.nogoCount);
    expect(summary.commissionErrors).toBe(0);
    expect(summary.misses).toBe(0);
    expect(summary.accuracy).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

describe('G07 recording bridge', () => {
  it('emits one row per resolved trial with a non-negative latency', () => {
    const plan = createReactionPlan({ seed: 'rec', level: 6 });
    const state = driveSession(plan, 300);

    const records = reactionTrialRecords(state);

    expect(records).toHaveLength(plan.trialCount);
    expect(records.every((r) => r.latencyMs >= 0)).toBe(true);
    expect(records.map((r) => r.trialIndex)).toEqual(plan.trials.map((t) => t.index));
  });

  it('records zero latency for a trial with no measurable response', () => {
    const plan = createReactionPlan({
      seed: 'rec-miss',
      level: 1,
      subType: 'simple_reaction',
    });
    const trial0 = plan.trials[0];
    if (!trial0) throw new Error('plan has no trials');

    let state = dispatch(createReactionState(plan), { type: 'START', nowMs: 0 });
    state = dispatch(state, { type: 'TAP', nowMs: trial0.stimulusAtMs - 500 });

    const records = reactionTrialRecords(state);
    expect(records).toHaveLength(1);
    expect(records[0]?.latencyMs).toBe(0);
    expect(records[0]?.correct).toBe(false);
  });

  it('marks a withheld No-Go correct and a tapped No-Go incorrect', () => {
    const plan = createReactionPlan({
      seed: 'rec-gonogo',
      level: 10,
      subType: 'choice_reaction',
    });

    const records = reactionTrialRecords(driveSession(plan, 300));
    const nogoSet = new Set(
      plan.trials.filter((t) => t.stimulusKind === 'nogo').map((t) => t.index),
    );

    for (const record of records) {
      if (nogoSet.has(record.trialIndex)) expect(record.correct).toBe(false);
      else expect(record.correct).toBe(true);
    }
  });
});