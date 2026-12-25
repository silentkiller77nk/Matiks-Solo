/**
 * Duel flow tests — the controller's pure core, driven without React.
 *
 * Covers the full QUEUED → FOUND → LOADING → ROUND_ACTIVE → ROUND_RESOLVED →
 * MATCH_ENDED → SETTLED walk for every Wave A game (G01–G04), plus the G02
 * memorise → recall timer-fairness invariant.
 */

import { describe, expect, it } from 'vitest';

import { buildDuelSession } from '../../../domain/sessionBuilder';
import { createInitialAdaptiveProfile } from '../../../domain/adaptive';
import { createInitialRatingTable, getRatingEntry } from '../../../domain/elo';
import { generateLogicItem } from '../../../domain/generators';
import type { GeneratedItem } from '../../../domain/generators';
import { createRng } from '../../../domain/prng';
import { settleMatch } from '../../../domain/duelEngine';
import type { DuelStoreState } from '../../../domain/duelEngine';
import { createInitialStreakState } from '../../../domain/streak';
import { XP_AWARDS } from '../../../domain/xp';
import type { GameId, GameMode } from '../../../domain/types';
import type { QuestionAttemptGenerator } from '../../../domain/questionUniqueness';

import {
  LOADING_MS,
  MATCHMAKING_MS,
  PLAYER_ID,
  SUBMIT_DEBOUNCE_MS,
  canPushKey,
  chooseAnswer,
  createDuelFlow,
  finishEndlessDuel,
  foundMatch,
  gradeItemAnswer,
  nextRound,
  preload,
  projectDuel,
  pushKey,
  readyRound,
  settleDuel,
  startOfflineDuel,
  submitAnswer,
  submitBotAnswer,
  timeoutRound,
} from '../duelFlow';
import type { DuelFlow, EndlessDuelConfig } from '../duelFlow';
import { sequenceTimingFor } from '../duelTiming';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const T0 = 1_700_000_000_000;

const RATINGS = createInitialRatingTable();

const WAVE_A: readonly GameId[] = [
  'mental_math_arena',
  'sequence_memory',
  'logic_challenge',
  'grid_puzzle',
];

function itemsFor(gameId: GameId, count = 5): readonly GeneratedItem[] {
  return buildDuelSession({
    gameId,
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: count,
    seed: 42,
  }).items;
}

function flowFor(gameId: GameId, count = 5): DuelFlow {
  return createDuelFlow({
    gameId,
    mode: 'ranked_bot',
    items: itemsFor(gameId, count),
    ratings: RATINGS,
    nowMs: T0,
    seed: 'test',
  });
}

/** Walk a flow to the first live round. */
function toFirstRound(flow: DuelFlow, at = T0): DuelFlow {
  let next = foundMatch(flow, at + 1000);
  next = preload(next, at + 1200);
  next = readyRound(next, at + 1900);
  return next;
}

/** Play every round to completion, answering with the canonical answer. */
function playMatch(flow: DuelFlow, startAt: number, answerFor: (item: GeneratedItem) => string): DuelFlow {
  let current = toFirstRound(flow, startAt);
  let clock = startAt + 1900;

  for (let guard = 0; guard < 80; guard += 1) {
    if (current.duel.phase === 'ROUND_ACTIVE') {
      const item = current.duel.items[current.duel.roundIndex];
      if (!item) break;

      // Skip the G02 reveal so the keypad is unlocked.
      const timing = sequenceTimingFor(item);
      clock += timing.isSequence ? timing.revealMs + 50 : 500;

      // The bot answers on its own schedule; a round only resolves once both
      // sides have submitted, so the bot must be driven too.
      current = submitBotAnswer(current, clock);

      if (current.duel.phase === 'ROUND_ACTIVE') {
        const submitted = submitAnswer({ ...current, input: answerFor(item) }, item, clock);
        current = {
          ...submitted,
          elapsedMs: Math.max(0, clock - (submitted.duel.roundStartedAtMs ?? clock)),
        };
      }
    }

    if (current.duel.phase === 'ROUND_RESOLVED') {
      clock += 1300;
      current = nextRound(current, clock);
      continue;
    }

    if (current.duel.phase === 'MATCH_ENDED') return settleDuel(current, clock + 10);
    if (current.duel.phase === 'SETTLED') return current;
  }

  return current;
}

/* ------------------------------------------------------------------ */
/* Full flow, per game                                                 */
/* ------------------------------------------------------------------ */

describe('duel flow — Wave A games', () => {
  it.each(WAVE_A)('%s walks every phase to SETTLED', (gameId) => {
    const settled = playMatch(flowFor(gameId), T0, (item) => item.answer);

    expect(settled.duel.phase).toBe('SETTLED');
    expect(settled.duel.rounds.length).toBe(settled.duel.roundCount);
    expect(settled.duel.settledAtMs).not.toBeNull();
  });

  it.each(WAVE_A)('%s rewards a fully correct match', (gameId) => {
    const settled = playMatch(flowFor(gameId, 3), T0, (item) => item.answer);

    expect(settled.duel.scores[PLAYER_ID] ?? 0).toBeGreaterThan(
      settled.duel.scores[settled.duel.opponentId] ?? 0,
    );
  });

  it.each(WAVE_A)('%s builds items for its own game only', (gameId) => {
    const items = itemsFor(gameId, 5);
    expect(items.length).toBe(5);
    for (const item of items) expect(item.gameId).toBe(gameId);
  });

  it.each(WAVE_A)('%s never loses points when every answer is right', (gameId) => {
    const settled = playMatch(flowFor(gameId, 4), T0, (item) => item.answer);
    const wrong = settled.duel.rounds.filter((round) => !round.playerScored);

    // Every round was answered with the canonical answer, so none may be lost.
    expect(wrong.length).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Phase machine                                                       */
/* ------------------------------------------------------------------ */

describe('duel flow — phase machine', () => {
  it('advances QUEUED → FOUND → LOADING → ROUND_ACTIVE', () => {
    let flow = flowFor('mental_math_arena');
    expect(flow.duel.phase).toBe('QUEUED');

    flow = foundMatch(flow, T0 + 1000);
    expect(flow.duel.phase).toBe('FOUND');

    flow = preload(flow, T0 + 1200);
    expect(flow.duel.phase).toBe('LOADING');

    flow = readyRound(flow, T0 + 1900);
    expect(flow.duel.phase).toBe('ROUND_ACTIVE');
    expect(flow.duel.roundIndex).toBe(0);
    expect(flow.duel.deadlineMs).not.toBeNull();
  });

  it('rejects illegal transitions without mutating state', () => {
    const flow = flowFor('mental_math_arena');

    // PRELOAD / READY from QUEUED are illegal and must be no-ops.
    expect(preload(flow, T0).duel).toBe(flow.duel);
    expect(readyRound(flow, T0).duel).toBe(flow.duel);
  });

  it('starts an offline bot duel immediately with no matchmaking or loading delay', () => {
    expect(MATCHMAKING_MS).toBe(0);
    expect(LOADING_MS).toBe(0);

    const flow = startOfflineDuel(flowFor('mental_math_arena'), T0);
    expect(flow.duel.phase).toBe('ROUND_ACTIVE');
    expect(flow.duel.roundIndex).toBe(0);
    expect(flow.duel.roundStartedAtMs).toBe(T0);
    expect(flow.duel.deadlineMs).toBe(T0 + (flow.duel.items[0]?.timeLimitMs ?? 0));
  });

  it('sets the deadline from the item time limit at round open', () => {
    let flow = flowFor('mental_math_arena');
    flow = foundMatch(flow, T0);
    flow = preload(flow, T0 + 100);
    flow = readyRound(flow, T0 + 500);

    const item = flow.duel.items[0];
    if (!item) throw new Error('no item');

    expect(flow.duel.phase).toBe('ROUND_ACTIVE');
    expect(flow.duel.roundStartedAtMs).toBe(T0 + 500);
    expect(flow.duel.deadlineMs).toBe(T0 + 500 + item.timeLimitMs);
  });

  it('ignores a duplicate submit inside the debounce window', () => {
    let flow = toFirstRound(flowFor('mental_math_arena'));
    const item = flow.duel.items[0];
    if (!item) throw new Error('no item');

    const at = T0 + 2500;
    flow = submitAnswer({ ...flow, input: item.answer }, item, at);

    const afterFirst = flow.duel;
    expect(submitAnswer({ ...flow, input: item.answer }, item, at + 10).duel).toBe(afterFirst);
  });

  it('resolves the round on timeout', () => {
    const flow = timeoutRound(toFirstRound(flowFor('mental_math_arena')), T0 + 9000);
    expect(flow.duel.phase).toBe('ROUND_RESOLVED');
  });

  it('reports projection values derived from the reducer, never stored twice', () => {
    const flow = toFirstRound(flowFor('mental_math_arena'), T0);
    const view = projectDuel({ ...flow, elapsedMs: 0 });

    expect(view.roundCount).toBe(flow.duel.roundCount);
    expect(view.playerScore).toBe(flow.duel.scores[PLAYER_ID] ?? 0);
    expect(view.botScore).toBe(flow.duel.scores[flow.duel.opponentId] ?? 0);
    expect(view.remainingMs).toBe(flow.duel.items[0]?.timeLimitMs ?? 0);
  });
});

/* ------------------------------------------------------------------ */
/* Keypad + grading                                                     */
/* ------------------------------------------------------------------ */

describe('duel flow — keypad and grading', () => {
  it('caps the buffer at the validator digit limit', () => {
    const item = itemsFor('mental_math_arena', 1)[0];
    if (!item) throw new Error('no item');

    let buffer = '';
    for (let i = 0; i < 12; i += 1) {
      const next = pushKey({ ...flowFor('mental_math_arena'), input: buffer }, '9', item);
      buffer = next.input;
    }

    expect(buffer).toBe('9999999');
    expect(buffer.length).toBeLessThanOrEqual(7);
  });

  it('only allows a minus sign when the item permits negatives', () => {
    const negative = itemsFor('mental_math_arena', 5).find((i) => i.allowNegative);
    const positive = itemsFor('grid_puzzle', 5).find((i) => !i.allowNegative);

    if (negative) {
      expect(canPushKey('', '-', negative)).toBe(true);
    }
    if (positive) {
      expect(canPushKey('', '-', positive)).toBe(false);
    }
  });

  it('grades a numeric answer against the item value', () => {
    const item = itemsFor('mental_math_arena', 1)[0];
    if (!item) throw new Error('no item');

    expect(gradeItemAnswer(item, item.answer)).toBe(true);
    expect(gradeItemAnswer(item, 'not-a-number')).toBe(false);
  });

  it('respects the debounce constant when guarding double taps', () => {
    let flow = toFirstRound(flowFor('mental_math_arena'));
    const item = flow.duel.items[0];
    if (!item) throw new Error('no item');

    const at = T0 + 2500;
    const first = submitAnswer({ ...flow, input: item.answer }, item, at);

    // Inside the window: rejected.
    expect(
      submitAnswer({ ...first, input: item.answer }, item, at + SUBMIT_DEBOUNCE_MS - 1).duel,
    ).toBe(first.duel);
  });

  it('clears the keypad buffer on every round transition', () => {
    const active = toFirstRound(flowFor('mental_math_arena'));
    const item = active.duel.items[0];
    if (!item) throw new Error('no item');

    let withInput = active;
    for (const digit of '42') withInput = pushKey(withInput, digit, item);
    expect(withInput.input).toBe('42');

    const resolved = timeoutRound(withInput, T0 + 10_000_000);
    expect(resolved.duel.phase).toBe('ROUND_RESOLVED');

    const next = nextRound(resolved, T0 + 10_100_000);
    expect(next.duel.phase).toBe('ROUND_ACTIVE');
    expect(next.duel.roundIndex).toBe(1);
    expect(next.input).toBe('');
  });

  it('keeps choice and keypad input strictly separated across rounds', () => {
    const rng = createRng('input-separation');
    const choiceItem = generateLogicItem(rng, 'syllogism', { level: 5, index: 0 });
    const numericItem = generateLogicItem(rng, 'number_pattern', { level: 5, index: 1 });
    expect(choiceItem.inputKind).toBe('choice');
    expect(numericItem.inputKind).toBe('numeric');

    const customFlow = createDuelFlow({
      gameId: 'logic_challenge',
      mode: 'ranked_bot',
      items: [choiceItem, numericItem],
      ratings: RATINGS,
      nowMs: T0,
      seed: 'input-separation',
    });
    let flow = startOfflineDuel(customFlow, T0);
    expect(flow.duel.phase).toBe('ROUND_ACTIVE');

    // Keypad characters never enter a choice round.
    expect(pushKey(flow, '7', choiceItem)).toBe(flow);
    // A choice value never enters a numeric round.
    expect(chooseAnswer(flow, '12', numericItem)).toBe(flow);

    const chosen = chooseAnswer(flow, choiceItem.answer, choiceItem);
    expect(chosen.input).toBe(choiceItem.answer);

    const resolved = timeoutRound(chosen, T0 + 10_000_000);
    const next = nextRound(resolved, T0 + 10_100_000);
    expect(next.duel.roundIndex).toBe(1);
    // The previous round's choice value must not leak into the numeric round.
    expect(next.input).toBe('');
    expect(chooseAnswer(next, '99', numericItem)).toBe(next);

    const typed = pushKey(next, '9', numericItem);
    expect(typed.input).toBe('9');
  });
});

/* ------------------------------------------------------------------ */
/* Endless duels (Phase 5A)                                            */
/* ------------------------------------------------------------------ */

const EMPTY_ENDLESS_STORE: DuelStoreState = {
  economy: { xp: 0, pi: 0 },
  streak: createInitialStreakState(),
  ratings: createInitialRatingTable(),
  adaptive: createInitialAdaptiveProfile(),
  weakness: {},
};

function endlessFlow(
  gameId: GameId,
  items: readonly GeneratedItem[],
  mode: GameMode = 'practice_bot',
  endless?: EndlessDuelConfig,
): DuelFlow {
  return createDuelFlow({
    gameId,
    mode,
    items,
    ratings: RATINGS,
    nowMs: T0,
    seed: 'endless-test',
    sessionMode: 'endless',
    endless,
  });
}

/**
 * Resolve `rounds` endless rounds: the player answers correctly at +100ms,
 * then the deadline closes the round (the bot answers on its own schedule
 * only when its simulated latency beats the timeout, which never changes
 * who won — the player was first and correct).
 */
function playEndlessRounds(start: DuelFlow, rounds: number, startAt: number): DuelFlow {
  let current = start;
  let clock = startAt;

  for (let round = 0; round < rounds; round += 1) {
    if (current.duel.phase === 'MATCH_ENDED' || current.duel.phase === 'SETTLED') break;
    if (current.duel.phase !== 'ROUND_ACTIVE') throw new Error(`round ${round} is not live`);

    const item = current.duel.items[current.duel.roundIndex];
    if (!item) throw new Error('endless round has no item');

    const timing = sequenceTimingFor(item);
    const roundStart = current.duel.roundStartedAtMs ?? clock;
    clock = roundStart + (timing.isSequence ? timing.revealMs + 100 : 100);

    current = submitAnswer({ ...current, input: item.answer }, item, clock);
    if (current.duel.phase !== 'ROUND_RESOLVED') {
      current = submitBotAnswer(current, clock);
    }
    if (current.duel.phase !== 'ROUND_RESOLVED') {
      current = timeoutRound(current, (current.duel.deadlineMs ?? clock) + 10);
    }
    if (current.duel.phase !== 'ROUND_RESOLVED') throw new Error('endless round did not resolve');

    clock += 1300;
    current = nextRound(current, clock);
  }

  return current;
}

describe('duel flow — endless mode (Phase 5A)', () => {
  it('keeps quick duels 100% unchanged: fixed 5 rounds, then MATCH_ENDED', () => {
    const flow = flowFor('mental_math_arena');

    expect(flow.sessionMode).toBe('quick');
    expect(flow.duel.sessionMode).toBe('quick');
    expect(flow.duel.roundCount).toBe(5);
    expect(flow.exhaustionCode).toBeNull();

    const settled = playMatch(flow, T0, (item) => item.answer);

    expect(settled.duel.rounds.length).toBe(5);
    expect(settled.duel.phase).toBe('SETTLED');
  });

  it('endless mode advances past round 5 without ever repeating a question', () => {
    let flow = startOfflineDuel(endlessFlow('mental_math_arena', itemsFor('mental_math_arena', 2)), T0);

    const TOTAL = 12;
    flow = playEndlessRounds(flow, TOTAL, T0);

    // 12 rounds resolved and a 13th is already live — far past a 5-round duel.
    expect(flow.duel.rounds.length).toBe(TOTAL);
    expect(flow.duel.roundIndex).toBe(TOTAL);
    expect(flow.duel.phase).toBe('ROUND_ACTIVE');
    expect(flow.duel.roundCount).toBeGreaterThan(5);

    // Every question is unique across initial AND drawn items.
    const fingerprints = flow.duel.items.map((item) => item.fingerprint);
    expect(new Set(fingerprints).size).toBe(fingerprints.length);
    expect(flow.seenFingerprints.length).toBe(fingerprints.length);

    // The projection never claims a fixed denominator for endless runs.
    const view = projectDuel(flow);
    expect(view.isEndless).toBe(true);
    expect(view.exhaustionCode).toBeNull();

    // One deterministic bot answer per drawn round.
    expect(flow.botAnswers.length).toBeGreaterThanOrEqual(flow.duel.items.length);
  });

  it('resets the input buffer on every endless round transition', () => {
    let flow = startOfflineDuel(endlessFlow('mental_math_arena', itemsFor('mental_math_arena', 1)), T0);

    const first = flow.duel.items[0];
    if (!first) throw new Error('no item');

    const withInput = pushKey(pushKey(flow, '4', first), '2', first);
    expect(withInput.input).toBe('42');

    const resolved = timeoutRound(withInput, (withInput.duel.deadlineMs ?? T0) + 10);
    expect(resolved.duel.phase).toBe('ROUND_RESOLVED');

    const next = nextRound(resolved, T0 + 60_000);
    expect(next.duel.phase).toBe('ROUND_ACTIVE');
    expect(next.duel.roundIndex).toBe(1);
    expect(next.input).toBe('');
  });

  it('ends cleanly with QUESTION_POOL_EXHAUSTED when the pool runs dry', () => {
    const pool = itemsFor('mental_math_arena', 3);
    const generator: QuestionAttemptGenerator<GeneratedItem> = (
      _attemptSeed: number,
      attempt: number,
    ): GeneratedItem => {
      const item = pool[attempt % pool.length];
      if (!item) throw new Error('empty pool');
      return item;
    };

    // The opening item is pool[0]; the pool then holds exactly two unseen
    // questions before every candidate duplicates a played fingerprint.
    let flow = startOfflineDuel(
      endlessFlow('mental_math_arena', [pool[0]], 'practice_bot', { itemGenerator: generator }),
      T0,
    );

    flow = playEndlessRounds(flow, 8, T0);

    expect(flow.duel.phase).toBe('MATCH_ENDED');
    expect(flow.duel.rounds.length).toBe(3);
    expect(flow.exhaustionCode).toBe('QUESTION_POOL_EXHAUSTED');

    const view = projectDuel(flow);
    expect(view.exhaustionCode).toBe('QUESTION_POOL_EXHAUSTED');
    expect(view.matchOver).toBe(true);

    const settled = settleDuel(flow, T0 + 100_000);
    expect(settled.duel.phase).toBe('SETTLED');
  });

  it('settles an endless ranked_bot duel with K = 0 and an untouched ladder', () => {
    let flow = startOfflineDuel(
      endlessFlow('mental_math_arena', itemsFor('mental_math_arena', 1), 'ranked_bot'),
      T0,
    );
    flow = playEndlessRounds(flow, 2, T0);

    const { flow: finished } = finishEndlessDuel(flow, T0 + 50_000);
    expect(finished.duel.phase).toBe('SETTLED');

    const { nextState, summary } = settleMatch(finished.duel, EMPTY_ENDLESS_STORE, '2026-03-15');

    expect(summary.roundsPlayed).toBe(2);
    expect(summary.rated).toBe(false);
    expect(summary.kFactor).toBe(0);
    expect(summary.ratingDelta).toBe(0);
    expect(summary.ratingAfter).toBe(summary.ratingBefore);

    // Rating AND gamesPlayed untouched: the table was carried by reference.
    expect(getRatingEntry(nextState.ratings, 'mathematics')).toEqual(
      getRatingEntry(EMPTY_ENDLESS_STORE.ratings, 'mathematics'),
    );

    // Honest XP still flows for the rounds the player actually won.
    expect(summary.correctCount).toBe(2);
    expect(summary.xpGained).toBeGreaterThan(0);
  });

  it('finishEndlessDuel with 0 completed rounds is finite, zero-crash and Elo-neutral', () => {
    const flow = startOfflineDuel(endlessFlow('mental_math_arena', itemsFor('mental_math_arena', 1)), T0);

    const { flow: finished, summary } = finishEndlessDuel(flow, T0 + 5000);

    expect(finished.duel.phase).toBe('SETTLED');
    expect(summary.sessionMode).toBe('endless');
    expect(summary.roundsPlayed).toBe(0);
    expect(summary.correctCount).toBe(0);
    expect(summary.playerScore).toBe(0);
    expect(summary.opponentScore).toBe(0);
    expect(Number.isNaN(summary.accuracy)).toBe(false);
    expect(summary.accuracy).toBe(0);
    expect(Number.isFinite(summary.meanLatencyMs)).toBe(true);
    expect(summary.meanLatencyMs).toBe(0);
    expect(Number.isFinite(summary.durationMs)).toBe(true);
    expect(summary.xpGained).toBe(0);
    expect(summary.kFactor).toBe(0);
    expect(summary.ratingDelta).toBe(0);
    expect(summary.rated).toBe(false);
  });

  it('finishEndlessDuel after completed rounds reports honest stats with Elo delta 0', () => {
    let flow = startOfflineDuel(endlessFlow('mental_math_arena', itemsFor('mental_math_arena', 1)), T0);
    flow = playEndlessRounds(flow, 3, T0);

    const { flow: finished, summary } = finishEndlessDuel(flow, T0 + 90_000);

    expect(finished.duel.phase).toBe('SETTLED');
    expect(finished.exhaustionCode).toBeNull();

    expect(summary.roundsPlayed).toBe(3);
    expect(summary.correctCount).toBe(3);
    expect(summary.outcome).toBe('win');
    expect(summary.accuracy).toBe(1);
    expect(summary.meanLatencyMs).toBeGreaterThan(0);
    expect(summary.xpGained).toBe(3 * XP_AWARDS.correct);
    expect(summary.ratingDelta).toBe(0);
    expect(summary.kFactor).toBe(0);
    expect(summary.rated).toBe(false);

    // 1 opening item + 3 drawn items, all canonically fingerprinted.
    expect(summary.sessionFingerprints.length).toBe(4);
  });
});