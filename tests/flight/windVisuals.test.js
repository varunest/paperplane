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

describe('createWindVisuals', () => {
  it('builds every source shape (new and legacy), ignores unknown ones, and stays within 6 draw objects', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    const pal = paletteAt(0.3);
    const ctx = { plane: v(0, 15, -50), ride: 1, level: 1, lift: 0, alive: true };
    for (let i = 0; i < 30; i++) viz.update(1 / 60, pal, grid(), null, ctx); // a fresh array each frame
    const names = scene.children.map((o) => o.name);
    expect(names.length).toBeLessThanOrEqual(6);
    const lines = scene.getObjectByName('wind-lines');
    expect(lines.geometry.attributes.position.count).toBeGreaterThan(500);
    const scraps = scene.getObjectByName('wind-scraps');
    expect(scraps.count).toBeGreaterThan(20);
    const m = new THREE.Matrix4();
    for (let i = 0; i < scraps.count; i++) {
      scraps.getMatrixAt(i, m);
      expect(m.elements.every(Number.isFinite)).toBe(true);
    }
    expect(scene.getObjectByName('wind-thermal-dust').geometry.drawRange.count).toBeGreaterThan(0);
    expect(scene.getObjectByName('wind-flags').count).toBe(2);
  });

  it('does not rebuild when the same content arrives in fresh objects', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    // let the time-sliced build finish (a busy machine builds one source per frame)
    for (let i = 0; i < 60; i++) viz.update(1 / 60, paletteAt(0), grid(), null);
    const geo = scene.getObjectByName('wind-lines').geometry;
    for (let i = 0; i < 40; i++) viz.update(1 / 60, paletteAt(0), grid(), null);
    expect(scene.getObjectByName('wind-lines').geometry).toBe(geo);
    for (let i = 0; i < 60; i++) viz.update(1 / 60, paletteAt(0), grid().slice(0, 2), null);
    expect(scene.getObjectByName('wind-lines').geometry).not.toBe(geo);
  });
});

describe('scraps across a source swap (M2)', () => {
  it('scraps of surviving sources keep their place (no teleport) when another source streams in', () => {
    const scene = new THREE.Scene();
    const viz = createWindVisuals(scene);
    const base = grid().filter((w) => w && w.type === 'stream');
    for (let i = 0; i < 40; i++) viz.update(1 / 60, paletteAt(0), base, null);
    const scraps = scene.getObjectByName('wind-scraps');
    const m = new THREE.Matrix4(), p0 = new THREE.Vector3(), p1 = new THREE.Vector3();
    scraps.getMatrixAt(0, m); p0.setFromMatrixPosition(m);
    const more = [...base, { type: 'thermal', center: v(60, 0, -40), radius: 8, top: 40, strength: 1 }];
    viz.update(1 / 60, paletteAt(0), more, null);
    viz.update(1 / 60, paletteAt(0), more, null);
    scraps.getMatrixAt(0, m); p1.setFromMatrixPosition(m);
    expect(p1.distanceTo(p0)).toBeLessThan(3); // two frames of drift, not a jump along the street
  });
});
