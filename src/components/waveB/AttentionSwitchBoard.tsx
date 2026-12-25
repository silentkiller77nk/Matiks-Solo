import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

import {
  evaluateAttentionSwitch,
  generateAttentionSwitchTrials,
} from '../../domain/waveC';
import type {
  AttentionRuleId,
  AttentionSwitchEvaluation,
  AttentionSwitchResponse,
  AttentionSwitchSubType,
  AttentionSwitchTrial,
} from '../../domain/waveC';
import { createRng } from '../../domain/prng';
import { medianOf } from '../../domain/waveB/common';
import type { EngineTrialOutcome } from '../../domain/waveB/recordWaveB';
import type { WaveBBoardCompletion, WaveBBoardProps } from './boardTypes';
import {
  playCorrectChime,
  playIncorrectChime,
  vibrateError,
  vibrateSuccess,
} from '../../utils/feedback';

const TRIAL_COUNT = 12;
const FEEDBACK_MS = 500;

const RULE_LABELS: Readonly<Record<AttentionRuleId, string>> = {
  EVEN: 'Even number',
  ODD: 'Odd number',
  PRIME: 'Prime number',
  GREATER_THAN_50: 'Greater than 50',
  LESS_THAN_50: 'Less than 50',
  MULTIPLE_OF_3: 'Multiple of 3',
};

const RULE_GLYPHS: Readonly<Record<AttentionRuleId, string>> = {
  EVEN: 'Ⅱ',
  ODD: 'Ⅲ',
  PRIME: '◇',
  GREATER_THAN_50: '↑',
  LESS_THAN_50: '↓',
  MULTIPLE_OF_3: '×3',
};

function AttentionReview({
  correct,
  total,
  accuracy,
  switchCostMs,
  perseverationErrorCount,
}: {
  readonly correct: number;
  readonly total: number;
  readonly accuracy: number;
  readonly switchCostMs: number | null;
  readonly perseverationErrorCount: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 rounded-card border border-subtle bg-elevated p-3 text-sm">
      <span className="text-text-secondary">Correct</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{correct}/{total}</span>
      <span className="text-text-secondary">Accuracy</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{Math.round(accuracy * 100)}%</span>
      <span className="text-text-secondary">Switch cost</span>
      <span className="text-right font-mono tabular-nums text-text-primary">
        {switchCostMs === null ? '—' : `${Math.round(switchCostMs)} ms`}
      </span>
      <span className="text-text-secondary">Rule carry-over errors</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{perseverationErrorCount}</span>
    </div>
  );
}

function transitionLabel(kind: AttentionSwitchTrial['transitionKind']): {
  readonly glyph: string;
  readonly text: string;
} {
  switch (kind) {
    case 'initial':
      return { glyph: '●', text: 'Initial' };
    case 'stay':
      return { glyph: '↔', text: 'Stay' };
    case 'switch':
      return { glyph: '⇄', text: 'Switch' };
  }
}

export function AttentionSwitchBoard({
  seed,
  level,
  subType,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  if (
    subType !== 'even_prime_switch' &&
    subType !== 'rule_switch' &&
    subType !== 'odd_one_out'
  ) {
    throw new Error(`Attention Switch does not support sub-type ${subType}`);
  }
  const attentionSubType: AttentionSwitchSubType = subType;
  const [trials] = useState<AttentionSwitchTrial[]>(() =>
    generateAttentionSwitchTrials(createRng(seed), level, TRIAL_COUNT, attentionSubType),
  );
  const [started, setStarted] = useState(false);
  const [trialIndex, setTrialIndex] = useState(0);
  const [responses, setResponses] = useState<
    AttentionSwitchResponse[]
  >([]);
  const [feedback, setFeedback] = useState<boolean | null>(null);
  const [complete, setComplete] = useState(false);
  const [finalResult, setFinalResult] = useState<AttentionSwitchEvaluation | null>(null);
  const trialStartedAtRef = useRef(0);
  const completedRef = useRef(false);
  const pointerRef = useRef<{ id: number; timeStamp: number } | null>(null);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const finish = useCallback((allResponses: readonly AttentionSwitchResponse[]): void => {
    if (completedRef.current) return;
    completedRef.current = true;
    const result = evaluateAttentionSwitch(trials, allResponses);
    setFinalResult(result);
    const records: EngineTrialOutcome[] = result.reviewRows.map((row) => ({
      correct: row.correct,
      latencyMs: Math.max(0, row.latencyMs),
    }));
    const completion: WaveBBoardCompletion = {
      records,
      score: Math.round(result.accuracy * 100),
      accuracy: result.accuracy,
      avgLatencyMs: Math.max(0, result.avgLatencyMs),
      medianLatencyMs: medianOf(result.reviewRows.map((row) => row.latencyMs)),
      details: (
        <AttentionReview
          correct={records.filter((record) => record.correct).length}
          total={records.length}
          accuracy={result.accuracy}
          switchCostMs={result.switchCostMs}
          perseverationErrorCount={result.perseverationErrorCount}
        />
      ),
    };
    onCompleteRef.current(completion);
    setComplete(true);
  }, [trials]);

  const answer = useCallback((selected: boolean | number): void => {
    if (!started || feedback !== null || complete) return;
    const trial = trials[trialIndex];
    if (!trial) return;

    const nowMs = Math.max(0, performance.now());
    const latencyMs = Math.max(0, nowMs - trialStartedAtRef.current);
    const response = { trialId: trial.id, answer: selected, latencyMs };
    const nextResponses = [...responses, response];
    setResponses(nextResponses);
    const correct = selected === trial.correctAnswer;
    setFeedback(correct);

    if (correct) {
      if (soundEnabled) playCorrectChime();
      if (hapticsEnabled) vibrateSuccess();
    } else {
      if (soundEnabled) playIncorrectChime();
      if (hapticsEnabled) vibrateError();
    }

    window.setTimeout(() => {
      if (trialIndex + 1 >= trials.length) {
        finish(nextResponses);
        setFeedback(null);
        return;
      }
      const advance = (): void => {
        trialStartedAtRef.current = Math.max(0, performance.now());
        setTrialIndex((index) => index + 1);
        setFeedback(null);
      };
      if (!reduceMotion && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(advance);
      } else {
        advance();
      }
    }, FEEDBACK_MS);
  }, [
    complete,
    feedback,
    finish,
    hapticsEnabled,
    reduceMotion,
    responses,
    soundEnabled,
    started,
    trialIndex,
    trials,
  ]);

  const start = useCallback((): void => {
    if (started) return;
    trialStartedAtRef.current = Math.max(0, performance.now());
    setStarted(true);
  }, [started]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      const isSpace = event.key === ' ' || event.key === 'Spacebar' || event.code === 'Space';
      const isEnter = event.key === 'Enter';
      if (!isSpace && !isEnter) return;
      const button = event.target instanceof HTMLElement
        ? event.target.closest<HTMLButtonElement>('[data-answer]')
        : null;
      if (!button) return;
      event.preventDefault();
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const raw = button.dataset.answer;
      if (raw === 'true') answer(true);
      else if (raw === 'false') answer(false);
      else if (raw !== undefined && /^\d+$/.test(raw)) answer(Number(raw));
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [answer]);

  const handlePointerDown = (
    event: ReactPointerEvent<HTMLButtonElement>,
    selected: boolean | number,
  ): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    const previous = pointerRef.current;
    if (
      previous &&
      previous.id === event.pointerId &&
      Math.abs(event.timeStamp - previous.timeStamp) < 35
    ) return;
    pointerRef.current = { id: event.pointerId, timeStamp: event.timeStamp };
    event.preventDefault();
    answer(selected);
  };

  const trial = trials[trialIndex];
  const transition = trial ? transitionLabel(trial.transitionKind) : null;
  const actionClass =
    'flex min-h-12 items-center justify-center gap-1.5 whitespace-nowrap rounded-card border border-subtle bg-surface-2 px-3 py-3 text-sm font-semibold text-text-primary transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  return (
    <section className="mx-auto w-full max-w-[560px] space-y-3" aria-label="Attention Switch">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-subtle bg-surface px-4 py-3">
        <div>
          <h2 className="text-base font-bold text-text-primary">Attention Switch</h2>
          <p className="text-sm text-text-secondary">
            {attentionSubType === 'odd_one_out' ? 'Find the one number that breaks the rule.' : 'Keep the current rule in mind.'}
          </p>
        </div>
        <span className="font-mono text-sm font-semibold tabular-nums text-text-primary">
          {started ? `${Math.min(trialIndex + 1, trials.length)} / ${trials.length}` : `Level ${level}`}
        </span>
      </header>

      <div data-testid="attention-switch-board" className="rounded-card border border-subtle bg-surface p-4 sm:p-5">
        {!started ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-4 text-center">
            <p className="max-w-sm text-sm text-text-secondary">
              {attentionSubType === 'odd_one_out'
                ? 'Three numbers follow the displayed rule. Choose the single exception.'
                : 'For each number, decide whether it follows the current rule. Watch for rule changes.'}
            </p>
            <button type="button" onClick={start} className="min-h-12 rounded-card bg-accent px-6 font-bold text-on-accent hover:bg-accent-bright focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              Start
            </button>
          </div>
        ) : complete ? (
          <div className="flex min-h-[220px] flex-col justify-center gap-4">
            <h3 className="text-center text-lg font-bold text-text-primary">Round complete</h3>
            <AttentionReview
              correct={finalResult?.reviewRows.filter((row) => row.correct).length ?? 0}
              total={finalResult?.reviewRows.length ?? 0}
              accuracy={finalResult?.accuracy ?? 0}
              switchCostMs={finalResult?.switchCostMs ?? null}
              perseverationErrorCount={finalResult?.perseverationErrorCount ?? 0}
            />
          </div>
        ) : trial && transition ? (
          <div className={`flex flex-col gap-3 ${reduceMotion ? '' : 'transition-opacity duration-150'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-subtle bg-surface-2 px-3 py-3">
              <div>
                <div className="text-xs text-text-secondary">Current rule</div>
                <div className="flex items-center gap-2 text-base font-bold text-text-primary">
                  <span aria-hidden="true" className="text-xl text-accent">{RULE_GLYPHS[trial.ruleId]}</span>
                  {RULE_LABELS[trial.ruleId]}
                </div>
              </div>
              <span
                data-transition-kind={trial.transitionKind}
                className="inline-flex min-h-10 items-center gap-2 rounded-full border border-subtle bg-surface px-3 text-sm font-semibold text-text-primary"
              >
                <span aria-hidden="true" className="text-accent">{transition.glyph}</span>
                {transition.text}
              </span>
            </div>

            {/* Reserved fixed-height slot prevents vertical jump on rule switches (zero CLS). */}
            <div
              data-testid="attention-rule-change-slot"
              className="flex min-h-[1.5rem] items-center justify-center"
            >
              {trial.transitionKind === 'switch' && trial.previousRuleId ? (
                <p className="text-center text-xs font-medium text-status-warn">
                  Changed from {RULE_LABELS[trial.previousRuleId]}
                </p>
              ) : null}
            </div>

            {attentionSubType === 'odd_one_out' ? (
              <>
                <p className="text-center text-sm font-medium text-text-secondary">
                  Select the number that does not match
                </p>
                <div className="grid grid-cols-2 gap-3">
                  {trial.choices.map((number, index) => (
                    <button
                      key={`${trial.id}-${number}`}
                      type="button"
                      data-answer={index}
                      aria-label={`Option ${index + 1}: ${number}`}
                      onPointerDown={(event) => handlePointerDown(event, index)}
                      className={actionClass}
                    >
                      <span aria-hidden="true" className="text-sm text-accent">{['①', '②', '③', '④'][index]}</span>
                      <span className="font-mono text-2xl tabular-nums">{number}</span>
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <div className="flex min-h-36 flex-col items-center justify-center gap-2 rounded-card border border-subtle bg-surface-2">
                  <span className="text-xs text-text-secondary">Does this number follow the rule?</span>
                  <span className="font-mono text-6xl font-black tabular-nums text-text-primary">{trial.number}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    data-answer="true"
                    aria-label="Yes, the number matches the rule"
                    onPointerDown={(event) => handlePointerDown(event, true)}
                    className={actionClass}
                  >
                    <span aria-hidden="true" className="text-lg text-status-success">✓</span>
                    <span>Matches</span>
                  </button>
                  <button
                    type="button"
                    data-answer="false"
                    aria-label="No, the number does not match the rule"
                    onPointerDown={(event) => handlePointerDown(event, false)}
                    className={actionClass}
                  >
                    <span aria-hidden="true" className="text-lg text-status-error">×</span>
                    <span>Does not match</span>
                  </button>
                </div>
              </>
            )}

            <div className="flex min-h-6 items-center justify-center">
              {feedback !== null ? (
                <p role="status" className={`text-center text-sm font-semibold ${feedback ? 'text-status-success' : 'text-status-error'}`}>
                  <span aria-hidden="true" className="mr-2">{feedback ? '✓' : '×'}</span>
                  {feedback ? 'Correct' : 'Not quite'}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

export default AttentionSwitchBoard;
