/**
 * Navigation — bottom tab bar on mobile, left rail from 600px up.
 *
 * Hidden entirely during a live duel so the HUD and keypad own the viewport.
 * Touch targets are >= 48px and the bottom bar respects the iOS safe-area inset.
 */

import type { ReactNode } from 'react';

import type { ViewId } from '../state/useAppStore';

const TABS: ReadonlyArray<{ readonly id: ViewId; readonly label: string; readonly icon: ReactNode }> = [
  {
    id: 'arena',
    label: 'Arena',
    icon: (
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
    ),
  },
  {
    id: 'train',
    label: 'Train',
    icon: (
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
      />
    ),
  },
  {
    id: 'progress',
    label: 'Progress',
    icon: (
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2}
        d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"
      />
    ),
  },
  {
    id: 'settings',
    label: 'Settings',
    icon: (
      <>
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeWidth={2}
          d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
        />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </>
    ),
  },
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
        className="fixed inset-x-0 bottom-0 z-40 border-t border-subtle bg-card pb-[env(safe-area-inset-bottom)] sm:hidden"
        aria-label="Primary"
      >
        <ul className="flex h-16 items-stretch">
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

      {/* --- Desktop rail (>= 600px) --------------------------------- */}
      <nav
        className="fixed inset-y-0 left-0 z-40 hidden w-20 flex-col items-center gap-2 border-r border-subtle bg-card py-4 sm:flex"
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
      className={`flex min-h-12 w-full flex-col items-center justify-center gap-1 transition-colors ${
        layout === 'rail' ? 'min-w-16 rounded-key' : ''
      } ${
        active
          ? layout === 'rail'
            ? 'bg-brand-lime text-ink'
            : 'text-brand-lime'
          : 'text-text-secondary hover:text-text-primary'
      }`}
    >
      <svg
        aria-hidden="true"
        fill="none"
        viewBox="0 0 24 24"
        stroke="currentColor"
        className="h-5 w-5"
      >
        {tab.icon}
      </svg>
      <span className="text-[10px] font-medium leading-none">{tab.label}</span>
    </button>
  );
}