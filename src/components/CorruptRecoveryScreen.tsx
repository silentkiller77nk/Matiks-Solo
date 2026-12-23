/**
 * CorruptRecoveryScreen — shown when `readRaw()` reports `corrupt`.
 *
 * The bytes are the player's only copy, so NOTHING here writes to storage until
 * they explicitly choose. Three ways out, in order of safety:
 *   1. Download the raw bytes for offline inspection / manual repair
 *   2. Import a known-good JSON backup
 *   3. Start fresh — behind an explicit confirmation modal
 */

import { useRef, useState } from 'react';

import { Button, Card, Modal } from './ui';

export interface CorruptRecoveryScreenProps {
  /** The exact unreadable bytes, surfaced for the backup download. */
  readonly raw: string;
  readonly onDownloadBackup: () => boolean;
  readonly onImport: (json: string) => { ok: boolean; error?: string };
  readonly onStartFresh: () => void;
  /** Leave the screen without touching storage (only valid if readable). */
  readonly onDismiss: () => void;
}

export function CorruptRecoveryScreen({
  raw,
  onDownloadBackup,
  onImport,
  onStartFresh,
  onDismiss,
}: CorruptRecoveryScreenProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const result = onImport(String(reader.result ?? ''));
      setStatus(
        result.ok
          ? { ok: true, message: 'Backup restored — loading your data.' }
          : { ok: false, message: result.error ?? 'That file is not a valid backup.' },
      );
    };
    reader.onerror = () => setStatus({ ok: false, message: 'Could not read that file.' });
    reader.readAsText(file);

    event.target.value = '';
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-base px-5 py-8">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <div
            aria-hidden="true"
            className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-status-error/15"
          >
            <svg
              className="h-7 w-7 text-status-error"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
              />
            </svg>
          </div>

          <h1 className="text-lg font-bold text-text-primary">Saved data could not be read</h1>
          <p className="mt-1 text-sm text-text-secondary">
            Your data is still on this device — Matiks has not deleted or overwritten anything.
            Pick how you would like to recover.
          </p>
        </div>

        <Card className="space-y-2">
          <Button className="w-full justify-start" onClick={() => {
            const ok = onDownloadBackup();
            setStatus(
              ok
                ? { ok: true, message: 'Raw data downloaded as a backup file.' }
                : { ok: false, message: 'Download blocked by the browser.' },
            );
          }}>
            Download raw data (backup)
          </Button>

          <Button className="w-full justify-start" onClick={() => fileRef.current?.click()}>
            Import a JSON backup
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json,.txt"
            onChange={handleFile}
            className="hidden"
            aria-label="Import backup file"
          />

          <Button variant="danger" className="w-full justify-start" onClick={() => setConfirmOpen(true)}>
            Start fresh (erases the unreadable data)
          </Button>

          {status ? (
            <p
              role="status"
              className={`text-xs ${status.ok ? 'text-brand-lime' : 'text-status-error'}`}
            >
              {status.message}
            </p>
          ) : null}
        </Card>

        {/* Only offered when the bytes are actually readable again. */}
        {raw.length > 0 ? (
          <button
            type="button"
            onClick={onDismiss}
            className="w-full text-center text-xs text-text-tertiary underline hover:text-text-secondary"
          >
            Try loading again without changing anything
          </button>
        ) : null}

        <p className="text-center text-xs text-text-tertiary">
          All data stays on this device.
        </p>
      </div>

      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Start fresh?"
      >
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            This permanently deletes the unreadable data and creates a new profile. Download the
            raw backup first if you want to keep a copy.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmOpen(false);
                onStartFresh();
              }}
            >
              Yes, start fresh
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}