import { chooseExactIndices, clampInt, clampUnit, exactCountForRate, meanOf, medianOf } from '../waveB/common';
import type { Rng } from '../prng';
import type { WaveCSubType } from './types';

export interface Cell {
  readonly x: number;
  readonly y: number;
}

export type SpatialRotationAngle = 90 | 180 | 270;
export type SpatialRotationAnswer = 'same' | 'mirrored' | number;

export interface SpatialRotationTrial {
  readonly id: number;
  readonly level: number;
  readonly subType: 'mental_rotation' | 'shape_unfold';
  readonly gridSize: 4 | 5;
  readonly cells: readonly Cell[];
  readonly targetCells: readonly Cell[];
  readonly angle: SpatialRotationAngle;
  readonly correctAnswer: SpatialRotationAnswer;
  readonly choices: readonly (readonly Cell[])[];
  readonly correctIndex: number;
}

export interface SpatialRotationResponse {
  readonly trialId: number;
  readonly answer: SpatialRotationAnswer;
  readonly latencyMs: number;
}

export interface SpatialRotationReviewRow {
  readonly trialId: number;
  readonly angle: SpatialRotationAngle;
  readonly answer: SpatialRotationAnswer | null;
  readonly correctAnswer: SpatialRotationAnswer;
  readonly correct: boolean;
  readonly latencyMs: number;
}

export interface SpatialRotationEvaluation {
  readonly accuracy: number;
  readonly avgLatencyMs: number;
  readonly medianLatencyMs: number;
  readonly perAngleAccuracy: Readonly<Record<SpatialRotationAngle, number>>;
  readonly reviewRows: readonly SpatialRotationReviewRow[];
}

const ADJACENT_STEPS: readonly Cell[] = [
  { x: 1, y: 0 },
  { x: -1, y: 0 },
  { x: 0, y: 1 },
  { x: 0, y: -1 },
];
const ANGLES: readonly SpatialRotationAngle[] = [90, 180, 270];

/** Normalize cell coordinates to the origin and sort them in row-major order. */
export function normalizeCells(cells: readonly Cell[]): Cell[] {
  if (cells.length === 0) return [];
  const minX = Math.min(...cells.map((cell) => cell.x));
  const minY = Math.min(...cells.map((cell) => cell.y));
  return cells
    .map(({ x, y }) => ({ x: x - minX, y: y - minY }))
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

/** Rotate cells clockwise by 90 degrees and normalize the result. */
export function rotateCells90(cells: readonly Cell[]): Cell[] {
  return normalizeCells(cells.map(({ x, y }) => ({ x: -y, y: x })));
}

/** Rotate cells clockwise by a multiple of 90 degrees and normalize them. */
export function rotateCells(cells: readonly Cell[], deg: number): Cell[] {
  if (!Number.isFinite(deg) || deg % 90 !== 0) {
    throw new RangeError('Rotation angle must be a finite multiple of 90 degrees');
  }
  let result = normalizeCells(cells);
  const turns = ((deg / 90) % 4 + 4) % 4;
  for (let turn = 0; turn < turns; turn += 1) result = rotateCells90(result);
  return result;
}

/** Reflect across a vertical axis and normalize the result. */
export function mirrorCellsHorizontal(cells: readonly Cell[]): Cell[] {
  return normalizeCells(cells.map(({ x, y }) => ({ x: -x, y })));
}

/** Compare normalized cell sets regardless of input ordering or translation. */
export function cellsEqual(left: readonly Cell[], right: readonly Cell[]): boolean {
  const a = normalizeCells(left);
  const b = normalizeCells(right);
  return a.length === b.length && a.every((cell, index) => {
    const other = b[index];
    return other !== undefined && cell.x === other.x && cell.y === other.y;
  });
}

/** True only when the horizontal mirror is not equivalent under any quarter-turn. */
export function isStrictlyChiral(cells: readonly Cell[]): boolean {
  if (cells.length === 0) return false;
  const mirror = mirrorCellsHorizontal(cells);
  let rotation = normalizeCells(cells);
  for (let turn = 0; turn < 4; turn += 1) {
    if (cellsEqual(mirror, rotation)) return false;
    rotation = rotateCells90(rotation);
  }
  return true;
}

function cellKey(cell: Cell): string {
  return `${cell.x},${cell.y}`;
}

function growShape(rng: Rng, gridSize: number, cellCount: number): Cell[] | null {
  const cells: Cell[] = [{ x: 0, y: 0 }];
  const occupied = new Set<string>([cellKey(cells[0]!)]);

  while (cells.length < cellCount) {
    const frontier = new Map<string, Cell>();
    for (const cell of cells) {
      for (const step of ADJACENT_STEPS) {
        const next = { x: cell.x + step.x, y: cell.y + step.y };
        const key = cellKey(next);
        if (next.x >= 0 && next.y >= 0 && next.x < gridSize && next.y < gridSize && !occupied.has(key)) {
          frontier.set(key, next);
        }
      }
    }
    if (frontier.size === 0) return null;
    const additions = [...frontier.values()];
    const next = rng.pick(additions);
    cells.push(next);
    occupied.add(cellKey(next));
  }

  const normalized = normalizeCells(cells);
  const maxX = Math.max(...normalized.map((cell) => cell.x));
  const maxY = Math.max(...normalized.map((cell) => cell.y));
  return maxX < gridSize && maxY < gridSize ? normalized : null;
}

function generateChiralShape(rng: Rng, gridSize: number, cellCount: number): Cell[] {
  for (let attempt = 0; attempt < 4096; attempt += 1) {
    const cells = growShape(rng, gridSize, cellCount);
    if (cells && isStrictlyChiral(cells)) return cells;
  }
  throw new Error(`Unable to generate a chiral ${cellCount}-cell shape on a ${gridSize}x${gridSize} grid`);
}

function distinctDistractor(rng: Rng, gridSize: number, cellCount: number, target: readonly Cell[]): Cell[] {
  for (let attempt = 0; attempt < 4096; attempt += 1) {
    const candidate = generateChiralShape(rng, gridSize, cellCount);
    if (!cellsEqual(candidate, target)) return candidate;
  }
  throw new Error('Unable to generate a non-matching shape distractor');
}

/** Generate deterministic G08 trials; mental rotation comparisons are exactly balanced. */
export function generateSpatialRotationTrials(
  rng: Rng,
  level: number,
  count: number,
  subType: Extract<WaveCSubType, 'mental_rotation' | 'shape_unfold'>,
): SpatialRotationTrial[] {
  const boundedLevel = clampInt(level, 1, 10);
  const boundedCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const gridSize = boundedLevel <= 5 ? 4 : 5;
  const cellCount = 5 + Math.ceil(boundedLevel / 2);
  const sameCount = exactCountForRate(boundedCount, 0.5);
  const sameIndices = new Set(chooseExactIndices(rng, boundedCount, sameCount));
  const trials: SpatialRotationTrial[] = [];

  for (let id = 0; id < boundedCount; id += 1) {
    const cells = generateChiralShape(rng, gridSize, cellCount);
    const angle = rng.pick(ANGLES);
    const choices: Cell[][] = [];
    let targetCells: Cell[];
    let correctAnswer: SpatialRotationAnswer;
    let correctIndex = -1;

    if (subType === 'mental_rotation') {
      const isSame = sameIndices.has(id);
      targetCells = rotateCells(isSame ? cells : mirrorCellsHorizontal(cells), angle);
      correctAnswer = isSame ? 'same' : 'mirrored';
    } else {
      targetCells = rotateCells(cells, angle);
      choices.push(targetCells);
      while (choices.length < 4) {
        const distractor = distinctDistractor(rng, gridSize, cellCount, targetCells);
        if (!choices.some((choice) => cellsEqual(choice, distractor))) choices.push(distractor);
      }
      const shuffled = rng.shuffle(choices);
      choices.splice(0, choices.length, ...shuffled);
      correctIndex = choices.findIndex((choice) => cellsEqual(choice, targetCells));
      correctAnswer = correctIndex;
    }

    trials.push({
      id,
      level: boundedLevel,
      subType,
      gridSize,
      cells,
      targetCells,
      angle,
      correctAnswer,
      choices,
      correctIndex,
    });
  }

  return trials;
}

/** Evaluate responses and return accuracy, non-negative latency metrics and review rows. */
export function evaluateSpatialRotation(
  trials: readonly SpatialRotationTrial[],
  responses: readonly SpatialRotationResponse[],
): SpatialRotationEvaluation {
  const responseById = new Map(responses.map((response) => [response.trialId, response]));
  const reviewRows = trials.map((trial): SpatialRotationReviewRow => {
    const response = responseById.get(trial.id);
    const latencyMs = response && Number.isFinite(response.latencyMs) ? Math.max(0, response.latencyMs) : 0;
    return {
      trialId: trial.id,
      angle: trial.angle,
      answer: response?.answer ?? null,
      correctAnswer: trial.correctAnswer,
      correct: response !== undefined && response.answer === trial.correctAnswer,
      latencyMs,
    };
  });
  const accuracy = clampUnit(meanOf(reviewRows.map((row) => row.correct ? 1 : 0)));
  const latencies = reviewRows.map((row) => row.latencyMs);
  const perAngleAccuracy = {
    90: angleAccuracy(reviewRows, 90),
    180: angleAccuracy(reviewRows, 180),
    270: angleAccuracy(reviewRows, 270),
  };

  return {
    accuracy,
    avgLatencyMs: meanOf(latencies),
    medianLatencyMs: medianOf(latencies),
    perAngleAccuracy,
    reviewRows,
  };
}

function angleAccuracy(rows: readonly SpatialRotationReviewRow[], angle: SpatialRotationAngle): number {
  const matching = rows.filter((row) => row.angle === angle);
  if (matching.length === 0) return 0;
  return clampUnit(meanOf(matching.map((row) => row.correct ? 1 : 0)));
}
