import { describe, expect, it } from 'vitest';

import {
  MAX_LEVEL,
  STREAK_XP_CAP,
  STREAK_XP_PER_DAY,
  XP_AWARDS,
  applyAwards,
  didLevelUp,
  getLevelProgress,
  levelForXp,
  streakXp,
  xpForAward,
  xpForLevel,
  xpToNextLevel,
} from '../xp';

describe('xpForLevel', () => {
  it('matches round(100 * n^1.5)', () => {
    expect(xpForLevel(1)).toBe(100);
    expect(xpForLevel(2)).toBe(283); // round(100 * 2.8284)
    expect(xpForLevel(3)).toBe(520); // round(100 * 5.1962)
    expect(xpForLevel(10)).toBe(3162); // round(100 * 31.6228)
  });

  it('is zero or negative-safe at level 0', () => {
    expect(xpForLevel(0)).toBe(0);
    expect(xpForLevel(-5)).toBe(0);
  });

  it('is strictly increasing', () => {
    let previous = -1;
    for (let level = 1; level <= MAX_LEVEL; level += 1) {
      const value = xpForLevel(level);
      expect(value).toBeGreaterThan(previous);
      previous = value;
    }
  });

  it('treats non-finite input as zero', () => {
    expect(xpForLevel(Number.NaN)).toBe(0);
    expect(xpForLevel(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('levelForXp — inverse round-trip', () => {
  it('recovers the exact level for every threshold', () => {
    for (let level = 1; level <= MAX_LEVEL; level += 1) {
      expect(levelForXp(xpForLevel(level))).toBe(level);
    }
  });

  it('maps sub-threshold XP down to the lower level', () => {
    expect(levelForXp(0)).toBe(0);
    expect(levelForXp(99)).toBe(0);
    expect(levelForXp(100)).toBe(1);
    expect(levelForXp(282)).toBe(1);
    expect(levelForXp(283)).toBe(2);
    expect(levelForXp(519)).toBe(2);
    expect(levelForXp(520)).toBe(3);
  });

  it('round-trips through an arbitrary XP total', () => {
    // Any XP value lands on the level whose threshold it crosses.
    for (const xp of [0, 1, 50, 999, 5000, 25_000, 100_000]) {
      const level = levelForXp(xp);
      expect(levelForXp(xpForLevel(level))).toBe(level);
      expect(xp).toBeGreaterThanOrEqual(xpForLevel(level));
    }
  });

  it('handles negative and non-finite input', () => {
    expect(levelForXp(-100)).toBe(0);
    expect(levelForXp(Number.NaN)).toBe(0);
  });
});

describe('xpToNextLevel / getLevelProgress', () => {
  it('reports the gap to the next threshold', () => {
    expect(xpToNextLevel(0)).toBe(100);
    expect(xpToNextLevel(100)).toBe(183); // 283 - 100
    expect(xpToNextLevel(283)).toBe(237); // 520 - 283
  });

  it('returns 0 at max level', () => {
    expect(xpToNextLevel(xpForLevel(MAX_LEVEL) + 5000)).toBe(0);
  });

  it('computes a bounded progress ratio', () => {
    const atFloor = getLevelProgress(100);
    expect(atFloor.level).toBe(1);
    expect(atFloor.xpIntoLevel).toBe(0);
    expect(atFloor.ratio).toBe(0);

    const midway = getLevelProgress(100 + Math.floor((xpForLevel(2) - xpForLevel(1)) / 2));
    expect(midway.ratio).toBeGreaterThan(0.4);
    expect(midway.ratio).toBeLessThanOrEqual(1);

    expect(getLevelProgress(xpForLevel(MAX_LEVEL) + 9999).isMaxLevel).toBe(true);
  });
});

describe('award values', () => {
  it('uses the documented awards', () => {
    expect(XP_AWARDS.win).toBe(30);
    expect(XP_AWARDS.loss).toBe(10);
    expect(XP_AWARDS.correct).toBe(2);
    expect(XP_AWARDS.daily).toBe(50);
  });

  it('resolves awards by kind', () => {
    expect(xpForAward('win')).toBe(30);
    expect(xpForAward('correct')).toBe(2);
  });

  it('computes min(20 * streak, 400)', () => {
    expect(streakXp(0)).toBe(0);
    expect(streakXp(1)).toBe(20);
    expect(streakXp(5)).toBe(100);
    expect(streakXp(20)).toBe(400);
    expect(streakXp(21)).toBe(STREAK_XP_CAP);
    expect(streakXp(500)).toBe(STREAK_XP_CAP);
    expect(STREAK_XP_PER_DAY).toBe(20);
  });

  it('never returns a negative streak bonus', () => {
    expect(streakXp(-3)).toBe(0);
    expect(streakXp(Number.NaN)).toBe(0);
  });
});

describe('applyAwards', () => {
  it('sums plain awards', () => {
    expect(applyAwards(0, ['win', 'correct', 'correct'])).toBe(34); // 30 + 2 + 2
  });

  it('includes streak bonuses', () => {
    const total = applyAwards(0, [
      { kind: 'streak', streak: 10 },
      'daily',
    ]);
    expect(total).toBe(200 + 50);
  });

  it('adds onto an existing total', () => {
    expect(applyAwards(1000, ['win'])).toBe(1030);
  });

  it('never goes below zero', () => {
    expect(applyAwards(-500, ['win'])).toBe(30);
    expect(applyAwards(Number.NaN, ['win'])).toBe(30);
  });

  it('detects level ups', () => {
    expect(didLevelUp(0, 100)).toBe(true);
    expect(didLevelUp(0, 99)).toBe(false);
    expect(didLevelUp(283, 282)).toBe(false);
  });
});