import { describe, it, expect } from 'vitest';
import { blockLayout, softenStep, STEP_UP } from '../../src/world/tiles.js';
import { makeBuilding } from '../../src/world/chunks.js';

/** Consecutive lots along one street front of a city block, in layout order. */
function rowPairs(blk) {
  const pairs = [];
  let prev = null;
  for (const b of blk.buildings) {
    if (b.row !== 1 || b.obstacle || b.landmark) { prev = null; continue; }
    if (prev && prev.street === b.street && prev.ax === b.ax && prev.side === b.side) pairs.push([prev, b]);
    prev = b;
  }
  return pairs;
}

describe('stepped setback between neighbouring lots (I1)', () => {
  it('no same-row step-up > STEP_UP m without a setback tier', () => {
    let pairs = 0, stepped = 0;
    const bad = [];
    for (let i = -3; i <= 17; i++) {
      for (let j = -2; j <= 12; j++) {
        const blk = blockLayout(i, j);
        if (blk.kind !== 'city') continue;
        for (const [a, b] of rowPairs(blk)) {
          pairs++;
          const [lo, hi] = a.top <= b.top ? [a, b] : [b, a];
          if (hi.top - lo.top <= STEP_UP) continue;
          if (hi.tiers.length < 2) { bad.push(`(${i},${j}) ${lo.top.toFixed(1)} -> ${hi.top.toFixed(1)}`); continue; }
          stepped++;
          // the first tier is a real step below the top (not a sliver)
          expect(hi.top - hi.tiers[0].y1).toBeGreaterThan(hi.floorH);
        }
      }
    }
    expect(bad).toEqual([]);
    expect(pairs).toBeGreaterThan(200);
    expect(stepped).toBeGreaterThan(10);
  });

  it('splits the taller lot post hoc: top, footprint and back wall unchanged, front and ends set back', () => {
    const mk = (floors) => makeBuilding({ cx: 0, cz: 0, ax: 0, az: -1, halfA: 10, halfB: 8, floors, floorH: 3, side: 1 });
    const low = mk(4), tall = mk(10);
    const top = tall.top;
    softenStep(low, tall);
    expect(low.tiers).toHaveLength(1);
    expect(tall.tiers).toHaveLength(2);
    expect(tall.top).toBe(top);
    const [t0, t1] = tall.tiers;
    expect(t0.y1).toBeCloseTo(15); // the neighbour's 4 floors + parapet, rounded, plus a floor
    expect(t1.y1).toBe(top);
    expect(t1.halfA).toBe(7);
    // side +1: the B axis points away from the street; back wall kept at +halfB
    expect(t1.offB + t1.halfB).toBeCloseTo(t0.offB + t0.halfB);
    expect((t1.offB - t1.halfB) - (t0.offB - t0.halfB)).toBeCloseTo(6);
    // a gentle step is left alone
    const a = mk(5), b = mk(6);
    softenStep(a, b);
    expect(b.tiers).toHaveLength(1);
  });
});

describe('the park pond (M3)', async () => {
  const { POND } = await import('../../src/world/districts.js');
  const { generateTile } = await import('../../src/world/tiles.js');
  const { tileOf } = await import('../../src/world/grid.js');
  const { buildTileGround } = await import('../../src/world/ground.js');
  it('sits in one park block, clear of trees and benches, and is drawn as water at both detail levels', () => {
    const parks = [];
    for (let i = 3; i <= 10; i++) for (let j = 2; j <= 8; j++) { const b = blockLayout(i, j); if (b.kind === 'park') parks.push(b); }
    const withPond = parks.filter((b) => b.ponds?.length);
    expect(withPond).toHaveLength(1);
    const blk = withPond[0];
    for (const t of blk.trees) expect(Math.hypot(t.x - POND.x, t.z - POND.z)).toBeGreaterThan(POND.radius + POND.kerb);
    for (const b of blk.benches) expect(Math.hypot(b.x - POND.x, b.z - POND.z)).toBeGreaterThan(POND.radius + POND.kerb);
    const R = blk.rect;
    expect(POND.x - POND.radius - POND.kerb).toBeGreaterThan(R.x0 + 2); expect(POND.x + POND.radius + POND.kerb).toBeLessThan(R.x1 - 2);
    expect(POND.z - POND.radius - POND.kerb).toBeGreaterThan(R.z0 + 2); expect(POND.z + POND.radius + POND.kerb).toBeLessThan(R.z1 - 2);
    const { I, J } = tileOf(POND.x, POND.z);
    const tile = generateTile(I, J);
    for (const lod of [0, 1]) {
      let water = 0;
      const sink = { color() { return sink; }, emit() { return sink; }, surf() { return sink; }, v() {}, quad() {}, tri() {}, box() {}, cyl() {}, blob() {}, obox() {}, abox() {} };
      const near = (a) => Math.hypot(a[0] - POND.x, a[2] - POND.z) <= POND.radius + 0.01;
      const W = { ...sink, tri(a, b, c) { if (near(a) && near(b) && near(c)) water++; }, quad(a, b, c, d) { if (near(a) && near(c)) water += 2; } };
      buildTileGround(tile, sink, W, { add() {}, spill() {} }, lod);
      expect(water).toBeGreaterThan(0);
    }
  });
});
