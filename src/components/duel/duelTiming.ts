/**
 * duelTiming.ts — G02 two-phase round timing.
 *
 * PURE, no React. Extracted so the memorise/recall fairness rule can be
 * unit-tested without a DOM.
 *
 * THE FAIRNESS RULE
 * -----------------
 * A `digit_sequence` item's `timeLimitMs` already includes its display time:
 *
 *     timeLimitMs = displayMsPerDigit * digits.length + RECALL_BUDGET_MS
 *
 * and `duelReducer` sets `deadlineMs = roundStartedAtMs + item.timeLimitMs`
 * once, when the round opens. The reveal therefore runs INSIDE the existing
 * deadline rather than extending it, and whatever is left when the last digit
 * disappears is exactly the recall budget. The player never loses answer time
 * to the display, because the display was never charged against the recall
 * budget in the first place.
 *
 * The UI must consequently NEVER re-stamp `roundStartedAtMs` or `deadlineMs`
 * when flipping from `memorizing` to `recall`.
 */

import type { GeneratedItem } from '../../domain/generators';
import { isPromptKind } from '../../domain/generators';

/** Recall time granted after the last digit, matching the generators. */
export const RECALL_BUDGET_MS = { forward: 6000, reverse: 7000 } as const;

/** Small pause before the first digit so the player can orient. */
export const REVEAL_LEAD_IN_MS = 400;

export type SequencePhase = 'memorizing' | 'recall';

export interface SequenceTiming {
  readonly isSequence: boolean;
  readonly order: 'forward' | 'reverse' | null;
  readonly displayMsPerDigit: number;
  readonly digitCount: number;
  /** Total time consumed by the reveal, including lead-in. */
  readonly revealMs: number;
  /** Time left for recall once the reveal finishes. */
  readonly recallMs: number;
  /** `true` when the time limit genuinely covers display + recall. */
  readonly budgetCoversReveal: boolean;
}

/**
 * Describe how a round's time splits between reveal and recall.
 *
 * `budgetCoversReveal` is the safety property: when it is false the item's
 * time limit would expire mid-reveal, and the caller should fall back to a
 * recall-only grace period rather than hand the player a deadline that has
 * already passed.
 */
export function sequenceTimingFor(item: GeneratedItem | undefined): SequenceTiming {
  const prompt = item?.prompt;

  if (!item || !prompt || !isPromptKind(prompt, 'digit_sequence')) {
    return {
      isSequence: false,
      order: null,
      displayMsPerDigit: 0,
      digitCount: 0,
      revealMs: 0,
      recallMs: item?.timeLimitMs ?? 0,
      budgetCoversReveal: true,
    };
  }

  const digitCount = prompt.digits.length;
  const revealMs = REVEAL_LEAD_IN_MS + prompt.displayMsPerDigit * digitCount;
  const recallMs = Math.max(0, item.timeLimitMs - revealMs);

  return {
    isSequence: true,
    order: prompt.order,
    displayMsPerDigit: prompt.displayMsPerDigit,
    digitCount,
    revealMs,
    recallMs,
    budgetCoversReveal: recallMs > 0,
  };
}

/**
 * Index of the digit visible `elapsedMs` into the reveal, or -1 once the
 * reveal is over.
 */
export function digitIndexAt(elapsedMs: number, timing: SequenceTiming): number {
  if (!timing.isSequence || timing.digitCount === 0) return -1;

  const adjusted = elapsedMs - REVEAL_LEAD_IN_MS;
  if (adjusted < 0) return -1;

  const index = Math.floor(adjusted / Math.max(1, timing.displayMsPerDigit));
  return index >= timing.digitCount ? -1 : index;
}

/** True while the reveal is still running. */
export function isMemorizing(elapsedMs: number, timing: SequenceTiming): boolean {
  if (!timing.isSequence) return false;
  return elapsedMs < timing.revealMs;
}