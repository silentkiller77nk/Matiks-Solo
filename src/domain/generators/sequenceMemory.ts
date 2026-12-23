/**
 * Matiks Solo — G02 `sequence_memory` generators.
 *
 * PURE TYPESCRIPT and fully deterministic.
 *
 * Span length runs 3 digits at L1 up to 7 at L10. Seven is a hard ceiling:
 * the validator accepts at most 7 digits (`^-?\d{1,7}$`), so a longer sequence
 * could never be typed back.
 *
 * Answers are compared as EXACT digit strings — never coerced to `Number`,
 * which would destroy leading zeros and collapse `0123` onto `123`.
 */

import type { Rng } from '../prng';
import { getGame } from '../registry';
import { MAX_ANSWER_DIGITS } from '../validator';
import type { SubType } from '../types';
import { buildItem, clampLevel, levelT } from './common';
import type { DigitSequencePrompt, GeneratedItem } from './types';

const GAME_ID = 'sequence_memory' as const;

/** Span at level 1 and level 10. */
export const MIN_SPAN = 3;
/** Hard ceiling: the validator allows at most 7 digits. */
export const MAX_SPAN = MAX_ANSWER_DIGITS;

export const DISPLAY_MS_PER_DIGIT_AT_L1 = 1200;
export const DISPLAY_MS_PER_DIGIT_AT_L10 = 450;

export interface GenerateOptions {
  readonly level: number;
  readonly index?: number;
}

/** Sequence length for a level: 3 at L1 growing to 7 at L10. */
export function spanForLevel(level: number): number {
  const t = levelT(clampLevel(level));
  const span = Math.round(MIN_SPAN + t * (MAX_SPAN - MIN_SPAN));
  return Math.min(MAX_SPAN, Math.max(MIN_SPAN, span));
}

/** Display duration per digit for a level. */
export function displayMsPerDigitForLevel(level: number): number {
  const t = levelT(clampLevel(level));
  return Math.round(
    DISPLAY_MS_PER_DIGIT_AT_L1 + t * (DISPLAY_MS_PER_DIGIT_AT_L10 - DISPLAY_MS_PER_DIGIT_AT_L1),
  );
}

/**
 * Draw a digit sequence.
 *
 * The first digit is never `0`: a leading zero is visually ambiguous on screen
 * and would make the exact-string answer unfair. Later digits may be `0`.
 */
function drawDigits(rng: Rng, length: number): string[] {
  const digits: string[] = [String(rng.int(1, 9))];
  for (let i = 1; i < length; i += 1) {
    digits.push(String(rng.int(0, 9)));
  }
  return digits;
}

function makeId(subType: SubType, level: number, index: number, rng: Rng): string {
  return `${GAME_ID}:${subType}:L${level}:${index}:${rng.int(0, 0xfffff).toString(36)}`;
}

/* ------------------------------------------------------------------ */
/* sequence_recall (forward span)                                      */
/* ------------------------------------------------------------------ */

/**
 * Recall the digits in the order shown.
 * Canonical answer is the exact digit string, compared verbatim.
 */
export function generateSequenceRecall(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<DigitSequencePrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  const length = spanForLevel(level);
  const digits = drawDigits(rng, length);
  const displayMsPerDigit = displayMsPerDigitForLevel(level);

  const answer = digits.join('');

  const prompt: DigitSequencePrompt = {
    kind: 'digit_sequence',
    digits,
    displayMsPerDigit,
    order: 'forward',
  };

  return buildItem({
    id: makeId('forward_span', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'memory',
    subType: 'forward_span',
    level,
    inputKind: 'sequence',
    prompt,
    // Digits only — a minus key would never be valid here.
    allowNegative: false,
    answer,
    solutionSteps: [
      `Shown: ${digits.join(' ')} (${length} digits, ${displayMsPerDigit} ms each).`,
      'Recall them in the order presented.',
      `Answer: ${answer}`,
    ],
    fingerprintParts: ['forward_span', level, answer, displayMsPerDigit],
    // Timed by display + recall, not by the raw memory target.
    targetLatencyMs: displayMsPerDigit * length + 1500,
    timeLimitMs: displayMsPerDigit * length + 6000,
  });
}

/* ------------------------------------------------------------------ */
/* reverse_memory (reverse span)                                       */
/* ------------------------------------------------------------------ */

/**
 * Recall the digits in REVERSE order.
 * The canonical answer is the reversed string, compared verbatim.
 */
export function generateReverseMemory(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<DigitSequencePrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  const length = spanForLevel(level);
  const digits = drawDigits(rng, length);
  const displayMsPerDigit = displayMsPerDigitForLevel(level);

  const reversed = [...digits].reverse();
  const answer = reversed.join('');

  const prompt: DigitSequencePrompt = {
    kind: 'digit_sequence',
    digits,
    displayMsPerDigit,
    order: 'reverse',
  };

  return buildItem({
    id: makeId('reverse_span', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'memory',
    subType: 'reverse_span',
    level,
    inputKind: 'sequence',
    prompt,
    allowNegative: false,
    answer,
    solutionSteps: [
      `Shown: ${digits.join(' ')} (${length} digits).`,
      `Reverse the order: ${digits.join(' ')} → ${reversed.join(' ')}.`,
      `Answer: ${answer}`,
    ],
    fingerprintParts: ['reverse_span', level, answer, displayMsPerDigit],
    targetLatencyMs: displayMsPerDigit * length + 2500,
    timeLimitMs: displayMsPerDigit * length + 7000,
  });
}

/* ------------------------------------------------------------------ */
/* Validation helpers                                                  */
/* ------------------------------------------------------------------ */

/** A digit sequence is 1–7 characters of digits only. */
const SEQUENCE_REGEX = new RegExp(`^\\d{1,${MAX_ANSWER_DIGITS}}$`);

/**
 * Validate a submitted sequence answer.
 *
 * Comparison is a pure string check — deliberately NOT numeric coercion, so
 * `0123` never matches `123` and leading zeros stay meaningful.
 */
export function isCorrectSequenceAnswer(submitted: string, item: GeneratedItem): boolean {
  if (typeof submitted !== 'string') return false;
  if (!SEQUENCE_REGEX.test(submitted)) return false;
  return submitted === item.answer;
}

/** True when `raw` is a well-formed digit string within the input budget. */
export function isDigitString(raw: string): boolean {
  return typeof raw === 'string' && SEQUENCE_REGEX.test(raw);
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

export type SequenceSubType = 'forward_span' | 'reverse_span';

const GENERATORS: Record<
  SequenceSubType,
  (rng: Rng, options: GenerateOptions) => GeneratedItem
> = {
  forward_span: generateSequenceRecall,
  reverse_span: generateReverseMemory,
};

/** Generate one G02 item for the given sub-type. */
export function generateSequenceItem(
  rng: Rng,
  subType: SequenceSubType,
  options: GenerateOptions,
): GeneratedItem {
  const generator = GENERATORS[subType];
  if (!generator) throw new Error(`Unknown G02 sub-type: ${subType}`);
  return generator(rng, options);
}

/** Every sub-type G02 can emit, straight from the registry. */
export function sequenceSubTypes(): readonly SubType[] {
  return getGame(GAME_ID).subTypes;
}