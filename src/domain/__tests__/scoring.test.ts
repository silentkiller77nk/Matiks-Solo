import { describe, expect, it } from 'vitest';

import {
  ROUND_WIN_POINTS,
  accuracyOf,
  aggregateMatch,
  buildStandings,
  comparePlayers,
  createEmptyStats,
  getMatchWinner,
  meanLatencyOf,
  rankPlayers,
  resolveRound,
} from '../scoring';
import type { PlayerMatchStats, RoundSubmission } from '../scoring';

describe('resolveRound', () => {
  it('returns no winner for an empty round', () => {
    const result = resolveRound([]);
    expect(result.winnerId).toBeNull();
    expect(result.reason).toBe('no_submissions');
    expect(result.points).toBe(0);
  });

  it('awards the only correct player', () => {
    const result = resolveRound([
      { playerId: 'a', correct: true, latencyMs: 900 },
      { playerId: 'b', correct: false, latencyMs: 300 },
    ]);

    expect(result.winnerId).toBe('a');
    expect(result.reason).toBe('single_correct');
    expect(result.points).toBe(ROUND_WIN_POINTS);
  });

  it('uses faster latency as the tie-break when both are correct', () => {
    const result = resolveRound([
      { playerId: 'slow', correct: true, latencyMs: 1200 },
      { playerId: 'fast', correct: true, latencyMs: 400 },
    ]);

    expect(result.winnerId).toBe('fast');
    expect(result.reason).toBe('first_correct_fastest');
  });

  it('picks the faster player even when listed second', () => {
    const result = resolveRound([
      { playerId: 'b', correct: true, latencyMs: 500 },
      { playerId: 'a', correct: true, latencyMs: 800 },
    ]);
    expect(result.winnerId).toBe('b');
  });

  it('declares an exact tie when latencies match', () => {
    const result = resolveRound([
      { playerId: 'a', correct: true, latencyMs: 700 },
      { playerId: 'b', correct: true, latencyMs: 700 },
    ]);

    expect(result.winnerId).toBeNull();
    expect(result.reason).toBe('exact_tie');
    expect(result.points).toBe(0);
  });

  it('awards nobody when both are wrong', () => {
    const result = resolveRound([
      { playerId: 'a', correct: false, latencyMs: 200 },
      { playerId: 'b', correct: false, latencyMs: 300 },
    ]);

    expect(result.winnerId).toBeNull();
    expect(result.reason).toBe('both_wrong');
    expect(result.points).toBe(0);
  });

  it('handles a single submission', () => {
    expect(resolveRound([{ playerId: 'solo', correct: true, latencyMs: 10 }]).winnerId).toBe('solo');
    expect(resolveRound([{ playerId: 'solo', correct: false, latencyMs: 10 }]).winnerId).toBeNull();
  });
});

describe('stats helpers', () => {
  it('starts empty stats at zero', () => {
    expect(createEmptyStats('p1')).toEqual({
      playerId: 'p1',
      score: 0,
      correct: 0,
      total: 0,
      totalLatencyMs: 0,
    });
  });

  it('computes accuracy safely', () => {
    expect(accuracyOf(createEmptyStats('p1'))).toBe(0);
    expect(accuracyOf({ ...createEmptyStats('p1'), correct: 3, total: 4 })).toBe(0.75);
  });

  it('computes mean latency safely', () => {
    expect(meanLatencyOf(createEmptyStats('p1'))).toBe(0);
    expect(meanLatencyOf({ ...createEmptyStats('p1'), totalLatencyMs: 900, total: 3 })).toBe(300);
  });
});

describe('aggregateMatch', () => {
  const rounds: readonly (readonly RoundSubmission[])[] = [
    [
      { playerId: 'a', correct: true, latencyMs: 500 },
      { playerId: 'b', correct: false, latencyMs: 400 },
    ],
    [
      { playerId: 'a', correct: false, latencyMs: 700 },
      { playerId: 'b', correct: true, latencyMs: 600 },
    ],
    [
      { playerId: 'a', correct: true, latencyMs: 300 },
      { playerId: 'b', correct: true, latencyMs: 900 },
    ],
  ];

  it('rolls rounds into per-player stats', () => {
    const stats = aggregateMatch(['a', 'b'], rounds);
    const a = stats.find((s) => s.playerId === 'a');
    const b = stats.find((s) => s.playerId === 'b');

    expect(a?.correct).toBe(2);
    expect(a?.total).toBe(3);
    expect(b?.correct).toBe(2);
    // a won rounds 1 and 3, b won round 2.
    expect(a?.score).toBe(2);
    expect(b?.score).toBe(1);
  });

  it('preserves the requested player order', () => {
    expect(aggregateMatch(['z', 'y', 'x'], []).map((s) => s.playerId)).toEqual(['z', 'y', 'x']);
  });

  it('accumulates latency across all submissions', () => {
    const stats = aggregateMatch(['a'], [
      [{ playerId: 'a', correct: true, latencyMs: 100 }],
      [{ playerId: 'a', correct: false, latencyMs: 300 }],
    ]);
    expect(stats[0]?.totalLatencyMs).toBe(400);
    expect(meanLatencyOf(stats[0] ?? createEmptyStats('a'))).toBe(200);
  });

  it('awards no points on an all-wrong round', () => {
    const stats = aggregateMatch(['a', 'b'], [
      [
        { playerId: 'a', correct: false, latencyMs: 100 },
        { playerId: 'b', correct: false, latencyMs: 200 },
      ],
    ]);
    expect(stats.every((s) => s.score === 0)).toBe(true);
  });
});

describe('comparePlayers — tie-break chain', () => {
  const make = (over: Partial<PlayerMatchStats> & { playerId: string }): PlayerMatchStats => ({
    ...createEmptyStats(over.playerId),
    ...over,
  });

  it('ranks by score first', () => {
    const high = make({ playerId: 'a', score: 5, total: 10, correct: 5 });
    const low = make({ playerId: 'b', score: 2, total: 10, correct: 9 });
    expect(comparePlayers(high, low)).toBeLessThan(0);
  });

  it('falls back to accuracy when scores tie', () => {
    const accurate = make({ playerId: 'a', score: 3, total: 4, correct: 4 });
    const sloppy = make({ playerId: 'b', score: 3, total: 10, correct: 3 });
    expect(comparePlayers(accurate, sloppy)).toBeLessThan(0);
  });

  it('falls back to mean latency when score and accuracy tie', () => {
    const fast = make({ playerId: 'a', score: 3, total: 4, correct: 3, totalLatencyMs: 400 });
    const slow = make({ playerId: 'b', score: 3, total: 4, correct: 3, totalLatencyMs: 4000 });
    expect(comparePlayers(fast, slow)).toBeLessThan(0);
    expect(comparePlayers(slow, fast)).toBeGreaterThan(0);
  });

  it('reports an exact tie as 0', () => {
    const a = make({ playerId: 'a', score: 3, total: 4, correct: 3, totalLatencyMs: 800 });
    const b = make({ playerId: 'b', score: 3, total: 4, correct: 3, totalLatencyMs: 800 });
    expect(comparePlayers(a, b)).toBe(0);
  });

  it('sorts a full field best-first', () => {
    const field = [
      make({ playerId: 'third', score: 1, total: 5, correct: 2 }),
      make({ playerId: 'first', score: 5, total: 5, correct: 5 }),
      make({ playerId: 'second', score: 3, total: 5, correct: 4 }),
    ];
    expect(rankPlayers(field).map((s) => s.playerId)).toEqual(['first', 'second', 'third']);
  });
});

describe('buildStandings / getMatchWinner', () => {
  const stats: readonly PlayerMatchStats[] = [
    { playerId: 'a', score: 4, correct: 4, total: 5, totalLatencyMs: 2000 },
    { playerId: 'b', score: 4, correct: 3, total: 5, totalLatencyMs: 2500 },
    { playerId: 'c', score: 2, correct: 2, total: 5, totalLatencyMs: 1500 },
  ];

  it('produces sorted standings with derived accuracy and latency', () => {
    const standings = buildStandings(stats);
    expect(standings.map((s) => s.playerId)).toEqual(['a', 'b', 'c']);
    expect(standings[0]?.accuracy).toBeCloseTo(0.8, 10);
    expect(standings[0]?.meanLatencyMs).toBe(400);
  });

  it('names the winner', () => {
    expect(getMatchWinner(stats)).toBe('a');
  });

  it('returns null for a genuinely tied match', () => {
    const tied: readonly PlayerMatchStats[] = [
      { playerId: 'a', score: 3, correct: 3, total: 4, totalLatencyMs: 800 },
      { playerId: 'b', score: 3, correct: 3, total: 4, totalLatencyMs: 800 },
    ];
    expect(getMatchWinner(tied)).toBeNull();
  });

  it('handles empty and single-player inputs', () => {
    expect(getMatchWinner([])).toBeNull();
    expect(getMatchWinner([stats[0] ?? createEmptyStats('a')])).toBe('a');
  });
});