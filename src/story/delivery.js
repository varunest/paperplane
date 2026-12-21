// The true ending. She sits on the bench under the string lights (the world
// builds the plaza and bench), her open tote beside her. The letter glides in,
// settles in the bag; she notices, lifts it out, unfolds it, reads, and tilts
// her head with a smile. The camera ends on a gentle close-up.
import * as THREE from 'three';
import {
  createHerSteps, makeSoftMaterial, tintSoftMaterial, ell, limb, torus, box, makeMesh, detail, shadeAlong, D,
} from './characters.js';
import {
  smoother, easeInOutSine, easeInOutCubic, segment, bezier3, bezier3Tangent, sampleTrack, handheld,
} from './cameraPaths.js';
import { runSync } from './framing.js';
import { pathFrame } from '../core/path.js';
import { HER_DISTANCE } from '../core/config.js';

const UP = new THREE.Vector3(0, 1, 0);
const FWD = new THREE.Vector3(0, 0, -1);
const BAG_LEN = 0.34;           // letter length (m) as it slips into the tote
const PANEL_W = 0.17, PANEL_H = 0.075;
const PAPER_GLOW = new THREE.Color(0xffe9c8); // the letter catches the string lights
// A delivery abreast of her from a parallel street (s >= HER_DISTANCE, up to
// ~114 m off) must not glide straight through a block: past STAGE_DIST the shot
// cuts to a staged start in her plaza, STAGE_BACK m back along its axis, STAGE_UP up.
export const STAGE_DIST = 30, STAGE_BACK = 18, STAGE_UP = 4;

/** Staged glide start for a far delivery: {P0, q0, cam, look} (fresh vectors), or null if near. */
export function stagedGlide(planePos, bagPos) {
  if (planePos.distanceTo(bagPos) <= STAGE_DIST) return null;
  const axis = pathFrame(HER_DISTANCE).tangent; // the plaza runs along the guide
  const P0 = bagPos.clone().addScaledVector(axis, -STAGE_BACK).add(new THREE.Vector3(0, STAGE_UP, 0));
  const q0 = new THREE.Quaternion().setFromUnitVectors(FWD, axis.clone().add(new THREE.Vector3(0, -0.2, 0)).normalize());
  // the chase camera's framing behind the staged plane
  const cam = P0.clone().addScaledVector(axis, -6).add(new THREE.Vector3(0, 1.8, 0));
  const look = P0.clone().addScaledVector(axis, 4);
  return { P0, q0, cam, look };
}

export function createHerScene(ctx) { return runSync(createHerSceneSteps(ctx)); }

/**
 * createHerScene as a generator: she, the tote and the letter are made a
 * piece at a time (story steps it a slice per frame, from load), hidden until
 * the last piece is in place.
 */
export function* createHerSceneSteps(ctx) {
  const { scene, camera, world, director, planeCtl } = ctx;
  const A = world.herAnchor();
  const benchPos = A.benchPos.clone();
  const facing = A.facing.clone().setY(0).normalize();
  let ground = Number(world.groundHeight?.(benchPos.x, benchPos.z));
  if (!Number.isFinite(ground) || ground > benchPos.y - 0.2) ground = benchPos.y - 0.45;
  const seatHeight = benchPos.y - ground;

  const her = yield* createHerSteps(seatHeight);
  her.root.position.copy(benchPos);
  her.root.lookAt(benchPos.clone().add(facing));
  her.root.visible = false;
  scene.add(her.root);
  yield;

  // ---- the tote, open, on the bench beside her
  const owner = { geos: [] };
  const toteMat = makeSoftMaterial({ side: THREE.DoubleSide });
  const tote = new THREE.Group();
  const bagPos = A.bagPos.clone();
  tote.position.set(bagPos.x, benchPos.y, bagPos.z);
  const along = bagPos.clone().sub(benchPos).setY(0);
  if (along.lengthSq() < 1e-4) along.crossVectors(UP, facing);
  along.normalize();
  tote.lookAt(tote.position.clone().add(facing));
  const canvas = 0xe9dcc2, strap = 0xc9a77a, stripe = 0x3f6f73;
  const weave = (g, w = 0.75, ru = 10, rv = 4) => detail(g, D.WEAVE, w, ru, rv);
  const toteParts = [
    // the canvas body (woven, a little darker toward the bottom), a stripe, the bottom
    weave(shadeAlong((() => { const g = new THREE.CylinderGeometry(0.155, 0.14, 0.3, 28, 4, true); g.scale(1, 1, 0.42); g.translate(0, 0.15, 0); return paintGeo(g, canvas); })(), 'y', 0, 0.3, 0.84, 1.03)),
    weave((() => { const g = new THREE.CylinderGeometry(0.158, 0.155, 0.05, 28, 1, true); g.scale(1, 1, 0.43); g.translate(0, 0.2, 0); return paintGeo(g, stripe); })(), 0.6, 12, 1),
    (() => { const g = new THREE.CircleGeometry(0.14, 22); g.rotateX(-Math.PI / 2); g.scale(1, 1, 0.42); g.translate(0, 0.004, 0); return paintGeo(g, 0xcdbf9f); })(),
    // a hemmed rim, and a row of stitching under it
    weave(torus(0.155, 0.006, canvas, { rot: [Math.PI / 2, 0, 0], scale: [1, 0.42, 1], pos: [0, 0.3, 0], tseg: 40 }), 0.5, 30, 1),
    // handles, stitched on with little square tabs (an X in each)
    weave(torus(0.085, 0.011, strap, { arc: Math.PI, pos: [0, 0.3, 0.055], tseg: 24 }), 0.7, 12, 1),
    weave(torus(0.085, 0.011, strap, { arc: Math.PI, pos: [0, 0.3, -0.055], tseg: 24 }), 0.7, 12, 1),
  ];
  for (const sz of [1, -1]) {
    for (const sx of [1, -1]) {
      const x = sx * 0.085, z = sz * 0.0575;
      toteParts.push(weave(box([0.03, 0.05, 0.004], strap, [x, 0.275, z]), 0.6, 2, 2));
      toteParts.push(limb([x - 0.011, 0.258, z + sz * 0.003], [x + 0.011, 0.292, z + sz * 0.003], 0.0013, 0x8a6a48, 3));
      toteParts.push(limb([x + 0.011, 0.258, z + sz * 0.003], [x - 0.011, 0.292, z + sz * 0.003], 0.0013, 0x8a6a48, 3));
    }
  }
  yield;
  // a small embroidered heart on the front
  toteParts.push(ell([0.009, 0.009, 0.003], 0xc4545e, [-0.052, 0.112, 0.064], [0, 0, 0.6]));
  toteParts.push(ell([0.009, 0.009, 0.003], 0xc4545e, [-0.04, 0.112, 0.064], [0, 0, -0.6]));
  yield;
  // a clothbound book leaning in the bag: covers, page block, spine with a gold band, a ribbon
  const book = [
    box([0.112, 0.165, 0.024], 0xf3ead6, [0.004, 0, 0]),
    box([0.118, 0.172, 0.004], 0x2f5a4c, [0, 0, 0.014]),
    box([0.118, 0.172, 0.004], 0x2f5a4c, [0, 0, -0.014]),
    box([0.006, 0.172, 0.032], 0x2a5044, [-0.058, 0, 0]),
    box([0.0065, 0.012, 0.033], 0xd6b25a, [-0.058, 0.05, 0]),
    box([0.0065, 0.004, 0.033], 0xd6b25a, [-0.058, -0.05, 0]),
    box([0.05, 0.03, 0.0045], 0xe9dfc8, [0.01, 0.035, 0.0155]),                 // a label on the cover
    limb([0.02, 0.085, 0.002], [0.026, 0.115, 0.004], 0.0025, 0xb8343f, 3),    // ribbon bookmark
  ].map((g) => { g.rotateZ(0.2); g.rotateY(0.12); g.translate(-0.058, 0.31, -0.008); return g; });
  toteParts.push(...book);
  yield;
  // flowers in kraft paper: a daisy, a tulip, sprigs of lavender, leaves
  const kraft = weave((() => { const g = new THREE.CylinderGeometry(0.05, 0.022, 0.17, 14, 1, true); g.rotateZ(-0.12); g.translate(0.075, 0.29, 0.012); return paintGeo(g, 0xc79f6c); })(), 0.35, 4, 2);
  toteParts.push(kraft);
  const green = 0x5f8a4a;
  toteParts.push(limb([0.07, 0.2, 0.0], [0.1, 0.42, 0.012], 0.0045, green, 5));
  toteParts.push(limb([0.07, 0.2, 0.0], [0.055, 0.4, 0.02], 0.0045, green, 5));
  toteParts.push(limb([0.075, 0.2, 0.0], [0.07, 0.43, -0.015], 0.0035, green, 5));
  toteParts.push(limb([0.08, 0.2, 0.0], [0.115, 0.39, -0.01], 0.0035, green, 5));
  // daisy (faces the front)
  const daisy = [0.1, 0.425, 0.016];
  toteParts.push(ell([0.011, 0.011, 0.006], 0xf2c14e, daisy));
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    toteParts.push(ell([0.014, 0.0045, 0.002], 0xfbf6ee, [daisy[0] + Math.cos(a) * 0.016, daisy[1] + Math.sin(a) * 0.016, daisy[2] - 0.002], [0, 0, a]));
  }
  // tulip: three cupped petals
  const tul = [0.055, 0.41, 0.02];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    toteParts.push(ell([0.012, 0.026, 0.009], 0xf3a5b8, [tul[0] + Math.cos(a) * 0.008, tul[1], tul[2] + Math.sin(a) * 0.008], [Math.sin(a) * 0.25, -a, -Math.cos(a) * 0.25]));
  }
  // lavender sprigs
  for (const [x, z, top] of [[0.07, -0.015, 0.43], [0.115, -0.01, 0.39]]) {
    for (let i = 0; i < 6; i++) toteParts.push(ell([0.0055, 0.008, 0.0055], i % 2 ? 0x9b86c4 : 0x8a74b5, [x + (x - 0.075) * i * 0.02, top + i * 0.011, z + (i % 2 ? 0.003 : -0.003)]));
  }
  // leaves
  toteParts.push(ell([0.008, 0.03, 0.003], 0x6f9a5a, [0.04, 0.36, 0.03], [0, 0.3, 0.6]));
  toteParts.push(ell([0.008, 0.028, 0.003], 0x5d8750, [0.125, 0.355, 0.01], [0, -0.3, -0.7]));
  yield;
  tote.add(makeMesh(toteParts, toteMat, owner));
  tote.visible = false;
  scene.add(tote);
  yield;
  const toteTop = tote.position.clone().addScaledVector(UP, 0.31);

  // ---- the letter (tri-fold), parented to her chest when she holds it
  const letterTex = makeLetterTexture();
  yield;
  const paperMat = new THREE.MeshStandardMaterial({ color: 0xfff8ec, map: letterTex, emissiveMap: letterTex, roughness: 0.9, side: THREE.DoubleSide });
  const letter = new THREE.Group();
  letter.visible = false;
  const panels = [2, 1, 0].map((row) => {
    const g = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, (row + uv.getY(i)) / 3);
    owner.geos.push(g);
    return new THREE.Mesh(g, paperMat);
  });
  const hingeTop = new THREE.Group(); hingeTop.position.y = PANEL_H / 2;
  const hingeBot = new THREE.Group(); hingeBot.position.y = -PANEL_H / 2;
  panels[0].position.y = PANEL_H / 2; hingeTop.add(panels[0]);
  letter.add(panels[1]);
  panels[2].position.y = -PANEL_H / 2; hingeBot.add(panels[2]);
  letter.add(hingeTop, hingeBot);
  letter.position.set(0, 0.19, 0.3);
  letter.rotation.set(-0.55, Math.PI, 0, 'YXZ');
  her.chest.add(letter);

  // Which hand is nearer the bag (her +X is her left)?
  const bagLocal = her.root.worldToLocal(bagPos.clone());
  const near = bagLocal.x > 0 ? her.arms.L : her.arms.R;
  const far = near === her.arms.L ? her.arms.R : her.arms.L;
  const sideSign = Math.sign(bagLocal.x) || 1;

  let t = 0;
  let idleT = Math.random() * 20;
  let playing = false, done = false, resolveFn = null;
  let G = 2;
  const glide = { P0: new THREE.Vector3(), P1: new THREE.Vector3(), P2: new THREE.Vector3(), q0: new THREE.Quaternion() };
  const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _tan = new THREE.Vector3();
  const _hand = new THREE.Vector3(), _head = new THREE.Vector3(), _letter = new THREE.Vector3();
  const lap = { L: [0.085, 0.03, 0.27], R: [-0.085, 0.03, 0.27] };
  const bagSide = along.clone();

  function idlePose(dt) {
    idleT += dt;
    her.arms.L.target.fromArray(lap.L);
    her.arms.R.target.fromArray(lap.R);
    her.look.weight = 0;
    her.pose.headYaw = Math.sin(idleT * 0.21) * 0.3 + Math.sin(idleT * 0.53) * 0.08;
    her.pose.headPitch = -0.18 + Math.sin(idleT * 0.17) * 0.08;
    her.pose.headRoll = Math.sin(idleT * 0.13) * 0.05;
    her.pose.sway = Math.sin(idleT * 0.4) * 0.015;
    her.pose.smile = 0;
  }

  function play() {
    if (playing) return new Promise((r) => { const prev = resolveFn; resolveFn = (v) => { prev?.(v); r(v); }; });
    playing = true; done = false; t = 0;
    planeCtl.take();
    planeCtl.show();
    letter.visible = false;
    hingeTop.rotation.x = Math.PI - 0.06;
    hingeBot.rotation.x = -(Math.PI - 0.1);
    glide.P0.copy(planeCtl.plane.position);
    glide.q0.copy(planeCtl.plane.quaternion);
    const staged = stagedGlide(glide.P0, bagPos);
    if (staged) {
      // arrived abreast of her from another street: cut to her plaza (the tote is
      // out of the old frame), the plane and camera already lined up on her lane
      glide.P0.copy(staged.P0);
      glide.q0.copy(staged.q0);
      planeCtl.set(glide.P0, glide.q0);
      camera.position.copy(staged.cam);
      camera.up.set(0, 1, 0);
      camera.lookAt(staged.look);
      camera.updateMatrixWorld();
    }
    glide.P2.copy(toteTop).addScaledVector(UP, 0.04);
    const fwd = _v.copy(FWD).applyQuaternion(glide.q0);
    const dist = glide.P0.distanceTo(glide.P2);
    glide.P1.copy(glide.P0).addScaledVector(fwd, Math.min(dist * 0.4, 5));
    glide.P1.y = Math.max(glide.P1.y, glide.P2.y + 0.35);
    G = THREE.MathUtils.clamp(dist / 8, 1.4, 3.0);
    director.capture(Math.max(3, dist));
    return new Promise((r) => { resolveFn = r; });
  }

  function planeMotion(time) {
    if (time < G) {
      const x = segment(time, 0, G);
      const u = x * (2 - x) * 0.85 + x * 0.15; // arrives still moving, then decelerates into the bag
      bezier3(glide.P0, glide.P1, glide.P2, u, _v);
      bezier3Tangent(glide.P0, glide.P1, glide.P2, u, _tan).normalize();
      _q.setFromUnitVectors(FWD, _tan);
      _q.multiply(new THREE.Quaternion().setFromAxisAngle(FWD, Math.sin(x * Math.PI * 2) * 0.2 * (1 - x)));
      planeCtl.set(_v, _q, THREE.MathUtils.lerp(planeCtl.length, BAG_LEN, smoother(x)));
      return;
    }
    const st = time - G;
    if (st < 2.05) {
      // the small paper settle: slip in nose-first, a damped wobble
      const sink = smoother(segment(st, 0, 0.45)) * 0.13;
      _v.copy(glide.P2).addScaledVector(UP, -sink);
      _tan.copy(facing).multiplyScalar(-0.25).add(_w.copy(UP).multiplyScalar(-1)).normalize();
      _q.setFromUnitVectors(FWD, _tan.lerp(along, 0.25).normalize());
      const wob = Math.sin(st * 16) * 0.18 * Math.exp(-st * 4);
      _q.multiply(new THREE.Quaternion().setFromAxisAngle(FWD, wob));
      if (st > 1.7) {
        // in her hand, coming out of the bag
        near.hand.getWorldPosition(_hand);
        _v.lerp(_hand, smoother(segment(st, 1.7, 1.85)));
      }
      planeCtl.set(_v, _q, BAG_LEN);
      return;
    }
    if (st < 2.9) {
      near.hand.getWorldPosition(_hand);
      _q.setFromUnitVectors(FWD, _tan.copy(facing).negate().lerp(UP, 0.4).normalize());
      const wings = 1 - smoother(segment(st, 2.5, 2.85)) * 0.8; // un-creasing as she opens it
      planeCtl.set(_hand.addScaledVector(UP, 0.02), _q, BAG_LEN, wings);
      return;
    }
    planeCtl.hide();
    letter.visible = true;
  }

  function herMotion(time, dt) {
    const st = time - G;
    if (st < 0.35) { idlePose(dt); return; }
    her.pose.headYaw = 0; her.pose.sway = 0;
    // notice: look at the bag, a little lean, a small lift of the shoulders
    if (st < 2.2) her.look.target = toteTop;
    else { letter.getWorldPosition(_letter); her.look.target = _letter; }
    her.look.weight = smoother(segment(st, 0.35, 0.8));
    her.pose.shrug = Math.sin(segment(st, 0.5, 1.2) * Math.PI) * 0.018 + smoother(segment(st, 5.6, 6.3)) * 0.016;
    her.pose.sway = sideSign * (smoother(segment(st, 0.5, 1.0)) - smoother(segment(st, 2.0, 2.6))) * 0.1
      + Math.sin(segment(st, 5.8, 7.5) * Math.PI * 2) * 0.03;
    her.pose.lean = smoother(segment(st, 0.8, 1.4)) * 0.12 * (1 - smoother(segment(st, 2.0, 2.6))) + smoother(segment(st, 3.4, 4.0)) * 0.05;
    // the smile: a slow head tilt, chin up a touch
    her.pose.headRoll = -sideSign * smoother(segment(st, 5.6, 6.4)) * 0.27;
    her.pose.headPitch = -smoother(segment(st, 5.6, 6.4)) * 0.12 + Math.sin(segment(st, 4.4, 5.4) * Math.PI * 3) * 0.04;
    her.pose.breath = 1 + Math.sin(segment(st, 5.6, 6.6) * Math.PI) * 1.5;
    // a smile grows as she reads: a hint at the first lines, warmer with the tilt; her eyes soften
    her.pose.smile = smoother(segment(st, 4.5, 5.4)) * 0.3 + smoother(segment(st, 5.5, 6.6)) * 0.45;

    // near hand: lap -> into the bag -> lift -> hold the letter's edge
    const into = her.toChest(_w.copy(toteTop).addScaledVector(UP, -0.06)).toArray();
    const above = her.toChest(_w.copy(toteTop).addScaledVector(UP, 0.08)).toArray();
    const lapN = sideSign > 0 ? lap.L : lap.R;
    const holdN = [sideSign * 0.095, 0.2, 0.3];
    const holdF = [-sideSign * 0.095, 0.2, 0.3];
    const lower = [sideSign * 0.09, 0.14, 0.26], lowerF = [-sideSign * 0.09, 0.14, 0.26];
    near.target.fromArray(sampleTrack([
      [0, lapN], [1.0, lapN], [1.45, above, easeInOutCubic], [1.75, into], [2.05, into],
      [2.5, [sideSign * 0.05, 0.2, 0.32]], [2.9, holdN], [5.6, holdN], [6.4, lower],
    ], st));
    const farLap = sideSign > 0 ? lap.R : lap.L;
    far.target.fromArray(sampleTrack([[0, farLap], [2.3, farLap], [2.85, holdF], [5.6, holdF], [6.4, lowerF]], st));
    // the letter follows the hands down at the end; unfolds top then bottom
    letter.position.y = 0.19 - smoother(segment(st, 5.6, 6.4)) * 0.06;
    letter.position.x = sideSign * 0.0;
    hingeTop.rotation.x = (Math.PI - 0.06) * (1 - easeInOutSine(segment(st, 3.0, 3.6)));
    hingeBot.rotation.x = -(Math.PI - 0.1) * (1 - easeInOutSine(segment(st, 3.5, 4.1)));
    letter.rotation.z = Math.sin(time * 1.1) * 0.02;
  }

  function cameraMotion(time) {
    her.head.getWorldPosition(_head);
    _head.y += 0.08;
    const st = time - G;
    // shot 1: medium, from in front and a little to the bag side
    const p1 = _v.copy(benchPos).addScaledVector(facing, 3.3).addScaledVector(bagSide, 1.25).addScaledVector(UP, 1.15);
    const look1 = _w.copy(_head).lerp(toteTop, 0.45);
    const planeW = 1 - smoother(segment(time, G * 0.35, G + 0.2));
    look1.lerp(planeCtl.plane.position, planeW * 0.6);
    // shot 2: the close-up as she reads
    const k2 = smoother(segment(st, 2.3, 4.4));
    const p2 = new THREE.Vector3().copy(_head).addScaledVector(facing, 1.2 - smoother(segment(st, 4.4, 7.5)) * 0.12)
      .addScaledVector(bagSide, 0.42).addScaledVector(UP, -0.2);
    letter.getWorldPosition(_letter);
    const look2 = new THREE.Vector3().copy(_head).addScaledVector(UP, -0.05).lerp(_letter, 0.3);
    p1.lerp(p2, k2).add(handheld(time, 0.012));
    look1.lerp(look2, k2);
    director.blend(p1, look1, easeInOutCubic(segment(time, 0, Math.max(1.2, G * 0.95))), easeInOutCubic(segment(time, 0, G * 0.7)));
  }

  her.root.updateMatrixWorld(true);
  her.root.visible = true;
  tote.visible = true;
  let shown = true;
  return {
    her, toteTop,
    /** Out of sight (far away): hidden, and story skips her update. */
    setVisible(v) {
      if (v === shown) return;
      shown = v;
      her.root.visible = v;
      tote.visible = v;
    },
    get visible() { return shown; },
    get playing() { return playing; },
    get done() { return done; },
    play,
    update(dt, palette, { cameraMine = true } = {}) {
      tintSoftMaterial(her.material, palette, { rim: 0.16, fill: 0.05, warm: 0.4, key: 0.62 });
      tintSoftMaterial(toteMat, palette, { rim: 0.12, fill: 0.05, warm: 0.3, key: 0.45 });
      if (palette) paperMat.emissive.copy(PAPER_GLOW).multiplyScalar(0.03 + 0.2 * (palette.streetLights ?? 0));
      if (!playing && !done) { idlePose(dt); her.update(dt); return; }
      t += dt;
      // tote squash as the letter lands
      const st = t - G;
      tote.scale.y = 1 - (st > 0 ? Math.sin(st * 14) * 0.04 * Math.exp(-st * 5) : 0);
      herMotion(t, dt);
      her.update(dt);
      if (!done || t < G + 3.2) planeMotion(t);
      if (cameraMine) cameraMotion(t);
      if (playing && t >= G + 7.2) {
        playing = false; done = true;
        resolveFn?.(); resolveFn = null;
      }
    },
    /** Settle at the final pose and resolve a pending play() (another cinematic is starting). */
    cancel() {
      if (!playing) return;
      playing = false; done = true;
      t = Math.max(t, G + 7.3);
      letter.visible = true;
      resolveFn?.(); resolveFn = null;
    },
    dispose() {
      her.dispose();
      scene.remove(tote);
      for (const g of owner.geos) g.dispose();
      toteMat.dispose();
      paperMat.dispose();
      letterTex?.dispose();
      if (resolveFn) { resolveFn(); resolveFn = null; }
    },
  };
}

function paintGeo(g, hex) {
  const c = new THREE.Color(hex);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Handwriting-like ink lines on warm paper (generated, no text). */
function makeLetterTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256; c.height = 340;
  const g = c.getContext('2d');
  g.fillStyle = '#fbf4e6';
  g.fillRect(0, 0, c.width, c.height);
  g.strokeStyle = 'rgba(52, 58, 110, 0.85)';
  g.lineWidth = 2.2;
  g.lineCap = 'round';
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const lines = 11;
  for (let i = 0; i < lines; i++) {
    const y = 40 + i * 25;
    const x0 = i === 0 ? 30 : 24, x1 = i === lines - 1 ? 120 : 220 - rnd() * 30;
    g.beginPath();
    g.moveTo(x0, y);
    for (let x = x0; x < x1; x += 6) {
      const word = Math.sin(x * 0.09 + i) > -0.85;
      if (word) g.lineTo(x + 6, y + Math.sin(x * 0.7 + i * 2) * 3 - rnd() * 2);
      else g.moveTo(x + 6, y);
    }
    g.stroke();
  }
  // a small heart where the signature would be
  g.fillStyle = 'rgba(196, 74, 88, 0.9)';
  g.beginPath();
  g.moveTo(190, 318);
  g.bezierCurveTo(176, 304, 182, 292, 190, 302);
  g.bezierCurveTo(198, 292, 204, 304, 190, 318);
  g.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

