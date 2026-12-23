/**
 * Matiks Solo — G09 `visual_memory` engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * TWO MODES, BOTH FROM THE REGISTRY
 * ---------------------------------
 *   `shape_recall` -> technique `mental_visualization`, mode `unordered`
 *       Tap every cell that lit up. Order does not matter.
 *   `grid_recall`  -> technique `sequence_recall`, mode `ordered`
 *       Tap the lit cells in the exact order they were shown.
 *
 * REVEAL vs RECALL BUDGETS ARE SEPARATE ON PURPOSE
 * ------------------------------------------------
 * The reveal budget (`flashMs`, built from a lead-in plus one dwell per target
 * cell) and the recall budget (`recallTimeoutMs`) are computed independently and
 * laid end to end: `recallDeadlineMs = flashMs + recallTimeoutMs`.
 *
 * That ordering is the whole point. If the recall clock started when the board
 * appeared, a long reveal at L10 (14 cells) would eat the time the player needs
 * to *remember*, and the score would measure reading speed instead of memory.
 * The recall window only opens once the last cell has gone dark.
 *
 * GUESSING MUST FAIL
 * -----------------
 * `targetCount` is always strictly under 60% of the grid cells, so a player who
 * taps at random is wrong most of the time no matter the level.
 */

import { createRng, seedFromString } from '../prng';
import type { Rng, RngSeed } from '../prng';
import { clampLevel, levelT } from '../generators';
import { clampInt, clampUnit, safeDivide } from './common';
import type { CategoryId, DifficultyLevel, GameId, SubType, TechniqueId } from '../types';

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export const VISUAL_MEMORY_GAME_ID: GameId = 'visual_memory';
export const VISUAL_MEMORY_CATEGORY_ID: CategoryId = 'memory';

export const VISUAL_MEMORY_SUB_TYPES = ['shape_recall', 'grid_recall'] as const;
export type VisualMemorySubType = (typeof VISUAL_MEMORY_SUB_TYPES)[number];

/** `unordered` = which cells; `ordered` = which cells AND in what sequence. */
export type RecallMode = 'unordered' | 'ordered';

/**
 * Sub-type -> technique / mode, mirroring `SUB_TYPES` in `registry.ts`.
 * `validateWaveBRegistry()` asserts this table never drifts.
 */
export const VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE: Readonly<
  Record<VisualMemorySubType, TechniqueId>
> = {
  shape_recall: 'mental_visualization',
  grid_recall: 'sequence_recall',
} as const;

export const VISUAL_MEMORY_MODE_FOR_SUB_TYPE: Readonly<Record<VisualMemorySubType, RecallMode>> = {
  shape_recall: 'unordered',
  grid_recall: 'ordered',
} as const;

/* ------------------------------------------------------------------ */
/* Grid geometry                                                       */
/* ------------------------------------------------------------------ */

/** Supported board widths. Always square. */
export type VisualMemoryGridSize = 3 | 4 | 5;

export const VISUAL_MEMORY_GRID_SIZES: readonly VisualMemoryGridSize[] = [3, 4, 5] as const;

/** Board width for a level: 3x3 at L1-L3, 4x4 at L4-L7, 5x5 at L8-L10. */
export function gridSizeForLevel(level: DifficultyLevel): VisualMemoryGridSize {
  const l = clampLevel(level);
  if (l <= 3) return 3;
  if (l <= 7) return 4;
  return 5;
}

/**
 * Largest target count that still makes guessing fail.
 *
 * Strictly under {@link MAX_TARGET_RATIO} of the cells: 4 of 9, 8 of 16, 14 of
 * 25. Random tapping is therefore always the minority answer.
 */
export const MAX_TARGET_RATIO = 0.6;

export function maxTargetCountForCells(cells: number): number {
  if (!Number.isFinite(cells) || cells <= 0) return 1;
  return Math.max(1, Math.floor(cells * MAX_TARGET_RATIO) - 1);
}
/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

interface TargetBand {
  readonly size: VisualMemoryGridSize;
  readonly from: number;
  readonly to: number;
  /** Lowest target count offered inside the band. */
  readonly lo: number;
}

/**
 * One band per board size.
 *
 * `hi` is DERIVED from {@link maxTargetCountForCells} rather than hard-coded, so
 * the "always under 60%" guarantee cannot be broken by editing a table.
 */
const TARGET_BANDS: readonly TargetBand[] = [
  { size: 3, from: 1, to: 3, lo: 2 },
  { size: 4, from: 4, to: 7, lo: 5 },
  { size: 5, from: 8, to: 10, lo: 10 },
] as const;

function bandForLevel(level: number): TargetBand {
  const l = clampLevel(level);
  const found = TARGET_BANDS.find((b) => l >= b.from && l <= b.to);
  return found ?? (l < 4 ? TARGET_BANDS[0] : (TARGET_BANDS[TARGET_BANDS.length - 1] as TargetBand));
}

/**
 * Target count for a level.
 *
 *   L1-L3  (3x3): 2, 3, 4
 *   L4-L7  (4x4): 5, 6, 7, 8
 *   L8-L10 (5x5): 10, 12, 14
 *
 * Monotonic across the whole 1-10 range, and always below 60% of the cells.
 */
export function targetCountForLevel(level: DifficultyLevel): number {
  const l = clampLevel(level);
  const band = bandForLevel(l);

  const hi = maxTargetCountForCells(band.size * band.size);
  const lo = Math.min(band.lo, hi);

  const span = band.to - band.from;
  const t = span <= 0 ? 1 : (l - band.from) / span;

  return clampInt(lo + t * (hi - lo), lo, hi);
}

/* ------------------------------------------------------------------ */
/* Time budgets                                                        */
/* ------------------------------------------------------------------ */

/** Short pause before the first cell lights, so nobody misses the start. */
export const REVEAL_LEAD_IN_MS = 300;

export const DISPLAY_MS_PER_CELL_AT_L1 = 760;
export const DISPLAY_MS_PER_CELL_AT_L10 = 420;

/** Base recall window plus a per-cell allowance. */
export const RECALL_TIMEOUT_BASE_MS = 1800;
export const RECALL_TIMEOUT_PER_CELL_MS = 520;
export const MIN_RECALL_TIMEOUT_MS = 2500;
export const MAX_RECALL_TIMEOUT_MS = 12_000;

/**
 * Extra per-cell recall allowance at L10, as a fraction of the base.
 *
 * Higher levels reveal faster (`displayMsPerCell` tightens from 760ms to
 * 420ms), which leaves a weaker memory trace. The recall window therefore has
 * to grow a little per cell as well as with the cell count, or the extra
 * difficulty would land entirely on the reveal instead of on the memory.
 */
export const RECALL_TIMEOUT_LEVEL_BONUS = 0.25;

/** Dwell time per cell for a level: 760ms at L1 tightening to 420ms at L10. */
export function displayMsPerCellForLevel(level: DifficultyLevel): number {
  const t = levelT(clampLevel(level));
  return clampInt(
    DISPLAY_MS_PER_CELL_AT_L1 + t * (DISPLAY_MS_PER_CELL_AT_L10 - DISPLAY_MS_PER_CELL_AT_L1),
    0,
    DISPLAY_MS_PER_CELL_AT_L1,
  );
}

/** Recall window for a level: grows with the cell count and the reveal speed. */
export function recallTimeoutMsForLevel(level: DifficultyLevel, targetCount: number): number {
  const t = levelT(clampLevel(level));
  const perCell = RECALL_TIMEOUT_PER_CELL_MS * (1 + t * RECALL_TIMEOUT_LEVEL_BONUS);

  return clampInt(
    RECALL_TIMEOUT_BASE_MS + Math.max(0, targetCount) * perCell,
    MIN_RECALL_TIMEOUT_MS,
    MAX_RECALL_TIMEOUT_MS,
  );
}

/** Total reveal duration: lead-in plus one dwell per target cell. */
export function flashMsForLevel(level: DifficultyLevel, targetCount: number): number {
  return REVEAL_LEAD_IN_MS + Math.max(0, targetCount) * displayMsPerCellForLevel(level);
}
/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */

/** One cell's slot in the reveal timeline. */
export interface RevealSlot {
  /** Row-major cell index. */
  readonly cell: number;
  /** 0-based reveal order. */
  readonly order: number;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
}

export interface VisualMemoryPlan {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly mode: RecallMode;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  readonly seed: RngSeed;

  readonly gridSize: VisualMemoryGridSize;
  /** `gridSize * gridSize`. */
  readonly cellCount: number;
  readonly targetCount: number;
  /**
   * Row-major cell indices in REVEAL order.
   *
   * For `ordered` this array IS the answer. For `unordered` only its membership
   * matters — the evaluator compares it as a set.
   */
  readonly solutionCells: readonly number[];

  readonly displayMsPerCell: number;
  /** Lead-in plus one dwell per target cell. */
  readonly flashMs: number;
  /** Recall window, counted from the moment the reveal ends. */
  readonly recallTimeoutMs: number;
  /** Reveal finishes here (offset from session start). */
  readonly revealEndsAtMs: number;
  /** Recall window closes here. Always strictly after `revealEndsAtMs`. */
  readonly recallDeadlineMs: number;
  /** Hard per-board cap; equals `recallDeadlineMs`. */
  readonly timeLimitMs: number;

  readonly revealSlots: readonly RevealSlot[];
}

export interface CreateVisualMemoryPlanInput {
  readonly seed: RngSeed;
  readonly level: DifficultyLevel;
  /** Defaults to the level's natural sub-type: `shape_recall` below L5. */
  readonly subType?: VisualMemorySubType;
  /** Override the level-derived target count (still clamped to the band). */
  readonly targetCount?: number;
  readonly rng?: Rng;
}

/** Default sub-type for a level: unordered pattern recall below L5. */
export function defaultVisualMemorySubTypeForLevel(
  level: DifficultyLevel,
): VisualMemorySubType {
  return clampLevel(level) >= 5 ? 'grid_recall' : 'shape_recall';
}

/** Reveal timeline for a plan, derived rather than stored twice where possible. */
export function revealSlotsFor(plan: VisualMemoryPlan): readonly RevealSlot[] {
  return plan.solutionCells.map((cell, order) => {
    const startsAtMs = REVEAL_LEAD_IN_MS + order * plan.displayMsPerCell;
    return { cell, order, startsAtMs, endsAtMs: startsAtMs + plan.displayMsPerCell };
  });
}

/**
 * Index into `solutionCells` of the cell currently lit, or -1 when nothing is.
 *
 * Returns -1 during the lead-in and after the reveal ends, so a UI can render
 * "dark board" without special-casing the boundaries.
 */
export function activeRevealIndexAt(plan: VisualMemoryPlan, elapsedMs: number): number {
  if (elapsedMs < REVEAL_LEAD_IN_MS) return -1;
  if (elapsedMs >= plan.revealEndsAtMs) return -1;

  const offset = Math.floor((elapsedMs - REVEAL_LEAD_IN_MS) / plan.displayMsPerCell);
  if (offset < 0 || offset >= plan.solutionCells.length) return -1;
  return offset;
}

/**
 * Build a deterministic Visual Memory board.
 *
 * Deterministic in `(seed, level, subType, targetCount)`.
 */
export function createVisualMemoryPlan(input: CreateVisualMemoryPlanInput): VisualMemoryPlan {
  const level = clampLevel(input.level);
  const subType: VisualMemorySubType =
    input.subType ?? defaultVisualMemorySubTypeForLevel(level);
  const mode = VISUAL_MEMORY_MODE_FOR_SUB_TYPE[subType];

  const rng =
    input.rng ?? createRng(seedFromString('visual-memory', String(input.seed), level, subType));

  const gridSize = gridSizeForLevel(level);
  const cellCount = gridSize * gridSize;

  const bandHi = maxTargetCountForCells(cellCount);
  const requested = input.targetCount ?? targetCountForLevel(level);
  const targetCount = clampInt(requested, 1, Math.min(bandHi, cellCount));

  // `sample` shuffles a copy, so the cells are distinct and the reveal order is
  // genuinely random — which is what `grid_recall` grades against.
  const allCells: number[] = [];
  for (let i = 0; i < cellCount; i += 1) allCells.push(i);
  const solutionCells = rng.sample(allCells, targetCount);

  const displayMsPerCell = displayMsPerCellForLevel(level);
  const recallTimeoutMs = recallTimeoutMsForLevel(level, targetCount);
  const flashMs = flashMsForLevel(level, targetCount);

  const plan: VisualMemoryPlan = {
    gameId: VISUAL_MEMORY_GAME_ID,
    subType,
    mode,
    categoryId: VISUAL_MEMORY_CATEGORY_ID,
    techniqueId: VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE[subType],
    level,
    seed: input.seed,
    gridSize,
    cellCount,
    targetCount,
    solutionCells,
    displayMsPerCell,
    flashMs,
    recallTimeoutMs,
    revealEndsAtMs: flashMs,
    // The recall clock starts ONLY once the reveal is over.
    recallDeadlineMs: flashMs + recallTimeoutMs,
    timeLimitMs: flashMs + recallTimeoutMs,
    revealSlots: [],
  };

  return { ...plan, revealSlots: revealSlotsFor(plan) };
}
/* ------------------------------------------------------------------ */
/* Recall & evaluation                                                 */
/* ------------------------------------------------------------------ */

/** What the player tapped. */
export interface VisualMemoryRecall {
  /** Row-major cell indices in TAP order. */
  readonly tapped: readonly number[];
  /**
   * Explicit offset (from board start) at which the player finished.
   *
   * Optional so a caller that does not track time can still score a board;
   * when omitted the evaluation is simply timing-agnostic.
   */
  readonly answeredAtMs?: number;
}

export interface VisualMemoryEvaluation {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly mode: RecallMode;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;

  readonly solutionCells: readonly number[];
  /** De-duplicated taps, in first-tap order. */
  readonly tappedCells: readonly number[];

  /** True when the recall reproduces the solution exactly, per the mode's rule. */
  readonly exactMatch: boolean;
  readonly correctCells: number;
  readonly missedCells: number;
  readonly falseTaps: number;
  readonly duplicateTaps: number;

  /** `correctCells / tappedCells.length`. */
  readonly precision: number;
  /** `correctCells / solutionCells.length`. */
  readonly recall: number;
  readonly f1: number;

  /**
   * Leading taps that reproduce the solution exactly, in order.
   * Computed for both modes, but only meaningful when `mode === 'ordered'`.
   */
  readonly correctOrderPrefix: number;
  /** Fraction of solution cells sitting at the right index. */
  readonly orderAccuracy: number;

  /** 0-100 headline score. */
  readonly score: number;
  readonly elapsedMs: number;
  /** False when the player ran past `plan.recallDeadlineMs`. */
  readonly withinRecallBudget: boolean;
}

export interface EvaluateVisualMemoryInput {
  readonly plan: VisualMemoryPlan;
  readonly recall: VisualMemoryRecall;
}

/**
 * Score one recalled board.
 *
 * Unordered (`shape_recall`) grades SET MEMBERSHIP: tap the right cells in any
 * order and it is exact. Ordered (`grid_recall`) grades SEQUENCE: the same cells
 * in the wrong order is a partial score, never a perfect one.
 */
export function evaluateVisualMemory(input: EvaluateVisualMemoryInput): VisualMemoryEvaluation {
  const { plan, recall } = input;

  const solution = plan.solutionCells;
  const solutionSet = new Set<number>(solution);

  /* --- normalise the taps ------------------------------------------ */
  const tappedCells: number[] = [];
  const seen = new Set<number>();
  let duplicateTaps = 0;

  for (const cell of recall.tapped) {
    // Ignore anything that is not a real cell on this board rather than
    // crashing: a stray tap must never invalidate an otherwise valid recall.
    if (!Number.isInteger(cell) || cell < 0 || cell >= plan.cellCount) continue;
    if (seen.has(cell)) {
      duplicateTaps += 1;
      continue;
    }
    seen.add(cell);
    tappedCells.push(cell);
  }

  let correctCells = 0;
  for (const cell of tappedCells) if (solutionSet.has(cell)) correctCells += 1;

  const missedCells = solution.length - correctCells;
  const falseTaps = tappedCells.length - correctCells;

  const precision = safeDivide(correctCells, tappedCells.length);
  const recallRate = safeDivide(correctCells, solution.length);
  const f1 =
    precision + recallRate > 0 ? (2 * precision * recallRate) / (precision + recallRate) : 0;

  /* --- order metrics ------------------------------------------------ */
  let correctOrderPrefix = 0;
  const pairCount = Math.min(solution.length, tappedCells.length);
  for (let i = 0; i < pairCount; i += 1) {
    if (solution[i] !== tappedCells[i]) break;
    correctOrderPrefix = i + 1;
  }

  let orderHits = 0;
  for (let i = 0; i < solution.length; i += 1) {
    if (solution[i] === tappedCells[i]) orderHits += 1;
  }
  const orderAccuracy = safeDivide(orderHits, solution.length);
  /* --- exact match --------------------------------------------------- */
  const sameLength = solution.length === tappedCells.length;
  const exactMatch =
    plan.mode === 'ordered'
      ? sameLength && solution.every((cell, i) => cell === tappedCells[i])
      : sameLength && correctCells === solution.length;

  /* --- headline score ------------------------------------------------ */
  const blended =
    plan.mode === 'ordered'
      ? 0.5 * orderAccuracy + 0.3 * precision + 0.2 * recallRate
      : f1;

  const answeredAtMs = recall.answeredAtMs;

  return {
    gameId: plan.gameId,
    subType: plan.subType,
    mode: plan.mode,
    categoryId: plan.categoryId,
    techniqueId: plan.techniqueId,
    level: plan.level,
    solutionCells: solution,
    tappedCells,
    exactMatch,
    correctCells,
    missedCells,
    falseTaps,
    duplicateTaps,
    precision,
    recall: recallRate,
    f1,
    correctOrderPrefix,
    orderAccuracy,
    score: clampUnit(blended) * 100,
    elapsedMs: answeredAtMs === undefined ? 0 : Math.max(0, answeredAtMs),
    // Unmeasured timing is reported as "within budget" rather than penalised:
    // a caller that does not track the clock should not be scored for it.
    withinRecallBudget: answeredAtMs === undefined ? true : answeredAtMs <= plan.recallDeadlineMs,
  };
}

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

/** A per-board scoring result, before the session-level sub-type/level are attached. */
export interface VisualMemoryTrialOutcomeRecord {
  readonly correct: boolean;
  readonly latencyMs: number;
}

/**
 * One `AttemptLog`-shaped row per recalled board.
 *
 * `correct` follows the mode's own exact-match rule, so an ordered board is only
 * ever marked correct when the sequence was reproduced perfectly.
 */
export function visualMemoryTrialRecords(
  evaluation: VisualMemoryEvaluation,
): readonly VisualMemoryTrialOutcomeRecord[] {
  return [
    {
      correct: evaluation.exactMatch,
      latencyMs: evaluation.elapsedMs,
    },
  ];
}