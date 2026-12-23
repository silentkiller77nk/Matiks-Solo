/**
 * G09 `visual_memory` engine tests.
 *
 * The two properties that matter most here are structural:
 *
 *   1. REVEAL and RECALL budgets never overlap. `recallDeadlineMs` is derived
 *      as `flashMs + recallTimeoutMs`, so a long 14-cell reveal at L10 can never
 *      eat the time the player needs to remember. If that invariant broke, the
 *      score would silently start measuring reading speed instead of memory.
 *   2. Guessing must fail. `targetCount` is always strictly under 60% of the
 *      grid cells at every level, so random tapping is the minority answer.
 */

import { describe, expect, it } from 'vitest';

import {
  MAX_RECALL_TIMEOUT_MS,
  MAX_TARGET_RATIO,
  MIN_RECALL_TIMEOUT_MS,
  RECALL_TIMEOUT_BASE_MS,
  REVEAL_LEAD_IN_MS,
  VISUAL_MEMORY_CATEGORY_ID,
  VISUAL_MEMORY_GAME_ID,
  VISUAL_MEMORY_GRID_SIZES,
  VISUAL_MEMORY_MODE_FOR_SUB_TYPE,
  VISUAL_MEMORY_SUB_TYPES,
  VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE,
  activeRevealIndexAt,
  createVisualMemoryPlan,
  defaultVisualMemorySubTypeForLevel,
  displayMsPerCellForLevel,
  evaluateVisualMemory,
  flashMsForLevel,
  gridSizeForLevel,
  maxTargetCountForCells,
  recallTimeoutMsForLevel,
  revealSlotsFor,
  targetCountForLevel,
  visualMemoryTrialRecords,
} from '../../waveB/visualMemory';
import type {
  VisualMemoryPlan,
  VisualMemorySubType,
} from '../../waveB/visualMemory';
import {
  getCategoryForSubType,
  getGame,
  getSubType,
  getTechniqueIdForSubType,
} from '../../registry';
import { SUB_TYPE_IDS, TECHNIQUE_IDS } from '../../types';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const SEEDS = ['v1', 'v2', 'v3', 17, 23, 'board'] as const;

/** Rotate a list left by one — a permutation that is never the identity. */
function rotate<T>(items: readonly T[]): T[] {
  if (items.length === 0) return [];
  const first = items[0];
  return [...items.slice(1), ...(first === undefined ? [] : [first])];
}

function allCells(plan: VisualMemoryPlan): number[] {
  const out: number[] = [];
  for (let i = 0; i < plan.cellCount; i += 1) out.push(i);
  return out;
}
/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

describe('G09 identity', () => {
  it('is wired to the real registry game and category', () => {
    expect(VISUAL_MEMORY_GAME_ID).toBe('visual_memory');
    expect(VISUAL_MEMORY_CATEGORY_ID).toBe('memory');

    expect(getGame('visual_memory').id).toBe(VISUAL_MEMORY_GAME_ID);
    expect(getGame('visual_memory').primaryCategory).toBe(VISUAL_MEMORY_CATEGORY_ID);
    expect(getGame('visual_memory').code).toBe('G09');
    expect(getGame('visual_memory').techniques).toEqual([
      'mental_visualization',
      'sequence_recall',
    ]);
  });

  it('maps each sub-type to the technique the registry declares', () => {
    expect(VISUAL_MEMORY_SUB_TYPES).toEqual(['shape_recall', 'grid_recall']);

    for (const subType of VISUAL_MEMORY_SUB_TYPES) {
      expect(SUB_TYPE_IDS).toContain(subType);
      expect(getSubType(subType).gameId).toBe(VISUAL_MEMORY_GAME_ID);
      expect(getTechniqueIdForSubType(subType)).toBe(
        VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE[subType],
      );
      expect(getCategoryForSubType(subType)).toBe(VISUAL_MEMORY_CATEGORY_ID);
    }

    expect(VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE.shape_recall).toBe('mental_visualization');
    expect(VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE.grid_recall).toBe('sequence_recall');
  });

  it('pairs each sub-type with exactly one recall mode', () => {
    expect(VISUAL_MEMORY_MODE_FOR_SUB_TYPE.shape_recall).toBe('unordered');
    expect(VISUAL_MEMORY_MODE_FOR_SUB_TYPE.grid_recall).toBe('ordered');

    // The two techniques the game trains map 1:1 onto the two modes.
    expect(VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE.shape_recall).toBe('mental_visualization');
    expect(TECHNIQUE_IDS).toContain('sequence_recall');
  });

  it('defaults to unordered pattern recall below L5', () => {
    for (let level = 1; level <= 4; level += 1) {
      expect(defaultVisualMemorySubTypeForLevel(level)).toBe('shape_recall');
    }
    for (let level = 5; level <= 10; level += 1) {
      expect(defaultVisualMemorySubTypeForLevel(level)).toBe('grid_recall');
    }
  });

  it('stamps the registry identity onto every plan', () => {
    for (const level of LEVELS) {
      const plan = createVisualMemoryPlan({ seed: `id-${level}`, level });

      expect(plan.gameId).toBe(VISUAL_MEMORY_GAME_ID);
      expect(plan.categoryId).toBe(VISUAL_MEMORY_CATEGORY_ID);
      expect(plan.subType).toBe(defaultVisualMemorySubTypeForLevel(level));

      // `plan.subType` is the wide `SubType`; a visual_memory plan can only ever
      // carry one of the two Wave B keys, so the narrowing is sound.
      const subType = plan.subType as VisualMemorySubType;
      expect(plan.techniqueId).toBe(VISUAL_MEMORY_TECHNIQUE_FOR_SUB_TYPE[subType]);
      expect(plan.mode).toBe(VISUAL_MEMORY_MODE_FOR_SUB_TYPE[subType]);

      // Cross-check the engine table against the registry itself.
      expect(plan.techniqueId).toBe(getTechniqueIdForSubType(plan.subType));
    }
  });
});

/* ------------------------------------------------------------------ */
/* Grid geometry & target scaling                                      */
/* ------------------------------------------------------------------ */

describe('G09 grid geometry', () => {
  it('steps the board 3x3 -> 4x4 -> 5x5 at the documented levels', () => {
    for (const level of [1, 2, 3]) expect(gridSizeForLevel(level)).toBe(3);
    for (const level of [4, 5, 6, 7]) expect(gridSizeForLevel(level)).toBe(4);
    for (const level of [8, 9, 10]) expect(gridSizeForLevel(level)).toBe(5);

    for (const level of [-4, 0, 99]) {
      expect(VISUAL_MEMORY_GRID_SIZES).toContain(gridSizeForLevel(level));
    }
  });

  it('caps the target count strictly under 60% of the cells', () => {
    expect(maxTargetCountForCells(9)).toBe(4);
    expect(maxTargetCountForCells(16)).toBe(8);
    expect(maxTargetCountForCells(25)).toBe(14);

    for (const cells of [9, 16, 25]) {
      expect(maxTargetCountForCells(cells)).toBeLessThan(cells * MAX_TARGET_RATIO);
    }

    // Degenerate inputs degrade safely instead of producing 0 or NaN.
    expect(maxTargetCountForCells(0)).toBe(1);
    expect(maxTargetCountForCells(-5)).toBe(1);
    expect(maxTargetCountForCells(Number.NaN)).toBe(1);
  });

  it('scales the target count monotonically across L1-L10', () => {
    const counts = LEVELS.map((level) => targetCountForLevel(level));

    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1] ?? 0);
    }

    expect(counts[0]).toBe(2);
    expect(counts[counts.length - 1]).toBe(14);
  });

  it('hits the documented per-band targets exactly', () => {
    expect(LEVELS.map((level) => targetCountForLevel(level))).toEqual([
      2, 3, 4, 5, 6, 7, 8, 10, 12, 14,
    ]);
  });

  it('keeps every level under the 60% guessing threshold', () => {
    for (const level of LEVELS) {
      const plan = createVisualMemoryPlan({ seed: `guess-${level}`, level });

      expect(plan.targetCount).toBe(targetCountForLevel(level));
      expect(plan.targetCount).toBeLessThan(plan.cellCount * MAX_TARGET_RATIO);
      // Random tapping is therefore always the minority answer.
      expect(plan.targetCount / plan.cellCount).toBeLessThan(MAX_TARGET_RATIO);
    }
  });

  it('tightens the reveal and widens the recall window as level rises', () => {
    expect(displayMsPerCellForLevel(1)).toBeGreaterThan(displayMsPerCellForLevel(10));

    for (const level of LEVELS) {
      const targetCount = targetCountForLevel(level);
      const timeout = recallTimeoutMsForLevel(level, targetCount);

      expect(timeout).toBeGreaterThanOrEqual(MIN_RECALL_TIMEOUT_MS);
      expect(timeout).toBeLessThanOrEqual(MAX_RECALL_TIMEOUT_MS);
      expect(timeout).toBeGreaterThanOrEqual(RECALL_TIMEOUT_BASE_MS);
    }

    // More cells to remember means more recall time, all else equal.
    expect(recallTimeoutMsForLevel(5, 8)).toBeGreaterThan(recallTimeoutMsForLevel(5, 4));
  });
});
/* ------------------------------------------------------------------ */
/* Plan generation                                                     */
/* ------------------------------------------------------------------ */

describe('G09 plan generation', () => {
  it('is deterministic for a given seed, level and sub-type', () => {
    const a = createVisualMemoryPlan({ seed: 'vm', level: 6 });
    const b = createVisualMemoryPlan({ seed: 'vm', level: 6 });

    expect(a.solutionCells).toEqual(b.solutionCells);
    expect(a.revealSlots).toEqual(b.revealSlots);
  });

  it('diverges for different seeds', () => {
    const a = createVisualMemoryPlan({ seed: 'alpha', level: 6 });
    const b = createVisualMemoryPlan({ seed: 'beta', level: 6 });
    expect(a.solutionCells).not.toEqual(b.solutionCells);
  });

  it('emits distinct, in-range solution cells matching targetCount', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createVisualMemoryPlan({ seed, level });

        expect(plan.gridSize).toBe(gridSizeForLevel(level));
        expect(plan.cellCount).toBe(plan.gridSize * plan.gridSize);
        expect(plan.solutionCells).toHaveLength(plan.targetCount);
        expect(new Set(plan.solutionCells).size).toBe(plan.targetCount);

        for (const cell of plan.solutionCells) {
          expect(Number.isInteger(cell)).toBe(true);
          expect(cell).toBeGreaterThanOrEqual(0);
          expect(cell).toBeLessThan(plan.cellCount);
        }
      }
    }
  });

  it('honours an explicit target-count override, clamped to the board', () => {
    const plan = createVisualMemoryPlan({ seed: 'override', level: 1, targetCount: 3 });
    expect(plan.targetCount).toBe(3);
    expect(plan.solutionCells).toHaveLength(3);

    // A 3x3 board can never hold more than the 60% cap.
    const capped = createVisualMemoryPlan({ seed: 'cap', level: 1, targetCount: 999 });
    expect(capped.targetCount).toBe(maxTargetCountForCells(9));
  });

  it('exposes the reveal timeline as one slot per solution cell', () => {
    const plan = createVisualMemoryPlan({ seed: 'slots', level: 9 });
    const slots = revealSlotsFor(plan);

    expect(slots).toHaveLength(plan.targetCount);
    expect(slots.map((s) => s.cell)).toEqual(plan.solutionCells);

    slots.forEach((slot, order) => {
      expect(slot.order).toBe(order);
      expect(slot.startsAtMs).toBe(REVEAL_LEAD_IN_MS + order * plan.displayMsPerCell);
      expect(slot.endsAtMs).toBe(slot.startsAtMs + plan.displayMsPerCell);
    });

    // The last cell goes dark exactly when the reveal budget is spent.
    const last = slots[slots.length - 1];
    expect(last?.endsAtMs).toBe(plan.revealEndsAtMs);
  });

  it('reports which cell is lit, and nothing outside the reveal', () => {
    const plan = createVisualMemoryPlan({ seed: 'active', level: 7 });

    expect(activeRevealIndexAt(plan, 0)).toBe(-1);
    expect(activeRevealIndexAt(plan, REVEAL_LEAD_IN_MS - 1)).toBe(-1);
    expect(activeRevealIndexAt(plan, REVEAL_LEAD_IN_MS)).toBe(0);
    expect(activeRevealIndexAt(plan, plan.revealEndsAtMs)).toBe(-1);
    expect(activeRevealIndexAt(plan, plan.revealEndsAtMs + 5000)).toBe(-1);

    const last = plan.revealSlots[plan.revealSlots.length - 1];
    if (last) {
      expect(activeRevealIndexAt(plan, last.startsAtMs)).toBe(plan.revealSlots.length - 1);
    }
  });
});

/* ------------------------------------------------------------------ */
/* Reveal vs recall budget separation                                  */
/* ------------------------------------------------------------------ */

describe('G09 reveal vs recall budgets', () => {
  it('starts the recall window only once the reveal is over', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createVisualMemoryPlan({ seed, level });

        expect(plan.revealEndsAtMs).toBe(plan.flashMs);
        expect(plan.recallDeadlineMs).toBe(plan.flashMs + plan.recallTimeoutMs);
        expect(plan.timeLimitMs).toBe(plan.recallDeadlineMs);

        // The invariant that protects memory training: the recall window never
        // overlaps the reveal, so a long reveal cannot eat recall time.
        expect(plan.recallDeadlineMs).toBeGreaterThan(plan.revealEndsAtMs);
        expect(plan.recallTimeoutMs).toBeGreaterThan(0);
      }
    }
  });

  it('builds flashMs from the lead-in plus one dwell per target cell', () => {
    for (const level of LEVELS) {
      const targetCount = targetCountForLevel(level);
      const display = displayMsPerCellForLevel(level);

      expect(flashMsForLevel(level, targetCount)).toBe(
        REVEAL_LEAD_IN_MS + targetCount * display,
      );

      const plan = createVisualMemoryPlan({ seed: `flash-${level}`, level });
      expect(plan.flashMs).toBe(flashMsForLevel(level, plan.targetCount));
      expect(plan.displayMsPerCell).toBe(display);
    }
  });

  it('grows the whole budget with level, so L10 is not L1 with more cells', () => {
    const l1 = createVisualMemoryPlan({ seed: 'budget', level: 1 });
    const l10 = createVisualMemoryPlan({ seed: 'budget', level: 10 });

    expect(l10.flashMs).toBeGreaterThan(l1.flashMs);
    expect(l10.recallTimeoutMs).toBeGreaterThan(l1.recallTimeoutMs);
    expect(l10.recallDeadlineMs).toBeGreaterThan(l1.recallDeadlineMs);
    expect(l10.timeLimitMs).toBeGreaterThan(l1.timeLimitMs);
  });

  it('keeps the recall window inside its published bounds at every level', () => {
    for (const level of LEVELS) {
      const plan = createVisualMemoryPlan({ seed: `bounds-${level}`, level });

      expect(plan.recallTimeoutMs).toBeGreaterThanOrEqual(MIN_RECALL_TIMEOUT_MS);
      expect(plan.recallTimeoutMs).toBeLessThanOrEqual(MAX_RECALL_TIMEOUT_MS);
      expect(plan.recallTimeoutMs).toBe(
        recallTimeoutMsForLevel(level, plan.targetCount),
      );
    }
  });
});
/* ------------------------------------------------------------------ */
/* Unordered evaluation (shape_recall)                                 */
/* ------------------------------------------------------------------ */

describe('G09 unordered evaluation', () => {
  it('scores an exact set match at 100 regardless of tap order', () => {
    const plan = createVisualMemoryPlan({ seed: 'unord', level: 2 });
    expect(plan.mode).toBe('unordered');
    expect(plan.targetCount).toBeGreaterThan(1);

    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: rotate(plan.solutionCells) },
    });

    expect(evaluation.exactMatch).toBe(true);
    expect(evaluation.score).toBe(100);
    expect(evaluation.precision).toBe(1);
    expect(evaluation.recall).toBe(1);
    expect(evaluation.f1).toBe(1);
    expect(evaluation.falseTaps).toBe(0);
    expect(evaluation.missedCells).toBe(0);
  });

  it('reports partial credit with precision, recall and false taps', () => {
    const plan = createVisualMemoryPlan({ seed: 'partial', level: 3 });
    const solution = plan.solutionCells;
    const first = solution[0];
    if (first === undefined) throw new Error('need a solution cell');

    // One correct, one wrong, one missed.
    const decoy = allCells(plan).find((cell) => !solution.includes(cell));
    if (decoy === undefined) throw new Error('board has no spare cell');

    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: [first, decoy] } });

    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.correctCells).toBe(1);
    expect(evaluation.falseTaps).toBe(1);
    expect(evaluation.missedCells).toBe(solution.length - 1);
    expect(evaluation.precision).toBeCloseTo(0.5, 10);
    expect(evaluation.recall).toBeCloseTo(1 / solution.length, 10);
    expect(evaluation.score).toBeLessThan(100);
    expect(evaluation.score).toBeGreaterThan(0);
  });

  it('de-duplicates repeated taps without punishing precision twice', () => {
    const plan = createVisualMemoryPlan({ seed: 'dupes', level: 2 });
    const first = plan.solutionCells[0];
    if (first === undefined) throw new Error('need a solution cell');

    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells, first, first] },
    });

    expect(evaluation.duplicateTaps).toBe(2);
    expect(evaluation.tappedCells).toHaveLength(plan.targetCount);
    expect(evaluation.exactMatch).toBe(true);
    expect(evaluation.precision).toBe(1);
  });

  it('ignores taps that are not real cells on the board', () => {
    const plan = createVisualMemoryPlan({ seed: 'oob', level: 2 });

    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells, 999, -1, 1.5, Number.NaN] },
    });

    expect(evaluation.falseTaps).toBe(0);
    expect(evaluation.tappedCells).toHaveLength(plan.targetCount);
    expect(evaluation.exactMatch).toBe(true);
    expect(evaluation.score).toBe(100);
  });

  it('never rewards tapping the whole board', () => {
    // 10 of 25 cells at L8: a full-board sweep hits every target but floods
    // precision, so F1 lands far below a perfect score.
    const plan = createVisualMemoryPlan({ seed: 'spam', level: 8 });

    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: allCells(plan) } });

    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.precision).toBeCloseTo(plan.targetCount / plan.cellCount, 10);
    expect(evaluation.precision).toBeLessThan(MAX_TARGET_RATIO);
    expect(evaluation.recall).toBe(1);
    expect(evaluation.score).toBeLessThan(70);

    // Even at L10, where the target share is highest, sweeping still loses.
    const l10 = createVisualMemoryPlan({ seed: 'spam10', level: 10 });
    const l10Evaluation = evaluateVisualMemory({
      plan: l10,
      recall: { tapped: allCells(l10) },
    });
    expect(l10Evaluation.score).toBeLessThan(80);
    expect(l10Evaluation.score).toBeLessThan(100);
  });

  it('scores an empty recall at zero', () => {
    const plan = createVisualMemoryPlan({ seed: 'empty', level: 4 });
    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: [] } });

    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.score).toBe(0);
    expect(evaluation.precision).toBe(0);
    expect(evaluation.recall).toBe(0);
    expect(evaluation.missedCells).toBe(plan.targetCount);
  });
});
/* ------------------------------------------------------------------ */
/* Ordered evaluation (grid_recall)                                    */
/* ------------------------------------------------------------------ */

describe('G09 ordered evaluation', () => {
  it('scores the exact sequence at 100', () => {
    const plan = createVisualMemoryPlan({ seed: 'ord', level: 6 });
    expect(plan.mode).toBe('ordered');
    expect(plan.targetCount).toBeGreaterThan(1);

    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells] },
    });

    expect(evaluation.exactMatch).toBe(true);
    expect(evaluation.score).toBe(100);
    expect(evaluation.correctOrderPrefix).toBe(plan.targetCount);
    expect(evaluation.orderAccuracy).toBe(1);
  });

  it('refuses an exact match when the right cells come in the wrong order', () => {
    const plan = createVisualMemoryPlan({ seed: 'ord-rot', level: 6 });
    const rotated = rotate(plan.solutionCells);

    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: rotated } });

    // Same cells, different order: never exact.
    expect(new Set(evaluation.tappedCells)).toEqual(new Set(plan.solutionCells));
    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.correctOrderPrefix).toBe(0);
    expect(evaluation.orderAccuracy).toBe(0);
    expect(evaluation.score).toBeLessThan(100);
  });

  it('reversing the sequence is a near-total order failure', () => {
    const plan = createVisualMemoryPlan({ seed: 'ord-rev', level: 8 });
    const reversed = [...plan.solutionCells].reverse();

    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: reversed } });

    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.recall).toBe(1);
    expect(evaluation.precision).toBe(1);
    // Order carries half the ordered score, so this is far from perfect.
    expect(evaluation.orderAccuracy).toBeLessThan(0.5);
    expect(evaluation.score).toBeLessThan(80);
  });

  it('measures the leading correct prefix precisely', () => {
    const plan = createVisualMemoryPlan({ seed: 'ord-prefix', level: 7 });
    const solution = plan.solutionCells;
    if (solution.length < 4) throw new Error('need a longer sequence');

    const head = solution.slice(0, 3);
    // A fourth tap that is neither solution[3] nor one of the head taps, so it
    // cannot be de-duplicated away and silently shorten the recall.
    const wrongFourth = allCells(plan).find(
      (cell) => cell !== solution[3] && !head.includes(cell),
    );
    if (wrongFourth === undefined) throw new Error('board has no spare cell');

    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [...head, wrongFourth] },
    });

    expect(evaluation.correctOrderPrefix).toBe(3);
    expect(evaluation.orderAccuracy).toBeCloseTo(3 / solution.length, 10);
    expect(evaluation.exactMatch).toBe(false);
  });

  it('treats an empty ordered recall as a total failure', () => {
    const plan = createVisualMemoryPlan({ seed: 'ord-empty', level: 5 });
    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: [] } });

    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.score).toBe(0);
    expect(evaluation.correctOrderPrefix).toBe(0);
    expect(evaluation.orderAccuracy).toBe(0);
  });

  it('orders the SAME board more strictly than unordered mode', () => {
    // One plan, one tap sequence, two modes: the only variable is the rule.
    const base = createVisualMemoryPlan({ seed: 'cmp', level: 6, subType: 'shape_recall' });
    const reversed = [...base.solutionCells].reverse();

    const asUnordered = evaluateVisualMemory({
      plan: { ...base, mode: 'unordered' },
      recall: { tapped: reversed },
    });
    const asOrdered = evaluateVisualMemory({
      plan: { ...base, mode: 'ordered' },
      recall: { tapped: reversed },
    });

    expect(asUnordered.exactMatch).toBe(true);
    expect(asUnordered.score).toBe(100);

    expect(asOrdered.exactMatch).toBe(false);
    expect(asOrdered.score).toBeLessThan(100);
  });
});
/* ------------------------------------------------------------------ */
/* Recall budget enforcement                                           */
/* ------------------------------------------------------------------ */

describe('G09 recall budget', () => {
  it('flags a recall that runs past the deadline', () => {
    const plan = createVisualMemoryPlan({ seed: 'late', level: 5 });

    const onTime = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs },
    });
    const late = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs + 1 },
    });

    expect(onTime.withinRecallBudget).toBe(true);
    expect(onTime.elapsedMs).toBe(plan.recallDeadlineMs);
    expect(late.withinRecallBudget).toBe(false);
  });

  it('never charges recall time against the reveal', () => {
    const plan = createVisualMemoryPlan({ seed: 'separate', level: 10 });

    // Answering at the very end of the REVEAL still leaves the whole recall
    // window untouched: the deadline is measured from board start, and the
    // reveal only consumes `flashMs` of it.
    const duringReveal = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.revealEndsAtMs - 1 },
    });

    expect(duringReveal.withinRecallBudget).toBe(true);
    expect(plan.recallDeadlineMs - plan.revealEndsAtMs).toBe(plan.recallTimeoutMs);
  });

  it('is timing-agnostic when no clock value is supplied', () => {
    const plan = createVisualMemoryPlan({ seed: 'agnostic', level: 3 });
    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: [] } });

    expect(evaluation.withinRecallBudget).toBe(true);
    expect(evaluation.elapsedMs).toBe(0);
  });

  it('never reports a negative elapsed time', () => {
    const plan = createVisualMemoryPlan({ seed: 'neg', level: 3 });
    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [], answeredAtMs: -500 },
    });

    expect(evaluation.elapsedMs).toBe(0);
  });
});

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

describe('G09 recording bridge', () => {
  it('emits one row per recalled board', () => {
    const plan = createVisualMemoryPlan({ seed: 'rec', level: 6 });
    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs - 100 },
    });

    const records = visualMemoryTrialRecords(evaluation);

    expect(records).toHaveLength(1);
    expect(records[0]?.correct).toBe(true);
    expect(records[0]?.latencyMs).toBe(plan.recallDeadlineMs - 100);
  });

  it('marks an ordered board correct only on a perfect sequence', () => {
    const plan = createVisualMemoryPlan({ seed: 'rec-ord', level: 7 });

    const perfect = evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells] },
    });
    const reordered = evaluateVisualMemory({
      plan,
      recall: { tapped: rotate(plan.solutionCells) },
    });

    expect(visualMemoryTrialRecords(perfect)[0]?.correct).toBe(true);
    expect(visualMemoryTrialRecords(reordered)[0]?.correct).toBe(false);
  });

  it('never emits a negative latency', () => {
    const plan = createVisualMemoryPlan({ seed: 'rec-neg', level: 4 });
    const evaluation = evaluateVisualMemory({ plan, recall: { tapped: [] } });

    expect(visualMemoryTrialRecords(evaluation).every((r) => r.latencyMs >= 0)).toBe(true);
  });
});