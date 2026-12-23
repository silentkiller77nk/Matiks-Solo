/**
 * Matiks Solo — Wave C catalog & shared contracts.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * This module is the single authoritative list of what "Wave C" means. Every
 * Wave C engine and the recording bridge import it, so both games can never
 * drift into a different set of ids than the ones `registry.ts` declares.
 *
 * REGISTRY RECONCILIATION (Phase 5A)
 * ----------------------------------
 * Verified verbatim against `registry.ts` — the sub-type keys below are the
 * EXACT declared keys, not invented ones:
 *
 *   G08 `spatial_rotation`  (primaryCategory `puzzle`)
 *     - `mental_rotation` -> technique `spatial_rotation`
 *     - `shape_unfold`    -> technique `mental_visualization`
 *
 *   G10 `attention_switch`  (primaryCategory `attention`)
 *     - `even_prime_switch` -> technique `task_switching`
 *     - `rule_switch`       -> technique `attention_switching`
 *     - `odd_one_out`       -> technique `selective_attention`
 *
 * G08 has two sub-types (not the sketched "rotation_match"/"mirror_judgment")
 * and G10 has three (including the selective-attention variant). Both facts
 * are enforced at runtime by `validateWaveCRegistry()`.
 */

import { getGame, getSubType, getSubTypesForGame, getTechniqueIdForSubType, validateRegistry } from '../registry';
import type { GameDefinition, SubTypeDefinition } from '../registry';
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
/* The Wave C games                                                    */
/* ------------------------------------------------------------------ */

/**
 * Wave C games, in registry order.
 *
 * Phase 5A scope is exactly G08 + G10. G08 was intentionally absent from Wave
 * B (see `waveB/types.ts`); it lands here together with G10.
 */
export const WAVE_C_GAME_IDS = [
  'spatial_rotation',
  'attention_switch',
] as const;

export type WaveCGameId = (typeof WAVE_C_GAME_IDS)[number];

/**
 * Every Wave C sub-type, in registry order.
 *
 * Five sub-types across two games. Note `odd_one_out` shares the
 * `selective_attention` technique with Wave B's G06 `selective_probe` —
 * technique SkillState is shared by design; the isolation guarantee is that a
 * Wave C session never touches a category or technique its game does not own.
 */
export const WAVE_C_SUB_TYPES = [
  'mental_rotation',
  'shape_unfold',
  'even_prime_switch',
  'rule_switch',
  'odd_one_out',
] as const;

export type WaveCSubType = (typeof WAVE_C_SUB_TYPES)[number];

/** True when `gameId` is one of the two Wave C games. */
export function isWaveCGame(gameId: GameId): boolean {
  return (WAVE_C_GAME_IDS as readonly GameId[]).includes(gameId);
}

/** True when `subType` belongs to a Wave C game. */
export function isWaveCSubType(subType: SubType): boolean {
  return (WAVE_C_SUB_TYPES as readonly SubType[]).includes(subType);
}

/** Sub-types owned by a Wave C game, in registry order; `[]` for non-Wave-C games. */
export function waveCSubTypesForGame(gameId: GameId): readonly SubType[] {
  if (!isWaveCGame(gameId)) return [];
  return getSubTypesForGame(gameId).map((s) => s.id);
}

/** Primary category a Wave C game bills to (never a secondary category). */
export function waveCCategoryForGame(gameId: GameId): CategoryId {
  return getGame(gameId).primaryCategory;
}

/**
 * Human-facing code for a Wave C game (`G08`, `G10`).
 *
 * Read from the registry's `GameDefinition.code` rather than hard-coded, so the
 * code can never drift from `GAME_CODES` in `types.ts`.
 */
export function waveCGameCode(gameId: WaveCGameId): GameCode {
  return getGame(gameId).code;
}

/* ------------------------------------------------------------------ */
/* Registry wiring                                                     */
/* ------------------------------------------------------------------ */

/**
 * The expected registry binding for one Wave C sub-type.
 *
 * Unlike Wave B, the binding also carries the human `label` and the game
 * `code`, and `validateWaveCRegistry()` diffs BOTH against the registry — so a
 * future registry edit that renames, re-labels or re-parents a sub-type fails
 * a test instead of silently mis-billing attempts to the wrong SkillState.
 */
export interface WaveCRegistryBinding {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId | null;
  /** Must equal `getSubType(subType).label`. */
  readonly label: string;
  /** Must equal `getGame(gameId).code`. */
  readonly code: GameCode;
}

/**
 * Expected wiring for all five Wave C sub-types, in registry order.
 *
 * Shared-technique reality check (verified by `validateWaveCRegistry`):
 *   - `spatial_rotation`      -> G08 `mental_rotation` only
 *   - `mental_visualization`  -> G08 `shape_unfold` (also G04, G09 — other waves)
 *   - `task_switching`        -> G10 `even_prime_switch` only
 *   - `attention_switching`   -> G10 `rule_switch` only
 *   - `selective_attention`   -> G10 `odd_one_out` (also G06 — Wave B)
 */
export const WAVE_C_REGISTRY_BINDINGS: readonly WaveCRegistryBinding[] = [
  {
    gameId: 'spatial_rotation',
    subType: 'mental_rotation',
    categoryId: 'puzzle',
    techniqueId: 'spatial_rotation',
    label: 'Mental Rotation',
    code: 'G08',
  },
  {
    gameId: 'spatial_rotation',
    subType: 'shape_unfold',
    categoryId: 'puzzle',
    techniqueId: 'mental_visualization',
    label: 'Shape Unfold',
    code: 'G08',
  },
  {
    gameId: 'attention_switch',
    subType: 'even_prime_switch',
    categoryId: 'attention',
    techniqueId: 'task_switching',
    label: 'Even/Prime Switch',
    code: 'G10',
  },
  {
    gameId: 'attention_switch',
    subType: 'rule_switch',
    categoryId: 'attention',
    techniqueId: 'attention_switching',
    label: 'Rule Switch',
    code: 'G10',
  },
  {
    gameId: 'attention_switch',
    subType: 'odd_one_out',
    categoryId: 'attention',
    techniqueId: 'selective_attention',
    label: 'Odd One Out',
    code: 'G10',
  },
] as const;

/* ------------------------------------------------------------------ */
/* Trial-level recording contract                                      */
/* ------------------------------------------------------------------ */

/**
 * One recorded cognitive unit inside a Wave C session.
 *
 * Same granularity contract as Wave B: one evaluated stimulus (one rotation
 * trial, one switch trial, one odd-one-out grid). That keeps `AttemptLog` rows
 * comparable across all waves and lets `metrics.ts` weight by count.
 */
export interface WaveCTrialRecord {
  readonly subType: SubType;
  readonly level: number;
  readonly correct: boolean;
  /** Milliseconds from stimulus presentation to response. Never negative. */
  readonly latencyMs: number;
}

/** A finished Wave C session, ready to be turned into durable records. */
export interface WaveCSessionInput {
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
  readonly trials: readonly WaveCTrialRecord[];
  /**
   * Optional 0–100 session score. When omitted it is derived from accuracy so
   * a caller that only tracks correctness still gets a meaningful row.
   */
  readonly score?: number;
  /** Prefix for deterministic log ids; defaults to `wavec`. */
  readonly idPrefix?: string;
}

/* ------------------------------------------------------------------ */
/* Registry self-check                                                 */
/* ------------------------------------------------------------------ */

/** `getSubType` without the throw, so a bad id becomes a reported issue. */
function findSubTypeDefinition(id: SubType): SubTypeDefinition | null {
  try {
    return getSubType(id);
  } catch {
    return null;
  }
}

/** `getGame` without the throw. */
function findGameDefinition(id: GameId): GameDefinition | null {
  try {
    return getGame(id);
  } catch {
    return null;
  }
}

/**
 * Diff the expected Wave C wiring against the real registry.
 *
 * Returns human-readable issues; an empty array means every Wave C sub-type
 * key, label, technique, category and game code matches `registry.ts` exactly,
 * in BOTH directions (every declared sub-type is bound; every binding is
 * declared). Unit-tested alongside `validateRegistry()`.
 */
export function validateWaveCRegistry(): string[] {
  const issues: string[] = [];

  // The global registry has to be internally consistent before Wave C can be.
  for (const issue of validateRegistry()) {
    issues.push(`registry: ${issue.message}`);
  }

  const boundSubTypes = new Set<SubType>();
  const boundGames = new Set<GameId>();

  for (const binding of WAVE_C_REGISTRY_BINDINGS) {
    const { gameId, subType, categoryId, techniqueId, label, code } = binding;

    if (boundSubTypes.has(subType)) {
      issues.push(`duplicate Wave C binding for sub-type ${subType}`);
    }
    boundSubTypes.add(subType);
    boundGames.add(gameId);

    if (!isWaveCSubType(subType)) {
      issues.push(`${subType} is not one of the declared Wave C sub-types`);
    }
    if (!isWaveCGame(gameId)) {
      issues.push(`${gameId} is not one of the declared Wave C games`);
    }

    const declared = findSubTypeDefinition(subType);
    if (!declared) {
      issues.push(`${subType} has no registry definition`);
      continue;
    }

    if (declared.gameId !== gameId) {
      issues.push(
        `sub-type ${subType} is declared under game ${declared.gameId}, ` +
          `but Wave C binds it to ${gameId}`,
      );
    }

    if (declared.label !== label) {
      issues.push(
        `sub-type ${subType} is labelled "${declared.label}" in the registry, ` +
          `but Wave C expects "${label}"`,
      );
    }

    const game = findGameDefinition(gameId);
    if (!game) {
      issues.push(`${gameId} has no registry definition`);
      continue;
    }

    if (game.primaryCategory !== categoryId) {
      issues.push(
        `game ${gameId} bills to category ${game.primaryCategory}, ` +
          `but Wave C expects ${categoryId}`,
      );
    }

    if (game.code !== code) {
      issues.push(
        `game ${gameId} has registry code ${game.code}, but Wave C expects ${code}`,
      );
    }

    const resolvedTechnique = getTechniqueIdForSubType(subType);
    if (resolvedTechnique !== techniqueId) {
      issues.push(
        `sub-type ${subType} trains technique ${String(resolvedTechnique)}, ` +
          `but Wave C expects ${String(techniqueId)}`,
      );
    }

    if (techniqueId !== null && !game.techniques.includes(techniqueId)) {
      issues.push(`game ${gameId} does not list technique ${techniqueId}`);
    }
  }

  /* --- completeness: nothing in Wave C may be left unbound --------- */
  for (const gameId of WAVE_C_GAME_IDS) {
    if (!boundGames.has(gameId)) {
      issues.push(`Wave C game ${gameId} has no registry binding`);
      continue;
    }

    for (const subType of waveCSubTypesForGame(gameId)) {
      if (!boundSubTypes.has(subType)) {
        issues.push(`Wave C sub-type ${subType} (game ${gameId}) has no registry binding`);
      }
    }
  }

  for (const subType of WAVE_C_SUB_TYPES) {
    if (!boundSubTypes.has(subType)) {
      issues.push(`declared Wave C sub-type ${subType} has no registry binding`);
    }
  }

  return issues;
}