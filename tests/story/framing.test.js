import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { shotPosition, orbitAt, makeProbe, pickShot, settleSpots, composeLook, groundFill } from '../../src/story/framing.js';
import { planVignette, localToWorld, SHOTS, FOUNTAIN_GEO, fountainRadius, pondNear } from '../../src/story/vignetteFrame.js';
import { fountainCarving } from '../../src/story/vignettes.js';

// ---------------------------------------------------------------- a tiny fake world
// Colliders like the world's: axis-aligned boxes (solid buildings, soft skins)
// and spheres (tree canopies). collide() returns solids first, like the world.
function box(x0, y0, z0, x1, y1, z1, kind = 'solid', tag = 'building') {
  return { shape: 'box', kind, tag, x0, y0, z0, x1, y1, z1 };
}
function sphere(x, y, z, r, kind = 'soft', tag = 'tree') { return { shape: 'sphere', kind, tag, x, y, z, r }; }
function makeCollide(list) {
  return (p, r) => {
    let soft = null;
    for (const c of list) {
      let hit = null;
      if (c.shape === 'box') {
        const qx = Math.max(c.x0, Math.min(c.x1, p.x)), qy = Math.max(c.y0, Math.min(c.y1, p.y)), qz = Math.max(c.z0, Math.min(c.z1, p.z));
        const d = Math.hypot(p.x - qx, p.y - qy, p.z - qz);
        if (d <= r) {
          const n = d > 1e-9 ? new THREE.Vector3(p.x - qx, p.y - qy, p.z - qz).normalize() : new THREE.Vector3(0, 1, 0);
          hit = { kind: c.kind, tag: c.tag, normal: n, point: new THREE.Vector3(qx, qy, qz), src: { shape: 'box', y1: c.y1 } };
        }
      } else {
        const d = Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z);
        if (d <= c.r + r) hit = { kind: c.kind, tag: c.tag, normal: new THREE.Vector3(p.x - c.x, p.y - c.y, p.z - c.z).normalize(), point: new THREE.Vector3(c.x, c.y, c.z), src: c };
      }
      if (!hit) continue;
      if (hit.kind === 'solid') return hit;
      soft ??= hit;
    }
    return soft;
  };
}
function fakeWorld(list, { fountains = [], ground = 0 } = {}) {
  const collide = makeCollide(list);
  return { collide, groundHeight: () => ground, chunks: () => [{ fountains }] };
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const SHOT = { dist: 1.5, height: 0.45, sideK: 0.15 };

// ---------------------------------------------------------------- tests
describe('shotPosition / orbitAt', () => {
  it('places the camera back along dir, to the side by sideK and up by height (scaled)', () => {
    const p = shotPosition(V(1, 2, 3), V(0, 0, 1), { dist: 2, height: 0.5, sideK: 0.5, scale: 0.5 });
    // UP x (0,0,1) = (1,0,0)
    expect(p.x).toBeCloseTo(1 + 0.5, 9);
    expect(p.y).toBeCloseTo(2 + 0.25, 9);
    expect(p.z).toBeCloseTo(3 + 1, 9);
  });
  it('orbit eases toward its limit and never passes it', () => {
    expect(orbitAt(0, 0.3)).toBe(0);
    expect(orbitAt(5, 0)).toBe(0);
    let prev = 0;
    for (let t = 0.5; t < 200; t *= 1.6) {
      const o = orbitAt(t, 0.3);
      expect(o).toBeGreaterThanOrEqual(prev);
      expect(o).toBeLessThanOrEqual(0.3 + 1e-12);
      prev = o;
    }
    expect(prev).toBeGreaterThan(0.29);
  });
});

describe('pickShot: the candidate-camera selection', () => {
  const focus = V(0, 0.2, 0);

  it('keeps the camera we come from when the world is open (full size, room to orbit)', () => {
    const probe = makeProbe({ collide: () => null });
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe });
    expect(s.clear).toBe(true);
    expect(s.dir.distanceTo(V(0, 0, 1))).toBeLessThan(1e-9);
    expect(s.scale).toBe(1);
    expect(s.sweep).toBeGreaterThan(0.3);
  });

  it('steps around a tree canopy standing between the subject and the camera', () => {
    const canopy = sphere(0.2, 0.6, 1.0, 0.55);
    const probe = makeProbe({ collide: makeCollide([canopy]) });
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe });
    expect(s.clear).toBe(true);
    expect(s.dir.angleTo(V(0, 0, 1))).toBeGreaterThan(0.3);
    expect(Math.abs(s.dir.y)).toBeLessThan(1e-9);
    // its line to the subject really is open
    expect(probe.segmentFree(s.cam, s.focus, { r: 0.1, skipB: 0.25 })).toBe(1);
    // ...unless that is the tree the letter is in
    const own = makeProbe({ collide: makeCollide([canopy]), ignore: (h) => h.src === canopy });
    expect(pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe: own }).dir.distanceTo(V(0, 0, 1))).toBeLessThan(1e-9);
  });

  it('never puts the camera inside a building, and never looks through a wall', () => {
    // a building fills everything at z > 1 (the camera we come from would be inside it)
    const world = [box(-50, 0, 1.0, 50, 20, 30)];
    const probe = makeProbe({ collide: makeCollide(world) });
    const s = pickShot({ focus, prefer: V(0.3, 0, 1).normalize(), shot: SHOT, probe });
    expect(s.clear).toBe(true);
    expect(probe.occupied(s.cam, 0.25)).toBe(false);
    expect(s.cam.z).toBeLessThan(1.0);
    expect(probe.segmentFree(s.cam, s.focus, { r: 0.1 })).toBe(1);
  });

  it('pulls in (a tighter framing) in a narrow gap rather than look through the walls', () => {
    // a 1.6 m wide passage along z with walls either side; the shot's side offset
    // and a wide orbit would clip them at full size
    const world = [box(-50, 0, -50, -0.55, 20, 50), box(0.55, 0, -50, 50, 20, 50)];
    const probe = makeProbe({ collide: makeCollide(world) });
    const shot = { dist: 2.6, height: 0.6, sideK: 0.35 };
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot, probe, camRadius: 0.2 });
    expect(s.clear).toBe(true);
    expect(s.scale).toBeLessThan(1);
    expect(probe.occupied(s.cam, 0.2)).toBe(false);
  });

  it('prefers a view with depth behind the subject over staring into a wall', () => {
    // a wall 2.5 m behind the subject as seen from the camera we come from
    const world = [box(-60, 0, -40, 60, 20, -2.5)];
    const probe = makeProbe({ collide: makeCollide(world) });
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe });
    expect(s.clear).toBe(true);
    const view = s.focus.clone().sub(s.cam).setY(0).normalize();
    expect(probe.openness(s.focus.clone().setY(1.4), view, 40)).toBeGreaterThan(10);
  });

  it('turns to a three-quarter view of a wall it is given', () => {
    const probe = makeProbe({ collide: () => null });
    const n = V(0, 0, 1);
    const s = pickShot({ focus, prefer: n, shot: SHOT, probe, facing: n });
    const view = s.focus.clone().sub(s.cam).setY(0).normalize().negate();
    const ang = view.angleTo(n);
    expect(ang).toBeGreaterThan(0.3);
    expect(ang).toBeLessThan(1.0);
  });

  it('limits the orbit to what stays clear', () => {
    // a post just past where the orbit would carry the camera
    const s0 = shotPosition(focus, V(0, 0, 1), SHOT, new THREE.Vector3(), 0.3);
    const post = sphere(s0.x, s0.y, s0.z, 0.2, 'solid', 'pole');
    const probe = makeProbe({ collide: makeCollide([post]) });
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe, yaws: [0] });
    expect(s.clear).toBe(true);
    expect(s.sweep).toBeLessThan(0.3);
    for (let t = 0; t < 120; t += 0.5) {
      const c = shotPosition(s.focus, s.dir, { ...SHOT, scale: s.scale }, new THREE.Vector3(), orbitAt(t, s.sweep));
      expect(probe.occupied(c, 0.25)).toBe(false);
    }
  });

  it('when nothing is clear at its size, tries a tight and a high framing before giving up', () => {
    // a low ceiling of foliage over everything farther than 1 m from the subject
    const hedge = (p, r) => (Math.hypot(p.x, p.z) > 0.95 - r && p.y < 1.0 + r ? { kind: 'solid', tag: 'hedge', normal: V(0, 1, 0), point: p.clone() } : null);
    const probe = makeProbe({ collide: hedge });
    const s = pickShot({ focus, prefer: V(0, 0, 1), shot: SHOT, probe });
    expect(s.clear).toBe(true);
    expect(s.lift > 0 || s.scale < 0.66).toBe(true);
    expect(probe.occupied(s.cam, 0.25)).toBe(false);
  });

  it('falls back to the least obstructed camera when nothing is clear', () => {
    const probe = makeProbe({ collide: () => ({ kind: 'solid', normal: V(0, 1, 0), point: V(0, 0, 0) }) });
    const s = pickShot({ focus, prefer: V(1, 0, 0), shot: SHOT, probe });
    expect(s.clear).toBe(false);
    expect(Number.isFinite(s.cam.x)).toBe(true);
  });
});

describe('composition: the subject in the lower third, little asphalt', () => {
  const flat = () => makeProbe({ collide: makeCollide([]), groundAt: () => 0 });

  it('composeLook puts the subject at the asked screen height', () => {
    const cam = new THREE.Vector3(0.3, 0.6, 1.5), f = new THREE.Vector3(0, 0.15, 0);
    for (const frameY of [-1 / 3, -0.5, 0.25]) {
      const look = composeLook(cam, f, frameY, 60);
      const c = new THREE.PerspectiveCamera(60, 16 / 9, 0.05, 100);
      c.position.copy(cam); c.lookAt(look); c.updateMatrixWorld(); c.updateProjectionMatrix();
      const ndc = f.clone().project(c);
      expect(ndc.y).toBeCloseTo(frameY, 4);
      expect(Math.abs(ndc.x)).toBeLessThan(1e-6);
    }
    expect(composeLook(cam, f, 0, 60).equals(f)).toBe(true);
  });

  it('a subject on the street framed in the lower third has the view nearly level (less ground)', () => {
    const cam = new THREE.Vector3(0, SHOTS.pigeon.height + SHOTS.pigeon.focus[1], SHOTS.pigeon.dist);
    const f = new THREE.Vector3(0, SHOTS.pigeon.focus[1], 0);
    const look = composeLook(cam, f, SHOTS.pigeon.frameY, 60);
    const pitch = Math.atan2(look.y - cam.y, Math.hypot(look.x - cam.x, look.z - cam.z));
    expect(Math.abs(pitch)).toBeLessThan(THREE.MathUtils.degToRad(6)); // centred: 15.6 deg down
    const pr = flat();
    expect(groundFill(pr, cam, look, { near: 100 })).toBeLessThan(groundFill(pr, cam, f, { near: 100 }));
  });

  it('groundFill: half a level view is near ground; a wall in front hides it; looking down fills it', () => {
    const cam = new THREE.Vector3(0, 0.6, 0);
    const level = new THREE.Vector3(0, 0.6, -5), down = new THREE.Vector3(0, -1.6, -5);
    const pr = flat();
    expect(groundFill(pr, cam, level)).toBeCloseTo(0.5, 5);
    expect(groundFill(pr, cam, down)).toBeGreaterThan(0.8);
    const walled = makeProbe({ collide: makeCollide([box(-10, 0, -12, 10, 8, -1.5)]), groundAt: () => 0 });
    // the two lowest rows meet the ground (or the wall's foot) before 1.5 m; the rest the wall
    expect(groundFill(walled, cam, level)).toBeCloseTo(6 / 18, 5);
    // a curb-high step (a sidewalk) still counts as ground
    const curb = makeProbe({ collide: makeCollide([box(-10, 0, -12, 10, 0.15, -2)]), groundAt: () => 0 });
    expect(groundFill(curb, cam, level)).toBeCloseTo(0.5, 5);
  });

  it('pickShot charges groundW for the ground in the composed frame', () => {
    const base = { focus: new THREE.Vector3(0, 0.15, 0), prefer: new THREE.Vector3(0, 0, 1), shot: SHOTS.pigeon, yaws: [0], scales: [1] };
    const a = pickShot({ ...base, probe: flat() });
    const b = pickShot({ ...base, probe: flat(), groundW: 1.2 });
    expect(b.ground).toBeGreaterThan(0.3);
    expect(a.score - b.score).toBeCloseTo(1.2 * b.ground, 6);
  });
});

describe('makeProbe', () => {
  it('standing on a roof (above its floor, inside the parapet) is not "inside" the building', () => {
    const probe = makeProbe({ collide: makeCollide([box(-5, 0, -5, 5, 12, 5)]) });
    expect(probe.occupied(V(0, 11.8, 0), 0.2)).toBe(false);
    expect(probe.occupied(V(0, 9, 0), 0.2)).toBe(true);
  });
});

describe('settleSpots', () => {
  it('stays put when there is room, moves off a bench or a trunk when there is not', () => {
    const open = makeProbe({ collide: () => null });
    const a = settleSpots(V(3, 0.4, 3), open, { radius: 0.8, height: 0.8, floorFallback: () => 0 });
    expect(a[0].d).toBe(0);
    expect(a[0].y).toBe(0);
    const bench = box(2.4, 0, 2.6, 3.6, 0.9, 3.4, 'soft', 'bench');
    const probe = makeProbe({ collide: makeCollide([bench]) });
    const b = settleSpots(V(3, 0.4, 3), probe, { radius: 0.8, height: 0.8, floorFallback: () => 0 });
    expect(b.length).toBeGreaterThan(0);
    expect(b[0].d).toBeGreaterThan(0);
    for (const s of b) expect(probe.volumeClear(V(s.x, s.y, s.z), { radius: 0.8, y0: s.y + 0.06, y1: s.y + 0.8 })).toBe(true);
  });
});

describe('planVignette', () => {
  it('window cleaner: slides along the wall until the cradle clears a balcony, faces out of the wall', () => {
    const wall = box(-40, 0, -10, 40, 24, 0);                       // facade at z = 0, facing +z
    const balcony = box(-3, 3, 0, 0.8, 9, 1.2, 'soft', 'balcony');  // hangs in front of it
    const world = fakeWorld([wall, balcony]);
    const L = V(0, 6, 0.4);
    const plan = planVignette({ world }, 'windowCleaner', L, 'balcony', V(0, 0, 1), V(0.4, 0, 1));
    expect(plan.toCam.distanceTo(V(0, 0, 1))).toBeLessThan(1e-9);
    expect(plan.base.z).toBeCloseTo(0.04, 6);                       // stuck to the glass
    const c = plan.cleaner;
    // every point of the cradle (2.5 m wide, 0.2..1.06 off the wall) is clear
    for (let u = -1.25; u <= 1.25; u += 0.25) {
      for (let v = c.floor; v <= c.floor + 1.5; v += 0.25) {
        for (const w of [0.25, 0.6, 1.0]) {
          const p = V(plan.base.x + u + c.x, plan.base.y + v, plan.base.z + w + c.z);
          expect(world.collide(p, 0.05)).toBe(null);
        }
      }
    }
    // the camera is beside it, outside the wall, with a clear line past the cradle to the letter
    const cam = shotPosition(plan.focus, plan.toCam, plan.shot);
    expect(cam.z).toBeGreaterThan(0.5);
    expect(plan.clear).toBe(true);
    const probe = makeProbe({ collide: world.collide });
    expect(probe.occupied(cam, 0.3)).toBe(false);
    expect(probe.segmentFree(cam, plan.focus, { r: 0.1, skipB: 0.2 })).toBe(1);
  });

  it('dog: moves off a hydrant it landed on, and frames from a clear side', () => {
    const hydrant = box(-0.25, 0, -0.25, 0.25, 0.9, 0.25, 'solid', 'hydrant');
    const tree = sphere(0, 1.0, 1.3, 0.6);                          // low foliage toward the camera
    const world = fakeWorld([hydrant, tree]);
    const plan = planVignette({ world }, 'dog', V(0, 0.4, 0), 'street', null, V(0, 0, 1));
    expect(Math.hypot(plan.base.x, plan.base.z)).toBeGreaterThan(0.7);
    expect(plan.clear).toBe(true);
    const cam = shotPosition(plan.focus, plan.toCam, plan.shot);
    const probe = makeProbe({ collide: world.collide });
    expect(probe.segmentFree(cam, plan.focus, { r: 0.1, skipB: 0.25 })).toBe(1);
  });

  it('fountain: floats the letter on open water on the camera side, at the basin water level', () => {
    const f = { x: 10, z: -20, r: 4.2, y: 0.2 };
    const world = fakeWorld([], { fountains: [f], ground: 0.2 });
    const plan = planVignette({ world }, 'fountain', V(10.2, 0.6, -20.1), 'fountain', null, V(0, 0, 1));
    expect(plan.base.y).toBeCloseTo(0.2 + FOUNTAIN_GEO.water, 9);
    expect(Math.hypot(plan.base.x - f.x, plan.base.z - f.z)).toBeCloseTo(fountainRadius(f), 6);
    expect(plan.base.z).toBeGreaterThan(f.z);                       // on the side we look from
    expect(plan.fountain).toBe(f);
  });

  it('pond: the letter floats on the open water, framed from outside the trees and walls round it', () => {
    const pond = { type: 'pond', x: 40, z: -30, r: 6.5, water: 0.3 };
    // a ring of crowns round the kerb, and a wall right behind the side we come from
    const solids = [box(20, 0, -12, 60, 12, -9)];
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + 0.2;
      solids.push(sphere(pond.x + Math.cos(a) * 9, 3.2, pond.z + Math.sin(a) * 9, 2.6));
    }
    const collide = makeCollide(solids);
    const world = { collide, groundHeight: () => 0.2, chunks: () => [{ fountains: [], zones: [pond] }] };
    expect(pondNear(world, V(pond.x + 2, 0.3, pond.z))).toMatchObject({ x: pond.x, z: pond.z, r: pond.r, water: 0.3 });
    for (const [L, prefer] of [[V(41, 0.32, -29), V(0, 0, 1)], [V(46.2, 0.32, -30), V(1, 0, 0.2)], [V(38, 0.32, -34), V(-0.5, 0, -1)]]) {
      const plan = planVignette({ world }, 'pond', L, 'pond', null, prefer);
      expect(plan.id).toBe('pond');
      expect(plan.pond).toMatchObject({ x: pond.x, z: pond.z });
      expect(plan.base.y).toBeCloseTo(0.3, 9);
      expect(Math.hypot(plan.base.x - pond.x, plan.base.z - pond.z)).toBeLessThanOrEqual(pond.r - 1.0 + 1e-9);
      expect(plan.focus.distanceTo(localToWorld(plan.base, plan.toCam, SHOTS.pond.focus))).toBeLessThan(1e-9);
      const probe = makeProbe({ collide });
      const cam = shotPosition(plan.focus, plan.toCam, plan.shot);
      expect(plan.clear).toBe(true);
      expect(probe.occupied(cam, 0.25)).toBe(false);
      expect(probe.segmentFree(cam, plan.focus, { r: 0.1, skipB: 0.3 })).toBe(1);
      expect(cam.y).toBeGreaterThan(0.2 + 0.15);
    }
  });

  it('roof: the pigeon stays on the roof (not inside the building)', () => {
    const roof = box(-8, 0, -8, 8, 15, 8);
    const world = fakeWorld([roof]);
    const plan = planVignette({ world }, 'pigeon', V(1, 15.4, 1), 'roof', null, V(0, 0, 1));
    expect(plan.base.y).toBeGreaterThan(14.5);
    const cam = shotPosition(plan.focus, plan.toCam, plan.shot);
    expect(makeProbe({ collide: world.collide }).occupied(cam, 0.25)).toBe(false);
  });

  it('wall hit partway up a building: the pigeon scene is on the ground below, not in mid-air', () => {
    const wall = box(-8, 0, -20, 8, 15, -8); // front face at z = -8
    const world = fakeWorld([wall]);
    const L = V(0, 8, -7.6);                // hit the face 8 m up, head on
    for (const surface of ['balcony', 'roof']) {
      const plan = planVignette({ world }, 'pigeon', L, surface, V(0, 0, 1), V(0, 0, 1));
      expect(plan.base.y).toBeLessThan(0.5);
    }
  });

  it('a tree landing with no tree to catch the letter plays the pigeon (never a conjured tree)', () => {
    const world = fakeWorld([]);
    const plan = planVignette({ world }, 'tree', V(0, 3, 0), 'tree', null, V(0, 0, 1));
    expect(plan.worldTree).toBe(false);
    expect(plan.id).toBe('pigeon');
    expect(plan.base.y).toBeLessThan(0.5);
  });

  it('every scene shot puts its focus where localToWorld says', () => {
    const base = V(5, 0, 5), dir = V(1, 0, 0);
    const p = localToWorld(base, dir, [1, 2, 3]);
    // +x (right) = UP x dir = (0, 0, -1); +z = dir
    expect(p.x).toBeCloseTo(5 + 3, 9);
    expect(p.y).toBeCloseTo(2, 9);
    expect(p.z).toBeCloseTo(5 - 1, 9);
    // the same frame as the scenes' group: makeBasis(UP x dir, UP, dir)
    const side = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir);
    const q = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, new THREE.Vector3(0, 1, 0), dir));
    expect(new THREE.Vector3(1, 2, 3).applyQuaternion(q).add(base).distanceTo(p)).toBeLessThan(1e-9);
    // and a plan's focus is its scene's SHOTS focus in that frame
    const world = fakeWorld([]);
    for (const id of ['dog', 'pigeon', 'cafeTable']) {
      const plan = planVignette({ world }, id, V(0, 0, 0), 'street', null, V(0.3, 0, 1));
      expect(plan.focus.distanceTo(localToWorld(plan.base, plan.toCam, SHOTS[id].focus))).toBeLessThan(1e-9);
    }
  });
});

describe('fountain carving fits the world basin', () => {
  it('every carved piece touches the 18-sided wall or rim and stands proud of it by only a few cm', () => {
    const f = { x: 0, z: 0, r: 4.2, y: 0.2 };
    const G = FOUNTAIN_GEO;
    const N = G.seg;
    // signed distance outside an N-gon (vertices at angles 2 pi k / N) of vertex radius R
    const sd = (x, z, R) => {
      const ap = R * Math.cos(Math.PI / N);
      let m = -Infinity;
      for (let k = 0; k < N; k++) {
        const a = ((k + 0.5) / N) * Math.PI * 2;
        m = Math.max(m, x * Math.cos(a) + z * Math.sin(a) - ap);
      }
      return m;
    };
    const parts = fountainCarving(f);
    expect(parts.length).toBeGreaterThan(200);
    const info = parts.map((g) => {
      const p = g.attributes.position;
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i) - f.y;
        const R = y >= G.rimY0 ? f.r + G.rimOut : f.r + G.baseOut;
        const d = sd(p.getX(i), p.getZ(i), R);
        lo = Math.min(lo, d); hi = Math.max(hi, d);
      }
      g.computeBoundingBox();
      const bb = g.boundingBox.clone().expandByScalar(0.001);
      g.dispose();
      return { lo, hi, bb };
    });
    const onStone = info.filter((i) => i.lo < 0.004);   // touches (or sinks a little into) the stone
    expect(onStone.length).toBeGreaterThan(info.length * 0.8);
    for (const i of info) {
      expect(i.hi).toBeLessThan(0.085);                  // stands proud by a few cm at most
      // the rest is carved onto another piece (a knot on a shell, fluting on a pilaster)
      if (i.lo >= 0.004) expect(onStone.some((o) => o.bb.intersectsBox(i.bb))).toBe(true);
    }
  });
});
