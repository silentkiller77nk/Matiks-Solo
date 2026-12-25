/**
 * Final-round timeout -> SETTLED -> ResultScreen integration test.
 *
 * Drives a real generated duel through an expired final round, settles it
 * through the real Elo/XP/streak/adaptive engine, and renders the real
 * ResultScreen from the resulting summary — no mocks.
 */

import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import { ResultScreen } from '../components/duel/ResultScreen';
import {
  createDuelFlow,
  nextRound,
  projectDuel,
  settleDuel,
  startOfflineDuel,
  timeoutRound,
} from '../components/duel/duelFlow';
import { createInitialAdaptiveProfile } from '../domain/adaptive';
import { settleMatch } from '../domain/duelEngine';
import { createInitialRatingTable } from '../domain/elo';
import { buildDuelSession } from '../domain/sessionBuilder';
import { createInitialStreakState, toLocalDateKey } from '../domain/streak';
import type { DuelStoreState } from '../domain/duelEngine';

const T0 = 1_700_000_000_000;
const NOOP = (): void => undefined;

describe('duel settlement flow', () => {
  it('reaches SETTLED after a final-round timeout and renders ResultScreen', () => {
    const adaptive = createInitialAdaptiveProfile();
    const ratings = createInitialRatingTable();
    const items = buildDuelSession({
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      storeState: { adaptive, weakness: {} },
      roundCount: 1,
      seed: 'timeout-result',
    }).items;

    const initial = createDuelFlow({
      gameId: 'mental_math_arena',
      mode: 'ranked_bot',
      items,
      ratings,
      nowMs: T0,
      seed: 'timeout-result',
    });
    const active = startOfflineDuel(initial, T0);
    expect(active.duel.phase).toBe('ROUND_ACTIVE');

    const deadline = active.duel.deadlineMs;
    if (deadline === null) throw new Error('active round has no deadline');

    // The player lets the final round expire without submitting.
    const resolved = timeoutRound(active, deadline + 1);
    expect(resolved.duel.phase).toBe('ROUND_RESOLVED');

    // Feedback beat -> last round ends the match.
    const ended = nextRound(resolved, deadline + 2_000);
    expect(ended.duel.phase).toBe('MATCH_ENDED');

    const settled = settleDuel(ended, deadline + 2_100);
    expect(settled.duel.phase).toBe('SETTLED');
    expect(projectDuel(settled).matchOver).toBe(true);

    const store: DuelStoreState = {
      economy: { xp: 0, pi: 0 },
      streak: createInitialStreakState(),
      ratings,
      adaptive,
      weakness: {},
    };
    const { summary } = settleMatch(
      settled.duel,
      store,
      toLocalDateKey(new Date(T0)),
    );

    const html = renderToString(
      <ResultScreen
        summary={summary}
        gameId={settled.duel.gameId}
        botName={settled.bot.name}
        reduceMotion
        onRematch={NOOP}
        onBackToArena={NOOP}
      />,
    );

    expect(html).toContain('Rating');
    expect(html).toContain('Expected');
    expect(html).toContain('K factor');
    expect(html).toContain('Review Rounds');
    expect(html).toContain('Back to Arena');
  });
});
