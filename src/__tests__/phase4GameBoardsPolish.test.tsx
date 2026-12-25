/**
 * Phase 4 regression tests for gameplay shells, result cards, and all 10 boards:
 *   - Zero backdrop-blur, backdrop-filter, #121313, ✋, `as never`, or `as any`
 *     across src/components/duel/ and src/components/waveB/
 *   - Safe-area pt-safe / pb-safe classes on DuelScreen, ResultScreen,
 *     WaveBSession, and WaveBResultCard
 *   - G04 GridBoard bordered cell tiles & prominent ? target styling
 *   - G08 SpatialRotationBoard shared viewBox cell scale for Original & Compare
 *   - G10 AttentionSwitchBoard fixed-height rule-change slot & single-line buttons
 *   - G05, G06, G07 desktop keyboard hints gated behind fine-pointer media query
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { renderToString } from 'react-dom/server';

import { createEmptySaveData } from '../storage/schema';
import { buildDuelSession } from '../domain/sessionBuilder';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import { GridBoard } from '../components/duel/boards/GridBoard';
import { DuelScreen } from '../components/duel/DuelScreen';
import { ResultScreen } from '../components/duel/ResultScreen';
import {
  createDuelFlow,
  foundMatch,
  preload,
  projectDuel,
  readyRound,
} from '../components/duel/duelFlow';
import { WaveBSession } from '../components/waveB/WaveBSession';
import { WaveBResultCard } from '../components/waveB/WaveBResultCard';

const SRC = resolve(__dirname, '..');
const NOOP = (): void => undefined;

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

describe('Phase 4 hard locks across duel & waveB components', () => {
  const files = [
    ...collectTsxFiles(join(SRC, 'components', 'duel')),
    ...collectTsxFiles(join(SRC, 'components', 'waveB')),
  ];

  it('finds all duel and waveB TSX files to scan', () => {
    expect(files.length).toBeGreaterThanOrEqual(15);
  });

  it('contains zero backdrop-blur, backdrop-filter, #121313, ✋, as never, or as any', () => {
    for (const file of files) {
      const code = readFileSync(file, 'utf8');
      expect(code, `${file} contains backdrop-blur`).not.toContain('backdrop-blur');
      expect(code, `${file} contains backdrop-filter`).not.toContain('backdrop-filter');
      expect(code, `${file} contains hardcoded #121313`).not.toContain('#121313');
      expect(code, `${file} contains raw ✋ emoji`).not.toContain('✋');
      expect(code, `${file} contains unsafe as never`).not.toMatch(/\bas\s+never\b/);
      expect(code, `${file} contains unsafe as any`).not.toMatch(/\bas\s+any\b/);
    }
  });
});

describe('Phase 4 safe-area & gameplay shells', () => {
  it('renders pt-safe and pb-safe on DuelScreen and ResultScreen', () => {
    const items = buildDuelSession({
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
      roundCount: 1,
      seed: 12,
    }).items;
    let flow = createDuelFlow({
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items,
      ratings: createEmptySaveData().ratings,
      nowMs: 0,
      seed: 'p4',
    });
    flow = foundMatch(flow, 1);
    flow = preload(flow, 2);
    flow = readyRound(flow, 3);

    const duelHtml = renderToString(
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
    expect(duelHtml).toContain('pt-safe');
    expect(duelHtml).toContain('pb-safe');
    expect(duelHtml).toContain('min-h-[2.5rem]');

    const resultHtml = renderToString(
      <ResultScreen
        summary={{
          outcome: 'win',
          playerScore: 4,
          opponentScore: 1,
          expectedScore: 0.5,
          kFactor: 40,
          ratingDelta: 20,
          ratingBefore: 1200,
          ratingAfter: 1220,
          rated: true,
          xpGained: 38,
          xpBefore: 0,
          xpAfter: 38,
          levelBefore: 0,
          levelAfter: 0,
          leveledUp: false,
          streakResult: {
            outcome: 'started',
            current: 1,
            best: 1,
            piSpent: 0,
            shieldGranted: false,
          },
          durationMs: 30_000,
          roundsPlayed: 5,
          correctCount: 4,
          reviewRows: [],
        }}
        gameId="mental_math_arena"
        botName="Rival"
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );
    expect(resultHtml).toContain('pt-safe');
    expect(resultHtml).toContain('pb-safe');
    expect(resultHtml).not.toContain('🏆');
    expect(resultHtml).toContain('<svg');
  });

  it('renders pt-safe and pb-safe on WaveBSession and WaveBResultCard', () => {
    const sessionHtml = renderToString(
      <WaveBSession
        request={{
          gameId: 'reaction_master',
          subType: 'simple_reaction',
          level: 1,
          seed: 7,
          source: 'arena',
        }}
        soundEnabled={false}
        hapticsEnabled={false}
        reduceMotion
        commitWaveBSession={() => ({ ok: false, reason: 'not_ready' })}
        onExit={NOOP}
      />,
    );
    expect(sessionHtml).toContain('pt-safe');
    expect(sessionHtml).toContain('pb-safe');
    expect(sessionHtml).not.toContain('#121313');

    const resultHtml = renderToString(
      <WaveBResultCard
        gameId="reaction_master"
        subType="simple_reaction"
        completion={{
          records: [],
          score: 80,
          accuracy: 0.8,
          avgLatencyMs: 250,
          medianLatencyMs: 240,
        }}
        outcome={{ ok: false, reason: 'not_ready' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );
    expect(resultHtml).toContain('pt-safe');
    expect(resultHtml).toContain('pb-safe');
    expect(resultHtml).not.toContain('🎉');
  });
});

describe('Phase 4 individual board polish', () => {
  it('renders G04 GridBoard with bordered aspect-square cells and prominent ? target', () => {
    const item = buildDuelSession({
      gameId: 'grid_puzzle',
      mode: 'ranked_bot',
      storeState: { adaptive: createInitialAdaptiveProfile(), weakness: {} },
      roundCount: 1,
      seed: 42,
    }).items[0]!;
    if (item.prompt.kind !== 'sum_grid') throw new Error('expected sum_grid');

    const html = renderToString(<GridBoard item={item} prompt={item.prompt} />);
    expect(html).toContain('aspect-square');
    expect(html).toContain('rounded-lg');
    expect(html).toContain('border-dashed');
    expect(html).toContain('border-accent');
    expect(html).toContain('>?</span>');
  });

  it('uses shared square gridUnits in G08 SpatialRotationBoard for Original & Compare SVGs', () => {
    const code = readFileSync(
      join(SRC, 'components', 'waveB', 'SpatialRotationBoard.tsx'),
      'utf8',
    );
    expect(code).toContain('const sharedGridUnits');
    expect(code).toContain('gridUnits={sharedGridUnits}');
    expect(code).toContain('viewBox={`0 0 ${total} ${total}`}');
    expect(code).not.toContain('#1C1E1D');
    expect(code).not.toContain('#222424');
  });

  it('reserves fixed-height rule-change slot and single-line buttons in G10 AttentionSwitchBoard', () => {
    const code = readFileSync(
      join(SRC, 'components', 'waveB', 'AttentionSwitchBoard.tsx'),
      'utf8',
    );
    expect(code).toContain('data-testid="attention-rule-change-slot"');
    expect(code).toContain('min-h-[1.5rem]');
    expect(code).toContain('whitespace-nowrap');
    expect(code).not.toContain('#1C1E1D');
    expect(code).not.toContain('#222424');
  });

  it('gates desktop keyboard hints behind fine-pointer media query on G05, G06, and G07', () => {
    for (const file of [
      'DualNBackBoard.tsx',
      'StroopBoard.tsx',
      'ReactionMasterBoard.tsx',
    ]) {
      const code = readFileSync(join(SRC, 'components', 'waveB', file), 'utf8');
      expect(code, `${file} must gate keyboard hints`).toContain(
        '[@media(hover:hover)_and_(pointer:fine)]',
      );
    }
  });

  it('contains zero hardcoded slate/white classes in StroopBoard and ReactionMasterBoard', () => {
    const banned = ['bg-slate-900', 'border-white/20', 'text-slate-300', 'text-white'];
    for (const file of ['StroopBoard.tsx', 'ReactionMasterBoard.tsx']) {
      const code = readFileSync(join(SRC, 'components', 'waveB', file), 'utf8');
      for (const token of banned) {
        expect(code, `${file} must not contain ${token}`).not.toContain(token);
      }
    }
  });
});
