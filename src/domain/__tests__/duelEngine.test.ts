import { describe, expect, it } from 'vitest';

import {
  DUEL_PHASES,
  canTransition,
  createDuelState,
  duelParticipantIds,
  duelReducer,
  settleMatch,
} from '../duelEngine';
import type { DuelState, DuelStoreState } from '../duelEngine';
import { buildDuelSession } from '../sessionBuilder';
import { createInitialAdaptiveProfile } from '../adaptive';
import { createInitialRatingTable, getRatingEntry } from '../elo';
import { createInitialStreakState } from '../streak';
import { levelForXp } from '../xp';
import type { GeneratedItem } from '../generators';

const PLAYER = 'player-1';
const OPPONENT = 'bot-rival';
const T0 = 1_700_000_000_000;

const EMPTY_STORE: DuelStoreState = {
  economy: { xp: 0, pi: 0 },
  streak: createInitialStreakState(),
  ratings: createInitialRatingTable(),
  adaptive: createInitialAdaptiveProfile(),
  weakness: {},
};

/** A fixed set of items so round timing is predictable. */
function fixedItems(count: number): readonly GeneratedItem[] {
  return buildDuelSession({
    gameId: 'mental_math_arena',
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: count,
    seed: 'duel-engine',
  }).items;
}

/** Drive a duel to MATCH_ENDED with a chosen player score line. */
function playMatch(options: {
  roundCount?: number;
  playerWinsRounds?: number[];
  mode?: 'ranked' | 'ranked_bot' | 'practice_bot';
}): DuelState {
  const roundCount = options.roundCount ?? 3;
  const playerWins = new Set(options.playerWinsRounds ?? []);
  const mode = options.mode ?? 'ranked_bot';

  const items = fixedItems(roundCount);

  let state = createDuelState({
    matchId: 'match-1',
    gameId: 'mental_math_arena',
    mode,
    items,
    playerId: PLAYER,
    opponentRating: 1200,
    nowMs: T0,
  });

  const dispatch = (action: Parameters<typeof duelReducer>[1]): void => {
    const result = duelReducer(state, action);
    if (!result.ok) throw new Error(`Unexpected rejection: ${result.message}`);
    state = result.state;
  };

  dispatch({ type: 'MATCH_FOUND', nowMs: T0, opponentId: OPPONENT });
  dispatch({ type: 'PRELOAD', nowMs: T0 + 10 });
  dispatch({ type: 'READY', nowMs: T0 + 20 });

  for (let round = 0; round < roundCount; round += 1) {
    const item = items[round];
    if (!item) throw new Error('missing item');

    const playerWinsRound = playerWins.has(round);

    dispatch({
      type: 'SUBMIT',
      nowMs: T0 + 100 + round * 1000,
      playerId: PLAYER,
      answer: playerWinsRound ? item.answer : 'wrong',
      correct: playerWinsRound,
      latencyMs: playerWinsRound ? 800 : 1200,
    });

    dispatch({
      type: 'SUBMIT',
      nowMs: T0 + 200 + round * 1000,
      playerId: OPPONENT,
      answer: playerWinsRound ? 'wrong' : item.answer,
      correct: !playerWinsRound,
      latencyMs: playerWinsRound ? 1500 : 900,
    });

    if (round < roundCount - 1) {
      dispatch({ type: 'NEXT_ROUND', nowMs: T0 + 300 + round * 1000 });
    }
  }

  dispatch({ type: 'NEXT_ROUND', nowMs: T0 + 5000 });

  return state;
}

/* ------------------------------------------------------------------ */
/* State machine                                                       */
/* ------------------------------------------------------------------ */

describe('duel state machine', () => {
  it('defines exactly the seven documented phases', () => {
    expect(DUEL_PHASES).toEqual([
      'QUEUED',
      'FOUND',
      'LOADING',
      'ROUND_ACTIVE',
      'ROUND_RESOLVED',
      'MATCH_ENDED',
      'SETTLED',
    ]);
  });

  it('permits only the documented transitions', () => {
    expect(canTransition('QUEUED', 'FOUND')).toBe(true);
    expect(canTransition('FOUND', 'LOADING')).toBe(true);
    expect(canTransition('LOADING', 'ROUND_ACTIVE')).toBe(true);
    expect(canTransition('ROUND_ACTIVE', 'ROUND_RESOLVED')).toBe(true);
    expect(canTransition('ROUND_RESOLVED', 'ROUND_ACTIVE')).toBe(true);
    expect(canTransition('ROUND_RESOLVED', 'MATCH_ENDED')).toBe(true);
    expect(canTransition('MATCH_ENDED', 'SETTLED')).toBe(true);

    // Terminal.
    expect(canTransition('SETTLED', 'ROUND_ACTIVE')).toBe(false);
    // Skips.
    expect(canTransition('QUEUED', 'ROUND_ACTIVE')).toBe(false);
    expect(canTransition('FOUND', 'ROUND_ACTIVE')).toBe(false);
  });

  it('rejects illegal transitions instead of throwing', () => {
    const state = createDuelState({
      matchId: 'm',
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items: fixedItems(2),
      playerId: PLAYER,
      opponentRating: 1200,
      nowMs: T0,
    });

    const result = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0,
      playerId: PLAYER,
      answer: '1',
      correct: true,
      latencyMs: 100,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('ILLEGAL_PHASE');
  });

  it('refuses to preload an empty item list', () => {
    const state = createDuelState({
      matchId: 'm',
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items: [],
      playerId: PLAYER,
      opponentRating: 1200,
      nowMs: T0,
    });

    const found = duelReducer(state, { type: 'MATCH_FOUND', nowMs: T0, opponentId: OPPONENT });
    if (!found.ok) throw new Error('unexpected');

    const result = duelReducer(found.state, { type: 'PRELOAD', nowMs: T0 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('NO_ITEMS');
  });

  it('lists both participants', () => {
    const state = createDuelState({
      matchId: 'm',
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items: fixedItems(1),
      playerId: PLAYER,
      opponentRating: 1200,
      nowMs: T0,
    });
    expect(duelParticipantIds(state)).toEqual([PLAYER, 'opponent']);
  });

  it('walks the full happy path through all seven stages', () => {
    const items = fixedItems(1);

    let state = createDuelState({
      matchId: 'm',
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items,
      playerId: PLAYER,
      opponentRating: 1200,
      nowMs: T0,
    });

    const seen: string[] = [state.phase];

    const go = (action: Parameters<typeof duelReducer>[1]): void => {
      const result = duelReducer(state, action);
      if (!result.ok) throw new Error(result.message);
      state = result.state;
      seen.push(state.phase);
    };

    go({ type: 'MATCH_FOUND', nowMs: T0, opponentId: OPPONENT });
    go({ type: 'PRELOAD', nowMs: T0 + 1 });
    go({ type: 'READY', nowMs: T0 + 2 });

    const item = items[0];
    if (!item) throw new Error('no item');

    go({
      type: 'SUBMIT',
      nowMs: T0 + 3,
      playerId: PLAYER,
      answer: item.answer,
      correct: true,
      latencyMs: 500,
    });
    go({
      type: 'SUBMIT',
      nowMs: T0 + 4,
      playerId: OPPONENT,
      answer: 'x',
      correct: false,
      latencyMs: 900,
    });
    expect(state.phase).toBe('ROUND_RESOLVED');

    go({ type: 'NEXT_ROUND', nowMs: T0 + 5 });
    expect(state.phase).toBe('MATCH_ENDED');

    go({ type: 'SETTLE', nowMs: T0 + 6 });
    expect(state.phase).toBe('SETTLED');

    // The first SUBMIT leaves the round active (the opponent has not answered
    // yet), so ROUND_ACTIVE legitimately appears twice.
    expect(seen).toEqual([
      'QUEUED',
      'FOUND',
      'LOADING',
      'ROUND_ACTIVE',
      'ROUND_ACTIVE',
      'ROUND_RESOLVED',
      'MATCH_ENDED',
      'SETTLED',
    ]);
  });
});

/* ------------------------------------------------------------------ */
/* Round guards                                                        */
/* ------------------------------------------------------------------ */

/** A duel parked in ROUND_ACTIVE on round 0. */
function activeRound(items: readonly GeneratedItem[]): DuelState {
  let state = createDuelState({
    matchId: 'm',
    gameId: 'mental_math_arena',
    mode: 'ranked_bot',
    items,
    playerId: PLAYER,
    opponentRating: 1200,
    nowMs: T0,
  });

  const go = (action: Parameters<typeof duelReducer>[1]): void => {
    const result = duelReducer(state, action);
    if (!result.ok) throw new Error(result.message);
    state = result.state;
  };

  go({ type: 'MATCH_FOUND', nowMs: T0, opponentId: OPPONENT });
  go({ type: 'PRELOAD', nowMs: T0 + 1 });
  go({ type: 'READY', nowMs: T0 + 2 });
  return state;
}

describe('round guards', () => {
  it('awaits a second submitter before resolving', () => {
    const state = activeRound(fixedItems(2));

    const result = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: PLAYER,
      answer: '1',
      correct: true,
      latencyMs: 500,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Still active: the opponent has not answered yet.
    expect(result.state.phase).toBe('ROUND_ACTIVE');
    expect(result.state.submissions[PLAYER]).toBeDefined();
  });

  it('ignores a duplicate submit for the same round', () => {
    const state = activeRound(fixedItems(2));

    const first = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: PLAYER,
      answer: '1',
      correct: true,
      latencyMs: 500,
    });
    if (!first.ok) throw new Error('unexpected');

    const second = duelReducer(first.state, {
      type: 'SUBMIT',
      nowMs: T0 + 150,
      playerId: PLAYER,
      answer: '2',
      correct: false,
      latencyMs: 600,
    });

    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.reason).toBe('DUPLICATE_SUBMIT');
    // The original submission is untouched.
    expect(first.state.submissions[PLAYER]?.answer).toBe('1');
  });

  it('rejects a submit from a non-participant', () => {
    const state = activeRound(fixedItems(2));

    const result = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: 'intruder',
      answer: '1',
      correct: true,
      latencyMs: 500,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('UNKNOWN_PLAYER');
  });

  it('scores a late submit as incorrect', () => {
    const items = fixedItems(1);
    const item = items[0];
    if (!item) throw new Error('no item');

    const state = activeRound(items);
    const deadline = state.deadlineMs ?? 0;

    // Player submits after the deadline.
    const late = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: deadline + 5000,
      playerId: PLAYER,
      answer: item.answer,
      correct: true,
      latencyMs: 9999,
    });
    if (!late.ok) throw new Error('unexpected');

    expect(late.state.submissions[PLAYER]?.rejectedLate).toBe(true);
    expect(late.state.submissions[PLAYER]?.correct).toBe(false);

    // Opponent answers in time and correctly -> wins the round.
    const resolved = duelReducer(late.state, {
      type: 'SUBMIT',
      nowMs: deadline - 1000,
      playerId: OPPONENT,
      answer: item.answer,
      correct: true,
      latencyMs: 700,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.phase).toBe('ROUND_RESOLVED');
    expect(resolved.state.rounds[0]?.winnerId).toBe(OPPONENT);
  });

  it('awards the point to the first correct answer', () => {
    const items = fixedItems(1);
    const item = items[0];
    if (!item) throw new Error('no item');

    const state = activeRound(items);

    const playerFirst = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: PLAYER,
      answer: item.answer,
      correct: true,
      latencyMs: 400,
    });
    if (!playerFirst.ok) throw new Error('unexpected');

    const resolved = duelReducer(playerFirst.state, {
      type: 'SUBMIT',
      nowMs: T0 + 200,
      playerId: OPPONENT,
      answer: item.answer,
      correct: true,
      latencyMs: 900,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.rounds[0]?.winnerId).toBe(PLAYER);
    expect(resolved.state.rounds[0]?.reason).toBe('first_correct_fastest');
  });

  it('breaks a simultaneous tie by latency', () => {
    const items = fixedItems(1);
    const item = items[0];
    if (!item) throw new Error('no item');

    const state = activeRound(items);

    const a = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: PLAYER,
      answer: item.answer,
      correct: true,
      latencyMs: 1000,
    });
    if (!a.ok) throw new Error('unexpected');

    const resolved = duelReducer(a.state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: OPPONENT,
      answer: item.answer,
      correct: true,
      latencyMs: 600,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.rounds[0]?.winnerId).toBe(OPPONENT);
  });

  it('awards no point when both are wrong', () => {
    const state = activeRound(fixedItems(1));

    const a = duelReducer(state, {
      type: 'SUBMIT',
      nowMs: T0 + 100,
      playerId: PLAYER,
      answer: 'x',
      correct: false,
      latencyMs: 500,
    });
    if (!a.ok) throw new Error('unexpected');

    const resolved = duelReducer(a.state, {
      type: 'SUBMIT',
      nowMs: T0 + 200,
      playerId: OPPONENT,
      answer: 'y',
      correct: false,
      latencyMs: 600,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.rounds[0]?.winnerId).toBeNull();
    expect(resolved.state.rounds[0]?.reason).toBe('both_wrong');
    expect(resolved.state.scores[PLAYER]).toBe(0);
    expect(resolved.state.scores[OPPONENT]).toBe(0);
  });

  it('resolves a round with no submissions as a timeout', () => {
    const state = activeRound(fixedItems(1));

    const resolved = duelReducer(state, {
      type: 'TIMEOUT',
      nowMs: (state.deadlineMs ?? 0) + 1,
    });

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.state.phase).toBe('ROUND_RESOLVED');
    expect(resolved.state.rounds[0]?.winnerId).toBeNull();
  });

  it('ends the match after the final round', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0, 1, 2] });

    expect(state.phase).toBe('MATCH_ENDED');
    expect(state.rounds).toHaveLength(3);
    expect(state.scores[PLAYER]).toBe(3);
    expect(state.scores[OPPONENT]).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Settlement                                                          */
/* ------------------------------------------------------------------ */

const DATE_KEY = '2026-03-15';

describe('settleMatch', () => {
  it('reports the full settlement summary', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0, 1, 2] });

    const { nextState, summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.outcome).toBe('win');
    expect(summary.playerScore).toBe(3);
    expect(summary.opponentScore).toBe(0);

    // Elo fields are always reported.
    expect(Number.isFinite(summary.expectedScore)).toBe(true);
    expect(summary.expectedScore).toBeGreaterThan(0);
    expect(summary.expectedScore).toBeLessThan(1);
    expect(summary.kFactor).toBeGreaterThan(0);
    expect(summary.rated).toBe(true);
    expect(summary.ratingDelta).toBeGreaterThan(0);
    expect(summary.ratingAfter).toBe(summary.ratingBefore + summary.ratingDelta);

    // XP: win (30) + 3 correct (6) + streak bonus for day 1 (20).
    expect(summary.xpBefore).toBe(0);
    expect(summary.xpGained).toBe(30 + 6 + 20);
    expect(summary.xpAfter).toBe(summary.xpBefore + summary.xpGained);
    expect(summary.levelAfter).toBe(levelForXp(summary.xpAfter));

    // Streak started on this date.
    expect(summary.streakResult.current).toBe(1);
    expect(summary.streakResult.outcome).toBe('started');

    expect(summary.roundsPlayed).toBe(3);
    expect(summary.correctCount).toBe(3);
    expect(summary.reviewRows).toHaveLength(3);

    // nextState is a full store, not a partial patch.
    expect(nextState.economy.xp).toBe(summary.xpAfter);
    expect(nextState.ratings).toBeDefined();
    expect(nextState.adaptive).toBeDefined();
    expect(nextState.weakness).toBeDefined();
  });

  it('produces one review row per round with solution steps', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0, 2] });
    const { summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.reviewRows).toHaveLength(3);

    for (const row of summary.reviewRows) {
      expect(row.solutionSteps.length).toBeGreaterThan(0);
      expect(row.correctAnswer).toBeTruthy();
      expect(row.promptSummary.length).toBeGreaterThan(0);
      expect(typeof row.playerCorrect).toBe('boolean');
      expect(typeof row.opponentCorrect).toBe('boolean');
    }

    // Rounds 0 and 2 were won by the player.
    expect(summary.reviewRows[0]?.playerCorrect).toBe(true);
    expect(summary.reviewRows[1]?.playerCorrect).toBe(false);
    expect(summary.reviewRows[2]?.playerCorrect).toBe(true);
  });

  it('moves the ladder for ranked_bot', () => {
    const state = playMatch({
      roundCount: 3,
      playerWinsRounds: [0, 1, 2],
      mode: 'ranked_bot',
    });

    const { nextState, summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.rated).toBe(true);
    expect(summary.kFactor).toBeGreaterThan(0);
    expect(summary.ratingDelta).not.toBe(0);

    const before = getRatingEntry(EMPTY_STORE.ratings, 'mathematics');
    const after = getRatingEntry(nextState.ratings, 'mathematics');

    expect(after.rating).toBe(before.rating + summary.ratingDelta);
    expect(after.gamesPlayed).toBe(before.gamesPlayed + 1);
  });

  it('yields K = 0 and no rating move for practice_bot', () => {
    const state = playMatch({
      roundCount: 3,
      playerWinsRounds: [0, 1, 2],
      mode: 'practice_bot',
    });

    const { nextState, summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.rated).toBe(false);
    expect(summary.kFactor).toBe(0);
    expect(summary.ratingDelta).toBe(0);
    expect(summary.ratingAfter).toBe(summary.ratingBefore);

    // The game still counts, and XP is still awarded.
    expect(getRatingEntry(nextState.ratings, 'mathematics').gamesPlayed).toBe(1);
    expect(summary.xpGained).toBeGreaterThan(0);
  });

  it('moves the ladder for plain ranked too', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0], mode: 'ranked' });
    const { summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.rated).toBe(true);
    expect(summary.kFactor).toBeGreaterThan(0);
  });

  it('awards a loss outcome correctly', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [] });
    const { summary } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(summary.outcome).toBe('loss');
    expect(summary.ratingDelta).toBeLessThan(0);
    // Loss (10) + 0 correct + streak bonus (20).
    expect(summary.xpGained).toBe(10 + 20);
  });

  it('does not mutate the input store state', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0, 1] });
    const storeBefore = JSON.parse(JSON.stringify(EMPTY_STORE)) as unknown;

    settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(EMPTY_STORE).toEqual(storeBefore);
  });

  it('does not mutate the match state', () => {
    const state = playMatch({ roundCount: 2, playerWinsRounds: [0] });
    const matchBefore = JSON.parse(JSON.stringify(state)) as unknown;

    settleMatch(state, EMPTY_STORE, DATE_KEY);

    expect(state).toEqual(matchBefore);
  });

  it('advances the streak on a consecutive day', () => {
    const seeded: DuelStoreState = {
      ...EMPTY_STORE,
      streak: {
        current: 5,
        best: 5,
        lastActiveDate: '2026-03-14',
        shields: 0,
        repairOffer: null,
      },
    };

    const state = playMatch({ roundCount: 1, playerWinsRounds: [0] });
    const { nextState, summary } = settleMatch(state, seeded, '2026-03-15');

    expect(summary.streakResult.outcome).toBe('advanced');
    expect(summary.streakResult.current).toBe(6);
    expect(nextState.streak.current).toBe(6);
  });

  it('consumes a shield across a two-day gap', () => {
    const seeded: DuelStoreState = {
      ...EMPTY_STORE,
      streak: {
        current: 8,
        best: 8,
        lastActiveDate: '2026-03-13',
        shields: 1,
        repairOffer: null,
      },
    };

    const state = playMatch({ roundCount: 1, playerWinsRounds: [0] });
    const { summary } = settleMatch(state, seeded, '2026-03-15');

    expect(summary.streakResult.outcome).toBe('shielded');
    expect(summary.streakResult.current).toBe(9);
  });

  it('records adaptive and weakness progress for G01 items', () => {
    const state = playMatch({ roundCount: 3, playerWinsRounds: [0, 1, 2] });
    const { nextState } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    // Mathematics category advanced...
    expect(nextState.adaptive.categories.mathematics?.attempts).toBe(3);

    // ...and every round landed in a G01 weakness bucket.
    const bucketKeys = Object.keys(nextState.weakness);
    expect(bucketKeys.length).toBeGreaterThan(0);
    for (const key of bucketKeys) {
      expect(key).toMatch(/^mental_math_arena::/);
    }
  });

  it('does not spill G01 arithmetic into Logic technique state', () => {
    // The settlement-side half of the G01 spillover fix.
    const state = playMatch({ roundCount: 5, playerWinsRounds: [0, 1, 2, 3, 4] });
    const { nextState } = settleMatch(state, EMPTY_STORE, DATE_KEY);

    // No technique SkillState was created at all.
    expect(Object.keys(nextState.adaptive.techniques)).toHaveLength(0);
    // Logic category exists (every category is seeded) but was never touched.
    expect(nextState.adaptive.categories.logic?.attempts).toBe(0);
    expect(nextState.adaptive.categories.logic?.level).toBe(1);
  });
});