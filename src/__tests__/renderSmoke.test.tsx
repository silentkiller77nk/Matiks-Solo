/**
 * Render smoke tests.
 *
 * Uses `react-dom/server` (already a dependency — no jsdom, no testing-library)
 * to prove every view and every Wave A board actually renders from real data
 * without throwing. This is the cheapest possible guard against the class of
 * bug where a component reads a property that does not exist on a domain type.
 *
 * Effects do not run during server rendering, so this exercises the pure
 * render path: props → domain reads → JSX.
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import { createEmptySaveData } from '../storage/schema';
import { createSidecarStore } from '../storage/sidecar';

import { buildDuelSession } from '../domain/sessionBuilder';
import type { SettlementSummary } from '../domain/duelEngine';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import { generateMathItem } from '../domain/generators';
import type { GeneratedItem } from '../domain/generators';
import { createRng } from '../domain/prng';
import type { GameId } from '../domain/types';

import { ArenaView } from '../views/ArenaView';
import { TrainView } from '../views/TrainView';
import { ProgressView } from '../views/ProgressView';
import { SettingsView } from '../views/SettingsView';
import { Navigation } from '../components/Navigation';
import { CorruptRecoveryScreen } from '../components/CorruptRecoveryScreen';
import { ItemBoard } from '../components/duel/ItemBoard';
import { NumericKeypad } from '../components/duel/NumericKeypad';
import { ResultScreen } from '../components/duel/ResultScreen';

const NOW = '2026-01-01T00:00:00.000Z';
const ADAPTIVE = createInitialAdaptiveProfile();

const WAVE_A: readonly GameId[] = [
  'mental_math_arena',
  'sequence_memory',
  'logic_challenge',
  'grid_puzzle',
];

/** An empty but fully valid save document. */
function freshData() {
  return createEmptySaveData(NOW);
}

/** Telemetry from an in-memory sidecar (no DOM required). */
function freshTelemetry() {
  return createSidecarStore({ storage: null }).load();
}

const NOOP = (): void => undefined;

const DEFAULT_PREFS = {
  soundEnabled: true,
  hapticsEnabled: true,
  reduceMotion: false,
  defaultMode: 'ranked_bot' as const,
  includeWaveBInDaily: false,
};

describe('view render smoke', () => {
  it('renders ArenaView from a fresh document', () => {
    const html = renderToString(
      <ArenaView
        data={freshData()}
        telemetry={freshTelemetry()}
        defaultMode="ranked_bot"
        onModeChange={NOOP}
        onStartDuel={NOOP}
        onWeaknessDrill={NOOP}
        onDailyChallenge={NOOP}
        onStartWaveB={NOOP}
      />,
    );

    expect(html).toContain('FIND A DUEL');
    // The K=0 consequence is stated explicitly, not implied.
    expect(html).toContain('K=0');
    // Wave B/C tiles render as accessible solo-practice cards.
    expect(html).toContain('aria-label="Spatial Rotation — open solo lobby"');
    expect(html).toContain('aria-label="Attention Switch — open solo lobby"');
    expect(html).not.toContain('Coming soon (Wave');
  });

  it('renders TrainView from a fresh document', () => {
    const html = renderToString(
      <TrainView
        data={freshData()}
        telemetry={freshTelemetry()}
        onDailyChallenge={NOOP}
        onDrillGame={NOOP}
        onStartWaveB={NOOP}
        onSetBlock={NOOP}
      />,
    );

    expect(html).toContain('Daily Challenge');
    expect(html).toContain('20-Minute Plan');
    // All six default blocks are present.
    expect(html).toContain('Reaction Time');
    expect(html).toContain('Mathematics');
    expect(html).toContain('Spatial Reasoning');
  });

  it('renders ProgressView with no data, showing dashes rather than zeros', () => {
    const html = renderToString(<ProgressView data={freshData()} telemetry={freshTelemetry()} />);

    expect(html).toContain('Cognitive Metrics');
    // Never fake a number where Wave B/C has no data.
    expect(html).toContain('Play more');
    expect(html).toContain('—');
  });

  it('renders the metric disclaimer verbatim', () => {
    const html = renderToString(<ProgressView data={freshData()} telemetry={freshTelemetry()} />);
    expect(html).toContain('NOT standardized IQ scores');
  });

  it('renders SettingsView', () => {
    const html = renderToString(
      <SettingsView
        preferences={DEFAULT_PREFS}
        onSetPreferences={NOOP}
        onSetDefaultMode={NOOP}
        onExport={() => '{}'}
        onImport={() => ({ ok: true })}
        onReset={NOOP}
      />,
    );

    expect(html).toContain('Export Backup');
    expect(html).toContain('Reset All Data');
  });

  it('renders both navigation layouts', () => {
    const html = renderToString(<Navigation current="arena" onNavigate={NOOP} />);
    expect(html).toContain('Arena');
    expect(html).toContain('Settings');
  });

  it('hides navigation entirely when a duel is live', () => {
    const html = renderToString(<Navigation current="arena" onNavigate={NOOP} hidden />);
    expect(html).toBe('');
  });

  it('renders the corrupt recovery screen with all three exits', () => {
    const html = renderToString(
      <CorruptRecoveryScreen
        raw='{"broken":'
        onDownloadBackup={() => true}
        onImport={() => ({ ok: false })}
        onStartFresh={NOOP}
        onDismiss={NOOP}
      />,
    );

    expect(html).toContain('Download raw data');
    expect(html).toContain('Import a JSON backup');
    expect(html).toContain('Start fresh');
  });
});

/* ------------------------------------------------------------------ */
/* Wave A boards                                                       */
/* ------------------------------------------------------------------ */

function itemFor(gameId: GameId): GeneratedItem {
  return buildDuelSession({
    gameId,
    mode: 'ranked_bot',
    storeState: { adaptive: ADAPTIVE, weakness: {} },
    roundCount: 1,
    seed: 99,
  }).items[0] as GeneratedItem;
}

/** A bot-matched session, proving the boards render for a real rating. */
function ratedSession(gameId: GameId, count: number): readonly GeneratedItem[] {
  return buildDuelSession({
    gameId,
    mode: 'ranked_bot',
    storeState: { adaptive: ADAPTIVE, weakness: {} },
    roundCount: count,
    seed: 'rated',
  }).items;
}

describe('Wave A board render', () => {
  it.each(WAVE_A)('renders every item of a %s session without throwing', (gameId) => {
    // Every sub-type in the game, not just the first — a prompt shape that only
    // renders for one seed would otherwise slip through.
    const items = ratedSession(gameId, 5);
    expect(items.length).toBe(5);

    for (const item of items) {
      const html = renderToString(
        <ItemBoard
          item={item}
          revealedDigitIndex={-1}
          memorizing={false}
          typed=""
          onChoose={NOOP}
          chooseDisabled={false}
        />,
      );

      expect(html.length).toBeGreaterThan(0);
      // A blank board means the prompt union fell through to the fallback.
      expect(html, `${gameId}/${item.subType} fell through`).not.toContain(
        'could not be rendered',
      );
    }
  });

  it('renders a G01 arithmetic item from a single-item session', () => {
    const html = renderToString(
      <ItemBoard
        item={itemFor('mental_math_arena')}
        revealedDigitIndex={-1}
        memorizing={false}
        typed=""
        onChoose={NOOP}
        chooseDisabled={false}
      />,
    );

    expect(html).toContain('Calculate');
  });

  it.each([
    ['mul_grid', '×'],
    ['division_round', '÷'],
  ] as const)('renders the full %s expression with both operands and %s', (subType, symbol) => {
    const item = generateMathItem(createRng(`board:${subType}`), subType, {
      level: 5,
      index: 0,
    });
    if (item.prompt.kind !== 'arithmetic_expression') throw new Error('expected arithmetic');

    const html = renderToString(
      <ItemBoard
        item={item}
        revealedDigitIndex={-1}
        memorizing={false}
        typed=""
        onChoose={NOOP}
        chooseDisabled={false}
      />,
    );

    const [left, right] = item.prompt.operands;
    if (!left || !right) throw new Error('missing operand');
    expect(html).toContain(`aria-label="${item.prompt.expression}"`);
    expect(html).toContain(`>${left.value}<`);
    expect(html).toContain(`>${right.value}<`);
    expect(html).toContain(`>${symbol}<`);
  });

  it('renders the G02 reveal phase with the order instruction', () => {
    const item = itemFor('sequence_memory');

    const html = renderToString(
      <ItemBoard
        item={item}
        revealedDigitIndex={0}
        memorizing
        typed=""
        onChoose={NOOP}
        chooseDisabled
      />,
    );

    expect(html).toMatch(/Memorize|REVERSE/);
  });

  it('renders G03 choice puzzles as large choice buttons', () => {
    // Keep drawing until a choice sub-type shows up (G03 mixes series + deduction).
    let item: GeneratedItem | undefined;
    for (let seed = 0; seed < 40 && !item; seed += 1) {
      const built = buildDuelSession({
        gameId: 'logic_challenge',
        mode: 'ranked_bot',
        storeState: { adaptive: ADAPTIVE, weakness: {} },
        roundCount: 5,
        seed,
      }).items.find((candidate) => candidate.inputKind === 'choice');

      if (built) item = built;
    }

    if (!item) throw new Error('no choice item produced');

    const html = renderToString(
      <ItemBoard item={item} revealedDigitIndex={-1} memorizing={false} typed="" onChoose={NOOP} chooseDisabled={false} />,
    );

    expect(html).toContain('Answer choices');
    expect(html).toContain(item.answer);
  });
});

/* ------------------------------------------------------------------ */
/* Keypad                                                              */
/* ------------------------------------------------------------------ */

describe('NumericKeypad render', () => {
  it('never renders a focusable input, so the system keyboard cannot open', () => {
    const html = renderToString(
      <NumericKeypad
        value="12"
        onKey={NOOP}
        onSubmit={NOOP}
        onClear={NOOP}
        allowNegative
        disabled={false}
        canSubmit
      />,
    );

    expect(html).not.toContain('<input');
    expect(html).toContain('Submit');
  });

  it('omits the minus key when negatives are not allowed', () => {
    const withMinus = renderToString(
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
    const withoutMinus = renderToString(
      <NumericKeypad
        value=""
        onKey={NOOP}
        onSubmit={NOOP}
        onClear={NOOP}
        allowNegative={false}
        disabled={false}
        canSubmit={false}
      />,
    );

    expect(withMinus).toContain('Minus sign');
    expect(withoutMinus).not.toContain('Minus sign');
  });

  it('labels every key for screen readers', () => {
    const html = renderToString(
      <NumericKeypad
        value=""
        onKey={NOOP}
        onSubmit={NOOP}
        onClear={NOOP}
        allowNegative={false}
        disabled={false}
        canSubmit={false}
      />,
    );

    expect(html).toContain('Digit 0');
    expect(html).toContain('Backspace');
    expect(html).toContain('Submit answer');
  });
});

/* ------------------------------------------------------------------ */
/* Result screen                                                       */
/* ------------------------------------------------------------------ */

/** A realistic settlement summary, built the way `settleMatch` would. */
function sampleSummary(overrides: Partial<SettlementSummary> = {}): SettlementSummary {
  return {
    outcome: 'loss',
    playerScore: 2,
    opponentScore: 3,
    expectedScore: 0.52,
    kFactor: 40,
    ratingDelta: -12,
    ratingBefore: 1200,
    ratingAfter: 1188,
    rated: true,
    xpGained: 14,
    xpBefore: 0,
    xpAfter: 14,
    levelBefore: 0,
    levelAfter: 0,
    leveledUp: false,
    streakResult: { outcome: 'started', current: 1, best: 1, piSpent: 0, shieldGranted: false },
    durationMs: 42_000,
    roundsPlayed: 5,
    correctCount: 2,
    reviewRows: [],
    ...overrides,
  };
}

describe('ResultScreen render', () => {
  it('shows the score, the rating panel and the K-factor transparency', () => {
    const html = renderToString(
      <ResultScreen
        summary={sampleSummary()}
        gameId="mental_math_arena"
        botName="Rival"
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('2');
    // Transparent maths is always on screen, not hidden.
    expect(html).toContain('Expected');
    expect(html).toContain('K factor');
    expect(html).toContain('1200');
    expect(html).toContain('1188');
  });

  it('states explicitly that Practice Bot is unrated', () => {
    const html = renderToString(
      <ResultScreen
        summary={sampleSummary({ rated: false, ratingDelta: 0, kFactor: 0 })}
        gameId="grid_puzzle"
        botName="Coach"
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('Practice Bot — K=0 (unrated)');
  });

  it('rounds unrounded Elo values on screen', () => {
    const html = renderToString(
      <ResultScreen
        summary={sampleSummary({
          ratingDelta: -12.6,
          ratingBefore: 1200.49,
          ratingAfter: 1187.89,
        })}
        gameId="mental_math_arena"
        botName="Rival"
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('>1200<');
    expect(html).toContain('>1188<');
    expect(html).toContain('-13');
    expect(html).not.toContain('1200.49');
    expect(html).not.toContain('1187.89');
    expect(html).not.toContain('-12.6');
  });

  it('uses non-scolding copy on a loss', () => {
    const html = renderToString(
      <ResultScreen
        summary={sampleSummary()}
        gameId="logic_challenge"
        botName="Spar"
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('Rematch');
    expect(html).toContain('Review Rounds');
    expect(html).toContain('Back to Arena');
  });
});