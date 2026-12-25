/**
 * G06 — Stroop Challenge board.
 *
 * Two sub-types, both from the registry:
 *   `color_word_conflict` -> the written word is a decoy; the INK colour is
 *                             always the answer. A banner reminds the player
 *                             without ever naming the ink colour.
 *   `selective_probe`     -> a row of colour tokens; only the highlighted
 *                             centre token matters.
 *
 * The engine's `createStroopSessionPlan({ subType })` receives the exact
 * selected sub-type, and grading goes exclusively through the pure
 * `evaluateStroop()` (which itself delegates to `correctAnswerForTrial`).
 *
 * The colour-blind toggle is a local UI preference: it adds shape badges to
 * the four answer choices (every sub-type) and cue glyphs to selective-probe
 * tokens (where the engine's cue policy supports them). Pure Stroop ink stays
 * unlabelled so the word–ink conflict is preserved.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  STROOP_COLOR_IDS,
  STROOP_CUE_FOR_COLOR,
  STROOP_PALETTE,
  correctAnswerForTrial,
  createStroopSessionPlan,
  cueAccessibilityForSubType,
  evaluateStroop,
  medianOf,
  stroopTrialRecords,
} from '../../domain/waveB';
import type {
  StroopColorId,
  StroopCueSymbol,
  StroopEvaluation,
  StroopResponse,
  StroopSessionPlan,
  StroopSubType,
  StroopTrial,
} from '../../domain/waveB';
import { Toggle } from '../ui';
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

/** How long the ✓/✗ feedback stays before the next trial appears. */
export const STROOP_FEEDBACK_MS = 450;

/** Key caps 1–4 mapped to palette order. */
export const STROOP_CHOICE_KEYS = ['1', '2', '3', '4'] as const;

/** Shape glyph rendered for each colour-blind cue symbol. */
export const STROOP_CUE_GLYPHS: Readonly<Record<StroopCueSymbol, string>> = {
  triangle: '▲',
  circle: '●',
  square: '■',
  star: '★',
} as const;

/** Visual order of the four answer choices. */
export const STROOP_CHOICES: readonly StroopColorId[] = STROOP_COLOR_IDS;

/**
 * Theme-calibrated display classes for the Stroop stimulus word so every ink
 * clears WCAG AA (>= 4.5:1) against both Light (`#FFFFFF`) and Dark (`#0E151B`).
 */
const STROOP_WORD_COLOR_CLASS: Readonly<Record<StroopColorId, string>> = {
  red: 'text-red-600 dark:text-[#F87171]',
  blue: 'text-blue-600 dark:text-[#60A5FA]',
  green: 'text-green-700 dark:text-[#4ADE80]',
  yellow: 'text-yellow-700 dark:text-[#FACC15]',
};

function colorLabel(id: StroopColorId): string {
  return STROOP_PALETTE[id].label;
}

/* ------------------------------------------------------------------ */
/* Presentational pieces                                               */
/* ------------------------------------------------------------------ */

export interface StroopFeedbackState {
  readonly correct: boolean;
  readonly submitted: StroopColorId;
  readonly correctAnswer: StroopColorId;
}

export interface StroopStageProps {
  readonly trial: StroopTrial;
  readonly trialNumber: number;
  readonly trialCount: number;
  readonly colorBlindMode: boolean;
  readonly selected: StroopColorId | null;
  readonly feedback: StroopFeedbackState | null;
  readonly reduceMotion: boolean;
  readonly onToggleColorBlind: (next: boolean) => void;
  readonly onChoose: (color: StroopColorId) => void;
}

function CueGlyph({ symbol, className = '' }: { readonly symbol: StroopCueSymbol; readonly className?: string }) {
  return (
    <span aria-hidden="true" className={className}>
      {STROOP_CUE_GLYPHS[symbol]}
    </span>
  );
}

/** Pure render layer — server-renderable with explicit state. */
export function StroopStage({
  trial,
  trialNumber,
  trialCount,
  colorBlindMode,
  selected,
  feedback,
  reduceMotion,
  onToggleColorBlind,
  onChoose,
}: StroopStageProps) {
  const answered = feedback !== null;
  const isConflict = trial.kind === 'color_word_conflict';

  return (
    <div className="space-y-4">
      {/* HUD */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-mono text-sm font-bold tabular-nums text-text-primary">
          Trial {trialNumber} / {trialCount}
        </span>
        <span className="rounded-full border border-subtle bg-elevated px-3 py-1 text-xs font-semibold text-category-attention">
          {isConflict ? 'Color Word Conflict' : 'Selective Probe'}
        </span>
      </div>

      {/* Prompt banner — never names the stimulus ink colour. */}
      <div
        role="note"
        className="rounded-card border border-category-attention/40 bg-elevated px-3 py-2 text-center text-sm font-semibold text-text-primary"
      >
        {isConflict
          ? 'Tap the INK color, not the word'
          : 'Tap the colour of the highlighted centre token'}
      </div>

      {/* Stimulus — dual-theme surface with WCAG AA calibrated Stroop ink classes. */}
      <div className="flex min-h-[168px] flex-col items-center justify-center gap-3 rounded-card border border-subtle bg-surface px-3 py-5">
        {isConflict ? (
          <>
            <span
              data-testid="stroop-word"
              data-congruent={trial.congruent ? 'true' : 'false'}
              className={`select-none text-5xl font-bold tracking-wider sm:text-6xl ${STROOP_WORD_COLOR_CLASS[trial.inkColor]}`}
            >
              {STROOP_PALETTE[trial.word].word}
            </span>
            <span className="text-xs text-text-secondary">Which colour is the ink?</span>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-center gap-1.5" data-testid="stroop-tokens">
              {trial.tokens.map((token) => {
                const isTarget = token.position === trial.targetIndex;
                const tokenCue = token.cue ?? (colorBlindMode ? STROOP_CUE_FOR_COLOR[token.color] : null);
                return (
                  <div key={token.position} className="flex flex-col items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={`text-xs font-bold ${isTarget ? 'text-brand-lime' : 'opacity-0'}`}
                    >
                      ▾
                    </span>
                    <div
                      data-token={token.position}
                      data-target={isTarget ? 'true' : 'false'}
                      className={`flex h-10 w-10 items-center justify-center rounded-key border-2 ${
                        isTarget
                          ? 'border-brand-lime ring-2 ring-brand-lime/60'
                          : 'border-strong opacity-70'
                      }`}
                      style={{ backgroundColor: STROOP_PALETTE[token.color].hex }}
                    >
                      {colorBlindMode && tokenCue ? (
                        <span className="text-base font-bold leading-none text-ink">
                          {STROOP_CUE_GLYPHS[tokenCue]}
                        </span>
                      ) : null}
                    </div>
                    {isTarget ? (
                      <span className="text-[10px] font-bold uppercase tracking-wide text-brand-lime">
                        Target
                      </span>
                    ) : (
                      <span className="text-[10px] opacity-0">·</span>
                    )}
                  </div>
                );
              })}
            </div>
            <span className="text-xs text-text-secondary">
              Ignore every token except the one marked Target.
            </span>
          </>
        )}
      </div>

      {/* Feedback */}
      <div className="flex min-h-6 items-center justify-center text-sm font-semibold">
        {feedback ? (
          <span
            role="status"
            className={feedback.correct ? 'text-brand-lime' : 'text-status-error'}
          >
            {feedback.correct
              ? `✓ Correct — ${colorLabel(feedback.correctAnswer)}`
              : `✗ Not quite — the ${isConflict ? 'ink' : 'target'} was ${colorLabel(feedback.correctAnswer)}`}
          </span>
        ) : null}
      </div>

      {/* Answer choices — 2×2 on mobile, 4 across from sm (600px), >= 64px tall */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {STROOP_CHOICES.map((id, index) => {
          const token = STROOP_PALETTE[id];
          const isCorrectChoice = answered && feedback?.correctAnswer === id;
          const isWrongChoice = answered && selected === id && !isCorrectChoice;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChoose(id)}
              disabled={answered}
              data-color={id}
              aria-label={`${token.label}${
                colorBlindMode ? ` (${token.cueSymbol} ${STROOP_CUE_GLYPHS[token.cueSymbol]})` : ''
              } — key ${STROOP_CHOICE_KEYS[index]}`}
              className={`flex min-h-16 flex-col items-center justify-center gap-1 rounded-card border px-2 py-3 text-sm font-bold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed ${
                isCorrectChoice
                  ? 'border-brand-lime bg-brand-lime text-ink'
                  : isWrongChoice
                    ? 'border-status-error bg-status-error/15 text-status-error'
                    : answered
                      ? 'border-subtle bg-elevated text-text-secondary opacity-50'
                      : 'border-subtle bg-elevated text-text-primary hover:bg-keypad'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-4 w-4 rounded-full border border-strong"
                  style={{ backgroundColor: token.hex }}
                />
                <span>{token.label}</span>
              </span>
              {colorBlindMode ? (
                <span className="flex items-center gap-1 text-xs font-semibold opacity-90">
                  <CueGlyph symbol={token.cueSymbol} />
                  <span>{token.cueSymbol}</span>
                </span>
              ) : null}
              <span className="flex items-center gap-1 text-xs font-normal opacity-80">
                {isCorrectChoice ? '✓' : isWrongChoice ? '✗' : null}
                <kbd className="hidden font-mono [@media(hover:hover)_and_(pointer:fine)]:inline-flex">
                  {STROOP_CHOICE_KEYS[index]}
                </kbd>
              </span>
            </button>
          );
        })}
      </div>

      {/* Colour-blind toggle */}
      <div className="rounded-card border border-subtle bg-elevated px-3">
        <Toggle
          checked={colorBlindMode}
          onChange={onToggleColorBlind}
          label="Color-blind mode"
          description="Adds shape badges to the colour choices"
        />
        {colorBlindMode ? (
          <p className="pb-2 text-xs text-text-tertiary">
            {cueAccessibilityForSubType(
              trial.kind === 'selective_probe' ? 'selective_probe' : 'color_word_conflict',
            ).enabled
              ? 'Cue glyphs appear on the tokens and the answer choices.'
              : 'Shape badges appear on the answer choices only — the ink itself stays unlabelled so the word–ink conflict remains.'}
          </p>
        ) : null}
      </div>

      {/* Optional reduced-motion-only hint (keeps `reduceMotion` meaningful). */}
      {reduceMotion ? (
        <p className="text-center text-[10px] text-text-tertiary">Reduced motion — instant feedback</p>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

function StatRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-text-tertiary">{label}</dt>
      <dd className="font-mono font-semibold tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}

function AccuracyCard({
  title,
  trials,
  accuracy,
}: {
  readonly title: string;
  readonly trials: number;
  readonly accuracy: number;
}) {
  return (
    <div className="rounded-card border border-subtle bg-elevated p-3">
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
        {title}
      </h4>
      <div className="font-mono text-2xl font-bold tabular-nums text-text-primary">
        {trials === 0 ? '—' : `${Math.round(accuracy * 100)}%`}
      </div>
      <div className="mt-1 text-[11px] text-text-tertiary">
        {trials === 0 ? 'Not applicable to this mode' : `${trials} trials`}
      </div>
    </div>
  );
}

export function StroopReview({ evaluation }: { readonly evaluation: StroopEvaluation }) {
  const isConflict = evaluation.subType === 'color_word_conflict';

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <AccuracyCard
          title="Congruent"
          trials={evaluation.congruent.trials}
          accuracy={evaluation.congruent.accuracy}
        />
        <AccuracyCard
          title="Incongruent"
          trials={evaluation.incongruent.trials}
          accuracy={evaluation.incongruent.accuracy}
        />
      </div>

      <div className="rounded-card border border-subtle bg-elevated px-3 py-2 text-xs">
        <dl className="space-y-1">
          <StatRow
            label="Stroop Interference Cost"
            value={isConflict ? `${Math.round(evaluation.interferenceCostMs)} ms` : '—'}
          />
          <StatRow
            label="Total accuracy"
            value={`${Math.round(evaluation.total.accuracy * 100)}% (${evaluation.total.correct}/${evaluation.total.trials})`}
          />
          <StatRow
            label="Avg latency"
            value={`${Math.round(evaluation.total.avgLatencyMs)} ms`}
          />
        </dl>
        {!isConflict ? (
          <p className="mt-2 text-[11px] text-text-tertiary">
            Interference cost compares incongruent vs congruent colour-word trials, so it is not
            defined for selective probes.
          </p>
        ) : null}
      </div>

      {evaluation.readTheWordCount > 0 ? (
        <p
          data-testid="read-the-word-note"
          className="rounded-key border border-status-streak/40 bg-status-streak/10 px-3 py-2 text-xs text-text-secondary"
        >
          <span className="font-semibold text-status-streak">Read the word × {evaluation.readTheWordCount}</span>{' '}
          — on {evaluation.readTheWordCount}{' '}
          {evaluation.readTheWordCount === 1 ? 'conflict trial' : 'conflict trials'} you tapped the
          written word instead of the colour it was printed in.
        </p>
      ) : null}

      <details className="rounded-card border border-subtle bg-elevated p-3">
        <summary className="cursor-pointer text-sm font-semibold text-text-primary">
          Review trials ({evaluation.trials.length})
        </summary>
        <ol className="mt-3 space-y-1.5">
          {evaluation.trials.map((review) => (
            <li
              key={review.index}
              data-correct={review.correct ? 'true' : 'false'}
              data-read-word={review.readTheWord ? 'true' : 'false'}
              className={`grid grid-cols-[auto_1fr_auto] items-center gap-2 rounded-key px-2 py-1.5 text-xs ${
                review.correct
                  ? 'bg-card'
                  : 'border border-status-error/40 bg-status-error/10'
              }`}
            >
              <span className="font-mono tabular-nums text-text-tertiary">
                #{review.index + 1}
              </span>
              <span className="min-w-0 text-text-secondary">
                {review.trial.kind === 'color_word_conflict'
                  ? `${STROOP_PALETTE[review.trial.word].word} in ${colorLabel(review.trial.inkColor)} ink`
                  : `Target: ${colorLabel(review.correctAnswer)}`}
                {review.readTheWord ? (
                  <span className="ml-1.5 rounded-full bg-status-error/20 px-1.5 py-0.5 text-[10px] font-bold text-status-error">
                    read the word
                  </span>
                ) : null}
                <span className="block text-[11px] text-text-tertiary">
                  Answer: {colorLabel(review.correctAnswer)}
                  {review.submitted !== null ? ` · You: ${colorLabel(review.submitted)}` : ' · You: —'}
                </span>
              </span>
              <span className="flex flex-col items-end gap-0.5">
                <span
                  className={`font-bold ${
                    review.correct ? 'text-brand-lime' : 'text-status-error'
                  }`}
                >
                  {review.correct ? '✓' : '✗'}
                </span>
                <span className="font-mono tabular-nums text-text-tertiary">
                  {review.latencyMs === null ? '—' : `${Math.round(review.latencyMs)}ms`}
                </span>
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

export function StroopBoard({
  seed,
  level,
  subType,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  // Pass the exact selected sub-type to the engine.
  const stroopSubType: StroopSubType =
    subType === 'selective_probe' ? 'selective_probe' : 'color_word_conflict';

  const [plan] = useState<StroopSessionPlan>(() =>
    createStroopSessionPlan({ seed, level, subType: stroopSubType }),
  );
  const [trialIndex, setTrialIndex] = useState(0);
  const [colorBlindMode, setColorBlindMode] = useState(false);
  const [selected, setSelected] = useState<StroopColorId | null>(null);
  const [feedback, setFeedback] = useState<StroopFeedbackState | null>(null);

  const responsesRef = useRef<StroopResponse[]>(
    Array.from({ length: plan.trialCount }, () => ({ answer: null, latencyMs: null })),
  );
  const trialStartRef = useRef(0);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const trial = plan.trials[trialIndex];

  /* --- trial onset clock (only set once a trial is actually showing) -- */
  useEffect(() => {
    if (feedback === null) trialStartRef.current = performance.now();
  }, [trialIndex, feedback]);

  /* --- user answer ---------------------------------------------------- */
  const choose = useCallback(
    (color: StroopColorId) => {
      if (feedback !== null) return;
      const current = plan.trials[trialIndex];
      if (!current) return;

      const latencyMs = Math.max(0, performance.now() - trialStartRef.current);
      const expected = correctAnswerForTrial(current);
      const correct = color === expected;

      responsesRef.current[trialIndex] = { answer: color, latencyMs };
      setSelected(color);
      setFeedback({ correct, submitted: color, correctAnswer: expected });

      if (soundEnabled) {
        if (correct) playCorrectChime();
        else playIncorrectChime();
      }
      if (hapticsEnabled) {
        if (correct) vibrateSuccess();
        else vibrateError();
      }
    },
    [feedback, hapticsEnabled, plan.trials, soundEnabled, trialIndex],
  );

  /* --- feedback -> next trial / completion ---------------------------- */
  useEffect(() => {
    if (feedback === null) return undefined;

    const timer = window.setTimeout(() => {
      if (trialIndex + 1 >= plan.trialCount) {
        if (finishedRef.current) return;
        finishedRef.current = true;

        const evaluation = evaluateStroop({ plan, responses: responsesRef.current });
        const latencies = evaluation.trials
          .map((review) => review.latencyMs)
          .filter((value): value is number => value !== null && value >= 0);

        onCompleteRef.current({
          records: stroopTrialRecords(evaluation),
          score: Math.round(evaluation.total.accuracy * 100),
          accuracy: evaluation.total.accuracy,
          avgLatencyMs: evaluation.total.avgLatencyMs,
          medianLatencyMs: medianOf(latencies),
          details: <StroopReview evaluation={evaluation} />,
        });
        return;
      }

      setTrialIndex((index) => index + 1);
      setSelected(null);
      setFeedback(null);
    }, STROOP_FEEDBACK_MS);

    return () => window.clearTimeout(timer);
  }, [feedback, plan, trialIndex]);

  /* --- desktop keyboard: 1–4 ----------------------------------------- */
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const slot = STROOP_CHOICE_KEYS.indexOf(event.key as (typeof STROOP_CHOICE_KEYS)[number]);
      if (slot < 0) return;
      const color = STROOP_COLOR_IDS[slot];
      if (!color) return;
      event.preventDefault();
      choose(color);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [choose]);

  if (!trial) return null;

  return (
    <StroopStage
      trial={trial}
      trialNumber={trialIndex + 1}
      trialCount={plan.trialCount}
      colorBlindMode={colorBlindMode}
      selected={selected}
      feedback={feedback}
      reduceMotion={reduceMotion}
      onToggleColorBlind={setColorBlindMode}
      onChoose={choose}
    />
  );
}

export default StroopBoard;
