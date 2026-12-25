/**
 * Wave B accessibility & design-token guards.
 *
 * Asserts the invariants that keep the four boards usable one-handed, in
 * bright sunlight, with colour-vision deficiency, and during SSR:
 *   - every interactive control clears the 48×48px touch floor
 *   - colour is never the only signal (shape glyphs + text labels everywhere)
 *   - lime CTAs carry the near-black ink token, never white text
 *   - G07 measures reactions from `pointerdown`, never `click`
 *   - rendering never touches `window` (server-side proof + source scan)
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ReactElement } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  DualNBackStage,
  ReactionMasterStage,
  StroopStage,
  VisualMemoryReview,
  VisualMemoryStage,
  WaveBResultCard,
  WaveBSession,
} from '../components/waveB';
import type { WaveBBoardCompletion, WaveBLaunchRequest } from '../components/waveB';

import {
  createStroopSessionPlan,
  createVisualMemoryPlan,
  evaluateVisualMemory,
} from '../domain/waveB';
import type { ReactionEvent, VisualMemoryEvaluation, VisualMemoryPlan } from '../domain/waveB';
import type { WaveBCommitResult } from '../state/waveBSettlement';

const SRC = resolve(__dirname, '..');
const NOOP = (): void => undefined;

/**
 * Server-render an element with React's `<!-- -->` text separators stripped,
 * so plain-text assertions can ignore them.
 */
function htmlOf(element: ReactElement): string {
  return renderToString(element).replace(/<!-- -->/g, '');
}

/* ------------------------------------------------------------------ */
/* Source helpers                                                      */
/* ------------------------------------------------------------------ */

function readSource(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), 'utf8');
}

/** Every source file of the lazy Wave B chunk, plus the App wiring. */
function waveBSources(): ReadonlyArray<{ readonly name: string; readonly code: string }> {
  const dir = join(SRC, 'components', 'waveB');
  const boards = readdirSync(dir)
    .filter((name) => name.endsWith('.tsx') || name.endsWith('.ts'))
    .map((name) => ({
      name: `components/waveB/${name}`,
      code: readFileSync(join(dir, name), 'utf8'),
    }));
  return boards.concat([{ name: 'App.tsx', code: readSource('App.tsx') }]);
}

/* ------------------------------------------------------------------ */
/* Fixtures (initial render states)                                    */
/* ------------------------------------------------------------------ */

const G06_CONFLICT = createStroopSessionPlan({
  seed: 'a11y-stroop',
  level: 5,
  subType: 'color_word_conflict',
}).trials[0]!;

const G09_PLAN: VisualMemoryPlan = createVisualMemoryPlan({
  seed: 'a11y-g09',
  level: 9,
  subType: 'shape_recall',
});

const G07_HIT: ReactionEvent = {
  trialIndex: 0,
  kind: 'valid_hit',
  atMs: 1500,
  latencyMs: 245,
  anticipatory: false,
  stimulusKind: 'go',
  correct: true,
};

const G07_MISS: ReactionEvent = {
  trialIndex: 1,
  kind: 'miss',
  atMs: 3000,
  latencyMs: null,
  anticipatory: false,
  stimulusKind: 'go',
  correct: false,
};

const RESULT_COMPLETION: WaveBBoardCompletion = {
  records: [],
  score: 70,
  accuracy: 0.8,
  avgLatencyMs: 300,
  medianLatencyMs: 280,
};

const COMMIT_STUB = (): WaveBCommitResult => ({ ok: false, reason: 'not_ready' });

function renderSession(gameId: WaveBLaunchRequest['gameId'], subType: WaveBLaunchRequest['subType']) {
  return htmlOf(
    <WaveBSession
      request={{ gameId, subType, level: 3, seed: 99, source: 'arena' }}
      soundEnabled
      hapticsEnabled
      reduceMotion={false}
      commitWaveBSession={COMMIT_STUB}
      onExit={NOOP}
    />,
  );
}

function g09ExactEvaluation(): VisualMemoryEvaluation {
  return evaluateVisualMemory({
    plan: G09_PLAN,
    recall: { tapped: [...G09_PLAN.solutionCells], answeredAtMs: G09_PLAN.recallDeadlineMs - 500 },
  });
}

/* ------------------------------------------------------------------ */
/* Touch targets ≥ 48px                                                */
/* ------------------------------------------------------------------ */

describe('Wave B touch targets', () => {
  it('keeps G05 match buttons at the 56px floor in source', () => {
    const code = readSource('components/waveB/DualNBackBoard.tsx');
    expect(code).toContain('min-h-14'); // 3.5rem = 56px
    expect(code).not.toContain('min-h-10'); // never shrink below the floor
  });

  it('keeps G06 colour choices at the 64px floor in source and HTML', () => {
    const code = readSource('components/waveB/StroopBoard.tsx');
    expect(code).toContain('min-h-16'); // 4rem = 64px

    const html = htmlOf(
      <StroopStage
        trial={G06_CONFLICT}
        trialNumber={1}
        trialCount={24}
        colorBlindMode={false}
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );
    // Exactly four choice buttons, all at the floor.
    expect(html.match(/min-h-16/g)?.length).toBe(4);
    expect(html.match(/data-color=/g)?.length).toBe(4);
  });

  it('keeps the G07 zone ≥ 240px on mobile and 360px from sm in source', () => {
    const code = readSource('components/waveB/ReactionMasterBoard.tsx');
    expect(code).toContain('min-h-60'); // 15rem = 240px
    expect(code).toContain('sm:min-h-[360px]'); // sm = 600px breakpoint
    expect(code).toContain('touch-none'); // no browser gesture hijacks a tap

    const html = htmlOf(
      <ReactionMasterStage
        phase="WAITING"
        trialNumber={1}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={null}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(html).toContain('min-h-60');
    expect(html).toContain('sm:min-h-[360px]');
  });

  it('keeps every G09 cell ≥ 48px even on the 5×5 board', () => {
    expect(G09_PLAN.gridSize).toBe(5);

    const html = htmlOf(
      <VisualMemoryStage
        plan={G09_PLAN}
        phase="recall"
        revealElapsedMs={G09_PLAN.flashMs}
        selected={[]}
        autoSubmit={false}
        recallRemainingMs={G09_PLAN.recallTimeoutMs}
        reduceMotion={false}
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    // 25 board cells at the 48px square floor (the auto-submit toggle shares
    // the same floor, so the class count is 26, not 25).
    expect(html.match(/data-cell="/g)?.length).toBe(25);
    expect(html.match(/min-h-12 min-w-12/g)?.length).toBe(26);
    // Submit = 56px; undo/clear/toggle ≥ 48px.
    expect(html).toContain('min-h-14');
    expect(html.match(/min-h-12/g)?.length).toBeGreaterThanOrEqual(28);
    // Fixed 272px grid width = 5 × 48px + 4 × 8px gutters — fits 360px screens.
    expect(html).toContain('max-w-[272px]');
  });

  it('keeps the session back button and result actions at the 48/56px floors', () => {
    const sessionCode = readSource('components/waveB/WaveBSession.tsx');
    expect(sessionCode).toContain('min-h-12'); // back button = 48px

    const resultCode = readSource('components/waveB/WaveBResultCard.tsx');
    expect(resultCode).toContain('min-h-14'); // Play Again / Back = 56px
  });
});

/* ------------------------------------------------------------------ */
/* Colour is never the only signal                                     */
/* ------------------------------------------------------------------ */

describe('Wave B non-colour signals', () => {
  it('labels every G07 phase with text plus a distinct shape glyph', () => {
    const waiting = htmlOf(
      <ReactionMasterStage
        phase="WAITING"
        trialNumber={1}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={null}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(waiting).toContain('Wait for target…');
    expect(waiting).toContain('data-testid="reaction-hand-icon"');
    expect(waiting).toContain('<svg');

    const go = htmlOf(
      <ReactionMasterStage
        phase="STIMULUS"
        trialNumber={1}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={null}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(go).toContain('TAP!');
    expect(go).toContain('●');
    expect(go).toContain('Go — tap now');

    const nogo = htmlOf(
      <ReactionMasterStage
        phase="STIMULUS"
        trialNumber={1}
        trialCount={12}
        stimulusKind="nogo"
        feedbackEvent={null}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(nogo).toContain('HOLD!');
    expect(nogo).toContain('✕');
    expect(nogo).toContain('No-Go — do not tap');
  });

  it('pairs ✓/✗ glyphs with named badges in G07 feedback', () => {
    const hit = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={1}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={G07_HIT}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(hit).toContain('✓');
    expect(hit).toContain('Valid hit');

    const missed = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={2}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={G07_MISS}
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(missed).toContain('✗');
    expect(missed).toContain('Missed');
  });

  it('carries shape cues in G06 colour-blind mode (aria labels + glyphs)', () => {
    const html = htmlOf(
      <StroopStage
        trial={G06_CONFLICT}
        trialNumber={1}
        trialCount={24}
        colorBlindMode
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );

    for (const cue of ['triangle ▲', 'circle ●', 'square ■', 'star ★']) {
      expect(html).toContain(cue);
    }
  });

  it('marks G05 stream outcomes with ✓/✗, not colour alone', () => {
    const html = htmlOf(
      <DualNBackStage
        trialNumber={5}
        trialCount={16}
        n={2}
        warmUp={false}
        phase="gap"
        position={0}
        digit={1}
        pressed={{ pos: false, num: false }}
        feedback={{ posExpected: false, numExpected: true, posOk: true, numOk: false, dual: false }}
        reduceMotion
        onPosition={NOOP}
        onNumber={NOOP}
      />,
    );

    expect(html).toContain('✓ Position non-match');
    expect(html).toContain('✗ Number match');
  });

  it('explains the G09 compare grid with ✓/✗/number legend text', () => {
    const html = htmlOf(
      <WaveBResultCard
        gameId="visual_memory"
        subType="shape_recall"
        completion={{
          ...RESULT_COMPLETION,
          details: <VisualMemoryReview evaluation={g09ExactEvaluation()} plan={G09_PLAN} />,
        }}
        outcome={{ ok: false, reason: 'not_ready' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html).toContain('✓ correct tap · ✗ false tap');
    expect(html).toContain('numbers show reveal order');
  });
});

/* ------------------------------------------------------------------ */
/* Lime CTA + ink token                                                */
/* ------------------------------------------------------------------ */

describe('Wave B lime / ink token guard', () => {
  it('never puts white text on a lime surface in any Wave B source', () => {
    const offenders: string[] = [];

    for (const { name, code } of waveBSources()) {
      for (const line of code.split('\n')) {
        if (line.includes('bg-brand-lime') && line.includes('text-white')) {
          offenders.push(name);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('pairs the lime fill with the near-black ink token in every board', () => {
    for (const file of [
      'components/waveB/DualNBackBoard.tsx',
      'components/waveB/StroopBoard.tsx',
      'components/waveB/ReactionMasterBoard.tsx',
      'components/waveB/VisualMemoryBoard.tsx',
    ]) {
      expect(readSource(file), `${file} must pair bg-brand-lime with text-ink`).toContain(
        'bg-brand-lime text-ink',
      );
    }
  });

  it('renders the go target with lime + ink and the nogo with the documented white-on-red exception', () => {
    const code = readSource('components/waveB/ReactionMasterBoard.tsx');

    expect(code).toMatch(/bg-brand-lime text-ink/); // go target
    expect(code).toMatch(/bg-status-error text-on-accent/); // nogo octagon (dual-theme WCAG AA semantic token)
  });
});

/* ------------------------------------------------------------------ */
/* Input model: pointerdown for G07, keys for G05                      */
/* ------------------------------------------------------------------ */

describe('Wave B input model', () => {
  it('drives the G07 zone from pointerdown with a synthetic double-fire guard', () => {
    const code = readSource('components/waveB/ReactionMasterBoard.tsx');

    // The zone listens on pointerdown, gated to the active phases.
    expect(code).toContain('onPointerDown={handlePointerDown}');
    // Primary pointer only, plus the same-pointerId dedupe window.
    expect(code).toContain('event.isPrimary === false');
    expect(code).toContain('lastPointerRef');
    expect(code).toContain('event.pointerId');
    // Desktop keys go through the same reducer with preventDefault.
    expect(code).toContain("event.key === 'Enter'");
    expect(code).toContain('event.preventDefault()');
  });

  it('never routes G07 taps through click handlers', () => {
    const code = readSource('components/waveB/ReactionMasterBoard.tsx');

    // The only onClick in the file is the IDLE Start button.
    const onClickLines = code
      .split('\n')
      .filter((line) => line.includes('onClick='))
      .map((line) => line.trim());
    expect(onClickLines).toHaveLength(1);
    expect(onClickLines[0]).toContain('onClick={onStart}');
  });

  it('binds A/← and L/→ through a window keydown listener with cleanup', () => {
    const code = readSource('components/waveB/DualNBackBoard.tsx');

    expect(code).toContain("'ArrowLeft'");
    expect(code).toContain("'ArrowRight'");
    expect(code).toContain("toLowerCase() === 'a'");
    expect(code).toContain("toLowerCase() === 'l'");
    expect(code).toContain("window.addEventListener('keydown', handleKeyDown)");
    expect(code).toContain("window.removeEventListener('keydown', handleKeyDown)");
  });

  it('exposes G09 cells as labelled buttons, not colour-only divs', () => {
    const code = readSource('components/waveB/VisualMemoryBoard.tsx');

    expect(code).toContain('aria-pressed=');
    expect(code).toContain('Cell row');
    expect(code).toContain('selected step');
    expect(code).toContain('aria-label="Submit recall"');
  });
});

/* ------------------------------------------------------------------ */
/* SSR safety: zero window leaks while rendering                       */
/* ------------------------------------------------------------------ */

describe('Wave B SSR window safety', () => {
  it('renders all four board sessions without touching window', () => {
    expect(() => renderSession('dual_n_back', 'dual_n_back')).not.toThrow();
    expect(() => renderSession('stroop_challenge', 'color_word_conflict')).not.toThrow();
    expect(() => renderSession('reaction_master', 'simple_reaction')).not.toThrow();
    expect(() => renderSession('visual_memory', 'grid_recall')).not.toThrow();
  });

  it('renders no "undefined" into any session markup', () => {
    for (const [gameId, subType] of [
      ['dual_n_back', 'dual_n_back'],
      ['stroop_challenge', 'selective_probe'],
      ['reaction_master', 'choice_reaction'],
      ['visual_memory', 'shape_recall'],
    ] as const) {
      const html = renderSession(gameId, subType);
      expect(html, `${gameId} leaked undefined into SSR`).not.toContain('undefined');
    }
  });

  it('keeps persistence and DOM APIs out of the board components', () => {
    for (const { name, code } of waveBSources()) {
      // Boards render from props/state only: no storage, no direct DOM queries.
      expect(code, `${name} must not read localStorage`).not.toContain('localStorage');
      expect(code, `${name} must not query the DOM`).not.toContain('document.');
      expect(code, `${name} must not read navigator`).not.toContain('navigator.');
    }
  });

  it('reads the clock only after the first hook (never at module scope)', () => {
    for (const file of [
      'components/waveB/DualNBackBoard.tsx',
      'components/waveB/StroopBoard.tsx',
      'components/waveB/ReactionMasterBoard.tsx',
      'components/waveB/VisualMemoryBoard.tsx',
      'components/waveB/WaveBSession.tsx',
    ]) {
      const code = readSource(file);

      const hookIndexes = ['useEffect(', 'useCallback(', 'useRef(', 'useState(']
        .map((token) => code.indexOf(token))
        .filter((index) => index >= 0);
      expect(hookIndexes.length, `${file} declares hooks`).toBeGreaterThan(0);
      const firstHook = Math.min(...hookIndexes);

      for (const clock of ['performance.now()', 'Date.now()']) {
        const firstClock = code.indexOf(clock);
        if (firstClock >= 0) {
          expect(
            firstClock,
            `${file} calls ${clock} before its first hook (module scope)`,
          ).toBeGreaterThan(firstHook);
        }
      }
    }
  });
});

/* ------------------------------------------------------------------ */
/* Shared result card accessibility                                    */
/* ------------------------------------------------------------------ */

describe('Wave B result card accessibility', () => {
  it('announces persistence failure through role=alert with plain text', () => {
    const html = htmlOf(
      <WaveBResultCard
        gameId="reaction_master"
        subType="choice_reaction"
        completion={RESULT_COMPLETION}
        outcome={{ ok: false, reason: 'persist_failed' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="waveb-persist-failure"');
    expect(html).toContain('The browser refused to save this session on this device.');
  });

  it('states the solo Elo policy in text, not colour', () => {
    const html = htmlOf(
      <WaveBResultCard
        gameId="dual_n_back"
        subType="dual_n_back"
        completion={RESULT_COMPLETION}
        outcome={{ ok: false, reason: 'corrupt' }}
        backLabel="Back to Train"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html).toContain('data-testid="waveb-elo-badge"');
    expect(html).toContain('Solo Practice · Elo unchanged');
    expect(html).toContain('Play Again');
  });

  it('keeps numeric readouts tabular for stable columns', () => {
    const html = htmlOf(
      <WaveBResultCard
        gameId="reaction_master"
        subType="choice_reaction"
        completion={RESULT_COMPLETION}
        outcome={{ ok: false, reason: 'corrupt' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html.match(/tabular-nums/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
