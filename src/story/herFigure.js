// Her: the person the letter is for. She is seen closer and longer than anyone else
// in the story, so she has her own sculpting instead of the shared parts of
// characters.js:
//   head    one distance field (skull, cheekbones, jaw, nose, lips, neck; smooth unions),
//           sampled by a grid of rays that is densest over the face. Normals come from
//           the field, and so does the ambient occlusion baked into the colours
//   eyes    small eyeballs under almond lids; the lids turn about the eyes (blinks,
//           reading, smiling), with their lashes
//   hair    a side part swept back over the ears into a loose low knot: a sheet that
//           follows the hair's own flow lines, under layered locks, wisps and flyaways
//   hands   fingers as tubes whose normals come from the smooth union of the whole hand
//   clothes a fine-knit jumper, a loosely wrapped scarf, a wool midi skirt, ankle boots;
//           cloth is a grid with folds in the geometry
// Every part is a generator that yields often: she is built in slices, in the background.
import * as THREE from 'three';
import { strand, paintFn, detail, ell } from './characters.js';
import { D } from './characterMaterial.js';

// ------------------------------------------------------------------ small maths
const { sqrt, abs, sin, cos, exp, max, min, PI } = Math;
const hypot = (x, y, z = 0) => sqrt(x * x + y * y + z * z);   // Math.hypot is many times slower
const sstep = (a, b, x) => { const t = min(1, max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;
const gauss = (x, s) => exp(-((x / s) ** 2));
const smin = (a, b, k) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25; };
const smax = (a, b, k) => -smin(-a, -b, k);
function rng(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _c = new THREE.Color();
const mixTo = (col, hex, k) => { if (k > 0) col.lerp(_c.set(hex), min(1, k)); };

/** Ellipsoid distance (approximate, exact at the surface). */
function dEll(x, y, z, cx, cy, cz, rx, ry, rz) {
  x -= cx; y -= cy; z -= cz;
  const k0 = hypot(x / rx, y / ry, z / rz), k1 = hypot(x / (rx * rx), y / (ry * ry), z / (rz * rz));
  return k1 < 1e-9 ? -min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}
/** Tapered capsule distance. */
function dCap(x, y, z, ax, ay, az, bx, by, bz, ra, rb) {
  const px = x - ax, py = y - ay, pz = z - az, dx = bx - ax, dy = by - ay, dz = bz - az;
  const h = min(1, max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  return hypot(px - dx * h, py - dy * h, pz - dz * h) - (ra + (rb - ra) * h);
}

/**
 * A surface over a grid: fn(u, v, out) writes a position for u, v in 0..1; tint(u, v, p, col)
 * edits the colour. `closed` joins u = 0 and u = 1 (one smooth surface, separate uvs).
 */
function surface(nu, nv, fn, hex, { closed = false, tint = null, tile = null, weight = 1, ru = 1, rv = 1, from = null } = {}) {
  const row = nu + 1, n = row * (nv + 1);
  const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), dtl = new Float32Array(n * 2);
  const p = V3(0, 0, 0), c = new THREE.Color();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const o = j * row + i, u = i / nu, v = j / nv;
    fn(closed && i === nu ? 0 : u, v, p);
    pos[o * 3] = p.x; pos[o * 3 + 1] = p.y; pos[o * 3 + 2] = p.z;
    uv[o * 2] = u * ru; uv[o * 2 + 1] = v * rv;
    c.set(hex); tint?.(closed && i === nu ? 0 : u, v, p, c);
    col[o * 3] = c.r; col[o * 3 + 1] = c.g; col[o * 3 + 2] = c.b;
    if (tile !== null) { dtl[o * 2] = weight; dtl[o * 2 + 1] = tile; }
  }
  // which way is out: away from each ring's middle (or from `from`)
  let out = 0;
  const m = V3(0, 0, 0), A = V3(0, 0, 0), B = V3(0, 0, 0), N0 = V3(0, 0, 0), get = (v, o) => v.set(pos[o * 3], pos[o * 3 + 1], pos[o * 3 + 2]);
  for (let j = 0; j < nv; j++) {
    if (from) m.copy(from);
    else { m.set(0, 0, 0); for (let i = 0; i < nu; i++) m.add(get(p, j * row + i)); m.multiplyScalar(1 / nu); }
    for (let i = 0; i < nu; i++) {
      const a = j * row + i;
      get(p, a); get(A, a + 1).sub(p); get(B, a + row).sub(p);
      out += N0.crossVectors(A, B).dot(p.sub(m));
    }
  }
  const idx = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = j * row + i, b = a + 1, d = a + row, e = d + 1;
    if (out < 0) idx.push(a, d, b, b, d, e); else idx.push(a, b, d, b, e, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('dtl', new THREE.BufferAttribute(dtl, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  if (closed) {
    const N = g.attributes.normal;
    for (let j = 0; j <= nv; j++) {
      const a = j * row, b = a + nu;
      const x = N.getX(a) + N.getX(b), y = N.getY(a) + N.getY(b), z = N.getZ(a) + N.getZ(b), l = hypot(x, y, z) || 1;
      N.setXYZ(a, x / l, y / l, z / l); N.setXYZ(b, x / l, y / l, z / l);
    }
  }
  return g;
}

// ------------------------------------------------------------------ the head's field
// In centimetres, head space: y up from the top of the neck, z forward. Chin -0.8, crown 21.
const CY = 10.5;                                   // rays leave from (0, CY, 0)
const EYE = { x: 3.12, y: 9.75, z: 5.85, r: 1.3 };
const NECK_CUT = -9.5;                             // the neck ends inside the jumper

/** Skull, face and neck without the fine features (also what the hair grows on). */
const dNeck = (ax, y, z, F) => dCap(ax, y, z, 0, 3, -2.4 - F.back, 0, -13, -4.6 - F.back * 1.4, F.neck, F.neck2);
function dMass(ax, y, z) {
  let d = dEll(ax, y, z, 0, 12.6, -1.3, 7.2, 8.4, 9.1);
  d = smin(d, dEll(ax, y, z, 0, 13.0, 2.3, 5.7, 5.0, 5.75), 1.6);             // forehead
  d = smin(d, dEll(ax, y, z, 0, 6.6, 2.1, 5.25, 7.35, 5.7), 1.8);             // the oval of the face
  return d;
}
/**
 * What differs between the two faces: neck (its radii, how far back it leans), jaw, edge (the
 * hairline: polar angle by azimuth), warp (how far the grid's columns crowd toward the face).
 */
const HER = { relax: 8, cols: 108, rows: 82, neck: 4.0, neck2: 4.5, back: 0, jaw: 0, warp: 0.76, hidden: 0.16, fade: 0.085, edge: (az) => 0.97 + 0.6 * sstep(0.35, 1.35, az) };
const HIM = {
  relax: 3, cols: 80, rows: 66,
  cut: -5, neck: 4.9, neck2: 5.4, back: 0.6, jaw: 0.75, warp: 0.1, hidden: 0.4, fade: 0.34,
  // short back and sides: round the ears, then down to a tapered nape
  edge: (az) => 0.93 + 0.62 * sstep(0.35, 1.35, az) + 0.42 * sstep(1.75, 2.05, az) + 0.28 * sstep(2.1, 2.7, az),
};
function dHead(x, y, z, F) {
  const ax = sqrt(x * x + 0.01);
  let d = dMass(ax, y, z);
  d = smin(d, dEll(ax, y, z, 4.1, 7.9, 4.0, 1.75, 1.35, 2.1), 2.2);          // cheekbones
  d = smin(d, dEll(ax, y, z, 3.0, 5.75, 5.3, 1.95, 1.9, 1.8), 2.2);          // the smile lifts the cheeks
  d = smin(d, dEll(ax, y, z, 3.4 + F.jaw, 2.7, 0.9, 1.1, 1.7, 2.3), 1.9);           // jaw corner
  d = smin(d, dEll(ax, y, z, 0, 0.75, 6.0, 1.6, 1.5, 1.6), 1.9);           // chin
  d = smin(d, dEll(ax, y, z, 0, 3.5, 5.6, 2.5, 1.9, 2.2), 1.6);              // the mouth's barrel
  d = smin(d, dCap(ax, y, z, 1.0, 11.1, 7.45, 4.3, 11.35, 5.75, 0.45, 0.4), 1.3); // brow ridge
  if (z > 2) {
    d = smax(d, -dEll(ax, y, z, 3.05, 9.85, 8.25, 1.75, 1.05, 1.65), 1.1);    // eye sockets
    d = smin(d, hypot(ax - EYE.x, y - EYE.y, z - EYE.z) - 1.27, 0.8);          // skin follows the eyeball
    d = smin(d, dCap(ax, y, z, 0, 10.4, 7.5, 0, 6.9, 9.0, 0.4, 0.5), 1.15); // nose: bridge
    d = smin(d, dEll(ax, y, z, 0, 6.62, 9.22, 0.62, 0.58, 0.72), 0.7);        // tip
    d = smin(d, dEll(ax, y, z, 0.74, 6.15, 8.2, 0.42, 0.42, 0.75), 0.85);          // wings
    d = smax(d, -dCap(ax, y, z, 0, 5.3, 8.6, 0, 4.35, 8.7, 0.1, 0.16), 0.45); // philtrum
    d = smin(d, dCap(ax, y, z, 0.4, 3.74, 7.62, 2.55, 3.86, 6.6, 0.27, 0.07), 0.4); // upper lip
    d = smin(d, dCap(ax, y, z, 0, 2.88, 7.5, 1.9, 3.35, 6.7, 0.4, 0.12), 0.4); // lower lip
  }
  d = smin(d, dNeck(ax, y, z, F), 1.6);
  d = smin(d, dCap(ax, y, z, 5.0, 5.2, -2.4 - F.back, 1.3, -11, 0.7 - F.back, 0.7 + F.jaw * 0.3, 0.75), 1.7); // sternomastoids
  return d;
}

/** Distance from the centre to the outermost surface along a unit direction. */
function ray(field, dx, dy, dz, cut = NECK_CUT) {
  let R = dy < -0.8 ? 21 : 15;
  if (dy < 0) R = min(R, (CY - cut) / -dy);
  if (field(dx * R, CY + dy * R, dz * R) < 0) return R;   // out through the end of the neck
  for (let i = 0; i < 110; i++) {
    const d = field(dx * R, CY + dy * R, dz * R);
    R -= d * 0.85;
    if (abs(d) < 0.003) break;
    if (R < 1) return 1;
  }
  return R;
}

const PART_X = 0.2;   // the parting, on her left
/** The mouth: 1 inside the lips. The upper lip has a soft bow; the corners rise. */
function lipMask(ax, y) {
  const t = min(1, ax / 2.65), rise = 0.5 * t * t, k = 1 - t * t;
  const top = 3.36 + rise + 0.54 * (1 - t ** 1.6) - 0.09 * gauss(ax, 0.28), bot = 3.36 + rise - 0.82 * k ** 0.8;
  return sstep(top + 0.05, top - 0.14, y) * sstep(bot - 0.12, bot + 0.16, y);
}

function* headGeo(c, F) {
  const field = (x, y, z) => dHead(x, y, z, F), freckles = c.freckles ?? 0;
  // columns crowd toward the face, rows toward the band from the brow to the chin
  const NU = F.cols, NV = F.rows, row = NU + 1;
  const n = row * (NV + 1);
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2), col = new Float32Array(n * 3), dtl = new Float32Array(n * 2);
  const keep = new Uint8Array(n), P = new Float32Array(n * 3);
  const ink = new THREE.Color(), N = [0, 0, 0];
  const grad = (x, y, z) => {
    const e = 0.05, a = field(x + e, y - e, z - e), b = field(x - e, y - e, z + e), d = field(x - e, y + e, z - e), f = field(x + e, y + e, z + e);
    const nx = a - b - d + f, ny = -a - b + d + f, nz = -a + b - d + f, l = hypot(nx, ny, nz) || 1;
    N[0] = nx / l; N[1] = ny / l; N[2] = nz / l;
  };
  for (let j = 0; j <= NV; j++) {
    const q = j / NV, polar = 0.42 + (PI - 0.44) * (q + 0.085 * sin(2 * PI * q)), sp = sin(polar), cp = cos(polar);
    for (let i = 0; i <= NU; i++) {
      const w = (i / NU) * 2 * PI - PI, az = w - F.warp * sin(w), o = j * row + i;
      // under the hair nobody sees the scalp
      if ((F === HER && polar < 1.45 && abs(az) > 1.5) || polar < F.edge(abs(az)) - F.hidden) continue;
      keep[o] = 1;
      const R = ray(field, sp * sin(az), cp, sp * cos(az), F.cut);
      P[o * 3] = sp * sin(az) * R; P[o * 3 + 1] = CY + cp * R; P[o * 3 + 2] = sp * cos(az) * R;
    }
    if (j % 4 === 3) yield;
  }
  // where the face turns away from the rays (the side of the nose, the throat) the grid is
  // stretched: let the points spread evenly over the surface
  for (let k = 0; k < F.relax; k++) {
    for (let j = 1; j < NV; j++) {
      for (let i = 1; i < NU; i++) {
        const o = j * row + i, l = o - 1, r = o + 1, u = o - row, d = o + row;
        if (!(keep[o] && keep[l] && keep[r] && keep[u] && keep[d])) continue;
        let x = P[o * 3] * 0.3 + (P[l * 3] + P[r * 3] + P[u * 3] + P[d * 3]) * 0.175, y = P[o * 3 + 1] * 0.3 + (P[l * 3 + 1] + P[r * 3 + 1] + P[u * 3 + 1] + P[d * 3 + 1]) * 0.175, z = P[o * 3 + 2] * 0.3 + (P[l * 3 + 2] + P[r * 3 + 2] + P[u * 3 + 2] + P[d * 3 + 2]) * 0.175;
        const s = field(x, y, z);
        grad(x, y, z); x -= N[0] * s; y -= N[1] * s; z -= N[2] * s;
        P[o * 3] = x; P[o * 3 + 1] = y; P[o * 3 + 2] = z;
      }
      if (j % 8 === 7) yield;
    }
  }
  for (let j = 0; j <= NV; j++) {
    for (let i = 0; i <= NU; i++) {
      const o = j * row + i;
      if (!keep[o]) continue;
      const x = P[o * 3], y = P[o * 3 + 1], z = P[o * 3 + 2], az = Math.atan2(x, z), cp = (y - CY) / hypot(x, y - CY, z);
      grad(x, y, z);
      const [nx, ny, nz] = N;
      let ao = 0;
      for (const [h, k] of AO) ao += max(0, h - field(x + nx * h, y + ny * h, z + nz * h)) * k;
      ao = 1 - min(0.75, ao);
      pos[o * 3] = x / 100; pos[o * 3 + 1] = y / 100; pos[o * 3 + 2] = z / 100;
      nor[o * 3] = nx; nor[o * 3 + 1] = ny; nor[o * 3 + 2] = nz;
      uv[o * 2] = az * 1.6; uv[o * 2 + 1] = y * 0.16;
      // the colours of a face: warmer where the blood is near, cooler round the eyes and jaw
      const ax = abs(x), face = sstep(2, 5, z);
      ink.set(c.skin);
      mixTo(ink, c.blush, 0.34 * exp(-(((ax - 3.9) / 1.7) ** 2) - (((y - 6.7) / 1.35) ** 2)) * face);
      mixTo(ink, c.blush, 0.22 * exp(-((ax / 1.0) ** 2) - (((y - 6.5) / 0.9) ** 2)) * face + 0.1 * exp(-((ax / 1.3) ** 2) - (((y - 0.8) / 0.9) ** 2)) * face);
      mixTo(ink, c.skin3, 0.3 * exp(-(((ax - 3.1) / 1.6) ** 2) - (((y - 9.6) / 0.95) ** 2)) * face);
      const lip = lipMask(ax, y) * face;
      mixTo(ink, c.lips, (y > 3.36 + 0.5 * (ax / 2.65) ** 2 ? 0.95 : 0.74) * lip);
      mixTo(ink, c.lipLine, 0.3 * gauss(y - (3.36 + 0.5 * (ax / 2.65) ** 2), 0.12) * sstep(2.9, 2.2, ax) * face);
      // nostrils, and the smile's soft fold from the wings of the nose to the corners
      const ns = exp(-(((ax - 0.42) / 0.2) ** 2) - (((y - 5.62) / 0.17) ** 2)) * face * sstep(0.0, -0.4, ny);
      ink.r *= 1 - 0.72 * ns; ink.g *= 1 - 0.85 * ns; ink.b *= 1 - 0.85 * ns;
      mixTo(ink, c.skin3, 0.22 * gauss(ax - mix(3.1, 1.75, sstep(3.4, 6.2, y)), 0.17) * sstep(3.3, 4.2, y) * sstep(6.2, 5.2, y) * face);
      // the roots of the hair darken the skin just before the hairline
      const hl = Math.acos(cp) - F.edge(abs(az));
      mixTo(ink, c.hair, (F === HER ? 0.55 : 0.85) * sstep(F.fade, -0.03, hl + 0.007 * sin(az * 41) + 0.006 * sin(az * 97 + 1)) * (F === HER ? sstep(1.9, 1.4, abs(az)) : 1));
      // the brows' soft base, under the strokes
      const by = browY(ax);
      mixTo(ink, c.brow, 0.7 * gauss(y - by, mix(0.25, 0.13, sstep(1.5, 5, ax))) * sstep(1.1, 1.8, ax) * sstep(5.2, 4.2, ax) * face);
      // light only finds its way into the creases red
      ink.r *= mix(1, ao, 0.72); ink.g *= mix(1, ao, 0.95); ink.b *= mix(1, ao, 1);
      col[o * 3] = ink.r; col[o * 3 + 1] = ink.g; col[o * 3 + 2] = ink.b;
      dtl[o * 2] = 1 + freckles * exp(-((ax / 4.4) ** 2) - (((y - 7.4) / 1.6) ** 2)) * face * (1 - lip); dtl[o * 2 + 1] = D.SKIN;
    }
    if (j % 3 === 2) yield;
  }
  const idx = [];
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * row + i, b = a + 1, d = a + row, e = d + 1;
    if (keep[a] && keep[b] && keep[d] && keep[e]) idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('dtl', new THREE.BufferAttribute(dtl, 2));
  g.setIndex(idx);
  return g;
}
const AO = [[0.35, 0.55], [0.9, 0.3], [2.0, 0.13]];
const browY = (ax) => 11.35 + 0.42 * sin(min(1, max(0, (ax - 1.2) / 3.9)) * 2.3) - 0.42 * sstep(3.6, 5.2, ax);

/** A point on her face (cm in, metres out) at (x, y), lifted by `lift` cm. */
function facePt(F, x, y, lift = 0) {
  let z = 12;
  for (let i = 0; i < 40; i++) { const d = dHead(x, y, z, F); if (d < 0.004) break; z -= d * 0.85; if (z < 0) break; }
  return V3(x / 100, y / 100, (z + lift) / 100);
}

/** Brows: short overlapping hairs, up at the inner end, lying outward toward the tail. */
function* brows(c, F) {
  const out = [], rnd = rng(17);
  for (const sx of [1, -1]) {
    for (let i = 0; i < 38; i++) {
      const t = i / 37, ax = 1.25 + t * 3.75, y = browY(ax) + (rnd() - 0.5) * 0.24 * (1 - t * 0.7);
      const a = mix(0.95, -0.24, min(1, t * 1.7)) + (rnd() - 0.5) * 0.16, len = mix(0.42, 0.5, t) * (0.8 + rnd() * 0.4);
      const p0 = facePt(F, sx * ax, y - 0.08, 0.0), p1 = facePt(F, sx * (ax + cos(a) * len * 0.5), y + sin(a) * len * 0.5, 0.045), p2 = facePt(F, sx * (ax + cos(a) * len), y + sin(a) * len * 0.92, 0.01);
      out.push(strand([p0, p1, p2], c.brow, { w: [0.0006, 0.0002], th: [0.0003, 0.0002], up: [0, 0, 1], seg: 3, radial: 3, soft: 2 }));
    }
    yield;
  }
  return out;
}

/** The line where the lips meet, finer than the face's own mesh: it runs on a little past them, and up. */
function mouthLine(c, F) {
  const pts = [];
  for (let i = 0; i <= 12; i++) { const x = mix(-2.85, 2.85, i / 12); pts.push(facePt(F, x, 3.36 + 0.5 * (x / 2.65) ** 2 + 0.05 * gauss(x, 0.4), 0.004)); }
  return strand(pts, c.lipLine, { w: [0.0011, 0.0011], th: [0.0003, 0.0003], up: [0, 0, 1], seg: 24, radial: 4, soft: 1, prof: (t) => 0.15 + 0.85 * sin(PI * t) ** 0.7 });
}

/** Ears: mostly under the hair; a rolled rim, a bowl, a small lobe with a gold stud. */
function ears(c) {
  const out = [];
  for (const sx of [1, -1]) {
    const g = surface(26, 14, (u, v, p) => {
      const a = u * 2 * PI, r = v, rim = gauss(r - 0.82, 0.13), bowl = sstep(0.62, 0.1, r);
      const yy = cos(a) * r, zz = sin(a) * r;
      const y = yy * (yy > 0 ? 3.0 : 2.75), z = zz * (1.62 + 0.25 * yy);
      const lift = 0.95 * (1 - r ** 6) * 0 + 0.55 + rim * 0.28 - bowl * 0.62 - sstep(0.9, 1, r) * 0.75;
      p.set(sx * lift, y, z).applyAxisAngle(_Y, sx * 0.34);
      p.set((p.x + sx * (6.5 - 0.0 * yy)) / 100, (p.y + 8.0) / 100, (p.z - 1.5 - yy * 0.25) / 100);
    }, c.skin2, {
      closed: true, tile: D.SKIN, weight: 1,
      tint: (u, v, p, col) => { col.multiplyScalar(1 - 0.4 * sstep(0.6, 0.15, v)); mixTo(col, c.skin3, 0.4 * gauss(v - 0.8, 0.12)); },
    });
    out.push(g);
    if (c.gold) out.push(ell([0.0021, 0.0021, 0.0017], c.gold, [sx * 0.0712, 0.0562, -0.0122], null, 10));
  }
  return out;
}
const _Y = V3(0, 1, 0);

/**
 * Eyes: static eyeballs (the gaze lowered a little), and the moving lids. Lids are patches of
 * a sphere just outside the eyeball whose free edges make the almond; where they leave the
 * socket's skin is the crease. Built about the eyes' own axis (the groups sit at `centre`).
 */
function* eyeGeo(c) {
  const { x: X, y: Y, z: Z, r } = EYE, stat = [], upper = [], lower = [];
  const rl = r * 1.075, HW = 1.2;                      // the corners, in longitude
  const at = (phi, lam, R, p) => p.set(sin(phi) * cos(lam) * R / 100, sin(lam) * R / 100, cos(phi) * cos(lam) * R / 100);
  for (const sx of [1, -1]) {
    // the almond: phi runs from the nose (-HW) to the temple (+HW), the outer corner a little higher
    const k = (phi) => max(0, 1 - (phi / HW) ** 2), slant = (phi) => 0.1 * phi - 0.05;
    const up = (phi) => slant(phi) + 0.38 * k(phi) ** 0.75, lo = (phi) => slant(phi) - 0.36 * k(phi) ** 0.85;
    const ball = new THREE.SphereGeometry(r / 100, 28, 20);
    ball.rotateX(PI / 2);                              // poles forward: rings round the iris
    const gz = V3(sx * 0.02, -0.22, 1).normalize();
    stat.push(paintAs(ball, 0xe4dcd2, (x, y, z, col) => {
      const l = hypot(x, y, z), d = Math.acos(min(1, (x * gz.x + y * gz.y + z * gz.z) / l));
      const ir = 0.44;
      if (d < ir + 0.03) {
        const q = d / ir;
        col.set(c.iris); mixTo(col, c.iris2, 0.6 * sstep(0.9, 0.4, q));
        if (q > 0.84) col.multiplyScalar(0.4);
        if (q < 0.42) col.setRGB(0.008, 0.006, 0.005);
      }
      col.multiplyScalar(0.5 + 0.5 * sstep(0.55, -0.1, y / l));   // the upper lid's shadow
    }).translate(sx * X / 100, Y / 100, Z / 100));
    const hl = V3(-0.3, -0.02, 1).normalize().multiplyScalar(r * 1.005 / 100);
    stat.push(ell([0.0007, 0.0007, 0.0004], 0xffffff, [sx * X / 100 + hl.x, Y / 100 + hl.y, Z / 100 + hl.z], null, 6));

    const lid = (edge, end, top) => surface(26, 10, (u, v, p) => {
      const phi = sx * mix(-1.75, 1.75, u), ph = phi * sx, e = edge(max(-HW, min(HW, ph)));
      at(phi, mix(e, end, v), rl * (1 - 0.05 * sstep(0.1, 0, v)) - 0.02 * sstep(1.2, 1.75, abs(ph)), p);
      p.x += sx * X / 100;
    }, c.skin, {
      tile: D.SKIN, weight: 1, from: V3(sx * X / 100, 0, 0),
      tint: (u, v, p, col) => {
        mixTo(col, c.skin3, top ? 0.35 * sstep(0.7, 0.0, v) + 0.35 : 0.3);
        if (top) { col.multiplyScalar(1 - 0.34 * sstep(0.45, 0.8, v)); mixTo(col, c.lash, 0.75 * sstep(0.09, 0, v)); } else mixTo(col, c.lips, 0.35 * sstep(0.12, 0, v));
      },
    });
    upper.push(lid(up, 1.25, true));
    lower.push(lid(lo, -1.2, false));
    yield;
    // lashes: a dark line along the edge, and fine curved hairs, longer toward the temple
    const rnd = rng(5), p = V3(0, 0, 0), edge = [];
    for (let i = 0; i <= 14; i++) { const ph = mix(-HW * 0.96, HW * 1.02, i / 14); at(sx * ph, up(min(HW, ph)) - 0.02, rl * 1.0, p); edge.push([p.x + sx * X / 100, p.y, p.z]); }
    upper.push(strand(edge, c.lash, { w: [0.001, 0.0015], th: [0.001, 0.0012], up: [0, 0.3, 1], seg: 16, radial: 4 }));
    for (let i = 0; i < 26; i++) {
      const t = i / 25, ph = mix(-HW * 0.8, HW * 1.0, t), len = mix(0.35, 0.8, t ** 0.8) * (0.85 + 0.3 * rnd()), out = sx * (ph * 0.55 + 0.12);
      at(sx * ph, up(ph) - 0.02, rl, p);
      const b = V3(p.x + sx * X / 100, p.y, p.z), d1 = V3(sin(out), -0.42, cos(out)).normalize().multiplyScalar(len * 0.55 / 100), d2 = V3(sin(out), 0.12, cos(out)).normalize().multiplyScalar(len * 0.5 / 100);
      const m = b.clone().add(d1);
      upper.push(strand([b, m, m.clone().add(d2)], c.lash, { w: [0.00055, 0.00012], th: [0.0005, 0.00012], seg: 4, radial: 3 }));
    }
    yield;
  }
  return { stat, upper, lower, centre: [0, Y / 100, Z / 100] };
}
function paintAs(g, hex, fn) {
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  _c.set(hex);
  for (let i = 0; i < n; i++) col.set([_c.r, _c.g, _c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return fn ? paintFn(g, fn) : g;
}

// ------------------------------------------------------------------ hair
const ST = 48;
/** The radius the hair lies on (cm), by polar angle and azimuth: a small table over the skull. */
function scalpR(d, F = HER) {
  if (!F.scalp) {
    F.scalp = new Float32Array((ST + 1) * (ST + 1));
    for (let j = 0; j <= ST; j++) for (let i = 0; i <= ST; i++) {
      const po = (j / ST) * 2.6, az = (i / ST) * PI;
      F.scalp[j * (ST + 1) + i] = ray((x, y, z) => smin(dMass(abs(x), y, z), dNeck(abs(x), y, z, F), 1.6), sin(po) * sin(az), cos(po), sin(po) * cos(az));
    }
  }
  const fj = min(ST - 0.001, Math.acos(max(-1, min(1, d.y))) / 2.6 * ST), fi = min(ST - 0.001, abs(Math.atan2(d.x, d.z)) / PI * ST);
  const j = Math.floor(fj), i = Math.floor(fi), u = fi - i, v = fj - j, W = ST + 1, T = F.scalp;
  return (T[j * W + i] * (1 - u) + T[j * W + i + 1] * u) * (1 - v) + (T[(j + 1) * W + i] * (1 - u) + T[(j + 1) * W + i + 1] * u) * v;
}
const dirOf = (po, az) => V3(sin(po) * sin(az), cos(po), sin(po) * cos(az));
const BUN = V3(0, 6.0, -10.3);
const CENTRE = V3(0, CY, 0);
const hairUp = (p) => _hu.set(p.x, p.y - CY / 100, p.z).normalize();
const _hu = V3(0, 0, 0);

// Flow lines, by q: 0 at the crown end of the parting, 1 where it meets the forehead, then down the
// hairline to the temple at 2. Each row: root, two points on the way, as [polar, azimuth].
const FLOW = [
  [0.0, [0.42, 3.12], [0.95, 3.12], [1.45, 3.12]],
  [0.35, [0.18, 1.5], [0.8, 1.95], [1.42, 2.5]],
  [0.7, [0.45, 0.42], [0.76, 1.3], [1.4, 2.1]],
  [1.0, [0.98, 0.2], [0.9, 0.95], [1.38, 1.86]],
  [1.3, [1.03, 0.48], [1.03, 1.1], [1.46, 1.86]],
  [1.65, [1.17, 0.84], [1.2, 1.26], [1.55, 1.88]],
  [2.0, [1.58, 1.24], [1.56, 1.5], [1.74, 1.98]],
];
function flowAt(q, sx) {
  let i = 0;
  while (i < FLOW.length - 2 && FLOW[i + 1][0] < q) i++;
  const a = FLOW[i], b = FLOW[i + 1], t = sstep(0, 1, (q - a[0]) / (b[0] - a[0])) * 0.4 + 0.6 * min(1, max(0, (q - a[0]) / (b[0] - a[0])));
  return [1, 2, 3].map((k) => {
    const d = dirOf(mix(a[k][0], b[k][0], t), mix(a[k][1], b[k][1], t));
    d.x *= sx;
    // the whole parting leans to her left
    if (k === 1) { d.x += PART_X * sstep(1.45, 1.0, q); d.x -= sx * 0.2 * sstep(1.4, 1.0, q) * 1; }
    return d.normalize();
  });
}
/** A point along flow line q at v (0 root .. 1 the knot), `off` cm above the scalp. */
function flowPt(q, sx, v, off) {
  const [A, B, C] = flowAt(q, sx);
  const E = V3(sx * 0.12, -0.5, -0.95).normalize();
  const P = [A, B, C, E], s = v * 3, i = max(0, min(2, Math.floor(s))), t = s - i;
  const p0 = P[max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[min(3, i + 2)];
  const f = (a, b, c2, d) => 0.5 * (2 * b + (c2 - a) * t + (2 * a - 5 * b + 4 * c2 - d) * t * t + (3 * b - a - 3 * c2 + d) * t * t * t);
  const d = V3(f(p0.x, p1.x, p2.x, p3.x), f(p0.y, p1.y, p2.y, p3.y), f(p0.z, p1.z, p2.z, p3.z)).normalize();
  // it lifts off the parting and the hairline, is fullest at the crown and lies down toward the knot
  const vol = mix(1.25, 0.8, sstep(0.9, 1.8, q)) * sstep(-0.02, mix(0.16, 0.42, sstep(0.8, 1.2, q)), v) * mix(1, 0.6, sstep(1.4, 2, q)) * mix(1, 0.75, sstep(0.55, 1, v));
  const R = scalpR(d) + 0.05 + vol + off * sstep(-0.05, 0.12, v);
  return d.multiplyScalar(R).add(CENTRE).multiplyScalar(0.01);
}

/** A lock lying on the hair: an arched ribbon, open underneath (half the triangles of a tube). */
function ribbon(pts, hex, { w, th, up, seg, prof }) {
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), O = V3(0, 0, 0), T = V3(0, 0, 0), U = V3(0, 0, 0), S = V3(0, 0, 0);
  curve.arcLengthDivisions = seg * 3;
  const g = surface(2, seg, (u, v, p) => {
    curve.getPointAt(v, O); curve.getTangentAt(v, T);
    U.copy(up(O)); U.addScaledVector(T, -U.dot(T)).normalize(); S.crossVectors(T, U);
    const k = prof(v), s = u * 2 - 1;
    p.copy(O).addScaledVector(S, s * k * mix(w[0], w[1], v) * 0.5).addScaledVector(U, (1 - abs(s) * 1.5) * k * mix(th[0], th[1], v) * 0.5);
  }, hex, { tile: D.HAIR, weight: 0.9, ru: 0.12, rv: 1.3, from: CENTRE });
  // shaded with the head it lies on, only a little as a strand of its own; and facing out
  const P = g.attributes.position, N = g.attributes.normal;
  let sum = 0;
  for (let i = 0; i < P.count; i++) { up(O.fromBufferAttribute(P, i)); sum += U.copy(up(O)).dot(S.fromBufferAttribute(N, i)); }
  if (sum < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
  for (let i = 0; i < P.count; i++) {
    U.copy(up(O.fromBufferAttribute(P, i))); S.fromBufferAttribute(N, i).multiplyScalar(sum < 0 ? -1 : 1).addScaledVector(U, 1.2).normalize();
    N.setXYZ(i, S.x, S.y, S.z);
  }
  return g;
}

function* hairGeo(c) {
  const hp = [], sway = [], rnd = rng(733), tone = new THREE.Color(), t2 = new THREE.Color();
  const pick = (k) => tone.set(c.hair3).lerp(t2.set(c.hair), min(1, k * 1.6)).lerp(t2.set(c.hair2), max(0, k - 0.55) * 1.5).getHex();
  // the sheet under the locks, already combed: v follows the strands
  for (const sx of [1, -1]) {
    hp.push(surface(44, 20, (u, v, p) => { p.copy(flowPt(u * 2, sx, v, -0.16 + 0.07 * sin(u * 61 + v * 2) + 0.05 * sin(u * 113))); }, c.hair, {
      tile: D.HAIR, weight: 0.95, ru: 3.5, rv: 1.6, from: V3(0, CY / 100, 0),
      tint: (u, v, p, col) => { col.multiplyScalar(0.62 + 0.14 * sin(u * 61 + v * 2)); if (v < 0.04 && u > 0.5) mixTo(col, c.skin3, 0.35); },
    }));
    yield;
  }
  // the scalp under it, only ever glimpsed along the parting
  hp.push(surface(28, 10, (u, v, p) => {
    const az = u * 2 * PI - PI, d = dirOf(0.02 + v * mix(0.8, 1.8, sstep(1.3, 2.3, abs(az))), az);
    p.copy(d).multiplyScalar(scalpR(d) + mix(0.12, -0.25, sstep(0.75, 1, v))).add(CENTRE).multiplyScalar(0.01);
  }, c.hair, { closed: true, tile: D.HAIR, weight: 0.9, ru: 6, rv: 2, tint: (u, v, p, col) => mixTo(col, c.skin2, 0.04) }));
  // locks over it, from broad to fine
  for (let i = 0; i < 190; i++) {
    const sx = i % 2 ? 1 : -1, q = ((i * 0.618034) % 1) * (i < 166 ? 2 : 0.6), a = i < 166 ? rnd() : 0.1 * rnd(), b = rnd(), e = rnd();
    const v0 = a * a * 0.45 * (q > 1 ? 0.5 : 1) + (q > 0.95 ? 0.03 * b : 0), v1 = 0.82 + b * 0.2, dq = (e - 0.5) * 0.1, lift = 0.02 + b * 0.2;
    const pts = [];
    for (let k = 0; k <= 7; k++) {
      const v = mix(v0, v1, k / 7);
      pts.push(flowPt(max(0, min(2, q + dq * (k / 7) + 0.012 * sin(k * 1.7 + i))), sx, v, (lift + 0.07 * sin(k * 1.3 + i * 2)) * sin(PI * min(1, 0.12 + k / 7 * 0.9))));
    }
    const w = 0.0035 + 0.0075 * e * (i < 166 ? a : 0.7);
    hp.push(ribbon(pts, pick(0.25 + 0.75 * rnd()), {
      w: [w, w * 0.7], th: [0.0024, 0.0016], up: hairUp, seg: 11, prof: (t) => sstep(-0.05, 0.14, t) * (1 - 0.75 * sstep(0.8, 1, t)),
    }));
    if (i % 12 === 11) yield;
  }
  // the knot: coils wound round each other, none of them tidy
  const axis = V3(0, -0.28, -1).normalize(), bx = V3(1, 0, 0), by = V3(0, 0, 0).crossVectors(axis, bx).normalize();
  const coil = (a, rad, h, wob) => BUN.clone().addScaledVector(bx, cos(a) * rad * 1.12).addScaledVector(by, sin(a) * rad).addScaledVector(axis, h + wob).multiplyScalar(0.01);
  const core = new THREE.SphereGeometry(0.024, 16, 12); core.scale(1.15, 1, 0.85); core.translate(BUN.x / 100, BUN.y / 100, BUN.z / 100);
  hp.push(detail(paintAs(core, c.hair3), D.HAIR, 0.9, 3, 1));
  const bunUp = (p) => _hu.set(p.x * 100 - BUN.x, p.y * 100 - BUN.y, p.z * 100 - BUN.z).normalize();
  for (let i = 0; i < 44; i++) {
    const a0 = rnd() * 6.28, turn = 2.2 + rnd() * 2.6, r0 = 1.0 + sqrt(rnd()) * 2.0, h0 = 2.2 * sqrt(max(0, 1 - (r0 / 3.25) ** 2)), pts = [];
    const tilt = (rnd() - 0.5) * 0.9, ph = rnd() * 6;
    for (let k = 0; k <= 8; k++) {
      const a = a0 + turn * k / 8, r1 = r0 + 0.28 * sin(k * 0.9 + ph);
      pts.push(coil(a, r1, h0 + 0.25, tilt * sin(a) * 0.7));
    }
    const w = 0.004 + rnd() * 0.006;
    hp.push(ribbon(pts, pick(0.2 + rnd() * 0.8), { w: [w, w * 0.6], th: [0.0036, 0.002], up: bunUp, seg: 12, prof: (t) => 0.25 + 0.75 * max(0, sin(PI * t)) ** 0.5 }));
    if (i % 12 === 11) yield;
  }
  // short ends that escaped the knot
  for (let i = 0; i < 12; i++) {
    const a = rnd() * 6.28, b = coil(a, 2.6, 0.8, 0), o = bunUp(b).clone(), len = 0.018 + rnd() * 0.022;
    hp.push(detail(strand([b, b.clone().addScaledVector(o, len * 0.5), b.clone().addScaledVector(o, len * 0.85).add(V3(0, -len * 0.45, 0))], pick(0.8), { w: [0.0022, 0.0003], th: [0.001, 0.0003], seg: 5, radial: 3 }), D.HAIR, 0.8, 0.1, 1));
  }
  // flyaways: single hairs a little above the rest, following it
  for (let i = 0; i < 70; i++) {
    const sx = rnd() < 0.5 ? 1 : -1, q = rnd() * 1.7, v0 = rnd() * 0.6, L = 0.16 + rnd() * 0.24, pts = [], h = 0.18 + rnd() * 0.5, dq = (rnd() - 0.5) * 0.5;
    for (let k = 0; k <= 4; k++) pts.push(flowPt(max(0, min(2, q + dq * k / 4)), sx, min(1, v0 + L * k / 4), h * sin(PI * (0.1 + 0.75 * k / 4))));
    hp.push(detail(strand(pts, pick(0.9), { w: [0.0005, 0.0002], th: [0.0005, 0.0002], up: hairUp, seg: 4, radial: 3, soft: 1 }), D.HAIR, 0.5, 0.1, 1));
  }
  yield;
  // baby hairs soften the hairline into the skin
  for (let i = 0; i < 130; i++) {
    const sx = i % 2 ? 1 : -1, q = 0.97 + rnd() * 1.03, len = 0.05 + rnd() * 0.09, pts = [];
    for (let k = 0; k <= 3; k++) { const p = flowPt(q + (rnd() - 0.5) * 0.015, sx, len * (k / 3) * 1.4 - 0.03, 0.02 - k * 0.0); pts.push(p); }
    const fwd = pts[0].clone().sub(pts[1]).multiplyScalar(0.4 + 1.1 * rnd()); pts[0].add(fwd).add(hairUp(pts[0]).clone().multiplyScalar(-0.0016));
    hp.push(detail(strand(pts, pick(0.45 + 0.4 * rnd()), { w: [0.0005, 0.0011], th: [0.0003, 0.0006], up: hairUp, seg: 3, radial: 3, soft: 1.4 }), D.HAIR, 0.6, 0.1, 1));
  }
  yield;
  // the loose strands that frame her face, and a few at the nape: these sway
  const wisp = (pts, n, w, spread) => {
    for (let i = 0; i < n; i++) {
      const j = pts.map((p, k) => V3(p[0] + (rnd() - 0.5) * spread * (0.8 + k * 0.6), p[1] + (rnd() - 0.5) * spread * (2 + k * 0.5), p[2] + (rnd() - 0.5) * spread * (0.8 + k * 0.6)).multiplyScalar(0.01));
      const ww = w * (0.35 + rnd());
      sway.push(detail(strand(j, pick(0.45 + 0.55 * rnd()), { w: [ww, ww * 0.25], th: [ww * 0.45, 0.0003], up: (p) => _hu.set(p.x, 0, p.z + 0.02).normalize(), seg: 10, radial: 3, soft: 0.9, prof: (t) => sstep(-0.02, 0.2, t) * (1 - 0.7 * sstep(0.5, 1, t)) }), D.HAIR, 0.85, 0.12, 1));
    }
  };
  wisp([[4.2, 16.6, 4.7], [6.4, 13.2, 5.4], [7.3, 10.2, 4.4], [7.1, 6.8, 4.4], [6.6, 3.6, 4.7], [7.0, 0.8, 4.4]], 15, 0.0016, 0.46);
  wisp([[-3.2, 17.3, 4.9], [-5.8, 14.0, 6.2], [-7.2, 11.0, 5.0], [-7.2, 7.6, 4.5], [-6.5, 4.4, 4.9], [-6.6, 1.4, 5.0], [-7.1, -0.8, 4.4]], 17, 0.0017, 0.46);
  wisp([[6.6, 11.6, -0.6], [7.5, 9.0, 0.6], [7.1, 4.6, 0.4], [6.2, 2.0, -0.4]], 7, 0.0014, 0.4);
  wisp([[-6.6, 11.6, -0.6], [-7.5, 9.0, 0.6], [-7.0, 4.4, 0.2], [-6.2, 1.6, -0.6]], 7, 0.0014, 0.4);
  wisp([[3.4, 3.4, -7.4], [4.4, 0.8, -7.6], [4.2, -2.4, -7.6]], 6, 0.0013, 0.6);
  wisp([[-3.2, 3.4, -7.4], [-4.4, 0.6, -7.6], [-3.9, -2.8, -7.6]], 6, 0.0013, 0.6);
  return { hp, sway, swayPivot: [0, 0.17, 0.02] };
}

/**
 * His hair: short back and sides, a little longer on top, growing out of a whorl at the crown.
 * He is mostly seen from behind, so the nape is what matters: the locks shorten and thin
 * toward it, single clipped hairs run out past them, and the skin's own colour carries the fade.
 */
function* shortHair(c) {
  const hp = [], sway = [], rnd = rng(1207), F = HIM, tone = new THREE.Color(), t2 = new THREE.Color();
  const pick = (k) => tone.set(c.hair3).lerp(t2.set(c.hair), min(1, k * 1.5)).lerp(t2.set(c.hair2), max(0, k - 0.6) * 1.4).getHex();
  const short = (hex, k) => tone.set(hex).lerp(t2.set(c.skin3), k).getHex();   // clipped close, the skin shows through
  const whorl = dirOf(0.5, PI - 0.25);
  // how thick the hair lies: full on top, clipped to nothing at the edge
  const thick = (po, az) => { const left = F.edge(abs(az)) - po; return 0.06 + 1.15 * sstep(0.02, 1.0, left) * mix(1, 0.8, sstep(2, 3, abs(az))); };
  const f = V3(0, 0, 0), n = V3(0, 0, 0), sw = V3(0, 0, 0);
  const flow = (d, out) => {
    out.copy(d).sub(whorl);
    const near = exp(-out.lengthSq() / 0.12), front = sstep(0.1, 0.75, d.z) * sstep(-0.1, 0.5, d.y);
    out.normalize().lerp(sw.crossVectors(whorl, d).normalize(), 0.8 * near);
    out.lerp(sw.set(-0.7, -0.1, 0.7), front * 0.7);
    out.y -= 0.9 * (1 - max(0, d.y));
    return out.addScaledVector(d, -out.dot(d)).normalize();
  };
  const grow = (po, az, len, off0, off1, twist, steps = 4) => {
    const d = dirOf(po, az), pts = [];
    for (let k = 0; k <= steps; k++) {
      const p1 = Math.acos(max(-1, min(1, d.y))), a1 = Math.atan2(d.x, d.z);
      pts.push(d.clone().multiplyScalar(scalpR(d, F) + thick(p1, a1) + mix(off0, off1, k / steps)).add(CENTRE).multiplyScalar(0.01));
      flow(d, f); if (twist) f.applyAxisAngle(n.copy(d), twist);
      d.addScaledVector(f, len / steps / 10).normalize();
    }
    return pts;
  };
  // the mass under the locks
  hp.push(surface(56, 22, (u, v, p) => {
    const az = u * 2 * PI - PI, po = v * (F.edge(abs(az)) - 0.02), d = dirOf(max(0.001, po), az);
    p.copy(d).multiplyScalar(scalpR(d, F) + thick(po, az) - 0.12 - 0.12 * sstep(0.85, 1, v) + 0.06 * sin(az * 23 + v * 6)).add(CENTRE).multiplyScalar(0.01);
  }, c.hair, { closed: true, tile: D.HAIR, weight: 0.95, ru: 9, rv: 1.6, tint: (u, v, p, col) => col.multiplyScalar(0.62) }));
  yield;
  for (let i = 0; i < 560; i++) {
    const po = Math.acos(1 - ((i + 0.5) / 560) * 1.68), az = ((i * 2.39996) % (2 * PI)) - PI, left = F.edge(abs(az)) - po;
    if (left < 0.05) continue;
    const a = rnd(), b = rnd(), e = rnd(), top = sstep(0.25, 1.0, left), len = mix(1.3, 4.6, top) * (0.75 + 0.5 * a), w = mix(0.0028, 0.0085, top) * (0.55 + 0.8 * e * e);
    const g = ribbon(grow(po, az, len, 0.02 + 0.05 * b, (0.08 + 0.28 * a) * top, (b - 0.5) * 0.5), short(pick(0.2 + 0.8 * rnd()), 0.3 * (1 - top)), {
      w: [w, w * 0.6], th: [0.0026 * mix(0.4, 1, top), 0.0014], up: hairUp, seg: 7, prof: (t) => sstep(-0.1, 0.18, t) * (1 - 0.93 * sstep(0.55, 1, t)),
    });
    (dirOf(po, az).z > 0.45 && po < 0.95 ? sway : hp).push(g);
    if (i % 60 === 59) yield;
  }
  // clipped hairs along the edge, finer and sparser the further down
  for (let i = 0; i < 520; i++) {
    const az = (rnd() < 0.5 ? 1 : -1) * mix(1.35, PI, rnd() ** 0.7), out = rnd() ** 1.6, po = F.edge(abs(az)) - 0.16 + 0.3 * out, d = dirOf(po, az);
    const p = d.clone().multiplyScalar(scalpR(d, F) + 0.01), dn = V3(0, -1, 0).addScaledVector(d, d.y).normalize(), l = mix(0.75, 0.3, out) * (0.7 + 0.6 * rnd());
    dn.x += (rnd() - 0.5) * 0.5;
    const q = p.clone().addScaledVector(dn, l * 0.5).addScaledVector(d, 0.05), t = p.clone().addScaledVector(dn, l).addScaledVector(d, 0.03);
    hp.push(detail(strand([p, q, t].map((v) => v.add(CENTRE).multiplyScalar(0.01)), short(pick(0.3 + 0.5 * rnd()), 0.18 + 0.3 * out), { w: [0.0006, 0.0002], th: [0.0005, 0.0002], up: hairUp, seg: 2, radial: 3, soft: 1.3 }), D.HAIR, 0.6, 0.1, 1));
  }
  // single hairs that never lie down: the sun finds them along his outline
  for (let i = 0; i < 70; i++) {
    const pts = grow(rnd() * 1.1, PI + (rnd() - 0.5) * 3.4, 2.5 + rnd() * 2.5, 0.1, 0.4 + rnd() * 0.6, (rnd() - 0.5) * 1.6);
    hp.push(detail(strand(pts, pick(0.8), { w: [0.0006, 0.0002], th: [0.0005, 0.0002], up: hairUp, seg: 5, radial: 3, soft: 1 }), D.HAIR, 0.5, 0.1, 1));
  }
  return { hp, sway, swayPivot: [0, 0.19, 0.03] };
}

/** Everything of a head: {stat, eyes, hair}. */
export function* figureHead(c, who) {
  const F = who === 'her' ? HER : HIM;
  const stat = [yield* headGeo(c, F)];
  yield;
  stat.push(mouthLine(c, F), ...(yield* brows(c, F)), ...ears(c));
  yield;
  const eyes = yield* eyeGeo(c);
  stat.push(...eyes.stat);
  yield;
  const hair = F === HER ? yield* hairGeo(c) : yield* shortHair(c);
  return { stat, eyes, hair };
}

// ------------------------------------------------------------------ clothes
// Chest space (metres): the jumper by height: half width, half depth, z of the middle.
const BODY = [
  [-0.05, 0.152, 0.112, 0.0], [0.0, 0.147, 0.108, 0.0], [0.07, 0.131, 0.097, 0.002], [0.13, 0.128, 0.096, 0.004], [0.2, 0.136, 0.103, 0.004],
  [0.27, 0.147, 0.108, 0.002], [0.33, 0.154, 0.103, -0.004], [0.375, 0.156, 0.094, -0.01], [0.402, 0.149, 0.085, -0.016],
  [0.42, 0.13, 0.077, -0.02], [0.434, 0.106, 0.071, -0.023], [0.446, 0.084, 0.066, -0.026], [0.456, 0.07, 0.062, -0.028],
];
function bodyAt(y) {
  const P = BODY;
  let i = 0;
  while (i < P.length - 2 && P[i + 1][0] <= y) i++;
  const a = P[max(0, i - 1)], b = P[i], d = P[i + 1], e = P[min(P.length - 1, i + 2)], h = d[0] - b[0], t = min(1, max(0, (y - b[0]) / h));
  const t2 = t * t, t3 = t2 * t;
  return [1, 2, 3].map((k) => (2 * t3 - 3 * t2 + 1) * b[k] + (t3 - 2 * t2 + t) * (d[k] - a[k]) / max(1e-6, d[0] - a[0]) * h + (3 * t2 - 2 * t3) * d[k] + (t3 - t2) * (e[k] - b[k]) / max(1e-6, e[0] - b[0]) * h);
}
/** How the knit hangs: it blouses over the waistband, pulls from the arms, creases at the lap. */
function hang(a, y) {
  const s = sin(a), f = cos(a), front = max(0, f);
  let d = 0.009 * gauss(y - 0.015, 0.045);
  d += 0.0065 * sin(y * 74 + 2.4 * sin(a * 1.0 + 0.6) + 0.8 * sin(a * 3)) * gauss(y - 0.075, 0.07);
  d += 0.0042 * sin(y * 47 - abs(s) * 9 + 1.2) * gauss(y - 0.22, 0.09) * (0.4 + 0.6 * abs(s));
  d += 0.004 * sin(abs(s) * 17 - y * 38 + (f > 0 ? 0.4 : 2.0)) * gauss(y - 0.33, 0.055) * gauss(abs(s) - 0.72, 0.24);
  d += 0.017 * front ** 2 * gauss(abs(s) - 0.42, 0.24) * gauss(y - 0.268, 0.055);       // the bust, soft under wool
  if (f < 0) d -= 0.006 * gauss(s, 0.16) * sstep(0.02, 0.14, y) * sstep(0.42, 0.33, y);
  return d;
}
function bodyPt(a, y, lift, p) {
  const [X, Z, z0] = bodyAt(y), n = 2.3, s = sin(a), k = cos(a), d = hang(a, y) + lift;
  let x = X * Math.sign(s) * abs(s) ** (2 / n), z = Z * Math.sign(k) * abs(k) ** (2 / n);
  const l = hypot(x, z) || 1;
  return p.set(x + (x / l) * d, y, z + (z / l) * d + z0);
}
/** Where a wrapped cloth lies on the front of the body. */
const chestPt = (x, y, lift) => { const p = V3(0, 0, 0); let a = 0; for (let i = 0; i < 12; i++) { bodyPt(a, y, lift, p); a += (x - p.x) / 0.14; a = max(-1.4, min(1.4, a)); } return bodyPt(a, y, lift, p); };

export function* herTorso(c) {
  const out = [], y0 = -0.05, y1 = 0.456;
  // the jumper: a fine gauge (about 4 mm to the stitch)
  out.push(surface(52, 32, (u, v, p) => { bodyPt(u * 2 * PI + PI, mix(y0, y1, v), 0, p); }, c.top, {
    closed: true, tile: D.KNIT, weight: 0.62, ru: 13, rv: 8,
    tint: (u, v, p, col) => {
      const d = hang(u * 2 * PI + PI, p.y);
      col.multiplyScalar(min(1.05, 0.95 + d * 12) * (1 - 0.2 * sstep(0.1, 0.15, abs(p.x)) * sstep(0.39, 0.32, p.y) * sstep(0.08, 0.22, p.y)) * (1 - 0.35 * sstep(0.02, -0.05, p.y)));
    },
  }));
  yield;
  // the ribbed neckband
  out.push(surface(80, 3, (u, v, p) => {
    const a = u * 2 * PI + PI, th = v * PI * 1.25, rib = 0.0009 * cos(u * 2 * PI * 20), [X, Z, z0] = bodyAt(0.4555);
    const r = 0.0045 * sin(th) + rib * sin(min(PI, th));
    p.set(sin(a) * (X + r - v * 0.004), 0.449 + 0.017 * v + (1 - cos(a)) * 0.004, cos(a) * (Z + r - v * 0.004) + z0);
  }, c.top3, { closed: true, tile: D.KNIT, weight: 0.4, ru: 10, rv: 0.4, tint: (u, v, p, col) => col.multiplyScalar(0.86 + 0.14 * cos(u * 2 * PI * 20)) }));
  yield;
  // the base of the neck inside it: collarbones, the notch between them
  out.push(surface(40, 8, (u, v, p) => {
    const a = u * 2 * PI + PI, f = max(0, cos(a)), y = mix(0.458, 0.42, v), k = v * v;
    const bone = 0.004 * gauss(abs(sin(a)) - 0.45, 0.2) * f * gauss(v - 0.72, 0.16) - 0.004 * gauss(sin(a), 0.16) * f * sstep(0.3, 0.8, v);
    p.set(sin(a) * (0.041 + 0.034 * k + bone), y, cos(a) * (0.041 + 0.026 * k + bone) - 0.038);
  }, c.skin, { closed: true, tile: D.SKIN, weight: 1, tint: (u, v, p, col) => { col.multiplyScalar(1 - 0.3 * sstep(0.2, 0.9, v)); } }));
  yield;
  out.push(...(yield* scarf(c)));
  return out;
}

/** The scarf: once round, loose and low in front, its folds running along it; two tails. */
function* scarf(c) {
  const out = [];
  const P = V3(0, 0, 0);
  const loop = (cfg) => surface(56, 15, (u, v, p) => {
    const a = u * 2 * PI, th = v * 2 * PI, f = cos(a - cfg.turn), w = cfg.w * (1 + 0.12 * sin(a * 2 + cfg.ph)), h = cfg.h * (1 + 0.18 * sin(a * 3 + cfg.ph * 2));
    const fold = 1 + 0.13 * sin(th * 4 + a * 1.6 + cfg.ph) + 0.07 * sin(th * 7 - a * 2.3 + cfg.ph);
    // the section leans with the shoulders: it lies back on them
    const cx = cos(th) * h * fold, cy = sin(th) * w * fold, lean = 0.62 + 0.18 * f;
    const r = cx * cos(lean) - cy * sin(lean), yy = cx * sin(lean) + cy * cos(lean);
    const RX = cfg.rx, RZ = f > 0 ? cfg.rf : cfg.rb;
    p.set(sin(a) * (RX + r), cfg.y - cfg.drop * (0.5 + 0.5 * f) ** 1.6 + yy, cos(a) * (RZ + r) - 0.022);
  }, c.accent, {
    closed: true, tile: D.KNIT, weight: 0.5, ru: 10, rv: 3.2,
    tint: (u, v, p, col) => {
      const a = u * 2 * PI, th = v * 2 * PI, s = 0.13 * sin(th * 4 + a * 1.6 + cfg.ph) + 0.07 * sin(th * 7 - a * 2.3 + cfg.ph);
      col.multiplyScalar(0.86 + s * 1.5 - 0.25 * max(0, -cos(th)) - 0.12 * max(0, -sin(th)));
    },
  });
  out.push(loop({ rx: 0.082, rf: 0.082, rb: 0.062, y: 0.474, drop: 0.052, w: 0.029, h: 0.0145, ph: 0.7, turn: 0.15 }));
  yield;
  out.push(loop({ rx: 0.09, rf: 0.098, rb: 0.066, y: 0.464, drop: 0.075, w: 0.027, h: 0.014, ph: 3.1, turn: -0.35 }));
  yield;
  const tail = (x0, x1, yTop, yBot, w, ph, lift) => {
    const mid = (v) => { const y = mix(yTop, yBot, v); return [mix(x0, x1, v) + 0.006 * sin(v * 5 + ph), y]; };
    const sheet = (u, v, p) => {
      const th = u * 2 * PI, s = cos(th), [mx, y] = mid(v), ww = w * mix(0.62, 1, sstep(0, 0.5, v));
      const q = chestPt(mx + s * ww * 0.5, y, 0);
      const f = 0.0045 * sin(s * 7.5 + ph + v * 1.6) + 0.002 * sin(s * 13 + v * 3);
      p.copy(q); p.z += lift + f * (1 - 0.3 * v) + sin(th) * 0.0042 + 0.008 * (1 - v) * (1 - s * s);
    };
    out.push(surface(24, 20, sheet, c.accent, {
      closed: true, tile: D.KNIT, weight: 0.5, ru: 2.6, rv: 4.2,
      tint: (u, v, p, col) => { const s = cos(u * 2 * PI); col.multiplyScalar(0.9 + 0.13 * sin(s * 7.5 + ph + v * 1.6) - 0.3 * sstep(0.12, 0, v)); if (sin(u * 2 * PI) < -0.2) col.multiplyScalar(0.7); },
    }));
    const rnd = rng(9 + x0 * 1e4);
    for (let i = 0; i < 16; i++) {
      sheet(0.02 + 0.46 * i / 15, 1, P);
      const b = P.clone(), l = 0.02 + rnd() * 0.006;
      out.push(strand([b, V3(b.x + (rnd() - 0.5) * 0.003, b.y - l * 0.5, b.z + 0.001), V3(b.x + (rnd() - 0.5) * 0.005, b.y - l, b.z)], c.accent, { w: [0.0022, 0.0012], th: [0.002, 0.001], seg: 3, radial: 3, up: [0, 0, 1] }));
    }
  };
  tail(0.034, 0.05, 0.405, 0.17, 0.082, 0.4, 0.011);
  yield;
  tail(0.012, 0.004, 0.4, 0.235, 0.076, 2.2, 0.005);
  yield;
  return out;
}

/** Hips space: skirt, calves in dark tights, ankle boots. drop = the ground below the hips. */
export function* herLower(c, drop) {
  const out = [];
  // the path of the lap: hip, thigh, over the knee, down the shins; the skirt is a loose tube along it
  const path = new THREE.CatmullRomCurve3([V3(0, 0.03, -0.1), V3(0, 0.004, 0.06), V3(0, 0.0, 0.26), V3(0, -0.012, 0.4), V3(0, -0.085, 0.468), V3(0, -0.2, 0.476), V3(0, -0.325, 0.468)], false, 'centripetal');
  const O = V3(0, 0, 0), T = V3(0, 0, 0), N = V3(0, 0, 0);
  const fold = (x, th, v) => {
    const s = cos(th), fall = sstep(0.62, 1, v);
    let d = (0.0075 * sin(s * 13 + 1.1 * sin(v * 5)) + 0.004 * sin(s * 23 + 2)) * fall;       // hanging folds
    d += 0.0036 * sin(v * 46 + 5 * abs(s) + sin(s * 4)) * gauss(v - 0.2, 0.13);               // creases across the lap
    d += 0.0045 * sin((abs(s) - 0.5) * 17 + v * 9) * gauss(v - 0.52, 0.16);                   // pulled from the knees
    return d;
  };
  out.push(surface(64, 32, (u, v, p) => {
    const th = u * 2 * PI + PI * 1.5;
    path.getPointAt(v, O); path.getTangentAt(v, T); N.set(0, T.z, -T.y);
    const s = cos(th), up = sin(th), top = max(0, up);
    const W = 0.168 + 0.018 * sstep(0.1, 0.5, v) + 0.028 * sstep(0.7, 1, v) - 0.012 * gauss(v, 0.12);
    const H = mix(0.092, 0.075, sstep(0.1, 0.5, v)) + 0.012 * sstep(0.75, 1, v);
    const n = 2.5, x = W * Math.sign(s) * abs(s) ** (2 / n);
    let h = H * Math.sign(up) * abs(up) ** (2 / n);
    h -= 0.026 * top * gauss(x, 0.05) * sstep(0.1, 0.35, v) * (1 - 0.35 * sstep(0.75, 1, v));   // it sinks between the thighs
    const d = fold(x, th, v);
    p.copy(O).addScaledVector(N, h + (up > -0.2 ? d : 0)); p.x = x * (1 + d * 1.2);
    if (v < 0.62) p.y = max(p.y, -0.084);                                                     // the seat
  }, c.bottom, {
    closed: true, tile: D.WEAVE, weight: 0.42, ru: 9, rv: 7,
    tint: (u, v, p, col) => {
      const th = u * 2 * PI + PI * 1.5, d = fold(p.x, th, v), up = sin(th);
      col.multiplyScalar(max(0.5, min(1.2, 1 + d * 24)) * (1 - 0.3 * gauss(p.x, 0.035) * sstep(0.1, 0.35, v) * max(0, up)) * (up < 0 ? 0.6 + 0.4 * (1 + up) : 1) * (1 - 0.45 * sstep(0.16, 0.03, v)));
    },
  }));
  yield;
  for (const sx of [1, -1]) {
    // one leg crossed a touch behind the other at the ankle
    const ax = sx * 0.062, az = 0.455 + (sx > 0 ? 0.035 : -0.02), ay = drop + 0.105;
    const kx = sx * 0.078;
    out.push(surface(18, 14, (u, v, p) => {
      const a = u * 2 * PI, y = mix(-0.2, ay, v), q = (y + 0.02) / (ay + 0.02), r = 0.047 - 0.019 * sstep(0.35, 1, q) + 0.004 * gauss(q - 0.4, 0.2);
      p.set(mix(kx, ax, q) + sin(a) * r, y, mix(0.44, az - 0.01, q) + cos(a) * r - (cos(a) < 0 ? 0.012 * gauss(q - 0.4, 0.25) : 0));
    }, c.legs, { closed: true, tile: D.WEAVE, weight: 0.12, ru: 6, rv: 8, tint: (u, v, p, col) => col.multiplyScalar(mix(0.45, 1, sstep(0, 0.4, v)))  }));
    yield;
    // ankle boots: a soft shaft, a rounded almond toe, a low stacked heel
    const place = (p) => { const s = sin(sx * 0.16), k = cos(sx * 0.16), x = p.x, z = p.z; p.set(ax + x * k + z * s, p.y + drop, az - 0.012 - x * s + z * k); };
    out.push(surface(24, 16, (u, v, p) => {
      const a = u * 2 * PI, y = mix(0.135, 0.045, v), r = 0.0385 + 0.0025 * sstep(0.7, 1, v) + 0.0012 * sin(y * 210 + sin(a) * 2) * sstep(0.2, 0.7, v);
      p.set(sin(a) * r, y, cos(a) * r * 1.1 + 0.012 * v * v); place(p);
    }, c.shoes, { closed: true, tile: D.FUR, weight: 0.2, ru: 3, rv: 2, tint: (u, v, p, col) => { if (v < 0.05) col.multiplyScalar(0.55); } }));
    out.push(surface(28, 16, (u, v, p) => {
      const a = u * 2 * PI, t = v * PI, z = -cos(t), r = max(0, sin(t)) ** 0.34, w = 0.036 * (1 - 0.12 * z) * (z > 0.4 ? 1 - 0.1 * sstep(0.4, 1, z) : 1), top = mix(0.07, 0.034, sstep(-0.1, 0.95, z));
      const up = cos(a);
      p.set(sin(a) * w * r, max(0.012, 0.02 + up * r * (up > 0 ? top : 0.012)), z * 0.108 + 0.048); place(p);
    }, c.shoes, { closed: true, tile: D.FUR, weight: 0.2, ru: 3, rv: 2, tint: (u, v, p, col) => { if (v > 0.8) col.multiplyScalar(0.88); } }));
    out.push(surface(24, 3, (u, v, p) => {
      const a = u * 2 * PI, k = cos(a), w = 0.036 * (1 - 0.15 * sstep(0.2, 1, k));
      p.set(sin(a) * w, v < 0.2 ? 0.016 : v < 0.8 ? 0.004 : 0.004, k * 0.111 + 0.048); if (v > 0.8) p.set(0, 0.004, 0.048); place(p);
    }, c.sole, { closed: true }));
    out.push(surface(14, 2, (u, v, p) => { const a = u * 2 * PI; p.set(sin(a) * 0.029, v > 0.6 ? 0 : 0.016 - v * 0.03, cos(a) * 0.026 - 0.032); place(p); }, c.sole, { closed: true }));
    yield;
  }
  return out;
}

// ------------------------------------------------------------------ arms and hands
/** Upper sleeve in shoulder space (the arm hangs down -Y, L long). */
export function herUpperArm(c, sx, L) {
  return [surface(24, 24, (u, v, p) => {
    // a rounded shoulder that starts inside the jumper, then a long natural taper
    const a = u * 2 * PI, y = v < 0.22 ? 0.038 * cos((v / 0.22) * PI / 2) - 0.004 : -mix(0.004, L + 0.004, (v - 0.22) / 0.78);
    const t = max(0, -y / L);
    let r = v < 0.22 ? 0.0425 * sin((v / 0.22) * PI / 2) : 0.0425 + 0.0025 * sstep(0, 0.25, t) + 0.0015 * gauss(t - 0.25, 0.2) - 0.0075 * sstep(0.2, 1, t);
    r += sleeveFold(a, y + L, sx) * sstep(0.1, 0.35, t);
    p.set(sin(a) * max(r, 1e-4), y, cos(a) * max(r, 1e-4));
  }, c.top, { closed: true, tile: D.KNIT, weight: 0.62, ru: 4, rv: 5.4, tint: (u, v, p, col) => col.multiplyScalar(0.96 + sleeveFold(u * 2 * PI, p.y + L, sx) * 26 * sstep(0.2, 0.5, v)) })];
}
/** Creases wind round the sleeve and gather at the elbow (y = 0 there). */
const sleeveFold = (a, y, sx) => {
  const near = gauss(y, 0.07);
  return (0.0034 * sin(y * 118 + 1.7 * sin(a + sx) + 0.5) + 0.0017 * sin(y * 71 - 1.3 * sin(a * 2 + 2))) * (0.3 + 0.7 * near);
};

// The hand, in forearm space with +x toward the back of the hand (mirrored for the other), palm facing -x,
// thumb side +z: relaxed fingers behind the paper, the thumb along its face.
const Y0 = -0.236;
function fingerPts(z, len, bend, r, spread) {
  const segs = [0.44, 0.31, 0.25], pts = [V3(0.001, Y0 - 0.052 + abs(z - 0.004) * -0.0 + (z < -0.01 ? 0.005 : 0), z)];
  let a = 0;
  for (let i = 0; i < 3; i++) {
    a += bend[i];
    const p = pts[i];
    pts.push(V3(p.x - sin(a) * len * segs[i], p.y - cos(a) * len * segs[i], p.z + spread * len * segs[i]));
  }
  return { pts, r };
}
function handBones() {
  return [
    fingerPts(0.0205, 0.069, [0.32, 0.5, 0.3], 0.0072, 0.1),
    fingerPts(0.0065, 0.077, [0.38, 0.52, 0.3], 0.0074, 0.02),
    fingerPts(-0.0075, 0.071, [0.46, 0.55, 0.32], 0.007, -0.05),
    fingerPts(-0.0205, 0.056, [0.52, 0.56, 0.34], 0.0061, -0.12),
    { pts: [V3(-0.003, Y0 - 0.012, 0.019), V3(-0.0105, Y0 - 0.03, 0.035), V3(-0.018, Y0 - 0.053, 0.041), V3(-0.0225, Y0 - 0.074, 0.0385)], r: 0.0083 },
  ];
}
let bones = null;
function dHand(x, y, z) {
  bones ??= handBones();
  let d = dEll(x, y, z, 0, Y0 - 0.03, 0.001, 0.0125, 0.036, 0.0335);
  d = smin(d, dEll(x, y, z, -0.0055, Y0 - 0.024, 0.018, 0.0105, 0.024, 0.0125), 0.01);     // the ball of the thumb
  d = smin(d, dCap(x, y, z, 0.001, 0.06 + Y0, 0.001, 0.0, Y0 - 0.012, 0.001, 0.0215, 0.0205), 0.016) ;
  for (const b of bones) for (let i = 0; i < 3; i++) {
    const p = b.pts[i], q = b.pts[i + 1], r0 = b.r * [1.06, 1, 0.9][i], r1 = b.r * [1, 0.9, 0.74][i];
    d = smin(d, dCap(x, y, z, p.x, p.y, p.z, q.x, q.y, q.z, r0, r1), i === 0 ? 0.006 : 0.0022);
  }
  return d;
}
/** Settle a surface's points onto the hand's field; normals and creases from the field. */
function settle(g, sx) {
  const P = g.attributes.position, N = g.attributes.normal, C = g.attributes.color, e = 0.0006;
  const grad = (x, y, z) => {
    const a = dHand(x + e, y - e, z - e), b = dHand(x - e, y - e, z + e), c2 = dHand(x - e, y + e, z - e), d = dHand(x + e, y + e, z + e);
    const v = [a - b - c2 + d, -a - b + c2 + d, -a + b - c2 + d], l = hypot(v[0], v[1], v[2]) || 1;
    return [v[0] / l, v[1] / l, v[2] / l];
  };
  for (let i = 0; i < P.count; i++) {
    let x = P.getX(i), y = P.getY(i), z = P.getZ(i), n = null;
    for (let k = 0; k < 2; k++) { const d = dHand(x, y, z); n = grad(x, y, z); if (d > -0.0045) { x -= n[0] * d; y -= n[1] * d; z -= n[2] * d; } }
    n = grad(x, y, z);
    const ao = 1 - min(0.5, max(0, 0.006 - dHand(x + n[0] * 0.006, y + n[1] * 0.006, z + n[2] * 0.006)) * 90);
    P.setXYZ(i, x * sx, y, z); N.setXYZ(i, n[0] * sx, n[1], n[2]);
    C.setXYZ(i, C.getX(i) * mix(1, ao, 0.7), C.getY(i) * ao, C.getZ(i) * ao);
  }
  if (sx < 0) { const a = g.index.array; for (let i = 0; i < a.length; i += 3) { const t = a[i + 1]; a[i + 1] = a[i + 2]; a[i + 2] = t; } }
  return g;
}
function* hand(c, sx) {
  bones ??= handBones();
  const out = [];
  out.push(settle(surface(22, 20, (u, v, p) => {
    const a = u * 2 * PI, t = v * PI * 0.97, r = sin(t) ** 0.7;
    p.set(sin(a) * 0.016 * r, Y0 + 0.05 - 0.115 * (1 - cos(t)) / 2, cos(a) * 0.033 * r);
  }, c.skin, { closed: true, tile: D.SKIN, weight: 1 }), sx));
  yield;
  const nail = new THREE.Color();
  for (const b of bones) {
    const curve = new THREE.CatmullRomCurve3(b.pts, false, 'centripetal'), O = V3(0, 0, 0), T = V3(0, 0, 0), A = V3(0, 0, 0), B = V3(0, 0, 0);
    curve.arcLengthDivisions = 40;
    const thumb = b === bones[4], Zf = thumb ? V3(0.55, 0, 0.83) : V3(1, 0, 0);
    out.push(settle(surface(10, 15, (u, v, p) => {
      const a = u * 2 * PI, t = min(1, v / 0.9);
      curve.getPointAt(t, O); curve.getTangentAt(t, T);
      A.copy(Zf).addScaledVector(T, -Zf.dot(T)).normalize(); B.crossVectors(T, A);
      const end = v > 0.9 ? cos((v - 0.9) / 0.1 * PI * 0.48) : 1, r = b.r * mix(1.05, 0.74, t) * end;
      p.copy(O).addScaledVector(A, cos(a) * r).addScaledVector(B, sin(a) * r);
      if (v > 0.9) p.addScaledVector(T, b.r * 0.74 * sin((v - 0.9) / 0.1 * PI * 0.5));
    }, c.skin, {
      closed: true, tile: D.SKIN, weight: 1,
      tint: (u, v, p, col) => {
        mixTo(col, c.blush, 0.2 * sstep(0.7, 1, v) + 0.14 * gauss(v - 0.32, 0.05) + 0.1 * gauss(v - 0.6, 0.05));
        // the nail, on the back of the last joint
        const back = cos(u * 2 * PI);
        if (back > 0.55 && v > 0.8 && v < 0.97) col.lerp(nail.set(c.nail), 0.65);
      },
    }), sx));
    yield;
  }
  return out;
}

/** Forearm in elbow space: a sleeve with its creases, a long ribbed cuff, the hand. */
export function* herForearm(c, sx) {
  const out = [];
  out.push(surface(24, 24, (u, v, p) => {
    const a = u * 2 * PI, y = v < 0.16 ? 0.0385 * cos((v / 0.16) * PI / 2) : -mix(0, 0.192, (v - 0.16) / 0.84), t = max(0, -y / 0.192);
    let r = v < 0.16 ? 0.0385 * sin((v / 0.16) * PI / 2) : 0.0385 - 0.0085 * sstep(0.1, 0.9, t) + 0.0045 * gauss(t - 0.86, 0.12);
    r += sleeveFold(a, y, sx) * sstep(0.02, 0.15, v) * (1 - 0.4 * t);
    p.set(sin(a) * max(1e-4, r), y, cos(a) * max(1e-4, r));
  }, c.top, { closed: true, tile: D.KNIT, weight: 0.62, ru: 3.4, rv: 3.8, tint: (u, v, p, col) => col.multiplyScalar(0.96 + sleeveFold(u * 2 * PI, p.y, sx) * 26) }));
  yield;
  out.push(surface(72, 6, (u, v, p) => {
    const a = u * 2 * PI, rib = 0.0008 * cos(u * 2 * PI * 24), y = -mix(0.186, 0.232, v), r = 0.0285 - 0.003 * sstep(0, 0.6, v) + 0.0012 * sin(v * 9) + rib - 0.006 * sstep(0.88, 1, v);
    p.set(sin(a) * r, y, cos(a) * r * 1.06);
  }, c.top3, { closed: true, tile: D.KNIT, weight: 0.4, ru: 6, rv: 1, tint: (u, v, p, col) => col.multiplyScalar(0.85 + 0.15 * cos(u * 2 * PI * 24)) }));
  yield;
  out.push(...(yield* hand(c, sx)));
  return out;
}
