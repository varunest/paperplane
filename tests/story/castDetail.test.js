import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { readFileSync } from 'node:fs';
import { parseCast } from '../../src/story/cast/assets.js';
import { createModelDog, letterCues } from '../../src/story/cast/dog.js';
import {
  makeSoftMaterial, createThrower, createHer, createCleaner, createBird, createDog, createDuck,
  createHerSteps, createBirdSteps, createDogSteps, headR, headZ, strand,
} from '../../src/story/characters.js';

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

describe('the modelled dog', () => {
  const load = () => {
    const b = readFileSync(new URL('../../public/cast/dog.glb', import.meta.url));
    return parseCast('dog', b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  };
  const make = async () => createModelDog(await load(), { soft: makeSoftMaterial() });

  it('is within budget: finite, few draws, fur layers included', async () => {
    const d = await make();
    let draws = 0, tris = 0;
    d.root.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      draws++;
      tris += (o.geometry.index.count / 3) * (o.geometry.isInstancedBufferGeometry ? o.geometry.instanceCount : 1);
      for (const v of o.geometry.attributes.position.array) if (!Number.isFinite(v)) throw new Error('not finite');
    });
    expect(draws).toBeLessThanOrEqual(8);
    expect(tris).toBeLessThan(160000);
    d.dispose();
  });

  it('acts without a jump: no bone but a lid, an ear or the tag ever snaps', async () => {
    const d = await make(), last = {}, quick = /^(lid|ear|tag|tail|toes|paw|foot)/;
    for (let i = 0; i < 900; i++) {
      const t = i / 60;
      d.update(t, 1 / 60, letterCues(t, 2));
      for (const [n, b] of Object.entries(d.bones)) {
        for (const v of b.quaternion.toArray()) expect(Number.isFinite(v)).toBe(true);
        if (last[n]) expect(last[n].angleTo(b.quaternion) * 60, `${n} at ${t.toFixed(2)} s`).toBeLessThan(quick.test(n) ? 26 : 5);
        last[n] = b.quaternion.clone();
      }
    }
  });

  it('wakes for the letter, looks up before the end card, and goes back to sleep', async () => {
    const d = await make(), head = new THREE.Vector3();
    const y = (from, to) => { for (let t = from; t < to; t += 1 / 30) d.update(t, 1 / 30, letterCues(t, 2)); d.root.updateMatrixWorld(true); return d.bones.head.getWorldPosition(head).y; };
    const asleep = y(0, 2), up = y(2, 3.8), again = y(3.8, 9);
    expect(up).toBeGreaterThan(asleep + 0.1);
    expect(again).toBeCloseTo(asleep, 1);
    expect(letterCues(9, 2).lidR).toBe(0);
  });

  it('the shared asset survives one dog going', async () => {
    const asset = await load(), a = createModelDog(asset, { soft: makeSoftMaterial() });
    a.dispose();
    const b = createModelDog(asset, { soft: makeSoftMaterial() });
    b.root.traverse((o) => { if (o.isSkinnedMesh) expect(o.geometry.attributes.position.count).toBeGreaterThan(100); });
  });
});
