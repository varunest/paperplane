// Easing, keyframe tracks and a small camera director for the story
// cinematics. Everything here is eased: no robotic linear tweens.
// The pure helpers (easing, segment, bezier3, sampleTrack) are node-safe.
import * as THREE from 'three';

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

export const easeInOutCubic = (x) => {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
export const easeInCubic = (x) => Math.pow(clamp01(x), 3);
export const easeInOutSine = (x) => -(Math.cos(Math.PI * clamp01(x)) - 1) / 2;
/** Perlin smootherstep: zero velocity and acceleration at both ends. */
export const smoother = (x) => {
  const t = clamp01(x);
  return t * t * t * (t * (t * 6 - 15) + 10);
};
/** Damped overshoot that settles at 1 (a soft "landing"). */
export const easeOutBack = (x, k = 1.4) => {
  const t = clamp01(x) - 1;
  return 1 + (k + 1) * t * t * t + k * t * t;
};

/** Where t sits inside [a, b], clamped to 0..1. */
export const segment = (t, a, b) => clamp01((t - a) / (b - a));

/** Quadratic Bezier through a (t=0) and c (t=1); writes into out (plain or Vector3). */
export function bezier3(a, b, c, t, out = { x: 0, y: 0, z: 0 }) {
  const u = 1 - t;
  const w0 = u * u, w1 = 2 * u * t, w2 = t * t;
  out.x = a.x * w0 + b.x * w1 + c.x * w2;
  out.y = a.y * w0 + b.y * w1 + c.y * w2;
  out.z = a.z * w0 + b.z * w1 + c.z * w2;
  return out;
}

/** Derivative direction of the quadratic Bezier at t (not normalised). */
export function bezier3Tangent(a, b, c, t, out = new THREE.Vector3()) {
  const u = 1 - t;
  out.x = 2 * u * (b.x - a.x) + 2 * t * (c.x - b.x);
  out.y = 2 * u * (b.y - a.y) + 2 * t * (c.y - b.y);
  out.z = 2 * u * (b.z - a.z) + 2 * t * (c.z - b.z);
  return out;
}

/**
 * Keyframe track. keys = [[t, value, ease?], ...] sorted by t; value is a
 * number or an array of numbers. The ease on a key shapes the segment that
 * arrives at it (default smoother). Holds the end values outside the range.
 */
export function sampleTrack(keys, t, out) {
  const hold = (v) => (out && typeof v !== 'number' ? copyInto(out, v) : v);
  if (t <= keys[0][0]) return hold(keys[0][1]);
  for (let i = 1; i < keys.length; i++) {
    const k1 = keys[i];
    const t1 = k1[0];
    if (t <= t1) {
      const v1 = k1[1], ease = k1[2] ?? smoother;
      const t0 = keys[i - 1][0], v0 = keys[i - 1][1];
      const k = ease(t1 > t0 ? (t - t0) / (t1 - t0) : 1);
      if (typeof v0 === 'number') return v0 + (v1 - v0) * k;
      const o = out ?? new Array(v0.length);
      for (let j = 0; j < v0.length; j++) o[j] = v0[j] + (v1[j] - v0[j]) * k;
      return o;
    }
  }
  return hold(keys[keys.length - 1][1]);
}

function copyInto(out, v) {
  for (let j = 0; j < v.length; j++) out[j] = v[j];
  return out;
}

/** Frame-rate independent exponential approach factor. */
export const damp = (rate, dt) => 1 - Math.exp(-rate * dt);

/** A gentle hand-held drift (a few slow sines), amplitude in meters. */
export function handheld(t, amp, out = new THREE.Vector3()) {
  return out.set(
    Math.sin(t * 0.61) * 0.6 + Math.sin(t * 1.37 + 1.3) * 0.4,
    Math.sin(t * 0.83 + 0.4) * 0.6 + Math.sin(t * 1.71 + 2.1) * 0.4,
    Math.sin(t * 0.47 + 2.2) * 0.5,
  ).multiplyScalar(amp);
}

/**
 * Camera director: remembers where the camera was when a shot began and
 * blends from there to a (possibly moving) desired position and look point.
 */
export function createDirector(camera) {
  const fromPos = new THREE.Vector3();
  const fromLook = new THREE.Vector3();
  const look = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const lastSet = new THREE.Vector3();
  let mine = false;
  let fromRoll = 0;
  return {
    look,
    /** False once something else (main, the chase camera) has moved the camera. */
    get mine() {
      if (mine && camera.position.distanceToSquared(lastSet) > 1e-8) mine = false;
      return mine;
    },
    release() { mine = false; },
    /** Capture the current camera as the blend origin; lookDist guesses its focus. */
    capture(lookDist = 8) {
      fromPos.copy(camera.position);
      camera.getWorldDirection(tmp);
      fromLook.copy(camera.position).addScaledVector(tmp, lookDist);
      look.copy(fromLook);
      lastSet.copy(camera.position);
      fromRoll = 0;
      mine = true;
    },
    /** Move the blend's origin (a camera still following something): the next blend starts from here. */
    track(pos, lookAt, roll = 0) {
      fromPos.copy(pos);
      fromLook.copy(lookAt);
      fromRoll = roll;
    },
    /** Blend from the captured pose (w=0) to pos/lookAt (w=1), wl for the look. */
    blend(pos, lookAt, w, wl = w) {
      camera.position.lerpVectors(fromPos, pos, w);
      look.lerpVectors(fromLook, lookAt, wl);
      camera.lookAt(look);
      if (fromRoll) camera.rotateZ(fromRoll * (1 - wl));
      lastSet.copy(camera.position);
    },
    set(pos, lookAt) {
      camera.position.copy(pos);
      look.copy(lookAt);
      camera.lookAt(look);
      lastSet.copy(camera.position);
      mine = true;
    },
  };
}
