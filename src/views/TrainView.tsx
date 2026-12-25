/**
 * TrainView — Daily Challenge, the two-tier 20-Minute Plan, and Weakness Drills.
 *
 * Schedule state is read from and written to the persisted `schedule` slice via
 * `schedule.ts`. Every block uses a two-tier vertical HudCard so titles never
 * crush into narrow single-letter columns on 360px portrait screens.
 */

import { useMemo, useState } from 'react';

import {
  DEFAULT_SCHEDULE,
  completeBlock,
  createScheduleDay,
  getBlockStatus,
  getScheduleSummary,
  resetBlock,
  skipBlock,
} from '../domain/schedule';
import type { ScheduleBlock, ScheduleDay } from '../domain/schedule';
import { analyzeWeaknesses } from '../domain/weakness';
import { isWaveAGame } from '../domain/generators';
import {
  getGame,
  getSubTypesForGame,
  getTechnique,
  isSubTypeId,
  isTechniqueId,
} from '../domain/registry';
import { isWaveBGame, waveBSubTypesForGame } from '../domain/waveB/types';
import { isWaveCGame, waveCSubTypesForGame } from '../domain/waveC/types';
import { GAME_DISPLAY_META, formatSubTypeLabel } from '../domain/displayLabels';
import { toLocalDateKey } from '../domain/streak';
import { DAILY_CHALLENGE_SIZE } from '../domain/sessionBuilder';
import type { MatiksSaveDataV2 } from '../storage/schema';
import type { SidecarData } from '../storage/store';
import type { GameId, SubType } from '../domain/types';

import {
  CheckIcon,
  ChevronRightIcon,
  GameIcon,
  PlayIcon,
  TargetIcon,
} from '../components/icons';
import {
  BottomSheet,
  Button,
  HudCard,
  ProgressRing,
  SectionTitle,
  StatusBadge,
  TopBar,
} from '../components/ui';

export interface TrainViewProps {
  readonly data: MatiksSaveDataV2;
  readonly telemetry: SidecarData;
  readonly onDailyChallenge: () => void;
  readonly onDrillGame: (gameId: GameId) => void;
  /** Launch a solo session with the exact chosen sub-type. */
  readonly onStartWaveB: (gameId: GameId, subType: SubType) => void;
  readonly onSetBlock: (day: ScheduleDay) => void;
}

const SOLO_PRACTICE_NOTE =
  'Solo Practice · Updates Skill, XP & Metrics · Elo unchanged';

/** Games offered by the Memory block picker (G02 + G05 + G09). */
const MEMORY_WAVE_B_GAMES: readonly GameId[] = ['dual_n_back', 'visual_memory'];

type PickerState =
  | { readonly kind: 'waveb'; readonly gameId: GameId }
  | { readonly kind: 'memory' }
  | { readonly kind: 'game-choice'; readonly gameIds: readonly GameId[] };

/** Solo game a schedule block maps to, if any. */
function waveBGameForBlock(block: ScheduleBlock): GameId | null {
  if (block.id === 'reaction_time' || block.gameId === 'reaction_master') {
    return 'reaction_master';
  }
  if (block.gameId === 'stroop_challenge' && block.id !== 'attention') {
    return 'stroop_challenge';
  }
  return null;
}

function isMemoryBlock(block: ScheduleBlock): boolean {
  return block.id === 'memory';
}

function isSpatialBlock(block: ScheduleBlock): boolean {
  return block.id === 'spatial_reasoning' || block.gameId === 'spatial_rotation';
}

function iconGameIdForBlock(block: ScheduleBlock): GameId | null {
  if (block.gameId !== null) return block.gameId;
  if (block.id === 'reaction_time') return 'reaction_master';
  if (block.id === 'memory') return 'sequence_memory';
  if (block.id === 'attention') return 'stroop_challenge';
  if (block.id === 'spatial_reasoning') return 'spatial_rotation';
  return null;
}

function waveBGameForPicker(picker: PickerState | null): GameId | null {
  return picker !== null && picker.kind === 'waveb' ? picker.gameId : null;
}

export function TrainView({
  data,
  telemetry,
  onDailyChallenge,
  onDrillGame,
  onStartWaveB,
  onSetBlock,
}: TrainViewProps) {
  const today = toLocalDateKey(new Date());
  const [picker, setPicker] = useState<PickerState | null>(null);

  const day: ScheduleDay = useMemo(
    () => data.schedule[today] ?? createScheduleDay(today, DEFAULT_SCHEDULE),
    [data.schedule, today],
  );

  const summary = getScheduleSummary(day);

  const dailyDone =
    telemetry.daily !== null && telemetry.daily.dateKey === today ? telemetry.daily.completed : 0;

  const weakness = useMemo(() => analyzeWeaknesses(data.weakness), [data.weakness]);

  const pickerWaveBGame = waveBGameForPicker(picker);

  return (
    <div className="min-h-dvh bg-base pb-24 sm:pb-8 sm:pl-20">
      <TopBar
        left={<span className="text-sm font-bold text-text-primary">Daily Training</span>}
        right={
          <span className="rounded-full border border-subtle bg-surface-2 px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-text-secondary">
            {summary.remainingMinutes}m left
          </span>
        }
      />

      <main className="mx-auto w-full max-w-lg space-y-5 px-4 py-4">
        <h1 className="sr-only">Train</h1>

        {/* --- Daily challenge -------------------------------------- */}
        <HudCard accent="primary">
          <div className="flex items-center gap-3">
            <ProgressRing
              value={Math.min(dailyDone, DAILY_CHALLENGE_SIZE)}
              max={DAILY_CHALLENGE_SIZE}
              label={`Daily challenge ${dailyDone} of ${DAILY_CHALLENGE_SIZE}`}
            />
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-semibold text-text-primary">Daily Challenge</h2>
              <p className="text-xs text-text-secondary">
                {dailyDone >= DAILY_CHALLENGE_SIZE
                  ? 'Completed today — nice work.'
                  : `${DAILY_CHALLENGE_SIZE - dailyDone} rounds left today.`}
              </p>
            </div>
            <Button variant="primary" onClick={onDailyChallenge} className="shrink-0">
              {dailyDone >= DAILY_CHALLENGE_SIZE ? 'REPLAY' : 'PLAY NOW'}
            </Button>
          </div>
        </HudCard>

        {/* --- 20-minute schedule (two-tier vertical cards) --------- */}
        <section>
          <SectionTitle
            action={
              <span className="font-mono text-xs tabular-nums text-text-secondary">
                {summary.completedBlocks}/{day.blocks.length} done
              </span>
            }
          >
            20-Minute Plan
          </SectionTitle>

          <div className="space-y-2.5">
            {day.blocks.map((block) => {
              const status = getBlockStatus(day, block.id);
              const waveA = block.gameId !== null && isWaveAGame(block.gameId);
              const waveBGame = waveBGameForBlock(block);
              const memoryPicker = isMemoryBlock(block);
              const spatialBlock = isSpatialBlock(block);
              const attentionPicker = block.id === 'attention';
              const isSoloMode =
                waveBGame !== null || memoryPicker || spatialBlock || attentionPicker;
              const playable = waveA || isSoloMode;
              const iconGameId = iconGameIdForBlock(block);

              return (
                <HudCard
                  key={block.id}
                  accent={status === 'completed' ? 'success' : 'none'}
                  className={playable ? '' : 'opacity-60'}
                >
                  {/* Top tier: icon + full title + metadata pills */}
                  <div className="flex items-start gap-3">
                    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-key border border-subtle bg-surface-2 text-accent">
                      {iconGameId ? (
                        <GameIcon gameId={iconGameId} className="h-5 w-5" />
                      ) : (
                        <TargetIcon className="h-5 w-5" />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-text-primary">
                          {block.label}
                        </h3>
                        <span className="font-mono text-xs font-semibold tabular-nums text-text-muted">
                          {block.minutes}m
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full border border-subtle bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-text-secondary">
                          {isSoloMode ? 'Solo · Elo unchanged' : 'Duel Practice'}
                        </span>
                        <StatusIndicator status={status} playable={playable} />
                      </div>
                    </div>
                  </div>

                  {/* Bottom tier: full-width action row */}
                  {playable ? (
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <Button
                        variant="primary"
                        onClick={() => {
                          if (waveBGame !== null) {
                            setPicker({ kind: 'waveb', gameId: waveBGame });
                          } else if (memoryPicker) {
                            setPicker({ kind: 'memory' });
                          } else if (spatialBlock) {
                            setPicker({ kind: 'waveb', gameId: 'spatial_rotation' });
                          } else if (attentionPicker) {
                            setPicker({
                              kind: 'game-choice',
                              gameIds: ['stroop_challenge', 'attention_switch'],
                            });
                          } else if (block.gameId !== null) {
                            onDrillGame(block.gameId);
                          }
                        }}
                        ariaLabel={`Start ${block.label}`}
                        className="px-2 text-xs"
                      >
                        <PlayIcon className="mr-1 h-3.5 w-3.5" />
                        Start
                      </Button>

                      <Button
                        variant="secondary"
                        onClick={() => onSetBlock(completeBlock(day, block.id))}
                        ariaLabel={`Mark ${block.label} complete`}
                        className="px-2 text-xs"
                      >
                        {status === 'completed' ? (
                          <span className="inline-flex items-center gap-1">
                            <CheckIcon className="h-3.5 w-3.5 text-status-success" />
                            Done
                          </span>
                        ) : (
                          'Complete'
                        )}
                      </Button>

                      <Button
                        variant="ghost"
                        onClick={() =>
                          onSetBlock(
                            status === 'skipped'
                              ? resetBlock(day, block.id)
                              : skipBlock(day, block.id),
                          )
                        }
                        ariaLabel={`Skip ${block.label}`}
                        className="border border-subtle px-2 text-xs"
                      >
                        {status === 'skipped' ? 'Undo' : 'Skip'}
                      </Button>
                    </div>
                  ) : (
                    <p className="mt-2.5 text-xs text-text-muted">Unavailable right now</p>
                  )}
                </HudCard>
              );
            })}
          </div>
        </section>

        {/* --- Weakness drills ---------------------------------------- */}
        <section>
          <SectionTitle>Weakness Drills</SectionTitle>

          {weakness.weakSubTypes.length === 0 ? (
            <HudCard>
              <p className="text-sm text-text-secondary">
                No weak areas flagged yet. Play a few rounds and Matiks will start drilling the
                sub-types that need work.
              </p>
            </HudCard>
          ) : (
            <div className="space-y-2">
              {weakness.weakSubTypes.slice(0, 6).map((report) => {
                const subLabel = formatSubTypeLabel(report.subType);
                const canDuelDrill = isWaveAGame(report.gameId);
                const soloDrillSubType = isSoloDrillable(report.gameId, report.subType)
                  ? getSoloDrillSubType(report.gameId, report.subType)
                  : null;
                return (
                  <div
                    key={report.key}
                    className="flex items-center gap-3 rounded-card border border-subtle bg-surface p-3"
                  >
                    <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-key bg-surface-2 text-accent">
                      <GameIcon gameId={report.gameId} className="h-4 w-4" />
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-text-primary">
                        {subLabel}
                      </div>
                      <div className="font-mono text-xs tabular-nums text-text-secondary">
                        {Math.round(report.accuracy * 100)}% ·{' '}
                        {(report.avgLatencyMs / 1000).toFixed(1)}s · L{report.level}
                      </div>
                    </div>

                    {canDuelDrill ? (
                      <Button
                        variant="primary"
                        onClick={() => onDrillGame(report.gameId)}
                        ariaLabel={`Drill ${subLabel}`}
                        className="shrink-0 px-3 text-xs"
                      >
                        Drill
                      </Button>
                    ) : soloDrillSubType !== null ? (
                      <Button
                        variant="primary"
                        onClick={() => onStartWaveB(report.gameId, soloDrillSubType)}
                        ariaLabel={`Drill ${subLabel}`}
                        className="shrink-0 px-3 text-xs"
                      >
                        Drill
                      </Button>
                    ) : (
                      <span className="shrink-0 text-xs text-text-muted">Solo Practice</span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>

      {/* --- Solo sub-type and schedule game pickers ---------------- */}
      <BottomSheet
        open={picker !== null}
        onClose={() => setPicker(null)}
        title={
          picker === null
            ? 'Choose a session'
            : picker.kind === 'memory'
              ? 'Memory — choose a game'
              : pickerWaveBGame !== null
                ? GAME_DISPLAY_META[pickerWaveBGame].title
                : picker.kind === 'game-choice'
                  ? 'Choose a game'
                  : 'Solo Practice'
        }
      >
        {picker === null ? null : picker.kind === 'waveb' ? (
          <div className="space-y-2.5">
            <SubTypeButtons
              gameId={picker.gameId}
              onPick={(subType) => {
                const gameId = picker.gameId;
                setPicker(null);
                onStartWaveB(gameId, subType);
              }}
            />
            <p className="pt-1 text-center text-xs text-text-muted">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        ) : picker.kind === 'game-choice' ? (
          <div className="space-y-2.5">
            {picker.gameIds.map((gameId) => (
              <button
                key={gameId}
                type="button"
                onClick={() => setPicker({ kind: 'waveb', gameId })}
                className="flex min-h-12 w-full items-center gap-3 rounded-card border border-subtle bg-surface-2 px-4 py-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-key bg-surface text-accent">
                  <GameIcon gameId={gameId} className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-text-primary">
                    {GAME_DISPLAY_META[gameId].title}
                  </div>
                  <div className="truncate text-xs text-text-secondary">
                    {GAME_DISPLAY_META[gameId].shortInstruction}
                  </div>
                </div>
                <ChevronRightIcon className="h-5 w-5 shrink-0 text-text-muted" />
              </button>
            ))}
            <p className="pt-1 text-center text-xs text-text-muted">{SOLO_PRACTICE_NOTE}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Duel Drill
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPicker(null);
                  onDrillGame('sequence_memory');
                }}
                className="flex min-h-12 w-full items-center gap-3 rounded-card border border-accent bg-surface-2 px-4 py-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-key bg-accent text-on-accent">
                  <GameIcon gameId="sequence_memory" className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-text-primary">
                    {getGame('sequence_memory').title}
                  </div>
                  <div className="text-xs text-text-secondary">Sequence Recall · Drill</div>
                </div>
                <ChevronRightIcon className="h-5 w-5 shrink-0 text-text-muted" />
              </button>
            </div>

            {MEMORY_WAVE_B_GAMES.map((gameId) => (
              <div key={gameId} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  {getGame(gameId).title} · Solo Practice
                </h3>
                <SubTypeButtons
                  gameId={gameId}
                  onPick={(subType) => {
                    setPicker(null);
                    onStartWaveB(gameId, subType);
                  }}
                />
              </div>
            ))}

            <p className="pt-1 text-center text-xs text-text-muted">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        )}
      </BottomSheet>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Picker pieces                                                       */
/* ------------------------------------------------------------------ */

function SubTypeButtons({
  gameId,
  onPick,
}: {
  readonly gameId: GameId;
  readonly onPick: (subType: SubType) => void;
}) {
  return (
    <>
      {getSubTypesForGame(gameId).map((subType, index) => {
        const technique = subType.techniqueId
          ? safeTechniqueLabel(subType.techniqueId)
          : null;
        return (
          <button
            key={subType.id}
            type="button"
            onClick={() => onPick(subType.id)}
            className={`flex min-h-12 w-full items-center gap-3 rounded-card border bg-surface-2 px-4 py-3 text-left transition-colors duration-fast hover:border-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              index === 0 ? 'border-accent' : 'border-subtle'
            }`}
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-key bg-surface text-accent">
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
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function StatusIndicator({
  status,
  playable,
}: {
  readonly status: 'pending' | 'completed' | 'skipped';
  readonly playable: boolean;
}) {
  if (!playable) {
    return <span className="text-[11px] text-text-muted">Locked</span>;
  }

  if (status === 'completed') {
    return (
      <StatusBadge
        icon={<CheckIcon className="h-3 w-3" />}
        label="Completed"
        tone="success"
      />
    );
  }

  if (status === 'skipped') {
    return <span className="text-[11px] text-text-muted">Skipped</span>;
  }

  return <span className="text-[11px] text-text-muted">Pending</span>;
}

function getSoloDrillSubType(gameId: GameId, subType: string): SubType | null {
  if (!isSubTypeId(subType)) return null;
  if (isWaveBGame(gameId)) {
    return waveBSubTypesForGame(gameId).includes(subType) ? subType : null;
  }
  if (isWaveCGame(gameId)) {
    return waveCSubTypesForGame(gameId).includes(subType) ? subType : null;
  }
  return null;
}

function isSoloDrillable(gameId: GameId, subType: string): boolean {
  return getSoloDrillSubType(gameId, subType) !== null;
}

function safeTechniqueLabel(techniqueId: string): string | null {
  if (!isTechniqueId(techniqueId)) return null;
  return getTechnique(techniqueId).label;
}
