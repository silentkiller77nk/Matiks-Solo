/**
 * SequenceBoard — G02 `sequence_memory`, TWO-PHASE round.
 *
 * Phase A (`memorizing`): digits appear one at a time using the item's own
 *   `displayMsPerDigit`, with an explicit "Memorize" or "Enter in REVERSE"
 *   instruction. The keypad is disabled for the whole reveal.
 *
 * Phase B (`recall`): digits are hidden, the keypad is enabled, and the answer
 *   countdown continues from the SAME deadline the reducer set at round open.
 *   Because `timeLimitMs` already budgets display time, recall never loses
 *   answer time to the reveal — see `duelTiming.ts`.
 *
 * The buffer is an exact digit string: leading zeros are preserved because the
 * value is never coerced to a number.
 */

import type {
  DigitSequencePrompt,
  GeneratedItem,
} from '../../../domain/generators';

export interface SequenceBoardProps {
  readonly item: GeneratedItem;
  readonly prompt: DigitSequencePrompt;
  readonly revealedDigitIndex: number;
  readonly memorizing: boolean;
  readonly typed: string;
}

export function SequenceBoard({
  prompt,
  revealedDigitIndex,
  memorizing,
  typed,
}: SequenceBoardProps) {
  const reverse = prompt.order === 'reverse';

  return (
    <div className="flex flex-col items-center gap-4">
      {/* Instruction — always states the required order up front. */}
      <div
        className={`rounded-key px-3 py-1 text-xs font-bold uppercase tracking-wider ${
          reverse ? 'bg-category-memory/20 text-category-memory' : 'bg-elevated text-text-secondary'
        }`}
      >
        {reverse ? 'Enter in REVERSE' : 'Memorize — same order'}
      </div>

      {memorizing ? (
        /* --- Phase A: reveal -------------------------------------- */
        <div
          className="flex h-24 items-center justify-center gap-2"
          aria-live="assertive"
          aria-label={`Memorizing digit ${revealedDigitIndex + 1} of ${prompt.digits.length}`}
        >
          {revealedDigitIndex >= 0 && revealedDigitIndex < prompt.digits.length ? (
            <span className="font-mono text-7xl font-bold tabular-nums text-brand-lime">
              {prompt.digits[revealedDigitIndex]}
            </span>
          ) : (
            <span className="font-mono text-2xl text-text-tertiary">Get ready…</span>
          )}
        </div>
      ) : (
        /* --- Phase B: recall -------------------------------------- */
        <>
          <div className="flex h-24 items-center justify-center">
            <span className="font-mono text-2xl tracking-[0.3em] text-text-tertiary">
              {'•'.repeat(prompt.digits.length)}
            </span>
          </div>

          <div
            className="min-h-14 font-mono text-4xl font-bold tabular-nums tracking-[0.25em] text-text-primary"
            aria-label={`Entered so far: ${typed || 'nothing'}`}
          >
            {typed.length > 0 ? typed : <span className="text-text-tertiary">—</span>}
          </div>

          <p className="text-xs text-text-secondary">
            {reverse
              ? 'Type the digits backwards.'
              : 'Type the digits in the order shown.'}
          </p>
        </>
      )}
    </div>
  );
}