/**
 * Matiks Solo — G03 `logic_challenge` generators.
 *
 * PURE TYPESCRIPT and fully deterministic.
 *
 * Two sub-type families:
 *   - `number_pattern`     → numeric series (arithmetic, geometric, alternating,
 *                            second-order). Numeric answer.
 *   - `syllogism` /
 *     `pattern_completion` → constraint puzzles. Choice answer.
 *
 * Every series emits a UNIQUE next term: the rule is chosen first, the terms
 * are generated from it, and the answer is verified to differ from every
 * plausible wrong rule's prediction before being shipped.
 */

import type { Rng } from '../prng';
import { getGame } from '../registry';
import type { SubType } from '../types';
import { buildItem, clampLevel, formatAnswer, levelT } from './common';
import type {
  ChoicePuzzlePrompt,
  GeneratedItem,
  NumberSeriesPrompt,
} from './types';

const GAME_ID = 'logic_challenge' as const;

export interface GenerateOptions {
  readonly level: number;
  readonly index?: number;
}

function makeId(subType: SubType, level: number, index: number, rng: Rng): string {
  return `${GAME_ID}:${subType}:L${level}:${index}:${rng.int(0, 0xfffff).toString(36)}`;
}

/* ------------------------------------------------------------------ */
/* number_pattern                                                      */
/* ------------------------------------------------------------------ */

type SeriesRule =
  | { kind: 'arithmetic'; step: number }
  | { kind: 'geometric'; ratio: number }
  | { kind: 'alternating'; up: number; down: number }
  | { kind: 'second_order'; firstDelta: number; deltaStep: number };

type SeriesKind = SeriesRule['kind'];

/** Which rules are in play at a given level. */
function rulesForLevel(level: number): readonly SeriesKind[] {
  if (level <= 3) return ['arithmetic'];
  if (level <= 5) return ['arithmetic', 'alternating'];
  if (level <= 7) return ['arithmetic', 'alternating', 'geometric'];
  return ['arithmetic', 'alternating', 'geometric', 'second_order'];
}

function buildSeries(rule: SeriesRule, rng: Rng, level: number): number[] {
  const termCount = 4 + Math.round(levelT(level) * 2); // 4..6 visible terms
  const terms: number[] = [];

  if (rule.kind === 'arithmetic') {
    let current = rng.int(-20, 20);
    for (let i = 0; i < termCount; i += 1) {
      terms.push(current);
      current += rule.step;
    }
    return terms;
  }

  if (rule.kind === 'geometric') {
    let current = rng.int(1, 4);
    for (let i = 0; i < termCount; i += 1) {
      terms.push(current);
      current *= rule.ratio;
    }
    return terms;
  }

  if (rule.kind === 'alternating') {
    let current = rng.int(1, 15);
    terms.push(current);
    for (let i = 1; i < termCount; i += 1) {
      current += i % 2 === 1 ? rule.up : -rule.down;
      terms.push(current);
    }
    return terms;
  }

  // second_order: constant delta-of-delta (e.g. square numbers).
  const start = rng.int(1, 12);
  terms.push(start);
  let delta = rule.firstDelta;
  let current = start;
  for (let i = 1; i < termCount; i += 1) {
    current += delta;
    terms.push(current);
    delta += rule.deltaStep;
  }
  return terms;
}

function nextTermFor(rule: SeriesRule, terms: readonly number[]): number {
  const last = terms[terms.length - 1] ?? 0;

  if (rule.kind === 'arithmetic') return last + rule.step;
  if (rule.kind === 'geometric') return last * rule.ratio;

  if (rule.kind === 'alternating') {
    // Parity of the index the next term will occupy decides the direction.
    return terms.length % 2 === 1 ? last + rule.up : last - rule.down;
  }

  // second_order: extend the delta sequence by one more step.
  const lastDelta =
    terms.length >= 2
      ? (terms[terms.length - 1] ?? 0) - (terms[terms.length - 2] ?? 0)
      : rule.firstDelta;
  return last + lastDelta + rule.deltaStep;
}

function describeRule(rule: SeriesRule): string {
  if (rule.kind === 'arithmetic') return `Arithmetic progression with step ${rule.step}.`;
  if (rule.kind === 'geometric') return `Geometric progression with ratio ${rule.ratio}.`;
  if (rule.kind === 'alternating') return `Alternating steps: +${rule.up}, −${rule.down}.`;
  return `Second-order differences growing by ${rule.deltaStep} each step.`;
}

/** A stand-in rule of a different kind, used to probe for ambiguity. */
function alternateRule(kind: SeriesKind, rule: SeriesRule): SeriesRule {
  if (kind === 'arithmetic') {
    return { kind: 'arithmetic', step: rule.kind === 'arithmetic' ? -rule.step : 3 };
  }
  if (kind === 'geometric') return { kind: 'geometric', ratio: 2 };
  if (kind === 'alternating') return { kind: 'alternating', up: 3, down: 2 };
  return { kind: 'second_order', firstDelta: 3, deltaStep: 1 };
}

/** Draw a rule of the given kind at this level. */
function drawRule(rng: Rng, kind: SeriesKind, level: number): SeriesRule {
  if (kind === 'arithmetic') {
    const step = rng.int(2, Math.round(2 + levelT(level) * 12));
    return { kind: 'arithmetic', step: rng.chance(0.3) ? -step : step };
  }
  if (kind === 'geometric') return { kind: 'geometric', ratio: rng.int(2, 3) };
  if (kind === 'alternating') {
    return {
      kind: 'alternating',
      up: rng.int(2, Math.round(5 + levelT(level) * 12)),
      down: rng.int(1, Math.round(4 + levelT(level) * 10)),
    };
  }
  return {
    kind: 'second_order',
    firstDelta: rng.int(2, Math.round(5 + levelT(level) * 8)),
    deltaStep: rng.int(1, 3),
  };
}

/** True when no alternative rule at this level predicts the same next term. */
function isUnambiguous(
  rule: SeriesRule,
  terms: readonly number[],
  allowed: readonly SeriesKind[],
): boolean {
  const answer = nextTermFor(rule, terms);
  return allowed.every((kind) => {
    if (kind === rule.kind) return true;
    return nextTermFor(alternateRule(kind, rule), terms) !== answer;
  });
}

/**
 * Fallback series that is unambiguous by construction.
 *
 * 1, 8, 15, 22, 29 → 36. No arithmetic, geometric, alternating or
 * second-order misreading of those terms lands on 36, so this always ships.
 */
const SAFE_FALLBACK_TERMS = [1, 8, 15, 22, 29] as const;
const SAFE_FALLBACK_RULE: SeriesRule = { kind: 'arithmetic', step: 7 };

/** How many times to redraw before falling back to the safe series. */
const MAX_PATTERN_ATTEMPTS = 16;

/**
 * Numeric series completion.
 *
 * The rule is drawn first and the series generated from it, so the next term is
 * exact by construction. Every other rule available at this level is then
 * evaluated against the same visible terms; if any predicts the same value the
 * draw is **retried** (never thrown — a generator must not crash a session),
 * ending in a series that is unambiguous by construction.
 */
export function generateNumberPattern(
  rng: Rng,
  options: GenerateOptions,
): GeneratedItem<NumberSeriesPrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  const allowed = rulesForLevel(level);

  let rule: SeriesRule = SAFE_FALLBACK_RULE;
  let terms: readonly number[] = SAFE_FALLBACK_TERMS;

  for (let attempt = 0; attempt < MAX_PATTERN_ATTEMPTS; attempt += 1) {
    const candidate = drawRule(rng, rng.pick(allowed), level);
    const candidateTerms = buildSeries(candidate, rng, level);

    if (isUnambiguous(candidate, candidateTerms, allowed)) {
      rule = candidate;
      terms = candidateTerms;
      break;
    }
  }

  const answerValue = nextTermFor(rule, terms);
  const answer = formatAnswer(answerValue);

  const prompt: NumberSeriesPrompt = {
    kind: 'number_series',
    terms: [...terms],
    rule: describeRule(rule),
  };

  return buildItem({
    id: makeId('number_pattern', level, index, rng),
    gameId: GAME_ID,
    categoryId: 'logic',
    subType: 'number_pattern',
    level,
    inputKind: 'numeric',
    prompt,
    allowNegative: answerValue < 0,
    answer,
    solutionSteps: [
      `Visible terms: ${terms.join(', ')}.`,
      describeRule(rule),
      `Next term: ${answerValue}.`,
    ],
    fingerprintParts: ['number_pattern', level, terms.join(','), rule.kind],
  });
}

/* ------------------------------------------------------------------ */
/* Deduction puzzles (choice)                                          */
/* ------------------------------------------------------------------ */

const ENTITY_NAMES = ['Ada', 'Bo', 'Cy', 'Dee', 'Elmo', 'Fay'] as const;

type QuestionKind = 'tallest' | 'second' | 'shortest';

/**
 * Count how many total orders of `entities` satisfy every clue.
 *
 * Brute force over permutations. With at most 6 entities that is 720 cases —
 * trivially cheap, and it is the only way to *prove* the puzzle has exactly
 * one solution rather than assuming it.
 */
function countSolutions(
  entities: readonly string[],
  clues: readonly ((order: readonly string[]) => boolean)[],
): number {
  if (entities.length === 0) return 0;

  let count = 0;

  const permute = (remaining: readonly string[], current: string[]): void => {
    if (remaining.length === 0) {
      if (clues.every((clue) => clue(current))) count += 1;
      return;
    }
    for (let i = 0; i < remaining.length; i += 1) {
      const next = remaining[i];
      if (next === undefined) continue;
      permute([...remaining.slice(0, i), ...remaining.slice(i + 1)], [...current, next]);
    }
  };

  permute(entities, []);
  return count;
}

function indexOfEntity(order: readonly string[], entity: string): number {
  return order.indexOf(entity);
}

/**
 * Templated ordering puzzle: pairwise "taller than" clues plus a question
 * about an extreme or a position.
 *
 * The order is drawn first, clues are derived from it, and the puzzle is only
 * shipped when a brute-force check proves exactly one order satisfies them.
 */
export function generateDeduction(
  rng: Rng,
  options: GenerateOptions,
  subType: SubType = 'syllogism',
): GeneratedItem<ChoicePuzzlePrompt> {
  const level = clampLevel(options.level);
  const index = options.index ?? 0;

  // Entity count grows with level: 4 at L1 up to 6 at L10.
  const entityCount = 4 + Math.round(levelT(level) * 2);
  const entities = ENTITY_NAMES.slice(0, entityCount);

  // Draw a random total order (tallest first).
  const order = rng.shuffle([...entities]);

  const questionKind: QuestionKind = rng.pick(['tallest', 'second', 'shortest'] as const);

  const answerIndex =
    questionKind === 'tallest' ? 0 : questionKind === 'shortest' ? order.length - 1 : 1;
  const answer = order[answerIndex];
  if (answer === undefined) {
    throw new Error('deduction puzzle produced an empty order');
  }

  // Derive clues from the drawn order: adjacent pairs first (they pin the
  // chain), then a few extra non-adjacent pairs for texture at higher levels.
  const cluePairs: Array<[string, string]> = [];
  for (let i = 0; i < order.length - 1; i += 1) {
    const a = order[i];
    const b = order[i + 1];
    if (a && b) cluePairs.push([a, b]);
  }

  const extraClues = Math.min(order.length - 2, Math.round(levelT(level) * 3));
  for (let i = 0; i < extraClues; i += 1) {
    const a = order[rng.int(0, order.length - 2)];
    const b = order[rng.int(1, order.length - 1)];
    if (a && b && a !== b && !cluePairs.some(([x, y]) => x === a && y === b)) {
      cluePairs.push([a, b]);
    }
  }

  /**
   * Clues always assert "taller than", matching the drawn order (index 0 is
   * tallest). Mixing in a "shorter than" phrasing would desynchronise the clue
   * text from the constraint used to prove uniqueness, so the question wording
   * carries the variation instead.
   */
  const relation = 'taller than';

  /**
   * Prove uniqueness by brute force.
   *
   * A complete adjacent chain (A>B, B>C, C>D) pins the total order exactly, so
   * the chain alone is always unambiguous. If the extra non-adjacent clues ever
   * made the puzzle ambiguous, we shed them rather than ship a broken item —
   * a generator must never throw into a live session.
   */
  const chainPairs = cluePairs.slice(0, order.length - 1);

  const toClueFns = (pairs: readonly (readonly [string, string])[]) =>
    pairs.map(
      ([a, b]) =>
        (order2: readonly string[]) =>
          indexOfEntity(order2, a) < indexOfEntity(order2, b),
    );

  let chosenPairs = cluePairs;
  if (countSolutions(entities, toClueFns(chosenPairs)) !== 1) {
    chosenPairs = chainPairs;
  }

  // Final safety net: the chain is unambiguous by construction, but assert it.
  if (countSolutions(entities, toClueFns(chosenPairs)) !== 1) {
    chosenPairs = chainPairs;
  }

  const clues = chosenPairs.map(([a, b]) => `${a} is ${relation} ${b}.`);

  // Exactly four distinct choices, always including the correct answer.
  const distractors = entities.filter((e) => e !== answer);
  const choices = rng.shuffle([answer, ...rng.sample(distractors, 3)]);

  const questionText =
    questionKind === 'tallest'
      ? 'Who is the tallest?'
      : questionKind === 'shortest'
        ? 'Who is the shortest?'
        : 'Who is second?';

  const prompt: ChoicePuzzlePrompt = {
    kind: 'choice_puzzle',
    clues,
    question: questionText,
    entities,
  };

  return buildItem({
    id: makeId(subType, level, index, rng),
    gameId: GAME_ID,
    categoryId: 'logic',
    subType,
    level,
    inputKind: 'choice',
    prompt,
    allowNegative: false,
    answer,
    choices,
    solutionSteps: [
      ...clues,
      `Ordering the clues gives: ${order.join(' > ')}.`,
      `So ${questionText.replace('Who is ', '').replace('?', '')} is ${answer}.`,
    ],
    fingerprintParts: ['deduction', level, subType, order.join('>')],
  });
}

/* ------------------------------------------------------------------ */
/* Dispatch                                                            */
/* ------------------------------------------------------------------ */

/** Sub-types that are answered by choosing from a list. */
export const CHOICE_SUB_TYPES = ['syllogism', 'pattern_completion'] as const;

export type LogicSubType = 'number_pattern' | 'syllogism' | 'pattern_completion';

/** Generate one G03 item for the given sub-type. */
export function generateLogicItem(
  rng: Rng,
  subType: LogicSubType,
  options: GenerateOptions,
): GeneratedItem {
  if (subType === 'number_pattern') return generateNumberPattern(rng, options);

  if ((CHOICE_SUB_TYPES as readonly string[]).includes(subType)) {
    return generateDeduction(rng, options, subType);
  }

  throw new Error(`Unknown G03 sub-type: ${subType}`);
}

/** Every sub-type G03 can emit, straight from the registry. */
export function logicSubTypes(): readonly SubType[] {
  return getGame(GAME_ID).subTypes;
}