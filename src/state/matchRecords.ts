/**
 * matchRecords.ts — Builds durable log records from a settled duel.
 *
 * WHY THIS EXISTS
 * ---------------
 * `settleMatch()` in the domain updates the *derived* slices (economy, streak,
 * ratings, adaptive, weakness) but never writes `AttemptLog` / `SessionLog`
 * rows. Those two arrays are the only input the metrics engine reads, so
 * without this bridge the Progress dashboard would stay permanently empty no
 * matter how much the player trained.
 *
 * The technique routing here goes through `getTechniqueIdForSubType()`, the
 * same choke point the domain uses, so G01 arithmetic can never write into a
 * technique SkillState it does not own.
 */

import { getTechniqueIdForSubType, getCategoryForSubType } from '../domain/registry';
import type { GeneratedItem } from '../domain/generators';
import type { AttemptLog, GameMode, SessionLog } from '../domain/types';
import type { DuelState } from '../domain/duelEngine';

/** Per-round detail the UI already knows and the duel state does not persist. */
export interface RoundLatency {
  readonly roundIndex: number;
  readonly latencyMs: number;
}

let sequence = 0;

/**
 * Stable-ish unique id. The counter breaks ties within a single millisecond so
 * two logs written in the same tick never collide.
 */
function makeLogId(prefix: string, atMs: number): string {
  sequence = (sequence + 1) % 1_000_000;
  return `${prefix}:${atMs.toString(36)}:${sequence.toString(36)}`;
}

/**
 * One `AttemptLog` per round the player actually answered.
 *
 * `techniqueId` is resolved from the sub-type rather than assumed: a `null`
 * result is what keeps technique-free drills (all of G01) out of technique
 * SkillStates shared with other games.
 */
export function buildAttemptLogs(
  duel: DuelState,
  items: readonly GeneratedItem[],
  latencies: readonly RoundLatency[],
  fallbackAtMs: number,
): readonly AttemptLog[] {
  const latencyByIndex = new Map<number, number>();
  for (const entry of latencies) latencyByIndex.set(entry.roundIndex, Math.max(0, entry.latencyMs));

  // One timestamp for the whole match: attempts are attributed to the session
  // they came from, not to the moment each record happened to be serialised.
  const atMs = duel.settledAtMs ?? duel.endedAtMs ?? fallbackAtMs;

  const logs: AttemptLog[] = [];

  duel.rounds.forEach((round) => {
    const item = items[round.roundIndex];
    if (!item) return;

    logs.push({
      id: makeLogId('attempt', atMs),
      at: new Date(atMs).toISOString(),
      gameId: item.gameId,
      subType: item.subType,
      level: item.level,
      categoryId: getCategoryForSubType(item.subType),
      techniqueId: getTechniqueIdForSubType(item.subType),
      correct: round.playerScored,
      latencyMs: latencyByIndex.get(round.roundIndex) ?? 0,
    });
  });

  return logs;
}

/** One `SessionLog` summarising the whole match. */
export function buildSessionLog(
  duel: DuelState,
  fallbackAtMs: number,
): SessionLog {
  const endedAtMs = duel.endedAtMs ?? duel.settledAtMs ?? fallbackAtMs;
  const startedAtMs = duel.startedAtMs ?? endedAtMs;

  const correct = duel.rounds.filter((round) => round.playerScored).length;
  const score = duel.scores[duel.playerId] ?? 0;

  return {
    id: makeLogId('session', endedAtMs),
    gameId: duel.gameId,
    categoryId: duel.categoryId,
    mode: duel.mode as GameMode,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    durationMs: Math.max(0, endedAtMs - startedAtMs),
    roundsPlayed: duel.rounds.length,
    correct,
    score,
  };
}

/** Mean player latency across a match, for display on the result screen. */
export function meanPlayerLatency(latencies: readonly RoundLatency[]): number {
  if (latencies.length === 0) return 0;
  const total = latencies.reduce((sum, entry) => sum + Math.max(0, entry.latencyMs), 0);
  return total / latencies.length;
}