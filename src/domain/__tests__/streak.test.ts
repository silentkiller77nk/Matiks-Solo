import { describe, expect, it } from 'vitest';

import {
  REPAIR_PI_PER_STREAK_DAY,
  REPAIR_WINDOW_MS,
  SHIELD_CAP,
  applyTrainingDay,
  createInitialStreakState,
  daysBetween,
  gapBranch,
  grantShield,
  isRepairOfferActive,
  isValidDateKey,
  parseDateKey,
  repairCostForStreak,
  repairStreak,
  toLocalDateKey,
} from '../streak';

const NOW = '2026-03-15T09:00:00.000Z';

describe('date helpers', () => {
  it('formats a local YYYY-MM-DD key', () => {
    expect(toLocalDateKey(new Date(2026, 2, 15))).toBe('2026-03-15');
    expect(toLocalDateKey(new Date(2026, 0, 1))).toBe('2026-01-01');
  });

  it('parses date keys back into local dates', () => {
    const parsed = parseDateKey('2026-03-15');
    expect(parsed.getFullYear()).toBe(2026);
    expect(parsed.getMonth()).toBe(2);
    expect(parsed.getDate()).toBe(15);
  });

  it('rejects impossible and malformed keys', () => {
    expect(isValidDateKey('2026-02-30')).toBe(false);
    expect(isValidDateKey('2026-13-01')).toBe(false);
    expect(isValidDateKey('15-03-2026')).toBe(false);
    expect(isValidDateKey('not-a-date')).toBe(false);
    expect(isValidDateKey('2026-03-15')).toBe(true);
    // 2024 is a leap year.
    expect(isValidDateKey('2024-02-29')).toBe(true);
    expect(isValidDateKey('2023-02-29')).toBe(false);
  });

  it('counts whole calendar days across month boundaries', () => {
    expect(daysBetween('2026-03-31', '2026-04-01')).toBe(1);
    expect(daysBetween('2026-01-31', '2026-02-01')).toBe(1);
    expect(daysBetween('2026-03-01', '2026-04-01')).toBe(31);
    expect(daysBetween('2026-03-15', '2026-03-15')).toBe(0);
    expect(daysBetween('2026-03-16', '2026-03-15')).toBe(-1);
  });

  it('classifies each gap branch', () => {
    expect(gapBranch(0)).toBe('noop');
    expect(gapBranch(-2)).toBe('noop');
    expect(gapBranch(1)).toBe('consecutive');
    expect(gapBranch(2)).toBe('grace');
    expect(gapBranch(3)).toBe('broken');
    expect(gapBranch(400)).toBe('broken');
  });
});

describe('initial state', () => {
  it('starts empty', () => {
    const state = createInitialStreakState();
    expect(state.current).toBe(0);
    expect(state.best).toBe(0);
    expect(state.lastActiveDate).toBeNull();
    expect(state.shields).toBe(0);
    expect(state.repairOffer).toBeNull();
  });
});

describe('applyTrainingDay — gap branches', () => {
  it('starts a streak on the first ever session', () => {
    const result = applyTrainingDay(createInitialStreakState(), '2026-03-15', NOW);
    expect(result.outcome).toBe('started');
    expect(result.state.current).toBe(1);
    expect(result.state.best).toBe(1);
    expect(result.state.lastActiveDate).toBe('2026-03-15');
  });

  it('gap 0 — no change', () => {
    const seeded = {
      ...createInitialStreakState(),
      current: 7,
      best: 7,
      lastActiveDate: '2026-03-15',
    };
    const result = applyTrainingDay(seeded, '2026-03-15', NOW);

    expect(result.outcome).toBe('noop');
    expect(result.state).toBe(seeded);
    expect(result.state.current).toBe(7);
  });

  it('gap 1 — increments by one', () => {
    const seeded = {
      ...createInitialStreakState(),
      current: 7,
      best: 7,
      lastActiveDate: '2026-03-15',
    };
    const result = applyTrainingDay(seeded, '2026-03-16', NOW);

    expect(result.outcome).toBe('advanced');
    expect(result.gap).toBe(1);
    expect(result.state.current).toBe(8);
    expect(result.state.best).toBe(8);
  });

  it('gap 2 with a shield — consumes it and keeps the streak alive', () => {
    const seeded = {
      ...createInitialStreakState(),
      current: 9,
      best: 9,
      lastActiveDate: '2026-03-15',
      shields: 1,
    };
    const result = applyTrainingDay(seeded, '2026-03-17', NOW);

    expect(result.outcome).toBe('shielded');
    expect(result.gap).toBe(2);
    expect(result.state.shields).toBe(0);
    expect(result.state.current).toBe(10);
    expect(result.state.repairOffer).toBeNull();
  });

  it('gap 2 without a shield — breaks and opens a repair offer', () => {
    const seeded = {
      ...createInitialStreakState(),
      current: 9,
      best: 9,
      lastActiveDate: '2026-03-15',
    };
    const result = applyTrainingDay(seeded, '2026-03-17', NOW);

    expect(result.outcome).toBe('broken');
    expect(result.state.current).toBe(1);
    expect(result.state.best).toBe(9);
    expect(result.state.repairOffer).not.toBeNull();
    expect(result.state.repairOffer?.restoreStreak).toBe(9);
    expect(result.state.repairOffer?.cost).toBe(900); // 100 * min(9, 10)
    expect(result.state.repairOffer?.expiresAt).toBe(
      new Date(new Date(NOW).getTime() + REPAIR_WINDOW_MS).toISOString(),
    );
  });

  it('gap >= 3 — hard reset with no repair offer', () => {
    const seeded = {
      ...createInitialStreakState(),
      current: 12,
      best: 12,
      lastActiveDate: '2026-03-15',
    };
    const result = applyTrainingDay(seeded, '2026-03-18', NOW);

    expect(result.outcome).toBe('broken');
    expect(result.gap).toBe(3);
    expect(result.state.current).toBe(1);
    expect(result.state.best).toBe(12);
    expect(result.state.repairOffer).toBeNull();
  });

  it('never lets best fall behind current', () => {
    let state = createInitialStreakState();
    for (let i = 0; i < 10; i += 1) {
      const date = new Date(2026, 2, 1 + i);
      state = applyTrainingDay(state, toLocalDateKey(date), NOW).state;
    }
    expect(state.current).toBe(10);
    expect(state.best).toBe(10);
  });
});

describe('shields', () => {
  it('caps at 1', () => {
    expect(SHIELD_CAP).toBe(1);
    let state = createInitialStreakState();
    state = grantShield(state);
    state = grantShield(state);
    state = grantShield(state, 5);
    expect(state.shields).toBe(1);
  });

  it('ignores non-positive grants', () => {
    expect(grantShield(createInitialStreakState(), 0).shields).toBe(0);
  });
});

describe('repair cost', () => {
  it('is 100 * min(prevStreak, 10)', () => {
    expect(REPAIR_PI_PER_STREAK_DAY).toBe(100);
    expect(repairCostForStreak(1)).toBe(100);
    expect(repairCostForStreak(5)).toBe(500);
    expect(repairCostForStreak(10)).toBe(1000);
    expect(repairCostForStreak(11)).toBe(1000);
    expect(repairCostForStreak(500)).toBe(1000);
  });

  it('is free for a zero-length streak', () => {
    expect(repairCostForStreak(0)).toBe(0);
    expect(repairCostForStreak(-3)).toBe(0);
  });
});

describe('repairStreak', () => {
  const broken = (() => {
    const seeded = {
      ...createInitialStreakState(),
      current: 6,
      best: 6,
      lastActiveDate: '2026-03-15',
    };
    return applyTrainingDay(seeded, '2026-03-17', NOW).state;
  })();

  it('restores the streak and spends Pi inside the window', () => {
    const withinWindow = new Date(new Date(NOW).getTime() + 60_000).toISOString();
    const result = repairStreak(broken, 5000, withinWindow);

    expect(result.piSpent).toBe(600); // 100 * min(6, 10)
    expect(result.state.current).toBe(6);
    expect(result.state.repairOffer).toBeNull();
    expect(result.state.best).toBe(6);
  });

  it('refuses when the balance is insufficient', () => {
    const result = repairStreak(broken, 100, NOW);
    expect(result.piSpent).toBe(0);
    expect(result.state.current).toBe(1);
    expect(result.state.repairOffer).not.toBeNull();
  });

  it('refuses once the 24h window has passed', () => {
    expect(isRepairOfferActive(broken, NOW)).toBe(true);

    const afterWindow = new Date(
      new Date(NOW).getTime() + REPAIR_WINDOW_MS + 1000,
    ).toISOString();
    expect(isRepairOfferActive(broken, afterWindow)).toBe(false);

    const result = repairStreak(broken, 99_999, afterWindow);
    expect(result.piSpent).toBe(0);
    expect(result.state.current).toBe(1);
  });

  it('is a no-op when there is no offer', () => {
    const result = repairStreak(createInitialStreakState(), 9999, NOW);
    expect(result.piSpent).toBe(0);
    expect(result.state.current).toBe(0);
  });
});