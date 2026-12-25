/**
 * Matiks Solo — Pure duel engine and atomic settlement.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Time is ALWAYS supplied by the action payload (`nowMs`), never read from a
 * clock, so the whole state machine is a pure function and fully replayable.
 *
 * Stage machine:
 *   QUEUED -> FOUND -> LOADING -> ROUND_ACTIVE -> ROUND_RESOLVED
 *          -> MATCH_ENDED -> SETTLED
 */

import type { GeneratedItem } from './generators';
import { resolveRound } from './scoring';
import { applyMatchToRatings, calculateElo, getRatingEntry } from './elo';
import type { RatingTable } from './elo';
import { applyAwards, levelForXp } from './xp';
import type { XpAwardKind } from './xp';
import { applyTrainingDay } from './streak';
import type { StreakState } from './streak';
import { recordSubTypeAttempt } from './adaptive';
import type { AdaptiveProfile } from './adaptive';
import { recordBucketAttempts } from './weakness';
import type { WeaknessTable } from './weakness';
import { getGame } from './registry';
import type { CategoryId, DateKey, GameId, GameMode, SubType } from './types';

/* ------------------------------------------------------------------ */
/* Phases                                                              */
/* ------------------------------------------------------------------ */

export const DUEL_PHASES = [
  'QUEUED',
  'FOUND',
  'LOADING',
  'ROUND_ACTIVE',
  'ROUND_RESOLVED',
  'MATCH_ENDED',
  'SETTLED',
] as const;

export type DuelPhase = (typeof DUEL_PHASES)[number];

/**
 * Phase 5A session modes.
 *
 *   `quick`   fixed `roundCount` duel — the ONLY mode that existed before
 *             Phase 5A, and the default so every existing caller and test is
 *             byte-identical.
 *   `endless` no fixed round limit: `NEXT_ROUND` extends the item list with
 *             a freshly drawn unique item (supplied by the flow layer) and
 *             the match only ends on `END_MATCH` or pool exhaustion.
 */
export type DuelSessionMode = 'quick' | 'endless';

export const DUEL_SESSION_MODES: readonly DuelSessionMode[] = ['quick', 'endless'];

/** Legal transitions, used both by the reducer and by the tests. */
export const DUEL_TRANSITIONS: Readonly<Record<DuelPhase, readonly DuelPhase[]>> = {
  QUEUED: ['FOUND'],
  FOUND: ['LOADING'],
  LOADING: ['ROUND_ACTIVE'],
  ROUND_ACTIVE: ['ROUND_RESOLVED'],
  ROUND_RESOLVED: ['ROUND_ACTIVE', 'MATCH_ENDED'],
  MATCH_ENDED: ['SETTLED'],
  SETTLED: [],
};

export function canTransition(from: DuelPhase, to: DuelPhase): boolean {
  return DUEL_TRANSITIONS[from].includes(to);
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

export interface RoundSubmissionRecord {
  readonly playerId: string;
  readonly correct: boolean;
  readonly answer: string;
  readonly latencyMs: number;
  readonly submittedAtMs: number;
  /** True when the submission arrived after `deadlineMs` and was rejected. */
  readonly rejectedLate: boolean;
  /** True when this was a duplicate submit for an already-resolved round. */
  readonly rejectedDuplicate: boolean;
}

export type RoundWinReason =
  | 'single_correct'
  | 'first_correct_fastest'
  | 'both_wrong'
  | 'no_submissions'
  | 'exact_tie';

export interface ResolvedRound {
  readonly roundIndex: number;
  readonly winnerId: string | null;
  readonly reason: RoundWinReason;
  readonly playerScored: boolean;
  readonly opponentScored: boolean;
  readonly itemFingerprint: string;
  readonly itemAnswer: string;
  readonly solutionSteps: readonly string[];
  /** Submitted latency in ms, or null when that side never submitted (Phase 5A). */
  readonly playerLatencyMs: number | null;
  readonly opponentLatencyMs: number | null;
}

export interface DuelState {
  readonly phase: DuelPhase;
  readonly matchId: string;
  readonly gameId: GameId;
  readonly categoryId: CategoryId;
  readonly mode: GameMode;
  /** Phase 5A: `'quick'` keeps the fixed-round contract; `'endless'` never ends at `roundCount`. */
  readonly sessionMode: DuelSessionMode;
  readonly roundCount: number;

  readonly items: readonly GeneratedItem[];
  readonly playerId: string;
  readonly opponentId: string;
  readonly opponentRating: number;

  /** 0-based index of the round currently in play (or just resolved). */
  readonly roundIndex: number;
  readonly roundStartedAtMs: number | null;
  readonly deadlineMs: number | null;

  /** Submissions for the CURRENT round only. */
  readonly submissions: Readonly<Record<string, RoundSubmissionRecord>>;
  readonly scores: Readonly<Record<string, number>>;
  readonly rounds: readonly ResolvedRound[];

  readonly startedAtMs: number | null;
  readonly endedAtMs: number | null;
  readonly settledAtMs: number | null;
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

export interface CreateDuelInput {
  readonly matchId: string;
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly items: readonly GeneratedItem[];
  readonly playerId: string;
  readonly opponentRating: number;
  readonly nowMs: number;
  /** Seed for the simulated opponent; ignored for human-vs-human. */
  readonly seed?: number | string;
  /** Phase 5A; defaults to `'quick'` so existing callers are unchanged. */
  readonly sessionMode?: DuelSessionMode;
}

/** Build a QUEUED duel ready for matchmaking. */
export function createDuelState(input: CreateDuelInput): DuelState {
  const game = getGame(input.gameId);

  return {
    phase: 'QUEUED',
    matchId: input.matchId,
    gameId: input.gameId,
    categoryId: game.primaryCategory,
    mode: input.mode,
    sessionMode: input.sessionMode !== undefined && DUEL_SESSION_MODES.includes(input.sessionMode)
      ? input.sessionMode
      : 'quick',
    roundCount: input.items.length,
    items: input.items,
    playerId: input.playerId,
    opponentId: 'opponent',
    opponentRating: input.opponentRating,
    roundIndex: 0,
    roundStartedAtMs: null,
    deadlineMs: null,
    submissions: {},
    scores: { [input.playerId]: 0, opponent: 0 },
    rounds: [],
    startedAtMs: null,
    endedAtMs: null,
    settledAtMs: null,
  };
}

/** All participant ids for a duel. */
export function duelParticipantIds(state: DuelState): readonly string[] {
  return [state.playerId, state.opponentId];
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

/**
 * Every action carries an explicit `nowMs`. Nothing in this module reads a
 * clock, which is what keeps the reducer pure and replayable.
 */
export type DuelAction =
  | { readonly type: 'MATCH_FOUND'; readonly nowMs: number; readonly opponentId: string }
  | { readonly type: 'PRELOAD'; readonly nowMs: number }
  | { readonly type: 'READY'; readonly nowMs: number }
  | {
      readonly type: 'SUBMIT';
      readonly nowMs: number;
      readonly playerId: string;
      readonly answer: string;
      readonly correct: boolean;
      readonly latencyMs: number;
    }
  | { readonly type: 'TIMEOUT'; readonly nowMs: number }
  | {
      readonly type: 'NEXT_ROUND';
      readonly nowMs: number;
      /**
       * Phase 5A (endless only): the freshly drawn unique item that extends
       * the match. Absent in quick duels; absent in endless duels only when
       * the question pool is exhausted, which then ends the match cleanly.
       */
      readonly nextItem?: GeneratedItem;
    }
  | { readonly type: 'END_MATCH'; readonly nowMs: number }
  | { readonly type: 'SETTLE'; readonly nowMs: number };

export type DuelActionType = DuelAction['type'];

/** A rejected action, reported instead of silently dropped. */
export interface DuelRejection {
  readonly ok: false;
  readonly reason:
    | 'ILLEGAL_PHASE'
    | 'DUPLICATE_SUBMIT'
    | 'LATE_SUBMIT'
    | 'UNKNOWN_PLAYER'
    | 'NO_ITEMS';
  readonly message: string;
}

export type DuelResult = { readonly ok: true; readonly state: DuelState } | DuelRejection;

/* ------------------------------------------------------------------ */
/* Round resolution                                                    */
/* ------------------------------------------------------------------ */

/**
 * Decide the round winner from the submissions collected so far.
 *
 *   - nobody submitted / nobody correct -> no point
 *   - exactly one correct               -> that player wins
 *   - several correct                   -> faster latency wins
 *   - latencies exactly equal           -> tie, no point
 */
function resolveRoundFromSubmissions(
  submissions: readonly RoundSubmissionRecord[],
): { winnerId: string | null; reason: RoundWinReason } {
  const result = resolveRound(
    submissions.map((s) => ({
      playerId: s.playerId,
      correct: s.correct,
      latencyMs: s.latencyMs,
    })),
  );
  return { winnerId: result.winnerId, reason: result.reason };
}

/** Build the immutable record of a finished round. */
function buildResolvedRound(
  state: DuelState,
  submissions: readonly RoundSubmissionRecord[],
): ResolvedRound {
  const item = state.items[state.roundIndex];
  const { winnerId, reason } = resolveRoundFromSubmissions(submissions);

  const playerSubmission = submissions.find((s) => s.playerId === state.playerId);
  const opponentSubmission = submissions.find((s) => s.playerId === state.opponentId);

  return {
    roundIndex: state.roundIndex,
    winnerId,
    reason,
    playerScored: winnerId !== null && winnerId === state.playerId,
    opponentScored: winnerId !== null && winnerId === state.opponentId,
    itemFingerprint: item?.fingerprint ?? '',
    itemAnswer: item?.answer ?? '',
    solutionSteps: item?.solutionSteps ?? [],
    playerLatencyMs: playerSubmission ? Math.max(0, playerSubmission.latencyMs) : null,
    opponentLatencyMs: opponentSubmission ? Math.max(0, opponentSubmission.latencyMs) : null,
  };
}

/** True when every participant has submitted for the current round. */
function allSubmitted(state: DuelState): boolean {
  return duelParticipantIds(state).every((id) => state.submissions[id] !== undefined);
}

function ok(state: DuelState): DuelResult {
  return { ok: true, state };
}

function reject(reason: DuelRejection['reason'], message: string): DuelRejection {
  return { ok: false, reason, message };
}

/** Enter ROUND_ACTIVE for `roundIndex` with a fresh deadline. */
function startRound(state: DuelState, roundIndex: number, nowMs: number): DuelState {
  const item = state.items[roundIndex];
  const deadlineMs = item !== undefined ? nowMs + item.timeLimitMs : nowMs + 10_000;

  return {
    ...state,
    phase: 'ROUND_ACTIVE',
    roundIndex,
    roundStartedAtMs: nowMs,
    deadlineMs,
    submissions: {},
  };
}

/** Finalise the current round and move to ROUND_RESOLVED. */
function resolveCurrentRound(
  state: DuelState,
  submissions: Readonly<Record<string, RoundSubmissionRecord>>,
): DuelState {
  const resolved = buildResolvedRound(state, Object.values(submissions));

  const scores = { ...state.scores };
  if (resolved.winnerId) {
    scores[resolved.winnerId] = (scores[resolved.winnerId] ?? 0) + 1;
  }

  return {
    ...state,
    phase: 'ROUND_RESOLVED',
    submissions,
    scores,
    rounds: [...state.rounds, resolved],
    deadlineMs: null,
  };
}

/* ------------------------------------------------------------------ */
/* Reducer                                                             */
/* ------------------------------------------------------------------ */

/**
 * Pure duel reducer.
 *
 * Returns either the next state or a structured rejection. Illegal transitions,
 * duplicate submits and late submits are all rejected rather than thrown, so a
 * mis-ordered UI event can never corrupt a match.
 */
export function duelReducer(state: DuelState, action: DuelAction): DuelResult {
  switch (action.type) {
    /* --- QUEUED -> FOUND ----------------------------------------- */
    case 'MATCH_FOUND': {
      if (state.phase !== 'QUEUED') {
        return reject('ILLEGAL_PHASE', `MATCH_FOUND requires QUEUED, found ${state.phase}`);
      }
      return ok({
        ...state,
        phase: 'FOUND',
        opponentId: action.opponentId,
        startedAtMs: action.nowMs,
        scores: { [state.playerId]: 0, [action.opponentId]: 0 },
      });
    }

    /* --- FOUND -> LOADING ---------------------------------------- */
    case 'PRELOAD': {
      if (state.phase !== 'FOUND') {
        return reject('ILLEGAL_PHASE', `PRELOAD requires FOUND, found ${state.phase}`);
      }
      if (state.items.length === 0) {
        return reject('NO_ITEMS', 'Cannot preload a duel with no items');
      }
      return ok({ ...state, phase: 'LOADING' });
    }

    /* --- LOADING -> ROUND_ACTIVE --------------------------------- */
    case 'READY': {
      if (state.phase !== 'LOADING') {
        return reject('ILLEGAL_PHASE', `READY requires LOADING, found ${state.phase}`);
      }
      return ok(startRound(state, 0, action.nowMs));
    }

    /* --- SUBMIT ---------------------------------------------------- */
    case 'SUBMIT': {
      if (state.phase !== 'ROUND_ACTIVE') {
        return reject('ILLEGAL_PHASE', `SUBMIT requires ROUND_ACTIVE, found ${state.phase}`);
      }

      if (!duelParticipantIds(state).includes(action.playerId)) {
        return reject('UNKNOWN_PLAYER', `${action.playerId} is not in this duel`);
      }

      // Guard: a second submit for the same round is ignored.
      if (state.submissions[action.playerId] !== undefined) {
        return reject('DUPLICATE_SUBMIT', `Round ${state.roundIndex} already has a submit`);
      }

      // Guard: anything past the deadline is recorded but scored as wrong.
      const late = state.deadlineMs !== null && action.nowMs > state.deadlineMs;

      const record: RoundSubmissionRecord = {
        playerId: action.playerId,
        correct: action.correct && !late,
        answer: action.answer,
        latencyMs: Math.max(0, action.latencyMs),
        submittedAtMs: action.nowMs,
        rejectedLate: late,
        rejectedDuplicate: false,
      };

      const submissions = { ...state.submissions, [action.playerId]: record };

      // The round completes as soon as everyone has submitted.
      if (!allSubmitted({ ...state, submissions })) {
        return ok({ ...state, submissions });
      }

      return ok(resolveCurrentRound(state, submissions));
    }

    /* --- TIMEOUT --------------------------------------------------- */
    case 'TIMEOUT': {
      if (state.phase !== 'ROUND_ACTIVE') {
        return reject('ILLEGAL_PHASE', `TIMEOUT requires ROUND_ACTIVE, found ${state.phase}`);
      }
      return ok(resolveCurrentRound(state, state.submissions));
    }

    /* --- ROUND_RESOLVED -> ROUND_ACTIVE | MATCH_ENDED -------------- */
    case 'NEXT_ROUND': {
      if (state.phase !== 'ROUND_RESOLVED') {
        return reject(
          'ILLEGAL_PHASE',
          `NEXT_ROUND requires ROUND_RESOLVED, found ${state.phase}`,
        );
      }

      const nextIndex = state.roundIndex + 1;

      // Endless: a freshly drawn item extends the match instead of ending it.
      // The item list and round count grow together, so an endless duel never
      // ends at a fixed denominator through this action.
      if (state.sessionMode === 'endless' && action.nextItem !== undefined) {
        const items = [...state.items, action.nextItem];
        const extended: DuelState = { ...state, items, roundCount: items.length };
        return ok(startRound(extended, nextIndex, action.nowMs));
      }

      if (nextIndex >= state.roundCount) {
        return ok({ ...state, phase: 'MATCH_ENDED', endedAtMs: action.nowMs });
      }

      return ok(startRound(state, nextIndex, action.nowMs));
    }

    /* --- force the match to end ------------------------------------ */
    case 'END_MATCH': {
      if (state.phase !== 'ROUND_ACTIVE' && state.phase !== 'ROUND_RESOLVED') {
        return reject('ILLEGAL_PHASE', `END_MATCH requires a live round, found ${state.phase}`);
      }
      return ok({ ...state, phase: 'MATCH_ENDED', endedAtMs: action.nowMs });
    }

    /* --- MATCH_ENDED -> SETTLED ------------------------------------ */
    case 'SETTLE': {
      if (state.phase !== 'MATCH_ENDED') {
        return reject('ILLEGAL_PHASE', `SETTLE requires MATCH_ENDED, found ${state.phase}`);
      }
      return ok({ ...state, phase: 'SETTLED', settledAtMs: action.nowMs });
    }

    default: {
      // Exhaustiveness guard: a new action type must be handled above.
      const never: never = action;
      return reject('ILLEGAL_PHASE', `Unknown action ${JSON.stringify(never)}`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Settlement store shape                                              */
/* ------------------------------------------------------------------ */

/**
 * The persisted slices a settlement touches.
 *
 * Structurally compatible with `MatiksSaveDataV2` from `src/storage/schema.ts`
 * without importing it — the domain layer must not depend on storage.
 */
export interface DuelStoreState {
  readonly economy: Readonly<{ readonly xp: number; readonly pi: number }>;
  readonly streak: StreakState;
  readonly ratings: RatingTable;
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
}

/** One row of the unlimited Post-Duel Review. */
export interface ReviewRow {
  readonly roundIndex: number;
  readonly subType: SubType;
  readonly level: number;
  readonly promptSummary: string;
  readonly correctAnswer: string;
  readonly playerAnswer: string;
  readonly playerCorrect: boolean;
  readonly opponentCorrect: boolean;
  readonly winnerId: string | null;
  readonly reason: RoundWinReason;
  readonly solutionSteps: readonly string[];
}

export type SettlementOutcome = 'win' | 'loss' | 'draw';

export interface StreakSettlement {
  readonly outcome: string;
  readonly current: number;
  readonly best: number;
  readonly piSpent: number;
  readonly shieldGranted: boolean;
}

export interface SettlementSummary {
  readonly outcome: SettlementOutcome;
  readonly playerScore: number;
  readonly opponentScore: number;

  /** Elo — all of these are reported even when K is 0. */
  readonly expectedScore: number;
  readonly kFactor: number;
  readonly ratingDelta: number;
  readonly ratingBefore: number;
  readonly ratingAfter: number;
  readonly rated: boolean;

  readonly xpGained: number;
  readonly xpBefore: number;
  readonly xpAfter: number;
  readonly levelBefore: number;
  readonly levelAfter: number;
  readonly leveledUp: boolean;

  readonly streakResult: StreakSettlement;

  readonly durationMs: number;
  readonly roundsPlayed: number;
  readonly correctCount: number;
  readonly reviewRows: readonly ReviewRow[];
}

export interface SettlementResult {
  readonly nextState: DuelStoreState;
  readonly summary: SettlementSummary;
}

/** A concise, UI-friendly description of an item's prompt. */
function summarizePrompt(item: GeneratedItem | undefined): string {
  if (!item) return '(no item)';

  const prompt = item.prompt;
  switch (prompt.kind) {
    case 'arithmetic_expression':
      return prompt.expression;
    case 'missing_operand':
      return prompt.template;
    case 'digit_sequence':
      return `Sequence: ${prompt.digits.join(' ')} (${prompt.order})`;
    case 'number_series':
      return `Series: ${prompt.terms.join(', ')}, ?`;
    case 'choice_puzzle':
      return `${prompt.question} ${prompt.clues.join(' ')}`;
    case 'sum_grid':
      return `Grid ${prompt.size}×${prompt.size}; hidden cell r${prompt.hiddenRow + 1}c${prompt.hiddenCol + 1}`;
    default:
      return item.subType;
  }
}

/** Map a duel score line onto an Elo outcome. */
function outcomeFromScores(playerScore: number, opponentScore: number): SettlementOutcome {
  if (playerScore > opponentScore) return 'win';
  if (playerScore < opponentScore) return 'loss';
  return 'draw';
}

/**
 * Atomically settle a finished match.
 *
 * Composes scoring, Elo, XP, streak, adaptive and weakness into one new store
 * state. Every input object is treated as immutable: the result is built from
 * fresh objects, and the caller's state is never mutated.
 *
 * `practice_bot` is the only mode that yields K = 0; `ranked_bot` and `ranked`
 * both move the ladder. Endless duels (Phase 5A) NEVER move the ladder
 * regardless of mode: K = 0 and the rating table is carried by reference
 * (rating AND gamesPlayed unchanged), preserving ranked Quick Duel integrity.
 */
export function settleMatch(
  matchState: DuelState,
  storeState: DuelStoreState,
  dateKey: DateKey,
): SettlementResult {
  const categoryId = matchState.categoryId;

  const playerScore = matchState.scores[matchState.playerId] ?? 0;
  const opponentScore = matchState.scores[matchState.opponentId] ?? 0;
  const outcome = outcomeFromScores(playerScore, opponentScore);

  /* --- Elo --------------------------------------------------------- */
  const isEndless = matchState.sessionMode === 'endless';
  const ratingEntry = getRatingEntry(storeState.ratings, categoryId);
  const eloOutcome = outcome === 'draw' ? 'draw' : outcome;
  // `practice_bot` is the only zero-K mode; everything else is rated. Endless
  // is zero-K too, so an endless ranked_bot duel still cannot move the ladder.
  const eloMode: GameMode =
    isEndless || matchState.mode === 'practice_bot' ? 'practice_bot' : 'ranked';

  const elo = calculateElo({
    playerRating: ratingEntry.rating,
    opponentRating: matchState.opponentRating,
    outcome: eloOutcome,
    gamesPlayed: ratingEntry.gamesPlayed,
    mode: eloMode,
  });

  // Endless carries the table by reference: no rating move, no gamesPlayed
  // increment — exactly like Wave B/C solo settlements.
  const nextRatings: RatingTable = isEndless
    ? storeState.ratings
    : applyMatchToRatings(storeState.ratings, {
        categoryId,
        opponentRating: matchState.opponentRating,
        outcome: eloOutcome,
        mode: eloMode,
      });

  /* --- Streak ------------------------------------------------------ */
  const nowIso = new Date(
    matchState.settledAtMs ?? matchState.endedAtMs ?? matchState.startedAtMs ?? 0,
  ).toISOString();

  const streakTransition = applyTrainingDay(storeState.streak, dateKey, nowIso);
  const streakAdvanced =
    streakTransition.outcome === 'advanced' ||
    streakTransition.outcome === 'shielded' ||
    streakTransition.outcome === 'started';

  /* --- XP ---------------------------------------------------------- */
  const correctCount = matchState.rounds.filter((round) => round.playerScored).length;

  const xpBefore = storeState.economy.xp;
  const levelBefore = levelForXp(xpBefore);

  const awards: Array<XpAwardKind | { readonly kind: 'streak'; readonly streak: number }> = [];

  // A draw earns the participation credit, same as a loss — the player did not
  // win, and `XP_AWARDS` has no dedicated draw entry.
  awards.push(outcome === 'win' ? 'win' : 'loss');

  for (let i = 0; i < correctCount; i += 1) awards.push('correct');

  if (streakAdvanced) {
    awards.push({ kind: 'streak', streak: streakTransition.state.current });
  }

  const xpAfter = applyAwards(xpBefore, awards);
  const levelAfter = levelForXp(xpAfter);

  /* --- Adaptive + weakness, routed by sub-type ---------------------- */
  let adaptive = storeState.adaptive;
  let weakness = storeState.weakness;

  const reviewRows: ReviewRow[] = [];

  matchState.rounds.forEach((round) => {
    const item = matchState.items[round.roundIndex];
    if (!item) return;

    // Sub-type routing is what keeps G01 arithmetic out of Logic's technique
    // SkillState — see the G01 spillover regression test.
    adaptive = recordSubTypeAttempt(adaptive, {
      subType: item.subType,
      correct: round.playerScored,
      latencyMs: 0,
    }).profile;

    weakness = recordBucketAttempts(weakness, [
      {
        gameId: item.gameId,
        subType: item.subType,
        level: item.level,
        correct: round.playerScored,
        latencyMs: 0,
      },
    ]);

    reviewRows.push({
      roundIndex: round.roundIndex,
      subType: item.subType,
      level: item.level,
      promptSummary: summarizePrompt(item),
      correctAnswer: item.answer,
      playerAnswer: round.playerScored ? item.answer : '(missed)',
      playerCorrect: round.playerScored,
      opponentCorrect: round.opponentScored,
      winnerId: round.winnerId,
      reason: round.reason,
      solutionSteps: item.solutionSteps,
    });
  });

  /* --- Assemble ---------------------------------------------------- */
  const nextState: DuelStoreState = {
    economy: { xp: xpAfter, pi: storeState.economy.pi },
    streak: streakTransition.state,
    ratings: nextRatings,
    adaptive,
    weakness,
  };

  const summary: SettlementSummary = {
    outcome,
    playerScore,
    opponentScore,
    expectedScore: elo.expected,
    kFactor: elo.k,
    ratingDelta: nextRatings[categoryId].rating - ratingEntry.rating,
    ratingBefore: ratingEntry.rating,
    ratingAfter: nextRatings[categoryId].rating,
    rated: !isEndless && eloMode !== 'practice_bot',
    xpGained: xpAfter - xpBefore,
    xpBefore,
    xpAfter,
    levelBefore,
    levelAfter,
    leveledUp: levelAfter > levelBefore,
    streakResult: {
      outcome: streakTransition.outcome,
      current: streakTransition.state.current,
      best: streakTransition.state.best,
      piSpent: streakTransition.piSpent,
      shieldGranted: streakTransition.state.shields > storeState.streak.shields,
    },
    durationMs: Math.max(
      0,
      (matchState.endedAtMs ?? matchState.settledAtMs ?? 0) - (matchState.startedAtMs ?? 0),
    ),
    roundsPlayed: matchState.rounds.length,
    correctCount,
    reviewRows,
  };

  return { nextState, summary };
}