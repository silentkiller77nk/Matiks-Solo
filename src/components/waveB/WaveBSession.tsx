/**
 * Wave B session shell (lazy-loaded).
 *
 * Owns the in-session lifecycle: renders the selected Wave B/C board with
 * the exact selected sub-type, collects its engine-derived completion, attaches
 * the session identity ONCE, settles through `commitWaveBSession` exactly once,
 * and shows the shared result card. Aborting mid-session discards everything:
 * no partial attempts, logs, XP or skill changes are ever written.
 *
 * This module is loaded via `React.lazy()` so Wave B/C boards stay out of
 * the main entry chunk until a player actually launches a Wave B session.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

import { getGame, getSubType, isGameId, isSubTypeId } from '../../domain/registry';
import { toLocalDateKey } from '../../domain/streak';
import { buildCanonicalFingerprint } from '../../domain/questionUniqueness';
import {
  advanceSoloSet,
  createSoloContinuityState,
  summarizeSoloRun,
} from '../../domain/soloContinuity';
import type {
  SoloContinuityState,
  SoloRunMode,
  SoloRunSummary,
} from '../../domain/soloContinuity';
import type { GameId } from '../../domain/types';
import { attachSessionIdentity } from '../../domain/waveB';
import type {
  WaveBSessionCommitInput,
  WaveBCommitResult,
  WaveCSessionCommitInput,
} from '../../state/waveBSettlement';
import { BottomSheet, Button, TopBar } from '../ui';
import type { WaveBBoardCompletion, WaveBLaunchRequest } from './boardTypes';
import { AttentionSwitchBoard } from './AttentionSwitchBoard';
import { DualNBackBoard } from './DualNBackBoard';
import { ReactionMasterBoard } from './ReactionMasterBoard';
import { SpatialRotationBoard } from './SpatialRotationBoard';
import { StroopBoard } from './StroopBoard';
import { VisualMemoryBoard } from './VisualMemoryBoard';
import { WaveBResultCard } from './WaveBResultCard';

export interface WaveBSessionProps {
  readonly request: WaveBLaunchRequest;
  readonly soundEnabled: boolean;
  readonly hapticsEnabled: boolean;
  readonly reduceMotion: boolean;
  readonly commitWaveBSession: (input: WaveBSessionCommitInput) => WaveBCommitResult;
  readonly commitWaveCSession?: (input: WaveCSessionCommitInput) => WaveBCommitResult;
  readonly onExit: (destination: 'arena' | 'train') => void;
  /** Phase 5B; defaults to `'standard'` so existing callers stay unchanged. */
  readonly runMode?: SoloRunMode;
  readonly initialFingerprints?: readonly string[];
  readonly onPersistFingerprints?: (gameId: GameId, fingerprints: readonly string[]) => void;
}

interface AttemptState {
  readonly id: number;
  readonly seed: number;
  readonly level: number;
}

function safeGameInfo(gameId: string): { readonly code: string; readonly title: string } {
  if (!isGameId(gameId)) return { code: '—', title: 'Solo Session' };
  const game = getGame(gameId);
  return { code: game.code, title: game.title };
}

function safeSubTypeLabel(subType: string): string {
  if (!isSubTypeId(subType)) return subType;
  return getSubType(subType).label;
}

export function WaveBSession({
  request,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  commitWaveBSession,
  commitWaveCSession,
  onExit,
  runMode = 'standard',
  initialFingerprints,
  onPersistFingerprints,
}: WaveBSessionProps) {
  const isContinuous = runMode === 'continuous';
  const [attempt, setAttempt] = useState<AttemptState>({
    id: 0,
    seed: request.seed,
    level: request.level,
  });
  const [continuity, setContinuity] = useState<SoloContinuityState>(() =>
    createSoloContinuityState({
      gameId: request.gameId,
      subType: request.subType,
      level: request.level,
      mode: runMode,
      initialFingerprints,
    }),
  );
  const [continuousSummary, setContinuousSummary] = useState<SoloRunSummary | undefined>(
    undefined,
  );
  const [phase, setPhase] = useState<'playing' | 'result'>('playing');
  const [completion, setCompletion] = useState<WaveBBoardCompletion | null>(null);
  const [outcome, setOutcome] = useState<WaveBCommitResult | null>(null);
  const [abortOpen, setAbortOpen] = useState(false);

  const startedAtRef = useRef(0);
  const settledRef = useRef<number | null>(null);
  const continuityRef = useRef<SoloContinuityState>(continuity);
  const nextSeedRef = useRef<number>(request.seed);

  useEffect(() => {
    continuityRef.current = continuity;
  }, [continuity]);

  /* --- clock for the active attempt (never read inside render) ------- */
  useEffect(() => {
    startedAtRef.current = Date.now();
  }, [attempt.id]);

  const handleComplete = useCallback(
    (boardCompletion: WaveBBoardCompletion): void => {
      // Exactly-once settlement per attempt.
      if (settledRef.current === attempt.id) return;
      settledRef.current = attempt.id;

      const endedAtMs = Date.now();
      const startedAtMs = startedAtRef.current > 0 ? startedAtRef.current : endedAtMs;
      const dayKey = toLocalDateKey(new Date(endedAtMs));

      // The EXACT selected sub-type is attached to every trial and passed to
      // settlement, so the domain routes category/technique/weakness correctly.
      const trials = attachSessionIdentity(
        boardCompletion.records,
        request.subType,
        attempt.level,
      );

      let result: WaveBCommitResult;
      try {
        const input = {
          gameId: request.gameId,
          subType: request.subType,
          level: attempt.level,
          startedAtMs,
          endedAtMs,
          dayKey,
          trials,
          score: boardCompletion.score,
        };
        if (request.gameId === 'spatial_rotation' || request.gameId === 'attention_switch') {
          if (!commitWaveCSession) throw new Error('Wave C settlement is not configured');
          result = commitWaveCSession(input);
        } else {
          result = commitWaveBSession(input);
        }
      } catch (error) {
        result = {
          ok: false,
          reason: 'invalid',
          error: error instanceof Error ? error.message : String(error),
        };
      }

      const setFingerprint = buildCanonicalFingerprint({
        gameId: request.gameId,
        subType: request.subType,
        parameters: { seed: attempt.seed, level: attempt.level },
      });
      onPersistFingerprints?.(request.gameId, [setFingerprint]);

      if (isContinuous) {
        const trialsCompleted = boardCompletion.records.length;
        const correctCount = boardCompletion.records.filter((record) => record.correct).length;
        const advanced = advanceSoloSet(
          continuityRef.current,
          {
            trialsCompleted,
            correctCount,
            setFingerprints: [setFingerprint],
          },
          request.seed,
        );
        continuityRef.current = advanced.state;
        nextSeedRef.current = advanced.nextSeed;
        setContinuity(advanced.state);
        setContinuousSummary(summarizeSoloRun(advanced.state));
      }

      setCompletion(boardCompletion);
      setOutcome(result);
      setPhase('result');
    },
    [
      attempt.id,
      attempt.level,
      attempt.seed,
      commitWaveBSession,
      commitWaveCSession,
      isContinuous,
      onPersistFingerprints,
      request.gameId,
      request.seed,
      request.subType,
    ],
  );

  const handleContinueNextSet = useCallback((): void => {
    const nextId = attempt.id + 1;
    const nextLevel =
      outcome !== null && outcome.ok ? outcome.info.skillDelta.categoryAfter : attempt.level;

    startedAtRef.current = Date.now();
    settledRef.current = null;
    setAbortOpen(false);
    setCompletion(null);
    setOutcome(null);
    setPhase('playing');
    setAttempt({ id: nextId, seed: Math.max(1, nextSeedRef.current), level: nextLevel });
  }, [attempt.id, attempt.level, outcome]);

  const handlePlayAgain = useCallback((): void => {
    const nextId = attempt.id + 1;
    const nextLevel =
      outcome !== null && outcome.ok ? outcome.info.skillDelta.categoryAfter : attempt.level;
    // Fresh seed per retry; Date.now() is read inside the handler only.
    const nextSeed = Math.max(
      1,
      (Math.floor(Date.now()) + nextId * 7919) % 2_147_483_647,
    );

    startedAtRef.current = Date.now();
    settledRef.current = null;
    setAbortOpen(false);
    setCompletion(null);
    setOutcome(null);
    setPhase('playing');
    setAttempt({ id: nextId, seed: nextSeed, level: nextLevel });
  }, [attempt.id, attempt.level, outcome]);

  const gameInfo = safeGameInfo(request.gameId);
  const subTypeLabel = safeSubTypeLabel(request.subType);
  const backLabel = request.source === 'train' ? 'Back to Train' : 'Back to Arena';

  const boardProps = {
    seed: attempt.seed,
    level: attempt.level,
    subType: request.subType,
    soundEnabled,
    hapticsEnabled,
    reduceMotion,
    onComplete: handleComplete,
  } as const;

  let board: JSX.Element;
  switch (request.gameId) {
    case 'dual_n_back':
      board = <DualNBackBoard key={attempt.id} {...boardProps} />;
      break;
    case 'stroop_challenge':
      board = <StroopBoard key={attempt.id} {...boardProps} />;
      break;
    case 'reaction_master':
      board = <ReactionMasterBoard key={attempt.id} {...boardProps} />;
      break;
    case 'visual_memory':
      board = <VisualMemoryBoard key={attempt.id} {...boardProps} />;
      break;
    case 'spatial_rotation':
      board = <SpatialRotationBoard key={attempt.id} {...boardProps} />;
      break;
    case 'attention_switch':
      board = <AttentionSwitchBoard key={attempt.id} {...boardProps} />;
      break;
    default:
      board = (
        <div className="space-y-3 rounded-card border border-status-error/40 bg-status-error/10 p-4 text-sm text-text-primary">
          <p>This Wave B game is not available yet.</p>
          <Button className="w-full" onClick={() => onExit(request.source)}>
            {backLabel}
          </Button>
        </div>
      );
      break;
  }

  return (
    <div className="flex min-h-[100dvh] flex-col bg-base text-text-primary">
      {phase === 'result' && completion !== null && outcome !== null ? (
        <WaveBResultCard
          gameId={request.gameId}
          subType={request.subType}
          completion={completion}
          outcome={outcome}
          backLabel={backLabel}
          onPlayAgain={handlePlayAgain}
          onBack={() => onExit(request.source)}
          continuousSummary={isContinuous ? continuousSummary : undefined}
          onContinueNextSet={isContinuous ? handleContinueNextSet : undefined}
        />
      ) : (
        <>
          <TopBar
            left={
              <button
                type="button"
                onClick={() => setAbortOpen(true)}
                aria-label="Abort session and go back"
                className="inline-flex min-h-12 items-center justify-center rounded-key border border-subtle bg-surface-2 px-3 text-xs font-semibold text-text-primary transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                ← Back
              </button>
            }
            center={
              <div className="min-w-0 text-center">
                <div className="truncate text-sm font-bold text-text-primary">
                  {gameInfo.title}
                </div>
                <div className="truncate text-[11px] font-medium text-text-secondary">
                  {subTypeLabel} · Lv {attempt.level}
                </div>
              </div>
            }
            right={
              isContinuous ? (
                <span className="rounded-full border border-accent/40 bg-accent-tint px-2 py-0.5 font-mono text-[10px] font-semibold text-accent">
                  Continuous · Set {continuity.setIndex + 1}
                </span>
              ) : (
                <span className="rounded-full border border-subtle bg-surface-2 px-2 py-0.5 font-mono text-[10px] font-semibold text-text-muted">
                  {gameInfo.code}
                </span>
              )
            }
          />

          <div className="pb-safe mx-auto flex w-full max-w-lg flex-1 flex-col px-4 pb-6 pt-3">
            <p className="mb-3 rounded-card border border-subtle bg-surface-2 px-3 py-2 text-center text-[11px] font-medium text-text-secondary">
              Solo Practice · Updates Skill, XP &amp; Metrics · Elo unchanged
            </p>

            <main className="rounded-card border border-subtle bg-surface p-4">{board}</main>
          </div>
        </>
      )}

      {/* --- Pause / Exit confirmation sheet (mid-session only) ----- */}
      <BottomSheet
        open={abortOpen}
        onClose={() => setAbortOpen(false)}
        title="Abort this session?"
      >
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            {isContinuous
              ? 'Your completed sets are already saved. Exiting now ends only the current in-progress set without saving.'
              : 'Exiting now ends this incomplete session without saving partial attempts, XP, skill changes, or logs.'}
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            <Button variant="primary" onClick={() => setAbortOpen(false)}>
              Resume
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setAbortOpen(false);
                onExit(request.source);
              }}
            >
              End session
            </Button>
          </div>
        </div>
      </BottomSheet>
    </div>
  );
}

export default WaveBSession;
