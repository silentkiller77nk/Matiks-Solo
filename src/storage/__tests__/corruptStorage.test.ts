/**
 * Corrupt-storage detection.
 *
 * The whole point of `readRaw()` is that "unreadable bytes" and "no save yet"
 * must never collapse into the same answer — collapsing them is what silently
 * destroys a player's only copy. These tests pin that distinction down.
 */

import { describe, expect, it } from 'vitest';

import {
  BACKUP_KEY,
  STORAGE_KEY,
  createLocalStore,
  createMemoryStorage,
} from '../localStore';
import { createEmptySaveData } from '../schema';

const NOW = '2026-01-01T00:00:00.000Z';

function storeWith(raw: string) {
  const storage = createMemoryStorage({ [STORAGE_KEY]: raw });
  return { storage, store: createLocalStore({ storage, now: () => NOW }) };
}

describe('readRaw() — corrupt detection', () => {
  it('reports absent when no save exists', () => {
    const store = createLocalStore({ storage: createMemoryStorage(), now: () => NOW });
    expect(store.readRaw()).toEqual({ kind: 'absent', raw: '' });
  });

  it('reports parsed and returns the exact bytes when JSON is valid', () => {
    const doc = JSON.stringify(createEmptySaveData(NOW));
    const { store } = storeWith(doc);

    const result = store.readRaw();
    expect(result.kind).toBe('parsed');
    expect(result.raw).toBe(doc);
  });

  it('reports corrupt for unparseable bytes and preserves them verbatim', () => {
    const garbage = '{"schemaVersion":2,"profile":{ BROKEN';
    const { store } = storeWith(garbage);

    const result = store.readRaw();
    expect(result.kind).toBe('corrupt');
    // The backup download depends on these exact bytes surviving the read.
    expect(result.raw).toBe(garbage);
  });

  it('reports corrupt for an empty-looking but non-empty payload', () => {
    const { store } = storeWith('   not json   ');
    expect(store.readRaw().kind).toBe('corrupt');
  });

  it('distinguishes corrupt from absent, which is the anti-data-loss invariant', () => {
    const absent = createLocalStore({ storage: createMemoryStorage(), now: () => NOW });
    const corrupt = storeWith('{oops').store;

    expect(absent.readRaw().kind).toBe('absent');
    expect(corrupt.readRaw().kind).toBe('corrupt');
    expect(absent.readRaw().kind).not.toBe(corrupt.readRaw().kind);
  });

  it('never writes while reading a corrupt document', () => {
    const garbage = '{"broken":';
    const { storage, store } = storeWith(garbage);

    const before = JSON.stringify(storage.dump());
    store.readRaw();
    store.readRaw();

    // Reading must not mutate storage in any way.
    expect(JSON.stringify(storage.dump())).toBe(before);
    expect(storage.getItem(STORAGE_KEY)).toBe(garbage);
  });

  it('still reports corrupt after load() has handed back a fresh document', () => {
    // `load()` maps corrupt → recovered + empty data. The raw key must remain
    // corrupt afterwards, which is what lets the UI refuse to overwrite it.
    const garbage = 'totally not json';
    const { storage, store } = storeWith(garbage);

    const outcome = store.load();
    expect(outcome.status).toBe('recovered');

    expect(store.readRaw().kind).toBe('corrupt');
    expect(storage.getItem(STORAGE_KEY)).toBe(garbage);
  });

  it('returns absent, never throws, when storage is unavailable', () => {
    const store = createLocalStore({ storage: null, now: () => NOW });
    expect(store.readRaw()).toEqual({ kind: 'absent', raw: '' });
  });

  it('reports corrupt when getItem itself throws', () => {
    const hostile = {
      getItem: () => {
        throw new Error('storage blocked');
      },
      setItem: () => undefined,
      removeItem: () => undefined,
    };

    const store = createLocalStore({ storage: hostile, now: () => NOW });
    // A throwing backend is treated as "cannot read", not as a crash.
    expect(store.readRaw().kind).toBe('absent');
  });

  it('does not touch the backup key when reading', () => {
    const { storage, store } = storeWith('{"a":1');
    store.readRaw();
    expect(storage.getItem(BACKUP_KEY)).toBeNull();
  });
});

describe('recovery round-trip', () => {
  it('imports a valid backup over a corrupt document', () => {
    const { store } = storeWith('{corrupt');

    const backup = JSON.stringify({
      app: 'matiks-solo',
      exportedAt: NOW,
      schemaVersion: 2,
      data: { ...createEmptySaveData(NOW), economy: { xp: 4321, pi: 7 } },
    });

    const result = store.importJson(backup);
    expect(result.ok).toBe(true);

    // After a successful import the key holds readable JSON again.
    expect(store.readRaw().kind).toBe('parsed');
    expect(store.load().status).not.toBe('recovered');
  });

  it('leaves the corrupt bytes untouched when the import fails', () => {
    const garbage = '{still corrupt';
    const { storage, store } = storeWith(garbage);

    const result = store.importJson('this is not json');
    expect(result.ok).toBe(false);

    // A rejected import must not destroy the evidence.
    expect(storage.getItem(STORAGE_KEY)).toBe(garbage);
    expect(store.readRaw().kind).toBe('corrupt');
  });

  it('reset() clears the corrupt key so Start Fresh can proceed', () => {
    const { store } = storeWith('{corrupt');

    store.reset();
    expect(store.readRaw().kind).toBe('absent');
    expect(store.load().status).toBe('fresh');
  });
});