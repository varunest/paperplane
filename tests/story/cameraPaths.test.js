import { describe, it, expect } from 'vitest';
import { easeInOutCubic, easeOutCubic, easeInOutSine, smoother, segment, bezier3 } from '../../src/story/cameraPaths.js';

describe('easing', () => {
  for (const [name, f] of Object.entries({ easeInOutCubic, easeOutCubic, easeInOutSine, smoother })) {
    it(`${name} pins 0 and 1, is monotonic and clamps`, () => {
      expect(f(0)).toBeCloseTo(0, 6);
      expect(f(1)).toBeCloseTo(1, 6);
      expect(f(-1)).toBeCloseTo(0, 6);
      expect(f(2)).toBeCloseTo(1, 6);
      let prev = -1;
      for (let i = 0; i <= 100; i++) {
        const v = f(i / 100);
        expect(v).toBeGreaterThanOrEqual(prev - 1e-9);
        prev = v;
      }
    });
  }
  it('segment maps a time window to 0..1', () => {
    expect(segment(1, 2, 4)).toBe(0);
    expect(segment(3, 2, 4)).toBe(0.5);
    expect(segment(9, 2, 4)).toBe(1);
  });
  it('bezier3 passes through its ends', () => {
    const a = { x: 0, y: 0, z: 0 }, b = { x: 1, y: 2, z: 0 }, c = { x: 4, y: 0, z: 1 };
    expect(bezier3(a, b, c, 0)).toEqual({ x: 0, y: 0, z: 0 });
    expect(bezier3(a, b, c, 1)).toEqual({ x: 4, y: 0, z: 1 });
  });
});
