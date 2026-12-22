// The true ending. She sits on the bench under the string lights (the world
// builds the plaza and bench), her open tote beside her. The letter glides in,
// settles in the bag; she notices, lifts it out, unfolds it, reads, and tilts
// her head with a smile. The camera ends on a gentle close-up.
import * as THREE from 'three';
import {
  createHerSteps, makeSoftMaterial, tintSoftMaterial, ell, limb, torus, box, makeMesh, detail, paintFn, strand, D,
} from './characters.js';
import {
  smoother, easeInOutSine, easeInOutCubic, segment, bezier3, bezier3Tangent, sampleTrack, handheld,
} from './cameraPaths.js';
import { runSync } from './framing.js';
import { pathFrame } from '../core/path.js';
import { HER_DISTANCE } from '../core/config.js';

const _h = new THREE.Vector3(), _h2 = new THREE.Vector3();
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
  const canvas = 0xcfc4ae, strap = 0x7a5437, green = 0x55663f;
  const weave = (g, w = 0.75, ru = 10, rv = 4) => detail(g, D.WEAVE, w, ru, rv);
  // a soft canvas bag, not a tub: it slumps, and creases run up from its corners
  const slump = (x, y, z) => {
    const a = Math.atan2(x, z), k = y / 0.3;
    return 0.006 * Math.sin(a * 3 + 0.7 + y * 9) * k + 0.004 * Math.sin(a * 7 - y * 26) * (0.35 + k) + 0.0035 * Math.sin(y * 48 + Math.sin(a * 2) * 2.2) * (1 - k);
  };
  const bag = (g, hex) => {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), l = Math.hypot(x, z) || 1, d = slump(x, y, z);
      // squarer than an ellipse, and gathered a little under the handles
      const q = 1 + 0.07 * Math.sin(Math.atan2(x, z * 2.4) * 2) ** 2;
      p.setXYZ(i, x * q + (x / l) * d, y - 0.006 * Math.cos(x * 20) * (y / 0.3) ** 3, z * q + (z / l) * d);
    }
    g.computeVertexNormals();
    paintGeo(g, hex);
    paintFn(g, (x, y, z, col) => col.multiplyScalar(0.92 + 9 * slump(x, y, z) - 0.2 * Math.max(0, 1 - y / 0.05)));
    return g;
  };
  const tube = (r0, r1, h, y, seg, rows) => { const g = new THREE.CylinderGeometry(r0, r1, h, seg, rows, true); g.rotateY(Math.PI); g.scale(1, 1, 0.44); g.translate(0, y, 0); return g; };
  const toteParts = [
    weave(bag(tube(0.152, 0.138, 0.3, 0.15, 48, 16), canvas), 0.7, 12, 5),
    (() => { const g = new THREE.CircleGeometry(0.136, 24); g.rotateX(-Math.PI / 2); g.scale(1, 1, 0.42); g.translate(0, 0.004, 0); return paintGeo(g, 0x8f8571); })(),
    weave(bag(tube(0.1545, 0.1545, 0.024, 0.287, 48, 2), 0xc3b7a0), 0.6, 14, 0.6),        // the turned hem
  ];
  // leather handles, standing: flat straps, sewn down on long tabs
  for (const sz of [1, -1]) {
    const zAt = 0.066 * sz, pts = [[-0.062, 0.2, zAt], [-0.06, 0.3, zAt * 1.03], [-0.05, 0.385, zAt * 0.8], [0, 0.43, zAt * 0.55], [0.05, 0.385, zAt * 0.8], [0.06, 0.3, zAt * 1.03], [0.062, 0.2, zAt]];
    toteParts.push(strand(pts, strap, { w: [0.017, 0.017], th: [0.0042, 0.0042], up: (p) => _h.set(p.x * 3, Math.max(0, p.y - 0.33) * 12, sz * 0.5).normalize(), seg: 34, radial: 8 }));
    for (const sx of [1, -1]) for (const y of [0.212, 0.272]) toteParts.push(ell([0.0032, 0.0032, 0.0018], 0x9a7a45, [sx * 0.061, y, zAt + sz * 0.0035], null, 8));
  }
  yield;
  // a clothbound book leaning in the bag, a ribbon in its pages
  const cloth = 0x4a3a3c;
  const book = [
    box([0.108, 0.165, 0.022], 0xd9ceb6, [0.002, 0, 0]),
    weave(box([0.116, 0.172, 0.003], cloth, [0, 0, 0.0125]), 0.4, 6, 8),
    weave(box([0.116, 0.172, 0.003], cloth, [0, 0, -0.0125]), 0.4, 6, 8),
    weave(box([0.005, 0.172, 0.028], cloth, [-0.057, 0, 0]), 0.4, 2, 8),
    box([0.0055, 0.0025, 0.0285], 0xa88c55, [-0.057, 0.055, 0]), box([0.0055, 0.0025, 0.0285], 0xa88c55, [-0.057, 0.047, 0]),
    strand([[0.02, 0.08, 0.002], [0.022, 0.1, 0.006], [0.027, 0.098, 0.016]], 0x7c3a38, { w: [0.005, 0.004], th: [0.0008, 0.0008], seg: 5, radial: 4, up: [0, 0, 1] }),
  ].map((g) => { g.rotateZ(0.16); g.rotateX(-0.08); g.rotateY(0.14); g.translate(-0.066, 0.272, -0.006); return g; });
  toteParts.push(...book);
  yield;
  // a small market bunch in brown paper: white daisies, a few dusty stems, eucalyptus
  const wrap = new THREE.CylinderGeometry(0.056, 0.02, 0.17, 26, 5, true);
  {
    const p = wrap.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(x, z), k = (y + 0.085) / 0.17, q = 1 + 0.09 * Math.sin(a * 5 + y * 20) * k + 0.05 * Math.sin(a * 9 - 1) * k;
      p.setXYZ(i, x * q, y + 0.014 * Math.sin(a * 2 + 0.6) * k * k, z * q);
    }
    wrap.rotateZ(-0.14); wrap.translate(0.07, 0.27, 0.006); wrap.computeVertexNormals();
  }
  toteParts.push(weave(paintFn(paintGeo(wrap, 0xa38560), (x, y, z, col) => col.multiplyScalar(0.92 + 0.12 * Math.sin(Math.atan2(x - 0.075, z) * 5 + y * 20))), 0.2, 4, 2));
  const rnd = (() => { let s = 77; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
  const root = [0.058, 0.2, 0.004];
  const stem = (tip, w = 0.0024) => toteParts.push(strand([root, [(root[0] + tip[0]) / 2 + 0.004, (root[1] + tip[1]) / 2 + 0.01, (root[2] + tip[2]) / 2], tip], green, { w: [w, w * 0.7], th: [w, w * 0.7], seg: 5, radial: 4 }));
  for (let i = 0; i < 9; i++) {
    // daisies, each turned its own way
    const a = i * 2.4, r = 0.012 + 0.036 * Math.sqrt((i + 0.4) / 9), c = [0.086 + Math.cos(a) * r, 0.378 + rnd() * 0.034 - r * 0.35, 0.008 + Math.sin(a) * r * 0.85];
    const face = new THREE.Quaternion().setFromUnitVectors(_h.set(0, 0, 1), _h2.set(Math.cos(a) * r * 14 + (rnd() - 0.5) * 0.4, 0.75, 0.45 + Math.sin(a) * r * 14).normalize());
    stem(c);
    const put = (g) => { g.applyQuaternion(face); g.translate(c[0], c[1], c[2]); toteParts.push(g); };
    const s = 0.8 + rnd() * 0.35;
    put(ell([0.0042 * s, 0.0042 * s, 0.0024], 0xb98b35, [0, 0, 0.0012], null, 8));
    for (let k = 0; k < 11; k++) {
      const b = (k / 11) * Math.PI * 2 + rnd() * 0.2, l = 0.0125 * s * (0.85 + rnd() * 0.25);
      put(strand([[Math.cos(b) * 0.003, Math.sin(b) * 0.003, 0], [Math.cos(b) * l * 0.65, Math.sin(b) * l * 0.65, 0.0012], [Math.cos(b) * l, Math.sin(b) * l, -0.001 - rnd() * 0.002]], 0xe6e0d3, { w: [0.0032, 0.0034], th: [0.0007, 0.0006], seg: 3, radial: 4, up: [0, 0, 1], prof: (t) => 0.6 + 0.5 * Math.sin(Math.PI * Math.min(1, t * 0.9)) }));
    }
  }
  yield;
  for (let i = 0; i < 7; i++) {
    // eucalyptus: round grey-green leaves in pairs down an arching stem
    const a = i * 2.1 + 0.5, tip = [0.086 + Math.cos(a) * 0.062, 0.4 + rnd() * 0.045, 0.006 + Math.sin(a) * 0.045];
    stem(tip, 0.0018);
    for (let k = 0; k < 7; k++) {
      const t = 0.62 + k * 0.06, s = 0.0085 * (1.15 - t * 0.55), side = k % 2 ? 1 : -1;
      const p = [root[0] + (tip[0] - root[0]) * t, root[1] + (tip[1] - root[1]) * t + 0.004, root[2] + (tip[2] - root[2]) * t];
      toteParts.push(ell([s, s * 0.9, 0.0008], k % 3 ? 0x6d7c62 : 0x7f8b70, [p[0] + side * s * 0.8, p[1] + s * 0.3, p[2]], [rnd() * 1.4 - 0.7, rnd() * 1.6 - 0.8, side * 0.7], 8));
    }
  }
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
  // seen from behind, the writing is only a ghost through the paper
  paperMat.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <map_fragment>', '#include <map_fragment>\nif ( ! gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.93, 0.86, 0.74 ), 0.66 );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\nif ( ! gl_FrontFacing ) totalEmissiveRadiance = mix( totalEmissiveRadiance, emissive * vec3( 0.93, 0.86, 0.74 ), 0.66 );');
  };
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
    her.pose.lids = 0.14;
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
    // reading, she bends her head only halfway: the eyes do the rest, under lowered lids
    her.look.weight = smoother(segment(st, 0.35, 0.8)) * (1 - 0.48 * smoother(segment(st, 2.6, 3.8)));
    her.pose.lids = smoother(segment(st, 0.5, 1.0)) * 0.1 + smoother(segment(st, 2.6, 3.6)) * 0.27;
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
    letter.position.z = 0.3 - smoother(segment(st, 5.6, 6.4)) * 0.022;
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
      // the page she reads throws a little of its light back up at her
      her.material.userData.bounce.copy(PAPER_GLOW).multiplyScalar(0.1 * (palette?.streetLights ?? 0) * (letter.visible ? smoother(segment(t - G, 3.0, 4.2)) : 0));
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

