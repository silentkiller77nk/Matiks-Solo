/**
 * ItemBoard — renders a generated item for its game.
 *
 * Every branch switches on `item.prompt.kind`, the discriminated union the
 * generators actually emit, so a prompt shape can never be mis-rendered:
 *
 *   arithmetic_expression  → G01 chain_sum / mul_grid / division_round
 *   missing_operand        → G01 cross_math
 *   digit_sequence         → G02 forward_span / reverse_span (two-phase)
 *   number_series          → G03 number_pattern
 *   choice_puzzle          → G03 syllogism / pattern_completion
 *   sum_grid               → G04 grid_fill / missing_cell_sum
 */

import { isPromptKind } from '../../domain/generators';
import type { GeneratedItem } from '../../domain/generators';

import { GridBoard } from './boards/GridBoard';
import { LogicBoard } from './boards/LogicBoard';
import { MathBoard } from './boards/MathBoard';
import { SequenceBoard } from './boards/SequenceBoard';

export interface ItemBoardProps {
  readonly item: GeneratedItem;
  /** Index of the digit currently revealed (G02), or -1. */
  readonly revealedDigitIndex: number;
  readonly memorizing: boolean;
  /** The G02 buffer, rendered verbatim so leading zeros survive. */
  readonly typed: string;
  readonly onChoose: (value: string) => void;
  readonly chooseDisabled: boolean;
}

export function ItemBoard(props: ItemBoardProps): JSX.Element {
  const { item } = props;

  // G01 — arithmetic
  if (isPromptKind(item.prompt, 'arithmetic_expression')) {
    return <MathBoard item={item} prompt={item.prompt} />;
  }
  if (isPromptKind(item.prompt, 'missing_operand')) {
    return <MathBoard item={item} prompt={item.prompt} />;
  }

  // G02 — digit sequence (two-phase)
  if (isPromptKind(item.prompt, 'digit_sequence')) {
    return (
      <SequenceBoard
        item={item}
        prompt={item.prompt}
        revealedDigitIndex={props.revealedDigitIndex}
        memorizing={props.memorizing}
        typed={props.typed}
      />
    );
  }

  // G03 — series and deduction
  if (isPromptKind(item.prompt, 'number_series') || isPromptKind(item.prompt, 'choice_puzzle')) {
    return <LogicBoard item={item} prompt={item.prompt} onChoose={props.onChoose} chooseDisabled={props.chooseDisabled} />;
  }

  // G04 — sum grid
  if (isPromptKind(item.prompt, 'sum_grid')) {
    return <GridBoard item={item} prompt={item.prompt} />;
  }

  // Exhaustive fallback: an unknown prompt kind must never blank the screen.
  return (
    <div className="surface-card p-4 text-center text-sm text-text-secondary">
      This round could not be rendered.
    </div>
  );
}