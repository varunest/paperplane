// Flight: the paper plane, its physics, the wind it rides, and the chase camera.
// Interface (Task 2 contract, flight/index.js):
//   createFlight(scene, camera, world, events) => {
//     plane: Object3D,                       // local forward is -Z, up is +Y
//     start(pose:{position, quaternion?, velocity?, s?}),   // s: optional path hint
//     update(dt, palette, input) => FlightState,
//     setAssistTarget(Vector3|null),
//     setCameraMode('chase'|'free'),         // 'free': the camera is never touched here
//   }
// FlightState: {position, velocity, speed, s, lateral, alive, inWind:null|'updraft'|'stream'|'cross'|'downdraft', bank,
//               windLevel 0..1 (eased), lift 0..1 (eased thermal lift), gust 0..1 (ambient gust here),
//               windSide -1..1 (eased crosswind across the plane: + pushes it to its right),
//               cushion -1..1 (eased wall cushion: air off a facade easing the plane along it, + to its right)}
//   (thermals report as 'updraft'; 'wind:enter' is not emitted for downdrafts: they are a soft hazard, not a lift)
// Emits on the bus: 'run:end' {reason:'ground'|'wall'|'landing', position, surface, velocity, cameraVelocity, normal?},
//                   'run:contact' {severity:'soft'|'hard', kind, point, normal, speed}  ('hard' = a glancing touch on a solid),
//                   'wind:enter' {type}.
// World contract used: getWindSources(), collide(pos, radius), groundHeight(x, z), surfaceAt(pos).
import * as THREE from 'three';
import { createGliderState, stepGliderInPlace, SUBSTEP, MIN_SPEED, headingOf } from './physics.js';
import { sampleWindDetailed } from './wind.js';
import { createPlaneMesh, createTrail } from './planeMesh.js';
import { createWindVisuals } from './windVisuals.js';
import { createChaseCamera } from './chaseCamera.js';
import { createAirflow } from './airflow.js';

const PLANE_RADIUS = 0.4;     // collision radius, m
const GROUND_CLEARANCE = 0.12;
const SOFT_SLOW = 0.7;        // soft hits keep 70 % of airspeed
const GRAZE_SLOW = 0.8;       // glancing touches on solids keep 80 %
const HEAD_ON = 0.6;          // dot(dir, -normal) above this on a solid ends the run
const CONTACT_COOLDOWN = 0.35; // s between contact events (and between speed losses)
const SOFT_GRACE = 0.5;       // s after a soft hit during which soft colliders are ignored (no re-hits on a wire)
const LANDING_NORMAL_Y = 0.7; // a solid surface facing up this much (roof, ledge, tank top) is a landing
const MAX_SUBSTEPS = 8;       // per update; main clamps dt to 1/20 s (3 substeps), so this only guards abuse
const WIND_ENTER_LEVEL = 0.2;
const BUMP_TAU = 0.14;        // s, the drawn plane catches up after a glancing touch
// Wall cushion: air deflecting off a facade. A few short probes ahead find a wall;
// a shallow approach (incidence below CUSHION_INC0, fading out by CUSHION_INC1) gets a
// yaw bias along the wall (physics, capped with the other air yaw) and a soft push off
// it, easing in as the time to contact drops from CUSHION_TTC1 to CUSHION_TTC0.
// Head-on or very fast approaches get nothing: walls still matter.
export const CUSHION_RANGE = 12;         // m, perpendicular distance looked at
export const CUSHION_TTC0 = 0.7;         // s to contact: full strength
export const CUSHION_TTC1 = 2.2;         // s to contact: it starts
export const CUSHION_INC0 = (45 * Math.PI) / 180;
export const CUSHION_INC1 = (58 * Math.PI) / 180;
const CUSHION_PUSH = 2.2;                // m/s off the wall at full strength
const CUSHION_TAU = 0.15;                // s, ease on the cushion level
const CUSHION_RAYS = [0, -0.7, 0.7, -1.2, 1.2]; // rad off the heading
const CUSHION_STEPS = [2, 4, 6, 8.5, 11, 14];      // m along each ray

export function createFlight(scene, camera, world, events) {
  const mesh = createPlaneMesh();
  const plane = mesh.group;
  scene.add(plane);
  const trail = createTrail(scene);
  const windViz = createWindVisuals(scene);
  const chase = createChaseCamera(camera);
  const airflow = createAirflow();
  // A sibling, not a child: story measures and scales the plane group, so nothing of
  // ours may live under it. The streak copies the plane's transform every frame.
  scene.add(airflow.object);
  function syncAirflow() {
    const o = airflow.object;
    if (cameraMode !== 'chase' || !plane.visible || !plane.parent) { o.visible = false; return; }
    plane.updateWorldMatrix(true, false);
    plane.matrixWorld.decompose(o.position, o.quaternion, o.scale);
  }

  let st = null;          // GliderState
  let alive = false;
  let inWind = null;
  let windLevel = 0;
  let liftLevel = 0;      // eased thermal lift, for the camera float
  let rideLevel = 0;      // eased stream riding, for the ribbons and the airflow streak
  let gustNow = 0;
  let windSide = 0;       // eased crosswind across the plane: + from its left (pushing right), -1..1
  let assist = null;
  let cameraMode = 'chase';
  let contactCooldown = 0;
  let softGrace = 0;
  let time = 0;
  let cushion = 0;         // eased wall cushion, -1..1 (+ = eases the plane to its right)
  const cushionDir = new THREE.Vector3(); // off the wall last found (the push eases out with the level)
  const cushionProbe = new THREE.Vector3();
  const cushionN = new THREE.Vector3();

  const windVec = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const nScratch = new THREE.Vector3();
  const softN = new THREE.Vector3();
  const airDir = new THREE.Vector3();
  const ZERO = new THREE.Vector3();
  const chaseIn = { position: null, velocity: null, speed: 0, bank: 0, float: 0 };
  const windInfo = { s: 0, lateral: 0, t: 0 };
  const windRes = { wind: null, dominant: null, level: 0, lift: 0, gust: 0 };
  const cushionHit = { kind: null, normal: new THREE.Vector3(), point: new THREE.Vector3(), tag: null, src: null };
  // the FlightState update() returns: one object, rewritten every frame (copy what you keep)
  const snap = {
    position: new THREE.Vector3(), velocity: new THREE.Vector3(), speed: 0, s: 0, lateral: 0, alive: false,
    inWind: null, bank: 0, windLevel: 0, lift: 0, gust: 0, windSide: 0, cushion: 0,
  };
  const vizCtx = { plane: null, ride: 0, level: 0, lift: 0, alive: false };
  const stepInput = { pitch: 0, yaw: 0, assistTarget: null, cushion: 0 };
  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  // a bump turns and moves the glider at once; what is drawn eases there over BUMP_TAU
  const bumpP = new THREE.Vector3(), bumpQ = new THREE.Quaternion(), poseQ = new THREE.Quaternion();
  const drawnP = new THREE.Vector3(), drawnQ = new THREE.Quaternion(), easeQ = new THREE.Quaternion();
  let bumped = false, bump = 0;
  const tipL = new THREE.Vector3(), tipR = new THREE.Vector3();
  const input0 = { pitch: 0, yaw: 0, assistTarget: null };
  const emit = (name, payload) => events?.emit?.(name, payload);

  function sources() {
    try { return world?.getWindSources?.() ?? []; } catch { return []; }
  }

  function snapshot() {
    if (!st) {
      return { position: plane.position.clone(), velocity: new THREE.Vector3(), speed: 0, s: 0, lateral: 0, alive: false, inWind: null, bank: 0 };
    }
    snap.position.copy(st.position); snap.velocity.copy(st.velocity); snap.speed = st.velocity.length();
    snap.s = st.s; snap.lateral = st.lateral; snap.alive = alive; snap.inWind = inWind; snap.bank = st.bank;
    snap.windLevel = windLevel; snap.lift = liftLevel; snap.gust = gustNow; snap.windSide = windSide; snap.cushion = cushion;
    return snap;
  }

  function end(reason, normal = null) {
    if (!alive) return;
    alive = false;
    let surface = 'street';
    try { surface = world?.surfaceAt?.(st.position) ?? surface; } catch { /* keep default */ }
    const payload = { reason, position: st.position.clone(), surface, velocity: st.velocity.clone(), cameraVelocity: chase.velocity.clone() };
    if (normal) payload.normal = normal.clone();
    emit('run:end', payload);
  }

  function deflect(normal, slow, loseSpeed, soft) {
    dir.set(Math.sin(st.heading) * Math.cos(st.gamma), Math.sin(st.gamma), -Math.cos(st.heading) * Math.cos(st.gamma));
    let n = normal;
    if (soft) {
      // soft things (wires, laundry, leaves) push you over/under/aside, never backwards:
      // drop the normal's component along the horizontal heading before reflecting
      const fx = Math.sin(st.heading), fz = -Math.cos(st.heading);
      const along = normal.x * fx + normal.z * fz;
      softN.set(normal.x - along * fx, normal.y, normal.z - along * fz);
      if (softN.lengthSq() < 1e-4) softN.set(0, normal.y >= 0 ? 1 : -1, 0);
      n = softN.normalize();
    }
    const dn = dir.dot(n);
    if (dn < 0) dir.addScaledVector(n, -1.3 * dn).normalize();
    else if (soft) dir.addScaledVector(n, 0.25).normalize(); // already leaving: just a nudge
    bumped = true;
    const flat = Math.hypot(dir.x, dir.z);
    if (flat > 1e-3) st.heading = headingOf(dir);
    st.gamma = THREE.MathUtils.clamp(Math.atan2(dir.y, Math.max(flat, 1e-3)), -0.6, 0.3);
    if (loseSpeed) st.speed = Math.max(MIN_SPEED, st.speed * slow);
    st.yawRate *= 0.3;
    // nudge out of the obstacle
    for (let i = 0; i < (soft ? 2 : 6); i++) {
      st.position.addScaledVector(n, 0.12);
      if (!world?.collide?.(st.position, PLANE_RADIUS)) break;
    }
  }

  /**
   * Wall cushion target for this frame: probes ahead (allocation-free here; a hit
   * from world.collide is the world's). Returns -1..1 and sets cushionDir.
   */
  function wallCushion() {
    if (!world?.collide) return 0;
    const h = st.heading, p = st.position;
    let best = Infinity, nx = 0, nz = 0;
    for (let r = 0; r < CUSHION_RAYS.length; r++) {
      const a = h + CUSHION_RAYS[r], ux = Math.sin(a), uz = -Math.cos(a);
      for (let k = 0; k < CUSHION_STEPS.length; k++) {
        const d = CUSHION_STEPS[k];
        cushionProbe.set(p.x + ux * d, p.y, p.z + uz * d);
        const hit = world.collide(cushionProbe, PLANE_RADIUS, cushionHit);
        // soft things (balcony skins, trees, wires) hide nothing: look on through them
        if (!hit || hit.kind !== 'solid') continue;
        if (hit.normal && Math.abs(hit.normal.y) < 0.5) {
          cushionN.set(hit.normal.x, 0, hit.normal.z).normalize();
          // perpendicular distance from the plane to the wall face
          const perp = d * Math.max(0, -(ux * cushionN.x + uz * cushionN.z)) - PLANE_RADIUS;
          if (perp < best) { best = perp; nx = cushionN.x; nz = cushionN.z; }
        }
        break; // the first solid along a ray hides what is behind it
      }
    }
    if (best === Infinity) return 0;
    const fx = Math.sin(h), fz = -Math.cos(h);
    const into = -(fx * nx + fz * nz);              // sin(incidence) from the wall plane
    if (into <= 0) return 0;                        // already flying away from it
    const inc = Math.asin(Math.min(1, into));
    const shallow = 1 - THREE.MathUtils.smoothstep(inc, CUSHION_INC0, CUSHION_INC1);
    if (best > CUSHION_RANGE) return 0;
    const ttc = Math.max(0, best) / Math.max(0.5, st.speed * into); // s until the wall at this heading
    const near = 1 - THREE.MathUtils.smoothstep(ttc, CUSHION_TTC0, CUSHION_TTC1);
    const calm = 1 - THREE.MathUtils.smoothstep(st.speed, 17, 21); // too fast to turn: no help
    const align = THREE.MathUtils.smoothstep(into, 0, 0.3); // nearly along it already: let go (no bounce off)
    const k = shallow * near * calm * align;
    if (k <= 0) return 0;
    cushionDir.set(nx, 0, nz);
    const rx = Math.cos(h), rz = Math.sin(h);       // right of heading
    return Math.sign(nx * rx + nz * rz || 1) * k;   // wall normal to the right: ease right
  }

  function contacts() {
    // ground first: touching it ends the run
    const ground = world?.groundHeight?.(st.position.x, st.position.z) ?? 0;
    if (st.position.y <= ground + GROUND_CLEARANCE) {
      st.position.y = ground + GROUND_CLEARANCE;
      end('ground', nScratch.set(0, 1, 0));
      return;
    }
    const hit = world?.collide?.(st.position, PLANE_RADIUS);
    if (!hit) return;
    const soft = hit.kind !== 'solid';
    if (soft && softGrace > 0) return; // just fluttered through it; let the plane pass
    const n = hit.normal && hit.normal.lengthSq() > 1e-8 ? nScratch.copy(hit.normal).normalize() : nScratch.set(0, 1, 0);
    if (!soft) {
      // touching down on a roof, ledge or tank top: a landing (surface from world.surfaceAt)
      if (n.y > LANDING_NORMAL_Y) { end('landing', n); return; }
      airDir.set(Math.sin(st.heading) * Math.cos(st.gamma), Math.sin(st.gamma), -Math.cos(st.heading) * Math.cos(st.gamma));
      if (-airDir.dot(n) > HEAD_ON) { end('wall', n); return; }
    }
    const fresh = contactCooldown <= 0;
    deflect(n, soft ? SOFT_SLOW : GRAZE_SLOW, fresh, soft);
    if (soft) softGrace = SOFT_GRACE;
    if (fresh) {
      contactCooldown = CONTACT_COOLDOWN;
      emit('run:contact', { severity: soft ? 'soft' : 'hard', kind: hit.kind, point: hit.point?.clone?.() ?? st.position.clone(), normal: n.clone(), speed: st.speed });
    }
  }

  function applyPose(dt) {
    plane.position.copy(st.position);
    // a living paper plane: tiny bobs, more in moving air
    const wob = 0.012 + 0.05 * windLevel;
    euler.set(
      st.gamma + Math.sin(time * 2.3) * wob * 0.5,
      -st.heading + Math.sin(time * 1.1 + 1) * wob * 0.3,
      -st.bank + Math.sin(time * 1.7 + 2) * wob,
    );
    poseQ.setFromEuler(euler);
    if (bumped) {
      // hold what was on screen the frame before, as an offset that fades
      bumped = false;
      bump = 1;
      bumpP.subVectors(drawnP, st.position).addScaledVector(st.velocity, dt || 0);
      bumpQ.copy(poseQ).invert().premultiply(drawnQ);
    } else bump *= Math.exp(-(dt || 0) / BUMP_TAU);
    if (bump > 1e-3) {
      plane.position.addScaledVector(bumpP, bump);
      poseQ.premultiply(easeQ.identity().slerp(bumpQ, bump));
    } else bump = 0;
    plane.quaternion.copy(poseQ);
    drawnP.copy(plane.position);
    drawnQ.copy(poseQ);
    mesh.update(dt, lastPalette, { speed: st.speed, bank: st.bank, windLevel });
  }

  let lastPalette = null;

  return {
    plane,

    start(pose) {
      const position = pose?.position ?? new THREE.Vector3();
      const velocity = pose?.velocity ?? new THREE.Vector3(0, 0, -11);
      // make sure the pose is clear (e.g. "keep flying" past her at LAUNCH_HEIGHT): nudge up
      const clear = position.clone();
      for (let i = 0; i < 40 && world?.collide?.(clear, PLANE_RADIUS); i++) clear.y += 0.5;
      st = createGliderState({ position: clear, velocity, s: pose?.s ?? st?.s ?? 0 });
      alive = true;
      inWind = null;
      windLevel = 0;
      liftLevel = 0;
      rideLevel = 0;
      assist = null;
      contactCooldown = 0;
      softGrace = 0;
      cushion = 0;
      bumped = false; bump = 0;
      plane.position.copy(st.position);
      if (pose?.quaternion) plane.quaternion.copy(pose.quaternion);
      else applyPose(0);
      trail.reset();
      if (cameraMode === 'chase') chase.seed(st.position);
    },

    update(dt, palette, input) {
      time += dt;
      if (palette) lastPalette = palette;
      const list = sources();

      if (st && alive) {
        const inp = input ?? input0;
        stepInput.pitch = inp.pitch ?? 0;
        stepInput.yaw = inp.yaw ?? 0;
        stepInput.assistTarget = assist;
        const cTarget = wallCushion();
        cushion += (cTarget - cushion) * (1 - Math.exp(-(dt || 0) / CUSHION_TAU));
        stepInput.cushion = cushion;
        let dominant = null, level = 0, lift = 0;
        let left = Math.min(MAX_SUBSTEPS * SUBSTEP, Math.max(0, dt || 0));
        let clock = time - left;
        while (left > 1e-9 && alive) {
          const h = Math.min(SUBSTEP, left);
          clock += h;
          windInfo.s = st.s; windInfo.lateral = st.lateral; windInfo.t = clock;
          const w = sampleWindDetailed(list, st.position, windInfo, windVec, windRes);
          windVec.addScaledVector(cushionDir, CUSHION_PUSH * Math.abs(cushion)); // a soft push off the wall
          dominant = w.dominant;
          level = w.level;
          lift = w.lift;
          gustNow = w.gust;
          stepGliderInPlace(st, stepInput, windVec, h);
          contactCooldown -= h;
          softGrace -= h;
          contacts();
          left -= h;
        }
        const ease = 1 - Math.exp(-dt / 0.4);
        windLevel += (level - windLevel) * ease;
        liftLevel += (lift - liftLevel) * (1 - Math.exp(-dt / 0.7));
        rideLevel += ((dominant === 'stream' ? level : 0) - rideLevel) * ease;
        // crosswind side: the air's push along the plane's right vector (only in a crosswind)
        const vh = Math.hypot(st.velocity.x, st.velocity.z) || 1;
        const across = (windVec.x * -st.velocity.z + windVec.z * st.velocity.x) / vh;
        const sideNow = dominant === 'cross' ? Math.max(-1, Math.min(1, across / 2.6)) : 0;
        windSide += ((Number.isFinite(sideNow) ? sideNow : 0) - windSide) * ease;
        const next = level > WIND_ENTER_LEVEL ? dominant : null;
        if (next && next !== inWind && next !== 'downdraft') {
          emit('wind:enter', next === 'cross' ? { type: next, side: Math.sign(sideNow) } : { type: next });
        }
        inWind = next;
        applyPose(dt);
      } else if (st) {
        const k = Math.exp(-dt / 0.4);
        windLevel *= k; liftLevel *= k; rideLevel *= k; windSide *= k; cushion *= k;
      }
      // the airflow streak also shows the air sliding off a facade (wall cushion)
      airflow.update(dt, lastPalette, { level: alive ? Math.max(windLevel * 0.8, rideLevel, Math.abs(cushion) * 0.7) : 0, speed: st?.speed ?? 0 });
      syncAirflow();

      // wingtip trail: faint, only in strong air (or a fast dive)
      if (st) {
        plane.updateMatrixWorld();
        tipL.copy(mesh.tipLocal.left); plane.localToWorld(tipL);
        tipR.copy(mesh.tipLocal.right); plane.localToWorld(tipR);
        const fast = THREE.MathUtils.smoothstep(st.speed, 15, 20);
        trail.update(dt, lastPalette, tipL, tipR, alive ? Math.max(windLevel, fast * 0.6) : 0);
      }

      vizCtx.plane = st?.position ?? null;
      vizCtx.ride = rideLevel; vizCtx.level = windLevel; vizCtx.lift = liftLevel; vizCtx.alive = alive;
      windViz.update(dt, lastPalette, list, world, vizCtx);

      if (cameraMode === 'chase' && st) {
        chaseIn.position = st.position;
        chaseIn.velocity = alive ? st.velocity : ZERO;
        chaseIn.speed = alive ? st.velocity.length() : 0;
        chaseIn.bank = alive ? st.bank : 0;
        chaseIn.float = alive ? liftLevel : 0;
        chase.update(dt, chaseIn, world);
      }
      return snapshot();
    },

    /**
     * Outside flight (title, cinematics, end card): keep the wind visuals and
     * their shader time moving, without touching the plane or the camera.
     */
    idle(dt, palette) {
      time += dt || 0;
      if (palette) lastPalette = palette;
      vizCtx.plane = null; vizCtx.ride = 0; vizCtx.level = 0; vizCtx.lift = 0; vizCtx.alive = false;
      windViz.update(dt || 0, lastPalette, sources(), world, vizCtx);
      airflow.object.visible = false; // story owns the plane off-flight
    },

    setAssistTarget(target) {
      assist = target ? target.clone() : null;
    },

    setCameraMode(mode) {
      const next = mode === 'free' ? 'free' : 'chase';
      if (next === 'chase' && cameraMode !== 'chase') chase.seed(st?.position);
      cameraMode = next;
      if (next === 'free') airflow.object.visible = false;
    },
  };
}
