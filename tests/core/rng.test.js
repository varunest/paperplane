import { describe, it, expect } from 'vitest';
import { mulberry32, rngFor, range, irange, pick, chance } from '../../src/core/rng.js';

describe('rng', () => {
  it('same seed gives identical first 5 values', () => {
    const a = mulberry32(42), b = mulberry32(42);
    const va = [a(), a(), a(), a(), a()];
    const vb = [b(), b(), b(), b(), b()];
    expect(va).toEqual(vb);
  });

  it('rngFor is deterministic and key-sensitive', () => {
    expect(rngFor('a', 1)()).toBe(rngFor('a', 1)());
    expect(rngFor('a', 1)()).not.toBe(rngFor('a', 2)());
    expect(rngFor('a', 1)()).not.toBe(rngFor('b', 1)());
  });

  it('all values are in [0,1)', () => {
    for (const r of [mulberry32(0), mulberry32(1207), rngFor('chunk', 17), rngFor('run', 123456789)]) {
      for (let i = 0; i < 2000; i++) {
        const v = r();
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThan(1);
      }
    }
  });

  it('helpers stay within bounds', () => {
    const r = rngFor('helpers');
    for (let i = 0; i < 500; i++) {
      const x = range(r, 2, 5);
      expect(x).toBeGreaterThanOrEqual(2);
      expect(x).toBeLessThan(5);
      const n = irange(r, 3, 6);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(6);
      expect(['a', 'b', 'c']).toContain(pick(r, ['a', 'b', 'c']));
    }
    expect(chance(r, 0)).toBe(false);
    expect(chance(r, 1)).toBe(true);
  });
});
