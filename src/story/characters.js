// Stylized procedural people (and a pigeon/robin, ducks and a dog), in the
// spirit of a hand-made animated short: soft sculpted forms with real detail
// at the scale the close-ups see. Heads are one sculpted surface (a radius per
// direction: jaw, chin, cheeks, brow, eye sockets) with eyeballs, irises,
// catchlights, lids that blink, a nose, lips and ears laid onto it; hair is a
// scalp cap under layered, tapered locks grown over it; hands have jointed
// fingers and nails; clothes carry seams, cables, cuffs, buttons and folds.
// Each rigid body part is ONE merged, vertex-coloured mesh, so a whole person
// is about a dozen draw calls (lower body, torso, head, hair, swaying locks,
// upper and lower lids, two upper arms, two forearms+hands).
//
// Fine detail is a shared canvas atlas (knit, hair strands, woven cloth, fur /
// feathers) applied per vertex through a `dtl` attribute [weight, tile], so a
// sweater can be knit while the hand beside it stays plain skin, in one mesh.
// Tile 4 is an iridescent sheen (the pigeon's neck).
//
// Rig (character local +Z is forward, +X is the character's left):
//   root -> hips (lower body mesh) -> chest (torso) -> head -> hair sway, lids
//                                     chest -> shoulderL/R -> elbow -> hand
// Arms are posed with a two-bone IK (solveTwoBone) from hand targets given in
// chest space, so animation is just easing hand targets along curves.
// Idle life is built in: breathing, blinks, small weight shifts, a drifting
// gaze, and hair that lags behind head turns (and sways in pose.breeze).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp } from './cameraPaths.js';
import { runSync } from './framing.js';
import { D, makeSoftMaterial, tintSoftMaterial } from './characterMaterial.js';

// ------------------------------------------------------------------ IK (pure)
const _d = new THREE.Vector3();
const _perp = new THREE.Vector3();

/**
 * Two-bone IK. S shoulder, T target, L1/L2 bone lengths, pole = preferred
 * elbow direction. Writes the elbow into outE and the reached hand into outH.
 */
export function solveTwoBone(S, T, L1, L2, pole, outE, outH) {
  _d.subVectors(T, S);
  let dist = _d.length();
  if (dist < 1e-6) { _d.set(0, -1, 0); dist = 0; } else _d.divideScalar(dist);
  const minD = Math.abs(L1 - L2) + 1e-3, maxD = L1 + L2 - 1e-4;
  dist = Math.min(Math.max(dist, minD), maxD);
  outH.copy(S).addScaledVector(_d, dist);
  const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  _perp.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_perp.lengthSq() < 1e-10) {
    _perp.set(1, 0, 0).addScaledVector(_d, -_d.x);
    if (_perp.lengthSq() < 1e-10) _perp.set(0, 0, 1).addScaledVector(_d, -_d.z);
  }
  _perp.normalize();
  outE.copy(S).addScaledVector(_d, a).addScaledVector(_perp, h);
  return outE;
}

// the shared material and its detail tiles live in characterMaterial.js
export { D, makeSoftMaterial, tintSoftMaterial };

// ------------------------------------------------------------------ geometry helpers
const _col = new THREE.Color();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _m4 = new THREE.Matrix4();

function paint(geo, hex) {
  _col.set(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  const dtl = new Float32Array(n * 2);
  if (SKINS.has(hex)) for (let i = 0; i < n; i++) { dtl[i * 2] = 1; dtl[i * 2 + 1] = D.SKIN; }
  geo.setAttribute('dtl', new THREE.BufferAttribute(dtl, 2));
  return geo;
}
/** Every skin tone in the cast: whatever is painted with one is shaded as skin. */
const SKINS = new Set();

/**
 * Give a painted part a detail tile (D.*) at `weight`, repeating the tile
 * ru x rv times over the part's own uv (sphere/capsule/lathe: u around, v along).
 */
export function detail(geo, tile, weight = 1, ru = 1, rv = 1) {
  const uv = geo.attributes.uv;
  if (uv && (ru !== 1 || rv !== 1)) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
  let d = geo.attributes.dtl;
  if (!d) { d = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2); geo.setAttribute('dtl', d); }
  for (let i = 0; i < d.count; i++) d.setXY(i, weight, tile);
  return geo;
}

/** Multiply a part's vertex colours by a gradient along an axis (soft shading baked into cloth). */
export function shadeAlong(geo, axis, from, to, k0, k1) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const v = axis === 'x' ? p.getX(i) : axis === 'y' ? p.getY(i) : p.getZ(i);
    const u = THREE.MathUtils.clamp((v - from) / (to - from), 0, 1);
    const k = k0 + (k1 - k0) * u;
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}

function place(geo, pos, rot) {
  if (rot) geo.applyMatrix4(_m4.makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')));
  if (pos) geo.translate(pos[0], pos[1], pos[2]);
  return geo;
}

/** Ellipsoid with radii r=[rx,ry,rz]. */
export function ell(r, hex, pos, rot, seg = 14) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.7)));
  g.scale(r[0], r[1], r[2]);
  return paint(place(g, pos, rot), hex);
}

/** Capsule from point a to point b with radius r. */
export function limb(a, b, r, hex, radial = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = Math.max(A.distanceTo(B), 1e-3);
  const g = new THREE.CapsuleGeometry(r, len, 4, radial);
  _q.setFromUnitVectors(_up, B.clone().sub(A).normalize());
  g.applyMatrix4(_m4.makeRotationFromQuaternion(_q));
  const mid = A.add(B).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return paint(g, hex);
}

/** Lathe from [[r, y], ...], optionally squashed in x/z. */
export function lathe(profile, hex, { seg = 18, sx = 1, sz = 1, pos, rot } = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), seg);
  g.scale(sx, 1, sz);
  return paint(place(g, pos, rot), hex);
}

export function torus(R, r, hex, { arc = Math.PI * 2, pos, rot, scale, seg = 8, tseg = 20 } = {}) {
  const g = new THREE.TorusGeometry(R, r, seg, tseg, arc);
  if (scale) g.scale(scale[0], scale[1], scale[2]);
  return paint(place(g, pos, rot), hex);
}

export function box(size, hex, pos, rot) {
  const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
  return paint(place(g, pos, rot), hex);
}

export function cyl(rTop, rBot, h, hex, { pos, rot, seg = 18, open = false } = {}) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  return paint(place(g, pos, rot), hex);
}

/** Bring a geometry to the common attribute set (indexed; position, normal, uv, color, dtl). */
function normalizeGeo(g) {
  const n = g.attributes.position.count;
  if (!g.index) {
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.attributes.dtl) g.setAttribute('dtl', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!KEEP.has(k)) g.deleteAttribute(k);
  return g;
}
const KEEP = new Set(['position', 'normal', 'uv', 'color', 'dtl']);

/** Merge painted geometries into one; disposes the parts. */
export function merge(list) {
  const flat = list.filter(Boolean).map(normalizeGeo);
  const geo = mergeGeometries(flat, false);
  for (const g of flat) g.dispose();
  return geo;
}

/** A mesh helper that keeps track of what it owns. */
export function makeMesh(geoList, material, owner) {
  const geo = merge(geoList);
  const mesh = new THREE.Mesh(geo, material);
  mesh.receiveShadow = true; // the city's shade (the material skips self-shadowing)
  owner?.geos.push(geo);
  return mesh;
}

/** Soft pleats: darken the vertex colours in stripes across x (period in metres). */
function pleats(geo, period) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = 0.9 + 0.1 * Math.cos((p.getX(i) / period) * Math.PI * 2);
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}

/** Rows for plimb: r(t) sampled n times along the limb. */
const along = (n, r) => Array.from({ length: n + 1 }, (_, i) => [i / n, r(i / n)]);

/** Loose cloth on a limb hanging down -Y: creases gather around `elbowY` and wander round the sleeve. */
function folded(g, seed, elbowY, amp) {
  const p = g.attributes.position, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), l = Math.hypot(x, z);
    if (l < 1e-3) continue;
    const a = Math.atan2(x, z), near = Math.exp(-(((y - elbowY) / 0.085) ** 2));
    // a full turn must close: only whole multiples of the angle
    const f = Math.sin(y * 150 + Math.sin(a + seed) * 1.9 + seed * 1.7) * 0.65 + Math.sin(y * 83 - Math.sin(a * 2 + seed * 2.1) * 1.4) * 0.35;
    const d = f * amp * (0.28 + 0.72 * near);
    p.setXYZ(i, x + (x / l) * d, y, z + (z / l) * d);
    const k = 1 + Math.max(-0.16, Math.min(0.05, (d / amp) * 0.12 - 0.04));
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal, uv = g.attributes.uv;
  // close the lathe's seam: the first and last columns are the same line of points
  const seen = new Map();
  for (let i = 0; i < p.count; i++) {
    if (uv.getX(i) > 1e-4 && uv.getX(i) < 0.9999) continue;
    const key = `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`, j = seen.get(key);
    if (j === undefined) { seen.set(key, i); continue; }
    const nx = n.getX(i) + n.getX(j), ny = n.getY(i) + n.getY(j), nz = n.getZ(i) + n.getZ(j), m = Math.hypot(nx, ny, nz) || 1;
    n.setXYZ(i, nx / m, ny / m, nz / m); n.setXYZ(j, nx / m, ny / m, nz / m);
  }
  return g;
}

/** Knitted ribbing: a lathe with `ribs` raised columns, the grooves between them darker. */
function ribbed(profile, hex, ribs, amp, { sx = 1, sz = 1, rot, pos, seg = ribs * 4 } = {}) {
  const g = lathe(profile, hex, { seg, sx, sz });
  const p = g.attributes.position, uv = g.attributes.uv, c = g.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const w = Math.cos(uv.getX(i) * Math.PI * 2 * ribs), k = w * amp / (Math.hypot(p.getX(i), p.getZ(i)) || 1);
    p.setXYZ(i, p.getX(i) * (1 + k), p.getY(i), p.getZ(i) * (1 + k));
    const s = 0.86 + 0.14 * w;
    c.setXYZ(i, c.getX(i) * s, c.getY(i) * s, c.getZ(i) * s);
  }
  g.computeVertexNormals();
  detail(g, D.KNIT, 0.6, ribs / 8, 1);
  return place(g, pos, rot);
}

/** Shift a list of geometries (e.g. into a pivot's local space). */
function shift(list, x, y, z) {
  for (const g of list) g.translate(x, y, z);
  return list;
}

// ------------------------------------------------------------------ sculpting helpers
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** A small seeded generator for character geometry (never one of the world's streams). */
function seeded(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

const _pc = new THREE.Color();
const _pk = new THREE.Color();
/** Recolour a painted part per vertex: fn(x, y, z, colour) edits the (linear) colour in place. */
export function paintFn(geo, fn) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    _pc.setRGB(c.getX(i), c.getY(i), c.getZ(i));
    fn(p.getX(i), p.getY(i), p.getZ(i), _pc);
    c.setXYZ(i, _pc.r, _pc.g, _pc.b);
  }
  return geo;
}
/** Mix a colour toward hex by k (for paintFn). */
function mixTo(col, hex, k) { if (k > 0) col.lerp(_pk.set(hex), Math.min(1, k)); return col; }

/** Per-vertex detail from a function of position: fn(x, y, z) -> [weight, tile] (or null = plain). */
function detailFn(geo, fn) {
  const p = geo.attributes.position;
  let d = geo.attributes.dtl;
  if (!d) { d = new THREE.BufferAttribute(new Float32Array(p.count * 2), 2); geo.setAttribute('dtl', d); }
  for (let i = 0; i < p.count; i++) {
    const r = fn(p.getX(i), p.getY(i), p.getZ(i));
    if (r) d.setXY(i, r[0], r[1]);
  }
  return geo;
}

const mix3 = (a, b, k) => a + (b - a) * k;

const _sP = new THREE.Vector3(), _sT = new THREE.Vector3(), _sN = new THREE.Vector3(), _sB = new THREE.Vector3();
const _sU = new THREE.Vector3(), _sPrev = new THREE.Vector3();
const _cA = new THREE.Color(), _cB = new THREE.Color();
/**
 * A tapered, flattened tube along a smooth curve through pts: a hair lock, a
 * brow, a tuft of fur, a lash, a toe. The cross-section is an ellipse, `w`
 * wide and `th` thick ([root, tip] pairs, shaped by prof(t)), its thickness
 * along `up` (a vector, or fn(point, t) -> vector, e.g. out of the scalp; by
 * default carried along the curve). `tip` blends the colour toward the end
 * from `tipFrom`. u runs around, v along (hair strands follow the lock).
 * `soft` leans the normals toward `up`: a lock or a cable is shaded with the
 * head or the body it lies on, not as a loose rod the sun can reach behind.
 */
export function strand(pts, hex, { w = [0.02, 0.002], th = [0.006, 0.0015], up = null, seg = 10, radial = 7, prof = null, tip = null, tipFrom = 0, soft = 0 } = {}) {
  const curve = new THREE.CatmullRomCurve3(pts.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2]))), false, 'centripetal');
  const R = radial, N = seg, ring = R + 1;
  const nv = (N + 1) * ring + 2;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = new Float32Array(nv * 3);
  _cA.set(hex); _cB.set(tip ?? hex);
  const upFn = typeof up === 'function' ? up : null;
  let first = true;
  const T0 = new THREE.Vector3(), T1 = new THREE.Vector3();
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    curve.getPointAt(t, _sP); curve.getTangentAt(t, _sT);
    if (i === 0) T0.copy(_sT);
    if (i === N) T1.copy(_sT);
    if (upFn) _sU.copy(upFn(_sP, t));
    else if (up) _sU.set(up[0], up[1], up[2]);
    else if (!first) _sU.copy(_sPrev);
    else _sU.set(Math.abs(_sT.y) < 0.9 ? 0 : 1, Math.abs(_sT.y) < 0.9 ? 1 : 0, 0);
    _sN.copy(_sU).addScaledVector(_sT, -_sU.dot(_sT));
    if (_sN.lengthSq() < 1e-10) _sN.set(_sT.z, 0, -_sT.x).addScaledVector(_sT, 0);
    if (_sN.lengthSq() < 1e-10) _sN.set(1, 0, 0);
    _sN.normalize();
    _sPrev.copy(_sN); first = false;
    _sB.crossVectors(_sT, _sN);
    const k = prof ? prof(t) : 1;
    const W = Math.max(2e-5, (w[0] + (w[1] - w[0]) * t) * k * 0.5);
    const H = Math.max(2e-5, (th[0] + (th[1] - th[0]) * t) * k * 0.5);
    const kc = t <= tipFrom ? 0 : (t - tipFrom) / Math.max(1e-6, 1 - tipFrom);
    const cr = _cA.r + (_cB.r - _cA.r) * kc, cg = _cA.g + (_cB.g - _cA.g) * kc, cb = _cA.b + (_cB.b - _cA.b) * kc;
    for (let j = 0; j <= R; j++) {
      const a = (j / R) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const o = i * ring + j;
      pos[o * 3] = _sP.x + _sB.x * ca * W + _sN.x * sa * H;
      pos[o * 3 + 1] = _sP.y + _sB.y * ca * W + _sN.y * sa * H;
      pos[o * 3 + 2] = _sP.z + _sB.z * ca * W + _sN.z * sa * H;
      let nx = _sB.x * ca * H + _sN.x * sa * W, ny = _sB.y * ca * H + _sN.y * sa * W, nz = _sB.z * ca * H + _sN.z * sa * W;
      let l = Math.hypot(nx, ny, nz) || 1;
      if (soft) {
        nx = nx / l + _sN.x * soft; ny = ny / l + _sN.y * soft; nz = nz / l + _sN.z * soft;
        l = Math.hypot(nx, ny, nz) || 1;
      }
      nor[o * 3] = nx / l; nor[o * 3 + 1] = ny / l; nor[o * 3 + 2] = nz / l;
      uv[o * 2] = j / R; uv[o * 2 + 1] = t;
      col[o * 3] = cr; col[o * 3 + 1] = cg; col[o * 3 + 2] = cb;
    }
  }
  const c0 = (N + 1) * ring, c1 = c0 + 1;
  curve.getPointAt(0, _sP);
  pos.set([_sP.x, _sP.y, _sP.z], c0 * 3); nor.set([-T0.x, -T0.y, -T0.z], c0 * 3);
  curve.getPointAt(1, _sP);
  pos.set([_sP.x, _sP.y, _sP.z], c1 * 3); nor.set([T1.x, T1.y, T1.z], c1 * 3);
  col.set([_cA.r, _cA.g, _cA.b], c0 * 3); col.set([_cB.r, _cB.g, _cB.b], c1 * 3);
  uv.set([0.5, 0], c0 * 2); uv.set([0.5, 1], c1 * 2);
  const idx = [];
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < R; j++) {
      const a = i * ring + j, b = a + ring;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const L = N * ring;
  for (let j = 0; j < R; j++) { idx.push(c0, j, j + 1); idx.push(c1, L + j + 1, L + j); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('dtl', new THREE.BufferAttribute(new Float32Array(nv * 2), 2));
  g.setIndex(idx);
  return g;
}

/** A lathe around the segment a -> b with radius profile [[t, r], ...] (t: 0 at a, 1 at b). Capped. */
export function plimb(a, b, prof, hex, radial = 14) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = Math.max(A.distanceTo(B), 1e-4);
  const pts = [new THREE.Vector2(1e-4, prof[0][0] * len - prof[0][1] * 0.35)];
  for (const [t, r] of prof) pts.push(new THREE.Vector2(r, t * len));
  const last = prof[prof.length - 1];
  pts.push(new THREE.Vector2(1e-4, last[0] * len + last[1] * 0.35));
  const g = new THREE.LatheGeometry(pts, radial);
  _q.setFromUnitVectors(_up, B.clone().sub(A).normalize());
  g.applyMatrix4(_m4.makeRotationFromQuaternion(_q));
  g.translate(A.x, A.y, A.z);
  return paint(g, hex);
}

/** Sphere-like geometry with its vertices moved by fn(unitDir) -> [x, y, z]; seams welded, smooth normals. */
function sculpt(fn, ws = 48, hs = 32, uvFn = null) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const v = fn(p.getX(i), p.getY(i), p.getZ(i));
    p.setXYZ(i, v[0], v[1], v[2]);
  }
  const m = mergeVertices(g, 1e-6);
  g.dispose();
  m.computeVertexNormals();
  // uv for the detail tiles: from the final position (default: around y, along y)
  const q = m.attributes.position, uv = new Float32Array(q.count * 2);
  for (let i = 0; i < q.count; i++) {
    const x = q.getX(i), y = q.getY(i), z = q.getZ(i);
    if (uvFn) { const r = uvFn(x, y, z); uv[i * 2] = r[0]; uv[i * 2 + 1] = r[1]; } else { uv[i * 2] = Math.atan2(x, z) / (Math.PI * 2) + 0.5; uv[i * 2 + 1] = y * 4; }
  }
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return m;
}

// a position hash for the fur clumps (no rng draws)
function hash3(i, j, k, s) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1440662683) + Math.imul(s, 2654435761)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const _sf = new THREE.Vector3(), _sp = new THREE.Vector3(), _sn = new THREE.Vector3(), _sc = new THREE.Color();
/**
 * Shaggy fur clumps sculpted into a surface: cellular (Worley) cells stretched along `flow`
 * swell into soft rounded clumps with grooves between them; grooves darken toward `groove`
 * and clump crowns lighten toward `crown`. Displaces along the normals; recomputes smooth
 * normals for indexed geometry.
 */
function shag(geo, { amp = 0.008, cell = 0.03, flow = [-1, 0, 0], // a vector, or fn(p, out) -> out
   stretch = 1.8, groove = null, grooveK = 0.45, crown = null, crownK = 0.25, seed = 1 } = {}) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, col = geo.attributes.color;
  const flowFn = typeof flow === 'function' ? flow : null;
  if (!flowFn) _sf.set(flow[0], flow[1], flow[2]).normalize();
  for (let v = 0; v < pos.count; v++) {
    _sp.fromBufferAttribute(pos, v);
    if (flowFn) flowFn(_sp, _sf).normalize();
    const al = _sp.dot(_sf);
    // the clump's frame: squashed along the flow so cells become long locks
    const qx = (_sp.x - _sf.x * al * (1 - 1 / stretch)) / cell;
    const qy = (_sp.y - _sf.y * al * (1 - 1 / stretch)) / cell;
    const qz = (_sp.z - _sf.z * al * (1 - 1 / stretch)) / cell;
    const ix = Math.floor(qx), iy = Math.floor(qy), iz = Math.floor(qz);
    let f1 = 9, f2 = 9;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
      const cx = ix + a, cy = iy + b, cz = iz + c;
      const dx = cx + hash3(cx, cy, cz, seed) - qx, dy = cy + hash3(cx, cy, cz, seed + 7) - qy, dz = cz + hash3(cx, cy, cz, seed + 13) - qz;
      const d = dx * dx + dy * dy + dz * dz;
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    const e = sstep(0, 0.42, Math.sqrt(f2) - Math.sqrt(f1));   // 0 in the grooves, 1 in the clumps
    const d = amp * (Math.sqrt(e) - 0.55);
    _sn.fromBufferAttribute(nor, v);
    pos.setXYZ(v, _sp.x + _sn.x * d, _sp.y + _sn.y * d, _sp.z + _sn.z * d);
    if (col && (groove != null || crown != null)) {
      _sc.fromBufferAttribute(col, v);
      if (groove != null) mixTo(_sc, groove, (1 - e) * grooveK);
      if (crown != null) mixTo(_sc, crown, sstep(0.6, 1, e) * crownK);
      col.setXYZ(v, _sc.r, _sc.g, _sc.b);
    }
  }
  if (geo.index) geo.computeVertexNormals();
  pos.needsUpdate = true;
  return geo;
}

/** A feather lying along +X from the origin: rounded vane `wid` wide (along Z), `thick` (Y), curled by `curl`. */
function featherGeo(len, wid, thick, hex, { curl = 0, tip = null, tipFrom = 0.75, band = null, bandAt = [0.55, 0.7], seg = 10 } = {}) {
  const g = new THREE.SphereGeometry(1, seg, 6);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = (p.getX(i) + 1) / 2;
    const wf = Math.pow(Math.sin(Math.PI * Math.min(1, 0.12 + s * 0.95)), 0.55) * (1 - 0.25 * s);
    p.setXYZ(i, s * len, p.getY(i) * thick * (0.4 + 0.6 * wf) + curl * s * s * len - Math.abs(p.getZ(i)) * thick * 0.6, p.getZ(i) * wid * 0.5 * wf);
  }
  g.computeVertexNormals();
  paint(g, hex);
  if (tip || band) {
    paintFn(g, (x, y, z, col) => {
      const s = x / len;
      if (band && s > bandAt[0] && s < bandAt[1]) mixTo(col, band, 0.9);
      if (tip) mixTo(col, tip, sstep(tipFrom - 0.06, tipFrom + 0.04, s));
    });
  }
  return g;
}

/** Orient a part built along +X (thickness +Y, width +Z): x -> dir, y -> out, placed at pos. */
function orientX(g, dir, out, pos) {
  const X = new THREE.Vector3(...dir).normalize();
  const Y = new THREE.Vector3(...out);
  Y.addScaledVector(X, -Y.dot(X)).normalize();
  const Z = new THREE.Vector3().crossVectors(X, Y);
  g.applyMatrix4(_m4.makeBasis(X, Y, Z));
  g.translate(pos[0], pos[1], pos[2]);
  return g;
}

// ------------------------------------------------------------------ heads
// Head space: origin at the top of the neck, +Z forward, +X the character's left.
// The head is one sculpted surface, a radius for every direction from the skull
// centre (0, HEAD_CY, 0): an ellipsoid narrowing into the jaw, a soft chin,
// full cheeks, a brow, and sockets the eyeballs sit in. Features are laid onto
// it with headPt(); hair grows over it with hairPt().
const HEAD_CY = 0.13;
const EYE_X = 0.0375;
const EYE_Y = 0.12;
const EYE_R = 0.0168;
const LID_OPEN = 1.02;     // upper lid edge, radians from the top of the eyeball
const LID_CLOSE = 1.02;    // how far the lids turn to meet the lower lids
const nrm3 = (x, y, z) => { const l = Math.hypot(x, y, z); return [x / l, y / l, z / l]; };
const FEAT = {
  eyeL: nrm3(EYE_X, EYE_Y - HEAD_CY, 0.1), eyeR: nrm3(-EYE_X, EYE_Y - HEAD_CY, 0.1),
  cheekL: nrm3(0.06, -0.055, 0.08), cheekR: nrm3(-0.06, -0.055, 0.08),
  jawL: nrm3(0.07, -0.075, 0.03), jawR: nrm3(-0.07, -0.075, 0.03),
  chin: nrm3(0, -0.12, 0.07),
};
const gdir = (dx, dy, dz, c, s) => Math.exp(-2 * (1 - (dx * c[0] + dy * c[1] + dz * c[2])) / (s * s));

/** Head radius toward unit direction (dx, dy, dz) from the skull centre. */
export function headR(dx, dy, dz, dent = true) {
  const low = sstep(0.1, -0.95, dy), front = sstep(-0.25, 0.85, dz);
  const a = 0.101 * (1 - 0.27 * Math.pow(low, 1.6) * (0.3 + 0.7 * front));
  const b = 0.124 * (1 - 0.02 * low * front);
  let c = 0.108 * (1 + 0.03 * low * front);
  if (dz < 0) c *= 1 + 0.07 * sstep(0, -0.9, dz) * sstep(-0.6, 0.4, dy);
  let R = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2 + (dz / c) ** 2);
  R += 0.0075 * (gdir(dx, dy, dz, FEAT.cheekL, 0.32) + gdir(dx, dy, dz, FEAT.cheekR, 0.32));
  R += 0.005 * (gdir(dx, dy, dz, FEAT.jawL, 0.35) + gdir(dx, dy, dz, FEAT.jawR, 0.35));
  R += 0.0035 * Math.exp(-(((dy - 0.33) / 0.1) ** 2) - (dx / 0.42) ** 2) * front;
  R += 0.005 * gdir(dx, dy, dz, FEAT.chin, 0.3);
  if (dent) R -= 0.0115 * (gdir(dx, dy, dz, FEAT.eyeL, 0.18) + gdir(dx, dy, dz, FEAT.eyeR, 0.18));
  return R;
}

/** The face's depth (z) at (x, y) in head space. */
export function headZ(x, y, dent = false) {
  const yy = y - HEAD_CY;
  let z = 0.1;
  for (let i = 0; i < 12; i++) {
    const L = Math.hypot(x, yy, z) || 1;
    const R = headR(x / L, yy / L, z / L, dent);
    const r2 = R * R - x * x - yy * yy;
    z = r2 > 0 ? Math.sqrt(r2) : 0;
  }
  return z;
}

/** A point on the face at (x, y), lifted `lift` along the surface normal. */
function headPt(x, y, lift = 0, dent = false) {
  const z = headZ(x, y, dent), e = 0.002;
  const zx = (headZ(x + e, y, dent) - headZ(x - e, y, dent)) / (2 * e);
  const zy = (headZ(x, y + e, dent) - headZ(x, y - e, dent)) / (2 * e);
  const n = nrm3(-zx, -zy, 1);
  return [x + n[0] * lift, y + n[1] * lift, z + n[2] * lift];
}

/**
 * headPt over a small patch of the face, cheaply: the face depth sampled once on an
 * nx x ny grid, then interpolated (normals from the grid's slopes). For sculpting
 * features (the nose) that would otherwise solve headZ for every vertex.
 */
function facePatch(x0, x1, y0, y1, nx, ny) {
  const Z = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) Z[j * nx + i] = headZ(x0 + (x1 - x0) * i / (nx - 1), y0 + (y1 - y0) * j / (ny - 1));
  const dx = (x1 - x0) / (nx - 1), dy = (y1 - y0) / (ny - 1);
  const at = (i, j) => Z[Math.min(ny - 1, Math.max(0, j)) * nx + Math.min(nx - 1, Math.max(0, i))];
  const sample = (x, y) => {
    const fx = Math.min(nx - 1.0001, Math.max(0, (x - x0) / dx)), fy = Math.min(ny - 1.0001, Math.max(0, (y - y0) / dy));
    const i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
  };
  return (x, y, lift = 0) => {
    const z = sample(x, y);
    const zx = (sample(x + dx * 0.5, y) - sample(x - dx * 0.5, y)) / dx;
    const zy = (sample(x, y + dy * 0.5) - sample(x, y - dy * 0.5)) / dy;
    const n = nrm3(-zx, -zy, 1);
    return [x + n[0] * lift, y + n[1] * lift, z + n[2] * lift];
  };
}

/** A point over the scalp: polar angle from the crown, azimuth from the front (+Z), `off` above the skin. */
function hairPt(polar, az, off) {
  const d = [Math.sin(polar) * Math.sin(az), Math.cos(polar), Math.sin(polar) * Math.cos(az)];
  const R = headR(d[0], d[1], d[2], false) + off;
  return new THREE.Vector3(d[0] * R, HEAD_CY + d[1] * R, d[2] * R);
}
const _hc = new THREE.Vector3();
/** Out of the scalp (strand `up` for locks lying on the head). */
const scalpUp = (p) => _hc.set(p.x, p.y - HEAD_CY, p.z).normalize();

/** The skin of the head: one smooth surface, blushed cheeks, a warm nose bridge, soft sockets. */
let _skull = null;   // the sculpted head shape is the same for everyone: sculpt once, clone per person
function* headSkin(c, spec) {
  if (!_skull) {
    _skull = sculpt((x, y, z) => {
      const R = headR(x, y, z, true);
      return [x * R, HEAD_CY + y * R, z * R];
    }, 72, 56);
  }
  const g = _skull.clone();
  yield;
  paint(g, c.skin);
  const blush = c.blush ?? 0xe79a8a;
  paintFn(g, (x, y, z, col) => {
    const L = Math.hypot(x, y - HEAD_CY, z) || 1, dx = x / L, dy = (y - HEAD_CY) / L, dz = z / L;
    mixTo(col, blush, 0.28 * (gdir(dx, dy, dz, FEAT.cheekL, 0.26) + gdir(dx, dy, dz, FEAT.cheekR, 0.26)));
    mixTo(col, c.skin2 ?? c.skin, 0.5 * Math.exp(-((x / 0.03) ** 2) - (((y - 0.1) / 0.03) ** 2)) * sstep(0.05, 0.1, z));
    // a little shade in the sockets and under the jaw
    const sock = gdir(dx, dy, dz, FEAT.eyeL, 0.2) + gdir(dx, dy, dz, FEAT.eyeR, 0.2);
    col.multiplyScalar(1 - 0.12 * sock - 0.1 * sstep(0.04, -0.01, y) * sstep(-0.02, 0.06, z));
    // clipped short below the hair: the skin darkens gradually into the hairline
    if (spec.hair === 'tousled') {
      const az = Math.atan2(dx, dz), polar = Math.acos(THREE.MathUtils.clamp(dy, -1, 1));
      const edge = tousledEdge(az), wob = 0.05 * Math.sin(az * 9) + 0.03 * Math.sin(az * 23 + 1);
      mixTo(col, c.hair3 ?? c.hair, 0.72 * sstep(edge + 0.2 + wob, edge - 0.12, polar) * sstep(-0.35, 0.25, -dz + Math.abs(dx) * 0.55));
    }
  });
  return g;
}

/**
 * The eyes. Static (in the head mesh): eyeballs with a soft white, iris (a
 * darker limbal ring, lighter around the pupil), pupil, two catchlights, the
 * brows. Upper lids (with their lash line) and lower lids turn about the eyes'
 * shared axis: blinks, sleepy lids, a smile's squint.
 */
function eyeParts(c, spec) {
  const zE = headZ(EYE_X, EYE_Y) - EYE_R + 0.0008;
  const centre = [0, EYE_Y, zE];
  const stat = [], upper = [], lower = [];
  const white = c.white ?? 0xf3ece2, iris = c.iris ?? 0x6a4a32, iris2 = c.iris2 ?? 0xb08a56;
  const lash = c.lash ?? c.ink ?? 0x4a2c24;
  const rl = EYE_R * 1.1;
  for (const sx of [1, -1]) {
    const ex = sx * EYE_X;
    // eyeball, shaded a touch toward the corners
    const ball = new THREE.SphereGeometry(EYE_R, 28, 20);
    ball.translate(ex, EYE_Y, zE);
    paint(ball, white);
    paintFn(ball, (x, y, z, col) => col.multiplyScalar(0.82 + 0.18 * sstep(zE, zE + EYE_R * 0.9, z)));
    stat.push(ball);
    // gaze: forward, the faintest outward turn
    const gz = new THREE.Vector3(sx * 0.05, -0.03, 1).normalize();
    const qg = new THREE.Quaternion().setFromUnitVectors(_up, gz);
    const irisR = 0.0081, th = Math.asin(irisR / EYE_R);
    const ig = new THREE.SphereGeometry(EYE_R * 1.004, 28, 8, 0, Math.PI * 2, 0, th);
    paint(ig, iris);
    paintFn(ig, (x, y, z, col) => {
      const r = Math.hypot(x, z) / irisR;
      mixTo(col, iris2, 0.55 * sstep(0.85, 0.35, r));
      col.multiplyScalar(r > 0.86 ? 0.45 : 1 - 0.15 * Math.sin(Math.atan2(z, x) * 9) * sstep(0.4, 0.8, r) * 0.6);
    });
    ig.applyQuaternion(qg); ig.translate(ex, EYE_Y, zE);
    stat.push(ig);
    const pg = new THREE.SphereGeometry(EYE_R * 1.007, 20, 4, 0, Math.PI * 2, 0, Math.asin(0.0034 / EYE_R));
    paint(pg, 0x130c0a);
    pg.applyQuaternion(qg); pg.translate(ex, EYE_Y, zE);
    stat.push(pg);
    // catchlights (the key light, up and to the left; a small fill below)
    const hl = new THREE.Vector3(-0.38, 0.46, 1).normalize().multiplyScalar(EYE_R * 1.01);
    stat.push(ell([0.0015, 0.0015, 0.0007], 0xffffff, [ex + hl.x, EYE_Y + hl.y, zE + hl.z], [-0.4, -0.35, 0], 10));
    const hl2 = new THREE.Vector3(0.3, -0.3, 1).normalize().multiplyScalar(EYE_R * 1.01);
    stat.push(ell([0.0007, 0.0007, 0.0004], 0xfff6ea, [ex + hl2.x, EYE_Y + hl2.y, zE + hl2.z], [0.3, 0.3, 0], 8));

    // upper lid: a shell over the top of the eyeball, a soft crease, the lash line
    const lid = new THREE.SphereGeometry(rl, 32, 12, 0, Math.PI * 2, 0, LID_OPEN);
    paint(lid, c.skin2 ?? c.skin);
    paintFn(lid, (x, y, z, col) => col.multiplyScalar(0.9 + 0.1 * sstep(0, rl, y)));
    lid.translate(ex, 0, 0);
    upper.push(lid);
    const rr = rl * Math.sin(LID_OPEN), ry = rl * Math.cos(LID_OPEN);
    const lt = spec.lashes ? 0.0021 : 0.0014;
    upper.push(torus(rr, lt, lash, { arc: Math.PI * 1.04, pos: [ex, ry, 0], rot: [Math.PI / 2, 0, -0.02], seg: 6, tseg: 24 }));
    if (spec.lashes) {
      // a few lashes flick up and out at the outer corner
      for (let i = 0; i < 4; i++) {
        const a = 0.25 + i * 0.16;                     // around the lid edge from the outer corner
        const bx = ex + sx * rr * Math.cos(a), bz = rr * Math.sin(a);
        upper.push(strand([[bx, ry, bz], [bx + sx * 0.003, ry + 0.003, bz + 0.002], [bx + sx * 0.0065, ry + 0.0045, bz + 0.0012]], lash,
          { w: [0.0016, 0.0003], th: [0.0011, 0.0003], seg: 4, radial: 4, up: [0, 0, 1] }));
      }
    }
    // lower lid: a narrow shell under the eye with a soft rim
    const lo = new THREE.SphereGeometry(rl * 0.985, 32, 5, 0, Math.PI * 2, 2.06, 0.7);
    paint(lo, c.skin);
    lo.translate(ex, 0, 0);
    lower.push(lo);
    const lr = rl * 0.985 * Math.sin(2.06), ly = rl * 0.985 * Math.cos(2.06);
    lower.push(torus(lr, 0.0011, c.skin3 ?? c.skin2 ?? c.skin, { arc: Math.PI, pos: [ex, ly, 0], rot: [Math.PI / 2, 0, 0], seg: 5, tseg: 20 }));
  }
  // (the lids are built about the eyes' centre line; static parts are in head space)
  return { stat, upper, lower, centre };
}

/** Brows, nose, mouth and ears, laid onto the head. */
function* faceParts(c, spec) {
  const parts = [];
  const skin = c.skin, skin2 = c.skin2 ?? c.skin, skin3 = c.skin3 ?? skin2;
  const brow = c.brow ?? c.hair ?? 0x4a2c24;
  const fem = !!spec.lashes;
  // brows: tapered strokes, a gentle arch (hers higher and finer)
  for (const sx of [1, -1]) {
    const pts = (fem
      ? [[0.015, 0.163], [0.034, 0.171], [0.054, 0.171], [0.07, 0.163]]
      : [[0.013, 0.162], [0.031, 0.168], [0.052, 0.168], [0.07, 0.16]]).map(([x, y]) => headPt(sx * x, y, 0.0016));
    parts.push(strand(pts, brow, { w: fem ? [0.0068, 0.002] : [0.0105, 0.0035], th: [0.0024, 0.0012], up: scalpUp, seg: 10, radial: 6, tip: c.brow2 ?? brow }));
  }
  yield;
  // nose: one soft form laid on the face, a narrow bridge swelling to a rounded
  // tip with its wings; the nostrils tucked underneath
  const NB = 0.073, NT = fem ? 0.122 : 0.13;
  const nosePt = facePatch(-0.024, 0.024, NB - 0.012, NT + 0.012, 9, 17);
  const nose = sculpt((u, v, w) => {
    const t = (1 - v) / 2;                                    // 0 at the bridge .. 1 at the base
    const bulb = sstep(0.45, 0.85, t);
    const wd = (fem ? 0.0058 : 0.0066) + (fem ? 0.0062 : 0.0074) * bulb + 0.0035 * Math.max(0, bulb - 0.5) * Math.abs(u);
    const y = NT + (NB - NT) * t;
    const out = Math.max(0, w) * ((fem ? 0.0035 : 0.004) + (fem ? 0.0115 : 0.0135) * Math.pow(t, 1.25) * (1 - 0.55 * sstep(0.9, 1.0, t))) + Math.min(0, w) * 0.004;
    return nosePt(u * wd, y, out);
  }, 22, 18);
  paint(nose, skin);
  paintFn(nose, (x, y, z, col) => mixTo(col, skin2, sstep(0.1, 0.08, y) * 0.6));
  parts.push(nose);
  for (const sx of [1, -1]) {
    const np = headPt(sx * 0.0062, NB + 0.0025, 0.008);
    parts.push(ell([0.0024, 0.0013, 0.0032], 0x5a3a32, np, [0.5, sx * 0.4, 0], 8));
  }
  yield;
  // mouth: the parting line (a gentle smile), a soft upper lip, a fuller lower lip
  const lipC = c.lips ?? 0xc0726a;
  const lineC = c.lipLine ?? 0x8a4038;
  const mw = fem ? 0.022 : 0.021;
  const smileY = 0.006;
  const MY = 0.054;
  const linePts = [-1, -0.5, 0, 0.5, 1].map((u) => headPt(u * mw, MY + Math.abs(u) ** 2 * smileY, 0.0004));
  parts.push(strand(linePts, lineC, { w: [0.0022, 0.0022], th: [0.001, 0.001], up: [0, 0, 1], seg: 14, radial: 5, prof: (t) => 0.3 + 0.7 * Math.sin(Math.PI * t) ** 0.5 }));
  // the upper lip: a thin bow, a touch fuller either side of the centre
  const upPts = [-1, -0.6, -0.22, 0, 0.22, 0.6, 1].map((u) => headPt(u * mw * 0.94, MY + 0.0028 + Math.abs(u) ** 2 * smileY * 0.85 + (Math.abs(u) > 0.1 && Math.abs(u) < 0.4 ? 0.0006 : 0), 0.0002));
  parts.push(strand(upPts, lipC, { w: [fem ? 0.0048 : 0.0036, fem ? 0.0048 : 0.0036], th: [0.0016, 0.0016], up: [0, 0.5, 1], seg: 14, radial: 6, prof: (t) => Math.sin(Math.PI * t) ** 0.8 }));
  // the lower lip, fuller, its soft shadow below
  const lowP = headPt(0, MY - 0.0055, -0.0034);
  const lowLip = ell([mw * (fem ? 0.78 : 0.68), fem ? 0.0058 : 0.0046, 0.0062], lipC, lowP, [0.3, 0, 0], 18);
  paintFn(lowLip, (x, y, z, col) => mixTo(col, 0xffffff, 0.12 * sstep(lowP[1] - 0.001, lowP[1] + 0.003, y)));
  parts.push(lowLip);
  // the corners of the smile
  for (const sx of [1, -1]) {
    const a = headPt(sx * (mw + 0.0012), MY + smileY + 0.0012, 0.0002), b = headPt(sx * (mw + 0.003), MY + smileY - 0.003, 0.0002);
    parts.push(strand([a, b], skin3, { w: [0.0014, 0.0006], th: [0.0006, 0.0004], up: [0, 0, 1], seg: 3, radial: 4 }));
  }
  yield;
  // ears: the flap, the curled rim, the bowl, a lobe
  for (const sx of [1, -1]) {
    const ex = sx * 0.103, ey = 0.106, ez = -0.012;
    const ear = [];
    // one shell: a teardrop with a rolled rim, a hollow bowl and the fold inside it
    const shell = sculpt((x, y, z) => {
      const R = Math.min(1, Math.hypot(y, z)), out = Math.max(0, x * sx);
      const rim = Math.exp(-(((R - 0.84) / 0.13) ** 2)), bowl = sstep(0.62, 0.2, Math.hypot(y + 0.12, z - 0.12));
      const inner = Math.exp(-(((Math.hypot(y - 0.05, z - 0.1) - 0.56) / 0.09) ** 2)) * sstep(0.2, -0.3, z);
      const px = Math.sign(x * sx) * Math.sqrt(Math.abs(x)) * 0.0045 + (out > 0 ? rim * 0.0035 + inner * 0.0022 - bowl * 0.0065 : 0);
      return [px * sx, y * 0.031 * (y < 0 ? 0.95 : 1), z * (0.0185 + 0.003 * y)];
    }, 36, 26);
    paint(shell, skin);
    paintFn(shell, (x, y, z, col) => { mixTo(col, skin3, 0.75 * sstep(0.002, -0.003, x * sx) * sstep(-0.004, -0.0005, x * sx) + 0.35 * sstep(0.02, 0.031, Math.abs(y))); });
    ear.push(shell);
    ear.push(ell([0.0055, 0.0075, 0.0065], skin2, [0, -0.026, 0.002], null, 10));
    ear.push(ell([0.004, 0.006, 0.004], skin, [sx * 0.002, -0.006, 0.014], null, 8)); // tragus
    for (const g of ear) { g.rotateY(sx * 0.28); g.rotateZ(sx * 0.06); g.translate(ex, ey, ez); }
    parts.push(...ear);
    if (spec.earrings) {
      const gold = c.accent2 ?? 0xf0c35a;
      parts.push(ell([0.0042, 0.0042, 0.0042], gold, [sx * 0.1, 0.079, -0.006]));
      parts.push(limb([sx * 0.1, 0.076, -0.006], [sx * 0.1, 0.064, -0.006], 0.001, gold, 4));
      parts.push(ell([0.0068, 0.0082, 0.0068], 0xf8f1e6, [sx * 0.1, 0.057, -0.006], null, 12));    // pearl drop
      parts.push(ell([0.0019, 0.0019, 0.001], 0xffffff, [sx * 0.1 - 0.002, 0.0605, -0.0005]));
    }
  }
  return parts;
}

// ------------------------------------------------------------------ hair
/**
 * A hair base following the scalp: a grid over (azimuth, polar to polarMax(az)),
 * `off(az)` above the skin and easing down to it at the hairline, so the edge
 * meets the skin instead of floating over it.
 */
function hairCap(hex, polarMax, off, { segA = 56, segV = 16, edge = 0.72, hex2 = null } = {}) {
  const nv = segA * segV + 1;
  const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2);
  const idx = [];
  const top = hairPt(0, 0, off(0));
  pos.set([top.x, top.y, top.z], 0);
  uv.set([0.5, 0], 0);
  for (let i = 0; i < segA; i++) {
    const az = (i / segA) * Math.PI * 2;
    const pm = polarMax(az), o = off(az);
    for (let j = 1; j <= segV; j++) {
      const v = j / segV;
      const p = hairPt(v * pm, az, 0.0012 + (o - 0.0012) * (1 - sstep(edge, 1, v)));
      const k = 1 + i * segV + (j - 1);
      pos.set([p.x, p.y, p.z], k * 3);
      uv.set([(i / segA) * 8, v], k * 2);
    }
  }
  for (let i = 0; i < segA; i++) {
    const i2 = (i + 1) % segA;
    const col = (ii, j) => 1 + ii * segV + (j - 1);
    idx.push(0, col(i, 1), col(i2, 1));
    for (let j = 1; j < segV; j++) {
      const a = col(i, j), b = col(i, j + 1), c2 = col(i2, j), d = col(i2, j + 1);
      idx.push(a, b, c2, c2, b, d);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  paint(g, hex);
  if (hex2) paintFn(g, (x, y, z, col) => mixTo(col, hex2, 0.5 * sstep(0.18, 0.24, y)));
  return detail(g, D.HAIR, 0.85, 1, 1);
}

/**
 * Grow a lock over the scalp from (polar, az): `steps` points, each `len/steps`
 * along the flow (re-projected onto the surface each step, bending toward
 * `gravity`), `off` above the skin rising to `offTip`, the end lifted by `flick`.
 */
function growLock(polar, az, flow, { len = 0.07, steps = 5, off = 0.008, offTip = 0.012, gravity = 0, flick = 0, twist = 0 } = {}) {
  const pts = [];
  let d = new THREE.Vector3(Math.sin(polar) * Math.sin(az), Math.cos(polar), Math.sin(polar) * Math.cos(az));
  const f = new THREE.Vector3(...flow);
  const n = new THREE.Vector3();
  for (let k = 0; k <= steps; k++) {
    const t = k / steps;
    const R = headR(d.x, d.y, d.z, false) + off + (offTip - off) * t + flick * t * t * t;
    pts.push(new THREE.Vector3(d.x * R, HEAD_CY + d.y * R, d.z * R));
    // flow in the tangent plane, bending with gravity and the lock's own twist
    n.copy(d);
    f.addScaledVector(n, -f.dot(n));
    f.y -= gravity * (1 - Math.max(0, d.y));
    f.addScaledVector(n, -f.dot(n)).normalize();
    if (twist) f.applyAxisAngle(n, twist / steps);
    d.addScaledVector(f, len / steps / 0.11).normalize();
  }
  return pts;
}

const lockProf = (t) => (0.8 + 0.3 * Math.sin(Math.PI * Math.min(1, t * 1.6))) * (1 - 0.94 * sstep(0.5, 1, t) ** 1.2);

// the neck under the skull, in head space
const NAPE = { a: [0, -0.052, -0.004], b: [0, 0.085, -0.022], prof: [[0, 0.044], [0.2, 0.0515], [0.45, 0.0545], [0.7, 0.06], [1, 0.07]] };

/** Where his hair ends: polar angle of the hairline by azimuth (forehead, over the ears, nape). */
const tousledEdge = (az) => 0.98 + 1.22 * (1 - Math.cos(az)) / 2 - 0.22 * Math.sin(az) ** 2;

/** His hair: tousled, short at the sides and back, a fringe swept across (the fringe sways). */
function tousledHair(c) {
  const hp = [], sway = [];
  const hair = c.hair, hair2 = c.hair2 ?? c.hair, dark = c.hair3 ?? hair;
  const polarMax = tousledEdge;
  const rnd = seeded(1207);
  const W = new THREE.Vector3(Math.sin(0.5) * Math.sin(Math.PI), Math.cos(0.5), Math.sin(0.5) * Math.cos(Math.PI)); // the crown's whorl
  // the mass of the hair: a soft sculpted volume over the scalp, its surface carved into
  // long overlapping clumps that flow from the whorl (a spiral at the crown) down to a tapered nape
  const mass = hairCap(hair, polarMax, (az) => 0.013 - 0.002 * (1 - Math.cos(az)) / 2, { segA: 96, segV: 30, edge: 0.5 });
  const _fd = new THREE.Vector3(), _fw = new THREE.Vector3();
  shag(mass, {
    amp: 0.0045, cell: 0.0125, stretch: 8, groove: dark, grooveK: 0.7, crown: hair2, crownK: 0.2, seed: 41,
    flow: (p, out) => {
      _fd.set(p.x, p.y - HEAD_CY, p.z).normalize();
      out.copy(_fd).sub(W);
      const nearW = Math.exp(-out.lengthSq() / 0.09);
      out.normalize().lerp(_fw.crossVectors(W, _fd).normalize(), 0.75 * nearW);
      out.y -= 0.6 * (1 - Math.max(0, _fd.y)) * sstep(0.2, -0.4, _fd.z);
      return out.addScaledVector(_fd, -out.dot(_fd));
    },
  });
  hp.push(mass);
  // roots: an even spread (golden angle) over the scalp, crown first
  const N = 500;
  const d = new THREE.Vector3(), f = new THREE.Vector3(), sw = new THREE.Vector3();
  const _t = new THREE.Color(), _t2 = new THREE.Color();
  // a lock's tone: blended, never a patchwork of flat colours
  const toneOf = (a, b) => { _t.set(hair).lerp(_t2.set(hair2), a * 0.55).lerp(_t2.set(dark), b * 0.5); return _t.getHex(); };
  const lockAt = (polar, az, size, r, r2, r3, layer) => {
    d.set(Math.sin(polar) * Math.sin(az), Math.cos(polar), Math.sin(polar) * Math.cos(az));
    // away from the whorl, curling round it close by (a natural spiral at the crown)
    f.copy(d).sub(W);
    const nearW = Math.exp(-f.lengthSq() / 0.09);
    if (f.lengthSq() < 1e-4) f.set(0, 0, 1);
    f.normalize();
    sw.crossVectors(W, d).normalize();
    f.lerp(sw, 0.75 * nearW).normalize();
    const frontK = sstep(0.2, 0.75, d.z) * sstep(-0.2, 0.5, d.y);
    const backK = sstep(0.1, -0.5, d.z);
    f.lerp(new THREE.Vector3(-0.75, -0.15, 0.65).normalize(), frontK * 0.75);
    const side = 1 - sstep(0.35, 0.8, d.y);
    const low = sstep(0.25, -0.3, d.y) * (1 - frontK);   // clipped closer toward the ears and the neck
    const len = (0.05 + r * 0.03) * size * (1 - side * 0.3) * (1 + frontK * 0.1) * (1 - low * 0.62) * (1 - nearW * 0.2);
    const pts = growLock(polar, az, f.toArray(), {
      len, steps: 5, off: (0.0095 + r2 * 0.0035) * (1 - low * 0.72), offTip: (0.008 + r3 * 0.007 + frontK * 0.004) * (1 - low * 0.85) + 0.0006,
      gravity: 0.35 + side * 0.5 + backK * 0.15, flick: (r > 0.86 ? 0.009 : 0.002) * (1 - side), twist: (r2 - 0.5) * (1.0 + backK * 0.5),
    });
    // many fine locks, each a flat bundle of strands that thins to nothing
    const w0 = (0.013 + r3 * r3 * 0.014) * (0.75 + size * 0.35) * (1 - low * 0.45);
    const tone = toneOf(r2, (1 - r3) * 0.8);
    const g = detail(strand(pts, tone, { w: [w0, w0 * 0.55], th: [(0.0065 + r * 0.002) * (1 - low * 0.6), 0.003 * (1 - low * 0.6)], up: scalpUp, soft: 1.3, seg: 7, radial: 5, prof: lockProf, tip: hair2, tipFrom: 0.6 }), D.HAIR, 0.9, 0.35, 0.6);
    (frontK > 0.35 && d.y > 0.35 ? sway : hp).push(g);
  };
  for (let i = 0; i < N; i++) {
    const y = 1 - (i + 0.5) / N * 1.55;
    const az = (i * 2.39996) % (Math.PI * 2);
    const polar = Math.acos(THREE.MathUtils.clamp(y, -1, 1));
    if (polar > polarMax(az) * (0.9 + 0.06 * Math.sin(i * 1.7))) continue;
    const r = rnd(), r2 = rnd(), r3 = rnd();
    lockAt(polar, az, 0.7 + r2 * 0.6, r, r2, r3, 0);
  }
  // single strands that never lie down: they catch the sun along his outline
  for (let i = 0; i < 46; i++) {
    const az = rnd() * Math.PI * 2, polar = 0.15 + rnd() * (polarMax(az) * 0.8), a = rnd() * 6.28;
    const pts = growLock(polar, az, [Math.sin(a), -0.3, Math.cos(a)], { len: 0.035 + rnd() * 0.03, steps: 4, off: 0.011, offTip: 0.017 + rnd() * 0.012, gravity: 0.3, twist: (rnd() - 0.5) * 2 });
    hp.push(detail(strand(pts, i % 2 ? hair : hair2, { w: [0.0014, 0.0005], th: [0.001, 0.0004], up: scalpUp, soft: 1.3, seg: 6, radial: 3 }), D.HAIR, 0.5, 0.1, 1));
  }
  // a few loose strands and a cowlick at the crown
  for (let i = 0; i < 3; i++) {
    const pts = growLock(0.42 + i * 0.06, Math.PI + (i - 1) * 0.5, [Math.sin(i * 1.7), 0.6, -0.7], { len: 0.04, steps: 4, off: 0.011, offTip: 0.02, flick: 0.006 });
    sway.push(detail(strand(pts, i % 2 ? hair2 : hair, { w: [0.022, 0.005], th: [0.008, 0.003], up: scalpUp, soft: 1.3, seg: 7, radial: 6, prof: lockProf }), D.HAIR, 0.8, 1, 1));
  }
  // the nape: short hair running off the skull and down the back of the neck, thinning to
  // nothing at an uneven, natural hairline (lowest just either side of the middle)
  for (let i = 0; i < 200; i++) {
    const q = (rnd() - 0.5) * 2, az = Math.PI + q * 1.15, sa = Math.sin(az), ca = Math.cos(az);
    const row = rnd(), p0 = 1.62 + row * 0.5;
    const s = hairPt(p0, az, 0.0045 * (1 - row * 0.6));
    const yEnd = s.y - 0.03 - rnd() * 0.022, floor = -0.002 + 0.022 * q * q - 0.006 * Math.cos(q * 5) + rnd() * 0.012;
    const y1 = Math.max(yEnd, floor);
    if (s.y - y1 < 0.008) continue;
    const on = (y, lift) => {   // the outer of the neck and the skull at this height
      const cz = -0.018 + (0.075 - y) * 0.1, rn = 0.0555 + 0.004 * sstep(0.02, 0.07, y);
      const pn = Math.min(Math.PI - 0.5, 1.571 + Math.asin(THREE.MathUtils.clamp((HEAD_CY - y) / 0.118, -1, 1)));
      const h = hairPt(pn, az, 0), rs = Math.hypot(h.x, h.z), zn = cz + ca * rn;
      const r = Math.max(rs * sstep(0.02, 0.05, y), Math.hypot(sa * rn, zn));
      return new THREE.Vector3(sa * r, y, ca * r).addScaledVector(new THREE.Vector3(sa, 0, ca), lift);
    };
    const pts = [s, on((s.y * 2 + y1) / 3, 0.0022), on((s.y + y1 * 2) / 3, 0.0015), on(y1, 0.0002)];
    const w0 = 0.006 + rnd() * 0.006;
    hp.push(detail(strand(pts, row > 0.55 ? dark : hair, { w: [w0, w0 * 0.3], th: [0.0026, 0.0006], soft: 1.3, up: (p) => _hc.set(p.x, 0, p.z).normalize(), seg: 5, radial: 4, prof: lockProf }), D.HAIR, 0.9, 0.25, 0.4));
  }
  // sideburns, trimmed short at the nape
  for (const sx of [1, -1]) {
    const pts = [hairPt(1.32, sx * 1.42, 0.004), hairPt(1.52, sx * 1.4, 0.003), hairPt(1.68, sx * 1.36, 0.0015)];
    hp.push(detail(strand(pts, dark, { w: [0.018, 0.009], th: [0.004, 0.002], up: scalpUp, soft: 1.3, seg: 5, radial: 6 }), D.HAIR, 0.8, 1, 1));
  }
  return { hp, sway, swayPivot: [0, 0.235, 0.03] };
}

/** Her hair: an auburn bob tucked behind the ears, a side part, a swept fringe and face-framing strands. */
function* bobHair(c) {
  const hp = [], sway = [];
  const hair = c.hair, hair2 = c.hair2 ?? c.hair, dark = c.hair3 ?? hair;
  const PART = 0.42;
  const polarMax = (az) => 0.98 + 1.12 * (1 - Math.cos(az)) / 2 - 0.05 * Math.sin(az) ** 2;
  hp.push(hairCap(dark, polarMax, (az) => 0.013 + 0.003 * Math.sin(az * 0.5) ** 2, { edge: 0.78 }));
  // the hanging bob: a bell behind the ears with its ends turned under
  const bell = [[0.058, 0.064], [0.078, 0.047], [0.1, 0.034], [0.118, 0.035], [0.128, 0.055], [0.131, 0.085], [0.127, 0.118], [0.112, 0.155], [0.085, 0.19]];
  const bg = new THREE.LatheGeometry(bell.map(([r, y]) => new THREE.Vector2(r, y)), 40, 1.78, Math.PI * 2 - 3.56);
  bg.scale(0.98, 1, 1.0);
  hp.push(detail(paint(bg, dark), D.HAIR, 0.85, 6, 1));
  const rnd = seeded(733);
  const N = 128;
  for (let i = 0; i < N; i++) {
    if (i % 16 === 15) yield;
    const az = 1.0 + (((i * 0.618034) % 1) * 0.999) * (Math.PI * 2 - 2.0);       // left temple, round the back, right temple
    const s = az > Math.PI ? az - Math.PI * 2 : az;                 // signed: + her left
    const sideSign = Math.sign(s);
    const behindEar = Math.abs(s) < 1.85;
    const azHang = behindEar ? sideSign * Math.max(Math.abs(s), 1.92 + (1.85 - Math.abs(s)) * 0.35) : s;
    const r = rnd(), r2 = rnd();
    const rootAz = Math.abs(s) < 1.6 ? PART + (s - PART) * 0.15 : s;   // the front locks come from the part
    const rootPolar = Math.abs(s) < 1.6 ? 0.28 + Math.abs(s - PART) * 0.08 : 0.1 + r2 * 0.4;
    const mid = hairPt(1.05, s * 0.85 + azHang * 0.15, 0.017);
    const over = hairPt(1.48, azHang, 0.016 + r * 0.008);
    const rad = Math.hypot(over.x, over.z), ux = over.x / rad, uz = over.z / rad;
    const at = (rr, y) => new THREE.Vector3(ux * rr, y, uz * rr);
    const endY = 0.022 + r2 * 0.02;
    const pts = [
      hairPt(rootPolar, rootAz, 0.013), mid, over,
      at(rad + 0.004, 0.08), at(rad + 0.006, endY + 0.012), at(rad - 0.01, endY - 0.004), at(rad - 0.028, endY + 0.006),
    ];
    const g = detail(strand(pts, i % 5 === 1 ? hair2 : i % 4 === 0 ? dark : hair, {
      w: [0.01 + r * r2 * 0.018, 0.007], th: [0.007, 0.004], seg: 16, radial: 5, prof: (t) => (0.85 + 0.25 * Math.sin(Math.PI * t)) * (1 - 0.8 * sstep(0.8, 1, t)), tip: hair2, tipFrom: 0.7,
      soft: 1.3, up: (p) => _hc.set(p.x, Math.max(0, p.y - 0.11) * 0.5, p.z).normalize(),
    }), D.HAIR, 0.95, 0.35, 1.5);
    hp.push(g);
  }
  yield;
  // the swept fringe: from the part across her forehead to the right temple (these sway)
  for (let i = 0; i < 46; i++) {
    const k = rnd(), j = rnd() - 0.5, l = rnd(), dp = j * 0.13;
    const pts = [
      hairPt(0.42 + dp, PART + 0.1 - k * 0.2, 0.012 + l * 0.003),
      hairPt(0.85 + k * 0.05 + dp * 1.3, PART - 0.25 - k * 0.2, 0.014 + l * 0.005),
      hairPt(1.1 + k * 0.03 + dp * 1.1, -0.12 - k * 0.35, 0.013 + l * 0.005),
      hairPt(1.19 + k * 0.03 + dp, -0.6 - k * 0.3, 0.011 + l * 0.004),
      hairPt(1.32 + k * 0.04 + dp, -1.0 - k * 0.25, 0.009),
    ];
    sway.push(detail(strand(pts, l > 0.7 ? hair2 : l < 0.25 ? dark : hair, { w: [0.008 + l * 0.012, 0.004], th: [0.006, 0.002], up: scalpUp, soft: 1.3, seg: 12, radial: 5, prof: lockProf, tip: hair2, tipFrom: 0.7 }), D.HAIR, 0.95, 0.35, 1));
  }
  // loose single strands, lit from behind by the lamps
  for (let i = 0; i < 34; i++) {
    const az = rnd() * Math.PI * 2, a = rnd() * 6.28;
    const pts = growLock(0.2 + rnd() * 1.0, az, [Math.sin(a), -0.6, Math.cos(a)], { len: 0.05 + rnd() * 0.04, steps: 4, off: 0.017, offTip: 0.022 + rnd() * 0.01, gravity: 0.5, twist: (rnd() - 0.5) * 2 });
    hp.push(detail(strand(pts, hair2, { w: [0.0013, 0.0004], th: [0.001, 0.0004], up: scalpUp, soft: 1.3, seg: 6, radial: 3 }), D.HAIR, 0.5, 0.1, 1));
  }
  // face-framing strands in front of the ears
  for (const sx of [1, -1]) {
    const a = sx * 1.22;
    const top = hairPt(0.95, a * 0.9, 0.013);
    const p1 = hairPt(1.4, a, 0.007);
    const p2 = new THREE.Vector3(p1.x * 1.04, 0.06, p1.z + 0.004);
    const p3 = new THREE.Vector3(p1.x * 0.96, 0.035, p1.z + 0.012);
    sway.push(detail(strand([top, p1, p2, p3], hair2, { w: [0.014, 0.003], th: [0.005, 0.0015], soft: 1.3, up: (p) => _hc.set(p.x, 0, p.z).normalize(), seg: 10, radial: 6, prof: lockProf }), D.HAIR, 0.85, 1, 1));
  }
  // the barrette above her left temple: a gold bar with three pearls
  const gold = c.accent2 ?? 0xf0c35a;
  const b0 = hairPt(0.86, 1.02, 0.018), b1 = hairPt(1.02, 0.8, 0.019);
  hp.push(strand([b0, b1], gold, { w: [0.007, 0.007], th: [0.004, 0.004], up: scalpUp, soft: 1.3, seg: 3, radial: 6 }));
  for (let i = 0; i < 3; i++) {
    const p = b0.clone().lerp(b1, 0.2 + i * 0.3);
    const o = scalpUp(p).clone().multiplyScalar(0.004);
    hp.push(ell([0.0042, 0.0042, 0.0042], 0xfbf4e8, [p.x + o.x, p.y + o.y, p.z + o.z]));
  }
  return { hp, sway, swayPivot: [0, 0.2, 0.0] };
}

/** A painter's cap over short hair (the window cleaner). */
function capHair(c) {
  const hp = [];
  const hair = c.hair, cap = c.accent, cap2 = c.accent2 ?? c.accent;
  const crown = hairCap(cap, () => 1.28, () => 0.016, { edge: 0.92, segV: 12 });
  hp.push(detail(crown, D.WEAVE, 0.55, 1, 1));
  // the band and the brim
  const band = [];
  for (let i = 0; i <= 24; i++) band.push(hairPt(1.26, (i / 24) * Math.PI * 2, 0.017));
  band.pop();
  hp.push(strand([...band, band[0], band[1]], cap2, { w: [0.014, 0.014], th: [0.005, 0.005], up: scalpUp, seg: 40, radial: 6 }));
  const brim = new THREE.SphereGeometry(1, 24, 6, -0.95, 1.9, Math.PI / 2 - 0.25, 0.25);
  brim.scale(0.155, 0.04, 0.16); brim.rotateX(0.14); brim.translate(0, 0.18, 0.0);
  hp.push(detail(paint(brim, cap), D.WEAVE, 0.5, 4, 1));
  hp.push(ell([0.012, 0.007, 0.012], cap2, [0, HEAD_CY + headR(0, 1, 0, false) + 0.018, 0]));
  for (let i = 0; i < 6; i++) {
    const az = (i / 6) * Math.PI * 2 + 0.26;
    const pts = [0.05, 0.4, 0.8, 1.2].map((p) => hairPt(p, az, 0.0175));
    hp.push(strand(pts, cap2, { w: [0.0024, 0.0024], th: [0.0012, 0.0012], up: scalpUp, seg: 8, radial: 4 }));
  }
  // short hair below the cap, sideburns
  const rnd = seeded(41);
  for (let i = 0; i < 22; i++) {
    const az = 1.1 + (i / 21) * (Math.PI * 2 - 2.2);
    const pts = growLock(1.22, az, [0, -1, 0], { len: 0.035 + rnd() * 0.015, steps: 3, off: 0.007, offTip: 0.004, gravity: 0.5 });
    hp.push(detail(strand(pts, i % 3 ? hair : (c.hair2 ?? hair), { w: [0.024, 0.004], th: [0.006, 0.002], up: scalpUp, seg: 6, radial: 6 }), D.HAIR, 0.8, 1, 1));
  }
  for (const sx of [1, -1]) hp.push(detail(strand([hairPt(1.25, sx * 1.42, 0.005), hairPt(1.55, sx * 1.38, 0.002)], hair, { w: [0.016, 0.008], th: [0.004, 0.002], up: scalpUp, seg: 4, radial: 6 }), D.HAIR, 0.8, 1, 1));
  return { hp, sway: [], swayPivot: [0, 0.2, 0] };
}

// ------------------------------------------------------------------ people
const L1 = 0.27; // upper arm
const L2 = 0.26; // forearm to hand centre
const SHOULDER_Y = 0.405;
const SHOULDER_X = 0.18;
const NECK_Y = 0.526;
const HEAD_SCALE = 1.0;

/**
 * A relaxed hand in forearm space (hand centre near y = -L2): a soft palm
 * facing the body (-sx X), the thumb's pad, four fingers in three tapering
 * segments with knuckles and nails, curling a little toward the palm, and a
 * thumb forward. Fingers spread front (index) to back (little finger) along Z.
 */
function handParts(sx, skin, skin2, nail = 0xf6d6c8, curl = 1) {
  const parts = [];
  const y0 = -L2;
  parts.push(plimb([0, y0 + 0.05, 0.002], [0, y0 + 0.022, 0.003], [[0, 0.025], [1, 0.023]], skin, 12));      // wrist
  const palm = ell([0.0135, 0.034, 0.033], skin, [0, y0 + 0.007, 0.004], null, 18);
  paintFn(palm, (x, y, z, col) => { if (x * -sx > 0.004) mixTo(col, skin2, 0.35); });
  parts.push(palm);
  parts.push(ell([0.011, 0.02, 0.013], skin, [-sx * 0.006, y0 + 0.01, 0.022], [0, 0, sx * 0.2], 12));   // thenar pad
  const fingers = [[0.021, 0.0072, 0.93], [0.007, 0.0076, 1.0], [-0.007, 0.0072, 0.95], [-0.02, 0.0062, 0.76]];
  const segs = [0.023, 0.015, 0.012];
  const bends = [0.3, 0.45, 0.32].map((b) => b * curl);
  for (const [z, r, k] of fingers) {
    let p = new THREE.Vector3(0, y0 - 0.022, z + 0.004);
    parts.push(ell([r * 1.25, r * 1.1, r * 1.15], skin2, p.toArray(), null, 10));              // knuckle
    let ang = 0;
    for (let s = 0; s < 3; s++) {
      ang += bends[s];
      const dir = new THREE.Vector3(-sx * Math.sin(ang), -Math.cos(ang), z * 0.5).normalize();
      const q = p.clone().addScaledVector(dir, segs[s] * k);
      const rr = r * (1 - s * 0.1);
      parts.push(limb(p.toArray(), q.toArray(), rr, skin, 8));
      if (s < 2) parts.push(ell([rr * 1.06, rr * 1.06, rr * 1.06], skin, q.toArray(), null, 8));    // joint
      else {
        // the nail on the back of the last segment
        const out = new THREE.Vector3(sx * Math.cos(ang), -Math.sin(ang), 0).normalize();
        const m = p.clone().lerp(q, 0.58).addScaledVector(out, rr * 0.72);
        const ng = ell([rr * 0.42, rr * 0.75, rr * 0.62], nail, [0, 0, 0], null, 8);
        ng.applyMatrix4(_m4.makeRotationFromQuaternion(_q.setFromUnitVectors(_up, dir)));
        ng.translate(m.x, m.y, m.z);
        parts.push(ng);
      }
      p = q;
    }
  }
  // thumb: base, middle, tip and its nail
  const t0 = [-sx * 0.006, y0 + 0.02, 0.024], t1 = [-sx * 0.013, y0 - 0.002, 0.038], t2 = [-sx * 0.018, y0 - 0.02, 0.043], t3 = [-sx * 0.021, y0 - 0.034, 0.042];
  parts.push(limb(t0, t1, 0.0098, skin, 8), limb(t1, t2, 0.0088, skin, 8), limb(t2, t3, 0.0078, skin, 8));
  parts.push(ell([0.0094, 0.0094, 0.0094], skin, t1, null, 8));
  parts.push(ell([0.0042, 0.0062, 0.003], nail, [t2[0] + sx * 0.002, (t2[1] + t3[1]) / 2, t2[2] + 0.0065], [0.1, 0, 0], 8));
  return parts;
}

/** A footprint (heel at y = 0, toe at y = L) for an extruded sole. */
function footShape(L, W, Wh) {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.splineThru([
    new THREE.Vector2(Wh * 0.42, L * 0.03), new THREE.Vector2(Wh * 0.5, L * 0.22), new THREE.Vector2(W * 0.46, L * 0.5),
    new THREE.Vector2(W * 0.5, L * 0.7), new THREE.Vector2(W * 0.4, L * 0.9), new THREE.Vector2(W * 0.12, L * 0.995), new THREE.Vector2(-W * 0.08, L),
    new THREE.Vector2(-W * 0.36, L * 0.92), new THREE.Vector2(-W * 0.46, L * 0.72), new THREE.Vector2(-W * 0.44, L * 0.5),
    new THREE.Vector2(-Wh * 0.5, L * 0.22), new THREE.Vector2(-Wh * 0.42, L * 0.03), new THREE.Vector2(0, 0),
  ]);
  return s;
}
/** A sole: the footprint extruded `h` deep, its top at y = 0, heel at z = -back. */
function sole(L, W, Wh, h, back, hex, sx = 1) {
  const g = new THREE.ExtrudeGeometry(footShape(L, W, Wh), { depth: h, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.003, bevelSegments: 2, curveSegments: 6, steps: 1 });
  g.deleteAttribute('uv');
  g.rotateX(Math.PI / 2);
  g.translate(0, -0.003, -back);
  if (sx < 0) { g.scale(-1, 1, 1); flipWinding(g); }
  return paint(g, hex);
}
function flipWinding(g) {
  if (g.index) {
    const a = g.index.array;
    for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; }
  } else {
    for (const k of Object.keys(g.attributes)) {
      const at = g.attributes[k], n = at.itemSize;
      for (let i = 0; i < at.count; i += 3) for (let c = 0; c < n; c++) { const t = at.array[(i + 1) * n + c]; at.array[(i + 1) * n + c] = at.array[(i + 2) * n + c]; at.array[(i + 2) * n + c] = t; }
    }
  }
  const nm = g.attributes.normal;
  if (nm) for (let i = 0; i < nm.count; i++) nm.setX(i, -nm.getX(i));
  return g;
}

/**
 * His sneakers (suede upper, a darker toe and heel, a gum sole with a foxing
 * stripe, a padded collar, tongue, laces through eyelets). Built at the foot's
 * sole (y = 0 ground), toe toward +Z; returned in hips space at (fx, gy, fz).
 */
function sneaker(sx, fx, gy, fz, c) {
  const p = [];
  const shoe = c.shoes, shoe2 = c.shoes2 ?? c.shoes, gum = c.sole ?? 0xe6d8bd, lace = c.laces ?? gum;
  p.push(sole(0.27, 0.102, 0.078, 0.02, 0.095, gum, sx));
  paintFn(p[0], (x, y, z, col) => { if (y < -0.012) col.multiplyScalar(0.8); });
  const up = sculpt((x, y, z) => {
    const zz = z * 0.118 + 0.05, w = 0.05 * (1 - 0.15 * sstep(0.05, 0.16, zz)) * (1 - 0.1 * sstep(0, -0.08, zz));
    const yy = Math.max(0, 0.035 + y * (0.045 - 0.022 * sstep(0.02, 0.16, zz)));
    return [x * w, yy + 0.002, zz];
  }, 28, 18, (x, y, z) => [z * 12, y * 12]);
  paint(up, shoe);
  paintFn(up, (x, y, z, col) => {
    if (z > 0.115 || (z < -0.035 && y < 0.052)) mixTo(col, shoe2, 1);
    if (y < 0.027) mixTo(col, gum, sstep(0.027, 0.024, y));
  });
  p.push(detail(up, D.FUR, 0.3, 4, 2));
  // collar, tongue, laces and eyelets
  p.push(detail(torus(0.033, 0.009, shoe2, { pos: [0, 0.081, -0.022], rot: [Math.PI / 2 + 0.25, 0, 0], scale: [1.05, 1.35, 1], seg: 8, tseg: 22 }), D.FUR, 0.3, 4, 1));
  p.push(ell([0.023, 0.006, 0.04], shoe2, [0, 0.083, 0.028], [-0.55, 0, 0], 12));
  const ytop = (z) => 0.082 - 0.022 * sstep(0.02, 0.16, z);
  for (let i = 0; i < 4; i++) {
    const z = 0.035 + i * 0.019, y = ytop(z + 0.008) - 0.002;
    for (const s of [1, -1]) p.push(torus(0.0035, 0.0012, 0xd9cbb0, { pos: [s * 0.021, y + 0.002, z], rot: [-0.5, 0, 0], seg: 4, tseg: 8 }));
    p.push(strand([[-0.021, y + 0.003, z], [0, y + 0.0055, z + 0.009], [0.021, y + 0.003, z + 0.017]], lace, { w: [0.0045, 0.0045], th: [0.0024, 0.0024], seg: 5, radial: 5, up: [0, 1, 0] }));
    if (i < 3) p.push(strand([[0.021, y + 0.003, z], [0, y + 0.0045, z + 0.009], [-0.021, y + 0.002, z + 0.017]], lace, { w: [0.0045, 0.0045], th: [0.0024, 0.0024], seg: 5, radial: 5, up: [0, 1, 0] }));
  }
  // a small bow
  for (const s of [1, -1]) p.push(strand([[0, 0.077, 0.033], [s * 0.014, 0.081, 0.028], [s * 0.02, 0.075, 0.04]], lace, { w: [0.006, 0.003], th: [0.0025, 0.002], seg: 5, radial: 5, up: [0, 1, 0] }));
  p.push(ell([0.006, 0.019, 0.004], shoe2, [0, 0.07, -0.096], [0.2, 0, 0], 8));   // heel tab
  for (const g of p) g.translate(fx, gy, fz);
  return p;
}

/** Her Mary Janes: a slim sole with a low heel, a rounded toe, the strap and buckle; the instep in tights. */
function* maryJane(sx, fx, gy, fz, rotY, c) {
  const p = [];
  const shoe = c.shoes, shoe2 = c.shoes2 ?? c.shoes;
  p.push(sole(0.225, 0.082, 0.062, 0.008, 0.07, c.sole ?? 0x2a1d1a, sx));
  p.push(box([0.05, 0.012, 0.045], c.sole ?? 0x2a1d1a, [0, -0.012, -0.045]));                  // the low heel
  yield;
  const up = sculpt((x, y, z) => {
    const zz = z * 0.105 + 0.045, w = 0.041 * (1 - 0.18 * sstep(0.06, 0.15, zz));
    const yy = Math.max(0, 0.02 + y * (0.034 - 0.012 * sstep(0.0, 0.14, zz)));
    return [x * w, yy + 0.001, zz];
  }, 28, 16, (x, y, z) => [z * 10, y * 10]);
  paint(up, shoe);
  paintFn(up, (x, y, z, col) => { if (z > 0.11) mixTo(col, shoe2, 0.6); });
  p.push(up);
  yield;
  // the opening: her instep in tights
  p.push(ell([0.034, 0.022, 0.05], c.legs ?? c.bottom, [0, 0.045, 0.012], [0.25, 0, 0], 14));
  p.push(torus(0.034, 0.004, shoe2, { pos: [0, 0.046, -0.002], rot: [Math.PI / 2 + 0.3, 0, 0], scale: [1.05, 1.5, 1], seg: 6, tseg: 22 }));
  // the strap over the instep, the buckle
  p.push(strand([[-0.038, 0.03, 0.035], [0, 0.064, 0.04], [0.038, 0.03, 0.035]], shoe2, { w: [0.01, 0.01], th: [0.003, 0.003], seg: 8, radial: 6, up: [0, 1, 0.2] }));
  p.push(torus(0.0055, 0.0014, c.accent2 ?? 0xf0c35a, { pos: [sx * 0.036, 0.04, 0.036], rot: [0, Math.PI / 2, 0], seg: 4, tseg: 12, scale: [1, 1.3, 1] }));
  p.push(ell([0.012, 0.006, 0.02], 0xffffff, [sx * 0.012, 0.045, 0.12], [0.3, 0, 0], 8));       // a shine on the toe
  for (const g of p) { g.rotateY(rotY); g.translate(fx, gy, fz); }
  return p;
}

/**
 * Build a stylized person.
 * spec: { pose:'stand'|'sit', seatHeight, scale, colors:{skin, hair, top, top2, bottom, shoes, accent, accent2, iris, ...},
 *         hair:'tousled'|'bob'|'cap', outfit:'sweater'|'cardigan'|'overalls', sleeves:'rolled'|'long',
 *         watch, earrings, lashes }
 */
export function createPerson(spec) { return runSync(createPersonSteps(spec)); }

/** createPerson as a generator: yields between the pieces (legs, torso, face, hair, arms) so a scene can build over frames. */
export function* createPersonSteps(spec) {
  const c = spec.colors;
  for (const k of ['skin', 'skin2', 'skin3', 'lips', 'nail']) if (c[k] != null) SKINS.add(c[k]);
  const owner = { geos: [] };
  const material = spec.material ?? makeSoftMaterial();
  const ownsMaterial = !spec.material;
  const root = new THREE.Group();
  root.name = spec.name ?? 'person';
  root.scale.setScalar(spec.scale ?? 1);

  const sitting = spec.pose === 'sit';
  const hips = new THREE.Group();
  const hipsY = sitting ? 0.09 : 0.92;
  hips.position.set(0, hipsY, sitting ? -0.06 : 0);
  root.add(hips);

  // ---- lower body
  const lower = [];
  const cloth = (g, w = 0.55, ru = 3, rv = 4) => detail(g, D.WEAVE, w, ru, rv);
  if (!sitting) {
    lower.push(cloth(ell([0.145, 0.1, 0.1], c.bottom, [0, -0.02, 0])));
    for (const sx of [1, -1]) {
      // trouser legs: a soft taper from the seat to the knee, straight to the hem
      lower.push(cloth(plimb([sx * 0.08, -0.02, 0], [sx * 0.089, -0.45, 0.016], [[0, 0.086], [0.35, 0.082], [0.8, 0.07], [1, 0.067]], c.bottom, 16)));
      lower.push(cloth(plimb([sx * 0.089, -0.45, 0.016], [sx * 0.095, -0.8, 0], [[0, 0.067], [0.5, 0.064], [1, 0.066]], c.bottom, 16)));
      lower.push(ell([0.072, 0.028, 0.072], c.bottom, [sx * 0.089, -0.45, 0.016], null, 14));
      // pressed front crease, side seam, a soft fold behind the knee, a turned-up hem
      lower.push(limb([sx * 0.085, -0.12, 0.081], [sx * 0.09, -0.43, 0.09], 0.005, c.bottom2 ?? c.bottom, 5));
      lower.push(limb([sx * 0.091, -0.48, 0.078], [sx * 0.095, -0.77, 0.064], 0.0045, c.bottom2 ?? c.bottom, 5));
      lower.push(limb([sx * 0.165, -0.08, 0.0], [sx * 0.157, -0.44, 0.012], 0.0022, c.bottom3 ?? c.bottom, 4));
      lower.push(limb([sx * 0.157, -0.47, 0.012], [sx * 0.16, -0.78, 0.0], 0.0022, c.bottom3 ?? c.bottom, 4));
      // a slant pocket at the hip, its stitching
      lower.push(strand([[sx * 0.1, -0.01, 0.087], [sx * 0.135, -0.06, 0.07], [sx * 0.152, -0.1, 0.045]], c.bottom3 ?? c.bottom, { w: [0.004, 0.004], th: [0.002, 0.002], seg: 6, radial: 4, up: [sx, 0, 1] }));

      lower.push(cloth(torus(0.066, 0.011, c.bottom, { pos: [sx * 0.095, -0.79, 0], rot: [Math.PI / 2, 0, 0], tseg: 20 }), 0.5, 12, 1));
      yield;
      // a glimpse of sock, then the sneaker
      lower.push(detail(limb([sx * 0.095, -0.81, 0], [sx * 0.098, -0.845, 0.005], 0.046, c.socks ?? c.shoes, 12), D.KNIT, 0.7, 6, 1));
      lower.push(...sneaker(sx, sx * 0.1, -0.92 + 0.026, -0.005, c));
      yield;
    }
  } else {
    const drop = -(spec.seatHeight ?? 0.45) - 0.09; // hips to ground
    lower.push(cloth(ell([0.165, 0.11, 0.13], c.bottom, [0, 0.02, -0.01])));
    // the skirt: one cloth lying over both thighs, dipping between them, spilling to the seat at
    // the sides and turning down over the knees, its pleats opening toward the hem
    const skirt = new THREE.PlaneGeometry(1, 1, 56, 26);
    {
      const p = skirt.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const u = p.getX(i) * 2, v = 0.5 - p.getY(i);        // -1..1 across, 0 waist .. 1 hem
        const over = sstep(0.72, 0.86, v), down = Math.max(0, v - 0.8) / 0.2;
        const W = 0.165 + 0.05 * sstep(0, 0.6, v) + 0.012 * down;
        const au = Math.abs(u), x = W * Math.sign(u) * (au < 0.72 ? au / 0.72 * 0.93 : 0.93 + 0.07 * Math.sin((au - 0.72) / 0.28 * Math.PI / 2));
        const legs = Math.exp(-(((Math.abs(x) - 0.095) / 0.06) ** 2));
        const top = 0.076 + 0.036 * legs + 0.03 * sstep(0.25, 0, v);
        const pleat = Math.cos((u * 0.5 + 0.5) * Math.PI * 2 * 15 + Math.sin(v * 5) * 0.5) * (0.0012 + 0.005 * sstep(0.35, 1, v)) * (1 - 0.8 * sstep(0.55, 0.95, au));
        const fall = sstep(0.62, 1, au) ** 1.4 * (top + 0.083);   // the sides reach the seat
        const y = (top - fall) + pleat * (1 - over) - down * (0.075 + 0.012 * Math.cos(u * 9)) * (1 - 0.85 * sstep(0.5, 1, au));
        const z = -0.1 + 0.6 * Math.min(v, 0.8) / 0.8 + 0.02 * over + pleat * over + 0.012 * Math.sin(down * 2.2) - 0.03 * (1 - legs) * over;
        p.setXYZ(i, x, Math.max(y, -0.086), z);
      }
      skirt.computeVertexNormals();
      const uv = skirt.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 6, uv.getY(i) * 7);
    }
    paint(skirt, c.bottom);
    paintFn(skirt, (x, y, z, col) => {
      const k = Math.cos((x / 0.43 + 0.5) * Math.PI * 2 * 15) * sstep(0.1, 0.45, z);
      col.multiplyScalar((0.93 + 0.09 * k) * (1 - 0.4 * sstep(0.02, -0.08, y) * sstep(0.44, 0.4, z)) * (1 - 0.15 * sstep(0.03, 0, Math.abs(x)) * sstep(0.1, 0.3, z)));
    });
    lower.push(detail(skirt, D.WEAVE, 0.7, 1, 1));
    yield;
    for (const sx of [1, -1]) {
      const knee = [sx * 0.098, 0.03, 0.43];
      const ankle = [sx * 0.085, drop + 0.075, 0.5];
      lower.push(limb([sx * 0.09, 0.0, 0.05], knee, 0.066, c.legs ?? c.bottom));
      lower.push(ell([0.058, 0.055, 0.06], c.legs ?? c.bottom, knee, null, 14));
      // shins in tights: a calf, a slim ankle
      yield;
      lower.push(shadeAlong(plimb(knee, ankle, [[0, 0.053], [0.25, 0.056], [0.55, 0.045], [0.85, 0.032], [1, 0.031]], c.legs ?? c.bottom, 16), 'y', 0.03, drop + 0.09, 1.08, 0.92));
      yield;
      lower.push(...(yield* maryJane(sx, sx * 0.08, drop + 0.018, 0.5, -sx * 0.18, c)));
      yield;
    }
  }
  yield;
  const lowerMesh = makeMesh(lower, material, owner);
  yield;
  hips.add(lowerMesh);

  // ---- torso
  const chest = new THREE.Group();
  chest.position.set(0, 0.04, 0);
  hips.add(chest);
  const torsoParts = [];
  const knit = (g, ru, rv, w = 0.9) => detail(g, D.KNIT, w, ru, rv);
  // half width and half depth by height: the shoulders slope from the neck and round over
  // the joints, so the sleeves grow out of the body instead of being pinned to it
  const torsoProfile = spec.outfit === 'cardigan'
    ? [[-0.02, 0.17, 0.12], [0.05, 0.176, 0.13], [0.16, 0.162, 0.122], [0.27, 0.18, 0.137], [0.34, 0.198, 0.133], [0.385, 0.206, 0.124], [0.415, 0.198, 0.112], [0.438, 0.172, 0.096], [0.458, 0.126, 0.08], [0.478, 0.08, 0.066], [0.495, 0.055, 0.052]]
    : [[-0.1, 0.165, 0.116], [-0.03, 0.178, 0.127], [0.08, 0.173, 0.12], [0.2, 0.182, 0.128], [0.29, 0.2, 0.138], [0.35, 0.216, 0.139], [0.395, 0.224, 0.133], [0.425, 0.214, 0.12], [0.447, 0.184, 0.103], [0.465, 0.137, 0.085], [0.482, 0.088, 0.071], [0.497, 0.06, 0.056]];
  const TN = 2.35;   // how square the chest is (2 = an ellipse)
  const torsoAt = (y) => {
    const P = torsoProfile;
    let i = 0;
    while (i < P.length - 2 && P[i + 1][0] <= y) i++;
    const a = P[Math.max(0, i - 1)], b = P[i], d = P[i + 1], e = P[Math.min(P.length - 1, i + 2)];
    const t = THREE.MathUtils.clamp((y - b[0]) / (d[0] - b[0]), 0, 1), h = d[0] - b[0];
    // cubic through the rows
    return [1, 2].map((k) => {
      const m0 = (d[k] - a[k]) / Math.max(1e-6, d[0] - a[0]) * h, m1 = (e[k] - b[k]) / Math.max(1e-6, e[0] - b[0]) * h;
      const t2 = t * t, t3 = t2 * t;
      return (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * d[k] + (t3 - t2) * m1;
    });
  };
  /** The torso's front surface depth at (x, y), for details laid on it (the back mirrors it). */
  const torsoZ = (x, y) => {
    const [X, Z] = torsoAt(y);
    return Z * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) / X), TN)), 1 / TN);
  };
  /** How the cloth hangs: it bunches over the hem, pulls from the armpits, dips along the spine. */
  const drape = (x, y, z, y0) => {
    const a = Math.atan2(x, z), ax = Math.abs(x);
    let d = 0.0042 * Math.sin((y - y0) * 92 + Math.sin(a * 2.0) * 2.2 + a) * Math.exp(-(((y - y0 - 0.05) / 0.055) ** 2));
    d += 0.0045 * Math.sin(ax * 62 - y * 34 + (z > 0 ? 0.6 : 2.4)) * Math.exp(-(((y - 0.27) / 0.075) ** 2) - (((ax - 0.13) / 0.05) ** 2));
    if (z < 0) d -= 0.006 * Math.exp(-((x / 0.022) ** 2)) * sstep(0.02, 0.14, y) * sstep(0.44, 0.34, y);
    if (z < 0) d += 0.006 * Math.exp(-(((ax - 0.085) / 0.05) ** 2) - (((y - 0.31) / 0.08) ** 2));   // shoulder blades
    return d;
  };
  const y0T = torsoProfile[0][0], y1T = torsoProfile[torsoProfile.length - 1][0];
  const torso = new THREE.CylinderGeometry(1, 1, 1, 56, 34, true);
  {
    const p = torso.attributes.position, uv = torso.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const a = uv.getX(i) * Math.PI * 2 + Math.PI, v = uv.getY(i);   // the seam at the front, under the cables
      const y = y0T + (y1T - y0T) * v, [X, Z] = torsoAt(y);
      const s = Math.sin(a), k = Math.cos(a);
      let x = X * Math.sign(s) * Math.abs(s) ** (2 / TN), z = Z * Math.sign(k) * Math.abs(k) ** (2 / TN);
      const l = Math.hypot(x, z) || 1, d = drape(x, y, z, y0T);
      x += (x / l) * d; z += (z / l) * d;
      p.setXYZ(i, x, y, z);
      uv.setXY(i, uv.getX(i), v);
    }
    torso.computeVertexNormals();
    // one surface across the seam
    const n = torso.attributes.normal;
    for (let j = 0; j <= 34; j++) {
      const A = j * 57, B = A + 56;
      const nx = n.getX(A) + n.getX(B), ny = n.getY(A) + n.getY(B), nz = n.getZ(A) + n.getZ(B), l = Math.hypot(nx, ny, nz) || 1;
      n.setXYZ(A, nx / l, ny / l, nz / l); n.setXYZ(B, nx / l, ny / l, nz / l);
    }
  }
  paint(torso, c.top);
  paintFn(torso, (x, y, z, col) => {
    // folds and the armpits hold a little shade
    const d = drape(x, y, z, y0T);
    col.multiplyScalar((0.95 + Math.max(-0.12, Math.min(0.06, d * 16))) * (1 - 0.35 * sstep(0.135, 0.19, Math.abs(x)) * sstep(0.4, 0.33, y) * sstep(0.12, 0.26, y)));
  });
  torsoParts.push(spec.outfit === 'overalls' ? detail(torso, D.WEAVE, 0.5, 9, 6) : knit(torso, 7, 5, 0.9));
  // the neck: it widens into the shoulders below and into the skull above
  const neck = plimb([0, 0.42, -0.012], [0, 0.548, -0.004], [[0, 0.078], [0.27, 0.066], [0.55, 0.0555], [0.85, 0.05], [1, 0.042]], c.skin, 24);
  paintFn(neck, (x, y, z, col) => { col.multiplyScalar(1 - 0.32 * sstep(0.515, 0.47, y)); });
  torsoParts.push(neck);
  yield;
  if (spec.outfit === 'sweater') {
    // ribbed hem and crew neck, a shirt collar (button-down) peeking out
    torsoParts.push(ribbed([[0.148, -0.128], [0.158, -0.122], [0.163, -0.1], [0.166, -0.075], [0.162, -0.055]], c.top3 ?? c.top, 46, 0.0022, { sx: 1.03, sz: 0.735 }));
    // a shirt collar standing a finger's width above the sweater's neck, turned down over it
    torsoParts.push(detail(lathe([[0.0775, 0.484], [0.0735, 0.5], [0.0685, 0.513], [0.0655, 0.5155], [0.063, 0.512], [0.0615, 0.47]], c.top2, { seg: 32, sz: 0.95, rot: [0.13, 0, 0], pos: [0, 0.0, -0.052] }), D.WEAVE, 0.6, 8, 1));
    torsoParts.push(ribbed([[0.097, 0.462], [0.0955, 0.476], [0.0895, 0.4885], [0.0825, 0.4925], [0.077, 0.488], [0.075, 0.47]], c.top3 ?? c.top, 34, 0.0016, { sx: 1.0, sz: 0.86, rot: [0.13, 0, 0], pos: [0, 0.0, -0.055] }));
    for (const sx of [1, -1]) {
      // collar points, each with its button
      torsoParts.push(strand([[sx * 0.018, 0.503, 0.07], [sx * 0.04, 0.494, 0.077], [sx * 0.056, 0.478, 0.078]], c.top2, { w: [0.03, 0.012], th: [0.004, 0.003], seg: 6, radial: 6, up: [0, 0.3, 1] }));
      torsoParts.push(ell([0.0042, 0.0042, 0.0028], 0xf4efe6, [sx * 0.05, 0.484, 0.081]));
      // raglan seams from the collar to the underarm
      torsoParts.push(strand([[sx * 0.07, 0.465, 0.055], [sx * 0.125, 0.4, torsoZ(0.125, 0.4) * 0.92], [sx * 0.17, 0.32, torsoZ(0.17, 0.32) * 0.8]], c.top3 ?? c.top, { w: [0.006, 0.006], th: [0.003, 0.003], seg: 8, radial: 4, up: [sx * 0.5, 0.5, 1] }));
    }
    torsoParts.push(ell([0.006, 0.006, 0.004], 0xf4efe6, [0, 0.47, 0.084]));                    // top shirt button
    // two cables down the front (a rope of twists), seed stitch between
    // (the same down the back, where the title shot finds him)
    for (const sz of [1, -1]) {
      for (const cx of sz > 0 ? [0.05, -0.05] : [0.088, 0, -0.088]) {
        const top = sz > 0 ? 0.41 : 0.447 - Math.abs(cx) * 0.1;
        const surf = (x, y, lift) => {
          const z = torsoZ(x, y) * sz, l = Math.hypot(x, z) || 1, d = drape(x, y, z, y0T) + lift;
          return [x + (x / l) * d, y, z + (z / l) * d];
        };
        // two ropes of stitches crossing over and under each other
        for (const ph of [0, Math.PI]) {
          const pts = [];
          for (let y = -0.052; y <= top; y += 0.0094) {
            const a = (y / 0.075) * Math.PI * 2 + ph;
            pts.push(surf(cx + Math.sin(a) * 0.0088, y, 0.0016 + 0.0026 * Math.cos(a)));
          }
          torsoParts.push(knit(strand(pts, c.top, { w: [0.0125, 0.0125], th: [0.0085, 0.0085], seg: 72, radial: 7, up: [cx * 6, 0.1, sz], soft: 0.3 }), 1, 7, 0.8));
          yield;
        }
        for (const dx of [-0.0215, 0.0215]) {
          const pts = [];
          for (let y = -0.052; y <= top; y += 0.03) pts.push(surf(cx + dx, y, 0.0008));
          torsoParts.push(knit(strand(pts, c.top, { w: [0.007, 0.007], th: [0.003, 0.003], seg: 26, radial: 6, up: [cx * 6, 0, sz], soft: 2 }), 1, 8, 0.7));
        }
      }
    }
    // raglan seams over the back of the shoulders
    for (const sx of [1, -1]) {
      const pts = [[0.088, 0.468], [0.118, 0.442], [0.15, 0.4], [0.175, 0.345]].map(([x, y]) => [sx * x, y, -torsoZ(x, y) - 0.0005]);
      torsoParts.push(knit(strand(pts, c.top3 ?? c.top, { w: [0.009, 0.009], th: [0.0018, 0.0018], seg: 12, radial: 6, up: [sx * 0.5, 0.6, -1], soft: 3 }), 1, 6, 0.7));
    }
  } else if (spec.outfit === 'cardigan') {
    // ribbed hem; button band with the opening and five pearl buttons; patch pockets
    torsoParts.push(knit(torus(0.153, 0.02, c.top, { pos: [0, 0.0, 0], rot: [Math.PI / 2, 0, 0], scale: [1.14, 0.8, 1], tseg: 40 }), 44, 1, 1));
    const band = [];
    for (let y = -0.01; y <= 0.43; y += 0.04) band.push([0.004, y, torsoZ(0.004, y) + 0.004]);
    torsoParts.push(knit(strand(band, c.top, { w: [0.04, 0.03], th: [0.008, 0.008], seg: 18, radial: 6, up: [0, 0, 1] }), 1, 10));
    torsoParts.push(strand(band.map(([x, y, z]) => [x + 0.001, y, z + 0.004]), c.top3 ?? 0x8a4f55, { w: [0.0024, 0.0024], th: [0.0015, 0.0015], seg: 18, radial: 4, up: [0, 0, 1] }));
    for (let i = 0; i < 5; i++) {
      const y = 0.025 + i * 0.075, z = torsoZ(0.004, y) + 0.01;
      torsoParts.push(ell([0.0095, 0.0095, 0.005], c.top2, [0.004, y, z], null, 14));
      for (const [dx, dy] of [[-0.003, 0.003], [0.003, 0.003], [-0.003, -0.003], [0.003, -0.003]]) torsoParts.push(ell([0.0013, 0.0013, 0.001], c.top3 ?? 0x8a4f55, [0.004 + dx, y + dy, z + 0.004]));
    }
    for (const sx of [1, -1]) {
      const px = sx * 0.09, py = 0.075, pz = torsoZ(px, py);
      torsoParts.push(knit(box([0.075, 0.07, 0.012], c.top, [px, py, pz], [0, sx * 0.42, 0]), 3, 3));
      torsoParts.push(knit(box([0.077, 0.012, 0.014], c.top3 ?? c.top, [px, py + 0.035, pz + 0.001], [0, sx * 0.42, 0]), 6, 1, 1));
      // soft folds where the arms rest
      torsoParts.push(ell([0.007, 0.07, 0.01], c.top3 ?? c.top, [sx * 0.125, 0.23, 0.098], [0, 0, sx * 0.5]));
    }
    yield;
    // scarf: a snug knitted wrap low on the neck, knotted at her left collarbone,
    // two tails over the cardigan (one tucked), cream stripes, a fringe
    const sc = c.accent, sc2 = c.accent3 ?? 0xf6e3b4;
    // two loops round the neck, each tilted (low at the front, high behind), soft and uneven
    const loop = (r, y0, tilt, ph, w, th) => {
      const pts = [];
      for (let i = 0; i <= 28; i++) {
        const a = (i / 28) * Math.PI * 2 + ph;
        pts.push([Math.sin(a) * r * 1.12, y0 - tilt * Math.cos(a) + 0.004 * Math.sin(a * 3 + ph), Math.cos(a) * r + 0.006]);
      }
      return knit(strand(pts, sc, { w: [w, w], th: [th, th], seg: 56, radial: 10, up: [0, 1, 0], prof: (t) => 1 + 0.12 * Math.sin(t * Math.PI * 6 + ph) }), 2, 22, 1);
    };
    torsoParts.push(loop(0.07, 0.458, 0.014, 0.9, 0.046, 0.032));
    torsoParts.push(loop(0.078, 0.478, -0.006, 2.4, 0.038, 0.028));
    torsoParts.push(knit(ell([0.026, 0.024, 0.02], sc, [0.06, 0.43, 0.09], [0.2, 0.5, 0.3], 14), 2, 2));      // the knot
    const tail = (pts, w) => {
      const g = knit(strand(pts, sc, { w: [w, w * 0.95], th: [0.01, 0.009], seg: 16, radial: 8, up: [0, 0, 1], prof: (t) => 1 + 0.05 * Math.sin(t * 9) }), 2, 6);
      return paintFn(g, (x, y, z, col) => { const k = (pts[0][1] - y) / 0.03; if (k > 2 && Math.abs(k % 3.2 - 2.2) < 0.4) mixTo(col, sc2, 1); });
    };
    const t1 = [[0.062, 0.425, 0.104], [0.072, 0.37, torsoZ(0.072, 0.37) + 0.012], [0.078, 0.3, torsoZ(0.078, 0.3) + 0.014], [0.082, 0.235, torsoZ(0.082, 0.235) + 0.015]];
    const t2 = [[0.056, 0.425, 0.1], [0.04, 0.39, torsoZ(0.04, 0.39) + 0.02], [0.03, 0.33, torsoZ(0.03, 0.33) + 0.02], [0.032, 0.28, torsoZ(0.032, 0.28) + 0.019]];
    torsoParts.push(tail(t1, 0.05), tail(t2, 0.044));
    for (const [pts, w] of [[t1, 0.05], [t2, 0.044]]) {
      const [x, y, z] = pts[pts.length - 1];
      for (let i = 0; i < 7; i++) {
        const fx = x + (i / 6 - 0.5) * w * 0.9;
        torsoParts.push(strand([[fx, y + 0.004, z], [fx + 0.001, y - 0.013, z + 0.002], [fx - 0.001 + (i % 2) * 0.002, y - 0.024 - (i % 3) * 0.003, z + 0.001]], sc, { w: [0.004, 0.0025], th: [0.003, 0.002], seg: 4, radial: 4, up: [0, 0, 1] }));
      }
    }
  } else if (spec.outfit === 'overalls') {
    const ov = (g) => detail(g, D.WEAVE, 0.6, 3, 3);
    torsoParts.push(ov(box([0.2, 0.2, 0.04], c.bottom, [0, 0.15, 0.115])));
    for (const sx of [1, -1]) {
      torsoParts.push(ov(limb([sx * 0.08, 0.24, 0.125], [sx * 0.1, 0.43, 0.06], 0.014, c.bottom)));
      torsoParts.push(ov(limb([sx * 0.085, 0.24, -0.11], [sx * 0.1, 0.43, -0.05], 0.014, c.bottom)));
      torsoParts.push(ell([0.011, 0.011, 0.006], 0xd8c08a, [sx * 0.08, 0.235, 0.14]));            // brass buttons
      torsoParts.push(torus(0.011, 0.002, 0xb89a60, { pos: [sx * 0.08, 0.235, 0.143], seg: 4, tseg: 12 }));
    }
    torsoParts.push(ov(box([0.07, 0.06, 0.02], c.bottom, [0.05, 0.22, 0.138])));
    torsoParts.push(limb([0.017, 0.25, 0.149], [0.083, 0.25, 0.149], 0.0018, 0xe0b85a, 4));         // pocket stitching
    torsoParts.push(limb([0.017, 0.193, 0.149], [0.083, 0.193, 0.149], 0.0018, 0xe0b85a, 4));
    torsoParts.push(limb([0.02, 0.23, 0.15], [0.02, 0.27, 0.15], 0.004, 0xe6e9ec, 4));              // a pencil
    torsoParts.push(ov(torus(0.15, 0.03, c.bottom, { pos: [0, 0.03, 0], rot: [Math.PI / 2, 0, 0], scale: [1.15, 0.8, 1] })));
    // the shirt's open collar
    for (const sx of [1, -1]) torsoParts.push(strand([[sx * 0.02, 0.5, 0.06], [sx * 0.045, 0.488, 0.074], [sx * 0.06, 0.47, 0.072]], c.top2 ?? c.top, { w: [0.032, 0.014], th: [0.004, 0.003], seg: 6, radial: 6, up: [0, 0.3, 1] }));
  }
  yield;
  const torsoMesh = makeMesh(torsoParts, material, owner);
  yield;
  chest.add(torsoMesh);

  // ---- head
  const head = new THREE.Group();
  head.position.set(0, NECK_Y, 0);
  head.scale.setScalar(HEAD_SCALE);
  head.rotation.order = 'YXZ';
  chest.add(head);
  const hp = [yield* headSkin(c, spec)];
  // the top of the neck belongs to the head: it turns with the skull and slides in the collar
  const nape = plimb(NAPE.a, NAPE.b, NAPE.prof, c.skin, 28);
  paintFn(nape, (x, y, z, col) => {
    if (spec.hair === 'tousled') mixTo(col, c.hair3 ?? c.hair, 0.8 * sstep(-0.012, 0.045, y + 0.006 * Math.sin(x * 160)) * sstep(0.01, -0.03, z));
    if (z > 0) col.multiplyScalar(1 - 0.2 * sstep(-0.03, 0.03, y));
  });
  hp.push(nape);
  yield;
  let eyeBits = null;
  if (spec.face !== false) {
    eyeBits = eyeParts(c, spec);
    hp.push(...eyeBits.stat);
    yield;
    hp.push(...(yield* faceParts(c, spec)));
  }
  yield;
  const H = spec.hair === 'bob' ? (yield* bobHair(c)) : spec.hair === 'cap' ? capHair(c) : spec.hair === 'tousled' ? tousledHair(c) : { hp: [], sway: [], swayPivot: [0, 0.2, 0] };
  yield;
  const headMesh = makeMesh(hp, material, owner);
  yield;
  const hairMesh = H.hp.length ? makeMesh(H.hp, material, owner) : null;
  yield;
  head.add(headMesh);
  if (hairMesh) head.add(hairMesh);
  const sway = H.sway, swayPivot = H.swayPivot;
  const hairSway = new THREE.Group();
  hairSway.position.fromArray(swayPivot);
  head.add(hairSway);
  if (sway.length) hairSway.add(makeMesh(shift(sway, -swayPivot[0], -swayPivot[1], -swayPivot[2]), material, owner));
  yield;
  // lids: upper (blinks, sleepy, smiling) and lower (the smile's squint), turning about the eyes
  const eyes = new THREE.Group();
  const lowerLids = new THREE.Group();
  if (eyeBits) {
    eyes.position.fromArray(eyeBits.centre);
    lowerLids.position.fromArray(eyeBits.centre);
    eyes.add(makeMesh(eyeBits.upper, material, owner));
    lowerLids.add(makeMesh(eyeBits.lower, material, owner));
  } else eyes.position.y = EYE_Y;
  head.add(eyes, lowerLids);
  yield;

  // ---- arms
  function buildArm(sx) {
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * SHOULDER_X, SHOULDER_Y, 0);
    chest.add(shoulder);
    const sleeveKnit = spec.outfit === 'overalls' ? 0 : 0.85;
    const sleeve = (g, ru, rv) => (sleeveKnit ? knit(g, ru, rv, sleeveKnit) : detail(g, D.WEAVE, 0.5, ru, rv));
    const K = spec.outfit === 'cardigan' ? 0.9 : 1;
    const upper = [
      sleeve(ell([0.041 * K, 0.041 * K, 0.041 * K], c.top, [0, -0.002, 0], null, 22), 3, 1.5),          // inside the shoulder, whichever way the arm turns
      // deltoid, a soft taper, the cloth gathering in folds toward the elbow
      sleeve(folded(plimb([0, 0, 0], [0, -L1, 0], along(22, (t) => K * (0.045 + 0.0115 * sstep(0, 0.2, t) - 0.0125 * sstep(0.25, 1, t))), c.top, 22), sx, -L1, 0.0036), 3, 4),
    ];
    if (spec.elbowPatch) {
      upper.push(detail(ell([0.026, 0.04, 0.012], spec.elbowPatch, [0, -L1 + 0.035, -0.043]), D.FUR, 0.35, 2, 2));
      for (let i = 0; i < 10; i++) {   // its blanket stitch
        const a = (i / 10) * Math.PI * 2;
        upper.push(ell([0.0016, 0.0035, 0.0016], c.top2 ?? 0xffffff, [Math.sin(a) * 0.025, -L1 + 0.035 + Math.cos(a) * 0.039, -0.052], [0, 0, -a], 6));
      }
    }
    const elbow = new THREE.Group();
    elbow.position.set(0, -L1, 0);
    shoulder.add(elbow);
    const fore = [];
    fore.push(sleeve(ell([0.045 * K, 0.045 * K, 0.045 * K], c.top, [0, 0, 0], null, 18), 3, 1.5));
    if (spec.sleeves === 'rolled') {
      fore.push(sleeve(folded(plimb([0, 0, 0], [0, -0.065, 0], along(8, () => 0.0445), c.top, 22), sx, 0, 0.003), 3, 1));
      // the cuff pushed up: a soft, uneven roll
      fore.push(sleeve(folded(torus(0.041, 0.0115, c.top, { pos: [0, -0.066, 0.001], rot: [Math.PI / 2 + 0.08, 0, 0], tseg: 28 }), sx, 0, 0.004), 10, 1));
      fore.push(sleeve(folded(torus(0.0385, 0.009, c.top3 ?? c.top, { pos: [0, -0.083, 0.001], rot: [Math.PI / 2 - 0.06, 0, 0], tseg: 28 }), sx, 0, 0.003), 10, 1));
      fore.push(plimb([0, -0.06, 0], [0, -0.218, 0.002], [[0, 0.036], [0.2, 0.0375], [0.45, 0.035], [0.75, 0.0285], [1, 0.0255]], c.skin, 18));
    } else {
      fore.push(sleeve(folded(plimb([0, 0, 0], [0, -0.185, 0], along(16, (t) => K * 0.0445 - 0.006 * t + 0.004 * Math.exp(-(((t - 0.85) / 0.12) ** 2))), c.top, 22), sx, 0, 0.0034), 3, 3));
      fore.push(ribbed([[0.0325, -0.222], [0.0345, -0.219], [0.0345, -0.198], [0.036, -0.18], [0.0335, -0.17]], c.top3 ?? c.top, 22, 0.0012, { seg: 88 }));
      fore.push(plimb([0, -0.19, 0], [0, -0.228, 0.002], [[0, 0.028], [1, 0.0255]], c.skin, 14));
    }
    if (spec.watch && sx === 1) {
      // on his left wrist: a leather strap with a buckle hole, a brass case, a cream dial with hands and ticks
      const wy = -0.198;
      fore.push(torus(0.03, 0.006, spec.watch.strap, { pos: [0, wy, 0.002], rot: [Math.PI / 2, 0, 0], scale: [1, 1.18, 1], tseg: 22 }));
      fore.push(cyl(0.0135, 0.0135, 0.007, spec.watch.case, { pos: [sx * 0.031, wy, 0.002], rot: [0, 0, Math.PI / 2], seg: 20 }));
      fore.push(cyl(0.0112, 0.0112, 0.002, spec.watch.dial, { pos: [sx * 0.0352, wy, 0.002], rot: [0, 0, Math.PI / 2], seg: 20 }));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        fore.push(box([0.0008, 0.0022, 0.0009], 0x6a5a48, [sx * 0.0365, wy + Math.cos(a) * 0.0088, 0.002 + Math.sin(a) * 0.0088], [a, 0, 0]));
      }
      fore.push(box([0.0012, 0.008, 0.0015], 0x2a2522, [sx * 0.0368, wy + 0.003, 0.002]));
      fore.push(box([0.0012, 0.0015, 0.006], 0x2a2522, [sx * 0.0368, wy, 0.004]));
      fore.push(ell([0.002, 0.0025, 0.002], spec.watch.case, [sx * 0.033, wy + 0.0148, 0.002]));  // crown
    }
    fore.push(...handParts(sx, c.skin, c.skin2 ?? c.skin, c.nail ?? 0xf4d2c4));
    if (spec.tool && sx === -1) fore.push(...spec.tool());
    shoulder.add(makeMesh(upper, material, owner));
    elbow.add(makeMesh(fore, material, owner));
    const hand = new THREE.Object3D();
    hand.position.set(0, -L2, 0.01);
    elbow.add(hand);
    return {
      shoulder, elbow, hand, side: sx,
      target: new THREE.Vector3(sx * 0.17, 0.0, 0.08),
      pole: new THREE.Vector3(sx * 0.6, -0.35, -0.7),
    };
  }
  const armL = buildArm(1);
  yield;
  const armR = buildArm(-1);
  yield;
  const arms = { L: armL, R: armR };

  // ---- runtime
  const pose = {
    lean: 0, twist: 0, sway: 0,             // chest rotation x / y / z (additive)
    headYaw: 0, headPitch: 0, headRoll: 0,  // additive head offsets
    breath: 1, shrug: 0,
    idle: 1,                                // weight shifts, gaze drift, blinks (0 = still)
    breeze: 0,                              // wind in the hair (0..1)
    lids: 0,                                // 0 open .. 1 closed (sleepy, reading)
    smile: 0,                               // 0..1: a warm squint (the lids meet the cheeks)
  };
  const look = { target: null, weight: 0 };
  const headState = { yaw: 0, pitch: 0, roll: 0 };
  let time = Math.random() * 10;
  let blinkIn = 1 + Math.random() * 2.5, blinkK = -1, doubleBlink = false, blinkAmt = 0;
  const hairS = { y: 0, z: 0, x: 0, vy: 0, vz: 0, vx: 0, prevYaw: 0, prevRoll: 0, prevPitch: 0, primed: false };

  const _S = new THREE.Vector3(), _E = new THREE.Vector3(), _H = new THREE.Vector3();
  const _dir = new THREE.Vector3(), _qInv = new THREE.Quaternion();
  const _neg = new THREE.Vector3(0, -1, 0);
  const _lt = new THREE.Vector3();

  function solveArm(arm) {
    arm.shoulder.position.y = SHOULDER_Y + pose.shrug;
    _S.copy(arm.shoulder.position);
    solveTwoBone(_S, arm.target, L1, L2, arm.pole, _E, _H);
    _dir.subVectors(_E, _S).normalize();
    arm.shoulder.quaternion.setFromUnitVectors(_neg, _dir);
    _dir.subVectors(_H, _E).normalize();
    _qInv.copy(arm.shoulder.quaternion).invert();
    _dir.applyQuaternion(_qInv);
    arm.elbow.quaternion.setFromUnitVectors(_neg, _dir);
  }

  function blink(dt) {
    blinkIn -= dt;
    if (blinkIn <= 0 && blinkK < 0) {
      blinkK = 0;
      doubleBlink = Math.random() < 0.2;
      blinkIn = 2.4 + Math.random() * 3.6;
    }
    if (blinkK < 0) { blinkAmt = 0; return; }
    blinkK += dt / 0.17;
    blinkAmt = blinkK >= 1 ? 0 : Math.sin(blinkK * Math.PI);
    if (blinkK >= 1) {
      blinkK = -1;
      if (doubleBlink) { doubleBlink = false; blinkIn = 0.12; }
    }
  }

  function lidPose() {
    const s = THREE.MathUtils.clamp(pose.smile, 0, 1);
    const rest = Math.min(1, Math.max(0, pose.lids) + s * 0.32);
    eyes.rotation.x = LID_CLOSE * (rest + (1 - rest) * blinkAmt);
    lowerLids.rotation.x = -0.42 * s;
  }

  function hairSpring(dt) {
    if (!sway.length) return;
    const h = Math.min(dt, 1 / 30);
    if (!hairS.primed || h <= 0) {
      hairS.prevYaw = headState.yaw; hairS.prevRoll = headState.roll; hairS.prevPitch = headState.pitch; hairS.primed = true;
      if (h <= 0) return;
    }
    const yawRate = (headState.yaw - hairS.prevYaw) / h;
    const rollRate = (headState.roll - hairS.prevRoll) / h;
    const pitchRate = (headState.pitch - hairS.prevPitch) / h;
    hairS.prevYaw = headState.yaw; hairS.prevRoll = headState.roll; hairS.prevPitch = headState.pitch;
    const bz = pose.breeze;
    const gust = bz * (0.55 + 0.3 * Math.sin(time * 0.9) + 0.15 * Math.sin(time * 2.3 + 1));
    const tY = THREE.MathUtils.clamp(-yawRate * 0.11, -0.3, 0.3) + gust * Math.sin(time * 3.1) * 0.05;
    const tZ = THREE.MathUtils.clamp(-rollRate * 0.12 - yawRate * 0.03, -0.25, 0.25) + gust * (Math.sin(time * 4.3) * 0.05 + 0.03);
    const tX = THREE.MathUtils.clamp(-pitchRate * 0.08, -0.2, 0.2) - gust * (0.05 + Math.sin(time * 5.7 + 2) * 0.04);
    const K = 90, C = 8;
    hairS.vy += (K * (tY - hairS.y) - C * hairS.vy) * h; hairS.y += hairS.vy * h;
    hairS.vz += (K * (tZ - hairS.z) - C * hairS.vz) * h; hairS.z += hairS.vz * h;
    hairS.vx += (K * (tX - hairS.x) - C * hairS.vx) * h; hairS.x += hairS.vx * h;
    hairSway.rotation.set(hairS.x, hairS.y, hairS.z);
  }

  function update(dt) {
    time += dt;
    const idle = pose.idle;
    // breathing: chest swells, shoulders lift a touch
    const b = Math.sin(time * 1.9) * pose.breath;
    chest.scale.set(1 + b * 0.006, 1 + b * 0.012, 1 + b * 0.01);
    // small weight shifts: the hips settle from one leg to the other, the chest counters
    const ws = (Math.sin(time * 0.29) * 0.7 + Math.sin(time * 0.71 + 1.3) * 0.3) * idle;
    if (!sitting) {
      hips.rotation.z = ws * 0.016;
      hips.position.x = ws * 0.006;
    }
    chest.rotation.set(pose.lean + b * 0.01, pose.twist + ws * 0.012, pose.sway - ws * (sitting ? -0.006 : 0.012), 'YXZ');

    // head look-at (in chest space) with soft damping, and a slowly drifting gaze
    let yaw = 0, pitch = 0;
    if (look.target && look.weight > 0) {
      root.updateMatrixWorld(true);
      _lt.copy(look.target);
      chest.worldToLocal(_lt);
      _lt.sub(head.position);
      yaw = THREE.MathUtils.clamp(Math.atan2(_lt.x, _lt.z), -1.1, 1.1) * look.weight;
      pitch = THREE.MathUtils.clamp(-Math.atan2(_lt.y - 0.1, Math.hypot(_lt.x, _lt.z)), -0.6, 0.75) * look.weight;
    }
    yaw += (Math.sin(time * 0.61) * 0.018 + Math.sin(time * 1.37 + 2) * 0.006) * idle;
    pitch += Math.sin(time * 0.47 + 1) * 0.012 * idle;
    const k = damp(6, dt);
    headState.yaw += (yaw + pose.headYaw - headState.yaw) * k;
    headState.pitch += (pitch + pose.headPitch - headState.pitch) * k;
    headState.roll += (pose.headRoll + Math.sin(time * 0.37) * 0.01 * idle - headState.roll) * k;
    head.rotation.set(headState.pitch - b * 0.012, headState.yaw, headState.roll, 'YXZ');

    if (idle > 0) blink(dt); else blinkAmt = 0;
    lidPose();
    hairSpring(dt);
    solveArm(arms.L);
    solveArm(arms.R);
  }

  /** World point -> chest space (for hand targets on world objects). */
  function toChest(worldPoint, out = new THREE.Vector3()) {
    root.updateMatrixWorld(true);
    return chest.worldToLocal(out.copy(worldPoint));
  }

  function dispose() {
    root.parent?.remove(root);
    for (const g of owner.geos) g.dispose();
    if (ownsMaterial) material.dispose();
  }

  update(0);
  return { root, hips, chest, head, hairSway, eyes, lowerLids, arms, pose, look, material, update, toChest, dispose };
}

// ------------------------------------------------------------------ the cast
export function createThrower() {
  const p = createPerson({
    name: 'thrower', pose: 'stand', scale: 0.98, hair: 'tousled', outfit: 'sweater', sleeves: 'rolled',
    watch: { strap: 0x6a4630, case: 0xc9a35c, dial: 0xf4ecda },
    elbowPatch: 0x8c6b52,
    colors: {
      skin: 0xe6bfa2, skin2: 0xdcae92, skin3: 0xcb947c, hair: 0x382b24, hair2: 0x51433a, hair3: 0x231b17,
      brow: 0x45301f, iris: 0x5a3c26, iris2: 0xa07a4a, lash: 0x4a3024, lips: 0xc27a6a, lipLine: 0x8e4a3e,
      top: 0xe9dcc4, top2: 0x8fa5bd, top3: 0xdccdb2,
      bottom: 0x3d4660, bottom2: 0x4d5775, bottom3: 0x343c54, socks: 0xd9a441,
      shoes: 0x7a5a44, shoes2: 0x5a4034, sole: 0xe6d8bd, laces: 0xeadfca, blush: 0xec9c8a,
    },
  });
  return p;
}

export function createHer(seatHeight = 0.45) { return runSync(createHerSteps(seatHeight)); }
export function* createHerSteps(seatHeight = 0.45) {
  return yield* createPersonSteps({
    name: 'her', pose: 'sit', seatHeight, scale: 0.95, hair: 'bob', outfit: 'cardigan', sleeves: 'long',
    earrings: true, lashes: true,
    colors: {
      skin: 0xf3c9ae, skin2: 0xebb498, skin3: 0xdca088, hair: 0x5f3324, hair2: 0x7b4a33, hair3: 0x3d2118,
      brow: 0x4e2e22, iris: 0x4f6a3e, iris2: 0xa8a050, lash: 0x2a1a18, lips: 0xbd6e6c, lipLine: 0x8a4a48,
      top: 0xc98480, top2: 0xf4ead8, top3: 0xc27a7c,
      bottom: 0x2f5e63, bottom2: 0x284f54, legs: 0x4a3550, shoes: 0x3b2a26, shoes2: 0x4e3832, sole: 0x221816,
      accent: 0xe7b54f, accent2: 0xf6e3b4, accent3: 0xf4ead8,
      blush: 0xf0968e, nail: 0xf2b8b4,
    },
  });
}

export function createCleaner(material) { return runSync(createCleanerSteps(material)); }
export function* createCleanerSteps(material) {
  return yield* createPersonSteps({
    name: 'windowCleaner', pose: 'stand', scale: 1.0, hair: 'cap', outfit: 'overalls', sleeves: 'rolled', material,
    colors: {
      skin: 0xd9a07c, skin2: 0xcb9070, skin3: 0xb87c5e, hair: 0x3a2c26, hair2: 0x5a463a, brow: 0x3a2c26,
      iris: 0x3e2a1e, iris2: 0x7a5636, lips: 0xb0705e, lipLine: 0x7a4436,
      top: 0xf2efe6, top2: 0xf2efe6, top3: 0xe2ddd0,
      bottom: 0x3f7f8c, bottom2: 0x4a8d9a, bottom3: 0x356c78, shoes: 0x3f3a36, shoes2: 0x2f2a28, sole: 0x4a4440, laces: 0xd8c9a8,
      socks: 0x9a3b32, accent: 0xd65a48, accent2: 0xf2efe6,
    },
    tool: () => [
      // squeegee: a wooden handle with a rubber grip, the brass channel and the blade
      limb([0, -0.24, 0.02], [0, -0.44, 0.02], 0.012, 0x8a6a4a),
      limb([0, -0.25, 0.02], [0, -0.31, 0.02], 0.0145, 0x2c2c30),
      box([0.05, 0.03, 0.03], 0xc9a35c, [0, -0.45, 0.02]),
      box([0.25, 0.026, 0.022], 0xc9a35c, [0, -0.462, 0.02]),
      box([0.25, 0.012, 0.012], 0x1f1f22, [0, -0.481, 0.02]),
    ],
  });
}

// ------------------------------------------------------------------ animals
/** A smooth body of revolution along +X: profile [[s, r], ...] (s along X), squashed by sy/sz; seam welded. */
function bodyLathe(profile, hex, { seg = 32, sy = 1, sz = 1, pos = [0, 0, 0], tilt = 0, warp = null } = {}) {
  // a smooth curve through the profile, so the outline has no corners
  const curve = new THREE.SplineCurve(profile.map(([s, r]) => new THREE.Vector2(r, s)));
  const pts = curve.getPoints((profile.length - 1) * 3);
  for (const q of pts) q.x = Math.max(q.x, 1e-4);
  const g = new THREE.LatheGeometry(pts, seg);
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g.rotateZ(-Math.PI / 2);
  g.scale(1, sy, sz);
  if (tilt) g.rotateZ(tilt);
  g.translate(pos[0], pos[1], pos[2]);
  if (warp) {
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const v = warp(p.getX(i), p.getY(i), p.getZ(i)); p.setXYZ(i, v[0], v[1], v[2]); }
  }
  const m = mergeVertices(g, 1e-6);
  g.dispose();
  m.computeVertexNormals();
  const q = m.attributes.position, uv = new Float32Array(q.count * 2);
  for (let i = 0; i < q.count; i++) { uv[i * 2] = Math.atan2(q.getZ(i), q.getY(i) - pos[1]) / Math.PI; uv[i * 2 + 1] = q.getX(i) * 4; }
  m.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return paint(m, hex);
}

/**
 * Pigeon (or, recoloured, a robin). Faces +X. A plump body with the
 * iridescent green-violet neck, layered wing feathers with the two black bars,
 * a banded tail fan, an orange eye in its pale ring, the white cere, and pink
 * scaly feet. {root, body, head, beakTip, wings}.
 */
export function createBird(material, owner, opts) { return runSync(createBirdSteps(material, owner, opts)); }
export function* createBirdSteps(material, owner, { robin = false } = {}) {
  const col = robin
    ? { body: 0x8a6d55, belly: 0xf0e2cf, breast: 0xe2874e, dark: 0x5e4a3c, neck: 0xd97a45, head: 0x8a6d55, beak: 0x2e2622, leg: 0x9a7466, legDark: 0x7a5a4e, mid: 0x7a5f4a, bar: null, eye: 0x1c1616, tail: 0x6a5240, tailTip: 0x4e3c30 }
    : { body: 0x737a8a, belly: 0x868c9a, breast: 0x6c677a, dark: 0x4c5160, neck: 0x4a5464, head: 0x5d6474, beak: 0x3a3236, leg: 0xe07a6e, legDark: 0xb85a52, mid: 0x8f95a3, bar: 0x24262f, eye: 0xe8862e, tail: 0x666c7b, tailTip: 0x24262f };
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const bp = [];
  const trunk = bodyLathe([[-0.175, 0], [-0.16, 0.035], [-0.12, 0.062], [-0.06, 0.085], [0.0, 0.094], [0.05, 0.092], [0.09, 0.075], [0.115, 0.048], [0.128, 0]], col.body,
    { seg: 36, sz: 0.86, pos: [0, 0.13, 0], tilt: 0.24 });
  paintFn(trunk, (x, y, z, c) => {
    mixTo(c, col.belly, sstep(0.12, 0.06, y) * 0.8);
    if (robin) mixTo(c, col.breast, sstep(0.0, 0.07, x) * sstep(0.07, 0.11, y) * sstep(0.21, 0.17, y));
    else mixTo(c, col.breast, sstep(0.02, 0.08, x) * sstep(0.08, 0.13, y) * 0.6);
    if (!robin) mixTo(c, col.neck, sstep(0.04, 0.09, x) * sstep(0.14, 0.18, y));
    mixTo(c, col.mid, sstep(-0.1, -0.15, x) * 0.6);   // the pale rump
    c.multiplyScalar(1 + 0.07 * Math.sin(x * 190 + Math.sin(z * 120) * 1.6) * Math.sin(z * 130 + y * 90)); // soft rows of breast feathers
  });
  detail(trunk, D.FUR, 0.85, 4, 1.6);
  if (!robin) detailFn(trunk, (x, y) => (x > 0.045 && y > 0.15 ? [0.85, D.IRID] : null));
  bp.push(trunk);
  yield;
  // the tail: a fan of feathers, the middle ones on top, a dark band at the tips
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.065;
    const f = featherGeo(0.105 - Math.abs(i) * 0.002, 0.028, 0.0035, col.tail, { tip: col.tailTip, tipFrom: 0.8, band: robin ? null : 0xb9bfcd, bandAt: [0.6, 0.72], curl: -0.02 });
    bp.push(orientX(detail(f, D.FUR, 0.3, 1, 1), [-Math.cos(a), -0.16, Math.sin(a)], [0, 1, 0], [-0.13, 0.118 + (5 - Math.abs(i)) * 0.0012, Math.sin(a) * 0.012]));
  }
  bp.push(detail(ell([0.05, 0.022, 0.04], col.belly, [-0.13, 0.095, 0], [0, 0, 0.25]), D.FUR, 0.5, 2, 1));   // under-tail coverts
  // legs: feathered tops, pink scaled shanks, three toes forward and one back, dark claws
  for (const sz of [1, -1]) {
    const z = sz * 0.03;
    bp.push(detail(ell([0.02, 0.016, 0.018], col.belly, [0.008, 0.066, z]), D.FUR, 0.6, 2, 1));
    bp.push(plimb([0.01, 0.06, z], [0.016, 0.012, z], [[0, 0.0058], [1, 0.005]], col.leg, 10));
    for (let i = 0; i < 4; i++) bp.push(torus(0.0056, 0.0012, col.legDark, { pos: [0.011 + i * 0.0014, 0.048 - i * 0.009, z], rot: [Math.PI / 2, 0, 0.12], seg: 4, tseg: 12 }));
    const F = [0.016, 0.009, z];
    for (const [a, len] of [[-0.5, 0.034], [0, 0.042], [0.5, 0.034], [Math.PI, 0.022]]) {
      const d = [Math.cos(a), -0.08, Math.sin(a) * sz];
      const mid = [F[0] + d[0] * len * 0.55, F[1] + 0.003, F[2] + d[2] * len * 0.55];
      const end = [F[0] + d[0] * len, 0.0035, F[2] + d[2] * len];
      bp.push(strand([F, mid, end], col.leg, { w: [0.0075, 0.005], th: [0.006, 0.0042], seg: 6, radial: 6, up: [0, 1, 0] }));
      bp.push(ell([0.0044, 0.0036, 0.0044], col.legDark, mid, null, 6));
      bp.push(strand([end, [end[0] + d[0] * 0.008, 0.002, end[2] + d[2] * 0.008]], 0x3a3236, { w: [0.0035, 0.0006], th: [0.003, 0.0005], seg: 3, radial: 4, up: [0, 1, 0] }));
    }
  }
  yield;
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.09, 0.19, 0);
  body.add(head);
  const neck = ell([0.054, 0.068, 0.056], col.neck, [-0.006, -0.01, 0], [0, 0, -0.3], 22);
  if (robin) { paintFn(neck, (x, y, z, c) => mixTo(c, col.breast, sstep(0.0, 0.03, x))); detail(neck, D.FUR, 0.45, 3, 2); } else detail(neck, D.IRID, 1, 3, 2);
  const skull = sculpt((x, y, z) => [0.03 + x * 0.048 * (1 + 0.06 * Math.max(0, x)), 0.056 + y * 0.045 - Math.max(0, x) * Math.max(0, y) * 0.006, z * 0.041], 28, 20);
  paint(skull, col.head);
  if (robin) paintFn(skull, (x, y, z, c) => mixTo(c, col.breast, sstep(0.045, 0.07, x) * sstep(0.075, 0.05, y)));
  const hpts = [neck, detail(skull, D.FUR, 0.3, 3, 2)];
  // the beak: upper mandible with a little hook, the lower, and (pigeon) the soft white cere
  hpts.push(strand([[0.068, 0.054, 0], [0.088, 0.05, 0], [0.104, 0.042, 0], [0.106, 0.037, 0]], col.beak, { w: [0.013, 0.003], th: [0.011, 0.003], seg: 8, radial: 8, up: [0, 1, 0] }));
  hpts.push(strand([[0.07, 0.045, 0], [0.098, 0.04, 0]], col.beak, { w: [0.01, 0.002], th: [0.005, 0.0016], seg: 5, radial: 6, up: [0, 1, 0] }));
  if (!robin) {
    for (const sz of [1, -1]) hpts.push(detail(ell([0.0085, 0.0042, 0.0045], 0xefebe6, [0.074, 0.0585, sz * 0.0034], [0, 0, -0.25], 10), D.FUR, 0.35, 1, 1));
  }
  for (const sz of [1, -1]) {
    const E = [0.054, 0.068, sz * 0.0322];
    const g = new THREE.Vector3(0.35, 0.05, sz).normalize();
    const qe = new THREE.Quaternion().setFromUnitVectors(_up, g);
    const ball = new THREE.SphereGeometry(0.0088, 18, 12);
    paint(ball, col.eye);
    if (!robin) paintFn(ball, (x, y, z, c) => { const k = new THREE.Vector3(x, y, z).normalize().dot(g); mixTo(c, 0xf0c050, sstep(0.75, 0.9, k) * 0.5); });
    ball.translate(...E);
    hpts.push(ball);
    const pup = new THREE.SphereGeometry(0.0089, 16, 4, 0, Math.PI * 2, 0, robin ? 0.85 : 0.5);
    paint(pup, 0x100b0a); pup.applyQuaternion(qe); pup.translate(...E);
    hpts.push(pup);
    const hl = g.clone().add(new THREE.Vector3(0.25, 0.35, 0)).normalize().multiplyScalar(0.009);
    hpts.push(ell([0.0019, 0.0019, 0.0008], 0xffffff, [E[0] + hl.x, E[1] + hl.y, E[2] + hl.z], null, 8));
    // the eye ring (a pigeon's pale orbital skin; a robin's faint buff ring)
    const ring = new THREE.TorusGeometry(0.0094, robin ? 0.0012 : 0.0021, 6, 20);
    ring.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), g));
    ring.translate(E[0] - g.x * 0.002, E[1] - g.y * 0.002, E[2] - g.z * 0.002);
    hpts.push(paint(ring, robin ? 0xc9a886 : 0xc8c0cc));
  }
  head.add(makeMesh(hpts, material, owner));
  yield;
  const beakTip = new THREE.Object3D();
  beakTip.position.set(0.1, 0.045, 0);
  head.add(beakTip);
  const wings = [1, -1].map((sz) => {
    const w = new THREE.Group();
    w.position.set(0.03, 0.17, sz * 0.064);
    w.rotation.y = -sz * 0.16;   // folded: the tips tuck in over the rump
    const parts = [detail(ell([0.105, 0.032, 0.016], col.body, [-0.055, -0.006, sz * 0.004], [0, 0, 0.14], 18), D.FUR, 0.4, 2, 1)];
    const out = [0, 0.18, sz];
    // primaries (longest, darkest), then secondaries, greater, median and lesser coverts on top
    const rows = [
      { n: 5, x: -0.045, y0: -0.008, y1: -0.03, len: 0.13, wid: 0.028, c: col.dark, tip: robin ? col.dark : 0x3a3e4c, from: 0.6, z: 0.004, down: 0.07 },
      { n: 5, x: -0.018, y0: 0.004, y1: -0.032, len: 0.085, wid: 0.03, c: col.mid, tip: col.bar, from: 0.8, z: 0.009, down: 0.1 },
      { n: 5, x: 0.004, y0: 0.012, y1: -0.024, len: 0.056, wid: 0.026, c: col.mid, tip: col.bar, from: 0.76, z: 0.013, down: 0.12 },
      { n: 5, x: 0.022, y0: 0.016, y1: -0.018, len: 0.036, wid: 0.023, c: col.body, tip: null, from: 1, z: 0.017, down: 0.14 },
      { n: 4, x: 0.034, y0: 0.018, y1: -0.008, len: 0.026, wid: 0.02, c: col.body, tip: null, from: 1, z: 0.02, down: 0.16 },
    ];
    for (const r of rows) {
      for (let i = 0; i < r.n; i++) {
        const k = i / (r.n - 1);
        const f = featherGeo(r.len * (1 - k * 0.08), r.wid, 0.003, r.c, { tip: r.tip ?? null, tipFrom: r.from, curl: -0.04 });
        parts.push(orientX(detail(f, D.FUR, 0.3, 1, 1), [-1, -r.down - k * 0.05, sz * 0.05], out, [r.x - k * 0.006, r.y0 + (r.y1 - r.y0) * k, sz * (0.005 + r.z * 0.55 + k * 0.001)]));
      }
    }
    w.add(makeMesh(parts, material, owner));
    body.add(w);
    return w;
  });
  return { root, body, head, beakTip, wings };
}

/**
 * A dabbling duck afloat (a mallard drake, or a mottled brown hen). Faces +X;
 * y = 0 is the waterline (the body sits half under). {root, body, head}.
 */
export function createDuck(material, owner, opts) { return runSync(createDuckSteps(material, owner, opts)); }
export function* createDuckSteps(material, owner, { hen = false } = {}) {
  const col = hen
    ? { body: 0x9a7552, back: 0x7d5a3c, chest: 0xa57e58, tail: 0x6e4f35, head: 0x8f6b4a, bill: 0xd98a3a, stripe: 0x4f3a2a, wing: 0x7a5a3e, edge: 0xc8a47a }
    : { body: 0xcfccc5, back: 0x8f8b86, chest: 0x7a4a36, tail: 0x2c2f33, head: 0x2f6b4f, bill: 0xe2c25a, stripe: 0x2a2a2a, wing: 0x9a958e, edge: 0xe8e4dc };
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const trunk = bodyLathe([[-0.2, 0], [-0.185, 0.035], [-0.13, 0.068], [-0.05, 0.088], [0.04, 0.09], [0.11, 0.078], [0.15, 0.05], [0.17, 0]], col.body,
    { seg: 36, sy: 0.82, sz: 1.08, pos: [0, 0.028, 0], tilt: 0.05 });
  paintFn(trunk, (x, y, z, c) => {
    mixTo(c, col.back, sstep(0.05, 0.085, y));
    mixTo(c, col.chest, sstep(0.07, 0.12, x));
    mixTo(c, col.tail, sstep(-0.13, -0.17, x));
    if (hen) {   // mottling: dark-centred feathers with pale edges
      const m = Math.sin(x * 160 + Math.sin(z * 90) * 2) * Math.sin(z * 150 + y * 40);
      if (m > 0.45) mixTo(c, 0x5a3f2a, 0.55); else if (m < -0.6) mixTo(c, col.edge, 0.35);
    } else {
      const v = Math.sin(y * 600 + x * 30);   // the drake's fine grey vermiculation
      c.multiplyScalar(1 - 0.05 * v * sstep(0.08, 0.0, x) * sstep(0.06, 0.03, y));
    }
  });
  const bp = [detail(trunk, D.FUR, 0.45, 3, 1)];
  if (!hen) {
    bp.push(torus(0.022, 0.006, 0x2a2d30, { pos: [-0.2, 0.1, 0], rot: [Math.PI / 2, 0, 0], arc: Math.PI, tseg: 12 }));   // the drake's curl
    bp.push(torus(0.017, 0.005, 0x2a2d30, { pos: [-0.205, 0.098, 0.006], rot: [Math.PI / 2, 0, 0.3], arc: Math.PI, tseg: 12 }));
  }
  for (let i = -2; i <= 2; i++) {
    const f = featherGeo(0.065, 0.026, 0.003, hen ? col.tail : 0xe8e4dc, { tip: hen ? col.edge : 0xf4f2ec, tipFrom: 0.7 });
    bp.push(orientX(f, [-1, 0.35, i * 0.18], [0, 1, 0], [-0.16, 0.06 + (2 - Math.abs(i)) * 0.002, i * 0.01]));
  }
  yield;
  for (const sz of [1, -1]) {
    // folded wings: tertials and primaries crossing over the back, the blue speculum
    bp.push(detail(ell([0.1, 0.03, 0.026], col.wing, [-0.03, 0.062, sz * 0.066], [0, sz * 0.08, 0.1]), D.FUR, 0.5, 2, 1));
    for (let i = 0; i < 5; i++) {
      const f = featherGeo(0.1 - i * 0.006, 0.026, 0.003, i < 2 ? (hen ? col.back : 0x6f6a64) : col.wing, { tip: i < 2 ? null : col.edge, tipFrom: 0.85, curl: -0.03 });
      bp.push(orientX(f, [-1, 0.2 - i * 0.03, -sz * 0.12], [0, 0.6, sz], [0.03 - i * 0.008, 0.085 - i * 0.006, sz * (0.05 + i * 0.004)]));
    }
    bp.push(detail(ell([0.035, 0.011, 0.01], 0x3f5fb0, [-0.04, 0.052, sz * 0.091], [0, sz * 0.08, 0.1]), D.IRID, 0.9, 1, 1));
    bp.push(ell([0.036, 0.0025, 0.009], 0xf4f2ec, [-0.04, 0.0625, sz * 0.09], [0, sz * 0.08, 0.1]));
    bp.push(ell([0.036, 0.0025, 0.009], 0xf4f2ec, [-0.04, 0.0415, sz * 0.09], [0, sz * 0.08, 0.1]));
  }
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.12, 0.1, 0);
  body.add(head);
  const neck = plimb([-0.01, -0.035, 0], [0.012, 0.06, 0], [[0, 0.04], [0.5, 0.032], [1, 0.03]], col.head, 18);
  const skull = sculpt((x, y, z) => [0.022 + x * 0.05, 0.075 + y * 0.044 + (x > 0 ? -x * 0.004 : 0), z * 0.04], 26, 18);
  paint(skull, col.head);
  if (hen) paintFn(skull, (x, y, z, c) => { if (Math.abs(y - 0.08) < 0.004 && x > 0.01) mixTo(c, col.stripe, 0.8); if (y > 0.1) mixTo(c, col.stripe, 0.5); });
  const hp = [
    hen ? detail(neck, D.FUR, 0.4, 3, 2) : detail(neck, D.IRID, 1, 3, 2),
    hen ? detail(skull, D.FUR, 0.4, 3, 2) : detail(skull, D.IRID, 1, 3, 2),
    // the bill: broad and flat, a little scoop, the dark nail, nostrils
    strand([[0.06, 0.07, 0], [0.09, 0.064, 0], [0.118, 0.058, 0], [0.126, 0.056, 0]], col.bill, { w: [0.03, 0.026], th: [0.014, 0.006], seg: 8, radial: 10, up: [0, 1, 0] }),
    ell([0.006, 0.004, 0.009], 0x2a2420, [0.124, 0.059, 0]),
  ];
  if (hen) paintFn(hp[2], (x, y, z, c) => { const m = Math.sin(x * 400) * Math.sin(z * 300); if (m > 0.5) mixTo(c, 0x5a3f2a, 0.6); });
  for (const sz of [1, -1]) hp.push(ell([0.0045, 0.0018, 0.0022], 0x5a4a20, [0.088, 0.07, sz * 0.006], [0, 0.3 * sz, 0], 6));
  if (!hen) hp.push(torus(0.031, 0.005, 0xf4f1e8, { pos: [0.004, 0.0, 0], rot: [Math.PI / 2, 0, 0.25], tseg: 20 }));   // white collar
  for (const sz of [1, -1]) {
    hp.push(ell([0.0068, 0.0068, 0.0045], 0x161212, [0.042, 0.084, sz * 0.0365]));
    hp.push(ell([0.0019, 0.0019, 0.0012], 0xffffff, [0.044, 0.087, sz * 0.0405]));
  }
  head.add(makeMesh(hp, material, owner));
  return { root, body, head };
}

/** Fur that stands off a surface: `n` fine tapered tufts rooted on geo, lying along `flow` and lifting at the tips. */
function tufts(geo, n, { hex, hex2 = hex, flow = [-1, -0.2, 0], len = 0.03, w = 0.007, lift = 0.35, seed = 1, keep = null } = {}) {
  const rnd = seeded(seed), p = geo.attributes.position, nr = geo.attributes.normal, out = [];
  const P = new THREE.Vector3(), N = new THREE.Vector3(), F = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const v = Math.floor(rnd() * p.count), l = len * (0.6 + rnd() * 0.8), a = (rnd() - 0.5) * 0.9;
    P.fromBufferAttribute(p, v); N.fromBufferAttribute(nr, v);
    if (keep && !keep(P.x, P.y, P.z)) continue;
    F.set(flow[0], flow[1], flow[2]).addScaledVector(N, -N.dot(F)).normalize().applyAxisAngle(N, a);
    if (!Number.isFinite(F.x) || F.lengthSq() < 0.5) continue;
    const at = (t, up) => P.clone().addScaledVector(F, l * t).addScaledVector(N, l * up - 0.002);
    out.push(detail(strand([at(0, 0), at(0.5, lift * 0.45), at(1, lift * (0.4 + rnd() * 0.6))], rnd() < 0.5 ? hex : hex2,
      { w: [w, w * 0.15], th: [w * 0.6, w * 0.1], up: N.toArray(), soft: 1.5, seg: 4, radial: 4 }), D.FUR, 0.5, 0.3, 0.3));
  }
  return out;
}

/**
 * A scruffy wheaten terrier asleep on his mat, head on his paws. Faces +X, near
 * side +Z. One trunk, haunch and head under a clumped, tufted coat, a bearded
 * muzzle, folded ears, a leather collar with its tag. {root, body, head, ear, tail, tag}.
 */
export function createDog(material, owner) { return runSync(createDogSteps(material, owner)); }
export function* createDogSteps(material, owner) {
  const C = { coat: 0xb08a5e, coat2: 0x8a683f, cream: 0xd9c7a6, ear: 0x76522f, nose: 0x1d1816, collar: 0x8c3a30, tag: 0xc9a35c, dark: 0x5e4429 };
  const F = (g, w = 0.8, ru = 4, rv = 3) => detail(g, D.FUR, w, ru, rv);
  /** A furry form: relief clumps along the lie of the coat. */
  const fur = (g, flow, o = {}) => shag(F(g, o.w ?? 0.8, o.ru ?? 4, o.rv ?? 3), { amp: 0.007, cell: 0.026, stretch: 2.6, flow, groove: C.dark, grooveK: 0.4, crown: C.cream, crownK: 0.14, seed: 5, ...o });
  const tone = (g) => paintFn(g, (x, y, z, c) => {
    mixTo(c, C.coat2, 0.75 * sstep(0.19, 0.27, y) * sstep(0.26, 0.1, x));      // a darker saddle, under the letter
    mixTo(c, C.cream, 0.85 * sstep(0.115, 0.04, y + 0.02 * Math.sin(x * 40)));   // pale belly and feet
  });
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  // the trunk: one smooth line from the rump over the loin and ribs into the neck
  const prof = new THREE.CatmullRomCurve3([[-0.335, 0], [-0.32, 0.06], [-0.27, 0.112], [-0.18, 0.142], [-0.04, 0.143], [0.1, 0.15], [0.2, 0.136], [0.28, 0.1], [0.335, 0.06], [0.345, 0]].map(([s, r]) => new THREE.Vector3(s, r, 0)), false, 'centripetal')
    .getPoints(44).map((q) => [q.x, Math.max(0, q.y)]);
  const trunk = tone(bodyLathe(prof, C.coat, { seg: 60, sz: 1.22, pos: [0, 0.145, 0], warp: (x, y, z) => [x, Math.max(0.012 + 0.02 * Math.min(1, Math.abs(y - 0.05)), y) - 0.01 * sstep(-0.1, 0.02, x) * sstep(0.12, 0.04, x) * sstep(0.2, 0.28, y), z] }));
  fur(trunk, [-1, -0.35, 0], { seed: 9 });
  yield;
  const haunch = fur(tone(ell([0.135, 0.108, 0.075], C.coat, [-0.19, 0.118, 0.115], [0, 0.1, 0.25], 40)), [-0.6, -0.8, 0]);
  const shoulder = fur(tone(ell([0.085, 0.09, 0.05], C.coat, [0.185, 0.12, 0.118], [0, -0.1, -0.3], 32)), [-0.3, -0.9, 0]);
  const bp = [trunk, haunch, shoulder,
    fur(ell([0.085, 0.03, 0.042], C.cream, [-0.085, 0.032, 0.185], [0, 0.15, 0], 26), [1, 0, 0], { amp: 0.004, crownK: 0 }),   // the hind foot
  ];
  for (const pz of [0.095, -0.055]) {
    // forelegs stretched out in front, soft feathering behind, toes
    const leg = tone(plimb([0.17, 0.07, pz], [0.455, 0.036, pz * 1.05], along(14, (t) => 0.047 - 0.012 * Math.sin(Math.PI * Math.min(1, t * 1.15))), C.coat, 24));
    bp.push(fur(leg, [1, -0.1, 0], { amp: 0.0035, cell: 0.018 }));
    bp.push(fur(ell([0.046, 0.029, 0.036], C.cream, [0.462, 0.03, pz * 1.05], null, 24), [1, 0, 0], { amp: 0.0025, cell: 0.014, crownK: 0 }));
    for (const dz of [-0.021, 0, 0.021]) {
      bp.push(F(ell([0.021, 0.017, 0.0125], C.cream, [0.492 - Math.abs(dz) * 0.4, 0.021, pz * 1.05 + dz], null, 12), 0.5, 1, 1));
      bp.push(ell([0.006, 0.0035, 0.003], 0x2e2622, [0.513 - Math.abs(dz) * 0.4, 0.015, pz * 1.05 + dz], [0, 0, -0.5], 6));   // claws
    }
  }
  bp.push(torus(0.088, 0.0105, C.collar, { pos: [0.272, 0.16, 0.012], rot: [0, Math.PI / 2, 0.45], scale: [1.02, 1.1, 1.3], tseg: 36 }));
  bp.push(torus(0.011, 0.0025, 0xb89a60, { pos: [0.262, 0.165, 0.121], rot: [0, 0, 0.5], tseg: 14, seg: 5 }));       // buckle
  yield;
  bp.push(...tufts(trunk, 520, { hex: C.coat, hex2: 0xa07a50, seed: 31, lift: 0.6, w: 0.006, keep: (x, y) => y > 0.13 }));
  bp.push(...tufts(trunk, 160, { hex: C.cream, hex2: C.coat, seed: 32, len: 0.036, flow: [-0.6, -0.8, 0], keep: (x, y, z) => y < 0.13 && y > 0.04 && z > 0 }));
  bp.push(...tufts(haunch, 170, { hex: C.coat, hex2: 0xa07a50, seed: 33, lift: 0.5, w: 0.006, flow: [-0.6, -0.8, 0], keep: (x, y, z) => z > 0.1 }));
  bp.push(...tufts(shoulder, 90, { hex: C.coat, hex2: C.cream, seed: 34, flow: [-0.3, -0.9, 0], keep: (x, y, z) => z > 0.1 }));
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.3, 0.2, 0.02);
  head.rotation.order = 'YXZ';
  body.add(head);
  // skull and muzzle are one form: a broad brow, a stop, a square bearded muzzle
  const skull = sculpt((x, y, z) => {
    const f = sstep(0.15, 0.95, x);
    return [0.085 + x * (x > 0 ? 0.165 : 0.098), -0.022 + y * mix3(0.088, 0.046, f) - 0.036 * f, z * mix3(0.092, 0.05, f)];
  }, 56, 40, (x, y, z) => [Math.atan2(z, y) / Math.PI * 2, x * 9]);
  paint(skull, C.coat);
  paintFn(skull, (x, y, z, c) => {
    mixTo(c, C.cream, 0.85 * sstep(0.12, 0.18, x) + 0.5 * sstep(-0.04, -0.09, y));
    mixTo(c, C.cream, 0.55 * Math.exp(-((z / 0.02) ** 2)) * sstep(0.02, 0.06, y));      // a blaze up the forehead
    mixTo(c, C.coat2, 0.6 * Math.exp(-(((x - 0.15) / 0.03) ** 2) - (((y - 0.0) / 0.025) ** 2)));
  });
  fur(skull, [-1, -0.2, 0], { amp: 0.0042, cell: 0.018, ru: 1, rv: 1, crownK: 0.08 });
  const hp = [skull,
    ell([0.019, 0.0155, 0.021], C.nose, [0.252, -0.047, 0], null, 20),
    limb([0.262, -0.062, 0], [0.256, -0.08, 0], 0.0022, C.nose, 5),
    fur(ell([0.044, 0.088, 0.016], C.ear, [0.05, -0.05, -0.098], [0.25, 0, 0.1], 26), [0, -1, 0], { amp: 0.004, cell: 0.016, crownK: 0 }),  // far ear
  ];
  for (const sz of [1, -1]) {
    // closed in sleep: a soft dark crease, a brow over it; nostrils
    hp.push(strand([[0.133, 0.008, sz * 0.079], [0.15, 0.0, sz * 0.0755], [0.167, 0.004, sz * 0.066]], 0x2a1e18, { w: [0.005, 0.004], th: [0.004, 0.003], seg: 8, radial: 6, up: [0.4, 0.3, sz] }));
    hp.push(ell([0.004, 0.003, 0.003], 0x0c0908, [0.268, -0.049, sz * 0.009], null, 6));
  }
  const beard = (x, y, z) => x > 0.13 && y < -0.045;
  hp.push(...tufts(skull, 330, { hex: C.cream, hex2: C.coat, seed: 41, len: 0.036, w: 0.005, flow: [-0.2, -1, 0], lift: 0.25, keep: beard }));
  hp.push(...tufts(skull, 170, { hex: C.coat, hex2: C.cream, seed: 42, len: 0.026, w: 0.005, flow: [-0.8, 0.3, 0], keep: (x, y) => x < 0.15 && y > 0 }));
  hp.push(...tufts(skull, 260, { hex: C.cream, hex2: C.coat2, seed: 43, len: 0.027, w: 0.004, lift: 0.6, flow: [0.7, -0.3, 0], keep: (x, y, z) => Math.abs(x - 0.145) < 0.03 && y > 0.008 && y < 0.045 && Math.abs(z) > 0.035 }));   // bushy brows
  head.add(makeMesh(hp, material, owner));
  const ear = new THREE.Group();
  ear.position.set(0.06, 0.03, 0.09);
  head.add(ear);
  ear.add(makeMesh([
    fur(ell([0.046, 0.086, 0.015], C.ear, [0, -0.076, 0.008], [-0.25, 0, -0.1], 32), [0, -1, 0], { amp: 0.0045, cell: 0.016, crownK: 0.05 }),
  ], material, owner));
  // the tag hangs from the collar and jingles when he lifts his head
  const tag = new THREE.Group();
  tag.position.set(0.25, 0.12, 0.1);
  body.add(tag);
  tag.add(makeMesh([
    torus(0.007, 0.0018, 0xc9a35c, { pos: [0, -0.004, 0], rot: [0, Math.PI / 2, 0] }),
    cyl(0.017, 0.017, 0.003, C.tag, { pos: [0, -0.024, 0], rot: [Math.PI / 2, 0, 0], seg: 24 }),
    cyl(0.009, 0.009, 0.0035, 0xa88548, { pos: [0, -0.024, 0], rot: [Math.PI / 2, 0, 0], seg: 5 }), // a little star stamped on it
  ], material, owner));
  const tail = new THREE.Group();
  tail.position.set(-0.3, 0.14, 0.02);
  body.add(tail);
  const brush = fur(strand([[0.02, 0.0, 0.0], [-0.045, -0.02, 0.04], [-0.06, -0.06, 0.12], [-0.035, -0.092, 0.195], [0.0, -0.1, 0.245]], C.coat,
    { w: [0.062, 0.03], th: [0.06, 0.028], seg: 26, radial: 18, tip: C.cream, tipFrom: 0.5, prof: (t) => 1 - 0.8 * sstep(0.86, 1, t) }), [0, -0.3, 1], { ru: 3, rv: 3 });
  tail.add(makeMesh([brush, ...tufts(brush, 170, { hex: C.coat, hex2: C.cream, seed: 51, flow: [0.1, -0.5, 1], len: 0.034 })], material, owner));
  return { root, body, head, ear, tail, tag };
}
