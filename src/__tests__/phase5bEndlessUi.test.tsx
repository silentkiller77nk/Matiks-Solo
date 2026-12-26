/**
 * Phase 5B regression tests — Endless Duel & Continuous Solo UI wiring:
 *   - ArenaView renders Quick Duel (default) & Endless format options
 *   - DuelScreen Endless mode shows Endless + Round N (no / 5) + exhaustion notice
 *   - ResultScreen renders EndlessDuelSummary safely for 0 and >=1 rounds (no NaN)
 *   - WaveBSession continuous mode shows Continuous · Set 1; WaveBResultCard shows
 *     cumulative SoloRunSummary and Next Set CTA
 *   - Static guard: 0 banned colors/filters/casts in all 6 Phase 5B source files
 *     and 0 literal `document.` queries in src/App.tsx
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToString } from 'react-dom/server';

import { createEmptySaveData } from '../storage/schema';
import { createSidecarStore } from '../storage/sidecar';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import { buildDuelSession } from '../domain/sessionBuilder';
import type { EndlessDuelSummary } from '../components/duel/duelFlow';
import type { SoloRunSummary } from '../domain/soloContinuity';
import {
  createDuelFlow,
  foundMatch,
  preload,
  projectDuel,
  readyRound,
} from '../components/duel/duelFlow';
import { DuelScreen } from '../components/duel/DuelScreen';
import { ResultScreen } from '../components/duel/ResultScreen';
import { WaveBSession } from '../components/waveB/WaveBSession';
import { WaveBResultCard } from '../components/waveB/WaveBResultCard';
import { ArenaView } from '../views/ArenaView';

const SRC = resolve(__dirname, '..');
const NOOP = (): void => undefined;
const NOW_ISO = '2026-01-01T00:00:00.000Z';

const plain = (html: string): string => html.replace(/<!--\s*-->/g, '');

function freshTelemetry() {
  return createSidecarStore({ storage: null }).load();
}

function buildEndlessLiveFlow(exhausted = false) {
  const items = buildDuelSession({
    gameId: 'mental_math_arena',
    mode: 'ranked_bot',
    storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
    roundCount: 1,
    seed: 17,
  }).items;

  let flow = createDuelFlow({
    gameId: 'mental_math_arena',
    mode: 'ranked_bot',
    items,
    ratings: createEmptySaveData(NOW_ISO).ratings,
    nowMs: 0,
    seed: 'p5b-endless',
    sessionMode: 'endless',
  });
  flow = foundMatch(flow, 1);
  flow = preload(flow, 2);
  flow = readyRound(flow, 3);
  if (exhausted) {
    flow = { ...flow, exhaustionCode: 'QUESTION_POOL_EXHAUSTED' };
  }
  return flow;
}

describe('Phase 5B ArenaView mode selectors', () => {
  it('renders Quick Duel and Endless format options with Quick Duel active by default', () => {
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

    expect(html).toContain('aria-label="Duel format"');
    expect(html).toContain('Quick Duel');
    expect(html).toContain('Endless');
    expect(html).toContain('min-h-12');
    expect(html).toMatch(/aria-pressed="true"[^>]*>Quick Duel<\/button>/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Endless<\/button>/);
    expect(html).toContain('FIND A DUEL');
  });
});

describe('Phase 5B DuelScreen Endless mode', () => {
  it('renders Endless badge and Round N with no fixed / 5 denominator', () => {
    const flow = buildEndlessLiveFlow(false);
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

    const text = plain(html);
    expect(text).toContain('Endless');
    expect(text).toContain('Round 1');
    expect(text).not.toContain('Round 1 / 5');
    expect(text).not.toContain('Round 1 / 1');
    expect(html).toContain('pt-safe');
    expect(html).toContain('pb-safe');
  });

  it('renders a calm exhaustion notice when QUESTION_POOL_EXHAUSTED is set', () => {
    const flow = buildEndlessLiveFlow(true);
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

    expect(html).toContain('All fresh questions in this pool have been completed.');
  });
});

describe('Phase 5B ResultScreen Endless summary', () => {
  it('renders 0-round Endless summary safely with em dashes and zero NaN', () => {
    const zeroSummary: EndlessDuelSummary = {
      sessionMode: 'endless',
      outcome: 'draw',
      playerScore: 0,
      opponentScore: 0,
      roundsPlayed: 0,
      correctCount: 0,
      accuracy: 0,
      meanLatencyMs: 0,
      durationMs: 0,
      xpGained: 0,
      rated: false,
      kFactor: 0,
      ratingDelta: 0,
      exhaustionCode: null,
      sessionFingerprints: [],
    };

    const html = renderToString(
      <ResultScreen
        endlessSummary={zeroSummary}
        gameId="mental_math_arena"
        botName="Rival"
        reduceMotion
        onRematch={NOOP}
        onPlayAgainEndless={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('Endless Duel · Elo unchanged');
    expect(html).toContain('Rounds completed');
    expect(html).toContain('—');
    expect(html).not.toContain('NaN');
    expect(html).toContain('Play Again');
    expect(html).toContain('Return to Arena');
    expect(html).toContain('pt-safe');
    expect(html).toContain('pb-safe');
  });

  it('renders multi-round Endless summary with exhaustion notice and K=0', () => {
    const summary: EndlessDuelSummary = {
      sessionMode: 'endless',
      outcome: 'win',
      playerScore: 6,
      opponentScore: 2,
      roundsPlayed: 8,
      correctCount: 6,
      accuracy: 0.75,
      meanLatencyMs: 1420,
      durationMs: 25_000,
      xpGained: 12,
      rated: false,
      kFactor: 0,
      ratingDelta: 0,
      exhaustionCode: 'QUESTION_POOL_EXHAUSTED',
      sessionFingerprints: ['fp1', 'fp2'],
    };

    const html = renderToString(
      <ResultScreen
        endlessSummary={summary}
        gameId="mental_math_arena"
        botName="Rival"
        reduceMotion
        onRematch={NOOP}
        onPlayAgainEndless={NOOP}
        onBackToArena={NOOP}
      />,
    );

    const text = plain(html);
    expect(text).toContain('75%');
    expect(text).toContain('1420 ms');
    expect(text).toContain('+12');
    expect(text).toContain('Elo unchanged');
    expect(text).toContain('All fresh questions in this pool have been completed.');
  });
});

describe('Phase 5B Continuous Solo UI', () => {
  it('renders Continuous · Set 1 badge in WaveBSession when runMode is continuous', () => {
    const html = renderToString(
      <WaveBSession
        request={{
          gameId: 'reaction_master',
          subType: 'simple_reaction',
          level: 1,
          seed: 9,
          source: 'arena',
        }}
        runMode="continuous"
        soundEnabled={false}
        hapticsEnabled={false}
        reduceMotion
        commitWaveBSession={() => ({ ok: false, reason: 'not_ready' })}
        onExit={NOOP}
      />,
    );

    const text = plain(html);
    expect(text).toContain('Continuous');
    expect(text).toContain('Set 1');
    expect(html).toContain('pt-safe');
    expect(html).toContain('pb-safe');
  });

  it('renders cumulative SoloRunSummary and Next Set CTA in WaveBResultCard', () => {
    const continuousSummary: SoloRunSummary = {
      mode: 'continuous',
      gameId: 'reaction_master',
      subType: 'simple_reaction',
      level: 1,
      setsCompleted: 2,
      totalTrialsCompleted: 20,
      totalCorrect: 16,
      accuracy: 0.8,
      exhausted: false,
      uniqueQuestionsSeen: 2,
    };

    const html = renderToString(
      <WaveBResultCard
        gameId="reaction_master"
        subType="simple_reaction"
        completion={{
          records: [],
          score: 80,
          accuracy: 0.8,
          avgLatencyMs: 260,
          medianLatencyMs: 250,
        }}
        outcome={{ ok: false, reason: 'not_ready' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
        continuousSummary={continuousSummary}
        onContinueNextSet={NOOP}
      />,
    );

    expect(html).toContain('Continuous Run');
    expect(html).toContain('Sets completed');
    expect(html).toContain('Total trials');
    expect(html).toContain('Cumulative accuracy');
    expect(html).toContain('80%');
    expect(html).toContain('Next Set');
  });
});

describe('Phase 5B static security, theme & cast guards', () => {
  const editedFiles = [
    'App.tsx',
    'views/ArenaView.tsx',
    'components/duel/DuelScreen.tsx',
    'components/duel/ResultScreen.tsx',
    'components/waveB/WaveBSession.tsx',
    'components/waveB/WaveBResultCard.tsx',
  ];

  const bannedPattern =
    /backdrop-blur|backdrop-filter|#121313|bg-slate-900|text-slate-300|border-white\/20|text-white|\bas any\b|\bas never\b|\bas unknown as\b/;

  it('has zero banned color, filter, or cast patterns across all 6 edited source files', () => {
    for (const rel of editedFiles) {
      const code = readFileSync(join(SRC, rel), 'utf8');
      expect(code, `${rel} matched banned pattern`).not.toMatch(bannedPattern);
    }
  });

  it('keeps zero literal document. queries inside src/App.tsx', () => {
    const appCode = readFileSync(join(SRC, 'App.tsx'), 'utf8');
    expect(appCode).not.toContain('document.');
  });
});
