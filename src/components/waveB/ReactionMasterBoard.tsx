/**
 * G07 — Reaction Master board.
 *
 * A full-focus touch zone driven entirely by the pure `reactionReducer`.
 * Timestamps are explicit `nowMs` offsets from the moment START was pressed;
 * nothing in the domain layer reads a clock.
 *
 * Input uses `pointerdown` (never `click`) so a reaction is never delayed by
 * the browser's click synthesis. A small ref guard drops duplicate synthetic
 * pointer events from the same pointer id, and desktop Space/Enter both call
 * `preventDefault()` so the page never scrolls or re-triggers a focused button.
 *
 * Every phase is distinguishable without colour: WAITING shows a calm ring and
 * "Wait for target…", Go is a lime CIRCLE with "TAP!", No-Go is a red OCTAGON
 * with an X and "HOLD!", and feedback pairs ✓ / ✗ glyphs with explicit text.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

import {
  ANTICIPATION_FLOOR_MS,
  createReactionPlan,
  createReactionState,
  reactionReducer,
  reactionTrialRecords,
  summarizeReaction,
} from '../../domain/waveB';
import type {
  ReactionAction,
  ReactionEvent,
  ReactionPhase,
  ReactionSessionPlan,
  ReactionState,
  ReactionSubType,
  StimulusKind,
} from '../../domain/waveB';
import {
  playCorrectChime,
  playIncorrectChime,
  vibrateError,
  vibrateSuccess,
} from '../../utils/feedback';
import { BoltIcon, HandStopIcon } from '../icons';
import type { WaveBBoardProps } from './boardTypes';

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

/** How long the FEEDBACK card stays up before ADVANCE. */
export const REACTION_FEEDBACK_MS = 750;

/** Octagon geometry for the No-Go target (a distinct shape, not just hue). */
const OCTAGON_CLIP = 'polygon(30% 0%, 70% 0%, 100% 30%, 100% 70%, 70% 100%, 30% 100%, 0% 70%, 0% 30%)';

/* ------------------------------------------------------------------ */
/* Presentation helpers                                                */
/* ------------------------------------------------------------------ */

/** Short human badge for a resolved reaction event. */
export function reactionFeedbackBadge(event: ReactionEvent): string {
  switch (event.kind) {
    case 'valid_hit':
      return 'Valid hit';
    case 'anticipatory':
      return `Anticipatory <${ANTICIPATION_FLOOR_MS}ms`;
    case 'commission_error':
      return 'Commission Error';
    case 'false_start':
      return 'False Start';
    case 'miss':
      return 'Missed';
    case 'withheld':
      return 'Withheld — nice!';
  }
}

export function reactionEventIsSuccess(event: ReactionEvent): boolean {
  return event.kind === 'valid_hit' || event.kind === 'withheld';
}

export function reactionEventGlyph(event: ReactionEvent): string {
  return reactionEventIsSuccess(event) ? '✓' : '✗';
}

/* ------------------------------------------------------------------ */
/* Pure stage                                                          */
/* ------------------------------------------------------------------ */

export interface ReactionStageProps {
  readonly phase: ReactionPhase;
  readonly trialNumber: number;
  readonly trialCount: number;
  readonly stimulusKind: StimulusKind | null;
  readonly feedbackEvent: ReactionEvent | null;
  readonly subTypeLabel?: string;
  readonly reduceMotion: boolean;
  readonly onStart: () => void;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
}

const ZONE_BASE =
  'relative flex min-h-60 w-full touch-none select-none flex-col items-center justify-center gap-4 rounded-card border-2 px-4 py-8 text-center sm:min-h-[360px]';

/** Pure render layer — server-renderable with explicit state. */
export function ReactionMasterStage({
  phase,
  trialNumber,
  trialCount,
  stimulusKind,
  feedbackEvent,
  subTypeLabel,
  reduceMotion,
  onStart,
  onPointerDown,
}: ReactionStageProps) {
  const active = phase === 'WAITING' || phase === 'STIMULUS';

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-3">
      {/* HUD — hidden before the session starts. */}
      {phase !== 'IDLE' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-mono text-sm font-bold tabular-nums text-text-primary">
            Trial {Math.min(trialNumber, trialCount)} / {trialCount}
          </span>
          {subTypeLabel ? (
            <span className="rounded-full border border-subtle bg-elevated px-3 py-1 text-xs font-semibold text-category-speed">
              {subTypeLabel}
            </span>
          ) : null}
        </div>
      ) : null}

      <div
        data-testid="reaction-zone"
        data-phase={phase}
        data-stimulus-kind={stimulusKind ?? 'none'}
        onPointerDown={active ? onPointerDown : undefined}
        role={active ? 'button' : undefined}
        tabIndex={active ? 0 : undefined}
        aria-label={
          phase === 'WAITING'
            ? 'Waiting for target — do not tap yet'
            : phase === 'STIMULUS' && stimulusKind === 'nogo'
              ? 'No-Go target — HOLD! Do not tap'
              : phase === 'STIMULUS'
                ? 'Go target — TAP!'
                : undefined
        }
        className={`${ZONE_BASE} ${
          phase === 'WAITING'
            ? 'cursor-pointer border-subtle bg-card'
            : phase === 'STIMULUS' && stimulusKind === 'nogo'
              ? 'cursor-pointer border-status-error bg-status-error/15'
              : phase === 'STIMULUS'
                ? 'cursor-pointer border-brand-lime bg-brand-lime/10'
                : phase === 'FEEDBACK'
                  ? feedbackEvent && reactionEventIsSuccess(feedbackEvent)
                    ? 'border-brand-lime/50 bg-card'
                    : 'border-status-error/50 bg-card'
                  : 'border-subtle bg-card'
        }`}
      >
        {/* ---------------------------- IDLE ---------------------------- */}
        {phase === 'IDLE' ? (
          <>
            <span
              aria-hidden="true"
              className="flex h-16 w-16 items-center justify-center rounded-full border-2 border-subtle bg-surface-2 text-category-speed"
            >
              <BoltIcon className="h-8 w-8" />
            </span>
            <div className="space-y-1">
              <h3 className="text-lg font-bold text-text-primary">Reaction Master</h3>
              <p className="text-sm text-text-secondary">
                Tap the moment the lime circle appears. On Go / No-Go trials, hold
                completely still on the red octagon.
              </p>
            </div>
            <p className="text-xs text-text-muted">
              Tap the zone
              <span className="hidden [@media(hover:hover)_and_(pointer:fine)]:inline">
                {' '}or press Space / Enter
              </span>
              .
            </p>
            <button
              type="button"
              onClick={onStart}
              aria-label="Start reaction session"
              className="inline-flex min-h-14 w-full max-w-[280px] items-center justify-center rounded-card bg-brand-lime px-6 text-base font-bold text-ink transition-colors hover:bg-brand-lime-bright focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
            >
              Start
            </button>
          </>
        ) : null}

        {/* --------------------------- WAITING -------------------------- */}
        {phase === 'WAITING' ? (
          <>
            <span
              data-testid="reaction-hand-icon"
              aria-hidden="true"
              className={`flex h-28 w-28 items-center justify-center rounded-full border-4 border-dashed border-subtle bg-surface-2 text-text-secondary ${
                reduceMotion ? '' : 'animate-pulse'
              }`}
            >
              <HandStopIcon className="h-12 w-12" />
            </span>
            <div className="space-y-1">
              <p className="text-xl font-bold text-text-primary">Wait for target…</p>
              <p className="text-sm text-text-secondary">
                Hold still. Tap only when the target appears.
              </p>
            </div>
          </>
        ) : null}

        {/* ---------------------- STIMULUS — GO ------------------------- */}
        {phase === 'STIMULUS' && stimulusKind !== 'nogo' ? (
          <>
            <span
              data-testid="reaction-go-target"
              className="flex h-48 w-48 flex-col items-center justify-center gap-1 rounded-full bg-brand-lime text-ink"
            >
              <span aria-hidden="true" className="text-4xl leading-none">
                ●
              </span>
              <span className="text-4xl font-black leading-none tracking-wide">TAP!</span>
            </span>
            <p className="text-sm font-semibold text-brand-lime">Go — tap now</p>
          </>
        ) : null}

        {/* --------------------- STIMULUS — NO-GO ----------------------- */}
        {phase === 'STIMULUS' && stimulusKind === 'nogo' ? (
          <>
            <span
              data-testid="reaction-nogo-target"
              style={{ clipPath: OCTAGON_CLIP }}
              className="flex h-48 w-48 flex-col items-center justify-center gap-1 bg-status-error text-on-accent"
            >
              <span aria-hidden="true" className="text-4xl leading-none">
                ✕
              </span>
              <span className="text-4xl font-black leading-none tracking-wide">HOLD!</span>
            </span>
            <p className="text-sm font-semibold text-status-error">No-Go — do not tap</p>
          </>
        ) : null}

        {/* -------------------------- FEEDBACK -------------------------- */}
        {phase === 'FEEDBACK' && feedbackEvent ? (
          <div
            data-testid="reaction-feedback"
            data-event-kind={feedbackEvent.kind}
            role="status"
            className="flex flex-col items-center gap-2"
          >
            <span
              aria-hidden="true"
              className={`text-5xl font-black leading-none ${
                reactionEventIsSuccess(feedbackEvent) ? 'text-brand-lime' : 'text-status-error'
              }`}
            >
              {reactionEventGlyph(feedbackEvent)}
            </span>
            {feedbackEvent.latencyMs !== null ? (
              <span className="font-mono text-4xl font-black tabular-nums text-text-primary">
                {Math.round(feedbackEvent.latencyMs)} ms
              </span>
            ) : null}
            <span
              className={`text-base font-bold ${
                reactionEventIsSuccess(feedbackEvent) ? 'text-brand-lime' : 'text-status-error'
              }`}
            >
              {reactionFeedbackBadge(feedbackEvent)}
            </span>
          </div>
        ) : null}

        {/* -------------------------- COMPLETE -------------------------- */}
        {phase === 'COMPLETE' ? (
          <p role="status" className="text-sm font-semibold text-text-primary">
            ✓ Session complete — calculating results…
          </p>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

function TimelineBar({ event }: { readonly event: TimelineEvent }) {
  const success = reactionEventIsSuccess(event);
  const isSlowError = event.kind === 'false_start' || event.kind === 'miss';
  const barClass = success
    ? 'bg-brand-lime'
    : isSlowError
      ? 'bg-status-streak'
      : 'bg-status-error';
  return (
    <li
      data-kind={event.kind}
      className="grid grid-cols-[auto_1fr_auto] items-center gap-2 text-xs"
    >
      <span className="font-mono tabular-nums text-text-tertiary">
        #{event.trialIndex + 1}
      </span>
      <div className="h-3 overflow-hidden rounded-full bg-elevated" aria-hidden="true">
        <div
          className={`h-full rounded-full ${barClass}`}
          style={{ width: `${Math.max(4, Math.min(100, event.barPercent))}%` }}
        />
      </div>
      <span className="flex min-w-[96px] items-center justify-end gap-1 font-mono tabular-nums text-text-secondary">
        <span className={success ? 'text-brand-lime' : 'text-status-error'}>
          {reactionEventGlyph(event)}
        </span>
        {event.latencyMs !== null
          ? `${Math.round(event.latencyMs)} ms`
          : reactionFeedbackBadge(event)}
      </span>
    </li>
  );
}

type TimelineEvent = ReactionEvent & { readonly barPercent: number };

function buildTimeline(events: readonly ReactionEvent[]): readonly TimelineEvent[] {
  const maxLatency = events.reduce(
    (max, event) => Math.max(max, event.latencyMs ?? 0),
    0,
  );
  const denom = maxLatency > 0 ? maxLatency : 1;
  return events.map((event) => ({
    ...event,
    barPercent: event.latencyMs === null ? 0 : (event.latencyMs / denom) * 100,
  }));
}

function ReviewStat({
  label,
  value,
  tone = 'default',
}: {
  readonly label: string;
  readonly value: string;
  readonly tone?: 'default' | 'good' | 'bad';
}) {
  const toneClass =
    tone === 'good' ? 'text-brand-lime' : tone === 'bad' ? 'text-status-error' : 'text-text-primary';
  return (
    <div className="rounded-key bg-elevated px-3 py-2">
      <dt className="text-[11px] text-text-tertiary">{label}</dt>
      <dd className={`font-mono text-base font-bold tabular-nums ${toneClass}`}>{value}</dd>
    </div>
  );
}

export function ReactionReview({ state }: { readonly state: ReactionState }) {
  const summary = summarizeReaction(state);
  const timeline = buildTimeline(state.events);

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <ReviewStat
          label="Median latency"
          value={summary.validLatenciesMs.length === 0 ? '—' : `${Math.round(summary.medianLatencyMs)} ms`}
        />
        <ReviewStat
          label="Mean latency"
          value={summary.validLatenciesMs.length === 0 ? '—' : `${Math.round(summary.meanLatencyMs)} ms`}
        />
        <ReviewStat
          label="Best latency"
          value={summary.bestLatencyMs === 0 ? '—' : `${Math.round(summary.bestLatencyMs)} ms`}
          tone="good"
        />
        <ReviewStat label="Accuracy" value={`${Math.round(summary.accuracy * 100)}%`} />
        <ReviewStat
          label="False starts"
          value={String(summary.falseStarts)}
          tone={summary.falseStarts > 0 ? 'bad' : 'default'}
        />
        <ReviewStat
          label="Commission errors"
          value={String(summary.commissionErrors)}
          tone={summary.commissionErrors > 0 ? 'bad' : 'default'}
        />
        <ReviewStat
          label="Anticipatory (<80ms)"
          value={String(summary.anticipations)}
          tone={summary.anticipations > 0 ? 'bad' : 'default'}
        />
        <ReviewStat label="Missed" value={String(summary.misses)} />
        <ReviewStat label="Withheld" value={String(summary.withheld)} tone="good" />
      </dl>

      <div className="rounded-card border border-subtle bg-elevated p-3">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
          Trial timeline
        </h4>
        {timeline.length === 0 ? (
          <p className="text-xs text-text-tertiary">No resolved trials.</p>
        ) : (
          <ol data-testid="reaction-timeline" className="space-y-1.5">
            {timeline.map((event) => (
              <TimelineBar key={event.trialIndex} event={event} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Interactive board                                                   */
/* ------------------------------------------------------------------ */

export function ReactionMasterBoard({
  seed,
  level,
  subType,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  // Pass the exact selected sub-type to the engine.
  const reactionSubType: ReactionSubType =
    subType === 'choice_reaction' ? 'choice_reaction' : 'simple_reaction';

  const [plan] = useState<ReactionSessionPlan>(() =>
    createReactionPlan({ seed, level, subType: reactionSubType }),
  );
  const [state, setState] = useState<ReactionState>(() => createReactionState(plan));

  const sessionStartRef = useRef(0);
  const sessionStartedRef = useRef(false);
  const lastPointerRef = useRef<{ pointerId: number; timeStamp: number } | null>(null);
  const lastFeedbackKeyRef = useRef<string | null>(null);
  const completedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  /** Current offset from the shared session start. Only called from handlers/effects. */
  const now = useCallback((): number => {
    if (!sessionStartedRef.current) return 0;
    return Math.max(0, performance.now() - sessionStartRef.current);
  }, []);

  /** Feed an action to the pure reducer with an explicit `nowMs`. */
  const applyAction = useCallback((action: ReactionAction): void => {
    setState((prev) => {
      const result = reactionReducer(prev, action);
      return result.ok ? result.state : prev;
    });
  }, []);

  const startSession = useCallback((): void => {
    if (sessionStartedRef.current) return;
    sessionStartedRef.current = true;
    sessionStartRef.current = performance.now();
    applyAction({ type: 'START', nowMs: 0 });
  }, [applyAction]);

  const tap = useCallback((): void => {
    if (!sessionStartedRef.current) return;
    applyAction({ type: 'TAP', nowMs: now() });
  }, [applyAction, now]);

  /* --- timer per live phase: WAITING -> SHOW_STIMULUS, STIMULUS -> TIMEOUT,
         FEEDBACK -> ADVANCE ------------------------------------------ */
  useEffect(() => {
    if (
      state.phase !== 'WAITING' &&
      state.phase !== 'STIMULUS' &&
      state.phase !== 'FEEDBACK'
    ) {
      return undefined;
    }

    const trial = plan.trials[state.trialIndex];
    let actionType: 'SHOW_STIMULUS' | 'TIMEOUT' | 'ADVANCE';
    let delayMs: number;

    if (state.phase === 'WAITING') {
      if (!trial) return undefined;
      actionType = 'SHOW_STIMULUS';
      delayMs = Math.max(0, Math.ceil(trial.stimulusAtMs - now())) + 1;
    } else if (state.phase === 'STIMULUS') {
      if (!trial) return undefined;
      actionType = 'TIMEOUT';
      delayMs = Math.max(0, Math.ceil(trial.responseDeadlineMs - now())) + 1;
    } else {
      actionType = 'ADVANCE';
      delayMs = REACTION_FEEDBACK_MS;
    }

    const timer = window.setTimeout(() => {
      if (actionType === 'SHOW_STIMULUS') {
        applyAction({ type: 'SHOW_STIMULUS', nowMs: now() });
      } else if (actionType === 'TIMEOUT') {
        applyAction({ type: 'TIMEOUT', nowMs: now() });
      } else {
        applyAction({ type: 'ADVANCE', nowMs: now() });
      }
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [state.phase, state.trialIndex, plan, applyAction, now]);

  /* --- feedback chime / haptic — only after a trial resolves, never at
         WAITING/STIMULUS onset (audio must not bias reaction latency) -- */
  useEffect(() => {
    if (state.phase !== 'FEEDBACK') return;
    const event = state.events[state.events.length - 1];
    if (!event) return;

    const key = `${event.trialIndex}:${event.kind}`;
    if (lastFeedbackKeyRef.current === key) return;
    lastFeedbackKeyRef.current = key;

    if (reactionEventIsSuccess(event)) {
      if (soundEnabled) playCorrectChime();
      if (hapticsEnabled) vibrateSuccess();
    } else {
      if (soundEnabled) playIncorrectChime();
      if (hapticsEnabled) vibrateError();
    }
  }, [state.phase, state.events, soundEnabled, hapticsEnabled]);

  /* --- completion: hand the engine summary back exactly once -------- */
  useEffect(() => {
    if (state.phase !== 'COMPLETE' || completedRef.current) return;
    completedRef.current = true;

    const summary = summarizeReaction(state);
    onCompleteRef.current({
      records: reactionTrialRecords(state),
      score: Math.round(summary.accuracy * 100),
      accuracy: summary.accuracy,
      avgLatencyMs: summary.meanLatencyMs,
      medianLatencyMs: summary.medianLatencyMs,
      details: <ReactionReview state={state} />,
    });
  }, [state]);

  /* --- pointerdown input (never click) ------------------------------ */
  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      // Primary button / primary touch only.
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (event.isPrimary === false) return;

      // Drop duplicate synthetic pointerdown events from the same pointer.
      const previous = lastPointerRef.current;
      if (
        previous &&
        previous.pointerId === event.pointerId &&
        Math.abs(event.timeStamp - previous.timeStamp) < 35
      ) {
        return;
      }
      lastPointerRef.current = { pointerId: event.pointerId, timeStamp: event.timeStamp };

      event.preventDefault();
      tap();
    },
    [tap],
  );

  /* --- desktop keyboard: Space / Enter ------------------------------ */
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const isSpace = event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space';
      const isEnter = event.key === 'Enter';
      if (!isSpace && !isEnter) return;

      event.preventDefault();
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;

      if (state.phase === 'IDLE') {
        startSession();
      } else if (state.phase === 'WAITING' || state.phase === 'STIMULUS') {
        tap();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [state.phase, startSession, tap]);

  const trial = plan.trials[state.trialIndex];
  const lastEvent =
    state.phase === 'FEEDBACK' && state.events.length > 0
      ? state.events[state.events.length - 1] ?? null
      : null;

  return (
    <ReactionMasterStage
      phase={state.phase}
      trialNumber={state.trialIndex + 1}
      trialCount={plan.trialCount}
      stimulusKind={
        state.phase === 'STIMULUS' && trial ? trial.stimulusKind : null
      }
      feedbackEvent={lastEvent}
      subTypeLabel={reactionSubType === 'choice_reaction' ? 'Choice Reaction' : 'Simple Reaction'}
      reduceMotion={reduceMotion}
      onStart={startSession}
      onPointerDown={handlePointerDown}
    />
  );
}

export default ReactionMasterBoard;
