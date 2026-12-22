import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { makeSoftMaterial } from '../../src/story/characters.js';
import { CAST, parseCast } from '../../src/story/cast/assets.js';
import { createModelBird } from '../../src/story/cast/bird.js';
import { createPigeonAct } from '../../src/story/cast/pigeonAct.js';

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
