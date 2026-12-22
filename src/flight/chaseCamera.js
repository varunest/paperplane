// Gentle chase camera: low-passed position and look-at, a lagging heading so turns
// swing the view softly, a slight roll with the plane's bank, and FOV widening with
// speed. Never dips below the ground and pulls in if a wall would block it.
//
// With free steering on the street grid, the look-ahead follows the plane's own travel
// direction (never the guide), so a 90° turn into a cross street swings the view with it.
// Strong lift (float 0..1, eased thermal lift) gives a gentle camera float: the camera
// eases up and back a touch and sways slowly, like being carried.
//
//   createChaseCamera(camera) => { seed(focusPos), update(dt, {position, velocity, speed, bank, float?}, world) }
//   fovForSpeed(speed) => degrees (pure)
// The caller (flight/index.js) only calls update() in 'chase' mode; in 'free' mode the
// camera is never touched.
import * as THREE from 'three';

export const FOV_MIN = 60;
export const FOV_MAX = 68;
const DIST = 5.3;          // m behind (close enough that the folded dart reads, not a white speck)
const HEIGHT = 1.75;       // m above (high enough to see the wings, low enough to see the keel)
const LOOK_AHEAD = 5;      // m ahead of the plane
/** Where the camera rests relative to the plane (main uses it to place a cut). */
export const CHASE_REST = { dist: DIST, height: HEIGHT, lookAhead: LOOK_AHEAD };
const POS_TAU = 0.38;      // s
const LOOK_TAU = 0.16;     // s
const HEADING_TAU = 0.55;  // s
const ROLL_GAIN = 0.32;    // fraction of the plane's bank
const ROLL_TAU = 0.45;
const FOV_TAU = 0.9;
const HANDOVER = 1.6;      // s of extra-soft follow after seeding
const FLOAT_UP = 0.45;     // m the camera rises in full lift
const FLOAT_BACK = 0.5;    // m it drifts back
const FLOAT_TAU = 0.9;     // s

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** 60° at cruise, easing to 68° as the plane gets fast. */
export function fovForSpeed(speed) {
  return FOV_MIN + (FOV_MAX - FOV_MIN) * smooth(10, 18, speed ?? 0);
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createChaseCamera(camera) {
  const pos = new THREE.Vector3();
  const look = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const lookOff = new THREE.Vector3();
  let heading = 0, roll = 0, fov = camera.fov, lift = 0, float = 0, clock = 0;
  let seeded = false, since = 0;

  const fwd = new THREE.Vector3();
  const desired = new THREE.Vector3();
  const lookTarget = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const velocity = new THREE.Vector3(); // m/s, how the camera itself is moving
  const before = new THREE.Vector3();

  function seed(focus) {
    pos.copy(camera.position);
    camera.getWorldDirection(tmp);
    const d = focus ? camera.position.distanceTo(focus) : DIST;
    look.copy(camera.position).addScaledVector(tmp, Math.max(1, d));
    if (focus) {
      offset.subVectors(camera.position, focus);
      lookOff.subVectors(look, focus);
    } else {
      offset.set(0, HEIGHT, DIST);
      lookOff.set(0, 0, -LOOK_AHEAD);
    }
    heading = Math.atan2(tmp.x, -tmp.z);
    fov = camera.fov;
    roll = 0;
    lift = 0;
    float = 0;
    seeded = true;
    since = 0;
    velocity.set(0, 0, 0);
  }

  function update(dt, st, world) {
    if (!st) return;
    if (!seeded) seed(st.position);
    since += dt;
    clock += dt;
    before.copy(pos);
    float += (THREE.MathUtils.clamp(st.float ?? 0, 0, 1) - float) * (1 - Math.exp(-dt / FLOAT_TAU));
    const soft = 1 + 1.5 * (1 - smooth(0, HANDOVER, since)); // slower right after handover

    const v = st.velocity;
    const flat = Math.hypot(v.x, v.z);
    if (flat > 0.3) {
      const h = Math.atan2(v.x, -v.z);
      heading += wrap(h - heading) * (1 - Math.exp(-dt / (HEADING_TAU * soft)));
    }
    fwd.set(Math.sin(heading), 0, -Math.cos(heading));

    // vertical: lag a little behind climbs and dives so they read
    lift += (THREE.MathUtils.clamp(-v.y * 0.25, -1.2, 1.2) - lift) * (1 - Math.exp(-dt / 0.6));
    const dist = DIST + 0.08 * Math.max(0, (st.speed ?? 11) - 11) + FLOAT_BACK * float;
    // Smooth the camera's OFFSET from the plane (not its absolute position), so it
    // never falls further behind at speed but still swings gently through turns.
    desired.copy(fwd).multiplyScalar(-dist);
    desired.y += HEIGHT + lift + float * (FLOAT_UP + 0.12 * Math.sin(clock * 0.9));
    // a slow sideways sway while carried by warm air
    desired.x += fwd.z * float * 0.18 * Math.sin(clock * 0.6);
    desired.z -= fwd.x * float * 0.18 * Math.sin(clock * 0.6);
    offset.lerp(desired, 1 - Math.exp(-dt / (POS_TAU * soft)));
    desired.copy(st.position).add(offset);

    // pull in if something solid sits where the camera wants to be
    if (world?.collide && world.collide(desired, 0.35)) {
      tmp.copy(desired);
      for (const f of [0.6, 0.35]) {
        desired.lerpVectors(st.position, tmp, f);
        if (!world.collide(desired, 0.35)) break;
      }
    }
    const ground = world?.groundHeight ? world.groundHeight(desired.x, desired.z) : 0;
    desired.y = Math.max(desired.y, ground + 0.6);
    // a short final low-pass absorbs the pull-ins and the handover swing
    pos.lerp(desired, 1 - Math.exp(-dt / (0.06 + 0.5 * (soft - 1))));
    pos.y = Math.max(pos.y, ground + 0.5);
    if (dt > 1e-6) velocity.lerp(before.subVectors(pos, before).divideScalar(dt), 1 - Math.exp(-dt / 0.05));

    lookTarget.copy(fwd).multiplyScalar(LOOK_AHEAD);
    lookTarget.y += 0.6;
    lookOff.lerp(lookTarget, 1 - Math.exp(-dt / (LOOK_TAU * soft)));
    look.copy(st.position).add(lookOff);

    roll += ((st.bank ?? 0) * ROLL_GAIN - roll) * (1 - Math.exp(-dt / ROLL_TAU));

    camera.position.copy(pos);
    camera.up.set(0, 1, 0);
    camera.lookAt(look);
    camera.rotateZ(-roll);

    const f = fovForSpeed(st.speed);
    fov += (f - fov) * (1 - Math.exp(-dt / FOV_TAU));
    if (Math.abs(camera.fov - fov) > 0.005) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  return {
    seed,
    update,
    velocity,
    unseed() { seeded = false; },
  };
}
