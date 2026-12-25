/**
 * Phase 3 regression tests for the redesigned core views:
 *   - ArenaView: zero Wave A/B/C headers, zero 🔥 emoji, inline SVGs for all 10 games
 *   - TrainView: zero Wave A/B/C text, two-tier schedule cards (no single-row squeeze)
 *   - ProgressView: zero raw snake_case sub-types, horizontal category tabs, concise notice, integer Elo
 *   - SettingsView: zero Wave A/B/C text, preserves Appearance selector
 *   - 3 GB RAM CSS lock: zero backdrop-blur / backdrop-filter across all 4 views
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToString } from 'react-dom/server';

import { createEmptySaveData } from '../storage/schema';
import { createSidecarStore } from '../storage/sidecar';
import { ArenaView } from '../views/ArenaView';
import { TrainView } from '../views/TrainView';
import { ProgressView } from '../views/ProgressView';
import { SettingsView } from '../views/SettingsView';

const SRC = resolve(__dirname, '..');
const NOOP = (): void => undefined;
const NOW_ISO = '2026-01-01T00:00:00.000Z';

function freshTelemetry() {
  return createSidecarStore({ storage: null }).load();
}

describe('Phase 3 core views — zero dev labels & emojis', () => {
  it('renders ArenaView without Wave A/B/C headers, without 🔥 emoji, and with all 10 game codes', () => {
    const html = renderToString(
      <ArenaView
        data={createEmptySaveData(NOW_ISO)}
        telemetry={freshTelemetry()}
        defaultMode="ranked_bot"
        onModeChange={NOOP}
        onStartDuel={NOOP}
        onWeaknessDrill={NOOP}
        onDailyChallenge={NOOP}
        onStartWaveB={NOOP}
      />,
    );

    expect(html).not.toMatch(/Wave\s+[ABC]\b/);
    expect(html).not.toContain('🔥');
    expect(html).toContain('Bot Duel Arena');
    expect(html).toContain('Solo Cognitive Training');
    expect(html).toContain('100% Offline');

    for (let i = 1; i <= 10; i += 1) {
      const code = `G${String(i).padStart(2, '0')}`;
      expect(html, `missing game code ${code}`).toContain(`>${code}</span>`);
    }
    expect((html.match(/<svg/g) ?? []).length).toBeGreaterThanOrEqual(14);
  });

  it('renders TrainView without Wave A/B/C text and uses two-tier schedule cards', () => {
    const html = renderToString(
      <TrainView
        data={createEmptySaveData(NOW_ISO)}
        telemetry={freshTelemetry()}
        onDailyChallenge={NOOP}
        onDrillGame={NOOP}
        onStartWaveB={NOOP}
        onSetBlock={NOOP}
      />,
    );

    expect(html).not.toMatch(/Wave\s+[ABC]\b/);
    expect(html).toContain('20-Minute Plan');
    expect(html).toContain('grid-cols-3');
    expect(html).toContain('Daily Training');
  });

  it('renders SettingsView without Wave A/B/C text and keeps Appearance selector', () => {
    const html = renderToString(
      <SettingsView
        preferences={{
          soundEnabled: true,
          hapticsEnabled: true,
          reduceMotion: false,
          defaultMode: 'ranked_bot',
          includeWaveBInDaily: false,
          theme: 'dark',
        }}
        onSetPreferences={NOOP}
        onSetDefaultMode={NOOP}
        onExport={() => '{}'}
        onImport={() => ({ ok: true })}
        onReset={NOOP}
      />,
    );

    expect(html).not.toMatch(/Wave\s+[ABC]\b/);
    expect(html).toContain('Appearance');
    expect(html).toContain('Include Solo Practice games in Daily Challenge');
  });
});

describe('Phase 3 ProgressView — human labels, horizontal tabs & integer Elo', () => {
  it('replaces raw snake_case sub-types with formatted labels in weakness analysis', () => {
    const data = createEmptySaveData(NOW_ISO);
    const withWeakness = {
      ...data,
      weakness: {
        'reaction_master::simple_reaction::L1': {
          gameId: 'reaction_master' as const,
          subType: 'simple_reaction' as const,
          level: 1,
          attempts: 6,
          correct: 2,
          wrong: 4,
          totalLatencyMs: 6000,
          lastAttemptAt: NOW_ISO,
        },
        'spatial_rotation::mental_rotation::L1': {
          gameId: 'spatial_rotation' as const,
          subType: 'mental_rotation' as const,
          level: 1,
          attempts: 6,
          correct: 2,
          wrong: 4,
          totalLatencyMs: 42000,
          lastAttemptAt: NOW_ISO,
        },
        'attention_switch::even_prime_switch::L1': {
          gameId: 'attention_switch' as const,
          subType: 'even_prime_switch' as const,
          level: 1,
          attempts: 6,
          correct: 2,
          wrong: 4,
          totalLatencyMs: 24000,
          lastAttemptAt: NOW_ISO,
        },
        'dual_n_back::dual_n_back::L1': {
          gameId: 'dual_n_back' as const,
          subType: 'dual_n_back' as const,
          level: 1,
          attempts: 6,
          correct: 2,
          wrong: 4,
          totalLatencyMs: 36000,
          lastAttemptAt: NOW_ISO,
        },
      },
      ratings: {
        ...data.ratings,
        mathematics: { rating: 1203.49, gamesPlayed: 4 },
      },
    };

    const html = renderToString(
      <ProgressView data={withWeakness} telemetry={freshTelemetry()} />,
    );

    expect(html).not.toContain('simple_reaction');
    expect(html).not.toContain('mental_rotation');
    expect(html).not.toContain('even_prime_switch');
    expect(html).not.toContain('dual_n_back');
    expect(html).toContain('Simple Reaction');
    expect(html).toContain('Mental Rotation');
    expect(html).toContain('Even / Prime Switch');
    expect(html).toContain('Dual N-Back');
    expect(html).toContain('overflow-x-auto');
    expect(html).toContain('1203');
    expect(html).not.toContain('1203.49');
    expect(html).toContain('NOT standardized IQ scores');
  });
});

describe('Phase 3 3 GB RAM CSS lock', () => {
  it('uses zero backdrop-blur or backdrop-filter in all 4 view files', () => {
    for (const rel of [
      'views/ArenaView.tsx',
      'views/TrainView.tsx',
      'views/ProgressView.tsx',
      'views/SettingsView.tsx',
    ]) {
      const code = readFileSync(join(SRC, rel), 'utf8');
      expect(code, `${rel} must not use backdrop-blur`).not.toContain('backdrop-blur');
      expect(code, `${rel} must not use backdrop-filter`).not.toContain('backdrop-filter');
    }
  });
});
