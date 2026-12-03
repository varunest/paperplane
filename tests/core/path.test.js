import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { pathFrame, pathPoint, projectToPath, guideCorners, GUIDE_R } from '../../src/core/path.js';

describe('path', () => {
  it('starts at the origin heading toward -Z', () => {
    const f = pathFrame(0);
    expect(f.point.distanceTo(new Vector3(0, 0, 0))).toBeLessThan(1e-6);
    expect(f.tangent.x).toBeCloseTo(0, 5);
    expect(f.tangent.y).toBe(0);
    expect(f.tangent.z).toBeCloseTo(-1, 5);
  });

  it('frame vectors are unit, on the ground plane, and right is to the right', () => {
    for (const s of [0, 123.4, 2000, 9000]) {
      const f = pathFrame(s);
      expect(f.point.y).toBe(0);
      expect(f.tangent.length()).toBeCloseTo(1, 6);
      expect(f.right.length()).toBeCloseTo(1, 6);
      expect(f.tangent.dot(f.right)).toBeCloseTo(0, 6);
      // right = tangent x up
      const r = new Vector3().crossVectors(f.tangent, new Vector3(0, 1, 0));
      expect(r.distanceTo(f.right)).toBeLessThan(1e-6);
    }
  });

  it('is arc-length parameterised (1 m apart per 1 m of s)', () => {
    for (const s of [10, 1000, 15000]) {
      const d = pathPoint(s + 1).distanceTo(pathPoint(s));
      expect(Math.abs(d - 1)).toBeLessThan(0.01);
    }
  });

  it('projectToPath recovers s and lateral', () => {
    const f = pathFrame(500);
    const pos = f.point.clone().addScaledVector(f.right, 12);
    pos.y = 20;
    const p = projectToPath(pos, 495);
    expect(Math.abs(p.s - 500)).toBeLessThan(0.5);
    expect(Math.abs(p.lateral - 12)).toBeLessThan(0.3);

    const left = f.point.clone().addScaledVector(f.right, -30);
    const q = projectToPath(left, 510);
    expect(Math.abs(q.s - 500)).toBeLessThan(0.5);
    expect(Math.abs(q.lateral + 30)).toBeLessThan(0.3);
  });

  it('projectToPath works far along the path (lazy extension)', () => {
    const f = pathFrame(18000);
    const pos = f.point.clone().addScaledVector(f.right, -5);
    const p = projectToPath(pos, 17990);
    expect(Math.abs(p.s - 18000)).toBeLessThan(0.5);
    expect(Math.abs(p.lateral + 5)).toBeLessThan(0.3);
  });

  it('corners are large: radius >= 160 m (tangent turns at most ds/160 rad)', () => {
    for (let s = 0; s <= 6000; s += 2) {
      const a = pathFrame(s).tangent, b = pathFrame(s + 10).tangent;
      const ang = Math.acos(Math.min(1, Math.max(-1, a.dot(b))));
      expect(ang).toBeLessThanOrEqual(10 / 160 + 1e-9);
    }
    expect(GUIDE_R).toBeGreaterThanOrEqual(160);
  });

  it('is a staircase: 90 deg corners alternating right and left every ~450-600 m', () => {
    const cs = guideCorners(8000);
    expect(cs.length).toBeGreaterThan(10);
    for (let k = 0; k < cs.length; k++) {
      const c = cs[k];
      const before = pathFrame(c.s0 - 1).tangent, after = pathFrame(c.s1 + 1).tangent;
      expect(Math.abs(before.dot(after))).toBeLessThan(0.02); // 90 deg
      const turn = before.x * after.z - before.z * after.x; // > 0: right turn (seen from above, -Z forward)
      expect(Math.sign(turn)).toBe(c.dir);
      if (k > 0) {
        expect(c.dir).toBe(-cs[k - 1].dir);
        const gap = c.mid - cs[k - 1].mid;
        // the run through her plaza (k = 3) is longer so the plaza stays straight
        if (k === 3) expect(gap).toBeLessThan(800); else expect(gap).toBeGreaterThanOrEqual(450);
        if (k !== 3) expect(gap).toBeLessThanOrEqual(600);
      }
    }
    expect(cs[0].dir).toBe(1); // first turn is to the right
  });

  it('heads generally -Z: x never decreases, z never increases', () => {
    let prev = pathPoint(0);
    for (let s = 5; s <= 8000; s += 5) {
      const p = pathPoint(s);
      expect(p.x).toBeGreaterThanOrEqual(prev.x - 1e-6);
      expect(p.z).toBeLessThanOrEqual(prev.z + 1e-6);
      prev = p;
    }
    expect(pathPoint(8000).z).toBeLessThan(-3000);
  });

  it('snaps to the grid: her (s=2000) on an intersection, the first runs on street centres', () => {
    const her = pathPoint(2000);
    expect(Math.abs(her.x - 14 * 84)).toBeLessThan(0.05);
    expect(Math.abs(her.z - (-12 - 9 * 114))).toBeLessThan(0.05);
    expect(pathPoint(150).x).toBeCloseTo(0, 6);              // the avenue from the apartment
    expect(pathPoint(700).z).toBeCloseTo(-12 - 4 * 114, 6);   // first +X run
    expect(pathPoint(1200).x).toBeCloseTo(7 * 84, 6);         // -Z run across the river
    // the plaza stretch (s 1895-2065) is straight
    expect(Math.abs(pathFrame(1895).tangent.dot(pathFrame(2065).tangent) - 1)).toBeLessThan(1e-9);
  });

  it('projection is unique within +-140 m of the guide (brute force agrees, any hint)', () => {
    const samples = [];
    for (let s = -200; s <= 4000; s += 1) samples.push([s, pathPoint(s).clone()]);
    for (let s = 0; s <= 3800; s += 37) {
      const f = pathFrame(s);
      for (const lat of [-140, -90, 90, 140]) {
        const p = f.point.clone().addScaledVector(f.right, lat);
        let bestS = 0, bestD = Infinity;
        for (const [ss, q] of samples) {
          const d = Math.hypot(p.x - q.x, p.z - q.z);
          if (d < bestD) { bestD = d; bestS = ss; }
        }
        expect(Math.abs(bestS - s), `s=${s} lat=${lat}`).toBeLessThan(1.5);
        for (const hint of [0, s - 300, s + 300, 9000]) {
          const r = projectToPath(p, hint);
          expect(Math.abs(r.s - s)).toBeLessThan(0.01);
          expect(Math.abs(r.lateral - lat)).toBeLessThan(0.01);
        }
      }
    }
  });
});

describe('projectToPath with a far-off hint', () => {
  it('converges from hint 0 to s=1900', () => {
    const p = projectToPath(pathPoint(1900), 0);
    expect(Math.abs(p.s - 1900)).toBeLessThan(0.5);
    expect(Math.abs(p.lateral)).toBeLessThan(0.3);
  });
});

describe('path robustness (non-finite input)', () => {
  it('NaN/Infinity s never corrupts or hangs the table', async () => {
    const { MAX_PATH_S } = await import('../../src/core/path.js');
    const before = pathPoint(300).clone();
    for (const bad of [NaN, Infinity, -Infinity]) {
      const p = pathPoint(bad);
      expect(Number.isFinite(p.x) && Number.isFinite(p.z)).toBe(true);
      const f = pathFrame(bad);
      expect(Number.isFinite(f.tangent.x) && Number.isFinite(f.right.z)).toBe(true);
    }
    expect(pathPoint(300).distanceTo(before)).toBeLessThan(1e-9);
    expect(Math.abs(pathPoint(301).distanceTo(pathPoint(300)) - 1)).toBeLessThan(0.01);
    // extension is capped
    const far = pathPoint(1e9);
    expect(far.distanceTo(pathPoint(MAX_PATH_S))).toBeLessThan(1e-9);
  });

  it('projectToPath with a NaN/Infinity position or hint is a no-op and leaves the path intact', () => {
    const before = pathPoint(300).clone();
    const a = projectToPath(new Vector3(NaN, 0, NaN), 120);
    expect(a).toEqual({ s: 120, lateral: 0 });
    const b = projectToPath(new Vector3(Infinity, 0, 0), NaN);
    expect(b).toEqual({ s: 0, lateral: 0 });
    const c = projectToPath(pathPoint(700), Infinity);
    expect(Number.isFinite(c.s) && Number.isFinite(c.lateral)).toBe(true);
    expect(pathPoint(300).distanceTo(before)).toBeLessThan(1e-9);
    const d = projectToPath(pathPoint(500), 495);
    expect(Math.abs(d.s - 500)).toBeLessThan(0.5);
  });
});
