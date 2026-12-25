/**
 * LogicBoard — G03 `logic_challenge`.
 *
 *   number_series → sequence tiles with a `?` slot, answered on the keypad.
 *   choice_puzzle → readable clue panel + four >= 48px dual-theme choice buttons.
 */

import type {
  ChoicePuzzlePrompt,
  GeneratedItem,
  NumberSeriesPrompt,
} from '../../../domain/generators';

type LogicPrompt = NumberSeriesPrompt | ChoicePuzzlePrompt;

export interface LogicBoardProps {
  readonly item: GeneratedItem;
  readonly prompt: LogicPrompt;
  readonly onChoose: (value: string) => void;
  readonly chooseDisabled: boolean;
}

export function LogicBoard(props: LogicBoardProps): JSX.Element {
  const { prompt, item } = props;

  if (prompt.kind === 'number_series') {
    return <SeriesBoard prompt={prompt} />;
  }

  // The generator ships exactly four distinct choices including the answer.
  const choices: readonly string[] = item.choices ?? prompt.entities.slice(0, 4);

  return (
    <ChoiceBoard
      prompt={prompt}
      choices={choices}
      onChoose={props.onChoose}
      chooseDisabled={props.chooseDisabled}
    />
  );
}

/* ------------------------------------------------------------------ */
/* number_pattern                                                      */
/* ------------------------------------------------------------------ */

function SeriesBoard({ prompt }: { readonly prompt: NumberSeriesPrompt }) {
  return (
    <div className="flex flex-col items-center gap-4 py-3">
      <span className="rounded-full border border-subtle bg-surface-2 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
        Complete the series
      </span>

      <div className="flex flex-wrap items-center justify-center gap-2">
        {prompt.terms.map((term, index) => (
          <span
            key={`${term}-${index}`}
            className="flex min-h-12 min-w-[52px] items-center justify-center rounded-key border border-subtle bg-surface-2 px-3 py-2.5 font-mono text-2xl font-bold tabular-nums text-text-primary"
          >
            {term}
          </span>
        ))}

        {/* Unknown slot — prominent accent outline & tinted fill. */}
        <span
          className="flex min-h-12 min-w-[52px] items-center justify-center rounded-key border-2 border-dashed border-accent bg-accent-tint px-3 py-2.5 font-mono text-2xl font-bold text-accent"
          aria-label="Missing term"
        >
          ?
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* syllogism / pattern_completion                                      */
/* ------------------------------------------------------------------ */

function ChoiceBoard({
  prompt,
  choices,
  onChoose,
  chooseDisabled,
}: Omit<LogicBoardProps, 'item' | 'prompt'> & {
  readonly prompt: ChoicePuzzlePrompt;
  readonly choices: readonly string[];
}) {
  return (
    <div className="flex w-full flex-col gap-4">
      {/* Clue block */}
      <div className="rounded-card border border-subtle bg-surface-2 p-3.5">
        <p className="mb-2.5 text-sm font-semibold text-text-primary">{prompt.question}</p>
        <ol className="space-y-1.5">
          {prompt.clues.map((clue, index) => (
            <li key={`${clue}-${index}`} className="flex gap-2 text-sm text-text-secondary">
              <span className="font-mono font-semibold tabular-nums text-text-muted">
                {index + 1}.
              </span>
              <span>{clue}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* Four tactile choice buttons */}
      <div className="grid grid-cols-2 gap-2.5" role="group" aria-label="Answer choices">
        {choices.map((choice) => (
          <button
            key={choice}
            type="button"
            onClick={() => onChoose(choice)}
            disabled={chooseDisabled}
            aria-label={`Choose ${choice}`}
            className="min-h-14 rounded-key border border-subtle bg-surface-2 px-3 text-base font-semibold text-text-primary transition-colors duration-fast hover:border-accent hover:bg-accent-tint focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
          >
            {choice}
          </button>
        ))}
      </div>
    </div>
  );
}
