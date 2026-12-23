import { describe, expect, it } from 'vitest';

import {
  createRng,
  deriveRng,
  hashSeedString,
  mulberry32Step,
  normalizeSeed,
  seedFromString,
} from '../prng';

describe('seed normalisation', () => {
  it('hashes string seeds deterministically', () => {
    expect(hashSeedString('2026-03-15')).toBe(hashSeedString('2026-03-15'));
    expect(hashSeedString('2026-03-15')).not.toBe(hashSeedString('2026-03-16'));
  });

  it('produces a 32-bit unsigned integer for any seed', () => {
    for (const seed of ['', 'a', 'matiks', 0, -1, 1.5, 1e20, Number.MAX_SAFE_INTEGER]) {
      const normalized = normalizeSeed(seed);
      expect(Number.isInteger(normalized)).toBe(true);
      expect(normalized).toBeGreaterThanOrEqual(0);
      expect(normalized).toBeLessThanOrEqual(0xffff_ffff);
    }
  });

  it('maps non-finite seeds to zero deterministically', () => {
    expect(normalizeSeed(Number.NaN)).toBe(0);
    expect(normalizeSeed(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('is stable across repeated calls', () => {
    expect(normalizeSeed('daily|2026-03-15')).toBe(normalizeSeed('daily|2026-03-15'));
  });
});

describe('mulberry32Step', () => {
  it('advances state and stays in [0, 1)', () => {
    let state = 12345;
    for (let i = 0; i < 1000; i += 1) {
      const step = mulberry32Step(state);
      state = step.state;
      expect(step.value).toBeGreaterThanOrEqual(0);
      expect(step.value).toBeLessThan(1);
    }
  });

  it('is a pure function of its state', () => {
    expect(mulberry32Step(999)).toEqual(mulberry32Step(999));
    expect(mulberry32Step(999)).not.toEqual(mulberry32Step(1000));
  });
});

describe('createRng determinism', () => {
  it('produces identical sequences for the same seed', () => {
    const a = createRng('duel-seed');
    const b = createRng('duel-seed');

    for (let i = 0; i < 200; i += 1) {
      expect(a.next()).toBe(b.next());
    }
  });

  it('diverges for different seeds', () => {
    const a = createRng('seed-a');
    const b = createRng('seed-b');

    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());

    expect(seqA).not.toEqual(seqB);
  });

  it('accepts numeric and string seeds', () => {
    expect(createRng(42).next()).toBe(createRng(42).next());
    expect(createRng('42').next()).toBe(createRng('42').next());
  });

  it('never returns exactly 1', () => {
    const rng = createRng('boundary');
    for (let i = 0; i < 5000; i += 1) {
      const value = rng.next();
      expect(value).toBeLessThan(1);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });

  it('exposes its state for snapshotting', () => {
    const rng = createRng('stateful');
    const first = rng.state;
    rng.next();
    expect(rng.state).not.toBe(first);
  });
});

describe('rng.int bounds', () => {
  it('stays inside an inclusive range', () => {
    const rng = createRng('int-bounds');
    for (let i = 0; i < 2000; i += 1) {
      const value = rng.int(3, 9);
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(3);
      expect(value).toBeLessThanOrEqual(9);
    }
  });

  it('can hit both endpoints', () => {
    const rng = createRng('endpoints');
    const seen = new Set<number>();
    for (let i = 0; i < 500; i += 1) seen.add(rng.int(1, 3));
    expect(seen.has(1)).toBe(true);
    expect(seen.has(3)).toBe(true);
  });

  it('handles a single-value range and reversed bounds', () => {
    const rng = createRng('degenerate');
    expect(rng.int(5, 5)).toBe(5);
    expect(rng.int(9, 2)).toBeGreaterThanOrEqual(2);
    expect(rng.int(9, 2)).toBeLessThanOrEqual(9);
  });

  it('rejects non-finite bounds', () => {
    const rng = createRng('bad-bounds');
    expect(() => rng.int(Number.NaN, 5)).toThrow(/non-finite/);
    expect(() => rng.int(1, Number.POSITIVE_INFINITY)).toThrow(/non-finite/);
  });

  it('covers the full 1..10 level range used by generators', () => {
    const rng = createRng('levels');
    const seen = new Set<number>();
    for (let i = 0; i < 500; i += 1) seen.add(rng.int(1, 10));
    expect(seen.size).toBe(10);
  });
});

describe('rng.float and rng.chance', () => {
  it('keeps float inside [min, max)', () => {
    const rng = createRng('float');
    for (let i = 0; i < 1000; i += 1) {
      const value = rng.float(-5, 5);
      expect(value).toBeGreaterThanOrEqual(-5);
      expect(value).toBeLessThan(5);
    }
  });

  it('clamps chance probabilities', () => {
    const rng = createRng('chance');
    for (let i = 0; i < 50; i += 1) expect(rng.chance(0)).toBe(false);
    for (let i = 0; i < 50; i += 1) expect(rng.chance(1)).toBe(true);
    expect(rng.chance(-1)).toBe(false);
    expect(rng.chance(99)).toBe(true);
  });

  it('approximates the requested probability', () => {
    const rng = createRng('probability');
    let hits = 0;
    const trials = 20_000;
    for (let i = 0; i < trials; i += 1) if (rng.chance(0.3)) hits += 1;

    const observed = hits / trials;
    expect(observed).toBeGreaterThan(0.28);
    expect(observed).toBeLessThan(0.32);
  });
});

describe('rng.pick / shuffle / sample', () => {
  const items = ['a', 'b', 'c', 'd', 'e'];

  it('picks only existing elements', () => {
    const rng = createRng('pick');
    for (let i = 0; i < 500; i += 1) {
      expect(items).toContain(rng.pick(items));
    }
  });

  it('throws on an empty array', () => {
    const rng = createRng('empty');
    expect(() => rng.pick([])).toThrow(/empty/);
  });

  it('shuffles without mutating the source', () => {
    const rng = createRng('shuffle');
    const source = [...items];
    const shuffled = rng.shuffle(source);

    expect(source).toEqual(items); // untouched
    expect(shuffled).toHaveLength(items.length);
    expect([...shuffled].sort()).toEqual([...items].sort()); // same members
  });

  it('produces different orderings across seeds', () => {
    expect(createRng('s1').shuffle(items)).not.toEqual(createRng('s2').shuffle(items));
  });

  it('samples at most count elements, without repeats', () => {
    const rng = createRng('sample');
    const sample = rng.sample(items, 3);
    expect(sample).toHaveLength(3);
    expect(new Set(sample).size).toBe(3);

    expect(rng.sample(items, 0)).toEqual([]);
    expect(rng.sample(items, 99)).toHaveLength(items.length);
  });
});

describe('rng.weighted', () => {
  it('respects relative weights', () => {
    const rng = createRng('weighted');
    const items = ['common', 'rare'];
    const weights = [9, 1];

    let rare = 0;
    const trials = 20_000;
    for (let i = 0; i < trials; i += 1) {
      if (rng.weighted(items, weights) === 'rare') rare += 1;
    }

    const observed = rare / trials;
    expect(observed).toBeGreaterThan(0.07);
    expect(observed).toBeLessThan(0.13);
  });

  it('falls back to uniform when all weights are zero', () => {
    const rng = createRng('zero-weights');
    expect(['a', 'b', 'c', 'd', 'e']).toContain(rng.weighted(['a', 'b', 'c', 'd', 'e'], [0, 0, 0, 0, 0]));
  });

  it('rejects mismatched lengths', () => {
    const rng = createRng('mismatch');
    expect(() => rng.weighted(['a', 'b', 'c'], [1, 2])).toThrow(/length/);
  });
});

describe('deriveRng and seedFromString', () => {
  it('derives an independent but reproducible child stream', () => {
    const childA = deriveRng(createRng('root'));
    const childB = deriveRng(createRng('root'));
    expect(childA.next()).toBe(childB.next());
  });

  it('builds a stable seed from parts', () => {
    expect(seedFromString('daily', '2026-03-15')).toBe(seedFromString('daily', '2026-03-15'));
    expect(seedFromString('daily', '2026-03-15')).not.toBe(seedFromString('daily', '2026-03-16'));
  });

  it('keeps part order significant', () => {
    expect(seedFromString('a', 'b')).not.toBe(seedFromString('b', 'a'));
  });
});

describe('purity', () => {
  it('never touches Math.random', () => {
    // Monkey-patching Math.random would prove independence, but the static
    // purity test already forbids the call. Here we assert the sequence is
    // reproducible even if the global were altered.
    const original = Math.random;
    try {
      Math.random = () => 0.999999;
      const a = createRng('isolated');
      const b = createRng('isolated');
      expect(a.next()).toBe(b.next());
      expect(a.next()).not.toBe(0.999999);
    } finally {
      Math.random = original;
    }
  });
});