/**
 * Matiks Solo — Round & match scoring.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 */

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

/** One player's submission for a single round. */
export interface RoundSubmission {
  readonly playerId: string;
  readonly correct: boolean;
  /** Milliseconds taken to answer. Lower is better. */
  readonly latencyMs: number;
}

export type RoundResolutionReason =
  | 'single_correct'
  | 'first_correct_fastest'
  | 'both_wrong'
  | 'no_submissions'
  | 'exact_tie';

export interface RoundResult {
  readonly winnerId: string | null;
  readonly reason: RoundResolutionReason;
  /** Points awarded to the winner (0 when there is no winner). */
  readonly points: number;
}

export interface PlayerMatchStats {
  readonly playerId: string;
  readonly score: number;
  readonly correct: number;
  readonly total: number;
  /** Sum of latencies across ALL submissions (correct and incorrect). */
  readonly totalLatencyMs: number;
}

export interface Standing {
  readonly playerId: string;
  readonly score: number;
  readonly accuracy: number;
  readonly meanLatencyMs: number;
}

/** Points awarded to the winner of a single round. */
export const ROUND_WIN_POINTS = 1;

/* ------------------------------------------------------------------ */
/* Round resolution                                                    */
/* ------------------------------------------------------------------ */

/**
 * Resolve a round.
 *
 * Rules, in order:
 *   1. No submissions            -> no winner (`no_submissions`).
 *   2. Nobody correct            -> no winner (`both_wrong`), 0 points.
 *   3. Exactly one correct       -> that player wins.
 *   4. Multiple correct          -> fastest latency wins.
 *   5. Latencies exactly equal   -> declared a tie, no winner.
 */
export function resolveRound(submissions: readonly RoundSubmission[]): RoundResult {
  if (submissions.length === 0) {
    return { winnerId: null, reason: 'no_submissions', points: 0 };
  }

  const correct = submissions.filter((s) => s.correct);

  if (correct.length === 0) {
    return { winnerId: null, reason: 'both_wrong', points: 0 };
  }

  if (correct.length === 1) {
    const only = correct[0];
    return {
      winnerId: only ? only.playerId : null,
      reason: 'single_correct',
      points: ROUND_WIN_POINTS,
    };
  }

  // Multiple correct answers: fastest latency wins.
  const sorted = [...correct].sort((a, b) => a.latencyMs - b.latencyMs);
  const fastest = sorted[0];
  const runnerUp = sorted[1];

  if (!fastest) {
    return { winnerId: null, reason: 'no_submissions', points: 0 };
  }

  if (runnerUp && runnerUp.latencyMs === fastest.latencyMs) {
    return { winnerId: null, reason: 'exact_tie', points: 0 };
  }

  return {
    winnerId: fastest.playerId,
    reason: 'first_correct_fastest',
    points: ROUND_WIN_POINTS,
  };
}

/* ------------------------------------------------------------------ */
/* Match aggregation                                                   */
/* ------------------------------------------------------------------ */

/** Empty stats for a player who has not submitted anything yet. */
export function createEmptyStats(playerId: string): PlayerMatchStats {
  return { playerId, score: 0, correct: 0, total: 0, totalLatencyMs: 0 };
}

/**
 * Fold a list of rounds into per-player stats.
 *
 * Score comes from {@link resolveRound}; correct/total/latency come from the
 * raw submissions so accuracy and mean latency are measured over everything
 * the player actually answered. Results are returned in `playerIds` order.
 */
export function aggregateMatch(
  playerIds: readonly string[],
  rounds: ReadonlyArray<readonly RoundSubmission[]>,
): readonly PlayerMatchStats[] {
  const stats = new Map<string, PlayerMatchStats>();
  for (const id of playerIds) {
    stats.set(id, createEmptyStats(id));
  }

  for (const submissions of rounds) {
    const result = resolveRound(submissions);

    for (const submission of submissions) {
      const existing = stats.get(submission.playerId) ?? createEmptyStats(submission.playerId);
      stats.set(submission.playerId, {
        playerId: submission.playerId,
        score: existing.score,
        correct: existing.correct + (submission.correct ? 1 : 0),
        total: existing.total + 1,
        totalLatencyMs: existing.totalLatencyMs + Math.max(0, submission.latencyMs),
      });
    }

    if (result.winnerId) {
      const winner = stats.get(result.winnerId) ?? createEmptyStats(result.winnerId);
      stats.set(result.winnerId, { ...winner, score: winner.score + result.points });
    }
  }

  return playerIds.map((id) => stats.get(id) ?? createEmptyStats(id));
}

/** Accuracy in [0, 1]; 0 when the player has no submissions. */
export function accuracyOf(stats: PlayerMatchStats): number {
  if (stats.total <= 0) return 0;
  return stats.correct / stats.total;
}

/** Mean latency in ms; 0 when the player has no submissions. */
export function meanLatencyOf(stats: PlayerMatchStats): number {
  if (stats.total <= 0) return 0;
  return stats.totalLatencyMs / stats.total;
}

/**
 * Match tie-break, applied in order:
 *   1. higher score wins
 *   2. higher accuracy wins
 *   3. lower mean latency wins
 *
 * Returns a negative number when `a` ranks above `b`, a positive number when
 * `b` ranks above `a`, and 0 when the two are genuinely indistinguishable.
 */
export function comparePlayers(a: PlayerMatchStats, b: PlayerMatchStats): number {
  if (a.score !== b.score) return b.score - a.score;

  const accDiff = accuracyOf(b) - accuracyOf(a);
  if (accDiff !== 0) return accDiff > 0 ? 1 : -1;

  const latencyA = meanLatencyOf(a);
  const latencyB = meanLatencyOf(b);
  if (latencyA !== latencyB) return latencyA - latencyB;

  return 0;
}

/** Sort players into final standings using the {@link comparePlayers} order. */
export function rankPlayers(stats: readonly PlayerMatchStats[]): readonly PlayerMatchStats[] {
  return [...stats].sort(comparePlayers);
}

/** Build display-ready standings rows (sorted best-first). */
export function buildStandings(stats: readonly PlayerMatchStats[]): readonly Standing[] {
  return rankPlayers(stats).map((s) => ({
    playerId: s.playerId,
    score: s.score,
    accuracy: accuracyOf(s),
    meanLatencyMs: meanLatencyOf(s),
  }));
}

/** The winning player id, or null when the match is a genuine tie. */
export function getMatchWinner(stats: readonly PlayerMatchStats[]): string | null {
  const ranked = rankPlayers(stats);
  const first = ranked[0];
  const second = ranked[1];
  if (!first) return null;
  if (!second) return first.playerId;
  if (comparePlayers(first, second) === 0) return null;
  return first.playerId;
}