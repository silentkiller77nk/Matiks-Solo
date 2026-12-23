/**
 * Matiks Solo — Wave B recording bridge.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * WHY THIS EXISTS
 * ---------------
 * The four Wave B engines each produce their own evaluation shape. Without a
 * single bridge, every game would grow its own private idea of "how an attempt
 * is recorded", and those ideas would drift apart — which is exactly how a
 * Speed game ends up writing into a Logic SkillState.
 *
 * So there is ONE path from a finished Wave B session to durable state, and it
 * routes through the same choke points Wave A uses:
 *
 *   - `recordSubTypeAttempt()`  -> adaptive profile (category + technique)
 *   - `recordBucketAttempts()`  -> weakness bucket `${gameId}::${subType}::L${level}`
 *   - `AttemptLog` / `SessionLog` rows -> the only input `metrics.ts` reads
 *   - `applyAwards()` / `applyTrainingDay()` -> XP and streak
 *
 * ISOLATION IS INHERITED, NOT RE-INVENTED
 * ---------------------------------------
 * Category and technique are resolved from the registry via
 * `getCategoryForSubType()` / `getTechniqueIdForSubType()`. G07 therefore bills
 * to `speed` + `reaction_time` and provably cannot touch `mathematics` or
 * `logic`: those stores are never handed to the mutator at all.
 *
 * XP AWARDS
 * ---------
 * Wave B is single-player, so there is no win/loss award and no Elo movement.
 * A session earns `correct` XP per clean trial plus the streak bonus when the
 * day counted — both existing `XP_AWARDS` kinds, no invented ones.
 */

import { recordSubTypeAttempts } from '../adaptive';
import type { AdaptiveProfile, RecordSubTypeResult } from '../adaptive';
import { recordBucketAttempts } from '../weakness';
import type { WeaknessTable } from '../weakness';
import {
  getCategoryForSubType,
  getGame,
  getSubType,
  getTechniqueIdForSubType,
  validateRegistry,
} from '../registry';
import type { GameDefinition, SubTypeDefinition } from '../registry';
import { applyAwards, levelForXp, streakXp } from '../xp';
import type { XpAwardKind } from '../xp';
import { applyTrainingDay } from '../streak';
import type { StreakState, StreakTransition } from '../streak';
import type { RatingTable } from '../elo';
import type { DuelStoreState } from '../duelEngine';
import type {
  AttemptLog,
  CategoryId,
  DateKey,
  GameId,
  SessionLog,
  SubType,
  TechniqueId,
} from '../types';
import {
  WAVE_B_GAME_IDS,
  WAVE_B_REGISTRY_BINDINGS,
  WAVE_B_SUB_TYPES,
  isWaveBGame,
  isWaveBSubType,
  waveBSubTypesForGame,
} from './types';
import type { WaveBSessionInput, WaveBTrialRecord } from './types';
import { clampUnit, safeDivide } from './common';

/* ------------------------------------------------------------------ */
/* Registry self-check                                                 */
/* ------------------------------------------------------------------ */

/** `getSubType` without the throw, so a bad id becomes a reported issue. */
function findSubTypeDefinition(id: SubType): SubTypeDefinition | null {
  try {
    return getSubType(id);
  } catch {
    return null;
  }
}

/** `getGame` without the throw. */
function findGameDefinition(id: GameId): GameDefinition | null {
  try {
    return getGame(id);
  } catch {
    return null;
  }
}

/**
 * Diff the expected Wave B wiring against the real registry.
 *
 * Returns human-readable issues; an empty array means every Wave B sub-type key
 * matches `registry.ts` exactly. Unit-tested alongside `validateRegistry()`.
 */
export function validateWaveBRegistry(): readonly string[] {
  const issues: string[] = [];

  // The global registry has to be internally consistent before Wave B can be.
  for (const issue of validateRegistry()) {
    issues.push(`registry: ${issue.message}`);
  }

  const boundSubTypes = new Set<SubType>();
  const boundGames = new Set<GameId>();

  for (const binding of WAVE_B_REGISTRY_BINDINGS) {
    const { gameId, subType, categoryId, techniqueId } = binding;

    if (boundSubTypes.has(subType)) {
      issues.push(`duplicate Wave B binding for sub-type ${subType}`);
    }
    boundSubTypes.add(subType);
    boundGames.add(gameId);

    if (!isWaveBSubType(subType)) {
      issues.push(`${subType} is not one of the declared Wave B sub-types`);
    }
    if (!isWaveBGame(gameId)) {
      issues.push(`${gameId} is not one of the declared Wave B games`);
    }

    const declared = findSubTypeDefinition(subType);
    if (!declared) {
      issues.push(`${subType} has no registry definition`);
      continue;
    }

    if (declared.gameId !== gameId) {
      issues.push(
        `sub-type ${subType} is declared under game ${declared.gameId}, ` +
          `but Wave B binds it to ${gameId}`,
      );
    }

    const game = findGameDefinition(gameId);
    if (!game) {
      issues.push(`${gameId} has no registry definition`);
      continue;
    }

    if (game.primaryCategory !== categoryId) {
      issues.push(
        `game ${gameId} bills to category ${game.primaryCategory}, ` +
          `but Wave B expects ${categoryId}`,
      );
    }

    const resolvedTechnique = getTechniqueIdForSubType(subType);
    if (resolvedTechnique !== techniqueId) {
      issues.push(
        `sub-type ${subType} trains technique ${String(resolvedTechnique)}, ` +
          `but Wave B expects ${String(techniqueId)}`,
      );
    }

    if (techniqueId !== null && !game.techniques.includes(techniqueId)) {
      issues.push(`game ${gameId} does not list technique ${techniqueId}`);
    }

    if (declared.label.length === 0) {
      issues.push(`sub-type ${subType} has an empty label`);
    }
  }

  /* --- completeness: nothing in Wave B may be left unbound --------- */
  for (const gameId of WAVE_B_GAME_IDS) {
    if (!boundGames.has(gameId)) {
      issues.push(`Wave B game ${gameId} has no registry binding`);
      continue;
    }

    for (const subType of waveBSubTypesForGame(gameId)) {
      if (!boundSubTypes.has(subType)) {
        issues.push(`Wave B sub-type ${subType} (game ${gameId}) has no registry binding`);
      }
    }
  }

  for (const subType of WAVE_B_SUB_TYPES) {
    if (!boundSubTypes.has(subType)) {
      issues.push(`declared Wave B sub-type ${subType} has no registry binding`);
    }
  }

  return issues;
}
/* ------------------------------------------------------------------ */
/* Session recording                                                   */
/* ------------------------------------------------------------------ */

/** A finished session plus the persisted slices it must be folded into. */
export interface WaveBRecordRequest extends WaveBSessionInput {
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
}

export interface WaveBRecordingResult {
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
  readonly attempts: readonly AttemptLog[];
  readonly session: SessionLog;
  /** One adaptive evaluation row per trial, for post-session review. */
  readonly evaluations: readonly RecordSubTypeResult[];
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
}

/**
 * Fold a finished Wave B session into adaptive, weakness and the durable logs.
 *
 * THROWS on a mis-attributed session rather than silently mis-billing it: a
 * sub-type that does not belong to `gameId`, or any trial whose sub-type belongs
 * to a different game, is a programming error and must never reach the store.
 * This is the guarantee that makes cross-category contamination impossible.
 */
export function recordWaveBSession(request: WaveBRecordRequest): WaveBRecordingResult {
  const { gameId, subType, mode, startedAtMs, endedAtMs, trials } = request;

  if (!isWaveBGame(gameId)) {
    throw new Error(`${gameId} is not a Wave B game`);
  }
  if (!isWaveBSubType(subType)) {
    throw new Error(`${subType} is not a Wave B sub-type`);
  }

  const owner = findSubTypeDefinition(subType);
  if (!owner) throw new Error(`${subType} has no registry definition`);
  if (owner.gameId !== gameId) {
    throw new Error(`Sub-type ${subType} belongs to ${owner.gameId}, not ${gameId}`);
  }

  for (const trial of trials) {
    const trialOwner = findSubTypeDefinition(trial.subType);
    if (!trialOwner) throw new Error(`Trial sub-type ${trial.subType} has no definition`);
    if (trialOwner.gameId !== gameId) {
      throw new Error(
        `Trial sub-type ${trial.subType} belongs to ${trialOwner.gameId}, ` +
          `which would bill a ${gameId} session to another game`,
      );
    }
  }

  const categoryId = getCategoryForSubType(subType);
  const techniqueId = getTechniqueIdForSubType(subType);
  const prefix = request.idPrefix ?? 'waveb';

  /* --- adaptive: routed by sub-type, the Wave A choke point --------- */
  const { profile: adaptive, results: evaluations } = recordSubTypeAttempts(
    request.adaptive,
    trials.map((trial) => ({
      subType: trial.subType,
      correct: trial.correct,
      latencyMs: Math.max(0, trial.latencyMs),
    })),
  );

  /* --- weakness: `${gameId}::${subType}::L${level}` ------------------ */
  const weakness = recordBucketAttempts(
    request.weakness,
    trials.map((trial) => ({
      gameId,
      subType: trial.subType,
      level: trial.level,
      correct: trial.correct,
      latencyMs: Math.max(0, trial.latencyMs),
    })),
  );

  /* --- durable logs: the ONLY input metrics.ts reads ---------------- */
  const attempts: AttemptLog[] = trials.map((trial, index) => ({
    id: `${prefix}:attempt:${startedAtMs.toString(36)}:${index.toString(36)}`,
    at: new Date(startedAtMs).toISOString(),
    gameId,
    subType: trial.subType,
    level: trial.level,
    categoryId: getCategoryForSubType(trial.subType),
    techniqueId: getTechniqueIdForSubType(trial.subType),
    correct: trial.correct,
    latencyMs: Math.max(0, trial.latencyMs),
  }));

  const correctCount = trials.filter((trial) => trial.correct).length;
  const accuracy = safeDivide(correctCount, trials.length);

  const session: SessionLog = {
    id: `${prefix}:session:${endedAtMs.toString(36)}`,
    gameId,
    categoryId: getGame(gameId).primaryCategory,
    mode,
    startedAt: new Date(startedAtMs).toISOString(),
    endedAt: new Date(endedAtMs).toISOString(),
    durationMs: Math.max(0, endedAtMs - startedAtMs),
    roundsPlayed: trials.length,
    correct: correctCount,
    score: request.score ?? Math.round(clampUnit(accuracy) * 100),
  };

  return { adaptive, weakness, attempts, session, evaluations, categoryId, techniqueId };
}
/* ------------------------------------------------------------------ */
/* XP & streak eligibility                                             */
/* ------------------------------------------------------------------ */

export type WaveBAward = XpAwardKind | { readonly kind: 'streak'; readonly streak: number };

export interface WaveBRewardsInput {
  readonly xp: number;
  readonly streak: StreakState;
  readonly dayKey: DateKey;
  /** Explicit ISO timestamp; never read from a clock. */
  readonly nowIso: string;
  readonly correctCount: number;
}

export interface WaveBRewards {
  readonly xpBefore: number;
  readonly xpAfter: number;
  readonly xpGained: number;
  readonly awards: readonly WaveBAward[];
  readonly levelBefore: number;
  readonly levelAfter: number;
  readonly leveledUp: boolean;
  readonly streakResult: StreakTransition;
  /** True when this session counted as a training day (started/advanced/shielded). */
  readonly streakEligible: boolean;
  readonly streakXpGranted: number;
}

/**
 * Resolve XP and streak eligibility for a finished Wave B session.
 *
 * Wave B is single-player, so there is no win/loss award: a session earns
 * `correct` XP per clean trial plus the streak bonus when the day counted.
 * Both are existing `XP_AWARDS` kinds — nothing is invented here.
 */
export function computeWaveBRewards(input: WaveBRewardsInput): WaveBRewards {
  const xpBefore = Number.isFinite(input.xp) && input.xp > 0 ? Math.floor(input.xp) : 0;
  const levelBefore = levelForXp(xpBefore);

  const streakResult = applyTrainingDay(input.streak, input.dayKey, input.nowIso);
  const streakEligible =
    streakResult.outcome === 'started' ||
    streakResult.outcome === 'advanced' ||
    streakResult.outcome === 'shielded';

  const awards: WaveBAward[] = [];

  const correctCount = Number.isFinite(input.correctCount) ? Math.max(0, Math.floor(input.correctCount)) : 0;
  for (let i = 0; i < correctCount; i += 1) awards.push('correct');

  if (streakEligible) {
    awards.push({ kind: 'streak', streak: streakResult.state.current });
  }

  const xpAfter = applyAwards(xpBefore, awards);
  const levelAfter = levelForXp(xpAfter);

  return {
    xpBefore,
    xpAfter,
    xpGained: xpAfter - xpBefore,
    awards,
    levelBefore,
    levelAfter,
    leveledUp: levelAfter > levelBefore,
    streakResult,
    streakEligible,
    streakXpGranted: streakEligible ? streakXp(streakResult.state.current) : 0,
  };
}

/* ------------------------------------------------------------------ */
/* Atomic settlement                                                   */
/* ------------------------------------------------------------------ */

/**
 * The persisted slices a Wave B settlement writes.
 *
 * Structurally identical to `duelEngine.DuelStoreState`, so Wave A and Wave B
 * populate exactly the same save document and the dashboard cannot tell which
 * wave produced a given row.
 */
export type WaveBStoreState = DuelStoreState;

export interface WaveBSettlementRequest extends WaveBRecordRequest {
  readonly economy: Readonly<{ readonly xp: number; readonly pi: number }>;
  readonly ratings: RatingTable;
  /** Carried in so `applyTrainingDay` can resolve today's gap deterministically. */
  readonly streak: StreakState;
}

export interface WaveBSettlementResult {
  readonly nextState: WaveBStoreState;
  readonly recording: WaveBRecordingResult;
  readonly rewards: WaveBRewards;
}

/**
 * Atomically settle a finished Wave B session.
 *
 * `ratings` is carried through BY REFERENCE: with no opponent there is nothing
 * to rate, so a Wave B session can never move the ladder. Every other slice is
 * rebuilt from fresh objects and the caller's inputs are never mutated.
 */
export function settleWaveBSession(request: WaveBSettlementRequest): WaveBSettlementResult {
  const recording = recordWaveBSession(request);

  const rewards = computeWaveBRewards({
    xp: request.economy.xp,
    streak: request.streak,
    dayKey: request.dayKey,
    nowIso: new Date(request.endedAtMs).toISOString(),
    correctCount: recording.session.correct,
  });

  const nextState: WaveBStoreState = {
    economy: { xp: rewards.xpAfter, pi: request.economy.pi },
    streak: rewards.streakResult.state,
    ratings: request.ratings,
    adaptive: recording.adaptive,
    weakness: recording.weakness,
  };

  return { nextState, recording, rewards };
}

/* ------------------------------------------------------------------ */
/* Engine output -> WaveBTrialRecord                                   */
/* ------------------------------------------------------------------ */

/** An engine's per-trial outcome rows, before session identity is attached. */
export interface EngineTrialOutcome {
  readonly correct: boolean;
  readonly latencyMs: number;
}

/**
 * Attach the session's sub-type and level to an engine's outcome rows.
 *
 * Every Wave B engine already exposes a `xxxTrialRecords()` bridge returning
 * this shape; this is the single place that turns them into `WaveBTrialRecord`s,
 * so no engine has to know what an `AttemptLog` is.
 */
export function attachSessionIdentity(
  records: readonly EngineTrialOutcome[],
  subType: SubType,
  level: number,
): readonly WaveBTrialRecord[] {
  return records.map((record) => ({
    subType,
    level,
    correct: record.correct,
    latencyMs: Math.max(0, record.latencyMs),
  }));
}