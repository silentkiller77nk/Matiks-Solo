/**
 * Matiks Solo — Shared generated-item contract.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Every generator returns a `GeneratedItem`. The `prompt` field is a
 * discriminated union keyed on `kind`, so Phase 3 can render each game with a
 * clean `switch` and no casting.
 */

import type {
  CategoryId,
  DifficultyLevel,
  GameId,
  SubType,
} from '../types';

/* ------------------------------------------------------------------ */
/* Input kinds                                                         */
/* ------------------------------------------------------------------ */

/** How the player answers. Drives keypad vs on-screen digit vs choice list. */
export type InputKind = 'numeric' | 'sequence' | 'choice';

/* ------------------------------------------------------------------ */
/* Prompt payloads                                                     */
/* ------------------------------------------------------------------ */

/** G01 chain_sum / mul_grid / division_round: a signed operand chain. */
export interface ArithmeticExpressionPrompt {
  readonly kind: 'arithmetic_expression';
  /** Rendered expression, e.g. `24 + 78 - 34` or `12 × 7`. */
  readonly expression: string;
  /** Every operand of the expression in display order. */
  readonly operands: readonly ExpressionOperand[];
}

export type ArithmeticOperator = '+' | '-' | '×' | '÷';

/** An operand of any arithmetic prompt shape, with its display operator. */
export interface ExpressionOperand {
  /** Operator preceding this operand when it is not the first operand. */
  readonly operator: ArithmeticOperator;
  readonly value: number;
}

/** An operand in a signed additive chain (chain_sum only). */
export interface SignedOperand {
  readonly operator: '+' | '-';
  readonly value: number;
}

/** G01 cross_math: solve for the missing operand. */
export interface MissingOperandPrompt {
  readonly kind: 'missing_operand';
  /** Rendered template, e.g. `12 + ? × 7 = 54`. */
  readonly template: string;
  /** The operator applied to the unknown, for review text. */
  readonly unknownOperator: '+' | '-' | '×' | '÷';
  readonly solution: number;
}

/** G02 sequence_recall / reverse_memory: a flash digit sequence. */
export interface DigitSequencePrompt {
  readonly kind: 'digit_sequence';
  readonly digits: readonly string[];
  /** How long each digit stays on screen. */
  readonly displayMsPerDigit: number;
  /** `reverse` means the canonical answer is the sequence backwards. */
  readonly order: 'forward' | 'reverse';
}

/** G03 number_pattern: complete the series. */
export interface NumberSeriesPrompt {
  readonly kind: 'number_series';
  readonly terms: readonly number[];
  /** Human-readable rule, surfaced in Post-Duel Review. */
  readonly rule: string;
}

/** G03 syllogism / logical_deduction: a constraint puzzle answered by choice. */
export interface ChoicePuzzlePrompt {
  readonly kind: 'choice_puzzle';
  readonly clues: readonly string[];
  readonly question: string;
  /** All entities referenced by the puzzle. */
  readonly entities: readonly string[];
}

/** G04 grid_fill / missing_cell_sum: row+column target grid, one hidden cell. */
export interface SumGridPrompt {
  readonly kind: 'sum_grid';
  readonly size: number;
  /** Row-major. `null` marks the single hidden cell. */
  readonly cells: readonly (readonly (number | null)[])[];
  readonly rowTargets: readonly number[];
  readonly colTargets: readonly number[];
  readonly hiddenRow: number;
  readonly hiddenCol: number;
}

/** Discriminated union of every prompt shape Wave A can emit. */
export type ItemPrompt =
  | ArithmeticExpressionPrompt
  | MissingOperandPrompt
  | DigitSequencePrompt
  | NumberSeriesPrompt
  | ChoicePuzzlePrompt
  | SumGridPrompt;

export type ItemPromptKind = ItemPrompt['kind'];

/* ------------------------------------------------------------------ */
/* Generated item                                                      */
/* ------------------------------------------------------------------ */

export interface GeneratedItem<TPrompt extends ItemPrompt = ItemPrompt> {
  /** Unique per generation call; not stable across seeds. */
  readonly id: string;
  /**
   * Content hash used for intra-session de-duplication. Two items with the
   * same fingerprint are the same question, even if their ids differ.
   */
  readonly fingerprint: string;
  readonly gameId: GameId;
  readonly categoryId: CategoryId;
  readonly subType: SubType;
  /** 1–10. */
  readonly level: DifficultyLevel;
  readonly inputKind: InputKind;
  readonly prompt: TPrompt;
  /** Whether the keypad should offer a minus key for this item. */
  readonly allowNegative: boolean;
  /** Target mean latency used by the adaptive engine. */
  readonly targetLatencyMs: number;
  /** Hard per-item deadline, including any display time. */
  readonly timeLimitMs: number;
  /** Canonical answer string. Always matches `^-?\d{1,7}$` for numeric/sequence. */
  readonly answer: string;
  /** Present when `inputKind === 'choice'`; the answer is one of these. */
  readonly choices?: readonly string[];
  /** Worked solution, surfaced by the unlimited Post-Duel Review. */
  readonly solutionSteps: readonly string[];
}

/** Narrowing helper so Phase 3 can switch on prompt kind safely. */
export function isPromptKind<K extends ItemPromptKind>(
  prompt: ItemPrompt,
  kind: K,
): prompt is Extract<ItemPrompt, { kind: K }> {
  return prompt.kind === kind;
}