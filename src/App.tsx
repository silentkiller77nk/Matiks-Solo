/**
 * App — shell, routing and the settlement pipeline.
 *
 * Owns exactly one piece of navigation state (via `useAppStore`) plus the
 * "which match am I playing" descriptor. All persisted mutation funnels through
 * `useAppStore.commit`, and all match outcomes through `settleMatch`, so the
 * React layer never recomputes Elo, XP, streaks, adaptive or weakness values.
 */

import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { RatingTable } from './domain/elo';

import { CorruptRecoveryScreen } from './components/CorruptRecoveryScreen';
import { Navigation } from './components/Navigation';
import { DuelScreen } from './components/duel/DuelScreen';
import { ResultScreen } from './components/duel/ResultScreen';
import { useDuelController } from './components/duel/useDuelController';
import type {
  DuelFlow,
  EndlessDuelConfig,
  EndlessDuelFinishResult,
  EndlessDuelSummary,
} from './components/duel/duelFlow';
import type { WaveBLaunchRequest } from './components/waveB/boardTypes';

import { useAppStore } from './state/useAppStore';
import { buildAttemptLogs, buildSessionLog } from './state/matchRecords';
import type { RoundLatency } from './state/matchRecords';
import { useDocumentTheme } from './state/themeEffect';
import type { ThemePreference } from './storage/schema';

import { WAVE_A_GAMES, buildDailyChallenge, buildDuelSession, buildWeaknessDrill } from './domain/sessionBuilder';
import { WAVE_B_GAME_IDS } from './domain/waveB/types';
import { getCategorySkillState } from './domain/adaptive';
import { getGame } from './domain/registry';
import { settleMatch } from './domain/duelEngine';
import type { DuelSessionMode, SettlementSummary } from './domain/duelEngine';
import type { SoloRunMode } from './domain/soloContinuity';
import { toLocalDateKey } from './domain/streak';
import type { GameId, GameMode, SubType } from './domain/types';
import type { GeneratedItem } from './domain/generators';

import { ArenaView } from './views/ArenaView';
import { TrainView } from './views/TrainView';
import { ProgressView } from './views/ProgressView';
import { SettingsView } from './views/SettingsView';

import {
  playCorrectChime,
  playIncorrectChime,
  playLoseChime,
  playWinChime,
  vibrateError,
  vibrateSuccess,
} from './utils/feedback';

/** Wave B boards + session shell are code-split behind React.lazy(). */
const WaveBSession = lazy(() => import('./components/waveB/WaveBSession'));

/* ------------------------------------------------------------------ */
/* Match descriptor                                                    */
/* ------------------------------------------------------------------ */

interface MatchRequest {
  readonly gameId: GameId;
  readonly mode: GameMode;
  readonly sessionMode: DuelSessionMode;
  readonly items: readonly GeneratedItem[];
  readonly source: 'duel' | 'drill' | 'daily';
  /** Latencies collected per round, for the durable logs. */
  readonly latencies: RoundLatency[];
}

type ResultState =
  | { readonly kind: 'quick'; readonly summary: SettlementSummary; readonly flow: DuelFlow }
  | { readonly kind: 'endless'; readonly summary: EndlessDuelSummary; readonly flow: DuelFlow };

export default function App() {
  const app = useAppStore();

  /** The match currently being played; `null` when back at the shell. */
  const [request, setRequest] = useState<MatchRequest | null>(null);
  /** The Wave B/C solo session currently being played; `null` otherwise. */
  const [waveBRequest, setWaveBRequest] = useState<WaveBLaunchRequest | null>(null);
  const [waveBRunMode, setWaveBRunMode] = useState<SoloRunMode>('standard');
  /** Settlement awaiting display once a quick or endless duel finishes. */
  const [result, setResult] = useState<ResultState | null>(null);

  const reduceMotion = app.prefersReducedMotion;
  const soundOn = app.preferences.soundEnabled;
  const hapticsOn = app.preferences.hapticsEnabled;
  const themePref: ThemePreference = app.preferences.theme ?? 'dark';

  /* --- theme application (Dark / Light / System) -------------------- */
  useDocumentTheme(themePref);

  /* --- Android hardware back handler -------------------------------- */
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const onHardwareBack = (event: Event): void => {
      if (event.defaultPrevented) return;

      if (waveBRequest) {
        event.preventDefault();
        setWaveBRequest(null);
        return;
      }
      if (request) {
        event.preventDefault();
        setRequest(null);
        setResult(null);
        return;
      }
      if (result) {
        event.preventDefault();
        setResult(null);
        app.setView('arena');
        return;
      }
      if (app.view !== 'arena') {
        event.preventDefault();
        app.setView('arena');
      }
      // On root tab ('arena'), leave event unprevented so Android calls moveTaskToBack(true).
    };

    window.addEventListener('matiks:hardware-back', onHardwareBack);
    return () => window.removeEventListener('matiks:hardware-back', onHardwareBack);
  }, [waveBRequest, request, result, app.view, app.setView]);

  /* --- starting a match -------------------------------------------- */
  const startMatch = useCallback(
    (
      gameId: GameId,
      mode: GameMode,
      source: MatchRequest['source'],
      items: readonly GeneratedItem[],
      sessionMode: DuelSessionMode = 'quick',
    ) => {
      if (!app.data) return;
      setResult(null);
      setRequest({ gameId, mode, sessionMode, items, source, latencies: [] });
    },
    [app.data],
  );

  const startDuel = useCallback(
    (gameId: GameId, mode: GameMode, sessionMode: DuelSessionMode = 'quick') => {
      if (!app.data) return;
      const session = buildDuelSession({
        gameId,
        mode,
        storeState: app.data,
        roundCount: sessionMode === 'endless' ? 1 : 5,
        seed: Date.now(),
      });
      startMatch(gameId, mode, 'duel', session.items, sessionMode);
    },
    [app.data, startMatch],
  );

  const startDrill = useCallback(
    (gameId: GameId) => {
      if (!app.data) return;
      const drill = buildWeaknessDrill({
        gameId,
        storeState: app.data,
        count: 5,
        seed: Date.now(),
      });
      startMatch(gameId, 'practice_bot', 'drill', drill.items, 'quick');
    },
    [app.data, startMatch],
  );

  const startWaveB = useCallback(
    (
      gameId: GameId,
      subType: SubType,
      source: 'arena' | 'train' = 'arena',
      runMode: SoloRunMode = 'standard',
    ) => {
      if (!app.data) return;
      const game = getGame(gameId);
      const level = getCategorySkillState(app.data.adaptive, game.primaryCategory).level;
      setResult(null);
      setRequest(null);
      setWaveBRunMode(runMode);
      setWaveBRequest({
        gameId,
        subType,
        level,
        seed: Math.max(1, Math.floor(Date.now() % 2_147_483_647)),
        source,
      });
    },
    [app.data],
  );

  const startDaily = useCallback(() => {
    if (!app.data) return;
    const challenge = buildDailyChallenge({
      dateKey: toLocalDateKey(new Date()),
      storeState: app.data,
      // Opt-in only: default (Wave A) bundle stays byte-identical when off.
      ...(app.preferences.includeWaveBInDaily
        ? { enabledGameIds: [...WAVE_A_GAMES, ...WAVE_B_GAME_IDS] }
        : {}),
    });
    // The daily runs unrated: it is a solo training bundle, not a ladder match.
    startMatch(challenge.items[0]?.gameId ?? 'mental_math_arena', 'practice_bot', 'daily', challenge.items);
  }, [app.data, app.preferences.includeWaveBInDaily, startMatch]);

  /* --- settlement ---------------------------------------------------- */
  const handleSettled = useCallback(
    (flow: DuelFlow) => {
      if (!app.data || !request) return;

      // One atomic domain call produces every derived slice + the summary.
      const settlement = settleMatch(flow.duel, app.data, toLocalDateKey(new Date()));
      const next = settlement.nextState;
      const summary = settlement.summary;

      const attempts = buildAttemptLogs(flow.duel, request.items, request.latencies, Date.now());
      const session = buildSessionLog(flow.duel, Date.now());

      // Fold the settlement into the persisted document in a single commit.
      app.commit((prev) => ({
        ...prev,
        economy: next.economy,
        streak: next.streak,
        ratings: next.ratings,
        adaptive: next.adaptive,
        weakness: next.weakness,
        logs: {
          attempts: [...prev.logs.attempts, ...attempts],
          sessions: [...prev.logs.sessions, session],
        },
      }));

      // Telemetry: rating history + daily progress.
      app.recordRating({
        at: new Date().toISOString(),
        categoryId: flow.duel.categoryId,
        rating: summary.ratingAfter,
        delta: summary.ratingDelta,
        rated: summary.rated,
        mode: flow.duel.mode,
      });

      if (request.source === 'daily') {
        app.recordDailyProgress(summary.roundsPlayed);
      }

      // Persist played question fingerprints for Quick Duels too.
      const quickFingerprints = flow.duel.items
        .map((item) => item.fingerprint)
        .filter((fp) => fp.length > 0);
      if (quickFingerprints.length > 0) {
        app.recordQuestionFingerprints(flow.duel.gameId, quickFingerprints);
      }

      if (soundOn) {
        if (summary.outcome === 'win') playWinChime();
        else if (summary.outcome === 'loss') playLoseChime();
      }
      if (hapticsOn) {
        if (summary.outcome === 'win') vibrateSuccess();
        else vibrateError();
      }

      // Leave the live-duel branch atomically: `request` takes render priority
      // over `result`, so clearing it is what actually reveals ResultScreen.
      setRequest(null);
      setResult({ kind: 'quick', summary, flow });
    },
    [app, request, soundOn, hapticsOn],
  );

  const handleEndlessFinished = useCallback(
    (finishResult: EndlessDuelFinishResult) => {
      if (!app.data) return;
      const { flow, summary } = finishResult;

      if (summary.xpGained > 0) {
        app.commit((prev) => ({
          ...prev,
          economy: {
            ...prev.economy,
            xp: prev.economy.xp + summary.xpGained,
          },
        }));
      }

      if (summary.sessionFingerprints.length > 0) {
        app.recordQuestionFingerprints(flow.duel.gameId, summary.sessionFingerprints);
      }

      setRequest(null);
      setResult({ kind: 'endless', summary, flow });
    },
    [app],
  );

  /* --- gate screens --------------------------------------------------- */
  if (app.status === 'loading') {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-base">
        <p className="text-sm text-text-secondary">Loading…</p>
      </div>
    );
  }

  if (app.status === 'corrupt') {
    return (
      <CorruptRecoveryScreen
        raw={app.corruptRaw}
        onDownloadBackup={app.saveCorruptBackup}
        onImport={app.importJson}
        onStartFresh={app.resetData}
        onDismiss={app.dismissCorrupt}
      />
    );
  }

  if (!app.data) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-base">
        <p className="text-sm text-text-secondary">No save data available.</p>
      </div>
    );
  }

  const data = app.data;

  /* --- live Wave B session (lazy chunk, no nav) ----------------------- */
  if (waveBRequest) {
    return (
      <Suspense fallback={<WaveBSessionFallback />}>
        <WaveBSession
          request={waveBRequest}
          soundEnabled={soundOn}
          hapticsEnabled={hapticsOn}
          reduceMotion={reduceMotion}
          commitWaveBSession={app.commitWaveBSession}
          commitWaveCSession={app.commitWaveCSession}
          runMode={waveBRunMode}
          initialFingerprints={data.questionHistory?.[waveBRequest.gameId]}
          onPersistFingerprints={app.recordQuestionFingerprints}
          onExit={(destination) => {
            setWaveBRequest(null);
            app.setView(destination);
          }}
        />
      </Suspense>
    );
  }

  /* --- live duel ------------------------------------------------------- */
  if (request) {
    const endlessConfig: EndlessDuelConfig | undefined =
      request.sessionMode === 'endless'
        ? {
            storeState: {
              adaptive: data.adaptive,
              weakness: data.weakness,
            },
            historyFingerprints: data.questionHistory?.[request.gameId] ?? [],
          }
        : undefined;

    return (
      <DuelRunner
        request={request}
        ratings={data.ratings}
        reduceMotion={reduceMotion}
        soundOn={soundOn}
        endless={endlessConfig}
        onSettled={handleSettled}
        onEndlessFinished={handleEndlessFinished}
        onExit={() => {
          setRequest(null);
          setResult(null);
        }}
      />
    );
  }

  /* --- result ------------------------------------------------------------ */
  if (result) {
    if (result.kind === 'endless') {
      return (
        <ResultScreen
          endlessSummary={result.summary}
          gameId={result.flow.duel.gameId}
          botName={result.flow.bot.name}
          reduceMotion={reduceMotion}
          onRematch={() => {
            const gameId = result.flow.duel.gameId;
            const mode = result.flow.duel.mode;
            setResult(null);
            startDuel(gameId, mode, 'endless');
          }}
          onPlayAgainEndless={() => {
            const gameId = result.flow.duel.gameId;
            const mode = result.flow.duel.mode;
            setResult(null);
            startDuel(gameId, mode, 'endless');
          }}
          onBackToArena={() => {
            setResult(null);
            app.setView('arena');
          }}
        />
      );
    }

    return (
      <ResultScreen
        summary={result.summary}
        gameId={result.flow.duel.gameId}
        botName={result.flow.bot.name}
        reduceMotion={reduceMotion}
        onRematch={() => {
          const gameId = result.flow.duel.gameId;
          const mode = result.flow.duel.mode;
          setResult(null);
          startDuel(gameId, mode, 'quick');
        }}
        onBackToArena={() => {
          setResult(null);
          app.setView('arena');
        }}
      />
    );
  }

  /* --- shell -------------------------------------------------------------- */
  return (
    <div className="min-h-dvh bg-base text-text-primary">
      <Navigation current={app.view} onNavigate={app.setView} />

      {app.view === 'arena' ? (
        <ArenaView
          data={data}
          telemetry={app.telemetry}
          defaultMode={app.preferences.defaultMode}
          onModeChange={app.setDefaultMode}
          onStartDuel={startDuel}
          onWeaknessDrill={startDrill}
          onDailyChallenge={startDaily}
          onStartWaveB={(gameId, subType, runMode) =>
            startWaveB(gameId, subType, 'arena', runMode ?? 'standard')
          }
        />
      ) : null}

      {app.view === 'train' ? (
        <TrainView
          data={data}
          telemetry={app.telemetry}
          onDailyChallenge={startDaily}
          onDrillGame={startDrill}
          onStartWaveB={(gameId, subType) => startWaveB(gameId, subType, 'train')}
          onSetBlock={(day) => {
            app.commit((prev) => ({ ...prev, schedule: { ...prev.schedule, [day.date]: day } }));
          }}
        />
      ) : null}

      {app.view === 'progress' ? <ProgressView data={data} telemetry={app.telemetry} /> : null}

      {app.view === 'settings' ? (
        <SettingsView
          preferences={app.preferences}
          onSetPreferences={app.setPreferences}
          onSetDefaultMode={app.setDefaultMode}
          onExport={app.exportJson}
          onImport={app.importJson}
          onReset={app.resetData}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Duel runner                                                         */
/* ------------------------------------------------------------------ */

/**
 * Bridges `useDuelController` to the app shell.
 *
 * Its one job beyond rendering is to record each round's player latency into
 * the request, so the durable `AttemptLog` rows carry real timings even though
 * `settleMatch` scores rounds from the reducer alone.
 *
 * Audio is deliberately silent for the first 3s of a round: an immediate chime
 * would fire while the player is still reading the prompt.
 */
function DuelRunner({
  request,
  ratings,
  reduceMotion,
  soundOn,
  endless,
  onSettled,
  onEndlessFinished,
  onExit,
}: {
  readonly request: MatchRequest;
  readonly ratings: RatingTable;
  readonly reduceMotion: boolean;
  readonly soundOn: boolean;
  readonly endless?: EndlessDuelConfig;
  readonly onSettled: (flow: DuelFlow) => void;
  readonly onEndlessFinished: (result: EndlessDuelFinishResult) => void;
  readonly onExit: () => void;
}) {
  const settledRef = useRef(false);
  const latenciesRef = useRef<RoundLatency[]>([]);
  const lastRoundRef = useRef(-1);

  const handleSettled = useCallback(
    (flow: DuelFlow) => {
      if (settledRef.current) return;
      settledRef.current = true;
      onSettled(flow);
    },
    [onSettled],
  );

  const controller = useDuelController({
    gameId: request.gameId,
    mode: request.mode,
    items: request.items,
    ratings,
    sessionMode: request.sessionMode,
    endless,
    onSettled: handleSettled,
    onEndlessFinished,
  });

  const { view, flow } = controller;

  /* --- capture per-round latency + play a chime --------------------- */
  useEffect(() => {
    if (view.phase !== 'ROUND_RESOLVED') return;
    if (view.roundIndex === lastRoundRef.current) return;
    lastRoundRef.current = view.roundIndex;

    latenciesRef.current = [
      ...latenciesRef.current,
      { roundIndex: view.roundIndex, latencyMs: Math.max(0, flow.elapsedMs) },
    ];

    if (!soundOn) return;
    // Skip audio in the first 3 seconds of the round.
    if (flow.elapsedMs < 3000) return;
    if (view.feedback === 'correct') playCorrectChime();
    else if (view.feedback === 'wrong') playIncorrectChime();
  }, [view.phase, view.roundIndex, view.feedback, flow.elapsedMs, flow.duel.rounds, soundOn]);

  /* --- hand the recorded latencies back to the app ------------------ */
  useEffect(() => {
    request.latencies.length = 0;
    for (const entry of latenciesRef.current) request.latencies.push(entry);
  });

  return (
    <DuelScreen
      controller={controller}
      onCancel={onExit}
      reduceMotion={reduceMotion}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Wave B lazy-load skeleton                                           */
/* ------------------------------------------------------------------ */

/** Semantic surface skeleton shown while the lazy Wave B session chunk loads. */
function WaveBSessionFallback() {
  return (
    <div
      role="status"
      aria-label="Loading session"
      className="min-h-dvh bg-base text-text-primary"
    >
      <div className="mx-auto w-full max-w-lg space-y-4 px-4 py-5">
        <div className="flex items-center justify-between gap-2">
          <div className="h-12 w-20 rounded-card bg-card" />
          <div className="h-4 w-36 rounded-full bg-card" />
          <div className="h-12 w-12 rounded-card bg-card" />
        </div>
        <div className="h-10 w-full rounded-card bg-card" />
        <div className="h-72 w-full rounded-card bg-card" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-14 rounded-card bg-card" />
          <div className="h-14 rounded-card bg-card" />
        </div>
        <span className="sr-only">Loading session…</span>
      </div>
    </div>
  );
}