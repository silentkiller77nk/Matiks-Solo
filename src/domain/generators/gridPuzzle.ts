/**
 * Matiks Solo — G04 `grid_puzzle` generators.
 *
 * PURE TYPESCRIPT and fully deterministic.
 *
 * Two sub-types, both sum-constraint grids with exactly one unknown cell:
 *   - `grid_fill`        a full n×n grid with row and column targets;
 *   - `missing_cell_sum` a focused row × column "cross" puzzle.
 *
 * Grid size scales with level: 3×3 for L1–L5, 4×4 for L6–L10.
 *
 * Uniqueness is PROVEN, not assumed: the hidden value is brute-forced over the
 * whole admissible integer range and the item is only shipped when exactly one
 * value satisfies every constraint.
 */

import type { Rng } from '../prng';
import { getGame } from '../registry';
import { MAX_ANSWER_DIGITS } from '../validator';
import type { SubType } from '../types';
import { buildItem, clampLevel, formatAnswer, levelT } from './common';
import type { GeneratedItem, SumGridPrompt } from './types';

const GAME_ID = 'grid_puzzle' as const;

/** Largest magnitude the validator accepts. */
const MAX_VALUE = 10 ** MAX_ANSWER_DIGITS - 1;

export interface GenerateOptions {
  readonly level: number;
  readonly index?: number;
}

/** 3×3 through L5, 4×4 from L6. */
export function gridSizeForLevel(level: number): number {
  return clampLevel(level) <= 5 ? 3 : 4;
}

/** Cell magnitude ceiling, growing with level. */
function cellCeiling(level: number): number {
  return Math.round(6 + levelT(level) * 24);
}

function makeId(subType: SubType, level: number, index: number, rng: Rng): string {
  return `${GAME_ID}:${subType}:L${level}:${index}:${rng.int(0, 0xfffff).toString(36)}`;
}

/** Sum the known cells of a single row. */
function sumRow(row: readonly (number | null)[]): number {
  let total = 0;
  for (const cell of row) {
    if (typeof cell === 'number') total += cell;
  }
  return total;
}

function sumCol(cells: readonly (readonly (number | null)[])[], col: number): number {
  let total = 0;
  for (const row of cells) {
    const cell = row?.[col];
    if (typeof cell === 'number') total += cell;
  }
  return total;
}

/**
 * Brute-force the admissible values for the hidden cell.
 *
 * Returns every integer in [0, MAX_VALUE] that satisfies both the row target
 * and the column target. Exactly one means the puzzle is well-posed.
 */
function admissibleValues(
  cells: readonly (readonly (number | null)[])[],
  rowTargets: readonly number[],
  colTargets: readonly number[],
  hiddenRow: number,
  hiddenCol: number,
): number[] {
  const rowTarget = rowTargets[hiddenRow];
  const colTarget = colTargets[hiddenCol];
  if (rowTarget === undefined || colTarget === undefined) return [];

  const rowKnown = sumRow(cells[hiddenRow] ?? []);
  const colKnown = sumCol(cells, hiddenCol);

  const results: number[] = [];
  for (let value = 0; value <= MAX_VALUE; value += 1) {
    if (rowKnown + value !== rowTarget) continue;
    if (colKnown + value !== colTarget) continue;
    results.push(value);
    // Two hits is already enough to prove ambiguity; stop early.
    if (results.length > 1) break;
  }

  return results;
}

function renderGrid(cells: readonly (readonly (number | null)[])[]): string {
  return cells
    .map((row) => row.map((cell) => (cell === null ? '?' : String(cell))).join(' '))
    .join(' / ');
}

/** Build the prompt + item shared by both sub-types. */
function buildGridItem(input: {
  readonly rng: Rng;
  readonly subType: SubType;
  readonly level: number;
  readonly index: number;
  readonly cells: readonly (readonly (number | null)[])[];
  readonly rowTargets: readonly number[];
  readonly colTargets: readonly number[];
  readonly hiddenRow: number;
  readonly hiddenCol: number;
  readonly solution: number;
  readonly extraSteps: readonly string[];
  readonly fingerprintParts: readonly (string | number)[];
}): GeneratedItem<SumGridPrompt> {
  const {
    rng,
    subType,
    level,
    index,
    cells,
    rowTargets,
    colTargets,
    hiddenRow,
    hiddenCol,
    solution,
    extraSteps,
    fingerprintParts,
  } = input;

  const prompt: SumGridPrompt = {
    kind: 'sum_grid',
    size: cells.length,
    cells,
    rowTargets,
    colTargets,
    hiddenRow,
    hiddenCol,
  };

  return buildItem({
    id: makeId(subType, level, index, rng),
    gameId: GAME_ID,
    categoryId: 'puzzle',
    subType,
    level,
    inputKind: 'numeric',
    prompt,
    // Grid cells are non-negative, so the answer never is either.
    allowNegative: false,
    answer: formatAnswer(solution),
    solutionSteps: [
      `Grid:\n${renderGrid(cells)}`,
      `Row targets: ${rowTargets.join(', ')}. Column targets: ${colTargets.join(', ')}.`,
      ...extraSteps,
      `Hidden cell at row ${hiddenRow + 1}, column ${hiddenCol + 1} = ${solution}.`,
    ],
    fingerprintParts,
  });
}

/* ------------------------------------------------------------------ */
/* grid_fill                                                           */
/* ------------------------------------------------------------------ */

/**
 * Full n×n grid with row and column targets and exactly one hidden cell.
 *
 * The hidden value is brute-forced over the whole admissible range and the
 * item is only shipped when exactly one value satisfies both constraints.
 */
export function generateGridFill(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<SumGridPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;
  const size = gridSizeForLevel(level);
  const ceiling = cellCeiling(level);

  // Draw a complete solution grid, then hide one cell.
  const solutionGrid: number[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: number[] = [];
    for (let c = 0; c < size; c += 1) row.push(rng.int(0, ceiling));
    solutionGrid.push(row);
  }

  const rowTargets = solutionGrid.map((row) => row.reduce((a, b) => a + b, 0));
  const colTargets: number[] = [];
  for (let c = 0; c < size; c += 1) {
    let total = 0;
    for (const row of solutionGrid) total += row[c] ?? 0;
    colTargets.push(total);
  }

  const hiddenRow = rng.int(0, size - 1);
  const hiddenCol = rng.int(0, size - 1);
  const solution = solutionGrid[hiddenRow]?.[hiddenCol] ?? 0;

  const cells: (number | null)[][] = solutionGrid.map((row, r) =>
    row.map((value, c) => (r === hiddenRow && c === hiddenCol ? null : value)),
  );

  // Prove the puzzle is well-posed before shipping it.
  const admissible = admissibleValues(cells, rowTargets, colTargets, hiddenRow, hiddenCol);
  if (admissible.length !== 1 || admissible[0] !== solution) {
    throw new Error(
      `grid_fill at level ${level} is ambiguous: ${admissible.length} candidate values`,
    );
  }

  return buildGridItem({
    rng,
    subType: 'grid_fill',
    level,
    index,
    cells,
    rowTargets,
    colTargets,
    hiddenRow,
    hiddenCol,
    solution,
    extraSteps: [
      `Sum the visible cells in row ${hiddenRow + 1}: ${rowTargets[hiddenRow]}.`,
      `Subtract from the row target to isolate the hidden cell.`,
    ],
    fingerprintParts: ['grid_fill', level, size, cells.flat().join(','), rowTargets.join(',')],
  });
}

/* ------------------------------------------------------------------ */
/* missing_cell_sum                                                    */
/* ------------------------------------------------------------------ */

/**
 * Focused "cross" puzzle: one row and one column intersecting at the unknown
 * cell, with the row total and column total both given.
 *
 * Smaller and faster than `grid_fill`, and the two constraints must agree —
 * which is verified rather than assumed.
 */
export function generateMissingCellSum(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<SumGridPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  // Cross arm length scales with level: 3 arms at L1, 5 at L10.
  const armLength = 3 + Math.round(levelT(level) * 2);
  const ceiling = cellCeiling(level);

  // Build a 2-armed cross embedded in an (armLength × armLength) grid so the
  // row/column targets are meaningful and the shape stays readable.
  const size = armLength;
  const midRow = Math.floor(size / 2);
  const midCol = Math.floor(size / 2);

  const grid: (number | null)[][] = [];
  for (let r = 0; r < size; r += 1) {
    const row: (number | null)[] = [];
    for (let c = 0; c < size; c += 1) row.push(null);
    grid.push(row);
  }

  // Fill the cross arms, leaving the intersection empty.
  for (let c = 0; c < size; c += 1) {
    if (c === midCol) continue;
    grid[midRow]![c] = rng.int(0, ceiling);
  }
  for (let r = 0; r < size; r += 1) {
    if (r === midRow) continue;
    grid[r]![midCol] = rng.int(0, ceiling);
  }

  const solution = rng.int(1, ceiling);
  grid[midRow]![midCol] = null;

  const rowKnown = (grid[midRow] ?? []).reduce<number>(
    (acc, cell) => acc + (typeof cell === 'number' ? cell : 0),
    0,
  );
  const colKnown = grid.reduce<number>((acc, row) => {
    const cell = row?.[midCol];
    return acc + (typeof cell === 'number' ? cell : 0);
  }, 0);

  const rowTargets = grid.map((row) =>
    row.reduce<number>((acc, cell) => acc + (typeof cell === 'number' ? cell : 0), 0),
  );
  const colTargets: number[] = [];
  for (let c = 0; c < size; c += 1) {
    let total = 0;
    for (const row of grid) total += row?.[c] ?? 0;
    colTargets.push(total);
  }

  // Set the targets so the hidden cell is exactly `solution`.
  rowTargets[midRow] = rowKnown + solution;
  colTargets[midCol] = colKnown + solution;

  // Prove both constraints agree on a single value.
  const admissible = admissibleValues(grid, rowTargets, colTargets, midRow, midCol);
  if (admissible.length !== 1 || admissible[0] !== solution) {
    throw new Error(
      `missing_cell_sum at level ${level} is ambiguous: ${admissible.length} candidates`,
    );
  }

  return buildGridItem({
    rng,
    subType: 'missing_cell_sum',
    level,
    index,
    cells: grid,
    rowTargets,
    colTargets,
    hiddenRow: midRow,
    hiddenCol: midCol,
    solution,
    extraSteps: [
      `Visible cells in the crossing row sum to ${rowKnown}.`,
      `Visible cells in the crossing column sum to ${colKnown}.`,
      `Row target ${rowTargets[midRow]} − ${rowKnown} = ${solution}; column target confirms it.`,
    ],
    fingerprintParts: [
      'missing_cell_sum',
      level,
      size,
      grid.flat().join(','),
      rowTargets.join(','),
    ],
  });
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

export type GridSubType = 'grid_fill' | 'missing_cell_sum';

const GENERATORS: Record<
  GridSubType,
  (rng: Rng, options: GenerateOptions) => GeneratedItem
> = {
  grid_fill: generateGridFill,
  missing_cell_sum: generateMissingCellSum,
};

/** Generate one G04 item for the given sub-type. */
export function generateGridItem(
  rng: Rng,
  subType: GridSubType,
  options: GenerateOptions,
): GeneratedItem {
  const generator = GENERATORS[subType];
  if (!generator) throw new Error(`Unknown G04 sub-type: ${subType}`);
  return generator(rng, options);
}

/** Every sub-type G04 can emit, straight from the registry. */
export function gridSubTypes(): readonly SubType[] {
  return getGame(GAME_ID).subTypes;
}