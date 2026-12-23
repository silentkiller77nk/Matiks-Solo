/**
 * Matiks Solo — Wave B facade.
 *
 * PURE TYPESCRIPT. One import surface for the four trial-based engines
 * (G05 Dual N-Back, G06 Stroop Challenge, G07 Reaction Master, G09 Visual
 * Memory) and the bridge that records them into shared persisted state.
 *
 * Phase 4B (React UI) imports everything it needs from here and from nowhere
 * else inside `src/domain/waveB/`, so the internal file layout can still move.
 */

export * from './types';
export * from './common';

export * from './dualNBack';
export * from './stroopChallenge';
export * from './reactionMaster';
export * from './visualMemory';

export * from './recordWaveB';