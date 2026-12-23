/**
 * Matiks Solo — G06 `stroop_challenge` engine.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * TWO SUB-TYPES, BOTH FROM THE REGISTRY
 * -------------------------------------
 *   `color_word_conflict` -> technique `stroop_test`
 *       A word (RED / BLUE / GREEN / YELLOW) printed in an ink colour. The
 *       correct answer is ALWAYS the ink, never the written word.
 *   `selective_probe`     -> technique `selective_attention`
 *       A row of colour tokens where only the cued/target token matters.
 *
 * NOTE: the registry calls the second sub-type `selective_probe`. The *technique*
 * it trains is `selective_attention`. Wave B wires to the sub-type id exactly as
 * declared in `registry.ts` / `types.ts` and never invents a parallel one.
 *
 * ANTI-SHORTCUT DESIGN
 * --------------------
 * A Stroop trial whose ink equals the word is "congruent" and can be answered by
 * reading; one whose ink differs is "incongruent" and cannot. The incongruent
 * share scales with level (50% at L1 up to 85% at L10) and is placed by EXACT
 * count, never by independent coin flips — a 16-trial block must not end up with
 * zero incongruent trials, which would leave the interference cost undefined.
 *
 * Selective probes carry at least one same-colour distractor, so "pick the
 * unique colour" is never a valid strategy: only positional attention works.
 */

import { createRng, seedFromString } from '../prng';
import type { Rng, RngSeed } from '../prng';
import { clampLevel, levelT } from '../generators';
import { chooseExactIndices, clampInt, meanOf, safeDivide } from './common';
import type { CategoryId, DifficultyLevel, GameId, SubType, TechniqueId } from '../types';

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

export const STROOP_GAME_ID: GameId = 'stroop_challenge';
export const STROOP_CATEGORY_ID: CategoryId = 'attention';

export const STROOP_SUB_TYPES = ['color_word_conflict', 'selective_probe'] as const;
export type StroopSubType = (typeof STROOP_SUB_TYPES)[number];

/**
 * Sub-type -> technique, mirroring `SUB_TYPES` in `registry.ts`.
 * `validateWaveBRegistry()` asserts this table never drifts.
 */
export const STROOP_TECHNIQUE_FOR_SUB_TYPE: Readonly<Record<StroopSubType, TechniqueId>> = {
  color_word_conflict: 'stroop_test',
  selective_probe: 'selective_attention',
} as const;

/* ------------------------------------------------------------------ */
/* Colour data (kept strictly separate from any UI rendering)          */
/* ------------------------------------------------------------------ */

export const STROOP_COLOR_IDS = ['red', 'blue', 'green', 'yellow'] as const;
export type StroopColorId = (typeof STROOP_COLOR_IDS)[number];

/** Colour-blind cue glyphs. Paired 1:1 with {@link STROOP_COLOR_IDS}. */
export const STROOP_CUE_SYMBOLS = ['triangle', 'circle', 'square', 'star'] as const;
export type StroopCueSymbol = (typeof STROOP_CUE_SYMBOLS)[number];

export interface StroopColorToken {
  readonly id: StroopColorId;
  /** Human label, e.g. `Red`. */
  readonly label: string;
  /** The word rendered on screen, e.g. `RED`. */
  readonly word: string;
  /** High-contrast ink on a dark surface. */
  readonly hex: string;
  /** Lighter variant used for outlines / disabled states. */
  readonly contrastHex: string;
  /** Shape cue so a colour-blind player can still tell the colours apart. */
  readonly cueSymbol: StroopCueSymbol;
}
/**
 * High-contrast palette.
 *
 * Every ink clears 4.5:1 against a near-black (`#0B1120`) surface, and the four
 * hues are also separated by lightness — not just hue — so the classic
 * red/green confusion pair stays distinguishable in greyscale.
 */
export const STROOP_PALETTE: Readonly<Record<StroopColorId, StroopColorToken>> = {
  red: {
    id: 'red',
    label: 'Red',
    word: 'RED',
    hex: '#F87171',
    contrastHex: '#FECACA',
    cueSymbol: 'triangle',
  },
  blue: {
    id: 'blue',
    label: 'Blue',
    word: 'BLUE',
    hex: '#60A5FA',
    contrastHex: '#BFDBFE',
    cueSymbol: 'circle',
  },
  green: {
    id: 'green',
    label: 'Green',
    word: 'GREEN',
    hex: '#4ADE80',
    contrastHex: '#BBF7D0',
    cueSymbol: 'square',
  },
  yellow: {
    id: 'yellow',
    label: 'Yellow',
    word: 'YELLOW',
    hex: '#FACC15',
    contrastHex: '#FEF08A',
    cueSymbol: 'star',
  },
} as const;

/** The four cue glyphs in palette order — handy for building a legend. */
export const STROOP_CUE_FOR_COLOR: Readonly<Record<StroopColorId, StroopCueSymbol>> = {
  red: STROOP_PALETTE.red.cueSymbol,
  blue: STROOP_PALETTE.blue.cueSymbol,
  green: STROOP_PALETTE.green.cueSymbol,
  yellow: STROOP_PALETTE.yellow.cueSymbol,
} as const;

export interface StroopCueAccessibility {
  readonly enabled: boolean;
  /** Why cues are on or off — surfaced verbatim in the accessibility panel. */
  readonly reason: string;
}

/**
 * Cue-glyph policy per sub-type.
 *
 * Selective rows are cue-enabled. Pure Stroop is deliberately cue-DISABLED and
 * says so loudly: the ink colour *is* the answer, so attaching a shape to it
 * would hand the player a second, non-conflicting channel and defeat the
 * inhibitory-control training the sub-type exists to provide.
 */
export function cueAccessibilityForSubType(subType: StroopSubType): StroopCueAccessibility {
  if (subType === 'selective_probe') {
    return {
      enabled: true,
      reason:
        'Selective probes pair every colour with a distinct cue glyph so the row stays ' +
        'readable without colour vision. Only the cued position matters, so the glyph ' +
        'never gives the answer away.',
    };
  }

  return {
    enabled: false,
    reason:
      'Pure Stroop trials are colour-only on purpose: the ink colour IS the correct ' +
      'answer, so adding a shape channel would let a player answer without resolving ' +
      'the word-ink conflict and would remove the training effect.',
  };
}

/* ------------------------------------------------------------------ */
/* Difficulty scaling                                                  */
/* ------------------------------------------------------------------ */

export const MIN_STROOP_TRIALS = 16;
export const MAX_STROOP_TRIALS = 32;

export const INCONGRUENT_RATIO_AT_L1 = 0.5;
export const INCONGRUENT_RATIO_AT_L10 = 0.85;

/** Target incongruent share for a level: 50% at L1 rising to 85% at L10. */
export function incongruentRatioForLevel(level: DifficultyLevel): number {
  const t = levelT(clampLevel(level));
  return INCONGRUENT_RATIO_AT_L1 + t * (INCONGRUENT_RATIO_AT_L10 - INCONGRUENT_RATIO_AT_L1);
}

/** Trial count for a level: 16 at L1 growing smoothly to 32 at L10. */
export function stroopTrialCountForLevel(level: DifficultyLevel): number {
  const t = levelT(clampLevel(level));
  return clampInt(
    MIN_STROOP_TRIALS + t * (MAX_STROOP_TRIALS - MIN_STROOP_TRIALS),
    MIN_STROOP_TRIALS,
    MAX_STROOP_TRIALS,
  );
}

/** Exact number of incongruent trials for a given block length. */
export function incongruentCountFor(trialCount: number, level: DifficultyLevel): number {
  return clampInt(Math.round(trialCount * incongruentRatioForLevel(level)), 1, trialCount);
}

/**
 * Selective-row width for a level: 3 tokens at L1-L3, 5 at L4-L7, 7 at L8-L10.
 * Always odd so the target can sit exactly in the middle.
 */
export function probeTokenCountForLevel(level: DifficultyLevel): number {
  const l = clampLevel(level);
  if (l <= 3) return 3;
  if (l <= 7) return 5;
  return 7;
}
/* ------------------------------------------------------------------ */
/* Trials                                                              */
/* ------------------------------------------------------------------ */

/**
 * `color_word_conflict`: a word printed in an ink colour.
 *
 * `word` is the DECOY and `inkColor` is ALWAYS the answer. Keeping them as two
 * separately named fields makes the "answer is never the text" rule structural
 * rather than a convention the evaluator has to remember.
 */
export interface StroopColorWordTrial {
  readonly index: number;
  readonly kind: 'color_word_conflict';
  readonly subType: 'color_word_conflict';
  /** The written word — a decoy. Never the correct answer. */
  readonly word: StroopColorId;
  /** The ink the word is drawn in. Always the correct answer. */
  readonly inkColor: StroopColorId;
  /** True when `word === inkColor` (easy), false when they conflict (hard). */
  readonly congruent: boolean;
  /** Colour-blind cue for the ink. Always `null` — pure Stroop is colour-only. */
  readonly cue: null;
}

/** One token in a selective row. */
export interface StroopProbeToken {
  /** Position in the row, left to right. */
  readonly position: number;
  readonly color: StroopColorId;
  /** Shape cue, or `null` when the accessibility mode is off. */
  readonly cue: StroopCueSymbol | null;
}

/**
 * `selective_probe`: a row of colour tokens where only one position matters.
 *
 * At least one distractor always shares the target's colour, so uniqueness
 * carries no information and the player must actually attend to position.
 */
export interface SelectiveProbeTrial {
  readonly index: number;
  readonly kind: 'selective_probe';
  readonly subType: 'selective_probe';
  readonly tokens: readonly StroopProbeToken[];
  /** The position the player must report on. Always the row centre. */
  readonly targetIndex: number;
  /** `tokens[targetIndex].color` — the only correct answer. */
  readonly targetColor: StroopColorId;
  readonly cueSymbolsEnabled: boolean;
  /** True when some distractor repeats the target colour (always true here). */
  readonly hasSameColorDistractor: boolean;
}

/** Discriminated union of the two Wave B Stroop trial shapes. */
export type StroopTrial = StroopColorWordTrial | SelectiveProbeTrial;

/**
 * THE answer rule, in one place.
 *
 * Every evaluator, review screen and test goes through this function, so there
 * is no second implementation that could disagree about whether the answer is
 * the ink or the word.
 */
export function correctAnswerForTrial(trial: StroopTrial): StroopColorId {
  return trial.kind === 'color_word_conflict' ? trial.inkColor : trial.targetColor;
}

/** True when this trial pits the written word against the ink. */
export function isIncongruentTrial(trial: StroopTrial): boolean {
  return trial.kind === 'color_word_conflict' && !trial.congruent;
}

/* ------------------------------------------------------------------ */
/* Plan                                                                */
/* ------------------------------------------------------------------ */

export interface StroopSessionPlan {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  readonly seed: RngSeed;
  readonly trials: readonly StroopTrial[];
  readonly trialCount: number;
  /** Indices of the incongruent trials (`color_word_conflict` only). */
  readonly incongruentIndices: readonly number[];
  /** Indices of the congruent trials (`color_word_conflict` only). */
  readonly congruentIndices: readonly number[];
  readonly targetIncongruentRatio: number;
  readonly realizedIncongruentRatio: number;
  readonly cueSymbolsEnabled: boolean;
  readonly cueAccessibility: StroopCueAccessibility;
}

export interface CreateStroopPlanInput {
  readonly seed: RngSeed;
  readonly level: DifficultyLevel;
  /** Defaults to the canonical `color_word_conflict`. */
  readonly subType?: StroopSubType;
  /** Override the level-derived block length (still clamped to 16..32). */
  readonly trialCount?: number;
  /** Override the level-derived cue policy. Defaults to the sub-type's policy. */
  readonly cueSymbolsEnabled?: boolean;
  readonly rng?: Rng;
}

/** Pick a colour that is NOT `excluded`, from the four-colour palette. */
function pickDifferentColor(rng: Rng, excluded: StroopColorId): StroopColorId {
  const others = STROOP_COLOR_IDS.filter((c) => c !== excluded);
  return rng.pick([...others]);
}
function buildColorWordTrial(
  rng: Rng,
  index: number,
  incongruent: boolean,
): StroopColorWordTrial {
  const word = rng.pick([...STROOP_COLOR_IDS]);
  // Congruent: ink === word. Incongruent: ink is a DIFFERENT colour, by
  // construction — never by a coin flip that could accidentally land on `word`.
  const inkColor = incongruent ? pickDifferentColor(rng, word) : word;

  return {
    index,
    kind: 'color_word_conflict',
    subType: 'color_word_conflict',
    word,
    inkColor,
    congruent: inkColor === word,
    cue: null,
  };
}

function buildProbeTrial(
  rng: Rng,
  index: number,
  tokenCount: number,
  cueSymbolsEnabled: boolean,
): SelectiveProbeTrial {
  const targetIndex = Math.floor(tokenCount / 2);
  const targetColor = rng.pick([...STROOP_COLOR_IDS]);

  const colors: StroopColorId[] = [];
  for (let i = 0; i < tokenCount; i += 1) colors.push(rng.pick([...STROOP_COLOR_IDS]));
  colors[targetIndex] = targetColor;

  // Guarantee a same-colour distractor. Without it, "spot the odd colour out"
  // would solve the trial without ever attending to the cued position, which
  // would train nothing. `tokenCount >= 3` and an odd width mean the last slot
  // is never the target slot, so the substitution is always safe.
  const hasSameColorDistractor = colors.some(
    (color, position) => position !== targetIndex && color === targetColor,
  );
  if (!hasSameColorDistractor) colors[tokenCount - 1] = targetColor;

  const tokens: StroopProbeToken[] = colors.map((color, position) => ({
    position,
    color,
    cue: cueSymbolsEnabled ? STROOP_CUE_FOR_COLOR[color] : null,
  }));

  return {
    index,
    kind: 'selective_probe',
    subType: 'selective_probe',
    tokens,
    targetIndex,
    targetColor,
    cueSymbolsEnabled,
    hasSameColorDistractor: true,
  };
}

/**
 * Build a deterministic Stroop block.
 *
 * Deterministic in `(seed, level, subType, trialCount)`.
 */
export function createStroopSessionPlan(input: CreateStroopPlanInput): StroopSessionPlan {
  const level = clampLevel(input.level);
  const subType: StroopSubType = input.subType ?? 'color_word_conflict';

  const rng =
    input.rng ?? createRng(seedFromString('stroop', String(input.seed), level, subType));

  const requested = input.trialCount ?? stroopTrialCountForLevel(level);
  const trialCount = clampInt(requested, MIN_STROOP_TRIALS, MAX_STROOP_TRIALS);

  const cueAccessibility = cueAccessibilityForSubType(subType);
  // The override only ever reaches `selective_probe`: a `StroopColorWordTrial`
  // carries `cue: null` structurally, so pure Stroop can never gain a shape
  // channel even if a caller asks for one.
  const cueSymbolsEnabled =
    subType === 'selective_probe' ? (input.cueSymbolsEnabled ?? cueAccessibility.enabled) : false;

  const trials: StroopTrial[] = [];

  if (subType === 'color_word_conflict') {
    const incongruentCount = incongruentCountFor(trialCount, level);
    const incongruentSet = new Set<number>(
      chooseExactIndices(rng, trialCount, incongruentCount),
    );

    for (let i = 0; i < trialCount; i += 1) {
      trials.push(buildColorWordTrial(rng, i, incongruentSet.has(i)));
    }
  } else {
    const tokenCount = probeTokenCountForLevel(level);
    for (let i = 0; i < trialCount; i += 1) {
      trials.push(buildProbeTrial(rng, i, tokenCount, cueSymbolsEnabled));
    }
  }

  const incongruentIndices: number[] = [];
  const congruentIndices: number[] = [];

  trials.forEach((trial, i) => {
    if (trial.kind !== 'color_word_conflict') return;
    if (trial.congruent) congruentIndices.push(i);
    else incongruentIndices.push(i);
  });

  return {
    gameId: STROOP_GAME_ID,
    subType,
    categoryId: STROOP_CATEGORY_ID,
    techniqueId: STROOP_TECHNIQUE_FOR_SUB_TYPE[subType],
    level,
    seed: input.seed,
    trials,
    trialCount,
    incongruentIndices,
    congruentIndices,
    targetIncongruentRatio: incongruentRatioForLevel(level),
    realizedIncongruentRatio: safeDivide(incongruentIndices.length, trialCount),
    cueSymbolsEnabled,
    cueAccessibility,
  };
}
/* ------------------------------------------------------------------ */
/* Responses & evaluation                                              */
/* ------------------------------------------------------------------ */

/** What the player answered on one trial. `null` means "no answer in time". */
export interface StroopResponse {
  readonly answer: StroopColorId | null;
  readonly latencyMs: number | null;
}

export const NO_STROOP_RESPONSE: StroopResponse = { answer: null, latencyMs: null };

export interface StroopStreamStats {
  readonly trials: number;
  readonly correct: number;
  readonly incorrect: number;
  readonly unanswered: number;
  /** `correct / trials`; 0 when the stream is empty. */
  readonly accuracy: number;
  /** Mean latency over trials that actually recorded one; 0 when none did. */
  readonly avgLatencyMs: number;
}

export interface StroopTrialReview {
  readonly index: number;
  readonly trial: StroopTrial;
  readonly correctAnswer: StroopColorId;
  readonly submitted: StroopColorId | null;
  readonly correct: boolean;
  /** True when the player answered with the WRITTEN WORD on a conflict trial. */
  readonly readTheWord: boolean;
  readonly incongruent: boolean;
  readonly latencyMs: number | null;
}

export interface StroopEvaluation {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly categoryId: CategoryId;
  readonly techniqueId: TechniqueId;
  readonly level: number;
  /** Congruent trials (`color_word_conflict` only; empty for selective probes). */
  readonly congruent: StroopStreamStats;
  /** Incongruent trials (`color_word_conflict` only; empty for selective probes). */
  readonly incongruent: StroopStreamStats;
  /**
   * Stroop Interference Cost:
   *   `avgIncongruentLatencyMs - avgCongruentLatencyMs`
   *
   * Positive means the conflict slowed the player down — the textbook Stroop
   * effect. Zero when either side has no timed response, because a difference
   * against "no data" is meaningless rather than zero-cost.
   */
  readonly interferenceCostMs: number;
  /** `interferenceCostMs / avgCongruentLatencyMs`; 0 when undefined. */
  readonly interferenceRatio: number;
  readonly total: StroopStreamStats;
  /** How often the player answered with the word instead of the ink. */
  readonly readTheWordCount: number;
  readonly trials: readonly StroopTrialReview[];
}

export interface EvaluateStroopInput {
  readonly plan: StroopSessionPlan;
  /** Positional, one entry per trial. Shorter arrays are treated as unanswered. */
  readonly responses: readonly StroopResponse[];
}

/* ------------------------------------------------------------------ */
/* Stream accumulation                                                 */
/* ------------------------------------------------------------------ */

interface StreamBucket {
  correct: number;
  incorrect: number;
  unanswered: number;
  latencies: number[];
}

function newBucket(): StreamBucket {
  return { correct: 0, incorrect: 0, unanswered: 0, latencies: [] };
}

function accumulate(
  bucket: StreamBucket,
  response: StroopResponse,
  correct: boolean,
): void {
  if (response.answer === null) bucket.unanswered += 1;
  else if (correct) bucket.correct += 1;
  else bucket.incorrect += 1;

  if (response.latencyMs !== null) bucket.latencies.push(Math.max(0, response.latencyMs));
}

function finalize(trials: number, bucket: StreamBucket): StroopStreamStats {
  return {
    trials,
    correct: bucket.correct,
    incorrect: bucket.incorrect,
    unanswered: bucket.unanswered,
    accuracy: safeDivide(bucket.correct, trials),
    avgLatencyMs: meanOf(bucket.latencies),
  };
}
/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

/**
 * Score a completed Stroop block.
 *
 * The grading rule is deliberately single-sourced: `correctAnswerForTrial()`.
 * There is no second place in this module that decides whether the answer is
 * the ink or the word, so the "never the text" guarantee cannot be broken by
 * an evaluator bug.
 */
export function evaluateStroop(input: EvaluateStroopInput): StroopEvaluation {
  const { plan, responses } = input;

  const trials: StroopTrialReview[] = [];

  const congruentBucket = newBucket();
  const incongruentBucket = newBucket();
  const totalBucket = newBucket();

  let readTheWordCount = 0;
  let congruentTrials = 0;
  let incongruentTrials = 0;

  plan.trials.forEach((trial, index) => {
    const response = responses[index] ?? NO_STROOP_RESPONSE;
    const expected = correctAnswerForTrial(trial);
    const correct = response.answer !== null && response.answer === expected;

    const incongruent = isIncongruentTrial(trial);

    // Did the player fall for the decoy? Only meaningful on a conflict trial.
    const readTheWord =
      incongruent &&
      trial.kind === 'color_word_conflict' &&
      response.answer !== null &&
      response.answer === trial.word;
    if (readTheWord) readTheWordCount += 1;

    if (incongruent) {
      incongruentTrials += 1;
      accumulate(incongruentBucket, response, correct);
    } else if (trial.kind === 'color_word_conflict') {
      congruentTrials += 1;
      accumulate(congruentBucket, response, correct);
    }

    accumulate(totalBucket, response, correct);

    trials.push({
      index,
      trial,
      correctAnswer: expected,
      submitted: response.answer,
      correct,
      readTheWord,
      incongruent,
      latencyMs: response.latencyMs,
    });
  });

  const congruent = finalize(congruentTrials, congruentBucket);
  const incongruent = finalize(incongruentTrials, incongruentBucket);
  const total = finalize(plan.trials.length, totalBucket);

  const interferenceCostMs =
    congruent.trials > 0 &&
    incongruent.trials > 0 &&
    congruent.avgLatencyMs > 0 &&
    incongruent.avgLatencyMs > 0
      ? incongruent.avgLatencyMs - congruent.avgLatencyMs
      : 0;

  return {
    gameId: plan.gameId,
    subType: plan.subType,
    categoryId: plan.categoryId,
    techniqueId: plan.techniqueId,
    level: plan.level,
    congruent,
    incongruent,
    interferenceCostMs,
    interferenceRatio: safeDivide(interferenceCostMs, congruent.avgLatencyMs),
    total,
    readTheWordCount,
    trials,
  };
}

/* ------------------------------------------------------------------ */
/* Recording bridge                                                    */
/* ------------------------------------------------------------------ */

/** A per-trial scoring result, before the session-level sub-type/level are attached. */
export interface StroopTrialOutcomeRecord {
  readonly correct: boolean;
  readonly latencyMs: number;
}

/**
 * One `AttemptLog`-shaped row per presented trial.
 *
 * Latency is clamped at the bridge, not just at evaluation time: a diagnostic
 * review row may honestly show the raw (possibly negative) delta, but a durable
 * `AttemptLog` must never carry one, because every downstream consumer
 * (`weakness.ts`, `metrics.ts`, `adaptive.ts`) treats latency as a duration.
 */
export function stroopTrialRecords(
  evaluation: StroopEvaluation,
): readonly StroopTrialOutcomeRecord[] {
  return evaluation.trials.map((review) => ({
    correct: review.correct,
    latencyMs: Math.max(0, review.latencyMs ?? 0),
  }));
}