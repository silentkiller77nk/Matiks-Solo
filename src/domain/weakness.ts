/**
 * Matiks Solo — Weakness detection & difficulty mixing.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * Stats are bucketed by `${gameId}::${subType}::L${level}` so that a player
 * who is fine at Logic L3 but collapsing at Logic L7 is diagnosed precisely.
 */

import { createRng } from './prng';
import { getSubType, getTargetLatencyMsForSubType } from './registry';
import { MAX_DIFFICULTY_LEVEL, MIN_DIFFICULTY_LEVEL, SUB_TYPE_IDS } from './types';
import type { BucketKey, DifficultyLevel, GameId, SubType } from './types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** A bucket needs at least this many attempts before it can be judged. */
export const MIN_ATTEMPTS = 5;

/** Flag as weak when accuracy falls below this. */
export const WEAK_ACCURACY_THRESHOLD = 0.65;

/** Flag as slow when mean latency exceeds this multiple of the target. */
export const SLOW_LATENCY_FACTOR = 1.35;

/** Share of the next difficulty mix reserved for weak buckets. */
export const WEAK_MIX_RATIO = 0.6;

/** Share reserved for standard progression. */
export const STANDARD_MIX_RATIO = 0.4;

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface BucketStats {
  readonly attempts: number;
  readonly correct: number;
  readonly wrong: number;
  readonly totalLatencyMs: number;
}

/** Map of bucket key -> stats. */
export type WeaknessTable = Readonly<Record<BucketKey, BucketStats>>;

export type BucketFlag = 'weak_accuracy' | 'slow_latency';

export interface WeaknessReport {
  readonly key: BucketKey;
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: DifficultyLevel;
  readonly attempts: number;
  readonly correct: number;
  readonly wrong: number;
  readonly accuracy: number;
  readonly avgLatencyMs: number;
  readonly targetLatencyMs: number;
  readonly flags: readonly BucketFlag[];
  readonly isWeak: boolean;
  readonly isSlow: boolean;
}

export interface DropOffLevel {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: DifficultyLevel;
  /** Accuracy at this level. */
  readonly accuracy: number;
  /** Accuracy at the level below, or null at L1. */
  readonly previousAccuracy: number | null;
  readonly delta: number;
}

export interface WeaknessAnalysis {
  /** Buckets flagged weak or slow, ranked worst-first. */
  readonly weakSubTypes: readonly WeaknessReport[];
  /** Only buckets flagged for latency, ranked slowest-first. */
  readonly slowSubTypes: readonly WeaknessReport[];
  /** Levels where accuracy fell off sharply versus the level below. */
  readonly dropOffLevels: readonly DropOffLevel[];
  /** Every bucket with enough data, ranked worst-first. */
  readonly allBuckets: readonly WeaknessReport[];
}

export interface DifficultyPick {
  readonly key: BucketKey;
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: DifficultyLevel;
  readonly source: 'weak' | 'standard';
}

export interface DifficultyMix {
  readonly picks: readonly DifficultyPick[];
  readonly weakCount: number;
  readonly standardCount: number;
}

/* ------------------------------------------------------------------ */
/* Key helpers                                                         */
/* ------------------------------------------------------------------ */

export const BUCKET_SEPARATOR = '::';

/** Build a bucket key. */
export function makeBucketKey(
  gameId: GameId,
  subType: SubType,
  level: DifficultyLevel,
): BucketKey {
  return `${gameId}${BUCKET_SEPARATOR}${subType}${BUCKET_SEPARATOR}L${level}`;
}

export interface ParsedBucketKey {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: DifficultyLevel;
}

/** Parse a bucket key, returning null when it is malformed. */
export function parseBucketKey(key: BucketKey): ParsedBucketKey | null {
  const parts = key.split(BUCKET_SEPARATOR);
  if (parts.length !== 3) return null;

  const [gameId, subType, levelPart] = parts;
  if (!gameId || !subType || !levelPart) return null;
  if (!levelPart.startsWith('L')) return null;

  const level = Number.parseInt(levelPart.slice(1), 10);
  if (!Number.isFinite(level)) return null;

  return { gameId: gameId as GameId, subType: subType as SubType, level };
}

/** Empty stats for a bucket that has never been played. */
export function createEmptyBucket(): BucketStats {
  return { attempts: 0, correct: 0, wrong: 0, totalLatencyMs: 0 };
}

/** Fold one attempt into a bucket, returning a new table. */
export function recordBucketAttempt(
  table: WeaknessTable,
  input: {
    readonly gameId: GameId;
    readonly subType: SubType;
    readonly level: DifficultyLevel;
    readonly correct: boolean;
    readonly latencyMs: number;
  },
): WeaknessTable {
  const key = makeBucketKey(input.gameId, input.subType, input.level);
  const current = table[key] ?? createEmptyBucket();

  return {
    ...table,
    [key]: {
      attempts: current.attempts + 1,
      correct: current.correct + (input.correct ? 1 : 0),
      wrong: current.wrong + (input.correct ? 0 : 1),
      totalLatencyMs: current.totalLatencyMs + Math.max(0, input.latencyMs),
    },
  };
}

/** Record a batch of attempts in order. */
export function recordBucketAttempts(
  table: WeaknessTable,
  attempts: ReadonlyArray<{
    readonly gameId: GameId;
    readonly subType: SubType;
    readonly level: DifficultyLevel;
    readonly correct: boolean;
    readonly latencyMs: number;
  }>,
): WeaknessTable {
  let next = table;
  for (const attempt of attempts) {
    next = recordBucketAttempt(next, attempt);
  }
  return next;
}

export function bucketAccuracy(stats: BucketStats): number {
  if (stats.attempts <= 0) return 0;
  return stats.correct / stats.attempts;
}

export function bucketAvgLatency(stats: BucketStats): number {
  if (stats.attempts <= 0) return 0;
  return stats.totalLatencyMs / stats.attempts;
}

/* ------------------------------------------------------------------ */
/* Flagging                                                            */
/* ------------------------------------------------------------------ */

/**
 * Build a full report for one bucket.
 *
 * A bucket is only judged once it has >= {@link MIN_ATTEMPTS} attempts;
 * below that it carries no flags and is reported as neither weak nor slow.
 *
 *   weak_accuracy : accuracy < 0.65
 *   slow_latency  : avgLatencyMs > 1.35 * targetLatencyMs
 */
export function reportBucket(key: BucketKey, stats: BucketStats): WeaknessReport {
  const parsed = parseBucketKey(key);
  const gameId = parsed?.gameId ?? ('unknown' as GameId);
  const subType = parsed?.subType ?? ('unknown' as SubType);
  const level = parsed?.level ?? 1;

  const accuracy = bucketAccuracy(stats);
  const avgLatencyMs = bucketAvgLatency(stats);

  let targetLatencyMs = 0;
  try {
    targetLatencyMs = getTargetLatencyMsForSubType(subType);
  } catch {
    targetLatencyMs = 0;
  }

  const qualifies = stats.attempts >= MIN_ATTEMPTS;

  const flags: BucketFlag[] = [];
  if (qualifies && accuracy < WEAK_ACCURACY_THRESHOLD) flags.push('weak_accuracy');
  if (qualifies && avgLatencyMs > SLOW_LATENCY_FACTOR * targetLatencyMs) {
    flags.push('slow_latency');
  }

  return {
    key,
    gameId,
    subType,
    level,
    attempts: stats.attempts,
    correct: stats.correct,
    wrong: stats.wrong,
    accuracy,
    avgLatencyMs,
    targetLatencyMs,
    flags,
    isWeak: flags.includes('weak_accuracy'),
    isSlow: flags.includes('slow_latency'),
  };
}

/**
 * Severity score used for ranking. Higher is worse.
 * Accuracy shortfall dominates; latency overshoot is a secondary signal.
 */
function severityOf(report: WeaknessReport): number {
  let severity = 0;

  if (report.isWeak) {
    // 0 accuracy -> 1.0 ; 0.65 accuracy -> 0.0
    severity += (WEAK_ACCURACY_THRESHOLD - report.accuracy) / WEAK_ACCURACY_THRESHOLD;
  }

  if (report.isSlow && report.targetLatencyMs > 0) {
    const overshoot = report.avgLatencyMs / (SLOW_LATENCY_FACTOR * report.targetLatencyMs);
    severity += Math.min(1, overshoot - 1);
  }

  // More data means a more trustworthy diagnosis, so nudge slightly.
  severity += Math.min(0.25, report.attempts / 200);

  return severity;
}

/* ------------------------------------------------------------------ */
/* Analysis                                                            */
/* ------------------------------------------------------------------ */

/** A level counts as a drop-off when accuracy fell by at least this much. */
export const DROP_OFF_DELTA = 0.15;

/**
 * Analyse the whole weakness table.
 *
 * Returns ranked weak sub-types, slow sub-types, and the difficulty levels
 * where performance fell off relative to the level immediately below.
 */
export function analyzeWeaknesses(table: WeaknessTable): WeaknessAnalysis {
  const allBuckets: WeaknessReport[] = [];

  for (const [key, stats] of Object.entries(table)) {
    if (stats.attempts < MIN_ATTEMPTS) continue;
    allBuckets.push(reportBucket(key, stats));
  }

  // Worst-first by severity, then by accuracy ascending as a stable tiebreak.
  const ranked = [...allBuckets].sort((a, b) => {
    const diff = severityOf(b) - severityOf(a);
    if (diff !== 0) return diff;
    return a.accuracy - b.accuracy;
  });

  const weakSubTypes = ranked.filter((r) => r.isWeak || r.isSlow);

  const slowSubTypes = ranked
    .filter((r) => r.isSlow)
    .sort((a, b) => b.avgLatencyMs - a.avgLatencyMs);

  /* --- drop-off levels ------------------------------------------- */
  const dropOffLevels: DropOffLevel[] = [];

  // Group judged buckets by game + sub-type so levels can be compared.
  const series = new Map<string, WeaknessReport[]>();
  for (const report of allBuckets) {
    const groupKey = `${report.gameId}${BUCKET_SEPARATOR}${report.subType}`;
    const existing = series.get(groupKey);
    if (existing) existing.push(report);
    else series.set(groupKey, [report]);
  }

  for (const reports of series.values()) {
    const byLevel = new Map<number, WeaknessReport>();
    for (const report of reports) byLevel.set(report.level, report);

    const levels = [...byLevel.keys()].sort((a, b) => a - b);

    for (const level of levels) {
      const current = byLevel.get(level);
      if (!current) continue;

      const previous = byLevel.get(level - 1);
      const previousAccuracy = previous ? previous.accuracy : null;

      // Without a level below to compare against, only an outright failure
      // (accuracy under the weak threshold) counts as a drop-off.
      const delta =
        previousAccuracy === null
          ? current.accuracy - WEAK_ACCURACY_THRESHOLD
          : current.accuracy - previousAccuracy;

      if (delta <= -DROP_OFF_DELTA) {
        const dropOff: DropOffLevel = {
          gameId: current.gameId,
          subType: current.subType,
          level,
          accuracy: current.accuracy,
          previousAccuracy,
          delta,
        };
        dropOffLevels.push(dropOff);
      }
    }
  }

  dropOffLevels.sort((a, b) => a.delta - b.delta);

  return { weakSubTypes, slowSubTypes, dropOffLevels, allBuckets: ranked };
}

/* ------------------------------------------------------------------ */
/* Difficulty mixing                                                   */
/* ------------------------------------------------------------------ */

/**
 * Highest level a player has demonstrated competence at for a sub-type.
 * Returns 0 when the sub-type has never been played, so progression starts it
 * at {@link MIN_DIFFICULTY_LEVEL}.
 */
function highestPassedLevel(reports: readonly WeaknessReport[], subType: SubType): number {
  let best = 0;

  for (const report of reports) {
    if (report.subType !== subType) continue;
    if (report.accuracy >= WEAK_ACCURACY_THRESHOLD && !report.isSlow) {
      best = Math.max(best, report.level);
    }
  }

  return best;
}

/** Next difficulty level to offer for a sub-type, clamped to the valid range. */
function nextLevelFor(reports: readonly WeaknessReport[], subType: SubType): DifficultyLevel {
  const passed = highestPassedLevel(reports, subType);
  return Math.min(MAX_DIFFICULTY_LEVEL, Math.max(MIN_DIFFICULTY_LEVEL, passed + 1));
}

/**
 * Choose the next batch of difficulty buckets.
 *
 * Roughly {@link WEAK_MIX_RATIO} (60%) of the picks come from flagged weak
 * buckets and {@link STANDARD_MIX_RATIO} (40%) follow standard progression
 * (the highest level the player has passed for that sub-type, plus one).
 *
 * When there are not enough weak buckets to fill the quota, the remainder is
 * backfilled from standard progression so the mix is always the requested
 * length. `random` is injected for deterministic tests.
 */
export function pickNextDifficultyMix(
  table: WeaknessTable,
  options: {
    readonly count?: number;
    /**
     * Injected uniform source in [0, 1).
     *
     * Defaults to a DETERMINISTIC RNG derived from the table's own keys, so an
     * omitted `random` still yields a reproducible mix. `Math.random` is
     * deliberately never used — domain logic must stay pure and testable.
     */
    readonly random?: () => number;
  } = {},
): DifficultyMix {
  const count = Math.max(0, options.count ?? 5);

  const random =
    options.random ??
    (() => {
      // Seed from the sorted bucket keys so the same table always mixes the
      // same way, while different tables diverge. `next` is a closure over the
      // RNG state, so it is safe to hand out as a bare function.
      const keys = Object.keys(table).sort();
      return createRng(`weakness-mix:${keys.join('|')}:${count}`).next;
    })();

  const analysis = analyzeWeaknesses(table);
  const picks: DifficultyPick[] = [];
  const usedKeys = new Set<BucketKey>();

  const take = (pick: DifficultyPick): boolean => {
    if (usedKeys.has(pick.key)) return false;
    usedKeys.add(pick.key);
    picks.push(pick);
    return true;
  };

  /* --- weak pool (ranked worst-first, then shuffled) --------------- */
  const shuffledWeak = [...analysis.weakSubTypes];
  for (let i = shuffledWeak.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const a = shuffledWeak[i];
    const b = shuffledWeak[j];
    if (!a || !b) continue;
    shuffledWeak[i] = b;
    shuffledWeak[j] = a;
  }

  /* --- standard pool ---------------------------------------------- */
  // Every sub-type in the registry is a candidate, so the pool is always
  // large enough to satisfy the quota. Played sub-types come first so
  // progression is favoured over cold starts; unplayed sub-types enter at
  // their starting difficulty.
  const played = new Set<SubType>();
  for (const [key] of Object.entries(table)) {
    const parsed = parseBucketKey(key);
    if (parsed) played.add(parsed.subType);
  }

  const orderedSubTypes: SubType[] = [
    ...SUB_TYPE_IDS.filter((s) => played.has(s)),
    ...SUB_TYPE_IDS.filter((s) => !played.has(s)),
  ];

  const standardPool: DifficultyPick[] = orderedSubTypes.map((subType) => {
    const level = nextLevelFor(analysis.allBuckets, subType);
    const gameId = getSubType(subType).gameId;
    return {
      key: makeBucketKey(gameId, subType, level),
      gameId,
      subType,
      level,
      source: 'standard',
    };
  });

  /* --- fill weak quota --------------------------------------------- */
  const weakQuota = Math.min(Math.round(count * WEAK_MIX_RATIO), count);
  for (const report of shuffledWeak) {
    if (picks.filter((p) => p.source === 'weak').length >= weakQuota) break;
    take({
      key: report.key,
      gameId: report.gameId,
      subType: report.subType,
      level: report.level,
      source: 'weak',
    });
  }

  /* --- fill standard quota ----------------------------------------- */
  for (const candidate of standardPool) {
    if (picks.length >= count) break;
    if (picks.filter((p) => p.source === 'standard').length >= count - weakQuota) break;
    take(candidate);
  }

  /* --- backfill ----------------------------------------------------- */
  // Either quota may be short of data; top up from whatever remains so the
  // mix always reaches the requested length when the registry allows it.
  for (const candidate of standardPool) {
    if (picks.length >= count) break;
    take(candidate);
  }

  for (const report of analysis.weakSubTypes) {
    if (picks.length >= count) break;
    take({
      key: report.key,
      gameId: report.gameId,
      subType: report.subType,
      level: report.level,
      source: report.isWeak || report.isSlow ? 'weak' : 'standard',
    });
  }

  return {
    picks: picks.slice(0, count),
    weakCount: picks.slice(0, count).filter((p) => p.source === 'weak').length,
    standardCount: picks.slice(0, count).filter((p) => p.source === 'standard').length,
  };
}