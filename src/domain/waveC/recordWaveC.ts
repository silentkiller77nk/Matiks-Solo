/**
 * Matiks Solo — Wave C recording and settlement bridge.
 *
 * PURE TYPESCRIPT. Wave C trials are routed through the shared adaptive,
 * weakness, logging, XP and streak helpers; solo settlement never rates Elo.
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
} from '../registry';
import { computeWaveBRewards } from '../waveB/recordWaveB';
import type { WaveBRewards } from '../waveB/recordWaveB';
import { safeDivide, clampUnit } from '../waveB/common';
import type { RatingTable } from '../elo';
import type { DuelStoreState } from '../duelEngine';
import type {
  AttemptLog,
  CategoryId,
  SessionLog,
  SubType,
  TechniqueId,
} from '../types';
import {
  isWaveCGame,
  isWaveCSubType,
} from './types';
import type { WaveCSessionInput, WaveCTrialRecord } from './types';

export interface WaveCRecordRequest extends WaveCSessionInput {
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
}

export interface WaveCRecordingResult {
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
  readonly attempts: readonly AttemptLog[];
  readonly session: SessionLog;
  readonly evaluations: readonly RecordSubTypeResult[];
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
}

export type WaveCRewards = WaveBRewards;
export type WaveCStoreState = DuelStoreState;

export interface WaveCSettlementRequest extends WaveCRecordRequest {
  readonly economy: Readonly<{ readonly xp: number; readonly pi: number }>;
  readonly ratings: RatingTable;
  readonly streak: import('../streak').StreakState;
}

export interface WaveCSettlementResult {
  readonly nextState: WaveCStoreState;
  readonly recording: WaveCRecordingResult;
  readonly rewards: WaveCRewards;
}

/** Record a completed Wave C session, rejecting cross-game billing. */
export function recordWaveCSession(request: WaveCRecordRequest): WaveCRecordingResult {
  const { gameId, subType, mode, startedAtMs, endedAtMs, trials } = request;
  if (!isWaveCGame(gameId)) throw new Error(`${gameId} is not a Wave C game`);
  if (!isWaveCSubType(subType)) throw new Error(`${subType} is not a Wave C sub-type`);
  if (mode !== 'practice_bot') throw new Error('Wave C sessions must use practice_bot mode');

  const owner = getSubType(subType);
  if (owner.gameId !== gameId) {
    throw new Error(`Sub-type ${subType} belongs to ${owner.gameId}, not ${gameId}`);
  }
  for (const trial of trials) {
    if (!isWaveCSubType(trial.subType)) {
      throw new Error(`${trial.subType} is not a Wave C sub-type`);
    }
    const trialOwner = getSubType(trial.subType);
    if (trialOwner.gameId !== gameId) {
      throw new Error(`Trial sub-type ${trial.subType} belongs to ${trialOwner.gameId}, not ${gameId}`);
    }
  }

  const categoryId = getCategoryForSubType(subType);
  const techniqueId = getTechniqueIdForSubType(subType);
  const prefix = request.idPrefix ?? `wavec:${subType}`;
  const { profile: adaptive, results: evaluations } = recordSubTypeAttempts(
    request.adaptive,
    trials.map((trial) => ({
      subType: trial.subType,
      correct: trial.correct,
      latencyMs: Math.max(0, trial.latencyMs),
    })),
  );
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
    score: request.score ?? Math.round(clampUnit(safeDivide(correctCount, trials.length)) * 100),
  };

  return { adaptive, weakness, attempts, session, evaluations, categoryId, techniqueId };
}

/** Settle a Wave C solo session while preserving the ratings table by reference. */
export function settleWaveCSession(request: WaveCSettlementRequest): WaveCSettlementResult {
  const recording = recordWaveCSession(request);
  const rewards = computeWaveBRewards({
    xp: request.economy.xp,
    streak: request.streak,
    dayKey: request.dayKey,
    nowIso: new Date(request.endedAtMs).toISOString(),
    correctCount: recording.session.correct,
  });
  const nextState: WaveCStoreState = {
    economy: { xp: rewards.xpAfter, pi: request.economy.pi },
    streak: rewards.streakResult.state,
    ratings: request.ratings,
    adaptive: recording.adaptive,
    weakness: recording.weakness,
  };
  return { nextState, recording, rewards };
}

/** Attach one session's registry sub-type and level to raw engine outcomes. */
export function attachWaveCSessionIdentity(
  records: readonly { readonly correct: boolean; readonly latencyMs: number }[],
  subType: SubType,
  level: number,
): readonly WaveCTrialRecord[] {
  return records.map((record) => ({
    subType,
    level,
    correct: record.correct,
    latencyMs: Math.max(0, record.latencyMs),
  }));
}

export type WaveCEngineTrialOutcome = {
  readonly correct: boolean;
  readonly latencyMs: number;
};

export type WaveCSubTypeId = WaveCSessionInput['subType'];
