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

import { getGame, getSubType } from '../../domain/registry';
import { toLocalDateKey } from '../../domain/streak';
import { attachSessionIdentity } from '../../domain/waveB';
import type {
  WaveBSessionCommitInput,
  WaveBCommitResult,
  WaveCSessionCommitInput,
} from '../../state/waveBSettlement';
import { Button, Modal } from '../ui';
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
}

interface AttemptState {
  readonly id: number;
  readonly seed: number;
  readonly level: number;
}

function safeGameInfo(gameId: string): { readonly code: string; readonly title: string } {
  try {
    const game = getGame(gameId as never);
    return { code: game.code, title: game.title };
  } catch {
    return { code: '—', title: 'Wave B Session' };
  }
}

function safeSubTypeLabel(subType: string): string {
  try {
    return getSubType(subType as never).label;
  } catch {
    return subType;
  }
}

export function WaveBSession({
  request,
  soundEnabled,
  hapticsEnabled,
  reduceMotion,
  commitWaveBSession,
  commitWaveCSession,
  onExit,
}: WaveBSessionProps) {
  const [attempt, setAttempt] = useState<AttemptState>({
    id: 0,
    seed: request.seed,
    level: request.level,
  });
  const [phase, setPhase] = useState<'playing' | 'result'>('playing');
  const [completion, setCompletion] = useState<WaveBBoardCompletion | null>(null);
  const [outcome, setOutcome] = useState<WaveBCommitResult | null>(null);
  const [abortOpen, setAbortOpen] = useState(false);

  const startedAtRef = useRef(0);
  const settledRef = useRef<number | null>(null);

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

      setCompletion(boardCompletion);
      setOutcome(result);
      setPhase('result');
    },
    [attempt.id, attempt.level, commitWaveBSession, commitWaveCSession, request.gameId, request.subType],
  );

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
    <div
      className="min-h-dvh bg-base text-text-primary"
      style={{ backgroundColor: '#121313' }}
    >
      {phase === 'result' && completion !== null && outcome !== null ? (
        <WaveBResultCard
          gameId={request.gameId}
          subType={request.subType}
          completion={completion}
          outcome={outcome}
          backLabel={backLabel}
          onPlayAgain={handlePlayAgain}
          onBack={() => onExit(request.source)}
        />
      ) : (
        <div className="mx-auto w-full max-w-lg px-4 pb-8 pt-4">
          {/* --- Session header (no bottom nav / rail inside a session) */}
          <header className="mb-4 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setAbortOpen(true)}
              aria-label="Abort session and go back"
              className="inline-flex min-h-12 items-center justify-center rounded-card border border-subtle bg-elevated px-3 text-xs font-semibold text-text-primary transition-colors hover:bg-keypad focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime"
            >
              ← Back
            </button>
            <div className="min-w-0 flex-1 text-center">
              <div className="truncate text-sm font-bold text-text-primary">
                {gameInfo.title}
              </div>
              <div className="truncate text-[11px] text-text-secondary">
                {subTypeLabel} · Lv {attempt.level}
              </div>
            </div>
            <span className="hidden shrink-0 rounded-full border border-subtle bg-hud px-2.5 py-1 text-[10px] font-semibold text-text-secondary sm:inline-block">
              Solo Practice · Elo unchanged
            </span>
          </header>

          <p className="mb-3 rounded-card border border-subtle bg-elevated px-3 py-2 text-center text-[11px] font-medium text-text-secondary">
            Solo Practice · Updates Skill, XP &amp; Metrics · Elo unchanged
          </p>

          <main className="rounded-card border border-subtle bg-card p-4">{board}</main>
        </div>
      )}

      {/* --- Abort confirmation (mid-session only) -------------------- */}
      <Modal
        open={abortOpen}
        onClose={() => setAbortOpen(false)}
        title="Abort this session?"
      >
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            This session is still in progress. Aborting discards it — no partial
            attempts, XP, skill changes or logs are saved for an unfinished session.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setAbortOpen(false)}>Keep playing</Button>
            <Button
              variant="danger"
              onClick={() => {
                setAbortOpen(false);
                onExit(request.source);
              }}
            >
              Abort session
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

export default WaveBSession;
