import { describe, it, expect, afterEach } from 'vitest';
import { Mesh, PerspectiveCamera } from 'three';
import { TileGeo, castLarge } from '../../src/world/tileGeo.js';
import { atmoEco } from '../../src/atmosphere/fog.js';

const finish = (P) => { const it = P.finish(); for (;;) { const r = it.next(); if (r.done) return r.value; } };
/** One upright triangle with a longest edge of about `size` at x, z. */
function tri(P, x, z, size) {
  const h = size * 0.7;
  P.v(x, 0, z, 0, 0, 1); P.v(x + h, 0, z, 0, 0, 1); P.v(x, h, z, 0, 0, 1);
}
const tris = (g) => g.attributes.position.count / 3;

describe('TileGeo: a tile sorted for the GPU', () => {
  it('keeps every triangle, split by block', () => {
    const P = new TileGeo({ x: 0, z: 0 });
    for (const [x, z] of [[-20, -20], [20, -20], [-20, 20], [20, 20], [22, 20]]) tri(P, x, z, 1);
    const parts = finish(P);
    expect(parts.length).toBe(4);
    expect(parts.reduce((n, p) => n + tris(p.geometry), 0)).toBe(5);
    for (const { geometry: g } of parts) {
      const a = g.attributes.position;
      for (let i = 0; i < a.count; i++) expect(g.boundingBox.min.x <= a.getX(i) && a.getX(i) <= g.boundingBox.max.x).toBe(true);
    }
  });

  it('puts large triangles first and tells each shadow map how many to draw', () => {
    const P = new TileGeo();
    for (const size of [0.05, 1, 0.2, 2, 0.06]) tri(P, 0, 0, size);
    const [{ geometry }] = finish(P);
    expect(geometry.userData.cast).toEqual({ far: 6, near: 9 });
    const a = geometry.attributes.position;
    const width = (t) => Math.abs(a.getX(t * 3 + 1) - a.getX(t * 3));
    expect(Math.min(width(0), width(1))).toBeGreaterThan(0.4);
    expect(Math.max(width(3), width(4))).toBeLessThan(0.12);
  });
});

describe('castLarge: a pass draws what it can resolve', () => {
  afterEach(() => { atmoEco.value.x = 0; });
  const setup = () => {
    const P = new TileGeo();
    for (const size of [1, 0.2, 0.05]) tri(P, 0, 0, size);
    const [{ geometry }] = finish(P);
    const m = new Mesh(geometry);
    castLarge(m);
    const drawn = (z) => {
      const cam = new PerspectiveCamera(60, 1, 0.1, 1000);
      cam.position.set(0, 0, z); cam.updateMatrixWorld();
      m.onBeforeRender(null, null, cam, geometry);
      const n = geometry.drawRange.count;
      m.onAfterRender(null, null, cam, geometry);
      return n;
    };
    const cast = (right) => {
      m.onBeforeShadow(null, m, null, { right }, geometry);
      const n = geometry.drawRange.count;
      m.onAfterShadow(null, m, null, { right }, geometry);
      return n;
    };
    return { geometry, drawn, cast };
  };
  it('everything up close, only the large ones far off, and always leaves the range open', () => {
    const { geometry, drawn, cast } = setup();
    expect(drawn(20)).toBe(Infinity);
    expect(drawn(110)).toBe(6);
    expect(drawn(300)).toBe(3);
    expect([cast(90), cast(340)]).toEqual([6, 3]);
    expect(geometry.drawRange.count).toBe(Infinity);
  });
  it('lets go of small things sooner at lower quality', () => {
    const { drawn, cast } = setup();
    atmoEco.value.x = 2;
    expect(drawn(60)).toBe(6);
    expect(drawn(100)).toBe(3);
    expect(drawn(20)).toBe(Infinity);
    expect(cast(90)).toBe(3);
  });
});
