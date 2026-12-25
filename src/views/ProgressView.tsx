/**
 * ProgressView — Advanced dashboard, rating history curve and weakness report.
 *
 * Every number is computed by the domain (`metrics.ts`, `adaptive.ts`,
 * `weakness.ts`) from the persisted logs. Where Wave B/C has no data the tiles
 * show an em dash or "Play more" — a metric is never faked.
 */

import { useMemo, useState } from 'react';

import {
  METRIC_DISCLAIMER,
  METRIC_KEYS,
  computeDashboardMetrics,
} from '../domain/metrics';
import type { MetricResult } from '../domain/metrics';
import { getCategory } from '../domain/registry';
import { getCategorySkillState } from '../domain/adaptive';
import { formatElo, getRatingEntry } from '../domain/elo';
import { formatDuration } from '../utils/dateUtils';
import { analyzeWeaknesses } from '../domain/weakness';
import { toLocalDateKey } from '../domain/streak';
import { attemptsByCategory, accuracyRate, meanLatency } from '../domain/metrics';
import type { MatiksSaveDataV2 } from '../storage/schema';
import type { RatingSnapshot, SidecarData } from '../storage/store';
import { CATEGORY_IDS } from '../domain/types';
import type { CategoryId } from '../domain/types';

import { Card, SectionTitle } from '../components/ui';

export interface ProgressViewProps {
  readonly data: MatiksSaveDataV2;
  readonly telemetry: SidecarData;
}

/** Range filter chips for the rating curve. */
const RANGES = [
  { id: '7D', days: 7 },
  { id: '30D', days: 30 },
  { id: '90D', days: 90 },
  { id: 'All', days: Number.POSITIVE_INFINITY },
] as const;

type RangeId = (typeof RANGES)[number]['id'];

export function ProgressView({ data, telemetry }: ProgressViewProps) {
  const [category, setCategory] = useState<CategoryId>('mathematics');
  const [range, setRange] = useState<RangeId>('30D');

  const today = toLocalDateKey(new Date());

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        attempts: data.logs.attempts,
        sessions: data.logs.sessions,
        dayKey: today,
      }),
    [data.logs, today],
  );

  const weakness = useMemo(() => analyzeWeaknesses(data.weakness), [data.weakness]);

  const curve = useMemo(
    () => buildCurve(telemetry.ratingHistory, category, range),
    [telemetry.ratingHistory, category, range],
  );

  const categoryStats = useMemo(() => {
    const attempts = attemptsByCategory(data.logs.attempts, category);
    return {
      accuracy: accuracyRate(attempts),
      avgLatencyMs: meanLatency(attempts),
      samples: attempts.length,
    };
  }, [data.logs.attempts, category]);

  return (
    <div className="min-h-dvh bg-base pb-24 sm:pb-8 sm:pl-20">
      <div className="mx-auto w-full max-w-3xl space-y-5 px-4 py-5">
        <h1 className="text-xl font-bold text-text-primary">Progress</h1>

        {/* --- 8 cognitive metrics ---------------------------------- */}
        <section>
          <SectionTitle>Cognitive Metrics</SectionTitle>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {METRIC_KEYS.map((key) => (
              <MetricCard key={key} metric={metrics[key]} />
            ))}
          </div>
        </section>

        {/* --- Rating history curve ---------------------------------- */}
        <section>
          <SectionTitle>Rating History</SectionTitle>

          <div className="mb-2 flex flex-wrap gap-1.5">
            {CATEGORY_IDS.map((id) => (
              <Chip
                key={id}
                active={category === id}
                onClick={() => setCategory(id)}
                label={getCategory(id).label}
              />
            ))}
          </div>

          <div className="mb-3 flex gap-1.5">
            {RANGES.map((entry) => (
              <Chip
                key={entry.id}
                active={range === entry.id}
                onClick={() => setRange(entry.id)}
                label={entry.id}
              />
            ))}
          </div>

          <Card>
            <RatingChart points={curve} accent={getCategory(category).accentHex} />
          </Card>

          {/* Accuracy and speed stay separate — never merged into one score. */}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <SummaryTile
              label="Accuracy"
              value={
                categoryStats.samples === 0 ? '—' : `${Math.round(categoryStats.accuracy * 100)}%`
              }
              hint={
                categoryStats.samples === 0 ? 'Play more' : `${categoryStats.samples} attempts`
              }
            />
            <SummaryTile
              label="Avg Speed"
              value={
                categoryStats.samples === 0 ? '—' : `${(categoryStats.avgLatencyMs / 1000).toFixed(1)}s`
              }
              hint={categoryStats.samples === 0 ? 'Play more' : 'mean latency'}
            />
          </div>
        </section>

        {/* --- Per-category SkillState isolation --------------------- */}
        <section>
          <SectionTitle>Category Skill</SectionTitle>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {CATEGORY_IDS.map((id) => {
              const skill = getCategorySkillState(data.adaptive, id);
              const rating = getRatingEntry(data.ratings, id);

              return (
                <div key={id} className="surface-card p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-text-primary">
                      {getCategory(id).label}
                    </span>
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-6 shrink-0 rounded-full"
                      style={{ backgroundColor: getCategory(id).accentHex }}
                    />
                  </div>

                  <dl className="space-y-1 text-xs">
                    <MiniRow label="Level" value={`L${skill.level}`} />
                    <MiniRow label="Rating" value={formatElo(rating.rating)} />
                    <MiniRow
                      label="Accuracy"
                      value={skill.attempts === 0 ? '—' : `${Math.round(skill.accuracy * 100)}%`}
                    />
                    <MiniRow label="Games" value={String(rating.gamesPlayed)} />
                  </dl>
                </div>
              );
            })}
          </div>

          <p
            data-testid="shared-technique-note"
            className="mt-2 rounded-key border border-subtle bg-elevated px-3 py-2 text-[11px] leading-relaxed text-text-tertiary"
          >
            Some technique badges are shared across games — Mental Visualization is fed by Grid
            Puzzle and Visual Memory shape recall, Sequence Recall by Sequence Memory and Visual
            Memory grid recall, and Selective Attention by Stroop selective probe. Playing any of
            those games moves the shared technique badge. Category levels stay isolated per
            category.
          </p>
        </section>

        {/* --- Weakness analysis -------------------------------------- */}
        <section>
          <SectionTitle>Weakness Analysis</SectionTitle>

          {weakness.allBuckets.length === 0 ? (
            <Card>
              <p className="text-sm text-text-secondary">
                Not enough data yet. Play a few rounds to build a diagnosis.
              </p>
            </Card>
          ) : (
            <div className="space-y-3">
              <WeaknessList
                title="Weak sub-types"
                rows={weakness.weakSubTypes.slice(0, 5).map((r) => ({
                  key: r.key,
                  label: r.subType,
                  detail: `${Math.round(r.accuracy * 100)}% · L${r.level}`,
                }))}
              />

              <WeaknessList
                title="Slowest sub-types"
                rows={weakness.slowSubTypes.slice(0, 5).map((r) => ({
                  key: r.key,
                  label: r.subType,
                  detail: `${(r.avgLatencyMs / 1000).toFixed(1)}s vs ${(r.targetLatencyMs / 1000).toFixed(1)}s target`,
                }))}
              />

              <WeaknessList
                title="Drop-off levels"
                rows={weakness.dropOffLevels.slice(0, 5).map((d) => ({
                  key: `${d.gameId}:${d.subType}:L${d.level}`,
                  label: `${d.subType} L${d.level}`,
                  detail:
                    d.previousAccuracy === null
                      ? `${Math.round(d.accuracy * 100)}%`
                      : `${Math.round(d.previousAccuracy * 100)}% → ${Math.round(d.accuracy * 100)}%`,
                }))}
              />
            </div>
          )}
        </section>

        {/* --- Disclaimer (always visible) ---------------------------- */}
        <footer className="rounded-card border border-subtle bg-elevated p-4">
          <p className="text-xs leading-relaxed text-text-tertiary">{METRIC_DISCLAIMER}</p>
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Metric card                                                         */
/* ------------------------------------------------------------------ */

/**
 * One metric tile. A metric with no samples shows an em dash and "Play more"
 * rather than a zero that would read as a real (bad) score.
 */
function MetricCard({ metric }: { readonly metric: MetricResult }) {
  const hasData = metric.sampleCount > 0;
  const isDuration = metric.unit === 'seconds';

  const display = hasData
    ? isDuration
      ? formatDuration(metric.value)
      : String(Math.round(metric.value))
    : '—';

  return (
    <div className="surface-card p-3">
      <div className="mb-1 truncate text-xs font-medium text-text-secondary" title={metric.label}>
        {metric.label}
      </div>
      <div className="font-mono text-2xl font-bold tabular-nums text-text-primary">{display}</div>
      <div className="mt-1 text-[10px] text-text-tertiary">
        {hasData ? `${metric.sampleCount} samples · ${metric.confidence}` : 'Play more'}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Rating curve                                                        */
/* ------------------------------------------------------------------ */

export interface CurvePoint {
  readonly at: number;
  readonly rating: number;
}

/** Filter snapshots to a category + range, oldest first. */
function buildCurve(
  history: readonly RatingSnapshot[],
  category: CategoryId,
  range: RangeId,
): readonly CurvePoint[] {
  const spec = RANGES.find((entry) => entry.id === range);
  const days = spec?.days ?? Number.POSITIVE_INFINITY;
  const cutoff = Number.isFinite(days) ? Date.now() - days * 86_400_000 : 0;

  return history
    .filter((snapshot) => snapshot.categoryId === category)
    .filter((snapshot) => {
      const at = new Date(snapshot.at).getTime();
      return Number.isFinite(at) && at >= cutoff;
    })
    .map((snapshot) => ({ at: new Date(snapshot.at).getTime(), rating: snapshot.rating }))
    .filter((point) => Number.isFinite(point.at))
    .sort((a, b) => a.at - b.at);
}

/**
 * Responsive SVG line chart. No chart library: a polyline plus an area fill,
 * with tap/hover tooltips driven by the nearest point.
 */
function RatingChart({
  points,
  accent,
}: {
  readonly points: readonly CurvePoint[];
  readonly accent: string;
}) {
  const [active, setActive] = useState<number | null>(null);

  if (points.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-text-secondary">
        No rating history for this category yet.
      </p>
    );
  }

  const width = 320;
  const height = 120;
  const pad = 6;

  const ratings = points.map((p) => p.rating);
  const min = Math.min(...ratings);
  const max = Math.max(...ratings);
  const span = Math.max(1, max - min);

  const xFor = (index: number): number =>
    points.length === 1 ? width / 2 : pad + (index / (points.length - 1)) * (width - pad * 2);

  const yFor = (rating: number): number => height - pad - ((rating - min) / span) * (height - pad * 2);

  const line = points.map((p, i) => `${xFor(i)},${yFor(p.rating)}`).join(' ');
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;

  const activePoint = active !== null ? points[active] : undefined;

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        role="img"
        aria-label={`Rating history, ${points.length} points, from ${formatElo(min)} to ${formatElo(max)}`}
        onMouseLeave={() => setActive(null)}
      >
        <polygon points={area} fill={accent} opacity="0.12" />
        <polyline
          points={line}
          fill="none"
          stroke={accent}
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {points.map((point, index) => (
          <circle
            key={`${point.at}-${index}`}
            cx={xFor(index)}
            cy={yFor(point.rating)}
            r={active === index ? 4 : 2.5}
            fill={accent}
            onMouseEnter={() => setActive(index)}
            onClick={() => setActive(index)}
            style={{ cursor: 'pointer' }}
          />
        ))}
      </svg>

      <div className="mt-1 flex items-center justify-between font-mono text-xs tabular-nums text-text-tertiary">
        <span>{formatElo(min)}</span>
        {activePoint ? (
          <span className="text-text-primary">
            {formatElo(activePoint.rating)} · {new Date(activePoint.at).toLocaleDateString()}
          </span>
        ) : (
          <span>{points.length} pts</span>
        )}
        <span>{formatElo(max)}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function Chip({
  active,
  onClick,
  label,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`min-h-12 rounded-key px-3 text-xs font-semibold transition-colors ${
        active
          ? 'bg-brand-lime text-ink'
          : 'border border-subtle bg-elevated text-text-secondary hover:text-text-primary'
      }`}
    >
      {label}
    </button>
  );
}

function SummaryTile({
  label,
  value,
  hint,
}: {
  readonly label: string;
  readonly value: string;
  readonly hint: string;
}) {
  return (
    <div className="surface-card p-3">
      <div className="text-xs text-text-secondary">{label}</div>
      <div className="font-mono text-xl font-bold tabular-nums text-text-primary">{value}</div>
      <div className="text-[10px] text-text-tertiary">{hint}</div>
    </div>
  );
}

function MiniRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <dt className="text-text-tertiary">{label}</dt>
      <dd className="font-mono font-semibold tabular-nums text-text-primary">{value}</dd>
    </div>
  );
}

function WeaknessList({
  title,
  rows,
}: {
  readonly title: string;
  readonly rows: ReadonlyArray<{
    readonly key: string;
    readonly label: string;
    readonly detail: string;
  }>;
}) {
  return (
    <div>
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-text-secondary">
        {title}
      </h3>

      {rows.length === 0 ? (
        <p className="text-xs text-text-tertiary">Nothing flagged.</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex items-center justify-between gap-2 rounded-key bg-elevated px-3 py-2 text-xs"
            >
              <span className="truncate font-medium text-text-primary">{row.label}</span>
              <span className="shrink-0 font-mono tabular-nums text-text-secondary">
                {row.detail}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
