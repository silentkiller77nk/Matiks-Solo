import { describe, expect, it } from 'vitest';

import {
  DAILY_CHALLENGE_SIZE,
  WAVE_A_GAMES,
  adaptiveOnlyStore,
  baseLevelForGame,
  buildDailyChallenge,
  buildDuelSession,
  buildWeaknessDrill,
  selectDifficultySlots,
} from '../sessionBuilder';
import type { SessionStoreState } from '../sessionBuilder';
import { createInitialAdaptiveProfile, recordSubTypeAttempt } from '../adaptive';
import { createRng } from '../prng';
import { recordBucketAttempts } from '../weakness';
import type { WeaknessTable } from '../weakness';
import { NUMERIC_INPUT_REGEX } from '../validator';
import type { SubType } from '../types';
import type { GeneratedItem } from '../generators';

const EMPTY_STORE: SessionStoreState = {
  adaptive: createInitialAdaptiveProfile(),
  weakness: {},
};

/** A store with weak buckets flagged for the given sub-types. */
function storeWithWeakness(
  gameId: 'mental_math_arena' | 'logic_challenge' | 'grid_puzzle' | 'sequence_memory',
  subTypes: readonly SubType[],
  level = 3,
): SessionStoreState {
  let weakness: WeaknessTable = {};

  for (const subType of subTypes) {
    // 10 attempts, all wrong -> 0% accuracy, well under the 65% threshold.
    weakness = recordBucketAttempts(weakness, [
      ...Array.from({ length: 10 }, () => ({
        gameId,
        subType,
        level,
        correct: false,
        latencyMs: 1000,
      })),
    ]);
  }

  return { adaptive: createInitialAdaptiveProfile(), weakness };
}

/**
 * A store with SIX weak Logic buckets — three sub-types flagged at two levels
 * each. That is the minimum needed to fill the 60% quota of a 10-slot session,
 * since each (subType, level) pair can only be offered once.
 */
function storeWithSixWeakLogicBuckets(): SessionStoreState {
  let weakness: WeaknessTable = {};

  for (const subType of ['number_pattern', 'syllogism', 'pattern_completion'] as const) {
    for (const level of [3, 4]) {
      weakness = recordBucketAttempts(weakness, [
        ...Array.from({ length: 10 }, () => ({
          gameId: 'logic_challenge' as const,
          subType,
          level,
          correct: false,
          latencyMs: 1000,
        })),
      ]);
    }
  }

  return { adaptive: createInitialAdaptiveProfile(), weakness };
}

/** Every item in a session must satisfy the shared contract. */
function expectValidItems(items: readonly GeneratedItem[]): void {
  for (const item of items) {
    expect(item.solutionSteps.length).toBeGreaterThan(0);
    expect(Number.isFinite(item.targetLatencyMs)).toBe(true);
    expect(item.timeLimitMs).toBeGreaterThan(item.targetLatencyMs);

    if (item.inputKind === 'choice') {
      expect(item.choices).toContain(item.answer);
    } else {
      expect(NUMERIC_INPUT_REGEX.test(item.answer)).toBe(true);
    }
  }
}

describe('store state plumbing', () => {
  it('derives a base level from the game primary category', () => {
    const store = adaptiveOnlyStore(createInitialAdaptiveProfile());
    expect(baseLevelForGame(store, 'mental_math_arena')).toBe(1);
    expect(baseLevelForGame(store, 'logic_challenge')).toBe(1);
  });

  it('tracks the adaptive level when a category is trained', () => {
    let adaptive = createInitialAdaptiveProfile();

    // 25 clean answers on a G03 item lift the logic category.
    for (let i = 0; i < 25; i += 1) {
      adaptive = recordSubTypeAttempt(adaptive, {
        subType: 'pattern_completion',
        correct: true,
        latencyMs: 1000,
      }).profile;
    }

    const store = adaptiveOnlyStore(adaptive);
    expect(baseLevelForGame(store, 'logic_challenge')).toBeGreaterThan(1);
    // Mathematics is untouched — no spillover.
    expect(baseLevelForGame(store, 'mental_math_arena')).toBe(1);
  });
});

describe('buildDuelSession', () => {
  it('builds the requested number of rounds', () => {
    for (const count of [1, 3, 5, 8]) {
      const session = buildDuelSession({
        gameId: 'mental_math_arena',
        mode: 'ranked_bot',
        storeState: EMPTY_STORE,
        roundCount: count,
        seed: 'duel',
      });

      expect(session.items).toHaveLength(count);
      expect(session.roundCount).toBe(count);
    }
  });

  it('defaults to 5 rounds', () => {
    const session = buildDuelSession({
      gameId: 'logic_challenge',
      mode: 'ranked_bot',
      storeState: EMPTY_STORE,
      seed: 'duel',
    });
    expect(session.items).toHaveLength(5);
  });

  it('is deterministic for a given seed', () => {
    const build = (seed: string) =>
      buildDuelSession({
        gameId: 'grid_puzzle',
        mode: 'ranked_bot',
        storeState: EMPTY_STORE,
        roundCount: 5,
        seed,
      });

    expect(build('same-seed').items.map((i) => i.fingerprint)).toEqual(
      build('same-seed').items.map((i) => i.fingerprint),
    );
  });

  it('differs across seeds', () => {
    const build = (seed: string) =>
      buildDuelSession({
        gameId: 'mental_math_arena',
        mode: 'ranked_bot',
        storeState: EMPTY_STORE,
        roundCount: 5,
        seed,
      });

    expect(build('seed-a').items.map((i) => i.fingerprint)).not.toEqual(
      build('seed-b').items.map((i) => i.fingerprint),
    );
  });

  it('contains zero duplicate fingerprints within a session', () => {
    for (const gameId of WAVE_A_GAMES) {
      const session = buildDuelSession({
        gameId,
        mode: 'ranked_bot',
        storeState: EMPTY_STORE,
        roundCount: 8,
        seed: `dedupe:${gameId}`,
      });

      const fingerprints = session.items.map((i) => i.fingerprint);
      expect(
        new Set(fingerprints).size,
        `${gameId}: duplicate fingerprints in session`,
      ).toBe(fingerprints.length);
    }
  });

  it('only emits items belonging to the requested game', () => {
    for (const gameId of WAVE_A_GAMES) {
      const session = buildDuelSession({
        gameId,
        mode: 'ranked_bot',
        storeState: EMPTY_STORE,
        roundCount: 6,
        seed: `game:${gameId}`,
      });

      for (const item of session.items) {
        expect(item.gameId).toBe(gameId);
      }
    }
  });

  it('produces valid, reviewable items', () => {
    const session = buildDuelSession({
      gameId: 'sequence_memory',
      mode: 'practice_bot',
      storeState: EMPTY_STORE,
      roundCount: 6,
      seed: 'valid',
    });

    expectValidItems(session.items);
  });
});

describe('weak-bucket weighting', () => {
  it('prefers flagged weak sub-types in a duel session', () => {
    const store = storeWithWeakness('logic_challenge', ['syllogism', 'pattern_completion']);

    const session = buildDuelSession({
      gameId: 'logic_challenge',
      mode: 'ranked_bot',
      storeState: store,
      roundCount: 10,
      seed: 'weak-weighting',
    });

    const subTypes = new Set(session.items.map((i) => i.subType));
    expect(subTypes.has('syllogism')).toBe(true);
    expect(subTypes.has('pattern_completion')).toBe(true);
  });

  it('honours the ~60/40 split when enough weak buckets exist', () => {
    const store = storeWithSixWeakLogicBuckets();

    const session = buildDuelSession({
      gameId: 'logic_challenge',
      mode: 'ranked_bot',
      storeState: store,
      roundCount: 10,
      seed: 'sixty-forty',
    });

    // 60% of 10 = 6 weak slots, 40% = 4 standard.
    expect(session.weakCount).toBe(6);
    expect(session.standardCount).toBe(4);
  });

  it('falls back to standard progression when nothing is flagged', () => {
    const session = buildDuelSession({
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      storeState: EMPTY_STORE,
      roundCount: 6,
      seed: 'no-weakness',
    });

    expect(session.weakCount).toBe(0);
    expect(session.standardCount).toBe(6);
    expect(session.items).toHaveLength(6);
  });

  it('selectDifficultySlots respects the weak quota', () => {
    const store = storeWithSixWeakLogicBuckets();
    const slots = selectDifficultySlots(store, 'logic_challenge', 10, createRng('slots'));

    expect(slots).toHaveLength(10);
    expect(slots.filter((s) => s.source === 'weak').length).toBe(6);
    expect(slots.filter((s) => s.source === 'standard').length).toBe(4);
  });

  it('never repeats a sub-type/level pair within a selection', () => {
    const store = storeWithSixWeakLogicBuckets();
    const slots = selectDifficultySlots(store, 'logic_challenge', 10, createRng('unique-slots'));

    const keys = slots.map((s) => `${s.subType}::L${s.level}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('degrades gracefully when a game has few sub-types', () => {
    // grid_puzzle has only two sub-types, so a 10-slot session cannot offer
    // ten distinct (subType, level) pairs. It must return what it can rather
    // than duplicating or throwing.
    const store = storeWithWeakness('grid_puzzle', ['grid_fill', 'missing_cell_sum'], 4);
    const slots = selectDifficultySlots(store, 'grid_puzzle', 10, createRng('few-types'));

    const keys = slots.map((s) => `${s.subType}::L${s.level}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(slots.length).toBeLessThanOrEqual(10);
    expect(slots.length).toBeGreaterThan(0);
  });
});

describe('buildDailyChallenge', () => {
  it('always returns six items', () => {
    const challenge = buildDailyChallenge({
      dateKey: '2026-03-15',
      storeState: EMPTY_STORE,
    });
    expect(DAILY_CHALLENGE_SIZE).toBe(6);
    expect(challenge.items).toHaveLength(6);
  });

  it('is identical for the same dateKey', () => {
    const a = buildDailyChallenge({ dateKey: '2026-03-15', storeState: EMPTY_STORE });
    const b = buildDailyChallenge({ dateKey: '2026-03-15', storeState: EMPTY_STORE });

    expect(a.seed).toBe(b.seed);
    expect(a.items.map((i) => i.fingerprint)).toEqual(b.items.map((i) => i.fingerprint));
  });

  it('differs for a different dateKey', () => {
    const a = buildDailyChallenge({ dateKey: '2026-03-15', storeState: EMPTY_STORE });
    const b = buildDailyChallenge({ dateKey: '2026-03-16', storeState: EMPTY_STORE });

    expect(a.seed).not.toBe(b.seed);
    expect(a.items.map((i) => i.fingerprint)).not.toEqual(
      b.items.map((i) => i.fingerprint),
    );
  });

  it('mixes several Wave A games in one bundle', () => {
    const challenge = buildDailyChallenge({
      dateKey: '2026-03-15',
      storeState: EMPTY_STORE,
    });

    const games = new Set(challenge.items.map((i) => i.gameId));
    expect(games.size).toBeGreaterThan(1);
    expect(challenge.gameCoverage.length).toBeGreaterThan(1);

    for (const game of challenge.gameCoverage) {
      expect(WAVE_A_GAMES).toContain(game);
    }
  });

  it('contains no duplicate fingerprints', () => {
    const challenge = buildDailyChallenge({
      dateKey: '2026-12-25',
      storeState: EMPTY_STORE,
    });

    const fingerprints = challenge.items.map((i) => i.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });

  it('produces valid items', () => {
    const challenge = buildDailyChallenge({
      dateKey: '2026-06-01',
      storeState: EMPTY_STORE,
    });
    expectValidItems(challenge.items);
  });
});

describe('buildWeaknessDrill', () => {
  it('targets flagged weak buckets first', () => {
    const store = storeWithWeakness('mental_math_arena', ['chain_sum', 'mul_grid'], 3);

    const drill = buildWeaknessDrill({
      gameId: 'mental_math_arena',
      storeState: store,
      count: 5,
      seed: 'drill',
    });

    expect(drill.usedFallback).toBe(false);
    expect(drill.weakCount).toBe(2);

    // The weak sub-types must lead the drill.
    const firstTwo = drill.items.slice(0, 2).map((i) => i.subType);
    expect(firstTwo).toContain('chain_sum');
    expect(firstTwo).toContain('mul_grid');
  });

  it('falls back gracefully when no weaknesses exist', () => {
    const drill = buildWeaknessDrill({
      gameId: 'grid_puzzle',
      storeState: EMPTY_STORE,
      count: 5,
      seed: 'drill',
    });

    expect(drill.usedFallback).toBe(true);
    expect(drill.weakCount).toBe(0);
    expect(drill.items).toHaveLength(5);
    expectValidItems(drill.items);
  });

  it('is deterministic for a given seed', () => {
    const store = storeWithWeakness('logic_challenge', ['syllogism'], 2);

    const build = () =>
      buildWeaknessDrill({
        gameId: 'logic_challenge',
        storeState: store,
        count: 5,
        seed: 'drill-seed',
      });

    expect(build().items.map((i) => i.fingerprint)).toEqual(
      build().items.map((i) => i.fingerprint),
    );
  });

  it('contains no duplicate fingerprints', () => {
    const store = storeWithWeakness('sequence_memory', ['forward_span', 'reverse_span'], 3);

    const drill = buildWeaknessDrill({
      gameId: 'sequence_memory',
      storeState: store,
      count: 6,
      seed: 'drill-dedupe',
    });

    const fingerprints = drill.items.map((i) => i.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });
});