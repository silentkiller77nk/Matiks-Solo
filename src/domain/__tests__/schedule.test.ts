import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SCHEDULE,
  DAILY_TARGET_MINUTES,
  completeBlock,
  countCompletedStreak,
  createScheduleDay,
  defaultScheduleTotalMinutes,
  getBlock,
  getBlockStatus,
  getNextPendingBlock,
  getScheduleSummary,
  isDayComplete,
  mergeScheduleDays,
  remainingMinutes,
  replaceBlock,
  resetBlock,
  skipBlock,
  swapBlocks,
} from '../schedule';
import type { ScheduleDay } from '../schedule';

/** Build a fully completed day. */
function completeAll(date: string): ScheduleDay {
  let day = createScheduleDay(date);
  for (const block of DEFAULT_SCHEDULE) day = completeBlock(day, block.id);
  return day;
}

describe('default schedule', () => {
  it('totals exactly 20 minutes', () => {
    expect(DAILY_TARGET_MINUTES).toBe(20);
    expect(defaultScheduleTotalMinutes()).toBe(20);
    expect(getScheduleSummary(createScheduleDay('2026-03-15')).totalMinutes).toBe(20);
  });

  it('has the six prescribed blocks with the right durations', () => {
    expect(DEFAULT_SCHEDULE).toHaveLength(6);
    expect(DEFAULT_SCHEDULE.map((b) => [b.id, b.minutes])).toEqual([
      ['reaction_time', 3],
      ['mathematics', 4],
      ['memory', 4],
      ['logic', 4],
      ['spatial_reasoning', 3],
      ['attention', 2],
    ]);
  });

  it('matches the prescribed labels: RT 3, Math 4, Memory 4, Logic 4, Spatial 3, Attention 2', () => {
    const minutes = DEFAULT_SCHEDULE.reduce<Record<string, number>>((acc, b) => {
      acc[b.label] = b.minutes;
      return acc;
    }, {});

    expect(minutes).toEqual({
      'Reaction Time': 3,
      Mathematics: 4,
      Memory: 4,
      Logic: 4,
      'Spatial Reasoning': 3,
      Attention: 2,
    });
  });

  it('maps every block to a distinct category', () => {
    const categories = DEFAULT_SCHEDULE.map((b) => b.categoryId);
    expect(new Set(categories).size).toBe(6);
    expect(categories).toContain('speed');
    expect(categories).toContain('mathematics');
    expect(categories).toContain('memory');
    expect(categories).toContain('logic');
    expect(categories).toContain('puzzle');
    expect(categories).toContain('attention');
  });
});

describe('day lifecycle', () => {
  it('starts with everything pending', () => {
    const day = createScheduleDay('2026-03-15');
    expect(day.statuses).toEqual({});
    expect(getBlockStatus(day, 'logic')).toBe('pending');
    expect(isDayComplete(day)).toBe(false);
    expect(remainingMinutes(day)).toBe(20);
  });

  it('completes blocks and reduces the remaining minutes', () => {
    let day = createScheduleDay('2026-03-15');
    day = completeBlock(day, 'reaction_time');
    expect(remainingMinutes(day)).toBe(17);
    expect(getScheduleSummary(day).completedMinutes).toBe(3);

    day = completeBlock(day, 'mathematics');
    expect(remainingMinutes(day)).toBe(13);
  });

  it('is idempotent when completing twice', () => {
    const day = completeBlock(completeBlock(createScheduleDay('2026-03-15'), 'logic'), 'logic');
    expect(getScheduleSummary(day).completedBlocks).toBe(1);
    expect(remainingMinutes(day)).toBe(16);
  });

  it('ignores unknown block ids', () => {
    const day = createScheduleDay('2026-03-15');
    expect(completeBlock(day, 'nope')).toBe(day);
    expect(skipBlock(day, 'nope')).toBe(day);
  });

  it('skips blocks and excludes them from the remaining total', () => {
    const day = skipBlock(createScheduleDay('2026-03-15'), 'attention');
    expect(getBlockStatus(day, 'attention')).toBe('skipped');
    // Attention is 2 minutes, so 18 remain.
    expect(remainingMinutes(day)).toBe(18);
    expect(getScheduleSummary(day).skippedMinutes).toBe(2);
  });

  it('lets a skip override a completion', () => {
    let day = completeBlock(createScheduleDay('2026-03-15'), 'logic');
    day = skipBlock(day, 'logic');
    expect(getBlockStatus(day, 'logic')).toBe('skipped');
    expect(getScheduleSummary(day).completedBlocks).toBe(0);
  });

  it('resets a block back to pending', () => {
    let day = completeBlock(createScheduleDay('2026-03-15'), 'memory');
    day = resetBlock(day, 'memory');
    expect(getBlockStatus(day, 'memory')).toBe('pending');
    expect(remainingMinutes(day)).toBe(20);
  });

  it('reports completion only when nothing is pending', () => {
    const day = completeAll('2026-03-15');
    expect(isDayComplete(day)).toBe(true);
    expect(remainingMinutes(day)).toBe(0);
    expect(getScheduleSummary(day).completionRatio).toBe(1);
  });

  it('treats an all-skipped day as complete too', () => {
    let day = createScheduleDay('2026-03-15');
    for (const block of DEFAULT_SCHEDULE) day = skipBlock(day, block.id);

    expect(isDayComplete(day)).toBe(true);
    expect(getScheduleSummary(day).completionRatio).toBe(1);
  });

  it('walks the next pending block in order', () => {
    let day = createScheduleDay('2026-03-15');
    expect(getNextPendingBlock(day)?.id).toBe('reaction_time');

    day = completeBlock(day, 'reaction_time');
    expect(getNextPendingBlock(day)?.id).toBe('mathematics');

    day = completeAll('2026-03-15');
    expect(getNextPendingBlock(day)).toBeNull();
  });

  it('looks blocks up by id', () => {
    const day = createScheduleDay('2026-03-15');
    expect(getBlock(day, 'logic')?.minutes).toBe(4);
    expect(getBlock(day, 'nope')).toBeNull();
  });
});

describe('swapping and replacing', () => {
  it('reorders two blocks while preserving their statuses', () => {
    let day = completeBlock(createScheduleDay('2026-03-15'), 'mathematics');
    day = swapBlocks(day, 'mathematics', 'attention');

    expect(day.blocks.map((b) => b.id)).toEqual([
      'reaction_time',
      'attention',
      'memory',
      'logic',
      'spatial_reasoning',
      'mathematics',
    ]);
    // Status follows the block id, not the slot.
    expect(getBlockStatus(day, 'mathematics')).toBe('completed');
    expect(getBlockStatus(day, 'attention')).toBe('pending');
    expect(remainingMinutes(day)).toBe(16);
  });

  it('counts swaps per block', () => {
    let day = createScheduleDay('2026-03-15');
    day = swapBlocks(day, 'logic', 'memory');
    day = swapBlocks(day, 'logic', 'memory');

    expect(day.swapCounts['logic']).toBe(2);
    expect(day.swapCounts['memory']).toBe(2);
  });

  it('is a no-op for identical or unknown ids', () => {
    const day = createScheduleDay('2026-03-15');
    expect(swapBlocks(day, 'logic', 'logic')).toBe(day);
    expect(swapBlocks(day, 'logic', 'nope')).toBe(day);
  });

  it('does not mutate the original day', () => {
    const day = createScheduleDay('2026-03-15');
    const before = day.blocks.map((b) => b.id);
    swapBlocks(day, 'logic', 'attention');
    expect(day.blocks.map((b) => b.id)).toEqual(before);
  });

  it('replaces a block and drops its stale status', () => {
    let day = completeBlock(createScheduleDay('2026-03-15'), 'logic');
    day = replaceBlock(day, 'logic', {
      id: 'dual_n_back',
      label: 'Dual N-Back',
      minutes: 4,
      categoryId: 'memory',
      gameId: 'dual_n_back',
    });

    expect(getBlock(day, 'logic')).toBeNull();
    expect(getBlockStatus(day, 'dual_n_back')).toBe('pending');
    expect(getScheduleSummary(day).totalMinutes).toBe(20);
  });
});

describe('multi-day tracking', () => {
  it('merges days by date with later entries winning', () => {
    const a = createScheduleDay('2026-03-15');
    const b = completeBlock(a, 'logic');
    const c = createScheduleDay('2026-03-16');

    const merged = mergeScheduleDays([a, b, c]);
    expect(Object.keys(merged)).toEqual(['2026-03-15', '2026-03-16']);
    expect(getBlockStatus(merged['2026-03-15'] ?? a, 'logic')).toBe('completed');
  });

  it('counts consecutive completed days', () => {
    const days = [completeAll('2026-03-13'), completeAll('2026-03-14'), completeAll('2026-03-15')];
    expect(countCompletedStreak(days)).toBe(3);
  });

  it('breaks the streak on a gap', () => {
    const days = [completeAll('2026-03-13'), completeAll('2026-03-15')]; // 03-14 missing
    expect(countCompletedStreak(days)).toBe(1);
  });

  it('ignores incomplete days', () => {
    expect(countCompletedStreak([completeAll('2026-03-13'), createScheduleDay('2026-03-14')])).toBe(
      1,
    );
  });

  it('returns zero for no days', () => {
    expect(countCompletedStreak([])).toBe(0);
  });
});