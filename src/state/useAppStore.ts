/**
 * useAppStore — the single centralised React state hook for the whole app.
 *
 * Every screen reads and writes persisted state through this hook; there are no
 * parallel copies of ratings, XP, streaks, adaptive levels or weakness buckets
 * anywhere in React. Domain logic stays in `src/domain` and is never
 * re-implemented here.
 *
 * CORRUPT STORAGE
 * ---------------
 * The very first thing the hook does is `store.readRaw()`, which distinguishes
 * `absent` (fresh install) from `corrupt` (bytes present but unparseable).
 * When the payload is corrupt the hook refuses to write: it parks the raw bytes
 * in state and reports `status: 'corrupt'`, so the UI can offer backup / import
 * / explicit reset instead of silently destroying the only copy.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { store, sidecar } from '../storage/store';
import type { MatiksSaveDataV2, ThemePreference } from '../storage/schema';
import { createEmptySaveData } from '../storage/schema';
import type { RawReadResult, SidecarData, RatingSnapshot } from '../storage/store';
import { toLocalDateKey } from '../domain/streak';
import { appendFingerprints } from '../domain/questionUniqueness';
import type { GameId, GameMode } from '../domain/types';
import { applyWaveBSessionToSaveData, applyWaveCSessionToSaveData } from './waveBSettlement';
import type {
  AppliedWaveBSession,
  AppliedWaveCSession,
  WaveBCommitResult,
  WaveBSessionCommitInput,
  WaveCCommitResult,
  WaveCSessionCommitInput,
} from './waveBSettlement';

/* ------------------------------------------------------------------ */
/* Public types                                                        */
/* ------------------------------------------------------------------ */

export type ViewId = 'arena' | 'train' | 'progress' | 'settings';

export const VIEW_IDS: readonly ViewId[] = ['arena', 'train', 'progress', 'settings'];

/**
 * `loading`   — first paint, storage not read yet
 * `ready`     — a valid document is in memory (fresh, loaded or migrated)
 * `corrupt`   — bytes are present but unreadable; nothing may be written
 */
export type StorageStatus = 'loading' | 'ready' | 'corrupt';

export interface AppPreferences {
  readonly soundEnabled: boolean;
  readonly hapticsEnabled: boolean;
  readonly reduceMotion: boolean;
  readonly defaultMode: GameMode;
  readonly includeWaveBInDaily: boolean;
  /** Optional so older test fixtures without `theme` remain compatible; defaults to `'dark'`. */
  readonly theme?: ThemePreference;
}

export interface AppStoreApi {
  readonly status: StorageStatus;
  readonly data: MatiksSaveDataV2 | null;
  readonly telemetry: SidecarData;
  readonly view: ViewId;
  /** True when the OS asks for reduced motion, merged with the user's toggle. */
  readonly prefersReducedMotion: boolean;
  readonly preferences: AppPreferences;

  setView: (view: ViewId) => void;
  /** Replace the whole document and persist it. No-op while corrupt. */
  commit: (updater: (prev: MatiksSaveDataV2) => MatiksSaveDataV2) => boolean;
  /**
   * Atomically settle and persist a finished Wave B solo session.
   *
   * Uses the same ref-based `commit()` persistence path, and refuses to write
   * while storage is loading/corrupt (never overwrites unreadable bytes).
   */
  commitWaveBSession: (input: WaveBSessionCommitInput) => WaveBCommitResult;
  /** Atomically settle and persist a finished Wave C solo session. */
  commitWaveCSession: (input: WaveCSessionCommitInput) => WaveCCommitResult;
  setPreferences: (patch: Partial<Omit<AppPreferences, 'defaultMode'>>) => void;
  setDefaultMode: (mode: GameMode) => void;

  /** Record one settled match into telemetry (rating history). */
  recordRating: (snapshot: RatingSnapshot) => void;
  /** Record daily-challenge progress for today. */
  recordDailyProgress: (completed: number) => void;
  /**
   * Append played-question fingerprints to the bounded per-game ring buffer
   * (Phase 5A). Refuses to write while storage is loading/corrupt, exactly
   * like the Wave B/C settlement commits.
   */
  recordQuestionFingerprints: (gameId: GameId, fingerprints: readonly string[]) => boolean;

  exportJson: () => string;
  importJson: (json: string) => { ok: boolean; error?: string };
  resetData: () => void;

  /** Recovery actions, available only while `status === 'corrupt'`. */
  readonly corruptRaw: string;
  saveCorruptBackup: () => boolean;
  dismissCorrupt: () => void;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function readSystemReducedMotion(): boolean {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** Empty telemetry used before the first sidecar read. */
function createEmptySidecarData(): SidecarData {
  return {
    ratingHistory: [],
    daily: null,
    defaultMode: 'ranked_bot',
    includeWaveBInDaily: false,
  };
}

/* ------------------------------------------------------------------ */
/* Hook                                                                */
/* ------------------------------------------------------------------ */

export function useAppStore(): AppStoreApi {
  const [status, setStatus] = useState<StorageStatus>('loading');
  const [data, setData] = useState<MatiksSaveDataV2 | null>(null);
  const [telemetry, setTelemetry] = useState<SidecarData>(createEmptySidecarData);
  const [view, setView] = useState<ViewId>('arena');
  const [corruptRaw, setCorruptRaw] = useState<string>('');
  const [systemReducedMotion, setSystemReducedMotion] = useState<boolean>(readSystemReducedMotion);

  const loadedRef = useRef(false);
  /** Synchronous mirror of `status` so settlement guards never read stale state. */
  const statusRef = useRef<StorageStatus>('loading');

  /* --- boot: read storage exactly once ---------------------------- */
  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;

    const raw: RawReadResult = store.readRaw();

    if (raw.kind === 'corrupt') {
      // Park the bytes and STOP. Writing here would overwrite the only copy.
      setCorruptRaw(raw.raw);
      statusRef.current = 'corrupt';
      setStatus('corrupt');
      setTelemetry(sidecar.load());
      return;
    }

    // `load()` handles absent (fresh), parsed, legacy v1 migration and the
    // unrecognisable-shape fallback, all without throwing.
    const outcome = store.load();
    dataRef.current = outcome.data;
    setData(outcome.data);
    statusRef.current = 'ready';
    setStatus('ready');
    setTelemetry(sidecar.load());
  }, []);

  /* --- live system reduced-motion ---------------------------------- */
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

    let query: MediaQueryList;
    try {
      query = window.matchMedia('(prefers-reduced-motion: reduce)');
    } catch {
      return;
    }

    const onChange = (event: MediaQueryListEvent): void => {
      setSystemReducedMotion(event.matches);
    };

    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  /* --- preferences (derived, never a second source of truth) -------- */
  const settings = data?.settings;

  const preferences = useMemo<AppPreferences>(
    () => ({
      soundEnabled: settings?.soundEnabled ?? true,
      hapticsEnabled: settings?.hapticsEnabled ?? true,
      reduceMotion: settings?.reduceMotion ?? false,
      defaultMode: telemetry.defaultMode,
      includeWaveBInDaily: telemetry.includeWaveBInDaily,
      theme: settings?.theme ?? 'dark',
    }),
    [settings, telemetry.defaultMode, telemetry.includeWaveBInDaily],
  );

  const prefersReducedMotion = preferences.reduceMotion || systemReducedMotion;

  /* --- writes ------------------------------------------------------ */
  /**
   * Mirror of `data` for synchronous reads.
   *
   * `commit` must report success to its caller, which a `setData` updater
   * cannot do: updaters run asynchronously and React StrictMode invokes them
   * twice in development, so persisting from inside one would double-write and
   * always return a stale `false`. Reading/writing this ref keeps the write
   * synchronous, side-effect-free and idempotent.
   */
  const dataRef = useRef<MatiksSaveDataV2 | null>(null);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const commit = useCallback<AppStoreApi['commit']>((updater) => {
    const prev = dataRef.current;
    if (!prev) return false;

    const next = updater(prev);
    const result = store.save(next);

    // Never adopt a document the store refused to persist.
    if (!result.ok) return false;

    dataRef.current = next;
    setData(next);
    return true;
  }, []);

  /**
   * Settle and persist a finished Wave B session through the same `commit()`
   * path. Guarded against loading/corrupt storage so an unreadable document is
   * never overwritten with fresh bytes.
   */
  const commitWaveBSession = useCallback<AppStoreApi['commitWaveBSession']>(
    (input) => {
      if (statusRef.current !== 'ready') {
        return {
          ok: false,
          reason: statusRef.current === 'corrupt' ? 'corrupt' : 'not_ready',
        };
      }
      if (store.readRaw().kind === 'corrupt') {
        return { ok: false, reason: 'corrupt' };
      }

      const holder: { applied: AppliedWaveBSession | null } = { applied: null };
      let persisted = false;

      try {
        persisted = commit((prev) => {
          const applied = applyWaveBSessionToSaveData(prev, input);
          holder.applied = applied;
          return applied.next;
        });
      } catch (error) {
        return {
          ok: false,
          reason: 'invalid',
          error: error instanceof Error ? error.message : String(error),
        };
      }

      if (!persisted || holder.applied === null) {
        return { ok: false, reason: 'persist_failed' };
      }

      return { ok: true, info: holder.applied.info };
    },
    [commit],
  );

  const commitWaveCSession = useCallback<AppStoreApi['commitWaveCSession']>(
    (input) => {
      if (statusRef.current !== 'ready') {
        return {
          ok: false,
          reason: statusRef.current === 'corrupt' ? 'corrupt' : 'not_ready',
        };
      }
      if (store.readRaw().kind === 'corrupt') {
        return { ok: false, reason: 'corrupt' };
      }

      const holder: { applied: AppliedWaveCSession | null } = { applied: null };
      let persisted = false;
      try {
        persisted = commit((prev) => {
          const applied = applyWaveCSessionToSaveData(prev, input);
          holder.applied = applied;
          return applied.next;
        });
      } catch (error) {
        return {
          ok: false,
          reason: 'invalid',
          error: error instanceof Error ? error.message : String(error),
        };
      }

      if (!persisted || holder.applied === null) {
        return { ok: false, reason: 'persist_failed' };
      }
      return { ok: true, info: holder.applied.info };
    },
    [commit],
  );

  const setPreferences = useCallback<AppStoreApi['setPreferences']>(
    (patch) => {
      const hasSettingsPatch =
        patch.soundEnabled !== undefined ||
        patch.hapticsEnabled !== undefined ||
        patch.reduceMotion !== undefined ||
        patch.theme !== undefined;

      if (hasSettingsPatch) {
        commit((prev) => ({
          ...prev,
          settings: {
            ...prev.settings,
            ...(patch.soundEnabled !== undefined ? { soundEnabled: patch.soundEnabled } : {}),
            ...(patch.hapticsEnabled !== undefined ? { hapticsEnabled: patch.hapticsEnabled } : {}),
            ...(patch.reduceMotion !== undefined ? { reduceMotion: patch.reduceMotion } : {}),
            ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
          },
        }));
      }

      if (patch.includeWaveBInDaily !== undefined) {
        sidecar.setIncludeWaveBInDaily(patch.includeWaveBInDaily);
        setTelemetry(sidecar.load());
      }
    },
    [commit],
  );

  const setDefaultMode = useCallback<AppStoreApi['setDefaultMode']>((mode) => {
    sidecar.setDefaultMode(mode);
    setTelemetry(sidecar.load());
  }, []);

  const recordRating = useCallback<AppStoreApi['recordRating']>((snapshot) => {
    sidecar.appendRating(snapshot);
    setTelemetry(sidecar.load());
  }, []);

  const recordDailyProgress = useCallback<AppStoreApi['recordDailyProgress']>((completed) => {
    sidecar.setDailyProgress(toLocalDateKey(new Date()), completed);
    setTelemetry(sidecar.load());
  }, []);

  /**
   * Fold new question fingerprints into the bounded per-game history through
   * the same ref-based `commit()` path the rest of the hook uses, so the ring
   * buffer can never exceed `QUESTION_HISTORY_LIMIT` entries per game and an
   * unreadable (corrupt) document is never overwritten.
   */
  const recordQuestionFingerprints = useCallback<AppStoreApi['recordQuestionFingerprints']>(
    (gameId, fingerprints) => {
      if (statusRef.current !== 'ready') return false;
      if (store.readRaw().kind === 'corrupt') return false;

      return commit((prev) => ({
        ...prev,
        questionHistory: appendFingerprints(prev.questionHistory, gameId, fingerprints),
      }));
    },
    [commit],
  );

  /* --- export / import / reset ------------------------------------- */
  const exportJson = useCallback<AppStoreApi['exportJson']>(() => store.exportJson(), []);

  const importJson = useCallback<AppStoreApi['importJson']>((json) => {
    const result = store.importJson(json);
    if (!result.ok) return { ok: false, error: result.error };

    // Adopt the imported document and clear stale telemetry in the same step.
    dataRef.current = result.data;
    setData(result.data);
    statusRef.current = 'ready';
    setStatus('ready');
    setCorruptRaw('');
    sidecar.clear();
    setTelemetry(sidecar.load());
    return { ok: true };
  }, []);

  const resetData = useCallback<AppStoreApi['resetData']>(() => {
    const fresh = store.reset();
    dataRef.current = fresh;
    setData(fresh);
    statusRef.current = 'ready';
    setStatus('ready');
    setCorruptRaw('');
    sidecar.clear();
    setTelemetry(sidecar.load());
  }, []);

  /* --- corrupt recovery -------------------------------------------- */
  const saveCorruptBackup = useCallback<AppStoreApi['saveCorruptBackup']>(() => {
    if (corruptRaw.length === 0) return false;

    try {
      const blob = new Blob([corruptRaw], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `matiks-solo-corrupt-backup-${Date.now()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  }, [corruptRaw]);

  /**
   * Leave the recovery screen WITHOUT discarding anything: re-read storage and
   * only adopt it when it is genuinely readable.
   */
  const dismissCorrupt = useCallback<AppStoreApi['dismissCorrupt']>(() => {
    if (store.readRaw().kind === 'corrupt') return;

    const outcome = store.load();
    dataRef.current = outcome.data;
    setData(outcome.data);
    setCorruptRaw('');
    statusRef.current = 'ready';
    setStatus('ready');
  }, []);

  return {
    status,
    data,
    telemetry,
    view,
    prefersReducedMotion,
    preferences,
    setView,
    commit,
    commitWaveBSession,
    commitWaveCSession,
    setPreferences,
    setDefaultMode,
    recordRating,
    recordDailyProgress,
    recordQuestionFingerprints,
    exportJson,
    importJson,
    resetData,
    corruptRaw,
    saveCorruptBackup,
    dismissCorrupt,
  };
}

/** Convenience helper so views can build a safe default document. */
export function emptySaveData(): MatiksSaveDataV2 {
  return createEmptySaveData();
}