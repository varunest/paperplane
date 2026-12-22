// Surface kinds: one lazily written vertex attribute, and ground that uses it.
import { describe, it, expect } from 'vitest';
import { Geo } from '../../src/world/builder.js';
import { SURF, AXIS } from '../../src/world/surf.js';
import { PoolGeo } from '../../src/world/props.js';
import { buildTileGround } from '../../src/world/ground.js';
import { buildStreetProp } from '../../src/world/streetProps.js';
import { generateTile } from '../../src/world/tiles.js';

const kindsOf = (g) => {
  const a = g.getAttribute('aSurf'), out = new Set();
  for (let i = 0; i < a.count; i++) out.add(a.getX(i));
  return out;
};

describe('surface kinds', () => {
  it('a builder that never names a surface carries no attribute', () => {
    const G = new Geo();
    G.abox(0, 0, 0, 1, 1, 1);
    expect(G.toGeometry().getAttribute('aSurf')).toBeUndefined();
  });

  it('vertices written before the first surf() are plain; the rest keep their kind and parameters', () => {
    const G = new Geo();
    G.abox(0, 0, 0, 1, 1, 1);
    const n = G.count;
    G.surf(SURF.WOOD, 200, 14, 255);
    for (let i = 0; i < 400; i++) G.abox(i, 0, 0, 1, 1, 1); // past a reallocation
    const m = G.count;
    G.surf(0).abox(0, 5, 0, 1, 1, 1);
    const a = G.toGeometry().getAttribute('aSurf');
    expect(a.count).toBe(G.count);
    for (const i of [0, n - 1, m, G.count - 1]) expect(a.getX(i)).toBe(SURF.PLAIN);
    for (const i of [n, Math.floor(m / 2), m - 1]) {
      expect([a.getX(i), a.getY(i), a.getZ(i), a.getW(i)]).toEqual([SURF.WOOD, 200, 14, 255]);
    }
  });

  it('the ground names its streets, sidewalks, paint, lawns and quays, and leaves the builder plain', () => {
    const seen = new Set();
    for (const [I, J] of [[0, 0], [2, 1], [3, 2]]) {
      const P = new Geo({ emit: true }), W = new Geo(), pools = new PoolGeo();
      buildTileGround(generateTile(I, J), P, W, pools, 0);
      expect(P.sf).toBe(0);
      const g = P.toGeometry();
      for (const k of kindsOf(g)) seen.add(k);
      for (const v of g.getAttribute('position').array) if (!Number.isFinite(v)) throw new Error('NaN in the ground');
    }
    for (const k of ['ASPHALT', 'WALK', 'SETTS', 'PAINT', 'LAWN', 'GRAVEL', 'STONE']) expect(seen.has(SURF[k]), k).toBe(true);
  });

  it('a puddle is a wetter patch of the road under it, dry at its rim', () => {
    const P = new Geo({ emit: true });
    P.surf(SURF.CLAY);
    buildStreetProp('puddle', { x: 3, z: 4, variant: 2, opts: { setts: true, axis: AXIS.X } }, P, null, null);
    const a = P.toGeometry().getAttribute('aSurf');
    const wet = [];
    for (let i = 0; i < a.count; i++) { expect(a.getX(i)).toBe(SURF.SETTS); wet.push(a.getZ(i)); }
    expect(Math.min(...wet)).toBe(0);
    expect(Math.max(...wet)).toBeGreaterThan(200);
    expect(P.sf & 255).toBe(SURF.CLAY); // the caller's surface is put back
  });
});
