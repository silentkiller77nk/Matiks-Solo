/**
 * ResultScreen — score summary, transparent rating panel, rewards and the
 * unlimited Post-Duel Review.
 *
 * Every number comes verbatim from `settleMatch()`'s `SettlementSummary`.
 */

import { useEffect, useState } from 'react';

import type { SettlementSummary } from '../../domain/duelEngine';
import type { EndlessDuelSummary } from './duelFlow';
import { formatElo } from '../../domain/elo';
import { getGame, isGameId } from '../../domain/registry';
import { CheckIcon, HandshakeIcon, MedalIcon, TrophyIcon } from '../icons';
import { Button, HudCard, Modal, StatusBadge, TopBar } from '../ui';
import { RoundReview } from './RoundReview';

export interface ResultScreenProps {
  readonly summary?: SettlementSummary;
  readonly endlessSummary?: EndlessDuelSummary;
  readonly gameId: string;
  readonly botName: string;
  readonly reduceMotion: boolean;
  readonly onRematch: () => void;
  readonly onPlayAgainEndless?: () => void;
  readonly onBackToArena: () => void;
}

/** easeOutCubic, matching the 700ms count-up spec. */
function easeOutCubic(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - (1 - clamped) ** 3;
}

export function ResultScreen({
  summary,
  endlessSummary,
  gameId,
  botName,
  reduceMotion,
  onRematch,
  onPlayAgainEndless,
  onBackToArena,
}: ResultScreenProps) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const [levelUpOpen, setLevelUpOpen] = useState(summary?.leveledUp ?? false);

  const game = safeGame(gameId);
  const animatedRating = useCountUp(summary?.ratingAfter ?? 0, reduceMotion);

  if (endlessSummary) {
    const hasRounds = endlessSummary.roundsPlayed > 0;
    const accuracyDisplay = hasRounds
      ? `${Math.round(endlessSummary.accuracy * 100)}%`
      : '—';
    const avgLatencyDisplay =
      hasRounds && endlessSummary.meanLatencyMs > 0
        ? `${Math.round(endlessSummary.meanLatencyMs)} ms`
        : '—';

    return (
      <div className="flex min-h-[100dvh] flex-col bg-base text-text-primary">
        <TopBar
          left={<span className="text-sm font-bold text-text-primary">{game}</span>}
          right={
            <StatusBadge
              icon={<CheckIcon className="h-3 w-3" />}
              label="Endless · Unrated"
              tone="accent"
            />
          }
        />

        <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col gap-4 px-4 py-5">
          <div className="text-center">
            <div
              aria-hidden="true"
              className="mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full border border-accent/40 bg-accent-tint text-accent"
            >
              {endlessSummary.outcome === 'win' ? (
                <TrophyIcon className="h-7 w-7" />
              ) : endlessSummary.outcome === 'draw' ? (
                <HandshakeIcon className="h-7 w-7" />
              ) : (
                <MedalIcon className="h-7 w-7" />
              )}
            </div>
            <h1 className="text-xl font-bold text-text-primary">Endless Duel Complete</h1>
            <div className="mt-2 flex justify-center">
              <StatusBadge
                icon={<CheckIcon className="h-3 w-3" />}
                label="Endless Duel · Elo unchanged"
                tone="neutral"
              />
            </div>
            <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-text-primary">
              {endlessSummary.playerScore} — {endlessSummary.opponentScore}
            </p>
          </div>

          {endlessSummary.exhaustionCode === 'QUESTION_POOL_EXHAUSTED' ? (
            <div
              role="status"
              className="rounded-card border border-status-warn/40 bg-status-warn/10 px-3 py-2 text-center text-xs font-medium text-text-primary"
            >
              All fresh questions in this pool have been completed.
            </div>
          ) : null}

          <HudCard accent="primary">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">Rounds completed</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-text-primary">
                  {endlessSummary.roundsPlayed}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">Accuracy</div>
                <div className="font-mono text-2xl font-bold tabular-nums text-text-primary">
                  {accuracyDisplay}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">Avg response</div>
                <div className="font-mono text-lg font-bold tabular-nums text-text-primary">
                  {avgLatencyDisplay}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">XP earned</div>
                <div className="font-mono text-lg font-bold tabular-nums text-status-xp">
                  +{endlessSummary.xpGained}
                </div>
              </div>
            </div>
            <p className="mt-3 text-center text-xs text-text-muted">
              Practice run — K=0 (unrated). Your Elo rating is untouched.
            </p>
          </HudCard>

          <div className="pb-safe mt-auto space-y-2 pt-2">
            <Button
              variant="primary"
              onClick={onPlayAgainEndless ?? onRematch}
              className="w-full"
            >
              Play Again
            </Button>
            <Button onClick={onBackToArena} className="w-full">
              Return to Arena
            </Button>
          </div>
        </main>
      </div>
    );
  }

  if (!summary) {
    return null;
  }

  const roundedDelta = Math.round(summary.ratingDelta);
  const outcomeCopy = describeOutcome(summary, botName);

  return (
    <div className="flex min-h-[100dvh] flex-col bg-base text-text-primary">
      <TopBar
        left={<span className="text-sm font-bold text-text-primary">{game}</span>}
        right={
          <span className="rounded-full border border-subtle bg-surface-2 px-2.5 py-1 text-[11px] font-semibold text-text-secondary">
            {summary.rated ? 'Rated' : 'Unrated'}
          </span>
        }
      />

      <main className="mx-auto flex w-full max-w-[480px] flex-1 flex-col gap-4 px-4 py-5">
        {/* --- Outcome --------------------------------------------- */}
        <div className="text-center">
          <div
            aria-hidden="true"
            className={`mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full border ${
              summary.outcome === 'win'
                ? 'border-accent/40 bg-accent-tint text-accent'
                : summary.outcome === 'draw'
                  ? 'border-subtle bg-surface-2 text-text-secondary'
                  : 'border-subtle bg-surface-2 text-text-primary'
            }`}
          >
            {summary.outcome === 'win' ? (
              <TrophyIcon className="h-7 w-7" />
            ) : summary.outcome === 'draw' ? (
              <HandshakeIcon className="h-7 w-7" />
            ) : (
              <MedalIcon className="h-7 w-7" />
            )}
          </div>
          <h1 className="text-xl font-bold text-text-primary">
            {summary.outcome === 'win'
              ? 'You won'
              : summary.outcome === 'draw'
                ? 'Draw'
                : 'Good match'}
          </h1>
          <p className="mt-1 text-sm text-text-secondary">{outcomeCopy}</p>

          <p className="mt-3 font-mono text-3xl font-bold tabular-nums text-text-primary">
            {summary.playerScore} — {summary.opponentScore}
          </p>
        </div>

        {/* --- Rating panel ---------------------------------------- */}
        <HudCard accent="primary" className="space-y-3">
          <div className="flex items-baseline justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
              Rating
            </span>
            <span
              className={`font-mono text-sm font-bold tabular-nums ${
                roundedDelta > 0
                  ? 'text-status-success'
                  : roundedDelta < 0
                    ? 'text-status-error'
                    : 'text-text-secondary'
              }`}
            >
              {roundedDelta > 0 ? '+' : ''}
              {formatElo(roundedDelta)}
            </span>
          </div>

          <div className="flex items-center justify-center gap-3">
            <span className="font-mono text-2xl font-bold tabular-nums text-text-secondary">
              {formatElo(summary.ratingBefore)}
            </span>
            <span aria-hidden="true" className="text-text-muted">
              →
            </span>
            <span className="font-mono text-3xl font-bold tabular-nums text-text-primary">
              {formatElo(animatedRating)}
            </span>
          </div>

          {/* Transparency: always show the maths behind the delta. */}
          <dl className="grid grid-cols-2 gap-2 border-t border-subtle pt-3 text-xs">
            <div className="flex justify-between">
              <dt className="text-text-secondary">Expected</dt>
              <dd className="font-mono tabular-nums text-text-primary">
                {(summary.expectedScore * 100).toFixed(1)}%
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-text-secondary">K factor</dt>
              <dd className="font-mono tabular-nums text-text-primary">{summary.kFactor}</dd>
            </div>
          </dl>

          {!summary.rated ? (
            <p className="rounded-key border border-subtle bg-surface-2 px-3 py-2 text-center text-xs text-text-secondary">
              Practice Bot — K=0 (unrated). Your Elo is untouched.
            </p>
          ) : null}
        </HudCard>

        {/* --- Rewards strip ---------------------------------------- */}
        <div className="grid grid-cols-3 gap-2">
          <RewardTile label="XP" value={`+${summary.xpGained}`} tone="xp" />
          <RewardTile label="Streak" value={String(summary.streakResult.current)} tone="streak" />
          <RewardTile
            label="Rounds"
            value={`${summary.correctCount}/${summary.roundsPlayed}`}
            tone="neutral"
          />
        </div>

        {/* --- Actions ---------------------------------------------- */}
        <div className="pb-safe mt-auto space-y-2 pt-2">
          <Button variant="primary" onClick={onRematch} className="w-full">
            Rematch
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setReviewOpen(true)}>Review Rounds</Button>
            <Button onClick={onBackToArena}>Back to Arena</Button>
          </div>
        </div>
      </main>

      {/* --- Level-up ---------------------------------------------- */}
      <Modal open={levelUpOpen} onClose={() => setLevelUpOpen(false)} title="Level up!">
        <div className="space-y-3 text-center">
          <p className="text-sm text-text-secondary">
            You reached level{' '}
            <span className="font-mono font-bold tabular-nums text-accent">
              {summary.levelAfter}
            </span>
            .
          </p>
          <Button variant="primary" onClick={() => setLevelUpOpen(false)} className="w-full">
            Nice
          </Button>
        </div>
      </Modal>

      {/* --- Unlimited post-duel review ---------------------------- */}
      <Modal
        open={reviewOpen}
        onClose={() => setReviewOpen(false)}
        title={`Round review — ${game}`}
      >
        <RoundReview summary={summary} />
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function RewardTile({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: string;
  readonly tone: 'xp' | 'streak' | 'neutral';
}) {
  const toneClass =
    tone === 'xp'
      ? 'text-status-xp'
      : tone === 'streak'
        ? 'text-status-streak'
        : 'text-text-primary';

  return (
    <div className="flex flex-col items-center gap-1 rounded-card border border-subtle bg-surface p-3">
      <span className={`font-mono text-lg font-bold tabular-nums ${toneClass}`}>{value}</span>
      <span className="text-xs text-text-secondary">{label}</span>
    </div>
  );
}

/** Count-up animation; instant when motion is reduced. */
function useCountUp(target: number, reduceMotion: boolean): number {
  const [value, setValue] = useState(reduceMotion ? target : 0);

  useEffect(() => {
    if (reduceMotion) {
      setValue(target);
      return undefined;
    }

    let frame = 0;
    const start = performance.now();
    const duration = 700;

    const step = (now: number): void => {
      const t = (now - start) / duration;
      setValue(Math.round(target * easeOutCubic(t)));
      if (t < 1) frame = requestAnimationFrame(step);
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, reduceMotion]);

  return value;
}

/** Non-scolding outcome copy. */
function describeOutcome(summary: SettlementSummary, botName: string): string {
  if (summary.outcome === 'win') {
    return `You outplayed ${botName} ${summary.playerScore}–${summary.opponentScore}.`;
  }
  if (summary.outcome === 'draw') {
    return `Dead even at ${summary.playerScore}–${summary.opponentScore} — rematch?`;
  }
  return `${botName} edged you ${summary.opponentScore}–${summary.playerScore} — rematch?`;
}

function safeGame(gameId: string): string {
  if (!isGameId(gameId)) return 'Duel';
  return getGame(gameId).title;
}
