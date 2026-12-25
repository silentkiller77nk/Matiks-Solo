/**
 * Phase 2 verification tests:
 *   - Theme resolver & backward-compatible storage hydration
 *   - Exhaustive human-readable display labels (zero underscores)
 *   - Render & accessibility smoke tests for icons, mobile UI primitives,
 *     and SettingsView Appearance selector
 *   - 3 GB RAM CSS locks (zero backdrop-blur, safe-area utilities, dual tokens)
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToString } from 'react-dom/server';

import {
  THEME_PREFERENCES,
  createEmptySaveData,
  normalizeSaveData,
  resolveTheme,
  validateSaveData,
} from '../storage/schema';
import { createLocalStore, createMemoryStorage, STORAGE_KEY } from '../storage/localStore';
import { GAMES, SUB_TYPES } from '../domain/registry';
import {
  GAME_DISPLAY_META,
  SUBTYPE_DISPLAY_LABELS,
  formatSubTypeLabel,
} from '../domain/displayLabels';
import { BoltIcon, CheckIcon, GameIcon } from '../components/icons';
import { BottomSheet, HudCard, StatTile, StatusBadge, TopBar } from '../components/ui';
import { SettingsView } from '../views/SettingsView';

const SRC = resolve(__dirname, '..');
const NOOP = (): void => undefined;

describe('theme resolver & persistence', () => {
  it('resolves explicit dark and light preferences regardless of OS setting', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('dark', true)).toBe('dark');
    expect(resolveTheme('light', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
  });

  it('resolves system preference from prefersLight flag', () => {
    expect(resolveTheme('system', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('light');
  });

  it('hydrates legacy v2 saves missing settings.theme cleanly as dark', () => {
    const fresh = createEmptySaveData('2026-01-01T00:00:00.000Z');
    const legacySettings = {
      soundEnabled: fresh.settings.soundEnabled,
      hapticsEnabled: fresh.settings.hapticsEnabled,
      reduceMotion: fresh.settings.reduceMotion,
      dailyTargetMinutes: fresh.settings.dailyTargetMinutes,
    };
    const oldDoc = { ...fresh, settings: legacySettings };

    expect(validateSaveData(oldDoc).ok).toBe(true);
    const normalized = normalizeSaveData(oldDoc);
    expect(normalized).not.toBeNull();
    expect(normalized?.settings.theme).toBe('dark');

    const storage = createMemoryStorage({ [STORAGE_KEY]: JSON.stringify(oldDoc) });
    const store = createLocalStore({ storage });
    expect(store.readRaw().kind).toBe('parsed');
    const loaded = store.load();
    expect(loaded.status).toBe('loaded');
    expect(loaded.data.settings.theme).toBe('dark');
  });

  it('rejects invalid theme strings during validation', () => {
    const fresh = createEmptySaveData('2026-01-01T00:00:00.000Z');
    const badDoc = {
      ...fresh,
      settings: { ...fresh.settings, theme: 'sepia' },
    };
    expect(validateSaveData(badDoc).ok).toBe(false);
    expect(THEME_PREFERENCES).toEqual(['dark', 'light', 'system']);
  });
});

describe('displayLabels exhaustiveness', () => {
  it('covers every registered game with non-empty copy and zero underscores', () => {
    for (const game of GAMES) {
      const meta = GAME_DISPLAY_META[game.id];
      expect(meta, `missing display meta for ${game.id}`).toBeDefined();
      expect(meta.code).toBe(game.code);
      expect(meta.title.length).toBeGreaterThan(0);
      expect(meta.title).not.toContain('_');
      expect(meta.shortInstruction.length).toBeGreaterThan(0);
      expect(meta.shortInstruction).not.toContain('_');
      expect(meta.skillGroup.length).toBeGreaterThan(0);
    }
  });

  it('covers every registered sub-type with non-empty labels and zero underscores', () => {
    for (const sub of SUB_TYPES) {
      const label = SUBTYPE_DISPLAY_LABELS[sub.id];
      expect(label, `missing label for ${sub.id}`).toBeDefined();
      expect(label.length).toBeGreaterThan(0);
      expect(label).not.toContain('_');
      expect(formatSubTypeLabel(sub.id)).toBe(label);
    }
  });

  it('falls back to title-case without underscores for unknown sub-types', () => {
    expect(formatSubTypeLabel('future_speed_drill')).toBe('Future Speed Drill');
  });
});

describe('Phase 2 icons & mobile UI primitives', () => {
  it('renders a distinct inline SVG for all 10 games with aria-hidden', () => {
    const outputs = new Set<string>();
    for (const game of GAMES) {
      const html = renderToString(<GameIcon gameId={game.id} />);
      expect(html).toContain('<svg');
      expect(html).toContain('viewBox="0 0 24 24"');
      expect(html).toContain('aria-hidden="true"');
      outputs.add(html);
    }
    expect(outputs.size).toBe(10);
  });

  it('renders TopBar, HudCard, StatTile, and StatusBadge cleanly', () => {
    const html = renderToString(
      <>
        <TopBar left={<span>Back</span>} center={<span>Arena</span>} right={<span>12</span>} />
        <HudCard accent="primary">
          <StatTile icon={<BoltIcon />} value="1,240" label="Rating" />
          <StatusBadge icon={<CheckIcon />} label="Synced" tone="success" />
        </HudCard>
      </>,
    );

    expect(html).toContain('pt-safe');
    expect(html).toContain('px-safe');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('1,240');
    expect(html).toContain('Rating');
    expect(html).toContain('Synced');
  });

  it('renders BottomSheet with dialog semantics, pb-safe, and 48px close button', () => {
    const closed = renderToString(
      <BottomSheet open={false} onClose={NOOP} title="Filters">
        <p>Hidden</p>
      </BottomSheet>,
    );
    expect(closed).toBe('');

    const open = renderToString(
      <BottomSheet open onClose={NOOP} title="Filters">
        <p>Sheet content</p>
      </BottomSheet>,
    );
    expect(open).toContain('role="dialog"');
    expect(open).toContain('aria-modal="true"');
    expect(open).toContain('aria-label="Filters"');
    expect(open).toContain('aria-label="Close sheet"');
    expect(open).toContain('h-12 w-12');
    expect(open).toContain('pb-safe');
    expect(open).toContain('Sheet content');
  });

  it('renders SettingsView Appearance selector with Dark / Light / System and >=48px targets', () => {
    const html = renderToString(
      <SettingsView
        preferences={{
          soundEnabled: true,
          hapticsEnabled: true,
          reduceMotion: false,
          defaultMode: 'ranked_bot',
          includeWaveBInDaily: false,
          theme: 'light',
        }}
        onSetPreferences={NOOP}
        onSetDefaultMode={NOOP}
        onExport={() => '{}'}
        onImport={() => ({ ok: true })}
        onReset={NOOP}
      />,
    );

    expect(html).toContain('Appearance');
    expect(html).toContain('aria-label="Appearance theme"');
    expect(html).toContain('Dark');
    expect(html).toContain('Light');
    expect(html).toContain('System');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('min-h-12');
    expect(html).toContain('Precision Ice Slate');
  });
});

describe('3 GB RAM performance & dual-theme token locks', () => {
  it('uses zero backdrop-blur or backdrop-filter in Phase 2 stylesheets and primitives', () => {
    for (const rel of ['index.css', 'components/ui.tsx', 'components/Navigation.tsx']) {
      const code = readFileSync(join(SRC, rel), 'utf8');
      expect(code, `${rel} must not use backdrop-blur`).not.toContain('backdrop-blur');
      expect(code, `${rel} must not use backdrop-filter`).not.toContain('backdrop-filter');
    }
  });

  it('defines exact High-Tech Dark & Light tokens and safe-area utilities in index.css', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');
    expect(css).toContain('--bg-base: #070B0E');
    expect(css).toContain('--accent-primary: #10B981');
    expect(css).toContain('--text-muted: #7890A2');
    expect(css).toContain('--bg-base: #F4F7FB');
    expect(css).toContain('--accent-primary: #2563EB');
    expect(css).toContain('--text-muted: #52657F');
    expect(css).toContain('.pt-safe');
    expect(css).toContain('.pb-safe');
    expect(css).toContain('.px-safe');
    expect(css).toContain('touch-action: manipulation');
  });

  it('meets WCAG AA (>= 4.5:1) contrast for --text-muted in both Dark and Light themes', () => {
    const css = readFileSync(join(SRC, 'index.css'), 'utf8');

    const parseBlock = (marker: string): Record<string, string> => {
      const start = css.indexOf(marker);
      expect(start, `missing theme block ${marker}`).toBeGreaterThanOrEqual(0);
      const open = css.indexOf('{', start);
      const close = css.indexOf('}', open);
      const body = css.slice(open + 1, close);
      const tokens: Record<string, string> = {};
      for (const match of body.matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) {
        const [, key, value] = match;
        if (key && value) tokens[key] = value;
      }
      return tokens;
    };

    const relativeLuminance = (hex: string): number => {
      const clean = hex.slice(1);
      const channel = (offset: number): number => {
        const srgb = parseInt(clean.slice(offset, offset + 2), 16) / 255;
        return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
    };

    const contrastRatio = (fg: string, bg: string): number => {
      const l1 = relativeLuminance(fg);
      const l2 = relativeLuminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const dark = parseBlock("[data-theme='dark']");
    const light = parseBlock("[data-theme='light']");

    expect(dark['--text-muted']).toBe('#7890A2');
    expect(light['--text-muted']).toBe('#52657F');

    for (const [themeName, tokens] of [
      ['dark', dark],
      ['light', light],
    ] as const) {
      const muted = tokens['--text-muted']!;
      for (const surface of ['--bg-base', '--bg-surface', '--bg-surface-2'] as const) {
        const bg = tokens[surface]!;
        expect(
          contrastRatio(muted, bg),
          `${themeName} ${muted} on ${surface} (${bg}) must be >= 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
