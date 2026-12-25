/**
 * Phase 5A — `questionHistory` persistence contract.
 *
 * The hard rules under test:
 *   - 100% backward compatibility: an old v2 document WITHOUT `questionHistory`
 *     loads cleanly (status `loaded`, never corrupt recovery) with `{}`.
 *   - Invalid histories are SANITIZED on the load path (never corrupt recovery)
 *     but REJECTED by strict validation on the write path.
 *   - Persisted histories stay bounded per game on a 3 GB RAM phone.
 */

import { describe, expect, it } from 'vitest';

import { STORAGE_KEY, createLocalStore, createMemoryStorage } from '../localStore';
import {
  createEmptySaveData,
  normalizeSaveData,
  sanitizeQuestionHistory,
  validateSaveData,
} from '../schema';
import type { ValidationError } from '../schema';
import { QUESTION_HISTORY_LIMIT, appendFingerprints } from '../../domain/questionUniqueness';

const NOW = '2026-03-15T09:00:00.000Z';
const clock = () => NOW;

function makeStore(initial?: Record<string, string>) {
  const storage = createMemoryStorage(initial);
  const store = createLocalStore({ storage, now: clock });
  return { storage, store };
}

/** True when any validation error points at `path`. */
function hasPathError(errors: readonly ValidationError[], path: string): boolean {
  return errors.some((e) => 'path' in e && e.path === path);
}

/** An old-generation v2 document: identical to what earlier builds wrote. */
function legacyV2Doc(): Record<string, unknown> {
  const { questionHistory: _absent, ...legacy } = createEmptySaveData(NOW);
  return JSON.parse(JSON.stringify(legacy)) as Record<string, unknown>;
}

describe('questionHistory — backward-compatible hydration', () => {
  it('loads an old v2 save without questionHistory as {} (never corrupt recovery)', () => {
    const { store } = makeStore({ [STORAGE_KEY]: JSON.stringify(legacyV2Doc()) });

    const outcome = store.load();
    expect(outcome.status).toBe('loaded');
    expect(outcome.data.questionHistory).toEqual({});
  });

  it('normalizes a fresh document with an explicit empty history unchanged', () => {
    const data = createEmptySaveData(NOW);
    expect(normalizeSaveData(data, NOW)).toEqual(data);
    expect(data.questionHistory).toEqual({});
  });

  it('round-trips a document that already carries a bounded history', () => {
    const data = createEmptySaveData(NOW);
    const withHistory = {
      ...data,
      questionHistory: appendFingerprints(data.questionHistory, 'mental_math_arena', [
        'fp-1',
        'fp-2',
      ]),
    };

    expect(normalizeSaveData(withHistory, NOW)).toEqual(withHistory);

    const { store } = makeStore();
    expect(store.save(withHistory).ok).toBe(true);
    const loaded = store.load();
    expect(loaded.status).toBe('loaded');
    expect(loaded.data.questionHistory).toEqual(withHistory.questionHistory);
  });
});

describe('questionHistory — sanitization on the load path', () => {
  it('hydrates a non-object history to {} instead of failing', () => {
    const doc = { ...legacyV2Doc(), questionHistory: 42 };
    const normalized = normalizeSaveData(doc, NOW);

    expect(normalized).not.toBeNull();
    expect(normalized?.questionHistory).toEqual({});
  });

  it('drops unknown game keys and non-string entries', () => {
    const doc = {
      ...legacyV2Doc(),
      questionHistory: {
        not_a_game: ['x'],
        mental_math_arena: ['ok-1', 42, '', 'ok-2'],
        grid_puzzle: 'not-an-array',
      },
    };

    const normalized = normalizeSaveData(doc, NOW);
    expect(normalized).not.toBeNull();
    expect(normalized?.questionHistory).toEqual({ mental_math_arena: ['ok-1', 'ok-2'] });
  });

  it('clamps an oversized persisted history to the newest QUESTION_HISTORY_LIMIT entries', () => {
    const oversized = Array.from({ length: QUESTION_HISTORY_LIMIT + 100 }, (_, i) => `fp-${i}`);
    const doc = { ...legacyV2Doc(), questionHistory: { mental_math_arena: oversized } };

    const normalized = normalizeSaveData(doc, NOW);
    expect(normalized).not.toBeNull();

    const list = normalized?.questionHistory?.mental_math_arena ?? [];
    expect(list.length).toBe(QUESTION_HISTORY_LIMIT);
    expect(list[0]).toBe(`fp-100`);
    expect(list[list.length - 1]).toBe(`fp-${QUESTION_HISTORY_LIMIT + 99}`);
  });

  it('exposes sanitizeQuestionHistory directly for non-object and clean inputs', () => {
    expect(sanitizeQuestionHistory(undefined)).toEqual({});
    expect(sanitizeQuestionHistory(null)).toEqual({});
    expect(sanitizeQuestionHistory('nope')).toEqual({});
    expect(sanitizeQuestionHistory({ sequence_memory: ['a', 'a', 'b'] })).toEqual({
      sequence_memory: ['a', 'b'],
    });
  });
});

describe('questionHistory — strict validation on the write path', () => {
  it('accepts a present, well-formed history', () => {
    const data = createEmptySaveData(NOW);
    const withHistory = {
      ...data,
      questionHistory: { logic_challenge: ['fp-1'] },
    };
    expect(validateSaveData(withHistory).ok).toBe(true);
  });

  it('rejects a non-object history', () => {
    const result = validateSaveData({ ...createEmptySaveData(NOW), questionHistory: 'nope' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(hasPathError(result.errors, 'questionHistory')).toBe(true);
  });

  it('rejects an unknown game key', () => {
    const result = validateSaveData({
      ...createEmptySaveData(NOW),
      questionHistory: { chess_battle: ['fp-1'] },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(hasPathError(result.errors, 'questionHistory.chess_battle')).toBe(true);
  });

  it('rejects non-array and non-string-entry lists', () => {
    const nonArray = validateSaveData({
      ...createEmptySaveData(NOW),
      questionHistory: { mental_math_arena: 'not-an-array' },
    });
    expect(nonArray.ok).toBe(false);
    if (!nonArray.ok) {
      expect(hasPathError(nonArray.errors, 'questionHistory.mental_math_arena')).toBe(true);
    }

    const badEntry = validateSaveData({
      ...createEmptySaveData(NOW),
      questionHistory: { mental_math_arena: ['ok', 42] },
    });
    expect(badEntry.ok).toBe(false);
    if (!badEntry.ok) {
      expect(hasPathError(badEntry.errors, 'questionHistory.mental_math_arena')).toBe(true);
    }
  });

  it('rejects a list longer than the ring-buffer limit', () => {
    const oversized = Array.from({ length: QUESTION_HISTORY_LIMIT + 1 }, (_, i) => `fp-${i}`);
    const result = validateSaveData({
      ...createEmptySaveData(NOW),
      questionHistory: { mental_math_arena: oversized },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      const error = result.errors.find((e) => 'path' in e && e.code === 'OUT_OF_RANGE');
      expect(error).toBeDefined();
    }
  });
});

describe('questionHistory — bounded persistence through the store', () => {
  it('persists 550 appended fingerprints as exactly the newest 500', () => {
    const { store } = makeStore();
    const fresh = store.load();
    expect(fresh.status).toBe('fresh');

    // The exact fold `useAppStore.recordQuestionFingerprints` applies before
    // committing through `store.save`.
    let document = fresh.data;
    for (let i = 0; i < 550; i += 1) {
      document = {
        ...document,
        questionHistory: appendFingerprints(
          document.questionHistory,
          'mental_math_arena',
          [`fp-${i}`],
        ),
      };
    }

    expect(store.save(document).ok).toBe(true);

    const loaded = store.load();
    expect(loaded.status).toBe('loaded');
    const list = loaded.data.questionHistory?.mental_math_arena ?? [];
    expect(list.length).toBe(QUESTION_HISTORY_LIMIT);
    expect(list[0]).toBe('fp-50');
    expect(list[list.length - 1]).toBe('fp-549');
  });
});
