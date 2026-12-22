import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import {
  makeSoftMaterial, createThrower, createHer, createCleaner, createBird, createDog, createDuck,
  createHerSteps, createBirdSteps, createDogSteps, headR, headZ, strand,
} from '../../src/story/characters.js';
import { CAST, parseCast } from '../../src/story/cast/assets.js';
import { createModelBird } from '../../src/story/cast/bird.js';
import { createPigeonAct } from '../../src/story/cast/pigeonAct.js';

const owner = () => ({ geos: [] });
function stats(root) {
  let calls = 0, tris = 0, bad = 0;
  root.traverse((o) => {
    if (!o.isMesh) return;
    calls++;
    const g = o.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    for (const a of ['position', 'normal']) for (const v of g.attributes[a].array) if (!Number.isFinite(v)) bad++;
  });
  return { calls, tris, bad };
}

describe('cast: every character builds clean, within budget', () => {
  const m = makeSoftMaterial();
  const cast = {
    thrower: () => createThrower(), her: () => createHer(), cleaner: () => createCleaner(m),
    pigeon: () => createBird(m, owner()), robin: () => createBird(m, owner(), { robin: true }),
    dog: () => createDog(m, owner()), drake: () => createDuck(m, owner()), hen: () => createDuck(m, owner(), { hen: true }),
  };
  for (const [name, make] of Object.entries(cast)) {
    it(`${name}: finite geometry, few draw calls, a sane triangle count`, () => {
      const o = make();
      const s = stats(o.root);
      expect(s.bad).toBe(0);
      expect(s.calls).toBeGreaterThan(0);
      expect(s.calls).toBeLessThanOrEqual(12);
      expect(s.tris).toBeLessThan(110000);
    });
  }
});

describe('people: the face rig', () => {
  it('her rig keeps its API and gains lower lids, sleepy lids and a smile', () => {
    const h = createHer();
    for (const k of ['root', 'hips', 'chest', 'head', 'hairSway', 'eyes', 'lowerLids', 'arms', 'pose', 'look', 'update', 'toChest', 'dispose']) expect(h[k]).toBeDefined();
    expect(h.pose.lids).toBe(0);
    expect(h.pose.smile).toBe(0);
    h.pose.idle = 0;
    h.update(0.016);
    const open = h.eyes.rotation.x;
    h.pose.lids = 1;
    h.update(0.016);
    expect(h.eyes.rotation.x).toBeGreaterThan(open + 0.5);    // closed lids turn down over the eye
    h.pose.lids = 0; h.pose.smile = 1;
    h.update(0.016);
    expect(h.eyes.rotation.x).toBeGreaterThan(open);          // a smile narrows the eyes...
    expect(h.lowerLids.rotation.x).toBeLessThan(0);           // ...and lifts the lower lids
    h.dispose();
  });
  it('the head: a rounded skull, a face in front, deeper than wide at the back', () => {
    const front = headR(0, 0, 1), side = headR(1, 0, 0), top = headR(0, 1, 0), back = headR(0, 0, -1);
    for (const r of [front, side, top, back]) { expect(r).toBeGreaterThan(0.08); expect(r).toBeLessThan(0.14); }
    expect(top).toBeGreaterThan(side);
    // eye sockets are recessed relative to the cheeks
    expect(headZ(0.04, 0.12, true)).toBeLessThan(headZ(0.04, 0.12, false));
    expect(headZ(0, 0.13)).toBeGreaterThan(0.09);
  });
});

describe('strand: tapered locks, tufts, brows', () => {
  it('builds a closed, finite, tapered tube', () => {
    const g = strand([[0, 0, 0], [0.05, 0.02, 0], [0.1, 0, 0]], 0x884422, { w: [0.02, 0.004], th: [0.01, 0.002], seg: 8, radial: 6 });
    g.computeBoundingBox();
    expect(g.boundingBox.max.x).toBeGreaterThan(0.095);
    for (const v of g.attributes.position.array) expect(Number.isFinite(v)).toBe(true);
    for (let i = 0; i < g.index.count; i++) expect(g.index.array[i]).toBeLessThan(g.attributes.position.count);
    // the root ring is wider than the tip ring
    const p = g.attributes.position, ring = 7;
    const span = (row) => { let lo = 1, hi = -1; for (let j = 0; j < ring; j++) { const z = p.getZ(row * ring + j); lo = Math.min(lo, z); hi = Math.max(hi, z); } return hi - lo; };
    expect(span(0)).toBeGreaterThan(span(8) * 2);
  });
});

describe('animals', () => {
  const m = makeSoftMaterial();
  it('the pigeon keeps body/head/beakTip/wings for the walk, peck and flap', () => {
    const b = createBird(m, owner());
    expect(b.wings).toHaveLength(2);
    expect(b.beakTip.isObject3D).toBe(true);
    // folded wings sit on the body, tips tucked in toward the rump
    expect(Math.sign(b.wings[0].rotation.y)).toBe(-Math.sign(b.wings[0].position.z));
  });
  it('the dog keeps its animation hooks (the classic model)', () => {
    const d = createDog(m, owner());
    for (const k of ['root', 'body', 'head', 'ear', 'tail', 'tag']) expect(d[k]).toBeDefined();
  });
  it('the dog is the same dog every time (no random draws)', () => {
    const a = stats(createDog(m, owner()).root), b = stats(createDog(m, owner()).root);
    expect(a.tris).toBe(b.tris);
  });
});

describe('time-sliced builds', () => {
  const m = makeSoftMaterial();
  const count = (gen) => { let n = 0; for (;;) { const r = gen.next(); n++; if (r.done) return { n, value: r.value }; } };
  it('her scene is built in many small slices', () => {
    const { n, value } = count(createHerSteps());
    expect(n).toBeGreaterThan(16);
    expect(value.root.isObject3D).toBe(true);
  });
  it('the animals yield between their parts', () => {
    expect(count(createBirdSteps(m, owner())).n).toBeGreaterThan(3);
    expect(count(createDogSteps(m, owner())).n).toBeGreaterThan(0);
  });
});

describe('the modelled birds (public/cast)', () => {
  const load = (name) => {
    const b = readFileSync(new URL(`../../public/cast/${name}.glb`, import.meta.url));
    return parseCast(name, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  };
  for (const name of ['pigeon', 'robin']) {
    it(`${name}: finite geometry, six draw calls at most, under 45k triangles, under 800 KB with its textures`, async () => {
      const bird = createModelBird(await load(name), { soft: makeSoftMaterial(), robin: name === 'robin' });
      const s = stats(bird.root);
      expect(s.bad).toBe(0);
      expect(s.calls).toBeLessThanOrEqual(6);
      expect(s.tris).toBeLessThan(45000);
      const files = [`${name}.glb`, ...Object.values(CAST[name]).map(([f]) => f)];
      expect(files.reduce((n, f) => n + statSync(new URL(`../../public/cast/${f}`, import.meta.url)).size, 0)).toBeLessThan(800e3);
      bird.update(0.016);
      for (const b of Object.values(bird.bones)) expect(Number.isFinite(b.position.lengthSq() + b.quaternion.lengthSq())).toBe(true);
      bird.dispose();
    });
  }

  it('walking: a planted foot never slides, and the head waits in the air between its thrusts', async () => {
    const bird = createModelBird(await load('pigeon'), { soft: makeSoftMaterial() }), P = bird.pose, dt = 1 / 60;
    P.dir.set(0.8, 0, 0.6); P.step = 1; P.blink = 0;
    const last = [null, null];
    let steps = 0, still = 0, frames = 0, body = 0, head = null;
    for (let t = 0; t < 2; t += dt) {
      P.walk += 0.32 * dt;
      bird.update(dt);
      bird.feet.forEach((f, i) => {
        const at = f.planted ? bird.bones[`foot${f.n}`].position.clone() : null;
        if (at && last[i] && f.pitch === 0) expect(Math.hypot(at.x - last[i].x, at.z - last[i].z)).toBeLessThan(1e-4);
        if (at && !last[i]) steps++;
        last[i] = at;
      });
      const x = bird.bones.head.position.dot(P.dir);
      if (head != null) { frames++; if (Math.abs(x - head) < 0.32 * dt * 0.25) still++; }
      head = x; body = bird.bones.body.position.dot(P.dir);
    }
    expect(steps).toBeGreaterThan(4);
    expect(still / frames).toBeGreaterThan(0.3);
    expect(Math.abs(head - body)).toBeLessThan(0.2);
    bird.dispose();
  });

  it('the scene: his bill is at the letter when he takes it, the legs never come apart, and he leaves with it', async () => {
    const bird = createModelBird(await load('pigeon'), { soft: makeSoftMaterial() });
    const V = (x, y, z) => new THREE.Vector3(x, y, z), grip = V(0, 0.02, 0.03), end = V(3.5, 7.5, -5), tip = V(0, 0, 0);
    const act = createPigeonAct(bird, { to: V(-0.2, 0, 0), land: 1.1, letter: { rest: V(0.08, 0.012, 0.02), quat: new THREE.Quaternion(), grip }, flyEnd: end, eye: V(0.2, 0.4, 1.5) });
    const shank = [];
    let was = null, jump = 0;
    for (let t = 0; t < 7 && !act.gone; t += 1 / 60) {
      const held = act.held;
      act.step(t, 1 / 60);
      bird.beakTip.getWorldPosition(tip);
      if (act.held && !held) expect(tip.distanceTo(grip)).toBeLessThan(0.03);
      shank.push(bird.bones.shankR.position.distanceTo(bird.bones.footR.position));
      if (was) jump = Math.max(jump, was.distanceTo(act.letterAt));
      was = act.letterAt.clone();
      expect(act.letterAt.y).toBeGreaterThan(0.005);
    }
    expect(act.gone).toBe(true);
    expect(tip.distanceTo(end)).toBeLessThan(0.6);
    expect(Math.max(...shank) - Math.min(...shank)).toBeLessThan(0.002);
    expect(jump).toBeLessThan(0.16);      // no pops: at most ~10 m/s
    bird.dispose();
  });
});
