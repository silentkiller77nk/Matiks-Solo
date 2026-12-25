/**
 * Matiks Solo — Bot simulator.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Stands in for an opponent in `practice_bot` and `ranked_bot` duels. Solve
 * probability follows an IRT-style logistic curve in (bot rating − item
 * difficulty), so a matched bot wins roughly half the time — which is what
 * makes duels feel contested rather than scripted.
 */

import { createRng } from './prng';
import type { Rng } from './prng';
import type { GeneratedItem } from './generators';
import { MAX_DIFFICULTY_LEVEL, MIN_DIFFICULTY_LEVEL } from './types';
import type { GameMode } from './types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Bot rating defaults to this fraction of the player's rating. */
export const BOT_RATING_RATIO = 0.95;

/** Bot ratings are clamped to the same range as human ratings. */
export const BOT_RATING_FLOOR = 100;
export const BOT_RATING_CAP = 3500;

/** A bot never answers faster than this — human motor floor. */
export const MIN_BOT_LATENCY_MS = 350;

/** Logistic spread: rating gap per e-fold change in odds. */
export const IRT_SPREAD = 400;

/** Notional ratings for difficulty level 1 and level 10. */
export const LEVEL1_RATING = 900;
export const LEVEL10_RATING = 2100;

/* ------------------------------------------------------------------ */
/* Bot profile                                                         */
/* ------------------------------------------------------------------ */

export interface BotProfile {
  readonly id: string;
  /** Always true — this is what marks a profile as synthetic. */
  readonly isBot: true;
  readonly rating: number;
  /** Seed the profile was derived from, for reproducibility. */
  readonly seed: number | string;
  /** Flavour label surfaced in the UI ("Rival", "Coach", ...). */
  readonly name: string;
}

const BOT_NAMES = ['Rival', 'Coach', 'Spar', 'Echo', 'Nova', 'Quill'] as const;

/**
 * Create a bot profile for a player of `playerRating`.
 *
 * Rating defaults to `0.95 × playerRating`, clamped to [100, 3500]. The seed
 * only affects the cosmetic name and id suffix — the rating is fully
 * determined by `playerRating`, so duels stay fair and reproducible.
 */
export function createBotProfile(playerRating: number, seed: number | string): BotProfile {
  const safeRating = Number.isFinite(playerRating) ? playerRating : 1200;

  const rating = Math.min(
    BOT_RATING_CAP,
    Math.max(BOT_RATING_FLOOR, Math.round(safeRating * BOT_RATING_RATIO)),
  );

  // Deterministic cosmetic identity from the seed.
  const rng = createRng(`bot:${String(seed)}`);
  const name = rng.pick([...BOT_NAMES]);
  const suffix = rng.int(100, 999);

  return {
    id: `bot:${name.toLowerCase()}:${suffix}`,
    isBot: true,
    rating,
    seed,
    name,
  };
}

/* ------------------------------------------------------------------ */
/* Difficulty model                                                    */
/* ------------------------------------------------------------------ */

/**
 * Map an item difficulty level (1–10) onto a notional rating.
 * Level 1 ≈ 900, level 10 ≈ 2100, interpolated linearly.
 */
export function ratingForLevel(level: number): number {
  const clamped = Math.min(
    MAX_DIFFICULTY_LEVEL,
    Math.max(MIN_DIFFICULTY_LEVEL, Number.isFinite(level) ? level : MIN_DIFFICULTY_LEVEL),
  );
  const t = (clamped - MIN_DIFFICULTY_LEVEL) / (MAX_DIFFICULTY_LEVEL - MIN_DIFFICULTY_LEVEL);
  return LEVEL1_RATING + t * (LEVEL10_RATING - LEVEL1_RATING);
}

/**
 * Probability the bot answers correctly, IRT-style.
 *
 *   p = 1 / (1 + exp(-(botRating - itemRating) / spread))
 *
 * At a matched rating p = 0.5; a 400-point advantage roughly doubles the odds.
 */
export function solveProbability(botRating: number, item: GeneratedItem): number {
  const itemRating = ratingForLevel(item.level);
  const exponent = -(botRating - itemRating) / IRT_SPREAD;

  // Guard against overflow on extreme gaps.
  if (exponent > 40) return 1;
  if (exponent < -40) return 0;

  return 1 / (1 + Math.exp(exponent));
}

/* ------------------------------------------------------------------ */
/* Answer simulation                                                   */
/* ------------------------------------------------------------------ */

export interface BotAnswer {
  readonly correct: boolean;
  /** The answer the bot submits — correct, or a plausible wrong one. */
  readonly answer: string;
  readonly latencyMs: number;
}

/** Largest magnitude the validator accepts. */
const MAX_MAGNITUDE = 10 ** 7 - 1;

/**
 * Plausible wrong answer for a numeric/sequence item.
 *
 * Uses the same error shapes a real player makes: off-by-one, off-by-ten,
 * a sign slip, or a near-miss. Always kept inside the validator's
 * `^-?\d{1,7}$` budget and never equal to the correct answer.
 */
function wrongNumericAnswer(correct: string, allowNegative: boolean, rng: Rng): string {
  const value = Number.parseInt(correct, 10);
  if (!Number.isFinite(value)) return correct;

  const candidates: number[] = [];

  switch (rng.int(0, 3)) {
    case 0:
      candidates.push(value + 1, value - 1);
      break;
    case 1:
      candidates.push(value + 10, value - 10);
      break;
    case 2:
      // Sign slip — only legal when negatives are allowed.
      if (allowNegative) candidates.push(-value);
      else candidates.push(value + 1);
      break;
    default:
      candidates.push(value + (rng.chance(0.5) ? 2 : -2));
      break;
  }

  for (const candidate of candidates) {
    if (!Number.isFinite(candidate)) continue;
    if (candidate === value) continue;
    if (!allowNegative && candidate < 0) continue;
    if (Math.abs(candidate) > MAX_MAGNITUDE) continue;

    const text = String(candidate === 0 ? 0 : candidate);
    // Sequence answers must stay pure digits (no sign, no separators).
    if (!allowNegative && !/^\d{1,7}$/.test(text)) continue;
    if (/^-?\d{1,7}$/.test(text)) return text;
  }

  // Deterministic fallback that is always valid.
  const fallback = allowNegative ? value + 1 : Math.max(0, value + 1);
  return String(Math.min(MAX_MAGNITUDE, fallback));
}

/** Plausible wrong choice: any option except the correct one. */
function wrongChoiceAnswer(item: GeneratedItem, rng: Rng): string {
  const choices = item.choices ?? [];
  const distractors = choices.filter((c) => c !== item.answer);
  if (distractors.length === 0) return item.answer;
  return rng.pick(distractors);
}

/**
 * Simulate the bot's answer to one item.
 *
 * Latency is drawn around the item's target, scaled by how hard the item is
 * for this bot, then clamped to [350ms, timeLimitMs]. If the bot's natural
 * pace would overrun the deadline it times out and is scored incorrect,
 * rather than being allowed to run past the round.
 */
export function simulateBotAnswer(
  item: GeneratedItem,
  botRating: number,
  rng: Rng,
): BotAnswer {
  const probability = solveProbability(botRating, item);

  // Harder items (relative to the bot) take longer.
  const itemRating = ratingForLevel(item.level);
  const difficultyFactor = Math.max(0.6, 1 + (itemRating - botRating) / 2000);

  const naturalLatency = item.targetLatencyMs * difficultyFactor * rng.float(0.75, 1.35);

  // Overrun the deadline -> timeout, scored as incorrect with no answer.
  if (naturalLatency > item.timeLimitMs) {
    return { correct: false, answer: '', latencyMs: item.timeLimitMs };
  }

  const latencyMs = Math.min(
    item.timeLimitMs,
    Math.max(MIN_BOT_LATENCY_MS, Math.round(naturalLatency)),
  );

  if (rng.next() < probability) {
    return { correct: true, answer: item.answer, latencyMs };
  }

  const answer =
    item.inputKind === 'choice'
      ? wrongChoiceAnswer(item, rng)
      : wrongNumericAnswer(item.answer, item.allowNegative, rng);

  return { correct: false, answer, latencyMs };
}

/**
 * Simulate a whole session for a bot.
 * Deterministic in (items, botRating, seed).
 */
export function simulateBotSession(
  items: readonly GeneratedItem[],
  botRating: number,
  seed: number | string,
): readonly BotAnswer[] {
  const rng = createRng(`session:${String(seed)}`);
  return items.map((item) => simulateBotAnswer(item, botRating, rng));
}

/**
 * The rating a bot actually plays at for a given mode.
 *
 * Practice bots are deliberately weaker than ranked ones (85% of profile
 * rating), so practice feels forgiving without changing the ranked ladder's
 * integrity. Phase 5A endless duels reuse this for their per-round answers.
 */
export function effectiveBotRating(bot: BotProfile, mode: GameMode): number {
  return mode === 'practice_bot' ? Math.round(bot.rating * 0.85) : bot.rating;
}

/**
 * Convenience: build a profile and simulate its answers in one step.
 *
 * Practice bots are deliberately weaker than ranked ones, so practice feels
 * forgiving without changing the ranked ladder's integrity.
 */
export function simulateBotForMode(
  items: readonly GeneratedItem[],
  playerRating: number,
  mode: GameMode,
  seed: number | string,
): { bot: BotProfile; answers: readonly BotAnswer[] } {
  const bot = createBotProfile(playerRating, seed);
  return { bot, answers: simulateBotSession(items, effectiveBotRating(bot, mode), seed) };
}
