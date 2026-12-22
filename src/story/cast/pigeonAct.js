// The pigeon's scene, as acting: he walks in about his own business, the letter comes down
// beside him, he startles, considers it (one eye, then the other), tries it, asks the camera,
// and leaves with it. Everything is timed from `land`, the moment the letter touches down.
// Works in the space of the scene (y up, ground at 0). Used by vignettes.js and the studio.
import * as THREE from 'three';
import { STRIDE, wingbeat } from './bird.js';

const { sin, cos, min, max, exp, PI, atan2, hypot } = Math;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;
const bump = (a, b, x) => sin(PI * clamp((x - a) / (b - a)));
const wrap = (a) => atan2(sin(a), cos(a));

/** Beats of the scene, seconds after the letter lands. */
export const BEATS = { notice: 0.04, creep: 0.42, look1: 0.80, look2: 1.06, peck: 1.32, tug: 1.62, ask: 1.86, take: 2.22, crouch: 2.52, leap: 2.68 };
const FLIGHT = 2.5;      // s from the leap until he is out of sight
const FLAPS = 7.2;       // wingbeats a second

/**
 * letter: {rest: Vector3, quat: Quaternion, grip: Vector3} where it lies, and the point of its edge he takes.
 * eye: the camera, in the scene's space. Returns {step(t, dt), letterAt: Vector3, letterQ: Quaternion, held, gone}.
 */
export function createPigeonAct(bird, { to, land, letter, flyEnd, eye }) {
  const P = bird.pose, hold = bird.beakTip;
  // the walk ends where the bill can reach the letter's edge: whole steps, so both feet are down
  const steps1 = 6, steps2 = 3, h = STRIDE / 2, total = (steps1 + steps2) * h;
  const dir = P.dir.set(letter.rest.x - to.x + 0.5, 0, letter.rest.z - to.z + 0.10).normalize();
  P.from.copy(to).addScaledVector(dir, -total);
  const walkTime = min(1.35, land + 0.1), t0 = max(-0.15, land - 0.02 - walkTime);
  const T = {}; for (const [k, v] of Object.entries(BEATS)) T[k] = land + v;
  const heading = atan2(dir.z, dir.x);
  /** Head turn (about Y) that points the bill, or with side one eye, at a place. */
  const faceTo = (p, side = 0) => { const a = -(atan2(p.z - to.z, p.x - to.x - 0.06) - heading); return clamp(wrap(a - side * 1.05), -1.9, 1.9); };
  const looks = [ // [time, yaw, pitch, roll]
    [-9, 0, 0.02, 0], [t0 + 0.5, 0.22, 0, 0], [t0 + 0.85, -0.1, 0.05, 0],
    [T.notice, faceTo(letter.rest) * 0.6, 0.20, 0], [T.notice + 0.2, faceTo(letter.rest, 1), 0.05, 0.12],
    [T.creep, 0.05, -0.1, 0],
    [T.look1, faceTo(letter.rest, -1), -0.12, -0.42], [T.look2, faceTo(letter.rest, 1), -0.14, 0.48], [T.peck - 0.10, faceTo(letter.grip) * 0.5, -0.4, 0],
    [T.ask, faceTo(eye, eye.x > to.x ? -0.35 : 0.35), 0.10, 0.22], [T.ask + 0.2, faceTo(eye, 0.1), 0.08, -0.16],
    [T.take - 0.06, faceTo(letter.grip) * 0.5, -0.4, 0], [T.crouch - 0.06, 0, 0.16, 0], [T.leap, 0, 0.0, 0],
  ];
  const at = letter.rest.clone(), q = letter.quat.clone();
  // the letter once taken: it swings from the bill, a light thing in the air
  const arm = letter.rest.clone().sub(letter.grip), armLen = arm.length(), swing = arm.clone().normalize(), vel = new THREE.Vector3(), held = { v: false };
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), tip = new THREE.Vector3(), prev = new THREE.Vector3(), d = new THREE.Vector3(), q1 = new THREE.Quaternion(), want = new THREE.Vector3(), slip = new THREE.Vector3();
  const beat = {}, sideTo = new THREE.Vector3(1, 0, 0.6);
  const start = new THREE.Vector3(), ctrl = new THREE.Vector3(), path = new THREE.Vector3(), ahead = new THREE.Vector3();
  let yaw = -heading, yawV = 0, bank = 0, launched = false, looseT = -1;
  const loose = bird.loose, lp = new THREE.Vector3(), lv = new THREE.Vector3();
  const bez = (u, out) => out.copy(start).multiplyScalar((1 - u) * (1 - u)).addScaledVector(ctrl, 2 * u * (1 - u)).addScaledVector(flyEnd, u * u);

  function groundPose(t) {
    // the walk, in two goes, slowing into the last step of each
    const go = (a, b) => { const u = clamp((t - a) / (b - a)); return u + sin(2 * PI * u) * -0.035 * (u > 0.5 ? 1 : 0.4); };
    const w1 = go(t0, T.notice), w2 = go(T.creep, T.look1 - 0.06);
    P.walk = (w1 * steps1 + w2 * steps2) * h;
    P.step = max(sstep(t0 - 0.2, t0, t) * (1 - sstep(T.notice - 0.05, T.notice + 0.12, t)), sstep(T.creep - 0.05, T.creep + 0.08, t) * (1 - sstep(T.look1 - 0.12, T.look1 + 0.04, t)));
    // startled: tall, the wings half thought of
    const jump = sstep(T.notice, T.notice + 0.07, t) * (1 - sstep(T.creep - 0.12, T.creep + 0.2, t));
    const peck = sstep(T.peck, T.peck + 0.11, t) * (1 - sstep(T.peck + 0.15, T.peck + 0.27, t));
    const tug = sstep(T.tug - 0.13, T.tug, t) * (1 - sstep(T.tug + 0.12, T.tug + 0.22, t));
    const take = sstep(T.take, T.take + 0.12, t) * (1 - sstep(T.take + 0.16, T.crouch - 0.02, t));
    const down = max(peck, tug, take);
    const yank = bump(T.tug, T.tug + 0.06, t) + 0.8 * bump(T.tug + 0.06, T.tug + 0.12, t);
    P.reach = down;
    P.beak.copy(letter.grip).addScaledVector(dir, -0.012 * yank); P.beak.y += 0.008 + 0.010 * yank;
    const crouch = sstep(T.crouch - 0.03, T.leap - 0.03, t);
    P.pitch = -0.50 * down + 0.13 * jump + 0.05 * sstep(T.ask - 0.05, T.ask + 0.12, t) * (1 - down) + 0.05 * sin(t * 1.9) * 0.3 + 0.14 * crouch + 0.05 * yank;
    P.crouch = 0.014 * down - 0.007 * jump + 0.030 * crouch;
    P.neck = 0.016 * jump - 0.006 * P.step - 0.022 * crouch * (1 - down);
    P.roll = 0;
    P.flick = 0.9 * bump(T.notice, T.notice + 0.26, t) + 0.35 * bump(T.notice + 0.3, T.notice + 0.5, t) + 0.3 * bump(T.tug, T.tug + 0.2, t);
    P.ruffle = 0.8 * sstep(T.ask + 0.02, T.ask + 0.12, t) * (1 - sstep(T.ask + 0.2, T.ask + 0.34, t));
    P.tail = 0.05 * sin(t * 2.3) + 0.22 * bump(T.notice + 0.05, T.notice + 0.3, t) - 0.18 * bump(T.look2, T.look2 + 0.2, t) + 0.12 * crouch + 0.1 * down;
    P.fan = 0.12 * jump + 0.35 * crouch;
    P.jaw = 0.55 * (bump(T.peck + 0.05, T.peck + 0.17, t) + bump(T.tug - 0.10, T.tug + 0.0, t) + bump(T.take, T.take + 0.12, t)) + 0.10 * (tug + (t > T.take + 0.12 ? 1 : 0));
    // the wings come up and open for the first beat while the legs load
    const up = sstep(T.crouch + 0.02, T.leap, t);
    P.fold = 1 - 0.9 * up; P.flap = mix(-0.2, 1.3, up); P.hand = 0; P.twist = 0.1 * up; P.sweep = -0.12 * up;
    P.air = 0; P.tuck = 0;
  }

  function flightPose(t, dt) {
    const s = t - T.leap;
    if (!launched) {
      launched = true;
      start.copy(P.from).addScaledVector(P.dir, P.walk); start.x += bird.bodyRest.x * dir.x; start.z += bird.bodyRest.x * dir.z;
      start.y += bird.bodyRest.y - P.crouch;
      ctrl.set(start.x + Math.sign(flyEnd.x || 1) * 0.45, start.y + 1.25, start.z + Math.sign(flyEnd.z || -1) * 0.35);
      looseT = t + 0.10; lp.copy(start).add(p0.set(-0.05, 0.05, 0.10)); lv.set(-0.35, 0.55, 0.45);
    }
    // the push from the legs, then the wings: quickening all the way
    const u = min(1, (s + 0.10 * s * (1 - exp(-s * 6)) ) / FLIGHT);
    bez(u, path); bez(min(1, u + 0.02), ahead); if (u >= 0.98) ahead.copy(flyEnd).add(p0.copy(flyEnd).sub(ctrl).multiplyScalar(0.02));
    ahead.sub(path);
    const climb = atan2(ahead.y, hypot(ahead.x, ahead.z));
    const wantYaw = -atan2(ahead.z, ahead.x), err = wrap(wantYaw - yaw), k = 5.5 * sstep(0.02, 0.35, s);
    yawV += (err * k * k * 0.6 - yawV * k * 1.5) * dt; yaw += yawV * dt;
    bank += (clamp(yawV * -0.38, -0.95, 0.95) - bank) * (1 - exp(-dt * 7));
    const effort = mix(1, 0.62, sstep(0.5, 1.7, s));
    wingbeat(s * FLAPS, effort, beat);
    const open = sstep(0, 0.05, s);
    Object.assign(P, { fold: mix(0.1, beat.fold, open), flap: mix(1.3, beat.flap, open), hand: beat.hand * open, twist: beat.twist, sweep: beat.sweep });
    path.y += beat.bob * mix(0.013, 0.006, sstep(0.3, 1.5, s)) * sstep(0, 0.1, s);
    P.at.copy(path); P.yaw = yaw; P.air = sstep(0, 0.12, s);
    P.pitch = mix(0.14, 0.78, sstep(0, 0.22, s)) - 0.36 * sstep(0.35, 1.5, s) + 0.05 * beat.bob + (climb - 0.8) * 0.15;
    P.roll = -bank;
    P.tuck = sstep(0.05, 0.34, s); P.crouch = 0; P.step = 0; P.reach = 0; P.neck = 0;
    P.fan = mix(0.5, 1, sstep(0, 0.12, s)) - 0.72 * sstep(0.55, 1.5, s); P.tail = -0.30 * sstep(0, 0.15, s) + 0.28 * sstep(0.5, 1.3, s) + 0.05 * beat.bob;
    P.jaw = 0.1; P.flick = 0; P.ruffle = 0;
    P.head.pitch = -0.35 * P.pitch; // level, looking where he goes
    return u;
  }

  const api = {
    letterAt: at, letterQ: q, held: false, gone: false, beats: T,
    step(t, dt) {
      let look = looks[0];
      for (const l of looks) if (t >= l[0]) look = l;
      P.head.yaw = look[1]; P.head.pitch = look[2]; P.head.roll = look[3];
      if (t < T.leap) groundPose(t); else if (flightPose(t, dt) >= 1) api.gone = true;
      bird.update(dt);
      bird.root.updateMatrixWorld(true);
      hold.getWorldPosition(tip); bird.root.parent?.worldToLocal(tip);
      const grab = T.take + 0.13;
      if (t < grab) {
        // a peck shifts it, a tug drags the near edge up and lets it slap down
        const y = bump(T.tug, T.tug + 0.06, t) + 0.8 * bump(T.tug + 0.06, T.tug + 0.12, t), slide = sstep(T.tug, T.tug + 0.12, t);
        slip.copy(dir).multiplyScalar(-0.014 * slide - 0.006 * y);
        at.copy(letter.rest).add(slip); at.y += 0.006 * y;
        q1.setFromAxisAngle(d.set(-dir.z, 0, dir.x), -0.10 * y - 0.05 * bump(T.peck + 0.10, T.peck + 0.17, t));
        q.copy(q1).multiply(letter.quat);
        prev.copy(tip);
        return api;
      }
      if (!api.held) { api.held = true; swing.copy(at).sub(tip); swing.normalize(); p1.copy(swing); vel.set(0, 0, 0); }
      // it hangs from its edge: down, forward of his breast on the ground, streaming back in the air,
      // and always a little late (a spring on its direction, underdamped), with a flutter
      const air = sstep(T.leap, T.leap + 0.3, t);
      slip.copy(tip).sub(prev).divideScalar(max(dt, 1e-3)); prev.copy(tip);          // the bill's speed
      want.copy(dir).multiplyScalar(0.62 * (1 - air)); want.y -= 0.85;
      want.addScaledVector(slip, -0.16);
      want.x += sin(t * 31) * 0.10 * air; want.z += sin(t * 37 + 1) * 0.12 * air;
      // ...and out to one side of him, so that whoever lost it can see it go
      p0.set(Math.sin(yaw), 0, Math.cos(yaw)); want.addScaledVector(p0, 0.75 * sstep(T.leap + 0.2, T.leap + 0.7, t) * (p0.dot(sideTo) < 0 ? -1 : 1));
      want.normalize();
      const n = max(1, Math.ceil(dt / 0.008)), hs = dt / n;
      for (let i = 0; i < n; i++) { vel.addScaledVector(p0.copy(want).sub(p1), 150 * hs).multiplyScalar(exp(-13 * hs)); p1.addScaledVector(vel, hs); }
      p1.normalize();
      const low = (letter.rest.y - tip.y) / armLen;                                  // it can't go through the ground
      d.copy(p1); if (d.y < low && low < 0) { d.y = 0; d.normalize().multiplyScalar(Math.sqrt(1 - low * low)); d.y = low; }
      q1.setFromUnitVectors(swing, d); q.premultiply(q1).normalize(); swing.copy(d);
      at.copy(tip).addScaledVector(d, armLen);
      if (loose && looseT > 0 && t > looseT) {
        // a small covert shaken out by the first beats, rocking down
        loose.visible = true;
        const s = t - looseT;
        lv.x += (sin(s * 5.2) * 0.30 - lv.x) * (1 - exp(-3 * dt)); lv.z += (cos(s * 4.1) * 0.16 - lv.z) * (1 - exp(-3 * dt)); lv.y += (-0.27 - 0.10 * cos(s * 10.4) - lv.y) * (1 - exp(-3.4 * dt));
        lp.addScaledVector(lv, dt); if (lp.y < 0.008) { lp.y = 0.008; lv.set(0, 0, 0); } else loose.rotation.set(sin(s * 5.2 + 0.6) * 0.7, s * 1.1, cos(s * 5.2) * 0.45);
        loose.position.copy(lp);
      }
      return api;
    },
  };
  return api;
}
