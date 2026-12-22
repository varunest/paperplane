// Short-of-her endings: a small, witty vignette where the letter lands.
// chooseVignette is pure (tested). The builders make small props at the
// landing spot only for the vignette's lifetime and dispose them afterwards.
import * as THREE from 'three';
import { castAsset } from './cast/assets.js';
import { createModelDog, letterCues } from './cast/dog.js';
import { captions } from '../content/captions.js';
import { directCleaner } from './cast/cleanerScene.js';
import {
  createBirdSteps, createDogSteps, createDuckSteps, createCleanerSteps, makeSoftMaterial, tintSoftMaterial,
  ell, limb, lathe, torus, box, cyl, makeMesh, merge, detail, paintFn, strand, D,
} from './characters.js';
import {
  smoother, easeInOutSine, easeInOutCubic, easeOutCubic, segment, bezier3, sampleTrack,
} from './cameraPaths.js';
import { shotPosition, orbitAt, composeLook, createStepper, runSync } from './framing.js';
import { planVignette, planVignetteSteps, ignoreFor, SHOTS, FOUNTAIN_GEO, fountainNear, fountainRadius } from './vignetteFrame.js';
import { createFallCamera } from './fall.js';
import { worldProbeSteps } from './worldProbe.js';
import { createModelBird } from './cast/bird.js';
import { createPigeonAct, BEATS } from './cast/pigeonAct.js';
import { createRobinAct } from './cast/robinAct.js';

/** One ripple, outer radius 1: a soft lit crest, the darker trough behind it, a faint second swell. RGBA vertex colours. */
function rippleGeo() {
  const N = 12, g = new THREE.RingGeometry(0.72, 1.0, 72, N).rotateX(-Math.PI / 2);
  const p = g.attributes.position, c = new Float32Array(p.count * 4);
  const bell = (x, m, w) => Math.exp(-(((x - m) / w) ** 2));
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i)), a = Math.atan2(p.getZ(i), p.getX(i));
    const uneven = 0.72 + 0.28 * Math.sin(a * 2 + 0.6) * Math.sin(a * 3 + 1.9); // brighter where it faces the light
    const crest = bell(r, 0.945, 0.024) * uneven + bell(r, 0.81, 0.03) * 0.35 * uneven, trough = bell(r, 0.88, 0.03) * 0.4;
    const k = crest / (crest + trough + 1e-4);
    c[i * 4] = c[i * 4 + 1] = c[i * 4 + 2] = k;
    c[i * 4 + 3] = Math.min(1, crest + trough) * Math.min(1, (1 - r) / 0.03, (r - 0.72) / 0.03);
  }
  for (let i = 3; i < c.length; i += 4) c[i] = Math.max(0, c[i]);
  g.setAttribute('color', new THREE.BufferAttribute(c, 4));
  return g;
}

export const VIGNETTE_IDS = ['dog', 'pigeon', 'fountain', 'pond', 'windowCleaner', 'cafeTable', 'tree'];

const OPTIONS = {
  street: ['dog', 'pigeon'],
  park: ['dog', 'pigeon'],          // the tree scene needs a real tree (see planOf)
  tree: ['tree'],
  water: ['fountain'],
  fountain: ['fountain'],
  pond: ['pond'],
  cafe: ['cafeTable'],
  balcony: ['windowCleaner', 'pigeon'],
  roof: ['pigeon'],                 // a cleaner needs a wall; roofs get the pigeon
};
const FALLBACK = ['pigeon', 'dog'];

/** Vignette ids that fit a surface (only ids that have captions). */
export function vignetteOptions(surface) {
  const list = (OPTIONS[surface] ?? FALLBACK).filter((id) => captions[id]?.length);
  return list.length ? list : Object.keys(captions).slice(0, 1);
}

/** Pick the vignette for a landing surface; deterministic for a given rand stream. */
export function chooseVignette(surface, rand = Math.random) {
  const list = vignetteOptions(surface);
  const r = typeof rand === 'function' ? rand() : 0;
  return list[Math.min(list.length - 1, Math.floor((Number.isFinite(r) ? r : 0) * list.length))];
}

// ------------------------------------------------------------------ runtime
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const FILL = 0.95;         // the soft fill on a sleeping dog, against the sky's own colour
const REST_LEN = 0.34;     // the letter's size (m) once it's a prop
export const VIGNETTE_RESOLVE = 3.8;
const ROBIN_SCALE = 0.66;  // the modelled robin, from the pigeon's scale to his own (a little over life)
const ROBIN_TWIG = 1 / ROBIN_SCALE;

/** Quaternion for a plane lying flat on a surface, nose along dir (horizontal). */
function flatQuat(dir, out = new THREE.Quaternion(), roll = 0) {
  out.setFromUnitVectors(FWD, new THREE.Vector3(dir.x, 0, dir.z).normalize());
  if (roll) out.multiply(new THREE.Quaternion().setFromAxisAngle(FWD, roll));
  return out;
}

/**
 * Falling-leaf drift from `from` to `to`: a quadratic arc (it hops up first if
 * it starts below the target) with a decaying sway and flutter, ending flat.
 * live(t, p, q), when given, is the letter still finishing its fall: the drift
 * then eases out of that motion instead of starting from a standstill, and only
 * hops as far as it has to go.
 */
function makeDrift(from, to, restQuat, side, dur, lift = 0.45, live = null) {
  const start = from.clone(), ctrl = new THREE.Vector3();
  const startQuat = new THREE.Quaternion();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), tmp = new THREE.Quaternion();
  const gap = Math.hypot(to.x - from.x, to.z - from.z), up = Math.max(0, to.y - from.y);
  const hop = live ? lift * Math.max(smoother(segment(gap, 0.4, 1.4)), smoother(segment(up, 0.02, 0.3)) * 0.7) : lift;
  const flutter = live ? 0.35 : 1;
  return {
    dur,
    captureStart(quat) { startQuat.copy(quat); },
    at(t) {
      if (live) live(t, start, startQuat);
      const u = segment(t, 0, dur);
      const e = live ? smoother(u) : easeInOutSine(u);
      ctrl.copy(start).lerp(to, 0.5);
      ctrl.y = live ? ctrl.y + Math.abs(to.y - from.y) / 2 + hop : Math.max(start.y, to.y) + hop;
      bezier3(start, ctrl, to, e, p);
      // up first, then across: over whatever it is about to lie on, not through it
      if (live && up > 0.1) p.y = start.y + (to.y - start.y) * smoother(u * 1.9) + hop * 4 * e * (1 - e) * 0.5;
      const fade = live ? 16 * u * u * (1 - u) * (1 - u) : 1 - u;
      p.addScaledVector(side, Math.sin(u * Math.PI * 2.2) * 0.35 * flutter * fade * Math.min(1, from.distanceTo(to) / 2));
      q.slerpQuaternions(startQuat, restQuat, smoother(u));
      tmp.setFromAxisAngle(FWD, Math.sin(u * Math.PI * 3) * 0.55 * flutter * fade);
      q.multiply(tmp);
      return { p, q, u };
    },
  };
}

/**
 * Plays one vignette. ctx: {scene, camera, world, director, planeCtl, palette()}
 * Returns {done: Promise<id>, update(dt), dispose(), focus, plan, finished}.
 *
 * The scene is planned first (vignetteFrame.js): a triangle soup of what is
 * drawn nearby, then the spot and the camera. That is spread over the first
 * frames, a couple of ms each (opts.budgetMs), while the camera holds where the
 * flight left it and turns gently to the letter; then the scene is built and
 * the camera moves into its shot (or, if the way there is blocked, dips to the
 * haze and cuts). opts.sync plans in the first update (tests).
 *
 * opts.fall (fall.js) is the letter still on its way: landing is then where it will
 * lie. It keeps moving, the camera with it, while the scene is planned; the scene's
 * clock starts below zero and reaches 0 as the letter settles, so nothing ever waits
 * for anything else. opts.velocity: the speed the camera was flying at.
 */
export function playVignetteScene(ctx, id, landing, surface, contactNormal = null, opts = {}) {
  const { camera, world, director, planeCtl } = ctx;
  const { budgetMs = 1.5, sync = false, fall = null, velocity = null } = opts;
  const L = landing.clone();
  const follow = fall ? createFallCamera(camera, fall, velocity ?? new THREE.Vector3(), world) : null;
  const from = follow ? follow.endPos.clone() : camera.position.clone(); // where the move into the shot starts
  const prefer = from.clone().sub(L).setY(0);
  let resolve;
  const done = new Promise((r) => { resolve = r; });
  let resolved = false, disposed = false;
  const settle = () => { if (!resolved) { resolved = true; resolve(id); } };

  let ignore = null;
  try { ignore = ignoreFor(world, L, surface); } catch { ignore = null; }
  function* planSteps() {
    const probe = yield* worldProbeSteps(world, L, { ignore, from });
    const p = yield* planVignetteSteps({ world, probe, from }, id, L, surface, contactNormal, prefer);
    // probing moved the world's streaming focus about: leave it at the landing
    try { world?.collide?.(L, 0.05); } catch { /* fine */ }
    // the heavy props are made ahead too (the fountain's carving: ~1,100 pieces)
    if (id === 'fountain' && p.fountain) p.prep = { carving: yield* carvingBatchesSteps(p.fountain) };
    return p;
  }
  let plan = null, built = null;
  const reg = { dispose: null };
  const stats = { frames: 0, totalMs: 0, planFrames: 0 };
  function* allSteps() {
    let p = null;
    try { p = yield* planSteps(); } catch (e) { console.warn('[story] vignette framing fell back:', e); }
    if (!p) p = planVignette({ world: null }, id, L, surface, contactNormal, prefer);
    plan = p;
    // the plan may swap the scene (a tree landing with no tree to catch the letter
    // becomes the pigeon): build, caption and report the scene it planned
    if (p.id && p.id !== id) id = p.id;
    // (stats: the planning frames apart from the building ones)
    Object.assign(stats, { planFrames: stepper.frames, planWorstMs: stepper.worstMs, planWorstStepMs: stepper.worstStepMs, planMs: stepper.totalMs });
    stepper.worstMs = 0; stepper.worstStepMs = 0;
    try {
      return yield* buildVignetteSceneSteps(ctx, id, p, L, settle, reg, fall, () => fallT);
    } catch (e) {
      // a builder failed: it cleaned up after itself; the promise still settles once
      console.warn('[story] vignette scene failed:', e);
      return null;
    }
  }
  const stepper = createStepper(allSteps());
  // hold: the camera stays where the flight left it, its look settling on the letter
  director.capture(Math.max(2, from.distanceTo(L)));
  planeCtl.take();
  let hold = 0;
  let fallT = -1; // s since the contact; the first update shows the contact itself
  const _fp = new THREE.Vector3(), _fq = new THREE.Quaternion();

  function update(dt, palette) {
    if (disposed) return;
    if (fall) {
      fallT = fallT < 0 ? 0 : fallT + dt;
      follow.update(dt);
      director.track(follow.pos, follow.look, follow.roll);
    }
    if (!built) {
      hold += dt;
      stepper.step(sync ? Infinity : budgetMs);
      Object.assign(stats, { frames: stepper.frames, buildWorstMs: stepper.worstMs, buildWorstStepMs: stepper.worstStepMs, totalMs: stepper.totalMs });
      if (fall) {
        director.track(follow.pos, follow.look, follow.roll); // (building the scene took its own capture)
        fall.sample(fallT, _fp, _fq);
        planeCtl.set(_fp, _fq);
        planeCtl.crumple?.(impactCrumple(fall, fallT));
        if (director.mine) director.blend(L, L, 0);
      } else if (director.mine) director.blend(L, L, 0, 0.55 * smoother(Math.min(1, hold / 1.1)));
      if (!stepper.done) return;
      built = stepper.value ?? null;
      if (!built) { disposed = true; settle(); return; }
      if (fall) return; // its first frame is the next one: this one has been posed
    }
    built.update(dt, palette);
  }

  function dispose() {
    disposed = true;
    if (built) built.dispose();
    else reg.dispose?.();
    settle();
  }

  return {
    id, done, update, dispose, stats,
    get plan() { return plan; },
    /** Still planning or building (its slices are running). */
    get building() { return !built && !disposed; },
    get focus() { return built ? built.focus : L; },
    get finished() { return resolved; },
  };
}

/** The nose gives when it meets a wall (0..1), hardly at all on a slide. */
const impactCrumple = (fall, t) => (fall.wall ? 0.22 : 0.08) * smoother(segment(t, 0, 0.14));
/** The scene takes the letter over this long (s) before it settles; sooner when it has to lift onto something. */
const TAKE_OVER = 0.55, TAKE_OVER_UP = 1.05;

/**
 * Builds the planned scene a piece at a time (a generator: the props and
 * people are made over a few frames, hidden until done), then returns its
 * {update, dispose, focus}. reg.dispose is set at once, so a scene dropped
 * half-built is cleaned up too. settle() resolves the vignette (once).
 */
function* buildVignetteSceneSteps(ctx, id, plan, L, settle, reg, fall = null, fallTime = null) {
  const { scene, camera, director, planeCtl } = ctx;
  reg.dispose = () => dispose();
  const owner = { geos: [] };
  const material = makeSoftMaterial();
  const extraMaterials = [];
  let stoneMat = null; // carving on world stone: lit as the stone is, without the key that lifts the characters
  const instanced = []; // InstancedMeshes: dispose() frees their instance buffers
  const group = new THREE.Group();
  group.name = `vignette:${id}`;
  group.visible = false;
  scene.add(group);

  // Frame: the plan (vignetteFrame.js) found a clear, level spot near the
  // landing and a camera whose line to the subject is open (no tree, lamp or
  // wall in the way), preferring the side we came from, depth behind the
  // subject and a three-quarter view. toCam is the scene's +Z: every scene is
  // laid out for its camera.
  const toCam = plan.toCam.clone().setY(0).normalize();
  const side = new THREE.Vector3().crossVectors(UP, toCam).normalize(); // camera's right
  const floorY = plan.floorY;
  const base = plan.base.clone();
  const fountainInfo = { f: plan.fountain };
  // Local frame: +X = side (screen right), +Z = toward the camera.
  group.position.copy(base);
  group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(side, UP, toCam));
  const local = (x, y, z) => new THREE.Vector3(x, y, z).applyQuaternion(group.quaternion).add(group.position);

  const shot = { focus: plan.focus.clone(), ...plan.shot };
  /** Point the camera at a spot in the scene's frame (the plan chose dist, height, side and orbit room). */
  const aim = (x, y, z) => shot.focus.copy(local(x, y, z));
  const startPlane = fall ? fall.rest.clone() : planeCtl.plane.position.clone();
  const startQuat = planeCtl.plane.quaternion.clone();
  // the letter's drift hops as high as the plan found clear
  let takeOver = TAKE_OVER;
  const makeDriftL = (a, b, q, sd, d) => {
    if (b.y - a.y > 0.1) takeOver = TAKE_OVER_UP;
    return makeDrift(a, b, q, sd, d, plan.driftLift ?? 0.45, fall ? (_, p, q2) => fall.sample(fallTime(), p, q2) : null);
  };
  let t = 0, clockSet = false;
  let disposed = false;
  const lookExtra = new THREE.Vector3();
  let lookExtraW = 0;
  const crumple = { k: 0, t0: 1, t1: 1.5 }; // the landed letter creases and slumps (0..1)
  const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _v = new THREE.Vector3();

  let cut = null;
  const scenes = { dog, pigeon, fountain, pond, windowCleaner, cafeTable, tree };
  let vg;
  try {
    vg = yield* (scenes[id] ?? pigeon)();
  } catch (e) {
    dispose();
    throw e;
  }
  // the main bodies ground themselves with a shadow (small parts are below the shadow map's resolution)
  group.traverse((o) => { if (o.isMesh && o.material === material && o.geometry.attributes.position.count > 2500) o.castShadow = true; });
  group.visible = true;
  director.capture(Math.max(2, camera.position.distanceTo(L)));
  planeCtl.take();
  // no open way from here to the shot: dip to the haze and cut instead of sweeping through
  cut = plan.pathClear === false ? createDip(scene) : null;

  // ------------------------------------------------------------ dog
  function* dog() {
    const asset = castAsset('dog');
    if (asset) return yield* modelDog(asset);
    const d = yield* createDogSteps(material, owner); // (his model did not load)
    yield;
    d.root.position.set(-0.12, 0, -0.05);
    d.root.rotation.y = 0.18;
    // his spot: a striped woven doormat, a water bowl and a well-loved tennis ball
    const mat = [
      detail(box([1.05, 0.012, 0.62], 0x9a7f58, [-0.08, 0.006, -0.03]), D.WEAVE, 0.9, 14, 8),
      detail(box([1.07, 0.013, 0.05], 0x6e4238, [-0.08, 0.007, 0.27]), D.WEAVE, 0.8, 14, 1),
      detail(box([1.07, 0.013, 0.05], 0x6e4238, [-0.08, 0.007, -0.33]), D.WEAVE, 0.8, 14, 1),
      lathe([[0, 0], [0.09, 0], [0.11, 0.05], [0.105, 0.055], [0.085, 0.012], [0, 0.012]], 0x9aa7b4, { pos: [0.55, 0, -0.32], seg: 24 }),
      cyl(0.088, 0.088, 0.004, 0x5d6a70, { pos: [0.55, 0.04, -0.32], seg: 24 }),
      ell([0.035, 0.035, 0.035], 0xb9bf4a, [0.5, 0.035, 0.24]),
      torus(0.034, 0.0035, 0xf4f1e6, { pos: [0.5, 0.035, 0.24], rot: [0.6, 0.3, 0], scale: [1, 0.6, 1] }),
    ];
    for (let i = 0; i < 10; i++) {   // the mat's fringe
      for (const z of [0.31, -0.37]) mat.push(limb([-0.58 + i * 0.11, 0.004, z], [-0.58 + i * 0.11 + 0.01, 0.003, z + Math.sign(z) * 0.035], 0.004, 0xd3b58c, 4));
    }
    group.add(makeMesh(mat, material, owner));
    yield;
    group.add(d.root);
    const restLocal = new THREE.Vector3(-0.14, 0.31, -0.05);
    const restQ = flatQuat(new THREE.Vector3(1, 0, 0.4).applyQuaternion(group.quaternion), new THREE.Quaternion(), 0.15);
    const tilt = new THREE.Quaternion().setFromAxisAngle(side, -0.12);
    restQ.premultiply(tilt);
    const drift = makeDriftL(startPlane, local(-0.14, 0.31, -0.05), restQ, side, dur(1.3));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.3, t0: drift.dur - 0.2, t1: drift.dur + 0.6 });
    aim(...SHOTS.dog.focus);
    const LIFT = [[0, 0], [2.1, 0], [2.5, -0.22], [3.3, -0.22], [3.9, 0]];
    const TURN = [[0, 0], [2.4, 0], [2.7, 0.25], [3.4, 0.25], [3.9, 0]];
    return (time) => {
      // slow sleepy breathing, a deeper sigh as he settles back
      const breathe = 1 + Math.sin(time * 2.2) * 0.035 + Math.max(0, Math.sin(segment(time, 2.4, 3.6) * Math.PI)) * 0.05;
      d.body.scale.set(1, breathe, 1 + (breathe - 1) * 0.5);
      // ear twitch when the letter lands, a second smaller one later; tail thumps; head lifts and settles
      const tw = segment(time, 1.55, 2.0), tw2 = segment(time, 4.3, 4.6);
      d.ear.rotation.x = Math.sin(tw * Math.PI * 4) * 0.35 * (1 - tw) + Math.sin(tw2 * Math.PI * 3) * 0.18 * (1 - tw2);
      d.ear.rotation.z = Math.sin(tw * Math.PI * 2) * 0.12 * (1 - tw);
      const tl = segment(time, 1.9, 3.0);
      d.tail.rotation.y = Math.sin(tl * Math.PI * 4) * 0.45 * Math.sin(tl * Math.PI);
      const lift = sampleTrack(LIFT, time);
      d.head.rotation.z = -lift + Math.sin(time * 2.2) * 0.012;
      d.head.rotation.y = sampleTrack(TURN, time);
      // one eye peeks when the letter lands; both open as he lifts his head, then droop shut again
      const peek = Math.sin(segment(time, 1.6, 2.0) * Math.PI) * 0.35;
      const awake = smoother(segment(time, 2.05, 2.4)) * (1 - smoother(segment(time, 3.7, 4.3)));
      d.lids?.set(Math.max(peek, awake * (1 - 0.15 * Math.sin(segment(time, 2.9, 3.05) * Math.PI))));
      // the tag swings when he lifts his head, and stirs with each breath
      const jingle = time > 2.1 ? Math.sin((time - 2.1) * 11) * 0.5 * Math.exp(-(time - 2.1) * 2.2) : 0;
      d.tag.rotation.z = jingle + Math.sin(time * 2.2) * 0.04 + lift * 0.6;
      d.tag.rotation.x = jingle * 0.4;
      if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); }
      else {
        _p.copy(restLocal); _p.y = restLocal.y * breathe;
        planeCtl.set(_p.applyQuaternion(group.quaternion).add(group.position), restQ, REST_LEN);
      }
    };
  }

  /** The terrier: asleep, chin on his paws, until a letter comes down on his back. */
  function* modelDog(asset) {
    const d = createModelDog(asset, { soft: material });
    owner.people = [d];
    d.root.position.set(-0.10, 0.014, -0.02);
    d.root.rotation.y = 0.16;
    d.root.scale.setScalar(1.04);
    yield;
    group.add(makeMesh(dogsCorner(), material, owner));
    group.add(d.root);
    yield;
    // the letter rides on the anchor on his back: find where that is, asleep
    group.updateMatrixWorld(true);
    d.update(0, 0, letterCues(0, 1e3));
    const settle = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(-0.10, 1, 0.20).normalize());
    const ride = flatQuat(new THREE.Vector3(1, 0, 0.45)).premultiply(settle);
    const at = new THREE.Vector3(), restQ = new THREE.Quaternion(), still = new THREE.Quaternion();
    const seat = () => {
      d.root.updateMatrixWorld(true);
      d.letterAnchor.getWorldPosition(at);
      d.letterAnchor.getWorldQuaternion(restQ).multiply(ride);
    };
    seat();
    still.copy(restQ);
    const drift = makeDriftL(startPlane, at.clone(), still, side, dur(1.3));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.3, t0: drift.dur - 0.05, t1: drift.dur + 0.6 });
    aim(...SHOTS.dog.focus);
    const dusk = new THREE.Color();
    return (time, dt, palette) => {
      // he lies in the street's shade with the bright sky behind him: a soft fill from
      // the camera's side, the colour of that sky, so his face reads (he and his things only)
      if (palette?.hemiSky) material.userData.key.add(dusk.copy(palette.hemiSky).lerp(palette.sunColor ?? palette.hemiSky, 0.15).multiplyScalar(FILL));
      d.update(time, dt, letterCues(time, drift.dur));
      seat();
      if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); } else {
        // it touches, gives, and lies still but for his breath
        const k = time - drift.dur;
        _p.copy(at).addScaledVector(UP, 0.010 * Math.sin(k * 15) * Math.exp(-k * 6));
        planeCtl.set(_p, restQ, REST_LEN);
      }
    };
  }

  /** His spot: a coir mat with a woven border, an enamel bowl of water, a well-loved ball. */
  function dogsCorner() {
    const parts = [];
    // the mat, its long edges and corners a little curled by use
    const mat = new THREE.PlaneGeometry(1.08, 0.62, 80, 46).rotateX(-Math.PI / 2);
    const p = mat.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i) / 0.54, z = p.getZ(i) / 0.31;
      p.setY(i, 0.012 + 0.012 * Math.max(0, x * x * x * x + z ** 6 * 0.4 - 0.75) + 0.0012 * Math.sin(x * 9 + z * 4));
    }
    mat.computeVertexNormals();
    mat.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.count * 3), 3));
    parts.push(detail(paintFn(mat, (x, y, z, c) => {
      c.set(0x75654c);
      const e = Math.max(Math.abs(x) - 0.46, Math.abs(z) - 0.23);
      if (e > 0 && e < 0.028) c.set(0x54342f);                                   // the border
      else if (e > -0.022 && e < -0.012) c.multiplyScalar(0.6);
      const worn = Math.exp(-((x / 0.3) ** 2) - ((z / 0.16) ** 2));
      // the shade he keeps under himself: trunk, forelegs, hind feet
      const lie = Math.max(Math.exp(-(((x + 0.16) / 0.27) ** 4) - ((z / 0.15) ** 4)), 0.8 * Math.exp(-(((x - 0.14) / 0.20) ** 4) - ((z / 0.125) ** 4)));
      c.multiplyScalar(1 - 0.62 * lie);
      c.multiplyScalar((0.9 + 0.1 * Math.sin(x * 160) * Math.sin(z * 150)) * (1 + 0.14 * worn));
    }), D.WEAVE, 1, 15, 9));
    parts.push(box([1.06, 0.007, 0.60], 0x4a3c2c, [0, 0.0045, 0]));
    for (let i = 0; i < 44; i++) {                                               // the fringe at its ends
      const z = -0.30 + i * 0.01395, w = Math.sin(i * 12.9) * 0.5;
      for (const s of [-1, 1]) parts.push(strand([[s * 0.535, 0.016, z], [s * 0.552, 0.010, z + w * 0.004], [s * (0.572 + w * 0.006), 0.004, z + w * 0.012]], 0x9a8a6c, { w: [0.005, 0.004], th: [0.004, 0.002], seg: 3, radial: 4 }));
    }
    for (const g of parts) g.translate(-0.02, 0, -0.01);
    // the bowl: cream enamel, a blue rim chipped by years of eager drinking
    const B = [0.40, 0, -0.42];
    parts.push(lathe([[0, 0.004], [0.058, 0.004], [0.066, 0], [0.074, 0.006], [0.088, 0.040], [0.0925, 0.0465]], 0xe9e2d2, { pos: B, seg: 40 }));
    parts.push(torus(0.0925, 0.0032, 0x2f4d70, { pos: [B[0], 0.0475, B[2]], rot: [Math.PI / 2, 0, 0], tseg: 44 }));
    parts.push(lathe([[0.0895, 0.0465], [0.084, 0.034], [0.080, 0.028]], 0xddd5c4, { pos: B, seg: 40 }));
    parts.push(cyl(0.083, 0.083, 0.001, 0x51616a, { pos: [B[0], 0.033, B[2]], seg: 40 }));
    // the ball: felt gone grey-green, its seam a single curve
    const C = [0.56, 0.0325, 0.06], seam = [];
    const ball = detail(ell([0.0325, 0.0325, 0.0325], 0x9ba04a, C, null, 28), D.FUR, 0.9, 5, 4);
    parts.push(paintFn(ball, (x, y, z, c) => c.multiplyScalar(0.82 + 0.2 * Math.sin(x * 210 + 1) * Math.sin(y * 170 + z * 130))));
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2, k = 0.44 * Math.sin(2 * a);
      const v = new THREE.Vector3(Math.cos(a) * Math.cos(k), Math.sin(k) * 1.6, Math.sin(a) * Math.cos(k)).normalize().multiplyScalar(0.0325).applyEuler(new THREE.Euler(0.7, 0.5, 0.3));
      seam.push([C[0] + v.x, C[1] + v.y, C[2] + v.z]);
    }
    parts.push(strand(seam, 0xd8d3bf, { w: [0.0032, 0.0032], th: [0.0014, 0.0014], seg: 80, radial: 5, up: (q) => new THREE.Vector3(q.x - C[0], q.y - C[1], q.z - C[2]) }));
    return parts;
  }

  // ------------------------------------------------------------ pigeon
  function* pigeon(robin = false) {
    yield;
    const cast = robin ? null : castAsset('pigeon');
    const b = cast ? createModelBird(cast, { soft: material }) : yield* createBirdSteps(material, owner, { robin });
    if (cast) (owner.people ??= []).push(b);
    yield;
    const stage = new THREE.Group(); // the modelled bird plays a little over life size: he has a whole street to hold
    if (cast) stage.scale.setScalar(1.2);
    stage.add(b.root);
    group.add(stage);
    // a few crumbs he was already working on
    const crumbs = [];
    for (let i = 0; i < 9; i++) {
      const a = i * 2.4, r = 0.12 + (i % 4) * 0.07;
      crumbs.push(ell([0.012 + (i % 3) * 0.004, 0.007, 0.01], i % 3 ? 0xe2c08a : 0xc99a5a, [-0.25 + Math.cos(a) * r, 0.005, Math.sin(a) * r * 0.7], [0, a, 0], 6));
    }
    group.add(makeMesh(crumbs, material, owner));
    yield;
    const rest = new THREE.Vector3(0.08, 0.012, 0.02);
    const restQ = flatQuat(new THREE.Vector3(0.3, 0, 1).applyQuaternion(group.quaternion), new THREE.Quaternion());
    const restW = local(rest.x, rest.y, rest.z);
    const drift = makeDriftL(startPlane, restW, restQ, side, dur(1.1));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.35, t0: 2.6, t1: 3.1 });
    const walkFrom = new THREE.Vector3(-0.85, 0, -0.18), walkTo = new THREE.Vector3(-0.2, 0, 0);
    aim(...SHOTS.pigeon.focus);
    // off through open air (the plan checked the way out for walls and boughs)
    const flyEnd = new THREE.Vector3(...(plan.flyEnd ?? [3.5, 7.5, -5]));
    if (cast) return pigeonActing(b, drift, rest, restQ, flyEnd);
    const flyCtrl = new THREE.Vector3(Math.sign(flyEnd.x || 1) * 0.4, 1.2, Math.sign(flyEnd.z || -1) * 0.4);
    const beakW = new THREE.Vector3();
    const flyDir = side.clone().multiplyScalar(flyEnd.x).addScaledVector(toCam, flyEnd.z).setY(0).normalize();
    const carriedQ = new THREE.Quaternion().setFromUnitVectors(FWD, flyDir.addScaledVector(UP, -0.45).normalize());
    const STEPS = 10, BOB = 0.045;
    const LOOK = [[0, 0], [2.3, 0], [2.45, -1.1], [2.75, -1.1], [2.9, 0]];
    return (time) => {
      if (time < 2.95) {
        // walk in, head-bobbing: the head holds still in space while the body
        // catches up, then thrusts forward with the next step
        const wT = segment(time, 0.3, 1.7);
        const walking = wT > 0 && wT < 1;
        const ph = (wT * STEPS) % 1;
        b.root.position.lerpVectors(walkFrom, walkTo, wT);
        b.root.position.y = walking ? Math.abs(Math.sin(ph * Math.PI)) * 0.006 : 0;
        b.root.rotation.set(walking ? Math.sin(wT * STEPS * Math.PI) * 0.07 : 0, 0, walking ? 0.04 : 0);
        const bob = walking ? (ph < 0.28 ? smoother(ph / 0.28) : 1 - (ph - 0.28) / 0.72) : 0.5;
        // idle: little bobs while he considers the letter
        const idleBob = !walking && time > 1.7 ? Math.max(0, Math.sin(time * 9)) * 0.012 : 0;
        b.head.position.x = 0.09 + (bob - 0.5) * BOB + idleBob;
        // peck, peck, look at the camera (a beat), then grab
        const peck = segment(time, 1.65, 2.25);
        b.head.rotation.z = -Math.abs(Math.sin(peck * Math.PI * 2)) * 0.7;
        b.head.rotation.y = sampleTrack(LOOK, time);
        b.wings[0].rotation.x = 0; b.wings[1].rotation.x = 0;
      } else {
        // take off with the letter
        const f = segment(time, 2.95, 5.2);
        bezier3(walkTo, flyCtrl, flyEnd, easeInOutSine(f) * 0.6 + f * 0.4, b.root.position);
        b.root.rotation.set(0, 0, 0.35 * Math.min(1, f * 4));
        b.head.rotation.set(0, 0, 0);
        b.head.position.x = 0.09;
        const flap = Math.sin(time * 34) * 0.9;
        b.wings[0].rotation.x = -flap - 0.3;
        b.wings[1].rotation.x = flap + 0.3;
        lookExtraW = smoother(segment(time, 3.0, 4.2)) * 0.5;
        lookExtra.copy(b.root.position).applyQuaternion(group.quaternion).add(group.position);
        if (f >= 1) b.root.visible = false;
      }
      if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); }
      else if (time < 2.6) planeCtl.set(restW, restQ, REST_LEN);
      else {
        b.root.updateMatrixWorld(true);
        b.beakTip.getWorldPosition(beakW);
        // picked up, not snapped up: it comes off the ground with the beak
        const grab = smoother(segment(time, 2.6, 2.95));
        _q.copy(restQ).slerp(carriedQ, smoother(segment(time, 2.65, 3.4)));
        _p.copy(beakW).addScaledVector(UP, -0.05).lerp(restW, 1 - grab);
        planeCtl.set(_p, _q, REST_LEN * (1 - 0.1 * grab));
        if (b.root.visible === false) planeCtl.hide();
      }
    };
  }

  /** The modelled pigeon's scene (cast/pigeonAct.js): the letter is his from the moment it lies still. */
  function pigeonActing(bird, drift, rest, restQ, flyEnd) {
    const toLocal = group.quaternion.clone().invert(), land = drift.dur;
    const quat = toLocal.clone().multiply(restQ);
    // he takes it by the corner of the wing that points at him
    const k = REST_LEN / 1.05, grip = new THREE.Vector3(0.43 * k, 0.145 * k, 0.26 * k).applyQuaternion(quat).add(rest);
    const eye = shot.focus.clone().sub(group.position).applyQuaternion(toLocal).add(_v.set(shot.dist * (shot.sideK ?? 0), shot.height, shot.dist));
    const S = bird.root.parent.scale.x, own = (v) => v.clone().divideScalar(S); // into his (scaled) space
    const act = createPigeonAct(bird, { to: own(grip).add(_v.set(-0.2, 0, -0.03)).setY(0), land, letter: { rest: own(rest), quat, grip: own(grip) }, flyEnd: own(flyEnd), eye: own(eye) });
    // a letter that fell from high up lands later: he makes up his mind a little faster
    const pace = THREE.MathUtils.clamp(BEATS.leap / (3.5 - land), 1, 1.3);
    let clock = 0;
    Object.assign(crumple, { k: 0.35, t0: land + (BEATS.take + 0.1) / pace, t1: land + (BEATS.take + 0.4) / pace });
    return (time, dt, palette) => {
      const step = dt * (clock > land && clock < act.beats.leap ? pace : 1);
      clock += step;
      bird.fill(palette);
      act.step(clock, step);
      if (time < land) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, land)); }
      else planeCtl.set(_p.copy(act.letterAt).multiplyScalar(S).applyQuaternion(group.quaternion).add(group.position), _q.copy(group.quaternion).multiply(act.letterQ), REST_LEN);
      if (clock > act.beats.leap) {
        lookExtraW = smoother(segment(clock, act.beats.leap + 0.05, act.beats.leap + 1.25)) * 0.5;
        lookExtra.copy(bird.pose.at).multiplyScalar(S).applyQuaternion(group.quaternion).add(group.position);
      }
      if (act.gone) { bird.root.visible = false; planeCtl.hide(); }
    };
  }

  // ------------------------------------------------------------ fountain
  function* fountain() {
    // A world fountain: the basin's open water is the ring between the falling
    // sheet and the rim's inner lip. Ripples, caustics, coins and splashes stay
    // inside it (the plan floated the letter halfway across, on the camera side).
    const f = fountainInfo.f;
    const fc = new THREE.Vector3(1e4, 0, 1e4);   // the fountain's centre, scene-local
    let rIn = 1e4, rSheet = -1;
    if (f) {
      group.updateMatrixWorld(true);
      fc.set(f.x, base.y, f.z);
      group.worldToLocal(fc);
      rIn = f.r + FOUNTAIN_GEO.lipIn - 0.03;
      rSheet = FOUNTAIN_GEO.sheet + 0.05;
    }
    const d0 = Math.hypot(fc.x, fc.z);
    const gap = f ? Math.max(0.35, Math.min(d0 - rSheet, rIn - d0) - 0.06) : 1.1; // open water around the letter
    const tint = new THREE.Color(0xeaf4ff);
    const ringMats = [0, 1, 2, 3].map(() => {
      const m = new THREE.MeshBasicMaterial({ color: tint, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
      extraMaterials.push(m);
      return m;
    });
    const ringGeo = rippleGeo();
    owner.geos.push(ringGeo);
    const rings = ringMats.map((m) => { const r = new THREE.Mesh(ringGeo, m); r.position.y = 0.014; group.add(r); return r; });
    const ringMax = Math.min(1.03, gap);
    const dropGeo = new THREE.SphereGeometry(0.022, 8, 6);
    owner.geos.push(dropGeo);
    const dropMat = new THREE.MeshBasicMaterial({ color: tint });
    extraMaterials.push(dropMat);
    const N = 18;
    const drops = new THREE.InstancedMesh(dropGeo, dropMat, N);
    drops.frustumCulled = false;
    group.add(drops);
    instanced.push(drops);
    // splash drops land back in the basin (their flight is < 0.75 s)
    const outMax = Math.min(1.4, gap / 0.75);
    const dv = Array.from({ length: N }, (_, i) => {
      const a = (i / N) * Math.PI * 2 + Math.random() * 0.3;
      const out = Math.min(outMax, 0.5 + Math.random() * 0.9);
      return { vx: Math.cos(a) * out, vz: Math.sin(a) * out, vy: 1.8 + Math.random() * 1.6 };
    });

    yield;
    // caustic shimmer: a soft additive network of light on the water around the
    // letter, clipped to the open water (not on the rim, not under the sheet)
    const caustic = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uColor: { value: new THREE.Color(0xfff2d0) }, uOpacity: { value: 0.0 },
        uC: { value: new THREE.Vector2(fc.x, fc.z) }, uIn: { value: rSheet }, uOut: { value: rIn },
      },
      vertexShader: /* glsl */`
        varying vec2 vP;
        void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform float uTime; uniform vec3 uColor; uniform float uOpacity; uniform vec2 uC; uniform float uIn; uniform float uOut;
        varying vec2 vP;
        vec2 h2(vec2 p) { return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
        float web(vec2 p, float t) {
          vec2 i = floor(p), f = fract(p);
          float d1 = 8.0, d2 = 8.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
            vec2 o = vec2(float(x), float(y));
            vec2 r = 0.5 + 0.42 * sin(t + 6.2831 * h2(i + o));
            float d = length(o + r - f);
            if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
          }
          return 1.0 - smoothstep(0.0, 0.12, d2 - d1);
        }
        void main() {
          vec2 p = vP * 3.2;
          p += 0.25 * vec2(sin(p.y * 1.7 + uTime * 0.8), cos(p.x * 1.3 - uTime * 0.7));
          float c = web(p, uTime * 0.9) * 0.65 + web(p * 1.7 + 3.1, uTime * 1.2 + 1.0) * 0.45;
          float fall = 1.0 - smoothstep(0.35, 1.0, length(vP) / 1.25);
          float dc = length(vP - uC);
          fall *= smoothstep(uIn, uIn + 0.15, dc) * (1.0 - smoothstep(uOut - 0.12, uOut, dc));
          gl_FragColor = vec4(uColor * c, 1.0) * fall * uOpacity;
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    extraMaterials.push(caustic);
    const causticGeo = new THREE.CircleGeometry(1.25, 40).rotateX(-Math.PI / 2);
    owner.geos.push(causticGeo);
    const causticMesh = new THREE.Mesh(causticGeo, caustic);
    causticMesh.position.y = 0.006;
    causticMesh.renderOrder = 2;
    group.add(causticMesh);

    // wishes: coins glinting through the water (a water-tinted, half-clear layer), on the basin floor only
    const coins = [];
    const coinCols = [0xd9b25a, 0xc27a4a, 0xc9ccd0, 0xe0c06a, 0xb8703f];
    for (let i = 0; i < 18; i++) {
      const a = i * 2.39996, r = 0.3 + ((i * 37) % 11) / 11 * 0.85;
      const x = Math.cos(a) * r, z = Math.sin(a) * r * 0.9;
      if (Math.hypot(x, z) < 0.25) continue;
      const dc = Math.hypot(x - fc.x, z - fc.z);
      if (f && (dc < rSheet + 0.08 || dc > rIn - 0.08)) continue;
      coins.push(cyl(0.024 + (i % 3) * 0.003, 0.024 + (i % 3) * 0.003, 0.004, coinCols[i % coinCols.length], { pos: [x, 0.002, z], rot: [((i % 5) - 2) * 0.05, a, ((i % 3) - 1) * 0.06], seg: 14 }));
      coins.push(ell([0.012, 0.0012, 0.012], 0xffffff, [x + 0.004, 0.0045, z - 0.004], null, 8));   // stamped face highlight
    }
    const coinMat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.35, transparent: true, opacity: 0.72, depthWrite: false, emissive: new THREE.Color(0x000000) });
    extraMaterials.push(coinMat);
    if (coins.length) {
      const coinMesh = makeMesh(coins, coinMat, owner);
      yield;
      coinMesh.renderOrder = 1;
      group.add(coinMesh);
    }

    yield;
    // the falling sheet comes alive: a veil of water streaming over the world's
    // (12-sided, 1.0..1.12 m) sheet from the bowl's lip, and a churn of foam where
    // it meets the basin
    let sheetMat = null, foamMat = null;
    if (f) {
      const fy = f.y ?? 0;
      const holder = new THREE.Group();
      holder.position.set(f.x, fy, f.z);
      group.updateMatrixWorld(true);
      group.worldToLocal(holder.position);
      holder.quaternion.copy(group.quaternion).invert();
      group.add(holder);
      const veilGeo = new THREE.CylinderGeometry(1.155, 1.035, 1.24, 64, 1, true);
      veilGeo.translate(0, 0.45 + 0.62, 0);
      owner.geos.push(veilGeo);
      const NOISE = /* glsl */`
        float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float vn(vec2 p) {
          vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y);
        }`;
      sheetMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xffffff) }, uDeep: { value: new THREE.Color(0x9fc8d8) }, uOpacity: { value: 0 } },
        vertexShader: /* glsl */`
          varying vec2 vUv; varying float vFacing;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vec3 n = normalize(mat3(modelMatrix) * normal);
            vFacing = abs(dot(n, normalize(cameraPosition - wp.xyz)));
            gl_Position = projectionMatrix * viewMatrix * wp;
          }`,
        fragmentShader: /* glsl */`
          uniform float uTime; uniform vec3 uColor; uniform vec3 uDeep; uniform float uOpacity;
          varying vec2 vUv; varying float vFacing;
          ${NOISE}
          void main() {
            float x = vUv.x * 230.0, y = vUv.y;
            // falling ribbons: fast and thin, slower broad sheets, wobbling sideways
            float wob = vn(vec2(x * 0.08, y * 2.0 + uTime * 0.6)) * 2.5;
            float a = vn(vec2(x + wob, y * 1.7 + uTime * 2.6));
            float b = vn(vec2(x * 0.3 + wob * 0.5, y * 0.9 + uTime * 1.6));
            float streak = smoothstep(0.35, 1.0, a) * 0.5 + smoothstep(0.3, 0.95, b) * 0.45;
            // the curl over the lip is bright; the foot is torn into spray
            float lip = smoothstep(0.8, 0.95, y);
            float crown = 1.0 - smoothstep(0.95, 1.0, y + 0.03 * b); // it slips over the lip, no cut edge
            float foot = 1.0 - smoothstep(0.0, 0.16, y);
            float torn = vn(vec2(x * 0.6, y * 9.0 + uTime * 5.0));
            float edge = pow(1.0 - vFacing, 2.0);
            float alpha = (0.1 + streak * 0.42 + lip * 0.14 + edge * 0.3) * crown * (1.0 - foot * smoothstep(0.35, 0.8, torn));
            vec3 col = mix(uDeep, uColor, clamp(0.2 + streak * 0.6 + lip * 0.25 + edge * 0.4, 0.0, 1.0));
            gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92) * uOpacity);
          }`,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
      });
      extraMaterials.push(sheetMat);
      const veil = new THREE.Mesh(veilGeo, sheetMat);
      veil.renderOrder = 2;
      holder.add(veil);
      // foam at the foot: a ring on the water, churning outward and thinning
      const foamGeo = new THREE.RingGeometry(0.98, 1.62, 72, 1).rotateX(-Math.PI / 2);
      foamGeo.translate(0, FOUNTAIN_GEO.water + 0.012, 0);
      owner.geos.push(foamGeo);
      foamMat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0xffffff) }, uOpacity: { value: 0 } },
        vertexShader: /* glsl */`
          varying vec2 vP;
          void main() { vP = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
          uniform float uTime; uniform vec3 uColor; uniform float uOpacity;
          varying vec2 vP;
          ${NOISE}
          void main() {
            float r = length(vP), ang = atan(vP.y, vP.x);
            float u = ang * 18.0;
            float out1 = r * 7.0 - uTime * 1.3;
            float n = vn(vec2(u, out1)) * 0.6 + vn(vec2(u * 2.3, out1 * 2.1 + 3.0)) * 0.4;
            float near = 1.0 - smoothstep(1.02, 1.58, r);
            float body = smoothstep(0.62 - near * 0.42, 0.9, n);
            float rim = smoothstep(1.0, 1.06, r);
            gl_FragColor = vec4(uColor, body * near * rim * 0.85 * uOpacity);
          }`,
        transparent: true, depthWrite: false,
      });
      extraMaterials.push(foamMat);
      const foam = new THREE.Mesh(foamGeo, foamMat);
      foam.renderOrder = 2;
      holder.add(foam);
    }

    yield;
    // carved stone dressing on the world fountain, fitted facet by facet to its
    // 18-sided basin (world/props.js): a plinth moulding, corner pilasters,
    // scallop shells with leafy swags on every face, a bead under the rim, and
    // egg-and-dart along the rim's outer lip
    if (f) {
      // made while the camera held (prep), else now
      const geos = plan.prep?.carving ?? [merge(fountainCarving(f))];
      const carved = new THREE.Group();
      stoneMat = makeSoftMaterial();
      extraMaterials.push(stoneMat);
      for (const g of geos) { owner.geos.push(g); carved.add(new THREE.Mesh(g, stoneMat)); }
      // authored around the fountain's centre, in world axes
      carved.position.set(f.x, 0, f.z);
      group.updateMatrixWorld(true);
      group.worldToLocal(carved.position);
      carved.quaternion.copy(group.quaternion).invert();
      group.add(carved);
    }

    const restQ = flatQuat(new THREE.Vector3(0.6, 0, 1).applyQuaternion(group.quaternion), new THREE.Quaternion());
    const water = local(0, 0.032, 0); // just above the basin's water disc
    const drift = makeDriftL(startPlane, water, restQ, side, dur(0.9));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.55, t0: drift.dur, t1: drift.dur + 2.5 }); // it soaks and slumps
    aim(...SHOTS.fountain.focus);
    const m4 = new THREE.Matrix4(), sc = new THREE.Vector3(), pp = new THREE.Vector3(), qq = new THREE.Quaternion();
    const spin = new THREE.Quaternion();
    const WHITE = new THREE.Color(0xffffff);
    return (time, dt, palette) => {
      if (palette) {
        tint.copy(palette.skyHorizon).lerp(WHITE, 0.6);
        caustic.uniforms.uColor.value.copy(palette.sunColor).lerp(WHITE, 0.45).lerp(WARM, 0.5 * (palette.streetLights ?? 0));
      }
      ringMats.forEach((m) => m.color.copy(tint));
      dropMat.color.copy(tint);
      caustic.uniforms.uTime.value = time;
      if (sheetMat) {
        const fade = smoother(segment(time, 0, 0.6));
        sheetMat.uniforms.uTime.value = time;
        sheetMat.uniforms.uOpacity.value = fade;
        // water only gives back the light there is: dimmer once the lamps are what lights it
        const lit = 1 - 0.5 * (palette?.streetLights ?? 0);
        sheetMat.uniforms.uColor.value.copy(tint).lerp(caustic.uniforms.uColor.value, 0.25).multiplyScalar(lit);
        if (palette) sheetMat.uniforms.uDeep.value.set(0x9fc8d8).lerp(palette.skyTop, 0.45).multiplyScalar(0.9 * lit);
        foamMat.uniforms.uTime.value = time;
        foamMat.uniforms.uOpacity.value = fade;
        foamMat.uniforms.uColor.value.copy(tint).multiplyScalar(lit);
      }
      // the coins glint as the ripples pass over them
      coinMat.emissive.copy(caustic.uniforms.uColor.value).multiplyScalar(0.12 + 0.08 * Math.sin(time * 3.1));
      caustic.uniforms.uOpacity.value = 0.16 * (1 - 0.7 * (palette?.streetLights ?? 0)) * smoother(segment(time, 0.2, 1.2));
      const imp = drift.dur;
      const st = time - imp;
      // splash rings (then slow ripples while it floats)
      rings.forEach((r, i) => {
        let k;
        if (i < 3) k = segment(st, i * 0.22, i * 0.22 + 1.5);
        else k = st > 1.5 ? ((st - 1.5) % 1.6) / 1.6 : 0;
        const s = (0.08 + easeOutCubic(k) * (i < 3 ? 0.95 - i * 0.15 : 0.5)) * (ringMax / 1.03);
        r.scale.set(s, 1, s);
        r.material.opacity = st > 0 && k < 1 ? Math.pow(1 - k, 1.5) * (i < 3 ? 0.42 : 0.16) : 0;
      });
      for (let i = 0; i < N; i++) {
        const v = dv[i];
        const tt = st;
        const y = v.vy * tt - 4.9 * tt * tt;
        const alive = tt > 0 && y > -0.02;
        pp.set(v.vx * tt, Math.max(0, y) + 0.02, v.vz * tt);
        sc.setScalar(alive ? 1 - segment(tt, 0.2, 0.7) * 0.5 : 0);
        drops.setMatrixAt(i, m4.compose(pp, qq.identity(), sc));
      }
      drops.instanceMatrix.needsUpdate = true;
      if (time < imp) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, imp)); }
      else {
        // it floats, turning slowly, settling a little lower as it soaks
        const bob = Math.sin(time * 2.1) * 0.006 - Math.min(0.016, st * 0.004);
        _p.copy(water).addScaledVector(UP, bob);
        spin.setFromAxisAngle(UP, st * 0.12);
        _q.copy(spin).multiply(restQ).multiply(qq.setFromAxisAngle(FWD, Math.sin(time * 1.7) * 0.06));
        planeCtl.set(_p, _q, REST_LEN);
      }
    };
  }

  // ------------------------------------------------------------ pond
  function* pond() {
    // The park pond: the letter settles afloat where it fell (the plan kept it
    // off the kerb), slow rings spread over the still water, and a pair of
    // ducks paddles over from behind it to see what the fuss is about. All of
    // it stays on the open water (scene-local; the pond's centre is pc).
    const pd = plan.pond;
    const pc = new THREE.Vector3(0, 0, -1e4);
    let rOpen = 1e4;
    if (pd) {
      group.updateMatrixWorld(true);
      pc.set(pd.x, base.y, pd.z);
      group.worldToLocal(pc);
      rOpen = pd.r - 0.35;
    }
    /** A local (x, z) moved onto the open water (m: margin from the kerb); null-safe without a pond. */
    const onWater = (x, z, m = 0) => {
      const dx = x - pc.x, dz = z - pc.z, d = Math.hypot(dx, dz), lim = Math.max(0.1, rOpen - m);
      if (d <= lim) return [x, z];
      return [pc.x + (dx * lim) / d, pc.z + (dz * lim) / d];
    };
    const toKerb = pd ? Math.max(0.3, rOpen - Math.hypot(pc.x, pc.z)) : 1.6;

    const tint = new THREE.Color(0xeaf4ff);
    const ringMats = [0, 1, 2, 3, 4, 5].map(() => {
      const m = new THREE.MeshBasicMaterial({ color: tint, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
      extraMaterials.push(m);
      return m;
    });
    const ringGeo = rippleGeo();
    owner.geos.push(ringGeo);
    const rings = ringMats.map((m) => { const r = new THREE.Mesh(ringGeo, m); r.position.y = 0.012; r.renderOrder = 2; group.add(r); return r; });
    const ringMax = Math.min(1.5, toKerb);

    yield;
    // lily pads (one in flower), off the letter and the ducks' way in
    const pads = [];
    const PADS = [[-1.05, -1.7, 0.2, 0.3], [1.35, -0.35, 0.16, 2.1], [0.35, -2.6, 0.22, 4.0], [-1.9, -0.6, 0.15, 5.2], [1.7, -1.4, 0.13, 1.1]];
    let flower = null;
    for (const [x, z, r, a] of PADS) {
      const [wx, wz] = onWater(x, z, r + 0.05);
      if (Math.hypot(wx - x, wz - z) > 0.01 || Math.hypot(x, z) < 0.6) continue;
      pads.push(detail(ell([r, 0.004, r * 0.94], 0x5f8a4a, [x, 0.004, z], [0, a, 0], 16), D.WEAVE, 0.4, 3, 3));
      pads.push(ell([r * 0.5, 0.002, 0.008], 0x48703a, [x + Math.cos(a) * r * 0.45, 0.009, z - Math.sin(a) * r * 0.45], [0, a, 0], 6));   // the notch's seam
      if (!flower && r >= 0.2) { flower = [x + 0.03, 0.02, z - 0.02]; pads.push(...bloom(flower, 0.07, 0xf2b8c6, 0xf0d060)); }
    }
    if (pads.length) group.add(makeMesh(pads, material, owner));

    yield;
    // the ducks: a drake and a hen, each with a little wake
    const ducks = [];
    const PATHS = [
      { hen: false, from: [-1.55, -2.9], to: [-0.5, -0.78], t0: 0.5, t1: 6.2, ph: 0 },
      { hen: true, from: [1.95, -3.5], to: [0.72, -1.2], t0: 0.9, t1: 7.0, ph: 1.7 },
    ];
    for (const P of PATHS) {
      const d = yield* createDuckSteps(material, owner, { hen: P.hen });
      yield;
      const [fx, fz] = onWater(P.from[0], P.from[1], 0.3), [tx, tz] = onWater(P.to[0], P.to[1], 0.3);
      const from = new THREE.Vector3(fx, 0, fz), to = new THREE.Vector3(tx, 0, tz);
      d.root.position.copy(from);
      d.root.rotation.y = Math.atan2(-(to.z - from.z), to.x - from.x);
      group.add(d.root);
      const wm = new THREE.MeshBasicMaterial({ color: tint, vertexColors: true, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
      extraMaterials.push(wm);
      const wake = new THREE.Mesh(ringGeo, wm);
      wake.position.y = 0.011;
      wake.renderOrder = 2;
      group.add(wake);
      ducks.push({ ...P, d, from, to, wake, wm, yaw: d.root.rotation.y, prev: from.clone() });
    }

    const restQ = flatQuat(new THREE.Vector3(0.5, 0, 1).applyQuaternion(group.quaternion), new THREE.Quaternion());
    const water = local(0, 0.014, 0); // just above the pond's surface
    const drift = makeDriftL(startPlane, water, restQ, side, dur(0.9));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.4, t0: drift.dur + 0.4, t1: drift.dur + 3.5 }); // it soaks, slowly
    aim(...SHOTS.pond.focus);
    const spin = new THREE.Quaternion(), qq = new THREE.Quaternion();
    const WHITE = new THREE.Color(0xffffff);
    const pos = new THREE.Vector3();
    return (time, dt, palette) => {
      if (palette) tint.copy(palette.skyHorizon).lerp(WHITE, 0.55).lerp(WARM, 0.35 * (palette.streetLights ?? 0));
      for (const m of ringMats) m.color.copy(tint);
      const imp = drift.dur;
      const st = time - imp;
      // the touchdown's rings, then a slow ripple now and then while it floats
      rings.forEach((r, i) => {
        let k, peak;
        if (i < 3) { k = segment(st, i * 0.35, i * 0.35 + 2.4); peak = 0.36 - i * 0.08; }
        else { const per = 2.6, o = 1.6 + (i - 3) * (per / 3); k = st > o ? ((st - o) % per) / per : 0; peak = 0.13; }
        const s = (0.06 + easeOutCubic(k) * (i < 3 ? 1 - i * 0.12 : 0.7)) * ringMax;
        r.scale.set(s, 1, s);
        r.material.opacity = st > 0 && k > 0 && k < 1 ? Math.pow(1 - k, 1.6) * peak : 0;
      });
      // the ducks paddle over (gliding, a little wander), slow down, and turn to look
      for (const q of ducks) {
        const u = easeInOutSine(segment(time, q.t0, q.t1));
        q.d.root.position.lerpVectors(q.from, q.to, u);
        const wander = Math.sin(time * 0.9 + q.ph) * 0.05 * (1 - u);
        q.d.root.position.x += wander * 0.6;
        q.d.root.position.z += wander * 0.3;
        q.d.root.position.y = Math.sin(time * 1.6 + q.ph) * 0.005;
        const speed = q.prev.distanceTo(q.d.root.position) / Math.max(1e-3, dt || 1 / 60);
        q.prev.copy(q.d.root.position);
        // heading: along the way in, then round to the letter
        pos.copy(q.d.root.position);
        const toL = Math.atan2(pos.z, -pos.x);
        const along = Math.atan2(-(q.to.z - q.from.z), q.to.x - q.from.x);
        const want = THREE.MathUtils.lerp(along, along + Math.atan2(Math.sin(toL - along), Math.cos(toL - along)), smoother(segment(u, 0.75, 1)));
        q.yaw += (want - q.yaw) * Math.min(1, (dt || 0) * 2.5);
        q.d.root.rotation.set(0, q.yaw, Math.sin(time * 1.3 + q.ph) * 0.03);
        // head: little curious bobs; the drake dabbles once, the hen tilts an eye at the letter
        const dab = q.hen ? 0 : Math.sin(segment(time, 3.4, 4.3) * Math.PI);
        q.d.head.rotation.z = -dab * 1.1 + Math.max(0, Math.sin(time * 2.3 + q.ph)) * 0.08 * (1 - dab);
        q.d.head.rotation.x = q.hen ? smoother(segment(time, 4.6, 5.2)) * 0.35 * (1 - smoother(segment(time, 6.4, 7.0))) : 0;
        // the wake: a ring that spreads from the duck while it moves
        const wk = (time * 0.8 + q.ph) % 1;
        q.wake.position.set(pos.x, 0.011, pos.z);
        q.wake.scale.setScalar(0.12 + wk * 0.35);
        q.wm.color.copy(tint);
        q.wm.opacity = Math.min(1, speed * 2.5) * (1 - wk) * 0.22;
      }
      if (time < imp) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, imp)); }
      else {
        // afloat, turning very slowly, bobbing on its own ripples, settling as it soaks
        const bob = Math.sin(time * 1.8) * 0.005 * Math.exp(-st * 0.25) + Math.sin(time * 0.9) * 0.002 - Math.min(0.01, st * 0.0025);
        _p.copy(water).addScaledVector(UP, bob);
        spin.setFromAxisAngle(UP, st * 0.07);
        _q.copy(spin).multiply(restQ).multiply(qq.setFromAxisAngle(FWD, Math.sin(time * 1.4) * 0.05));
        planeCtl.set(_p, _q, REST_LEN);
      }
    };
  }

  // ------------------------------------------------------------ window cleaner
  function* windowCleaner() {
    // The letter is stuck to the glass at the scene's origin (the plan slid it
    // along the wall to where the whole cradle hangs clear of sills, cornices,
    // balconies and neighbouring walls); the cradle hangs in front of it.
    // mirror: the camera's side (+1 right): the scene is laid out for it.
    const cp = plan.cleaner ?? { floor: -1.25, x: 0, z: 0, mirror: 1, rope: [40, 40], drop: 3.2 };
    const floor = cp.floor, mirror = cp.mirror;
    const cradle = new THREE.Group();
    group.add(cradle);
    const Y = 0xe6b84f, G = 0xb9bcc0, K = 0x2c2c30;
    const rope = (a, b, r = 0.009) => detail(limb(a, b, r, 0xd9d2c0, 5), D.HAIR, 0.8, 1, 60);
    const parts = [
      detail(box([2.3, 0.06, 0.72], 0xd8d2c4, [0, floor, 0.62]), D.WEAVE, 0.35, 24, 8),   // anti-slip deck
      box([2.3, 0.22, 0.03], Y, [0, floor + 0.13, 0.98]),
      box([2.3, 0.12, 0.025], Y, [0, floor + 0.09, 0.27]),
      limb([-1.15, floor + 1.0, 0.98], [1.15, floor + 1.0, 0.98], 0.022, Y),
      limb([-1.15, floor + 0.55, 0.98], [1.15, floor + 0.55, 0.98], 0.014, Y),
      limb([-1.15, floor + 0.95, 0.27], [1.15, floor + 0.95, 0.27], 0.018, Y),
    ];
    // hazard chevrons and a maker's plate on the toe board
    for (let i = 0; i < 9; i++) parts.push(box([0.06, 0.2, 0.004], K, [-1.0 + i * 0.25, floor + 0.13, 0.997], [0, 0, 0.6]));
    parts.push(box([0.3, 0.1, 0.006], 0xf4f1e8, [0.35, floor + 0.15, 1.0]));
    parts.push(cyl(0.03, 0.03, 0.008, 0xd65a48, { pos: [0.26, floor + 0.15, 1.002], rot: [Math.PI / 2, 0, 0], seg: 14 }));
    for (let i = 0; i < 3; i++) parts.push(box([0.14 - i * 0.03, 0.008, 0.008], 0x8a8a8a, [0.4, floor + 0.17 - i * 0.02, 1.003]));
    for (const x of [-1.15, 1.15]) for (const z of [0.27, 0.98]) parts.push(limb([x, floor, z], [x, floor + 1.0, z], 0.02, Y));
    for (const x of [-1.15, 1.15]) parts.push(limb([x, floor + 0.03, 0.62], [x, floor + 0.98, 0.62], 0.014, Y));      // end rails
    // hoists at the stirrups, and the ropes up out of frame
    [-1.0, 1.0].forEach((x, i) => {
      // ropes run up to whatever holds them (a cornice, a balcony), at most 40 m
      const up = cp.rope?.[i] ?? 40;
      parts.push(box([0.16, 0.22, 0.14], 0x8f969c, [x, floor + 1.32, 0.62]));
      parts.push(box([0.165, 0.05, 0.145], 0xd65a48, [x, floor + 1.4, 0.62]));
      parts.push(cyl(0.04, 0.04, 0.17, 0x6a6f74, { pos: [x, floor + 1.25, 0.62], rot: [0, 0, Math.PI / 2], seg: 12 }));
      parts.push(rope([x - 0.02, floor + 1.43, 0.62], [x - 0.02, floor + 1.43 + up, 0.62]));
      parts.push(rope([x + 0.03, floor + 1.43, 0.6], [x + 0.03, floor + 1.43 + up, 0.6], 0.006));   // safety line
    });
    for (const x of [-1.15, 1.15]) parts.push(limb([x, floor + 1.0, 0.27], [x * 0.87, floor + 1.25, 0.62], 0.014, Y));
    for (const x of [-1.15, 1.15]) parts.push(limb([x, floor + 1.0, 0.98], [x * 0.87, floor + 1.25, 0.62], 0.014, Y));
    // a cloth drying over the rail
    parts.push(detail(ell([0.12, 0.012, 0.07], 0x4f86b8, [-0.75, floor + 1.02, 0.98], [0, 0, 0.05]), D.WEAVE, 0.7, 4, 3));
    parts.push(detail(ell([0.1, 0.1, 0.008], 0x4f86b8, [-0.76, floor + 0.93, 1.005], [0.05, 0, 0.1]), D.WEAVE, 0.7, 4, 3));
    // the bucket: ribbed body, rim, wire handle, soapy water with suds, a sponge on the rim
    const bx = 0.75, bz = 0.66, by = floor + 0.03;
    parts.push(lathe([[0, 0], [0.07, 0], [0.072, 0.02], [0.085, 0.17], [0.092, 0.175], [0.088, 0.18], [0.08, 0.17], [0, 0.17]], 0x5c8fc8, { pos: [bx, by, bz], seg: 22 }));
    for (const h of [0.05, 0.1]) parts.push(torus(0.075 + h * 0.07, 0.004, 0x4f7fb5, { pos: [bx, by + h, bz], rot: [Math.PI / 2, 0, 0], tseg: 24 }));
    parts.push(cyl(0.079, 0.079, 0.004, 0xb9d9e6, { pos: [bx, by + 0.155, bz], seg: 22 }));
    for (let i = 0; i < 9; i++) {
      const a = i * 2.1, r = 0.02 + (i % 3) * 0.02;
      parts.push(ell([0.016, 0.01, 0.016], 0xfbfdff, [bx + Math.cos(a) * r, by + 0.16, bz + Math.sin(a) * r], null, 8));
    }
    parts.push(torus(0.088, 0.003, G, { arc: Math.PI, pos: [bx, by + 0.18, bz], rot: [0, 0.3, 0] }));
    parts.push(detail(box([0.09, 0.04, 0.06], 0xf2c94c, [bx - 0.06, by + 0.19, bz + 0.03], [0, 0.4, 0.15]), D.FUR, 0.8, 2, 2));
    parts.push(box([0.09, 0.016, 0.061], 0x5a9a5a, [bx - 0.06, by + 0.167, bz + 0.03], [0, 0.4, 0.15]));
    // a spray bottle
    parts.push(lathe([[0, 0], [0.032, 0], [0.034, 0.12], [0.02, 0.15], [0.012, 0.17], [0, 0.17]], 0xe8f2f4, { pos: [0.45, by, 0.8], seg: 14 }));
    parts.push(box([0.03, 0.035, 0.05], 0xd65a48, [0.45, by + 0.185, 0.81]));
    parts.push(box([0.012, 0.035, 0.012], 0xd65a48, [0.45, by + 0.155, 0.835], [0.4, 0, 0]));
    const cradleMesh = makeMesh(parts, material, owner);
    yield;
    cradleMesh.scale.x = mirror; // bucket and gear on the camera's side
    cradle.add(cradleMesh);
    cradle.position.x = cp.x;
    cradle.position.z = cp.z;
    const drop = cp.drop ?? 3.2;   // how far above it may come down from (clear of what is overhead)
    // foam on the glass that the squeegee clears
    const foam = makeMesh([
      ell([0.12, 0.08, 0.02], 0xf7fbff, [-0.28, 0.12, 0.02]), ell([0.1, 0.07, 0.02], 0xf7fbff, [-0.45, -0.05, 0.02]),
      ell([0.09, 0.06, 0.02], 0xf7fbff, [0.22, -0.18, 0.02]), ell([0.07, 0.05, 0.02], 0xf7fbff, [-0.12, -0.24, 0.02]),
      ell([0.04, 0.03, 0.02], 0xf7fbff, [-0.36, 0.2, 0.02]), ell([0.03, 0.025, 0.018], 0xf7fbff, [0.3, -0.06, 0.02]),
      ell([0.035, 0.03, 0.02], 0xf7fbff, [-0.2, -0.33, 0.02]),
    ], material, owner);
    group.add(foam);
    // drips: beads sliding down the glass and falling from the squeegee
    const dripGeo = new THREE.SphereGeometry(0.012, 8, 6);
    dripGeo.scale(0.8, 1.35, 0.6);
    owner.geos.push(dripGeo);
    const dripMat = new THREE.MeshStandardMaterial({ color: 0xdff0f8, roughness: 0.12, metalness: 0.1, transparent: true, opacity: 0.85 });
    extraMaterials.push(dripMat);
    const ND = 14;
    const drips = new THREE.InstancedMesh(dripGeo, dripMat, ND);
    drips.frustumCulled = false;
    group.add(drips);
    instanced.push(drips);
    const dripSeeds = Array.from({ length: ND }, (_, i) => ({
      glass: i < 8, x: -0.5 + ((i * 53) % 17) / 17 * 0.85, y: 0.15 - ((i * 29) % 7) / 7 * 0.35,
      delay: ((i * 31) % 13) / 13 * 2.4, speed: 0.05 + ((i * 17) % 5) * 0.02,
    }));

    const man = yield* createCleanerSteps(material);
    yield;
    owner.people = [man];
    man.root.position.set(-0.32 * mirror, floor + 0.03, 0.44);
    cradle.add(man.root);
    const stuck = new THREE.Vector3(-0.02 * mirror, -0.08, 0.03);
    // flat against the glass (plane up = out of the wall), nose tipped up and a little askew
    const nose = UP.clone().applyAxisAngle(toCam, 0.35);
    const zAxis = nose.clone().negate();
    const xAxis = new THREE.Vector3().crossVectors(toCam, zAxis).normalize();
    const restQ = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, toCam, zAxis));
    const drift = makeDriftL(startPlane, local(stuck.x, stuck.y + 0.15, stuck.z), restQ, side, dur(0.6));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.15, t0: drift.dur, t1: drift.dur + 0.5 });
    aim(SHOTS.windowCleaner.focus[0] * mirror, SHOTS.windowCleaner.focus[1], SHOTS.windowCleaner.focus[2]);
    const wallFacing = new THREE.Vector3(0.55 * mirror, 0, -1).normalize();
    const outFacing = new THREE.Vector3(0.45 * mirror, 0, 1).normalize();
    const pocket = new THREE.Vector3();
    const stuckW = local(stuck.x, stuck.y, stuck.z);
    const peelW = local(stuck.x, stuck.y, stuck.z + 0.05);
    const peel = new THREE.Vector3();
    const holdTrack = [
      [0, [0.17, 0.02, 0.1]], [2.3, [0.17, 0.02, 0.1]], [2.65, [0, 0, 0], easeInOutCubic], [2.8, [0, 0, 0]],
      [3.2, [0.08, 0.62, 0.3]], [4.4, [0.06, 0.6, 0.32]], [4.8, [0.05, 0.25, 0.2]], [5.2, [0.07, 0.24, 0.14]],
    ];
    const holdOut = [0, 0, 0];
    const m4 = new THREE.Matrix4(), pp = new THREE.Vector3(), sc = new THREE.Vector3(), qq = new THREE.Quaternion(), blade = new THREE.Vector3();
    const act = man.modelled ? directCleaner({ man, group, cradle, at: man.root.position.clone().add(cradle.position), stuck, lands: drift.dur, mirror, floor, restQ, size: REST_LEN }) : null;
    const dusk = new THREE.Color();
    return (time, dt, palette) => {
      // a little of the sky on his face when the wall behind him is in shade
      if (act && palette?.hemiSky) material.userData.key.add(dusk.copy(palette.hemiSky).multiplyScalar(0.3));
      // cradle arrives from above with a damped sway
      const arrive = easeOutCubic(segment(time, 0, 1.6));
      cradle.position.y = (1 - arrive) * drop;
      cradle.rotation.z = Math.sin(time * 2.6) * 0.035 * Math.exp(-time * 0.9);
      const fk = 1 - smoother(segment(time, 1.3, 2.3));
      foam.scale.set(fk * mirror, fk, fk);
      const wipe = act ? time < 2.2 : time < 2.4 || time > 5.0;
      let held = null;
      if (act) { const r = act(time, dt); blade.copy(r.blade); held = r.letter; } else {
        // facing: wall while wiping, out toward the light while reading
        const turn = smoother(segment(time, 2.55, 3.05)) * (1 - smoother(segment(time, 4.6, 5.1)));
        _v.lerpVectors(wallFacing, outFacing, turn).normalize();
        man.root.rotation.y = Math.atan2(_v.x, _v.z);
        // right hand: squeegee strokes; left: peel, hold up to the light, pocket
        const ph = time * 2.4;
        if (wipe) {
          man.arms.R.target.set(-0.12 + Math.sin(ph) * 0.12, 0.38 + Math.cos(ph * 0.5) * 0.12, 0.45);
        } else man.arms.R.target.set(-0.17, 0.02, 0.12);
        man.toChest(peelW, peel);
        holdTrack[2][1][0] = holdTrack[3][1][0] = peel.x;
        holdTrack[2][1][1] = holdTrack[3][1][1] = peel.y;
        holdTrack[2][1][2] = holdTrack[3][1][2] = peel.z;
        man.arms.L.target.fromArray(sampleTrack(holdTrack, time, holdOut));
        man.pose.breath = 1 + Math.sin(segment(time, 4.2, 4.9) * Math.PI) * 2.5;    // the sigh
        man.pose.shrug = Math.sin(segment(time, 4.2, 4.9) * Math.PI) * 0.02;
        man.pose.headRoll = Math.sin(segment(time, 3.2, 4.3) * Math.PI) * 0.22;
        man.look.weight = 1;
        man.update(dt);
        man.root.updateMatrixWorld(true);
      }
      // drips: glass beads wander down; squeegee drips fall to the deck while he wipes
      if (!act) { man.arms.R.hand.getWorldPosition(blade); group.worldToLocal(blade); blade.y -= 0.2; }
      for (let i = 0; i < ND; i++) {
        const s = dripSeeds[i];
        if (s.glass) {
          const k = Math.max(0, time - 0.8 - s.delay);
          pp.set((s.x + Math.sin(k * 3 + i) * 0.006) * mirror, s.y - k * s.speed - Math.max(0, k - 1) * k * 0.01, 0.022);
          sc.setScalar(k > 0 && pp.y > floor + 0.3 ? 1 : 0);
        } else {
          const cyc = ((time + s.delay) % 0.9) / 0.9;
          pp.copy(blade);
          pp.x += (i - 11) * 0.03; pp.y -= cyc * cyc * 1.2; pp.z += 0.02;
          sc.setScalar(wipe && time > 1.0 && pp.y > floor ? 1 - cyc * 0.4 : 0);
        }
        drips.setMatrixAt(i, m4.compose(pp, qq.identity(), sc));
      }
      drips.instanceMatrix.needsUpdate = true;
      if (time < 2.7) {
        if (!act) man.look.target = stuckW;
        if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); }
        else {
          const slide = easeOutCubic(segment(time, drift.dur, drift.dur + 0.8)) * 0.15;
          planeCtl.set(_p.copy(stuckW).addScaledVector(UP, 0.15 - slide), restQ, REST_LEN);
        }
      } else if (held) planeCtl.set(held.position, held.quaternion, held.size);
      else {
        man.arms.L.hand.getWorldPosition(pocket);
        const toPocket = smoother(segment(time, 4.8, 5.3));
        if (toPocket > 0) {
          _v.set(0.07, 0.3, 0.16);
          man.chest.localToWorld(_v);
          pocket.lerp(_v, toPocket);
        }
        man.look.target = planeCtl.plane.position;
        _q.copy(restQ).multiply(qq.setFromAxisAngle(FWD, Math.sin(time * 1.3) * 0.08));
        planeCtl.set(pocket, _q, REST_LEN * (1 - toPocket * 0.45));
      }
    };
  }

  // ------------------------------------------------------------ café table
  function* cafeTable() {
    const top = 0.74;
    const iron = 0x3a3a42;
    const parts = [
      // wrought-iron base: a domed foot, three scrolled legs, a column with collars
      lathe([[0, 0], [0.2, 0], [0.2, 0.012], [0.1, 0.04], [0.04, 0.07], [0, 0.075]], iron, { seg: 24 }),
      limb([0, 0, 0], [0, top, 0], 0.022, iron),
      torus(0.03, 0.008, iron, { pos: [0, 0.32, 0], rot: [Math.PI / 2, 0, 0] }),
      torus(0.03, 0.008, iron, { pos: [0, 0.62, 0], rot: [Math.PI / 2, 0, 0] }),
      lathe([[0, 0], [0.05, 0], [0.12, 0.02], [0.13, 0.025], [0, 0.025]], iron, { pos: [0, top - 0.035, 0], seg: 20 }),
      // a marble top (veined), its brass edge band
      marble(cyl(0.36, 0.36, 0.03, 0xf1ece4, { pos: [0, top, 0], seg: 40 })),
      torus(0.36, 0.012, 0xb8a89a, { pos: [0, top, 0], rot: [Math.PI / 2, 0, 0], tseg: 48 }),
      // plate (with a rim) + a layered croissant
      lathe([[0, 0], [0.07, 0], [0.085, 0.012], [0.092, 0.016], [0.088, 0.018], [0.075, 0.008], [0, 0.008]], 0xffffff, { pos: [0.03, top + 0.015, 0.19], seg: 28 }),
      ...croissant([0.03, top + 0.04, 0.19], 0.3),
      ...[[0.1, 0.205], [0.085, 0.245], [-0.03, 0.14]].map(([x, z], i) => ell([0.006, 0.003, 0.005], 0xe0a95a, [x, top + 0.026, z], [0, i, 0], 6)), // flakes
      // bud vase with a sprig: glass, a water line, three blooms and a leaf
      lathe([[0, 0], [0.025, 0], [0.03, 0.04], [0.015, 0.09], [0.018, 0.11], [0, 0.11]], 0x8fb8c8, { pos: [-0.2, top + 0.015, -0.14] }),
      cyl(0.026, 0.026, 0.003, 0xc8e2ea, { pos: [-0.2, top + 0.05, -0.14] }),
      limb([-0.2, top + 0.1, -0.14], [-0.19, top + 0.24, -0.13], 0.004, 0x5f8a4a, 5),
      limb([-0.2, top + 0.1, -0.14], [-0.23, top + 0.2, -0.15], 0.003, 0x5f8a4a, 5),
      limb([-0.2, top + 0.1, -0.14], [-0.17, top + 0.19, -0.16], 0.003, 0x5f8a4a, 5),
      ell([0.012, 0.025, 0.004], 0x6f9a5a, [-0.215, top + 0.15, -0.13], [0, 0.3, 0.6]),
      ...bloom([-0.19, top + 0.25, -0.13], 0.03, 0xe98aa0, 0xf6d36a),
      ...bloom([-0.23, top + 0.205, -0.15], 0.02, 0xf4ead8, 0xf2c14e),
      ...bloom([-0.17, top + 0.195, -0.16], 0.018, 0xf3b8c4, 0xf6d36a),
      // a folded napkin with a stripe, a sugar bowl with two cubes, a little menu card
      detail(box([0.13, 0.006, 0.13], 0xf7f3ea, [0.2, top + 0.018, 0.12], [0, 0.5, 0]), D.WEAVE, 0.6, 3, 3),
      box([0.13, 0.0065, 0.012], 0x5c8fa8, [0.2 + Math.sin(0.5) * 0.045, top + 0.0185, 0.12 + Math.cos(0.5) * 0.045], [0, 0.5, 0]),
      lathe([[0, 0], [0.03, 0], [0.04, 0.03], [0.035, 0.032], [0, 0.032]], 0xf4efe8, { pos: [-0.05, top + 0.015, -0.24], seg: 18 }),
      box([0.018, 0.018, 0.018], 0xfffdf8, [-0.055, top + 0.05, -0.24], [0.1, 0.3, 0.1]),
      box([0.018, 0.018, 0.018], 0xfffdf8, [-0.04, top + 0.047, -0.235], [0.2, 0.9, 0]),
      box([0.09, 0.11, 0.004], 0xf2e6cc, [0.07, top + 0.065, -0.27], [-0.22, 0.25, 0]),
      box([0.09, 0.11, 0.004], 0xf2e6cc, [0.072, top + 0.065, -0.3], [0.22, 0.25, 0]),
      box([0.06, 0.012, 0.005], 0x8a4f3e, [0.068, top + 0.09, -0.262], [-0.22, 0.25, 0]),
      box([0.05, 0.004, 0.005], 0x9a8a78, [0.069, top + 0.065, -0.261], [-0.22, 0.25, 0]),
      box([0.05, 0.004, 0.005], 0x9a8a78, [0.07, top + 0.05, -0.259], [-0.22, 0.25, 0]),
    ];
    // the other cup (static)
    parts.push(...cup([0.17, top + 0.015, -0.1], 0xf4efe8, -0.6));
    // two bistro chairs facing the table: rattan seats, bentwood backs
    yield;
    for (const sx of [-1, 1]) {
      const cx = sx * 0.66, cz = -0.12;
      parts.push(detail(cyl(0.2, 0.2, 0.035, 0xa98354, { pos: [cx, 0.46, cz], seg: 28 }), D.WEAVE, 0.9, 16, 2));
      parts.push(torus(0.2, 0.012, 0x9a6a3e, { pos: [cx, 0.478, cz], rot: [Math.PI / 2, 0, 0], tseg: 32 }));
      for (const [dx, dz] of [[0.14, 0.14], [-0.14, 0.14], [0.14, -0.14], [-0.14, -0.14]]) {
        parts.push(limb([cx + dx * 1.1, 0, cz + dz * 1.1], [cx + dx * 0.8, 0.45, cz + dz * 0.8], 0.012, iron, 6));
      }
      parts.push(torus(0.13, 0.007, iron, { pos: [cx, 0.17, cz], rot: [Math.PI / 2, 0, 0], tseg: 24 }));
      parts.push(torus(0.19, 0.016, 0x9a6a3e, { arc: Math.PI, pos: [cx + sx * 0.17, 0.75, cz], rot: [0, Math.PI / 2, 0], tseg: 24 }));
      for (const dz of [-0.12, 0, 0.12]) parts.push(limb([cx + sx * 0.17, 0.47, cz + dz], [cx + sx * 0.17, 0.75 + (dz === 0 ? 0.19 : 0.14), cz + dz], 0.009, 0x9a6a3e, 6));
    }
    yield;
    group.add(makeMesh(parts, material, owner));
    yield;
    const cupNear = new THREE.Group();
    cupNear.position.set(-0.15, top + 0.015, 0.06);
    cupNear.add(makeMesh(cup([0, 0, 0], 0xe7f0ee, 0.5), material, owner));
    group.add(cupNear);

    // steam: soft sprites rising from both cups
    const steamTex = softDotTexture();
    const steamMat = new THREE.MeshBasicMaterial({ map: steamTex, transparent: true, opacity: 0.022, depthWrite: false });
    extraMaterials.push(steamMat);
    owner.textures = [steamTex];
    const steamGeo = new THREE.PlaneGeometry(0.15, 0.15);
    owner.geos.push(steamGeo);
    const S = 10;
    const steam = new THREE.InstancedMesh(steamGeo, steamMat, S);
    steam.frustumCulled = false;
    group.add(steam);
    instanced.push(steam);
    const cups = [new THREE.Vector3(-0.15, top + 0.09, 0.06), new THREE.Vector3(0.17, top + 0.09, -0.1)];

    const rest = new THREE.Vector3(0.02, top + 0.03, -0.03);
    const restQ = flatQuat(new THREE.Vector3(-0.5, 0, 1).applyQuaternion(group.quaternion), new THREE.Quaternion(), 0.05);
    const drift = makeDriftL(startPlane, local(rest.x, rest.y, rest.z), restQ, side, dur(1.2));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.3, t0: drift.dur - 0.1, t1: drift.dur + 0.5 });
    aim(0, top + 0.02, 0);
    const m4 = new THREE.Matrix4(), pp = new THREE.Vector3(), sc = new THREE.Vector3(), camQ = new THREE.Quaternion(), gq = new THREE.Quaternion();
    const roll = new THREE.Quaternion();
    return (time) => {
      const land = time - drift.dur;
      // the near cup jiggles when the letter lands
      const j = land > 0 ? Math.sin(land * 26) * 0.08 * Math.exp(-land * 5) : 0;
      cupNear.rotation.set(j, 0, -j * 0.7);
      // steam: billboards that rise, curl and fade by shrinking; a puff blows aside on landing
      gq.copy(group.quaternion).invert();
      camQ.copy(gq).multiply(camera.quaternion);
      for (let i = 0; i < S; i++) {
        const c = cups[i % 2];
        const k = ((time * 0.33 + i / S) % 1);
        const blow = land > 0 ? Math.exp(-land * 1.6) * 0.18 : 0;
        pp.set(c.x + Math.sin(time * 1.3 + i * 1.7 + k * 4) * 0.025 * k + blow * k, c.y + k * 0.3, c.z + Math.cos(time + i + k * 3) * 0.012 * k);
        sc.setScalar(Math.sin(k * Math.PI) * (0.5 + k * 1.6));
        roll.setFromAxisAngle(FWD, i + time * 0.3 * (i % 2 ? 1 : -1));
        steam.setMatrixAt(i, m4.compose(pp, _q.copy(camQ).multiply(roll), sc));
      }
      steam.instanceMatrix.needsUpdate = true;
      if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); }
      else {
        // a short slide and a soft settle
        const sl = easeOutCubic(segment(land, 0, 0.5));
        _p.copy(rest).add(_v.set(-0.06 * (1 - sl), 0, 0));
        planeCtl.set(_p.applyQuaternion(group.quaternion).add(group.position), restQ, REST_LEN);
      }
    };
  }

  /** Cup on a rimmed saucer: a spoon, coffee with a latte-art heart, a handle (turned by `turn`). */
  function cup(at, color, turn = 0) {
    const [x, y, z] = at;
    const out = [
      lathe([[0, 0], [0.05, 0], [0.066, 0.008], [0.072, 0.012], [0.068, 0.014], [0.05, 0.006], [0, 0.006]], 0xffffff, { pos: [x, y, z], seg: 28 }),
      lathe([[0, 0], [0.03, 0], [0.04, 0.012], [0.044, 0.055], [0.046, 0.065], [0.04, 0.065], [0.038, 0.058], [0, 0.058]], color, { pos: [x, y + 0.01, z], seg: 24 }),
      cyl(0.038, 0.038, 0.003, 0x6a432c, { pos: [x, y + 0.064, z], seg: 24 }),
      cyl(0.03, 0.03, 0.0032, 0xa0704a, { pos: [x, y + 0.0642, z], seg: 20 }),   // crema
      // the heart: two lobes and a point
      ell([0.009, 0.0015, 0.008], 0xf6ead6, [x - 0.007, y + 0.0665, z - 0.004]),
      ell([0.009, 0.0015, 0.008], 0xf6ead6, [x + 0.007, y + 0.0665, z - 0.004]),
      ell([0.005, 0.0015, 0.011], 0xf6ead6, [x, y + 0.0665, z + 0.006]),
      torus(0.018, 0.006, color, { pos: [x + Math.cos(turn) * 0.048, y + 0.045, z - Math.sin(turn) * 0.048], rot: [0, turn, 0] }),
      // teaspoon on the saucer
      limb([x + Math.cos(turn + 1.2) * 0.03, y + 0.012, z - Math.sin(turn + 1.2) * 0.03], [x + Math.cos(turn + 1.2) * 0.075, y + 0.016, z - Math.sin(turn + 1.2) * 0.075], 0.0035, 0xc9ccd0, 4),
      ell([0.011, 0.003, 0.008], 0xc9ccd0, [x + Math.cos(turn + 1.2) * 0.025, y + 0.011, z - Math.sin(turn + 1.2) * 0.025], [0, turn + 1.2, 0]),
    ];
    return out;
  }

  /** A crescent of tapering, flaky segments (long across the arc) with darker folds between them. */
  function croissant([x, y, z], rot) {
    const out = [];
    const n = 9;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1), a = Math.PI * (0.1 + u * 1.0) + rot;
      const fat = Math.pow(Math.sin(u * Math.PI), 0.8) * 0.85 + 0.15;
      const px = x + Math.cos(a) * 0.052, pz = z + Math.sin(a) * 0.04;
      // local x is radial (across the crescent), z along it
      out.push(ell([0.026 * fat + 0.007, 0.017 * fat + 0.005, 0.012], i % 2 ? 0xd99a4e : 0xe6ae62, [px, y - 0.008 + 0.012 * fat, pz], [0, -a, 0], 12));
      if (i > 0 && i < n - 1) out.push(ell([0.024 * fat + 0.006, 0.016 * fat + 0.004, 0.0035], 0xa8682e, [x + Math.cos(a + 0.17) * 0.052, y - 0.008 + 0.012 * fat, z + Math.sin(a + 0.17) * 0.04], [0, -a - 0.17, 0], 8));
    }
    return out;
  }

  /** A small flower: a ring of petals around a centre, facing up-ish. */
  function bloom([x, y, z], r, petal, centre) {
    const out = [ell([r * 0.32, r * 0.22, r * 0.32], centre, [x, y + r * 0.08, z], null, 8)];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      out.push(ell([r * 0.48, r * 0.14, r * 0.3], petal, [x + Math.cos(a) * r * 0.5, y, z + Math.sin(a) * r * 0.5], [0, -a, 0.25], 8));
    }
    return out;
  }

  // ------------------------------------------------------------ tree
  function* tree() {
    const worldTree = !!plan.worldTree;
    const parts = [];
    let catchLocal;
    const branch = new THREE.Group();
    const bark = (g, ru = 3, rv = 4) => detail(g, D.HAIR, 0.75, ru, rv);
    const greens = [0x6f9a5a, 0x86ad62, 0x5d8750, 0x7aa35c];
    let nestAt = null;
    if (!worldTree) {
      // a small park tree with a low branch reaching toward the camera
      parts.push(bark(lathe([[0.16, 0], [0.12, 0.15], [0.1, 1.2], [0.085, 2.2], [0.05, 2.6], [0, 2.65]], 0x7a5a44, { seg: 12 }), 4, 6));
      parts.push(bark(limb([0, 1.9, 0], [-0.6, 2.5, -0.2], 0.05, 0x7a5a44), 2, 3));
      parts.push(bark(limb([0, 2.1, 0], [0.55, 2.7, -0.1], 0.045, 0x7a5a44), 2, 3));
      for (const [a, r] of [[0.4, 0.22], [2.4, 0.2], [4.3, 0.21]]) parts.push(bark(limb([0, 0.08, 0], [Math.cos(a) * r, 0.0, Math.sin(a) * r], 0.04, 0x6e5040), 1, 1)); // roots
      parts.push(ell([0.025, 0.035, 0.012], 0x4a3628, [0, 0.9, 0.105]));                                                          // a knot hole
      const blobs = [[0, 3.0, 0, 0.85], [-0.6, 2.7, -0.2, 0.6], [0.6, 2.85, -0.1, 0.62], [0.1, 3.5, -0.1, 0.6], [-0.25, 2.65, 0.4, 0.5], [0.35, 2.5, 0.35, 0.45]];
      blobs.forEach(([x, y, z, r], i) => {
        parts.push(paintIco(new THREE.IcosahedronGeometry(r, 1), greens[i % greens.length], [x, y, z]));
      });
      branch.position.set(0.05, 1.45, 0.05);
      branch.add(makeMesh([
        bark(limb([0, 0, 0], [0.5, 0.17, 0.32], 0.034, 0x7a5a44), 2, 3),
        bark(limb([0.5, 0.17, 0.32], [0.85, 0.3, 0.4], 0.022, 0x7a5a44), 2, 2),
        bark(limb([0.62, 0.22, 0.36], [0.7, 0.4, 0.2], 0.014, 0x7a5a44), 1, 2),
        ...[[0.92, 0.38, 0.38, 0.13], [0.72, 0.47, 0.17, 0.11], [1.0, 0.27, 0.48, 0.09]].map(([x, y, z, r], i) => paintIco(new THREE.IcosahedronGeometry(r, 1), greens[(i + 1) % 4], [x, y, z])),
        // a robin's nest in the crook of the low branch, riding its sway
        ...nest(new THREE.Vector3(0.2, 0.085, 0.13), 0.8),
      ], material, owner));
      group.add(branch);
      catchLocal = new THREE.Vector3(0.05 + 0.42, 1.45 + 0.19, 0.05 + 0.27);
    } else {
      // world tree: the letter is tucked onto the canopy's edge facing the
      // camera (the plan found that edge in the drawn leaves: group origin)
      catchLocal = new THREE.Vector3(0, 0, 0);
      nestAt = new THREE.Vector3(-0.42, 0.16, -0.18);
      parts.push(bark(limb([-0.85, 0.02, -0.3], [-0.2, 0.12, -0.12], 0.03, 0x7a5a44), 2, 3)); // a bough to hold the nest
    }
    if (worldTree) parts.push(...nest(nestAt));
    group.add(makeMesh(parts.map(ensureUv), material, owner));
    yield;

    // falling leaves
    const leafGeo = new THREE.CircleGeometry(0.035, 6);
    leafGeo.scale(1, 0.6, 1);
    owner.geos.push(leafGeo);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide });
    extraMaterials.push(leafMat);
    const NL = 12;
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, NL);
    leaves.frustumCulled = false;
    const lc = new THREE.Color();
    const leafSeeds = Array.from({ length: NL }, (_, i) => {
      leaves.setColorAt(i, lc.set([0x86ad62, 0xc9b453, 0x6f9a5a, 0xe0a24a][i % 4]));
      return { x: (Math.random() - 0.5) * 1.2, z: (Math.random() - 0.5) * 0.8, d: Math.random() * 1.5, sp: 0.35 + Math.random() * 0.3, ph: Math.random() * 6 };
    });
    group.add(leaves);
    instanced.push(leaves);

    // fluttering leaves on the canopy: little cards on stems that flicker in the breeze
    // (those on the low branch ride with it as it sways)
    const cardGeo = new THREE.CircleGeometry(0.055, 7);
    cardGeo.scale(0.62, 1, 1);
    cardGeo.translate(0, 0.04, 0);             // pivot at the stem
    owner.geos.push(cardGeo);
    // a world tree's crown, where the camera sees it, is dressed in leaves (the plan
    // found those spots on the drawn canopy): a close-up reads as foliage, not facets
    const dress = worldTree ? (plan.dress ?? []).slice(0, 900) : [];
    const NC0 = worldTree ? 70 : 150;
    const NC = NC0 + dress.length;
    // cards catch the light through the leaf (a little self-light keeps them from reading as holes)
    const cardMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: worldTree ? 0.9 : 0.7, side: THREE.DoubleSide, emissive: new THREE.Color(0x000000) });
    extraMaterials.push(cardMat);
    const cards = new THREE.InstancedMesh(cardGeo, cardMat, NC);
    cards.frustumCulled = false;
    const cardSeeds = [];
    const blobsForCards = worldTree
      ? [[-0.3, 0.2, -0.45, 0.5]]
      : [[0, 3.0, 0, 0.85], [-0.6, 2.7, -0.2, 0.6], [0.6, 2.85, -0.1, 0.62], [-0.25, 2.65, 0.4, 0.5], [0.35, 2.5, 0.35, 0.45]];
    const branchBlobs = worldTree ? [] : [[0.92, 0.38, 0.38, 0.13], [0.72, 0.47, 0.17, 0.11], [1.0, 0.27, 0.48, 0.09]];
    const dir = new THREE.Vector3();
    for (let i = 0; i < NC0; i++) {
      const onBranch = branchBlobs.length && i % 5 === 0;
      const src = onBranch ? branchBlobs[i % branchBlobs.length] : blobsForCards[i % blobsForCards.length];
      // spread on the camera-facing half of the blob
      dir.set(Math.random() - 0.5, Math.random() - 0.3, Math.random() * 0.9 + 0.1).normalize();
      const r = src[3] * (0.95 + Math.random() * 0.12);
      cards.setColorAt(i, lc.set([0x7fae58, 0x94bb5e, 0x6c9a50, 0xaab85c][i % 4]).multiplyScalar(0.85 + Math.random() * 0.3));
      cardSeeds.push({
        onBranch,
        p: new THREE.Vector3(src[0] + dir.x * r, src[1] + dir.y * r, src[2] + dir.z * r),
        yaw: Math.atan2(dir.x, dir.z) + (Math.random() - 0.5) * 1.2, tilt: -0.4 + Math.random() * 0.9, roll: (Math.random() - 0.5) * 1.6,
        ph: Math.random() * 6.28, f: 5 + Math.random() * 5, a: 0.18 + Math.random() * 0.3,
      });
    }
    if (dress.length) {
      group.updateMatrixWorld(true);
      const inv = group.quaternion.clone().invert();
      const pal = plan.blossom ? [0xf2b8c6, 0xf6d2dc, 0xe89fb4, 0xfbe6ea, 0xf0a6bc] : [0x6f9450, 0x82a457, 0x9cb862, 0x638a48, 0x8fae5a, 0xa8c46c];
      const own = plan.tree;
      const n = new THREE.Vector3();
      for (let k = 0; k < dress.length; k++) {
        if (k % 150 === 149) yield;
        const d = dress[k];
        const i = NC0 + k;
        // face out of the crown and half toward the camera (no edge-on glints)
        n.copy(d.n).applyQuaternion(inv).add(_v.set(0, 0.1, 1)).normalize();
        const p = group.worldToLocal(d.p.clone()).addScaledVector(n, 0.025 + Math.random() * 0.05);
        // lighter toward the top of the crown (sun-kissed), darker underneath, like the world's own
        const hy = own ? THREE.MathUtils.clamp((d.p.y - (own.y - own.r)) / (2 * own.r), 0, 1) : 0.5;
        cards.setColorAt(i, lc.set(pal[Math.floor(Math.random() * pal.length)]).multiplyScalar((0.92 + 0.45 * hy) * (0.9 + Math.random() * 0.25)));
        const big = 1.35 + Math.random() * 0.9;
        cardSeeds.push({
          onBranch: false, p, sc: new THREE.Vector3(big, big, big),
          yaw: Math.atan2(n.x, n.z) + (Math.random() - 0.5) * 0.7, tilt: -Math.asin(THREE.MathUtils.clamp(n.y, -1, 1)) + (Math.random() - 0.5) * 0.6,
          roll: Math.random() * Math.PI * 2,
          ph: Math.random() * 6.28, f: 4 + Math.random() * 4, a: 0.1 + Math.random() * 0.2,
        });
      }
    }
    group.add(cards);
    instanced.push(cards);

    // a robin comes to see
    yield;
    const cast = castAsset('robin');
    const bird = cast ? createModelBird(cast, { soft: material, robin: true }) : yield* createBirdSteps(material, owner, { robin: true });
    if (cast) (owner.people ??= []).push(bird);
    yield;
    const stage = new THREE.Group(); // the modelled robin is made in the pigeon's scale and plays about his perch
    if (cast) stage.scale.setScalar(ROBIN_SCALE); else bird.root.scale.setScalar(0.75);
    stage.add(bird.root);
    group.add(stage);

    const catchW = () => local(catchLocal.x, catchLocal.y, catchLocal.z);
    const restQ = flatQuat(new THREE.Vector3(1, 0, 0.6).applyQuaternion(group.quaternion), new THREE.Quaternion(), -0.25);
    const drift = makeDriftL(startPlane, catchW(), restQ, side, dur(1.2));
    drift.captureStart(startQuat);
    Object.assign(crumple, { k: 0.45, t0: drift.dur - 0.1, t1: drift.dur + 0.4 });
    shot.focus.copy(catchW());
    const perch = worldTree ? catchLocal.clone().add(new THREE.Vector3(0.26, 0.02, -0.02)) : new THREE.Vector3(0.82, 1.765, 0.43);
    bird.root.rotation.y = Math.PI; // faces the letter (-X)
    const birdFrom = perch.clone().add(new THREE.Vector3(2.2, 1.6, -1.2));
    const birdCtrl = birdFrom.clone().lerp(perch, 0.5).add(new THREE.Vector3(0, 0.6, 0));
    let act = null;
    if (cast) {
      bird.root.rotation.y = 0;
      stage.position.copy(perch); stage.rotation.y = Math.PI; stage.updateMatrix();
      const inv = stage.matrix.clone().invert();
      if (worldTree) { // the twig that holds the letter, and him: it leaves the crown behind and comes out past the letter
        const pt = (x, y, z) => [x * ROBIN_TWIG, y * ROBIN_TWIG, z * ROBIN_TWIG];
        const twig = makeMesh([
          limb(pt(1.25, -0.16, 0.30), pt(0.62, -0.10, 0.10), 0.017, 0x4d3a2c, 8), limb(pt(0.62, -0.10, 0.10), pt(0.24, -0.045, 0.03), 0.013, 0x54402f, 8),
          limb(pt(0.24, -0.045, 0.03), pt(-0.06, -0.010, 0), 0.0105, 0x5a4533, 8), limb(pt(-0.06, -0.010, 0), pt(-0.26, 0.05, -0.04), 0.007, 0x64503a, 6),
          limb(pt(-0.10, 0, -0.01), pt(-0.17, -0.07, 0.07), 0.005, 0x64503a, 6), limb(pt(0.40, -0.07, 0.05), pt(0.30, 0.05, 0.16), 0.006, 0x64503a, 6),
        ], material, owner);
        stage.add(twig);
      }
      act = createRobinAct(bird, { from: birdFrom.clone().applyMatrix4(inv), ctrl: birdCtrl.clone().applyMatrix4(inv) });
    }
    const m4 = new THREE.Matrix4(), pp = new THREE.Vector3(), qq = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1), eu = new THREE.Euler();
    const HEAD = [[0, 0], [2.4, 0], [2.6, 0.45], [3.2, 0.45], [3.4, -0.35], [3.9, -0.35], [4.2, 0]];
    const ONE = new THREE.Vector3(1, 1, 1);
    return (time, dt, palette) => {
      if (palette) {
        cardMat.emissive.copy(palette.hemiSky).lerp(palette.sunColor, 0.3).multiplyScalar(dress.length ? 0.03 : 0.05);
        // lit like the world's own crowns (the props material's tint)
        if (dress.length && palette.buildingTint) cardMat.color.copy(palette.buildingTint);
      }
      const sway = Math.sin(time * 1.6) * 0.05 + (time > drift.dur ? Math.sin((time - drift.dur) * 9) * 0.12 * Math.exp(-(time - drift.dur) * 2.5) : 0);
      branch.rotation.x = -sway;
      branch.updateMatrix();
      for (let i = 0; i < NL; i++) {
        const s = leafSeeds[i];
        const k = ((time * s.sp * 0.4 + s.d) % 1.6);
        pp.set(catchLocal.x + s.x + Math.sin(time * 1.5 + s.ph) * 0.15, catchLocal.y + 0.7 - k * 1.8, catchLocal.z + s.z);
        const vis = pp.y > -0.2 + (worldTree ? -8 : 0);
        eu.set(time * 2 + s.ph, time * 1.3 + s.ph, Math.sin(time * 3 + s.ph));
        sc.setScalar(vis ? 1 : 0);
        leaves.setMatrixAt(i, m4.compose(pp, qq.setFromEuler(eu), sc));
      }
      leaves.instanceMatrix.needsUpdate = true;
      // canopy cards flutter: a fast flicker riding a slow gust
      const gust = 0.6 + 0.4 * Math.sin(time * 0.7);
      for (let i = 0; i < NC; i++) {
        const s = cardSeeds[i];
        const fl = Math.sin(time * s.f + s.ph) * s.a * gust + Math.sin(time * 1.3 + s.ph) * 0.1;
        eu.set(s.tilt + fl, s.yaw, s.roll + fl * 0.6, 'YXZ');
        m4.compose(s.p, qq.setFromEuler(eu), s.sc ?? ONE);
        if (s.onBranch) m4.premultiply(branch.matrix);
        cards.setMatrixAt(i, m4);
      }
      cards.instanceMatrix.needsUpdate = true;
      eu.order = 'XYZ';
      // robin flies in at ~1.5 s, lands, hops closer, tilts its head at the letter
      if (act) {
        stage.position.y = perch.y + sway * 0.6 * segment(time, 2.25, 2.4);
        bird.fill(palette);
        act.step(time, dt);
      } else {
        const fl = segment(time, 1.3, 2.3);
        bezier3(birdFrom, birdCtrl, perch, easeInOutSine(fl), bird.root.position);
        bird.root.position.y += -Math.sin(fl * Math.PI) * 0.05 + sway * 0.6 * (fl >= 1 ? 1 : 0);
        bird.root.visible = time > 1.3;
        const flap = fl < 1 ? Math.sin(time * 36) * 0.9 : 0;
        bird.wings[0].rotation.x = -flap; bird.wings[1].rotation.x = flap;
        const hop = segment(time, 2.7, 3.0);
        bird.root.position.x -= Math.min(1, hop) * 0.07;
        bird.root.position.y += Math.sin(hop * Math.PI) * 0.04;
        bird.head.rotation.x = sampleTrack(HEAD, time);
      }
      if (time < drift.dur) { const { p, q } = drift.at(time); planeCtl.set(p, q, lenAt(time, drift.dur)); }
      else {
        _p.copy(catchLocal).add(_v.set(0, -sway * 0.6, sway * 0.15));
        planeCtl.set(_p.applyQuaternion(group.quaternion).add(group.position), _q.copy(restQ).multiply(qq.setFromAxisAngle(FWD, sway * 0.8)), REST_LEN);
      }
    };
  }

  /** A robin's nest: woven twigs, a soft lining, three blue eggs, a few stray twigs. */
  function nest(at, k = 1) {
    const [nx, ny, nz] = at.toArray();
    const out = [
      detail(torus(0.075 * k, 0.035 * k, 0x8a6a48, { pos: [nx, ny + 0.03 * k, nz], rot: [Math.PI / 2, 0, 0], scale: [1, 1, 0.8], seg: 10, tseg: 22 }), D.HAIR, 1, 10, 2),
      detail(ell([0.08 * k, 0.04 * k, 0.08 * k], 0x6e5236, [nx, ny + 0.015 * k, nz]), D.HAIR, 1, 8, 2),
      detail(ell([0.058 * k, 0.02 * k, 0.058 * k], 0xb89a74, [nx, ny + 0.04 * k, nz]), D.FUR, 0.9, 2, 2),
    ];
    for (let i = 0; i < 3; i++) {
      const a = i * 2.2;
      out.push(ell([0.017 * k, 0.022 * k, 0.017 * k], 0x9fd4d8, [nx + Math.cos(a) * 0.022 * k, ny + 0.058 * k, nz + Math.sin(a) * 0.022 * k], [0.5 * Math.sin(a), 0, 1.2 + 0.3 * Math.cos(a)], 10));
    }
    for (let i = 0; i < 7; i++) {
      const a = i * 0.9, r = 0.08 * k;
      out.push(limb([nx + Math.cos(a) * r, ny + (0.03 + (i % 3) * 0.012) * k, nz + Math.sin(a) * r], [nx + Math.cos(a + 0.9) * (r + 0.05 * k), ny + (0.02 + (i % 2) * 0.03) * k, nz + Math.sin(a + 0.9) * (r + 0.05 * k)], 0.003, 0x7a5a3e, 4));
    }
    return out;
  }

  function dur(base) {
    const h = Math.abs(startPlane.y - Math.max(floorY, group.position.y - 2));
    return THREE.MathUtils.clamp(base + h * 0.06, base, base + 0.9);
  }
  function lenAt(time, d) {
    return THREE.MathUtils.lerp(planeCtl.length, REST_LEN, smoother(segment(time, 0, d)));
  }

  // ------------------------------------------------------------ shared update
  const camGoal = new THREE.Vector3(), lookGoal = new THREE.Vector3();
  function update(dt, palette) {
    if (disposed) return;
    t += dt;
    // still falling: the scene is there, its clock runs up to 0 as the letter settles
    if (fall && !clockSet) { clockSet = true; t = Math.min(0, fallTime() - (fall.settle - takeOver)); }
    tintSoftMaterial(material, palette, { rim: 0.25, fill: 0.06 });
    if (stoneMat) tintSoftMaterial(stoneMat, palette, { rim: 0.03, fill: 0.06, key: 0.03 });
    vg(t, dt, palette);
    const creased = smoother(segment(t, crumple.t0, crumple.t1));
    planeCtl.crumple?.(fall ? THREE.MathUtils.lerp(impactCrumple(fall, fallTime()), crumple.k, creased) : crumple.k * creased);
    // camera: ease from wherever the chase left it to the framed shot, then a
    // slow orbit that eases to a stop before anything could come between
    shotPosition(shot.focus, toCam, shot, camGoal, orbitAt(t, shot.sweep));
    // the subject where the plan framed it (dog, pigeon: the lower third, the view level)
    composeLook(camGoal, shot.focus, shot.frameY ?? 0, camera?.fov ?? 60, lookGoal);
    if (lookExtraW > 0) lookGoal.lerp(lookExtra, lookExtraW);
    if (cut) {
      // the dip: the haze rises over the held frame, the camera cuts under it, the haze clears
      const k = cut.update(t, palette);
      if (director.mine) director.blend(camGoal, lookGoal, k, k);
    } else {
      const w = easeInOutCubic(segment(t, 0.1, 1.7));
      if (director.mine) director.blend(camGoal, lookGoal, w, easeInOutCubic(segment(t, 0.0, 1.4)));
    }
    if (t >= VIGNETTE_RESOLVE) settle();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.remove(group);
    cut?.dispose();
    for (const p of owner.people ?? []) p.dispose();
    for (const g of owner.geos) g.dispose();
    for (const m of extraMaterials) m.dispose();
    for (const im of instanced) im.dispose();
    for (const tx of owner.textures ?? []) tx?.dispose();
    material.dispose();
    settle();
  }

  return { update, dispose, focus: shot.focus };
}

/**
 * A soft dip to the haze for a cut: a full-screen veil in the sky's horizon
 * colour. update(t) returns 0 before the cut (hold the old frame) and 1 after.
 */
const DIP_OUT = 0.32, DIP_IN = 0.5;
function createDip(scene) {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xf3e6d2) }, uOpacity: { value: 0 } },
    vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; void main() { gl_FragColor = vec4(uColor, uOpacity); }',
    transparent: true, depthTest: false, depthWrite: false,
  });
  const veil = new THREE.Mesh(geo, mat);
  veil.frustumCulled = false;
  veil.renderOrder = 10000;
  scene.add(veil);
  return {
    update(t, palette) {
      if (palette?.skyHorizon) mat.uniforms.uColor.value.copy(palette.skyHorizon).lerp(palette.fogColor ?? palette.skyHorizon, 0.5);
      const a = t < DIP_OUT ? smoother(t / DIP_OUT) : 1 - smoother(Math.min(1, (t - DIP_OUT) / DIP_IN));
      mat.uniforms.uOpacity.value = a;
      veil.visible = a > 0.002;
      return t < DIP_OUT ? 0 : 1;
    },
    dispose() { scene.remove(veil); geo.dispose(); mat.dispose(); },
  };
}

// ------------------------------------------------------------------ small helpers
// World fountains (world/props.js): basin water disc top at f.y + 0.43, stone rim
// 0.55 to 0.65 high, central column + falling sheet within ~1.12 m of the centre.
export const FOUNTAIN_WATER = FOUNTAIN_GEO.water;

/**
 * Water level for a letter in a fountain. For a world fountain it also moves L
 * (in place) onto open water, halfway between the falling sheet and the rim,
 * on the side it fell (toCam if it fell on the column). Rivers keep `ground`.
 * out (optional) receives {f}: the world fountain used, if any.
 * (The vignette itself plans with vignetteFrame.js, which also turns the spot
 * toward a clear camera; this is the simple, camera-less version.)
 */
export function fountainWater(world, L, toCam, ground, surface, out = null) {
  const f = fountainNear(world, L);
  if (f) {
    let dx = L.x - f.x, dz = L.z - f.z;
    let len = Math.hypot(dx, dz);
    if (len < 1e-3) { dx = toCam.x; dz = toCam.z; len = Math.hypot(dx, dz) || 1; }
    const rad = fountainRadius(f);
    L.x = f.x + (dx / len) * rad;
    L.z = f.z + (dz / len) * rad;
    if (out) out.f = f;
    return (f.y ?? 0) + FOUNTAIN_WATER;
  }
  if (surface === 'fountain') return ground + FOUNTAIN_WATER;
  return ground;
}

/**
 * Carved dressing for a world fountain (world/props.js `fountain`): an
 * 18-sided basin wall (outer radius r + 0.25, 0.55 high) under a rim ring
 * (outer r + 0.35, from 0.55 to 0.65). Every piece sits on a facet's flat
 * face (or on a corner), so nothing floats off the polygon or sinks into it.
 * Geometry around the fountain's centre, world axes, world heights.
 */
export function fountainCarving(f) { return runSync(fountainCarvingSteps(f)); }

/** fountainCarving as a generator (yields a few dozen pieces at a time). */
export function* fountainCarvingSteps(f) {
  const G = FOUNTAIN_GEO;
  const N = G.seg, fy = f.y ?? 0;
  const half = Math.PI / N, cosH = Math.cos(half);
  const Rb = f.r + G.baseOut, Ro = f.r + G.rimOut;
  const stone = 0xc9b89c, stone2 = 0xb3a286, stone3 = 0xd6c6aa, leaf = 0xbfae8e;
  const out = [];
  // a point on facet k of a polygon with vertex radius R: u in [-1, 1] across
  // the face, d meters out of the face; and the yaw that turns local +z out of it
  const P = (k, R, u, y, d) => {
    const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2, am = (a0 + a1) / 2;
    const w = (u + 1) / 2;
    const x = Math.cos(a0) * R * (1 - w) + Math.cos(a1) * R * w + Math.cos(am) * d;
    const z = Math.sin(a0) * R * (1 - w) + Math.sin(a1) * R * w + Math.sin(am) * d;
    return [x, fy + y, z];
  };
  const yawOut = (k) => Math.PI / 2 - ((k + 0.5) / N) * Math.PI * 2;
  // a straight moulding along every face at height y, d out of the face, radius r,
  // with a small knot over each corner where two runs meet
  const moulding = (R, y, d, r, hex) => {
    const Rv = R + d / cosH; // the offset polygon's vertex radius
    for (let k = 0; k < N; k++) {
      const a0 = (k / N) * Math.PI * 2, a1 = ((k + 1) / N) * Math.PI * 2;
      out.push(limb([Math.cos(a0) * Rv, fy + y, Math.sin(a0) * Rv], [Math.cos(a1) * Rv, fy + y, Math.sin(a1) * Rv], r, hex, 6));
      out.push(ell([r * 1.25, r * 1.25, r * 1.25], hex, [Math.cos(a0) * Rv, fy + y, Math.sin(a0) * Rv], null, 6));
    }
  };
  moulding(Rb, 0.04, 0.03, 0.034, stone2);     // the plinth's torus
  yield;
  moulding(Rb, 0.095, 0.012, 0.014, stone3);   // a fillet above it
  yield;
  moulding(Rb, 0.505, 0.012, 0.015, stone3);   // a bead under the rim's overhang
  yield;

  const faceLen = 2 * Rb * Math.sin(half);       // ~1.5 m on the park fountain
  for (let k = 0; k < N; k++) {
    const ry = yawOut(k);
    // corner pilaster: a flat strip standing on the corner, with a cap and a base block
    const av = (k / N) * Math.PI * 2, ca = Math.cos(av), sa = Math.sin(av);
    const vr = Rb + 0.008, ryv = Math.PI / 2 - av;
    out.push(box([0.085, 0.33, 0.03], stone3, [ca * vr, fy + 0.29, sa * vr], [0, ryv, 0]));
    out.push(box([0.11, 0.035, 0.045], stone2, [ca * (vr + 0.006), fy + 0.47, sa * (vr + 0.006)], [0, ryv, 0]));
    out.push(box([0.11, 0.05, 0.045], stone2, [ca * (vr + 0.006), fy + 0.135, sa * (vr + 0.006)], [0, ryv, 0]));
    for (const y of [0.2, 0.29, 0.38]) out.push(box([0.05, 0.006, 0.006], stone2, [ca * (vr + 0.016), fy + y, sa * (vr + 0.016)], [0, ryv, 0])); // fluting

    // the scallop shell in the middle of the face: seven ribs fanned from a hinge, a knot below
    for (let j = -3; j <= 3; j++) {
      const fan = j * 0.27;
      const c = P(k, Rb, (Math.sin(fan) * 0.075) / (faceLen / 2), 0.24 + Math.cos(fan) * 0.075, 0.012);
      out.push(ell([0.022, 0.1, 0.016], j % 2 ? stone2 : stone3, c, [0, ry, fan], 8));
    }
    out.push(ell([0.045, 0.026, 0.02], stone2, P(k, Rb, 0, 0.165, 0.012), [0, ry, 0], 8));
    out.push(ell([0.018, 0.018, 0.014], stone3, P(k, Rb, 0, 0.155, 0.03), [0, ry, 0], 6));
    // leafy swags from the shell's shoulders to the pilasters, and a ribbon drop at each end
    for (const sg of [-1, 1]) {
      yield;
      const u0 = 0.15 / (faceLen / 2), u1 = 1 - 0.1 / (faceLen / 2);
      const M = 7;
      for (let i = 0; i <= M; i++) {
        const w = i / M;
        const u = sg * (u0 + (u1 - u0) * w);
        const y = 0.43 - Math.sin(w * Math.PI) * 0.085;
        const slope = Math.cos(w * Math.PI) * 0.085 * Math.PI / ((u1 - u0) * faceLen / 2);
        const tilt = Math.atan(slope) * sg;
        out.push(ell([0.034, 0.017, 0.012], i % 2 ? leaf : stone3, P(k, Rb, u, y, 0.014), [0, ry, tilt], 6));
      }
      out.push(ell([0.012, 0.04, 0.008], stone2, P(k, Rb, sg * (u1 - 0.02), 0.37, 0.005), [0, ry, sg * 0.15], 6));
      out.push(ell([0.016, 0.016, 0.012], stone3, P(k, Rb, sg * u0, 0.435, 0.009), [0, ry, 0], 6)); // rosette on the shell's shoulder
    }

    // egg-and-dart along the rim's outer lip
    yield;
    const lipLen = 2 * Ro * Math.sin(half);
    const NB = Math.max(4, Math.floor(lipLen / 0.11));
    for (let i = 0; i < NB; i++) {
      const u = -1 + (2 * (i + 0.5)) / NB;
      out.push(ell([0.026, 0.032, 0.02], i % 2 ? stone3 : stone, P(k, Ro, u, 0.6, 0.008), [0, ry, 0], 8));    // egg
      if (i < NB - 1) out.push(ell([0.006, 0.03, 0.006], stone2, P(k, Ro, u + 1 / NB, 0.6, 0.004), null, 5)); // dart
    }
    // a leaf over each rim corner
    out.push(ell([0.03, 0.036, 0.022], stone2, [Math.cos(av) * (Ro + 0.006), fy + 0.6, Math.sin(av) * (Ro + 0.006)], [0, ryv, 0], 8));
    yield;
  }
  return out;
}

/**
 * The world fountain's carving, made ahead of the scene (while the camera
 * holds): its pieces, then merged in batches, a slice per step. Returns the
 * batch geometries (authored around the fountain's centre, world axes).
 */
function* carvingBatchesSteps(f) {
  const parts = yield* fountainCarvingSteps(f);
  const out = [];
  for (let i = 0; i < parts.length; i += 90) {
    out.push(merge(parts.slice(i, i + 90)));
    yield;
  }
  return out;
}

const WARM = new THREE.Color(0xffc48a);

/** Faint veins on a marble top (the streaky detail tile at low weight). */
function marble(g) {
  return detail(g, D.HAIR, 0.22, 1.4, 1);
}

function paintIco(g, hex, pos) {
  // IcosahedronGeometry is non-indexed; give it an index so it merges with the rest
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  const jitter = (i) => 0.9 + ((i * 7919) % 13) / 13 * 0.2; // gentle variation in the leaves
  for (let i = 0; i < n; i++) {
    const k = jitter(Math.floor(i / 3));
    arr[i * 3] = c.r * k; arr[i * 3 + 1] = c.g * k; arr[i * 3 + 2] = c.b * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  g.translate(pos[0], pos[1], pos[2]);
  return g;
}

/** Make every part indexed with a uv attribute so mergeGeometries accepts the mix. */
function ensureUv(g) {
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  if (!g.index) {
    const n = g.attributes.position.count;
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  return g;
}

function softDotTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 31);
  grd.addColorStop(0, 'rgba(255,255,255,0.9)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

