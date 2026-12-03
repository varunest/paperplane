import { describe, it, expect } from 'vitest';
import {
  MAP, worldToMap, edgePlacement, createVisibility, extractArea, extractAreaSteps, inkTarget, needsRecut,
  headingFromVelocity, wrapAngle, nextCornerAhead, inkColors,
} from '../../src/ui/mapCore.js';
import { guideCorners } from '../../src/core/path.js';
import { PX, HS, blockRect } from '../../src/world/grid.js';
import { RIVER } from '../../src/world/districts.js';

const m = () => ({ x: 0, y: 0 });

describe('worldToMap (heading-up)', () => {
  it('puts the plane at the centre', () => {
    const o = worldToMap(10, -20, 10, -20, 1.2, 0.5, m());
    expect(o.x).toBeCloseTo(0); expect(o.y).toBeCloseTo(0);
  });
  it('heading 0 (-Z): ahead is up, +X is right', () => {
    const o = worldToMap(0, -100, 0, 0, 0, 0.5, m());
    expect(o.x).toBeCloseTo(0); expect(o.y).toBeCloseTo(-50);
    const r = worldToMap(40, 0, 0, 0, 0, 0.5, m());
    expect(r.x).toBeCloseTo(20); expect(r.y).toBeCloseTo(0);
  });
  it('heading +X (pi/2): +X is up and +Z is right', () => {
    const o = worldToMap(100, 0, 0, 0, Math.PI / 2, 1, m());
    expect(o.x).toBeCloseTo(0); expect(o.y).toBeCloseTo(-100);
    const r = worldToMap(0, 30, 0, 0, Math.PI / 2, 1, m());
    expect(r.x).toBeCloseTo(30); expect(r.y).toBeCloseTo(0);
  });
  it('whatever the heading, the point ahead is straight up', () => {
    for (const h of [-2.5, -1, 0.3, 2, 3.1]) {
      const o = worldToMap(5 + Math.sin(h) * 80, 7 - Math.cos(h) * 80, 5, 7, h, 1, m());
      expect(o.x).toBeCloseTo(0); expect(o.y).toBeCloseTo(-80);
    }
  });
  it('preserves distances (a rotation times the scale)', () => {
    const o = worldToMap(30, 40, 0, 0, 0.77, 2, m());
    expect(Math.hypot(o.x, o.y)).toBeCloseTo(100);
  });
  it('heading from velocity matches the path convention', () => {
    expect(headingFromVelocity({ x: 0, y: 0, z: -11 })).toBeCloseTo(0);
    expect(headingFromVelocity({ x: 9, y: 0, z: 0 })).toBeCloseTo(Math.PI / 2);
    expect(headingFromVelocity({ x: 0, y: 3, z: 0 }, 0.4)).toBe(0.4);
    expect(headingFromVelocity({ x: 0.5, y: -4, z: 0.5 }, 0.4)).toBe(0.4); // a stall: keep the heading
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
  });
});

describe('visibility', () => {
  const run = (v, secs, args) => { let o = 0; for (let t = 0; t < secs; t += 1 / 60) o = v.step(1 / 60, ...args); return o; };
  const calm = [1000, 0, 0];
  it('is quiet on course', () => {
    const v = createVisibility();
    expect(run(v, 3, calm)).toBeCloseTo(MAP.quiet);
  });
  for (const [name, args] of [
    ['corner near', [120, 0, 0]],
    ['off course', [1000, (75 * Math.PI) / 180, 0]],
    ['band edge', [1000, 0, -120]],
  ]) {
    it(`brightens within ~0.6 s when ${name}, then settles back after ~2 s`, () => {
      const v = createVisibility();
      run(v, 1, calm);
      expect(run(v, 0.3, args)).toBeLessThan(MAP.bright - 0.1);  // eases, no hard cut
      expect(run(v, 0.35, args)).toBeCloseTo(MAP.bright, 2);
      expect(run(v, 1.5, calm)).toBeCloseTo(MAP.bright, 2);       // holds while settling
      expect(run(v, 3, calm)).toBeCloseTo(MAP.quiet, 2);         // then quiet again
    });
  }
  it('does not brighten for small wobbles', () => {
    const v = createVisibility();
    expect(run(v, 2, [400, 0.6, 80])).toBeCloseTo(MAP.quiet);
  });
});

describe('her edge placement', () => {
  it('stays put when she is on the map', () => {
    const e = edgePlacement(20, -30, 80, 10, {});
    expect(e).toMatchObject({ x: 20, y: -30, inside: true });
  });
  it('rides the inset edge along the ray toward her', () => {
    const e = edgePlacement(0, -500, 80, 10, {});
    expect(e.inside).toBe(false);
    expect(e.x).toBeCloseTo(0); expect(e.y).toBeCloseTo(-70);
    expect(e.angle).toBeCloseTo(0); // straight up
    const d = edgePlacement(300, 150, 80, 10, {});
    expect(d.x).toBeCloseTo(70); expect(d.y).toBeCloseTo(35);
    expect(d.angle).toBeCloseTo(Math.atan2(300, -150));
    const l = edgePlacement(-200, 0, 80, 10, {});
    expect(l.x).toBeCloseTo(-70); expect(l.angle).toBeCloseTo(-Math.PI / 2);
  });
});

describe('ink geometry', () => {
  it('is deterministic for an area', () => {
    const a = extractArea(500, -700, 400), b = extractArea(500, -700, 400);
    expect(a.edges.length).toBeGreaterThan(100);
    expect(Array.from(a.edges)).toEqual(Array.from(b.edges));
    expect(a.parks).toEqual(b.parks);
    expect(a.bridges).toEqual(b.bridges);
  });
  it('outlines blocks along the street edges (a slight hand wobble only)', () => {
    const A = extractArea(0, -300, 200);
    const r = blockRect(1, 2);
    // some stroke runs along the block's west edge x = r.x0 = PX + HS
    let found = false;
    for (let e = 0; e < A.edges.length; e += 7) {
      const xs = [A.edges[e], A.edges[e + 2], A.edges[e + 4]];
      if (xs.every((x) => Math.abs(x - r.x0) < 1.5) && Math.abs(A.edges[e + 1] - A.edges[e + 5]) > 60) found = true;
    }
    expect(r.x0).toBe(PX + HS);
    expect(found).toBe(true);
  });
  it('finds the river, its bridges on every Z-street, and the park near the crossing', () => {
    const A = extractArea(7 * PX, RIVER.z, 300);
    expect(A.river).toBeTruthy();
    expect(A.bridges.length).toBeGreaterThan(4);
    for (const b of A.bridges) expect(b.x % PX).toBe(0);
    expect(A.parks.length).toBeGreaterThan(0);
  });
  it('the sliced cut gives the same area as the whole one, in many small steps', () => {
    const it = extractAreaSteps(600, -500, 420);
    let n = 0, r;
    while (!(r = it.next()).done) n++;
    expect(n).toBeGreaterThan(50);
    expect(Array.from(r.value.edges)).toEqual(Array.from(extractArea(600, -500, 420).edges));
  });
  it('cuts ahead of the plane and re-cuts only after drifting ~50 m', () => {
    const t = inkTarget(0, 0, 0, {});
    expect(t).toEqual({ x: 0, z: -60 });
    const e = inkTarget(100, -200, Math.PI / 2, {});
    expect(e).toEqual({ x: 160, z: -200 });
    expect(needsRecut(inkTarget(0, -30, 0, {}), { cx: 0, cz: -60 })).toBe(false);
    expect(needsRecut(inkTarget(0, -60, 0, {}), { cx: 0, cz: -60 })).toBe(true);
    expect(needsRecut({ x: 0, z: 0 }, { cx: NaN, cz: NaN })).toBe(true);
  });
  it('the cut always covers the view: the plane stays within reach of its centre', () => {
    // worst case: the look-ahead point just under the re-cut limit, the plane behind it
    expect(MAP.lookAhead + MAP.recut + MAP.viewReach).toBeLessThanOrEqual(MAP.cacheRadius);
    expect(MAP.viewReach).toBeGreaterThan((MAP.spanCorner / 2) * Math.SQRT2);
  });
});

describe('corners and colours', () => {
  it('measures the way to the next corner', () => {
    const c = guideCorners(3000)[0];
    expect(nextCornerAhead(c.s0 - 120)).toBeCloseTo(120);
    expect(nextCornerAhead(c.mid)).toBe(0);
  });
  it('ink shifts from sepia to indigo, paper cools', () => {
    const g = inkColors(0), b = inkColors(1);
    expect(g.ink[0]).toBeGreaterThan(g.ink[2]);   // warm
    expect(b.ink[2]).toBeGreaterThan(b.ink[0]);   // indigo
    expect(b.paper[2] - b.paper[0]).toBeGreaterThan(g.paper[2] - g.paper[0]);
  });
});

describe('the wind layer (R3: the air instead of a route)', async () => {
  const core = await import('../../src/ui/mapCore.js');
  const { selectWinds, windEmphasis, windDistance, polyLength, polyAt, WIND_MAP } = core;
  const { Vector3 } = await import('three');
  const { generateTile } = await import('../../src/world/tiles.js');
  const { tileOf } = await import('../../src/world/grid.js');
  const V = (x, z, y = 12) => new Vector3(x, y, z);
  const stream = (pts, strength = 1) => ({ type: 'stream', points: pts.map(([x, z]) => V(x, z)), radius: 8, strength });
  const thermal = (x, z, strength = 1.8) => ({ type: 'thermal', center: V(x, z, 0), radius: 9, top: 40, strength });

  it('the route line is gone: no routePoint in the map core', () => {
    expect(core.routePoint).toBeUndefined();
  });

  it('measures streams along their polylines (including a turned one)', () => {
    const P = stream([[0, 0], [0, -100], [40, -100]]).points;
    expect(polyLength(P)).toBeCloseTo(140);
    const o = polyAt(P, 120, {});
    expect(o.x).toBeCloseTo(20); expect(o.z).toBeCloseTo(-100);
    expect(o.dx).toBeCloseTo(1); expect(o.dz).toBeCloseTo(0);
    const s = polyAt(P, 30, {});
    expect(s.z).toBeCloseTo(-30); expect(s.dz).toBeCloseTo(-1);
    expect(windDistance(stream([[0, 0], [0, -100], [40, -100]]), 30, -80)).toBeCloseTo(20);
    expect(windDistance(thermal(3, 4), 0, 0)).toBeCloseTo(5);
  });

  it('shows only sources reaching into the view, fading with distance', () => {
    const span = 340;
    const near = thermal(10, -20), mid = thermal(0, -150), edge = thermal(0, -235), out = thermal(0, -400);
    const sideStream = stream([[-300, -10], [-300, -200]]);       // 300 m off to the side: out of view
    const longStream = stream([[0, 600], [0, -600]]);             // passes right under the plane
    const picks = [];
    const n = selectWinds([near, mid, edge, out, sideStream, longStream], 0, 0, span, picks);
    const got = new Map(picks.slice(0, n).map((p) => [p.w, p]));
    expect(got.has(out)).toBe(false);
    expect(got.has(sideStream)).toBe(false);
    expect(got.get(near).a).toBeCloseTo(1);
    expect(got.get(longStream).a).toBeCloseTo(1);
    expect(got.get(mid).a).toBeLessThan(got.get(near).a);
    expect(got.get(edge).a).toBeLessThan(got.get(mid).a);
    expect(got.get(edge).a).toBeGreaterThanOrEqual(WIND_MAP.faint - 1e-9);
  });

  it('emphasises strong sources, keeps the strongest when crowded, and reuses its records', () => {
    expect(windEmphasis(thermal(0, 0, 2.2))).toBe(1);
    expect(windEmphasis(thermal(0, 0, 1.0))).toBeLessThan(windEmphasis(thermal(0, 0, 1.8)));
    expect(windEmphasis({ type: 'downdraft', strength: 0.05 })).toBeGreaterThanOrEqual(0.35);
    const many = [];
    for (let k = 0; k < WIND_MAP.max + 20; k++) many.push(thermal((k % 10) * 8, -Math.floor(k / 10) * 8, 0.8));
    const strong = thermal(20, 20, 2.2);
    many.push(strong);
    // crowded with streams too: the overall budget holds, thermals within theirs
    for (let k = 0; k < 20; k++) many.push(stream([[k * 3 - 60, 50], [k * 3 - 60, -50]], 0.9));
    const picks = [];
    const n = selectWinds(many, 0, 0, 340, picks);
    expect(n).toBe(20 + WIND_MAP.maxThermals);
    const records = new Set(picks);
    selectWinds(many, 0, 0, 340, picks);
    for (const r of picks) expect(records.has(r)).toBe(true); // no new records once warm
    for (let k = 0; k < 40; k++) many.push(stream([[k * 3 - 60, 60], [k * 3 - 60, -60]], 1));
    expect(selectWinds(many, 0, 0, 340, [])).toBe(WIND_MAP.max);
    const shown = picks.slice(0, n);
    expect(shown.filter((p) => p.w.type === 'thermal').length).toBe(WIND_MAP.maxThermals);
    expect(shown[0].w).toBe(strong); // the most telling first
    // a roof's thermal yields to a street's of the same strength
    const roof = { ...thermal(5, 5, 1.6), kind: 'roof' }, street = { ...thermal(6, 6, 1.6), kind: 'street' };
    const p2 = [];
    selectWinds([roof, street], 0, 0, 340, p2);
    expect(p2[0].w).toBe(street);
    expect(selectWinds(null, 0, 0, 340, picks)).toBe(0);
  });

  it('around the window the real winds include the teaching thermal and street streams', () => {
    const winds = [];
    for (const [x, z] of [[0, 0], [0, -160], [160, -160], [-160, -160], [160, 0], [-160, 0]]) {
      const t = tileOf(x, z);
      winds.push(...generateTile(t.I, t.J).winds);
    }
    const picks = [];
    const n = selectWinds(winds, 0, -15.5, 340, picks);
    const types = new Set(picks.slice(0, n).map((p) => p.w.type));
    expect(types.has('thermal')).toBe(true);
    expect(types.has('stream')).toBe(true);
    expect(picks.slice(0, n).some((p) => p.w.kind === 'teach')).toBe(true);
    for (const p of picks.slice(0, n)) {
      expect(p.a).toBeGreaterThan(0); expect(p.a).toBeLessThanOrEqual(1);
      expect(p.e).toBeGreaterThan(0); expect(p.e).toBeLessThanOrEqual(1);
    }
  });

  it('has ink for the air that drifts from golden to blue hour', () => {
    const g = core.inkColors(0), b = core.inkColors(1);
    for (const k of ['wind', 'lift', 'sink']) { expect(g[k]).toHaveLength(3); expect(b[k]).not.toEqual(g[k]); }
    expect(g.lift[0]).toBeGreaterThan(g.lift[2]); // lift is warm
    expect(g.wind[2]).toBeGreaterThan(g.wind[0]); // the moving air is a cool ink
  });
});

describe('the map reads at every time of day (R3)', async () => {
  const { quietFor, mapOpacity, inkColors } = await import('../../src/ui/mapCore.js');
  it('the quiet sheet is as before by day and more opaque at blue hour; bright stays bright', () => {
    expect(quietFor(0)).toBeCloseTo(MAP.quiet);
    expect(quietFor(1)).toBeCloseTo(MAP.quietNight);
    expect(MAP.quietNight).toBeGreaterThanOrEqual(0.55);
    expect(mapOpacity(MAP.quiet, 0)).toBeCloseTo(MAP.quiet);
    expect(mapOpacity(MAP.quiet, 1)).toBeCloseTo(MAP.quietNight);
    for (const p of [0, 0.5, 1]) expect(mapOpacity(MAP.bright, p)).toBeCloseTo(MAP.bright);
    expect(mapOpacity((MAP.quiet + MAP.bright) / 2, 1)).toBeGreaterThan(MAP.quietNight);
  });
  it('the paper stays light at night and the air ink stays dark against it', () => {
    const b = inkColors(1);
    const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    expect(lum(b.paper)).toBeGreaterThan(220);
    expect(lum(b.paper) - lum(b.wind)).toBeGreaterThan(170);
    expect(lum(b.paper) - lum(b.lift)).toBeGreaterThan(90);
  });
});
