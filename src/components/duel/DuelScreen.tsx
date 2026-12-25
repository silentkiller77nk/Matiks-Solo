/**
 * DuelScreen — the live duel viewport.
 *
 * Composes the HUD, the per-game board and the keypad. It owns NO duel state:
 * everything comes from `useDuelController`, which in turn is the only wrapper
 * around `duelReducer`.
 *
 * Layout is capped at ~480px and centred on desktop, and the whole thing fits
 * a 360×640 viewport without scrolling — keypad included.
 */

import { formatElo } from '../../domain/elo';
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

  return (
    <div className="flex min-h-dvh flex-col bg-base">
      {/* --- HUD --------------------------------------------------- */}
      <header className="surface-hud sticky top-0 z-10 border-b border-subtle px-3 py-2">
        <ScoreBanner
          youScore={view.playerScore}
          botScore={view.botScore}
          botName={flow.bot.name}
          remainingMs={view.remainingMs}
          urgent={view.urgent}
          reduceMotion={reduceMotion}
          roundIndex={view.roundIndex}
          roundCount={view.roundCount}
          onCancel={onCancel}
        />
      </header>

      {/* --- Board -------------------------------------------------- */}
      <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col justify-center gap-4 px-3 py-3">
        <ItemBoard
          item={item}
          revealedDigitIndex={view.revealedDigitIndex}
          memorizing={view.memorizing}
          typed={flow.input}
          onChoose={controller.choose}
          chooseDisabled={!view.inputEnabled}
        />

        {view.feedback ? (
          <RoundFeedback feedback={view.feedback} reduceMotion={reduceMotion} />
        ) : null}
      </main>

      {/* --- Input --------------------------------------------------- */}
      {showKeypad ? (
        <footer className="mx-auto w-full max-w-[480px] px-3 pb-3">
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
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Score banner                                                        */
/* ------------------------------------------------------------------ */

function ScoreBanner({
  youScore,
  botScore,
  botName,
  remainingMs,
  urgent,
  reduceMotion,
  roundIndex,
  roundCount,
  onCancel,
}: {
  readonly youScore: number;
  readonly botScore: number;
  readonly botName: string;
  readonly remainingMs: number;
  readonly urgent: boolean;
  readonly reduceMotion: boolean;
  readonly roundIndex: number;
  readonly roundCount: number;
  readonly onCancel: () => void;
}) {
  const seconds = Math.ceil(remainingMs / 1000);

  return (
    <div className="mx-auto flex w-full max-w-[480px] items-center justify-between gap-2">
      {/* You */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate text-xs font-semibold text-text-secondary">You</span>
        <span className="font-mono text-2xl font-bold tabular-nums text-text-primary">
          {youScore}
        </span>
      </div>

      {/* Timer + round */}
      <div className="flex flex-col items-center">
        <span
          className={`font-mono text-2xl font-bold tabular-nums ${
            urgent && !reduceMotion
              ? 'animate-pulse text-status-error'
              : urgent
                ? 'text-status-error'
                : 'text-text-primary'
          }`}
          aria-label={`${seconds} seconds remaining`}
        >
          {String(Math.max(0, seconds)).padStart(2, '0')}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-text-tertiary">
          RND {Math.min(roundIndex + 1, roundCount)}/{roundCount}
        </span>
      </div>

      {/* Bot — the BOT chip is ALWAYS visible */}
      <div className="flex min-w-0 flex-1 items-center justify-end gap-2">
        <span className="flex min-w-0 flex-col items-end">
          <span className="flex items-center gap-1">
            <span className="rounded-sm bg-status-error/20 px-1 font-mono text-[9px] font-bold uppercase tracking-wider text-status-error">
              BOT
            </span>
            <span className="truncate text-xs text-text-secondary">{botName}</span>
          </span>
          <span className="font-mono text-2xl font-bold tabular-nums text-text-primary">
            {botScore}
          </span>
        </span>

        <button
          type="button"
          onClick={onCancel}
          aria-label="Leave duel"
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-key text-text-tertiary hover:bg-elevated hover:text-text-primary"
        >
          ✕
        </button>
      </div>
    </div>
  );
}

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
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-base px-6 text-center">
      <div className="relative">
        <span
          aria-hidden="true"
          className={`block h-20 w-20 rounded-full border-2 border-brand-lime/40 ${
            reduceMotion ? '' : 'animate-ping'
          }`}
        />
        <span
          aria-hidden="true"
          className="absolute inset-0 block h-20 w-20 rounded-full border-2 border-brand-lime"
        />
      </div>

      <div>
        <h1 className="text-lg font-semibold text-text-primary">
          {revealed ? 'Opponent found' : 'Finding an opponent…'}
        </h1>
        {revealed ? (
          <p className="mt-2 flex items-center justify-center gap-2 text-sm text-text-secondary">
            <span className="rounded-sm bg-status-error/20 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-status-error">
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
        className="min-h-12 rounded-card border border-subtle bg-elevated px-6 text-sm font-semibold text-text-secondary hover:bg-keypad"
      >
        Cancel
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
      className={`flex items-center justify-center gap-2 rounded-card border px-4 py-3 ${
        correct
          ? 'border-brand-lime/50 bg-brand-lime/10 text-brand-lime'
          : 'border-status-error/50 bg-status-error/10 text-status-error'
      } ${reduceMotion ? '' : 'animate-pulse'}`}
    >
      <span aria-hidden="true" className="text-xl font-bold">
        {correct ? '✓' : '✗'}
      </span>
      <span className="text-sm font-semibold">
        {correct ? 'Correct — point awarded' : 'Missed this one'}
      </span>
    </div>
  );
}