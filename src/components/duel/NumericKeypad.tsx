/**
 * NumericKeypad — the custom 3×4 keypad used for every numeric/sequence round.
 *
 * HARD REQUIREMENTS
 * -----------------
 *   - No focusable `<input>` is ever rendered, so the Android/iOS system
 *     keyboard can never open over the duel.
 *   - Keys are >= 48×56px with >= 8px gutters (touch target guidance).
 *   - The minus key renders ONLY when `allowNegative` is true for the item.
 *   - Explicit Submit — answers are never committed on the last keystroke.
 *
 * Physical keyboards are handled by `useDuelController` (0–9, `-`, Backspace,
 * Enter), so this component only needs to own the on-screen buttons.
 */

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

export function NumericKeypad({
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
    <div className="surface-keypad rounded-card p-2" role="group" aria-label="Numeric keypad">
      {/* Buffer display — a plain div, never an input. */}
      <div
        className="mb-2 flex min-h-14 items-center justify-center rounded-key border border-subtle bg-base px-3"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="font-mono text-3xl font-bold tabular-nums tracking-widest text-text-primary">
          {value.length > 0 ? value : <span className="text-text-tertiary">—</span>}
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

        {/* Minus is conditional: it exists only when the item can go negative. */}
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
          className="min-h-12 rounded-key border border-subtle bg-elevated text-sm font-medium text-text-secondary transition-colors hover:bg-keypad disabled:opacity-40"
        >
          Clear
        </button>

        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled || !canSubmit}
          aria-label="Submit answer"
          className="col-span-2 min-h-12 rounded-key bg-brand-lime text-sm font-bold text-ink transition-colors hover:bg-brand-lime-bright disabled:opacity-40"
        >
          Submit
        </button>
      </div>

      {hint ? <p className="mt-2 text-center text-xs text-text-tertiary">{hint}</p> : null}
    </div>
  );
}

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
      className="min-h-[56px] min-w-[48px] rounded-key bg-keypad font-mono text-xl font-semibold tabular-nums text-text-primary transition-colors hover:bg-subtle active:bg-brand-lime active:text-ink disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
    >
      {label}
    </button>
  );
}