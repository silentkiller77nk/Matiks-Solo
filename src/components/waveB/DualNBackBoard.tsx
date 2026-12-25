/**
 * G05 — Dual N-Back board.
 *
 * 3×3 position grid + large centred digit. After `n` warm-up steps the player
 * presses Position Match (A / ←) and/or Number Match (L / →) whenever the
 * current stimulus repeats the one from `n` steps earlier.
 *
 * Timing: a stimulus is shown for 2000ms, then a 300ms blank/dim inter-trial
 * gap separates it from the next stimulus so back-to-back repeats are
 * unmistakable. All clocks live in effects/handlers; evaluation is the pure
 * domain `evaluateDualNBack`.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  NO_RESPONSE,
  createDualNBackPlan,
  dualNBackTrialRecords,
  evaluateDualNBack,
  isNumberMatch,
  isPositionMatch,
  medianOf,
} from '../../domain/waveB';
import type {
  DualNBackEvaluation,
  DualNBackPlan,
  NBackOutcome,
  NBackResponse,
} from '../../domain/waveB';
import {
  playCorrectChime,
  playIncorrectChime,
  vibrateError,
  vibrateSuccess,
} from '../../utils/feedback';
import type { WaveBBoardProps } from './boardTypes';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** How long a stimulus stays on screen before the blank gap. */
export const N_BACK_STIMULUS_MS = 2000;
/** Inter-trial blank gap. Inside the 250–350ms band by design. */
export const N_BACK_GAP_MS = 300;

/* ------------------------------------------------------------------ */
/* Presentational pieces                                               */
/* ------------------------------------------------------------------ */

export interface DualNBackFeedback {
  readonly posExpected: boolean;
  readonly numExpected: boolean;
  readonly posOk: boolean;
  readonly numOk: boolean;
  readonly dual: boolean;
}

export interface DualNBackStageProps {
  readonly trialNumber: number;
  readonly trialCount: number;
  readonly n: number;
  readonly warmUp: boolean;
  readonly phase: 'stimulus' | 'gap';
  readonly position: number;
  readonly digit: number;
  readonly pressed: { readonly pos: boolean; readonly num: boolean };
  readonly feedback: DualNBackFeedback | null;
  readonly reduceMotion: boolean;
  readonly onPosition: () => void;
  readonly onNumber: () => void;
}

const NCell = '#3B82F6';

/** Pure render layer — server-renderable with explicit state. */
export function DualNBackStage({
  trialNumber,
  trialCount,
  n,
  warmUp,
  phase,
  position,
  digit,
  pressed,
  feedback,
  reduceMotion,
  onPosition,
  onNumber,
}: DualNBackStageProps) {
  const isStimulus = phase === 'stimulus';
  const activeCell = isStimulus ? position : -1;
  const controlsDisabled = warmUp || !isStimulus;

  return (
    <div className="space-y-4">
      {/* HUD */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm font-bold tabular-nums text-text-primary">
          Trial {trialNumber} / {trialCount}
        </span>
        <span className="rounded-full border border-subtle bg-elevated px-3 py-1 font-mono text-xs font-bold tabular-nums text-text-primary">
          N = {n}
        </span>
      </div>

      {/* Warm-up banner */}
      {warmUp ? (
        <div
          role="status"
          className="rounded-card border border-category-memory/40 bg-elevated px-3 py-2 text-center text-xs font-semibold text-category-memory"
        >
          Observe / Warm-up — match buttons unlock after trial {n}
        </div>
      ) : null}

      {/* 3×3 position grid */}
      <div
        data-testid="nback-grid"
        data-phase={phase}
        className={`mx-auto grid w-full max-w-[288px] grid-cols-3 gap-2 ${
          isStimulus ? '' : reduceMotion ? 'opacity-30' : 'opacity-30 transition-opacity duration-100'
        }`}
      >
        {Array.from({ length: 9 }, (_, cell) => {
          const active = cell === activeCell;
          return (
            <div
              key={cell}
              data-cell={cell}
              data-active={active ? 'true' : 'false'}
              className={`flex aspect-square min-h-14 items-center justify-center rounded-key border ${
                active
                  ? 'border-transparent text-ink'
                  : 'border-subtle bg-elevated text-transparent'
              }`}
              style={active ? { backgroundColor: NCell } : undefined}
              aria-hidden="true"
            />
          );
        })}
      </div>

      {/* Large centred digit — cleared during the blank gap */}
      <div className="flex h-24 items-center justify-center">
        <span
          data-testid="nback-digit"
          className="font-mono text-6xl font-bold tabular-nums text-text-primary"
        >
          {isStimulus ? digit : ''}
        </span>
      </div>

      {/* Feedback on resolve */}
      <div className="flex min-h-6 items-center justify-center gap-2 text-xs font-semibold">
        {!isStimulus && feedback ? (
          <>
            <span
              className={
                feedback.posOk ? 'text-brand-lime' : 'text-status-error'
              }
            >
              {feedback.posOk ? '✓' : '✗'} Position
              {feedback.posExpected ? ' match' : ' non-match'}
            </span>
            <span
              className={
                feedback.numOk ? 'text-brand-lime' : 'text-status-error'
              }
            >
              {feedback.numOk ? '✓' : '✗'} Number
              {feedback.numExpected ? ' match' : ' non-match'}
            </span>
            {feedback.dual ? (
              <span className="rounded-full bg-brand-lime px-2 py-0.5 text-ink">DUAL</span>
            ) : null}
          </>
        ) : null}
      </div>

      {/* Match buttons — >= 56px tall each */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onPosition}
          disabled={controlsDisabled}
          aria-pressed={pressed.pos}
          aria-label="Position Match (A or Left Arrow)"
          className={`flex min-h-14 flex-col items-center justify-center rounded-card border px-3 py-2 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40 ${
            pressed.pos
              ? 'border-transparent bg-brand-lime text-ink'
              : 'border-subtle bg-elevated text-text-primary hover:bg-keypad'
          }`}
        >
          <span>Position Match</span>
          <kbd className="mt-0.5 hidden font-mono text-xs opacity-80 [@media(hover:hover)_and_(pointer:fine)]:inline-flex">
            A / ←
          </kbd>
        </button>

        <button
          type="button"
          onClick={onNumber}
          disabled={controlsDisabled}
          aria-pressed={pressed.num}
          aria-label="Number Match (L or Right Arrow)"
          className={`flex min-h-14 flex-col items-center justify-center rounded-card border px-3 py-2 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40 ${
            pressed.num
              ? 'border-transparent bg-brand-lime text-ink'
              : 'border-subtle bg-elevated text-text-primary hover:bg-keypad'
          }`}
        >
          <span>Number Match</span>
          <kbd className="mt-0.5 hidden font-mono text-xs opacity-80 [@media(hover:hover)_and_(pointer:fine)]:inline-flex">
            L / →
          </kbd>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

function outcomeGlyph(outcome: NBackOutcome): string {
  return outcome === 'hit' || outcome === 'correct_rejection' ? '✓' : '✗';
}

function StreamCard({
  title,
  stats,
}: {
  readonly title: string;
  readonly stats: DualNBackEvaluation['position'];
}) {
  return (
    <div className="rounded-card border border-subtle bg-elevated p-3">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
        {title}
      </h4>
      <dl className="space-y-1 text-xs">
        <div className="flex justify-between gap-2">
          <dt className="text-text-tertiary">Hits</dt>
          <dd className="font-mono font-semibold tabular-nums text-brand-lime">
            {stats.hits}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-text-tertiary">Misses</dt>
          <dd className="font-mono font-semibold tabular-nums text-status-error">
            {stats.misses}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-text-tertiary">False Alarms</dt>
          <dd className="font-mono font-semibold tabular-nums text-status-streak">
            {stats.falseAlarms}
          </dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-text-tertiary">{title} Accuracy</dt>
          <dd className="font-mono font-semibold tabular-nums text-text-primary">
            {Math.round(stats.accuracy * 100)}%
          </dd>
        </div>
      </dl>
    </div>
  );
}

export function DualNBackReview({ evaluation }: { readonly evaluation: DualNBackEvaluation }) {
  const hasLatency = evaluation.trials.some(
    (trial) => trial.latencyMs !== null && trial.latencyMs >= 0,
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-subtle bg-elevated px-3 py-2 text-xs">
        <span className="text-text-secondary">
          Match Score (F1){' '}
          <span className="font-mono font-bold tabular-nums text-text-primary">
            {Math.round(evaluation.balancedAccuracy * 100)}%
          </span>
        </span>
        <span className="text-text-secondary">
          Avg latency{' '}
          <span className="font-mono font-bold tabular-nums text-text-primary">
            {hasLatency ? `${Math.round(evaluation.avgLatencyMs)} ms` : '—'}
          </span>
        </span>
        <span className="text-text-secondary">
          Dual hits{' '}
          <span className="font-mono font-bold tabular-nums text-text-primary">
            {evaluation.dualHits}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <StreamCard title="Position" stats={evaluation.position} />
        <StreamCard title="Number" stats={evaluation.number} />
      </div>

      <details className="rounded-card border border-subtle bg-elevated p-3">
        <summary className="cursor-pointer text-sm font-semibold text-text-primary">
          Review trials ({evaluation.trials.length})
        </summary>
        <ol className="mt-3 space-y-1.5">
          {evaluation.trials.map((trial) => (
            <li
              key={trial.index}
              data-dual={trial.dual ? 'true' : 'false'}
              className={`grid grid-cols-[auto_1fr_auto_auto_auto] items-center gap-2 rounded-key px-2 py-1.5 text-xs ${
                trial.dual
                  ? 'border border-brand-lime/50 bg-brand-lime/10'
                  : 'bg-card'
              }`}
            >
              <span className="font-mono tabular-nums text-text-tertiary">
                #{trial.index + 1}
              </span>
              <span className="text-text-secondary">
                pos {trial.step.position + 1} · num {trial.step.digit}
                {trial.dual ? (
                  <span className="ml-1.5 rounded-full bg-brand-lime px-1.5 py-0.5 text-[10px] font-bold text-ink">
                    DUAL
                  </span>
                ) : null}
              </span>
              <span
                className={
                  outcomeGlyph(trial.posOutcome) === '✓'
                    ? 'text-brand-lime'
                    : 'text-status-error'
                }
                title={`Position: ${trial.posOutcome}`}
              >
                P {outcomeGlyph(trial.posOutcome)}
              </span>
              <span
                className={
                  outcomeGlyph(trial.numOutcome) === '✓'
                    ? 'text-brand-lime'
                    : 'text-status-error'
                }
                title={`Number: ${trial.numOutcome}`}
              >
                N {outcomeGlyph(trial.numOutcome)}
              </span>
              <span className="font-mono tabular-nums text-text-tertiary">
                {trial.latencyMs === null ? '—' : `${Math.round(trial.latencyMs)}ms`}
              </span>
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Interactive board                                                   */
/* ------------------------------------------------------------------ */

type ToggleState = { readonly pos: boolean; readonly num: boolean };

export function DualNBackBoard({
  seed,
  level,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  const [plan] = useState<DualNBackPlan>(() => createDualNBackPlan({ seed, level }));
  const [stepIndex, setStepIndex] = useState(0);
  const [phase, setPhase] = useState<'stimulus' | 'gap'>('stimulus');
  const [pressed, setPressed] = useState<ToggleState>({ pos: false, num: false });
  const [feedback, setFeedback] = useState<DualNBackFeedback | null>(null);

  const responsesRef = useRef<NBackResponse[]>(
    Array.from({ length: plan.trialCount }, () => NO_RESPONSE),
  );
  const pressedRef = useRef<ToggleState>({ pos: false, num: false });
  const stepStartRef = useRef(0);
  const latencyRef = useRef<number | null>(null);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const step = plan.steps[stepIndex] ?? plan.steps[0];
  const warmUp = stepIndex < plan.n;

  /* --- stimulus -> gap -> next step -------------------------------- */
  useEffect(() => {
    if (finishedRef.current) return;
    if (!step) return;

    if (phase === 'stimulus') {
      stepStartRef.current = performance.now();
      pressedRef.current = { pos: false, num: false };
      latencyRef.current = null;
      setPressed({ pos: false, num: false });
      setFeedback(null);

      const timer = window.setTimeout(() => {
        const current = pressedRef.current;
        const anyPressed = current.pos || current.num;
        responsesRef.current[stepIndex] = {
          posPressed: current.pos,
          numPressed: current.num,
          latencyMs: anyPressed ? latencyRef.current : null,
        };

        const posExpected = isPositionMatch(plan, stepIndex);
        const numExpected = isNumberMatch(plan, stepIndex);
        if (stepIndex >= plan.n) {
          setFeedback({
            posExpected,
            numExpected,
            posOk: current.pos === posExpected,
            numOk: current.num === numExpected,
            dual: posExpected && numExpected && current.pos && current.num,
          });
        } else {
          setFeedback(null);
        }
        setPhase('gap');
      }, N_BACK_STIMULUS_MS);

      return () => window.clearTimeout(timer);
    }

    // Blank gap: dim/clear cell + digit for N_BACK_GAP_MS before advancing.
    const timer = window.setTimeout(() => {
      const nextIndex = stepIndex + 1;
      if (nextIndex >= plan.trialCount) {
        if (finishedRef.current) return;
        finishedRef.current = true;

        const evaluation = evaluateDualNBack({ plan, responses: responsesRef.current });
        const latencies = evaluation.trials
          .map((trial) => trial.latencyMs)
          .filter((value): value is number => value !== null && value >= 0);

        onCompleteRef.current({
          records: dualNBackTrialRecords(evaluation),
          score: Math.round(evaluation.balancedAccuracy * 100),
          accuracy: evaluation.balancedAccuracy,
          accuracyLabel: 'Match Score (F1)',
          avgLatencyMs: evaluation.avgLatencyMs,
          medianLatencyMs: medianOf(latencies),
          latencySampleCount: latencies.length,
          details: <DualNBackReview evaluation={evaluation} />,
        });
        return;
      }

      setStepIndex(nextIndex);
      setPhase('stimulus');
    }, N_BACK_GAP_MS);

    return () => window.clearTimeout(timer);
  }, [phase, stepIndex, plan, step]);

  /* --- user responses ---------------------------------------------- */
  const press = useCallback(
    (kind: 'pos' | 'num') => {
      if (phase !== 'stimulus') return;
      if (stepIndex < plan.n) return;

      const nextValue = !pressedRef.current[kind];
      if (latencyRef.current === null) {
        latencyRef.current = Math.max(0, performance.now() - stepStartRef.current);
      }
      const nextState: ToggleState = { ...pressedRef.current, [kind]: nextValue };
      pressedRef.current = nextState;
      setPressed(nextState);

      // Immediate feedback only on activation (not when toggling off).
      if (nextValue) {
        const expected =
          kind === 'pos' ? isPositionMatch(plan, stepIndex) : isNumberMatch(plan, stepIndex);
        if (soundEnabled) {
          if (expected) playCorrectChime();
          else playIncorrectChime();
        }
        if (hapticsEnabled) {
          if (expected) vibrateSuccess();
          else vibrateError();
        }
      }
    },
    [phase, stepIndex, plan, soundEnabled, hapticsEnabled],
  );

  /* --- desktop keyboard: A/← position, L/→ number ------------------ */
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat) return;
      if (event.key === 'ArrowLeft' || event.key.toLowerCase() === 'a') {
        event.preventDefault();
        press('pos');
      } else if (event.key === 'ArrowRight' || event.key.toLowerCase() === 'l') {
        event.preventDefault();
        press('num');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [press]);

  return (
    <DualNBackStage
      trialNumber={stepIndex + 1}
      trialCount={plan.trialCount}
      n={plan.n}
      warmUp={warmUp}
      phase={phase}
      position={step ? step.position : 0}
      digit={step ? step.digit : 1}
      pressed={pressed}
      feedback={feedback}
      reduceMotion={reduceMotion}
      onPosition={() => press('pos')}
      onNumber={() => press('num')}
    />
  );
}

export default DualNBackBoard;
