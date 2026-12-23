/**
 * GridBoard — G04 `grid_puzzle`.
 *
 * A crisp CSS grid (3×3 or 4×4) with row and column target sums, the single
 * unknown cell highlighted, and large legible tabular digits.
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

  // Column header row: empty corner + each column's target.
  const gridTemplate = `2.5rem repeat(${size}, minmax(0, 1fr)) 2.75rem`;

  return (
    <div className="flex flex-col items-center gap-3">
      <span className="text-xs uppercase tracking-wider text-text-tertiary">
        Find the missing value
      </span>

      <div
        className="grid gap-1"
        style={{ gridTemplateColumns: gridTemplate }}
        role="table"
        aria-label={`${size} by ${size} sum grid`}
      >
        {/* Header row */}
        <span aria-hidden="true" />
        {colTargets.map((target, index) => (
          <span
            key={`col-${index}`}
            className="flex min-h-8 items-center justify-center font-mono text-sm font-bold tabular-nums text-category-puzzle"
            aria-label={`Column ${index + 1} total ${target}`}
          >
            {target}
          </span>
        ))}
        <span aria-hidden="true" />

        {/* Body rows: row target, cells, column target */}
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

      <p className="text-xs text-text-secondary">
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
        className="flex min-h-12 items-center justify-center font-mono text-sm font-bold tabular-nums text-category-puzzle"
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
                ? 'flex min-h-12 items-center justify-center rounded-key border-2 border-dashed border-category-puzzle bg-category-puzzle/10 font-mono text-xl font-bold tabular-nums text-category-puzzle'
                : 'flex min-h-12 items-center justify-center rounded-key border border-subtle bg-elevated font-mono text-lg font-semibold tabular-nums text-text-primary'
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

      <span aria-hidden="true" />
    </>
  );
}