/**
 * Matiks Solo — G07 `reaction_master` engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * MECHANIC
 * --------
 * A randomized foreperiod (the wait before the stimulus) is followed by a
 * stimulus. The player taps as fast as they can. Two sub-types, both from the
 * registry:
 *
 *   `simple_reaction` -> Go trials only. Pure speed.
 *   `choice_reaction` -> Go / No-Go mix. Mindless tapping now FAILS, because
 *                        tapping a No-Go is a commission error.
 *
 * WHY THE FOREPERIOD IS RANDOMIZED
 * --------------------------------
 * A fixed delay lets a player count it out and pre-fire, which measures
 * anticipation rather than processing speed. The foreperiod is therefore drawn
 * randomly inside a level-scoped window, and the window WIDENS with level so
 * higher difficulty means less predictable timing, not just more trials.
 *
 * WHY EVERY TIMESTAMP IS INJECTED
 * -------------------------------
 * The reducer is a pure function of `(state, action.nowMs)`. Nothing here reads
 * a clock, so a whole session is replayable from a seed and a list of `nowMs`
 * values — which is exactly what makes the false-start / commission-error /
 * anticipatory branches testable without a renderer or timers.
 */

import { createRng, seedFromString } from '../prng';
import type { Rng, RngSeed } from '../prng';
import { clampLevel, levelT } from '../generators';
import { chooseExactIndices, clampInt, meanOf, medianOf, safeDivide } from './common';
import type { CategoryId, DifficultyLevel, GameId, SubType, TechniqueId } from '../types';

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export const REACTION_GAME_ID: GameId = 'reaction_master';
export const REACTION_CATEGORY_ID: CategoryId = 'speed';
export const REACTION_TECHNIQUE_ID: TechniqueId = 'reaction_time';

export const REACTION_SUB_TYPES = ['simple_reaction', 'choice_reaction'] as const;
export type ReactionSubType = (typeof REACTION_SUB_TYPES)[number];

/**
 * Sub-type -> technique, mirroring `SUB_TYPES` in `registry.ts`.
 * Both sub-types train `reaction_time`, so G07 can only ever move the `speed`
 * category and the `reaction_time` technique — never `mathematics` or `logic`.
 */
export const REACTION_TECHNIQUE_FOR_SUB_TYPE: Readonly<Record<ReactionSubType, TechniqueId>> = {
  simple_reaction: 'reaction_time',
  choice_reaction: 'reaction_time',
} as const;

/* ------------------------------------------------------------------ */
/* Timing constants                                                    */
/* ------------------------------------------------------------------ */

/** Hard floor on the foreperiod: below this, anticipation dominates. */
export const FOREPERIOD_MIN_MS = 1200;
/** Hard ceiling on the foreperiod: above this, the wait feels like a stall. */
export const FOREPERIOD_MAX_MS = 4500;

/** Window in which a tap still counts as a response to the stimulus. */
export const RESPONSE_WINDOW_MS = 1500;

/**
 * A "reaction" faster than this is physiologically implausible for a visual
 * stimulus and is flagged as anticipatory rather than silently accepted.
 *
 * It is NOT dropped: dropping it would hide the exact behaviour (pre-firing)
 * that the trainer is trying to measure and correct.
 */
export const ANTICIPATION_FLOOR_MS = 80;

/** From this level up, `choice_reaction` (Go / No-Go) becomes the default. */
export const REACTION_GONOGO_MIN_LEVEL = 5;

export const MIN_REACTION_TRIALS = 10;
export const MAX_REACTION_TRIALS = 24;

export const NO_GO_RATIO_AT_L1 = 0.15;
export const NO_GO_RATIO_AT_L10 = 0.4;
/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

/** The foreperiod window for a level. Always inside [1200, 4500] ms. */
export interface ForeperiodBounds {
  readonly min: number;
  readonly max: number;
}

/** Lower edge of the window at L1 / L10. */
export const FOREPERIOD_LOW_AT_L1 = 1200;
export const FOREPERIOD_LOW_AT_L10 = 2400;
/** Window width at L1 / L10 — wider means harder to predict. */
export const FOREPERIOD_SPREAD_AT_L1 = 600;
export const FOREPERIOD_SPREAD_AT_L10 = 2100;

export function foreperiodBoundsForLevel(level: DifficultyLevel): ForeperiodBounds {
  const t = levelT(clampLevel(level));

  const min = clampInt(
    FOREPERIOD_LOW_AT_L1 + t * (FOREPERIOD_LOW_AT_L10 - FOREPERIOD_LOW_AT_L1),
    FOREPERIOD_MIN_MS,
    FOREPERIOD_MAX_MS,
  );

  const spread = clampInt(
    FOREPERIOD_SPREAD_AT_L1 + t * (FOREPERIOD_SPREAD_AT_L10 - FOREPERIOD_SPREAD_AT_L1),
    0,
    FOREPERIOD_MAX_MS - min,
  );

  return { min, max: clampInt(min + spread, min, FOREPERIOD_MAX_MS) };
}

/** Trial count for a level: 10 at L1 growing smoothly to 24 at L10. */
export function reactionTrialCountForLevel(level: DifficultyLevel): number {
  const t = levelT(clampLevel(level));
  return clampInt(
    MIN_REACTION_TRIALS + t * (MAX_REACTION_TRIALS - MIN_REACTION_TRIALS),
    MIN_REACTION_TRIALS,
    MAX_REACTION_TRIALS,
  );
}

/**
 * Default sub-type for a level.
 *
 * Go-only below L5; Go / No-Go from L5 up, where inhibitory control starts to
 * matter and mindless tapping has to start costing something.
 */
export function defaultReactionSubTypeForLevel(level: DifficultyLevel): ReactionSubType {
  return clampLevel(level) >= REACTION_GONOGO_MIN_LEVEL ? 'choice_reaction' : 'simple_reaction';
}

/** No-Go share for a level. Always 0 for `simple_reaction`. */
export function noGoRatioForLevel(
  level: DifficultyLevel,
  subType: ReactionSubType = defaultReactionSubTypeForLevel(level),
): number {
  if (subType === 'simple_reaction') return 0;
  const t = levelT(clampLevel(level));
  return NO_GO_RATIO_AT_L1 + t * (NO_GO_RATIO_AT_L10 - NO_GO_RATIO_AT_L1);
}

/** Exact No-Go trial count. 0 for `simple_reaction`, never negative. */
export function noGoCountFor(
  trialCount: number,
  level: DifficultyLevel,
  subType: ReactionSubType = defaultReactionSubTypeForLevel(level),
): number {
  const ratio = noGoRatioForLevel(level, subType);
  return clampInt(Math.round(trialCount * ratio), 0, trialCount);
}

/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */

/** `go` = tap. `nogo` = withhold. */
export type StimulusKind = 'go' | 'nogo';

export interface ReactionTrial {
  readonly index: number;
  /** Randomized wait before the stimulus. */
  readonly foreperiodMs: number;
  readonly stimulusKind: StimulusKind;
  /** Offset from session start at which the stimulus appears. */
  readonly stimulusAtMs: number;
  /** Offset from session start after which a tap is too late. */
  readonly responseDeadlineMs: number;
}

export interface ReactionSessionPlan {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  readonly seed: RngSeed;
  readonly trials: readonly ReactionTrial[];
  readonly trialCount: number;
  readonly goCount: number;
  readonly nogoCount: number;
  readonly noGoRatio: number;
  readonly realizedNoGoRatio: number;
}

export interface CreateReactionPlanInput {
  readonly seed: RngSeed;
  readonly level: DifficultyLevel;
  /** Defaults to the level's natural sub-type (Go-only below L5). */
  readonly subType?: ReactionSubType;
  /** Override the level-derived trial count (still clamped to 10..24). */
  readonly trialCount?: number;
  readonly rng?: Rng;
}

/**
 * Build a deterministic reaction session.
 *
 * Deterministic in `(seed, level, subType, trialCount)`. No-Go trials are placed
 * by EXACT count, so a `choice_reaction` block always contains the intended
 * share of inhibition trials and a `simple_reaction` block contains none.
 */
export function createReactionPlan(input: CreateReactionPlanInput): ReactionSessionPlan {
  const level = clampLevel(input.level);
  const subType: ReactionSubType = input.subType ?? defaultReactionSubTypeForLevel(level);

  const rng =
    input.rng ?? createRng(seedFromString('reaction', String(input.seed), level, subType));

  const requested = input.trialCount ?? reactionTrialCountForLevel(level);
  const trialCount = clampInt(requested, MIN_REACTION_TRIALS, MAX_REACTION_TRIALS);

  const bounds = foreperiodBoundsForLevel(level);
  const nogoCount = noGoCountFor(trialCount, level, subType);
  const nogoSet = new Set<number>(chooseExactIndices(rng, trialCount, nogoCount));

  const trials: ReactionTrial[] = [];
  let cursorMs = 0;

  for (let i = 0; i < trialCount; i += 1) {
    const foreperiodMs = rng.int(bounds.min, bounds.max);
    const stimulusAtMs = cursorMs + foreperiodMs;

    trials.push({
      index: i,
      foreperiodMs,
      stimulusKind: nogoSet.has(i) ? 'nogo' : 'go',
      stimulusAtMs,
      responseDeadlineMs: stimulusAtMs + RESPONSE_WINDOW_MS,
    });

    cursorMs = stimulusAtMs;
  }

  const goCount = trials.filter((t) => t.stimulusKind === 'go').length;

  return {
    gameId: REACTION_GAME_ID,
    subType,
    categoryId: REACTION_CATEGORY_ID,
    techniqueId: REACTION_TECHNIQUE_ID,
    level,
    seed: input.seed,
    trials,
    trialCount,
    goCount,
    nogoCount: trials.length - goCount,
    noGoRatio: noGoRatioForLevel(level, subType),
    realizedNoGoRatio: safeDivide(trials.length - goCount, trials.length),
  };
}
/* ------------------------------------------------------------------ */
/* State machine                                                       */
/* ------------------------------------------------------------------ */

export const REACTION_PHASES = ['IDLE', 'WAITING', 'STIMULUS', 'FEEDBACK', 'COMPLETE'] as const;
export type ReactionPhase = (typeof REACTION_PHASES)[number];

/**
 * Legal transitions.
 *
 * `WAITING -> FEEDBACK` exists because a tap during the foreperiod ABORTS the
 * trial: the player fired before the stimulus, so there is nothing left to
 * measure on it. `STIMULUS` has no exit but `FEEDBACK` — a trial always ends.
 */
export const REACTION_TRANSITIONS: Readonly<Record<ReactionPhase, readonly ReactionPhase[]>> = {
  IDLE: ['WAITING'],
  WAITING: ['STIMULUS', 'FEEDBACK'],
  STIMULUS: ['FEEDBACK'],
  FEEDBACK: ['WAITING', 'COMPLETE'],
  COMPLETE: [],
} as const;

export function canReactionTransition(from: ReactionPhase, to: ReactionPhase): boolean {
  return REACTION_TRANSITIONS[from].includes(to);
}

/**
 * Every way a trial can end.
 *
 *   valid_hit        — tapped a Go in time, and not too early
 *   anticipatory     — tapped a Go, but faster than {@link ANTICIPATION_FLOOR_MS}
 *   commission_error — tapped a No-Go (the classic inhibitory-control failure)
 *   false_start      — tapped during the foreperiod, before any stimulus
 *   miss             — a Go stimulus was never answered inside the window
 *   withheld         — correctly did NOT tap a No-Go (the desired behaviour)
 */
export type ReactionEventKind =
  | 'valid_hit'
  | 'anticipatory'
  | 'commission_error'
  | 'false_start'
  | 'miss'
  | 'withheld';

export interface ReactionEvent {
  readonly trialIndex: number;
  readonly kind: ReactionEventKind;
  /** Explicit `nowMs` the action arrived at. */
  readonly atMs: number;
  /**
   * Milliseconds from stimulus onset to tap.
   *
   * `null` for `false_start` and `miss`, where there is no measurable response
   * at all. A `false_start` never produces a negative latency: the reference
   * point (stimulus onset) had not happened yet, so there is nothing to differ
   * against rather than a negative number to clamp away.
   */
  readonly latencyMs: number | null;
  /** True when the tap landed inside {@link ANTICIPATION_FLOOR_MS}. */
  readonly anticipatory: boolean;
  readonly stimulusKind: StimulusKind;
  /** Whether this outcome counts toward accuracy. */
  readonly correct: boolean;
}

export interface ReactionState {
  readonly phase: ReactionPhase;
  readonly plan: ReactionSessionPlan;
  readonly trialIndex: number;
  /** When the current trial's foreperiod began. */
  readonly trialStartedAtMs: number | null;
  /**
   * Scheduled stimulus onset for the current trial.
   *
   * Deliberately the trial's SCHEDULED time, not the moment the reducer first
   * noticed the phase change: latency must be measured from the real stimulus
   * onset, never from whenever a frame happened to poll.
   */
  readonly stimulusShownAtMs: number | null;
  readonly feedbackAtMs: number | null;
  readonly events: readonly ReactionEvent[];
}

export type ReactionAction =
  | { readonly type: 'START'; readonly nowMs: number }
  | { readonly type: 'SHOW_STIMULUS'; readonly nowMs: number }
  | { readonly type: 'TAP'; readonly nowMs: number }
  | { readonly type: 'TIMEOUT'; readonly nowMs: number }
  | { readonly type: 'ADVANCE'; readonly nowMs: number };

export type ReactionRejectionReason = 'ILLEGAL_PHASE' | 'NO_TRIAL' | 'NOT_DUE';

export interface ReactionRejection {
  readonly ok: false;
  readonly reason: ReactionRejectionReason;
  readonly message: string;
}

export type ReactionResult =
  | { readonly ok: true; readonly state: ReactionState }
  | ReactionRejection;

/** A pristine IDLE state bound to a plan. */
export function createReactionState(plan: ReactionSessionPlan): ReactionState {
  return {
    phase: 'IDLE',
    plan,
    trialIndex: 0,
    trialStartedAtMs: null,
    stimulusShownAtMs: null,
    feedbackAtMs: null,
    events: [],
  };
}

function reject(
  reason: ReactionRejectionReason,
  message: string,
): ReactionRejection {
  return { ok: false, reason, message };
}

function ok(state: ReactionState): ReactionResult {
  return { ok: true, state };
}

function trialAt(plan: ReactionSessionPlan, index: number): ReactionTrial | undefined {
  return plan.trials[index];
}

/**
 * Lazily promote WAITING -> STIMULUS once the scheduled onset has passed.
 *
 * The UI may or may not dispatch `SHOW_STIMULUS`. Either way a tap that arrives
 * after the onset is graded against the stimulus, not misread as a false start,
 * which is what keeps the state machine honest under frame-rate jitter.
 */
function promote(state: ReactionState, nowMs: number): ReactionState {
  if (state.phase !== 'WAITING') return state;

  const trial = trialAt(state.plan, state.trialIndex);
  if (!trial) return state;
  if (nowMs < trial.stimulusAtMs) return state;

  return { ...state, phase: 'STIMULUS', stimulusShownAtMs: trial.stimulusAtMs };
}
/* ------------------------------------------------------------------ */
/* Reducer                                                             */
/* ------------------------------------------------------------------ */

/**
 * Pure reaction reducer.
 *
 * Every branch is driven by an explicit `nowMs`; nothing reads a clock. Illegal
 * actions are reported as structured rejections rather than thrown, so a
 * mis-ordered UI event can never corrupt a session.
 */
export function reactionReducer(state: ReactionState, action: ReactionAction): ReactionResult {
  switch (action.type) {
    /* --- IDLE -> WAITING ------------------------------------------ */
    case 'START': {
      if (state.phase !== 'IDLE') {
        return reject('ILLEGAL_PHASE', `START requires IDLE, found ${state.phase}`);
      }
      if (!trialAt(state.plan, 0)) {
        return reject('NO_TRIAL', 'Cannot start a reaction session with no trials');
      }

      return ok({
        ...state,
        phase: 'WAITING',
        trialIndex: 0,
        trialStartedAtMs: action.nowMs,
        stimulusShownAtMs: null,
        feedbackAtMs: null,
        events: [],
      });
    }

    /* --- WAITING -> STIMULUS -------------------------------------- */
    case 'SHOW_STIMULUS': {
      if (state.phase !== 'WAITING') {
        return reject('ILLEGAL_PHASE', `SHOW_STIMULUS requires WAITING, found ${state.phase}`);
      }
      const trial = trialAt(state.plan, state.trialIndex);
      if (!trial) return reject('NO_TRIAL', `No trial at index ${state.trialIndex}`);

      return ok({ ...state, phase: 'STIMULUS', stimulusShownAtMs: trial.stimulusAtMs });
    }

    /* --- TAP ------------------------------------------------------ */
    case 'TAP': {
      const promoted = promote(state, action.nowMs);

      // Tapped before the stimulus ever appeared: a false start.
      if (promoted.phase === 'WAITING') {
        const trial = trialAt(state.plan, state.trialIndex);

        const event: ReactionEvent = {
          trialIndex: state.trialIndex,
          kind: 'false_start',
          atMs: action.nowMs,
          latencyMs: null,
          anticipatory: false,
          stimulusKind: trial?.stimulusKind ?? 'go',
          correct: false,
        };

        return ok({
          ...promoted,
          phase: 'FEEDBACK',
          feedbackAtMs: action.nowMs,
          events: [...promoted.events, event],
        });
      }

      if (promoted.phase !== 'STIMULUS') {
        return reject('ILLEGAL_PHASE', `TAP requires WAITING or STIMULUS, found ${state.phase}`);
      }

      const trial = trialAt(state.plan, state.trialIndex);
      if (!trial) return reject('NO_TRIAL', `No trial at index ${state.trialIndex}`);

      const onsetMs = promoted.stimulusShownAtMs ?? trial.stimulusAtMs;
      const latencyMs = Math.max(0, action.nowMs - onsetMs);

      let kind: ReactionEventKind;
      let correct: boolean;
      let anticipatory = false;

      if (trial.stimulusKind === 'nogo') {
        // Tapping a No-Go is the inhibitory-control failure this sub-type exists
        // to punish. The latency is still reported, but never counted as a hit.
        kind = 'commission_error';
        correct = false;
      } else if (latencyMs < ANTICIPATION_FLOOR_MS) {
        // Flagged, NOT dropped: a sub-80ms "reaction" is a pre-fire, and hiding
        // it would let anticipation masquerade as speed.
        kind = 'anticipatory';
        correct = false;
        anticipatory = true;
      } else {
        kind = 'valid_hit';
        correct = true;
      }

      const event: ReactionEvent = {
        trialIndex: state.trialIndex,
        kind,
        atMs: action.nowMs,
        latencyMs,
        anticipatory,
        stimulusKind: trial.stimulusKind,
        correct,
      };

      return ok({
        ...promoted,
        phase: 'FEEDBACK',
        feedbackAtMs: action.nowMs,
        events: [...promoted.events, event],
      });
    }
    /* --- TIMEOUT --------------------------------------------------- */
    case 'TIMEOUT': {
      const promoted = promote(state, action.nowMs);
      if (promoted.phase !== 'STIMULUS') {
        return reject('ILLEGAL_PHASE', `TIMEOUT requires STIMULUS, found ${state.phase}`);
      }

      const trial = trialAt(state.plan, state.trialIndex);
      if (!trial) return reject('NO_TRIAL', `No trial at index ${state.trialIndex}`);

      // Letting a No-Go expire unanswered is the DESIRED outcome, not a miss.
      const kind: ReactionEventKind = trial.stimulusKind === 'nogo' ? 'withheld' : 'miss';

      const event: ReactionEvent = {
        trialIndex: state.trialIndex,
        kind,
        atMs: action.nowMs,
        latencyMs: null,
        anticipatory: false,
        stimulusKind: trial.stimulusKind,
        correct: kind === 'withheld',
      };

      return ok({
        ...promoted,
        phase: 'FEEDBACK',
        feedbackAtMs: action.nowMs,
        events: [...promoted.events, event],
      });
    }

    /* --- FEEDBACK -> WAITING | COMPLETE ---------------------------- */
    case 'ADVANCE': {
      if (state.phase !== 'FEEDBACK') {
        return reject('ILLEGAL_PHASE', `ADVANCE requires FEEDBACK, found ${state.phase}`);
      }

      const nextIndex = state.trialIndex + 1;

      if (nextIndex >= state.plan.trialCount) {
        // `trialIndex` deliberately stays on the last completed trial so no
        // consumer can ever read `plan.trials[state.trialIndex]` out of range.
        return ok({ ...state, phase: 'COMPLETE', stimulusShownAtMs: null, feedbackAtMs: null });
      }

      return ok({
        ...state,
        phase: 'WAITING',
        trialIndex: nextIndex,
        trialStartedAtMs: action.nowMs,
        stimulusShownAtMs: null,
        feedbackAtMs: null,
      });
    }

    default: {
      // Exhaustiveness guard: a new action type must be handled above.
      const never: never = action;
      return reject('ILLEGAL_PHASE', `Unknown action ${JSON.stringify(never)}`);
    }
  }
}
/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

export const REACTION_EVENT_KINDS: readonly ReactionEventKind[] = [
  'valid_hit',
  'anticipatory',
  'commission_error',
  'false_start',
  'miss',
  'withheld',
];

export interface ReactionSummary {
  readonly trialCount: number;
  /** Trials that actually reached a conclusion. */
  readonly resolved: number;
  /** Latencies of `valid_hit` events only — the honest speed measure. */
  readonly validLatenciesMs: readonly number[];
  readonly medianLatencyMs: number;
  readonly meanLatencyMs: number;
  /** Fastest valid hit. 0 when no valid hit was recorded. */
  readonly bestLatencyMs: number;
  /** Slowest valid hit. 0 when no valid hit was recorded. */
  readonly worstLatencyMs: number;
  readonly validHits: number;
  readonly falseStarts: number;
  readonly commissionErrors: number;
  readonly misses: number;
  readonly anticipations: number;
  readonly withheld: number;
  /** `(validHits + withheld) / resolved`. */
  readonly accuracy: number;
  readonly outcomeCounts: Readonly<Record<ReactionEventKind, number>>;
}

/**
 * Derive the session summary from the recorded events.
 *
 * Nothing is stored twice: the summary is a pure projection of `state.events`,
 * so it can never drift out of sync with the state machine that produced it.
 */
export function summarizeReaction(state: ReactionState): ReactionSummary {
  const counts = {} as Record<ReactionEventKind, number>;
  for (const kind of REACTION_EVENT_KINDS) counts[kind] = 0;

  const validLatenciesMs: number[] = [];
  let correctCount = 0;

  for (const event of state.events) {
    counts[event.kind] += 1;
    if (event.correct) correctCount += 1;
    if (event.kind === 'valid_hit' && event.latencyMs !== null) {
      validLatenciesMs.push(Math.max(0, event.latencyMs));
    }
  }

  const resolved = state.events.length;

  return {
    trialCount: state.plan.trialCount,
    resolved,
    validLatenciesMs,
    medianLatencyMs: medianOf(validLatenciesMs),
    meanLatencyMs: meanOf(validLatenciesMs),
    bestLatencyMs: validLatenciesMs.length === 0 ? 0 : Math.min(...validLatenciesMs),
    worstLatencyMs: validLatenciesMs.length === 0 ? 0 : Math.max(...validLatenciesMs),
    validHits: counts.valid_hit,
    falseStarts: counts.false_start,
    commissionErrors: counts.commission_error,
    misses: counts.miss,
    anticipations: counts.anticipatory,
    withheld: counts.withheld,
    accuracy: safeDivide(correctCount, resolved),
    outcomeCounts: counts,
  };
}

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

/** A per-trial scoring result, before the session-level sub-type/level are attached. */
export interface ReactionTrialOutcomeRecord {
  readonly trialIndex: number;
  readonly correct: boolean;
  readonly latencyMs: number;
}

/**
 * One `AttemptLog`-shaped row per resolved trial.
 *
 * False starts and misses contribute `latencyMs: 0` — there is no measurable
 * response, and inventing a number would corrupt the `speed` metric's mean.
 * Latency is clamped at the bridge so a durable `AttemptLog` can never carry a
 * negative duration, whatever the reducer was handed.
 */
export function reactionTrialRecords(
  state: ReactionState,
): readonly ReactionTrialOutcomeRecord[] {
  return state.events.map((event) => ({
    trialIndex: event.trialIndex,
    correct: event.correct,
    latencyMs: Math.max(0, event.latencyMs ?? 0),
  }));
}