/**
 * Matiks Solo — Dashboard metrics.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage imports.
 *
 * Every metric is derived STRICTLY from recorded attempt/session logs. There
 * is no hidden input, no server, and no external benchmark.
 */

import { getTargetLatencyMs } from './registry';
import { toLocalDateKey } from './streak';
import type { AttemptLog, CategoryId, SessionLog, TechniqueId } from './types';

/* ------------------------------------------------------------------ */
/* Disclaimer                                                          */
/* ------------------------------------------------------------------ */

/**
 * Shown verbatim next to every dashboard metric.
 *
 * This is a product requirement: the numbers below are game-performance
 * estimates, NOT clinical or psychometric results.
 */
export const METRIC_DISCLAIMER =
  'These scores are estimates derived from your performance in Matiks Solo games. ' +
  'They are NOT medical assessments, NOT diagnoses, and NOT standardized IQ scores. ' +
  'They measure how well you play these specific games right now — they do not measure ' +
  'intelligence, brain health, or any clinical condition, and they cannot detect, predict, ' +
  'treat or rule out any medical or psychological condition. ' +
  'Do not use these numbers for medical, educational, hiring, or insurance decisions. ' +
  'If you have concerns about your cognition or mental health, please consult a ' +
  'qualified healthcare professional.';

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

export type MetricKey =
  | 'workingMemoryScore'
  | 'processingSpeed'
  | 'mathematicalAccuracy'
  | 'logicalReasoningAccuracy'
  | 'spatialReasoningPerformance'
  | 'attentionPerformance'
  | 'cognitiveFlexibility'
  | 'dailyTrainingDurationSec';

export const METRIC_KEYS: readonly MetricKey[] = [
  'workingMemoryScore',
  'processingSpeed',
  'mathematicalAccuracy',
  'logicalReasoningAccuracy',
  'spatialReasoningPerformance',
  'attentionPerformance',
  'cognitiveFlexibility',
  'dailyTrainingDurationSec',
] as const;

export const METRIC_LABELS: Readonly<Record<MetricKey, string>> = {
  workingMemoryScore: 'Working Memory',
  processingSpeed: 'Processing Speed',
  mathematicalAccuracy: 'Mathematical Accuracy',
  logicalReasoningAccuracy: 'Logical Reasoning',
  spatialReasoningPerformance: 'Spatial Reasoning',
  attentionPerformance: 'Attention',
  cognitiveFlexibility: 'Cognitive Flexibility',
  dailyTrainingDurationSec: 'Training Today',
};

export type Confidence = 'low' | 'medium' | 'high';

export interface MetricResult {
  readonly key: MetricKey;
  readonly label: string;
  /** 0-100 for score metrics; elapsed seconds for the duration metric. */
  readonly value: number;
  readonly unit: 'score' | 'seconds';
  readonly sampleCount: number;
  readonly confidence: Confidence;
  /** Short human-readable explanation of what fed the number. */
  readonly basis: string;
}

export type DashboardMetrics = Readonly<Record<MetricKey, MetricResult>>;

/* ------------------------------------------------------------------ */
/* Thresholds                                                          */
/* ------------------------------------------------------------------ */

/** Below this many samples a metric is not trustworthy. */
export const LOW_CONFIDENCE_SAMPLES = 10;
/** At or above this many samples a metric is considered stable. */
export const MEDIUM_CONFIDENCE_SAMPLES = 30;

/** Techniques that constitute working-memory training. */
export const WORKING_MEMORY_TECHNIQUES: readonly TechniqueId[] = [
  'dual_n_back',
  'reverse_memory',
  'sequence_recall',
];

/** Techniques that constitute cognitive-flexibility training. */
export const FLEXIBILITY_TECHNIQUES: readonly TechniqueId[] = [
  'attention_switching',
  'task_switching',
];

/** Sub-types that are explicit rule-switch trials. */
export const SWITCH_SUB_TYPES: readonly string[] = ['rule_switch', 'even_prime_switch'];

/** Largest penalty (in points) applied for a slow switch cost. */
export const MAX_SWITCH_PENALTY = 15;

/** Fallback target latencies used when no technique target is available. */
export const FALLBACK_TARGET_LATENCY_MS: Readonly<Record<CategoryId, number>> = {
  mathematics: 6000,
  memory: 5000,
  logic: 9000,
  puzzle: 8000,
  attention: 2500,
  speed: 400,
};

export function confidenceFor(sampleCount: number): Confidence {
  if (sampleCount >= MEDIUM_CONFIDENCE_SAMPLES) return 'high';
  if (sampleCount >= LOW_CONFIDENCE_SAMPLES) return 'medium';
  return 'low';
}

/* ------------------------------------------------------------------ */
/* Scoring helpers                                                     */
/* ------------------------------------------------------------------ */

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Accuracy (0..1) mapped onto 0..100. */
export function accuracyScore(accuracy: number): number {
  return clamp01(accuracy) * 100;
}

/**
 * Mean latency mapped onto 0..100 against a target.
 *
 *   latency == target       -> 100
 *   latency == 2 * target   -> 0
 *   latency <  target       -> clamped to 100
 */
export function latencyScore(avgLatencyMs: number, targetLatencyMs: number): number {
  if (!Number.isFinite(avgLatencyMs) || avgLatencyMs <= 0) return 100;
  if (!Number.isFinite(targetLatencyMs) || targetLatencyMs <= 0) return 0;
  const ratio = avgLatencyMs / targetLatencyMs;
  return clamp01(2 - ratio) * 100;
}

/** Weighted blend of an accuracy score and a latency score. */
export function blendScore(
  accuracy: number,
  avgLatencyMs: number,
  targetLatencyMs: number,
  accuracyWeight: number,
): number {
  const w = clamp01(accuracyWeight);
  return accuracyScore(accuracy) * w + latencyScore(avgLatencyMs, targetLatencyMs) * (1 - w);
}

export function meanLatency(attempts: readonly AttemptLog[]): number {
  if (attempts.length === 0) return 0;
  let sum = 0;
  for (const a of attempts) sum += Math.max(0, a.latencyMs);
  return sum / attempts.length;
}

export function accuracyRate(attempts: readonly AttemptLog[]): number {
  if (attempts.length === 0) return 0;
  let hits = 0;
  for (const a of attempts) if (a.correct) hits += 1;
  return hits / attempts.length;
}

/**
 * Resolve a fair target latency for a set of attempts.
 *
 * Uses the SLOWEST technique target present so the bar stays achievable.
 * Technique-free drill attempts (e.g. G01 arithmetic) contribute nothing here
 * and fall through to the category default, so arithmetic never borrows a
 * technique's latency target.
 */
export function targetLatencyFor(
  attempts: readonly AttemptLog[],
  categoryId: CategoryId,
): number {
  let target = 0;
  for (const attempt of attempts) {
    const techniqueId = attempt.techniqueId;
    if (techniqueId === null) continue;
    try {
      target = Math.max(target, getTargetLatencyMs(techniqueId));
    } catch {
      // Unknown technique id — ignore and fall through to the category default.
    }
  }
  return target > 0 ? target : FALLBACK_TARGET_LATENCY_MS[categoryId];
}

/**
 * Select attempts belonging to a set of techniques.
 *
 * Technique-free attempts are never matched: a `null` technique belongs to no
 * technique bucket, which is what keeps drill sub-types out of technique-scoped
 * metrics such as working memory and cognitive flexibility.
 */
export function attemptsByTechniques(
  attempts: readonly AttemptLog[],
  techniques: readonly TechniqueId[],
): readonly AttemptLog[] {
  const set = new Set<TechniqueId>(techniques);
  return attempts.filter((a) => a.techniqueId !== null && set.has(a.techniqueId));
}

/** Select attempts belonging to a category. */
export function attemptsByCategory(
  attempts: readonly AttemptLog[],
  categoryId: CategoryId,
): readonly AttemptLog[] {
  return attempts.filter((a) => a.categoryId === categoryId);
}

/** Build a MetricResult with the label, confidence and rounding applied. */
function makeResult(input: {
  readonly key: MetricKey;
  readonly value: number;
  readonly unit: 'score' | 'seconds';
  readonly sampleCount: number;
  readonly basis: string;
  readonly decimals?: number;
}): MetricResult {
  const decimals = input.decimals ?? 1;
  const factor = 10 ** decimals;
  const rounded = Math.round(input.value * factor) / factor;

  return {
    key: input.key,
    label: METRIC_LABELS[input.key],
    value: rounded,
    unit: input.unit,
    sampleCount: input.sampleCount,
    confidence: confidenceFor(input.sampleCount),
    basis: input.basis,
  };
}

/** Value reported when a metric has no data at all. */
const EMPTY_VALUE = 0;

/* ------------------------------------------------------------------ */
/* Individual metrics                                                  */
/* ------------------------------------------------------------------ */

/**
 * Working memory: accuracy-dominant blend over the working-memory techniques
 * (dual_n_back, reverse_memory, sequence_recall).
 */
export function computeWorkingMemoryScore(
  attempts: readonly AttemptLog[],
): MetricResult {
  const relevant = attemptsByTechniques(attempts, WORKING_MEMORY_TECHNIQUES);

  if (relevant.length === 0) {
    return makeResult({
      key: 'workingMemoryScore',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No working-memory attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);
  const avg = meanLatency(relevant);
  const target = targetLatencyFor(relevant, 'memory');

  return makeResult({
    key: 'workingMemoryScore',
    value: blendScore(accuracy, avg, target, 0.7),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} working-memory attempts · ${Math.round(accuracy * 100)}% accuracy`,
  });
}

/**
 * Processing speed: latency-dominant blend over speed-category attempts,
 * i.e. reaction-time style trials where speed is the point.
 */
export function computeProcessingSpeed(attempts: readonly AttemptLog[]): MetricResult {
  const relevant = attempts.filter(
    (a) => a.categoryId === 'speed' || a.techniqueId === 'reaction_time',
  );

  if (relevant.length === 0) {
    return makeResult({
      key: 'processingSpeed',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No reaction-time attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);
  const avg = meanLatency(relevant);
  const target = targetLatencyFor(relevant, 'speed');

  return makeResult({
    key: 'processingSpeed',
    value: blendScore(accuracy, avg, target, 0.3),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} speed trials · ${Math.round(avg)} ms average`,
  });
}

/**
 * Mathematical accuracy: pure accuracy over mathematics-category attempts.
 * Speed is deliberately ignored — correctness is the whole point here.
 */
export function computeMathematicalAccuracy(attempts: readonly AttemptLog[]): MetricResult {
  const relevant = attemptsByCategory(attempts, 'mathematics');

  if (relevant.length === 0) {
    return makeResult({
      key: 'mathematicalAccuracy',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No mathematics attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);

  return makeResult({
    key: 'mathematicalAccuracy',
    value: accuracyScore(accuracy),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} math attempts · ${Math.round(accuracy * 100)}% correct`,
  });
}

/**
 * Logical reasoning accuracy: pure accuracy over logic-category attempts.
 */
export function computeLogicalReasoningAccuracy(attempts: readonly AttemptLog[]): MetricResult {
  const relevant = attemptsByCategory(attempts, 'logic');

  if (relevant.length === 0) {
    return makeResult({
      key: 'logicalReasoningAccuracy',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No logic attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);

  return makeResult({
    key: 'logicalReasoningAccuracy',
    value: accuracyScore(accuracy),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} logic attempts · ${Math.round(accuracy * 100)}% correct`,
  });
}

/**
 * Spatial reasoning performance: balanced accuracy/latency blend over
 * puzzle-category and spatial/visualization technique attempts.
 */
export function computeSpatialReasoningPerformance(
  attempts: readonly AttemptLog[],
): MetricResult {
  const relevant = attempts.filter(
    (a) =>
      a.categoryId === 'puzzle' ||
      a.techniqueId === 'spatial_rotation' ||
      a.techniqueId === 'mental_visualization',
  );

  if (relevant.length === 0) {
    return makeResult({
      key: 'spatialReasoningPerformance',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No spatial attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);
  const avg = meanLatency(relevant);
  const target = targetLatencyFor(relevant, 'puzzle');

  return makeResult({
    key: 'spatialReasoningPerformance',
    value: blendScore(accuracy, avg, target, 0.6),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} spatial attempts · ${Math.round(accuracy * 100)}% accuracy`,
  });
}

/**
 * Attention performance: accuracy-dominant blend over attention-category
 * attempts, including Stroop and selective-attention trials.
 */
export function computeAttentionPerformance(attempts: readonly AttemptLog[]): MetricResult {
  const relevant = attempts.filter(
    (a) =>
      a.categoryId === 'attention' ||
      a.techniqueId === 'stroop_test' ||
      a.techniqueId === 'selective_attention',
  );

  if (relevant.length === 0) {
    return makeResult({
      key: 'attentionPerformance',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No attention attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);
  const avg = meanLatency(relevant);
  const target = targetLatencyFor(relevant, 'attention');

  return makeResult({
    key: 'attentionPerformance',
    value: blendScore(accuracy, avg, target, 0.65),
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} attention attempts · ${Math.round(accuracy * 100)}% accuracy`,
  });
}

/**
 * Cognitive flexibility: accuracy on switching techniques, penalised by the
 * switch cost — how much slower the player is on explicit rule-switch trials
 * (`rule_switch`, `even_prime_switch`) versus their own non-switch baseline.
 *
 * The penalty is capped at {@link MAX_SWITCH_PENALTY} points.
 */
export function computeCognitiveFlexibility(attempts: readonly AttemptLog[]): MetricResult {
  const relevant = attemptsByTechniques(attempts, FLEXIBILITY_TECHNIQUES);

  if (relevant.length === 0) {
    return makeResult({
      key: 'cognitiveFlexibility',
      value: EMPTY_VALUE,
      unit: 'score',
      sampleCount: 0,
      basis: 'No task-switching attempts recorded yet.',
    });
  }

  const accuracy = accuracyRate(relevant);
  const avg = meanLatency(relevant);
  const target = targetLatencyFor(relevant, 'attention');

  let base = blendScore(accuracy, avg, target, 0.7);

  // Switch cost: penalty proportional to the slowdown on switch trials.
  const switchTrials = relevant.filter((a) => SWITCH_SUB_TYPES.includes(a.subType));
  const nonSwitchTrials = relevant.filter((a) => !SWITCH_SUB_TYPES.includes(a.subType));

  if (switchTrials.length > 0 && nonSwitchTrials.length > 0) {
    const switchAvg = meanLatency(switchTrials);
    const baseline = meanLatency(nonSwitchTrials);

    if (baseline > 0 && switchAvg > baseline) {
      const slowdown = (switchAvg - baseline) / baseline;
      const penalty = Math.min(MAX_SWITCH_PENALTY, slowdown * MAX_SWITCH_PENALTY);
      base = Math.max(0, base - penalty);
    }
  }

  return makeResult({
    key: 'cognitiveFlexibility',
    value: base,
    unit: 'score',
    sampleCount: relevant.length,
    basis: `${relevant.length} switching attempts · ${switchTrials.length} rule-switch trials`,
  });
}

/**
 * Daily training duration: total seconds of recorded session time for a given
 * local day. Computed from session logs, not from wall-clock guessing.
 */
export function computeDailyTrainingDurationSec(
  sessions: readonly SessionLog[],
  dayKey: string,
): MetricResult {
  const relevant = sessions.filter((s) => {
    try {
      return toLocalDateKey(new Date(s.startedAt)) === dayKey;
    } catch {
      return false;
    }
  });

  let totalMs = 0;
  for (const s of relevant) totalMs += Math.max(0, s.durationMs);

  return makeResult({
    key: 'dailyTrainingDurationSec',
    value: totalMs / 1000,
    unit: 'seconds',
    sampleCount: relevant.length,
    basis: `${relevant.length} session${relevant.length === 1 ? '' : 's'} on ${dayKey}`,
    decimals: 0,
  });
}

/* ------------------------------------------------------------------ */
/* Aggregate                                                           */
/* ------------------------------------------------------------------ */

export interface ComputeMetricsInput {
  readonly attempts: readonly AttemptLog[];
  readonly sessions: readonly SessionLog[];
  /** Local `YYYY-MM-DD` used for the daily-duration metric. */
  readonly dayKey: string;
}

/**
 * Compute all eight dashboard metrics from recorded logs.
 *
 * This is the single entry point the dashboard should use. It is a pure
 * function of its input — the same logs always produce the same numbers.
 */
export function computeDashboardMetrics(input: ComputeMetricsInput): DashboardMetrics {
  const { attempts, sessions, dayKey } = input;

  return {
    workingMemoryScore: computeWorkingMemoryScore(attempts),
    processingSpeed: computeProcessingSpeed(attempts),
    mathematicalAccuracy: computeMathematicalAccuracy(attempts),
    logicalReasoningAccuracy: computeLogicalReasoningAccuracy(attempts),
    spatialReasoningPerformance: computeSpatialReasoningPerformance(attempts),
    attentionPerformance: computeAttentionPerformance(attempts),
    cognitiveFlexibility: computeCognitiveFlexibility(attempts),
    dailyTrainingDurationSec: computeDailyTrainingDurationSec(sessions, dayKey),
  };
}

/** Numeric values only — convenient for charts and sparklines. */
export function metricValues(metrics: DashboardMetrics): Record<MetricKey, number> {
  const out = {} as Record<MetricKey, number>;
  for (const key of METRIC_KEYS) {
    out[key] = metrics[key].value;
  }
  return out;
}

/**
 * Metrics whose confidence is below "medium" and therefore should be shown
 * with an "insufficient data" affordance in the UI.
 */
export function lowConfidenceMetrics(metrics: DashboardMetrics): readonly MetricKey[] {
  return METRIC_KEYS.filter((key) => metrics[key].confidence === 'low');
}