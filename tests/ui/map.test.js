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

describe('the way toward her follows the streets (M2)', async () => {
  const { routePoint } = await import('../../src/ui/mapCore.js');
  const { pathPoint, guideCorners } = await import('../../src/core/path.js');
  const { gridCell } = await import('../../src/world/grid.js');
  it('on straights it is the guide; on a corner it runs the two street legs via the intersection, never across a block', () => {
    const o = { x: 0, z: 0 };
    routePoint(100, o);
    const p = pathPoint(100);
    expect(o.x).toBeCloseTo(p.x); expect(o.z).toBeCloseTo(p.z);
    const corners = guideCorners(2000).filter((c) => c.s1 < 2000);
    expect(corners.length).toBeGreaterThanOrEqual(3);
    for (const c of corners) {
      // continuous at both ends of the arc
      routePoint(c.s0, o); const a = pathPoint(c.s0);
      expect(Math.hypot(o.x - a.x, o.z - a.z)).toBeLessThan(0.5);
      routePoint(c.s1 - 1e-6, o); const b = pathPoint(c.s1);
      expect(Math.hypot(o.x - b.x, o.z - b.z)).toBeLessThan(0.5);
      let arcInBlock = 0;
      for (let s = c.s0; s <= c.s1; s += 3) {
        routePoint(s, o);
        expect(gridCell(o.x, o.z).kind, `s ${s.toFixed(0)}`).not.toBe('block');
        const g = pathPoint(s);
        if (gridCell(g.x, g.z).kind === 'block') arcInBlock++;
      }
      expect(arcInBlock).toBeGreaterThan(0); // the arc itself does cut a block
    }
  });
});
