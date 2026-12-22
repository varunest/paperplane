// The end of a flight: how the letter comes to rest, and how the camera goes with it.
// Pure (three.js math only); safe in node tests.
//
//   createFall(world, {position, velocity, quaternion?, normal?, cling?}) => {
//     rest: Vector3, duration, settle, sample(t, outPos, outQuat)
//   }
//   createFallCamera(camera, fall, velocity, world) => { update(dt), pos, look, roll, endPos }
//
// The run ends on contact, but the letter still has its speed: on the ground it skips
// and slides to a stop, off a wall it rebounds and flutters down like a leaf. The whole
// fall is worked out at the moment of contact (a few hundred small steps), so the story
// knows where the letter will lie and can plan its scene there while it is still moving.
import * as THREE from 'three';

const STEP = 1 / 120;
const KEEP = 2;                 // every 2nd step is kept: 60 samples a second
const MAX_TIME = 7;             // s
const G = 9.81;
const FLOOR_R = 0.12;           // m, the letter's height over what it lies on
const SIDE_R = 0.35;            // m, its reach to the sides
const HIT_TIME = 0.05;          // s the nose takes to give against a wall
const SLIDE_A = 3.2, SLIDE_K = 1.1; // paper on stone: steady friction (m/s^2) + drag (1/s)
const SPRING = 60, DAMP = 9;    // the letter's attitude: springy, settles in about half a second
const SETTLE_SPEED = 0.6;       // m/s: slower than this it has as good as arrived

const clamp = THREE.MathUtils.clamp;
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };

/**
 * The letter's fall from the contact to rest. A slide that would leave the place it
 * came down on (over a roof's edge, out of a fountain) is tried again with more grip.
 * cling: it stays by the wall it hit (the window cleaner's scene).
 */
export function createFall(world, hit) {
  const wall = !!hit.normal && Math.abs(hit.normal.y) < 0.5;
  if (wall) return simulate(world, hit, 1, true);
  let home = null, last = null;
  try { home = world?.surfaceAt?.(hit.position) ?? null; } catch { /* any place will do */ }
  for (const grip of [1, 2.2, 5, 12, 40]) {
    last = simulate(world, hit, grip, false);
    let at = home;
    try { at = world?.surfaceAt?.(last.rest) ?? home; } catch { /* keep */ }
    if (at === home && Math.abs(last.rest.y - hit.position.y) < 0.8) return last;
  }
  // no staying up there: over the edge it goes, down like a leaf
  return simulate(world, hit, 1, false, last.rest.y < hit.position.y - 1.5);
}

function simulate(world, { position, velocity, quaternion, normal, cling = false }, grip, wall, leaf = wall) {
  const p = position.clone(), v = velocity.clone();
  const e = new THREE.Euler(0, 0, 0, 'YXZ');
  if (quaternion) e.setFromQuaternion(quaternion);
  else e.y = Math.atan2(-v.x, -v.z);
  const ang = { x: e.x, y: e.y, z: e.z }, rate = { x: 0, y: 0, z: 0 }, aim = { x: 0, y: e.y, z: 0 };
  const probe = new THREE.Vector3(), n = new THREE.Vector3(), v0 = v.clone(), v1 = new THREE.Vector3();
  const collide = (r) => (typeof world?.collide === 'function' ? world.collide(probe, r) : null);
  const groundAt = () => {
    if (typeof world?.floorAt === 'function') return world.floorAt(p, 0.15 - FLOOR_R);
    const g = Number(world?.groundHeight?.(p.x, p.z));
    return Number.isFinite(g) ? g : 0;
  };

  // which way it leans and turns: the side it was already banked to
  const lean = Math.sign(ang.z || 0) || (Math.sin(p.x * 12.9 + p.z * 78.2) >= 0 ? 1 : -1);
  const along = new THREE.Vector3(1, 0, 0), off = new THREE.Vector3();
  // clipped the rim of a roof with its middle still outside: it tips in onto it
  let rim = -Infinity;
  if (!wall && !leaf && normal && Math.hypot(normal.x, normal.z) > 0.02 && groundAt() < p.y - 1) {
    rim = p.y - 0.4 * normal.y;
    v.addScaledVector(off.set(normal.x, 0, normal.z).normalize(), -v.dot(off) - Math.min(9, 2.8 * Math.sqrt(grip))); // (far enough in for the scene to stand)
  }
  let sink = 3, lie = 0; // m/s, and the height of the ground it is over
  if (leaf) {
    // a leaf's pace, a little quicker from high up so nobody has to wait
    sink = clamp((p.y - groundAt()) / 2.4, 2.4, 8);
    off.set(normal?.x ?? 0, 0, normal?.z ?? 0);
    if (off.lengthSq() < 1e-4) off.set(v.x, 0, v.z);
    off.normalize();
    along.set(-off.z, 0, off.x).multiplyScalar(lean);
  }
  if (wall) {
    // off the wall: a little of the speed comes back, some carries on along it
    const vn = v.dot(off);
    v1.copy(v).addScaledVector(off, -vn).multiplyScalar(0.35);
    v1.y = clamp(v1.y, -1, 0.6);
    v1.addScaledVector(off, clamp(-vn * 0.16, 0.5, 1.8));
    rate.x = 5; rate.y = lean * 2.2; rate.z = -lean * 3; // the nose rides up as it gives
  }

  const samples = [];
  const keep = () => { e.set(ang.x, ang.y, ang.z); samples.push({ p: p.clone(), q: new THREE.Quaternion().setFromEuler(e) }); };
  keep();
  let t = 0, hops = 0, floored = false, floorT = 0, settle = 0, calm = 0;
  const from = p.clone();
  for (let i = 1; t < MAX_TIME; i++) {
    t += STEP;
    lie = groundAt();
    if (rim > lie && t < 0.6) lie = rim;
    if (leaf) sink = Math.max(sink, clamp((p.y - lie) / 2.4, 2.4, 8)); // (it may go over a second edge)
    const h = STEP;
    if (wall && t <= HIT_TIME) {
      v.lerpVectors(v0, v1, smooth(t / HIT_TIME));
    } else if (cling) {
      // held by the glass: it comes to rest just off the wall, sagging a little
      v.addScaledVector(probe.copy(from).addScaledVector(off, 0.1).sub(p), 40 * h).multiplyScalar(Math.exp(-7 * h));
    } else if (floored) {
      const flat = Math.hypot(v.x, v.z);
      if (flat > 0) {
        const slow = (SLIDE_K * flat + SLIDE_A * Math.min(1, flat / 0.7)) * grip * h;
        const k = Math.max(0, 1 - slow / flat);
        v.x *= k; v.z *= k;
      }
      v.y -= G * h;
    } else {
      // the last few metres are the gentlest: it floats onto the street
      const pace = leaf ? 1.5 + (sink - 1.5) * smooth((p.y - lie) / 4) : sink;
      const fall = Math.max(0, -v.y) / pace;
      v.y -= G * h * (1 - Math.min(1.8, fall * fall));
      if (leaf) {
        // a falling leaf: side to side, tipping into each swing
        const w = smooth((t - HIT_TIME) / 0.7), sway = 1.3 * w * Math.cos(t * 3.5);
        const k = 1 - Math.exp(-2.6 * h);
        v.x += (along.x * sway + off.x * 0.35 - v.x) * k;
        v.z += (along.z * sway + off.z * 0.35 - v.z) * k;
      } else {
        const k = Math.exp(-0.35 * grip * h);
        v.x *= k; v.z *= k;
      }
    }
    p.addScaledVector(v, h);

    // what it meets
    let floor = Math.max(groundAt(), t < 0.6 ? rim : -Infinity) + FLOOR_R, landed = false;
    if (!cling) {
      probe.copy(p);
      let c = collide(FLOOR_R);
      if (c && c.kind === 'solid' && c.normal?.y > 0.7) {
        landed = true;
        if (c.point && c.point.y + FLOOR_R > p.y) floor = Math.max(floor, Math.min(c.point.y + FLOOR_R, p.y + 0.02));
      }
      if (p.y <= floor) { landed = true; p.y = floored && floor - p.y > 0.01 ? p.y + (floor - p.y) * Math.min(1, 25 * h) : floor; } // (over a low sill: eased)
      probe.copy(p); probe.y += SIDE_R + 0.03;
      c = collide(SIDE_R);
      if (c && c.kind === 'solid' && c.normal && Math.abs(c.normal.y) < 0.7) {
        n.set(c.normal.x, 0, c.normal.z).normalize();
        const into = v.x * n.x + v.z * n.z;
        if (into < 0 && t > HIT_TIME) {
          v.addScaledVector(n, -1.2 * into);
          v.x *= 0.7; v.z *= 0.7;
          rate.y += lean * Math.min(3, -into * 0.6);
        }
        if (t > HIT_TIME) p.addScaledVector(n, 0.4 * h); // eases out of it, never a jump
      }
    }
    if (landed && v.y < 0) {
      const down = -v.y, flat = Math.hypot(v.x, v.z);
      const hop = hops < 3 ? Math.min(1.5, 0.22 * down + 0.09 * flat / grip) * 0.55 ** hops : 0;
      if (!floored && hop > 0.25) {
        v.y = hop; hops++;
        rate.x += 0.9 * hop; rate.z += lean * 1.3 * hop; rate.y += lean * 0.5 * hop;
      } else {
        v.y = 0;
        if (!floored) { floored = true; floorT = t; aim.y = ang.y + lean * Math.min(0.55, flat * 0.07); }
      }
    }

    // attitude: where it would like to point, through a soft spring
    if (floored) { aim.x = 0; aim.z = lean * 0.13; }
    else if (cling) { aim.x = 0.2; aim.z = lean * 0.2; aim.y = ang.y; }
    else if (leaf) {
      const w = smooth((t - HIT_TIME) / 0.7);
      aim.x = w * (-0.22 + 0.16 * Math.sin(t * 7));
      aim.z = -lean * w * 0.55 * Math.cos(t * 3.5 + 0.5);
      aim.y = ang.y + lean * 0.12;
    } else { aim.x = clamp(v.y * 0.08, -0.35, 0.2); aim.z = lean * 0.1; aim.y = ang.y; }
    const soft = floored ? smooth((t - floorT) / 0.25) * 0.75 + 0.25 : 0.5;
    for (const k of ['x', 'y', 'z']) {
      const s = k === 'y' ? 0.25 : soft;
      rate[k] += (SPRING * s * (aim[k] - ang[k]) - DAMP * Math.sqrt(s) * rate[k]) * h;
      ang[k] += rate[k] * h;
    }

    if (i % KEEP === 0) keep();
    const speed = v.length();
    if (speed > SETTLE_SPEED || !(floored || cling)) settle = t;
    calm = (floored || cling) && speed < 0.12 && Math.abs(rate.x) + Math.abs(rate.y) + Math.abs(rate.z) < 0.04 ? calm + h : 0;
    if (calm > 0.1) break;
  }
  const end = samples[samples.length - 1], duration = (samples.length - 1) * STEP * KEEP;
  return {
    rest: end.p.clone(), duration, settle: Math.min(settle, duration), wall, cling, samples,
    /** The letter t seconds after the contact (before: the contact; after: at rest). */
    sample(time, outP, outQ) {
      const x = clamp(time / (STEP * KEEP), 0, samples.length - 1);
      const i = Math.min(samples.length - 1, Math.floor(x)), j = Math.min(samples.length - 1, i + 1);
      outP?.lerpVectors(samples[i].p, samples[j].p, x - i);
      outQ?.slerpQuaternions(samples[i].q, samples[j].q, x - i);
    },
  };
}

// ------------------------------------------------------------------ camera
const BACK = 3.7, UP_BY = 1.35;  // m: where it ends up, behind and above the letter
const FOLLOW = 3.2, LOOK = 6;    // rad/s: how firmly the camera and its gaze follow
const CLOSE_IN = 1.5;            // s to ease from the chase framing to that one
const ROLL_TAU = 0.4;            // s

/**
 * The camera has momentum too: it starts with the speed it was flying at and settles
 * behind the letter (a critically damped follow that lags behind nothing at a steady
 * speed, so a slide is followed exactly and a sudden stop becomes a slow one).
 */
export function createFallCamera(camera, fall, velocity, world) {
  const lp = fall.samples[0].p;
  const off0 = camera.position.clone().sub(lp);
  const dir = off0.clone().setY(0);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
  dir.normalize();
  const off1 = dir.clone().multiplyScalar(BACK).setY(UP_BY);
  const gaze = camera.getWorldDirection(new THREE.Vector3());
  const look0 = camera.position.clone().addScaledVector(gaze, off0.length() + 4).sub(lp);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const roll0 = Math.asin(clamp(right.y, -1, 1));

  const a = { p: lp.clone(), v: velocity.clone() }, b = { p: lp.clone(), v: velocity.clone() };
  const now = lp.clone(), prev = lp.clone(), pv = new THREE.Vector3(), acc = new THREE.Vector3();
  const pos = camera.position.clone(), look = lp.clone().add(look0), off = new THREE.Vector3(), tmp = new THREE.Vector3();
  let t = 0, pull = 1, pullV = 0;
  const follow = (s, w, h) => {
    acc.subVectors(now, s.p).multiplyScalar(w * w);
    acc.addScaledVector(tmp.subVectors(pv, s.v), 2 * w);
    s.v.addScaledVector(acc, h);
    s.p.addScaledVector(s.v, h);
  };
  const blocked = (q) => { const c = world?.collide?.(q, 0.35); return !!c && c.kind === 'solid'; };
  const self = {
    pos, look, roll: roll0,
    /** Where it will stand once the letter lies still. */
    endPos: fall.rest.clone().add(off1),
    update(dt) {
      for (let left = dt; left > 1e-9;) {
        const h = Math.min(1 / 120, left);
        left -= h;
        t += h;
        fall.sample(t, now);
        pv.subVectors(now, prev).divideScalar(h);
        prev.copy(now);
        follow(a, FOLLOW, h);
        follow(b, LOOK, h);
      }
      const w = smooth(t / CLOSE_IN);
      off.lerpVectors(off0, off1, w);
      // something solid where it wants to be: closer to the letter, eased
      let want = 1;
      for (const k of [1, 0.6, 0.35]) { want = k; if (!blocked(tmp.copy(a.p).addScaledVector(off, k))) break; }
      for (let left = dt; left > 1e-9; left -= 1 / 120) {
        const h = Math.min(1 / 120, left);
        pullV += (36 * (want - pull) - 12 * pullV) * h;
        pull += pullV * h;
      }
      pos.copy(a.p).addScaledVector(off, pull);
      const g = Number(world?.groundHeight?.(pos.x, pos.z));
      // (a soft floor: it levels out over the street instead of touching down on it)
      if (Number.isFinite(g)) { const y = pos.y - g - 0.6; pos.y = g + 0.6 + (y + Math.sqrt(y * y + 0.04)) / 2; }
      look.copy(b.p).addScaledVector(look0, 1 - w);
      self.roll = roll0 * Math.exp(-t / ROLL_TAU);
    },
  };
  return self;
}
