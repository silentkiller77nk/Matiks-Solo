/**
 * ArenaView — High-Tech Mobile Command Hub.
 *
 * Groups all 10 games cleanly into Bot Duel Arena (G01–G04) and Solo Cognitive
 * Training (G05–G10) using semantic dual-theme tokens, inline SVG icons, and a
 * BottomSheet sub-type selector. All figures come from the persisted document.
 */

import { useMemo, useState } from 'react';

import { getGame, getSubTypesForGame, getTechnique, isTechniqueId } from '../domain/registry';
import { formatElo, getRatingEntry } from '../domain/elo';
import { getCategorySkillState } from '../domain/adaptive';
import { getLevelProgress } from '../domain/xp';
import { SHIELD_CAP, isRepairOfferActive, toLocalDateKey } from '../domain/streak';
import { WAVE_A_GAMES, DAILY_CHALLENGE_SIZE } from '../domain/sessionBuilder';
import { WAVE_B_GAME_IDS } from '../domain/waveB/types';
import { WAVE_C_GAME_IDS } from '../domain/waveC/types';
import { GAME_DISPLAY_META, formatSubTypeLabel } from '../domain/displayLabels';
import type { DuelSessionMode } from '../domain/duelEngine';
import type { SoloRunMode } from '../domain/soloContinuity';
import type { MatiksSaveDataV2 } from '../storage/schema';
import type { SidecarData } from '../storage/store';
import type { GameId, GameMode, SubType } from '../domain/types';

import {
  BoltIcon,
  CheckIcon,
  ChevronRightIcon,
  FlameIcon,
  GameIcon,
  MatiksBrandIcon,
  PlayIcon,
  TargetIcon,
  TrophyIcon,
} from '../components/icons';
import {
  BottomSheet,
  Button,
  HudCard,
  Modal,
  ProgressRing,
  SectionTitle,
  StatTile,
  StatusBadge,
  TopBar,
} from '../components/ui';

export interface ArenaViewProps {
  readonly data: MatiksSaveDataV2;
  readonly telemetry: SidecarData;
  readonly defaultMode: GameMode;
  readonly onModeChange: (mode: GameMode) => void;
  readonly onStartDuel: (gameId: GameId, mode: GameMode, sessionMode?: DuelSessionMode) => void;
  readonly onWeaknessDrill: (gameId: GameId) => void;
  readonly onDailyChallenge: () => void;
  /** Launch a solo session with the exact chosen sub-type and optional run mode. */
  readonly onStartWaveB: (gameId: GameId, subType: SubType, runMode?: SoloRunMode) => void;
}

/** Solo-session disclosure shown in the solo lobby sheet. */
const SOLO_PRACTICE_NOTE =
  'Solo Practice · Updates Skill, XP & Metrics · Elo unchanged';

const SOLO_GAME_IDS: readonly GameId[] = [...WAVE_B_GAME_IDS, ...WAVE_C_GAME_IDS];

/** Local `YYYY-MM-DD`, used to tell today's daily progress from a stale day. */
function todayKey(): string {
  return toLocalDateKey(new Date());
}

export function ArenaView(props: ArenaViewProps) {
  const {
    data,
    telemetry,
    defaultMode,
    onModeChange,
    onStartDuel,
    onWeaknessDrill,
    onDailyChallenge,
    onStartWaveB,
  } = props;

  const [lobbyGame, setLobbyGame] = useState<GameId | null>(null);
  const [soloLobby, setSoloLobby] = useState<GameId | null>(null);
  const [streakOpen, setStreakOpen] = useState(false);
  const [duelFormat, setDuelFormat] = useState<DuelSessionMode>('quick');
  const [soloRunMode, setSoloRunMode] = useState<SoloRunMode>('standard');

  const levelProgress = getLevelProgress(data.economy.xp);

  const dailyDone =
    telemetry.daily !== null && telemetry.daily.dateKey === todayKey()
      ? telemetry.daily.completed
      : 0;

  const duelTiles = useMemo(
    () =>
      WAVE_A_GAMES.map((gameId) => {
        const game = getGame(gameId);
        return {
          gameId,
          game,
          meta: GAME_DISPLAY_META[gameId],
          rating: getRatingEntry(data.ratings, game.primaryCategory),
          skill: getCategorySkillState(data.adaptive, game.primaryCategory),
        };
      }),
    [data],
  );

  const soloTiles = useMemo(
    () =>
      SOLO_GAME_IDS.map((gameId) => {
        const game = getGame(gameId);
        return {
          gameId,
          game,
          meta: GAME_DISPLAY_META[gameId],
          skill: getCategorySkillState(data.adaptive, game.primaryCategory),
        };
      }),
    [data],
  );

  const soloSubTypes = useMemo(
    () => (soloLobby ? getSubTypesForGame(soloLobby) : []),
    [soloLobby],
  );

  // The CTA replays whatever duel game was played last, defaulting to G01.
  const lastGame = lastPlayedGame(data, duelTiles);
  const lastTile = duelTiles.find((t) => t.gameId === lastGame) ?? duelTiles[0];

  const totalAttempts = data.logs.attempts.length;
  const totalCorrect = data.logs.attempts.reduce((acc, a) => acc + (a.correct ? 1 : 0), 0);
  const overallAccuracy =
    totalAttempts === 0 ? '—' : `${Math.round((totalCorrect / totalAttempts) * 100)}%`;

  return (
    <div className="min-h-dvh bg-base pb-24 sm:pb-8 sm:pl-20">
      <TopBar
        left={
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-key bg-accent-tint text-accent">
              <MatiksBrandIcon className="h-5 w-5" />
            </span>
            <span className="text-sm font-bold tracking-tight text-text-primary">
              Matiks Solo
            </span>
          </div>
        }
        right={
          <div className="flex items-center gap-1.5">
            <span className="inline-flex min-h-8 items-center rounded-full border border-subtle bg-surface-2 px-2.5 font-mono text-xs font-semibold tabular-nums text-accent">
              Lv {levelProgress.level}
            </span>
            <button
              type="button"
              onClick={() => setStreakOpen(true)}
              aria-label={`Streak ${data.streak.current} days — open streak details`}
              className="inline-flex min-h-12 items-center gap-1 rounded-full border border-subtle bg-surface-2 px-2.5 text-text-primary transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <FlameIcon className="h-4 w-4 text-status-streak" />
              <span className="font-mono text-xs font-bold tabular-nums">
                {data.streak.current}
              </span>
            </button>
          </div>
        }
      />

      <main className="mx-auto w-full max-w-lg space-y-5 px-4 py-4">
        {/* --- Hero HUD panel --------------------------------------- */}
        <HudCard accent="primary" className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h1 className="text-lg font-bold leading-tight text-text-primary">
                Command Hub
              </h1>
              <p className="mt-0.5 text-xs text-text-secondary">
                {levelProgress.isMaxLevel
                  ? 'Max level reached'
                  : `${levelProgress.xpIntoLevel} / ${levelProgress.xpForLevelSpan} XP to Lv ${levelProgress.level + 1}`}
              </p>
            </div>
            <StatusBadge
              icon={<CheckIcon className="h-3.5 w-3.5" />}
              label="100% Offline"
              tone="accent"
            />
          </div>

          <div
            role="progressbar"
            aria-label={`Level ${levelProgress.level} XP progress`}
            aria-valuenow={Math.round(levelProgress.ratio * 100)}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 w-full overflow-hidden rounded-full bg-surface-2"
          >
            <div
              className="h-full rounded-full bg-accent transition-transform duration-micro"
              style={{
                width: `${Math.max(4, Math.round(levelProgress.ratio * 100))}%`,
              }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <StatTile
              icon={<TrophyIcon className="h-4 w-4" />}
              label={lastTile ? `${lastTile.meta.title} Elo` : 'Rating'}
              value={lastTile ? formatElo(lastTile.rating.rating) : '—'}
            />
            <StatTile
              icon={<FlameIcon className="h-4 w-4 text-status-streak" />}
              label="Streak"
              value={`${data.streak.current}d`}
            />
            <StatTile
              icon={<BoltIcon className="h-4 w-4" />}
              label="Total XP"
              value={String(data.economy.xp)}
            />
            <StatTile
              icon={<TargetIcon className="h-4 w-4" />}
              label="Accuracy"
              value={overallAccuracy}
            />
          </div>

          <div className="space-y-2.5 pt-1">
            <ModePill mode={defaultMode} onChange={onModeChange} />
            <DuelFormatPill value={duelFormat} onChange={setDuelFormat} />

            <Button
              variant="primary"
              className="w-full py-3.5 text-sm"
              onClick={() => onStartDuel(lastGame, defaultMode, duelFormat)}
            >
              <PlayIcon className="mr-2 h-4 w-4" />
              {duelFormat === 'endless'
                ? `START ENDLESS — ${GAME_DISPLAY_META[lastGame].title}`
                : `FIND A DUEL — ${GAME_DISPLAY_META[lastGame].title}`}
            </Button>

            <p className="text-center text-xs text-text-muted">
              {duelFormat === 'endless'
                ? 'Continuous practice · Elo unchanged (K=0).'
                : defaultMode === 'practice_bot'
                  ? 'Practice Bot leaves your Elo rating untouched (K=0).'
                  : 'Rated Bot moves your category rating.'}
            </p>
          </div>
        </HudCard>

        {/* --- Bot Duel Arena (G01–G04) ----------------------------- */}
        <section>
          <SectionTitle>Bot Duel Arena</SectionTitle>

          <div className="grid grid-cols-1 gap-2.5">
            {duelTiles.map((tile) => {
              const selected = tile.gameId === lastGame;
              return (
                <button
                  key={tile.gameId}
                  type="button"
                  onClick={() => setLobbyGame(tile.gameId)}
                  aria-label={`${tile.meta.title} — open lobby`}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-card border bg-surface p-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    selected ? 'border-accent' : 'border-subtle'
                  }`}
                >
                  <span
                    className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-key border ${
                      selected
                        ? 'border-accent/40 bg-accent-tint text-accent'
                        : 'border-subtle bg-surface-2 text-text-secondary'
                    }`}
                  >
                    <GameIcon gameId={tile.gameId} className="h-5 w-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-text-primary">
                        {tile.meta.title}
                      </span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-text-muted">
                        {tile.meta.code}
                      </span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-text-secondary">
                        {tile.meta.skillGroup}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-text-secondary">
                      {tile.meta.shortInstruction}
                    </p>
                  </div>

                  <div className="shrink-0 text-right">
                    <div className="font-mono text-sm font-bold tabular-nums text-text-primary">
                      {formatElo(tile.rating.rating)}
                    </div>
                    <div className="font-mono text-[10px] tabular-nums text-text-muted">
                      L{tile.skill.level}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* --- Solo Cognitive Training (G05–G10) -------------------- */}
        <section>
          <SectionTitle>Solo Cognitive Training</SectionTitle>

          <div className="grid grid-cols-1 gap-2.5">
            {soloTiles.map((tile) => {
              const hasPlayed = tile.skill.attempts > 0;
              return (
                <button
                  key={tile.gameId}
                  type="button"
                  onClick={() => setSoloLobby(tile.gameId)}
                  aria-label={`${tile.meta.title} — open solo lobby`}
                  className="flex min-h-12 w-full items-center gap-3 rounded-card border border-subtle bg-surface p-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                >
                  <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-key border border-subtle bg-surface-2 text-accent">
                    <GameIcon gameId={tile.gameId} className="h-5 w-5" />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-text-primary">
                        {tile.meta.title}
                      </span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-text-muted">
                        {tile.meta.code}
                      </span>
                      <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-text-secondary">
                        {tile.meta.skillGroup}
                      </span>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-text-secondary">
                      {tile.meta.shortInstruction}
                    </p>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-text-muted">
                      <span className="font-mono tabular-nums">
                        {hasPlayed
                          ? `${Math.round(tile.skill.accuracy * 100)}% accuracy`
                          : 'Not played yet'}
                      </span>
                      <span>·</span>
                      <span>Solo Practice · Elo unchanged</span>
                    </div>
                  </div>

                  <ChevronRightIcon className="h-5 w-5 shrink-0 text-text-muted" />
                </button>
              );
            })}
          </div>
        </section>

        {/* --- Daily challenge -------------------------------------- */}
        <HudCard className="flex items-center gap-3">
          <div className="flex w-full items-center gap-3">
            <ProgressRing
              value={Math.min(dailyDone, DAILY_CHALLENGE_SIZE)}
              max={DAILY_CHALLENGE_SIZE}
              label={`Daily challenge ${dailyDone} of ${DAILY_CHALLENGE_SIZE} complete`}
            />

            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-text-primary">Daily Challenge</h3>
              <p className="text-xs text-text-secondary">
                Resets at midnight ·{' '}
                <span className="font-mono tabular-nums">{midnightCountdown()}</span>
              </p>
            </div>

            <Button variant="primary" onClick={onDailyChallenge} className="shrink-0">
              PLAY NOW
            </Button>
          </div>
        </HudCard>
      </main>

      {/* --- Solo sub-type picker (BottomSheet) --------------------- */}
      <BottomSheet
        open={soloLobby !== null}
        onClose={() => setSoloLobby(null)}
        title={soloLobby ? GAME_DISPLAY_META[soloLobby].title : 'Solo Practice'}
      >
        {soloLobby ? (
          <div className="space-y-2.5">
            <SoloRunModePill value={soloRunMode} onChange={setSoloRunMode} />

            {soloSubTypes.map((subType, index) => {
              const technique = subType.techniqueId
                ? safeTechniqueLabel(subType.techniqueId)
                : null;
              const isPrimary = index === 0;
              return (
                <button
                  key={subType.id}
                  type="button"
                  onClick={() => {
                    const gameId = soloLobby;
                    setSoloLobby(null);
                    onStartWaveB(gameId, subType.id, soloRunMode);
                  }}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-card border bg-surface-2 px-4 py-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    isPrimary ? 'border-accent' : 'border-subtle'
                  }`}
                >
                  <span
                    className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-key ${
                      isPrimary
                        ? 'bg-accent text-on-accent'
                        : 'bg-surface text-text-secondary'
                    }`}
                  >
                    <PlayIcon className="h-4 w-4" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-text-primary">
                      {formatSubTypeLabel(subType.id)}
                    </div>
                    {technique ? (
                      <div className="text-xs text-text-secondary">{technique}</div>
                    ) : null}
                  </div>
                  <ChevronRightIcon className="h-5 w-5 shrink-0 text-text-muted" />
                </button>
              );
            })}

            <p className="pt-1 text-center text-xs text-text-muted">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        ) : null}
      </BottomSheet>

      {/* --- Duel game lobby --------------------------------------- */}
      <BottomSheet
        open={lobbyGame !== null}
        onClose={() => setLobbyGame(null)}
        title={lobbyGame ? GAME_DISPLAY_META[lobbyGame].title : 'Duel'}
      >
        {lobbyGame ? (
          <div className="space-y-2.5">
            <DuelFormatPill value={duelFormat} onChange={setDuelFormat} />

            <Button
              variant="primary"
              className="w-full"
              onClick={() => {
                onStartDuel(lobbyGame, defaultMode, duelFormat);
                setLobbyGame(null);
              }}
            >
              {duelFormat === 'endless'
                ? 'Start Endless Practice · Elo unchanged'
                : `Quick 5-Round Duel · ${
                    defaultMode === 'practice_bot' ? 'Practice Bot' : 'Rated Bot'
                  }`}
            </Button>

            <Button
              className="w-full"
              onClick={() => {
                onWeaknessDrill(lobbyGame);
                setLobbyGame(null);
              }}
            >
              Weakness Drill
            </Button>

            <p className="pt-1 text-center text-xs text-text-muted">
              {duelFormat === 'endless'
                ? 'Continuous practice · Elo unchanged (K=0).'
                : defaultMode === 'practice_bot'
                  ? 'Practice Bot is unrated (K=0).'
                  : 'Rated Bot moves your rating.'}
            </p>
          </div>
        ) : null}
      </BottomSheet>

      {/* --- Streak detail ----------------------------------------- */}
      <Modal
        open={streakOpen}
        onClose={() => setStreakOpen(false)}
        title="Streak"
      >
        <StreakDetail data={data} />
      </Modal>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

/** Segmented Rated / Practice pill. The K=0 consequence is stated explicitly. */
function ModePill({
  mode,
  onChange,
}: {
  readonly mode: GameMode;
  readonly onChange: (mode: GameMode) => void;
}) {
  const options: ReadonlyArray<{ readonly id: GameMode; readonly label: string }> = [
    { id: 'ranked_bot', label: 'Rated Bot' },
    { id: 'practice_bot', label: 'Practice Bot (K=0)' },
  ];

  return (
    <div
      className="inline-flex w-full gap-1 rounded-key border border-subtle bg-surface-2 p-1"
      role="group"
      aria-label="Match mode"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={mode === option.id}
          className={`min-h-12 flex-1 rounded-key px-2 text-xs font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            mode === option.id
              ? 'bg-accent text-on-accent'
              : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Segmented Quick Duel / Endless selector. Defaults to `'quick'`. */
function DuelFormatPill({
  value,
  onChange,
}: {
  readonly value: DuelSessionMode;
  readonly onChange: (next: DuelSessionMode) => void;
}) {
  const options: ReadonlyArray<{ readonly id: DuelSessionMode; readonly label: string }> = [
    { id: 'quick', label: 'Quick Duel' },
    { id: 'endless', label: 'Endless' },
  ];

  return (
    <div
      className="inline-flex w-full gap-1 rounded-key border border-subtle bg-surface-2 p-1"
      role="group"
      aria-label="Duel format"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={value === option.id}
          className={`min-h-12 flex-1 rounded-key px-2 text-xs font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            value === option.id
              ? 'bg-accent text-on-accent'
              : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Segmented Standard / Continuous solo run selector. Defaults to `'standard'`. */
function SoloRunModePill({
  value,
  onChange,
}: {
  readonly value: SoloRunMode;
  readonly onChange: (next: SoloRunMode) => void;
}) {
  const options: ReadonlyArray<{ readonly id: SoloRunMode; readonly label: string }> = [
    { id: 'standard', label: 'Standard' },
    { id: 'continuous', label: 'Continuous' },
  ];

  return (
    <div
      className="inline-flex w-full gap-1 rounded-key border border-subtle bg-surface-2 p-1"
      role="group"
      aria-label="Solo run mode"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={value === option.id}
          className={`min-h-12 flex-1 rounded-key px-2 text-xs font-semibold transition-colors duration-fast focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
            value === option.id
              ? 'bg-accent text-on-accent'
              : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Time left until the next local midnight, as `HH:MM:SS`. */
function midnightCountdown(): string {
  const now = new Date();
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);

  const total = Math.max(0, next.getTime() - now.getTime());
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);

  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

/** Most recently played duel game, falling back to G01. */
function lastPlayedGame(
  data: MatiksSaveDataV2,
  tiles: ReadonlyArray<{ readonly gameId: GameId }>,
): GameId {
  const sessions = data.logs.sessions;
  for (let i = sessions.length - 1; i >= 0; i -= 1) {
    const session = sessions[i];
    if (!session) continue;
    if (tiles.some((tile) => tile.gameId === session.gameId)) return session.gameId;
  }
  return tiles[0]?.gameId ?? 'mental_math_arena';
}

/** Streak detail: shields, best, and any live Pi repair offer. */
function StreakDetail({ data }: { readonly data: MatiksSaveDataV2 }) {
  const { streak, economy } = data;
  const offer = streak.repairOffer;
  const offerActive = offer !== null && isRepairOfferActive(streak, new Date().toISOString());
  const affordable = offer !== null && economy.pi >= offer.cost;

  return (
    <div className="space-y-3">
      <dl className="space-y-2 text-sm">
        <StreakRow label="Current" value={`${streak.current} days`} />
        <StreakRow label="Best" value={`${streak.best} days`} />
        <StreakRow label="Shields" value={`${streak.shields} / ${SHIELD_CAP}`} />
        <StreakRow label="Pi Balance" value={String(economy.pi)} />
      </dl>

      {offerActive && offer ? (
        <div className="rounded-key border border-status-warn/40 bg-status-warn/10 p-3">
          <p className="text-sm font-semibold text-status-warn">Repair your streak</p>
          <p className="mt-1 text-xs text-text-secondary">
            Restore a {offer.restoreStreak}-day streak for{' '}
            <span className="font-mono font-bold tabular-nums">{offer.cost} Pi</span>. The offer
            expires 24h after the break.
          </p>
          {!affordable ? (
            <p className="mt-2 text-xs text-text-muted">
              Not enough Pi — you have {economy.pi}.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-text-muted">
          No repair offer right now. Train daily to keep the streak alive.
        </p>
      )}
    </div>
  );
}

function StreakRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-center justify-between">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="font-mono font-bold tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}

function safeTechniqueLabel(techniqueId: string): string | null {
  if (!isTechniqueId(techniqueId)) return null;
  return getTechnique(techniqueId).label;
}
