/**
 * Wave B shared board contracts.
 *
 * Boards own only in-round presentation/input state and delegate every piece
 * of scoring, adaptive routing and recording to the pure `src/domain/waveB`
 * engines. The lazy `WaveBSession` shell owns settlement, abort confirm and the
 * shared result card.
 */

import type { ReactNode } from 'react';

import type { EngineTrialOutcome } from '../../domain/waveB/recordWaveB';
import type { GameId, SubType } from '../../domain/types';

/** What a finished board hands back to the session shell. */
export interface WaveBBoardCompletion {
  /** Engine trial rows BEFORE session identity is attached. */
  readonly records: readonly EngineTrialOutcome[];
  /** Headline 0–100 score (engine-derived, never re-invented in React). */
  readonly score: number;
  /** Headline accuracy in [0, 1]. */
  readonly accuracy: number;
  /**
   * Optional explicit label for the headline accuracy tile. Defaults to
   * "Session Accuracy"; G05 overrides it with its F1-based match score.
   */
  readonly accuracyLabel?: string;
  readonly avgLatencyMs: number;
  readonly medianLatencyMs: number;
  /**
   * Number of latency observations behind avg/median. Zero means the player
   * made no presses, so latency tiles must render an em dash rather than 0 ms.
   */
  readonly latencySampleCount?: number;
  /** Board-specific result breakdown rendered inside the shared result card. */
  readonly details?: ReactNode;
}

export interface WaveBBoardProps {
  readonly seed: number;
  readonly level: number;
  /** Exact selected sub-type; passed to both the engine and settlement. */
  readonly subType: SubType;
  readonly soundEnabled: boolean;
  readonly hapticsEnabled: boolean;
  readonly reduceMotion: boolean;
  readonly onComplete: (completion: WaveBBoardCompletion) => void;
}

/** The descriptor App hands to the lazily-loaded Wave B session shell. */
export interface WaveBLaunchRequest {
  readonly gameId: GameId;
  readonly subType: SubType;
  /** Adaptive level at launch; Play Again refreshes it from the settlement. */
  readonly level: number;
  readonly seed: number;
  readonly source: 'arena' | 'train';
}
