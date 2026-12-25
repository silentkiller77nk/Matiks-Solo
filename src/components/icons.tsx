/**
 * Zero-dependency inline SVG icon kit for Matiks Solo.
 *
 * Every icon uses `viewBox="0 0 24 24"`, `strokeWidth="1.75"`, `aria-hidden="true"`,
 * and inherits `currentColor` so it adapts cleanly to Dark and Light themes.
 */

import type { ReactNode } from 'react';

import type { GameId } from '../domain/types';

export interface IconProps {
  readonly className?: string;
}

function SvgIcon({
  children,
  className = 'h-5 w-5',
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {children}
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Brand emblem                                                        */
/* ------------------------------------------------------------------ */

export function MatiksBrandIcon({ className = 'h-6 w-6' }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      <path d="M9 15V9l3 3.5L15 9v6" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2" />
    </SvgIcon>
  );
}

/* ------------------------------------------------------------------ */
/* Navigation icons                                                    */
/* ------------------------------------------------------------------ */

export function HomeIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M3.5 10.5L12 3.5l8.5 7" />
      <path d="M6 9.5V19a1.5 1.5 0 001.5 1.5h9A1.5 1.5 0 0018 19V9.5" />
      <path d="M10 20.5v-5h4v5" />
    </SvgIcon>
  );
}

export function GamesIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
    </SvgIcon>
  );
}

export function ProgressIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M4 19.5h16" />
      <path d="M7.5 19.5V13" />
      <path d="M12 19.5V9" />
      <path d="M16.5 19.5V5.5" />
    </SvgIcon>
  );
}

export function SettingsIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="12" cy="12" r="3.25" />
      <path d="M12 2.75v2.25M12 19v2.25M4.75 7.5l1.95 1.12M17.3 15.38l1.95 1.12M19.25 7.5l-1.95 1.12M6.7 15.38l-1.95 1.12M2.75 12H5M19 12h2.25" />
    </SvgIcon>
  );
}

/* ------------------------------------------------------------------ */
/* Metric & UI icons                                                   */
/* ------------------------------------------------------------------ */

export function TrophyIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M7 4.5h10v5a5 5 0 01-10 0v-5z" />
      <path d="M7 6.5H4.5a2 2 0 002 3.5H7" />
      <path d="M17 6.5h2.5a2 2 0 01-2 3.5H17" />
      <path d="M12 14.5v4M8.5 19.5h7" />
    </SvgIcon>
  );
}

export function TargetIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" fill="currentColor" />
    </SvgIcon>
  );
}

export function BoltIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M13 2.5L4.5 13h6.5l-1 8.5L19.5 11H13l0-8.5z" />
    </SvgIcon>
  );
}

export function FlameIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M12 3c2 2.5 5 5.2 5 9.5a5 5 0 01-10 0c0-2 1-3.8 2-5.2.3 1.4 1.3 2.2 2.5 2.2-.3-2.5.1-4.5.5-6.5z" />
    </SvgIcon>
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </SvgIcon>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M6 6l12 12M18 6L6 18" />
    </SvgIcon>
  );
}

export function PauseIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="6.5" y="5" width="3.5" height="14" rx="1" />
      <rect x="14" y="5" width="3.5" height="14" rx="1" />
    </SvgIcon>
  );
}

export function PlayIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M7 5l12 7-12 7V5z" />
    </SvgIcon>
  );
}

export function ChevronRightIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M9.5 6l6 6-6 6" />
    </SvgIcon>
  );
}

export function ChevronLeftIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M14.5 6l-6 6 6 6" />
    </SvgIcon>
  );
}

export function SunIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.5 12h-2M21.5 12h-2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" />
    </SvgIcon>
  );
}

export function MoonIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M20 14.5A8 8 0 119.5 4a6.2 6.2 0 0010.5 10.5z" />
    </SvgIcon>
  );
}

export function MonitorIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="3" y="4.5" width="18" height="12" rx="2" />
      <path d="M9 20h6M12 16.5V20" />
    </SvgIcon>
  );
}

export function HandStopIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M18 11V6a2 2 0 00-4 0v4" />
      <path d="M14 10V4a2 2 0 00-4 0v6" />
      <path d="M10 10V5.5a2 2 0 00-4 0V14" />
      <path d="M6 12.5a2 2 0 00-4 0V14a8 8 0 008 8h2a6 6 0 006-6v-5a2 2 0 00-4 0" />
    </SvgIcon>
  );
}

export function MedalIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M8 3l4 6 4-6" />
      <circle cx="12" cy="14.5" r="5.5" />
      <path d="M12 12v5" />
    </SvgIcon>
  );
}

export function HandshakeIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M3.5 11.5l4-4 4 4" />
      <path d="M20.5 11.5l-4-4-5 5" />
      <path d="M7.5 15.5l4 3 5-5" />
      <path d="M3.5 11.5l4 4M20.5 11.5l-4 4" />
    </SvgIcon>
  );
}

/* ------------------------------------------------------------------ */
/* 10 Distinct Game Icons (G01-G10)                                    */
/* ------------------------------------------------------------------ */

function MathArenaIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M5 7h5M7.5 4.5v5" />
      <path d="M14 7h5" />
      <path d="M5.5 15l4 4M9.5 15l-4 4" />
      <path d="M14 15.5h5M14 18.5h5" />
    </SvgIcon>
  );
}

function SequenceMemoryIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="5.5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="18.5" cy="12" r="2" />
      <path d="M7.5 12h2.5M14 12h2.5" />
      <path d="M5.5 7.5V6h13v1.5" />
    </SvgIcon>
  );
}

function LogicChallengeIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="6.5" cy="6.5" r="2.5" />
      <circle cx="17.5" cy="6.5" r="2.5" />
      <circle cx="12" cy="17.5" r="2.5" />
      <path d="M8.8 7.8L10.7 15M15.2 7.8L13.3 15M9 6.5h6" />
    </SvgIcon>
  );
}

function GridPuzzleIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17" />
      <rect x="9.5" y="9.5" width="5" height="5" fill="currentColor" opacity="0.25" />
    </SvgIcon>
  );
}

function DualNBackIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <rect x="3.5" y="7" width="11" height="11" rx="2" />
      <rect x="9.5" y="4" width="11" height="11" rx="2" />
      <path d="M12.5 8.5l2 2 3-3" />
    </SvgIcon>
  );
}

function StroopChallengeIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M12 3.5a8.5 8.5 0 100 17 8.5 8.5 0 000-17z" />
      <path d="M12 3.5v17" />
      <path d="M12 7.5h7M12 12h8.5M12 16.5h7" />
    </SvgIcon>
  );
}

function ReactionMasterIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <circle cx="12" cy="13" r="7.5" />
      <path d="M9.5 3h5M12 3v2.5M12 13l3-3" />
    </SvgIcon>
  );
}

function SpatialRotationIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M12 4l6.5 3.7v7.4L12 18.8 5.5 15.1V7.7L12 4z" />
      <path d="M12 11.4L18.5 7.7M12 11.4L5.5 7.7M12 11.4v7.4" />
    </SvgIcon>
  );
}

function VisualMemoryIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M2.5 12S6.2 6.5 12 6.5 21.5 12 21.5 12 17.8 17.5 12 17.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.75" />
    </SvgIcon>
  );
}

function AttentionSwitchIcon({ className }: IconProps) {
  return (
    <SvgIcon className={className}>
      <path d="M4.5 8.5h14l-3.2-3.2" />
      <path d="M19.5 15.5h-14l3.2 3.2" />
    </SvgIcon>
  );
}

export interface GameIconProps extends IconProps {
  readonly gameId: GameId;
}

export function GameIcon({ gameId, className = 'h-5 w-5' }: GameIconProps) {
  switch (gameId) {
    case 'mental_math_arena':
      return <MathArenaIcon className={className} />;
    case 'sequence_memory':
      return <SequenceMemoryIcon className={className} />;
    case 'logic_challenge':
      return <LogicChallengeIcon className={className} />;
    case 'grid_puzzle':
      return <GridPuzzleIcon className={className} />;
    case 'dual_n_back':
      return <DualNBackIcon className={className} />;
    case 'stroop_challenge':
      return <StroopChallengeIcon className={className} />;
    case 'reaction_master':
      return <ReactionMasterIcon className={className} />;
    case 'spatial_rotation':
      return <SpatialRotationIcon className={className} />;
    case 'visual_memory':
      return <VisualMemoryIcon className={className} />;
    case 'attention_switch':
      return <AttentionSwitchIcon className={className} />;
    default: {
      const _exhaustive: never = gameId;
      return _exhaustive;
    }
  }
}
