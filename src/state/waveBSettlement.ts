/**
 * Wave B settlement -> save-document fold (pure helper).
 *
 * The React layer must never re-implement any part of Wave B scoring, adaptive
 * routing, XP or streak logic. This module simply calls the domain's single
 * atomic settlement entry point (`settleWaveBSession`) and folds the resulting
 * slices + durable logs into the v2 save document in one place, so the hook's
 * `commitWaveBSession` stays a thin persistence wrapper.
 */

import { getCategorySkillState, getTechniqueLevel } from '../domain/adaptive';
import type { AdaptiveProfile } from '../domain/adaptive';
import { getCategoryForSubType, getTechniqueIdForSubType } from '../domain/registry';
import { settleWaveBSession } from '../domain/waveB/recordWaveB';
import type { WaveBRewards, WaveBSettlementResult } from '../domain/waveB/recordWaveB';
import type { WaveBTrialRecord } from '../domain/waveB/types';
import { settleWaveCSession } from '../domain/waveC/recordWaveC';
import type { WaveCSessionInput } from '../domain/waveC/types';
import type { WaveCSettlementResult } from '../domain/waveC/recordWaveC';
import type {
  CategoryId,
  DateKey,
  GameId,
  SubType,
  TechniqueId,
} from '../domain/types';
import type { MatiksSaveDataV2 } from '../storage/schema';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export interface WaveBSessionCommitInput {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: number;
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  readonly dayKey: DateKey;
  readonly trials: readonly WaveBTrialRecord[];
  /** Optional 0–100 session score; derived from accuracy when omitted. */
  readonly score?: number;
  /** Prefix for deterministic log ids. */
  readonly idPrefix?: string;
}

export type SkillDeltaDirection = 'up' | 'down' | 'hold';

export interface WaveBSkillDelta {
  readonly categoryId: CategoryId;
  readonly categoryBefore: number;
  readonly categoryAfter: number;
  readonly categoryDelta: SkillDeltaDirection;
  readonly techniqueId: TechniqueId | null;
  readonly techniqueBefore: number | null;
  readonly techniqueAfter: number | null;
  readonly techniqueDelta: SkillDeltaDirection | null;
}

export interface CommittedWaveBSession {
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
  readonly rewards: WaveBRewards;
  readonly skillDelta: WaveBSkillDelta;
  readonly attemptsCount: number;
  readonly sessionId: string;
}

export type WaveBCommitFailureReason =
  | 'not_ready'
  | 'corrupt'
  | 'invalid'
  | 'persist_failed';

export type WaveBCommitResult =
  | { readonly ok: true; readonly info: CommittedWaveBSession }
  | {
      readonly ok: false;
      readonly reason: WaveBCommitFailureReason;
      readonly error?: string;
    };

export interface AppliedWaveBSession {
  readonly next: MatiksSaveDataV2;
  readonly settlement: WaveBSettlementResult;
  readonly info: CommittedWaveBSession;
}

export type WaveCSessionCommitInput = Omit<WaveCSessionInput, 'mode'>;

export interface AppliedWaveCSession {
  readonly next: MatiksSaveDataV2;
  readonly settlement: WaveCSettlementResult;
  readonly info: CommittedWaveBSession;
}

export type WaveCCommitResult = WaveBCommitResult;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function directionBetween(before: number, after: number): SkillDeltaDirection {
  if (after > before) return 'up';
  if (after < before) return 'down';
  return 'hold';
}

function techniqueLevelOrNull(
  profile: AdaptiveProfile,
  techniqueId: TechniqueId | null,
): number | null {
  return techniqueId === null ? null : getTechniqueLevel(profile, techniqueId);
}

/* ------------------------------------------------------------------ */
/* Apply                                                               */
/* ------------------------------------------------------------------ */

/**
 * Run the domain settlement and fold it into `prev`.
 *
 * `ratings` is carried through by reference: Wave B solo sessions never move
 * the ladder, and `next.ratings === prev.ratings` holds by construction.
 * Throws only when the domain rejects a mis-attributed session (a programming
 * error); persistence/guard decisions belong to the caller.
 */
export function applyWaveBSessionToSaveData(
  prev: MatiksSaveDataV2,
  input: WaveBSessionCommitInput,
): AppliedWaveBSession {
  const settlement = settleWaveBSession({
    gameId: input.gameId,
    subType: input.subType,
    level: input.level,
    // Solo Wave B sessions are always unrated practice.
    mode: 'practice_bot',
    startedAtMs: input.startedAtMs,
    endedAtMs: input.endedAtMs,
    dayKey: input.dayKey,
    trials: input.trials,
    score: input.score,
    idPrefix: input.idPrefix ?? `waveb:${input.subType}`,
    adaptive: prev.adaptive,
    weakness: prev.weakness,
    economy: prev.economy,
    streak: prev.streak,
    ratings: prev.ratings,
  });

  const { recording, rewards, nextState } = settlement;

  const next: MatiksSaveDataV2 = {
    ...prev,
    economy: nextState.economy,
    streak: nextState.streak,
    // Same object reference as `prev.ratings`: Elo is untouched.
    ratings: nextState.ratings,
    adaptive: nextState.adaptive,
    weakness: nextState.weakness,
    logs: {
      attempts: [...prev.logs.attempts, ...recording.attempts],
      sessions: [...prev.logs.sessions, recording.session],
    },
  };

  const categoryBefore = getCategorySkillState(prev.adaptive, recording.categoryId).level;
  const categoryAfter = getCategorySkillState(nextState.adaptive, recording.categoryId).level;
  const techniqueBefore = techniqueLevelOrNull(prev.adaptive, recording.techniqueId);
  const techniqueAfter = techniqueLevelOrNull(nextState.adaptive, recording.techniqueId);

  const skillDelta: WaveBSkillDelta = {
    categoryId: recording.categoryId,
    categoryBefore,
    categoryAfter,
    categoryDelta: directionBetween(categoryBefore, categoryAfter),
    techniqueId: recording.techniqueId,
    techniqueBefore,
    techniqueAfter,
    techniqueDelta:
      techniqueBefore === null || techniqueAfter === null
        ? null
        : directionBetween(techniqueBefore, techniqueAfter),
  };

  return {
    next,
    settlement,
    info: {
      categoryId: recording.categoryId,
      techniqueId: recording.techniqueId,
      rewards,
      skillDelta,
      attemptsCount: recording.attempts.length,
      sessionId: recording.session.id,
    },
  };
}

/**
 * Apply a Wave C solo session with the same rewards and storage fold as Wave B.
 * Its ratings table is passed through by reference; only registry-owned
 * sub-types can reach adaptive and weakness records.
 */
export function applyWaveCSessionToSaveData(
  prev: MatiksSaveDataV2,
  input: WaveCSessionCommitInput,
): AppliedWaveCSession {
  const settlement = settleWaveCSession({
    ...input,
    mode: 'practice_bot',
    adaptive: prev.adaptive,
    weakness: prev.weakness,
    economy: prev.economy,
    streak: prev.streak,
    ratings: prev.ratings,
  });
  const { recording, nextState, rewards } = settlement;
  const next = {
    ...prev,
    economy: nextState.economy,
    streak: nextState.streak,
    ratings: nextState.ratings,
    adaptive: nextState.adaptive,
    weakness: nextState.weakness,
    logs: {
      attempts: [...prev.logs.attempts, ...recording.attempts],
      sessions: [...prev.logs.sessions, recording.session],
    },
  };
  const categoryBefore = getCategorySkillState(prev.adaptive, recording.categoryId).level;
  const categoryAfter = getCategorySkillState(nextState.adaptive, recording.categoryId).level;
  const techniqueBefore = techniqueLevelOrNull(prev.adaptive, recording.techniqueId);
  const techniqueAfter = techniqueLevelOrNull(nextState.adaptive, recording.techniqueId);

  return {
    next,
    settlement,
    info: {
      categoryId: recording.categoryId,
      techniqueId: recording.techniqueId,
      rewards,
      skillDelta: {
        categoryId: recording.categoryId,
        categoryBefore,
        categoryAfter,
        categoryDelta: directionBetween(categoryBefore, categoryAfter),
        techniqueId: recording.techniqueId,
        techniqueBefore,
        techniqueAfter,
        techniqueDelta:
          techniqueBefore === null || techniqueAfter === null
            ? null
            : directionBetween(techniqueBefore, techniqueAfter),
      },
      attemptsCount: recording.attempts.length,
      sessionId: recording.session.id,
    },
  };
}

/** Resolve the category + technique a sub-type bills to (never invents one). */
export function routingForSubType(subType: SubType): {
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
} {
  return {
    categoryId: getCategoryForSubType(subType),
    techniqueId: getTechniqueIdForSubType(subType),
  };
}
