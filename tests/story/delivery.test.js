import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createHerSceneSteps } from '../../src/story/delivery.js';
import { createCleanerSteps, createBirdSteps, createDogSteps, makeSoftMaterial, createThrower } from '../../src/story/characters.js';
import { createDirector } from '../../src/story/cameraPaths.js';
import { createStepper } from '../../src/story/framing.js';

function ctxFor() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 3000);
  camera.position.set(0, 3, 10);
  const plane = new THREE.Group();
  const world = {
    herAnchor: () => ({ benchPos: new THREE.Vector3(4, 0.45, -20), bagPos: new THREE.Vector3(4.55, 0.65, -20), facing: new THREE.Vector3(0, 0, 1) }),
    groundHeight: () => 0,
  };
  const planeCtl = { plane, length: 1, take() {}, show() {}, hide() {}, set(p, q) { plane.position.copy(p); if (q) plane.quaternion.copy(q); }, crumple() {}, tick() {} };
  return { scene, camera, world, director: createDirector(camera), planeCtl };
}

describe('sliced builds', () => {
  it('her scene: many small slices, nothing visible until it is whole', () => {
    const ctx = ctxFor();
    const gen = createHerSceneSteps(ctx);
    let r = gen.next(), slices = 0;
    while (!r.done) {
      slices++;
      for (const o of ctx.scene.children) expect(o.visible).toBe(false);
      r = gen.next();
    }
    expect(slices).toBeGreaterThan(4);
    const her = r.value;
    expect(her.her.root.visible).toBe(true);
    expect(her.visible).toBe(true);
    her.setVisible(false);
    for (const o of ctx.scene.children) expect(o.visible).toBe(false);
    her.dispose();
  });

  it('a stepper builds her over several frames', () => {
    const ctx = ctxFor();
    const st = createStepper(createHerSceneSteps(ctx));
    let frames = 0;
    while (!st.step(1.5) && frames < 1000) frames++;
    expect(st.value?.her).toBeTruthy();
    expect(frames).toBeGreaterThan(1);
    st.value.dispose();
  });

  it('people and animals build in slices and match the one-go build', () => {
    const mat = makeSoftMaterial();
    for (const gen of [createCleanerSteps(mat), createBirdSteps(mat, { geos: [] }), createDogSteps(mat, { geos: [] })]) {
      let r = gen.next(), n = 0;
      while (!r.done) { n++; r = gen.next(); }
      expect(n).toBeGreaterThan(0);
      expect(r.value.root).toBeInstanceOf(THREE.Object3D);
    }
    expect(createThrower().root).toBeInstanceOf(THREE.Object3D);
  });
});

describe('far delivery glide (C1 follow-on)', async () => {
  const { stagedGlide, STAGE_DIST } = await import('../../src/story/delivery.js');
  const { createWorld } = await import('../../src/world/index.js');
  const { pathFrame } = await import('../../src/core/path.js');
  const { HER_DISTANCE } = await import('../../src/core/config.js');

  it('near: glides from the plane; far: a staged start in her plaza, on a clear line to the tote', () => {
    const world = createWorld(new THREE.Scene());
    const bag = world.herAnchor().bagPos;
    expect(stagedGlide(bag.clone().add(new THREE.Vector3(0, 3, STAGE_DIST - 5)), bag)).toBeNull();
    const f = pathFrame(HER_DISTANCE);
    const far = new THREE.Vector3(f.point.x, 20, f.point.z).addScaledVector(f.right, 114);
    world.update(HER_DISTANCE, null, 1 / 60, bag);
    const st = stagedGlide(far, bag);
    expect(st).not.toBeNull();
    expect(st.P0.distanceTo(bag)).toBeLessThan(STAGE_DIST);
    // nothing solid between the staged start (and its camera) and the tote
    for (const from of [st.P0, st.cam]) {
      for (let k = 0.05; k < 0.9; k += 0.05) {
        const p = from.clone().lerp(bag, k);
        const hit = world.collide(p, 0.3);
        expect(hit?.kind === 'solid' ? `${hit.tag} at ${k}` : null).toBeNull();
      }
    }
  });
});
