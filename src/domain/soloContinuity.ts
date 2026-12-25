/**
 * Matiks Solo — Continuous solo practice continuity (Phase 5A).
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Wave B and Wave C solo sessions are fixed "sets" of trials. This module is
 * the pure bookkeeping a Phase 5B UI needs to chain several sets of the SAME
 * sub-type into one continuous run without touching any Wave B/C scoring
 * math: it tracks how many sets were completed, aggregates cumulative
 * accuracy/trials, derives a deterministic non-colliding seed for the next
 * set, and merges played-question fingerprints into a bounded ring buffer.
 *
 * 'standard' mode (the default) carries NO behavioural change: it is pure
 * metadata, and existing trial counts are decided by the Wave B/C plan
 * builders, not here.
 */

import { seedFromString } from './prng';
import { appendFingerprints } from './questionUniqueness';
import { MIN_DIFFICULTY_LEVEL } from './types';
import type { GameId, SubType } from './types';
import type { QuestionHistory } from './questionUniqueness';

/* ------------------------------------------------------------------ */
/* Modes                                                               */
/* ------------------------------------------------------------------ */

/** How a solo run is chained. `'standard'` (default) preserves existing trial counts. */
export type SoloRunMode = 'standard' | 'continuous';

export const SOLO_RUN_MODES: readonly SoloRunMode[] = ['standard', 'continuous'];

export const DEFAULT_SOLO_RUN_MODE: SoloRunMode = 'standard';

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

/**
 * One continuous run's accumulated state.
 *
 * All counters are finite by construction and the fingerprint list is
 * bounded to `QUESTION_HISTORY_LIMIT` entries, so a run can never grow a
 * session's memory without limit on a 3 GB phone.
 */
export interface SoloContinuityState {
  readonly mode: SoloRunMode;
  readonly gameId: GameId;
  readonly subType: SubType;
  /** Difficulty level of the sets being chained. */
  readonly level: number;
  /** How many sets have been completed (0 before the first `advanceSoloSet`). */
  readonly setIndex: number;
  readonly totalTrialsCompleted: number;
  readonly totalCorrect: number;
  /** Bounded canonical fingerprints of every question/trial set played. */
  readonly seenFingerprints: readonly string[];
  readonly exhausted: boolean;
}

export interface CreateSoloContinuityInput {
  readonly gameId: GameId;
  readonly subType: SubType;
  /** Difficulty level of the run; non-finite input clamps to the minimum. */
  readonly level: number;
  /** Defaults to `'standard'`. */
  readonly mode?: SoloRunMode;
  /** Fingerprints already persisted for this game, carried into the bound. */
  readonly initialFingerprints?: readonly string[];
}

/** Build a fresh continuity state for a run that has not started yet. */
export function createSoloContinuityState(input: CreateSoloContinuityInput): SoloContinuityState {
  const mode: SoloRunMode =
    input.mode !== undefined && SOLO_RUN_MODES.includes(input.mode)
      ? input.mode
      : DEFAULT_SOLO_RUN_MODE;

  const level = Number.isFinite(input.level)
    ? Math.max(MIN_DIFFICULTY_LEVEL, Math.round(input.level))
    : MIN_DIFFICULTY_LEVEL;

  // Reuse the domain ring buffer so the initial carried-in fingerprints obey
  // the same dedupe + FIFO cap as every later merge.
  const bounded = appendFingerprints({}, input.gameId, input.initialFingerprints ?? []);

  return {
    mode,
    gameId: input.gameId,
    subType: input.subType,
    level,
    setIndex: 0,
    totalTrialsCompleted: 0,
    totalCorrect: 0,
    seenFingerprints: bounded[input.gameId] ?? [],
    exhausted: false,
  };
}

/* ------------------------------------------------------------------ */
/* Set advance                                                         */
/* ------------------------------------------------------------------ */

/** The outcome of one completed set inside a continuous run. */
export interface SoloSetResult {
  /** Trials the set actually evaluated; non-finite/negative input clamps to 0. */
  readonly trialsCompleted: number;
  /** Correct trials; clamped to `[0, trialsCompleted]`. */
  readonly correctCount: number;
  /** Canonical fingerprints the set exposed, merged into the bounded buffer. */
  readonly setFingerprints?: readonly string[];
  /** True when this set could not draw any further unique question. */
  readonly exhausted?: boolean;
}

export interface SoloSetAdvance {
  readonly state: SoloContinuityState;
  /**
   * Deterministic seed for the NEXT set. Derived from
   * `(gameId, subType, nextSeedBase, setIndex)` — the set index guarantees
   * consecutive sets never collide even when the caller reuses one seed base.
   */
  readonly nextSeed: number;
}

function finiteNonNegative(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

/**
 * Fold one completed set into the run state and derive the next set's seed.
 *
 * Pure: the input state is never mutated, counters are clamped so they can
 * never become `NaN` or negative, and the fingerprint merge is bounded by
 * `QUESTION_HISTORY_LIMIT`. Once `exhausted` is true it stays true — an
 * exhausted run may present its summary but never silently continues.
 */
export function advanceSoloSet(
  state: SoloContinuityState,
  setResult: SoloSetResult,
  nextSeedBase: number | string,
): SoloSetAdvance {
  const trials = finiteNonNegative(setResult.trialsCompleted);
  const correct = Math.min(trials, finiteNonNegative(setResult.correctCount));

  const history: QuestionHistory = { [state.gameId]: state.seenFingerprints };
  const merged = appendFingerprints(history, state.gameId, setResult.setFingerprints ?? []);

  const nextSetIndex = state.setIndex + 1;
  const nextSeed = seedFromString(
    'solo-continuity',
    state.gameId,
    state.subType,
    String(nextSeedBase),
    nextSetIndex,
  );

  const next: SoloContinuityState = {
    ...state,
    setIndex: nextSetIndex,
    totalTrialsCompleted: state.totalTrialsCompleted + trials,
    totalCorrect: state.totalCorrect + correct,
    seenFingerprints: merged[state.gameId] ?? [],
    exhausted: state.exhausted || setResult.exhausted === true,
  };

  return { state: next, nextSeed };
}

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export interface SoloRunSummary {
  readonly mode: SoloRunMode;
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: number;
  /** Completed sets — 0 before the first `advanceSoloSet`. */
  readonly setsCompleted: number;
  readonly totalTrialsCompleted: number;
  readonly totalCorrect: number;
  /** `totalCorrect / totalTrialsCompleted`; 0 (never NaN) with no trials. */
  readonly accuracy: number;
  readonly exhausted: boolean;
  /** Distinct fingerprints retained in the bounded buffer. */
  readonly uniqueQuestionsSeen: number;
}

/** Derive an honest, NaN-free cumulative summary of a continuous run. */
export function summarizeSoloRun(state: SoloContinuityState): SoloRunSummary {
  const unique = new Set<string>();
  for (const fingerprint of state.seenFingerprints) {
    if (typeof fingerprint === 'string' && fingerprint.length > 0) unique.add(fingerprint);
  }

  return {
    mode: state.mode,
    gameId: state.gameId,
    subType: state.subType,
    level: state.level,
    setsCompleted: state.setIndex,
    totalTrialsCompleted: state.totalTrialsCompleted,
    totalCorrect: state.totalCorrect,
    accuracy: state.totalTrialsCompleted > 0 ? state.totalCorrect / state.totalTrialsCompleted : 0,
    exhausted: state.exhausted,
    uniqueQuestionsSeen: unique.size,
  };
}
