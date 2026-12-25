/**
 * duelFlow.ts — Pure orchestration over `duelReducer`.
 *
 * PURE TYPESCRIPT: no React, no DOM, no clock. Every time value is passed in,
 * so the whole matchmaking → rounds → settle pipeline is deterministic and can
 * be unit-tested without a renderer. `useDuelController` is a thin React shell
 * over these functions and owns no duel logic of its own.
 *
 * This separation is what lets the G01–G04 flow and the G02 memorise/recall
 * fairness rule be verified by plain Vitest in the existing `node` environment.
 */

import { createDuelState, duelReducer } from '../../domain/duelEngine';
import type { DuelAction, DuelState } from '../../domain/duelEngine';
import { simulateBotForMode } from '../../domain/botSimulator';
import type { BotAnswer, BotProfile } from '../../domain/botSimulator';
import { getRatingEntry } from '../../domain/elo';
import type { RatingTable } from '../../domain/elo';
import { checkAnswer, canAppendKeypadInput } from '../../domain/validator';
import { isCorrectSequenceAnswer } from '../../domain/generators';
import { getGame } from '../../domain/registry';
import type { GeneratedItem } from '../../domain/generators';
import type { CategoryId, GameId, GameMode } from '../../domain/types';

import { digitIndexAt, isMemorizing, sequenceTimingFor } from './duelTiming';
import type { SequenceTiming } from './duelTiming';

/* ------------------------------------------------------------------ */
/* Pacing                                                              */
/* ------------------------------------------------------------------ */

/** Offline bot matching is immediate: no artificial pairing delay. */
export const MATCHMAKING_MS = 0;
/** Offline bot loading is immediate: round one opens right away. */
export const LOADING_MS = 0;
/** How long round feedback stays visible before the next round opens. */
export const FEEDBACK_MS = 1200;
/** Debounce on submit, guarding against double taps. */
export const SUBMIT_DEBOUNCE_MS = 150;
/** At or below this, the round timer pulses red. */
export const URGENT_MS = 5000;

/** The local player's fixed id inside a duel. */
export const PLAYER_ID = 'player';

/* ------------------------------------------------------------------ */
/* Answer grading                                                      */
/* ------------------------------------------------------------------ */

/** Grades a submitted answer against the item, honouring its input kind. */
export function gradeItemAnswer(item: GeneratedItem, submitted: string): boolean {
  if (item.inputKind === 'sequence') return isCorrectSequenceAnswer(submitted, item);

  if (item.inputKind === 'choice') {
    // Choice answers are entity names, so compare exactly (no numeric coercion).
    return submitted.length > 0 && submitted === item.answer;
  }

  const parsed = Number.parseInt(item.answer, 10);
  const expected = Number.isFinite(parsed) ? parsed : 0;
  return checkAnswer(submitted, expected, { allowNegative: item.allowNegative }).correct;
}

/** True when a keypad press may extend the current buffer. */
export function canPushKey(buffer: string, key: string, item: GeneratedItem | undefined): boolean {
  return canAppendKeypadInput({ buffer, key, allowNegative: item?.allowNegative ?? false });
}

/* ------------------------------------------------------------------ */
/* Bot setup                                                           */
/* ------------------------------------------------------------------ */

/** The category a game's Elo and bot rating are billed to. */
export function categoryIdForGame(gameId: GameId): CategoryId {
  return getGame(gameId).primaryCategory;
}

export interface BotRun {
  readonly bot: BotProfile;
  readonly answers: readonly BotAnswer[];
}

/** Build the bot identity and its pre-computed answers for one match. */
export function buildBotRun(
  items: readonly GeneratedItem[],
  ratings: RatingTable,
  gameId: GameId,
  mode: GameMode,
  seed: number | string,
): BotRun {
  const playerRating = getRatingEntry(ratings, categoryIdForGame(gameId)).rating;

  // `simulateBotForMode` owns the ranked/practice distinction: practice bots are
  // deliberately softer, ranked bots are matched to the player. It returns both
  // the profile and its answers, so identity and behaviour can never diverge.
  const run = simulateBotForMode(items, playerRating, mode, seed);

  return { bot: run.bot, answers: run.answers };
}

/* ------------------------------------------------------------------ */
/* Flow state                                                          */
/* ------------------------------------------------------------------ */

/**
 * Everything the controller owns. `duel` is the single authority for phase,
 * score, rounds and deadlines — nothing here duplicates it.
 */
export interface DuelFlow {
  readonly duel: DuelState;
  readonly bot: BotProfile;
  readonly botAnswers: readonly BotAnswer[];

  /** Player keypad buffer. */
  readonly input: string;
  /** Elapsed ms inside the current round (drives reveal + countdown). */
  readonly elapsedMs: number;
  /** Last submit timestamp, used for the debounce guard. */
  readonly lastSubmitAtMs: number | null;
}

export interface CreateFlowInput {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly items: readonly GeneratedItem[];
  readonly ratings: RatingTable;
  readonly nowMs: number;
  readonly seed?: number | string;
}

/** Create the initial flow in QUEUED, with the bot already simulated. */
export function createDuelFlow(input: CreateFlowInput): DuelFlow {
  const seed =
    input.seed ?? `${input.gameId}:${input.mode}:${input.items[0]?.id ?? 'empty'}`;

  const { bot, answers } = buildBotRun(
    input.items,
    input.ratings,
    input.gameId,
    input.mode,
    seed,
  );

  return {
    duel: createDuelState({
      matchId: `match:${input.gameId}:${String(seed)}`,
      gameId: input.gameId,
      mode: input.mode,
      items: input.items,
      playerId: PLAYER_ID,
      opponentRating: bot.rating,
      nowMs: input.nowMs,
      seed,
    }),
    bot,
    botAnswers: answers,
    input: '',
    elapsedMs: 0,
    lastSubmitAtMs: null,
  };
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

/**
 * Apply one reducer action, keeping the current state when the reducer
 * rejects it. Rejections (duplicate/late submit, illegal phase) are reported
 * rather than thrown, so a mis-ordered UI event can never corrupt a match.
 */
export function dispatchDuel(flow: DuelFlow, action: DuelAction): DuelFlow {
  const result = duelReducer(flow.duel, action);
  if (!result.ok) return flow;
  return { ...flow, duel: result.state };
}

/** Advance QUEUED → FOUND. */
export function foundMatch(flow: DuelFlow, nowMs: number): DuelFlow {
  return dispatchDuel(flow, { type: 'MATCH_FOUND', nowMs, opponentId: flow.bot.id });
}

/** Advance FOUND → LOADING. */
export function preload(flow: DuelFlow, nowMs: number): DuelFlow {
  return dispatchDuel(flow, { type: 'PRELOAD', nowMs });
}

/** Advance LOADING → ROUND_ACTIVE for round 0. */
export function readyRound(flow: DuelFlow, nowMs: number): DuelFlow {
  return dispatchDuel(flow, { type: 'READY', nowMs });
}

/**
 * Walk an offline bot flow through every pre-round phase in one synchronous
 * step. The opponent is local, so there is nothing to wait for.
 */
export function startOfflineDuel(flow: DuelFlow, nowMs: number): DuelFlow {
  let next = flow;
  if (next.duel.phase === 'QUEUED') next = foundMatch(next, nowMs);
  if (next.duel.phase === 'FOUND') next = preload(next, nowMs);
  if (next.duel.phase === 'LOADING') next = readyRound(next, nowMs);
  return next;
}

/** Record a player submission and resolve the round when both are in. */
export function submitAnswer(
  flow: DuelFlow,
  item: GeneratedItem | undefined,
  nowMs: number,
): DuelFlow {
  if (!item) return flow;
  if (flow.duel.phase !== 'ROUND_ACTIVE') return flow;

  // Debounce: swallow a second tap inside the guard window.
  if (
    flow.lastSubmitAtMs !== null &&
    nowMs - flow.lastSubmitAtMs < SUBMIT_DEBOUNCE_MS
  ) {
    return flow;
  }

  const correct = gradeItemAnswer(item, flow.input);
  const roundStartedAtMs = flow.duel.roundStartedAtMs ?? nowMs;

  const next = dispatchDuel(flow, {
    type: 'SUBMIT',
    nowMs,
    playerId: PLAYER_ID,
    answer: flow.input,
    correct,
    latencyMs: Math.max(0, nowMs - roundStartedAtMs),
  });

  return next === flow ? flow : { ...next, lastSubmitAtMs: nowMs };
}

/** Let the deadline expire for the current round. */
export function timeoutRound(flow: DuelFlow, nowMs: number): DuelFlow {
  return dispatchDuel(flow, { type: 'TIMEOUT', nowMs });
}

/**
 * Submit the simulated bot's answer for the current round.
 *
 * A round only resolves once EVERY participant has submitted, so this is not
 * optional bookkeeping — without it a duel can never advance past round one.
 *
 * No-op when the bot has already answered, the round is not live, or the
 * simulated answer is not due yet (the caller passes the wall-clock time).
 */
export function submitBotAnswer(flow: DuelFlow, nowMs: number): DuelFlow {
  const { duel } = flow;
  if (duel.phase !== 'ROUND_ACTIVE') return flow;

  const roundStart = duel.roundStartedAtMs ?? nowMs;
  const answer = flow.botAnswers[duel.roundIndex];
  if (!answer) return flow;

  // The bot answers on its own schedule, not the player's.
  if (nowMs < roundStart + answer.latencyMs) return flow;

  // Never let the bot answer past the deadline; the reducer would score it
  // incorrect as a late submission anyway, and the timeout path owns that.
  if (duel.deadlineMs !== null && nowMs > duel.deadlineMs) return flow;

  return dispatchDuel(flow, {
    type: 'SUBMIT',
    nowMs: roundStart + answer.latencyMs,
    playerId: duel.opponentId,
    answer: answer.answer,
    correct: answer.correct,
    latencyMs: answer.latencyMs,
  });
}

/** True when the bot's simulated answer for this round is due. */
export function isBotAnswerDue(flow: DuelFlow, nowMs: number): boolean {
  const { duel } = flow;
  if (duel.phase !== 'ROUND_ACTIVE') return false;
  if (duel.submissions[duel.opponentId] !== undefined) return false;

  const answer = flow.botAnswers[duel.roundIndex];
  if (!answer) return false;

  const roundStart = duel.roundStartedAtMs ?? nowMs;
  return nowMs >= roundStart + answer.latencyMs;
}

/** ROUND_RESOLVED → next ROUND_ACTIVE, or → MATCH_ENDED on the last round. */
export function nextRound(flow: DuelFlow, nowMs: number): DuelFlow {
  const next = dispatchDuel(flow, { type: 'NEXT_ROUND', nowMs });
  // Never leak the previous round's buffer (numeric digits or a choice value)
  // into the next round's input state.
  return next === flow ? flow : { ...next, input: '' };
}

/** MATCH_ENDED → SETTLED. */
export function settleDuel(flow: DuelFlow, nowMs: number): DuelFlow {
  return dispatchDuel(flow, { type: 'SETTLE', nowMs });
}

/** Append a keypad character, respecting the input kind, cap and minus rule. */
export function pushKey(flow: DuelFlow, key: string, item: GeneratedItem | undefined): DuelFlow {
  if (item?.inputKind === 'choice') return flow;
  if (!canPushKey(flow.input, key, item)) return flow;
  return { ...flow, input: key === 'backspace' ? flow.input.slice(0, -1) : flow.input + key };
}

/**
 * Replace the buffer with an exact choice value (G03 choice puzzles).
 * When the item is supplied, reject choice input on numeric/sequence items.
 */
export function chooseAnswer(
  flow: DuelFlow,
  value: string,
  item?: GeneratedItem,
): DuelFlow {
  if (item !== undefined && item.inputKind !== 'choice') return flow;
  return { ...flow, input: value };
}

/** Clear the buffer. */
export function clearInput(flow: DuelFlow): DuelFlow {
  return { ...flow, input: '' };
}

/** Advance the round clock. Does NOT touch the duel deadline. */
export function tick(flow: DuelFlow, elapsedMs: number): DuelFlow {
  return { ...flow, elapsedMs };
}

/* ------------------------------------------------------------------ */
/* Projection (derived, never stored)                                  */
/* ------------------------------------------------------------------ */

export type RoundFeedbackKind = 'correct' | 'wrong' | null;

export interface DuelView {
  readonly phase: DuelState['phase'];
  readonly item: GeneratedItem | undefined;
  readonly timing: SequenceTiming;

  readonly playerScore: number;
  readonly botScore: number;
  readonly roundIndex: number;
  readonly roundCount: number;

  /** Milliseconds left before the deadline; 0 when the round is not live. */
  readonly remainingMs: number;
  readonly urgent: boolean;

  /** Digits revealed so far, or -1 once the reveal has finished. */
  readonly revealedDigitIndex: number;
  readonly revealDone: boolean;
  /** True while a G02 reveal is running and the keypad must stay locked. */
  readonly memorizing: boolean;

  readonly inputEnabled: boolean;
  readonly canSubmit: boolean;
  readonly isChoice: boolean;

  readonly feedback: RoundFeedbackKind;
  readonly matchOver: boolean;
}

/**
 * Derive everything the HUD needs from a flow, in one pure pass.
 *
 * Nothing here is stored: scores come from `duel.scores`, the deadline from
 * `duel.deadlineMs`, and the reveal state from `elapsedMs` against the item's
 * own display budget. That is what keeps the controller from ever drifting out
 * of sync with the reducer.
 */
export function projectDuel(flow: DuelFlow): DuelView {
  const { duel } = flow;
  const item = duel.items[duel.roundIndex];
  const timing = sequenceTimingFor(item);

  const playerScore = duel.scores[PLAYER_ID] ?? 0;
  const botScore = duel.scores[duel.opponentId] ?? 0;

  const live = duel.phase === 'ROUND_ACTIVE';
  const deadline = duel.deadlineMs;
  const roundStart = duel.roundStartedAtMs ?? 0;

  // The deadline is absolute; `elapsedMs` is relative to round start, so the
  // absolute "now" is reconstructed rather than stored a second time.
  const remainingMs =
    live && deadline !== null ? Math.max(0, deadline - (roundStart + flow.elapsedMs)) : 0;

  const memorizing = live && isMemorizing(flow.elapsedMs, timing);

  // Index of the digit currently on screen; -1 before the lead-in and after.
  const revealedDigitIndex = revealIndexFor(flow, timing, live);

  const isChoice = item?.inputKind === 'choice';
  const hasInput = flow.input.length > 0;

  const lastRound = duel.rounds[duel.rounds.length - 1];
  const feedback: RoundFeedbackKind =
    duel.phase === 'ROUND_RESOLVED' && lastRound
      ? lastRound.playerScored
        ? 'correct'
        : 'wrong'
      : null;

  return {
    phase: duel.phase,
    item,
    timing,
    playerScore,
    botScore,
    roundIndex: duel.roundIndex,
    roundCount: duel.roundCount,
    remainingMs,
    urgent: live && remainingMs > 0 && remainingMs <= URGENT_MS,
    revealedDigitIndex,
    revealDone: timing.isSequence ? revealedDigitIndex === -1 : true,
    memorizing,
    inputEnabled: live && !memorizing,
    canSubmit: live && !memorizing && hasInput,
    isChoice,
    feedback,
    matchOver: duel.phase === 'MATCH_ENDED' || duel.phase === 'SETTLED',
  };
}

/**
 * The reveal index is delegated to `duelTiming.digitIndexAt`, which owns the
 * lead-in constant. Re-deriving it here would risk the two drifting apart.
 */
function revealIndexFor(flow: DuelFlow, timing: SequenceTiming, live: boolean): number {
  if (!timing.isSequence || !live) return -1;
  return digitIndexAt(flow.elapsedMs, timing);
}