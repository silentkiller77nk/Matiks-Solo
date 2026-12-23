/**
 * G06 `stroop_challenge` engine tests.
 *
 * The headline guarantee under test is structural: on a `color_word_conflict`
 * trial the correct answer is ALWAYS the ink colour and NEVER the written word.
 * Every assertion that depends on that rule goes through `correctAnswerForTrial`
 * or through an explicit "reads the word" strategy, so a regression cannot hide.
 */

import { describe, expect, it } from 'vitest';

import {
  INCONGRUENT_RATIO_AT_L1,
  INCONGRUENT_RATIO_AT_L10,
  MAX_STROOP_TRIALS,
  MIN_STROOP_TRIALS,
  STROOP_CATEGORY_ID,
  STROOP_CUE_FOR_COLOR,
  STROOP_CUE_SYMBOLS,
  STROOP_COLOR_IDS,
  STROOP_GAME_ID,
  STROOP_PALETTE,
  STROOP_SUB_TYPES,
  STROOP_TECHNIQUE_FOR_SUB_TYPE,
  correctAnswerForTrial,
  createStroopSessionPlan,
  cueAccessibilityForSubType,
  evaluateStroop,
  incongruentCountFor,
  incongruentRatioForLevel,
  isIncongruentTrial,
  probeTokenCountForLevel,
  stroopTrialCountForLevel,
  stroopTrialRecords,
} from '../../waveB/stroopChallenge';
import type {
  StroopColorWordTrial,
  StroopResponse,
  StroopSessionPlan,
} from '../../waveB/stroopChallenge';
import { SUB_TYPE_IDS, TECHNIQUE_IDS } from '../../types';
import {
  getCategoryForSubType,
  getGame,
  getSubType,
  getTechniqueIdForSubType,
} from '../../registry';

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

const LEVELS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
// Six seeds x ten levels = 60 plans per sweep: enough to catch a rate that is
// only wrong for some seeds, without making the suite crawl.
const SEEDS = ['st1', 'st2', 'st3', 7, 88, 'mixed'] as const;

function colorWordTrials(plan: StroopSessionPlan): StroopColorWordTrial[] {
  return plan.trials.filter((t): t is StroopColorWordTrial => t.kind === 'color_word_conflict');
}

/** Answer with the INK — the winning strategy. */
function inkAnswers(plan: StroopSessionPlan, latencyMs: number): StroopResponse[] {
  return plan.trials.map((trial) => ({
    answer: correctAnswerForTrial(trial),
    latencyMs,
  }));
}

/** Answer with the WRITTEN WORD — the classic Stroop failure. */
function wordAnswers(plan: StroopSessionPlan, latencyMs: number): StroopResponse[] {
  return plan.trials.map((trial) => ({
    answer:
      trial.kind === 'color_word_conflict'
        ? trial.word
        : (trial.tokens[trial.targetIndex]?.color ?? null),
    latencyMs,
  }));
}
/* ------------------------------------------------------------------ */
/* Identity & palette                                                  */
/* ------------------------------------------------------------------ */

describe('G06 identity', () => {
  it('is wired to the real registry game and category', () => {
    expect(STROOP_GAME_ID).toBe('stroop_challenge');
    expect(STROOP_CATEGORY_ID).toBe('attention');

    expect(getGame('stroop_challenge').id).toBe(STROOP_GAME_ID);
    expect(getGame('stroop_challenge').primaryCategory).toBe(STROOP_CATEGORY_ID);
    expect(getGame('stroop_challenge').code).toBe('G06');
    expect(getGame('stroop_challenge').techniques).toEqual(['stroop_test', 'selective_attention']);
  });

  it('maps each sub-type to the technique the registry declares', () => {
    expect(STROOP_SUB_TYPES).toEqual(['color_word_conflict', 'selective_probe']);

    for (const subType of STROOP_SUB_TYPES) {
      expect(getSubType(subType).gameId).toBe(STROOP_GAME_ID);
      expect(getTechniqueIdForSubType(subType)).toBe(STROOP_TECHNIQUE_FOR_SUB_TYPE[subType]);
      expect(getCategoryForSubType(subType)).toBe(STROOP_CATEGORY_ID);
    }

    expect(STROOP_TECHNIQUE_FOR_SUB_TYPE.color_word_conflict).toBe('stroop_test');
    expect(STROOP_TECHNIQUE_FOR_SUB_TYPE.selective_probe).toBe('selective_attention');
  });

  it('uses `selective_probe` — `selective_attention` is a TECHNIQUE, not a sub-type', () => {
    // Reconciling this was a Phase 4A requirement: wiring Wave B to a
    // non-existent sub-type id would have produced an orphaned key.
    expect(SUB_TYPE_IDS).toContain('selective_probe');
    expect(SUB_TYPE_IDS).not.toContain('selective_attention');
    expect(TECHNIQUE_IDS).toContain('selective_attention');

    expect(getSubType('selective_probe').techniqueId).toBe('selective_attention');
  });

  it('exposes a four-colour palette with unique cue glyphs', () => {
    expect(STROOP_COLOR_IDS).toEqual(['red', 'blue', 'green', 'yellow']);
    expect(STROOP_CUE_SYMBOLS).toHaveLength(4);

    const cues = new Set<string>();
    for (const id of STROOP_COLOR_IDS) {
      const token = STROOP_PALETTE[id];
      expect(token.id).toBe(id);
      expect(token.word).toBe(id.toUpperCase());
      expect(token.hex).toMatch(/^#[0-9A-Fa-f]{6}$/u);
      expect(token.contrastHex).toMatch(/^#[0-9A-Fa-f]{6}$/u);
      expect(STROOP_CUE_FOR_COLOR[id]).toBe(token.cueSymbol);
      cues.add(token.cueSymbol);
    }

    // Colour-blind mode depends on the glyphs being distinguishable.
    expect(cues.size).toBe(4);
  });
});

/* ------------------------------------------------------------------ */
/* Cue accessibility policy                                            */
/* ------------------------------------------------------------------ */

describe('G06 cue accessibility', () => {
  it('enables cue glyphs for selective probes', () => {
    const policy = cueAccessibilityForSubType('selective_probe');
    expect(policy.enabled).toBe(true);
    expect(policy.reason.length).toBeGreaterThan(0);
  });

  it('clearly flags cues as OFF for pure Stroop, and says why', () => {
    const policy = cueAccessibilityForSubType('color_word_conflict');
    expect(policy.enabled).toBe(false);
    expect(policy.reason).toContain('ink');
  });

  it('never gives a pure Stroop trial a cue glyph, even when asked', () => {
    const plan = createStroopSessionPlan({
      seed: 'cue-override',
      level: 5,
      subType: 'color_word_conflict',
      cueSymbolsEnabled: true,
    });

    expect(plan.cueSymbolsEnabled).toBe(false);
    for (const trial of colorWordTrials(plan)) expect(trial.cue).toBeNull();
  });

  it('attaches a cue glyph to every selective token when enabled', () => {
    const plan = createStroopSessionPlan({
      seed: 'cue-on',
      level: 6,
      subType: 'selective_probe',
      cueSymbolsEnabled: true,
    });

    expect(plan.cueSymbolsEnabled).toBe(true);

    for (const trial of plan.trials) {
      if (trial.kind !== 'selective_probe') continue;
      for (const token of trial.tokens) {
        expect(token.cue).toBe(STROOP_CUE_FOR_COLOR[token.color]);
      }
    }
  });

  it('drops cue glyphs from selective tokens when disabled', () => {
    const plan = createStroopSessionPlan({
      seed: 'cue-off',
      level: 6,
      subType: 'selective_probe',
      cueSymbolsEnabled: false,
    });

    for (const trial of plan.trials) {
      if (trial.kind !== 'selective_probe') continue;
      for (const token of trial.tokens) expect(token.cue).toBeNull();
    }
  });
});
/* ------------------------------------------------------------------ */
/* Plan generation & difficulty scaling                                */
/* ------------------------------------------------------------------ */

describe('G06 plan generation', () => {
  it('is deterministic for a given seed, level and sub-type', () => {
    const a = createStroopSessionPlan({ seed: 'stroop', level: 5 });
    const b = createStroopSessionPlan({ seed: 'stroop', level: 5 });
    expect(a.trials).toEqual(b.trials);
  });

  it('diverges for different seeds', () => {
    const a = createStroopSessionPlan({ seed: 'alpha', level: 5 });
    const b = createStroopSessionPlan({ seed: 'beta', level: 5 });
    expect(a.trials).not.toEqual(b.trials);
  });

  it('defaults to the canonical `color_word_conflict` sub-type', () => {
    for (const level of LEVELS) {
      const plan = createStroopSessionPlan({ seed: `default-${level}`, level });
      expect(plan.subType).toBe('color_word_conflict');
      expect(plan.techniqueId).toBe('stroop_test');
      expect(plan.trials.every((t) => t.kind === 'color_word_conflict')).toBe(true);
    }
  });

  it('scales trial count inside 16..32', () => {
    for (const level of LEVELS) {
      const count = stroopTrialCountForLevel(level);
      expect(count).toBeGreaterThanOrEqual(MIN_STROOP_TRIALS);
      expect(count).toBeLessThanOrEqual(MAX_STROOP_TRIALS);

      const plan = createStroopSessionPlan({ seed: `count-${level}`, level });
      expect(plan.trialCount).toBe(count);
      expect(plan.trials).toHaveLength(count);
    }

    expect(stroopTrialCountForLevel(1)).toBe(MIN_STROOP_TRIALS);
    expect(stroopTrialCountForLevel(10)).toBe(MAX_STROOP_TRIALS);
  });

  it('stamps the registry identity onto every plan', () => {
    const conflict = createStroopSessionPlan({ seed: 'id1', level: 3 });
    expect(conflict.gameId).toBe(STROOP_GAME_ID);
    expect(conflict.categoryId).toBe(STROOP_CATEGORY_ID);

    const probe = createStroopSessionPlan({ seed: 'id2', level: 3, subType: 'selective_probe' });
    expect(probe.gameId).toBe(STROOP_GAME_ID);
    expect(probe.categoryId).toBe(STROOP_CATEGORY_ID);
    expect(probe.techniqueId).toBe('selective_attention');
    expect(probe.subType).toBe('selective_probe');
  });
});

describe('G06 incongruent ratio', () => {
  it('runs from ~50% at L1 to ~85% at L10', () => {
    expect(incongruentRatioForLevel(1)).toBeCloseTo(INCONGRUENT_RATIO_AT_L1, 10);
    expect(incongruentRatioForLevel(10)).toBeCloseTo(INCONGRUENT_RATIO_AT_L10, 10);
    expect(incongruentRatioForLevel(10)).toBeGreaterThan(incongruentRatioForLevel(1));
  });

  it('never falls outside the published endpoints', () => {
    for (const level of LEVELS) {
      const ratio = incongruentRatioForLevel(level);
      expect(ratio).toBeGreaterThanOrEqual(INCONGRUENT_RATIO_AT_L1 - 1e-9);
      expect(ratio).toBeLessThanOrEqual(INCONGRUENT_RATIO_AT_L10 + 1e-9);
    }
  });

  it('realizes the announced count EXACTLY, for every level and seed', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({ seed, level });
        const expected = incongruentCountFor(plan.trialCount, level);

        expect(plan.incongruentIndices).toHaveLength(expected);
        expect(plan.congruentIndices).toHaveLength(plan.trialCount - expected);
        expect(plan.realizedIncongruentRatio).toBeCloseTo(expected / plan.trialCount, 10);

        // Cross-check against the trials themselves, not just the index lists.
        const actual = colorWordTrials(plan).filter((t) => !t.congruent).length;
        expect(actual).toBe(expected);
      }
    }
  });

  it('always leaves at least one congruent AND one incongruent trial', () => {
    // Without both sides the interference cost is undefined.
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({ seed, level });
        expect(plan.incongruentIndices.length).toBeGreaterThanOrEqual(1);
        expect(plan.congruentIndices.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('keeps the realized ratio within 5 points of the target', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({ seed, level });
        expect(Math.abs(plan.realizedIncongruentRatio - plan.targetIncongruentRatio)).toBeLessThanOrEqual(0.05);
      }
    }
  });
});
/* ------------------------------------------------------------------ */
/* THE core rule: the answer is the ink, never the word                */
/* ------------------------------------------------------------------ */

describe('G06 the answer is ALWAYS the ink colour', () => {
  it('correctAnswerForTrial resolves to the ink on every conflict trial', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({ seed, level });

        for (const trial of colorWordTrials(plan)) {
          expect(correctAnswerForTrial(trial)).toBe(trial.inkColor);
          expect(STROOP_COLOR_IDS).toContain(correctAnswerForTrial(trial));
        }
      }
    }
  });

  it('on an incongruent trial the answer is provably NOT the written word', () => {
    let incongruentSeen = 0;

    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({ seed, level });

        for (const trial of colorWordTrials(plan)) {
          if (trial.congruent) {
            // Congruent means ink === word, so equality is expected there.
            expect(trial.inkColor).toBe(trial.word);
            continue;
          }

          incongruentSeen += 1;
          expect(trial.inkColor).not.toBe(trial.word);
          expect(correctAnswerForTrial(trial)).not.toBe(trial.word);
          expect(isIncongruentTrial(trial)).toBe(true);
        }
      }
    }

    // Guard against the loop silently never exercising the interesting case.
    expect(incongruentSeen).toBeGreaterThan(0);
  });

  it('a player who READS THE WORD scores zero on incongruent trials', () => {
    for (const level of LEVELS) {
      const plan = createStroopSessionPlan({ seed: `word-reader-${level}`, level });

      const evaluation = evaluateStroop({ plan, responses: wordAnswers(plan, 500) });

      // Every incongruent trial is answered wrong...
      expect(evaluation.incongruent.correct).toBe(0);
      expect(evaluation.incongruent.accuracy).toBe(0);
      expect(evaluation.incongruent.incorrect).toBe(plan.incongruentIndices.length);

      // ...and each of those misses is explicitly attributed to the decoy.
      expect(evaluation.readTheWordCount).toBe(plan.incongruentIndices.length);

      // Congruent trials are unaffected, because there the word IS the ink.
      expect(evaluation.congruent.correct).toBe(plan.congruentIndices.length);
      expect(evaluation.congruent.accuracy).toBe(1);
      expect(evaluation.readTheWordCount).toBeLessThan(evaluation.total.trials);
    }
  });

  it('a player who names the INK scores a perfect 1.0', () => {
    for (const level of LEVELS) {
      const plan = createStroopSessionPlan({ seed: `ink-${level}`, level });
      const evaluation = evaluateStroop({ plan, responses: inkAnswers(plan, 600) });

      expect(evaluation.total.accuracy).toBe(1);
      expect(evaluation.congruent.accuracy).toBe(1);
      expect(evaluation.incongruent.accuracy).toBe(1);
      expect(evaluation.readTheWordCount).toBe(0);
      expect(evaluation.total.incorrect).toBe(0);
      expect(evaluation.total.unanswered).toBe(0);
    }
  });

  it('counts unanswered trials separately from wrong ones', () => {
    const plan = createStroopSessionPlan({ seed: 'unanswered', level: 5 });

    const responses: StroopResponse[] = plan.trials.map((trial, index) =>
      index % 2 === 0
        ? { answer: correctAnswerForTrial(trial), latencyMs: 400 }
        : { answer: null, latencyMs: null },
    );

    const evaluation = evaluateStroop({ plan, responses });

    expect(evaluation.total.unanswered).toBe(plan.trials.length - Math.ceil(plan.trialCount / 2));
    expect(evaluation.total.correct + evaluation.total.incorrect + evaluation.total.unanswered).toBe(
      plan.trialCount,
    );
  });
});
/* ------------------------------------------------------------------ */
/* selective_probe                                                     */
/* ------------------------------------------------------------------ */

describe('G06 selective_probe', () => {
  it('widens the row with level: 3 / 5 / 7 tokens', () => {
    expect(probeTokenCountForLevel(1)).toBe(3);
    expect(probeTokenCountForLevel(3)).toBe(3);
    expect(probeTokenCountForLevel(4)).toBe(5);
    expect(probeTokenCountForLevel(7)).toBe(5);
    expect(probeTokenCountForLevel(8)).toBe(7);
    expect(probeTokenCountForLevel(10)).toBe(7);
  });

  it('builds well-formed rows for every level and seed', () => {
    for (const level of LEVELS) {
      for (const seed of SEEDS) {
        const plan = createStroopSessionPlan({
          seed,
          level,
          subType: 'selective_probe',
        });
        const expectedTokens = probeTokenCountForLevel(level);

        for (const trial of plan.trials) {
          if (trial.kind !== 'selective_probe') continue;

          expect(trial.tokens).toHaveLength(expectedTokens);
          expect(trial.targetIndex).toBe(Math.floor(expectedTokens / 2));

          const target = trial.tokens[trial.targetIndex];
          expect(target).toBeDefined();
          expect(trial.targetColor).toBe(target?.color);
          expect(correctAnswerForTrial(trial)).toBe(trial.targetColor);

          trial.tokens.forEach((token, position) => {
            expect(token.position).toBe(position);
            expect(STROOP_COLOR_IDS).toContain(token.color);
          });
        }
      }
    }
  });

  it('always carries a same-colour distractor, so uniqueness is no shortcut', () => {
    for (const level of LEVELS) {
      const plan = createStroopSessionPlan({
        seed: `probe-${level}`,
        level,
        subType: 'selective_probe',
      });

      for (const trial of plan.trials) {
        if (trial.kind !== 'selective_probe') continue;

        expect(trial.hasSameColorDistractor).toBe(true);

        const sameColor = trial.tokens.filter(
          (token, position) => position !== trial.targetIndex && token.color === trial.targetColor,
        );
        expect(sameColor.length).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('reports no congruent/incongruent split and zero interference cost', () => {
    const plan = createStroopSessionPlan({
      seed: 'probe-eval',
      level: 6,
      subType: 'selective_probe',
    });

    const evaluation = evaluateStroop({ plan, responses: inkAnswers(plan, 500) });

    expect(evaluation.congruent.trials).toBe(0);
    expect(evaluation.incongruent.trials).toBe(0);
    expect(evaluation.interferenceCostMs).toBe(0);
    expect(evaluation.readTheWordCount).toBe(0);
    expect(evaluation.total.trials).toBe(plan.trialCount);
    expect(evaluation.total.accuracy).toBe(1);
  });

  it('marks a trial wrong whenever the answer is not the target colour', () => {
    const plan = createStroopSessionPlan({
      seed: 'probe-wrong',
      level: 8,
      subType: 'selective_probe',
    });

    let wrongSeen = 0;
    const responses: StroopResponse[] = plan.trials.map((trial) => {
      if (trial.kind !== 'selective_probe') return { answer: null, latencyMs: null };

      // A colour that is DEFINITELY not the target, so the grading is unambiguous.
      const wrong = STROOP_COLOR_IDS.find((color) => color !== trial.targetColor);
      if (wrong !== undefined) wrongSeen += 1;

      return { answer: wrong ?? null, latencyMs: 400 };
    });

    expect(wrongSeen).toBe(plan.trialCount);

    const evaluation = evaluateStroop({ plan, responses });
    expect(evaluation.total.correct).toBe(0);
    expect(evaluation.total.accuracy).toBe(0);
    expect(evaluation.total.incorrect).toBe(plan.trialCount);
  });
});
/* ------------------------------------------------------------------ */
/* Stroop interference cost                                            */
/* ------------------------------------------------------------------ */

describe('G06 Stroop interference cost', () => {
  it('is exactly avgIncongruentLatencyMs - avgCongruentLatencyMs', () => {
    const plan = createStroopSessionPlan({ seed: 'ic', level: 7 });

    const responses: StroopResponse[] = plan.trials.map((trial) => ({
      answer: correctAnswerForTrial(trial),
      latencyMs: isIncongruentTrial(trial) ? 900 : 400,
    }));

    const evaluation = evaluateStroop({ plan, responses });

    expect(evaluation.congruent.avgLatencyMs).toBe(400);
    expect(evaluation.incongruent.avgLatencyMs).toBe(900);
    expect(evaluation.interferenceCostMs).toBe(500);
    expect(evaluation.interferenceRatio).toBeCloseTo(1.25, 10);
  });

  it('averages over EVERY trial on each side, not just the first', () => {
    const plan = createStroopSessionPlan({ seed: 'ic-multi', level: 9 });

    const congruentLatency = 300;
    const incongruentLatency = 850;

    const responses: StroopResponse[] = plan.trials.map((trial) => ({
      answer: correctAnswerForTrial(trial),
      latencyMs: isIncongruentTrial(trial) ? incongruentLatency : congruentLatency,
    }));

    const evaluation = evaluateStroop({ plan, responses });

    expect(evaluation.congruent.trials).toBe(plan.congruentIndices.length);
    expect(evaluation.incongruent.trials).toBe(plan.incongruentIndices.length);
    expect(evaluation.congruent.avgLatencyMs).toBe(congruentLatency);
    expect(evaluation.incongruent.avgLatencyMs).toBe(incongruentLatency);
    expect(evaluation.interferenceCostMs).toBe(incongruentLatency - congruentLatency);
  });

  it('goes NEGATIVE when the player is faster on conflict trials', () => {
    const plan = createStroopSessionPlan({ seed: 'ic-negative', level: 5 });

    const responses: StroopResponse[] = plan.trials.map((trial) => ({
      answer: correctAnswerForTrial(trial),
      latencyMs: isIncongruentTrial(trial) ? 300 : 500,
    }));

    const evaluation = evaluateStroop({ plan, responses });
    expect(evaluation.interferenceCostMs).toBe(-200);
    expect(evaluation.interferenceRatio).toBeCloseTo(-0.4, 10);
  });

  it('is zero when either side has no timed response', () => {
    const plan = createStroopSessionPlan({ seed: 'ic-none', level: 5 });

    const evaluation = evaluateStroop({
      plan,
      responses: plan.trials.map(() => ({ answer: null, latencyMs: null })),
    });

    expect(evaluation.interferenceCostMs).toBe(0);
    expect(evaluation.interferenceRatio).toBe(0);
    expect(evaluation.total.avgLatencyMs).toBe(0);
  });

  it('tracks the textbook effect: conflict slows the player down', () => {
    // A realistic mixed-speed player: slower on conflict, still mostly correct.
    const plan = createStroopSessionPlan({ seed: 'ic-real', level: 10 });

    let incongruentNumber = 0;
    const responses: StroopResponse[] = plan.trials.map((trial) => {
      const incongruent = isIncongruentTrial(trial);
      const latencyMs = incongruent ? 700 + (incongruentNumber += 1) * 10 : 420;
      return { answer: correctAnswerForTrial(trial), latencyMs };
    });

    const evaluation = evaluateStroop({ plan, responses });

    expect(evaluation.interferenceCostMs).toBeGreaterThan(0);
    expect(evaluation.incongruent.avgLatencyMs).toBeGreaterThan(evaluation.congruent.avgLatencyMs);
    expect(evaluation.total.accuracy).toBe(1);
  });
});

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

describe('G06 recording bridge', () => {
  it('emits one row per trial with the recorded latency', () => {
    const plan = createStroopSessionPlan({ seed: 'rec', level: 5 });
    const evaluation = evaluateStroop({ plan, responses: inkAnswers(plan, 555) });

    const records = stroopTrialRecords(evaluation);

    expect(records).toHaveLength(plan.trialCount);
    expect(records.every((r) => r.correct)).toBe(true);
    expect(records.every((r) => r.latencyMs === 555)).toBe(true);
  });

  it('records zero latency for trials that were never answered', () => {
    const plan = createStroopSessionPlan({ seed: 'rec-none', level: 5 });
    const evaluation = evaluateStroop({ plan, responses: [] });

    const records = stroopTrialRecords(evaluation);

    expect(records).toHaveLength(plan.trialCount);
    expect(records.every((r) => r.latencyMs === 0)).toBe(true);
    expect(records.every((r) => r.correct === false)).toBe(true);
  });

  it('never emits a negative latency', () => {
    const plan = createStroopSessionPlan({ seed: 'rec-neg', level: 4 });
    const evaluation = evaluateStroop({
      plan,
      responses: plan.trials.map((trial) => ({
        answer: correctAnswerForTrial(trial),
        latencyMs: -250,
      })),
    });

    expect(stroopTrialRecords(evaluation).every((r) => r.latencyMs === 0)).toBe(true);
  });
});