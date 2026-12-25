/**
 * ui.tsx — Shared presentation primitives.
 *
 * Token-driven for High-Tech Dual Theme (Dark + Light) with no blur filters,
 * no heavy shadows, crisp 1px borders, and >= 48px (`min-h-12`) targets.
 */

import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { getCategory } from '../domain/registry';
import type { CategoryId } from '../domain/types';
import { CloseIcon } from './icons';

/* ------------------------------------------------------------------ */
/* Category accents                                                    */
/* ------------------------------------------------------------------ */

/** Raw accent hex for a category, safe for inline SVG/canvas styles. */
export function accentHex(categoryId: CategoryId): string {
  try {
    return getCategory(categoryId).accentHex;
  } catch {
    return '#93A8B8';
  }
}

/** A thin accent bar tinted with the category colour. */
export function AccentBar({
  categoryId,
  className = '',
}: {
  readonly categoryId: CategoryId;
  readonly className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`block h-1 w-10 rounded-full ${className}`}
      style={{ backgroundColor: accentHex(categoryId) }}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Buttons                                                             */
/* ------------------------------------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-bright active:bg-accent',
  secondary: 'border border-subtle bg-surface-2 text-text-primary hover:border-strong',
  ghost: 'text-text-secondary hover:bg-surface-2 hover:text-text-primary',
  danger:
    'border border-status-error/40 bg-status-error/10 text-status-error hover:bg-status-error/20',
};

export interface ButtonProps {
  readonly children: ReactNode;
  readonly onClick?: () => void;
  readonly variant?: ButtonVariant;
  readonly disabled?: boolean;
  readonly className?: string;
  readonly ariaLabel?: string;
  readonly type?: 'button' | 'submit';
}

export function Button({
  children,
  onClick,
  variant = 'secondary',
  disabled = false,
  className = '',
  ariaLabel,
  type = 'button',
}: ButtonProps) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`inline-flex min-h-12 items-center justify-center rounded-card px-4 text-sm font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON_VARIANTS[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Surfaces                                                            */
/* ------------------------------------------------------------------ */

export function Card({
  children,
  className = '',
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return <div className={`surface-card p-4 ${className}`}>{children}</div>;
}

export interface TopBarProps {
  readonly left?: ReactNode;
  readonly center?: ReactNode;
  readonly right?: ReactNode;
  readonly className?: string;
}

/** Solid sticky top bar with safe-area top inset and hairline bottom border. */
export function TopBar({ left, center, right, className = '' }: TopBarProps) {
  return (
    <header
      className={`pt-safe sticky top-0 z-30 border-b border-subtle bg-surface ${className}`}
    >
      <div className="px-safe mx-auto flex min-h-14 w-full max-w-lg items-center justify-between gap-2 px-4">
        <div className="flex min-w-0 shrink-0 items-center justify-start gap-2">{left}</div>
        <div className="min-w-0 flex-1 truncate text-center text-sm font-semibold text-text-primary">
          {center}
        </div>
        <div className="flex min-w-0 shrink-0 items-center justify-end gap-2">{right}</div>
      </div>
    </header>
  );
}

export interface HudCardProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly accent?: 'none' | 'primary' | 'secondary' | 'success' | 'warn' | 'error';
}

const HUD_ACCENT_BAR: Record<NonNullable<HudCardProps['accent']>, string> = {
  none: '',
  primary: 'bg-accent',
  secondary: 'bg-accent-secondary',
  success: 'bg-status-success',
  warn: 'bg-status-warn',
  error: 'bg-status-error',
};

/** Elevated HUD panel with crisp 1px border, optional 2px top accent bar, zero blur. */
export function HudCard({ children, className = '', accent = 'none' }: HudCardProps) {
  return (
    <div
      className={`relative overflow-hidden rounded-card border border-subtle bg-surface ${className}`}
    >
      {accent !== 'none' ? (
        <span
          aria-hidden="true"
          className={`absolute inset-x-0 top-0 h-0.5 ${HUD_ACCENT_BAR[accent]}`}
        />
      ) : null}
      <div className="p-4">{children}</div>
    </div>
  );
}

export interface StatTileProps {
  readonly icon?: ReactNode;
  readonly value: ReactNode;
  readonly label: string;
  readonly className?: string;
}

/** Compact mobile KPI tile ready for 2×2 portrait grids. */
export function StatTile({ icon, value, label, className = '' }: StatTileProps) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-1 rounded-card border border-subtle bg-surface p-3 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 text-text-secondary">
        <span className="truncate text-xs font-medium">{label}</span>
        {icon ? <span className="shrink-0 text-accent">{icon}</span> : null}
      </div>
      <div className="font-mono text-xl font-bold leading-tight tabular-nums text-text-primary">
        {value}
      </div>
    </div>
  );
}

export type StatusTone = 'neutral' | 'accent' | 'success' | 'warn' | 'error';

const STATUS_BADGE_STYLES: Record<StatusTone, string> = {
  neutral: 'border-subtle bg-surface-2 text-text-secondary',
  accent: 'border-accent/40 bg-accent-tint text-accent',
  success: 'border-status-success/40 bg-status-success/10 text-status-success',
  warn: 'border-status-warn/40 bg-status-warn/10 text-status-warn',
  error: 'border-status-error/40 bg-status-error/10 text-status-error',
};

export interface StatusBadgeProps {
  readonly icon: ReactNode;
  readonly label: string;
  readonly tone?: StatusTone;
  readonly className?: string;
}

/** Icon + text status pill — never communicates status by color alone. */
export function StatusBadge({ icon, label, tone = 'neutral', className = '' }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold leading-none ${STATUS_BADGE_STYLES[tone]} ${className}`}
    >
      <span aria-hidden="true" className="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span>{label}</span>
    </span>
  );
}

export function SectionTitle({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-text-secondary">
        {children}
      </h2>
      {action}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Toggle                                                              */
/* ------------------------------------------------------------------ */

export interface ToggleProps {
  readonly checked: boolean;
  readonly onChange: (next: boolean) => void;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
}

export function Toggle({ checked, onChange, label, description, disabled }: ToggleProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <div className="min-w-0">
        <div className="text-sm font-medium text-text-primary">{label}</div>
        {description ? <div className="text-xs text-text-secondary">{description}</div> : null}
      </div>

      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className="relative flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-key transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-40"
      >
        {/* Visual pill inside a 48px hit area — the switch must be thumb-sized. */}
        <span
          className={`relative h-7 w-12 rounded-full transition-colors duration-fast ${
            checked ? 'bg-accent' : 'bg-subtle'
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-1 h-5 w-5 rounded-full transition-transform duration-fast ${
              checked ? 'translate-x-6 bg-on-accent' : 'translate-x-1 bg-text-secondary'
            }`}
          />
        </span>
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Numeric readout                                                     */
/* ------------------------------------------------------------------ */

/** Any numeric value: always tabular so digits never jitter. */
export function Stat({
  value,
  label,
  className = '',
}: {
  readonly value: ReactNode;
  readonly label?: string;
  readonly className?: string;
}) {
  return (
    <div className={className}>
      <div className="font-mono text-base font-bold tabular-nums text-text-primary">{value}</div>
      {label ? <div className="text-xs text-text-secondary">{label}</div> : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* BottomSheet & Modal                                                 */
/* ------------------------------------------------------------------ */

export interface BottomSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly children: ReactNode;
}

/** Mobile slide-up sheet with grab handle, pb-safe, Escape & hardware-back dismiss. */
export function BottomSheet({ open, onClose, title, children }: BottomSheetProps) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    closeRef.current?.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const onHardwareBack = (event: Event): void => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('matiks:hardware-back', onHardwareBack);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('matiks:hardware-back', onHardwareBack);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="pb-safe max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-card border-x border-t border-subtle bg-surface px-4 pt-2"
        onClick={(event) => event.stopPropagation()}
      >
        <div aria-hidden="true" className="mx-auto mb-2 h-1 w-10 rounded-full bg-strong" />
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">{title}</h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close sheet"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-key text-text-secondary transition-colors duration-fast hover:bg-surface-2 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="pb-4">{children}</div>
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly children: ReactNode;
}) {
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };

    const onHardwareBack = (event: Event): void => {
      if (event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('matiks:hardware-back', onHardwareBack);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('matiks:hardware-back', onHardwareBack);
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="pb-safe max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-card border border-subtle bg-surface p-5 sm:rounded-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-12 w-12 items-center justify-center rounded-key text-text-secondary transition-colors duration-fast hover:bg-surface-2 hover:text-text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Progress ring                                                       */
/* ------------------------------------------------------------------ */

export function ProgressRing({
  value,
  max,
  size = 56,
  label,
}: {
  readonly value: number;
  readonly max: number;
  readonly size?: number;
  readonly label: string;
}) {
  const radius = (size - 8) / 2;
  const circumference = 2 * Math.PI * radius;
  const ratio = max <= 0 ? 0 : Math.min(1, Math.max(0, value / max));

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      className="shrink-0"
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--border-subtle)"
        strokeWidth="5"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--accent-primary)"
        strokeWidth="5"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        fill="var(--text-primary)"
        className="font-mono"
        style={{ fontSize: size * 0.26, fontVariantNumeric: 'tabular-nums' }}
      >
        {value}/{max}
      </text>
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Locked card (Wave B/C)                                              */
/* ------------------------------------------------------------------ */

export function LockedCard({
  code,
  title,
  wave,
}: {
  readonly code: string;
  readonly title: string;
  readonly wave: 'B' | 'C';
}) {
  return (
    <div
      className="relative flex min-h-[92px] flex-col justify-between rounded-card border border-subtle bg-surface p-3 opacity-40"
      aria-disabled="true"
      role="img"
      aria-label={`${code} ${title} — coming soon in Wave ${wave}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-xs tabular-nums text-text-muted">{code}</span>
        <svg
          aria-hidden="true"
          className="h-4 w-4 text-text-muted"
          fill="currentColor"
          viewBox="0 0 20 20"
        >
          <path
            fillRule="evenodd"
            d="M5 9V7a5 5 0 0110 0v2a2 2 0 012 2v5a2 2 0 01-2 2H5a2 2 0 01-2-2v-5a2 2 0 012-2zm8-2v2H7V7a3 3 0 016 0z"
            clipRule="evenodd"
          />
        </svg>
      </div>
      <div>
        <div className="truncate text-sm font-semibold text-text-primary">{title}</div>
        <div className="text-xs text-text-muted">Coming soon (Wave {wave})</div>
      </div>
    </div>
  );
}
