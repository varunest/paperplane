import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createWindVisuals, smoothPolyline } from '../../src/flight/windVisuals.js';
import { paletteAt } from '../../src/core/palette.js';

const v = (x, y, z) => new THREE.Vector3(x, y, z);
const grid = () => [
  { type: 'stream', points: [v(0, 15, 0), v(0, 15, -100), v(100, 15, -100)], radius: 8, strength: 1, squeeze: 0.6 },
  { type: 'stream', s0: 200, s1: 260, lateral: 0, height: 15, radius: 7, strength: 1 }, // legacy
  { type: 'thermal', center: v(20, 12, -40), radius: 8, top: 50, strength: 1 },
  { type: 'updraft', center: v(-20, 0, -40), radius: 8, top: 40, strength: 1 },          // legacy name
  { type: 'cross', center: v(0, 15, -60), halfSize: v(10, 8, 20), dir: v(1, 0, 0), strength: 1 },
  { type: 'downdraft', center: v(40, 0, -80), radius: 15, top: 45, strength: 1 },
  null, { type: 'mystery' },
];

describe('smoothPolyline', () => {
  it('rounds a 90° corner and resamples evenly', () => {
    const pts = smoothPolyline([v(0, 15, 0), v(0, 15, -100), v(100, 15, -100)], 20, 2.5);
    // never passes through the sharp corner
    const dCorner = Math.min(...pts.map((p) => p.distanceTo(v(0, 15, -100))));
    expect(dCorner).toBeGreaterThan(4);
    for (let i = 1; i < pts.length - 1; i++) expect(pts[i].distanceTo(pts[i - 1])).toBeCloseTo(2.5, 1);
    expect(pts[0].toArray()).toEqual([0, 15, 0]);
    expect(pts[pts.length - 1].distanceTo(v(100, 15, -100))).toBeLessThan(1e-6);
  });
});

// Everything in the air is an instanced swarm: aHead (which source record) + aRnd (four fixed
// random numbers); the record table is a float texture. The motion itself runs on the GPU.
const swarm = (scene, name) => {
  const g = scene.getObjectByName(name).geometry;
  return { n: g.instanceCount, head: g.attributes.aHead, rnd: g.attributes.aRnd, tint: g.attributes.aTint };
};
const table = (scene) => scene.getObjectByName('wind-motes').material.uniforms.uPath.value;
const SWARMS = ['wind-motes', 'wind-mist', 'wind-leaves'];

describe('createWindVisuals', () => {
  it('builds every source shape (new and legacy), ignores unknown ones, and stays within 6 draw objects', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    const pal = paletteAt(0.3);
    const ctx = { plane: v(0, 15, -50), ride: 1, level: 1, lift: 0, alive: true };
    for (let i = 0; i < 30; i++) viz.update(1 / 60, pal, grid(), null, ctx); // a fresh array each frame
    expect(scene.children.length).toBeLessThanOrEqual(6);
    const t = table(scene).image;
    expect(t.data.every(Number.isFinite)).toBe(true);
    for (const name of SWARMS) {
      const { n, head, rnd } = swarm(scene, name);
      expect(n).toBeGreaterThan(20);
      expect(rnd.array.every((x) => x >= 0 && x < 1)).toBe(true);
      // every one of the 6 buildable sources carries some, and each points at a real record
      const kinds = [];
      for (const h of new Set(head.array.slice(0, n))) {
        const [kind, points, radius, speed] = t.data.slice(h * 4, h * 4 + 4);
        kinds.push(kind);
        expect(radius).toBeGreaterThan(1);
        expect(speed).toBeGreaterThan(0.5);
        expect((h + 4 + points) * 4).toBeLessThanOrEqual(t.data.length);
      }
      expect(kinds.sort()).toEqual([0, 0, 1, 2, 2, 3]); // 2 streams, cross, 2 thermals, downdraft
    }
    expect(scene.getObjectByName('wind-flags').count).toBe(2);
    expect(scene.getObjectByName('wind-flag-poles').count).toBe(2);
    viz.dispose();
    expect(scene.children.length).toBe(0);
  });

  it('a stream record follows the street round its corner', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    viz.update(1 / 60, paletteAt(0), grid().slice(0, 1), null);
    const d = table(scene).image.data, n = d[1];
    const at = (i) => v(d[(4 + i) * 4], d[(4 + i) * 4 + 1], d[(4 + i) * 4 + 2]);
    expect(at(0).distanceTo(v(0, 15, 0))).toBeLessThan(1e-4);
    expect(at(n - 1).distanceTo(v(100, 15, -100))).toBeLessThan(1e-4);
    for (let i = 1; i < n; i++) expect(at(i).distanceTo(at(i - 1))).toBeLessThan(3.6);
  });

  it('riding and lift ease in for the plane that flies, and out again', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    const U = scene.getObjectByName('wind-motes').material.uniforms;
    const ctx = { plane: v(0, 15, -50), ride: 1, level: 1, lift: 1, alive: true };
    for (let i = 0; i < 180; i++) viz.update(1 / 60, paletteAt(0), grid(), null, ctx);
    expect(U.uRide.value).toBeGreaterThan(0.95);
    expect(U.uLift.value).toBeGreaterThan(0.95);
    expect(U.uPlane.value.distanceTo(ctx.plane)).toBe(0);
    for (let i = 0; i < 180; i++) viz.update(1 / 60, paletteAt(0), grid(), null, { ...ctx, alive: false });
    expect(U.uRide.value).toBeLessThan(0.05);
  });

  it('does not rebuild when the same content arrives in fresh objects', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    // let the time-sliced build finish (a busy machine builds one source per frame)
    for (let i = 0; i < 60; i++) viz.update(1 / 60, paletteAt(0), grid(), null);
    const uploads = () => SWARMS.map((n) => swarm(scene, n).rnd.version).concat(table(scene).version);
    const before = uploads();
    for (let i = 0; i < 40; i++) viz.update(1 / 60, paletteAt(0), grid(), null);
    expect(uploads()).toEqual(before);
    for (let i = 0; i < 60; i++) viz.update(1 / 60, paletteAt(0), grid().slice(0, 2), null);
    expect(uploads()).not.toEqual(before);
  });

  it('hangs flags only where a wall stands', () => {
    const cross = grid().slice(4, 5); // blows along +x: walls would be north and south
    const count = (surfaceAt) => {
      const scene = new THREE.Scene();
      const viz = createWindVisuals(scene);
      viz.update(1 / 60, paletteAt(0), cross, { surfaceAt });
      return scene.getObjectByName('wind-flags').count;
    };
    expect(count(() => 'street')).toBe(0);
    expect(count((p) => (p.z < -60 ? 'balcony' : 'street'))).toBe(1);
  });
});

describe('matter across a source swap (M2)', () => {
  it('what a surviving source carries keeps its place (no teleport) when another source streams in', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    const base = grid().filter((w) => w && w.type === 'stream');
    for (let i = 0; i < 40; i++) viz.update(1 / 60, paletteAt(0), base, null);
    // a particle's place is a pure function of (its random numbers, its source record, time)
    const snapshot = () => SWARMS.map((name) => {
      const { head, rnd } = swarm(scene, name);
      const d = table(scene).image.data, out = [];
      for (let i = 0; i < 20; i++) out.push(...rnd.array.slice(i * 4, i * 4 + 4), ...d.slice(head.array[i] * 4, head.array[i] * 4 + 40));
      return out;
    });
    const before = snapshot(), t0 = scene.getObjectByName('wind-motes').material.uniforms.uTime.value;
    const n0 = swarm(scene, 'wind-motes').n;
    const more = [...base, { type: 'thermal', center: v(60, 0, -40), radius: 8, top: 40, strength: 1 }];
    viz.update(1 / 60, paletteAt(0), more, null);
    viz.update(1 / 60, paletteAt(0), more, null);
    expect(swarm(scene, 'wind-motes').n).toBeGreaterThan(n0);
    expect(snapshot()).toEqual(before);
    expect(scene.getObjectByName('wind-motes').material.uniforms.uTime.value - t0).toBeCloseTo(2 / 60, 5); // time runs on, no restart
  });
});
