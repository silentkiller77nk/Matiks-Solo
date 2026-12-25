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
import type { DuelAction, DuelSessionMode, DuelState } from '../../domain/duelEngine';
import { effectiveBotRating, simulateBotAnswer, simulateBotForMode } from '../../domain/botSimulator';
import type { BotAnswer, BotProfile } from '../../domain/botSimulator';
import { getRatingEntry } from '../../domain/elo';
import type { RatingTable } from '../../domain/elo';
import { checkAnswer, canAppendKeypadInput } from '../../domain/validator';
import { isCorrectSequenceAnswer } from '../../domain/generators';
import { getGame } from '../../domain/registry';
import type { GeneratedItem } from '../../domain/generators';
import type { CategoryId, GameId, GameMode } from '../../domain/types';
import { createRng, seedFromString } from '../../domain/prng';
import { fingerprintGeneratedItem } from '../../domain/questionUniqueness';
import type { QuestionAttemptGenerator } from '../../domain/questionUniqueness';
import { drawEndlessItem } from '../../domain/sessionBuilder';
import type { SessionStoreState } from '../../domain/sessionBuilder';
import { createInitialAdaptiveProfile } from '../../domain/adaptive';
import { XP_AWARDS } from '../../domain/xp';

import { digitIndexAt, isMemorizing, sequenceTimingFor } from './duelTiming';
import type { SequenceTiming } from './duelTiming';

export type { DuelSessionMode } from '../../domain/duelEngine';

/** The only exhaustion reason an endless duel can report (Phase 5A). */
export type DuelExhaustionCode = 'QUESTION_POOL_EXHAUSTED';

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
 * Endless generation config (Phase 5A).
 *
 * Every field is optional: production callers pass a `storeState` (for the
 * adaptive base level) and the persisted `historyFingerprints`; tests may
 * inject a finite `itemGenerator` to force `QUESTION_POOL_EXHAUSTED`.
 */
export interface EndlessDuelConfig {
  /** Adaptive store slice used to derive generated levels. */
  readonly storeState?: SessionStoreState;
  /** Persisted per-game fingerprints to avoid repeating recent questions. */
  readonly historyFingerprints?: readonly string[];
  /** Per-draw attempt cap; clamped to `MAX_GENERATION_ATTEMPTS` by the domain. */
  readonly maxAttempts?: number;
  /** Generator override — a deterministic test seam for finite pools. */
  readonly itemGenerator?: QuestionAttemptGenerator<GeneratedItem>;
}

/** Internal immutable runtime captured from `EndlessDuelConfig` at creation. */
export interface EndlessDuelRuntime {
  readonly storeState: SessionStoreState;
  readonly historyFingerprints: readonly string[];
  readonly maxAttempts?: number;
  readonly itemGenerator?: QuestionAttemptGenerator<GeneratedItem>;
}

/** Fresh-player store slice: the documented default when none is supplied. */
const FRESH_ENDLESS_STORE: SessionStoreState = {
  adaptive: createInitialAdaptiveProfile(),
  weakness: {},
};

function buildEndlessRuntime(config: EndlessDuelConfig | undefined): EndlessDuelRuntime {
  return {
    storeState: config?.storeState ?? FRESH_ENDLESS_STORE,
    historyFingerprints: [...(config?.historyFingerprints ?? [])],
    maxAttempts: config?.maxAttempts,
    itemGenerator: config?.itemGenerator,
  };
}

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

  /** Phase 5A: `'quick'` (the previous, unchanged behaviour) or `'endless'`. */
  readonly sessionMode: DuelSessionMode;
  /** Canonical fingerprints of every item played this session. */
  readonly seenFingerprints: readonly string[];
  /** Set once an endless run ends because no unique question remained. */
  readonly exhaustionCode: DuelExhaustionCode | null;
  /** Endless generation runtime; `null` for quick duels. */
  readonly endless: EndlessDuelRuntime | null;
}

export interface CreateFlowInput {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly items: readonly GeneratedItem[];
  readonly ratings: RatingTable;
  readonly nowMs: number;
  readonly seed?: number | string;
  /** Phase 5A; defaults to `'quick'` so every existing caller is unchanged. */
  readonly sessionMode?: DuelSessionMode;
  /** Endless generation config; ignored unless `sessionMode: 'endless'`. */
  readonly endless?: EndlessDuelConfig;
}

/** Create the initial flow in QUEUED, with the bot already simulated. */
export function createDuelFlow(input: CreateFlowInput): DuelFlow {
  const seed =
    input.seed ?? `${input.gameId}:${input.mode}:${input.items[0]?.id ?? 'empty'}`;

  const sessionMode: DuelSessionMode = input.sessionMode ?? 'quick';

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
      sessionMode,
    }),
    bot,
    botAnswers: answers,
    input: '',
    elapsedMs: 0,
    lastSubmitAtMs: null,
    sessionMode,
    // Endless sessions seed the seen-set with the initial items so the very
    // first drawn round can never repeat an opening question.
    seenFingerprints:
      sessionMode === 'endless' ? input.items.map((item) => fingerprintGeneratedItem(item)) : [],
    exhaustionCode: null,
    endless: sessionMode === 'endless' ? buildEndlessRuntime(input.endless) : null,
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

/**
 * ROUND_RESOLVED → next ROUND_ACTIVE, or → MATCH_ENDED on the last round.
 *
 * Quick duels: unchanged Phase 1 behaviour — the match ends at `roundCount`.
 * Endless duels (Phase 5A): the next unique item is drawn on demand through
 * `drawEndlessItem` (session + persisted fingerprints, category rotation) and
 * appended via the reducer's `nextItem` payload; on `QUESTION_POOL_EXHAUSTED`
 * the match ends cleanly with `exhaustionCode` set instead of hanging.
 */
export function nextRound(flow: DuelFlow, nowMs: number): DuelFlow {
  if (flow.sessionMode === 'endless' && flow.duel.phase === 'ROUND_RESOLVED') {
    return nextEndlessRound(flow, nowMs);
  }

  const next = dispatchDuel(flow, { type: 'NEXT_ROUND', nowMs });
  // Never leak the previous round's buffer (numeric digits or a choice value)
  // into the next round's input state.
  return next === flow ? flow : { ...next, input: '' };
}

/** Endless variant of `nextRound`: draw → extend, or exhaust → end. */
function nextEndlessRound(flow: DuelFlow, nowMs: number): DuelFlow {
  const runtime = flow.endless;

  if (runtime === null) {
    // No generation config: end through the same legal transition rather
    // than hanging in ROUND_RESOLVED.
    const ended = dispatchDuel(flow, { type: 'NEXT_ROUND', nowMs });
    return ended === flow ? flow : { ...ended, input: '' };
  }

  const duel = flow.duel;
  const nextIndex = duel.roundIndex + 1;
  const previousItem = duel.items[duel.roundIndex];
  const roundSeed = seedFromString('endless-round', duel.matchId, nextIndex);

  const draw = drawEndlessItem({
    gameId: duel.gameId,
    storeState: runtime.storeState,
    seed: roundSeed,
    roundIndex: nextIndex,
    previousSubType: previousItem?.subType ?? null,
    sessionSeenFingerprints: flow.seenFingerprints,
    historyFingerprints: runtime.historyFingerprints,
    maxAttempts: runtime.maxAttempts,
    generator: runtime.itemGenerator,
  });

  if (draw.status === 'exhausted') {
    // No unique question left: transition cleanly to MATCH_ENDED and flag the
    // reason so the projection can show an honest terminal state.
    const ended = dispatchDuel(flow, { type: 'NEXT_ROUND', nowMs });
    return ended === flow
      ? flow
      : { ...ended, input: '', exhaustionCode: 'QUESTION_POOL_EXHAUSTED' };
  }

  const withItem = dispatchDuel(flow, { type: 'NEXT_ROUND', nowMs, nextItem: draw.item });
  if (withItem === flow) return flow;

  // One deterministic bot response per drawn round, mirroring the mode-aware
  // softening `simulateBotForMode` applies to the pre-computed answers.
  const botAnswer = simulateBotAnswer(
    draw.item,
    effectiveBotRating(flow.bot, duel.mode),
    createRng(seedFromString('endless-bot', duel.matchId, nextIndex)),
  );

  return {
    ...withItem,
    input: '',
    botAnswers: [...flow.botAnswers, botAnswer],
    seenFingerprints: [...flow.seenFingerprints, draw.fingerprint],
  };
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

  /** Phase 5A: true for endless duels — never show a fixed denominator then. */
  readonly isEndless: boolean;
  /** Phase 5A: set once an endless run ends from question-pool exhaustion. */
  readonly exhaustionCode: DuelExhaustionCode | null;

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
    isEndless: duel.sessionMode === 'endless',
    exhaustionCode: flow.exhaustionCode,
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

/* ------------------------------------------------------------------ */
/* Endless settlement (Phase 5A)                                       */
/* ------------------------------------------------------------------ */

/** Zero-value Elo contract for endless duels: K = 0, delta = 0, never rated. */
export interface EndlessDuelSummary {
  readonly sessionMode: 'endless';
  readonly outcome: 'win' | 'loss' | 'draw';
  readonly playerScore: number;
  readonly opponentScore: number;

  /** Rounds fully resolved (a mid-round exit does not count the open round). */
  readonly roundsPlayed: number;
  readonly correctCount: number;
  /** `correctCount / roundsPlayed`; 0 (never NaN) when no round completed. */
  readonly accuracy: number;
  /** Mean submitted latency across completed rounds; 0 when nothing was submitted. */
  readonly meanLatencyMs: number;
  /** `endedAt − startedAt`, clamped to ≥ 0; 0 when the duel never started. */
  readonly durationMs: number;

  /** XP for every correct answer (`XP_AWARDS.correct`); 0 when none completed. */
  readonly xpGained: number;

  /** Always false: endless never touches the ranked ladder. */
  readonly rated: false;
  readonly kFactor: 0;
  readonly ratingDelta: 0;

  readonly exhaustionCode: DuelExhaustionCode | null;
  /** Canonical fingerprints of every item shown or drawn this session. */
  readonly sessionFingerprints: readonly string[];
}

export interface EndlessDuelFinishResult {
  /** The flow in its terminal SETTLED state. */
  readonly flow: DuelFlow;
  readonly summary: EndlessDuelSummary;
}

/**
 * Finish an endless duel: end any live or just-resolved round, settle the
 * match through the same legal transitions the quick path uses, and derive a
 * safe, honest summary.
 *
 *   0 completed rounds  → zero scores, accuracy 0 (not NaN), latency 0,
 *                         XP 0, Elo unchanged (K = 0, delta = 0).
 *   ≥ 1 completed round → honest stats and per-correct XP; Elo STILL
 *                         unchanged (K = 0, delta = 0), preserving ranked
 *                         Quick Duel integrity.
 *
 * An active/resolved/ended flow always lands in the terminal SETTLED phase;
 * a flow that never reached a live round has no legal transition to
 * MATCH_ENDED, so it is returned unchanged alongside the safe zero summary.
 *
 * Pure: never dispatches illegal transitions, never throws, never reads a
 * clock — `nowMs` is supplied by the caller.
 */
export function finishEndlessDuel(flow: DuelFlow, nowMs: number): EndlessDuelFinishResult {
  // End any live or resolved round, then settle — MATCH_ENDED is reachable
  // from both, and SETTLE from MATCH_ENDED, so the flow always lands terminal.
  let next = flow;
  if (next.duel.phase === 'ROUND_ACTIVE' || next.duel.phase === 'ROUND_RESOLVED') {
    next = dispatchDuel(next, { type: 'END_MATCH', nowMs });
  }
  if (next.duel.phase === 'MATCH_ENDED') {
    next = dispatchDuel(next, { type: 'SETTLE', nowMs });
  }

  const duel = next.duel;
  const roundsPlayed = duel.rounds.length;
  const correctCount = duel.rounds.filter((round) => round.playerScored).length;
  const playerScore = duel.scores[duel.playerId] ?? 0;
  const opponentScore = duel.scores[duel.opponentId] ?? 0;

  const latencies: number[] = [];
  for (const round of duel.rounds) {
    if (round.playerLatencyMs !== null) latencies.push(round.playerLatencyMs);
  }
  const meanLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length)
      : 0;

  const summary: EndlessDuelSummary = {
    sessionMode: 'endless',
    outcome:
      playerScore > opponentScore ? 'win' : playerScore < opponentScore ? 'loss' : 'draw',
    playerScore,
    opponentScore,
    roundsPlayed,
    correctCount,
    accuracy: roundsPlayed > 0 ? correctCount / roundsPlayed : 0,
    meanLatencyMs,
    durationMs: Math.max(0, (duel.endedAtMs ?? nowMs) - (duel.startedAtMs ?? nowMs)),
    xpGained: correctCount * XP_AWARDS.correct,
    rated: false,
    kFactor: 0,
    ratingDelta: 0,
    exhaustionCode: next.exhaustionCode,
    sessionFingerprints: next.seenFingerprints,
  };

  return { flow: next, summary };
}