import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createStory } from '../../src/story/index.js';
import { createFall, createFallCamera } from '../../src/story/fall.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const street = (over = {}) => ({ groundHeight: () => 0, collide: () => null, surfaceAt: () => 'street', ...over });
/** A wall filling z < -10. */
const walled = () => street({
  collide: (p, r) => (p.z - r < -10 ? { kind: 'solid', normal: V(0, 0, 1), point: V(p.x, p.y, -10) } : null),
});
const DT = 1 / 60;
function path(fall) {
  const out = [];
  for (let t = 0; t <= fall.duration + 0.2; t += DT) {
    const p = V(), q = new THREE.Quaternion();
    fall.sample(t, p, q);
    out.push({ p, q });
  }
  return out;
}
const speeds = (pts) => pts.slice(1).map((b, i) => b.p.distanceTo(pts[i].p) / DT);

describe('fall: the letter keeps its momentum after the contact', () => {
  const ground = { position: V(0, 0.12, 0), velocity: V(0, -1.5, -11), normal: V(0, 1, 0) };

  it('slides on along the street and slows down evenly, never stopping dead', () => {
    const fall = createFall(street(), ground);
    const v = speeds(path(fall));
    expect(v[0]).toBeGreaterThan(9);
    for (let i = 1; i < v.length; i++) expect(v[i - 1] - v[i]).toBeLessThan(1.0); // m/s per frame
    expect(v.at(-1)).toBeLessThan(0.05);
    expect(-fall.rest.z).toBeGreaterThan(4);
    expect(-fall.rest.z).toBeLessThan(14);
    expect(fall.duration).toBeLessThan(4);
  });

  it('never goes below the street and comes to rest level on it', () => {
    const pts = path(createFall(street(), { ...ground, velocity: V(3, -14, -12) }));
    for (const { p } of pts) expect(p.y).toBeGreaterThanOrEqual(0.12 - 1e-6);
    const up = V(0, 1, 0).applyQuaternion(pts.at(-1).q);
    expect(up.y).toBeGreaterThan(0.95);
    expect(pts.at(-1).p.y).toBeLessThan(0.2);
  });

  it('starts exactly in the attitude it was flying in, and never snaps', () => {
    const quaternion = new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.2, 0.4, 0.5, 'YXZ'));
    const pts = path(createFall(street(), { ...ground, quaternion }));
    expect(pts[0].q.angleTo(quaternion)).toBeLessThan(1e-6);
    for (let i = 1; i < pts.length; i++) expect(pts[i].q.angleTo(pts[i - 1].q)).toBeLessThan(0.12);
  });

  it('off a wall it rebounds and flutters down to the street in its own time', () => {
    const fall = createFall(walled(), { position: V(0, 14, -9.6), velocity: V(2, -1, -12), normal: V(0, 0, 1) });
    const pts = path(fall), v = speeds(pts);
    for (const { p } of pts) expect(p.z).toBeGreaterThan(-9.98);
    expect(Math.max(...v.slice(10))).toBeLessThan(8.5);
    expect(fall.rest.y).toBeLessThan(0.2);
    expect(fall.rest.z).toBeGreaterThan(-9.7);
    expect(fall.duration).toBeGreaterThan(1.5);
    expect(fall.duration).toBeLessThan(6);
  });

  it('clings by the glass for the window cleaner', () => {
    const at = V(0, 14, -9.6);
    const fall = createFall(walled(), { position: at, velocity: V(2, -1, -12), normal: V(0, 0, 1), cling: true });
    expect(fall.rest.distanceTo(at)).toBeLessThan(0.5);
  });

  it('does not slide off the roof it landed on', () => {
    const top = 20, edge = -3;
    const world = street({
      collide: (p, r) => (p.z > edge && p.y - r < top && p.y > top - 1 ? { kind: 'solid', normal: V(0, 1, 0), point: V(p.x, top, p.z) } : null),
      surfaceAt: (p) => (p.y > top - 1 ? 'roof' : 'street'),
    });
    const fall = createFall(world, { position: V(0, top + 0.4, 0), velocity: V(0, -1.5, -11), normal: V(0, 1, 0) });
    expect(fall.rest.y).toBeGreaterThan(top);
    expect(fall.rest.z).toBeGreaterThan(edge);
  });
});

describe('fall camera', () => {
  for (const [name, world, hit] of [
    ['a slide', street(), { position: V(0, 0.12, 0), velocity: V(0, -1.5, -11), normal: V(0, 1, 0) }],
    ['a wall', walled(), { position: V(0, 14, -9.6), velocity: V(0, -1, -12), normal: V(0, 0, 1) }],
  ]) {
    it(`${name}: carries its speed on and settles behind the letter without a jolt`, () => {
      const cam = new THREE.PerspectiveCamera();
      cam.position.copy(hit.position).add(V(0, 1.75, 5.3));
      cam.lookAt(hit.position.clone().add(V(0, 0.6, -5)));
      cam.updateMatrixWorld();
      const start = cam.position.clone();
      const fall = createFall(world, hit), rig = createFallCamera(cam, fall, hit.velocity, world);
      let prev = start, last = null;
      for (let t = 0; t < fall.duration + 2.5; t += DT) {
        rig.update(DT);
        const v = rig.pos.distanceTo(prev) / DT;
        if (last === null) expect(v).toBeGreaterThan(8);
        else expect(Math.abs(v - last)).toBeLessThan(2);
        last = v;
        prev = rig.pos.clone();
        expect(rig.pos.y).toBeGreaterThan(0.6);
      }
      expect(last).toBeLessThan(0.1);
      expect(rig.pos.distanceTo(rig.endPos)).toBeLessThan(0.3);
    });
  }
});

describe('a crash from contact to scene', () => {
  for (const id of ['dog', 'pigeon']) {
    it(`${id}: neither the plane nor the camera ever halts or jumps while the scene is planned and built`, () => {
      const world = street({
        apartmentAnchor: () => ({ windowPos: V(0, 28, -0.15), facing: V(0, 0, -1), floorY: 26.36, sillY: 27.04 }),
        herAnchor: () => ({ benchPos: V(4, 0.45, -2000), bagPos: V(4, 0.65, -1999.45), facing: V(-1, 0, 0) }),
        chunks: () => [],
      });
      const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 3000), plane = new THREE.Group();
      plane.add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 1.05)));
      scene.add(plane);
      const at = V(0, 0.12, -80), velocity = V(0, -1.5, -11);
      plane.position.copy(at);
      camera.position.copy(at).add(V(0, 1.75, 5.3));
      camera.lookAt(at.clone().add(V(0, 0.6, -5)));
      camera.rotateZ(0.12);
      camera.updateMatrixWorld();
      const story = createStory(scene, camera, world, { plane, setCameraMode: () => {} });
      story.playVignette({ position: at, surface: 'street', normal: V(0, 1, 0), velocity, id });
      const cam = camera.position.clone(), cq = camera.quaternion.clone(), pl = plane.position.clone();
      let cv = null, pv = null;
      for (let i = 0; i < 150; i++) {
        story.update(DT, null);
        const c = camera.position.distanceTo(cam) / DT, p = plane.position.distanceTo(pl) / DT;
        if (cv !== null) expect(Math.abs(c - cv)).toBeLessThan(1.5);
        if (pv !== null && i > 1) expect(Math.abs(p - pv)).toBeLessThan(1.5);
        expect(camera.quaternion.angleTo(cq)).toBeLessThan(0.05);
        cv = c; pv = p;
        cam.copy(camera.position); cq.copy(camera.quaternion); pl.copy(plane.position);
      }
      expect(story.vignette.building).toBe(false);
    });
  }
});
