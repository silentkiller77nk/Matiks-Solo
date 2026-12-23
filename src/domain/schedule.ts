/**
 * Matiks Solo — Daily training schedule.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * The default plan is a 20-minute day split across six blocks:
 *   Reaction Time 3m · Mathematics 4m · Memory 4m · Logic 4m ·
 *   Spatial Reasoning 3m · Attention 2m
 */

import type { CategoryId, DateKey, GameId } from './types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Total minutes in the default daily plan. */
export const DAILY_TARGET_MINUTES = 20;

export type BlockStatus = 'pending' | 'completed' | 'skipped';

export interface ScheduleBlock {
  readonly id: string;
  readonly label: string;
  readonly minutes: number;
  readonly categoryId: CategoryId;
  /** Suggested game for this block; may be null for mixed blocks. */
  readonly gameId: GameId | null;
}

export interface ScheduleDay {
  /** Local `YYYY-MM-DD`. */
  readonly date: DateKey;
  readonly blocks: readonly ScheduleBlock[];
  /** blockId -> status. Blocks absent from the map are `pending`. */
  readonly statuses: Readonly<Record<string, BlockStatus>>;
  /** How many times each block has been swapped this day. */
  readonly swapCounts: Readonly<Record<string, number>>;
}

export interface ScheduleSummary {
  readonly totalMinutes: number;
  readonly completedMinutes: number;
  readonly skippedMinutes: number;
  readonly remainingMinutes: number;
  readonly completedBlocks: number;
  readonly skippedBlocks: number;
  readonly pendingBlocks: number;
  readonly completionRatio: number;
  readonly isComplete: boolean;
}

/* ------------------------------------------------------------------ */
/* Default plan                                                        */
/* ------------------------------------------------------------------ */

export const DEFAULT_SCHEDULE: readonly ScheduleBlock[] = [
  {
    id: 'reaction_time',
    label: 'Reaction Time',
    minutes: 3,
    categoryId: 'speed',
    gameId: 'reaction_master',
  },
  {
    id: 'mathematics',
    label: 'Mathematics',
    minutes: 4,
    categoryId: 'mathematics',
    gameId: 'mental_math_arena',
  },
  {
    id: 'memory',
    label: 'Memory',
    minutes: 4,
    categoryId: 'memory',
    gameId: 'sequence_memory',
  },
  {
    id: 'logic',
    label: 'Logic',
    minutes: 4,
    categoryId: 'logic',
    gameId: 'logic_challenge',
  },
  {
    id: 'spatial_reasoning',
    label: 'Spatial Reasoning',
    minutes: 3,
    categoryId: 'puzzle',
    gameId: 'spatial_rotation',
  },
  {
    id: 'attention',
    label: 'Attention',
    minutes: 2,
    categoryId: 'attention',
    gameId: 'stroop_challenge',
  },
] as const;

/** Sum of the default plan's minutes — asserted to be exactly 20. */
export function defaultScheduleTotalMinutes(): number {
  return DEFAULT_SCHEDULE.reduce((sum, block) => sum + block.minutes, 0);
}

/** Create an empty day record for `date`. */
export function createScheduleDay(
  date: DateKey,
  blocks: readonly ScheduleBlock[] = DEFAULT_SCHEDULE,
): ScheduleDay {
  return { date, blocks: [...blocks], statuses: {}, swapCounts: {} };
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export function getBlockStatus(day: ScheduleDay, blockId: string): BlockStatus {
  return day.statuses[blockId] ?? 'pending';
}

export function getBlock(day: ScheduleDay, blockId: string): ScheduleBlock | null {
  return day.blocks.find((b) => b.id === blockId) ?? null;
}

/** Minutes attributable to blocks in a given status. */
function minutesWithStatus(day: ScheduleDay, status: BlockStatus): number {
  let total = 0;
  for (const block of day.blocks) {
    if (getBlockStatus(day, block.id) === status) total += block.minutes;
  }
  return total;
}

/** Full progress summary for a day. */
export function getScheduleSummary(day: ScheduleDay): ScheduleSummary {
  const totalMinutes = day.blocks.reduce((sum, b) => sum + b.minutes, 0);
  const completedMinutes = minutesWithStatus(day, 'completed');
  const skippedMinutes = minutesWithStatus(day, 'skipped');

  let completedBlocks = 0;
  let skippedBlocks = 0;
  let pendingBlocks = 0;

  for (const block of day.blocks) {
    const status = getBlockStatus(day, block.id);
    if (status === 'completed') completedBlocks += 1;
    else if (status === 'skipped') skippedBlocks += 1;
    else pendingBlocks += 1;
  }

  // Skipped minutes still count toward "dealt with", so the completion ratio
  // reaches 1 when nothing is pending.
  const dealtWith = completedMinutes + skippedMinutes;
  const completionRatio = totalMinutes === 0 ? 0 : Math.min(1, dealtWith / totalMinutes);

  return {
    totalMinutes,
    completedMinutes,
    skippedMinutes,
    remainingMinutes: Math.max(0, totalMinutes - dealtWith),
    completedBlocks,
    skippedBlocks,
    pendingBlocks,
    completionRatio,
    isComplete: pendingBlocks === 0,
  };
}

/** Minutes still left to train today. */
export function remainingMinutes(day: ScheduleDay): number {
  return getScheduleSummary(day).remainingMinutes;
}

/** True when every block has been completed or skipped. */
export function isDayComplete(day: ScheduleDay): boolean {
  return getScheduleSummary(day).isComplete;
}

/** The next block that is still pending, in plan order. */
export function getNextPendingBlock(day: ScheduleDay): ScheduleBlock | null {
  return day.blocks.find((b) => getBlockStatus(day, b.id) === 'pending') ?? null;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

/** Mark a block completed. Idempotent. */
export function completeBlock(day: ScheduleDay, blockId: string): ScheduleDay {
  if (!getBlock(day, blockId)) return day;
  if (getBlockStatus(day, blockId) === 'completed') return day;

  return { ...day, statuses: { ...day.statuses, [blockId]: 'completed' } };
}

/** Mark a block skipped. Idempotent, and overwrites `completed`. */
export function skipBlock(day: ScheduleDay, blockId: string): ScheduleDay {
  if (!getBlock(day, blockId)) return day;
  if (getBlockStatus(day, blockId) === 'skipped') return day;

  return { ...day, statuses: { ...day.statuses, [blockId]: 'skipped' } };
}

/** Clear a block back to pending. */
export function resetBlock(day: ScheduleDay, blockId: string): ScheduleDay {
  if (!(blockId in day.statuses)) return day;

  const statuses = { ...day.statuses };
  delete statuses[blockId];

  return { ...day, statuses };
}

/**
 * Swap the positions of two blocks in the plan order.
 * Statuses follow the block id, so progress is preserved across the swap.
 */
export function swapBlocks(day: ScheduleDay, blockIdA: string, blockIdB: string): ScheduleDay {
  if (blockIdA === blockIdB) return day;

  const indexA = day.blocks.findIndex((b) => b.id === blockIdA);
  const indexB = day.blocks.findIndex((b) => b.id === blockIdB);
  if (indexA < 0 || indexB < 0) return day;

  const blocks = [...day.blocks];
  const a = blocks[indexA];
  const b = blocks[indexB];
  if (!a || !b) return day;

  blocks[indexA] = b;
  blocks[indexB] = a;

  return {
    ...day,
    blocks,
    swapCounts: {
      ...day.swapCounts,
      [blockIdA]: (day.swapCounts[blockIdA] ?? 0) + 1,
      [blockIdB]: (day.swapCounts[blockIdB] ?? 0) + 1,
    },
  };
}

/**
 * Replace a block with a custom one (same minutes budget is NOT enforced —
 * the caller decides). Any existing status for the old id is dropped.
 */
export function replaceBlock(day: ScheduleDay, blockId: string, replacement: ScheduleBlock): ScheduleDay {
  const index = day.blocks.findIndex((b) => b.id === blockId);
  if (index < 0) return day;

  const blocks = [...day.blocks];
  blocks[index] = replacement;

  const statuses = { ...day.statuses };
  delete statuses[blockId];

  return { ...day, blocks, statuses };
}

/**
 * Collapse a list of per-day records into a single map keyed by date.
 * Later entries for the same date win.
 */
export function mergeScheduleDays(
  days: readonly ScheduleDay[],
): Readonly<Record<DateKey, ScheduleDay>> {
  const map: Record<DateKey, ScheduleDay> = {};
  for (const day of days) {
    map[day.date] = day;
  }
  return map;
}

/** Consecutive days (oldest -> newest) where the plan was fully dealt with. */
export function countCompletedStreak(days: readonly ScheduleDay[]): number {
  const complete = new Set(days.filter(isDayComplete).map((d) => d.date));
  const sorted = [...complete].sort();

  let streak = 0;
  let previous: string | null = null;

  for (const date of sorted) {
    if (previous === null) {
      streak = 1;
    } else {
      const prev = new Date(`${previous}T00:00:00`);
      const cur = new Date(`${date}T00:00:00`);
      const diff = Math.round(
        (Date.UTC(cur.getFullYear(), cur.getMonth(), cur.getDate()) -
          Date.UTC(prev.getFullYear(), prev.getMonth(), prev.getDate())) /
          86_400_000,
      );
      streak = diff === 1 ? streak + 1 : 1;
    }
    previous = date;
  }

  return streak;
}