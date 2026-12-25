/**
 * Matiks Solo — Question uniqueness domain utilities.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * Provides:
 *   - A bounded FIFO fingerprint ring buffer per game.
 *   - A canonical fingerprint builder layered on the existing PRNG hash.
 *   - Deterministic category/sub-type rotation.
 *   - A strictly bounded non-repeating question draw with safe exhaustion.
 */

import { makeFingerprint } from './generators/common';
import type { GeneratedItem } from './generators/types';
import { seedFromString } from './prng';
import type { CategoryId, GameId, SubType } from './types';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** Maximum persisted fingerprints retained per game (FIFO eviction). */
export const QUESTION_HISTORY_LIMIT = 500;

/** Strict retry cap for one unique-question draw. */
export const MAX_GENERATION_ATTEMPTS = 24;

/** Version of the canonical question-fingerprint format. */
export const CANONICAL_GENERATOR_VERSION = 1;

/** Bounded per-game persisted question fingerprint history. */
export type QuestionHistory = Readonly<Partial<Record<GameId, readonly string[]>>>;

/** Any iterable of fingerprints (array or Set). */
export type FingerprintSource = Iterable<string>;

/* ------------------------------------------------------------------ */
/* Canonical fingerprint                                               */
/* ------------------------------------------------------------------ */

export interface CanonicalFingerprintInput {
  readonly gameId: GameId;
  readonly generatorVersion?: number | string;
  readonly subType?: SubType;
  readonly categoryId?: CategoryId;
  /** Alias accepted for callers that only have a category label/id. */
  readonly category?: CategoryId;
  readonly prompt?: unknown;
  readonly parameters?: unknown;
  /** Alias for `parameters`. */
  readonly params?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeText(text: string): string {
  return text.trim().replace(/\s+/gu, ' ');
}

function canonicalizeValue(value: unknown, depth = 0): string {
  if (depth > 16) return '"[depth]"';
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';

  switch (typeof value) {
    case 'string':
      return JSON.stringify(normalizeText(value));
    case 'number':
      if (!Number.isFinite(value)) return String(value);
      return String(Object.is(value, -0) ? 0 : value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'bigint':
      return `${value.toString()}n`;
    case 'symbol':
      return 'symbol';
    case 'function':
      return 'function';
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((entry) => canonicalizeValue(entry, depth + 1)).join(',')}]`;
      }
      if (!isRecord(value)) return 'object';
      const keys = Object.keys(value).sort();
      const parts: string[] = [];
      for (const key of keys) {
        const entry = value[key];
        if (entry === undefined) continue;
        parts.push(`${JSON.stringify(normalizeText(key))}:${canonicalizeValue(entry, depth + 1)}`);
      }
      return `{${parts.join(',')}}`;
    }
    default:
      return 'unknown';
  }
}

/**
 * Deterministic canonical fingerprint string for a generated question.
 *
 * Reuses the existing `makeFingerprint` hash so stored history is consistent
 * with Wave A's item-level fingerprint format. Includes game id, generator
 * version, sub-type/category and normalized prompt/parameters.
 */
export function buildCanonicalFingerprint(input: CanonicalFingerprintInput): string {
  const version = input.generatorVersion ?? CANONICAL_GENERATOR_VERSION;
  const category = input.categoryId ?? input.category ?? '';
  const prompt = canonicalizeValue(input.prompt ?? '');
  const parameters = canonicalizeValue(input.parameters ?? input.params ?? '');

  return makeFingerprint([
    'question',
    input.gameId,
    `v${String(version)}`,
    input.subType ?? '',
    category,
    prompt,
    parameters,
  ]);
}

/** Canonical fingerprint for a concrete generated item. */
export function fingerprintGeneratedItem(
  item: Pick<
    GeneratedItem,
    'gameId' | 'subType' | 'categoryId' | 'prompt' | 'level' | 'answer'
  >,
  generatorVersion: number | string = CANONICAL_GENERATOR_VERSION,
): string {
  return buildCanonicalFingerprint({
    gameId: item.gameId,
    generatorVersion,
    subType: item.subType,
    categoryId: item.categoryId,
    prompt: item.prompt,
    parameters: {
      level: item.level,
      answer: item.answer,
    },
  });
}

/* ------------------------------------------------------------------ */
/* Bounded fingerprint ring buffer                                     */
/* ------------------------------------------------------------------ */

function resolveLimit(limit: number | undefined): number {
  if (limit === undefined) return QUESTION_HISTORY_LIMIT;
  if (!Number.isFinite(limit)) return QUESTION_HISTORY_LIMIT;
  return Math.max(0, Math.floor(limit));
}

function normalizeFingerprintList(
  fingerprints: readonly string[],
  limit: number,
): readonly string[] {
  if (limit <= 0) return [];

  const seen = new Set<string>();
  const reversed: string[] = [];

  for (let index = fingerprints.length - 1; index >= 0; index -= 1) {
    const entry = fingerprints[index];
    if (typeof entry !== 'string' || entry.length === 0) continue;
    if (seen.has(entry)) continue;
    seen.add(entry);
    reversed.push(entry);
    if (reversed.length >= limit) break;
  }

  return reversed.reverse();
}

/**
 * Pure FIFO updater for a per-game fingerprint history.
 *
 * New fingerprints are appended as most recent; duplicates collapse to their
 * newest position. The result never exceeds `limit` entries per game, and
 * other games' histories are preserved by reference.
 */
export function appendFingerprints(
  history: QuestionHistory | undefined,
  gameId: GameId,
  fingerprints: readonly string[],
  limit: number = QUESTION_HISTORY_LIMIT,
): QuestionHistory {
  const cap = resolveLimit(limit);
  const base: QuestionHistory = history ?? {};
  const existing = base[gameId] ?? [];
  const combined = [...existing, ...fingerprints];
  const next = normalizeFingerprintList(combined, cap);

  return {
    ...base,
    [gameId]: next,
  };
}

/* ------------------------------------------------------------------ */
/* Category rotation                                                   */
/* ------------------------------------------------------------------ */

/**
 * Deterministically select the next eligible category/sub-type.
 *
 * When at least two eligible values exist, the immediately previous category
 * (last entry in `recentCategories`) is excluded so the same category is
 * never selected back-to-back.
 */
export function selectNextCategory<T extends string>(
  eligibleCategories: readonly T[],
  recentCategories: readonly T[],
  seed: number | string,
): T | null {
  if (eligibleCategories.length === 0) return null;

  const previous = recentCategories[recentCategories.length - 1];
  const filtered =
    previous === undefined ? eligibleCategories : eligibleCategories.filter((id) => id !== previous);
  const pool = filtered.length > 0 ? filtered : eligibleCategories;
  if (pool.length === 0) return null;

  const hash = seedFromString(
    'next-category',
    String(seed),
    eligibleCategories.join('|'),
    previous ?? '',
  );
  return pool[hash % pool.length] ?? null;
}

/* ------------------------------------------------------------------ */
/* Unique question draw                                                */
/* ------------------------------------------------------------------ */

export type UniqueQuestionResult<T> =
  | {
      readonly status: 'ok';
      readonly item: T;
      readonly fingerprint: string;
      readonly attempts: number;
      readonly widened: boolean;
    }
  | {
      readonly status: 'exhausted';
      readonly code: 'QUESTION_POOL_EXHAUSTED';
      readonly attempts: number;
      readonly reason: string;
    };

export type QuestionAttemptGenerator<T> = (attemptSeed: number, attempt: number) => T;

export interface DrawUniqueQuestionOptions<T> {
  readonly gameId: GameId;
  readonly seed: number | string;
  readonly generator: QuestionAttemptGenerator<T>;
  /** Optional one-pass widened fallback generator (level/parameter widening). */
  readonly widenGenerator?: QuestionAttemptGenerator<T>;
  /** Extracts the stable fingerprint for a generated candidate. */
  readonly fingerprintOf?: (item: T) => string;
  readonly sessionSeenFingerprints?: FingerprintSource;
  readonly historyFingerprints?: FingerprintSource;
  /** Optional cap; always clamped to `MAX_GENERATION_ATTEMPTS`. */
  readonly maxAttempts?: number;
}

function collectFingerprints(source: FingerprintSource | undefined): Set<string> {
  const out = new Set<string>();
  if (!source) return out;
  for (const entry of source) {
    if (typeof entry === 'string' && entry.length > 0) out.add(entry);
  }
  return out;
}

function defaultFingerprintOf(item: unknown): string {
  if (typeof item === 'string') return item;
  if (typeof item === 'number' || typeof item === 'boolean' || typeof item === 'bigint') {
    return String(item);
  }
  if (isRecord(item)) {
    const fingerprint = item['fingerprint'];
    if (typeof fingerprint === 'string' && fingerprint.length > 0) return fingerprint;
  }
  return makeFingerprint(['question-candidate', canonicalizeValue(item)]);
}

function resolveMaxAttempts(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return MAX_GENERATION_ATTEMPTS;
  return Math.min(
    MAX_GENERATION_ATTEMPTS,
    Math.max(1, Math.floor(value)),
  );
}

function tryGenerate<T>(
  generator: QuestionAttemptGenerator<T>,
  seed: number,
  attempt: number,
): { readonly ok: true; readonly item: T } | { readonly ok: false } {
  try {
    return { ok: true, item: generator(seed, attempt) };
  } catch {
    return { ok: false };
  }
}

/**
 * Draw a non-repeating question with a finite attempt budget.
 *
 * Attempts are deterministic in `(gameId, seed, phase, attemptIndex)`. The
 * base band gets a bounded pass; when a `widenGenerator` is supplied, at most
 * one additional bounded widening pass runs. Total attempts never exceed
 * `MAX_GENERATION_ATTEMPTS`, and pool exhaustion is returned as a structured
 * result rather than throwing or looping forever.
 */
export function drawUniqueQuestion<T>(
  options: DrawUniqueQuestionOptions<T>,
): UniqueQuestionResult<T> {
  const maxAttempts = resolveMaxAttempts(options.maxAttempts);
  const hasWiden = typeof options.widenGenerator === 'function';
  const baseBudget =
    hasWiden && maxAttempts >= 2
      ? maxAttempts - Math.max(1, Math.ceil(maxAttempts / 3))
      : maxAttempts;
  const widenBudget = hasWiden ? maxAttempts - baseBudget : 0;

  const seen = new Set<string>([
    ...collectFingerprints(options.sessionSeenFingerprints),
    ...collectFingerprints(options.historyFingerprints),
  ]);

  const fingerprintOf = options.fingerprintOf ?? defaultFingerprintOf;
  let attempts = 0;

  for (let attempt = 0; attempt < baseBudget; attempt += 1) {
    attempts += 1;
    const attemptSeed = seedFromString(
      'unique-question',
      options.gameId,
      String(options.seed),
      'base',
      attempt,
    );
    const generated = tryGenerate(options.generator, attemptSeed, attempt);
    if (!generated.ok) continue;

    let fingerprint: string;
    try {
      fingerprint = fingerprintOf(generated.item);
    } catch {
      continue;
    }
    if (typeof fingerprint !== 'string' || fingerprint.length === 0) continue;
    if (seen.has(fingerprint)) continue;

    return {
      status: 'ok',
      item: generated.item,
      fingerprint,
      attempts,
      widened: false,
    };
  }

  if (options.widenGenerator && widenBudget > 0) {
    for (let attempt = 0; attempt < widenBudget; attempt += 1) {
      attempts += 1;
      const attemptSeed = seedFromString(
        'unique-question',
        options.gameId,
        String(options.seed),
        'widen',
        attempt,
      );
      const generated = tryGenerate(options.widenGenerator, attemptSeed, attempt);
      if (!generated.ok) continue;

      let fingerprint: string;
      try {
        fingerprint = fingerprintOf(generated.item);
      } catch {
        continue;
      }
      if (typeof fingerprint !== 'string' || fingerprint.length === 0) continue;
      if (seen.has(fingerprint)) continue;

      return {
        status: 'ok',
        item: generated.item,
        fingerprint,
        attempts,
        widened: true,
      };
    }
  }

  return {
    status: 'exhausted',
    code: 'QUESTION_POOL_EXHAUSTED',
    attempts,
    reason: `No unique question found after ${attempts} attempts for ${options.gameId}`,
  };
}
