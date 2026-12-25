/**
 * RoundReview — the unlimited Post-Duel Review.
 *
 * Every round the player faced, with the prompt, both answers, latencies and
 * the generator's `solutionSteps`. Rows are collapsible so a 5-round duel and a
 * 50-round drill both stay readable.
 */

import { useState } from 'react';

import type { SettlementSummary } from '../../domain/duelEngine';
import { getSubType, isSubTypeId } from '../../domain/registry';

export function RoundReview({
  summary,
}: {
  readonly summary: SettlementSummary;
}) {
  const rows = summary.reviewRows;

  if (rows.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-text-secondary">
        No rounds were recorded for this match.
      </p>
    );
  }

  return (
    <ul className="space-y-2">
      {rows.map((row) => (
        <ReviewRow key={row.roundIndex} row={row} />
      ))}
    </ul>
  );
}

function ReviewRow({ row }: { readonly row: SettlementSummary['reviewRows'][number] }) {
  const [open, setOpen] = useState(false);

  const label = subTypeLabel(row.subType);
  const won = row.winnerId !== null;

  return (
    <li className="rounded-key border border-subtle bg-elevated">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 p-3 text-left"
      >
        {/* ✓/✗ badge — never colour alone */}
        <span
          aria-hidden="true"
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-key text-lg font-bold ${
            row.playerCorrect
              ? 'bg-brand-lime/15 text-brand-lime'
              : 'bg-status-error/15 text-status-error'
          }`}
        >
          {row.playerCorrect ? '✓' : '✗'}
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-text-primary">
            R{row.roundIndex + 1} · {label}
          </span>
          <span className="block truncate font-mono text-xs tabular-nums text-text-secondary">
            {row.promptSummary}
          </span>
        </span>

        <span className="shrink-0 font-mono text-xs tabular-nums text-text-tertiary">
          L{row.level}
        </span>
        <span aria-hidden="true" className="shrink-0 text-text-tertiary">
          {open ? '▾' : '▸'}
        </span>
      </button>

      {open ? (
        <div className="space-y-3 border-t border-subtle p-3">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <Field label="Your answer" value={row.playerAnswer || '(none)'} />
            <Field label="Correct answer" value={row.correctAnswer} />
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            <Field
              label="Your result"
              value={row.playerCorrect ? 'Correct ✓' : 'Missed ✗'}
            />
            <Field
              label="Bot result"
              value={row.opponentCorrect ? 'Correct ✓' : 'Missed ✗'}
            />
          </div>

          <Field label="Round winner" value={won ? row.winnerId : 'No point'} />

          {row.solutionSteps.length > 0 ? (
            <div>
              <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-text-secondary">
                Solution
              </div>
              <ol className="space-y-1">
                {row.solutionSteps.map((step, index) => (
                  <li key={`${row.roundIndex}-${index}`} className="flex gap-2 text-xs">
                    <span className="font-mono tabular-nums text-text-tertiary">{index + 1}.</span>
                    <span className="whitespace-pre-wrap text-text-secondary">{step}</span>
                  </li>
                ))}
              </ol>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Field({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <div>
      <div className="text-text-tertiary">{label}</div>
      <div className="font-mono tabular-nums text-text-primary">{value}</div>
    </div>
  );
}

function subTypeLabel(subType: string): string {
  if (!isSubTypeId(subType)) return subType;
  return getSubType(subType).label;
}