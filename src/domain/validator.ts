/**
 * Matiks Solo — Input validation.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 */

import { isCategoryId, isGameId, isSubTypeId, isTechniqueId } from './registry';
import type { CategoryId, GameId, SubType, TechniqueId } from './types';

/* ------------------------------------------------------------------ */
/* Numeric answer input                                                */
/* ------------------------------------------------------------------ */

/**
 * Canonical keypad format: an optional minus sign followed by 1..7 digits.
 * Accepts `-0`, rejects `+5`, `5.0`, `1e3`, `0012`, spaces and empties.
 */
export const NUMERIC_INPUT_REGEX = /^-?\d{1,7}$/;

/** Maximum number of digits (excluding the sign) allowed in an answer. */
export const MAX_ANSWER_DIGITS = 7;

/** Largest magnitude representable under the 7-digit rule: 9,999,999. */
export const MAX_ANSWER_VALUE = 9_999_999;

export type NumericInputReason = 'ok' | 'empty' | 'too_long' | 'bad_format' | 'not_finite';

export interface NumericInputCheck {
  readonly valid: boolean;
  /** `true` when the raw text parses to a negative number. */
  readonly negative: boolean;
  /** Parsed integer, or null when the input is invalid. */
  readonly value: number | null;
  readonly reason: NumericInputReason;
}

/**
 * Validate a typed numeric answer.
 *
 * The regex is the authority on format. The `negative` flag is reported per
 * item so callers can decide whether a given question even permits a
 * negative result (e.g. "how many" questions never do).
 */
export function validateNumericInput(raw: string): NumericInputCheck {
  if (typeof raw !== 'string' || raw.length === 0) {
    return { valid: false, negative: false, value: null, reason: 'empty' };
  }

  if (!NUMERIC_INPUT_REGEX.test(raw)) {
    // Distinguish "too long" from "wrong shape" for better UI messaging.
    const digitsOnly = raw.startsWith('-') ? raw.slice(1) : raw;
    const tooLong = /^\d+$/.test(digitsOnly) && digitsOnly.length > MAX_ANSWER_DIGITS;
    return {
      valid: false,
      negative: raw.startsWith('-'),
      value: null,
      reason: tooLong ? 'too_long' : 'bad_format',
    };
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) {
    return { valid: false, negative: raw.startsWith('-'), value: null, reason: 'not_finite' };
  }

  // Normalise `-0` to `0` so callers never observe a negative zero.
  const value = parsed === 0 ? 0 : parsed;

  return { valid: true, negative: value < 0, value, reason: 'ok' };
}

/** True when `raw` is a syntactically valid numeric answer. */
export function isValidNumericInput(raw: string): boolean {
  return validateNumericInput(raw).valid;
}

/** Parse a validated answer to a number, or null when invalid. */
export function parseNumericAnswer(raw: string): number | null {
  const check = validateNumericInput(raw);
  return check.valid ? check.value : null;
}

export interface AnswerCheckOptions {
  /** Whether this item permits a negative result. Defaults to true. */
  readonly allowNegative?: boolean;
  /** Tolerance for numeric comparison against the expected value. */
  readonly tolerance?: number;
}

export interface AnswerCheck {
  readonly valid: boolean;
  readonly correct: boolean;
  readonly negative: boolean;
  readonly value: number | null;
  readonly reason: NumericInputReason | 'negative_not_allowed';
}

/**
 * Validate a submitted answer against the expected value.
 *
 * A negative answer is rejected outright when `allowNegative` is false,
 * before any comparison happens.
 */
export function checkAnswer(
  raw: string,
  expected: number,
  options: AnswerCheckOptions = {},
): AnswerCheck {
  const allowNegative = options.allowNegative ?? true;
  const check = validateNumericInput(raw);

  if (!check.valid || check.value === null) {
    return {
      valid: false,
      correct: false,
      negative: check.negative,
      value: null,
      reason: check.reason,
    };
  }

  if (check.negative && !allowNegative) {
    return {
      valid: false,
      correct: false,
      negative: true,
      value: check.value,
      reason: 'negative_not_allowed',
    };
  }

  const tolerance = Math.max(0, options.tolerance ?? 0);
  const correct = Math.abs(check.value - expected) <= tolerance;

  return { valid: true, correct, negative: check.negative, value: check.value, reason: 'ok' };
}

/* ------------------------------------------------------------------ */
/* Keypad gating                                                       */
/* ------------------------------------------------------------------ */

export interface KeypadInputOptions {
  /** Whether the keypad exposes a minus key for this item. */
  readonly allowNegative?: boolean;
  /** Current keypad buffer. */
  readonly buffer: string;
  /** The key just pressed: '0'-'9', '-' or 'backspace'. */
  readonly key: string;
}

/**
 * Decide whether a keypad press should extend the buffer.
 * Enforces the 7-digit cap and the per-item negative flag.
 */
export function canAppendKeypadInput(options: KeypadInputOptions): boolean {
  const { buffer, key } = options;
  const allowNegative = options.allowNegative ?? true;

  if (key === 'backspace') return buffer.length > 0;

  if (key === '-') {
    // A minus is only ever legal as the very first character.
    return allowNegative && buffer.length === 0;
  }

  if (!/^\d$/.test(key)) return false;

  const digits = buffer.startsWith('-') ? buffer.slice(1) : buffer;
  return digits.length < MAX_ANSWER_DIGITS;
}

/* ------------------------------------------------------------------ */
/* Identifier validation                                               */
/* ------------------------------------------------------------------ */

export function isValidGameId(value: unknown): value is GameId {
  return typeof value === 'string' && isGameId(value);
}

export function isValidCategoryId(value: unknown): value is CategoryId {
  return typeof value === 'string' && isCategoryId(value);
}

export function isValidTechniqueId(value: unknown): value is TechniqueId {
  return typeof value === 'string' && isTechniqueId(value);
}

export function isValidSubTypeId(value: unknown): value is SubType {
  return typeof value === 'string' && isSubTypeId(value);
}

/* ------------------------------------------------------------------ */
/* Misc field validation                                               */
/* ------------------------------------------------------------------ */

/** A local `YYYY-MM-DD` day key, validated as a real calendar date. */
export const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_KEY_REGEX.test(value)) return false;
  const parts = value.split('-').map(Number);
  const [y, m, d] = parts;
  if (y === undefined || m === undefined || d === undefined) return false;
  if (m < 1 || m > 12) return false;
  const date = new Date(y, m - 1, d);
  return date.getFullYear() === y && date.getMonth() === m - 1 && date.getDate() === d;
}

/** Finite, non-negative integer. */
export function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/** Finite number inside an inclusive range. */
export function isInRange(value: unknown, min: number, max: number): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

/** A non-empty string. */
export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}