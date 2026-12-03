import { describe, it, expect } from 'vitest';
import { Color } from 'three';
import { paletteAt, progressFromDistance } from '../../src/core/palette.js';
import { HER_DISTANCE } from '../../src/core/config.js';

const FIELDS_COLOR = ['skyTop', 'skyHorizon', 'skyGround', 'sunColor', 'fogColor', 'hemiSky', 'hemiGround', 'buildingTint', 'windRibbon'];
const FIELDS_NUM = ['sunIntensity', 'sunElevation', 'sunAzimuth', 'fogDensity', 'hemiIntensity', 'windowGlow', 'streetLights', 'exposure', 'bloomStrength', 'starAlpha'];

function flat(p) {
  const out = {};
  for (const k of FIELDS_COLOR) out[k] = p[k].getHex();
  for (const k of FIELDS_NUM) out[k] = p[k];
  return out;
}

describe('palette', () => {
  it('progressFromDistance clamps to [0,1]', () => {
    expect(progressFromDistance(-50)).toBe(0);
    expect(progressFromDistance(0)).toBe(0);
    expect(progressFromDistance(HER_DISTANCE / 2)).toBeCloseTo(0.5);
    expect(progressFromDistance(HER_DISTANCE)).toBe(1);
    expect(progressFromDistance(HER_DISTANCE * 3)).toBe(1);
  });

  it('has every field with the right type', () => {
    const p = paletteAt(0.42);
    for (const k of FIELDS_COLOR) expect(p[k]).toBeInstanceOf(Color);
    for (const k of FIELDS_NUM) expect(typeof p[k]).toBe('number');
  });

  it('clamps progress (Review Focus 4)', () => {
    expect(flat(paletteAt(-1))).toEqual(flat(paletteAt(0)));
    expect(flat(paletteAt(5))).toEqual(flat(paletteAt(1)));
  });

  it('windowGlow is monotonic non-decreasing over 0..1', () => {
    let prev = -Infinity;
    for (let i = 0; i <= 200; i++) {
      const g = paletteAt(i / 200).windowGlow;
      expect(g).toBeGreaterThanOrEqual(prev);
      prev = g;
    }
    expect(paletteAt(0).windowGlow).toBeCloseTo(0);
    expect(paletteAt(1).windowGlow).toBeCloseTo(1);
  });

  it('sun is above the horizon at the start and below it at blue hour', () => {
    expect(paletteAt(0).sunElevation).toBeGreaterThan(0);
    expect(paletteAt(1).sunElevation).toBeLessThan(0);
  });

  it('returns fresh objects (no shared mutation)', () => {
    const a = paletteAt(0.3);
    const before = a.skyTop.getHex();
    a.skyTop.setRGB(1, 0, 1);
    a.fogColor.setRGB(0, 1, 0);
    const b = paletteAt(0.3);
    expect(b.skyTop.getHex()).toBe(before);
    expect(b.skyTop).not.toBe(a.skyTop);
    const k0 = paletteAt(0);
    k0.sunColor.setRGB(0, 0, 0);
    expect(paletteAt(0).sunColor.getHex()).not.toBe(0);
  });
});
