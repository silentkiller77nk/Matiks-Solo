import { describe, expect, it } from 'vitest';

import {
  CATEGORIES,
  GAMES,
  SUB_TYPES,
  TECHNIQUES,
  getGame,
  getGamesForCategory,
  getSubType,
  getSubTypesForGame,
  getTargetLatencyMs,
  isCategoryId,
  isGameId,
  isSubTypeId,
  isTechniqueId,
  validateRegistry,
} from '../registry';
import { CATEGORY_IDS, GAME_IDS, SUB_TYPE_IDS, TECHNIQUE_IDS } from '../types';

describe('registry completeness', () => {
  it('exposes exactly 6 categories', () => {
    expect(CATEGORIES).toHaveLength(6);
    expect(CATEGORY_IDS).toHaveLength(6);
    expect(new Set(CATEGORY_IDS).size).toBe(6);
  });

  it('has the exact six category ids', () => {
    expect([...CATEGORY_IDS].sort()).toEqual(
      ['attention', 'logic', 'mathematics', 'memory', 'puzzle', 'speed'].sort(),
    );
  });

  it('exposes exactly 12 techniques', () => {
    expect(TECHNIQUES).toHaveLength(12);
    expect(TECHNIQUE_IDS).toHaveLength(12);
    expect(new Set(TECHNIQUE_IDS).size).toBe(12);
  });

  it('has the exact twelve technique ids', () => {
    expect([...TECHNIQUE_IDS].sort()).toEqual(
      [
        'attention_switching',
        'dual_n_back',
        'logical_deduction',
        'mental_visualization',
        'pattern_recognition',
        'reaction_time',
        'reverse_memory',
        'selective_attention',
        'sequence_recall',
        'spatial_rotation',
        'stroop_test',
        'task_switching',
      ].sort(),
    );
  });

  it('exposes exactly 10 games', () => {
    expect(GAMES).toHaveLength(10);
    expect(GAME_IDS).toHaveLength(10);
    expect(new Set(GAME_IDS).size).toBe(10);
  });

  it('maps G01..G10 codes 1:1 onto the game ids', () => {
    expect(GAMES.map((g) => g.code)).toEqual([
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
    ]);
  });

  it('passes its own integrity check with zero issues', () => {
    expect(validateRegistry()).toEqual([]);
  });

  it('has zero orphaned ids of any kind', () => {
    const orphanCodes = [
      'ORPHANED_TECHNIQUE',
      'ORPHANED_SUB_TYPE',
      'ORPHANED_GAME',
      'UNKNOWN_CATEGORY',
      'UNKNOWN_TECHNIQUE',
      'UNKNOWN_SUB_TYPE',
    ];
    const orphaned = validateRegistry().filter((i) => orphanCodes.includes(i.code));
    expect(orphaned).toEqual([]);
  });

  it('defines a sub-type entry for every declared sub-type id', () => {
    expect(SUB_TYPES).toHaveLength(SUB_TYPE_IDS.length);
    for (const id of SUB_TYPE_IDS) {
      expect(() => getSubType(id)).not.toThrow();
    }
  });

  it('covers every technique with at least one game', () => {
    const referenced = new Set(GAMES.flatMap((g) => [...g.techniques]));
    for (const id of TECHNIQUE_IDS) {
      expect(referenced.has(id)).toBe(true);
    }
  });

  it('covers every sub-type with exactly one owning game', () => {
    for (const sub of SUB_TYPES) {
      const owners = GAMES.filter((g) => g.subTypes.includes(sub.id));
      expect(owners).toHaveLength(1);
      expect(owners[0]?.id).toBe(sub.gameId);
    }
  });
});

describe('registry mappings', () => {
  const expectedCategories: Record<string, string> = {
    mental_math_arena: 'mathematics',
    sequence_memory: 'memory',
    logic_challenge: 'logic',
    grid_puzzle: 'puzzle',
    dual_n_back: 'memory',
    stroop_challenge: 'attention',
    reaction_master: 'speed',
    spatial_rotation: 'puzzle',
    visual_memory: 'memory',
    attention_switch: 'attention',
  };

  it.each(Object.entries(expectedCategories))(
    'maps %s to category %s',
    (gameId, categoryId) => {
      expect(getGame(gameId as never).primaryCategory).toBe(categoryId);
    },
  );

  it('gives G10 both attention and speed as trained categories', () => {
    const g10 = getGame('attention_switch');
    expect(g10.primaryCategory).toBe('attention');
    expect(g10.secondaryCategories).toContain('speed');
  });

  it('maps G02 to sequence_recall + reverse_memory', () => {
    expect(getGame('sequence_memory').techniques).toEqual(['sequence_recall', 'reverse_memory']);
  });

  it('maps G03 to pattern_recognition + logical_deduction', () => {
    expect(getGame('logic_challenge').techniques).toEqual([
      'pattern_recognition',
      'logical_deduction',
    ]);
  });

  it('maps G06 to stroop_test + selective_attention', () => {
    expect(getGame('stroop_challenge').techniques).toEqual(['stroop_test', 'selective_attention']);
  });

  it('maps G08 to spatial_rotation + mental_visualization', () => {
    expect(getGame('spatial_rotation').techniques).toEqual([
      'spatial_rotation',
      'mental_visualization',
    ]);
  });

  it('maps G10 to attention_switching + task_switching + selective_attention', () => {
    expect(getGame('attention_switch').techniques).toEqual([
      'attention_switching',
      'task_switching',
      'selective_attention',
    ]);
  });

  it('stores the documented sub-type keys', () => {
    // G01 is pure arithmetic: `number_pattern` belongs to Logic (G03), not here.
    expect(getGame('mental_math_arena').subTypes).toEqual([
      'chain_sum',
      'mul_grid',
      'cross_math',
      'division_round',
    ]);
    expect(getGame('logic_challenge').subTypes).toContain('syllogism');
    expect(getGame('logic_challenge').subTypes).toContain('number_pattern');
    expect(getGame('grid_puzzle').subTypes).toContain('grid_fill');
    expect(getGame('grid_puzzle').subTypes).toContain('missing_cell_sum');
    expect(getGame('attention_switch').subTypes).toContain('even_prime_switch');
    expect(getGame('stroop_challenge').subTypes).toContain('color_word_conflict');
  });

  it('keeps G01 arithmetic free of any named technique', () => {
    // This is the structural guarantee behind the G01 spillover fix: with no
    // technique declared, G01 can never write a technique SkillState.
    expect(getGame('mental_math_arena').techniques).toEqual([]);

    for (const subId of getGame('mental_math_arena').subTypes) {
      expect(getSubType(subId).techniqueId, `${subId} must be technique-free`).toBeNull();
    }
  });

  it('still lets G03 own pattern_recognition', () => {
    expect(getGame('logic_challenge').techniques).toContain('pattern_recognition');
    expect(getSubType('pattern_completion').techniqueId).toBe('pattern_recognition');
    expect(getSubType('number_pattern').techniqueId).toBe('pattern_recognition');
  });

  it('finds every sub-type through its game', () => {
    for (const game of GAMES) {
      const subs = getSubTypesForGame(game.id);
      expect(subs.length).toBeGreaterThan(0);
      for (const sub of subs) {
        expect(game.subTypes).toContain(sub.id);
      }
    }
  });

  it('finds every game that trains a category', () => {
    const speedGames = getGamesForCategory('speed').map((g) => g.id);
    expect(speedGames).toContain('reaction_master');
    expect(speedGames).toContain('attention_switch');
    expect(getGamesForCategory('mathematics').map((g) => g.id)).toEqual(['mental_math_arena']);
  });
});

describe('registry lookups', () => {
  it('resolves target latencies for techniques', () => {
    expect(getTargetLatencyMs('reaction_time')).toBe(400);
    expect(getTargetLatencyMs('logical_deduction')).toBe(9000);
  });

  it('type-guards identifiers', () => {
    expect(isCategoryId('mathematics')).toBe(true);
    expect(isCategoryId('nope')).toBe(false);
    expect(isTechniqueId('stroop_test')).toBe(true);
    expect(isGameId('grid_puzzle')).toBe(true);
    expect(isSubTypeId('even_prime_switch')).toBe(true);
    expect(isSubTypeId('not_a_sub_type')).toBe(false);
  });

  it('throws on unknown ids instead of returning undefined', () => {
    expect(() => getGame('nope' as never)).toThrow(/Unknown game id/);
    expect(() => getSubType('nope' as never)).toThrow(/Unknown sub-type id/);
  });
});