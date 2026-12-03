import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { solveTwoBone } from '../../src/story/characters.js';

describe('solveTwoBone (arm/leg IK)', () => {
  const S = new Vector3(0, 0, 0);
  it('keeps bone lengths and reaches a reachable target', () => {
    const T = new Vector3(0.2, -0.3, 0.25);
    const E = new Vector3(), H = new Vector3();
    solveTwoBone(S, T, 0.27, 0.26, new Vector3(0.5, -0.4, -0.6), E, H);
    expect(E.distanceTo(S)).toBeCloseTo(0.27, 5);
    expect(H.distanceTo(E)).toBeCloseTo(0.26, 5);
    expect(H.distanceTo(T)).toBeLessThan(1e-6);
  });
  it('bends the elbow toward the pole', () => {
    const T = new Vector3(0, -0.4, 0);
    const E = new Vector3(), H = new Vector3();
    solveTwoBone(S, T, 0.27, 0.26, new Vector3(0, 0, -1), E, H);
    expect(E.z).toBeLessThan(0);
    solveTwoBone(S, T, 0.27, 0.26, new Vector3(0, 0, 1), E, H);
    expect(E.z).toBeGreaterThan(0);
  });
  it('clamps unreachable and degenerate targets without NaN', () => {
    const E = new Vector3(), H = new Vector3();
    solveTwoBone(S, new Vector3(0, -5, 0), 0.27, 0.26, new Vector3(0, 0, 1), E, H);
    expect(H.length()).toBeLessThanOrEqual(0.53 + 1e-6);
    solveTwoBone(S, new Vector3(0, 0, 0), 0.27, 0.26, new Vector3(0, -1, 0), E, H);
    for (const v of [E, H]) for (const c of [v.x, v.y, v.z]) expect(Number.isFinite(c)).toBe(true);
  });
});
