import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import {
  sampleWind, sampleWindDetailed, thermalFade, EDGE_START, DOWNDRAFT_MAX, DOWNDRAFT_FLOOR,
  STREAM_PUSH,
} from '../../src/flight/wind.js';
import { CORRIDOR_HALF_WIDTH, HER_DISTANCE } from '../../src/core/config.js';
import { pathFrame } from '../../src/core/path.js';

const at = (s = 0, lateral = 0, t) => ({ s, lateral, t });
const v = (x, y, z) => new Vector3(x, y, z);

// An L-shaped street stream: 100 m toward -Z, then a 90° right turn toward +X.
const L = () => ({
  type: 'stream',
  points: [v(0, 15, 0), v(0, 15, -100), v(100, 15, -100)],
  radius: 8, strength: 1, squeeze: 0,
});

describe('street streams along a polyline (points)', () => {
  it('push along each leg and follow the corner', () => {
    const w = [L()];
    const a = sampleWind(w, v(0, 15, -50), at());
    expect(a.z).toBeLessThan(-0.8 * STREAM_PUSH);
    expect(Math.abs(a.x)).toBeLessThan(0.05);
    const b = sampleWind(w, v(50, 15, -100), at());
    expect(b.x).toBeGreaterThan(0.8 * STREAM_PUSH);
    expect(Math.abs(b.z)).toBeLessThan(0.05);
  });

  it('turns the push smoothly through the corner (no step)', () => {
    const w = [L()];
    let prev = null, maxJump = 0;
    // walk along the inside of the bend, 0.5 m at a time
    for (let i = 0; i <= 80; i++) {
      const p = i <= 40 ? v(2, 15, -60 - i) : v(2 + (i - 40), 15, -98);
      const s = sampleWind(w, p, at());
      if (prev) maxJump = Math.max(maxJump, s.distanceTo(prev));
      prev = s.clone();
    }
    expect(maxJump).toBeLessThan(0.6);
  });

  it('fade out past the ends and outside the radius', () => {
    const w = [L()];
    expect(sampleWind(w, v(0, 15, 20), at()).length()).toBe(0);
    expect(sampleWind(w, v(0, 15 + 9, -50), at()).length()).toBe(0);
    expect(sampleWind(w, v(130, 15, -100), at()).length()).toBe(0);
  });

  it('accepts plain {x,y,z} points', () => {
    const w = [{ type: 'stream', points: [{ x: 0, y: 15, z: 0 }, { x: 0, y: 15, z: -100 }], radius: 8, strength: 1 }];
    expect(sampleWind(w, v(0, 15, -40), at()).z).toBeLessThan(-2);
  });

  it('venturi: a squeezed street is faster at the core but narrower', () => {
    const open = [{ ...L(), squeeze: 0 }];
    const tight = [{ ...L(), squeeze: 1 }];
    const core = v(0, 15, -50);
    expect(-sampleWind(tight, core, at()).z).toBeGreaterThan(1.4 * -sampleWind(open, core, at()).z);
    const rim = v(0, 15 + 6.4, -50);
    expect(-sampleWind(tight, rim, at()).z).toBeLessThan(-sampleWind(open, rim, at()).z);
  });

  it('the legacy {s0, s1, lateral, height} stream still works', () => {
    const s = 250;
    const f = pathFrame(s);
    const stream = [{ type: 'stream', s0: 200, s1: 300, lateral: 0, height: 15, radius: 8, strength: 1 }];
    expect(sampleWind(stream, f.point.clone().setY(15), at(s)).dot(f.tangent)).toBeGreaterThan(1.5);
  });
});

describe('gusts', () => {
  it('without time there is no ambient breeze; with time a stream breathes with the gusts', () => {
    const w = [L()];
    const p = v(0, 15, -50);
    expect(sampleWind([], p, at()).length()).toBe(0);
    let lo = Infinity, hi = -Infinity;
    for (let t = 0; t < 60; t += 0.25) {
      const push = -sampleWind(w, p, at(0, 0, t)).z;
      lo = Math.min(lo, push); hi = Math.max(hi, push);
    }
    expect(hi - lo).toBeGreaterThan(0.6);
    // deterministic
    expect(sampleWind(w, p, at(0, 0, 12.5)).toArray()).toEqual(sampleWind(w, p, at(0, 0, 12.5)).toArray());
  });

  it('the ambient breeze alone is gentle', () => {
    for (let t = 0; t < 60; t += 0.5) {
      const a = sampleWind([], v(10, 20, -300), at(150, 0, t));
      expect(Math.hypot(a.x, a.z)).toBeLessThan(1.2);
      expect(a.y).toBe(0);
    }
  });
});

describe('thermals', () => {
  const T = (extra = {}) => ({ type: 'thermal', center: v(0, 10, 0), radius: 8, top: 50, strength: 1, ...extra });

  it('lift like the legacy updraft and report as an updraft', () => {
    const legacy = sampleWindDetailed([{ ...T(), type: 'updraft' }], v(0, 20, 0), at(100));
    const r = sampleWindDetailed([T()], v(0, 20, 0), at(100));
    expect(r.wind.y).toBeGreaterThan(2.5);
    expect(r.wind.y).toBeCloseTo(legacy.wind.y, 6);
    expect(r.dominant).toBe('updraft');
  });

  it('weaken with progress as the city cools, but never vanish', () => {
    expect(thermalFade(0)).toBe(1);
    expect(thermalFade(HER_DISTANCE * 0.9)).toBeLessThan(0.8);
    expect(thermalFade(HER_DISTANCE * 0.9)).toBeGreaterThan(0.5);
    let prev = 1;
    for (let s = 0; s <= HER_DISTANCE; s += 50) {
      expect(thermalFade(s)).toBeLessThanOrEqual(prev + 1e-9);
      prev = thermalFade(s);
    }
    const early = sampleWind([T()], v(0, 20, 0), at(100)).y;
    const late = sampleWind([T()], v(0, 20, 0), at(1800)).y;
    expect(late).toBeLessThan(0.8 * early);
  });

  it('the final updraft at her plaza (final: true) does not fade', () => {
    const early = sampleWind([T({ final: true })], v(0, 20, 0), at(100)).y;
    const late = sampleWind([T({ final: true })], v(0, 20, 0), at(1990)).y;
    expect(late).toBeCloseTo(early, 6);
  });
});

describe('downdrafts', () => {
  const D = (k = 1, x = 0) => ({ type: 'downdraft', center: v(x, 0, 0), radius: 20, top: 60, strength: k });

  it('sink gently inside, nothing outside', () => {
    const r = sampleWindDetailed([D()], v(0, 30, 0), at());
    expect(r.wind.y).toBeLessThan(-0.6);
    expect(r.dominant).toBe('downdraft');
    expect(sampleWind([D()], v(40, 30, 0), at()).y).toBe(0);
  });

  it('are bounded: never stronger than DOWNDRAFT_MAX, and gone near the ground', () => {
    const many = [D(3), D(3, 1), D(3, -1)];
    for (let y = 0; y <= 70; y += 0.5) {
      const w = sampleWind(many, v(0, y, 0), at());
      expect(w.y).toBeGreaterThanOrEqual(-DOWNDRAFT_MAX - 1e-9);
      if (y <= DOWNDRAFT_FLOOR) expect(w.y).toBe(0);
    }
  });
});

describe('edge winds', () => {
  const push = (lateral, s = 400) => {
    const f = pathFrame(s);
    const pos = f.point.clone().addScaledVector(f.right, lateral).setY(20);
    return -Math.sign(lateral) * sampleWind([], pos, at(s, lateral)).dot(f.right);
  };

  it('start at CORRIDOR_HALF_WIDTH - 20 and grow smoothly', () => {
    expect(EDGE_START).toBe(CORRIDOR_HALF_WIDTH - 20);
    expect(push(115)).toBeCloseTo(0, 9);
    expect(push(-115)).toBeCloseTo(0, 9);
    expect(push(121)).toBeLessThan(0.2);
    let prev = 0;
    for (let lat = 120; lat <= 200; lat += 1) {
      const p = push(lat);
      expect(p).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(p - prev).toBeLessThan(0.5);
      prev = p;
    }
  });

  it('push back firmly at the 140 m band edge, on both sides', () => {
    expect(push(140)).toBeGreaterThan(1.5);
    expect(push(-140)).toBeGreaterThan(1.5);
  });
});
