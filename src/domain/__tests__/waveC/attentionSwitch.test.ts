import { describe, expect, it } from 'vitest';
import { createRng } from '../../prng';
import {
  evaluateAttentionSwitch,
  evaluateRule,
  generateAttentionSwitchTrials,
  isPrime,
  RULE_IDS,
} from '../../waveC/attentionSwitch';

describe('attention-switch predicates', () => {
  it('classifies prime boundaries and every rule predicate correctly', () => {
    const expectedPrimes = new Map([[2, true], [3, true], [4, false], [49, false], [50, false], [51, false], [97, true], [99, false]]);
    for (const [number, expected] of expectedPrimes) expect(isPrime(number)).toBe(expected);

    expect(evaluateRule('EVEN', 2)).toBe(true);
    expect(evaluateRule('EVEN', 3)).toBe(false);
    expect(evaluateRule('ODD', 99)).toBe(true);
    expect(evaluateRule('PRIME', 97)).toBe(true);
    expect(evaluateRule('GREATER_THAN_50', 50)).toBe(false);
    expect(evaluateRule('GREATER_THAN_50', 51)).toBe(true);
    expect(evaluateRule('LESS_THAN_50', 49)).toBe(true);
    expect(evaluateRule('LESS_THAN_50', 50)).toBe(false);
    expect(evaluateRule('MULTIPLE_OF_3', 99)).toBe(true);
    expect(evaluateRule('MULTIPLE_OF_3', 97)).toBe(false);
  });
});

describe.each(['even_prime_switch', 'rule_switch'] as const)('%s trials', (subType) => {
  it('controls switch rate and match balance so constant answers do not score highly', () => {
    const trials = generateAttentionSwitchTrials(createRng(`${subType}-balance`), 10, 40, subType);
    const switches = trials.filter((trial) => trial.transitionKind === 'switch').length;
    const matches = trials.filter((trial) => trial.correctAnswer).length;
    expect(switches / (trials.length - 1)).toBeGreaterThanOrEqual(0.35);
    expect(switches / (trials.length - 1)).toBeLessThanOrEqual(0.5);
    expect(matches).toBe(20);
    for (const blindAnswer of [true, false]) {
      const score = trials.filter((trial) => trial.correctAnswer === blindAnswer).length / trials.length;
      expect(score).toBeLessThanOrEqual(0.525);
    }
  });

  it('computes switch cost and counts a previous-rule response as perseveration', () => {
    const trials = generateAttentionSwitchTrials(createRng(`${subType}-evaluation`), 10, 30, subType);
    const switchTrial = trials.find((trial) =>
      trial.transitionKind === 'switch' &&
      trial.previousRuleId !== null &&
      evaluateRule(trial.previousRuleId, trial.number) !== trial.correctAnswer,
    );
    expect(switchTrial).toBeDefined();
    if (!switchTrial || switchTrial.previousRuleId === null) {
      throw new Error('Expected a switch trial with a previous rule');
    }
    const perseveratedRule = switchTrial.previousRuleId;
    const responses = trials.map((trial) => ({
      trialId: trial.id,
      answer: trial.id === switchTrial.id
        ? evaluateRule(perseveratedRule, switchTrial.number)
        : trial.correctAnswer,
      latencyMs: trial.transitionKind === 'switch' ? 300 : 100,
    }));
    const result = evaluateAttentionSwitch(trials, responses);
    expect(result.switchCostMs).toBe(200);
    expect(result.perseverationErrorCount).toBe(1);
    expect(result.reviewRows.find((row) => row.trialId === switchTrial?.id)?.perseverationError).toBe(true);
  });

  it('clamps negative response latency for durable logs', () => {
    const trials = generateAttentionSwitchTrials(createRng(`${subType}-latency`), 4, 4, subType);
    const result = evaluateAttentionSwitch(
      trials,
      trials.map((trial) => ({ trialId: trial.id, answer: trial.correctAnswer, latencyMs: -20 })),
    );
    expect(result.avgLatencyMs).toBe(0);
    expect(result.reviewRows.every((row) => row.latencyMs >= 0)).toBe(true);
  });
});

describe('odd-one-out trials', () => {
  it('generates exactly one unique rule-breaking option across levels and seeds', () => {
    for (let level = 1; level <= 10; level += 1) {
      for (const seed of ['alpha', 'beta', 'gamma']) {
        const trials = generateAttentionSwitchTrials(createRng(`${seed}-${level}`), level, 12, 'odd_one_out');
        for (const trial of trials) {
          expect(trial.choices).toHaveLength(4);
          if (trial.oddIndex === null) throw new Error('Odd-one-out trial must expose its unique index');
          expect(trial.oddIndex).toBeGreaterThanOrEqual(0);
          expect(trial.oddIndex).toBeLessThan(4);
          expect(new Set(trial.choices).size).toBe(4);
          expect(trial.choices.filter((number) => evaluateRule(trial.ruleId, number))).toHaveLength(3);
          expect(trial.choices.filter((number) => !evaluateRule(trial.ruleId, number))).toHaveLength(1);
          expect(evaluateRule(trial.ruleId, trial.choices[trial.oddIndex])).toBe(false);
        }
      }
    }
    expect(RULE_IDS.length).toBe(6);
  });
});
