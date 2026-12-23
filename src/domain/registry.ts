/**
 * Matiks Solo — Static content registry.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * This module is the single authoritative catalog of categories, techniques,
 * games and sub-types. Every other domain module validates its inputs against
 * the lookups exported here, which is what guarantees "zero orphaned IDs".
 */

import {
  CATEGORY_IDS,
  GAME_CODES,
  GAME_IDS,
  SUB_TYPE_IDS,
  TECHNIQUE_IDS,
  type CategoryId,
  type DifficultyLevel,
  type GameCode,
  type GameId,
  type SubType,
  type TechniqueId,
} from './types';

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

export interface CategoryDefinition {
  readonly id: CategoryId;
  readonly label: string;
  /** Tailwind token name, e.g. `category-mathematics`. */
  readonly accentToken: string;
  /** Raw hex, mirroring tailwind.config.js — kept here so canvas/SVG can use it. */
  readonly accentHex: string;
  /** Default target latency in ms used when a technique has no override. */
  readonly defaultTargetLatencyMs: number;
}

export const CATEGORIES: readonly CategoryDefinition[] = [
  {
    id: 'mathematics',
    label: 'Mathematics',
    accentToken: 'category-mathematics',
    accentHex: '#EAB308',
    defaultTargetLatencyMs: 6000,
  },
  {
    id: 'memory',
    label: 'Memory',
    accentToken: 'category-memory',
    accentHex: '#3B82F6',
    defaultTargetLatencyMs: 5000,
  },
  {
    id: 'logic',
    label: 'Logic',
    accentToken: 'category-logic',
    accentHex: '#8B5CF6',
    defaultTargetLatencyMs: 9000,
  },
  {
    id: 'puzzle',
    label: 'Puzzle',
    accentToken: 'category-puzzle',
    accentHex: '#EC4899',
    defaultTargetLatencyMs: 8000,
  },
  {
    id: 'attention',
    label: 'Attention',
    accentToken: 'category-attention',
    accentHex: '#06B6D4',
    defaultTargetLatencyMs: 2500,
  },
  {
    id: 'speed',
    label: 'Speed',
    accentToken: 'category-speed',
    accentHex: '#FB923C',
    defaultTargetLatencyMs: 400,
  },
] as const;

/* ------------------------------------------------------------------ */
/* Techniques                                                          */
/* ------------------------------------------------------------------ */

export interface TechniqueDefinition {
  readonly id: TechniqueId;
  readonly label: string;
  /** The cognitive construct the technique trains, e.g. `Working Memory`. */
  readonly construct: string;
  /** Target mean latency (ms) for a "passing" performance at a given level. */
  readonly targetLatencyMs: number;
}

export const TECHNIQUES: readonly TechniqueDefinition[] = [
  { id: 'dual_n_back', label: 'Dual N-Back', construct: 'Working Memory', targetLatencyMs: 6000 },
  { id: 'stroop_test', label: 'Stroop Test', construct: 'Inhibitory Control', targetLatencyMs: 1500 },
  { id: 'reaction_time', label: 'Reaction Time', construct: 'Processing Speed', targetLatencyMs: 400 },
  {
    id: 'pattern_recognition',
    label: 'Pattern Recognition',
    construct: 'Pattern Recognition',
    targetLatencyMs: 5000,
  },
  {
    id: 'spatial_rotation',
    label: 'Spatial Rotation',
    construct: 'Spatial Reasoning',
    targetLatencyMs: 8000,
  },
  { id: 'sequence_recall', label: 'Sequence Recall', construct: 'Memory', targetLatencyMs: 3000 },
  {
    id: 'reverse_memory',
    label: 'Reverse Memory',
    construct: 'Working Memory',
    targetLatencyMs: 4000,
  },
  {
    id: 'attention_switching',
    label: 'Attention Switching',
    construct: 'Cognitive Flexibility',
    targetLatencyMs: 2500,
  },
  {
    id: 'mental_visualization',
    label: 'Mental Visualization',
    construct: 'Visual-Spatial Skills',
    targetLatencyMs: 7000,
  },
  {
    id: 'logical_deduction',
    label: 'Logical Deduction',
    construct: 'Reasoning',
    targetLatencyMs: 9000,
  },
  {
    id: 'selective_attention',
    label: 'Selective Attention',
    construct: 'Attention',
    targetLatencyMs: 2000,
  },
  {
    id: 'task_switching',
    label: 'Task Switching',
    construct: 'Executive Function',
    targetLatencyMs: 3000,
  },
] as const;

/* ------------------------------------------------------------------ */
/* Games                                                               */
/* ------------------------------------------------------------------ */

export interface GameDefinition {
  readonly code: GameCode;
  readonly id: GameId;
  readonly title: string;
  /** The category the game's Elo and skill level are billed to. */
  readonly primaryCategory: CategoryId;
  /** Additional categories the game also trains (may be empty). */
  readonly secondaryCategories: readonly CategoryId[];
  /** Techniques exercised by this game — every entry must exist in TECHNIQUES. */
  readonly techniques: readonly TechniqueId[];
  /** Playable sub-types — every entry must exist in SUB_TYPE_IDS. */
  readonly subTypes: readonly SubType[];
  /** Difficulty levels this game exposes. */
  readonly levels: readonly DifficultyLevel[];
  /** Minutes this game contributes to the daily schedule, if scheduled. */
  readonly scheduledMinutes: number;
}

const L10: readonly DifficultyLevel[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

export const GAMES: readonly GameDefinition[] = [
  {
    code: 'G01',
    id: 'mental_math_arena',
    title: 'Mental Math Arena',
    primaryCategory: 'mathematics',
    secondaryCategories: [],
    /**
     * Deliberately empty: G01 is pure arithmetic drill. It bills to the
     * `mathematics` category but trains none of the twelve named techniques,
     * so it can never write a technique SkillState shared with another game.
     */
    techniques: [],
    subTypes: ['chain_sum', 'mul_grid', 'cross_math', 'division_round'],
    levels: L10,
    scheduledMinutes: 4,
  },
  {
    code: 'G02',
    id: 'sequence_memory',
    title: 'Sequence Memory',
    primaryCategory: 'memory',
    secondaryCategories: [],
    techniques: ['sequence_recall', 'reverse_memory'],
    subTypes: ['forward_span', 'reverse_span'],
    levels: L10,
    scheduledMinutes: 4,
  },
  {
    code: 'G03',
    id: 'logic_challenge',
    title: 'Logic Challenge',
    primaryCategory: 'logic',
    secondaryCategories: [],
    techniques: ['pattern_recognition', 'logical_deduction'],
    subTypes: ['syllogism', 'pattern_completion', 'number_pattern'],
    levels: L10,
    scheduledMinutes: 4,
  },
  {
    code: 'G04',
    id: 'grid_puzzle',
    title: 'Grid Puzzle',
    primaryCategory: 'puzzle',
    secondaryCategories: [],
    techniques: ['mental_visualization'],
    subTypes: ['grid_fill', 'missing_cell_sum'],
    levels: L10,
    scheduledMinutes: 0,
  },
  {
    code: 'G05',
    id: 'dual_n_back',
    title: 'Dual N-Back',
    primaryCategory: 'memory',
    secondaryCategories: [],
    techniques: ['dual_n_back'],
    subTypes: ['dual_n_back'],
    levels: L10,
    scheduledMinutes: 0,
  },
  {
    code: 'G06',
    id: 'stroop_challenge',
    title: 'Stroop Challenge',
    primaryCategory: 'attention',
    secondaryCategories: [],
    techniques: ['stroop_test', 'selective_attention'],
    subTypes: ['color_word_conflict', 'selective_probe'],
    levels: L10,
    scheduledMinutes: 2,
  },
  {
    code: 'G07',
    id: 'reaction_master',
    title: 'Reaction Master',
    primaryCategory: 'speed',
    secondaryCategories: [],
    techniques: ['reaction_time'],
    subTypes: ['simple_reaction', 'choice_reaction'],
    levels: L10,
    scheduledMinutes: 3,
  },
  {
    code: 'G08',
    id: 'spatial_rotation',
    title: 'Spatial Rotation',
    primaryCategory: 'puzzle',
    secondaryCategories: [],
    techniques: ['spatial_rotation', 'mental_visualization'],
    subTypes: ['mental_rotation', 'shape_unfold'],
    levels: L10,
    scheduledMinutes: 3,
  },
  {
    code: 'G09',
    id: 'visual_memory',
    title: 'Visual Memory',
    primaryCategory: 'memory',
    secondaryCategories: [],
    techniques: ['mental_visualization', 'sequence_recall'],
    subTypes: ['shape_recall', 'grid_recall'],
    levels: L10,
    scheduledMinutes: 0,
  },
  {
    code: 'G10',
    id: 'attention_switch',
    title: 'Attention Switch',
    primaryCategory: 'attention',
    secondaryCategories: ['speed'],
    techniques: ['attention_switching', 'task_switching', 'selective_attention'],
    subTypes: ['even_prime_switch', 'rule_switch', 'odd_one_out'],
    levels: L10,
    scheduledMinutes: 0,
  },
] as const;

/* ------------------------------------------------------------------ */
/* Sub-type metadata                                                   */
/* ------------------------------------------------------------------ */

export interface SubTypeDefinition {
  readonly id: SubType;
  readonly gameId: GameId;
  readonly label: string;
  /**
   * Which technique this sub-type exercises, or `null` for pure drill
   * sub-types that belong to a category but train no named technique.
   *
   * `null` is the mechanism that keeps G01 arithmetic out of technique
   * SkillStates shared with other games (see the G01 spillover test).
   */
  readonly techniqueId: TechniqueId | null;
}

/**
 * Declared explicitly (rather than inferred) so that a mistake in GAMES is
 * caught by `validateRegistry()` instead of silently producing orphans.
 */
export const SUB_TYPES: readonly SubTypeDefinition[] = [
  {
    id: 'chain_sum',
    gameId: 'mental_math_arena',
    label: 'Chain Sum',
    techniqueId: null,
  },
  {
    id: 'mul_grid',
    gameId: 'mental_math_arena',
    label: 'Multiplication Grid',
    techniqueId: null,
  },
  {
    id: 'cross_math',
    gameId: 'mental_math_arena',
    label: 'Cross Math',
    techniqueId: null,
  },
  {
    id: 'division_round',
    gameId: 'mental_math_arena',
    label: 'Division Round',
    techniqueId: null,
  },
  {
    id: 'forward_span',
    gameId: 'sequence_memory',
    label: 'Forward Span',
    techniqueId: 'sequence_recall',
  },
  {
    id: 'reverse_span',
    gameId: 'sequence_memory',
    label: 'Reverse Span',
    techniqueId: 'reverse_memory',
  },
  {
    id: 'syllogism',
    gameId: 'logic_challenge',
    label: 'Syllogism',
    techniqueId: 'logical_deduction',
  },
  {
    id: 'pattern_completion',
    gameId: 'logic_challenge',
    label: 'Pattern Completion',
    techniqueId: 'pattern_recognition',
  },
  {
    id: 'number_pattern',
    gameId: 'logic_challenge',
    label: 'Number Pattern',
    techniqueId: 'pattern_recognition',
  },

  {
    id: 'grid_fill',
    gameId: 'grid_puzzle',
    label: 'Grid Fill',
    techniqueId: 'mental_visualization',
  },
  {
    id: 'missing_cell_sum',
    gameId: 'grid_puzzle',
    label: 'Missing Cell Sum',
    techniqueId: 'mental_visualization',
  },
  { id: 'dual_n_back', gameId: 'dual_n_back', label: 'Dual N-Back', techniqueId: 'dual_n_back' },
  {
    id: 'color_word_conflict',
    gameId: 'stroop_challenge',
    label: 'Color Word Conflict',
    techniqueId: 'stroop_test',
  },
  {
    id: 'selective_probe',
    gameId: 'stroop_challenge',
    label: 'Selective Probe',
    techniqueId: 'selective_attention',
  },
  {
    id: 'simple_reaction',
    gameId: 'reaction_master',
    label: 'Simple Reaction',
    techniqueId: 'reaction_time',
  },
  {
    id: 'choice_reaction',
    gameId: 'reaction_master',
    label: 'Choice Reaction',
    techniqueId: 'reaction_time',
  },
  {
    id: 'mental_rotation',
    gameId: 'spatial_rotation',
    label: 'Mental Rotation',
    techniqueId: 'spatial_rotation',
  },
  {
    id: 'shape_unfold',
    gameId: 'spatial_rotation',
    label: 'Shape Unfold',
    techniqueId: 'mental_visualization',
  },
  {
    id: 'shape_recall',
    gameId: 'visual_memory',
    label: 'Shape Recall',
    techniqueId: 'mental_visualization',
  },
  {
    id: 'grid_recall',
    gameId: 'visual_memory',
    label: 'Grid Recall',
    techniqueId: 'sequence_recall',
  },
  {
    id: 'even_prime_switch',
    gameId: 'attention_switch',
    label: 'Even/Prime Switch',
    techniqueId: 'task_switching',
  },
  {
    id: 'rule_switch',
    gameId: 'attention_switch',
    label: 'Rule Switch',
    techniqueId: 'attention_switching',
  },
  {
    id: 'odd_one_out',
    gameId: 'attention_switch',
    label: 'Odd One Out',
    techniqueId: 'selective_attention',
  },
] as const;

/* ------------------------------------------------------------------ */
/* Lookups                                                             */
/* ------------------------------------------------------------------ */

const categoryMap: ReadonlyMap<CategoryId, CategoryDefinition> = new Map(
  CATEGORIES.map((c) => [c.id, c]),
);
const techniqueMap: ReadonlyMap<TechniqueId, TechniqueDefinition> = new Map(
  TECHNIQUES.map((t) => [t.id, t]),
);
const gameMap: ReadonlyMap<GameId, GameDefinition> = new Map(GAMES.map((g) => [g.id, g]));
const subTypeMap: ReadonlyMap<SubType, SubTypeDefinition> = new Map(
  SUB_TYPES.map((s) => [s.id, s]),
);

export function isCategoryId(value: string): value is CategoryId {
  return (CATEGORY_IDS as readonly string[]).includes(value);
}

export function isTechniqueId(value: string): value is TechniqueId {
  return (TECHNIQUE_IDS as readonly string[]).includes(value);
}

export function isGameId(value: string): value is GameId {
  return (GAME_IDS as readonly string[]).includes(value);
}

export function isSubTypeId(value: string): value is SubType {
  return (SUB_TYPE_IDS as readonly string[]).includes(value);
}

export function getCategory(id: CategoryId): CategoryDefinition {
  const found = categoryMap.get(id);
  if (!found) throw new Error(`Unknown category id: ${id}`);
  return found;
}

export function getTechnique(id: TechniqueId): TechniqueDefinition {
  const found = techniqueMap.get(id);
  if (!found) throw new Error(`Unknown technique id: ${id}`);
  return found;
}

export function getGame(id: GameId): GameDefinition {
  const found = gameMap.get(id);
  if (!found) throw new Error(`Unknown game id: ${id}`);
  return found;
}

export function getSubType(id: SubType): SubTypeDefinition {
  const found = subTypeMap.get(id);
  if (!found) throw new Error(`Unknown sub-type id: ${id}`);
  return found;
}

export function getSubTypesForGame(gameId: GameId): readonly SubTypeDefinition[] {
  return SUB_TYPES.filter((s) => s.gameId === gameId);
}

export function getGamesForCategory(categoryId: CategoryId): readonly GameDefinition[] {
  return GAMES.filter(
    (g) => g.primaryCategory === categoryId || g.secondaryCategories.includes(categoryId),
  );
}

export function getTechniquesForGame(gameId: GameId): readonly TechniqueDefinition[] {
  return getGame(gameId).techniques.map((t) => getTechnique(t));
}

/**
 * Resolve the target latency for a technique. Used by the adaptive and
 * weakness engines.
 */
export function getTargetLatencyMs(techniqueId: TechniqueId): number {
  return getTechnique(techniqueId).targetLatencyMs;
}

/**
 * Resolve the technique a sub-type trains, or `null` for pure drill sub-types.
 *
 * This is the single choke point every adaptive/metric update must go through:
 * returning `null` is what prevents a drill sub-type from writing into a
 * technique SkillState it does not own.
 */
export function getTechniqueIdForSubType(subTypeId: SubType): TechniqueId | null {
  return getSubType(subTypeId).techniqueId;
}

/** Resolve the category a sub-type bills to (its game's primary category). */
export function getCategoryForSubType(subTypeId: SubType): CategoryId {
  return getGame(getSubType(subTypeId).gameId).primaryCategory;
}

/**
 * Default target latency for a sub-type.
 *
 * Uses the owning technique's target when there is one; otherwise falls back to
 * the owning category's default, so technique-free drills still get a fair bar.
 */
export function getTargetLatencyMsForSubType(subTypeId: SubType): number {
  const techniqueId = getTechniqueIdForSubType(subTypeId);
  if (techniqueId === null) return getCategory(getCategoryForSubType(subTypeId)).defaultTargetLatencyMs;
  return getTargetLatencyMs(techniqueId);
}

/* ------------------------------------------------------------------ */
/* Integrity validation                                                */
/* ------------------------------------------------------------------ */

export type RegistryIssueCode =
  | 'CATEGORY_COUNT'
  | 'TECHNIQUE_COUNT'
  | 'GAME_COUNT'
  | 'DUPLICATE_ID'
  | 'UNKNOWN_CATEGORY'
  | 'UNKNOWN_TECHNIQUE'
  | 'UNKNOWN_SUB_TYPE'
  | 'ORPHANED_TECHNIQUE'
  | 'ORPHANED_SUB_TYPE'
  | 'ORPHANED_GAME'
  | 'SUB_TYPE_GAME_MISMATCH'
  | 'CODE_MISMATCH';

export interface RegistryIssue {
  readonly code: RegistryIssueCode;
  readonly message: string;
}

/**
 * Static self-check. Returns an empty array when the registry is internally
 * consistent. Unit-tested by `registry.test.ts`.
 */
export function validateRegistry(): readonly RegistryIssue[] {
  const issues: RegistryIssue[] = [];

  if (CATEGORIES.length !== 6) {
    issues.push({
      code: 'CATEGORY_COUNT',
      message: `Expected 6 categories, got ${CATEGORIES.length}`,
    });
  }
  if (TECHNIQUES.length !== 12) {
    issues.push({
      code: 'TECHNIQUE_COUNT',
      message: `Expected 12 techniques, got ${TECHNIQUES.length}`,
    });
  }
  if (GAMES.length !== 10) {
    issues.push({ code: 'GAME_COUNT', message: `Expected 10 games, got ${GAMES.length}` });
  }

  const assertUnique = <T extends { id: string }>(items: readonly T[], label: string): void => {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(item.id)) {
        issues.push({ code: 'DUPLICATE_ID', message: `Duplicate ${label} id: ${item.id}` });
      }
      seen.add(item.id);
    }
  };

  assertUnique(CATEGORIES, 'category');
  assertUnique(TECHNIQUES, 'technique');
  assertUnique(GAMES, 'game');
  assertUnique(SUB_TYPES, 'sub-type');

  // Every declared id constant must have a definition, and vice versa.
  for (const id of CATEGORY_IDS) {
    if (!categoryMap.has(id)) {
      issues.push({ code: 'UNKNOWN_CATEGORY', message: `Missing definition for category ${id}` });
    }
  }
  for (const id of TECHNIQUE_IDS) {
    if (!techniqueMap.has(id)) {
      issues.push({ code: 'UNKNOWN_TECHNIQUE', message: `Missing definition for technique ${id}` });
    }
  }
  for (const id of SUB_TYPE_IDS) {
    if (!subTypeMap.has(id)) {
      issues.push({ code: 'UNKNOWN_SUB_TYPE', message: `Missing definition for sub-type ${id}` });
    }
  }

  // GAMES codes must line up 1:1 with GAME_CODES in declaration order.
  GAMES.forEach((game, index) => {
    const expected = GAME_CODES[index];
    if (expected !== undefined && game.code !== expected) {
      issues.push({
        code: 'CODE_MISMATCH',
        message: `Game at index ${index} has code ${game.code}, expected ${expected}`,
      });
    }
  });

  const referencedTechniques = new Set<TechniqueId>();
  const referencedSubTypes = new Set<SubType>();
  const referencedGames = new Set<GameId>();

  for (const game of GAMES) {
    referencedGames.add(game.id);

    const ownCategories: readonly CategoryId[] = [game.primaryCategory, ...game.secondaryCategories];
    for (const cat of ownCategories) {
      if (!categoryMap.has(cat)) {
        issues.push({
          code: 'UNKNOWN_CATEGORY',
          message: `Game ${game.id} references unknown category ${cat}`,
        });
      }
    }

    for (const tech of game.techniques) {
      referencedTechniques.add(tech);
      if (!techniqueMap.has(tech)) {
        issues.push({
          code: 'UNKNOWN_TECHNIQUE',
          message: `Game ${game.id} references unknown technique ${tech}`,
        });
      }
    }

    for (const sub of game.subTypes) {
      referencedSubTypes.add(sub);
      if (!subTypeMap.has(sub)) {
        issues.push({
          code: 'UNKNOWN_SUB_TYPE',
          message: `Game ${game.id} references unknown sub-type ${sub}`,
        });
      }
    }

    // A game may legitimately train no named technique (pure drill, e.g. G01),
    // but only if EVERY one of its sub-types is also technique-free. Otherwise
    // the game would silently write into nobody's SkillState.
    if (game.techniques.length === 0) {
      const drilledTechniques = game.subTypes
        .map((sub) => subTypeMap.get(sub)?.techniqueId)
        .filter((t): t is TechniqueId => t !== null && t !== undefined);

      if (drilledTechniques.length > 0) {
        issues.push({
          code: 'ORPHANED_GAME',
          message:
            `Game ${game.id} declares no techniques but its sub-types reference ` +
            `${[...new Set(drilledTechniques)].join(', ')}`,
        });
      }
    }

    if (game.subTypes.length === 0) {
      issues.push({ code: 'ORPHANED_GAME', message: `Game ${game.id} has no sub-types` });
    }
  }

  // Orphan detection: anything declared but never reachable from a game.
  for (const tech of TECHNIQUES) {
    if (!referencedTechniques.has(tech.id)) {
      issues.push({
        code: 'ORPHANED_TECHNIQUE',
        message: `Technique ${tech.id} is not exercised by any game`,
      });
    }
  }
  for (const sub of SUB_TYPES) {
    if (!referencedSubTypes.has(sub.id)) {
      issues.push({ code: 'ORPHANED_SUB_TYPE', message: `Sub-type ${sub.id} is not in any game` });
    }
  }
  for (const id of GAME_IDS) {
    if (!referencedGames.has(id)) {
      issues.push({ code: 'ORPHANED_GAME', message: `Game id ${id} has no definition` });
    }
  }

  // Sub-type <-> game cross-check.
  for (const sub of SUB_TYPES) {
    const game = gameMap.get(sub.gameId);
    if (!game) {
      issues.push({
        code: 'SUB_TYPE_GAME_MISMATCH',
        message: `Sub-type ${sub.id} points at unknown game ${sub.gameId}`,
      });
      continue;
    }
    if (!game.subTypes.includes(sub.id)) {
      issues.push({
        code: 'SUB_TYPE_GAME_MISMATCH',
        message: `Sub-type ${sub.id} is not listed under game ${sub.gameId}`,
      });
    }
    // A `null` technique is legal only when the owning game also declares none.
    if (sub.techniqueId === null) {
      if (game.techniques.length > 0) {
        issues.push({
          code: 'SUB_TYPE_GAME_MISMATCH',
          message:
            `Sub-type ${sub.id} is technique-free but game ${sub.gameId} ` +
            `declares ${game.techniques.join(', ')}`,
        });
      }
    } else if (!game.techniques.includes(sub.techniqueId)) {
      issues.push({
        code: 'SUB_TYPE_GAME_MISMATCH',
        message: `Sub-type ${sub.id} uses technique ${sub.techniqueId} which game ${sub.gameId} does not list`,
      });
    }
  }

  return issues;
}