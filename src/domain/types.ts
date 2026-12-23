/**
 * Matiks Solo — Core domain types.
 *
 * PURE TYPESCRIPT. This module MUST NOT import React, the DOM, or localStorage.
 * It is the single source of truth for every identifier used across the app.
 */

/* ------------------------------------------------------------------ */
/* Categories                                                          */
/* ------------------------------------------------------------------ */

/** The six cognitive categories. Closed set — exactly six. */
export const CATEGORY_IDS = [
  'mathematics',
  'memory',
  'logic',
  'puzzle',
  'attention',
  'speed',
] as const;

export type CategoryId = (typeof CATEGORY_IDS)[number];

/* ------------------------------------------------------------------ */
/* Techniques                                                          */
/* ------------------------------------------------------------------ */

/** The twelve cognitive techniques. Closed set — exactly twelve. */
export const TECHNIQUE_IDS = [
  'dual_n_back',
  'stroop_test',
  'reaction_time',
  'pattern_recognition',
  'spatial_rotation',
  'sequence_recall',
  'reverse_memory',
  'attention_switching',
  'mental_visualization',
  'logical_deduction',
  'selective_attention',
  'task_switching',
] as const;

export type TechniqueId = (typeof TECHNIQUE_IDS)[number];

/* ------------------------------------------------------------------ */
/* Games                                                               */
/* ------------------------------------------------------------------ */

/** The ten games. Closed set — exactly ten. */
export const GAME_IDS = [
  'mental_math_arena',
  'sequence_memory',
  'logic_challenge',
  'grid_puzzle',
  'dual_n_back',
  'stroop_challenge',
  'reaction_master',
  'spatial_rotation',
  'visual_memory',
  'attention_switch',
] as const;

export type GameId = (typeof GAME_IDS)[number];

/** Human-facing game codes, G01..G10, aligned 1:1 with GAME_IDS order. */
export const GAME_CODES = [
  'G01',
  'G02',
  'G03',
  'G04',
  'G05',
  'G06',
  'G07',
  'G08',
  'G09',
  'G10',
] as const;

export type GameCode = (typeof GAME_CODES)[number];

/* ------------------------------------------------------------------ */
/* Sub-types                                                           */
/* ------------------------------------------------------------------ */

/**
 * Every playable sub-type across all ten games. Closed set so the
 * weakness engine can type-check bucket keys at compile time.
 */
export const SUB_TYPE_IDS = [
  // G01 mental_math_arena — pure arithmetic, category-only (no technique)
  'chain_sum',
  'mul_grid',
  'cross_math',
  'division_round',
  // G02 sequence_memory
  'forward_span',
  'reverse_span',
  // G03 logic_challenge
  'syllogism',
  'pattern_completion',
  'number_pattern',
  // G04 grid_puzzle
  'grid_fill',
  'missing_cell_sum',
  // G05 dual_n_back
  'dual_n_back',
  // G06 stroop_challenge
  'color_word_conflict',
  'selective_probe',
  // G07 reaction_master
  'simple_reaction',
  'choice_reaction',
  // G08 spatial_rotation
  'mental_rotation',
  'shape_unfold',
  // G09 visual_memory
  'shape_recall',
  'grid_recall',
  // G10 attention_switch
  'even_prime_switch',
  'rule_switch',
  'odd_one_out',
] as const;

export type SubType = (typeof SUB_TYPE_IDS)[number];

/* ------------------------------------------------------------------ */
/* Misc primitives                                                     */
/* ------------------------------------------------------------------ */

/**
 * `ranked` and `ranked_bot` matches mutate Elo. `practice_bot` is the ONLY
 * mode that zeroes the K factor (see `elo.ts`).
 *
 * `ranked_bot` exists so a duel against a simulated opponent is explicitly
 * rated — it must never be confused with `practice_bot`, which is free.
 */
export type GameMode = 'ranked' | 'ranked_bot' | 'practice_bot';

/** Modes that move the Elo ladder. */
export const RATED_MODES: readonly GameMode[] = ['ranked', 'ranked_bot'];

/** True when a mode mutates ratings. */
export function isRatedMode(mode: GameMode): boolean {
  return RATED_MODES.includes(mode);
}

export const MIN_DIFFICULTY_LEVEL = 1;
export const MAX_DIFFICULTY_LEVEL = 10;

/** Difficulty level, kept as a plain number and range-validated. */
export type DifficultyLevel = number;

/** Composite weakness bucket key: `${gameId}::${subType}::L${level}`. */
export type BucketKey = string;

/** ISO-8601 timestamp, or a local `YYYY-MM-DD` day key for streaks. */
export type IsoDate = string;
export type DateKey = string;

/* ------------------------------------------------------------------ */
/* Logs                                                                */
/* ------------------------------------------------------------------ */

/** A single answered question inside a game round. */
export interface AttemptLog {
  readonly id: string;
  /** ISO-8601 timestamp of when the attempt was recorded. */
  readonly at: IsoDate;
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly level: DifficultyLevel;
  /** Primary category the attempt is billed to. */
  readonly categoryId: CategoryId;
  /**
   * Cognitive technique the attempt trains, or `null` for pure drill sub-types
   * (e.g. G01 arithmetic) that belong to a category but to no named technique.
   *
   * A `null` technique is what stops arithmetic from writing into a technique
   * SkillState shared with another game — see the G01 spillover regression test.
   */
  readonly techniqueId: TechniqueId | null;
  readonly correct: boolean;
  /** Milliseconds between stimulus presentation and answer submission. */
  readonly latencyMs: number;
}

/** A completed game session. */
export interface SessionLog {
  readonly id: string;
  readonly gameId: GameId;
  readonly categoryId: CategoryId;
  readonly mode: GameMode;
  readonly startedAt: IsoDate;
  readonly endedAt: IsoDate;
  readonly durationMs: number;
  readonly roundsPlayed: number;
  readonly correct: number;
  readonly score: number;
}

/** Outcome of a single head-to-head round. */
export interface RoundOutcome {
  readonly roundIndex: number;
  readonly winnerId: string | null;
  readonly pointsAwarded: number;
}

/** Aggregate result of a ranked match between two players. */
export interface MatchResultLog {
  readonly id: string;
  readonly gameId: GameId;
  readonly categoryId: CategoryId;
  readonly mode: GameMode;
  readonly playedAt: IsoDate;
  readonly playerIds: readonly string[];
  readonly rounds: readonly RoundOutcome[];
  /** Elo delta actually applied to the local player. */
  readonly eloDelta: number;
}