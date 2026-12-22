import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Vector3 } from 'three';

// the city is fixed when the modules load, so it is named before they do
let tiles, chunks, landmarks, winds, config, districts;
beforeAll(async () => {
  globalThis.__PAPERPLANE_CITY = 'newyork';
  config = await import('../../src/core/config.js');
  districts = await import('../../src/world/districts.js');
  tiles = await import('../../src/world/tiles.js');
  chunks = await import('../../src/world/chunks.js');
  landmarks = await import('../../src/world/landmarks.js');
  winds = await import('../../src/world/windSources.js');
});
afterAll(() => { delete globalThis.__PAPERPLANE_CITY; });

const some = () => { const out = []; for (let I = 0; I <= 6; I++) for (let J = 0; J <= 4; J++) out.push(tiles.generateTile(I, J)); return out; };

describe('new york', () => {
  it('is tall, and has its three famous towers', () => {
    const all = some().flatMap((t) => t.buildings).filter((b) => !b.obstacle);
    expect(all.filter((b) => b.top > 100).length).toBeGreaterThan(all.length * 0.15);
    const crowns = all.map((b) => b.crown?.kind);
    for (const k of ['empire', 'sunburst', 'tallmast']) expect(crowns.filter((c) => c === k)).toHaveLength(1);
  });

  it('starts from a high window with the way out free', () => {
    expect(config.LAUNCH_HEIGHT).toBeGreaterThan(100);
    expect(landmarks.APT.base).toBeGreaterThan(0.5);
    expect(landmarks.APT.base).toBeLessThan(3);
    const near = [tiles.generateTile(-1, -1), tiles.generateTile(0, -1), tiles.generateTile(0, 0), tiles.generateTile(-1, 0)];
    for (let z = -0.8; z > -200; z -= 0.4) expect(chunks.collideChunks(near, new Vector3(0, config.LAUNCH_HEIGHT + z * 0.14, z), 0.35)).toBeNull();
  });

  it('keeps buildings out of the streets and off each other', () => {
    for (const t of some()) for (const blk of t.blocks) {
      if (blk.kind !== 'city') continue;
      const boxes = blk.buildings.flatMap((b) => b.tiers.map((q) => [b.cx - q.halfB, b.cx + q.halfB, b.cz - q.halfA, b.cz + q.halfA, b]));
      for (const [x0, x1, z0, z1, b] of boxes) {
        expect(x1 - x0).toBeGreaterThan(1); expect(z1 - z0).toBeGreaterThan(1);
        expect(x0).toBeGreaterThan(blk.rect.x0 - 0.01); expect(x1).toBeLessThan(blk.rect.x1 + 0.01);
        expect(z0).toBeGreaterThan(blk.rect.z0 - 0.01); expect(z1).toBeLessThan(blk.rect.z1 + 0.01);
        expect(b.tiers.every((q, k) => q.y1 > q.y0 && (!k || q.y0 === b.tiers[k - 1].y1))).toBe(true);
      }
      for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
        const a = boxes[i], c = boxes[j];
        if (a[4] === c[4]) continue;
        expect(Math.min(a[1], c[1]) - Math.max(a[0], c[0]) > 0.05 && Math.min(a[3], c[3]) - Math.max(a[2], c[2]) > 0.05).toBe(false);
      }
    }
  });

  it('lets one fly through the bridge, and not through its stone', () => {
    const near = some().filter((t) => t.extras.some((e) => e.kind === 'bridgeTower')), e = near[0].extras.find((q) => q.kind === 'bridgeTower');
    expect(chunks.collideChunks(near, new Vector3(e.x, 14, e.z), 0.5)).toBeNull();
    expect(chunks.collideChunks(near, new Vector3(e.x, 30, e.z), 0.5)?.kind).toBe('solid');
    expect(chunks.collideChunks(near, new Vector3(e.x + 9, 10, e.z), 0.5)?.kind).toBe('solid');
    expect(Math.abs(e.z - districts.RIVER.z)).toBeGreaterThan(districts.RIVER.halfWidth);
  });

  it('brings the lift down with the city toward her plaza', () => {
    expect(winds.airCeiling(300)).toBe(150);
    expect(winds.airCeiling(1850)).toBeLessThan(70);
    for (const t of some()) for (const w of t.winds) if (w.type === 'thermal' && w.kind === 'street') expect(w.top).toBeLessThanOrEqual(winds.airCeiling(w.s) + 0.01);
  });
});
