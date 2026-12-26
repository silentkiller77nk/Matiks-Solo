/**
 * Shared Wave B result card.
 *
 * Purely presentational: every number (score, accuracy, latencies, XP, streak,
 * SkillState deltas) is supplied by the board completion + the persisted
 * settlement result. Nothing is recomputed here.
 *
 * A Wave B solo session is always unrated: the card states
 * "Solo Practice · Elo unchanged" explicitly, and never shows an Elo delta.
 */

import { useState } from 'react';

import { getCategory, getGame, getSubType, getTechnique } from '../../domain/registry';
import type { GameId, SubType } from '../../domain/types';
import type { SoloRunSummary } from '../../domain/soloContinuity';
import type { WaveBCommitResult, SkillDeltaDirection } from '../../state/waveBSettlement';
import { TrophyIcon } from '../icons';
import { AccentBar, Button, HudCard, Modal, TopBar } from '../ui';
import type { WaveBBoardCompletion } from './boardTypes';

export interface WaveBResultCardProps {
  readonly gameId: GameId;
  readonly subType: SubType;
  readonly completion: WaveBBoardCompletion;
  readonly outcome: WaveBCommitResult;
  /** "Back to Arena" or "Back to Train". */
  readonly backLabel: string;
  readonly onPlayAgain: () => void;
  readonly onBack: () => void;
  /** Phase 5B optional cumulative summary for Continuous Solo runs. */
  readonly continuousSummary?: SoloRunSummary;
  readonly onContinueNextSet?: () => void;
}

function directionMeta(direction: SkillDeltaDirection): {
  readonly arrow: string;
  readonly label: string;
  readonly className: string;
} {
  if (direction === 'up') return { arrow: '↑', label: 'up', className: 'text-brand-lime' };
  if (direction === 'down') return { arrow: '↓', label: 'down', className: 'text-status-error' };
  return { arrow: '→', label: 'hold', className: 'text-text-secondary' };
}

function streakLabel(outcome: string): string {
  switch (outcome) {
    case 'started':
      return 'Streak started';
    case 'advanced':
      return 'Streak extended';
    case 'shielded':
      return 'Streak shielded';
    case 'noop':
      return 'Streak already counted today';
    case 'broken':
      return 'Streak reset';
    default:
      return 'Streak unchanged';
  }
}

function formatLatency(ms: number, sampleCount: number | undefined): string {
  if (sampleCount === 0) return '—';
  if (sampleCount === undefined && ms <= 0) return '—';
  return `${Math.round(ms)} ms`;
}

function failureMessage(reason: string): string {
  switch (reason) {
    case 'not_ready':
      return 'Your save is still loading, so this session was not recorded.';
    case 'corrupt':
      return 'Your save file is unreadable, so this session was not written. Recover your save before playing more.';
    case 'invalid':
      return 'This session could not be validated and was not recorded.';
    case 'persist_failed':
      return 'The browser refused to save this session on this device.';
    default:
      return 'This session was not recorded.';
  }
}

export function WaveBResultCard({
  gameId,
  subType,
  completion,
  outcome,
  backLabel,
  onPlayAgain,
  onBack,
  continuousSummary,
  onContinueNextSet,
}: WaveBResultCardProps) {
  const game = getGame(gameId);
  const subTypeDef = getSubType(subType);

  const leveledUp = outcome.ok && outcome.info.rewards.leveledUp;
  const [levelUpOpen, setLevelUpOpen] = useState<boolean>(leveledUp);

  const categoryDelta = outcome.ok ? outcome.info.skillDelta : null;
  const categoryDir = categoryDelta ? directionMeta(categoryDelta.categoryDelta) : null;
  const techniqueDir =
    categoryDelta && categoryDelta.techniqueDelta
      ? directionMeta(categoryDelta.techniqueDelta)
      : null;

  return (
    <div className="flex min-h-[100dvh] flex-col bg-base text-text-primary">
      <TopBar
        left={
          <span className="font-mono text-xs font-semibold tabular-nums text-text-muted">
            {game.code}
          </span>
        }
        center={<span className="text-sm font-bold text-text-primary">{game.title}</span>}
        right={<AccentBar categoryId={game.primaryCategory} className="w-8" />}
      />

      <div className="pb-safe mx-auto w-full max-w-md flex-1 space-y-4 px-4 py-5">
        {/* --- Badges ------------------------------------------------ */}
        <header className="space-y-2">
          <h1 className="text-xl font-bold text-text-primary">{game.title}</h1>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-subtle bg-surface-2 px-3 py-1 text-xs font-semibold text-category-attention">
              {subTypeDef.label}
            </span>
            <span
              data-testid="waveb-elo-badge"
              className="rounded-full border border-subtle bg-surface-2 px-3 py-1 text-xs font-semibold text-text-secondary"
            >
              Solo Practice · Elo unchanged
            </span>
          </div>
        </header>

        {/* --- Headline stats ---------------------------------------- */}
        <HudCard accent="primary">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
              <div className="text-[11px] text-text-muted">Score</div>
              <div className="font-mono text-2xl font-black tabular-nums text-text-primary">
                {Math.round(completion.score)}
                <span className="ml-0.5 text-xs font-semibold text-text-muted">/100</span>
              </div>
            </div>
            <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
              <div className="text-[11px] text-text-muted">
                {completion.accuracyLabel ?? 'Session Accuracy'}
              </div>
              <div className="font-mono text-2xl font-black tabular-nums text-text-primary">
                {Math.round(completion.accuracy * 100)}%
              </div>
            </div>
            <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
              <div className="text-[11px] text-text-muted">Avg latency</div>
              <div className="font-mono text-base font-bold tabular-nums text-text-primary">
                {formatLatency(completion.avgLatencyMs, completion.latencySampleCount)}
              </div>
            </div>
            <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
              <div className="text-[11px] text-text-muted">Median latency</div>
              <div className="font-mono text-base font-bold tabular-nums text-text-primary">
                {formatLatency(completion.medianLatencyMs, completion.latencySampleCount)}
              </div>
            </div>
          </div>
        </HudCard>

        {/* --- Persistence / rewards --------------------------------- */}
        {outcome.ok ? (
          <HudCard className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">XP gained</div>
                <div className="font-mono text-lg font-black tabular-nums text-status-xp">
                  +{outcome.info.rewards.xpGained} XP
                </div>
                <div className="text-[10px] text-text-muted">
                  Level {outcome.info.rewards.levelBefore} → {outcome.info.rewards.levelAfter}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-3 py-2.5">
                <div className="text-[11px] text-text-muted">Streak</div>
                <div className="text-sm font-bold text-text-primary">
                  {streakLabel(outcome.info.rewards.streakResult.outcome)}
                </div>
                <div className="font-mono text-[10px] tabular-nums text-text-muted">
                  {outcome.info.rewards.streakResult.state.current}{' '}
                  {outcome.info.rewards.streakResult.state.current === 1 ? 'day' : 'days'}
                  {outcome.info.rewards.streakXpGranted > 0
                    ? ` · +${outcome.info.rewards.streakXpGranted} streak XP`
                    : ''}
                </div>
              </div>
            </div>

            {/* SkillState deltas — exact category + technique updated */}
            {categoryDelta && categoryDir ? (
              <div data-testid="waveb-skill-delta" className="mt-3 space-y-1.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  Skill updated
                </h2>
                <div className="flex items-center justify-between gap-2 rounded-key border border-subtle bg-surface-2 px-3 py-2 text-xs">
                  <span className="font-medium text-text-primary">
                    {getCategory(categoryDelta.categoryId).label} Skill
                  </span>
                  <span className="flex items-center gap-1.5 font-mono tabular-nums">
                    <span className="text-text-secondary">L{categoryDelta.categoryBefore}</span>
                    <span className="text-text-muted">→</span>
                    <span className="font-bold text-text-primary">L{categoryDelta.categoryAfter}</span>
                    <span className={`font-bold ${categoryDir.className}`}>
                      {categoryDir.arrow} {categoryDir.label}
                    </span>
                  </span>
                </div>
                {categoryDelta.techniqueId !== null &&
                categoryDelta.techniqueBefore !== null &&
                categoryDelta.techniqueAfter !== null &&
                categoryDelta.techniqueDelta !== null &&
                techniqueDir ? (
                  <div className="flex items-center justify-between gap-2 rounded-key border border-subtle bg-surface-2 px-3 py-2 text-xs">
                    <span className="font-medium text-text-primary">
                      {getTechnique(categoryDelta.techniqueId).label}
                    </span>
                    <span className="flex items-center gap-1.5 font-mono tabular-nums">
                      <span className="text-text-secondary">L{categoryDelta.techniqueBefore}</span>
                      <span className="text-text-muted">→</span>
                      <span className="font-bold text-text-primary">
                        L{categoryDelta.techniqueAfter}
                      </span>
                      <span className={`font-bold ${techniqueDir.className}`}>
                        {techniqueDir.arrow} {techniqueDir.label}
                      </span>
                    </span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </HudCard>
        ) : (
          <div
            role="alert"
            data-testid="waveb-persist-failure"
            className="rounded-card border border-status-error/50 bg-status-error/10 px-3 py-2 text-xs text-text-primary"
          >
            <span className="font-bold text-status-error">Not saved · </span>
            {failureMessage(outcome.reason)}
          </div>
        )}

        {/* --- Board-specific review --------------------------------- */}
        {completion.details ? (
          <section aria-label="Session review">{completion.details}</section>
        ) : null}

        {/* --- Continuous run cumulative strip ----------------------- */}
        {continuousSummary ? (
          <HudCard>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-text-secondary">
              Continuous Run
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-key border border-subtle bg-surface-2 px-2.5 py-2 text-center">
                <div className="text-[10px] text-text-muted">Sets completed</div>
                <div className="font-mono text-lg font-bold tabular-nums text-text-primary">
                  {continuousSummary.setsCompleted}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-2.5 py-2 text-center">
                <div className="text-[10px] text-text-muted">Total trials</div>
                <div className="font-mono text-lg font-bold tabular-nums text-text-primary">
                  {continuousSummary.totalTrialsCompleted}
                </div>
              </div>
              <div className="rounded-key border border-subtle bg-surface-2 px-2.5 py-2 text-center">
                <div className="text-[10px] text-text-muted">Cumulative accuracy</div>
                <div className="font-mono text-lg font-bold tabular-nums text-text-primary">
                  {continuousSummary.totalTrialsCompleted === 0
                    ? '—'
                    : `${Math.round(continuousSummary.accuracy * 100)}%`}
                </div>
              </div>
            </div>
          </HudCard>
        ) : null}

        {/* --- Actions ----------------------------------------------- */}
        <div className="space-y-2 pt-1">
          {onContinueNextSet ? (
            <Button variant="primary" className="min-h-14 w-full" onClick={onContinueNextSet}>
              Next Set
            </Button>
          ) : null}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button
              variant={onContinueNextSet ? 'secondary' : 'primary'}
              className="min-h-14 w-full"
              onClick={onPlayAgain}
            >
              Play Again
            </Button>
            <Button className="min-h-14 w-full" onClick={onBack}>
              {backLabel}
            </Button>
          </div>
        </div>

        {/* --- Level-up celebration ---------------------------------- */}
        <Modal open={levelUpOpen} onClose={() => setLevelUpOpen(false)} title="Level up!">
          {outcome.ok && outcome.info.rewards.leveledUp ? (
            <div className="space-y-4">
              <div className="text-center">
                <div
                  aria-hidden="true"
                  className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-accent/40 bg-accent-tint text-accent"
                >
                  <TrophyIcon className="h-7 w-7" />
                </div>
                <p className="mt-2 text-lg font-bold text-accent">
                  Level {outcome.info.rewards.levelAfter}!
                </p>
                <p className="mt-1 text-sm text-text-secondary">
                  You moved up from Level {outcome.info.rewards.levelBefore}. Keep training to climb
                  further.
                </p>
              </div>
              <Button
                variant="primary"
                className="w-full"
                onClick={() => setLevelUpOpen(false)}
              >
                Continue
              </Button>
            </div>
          ) : (
            <p className="text-sm text-text-secondary">Keep going!</p>
          )}
        </Modal>
      </div>
    </div>
  );
}

export default WaveBResultCard;
