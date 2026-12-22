// A modelled bird: the pigeon (or the robin), posed bone by bone. Faces +X, right side +Z.
// The figure (dev/cast/bird/build.py) has a body, neck, head, legs with toes, and every
// flight feather and covert of the wings and tail on a bone of its own. There is no clip:
// a scene fills `pose` and this file works out the anatomy:
//   ground   legs by IK to planted footprints (walk: a distance; the prints never move while
//            stood on), the head held still in the world between thrusts, crouch, sway
//   wings    an arm of three bones opening from the fold; feathers take their place along
//            it, or their place in the folded wing, laid over the flank
//   head     saccades (quick turns, then stillness), blinks, a beak that can be sent to a point
// Bones are all placed in the bird's stage (root's frame), so root itself normally stays put.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeCastMaterial } from './castMaterial.js';

const { sin, cos, min, max, abs, floor, hypot, PI } = Math;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const mix = (a, b, k) => a + (b - a) * k;
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const X = V3(1, 0, 0), Y = V3(0, 1, 0), Z = V3(0, 0, 1);

/** Gait: metres per stride (two steps), and the share of it each foot is on the ground. */
export const STRIDE = 0.15, STANCE = 0.62;
/**
 * Where a foot is when the bird has walked `d` metres (off: 0 one foot, 0.5 the other):
 * {s: metres along the path, up: 0..1 through the swing's arc, u: -1 planted, else the swing's 0..1, late: heel lifting 0..1}.
 */
export function footfall(d, off, out = {}) {
  const ph = d / STRIDE + off, c = floor(ph + 1e-9), f = ph - c;
  const at = STRIDE * (c - off + STANCE / 2);
  if (f <= STANCE) { out.s = at; out.up = 0; out.u = -1; out.late = sstep(STANCE * 0.6, STANCE, f); return out; }
  const u = (f - STANCE) / (1 - STANCE);
  out.s = at + STRIDE * (u * u * (3 - 2 * u)); out.up = sin(PI * Math.pow(u, 0.8)); out.u = u; out.late = 0;
  return out;
}
/** The head while walking: still, then thrust to the next still place, once a step. Returns metres along the path. */
export function headHold(d) {
  const h = STRIDE / 2, n = floor(d / h + 1e-9), f = d / h - n;
  return (n + sstep(0.62, 1, f) + 0.12) * h;
}

/**
 * The pigeon's neck: thin-film colours over the drawn feathers (each keeps its own tone and
 * edge), green where it faces you, violet as it turns away, the two changing places feather by feather.
 */
function neckSheen(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float irid;\nvarying float vIrid;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvIrid = irid;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vIrid;\nvec3 bFilm = vec3( 0.0 );')
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_MAP
{
  float lum = dot( sampledDiffuseColor.rgb, vec3( 0.33 ) ) / 0.10;             // the drawn feather
  float fr = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
  float side = smoothstep( 0.28, 0.82, fr * 1.15 + 0.10 * sin( vMapUv.y * 90.0 + vMapUv.x * 7.0 ) + ( lum - 1.0 ) * 0.5 );
  bFilm = mix( vec3( 0.035, 0.15, 0.095 ), vec3( 0.13, 0.05, 0.145 ), side ) * clamp( lum, 0.4, 1.8 );
  diffuseColor.rgb = mix( diffuseColor.rgb, bFilm, vIrid * ( 0.45 + 0.35 * fr ) );
}
#endif`)
    .replace('#include <opaque_fragment>', 'outgoingLight += bFilm * vIrid * reflectedLight.indirectSpecular * 9.0;\n#include <opaque_fragment>');
}

/** Wing angles in its own plane (radians from the span toward the leading edge): folded, open. */
const ARM = { hum: [-1.42, -0.42], fore: [1.25, 0.34], hand: [-1.48, -0.1] };

/**
 * One wingbeat: phase in turns (0 the wings at the top), effort 0..1. The downstroke is
 * driven with the wing full out; coming up, the wrist folds and the hand trails.
 */
export function wingbeat(phase, effort, out) {
  const p = phase - floor(phase), DOWN = 0.54;
  const down = p < DOWN, u = down ? p / DOWN : (p - DOWN) / (1 - DOWN);
  const swing = down ? cos(PI * u) : -cos(PI * u);                       // 1 top, -1 bottom
  out.flap = mix(0.10, 0.22, effort) + swing * mix(0.62, 1.12, effort);
  out.fold = down ? 0.10 * (1 - sstep(0, 0.25, u)) : 0.42 * Math.pow(sin(PI * u), 0.9) + 0.10 * sstep(0.7, 1, u);
  out.hand = down ? mix(-0.1, 0.34, sin(PI * min(1, u * 1.15))) : -0.75 * sin(PI * u);
  out.twist = down ? -0.30 * sin(PI * u) : 0.42 * sin(PI * u);
  out.sweep = down ? 0.35 * u - 0.12 : 0.23 - 0.35 * u;                   // the wing comes forward as it comes down
  out.bob = -cos(2 * PI * (p - 0.09));                                    // the body: lowest as the stroke begins
  return out;
}

export function createModelBird(asset, { soft, robin = false } = {}) {
  const root = new THREE.Group();
  root.name = robin ? 'robin' : 'pigeon';
  const fig = cloneSkinned(asset.scene);
  root.add(fig);

  // ---- materials: the scene's light, and a little more of its own (a grey bird on grey asphalt at dusk)
  const L = soft.userData;
  const light = { emissive: soft.emissive, userData: { rim: L.rim, key: new THREE.Color(), bounce: L.bounce, room: L.room, sun: L.sun } };
  const T = asset.textures ?? {};
  const mats = {
    body: makeCastMaterial({ like: light, kind: 'feather', key: robin ? 'bird-body' : 'bird-body-irid', patch: robin ? null : neckSheen, fuzz: 0.45, map: T.body ?? null, normalMap: T.bodyN ?? null, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.72, vertexColors: true }),
    feathers: makeCastMaterial({
      like: light, kind: 'feather', key: 'bird-feather', fuzz: 0.2, map: T.feather ?? null, normalMap: T.featherN ?? null, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 0.66, vertexColors: true, side: THREE.DoubleSide,
      // the underside of a feather is paler and duller; light comes through it
      patch: (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', 'if ( ! gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb * 1.25, vec3( 0.6 ), 0.3 );\n#include <normal_fragment_begin>'); },
    }),
    hard: makeCastMaterial({ like: light, kind: 'plain', key: 'bird-hard', roughness: 0.34, vertexColors: true }),
  };
  // neither the body's sheet nor the feathers' repeats: the back would pick up the belly at its seam
  for (const t of Object.values(asset.textures)) if (t && t.wrapS !== THREE.ClampToEdgeWrapping) { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true; }
  const own = [];
  let loose = null;
  const meshes = [];
  fig.traverse((o) => { if (o.isMesh) meshes.push(o); });
  for (const o of meshes) {
    const name = o.material.name;
    // vertex colour carries the tint, its alpha the sheen of the neck
    const g = o.geometry.clone(), c = o.geometry.attributes.color, n = c.count;
    const rgb = new Float32Array(n * 3), ir = new Float32Array(n);
    for (let i = 0; i < n; i++) { rgb[i * 3] = c.getX(i); rgb[i * 3 + 1] = c.getY(i); rgb[i * 3 + 2] = c.getZ(i); ir[i] = c.getW(i); }
    g.setAttribute('color', new THREE.BufferAttribute(rgb, 3));
    if (name === 'body' && !robin) g.setAttribute('irid', new THREE.BufferAttribute(ir, 1));
    o.geometry = g; own.push(g);
    o.material = mats[name] ?? mats.feathers;
    o.frustumCulled = false; o.receiveShadow = true; o.castShadow = o.isSkinnedMesh && name !== 'hard';
    if (name === 'loose') { loose = o; o.visible = false; }
  }

  // ---- bones: rest places (the bird standing, wings folded)
  const bones = {}, rest = {};
  fig.traverse((o) => { if (o.isBone) { bones[o.name] = o; rest[o.name] = { p: o.position.clone(), q: o.quaternion.clone() }; } });
  const info = bones.root.userData;
  const b0 = rest.body.p, h0 = rest.head.p;
  const feathers = [], tail = [];
  for (const [name, b] of Object.entries(bones)) {
    const u = b.userData;
    if (u.r === 'tail') tail.push({ b, k: u.k, r: rest[name] });
    else if (u.w) feathers.push({ b, s: u.w === 'R' ? 1 : -1, row: u.r, k: u.k, at: u.at, fwd: u.fwd, n: u.n, a: (u.ang ?? 0) * PI / 180, r: rest[name] });
  }
  const WING = { hum: 0.046, fore: 0.056, hand: 0.038, ...(robin ? { hum: 0.038, fore: 0.046, hand: 0.03 } : {}) };
  const shoulder = V3().fromArray(info.shoulder);
  const NECK = ['neck0', 'neck1', 'neck2', 'neck3'].map((n) => ({ b: bones[n], r: rest[n].p }));
  const hip = V3().fromArray(info.hip), ankle = V3().fromArray(info.ankle), foot0 = V3().fromArray(info.foot);
  const LEG1 = hip.distanceTo(ankle), LEG2 = ankle.distanceTo(foot0), footY = foot0.y;
  const TOES = ['A', 'B', 'C', 'D'];
  const beakTip = new THREE.Object3D();
  beakTip.position.fromArray(info.beak).sub(h0);
  bones.head.add(beakTip);

  const pose = {
    from: V3(), dir: V3(1, 0, 0),    // the ground path: where it starts and its heading (unit, level)
    walk: 0,                         // metres walked along it: footprints, head and body follow
    step: 0,                         // 0..1 how much of the walk's sway and head-bob to show
    air: 0,                          // 0 standing .. 1 flying (then `at` and `yaw` place the body)
    at: V3(), yaw: 0,                // flying: the body's middle, and its heading about Y
    pitch: 0, roll: 0, crouch: 0,    // the body: nose up, bank to its right, metres lower
    neck: 0,                         // metres the head is carried higher (-: hunched)
    head: { yaw: 0, pitch: 0, roll: 0 }, // where he looks, from straight ahead (snaps there)
    beak: V3(), reach: 0,            // send the beak's tip to a point, 0..1
    jaw: 0, blink: 1, sleepy: 0,
    fold: 1, flap: 0, hand: 0, twist: 0, sweep: 0, // both wings (see wingbeat)
    flick: 0,                        // a small lift of the folded wings (startled, settling)
    fan: 0, tail: 0,                 // the tail: fanned 0..1, raised (radians)
    tuck: 0, ruffle: 0,
  };
  const feet = [{ s: 1, off: 0, n: 'R' }, { s: -1, off: 0.5, n: 'L' }].map((f) => ({ ...f, p: V3(), pitch: 0, curl: 0, left: 0, planted: true, go: V3() }));
  const hs = { yaw: 0, pitch: 0, roll: 0, vy: 0, vp: 0, vr: 0 };
  let time = 0, blinkAt = 0.7, blinkT = -1, seed = 77;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const idle = { yaw: 0, pitch: 0, roll: 0, next: 0.4 };

  // scratch
  const qB = new THREE.Quaternion(), qHand = new THREE.Quaternion(), qYaw = new THREE.Quaternion(), qH = new THREE.Quaternion(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), q3 = new THREE.Quaternion();
  const pB = V3(), pH = V3(), ground = V3(), v1 = V3(), v2 = V3(), v3 = V3(), v4 = V3(), A = V3(), D = V3(), tA = V3(), tD = V3();
  const eu = new THREE.Euler(0, 0, 0, 'YZX'), m4 = new THREE.Matrix4(), bx = V3(), by = V3(), bz = V3();
  const place = (b, p, q) => { b.position.copy(p); b.quaternion.copy(q); };
  /** A point given in rest (model) space, carried by the body. */
  const onBody = (p, out) => out.copy(p).sub(b0).applyQuaternion(qB).add(pB);
  const hermite = (p0, t0, p1, t1, t, out) => {
    const a = t * t, b = a * t;
    return out.copy(p0).multiplyScalar(2 * b - 3 * a + 1).addScaledVector(t0, b - 2 * a + t).addScaledVector(p1, 3 * a - 2 * b).addScaledVector(t1, b - a);
  };
  const dHermite = (p0, t0, p1, t1, t, out) => {
    const a = t * t;
    return out.copy(p0).multiplyScalar(6 * a - 6 * t).addScaledVector(t0, 3 * a - 4 * t + 1).addScaledVector(p1, 6 * t - 6 * a).addScaledVector(t1, 3 * a - 2 * t);
  };
  // the neck at rest, as a curve from the breast to the skull
  const n0 = NECK[0].r.clone(), restT0 = NECK[1].r.clone().sub(n0).normalize(), restT1 = h0.clone().sub(NECK[3].r).normalize();
  const nLen = n0.distanceTo(h0);
  const NR = NECK.map(({ r }) => {
    let best = 0, bd = 1e9;
    for (let i = 0; i <= 60; i++) { hermite(n0, v1.copy(restT0).multiplyScalar(nLen), h0, v2.copy(restT1).multiplyScalar(nLen), i / 60, v3); const d = v3.distanceTo(r); if (d < bd) { bd = d; best = i / 60; } }
    const at = hermite(n0, v1.copy(restT0).multiplyScalar(nLen), h0, v2.copy(restT1).multiplyScalar(nLen), best, V3());
    return { t: best, off: r.clone().sub(at), tan: dHermite(n0, v1, h0, v2, best, V3()).normalize() };
  });

  function spring(x, v, to, w, dt) { // critically damped
    const e = Math.exp(-w * dt), c = x - to, k = (v + w * c) * dt;
    return [to + (c + k) * e, (v - w * k) * e];
  }

  function updateHead(dt) {
    // nothing moves smoothly in a bird's head: it looks, then looks again
    idle.next -= dt;
    if (idle.next <= 0) {
      idle.next = 0.35 + rnd() * 0.9;
      idle.yaw = (rnd() - 0.5) * 0.34; idle.pitch = (rnd() - 0.5) * 0.16; idle.roll = (rnd() - 0.5) * 0.16;
    }
    const free = (1 - pose.reach) * (1 - 0.6 * pose.step);
    const W = 42;
    [hs.yaw, hs.vy] = spring(hs.yaw, hs.vy, pose.head.yaw + idle.yaw * free, W, dt);
    [hs.pitch, hs.vp] = spring(hs.pitch, hs.vp, pose.head.pitch + idle.pitch * free, W, dt);
    [hs.roll, hs.vr] = spring(hs.roll, hs.vr, pose.head.roll + idle.roll * free, W, dt);
    // blinks: quick, often with a turn of the head
    blinkAt -= dt;
    if (blinkAt <= 0 && pose.blink) { blinkT = 0; blinkAt = 1.1 + rnd() * 2.2; }
    let shut = pose.sleepy;
    if (blinkT >= 0) { blinkT += dt / 0.13; shut = max(shut, sin(PI * min(1, blinkT))); if (blinkT >= 1) blinkT = -1; }
    return shut;
  }

  const fall = {};
  function updateBody() {
    const P = pose, w = P.step * (1 - P.air);
    qYaw.setFromAxisAngle(Y, -Math.atan2(P.dir.z, P.dir.x));
    ground.copy(P.from).addScaledVector(P.dir, P.walk);
    // two dips and one sway a stride; the body leans over the foot it stands on
    const ph = (P.walk / STRIDE) * 2 * PI;
    const bob = (-0.0035 + 0.0035 * cos(2 * ph - 0.6)) * w, sway = sin(ph + 0.5) * w;
    const breath = sin(time * 4.2) * 0.0006;
    eu.set(0.05 * sway, 0.045 * cos(ph) * w, P.pitch + 0.03 * sin(2 * ph) * w);
    qB.copy(qYaw).multiply(q1.setFromEuler(eu)).multiply(q2.setFromAxisAngle(X, P.roll));
    pB.set(0, 0, 0.005 * sway).applyQuaternion(qYaw).add(ground);
    pB.y += b0.y + bob + breath - P.crouch;
    v1.set(b0.x, 0, 0).applyQuaternion(qYaw); pB.x += v1.x; pB.z += v1.z;
    if (P.air > 0) {
      eu.set(0, P.yaw, P.pitch);
      q1.setFromEuler(eu).multiply(q2.setFromAxisAngle(X, P.roll));
      qB.slerp(q1, P.air); pB.lerp(P.at, P.air);
      qYaw.slerp(q2.setFromAxisAngle(Y, P.yaw), P.air);
    }
    const r = 1 + 0.07 * P.ruffle;
    place(bones.body, pB, qB); bones.body.scale.setScalar(r);
  }

  function updateNeck(shut) {
    const P = pose, w = P.step * (1 - P.air);
    // the head rides over the feet, not on the rocking body, and while walking it stops in the world
    q1.setFromAxisAngle(Y, hs.yaw);
    qH.copy(qYaw).multiply(q1).multiply(q2.setFromAxisAngle(Z, hs.pitch)).multiply(q3.setFromAxisAngle(X, hs.roll));
    onBody(h0, v1);
    v2.set(h0.x + (headHold(P.walk) - P.walk) * w, 0, h0.z).applyQuaternion(q3.copy(qYaw)).add(ground); v2.y = ground.y + h0.y;
    v2.y -= P.crouch * 0.8; v2.y += P.pitch * 0.05 * (1 - w);
    pH.copy(v2).lerp(v1, P.air);
    pH.y += P.neck;
    // turning the head swings it about the neck's middle, not the nape
    v3.set(0.012, 0, 0); v4.copy(v3).applyQuaternion(qYaw); v3.applyQuaternion(qH); pH.add(v4).sub(v3);
    if (P.reach > 0) pH.lerp(v1.copy(beakTip.position).applyQuaternion(qH).negate().add(P.beak), P.reach);
    place(bones.head, pH, qH);
    beakTip.parent.scale.setScalar(1);
    // the neck: a curve from the breast to the skull
    onBody(n0, A); D.copy(pH);
    const len = A.distanceTo(D);
    tA.copy(restT0).applyQuaternion(qB).multiplyScalar(max(len, nLen * 0.8)); tD.copy(restT1).applyQuaternion(qH).multiplyScalar(max(len, nLen * 0.8));
    NECK.forEach(({ b }, i) => {
      const N = NR[i];
      hermite(A, tA, D, tD, N.t, v1); dHermite(A, tA, D, tD, N.t, v2).normalize();
      q1.copy(qB).slerp(qH, sstep(0, 1, N.t));
      v3.copy(N.tan).applyQuaternion(q1);
      q2.setFromUnitVectors(v3, v2).multiply(q1);
      b.position.copy(v1).add(v3.copy(N.off).applyQuaternion(q2)); b.quaternion.copy(q2);
      b.scale.setScalar(1 + P.ruffle * 0.10);
    });
    // beak, lids
    const jaw = bones.jaw, J = rest.jaw.p;
    jaw.position.copy(v1.copy(J).sub(h0).applyQuaternion(qH).add(pH));
    jaw.quaternion.copy(qH).multiply(q1.setFromAxisAngle(Z, -P.jaw * 0.42));
    for (const [n, s] of [['R', 1], ['L', -1]]) {
      for (const [part, up, open] of [['Up', 1, 1.05], ['Lo', -1, 1.0]]) {
        const b = bones[`lid${part}${n}`];
        b.position.copy(v1.copy(b.userData.r0 ??= rest[b.name].p.clone()).sub(h0).applyQuaternion(qH).add(pH));
        // open: turned back into the socket, out of sight
        v2.set(0.97, 0, -0.25 * s).normalize();
        b.quaternion.copy(qH).multiply(q1.setFromAxisAngle(v2, -up * s * open * (1 - shut)));
      }
    }
  }

  function updateLegs(dt) {
    const P = pose;
    for (const f of feet) {
      footfall(P.walk, f.off, fall);
      const side = f.s * mix(foot0.z, foot0.z * 0.72, P.step);
      // over the ground: the print, or the arc to the next one
      v1.copy(P.dir).multiplyScalar(fall.s + foot0.x).add(P.from);
      v1.x += -P.dir.z * side; v1.z += P.dir.x * side;
      let y = footY + fall.up * 0.021, pitch = 0, curl = fall.u >= 0 ? sin(PI * min(1, fall.u * 1.25)) : 0;
      if (fall.late > 0 && P.step > 0) { // the heel comes up over toes that stay down
        const a = 0.75 * fall.late * P.step;
        y += sin(a) * 0.014; v1.addScaledVector(P.dir, 0.014 * (1 - cos(a))); pitch = -a;
      }
      if (fall.u >= 0) pitch = mix(-0.75, 0.25, sstep(0, 0.8, fall.u)) * (1 - sstep(0.85, 1, fall.u));
      v1.y = P.from.y + y;
      // flying: drawn up under the tail once the push is spent
      if (P.tuck > 0) {
        v2.set(b0.x - 0.012, b0.y - 0.052, f.s * 0.016); onBody(v2, v2);
        v1.lerp(v2, P.tuck); curl = mix(curl, 1, P.tuck); pitch = mix(pitch, -1.35, P.tuck);
      }
      f.p.copy(v1); f.planted = fall.u < 0 && P.tuck === 0; f.pitch = pitch; f.curl = curl;
      // the hip (hidden in the flank) gives some of the reach
      v2.copy(hip); v2.z *= f.s; onBody(v2, v2);
      v3.subVectors(v1, v2); v3.y = 0; v2.addScaledVector(v3, 0.42 * (1 - P.tuck * 0.7));
      v3.subVectors(v1, v2);
      let d = v3.length(); const reach = (LEG1 + LEG2) * 0.995;
      if (d > reach) {
        if (P.air > 0) { v1.copy(v2).addScaledVector(v3, reach / d); f.p.copy(v1); f.planted = false; } // at full stretch the feet leave the ground
        else v2.addScaledVector(v3, (d - reach) / d);
        v3.subVectors(v1, v2); d = reach;
      }
      v3.divideScalar(d);
      const a = (LEG1 * LEG1 - LEG2 * LEG2 + d * d) / (2 * d), h = Math.sqrt(max(0, LEG1 * LEG1 - a * a));
      v4.set(-1, 0.2, 0).applyQuaternion(P.air > 0.5 ? qB : qYaw); v4.addScaledVector(v3, -v4.dot(v3)).normalize(); // the ankle bends backward
      A.copy(v2).addScaledVector(v3, a).addScaledVector(v4, h);
      const seg = (name, from, to, r0, r1) => {
        tA.copy(r1).sub(r0); tA.z = 0; tA.applyQuaternion(qYaw).normalize(); tD.subVectors(to, from).normalize();
        q2.setFromUnitVectors(tA, tD).multiply(qYaw);
        place(bones[name + f.n], from, q2);
      };
      seg('thigh', v2, A, hip, ankle); seg('shank', A, v1, ankle, foot0);
      // toes: spread and flat when stood on, closing as the foot is lifted
      q1.copy(qYaw).slerp(qB, P.tuck).multiply(q3.setFromAxisAngle(Z, pitch));
      place(bones['foot' + f.n], v1, q1);
      for (const t of TOES) {
        const b = bones[`toe${t}${f.n}`], e = bones[`tip${t}${f.n}`], back = t === 'D';
        const r = rest[b.name].p, re = rest[e.name].p;
        v2.copy(r); v2.x -= foot0.x; v2.y -= foot0.y; v2.z -= foot0.z * f.s;
        const squeeze = curl * 0.75;
        const dirA = Math.atan2(re.z - r.z, re.x - r.x);
        // curl about the toe's own level axis
        v3.set(-sin(dirA), 0, cos(dirA));
        q2.copy(q1);
        q3.setFromAxisAngle(v3, -curl * 0.5 - (back && pitch < 0 && P.tuck === 0 ? 0.3 * (fall.late) : 0));
        q2.multiply(q3);
        if (!back) q2.multiply(q3.setFromAxisAngle(Y, dirA * squeeze));
        b.position.copy(v2.applyQuaternion(q1).add(v1)); b.quaternion.copy(q2);
        v4.copy(re).sub(r).applyQuaternion(q2).add(b.position);
        e.position.copy(v4);
        // the ends stay flat on the ground while the heel rises
        if (!back && fall.late > 0 && P.tuck === 0) { e.quaternion.copy(q2).multiply(q3.setFromAxisAngle(v3, -pitch)); } else e.quaternion.copy(q2).multiply(q3.setFromAxisAngle(v3, -curl * 0.9));
      }
    }
  }

  const arm = { S: [0, 0], E: [0, 0], W: [0, 0], T: [0, 0] };
  function armPlan(open) {
    const go = (from, to, len, [f, o]) => { const a = mix(f, o, open); to[0] = from[0] + cos(a) * len; to[1] = from[1] + sin(a) * len; return a; };
    arm.a = go(arm.S, arm.E, WING.hum, ARM.hum); arm.b = go(arm.E, arm.W, WING.fore, ARM.fore); arm.c = go(arm.W, arm.T, WING.hand, ARM.hand);
  }
  const at2 = (p, q, k, out) => { out[0] = mix(p[0], q[0], k); out[1] = mix(p[1], q[1], k); return out; };
  const _r = [0, 0], _l = [0, 0];
  function updateWings() {
    const P = pose, open = 1 - P.fold;
    const flick = P.flick, lie = sstep(0.55, 1, P.fold); // how much each feather is in its folded place
    armPlan(sstep(0, 1, open) * 0.35 + open * 0.65);
    for (const f of feathers) {
      const s = f.s;
      if (lie >= 1) {
        // folded; a flick lifts the wing from the shoulder, the coverts rise with the ruffle
        q1.copy(qB); v1.copy(f.r.p);
        if (flick > 0) {
          v2.set(shoulder.x, shoulder.y, shoulder.z * s);
          q2.setFromAxisAngle(X, -s * flick * 0.30).multiply(q3.setFromAxisAngle(Y, s * flick * 0.16));
          v1.sub(v2).applyQuaternion(q2).add(v2);
          q1.multiply(q2);
        }
        onBody(v1, f.b.position);
        f.b.quaternion.copy(q1).multiply(f.r.q);
        if (P.ruffle > 0 && f.n > 0) f.b.quaternion.multiply(q2.setFromAxisAngle(Z, -0.22 * P.ruffle));
        continue;
      }
      // ---- the open wing. u: out along the span, v: toward the leading edge, n: over it
      const flap = mix(P.flap, -1.15, sstep(0.35, 1, P.fold));
      q1.setFromAxisAngle(Y, s * P.sweep).multiply(q2.setFromAxisAngle(X, -s * flap)).multiply(q2.setFromAxisAngle(Z, P.twist));
      const isArm = f.at === undefined, nn = (f.n ?? 0) * 0.01;
      let ang;
      if (isArm) {
        const [p, a] = f.row === 'hum' ? [arm.S, arm.a] : f.row === 'fore' ? [arm.E, arm.b] : [arm.W, arm.c];
        _r[0] = p[0]; _r[1] = p[1]; ang = a;
      } else {
        const [p, q, k] = f.at <= 1 ? [arm.S, arm.E, f.at] : f.at <= 2 ? [arm.E, arm.W, f.at - 1] : [arm.W, arm.T, f.at - 2];
        at2(p, q, k, _r);
        if (f.fwd) { at2(arm.S, arm.W, min(1, f.at / 2), _l); at2(_r, _l, f.fwd, _r); }
        ang = mix(-PI / 2, f.a, sstep(0, 0.9, open));
      }
      // beyond the wrist the hand bends on its own, and the quills bow under the load
      const handy = isArm ? f.row === 'hand' : f.at > 2;
      v1.set(_r[1], nn, _r[0] * s);
      let hq = false;
      if (handy) {
        v2.set(arm.W[1], 0, arm.W[0] * s);
        qHand.setFromAxisAngle(X, -s * P.hand);
        v1.sub(v2).applyQuaternion(qHand).add(v2);
        hq = true;
      }
      const load = handy && !isArm ? P.hand * 0.35 * (0.4 + 0.6 * f.k) : 0;
      bx.set(-sin(ang), 0, -cos(ang) * s);             // from the tip to the root
      by.set(0, 1, 0);
      if (load) { bx.multiplyScalar(cos(load)); bx.y = -sin(load); by.addScaledVector(bx, -by.dot(bx)).normalize(); }
      bz.crossVectors(bx, by);
      q2.setFromRotationMatrix(m4.makeBasis(bx, by, bz));
      if (!isArm) q2.multiply(q3.setFromAxisAngle(X, -s * (f.n < 0 ? -0.05 : 0.07)));  // each lies a little on the next
      v2.set(shoulder.x, shoulder.y, shoulder.z * s);
      v1.applyQuaternion(q1).add(v2);
      if (hq) q1.multiply(qHand);
      q3.copy(q1).multiply(q2);
      if (lie > 0) { v1.lerp(f.r.p, lie); q3.slerp(f.r.q, lie); }
      onBody(v1, f.b.position);
      f.b.quaternion.copy(qB).multiply(q3);
    }
  }

  function updateTail() {
    const P = pose, T0 = rest.tail.p;
    q1.setFromAxisAngle(Z, -P.tail);
    onBody(T0, v1);
    q2.copy(qB).multiply(q1);
    place(bones.tail, v1, q2);
    for (const t of tail) {
      v2.copy(t.r.p).sub(T0).applyQuaternion(q2).add(v1);
      t.b.position.copy(v2);
      t.b.quaternion.copy(q2).multiply(q3.setFromAxisAngle(Y, t.k * P.fan * 0.85)).multiply(t.r.q);
    }
  }

  /** Light of its own on top of the scene's: the open sky, so a grey bird keeps its shape in a street's shade. */
  function fill(palette, k = 1) {
    light.userData.key.copy(L.key);
    if (palette?.hemiSky) light.userData.key.add(_fill.copy(palette.hemiSky).lerp(_warm, 0.35).multiplyScalar(0.42 * k));
  }
  const _fill = new THREE.Color(), _warm = new THREE.Color(0xffd9b0);

  function update(dt) {
    time += dt;
    const shut = updateHead(dt);
    updateBody(); updateNeck(shut); updateLegs(dt); updateWings(); updateTail();
  }

  function dispose() {
    root.parent?.remove(root);
    for (const g of own) g.dispose();
    for (const m of Object.values(mats)) m.dispose();
    fig.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.dispose(); });
  }

  update(0);
  return { root, beakTip, pose, feet, bones, loose, light: light.userData, fill, update, dispose, bodyRest: b0, headRest: h0, meshes };
}
