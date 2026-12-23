/**
 * TrainView — Daily Challenge, the 20-minute schedule and Weakness Drills.
 *
 * Schedule state is read from and written to the persisted `schedule` slice via
 * the domain helpers in `schedule.ts`. Wave A blocks drill directly; Wave B
 * blocks open a compact sub-type picker (G07 reaction, G06 attention, and the
 * memory block across G02/G05/G09). G08 stays locked as "Coming soon (Wave C)".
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
import { getGame, getSubType, getSubTypesForGame, getTechnique } from '../domain/registry';
import { isWaveBGame, waveBSubTypesForGame } from '../domain/waveB/types';
import { isWaveCGame, waveCSubTypesForGame } from '../domain/waveC/types';
import { toLocalDateKey } from '../domain/streak';
import { DAILY_CHALLENGE_SIZE } from '../domain/sessionBuilder';
import type { MatiksSaveDataV2 } from '../storage/schema';
import type { SidecarData } from '../storage/store';
import type { GameId, SubType } from '../domain/types';

import { Button, Card, Modal, ProgressRing, SectionTitle } from '../components/ui';

export interface TrainViewProps {
  readonly data: MatiksSaveDataV2;
  readonly telemetry: SidecarData;
  readonly onDailyChallenge: () => void;
  readonly onDrillGame: (gameId: GameId) => void;
  /** Launch a Wave B solo session with the exact chosen sub-type. */
  readonly onStartWaveB: (gameId: GameId, subType: SubType) => void;
  readonly onSetBlock: (day: ScheduleDay) => void;
}

const SOLO_PRACTICE_NOTE =
  'Solo Practice · Updates Skill, XP & Metrics · Elo unchanged';

/** Games offered by the Memory block picker (G02 Wave A · G05/G09 Wave B). */
const MEMORY_WAVE_B_GAMES: readonly GameId[] = ['dual_n_back', 'visual_memory'];

type PickerState =
  | { readonly kind: 'waveb'; readonly gameId: GameId }
  | { readonly kind: 'memory' }
  | { readonly kind: 'game-choice'; readonly gameIds: readonly GameId[] };

/** Wave B game a schedule block maps to, if any. */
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
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5">
        <h1 className="text-xl font-bold text-text-primary">Train</h1>

        {/* --- Daily challenge -------------------------------------- */}
        <Card className="flex items-center gap-4">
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
          <Button variant="primary" onClick={onDailyChallenge}>
            {dailyDone >= DAILY_CHALLENGE_SIZE ? 'REPLAY' : 'PLAY NOW'}
          </Button>
        </Card>

        {/* --- 20-minute schedule ------------------------------------ */}
        <section>
          <SectionTitle
            action={
              <span className="font-mono text-xs tabular-nums text-text-secondary">
                {summary.remainingMinutes}m left
              </span>
            }
          >
            20-Minute Plan
          </SectionTitle>

          <div className="space-y-2">
            {day.blocks.map((block) => {
              const status = getBlockStatus(day, block.id);
              const waveA = block.gameId !== null && isWaveAGame(block.gameId);
              const waveBGame = waveBGameForBlock(block);
              const memoryPicker = isMemoryBlock(block);
              const spatialBlock = isSpatialBlock(block);
              const attentionPicker = block.id === 'attention';
              const playable = waveA || waveBGame !== null || memoryPicker || spatialBlock || attentionPicker;
              const lockedLabel = isSpatialBlock(block)
                ? 'Coming soon (Wave C)'
                : 'Coming soon';

              return (
                <div
                  key={block.id}
                  className={`surface-card flex flex-wrap items-center gap-3 p-3 ${
                    playable ? '' : 'opacity-50'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-text-primary">
                        {block.label}
                      </span>
                      <span className="font-mono text-xs tabular-nums text-text-tertiary">
                        {block.minutes}m
                      </span>
                      {waveBGame !== null || memoryPicker || spatialBlock || attentionPicker ? (
                        <span className="rounded-full border border-subtle bg-hud px-2 py-0.5 text-[10px] font-semibold text-text-secondary">
                          Solo · Elo unchanged
                        </span>
                      ) : null}
                    </div>
                    <StatusPill status={status} playable={playable} />
                  </div>

                  {playable ? (
                    <div className="flex shrink-0 gap-1.5">
                      <Button
                        variant={status === 'completed' ? 'primary' : 'secondary'}
                        onClick={() => onSetBlock(completeBlock(day, block.id))}
                        ariaLabel={`Mark ${block.label} complete`}
                        className="min-h-12 px-3 text-xs"
                      >
                        {status === 'completed' ? 'Done ✓' : 'Complete'}
                      </Button>

                      <Button
                        variant="ghost"
                        onClick={() =>
                          onSetBlock(
                            status === 'skipped' ? resetBlock(day, block.id) : skipBlock(day, block.id),
                          )
                        }
                        ariaLabel={`Skip ${block.label}`}
                        className="min-h-12 px-3 text-xs"
                      >
                        {status === 'skipped' ? 'Undo' : 'Skip'}
                      </Button>

                      <Button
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
                        className="min-h-12 px-3 text-xs"
                      >
                        Start
                      </Button>
                    </div>
                  ) : (
                    <span className="shrink-0 text-xs text-text-tertiary">{lockedLabel}</span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* --- Weakness drills ---------------------------------------- */}
        <section>
          <SectionTitle>Weakness Drills</SectionTitle>

          {weakness.weakSubTypes.length === 0 ? (
            <Card>
              <p className="text-sm text-text-secondary">
                No weak areas flagged yet. Play a few rounds and Matiks will start drilling the
                sub-types that need work.
              </p>
            </Card>
          ) : (
            <div className="space-y-2">
              {weakness.weakSubTypes.slice(0, 6).map((report) => (
                <div key={report.key} className="surface-card flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-text-primary">
                      {safeSubTypeLabel(report.subType)}
                    </div>
                    <div className="font-mono text-xs tabular-nums text-text-secondary">
                      {Math.round(report.accuracy * 100)}% ·{' '}
                      {(report.avgLatencyMs / 1000).toFixed(1)}s · L{report.level}
                    </div>
                  </div>

                  {isWaveAGame(report.gameId) ? (
                    <Button
                      variant="primary"
                      onClick={() => onDrillGame(report.gameId)}
                      ariaLabel={`Drill ${safeSubTypeLabel(report.subType)}`}
                      className="min-h-12 shrink-0 px-3 text-xs"
                    >
                      Drill
                    </Button>
                  ) : isSoloDrillable(report.gameId, report.subType) ? (
                    <Button
                      variant="primary"
                      onClick={() => onStartWaveB(report.gameId, report.subType as SubType)}
                      ariaLabel={`Drill ${safeSubTypeLabel(report.subType)}`}
                      className="min-h-12 shrink-0 px-3 text-xs"
                    >
                      Drill
                    </Button>
                  ) : (
                    <span className="shrink-0 text-xs text-text-tertiary">
                      Coming soon (Wave C)
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* --- Solo sub-type and schedule game pickers ---------------- */}
      <Modal
        open={picker !== null}
        onClose={() => setPicker(null)}
        title={
          picker === null
            ? 'Choose a session'
            : picker.kind === 'memory'
              ? 'Memory — choose a game'
              : pickerWaveBGame !== null
                ? getGame(pickerWaveBGame).title
                : picker.kind === 'game-choice'
                  ? 'Choose a game'
                  : 'Solo Practice'
        }
      >
        {picker === null ? null : picker.kind === 'waveb' ? (
          <div className="space-y-2">
            <SubTypeButtons
              gameId={picker.gameId}
              onPick={(subType) => {
                const gameId = picker.gameId;
                setPicker(null);
                onStartWaveB(gameId, subType);
              }}
            />
            <p className="pt-1 text-center text-xs text-text-tertiary">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        ) : picker.kind === 'game-choice' ? (
          <div className="space-y-2">
            {picker.gameIds.map((gameId) => (
              <Button
                key={gameId}
                variant="primary"
                className="w-full"
                onClick={() => setPicker({ kind: 'waveb', gameId })}
              >
                {getGame(gameId).title}
              </Button>
            ))}
            <p className="pt-1 text-center text-xs text-text-tertiary">{SOLO_PRACTICE_NOTE}</p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Wave A
              </h3>
              <Button
                className="w-full"
                onClick={() => {
                  setPicker(null);
                  onDrillGame('sequence_memory');
                }}
              >
                <span className="flex flex-col items-center">
                  <span>{getGame('sequence_memory').title}</span>
                  <span className="text-[11px] font-medium opacity-70">
                    Sequence Recall · Drill
                  </span>
                </span>
              </Button>
            </div>

            {MEMORY_WAVE_B_GAMES.map((gameId) => (
              <div key={gameId} className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-text-secondary">
                  {getGame(gameId).title} · Wave B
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

            <p className="pt-1 text-center text-xs text-text-tertiary">
              {SOLO_PRACTICE_NOTE}
            </p>
          </div>
        )}
      </Modal>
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
      {getSubTypesForGame(gameId).map((subType) => {
        const technique = subType.techniqueId
          ? safeTechniqueLabel(subType.techniqueId)
          : null;
        return (
          <Button
            key={subType.id}
            variant="primary"
            className="w-full"
            onClick={() => onPick(subType.id)}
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
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */

function StatusPill({
  status,
  playable,
}: {
  readonly status: 'pending' | 'completed' | 'skipped';
  readonly playable: boolean;
}) {
  if (!playable) {
    return <span className="text-xs text-text-tertiary">Locked</span>;
  }

  const map = {
    pending: { text: 'Pending', className: 'text-text-tertiary' },
    completed: { text: 'Completed ✓', className: 'text-brand-lime' },
    skipped: { text: 'Skipped', className: 'text-text-tertiary' },
  } as const;

  const entry = map[status];

  return <span className={`text-xs ${entry.className}`}>{entry.text}</span>;
}

function isSoloDrillable(gameId: GameId, subType: string): boolean {
  if (isWaveBGame(gameId)) {
    return waveBSubTypesForGame(gameId).includes(subType as SubType);
  }
  if (isWaveCGame(gameId)) {
    return waveCSubTypesForGame(gameId).includes(subType as SubType);
  }
  return false;
}

function safeSubTypeLabel(subType: string): string {
  try {
    return getSubType(subType as SubType).label;
  } catch {
    return subType;
  }
}

function safeTechniqueLabel(techniqueId: string): string | null {
  try {
    return getTechnique(techniqueId as never).label;
  } catch {
    return null;
  }
}
