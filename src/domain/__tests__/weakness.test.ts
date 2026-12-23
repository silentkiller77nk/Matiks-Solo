import { describe, expect, it } from 'vitest';

import {
  BUCKET_SEPARATOR,
  DROP_OFF_DELTA,
  MIN_ATTEMPTS,
  SLOW_LATENCY_FACTOR,
  STANDARD_MIX_RATIO,
  WEAK_ACCURACY_THRESHOLD,
  WEAK_MIX_RATIO,
  analyzeWeaknesses,
  bucketAccuracy,
  bucketAvgLatency,
  createEmptyBucket,
  makeBucketKey,
  parseBucketKey,
  pickNextDifficultyMix,
  recordBucketAttempt,
  recordBucketAttempts,
  reportBucket,
} from '../weakness';
import type { BucketStats, WeaknessTable } from '../weakness';
import { getSubType, getTargetLatencyMsForSubType } from '../registry';
import { MIN_DIFFICULTY_LEVEL, SUB_TYPE_IDS } from '../types';

/** Deterministic LCG so mix tests are reproducible. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

describe('constants', () => {
  it('matches the documented thresholds', () => {
    expect(MIN_ATTEMPTS).toBe(5);
    expect(WEAK_ACCURACY_THRESHOLD).toBe(0.65);
    expect(SLOW_LATENCY_FACTOR).toBe(1.35);
    expect(WEAK_MIX_RATIO).toBe(0.6);
    expect(STANDARD_MIX_RATIO).toBe(0.4);
    expect(DROP_OFF_DELTA).toBe(0.15);
  });
});

describe('bucket keys', () => {
  it('uses the gameId::subType::Llevel format', () => {
    expect(makeBucketKey('logic_challenge', 'syllogism', 3)).toBe(
      `logic_challenge${BUCKET_SEPARATOR}syllogism${BUCKET_SEPARATOR}L3`,
    );
    expect(makeBucketKey('logic_challenge', 'syllogism', 3)).toBe(
      'logic_challenge::syllogism::L3',
    );
  });

  it('round-trips through the parser', () => {
    const key = makeBucketKey('logic_challenge', 'syllogism', 7);
    expect(parseBucketKey(key)).toEqual({
      gameId: 'logic_challenge',
      subType: 'syllogism',
      level: 7,
    });
  });

  it('rejects malformed keys', () => {
    expect(parseBucketKey('nope')).toBeNull();
    expect(parseBucketKey('a::b')).toBeNull();
    expect(parseBucketKey('a::b::c')).toBeNull();
    expect(parseBucketKey('a::b::Lx')).toBeNull();
  });
});

describe('bucket accumulation', () => {
  it('starts empty', () => {
    expect(createEmptyBucket()).toEqual({
      attempts: 0,
      correct: 0,
      wrong: 0,
      totalLatencyMs: 0,
    });
  });

  it('folds attempts in and never mutates the input', () => {
    const before: WeaknessTable = {};
    const after = recordBucketAttempt(before, {
      gameId: 'logic_challenge',
      subType: 'syllogism',
      level: 2,
      correct: true,
      latencyMs: 1000,
    });

    expect(before).toEqual({});
    expect(after['logic_challenge::syllogism::L2']).toEqual({
      attempts: 1,
      correct: 1,
      wrong: 0,
      totalLatencyMs: 1000,
    });
  });

  it('keeps correct and wrong mutually exclusive', () => {
    let table: WeaknessTable = {};
    for (let i = 0; i < 6; i += 1) {
      table = recordBucketAttempt(table, {
        gameId: 'logic_challenge',
        subType: 'syllogism',
        level: 1,
        correct: i < 4,
        latencyMs: 500,
      });
    }
    const stats = table['logic_challenge::syllogism::L1'];
    expect(stats?.attempts).toBe(6);
    expect(stats?.correct).toBe(4);
    expect(stats?.wrong).toBe(2);
    expect((stats?.correct ?? 0) + (stats?.wrong ?? 0)).toBe(stats?.attempts);
  });

  it('computes accuracy and mean latency safely', () => {
    expect(bucketAccuracy(createEmptyBucket())).toBe(0);
    expect(bucketAvgLatency(createEmptyBucket())).toBe(0);

    const stats = { attempts: 4, correct: 3, wrong: 1, totalLatencyMs: 800 };
    expect(bucketAccuracy(stats)).toBe(0.75);
    expect(bucketAvgLatency(stats)).toBe(200);
  });

  it('records a batch in order', () => {
    const table = recordBucketAttempts({}, [
      {
        gameId: 'mental_math_arena',
        subType: 'chain_sum',
        level: 1,
        correct: true,
        latencyMs: 100,
      },
      {
        gameId: 'mental_math_arena',
        subType: 'chain_sum',
        level: 1,
        correct: false,
        latencyMs: 300,
      },
    ]);
    expect(table['mental_math_arena::chain_sum::L1']).toEqual({
      attempts: 2,
      correct: 1,
      wrong: 1,
      totalLatencyMs: 400,
    });
  });
});

describe('reportBucket', () => {
  it('does not judge a bucket below the minimum sample size', () => {
    // 1/4 correct is terrible, but 4 attempts is not evidence yet.
    const report = reportBucket(makeBucketKey('logic_challenge', 'syllogism', 1), {
      attempts: 4,
      correct: 1,
      wrong: 3,
      totalLatencyMs: 4000,
    });

    expect(report.attempts).toBe(4);
    expect(report.accuracy).toBe(0.25);
    expect(report.flags).toEqual([]);
    expect(report.isWeak).toBe(false);
    expect(report.isSlow).toBe(false);
  });

  it('flags a weak bucket once it has enough attempts', () => {
    const report = reportBucket(makeBucketKey('logic_challenge', 'syllogism', 1), {
      attempts: 5,
      correct: 2,
      wrong: 3,
      totalLatencyMs: 5000,
    });

    expect(report.isWeak).toBe(true);
    expect(report.flags).toContain('weak_accuracy');
  });

  it('does not flag a healthy bucket', () => {
    // syllogism target is 9000ms, so 1000ms is comfortably fast.
    const report = reportBucket(makeBucketKey('logic_challenge', 'syllogism', 1), {
      attempts: 10,
      correct: 9,
      wrong: 1,
      totalLatencyMs: 10_000,
    });

    expect(report.isWeak).toBe(false);
    expect(report.isSlow).toBe(false);
    expect(report.flags).toEqual([]);
  });

  it('flags a slow bucket using the 1.35x factor', () => {
    const target = getTargetLatencyMsForSubType('syllogism'); // 9000
    const slowThreshold = SLOW_LATENCY_FACTOR * target; // 12150

    const slow = reportBucket(makeBucketKey('logic_challenge', 'syllogism', 2), {
      attempts: 10,
      correct: 10,
      wrong: 0,
      totalLatencyMs: (slowThreshold + 1) * 10, // just over the line
    });
    expect(slow.isSlow).toBe(true);
    expect(slow.isWeak).toBe(false);

    const fast = reportBucket(makeBucketKey('logic_challenge', 'syllogism', 2), {
      attempts: 10,
      correct: 10,
      wrong: 0,
      totalLatencyMs: (slowThreshold - 1) * 10, // just under the line
    });
    expect(fast.isSlow).toBe(false);
  });
});

describe('analyzeWeaknesses — the 10 Logic questions case', () => {
  // 10 Logic questions: 6 correct, 4 wrong, 12s average latency.
  const logicKey = makeBucketKey('logic_challenge', 'syllogism', 3);
  const table: WeaknessTable = {
    [logicKey]: { attempts: 10, correct: 6, wrong: 4, totalLatencyMs: 12_000 * 10 },
  };

  it('flags the bucket as weak on accuracy', () => {
    const report = reportBucket(logicKey, table[logicKey] ?? createEmptyBucket());

    expect(report.accuracy).toBeCloseTo(0.6, 10);
    expect(report.avgLatencyMs).toBe(12_000);
    expect(report.isWeak).toBe(true);
    expect(report.flags).toContain('weak_accuracy');
  });

  it('surfaces it through analyzeWeaknesses', () => {
    const analysis = analyzeWeaknesses(table);

    expect(analysis.allBuckets).toHaveLength(1);
    expect(analysis.weakSubTypes).toHaveLength(1);
    expect(analysis.weakSubTypes[0]?.key).toBe(logicKey);
    expect(analysis.weakSubTypes[0]?.subType).toBe('syllogism');
    expect(analysis.weakSubTypes[0]?.level).toBe(3);
    expect(analysis.weakSubTypes[0]?.correct).toBe(6);
    expect(analysis.weakSubTypes[0]?.wrong).toBe(4);
  });

  it('ignores buckets under the sample threshold', () => {
    const thin: WeaknessTable = {
      [logicKey]: { attempts: 3, correct: 0, wrong: 3, totalLatencyMs: 30_000 },
    };
    expect(analyzeWeaknesses(thin).allBuckets).toHaveLength(0);
  });

  it('ranks the worst bucket first', () => {
    const mixed: WeaknessTable = {
      ...table,
      [makeBucketKey('logic_challenge', 'pattern_completion', 1)]: {
        attempts: 10,
        correct: 9,
        wrong: 1,
        totalLatencyMs: 10_000,
      },
      [makeBucketKey('mental_math_arena', 'chain_sum', 2)]: {
        attempts: 10,
        correct: 1,
        wrong: 9,
        totalLatencyMs: 20_000,
      },
    };

    const analysis = analyzeWeaknesses(mixed);
    const keys = analysis.weakSubTypes.map((r) => r.key);

    // chain_sum (10% accuracy) must outrank syllogism (60%).
    expect(keys[0]).toBe(makeBucketKey('mental_math_arena', 'chain_sum', 2));
    expect(keys).toContain(logicKey);
    // The healthy bucket is not reported as weak.
    expect(keys).not.toContain(makeBucketKey('logic_challenge', 'pattern_completion', 1));
  });

  it('separates slow buckets into their own ranked list', () => {
    const target = getTargetLatencyMsForSubType('forward_span'); // 3000
    const slowTable: WeaknessTable = {
      [makeBucketKey('sequence_memory', 'forward_span', 1)]: {
        attempts: 10,
        correct: 10,
        wrong: 0,
        totalLatencyMs: 2 * target * 10, // 2x target -> slow
      },
    };

    const analysis = analyzeWeaknesses(slowTable);
    expect(analysis.slowSubTypes).toHaveLength(1);
    expect(analysis.slowSubTypes[0]?.isSlow).toBe(true);
    expect(analysis.slowSubTypes[0]?.isWeak).toBe(false);
  });
});

describe('drop-off levels', () => {
  it('detects a sharp fall between adjacent levels', () => {
    const table: WeaknessTable = {
      [makeBucketKey('logic_challenge', 'syllogism', 2)]: {
        attempts: 10,
        correct: 9,
        wrong: 1,
        totalLatencyMs: 9000,
      },
      [makeBucketKey('logic_challenge', 'syllogism', 3)]: {
        attempts: 10,
        correct: 3,
        wrong: 7,
        totalLatencyMs: 12_000,
      },
    };

    const analysis = analyzeWeaknesses(table);
    expect(analysis.dropOffLevels).toHaveLength(1);
    expect(analysis.dropOffLevels[0]?.level).toBe(3);
    expect(analysis.dropOffLevels[0]?.previousAccuracy).toBeCloseTo(0.9, 10);
    expect(analysis.dropOffLevels[0]?.accuracy).toBeCloseTo(0.3, 10);
    expect(analysis.dropOffLevels[0]?.delta).toBeLessThanOrEqual(-DROP_OFF_DELTA);
  });

  it('does not flag gradual decline', () => {
    const table: WeaknessTable = {
      [makeBucketKey('logic_challenge', 'syllogism', 2)]: {
        attempts: 10,
        correct: 9,
        wrong: 1,
        totalLatencyMs: 9000,
      },
      [makeBucketKey('logic_challenge', 'syllogism', 3)]: {
        attempts: 10,
        correct: 8,
        wrong: 2,
        totalLatencyMs: 9500,
      },
    };

    expect(analyzeWeaknesses(table).dropOffLevels).toHaveLength(0);
  });

  it('returns nothing for an empty table', () => {
    const analysis = analyzeWeaknesses({});
    expect(analysis.allBuckets).toEqual([]);
    expect(analysis.weakSubTypes).toEqual([]);
    expect(analysis.slowSubTypes).toEqual([]);
    expect(analysis.dropOffLevels).toEqual([]);
  });
});

describe('pickNextDifficultyMix — 60/40 weighting', () => {
  /**
   * A table with `weakCount` clearly failing buckets plus healthy ones, so
   * the weak quota can actually be filled at every pick count we test.
   */
  function buildTable(weakCount: number, healthyCount: number): WeaknessTable {
    const table: Record<string, BucketStats> = {};

    for (let i = 0; i < weakCount; i += 1) {
      const subType = SUB_TYPE_IDS[i];
      if (!subType) continue;
      const gameId = getSubType(subType).gameId;
      table[makeBucketKey(gameId, subType, 2)] = {
        attempts: 10,
        correct: 3, // 30% -> well under the 65% weak threshold
        wrong: 7,
        totalLatencyMs: 1000, // fast, so only the accuracy flag fires
      };
    }

    const healthyOffset = weakCount;
    for (let i = 0; i < healthyCount; i += 1) {
      const subType = SUB_TYPE_IDS[healthyOffset + i];
      if (!subType) continue;
      const gameId = getSubType(subType).gameId;
      table[makeBucketKey(gameId, subType, 5)] = {
        attempts: 20,
        correct: 19, // 95% and fast -> passed
        wrong: 1,
        totalLatencyMs: 500,
      };
    }

    return table;
  }

  // 14 weak buckets is enough to fill a 60% quota at count = 20.
  const richTable = buildTable(14, 4);

  it('flags exactly the buckets it was built to fail', () => {
    expect(analyzeWeaknesses(richTable).weakSubTypes).toHaveLength(14);
  });

  it('splits a 10-pick mix into 6 weak and 4 standard', () => {
    const mix = pickNextDifficultyMix(richTable, { count: 10, random: seededRandom(42) });

    expect(mix.picks).toHaveLength(10);
    expect(mix.weakCount).toBe(6);
    expect(mix.standardCount).toBe(4);
    expect(mix.weakCount / mix.picks.length).toBeCloseTo(WEAK_MIX_RATIO, 5);
    expect(mix.standardCount / mix.picks.length).toBeCloseTo(STANDARD_MIX_RATIO, 5);
  });

  it('holds the 60/40 ratio across pick counts', () => {
    for (const count of [5, 10, 15, 20]) {
      const mix = pickNextDifficultyMix(richTable, { count, random: seededRandom(7) });
      expect(mix.picks, `count=${count}`).toHaveLength(count);
      expect(mix.weakCount, `weak at count=${count}`).toBe(Math.round(count * WEAK_MIX_RATIO));
      expect(mix.standardCount, `standard at count=${count}`).toBe(count - mix.weakCount);
    }
  });

  it('never repeats a bucket inside one mix', () => {
    const mix = pickNextDifficultyMix(richTable, { count: 12, random: seededRandom(11) });
    const keys = mix.picks.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('draws weak picks only from flagged buckets', () => {
    const mix = pickNextDifficultyMix(richTable, { count: 10, random: seededRandom(3) });
    const flagged = new Set(analyzeWeaknesses(richTable).weakSubTypes.map((r) => r.key));

    for (const pick of mix.picks.filter((p) => p.source === 'weak')) {
      expect(flagged.has(pick.key), `${pick.key} is not flagged weak`).toBe(true);
    }
  });

  it('advances standard picks beyond the highest passed level', () => {
    // pattern_completion is the only sub-type played, and it was passed at L5.
    const table: WeaknessTable = {
      [makeBucketKey('logic_challenge', 'pattern_completion', 5)]: {
        attempts: 20,
        correct: 19,
        wrong: 1,
        totalLatencyMs: 500, // 95% and fast -> passed
      },
    };

    const mix = pickNextDifficultyMix(table, { count: 4, random: seededRandom(5) });
    const advanced = mix.picks.find((p) => p.subType === 'pattern_completion');

    expect(advanced).toBeDefined();
    // Passed L5, so standard progression must ask for L6.
    expect(advanced?.level).toBe(6);
    expect(advanced?.source).toBe('standard');
    // It is the only played sub-type, so it is offered first.
    expect(mix.picks[0]?.key).toBe(advanced?.key);
  });

  it('degrades gracefully when there are not enough weak buckets', () => {
    // Only 2 weak buckets, but a 10-pick mix wants 6.
    const thin = buildTable(2, 3);
    const mix = pickNextDifficultyMix(thin, { count: 10, random: seededRandom(1) });

    expect(mix.picks).toHaveLength(10);
    expect(mix.weakCount).toBe(2); // capped by available data
    expect(mix.standardCount).toBe(8); // backfilled from progression
  });

  it('falls back to standard progression when nothing is weak', () => {
    const healthy = buildTable(0, 3);
    const mix = pickNextDifficultyMix(healthy, { count: 5, random: seededRandom(1) });

    expect(mix.picks).toHaveLength(5);
    expect(mix.weakCount).toBe(0);
    expect(mix.standardCount).toBe(5);
  });

  it('still offers starting content for a brand-new player', () => {
    // No history at all: serve level-1 standard progression rather than nothing.
    const mix = pickNextDifficultyMix({}, { count: 5, random: seededRandom(1) });

    expect(mix.picks).toHaveLength(5);
    expect(mix.weakCount).toBe(0);
    expect(mix.standardCount).toBe(5);
    for (const pick of mix.picks) {
      expect(pick.level).toBe(MIN_DIFFICULTY_LEVEL);
    }
  });

  it('handles a zero count', () => {
    const mix = pickNextDifficultyMix(richTable, { count: 0, random: seededRandom(1) });
    expect(mix.picks).toEqual([]);
    expect(mix.weakCount).toBe(0);
    expect(mix.standardCount).toBe(0);
  });

  it('is deterministic for a given seed', () => {
    const a = pickNextDifficultyMix(richTable, { count: 10, random: seededRandom(99) });
    const b = pickNextDifficultyMix(richTable, { count: 10, random: seededRandom(99) });
    expect(a.picks.map((p) => p.key)).toEqual(b.picks.map((p) => p.key));
  });
});