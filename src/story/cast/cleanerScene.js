// The window cleaner's scene, acted by the modelled man (person.js): he works the glass in
// long level strokes with his weight behind them, a letter lands by his hand, he stops,
// peels it off, turns out to the light to read it, smiles, and pockets it over his heart.
// Everything is laid out in the scene's own space (the glass is z = 0, out of the wall +z).
import * as THREE from 'three';
import { sampleTrack, segment, smoother, easeInOutCubic, easeInOutSine } from '../cameraPaths.js';

const UP = new THREE.Vector3(0, 1, 0), FWD = new THREE.Vector3(0, 0, -1);
const TILT = 0.62;        // the handle's lean toward the glass
const REACH = 0.15;       // m from the middle of his grip to the blade's edge

/**
 * man: createModelPerson(cleaner), already in the cradle. group: the scene. at: his place in the cradle.
 * stuck: the letter on the glass. lands: when it gets there. mirror: the camera's side.
 * Returns act(time, dt) -> { blade: scene space, letter: null | {position, quaternion, size} (world) }.
 */
export function directCleaner({ man, group, cradle, at, stuck, lands, mirror, floor, restQ, size }) {
  const m = mirror, R = man.arms.R, L = man.arms.L;
  const notice = Math.max(lands + 0.12, 1.35);
  const wall = Math.atan2(0.5 * m, -1), out = Math.atan2(0.85 * m, 0.55);   // the way he faces: the glass, the light
  const blade = new THREE.Vector3(), v = new THREE.Vector3(), w = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), qc = new THREE.Quaternion(), m4 = new THREE.Matrix4();
  const letter = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), size };
  const world = (x, y, z, o = new THREE.Vector3()) => o.set(x, y, z).applyQuaternion(group.quaternion).add(group.position);
  const eyes = new THREE.Vector3();
  const mid = at.x + 0.24 * m;                                   // the glass in front of him
  // the wipe: level passes, each lower than the last, a beat at each end while the wrist turns the blade
  const PASS = 0.92;
  function stroke(time, o) {
    const n = Math.floor(time / PASS), k = easeInOutSine(Math.min(1, (time - n * PASS) / (PASS * 0.86)));
    const x = (n % 2 ? 1 - k : k) * 2 - 1, row = ((n % 3) + smoother(segment(time - n * PASS, PASS * 0.8, PASS))) * 0.085;
    o.x = x; o.y = 0.37 - row; o.speed = Math.sin(Math.min(1, (time - n * PASS) / (PASS * 0.86)) * Math.PI) * (n % 2 ? -1 : 1);
    return o;
  }
  const s = { x: 0, y: 0, speed: 0 };

  // the left hand, in chest space (null: found as he goes)
  const PEEL = [0, 0, 0], RAIL = [0, 0, 0];
  const T0 = Math.max(notice + 0.35, 2.0);
  const LEFT = [
    [0, RAIL], [T0, RAIL], [2.6, PEEL, easeInOutCubic], [2.76, PEEL],
    [3.35, [0.07, 0.26, 0.33], easeInOutSine], [4.35, [0.07, 0.28, 0.32]],
    [4.75, [0.06, 0.32, 0.24], easeInOutSine], [5.1, [0.045, 0.21, 0.155], easeInOutSine], [5.3, [0.045, 0.2, 0.15]],
    [5.5, [0.05, 0.245, 0.185]], [5.62, [0.05, 0.245, 0.163]], [5.76, [0.05, 0.245, 0.185]], [5.9, [0.05, 0.245, 0.163]],   // two pats
    [6.5, [0.23, -0.1, 0.12]],
  ];
  const AIM_L = [   // fingers, palm
    [T0, [-0.1, -0.35, 1, 0, -1, -0.3]], [2.55, [-0.25, 0.25, 1, -0.55, -0.8, 0.1], easeInOutSine], [2.76, [-0.25, 0.25, 1, -0.55, -0.8, 0.1]],
    [3.35, [-0.5, 0.6, 0.6, -0.75, -0.1, -0.65], easeInOutSine], [4.35, [-0.5, 0.6, 0.6, -0.75, -0.1, -0.65]],
    [4.8, [-0.8, -0.35, 0.3, -0.3, 0, -1], easeInOutSine], [5.9, [-0.85, -0.3, 0.1, -0.15, 0, -1]], [6.5, [0.05, -1, 0.15, -1, 0, -0.3]],
  ];
  const shapeL = (t) => (t < T0 ? 'hold' : t < 2.5 ? 'open' : t < 5.2 ? 'pinch' : t < 6 ? 'flat' : 'relax');
  const hang = new THREE.Vector3(-0.27, -0.13, 0.1), hand = [0, 0, 0], aim = [0, 0, 0, 0, 0, 0];

  return function act(time, dt) {
    const dy = cradle.position.y, p = man.pose;
    // ---- which way he faces: hips lead, the shoulders follow, the head was there already
    const go = smoother(segment(time, 2.68, 3.4)), back = smoother(segment(time, 5.7, 6.5));
    const turn = go * (1 - back * 0.6);
    let d = out - wall; d = Math.atan2(Math.sin(d), Math.cos(d));
    man.root.rotation.y = wall + d * turn;
    const lead = (Math.sin(segment(time, 2.6, 3.35) * Math.PI) - Math.sin(segment(time, 5.65, 6.4) * Math.PI) * 0.5) * Math.sign(d);
    // ---- the wipe, until he notices: the last stroke dies under his hand
    const dead = notice + 0.22, clock = time < notice ? time : notice + (1 - (1 - segment(time, notice, dead)) ** 2) * 0.11;
    stroke(clock, s);
    const live = 1 - segment(time, notice, dead), down = smoother(segment(time, dead + 0.15, dead + 0.95));
    const x = mid + (0.05 + s.x * 0.19) * m;
    blade.set(x, s.y + dy, 0.014);
    // the handle: up, leaning into the glass, dragging a little behind the stroke
    const roll = -s.speed * 0.3 * live * m;
    a.set(Math.sin(roll), Math.cos(TILT) * Math.cos(roll), -Math.sin(TILT)).normalize();
    w.copy(blade).addScaledVector(a, -REACH);
    world(w.x, w.y, w.z, v);
    man.toChest(v, R.target);
    man.chest.getWorldQuaternion(qc).invert();
    b.set(-Math.cos(roll), Math.sin(roll), 0);                                          // his palm: level, inward (his right hand, facing the glass)
    R.aim.palm.copy(b).applyQuaternion(group.quaternion).applyQuaternion(qc);
    R.aim.fingers.crossVectors(a, b).applyQuaternion(group.quaternion).applyQuaternion(qc).normalize();
    if (R.aim.fingers.z < 0) R.aim.fingers.negate();
    // ...then it hangs at his side, dripping
    R.target.lerp(hang, down);
    R.aim.palm.lerp(v.set(1, 0, -0.15), down).normalize();
    R.aim.fingers.lerp(v.set(0, -1, 0.3), down).normalize();
    R.aim.w = 1; R.shape = 'hold';
    R.pole.set(-0.35 + down * 0.1, -1 + down * 0.3, -0.2 - down * 0.65);

    // ---- the left hand: on the rail, to the letter, up to the light, home
    world(at.x - 0.22, floor + 0.955 + dy, 0.275, v); man.toChest(v, w).toArray(RAIL);
    world(stuck.x - 0.035, stuck.y - 0.05, stuck.z + 0.015, v); man.toChest(v, w).toArray(PEEL);
    L.target.fromArray(sampleTrack(LEFT, time, hand));
    sampleTrack(AIM_L, time, aim);
    L.aim.fingers.fromArray(aim).normalize(); L.aim.palm.fromArray(aim, 3).normalize(); L.aim.w = 1;
    L.shape = shapeL(time);
    L.pole.set(0.5, -0.8, -0.35);

    // ---- the body behind it
    const read = segment(time, 3.2, 3.7) * (1 - segment(time, 4.3, 4.8)), sigh = Math.sin(segment(time, 4.15, 5.0) * Math.PI);
    const sx = s.x * m * live;                                                          // + : the blade is out to his right
    p.twist = -sx * 0.16 + lead * 0.3;
    p.hipTurn = -sx * 0.07 + lead * 0.42;
    p.sway = sx * 0.05;
    p.weight = -sx * 0.7 + (time > 3.2 ? 0.75 : 0);
    p.lean = 0.1 * live + 0.16 * Math.sin(segment(time, T0, 2.95) * Math.PI) - read * 0.03;
    p.breath = 1.2 + sigh * 1.8; p.shrug = sigh * 0.014;
    p.headRoll = Math.sin(segment(time, notice, notice + 0.9) * Math.PI) * 0.1 * m + smoother(segment(time, 3.5, 4.2)) * (1 - segment(time, 4.6, 5.2)) * 0.13;
    p.headPitch = read * 0.02;
    // ---- the face: at work, surprised, reading, touched
    p.brow = Math.sin(segment(time, notice, notice + 1.1) * Math.PI) * 0.9 + read * 0.15 + sigh * 0.35;
    p.open = Math.sin(segment(time, notice + 0.05, notice + 0.9) * Math.PI) * 0.2;
    p.smile = 0.08 + smoother(segment(time, 3.6, 4.5)) * 0.72;
    man.look.weight = 1;
    if (time < notice) world(blade.x, blade.y, 0, eyes);
    else if (time < 2.76) world(stuck.x, stuck.y, 0, eyes);
    else if (time < 4.75) eyes.copy(letter.position);
    else world(2.2 * m, 0.35, 5, eyes);                                                  // out over the street, pleased
    man.look.target = eyes;
    man.update(dt);
    man.root.updateMatrixWorld(true);

    // ---- the letter in his hand
    if (time < 2.7) return { blade, letter: null };
    L.hand.getWorldPosition(letter.position);
    man.head.getWorldPosition(v); v.y += 0.09;
    // read like a page: its face to his face, the nose up and away
    const face = a.subVectors(v, letter.position).normalize();
    b.copy(UP).addScaledVector(face, -UP.dot(face)).normalize();
    q.setFromRotationMatrix(m4.makeBasis(w.crossVectors(face, b.negate()), face, b));
    q2.copy(restQ).slerp(q, smoother(segment(time, 2.8, 3.4)));
    q2.multiply(q.setFromAxisAngle(FWD, Math.sin(time * 1.9) * 0.05));
    // into the bib's pocket, nose down
    const tuck = smoother(segment(time, 4.6, 5.05)), gone = smoother(segment(time, 5.0, 5.3));
    if (tuck > 0) {
      man.chest.getWorldQuaternion(qc);
      q.copy(qc).multiply(new THREE.Quaternion().setFromRotationMatrix(m4.makeBasis(v.set(-1, 0, 0), w.set(0, 0, 1), b.set(0, 1, 0))));
      q2.slerp(q, tuck);
    }
    letter.quaternion.copy(q2);
    letter.position.addScaledVector(v.set(0, 0, -1).applyQuaternion(q2), 0.07 * (1 - tuck) - 0.03 * tuck);
    if (gone > 0) { v.set(0.04, 0.165, 0.118); man.chest.localToWorld(v); letter.position.lerp(v, gone); }
    letter.size = size * (1 - tuck * 0.35 - gone * 0.2);
    return { blade, letter };
  };
}
