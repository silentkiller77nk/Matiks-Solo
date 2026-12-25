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
import { createInitialRatingTable } from '../../../domain/elo';
import { generateLogicItem } from '../../../domain/generators';
import type { GeneratedItem } from '../../../domain/generators';
import { createRng } from '../../../domain/prng';
import type { GameId } from '../../../domain/types';

import {
  LOADING_MS,
  MATCHMAKING_MS,
  PLAYER_ID,
  SUBMIT_DEBOUNCE_MS,
  canPushKey,
  chooseAnswer,
  createDuelFlow,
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
import type { DuelFlow } from '../duelFlow';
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