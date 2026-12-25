/**
 * Phase 5A — Continuous solo practice continuity.
 *
 * A continuous run chains several sets of the same sub-type. These tests pin
 * the contract Phase 5B will wire to: deterministic non-colliding next-set
 * seeds, bounded fingerprint merging, NaN-free cumulative aggregation, and
 * sticky exhaustion — all without touching any Wave B/C scoring math.
 */

import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SOLO_RUN_MODE,
  advanceSoloSet,
  createSoloContinuityState,
  summarizeSoloRun,
} from '../soloContinuity';
import type { SoloContinuityState, SoloRunMode } from '../soloContinuity';
import { QUESTION_HISTORY_LIMIT } from '../questionUniqueness';
import type { GameId } from '../types';

const GAME: GameId = 'dual_n_back';

/** A state two sets from now, driven by the given per-set results. */
function runSets(setResults: readonly { trials: number; correct: number; fingerprints?: readonly string[]; exhausted?: boolean }[], seedBase = 'continuity-seed'): {
  final: SoloContinuityState;
  seeds: number[];
} {
  let state = createSoloContinuityState({ gameId: GAME, subType: 'dual_n_back', level: 4 });
  const seeds: number[] = [];

  for (const setResult of setResults) {
    const advance = advanceSoloSet(
      state,
      {
        trialsCompleted: setResult.trials,
        correctCount: setResult.correct,
        setFingerprints: setResult.fingerprints,
        exhausted: setResult.exhausted,
      },
      seedBase,
    );
    state = advance.state;
    seeds.push(advance.nextSeed);
  }

  return { final: state, seeds };
}

describe('createSoloContinuityState', () => {
  it('defaults to standard mode with zeroed counters', () => {
    const state = createSoloContinuityState({
      gameId: GAME,
      subType: 'dual_n_back',
      level: 3,
    });

    expect(state.mode).toBe(DEFAULT_SOLO_RUN_MODE);
    expect(state.mode).toBe('standard');
    expect(state.gameId).toBe(GAME);
    expect(state.subType).toBe('dual_n_back');
    expect(state.level).toBe(3);
    expect(state.setIndex).toBe(0);
    expect(state.totalTrialsCompleted).toBe(0);
    expect(state.totalCorrect).toBe(0);
    expect(state.seenFingerprints).toEqual([]);
    expect(state.exhausted).toBe(false);
  });

  it('accepts continuous mode and clamps a non-finite level', () => {
    const state = createSoloContinuityState({
      gameId: GAME,
      subType: 'dual_n_back',
      level: Number.NaN,
      mode: 'continuous',
    });

    expect(state.mode).toBe('continuous');
    expect(state.level).toBe(1);
  });

  it('rejects an unknown mode string by falling back to standard', () => {
    const bogus: string = 'not-a-mode';
    const state = createSoloContinuityState({
      gameId: GAME,
      subType: 'dual_n_back',
      level: 2,
      mode: bogus as SoloRunMode,
    });

    expect(state.mode).toBe('standard');
  });

  it('carries initial fingerprints into the bounded buffer', () => {
    const initial = Array.from({ length: QUESTION_HISTORY_LIMIT + 50 }, (_, i) => `fp-${i}`);
    const state = createSoloContinuityState({
      gameId: GAME,
      subType: 'dual_n_back',
      level: 2,
      initialFingerprints: initial,
    });

    expect(state.seenFingerprints.length).toBe(QUESTION_HISTORY_LIMIT);
    expect(state.seenFingerprints[state.seenFingerprints.length - 1]).toBe(
      `fp-${QUESTION_HISTORY_LIMIT + 49}`,
    );
  });
});

describe('advanceSoloSet', () => {
  it('advances across 3+ consecutive sets with deterministic non-colliding seeds', () => {
    const first = runSets([
      { trials: 12, correct: 9 },
      { trials: 12, correct: 10 },
      { trials: 12, correct: 11 },
      { trials: 12, correct: 8 },
    ]);
    const replay = runSets([
      { trials: 12, correct: 9 },
      { trials: 12, correct: 10 },
      { trials: 12, correct: 11 },
      { trials: 12, correct: 8 },
    ]);

    // Distinct per set...
    expect(new Set(first.seeds).size).toBe(first.seeds.length);
    // ...and identical for an identical sequence.
    expect(first.seeds).toEqual(replay.seeds);
    expect(first.final).toEqual(replay.final);
    expect(first.final.setIndex).toBe(4);
  });

  it('aggregates cumulative trials and correct counts without NaN', () => {
    const { final } = runSets([
      { trials: 12, correct: 9 },
      { trials: 20, correct: 7 },
      { trials: 0, correct: 0 },
    ]);

    expect(final.totalTrialsCompleted).toBe(32);
    expect(final.totalCorrect).toBe(16);
    expect(final.setIndex).toBe(3);

    const summary = summarizeSoloRun(final);
    expect(Number.isNaN(summary.accuracy)).toBe(false);
    expect(summary.accuracy).toBe(16 / 32);
  });

  it('clamps correct counts to the trial count of their set', () => {
    const { final } = runSets([{ trials: 3, correct: 5 }]);

    expect(final.totalTrialsCompleted).toBe(3);
    expect(final.totalCorrect).toBe(3);
  });

  it('merges set fingerprints under the bounded cap', () => {
    const bigSet = Array.from({ length: 300 }, (_, i) => `set-a-${i}`);
    const biggerSet = Array.from({ length: 300 }, (_, i) => `set-b-${i}`);

    const { final } = runSets([
      { trials: 10, correct: 10, fingerprints: bigSet },
      { trials: 10, correct: 10, fingerprints: biggerSet },
    ]);

    expect(final.seenFingerprints.length).toBeLessThanOrEqual(QUESTION_HISTORY_LIMIT);
    // Newest set survives; the oldest tail of the first set was evicted.
    expect(final.seenFingerprints[final.seenFingerprints.length - 1]).toBe('set-b-299');
    expect(final.seenFingerprints).not.toContain('set-a-0');
  });

  it('flags exhaustion permanently once a set reports it', () => {
    const { final } = runSets([
      { trials: 12, correct: 12 },
      { trials: 12, correct: 12, exhausted: true },
      { trials: 12, correct: 12 },
    ]);

    expect(final.exhausted).toBe(true);

    const fromScratch = runSets([{ trials: 1, correct: 1, exhausted: true }]);
    expect(fromScratch.final.exhausted).toBe(true);
  });

  it('keeps a zero-trial run finite everywhere', () => {
    const { final } = runSets([{ trials: 0, correct: 0 }, { trials: 0, correct: 0 }]);
    const summary = summarizeSoloRun(final);

    expect(summary.accuracy).toBe(0);
    expect(Number.isFinite(summary.accuracy)).toBe(true);
    expect(summary.totalTrialsCompleted).toBe(0);
    expect(summary.setsCompleted).toBe(2);
  });
});

describe('summarizeSoloRun', () => {
  it('reports an accurate cumulative summary with deduped unique counts', () => {
    const { final } = runSets([
      { trials: 10, correct: 6, fingerprints: ['q1', 'q2', 'q3'] },
      { trials: 10, correct: 8, fingerprints: ['q3', 'q4'] },
    ]);

    const summary = summarizeSoloRun(final);

    expect(summary.mode).toBe('standard');
    expect(summary.gameId).toBe(GAME);
    expect(summary.subType).toBe('dual_n_back');
    expect(summary.level).toBe(4);
    expect(summary.setsCompleted).toBe(2);
    expect(summary.totalTrialsCompleted).toBe(20);
    expect(summary.totalCorrect).toBe(14);
    expect(summary.accuracy).toBe(14 / 20);
    expect(summary.exhausted).toBe(false);
    // q3 appeared twice but counts once.
    expect(summary.uniqueQuestionsSeen).toBe(4);
  });
});
