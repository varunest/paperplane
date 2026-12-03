// G-Detail: street props. Every kind builds into the shared builders (so a
// tile's draw calls stay flat), placement is respected, unknown kinds are safe.
import { describe, it, expect } from 'vitest';
import { medianMs, TIMING_SLACK } from '../helpers/timing.js';
import { Geo } from '../../src/world/builder.js';
import { PoolGeo } from '../../src/world/props.js';
import { STREET_PROP_KINDS, STREET_PROP_INFO, buildStreetProp } from '../../src/world/streetProps.js';

const fresh = () => ({ P: new Geo({ emit: true }), C: new Geo({ sway: true }), pools: new PoolGeo() });
const verts = (g) => g.P.count + g.C.count + g.pools.pos.length / 3;

function bounds(P) {
  const a = P.pos.view();
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < a.length; i += 3) {
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], a[i + k]); hi[k] = Math.max(hi[k], a[i + k]); }
  }
  return { lo, hi, c: [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2] };
}

describe('streetProps', () => {
  it('exports the contract kinds', () => {
    for (const k of ['cafeSet', 'bike', 'bench', 'busStop', 'lamp', 'hydrant', 'planter', 'manhole', 'newsStand',
      'marketStall', 'puddle', 'boat', 'tramStop', 'mailbox', 'signpost']) {
      expect(STREET_PROP_KINDS).toContain(k);
      expect(STREET_PROP_INFO[k]).toBeTruthy();
    }
  });

  it('every kind builds geometry into the given builders, deterministically', () => {
    for (const kind of STREET_PROP_KINDS) {
      for (const variant of [0, 1, 2, 3]) {
        const a = fresh(), b = fresh();
        const pl = { x: 12, y: 0.12, z: -40, rotY: 0.7, variant };
        expect(buildStreetProp(kind, pl, a.P, a.C, a.pools)).toBe(true);
        buildStreetProp(kind, pl, b.P, b.C, b.pools);
        expect(verts(a)).toBeGreaterThan(0);
        expect(verts(a)).toBe(verts(b));
        expect(Array.from(a.P.pos.view())).toEqual(Array.from(b.P.pos.view()));
      }
    }
  });

  it('sits at the placement (position, height and footprint)', () => {
    for (const kind of STREET_PROP_KINDS) {
      const g = fresh();
      buildStreetProp(kind, { x: 100, y: 2, z: -300, rotY: 1.1, variant: 1 }, g.P, g.C, g.pools);
      const { lo, hi, c } = bounds(g.P);
      const info = STREET_PROP_INFO[kind];
      expect(Math.hypot(c[0] - 100, c[2] + 300)).toBeLessThan(info.radius + 0.5);
      expect(lo[1]).toBeGreaterThan(2 - 1.2); // a boat sits a little low in the water
      expect(hi[1]).toBeLessThan(2 + info.height + 0.6);
    }
  });

  it('rotY turns the prop about its placement', () => {
    const a = fresh(), b = fresh();
    buildStreetProp('bench', { x: 0, y: 0, z: 0, rotY: 0, variant: 0 }, a.P, a.C, a.pools);
    buildStreetProp('bench', { x: 0, y: 0, z: 0, rotY: Math.PI / 2, variant: 0 }, b.P, b.C, b.pools);
    const A = bounds(a.P), B = bounds(b.P);
    // the long side swaps axes
    expect(A.hi[0] - A.lo[0]).toBeCloseTo(B.hi[2] - B.lo[2], 1);
    expect(A.hi[2] - A.lo[2]).toBeCloseTo(B.hi[0] - B.lo[0], 1);
  });

  it('ignores unknown kinds safely', () => {
    const g = fresh();
    expect(buildStreetProp('spaceship', { x: 0, y: 0, z: 0, rotY: 0, variant: 0 }, g.P, g.C, g.pools)).toBe(false);
    expect(buildStreetProp(undefined, null, g.P, g.C, g.pools)).toBe(false);
    expect(verts(g)).toBe(0);
  });

  it('tolerates a partial placement (defaults) and missing cloth / pools builders', () => {
    const P = new Geo({ emit: true });
    for (const kind of STREET_PROP_KINDS) expect(buildStreetProp(kind, { x: 1, z: 2 }, P, null, null)).toBe(true);
    expect(P.count).toBeGreaterThan(0);
  });

  it('far placements (lod 2) are cheaper than near ones', () => {
    for (const kind of ['cafeSet', 'marketStall', 'busStop', 'lamp', 'bike']) {
      const n = fresh(), f = fresh();
      buildStreetProp(kind, { x: 0, y: 0, z: 0, rotY: 0, variant: 0 }, n.P, n.C, n.pools);
      buildStreetProp(kind, { x: 0, y: 0, z: 0, rotY: 0, variant: 0, lod: 2 }, f.P, f.C, f.pools);
      expect(verts(f)).toBeLessThan(verts(n));
    }
  });

  it('lamps cast a light pool; awnings, umbrellas-free cloth and flags use the cloth builder', () => {
    const g = fresh();
    buildStreetProp('lamp', { x: 0, y: 0, z: 0, rotY: 0, variant: 0 }, g.P, g.C, g.pools);
    expect(g.pools.isEmpty()).toBe(false);
    const m = fresh();
    buildStreetProp('marketStall', { x: 0, y: 0, z: 0, rotY: 0, variant: 0 }, m.P, m.C, m.pools);
    expect(m.C.count).toBeGreaterThan(0); // the canopy flutters
  });

  it('a whole tile of props builds inside the time-slice budget', () => {
    const placements = [];
    for (let i = 0; i < 60; i++) placements.push({ kind: STREET_PROP_KINDS[i % STREET_PROP_KINDS.length], x: i * 3, y: 0.12, z: (i % 5) * 4, rotY: i, variant: i });
    const ms = medianMs(() => {
      const h = fresh();
      for (const p of placements) buildStreetProp(p.kind, p, h.P, h.C, h.pools);
    });
    expect(ms).toBeLessThan(6 * TIMING_SLACK); // 60 props (budget 6 ms); the layout yields every 8
  });
});
