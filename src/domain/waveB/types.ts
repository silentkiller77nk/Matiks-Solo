/**
 * Matiks Solo — Wave B catalog & shared contracts.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * This module is the single authoritative list of what "Wave B" means. Every
 * Wave B engine and the recording bridge import it, so the four games can never
 * drift into a different set of ids than the ones `registry.ts` declares.
 */

import { getGame, getSubTypesForGame } from '../registry';
import type {
  CategoryId,
  DateKey,
  GameCode,
  GameId,
  GameMode,
  SubType,
  TechniqueId,
} from '../types';

/* ------------------------------------------------------------------ */
/* The Wave B games                                                    */
/* ------------------------------------------------------------------ */

/**
 * Wave B games, in registry order.
 *
 * G08 `spatial_rotation` is intentionally absent: it is a Wave C puzzle game
 * and has no trial-based engine in this phase.
 */
export const WAVE_B_GAME_IDS = [
  'dual_n_back',
  'stroop_challenge',
  'reaction_master',
  'visual_memory',
] as const;

export type WaveBGameId = (typeof WAVE_B_GAME_IDS)[number];

/**
 * Every Wave B sub-type, in registry order.
 *
 * NOTE ON NAMING — `selective_probe`, not `selective_attention`:
 * the registry declares G06's second sub-type as `selective_probe` and gives it
 * the *technique* `selective_attention`. Sub-type ids and technique ids are two
 * different closed sets; Wave B wires to the sub-type ids exactly as declared
 * and never invents a parallel one.
 */
export const WAVE_B_SUB_TYPES = [
  'dual_n_back',
  'color_word_conflict',
  'selective_probe',
  'simple_reaction',
  'choice_reaction',
  'shape_recall',
  'grid_recall',
] as const;

export type WaveBSubType = (typeof WAVE_B_SUB_TYPES)[number];

/** True when `gameId` is one of the four Wave B games. */
export function isWaveBGame(gameId: GameId): boolean {
  return (WAVE_B_GAME_IDS as readonly GameId[]).includes(gameId);
}

/** True when `subType` belongs to a Wave B game. */
export function isWaveBSubType(subType: SubType): boolean {
  return (WAVE_B_SUB_TYPES as readonly SubType[]).includes(subType);
}

/** Sub-types owned by a Wave B game, in registry order; `[]` for non-Wave-B games. */
export function waveBSubTypesForGame(gameId: GameId): readonly SubType[] {
  if (!isWaveBGame(gameId)) return [];
  return getSubTypesForGame(gameId).map((s) => s.id);
}

/** Primary category a Wave B game bills to (never a secondary category). */
export function waveBCategoryForGame(gameId: GameId): CategoryId {
  return getGame(gameId).primaryCategory;
}

/**
 * Human-facing code for a Wave B game (`G05`, `G06`, `G07`, `G09`).
 *
 * Read from the registry's `GameDefinition.code` rather than hard-coded, so the
 * label can never drift from `GAME_CODES` in `types.ts`.
 */
export function waveBGameCode(gameId: WaveBGameId): GameCode {
  return getGame(gameId).code;
}
/* ------------------------------------------------------------------ */
/* Registry wiring                                                     */
/* ------------------------------------------------------------------ */

/**
 * The expected registry binding for one Wave B sub-type.
 *
 * `validateWaveBRegistry()` diffs this table against `registry.ts` at runtime,
 * so a future registry edit that renames or re-parents a sub-type fails a test
 * instead of silently mis-billing attempts to the wrong SkillState.
 */
export interface WaveBRegistryBinding {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
}

/**
 * Expected wiring for all seven Wave B sub-types.
 *
 * Shared-technique reality check (verified by `validateWaveBRegistry`):
 *   - `dual_n_back`   -> G05 only
 *   - `stroop_test`   -> G06 only
 *   - `reaction_time` -> G07 only (both sub-types)
 *   - `selective_attention`   -> G06 `selective_probe` AND G10 `odd_one_out`
 *   - `mental_visualization`  -> G04, G08 AND G09 `shape_recall`
 *   - `sequence_recall`       -> G02 `forward_span` AND G09 `grid_recall`
 *
 * Category state is shared by design (G05 and G09 both bill to `memory`);
 * technique state is what the isolation guarantees are written against.
 */
export const WAVE_B_REGISTRY_BINDINGS: readonly WaveBRegistryBinding[] = [
  {
    gameId: 'dual_n_back',
    subType: 'dual_n_back',
    categoryId: 'memory',
    techniqueId: 'dual_n_back',
  },
  {
    gameId: 'stroop_challenge',
    subType: 'color_word_conflict',
    categoryId: 'attention',
    techniqueId: 'stroop_test',
  },
  {
    gameId: 'stroop_challenge',
    subType: 'selective_probe',
    categoryId: 'attention',
    techniqueId: 'selective_attention',
  },
  {
    gameId: 'reaction_master',
    subType: 'simple_reaction',
    categoryId: 'speed',
    techniqueId: 'reaction_time',
  },
  {
    gameId: 'reaction_master',
    subType: 'choice_reaction',
    categoryId: 'speed',
    techniqueId: 'reaction_time',
  },
  {
    gameId: 'visual_memory',
    subType: 'shape_recall',
    categoryId: 'memory',
    techniqueId: 'mental_visualization',
  },
  {
    gameId: 'visual_memory',
    subType: 'grid_recall',
    categoryId: 'memory',
    techniqueId: 'sequence_recall',
  },
] as const;

/* ------------------------------------------------------------------ */
/* Trial-level recording contract                                      */
/* ------------------------------------------------------------------ */

/**
 * One recorded cognitive unit inside a Wave B session.
 *
 * The granularity is deliberately "one evaluated stimulus", whatever the engine
 * calls it: one N-back step, one Stroop trial, one reaction trial, one recall
 * board. That keeps `AttemptLog` rows comparable across all four games and lets
 * `metrics.ts` weight them by count rather than by session.
 */
export interface WaveBTrialRecord {
  readonly subType: SubType;
  readonly level: number;
  readonly correct: boolean;
  /** Milliseconds from stimulus presentation to response. Never negative. */
  readonly latencyMs: number;
}

/** A finished Wave B session, ready to be turned into durable records. */
export interface WaveBSessionInput {
  readonly gameId: GameId;
  /**
   * Sub-type the session is billed under. Every trial's `subType` must belong
   * to this same game, which is what makes cross-category billing impossible.
   */
  readonly subType: SubType;
  readonly level: number;
  readonly mode: GameMode;
  /** Explicit epoch millis — never read from a clock. */
  readonly startedAtMs: number;
  readonly endedAtMs: number;
  /** Local `YYYY-MM-DD` used for streak accounting. */
  readonly dayKey: DateKey;
  readonly trials: readonly WaveBTrialRecord[];
  /**
   * Optional 0–100 session score. When omitted it is derived from accuracy so
   * a caller that only tracks correctness still gets a meaningful row.
   */
  readonly score?: number;
  /** Prefix for deterministic log ids; defaults to `waveb`. */
  readonly idPrefix?: string;
}