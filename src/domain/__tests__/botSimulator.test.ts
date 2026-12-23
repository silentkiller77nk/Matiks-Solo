import { describe, expect, it } from 'vitest';

import {
  BOT_RATING_CAP,
  BOT_RATING_FLOOR,
  BOT_RATING_RATIO,
  IRT_SPREAD,
  LEVEL10_RATING,
  LEVEL1_RATING,
  MIN_BOT_LATENCY_MS,
  createBotProfile,
  ratingForLevel,
  simulateBotAnswer,
  simulateBotForMode,
  simulateBotSession,
  solveProbability,
} from '../botSimulator';
import { createRng } from '../prng';
import { buildDuelSession } from '../sessionBuilder';
import { createInitialAdaptiveProfile } from '../adaptive';
import { NUMERIC_INPUT_REGEX } from '../validator';
import { generateItemForSubType } from '../generators';
import type { GeneratedItem } from '../generators';

const EMPTY_STORE = {
  adaptive: createInitialAdaptiveProfile(),
  weakness: {},
} as const;

/** A batch of real items for the simulator to answer. */
function sampleItems(count: number, seed = 'bot-items'): readonly GeneratedItem[] {
  return buildDuelSession({
    gameId: 'mental_math_arena',
    mode: 'ranked_bot',
    storeState: EMPTY_STORE,
    roundCount: count,
    seed,
  }).items;
}

/**
 * Build a difficulty-spread batch straight from the generators.
 *
 * Used instead of the session builder so the test controls the level spread
 * exactly: a 4-sub-type game cannot offer 24 distinct (subType, level) pairs,
 * and the builder correctly degrades rather than duplicating.
 */
function itemsAcrossLevels(perLevel: number): GeneratedItem[] {
  const items: GeneratedItem[] = [];

  for (let level = 1; level <= 10; level += 1) {
    for (let i = 0; i < perLevel; i += 1) {
      items.push(
        generateItemForSubType(createRng(`spread:${level}:${i}`), 'chain_sum', {
          level,
          index: i,
        }),
      );
    }
  }

  return items;
}

describe('createBotProfile', () => {
  it('always marks the profile as a bot', () => {
    for (const seed of ['a', 'b', 1, 2.5, 'matiks']) {
      const bot = createBotProfile(1200, seed);
      expect(bot.isBot).toBe(true);
      expect(bot.id).toMatch(/^bot:/);
    }
  });

  it('defaults the rating to 0.95x the player rating', () => {
    expect(BOT_RATING_RATIO).toBe(0.95);

    expect(createBotProfile(1200, 'seed').rating).toBe(1140); // round(1200 * 0.95)
    expect(createBotProfile(2000, 'seed').rating).toBe(1900);
  });

  it('clamps the rating into [100, 3500]', () => {
    expect(BOT_RATING_FLOOR).toBe(100);
    expect(BOT_RATING_CAP).toBe(3500);

    expect(createBotProfile(0, 'seed').rating).toBe(BOT_RATING_FLOOR);
    expect(createBotProfile(50, 'seed').rating).toBe(BOT_RATING_FLOOR);
    expect(createBotProfile(99_999, 'seed').rating).toBe(BOT_RATING_CAP);
  });

  it('treats a non-finite player rating as the default', () => {
    expect(createBotProfile(Number.NaN, 'seed').rating).toBe(1140);
  });

  it('is deterministic for a given seed', () => {
    expect(createBotProfile(1500, 'same')).toEqual(createBotProfile(1500, 'same'));
  });

  it('varies the cosmetic name across seeds but not the rating', () => {
    const names = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const bot = createBotProfile(1200, `seed-${i}`);
      names.add(bot.name);
      expect(bot.rating).toBe(1140);
    }
    // With six names over 20 seeds, at least two must appear.
    expect(names.size).toBeGreaterThan(1);
  });
});

describe('difficulty model', () => {
  it('maps level 1 and level 10 onto the notional rating band', () => {
    expect(LEVEL1_RATING).toBe(900);
    expect(LEVEL10_RATING).toBe(2100);
    expect(ratingForLevel(1)).toBe(900);
    expect(ratingForLevel(10)).toBe(2100);
  });

  it('increases monotonically with level', () => {
    let previous = -1;
    for (let level = 1; level <= 10; level += 1) {
      const rating = ratingForLevel(level);
      expect(rating).toBeGreaterThan(previous);
      previous = rating;
    }
  });

  it('clamps out-of-range levels', () => {
    expect(ratingForLevel(0)).toBe(LEVEL1_RATING);
    expect(ratingForLevel(-5)).toBe(LEVEL1_RATING);
    expect(ratingForLevel(99)).toBe(LEVEL10_RATING);
    expect(ratingForLevel(Number.NaN)).toBe(LEVEL1_RATING);
  });

  it('gives a matched bot a 50% solve probability', () => {
    const item = sampleItems(1, 'matched')[0];
    if (!item) throw new Error('no item');

    // A bot rated exactly at the item's notional rating is a coin flip.
    expect(solveProbability(ratingForLevel(item.level), item)).toBeCloseTo(0.5, 10);
  });

  it('raises probability with rating advantage', () => {
    const item = sampleItems(1, 'advantage')[0];
    if (!item) throw new Error('no item');

    const itemRating = ratingForLevel(item.level);
    expect(solveProbability(itemRating + IRT_SPREAD, item)).toBeGreaterThan(0.5);
    expect(solveProbability(itemRating - IRT_SPREAD, item)).toBeLessThan(0.5);
  });

  it('stays inside [0, 1] for extreme gaps', () => {
    const item = sampleItems(1, 'extreme')[0];
    if (!item) throw new Error('no item');

    for (const rating of [-100_000, 0, 5000, 100_000, Number.MAX_SAFE_INTEGER]) {
      const p = solveProbability(rating, item);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(1);
    }
  });
});

describe('simulateBotAnswer', () => {
  const items = sampleItems(20, 'latency-items');

  it('never answers faster than the human floor', () => {
    const rng = createRng('latency-floor');
    for (const item of items) {
      for (let i = 0; i < 20; i += 1) {
        const answer = simulateBotAnswer(item, 1200, rng);
        // A timeout reports the deadline itself, which is always >= the floor.
        expect(answer.latencyMs).toBeGreaterThanOrEqual(MIN_BOT_LATENCY_MS);
      }
    }
  });

  it('never exceeds the item time limit', () => {
    const rng = createRng('latency-cap');
    for (const item of items) {
      for (let i = 0; i < 20; i += 1) {
        const answer = simulateBotAnswer(item, 1200, rng);
        expect(answer.latencyMs).toBeLessThanOrEqual(item.timeLimitMs);
      }
    }
  });

  it('produces finite, positive latencies', () => {
    const rng = createRng('latency-finite');
    for (const item of items) {
      const answer = simulateBotAnswer(item, 1500, rng);
      expect(Number.isFinite(answer.latencyMs)).toBe(true);
      expect(answer.latencyMs).toBeGreaterThan(0);
    }
  });

  it('returns the exact answer when correct', () => {
    const rng = createRng('correct-answer');
    let sawCorrect = false;

    for (const item of items) {
      for (let i = 0; i < 30; i += 1) {
        const answer = simulateBotAnswer(item, 3000, rng); // very strong bot
        if (!answer.correct) continue;
        sawCorrect = true;
        expect(answer.answer).toBe(item.answer);
      }
    }

    expect(sawCorrect).toBe(true);
  });

  it('emits a plausible, validator-compatible wrong answer', () => {
    const rng = createRng('wrong-answer');
    let sawWrong = false;

    for (const item of items) {
      for (let i = 0; i < 30; i += 1) {
        const answer = simulateBotAnswer(item, 100, rng); // very weak bot
        if (answer.correct) continue;
        sawWrong = true;

        if (item.inputKind === 'choice') {
          // A wrong choice is still one of the offered options (or a timeout).
          expect(item.choices).toContain(answer.answer);
          expect(answer.answer).not.toBe(item.answer);
        } else if (answer.answer !== '') {
          expect(NUMERIC_INPUT_REGEX.test(answer.answer)).toBe(true);
          expect(answer.answer).not.toBe(item.answer);
        }
      }
    }

    expect(sawWrong).toBe(true);
  });

  it('is deterministic for a given seed', () => {
    const item = items[0];
    if (!item) throw new Error('no item');

    expect(simulateBotAnswer(item, 1200, createRng('same'))).toEqual(
      simulateBotAnswer(item, 1200, createRng('same')),
    );
  });
});

describe('bot skill scales with rating', () => {
  it('a higher-rated bot outperforms a lower-rated one over 200+ items', () => {
    // 240 items: 24 per level across levels 1..10.
    const items = itemsAcrossLevels(24);
    expect(items.length).toBeGreaterThanOrEqual(200);

    const strong = simulateBotSession(items, 2000, 'strong');
    const weak = simulateBotSession(items, 1000, 'weak');

    const strongRate = strong.filter((a) => a.correct).length / items.length;
    const weakRate = weak.filter((a) => a.correct).length / items.length;

    expect(strongRate).toBeGreaterThan(weakRate);
    // The gap should be substantial, not noise.
    expect(strongRate - weakRate).toBeGreaterThan(0.15);
  });

  it('solves harder items less often than easier ones', () => {
    const items = itemsAcrossLevels(20);

    const easy = items.filter((i) => i.level <= 3);
    const hard = items.filter((i) => i.level >= 8);

    const answers = simulateBotSession(items, 1400, 'spread');

    const easyRate =
      answers
        .filter((_, index) => (items[index]?.level ?? 0) <= 3)
        .filter((a) => a.correct).length / easy.length;

    const hardRate =
      answers
        .filter((_, index) => (items[index]?.level ?? 0) >= 8)
        .filter((a) => a.correct).length / hard.length;

    expect(easyRate).toBeGreaterThan(hardRate);
  });

  it('keeps a matched bot contested rather than dominant', () => {
    const items = sampleItems(60, 'contested');

    const answers = simulateBotSession(items, 1200, 'contested');
    const rate = answers.filter((a) => a.correct).length / answers.length;

    // A roughly matched bot should land near the middle, not at an extreme.
    expect(rate).toBeGreaterThan(0.2);
    expect(rate).toBeLessThan(0.85);
  });
});

describe('simulateBotForMode', () => {
  it('makes practice bots weaker than ranked bots', () => {
    const items = sampleItems(40, 'mode-compare');

    const practice = simulateBotForMode(items, 1200, 'practice_bot', 'mode');
    const ranked = simulateBotForMode(items, 1200, 'ranked_bot', 'mode');

    // Same profile seed => same base rating; practice applies a 0.85 factor.
    expect(practice.bot.rating).toBe(ranked.bot.rating);

    const practiceRate = practice.answers.filter((a) => a.correct).length;
    const rankedRate = ranked.answers.filter((a) => a.correct).length;

    expect(practiceRate).toBeLessThanOrEqual(rankedRate);
  });

  it('returns a bot profile flagged as a bot', () => {
    const { bot } = simulateBotForMode(sampleItems(5, 'profile'), 1400, 'ranked_bot', 'p');
    expect(bot.isBot).toBe(true);
    expect(bot.rating).toBe(1330);
  });

  it('is deterministic for a given seed', () => {
    const items = sampleItems(10, 'determinism');

    const a = simulateBotForMode(items, 1200, 'ranked_bot', 'same');
    const b = simulateBotForMode(items, 1200, 'ranked_bot', 'same');

    expect(a.answers).toEqual(b.answers);
    expect(a.bot).toEqual(b.bot);
  });
});