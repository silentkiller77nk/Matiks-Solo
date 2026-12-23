import { describe, expect, it } from 'vitest';

import {
  DATE_KEY_REGEX,
  MAX_ANSWER_DIGITS,
  MAX_ANSWER_VALUE,
  NUMERIC_INPUT_REGEX,
  canAppendKeypadInput,
  checkAnswer,
  isCount,
  isInRange,
  isNonEmptyString,
  isValidDateKey,
  isValidNumericInput,
  parseNumericAnswer,
  validateNumericInput,
} from '../validator';

describe('NUMERIC_INPUT_REGEX', () => {
  it('is exactly ^-?\\d{1,7}$', () => {
    expect(NUMERIC_INPUT_REGEX.source).toBe('^-?\\d{1,7}$');
  });

  it('accepts well-formed input', () => {
    expect(NUMERIC_INPUT_REGEX.test('-1234567')).toBe(true);
    expect(NUMERIC_INPUT_REGEX.test('1234567')).toBe(true);
    expect(NUMERIC_INPUT_REGEX.test('0')).toBe(true);
    expect(NUMERIC_INPUT_REGEX.test('-0')).toBe(true);
  });

  it('rejects malformed input', () => {
    expect(NUMERIC_INPUT_REGEX.test('')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('12345678')).toBe(false); // 8 digits
    expect(NUMERIC_INPUT_REGEX.test('+5')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('5.0')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('1e3')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test(' 12')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('12 ')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('12a')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('--5')).toBe(false);
    expect(NUMERIC_INPUT_REGEX.test('- 5')).toBe(false);
  });

  it('exposes the documented limits', () => {
    expect(MAX_ANSWER_DIGITS).toBe(7);
    expect(MAX_ANSWER_VALUE).toBe(9_999_999);
  });
});

describe('validateNumericInput', () => {
  it('accepts and parses valid input', () => {
    const check = validateNumericInput('-42');
    expect(check.valid).toBe(true);
    expect(check.value).toBe(-42);
    expect(check.negative).toBe(true);
    expect(check.reason).toBe('ok');
  });

  it('reports the negative flag per input', () => {
    expect(validateNumericInput('42').negative).toBe(false);
    expect(validateNumericInput('-42').negative).toBe(true);
    // -0 parses to 0, which is not negative.
    expect(validateNumericInput('-0').value).toBe(0);
    expect(validateNumericInput('-0').negative).toBe(false);
  });

  it('classifies an empty buffer', () => {
    const check = validateNumericInput('');
    expect(check.valid).toBe(false);
    expect(check.reason).toBe('empty');
    expect(check.value).toBeNull();
  });

  it('distinguishes too-long from bad format', () => {
    expect(validateNumericInput('12345678').reason).toBe('too_long');
    expect(validateNumericInput('-12345678').reason).toBe('too_long');
    expect(validateNumericInput('12.5').reason).toBe('bad_format');
    expect(validateNumericInput('abc').reason).toBe('bad_format');
  });

  it('never returns a value for invalid input', () => {
    for (const raw of ['', '12345678', 'abc', '+1', '1.0', ' ']) {
      expect(validateNumericInput(raw).value).toBeNull();
    }
  });

  it('convenience helpers agree with the checker', () => {
    expect(isValidNumericInput('123')).toBe(true);
    expect(isValidNumericInput('12345678')).toBe(false);
    expect(parseNumericAnswer('-99')).toBe(-99);
    expect(parseNumericAnswer('nope')).toBeNull();
  });
});

describe('checkAnswer', () => {
  it('marks a matching answer correct', () => {
    const result = checkAnswer('42', 42);
    expect(result.valid).toBe(true);
    expect(result.correct).toBe(true);
  });

  it('marks a mismatching answer incorrect but still valid', () => {
    const result = checkAnswer('41', 42);
    expect(result.valid).toBe(true);
    expect(result.correct).toBe(false);
  });

  it('honours a tolerance', () => {
    expect(checkAnswer('100', 105, { tolerance: 10 }).correct).toBe(true);
    expect(checkAnswer('100', 120, { tolerance: 10 }).correct).toBe(false);
  });

  it('rejects negatives when the item disallows them', () => {
    const result = checkAnswer('-5', 5, { allowNegative: false });
    expect(result.valid).toBe(false);
    expect(result.correct).toBe(false);
    expect(result.negative).toBe(true);
    expect(result.reason).toBe('negative_not_allowed');
  });

  it('accepts negatives when the item allows them', () => {
    const result = checkAnswer('-5', -5, { allowNegative: true });
    expect(result.valid).toBe(true);
    expect(result.correct).toBe(true);
  });

  it('defaults to allowing negatives', () => {
    expect(checkAnswer('-5', -5).correct).toBe(true);
  });

  it('propagates format failures', () => {
    const result = checkAnswer('', 42);
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('empty');
  });
});

describe('canAppendKeypadInput', () => {
  it('allows digits up to the 7-digit cap', () => {
    let buffer = '';
    for (let i = 0; i < MAX_ANSWER_DIGITS; i += 1) {
      expect(canAppendKeypadInput({ buffer, key: String(i + 1) })).toBe(true);
      buffer += String(i + 1);
    }
    // The 8th digit is refused.
    expect(canAppendKeypadInput({ buffer, key: '9' })).toBe(false);
  });

  it('does not count the minus sign toward the digit cap', () => {
    expect(canAppendKeypadInput({ buffer: '-1234567', key: '8' })).toBe(false);
    expect(canAppendKeypadInput({ buffer: '-123456', key: '7' })).toBe(true);
  });

  it('only allows minus as the first character', () => {
    expect(canAppendKeypadInput({ buffer: '', key: '-' })).toBe(true);
    expect(canAppendKeypadInput({ buffer: '12', key: '-' })).toBe(false);
  });

  it('refuses minus when the item disallows negatives', () => {
    expect(canAppendKeypadInput({ buffer: '', key: '-', allowNegative: false })).toBe(false);
    expect(canAppendKeypadInput({ buffer: '', key: '-', allowNegative: true })).toBe(true);
  });

  it('supports backspace only when there is something to delete', () => {
    expect(canAppendKeypadInput({ buffer: '', key: 'backspace' })).toBe(false);
    expect(canAppendKeypadInput({ buffer: '5', key: 'backspace' })).toBe(true);
  });

  it('rejects unknown keys', () => {
    expect(canAppendKeypadInput({ buffer: '', key: 'enter' })).toBe(false);
    expect(canAppendKeypadInput({ buffer: '', key: '+' })).toBe(false);
  });
});

describe('identifier and field validation', () => {
  it('validates date keys', () => {
    expect(DATE_KEY_REGEX.source).toBe('^\\d{4}-\\d{2}-\\d{2}$');
    expect(isValidDateKey('2026-03-15')).toBe(true);
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidDateKey(20260315)).toBe(false);
    expect(isValidDateKey(null)).toBe(false);
  });

  it('validates counts and ranges', () => {
    expect(isCount(0)).toBe(true);
    expect(isCount(5)).toBe(true);
    expect(isCount(-1)).toBe(false);
    expect(isCount(1.5)).toBe(false);
    expect(isCount('5')).toBe(false);

    expect(isInRange(5, 1, 10)).toBe(true);
    expect(isInRange(1, 1, 10)).toBe(true);
    expect(isInRange(10, 1, 10)).toBe(true);
    expect(isInRange(0, 1, 10)).toBe(false);
    expect(isInRange(11, 1, 10)).toBe(false);
    expect(isInRange(Number.NaN, 1, 10)).toBe(false);
  });

  it('validates non-empty strings', () => {
    expect(isNonEmptyString('hi')).toBe(true);
    expect(isNonEmptyString('   ')).toBe(false);
    expect(isNonEmptyString('')).toBe(false);
    expect(isNonEmptyString(7)).toBe(false);
  });
});