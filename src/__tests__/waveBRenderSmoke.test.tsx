/**
 * Wave B render smoke tests.
 *
 * `react-dom/server` (no jsdom, no testing-library) proves every Wave B board
 * stage/review, the shared result card, the lazy session shell and the four
 * wired views render from real engine data without throwing. Effects do not
 * run during server rendering, so this exercises the pure render path only —
 * which is also a hard guarantee that no board touches `window` while rendering.
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createEmptySaveData } from '../storage/schema';
import { createSidecarStore } from '../storage/sidecar';

import { ArenaView } from '../views/ArenaView';
import { TrainView } from '../views/TrainView';
import { ProgressView } from '../views/ProgressView';
import { SettingsView } from '../views/SettingsView';

import {
  DualNBackReview,
  DualNBackStage,
  N_BACK_GAP_MS,
  N_BACK_STIMULUS_MS,
  ReactionMasterStage,
  ReactionReview,
  StroopReview,
  StroopStage,
  VisualMemoryReview,
  VisualMemoryStage,
  WaveBResultCard,
  WaveBSession,
} from '../components/waveB';
import { SpatialReview } from '../components/waveB/SpatialRotationBoard';
import type { WaveBBoardCompletion, WaveBLaunchRequest } from '../components/waveB';

import {
  correctAnswerForTrial,
  createDualNBackPlan,
  createReactionPlan,
  createReactionState,
  createStroopSessionPlan,
  createVisualMemoryPlan,
  evaluateDualNBack,
  evaluateStroop,
  evaluateVisualMemory,
  isNumberMatch,
  isPositionMatch,
  reactionReducer,
} from '../domain/waveB';
import type { ReactionAction, ReactionEvent, ReactionState } from '../domain/waveB';
import { evaluateSpatialRotation, generateSpatialRotationTrials } from '../domain/waveC';
import { createRng } from '../domain/prng';
import { toLocalDateKey } from '../domain/streak';
import type { GameId, SubType } from '../domain/types';
import { applyWaveBSessionToSaveData } from '../state/waveBSettlement';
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

const NOW_ISO = '2026-01-01T00:00:00.000Z';
const START_MS = 1_770_000_000_000;
const DAY_KEY = toLocalDateKey(new Date(START_MS));

const DEFAULT_PREFS = {
  soundEnabled: true,
  hapticsEnabled: true,
  reduceMotion: false,
  defaultMode: 'ranked_bot' as const,
  includeWaveBInDaily: false,
};

function freshTelemetry() {
  return createSidecarStore({ storage: null }).load();
}

function sourceOf(relativePath: string): string {
  return readFileSync(join(SRC, relativePath), 'utf8');
}

/* ------------------------------------------------------------------ */
/* G05 fixtures                                                        */
/* ------------------------------------------------------------------ */

function g05Evaluation() {
  const plan = createDualNBackPlan({ seed: 'smoke-g05', level: 5 });
  const responses = plan.steps.map((_, index) => ({
    posPressed: isPositionMatch(plan, index),
    numPressed: isNumberMatch(plan, index),
    latencyMs: 450,
  }));
  return { plan, evaluation: evaluateDualNBack({ plan, responses }) };
}

/* ------------------------------------------------------------------ */
/* G06 fixtures                                                        */
/* ------------------------------------------------------------------ */

function g06ConflictTrial() {
  const plan = createStroopSessionPlan({
    seed: 'smoke-stroop',
    level: 5,
    subType: 'color_word_conflict',
  });
  return { plan, trial: plan.trials[0]! };
}

function g06ProbeTrial() {
  const plan = createStroopSessionPlan({
    seed: 'smoke-probe',
    level: 5,
    subType: 'selective_probe',
  });
  return { plan, trial: plan.trials[0]! };
}

/** Evaluation with exactly one "read the word" mistake and interference data. */
function g06ConflictEvaluation() {
  const plan = createStroopSessionPlan({
    seed: 'smoke-stroop',
    level: 5,
    subType: 'color_word_conflict',
  });
  const badIndex = plan.incongruentIndices[0];
  const responses = plan.trials.map((trial, index) => {
    if (index === badIndex && trial.kind === 'color_word_conflict') {
      return { answer: trial.word, latencyMs: 900 };
    }
    return {
      answer: correctAnswerForTrial(trial),
      latencyMs: trial.kind === 'color_word_conflict' && trial.congruent ? 550 : 760,
    };
  });
  return evaluateStroop({ plan, responses });
}

function g06ProbeEvaluation() {
  const plan = createStroopSessionPlan({
    seed: 'smoke-probe',
    level: 5,
    subType: 'selective_probe',
  });
  const responses = plan.trials.map((trial) => ({
    answer: correctAnswerForTrial(trial),
    latencyMs: 620,
  }));
  return evaluateStroop({ plan, responses });
}

/* ------------------------------------------------------------------ */
/* G07 fixtures                                                        */
/* ------------------------------------------------------------------ */

function mustReaction(state: ReactionState, action: ReactionAction): ReactionState {
  const result = reactionReducer(state, action);
  if (!result.ok) throw new Error(`reducer rejected ${action.type}: ${result.message}`);
  return result.state;
}

/** A choice_reaction state with hits, a commission error and withheld no-gos. */
function g07PlayedState(): ReactionState {
  const plan = createReactionPlan({ seed: 'smoke-g07', level: 6, subType: 'choice_reaction' });
  let state = mustReaction(createReactionState(plan), { type: 'START', nowMs: 0 });

  const firstNogo = plan.trials.find((trial) => trial.stimulusKind === 'nogo');

  plan.trials.forEach((trial) => {
    if (trial.stimulusKind === 'nogo' && trial.index === firstNogo?.index) {
      // Tapped the No-Go: a commission error.
      state = mustReaction(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 320 });
    } else if (trial.stimulusKind === 'go') {
      state = mustReaction(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 250 });
    } else {
      state = mustReaction(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
    }
    state = mustReaction(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 });
  });

  return state;
}

const G07_HIT_EVENT: ReactionEvent = {
  trialIndex: 0,
  kind: 'valid_hit',
  atMs: 1500,
  latencyMs: 245,
  anticipatory: false,
  stimulusKind: 'go',
  correct: true,
};

const G07_FALSE_START_EVENT: ReactionEvent = {
  trialIndex: 1,
  kind: 'false_start',
  atMs: 400,
  latencyMs: null,
  anticipatory: false,
  stimulusKind: 'go',
  correct: false,
};

const G07_COMMISSION_EVENT: ReactionEvent = {
  trialIndex: 2,
  kind: 'commission_error',
  atMs: 1800,
  latencyMs: 320,
  anticipatory: false,
  stimulusKind: 'nogo',
  correct: false,
};

const G07_ANTICIPATORY_EVENT: ReactionEvent = {
  trialIndex: 3,
  kind: 'anticipatory',
  atMs: 1450,
  latencyMs: 45,
  anticipatory: true,
  stimulusKind: 'go',
  correct: false,
};

/* ------------------------------------------------------------------ */
/* G09 fixtures                                                        */
/* ------------------------------------------------------------------ */

function g09Plan(level: number, subType: 'shape_recall' | 'grid_recall') {
  return createVisualMemoryPlan({ seed: `smoke-g09-${subType}-${level}`, level, subType });
}

function g09ExactEvaluation(level: number, subType: 'shape_recall' | 'grid_recall') {
  const plan = g09Plan(level, subType);
  return {
    plan,
    evaluation: evaluateVisualMemory({
      plan,
      recall: { tapped: [...plan.solutionCells], answeredAtMs: plan.recallDeadlineMs - 500 },
    }),
  };
}

function g09PartialEvaluation(level: number, subType: 'shape_recall' | 'grid_recall') {
  const plan = g09Plan(level, subType);
  const solutionSet = new Set(plan.solutionCells);
  const stray = Array.from({ length: plan.cellCount }, (_, cell) => cell).find(
    (cell) => !solutionSet.has(cell),
  );
  const tapped = [plan.solutionCells[0]!, ...(stray === undefined ? [] : [stray])];
  return {
    plan,
    evaluation: evaluateVisualMemory({
      plan,
      recall: { tapped, answeredAtMs: plan.recallDeadlineMs - 100 },
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Board stage / review smoke                                          */
/* ------------------------------------------------------------------ */

describe('G05 Dual N-Back render smoke', () => {
  it('publishes the 2000ms stimulus / 300ms blank gap timings', () => {
    expect(N_BACK_STIMULUS_MS).toBe(2000);
    expect(N_BACK_GAP_MS).toBe(300);
  });

  it('renders the warm-up phase with match buttons disabled', () => {
    const html = htmlOf(
      <DualNBackStage
        trialNumber={1}
        trialCount={16}
        n={2}
        warmUp
        phase="stimulus"
        position={4}
        digit={7}
        pressed={{ pos: false, num: false }}
        feedback={null}
        reduceMotion={false}
        onPosition={NOOP}
        onNumber={NOOP}
      />,
    );

    expect(html).toContain('Trial 1 / 16');
    expect(html).toContain('N = 2');
    expect(html).toContain('Observe / Warm-up — match buttons unlock after trial 2');
    expect(html).toContain('data-active="true"');
    expect(html).toContain('>7</span>');
    // Both match buttons are disabled during warm-up.
    expect(html).toContain('disabled');
    expect(html).toContain('aria-label="Position Match (A or Left Arrow)"');
    expect(html).toContain('aria-label="Number Match (L or Right Arrow)"');
  });

  it('renders an active mid-session step with enabled match buttons', () => {
    const html = htmlOf(
      <DualNBackStage
        trialNumber={5}
        trialCount={16}
        n={2}
        warmUp={false}
        phase="stimulus"
        position={8}
        digit={3}
        pressed={{ pos: true, num: false }}
        feedback={null}
        reduceMotion={false}
        onPosition={NOOP}
        onNumber={NOOP}
      />,
    );

    expect(html).toContain('Trial 5 / 16');
    expect(html).not.toContain('Observe / Warm-up');
    // Both match buttons are live (no disabled attribute — the `disabled:*`
    // Tailwind classes are always present in the class list).
    expect(html).not.toContain('disabled=""');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Position Match');
    expect(html).toContain('Number Match');
  });

  it('clears the grid and digit during the inter-trial blank gap', () => {
    const html = htmlOf(
      <DualNBackStage
        trialNumber={6}
        trialCount={16}
        n={2}
        warmUp={false}
        phase="gap"
        position={8}
        digit={3}
        pressed={{ pos: false, num: false }}
        feedback={null}
        reduceMotion
        onPosition={NOOP}
        onNumber={NOOP}
      />,
    );

    expect(html).toContain('data-phase="gap"');
    // No cell lit and no digit while the blank gap separates back-to-back repeats.
    expect(html).not.toContain('data-active="true"');
    expect(html).not.toContain('>3</span>');
    expect(html).toContain('disabled');
  });

  it('shows ✓/✗ per stream without a DUAL badge on a plain resolve', () => {
    const html = htmlOf(
      <DualNBackStage
        trialNumber={7}
        trialCount={16}
        n={2}
        warmUp={false}
        phase="gap"
        position={8}
        digit={3}
        pressed={{ pos: true, num: true }}
        feedback={{ posExpected: true, numExpected: false, posOk: true, numOk: true, dual: false }}
        reduceMotion={false}
        onPosition={NOOP}
        onNumber={NOOP}
      />,
    );

    expect(html).toContain('✓ Position match');
    expect(html).toContain('✓ Number non-match');
    expect(html).not.toContain('>DUAL</span>');
  });

  it('renders the review with per-stream stats and dual-match rows', () => {
    const { evaluation } = g05Evaluation();
    expect(evaluation.trials.length).toBeGreaterThan(0);
    // The engine guarantees at least one dual match per block.
    expect(evaluation.trials.some((trial) => trial.dual)).toBe(true);

    const html = htmlOf(<DualNBackReview evaluation={evaluation} />);

    expect(html).toContain('Match Score (F1)');
    expect(html).toContain('Avg latency');
    expect(html).toContain('Dual hits');
    expect(html).toContain('Position');
    expect(html).toContain('Number');
    expect(html).toContain('Position Accuracy');
    expect(html).toContain('Number Accuracy');
    expect(html).toContain('Hits');
    expect(html).toContain('Misses');
    expect(html).toContain('False Alarms');
    expect(html).toContain('Review trials');
    expect(html).toContain('data-dual="true"');
    expect(html).toContain('>DUAL</span>');
  });

  it('shows em dashes instead of 0 ms when an N-Back block has no presses', () => {
    const plan = createDualNBackPlan({ seed: 'smoke-g05-zero-press', level: 5 });
    const responses = plan.steps.map(() => ({
      posPressed: false,
      numPressed: false,
      latencyMs: null,
    }));
    const evaluation = evaluateDualNBack({ plan, responses });
    expect(evaluation.avgLatencyMs).toBe(0);

    const review = htmlOf(<DualNBackReview evaluation={evaluation} />);
    expect(review).toContain('Match Score (F1)');
    expect(review).not.toContain('0 ms');

    const card = htmlOf(
      <WaveBResultCard
        gameId="dual_n_back"
        subType="dual_n_back"
        completion={{
          records: [],
          score: Math.round(evaluation.balancedAccuracy * 100),
          accuracy: evaluation.balancedAccuracy,
          accuracyLabel: 'Match Score (F1)',
          avgLatencyMs: evaluation.avgLatencyMs,
          medianLatencyMs: 0,
          latencySampleCount: 0,
          details: <DualNBackReview evaluation={evaluation} />,
        }}
        outcome={{ ok: false, reason: 'not_ready' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );
    expect(card).toContain('Match Score (F1)');
    expect(card).not.toContain('0 ms');
    expect(card).toContain('—');
  });
});

describe('G06 Stroop render smoke', () => {
  it('renders the conflict trial with the ink-only prompt and 4 choices', () => {
    const { trial } = g06ConflictTrial();
    const html = htmlOf(
      <StroopStage
        trial={trial}
        trialNumber={3}
        trialCount={24}
        colorBlindMode={false}
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );

    expect(html).toContain('Trial 3 / 24');
    expect(html).toContain('Tap the INK color, not the word');
    expect(html).toContain('data-testid="stroop-word"');
    expect(html).toContain('data-congruent');
    // Four fixed choices with their key caps.
    expect(html).toContain('data-color="red"');
    expect(html).toContain('data-color="blue"');
    expect(html).toContain('data-color="green"');
    expect(html).toContain('data-color="yellow"');
    expect(html).toContain('Color-blind mode');
    // Colour-blind mode off: no shape glyphs anywhere.
    expect(html).not.toContain('▲');
    expect(html).not.toContain('●');
  });

  it('adds shape badges to the choices in colour-blind mode', () => {
    const { trial } = g06ConflictTrial();
    const html = htmlOf(
      <StroopStage
        trial={trial}
        trialNumber={3}
        trialCount={24}
        colorBlindMode
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );

    // Every palette shape glyph is rendered on the answer choices.
    expect(html).toContain('▲');
    expect(html).toContain('●');
    expect(html).toContain('■');
    expect(html).toContain('★');
    // Aria labels carry the shape too (a non-colour channel).
    expect(html).toContain('(triangle ▲)');
    expect(html).toContain('(circle ●)');
    expect(html).toContain('(square ■)');
    expect(html).toContain('(star ★)');
    expect(html).toContain('Shape badges appear on the answer choices only');
  });

  it('renders the selective probe token row with a single highlighted target', () => {
    const { trial } = g06ProbeTrial();
    expect(trial.kind).toBe('selective_probe');
    const html = htmlOf(
      <StroopStage
        trial={trial}
        trialNumber={9}
        trialCount={24}
        colorBlindMode={false}
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );

    expect(html).toContain('Tap the colour of the highlighted centre token');
    expect(html).toContain('data-testid="stroop-tokens"');
    expect(html).toContain('data-target="true"');
    expect(html).toContain('Target');
    expect(html).toContain('Ignore every token except the one marked Target.');
    expect(html).not.toContain('data-testid="stroop-word"');
  });

  it('shows cue glyphs on the probe tokens in colour-blind mode', () => {
    const { trial } = g06ProbeTrial();
    const html = htmlOf(
      <StroopStage
        trial={trial}
        trialNumber={9}
        trialCount={24}
        colorBlindMode
        selected={null}
        feedback={null}
        reduceMotion={false}
        onToggleColorBlind={NOOP}
        onChoose={NOOP}
      />,
    );

    expect(html).toContain('Cue glyphs appear on the tokens and the answer choices.');
  });

  it('renders the review with interference cost and the read-the-word note', () => {
    const evaluation = g06ConflictEvaluation();
    expect(evaluation.readTheWordCount).toBe(1);

    const html = htmlOf(<StroopReview evaluation={evaluation} />);

    expect(html).toContain('Congruent');
    expect(html).toContain('Incongruent');
    expect(html).toContain('Stroop Interference Cost');
    expect(html).toContain('Total accuracy');
    expect(html).toContain('data-testid="read-the-word-note"');
    expect(html).toContain('Read the word × 1');
    expect(html).toContain('Review trials');
  });

  it('marks interference cost as not defined for selective probes', () => {
    const html = htmlOf(<StroopReview evaluation={g06ProbeEvaluation()} />);

    expect(html).toContain('Stroop Interference Cost');
    expect(html).toContain('not defined for selective probes');
    expect(html).not.toContain('data-testid="read-the-word-note"');
  });
});

describe('G07 Reaction Master render smoke', () => {
  it('renders the idle phase with a labelled start button', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="IDLE"
        trialNumber={1}
        trialCount={12}
        stimulusKind={null}
        feedbackEvent={null}
        subTypeLabel="Choice Reaction"
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-phase="IDLE"');
    expect(html).toContain('Reaction Master');
    expect(html).toContain('aria-label="Start reaction session"');
    expect(html).toContain('press Space / Enter');
    expect(html).not.toContain('TAP!');
    expect(html).not.toContain('HOLD!');
  });

  it('renders the waiting phase as a calm hold state', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="WAITING"
        trialNumber={2}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={null}
        subTypeLabel="Choice Reaction"
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-phase="WAITING"');
    expect(html).toContain('Wait for target…');
    expect(html).toContain('data-testid="reaction-hand-icon"');
    expect(html).toContain('<svg');
    expect(html).not.toContain('TAP!');
    expect(html).not.toContain('HOLD!');
  });

  it('renders the go stimulus as the lime TAP! circle', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="STIMULUS"
        trialNumber={2}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={null}
        subTypeLabel="Choice Reaction"
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-phase="STIMULUS"');
    expect(html).toContain('data-stimulus-kind="go"');
    expect(html).toContain('data-testid="reaction-go-target"');
    expect(html).toContain('TAP!');
    expect(html).toContain('●');
    expect(html).toContain('text-ink');
    expect(html).not.toContain('HOLD!');
  });

  it('renders the no-go stimulus as a distinct red octagon with HOLD!', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="STIMULUS"
        trialNumber={4}
        trialCount={12}
        stimulusKind="nogo"
        feedbackEvent={null}
        subTypeLabel="Choice Reaction"
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-testid="reaction-nogo-target"');
    expect(html).toContain('HOLD!');
    expect(html).toContain('✕');
    expect(html).toContain('bg-status-error');
    expect(html).toContain('clip-path');
    expect(html).not.toContain('TAP!');
  });

  it('renders feedback with the exact latency and a named badge', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={2}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={G07_HIT_EVENT}
        subTypeLabel="Choice Reaction"
        reduceMotion={false}
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-testid="reaction-feedback"');
    expect(html).toContain('data-event-kind="valid_hit"');
    expect(html).toContain('245 ms');
    expect(html).toContain('✓');
    expect(html).toContain('Valid hit');
  });

  it('renders the false-start badge without any latency', () => {
    const html = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={2}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={G07_FALSE_START_EVENT}
        subTypeLabel="Choice Reaction"
        reduceMotion
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );

    expect(html).toContain('data-event-kind="false_start"');
    expect(html).toContain('✗');
    expect(html).toContain('False Start');
    // A false start has no measurable latency: never render a number.
    expect(html).not.toContain(' ms</span>');
  });

  it('renders the commission-error and anticipatory badges with latencies', () => {
    const commission = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={3}
        trialCount={12}
        stimulusKind="nogo"
        feedbackEvent={G07_COMMISSION_EVENT}
        subTypeLabel="Choice Reaction"
        reduceMotion
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(commission).toContain('data-event-kind="commission_error"');
    expect(commission).toContain('320 ms');
    expect(commission).toContain('Commission Error');

    // React escapes `<` in text, hence `&lt;80ms`.
    const anticipatory = htmlOf(
      <ReactionMasterStage
        phase="FEEDBACK"
        trialNumber={4}
        trialCount={12}
        stimulusKind="go"
        feedbackEvent={G07_ANTICIPATORY_EVENT}
        subTypeLabel="Choice Reaction"
        reduceMotion
        onStart={NOOP}
        onPointerDown={NOOP}
      />,
    );
    expect(anticipatory).toContain('data-event-kind="anticipatory"');
    expect(anticipatory).toContain('45 ms');
    expect(anticipatory).toContain('Anticipatory');
    expect(anticipatory).toContain('&lt;80ms');
  });

  it('renders the review with summary stats and the per-trial timeline', () => {
    const state = g07PlayedState();
    expect(state.events.length).toBeGreaterThan(0);
    expect(state.events.some((event) => event.kind === 'commission_error')).toBe(true);

    const html = htmlOf(<ReactionReview state={state} />);

    expect(html).toContain('Median latency');
    expect(html).toContain('Mean latency');
    expect(html).toContain('Best latency');
    expect(html).toContain('Accuracy');
    expect(html).toContain('False starts');
    expect(html).toContain('Commission errors');
    expect(html).toContain('Anticipatory (&lt;80ms)');
    expect(html).toContain('Missed');
    expect(html).toContain('Withheld');
    expect(html).toContain('data-testid="reaction-timeline"');
    expect(html).toContain('data-kind="valid_hit"');
    expect(html).toContain('data-kind="commission_error"');
    expect(html).toContain('data-kind="withheld"');
  });

  it('renders an empty review timeline honestly when nothing resolved', () => {
    const plan = createReactionPlan({ seed: 'smoke-g07-empty', level: 1 });
    const html = htmlOf(<ReactionReview state={createReactionState(plan)} />);

    expect(html).toContain('No resolved trials.');
    expect(html).toContain('—');
  });
});

describe('G09 Visual Memory render smoke', () => {
  it('renders a 5×5 reveal grid that fits 360px viewports with 48px cells', () => {
    const plan = g09Plan(9, 'shape_recall');
    expect(plan.gridSize).toBe(5);
    expect(plan.cellCount).toBe(25);

    const html = htmlOf(
      <VisualMemoryStage
        plan={plan}
        phase="reveal"
        revealElapsedMs={0}
        selected={[]}
        autoSubmit={false}
        recallRemainingMs={plan.recallTimeoutMs}
        reduceMotion={false}
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    expect(html).toContain('data-testid="visual-memory-grid"');
    expect(html).toContain('data-grid-size="5"');
    expect(html).toContain('grid-cols-5');
    expect(html).toContain('max-w-[272px]');
    expect(html).toContain('gap-2');
    // 25 cells, every one carrying the 48px floor.
    expect(html.match(/data-cell=/g)?.length).toBe(25);
    expect(html.match(/min-h-12 min-w-12/g)?.length).toBe(25);
    // Cells are locked during the reveal; no recall controls yet.
    expect(html).toContain('disabled');
    expect(html).not.toContain('Submit recall');
    expect(html).toContain('Memorize');
    expect(html).toContain('they all light at once');
  });

  it('lights the whole solution at once for unordered shape_recall', () => {
    const plan = g09Plan(9, 'shape_recall');
    const html = htmlOf(
      <VisualMemoryStage
        plan={plan}
        phase="reveal"
        revealElapsedMs={plan.flashMs - 1}
        selected={[]}
        autoSubmit={false}
        recallRemainingMs={plan.recallTimeoutMs}
        reduceMotion={false}
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    // Every solution cell is lit simultaneously.
    for (const cell of plan.solutionCells) {
      expect(html).toContain(`data-cell="${cell}" data-lit="true"`);
    }
    expect(html.match(/data-lit="true"/g)?.length).toBe(plan.targetCount);
  });

  it('reveals ordered grid_recall cells one at a time', () => {
    const plan = g09Plan(9, 'grid_recall');
    expect(plan.mode).toBe('ordered');
    const lastIdx = plan.targetCount - 1;

    const html = htmlOf(
      <VisualMemoryStage
        plan={plan}
        phase="reveal"
        revealElapsedMs={plan.revealEndsAtMs - 1}
        selected={[]}
        autoSubmit={false}
        recallRemainingMs={plan.recallTimeoutMs}
        reduceMotion={false}
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    expect(html).toContain(`Reveal ${plan.targetCount} / ${plan.targetCount}`);
    expect(html).toContain('Watch the order');
    // Exactly one cell lit, tagged with its reveal index.
    expect(html.match(/data-lit="true"/g)?.length).toBe(1);
    expect(html).toContain(`data-reveal-index="${lastIdx}"`);
  });

  it('renders recall controls with selection count and order step numbers', () => {
    const plan = g09Plan(9, 'grid_recall');
    const selected = plan.solutionCells.slice(0, 2);

    const html = htmlOf(
      <VisualMemoryStage
        plan={plan}
        phase="recall"
        revealElapsedMs={plan.flashMs}
        selected={selected}
        autoSubmit={false}
        recallRemainingMs={8000}
        reduceMotion={false}
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    expect(html).toContain(`2 / ${plan.targetCount} selected`);
    expect(html).toContain('8s left');
    expect(html).toContain('aria-label="Submit recall"');
    expect(html).toContain('Undo last');
    expect(html).toContain('Clear all');
    expect(html).toContain('Auto-submit when full');
    expect(html).toContain('Tap the cells in the exact order they lit.');
    // Cells + all controls are live (no disabled attribute in recall phase).
    expect(html).not.toContain('disabled=""');
    expect(html.match(/data-selected="true"/g)?.length).toBe(2);
    // Ordered mode shows the step number inside tapped cells.
    expect(html).toContain('selected step 1');
    expect(html).toContain('selected step 2');
  });

  it('renders unordered recall copy and an exact-match review', () => {
    const plan = g09Plan(9, 'shape_recall');
    const html = htmlOf(
      <VisualMemoryStage
        plan={plan}
        phase="recall"
        revealElapsedMs={plan.flashMs}
        selected={[...plan.solutionCells]}
        autoSubmit
        recallRemainingMs={6000}
        reduceMotion
        onTapCell={NOOP}
        onSubmit={NOOP}
        onUndo={NOOP}
        onClear={NOOP}
        onToggleAutoSubmit={NOOP}
      />,
    );

    expect(html).toContain('Tap every cell that was lit. Order does not matter.');
    expect(html).toContain('aria-pressed="true"');

    const { evaluation } = g09ExactEvaluation(9, 'shape_recall');
    expect(evaluation.exactMatch).toBe(true);
    const review = htmlOf(<VisualMemoryReview evaluation={evaluation} plan={plan} />);

    expect(review).toContain('data-testid="visual-memory-compare"');
    expect(review).toContain('Exact match rate');
    expect(review).toContain('100% ✓');
    expect(review).toContain('Precision');
    expect(review).toContain('Recall');
    expect(review).toContain('False taps');
    expect(review).toContain('Your taps');
    expect(review).toContain('Solution');
    expect(review).toContain('✓ correct tap');
    expect(review).toContain('grid-cols-5');
  });

  it('renders a partial review with false taps and a size fallback without a plan', () => {
    const { evaluation } = g09PartialEvaluation(9, 'shape_recall');
    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.falseTaps).toBe(1);

    const review = htmlOf(<VisualMemoryReview evaluation={evaluation} />);

    expect(review).toContain('0% ✗');
    expect(review).toContain('data-correct="false"');
    expect(review).toContain('✗');
    expect(review).toContain('grid-cols-5');
  });

  it('reports order accuracy for a wrong-ordered grid_recall review', () => {
    const plan = g09Plan(9, 'grid_recall');
    const reversed = [...plan.solutionCells].reverse();
    const evaluation = evaluateVisualMemory({
      plan,
      recall: { tapped: reversed, answeredAtMs: plan.recallDeadlineMs - 100 },
    });
    expect(evaluation.exactMatch).toBe(false);
    expect(evaluation.orderAccuracy).toBeLessThan(1);

    const review = htmlOf(<VisualMemoryReview evaluation={evaluation} plan={plan} />);
    expect(review).toContain('Order accuracy');
    expect(review).toContain('correct leading prefix');
    expect(review).toContain('0% ✗');
  });
});

/* ------------------------------------------------------------------ */
/* Shared result card                                                  */
/* ------------------------------------------------------------------ */

const RESULT_COMPLETION: WaveBBoardCompletion = {
  records: [],
  score: 82,
  accuracy: 0.88,
  avgLatencyMs: 312,
  medianLatencyMs: 289,
  details: <p>Review the per-trial timeline here.</p>,
};

function g07Outcome(): WaveBCommitResult {
  const plan = createReactionPlan({ seed: 'result-card', level: 5, subType: 'choice_reaction' });
  let state = mustReaction(createReactionState(plan), { type: 'START', nowMs: 0 });
  plan.trials.forEach((trial) => {
    if (trial.stimulusKind === 'go') {
      state = mustReaction(state, { type: 'TAP', nowMs: trial.stimulusAtMs + 260 });
    } else {
      state = mustReaction(state, { type: 'TIMEOUT', nowMs: trial.responseDeadlineMs + 1 });
    }
    state = mustReaction(state, { type: 'ADVANCE', nowMs: trial.responseDeadlineMs + 2 });
  });

  const applied = applyWaveBSessionToSaveData(createEmptySaveData(NOW_ISO), {
    gameId: 'reaction_master',
    subType: 'choice_reaction',
    level: 5,
    startedAtMs: START_MS,
    endedAtMs: START_MS + 45_000,
    dayKey: DAY_KEY,
    trials: state.events.map((event) => ({
      subType: 'choice_reaction' as SubType,
      level: 5,
      correct: event.correct,
      latencyMs: event.latencyMs ?? 1500,
    })),
  });

  return { ok: true, info: applied.info };
}

describe('WaveBResultCard render smoke', () => {
  it('renders headline stats, rewards, skill deltas and the solo Elo badge', () => {
    const outcome = g07Outcome();
    if (!outcome.ok) throw new Error('expected the settlement to succeed');

    const html = htmlOf(
      <WaveBResultCard
        gameId="reaction_master"
        subType="choice_reaction"
        completion={RESULT_COMPLETION}
        outcome={outcome}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html).toContain('G07');
    expect(html).toContain('Reaction Master');
    expect(html).toContain('Choice Reaction');
    expect(html).toContain('data-testid="waveb-elo-badge"');
    expect(html).toContain('Solo Practice · Elo unchanged');
    expect(html).toContain('82');
    expect(html).toContain('88%');
    expect(html).toContain('312 ms');
    expect(html).toContain('289 ms');
    expect(html).toContain('XP gained');
    expect(html).toContain(`+${outcome.info.rewards.xpGained} XP`);
    expect(html).toContain(
      `Level ${outcome.info.rewards.levelBefore} → ${outcome.info.rewards.levelAfter}`,
    );
    expect(html).toContain('data-testid="waveb-skill-delta"');
    expect(html).toContain('Skill updated');
    expect(html).toContain('Speed Skill');
    expect(html).toContain('Reaction Time');
    expect(html).toContain('Play Again');
    expect(html).toContain('Back to Arena');
    expect(html).toContain('Session review');
    expect(html).toContain('Review the per-trial timeline here.');
    expect(html).not.toContain('data-testid="waveb-persist-failure"');
    if (outcome.info.rewards.leveledUp) {
      expect(html).toContain('Level up!');
    }
  });

  it('labels G08 session accuracy consistently at 5/10 in review and result card', () => {
    const trials = generateSpatialRotationTrials(
      createRng('g08-half-correct'),
      5,
      10,
      'mental_rotation',
    );
    const responses = trials.map((trial, index) => ({
      trialId: trial.id,
      answer:
        index < 5
          ? trial.correctAnswer
          : trial.correctAnswer === 'same'
            ? 'mirrored'
            : 'same',
      latencyMs: 400,
    }));
    const evaluation = evaluateSpatialRotation(trials, responses);
    expect(evaluation.accuracy).toBe(0.5);

    const review = htmlOf(
      <SpatialReview
        correct={5}
        total={10}
        accuracy={evaluation.accuracy}
        avgLatencyMs={evaluation.avgLatencyMs}
      />,
    );
    expect(review).toContain('Session Accuracy');
    expect(review).toContain('5/10');
    expect(review).toContain('50%');

    const card = htmlOf(
      <WaveBResultCard
        gameId="spatial_rotation"
        subType="mental_rotation"
        completion={{
          records: evaluation.reviewRows.map((row) => ({
            correct: row.correct,
            latencyMs: row.latencyMs,
          })),
          score: Math.round(evaluation.accuracy * 100),
          accuracy: evaluation.accuracy,
          accuracyLabel: 'Session Accuracy',
          avgLatencyMs: evaluation.avgLatencyMs,
          medianLatencyMs: evaluation.medianLatencyMs,
          latencySampleCount: evaluation.reviewRows.length,
          details: (
            <SpatialReview
              correct={5}
              total={10}
              accuracy={evaluation.accuracy}
              avgLatencyMs={evaluation.avgLatencyMs}
            />
          ),
        }}
        outcome={{ ok: false, reason: 'not_ready' }}
        backLabel="Back to Arena"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );
    expect(card).toContain('Session Accuracy');
    expect(card.match(/50%/g)?.length).toBeGreaterThanOrEqual(2);
    expect(card).toContain('5/10');
  });

  it('renders the honest failure alert instead of fake rewards', () => {
    const html = htmlOf(
      <WaveBResultCard
        gameId="visual_memory"
        subType="shape_recall"
        completion={RESULT_COMPLETION}
        outcome={{ ok: false, reason: 'corrupt' }}
        backLabel="Back to Train"
        onPlayAgain={NOOP}
        onBack={NOOP}
      />,
    );

    expect(html).toContain('data-testid="waveb-persist-failure"');
    expect(html).toContain('Not saved');
    expect(html).toContain('unreadable');
    expect(html).not.toContain('XP gained');
    expect(html).not.toContain('data-testid="waveb-skill-delta"');
  });
});

/* ------------------------------------------------------------------ */
/* Lazy session shell                                                  */
/* ------------------------------------------------------------------ */

const SESSION_CASES: ReadonlyArray<readonly [GameId, SubType, string, string]> = [
  ['dual_n_back', 'dual_n_back', 'Dual N-Back', 'Dual N-Back'],
  ['stroop_challenge', 'selective_probe', 'Stroop Challenge', 'Selective Probe'],
  ['reaction_master', 'choice_reaction', 'Reaction Master', 'Choice Reaction'],
  ['visual_memory', 'shape_recall', 'Visual Memory', 'Shape Recall'],
];

const WAVE_C_SESSION_CASES: ReadonlyArray<readonly [GameId, SubType, string]> = [
  ['spatial_rotation', 'mental_rotation', 'spatial-rotation-board'],
  ['spatial_rotation', 'shape_unfold', 'spatial-rotation-board'],
  ['attention_switch', 'even_prime_switch', 'attention-switch-board'],
  ['attention_switch', 'rule_switch', 'attention-switch-board'],
  ['attention_switch', 'odd_one_out', 'attention-switch-board'],
];

function commitStub(): WaveBCommitResult {
  return { ok: false, reason: 'not_ready' };
}

describe('WaveBSession render smoke', () => {
  it.each(SESSION_CASES)(
    'renders the %s session shell with the exact sub-type',
    (gameId, subType, gameTitle, subTypeLabel) => {
      const request: WaveBLaunchRequest = {
        gameId,
        subType,
        level: 4,
        seed: 12345,
        source: 'arena',
      };

      const html = htmlOf(
        <WaveBSession
          request={request}
          soundEnabled
          hapticsEnabled
          reduceMotion={false}
          commitWaveBSession={commitStub}
          onExit={NOOP}
        />,
      );

      expect(html).toContain(gameTitle);
      expect(html).toContain(subTypeLabel);
      expect(html).toContain('Lv 4');
      expect(html).toContain('aria-label="Abort session and go back"');
      expect(html).toContain('← Back');
      expect(html).toContain('Solo Practice · Updates Skill, XP');
      expect(html).toContain('Elo unchanged');
      expect(html).toContain('bg-base');
      expect(html).not.toContain('#121313');
      // No navigation chrome inside a live session.
      expect(html).not.toContain('FIND A DUEL');
      // A window leak during render would surface here as rendered "undefined".
      expect(html).not.toContain('undefined');
    },
  );

  it('keeps the abort modal closed while playing', () => {
    const html = htmlOf(
      <WaveBSession
        request={{
          gameId: 'reaction_master',
          subType: 'simple_reaction',
          level: 2,
          seed: 7,
          source: 'train',
        }}
        soundEnabled={false}
        hapticsEnabled={false}
        reduceMotion
        commitWaveBSession={commitStub}
        onExit={NOOP}
      />,
    );

    expect(html).toContain('aria-label="Abort session and go back"');
    expect(html).not.toContain('Abort this session?');
    expect(html).not.toContain('Keep playing');
    // The idle board renders behind the session chrome.
    expect(html).toContain('data-phase="IDLE"');
    expect(html).toContain('aria-label="Start reaction session"');
  });
});

it.each(WAVE_C_SESSION_CASES)(
  'routes %s / %s to its Wave C board',
  (gameId, subType, boardMarker) => {
    const html = htmlOf(
      <WaveBSession
        request={{ gameId, subType, level: 3, seed: 71, source: 'arena' }}
        soundEnabled={false}
        hapticsEnabled={false}
        reduceMotion
        commitWaveBSession={commitStub}
        commitWaveCSession={commitStub}
        onExit={NOOP}
      />,
    );

    expect(html).toContain(`data-testid="${boardMarker}"`);
  },
);

/* ------------------------------------------------------------------ */
/* Wired views                                                         */
/* ------------------------------------------------------------------ */

describe('Wave B/C view wiring render smoke', () => {
  it('renders all Wave B and Wave C solo tiles as unlocked', () => {
    const html = htmlOf(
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

    // User-facing sections (no exposed Wave A/B/C dev headings).
    expect(html).toContain('Bot Duel Arena');
    expect(html).toContain('Solo Cognitive Training');
    expect(html).toContain('aria-label="Dual N-Back — open solo lobby"');
    expect(html).toContain('aria-label="Stroop Challenge — open solo lobby"');
    expect(html).toContain('aria-label="Reaction Master — open solo lobby"');
    expect(html).toContain('aria-label="Visual Memory — open solo lobby"');
    expect(html).toContain('>G05</span>');
    expect(html).toContain('>G06</span>');
    expect(html).toContain('>G07</span>');
    expect(html).toContain('>G09</span>');

    expect(html).toContain('aria-label="Spatial Rotation — open solo lobby"');
    expect(html).toContain('aria-label="Attention Switch — open solo lobby"');
    expect(html).toContain('Solo Practice · Elo unchanged');
    expect(html).not.toContain('Coming soon (Wave C)');
  });

  it('renders TrainView with playable Wave B/C schedule blocks', () => {
    const html = htmlOf(
      <TrainView
        data={createEmptySaveData(NOW_ISO)}
        telemetry={freshTelemetry()}
        onDailyChallenge={NOOP}
        onDrillGame={NOOP}
        onStartWaveB={NOOP}
        onSetBlock={NOOP}
      />,
    );

    expect(html).toContain('20-Minute Plan');
    // Reaction, Attention and Memory blocks open Wave B / mixed pickers.
    expect(html).toContain('aria-label="Start Reaction Time"');
    expect(html).toContain('aria-label="Start Attention"');
    expect(html).toContain('aria-label="Start Memory"');
    expect(html).toContain('aria-label="Start Spatial Reasoning"');
    expect(html).not.toContain('Coming soon (Wave C)');
    expect(html.match(/Solo · Elo unchanged/g)?.length).toBeGreaterThanOrEqual(4);
    // The memory picker stays pinned to G02 + G05 + G09 in source.
    const trainSource = sourceOf('views/TrainView.tsx');
    expect(trainSource).toContain(
      "MEMORY_WAVE_B_GAMES: readonly GameId[] = ['dual_n_back', 'visual_memory']",
    );
    expect(trainSource).toContain('waveBSubTypesForGame');
    expect(trainSource).toContain("gameIds: ['stroop_challenge', 'attention_switch']");
  });

  it('renders SettingsView with the Wave B daily opt-in toggle', () => {
    const html = htmlOf(
      <SettingsView
        preferences={DEFAULT_PREFS}
        onSetPreferences={NOOP}
        onSetDefaultMode={NOOP}
        onExport={() => '{}'}
        onImport={() => ({ ok: true })}
        onReset={NOOP}
      />,
    );

    expect(html).toContain('Include Solo Practice games in Daily Challenge');
    expect(html).toContain('Include solo cognitive training games in daily sessions');
  });

  it('renders ProgressView with the shared-technique note and the disclaimer', () => {
    const html = htmlOf(
      <ProgressView data={createEmptySaveData(NOW_ISO)} telemetry={freshTelemetry()} />,
    );

    expect(html).toContain('data-testid="shared-technique-note"');
    expect(html).toContain('shared across games');
    expect(html).toContain('Mental Visualization');
    expect(html).toContain('Sequence Recall');
    expect(html).toContain('Selective Attention');
    expect(html).toContain('NOT standardized IQ scores');
    // All four Wave B-backed metric tiles exist even before any Wave B play.
    expect(html).toContain('Working Memory');
    expect(html).toContain('Processing Speed');
    expect(html).toContain('Spatial Reasoning');
    expect(html).toContain('Attention');
    expect(html).toContain('Play more');
  });
});
