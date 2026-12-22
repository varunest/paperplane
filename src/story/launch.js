// Launch cinematic (~6 s): golden hour, the camera drifts toward the open
// window where the thrower folds the last crease, hesitates, looks out at the
// city, and throws. The camera swings in behind the plane and resolves the
// handover pose with the chase camera's framing, so control starts without a cut.
import * as THREE from 'three';
import { projectToPath } from '../core/path.js';
import {
  sampleTrack, segment, smoother, easeInOutSine, easeInOutCubic, easeOutCubic,
  bezier3, bezier3Tangent, handheld,
} from './cameraPaths.js';

export const LAUNCH_DURATION = 6.0;
const RELEASE_T = 4.12;
const CAM_GO = 4.25;       // the camera sets off after the plane
const HAND_LEN = 0.3;     // plane length (m) while in his hands
const HANDOVER_OUT = 15.5;
const HANDOVER_DROP = 0.9;
const HANDOVER_SPEED = 11;
const FWD = new THREE.Vector3(0, 0, -1);
const UP = new THREE.Vector3(0, 1, 0);

// Hand targets in chest space (x = his left, y up, z forward).
const ease = { s: smoother, io: easeInOutCubic, out: easeOutCubic, sine: easeInOutSine };
const TRACK_R = [
  [0.0, [-0.07, 0.2, 0.3]],
  [0.35, [-0.07, 0.21, 0.24]],
  [0.95, [-0.02, 0.235, 0.41]],           // run a thumbnail along the crease
  [1.25, [-0.06, 0.225, 0.25]],
  [1.85, [-0.02, 0.24, 0.42]],            // ...once more, pressing
  [2.3, [-0.13, 0.23, 0.31]],             // open the wings
  [2.8, [-0.1, 0.13, 0.29]],              // hold it close
  [3.35, [-0.1, 0.15, 0.3]],
  [3.62, [-0.22, 0.42, 0.24], ease.sine],   // up and back in one arc...
  [3.94, [-0.27, 0.67, 0.03], ease.sine], // ...beside the head, the elbow high
  [4.0, [-0.265, 0.68, 0.05], ease.sine],
  [4.12, [-0.18, 0.61, 0.4], ease.s],    // release, the arm long
  [4.34, [-0.04, 0.36, 0.53], ease.out],   // follow through, across the body
  [4.62, [0.02, 0.17, 0.46], ease.sine],
  [5.0, [-0.05, 0.1, 0.4]],
  [5.65, null],                           // -> sill (filled at runtime)
];
const TRACK_L = [
  [0.0, [0.07, 0.2, 0.3]],
  [1.85, [0.06, 0.21, 0.3]],
  [2.3, [0.13, 0.23, 0.31]],
  [2.8, [0.1, 0.13, 0.29]],
  [3.4, [0.1, 0.14, 0.3]],
  [3.95, [0.15, 0.36, 0.45], ease.io],    // reach forward for balance
  [4.3, [0.24, 0.08, 0.14], ease.io],     // and pull back as the other goes
  [4.6, [0.25, 0.04, 0.16]],
  [5.35, null],                           // -> sill
];
// Which way the fingers point and the palm faces, in chest space: [fingers, palm].
// (Only the modelled figure turns its hands; the drawn one ignores these.)
const HOLD_R = [0.5, 0.25, 0.85, 0.9, -0.2, -0.45], HOLD_L = [-0.5, 0.25, 0.85, -0.9, -0.2, -0.45];
const SILL_R = [0.25, -0.35, 0.95, 0.1, -1, -0.3], SILL_L = [-0.25, -0.35, 0.95, -0.1, -1, -0.3];
const AIM_R = [
  [0.35, HOLD_R], [0.95, [0.6, 0.0, 0.8, 0.5, -0.8, -0.2]], [1.25, HOLD_R], [1.85, [0.6, 0.0, 0.8, 0.5, -0.8, -0.2]], [2.3, HOLD_R], [3.35, HOLD_R],
  [3.94, [0.2, 0.85, 0.35, 0.85, -0.15, 0.4], ease.sine], [4.12, [0.12, 0.35, 0.95, 0.85, -0.4, 0.1], ease.s],
  [4.34, [0.35, -0.45, 0.85, 0.45, -0.85, -0.35], ease.out], [5.0, SILL_R],
];
const AIM_L = [[3.4, HOLD_L], [3.95, [-0.2, 0.3, 0.95, -0.45, -0.85, 0.1], ease.io], [4.4, [-0.1, -0.7, 0.7, -0.9, -0.3, -0.2]], [5.3, SILL_L]];
const SHAPE_R = [[0, 'pinch'], [0.3, 'crease'], [2.0, 'pinch'], [4.1, 'open'], [4.75, 'relax'], [5.35, 'flat']];
const SHAPE_L = [[0, 'pinch'], [3.45, 'open'], [4.15, 'relax'], [5.1, 'flat']];
// The body goes before the arm: hips, then chest, then shoulder, elbow, wrist. The feet:
// a step back onto the right leg as he winds up, over onto the left as he throws.
const TRACK_HIPS = [[0, 0], [3.25, 0], [3.8, -0.3, ease.sine], [3.92, -0.28], [4.14, 0.24, ease.s], [4.6, 0.2], [5.4, 0]];
const TRACK_TWIST = [[0, 0], [0.35, -0.02], [0.95, 0.05], [1.25, -0.02], [1.85, 0.06], [2.3, 0], [3.35, 0], [3.92, -0.46, ease.sine], [3.99, -0.42], [4.24, 0.34, ease.s], [4.6, 0.26], [5.4, 0]];
const TRACK_LEAN = [[0, 0.05], [2.3, 0.05], [2.9, 0.0], [3.35, -0.02], [3.92, -0.12, ease.sine], [4.26, 0.2, ease.s], [4.7, 0.17], [5.4, 0.13]];
const TRACK_SWAY = [[3.3, 0], [3.94, 0.08, ease.sine], [4.24, -0.07, ease.s], [5.2, 0]];
const TRACK_WEIGHT = [[0, 0], [2.2, 0.3], [3.2, 0.2], [3.85, -1, ease.sine], [4.2, 0.95, ease.s], [5.0, 0.6], [5.8, 0.15]];
const TRACK_STEP = [[3.3, 0], [3.7, 0.2, ease.sine], [4.5, 0.2], [5.2, 0, ease.sine]];
const TRACK_RISE = [[3.95, 0], [4.24, 0.85, ease.s], [4.6, 0.7], [5.1, 0]];
const TRACK_BROW = [[2.4, 0], [2.9, 0.3], [3.6, 0.05], [4.05, 0], [4.5, 0.5], [6, 0.35]];
const TRACK_SMILE = [[1.9, 0], [2.4, 0.15], [3.2, 0.1], [4.2, 0.05], [5.0, 0.55], [6, 0.65]];
const TRACK_BREATH = [[0, 1], [2.4, 1], [2.7, 2.4], [3.3, 1.6], [3.6, 0.6], [5, 1]];
const TRACK_WINGS = [[0, 0.18], [1.85, 0.18], [2.3, 1.0]];
const cue = (track, t) => { let v = track[0][1]; for (const k of track) if (t >= k[0]) v = k[1]; return v; };

/**
 * The title framing, shared with main.js so the launch begins exactly there:
 * behind and beside the thrower (over his right shoulder), inside the warm room,
 * looking out of the open window at the golden-hour city. The title text sits in
 * the upper middle of the screen; he stands low on the left of frame.
 * anchor: world.apartmentAnchor() (or launch anchors {W, F}).
 */
export function titleShot(anchor, out = { position: new THREE.Vector3(), look: new THREE.Vector3() }) {
  const W = anchor.W ?? anchor.windowPos;
  const F = _tsF.copy(anchor.F ?? anchor.facing).setY(0).normalize();
  const S = _tsS.crossVectors(F, UP).normalize();
  out.position.copy(W).addScaledVector(F, -1.6).addScaledVector(S, 0.3).addScaledVector(UP, 0.4);
  out.look.copy(W).addScaledVector(F, 30).addScaledVector(S, -0.5);
  out.look.y = W.y - 3;
  return out;
}
const _tsF = new THREE.Vector3(), _tsS = new THREE.Vector3();

export function createLaunch(ctx) {
  const { camera, world, director, planeCtl } = ctx;
  let thrower = null;
  let t = 0;
  let running = false;
  let resolveFn = null;
  let mode = 'idle'; // 'idle' (title) | 'run' | 'watch'
  const A = {};      // anchors in world space
  const release = { P0: new THREE.Vector3(), P1: new THREE.Vector3(), P2: new THREE.Vector3() };

  const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion();
  const _m = new THREE.Matrix4(), _hh = new THREE.Vector3(), _tan = new THREE.Vector3();
  const _camPos = new THREE.Vector3(), _look = new THREE.Vector3(), _q2 = new THREE.Quaternion();
  const camB = new THREE.Vector3(), camB2 = new THREE.Vector3(), head = new THREE.Vector3();
  const _q2Vec = new THREE.Vector3(), _toHands = new THREE.Vector3(), _toHim = new THREE.Vector3();
  const _shot = { position: new THREE.Vector3(), look: new THREE.Vector3() };

  function anchors() {
    const a = world.apartmentAnchor();
    A.W = a.windowPos.clone();
    A.F = a.facing.clone().setY(0).normalize();
    A.S = new THREE.Vector3().crossVectors(A.F, UP).normalize(); // to his... the viewer's right
    // floorY/sillY are optional extras from the world; fall back to a sensible room
    A.floorY = Number.isFinite(a.floorY) ? a.floorY : A.W.y - 1.4;
    A.sillY = Number.isFinite(a.sillY) ? a.sillY : A.W.y - 0.7;
    A.P2 = A.W.clone().addScaledVector(A.F, HANDOVER_OUT).addScaledVector(UP, -HANDOVER_DROP);
    return A;
  }

  // Thrower lives at the window from the title screen until the plane is far away.
  function ensureThrower() {
    if (thrower) return thrower;
    anchors();
    thrower = ctx.cast.thrower();
    thrower.pose.breeze = 0.8; // the evening air through the open window, in his fringe
    const root = thrower.root;
    root.position.copy(A.W).addScaledVector(A.F, -0.5).addScaledVector(A.S, -0.2);
    root.position.y = A.floorY;
    root.lookAt(_v.copy(root.position).add(A.F));
    ctx.scene.add(root);
    // he stands inside: the sky lights him from the window's side, the room behind is dim
    thrower.material.userData.room?.set(A.F.x, A.F.y + 0.25, A.F.z, 0.85);
    resolveTracks();
    mode = 'idle';
    t = 0;
    return thrower;
  }

  // The sill targets are constant once he is placed: resolve them into the
  // tracks once (in chest space, at his leaning-on-the-sill pose).
  const tracks = { R: null, L: null };
  const outR = [0, 0, 0], outL = [0, 0, 0];
  function resolveTracks() {
    thrower.pose.lean = 0.13;
    thrower.pose.twist = 0;
    thrower.update(0);
    const sill = (side) => {
      _v.copy(A.W).addScaledVector(A.F, -0.24).addScaledVector(A.S, -side * 0.24);
      _v.y = A.sillY + 0.03;
      return thrower.toChest(_v, new THREE.Vector3()).toArray();
    };
    const sR = sill(-1), sL = sill(1);
    tracks.R = TRACK_R.map((k) => (k[1] === null ? [k[0], sR, k[2]] : k));
    tracks.L = TRACK_L.map((k) => (k[1] === null ? [k[0], sL, k[2]] : k));
  }

  function disposeThrower() {
    if (!thrower) return;
    thrower.dispose();
    thrower = null;
  }


  function planeInHands(wing, oneHand) {
    const th = thrower;
    th.root.updateMatrixWorld(true);
    if (oneHand) {
      th.arms.R.hand.getWorldPosition(_v);
      _v.addScaledVector(UP, th.modelled ? 0.012 : 0.03);
      // cocked: nose forward and a little up
      _w.copy(A.F).addScaledVector(UP, 0.3).normalize();
    } else {
      th.arms.L.hand.getWorldPosition(_v);
      th.arms.R.hand.getWorldPosition(_w);
      _v.add(_w).multiplyScalar(0.5).addScaledVector(UP, th.modelled ? 0.012 : 0.035);
      _w.copy(A.F).addScaledVector(UP, 0.08).normalize();
    }
    _q.setFromUnitVectors(FWD, _w);
    planeCtl.set(_v, _q, HAND_LEN, wing);
  }

  function poseThrower(time) {
    const th = thrower;
    const r = sampleTrack(tracks.R, time, outR), l = sampleTrack(tracks.L, time, outL);
    th.arms.R.target.fromArray(r);
    th.arms.L.target.fromArray(l);
    const ahead = time + 0.07; // the body's springs answer a little late: ask early
    th.pose.twist = sampleTrack(TRACK_TWIST, ahead);
    th.pose.lean = sampleTrack(TRACK_LEAN, ahead);
    if (th.modelled) act(th, time, ahead);
    th.pose.breath = sampleTrack(TRACK_BREATH, time);
    th.pose.shrug = Math.sin(segment(time, 2.6, 3.3) * Math.PI) * 0.012;
    // head: at the letter while folding, then out at the city, then follows the plane
    const p = planeCtl.plane.position;
    if (time < 2.75) {
      th.look.target = p; th.look.weight = 1;
      th.pose.headRoll = Math.sin(segment(time, 2.2, 2.75) * Math.PI) * 0.12;
    } else if (time < RELEASE_T) {
      th.look.target = _hh.copy(A.W).addScaledVector(A.F, 80).addScaledVector(UP, 6);
      th.look.weight = 1 - segment(time, 3.6, 3.9) * 0.5;
      th.pose.headRoll = 0;
    } else {
      th.look.target = p; th.look.weight = 1;
    }
  }

  /** What only the modelled figure can do: hands, hips, feet, face. */
  const aim = [0, 0, 0, 0, 0, 0];
  function act(th, time, ahead) {
    for (const [A, track, shapes] of [[th.arms.R, AIM_R, SHAPE_R], [th.arms.L, AIM_L, SHAPE_L]]) {
      sampleTrack(track, time, aim);
      A.aim.fingers.fromArray(aim).normalize(); A.aim.palm.fromArray(aim, 3).normalize(); A.aim.w = 1;
      A.shape = cue(shapes, time);
    }
    const back = segment(time, 3.4, 3.95) * (1 - segment(time, 4.05, 4.3));
    th.arms.R.pole.set(-0.45 - back * 0.4, -0.75 + back * 0.5, -0.4 - back * 0.5);   // the elbow comes up and out
    th.arms.L.pole.set(0.45, -0.75, -0.4);
    th.pose.hipTurn = sampleTrack(TRACK_HIPS, ahead);
    th.pose.sway = sampleTrack(TRACK_SWAY, ahead);
    th.pose.weight = sampleTrack(TRACK_WEIGHT, ahead);
    th.pose.step = sampleTrack(TRACK_STEP, ahead);
    th.pose.rise = sampleTrack(TRACK_RISE, ahead);
    th.pose.brow = sampleTrack(TRACK_BROW, time);
    th.pose.smile = sampleTrack(TRACK_SMILE, time);
  }

  function planeFlight(time) {
    // P0 -> P2 over a gentle quadratic, speeding up a little toward handover
    const u0 = segment(time, RELEASE_T, LAUNCH_DURATION);
    const u = 0.82 * u0 + 0.18 * u0 * u0;
    bezier3(release.P0, release.P1, release.P2, u, _v);
    bezier3Tangent(release.P0, release.P1, release.P2, u, _tan).normalize();
    _q.setFromUnitVectors(FWD, _tan);
    const since = time - RELEASE_T;
    const wob = Math.sin(since * 8.5) * 0.28 * Math.exp(-since * 2.2) * (1 - u0);
    _q.multiply(_q2.setFromAxisAngle(FWD, wob));
    const len = THREE.MathUtils.lerp(HAND_LEN, planeCtl.length, easeInOutSine(segment(time, RELEASE_T, 5.3)));
    planeCtl.set(_v, _q, len, 1);
  }

  function cameraAt(time) {
    const { W, F, S } = A;
    // 0..2.7: drift round to his right from the title framing, watching the fold;
    // 2.7..4.25: stand back far enough to see all of it: the look out, the wind-up, the throw;
    // 4.25..6: follow the plane out through the open window into the chase framing.
    const shot = titleShot(A, _shot);
    const camIn = _w.copy(W).addScaledVector(F, -1.15).addScaledVector(S, 0.5).addScaledVector(UP, 0.3);
    camB2.copy(W).addScaledVector(F, -1.42).addScaledVector(S, 0.66).addScaledVector(UP, 0.3);
    const p = planeCtl.plane.position;

    _camPos.lerpVectors(shot.position, camIn, easeInOutSine(segment(time, 0, 2.7)));
    _camPos.lerp(camB2, smoother(segment(time, 2.3, 3.8)));
    // look: the city, then the letter in his hands, then him against the evening
    _look.copy(shot.look);
    // (the letter near, the city far: aim along the blend of the two directions, not the two points)
    _toHands.subVectors(p, _camPos).normalize();
    _toHim.copy(W).addScaledVector(F, -0.1).addScaledVector(S, 0.02).addScaledVector(UP, 0.12).sub(_camPos).normalize();
    _look.sub(_camPos).normalize();
    _look.lerp(_toHands, 0.6 * smoother(segment(time, 0.4, 2.0)) * (1 - smoother(segment(time, 2.4, 3.3))));
    _look.lerp(_toHim, 0.85 * smoother(segment(time, 2.4, 3.4)));
    _look.normalize().multiplyScalar(20).add(_camPos);

    const w = easeInOutSine(segment(time, CAM_GO, LAUNCH_DURATION));
    if (w > 0) {
      // the gap: just above his shoulder, inside the opening (clear of frame and head)
      head.copy(W).addScaledVector(S, 0.36).addScaledVector(UP, 0.45).addScaledVector(F, 0.05);
      camB.copy(A.P2).addScaledVector(F, -6).addScaledVector(UP, 1.8); // chase framing at handover
      bezier3(_v.copy(_camPos), head, camB, w, _camPos);
    }
    // his eyes and ours go with the plane from the moment it leaves the hand
    _look.lerp(_tan.copy(p).addScaledVector(F, 4), smoother(segment(time, RELEASE_T, 5.1)));
    const shake = handheld(time, 0.03 * (1 - w), _q2Vec);
    _camPos.add(shake);
    director.set(_camPos, _look);
  }

  function handoverPose() {
    const V = new THREE.Vector3().subVectors(release.P2, release.P1).normalize();
    const quaternion = new THREE.Quaternion().setFromUnitVectors(FWD, V);
    const position = release.P2.clone();
    let s = HANDOVER_OUT;
    try { s = projectToPath(position, HANDOVER_OUT).s; } catch { /* hint is fine */ }
    return { position, quaternion, velocity: V.multiplyScalar(HANDOVER_SPEED), s };
  }

  function finishPose() {
    const { W, F } = A;
    release.P0.copy(W).addScaledVector(F, 0.3);
    release.P1.copy(release.P0).addScaledVector(F, 5).addScaledVector(UP, 0.5);
    release.P2.copy(A.P2);
  }

  return {
    get thrower() { return thrower; },
    get running() { return running; },
    ensureThrower,
    disposeThrower() { this.cancel(); disposeThrower(); },
    anchors,

    play({ skip = false } = {}) {
      this.cancel(); // a pending launch resolves (once) before a new one starts
      ensureThrower();
      anchors();
      planeCtl.take();
      planeCtl.show(); // the plane may still be hidden by a vignette that failed (recover path)
      running = true;
      mode = 'run';
      t = skip ? LAUNCH_DURATION : 0;
      finishPose();
      if (skip) {
        // jump straight to the handover
        planeFlight(LAUNCH_DURATION);
        poseThrower(5.6);
        thrower.update(1);
        cameraAt(LAUNCH_DURATION);
        running = false;
        mode = 'watch';
        return Promise.resolve(handoverPose());
      }
      return new Promise((res) => { resolveFn = res; });
    },

    /** dt-driven. planeFree: nobody else owns the plane (title screen). */
    update(dt, { planeFree, cameraNear }) {
      if (!thrower) return;
      thrower.root.visible = true;
      if (mode === 'idle') {
        // title: he stands at the window holding the almost-folded letter
        t += dt;
        poseThrower(Math.min(0.2 + Math.sin(t * 0.4) * 0.15, 0.35));
        thrower.pose.breath = 1;
        if (planeFree) planeInHands(0.18, false);
        thrower.look.target = planeCtl.plane.position;
        thrower.look.weight = planeFree ? 1 : 0;
        thrower.pose.headPitch = planeFree ? 0 : 0.35;
        thrower.update(dt);
        return;
      }
      if (mode === 'watch') {
        // once the camera has left the window he is out of view: hide, don't animate
        thrower.root.visible = !!cameraNear;
        if (!cameraNear) return;
        t += dt;
        poseThrower(Math.max(5.6, t));
        thrower.look.target = planeCtl.plane.position;
        thrower.look.weight = cameraNear ? 1 : 0.3;
        thrower.update(dt);
        return;
      }
      // running
      t = Math.min(t + dt, LAUNCH_DURATION);
      poseThrower(t);
      thrower.update(dt);
      if (t < 3.45) planeInHands(sampleTrack(TRACK_WINGS, t), false);
      else if (t < RELEASE_T) planeInHands(1, true);
      else {
        if (release.P0.lengthSq() === 0 || t - dt < RELEASE_T) {
          release.P0.copy(planeCtl.plane.position);
          release.P1.copy(release.P0).addScaledVector(A.F, 5).addScaledVector(UP, 0.5);
          release.P2.copy(A.P2);
          ctx.events?.emit?.('story:release');
        }
        planeFlight(t);
      }
      cameraAt(t);
      if (t >= LAUNCH_DURATION && running) {
        running = false;
        mode = 'watch';
        const pose = handoverPose();
        resolveFn?.(pose);
        resolveFn = null;
      }
    },

    /** Back to the title pose (a new letter in his hands). */
    reset() {
      if (running || mode === 'idle') return;
      mode = 'idle';
      t = 0;
      release.P0.set(0, 0, 0);
    },

    /** Resolve a pending launch with the handover pose; safe to call any time. */
    cancel() {
      if (resolveFn) {
        const fn = resolveFn;
        resolveFn = null;
        anchors();
        finishPose();
        fn(handoverPose());
      }
      if (running) { running = false; mode = 'watch'; }
    },
  };
}
