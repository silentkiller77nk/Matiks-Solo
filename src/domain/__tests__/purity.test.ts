/**
 * Enforces the CRITICAL RULE: every module in src/domain/ must be pure
 * TypeScript with zero React / DOM / localStorage imports.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const DOMAIN_DIR = resolve(__dirname, '..');

/**
 * Recursively collect every non-test domain source file.
 *
 * Recursion matters: `src/domain/generators/**` must be held to exactly the
 * same purity bar as `src/domain/*`, and a flat scan would silently skip it.
 */
function collectDomainFiles(dir: string): string[] {
  const files: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      // Test folders are excluded; nested source folders are not.
      if (entry.name === '__tests__') continue;
      files.push(...collectDomainFiles(full));
      continue;
    }

    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.ts')) continue;
    if (entry.name.endsWith('.d.ts')) continue;
    if (entry.name.includes('.test.')) continue;

    files.push(full);
  }

  return files;
}

const domainFiles: string[] = collectDomainFiles(DOMAIN_DIR).map((f) =>
  // Normalise to forward slashes so assertions are platform-independent.
  f.slice(DOMAIN_DIR.length + 1).replace(/\\/gu, '/'),
);

const FORBIDDEN: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'react import', pattern: /\bfrom\s+['"]react['"]/u },
  { label: 'react-dom import', pattern: /\bfrom\s+['"]react-dom[^'"]*['"]/u },
  { label: 'localStorage reference', pattern: /\blocalStorage\b/u },
  { label: 'global localStorage', pattern: /\bglobalThis\s*\.\s*localStorage\b/u },
  { label: 'document usage', pattern: /\bdocument\s*\./u },
  { label: 'window usage', pattern: /\bwindow\s*\./u },
  { label: 'fetch usage', pattern: /\bfetch\s*\(/u },
  { label: 'setTimeout usage', pattern: /\bsetTimeout\s*\(/u },
  { label: 'setInterval usage', pattern: /\bsetInterval\s*\(/u },
  { label: 'process usage', pattern: /\bprocess\s*\./u },
  // Phase 2: determinism. Time and randomness must be injected, never read
  // from a global, so every generator/reducer is reproducible from a seed.
  { label: 'Date.now usage', pattern: /\bDate\s*\.\s*now\s*\(/u },
  // Matches `Math.random` with OR without call parens, so a bare function
  // reference (`?? Math.random`) is caught too.
  { label: 'Math.random usage', pattern: /\bMath\s*\.\s*random\b/u },
  { label: 'crypto usage', pattern: /\bcrypto\s*\./u },
];

/**
 * `new Date(...)` with an explicit argument is pure and allowed; a bare
 * `new Date()` reads the current clock and is not.
 */
const IMPURE_CONSTRUCTORS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'clock-reading new Date()', pattern: /\bnew\s+Date\s*\(\s*\)/u },
];

/**
 * Remove comments so that prose like "Zero React / DOM / localStorage
 * imports" in a doc block is not mistaken for real code.
 */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

/** Extract genuine import/export specifiers from executable code only. */
function extractImportSpecifiers(code: string): string[] {
  const specifiers: string[] = [];

  const patterns = [
    /^\s*import\s+[^;'"]*?from\s*['"]([^'"]+)['"]/gm,
    /^\s*import\s*['"]([^'"]+)['"]/gm,
    /^\s*export\s+[^;'"]*?from\s*['"]([^'"]+)['"]/gm,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];

  for (const pattern of patterns) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier) specifiers.push(specifier);
    }
  }

  return specifiers;
}

describe('domain purity', () => {
  it('discovers every domain module', () => {
    // types, registry, elo, xp, streak, scoring, validator,
    // adaptive, weakness, schedule, metrics
    expect(domainFiles.length).toBeGreaterThanOrEqual(11);
    expect(domainFiles).toContain('types.ts');
    expect(domainFiles).toContain('registry.ts');
    expect(domainFiles).toContain('elo.ts');
    expect(domainFiles).toContain('metrics.ts');
  });

  it.each(domainFiles)('%s is free of React / DOM / localStorage', (file) => {
    const code = stripComments(readFileSync(join(DOMAIN_DIR, file), 'utf8'));

    for (const { label, pattern } of FORBIDDEN) {
      expect(code, `${file} contains a forbidden ${label}`).not.toMatch(pattern);
    }
  });

  it.each(domainFiles)('%s never reads the clock', (file) => {
    const code = stripComments(readFileSync(join(DOMAIN_DIR, file), 'utf8'));

    for (const { label, pattern } of IMPURE_CONSTRUCTORS) {
      expect(code, `${file} contains a forbidden ${label}`).not.toMatch(pattern);
    }
  });

  it('only imports from modules inside src/domain', () => {
    for (const file of domainFiles) {
      const code = stripComments(readFileSync(join(DOMAIN_DIR, file), 'utf8'));
      const specifiers = extractImportSpecifiers(code);

      for (const specifier of specifiers) {
        // Must be a relative path, never a package.
        expect(
          specifier.startsWith('.'),
          `${file} imports external package "${specifier}"`,
        ).toBe(true);

        // Must not climb above src/domain (i.e. no '../../').
        expect(
          specifier.startsWith('../..'),
          `${file} escapes the domain folder via "${specifier}"`,
        ).toBe(false);
      }
    }
  });

  it('scans nested generator modules too', () => {
    // Guards against the scan silently regressing to a flat listing.
    expect(domainFiles.some((f) => f.includes('generators'))).toBe(true);
    expect(domainFiles).toContain('generators/mentalMath.ts');
    expect(domainFiles).toContain('generators/gridPuzzle.ts');
  });

  it('scans nested Wave B modules recursively', () => {
    // Phase 4A added `src/domain/waveB/**`. The scan must hold those engines to
    // exactly the same purity bar as `src/domain/*` — a flat listing would
    // silently skip all eight of them.
    expect(domainFiles.some((f) => f.startsWith('waveB/'))).toBe(true);

    for (const file of [
      'waveB/index.ts',
      'waveB/types.ts',
      'waveB/common.ts',
      'waveB/dualNBack.ts',
      'waveB/stroopChallenge.ts',
      'waveB/reactionMaster.ts',
      'waveB/visualMemory.ts',
      'waveB/recordWaveB.ts',
    ]) {
      expect(domainFiles, `missing Wave B module ${file}`).toContain(file);
    }
  });

  it('actually parses imports (sanity check on the extractor)', () => {
    // registry.ts must be seen importing from ./types.
    const registryCode = stripComments(
      readFileSync(join(DOMAIN_DIR, 'registry.ts'), 'utf8'),
    );
    expect(extractImportSpecifiers(registryCode)).toContain('./types');

    // And a bare React import must be caught.
    const fake = stripComments(`import React from 'react';\nimport './types';\n`);
    expect(extractImportSpecifiers(fake)).toEqual(['react', './types']);
  });

  it('has no test files leaking into the domain source list', () => {
    expect(domainFiles.some((f) => f.includes('.test.'))).toBe(false);
  });

  it('covers every expected domain module', () => {
    const expected = [
      'types.ts',
      'registry.ts',
      'elo.ts',
      'xp.ts',
      'streak.ts',
      'scoring.ts',
      'validator.ts',
      'adaptive.ts',
      'weakness.ts',
      'schedule.ts',
      'metrics.ts',
    ];
    for (const file of expected) {
      expect(domainFiles, `missing domain module ${file}`).toContain(file);
    }
  });
});