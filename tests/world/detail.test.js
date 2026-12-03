// G-Detail: rich facades. Optional building fields with defaults, LOD scaling,
// anchors for life, and build cost per building.
import { describe, it, expect } from 'vitest';
import { medianMs, TIMING_SLACK } from '../helpers/timing.js';
import { Geo } from '../../src/world/builder.js';
import { buildBuilding, buildBuildingSteps, detailSpec, MATERIALS, ROOF_KINDS } from '../../src/world/buildings.js';
import { createBreezeField } from '../../src/world/materials.js';
import { breezeAt } from '../../src/core/breeze.js';

// a front-row brick-ish residential block in the shape the layout emits
function block(over = {}) {
  const floors = over.floors ?? 6, floorH = 3.1;
  const top = floors * floorH + 0.6;
  return {
    cx: 0, cz: -20, ax: 0, az: -1, halfA: 9, halfB: 7, top, base: 0, floors, floorH,
    tiers: [{ halfA: 9, halfB: 7, offA: 0, offB: 0, y0: 0, y1: top }],
    style: 0, color: 0xd9a88a, seed: 4242, winW: 0.55, winH: 0.6,
    row: 1, side: 1, s: 20, obstacle: false, landmark: null,
    balconies: true, roof: { tank: false, antenna: false, ac: 2, solar: false, garden: false, seed: 7 },
    awning: null, collideInset: 0, bridge: false,
    ...over,
  };
}

function build(b) {
  const F = new Geo({ facade: true }), P = new Geo({ emit: true }), C = new Geo({ sway: true });
  buildBuilding(b, F, P, C);
  return { F, P, C, verts: F.count + P.count + C.count };
}

describe('detailSpec: optional fields with defaults', () => {
  it('derives every option deterministically when the layout gives none', () => {
    const a = detailSpec(block()), b = detailSpec(block());
    expect(a).toEqual(b);
    expect(MATERIALS).toContain(a.material);
    expect(ROOF_KINDS).toContain(a.roofKind);
    expect(typeof a.shopfront).toBe('boolean');
    expect(typeof a.fireEscape).toBe('boolean');
    expect(a.flowerBoxes).toBeGreaterThanOrEqual(0);
    expect(a.flowerBoxes).toBeLessThanOrEqual(1);
    expect(a.lod).toBe(0); // row 1
    expect(a.streetFaces).toEqual(['-b']); // side +1 faces -b (toward the path)
  });

  it('honours the layout fields when given, and ignores invalid ones', () => {
    const s = detailSpec(block({ material: 'stone', roofKind: 'chimneys', shopfront: true, fireEscape: true, flowerBoxes: 0.7, lod: 1 }));
    expect(s).toMatchObject({ material: 'stone', roofKind: 'chimneys', shopfront: true, fireEscape: true, flowerBoxes: 0.7, lod: 1 });
    const bad = detailSpec(block({ material: 'cheese', roofKind: 'trampoline', flowerBoxes: 4 }));
    expect(MATERIALS).toContain(bad.material);
    expect(ROOF_KINDS).toContain(bad.roofKind);
    expect(bad.flowerBoxes).toBe(1);
  });

  it('lod comes from b.lod, else from the row', () => {
    expect(detailSpec(block({ row: 2 })).lod).toBe(1);
    expect(detailSpec(block({ row: 3 })).lod).toBe(2);
    expect(detailSpec(block({ row: 3, lod: 0 })).lod).toBe(0);
  });

  it('glass towers are glass; the legacy roof flags pick the roof kind', () => {
    expect(detailSpec(block({ style: 2 })).material).toBe('glass');
    expect(detailSpec(block({ roof: { garden: true, seed: 1 } })).roofKind).toBe('garden');
    expect(detailSpec(block({ roof: { tank: true, seed: 1 } })).roofKind).toBe('tanks');
  });

  it('a spread of defaults over many seeds: every material, roof kind and both fire-escape answers occur', () => {
    const mats = new Set(), roofs = new Set(), fe = new Set();
    for (let seed = 1; seed < 400; seed++) {
      const s = detailSpec(block({ seed, style: seed % 7 === 0 ? 2 : 0 }));
      mats.add(s.material); roofs.add(s.roofKind); fe.add(s.fireEscape);
    }
    expect([...mats].sort()).toEqual([...MATERIALS].sort());
    for (const k of ['chimneys', 'skylights', 'plain']) expect(roofs.has(k)).toBe(true);
    expect(fe.size).toBe(2);
  });
});

describe('buildBuilding: detail scales with LOD', () => {
  it('keeps the signature and builds every option combination without throwing', () => {
    for (const roofKind of ROOF_KINDS) {
      for (const material of MATERIALS) {
        const g = build(block({ roofKind, material, shopfront: true, fireEscape: true, flowerBoxes: 1 }));
        expect(g.F.count).toBeGreaterThan(0);
        expect(g.P.count).toBeGreaterThan(0);
      }
    }
  });

  it('near is rich, mid is lighter, far is cheapest', () => {
    const opts = { roofKind: 'garden', shopfront: true, fireEscape: true, flowerBoxes: 0.5 };
    const n = build(block({ ...opts, lod: 0 })).verts;
    const m = build(block({ ...opts, lod: 1 })).verts;
    const f = build(block({ ...opts, lod: 2 })).verts;
    expect(n).toBeGreaterThan(m * 2);
    expect(m).toBeGreaterThan(f);
    // the far version is just walls, roof and coping
    expect(f).toBeLessThan(1000);
  });

  it('options add geometry where they should', () => {
    const plain = build(block({ shopfront: false, fireEscape: false, flowerBoxes: 0, balconies: false })).P.count;
    expect(build(block({ shopfront: false, fireEscape: true, flowerBoxes: 0, balconies: false })).P.count).toBeGreaterThan(plain + 500);
    expect(build(block({ shopfront: true, fireEscape: false, flowerBoxes: 0, balconies: false })).P.count).toBeGreaterThan(plain);
    expect(build(block({ shopfront: false, fireEscape: false, flowerBoxes: 1, balconies: false })).P.count).toBeGreaterThan(plain + 500);
  });

  it('encodes the wall material and shopfront bit in the facade style word (style thresholds intact)', () => {
    for (const [material, k] of [['stucco', 0], ['brick', 1], ['stone', 2]]) {
      const { F } = build(block({ material, shopfront: true }));
      const st = F.w[3];
      expect(Math.round(st)).toBe(0); // still PUNCHED to the shader (< 0.5)
      expect(Math.round((st - Math.floor(st)) * 20)).toBe(k * 2 + 1);
    }
  });

  it('records anchors for life: chimneys and perches', () => {
    const { P } = build(block({ roofKind: 'chimneys' }));
    const g = P.toGeometry();
    const A = g.userData.anchors;
    expect(A.chimneys.length).toBeGreaterThan(0);
    expect(A.perches.length).toBe(1);
    const [x, y, z] = A.chimneys[0];
    expect(y).toBeGreaterThan(block().top - 1);
    expect(Math.abs(x)).toBeLessThan(10);
    expect(Math.abs(z + 20)).toBeLessThan(10);
  });

  it('awning valances and garden plants sway (aSway created lazily on props)', () => {
    const { P } = build(block({ shopfront: true, awning: { color: 0xc8574a, stripes: true }, roofKind: 'garden' }));
    const g = P.toGeometry();
    const sw = g.getAttribute('aSway');
    expect(sw).toBeTruthy();
    expect(sw.count).toBe(g.getAttribute('position').count);
    let moving = 0;
    for (let i = 0; i < sw.count; i++) if (sw.getX(i) > 0) moving++;
    expect(moving).toBeGreaterThan(0);
    expect(moving).toBeLessThan(sw.count / 2);
  });

  it('buildBuildingSteps yields between phases and builds exactly what buildBuilding does', () => {
    const b = block({ roofKind: 'garden', shopfront: true, fireEscape: true, flowerBoxes: 0.5 });
    const a = build(b);
    const F = new Geo({ facade: true }), P = new Geo({ emit: true }), C = new Geo({ sway: true });
    let steps = 0;
    for (const _ of buildBuildingSteps(b, F, P, C)) steps++;
    expect(steps).toBeGreaterThanOrEqual(3);
    expect(F.count).toBe(a.F.count);
    expect(P.count).toBe(a.P.count);
    expect(Array.from(P.pos.view())).toEqual(Array.from(a.P.pos.view()));
  });

  it('a near building builds well inside the time-slice budget', () => {
    const b = block({ floors: 9, roofKind: 'garden', shopfront: true, fireEscape: true, flowerBoxes: 0.6 });
    let k = 0;
    const best = medianMs(() => build({ ...b, seed: 100 + (k++ % 9) }), { warm: 5, runs: 15 });
    // a maxed-out 9-floor building (every option on), whole. It is no longer one time
    // slice: buildBuildingSteps yields every couple of floors (per-step budget: detailFixes.test.js)
    expect(best).toBeLessThan(2.5 * TIMING_SLACK); // budget 2.5 ms (PERF_STRICT=1)
  });
});

describe('breeze field (shader lookup mirror)', () => {
  it('matches breezeAt on the grid nodes and interpolates between', () => {
    const f = createBreezeField();
    f.update(130, -470, 3.2);
    const o = f.origin;
    const out = {};
    const b = breezeAt(o.x + 2 * o.z, o.y + 3 * o.z, 3.2);
    f.sample(o.x + 2 * o.z, o.y + 3 * o.z, out);
    expect(out.x).toBeCloseTo(b.dir.x, 5);
    expect(out.z).toBeCloseTo(b.dir.z, 5);
    expect(out.strength).toBeCloseTo(b.strength, 5);
    // a fake field that varies linearly in x is reproduced exactly in between
    const lin = createBreezeField((x, z, t, o2) => { o2.dir.set(1, 0, 0); o2.strength = x * 0.001; o2.gust = 0; return o2; });
    lin.update(0, 0, 0);
    expect(lin.sample(17, 5).strength).toBeCloseTo(0.017, 5);
  });

  it('the grid snaps to its spacing, centred on the view', () => {
    const f = createBreezeField();
    f.update(10, 10, 0);
    const a = f.origin.clone();
    f.update(20, -5, 0);
    expect(f.origin.equals(a)).toBe(true);
  });
});
