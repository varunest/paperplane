import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createStory } from '../../src/story/index.js';
import { fountainWater, FOUNTAIN_WATER, VIGNETTE_IDS } from '../../src/story/vignettes.js';

function makeWorld(fountains = []) {
  return {
    apartmentAnchor: () => ({ windowPos: new THREE.Vector3(0, 28, -0.15), facing: new THREE.Vector3(0, 0, -1), floorY: 26.36, sillY: 27.04 }),
    herAnchor: () => ({ benchPos: new THREE.Vector3(4, 0.45, -2000), bagPos: new THREE.Vector3(4, 0.65, -1999.45), facing: new THREE.Vector3(-1, 0, 0) }),
    groundHeight: () => 0,
    collide: () => null,
    chunks: () => [{ fountains }],
  };
}

function makeStory() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 3000);
  camera.position.set(1.5, 29, 1.85);
  const plane = new THREE.Group();
  plane.add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 1.05)));
  scene.add(plane);
  const modes = [];
  const flight = { plane, setCameraMode: (m) => modes.push(m) };
  const story = createStory(scene, camera, makeWorld(), flight);
  return { story, scene, camera, flight, modes };
}

/** Track how many times a promise settles (a promise can only settle once; we check it does). */
function watch(p) {
  const s = { settled: 0, value: undefined };
  p.then((v) => { s.settled++; s.value = v; });
  return s;
}
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('story: every play* promise resolves exactly once', () => {
  it('a second playLaunch settles the first with a handover pose', async () => {
    const { story } = makeStory();
    story.update(1 / 60, null);
    const a = watch(story.playLaunch({ skip: false }));
    story.update(1 / 60, null);
    const b = watch(story.playLaunch({ skip: true }));
    await flush();
    expect(a.settled).toBe(1);
    expect(a.value.position).toBeInstanceOf(THREE.Vector3);
    expect(a.value.velocity.length()).toBeCloseTo(11, 5);
    expect(b.settled).toBe(1);
  });

  it('launch -> vignette -> delivery -> launch each settle the previous one', async () => {
    const { story, flight, modes } = makeStory();
    const a = watch(story.playLaunch({ skip: false }));
    for (let i = 0; i < 30; i++) story.update(1 / 60, null);
    const b = watch(story.playVignette({ position: new THREE.Vector3(0, 0.2, -80), surface: 'street' }));
    await flush();
    expect(a.settled).toBe(1);
    expect(b.settled).toBe(0);
    story.update(1 / 60, null);
    flight.plane.position.set(4, 3, -1990);
    const c = watch(story.playDelivery());
    await flush();
    expect(b.settled).toBe(1);
    expect(c.settled).toBe(0);
    const d = watch(story.playLaunch({ skip: true }));
    await flush();
    expect(c.settled).toBe(1);
    expect(d.settled).toBe(1);
    expect(modes.every((m) => m === 'free')).toBe(true);
  });

  it('a launch that runs to the end resolves once', async () => {
    const { story } = makeStory();
    const a = watch(story.playLaunch({ skip: false }));
    for (let i = 0; i < 60 * 7; i++) story.update(1 / 60, null);
    await flush();
    expect(a.settled).toBe(1);
    story.playLaunch({ skip: true });
    await flush();
    expect(a.settled).toBe(1);
  });
});

describe('story: every vignette builds, plays and disposes', () => {
  for (const id of VIGNETTE_IDS) {
    it(id, async () => {
      const { story, flight } = makeStory();
      flight.plane.position.set(0, 3, -80);
      const surface = { dog: 'street', pigeon: 'roof', fountain: 'fountain', pond: 'pond', windowCleaner: 'balcony', cafeTable: 'cafe', tree: 'park' }[id];
      const done = watch(story.playVignette({ position: new THREE.Vector3(0, 0.2, -80), surface, id }));
      for (let i = 0; i < 60 * 6; i++) story.update(1 / 60, null);
      await flush();
      expect(done.settled).toBe(1);
      // this world has no trees: a tree landing there plays the pigeon instead (no conjured tree)
      expect(done.value).toBe(id === 'tree' ? 'pigeon' : id);
      const pos = flight.plane.position;
      for (const c of [pos.x, pos.y, pos.z]) expect(Number.isFinite(c)).toBe(true);
      story.playLaunch({ skip: true }); // settles and drops the vignette
    });
  }
});

describe('fountainWater', () => {
  const toCam = new THREE.Vector3(0, 0, 1);
  it('puts the letter on the basin water, between the falling sheet and the rim', () => {
    const f = { x: 10, z: 20, r: 4.2, y: 0.2 };
    const L = new THREE.Vector3(10.3, 0.5, 20);   // landed near the column
    const y = fountainWater(makeWorld([f]), L, toCam, 0.2, 'fountain');
    expect(y).toBeCloseTo(0.2 + FOUNTAIN_WATER, 6);
    const d = Math.hypot(L.x - f.x, L.z - f.z);
    expect(d).toBeGreaterThanOrEqual(1.6 - 1e-9);
    expect(d).toBeLessThanOrEqual(f.r - 0.9 + 1e-9);
  });
  it('falls back to ground + water height for a fountain the world does not list, and ground for rivers', () => {
    const L = new THREE.Vector3(0, 0, 0);
    expect(fountainWater(makeWorld([]), L, toCam, 0, 'fountain')).toBeCloseTo(FOUNTAIN_WATER, 6);
    expect(fountainWater(makeWorld([]), L, toCam, -0.6, 'water')).toBeCloseTo(-0.6, 6);
  });
});

describe('story: a vignette plans and builds over a few frames', () => {
  // a world with something drawn (a wall of facade and a crown) for the triangle soup
  function drawnWorld() {
    const w = makeWorld();
    const wall = new THREE.Mesh(new THREE.BoxGeometry(30, 12, 2).translate(0, 6, -86));
    wall.name = 'tile0_0-facades';
    const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(1.8, 2).translate(3, 4, -78));
    crown.name = 'tile0_0-props';
    for (const m of [wall, crown]) m.updateMatrixWorld();
    w.group = { children: [wall, crown] };
    return w;
  }
  function makeDrawnStory() {
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1.5, 0.1, 3000);
    camera.position.set(2, 4, -70);
    const plane = new THREE.Group();
    plane.add(new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.1, 1.05)));
    plane.position.set(0, 1, -80);
    scene.add(plane);
    const flight = { plane, setCameraMode: () => {} };
    return { story: createStory(scene, camera, drawnWorld(), flight), scene, camera };
  }
  const vignetteGroups = (scene) => scene.children.filter((o) => o.name.startsWith('vignette:'));

  it('holds the camera while it plans (no scene yet), then builds and plays', async () => {
    const { story, scene, camera } = makeDrawnStory();
    const at = camera.position.clone();
    const done = watch(story.playVignette({ position: new THREE.Vector3(0, 0.2, -80), surface: 'street', id: 'dog' }));
    story.update(1 / 60, null);
    expect(story.vignette.plan).toBe(null);            // still planning after one slice
    expect(camera.position.distanceTo(at)).toBeLessThan(1e-9);
    for (let i = 0; i < 120 && !(vignetteGroups(scene)[0]?.visible); i++) story.update(1 / 60, null);
    expect(story.vignette.plan).not.toBe(null);
    expect(story.vignette.stats.frames).toBeGreaterThan(1);
    expect(vignetteGroups(scene).length).toBe(1);
    for (let i = 0; i < 60 * 5; i++) story.update(1 / 60, null);
    await flush();
    expect(done.settled).toBe(1);
  });

  it('dropped half-way (planning or building), it settles once and leaves nothing behind', async () => {
    for (const frames of [1, 3, 6, 10, 16]) {
      const { story, scene } = makeDrawnStory();
      const done = watch(story.playVignette({ position: new THREE.Vector3(0, 0.2, -80), surface: 'street', id: 'pigeon' }));
      for (let i = 0; i < frames; i++) story.update(1 / 60, null);
      story.playLaunch({ skip: true });
      await flush();
      expect(done.settled).toBe(1);
      expect(vignetteGroups(scene).length).toBe(0);
    }
  });
});

describe('story: the people are built away from any frame that matters', () => {
  it('the thrower is there from load; she is built in background slices, hidden until whole', async () => {
    const { story, scene } = makeStory();
    expect(story.thrower).not.toBe(null);              // before the first frame
    expect(story.herScene).toBe(null);                 // not in one go at load
    let frames = 0;
    while (!story.herScene && frames < 600) {
      story.update(1 / 60, null);
      frames++;
      // while she is being built, nothing of her shows
      const her = scene.children.find((o) => o.name === 'her');
      if (!story.herScene && her) expect(her.visible).toBe(false);
    }
    expect(story.herScene).not.toBe(null);
    expect(frames).toBeGreaterThan(1);
    // far from her bench: drawn hidden; a delivery shows her
    expect(story.herScene.visible).toBe(false);
  });

  it('a delivery right after load finishes her build at once and plays', async () => {
    const { story, flight } = makeStory();
    flight.plane.position.set(4, 3, -1990);
    const d = watch(story.playDelivery());
    expect(story.herScene).not.toBe(null);
    expect(story.herScene.visible).toBe(true);
    for (let i = 0; i < 60 * 12; i++) story.update(1 / 60, null);
    await flush();
    expect(d.settled).toBe(1);
  });
});
