import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

import {
  evaluateSpatialRotation,
  generateSpatialRotationTrials,
} from '../../domain/waveC';
import type {
  SpatialRotationAnswer,
  SpatialRotationEvaluation,
  SpatialRotationResponse,
  SpatialRotationTrial,
} from '../../domain/waveC';
import { createRng } from '../../domain/prng';
import type { EngineTrialOutcome } from '../../domain/waveB/recordWaveB';
import type { WaveBBoardCompletion, WaveBBoardProps } from './boardTypes';
import {
  playCorrectChime,
  playIncorrectChime,
  vibrateError,
  vibrateSuccess,
} from '../../utils/feedback';

const TRIAL_COUNT = 10;
const FEEDBACK_MS = 550;

function polyominoSpan(cells: readonly { readonly x: number; readonly y: number }[]): number {
  const maxX = Math.max(0, ...cells.map((cell) => cell.x));
  const maxY = Math.max(0, ...cells.map((cell) => cell.y));
  return Math.max(maxX + 1, maxY + 1);
}

function ShapeSvg({
  cells,
  label,
  size = 136,
  gridUnits,
}: {
  readonly cells: readonly { readonly x: number; readonly y: number }[];
  readonly label: string;
  readonly size?: number;
  readonly gridUnits?: number;
}) {
  const maxX = Math.max(0, ...cells.map((cell) => cell.x));
  const maxY = Math.max(0, ...cells.map((cell) => cell.y));
  const columns = maxX + 1;
  const rows = maxY + 1;
  const units = Math.max(gridUnits ?? 4, columns, rows);
  const gap = 0.08;
  const total = units + gap * (units - 1);
  const shapeWidth = columns + gap * (columns - 1);
  const shapeHeight = rows + gap * (rows - 1);
  const offsetX = (total - shapeWidth) / 2;
  const offsetY = (total - shapeHeight) / 2;

  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${total} ${total}`}
      width={size}
      height={size}
      className="max-w-full"
    >
      {cells.map((cell) => (
        <rect
          key={`${cell.x}-${cell.y}`}
          x={offsetX + cell.x * (1 + gap)}
          y={offsetY + cell.y * (1 + gap)}
          width="1"
          height="1"
          rx="0.12"
          fill="var(--accent-primary)"
        />
      ))}
    </svg>
  );
}

export function SpatialReview({
  correct,
  total,
  accuracy,
  avgLatencyMs,
}: {
  readonly correct: number;
  readonly total: number;
  readonly accuracy: number;
  readonly avgLatencyMs: number;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 rounded-card border border-subtle bg-elevated p-3 text-sm">
      <span className="text-text-secondary">Correct</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{correct}/{total}</span>
      <span className="text-text-secondary">Session Accuracy</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{Math.round(accuracy * 100)}%</span>
      <span className="text-text-secondary">Average response</span>
      <span className="text-right font-mono tabular-nums text-text-primary">{Math.round(avgLatencyMs)} ms</span>
    </div>
  );
}

export function SpatialRotationBoard({
  seed,
  level,
  subType,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  if (subType !== 'mental_rotation' && subType !== 'shape_unfold') {
    throw new Error(`Spatial Rotation does not support sub-type ${subType}`);
  }
  const rotationSubType = subType;
  const [trials] = useState<SpatialRotationTrial[]>(() =>
    generateSpatialRotationTrials(createRng(seed), level, TRIAL_COUNT, rotationSubType),
  );
  const [started, setStarted] = useState(false);
  const [trialIndex, setTrialIndex] = useState(0);
  const [responses, setResponses] = useState<
    SpatialRotationResponse[]
  >([]);
  const [feedback, setFeedback] = useState<boolean | null>(null);
  const [complete, setComplete] = useState(false);
  const [finalResult, setFinalResult] = useState<SpatialRotationEvaluation | null>(null);
  const trialStartedAtRef = useRef(0);
  const completedRef = useRef(false);
  const pointerRef = useRef<{ id: number; timeStamp: number } | null>(null);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const finish = useCallback((allResponses: readonly SpatialRotationResponse[]): void => {
    if (completedRef.current) return;
    completedRef.current = true;
    const result = evaluateSpatialRotation(trials, allResponses);
    setFinalResult(result);
    const records: EngineTrialOutcome[] = result.reviewRows.map((row) => ({
      correct: row.correct,
      latencyMs: Math.max(0, row.latencyMs),
    }));
    const completion: WaveBBoardCompletion = {
      records,
      score: Math.round(result.accuracy * 100),
      accuracy: result.accuracy,
      accuracyLabel: 'Session Accuracy',
      avgLatencyMs: Math.max(0, result.avgLatencyMs),
      medianLatencyMs: result.medianLatencyMs,
      latencySampleCount: records.length,
      details: (
        <SpatialReview
          correct={records.filter((record) => record.correct).length}
          total={records.length}
          accuracy={result.accuracy}
          avgLatencyMs={result.avgLatencyMs}
        />
      ),
    };
    onCompleteRef.current(completion);
    setComplete(true);
  }, [responses, trials]);

  const answer = useCallback((selected: SpatialRotationAnswer): void => {
    if (!started || feedback !== null || complete) return;
    const trial = trials[trialIndex];
    if (!trial) return;

    const nowMs = Math.max(0, performance.now());
    const latencyMs = Math.max(0, nowMs - trialStartedAtRef.current);
    const response = { trialId: trial.id, answer: selected, latencyMs };
    const nextResponses = [...responses, response];
    setResponses(nextResponses);
    setFeedback(selected === trial.correctAnswer);

    if (selected === trial.correctAnswer) {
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

  const handlePointerDown = (event: ReactPointerEvent<HTMLButtonElement>, selected: SpatialRotationAnswer): void => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (event.isPrimary === false) return;
    const prior = pointerRef.current;
    if (prior && prior.id === event.pointerId && Math.abs(event.timeStamp - prior.timeStamp) < 35) return;
    pointerRef.current = { id: event.pointerId, timeStamp: event.timeStamp };
    event.preventDefault();
    answer(selected);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>, selected: SpatialRotationAnswer): void => {
    if (event.key !== ' ' && event.code !== 'Space' && event.key !== 'Enter') return;
    event.preventDefault();
    if (!event.repeat) answer(selected);
  };

  const trial = trials[trialIndex];
  const sharedGridUnits = trial
    ? Math.max(4, polyominoSpan(trial.cells), polyominoSpan(trial.targetCells))
    : 4;
  const buttonClass =
    'flex min-h-12 items-center justify-center rounded-card border border-subtle bg-surface-2 px-4 py-3 text-sm font-semibold text-text-primary transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

  return (
    <section className="mx-auto w-full max-w-[620px] space-y-3" aria-label="Spatial Rotation">
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-subtle bg-surface px-4 py-3">
        <div>
          <h2 className="text-base font-bold text-text-primary">Spatial Rotation</h2>
          <p className="text-sm text-text-secondary">
            {rotationSubType === 'mental_rotation' ? 'Compare the rotated shape.' : 'Choose the matching rotation.'}
          </p>
        </div>
        <span className="font-mono text-sm font-semibold tabular-nums text-text-primary">
          {started ? `${Math.min(trialIndex + 1, trials.length)} / ${trials.length}` : `Level ${level}`}
        </span>
      </header>

      <div
        data-testid="spatial-rotation-board"
        className="rounded-card border border-subtle bg-surface p-4 sm:p-5"
      >
        {!started ? (
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-4 text-center">
            <p className="max-w-sm text-sm text-text-secondary">
              {rotationSubType === 'mental_rotation'
                ? 'Decide whether the second shape is the same shape rotated or its mirror.'
                : 'Study the rotated target, then choose the matching block shape.'}
            </p>
            <button type="button" onClick={start} className="min-h-12 rounded-card bg-accent px-6 font-bold text-on-accent hover:bg-accent-bright focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              Start
            </button>
          </div>
        ) : complete ? (
          <div className="flex min-h-[220px] flex-col justify-center gap-4">
            <h3 className="text-center text-lg font-bold text-text-primary">Round complete</h3>
            <SpatialReview
              correct={finalResult?.reviewRows.filter((row) => row.correct).length ?? 0}
              total={finalResult?.reviewRows.length ?? 0}
              accuracy={finalResult?.accuracy ?? 0}
              avgLatencyMs={finalResult?.avgLatencyMs ?? 0}
            />
          </div>
        ) : trial ? (
          <div className={`flex flex-col items-center gap-4 ${reduceMotion ? '' : 'transition-opacity duration-150'}`}>
            {rotationSubType === 'mental_rotation' ? (
              <>
                <div className="grid w-full grid-cols-2 gap-3">
                  <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-card border border-subtle bg-surface-2 p-3">
                    <span className="text-xs font-medium text-text-secondary">Original</span>
                    <ShapeSvg cells={trial.cells} label="Original polyomino" gridUnits={sharedGridUnits} />
                  </div>
                  <div className="flex min-h-44 flex-col items-center justify-center gap-2 rounded-card border border-subtle bg-surface-2 p-3">
                    <span className="text-xs font-medium text-text-secondary">Compare</span>
                    <ShapeSvg cells={trial.targetCells} label="Rotated or mirrored polyomino" gridUnits={sharedGridUnits} />
                  </div>
                </div>
                <div className="grid w-full grid-cols-2 gap-3">
                  <button type="button" aria-label="Same shape, rotated" onPointerDown={(event) => handlePointerDown(event, 'same')} onKeyDown={(event) => handleKeyDown(event, 'same')} className={buttonClass}>
                    <span aria-hidden="true" className="mr-2 text-lg text-accent">↻</span>Same
                  </button>
                  <button type="button" aria-label="Mirrored shape" onPointerDown={(event) => handlePointerDown(event, 'mirrored')} onKeyDown={(event) => handleKeyDown(event, 'mirrored')} className={buttonClass}>
                    <span aria-hidden="true" className="mr-2 text-lg text-text-secondary">⇋</span>Mirrored
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="flex min-h-44 w-full flex-col items-center justify-center gap-2 rounded-card border border-subtle bg-surface-2 p-3">
                  <span className="text-xs font-medium text-text-secondary">Target rotation · {trial.angle}°</span>
                  <ShapeSvg cells={trial.targetCells} label="Target rotated polyomino" gridUnits={sharedGridUnits} />
                </div>
                <div className="grid w-full grid-cols-2 gap-3">
                  {trial.choices.map((cells, choiceIndex) => (
                    <button
                      key={choiceIndex}
                      type="button"
                      aria-label={`Shape option ${choiceIndex + 1}`}
                      onPointerDown={(event) => handlePointerDown(event, choiceIndex)}
                      onKeyDown={(event) => handleKeyDown(event, choiceIndex)}
                      className="flex min-h-28 items-center justify-center rounded-card border border-subtle bg-surface-2 p-2 hover:border-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <ShapeSvg cells={cells} label={`Shape option ${choiceIndex + 1}`} size={96} gridUnits={sharedGridUnits} />
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="flex min-h-6 items-center justify-center">
              {feedback !== null ? (
                <p role="status" className={`text-sm font-semibold ${feedback ? 'text-status-success' : 'text-status-error'}`}>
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

export default SpatialRotationBoard;
