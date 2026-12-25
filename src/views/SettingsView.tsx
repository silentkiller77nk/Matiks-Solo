/**
 * SettingsView — preferences, backup and the danger zone.
 *
 * Sound / haptics / reduce-motion are written straight into the persisted v2
 * `settings` slice, so they survive reloads and travel with a backup. Only
 * `defaultMode` rides in the sidecar (it has no schema home).
 */

import { useRef, useState } from 'react';

import type { AppPreferences } from '../state/useAppStore';
import type { ThemePreference } from '../storage/schema';
import type { GameMode } from '../domain/types';

import { MonitorIcon, MoonIcon, SunIcon } from '../components/icons';
import { Button, Card, Modal, SectionTitle, Toggle } from '../components/ui';

export interface SettingsViewProps {
  readonly preferences: AppPreferences;
  readonly onSetPreferences: (patch: Partial<Omit<AppPreferences, 'defaultMode'>>) => void;
  readonly onSetDefaultMode: (mode: GameMode) => void;
  readonly onExport: () => string;
  readonly onImport: (json: string) => { ok: boolean; error?: string };
  readonly onReset: () => void;
}

const MODE_OPTIONS: ReadonlyArray<{ readonly id: GameMode; readonly label: string }> = [
  { id: 'ranked_bot', label: 'Rated Bot' },
  { id: 'practice_bot', label: 'Practice Bot' },
];

const THEME_OPTIONS: ReadonlyArray<{
  readonly id: ThemePreference;
  readonly label: string;
}> = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

function ThemeOptionIcon({ id }: { readonly id: ThemePreference }) {
  switch (id) {
    case 'dark':
      return <MoonIcon className="h-4 w-4" />;
    case 'light':
      return <SunIcon className="h-4 w-4" />;
    case 'system':
      return <MonitorIcon className="h-4 w-4" />;
  }
}

export function SettingsView({
  preferences,
  onSetPreferences,
  onSetDefaultMode,
  onExport,
  onImport,
  onReset,
}: SettingsViewProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; message: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const activeTheme: ThemePreference = preferences.theme ?? 'dark';

  const handleExport = (): void => {
    try {
      const json = onExport();
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `matiks-solo-backup-${Date.now()}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setToast({ ok: true, message: 'Backup downloaded.' });
    } catch {
      setToast({ ok: false, message: 'Export failed — the browser blocked the download.' });
    }
  };

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const result = onImport(String(reader.result ?? ''));
      setToast(
        result.ok
          ? { ok: true, message: 'Backup restored.' }
          : { ok: false, message: result.error ?? 'Import failed.' },
      );
    };
    reader.onerror = () => setToast({ ok: false, message: 'Could not read that file.' });
    reader.readAsText(file);

    // Reset so picking the same file twice still fires `change`.
    event.target.value = '';
  };

  return (
    <div className="min-h-dvh bg-base pb-24 sm:pb-8 sm:pl-20">
      <div className="mx-auto w-full max-w-2xl space-y-5 px-4 py-5">
        <h1 className="text-xl font-bold text-text-primary">Settings</h1>

        {/* --- Appearance -------------------------------------------- */}
        <section>
          <SectionTitle>Appearance</SectionTitle>
          <Card>
            <div className="mb-2 text-sm font-medium text-text-primary">Theme</div>
            <div
              className="inline-flex w-full gap-1 rounded-key border border-subtle bg-surface-2 p-1"
              role="group"
              aria-label="Appearance theme"
            >
              {THEME_OPTIONS.map((option) => {
                const selected = activeTheme === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onSetPreferences({ theme: option.id })}
                    aria-pressed={selected}
                    className={`inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 rounded-key px-2 text-xs font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                      selected
                        ? 'bg-accent text-on-accent'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    <ThemeOptionIcon id={option.id} />
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-text-muted">
              {activeTheme === 'system'
                ? 'Matches your device appearance setting.'
                : activeTheme === 'light'
                  ? 'Precision Ice Slate with Electric Cobalt accents.'
                  : 'Obsidian HUD with Cyber Emerald accents.'}
            </p>
          </Card>
        </section>

        {/* --- Preferences ------------------------------------------- */}
        <section>
          <SectionTitle>Preferences</SectionTitle>
          <Card className="divide-y divide-subtle">
            <Toggle
              checked={preferences.soundEnabled}
              onChange={(next) => onSetPreferences({ soundEnabled: next })}
              label="Sound"
              description="Gentle chimes on round results"
            />
            <Toggle
              checked={preferences.hapticsEnabled}
              onChange={(next) => onSetPreferences({ hapticsEnabled: next })}
              label="Haptics"
              description="Vibrate on supported devices"
            />
            <Toggle
              checked={preferences.reduceMotion}
              onChange={(next) => onSetPreferences({ reduceMotion: next })}
              label="Reduce Motion"
              description="Also honours your system setting"
            />
            <Toggle
              checked={preferences.includeWaveBInDaily}
              onChange={(next) => onSetPreferences({ includeWaveBInDaily: next })}
              label="Include Wave B in Daily Challenge"
              description="Opt in to the Wave B pool for daily sessions"
            />

            <div className="py-3">
              <div className="mb-2 text-sm font-medium text-text-primary">Default Match Mode</div>
              <div className="inline-flex w-full rounded-key bg-elevated p-1" role="group">
                {MODE_OPTIONS.map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => onSetDefaultMode(option.id)}
                    aria-pressed={preferences.defaultMode === option.id}
                    className={`min-h-12 flex-1 rounded-key px-2 text-xs font-semibold transition-colors ${
                      preferences.defaultMode === option.id
                        ? 'bg-brand-lime text-ink'
                        : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-text-tertiary">
                {preferences.defaultMode === 'practice_bot'
                  ? 'Practice Bot leaves your Elo untouched (K=0).'
                  : 'Rated Bot moves your category rating.'}
              </p>
            </div>
          </Card>
        </section>

        {/* --- Data --------------------------------------------------- */}
        <section>
          <SectionTitle>Data</SectionTitle>
          <Card className="space-y-2">
            <Button className="w-full justify-start" onClick={handleExport}>
              Export Backup (JSON)
            </Button>

            <Button className="w-full justify-start" onClick={() => fileRef.current?.click()}>
              Import Backup
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              onChange={handleFile}
              className="hidden"
              aria-label="Import backup file"
            />

            {toast ? (
              <p
                role="status"
                className={`text-xs ${toast.ok ? 'text-brand-lime' : 'text-status-error'}`}
              >
                {toast.message}
              </p>
            ) : null}
          </Card>
        </section>

        {/* --- Danger zone -------------------------------------------- */}
        <section>
          <SectionTitle>Danger Zone</SectionTitle>
          <Card className="border-status-error/30">
            <p className="mb-3 text-xs text-text-secondary">
              Permanently deletes all ratings, history, streak and logs from this device.
            </p>
            <Button variant="danger" className="w-full" onClick={() => setConfirmOpen(true)}>
              Reset All Data
            </Button>
          </Card>
        </section>
      </div>

      {/* Double confirmation */}
      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Reset all data?">
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            This cannot be undone. Export a backup first if you might want this data later.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button
              variant="danger"
              onClick={() => {
                onReset();
                setConfirmOpen(false);
                setToast({ ok: true, message: 'All data reset.' });
              }}
            >
              Yes, reset
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}