// The two modelled men of the story (public/cast/thrower.glb, cleaner.glb; built in
// dev/cast/people). createModelPerson(asset, opts) gives the same handle as createPerson in
// characters.js, {root, hips, chest, head, arms, pose, look, material, update, toChest,
// dispose}, so the scenes direct either one the same way; what it does with the direction
// is what a body does with it:
//   a turn, a lean or a reach is shared out from the pelvis to the neck; the feet stay
//   where they stand and the knees give (leg IK), the weight settles on one leg, then the other
//   the collarbone and shoulder blade go with the arm; forearm and upper arm twist along
//   their length, not at the joint
//   the eyes go first, the head follows, the chest a little; lids ride with the gaze
//   every channel is a spring: it arrives with a little life in it and never stops dead
// Rest pose: every bone's rotation is the identity, so a bone's turn in the figure's space (Q)
// is all there is to know; local rotations follow from the parent's.
// Figure space: +Z forward, +X his left, metres, feet on y = 0.
//
// Direction, besides createPerson's:
//   arms.X.target  where the grip goes, in chest space   arms.X.aim  {fingers, palm, w}: which way
//   the fingers point and the palm faces, in chest space (w 0: in line with the forearm)
//   arms.X.shape   one of SHAPES by name; fingers settle one after the other
//   pose.hipTurn, pose.weight (-1 his right leg .. 1 his left), pose.step (m, the right foot back), pose.rise (heels)
//   pose.brow, pose.open (mouth); look.eyes (0..1: how much the eyes lead)
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeSoftMaterial } from '../characterMaterial.js';
import { makeCastMaterial } from './castMaterial.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Quat = () => new THREE.Quaternion();
const clamp = THREE.MathUtils.clamp;
const smooth = (x) => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const UP = V(0, 1, 0), FWD = V(0, 0, 1);

/** Finger curls in radians: thumb, index, middle, ring, little; each [root, middle, tip]. `in`: the thumb across the palm; near: the thumb alongside the index. */
export const SHAPES = {
  relax: { f: [[0.1, 0.15, 0.2], [0.28, 0.38, 0.22], [0.36, 0.46, 0.26], [0.42, 0.5, 0.28], [0.44, 0.48, 0.28]], in: 0.25, spread: -0.07, near: 0.42 },
  pinch: { f: [[0.05, 0.3, 0.32], [0.72, 0.62, 0.3], [0.8, 0.7, 0.34], [0.72, 0.8, 0.4], [0.6, 0.78, 0.4]], in: 0.5, spread: -0.05, near: 0.85 },
  crease: { f: [[0.0, 0.18, 0.1], [0.5, 0.35, 0.15], [0.62, 0.5, 0.25], [0.78, 0.7, 0.35], [0.82, 0.75, 0.4]], in: 0.35, spread: -0.05, near: 0.6 },
  open: { f: [[-0.12, 0.02, 0.0], [-0.08, 0.1, 0.06], [-0.04, 0.12, 0.08], [0.0, 0.14, 0.1], [0.02, 0.16, 0.1]], in: -0.1, spread: 0.13 },
  hold: { f: [[0.2, 0.45, 0.5], [1.05, 1.25, 0.65], [1.12, 1.3, 0.7], [1.16, 1.3, 0.7], [1.15, 1.25, 0.7]], in: 0.75, spread: -0.08, near: 0.3 },
  flat: { f: [[0.0, 0.1, 0.1], [0.12, 0.14, 0.08], [0.12, 0.16, 0.08], [0.14, 0.18, 0.1], [0.16, 0.2, 0.1]], in: 0.05, spread: -0.01, near: 0.15 },
};

/** Each man's resting face and stance. */
export const STYLE = {
  thrower: { mood: { smile: 0.12, brow: 0.22, lids: -0.1 }, stance: 0.115 },
  cleaner: { mood: { smile: 0.3, brow: 0.3, lids: -0.06 }, stance: 0.13, fringe: false, held: squeegee },
};

/** In a closed hand: the handle runs across the palm, out past the thumb; the blade lies level when the palm faces inward. */
function squeegee({ across, palm, fingers }, soft) {
  const WOOD = 0x7d5a3a, RUBBER = 0x26262a, BRASS = 0xb08d4c, BLADE = 0x17171a, geos = [];
  const put = (g, hex, y, z = 0) => {
    g.translate(0, y, z);
    const c = new THREE.Color(hex), a = new Float32Array(g.attributes.position.count * 3);
    for (let i = 0; i < a.length; i += 3) c.toArray(a, i);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); geos.push(g.index ? g.toNonIndexed() : g);
  };
  put(new THREE.CapsuleGeometry(0.0125, 0.13, 6, 14), RUBBER, 0.005);
  for (let i = 0; i < 5; i++) put(new THREE.TorusGeometry(0.0125, 0.0016, 6, 16).rotateX(Math.PI / 2), RUBBER, -0.045 + i * 0.024);
  put(new THREE.CylinderGeometry(0.0075, 0.0105, 0.07, 14), WOOD, 0.1);
  put(new THREE.CylinderGeometry(0.0095, 0.0095, 0.02, 14), BRASS, 0.13);
  put(new THREE.BoxGeometry(0.05, 0.022, 0.016), BRASS, 0.148);
  put(new THREE.CapsuleGeometry(0.0075, 0.29, 4, 10).rotateZ(Math.PI / 2), BRASS, 0.161);
  put(new THREE.BoxGeometry(0.3, 0.02, 0.004), BLADE, 0.174, 0.001);
  const geo = mergeGeometries(geos); geos.forEach((g) => g.dispose());
  const m = makeCastMaterial({ like: soft, key: 'tool', vertexColors: true, roughness: 0.42, metalness: 0.25 });
  const o = new THREE.Mesh(geo, m);
  o.castShadow = true;
  const y = across.clone().normalize(), x = palm.clone().addScaledVector(y, -palm.dot(y)).normalize();
  o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
  o.position.copy(y).multiplyScalar(-0.03).addScaledVector(x, -0.01).addScaledVector(fingers, -0.022);     // from the pinch to the middle of the fist
  o.userData.materials = [m];
  o.name = 'squeegee';
  return o;
}

/** A damped spring toward a moving goal. f: its frequency (Hz), z: damping (1: no overshoot). */
class Spring {
  constructor(f, z = 0.8, x = 0) { this.w = f * Math.PI * 2; this.z = z; this.x = x; this.v = 0; }
  to(goal, dt) {
    if (!(dt > 0) || dt > 0.2) { this.x = goal; this.v = 0; return goal; }   // a cut: be there
    for (let left = dt; left > 1e-9;) {
      const h = Math.min(left, 1 / 120); left -= h;
      this.v += (this.w * this.w * (goal - this.x) - 2 * this.z * this.w * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

// ------------------------------------------------------------------ materials
function knitPatch(tile, repeat) {
  return (sh) => {
    sh.uniforms.uKnit = { value: tile };
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D uKnit;')
      .replace('#include <map_fragment>', `#include <map_fragment>
vec3 knit = texture2D( uKnit, vMapUv * ${repeat.toFixed(2)} ).rgb;
diffuseColor.rgb *= mix( vec3( 0.7, 0.66, 0.6 ), vec3( 1.13 ), knit.b );`)
      .replace('#include <normal_fragment_maps>', `vec3 mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;
mapN.xy += ( knit.xy * 2.0 - 1.0 ) * 0.9;
mapN.xy *= normalScale;
normal = normalize( tbn * mapN );`);
  };
}

function materialFor(part, name, tex, soft) {
  const t = (k) => tex[k] ?? null, common = { like: soft, vertexColors: true, key: `${part}` };
  const cloth = (k, extra) => makeCastMaterial({ ...common, kind: 'cloth', map: t(k), normalMap: t(`${k}N`), normalScale: new THREE.Vector2(1, -1), roughness: 0.92, ...extra });
  switch (part) {
    case 'skin': return makeCastMaterial({ ...common, kind: 'skin', map: t('skin'), roughness: 0.56 });
    case 'eyes': return makeCastMaterial({ ...common, map: t('eyes'), roughness: 0.12, envMapIntensity: 1.2 });
    case 'sweater': return cloth(part, { fuzz: 1, roughness: 0.96, patch: t('knit') && knitPatch(t('knit'), 11) });
    case 'cap': return cloth(part, { fuzz: 1, roughness: 0.96 });
    case 'hair': return makeCastMaterial({ ...common, kind: 'hair', map: t('hair'), roughness: 0.6, side: THREE.DoubleSide, alphaTest: 0.5 });
    case 'facehair': return makeCastMaterial({ ...common, map: t('facehair'), roughness: 0.8, side: THREE.DoubleSide, transparent: true, alphaTest: 0.04, depthWrite: false });
    case 'shoes': return makeCastMaterial({ ...common, map: t('shoes'), roughness: 0.55 });
    default: return cloth(part, { fuzz: 0.25 });
  }
}

// ------------------------------------------------------------------ the figure
export function createModelPerson(asset, { material: soft = null, scale = 1, name = 'person', stance = 0.12, held = null, mood = {}, fringe: softEnds = true } = {}) {
  const ownsSoft = !soft;
  soft ??= makeSoftMaterial();
  const root = new THREE.Group();
  root.name = name;
  root.scale.setScalar(scale);
  const model = cloneSkinned(asset.scene);
  root.add(model);
  const materials = [], morphs = [], B = {};
  model.updateMatrixWorld(true);
  const meshes = [];
  model.traverse((o) => { if (o.isBone) B[o.name] = o; if (o.isMesh) meshes.push(o); });
  // GLTFLoader drops the dots of the bones' names
  const bone = (n) => B[n.replace(/[.\s]/g, '')] ?? B[n];
  for (const o of meshes) {
    const part = o.name.replace(/_\d+$/, '');
    o.material = materialFor(part, name, asset.textures, soft);
    materials.push(o.material);
    o.frustumCulled = false; // its bounds are the rest pose's
    o.receiveShadow = true;
    o.castShadow = !['eyes', 'facehair', 'hair'].includes(part);
    if (o.morphTargetDictionary) morphs.push(o);
    if (part === 'hair' && softEnds) {
      // the soft ends of the hair, over the solid mass
      const fringe = o.clone();
      fringe.material = makeCastMaterial({ like: soft, kind: 'hair', key: 'hair', vertexColors: true, map: o.material.map, roughness: 0.6, side: THREE.DoubleSide, transparent: true, depthWrite: false, alphaTest: 0.03 });
      materials.push(fringe.material);
      fringe.castShadow = false; fringe.renderOrder = 1;
      o.parent.add(fringe);
    }
  }

  // ---- the skeleton at rest, in figure space
  const rig = {};   // name -> {b, parent, rest (joint), off (from the parent's joint), Q, P}
  function joint(n) {
    if (rig[n]) return rig[n];
    const b = bone(n), pb = b.parent?.isBone ? b.parent : null;
    let pn = null;
    if (pb) for (const k of NAMES) if (bone(k) === pb) { pn = k; break; }
    const rest = model.worldToLocal(b.getWorldPosition(V()).clone());
    // the model hangs in a scaled root: undo it
    return (rig[n] = { b, parent: pn ? joint(pn) : null, rest, off: V(), Q: Quat(), P: rest.clone(), home: V() });
  }
  const SIDES = ['L', 'R'], sgn = { L: 1, R: -1 };
  const NEAR = -1, NAMES = ['root', 'spine05', 'spine04', 'spine03', 'spine02', 'spine01', 'neck01', 'neck02', 'neck03', 'head', 'eye.L', 'eye.R'];
  for (const s of SIDES) {
    for (const n of ['clavicle', 'shoulder01', 'upperarm01', 'upperarm02', 'lowerarm01', 'lowerarm02', 'wrist', 'upperleg01', 'upperleg02', 'lowerleg01', 'lowerleg02', 'foot', 'toe2-1']) NAMES.push(`${n}.${s}`);
    for (let f = 1; f <= 5; f++) for (let j = 1; j <= 3; j++) NAMES.push(`finger${f}-${j}.${s}`);
  }
  root.updateMatrixWorld(true);
  for (const n of NAMES) joint(n);
  for (const n of NAMES) { const j = rig[n]; if (j.parent) j.off.subVectors(j.rest, j.parent.rest); j.home.copy(j.b.position); }
  const _qi = Quat();
  /** Turn a bone to Q (figure space) and place it; parents first. */
  function set(j, Q) {
    j.Q.copy(Q);
    if (j.parent) {
      j.P.copy(j.off).applyQuaternion(j.parent.Q).add(j.parent.P);
      j.b.quaternion.copy(_qi.copy(j.parent.Q).invert()).multiply(j.Q);
    } else j.b.quaternion.copy(j.Q);
  }
  const at = (n) => rig[n];

  // ---- frames of the limbs at rest: along the bone, and the axis it bends about
  const _x = V(), _y = V(), _z = V(), _m = new THREE.Matrix4();
  /** The turn whose Y is `dir` and whose X is `axis` (made square to it). */
  function frame(dir, axis, out) {
    _y.copy(dir).normalize(); _x.copy(axis).addScaledVector(_y, -axis.dot(_y)).normalize(); _z.crossVectors(_x, _y);
    return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
  }
  const dirOf = (a, b) => V().subVectors(at(b).rest, at(a).rest).normalize();
  const arms = {}, legs = {};
  for (const s of SIDES) {
    const S = at(`upperarm01.${s}`).rest, E = at(`lowerarm01.${s}`).rest, W = at(`wrist.${s}`).rest;
    const du = V().subVectors(E, S).normalize(), df = V().subVectors(W, E).normalize();
    // the elbow closes forward
    const hinge = V().crossVectors(du, FWD).normalize();
    const kn = (f) => at(`finger${f}-1.${s}`).rest;
    const fingers = V().subVectors(kn(3), W).normalize();
    const across = V().subVectors(kn(2), kn(5)).normalize();              // from the little finger to the index
    const palm = V().crossVectors(fingers, across).multiplyScalar(sgn[s]).normalize();
    // the grip: where a pinched sheet or a handle sits
    const grip = V().subVectors(kn(2), W).addScaledVector(fingers, 0.048).addScaledVector(palm, 0.036);
    const curl = [];
    for (let f = 1; f <= 5; f++) {
      const d = V().subVectors(at(`finger${f}-3.${s}`).rest, at(`finger${f}-1.${s}`).rest).normalize();
      const axis = f === 1
        ? V().crossVectors(d, V().copy(palm).multiplyScalar(0.35).addScaledVector(across, 0.8)).normalize()
        : V().crossVectors(d, palm).normalize();
      curl.push({ axis, joints: [1, 2, 3].map((j) => at(`finger${f}-${j}.${s}`)), s: [0, 1, 2].map((j) => new Spring(5.2 - f * 0.5 - j * 0.35, 0.75, SHAPES.relax.f[f - 1][j])) });
    }
    const hand = new THREE.Object3D();
    hand.position.copy(grip);
    at(`wrist.${s}`).b.add(hand);
    arms[s] = {
      side: sgn[s], hand, target: V(sgn[s] * 0.27, -0.16, 0.05), pole: V(sgn[s] * 0.25, -0.2, -1),
      aim: { fingers: V(0, -1, 0), palm: V(-sgn[s], 0, 0), w: 0 }, shape: 'relax',
      L1: S.distanceTo(E), L2: E.distanceTo(W), du, df, grip, curl,
      restU: frame(du, hinge, Quat()).invert(), restF: frame(df, hinge, Quat()).invert(),
      restH: frame(fingers, palm, Quat()).invert(),
      inS: new Spring(3.5, 0.9, 0.25), spS: new Spring(3.5, 0.9), nearS: new Spring(3.5, 0.9, 0.42), upS: new Spring(3.2, 0.72), fwS: new Spring(3.2, 0.8), wS: new Spring(4, 0.9),
      thumbIn: palm.clone(), across, fingers, palm,
    };
    const HIP = at(`upperleg01.${s}`).rest, K = at(`lowerleg01.${s}`).rest, A = at(`foot.${s}`).rest;
    const dt_ = V().subVectors(K, HIP).normalize(), ds = V().subVectors(A, K).normalize();
    legs[s] = {
      L1: HIP.distanceTo(K), L2: K.distanceTo(A),
      restT: frame(dt_, V().crossVectors(dt_, V(0, 0, -1)), Quat()).invert(), restS: frame(ds, V().crossVectors(ds, V(0, 0, -1)), Quat()).invert(),
      ankle: V(sgn[s] * stance, A.y, A.z), back: new Spring(2.6, 0.95),
    };
  }

  // ---- handles for the scenes
  const chest = new THREE.Object3D(), hips = at('root').b, head = at('head').b;
  root.add(chest);
  const shoulderMid = V().addVectors(at('upperarm01.L').rest, at('upperarm01.R').rest).multiplyScalar(0.5);
  const chestRest = V(0, shoulderMid.y - 0.405, shoulderMid.z);                        // as createPerson's chest
  const headTop = at('head').rest, eyeMid = V().addVectors(at('eye.L').rest, at('eye.R').rest).multiplyScalar(0.5);
  const pose = {
    lean: 0, twist: 0, sway: 0, headYaw: 0, headPitch: 0, headRoll: 0, breath: 1, shrug: 0, idle: 1, breeze: 0,
    lids: 0, smile: 0, brow: 0, open: 0, hipTurn: 0, weight: 0, step: 0, rise: 0, gazeYaw: 0, gazePitch: 0,
  };
  const look = { target: null, weight: 0, eyes: 1 };
  if (held) { const h = held(arms.R, soft); arms.R.hand.add(h); materials.push(...(h.userData.materials ?? [])); }

  // standing easy: the pelvis as high as nearly straight knees allow in this stance
  const tall = Math.min(...SIDES.map((s) => {
    const h = at(`upperleg01.${s}`).rest, a = legs[s].ankle;
    return a.y + Math.sqrt(Math.max(0, ((legs[s].L1 + legs[s].L2) * 0.992) ** 2 - (h.x - a.x) ** 2 - (h.z - a.z) ** 2)) - h.y;
  }));
  const sp = {
    lean: new Spring(2.6, 0.72), twist: new Spring(2.8, 0.7), sway: new Spring(2.2, 0.75), hipTurn: new Spring(2.4, 0.8), weight: new Spring(0.55, 1),
    yaw: new Spring(1.7, 0.82), pitch: new Spring(1.8, 0.82), roll: new Spring(1.5, 0.75), eyeY: new Spring(9, 1), eyeP: new Spring(9, 1),
    smile: new Spring(1.3, 1), brow: new Spring(2.2, 0.9), open: new Spring(2.5, 0.9), shrug: new Spring(2, 0.8), rise: new Spring(2.4, 0.8), neckZ: new Spring(1.4, 0.8),
  };
  let time = Math.random() * 10, blinkIn = 1 + Math.random() * 2, blinkK = -1, again = false;
  let leg = 0.7, legIn = 3 + Math.random() * 3, dart = { y: 0, p: 0, in: 0.5 };
  const _e = new THREE.Euler(0, 0, 0, 'YXZ'), _q = Quat(), _q2 = Quat(), _q3 = Quat(), _v = V(), _w = V(), _S = V(), _T = V(), _E = V(), _H = V(), _d = V(), _a = V(), _pole = V();
  const turn = (x, y, z, out = _q) => out.setFromEuler(_e.set(x, y, z, 'YXZ'));
  const qc = Quat(), qHead = Quat();

  /** Two bones from S to T, bending toward `pole`: the joint into E, the end into H. */
  function bend(S, T, L1, L2, pole, E, H) {
    _d.subVectors(T, S); let d = _d.length() || 1e-6; _d.divideScalar(d);
    const max = L1 + L2, k = max * 0.985;
    if (d > k) d = k + (max - k) * (1 - Math.exp(-(d - k) / (max - k)));        // never snaps straight
    d = Math.max(d, Math.abs(L1 - L2) + 0.02);
    H.copy(S).addScaledVector(_d, d);
    const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
    _a.copy(pole).addScaledVector(_d, -pole.dot(_d)).normalize();
    E.copy(S).addScaledVector(_d, a).addScaledVector(_a, h);
  }

  function solveArm(s, dt, breath) {
    const A = arms[s], g = A.side, cl = at(`clavicle.${s}`), sh = at(`shoulder01.${s}`);
    // where the hand is asked to be, from the shoulder at rest: the blade goes with it
    _T.copy(A.target).applyQuaternion(qc).add(chest.position);
    _v.copy(at(`upperarm01.${s}`).rest).sub(chestRest);
    _w.subVectors(A.target, _v);
    const up = A.upS.to(smooth((_w.y + 0.22) / 0.75) * 0.42 + clamp(-_w.x * g - 0.1, 0, 0.3) * 0.2, dt);
    const fw = A.fwS.to(clamp((_w.z - 0.12) / 0.42, -0.35, 1) * 0.3, dt);
    turn(0, -g * fw, g * (up + sp.shrug.x * 7 + breath * 0.012), _q).premultiply(at('spine01').Q);
    set(cl, _q);
    _q2.copy(cl.Q);
    set(sh, _q2);
    const ua = at(`upperarm01.${s}`);
    _S.copy(ua.off).applyQuaternion(sh.Q).add(sh.P);
    _pole.copy(A.pole).applyQuaternion(qc);
    // the hand's own turn decides where the wrist must be; in line with the forearm needs a second look
    const w = A.wS.to(A.aim.w, dt);
    const aimed = _q3;
    if (w > 0.001) {
      frame(A.aim.fingers, A.aim.palm, aimed).multiply(A.restH).premultiply(qc);
    }
    let handQ = A._hq ?? (A._hq = Quat().copy(qc));
    for (let k = 0; k < 3; k++) {
      _v.copy(A.grip).applyQuaternion(handQ);
      _w.subVectors(_T, _v);
      bend(_S, _w, A.L1, A.L2, _pole, _E, _H);
      _x.subVectors(_H, _E); _y.subVectors(_E, _S);
      const hinge = _a.crossVectors(_y, _x);
      if (hinge.lengthSq() < 1e-8) hinge.crossVectors(_y, _v.copy(_pole).negate());
      hinge.normalize(); A._h = (A._h ?? V()).copy(hinge); A._u = (A._u ?? V()).copy(_y).normalize(); A._f = (A._f ?? V()).copy(_x).normalize();
      frame(A._f, A._h, _q2).multiply(A.restF); A._fq = (A._fq ?? Quat()).copy(_q2);
      handQ.copy(_q2);
      if (w > 0.001) handQ.slerp(aimed, w);
    }
    // upper arm: swing without twist near the shoulder, the whole twist at the elbow
    _v.copy(A.du).applyQuaternion(sh.Q);
    const swing = _q.setFromUnitVectors(_v, A._u).multiply(sh.Q);
    const full = _q2.copy(frame(A._u, A._h, _q2)).multiply(A.restU);
    // the deltoid takes a third of the way
    const half = Quat().copy(swing).slerp(full, 0.45);
    set(ua, half);
    set(at(`upperarm02.${s}`), full);
    const fq = A._fq, f2 = Quat().copy(fq);
    set(at(`lowerarm01.${s}`), fq);
    // the forearm's half of the hand's twist
    const rel = Quat().copy(fq).invert().multiply(handQ), tw = V(rel.x, rel.y, rel.z).dot(A.df);
    const ang = 2 * Math.atan2(tw, rel.w), a2 = Math.atan2(Math.sin(ang), Math.cos(ang));
    f2.multiply(_q.setFromAxisAngle(A.df, a2 * 0.55));
    set(at(`lowerarm02.${s}`), f2);
    set(at(`wrist.${s}`), handQ);
    // fingers, one after the other
    const shape = SHAPES[A.shape] ?? SHAPES.relax;
    const into = A.inS.to(shape.in, dt), spread = A.spS.to(shape.spread, dt), near = A.nearS.to(shape.near ?? 0, dt);
    A.curl.forEach((c, i) => {
      const life = Math.sin(time * (0.5 + i * 0.13) + i * 2 + g) * 0.02 * pose.idle;
      c.joints.forEach((j, k) => {
        _q.setFromAxisAngle(c.axis, c.s[k].to(shape.f[i][k], dt) + life);
        if (k === 0) {
          if (i === 0) _q.premultiply(_q2.setFromAxisAngle(A.palm, NEAR * g * near)).premultiply(_q2.setFromAxisAngle(A.fingers, -g * into * 0.9));
          else _q.premultiply(_q2.setFromAxisAngle(A.palm, g * (2 - i + 0.4) * spread));
        }
        j.b.quaternion.copy(_q);
      });
    });
  }

  function solveLeg(s, dt) {
    const G = legs[s], g = sgn[s], hip = at(`upperleg01.${s}`);
    const back = G.back.to(s === 'R' ? pose.step : 0, dt), rise = sp.rise.x * (s === 'R' ? 1 : 0.15);
    _S.copy(hip.off).applyQuaternion(hip.parent.Q).add(hip.parent.P);
    _T.copy(G.ankle); _T.z -= back; _T.y += rise * 0.09; _T.z += rise * 0.03;
    const toe = g * (0.16 + (s === 'R' ? back * 0.9 : 0));
    _pole.set(Math.sin(toe), 0.02, Math.cos(toe));
    bend(_S, _T, G.L1, G.L2, _pole, _E, _H);
    _v.subVectors(_E, _S); _w.subVectors(_H, _E);
    const ax = V().crossVectors(_v, _w).normalize();
    frame(_v, ax, _q).multiply(G.restT); set(hip, _q3.copy(hip.parent.Q).slerp(_q, 0.8)); set(at(`upperleg02.${s}`), _q);
    // joints below hang from the skin's own chain: aim them, then plant the foot
    frame(_w, ax, _q).multiply(G.restS); set(at(`lowerleg01.${s}`), _q); set(at(`lowerleg02.${s}`), _q);
    turn(rise * 0.7, toe * 0.8, 0, _q); set(at(`foot.${s}`), _q);
    turn(0, toe * 0.8, 0, _q); set(at(`toe2-1.${s}`), _q);
  }

  function blink(dt) {
    blinkIn -= dt;
    if (blinkIn <= 0 && blinkK < 0) { blinkK = 0; again = !again && Math.random() < 0.18; blinkIn = again ? 0.32 : 2.2 + Math.random() * 3.8; }
    if (blinkK < 0) return 0;
    blinkK += dt;
    const c = blinkK < 0.075 ? smooth(blinkK / 0.075) : 1 - smooth((blinkK - 0.095) / 0.16);   // shut fast, open slower
    if (blinkK > 0.26) blinkK = -1;
    return c;
  }

  function update(dt) {
    time += dt;
    const idle = pose.idle, cut = !(dt > 0) || dt > 0.2;
    // ---- breath: in quicker than out, a rest at the bottom
    const bp = (time * (0.24 + 0.03 * pose.breath)) % 1, br = (bp < 0.42 ? smooth(bp / 0.42) : 1 - smooth((bp - 0.42) / 0.5)) * pose.breath;
    // ---- weight: on one leg for a while, then the other
    legIn -= dt;
    if (legIn <= 0) { leg = -Math.sign(leg) * (0.45 + Math.random() * 0.55); legIn = 5 + Math.random() * 6; }
    const wt = sp.weight.to(clamp(pose.weight + leg * idle * (pose.weight ? 0.25 : 1), -1.2, 1.2), pose.weight ? dt * 4 : dt);
    const lean = sp.lean.to(pose.lean, dt), tw = sp.twist.to(pose.twist, dt), sway = sp.sway.to(pose.sway, dt), hipT = sp.hipTurn.to(pose.hipTurn + pose.twist * 0.22, dt);
    sp.shrug.to(pose.shrug, dt); sp.rise.to(pose.rise, dt);
    const drift = (Math.sin(time * 0.61) * 0.6 + Math.sin(time * 0.37 + 2) * 0.4) * idle;

    // ---- gaze: where, from the eyes, in chest space last frame
    let yaw = 0, pitch = 0;
    if (look.target && look.weight > 0) {
      root.updateWorldMatrix(true, false);
      _v.copy(look.target); root.worldToLocal(_v);
      _w.copy(eyeMid).sub(headTop).applyQuaternion(at('head').Q).add(at('head').P);
      _v.sub(_w).applyQuaternion(_q.copy(qc).invert());
      yaw = clamp(Math.atan2(_v.x, _v.z), -1.45, 1.45) * look.weight;
      pitch = clamp(-Math.atan2(_v.y, Math.hypot(_v.x, _v.z)), -0.75, 1.0) * look.weight;
    }
    dart.in -= dt;
    if (dart.in <= 0) { dart = { y: (Math.random() - 0.5) * 0.1, p: (Math.random() - 0.5) * 0.05, in: 0.4 + Math.random() * 1.8 }; }

    // ---- pelvis: over the standing leg, back when he leans out
    const pel = at('root');
    pel.P.copy(pel.rest);
    pel.P.x += wt * 0.032 + drift * 0.003; pel.P.y += tall - 0.006 - Math.abs(wt) * 0.004 + br * 0.001 - pose.step * 0.06 + sp.rise.x * 0.02;
    pel.P.z += -Math.sin(lean) * 0.1 - pose.step * 0.32;
    pel.b.position.copy(pel.home).add(_v.subVectors(pel.P, pel.rest));
    turn(lean * 0.3, hipT + drift * 0.012, wt * 0.055);
    set(pel, _q);
    // ---- spine: each vertebra a share of the turn, the bend and the counter-curve of the standing leg
    const SH = [['spine05', 0.4, 0.2, 0.1], ['spine04', 0.54, 0.4, -0.25], ['spine03', 0.68, 0.6, -0.4], ['spine02', 0.84, 0.82, -0.45], ['spine01', 1, 1, -0.4]];
    const gy = sp.yaw.x * 0.14;
    for (const [n, l, t, c] of SH) {
      turn(lean * l + (n === 'spine01' ? 0.05 : 0.02) - br * 0.014 * t + drift * 0.004, hipT + (tw - hipT) * t + gy * t, sway * t + wt * 0.055 * c);
      set(at(n), _q);
    }
    qc.copy(at('spine01').Q);
    chest.quaternion.copy(qc);
    chest.position.copy(chestRest).sub(at('spine01').rest).applyQuaternion(qc).add(at('spine01').P);
    chest.position.y += br * 0.003;

    // ---- head: the eyes are there first, the head comes after, the neck shares it
    const headShare = clamp(Math.hypot(yaw, pitch) * 1.6 - 0.06, 0, 0.88);     // small looks are the eyes' alone
    const hy = sp.yaw.to(yaw * headShare + pose.headYaw + drift * 0.02, dt), hp = sp.pitch.to(pitch * headShare + pose.headPitch + Math.sin(time * 0.47 + 1) * 0.012 * idle, dt);
    const hr = sp.roll.to(pose.headRoll - yaw * 0.06 + drift * 0.012, dt);
    for (const [n, k, f] of [['neck01', 0.22, 0.1], ['neck02', 0.48, 0.1], ['neck03', 0.74, 0.06], ['head', 1, 0]]) {
      turn(hp * k + f - lean * 0.25 * k, hy * k - gy * k * 0.5, hr * k - (sway - wt * 0.02) * 0.5 * k);
      set(at(n), _q.premultiply(qc));
    }
    qHead.copy(at('head').Q);
    const ey = sp.eyeY.to(clamp((yaw - hy) * look.eyes + pose.gazeYaw + dart.y * idle, -0.6, 0.6), dt), ep = sp.eyeP.to(clamp((pitch - hp) * look.eyes + pose.gazePitch + dart.p * idle, -0.4, 0.5), dt);
    for (const s of SIDES) { turn(ep, ey, 0); at(`eye.${s}`).b.quaternion.copy(_q); }

    // ---- face
    const shut = idle > 0 || pose.lids < 1 ? (idle > 0 ? blink(dt) : 0) : 0;
    const smile = sp.smile.to(Math.min(1, pose.smile + (mood.smile ?? 0)), dt), brow = sp.brow.to(pose.brow + (mood.brow ?? 0) + Math.max(0, -ep) * 0.6, dt), open = sp.open.to(pose.open, dt);
    const lids = clamp((mood.lids ?? -0.08) + Math.max(0, ep) * 0.75 - Math.max(0, -ep) * 0.3 - brow * 0.12, -0.3, 1) * (1 - pose.lids) + pose.lids;
    for (const m of morphs) {
      const D = m.morphTargetDictionary, I = m.morphTargetInfluences;
      if ('blink' in D) I[D.blink] = Math.min(1, lids + (1 - lids) * shut);
      if ('smile' in D) I[D.smile] = smile;
      if ('brow' in D) I[D.brow] = brow;
      if ('open' in D) I[D.open] = open;
    }

    for (const s of SIDES) { solveLeg(s, dt); solveArm(s, cut ? 0 : dt, br); }
  }

  function toChest(p, out = V()) { root.updateMatrixWorld(true); return chest.worldToLocal(out.copy(p)); }
  function dispose() {
    root.parent?.remove(root);
    for (const m of materials) m.dispose();
    arms.R.hand.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
    model.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
    if (ownsSoft) soft.dispose();
  }
  update(0);
  return { root, hips, chest, head, arms, pose, look, material: soft, update, toChest, dispose, modelled: true };
}
