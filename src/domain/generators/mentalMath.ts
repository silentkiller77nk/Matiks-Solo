/**
 * Matiks Solo — G01 `mental_math_arena` generators.
 *
 * PURE TYPESCRIPT and fully deterministic: every value comes from the injected
 * `Rng` and the explicit `level`. No clock, no global randomness.
 *
 * All four sub-types are technique-free arithmetic drills. They bill to the
 * `mathematics` category only, which is what keeps them out of Logic's
 * `pattern_recognition` SkillState (see the G01 spillover regression test).
 *
 * Every answer is a clean integer within the `^-?\d{1,7}$` validator budget.
 */

import type { Rng } from '../prng';
import { getGame } from '../registry';
import type { SubType } from '../types';
import { buildItem, clampLevel, formatAnswer, levelT } from './common';
import type {
  ArithmeticExpressionPrompt,
  GeneratedItem,
  MissingOperandPrompt,
  SignedOperand,
} from './types';

const GAME_ID = 'mental_math_arena' as const;

export interface GenerateOptions {
  readonly level: number;
  /** Sequence number within a session, used to make ids unique. */
  readonly index?: number;
}

/** Number of operands in a chain, growing smoothly with level. */
function operandCount(level: number): number {
  // L1 -> 2 operands, L10 -> 6 operands.
  return 2 + Math.round(levelT(level) * 4);
}

/** Magnitude ceiling for a single operand at this level. */
function operandMagnitude(level: number): number {
  // L1 -> up to 20, L10 -> up to 500.
  return Math.round(20 + levelT(level) * 480);
}

/** Whether minus operands are allowed at this level. */
function allowsSubtraction(level: number): boolean {
  return level >= 4;
}

function drawOperand(rng: Rng, level: number): SignedOperand {
  const magnitude = rng.int(2, operandMagnitude(level));
  const operator: SignedOperand['operator'] =
    allowsSubtraction(level) && rng.chance(0.35) ? '-' : '+';
  return { operator, value: magnitude };
}

function renderExpression(operands: readonly SignedOperand[]): string {
  return operands
    .map((operand, index) =>
      index === 0 ? String(operand.value) : ` ${operand.operator} ${operand.value}`,
    )
    .join('');
}

function evaluateChain(operands: readonly SignedOperand[]): number {
  const first = operands[0];
  let total = first ? (first.operator === '-' ? -first.value : first.value) : 0;

  for (let i = 1; i < operands.length; i += 1) {
    const operand = operands[i];
    if (!operand) continue;
    total += operand.operator === '-' ? -operand.value : operand.value;
  }

  return total;
}

function makeId(subType: SubType, level: number, index: number, rng: Rng): string {
  return `${GAME_ID}:${subType}:L${level}:${index}:${rng.int(0, 0xfffff).toString(36)}`;
}

/* ------------------------------------------------------------------ */
/* chain_sum                                                           */
/* ------------------------------------------------------------------ */

/**
 * Signed operand chain, e.g. `24 + 78 + 23 - 34`.
 * Operand count and magnitude both scale with level.
 */
export function generateChainSum(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<ArithmeticExpressionPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;
  const count = operandCount(level);

  const operands: SignedOperand[] = [];
  for (let i = 0; i < count; i += 1) {
    const operand = drawOperand(rng, level);
    // The leading operand is rendered without a sign, so it must never be
    // negative — otherwise the expression and the answer would disagree.
    operands.push(i === 0 ? { ...operand, operator: '+' } : operand);
  }

  // Nudge away from zero so the item is never trivially `0`. Rebuild rather
  // than mutate, because operands are readonly.
  let total = evaluateChain(operands);
  if (total === 0) {
    const last = operands[operands.length - 1];
    if (last) {
      operands[operands.length - 1] = { ...last, value: last.value + 1 };
      total = evaluateChain(operands);
    }
  }

  const allowNegative = total < 0;
  const answer = formatAnswer(total);

  const prompt: ArithmeticExpressionPrompt = {
    kind: 'arithmetic_expression',
    expression: renderExpression(operands),
    operands,
  };

  return buildItem({
    id: makeId('chain_sum', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'mathematics',
    subType: 'chain_sum',
    level,
    inputKind: 'numeric',
    prompt,
    allowNegative,
    answer,
    solutionSteps: buildChainSteps(operands, total),
    fingerprintParts: ['chain_sum', level, prompt.expression],
  });
}

function buildChainSteps(operands: readonly SignedOperand[], total: number): string[] {
  const first = operands[0];
  const steps: string[] = [`Start with ${first ? first.value : 0}.`];

  let running = first ? (first.operator === '-' ? -first.value : first.value) : 0;

  for (let i = 1; i < operands.length; i += 1) {
    const operand = operands[i];
    if (!operand) continue;
    running += operand.operator === '-' ? -operand.value : operand.value;
    steps.push(`${operand.operator} ${operand.value} → ${running}`);
  }

  steps.push(`Final total: ${total}`);
  return steps;
}

/* ------------------------------------------------------------------ */
/* mul_grid                                                            */
/* ------------------------------------------------------------------ */

/**
 * Multiplication drill. Factor width scales with level: single-digit at L1,
 * up to three digits by L10. The product is always an exact integer.
 */
export function generateMulGrid(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<ArithmeticExpressionPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  // Digits per factor: 1 digit at L1, widening to 3 by L10.
  const digitsA = 1 + Math.round(levelT(level) * 1.6);
  const digitsB = level >= 6 ? 2 : 1;

  const a = rng.int(10 ** (digitsA - 1), 10 ** digitsA - 1);
  const b = rng.int(10 ** (digitsB - 1), 10 ** digitsB - 1);
  const product = a * b;

  const prompt: ArithmeticExpressionPrompt = {
    kind: 'arithmetic_expression',
    expression: `${a} × ${b}`,
    operands: [
      { operator: '+', value: a },
      { operator: '×', value: b },
    ],
  };

  return buildItem({
    id: makeId('mul_grid', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'mathematics',
    subType: 'mul_grid',
    level,
    inputKind: 'numeric',
    prompt,
    // Both factors are positive, so the product always is too.
    allowNegative: false,
    answer: formatAnswer(product),
    solutionSteps: [
      `Multiply ${a} × ${b}.`,
      `The product is exactly ${product}.`,
      `Answer: ${product}`,
    ],
    fingerprintParts: ['mul_grid', level, a, b],
  });
}

/* ------------------------------------------------------------------ */
/* cross_math                                                          */
/* ------------------------------------------------------------------ */

/**
 * Two-step / missing-operand arithmetic, e.g. `12 + ? × 7 = 54`.
 *
 * The unknown is drawn FIRST and the equation is then built forwards, so an
 * integer solution is guaranteed by construction rather than by search.
 */
export function generateCrossMath(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<MissingOperandPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  const unknownMagnitude = Math.round(3 + levelT(level) * 40);
  const negativesAllowed = level >= 6;
  const unknown =
    negativesAllowed && rng.chance(0.3)
      ? -rng.int(2, unknownMagnitude)
      : rng.int(2, unknownMagnitude);

  const multiplier = rng.int(2, Math.round(3 + levelT(level) * 8));
  const constant = rng.int(1, Math.round(10 + levelT(level) * 90));

  // Built forwards: constant + unknown × multiplier = result.
  const product = unknown * multiplier;
  const result = constant + product;

  const prompt: MissingOperandPrompt = {
    kind: 'missing_operand',
    template: `${constant} + ? × ${multiplier} = ${result}`,
    unknownOperator: '×',
    solution: unknown,
  };

  return buildItem({
    id: makeId('cross_math', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'mathematics',
    subType: 'cross_math',
    level,
    inputKind: 'numeric',
    prompt,
    allowNegative: unknown < 0,
    answer: formatAnswer(unknown),
    solutionSteps: [
      `Isolate the product: ${result} − ${constant} = ${product}.`,
      `Divide by the multiplier: ${product} ÷ ${multiplier} = ${unknown}.`,
      `Check: ${constant} + ${unknown} × ${multiplier} = ${result}.`,
    ],
    fingerprintParts: ['cross_math', level, constant, unknown, multiplier],
  });
}

/* ------------------------------------------------------------------ */
/* division_round                                                      */
/* ------------------------------------------------------------------ */

/**
 * Exact integer division.
 *
 * The dividend is constructed as `divisor × quotient`, so there is never a
 * rounding ambiguity — the answer is always exact.
 */
export function generateDivisionRound(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<ArithmeticExpressionPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  const divisor = rng.int(2, Math.round(9 + levelT(level) * 80));
  const quotient = rng.int(2, Math.round(9 + levelT(level) * 90));

  // Constructed, not searched: division is exact by design.
  const dividend = divisor * quotient;

  const prompt: ArithmeticExpressionPrompt = {
    kind: 'arithmetic_expression',
    expression: `${dividend} ÷ ${divisor}`,
    operands: [
      { operator: '+', value: dividend },
      { operator: '÷', value: divisor },
    ],
  };

  return buildItem({
    id: makeId('division_round', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'mathematics',
    subType: 'division_round',
    level,
    inputKind: 'numeric',
    prompt,
    allowNegative: false,
    answer: formatAnswer(quotient),
    solutionSteps: [
      `${dividend} ÷ ${divisor} asks how many ${divisor}s fit into ${dividend}.`,
      `${divisor} × ${quotient} = ${dividend}, so the quotient is exact.`,
      `Answer: ${quotient}`,
    ],
    fingerprintParts: ['division_round', level, dividend, divisor],
  });
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

export type MathSubType = 'chain_sum' | 'mul_grid' | 'cross_math' | 'division_round';

const GENERATORS: Record<
  MathSubType,
  (rng: Rng, options: GenerateOptions) => GeneratedItem
> = {
  chain_sum: generateChainSum,
  mul_grid: generateMulGrid,
  cross_math: generateCrossMath,
  division_round: generateDivisionRound,
};

/** Generate one G01 item for the given sub-type. */
export function generateMathItem(
  rng: Rng,
  subType: MathSubType,
  options: GenerateOptions,
): GeneratedItem {
  const generator = GENERATORS[subType];
  if (!generator) throw new Error(`Unknown G01 sub-type: ${subType}`);
  return generator(rng, options);
}

/** Every sub-type G01 can emit, straight from the registry. */
export function mathSubTypes(): readonly SubType[] {
  return getGame(GAME_ID).subTypes;
}