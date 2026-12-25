/**
 * G09 — Visual Memory board.
 *
 * One deterministic board per session, in one of two registry sub-types:
 *   `shape_recall` -> simultaneous pattern flash (`flashMs`), then UNORDERED
 *                     selection (tap every cell that lit up).
 *   `grid_recall`  -> sequential animated reveal (`flashMs`), then ORDERED
 *                     selection (tap the cells in the order they lit).
 *
 * Reveal and recall are strictly two-phase: the reveal timer runs for
 * `plan.flashMs` and ONLY when it fires does the recall phase mount and start
 * its own `plan.recallTimeoutMs` timer. Cells are disabled during the reveal.
 *
 * Grid geometry: 3×3 / 4×4 / 5×5 with an 8px gutter inside `max-w-[272px]`.
 * Every cell carries `min-h-12 min-w-12` (48px), so even the 5×5 grid fills
 * exactly 5×48 + 4×8 = 272px — it fits a 360px viewport's 328px content column
 * with no horizontal scroll.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import {
  activeRevealIndexAt,
  createVisualMemoryPlan,
  evaluateVisualMemory,
  visualMemoryTrialRecords,
} from '../../domain/waveB';
import type {
  VisualMemoryEvaluation,
  VisualMemoryGridSize,
  VisualMemoryPlan,
  VisualMemorySubType,
} from '../../domain/waveB';
import {
  playCorrectChime,
  playIncorrectChime,
  vibrateError,
  vibrateSuccess,
} from '../../utils/feedback';
import { Toggle } from '../ui';
import type { WaveBBoardProps } from './boardTypes';

/* ------------------------------------------------------------------ */
/* Static Tailwind class maps (never build class names dynamically)    */
/* ------------------------------------------------------------------ */

const GRID_COLS: Readonly<Record<VisualMemoryGridSize, string>> = {
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
};

/* ------------------------------------------------------------------ */
/* Pure stage                                                          */
/* ------------------------------------------------------------------ */

export interface VisualMemoryStageProps {
  readonly plan: VisualMemoryPlan;
  readonly phase: 'reveal' | 'recall';
  /** Offset from board start while revealing; unused once phase is `recall`. */
  readonly revealElapsedMs: number;
  readonly selected: readonly number[];
  readonly autoSubmit: boolean;
  readonly recallRemainingMs: number;
  readonly reduceMotion: boolean;
  readonly onTapCell: (cell: number) => void;
  readonly onSubmit: () => void;
  readonly onUndo: () => void;
  readonly onClear: () => void;
  readonly onToggleAutoSubmit: (next: boolean) => void;
}

function cellRowCol(cell: number, gridSize: number): { row: number; col: number } {
  return { row: Math.floor(cell / gridSize), col: cell % gridSize };
}

/** Pure render layer — server-renderable with explicit state. */
export function VisualMemoryStage({
  plan,
  phase,
  revealElapsedMs,
  selected,
  autoSubmit,
  recallRemainingMs,
  reduceMotion,
  onTapCell,
  onSubmit,
  onUndo,
  onClear,
  onToggleAutoSubmit,
}: VisualMemoryStageProps) {
  const isReveal = phase === 'reveal';
  const solutionSet = new Set(plan.solutionCells);
  const activeRevealIndex = isReveal ? activeRevealIndexAt(plan, revealElapsedMs) : -1;
  const activeRevealCell =
    isReveal && plan.mode === 'ordered' && activeRevealIndex >= 0
      ? (plan.solutionCells[activeRevealIndex] ?? -1)
      : -1;

  const isLit = (cell: number): boolean => {
    if (!isReveal) return false;
    if (plan.mode === 'unordered') return solutionSet.has(cell);
    return cell === activeRevealCell;
  };

  const selectedCount = selected.length;
  const isOrdered = plan.mode === 'ordered';
  const secondsLeft = Math.max(0, Math.ceil(recallRemainingMs / 1000));
  const revealProgress =
    plan.flashMs <= 0 ? 1 : Math.min(1, Math.max(0, revealElapsedMs / plan.flashMs));

  return (
    <div className="mx-auto w-full max-w-[360px] space-y-3">
      {/* HUD */}
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 truncate font-mono text-sm font-bold tabular-nums text-text-primary">
          {isReveal
            ? plan.mode === 'ordered'
              ? `Reveal ${Math.max(0, activeRevealIndex + 1)} / ${plan.targetCount}`
              : 'Memorize'
            : `${selectedCount} / ${plan.targetCount} selected`}
        </span>
        <span
          className={`shrink-0 whitespace-nowrap rounded-full border border-subtle bg-surface-2 px-3.5 py-1.5 font-mono text-xs font-bold tabular-nums ${
            isReveal ? 'text-category-memory' : 'text-accent'
          }`}
        >
          {isReveal
            ? plan.mode === 'unordered'
              ? `Flash ${Math.max(1, Math.ceil((plan.flashMs - revealElapsedMs) / 1000))}s`
              : 'Watch the order'
            : `${secondsLeft}s left`}
        </span>
      </div>

      {/* Phase banner */}
      <div
        role="note"
        className={`rounded-card border px-3 py-2 text-center text-xs font-semibold ${
          isReveal
            ? 'border-category-memory/40 bg-elevated text-category-memory'
            : 'border-brand-lime/40 bg-elevated text-text-primary'
        }`}
      >
        {isReveal
          ? plan.mode === 'unordered'
            ? 'Memorize the lit cells — they all light at once.'
            : activeRevealIndex < 0
              ? 'Get ready… watch the cells light in order.'
              : 'Watch the order carefully — each cell lights once.'
          : isOrdered
            ? 'Tap the cells in the exact order they lit.'
            : 'Tap every cell that was lit. Order does not matter.'}
      </div>

      {/* Grid */}
      <div
        data-testid="visual-memory-grid"
        data-grid-size={plan.gridSize}
        data-phase={phase}
        data-mode={plan.mode}
        className={`mx-auto grid w-full max-w-[272px] ${GRID_COLS[plan.gridSize]} gap-2`}
      >
        {Array.from({ length: plan.cellCount }, (_, cell) => {
          const { row, col } = cellRowCol(cell, plan.gridSize);
          const lit = isLit(cell);
          const selectedIndex = selected.indexOf(cell);
          const isSelected = selectedIndex >= 0;

          const stateClass = lit
            ? 'border-transparent bg-category-memory text-ink'
            : isSelected
              ? 'border-transparent bg-brand-lime text-ink'
              : 'border-subtle bg-elevated text-text-primary hover:bg-keypad';

          return (
            <button
              key={cell}
              type="button"
              data-cell={cell}
              data-lit={lit ? 'true' : 'false'}
              data-selected={isSelected ? 'true' : 'false'}
              data-reveal-index={lit && isOrdered ? activeRevealIndex : undefined}
              disabled={isReveal}
              aria-pressed={isReveal ? undefined : isSelected}
              aria-label={
                isReveal
                  ? `Cell row ${row + 1}, column ${col + 1}, locked during reveal`
                  : `Cell row ${row + 1}, column ${col + 1}${
                      isSelected ? `, selected step ${selectedIndex + 1}` : ', not selected'
                    }`
              }
              onClick={() => onTapCell(cell)}
              className={`flex aspect-square min-h-12 min-w-12 select-none items-center justify-center rounded-key border font-mono text-sm font-bold tabular-nums transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed ${
                reduceMotion ? '' : 'duration-150'
              } ${stateClass}`}
            >
              {isSelected ? (
                isOrdered ? (
                  <span aria-hidden="true">{selectedIndex + 1}</span>
                ) : (
                  <span aria-hidden="true">✓</span>
                )
              ) : lit && isOrdered ? (
                <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-ink" />
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Reveal progress bar (no motion required — a plain width update) */}
      {isReveal ? (
        <div className="mx-auto h-1.5 w-full max-w-[272px] overflow-hidden rounded-full bg-elevated">
          <div
            className="h-full rounded-full bg-category-memory"
            style={{ width: `${Math.round(revealProgress * 100)}%` }}
          />
        </div>
      ) : null}

      {/* Recall controls */}
      {!isReveal ? (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-mono text-xs font-bold tabular-nums text-text-secondary">
              {selectedCount} / {plan.targetCount} selected
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onUndo}
                disabled={selectedCount === 0}
                className="inline-flex min-h-12 items-center justify-center rounded-card border border-subtle bg-elevated px-3 text-xs font-semibold text-text-primary transition-colors hover:bg-keypad focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40"
              >
                Undo last
              </button>
              <button
                type="button"
                onClick={onClear}
                disabled={selectedCount === 0}
                className="inline-flex min-h-12 items-center justify-center rounded-card border border-subtle bg-elevated px-3 text-xs font-semibold text-text-primary transition-colors hover:bg-keypad focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40"
              >
                Clear all
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onSubmit}
            disabled={selectedCount === 0}
            aria-label="Submit recall"
            className="inline-flex min-h-14 w-full items-center justify-center rounded-card bg-brand-lime px-4 text-base font-bold text-ink transition-colors hover:bg-brand-lime-bright focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40"
          >
            Submit
          </button>

          <div className="rounded-card border border-subtle bg-elevated px-3">
            <Toggle
              checked={autoSubmit}
              onChange={onToggleAutoSubmit}
              label="Auto-submit when full"
              description={`Submits automatically once ${plan.targetCount} cells are selected`}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Review                                                              */
/* ------------------------------------------------------------------ */

/** Side-by-side mini grids comparing taps against `solutionCells`. */
export function VisualMemoryReview({
  evaluation,
  plan,
}: {
  readonly evaluation: VisualMemoryEvaluation;
  /** Optional — when supplied, the comparison grid matches the exact board size. */
  readonly plan?: VisualMemoryPlan;
}) {
  const { solutionCells, tappedCells, mode, orderAccuracy, withinRecallBudget, elapsedMs } =
    evaluation;

  const maxCell = Math.max(-1, ...solutionCells, ...tappedCells);
  const displayGrid: VisualMemoryGridSize = plan
    ? plan.gridSize
    : maxCell >= 16
      ? 5
      : maxCell >= 9
        ? 4
        : 3;

  const solutionSet = new Set(solutionCells);
  const tapIndexByCell = new Map<number, number>();
  tappedCells.forEach((cell, index) => tapIndexByCell.set(cell, index));

  const tapCellCorrect = (cell: number, tapIndex: number): boolean => {
    if (!solutionSet.has(cell)) return false;
    if (mode === 'ordered') return solutionCells[tapIndex] === cell;
    return true;
  };

  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">Exact match rate</dt>
          <dd
            className={`font-mono text-base font-bold tabular-nums ${
              evaluation.exactMatch ? 'text-brand-lime' : 'text-status-error'
            }`}
          >
            {evaluation.exactMatch ? '100% ✓' : '0% ✗'}
          </dd>
        </div>
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">Precision</dt>
          <dd className="font-mono text-base font-bold tabular-nums text-text-primary">
            {Math.round(evaluation.precision * 100)}%
          </dd>
        </div>
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">Recall</dt>
          <dd className="font-mono text-base font-bold tabular-nums text-text-primary">
            {Math.round(evaluation.recall * 100)}%
          </dd>
        </div>
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">False taps</dt>
          <dd
            className={`font-mono text-base font-bold tabular-nums ${
              evaluation.falseTaps > 0 ? 'text-status-error' : 'text-text-primary'
            }`}
          >
            {evaluation.falseTaps}
          </dd>
        </div>
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">Missed cells</dt>
          <dd className="font-mono text-base font-bold tabular-nums text-text-primary">
            {evaluation.missedCells}
          </dd>
        </div>
        <div className="rounded-key bg-elevated px-3 py-2">
          <dt className="text-[11px] text-text-tertiary">Time</dt>
          <dd className="font-mono text-base font-bold tabular-nums text-text-primary">
            {(elapsedMs / 1000).toFixed(1)}s {withinRecallBudget ? '✓' : '✗'}
          </dd>
        </div>
      </dl>

      {mode === 'ordered' ? (
        <p className="rounded-card border border-subtle bg-elevated px-3 py-2 text-xs text-text-secondary">
          Order accuracy{' '}
          <span className="font-mono font-bold tabular-nums text-text-primary">
            {Math.round(orderAccuracy * 100)}%
          </span>
          {' '}· correct leading prefix{' '}
          <span className="font-mono font-bold tabular-nums text-text-primary">
            {evaluation.correctOrderPrefix}
          </span>
        </p>
      ) : null}

      <div data-testid="visual-memory-compare" className="rounded-card border border-subtle bg-elevated p-3">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <h4 className="mb-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
              Your taps
            </h4>
            <div className={`grid ${GRID_COLS[displayGrid]} gap-1`}>
              {Array.from({ length: displayGrid * displayGrid }, (_, cell) => {
                const tapIndex = tapIndexByCell.get(cell);
                const isTapped = tapIndex !== undefined;
                const correct = isTapped ? tapCellCorrect(cell, tapIndex) : false;
                return (
                  <div
                    key={cell}
                    data-cell={cell}
                    data-correct={isTapped ? (correct ? 'true' : 'false') : undefined}
                    className={`flex aspect-square items-center justify-center rounded-[6px] border text-[10px] font-bold ${
                      !isTapped
                        ? 'border-subtle bg-card text-text-tertiary'
                        : correct
                          ? 'border-transparent bg-brand-lime text-ink'
                          : 'border-status-error/60 bg-status-error/20 text-status-error'
                    }`}
                  >
                    {isTapped ? (correct ? '✓' : '✗') : ''}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <h4 className="mb-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-text-secondary">
              Solution
            </h4>
            <div className={`grid ${GRID_COLS[displayGrid]} gap-1`}>
              {Array.from({ length: displayGrid * displayGrid }, (_, cell) => {
                const orderIndex = solutionCells.indexOf(cell);
                const isSolution = orderIndex >= 0;
                return (
                  <div
                    key={cell}
                    data-cell={cell}
                    data-solution={isSolution ? 'true' : 'false'}
                    className={`flex aspect-square items-center justify-center rounded-[6px] border font-mono text-[10px] font-bold tabular-nums ${
                      isSolution
                        ? 'border-transparent bg-category-memory text-ink'
                        : 'border-subtle bg-card text-text-tertiary'
                    }`}
                  >
                    {isSolution ? orderIndex + 1 : ''}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
        <p className="mt-2 text-center text-[11px] text-text-tertiary">
          ✓ correct tap · ✗ false tap (or wrong order in sequence mode) · numbers show reveal order
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Interactive board                                                   */
/* ------------------------------------------------------------------ */

export function VisualMemoryBoard({
  seed,
  level,
  subType,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  onComplete,
}: WaveBBoardProps) {
  // Pass the exact selected sub-type to the engine.
  const visualSubType: VisualMemorySubType =
    subType === 'grid_recall' ? 'grid_recall' : 'shape_recall';

  const [plan] = useState<VisualMemoryPlan>(() =>
    createVisualMemoryPlan({ seed, level, subType: visualSubType }),
  );
  const [phase, setPhase] = useState<'reveal' | 'recall'>('reveal');
  const [revealElapsedMs, setRevealElapsedMs] = useState(0);
  const [recallRemainingMs, setRecallRemainingMs] = useState(plan.recallTimeoutMs);
  const [selected, setSelected] = useState<readonly number[]>([]);
  const [autoSubmit, setAutoSubmit] = useState(false);

  const selectedRef = useRef<readonly number[]>([]);
  const revealStartRef = useRef(0);
  const boardStartRef = useRef(0);
  const recallStartRef = useRef(0);
  const finishedRef = useRef(false);
  const onCompleteRef = useRef(onComplete);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  /* --- Phase 1: reveal for exactly plan.flashMs ---------------------- */
  useEffect(() => {
    if (phase !== 'reveal') return undefined;

    const start = performance.now();
    revealStartRef.current = start;
    boardStartRef.current = start;
    setRevealElapsedMs(0);

    const timer = window.setTimeout(() => {
      setRevealElapsedMs(plan.flashMs);
      setPhase('recall');
    }, plan.flashMs);

    // Ordered grids animate one cell at a time; rAF only ticks the pure
    // `activeRevealIndexAt` clock — it never changes the reveal duration.
    let raf = 0;
    if (plan.mode === 'ordered' && typeof window.requestAnimationFrame === 'function') {
      const tick = (): void => {
        const elapsed = Math.min(plan.flashMs, Math.max(0, performance.now() - start));
        setRevealElapsedMs(elapsed);
        if (elapsed < plan.flashMs) {
          raf = window.requestAnimationFrame(tick);
        }
      };
      raf = window.requestAnimationFrame(tick);
    }

    return () => {
      window.clearTimeout(timer);
      if (raf !== 0 && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(raf);
      }
    };
  }, [phase, plan]);

  /* --- Finalize: pure evaluateVisualMemory + engine records ---------- */
  const finalize = useCallback(
    (timedOut: boolean): void => {
      if (finishedRef.current) return;
      finishedRef.current = true;

      const answeredAtMs = timedOut
        ? plan.recallDeadlineMs
        : Math.max(plan.flashMs, performance.now() - boardStartRef.current);

      const evaluation = evaluateVisualMemory({
        plan,
        recall: { tapped: selectedRef.current, answeredAtMs },
      });

      if (soundEnabled) {
        if (evaluation.exactMatch) playCorrectChime();
        else playIncorrectChime();
      }
      if (hapticsEnabled) {
        if (evaluation.exactMatch) vibrateSuccess();
        else vibrateError();
      }

      onCompleteRef.current({
        records: visualMemoryTrialRecords(evaluation),
        score: Math.round(evaluation.score),
        accuracy: evaluation.score / 100,
        avgLatencyMs: evaluation.elapsedMs,
        medianLatencyMs: evaluation.elapsedMs,
        details: <VisualMemoryReview evaluation={evaluation} plan={plan} />,
      });
    },
    [plan, soundEnabled, hapticsEnabled],
  );

  /* --- Phase 2: recall timer starts strictly after reveal ends ------- */
  useEffect(() => {
    if (phase !== 'recall') return undefined;

    recallStartRef.current = performance.now();
    setRecallRemainingMs(plan.recallTimeoutMs);

    const interval = window.setInterval(() => {
      const elapsed = performance.now() - recallStartRef.current;
      setRecallRemainingMs(Math.max(0, plan.recallTimeoutMs - elapsed));
    }, 100);

    const timer = window.setTimeout(() => {
      setRecallRemainingMs(0);
      finalize(true);
    }, plan.recallTimeoutMs);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timer);
    };
  }, [phase, plan.recallTimeoutMs, finalize]);

  /* --- selection handlers (update ref synchronously for finalize) ---- */
  const commitSelection = useCallback((next: readonly number[]): void => {
    selectedRef.current = next;
    setSelected(next);
  }, []);

  const tapCell = useCallback(
    (cell: number): void => {
      if (phase !== 'recall' || finishedRef.current) return;
      const prev = selectedRef.current;

      if (prev.includes(cell)) {
        if (plan.mode === 'unordered') {
          commitSelection(prev.filter((value) => value !== cell));
        }
        return;
      }
      if (prev.length >= plan.targetCount) return;
      commitSelection([...prev, cell]);
    },
    [phase, plan.mode, plan.targetCount, commitSelection],
  );

  const undo = useCallback((): void => {
    if (phase !== 'recall' || finishedRef.current) return;
    commitSelection(selectedRef.current.slice(0, -1));
  }, [phase, commitSelection]);

  const clear = useCallback((): void => {
    if (phase !== 'recall' || finishedRef.current) return;
    commitSelection([]);
  }, [phase, commitSelection]);

  const submit = useCallback((): void => {
    if (phase !== 'recall') return;
    finalize(false);
  }, [phase, finalize]);

  /* --- optional auto-submit when the selection is full --------------- */
  useEffect(() => {
    if (phase !== 'recall' || !autoSubmit) return;
    if (selected.length === plan.targetCount) finalize(false);
  }, [phase, autoSubmit, selected.length, plan.targetCount, finalize]);

  return (
    <VisualMemoryStage
      plan={plan}
      phase={phase}
      revealElapsedMs={revealElapsedMs}
      selected={selected}
      autoSubmit={autoSubmit}
      recallRemainingMs={recallRemainingMs}
      reduceMotion={reduceMotion}
      onTapCell={tapCell}
      onSubmit={submit}
      onUndo={undo}
      onClear={clear}
      onToggleAutoSubmit={setAutoSubmit}
    />
  );
}

export default VisualMemoryBoard;
