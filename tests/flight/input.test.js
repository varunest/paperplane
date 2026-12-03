import { describe, it, expect } from 'vitest';
import { shapeAxis, DEAD_ZONE } from '../../src/flight/input.js';

describe('shapeAxis', () => {
  it('is zero inside the dead zone and continuous at its edge', () => {
    expect(shapeAxis(0)).toBe(0);
    expect(shapeAxis(DEAD_ZONE * 0.9)).toBe(0);
    expect(Math.abs(shapeAxis(DEAD_ZONE + 1e-4))).toBeLessThan(0.01);
  });
  it('is odd, monotonic and saturates at 1', () => {
    expect(shapeAxis(-0.5)).toBeCloseTo(-shapeAxis(0.5));
    expect(shapeAxis(0.6)).toBeGreaterThan(shapeAxis(0.4));
    expect(shapeAxis(1)).toBeCloseTo(1);
    expect(shapeAxis(3)).toBeCloseTo(1);
  });
});
