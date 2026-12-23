import { describe, expect, it } from 'vitest';
import { createRng } from '../../prng';
import { validateWaveCRegistry } from '../../waveC/types';
import {
  cellsEqual,
  evaluateSpatialRotation,
  generateSpatialRotationTrials,
  isStrictlyChiral,
  rotateCells90,
} from '../../waveC/spatialRotation';

describe('Wave C registry wiring', () => {
  it('matches every G08 and G10 registry binding', () => {
    expect(validateWaveCRegistry()).toEqual([]);
  });
});

describe('spatial rotation geometry', () => {
  it('returns to the same normalized cells after four quarter turns', () => {
    const shape = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 2, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 2 },
    ];
    let rotated = shape;
    for (let turn = 0; turn < 4; turn += 1) rotated = rotateCells90(rotated);
    expect(cellsEqual(rotated, shape)).toBe(true);
  });

  it('generates strictly chiral polyominoes at every level for multiple seeds', () => {
    for (let level = 1; level <= 10; level += 1) {
      for (const seed of ['north', 'south', 'east']) {
        const trials = generateSpatialRotationTrials(createRng(`${seed}-${level}`), level, 4, 'mental_rotation');
        expect(trials).toHaveLength(4);
        for (const trial of trials) expect(isStrictlyChiral(trial.cells)).toBe(true);
      }
    }
  });

  it('balances same and mirrored comparisons exactly for an even trial count', () => {
    const trials = generateSpatialRotationTrials(createRng(101), 5, 40, 'mental_rotation');
    const sameCount = trials.filter((trial) => trial.correctAnswer === 'same').length;
    expect(sameCount).toBe(20);
    expect(trials.filter((trial) => trial.correctAnswer === 'mirrored')).toHaveLength(20);
  });

  it('provides one unique matching choice for every shape-unfold trial', () => {
    const trials = generateSpatialRotationTrials(createRng('options'), 8, 24, 'shape_unfold');
    for (const trial of trials) {
      expect(trial.choices).toHaveLength(4);
      expect(trial.choices[trial.correctIndex]).toEqual(trial.targetCells);
      expect(trial.choices.filter((choice) => cellsEqual(choice, trial.targetCells))).toHaveLength(1);
    }
  });

  it('clamps negative response latencies before reporting averages', () => {
    const trials = generateSpatialRotationTrials(createRng(202), 3, 3, 'mental_rotation');
    const result = evaluateSpatialRotation(
      trials,
      trials.map((trial) => ({ trialId: trial.id, answer: trial.correctAnswer, latencyMs: -50 })),
    );
    expect(result.accuracy).toBe(1);
    expect(result.avgLatencyMs).toBeGreaterThanOrEqual(0);
    expect(result.avgLatencyMs).toBe(0);
    expect(result.reviewRows).toHaveLength(3);
  });
});
