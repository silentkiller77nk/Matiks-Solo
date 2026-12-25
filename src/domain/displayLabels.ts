/**
 * Human-readable display metadata for all games and sub-types.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 * Exhaustively typed against `GameId` and `SubType` from `./types` so adding a
 * new game or sub-type fails compilation until display copy is added.
 */

import type { GameCode, GameId, SubType } from './types';

export type SkillGroup = 'Memory' | 'Attention' | 'Reasoning' | 'Speed' | 'Spatial';

export interface GameDisplayMeta {
  readonly code: GameCode;
  readonly title: string;
  readonly shortInstruction: string;
  readonly skillGroup: SkillGroup;
}

export const GAME_DISPLAY_META: Readonly<Record<GameId, GameDisplayMeta>> = {
  mental_math_arena: {
    code: 'G01',
    title: 'Mental Math Arena',
    shortInstruction: 'Solve rapid arithmetic prompts accurately.',
    skillGroup: 'Speed',
  },
  sequence_memory: {
    code: 'G02',
    title: 'Sequence Memory',
    shortInstruction: 'Recall digit sequences forward or in reverse.',
    skillGroup: 'Memory',
  },
  logic_challenge: {
    code: 'G03',
    title: 'Logic Challenge',
    shortInstruction: 'Spot patterns and solve deduction prompts.',
    skillGroup: 'Reasoning',
  },
  grid_puzzle: {
    code: 'G04',
    title: 'Grid Puzzle',
    shortInstruction: 'Fill missing cells using row and column rules.',
    skillGroup: 'Reasoning',
  },
  dual_n_back: {
    code: 'G05',
    title: 'Dual N-Back',
    shortInstruction: 'Match position and audio clues N steps back.',
    skillGroup: 'Memory',
  },
  stroop_challenge: {
    code: 'G06',
    title: 'Stroop Challenge',
    shortInstruction: 'Tap the ink color and ignore conflicting text.',
    skillGroup: 'Attention',
  },
  reaction_master: {
    code: 'G07',
    title: 'Reaction Master',
    shortInstruction: 'Tap swiftly on go cues and hold on stop cues.',
    skillGroup: 'Speed',
  },
  spatial_rotation: {
    code: 'G08',
    title: 'Spatial Rotation',
    shortInstruction: 'Mentally rotate and match target 2D/3D shapes.',
    skillGroup: 'Spatial',
  },
  visual_memory: {
    code: 'G09',
    title: 'Visual Memory',
    shortInstruction: 'Memorize highlighted shapes and grid positions.',
    skillGroup: 'Memory',
  },
  attention_switch: {
    code: 'G10',
    title: 'Attention Switch',
    shortInstruction: 'Switch classification rules accurately mid-run.',
    skillGroup: 'Attention',
  },
};

export const SUBTYPE_DISPLAY_LABELS: Readonly<Record<SubType, string>> = {
  chain_sum: 'Chain Sum',
  mul_grid: 'Multiplication Grid',
  cross_math: 'Cross Math',
  division_round: 'Division Round',
  forward_span: 'Forward Span',
  reverse_span: 'Reverse Span',
  syllogism: 'Syllogism',
  pattern_completion: 'Pattern Completion',
  number_pattern: 'Number Pattern',
  grid_fill: 'Grid Fill',
  missing_cell_sum: 'Missing Cell Sum',
  dual_n_back: 'Dual N-Back',
  color_word_conflict: 'Color Word Conflict',
  selective_probe: 'Selective Probe',
  simple_reaction: 'Simple Reaction',
  choice_reaction: 'Choice Reaction',
  mental_rotation: 'Mental Rotation',
  shape_unfold: 'Shape Unfold',
  shape_recall: 'Shape Recall',
  grid_recall: 'Grid Recall',
  even_prime_switch: 'Even / Prime Switch',
  rule_switch: 'Rule Switch',
  odd_one_out: 'Odd One Out',
};

function isKnownSubType(value: string): value is SubType {
  return Object.prototype.hasOwnProperty.call(SUBTYPE_DISPLAY_LABELS, value);
}

/**
 * Format any sub-type identifier into clean human-readable text.
 * Known IDs resolve directly from `SUBTYPE_DISPLAY_LABELS`; unknown keys fall
 * back safely to title case without underscores.
 */
export function formatSubTypeLabel(subType: string): string {
  if (isKnownSubType(subType)) {
    return SUBTYPE_DISPLAY_LABELS[subType];
  }
  return subType
    .replace(/_/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}
