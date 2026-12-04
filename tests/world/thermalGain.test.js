import { describe, it, expect } from 'vitest';
import { thermalGain, WIND_TUNING } from '../../src/world/windSources.js';

describe('thermalGain', () => {
  const T = { ...WIND_TUNING, thermalK: 1, lateBoost: 0.2, earlyBoost: 0.6 };

  it('boosts the first stretch, fading out by the first corner (s 400..700)', () => {
    expect(thermalGain(100, T)).toBeCloseTo(1.6, 9);
    expect(thermalGain(400, T)).toBeCloseTo(1.6, 9);
    expect(thermalGain(550, T)).toBeCloseTo(1.3, 9);
    expect(thermalGain(700, T)).toBeCloseTo(1, 9);
    expect(thermalGain(850, T)).toBeCloseTo(1, 9);
  });

  it('never dips while the early boost fades', () => {
    let prev = Infinity;
    for (let s = 0; s <= 900; s += 10) {
      const g = thermalGain(s, T);
      expect(g).toBeLessThanOrEqual(prev + 1e-12);
      expect(g).toBeGreaterThanOrEqual(1);
      prev = g;
    }
  });

  it('keeps the late boost toward her', () => {
    expect(thermalGain(1800, T)).toBeCloseTo(1.2, 9);
  });
});
