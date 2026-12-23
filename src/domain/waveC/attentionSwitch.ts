import { chooseExactIndices, clampInt, clampUnit, meanOf } from '../waveB/common';
import type { Rng } from '../prng';
import type { WaveCSubType } from './types';

export const RULE_IDS = [
  'EVEN',
  'ODD',
  'PRIME',
  'GREATER_THAN_50',
  'LESS_THAN_50',
  'MULTIPLE_OF_3',
] as const;

export type AttentionRuleId = (typeof RULE_IDS)[number];
export type AttentionSwitchSubType = Extract<
  WaveCSubType,
  'even_prime_switch' | 'rule_switch' | 'odd_one_out'
>;
export type TransitionKind = 'initial' | 'stay' | 'switch';

export interface AttentionSwitchTrial {
  readonly id: number;
  readonly level: number;
  readonly subType: AttentionSwitchSubType;
  readonly number: number;
  readonly ruleId: AttentionRuleId;
  readonly previousRuleId: AttentionRuleId | null;
  readonly transitionKind: TransitionKind;
  readonly correctAnswer: boolean | number;
  readonly choices: readonly number[];
  readonly oddIndex: number | null;
}

export interface AttentionSwitchResponse {
  readonly trialId: number;
  readonly answer: boolean | number;
  readonly latencyMs: number;
}

export interface AttentionSwitchReviewRow {
  readonly trialId: number;
  readonly number: number;
  readonly ruleId: AttentionRuleId;
  readonly previousRuleId: AttentionRuleId | null;
  readonly transitionKind: TransitionKind;
  readonly answer: boolean | number | null;
  readonly correctAnswer: boolean | number;
  readonly correct: boolean;
  readonly latencyMs: number;
  readonly perseverationError: boolean;
}

export interface AttentionSwitchEvaluation {
  readonly accuracy: number;
  readonly avgLatencyMs: number;
  readonly stayAccuracy: number;
  readonly switchAccuracy: number;
  readonly switchCostMs: number | null;
  readonly perseverationErrorCount: number;
  readonly reviewRows: readonly AttentionSwitchReviewRow[];
}

/** True only for integer primes greater than one. */
export function isPrime(n: number): boolean {
  if (!Number.isInteger(n) || n < 2) return false;
  for (let divisor = 2; divisor * divisor <= n; divisor += 1) {
    if (n % divisor === 0) return false;
  }
  return true;
}

export function evaluateRule(ruleId: AttentionRuleId, n: number): boolean {
  switch (ruleId) {
    case 'EVEN':
      return Number.isInteger(n) && n % 2 === 0;
    case 'ODD':
      return Number.isInteger(n) && Math.abs(n % 2) === 1;
    case 'PRIME':
      return isPrime(n);
    case 'GREATER_THAN_50':
      return n > 50;
    case 'LESS_THAN_50':
      return n < 50;
    case 'MULTIPLE_OF_3':
      return Number.isInteger(n) && n % 3 === 0;
  }
}

const RULES_BY_LEVEL: readonly (readonly AttentionRuleId[])[] = [
  ['EVEN', 'ODD'],
  ['EVEN', 'ODD'],
  ['EVEN', 'ODD', 'PRIME'],
  ['EVEN', 'ODD', 'PRIME'],
  ['EVEN', 'ODD', 'PRIME', 'GREATER_THAN_50'],
  ['EVEN', 'ODD', 'PRIME', 'GREATER_THAN_50'],
  ['EVEN', 'ODD', 'PRIME', 'GREATER_THAN_50', 'LESS_THAN_50'],
  ['EVEN', 'ODD', 'PRIME', 'GREATER_THAN_50', 'LESS_THAN_50'],
  RULE_IDS,
  RULE_IDS,
];

function rulesForLevel(level: number, subType: AttentionSwitchSubType): readonly AttentionRuleId[] {
  if (subType === 'even_prime_switch') return ['EVEN', 'PRIME'];
  return RULES_BY_LEVEL[clampInt(level, 1, 10) - 1] ?? RULE_IDS;
}

function makeStimulusNumber(
  rng: Rng,
  ruleId: AttentionRuleId,
  matches: boolean,
  previousRuleId: AttentionRuleId | null,
): number {
  const candidates: number[] = [];
  for (let number = 2; number <= 99; number += 1) {
    if (evaluateRule(ruleId, number) !== matches) continue;
    if (
      previousRuleId !== null &&
      evaluateRule(previousRuleId, number) === matches
    ) continue;
    candidates.push(number);
  }
  if (candidates.length === 0) {
    throw new Error(`No stimulus satisfies ${ruleId} match=${matches} after ${String(previousRuleId)}`);
  }
  return rng.pick(candidates);
}

function makeOddOneOut(
  rng: Rng,
  ruleId: AttentionRuleId,
): { choices: number[]; oddIndex: number } {
  const matching: number[] = [];
  const nonmatching: number[] = [];
  for (let number = 2; number <= 99; number += 1) {
    (evaluateRule(ruleId, number) ? matching : nonmatching).push(number);
  }
  const selected = [
    ...rng.sample(matching, 3),
    ...rng.sample(nonmatching, 1),
  ];
  if (selected.length !== 4) throw new Error(`Unable to construct odd-one-out options for ${ruleId}`);
  const choices = rng.shuffle(selected);
  const oddIndex = choices.findIndex((number) => !evaluateRule(ruleId, number));
  if (oddIndex < 0 || choices.filter((number) => !evaluateRule(ruleId, number)).length !== 1) {
    throw new Error(`Odd-one-out uniqueness invariant failed for ${ruleId}`);
  }
  return { choices, oddIndex };
}

/** Generate deterministic G10 switch sequences or verified odd-one-out trials. */
export function generateAttentionSwitchTrials(
  rng: Rng,
  level: number,
  count: number,
  subType: AttentionSwitchSubType,
): AttentionSwitchTrial[] {
  const boundedLevel = clampInt(level, 1, 10);
  const boundedCount = Number.isFinite(count) ? Math.max(0, Math.trunc(count)) : 0;
  const availableRules = rulesForLevel(boundedLevel, subType);

  if (subType === 'odd_one_out') {
    return Array.from({ length: boundedCount }, (_, id) => {
      const ruleId = rng.pick(availableRules);
      const { choices, oddIndex } = makeOddOneOut(rng, ruleId);
      return {
        id,
        level: boundedLevel,
        subType,
        number: choices[oddIndex]!,
        ruleId,
        previousRuleId: null,
        transitionKind: 'initial',
        correctAnswer: oddIndex,
        choices,
        oddIndex,
      };
    });
  }

  const switchCount = Math.round(Math.max(0, boundedCount - 1) * 0.4);
  const switchIndices = new Set(
    chooseExactIndices(rng, Math.max(0, boundedCount - 1), switchCount).map((index) => index + 1),
  );
  const matchCount = Math.round(boundedCount / 2);
  const matchIndices = new Set(chooseExactIndices(rng, boundedCount, matchCount));
  const trials: AttentionSwitchTrial[] = [];
  let previousRuleId: AttentionRuleId | null = null;
  let currentRuleId = rng.pick(availableRules);

  for (let id = 0; id < boundedCount; id += 1) {
    const transitionKind: TransitionKind =
      id === 0 ? 'initial' : switchIndices.has(id) ? 'switch' : 'stay';
    const previous = id === 0 ? null : currentRuleId;
    if (transitionKind === 'switch') {
      const otherRules = availableRules.filter((ruleId) => ruleId !== currentRuleId);
      currentRuleId = rng.pick(otherRules);
    }
    previousRuleId = previous;
    const correctAnswer = matchIndices.has(id);
    const number = makeStimulusNumber(rng, currentRuleId, correctAnswer, transitionKind === 'switch' ? previousRuleId : null);
    trials.push({
      id,
      level: boundedLevel,
      subType,
      number,
      ruleId: currentRuleId,
      previousRuleId,
      transitionKind,
      correctAnswer,
      choices: [],
      oddIndex: null,
    });
  }
  return trials;
}

/** Evaluate responses, clamping latency metrics and measuring switch-specific effects. */
export function evaluateAttentionSwitch(
  trials: readonly AttentionSwitchTrial[],
  responses: readonly AttentionSwitchResponse[],
): AttentionSwitchEvaluation {
  const responseById = new Map(responses.map((response) => [response.trialId, response]));
  const reviewRows = trials.map((trial): AttentionSwitchReviewRow => {
    const response = responseById.get(trial.id);
    const latencyMs =
      response !== undefined && Number.isFinite(response.latencyMs)
        ? Math.max(0, response.latencyMs)
        : 0;
    const correct = response !== undefined && response.answer === trial.correctAnswer;
    const perseverationError =
      !correct &&
      trial.transitionKind === 'switch' &&
      trial.previousRuleId !== null &&
      response?.answer === evaluateRule(trial.previousRuleId, trial.number);
    return {
      trialId: trial.id,
      number: trial.number,
      ruleId: trial.ruleId,
      previousRuleId: trial.previousRuleId,
      transitionKind: trial.transitionKind,
      answer: response?.answer ?? null,
      correctAnswer: trial.correctAnswer,
      correct,
      latencyMs,
      perseverationError,
    };
  });
  const correctRows = reviewRows.filter((row) => row.correct);
  const stayRows = reviewRows.filter((row) => row.transitionKind === 'stay');
  const switchRows = reviewRows.filter((row) => row.transitionKind === 'switch');
  const correctStayRows = stayRows.filter((row) => row.correct);
  const correctSwitchRows = switchRows.filter((row) => row.correct);
  const switchCostMs =
    correctStayRows.length === 0 || correctSwitchRows.length === 0
      ? null
      : meanOf(correctSwitchRows.map((row) => row.latencyMs)) -
        meanOf(correctStayRows.map((row) => row.latencyMs));

  return {
    accuracy: clampUnit(trials.length === 0 ? 0 : correctRows.length / trials.length),
    avgLatencyMs: meanOf(reviewRows.map((row) => row.latencyMs)),
    stayAccuracy: rateCorrect(stayRows),
    switchAccuracy: rateCorrect(switchRows),
    switchCostMs,
    perseverationErrorCount: reviewRows.filter((row) => row.perseverationError).length,
    reviewRows,
  };
}

function rateCorrect(rows: readonly AttentionSwitchReviewRow[]): number {
  if (rows.length === 0) return 0;
  return clampUnit(rows.filter((row) => row.correct).length / rows.length);
}
