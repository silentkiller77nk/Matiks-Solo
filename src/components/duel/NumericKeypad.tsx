/**
 * NumericKeypad — custom 3×4 keypad memoized for smooth countdown frames.
 *
 * HARD REQUIREMENTS:
 *   - No focusable `<input>` is ever rendered (OS keyboard stays closed).
 *   - Keys are >= 48×56px with 8px gutters.
 *   - Minus key renders ONLY when `allowNegative` is true.
 *   - Explicit Submit — answers never auto-commit on the last keystroke.
 */

import { memo } from 'react';

import { MAX_ANSWER_DIGITS } from '../../domain/validator';

export interface NumericKeypadProps {
  readonly value: string;
  readonly onKey: (key: string) => void;
  readonly onSubmit: () => void;
  readonly onClear: () => void;
  readonly allowNegative: boolean;
  readonly disabled: boolean;
  readonly canSubmit: boolean;
  /** Placeholder shown under the buffer while empty. */
  readonly hint?: string;
}

/** Digits laid out row-major, matching a phone dial pad. */
const DIGIT_ROWS: readonly (readonly string[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
];

export const NumericKeypad = memo(function NumericKeypad({
  value,
  onKey,
  onSubmit,
  onClear,
  allowNegative,
  disabled,
  canSubmit,
  hint,
}: NumericKeypadProps) {
  const atLimit = value.replace('-', '').length >= MAX_ANSWER_DIGITS;

  return (
    <div
      className="rounded-card border border-subtle bg-surface p-2"
      role="group"
      aria-label="Numeric keypad"
    >
      {/* Buffer display — plain div, never an input. */}
      <div
        className="mb-2 flex min-h-14 items-center justify-center rounded-key border border-subtle bg-base px-3"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="font-mono text-3xl font-bold tabular-nums tracking-widest text-text-primary">
          {value.length > 0 ? value : <span className="text-text-muted">—</span>}
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {DIGIT_ROWS.map((row, rowIndex) =>
          row.map((digit) => (
            <KeypadKey
              key={digit}
              label={digit}
              ariaLabel={`Digit ${digit}`}
              onPress={() => onKey(digit)}
              disabled={disabled || atLimit}
              row={rowIndex}
            />
          )),
        )}

        {/* Minus is conditional: exists only when negatives are allowed. */}
        {allowNegative ? (
          <KeypadKey
            label="−"
            ariaLabel="Minus sign"
            onPress={() => onKey('-')}
            disabled={disabled || value.length > 0}
            row={3}
          />
        ) : (
          <div aria-hidden="true" className="min-h-[56px]" />
        )}

        <KeypadKey
          label="0"
          ariaLabel="Digit 0"
          onPress={() => onKey('0')}
          disabled={disabled || atLimit}
          row={3}
        />

        <KeypadKey
          label="⌫"
          ariaLabel="Backspace"
          onPress={() => onKey('backspace')}
          disabled={disabled || value.length === 0}
          row={3}
        />
      </div>

      <div className="mt-2 grid grid-cols-3 gap-2">
        <button
          type="button"
          onClick={onClear}
          disabled={disabled || value.length === 0}
          aria-label="Clear answer"
          className="min-h-12 rounded-key border border-subtle bg-surface-2 text-sm font-semibold text-text-secondary transition-colors duration-fast hover:border-strong hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
        >
          Clear
        </button>

        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled || !canSubmit}
          aria-label="Submit answer"
          className="col-span-2 min-h-12 rounded-key bg-accent text-sm font-bold text-on-accent transition-colors duration-fast hover:bg-accent-bright focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
        >
          Submit
        </button>
      </div>

      {hint ? <p className="mt-2 text-center text-xs text-text-muted">{hint}</p> : null}
    </div>
  );
});

/* ------------------------------------------------------------------ */
/* Key                                                                 */
/* ------------------------------------------------------------------ */

function KeypadKey({
  label,
  ariaLabel,
  onPress,
  disabled,
  row,
}: {
  readonly label: string;
  readonly ariaLabel: string;
  readonly onPress: () => void;
  readonly disabled: boolean;
  readonly row: number;
}) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      aria-label={ariaLabel}
      data-row={row}
      className="min-h-[56px] min-w-[48px] rounded-key border border-subtle bg-surface-2 font-mono text-xl font-semibold tabular-nums text-text-primary transition-colors duration-fast hover:border-strong active:bg-accent active:text-on-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-30"
    >
      {label}
    </button>
  );
}
