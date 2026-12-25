/**
 * Navigation — bottom tab bar on mobile portrait, preserved rail at >= 600px
 * for backward compatibility with existing views until Phase 3.
 *
 * Hidden entirely during a live duel so the HUD and keypad own the viewport.
 * Touch targets are >= 48px and the bottom bar respects the device safe area.
 */

import type { ReactNode } from 'react';

import type { ViewId } from '../state/useAppStore';
import { GamesIcon, HomeIcon, ProgressIcon, SettingsIcon } from './icons';

const TABS: ReadonlyArray<{ readonly id: ViewId; readonly label: string; readonly icon: ReactNode }> = [
  { id: 'arena', label: 'Arena', icon: <HomeIcon className="h-5 w-5" /> },
  { id: 'train', label: 'Train', icon: <GamesIcon className="h-5 w-5" /> },
  { id: 'progress', label: 'Progress', icon: <ProgressIcon className="h-5 w-5" /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon className="h-5 w-5" /> },
];

export interface NavigationProps {
  readonly current: ViewId;
  readonly onNavigate: (view: ViewId) => void;
  readonly hidden?: boolean;
}

export function Navigation({ current, onNavigate, hidden }: NavigationProps) {
  if (hidden) return null;

  return (
    <>
      {/* --- Mobile bottom bar -------------------------------------- */}
      <nav
        className="pb-safe fixed inset-x-0 bottom-0 z-40 border-t border-subtle bg-surface sm:hidden"
        aria-label="Primary"
      >
        <ul className="px-safe flex h-16 items-stretch">
          {TABS.map((tab) => (
            <li key={tab.id} className="flex flex-1">
              <TabButton
                tab={tab}
                active={current === tab.id}
                onSelect={() => onNavigate(tab.id)}
                layout="vertical"
              />
            </li>
          ))}
        </ul>
      </nav>

      {/* --- Legacy >= 600px rail (kept for Phase 3 compatibility) -- */}
      <nav
        className="fixed inset-y-0 left-0 z-40 hidden w-20 flex-col items-center gap-2 border-r border-subtle bg-surface py-4 sm:flex"
        aria-label="Primary"
      >
        {TABS.map((tab) => (
          <TabButton
            key={tab.id}
            tab={tab}
            active={current === tab.id}
            onSelect={() => onNavigate(tab.id)}
            layout="rail"
          />
        ))}
      </nav>
    </>
  );
}

function TabButton({
  tab,
  active,
  onSelect,
  layout,
}: {
  readonly tab: (typeof TABS)[number];
  readonly active: boolean;
  readonly onSelect: () => void;
  readonly layout: 'vertical' | 'rail';
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={tab.label}
      aria-current={active ? 'page' : undefined}
      className={`relative flex min-h-12 w-full flex-col items-center justify-center gap-1 transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
        layout === 'rail' ? 'min-w-16 rounded-key' : ''
      } ${
        active
          ? layout === 'rail'
            ? 'bg-accent text-on-accent'
            : 'text-accent'
          : 'text-text-secondary hover:text-text-primary'
      }`}
    >
      {active && layout === 'vertical' ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-accent"
        />
      ) : null}
      {tab.icon}
      <span className="text-[10px] font-medium leading-none">{tab.label}</span>
    </button>
  );
}
