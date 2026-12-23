/**
 * Matiks Solo — Local persistence.
 *
 * The ONLY module allowed to touch `localStorage`. Everything it stores has
 * already been shaped and validated by the pure domain + schema layers.
 *
 * Guarantees:
 *   - Writes are atomic: the previous good document is kept in a backup key
 *     and restored if the new write fails (quota, private mode, etc).
 *   - Reads never throw: corrupt or unknown payloads fall back to a fresh
 *     v2 document, and a recognisable v1 document is migrated forward.
 */

import { SCHEMA_VERSION, createEmptySaveData, normalizeSaveData, validateSaveData } from './schema';
import type { MatiksSaveDataV2 } from './schema';

/* ------------------------------------------------------------------ */
/* Storage abstraction                                                 */
/* ------------------------------------------------------------------ */

/**
 * Minimal subset of the Web Storage API.
 * Injecting this keeps the store testable without a DOM.
 */
export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Default localStorage key for the save document. */
export const STORAGE_KEY = 'matiks-solo:save';

/** Key holding the last known-good document, used for atomic rollback. */
export const BACKUP_KEY = 'matiks-solo:save.backup';

/** Key recording which schema version last wrote successfully. */
export const VERSION_KEY = 'matiks-solo:schemaVersion';

/**
 * Resolve the real `localStorage`, or null when it is unavailable
 * (SSR, Node, or a browser with storage blocked).
 */
export function resolveLocalStorage(): StorageLike | null {
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (!candidate) return null;
    // Touch it once: Safari private mode throws on first access.
    const probe = '__matiks_probe__';
    candidate.setItem(probe, '1');
    candidate.removeItem(probe);
    return candidate;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Result types                                                        */
/* ------------------------------------------------------------------ */

export type LoadOutcome =
  | { readonly status: 'fresh'; readonly data: MatiksSaveDataV2 }
  | { readonly status: 'loaded'; readonly data: MatiksSaveDataV2 }
  | {
      readonly status: 'migrated';
      readonly data: MatiksSaveDataV2;
      readonly fromVersion: number;
    }
  | { readonly status: 'recovered'; readonly data: MatiksSaveDataV2; readonly reason: string };

/* ------------------------------------------------------------------ */
/* Raw read (Phase 3 — corrupt-storage recovery)                       */
/* ------------------------------------------------------------------ */

/**
 * The three states a raw storage read can land in.
 *
 * `corrupt` is deliberately distinct from `absent`: an absent key means a
 * fresh install, while a corrupt key means the only copy of the player's data
 * is on disk but unreadable. Collapsing the two is what causes silent data
 * loss, so the UI treats them very differently.
 */
export type RawReadKind = 'absent' | 'parsed' | 'corrupt';

export interface RawReadResult {
  readonly kind: RawReadKind;
  /**
   * The exact bytes stored under the save key, or `''` when absent.
   * Surfaced so the recovery screen can offer a byte-faithful backup of
   * unreadable data instead of discarding it.
   */
  readonly raw: string;
}

export type SaveOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

export type ImportOutcome =
  | { readonly ok: true; readonly data: MatiksSaveDataV2 }
  | { readonly ok: false; readonly error: string };

export interface LocalStore {
  readonly storage: StorageLike | null;
  load(): LoadOutcome;
  save(data: MatiksSaveDataV2): SaveOutcome;
  /** Serialise the current document for backup / transfer. */
  exportJson(): string;
  /** Validate and adopt an exported document. */
  importJson(json: string): ImportOutcome;
  reset(): MatiksSaveDataV2;
  /** True when a save document currently exists on disk. */
  hasSave(): boolean;
  /**
   * Read the save key WITHOUT parsing or normalising, distinguishing an absent
   * key from unreadable bytes.
   *
   * `load()` cannot answer this question: it maps both a corrupt payload and an
   * unrecognisable-but-valid JSON document to `recovered` + a fresh document,
   * which is indistinguishable from a clean install to the caller. Reading the
   * raw key first is the only way the UI can offer recovery instead of
   * silently overwriting the player's only copy.
   */
  readRaw(): RawReadResult;
}

/* ------------------------------------------------------------------ */
/* Factory                                                             */
/* ------------------------------------------------------------------ */

export interface LocalStoreOptions {
  /** Injected storage; defaults to `localStorage` when available. */
  readonly storage?: StorageLike | null;
  readonly key?: string;
  readonly backupKey?: string;
  readonly versionKey?: string;
  /** Injected clock so `updatedAt` is deterministic under test. */
  readonly now?: () => string;
}

/** In-memory StorageLike, handy for tests and storage-less environments. */
export function createMemoryStorage(initial?: Record<string, string>): StorageLike & {
  readonly dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial ?? {}));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

/**
 * Create a local store bound to a storage backend.
 *
 * Pass `storage: null` to run fully in-memory (useful in tests and in
 * environments where persistence is unavailable).
 */
export function createLocalStore(options: LocalStoreOptions = {}): LocalStore {
  const storage = options.storage !== undefined ? options.storage : resolveLocalStorage();
  const key = options.key ?? STORAGE_KEY;
  const backupKey = options.backupKey ?? BACKUP_KEY;
  const versionKey = options.versionKey ?? VERSION_KEY;
  const now = options.now ?? (() => new Date().toISOString());

  type RawRead =
    | { readonly kind: 'absent' }
    | { readonly kind: 'parsed'; readonly value: unknown }
    | { readonly kind: 'corrupt' };

  /**
   * Read + parse a key without ever throwing.
   *
   * Corrupt payloads are reported distinctly from an absent key so the caller
   * can offer recovery instead of silently treating corruption as a fresh
   * install (which would overwrite the only copy of the data).
   */
  function readRawInternal(targetKey: string): RawRead {
    if (!storage) return { kind: 'absent' };

    let raw: string | null;
    try {
      raw = storage.getItem(targetKey);
    } catch {
      return { kind: 'absent' };
    }

    if (raw === null || raw.length === 0) return { kind: 'absent' };

    try {
      return { kind: 'parsed', value: JSON.parse(raw) as unknown };
    } catch {
      return { kind: 'corrupt' };
    }
  }

  /**
   * Public raw read for the recovery screen. Never throws and never writes, so
   * calling it cannot damage the bytes it is reporting on.
   */
  function readRaw(): RawReadResult {
    if (!storage) return { kind: 'absent', raw: '' };

    let raw: string | null;
    try {
      raw = storage.getItem(key);
    } catch {
      return { kind: 'absent', raw: '' };
    }

    if (raw === null || raw.length === 0) return { kind: 'absent', raw: '' };

    try {
      JSON.parse(raw);
      return { kind: 'parsed', raw };
    } catch {
      // Unparseable: hand the caller the exact bytes so they can be backed up.
      return { kind: 'corrupt', raw };
    }
  }

  /** Write a raw string, reporting failure instead of throwing. */
  function writeRaw(targetKey: string, value: string): boolean {
    if (!storage) return true; // in-memory mode: nothing can fail
    try {
      storage.setItem(targetKey, value);
      return true;
    } catch {
      return false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Load                                                              */
  /* ---------------------------------------------------------------- */

  function load(): LoadOutcome {
    const read = readRawInternal(key);

    if (read.kind === 'absent') {
      return { status: 'fresh', data: createEmptySaveData(now()) };
    }

    if (read.kind === 'corrupt') {
      return {
        status: 'recovered',
        data: createEmptySaveData(now()),
        reason: 'Stored save data is not valid JSON and could not be parsed.',
      };
    }

    const parsed = read.value;

    // Detect a legacy payload before normalisation rewrites it.
    const record =
      typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
    const fromVersion =
      record && typeof record['schemaVersion'] === 'number' ? record['schemaVersion'] : 1;

    const normalized = normalizeSaveData(parsed, now());

    if (normalized === null) {
      // Parsed fine, but the shape is unrecognisable — start clean, keep a trace.
      return {
        status: 'recovered',
        data: createEmptySaveData(now()),
        reason: 'Stored save data could not be validated against any known schema.',
      };
    }

    if (fromVersion < SCHEMA_VERSION) {
      return { status: 'migrated', data: normalized, fromVersion };
    }

    return { status: 'loaded', data: normalized };
  }

  /* ---------------------------------------------------------------- */
  /* Save (atomic)                                                     */
  /* ---------------------------------------------------------------- */

  function save(data: MatiksSaveDataV2): SaveOutcome {
    if (!storage) return { ok: true }; // in-memory mode

    const check = validateSaveData(data);
    if (!check.ok) {
      const first = check.errors[0];
      const detail = first ? JSON.stringify(first) : 'unknown error';
      return { ok: false, error: `Refusing to save invalid document: ${detail}` };
    }

    const stamped: MatiksSaveDataV2 = { ...data, updatedAt: now() };
    const serialized = JSON.stringify(stamped);

    // Snapshot the current good document before overwriting anything.
    let previous: string | null = null;
    try {
      previous = storage.getItem(key);
    } catch {
      previous = null;
    }
    if (previous !== null) {
      writeRaw(backupKey, previous);
    }

    const written = writeRaw(key, serialized);

    if (!written) {
      // Roll back to the last good document if we have one.
      if (previous !== null) writeRaw(key, previous);
      return {
        ok: false,
        error: 'Failed to write save data (storage may be full or blocked).',
      };
    }

    writeRaw(versionKey, String(SCHEMA_VERSION));
    return { ok: true };
  }

  /* ---------------------------------------------------------------- */
  /* Export / import                                                   */
  /* ---------------------------------------------------------------- */

  function exportJson(): string {
    const read = readRawInternal(key);
    const parsed = read.kind === 'parsed' ? read.value : null;
    const normalized = normalizeSaveData(parsed, now());
    const document = normalized ?? createEmptySaveData(now());

    return JSON.stringify(
      {
        app: 'matiks-solo',
        exportedAt: now(),
        schemaVersion: SCHEMA_VERSION,
        data: document,
      },
      null,
      2,
    );
  }

  function importJson(json: string): ImportOutcome {
    let parsed: unknown;
    try {
      parsed = JSON.parse(json);
    } catch {
      return { ok: false, error: 'Import failed: the file is not valid JSON.' };
    }

    if (typeof parsed !== 'object' || parsed === null) {
      return { ok: false, error: 'Import failed: expected a JSON object.' };
    }

    const record = parsed as Record<string, unknown>;

    // Accept both the wrapped export envelope and a bare save document.
    const candidate =
      'data' in record && typeof record['data'] === 'object' && record['data'] !== null
        ? record['data']
        : parsed;

    const normalized = normalizeSaveData(candidate, now());

    if (normalized === null) {
      const check = validateSaveData(candidate);
      const first = !check.ok ? check.errors[0] : undefined;
      const detail = first ? JSON.stringify(first) : 'unrecognised structure';
      return { ok: false, error: `Import failed: ${detail}` };
    }

    const saveResult = save(normalized);
    if (!saveResult.ok) {
      return { ok: false, error: saveResult.error };
    }

    return { ok: true, data: normalized };
  }

  /* ---------------------------------------------------------------- */
  /* Misc                                                              */
  /* ---------------------------------------------------------------- */

  function reset(): MatiksSaveDataV2 {
    const fresh = createEmptySaveData(now());
    if (storage) {
      try {
        storage.removeItem(key);
        storage.removeItem(backupKey);
      } catch {
        // Ignore: removal failure must not block a reset.
      }
    }
    return fresh;
  }

  function hasSave(): boolean {
    return readRawInternal(key).kind !== 'absent';
  }

  return { storage, load, save, exportJson, importJson, reset, hasSave, readRaw };
}