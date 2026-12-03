import { describe, it, expect } from 'vitest';
import { progressOf, easeToward, pixelPos, barVisible } from '../../src/ui/progress.js';

describe('progressOf', () => {
  it('maps and clamps', () => {
    expect(progressOf(0, 2000)).toBe(0);
    expect(progressOf(1000, 2000)).toBe(0.5);
    expect(progressOf(2500, 2000)).toBe(1);
    expect(progressOf(-5, 2000)).toBe(0);
  });
  it('is safe on bad input', () => {
    expect(progressOf(NaN, 2000)).toBe(0);
    expect(progressOf(10, 0)).toBe(0);
  });
});

describe('easeToward', () => {
  it('moves toward the target without overshoot', () => {
    let c = 0;
    for (let i = 0; i < 600; i++) {
      const n = easeToward(c, 1, 1 / 60);
      expect(n).toBeGreaterThanOrEqual(c);
      expect(n).toBeLessThanOrEqual(1);
      c = n;
    }
    expect(c).toBe(1);
  });
  it('is frame-rate independent', () => {
    let a = 0; for (let i = 0; i < 60; i++) a = easeToward(a, 1, 1 / 60);
    let b = 0; for (let i = 0; i < 30; i++) b = easeToward(b, 1, 1 / 30);
    expect(a).toBeCloseTo(b, 6);
  });
  it('holds still at dt 0 and when already there', () => {
    expect(easeToward(0.3, 1, 0)).toBe(0.3);
    expect(easeToward(0.7, 0.7, 0.016)).toBe(0.7);
  });
});

describe('pixelPos / barVisible', () => {
  it('rounds to whole pixels and clamps', () => {
    expect(pixelPos(0.5, 301)).toBe(151);
    expect(pixelPos(2, 100)).toBe(100);
    expect(pixelPos(-1, 100)).toBe(0);
  });
  it('shows only before arrival', () => {
    expect(barVisible(100, 2000)).toBe(true);
    expect(barVisible(1999.9, 2000)).toBe(true);
    expect(barVisible(2000, 2000)).toBe(false);
    expect(barVisible(2300, 2000)).toBe(false);
  });
});
