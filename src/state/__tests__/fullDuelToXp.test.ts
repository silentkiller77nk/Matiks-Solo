/**
 * Composed Wave A end-to-end integration test.
 *
 * THIS IS NOT A UNIT TEST. Nothing in the domain math is mocked: a real session
 * is generated, a real duel state machine is driven through every phase, a real
 * bot answers each round, the match is settled through the real Elo/XP/streak/
 * adaptive/weakness engines, the real `matchRecords` bridge writes the logs, and
 * the whole document is persisted through the real `LocalStore` and reloaded.
 *
 * The point is to prove the seams fit: a fresh player finishes one G01 ranked
 * duel and comes back with XP, a moved Elo rating, a streak of 1, durable logs,
 * dashboard metrics that reflect the actual performance — and with the `logic`
 * category and the `pattern_recognition` technique provably untouched.
 */

import { describe, expect, it } from 'vitest';

import { buildDuelSession } from '../../domain/sessionBuilder';
import type { DuelSession } from '../../domain/sessionBuilder';

import {
  FEEDBACK_MS,
  LOADING_MS,
  MATCHMAKING_MS,
  PLAYER_ID,
  chooseAnswer,
  clearInput,
  createDuelFlow,
  foundMatch,
  gradeItemAnswer,
  nextRound,
  preload,
  pushKey,
  readyRound,
  settleDuel,
  submitAnswer,
  submitBotAnswer,
  timeoutRound,
} from '../../components/duel/duelFlow';
import type { DuelFlow } from '../../components/duel/duelFlow';

import { canTransition, settleMatch } from '../../domain/duelEngine';
import type { DuelPhase, DuelStoreState, SettlementSummary } from '../../domain/duelEngine';

import { buildAttemptLogs, buildSessionLog, meanPlayerLatency } from '../matchRecords';
import type { RoundLatency } from '../matchRecords';

import { createInitialAdaptiveProfile, getCategorySkillState } from '../../domain/adaptive';
import {
  DEFAULT_RATING,
  K_NEW_PLAYER,
  createInitialRatingTable,
  getRatingEntry,
} from '../../domain/elo';
import { createInitialStreakState, toLocalDateKey } from '../../domain/streak';
import { computeDashboardMetrics } from '../../domain/metrics';
import {
  getGame,
  getSubType,
  getTechniqueIdForSubType,
  validateRegistry,
} from '../../domain/registry';
import { XP_AWARDS, levelForXp, streakXp } from '../../domain/xp';
import { CATEGORY_IDS } from '../../domain/types';
import type { AttemptLog, GameId, SessionLog } from '../../domain/types';
import type { GeneratedItem } from '../../domain/generators';

import { createLocalStore, createMemoryStorage } from '../../storage/localStore';

/* ------------------------------------------------------------------ */
/* Fixed scenario                                                      */
/* ------------------------------------------------------------------ */

const GAME_ID: GameId = 'mental_math_arena';
const MODE = 'ranked_bot' as const;
const ROUND_COUNT = 5;
const SEED = 'full-duel-to-xp';

/** The player answers fast enough to always win the speed tie-break. */
const PLAYER_LATENCY_MS = 100;

const T0 = 1_770_000_000_000;
const STORE_NOW_ISO = new Date(T0 + 600_000).toISOString();
const DAY_KEY = toLocalDateKey(new Date(T0));

/* ------------------------------------------------------------------ */
/* Driving one complete duel                                           */
/* ------------------------------------------------------------------ */

interface FullDuelRun {
  readonly flow: DuelFlow;
  readonly session: DuelSession;
  readonly summary: SettlementSummary;
  readonly nextState: DuelStoreState;
  readonly attempts: readonly AttemptLog[];
  readonly sessionLog: SessionLog;
  readonly roundLatencies: readonly RoundLatency[];
  readonly phaseTrace: readonly DuelPhase[];
  readonly initialAdaptive: ReturnType<typeof createInitialAdaptiveProfile>;
  readonly initialRatings: ReturnType<typeof createInitialRatingTable>;
  readonly endClock: number;
}

/**
 * Type the correct answer through the REAL keypad guard.
 *
 * Using `pushKey` rather than assigning `flow.input` directly matters: it proves
 * the answer is reachable through the same input rules the UI enforces,
 * including the leading-minus rule for `cross_math`.
 */
function answerCorrectly(flow: DuelFlow, item: GeneratedItem): DuelFlow {
  if (item.inputKind === 'choice') return chooseAnswer(clearInput(flow), item.answer);

  let next = clearInput(flow);
  for (const character of item.answer) next = pushKey(next, character, item);
  return next;
}

function runFullDuel(): FullDuelRun {
  const ratings = createInitialRatingTable();
  const adaptive = createInitialAdaptiveProfile();

  /* --- 1. generate a real Wave A session --------------------------- */
  const session = buildDuelSession({
    gameId: GAME_ID,
    mode: MODE,
    storeState: { adaptive, weakness: {} },
    roundCount: ROUND_COUNT,
    seed: SEED,
  });

  expect(session.items).toHaveLength(ROUND_COUNT);

  /* --- 2. QUEUED ---------------------------------------------------- */
  const phaseTrace: DuelPhase[] = [];
  const note = (duelFlow: DuelFlow): void => {
    const phase = duelFlow.duel.phase;
    if (phaseTrace[phaseTrace.length - 1] !== phase) phaseTrace.push(phase);
  };

  let clock = T0;
  let flow = createDuelFlow({
    gameId: GAME_ID,
    mode: MODE,
    items: session.items,
    ratings,
    nowMs: clock,
    seed: SEED,
  });
  note(flow);

  /* --- 3. QUEUED -> FOUND -> LOADING -------------------------------- */
  clock += MATCHMAKING_MS;
  flow = foundMatch(flow, clock);
  note(flow);

  clock += LOADING_MS;
  flow = preload(flow, clock);
  note(flow);

  /* --- 4. LOADING -> ROUND_ACTIVE ----------------------------------- */
  flow = readyRound(flow, clock);
  note(flow);

  const roundLatencies: RoundLatency[] = [];

  for (let round = 0; round < session.roundCount; round += 1) {
    const duel = flow.duel;
    const item = duel.items[duel.roundIndex];
    const roundStart = duel.roundStartedAtMs;
    const deadline = duel.deadlineMs;

    if (!item || roundStart === null || deadline === null) {
      throw new Error(`Round ${round} is not live`);
    }

    // The player answers correctly, and fast enough to win every tie-break.
    const answered = answerCorrectly(flow, item);
    expect(gradeItemAnswer(item, answered.input), `item ${item.id} answer`).toBe(true);

    clock = roundStart + PLAYER_LATENCY_MS;
    flow = submitAnswer(answered, item, clock);
    roundLatencies.push({ roundIndex: duel.roundIndex, latencyMs: PLAYER_LATENCY_MS });
    note(flow);

    let lastActionMs = clock;

    // The simulated bot answers on its own schedule, never past the deadline.
    const botAnswer = flow.botAnswers[flow.duel.roundIndex];
    if (botAnswer) {
      const botAt = Math.min(roundStart + botAnswer.latencyMs, deadline);
      flow = submitBotAnswer(flow, botAt);
      lastActionMs = Math.max(lastActionMs, botAt);
      note(flow);
    }

    // Safety net: a round must never be left live.
    if (flow.duel.phase === 'ROUND_ACTIVE') {
      flow = timeoutRound(flow, deadline + 1);
      note(flow);
    }

    expect(flow.duel.phase, `round ${round}`).toBe('ROUND_RESOLVED');

    // Open the next round a feedback beat later, clear of the submit debounce.
    clock = lastActionMs + FEEDBACK_MS;
    flow = nextRound(flow, clock);
    note(flow);
  }

  expect(flow.duel.phase).toBe('MATCH_ENDED');
  /* --- 5. MATCH_ENDED -> SETTLED ------------------------------------ */
  clock += 500;
  flow = settleDuel(flow, clock);
  note(flow);

  expect(flow.duel.phase).toBe('SETTLED');

  /* --- 6. settle through the real engines --------------------------- */
  const initialStore: DuelStoreState = {
    economy: { xp: 0, pi: 0 },
    streak: createInitialStreakState(),
    ratings,
    adaptive,
    weakness: {},
  };

  const { nextState, summary } = settleMatch(flow.duel, initialStore, DAY_KEY);

  /* --- 7. write the durable logs through the real bridge ------------ */
  const attempts = buildAttemptLogs(flow.duel, flow.duel.items, roundLatencies, clock);
  const sessionLog = buildSessionLog(flow.duel, clock);

  return {
    flow,
    session,
    summary,
    nextState,
    attempts,
    sessionLog,
    roundLatencies,
    phaseTrace,
    initialAdaptive: adaptive,
    initialRatings: ratings,
    endClock: clock,
  };
}

/** Persist a settled run through the real LocalStore and reload it. */
function persistRun(run: FullDuelRun) {
  const store = createLocalStore({
    storage: createMemoryStorage(),
    now: () => STORE_NOW_ISO,
  });

  const fresh = store.load();
  expect(fresh.status).toBe('fresh');

  const doc = {
    ...fresh.data,
    economy: { xp: run.nextState.economy.xp, pi: run.nextState.economy.pi },
    streak: run.nextState.streak,
    ratings: run.nextState.ratings,
    adaptive: run.nextState.adaptive,
    weakness: run.nextState.weakness,
    logs: {
      attempts: [...fresh.data.logs.attempts, ...run.attempts],
      sessions: [...fresh.data.logs.sessions, run.sessionLog],
    },
  };

  const saved = store.save(doc);
  if (!saved.ok) throw new Error(`Save refused: ${saved.error}`);
  expect(saved.ok).toBe(true);

  const reloaded = store.load();
  expect(reloaded.status).toBe('loaded');

  return { store, data: reloaded.data };
}

/* ------------------------------------------------------------------ */
/* The composed run                                                    */
/* ------------------------------------------------------------------ */

describe('Wave A full duel -> XP integration', () => {
  const run = runFullDuel();
  const persisted = persistRun(run);
  const data = persisted.data;

  it('drives every phase of the duel state machine, legally', () => {
    const firstSeen: DuelPhase[] = [];
    for (const phase of run.phaseTrace) {
      if (!firstSeen.includes(phase)) firstSeen.push(phase);
    }

    expect(firstSeen).toEqual([
      'QUEUED',
      'FOUND',
      'LOADING',
      'ROUND_ACTIVE',
      'ROUND_RESOLVED',
      'MATCH_ENDED',
      'SETTLED',
    ]);

    // Every consecutive pair in the trace must be a legal transition.
    for (let i = 1; i < run.phaseTrace.length; i += 1) {
      const from = run.phaseTrace[i - 1];
      const to = run.phaseTrace[i];
      if (!from || !to) continue;
      expect(canTransition(from, to), `${from} -> ${to}`).toBe(true);
    }

    expect(run.flow.duel.phase).toBe('SETTLED');
    expect(run.flow.duel.settledAtMs).not.toBeNull();
    expect(run.flow.duel.rounds).toHaveLength(ROUND_COUNT);
  });

  it('wins the match against the simulated bot', () => {
    expect(run.flow.duel.playerId).toBe(PLAYER_ID);
    expect(run.flow.duel.gameId).toBe(GAME_ID);
    expect(run.flow.duel.mode).toBe(MODE);
    expect(run.summary.outcome).toBe('win');
    expect(run.summary.playerScore).toBe(ROUND_COUNT);
    expect(run.summary.opponentScore).toBe(0);
    expect(run.summary.roundsPlayed).toBe(ROUND_COUNT);
    expect(run.summary.correctCount).toBe(ROUND_COUNT);
    expect(run.summary.reviewRows).toHaveLength(ROUND_COUNT);

    // The player answered through the real keypad guard, at a real latency.
    expect(meanPlayerLatency(run.roundLatencies)).toBe(PLAYER_LATENCY_MS);
    for (const attempt of run.attempts) expect(attempt.latencyMs).toBe(PLAYER_LATENCY_MS);
  });

  it('awards XP for the win, every correct answer and the streak', () => {
    const expectedXp = XP_AWARDS.win + ROUND_COUNT * XP_AWARDS.correct + streakXp(1);

    expect(run.summary.xpBefore).toBe(0);
    expect(run.summary.xpAfter).toBe(expectedXp);
    expect(run.summary.xpGained).toBe(expectedXp);
    expect(run.summary.levelAfter).toBe(levelForXp(expectedXp));
    expect(run.summary.levelAfter).toBeGreaterThanOrEqual(run.summary.levelBefore);
    expect(run.nextState.economy.xp).toBe(expectedXp);

    // XP actually survives the round trip through storage.
    expect(data.economy.xp).toBe(expectedXp);
    expect(data.economy.xp).toBeGreaterThan(0);
  });

  it('moves the Elo ladder and reports expected score and K factor', () => {
    expect(run.summary.rated).toBe(true);
    // `ranked_bot` is rated; only `practice_bot` zeroes K.
    expect(run.summary.kFactor).toBe(K_NEW_PLAYER);
    expect(run.summary.expectedScore).toBeGreaterThan(0.5);
    expect(run.summary.expectedScore).toBeLessThan(1);
    expect(run.summary.ratingDelta).toBeGreaterThan(0);
    expect(run.summary.ratingBefore).toBe(DEFAULT_RATING);
    expect(run.summary.ratingAfter).toBeGreaterThan(DEFAULT_RATING);

    expect(getRatingEntry(data.ratings, 'mathematics').rating).toBeGreaterThan(DEFAULT_RATING);
    expect(getRatingEntry(data.ratings, 'mathematics').gamesPlayed).toBe(1);

    // No other category moved: Elo is billed per category.
    for (const categoryId of CATEGORY_IDS) {
      if (categoryId === 'mathematics') continue;
      expect(data.ratings[categoryId]).toEqual(run.initialRatings[categoryId]);
    }
  });

  it('increments the streak to 1 on a first training day', () => {
    expect(run.summary.streakResult.outcome).toBe('started');
    expect(run.summary.streakResult.current).toBe(1);
    expect(run.summary.streakResult.best).toBe(1);
    expect(run.summary.streakResult.piSpent).toBe(0);

    expect(data.streak.current).toBe(1);
    expect(data.streak.best).toBe(1);
    expect(data.streak.lastActiveDate).toBe(DAY_KEY);
    expect(data.streak.shields).toBe(0);
  });
  it('writes AttemptLog and SessionLog rows that survive a reload', () => {
    expect(data.logs.attempts).toHaveLength(ROUND_COUNT);
    expect(data.logs.sessions).toHaveLength(1);

    for (const attempt of data.logs.attempts) {
      expect(attempt.gameId).toBe(GAME_ID);
      expect(attempt.categoryId).toBe('mathematics');
      expect(getGame(GAME_ID).subTypes).toContain(attempt.subType);
      expect(attempt.level).toBeGreaterThanOrEqual(1);
      expect(attempt.latencyMs).toBe(PLAYER_LATENCY_MS);
      expect(attempt.correct).toBe(true);
      expect(Number.isNaN(Date.parse(attempt.at))).toBe(false);
    }

    const session = data.logs.sessions[0];
    expect(session?.gameId).toBe(GAME_ID);
    expect(session?.categoryId).toBe('mathematics');
    expect(session?.mode).toBe(MODE);
    expect(session?.roundsPlayed).toBe(ROUND_COUNT);
    expect(session?.correct).toBe(ROUND_COUNT);
    expect(session?.durationMs).toBeGreaterThanOrEqual(0);
    expect(session?.id).toBe(run.sessionLog.id);
  });

  it('records G01 attempts as technique-free drills', () => {
    // The G01 spillover guarantee, verified end to end through storage.
    expect(getGame(GAME_ID).techniques).toEqual([]);

    for (const attempt of data.logs.attempts) {
      expect(attempt.techniqueId).toBeNull();
      expect(getTechniqueIdForSubType(attempt.subType)).toBeNull();
      expect(getSubType(attempt.subType).gameId).toBe(GAME_ID);
    }
  });

  it('reflects real accuracy and real session duration in the metrics', () => {
    const metrics = computeDashboardMetrics({
      attempts: data.logs.attempts,
      sessions: data.logs.sessions,
      dayKey: DAY_KEY,
    });

    // 5 of 5 correct -> a perfect mathematical accuracy score.
    expect(metrics.mathematicalAccuracy.sampleCount).toBe(ROUND_COUNT);
    expect(metrics.mathematicalAccuracy.value).toBe(100);
    expect(metrics.mathematicalAccuracy.basis).toContain(String(ROUND_COUNT));

    expect(metrics.dailyTrainingDurationSec.sampleCount).toBe(1);
    expect(metrics.dailyTrainingDurationSec.value).toBe(
      Math.round(run.sessionLog.durationMs / 1000),
    );

    // G01 is not a speed game and trains no technique, so nothing else lights up.
    expect(metrics.processingSpeed.sampleCount).toBe(0);
    expect(metrics.workingMemoryScore.sampleCount).toBe(0);
    expect(metrics.logicalReasoningAccuracy.sampleCount).toBe(0);
    expect(metrics.spatialReasoningPerformance.sampleCount).toBe(0);
    expect(metrics.cognitiveFlexibility.sampleCount).toBe(0);
  });

  it('leaves logic and pattern_recognition completely untouched', () => {
    // The `logic` CATEGORY never moved...
    expect(data.adaptive.categories.logic).toEqual(run.initialAdaptive.categories.logic);
    expect(getCategorySkillState(data.adaptive, 'logic').attempts).toBe(0);
    expect(getCategorySkillState(data.adaptive, 'logic').level).toBe(1);

    // ...and the `pattern_recognition` TECHNIQUE was never even created.
    expect(data.adaptive.techniques.pattern_recognition).toBeUndefined();

    // Meanwhile `mathematics` absorbed all five attempts at 100% accuracy.
    const math = getCategorySkillState(data.adaptive, 'mathematics');
    expect(math.attempts).toBe(ROUND_COUNT);
    expect(math.accuracy).toBe(1);
    expect(math.level).toBeGreaterThanOrEqual(1);
  });

  it('keeps the registry consistent throughout', () => {
    expect(validateRegistry()).toEqual([]);
  });

  it('is deterministic — the same seed reproduces the same run', () => {
    const again = runFullDuel();

    expect(again.session.items).toEqual(run.session.items);
    expect(again.summary).toEqual(run.summary);
    expect(again.phaseTrace).toEqual(run.phaseTrace);

    // Log ids carry a module-level tie-break counter, so compare content only.
    const shape = (rows: readonly AttemptLog[]): unknown =>
      rows.map((r) => [r.gameId, r.subType, r.level, r.correct, r.latencyMs]);

    expect(shape(again.attempts)).toEqual(shape(run.attempts));
  });
});