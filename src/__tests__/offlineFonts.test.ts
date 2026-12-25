/**
 * Offline font integrity.
 *
 * Matiks Solo is offline-first: a remote font request would fail with no
 * network and stall first paint. These tests fail the build if a Google Fonts
 * (or any remote font) URL ever creeps back into the source or the stylesheet.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** `src/` — this file lives in `src/__tests__/`. */
const SRC_DIR = resolve(__dirname, '..');
/** Project root, one level above `src/`. */
const ROOT = resolve(SRC_DIR, '..');

const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.css', '.html'];

/** Patterns that would break offline operation. */
const REMOTE_FONT_PATTERNS: ReadonlyArray<{ readonly label: string; readonly pattern: RegExp }> = [
  { label: 'Google Fonts host', pattern: /fonts\.googleapis\.com/u },
  { label: 'Google Fonts static host', pattern: /fonts\.gstatic\.com/u },
  { label: 'remote @import url()', pattern: /@import\s+url\(\s*['"]?https?:/u },
  { label: 'remote <link> stylesheet', pattern: /<link[^>]+href=["']https?:/u },
];

function collectSources(dir: string): string[] {
  const out: string[] = [];

  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.git') continue;

    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectSources(full));
      continue;
    }

    if (!entry.isFile()) continue;
    if (!SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) continue;

    out.push(full);
  }

  return out;
}

const sourceFiles = collectSources(SRC_DIR);

describe('offline fonts', () => {
  it('finds source files to scan', () => {
    expect(sourceFiles.length).toBeGreaterThan(0);
    expect(sourceFiles.some((f) => f.endsWith('index.css'))).toBe(true);
  });

  it.each(REMOTE_FONT_PATTERNS)('no source file contains a $label', ({ pattern, label }) => {
    for (const file of sourceFiles) {
      const code = readFileSync(file, 'utf8');
      expect(code, `${file} contains a ${label}`).not.toMatch(pattern);
    }
  });

  it('imports Inter and JetBrains Mono Latin-only subsets from local @fontsource packages', () => {
    const css = readFileSync(join(SRC_DIR, 'index.css'), 'utf8');

    // Every weight the design system uses must be imported as Latin-only CSS.
    for (const weight of [400, 500, 600, 700]) {
      expect(css).toContain(`@import '@fontsource/inter/latin-${weight}.css';`);
      expect(css).toContain(`@import '@fontsource/jetbrains-mono/latin-${weight}.css';`);
      // Prevent accidental re-introduction of all-subset bundles.
      expect(css).not.toContain(`@import '@fontsource/inter/${weight}.css';`);
      expect(css).not.toContain(`@import '@fontsource/jetbrains-mono/${weight}.css';`);
    }
  });

  it('declares offline-safe font stacks with system fallbacks', () => {
    const css = readFileSync(join(SRC_DIR, 'index.css'), 'utf8');

    expect(css).toContain('--font-sans');
    expect(css).toContain('--font-mono');
    // Fallbacks must exist so a missing webfont degrades instead of blocking.
    expect(css).toMatch(/ui-sans-serif/);
    expect(css).toMatch(/ui-monospace/);
  });

  it('ships the @fontsource packages as real dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      readonly dependencies?: Record<string, string>;
    };

    expect(pkg.dependencies?.['@fontsource/inter']).toBeTruthy();
    expect(pkg.dependencies?.['@fontsource/jetbrains-mono']).toBeTruthy();
  });

  it('resolves the fontsource stylesheets from node_modules', () => {
    // Guards against a package that is declared but not actually installed.
    for (const weight of [400, 500, 600, 700]) {
      for (const file of [
        join(ROOT, `node_modules/@fontsource/inter/latin-${weight}.css`),
        join(ROOT, `node_modules/@fontsource/jetbrains-mono/latin-${weight}.css`),
      ]) {
        expect(statSync(file).isFile()).toBe(true);
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* Wave B chunk coverage                                               */
/*                                                                     */
/* The four Wave B boards ship as a lazy React chunk. Every new file   */
/* must pass the same remote-font scan as the rest of the app.         */
/* ------------------------------------------------------------------ */

describe('offline fonts — Wave B chunk sources', () => {
  it('finds the Wave B component sources to scan', () => {
    const waveBDir = join(SRC_DIR, 'components', 'waveB');
    const files = readdirSync(waveBDir).filter(
      (name) => name.endsWith('.tsx') || name.endsWith('.ts'),
    );

    // The four boards + shared result card + lazy session shell + contracts.
    expect(files.length).toBeGreaterThanOrEqual(7);
    expect(files).toContain('DualNBackBoard.tsx');
    expect(files).toContain('StroopBoard.tsx');
    expect(files).toContain('ReactionMasterBoard.tsx');
    expect(files).toContain('VisualMemoryBoard.tsx');
    expect(files).toContain('WaveBSession.tsx');
    expect(files).toContain('WaveBResultCard.tsx');
  });

  it('contains no remote font URL in any Wave B source file', () => {
    const waveBDir = join(SRC_DIR, 'components', 'waveB');
    const files = readdirSync(waveBDir).filter(
      (name) => name.endsWith('.tsx') || name.endsWith('.ts'),
    );

    for (const name of files) {
      const code = readFileSync(join(waveBDir, name), 'utf8');
      for (const { label, pattern } of REMOTE_FONT_PATTERNS) {
        expect(code, `components/waveB/${name} contains a ${label}`).not.toMatch(pattern);
      }
    }

    // The lazy shell + App wiring too (the Suspense boundary lives in App).
    for (const file of ['App.tsx', 'views/ArenaView.tsx', 'views/TrainView.tsx']) {
      const code = readFileSync(join(SRC_DIR, file), 'utf8');
      for (const { label, pattern } of REMOTE_FONT_PATTERNS) {
        expect(code, `${file} contains a ${label}`).not.toMatch(pattern);
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* Built output (runs only when a production build exists)             */
/*                                                                     */
/* `npm run build` emits hashed bundles into `dist/`. These tests      */
/* verify the *shipped* artefact: no remote font request can hide in   */
/* a chunk, every font binary must come from a self-hosted fontsource  */
/* package, and the Wave B boards must live in a lazy chunk separate   */
/* from the main entry.                                                */
/* ------------------------------------------------------------------ */

const DIST_DIR = join(ROOT, 'dist');
const DIST_ASSETS = join(DIST_DIR, 'assets');
const distExists = existsSync(DIST_ASSETS);

describe.skipIf(!distExists)('offline fonts — built output', () => {
  const builtAssets = readdirSync(DIST_ASSETS);
  const builtScripts = builtAssets.filter((name) => name.endsWith('.js'));
  const builtStyles = builtAssets.filter((name) => name.endsWith('.css'));
  const builtFonts = builtAssets.filter((name) => name.endsWith('.woff') || name.endsWith('.woff2'));

  /** The main entry chunk, as referenced by the emitted index.html. */
  function mainEntryName(): string {
    const html = readFileSync(join(DIST_DIR, 'index.html'), 'utf8');
    const match = html.match(/src="\.?\/?(assets\/[^"]+\.js)"/u);
    expect(match, 'dist/index.html references a main script').not.toBeNull();
    return (match as RegExpMatchArray)[1]!.replace(/^assets\//u, '');
  }

  it('emits scripts, styles and self-hosted font binaries', () => {
    expect(builtScripts.length).toBeGreaterThan(0);
    expect(builtStyles.length).toBeGreaterThan(0);
    expect(builtFonts.length).toBeGreaterThan(0);
  });

  it.each(REMOTE_FONT_PATTERNS)('no built asset contains a $label', ({ pattern, label }) => {
    for (const name of [...builtScripts, ...builtStyles, 'index.html']) {
      const code = readFileSync(join(name.endsWith('index.html') ? DIST_DIR : DIST_ASSETS, name), 'utf8');
      expect(code, `${name} contains a ${label}`).not.toMatch(pattern);
    }
  });

  it('ships only @fontsource font binaries (Inter / JetBrains Mono)', () => {
    for (const name of builtFonts) {
      expect(
        /inter|jetbrains-mono/u.test(name),
        `${name} is not a known self-hosted font binary`,
      ).toBe(true);
    }
  });

  it('keeps the Wave B boards in a lazy chunk outside the main entry', () => {
    const mainEntry = mainEntryName();

    // A string that only exists in the Wave B session chunk.
    const waveBMarker = 'reaction-zone';
    const chunksWithMarker = builtScripts.filter((name) =>
      readFileSync(join(DIST_ASSETS, name), 'utf8').includes(waveBMarker),
    );

    expect(chunksWithMarker.length).toBeGreaterThan(0);
    for (const name of chunksWithMarker) {
      expect(name, 'Wave B board code leaked into the main entry').not.toBe(mainEntry);
    }

    // And the main entry itself carries no Wave B board marker.
    const mainCode = readFileSync(join(DIST_ASSETS, mainEntry), 'utf8');
    expect(mainCode).not.toContain(waveBMarker);
  });
});