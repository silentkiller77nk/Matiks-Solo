/**
 * MathBoard — G01 `mental_math_arena`.
 *
 * Renders the two arithmetic prompt shapes with large tabular numerals so
 * operands never shift width as the player reads them.
 */

import type {
  ArithmeticExpressionPrompt,
  GeneratedItem,
  MissingOperandPrompt,
} from '../../../domain/generators';

type MathPrompt = ArithmeticExpressionPrompt | MissingOperandPrompt;

export function MathBoard({
  item,
  prompt,
}: {
  readonly item: GeneratedItem;
  readonly prompt: MathPrompt;
}) {
  void item;

  if (prompt.kind === 'missing_operand') {
    return (
      <div className="flex flex-col items-center gap-3">
        <span className="text-xs uppercase tracking-wider text-text-tertiary">Solve for ?</span>
        <div className="font-mono text-4xl font-bold tabular-nums leading-tight text-text-primary sm:text-5xl">
          {prompt.template}
        </div>
      </div>
    );
  }

  // arithmetic_expression — render operands individually so each stays tabular.
  return (
    <div className="flex flex-col items-center gap-3">
      <span className="text-xs uppercase tracking-wider text-text-tertiary">Calculate</span>
      <div
        className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 font-mono text-3xl font-bold tabular-nums leading-tight text-text-primary sm:text-4xl"
        aria-label={prompt.expression}
      >
        {prompt.operands.map((operand, index) => (
          <span key={`${operand.operator}${operand.value}-${index}`} className="flex items-center">
            {index > 0 ? (
              <span className="mr-2 text-text-secondary" aria-hidden="true">
                {operand.operator}
              </span>
            ) : null}
            <span>{operand.value}</span>
          </span>
        ))}
        <span className="ml-2 text-text-secondary">=</span>
        <span className="text-brand-lime">?</span>
      </div>
    </div>
  );
}