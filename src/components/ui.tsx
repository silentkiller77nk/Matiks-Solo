/**
 * ui.tsx — Shared presentation primitives.
 *
 * Every screen composes from these so the Neon Arena tokens stay consistent:
 * `#121313` base, `#1C1E1D` card, `#222424` elevated, `#2A3032` keypad,
 * `#212C2B` hud, and lime `#22C55E` CTAs carrying `#0A0A0A` ink (never white).
 */

import type { ReactNode } from 'react';

import { getCategory } from '../domain/registry';
import type { CategoryId } from '../domain/types';

/* ------------------------------------------------------------------ */
/* Category accents                                                    */
/* ------------------------------------------------------------------ */

/** Raw accent hex for a category, safe for inline SVG/canvas styles. */
export function accentHex(categoryId: CategoryId): string {
  try {
    return getCategory(categoryId).accentHex;
  } catch {
    return '#8B949E';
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
  // Lime CTA always carries near-black ink for WCAG AA contrast.
  primary: 'bg-brand-lime text-ink hover:bg-brand-lime-bright active:bg-brand-lime',
  secondary: 'border border-subtle bg-elevated text-text-primary hover:bg-keypad',
  ghost: 'text-text-secondary hover:bg-elevated hover:text-text-primary',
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
      className={`inline-flex min-h-12 items-center justify-center rounded-card px-4 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:cursor-not-allowed disabled:opacity-40 ${BUTTON_VARIANTS[variant]} ${className}`}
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
        className="relative flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-key transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lime disabled:opacity-40"
      >
        {/* Visual pill inside a 48px hit area — the switch must be thumb-sized. */}
        <span
          className={`relative h-7 w-12 rounded-full transition-colors ${
            checked ? 'bg-brand-lime' : 'bg-subtle'
          }`}
        >
          <span
            aria-hidden="true"
            className={`absolute top-1 h-5 w-5 rounded-full transition-transform ${
              checked ? 'translate-x-6 bg-ink' : 'translate-x-1 bg-text-secondary'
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
/* Modal                                                               */
/* ------------------------------------------------------------------ */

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
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div
        className="max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-card border border-subtle bg-card p-5 sm:rounded-card"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-text-primary">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="flex h-12 w-12 items-center justify-center rounded-key text-text-secondary hover:bg-elevated hover:text-text-primary"
          >
            ✕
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
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#2B2E2D" strokeWidth="5" />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="#22C55E"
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
        fill="#FFFFFF"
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
      className="relative flex min-h-[92px] flex-col justify-between rounded-card border border-subtle bg-card p-3 opacity-40"
      aria-disabled="true"
      role="img"
      aria-label={`${code} ${title} — coming soon in Wave ${wave}`}
    >
      <div className="flex items-start justify-between gap-2">
        <span className="font-mono text-xs tabular-nums text-text-tertiary">{code}</span>
        <svg
          aria-hidden="true"
          className="h-4 w-4 text-text-tertiary"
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
        <div className="text-xs text-text-tertiary">Coming soon (Wave {wave})</div>
      </div>
    </div>
  );
}