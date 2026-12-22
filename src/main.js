// Paper Plane: the game, loaded by boot.js behind the start screen. Owns the renderer, the frame loop and the state
// machine; every subsystem is created and driven from the wiring section below.
// Dev query: ?start=<meters> skips the launch and begins flight at that s.
import * as THREE from 'three';
import { HER_DISTANCE, APPROACH_START } from './core/config.js';
import { paletteAt, progressFromDistance } from './core/palette.js';
import { rngFor, pick } from './core/rng.js';
import events from './core/events.js';
import { nextState, initialState } from './game/state.js';
import { CITIES, CITY } from './cities/index.js';
import { flyTo, isHopping, landed } from './cities/hop.js';
import { captions } from './content/captions.js';
import { letters } from './content/letters.js';
import { loadProgress, saveRun } from './ui/storage.js';
import { createInput } from './flight/input.js';
import { createWorld } from './world/index.js';
import { createFlight } from './flight/index.js';
import { createAtmosphere } from './atmosphere/index.js';
import { createStory } from './story/index.js';
import { preloadCast } from './story/cast/assets.js';
import { createUI } from './ui/index.js';
import { startTitle } from './ui/title.js';
import { liftPoster } from './ui/poster.js';
import { createAudio } from './audio/index.js';
import { titleShot } from './story/launch.js';
import { streetPose, safeStreetHeight } from './game/restart.js';
import { CHASE_REST } from './flight/chaseCamera.js';
import { audioInputFor } from './game/audioInput.js';
import { createApproachAssist } from './game/approach.js';
import { createTelemetry, telemetryAllowed, trafficSource } from './telemetry/client.js';

const DELIVERY_RADIUS = 4; // m from her bag that counts as arrived (or abreast of her, s >= HER_DISTANCE)
const MAX_DT = 1 / 20;     // Review Focus 1: clamp large frame gaps
const BASE_FOV = 60;       // the chase camera widens this with speed; everything else uses it
const FOV_REST_TAU = 0.6;  // s: off the chase camera, the FOV eases back to BASE_FOV

// ---------------------------------------------------------------- renderer
const canvas = document.getElementById('game');
const uiRoot = document.getElementById('ui');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
// count a whole frame's draws (the post chain renders several passes)
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.1, 3000);

const params = new URLSearchParams(window.location.search);
const devStart = params.has('start') ? Math.max(0, Number(params.get('start')) || 0) : null;
const runRand = rngFor('run', Date.now()); // per-run randomness (captions, letters)

// ---------------------------------------------------------------- wiring
const throwerHere = preloadCast('thrower'); // on its way while the city is built
const input = createInput(canvas);
// the start screen is already up: let it answer a click between the long steps
const breathe = () => new Promise((r) => setTimeout(r));
await breathe();
const world = createWorld(scene);
await breathe();
const flight = createFlight(scene, camera, world, events);
await breathe();
const atmosphere = createAtmosphere(renderer, scene, camera);
await breathe();
// he is in the first picture: wait for him, but not for long (then the simpler figure stands in)
await Promise.race([throwerHere, new Promise((r) => setTimeout(r, 4000))]);
const story = createStory(scene, camera, world, flight, events);
await breathe();
const ui = createUI(uiRoot, events, { title: startTitle(uiRoot) });
const audio = createAudio(events);

// ---------------------------------------------------------------- game state
let state = initialState();
let flightState = null;        // last FlightState from flight.update
let runDistance = 0;           // furthest s reached this run
let viewS = devStart ?? 0;     // path position that drives palette + streaming
let palette = paletteAt(progressFromDistance(viewS));
let progress = loadProgress();

// anonymous play stats (see src/telemetry/client.js): off in dev, on localhost, with ?start=, and under DNT/GPC
const telemetry = createTelemetry({
  enabled: telemetryAllowed({ dev: import.meta.env.DEV, hostname: location.hostname, search: location.search, nav: navigator }),
  returning: progress.best > 0,
  mobile: matchMedia('(pointer: coarse)').matches,
  source: trafficSource({ referrer: document.referrer, search: location.search, hostname: location.hostname }),
});
// choosing a city loads the page again: that is still the same visit
if (!landed()) telemetry.track('visit');
let leftOnce = false;
const onLeave = () => { if (!leftOnce && !isHopping()) { leftOnce = true; telemetry.track('leave', { kind: state?.name ?? '' }); } };
addEventListener('pagehide', onLeave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') onLeave(); else leftOnce = false; });
let launchedThisSession = false;

function go(event, ctx = {}) {
  const prev = state;
  state = nextState(state, event, ctx);
  return state !== prev;
}

function isFlying() {
  return state.name === 'flight' || state.name === 'approach';
}

function placeTitleCamera() {
  // the chase camera may have left a speed-widened FOV (M1): frame the title at rest
  if (camera.fov !== BASE_FOV) { camera.fov = BASE_FOV; camera.updateProjectionMatrix(); }
  if (devStart !== null) {
    const { position, velocity } = poseAt(devStart);
    camera.position.copy(position).addScaledVector(velocity.clone().normalize(), -6).add(new THREE.Vector3(0, 1.8, 0));
    camera.lookAt(position);
    return;
  }
  // over his shoulder, out of the open window; the launch dolly starts from here
  const shot = titleShot(world.apartmentAnchor());
  camera.position.copy(shot.position);
  camera.lookAt(shot.look);
}

/** Camera where the chase camera rests behind a pose (its default offset and look-ahead). */
function placeBehind(pose) {
  const fwd = pose.velocity.clone().setY(0).normalize();
  camera.position.copy(pose.position).addScaledVector(fwd, -CHASE_REST.dist).add(new THREE.Vector3(0, CHASE_REST.height, 0));
  camera.up.set(0, 1, 0);
  camera.lookAt(pose.position.clone().addScaledVector(fwd, CHASE_REST.lookAhead).add(new THREE.Vector3(0, 0.6, 0)));
  camera.updateMatrixWorld();
}

/**
 * A flight pose at about guide s (?start, keep flying): on the nearest street
 * toward her (the guide cuts across blocks on its corner arcs), facing along it,
 * high enough that a hands-off glide down the street is clear.
 */
function poseAt(s) {
  const street = streetPose(s);
  const position = street.position.clone().setY(safeStreetHeight(world, street));
  const velocity = street.dir.clone().multiplyScalar(11);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), street.dir);
  return { position, quaternion, velocity, s: street.s };
}

// Async flows are wrapped so a rejected story/ui promise (or a throw) logs the
// error and falls back to the title instead of softlocking the game.
function recover(where, err) {
  console.error(`[main] ${where} failed; returning to title`, err);
  state = initialState();
  flight.setAssistTarget(null);
  if (where === 'toTitle') {
    // The title UI itself failed: let any click start a run directly.
    window.addEventListener('pointerdown', () => { startRun(); }, { once: true });
  } else {
    toTitle();
  }
}

const guarded = (where, fn) => async (...args) => {
  try {
    return await fn(...args);
  } catch (err) {
    recover(where, err);
  }
};

/** Resolves after n rendered frames. */
const afterFrames = (n) => new Promise((resolve) => {
  const tick = () => (--n <= 0 ? resolve() : requestAnimationFrame(tick));
  requestAnimationFrame(tick);
});

const toTitle = guarded('toTitle', async () => {
  mapFrame.restAt = devRest; // the next flight starts at the usual place (also after a failed delivery)
  flight.setAssistTarget(null);
  flight.setCameraMode('free');
  flightState = null;
  // After a run, a short fade to paper hides the jump back to the start and
  // the synchronous world rebuild there (M2). The very first title has none.
  const veiled = launchedThisSession;
  if (veiled) await ui.veil(true);
  viewS = devStart ?? 0;
  placeTitleCamera();
  atmosphere.setHerTarget(world.herAnchor().benchPos); // her glow on the horizon again
  if (veiled) {
    ui.hideAll();
    await afterFrames(3); // the rebuild frame renders under the veil
    ui.veil(false);
  } else {
    await afterFrames(2); // the real view is drawn: the still over it can go
    if (!isHopping()) liftPoster();
  }
  telemetry.track('title');
  await ui.showTitle({ ...progress, cities: CITIES, city: CITY.id, onCity: flyTo });
  startRun();
});

const startRun = guarded('startRun', async () => {
  if (!go('click')) return;
  runDistance = 0;
  telemetry.track('throw');
  events.emit('run:launch');
  let pose;
  if (devStart !== null) {
    audio.cue('throw');
    pose = poseAt(devStart);
  } else {
    // The launch plays on every run. On replays a click skips it (the first
    // run is not skippable); the cinematic cues 'throw' at the release
    // (story:release), and a skip before the release throws now.
    released = false;
    const launching = story.playLaunch({ skip: false });
    const detach = launchedThisSession ? armLaunchSkip() : null;
    try { pose = await launching; } finally { detach?.(); }
  }
  launchedThisSession = true;
  flight.setCameraMode('chase');
  flight.start(pose);
  input.arm(); // steering authority eases in, so the pointer's spot doesn't jerk the plane (M4)
  go('handover');
  events.emit('run:handover');
  if (progress.best === 0) ui.showHint(`${matchMedia('(pointer: coarse)').matches ? 'drag' : 'move the mouse'} to steer · find the wind`);
});

const onRunEnd = guarded('onRunEnd', async ({ position, surface, normal, reason, velocity, cameraVelocity } = {}) => {
  if (!go('end')) return;
  // how it ended: a head-on wall hit, else where it came down (street, roof, park, pond, ...)
  telemetry.track('end', { kind: reason === 'wall' ? 'wall' : (surface ?? 'street'), distance: runDistance });
  audio.cue('crumple');
  const distance = Math.round(runDistance);
  progress = saveRun({ distance, delivered: false }); // save before the vignette plays
  const id = await story.playVignette({ position, surface, normal, velocity, cameraVelocity });
  const caption = pick(runRand, captions[id] ?? captions.pigeon ?? ['']);
  ui.hideAll();
  await ui.showEndCard({
    distance, best: progress.best, remaining: Math.max(0, HER_DISTANCE - distance), caption,
  });
  if (go('again')) toTitle();
});

function beginApproach() {
  if (!go('approach', { s: flightState.s, alive: flightState.alive, deliveredThisRun: state.deliveredThisRun })) return;
  // the assist pulls only from her plaza's lane (C1): from a parallel street it
  // would cut across a block; there the delivery triggers abreast of her instead
  approachAssist.begin(flightState);
  events.emit('run:approach');
}

const deliver = guarded('deliver', async () => {
  if (!go('delivered')) return;
  flight.setAssistTarget(null);
  approachAssist.reset();
  atmosphere.setHerTarget(null); // she's here: her horizon glow eases out (and stays off while keep flying)
  events.emit('run:delivered');
  telemetry.track('delivered', { distance: Math.max(runDistance, HER_DISTANCE) });
  audio.cue('delivered');
  progress = saveRun({ distance: Math.round(Math.max(runDistance, HER_DISTANCE)), delivered: true });
  // "keep flying" restarts here: let the map pre-cut its ink at this pose, in
  // slices, during the cinematic and the note (not synchronously on the restart)
  const keepPose = poseAt(Math.max(runDistance, HER_DISTANCE) + 15);
  mapFrame.restAt = { x: keepPose.position.x, z: keepPose.position.z, heading: Math.atan2(keepPose.velocity.x, -keepPose.velocity.z) };
  await story.playDelivery();
  go('note');
  audio.cue('note');
  ui.hideAll();
  const choice = await ui.showNote({ text: pick(runRand, letters) });
  telemetry.track('choice', { kind: choice === 'keep' ? 'keep' : 'again' });
  mapFrame.restAt = devRest; // after this run, the next flight starts at the usual place
  if (choice === 'keep' && go('keep')) {
    const pose = keepPose;
    // The note fades out over the chase view already in place: put the camera
    // behind the restart pose first, so the chase seeds there instead of
    // swinging up from the bench close-up.
    placeBehind(pose);
    flight.setCameraMode('chase');
    flight.start(pose);
    input.arm();
  } else if (go('again')) {
    toTitle();
  }
});

events.on('run:end', (p) => { onRunEnd(p); });
let released = false; // the launch cinematic has thrown the plane
events.on('story:release', () => { released = true; audio.cue('throw'); });

/**
 * Replays: a click (or Space/Enter) during the launch jumps to the handover.
 * The click that started the run is ignored, and so are UI buttons (mute).
 * Returns a detach function.
 */
function armLaunchSkip() {
  const armedAt = performance.now();
  const skip = (e) => {
    if (performance.now() - armedAt < 300) return;
    if (e.type === 'keydown' && e.key !== ' ' && e.key !== 'Enter') return;
    if (e.target?.closest?.('button')) return;
    if (state.name !== 'launch') return;
    detach();
    if (!released) audio.cue('throw');
    story.playLaunch({ skip: true }); // settles the pending launch with the handover pose
  };
  const detach = () => {
    window.removeEventListener('pointerdown', skip);
    window.removeEventListener('keydown', skip);
  };
  window.addEventListener('pointerdown', skip);
  window.addEventListener('keydown', skip);
  return detach;
}

// Audio unlocks on the first pointerdown anywhere (the mute button included).
const unlockAudio = () => audio.unlock();
window.addEventListener('pointerdown', unlockAudio, { once: true, capture: true });
window.addEventListener('keydown', unlockAudio, { once: true, capture: true });
if (navigator.userActivation?.hasBeenActive) unlockAudio(); // already clicked while the city was being built

// ---------------------------------------------------------------- frame loop
let lastTime = null; // ms; THREE.Clock is deprecated in r187, so time the loop directly

const QUALITY_JUMP = 40; // m of s in one frame = a world rebuild (new run, ?start, keep flying)
let lastViewS = viewS;
// where the next flight starts (the map pre-cuts its ink there off flight): the
// launch handover by default (the map's own), or the ?start street pose
const devRest = devStart === null ? null : (() => {
  const p = streetPose(devStart);
  return { x: p.position.x, z: p.position.z, heading: Math.atan2(p.dir.x, -p.dir.z) };
})();
// winds: the world's live wind list (filled in place as tiles stream), inked on the map
const mapFrame = { position: null, velocity: null, s: 0, lateral: 0, palette: null, flying: false, herPos: null, restAt: devRest, winds: world.getWindSources() };
const herBenchPos = world.herAnchor().benchPos; // fixed for the run; herAnchor() returns fresh copies
const herBagPos = world.herAnchor().bagPos;
const approachAssist = createApproachAssist(flight, herBagPos);
const audioIn = {}; // rewritten each frame (no per-frame allocation)

function frame(time) {
  const now = Number.isFinite(time) ? time : performance.now();
  const dt = lastTime === null ? 0 : Math.min(Math.max(0, (now - lastTime) / 1000), MAX_DT);
  lastTime = now;
  renderer.info.reset();

  const flying = isFlying();
  if (flying) {
    flightState = flight.update(dt, palette, input.read());
    viewS = Math.max(0, flightState.s);
    runDistance = Math.max(runDistance, viewS);
    ui.setDistance(runDistance, HER_DISTANCE - runDistance);

    if (state.name === 'flight' && !state.deliveredThisRun && flightState.alive && flightState.s >= APPROACH_START) beginApproach();
    if (state.name === 'approach' && flightState.alive) {
      approachAssist.update(flightState); // drifted into her lane: the assist takes over now
      const near = flightState.position.distanceTo(herBagPos) < DELIVERY_RADIUS;
      if (near || flightState.s >= HER_DISTANCE) deliver();
    }
  }

  palette = paletteAt(progressFromDistance(viewS));
  if (!flying) {
    flight.idle(dt, palette); // wind keeps breathing on the title and end card
    // cinematics inherit the chase camera's speed-widened FOV: ease it back (M1)
    if (Math.abs(camera.fov - BASE_FOV) > 0.01) {
      camera.fov += (BASE_FOV - camera.fov) * (1 - Math.exp(-dt / FOV_REST_TAU));
      camera.updateProjectionMatrix();
    }
  }
  // the quality monitor only judges steady flight: not cinematics, title, or a rebuild frame
  if (!flying || Math.abs(viewS - lastViewS) > QUALITY_JUMP) atmosphere.holdQuality?.(0.5);
  lastViewS = viewS;
  // the world streams and details around the plane: in flight, and where it came
  // down during the vignette and end card (else the guide point, on the title)
  world.update(viewS, palette, dt, flightState?.position ?? null);
  story.update(dt, palette);
  // off the flight (vignette, end card, title, delivery, note) the audio gets a
  // resting state, so the wind bed and updraft whistle ease out (I2)
  audio.update(audioInputFor(flying, flightState, progressFromDistance(viewS), audioIn));
  // the paper map: quiet in the corner, brightens near corners or off course; fades out off flight
  mapFrame.position = flightState?.position;
  mapFrame.velocity = flightState?.velocity;
  mapFrame.s = viewS;
  mapFrame.lateral = flightState?.lateral;
  mapFrame.palette = palette;
  mapFrame.flying = flying;
  mapFrame.herPos = state.deliveredThisRun ? null : herBenchPos;
  ui.map?.update(mapFrame);
  atmosphere.update(palette, flightState?.position ?? camera.position, dt);
  atmosphere.render(dt);
}

// ---------------------------------------------------------------- resize
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  atmosphere.resize(w, h);
}
window.addEventListener('resize', resize);

// ---------------------------------------------------------------- debug handle
window.__game = {
  get state() { return state; },
  get flight() { return flightState; },
  get info() { return renderer.info; },
  get palette() { return palette; },
  get progress() { return progress; },
  renderer, scene, camera, events,
  modules: { world, flight, atmosphere, story, ui, audio, input },
};

resize();
renderer.setAnimationLoop(frame);
toTitle();
