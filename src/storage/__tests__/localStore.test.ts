import { describe, expect, it } from 'vitest';

import {
  BACKUP_KEY,
  STORAGE_KEY,
  VERSION_KEY,
  createLocalStore,
  createMemoryStorage,
} from '../localStore';
import {
  SCHEMA_VERSION,
  createEmptySaveData,
  isLegacyV1,
  migrateV1ToV2,
  normalizeSaveData,
  validateSaveData,
} from '../schema';
import type { MatiksSaveDataV1, ValidationError } from '../schema';
import { CATEGORY_IDS } from '../../domain/types';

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

describe('schema version', () => {
  it('is version 2', () => {
    expect(SCHEMA_VERSION).toBe(2);
  });

  it('creates a valid empty document', () => {
    const data = createEmptySaveData(NOW);
    expect(data.schemaVersion).toBe(2);
    expect(validateSaveData(data).ok).toBe(true);
  });

  it('seeds every category rating at the default', () => {
    const data = createEmptySaveData(NOW);
    for (const id of CATEGORY_IDS) {
      expect(data.ratings[id]?.rating).toBe(1200);
      expect(data.ratings[id]?.gamesPlayed).toBe(0);
    }
  });

  it('defaults the daily target to 20 minutes', () => {
    expect(createEmptySaveData(NOW).settings.dailyTargetMinutes).toBe(20);
  });
});

describe('validateSaveData', () => {
  it('rejects non-objects', () => {
    expect(validateSaveData(null).ok).toBe(false);
    expect(validateSaveData('nope').ok).toBe(false);
    expect(validateSaveData(42).ok).toBe(false);
  });

  it('rejects a wrong schema version', () => {
    const data = { ...createEmptySaveData(NOW), schemaVersion: 99 };
    const result = validateSaveData(data);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.code === 'BAD_VERSION')).toBe(true);
    }
  });

  it('reports a missing nested field', () => {
    const data = createEmptySaveData(NOW);
    const broken = { ...data, economy: { xp: 'lots' } };
    const result = validateSaveData(broken);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(hasPathError(result.errors, 'economy.xp')).toBe(true);
    }
  });

  it('rejects negative economy values', () => {
    const data = createEmptySaveData(NOW);
    const result = validateSaveData({ ...data, economy: { xp: -5, pi: 0 } });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(hasPathError(result.errors, 'economy.xp')).toBe(true);
    }
  });

  it('requires a rating entry per category', () => {
    const data = createEmptySaveData(NOW);
    const partial = { ...data, ratings: { ...data.ratings, logic: undefined } };
    const result = validateSaveData(partial);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(hasPathError(result.errors, 'ratings.logic')).toBe(true);
    }
  });
});

describe('v1 migration', () => {
  const legacy: MatiksSaveDataV1 = {
    version: 1,
    profile: { name: 'Ada', created: '2024-01-01T00:00:00.000Z' },
    xp: 4200,
    pi: 350,
    streak: { current: 12, best: 20, lastDate: '2026-03-14' },
    ratings: { mathematics: 1450, memory: 1300 },
    attempts: [],
    sessions: [],
    updatedAt: '2026-03-14T00:00:00.000Z',
  };

  it('recognises the legacy shape', () => {
    expect(isLegacyV1(legacy)).toBe(true);
    expect(isLegacyV1({ schemaVersion: 2 })).toBe(false);
    expect(isLegacyV1(null)).toBe(false);
  });

  it('upgrades to a valid v2 document', () => {
    const migrated = migrateV1ToV2(legacy, NOW);

    expect(migrated.schemaVersion).toBe(2);
    expect(validateSaveData(migrated).ok).toBe(true);
  });

  it('preserves profile, economy and streak', () => {
    const migrated = migrateV1ToV2(legacy, NOW);

    expect(migrated.profile.displayName).toBe('Ada');
    expect(migrated.economy.xp).toBe(4200);
    expect(migrated.economy.pi).toBe(350);
    expect(migrated.streak.current).toBe(12);
    expect(migrated.streak.best).toBe(20);
    expect(migrated.streak.lastActiveDate).toBe('2026-03-14');
  });

  it('converts flat ratings into rating entries', () => {
    const migrated = migrateV1ToV2(legacy, NOW);

    expect(migrated.ratings.mathematics).toEqual({ rating: 1450, gamesPlayed: 0 });
    expect(migrated.ratings.memory).toEqual({ rating: 1300, gamesPlayed: 0 });
    // Categories absent from v1 fall back to the default.
    expect(migrated.ratings.logic?.rating).toBe(1200);
  });

  it('seeds v2-only state with safe defaults', () => {
    const migrated = migrateV1ToV2(legacy, NOW);

    // v1 had no shields.
    expect(migrated.streak.shields).toBe(0);
    expect(migrated.streak.repairOffer).toBeNull();
    // v1 had no adaptive / weakness / schedule state.
    expect(migrated.weakness).toEqual({});
    expect(migrated.schedule).toEqual({});
    expect(migrated.adaptive.categories.mathematics?.level).toBe(1);
  });

  it('survives an empty legacy document', () => {
    const migrated = migrateV1ToV2({}, NOW);
    expect(validateSaveData(migrated).ok).toBe(true);
    expect(migrated.profile.displayName).toBe('Player');
  });
});

describe('normalizeSaveData', () => {
  it('passes a valid v2 document through', () => {
    const data = createEmptySaveData(NOW);
    expect(normalizeSaveData(data, NOW)).toEqual(data);
  });

  it('migrates a legacy document', () => {
    const normalized = normalizeSaveData({ version: 1, xp: 10 }, NOW);
    expect(normalized?.schemaVersion).toBe(2);
    expect(normalized?.economy.xp).toBe(10);
  });

  it('returns null for unrecognisable input', () => {
    expect(normalizeSaveData({ hello: 'world' }, NOW)).toBeNull();
    expect(normalizeSaveData(null, NOW)).toBeNull();
  });

  it('returns null for a corrupt v2 document', () => {
    expect(normalizeSaveData({ schemaVersion: 2, profile: 'broken' }, NOW)).toBeNull();
  });
});

describe('load', () => {
  it('reports a fresh install when nothing is stored', () => {
    const { store } = makeStore();
    const outcome = store.load();

    expect(outcome.status).toBe('fresh');
    expect(outcome.data.schemaVersion).toBe(2);
    expect(store.hasSave()).toBe(false);
  });

  it('loads a saved v2 document back', () => {
    const { store } = makeStore();
    const data = createEmptySaveData(NOW);
    expect(store.save({ ...data, economy: { xp: 500, pi: 10 } }).ok).toBe(true);

    const outcome = store.load();
    expect(outcome.status).toBe('loaded');
    expect(outcome.data.economy.xp).toBe(500);
  });

  it('migrates a stored v1 document', () => {
    const legacy: MatiksSaveDataV1 = {
      version: 1,
      xp: 777,
      ratings: { speed: 1500 },
      streak: { current: 3, best: 5, lastDate: '2026-03-14' },
    };
    const { store } = makeStore({ [STORAGE_KEY]: JSON.stringify(legacy) });

    const outcome = store.load();
    expect(outcome.status).toBe('migrated');
    if (outcome.status !== 'migrated') throw new Error('unreachable');
    expect(outcome.fromVersion).toBe(1);
    expect(outcome.data.schemaVersion).toBe(2);
    expect(outcome.data.economy.xp).toBe(777);
    expect(outcome.data.ratings.speed?.rating).toBe(1500);
  });

  it('recovers from malformed JSON without throwing', () => {
    const { store } = makeStore({ [STORAGE_KEY]: '{not json' });

    const outcome = store.load();
    expect(outcome.status).toBe('recovered');
    if (outcome.status !== 'recovered') throw new Error('unreachable');
    expect(outcome.data.schemaVersion).toBe(2);
    expect(outcome.reason).toBeTruthy();
  });

  it('recovers from a valid-JSON but unrecognisable document', () => {
    const { store } = makeStore({ [STORAGE_KEY]: JSON.stringify({ garbage: true }) });
    expect(store.load().status).toBe('recovered');
  });

  it('works with no storage backend at all', () => {
    const store = createLocalStore({ storage: null, now: clock });
    expect(store.load().status).toBe('fresh');
    expect(store.save(createEmptySaveData(NOW)).ok).toBe(true);
  });
});

describe('save (atomic)', () => {
  it('writes the document and stamps updatedAt', () => {
    const { storage, store } = makeStore();
    store.save(createEmptySaveData('2000-01-01T00:00:00.000Z'));

    const raw = storage.getItem(STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw ?? '{}') as { updatedAt: string };
    expect(parsed.updatedAt).toBe(NOW);
  });

  it('records the written schema version', () => {
    const { storage, store } = makeStore();
    store.save(createEmptySaveData(NOW));
    expect(storage.getItem(VERSION_KEY)).toBe('2');
  });

  it('keeps a backup of the previous document', () => {
    const { storage, store } = makeStore();

    store.save({ ...createEmptySaveData(NOW), economy: { xp: 1, pi: 0 } });
    store.save({ ...createEmptySaveData(NOW), economy: { xp: 2, pi: 0 } });

    const backup = storage.getItem(BACKUP_KEY);
    expect(backup).not.toBeNull();
    expect((JSON.parse(backup ?? '{}') as { economy: { xp: number } }).economy.xp).toBe(1);
  });

  it('refuses to save an invalid document', () => {
    const { store } = makeStore();
    const result = store.save({ ...createEmptySaveData(NOW), economy: { xp: -1, pi: 0 } });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/invalid document/);
    expect(store.hasSave()).toBe(false);
  });

  it('rolls back to the last good document when the write fails', () => {
    const inner = createMemoryStorage();
    createLocalStore({ storage: inner, now: clock }).save({
      ...createEmptySaveData(NOW),
      economy: { xp: 100, pi: 0 },
    });

    // Now make every subsequent write throw.
    const failing = {
      getItem: inner.getItem,
      removeItem: inner.removeItem,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    const broken = createLocalStore({ storage: failing, now: clock });

    const result = broken.save({ ...createEmptySaveData(NOW), economy: { xp: 999, pi: 0 } });
    expect(result.ok).toBe(false);

    const raw = inner.getItem(STORAGE_KEY);
    expect((JSON.parse(raw ?? '{}') as { economy: { xp: number } }).economy.xp).toBe(100);
  });

  it('round-trips a full document', () => {
    const { store } = makeStore();
    const data = createEmptySaveData(NOW);
    store.save(data);

    const outcome = store.load();
    expect(outcome.data.profile).toEqual(data.profile);
    expect(outcome.data.settings).toEqual(data.settings);
    expect(outcome.data.ratings).toEqual(data.ratings);
  });
});

describe('export / import', () => {
  it('exports a wrapped, versioned envelope', () => {
    const { store } = makeStore();
    store.save({ ...createEmptySaveData(NOW), economy: { xp: 42, pi: 7 } });

    const parsed = JSON.parse(store.exportJson()) as {
      app: string;
      schemaVersion: number;
      data: { economy: { xp: number } };
    };

    expect(parsed.app).toBe('matiks-solo');
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.data.economy.xp).toBe(42);
  });

  it('exports a fresh document when nothing is stored', () => {
    const { store } = makeStore();
    const parsed = JSON.parse(store.exportJson()) as { data: { schemaVersion: number } };
    expect(parsed.data.schemaVersion).toBe(2);
  });

  it('imports an exported document back', () => {
    const source = makeStore();
    source.store.save({ ...createEmptySaveData(NOW), economy: { xp: 1234, pi: 5 } });
    const json = source.store.exportJson();

    const target = makeStore();
    const result = target.store.importJson(json);

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    expect(result.data.economy.xp).toBe(1234);
    expect(target.store.load().data.economy.xp).toBe(1234);
  });

  it('accepts a bare (unwrapped) v2 document', () => {
    const { store } = makeStore();
    expect(store.importJson(JSON.stringify(createEmptySaveData(NOW))).ok).toBe(true);
  });

  it('rejects invalid JSON', () => {
    const { store } = makeStore();
    const result = store.importJson('{oops');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not valid JSON/);
  });

  it('rejects a non-object payload', () => {
    const { store } = makeStore();
    expect(store.importJson('"a string"').ok).toBe(false);
    expect(store.importJson('null').ok).toBe(false);
  });

  it('rejects an unrecognisable document', () => {
    const { store } = makeStore();
    const result = store.importJson(JSON.stringify({ hello: 'world' }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/Import failed/);
  });

  it('does not disturb existing state on a failed import', () => {
    const { store } = makeStore();
    store.save({ ...createEmptySaveData(NOW), economy: { xp: 55, pi: 0 } });

    expect(store.importJson('{bad').ok).toBe(false);
    expect(store.load().data.economy.xp).toBe(55);
  });

  it('survives an export/import round trip', () => {
    const a = makeStore();
    a.store.save({
      ...createEmptySaveData(NOW),
      economy: { xp: 900, pi: 3 },
      streak: { current: 4, best: 9, lastActiveDate: '2026-03-15', shields: 1, repairOffer: null },
    });

    const b = makeStore();
    b.store.importJson(a.store.exportJson());

    const loaded = b.store.load();
    expect(loaded.data.economy).toEqual({ xp: 900, pi: 3 });
    expect(loaded.data.streak.shields).toBe(1);
    expect(loaded.data.streak.current).toBe(4);
  });
});

describe('reset', () => {
  it('clears storage and returns a fresh document', () => {
    const { storage, store } = makeStore();
    store.save({ ...createEmptySaveData(NOW), economy: { xp: 10, pi: 0 } });

    const fresh = store.reset();
    expect(fresh.economy.xp).toBe(0);
    expect(storage.getItem(STORAGE_KEY)).toBeNull();
    expect(store.hasSave()).toBe(false);
  });

  it('does not throw when storage removal fails', () => {
    const store = createLocalStore({
      storage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => {
          throw new Error('blocked');
        },
      },
      now: clock,
    });

    expect(() => store.reset()).not.toThrow();
  });
});

describe('memory storage helper', () => {
  it('behaves like a Map', () => {
    const storage = createMemoryStorage({ a: '1' });
    expect(storage.getItem('a')).toBe('1');
    expect(storage.getItem('b')).toBeNull();

    storage.setItem('b', '2');
    expect(storage.dump()).toEqual({ a: '1', b: '2' });

    storage.removeItem('a');
    expect(storage.getItem('a')).toBeNull();
  });
});