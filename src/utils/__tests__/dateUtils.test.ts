import { describe, expect, it } from 'vitest';

import { formatDuration } from '../dateUtils';

describe('formatDuration', () => {
  it('formats seconds, minutes and hours for human reading', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(45)).toBe('45s');
    expect(formatDuration(60)).toBe('1m');
    expect(formatDuration(556)).toBe('9m 16s');
    expect(formatDuration(3665)).toBe('1h 1m');
  });

  it('handles non-finite and negative inputs defensively', () => {
    expect(formatDuration(-5)).toBe('0s');
    expect(formatDuration(Number.NaN)).toBe('0s');
  });
});
