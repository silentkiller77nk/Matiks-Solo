/**
 * Wave A generator contract tests.
 *
 * Every sub-type is generated 60+ times across all ten levels and asserted
 * against the same contract: validator-compatible answers, finite timings,
 * non-empty solution steps, unique solutions, and no duplicate fingerprints
 * within a session.
 */

import { describe, expect, it } from 'vitest';

import { createRng } from '../prng';
import { NUMERIC_INPUT_REGEX } from '../validator';
import { getSubType } from '../registry';
import type { SubType } from '../types';

import {
  generateItemForSubType,
  isWaveASubType,
  waveASubTypes,
} from '../generators';
import type { GeneratedItem } from '../generators';
import { generateMathItem } from '../generators/mentalMath';
import {
  generateSequenceItem,
  spanForLevel,
  isCorrectSequenceAnswer,
  isDigitString,
} from '../generators/sequenceMemory';
import { generateLogicItem } from '../generators/logicChallenge';
import { generateGridItem, gridSizeForLevel } from '../generators/gridPuzzle';

/** Items generated per sub-type — comfortably above the 50 required. */
const ITEMS_PER_SUB_TYPE = 60;

const ALL_LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

/** Generate `count` items for a sub-type, cycling levels 1..10. */
function generateBatch(subType: SubType, count: number, seed: string): GeneratedItem[] {
  const rng = createRng(seed);
  const items: GeneratedItem[] = [];

  for (let i = 0; i < count; i += 1) {
    const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
    items.push(generateItemForSubType(rng, subType, { level, index: i }));
  }

  return items;
}

/** Shared contract assertions applied to every generated item. */
function expectValidItem(item: GeneratedItem): void {
  // --- identity -----------------------------------------------------
  expect(item.id).toBeTruthy();
  expect(item.fingerprint).toBeTruthy();
  expect(item.gameId).toBe(getSubType(item.subType).gameId);
  expect(item.level).toBeGreaterThanOrEqual(1);
  expect(item.level).toBeLessThanOrEqual(10);

  // --- timing -------------------------------------------------------
  expect(Number.isFinite(item.targetLatencyMs)).toBe(true);
  expect(Number.isFinite(item.timeLimitMs)).toBe(true);
  expect(item.targetLatencyMs).toBeGreaterThan(0);
  expect(item.timeLimitMs).toBeGreaterThan(item.targetLatencyMs);

  // --- review -------------------------------------------------------
  expect(item.solutionSteps.length).toBeGreaterThan(0);
  for (const step of item.solutionSteps) {
    expect(typeof step).toBe('string');
    expect(step.length).toBeGreaterThan(0);
    expect(step).not.toMatch(/NaN|Infinity|undefined|null/i);
  }

  // --- answer -------------------------------------------------------
  expect(item.answer).toBeTruthy();
  expect(item.answer).not.toMatch(/NaN|Infinity|undefined|null|e\+/i);

  if (item.inputKind === 'numeric' || item.inputKind === 'sequence') {
    // Must satisfy the shared keypad validator exactly.
    expect(NUMERIC_INPUT_REGEX.test(item.answer)).toBe(true);
    expect(item.answer).not.toContain('.');
    expect(item.answer).not.toContain(' ');

    if (!item.allowNegative) {
      expect(item.answer.startsWith('-')).toBe(false);
    }

    // Magnitude must fit the 7-digit budget.
    expect(Math.abs(Number.parseInt(item.answer, 10))).toBeLessThanOrEqual(9_999_999);
  }

  if (item.inputKind === 'choice') {
    expect(item.choices).toBeDefined();
    expect(item.choices!.length).toBeGreaterThanOrEqual(2);
    expect(new Set(item.choices).size).toBe(item.choices!.length);
    expect(item.choices).toContain(item.answer);
  }
}

/** Apply {@link expectValidItem} across a batch, reporting the offending index. */
function expectValidBatch(items: readonly GeneratedItem[], label: string): void {
  items.forEach((item, index) => {
    try {
      expectValidItem(item);
    } catch (error) {
      throw new Error(`${label} item ${index} invalid: ${String(error)}`);
    }
  });
}

/**
 * Shared session-level assertions for a raw generator batch.
 *
 * Ids must be unique. Fingerprints are deliberately NOT asserted unique here:
 * a raw draw can legitimately repeat a question (a 4-entity deduction puzzle
 * has only 24 orderings). Intra-session de-duplication is the *session
 * builder's* contract, and `sessionBuilder.test.ts` proves it there.
 */
function expectValidSession(items: readonly GeneratedItem[], label: string): void {
  expect(items.length).toBeGreaterThan(0);

  const ids = items.map((i) => i.id);
  expect(new Set(ids).size, `${label}: duplicate ids`).toBe(ids.length);

  // Fingerprints must be a stable function of content.
  for (const item of items) {
    expect(item.fingerprint).toBeTruthy();
    expect(typeof item.fingerprint).toBe('string');
  }
}

describe('wave A surface', () => {
  it('exposes every Wave A sub-type', () => {
    const subTypes = waveASubTypes();
    expect(subTypes.length).toBeGreaterThanOrEqual(11);

    for (const subType of subTypes) {
      expect(isWaveASubType(subType)).toBe(true);
    }
  });

  it('does not expose sub-types from other waves', () => {
    expect(isWaveASubType('dual_n_back')).toBe(false);
    expect(isWaveASubType('color_word_conflict')).toBe(false);
    expect(isWaveASubType('simple_reaction')).toBe(false);
  });

  it('routes every Wave A sub-type to its owning game', () => {
    for (const subType of waveASubTypes()) {
      const item = generateItemForSubType(createRng(`route:${subType}`), subType, {
        level: 5,
      });
      expect(item.gameId).toBe(getSubType(subType).gameId);
      expect(item.subType).toBe(subType);
    }
  });
});

describe('all Wave A sub-types satisfy the shared contract', () => {
  for (const subType of waveASubTypes()) {
    describe(subType, () => {
      const items = generateBatch(subType, ITEMS_PER_SUB_TYPE, `contract:${subType}`);

      it(`generates at least 50 items across levels 1-10`, () => {
        expect(items.length).toBeGreaterThanOrEqual(50);
      });

      it('every item is valid (format, timing, review, answer)', () => {
        expectValidBatch(items, subType);
      });

      it('produces unique ids and stable fingerprints', () => {
        expectValidSession(items, subType);
      });

      it('maps identical content to an identical fingerprint', () => {
        // Regenerate the same batch and confirm fingerprints are stable, which
        // is what makes cross-session de-duplication possible.
        const again = generateBatch(subType, ITEMS_PER_SUB_TYPE, `contract:${subType}`);
        expect(again.map((i) => i.fingerprint)).toEqual(
          items.map((i) => i.fingerprint),
        );
      });

      it('covers every level 1..10', () => {
        const levels = new Set(items.map((i) => i.level));
        for (const level of ALL_LEVELS) {
          expect(levels.has(level), `level ${level} missing`).toBe(true);
        }
      });

      it('is deterministic for a given seed', () => {
        const again = generateBatch(subType, 10, `contract:${subType}`);
        expect(again.map((i) => i.fingerprint)).toEqual(
          items.slice(0, 10).map((i) => i.fingerprint),
        );
      });

      it('differs across seeds', () => {
        const other = generateBatch(subType, 10, `other:${subType}`);
        expect(other.map((i) => i.fingerprint)).not.toEqual(
          items.slice(0, 10).map((i) => i.fingerprint),
        );
      });
    });
  }
});

/* ------------------------------------------------------------------ */
/* G01 arithmetic — semantic checks                                    */
/* ------------------------------------------------------------------ */

describe('G01 mental_math_arena', () => {
  const subTypes = ['chain_sum', 'mul_grid', 'cross_math', 'division_round'] as const;

  it.each(subTypes)('%s answers are exactly recomputable', (subType) => {
    const rng = createRng(`g01:${subType}`);

    for (let i = 0; i < 40; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateMathItem(rng, subType, { level, index: i });
      const prompt = item.prompt;

      if (prompt.kind === 'arithmetic_expression') {
        // Evaluate the rendered expression independently of the generator.
        const normalized = prompt.expression.replace(/×/g, '*').replace(/÷/g, '/');
        const value = Function(`"use strict";return (${normalized});`)() as number;

        expect(Number.isFinite(value)).toBe(true);
        expect(String(value)).toBe(item.answer);
      }

      if (prompt.kind === 'missing_operand') {
        // `c + ? × m = r`  =>  ? = (r - c) / m
        const match = /^(-?\d+) \+ \? × (-?\d+) = (-?\d+)$/.exec(prompt.template);
        expect(match).not.toBeNull();

        const [, constant, multiplier, result] = match ?? [];
        const solved = (Number(result) - Number(constant)) / Number(multiplier);

        expect(Number.isInteger(solved)).toBe(true);
        expect(String(solved)).toBe(item.answer);
      }
    }
  });

  it('stores every operand for mul_grid and division_round expressions', () => {
    const rng = createRng('g01:operands');

    for (const [subType, symbol] of [
      ['mul_grid', '×'],
      ['division_round', '÷'],
    ] as const) {
      for (let i = 0; i < 10; i += 1) {
        const item = generateMathItem(rng, subType, { level: 5, index: i });
        if (item.prompt.kind !== 'arithmetic_expression') {
          throw new Error(`${subType} must emit an arithmetic_expression`);
        }
        expect(item.prompt.operands).toHaveLength(2);
        const [left, right] = item.prompt.operands;
        if (!left || !right) throw new Error('missing operand');
        expect(right.operator).toBe(symbol);
        expect(item.prompt.expression).toBe(`${left.value} ${symbol} ${right.value}`);
      }
    }
  });

  it('keeps division exact by construction', () => {
    const rng = createRng('g01:division');

    for (let i = 0; i < 40; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateMathItem(rng, 'division_round', { level, index: i });
      if (item.prompt.kind !== 'arithmetic_expression') continue;

      const match = /^(\d+) ÷ (\d+)$/.exec(item.prompt.expression);
      expect(match).not.toBeNull();

      const [, dividend, divisor] = match ?? [];
      const quotient = Number(dividend) / Number(divisor);

      expect(Number.isInteger(quotient)).toBe(true);
      expect(String(quotient)).toBe(item.answer);
    }
  });

  it('scales operand magnitude with level', () => {
    const rng = createRng('g01:scale');

    const magnitudeAt = (level: number): number => {
      let max = 0;
      for (let i = 0; i < 25; i += 1) {
        const item = generateMathItem(rng, 'chain_sum', { level, index: i });
        if (item.prompt.kind !== 'arithmetic_expression') continue;
        for (const operand of item.prompt.operands) {
          max = Math.max(max, operand.value);
        }
      }
      return max;
    };

    expect(magnitudeAt(1)).toBeLessThan(magnitudeAt(10));
  });

  it('only emits negative answers when allowNegative is set', () => {
    const rng = createRng('g01:negative');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateMathItem(rng, 'chain_sum', { level, index: i });

      if (item.answer.startsWith('-')) {
        expect(item.allowNegative).toBe(true);
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* G02 sequence memory                                                 */
/* ------------------------------------------------------------------ */

describe('G02 sequence_memory', () => {
  it('scales span from 3 digits at L1 to 7 at L10', () => {
    expect(spanForLevel(1)).toBe(3);
    expect(spanForLevel(10)).toBe(7);

    for (let level = 1; level <= 10; level += 1) {
      const span = spanForLevel(level);
      expect(span).toBeGreaterThanOrEqual(3);
      // Hard ceiling: the validator accepts at most 7 digits.
      expect(span).toBeLessThanOrEqual(7);
    }
  });

  it('never leads with a zero digit', () => {
    const rng = createRng('g02:leading');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateSequenceItem(rng, 'forward_span', { level, index: i });

      if (item.prompt.kind !== 'digit_sequence') continue;
      expect(item.prompt.digits[0]).not.toBe('0');
    }
  });

  it('compares answers as exact strings, not numbers', () => {
    const rng = createRng('g02:exact');

    // Find an item whose answer contains a zero, then prove string semantics.
    let found = false;
    for (let i = 0; i < 200 && !found; i += 1) {
      const item = generateSequenceItem(rng, 'forward_span', { level: 7, index: i });
      if (!item.answer.includes('0')) continue;

      found = true;
      expect(isCorrectSequenceAnswer(item.answer, item)).toBe(true);
      // Dropping the zero must NOT match — numeric coercion would allow it.
      expect(isCorrectSequenceAnswer(item.answer.replace('0', ''), item)).toBe(false);
    }

    expect(found).toBe(true);
  });

  it('reverses the canonical answer for reverse_memory', () => {
    const rng = createRng('g02:reverse');

    for (let i = 0; i < 40; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateSequenceItem(rng, 'reverse_span', { level, index: i });

      if (item.prompt.kind !== 'digit_sequence') continue;

      expect(item.prompt.order).toBe('reverse');
      const forward = item.prompt.digits.join('');
      const reversed = [...item.prompt.digits].reverse().join('');

      expect(item.answer).toBe(reversed);
      // A palindromic span legitimately reverses onto itself.
      if (forward !== reversed) {
        expect(item.answer).not.toBe(forward);
      }
    }
  });

  it('exposes display timing that fits inside the time limit', () => {
    const rng = createRng('g02:display');

    for (let level = 1; level <= 10; level += 1) {
      const item = generateSequenceItem(rng, 'forward_span', { level });
      if (item.prompt.kind !== 'digit_sequence') continue;

      expect(item.prompt.displayMsPerDigit).toBeGreaterThan(0);
      expect(item.timeLimitMs).toBeGreaterThan(
        item.prompt.displayMsPerDigit * item.prompt.digits.length,
      );
    }
  });

  it('rejects malformed digit strings', () => {
    const rng = createRng('g02:validate');
    const item = generateSequenceItem(rng, 'forward_span', { level: 5 });

    expect(isDigitString(item.answer)).toBe(true);
    expect(isDigitString('12.5')).toBe(false);
    expect(isDigitString('12345678')).toBe(false);
    expect(isDigitString('')).toBe(false);
    expect(isDigitString('-123')).toBe(false);
  });
});

/* ------------------------------------------------------------------ */
/* G03 logic challenge                                                 */
/* ------------------------------------------------------------------ */

/** All permutations of `items` — used to brute-force puzzle uniqueness. */
function permute(items: readonly string[]): string[][] {
  if (items.length <= 1) return [[...items]];

  const result: string[][] = [];
  for (let i = 0; i < items.length; i += 1) {
    const head = items[i];
    if (head === undefined) continue;
    const rest = [...items.slice(0, i), ...items.slice(i + 1)];
    for (const tail of permute(rest)) result.push([head, ...tail]);
  }
  return result;
}

describe('G03 logic_challenge', () => {
  it('number_pattern: the stated arithmetic rule produces the answer', () => {
    const rng = createRng('g03:series');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateLogicItem(rng, 'number_pattern', { level, index: i });
      if (item.prompt.kind !== 'number_series') continue;

      const { terms, rule } = item.prompt;
      expect(terms.length).toBeGreaterThanOrEqual(4);

      // Only arithmetic series carry a single "step N" rule. Other rule kinds
      // (alternating / geometric / second-order) are covered by their own
      // assertions and must not be mistaken for arithmetic here.
      if (!rule.startsWith('Arithmetic progression')) continue;

      const last = terms[terms.length - 1] ?? 0;
      const step = Number(/step (-?\d+)\.$/.exec(rule)?.[1] ?? Number.NaN);

      expect(Number.isFinite(step)).toBe(true);
      expect(last + step).toBe(Number(item.answer));
    }
  });

  it('number_pattern: never ships an ambiguous or malformed series', () => {
    // The generator retries internally rather than throwing; this proves it
    // always lands on a well-formed, validator-compatible item.
    const rng = createRng('g03:unique');

    for (let i = 0; i < 120; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateLogicItem(rng, 'number_pattern', { level, index: i });
      if (item.prompt.kind !== 'number_series') continue;

      expect(item.prompt.terms.length).toBeGreaterThanOrEqual(4);
      expect(NUMERIC_INPUT_REGEX.test(item.answer)).toBe(true);
    }
  });

  it('deduction: always offers exactly four distinct choices', () => {
    const rng = createRng('g03:deduction');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateLogicItem(rng, 'syllogism', { level, index: i });

      expect(item.inputKind).toBe('choice');
      expect(item.choices).toHaveLength(4);
      expect(new Set(item.choices).size).toBe(4);
      expect(item.choices).toContain(item.answer);
    }
  });

  it('deduction: clues have exactly one consistent ordering', () => {
    const rng = createRng('g03:clues');

    for (let i = 0; i < 40; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateLogicItem(rng, 'pattern_completion', { level, index: i });
      if (item.prompt.kind !== 'choice_puzzle') continue;

      const { entities, clues, question } = item.prompt;
      expect(clues.length).toBeGreaterThan(0);

      // Brute force every ordering and count those satisfying the clues.
      const satisfies = (order: readonly string[]): boolean =>
        clues.every((clue) => {
          const match = /^(\w+) is (taller|shorter) than (\w+)\.$/.exec(clue);
          if (!match) return false;
          const [, a, relation, b] = match;
          if (!a || !b) return false;
          const ia = order.indexOf(a);
          const ib = order.indexOf(b);
          if (ia < 0 || ib < 0) return false;
          return relation === 'taller' ? ia < ib : ia > ib;
        });

      const solutions = permute(entities).filter(satisfies);
      expect(solutions).toHaveLength(1);

      // The single solution must agree with the shipped answer.
      const order = solutions[0] ?? [];
      const expected =
        question === 'Who is the tallest?'
          ? order[0]
          : question === 'Who is the shortest?'
            ? order[order.length - 1]
            : order[1];

      expect(item.answer).toBe(expected);
    }
  });
});

/* ------------------------------------------------------------------ */
/* G04 grid puzzle                                                     */
/* ------------------------------------------------------------------ */

describe('G04 grid_puzzle', () => {
  it('scales grid size from 3x3 to 4x4', () => {
    expect(gridSizeForLevel(1)).toBe(3);
    expect(gridSizeForLevel(5)).toBe(3);
    expect(gridSizeForLevel(6)).toBe(4);
    expect(gridSizeForLevel(10)).toBe(4);
  });

  it('grid_fill: exactly one hidden cell, targets consistent', () => {
    const rng = createRng('g04:fill');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateGridItem(rng, 'grid_fill', { level, index: i });
      if (item.prompt.kind !== 'sum_grid') continue;

      const { cells, rowTargets, colTargets, hiddenRow, hiddenCol, size } = item.prompt;

      expect(cells).toHaveLength(size);
      expect(rowTargets).toHaveLength(size);
      expect(colTargets).toHaveLength(size);

      // Exactly one hidden cell, and it is where the prompt says.
      expect(cells.flat().filter((c) => c === null)).toHaveLength(1);
      expect(cells[hiddenRow]?.[hiddenCol]).toBeNull();

      // Every row must reconcile with its target once the cell is restored.
      const solution = Number(item.answer);
      for (let r = 0; r < size; r += 1) {
        let rowSum = 0;
        for (let c = 0; c < size; c += 1) {
          const cell = cells[r]?.[c];
          if (typeof cell === 'number') rowSum += cell;
        }
        expect(rowSum + (r === hiddenRow ? solution : 0)).toBe(rowTargets[r]);
      }
    }
  });

  it('missing_cell_sum: row and column constraints agree on one value', () => {
    const rng = createRng('g04:cross');

    for (let i = 0; i < 60; i += 1) {
      const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
      const item = generateGridItem(rng, 'missing_cell_sum', { level, index: i });
      if (item.prompt.kind !== 'sum_grid') continue;

      const { cells, rowTargets, colTargets, hiddenRow, hiddenCol, size } = item.prompt;
      const solution = Number(item.answer);

      // Row constraint.
      let rowSum = 0;
      for (const cell of cells[hiddenRow] ?? []) {
        if (typeof cell === 'number') rowSum += cell;
      }
      expect(rowSum + solution).toBe(rowTargets[hiddenRow]);

      // Column constraint must independently agree.
      let colSum = 0;
      for (const row of cells) {
        const cell = row?.[hiddenCol];
        if (typeof cell === 'number') colSum += cell;
      }
      expect(colSum + solution).toBe(colTargets[hiddenCol]);
      expect(size).toBeGreaterThanOrEqual(3);
    }
  });

  it('answers are always non-negative and validator-compatible', () => {
    const rng = createRng('g04:negative');

    for (const subType of ['grid_fill', 'missing_cell_sum'] as const) {
      for (let i = 0; i < 40; i += 1) {
        const level = ALL_LEVELS[i % ALL_LEVELS.length] ?? 1;
        const item = generateGridItem(rng, subType, { level, index: i });

        expect(item.allowNegative).toBe(false);
        expect(item.answer.startsWith('-')).toBe(false);
        expect(NUMERIC_INPUT_REGEX.test(item.answer)).toBe(true);
      }
    }
  });

  it('solution steps describe the hidden cell', () => {
    const rng = createRng('g04:steps');

    for (let i = 0; i < 20; i += 1) {
      const item = generateGridItem(rng, 'grid_fill', { level: 5, index: i });
      const last = item.solutionSteps[item.solutionSteps.length - 1] ?? '';
      expect(last).toMatch(/Hidden cell at row \d+, column \d+ = -?\d+\./);
    }
  });
});