/**
 * GridBoard — G04 `grid_puzzle`.
 *
 * Crisp bordered square tiles (`bg-surface-2 border border-subtle rounded-lg
 * aspect-square tabular-nums`), prominent `?` target cell, and legible row/col
 * sum pill headers.
 */

import type { GeneratedItem, SumGridPrompt } from '../../../domain/generators';

export function GridBoard({
  item,
  prompt,
}: {
  readonly item: GeneratedItem;
  readonly prompt: SumGridPrompt;
}) {
  void item;

  const { size, cells, rowTargets, colTargets, hiddenRow, hiddenCol } = prompt;
  const gridTemplate = `2.75rem repeat(${size}, minmax(0, 1fr))`;

  return (
    <div className="flex flex-col items-center gap-3 py-2">
      <span className="rounded-full border border-subtle bg-surface-2 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
        Find the missing value
      </span>

      <div
        className="grid w-full max-w-[300px] items-center gap-1.5"
        style={{ gridTemplateColumns: gridTemplate }}
        role="table"
        aria-label={`${size} by ${size} sum grid`}
      >
        {/* Top-left empty corner + column target sum pills */}
        <span aria-hidden="true" className="text-center font-mono text-[10px] font-semibold text-text-muted">
          Σ
        </span>
        {colTargets.map((target, index) => (
          <span
            key={`col-${index}`}
            className="flex min-h-8 items-center justify-center rounded-md border border-subtle bg-surface-2 font-mono text-xs font-bold tabular-nums text-text-primary"
            aria-label={`Column ${index + 1} total ${target}`}
          >
            {target}
          </span>
        ))}

        {/* Body rows: row target pill + square cell tiles */}
        {cells.map((row, rowIndex) => (
          <RowCells
            key={`row-${rowIndex}`}
            row={row}
            rowIndex={rowIndex}
            rowTarget={rowTargets[rowIndex] ?? 0}
            hiddenRow={hiddenRow}
            hiddenCol={hiddenCol}
            size={size}
          />
        ))}
      </div>

      <p className="text-xs text-text-muted">
        Each row and column sums to its edge total.
      </p>
    </div>
  );
}

function RowCells({
  row,
  rowIndex,
  rowTarget,
  hiddenRow,
  hiddenCol,
  size,
}: {
  readonly row: readonly (number | null)[];
  readonly rowIndex: number;
  readonly rowTarget: number;
  readonly hiddenRow: number;
  readonly hiddenCol: number;
  readonly size: number;
}) {
  return (
    <>
      <span
        className="flex min-h-12 items-center justify-center rounded-md border border-subtle bg-surface-2 font-mono text-xs font-bold tabular-nums text-text-primary"
        aria-label={`Row ${rowIndex + 1} total ${rowTarget}`}
      >
        {rowTarget}
      </span>

      {Array.from({ length: size }, (_, colIndex) => {
        const isHidden = rowIndex === hiddenRow && colIndex === hiddenCol;
        const value = row[colIndex];

        return (
          <span
            key={`cell-${rowIndex}-${colIndex}`}
            className={
              isHidden
                ? 'flex aspect-square min-h-12 items-center justify-center rounded-lg border-2 border-dashed border-accent bg-accent-tint font-mono text-2xl font-bold tabular-nums text-accent'
                : 'flex aspect-square min-h-12 items-center justify-center rounded-lg border border-subtle bg-surface-2 font-mono text-lg font-semibold tabular-nums text-text-primary'
            }
            aria-label={
              isHidden
                ? `Hidden cell at row ${rowIndex + 1}, column ${colIndex + 1}`
                : `Row ${rowIndex + 1}, column ${colIndex + 1}: ${value ?? 0}`
            }
          >
            {isHidden ? '?' : (value ?? 0)}
          </span>
        );
      })}
    </>
  );
}
