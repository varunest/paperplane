import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { breezeAt, BREEZE, BREEZE_GLSL } from '../../src/core/breeze.js';

describe('breezeAt', () => {
  it('is deterministic for (x, z, t)', () => {
    const a = breezeAt(123.4, -567.8, 42.5);
    const b = breezeAt(123.4, -567.8, 42.5);
    expect(a.dir.toArray()).toEqual(b.dir.toArray());
    expect(a.strength).toBe(b.strength);
    expect(a.gust).toBe(b.gust);
  });

  it('writes into `out` and allocates nothing new when one is given', () => {
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    const dir = out.dir;
    for (let i = 0; i < 50; i++) {
      const r = breezeAt(i * 17, -i * 31, i * 0.7, out);
      expect(r).toBe(out);
      expect(r.dir).toBe(dir);
    }
  });

  it('dir is a horizontal unit vector, strength and gust in 0..1, everywhere', () => {
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    let gMax = 0, gMin = 1, sMax = 0;
    for (let i = 0; i < 4000; i++) {
      const x = (i * 37.1) % 900 - 450, z = -((i * 53.7) % 2400), t = i * 0.173;
      breezeAt(x, z, t, out);
      expect(out.dir.y).toBe(0);
      expect(out.dir.length()).toBeCloseTo(1, 6);
      expect(out.strength).toBeGreaterThanOrEqual(0);
      expect(out.strength).toBeLessThanOrEqual(1);
      expect(out.gust).toBeGreaterThanOrEqual(0);
      expect(out.gust).toBeLessThanOrEqual(1);
      gMax = Math.max(gMax, out.gust); gMin = Math.min(gMin, out.gust); sMax = Math.max(sMax, out.strength);
    }
    // gusts are occasional: some calm air and some real gusts
    expect(gMin).toBeLessThan(0.05);
    expect(gMax).toBeGreaterThan(0.6);
  });

  it('blows broadly along the route (toward -Z), turning only gently', () => {
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    for (let i = 0; i < 500; i++) {
      breezeAt(i * 13 - 300, -i * 9, i * 0.5, out);
      expect(out.dir.z).toBeLessThan(-0.6);
    }
  });

  it('gust waves travel downwind at BREEZE.gustSpeed', () => {
    const b = BREEZE.baseAngle;
    const down = new Vector3(Math.sin(b), 0, -Math.cos(b));
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    for (const [x, z, t] of [[0, 0, 3], [40, -300, 17], [-90, -1200, 60]]) {
      const g0 = breezeAt(x, z, t, out).gust;
      const d = 55;
      const g1 = breezeAt(x + down.x * d, z + down.z * d, t + d / BREEZE.gustSpeed, out).gust;
      expect(g1).toBeCloseTo(g0, 6);
    }
  });

  it('changes slowly in time (no flicker)', () => {
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    let prev = breezeAt(10, -200, 0, out).gust, prevS = out.strength;
    for (let i = 1; i < 600; i++) {
      breezeAt(10, -200, i / 60, out);
      expect(Math.abs(out.gust - prev)).toBeLessThan(0.03);
      expect(Math.abs(out.strength - prevS)).toBeLessThan(0.03);
      prev = out.gust; prevS = out.strength;
    }
  });

  it('ships a GLSL port with the same entry point', () => {
    expect(BREEZE_GLSL).toContain('vec4 breezeAt(vec2 xz, float t)');
  });
});

describe('BREEZE_GLSL (M5)', () => {
  it('evaluates to the same numbers as breezeAt (the generated GLSL, emulated in JS)', () => {
    const body = BREEZE_GLSL
      .replace(/vec4 breezeAt\(vec2 xz, float t\) \{/, '')
      .replace(/\}\s*$/, '')
      .replace(/\/\/[^\n]*/g, '')
      .replace(/\bfloat\b/g, 'let')
      .replace(/(\d)\.0\b/g, '$1')
      .replace(/\b(sin|cos|pow|max)\(/g, 'Math.$1(')
      .replace(/return vec4\(([^;]*)\);/, 'return [$1];');
    // eslint-disable-next-line no-new-func
    const glsl = new Function('xz', 't', 'clamp', body);
    const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
    const out = { dir: new Vector3(), strength: 0, gust: 0 };
    for (let i = 0; i < 300; i++) {
      const x = (i * 41.3) % 700 - 350, z = -((i * 67.9) % 2500), t = i * 1.37;
      const g = glsl({ x, y: z }, t, clamp);
      breezeAt(x, z, t, out);
      expect(g[0]).toBeCloseTo(out.dir.x, 3);
      expect(g[1]).toBeCloseTo(out.dir.z, 3);
      expect(g[2]).toBeCloseTo(out.strength, 3);
      expect(g[3]).toBeCloseTo(out.gust, 3);
    }
  });
});
