/**
 * SequenceBoard — G02 `sequence_memory`, two-phase round.
 *
 * Uses a fixed-height display box (`h-24`) to prevent layout shift between the
 * reveal and recall phases, plus an icon + text badge for SAME ORDER / REVERSE.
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
    <div className="flex flex-col items-center gap-4 py-2">
      {/* Instruction badge — icon + text, high contrast in Dark & Light. */}
      <div
        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold uppercase tracking-wider ${
          reverse
            ? 'border-status-warn/40 bg-status-warn/10 text-status-warn'
            : 'border-accent/40 bg-accent-tint text-accent'
        }`}
      >
        <span aria-hidden="true">{reverse ? '⇄' : '→'}</span>
        <span>{reverse ? 'REVERSE — enter backwards' : 'Memorize — same order'}</span>
      </div>

      {/* Fixed-height display box prevents CLS between flash and recall. */}
      {memorizing ? (
        <div
          className="flex h-24 w-full items-center justify-center rounded-card border border-subtle bg-surface-2"
          aria-live="assertive"
          aria-label={`Memorizing digit ${revealedDigitIndex + 1} of ${prompt.digits.length}`}
        >
          {revealedDigitIndex >= 0 && revealedDigitIndex < prompt.digits.length ? (
            <span className="font-mono text-7xl font-bold tabular-nums text-accent">
              {prompt.digits[revealedDigitIndex]}
            </span>
          ) : (
            <span className="font-mono text-xl font-semibold text-text-muted">Get ready…</span>
          )}
        </div>
      ) : (
        <div className="flex h-24 w-full flex-col items-center justify-center gap-1 rounded-card border border-subtle bg-surface-2">
          <span className="font-mono text-lg tracking-[0.3em] text-text-muted">
            {'•'.repeat(prompt.digits.length)}
          </span>
          <span
            className="min-h-10 font-mono text-3xl font-bold tabular-nums tracking-[0.25em] text-text-primary"
            aria-label={`Entered so far: ${typed || 'nothing'}`}
          >
            {typed.length > 0 ? typed : <span className="text-text-muted">—</span>}
          </span>
        </div>
      )}

      <p className="min-h-4 text-xs text-text-secondary">
        {memorizing
          ? 'Watch each digit carefully.'
          : reverse
            ? 'Type the digits backwards.'
            : 'Type the digits in the order shown.'}
      </p>
    </div>
  );
}
