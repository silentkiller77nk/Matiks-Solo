/**
 * Matiks Solo — Adaptive session builder.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Turns persisted state (adaptive levels + weakness buckets) into a concrete,
 * reproducible list of generated items. Every entry point takes an explicit
 * seed or date key, so the same input always yields the same session.
 */

import { createRng, seedFromString } from './prng';
import type { Rng } from './prng';
import { generateItemForSubType, isWaveASubType } from './generators';
import type { GeneratedItem } from './generators';
import { getCategoryLevel, type AdaptiveProfile } from './adaptive';
import { analyzeWeaknesses, type WeaknessTable } from './weakness';
import { getGame } from './registry';
import { MAX_DIFFICULTY_LEVEL, MIN_DIFFICULTY_LEVEL } from './types';
import type { DateKey, GameId, GameMode, SubType } from './types';
import { drawUniqueQuestion, fingerprintGeneratedItem, selectNextCategory } from './questionUniqueness';
import type { QuestionAttemptGenerator, UniqueQuestionResult } from './questionUniqueness';

/* ------------------------------------------------------------------ */
/* Store state                                                         */
/* ------------------------------------------------------------------ */

/**
 * The slice of persisted state the builder needs.
 *
 * Structurally compatible with `MatiksSaveDataV2` from `src/storage/schema.ts`
 * without importing it — the domain layer must not depend on storage.
 */
export interface SessionStoreState {
  readonly adaptive: AdaptiveProfile;
  readonly weakness: WeaknessTable;
}

/** A persisted-state slice with only the adaptive profile present. */
export function adaptiveOnlyStore(adaptive: AdaptiveProfile): SessionStoreState {
  return { adaptive, weakness: {} };
}

/* ------------------------------------------------------------------ */
/* Difficulty selection                                                */
/* ------------------------------------------------------------------ */

export interface DifficultySlot {
  readonly subType: SubType;
  readonly level: number;
  readonly source: 'weak' | 'standard';
}

/** Base difficulty for a game: its primary category's adaptive level. */
export function baseLevelForGame(
  storeState: SessionStoreState,
  gameId: GameId,
): number {
  const categoryId = getGame(gameId).primaryCategory;
  const level = getCategoryLevel(storeState.adaptive, categoryId);
  return Math.min(MAX_DIFFICULTY_LEVEL, Math.max(MIN_DIFFICULTY_LEVEL, level));
}

/**
 * Choose the (subType, level) pairs for a session.
 *
 * Roughly 60% of slots come from flagged weak buckets and 40% from standard
 * progression, matching `weakness.ts`. When nothing is flagged yet — a brand
 * new player — every slot falls back to standard progression.
 */
export function selectDifficultySlots(
  storeState: SessionStoreState,
  gameId: GameId,
  count: number,
  rng: Rng,
): readonly DifficultySlot[] {
  if (count <= 0) return [];

  const gameSubTypes = getGame(gameId).subTypes.filter(isWaveASubType);

  // No generators for this game: nothing to build.
  if (gameSubTypes.length === 0) return [];

  const base = baseLevelForGame(storeState, gameId);

  const weakForGame = analyzeWeaknesses(storeState.weakness).weakSubTypes.filter(
    (r) => r.gameId === gameId,
  );

  const slots: DifficultySlot[] = [];
  const usedKeys = new Set<string>();

  const take = (subType: SubType, level: number, source: 'weak' | 'standard'): boolean => {
    const key = `${subType}::L${level}`;
    if (usedKeys.has(key)) return false;
    usedKeys.add(key);
    slots.push({ subType, level, source });
    return true;
  };

  /* --- weak quota (60%) ------------------------------------------- */
  const weakQuota = Math.min(Math.round(count * 0.6), count);

  // Weakest first; ties broken by the shuffled pool for seed variety.
  const rankedWeak = [...weakForGame].sort((a, b) => a.accuracy - b.accuracy);
  for (const report of rankedWeak) {
    if (slots.filter((s) => s.source === 'weak').length >= weakQuota) break;
    take(report.subType, report.level, 'weak');
  }

  /* --- standard quota (40%) ---------------------------------------- */
  const standardPool = rng.shuffle([...gameSubTypes]);
  let standardTaken = 0;
  let cursor = 0;
  let guard = 0;

  while (standardTaken < count - weakQuota && slots.length < count && guard < count * 20 + 50) {
    guard += 1;
    const subType = standardPool[cursor % standardPool.length];
    cursor += 1;
    if (!subType) break;

    // Progress one step above the demonstrated level for this game.
    const level = Math.min(
      MAX_DIFFICULTY_LEVEL,
      Math.max(MIN_DIFFICULTY_LEVEL, base + (cursor % 2)),
    );

    if (take(subType, level, 'standard')) standardTaken += 1;
  }

  /* --- backfill ---------------------------------------------------- */
  // Top up from anything left so the session always reaches `count`.
  guard = 0;
  while (slots.length < count && guard < count * 20 + 50) {
    guard += 1;
    const subType = standardPool[guard % standardPool.length];
    if (!subType) break;
    const level = Math.min(
      MAX_DIFFICULTY_LEVEL,
      Math.max(MIN_DIFFICULTY_LEVEL, base + (guard % 3)),
    );
    take(subType, level, 'standard');
  }

  return slots.slice(0, count);
}

/* ------------------------------------------------------------------ */
/* Item assembly                                                       */
/* ------------------------------------------------------------------ */

/**
 * Turn difficulty slots into generated items, de-duplicated by fingerprint.
 *
 * Retries with a nudged level before giving up, so a session never contains
 * the same question twice when the generator can produce enough variety.
 */
function itemsFromSlots(
  rng: Rng,
  slots: readonly DifficultySlot[],
): readonly GeneratedItem[] {
  const items: GeneratedItem[] = [];
  const seen = new Set<string>();

  slots.forEach((slot, index) => {
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const level =
        attempt === 0
          ? slot.level
          : Math.min(
              MAX_DIFFICULTY_LEVEL,
              Math.max(MIN_DIFFICULTY_LEVEL, slot.level + (attempt % 2 === 0 ? 1 : -1)),
            );

      const item = generateItemForSubType(rng, slot.subType, { level, index });
      if (seen.has(item.fingerprint)) continue;

      seen.add(item.fingerprint);
      items.push(item);
      return;
    }

    // Exhausted retries: emit anyway rather than shortening the session.
    items.push(
      generateItemForSubType(rng, slot.subType, { level: slot.level, index: index + 1000 }),
    );
  });

  return items;
}

export interface BuiltSession {
  readonly seed: number | string;
  readonly items: readonly GeneratedItem[];
  /** How many items came from flagged weak buckets. */
  readonly weakCount: number;
  readonly standardCount: number;
}

export interface DuelSessionRequest {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly storeState: SessionStoreState;
  readonly roundCount?: number;
  readonly seed: number | string;
}

export interface DuelSession extends BuiltSession {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly roundCount: number;
}

/**
 * Build a duel session: `roundCount` items for one game, weighted toward weak
 * sub-types and de-duplicated by fingerprint.
 *
 * Deterministic in `(gameId, seed, roundCount, storeState)`.
 */
export function buildDuelSession(request: DuelSessionRequest): DuelSession {
  const { gameId, mode, storeState, seed } = request;
  const roundCount = Math.max(1, request.roundCount ?? 5);

  const rng = createRng(seedFromString('duel', gameId, String(seed), roundCount));

  const slots = selectDifficultySlots(storeState, gameId, roundCount, rng);
  const items = itemsFromSlots(rng, slots);

  return {
    gameId,
    mode,
    seed,
    roundCount: items.length,
    items,
    weakCount: slots.filter((s) => s.source === 'weak').length,
    standardCount: slots.filter((s) => s.source === 'standard').length,
  };
}

/* ------------------------------------------------------------------ */
/* Endless duel: bounded on-demand unique item draw (Phase 5A)         */
/* ------------------------------------------------------------------ */

export interface EndlessItemDrawRequest {
  readonly gameId: GameId;
  /** Persisted state slice used to derive the base difficulty level. */
  readonly storeState: SessionStoreState;
  /** Deterministic seed for this draw (round-scoped by the caller). */
  readonly seed: number | string;
  /** 0-based index of the round this item will occupy. */
  readonly roundIndex: number;
  /** Sub-type of the round just resolved, for no-back-to-back rotation. */
  readonly previousSubType: SubType | null;
  /** Canonical fingerprints already played this session. */
  readonly sessionSeenFingerprints: Iterable<string>;
  /** Persisted per-game fingerprints from the bounded ring buffer. */
  readonly historyFingerprints?: Iterable<string>;
  /** Per-draw attempt cap; always clamped to `MAX_GENERATION_ATTEMPTS`. */
  readonly maxAttempts?: number;
  /**
   * Overrides the Wave A generator. Test seam for finite deterministic
   * pools; production flows leave it unset and get the real generators.
   */
  readonly generator?: QuestionAttemptGenerator<GeneratedItem>;
}

/**
 * Deterministic level nudge for bounded retry attempts: attempt 0 asks for
 * the base level, later attempts probe one step above, then below, then two
 * above, and so on. The generators clamp the final value into 1–10.
 */
function levelNudge(base: number, attempt: number): number {
  if (attempt <= 0) return base;
  const step = Math.ceil(attempt / 2);
  return attempt % 2 === 1 ? base + step : base - step;
}

/**
 * Draw ONE unique item for an endless duel round.
 *
 * Composes the Phase 5A uniqueness contract end to end: `selectNextCategory`
 * rotates the sub-type (never the immediately previous one), the item is
 * generated through the same Wave A dispatch Quick Duel uses, and
 * `drawUniqueQuestion` enforces the bounded attempt budget against both the
 * session's and the persisted history's fingerprints. Pool exhaustion is a
 * structured `QUESTION_POOL_EXHAUSTED` result — never a throw, never a hang.
 */
export function drawEndlessItem(
  request: EndlessItemDrawRequest,
): UniqueQuestionResult<GeneratedItem> {
  const eligible = getGame(request.gameId).subTypes.filter(isWaveASubType);

  const exhausted = (attempts: number, reason: string): UniqueQuestionResult<GeneratedItem> => ({
    status: 'exhausted',
    code: 'QUESTION_POOL_EXHAUSTED',
    attempts,
    reason,
  });

  if (eligible.length === 0) {
    return exhausted(0, `${request.gameId} has no Wave A generators`);
  }

  const pickSeed = seedFromString(
    'endless-pick',
    request.gameId,
    String(request.seed),
    request.roundIndex,
  );
  const subType = selectNextCategory(
    eligible,
    request.previousSubType === null ? [] : [request.previousSubType],
    pickSeed,
  );
  if (subType === null) {
    return exhausted(0, `No eligible sub-type for ${request.gameId}`);
  }

  const base = baseLevelForGame(request.storeState, request.gameId);

  const generator: QuestionAttemptGenerator<GeneratedItem> =
    request.generator ??
    ((attemptSeed: number, attempt: number) =>
      generateItemForSubType(createRng(attemptSeed), subType, {
        level: levelNudge(base, attempt),
        index: request.roundIndex,
      }));

  // One bounded widening pass: probe two levels above the base band. With a
  // custom generator the override IS the pool, so it serves both passes.
  const widenGenerator: QuestionAttemptGenerator<GeneratedItem> =
    request.generator ??
    ((attemptSeed: number, attempt: number) =>
      generateItemForSubType(createRng(attemptSeed), subType, {
        level: levelNudge(base + 2, attempt),
        index: request.roundIndex + 1000,
      }));

  return drawUniqueQuestion({
    gameId: request.gameId,
    seed: seedFromString(
      'endless-draw',
      request.gameId,
      String(request.seed),
      request.roundIndex,
    ),
    generator,
    widenGenerator,
    // Canonical fingerprint — the SAME format the persisted ring buffer
    // stores, so session and history checks can never disagree.
    fingerprintOf: (item) => fingerprintGeneratedItem(item),
    sessionSeenFingerprints: request.sessionSeenFingerprints,
    historyFingerprints: request.historyFingerprints,
    maxAttempts: request.maxAttempts,
  });
}

/* ------------------------------------------------------------------ */
/* Daily challenge                                                     */
/* ------------------------------------------------------------------ */

/** Wave A games, in registry order. */
export const WAVE_A_GAMES: readonly GameId[] = [
  'mental_math_arena',
  'sequence_memory',
  'logic_challenge',
  'grid_puzzle',
];

export const DAILY_CHALLENGE_SIZE = 6;

export interface DailyChallenge {
  readonly dateKey: DateKey;
  readonly seed: number;
  readonly items: readonly GeneratedItem[];
  /** Games from the enabled pool actually represented in the bundle. */
  readonly gameCoverage: readonly GameId[];
}

export interface DailyChallengeRequest {
  readonly dateKey: DateKey;
  readonly storeState: SessionStoreState;
  /**
   * Games eligible for the bundle.
   *
   * OPTIONAL AND BACKWARD COMPATIBLE: when omitted the pool is exactly
   * {@link WAVE_A_GAMES}, so every existing caller — and every existing test —
   * behaves byte-identically. Phase 4B/5 can widen the pool (e.g.
   * `[...WAVE_A_GAMES, ...WAVE_B_GAME_IDS]`) without changing the result shape.
   *
   * Only games that own a Wave A *generator* can contribute items. Wave B games
   * are continuous, trial-based tasks planned by `src/domain/waveB/`, not by
   * this builder, so listing one here simply contributes nothing rather than
   * crashing the bundle.
   */
  readonly enabledGameIds?: readonly GameId[];
}

/**
 * Build the daily challenge: 6 mixed items across the enabled games.
 *
 * Seeded purely from the local `YYYY-MM-DD` date key, so every player on the
 * same day gets the identical bundle and a different day always differs.
 */
export function buildDailyChallenge(input: DailyChallengeRequest): DailyChallenge {
  const { dateKey, storeState } = input;

  // Seed derived from the date alone: stable per day, different across days.
  // Deliberately independent of `enabledGameIds`, so widening the pool never
  // changes the seed and therefore never changes the other games' items.
  const seed = seedFromString('daily', dateKey);
  const rng = createRng(seed);

  const pool: readonly GameId[] =
    input.enabledGameIds !== undefined && input.enabledGameIds.length > 0
      ? input.enabledGameIds
      : WAVE_A_GAMES;

  // Round-robin across the pool so the bundle is genuinely mixed.
  const slots: DifficultySlot[] = [];
  for (let i = 0; i < DAILY_CHALLENGE_SIZE; i += 1) {
    const gameId = pool[i % pool.length];
    if (!gameId) continue;

    const slot = selectDifficultySlots(storeState, gameId, 1, rng)[0];
    if (slot) slots.push(slot);
  }

  const items = itemsFromSlots(rng, slots);

  const covered = new Set<GameId>();
  for (const item of items) covered.add(item.gameId);

  return {
    dateKey,
    seed,
    items,
    gameCoverage: pool.filter((g) => covered.has(g)),
  };
}

/* ------------------------------------------------------------------ */
/* Weakness drill                                                      */
/* ------------------------------------------------------------------ */

export interface WeaknessDrillRequest {
  readonly gameId: GameId;
  readonly storeState: SessionStoreState;
  readonly count?: number;
  readonly seed: number | string;
}

export interface WeaknessDrill extends BuiltSession {
  readonly gameId: GameId;
  /** True when the drill fell back to standard progression (no weak data). */
  readonly usedFallback: boolean;
}

/**
 * Build a weakness drill: flagged weak buckets first, with graceful fallback
 * to standard progression when nothing is flagged yet.
 */
export function buildWeaknessDrill(request: WeaknessDrillRequest): WeaknessDrill {
  const { gameId, storeState, seed } = request;
  const count = Math.max(1, request.count ?? 5);

  const rng = createRng(seedFromString('drill', gameId, String(seed), count));

  const weakForGame = analyzeWeaknesses(storeState.weakness).weakSubTypes.filter(
    (r) => r.gameId === gameId,
  );

  const usedFallback = weakForGame.length === 0;

  const weakSlots: DifficultySlot[] = weakForGame.map((r) => ({
    subType: r.subType,
    level: r.level,
    source: 'weak' as const,
  }));

  const base = baseLevelForGame(storeState, gameId);
  const gameSubTypes = getGame(gameId).subTypes.filter(isWaveASubType);
  const shuffled = rng.shuffle([...gameSubTypes]);

  const standardSlots: DifficultySlot[] = [];
  let cursor = 0;
  while (standardSlots.length < count && cursor < count * 10 + 20) {
    const subType = shuffled[cursor % Math.max(1, shuffled.length)];
    cursor += 1;
    if (!subType) break;

    const level = Math.min(
      MAX_DIFFICULTY_LEVEL,
      Math.max(MIN_DIFFICULTY_LEVEL, base + (cursor % 2)),
    );
    standardSlots.push({ subType, level, source: 'standard' });
  }

  const slots = [...weakSlots, ...standardSlots].slice(0, count);
  const items = itemsFromSlots(rng, slots);

  return {
    gameId,
    seed,
    items,
    weakCount: slots.filter((s) => s.source === 'weak').length,
    standardCount: slots.filter((s) => s.source === 'standard').length,
    usedFallback,
  };
}