// Story (Task 6): the people and the cinematics.
// Interface (Task 2 contract, story/index.js):
//   createStory(scene, camera, world, flight, events?) => {   // events: emits 'story:release' at the throw
//     playLaunch({skip}) => Promise<pose>,                  // pose = {position, quaternion, velocity, s}
//     playVignette({position, surface, normal?, velocity?, cameraVelocity?}) => Promise<vignetteId>,   // id is a key of content/captions.js
//     playDelivery() => Promise<void>,
//     update(dt, palette),
//   }
// The world builds the places (window, plaza, bench); story builds the people
// and the vignette props, only while they can be seen, and disposes them after.
// While a cinematic runs, story owns flight.plane and the camera
// (flight.setCameraMode('free')); main switches the camera back to 'chase'.
import * as THREE from 'three';
import { rngFor } from '../core/rng.js';
import { createDirector } from './cameraPaths.js';
import { createThrower, tintSoftMaterial } from './characters.js';
import { createLaunch } from './launch.js';
import { chooseVignette, playVignetteScene, VIGNETTE_IDS } from './vignettes.js';
import { createHerScene, createHerSceneSteps } from './delivery.js';
import { createStepper } from './framing.js';
import { preloadCast } from './cast/assets.js';
import { createFall } from './fall.js';

export { chooseVignette } from './vignettes.js';

const HER_SHOW = 380;                            // m from her bench: nearer, she is drawn and alive
const BUILD_SLICE_MS = 1.5;                      // per frame, for the people built in the background
const VIGNETTE_DROP = 90;                        // m from a finished vignette
const PAPER_REST = { speed: 6, windLevel: 0.08 }; // a resting letter barely stirs

/**
 * Story borrows flight.plane for the cinematics. It notices when flight moves
 * the plane again (a new run started) and hands it back: visible, full size.
 */
function createPlaneControl(plane) {
  const baseScale = plane.scale.clone();
  // length along the plane's own forward axis, from its meshes in plane space
  // (independent of how flight has the plane rotated right now)
  const box = new THREE.Box3();
  plane.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(plane.matrixWorld).invert();
  plane.traverse((o) => {
    if (!o.isMesh || !o.geometry) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    box.union(o.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld)));
  });
  const size = box.isEmpty() ? new THREE.Vector3(0, 0, 1) : box.getSize(new THREE.Vector3());
  // size is in the plane's unscaled local space; length is its flight-size length in meters
  const length = (Number.isFinite(size.z) && size.z > 0.05 ? size.z : 1) * (baseScale.z || 1);
  const last = plane.position.clone();
  let owned = true; // nobody has flown it yet
  return {
    plane,
    length,
    get owned() { return owned; },
    take() { owned = true; last.copy(plane.position); },
    show() { plane.visible = true; },
    hide() { plane.visible = false; last.copy(plane.position); },
    /** Place the plane; len = its length in meters (null = flight size); wing squashes the span. */
    set(pos, quat, len = null, wing = 1) {
      plane.position.copy(pos);
      if (quat) plane.quaternion.copy(quat);
      const k = len ? len / length : 1;
      plane.scale.set(baseScale.x * k * wing, baseScale.y * k, baseScale.z * k);
      last.copy(plane.position);
    },
    /** The paper's own life while story holds it (flutter, glow); crumple for the landed letter. */
    tick(dt, palette, opts) { plane.userData.paper?.tick?.(dt, palette, opts); },
    crumple(k) { plane.userData.paper?.setCrumple?.(k); },
    /** True (once) when someone else moved the plane: give it back as flight expects. */
    checkReleased() {
      if (!owned) return false;
      if (plane.position.distanceToSquared(last) < 1e-8) return false;
      owned = false;
      plane.visible = true;
      plane.scale.copy(baseScale);
      plane.userData.paper?.reset?.();
      return true;
    },
  };
}

export function createStory(scene, camera, world, flight, events = null) {
  const director = createDirector(camera);
  const planeCtl = createPlaneControl(flight.plane);
  const runRand = rngFor('run', Date.now());
  const ctx = {
    scene, camera, world, flight, director, planeCtl, events,
    cast: { thrower: createThrower },
  };
  const launch = createLaunch(ctx);
  let vignette = null;
  let herScene = null;
  // The people are built where no frame can feel it, and kept (one each):
  // - the thrower now, at load, before the first frame the player sees;
  // - she is built from load in background slices (a millisecond or two a
  //   frame, hidden until whole), long before the approach to her plaza, and
  //   rebuilt the same way for the next run after a delivery.
  launch.ensureThrower();
  // the modelled cast of the endings: their files come once the first frames are out of the way
  if (typeof document !== 'undefined') {
    (globalThis.requestIdleCallback ?? ((f) => setTimeout(f, 1500)))(() => ['dog', 'pigeon', 'cleaner', 'robin'].forEach(preloadCast), { timeout: 4000 });
  }
  let herBuild = null, herBuildStats = null;
  const buildHer = () => { herBuild = createStepper(createHerSceneSteps(ctx)); };
  buildHer();
  function stepHerBuild(budgetMs) {
    if (!herBuild) return;
    herBuild.step(budgetMs);
    if (!herBuild.done) return;
    if (herBuild.error) console.warn('[story] her scene failed to build:', herBuild.error);
    herBuildStats = { frames: herBuild.frames, worstMs: herBuild.worstMs, worstStepMs: herBuild.worstStepMs, totalMs: herBuild.totalMs };
    herScene = herBuild.value ?? null;
    herBuild = null;
  }
  /** Her scene now (a delivery can't wait): finish any build at once. */
  function herNow() {
    if (herBuild) stepHerBuild(Infinity);
    if (!herScene) herScene = createHerScene(ctx);
    return herScene;
  }
  let palette = null;
  let busyToken = null; // identifies the current play* so a stale .finally can't clear a newer one
  let busy = null; // 'launch' | 'vignette' | 'delivery' while a cinematic is playing

  const windowPos = world.apartmentAnchor().windowPos.clone();
  const benchPos = world.herAnchor().benchPos.clone();

  function dropVignette() {
    vignette?.dispose();
    vignette = null;
  }

  /** What the letter lies on. At street level beside a building that is the pavement, not its roof or balcony. */
  function restSurface(p, fallback) {
    let s = fallback;
    try { s = world.surfaceAt?.(p) ?? fallback; } catch { /* keep */ }
    return (s === 'balcony' || s === 'roof') && p.y - world.groundHeight(p.x, p.z) < 0.6 ? 'street' : s;
  }

  function freeCamera() {
    flight.setCameraMode?.('free');
  }

  /** Every play* promise resolves exactly once: settle whatever is pending first. */
  function settlePending() {
    launch.cancel();
    herScene?.cancel();
    dropVignette();
    busy = null;
  }

  return {
    playLaunch({ skip = false } = {}) {
      settlePending();
      freeCamera();
      planeCtl.crumple(0);
      const token = (busy = 'launch', busyToken = {});
      return launch.play({ skip }).finally(() => { if (busyToken === token) busy = null; });
    },

    playVignette({ position, surface, normal, velocity, cameraVelocity, id: forceId } = {}) {
      freeCamera();
      // forceId: dev/testing only (window.__game.modules.story.playVignette({..., id}))
      const forced = VIGNETTE_IDS.includes(forceId) ? forceId : null;
      let id = forced ?? chooseVignette(surface, runRand);
      let at = (position ?? flight.plane.position).clone();
      settlePending();
      const token = (busy = 'vignette', busyToken = {});
      planeCtl.show(); // the letter in this scene (a pigeon may have carried off the last one)
      // it still has its speed: work out where it slides or flutters to, and play the scene there
      let fall = null;
      if (velocity && velocity.lengthSq() > 1e-6) {
        const wall = !!normal && Math.abs(normal.y) < 0.5;
        fall = createFall(world, { position: at, velocity, normal, quaternion: flight.plane.quaternion, cling: wall && id === 'windowCleaner' });
        if (!fall.cling) {
          at = fall.rest.clone();
          const lies = restSurface(at, surface);
          if (lies !== surface) { surface = lies; id = forced ?? chooseVignette(surface, runRand); }
          normal = null; // it lies on something now, whatever it hit on the way
        }
      }
      vignette = playVignetteScene(ctx, id, at, surface, normal, { fall, velocity: cameraVelocity ?? velocity });
      return vignette.done.finally(() => { if (busyToken === token) busy = null; });
    },

    playDelivery() {
      settlePending();
      freeCamera();
      herNow().setVisible?.(true);
      const token = (busy = 'delivery', busyToken = {});
      return herScene.play().finally(() => { if (busyToken === token) busy = null; });
    },

    /** Debug: the vignette playing (or last played), with its framing plan. */
    get vignette() { return vignette; },
    /** Debug: her scene once built (null while it is still being built in the background). */
    get herScene() { return herScene; },
    /** Debug: how her last background build went (frames, worst frame ms). */
    get herBuildStats() { return herBuildStats; },
    /** Debug: the thrower (built at load). */
    get thrower() { return launch.thrower; },

    update(dt, pal) {
      palette = pal ?? palette;
      // Someone else (flight) took the plane back: a new run is under way.
      const released = !busy && planeCtl.checkReleased();
      if (released && vignette?.finished) dropVignette();

      // The people: built in the background (never on a frame that matters), drawn only near.
      const camToWindow = camera.position.distanceTo(windowPos);
      const camToHer = camera.position.distanceTo(benchPos);
      // her next build slice (not while a vignette is planning its own slices)
      if (herBuild && !vignette?.building) stepHerBuild(BUILD_SLICE_MS);
      // after a delivery, once she is out of sight, she is made afresh for the next run
      if (herScene?.done && camToHer > HER_SHOW && busy !== 'delivery') { herScene.dispose(); herScene = null; buildHer(); }
      herScene?.setVisible?.(camToHer < HER_SHOW || busy === 'delivery');
      // a finished vignette goes once main takes the camera back (title) or we are far away
      if (vignette?.finished && (!director.mine || camera.position.distanceTo(vignette.focus) > VIGNETTE_DROP)) dropVignette();

      // Title screen: the plane is free again; he holds a fresh letter.
      const planeFree = planeCtl.owned && !busy && !vignette && !herScene?.done;
      if (launch.thrower && !busy && planeFree && camToWindow < 30) {
        launch.reset();
        planeCtl.show();
        planeCtl.crumple(0); // a fresh letter in his hands
      }
      launch.update(dt, { planeFree, cameraNear: camToWindow < 60 });
      if (launch.thrower) tintSoftMaterial(launch.thrower.material, palette, { rim: 0.4, fill: 0.04 });

      vignette?.update(dt, palette);
      // the letter keeps its paper life (flutter, sun glow) while story holds it
      if (planeCtl.owned && flight.plane.visible) planeCtl.tick(dt, palette, busy === 'launch' ? { speed: 10, windLevel: 0.25 } : PAPER_REST);
      if (herScene?.visible !== false) herScene?.update(dt, palette, { cameraMine: busy === 'delivery' || (herScene.done && director.mine) });
    },
  };
}
