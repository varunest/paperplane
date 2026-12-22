import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Vector3 } from 'three';
import { roofHeight, gable, irimoya } from '../../src/cities/kyoto/roofs.js';

// the city is fixed when the modules load, so it is named before they do
let tiles, chunks, landmarks, storage, pathPoint, HER_DISTANCE;
beforeAll(async () => {
  globalThis.__PAPERPLANE_CITY = 'kyoto';
  tiles = await import('../../src/world/tiles.js');
  chunks = await import('../../src/world/chunks.js');
  landmarks = await import('../../src/world/landmarks.js');
  storage = await import('../../src/ui/storage.js');
  ({ pathPoint } = await import('../../src/core/path.js'));
  ({ HER_DISTANCE } = await import('../../src/core/config.js'));
});
afterAll(() => { delete globalThis.__PAPERPLANE_CITY; });

const some = () => { const out = []; for (let I = 0; I <= 6; I++) for (let J = 0; J <= 4; J++) out.push(tiles.generateTile(I, J)); return out; };

describe('kyoto', () => {
  it('builds every house in its own way, low, with temples and pagodas among them', () => {
    const all = some().flatMap((t) => t.buildings);
    expect(all.every((b) => b.form)).toBe(true);
    const kinds = new Set(all.map((b) => b.form.kind));
    for (const k of ['house', 'inn', 'hall', 'pagoda', 'kura']) expect(kinds).toContain(k);
    const houses = all.filter((b) => b.form.kind === 'house');
    expect(Math.max(...houses.map((b) => b.top))).toBeLessThan(13);
  });

  it('is the same city every time', () => {
    const a = tiles.generateTile(3, 2), b = tiles.generateTile(3, 2);
    expect(JSON.stringify(a.buildings)).toBe(JSON.stringify(b.buildings));
    expect(a.extras).toEqual(b.extras);
  });

  it('keeps buildings out of the streets and off each other', () => {
    for (const t of some()) {
      for (const blk of t.blocks) {
        if (blk.kind !== 'city') continue;
        const boxes = blk.buildings.map((b) => {
          const ex = Math.abs(b.ax) * b.halfA + Math.abs(b.az) * b.halfB, ez = Math.abs(b.az) * b.halfA + Math.abs(b.ax) * b.halfB;
          return [b.cx - ex, b.cx + ex, b.cz - ez, b.cz + ez, b.form.kind];
        });
        for (const [x0, x1, z0, z1] of boxes) {
          expect(x0).toBeGreaterThan(blk.rect.x0 - 0.01); expect(x1).toBeLessThan(blk.rect.x1 + 0.01);
          expect(z0).toBeGreaterThan(blk.rect.z0 - 0.01); expect(z1).toBeLessThan(blk.rect.z1 + 0.01);
        }
        for (let i = 0; i < boxes.length; i++) for (let j = 0; j < i; j++) {
          const a = boxes[i], b = boxes[j];
          const hit = Math.min(a[1], b[1]) - Math.max(a[0], b[0]) > 0.05 && Math.min(a[3], b[3]) - Math.max(a[2], b[2]) > 0.05;
          expect(hit, `${blk.i},${blk.j}: ${a} on ${b}`).toBe(false);
        }
      }
    }
  });

  it('leaves the way out of the window free', () => {
    const t = [tiles.generateTile(-1, -1), tiles.generateTile(0, -1), tiles.generateTile(0, 0), tiles.generateTile(-1, 0)];
    const p = new Vector3(0, landmarks.APT.holeY0 + 1, 0);
    for (let z = -0.8; z > -40; z -= 0.4) expect(chunks.collideChunks(t, p.set(0, 28, z), 0.35)).toBeNull();
  });

  it('lands on the slope of a roof, passes above it and under its eaves', () => {
    const t = tiles.generateTile(0, 1);
    const b = t.buildings.find((q) => q.form.kind === 'house'), R = b.form.roofs[0].rings;
    const at = (u, v, y) => new Vector3(b.cx + b.ax * u - b.az * v, y, b.cz + b.az * u + b.ax * v);
    const v = -b.side * R[0].b * 0.5, h = roofHeight(R, 0, v);
    const hit = chunks.collideChunks([t], at(0, v, h + 0.2), 0.35);
    expect(hit?.kind).toBe('solid');
    expect(hit.normal.y).toBeGreaterThan(0.5);
    expect(hit.normal.y).toBeLessThan(0.999); // a slope, not a flat top
    expect(chunks.collideChunks([t], at(0, v, h + 1.5), 0.35)).toBeNull();
    expect(chunks.roofAt([t], at(0, v, h + 0.3), ['building'])).toBeTruthy();
  });

  it('lets the wind carry the plane in under the great torii before her plaza', () => {
    const p = pathPoint(HER_DISTANCE - 96), all = [];
    for (let I = 0; I <= 8; I++) for (let J = 0; J <= 6; J++) all.push(tiles.generateTile(I, J));
    const near = all.filter((t) => p.x >= t.rect.x0 && p.x < t.rect.x1 && p.z >= t.rect.z0 && p.z < t.rect.z1);
    expect(near.flatMap((t) => t.extras).some((e) => e.kind === 'torii')).toBe(true);
    for (let y = 3; y < 18; y += 0.3) expect(chunks.collideChunks(near, new Vector3(p.x, y, p.z), 0.35), `at ${y} m`).toBeNull();
  });

  it('keeps its own best distance', () => {
    const kept = new Map([['paperplane.progress.v1', '{"best":900,"delivered":true}']]);
    globalThis.localStorage = { getItem: (k) => kept.get(k) ?? null, setItem: (k, q) => kept.set(k, q) };
    try {
      expect(storage.loadProgress()).toEqual({ best: 0, delivered: false });
      storage.saveRun({ distance: 120 });
      expect(kept.get('paperplane.progress.v1')).toBe('{"best":900,"delivered":true}');
      expect(storage.loadProgress().best).toBe(120);
    } finally { delete globalThis.localStorage; }
  });
});

describe('ring-stack roofs', () => {
  it('rise from the eave to the ridge and end there', () => {
    for (const f of [gable({ ha: 5, hb: 5, y: 6, rise: 3 }), irimoya({ ha: 9, hb: 6, y: 6, rise: 5 })]) {
      const R = f.rings, top = R[R.length - 1].y;
      expect(roofHeight(R, 0, R[0].b)).toBeCloseTo(R[0].y, 5);
      expect(roofHeight(R, 0, 0)).toBeCloseTo(top, 5);
      expect(roofHeight(R, 0, R[0].b + 0.1)).toBe(-Infinity);
      let last = -Infinity;
      for (let v = R[0].b; v >= 0; v -= 0.25) { const h = roofHeight(R, 0, v); expect(h).toBeGreaterThanOrEqual(last - 1e-9); last = h; }
    }
  });
});
