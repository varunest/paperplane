import { describe, it, expect } from 'vitest';
import { Vector3, Color } from 'three';
import { paletteAt } from '../../src/core/palette.js';
import { herGlowStrength, createHerGlow, HER_GLOW_NEAR, HER_GLOW_ELEVATION } from '../../src/atmosphere/herGlow.js';
import { HER_GLOW_GLSL } from '../../src/atmosphere/shaders/common.js';
import { skyFragment } from '../../src/atmosphere/shaders/sky.js';
import { fogUniforms } from '../../src/atmosphere/fog.js';

const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;

describe('her glow strength (I1)', () => {
  it('is faint at golden hour and a stronger beacon at blue hour', () => {
    const g0 = herGlowStrength(paletteAt(0), 2000);
    const g1 = herGlowStrength(paletteAt(1), 2000);
    expect(g0).toBeGreaterThan(0);
    expect(g0).toBeLessThan(0.1);
    expect(g1).toBeGreaterThan(g0 * 5);
  });
  it('rises monotonically with progress', () => {
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const g = herGlowStrength(paletteAt(p), 2000);
      expect(g).toBeGreaterThanOrEqual(prev - 1e-9);
      prev = g;
    }
  });
  it('is gone within ~150 m of her and fades in smoothly beyond', () => {
    const pal = paletteAt(0.97);
    expect(herGlowStrength(pal, HER_GLOW_NEAR)).toBe(0);
    expect(herGlowStrength(pal, 60)).toBe(0);
    const mid = herGlowStrength(pal, 300);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(herGlowStrength(pal, 1000));
  });
  it('is warm (palette-driven color)', () => {
    for (const p of [0, 0.5, 1]) {
      const c = paletteAt(p).herGlow;
      expect(c.r).toBeGreaterThan(c.b);
    }
  });
});

describe('createHerGlow', () => {
  const run = (g, pal, cam, seconds) => {
    const dir = new Vector3(), col = new Color();
    let s = 0;
    for (let i = 0; i < Math.round(seconds * 60); i++) s = g.update(pal, cam, 1 / 60, dir, col);
    return { s, dir, col };
  };

  it('points horizontally at her, sitting on the horizon', () => {
    const g = createHerGlow();
    g.setTarget(new Vector3(300, 0, -1200));
    const { dir, s, col } = run(g, paletteAt(0.8), new Vector3(0, 28, 0), 5);
    expect(Math.hypot(dir.x, dir.z)).toBeCloseTo(1, 5);
    expect(dir.x / -dir.z).toBeCloseTo(300 / 1200, 5);
    expect(dir.y).toBeCloseTo(HER_GLOW_ELEVATION, 6);
    expect(s).toBeGreaterThan(0);
    expect(lum(col)).toBeGreaterThan(0);
  });

  it('eases in, and eases out (never snaps) when the target is cleared', () => {
    const g = createHerGlow();
    const pal = paletteAt(1);
    const cam = new Vector3(0, 28, 0);
    g.setTarget(new Vector3(0, 0, -2000));
    const first = run(g, pal, cam, 1 / 60).s;
    const full = run(g, pal, cam, 8).s;
    expect(first).toBeLessThan(full * 0.1);
    g.setTarget(null); // delivered / keep flying
    const after = run(g, pal, cam, 1 / 60).s;
    expect(after).toBeGreaterThan(full * 0.9);
    expect(run(g, pal, cam, 10).s).toBe(0);
  });

  it('fades out as the camera closes in on her', () => {
    const g = createHerGlow();
    const pal = paletteAt(1);
    g.setTarget(new Vector3(0, 0, -2000));
    run(g, pal, new Vector3(0, 28, 0), 8);
    const { s, col } = run(g, pal, new Vector3(0, 10, -1900), 1);
    expect(s).toBe(0);
    expect(lum(col)).toBe(0);
  });
});

describe('her glow shaders', () => {
  it('the sky dome and the patched fog share one glow term', () => {
    expect(HER_GLOW_GLSL).toContain('atmoHerGlow');
    expect(skyFragment).toContain('atmoHerGlow(d, herDir, herCol)');
    expect(fogUniforms.fogHerDir).toBeDefined();
    expect(fogUniforms.fogHerColor).toBeDefined();
    // a cloned material keeps the live shared value (zero = off by default)
    expect(fogUniforms.fogHerColor.value.clone()).toBe(fogUniforms.fogHerColor.value);
  });
});
