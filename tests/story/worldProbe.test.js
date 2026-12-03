import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createTriangleSoup, triangleSoupSteps, createWorldProbe } from '../../src/story/worldProbe.js';
import { makeProbe, pickShot, createStepper, runSync, shotPosition, orbitAt } from '../../src/story/framing.js';
import { planVignette, driftLift } from '../../src/story/vignetteFrame.js';

// ---------------------------------------------------------------- a small synthetic world
// Drawn like the world's tiles: merged meshes in world space (identity
// transforms), faces wound to their outward normals. A box building, a
// sphere crown on a trunk, the ground, and a water disc that must not count.
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const BUILDING = { x0: -6, x1: 6, y0: 0, y1: 14, z0: -20, z1: -8 };     // front face at z = -8
const CROWN = { x: 7, y: 5, z: 3, r: 2.2 };
function meshes({ extra = [] } = {}) {
  const b = new THREE.BoxGeometry(12, 14, 12).translate(0, 7, -14);
  const crown = new THREE.IcosahedronGeometry(CROWN.r, 2).translate(CROWN.x, CROWN.y, CROWN.z);
  const ground = new THREE.PlaneGeometry(80, 80, 8, 8).rotateX(-Math.PI / 2);
  const water = new THREE.CircleGeometry(3, 16).rotateX(-Math.PI / 2).translate(-8, 0.4, 6);
  const named = (g, name) => { const m = new THREE.Mesh(g); m.name = name; m.updateMatrixWorld(); return m; };
  return [named(b, 'tile0_0-facades'), named(crown, 'tile0_0-props'), named(ground, 'tile0_0-ground'), named(water, 'tile0_0-water'), ...extra];
}
const ALL = meshes();

/** Brute force: the first hit fraction along a -> b over every triangle (double sided). */
function bruteSegment(list, a, b) {
  const dir = b.clone().sub(a);
  const len = dir.length();
  const ray = new THREE.Ray(a, dir.clone().normalize());
  const hit = new THREE.Vector3();
  let best = 1;
  for (const m of list) {
    if (/water/.test(m.name)) continue;
    const g = m.geometry, pos = g.attributes.position, idx = g.index;
    const n = idx ? idx.count : pos.count;
    const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
    for (let i = 0; i < n; i += 3) {
      const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
      A.fromBufferAttribute(pos, ia); B.fromBufferAttribute(pos, ib); C.fromBufferAttribute(pos, ic);
      if (ray.intersectTriangle(A, B, C, false, hit)) {
        const t = hit.distanceTo(a) / len;
        if (t <= 1 && t < best) best = t;
      }
    }
  }
  return best;
}
// a little deterministic random
let seed = 7;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// colliders like the world's for the same things (the building is solid, the crown soft)
function collide(p, r) {
  const B = BUILDING;
  const qx = Math.max(B.x0, Math.min(B.x1, p.x)), qy = Math.max(B.y0, Math.min(B.y1, p.y)), qz = Math.max(B.z0, Math.min(B.z1, p.z));
  const d = Math.hypot(p.x - qx, p.y - qy, p.z - qz);
  if (d <= r) {
    const n = d > 1e-9 ? V(p.x - qx, p.y - qy, p.z - qz).normalize() : V(0, 0, 1);
    return { kind: 'solid', tag: 'building', normal: n, point: V(qx, qy, qz), src: { shape: 'box', y1: B.y1 } };
  }
  const c = CROWN;
  const dc = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
  if (dc <= c.r + r) return { kind: 'soft', tag: 'tree', normal: V(p.x - c.x, p.y - c.y, p.z - c.z).normalize(), point: V(c.x, c.y, c.z), src: { shape: 'sphere', ...c } };
  return null;
}
const world = { group: { children: ALL }, collide, groundHeight: () => 0, chunks: () => [{ fountains: [] }] };

// ---------------------------------------------------------------- the soup itself
// the soups below cover x -11..11, z -15..7 (centre (0, 2, -4), R 11): queries stay inside
const C0 = V(0, 2, -4);
const inRegion = (p) => p.x > -10.9 && p.x < 10.9 && p.z > -14.9 && p.z < 6.9;
describe('triangle soup', () => {
  const soup = createTriangleSoup(ALL, C0, 11);

  it('gathers the nearby triangles and leaves water out', () => {
    expect(soup.count).toBeGreaterThan(100);
    // straight down onto the water disc: it is not there for the soup (the ground below is)
    expect(soup.segment(V(-8, 2, 6), V(-8, 0.2, 6))).toBe(1);
  });

  it('segment: the first hit along any segment matches a brute-force test (2D DDA over the grid, Möller–Trumbore)', () => {
    seed = 11;
    let hits = 0;
    for (let i = 0; i < 400; i++) {
      // segments of every length and direction, many starting right beside a face or on a cell edge
      const a = V(-10 + rnd() * 20, 0.05 + rnd() * 12, -10 + rnd() * 20);
      if (i % 4 === 0) { a.x = Math.round(a.x); a.z = Math.round(a.z) + 0.003; } // on (or a hair off) cell edges, not on a face
      if (i % 7 === 0) a.z = -8 + 0.01 + rnd() * 0.3;                          // just in front of the facade
      const b = a.clone().add(V(-6 + rnd() * 12, -4 + rnd() * 8, -6 + rnd() * 12).multiplyScalar(i % 3 ? 1 : 0.15));
      if (!inRegion(a) || !inRegion(b)) continue;
      const want = bruteSegment(ALL, a, b);
      const got = soup.segment(a, b);
      if (want < 1) hits++;
      expect(Math.abs(got - want)).toBeLessThan(1e-4);
    }
    expect(hits).toBeGreaterThan(60); // the test did cross things
  });

  it('segment: axis-aligned and single-cell segments (the DDA start and end cells)', () => {
    // a ray along -z into the facade from inside one cell, and one crossing cell edges along x only
    expect(soup.segment(V(0.5, 3, -7.6), V(0.5, 3, -8.6))).toBeCloseTo(0.4, 5);
    expect(soup.segment(V(-7.5, 3, -9), V(-5.5, 3, -9))).toBeCloseTo(0.75, 5);
    expect(soup.segment(V(5.5, 3, -9), V(7.5, 3, -9))).toBeCloseTo(0.25, 5);   // leaving through the side wall
    expect(soup.segment(V(0.5, 3, -7.9), V(0.5, 3, -7.95))).toBe(1);              // short, in front of it
    // the normal of the face hit
    const n = new THREE.Vector3();
    soup.segment(V(0.5, 3, -5), V(0.5, 3, -10), n);
    expect(Math.abs(n.z)).toBeCloseTo(1, 5);
  });

  it('inside: in the crown and in the building yes, in the open no (back-face votes)', () => {
    expect(soup.inside(V(CROWN.x, CROWN.y, CROWN.z))).toBe(true);
    expect(soup.inside(V(CROWN.x + 1, CROWN.y + 0.5, CROWN.z - 0.4))).toBe(true);
    expect(soup.inside(V(5, 12, -9))).toBe(true);                // in the building, near its walls (rays reach 3 m)
    expect(soup.inside(V(0, 2, 0))).toBe(false);
    expect(soup.inside(V(CROWN.x + CROWN.r + 0.6, CROWN.y, CROWN.z))).toBe(false);
    expect(soup.inside(V(0, 2, -7.7))).toBe(false); // right in front of the facade
  });

  it('box: a box crossing a surface yes; one in open air, or wholly inside a solid, no (triangle / AABB separating axes)', () => {
    expect(soup.box(V(-0.3, 2, -8.2), V(0.3, 2.6, -7.8))).toBe(true);           // straddles the facade
    expect(soup.box(V(-0.3, 2, -7.9), V(0.3, 2.6, -7.5))).toBe(false);          // 0.1 m in front of it
    expect(soup.box(V(-1, 3, -13), V(1, 5, -11))).toBe(false);                  // inside: no face crosses it
    expect(soup.box(V(CROWN.x + CROWN.r - 0.1, CROWN.y - 0.1, CROWN.z - 0.1), V(CROWN.x + CROWN.r + 0.1, CROWN.y + 0.1, CROWN.z + 0.1))).toBe(true);
    expect(soup.box(V(-2, 0.05, 2), V(2, 1, 4))).toBe(false);                   // just above the ground
    expect(soup.box(V(-2, -0.05, 2), V(2, 1, 4))).toBe(true);                   // through the ground
    // a thin box beside a slanted crown face: SAT on the edge axes, not only the bounds
    const near = V(CROWN.x, CROWN.y, CROWN.z).add(V(1, 1, 1).normalize().multiplyScalar(CROWN.r + 0.25));
    expect(soup.box(near.clone().subScalar(0.08), near.clone().addScalar(0.08))).toBe(false);
  });

  it('floor: the roof, the ground, and through a canopy from inside it; not a slope', () => {
    expect(soup.floor(0, -12, 20, -2)).toBeCloseTo(14, 5);                      // the roof
    expect(soup.floor(2, 2, 3, -2)).toBeCloseTo(0, 5);                          // the street
    // from inside the crown: its underside looks down (passed through), the ground is the floor
    expect(soup.floor(CROWN.x, CROWN.z, CROWN.y, -2)).toBeCloseTo(0, 5);
    // a ramp (normal y ~0.7): not a floor
    const ramp = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 4).translate(-3, 1, 3));
    ramp.name = 'ramp';
    const s2 = createTriangleSoup([ramp], V(-3, 1, 3), 5);
    expect(s2.floor(-3, 3, 4, -1)).toBe(null);
  });

  it('is built a slice at a time (the generator yields; the result is the same)', () => {
    const big = new THREE.Mesh(new THREE.IcosahedronGeometry(3, 12).translate(0, 4, 0));  // ~2,900 triangles
    big.name = 'big';
    const gen = triangleSoupSteps([big], V(0, 2, 0), 11);
    let r = gen.next(), yields = 0;
    while (!r.done) { yields++; r = gen.next(); }
    expect(yields).toBeGreaterThan(3);
    const sync = createTriangleSoup([big], V(0, 2, 0), 11);
    expect(r.value.count).toBe(sync.count);
    expect(r.value.segment(V(0, 4, 8), V(0, 4, -8))).toBeCloseTo(sync.segment(V(0, 4, 8), V(0, 4, -8)), 9);
  });
});

// ---------------------------------------------------------------- the probe's soup branches
describe('makeProbe with triangles', () => {
  const soup = createTriangleSoup(ALL, C0, 11);
  const withSoup = makeProbe({ collide, soup });
  const noSoup = makeProbe({ collide });

  it('with a soup only solids block a line; the drawn crown blocks it as triangles', () => {
    // a line through the crown: the soft collider counts only without triangles...
    const a = V(CROWN.x - 4, CROWN.y, CROWN.z), b = V(CROWN.x + 4, CROWN.y, CROWN.z);
    expect(noSoup.segmentFree(a, b)).toBeLessThan(1);
    // ...and with them the leaves themselves block it (at the drawn surface)
    expect(withSoup.segmentFree(a, b)).toBeCloseTo((4 - CROWN.r) / 8, 1);
    // a soft collider with nothing drawn there (a balcony skin, say) doesn't block with a soup
    const ghost = (p, r) => (Math.hypot(p.x, p.y - 3, p.z - 4) < 0.5 + r ? { kind: 'soft', tag: 'balcony', normal: V(0, 1, 0), point: p.clone() } : null);
    expect(makeProbe({ collide: ghost, soup }).segmentFree(V(-3, 3, 4), V(3, 3, 4))).toBe(1);
    expect(makeProbe({ collide: ghost }).segmentFree(V(-3, 3, 4), V(3, 3, 4))).toBeLessThan(1);
    // a solid collider always blocks
    expect(withSoup.segmentFree(V(0, 3, -4), V(0, 3, -16))).toBeLessThan(0.4);
  });

  it('thick lines catch a thin post just beside the line', () => {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 4, 8).translate(0.1, 2, 4));   // 7..13 cm off the line
    post.name = 'post';
    const s = createTriangleSoup([post], V(0, 1, 4), 6);
    const p = makeProbe({ collide: () => null, soup: s });
    expect(p.segmentFree(V(0, 1, 6), V(0, 1, 2))).toBe(1);
    expect(p.segmentFree(V(0, 1, 6), V(0, 1, 2), { thick: 0.1 })).toBeLessThan(1);
  });

  it('occupied: inside the crown (deep), touching a face, or in a solid', () => {
    expect(withSoup.occupied(V(CROWN.x, CROWN.y, CROWN.z), 0.25)).toBe(true);
    expect(withSoup.occupied(V(CROWN.x + CROWN.r, CROWN.y, CROWN.z), 0.25)).toBe(true);   // on its surface
    expect(withSoup.occupied(V(0, 3, -12), 0.25)).toBe(true);                             // a solid
    expect(withSoup.occupied(V(0, 3, 0), 0.25)).toBe(false);
    // the cheap check (no inside vote) still sees a face within reach
    expect(withSoup.occupied(V(CROWN.x + CROWN.r - 0.05, CROWN.y, CROWN.z), 0.25, false)).toBe(true);
  });

  it('volumeClear and openness see what is drawn', () => {
    expect(withSoup.volumeClear(V(0, 0, 2), { radius: 0.6, y0: 0.06, y1: 1 })).toBe(true);
    expect(withSoup.volumeClear(V(0, 0, -7.7), { radius: 0.6, y0: 0.06, y1: 1 })).toBe(false); // into the facade
    // looking toward the crown from 5 m off: the view closes at its leaves
    const open = withSoup.openness(V(CROWN.x - 5, CROWN.y, CROWN.z), V(1, 0, 0), 40);
    expect(open).toBeGreaterThan(2.3);
    expect(open).toBeLessThan(3.2);
    // a rooftop tank is a thing to keep out of even near its top (the roof rule is for buildings)
    const tank = (p, r) => (Math.abs(p.x) < 1 + r && Math.abs(p.z) < 1 + r && p.y > 14 - r && p.y < 17 + r
      ? { kind: 'solid', tag: 'tank', normal: V(0, 1, 0), point: p.clone(), src: { shape: 'box', y1: 17 } } : null);
    expect(makeProbe({ collide: tank }).occupied(V(0, 16.8, 0), 0.2)).toBe(true);
  });

  it('pickShot with triangles: steps round a drawn crown that has no blocking collider', () => {
    // the subject just behind the crown, as seen from the camera we come from
    const focus = V(CROWN.x, 1.2, CROWN.z - CROWN.r - 1.2);
    const prefer = V(0, 0, 1);
    const s = pickShot({ focus, prefer, shot: { dist: 4.5, height: 1.2, sideK: 0.1 }, probe: withSoup });
    expect(s.clear).toBe(true);
    expect(bruteSegment(ALL, s.cam, s.focus.clone().add(s.cam.clone().sub(s.focus).setLength(0.25)))).toBe(1);
    expect(soup.inside(s.cam)).toBe(false);
    expect(s.dir.angleTo(prefer)).toBeGreaterThan(0.2);
    // and every point of its orbit keeps the line open
    for (let t = 0; t < 60; t += 2) {
      const c = shotPosition(s.focus, s.dir, { dist: 4.5, height: 1.2, sideK: s.sideK, scale: s.scale }, new THREE.Vector3(), orbitAt(t, s.sweep));
      expect(withSoup.segmentFree(c, s.focus, { skipB: 0.25 })).toBe(1);
    }
  });
});

// ---------------------------------------------------------------- the move into the shot (I2)
describe('pickShot: the camera never sweeps through something on its way in', () => {
  const soup = createTriangleSoup(ALL, C0, 14);
  const probe = makeProbe({ collide, soup });
  const focus = V(-2, 0.3, -6);   // a scene just in front of the facade

  it('prefers a clear shot whose straight move from the camera now is open', () => {
    // the camera now is beside the crown: shots on the far side of the crown would fly through it
    const from = V(CROWN.x + 0.5, CROWN.y - 0.3, CROWN.z + 4);
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: { dist: 2, height: 0.6, sideK: 0.2 }, probe, from });
    expect(s.clear).toBe(true);
    expect(s.pathClear).toBe(true);
    expect(bruteSegment(ALL, from, s.cam)).toBe(1);
    expect(probe.segmentFree(from, s.cam, { r: 0.05 })).toBe(1);
  });

  it('says so when no clear shot can be reached in a straight line (the scene then cuts)', () => {
    // the camera now is inside the crown: every move out of it crosses its leaves
    const from = V(CROWN.x, CROWN.y, CROWN.z);
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: { dist: 2, height: 0.6, sideK: 0.2 }, probe, from });
    expect(s.clear).toBe(true);
    expect(s.pathClear).toBe(false);
  });
});

// ---------------------------------------------------------------- planning with the world probe
describe('planVignette on the drawn world', () => {
  it('world tree: the letter on the crown, the camera outside it with an open line, leaves off that line', () => {
    const L = V(CROWN.x - CROWN.r + 0.1, CROWN.y + 0.3, CROWN.z + 0.4);
    const ignore = (h) => h.tag === 'tree';
    const probe = createWorldProbe(world, L, { ignore });
    const plan = planVignette({ world, probe, from: V(CROWN.x - 8, 6, CROWN.z + 6) }, 'tree', L, 'tree', null, V(-1, 0, 0.6));
    expect(plan.worldTree).toBe(true);
    // the catch point is on the crown's surface
    expect(Math.abs(plan.base.distanceTo(V(CROWN.x, CROWN.y, CROWN.z)) - CROWN.r)).toBeLessThan(0.35);
    const cam = shotPosition(plan.focus, plan.toCam, plan.shot);
    expect(probe.soup.inside(cam)).toBe(false);
    expect(probe.segmentFree(cam, plan.focus, { skipB: 0.3 })).toBe(1);
    // the leaf dressing sits on the crown, and none of it on the line of sight (at any point of the orbit)
    expect(plan.dress.length).toBeGreaterThan(20);
    for (const k of [0, 0.5, 1]) {
      const c = shotPosition(plan.focus, plan.toCam, plan.shot, new THREE.Vector3(), plan.shot.sweep * k);
      const fw = plan.focus.clone().sub(c);
      const len = fw.length();
      fw.normalize();
      for (const d of plan.dress) {
        expect(Math.abs(d.p.distanceTo(V(CROWN.x, CROWN.y, CROWN.z)) - CROWN.r)).toBeLessThan(0.2);
        const w = d.p.clone().sub(c);
        const along = w.dot(fw);
        const off = Math.sqrt(Math.max(0, w.lengthSq() - along * along));
        if (along < len) expect(off).toBeGreaterThan(0.15);
      }
    }
  });

  it('ground scene: a moved letter hops over what it was moved off (driftLift)', () => {
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 0.5).translate(0, 0.4, 4));
    bench.name = 'bench';
    const soup = createTriangleSoup([bench], V(0, 0.5, 4), 6);
    const probe = makeProbe({ collide: () => null, soup });
    // across the bench at its height: it has to go over
    expect(driftLift(probe, V(0, 0.5, 3.2), V(0, 0.3, 4.9))).toBeGreaterThan(0.45);
    // in the open: the usual little hop
    expect(driftLift(probe, V(3, 0.5, 2), V(3.5, 0.3, 2.5))).toBe(0.45);
  });
});

// ---------------------------------------------------------------- time slicing
describe('createStepper', () => {
  it('runs a generator a slice per call within the budget, and returns its value', () => {
    let clock = 0;
    function* work() { for (let i = 0; i < 10; i++) { clock += 0.6; yield; } return 'done'; }
    const st = createStepper(work(), () => clock);
    expect(st.step(2)).toBe(false);
    // it stopped before a step like the last would pass 2 ms
    expect(st.worstMs).toBeLessThanOrEqual(2 + 1e-9);
    let frames = 1;
    while (!st.step(2)) frames++;
    expect(st.value).toBe('done');
    expect(frames).toBeGreaterThanOrEqual(3);
    expect(runSync(work())).toBe('done');
  });

  it('an exception ends it and is kept', () => {
    function* bad() { yield; throw new Error('nope'); }
    const st = createStepper(bad(), () => 0);
    while (!st.step(1));
    expect(st.error?.message).toBe('nope');
  });
});
