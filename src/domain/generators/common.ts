/**
 * Matiks Solo — Shared generator infrastructure.
 *
 * PURE TYPESCRIPT. Deterministic: every value derives from the injected `Rng`
 * and the explicit `level`; nothing reads a clock or a global random source.
 */

import { hashSeedString } from '../prng';
import { getTargetLatencyMsForSubType } from '../registry';
import { MAX_ANSWER_DIGITS, NUMERIC_INPUT_REGEX } from '../validator';
import { MAX_DIFFICULTY_LEVEL, MIN_DIFFICULTY_LEVEL } from '../types';
import type { CategoryId, GameId, SubType } from '../types';
import type { GeneratedItem, InputKind, ItemPrompt } from './types';

/* ------------------------------------------------------------------ */
/* Level scaling                                                       */
/* ------------------------------------------------------------------ */

/** Clamp a level into the valid 1–10 range. */
export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return MIN_DIFFICULTY_LEVEL;
  return Math.min(MAX_DIFFICULTY_LEVEL, Math.max(MIN_DIFFICULTY_LEVEL, Math.round(level)));
}

/** Normalised position of a level within 1–10, in [0, 1]. */
export function levelT(level: number): number {
  return (clampLevel(level) - MIN_DIFFICULTY_LEVEL) / (MAX_DIFFICULTY_LEVEL - MIN_DIFFICULTY_LEVEL);
}

/**
 * Smoothly interpolate an inclusive integer range as level rises.
 * `minAtLevel1`/`maxAtLevel1` at level 1, widening to `maxAtLevel10`.
 */
export function levelRange(
  level: number,
  minAtLevel1: number,
  maxAtLevel1: number,
  maxAtLevel10: number,
): { min: number; max: number } {
  const t = levelT(level);
  const max = Math.round(maxAtLevel1 + t * (maxAtLevel10 - maxAtLevel1));
  return { min: minAtLevel1, max: Math.max(minAtLevel1, max) };
}

/* ------------------------------------------------------------------ */
/* Answer validation                                                   */
/* ------------------------------------------------------------------ */

/** Largest magnitude a 7-digit signed answer can hold. */
export const MAX_ANSWER_MAGNITUDE = 10 ** MAX_ANSWER_DIGITS - 1;

/**
 * Assert an answer is a clean integer that `validator.ts` will accept.
 *
 * Every generator runs its answer through this before returning, so a
 * malformed item can never reach the UI or the scorer.
 */
export function assertNumericAnswer(answer: string, allowNegative: boolean): void {
  if (typeof answer !== 'string' || answer.length === 0) {
    throw new Error('Generator produced an empty answer');
  }
  if (!NUMERIC_INPUT_REGEX.test(answer)) {
    throw new Error(`Generator produced a non-conforming answer: "${answer}"`);
  }
  if (!allowNegative && answer.startsWith('-')) {
    throw new Error(`Negative answer for a non-negative item: "${answer}"`);
  }

  const magnitude = Math.abs(Number.parseInt(answer, 10));
  if (!Number.isFinite(magnitude) || magnitude > MAX_ANSWER_MAGNITUDE) {
    throw new Error(`Generator produced an out-of-range answer: "${answer}"`);
  }
}

/** Format an integer answer, normalising `-0` to `0`. */
export function formatAnswer(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Generator produced a non-finite answer: ${value}`);
  }
  const rounded = Math.round(value);
  return String(rounded === 0 ? 0 : rounded);
}

/* ------------------------------------------------------------------ */
/* Fingerprints                                                        */
/* ------------------------------------------------------------------ */

/**
 * Stable content fingerprint.
 *
 * Reuses the PRNG's FNV-1a hash so no extra dependency is needed. Two items
 * with identical semantic content collide; different content does not, within
 * a session's item count.
 */
export function makeFingerprint(parts: readonly (string | number)[]): string {
  return hashSeedString(parts.map((p) => String(p)).join('|')).toString(36);
}

/* ------------------------------------------------------------------ */
/* Time budgets                                                        */
/* ------------------------------------------------------------------ */

export interface TimeBudget {
  readonly targetLatencyMs: number;
  readonly timeLimitMs: number;
}

/**
 * Derive a fair target/limit pair for an item.
 *
 * The target comes from the registry (technique, or category default for
 * technique-free drills). The limit grows with level and keeps headroom over
 * the target, so a slow-but-correct answer is not punished arbitrarily.
 */
export function timeBudgetFor(
  subType: SubType,
  level: number,
  options: { limitFactor?: number; minLimitMs?: number; maxLimitMs?: number } = {},
): TimeBudget {
  const targetLatencyMs = getTargetLatencyMsForSubType(subType);
  const growth = 1 + (clampLevel(level) - MIN_DIFFICULTY_LEVEL) * 0.12;
  const limitFactor = options.limitFactor ?? 2.2;

  const rawLimit = targetLatencyMs * growth * limitFactor;
  const timeLimitMs = Math.round(
    Math.min(options.maxLimitMs ?? 60_000, Math.max(options.minLimitMs ?? 2_000, rawLimit)),
  );

  return { targetLatencyMs, timeLimitMs };
}

/* ------------------------------------------------------------------ */
/* Item builder                                                        */
/* ------------------------------------------------------------------ */

export interface BuildItemInput<TPrompt extends ItemPrompt> {
  readonly id: string;
  readonly gameId: GameId;
  readonly categoryId: CategoryId;
  readonly subType: SubType;
  readonly level: number;
  readonly inputKind: InputKind;
  readonly prompt: TPrompt;
  readonly allowNegative: boolean;
  readonly answer: string;
  readonly choices?: readonly string[];
  readonly solutionSteps: readonly string[];
  readonly fingerprintParts: readonly (string | number)[];
  readonly targetLatencyMs?: number;
  readonly timeLimitMs?: number;
}

/**
 * Assemble a validated `GeneratedItem`.
 *
 * Runs the answer through {@link assertNumericAnswer} for numeric/sequence
 * input and checks choice items expose a unique correct answer, so a broken
 * item fails loudly at generation time rather than in the UI.
 */
export function buildItem<TPrompt extends ItemPrompt>(
  input: BuildItemInput<TPrompt>,
): GeneratedItem<TPrompt> {
  const level = clampLevel(input.level);

  if (input.inputKind === 'numeric' || input.inputKind === 'sequence') {
    assertNumericAnswer(input.answer, input.allowNegative);
  } else {
    const choices = input.choices ?? [];
    if (choices.length < 2) {
      throw new Error(`Choice item ${input.id} needs at least 2 options`);
    }
    if (new Set(choices).size !== choices.length) {
      throw new Error(`Choice item ${input.id} has duplicate options`);
    }
    if (!choices.includes(input.answer)) {
      throw new Error(`Choice item ${input.id}: answer is not among its options`);
    }
  }

  if (input.solutionSteps.length === 0) {
    throw new Error(`Item ${input.id} must expose at least one solution step`);
  }

  const budget = timeBudgetFor(input.subType, level);

  return {
    id: input.id,
    fingerprint: makeFingerprint(input.fingerprintParts),
    gameId: input.gameId,
    categoryId: input.categoryId,
    subType: input.subType,
    level,
    inputKind: input.inputKind,
    prompt: input.prompt,
    allowNegative: input.allowNegative,
    targetLatencyMs: input.targetLatencyMs ?? budget.targetLatencyMs,
    timeLimitMs: input.timeLimitMs ?? budget.timeLimitMs,
    answer: input.answer,
    ...(input.choices ? { choices: input.choices } : {}),
    solutionSteps: input.solutionSteps,
  };
}