import { describe, expect, it } from 'vitest';

import {
  FLEXIBILITY_TECHNIQUES,
  LOW_CONFIDENCE_SAMPLES,
  MAX_SWITCH_PENALTY,
  METRIC_DISCLAIMER,
  METRIC_KEYS,
  METRIC_LABELS,
  MEDIUM_CONFIDENCE_SAMPLES,
  WORKING_MEMORY_TECHNIQUES,
  accuracyRate,
  accuracyScore,
  computeAttentionPerformance,
  computeCognitiveFlexibility,
  computeDashboardMetrics,
  computeDailyTrainingDurationSec,
  computeLogicalReasoningAccuracy,
  computeMathematicalAccuracy,
  computeProcessingSpeed,
  computeSpatialReasoningPerformance,
  computeWorkingMemoryScore,
  confidenceFor,
  latencyScore,
  lowConfidenceMetrics,
  meanLatency,
  metricValues,
} from '../metrics';
import type { AttemptLog, SessionLog } from '../types';

let counter = 0;

/** Build a synthetic attempt log with sensible defaults. */
function attempt(over: Partial<AttemptLog> = {}): AttemptLog {
  counter += 1;
  return {
    id: `a${counter}`,
    at: '2026-03-15T10:00:00.000Z',
    gameId: 'mental_math_arena',
    subType: 'chain_sum',
    level: 1,
    categoryId: 'mathematics',
    techniqueId: 'pattern_recognition',
    correct: true,
    latencyMs: 1000,
    ...over,
  };
}

/** Build `n` attempts where the first `correctCount` are correct. */
function makeAttempts(
  n: number,
  correctCount: number,
  latencyMs: number,
  over: Partial<AttemptLog> = {},
): AttemptLog[] {
  return Array.from({ length: n }, (_, i) =>
    attempt({ ...over, correct: i < correctCount, latencyMs }),
  );
}

describe('METRIC_DISCLAIMER', () => {
  it('is a substantial string', () => {
    expect(typeof METRIC_DISCLAIMER).toBe('string');
    expect(METRIC_DISCLAIMER.length).toBeGreaterThan(100);
  });

  it('states these are NOT medical assessments', () => {
    expect(METRIC_DISCLAIMER).toMatch(/NOT medical assessments/i);
  });

  it('states these are NOT standardized IQ scores', () => {
    expect(METRIC_DISCLAIMER).toMatch(/NOT standardized IQ scores/i);
  });

  it('states these are NOT diagnoses', () => {
    expect(METRIC_DISCLAIMER).toMatch(/NOT diagnoses/i);
  });

  it('clarifies they are estimates from game performance', () => {
    expect(METRIC_DISCLAIMER).toMatch(
      /estimates derived from your performance in Matiks Solo games/i,
    );
  });

  it('warns against medical, educational, hiring or insurance use', () => {
    expect(METRIC_DISCLAIMER).toMatch(/medical, educational, hiring, or insurance decisions/i);
  });

  it('points the user at a qualified professional', () => {
    expect(METRIC_DISCLAIMER).toMatch(/qualified healthcare professional/i);
  });
});

describe('metric registry', () => {
  it('exposes exactly the eight documented metrics', () => {
    expect(METRIC_KEYS).toHaveLength(8);
    expect([...METRIC_KEYS].sort()).toEqual(
      [
        'attentionPerformance',
        'cognitiveFlexibility',
        'dailyTrainingDurationSec',
        'logicalReasoningAccuracy',
        'mathematicalAccuracy',
        'processingSpeed',
        'spatialReasoningPerformance',
        'workingMemoryScore',
      ].sort(),
    );
  });

  it('gives every metric a label', () => {
    for (const key of METRIC_KEYS) {
      expect(METRIC_LABELS[key]).toBeTruthy();
    }
  });

  it('groups the documented technique sets', () => {
    expect(WORKING_MEMORY_TECHNIQUES).toEqual(['dual_n_back', 'reverse_memory', 'sequence_recall']);
    expect(FLEXIBILITY_TECHNIQUES).toEqual(['attention_switching', 'task_switching']);
  });
});

describe('confidence thresholds', () => {
  it('classifies sample counts', () => {
    expect(confidenceFor(0)).toBe('low');
    expect(confidenceFor(LOW_CONFIDENCE_SAMPLES - 1)).toBe('low');
    expect(confidenceFor(LOW_CONFIDENCE_SAMPLES)).toBe('medium');
    expect(confidenceFor(MEDIUM_CONFIDENCE_SAMPLES - 1)).toBe('medium');
    expect(confidenceFor(MEDIUM_CONFIDENCE_SAMPLES)).toBe('high');
  });
});

describe('scoring helpers', () => {
  it('maps accuracy onto 0-100', () => {
    expect(accuracyScore(0)).toBe(0);
    expect(accuracyScore(0.5)).toBe(50);
    expect(accuracyScore(1)).toBe(100);
    expect(accuracyScore(5)).toBe(100);
    expect(accuracyScore(-1)).toBe(0);
  });

  it('maps latency against the target', () => {
    expect(latencyScore(500, 500)).toBe(100); // at target
    expect(latencyScore(250, 500)).toBe(100); // faster than target, clamped
    expect(latencyScore(1000, 500)).toBe(0); // 2x target
    expect(latencyScore(750, 500)).toBe(50); // 1.5x target
    expect(latencyScore(0, 500)).toBe(100);
  });

  it('computes means and rates safely', () => {
    expect(meanLatency([])).toBe(0);
    expect(accuracyRate([])).toBe(0);
    expect(meanLatency([attempt({ latencyMs: 100 }), attempt({ latencyMs: 300 })])).toBe(200);
    expect(accuracyRate(makeAttempts(4, 3, 100))).toBe(0.75);
  });
});

describe('computeMathematicalAccuracy', () => {
  it('is pure accuracy over mathematics attempts', () => {
    // 9 attempts sits just below the 10-sample confidence boundary.
    const logs = makeAttempts(9, 7, 5000, { categoryId: 'mathematics' });
    const result = computeMathematicalAccuracy(logs);

    expect(result.value).toBeCloseTo(77.8, 1);
    expect(result.sampleCount).toBe(9);
    expect(result.confidence).toBe('low');
    expect(result.unit).toBe('score');
  });

  it('reaches medium confidence at exactly 10 samples', () => {
    const result = computeMathematicalAccuracy(
      makeAttempts(LOW_CONFIDENCE_SAMPLES, 8, 5000, { categoryId: 'mathematics' }),
    );

    expect(result.value).toBe(80);
    expect(result.sampleCount).toBe(10);
    expect(result.confidence).toBe('medium');
  });

  it('ignores attempts from other categories', () => {
    const logs = [
      ...makeAttempts(10, 10, 1000, { categoryId: 'mathematics' }),
      ...makeAttempts(10, 0, 1000, {
        categoryId: 'logic',
        gameId: 'logic_challenge',
        subType: 'syllogism',
        techniqueId: 'logical_deduction',
      }),
    ];
    expect(computeMathematicalAccuracy(logs).value).toBe(100);
  });

  it('reports zero with no data', () => {
    const result = computeMathematicalAccuracy([]);
    expect(result.value).toBe(0);
    expect(result.sampleCount).toBe(0);
    expect(result.basis).toMatch(/No mathematics attempts/);
  });
});

describe('computeLogicalReasoningAccuracy', () => {
  it('is pure accuracy over logic attempts', () => {
    const logs = makeAttempts(20, 15, 4000, {
      categoryId: 'logic',
      gameId: 'logic_challenge',
      subType: 'syllogism',
      techniqueId: 'logical_deduction',
    });
    const result = computeLogicalReasoningAccuracy(logs);

    expect(result.value).toBe(75);
    expect(result.sampleCount).toBe(20);
    expect(result.confidence).toBe('medium');
  });

  it('reports zero with no data', () => {
    expect(computeLogicalReasoningAccuracy([]).value).toBe(0);
  });
});

describe('computeWorkingMemoryScore', () => {
  const wmOver = {
    categoryId: 'memory' as const,
    gameId: 'dual_n_back' as const,
    subType: 'dual_n_back' as const,
    techniqueId: 'dual_n_back' as const,
  };

  it('only counts working-memory techniques', () => {
    const wm = makeAttempts(10, 10, 2000, wmOver);
    const noise = makeAttempts(10, 0, 1000, { techniqueId: 'pattern_recognition' });

    const result = computeWorkingMemoryScore([...wm, ...noise]);
    expect(result.sampleCount).toBe(10);
    expect(result.value).toBeGreaterThan(90);
  });

  it('drops the score when latency blows past the target', () => {
    const fast = makeAttempts(10, 10, 1000, wmOver);
    const slow = fast.map((a) => ({ ...a, latencyMs: 20_000 }));

    expect(computeWorkingMemoryScore(slow).value).toBeLessThan(
      computeWorkingMemoryScore(fast).value,
    );
  });

  it('reports zero with no data', () => {
    expect(computeWorkingMemoryScore([]).value).toBe(0);
  });
});

describe('computeProcessingSpeed', () => {
  const speedOver = {
    categoryId: 'speed' as const,
    gameId: 'reaction_master' as const,
    subType: 'simple_reaction' as const,
    techniqueId: 'reaction_time' as const,
  };

  it('rewards fast reaction-time trials', () => {
    const fast = makeAttempts(20, 20, 250, speedOver);
    const slow = fast.map((a) => ({ ...a, latencyMs: 1200 }));

    expect(computeProcessingSpeed(fast).value).toBeGreaterThan(
      computeProcessingSpeed(slow).value,
    );
    expect(computeProcessingSpeed(fast).sampleCount).toBe(20);
  });

  it('reports zero with no data', () => {
    expect(computeProcessingSpeed([]).value).toBe(0);
  });
});

describe('computeSpatialReasoningPerformance', () => {
  it('counts puzzle and spatial/visualization attempts', () => {
    const logs = [
      ...makeAttempts(10, 9, 3000, {
        categoryId: 'puzzle',
        gameId: 'spatial_rotation',
        subType: 'mental_rotation',
        techniqueId: 'spatial_rotation',
      }),
      ...makeAttempts(10, 7, 3000, {
        categoryId: 'puzzle',
        gameId: 'grid_puzzle',
        subType: 'grid_fill',
        techniqueId: 'mental_visualization',
      }),
    ];

    const result = computeSpatialReasoningPerformance(logs);
    expect(result.sampleCount).toBe(20);
    expect(result.value).toBeGreaterThan(0);
  });

  it('reports zero with no data', () => {
    expect(computeSpatialReasoningPerformance([]).value).toBe(0);
  });
});

describe('computeAttentionPerformance', () => {
  it('counts attention-category attempts', () => {
    const logs = makeAttempts(10, 6, 1200, {
      categoryId: 'attention',
      gameId: 'stroop_challenge',
      subType: 'color_word_conflict',
      techniqueId: 'stroop_test',
    });

    const result = computeAttentionPerformance(logs);
    expect(result.sampleCount).toBe(10);
    expect(result.value).toBeGreaterThan(0);
    expect(result.value).toBeLessThan(100);
  });

  it('reports zero with no data', () => {
    expect(computeAttentionPerformance([]).value).toBe(0);
  });
});

describe('computeCognitiveFlexibility', () => {
  const base = {
    categoryId: 'attention' as const,
    gameId: 'attention_switch' as const,
  };

  it('applies a penalty when switch trials are slower', () => {
    const nonSwitch = makeAttempts(10, 10, 1000, {
      ...base,
      subType: 'odd_one_out',
      techniqueId: 'selective_attention',
    });
    const switchFast = makeAttempts(10, 10, 1000, {
      ...base,
      subType: 'rule_switch',
      techniqueId: 'attention_switching',
    });
    const switchSlow = switchFast.map((a) => ({ ...a, latencyMs: 3000 }));

    const withoutCost = computeCognitiveFlexibility([...nonSwitch, ...switchFast]).value;
    const withCost = computeCognitiveFlexibility([...nonSwitch, ...switchSlow]).value;

    expect(withCost).toBeLessThan(withoutCost);
    expect(withoutCost - withCost).toBeGreaterThan(0);
    expect(withoutCost - withCost).toBeLessThanOrEqual(MAX_SWITCH_PENALTY);
  });

  it('never penalises below zero', () => {
    const nonSwitch = makeAttempts(10, 0, 1000, {
      ...base,
      subType: 'odd_one_out',
      techniqueId: 'selective_attention',
    });
    const switchSlow = makeAttempts(10, 0, 100_000, {
      ...base,
      subType: 'rule_switch',
      techniqueId: 'attention_switching',
    });

    expect(computeCognitiveFlexibility([...nonSwitch, ...switchSlow]).value).toBeGreaterThanOrEqual(
      0,
    );
  });

  it('reports zero with no data', () => {
    expect(computeCognitiveFlexibility([]).value).toBe(0);
  });
});

describe('computeDailyTrainingDurationSec', () => {
  const makeSession = (over: Partial<SessionLog> = {}): SessionLog => ({
    id: `s${counter++}`,
    gameId: 'mental_math_arena',
    categoryId: 'mathematics',
    mode: 'ranked',
    startedAt: '2026-03-15T10:00:00.000Z',
    endedAt: '2026-03-15T10:05:00.000Z',
    durationMs: 300_000,
    roundsPlayed: 10,
    correct: 8,
    score: 8,
    ...over,
  });

  const dayKey = new Date(2026, 2, 15, 12, 0, 0).toLocaleDateString('en-CA');

  it('sums session durations for the given local day', () => {
    const logs = [makeSession({ durationMs: 300_000 }), makeSession({ durationMs: 120_000 })];

    const result = computeDailyTrainingDurationSec(logs, dayKey);
    expect(result.unit).toBe('seconds');
    expect(result.value).toBe(420);
    expect(result.sampleCount).toBe(2);
  });

  it('excludes sessions from other days', () => {
    const logs = [
      makeSession({ durationMs: 300_000 }),
      makeSession({
        startedAt: '2020-01-01T10:00:00.000Z',
        endedAt: '2020-01-01T10:10:00.000Z',
        durationMs: 600_000,
      }),
    ];

    const result = computeDailyTrainingDurationSec(logs, dayKey);
    expect(result.value).toBe(300);
    expect(result.sampleCount).toBe(1);
  });

  it('reports zero with no sessions', () => {
    const result = computeDailyTrainingDurationSec([], '2026-03-15');
    expect(result.value).toBe(0);
    expect(result.sampleCount).toBe(0);
  });
});

describe('computeDashboardMetrics', () => {
  const logs: AttemptLog[] = [
    ...makeAttempts(20, 16, 4000, { categoryId: 'mathematics' }),
    ...makeAttempts(20, 12, 9000, {
      categoryId: 'logic',
      gameId: 'logic_challenge',
      subType: 'syllogism',
      techniqueId: 'logical_deduction',
    }),
    ...makeAttempts(20, 18, 2000, {
      categoryId: 'memory',
      gameId: 'dual_n_back',
      subType: 'dual_n_back',
      techniqueId: 'dual_n_back',
    }),
    ...makeAttempts(20, 17, 300, {
      categoryId: 'speed',
      gameId: 'reaction_master',
      subType: 'simple_reaction',
      techniqueId: 'reaction_time',
    }),
    ...makeAttempts(20, 15, 1500, {
      categoryId: 'attention',
      gameId: 'stroop_challenge',
      subType: 'color_word_conflict',
      techniqueId: 'stroop_test',
    }),
    ...makeAttempts(20, 14, 5000, {
      categoryId: 'puzzle',
      gameId: 'spatial_rotation',
      subType: 'mental_rotation',
      techniqueId: 'spatial_rotation',
    }),
    ...makeAttempts(20, 13, 2500, {
      categoryId: 'attention',
      gameId: 'attention_switch',
      subType: 'rule_switch',
      techniqueId: 'attention_switching',
    }),
  ];

  const sessions: SessionLog[] = [
    {
      id: 's1',
      gameId: 'mental_math_arena',
      categoryId: 'mathematics',
      mode: 'ranked',
      startedAt: '2026-03-15T10:00:00.000Z',
      endedAt: '2026-03-15T10:20:00.000Z',
      durationMs: 1_200_000,
      roundsPlayed: 40,
      correct: 32,
      score: 32,
    },
  ];

  const dayKey = new Date(2026, 2, 15, 12, 0, 0).toLocaleDateString('en-CA');
  const metrics = computeDashboardMetrics({ attempts: logs, sessions, dayKey });

  it('produces all eight metrics', () => {
    expect(Object.keys(metrics)).toHaveLength(8);
    for (const key of METRIC_KEYS) {
      expect(metrics[key], `missing ${key}`).toBeDefined();
      expect(metrics[key].key).toBe(key);
    }
  });

  it('derives mathematical accuracy from the logs', () => {
    expect(metrics.mathematicalAccuracy.value).toBe(80);
    expect(metrics.mathematicalAccuracy.sampleCount).toBe(20);
  });

  it('derives logical reasoning accuracy from the logs', () => {
    expect(metrics.logicalReasoningAccuracy.value).toBe(60);
  });

  it('derives daily training duration from session logs', () => {
    expect(metrics.dailyTrainingDurationSec.value).toBe(1200);
    expect(metrics.dailyTrainingDurationSec.unit).toBe('seconds');
  });

  it('keeps every score metric inside 0-100', () => {
    for (const key of METRIC_KEYS) {
      if (metrics[key].unit !== 'score') continue;
      expect(metrics[key].value).toBeGreaterThanOrEqual(0);
      expect(metrics[key].value).toBeLessThanOrEqual(100);
    }
  });

  it('raises confidence as sample counts grow', () => {
    expect(metrics.mathematicalAccuracy.confidence).toBe('medium');
  });

  it('marks every metric low-confidence when there is no data', () => {
    const empty = computeDashboardMetrics({ attempts: [], sessions: [], dayKey });
    expect(lowConfidenceMetrics(empty)).toEqual([...METRIC_KEYS]);
    expect(metricValues(empty)).toEqual({
      workingMemoryScore: 0,
      processingSpeed: 0,
      mathematicalAccuracy: 0,
      logicalReasoningAccuracy: 0,
      spatialReasoningPerformance: 0,
      attentionPerformance: 0,
      cognitiveFlexibility: 0,
      dailyTrainingDurationSec: 0,
    });
  });

  it('is a pure function of its input', () => {
    const again = computeDashboardMetrics({ attempts: logs, sessions, dayKey });
    expect(again).toEqual(metrics);
  });

  it('exposes numeric values for charting', () => {
    const values = metricValues(metrics);
    expect(Object.keys(values)).toHaveLength(8);
    expect(typeof values.mathematicalAccuracy).toBe('number');
  });
});