// DEV ONLY: shot building blocks for the trailer (see shots.js).
// Every shot is {name, frames, warm, begin(engine), frame(engine, t, dt, silent) => step}
// where step = {p, s, focus, afterStory?, settle?}. t is seconds from the shot's
// first visible frame (negative during the warm-up frames).
import * as THREE from 'three';
import { titleShot } from '../story/launch.js';
import { projectToPath } from '../core/path.js';
import { createChaseCamera } from '../flight/chaseCamera.js';
import { HER_DISTANCE } from '../core/config.js';

const FPS = 60;
const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const V = (a) => (a?.isVector3 ? a.clone() : new THREE.Vector3(a[0], a[1], a[2]));
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const smooth = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
export const smoother = (x) => { x = clamp01(x); return x * x * x * (x * (x * 6 - 15) + 10); };
export const easeInOutSine = (x) => -(Math.cos(Math.PI * clamp01(x)) - 1) / 2;
export const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const lerp = (a, b, t) => a + (b - a) * t;

/** Piecewise-linear keyframes [[t, v], ...] (v number or array), with smoothstep easing per segment. */
export function keys(list, t, ease = smooth) {
  if (t <= list[0][0]) return list[0][1];
  for (let i = 0; i < list.length - 1; i++) {
    const [t0, a] = list[i], [t1, b] = list[i + 1];
    if (t <= t1) {
      const u = ease((t - t0) / (t1 - t0));
      return Array.isArray(a) ? a.map((x, k) => lerp(x, b[k], u)) : lerp(a, b, u);
    }
  }
  return list[list.length - 1][1];
}

/** Linear keyframes (no easing): for steering inputs. */
export const linKeys = (list, t) => keys(list, t, (x) => x);

/** A smooth path through points, sampled by arc length. */
export function path(points, { tension = 0.5, closed = false } = {}) {
  const c = new THREE.CatmullRomCurve3(points.map(V), closed, 'centripetal', tension);
  c.arcLengthDivisions = 2000;
  const len = c.getLength();
  return {
    curve: c, len,
    at(d, out = new THREE.Vector3()) { return c.getPointAt(clamp01(d / len), out); },
    tangent(d, out = new THREE.Vector3()) { return c.getTangentAt(clamp01(d / len), out); },
  };
}

// ------------------------------------------------------------------ engine helpers
function setUi(alpha) {
  document.body.style.setProperty('--tr-ui', String(Math.round(clamp01(alpha) * 1000) / 1000));
}

const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();

/** Put the plane at pos, nose along dir, banked by `bank` rad (+ = right wing down). */
export function placePlane(engine, pos, dir, bank = 0, scale = 1) {
  const plane = engine.flight.plane;
  plane.position.copy(pos);
  _m.lookAt(new THREE.Vector3(0, 0, 0), dir.clone().normalize(), UP); // z axis = -dir: the nose (-Z) along dir
  _q.setFromRotationMatrix(_m);
  _q2.setFromAxisAngle(FWD, bank); // as flight: roll -bank about +Z (right wing down for + bank)
  plane.quaternion.copy(_q).multiply(_q2);
  const base = engine._planeBaseScale ?? (engine._planeBaseScale = plane.scale.clone());
  plane.scale.copy(base).multiplyScalar(scale);
  plane.visible = true;
}

/** Point the camera from pos at look, with roll (rad) and vertical fov. */
export function aim(camera, pos, look, fov = 50, roll = 0) {
  camera.position.copy(pos);
  camera.up.set(0, 1, 0);
  camera.lookAt(look);
  if (roll) camera.rotateZ(roll);
  if (Math.abs(camera.fov - fov) > 1e-4) { camera.fov = fov; camera.updateProjectionMatrix(); }
  camera.updateMatrixWorld();
}

// ------------------------------------------------------------------ shot kinds
/**
 * Gameplay: the real flight physics with a scripted hand on the stick, the
 * game's chase camera, and the game's HUD (distance, journey bar, paper map).
 *   start: {pos, dir, speed}, input(t) => {pitch, yaw}, warm frames run the physics too.
 *   ui: alpha(t) for the HUD; dist(t, s) => the distance shown (defaults to s).
 */
export function play({ name, dur, p, start, input, warm = 40, ui = () => 1, dist = null, fovScale = 1, camFix = null }) {
  const startPos = V(start.pos), startDir = V(start.dir).normalize();
  const speed = start.speed ?? 11;
  const mapFrame = { position: null, velocity: null, s: 0, lateral: 0, palette: null, flying: true, herPos: null, restAt: null };
  let fs = null;
  return {
    name, frames: Math.round(dur * FPS), warm, p,
    begin(engine) {
      const { flight, camera } = engine;
      // the chase camera seeds from wherever the camera is: put it at rest behind the plane
      const back = startPos.clone().addScaledVector(startDir.clone().setY(0).normalize(), -4.6).add(new THREE.Vector3(0, 1.4, 0));
      aim(camera, back, startPos.clone().addScaledVector(startDir, 8), 60);
      flight.setCameraMode('free');
      flight.setCameraMode('chase');
      const quaternion = new THREE.Quaternion().setFromUnitVectors(FWD, startDir);
      flight.start({ position: startPos.clone(), velocity: startDir.clone().multiplyScalar(speed), quaternion, s: projectToPath(startPos).s });
      mapFrame.herPos = engine.world.herAnchor().benchPos;
      fs = null;
    },
    frame(engine, t, dt) {
      const { flight, ui: gameUi, camera } = engine;
      const pal = engine.palette;
      fs = flight.update(dt, pal, input(t));
      engine.lastFlight = fs;
      if (fovScale !== 1) { camera.fov *= fovScale; camera.updateProjectionMatrix(); }
      camFix?.(engine, t, fs);
      const shown = dist ? dist(t, fs.s) : fs.s;
      gameUi.setDistance(shown, HER_DISTANCE - shown);
      mapFrame.position = fs.position; mapFrame.velocity = fs.velocity; mapFrame.s = fs.s; mapFrame.lateral = fs.lateral;
      mapFrame.palette = pal;
      gameUi.map?.update(mapFrame);
      setUi(t < 0 ? 0 : ui(t));
      return { p: typeof p === 'function' ? p(t) : p, s: fs.s, focus: fs.position };
    },
  };
}

/**
 * Cinematic: the plane (optional) on a scripted path, the camera on its own.
 *   plane(t) => {pos, dir, bank, scale} | null;  cam(t, planePose) => {pos, look, fov, roll}
 */
export function kin({ name, dur, p, plane = null, cam, warm = 30, focus = null, s = null, after = null }) {
  return {
    name, frames: Math.round(dur * FPS), warm, p,
    begin(engine) { engine.flight.setCameraMode('free'); },
    frame(engine, t, dt) {
      const { flight, camera } = engine;
      let pose = null;
      if (plane) {
        pose = plane(t);
        if (pose) {
          placePlane(engine, pose.pos, pose.dir, pose.bank ?? 0, pose.scale ?? 1);
          flight.plane.userData.paper?.tick?.(dt, engine.palette, { speed: pose.speed ?? 11, bank: pose.bank ?? 0, windLevel: pose.wind ?? 0.25 });
        }
      }
      flight.idle(dt, engine.palette);
      const c = cam(t, pose);
      aim(camera, V(c.pos), V(c.look), c.fov ?? 50, c.roll ?? 0);
      setUi(0);
      const f = focus ? V(typeof focus === 'function' ? focus(t) : focus) : (pose?.pos ?? V(c.look));
      return {
        p: typeof p === 'function' ? p(t) : p,
        s: s ?? projectToPath(f).s,
        focus: f,
        afterStory() {
          // story may have reclaimed the plane (title idle): put ours back / hide it
          if (pose) placePlane(engine, pose.pos, pose.dir, pose.bank ?? 0, pose.scale ?? 1);
          else flight.plane.visible = false;
          after?.(engine, t);
        },
      };
    },
  };
}

/**
 * The game's launch cinematic (thrower at the window), from `from` s into it.
 * cam(t, launchT) may override the camera ({pos, look, fov}) or return null to keep the game's.
 */
export function launch({ name, dur, from = 0, cam = null, fov = 60, warm = 30 }) {
  let started = false;
  let lt = 0;
  return {
    name, frames: Math.round(dur * FPS), warm, p: 0,
    begin(engine) {
      started = false;
      lt = 0;
      const { camera, world, flight } = engine;
      flight.setCameraMode('free');
      const shot = titleShot(world.apartmentAnchor());
      aim(camera, shot.position, shot.look, fov);
    },
    frame(engine, t, dt) {
      const { story, camera, world } = engine;
      const win = world.apartmentAnchor().windowPos;
      if (t >= 0 && !started) {
        started = true;
        story.playLaunch({ skip: false });
        // roll the cinematic forward to `from` (story.update advances it)
        for (let i = 0; i < Math.round(from * FPS); i++) story.update(1 / FPS, engine.palette);
        lt = from;
      } else if (started) lt += dt;
      if (!started) {
        const shot = titleShot(world.apartmentAnchor());
        aim(camera, shot.position, shot.look, fov);
      }
      setUi(0);
      return {
        p: 0, s: 0, focus: win.clone().add(new THREE.Vector3(0, 0, -60)),
        afterStory() {
          if (Math.abs(camera.fov - fov) > 1e-4) { camera.fov = fov; camera.updateProjectionMatrix(); }
          if (cam && started) {
            const c = cam(t, lt, engine);
            if (c) aim(camera, V(c.pos), V(c.look), c.fov ?? fov, c.roll ?? 0);
          }
        },
      };
    },
  };
}

/**
 * A short-landing vignette from the game (story.playVignette), played from its
 * start; the visible part begins `from` s in. cam(t) may override the camera.
 */
export function vignette({ name, dur, p, id, at, surface, approach, from = 0, cam = null, after = null }) {
  const L = V(at);
  return {
    name, frames: Math.round(dur * FPS), warm: Math.round(from * FPS) + 2, p,
    begin(engine) {
      const { camera, story, flight } = engine;
      flight.setCameraMode('free');
      const a = V(approach);
      aim(camera, a, L, 55);
      story.playVignette({ position: L.clone(), surface, id });
    },
    frame(engine, t) {
      setUi(0);
      return {
        p, s: projectToPath(L).s, focus: L,
        afterStory() { if (cam) { const c = cam(t, engine); if (c) aim(engine.camera, V(c.pos), V(c.look), c.fov ?? 50, c.roll ?? 0); } after?.(engine, t); },
      };
    },
  };
}

/** A smoothed chase-style follow camera for kinematic shots (offset in the plane's heading frame). */
export function follow({ back = 5, up = 1.3, side = 0, lookAhead = 6, lookUp = 0.4, fov = 55 } = {}) {
  return (t, pose) => {
    const d = pose.dir.clone().setY(0).normalize();
    const r = new THREE.Vector3().crossVectors(d, UP).normalize();
    const pos = pose.pos.clone().addScaledVector(d, -back).addScaledVector(UP, up).addScaledVector(r, side);
    const look = pose.pos.clone().addScaledVector(d, lookAhead).addScaledVector(UP, lookUp);
    return { pos, look, fov, roll: -(pose.bank ?? 0) * 0.3 };
  };
}

/** Plane flying a path at `speed` m/s from distance d0, with bank from the path's curvature. */
export function flyPath(points, { speed = 11, d0 = 0, bankGain = 2.2, maxBank = 0.6, scale = 1, wind = 0.3 } = {}) {
  const P = path(points);
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  return (t) => {
    const d = d0 + t * speed;
    const pos = P.at(d);
    const dir = P.tangent(d);
    P.tangent(d - 1.5, a); P.tangent(d + 1.5, b);
    const turn = Math.atan2(a.x * b.z - a.z * b.x, a.x * b.x + a.z * b.z); // + = turning right (in -Z forward frame)
    const bank = Math.max(-maxBank, Math.min(maxBank, turn * bankGain * speed / 3));
    return { pos, dir, bank, speed, scale, wind };
  };
}

export { V, UP, FWD };
