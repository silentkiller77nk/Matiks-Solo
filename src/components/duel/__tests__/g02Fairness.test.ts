/**
 * G02 `sequence_memory` — memorise → recall timer fairness.
 *
 * THE INVARIANT UNDER TEST
 * ------------------------
 * A digit sequence's `timeLimitMs` already includes its display time, and the
 * reducer stamps `deadlineMs` ONCE when the round opens. The reveal therefore
 * runs inside the existing deadline, and flipping from `memorizing` to `recall`
 * must not re-stamp anything. If that regresses, players silently lose answer
 * time to the digit reveal.
 */

import { describe, expect, it } from 'vitest';

import { buildDuelSession } from '../../../domain/sessionBuilder';
import { createInitialAdaptiveProfile } from '../../../domain/adaptive';
import { createInitialRatingTable } from '../../../domain/elo';
import type { GeneratedItem } from '../../../domain/generators';
import { isPromptKind } from '../../../domain/generators';

import {
  PLAYER_ID,
  createDuelFlow,
  foundMatch,
  nextRound,
  preload,
  projectDuel,
  pushKey,
  readyRound,
  settleDuel,
  submitAnswer,
  submitBotAnswer,
} from '../duelFlow';
import type { DuelFlow } from '../duelFlow';
import { REVEAL_LEAD_IN_MS, digitIndexAt, isMemorizing, sequenceTimingFor } from '../duelTiming';

const T0 = 1_700_000_000_000;
const RATINGS = createInitialRatingTable();

function sequenceItems(count = 5, seed = 7): readonly GeneratedItem[] {
  return buildDuelSession({
    gameId: 'sequence_memory',
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: count,
    seed,
  }).items;
}

/** A flow sitting in its first live round. */
function liveRound(items: readonly GeneratedItem[], at = T0): DuelFlow {
  let flow = createDuelFlow({
    gameId: 'sequence_memory',
    mode: 'ranked_bot',
    items,
    ratings: RATINGS,
    nowMs: at,
    seed: 'g02',
  });

  flow = foundMatch(flow, at + 1000);
  flow = preload(flow, at + 1100);
  return readyRound(flow, at + 1500);
}

describe('G02 — the time limit budgets the reveal', () => {
  it('sets a time limit that covers display plus a recall window', () => {
    for (const item of sequenceItems()) {
      if (!isPromptKind(item.prompt, 'digit_sequence')) continue;

      const timing = sequenceTimingFor(item);
      expect(timing.isSequence).toBe(true);
      expect(timing.digitCount).toBe(item.prompt.digits.length);

      const displayTotal = timing.displayMsPerDigit * timing.digitCount;
      expect(item.timeLimitMs).toBeGreaterThan(displayTotal);
      expect(timing.budgetCoversReveal).toBe(true);
    }
  });

  it('leaves a usable recall budget after the reveal finishes', () => {
    for (const item of sequenceItems()) {
      const timing = sequenceTimingFor(item);
      if (!timing.isSequence) continue;

      // Whatever the level, the player must get real time to type the answer.
      expect(timing.recallMs).toBeGreaterThan(1000);
    }
  });

  it('accounts for the lead-in pause inside the budget', () => {
    const item = sequenceItems(1)[0];
    if (!item) throw new Error('no item');

    const timing = sequenceTimingFor(item);
    expect(timing.revealMs).toBe(REVEAL_LEAD_IN_MS + timing.displayMsPerDigit * timing.digitCount);
    expect(timing.recallMs).toBe(item.timeLimitMs - timing.revealMs);
  });
});

describe('G02 — deadline is stamped once and never re-stamped', () => {
  it('keeps the same deadline across the memorising → recall transition', () => {
    const items = sequenceItems();
    const flow = liveRound(items);

    const item = items[0];
    if (!item) throw new Error('no item');

    const deadlineAtOpen = flow.duel.deadlineMs;
    const startedAt = flow.duel.roundStartedAtMs;

    expect(deadlineAtOpen).toBe((startedAt ?? 0) + item.timeLimitMs);

    const timing = sequenceTimingFor(item);
    const midReveal = projectDuel({ ...flow, elapsedMs: timing.revealMs / 2 });
    const afterReveal = projectDuel({ ...flow, elapsedMs: timing.revealMs + 100 });

    expect(midReveal.memorizing).toBe(true);
    expect(afterReveal.memorizing).toBe(false);

    // Re-deriving the view never touches the duel state at all.
    expect(flow.duel.deadlineMs).toBe(deadlineAtOpen);
    expect(flow.duel.roundStartedAtMs).toBe(startedAt);
  });

  it('counts down against the same deadline through both phases', () => {
    const items = sequenceItems();
    const flow = liveRound(items, T0);
    const item = items[0];
    if (!item) throw new Error('no item');

    const timing = sequenceTimingFor(item);
    const start = flow.duel.roundStartedAtMs ?? T0;

    // During the reveal, time is already being consumed.
    const during = projectDuel({ ...flow, elapsedMs: timing.revealMs / 2 });
    // After the reveal, exactly the recall budget remains.
    const after = projectDuel({ ...flow, elapsedMs: timing.revealMs });

    expect(during.remainingMs).toBeLessThan(item.timeLimitMs);
    expect(after.remainingMs).toBe(timing.recallMs);
    expect(after.remainingMs).toBeGreaterThan(0);

    // The absolute deadline is unchanged by either projection.
    expect(flow.duel.deadlineMs).toBe(start + item.timeLimitMs);
  });

  it('never hands the player an already-expired recall window', () => {
    for (const item of sequenceItems()) {
      const timing = sequenceTimingFor(item);
      if (!timing.isSequence) continue;

      // Reveal consumes revealMs; the remainder is strictly positive.
      expect(item.timeLimitMs - timing.revealMs).toBeGreaterThan(0);
    }
  });
});

describe('G02 — keypad is locked during the reveal', () => {
  it('reports memorizing=true while digits are showing', () => {
    const items = sequenceItems();
    const flow = liveRound(items);

    const view = projectDuel({ ...flow, elapsedMs: REVEAL_LEAD_IN_MS + 100 });

    expect(view.memorizing).toBe(true);
    expect(view.inputEnabled).toBe(false);
    expect(view.canSubmit).toBe(false);
    expect(view.revealedDigitIndex).toBe(0);
  });

  it('reports memorizing=false and unlocks input after the reveal', () => {
    const items = sequenceItems();
    const flow = liveRound(items);
    const timing = sequenceTimingFor(items[0]);

    const view = projectDuel({ ...flow, elapsedMs: timing.revealMs + 50 });

    expect(view.memorizing).toBe(false);
    expect(view.inputEnabled).toBe(true);
    expect(view.revealDone).toBe(true);
  });

  it('walks the digit index across the reveal and then stops', () => {
    const items = sequenceItems();
    liveRound(items);
    const timing = sequenceTimingFor(items[0]);
    if (!timing.isSequence) throw new Error('not a sequence');

    // Before the lead-in nothing is shown.
    expect(digitIndexAt(0, timing)).toBe(-1);

    // Each digit appears in order.
    for (let i = 0; i < timing.digitCount; i += 1) {
      const at = REVEAL_LEAD_IN_MS + i * timing.displayMsPerDigit + 10;
      expect(digitIndexAt(at, timing)).toBe(i);
    }

    // After the last digit, the reveal is over.
    expect(digitIndexAt(timing.revealMs + 1, timing)).toBe(-1);
  });

  it('marks the reveal running only while elapsed is under the reveal budget', () => {
    const timing = sequenceTimingFor(sequenceItems(1)[0]);
    expect(isMemorizing(0, timing)).toBe(true);
    expect(isMemorizing(timing.revealMs - 1, timing)).toBe(true);
    expect(isMemorizing(timing.revealMs, timing)).toBe(false);
  });
});

describe('G02 — exact string recall, leading zeros preserved', () => {
  /** Skip the reveal and let the bot answer, so the player's submit resolves. */
  function recallReady(items: readonly GeneratedItem[]): { flow: DuelFlow; clock: number } {
    const flow = liveRound(items);
    const item = items[0];
    if (!item) throw new Error('no item');

    const timing = sequenceTimingFor(item);
    const clock = T0 + 1500 + timing.revealMs + 50;

    return { flow: { ...flow, elapsedMs: timing.revealMs + 50 }, clock };
  }

  it('grades by exact string, so a padded guess never matches', () => {
    const items = sequenceItems();
    const item = items[0];
    if (!item) throw new Error('no item');

    const { flow, clock } = recallReady(items);
    const padded = '0'.repeat(sequenceTimingFor(item).digitCount);

    // The bot answers first so the player's submit actually resolves the round.
    const botIn = submitBotAnswer(flow, clock);
    const answered = submitAnswer({ ...botIn, input: padded }, item, clock);
    const round = answered.duel.rounds[answered.duel.rounds.length - 1];

    // Scored strictly on string equality with the canonical answer.
    expect(round?.playerScored ?? false).toBe(padded === item.answer);
  });

  it('accepts the canonical answer verbatim', () => {
    const items = sequenceItems();
    const item = items[0];
    if (!item) throw new Error('no item');

    const { flow, clock } = recallReady(items);

    const botIn = submitBotAnswer(flow, clock);
    const answered = submitAnswer({ ...botIn, input: item.answer }, item, clock);
    const round = answered.duel.rounds[answered.duel.rounds.length - 1];

    expect(round?.playerScored).toBe(true);
    expect(answered.duel.scores[PLAYER_ID] ?? 0).toBeGreaterThan(0);
  });

  it('keeps typed digits as a string buffer via the keypad', () => {
    const items = sequenceItems();
    const flow = liveRound(items);
    const item = items[0];
    if (!item) throw new Error('no item');

    const timing = sequenceTimingFor(item);
    const ready = { ...flow, elapsedMs: timing.revealMs + 50 };

    // G02 never allows a minus sign.
    expect(pushKey(ready, '-', item).input).toBe('');

    const typed = pushKey(pushKey(pushKey(ready, '0', item), '0', item), '7', item);
    expect(typed.input).toBe('007');
  });
});

describe('G02 — a full match still settles', () => {
  it('plays every round and reaches SETTLED', () => {
    const items = sequenceItems(5);
    let flow = liveRound(items);

    let clock = T0 + 1500;

    for (let guard = 0; guard < 40; guard += 1) {
      if (flow.duel.phase === 'ROUND_ACTIVE') {
        const item = items[flow.duel.roundIndex];
        if (!item) break;

        const timing = sequenceTimingFor(item);
        clock += timing.revealMs + 50;

        flow = submitBotAnswer(flow, clock);
        if (flow.duel.phase === 'ROUND_ACTIVE') {
          flow = submitAnswer({ ...flow, input: item.answer }, item, clock);
        }
      }

      if (flow.duel.phase === 'ROUND_RESOLVED') {
        clock += 1300;
        flow = nextRound(flow, clock);
        continue;
      }

      if (flow.duel.phase === 'MATCH_ENDED') {
        flow = settleDuel(flow, clock + 10);
        break;
      }
    }

    expect(flow.duel.phase).toBe('SETTLED');
    expect(flow.duel.rounds.length).toBe(5);
  });
});