import { describe, expect, it } from 'vitest';

import {
  DEFAULT_RATING,
  K_ESTABLISHED,
  K_LOW_RATED,
  K_NEW_PLAYER,
  MAX_DELTA,
  MIN_DELTA,
  RATING_CAP,
  RATING_FLOOR,
  applyMatchToRatings,
  applyMatchesToRatings,
  calculateElo,
  clampDelta,
  clampRating,
  createInitialRatingTable,
  expectedScore,
  formatElo,
  getKFactor,
  getRatingEntry,
  ratingTablesEqual,
} from '../elo';
import { CATEGORY_IDS } from '../types';

describe('elo constants', () => {
  it('defaults to 1200 with a [100, 3500] range', () => {
    expect(DEFAULT_RATING).toBe(1200);
    expect(RATING_FLOOR).toBe(100);
    expect(RATING_CAP).toBe(3500);
  });

  it('clamps deltas to [-40, 40]', () => {
    expect(MIN_DELTA).toBe(-40);
    expect(MAX_DELTA).toBe(40);
  });
});

describe('expectedScore', () => {
  it('is 0.5 for equal ratings', () => {
    expect(expectedScore(1200, 1200)).toBeCloseTo(0.5, 10);
  });

  it('favourites the higher-rated player', () => {
    expect(expectedScore(1400, 1200)).toBeGreaterThan(0.5);
    expect(expectedScore(1200, 1400)).toBeLessThan(0.5);
  });

  it('is symmetric around equal ratings', () => {
    expect(expectedScore(1500, 1300) + expectedScore(1300, 1500)).toBeCloseTo(1, 10);
  });

  it('matches the reference formula', () => {
    // 1 / (1 + 10^((1400-1200)/400)) = 1 / (1 + 10^0.5)
    const expected = 1 / (1 + 10 ** 0.5);
    expect(expectedScore(1200, 1400)).toBeCloseTo(expected, 12);
  });
});

describe('getKFactor', () => {
  it('uses K=40 for players with fewer than 10 games', () => {
    expect(getKFactor(0, 1200)).toBe(K_NEW_PLAYER);
    expect(getKFactor(9, 2000)).toBe(K_NEW_PLAYER);
  });

  it('uses K=24 below a 1200 rating', () => {
    expect(getKFactor(10, 1199)).toBe(K_LOW_RATED);
    expect(getKFactor(50, 1000)).toBe(K_LOW_RATED);
  });

  it('uses K=16 once established at or above 1200', () => {
    expect(getKFactor(10, 1200)).toBe(K_ESTABLISHED);
    expect(getKFactor(500, 2400)).toBe(K_ESTABLISHED);
  });

  it('returns 0 ONLY for practice_bot', () => {
    expect(getKFactor(0, 1200, 'practice_bot')).toBe(0);
    expect(getKFactor(9, 1100, 'practice_bot')).toBe(0);
    expect(getKFactor(500, 2400, 'practice_bot')).toBe(0);

    // Every other ranked configuration stays non-zero.
    expect(getKFactor(0, 1200, 'ranked')).not.toBe(0);
    expect(getKFactor(50, 1100, 'ranked')).not.toBe(0);
    expect(getKFactor(50, 1500, 'ranked')).not.toBe(0);
  });
});

describe('clamping', () => {
  it('clamps ratings into [100, 3500]', () => {
    expect(clampRating(50)).toBe(RATING_FLOOR);
    expect(clampRating(5000)).toBe(RATING_CAP);
    expect(clampRating(1234)).toBe(1234);
  });

  it('treats non-finite ratings as the default', () => {
    expect(clampRating(Number.NaN)).toBe(DEFAULT_RATING);
    expect(clampRating(Number.POSITIVE_INFINITY)).toBe(DEFAULT_RATING);
  });

  it('clamps deltas into [-40, 40]', () => {
    expect(clampDelta(-500)).toBe(-40);
    expect(clampDelta(500)).toBe(40);
    expect(clampDelta(12.4)).toBeCloseTo(12.4, 10);
    expect(clampDelta(Number.NaN)).toBe(0);
  });
});

describe('formatElo', () => {
  it('rounds unrounded ratings to whole display points', () => {
    expect(formatElo(1176.580052853127)).toBe('1177');
    expect(formatElo(1200)).toBe('1200');
    expect(formatElo(-12.6)).toBe('-13');
  });
});

describe('calculateElo', () => {
  it('awards points for a win against a stronger opponent', () => {
    const result = calculateElo({
      playerRating: 1200,
      opponentRating: 1400,
      outcome: 'win',
      gamesPlayed: 0,
    });

    expect(result.k).toBe(K_NEW_PLAYER);
    expect(result.expected).toBeCloseTo(1 / (1 + 10 ** 0.5), 10);
    expect(result.delta).toBeGreaterThan(0);
    expect(result.ratingAfter).toBe(result.ratingBefore + result.delta);
  });

  it('deducts points for a loss', () => {
    const result = calculateElo({
      playerRating: 1200,
      opponentRating: 1200,
      outcome: 'loss',
      gamesPlayed: 100,
    });

    expect(result.k).toBe(K_ESTABLISHED);
    expect(result.delta).toBeLessThan(0);
  });

  it('is a zero move for a draw at equal ratings', () => {
    const result = calculateElo({
      playerRating: 1200,
      opponentRating: 1200,
      outcome: 'draw',
      gamesPlayed: 100,
    });
    expect(result.delta).toBe(0);
  });

  it('never exceeds the +/-40 bound even with a huge rating gap', () => {
    const win = calculateElo({
      playerRating: 100,
      opponentRating: 3500,
      outcome: 'win',
      gamesPlayed: 0,
    });
    expect(win.delta).toBeLessThanOrEqual(MAX_DELTA);

    const loss = calculateElo({
      playerRating: 3500,
      opponentRating: 100,
      outcome: 'loss',
      gamesPlayed: 0,
    });
    expect(loss.delta).toBeGreaterThanOrEqual(MIN_DELTA);
  });

  it('floors and caps the resulting rating', () => {
    const floored = calculateElo({
      playerRating: RATING_FLOOR,
      opponentRating: 3000,
      outcome: 'loss',
      gamesPlayed: 100,
    });
    expect(floored.ratingAfter).toBe(RATING_FLOOR);

    const capped = calculateElo({
      playerRating: RATING_CAP,
      opponentRating: 100,
      outcome: 'win',
      gamesPlayed: 100,
    });
    expect(capped.ratingAfter).toBe(RATING_CAP);
  });

  it('applies zero delta in practice_bot mode', () => {
    const result = calculateElo({
      playerRating: 1200,
      opponentRating: 1600,
      outcome: 'win',
      gamesPlayed: 0,
      mode: 'practice_bot',
    });

    expect(result.k).toBe(0);
    expect(result.rawDelta).toBe(0);
    expect(result.delta).toBe(0);
    expect(result.ratingAfter).toBe(1200);
  });
});

describe('applyMatchToRatings — strict per-category isolation', () => {
  it('starts every category at the default rating', () => {
    const table = createInitialRatingTable();
    for (const id of CATEGORY_IDS) {
      expect(getRatingEntry(table, id).rating).toBe(DEFAULT_RATING);
      expect(getRatingEntry(table, id).gamesPlayed).toBe(0);
    }
  });

  it('moves only the targeted category', () => {
    const before = createInitialRatingTable();
    const after = applyMatchToRatings(before, {
      categoryId: 'mathematics',
      opponentRating: 1400,
      outcome: 'win',
    });

    expect(after.mathematics.rating).not.toBe(before.mathematics.rating);
    expect(after.mathematics.gamesPlayed).toBe(1);

    for (const id of CATEGORY_IDS) {
      if (id === 'mathematics') continue;
      expect(after[id].rating).toBe(before[id].rating);
      expect(after[id].gamesPlayed).toBe(before[id].gamesPlayed);
    }
  });

  it('does not mutate the input table', () => {
    const before = createInitialRatingTable();
    const snapshot = JSON.parse(JSON.stringify(before)) as unknown;

    applyMatchToRatings(before, {
      categoryId: 'logic',
      opponentRating: 1300,
      outcome: 'loss',
    });

    expect(before).toEqual(snapshot);
  });

  it('composes repeated matches in the same category', () => {
    let table = createInitialRatingTable();

    for (let i = 0; i < 12; i += 1) {
      table = applyMatchToRatings(table, {
        categoryId: 'memory',
        opponentRating: 1200,
        outcome: 'win',
      });
    }

    expect(table.memory.gamesPlayed).toBe(12);
    expect(table.memory.rating).toBeGreaterThan(DEFAULT_RATING);
    expect(ratingTablesEqual(table, createInitialRatingTable())).toBe(false);
  });

  it('leaves practice_bot matches rating-neutral but still counts the game', () => {
    const table = applyMatchToRatings(createInitialRatingTable(), {
      categoryId: 'speed',
      opponentRating: 2000,
      outcome: 'win',
      mode: 'practice_bot',
    });

    expect(table.speed.rating).toBe(DEFAULT_RATING);
    expect(table.speed.gamesPlayed).toBe(1);
  });

  it('keeps an unrelated category byte-identical across a batch', () => {
    const before = createInitialRatingTable();
    const untouched = JSON.parse(JSON.stringify(before.logic)) as unknown;

    const after = applyMatchesToRatings(before, [
      { categoryId: 'attention', opponentRating: 1250, outcome: 'win' },
      { categoryId: 'speed', opponentRating: 1250, outcome: 'loss' },
      { categoryId: 'puzzle', opponentRating: 1250, outcome: 'draw' },
    ]);

    expect(after.logic).toEqual(untouched);
    expect(after.attention.gamesPlayed).toBe(1);
    expect(after.speed.gamesPlayed).toBe(1);
    expect(after.puzzle.gamesPlayed).toBe(1);
  });
});