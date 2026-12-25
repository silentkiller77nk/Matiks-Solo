/**
 * Phase 5A — Question uniqueness domain utilities.
 *
 * Covers the canonical fingerprint contract, the bounded FIFO ring buffer
 * (550 inserts -> exactly 500, oldest evicted), deterministic category
 * rotation, and the strictly-bounded unique-question draw with safe
 * exhaustion. Every case is deterministic: no clock, no Math.random.
 */

import { describe, expect, it } from 'vitest';

import {
  CANONICAL_GENERATOR_VERSION,
  MAX_GENERATION_ATTEMPTS,
  QUESTION_HISTORY_LIMIT,
  appendFingerprints,
  buildCanonicalFingerprint,
  drawUniqueQuestion,
  fingerprintGeneratedItem,
  selectNextCategory,
} from '../questionUniqueness';
import type { CanonicalFingerprintInput, QuestionHistory } from '../questionUniqueness';
import { buildDuelSession } from '../sessionBuilder';
import { createInitialAdaptiveProfile } from '../adaptive';
import type { GameId } from '../types';

const GAME_A: GameId = 'mental_math_arena';
const GAME_B: GameId = 'grid_puzzle';

/** Real generated items, so canonical fingerprints exercise the true shape. */
function realItems(gameId: GameId, count: number) {
  return buildDuelSession({
    gameId,
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: count,
    seed: 'fingerprint-fixtures',
  }).items;
}

/* ------------------------------------------------------------------ */
/* Canonical fingerprint                                               */
/* ------------------------------------------------------------------ */

describe('buildCanonicalFingerprint', () => {
  it('is deterministic: identical input maps to an identical fingerprint', () => {
    const input: CanonicalFingerprintInput = {
      gameId: GAME_A,
      subType: 'chain_sum',
      categoryId: 'mathematics',
      prompt: { expression: '24 + 78 - 34' },
      parameters: { level: 3, answer: '68' },
    };

    expect(buildCanonicalFingerprint(input)).toBe(buildCanonicalFingerprint(input));
  });

  it('is order-insensitive for object parameters and normalizes prompt whitespace', () => {
    const a = buildCanonicalFingerprint({
      gameId: GAME_A,
      subType: 'chain_sum',
      prompt: '  Solve    this ',
      parameters: { a: 1, b: 2 },
    });
    const b = buildCanonicalFingerprint({
      gameId: GAME_A,
      subType: 'chain_sum',
      prompt: 'Solve this',
      parameters: { b: 2, a: 1 },
    });

    expect(a).toBe(b);
  });

  it('separates games, sub-types and versions', () => {
    const base: Omit<CanonicalFingerprintInput, 'gameId'> = {
      subType: 'chain_sum',
      prompt: '1 + 1',
      parameters: { level: 1, answer: '2' },
    };

    const byGame = buildCanonicalFingerprint({ ...base, gameId: GAME_A });
    const otherGame = buildCanonicalFingerprint({ ...base, gameId: GAME_B });
    const otherSubType = buildCanonicalFingerprint({
      ...base,
      gameId: GAME_A,
      subType: 'mul_grid',
    });
    const otherVersion = buildCanonicalFingerprint({
      ...base,
      gameId: GAME_A,
      generatorVersion: CANONICAL_GENERATOR_VERSION + 1,
    });

    expect(new Set([byGame, otherGame, otherSubType, otherVersion]).size).toBe(4);
  });

  it('fingerprints real generated items stably and per level', () => {
    const items = realItems(GAME_A, 4);

    for (const item of items) {
      expect(fingerprintGeneratedItem(item)).toBe(fingerprintGeneratedItem(item));
    }

    // Two distinct generated questions must never collide.
    const fingerprints = items.map((item) => fingerprintGeneratedItem(item));
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
  });
});

/* ------------------------------------------------------------------ */
/* Bounded FIFO ring buffer                                            */
/* ------------------------------------------------------------------ */

describe('appendFingerprints', () => {
  it(`caps at ${QUESTION_HISTORY_LIMIT} after 550 inserts, evicting the oldest 50`, () => {
    let list: readonly string[] = [];

    for (let i = 0; i < 550; i += 1) {
      const history: QuestionHistory = appendFingerprints({ [GAME_A]: list }, GAME_A, [`fp-${i}`]);
      list = history[GAME_A] ?? [];
    }

    expect(list.length).toBe(QUESTION_HISTORY_LIMIT);

    // Oldest 50 evicted, newest retained, order preserved.
    expect(list[0]).toBe('fp-50');
    expect(list[list.length - 1]).toBe('fp-549');
    expect(list).toContain('fp-500');
    expect(list).not.toContain('fp-49');
  });

  it('deduplicates, keeping the newest position', () => {
    let history = appendFingerprints({}, GAME_A, ['a', 'b']);
    history = appendFingerprints(history, GAME_A, ['a']);

    expect(history[GAME_A]).toEqual(['b', 'a']);
  });

  it('isolates games and preserves other games by reference', () => {
    const otherGames: QuestionHistory = { [GAME_B]: ['g-b-1'] };
    const history = appendFingerprints(otherGames, GAME_A, ['a-1']);

    expect(history[GAME_A]).toEqual(['a-1']);
    expect(history[GAME_B]).toBe(otherGames[GAME_B]);
  });

  it('respects an explicit smaller limit and a zero limit', () => {
    const capped = appendFingerprints({}, GAME_A, ['1', '2', '3', '4'], 3);
    expect(capped[GAME_A]).toEqual(['2', '3', '4']);

    const emptied = appendFingerprints({ [GAME_A]: ['1'] }, GAME_A, ['2'], 0);
    expect(emptied[GAME_A]).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
/* Category rotation                                                    */
/* ------------------------------------------------------------------ */

describe('selectNextCategory', () => {
  it('never selects the previous category back-to-back with >= 2 eligible', () => {
    const eligible = ['mathematics', 'memory', 'logic'];

    for (let seed = 0; seed < 50; seed += 1) {
      const picked = selectNextCategory(eligible, ['mathematics'], seed);
      expect(picked).not.toBe('mathematics');
      expect(eligible).toContain(picked);
    }
  });

  it('is deterministic for a given seed', () => {
    for (let seed = 0; seed < 10; seed += 1) {
      expect(selectNextCategory(['a', 'b', 'c'], [], seed)).toBe(
        selectNextCategory(['a', 'b', 'c'], [], seed),
      );
    }
  });

  it('falls back to the only eligible value and returns null for none', () => {
    expect(selectNextCategory(['mathematics'], ['mathematics'], 1)).toBe('mathematics');
    expect(selectNextCategory([], ['mathematics'], 1)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Bounded unique-question draw                                         */
/* ------------------------------------------------------------------ */

/** Cycle a finite mock pool exactly the way a bounded generator would. */
function poolGenerator(pool: readonly string[]) {
  return (_attemptSeed: number, attempt: number): string => {
    const item = pool[attempt % pool.length];
    if (item === undefined) throw new Error('empty pool');
    return item;
  };
}

describe('drawUniqueQuestion', () => {
  it('exhausts a finite 3-item pool within the attempt cap, without throwing', () => {
    const pool = ['q1', 'q2', 'q3'];

    const result = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'exhaustion',
      generator: poolGenerator(pool),
      sessionSeenFingerprints: pool,
    });

    expect(result.status).toBe('exhausted');
    if (result.status !== 'exhausted') throw new Error('unreachable');
    expect(result.code).toBe('QUESTION_POOL_EXHAUSTED');
    expect(result.attempts).toBeLessThanOrEqual(MAX_GENERATION_ATTEMPTS);
    expect(result.attempts).toBeGreaterThan(0);
    expect(result.reason.length).toBeGreaterThan(0);
  });

  it('uses the single widening pass when the base band is exhausted', () => {
    const pool = ['q1', 'q2', 'q3'];

    const result = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'widen',
      generator: poolGenerator(pool),
      widenGenerator: (_attemptSeed: number, attempt: number) => `widen-${attempt}`,
      sessionSeenFingerprints: pool,
    });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('unreachable');
    expect(result.widened).toBe(true);
    expect(result.fingerprint.startsWith('widen-')).toBe(true);
  });

  it('never returns a fingerprint seen in the session or the persisted history', () => {
    const result = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'seen-sets',
      generator: poolGenerator(['seen-in-session', 'seen-in-history', 'fresh']),
      sessionSeenFingerprints: ['seen-in-session'],
      historyFingerprints: ['seen-in-history'],
    });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('unreachable');
    expect(result.fingerprint).toBe('fresh');
  });

  it('survives a throwing generator and a throwing fingerprint extractor', () => {
    let calls = 0;
    const result = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'throwing',
      generator: (_attemptSeed: number, attempt: number): string => {
        calls += 1;
        if (attempt === 0) throw new Error('generator boom');
        return `recovered-${attempt}`;
      },
    });

    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('unreachable');
    expect(result.fingerprint).toBe('recovered-1');
    expect(result.attempts).toBe(2);
    expect(calls).toBe(2);

    // A fingerprint extractor that always throws exhausts cleanly, never hangs.
    const exhausted = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'bad-extractor',
      generator: poolGenerator(['a', 'b']),
      fingerprintOf: () => {
        throw new Error('extractor boom');
      },
      maxAttempts: 4,
    });
    expect(exhausted.status).toBe('exhausted');
    if (exhausted.status === 'exhausted') expect(exhausted.attempts).toBe(4);
  });

  it('honours an explicit maxAttempts cap smaller than the constant', () => {
    const result = drawUniqueQuestion<string>({
      gameId: GAME_A,
      seed: 'capped',
      generator: poolGenerator(['dupe']),
      sessionSeenFingerprints: ['dupe'],
      maxAttempts: 3,
    });

    expect(result.status).toBe('exhausted');
    if (result.status === 'exhausted') expect(result.attempts).toBe(3);
  });

  it('is deterministic: the same options reproduce the same draw', () => {
    const options = {
      gameId: GAME_A,
      seed: 'determinism',
      generator: poolGenerator(['a', 'b', 'c', 'd', 'e']),
    };

    const first = drawUniqueQuestion(options);
    const second = drawUniqueQuestion(options);

    expect(first).toEqual(second);
  });
});
