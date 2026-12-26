/**
 * DuelScreen — 5-zone mobile portrait live duel viewport.
 *
 * Composes:
 *   Zone 1: Safe-area Top Bar (Pause/Exit sheet trigger, game badge, scores)
 *   Zone 2: Memoized Round Progress & Countdown Timer Bar
 *   Zone 3: Centered framed HudCard hosting the G01–G04 board
 *   Zone 4: Fixed-height feedback slot (zero CLS on resolve)
 *   Zone 5: Memoized NumericKeypad anchored cleanly with `pb-safe`
 */

import { memo, useState } from 'react';

import { formatElo } from '../../domain/elo';
import { getGame, isGameId } from '../../domain/registry';
import { CheckIcon, CloseIcon, GameIcon, PauseIcon } from '../icons';
import { BottomSheet, Button, HudCard, StatusBadge } from '../ui';
import { NumericKeypad } from './NumericKeypad';
import { ItemBoard } from './ItemBoard';
import type { DuelControllerResult } from './useDuelController';

export interface DuelScreenProps {
  readonly controller: DuelControllerResult;
  readonly onCancel: () => void;
  readonly reduceMotion: boolean;
}

export function DuelScreen({ controller, onCancel, reduceMotion }: DuelScreenProps) {
  const { flow, view } = controller;
  const item = view.item;
  const [pauseOpen, setPauseOpen] = useState(false);

  /* --- matchmaking / loading -------------------------------------- */
  if (view.phase === 'QUEUED' || view.phase === 'FOUND' || view.phase === 'LOADING') {
    return (
      <MatchmakingPanel
        botName={flow.bot.name}
        botRating={flow.bot.rating}
        revealed={view.phase !== 'QUEUED'}
        onCancel={onCancel}
        reduceMotion={reduceMotion}
      />
    );
  }

  if (!item) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-base p-6 text-center text-sm text-text-secondary">
        This match has no rounds to play.
      </div>
    );
  }

  const showKeypad = item.inputKind !== 'choice';
  const gameTitle = isGameId(flow.duel.gameId) ? getGame(flow.duel.gameId).title : 'Duel';

  return (
    <div className="flex min-h-[100dvh] flex-col bg-base text-text-primary">
      {/* --- Zone 1: Safe-area top HUD ------------------------------ */}
      <header className="pt-safe sticky top-0 z-10 border-b border-subtle bg-surface">
        <div className="px-safe mx-auto flex min-h-14 w-full max-w-[480px] items-center justify-between gap-2 px-3 py-1.5">
          <button
            type="button"
            onClick={() => setPauseOpen(true)}
            aria-label="Pause or leave duel"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-key border border-subtle bg-surface-2 text-text-secondary transition-colors duration-fast hover:border-strong hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <PauseIcon className="h-5 w-5" />
          </button>

          <div className="flex min-w-0 flex-1 items-center justify-center gap-1.5">
            {isGameId(flow.duel.gameId) ? (
              <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-key bg-accent-tint text-accent">
                <GameIcon gameId={flow.duel.gameId} className="h-4 w-4" />
              </span>
            ) : null}
            <span className="truncate text-sm font-bold text-text-primary">{gameTitle}</span>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 rounded-full border border-subtle bg-surface-2 px-2.5 py-1">
            <span className="font-mono text-sm font-bold tabular-nums text-accent">
              {view.playerScore}
            </span>
            <span className="text-xs text-text-muted">–</span>
            <span className="font-mono text-sm font-bold tabular-nums text-text-primary">
              {view.botScore}
            </span>
            <span className="rounded bg-status-error/15 px-1 font-mono text-[9px] font-bold uppercase tracking-wider text-status-error">
              BOT
            </span>
          </div>
        </div>
      </header>

      {/* --- Zone 2: Memoized round progress & timer bar ------------ */}
      <RoundProgressBar
        roundIndex={view.roundIndex}
        roundCount={view.roundCount}
        isEndless={view.isEndless}
        remainingMs={view.remainingMs}
        timeLimitMs={item.timeLimitMs}
        urgent={view.urgent}
        reduceMotion={reduceMotion}
        botName={flow.bot.name}
      />

      {view.exhaustionCode === 'QUESTION_POOL_EXHAUSTED' ? (
        <div
          role="status"
          className="mx-auto mt-2 w-full max-w-[480px] px-4"
        >
          <div className="rounded-card border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-center text-xs font-medium text-text-primary">
            All fresh questions in this pool have been completed.
          </div>
        </div>
      ) : null}

      {/* --- Zone 3: Centered framed question card ------------------ */}
      <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col items-center justify-center px-4 py-3">
        <HudCard accent="primary" className="w-full">
          <ItemBoard
            item={item}
            revealedDigitIndex={view.revealedDigitIndex}
            memorizing={view.memorizing}
            typed={flow.input}
            onChoose={controller.choose}
            chooseDisabled={!view.inputEnabled}
          />
        </HudCard>
      </main>

      {/* --- Zone 4: Fixed-height feedback slot (zero CLS) ---------- */}
      <div className="mx-auto flex min-h-[2.5rem] w-full max-w-[480px] items-center justify-center px-4 pb-2">
        {view.feedback ? (
          <RoundFeedback feedback={view.feedback} reduceMotion={reduceMotion} />
        ) : null}
      </div>

      {/* --- Zone 5: Input area (memoized keypad + pb-safe) --------- */}
      {showKeypad ? (
        <footer className="pb-safe px-safe mx-auto w-full max-w-[480px] px-3 pb-3">
          <NumericKeypad
            value={flow.input}
            onKey={controller.pushKey}
            onSubmit={controller.submit}
            onClear={controller.clear}
            allowNegative={item.allowNegative}
            disabled={!view.inputEnabled}
            canSubmit={view.canSubmit}
            hint={
              view.memorizing
                ? 'Keypad locked while the digits are shown'
                : undefined
            }
          />
        </footer>
      ) : (
        <div className="pb-safe h-3" aria-hidden="true" />
      )}

      {/* --- Pause / Exit confirmation sheet ------------------------ */}
      <BottomSheet
        open={pauseOpen}
        onClose={() => setPauseOpen(false)}
        title={view.isEndless ? 'Finish endless duel?' : 'Leave this duel?'}
      >
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            {view.isEndless
              ? 'Finishing now saves your completed rounds and XP. Your Elo rating stays unchanged (K=0).'
              : 'Exiting now ends this incomplete session without saving partial match results or rating changes.'}
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <Button variant="primary" onClick={() => setPauseOpen(false)}>
              Resume
            </Button>
            {view.isEndless ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setPauseOpen(false);
                  const finished = controller.finishEndless();
                  if (finished === null) onCancel();
                }}
              >
                Finish &amp; Save
              </Button>
            ) : (
              <Button
                variant="danger"
                onClick={() => {
                  setPauseOpen(false);
                  onCancel();
                }}
              >
                End session
              </Button>
            )}
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Zone 2: Memoized round progress & timer bar                         */
/* ------------------------------------------------------------------ */

const RoundProgressBar = memo(function RoundProgressBar({
  roundIndex,
  roundCount,
  isEndless,
  remainingMs,
  timeLimitMs,
  urgent,
  reduceMotion,
  botName,
}: {
  readonly roundIndex: number;
  readonly roundCount: number;
  readonly isEndless: boolean;
  readonly remainingMs: number;
  readonly timeLimitMs: number;
  readonly urgent: boolean;
  readonly reduceMotion: boolean;
  readonly botName: string;
}) {
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const safeLimit = timeLimitMs > 0 ? timeLimitMs : 1;
  const ratio = Math.min(1, Math.max(0, remainingMs / safeLimit));

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-1.5 px-4 pt-2.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5">
          {isEndless ? (
            <>
              <StatusBadge
                icon={<CheckIcon className="h-3 w-3" />}
                label="Endless"
                tone="accent"
              />
              <span className="font-mono font-semibold tabular-nums text-text-secondary">
                Round {roundIndex + 1}
              </span>
            </>
          ) : (
            <span className="font-mono font-semibold tabular-nums text-text-secondary">
              Round {Math.min(roundIndex + 1, roundCount)} / {roundCount}
            </span>
          )}
        </div>
        <span className="truncate text-text-muted">vs {botName}</span>
        <span
          className={`font-mono text-sm font-bold tabular-nums ${
            urgent && !reduceMotion
              ? 'animate-pulse text-status-error'
              : urgent
                ? 'text-status-error'
                : 'text-text-primary'
          }`}
          aria-label={`${seconds} seconds remaining`}
        >
          {String(seconds).padStart(2, '0')}s
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
        <div
          className={`h-full w-full origin-left rounded-full ${
            urgent ? 'bg-status-error' : 'bg-accent'
          }`}
          style={{ transform: `scaleX(${ratio})` }}
        />
      </div>
    </div>
  );
});

/* ------------------------------------------------------------------ */
/* Matchmaking                                                         */
/* ------------------------------------------------------------------ */

function MatchmakingPanel({
  botName,
  botRating,
  revealed,
  onCancel,
  reduceMotion,
}: {
  readonly botName: string;
  readonly botRating: number;
  readonly revealed: boolean;
  readonly onCancel: () => void;
  readonly reduceMotion: boolean;
}) {
  return (
    <div className="pt-safe pb-safe flex min-h-dvh flex-col items-center justify-center gap-6 bg-base px-6 text-center">
      <div className="relative">
        <span
          aria-hidden="true"
          className={`block h-20 w-20 rounded-full border-2 border-accent/40 ${
            reduceMotion ? '' : 'animate-ping'
          }`}
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 block h-20 w-20 rounded-full border-2 border-accent"
        />
      </div>

      <div>
        <h1 className="text-lg font-semibold text-text-primary">
          {revealed ? 'Opponent found' : 'Finding an opponent…'}
        </h1>
        {revealed ? (
          <p className="mt-2 flex items-center justify-center gap-2 text-sm text-text-secondary">
            <span className="rounded bg-status-error/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-status-error">
              BOT
            </span>
            <span className="font-medium text-text-primary">{botName}</span>
            <span className="font-mono tabular-nums">· {formatElo(botRating)}</span>
          </p>
        ) : (
          <p className="mt-2 text-sm text-text-secondary">Pairing you with a matched bot.</p>
        )}
      </div>

      <button
        type="button"
        onClick={onCancel}
        aria-label="Leave duel"
        className="inline-flex min-h-12 items-center gap-1.5 rounded-card border border-subtle bg-surface-2 px-6 text-sm font-semibold text-text-secondary hover:border-strong hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <CloseIcon className="h-4 w-4" />
        <span>Cancel</span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Round feedback                                                      */
/* ------------------------------------------------------------------ */

/**
 * Colour-blind safe: the green/red fill is ALWAYS paired with a ✓/✗ glyph and
 * a text label, never colour alone.
 */
function RoundFeedback({
  feedback,
  reduceMotion,
}: {
  readonly feedback: 'correct' | 'wrong';
  readonly reduceMotion: boolean;
}) {
  const correct = feedback === 'correct';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex w-full items-center justify-center gap-2 rounded-card border px-4 py-1.5 ${
        correct
          ? 'border-brand-lime/50 bg-brand-lime/10 text-brand-lime'
          : 'border-status-error/50 bg-status-error/10 text-status-error'
      } ${reduceMotion ? '' : 'transition-opacity duration-fast'}`}
    >
      <span aria-hidden="true" className="text-base font-bold">
        {correct ? '✓' : '✗'}
      </span>
      <span className="text-xs font-semibold">
        {correct ? 'Correct — point awarded' : 'Missed this one'}
      </span>
    </div>
  );
}
