/**
 * Matiks Solo — Wave C public facade.
 *
 * PURE TYPESCRIPT. Zero React / DOM / localStorage / clock / Math.random.
 *
 * One entry point for the two Wave C engines (G08 Spatial Rotation, G10
 * Attention Switch), their shared catalog and the recording bridge, so the
 * (future) UI and tests import from a single module.
 */

export * from './types';
export * from './spatialRotation';
export * from './attentionSwitch';
export * from './recordWaveC';