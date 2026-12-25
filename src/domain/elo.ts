/**
 * Matiks Solo — Elo rating engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * Ratings are tracked INDEPENDENTLY PER CATEGORY. A match in `mathematics`
 * can never move a `logic` rating — see `applyMatchToRatings`, which is the
 * only sanctioned way to mutate a rating table.
 */

import { CATEGORY_IDS, type CategoryId, type GameMode } from './types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Starting rating for a category the player has never played. */
export const DEFAULT_RATING = 1200;

/** Ratings are clamped to this inclusive range. */
export const RATING_FLOOR = 100;
export const RATING_CAP = 3500;

/** A single match can never move a rating by more than this. */
export const MAX_DELTA = 40;
export const MIN_DELTA = -40;

/** K factor tiers. */
export const K_NEW_PLAYER = 40; // fewer than 10 games played
export const K_LOW_RATED = 24; // rating below 1200
export const K_ESTABLISHED = 16; // otherwise

/** Number of games before the "new player" K tier stops applying. */
export const NEW_PLAYER_GAME_THRESHOLD = 10;

/** The only mode that zeroes the K factor. */
export const PRACTICE_MODE: GameMode = 'practice_bot';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type MatchOutcome = 'win' | 'loss' | 'draw';

/** Score value S used in the Elo formula. */
export const OUTCOME_SCORE: Readonly<Record<MatchOutcome, number>> = {
  win: 1,
  loss: 0,
  draw: 0.5,
};

export interface RatingEntry {
  readonly rating: number;
  readonly gamesPlayed: number;
}

/**
 * A full rating table: one independent entry per category.
 * All six categories are always present so callers never have to guard.
 */
export type RatingTable = Readonly<Record<CategoryId, RatingEntry>>;

export interface EloCalculation {
  /** Expected score E for the player. */
  readonly expected: number;
  /** K factor applied. */
  readonly k: number;
  /** Raw (unclamped) delta before the +/-40 bound. */
  readonly rawDelta: number;
  /** Delta after clamping to [-40, 40]. */
  readonly delta: number;
  readonly ratingBefore: number;
  readonly ratingAfter: number;
}

/* ------------------------------------------------------------------ */
/* Construction                                                        */
/* ------------------------------------------------------------------ */

/** Build a fresh rating table with every category at the default rating. */
export function createInitialRatingTable(): RatingTable {
  const table = {} as Record<CategoryId, RatingEntry>;
  for (const id of CATEGORY_IDS) {
    table[id] = { rating: DEFAULT_RATING, gamesPlayed: 0 };
  }
  return table;
}

/** Read one category's entry, tolerating partial/hydrated tables. */
export function getRatingEntry(table: RatingTable, categoryId: CategoryId): RatingEntry {
  const entry = table[categoryId];
  if (entry) return entry;
  return { rating: DEFAULT_RATING, gamesPlayed: 0 };
}

/* ------------------------------------------------------------------ */
/* Core math                                                           */
/* ------------------------------------------------------------------ */

/**
 * Expected score.
 *   E = 1 / (1 + 10^((R_opp - R_player) / 400))
 */
export function expectedScore(playerRating: number, opponentRating: number): number {
  return 1 / (1 + 10 ** ((opponentRating - playerRating) / 400));
}

/**
 * K factor selection.
 *   `practice_bot` is the ONLY mode that yields 0.
 *   < 10 games played  -> 40
 *   rating < 1200      -> 24
 *   otherwise          -> 16
 */
export function getKFactor(gamesPlayed: number, rating: number, mode: GameMode = 'ranked'): number {
  if (mode === PRACTICE_MODE) return 0;
  if (gamesPlayed < NEW_PLAYER_GAME_THRESHOLD) return K_NEW_PLAYER;
  if (rating < DEFAULT_RATING) return K_LOW_RATED;
  return K_ESTABLISHED;
}

/** Clamp a rating into the inclusive [floor, cap] range. */
export function clampRating(rating: number): number {
  if (!Number.isFinite(rating)) return DEFAULT_RATING;
  return Math.min(RATING_CAP, Math.max(RATING_FLOOR, rating));
}

/** Clamp a delta into the inclusive [-40, 40] range. */
export function clampDelta(delta: number): number {
  if (!Number.isFinite(delta)) return 0;
  return Math.min(MAX_DELTA, Math.max(MIN_DELTA, delta));
}

/** Display-only formatting: Elo ratings are always shown as whole numbers. */
export function formatElo(rating: number): string {
  return String(Math.round(rating));
}

/* ------------------------------------------------------------------ */
/* Match resolution                                                    */
/* ------------------------------------------------------------------ */

/**
 * Full Elo calculation for one match.
 *
 * `gamesPlayed` is the count BEFORE this match, so the K tier reflects the
 * player's state at the moment the match is resolved.
 */
export function calculateElo(input: {
  readonly playerRating: number;
  readonly opponentRating: number;
  readonly outcome: MatchOutcome;
  readonly gamesPlayed: number;
  readonly mode?: GameMode;
}): EloCalculation {
  const { playerRating, opponentRating, outcome, gamesPlayed } = input;
  const mode = input.mode ?? 'ranked';

  const k = getKFactor(gamesPlayed, playerRating, mode);
  const expected = expectedScore(playerRating, opponentRating);
  const score = OUTCOME_SCORE[outcome];

  const rawDelta = k * (score - expected);
  const delta = clampDelta(rawDelta);
  const ratingBefore = clampRating(playerRating);
  const ratingAfter = clampRating(ratingBefore + delta);

  return { expected, k, rawDelta, delta, ratingBefore, ratingAfter };
}

/** Convenience wrapper when only the delta is needed. */
export function computeEloDelta(input: {
  readonly playerRating: number;
  readonly opponentRating: number;
  readonly outcome: MatchOutcome;
  readonly gamesPlayed: number;
  readonly mode?: GameMode;
}): number {
  return calculateElo(input).delta;
}

/* ------------------------------------------------------------------ */
/* Category-scoped mutation                                            */
/* ------------------------------------------------------------------ */

/**
 * Apply one match result to a rating table, returning a NEW table.
 *
 * STRICT ISOLATION: only `categoryId` is touched. Every other category's
 * entry is carried over by reference and its values are unchanged.
 */
export function applyMatchToRatings(
  table: RatingTable,
  input: {
    readonly categoryId: CategoryId;
    readonly opponentRating: number;
    readonly outcome: MatchOutcome;
    readonly mode?: GameMode;
  },
): RatingTable {
  const entry = getRatingEntry(table, input.categoryId);
  const result = calculateElo({
    playerRating: entry.rating,
    opponentRating: input.opponentRating,
    outcome: input.outcome,
    gamesPlayed: entry.gamesPlayed,
    mode: input.mode ?? 'ranked',
  });

  return {
    ...table,
    [input.categoryId]: {
      rating: result.ratingAfter,
      gamesPlayed: entry.gamesPlayed + 1,
    },
  };
}

/**
 * Apply a batch of matches sequentially. Matches in the SAME category compose
 * correctly; categories not mentioned remain numerically identical.
 */
export function applyMatchesToRatings(
  table: RatingTable,
  matches: ReadonlyArray<{
    readonly categoryId: CategoryId;
    readonly opponentRating: number;
    readonly outcome: MatchOutcome;
    readonly mode?: GameMode;
  }>,
): RatingTable {
  let next = table;
  for (const match of matches) {
    next = applyMatchToRatings(next, match);
  }
  return next;
}

/** True when two rating tables are numerically identical. */
export function ratingTablesEqual(a: RatingTable, b: RatingTable): boolean {
  return CATEGORY_IDS.every((id) => {
    const ea = getRatingEntry(a, id);
    const eb = getRatingEntry(b, id);
    return ea.rating === eb.rating && ea.gamesPlayed === eb.gamesPlayed;
  });
}