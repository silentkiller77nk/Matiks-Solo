/**
 * Accessibility & design-token guard tests.
 *
 * These assert the invariants that are easy to regress during a UI pass:
 *   - no focusable text input anywhere in the duel surface (the Android system
 *     keyboard must never open over a numeric round)
 *   - icon-only buttons carry an `aria-label`
 *   - colour is never the sole signal (✓/✗ always accompanies red/green)
 *   - lime CTAs carry the near-black ink token, never white text
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { renderToString } from 'react-dom/server';

import { createEmptySaveData } from '../storage/schema';

import { Button, LockedCard, Toggle } from '../components/ui';
import { NumericKeypad } from '../components/duel/NumericKeypad';
import { DuelScreen } from '../components/duel/DuelScreen';
import { createDuelFlow, foundMatch, preload, projectDuel, readyRound } from '../components/duel/duelFlow';
import { buildDuelSession } from '../domain/sessionBuilder';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import type { GameId } from '../domain/types';

const NOOP = (): void => undefined;
const SRC = resolve(__dirname, '..');
const ROOT = resolve(SRC, '..');

const WAVE_A: readonly GameId[] = [
  'mental_math_arena',
  'sequence_memory',
  'logic_challenge',
  'grid_puzzle',
];

/* ------------------------------------------------------------------ */
/* No system keyboard over a duel                                      */
/* ------------------------------------------------------------------ */

/** A flow sitting in its first live round, for the given game. */
function liveDuel(gameId: GameId) {
  const items = buildDuelSession({
    gameId,
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: 1,
    seed: 5,
  }).items;

  let flow = createDuelFlow({
    gameId,
    mode: 'ranked_bot',
    items,
    ratings: createEmptySaveData().ratings,
    nowMs: 0,
    seed: 'a11y',
  });

  flow = foundMatch(flow, 1);
  flow = preload(flow, 2);
  flow = readyRound(flow, 3);

  return flow;
}

describe('no focusable text input in the duel surface', () => {
  it.each(WAVE_A)('%s renders no <input> at all', (gameId) => {
    const flow = liveDuel(gameId);

    const html = renderToString(
      <DuelScreen
        controller={{
          flow,
          view: projectDuel(flow),
          pushKey: NOOP,
          submit: NOOP,
          choose: NOOP,
          clear: NOOP,
          cancel: NOOP,
          finishEndless: () => null,
        }}
        onCancel={NOOP}
        reduceMotion
      />,
    );

    // A text field would summon the OS keyboard mid-duel.
    expect(html).not.toContain('<input');
    expect(html).not.toContain('<textarea');
    expect(html).not.toContain('contentEditable');
  });
});

/* ------------------------------------------------------------------ */
/* Source-level token guards                                           */
/* ------------------------------------------------------------------ */

function readSource(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), 'utf8');
}

describe('design tokens', () => {
  it('never puts white text on the lime CTA', () => {
    // The lime variants must pair with `text-ink` (#0A0A0A), never text-white.
    const offenders: string[] = [];

    for (const file of ['components/ui.tsx', 'views/ArenaView.tsx', 'views/SettingsView.tsx']) {
      const code = readSource(file);
      for (const line of code.split('\n')) {
        if (line.includes('bg-brand-lime') && line.includes('text-white')) offenders.push(file);
      }
    }

    expect(offenders).toEqual([]);
  });

  it('defines the ink token as near-black in both token sources', () => {
    expect(readSource('index.css')).toMatch(/--on-lime:\s*#0a0a0a/i);

    const tailwind = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8');
    expect(tailwind).toMatch(/ink:\s*'#0A0A0A'/);
  });

  it('keeps every category accent in the Tailwind palette', () => {
    const tailwind = readFileSync(join(ROOT, 'tailwind.config.js'), 'utf8');

    for (const accent of ['mathematics', 'memory', 'puzzle', 'logic', 'attention', 'speed']) {
      expect(tailwind, `missing accent ${accent}`).toContain(`${accent}:`);
    }
  });

  it('renders every Wave B/C card as non-interactive and dimmed', () => {
    const html = renderToString(<LockedCard code="G05" title="Dual N-Back" wave="B" />);

    expect(html).toContain('opacity-40');
    expect(html).toContain('aria-disabled="true"');
    // No button element: it cannot be focused or clicked.
    expect(html).not.toContain('<button');
  });
});

describe('aria labelling', () => {
  it('labels icon-only buttons', () => {
    const html = renderToString(
      <Button ariaLabel="Close panel" onClick={NOOP}>
        ✕
      </Button>,
    );

    expect(html).toContain('aria-label="Close panel"');
  });

  it('exposes switch semantics on toggles', () => {
    const html = renderToString(<Toggle checked label="Sound" onChange={NOOP} />);

    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="true"');
  });

  it('labels every keypad key', () => {
    const html = renderToString(
      <NumericKeypad
        value=""
        onKey={NOOP}
        onSubmit={NOOP}
        onClear={NOOP}
        allowNegative
        disabled={false}
        canSubmit={false}
      />,
    );

    const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1]);
    expect(labels).toContain('Digit 0');
    expect(labels).toContain('Backspace');
    expect(labels).toContain('Minus sign');
    expect(labels).toContain('Submit answer');
  });
});

describe('colour-blind safety', () => {
  it('pairs round feedback with a glyph, not colour alone', () => {
    const duel = readSource('components/duel/DuelScreen.tsx');

    // The ✓/✗ glyphs must be present alongside the red/green classes.
    expect(duel).toContain('✓');
    expect(duel).toContain('✗');
    expect(duel).toMatch(/text-brand-lime/);
    expect(duel).toMatch(/text-status-error/);
  });

  it('pairs the review badge with a glyph too', () => {
    const review = readSource('components/duel/RoundReview.tsx');
    expect(review).toContain('✓');
    expect(review).toContain('✗');
  });
});