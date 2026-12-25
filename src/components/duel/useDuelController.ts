/**
 * useDuelController — the ONE controller driving a duel.
 *
 * A thin React shell over the pure functions in `duelFlow.ts`. It owns no duel
 * logic of its own: phase, scores, rounds and the deadline all live in
 * `duelReducer`'s state, and every derived value comes from `projectDuel`.
 *
 * Timers are the only impure part, and they are funnelled through one tick plus
 * a small phase scheduler, so a single clock drives the countdown, the G02 digit
 * reveal, the bot's answer and round progression.
 *
 * G02 two-phase rounds: the reveal runs INSIDE the deadline the reducer already
 * set, so recall never loses answer time — see `duelTiming.ts`.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { GeneratedItem } from '../../domain/generators';
import type { RatingTable } from '../../domain/elo';
import type { GameId, GameMode } from '../../domain/types';

import {
  FEEDBACK_MS,
  LOADING_MS,
  MATCHMAKING_MS,
  chooseAnswer,
  clearInput,
  createDuelFlow,
  foundMatch,
  isBotAnswerDue,
  nextRound,
  preload,
  projectDuel,
  pushKey,
  readyRound,
  settleDuel,
  startOfflineDuel,
  submitAnswer,
  submitBotAnswer,
  tick,
  timeoutRound,
} from './duelFlow';
import type { DuelFlow, DuelView } from './duelFlow';

/** Tick interval. Fast enough for a smooth countdown, cheap enough to idle. */
const TICK_MS = 100;

/** Stable default clock so effect dependencies never change between renders. */
const defaultNow = (): number => Date.now();

export interface UseDuelControllerOptions {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly items: readonly GeneratedItem[];
  readonly ratings: RatingTable;
  /** Clock injection point; defaults to `Date.now`. */
  readonly now?: () => number;
  readonly matchmakingMs?: number;
  readonly loadingMs?: number;
  readonly feedbackMs?: number;
  /** Called once the match has settled, with the final flow. */
  readonly onSettled?: (flow: DuelFlow) => void;
}

export interface DuelControllerResult {
  readonly flow: DuelFlow;
  readonly view: DuelView;
  pushKey: (key: string) => void;
  submit: () => void;
  choose: (value: string) => void;
  clear: () => void;
  cancel: () => void;
}

/* ------------------------------------------------------------------ */
/* Hook                                                                */
/* ------------------------------------------------------------------ */

export function useDuelController(options: UseDuelControllerOptions): DuelControllerResult {
  const {
    gameId,
    mode,
    items,
    ratings,
    now = defaultNow,
    matchmakingMs = MATCHMAKING_MS,
    loadingMs = LOADING_MS,
    feedbackMs = FEEDBACK_MS,
    onSettled,
  } = options;

  const [flow, setFlow] = useState<DuelFlow>(() => {
    const nowMs = now();
    const initial = createDuelFlow({ gameId, mode, items, ratings, nowMs });
    // The opponent is a local bot — enter active play immediately when the
    // caller has not explicitly injected a matchmaking/loading delay.
    return matchmakingMs <= 0 && loadingMs <= 0
      ? startOfflineDuel(initial, nowMs)
      : initial;
  });

  /** Wall-clock ms at which the current round opened. */
  const roundOpenedAtRef = useRef<number>(0);
  const settledRef = useRef(false);
  const cancelledRef = useRef(false);

  const view = useMemo(() => projectDuel(flow), [flow]);

  /* --- phase scheduler -------------------------------------------- */
  useEffect(() => {
    if (cancelledRef.current) return undefined;

    const phase = flow.duel.phase;

    if (phase === 'QUEUED') {
      const timer = setTimeout(() => setFlow((prev) => foundMatch(prev, now())), matchmakingMs);
      return () => clearTimeout(timer);
    }

    if (phase === 'FOUND') {
      const timer = setTimeout(() => setFlow((prev) => preload(prev, now())), 250);
      return () => clearTimeout(timer);
    }

    if (phase === 'LOADING') {
      const timer = setTimeout(() => {
        roundOpenedAtRef.current = now();
        setFlow((prev) => readyRound(prev, now()));
      }, loadingMs);
      return () => clearTimeout(timer);
    }

    if (phase === 'ROUND_RESOLVED') {
      const timer = setTimeout(() => {
        roundOpenedAtRef.current = now();
        setFlow((prev) => tick(nextRound(prev, now()), 0));
      }, feedbackMs);
      return () => clearTimeout(timer);
    }

    if (phase === 'MATCH_ENDED' && !settledRef.current) {
      settledRef.current = true;
      const settled = settleDuel(flow, now());
      onSettled?.(settled);
      setFlow(settled);
    }

    return undefined;
  }, [flow, matchmakingMs, loadingMs, feedbackMs, now, onSettled]);

  /* --- single clock: countdown, reveal, deadline ------------------- */
  useEffect(() => {
    if (cancelledRef.current) return undefined;
    if (flow.duel.phase !== 'ROUND_ACTIVE') return undefined;

    const interval = setInterval(() => {
      const current = now();
      const elapsed = current - roundOpenedAtRef.current;

      setFlow((prev) => {
        if (prev.duel.phase !== 'ROUND_ACTIVE') return prev;

        const deadline = prev.duel.deadlineMs;

        // The bot answers on its own schedule. A round only resolves once both
        // participants have submitted, so this must run every tick.
        let next = isBotAnswerDue(prev, current) ? submitBotAnswer(prev, current) : prev;

        if (next.duel.phase !== 'ROUND_ACTIVE') return tick(next, elapsed);

        if (deadline !== null && current >= deadline) {
          return tick(timeoutRound(next, current), elapsed);
        }

        return tick(next, elapsed);
      });
    }, TICK_MS);

    return () => clearInterval(interval);
  }, [flow.duel.phase, flow.duel.roundIndex, now]);

  /* --- keep the round clock aligned with the reducer --------------- */
  useEffect(() => {
    if (flow.duel.phase !== 'ROUND_ACTIVE') return;
    const startedAt = flow.duel.roundStartedAtMs;
    if (startedAt !== null && startedAt !== roundOpenedAtRef.current) {
      roundOpenedAtRef.current = startedAt;
    }
  }, [flow.duel.phase, flow.duel.roundStartedAtMs, flow.duel.roundIndex]);

  /* --- input handlers ---------------------------------------------- */
  const handlePushKey = useCallback(
    (key: string) => {
      if (cancelledRef.current) return;
      setFlow((prev) => {
        if (prev.duel.phase !== 'ROUND_ACTIVE') return prev;
        // G02: the keypad stays locked until the reveal finishes.
        if (projectDuel(prev).memorizing) return prev;
        return pushKey(prev, key, prev.duel.items[prev.duel.roundIndex]);
      });
    },
    [],
  );

  const handleSubmit = useCallback(() => {
    if (cancelledRef.current) return;
    setFlow((prev) => {
      if (prev.duel.phase !== 'ROUND_ACTIVE') return prev;
      if (projectDuel(prev).memorizing) return prev;
      const item = prev.duel.items[prev.duel.roundIndex];
      // Choice rounds submit through `choose`, never the keypad path.
      if (item?.inputKind === 'choice') return prev;
      return submitAnswer(prev, item, now());
    });
  }, [now]);

  const handleChoose = useCallback(
    (value: string) => {
      if (cancelledRef.current) return;
      setFlow((prev) => {
        if (prev.duel.phase !== 'ROUND_ACTIVE') return prev;
        const item = prev.duel.items[prev.duel.roundIndex];
        if (!item || item.inputKind !== 'choice') return prev;
        return submitAnswer(chooseAnswer(prev, value, item), item, now());
      });
    },
    [now],
  );

  const handleClear = useCallback(() => {
    if (cancelledRef.current) return;
    setFlow((prev) => clearInput(prev));
  }, []);

  const handleCancel = useCallback(() => {
    cancelledRef.current = true;
  }, []);

  /* --- physical keyboard (desktop testing) -------------------------- */
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (cancelledRef.current) return;
      if (flow.duel.phase !== 'ROUND_ACTIVE') return;

      // Never hijack keys while a real text field has focus.
      const target = event.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return;
      }

      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        handlePushKey(event.key);
        return;
      }

      if (event.key === '-') {
        event.preventDefault();
        handlePushKey('-');
        return;
      }

      if (event.key === 'Backspace') {
        event.preventDefault();
        handlePushKey('backspace');
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        handleSubmit();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [flow.duel.phase, handlePushKey, handleSubmit]);

  return {
    flow,
    view,
    pushKey: handlePushKey,
    submit: handleSubmit,
    choose: handleChoose,
    clear: handleClear,
    cancel: handleCancel,
  };
}

export { chooseAnswer, clearInput };
export type { DuelFlow, DuelView };