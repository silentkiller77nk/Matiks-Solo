/**
 * ArenaView — the home screen.
 *
 * One primary CTA, Wave A tiles, solo-practice games and the daily challenge.
 * All figures are read from the persisted document; nothing here
 * keeps its own copy of a rating, level or streak.
 */

import { useMemo, useState } from 'react';

import { getGame, getSubTypesForGame, getTechnique } from '../domain/registry';
import { formatElo, getRatingEntry } from '../domain/elo';
import { getCategorySkillState } from '../domain/adaptive';
import { levelForXp } from '../domain/xp';
import { SHIELD_CAP, isRepairOfferActive } from '../domain/streak';
import { WAVE_A_GAMES, DAILY_CHALLENGE_SIZE } from '../domain/sessionBuilder';
import { WAVE_B_GAME_IDS } from '../domain/waveB/types';
import { WAVE_C_GAME_IDS } from '../domain/waveC/types';
import { toLocalDateKey } from '../domain/streak';
import type { MatiksSaveDataV2 } from '../storage/schema';
import type { SidecarData } from '../storage/store';
import type { GameId, GameMode, SubType } from '../domain/types';

import { AccentBar, Button, Card, Modal, ProgressRing } from '../components/ui';

export interface ArenaViewProps {
  readonly data: MatiksSaveDataV2;
  readonly telemetry: SidecarData;
  readonly defaultMode: GameMode;
  readonly onModeChange: (mode: GameMode) => void;
  readonly onStartDuel: (gameId: GameId, mode: GameMode) => void;
  readonly onWeaknessDrill: (gameId: GameId) => void;
  readonly onDailyChallenge: () => void;
  /** Launch a Wave B solo session with the exact chosen sub-type. */
  readonly onStartWaveB: (gameId: GameId, subType: SubType) => void;
}

/** Solo-session disclosure shown in the Wave B lobby. */
const SOLO_PRACTICE_NOTE =
  'Solo Practice · Updates Skill, XP & Metrics · Elo unchanged';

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
  const [waveBLobby, setWaveBLobby] = useState<GameId | null>(null);
  const [streakOpen, setStreakOpen] = useState(false);

  const level = levelForXp(data.economy.xp);

  const dailyDone =
    telemetry.daily !== null && telemetry.daily.dateKey === todayKey()
      ? telemetry.daily.completed
      : 0;

  const tiles = useMemo(
    () =>
      WAVE_A_GAMES.map((gameId) => {
        const game = getGame(gameId);
        return {
          gameId,
          game,
          rating: getRatingEntry(data.ratings, game.primaryCategory),
          skill: getCategorySkillState(data.adaptive, game.primaryCategory),
        };
      }),
    [data],
  );

  const waveCTiles = useMemo(
    () =>
      WAVE_C_GAME_IDS.map((gameId) => {
        const game = getGame(gameId);
        return {
          gameId,
          game,
          skill: getCategorySkillState(data.adaptive, game.primaryCategory),
        };
      }),
    [data],
  );

  const waveBTiles = useMemo(
    () =>
      WAVE_B_GAME_IDS.map((gameId) => {
        const game = getGame(gameId);
        return {
          gameId,
          game,
          skill: getCategorySkillState(data.adaptive, game.primaryCategory),
        };
      }),
    [data],
  );

  const waveBSubTypes = useMemo(
    () => (waveBLobby ? getSubTypesForGame(waveBLobby) : []),
    [waveBLobby],
  );

  // The CTA replays whatever was played last, defaulting to G01.
  const lastGame = lastPlayedGame(data, tiles);

  return (
    <div className="min-h-dvh bg-base pb-24 sm:pb-8 sm:pl-20">
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5">
        {/* --- Wallet header --------------------------------------- */}
        <header className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <WalletChip label="Pi" value={data.economy.pi} tone="pi" />

            <button
              type="button"
              onClick={() => setStreakOpen(true)}
              aria-label={`Streak ${data.streak.current} days — open streak details`}
              className="flex min-h-12 items-center gap-1.5 rounded-card border border-subtle bg-elevated px-3 hover:bg-keypad"
            >
              <span aria-hidden="true">🔥</span>
              <span className="font-mono text-base font-bold tabular-nums">
                {data.streak.current}
              </span>
            </button>
          </div>

          <div className="flex min-h-12 items-center gap-2 rounded-card border border-subtle bg-elevated px-3">
            <span className="font-mono text-sm font-bold tabular-nums text-brand-lime">
              Lv {level}
            </span>
            <span className="font-mono text-xs tabular-nums text-text-secondary">
              {data.economy.xp} XP
            </span>
          </div>
        </header>

        {/* --- Primary CTA ------------------------------------------ */}
        <Card className="space-y-3">
          <ModePill mode={defaultMode} onChange={onModeChange} />

          <Button
            variant="primary"
            className="w-full py-4 text-base"
            onClick={() => onStartDuel(lastGame, defaultMode)}
          >
            FIND A DUEL — {getGame(lastGame).title}
          </Button>

          <p className="text-center text-xs text-text-tertiary">
            {defaultMode === 'practice_bot'
              ? 'Practice Bot leaves your Elo rating untouched (K=0).'
              : 'Rated Bot moves your category rating.'}
          </p>
        </Card>

        {/* --- Wave A tiles ----------------------------------------- */}
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-secondary">
            Wave A
          </h2>

          <div className="grid grid-cols-2 gap-3">
            {tiles.map((tile) => (
              <button
                key={tile.gameId}
                type="button"
                onClick={() => setLobbyGame(tile.gameId)}
                aria-label={`${tile.game.title} — open lobby`}
                className="surface-card flex flex-col gap-2 p-3 text-left transition-colors hover:bg-elevated"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs tabular-nums text-text-tertiary">
                    {tile.game.code}
                  </span>
                  <AccentBar categoryId={tile.game.primaryCategory} />
                </div>

                <div className="text-sm font-semibold leading-tight text-text-primary">
                  {tile.game.title}
                </div>

                <dl className="space-y-1 text-xs">
                  <Row label="Rating" value={formatElo(tile.rating.rating)} />
                  <Row label="Skill" value={`L${tile.skill.level}`} />
                  <Row
                    label="Accuracy"
                    value={
                      tile.skill.attempts === 0
                        ? '—'
                        : `${Math.round(tile.skill.accuracy * 100)}%`
                    }
                  />
                </dl>
              </button>
            ))}
          </div>
        </section>

        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-secondary">
            Wave C
          </h2>
          <div className="grid grid-cols-2 gap-3">
            {waveCTiles.map((tile) => (
              <button
                key={tile.gameId}
                type="button"
                onClick={() => setWaveBLobby(tile.gameId)}
                aria-label={`${tile.game.title} — open solo lobby`}
                className="surface-card flex flex-col gap-2 p-3 text-left transition-colors hover:bg-elevated"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs tabular-nums text-text-tertiary">
                    {tile.game.code}
                  </span>
                  <AccentBar categoryId={tile.game.primaryCategory} />
                </div>
                <div className="text-sm font-semibold leading-tight text-text-primary">
                  {tile.game.title}
                </div>
                <dl className="space-y-1 text-xs">
                  <Row label="Skill" value={`L${tile.skill.level}`} />
                  <Row
                    label="Accuracy"
                    value={tile.skill.attempts === 0 ? '—' : `${Math.round(tile.skill.accuracy * 100)}%`}
                  />
                </dl>
                <span className="text-[11px] text-text-secondary">Solo Practice · Elo unchanged</span>
              </button>
            ))}
          </div>
        </section>

        {/* --- Wave B tiles (unrated solo practice) ----------------- */}
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-text-secondary">
            Wave B
          </h2>

          <div className="grid grid-cols-2 gap-3">
            {waveBTiles.map((tile) => (
              <button
                key={tile.gameId}
                type="button"
                onClick={() => setWaveBLobby(tile.gameId)}
                aria-label={`${tile.game.title} — open solo lobby`}
                className="surface-card flex flex-col gap-2 p-3 text-left transition-colors hover:bg-elevated"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs tabular-nums text-text-tertiary">
                    {tile.game.code}
                  </span>
                  <AccentBar categoryId={tile.game.primaryCategory} />
                </div>

                <div className="text-sm font-semibold leading-tight text-text-primary">
                  {tile.game.title}
                </div>

                <dl className="space-y-1 text-xs">
                  <Row label="Skill" value={`L${tile.skill.level}`} />
                  <Row
                    label="Accuracy"
                    value={
                      tile.skill.attempts === 0
                        ? '—'
                        : `${Math.round(tile.skill.accuracy * 100)}%`
                    }
                  />
                </dl>
              </button>
            ))}
          </div>
        </section>

        {/* --- Daily challenge -------------------------------------- */}
        <Card className="flex items-center gap-4">
          <ProgressRing
            value={Math.min(dailyDone, DAILY_CHALLENGE_SIZE)}
            max={DAILY_CHALLENGE_SIZE}
            label={`Daily challenge ${dailyDone} of ${DAILY_CHALLENGE_SIZE} complete`}
          />

          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-text-primary">Daily Challenge</h3>
            <p className="text-xs text-text-secondary">
              Resets at local midnight ·{' '}
              <span className="font-mono tabular-nums">{midnightCountdown()}</span>
            </p>
          </div>

          <Button variant="primary" onClick={onDailyChallenge}>
            PLAY NOW
          </Button>
        </Card>

      </div>

      {/* --- Wave B solo lobby (exact sub-type picker) -------------- */}
      <Modal
        open={waveBLobby !== null}
        onClose={() => setWaveBLobby(null)}
        title={waveBLobby ? getGame(waveBLobby).title : 'Solo Practice'}
      >
        {waveBLobby ? (
          <div className="space-y-2">
            {waveBSubTypes.map((subType) => {
              const technique = subType.techniqueId
                ? safeTechniqueLabel(subType.techniqueId)
                : null;
              return (
                <Button
                  key={subType.id}
                  variant="primary"
                  className="w-full"
                  onClick={() => {
                    const gameId = waveBLobby;
                    setWaveBLobby(null);
                    onStartWaveB(gameId, subType.id);
                  }}
                >
                  <span className="flex flex-col items-center">
                    <span>{subType.label}</span>
                    {technique ? (
                      <span className="text-[11px] font-medium opacity-70">{technique}</span>
                    ) : null}
                  </span>
                </Button>
              );
            })}

            <p className="pt-1 text-center text-xs text-text-tertiary">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        ) : null}
      </Modal>

      {/* --- Game lobby -------------------------------------------- */}
      <Modal
        open={lobbyGame !== null}
        onClose={() => setLobbyGame(null)}
        title={lobbyGame ? getGame(lobbyGame).title : 'Duel'}
      >
        {lobbyGame ? (
          <div className="space-y-2">
            <Button
              variant="primary"
              className="w-full"
              onClick={() => {
                onStartDuel(lobbyGame, defaultMode);
                setLobbyGame(null);
              }}
            >
              Quick 5-Round Duel ·{' '}
              {defaultMode === 'practice_bot' ? 'Practice Bot' : 'Rated Bot'}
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

            <p className="pt-1 text-center text-xs text-text-tertiary">
              {defaultMode === 'practice_bot'
                ? 'Practice Bot is unrated (K=0).'
                : 'Rated Bot moves your rating.'}
            </p>
          </div>
        ) : null}
      </Modal>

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

function WalletChip({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: number;
  readonly tone: 'pi';
}) {
  return (
    <div className="flex min-h-12 items-center gap-1.5 rounded-card border border-subtle bg-elevated px-3">
      <span className="text-xs text-text-secondary">{label}</span>
      <span
        className={`font-mono text-base font-bold tabular-nums ${
          tone === 'pi' ? 'text-status-pi' : 'text-text-primary'
        }`}
      >
        {value}
      </span>
    </div>
  );
}

function Row({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-text-tertiary">{label}</dt>
      <dd className="font-mono font-semibold tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}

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
      className="inline-flex w-full rounded-key bg-elevated p-1"
      role="group"
      aria-label="Match mode"
    >
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          onClick={() => onChange(option.id)}
          aria-pressed={mode === option.id}
          className={`min-h-12 flex-1 rounded-key px-2 text-xs font-semibold transition-colors ${
            mode === option.id
              ? 'bg-brand-lime text-ink'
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

/** Most recently played Wave A game, falling back to G01. */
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
        <StreakRow label="Current" value={String(streak.current)} />
        <StreakRow label="Best" value={String(streak.best)} />
        <StreakRow label="Shields" value={`${streak.shields} / ${SHIELD_CAP}`} />
      </dl>

      {offerActive && offer ? (
        <div className="rounded-key border border-status-streak/40 bg-status-streak/10 p-3">
          <p className="text-sm font-semibold text-status-streak">Repair your streak</p>
          <p className="mt-1 text-xs text-text-secondary">
            Restore a {offer.restoreStreak}-day streak for{' '}
            <span className="font-mono font-bold tabular-nums">{offer.cost} Pi</span>. The offer
            expires 24h after the break.
          </p>
          {!affordable ? (
            <p className="mt-2 text-xs text-text-tertiary">
              Not enough Pi — you have {economy.pi}.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-text-tertiary">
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
  try {
    return getTechnique(techniqueId as never).label;
  } catch {
    return null;
  }
}