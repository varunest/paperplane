// Geometry of the moving city: cars, the tram, people, a cyclist, birds, a
// launch. Built once at start-up; everything here is drawn instanced.
// Cars and the tram go with shaders/vehicles.js (their panels, glass and lamps
// are drawn there from the loft coordinates in aBody), people and birds with
// shaders/people.js. Forward is -Z everywhere.
import { BufferGeometry, BufferAttribute, Sphere, Vector3 } from 'three';
import { Geo, lin, shade } from './builder.js';
import { WHEELS } from './shaders/vehicles.js';

// ------------------------------------------------------------- vehicles
/** Indexed mesh with several position sets on one topology (body types) and smooth normals for each. */
class Morph {
  constructor(sets) { this.P = Array.from({ length: sets }, () => []); this.body = []; this.idx = []; this.n = 0; }
  /** pts: one [x, y, z] per set; body: [part, s, v] */
  v(pts, body) {
    for (let t = 0; t < this.P.length; t++) this.P[t].push(...(pts[t] ?? pts[0]));
    this.body.push(...body);
    return this.n++;
  }
  /** a quad a, b, c, d; flip reverses it */
  q(a, b, c, d, flip = false) { if (flip) this.idx.push(a, c, b, a, d, c); else this.idx.push(a, b, c, a, c, d); }
  t(a, b, c, flip = false) { if (flip) this.idx.push(a, c, b); else this.idx.push(a, b, c); }
  /** box: per set {c: [x,y,z], h: [hx,hy,hz]}; flat shaded, no bottom unless asked */
  box(sets, body, bottom = false) {
    const F = [[0, 1], [0, -1], [1, 1], [2, 1], [2, -1]];
    if (bottom) F.push([1, -1]);
    for (const [ax, s] of F) {
      const u = (ax + 1) % 3, w = (ax + 2) % 3, id = [];
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        id.push(this.v(sets.map(({ c, h }) => { const p = [...c]; p[ax] += s * h[ax]; p[u] += a * h[u]; p[w] += b * h[w]; return p; }), body));
      }
      this.q(...id, s < 0);
    }
  }
  geometry() {
    const g = new BufferGeometry();
    let far = 0;
    this.P.forEach((P, t) => {
      const N = new Float32Array(P.length);
      for (let i = 0; i < this.idx.length; i += 3) {
        const a = this.idx[i] * 3, b = this.idx[i + 1] * 3, c = this.idx[i + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; // area weighted
        for (const k of [a, b, c]) { N[k] += nx; N[k + 1] += ny; N[k + 2] += nz; }
      }
      for (let i = 0; i < N.length; i += 3) {
        const l = Math.hypot(N[i], N[i + 1], N[i + 2]);
        if (l > 1e-12) { N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } else N[i + 1] = 1;
        far = Math.max(far, Math.hypot(P[i], P[i + 1], P[i + 2]));
      }
      g.setAttribute(t ? `aP${t}` : 'position', new BufferAttribute(new Float32Array(P), 3));
      g.setAttribute(t ? `aN${t}` : 'normal', new BufferAttribute(N, 3));
    });
    g.setAttribute('aBody', new BufferAttribute(new Float32Array(this.body), 3));
    g.setIndex(this.idx);
    g.boundingSphere = new Sphere(new Vector3(), far);
    return g;
  }
}

// Body stations front to back: [z, half width, sill y, shoulder y, top y, top half width].
// The same station number means the same thing on every body (3 body sides ... 5 the
// foot of the windscreen, 7 its head, 12-13 the rear screen, 17 the tail).
const SALOON = [
  [-2.26, 0.62, 0.27, 0.55, 0.575, 0.46], [-2.20, 0.77, 0.215, 0.635, 0.665, 0.57], [-2.04, 0.85, 0.195, 0.70, 0.74, 0.65],
  [-1.76, 0.887, 0.19, 0.765, 0.825, 0.69], [-1.36, 0.90, 0.19, 0.83, 0.90, 0.71], [-0.95, 0.90, 0.19, 0.875, 0.955, 0.71],
  [-0.80, 0.90, 0.19, 0.885, 1.045, 0.70], [-0.22, 0.90, 0.19, 0.90, 1.37, 0.62], [0.06, 0.90, 0.19, 0.908, 1.43, 0.60],
  [0.38, 0.90, 0.19, 0.913, 1.45, 0.595], [0.76, 0.90, 0.19, 0.918, 1.435, 0.595], [1.08, 0.90, 0.19, 0.923, 1.365, 0.60],
  [1.50, 0.90, 0.19, 0.93, 1.12, 0.66], [1.72, 0.895, 0.19, 0.93, 1.005, 0.70], [1.96, 0.88, 0.20, 0.92, 0.99, 0.69],
  [2.18, 0.84, 0.23, 0.885, 0.945, 0.64], [2.27, 0.80, 0.25, 0.77, 0.80, 0.60], [2.30, 0.70, 0.31, 0.64, 0.66, 0.52],
];
const HATCH = [
  [-1.97, 0.62, 0.28, 0.60, 0.625, 0.46], [-1.92, 0.765, 0.22, 0.685, 0.715, 0.57], [-1.77, 0.83, 0.20, 0.755, 0.80, 0.65],
  [-1.52, 0.87, 0.19, 0.815, 0.88, 0.68], [-1.21, 0.88, 0.19, 0.87, 0.945, 0.70], [-0.93, 0.885, 0.19, 0.905, 0.995, 0.70],
  [-0.79, 0.885, 0.19, 0.915, 1.08, 0.69], [-0.24, 0.885, 0.19, 0.93, 1.42, 0.625], [0.03, 0.885, 0.19, 0.935, 1.485, 0.605],
  [0.40, 0.885, 0.19, 0.94, 1.505, 0.60], [0.85, 0.885, 0.19, 0.947, 1.49, 0.60], [1.33, 0.885, 0.19, 0.955, 1.45, 0.605],
  [1.70, 0.88, 0.19, 0.96, 1.39, 0.61], [1.94, 0.865, 0.19, 0.955, 1.08, 0.66], [2.02, 0.85, 0.20, 0.93, 0.99, 0.68],
  [2.07, 0.83, 0.23, 0.84, 0.88, 0.67], [2.11, 0.80, 0.25, 0.72, 0.745, 0.62], [2.12, 0.70, 0.31, 0.60, 0.62, 0.52],
];
const VAN = [
  [-2.22, 0.64, 0.29, 0.70, 0.725, 0.48], [-2.17, 0.80, 0.225, 0.785, 0.82, 0.60], [-2.02, 0.87, 0.21, 0.86, 0.91, 0.68],
  [-1.80, 0.905, 0.20, 0.93, 1.00, 0.72], [-1.50, 0.92, 0.20, 0.98, 1.06, 0.74], [-1.25, 0.92, 0.20, 1.02, 1.12, 0.74],
  [-1.12, 0.92, 0.20, 1.03, 1.22, 0.745], [-0.55, 0.92, 0.20, 1.045, 1.71, 0.72], [-0.20, 0.92, 0.20, 1.052, 1.80, 0.715],
  [0.32, 0.92, 0.20, 1.06, 1.83, 0.715], [0.92, 0.92, 0.20, 1.06, 1.835, 0.715], [1.52, 0.92, 0.20, 1.06, 1.825, 0.715],
  [2.06, 0.92, 0.20, 1.06, 1.80, 0.715], [2.26, 0.918, 0.20, 1.06, 1.75, 0.72], [2.34, 0.91, 0.21, 1.05, 1.64, 0.73],
  [2.385, 0.90, 0.23, 1.0, 1.12, 0.74], [2.41, 0.88, 0.26, 0.80, 0.85, 0.70], [2.42, 0.78, 0.31, 0.62, 0.64, 0.58],
];

/** Half section of a body at a station: 9 points from the sill (0) over the shoulder (4) to the roof centre (8). */
function section([z, w, yb, ys, yt, wt]) {
  const h = yt - ys, k = Math.min(1, Math.max(0, (h - 0.06) / 0.35)); // k: how much greenhouse there is here
  return [
    [w * 0.90, yb], [w * 0.972, yb + 0.055], [w, yb + 0.52 * (ys - yb)], [w * 0.988, ys - 0.075], [w * 0.95, ys - 0.012],
    [w * 0.895, ys + 0.012 + 0.1 * h * (1 - k)],
    [wt + 0.012, ys + h * (0.72 + 0.12 * k)], [wt * 0.84, yt - 0.02 * k - 0.012], [0, yt + 0.012],
  ].map(([x, y]) => [x, y, z]);
}

export function carGeometry() {
  const M = new Morph(3);
  const B = [SALOON, HATCH, VAN];
  const S = B.map((b) => b.map(section));
  const NS = SALOON.length, ring = [];
  for (let i = 0; i < NS; i++) {
    const r = [];
    // from the left sill (x < 0) up over the roof to the right sill
    let k = 0;
    for (let v = 0; v <= 8; v++) r[k++] = M.v(S.map((s) => [-s[i][v][0], s[i][v][1], s[i][v][2]]), [0, i, v]);
    for (let v = 7; v >= 0; v--) r[k++] = M.v(S.map((s) => s[i][v]), [0, i, v]);
    ring.push(r);
  }
  for (let i = 0; i < NS - 1; i++) for (let k = 0; k < 16; k++) M.q(ring[i][k], ring[i + 1][k], ring[i + 1][k + 1], ring[i][k + 1]);
  // nose and tail close with a fan
  for (const [i, s] of [[0, -0.2], [NS - 1, NS - 0.8]]) {
    const front = i === 0;
    const c = M.v(B.map((b) => [0, (b[i][2] + b[i][4]) / 2, b[i][0] + (front ? -0.015 : 0.012)]), [0, s, 4]);
    for (let k = 0; k < 16; k++) M.t(c, ring[i][k], ring[i][k + 1], !front);
    M.t(c, ring[i][16], ring[i][0], !front);
  }
  // the dark underbody seen through the wheel openings and under the sills
  M.box(B.map((b) => { const z0 = b[0][0] + 0.34, z1 = b[NS - 1][0] - 0.3; return { c: [0, 0.46, (z0 + z1) / 2], h: [0.6, 0.235, (z1 - z0) / 2] }; }), [2, 0, 0], true);
  const solid = M.idx.length; // the shadow pass needs no more than the body
  // wheels: a tread and a dished face
  const SEG = 14;
  for (const x of [-1, 1]) {
    for (const e of [0, 1]) {
      const at = (a, rk, xo) => B.map((b, t) => { const [zf, zr, R] = WHEELS[t]; return [x * (b[8][1] - xo), R + Math.sin(a) * R * rk, (e ? zr : zf) + Math.cos(a) * R * rk]; });
      const rows = [[], [], [], []];
      for (let k = 0; k <= SEG; k++) {
        const a = (k / SEG) * Math.PI * 2, u = Math.cos(a), w = Math.sin(a);
        rows[0].push(M.v(at(a, 0.97, 0.26), [7, 0, 0]));
        rows[1].push(M.v(at(a, 1.0, 0.035), [7, 0, 0]));
        rows[2].push(M.v(at(a, 0.985, 0.02), [1, u, w]));
        rows[3].push(M.v(at(a, 0.66, 0.03), [1, u * 0.67, w * 0.67]));
      }
      const c = M.v(at(0, 0, 0.055), [1, 0, 0]);
      for (let k = 0; k < SEG; k++) {
        M.q(rows[0][k], rows[1][k], rows[1][k + 1], rows[0][k + 1], x < 0);
        M.q(rows[2][k], rows[3][k], rows[3][k + 1], rows[2][k + 1], x < 0);
        M.t(rows[3][k], c, rows[3][k + 1], x < 0);
      }
    }
  }
  // door mirrors
  for (const x of [-1, 1]) M.box(B.map((b) => ({ c: [x * (b[6][1] + 0.02), b[6][3] + 0.07, b[6][0] + 0.1], h: [0.085, 0.055, 0.04] })), [3, 0, 0], true);
  // the taxi's roof sign
  M.box([{ c: [0, 1.525, 0.3], h: [0.17, 0.065, 0.06] }], [4, 0, 0]);
  const g = M.geometry();
  g.userData.shadowCount = solid;
  return g;
}

export function tramGeometry() {
  // two linked cars along -Z, 9 m each, with rounded, slightly raked ends
  const M = new Morph(1);
  const R = [ // station: [distance from the car's outer end, half width, end pull-back at the top]
    [0.0, 0.92], [0.10, 1.08], [0.34, 1.19], [0.8, 1.25], [4.4, 1.25], [8.55, 1.25], [8.75, 1.17], [8.8, 1.08],
  ];
  const prof = [[0.93, 0.30], [0.985, 0.42], [1, 0.9], [1, 1.32], [0.985, 2.42], [0.965, 2.72], [0.90, 2.95], [0.72, 3.08], [0, 3.15]];
  for (const end of [-1, 1]) { // -1: the front car
    const rings = R.map(([d, w], i) => {
      const rake = i < 4 ? (1 - d / 0.8) : 0, ids = [];
      const pt = (x, y) => [[x * w, y, end * (9.1 - d - rake * 0.42 * Math.max(0, (y - 1.2) / 1.95) ** 1.3)]];
      for (const [x, y] of prof) ids.push(M.v(pt(-x, y), [5, i, 0]));
      for (let k = prof.length - 2; k >= 0; k--) ids.push(M.v(pt(prof[k][0], prof[k][1]), [5, i, 0]));
      return ids;
    });
    const n = rings[0].length;
    for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < n - 1; k++) M.q(rings[i][k], rings[i + 1][k], rings[i + 1][k + 1], rings[i][k + 1], end > 0);
    // the end faces: strips across from flank to flank, so the raked screen stays smooth
    for (const [i, fl] of [[0, end > 0], [rings.length - 1, end < 0]]) {
      const r = rings[i];
      for (let k = 0; k < (n - 1) / 2; k++) M.q(r[k], r[k + 1], r[n - 2 - k], r[n - 1 - k], fl);
    }
    // bogies with their wheels in shadow, roof boxes
    for (const z of [2.0, 7.0]) M.box([{ c: [0, 0.24, end * z], h: [0.92, 0.2, 0.75] }], [6, 0, 0]);
    M.box([{ c: [0, 3.22, end * 3.2], h: [0.6, 0.12, 1.2] }], [6, 0, 0]);
  }
  M.box([{ c: [0, 1.7, 0], h: [1.02, 1.3, 0.32] }], [2, 0, 0], true); // the bellows
  // the pantograph: a hinged arm, its fork and the carbon strip on the wire
  const rod = (a, b, r) => {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(...d);
    const u = Math.abs(d[0]) > l * 0.8 ? [0, r, 0] : [r, 0, 0];
    const w = [(d[1] * u[2] - d[2] * u[1]) / l, (d[2] * u[0] - d[0] * u[2]) / l, (d[0] * u[1] - d[1] * u[0]) / l];
    const ids = [a, b].map((p) => [[1, 0], [-0.5, 0.87], [-0.5, -0.87]].map(([x, y]) => M.v([[0, 1, 2].map((k) => p[k] + u[k] * x + w[k] * y)], [6, 0, 0])));
    for (let k = 0; k < 3; k++) M.q(ids[0][k], ids[1][k], ids[1][(k + 1) % 3], ids[0][(k + 1) % 3], true);
  };
  M.box([{ c: [0, 3.2, -6.2], h: [0.5, 0.06, 0.55] }], [6, 0, 0]);
  for (const s of [-1, 1]) { rod([s * 0.34, 3.24, -5.75], [s * 0.2, 3.72, -6.75], 0.028); rod([s * 0.2, 3.72, -6.75], [s * 0.42, 4.24, -5.9], 0.022); }
  rod([-0.2, 3.72, -6.75], [0.2, 3.72, -6.75], 0.02);
  for (const z of [-6.0, -5.8]) rod([-0.8, 4.26, z], [0.8, 4.26, z], 0.025);
  return M.geometry();
}

// --------------------------------------------------------------- people
/** Smooth elliptical loft through rings [y, rx, rz, cz = 0, shade = 1, cx = 0]; closed at both ends when small. */
function loft(G, rings, seg, col = [1, 1, 1]) {
  const P = rings.map(([y, rx, rz, cz = 0, , cx = 0]) => {
    const r = [];
    for (let j = 0; j < seg; j++) {
      const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      r.push([cx + c * rx, y, cz + s * rz, c, s]);
    }
    return r;
  });
  const N = rings.map(([, rx, rz], i) => {
    const a = rings[Math.max(0, i - 1)], b = rings[Math.min(rings.length - 1, i + 1)];
    const dy = b[0] - a[0] || 1e-4, slope = -((b[1] - a[1]) + (b[2] - a[2])) / 2 / dy; // outward normal's y
    return P[i].map((p) => {
      let nx = p[3] / Math.max(rx, 0.004), nz = p[4] / Math.max(rz, 0.004);
      const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      const m = Math.hypot(1, slope);
      return [nx / m, slope / m, nz / m];
    });
  });
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < seg; j++) {
      const k = (j + 1) % seg, sh = ((rings[i][4] ?? 1) + (rings[i + 1][4] ?? 1)) / 2;
      G.color([col[0] * sh, col[1] * sh, col[2] * sh]);
      G.triN(P[i][j], P[i][k], P[i + 1][k], N[i][j], N[i][k], N[i + 1][k]);
      G.triN(P[i][j], P[i + 1][k], P[i + 1][j], N[i][j], N[i + 1][k], N[i + 1][j]);
    }
  }
}

/** Builds with Geo, tagging each part's vertices with aPart (see shaders/people.js). */
function partGeometry(build) {
  const G = new Geo({ emit: true });
  const parts = [];
  const part = (id, fn) => { const n0 = G.count; fn(G); parts.push([n0, G.count, id]); };
  build(G, part);
  const g = G.toGeometry();
  const a = new Float32Array(G.count);
  for (const [n0, n1, id] of parts) a.fill(id, n0, n1);
  g.setAttribute('aPart', new BufferAttribute(a, 1));
  return g;
}

/** Legs standing at rest: hip y 0.92, knee 0.50, sole 0. Tapered trousers over shoes with a pale sole. */
function legs(part, G) {
  for (const [id, x] of [[3, -0.082], [4, 0.082]]) {
    part(id, () => {
      loft(G, [[0.05, 0.03, 0.04, 0.012, 0.6, x], [0.075, 0.053, 0.066, 0.008, 0.85, x], [0.28, 0.055, 0.066, 0.014, 0.95, x], [0.44, 0.058, 0.066, 0.004, 1, x],
        [0.56, 0.064, 0.072, -0.004, 1, x], [0.74, 0.078, 0.09, 0, 0.92, x], [0.92, 0.084, 0.1, 0.004, 0.9, x]], 6);
      loft(G, [[-0.001, 0, 0, -0.045, 0.6, x], [0.0, 0.043, 0.125, -0.045, 1, x], [0.022, 0.046, 0.132, -0.045, 1, x]], 6, [0.75, 0.72, 0.68]);
      loft(G, [[0.022, 0.044, 0.128, -0.045, 1, x], [0.06, 0.043, 0.105, -0.03, 1, x], [0.1, 0.035, 0.05, 0.012, 1, x]], 6, [0.3, 0.28, 0.27]);
    });
  }
}

/** Head, neck and hair at (dy, dz); the crown is at y 1.76. */
function head(part, G, dy = 0, dz = 0, cap = true) {
  const R = (a) => a.map(([y, rx, rz, cz = 0, s = 1]) => [y + dy, rx, rz, cz + dz, s]);
  part(5, () => {
    loft(G, R([[1.44, 0.055, 0.055, 0.012, 0.9], [1.5, 0.049, 0.05, 0.004, 0.86], [1.55, 0.049, 0.052, -0.002, 0.82]]), 5);
    loft(G, R([[1.532, 0.022, 0.03, -0.045, 0.8], [1.548, 0.042, 0.055, -0.028, 0.92], [1.58, 0.057, 0.076, -0.014], [1.63, 0.067, 0.087, -0.006],
      [1.685, 0.071, 0.091, -0.002], [1.73, 0.063, 0.08, 0.004]]), 8);
    G.color([1, 1, 1]);
    G.tri([-0.013, 1.602 + dy, -0.088 + dz], [0.013, 1.602 + dy, -0.088 + dz], [0, 1.608 + dy, -0.112 + dz], [0, -1, -0.2]);
    for (const s of [-1, 1]) G.tri([s * 0.013, 1.602 + dy, -0.088 + dz], [0, 1.608 + dy, -0.112 + dz], [0, 1.655 + dy, -0.092 + dz], [s, 0.1, -0.5]);
  });
  if (cap) part(6, () => loft(G, R([[1.60, 0.05, 0.05, 0.05, 0.7], [1.635, 0.073, 0.07, 0.032, 0.85], [1.685, 0.079, 0.09, 0.014, 0.95], [1.725, 0.077, 0.093, 0.004],
    [1.755, 0.06, 0.074, 0.006], [1.775, 0.03, 0.036, 0.01, 1.1], [1.779, 0, 0, 0.01, 1.1]]), 8));
}

export function pedGeometry() {
  return partGeometry((G, part) => {
    legs(part, G);
    part(8, () => loft(G, [[0.815, 0.05, 0.05, 0, 0.8], [0.835, 0.12, 0.085, 0.002, 0.9], [0.92, 0.156, 0.11, 0.008, 0.95], [0.97, 0.15, 0.104, 0.002, 1]], 8));
    part(0, () => {
      // a jacket: hem, waist, chest, sloping shoulders, a collar; darker under the arms and at the hem
      loft(G, [[0.85, 0.164, 0.119, 0.006, 0.7], [0.875, 0.167, 0.121, 0.006, 0.92], [0.98, 0.158, 0.112, 0.004, 0.95], [1.09, 0.145, 0.102, 0.001, 0.92], [1.21, 0.156, 0.11, -0.002, 0.92], [1.32, 0.176, 0.118, -0.002, 0.95],
        [1.395, 0.186, 0.106, 0.002, 1], [1.432, 0.168, 0.088, 0.006, 1.05], [1.462, 0.115, 0.07, 0.01, 1.05], [1.48, 0.07, 0.06, 0.012, 1]], 9);
      loft(G, [[1.45, 0.076, 0.068, 0.012, 0.9], [1.505, 0.062, 0.06, 0.014, 1.0]], 6);
      G.color([0.6, 0.6, 0.6]);
      G.obox([0, 1.14, -0.114], [0.005, 0, 0], [0, 0.2, 0.004], [0, 0, 0.004], ['+z', '+y', '-y']); // the zip
    });
    for (const [sl, hd, s] of [[14, 16, -1], [15, 17, 1]]) {
      part(sl, () => loft(G, [[0.875, 0.036, 0.04, -0.004, 0.8, s * 0.222], [0.90, 0.041, 0.046, -0.004, 0.9, s * 0.221], [1.02, 0.045, 0.05, 0, 0.95, s * 0.216], [1.14, 0.049, 0.054, 0.004, 0.95, s * 0.21],
        [1.30, 0.05, 0.06, 0.002, 0.95, s * 0.197], [1.385, 0.046, 0.06, 0.003, 1, s * 0.186], [1.425, 0.032, 0.046, 0.005, 1.05, s * 0.168], [1.44, 0.01, 0.02, 0.006, 1.05, s * 0.15]], 6));
      part(hd, () => loft(G, [[0.755, 0.01, 0.02, -0.012, 0.85, s * 0.222], [0.79, 0.019, 0.034, -0.01, 0.95, s * 0.223], [0.84, 0.021, 0.036, -0.005, 0.95, s * 0.222], [0.885, 0.022, 0.026, -0.002, 0.8, s * 0.222]], 4));
    }
    head(part, G);
    part(9, () => loft(G, [[1.36, 0.03, 0.02, 0.085, 0.8], [1.40, 0.075, 0.034, 0.08, 0.9], [1.52, 0.086, 0.05, 0.062], [1.62, 0.084, 0.07, 0.044], [1.70, 0.072, 0.07, 0.03]], 7));
    part(13, () => loft(G, [[1.665, 0.01, 0.01, 0.112, 0.8], [1.69, 0.036, 0.032, 0.112], [1.72, 0.038, 0.036, 0.11], [1.745, 0.012, 0.012, 0.1, 1.1]], 5));
    part(10, () => loft(G, [[0.52, 0.215, 0.185, 0, 0.72], [0.535, 0.222, 0.192, 0, 0.95], [0.72, 0.198, 0.16, 0.002, 0.95], [0.90, 0.172, 0.125, 0.006, 1], [1.0, 0.158, 0.11, 0.004, 1]], 9));
    part(12, () => loft(G, [[0.60, 0.198, 0.168, 0.004, 0.66], [0.615, 0.203, 0.172, 0.004, 0.95], [0.80, 0.188, 0.145, 0.006, 0.95], [0.95, 0.176, 0.128, 0.006, 1], [1.10, 0.165, 0.117, 0.002, 1]], 9));
    part(11, () => {
      loft(G, [[1.43, 0.085, 0.08, 0.004, 0.85], [1.465, 0.092, 0.088, 0, 1], [1.51, 0.078, 0.078, 0.002, 0.95], [1.525, 0.055, 0.056, 0.004, 0.7]], 7);
      G.color([0.92, 0.92, 0.92]);
      G.obox([0.045, 1.31, -0.122], [0.034, 0, 0], [0, 0.13, 0.004], [0, 0, 0.008]);
    });
    part(1, () => {
      // a canvas tote on the shoulder: a soft body, two straps
      loft(G, [[0.80, 0.03, 0.12, 0.03, 0.7, 0.292], [0.815, 0.042, 0.145, 0.03, 0.9, 0.292], [0.95, 0.046, 0.15, 0.03, 1, 0.292], [1.09, 0.022, 0.15, 0.03, 1.05, 0.285]], 8, [0.42, 0.34, 0.24]);
      G.color([0.24, 0.17, 0.11]);
      for (const z of [-0.06, 0.12]) G.tube([[0.285, 1.08, z], [0.255, 1.28, z * 0.6 + 0.01], [0.19, 1.455, 0.012]], [0.009, 0.009, 0.009], 3);
    });
    part(2, () => {
      // an umbrella held up in the bent right hand: a shaft and eight bellied panels
      G.color([0.06, 0.055, 0.055]);
      G.beam([0.2, 1.22, -0.25], [0.1, 2.12, -0.06], 0.009);
      const c = [0.1, 2.1, -0.06], R = 0.56;
      const rim = (a, k, y) => [c[0] + Math.cos(a) * R * k, y, c[2] + Math.sin(a) * R * k];
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2, am = (a0 + a1) / 2;
        const n = (a, f) => { const l = Math.hypot(f, 1); return [Math.cos(a) * f / l, 1 / l, Math.sin(a) * f / l]; };
        const p0 = rim(a0, 1, 1.86), p1 = rim(a1, 1, 1.86), pm = rim(am, 0.93, 1.9), q0 = rim(a0, 0.6, 2.03), q1 = rim(a1, 0.6, 2.03);
        G.color([0.95, 0.95, 0.95]);
        G.triN(c, q0, q1, [0, 1, 0], n(a0, 0.4), n(a1, 0.4));
        G.triN(q0, p0, pm, n(a0, 0.4), n(a0, 0.9), n(am, 0.8)); G.triN(q0, pm, q1, n(a0, 0.4), n(am, 0.8), n(a1, 0.4)); G.triN(q1, pm, p1, n(a1, 0.4), n(am, 0.8), n(a1, 0.9));
        G.color([0.45, 0.45, 0.45]);
        G.tri([c[0], c[1] - 0.03, c[2]], p1, p0, [0, -1, 0]);
      }
    });
  });
}

/** A town bike, upright, wheels at z -0.55 and 0.55: round tyres, a diamond frame, swept bars, mudguards. */
function bicycle(G) {
  const loop = (z, R, r, n, seg, a0 = 0, a1 = Math.PI * 2) => {
    const pts = [];
    for (let i = 0; i <= n; i++) { const a = a0 + ((a1 - a0) * i) / n; pts.push([0, 0.34 + Math.sin(a) * R, z + Math.cos(a) * R]); }
    G.tube(pts, pts.map(() => r), seg);
  };
  const steel = lin(0x9a9ea2), rubber = lin(0x1c1b1b), paint = lin(0x2f3f3a);
  for (const z of [-0.55, 0.55]) {
    G.color(rubber); loop(z, 0.322, 0.02, 18, 4);
    G.color(steel); loop(z, 0.296, 0.009, 14, 3);
    for (let k = 0; k < 7; k++) { const a = (k / 7) * Math.PI * 2; G.tube([[0, 0.34, z], [0, 0.34 + Math.sin(a) * 0.29, z + Math.cos(a) * 0.29]], [0.0035, 0.0025], 3); }
    G.tube([[-0.05, 0.34, z], [0.05, 0.34, z]], [0.02, 0.02], 5);
    G.color(shade(paint, 0.8)); loop(z, 0.36, 0.022, 7, 3, z < 0 ? 0.2 : 0.1, z < 0 ? 2.4 : 2.9);
  }
  G.color(paint);
  const bb = [0, 0.30, 0.05], seat = [0, 0.80, 0.2], ht = [0, 0.90, -0.37], hb = [0, 0.70, -0.42];
  for (const [a, b, r] of [[seat, ht, 0.018], [hb, bb, 0.021], [bb, seat, 0.019], [hb, [0, 0.96, -0.355], 0.022]]) G.tube([a, b], [r, r], 5);
  for (const s of [-1, 1]) {
    G.tube([[s * 0.02, 0.30, 0.05], [s * 0.05, 0.34, 0.55]], [0.012, 0.01], 4);
    G.tube([[s * 0.015, 0.78, 0.2], [s * 0.05, 0.34, 0.55]], [0.011, 0.01], 4);
    G.tube([[s * 0.03, 0.70, -0.42], [s * 0.05, 0.34, -0.55]], [0.014, 0.011], 4);
  }
  G.color(steel);
  G.tube([seat, [0, 0.93, 0.235]], [0.012, 0.012], 5);
  G.tube([[0, 0.94, -0.36], [0, 1.02, -0.34]], [0.012, 0.012], 5);
  G.tube([[-0.27, 1.02, -0.27], [-0.15, 1.02, -0.36], [0, 1.02, -0.35], [0.15, 1.02, -0.36], [0.27, 1.02, -0.27]], [0.011, 0.011, 0.011, 0.011, 0.011], 5);
  G.color(lin(0x4a3022));
  G.obox([0, 0.945, 0.27], [0.08, 0, 0], [0, 0.025, 0], [0, 0, 0.08]); G.obox([0, 0.945, 0.15], [0.03, 0, 0], [0, 0.018, 0], [0, 0, 0.07]);
  G.color(lin(0xfff0d8)).emit(shade(lin(0xffe6c0), 1.4), 1); G.abox(0, 0.86, -0.44, 0.028, 0.028, 0.02); // lamps
  G.color(lin(0x8a1c18)).emit([0.7, 0.03, 0.02], 1); G.abox(0, 0.72, 0.3, 0.02, 0.025, 0.012); G.emit(null);
}

export function cyclistGeometry() {
  return partGeometry((G, part) => {
    part(7, () => {
      bicycle(G);
    });
    legs(part, G); // the shader seats and pedals them
    part(8, () => loft(G, [[0.93, 0.05, 0.06, 0.22, 0.6], [0.965, 0.14, 0.12, 0.215, 0.85], [1.03, 0.155, 0.115, 0.20, 1], [1.10, 0.145, 0.1, 0.18, 1]], 10));
    part(0, () => {
      // a back rounded toward the bars, arms down to the grips
      loft(G, [[1.03, 0.16, 0.115, 0.195, 0.85], [1.10, 0.155, 0.108, 0.175, 0.95], [1.24, 0.163, 0.112, 0.12, 0.95], [1.37, 0.178, 0.114, 0.055, 1], [1.455, 0.172, 0.1, 0.0, 1], [1.505, 0.13, 0.08, -0.03, 1.05], [1.54, 0.07, 0.06, -0.045, 1]], 11);
      G.color([0.95, 0.95, 0.95]);
      for (const s of [-1, 1]) G.tube([[s * 0.16, 1.47, -0.01], [s * 0.215, 1.38, -0.07], [s * 0.25, 1.2, -0.13], [s * 0.255, 1.07, -0.24]], [0.05, 0.053, 0.043, 0.034], 6);
    });
    part(16, () => { G.color([1, 1, 1]); for (const s of [-1, 1]) G.blob(s * 0.255, 1.035, -0.275, 0.03, 0.03, 0.045, 0, 0, 10, null, true); });
    head(part, G, 0.05, -0.07, false);
    part(6, () => loft(G, [[1.70, 0.07, 0.066, -0.045, 0.85], [1.76, 0.076, 0.088, -0.063, 1], [1.79, 0.07, 0.085, -0.07, 1]], 8));
    part(7, () => {
      loft(G, [[1.77, 0.082, 0.108, -0.072, 0.7], [1.785, 0.088, 0.118, -0.074, 0.95], [1.825, 0.081, 0.108, -0.068, 1], [1.862, 0.05, 0.07, -0.062, 1.1], [1.874, 0, 0, -0.06, 1.1]], 10, [0.5, 0.5, 0.49]);
      G.color([0.04, 0.04, 0.045]);
      for (const s of [-1, 1]) G.beam([s * 0.078, 1.77, -0.09], [s * 0.03, 1.605, -0.115], 0.005);
    });
  });
}

/** A walker's look (aPed.w): skin, hair colour, legwear, style (short / long hair / skirt / coat and bun), scarf. */
export function lookCode(r) {
  const sk = Math.floor(r() * 4), hc = Math.floor(r() * 4), lg = Math.floor(r() * 4), st = Math.floor(r() * 4), sc = r() < 0.25 ? 1 : 0;
  return 512 + sk + hc * 4 + lg * 16 + st * 64 + sc * 256; // 512: "this is a person" (an absent attribute reads 1)
}

// ---------------------------------------------------------------- birds
/**
 * A bird with its wings spread. o: {span (half), len, girth, fork (tail), cols: {back, belly, wing, tip, tail, head}, y, legs}
 * aWing = (0 body / 1 wing / 2 leg, sheen mask), see shaders/people.js.
 */
export function birdGeometry(o) {
  const G = new Geo(), tags = [];
  const tag = (kind, sheen, fn) => { const n0 = G.count; fn(); tags.push([n0, G.count, kind, sheen]); };
  const { span: S, len: L, girth: g, cols: C, y = 0 } = o;
  // the body: rings along z from the bill to the tail
  const ring = [[-0.60, 0.0, 0.02], [-0.52, 0.16, 0.03], [-0.44, 0.52, 0.12], [-0.34, 0.62, 0.12], [-0.22, 0.74, 0.02], [-0.02, 1.0, -0.02], [0.2, 0.82, 0.0], [0.42, 0.42, 0.06], [0.55, 0.2, 0.08]];
  const SEG = 7, P = ring.map(([z, k, up]) => Array.from({ length: SEG }, (_, j) => {
    const a = (j / SEG) * Math.PI * 2 + Math.PI / 2;
    return [Math.cos(a) * g * k, y + Math.sin(a) * g * k * 0.95 + up * g, z * L, Math.cos(a), Math.sin(a), 0];
  }));
  for (let i = 0; i < ring.length - 1; i++) {
    const sheen = o.sheen && i >= 2 && i <= 3 ? 1 : 0;
    tag(0, sheen, () => {
      for (let j = 0; j < SEG; j++) {
        const k = (j + 1) % SEG, a = P[i][j], b = P[i][k], c = P[i + 1][k], d = P[i + 1][j];
        const up = (a[4] + b[4]) / 2;
        G.color(i === 0 ? (C.bill ?? C.head) : i < 4 ? C.head : up > -0.1 ? C.back : C.belly);
        const n = (p, q) => { const sl = (ring[Math.max(0, q - 1)][1] - ring[Math.min(ring.length - 1, q + 1)][1]) * -0.5; const l = Math.hypot(1, sl); return [p[3] / l, p[4] / l, -sl / l]; };
        G.triN(a, b, c, n(a, i), n(b, i), n(c, i + 1)); G.triN(a, c, d, n(a, i), n(c, i + 1), n(d, i + 1));
      }
    });
  }
  tag(0, 0, () => { // the tail: a fan, or a fork
    G.color(C.tail);
    const t0 = 0.46 * L, t1 = (o.tail ?? 0.95) * L, w = (o.tailW ?? 0.3) * L, ty = y + 0.06 * g;
    const mid = t1 - (o.fork ?? -0.04) * L;
    G.tri([-g * 0.25, ty, t0], [-w, ty, t1], [0, ty + 0.004, mid], [0, 1, 0]); G.tri([g * 0.25, ty, t0], [w, ty, t1], [0, ty + 0.004, mid], [0, 1, 0]);
    G.tri([-g * 0.25, ty, t0], [g * 0.25, ty, t0], [0, ty + 0.004, mid], [0, 1, 0]);
  });
  // wings: [span 0..1, leading z, trailing z] a bent wrist, a swept hand
  const w = o.wing, wy = y + g * 0.45;
  for (const s of [-1, 1]) {
    tag(1, 0, () => {
      for (let i = 0; i < w.length - 1; i++) {
        const [u0, a0, b0] = w[i], [u1, a1, b1] = w[i + 1];
        const X = (u) => s * (0.035 + u * S), m0 = a0 + (b0 - a0) * 0.45, m1 = a1 + (b1 - a1) * 0.45, cam = 0.05 * S;
        const V = (u, z, h) => [X(u), wy + h * (1 - u), z * S];
        const front = u1 > 0.72 ? C.tip : C.wing, rearC = u1 > 0.72 ? C.tip : (C.flight ?? C.wing);
        G.color(front); G.quad(V(u0, a0, 0), V(u1, a1, 0), V(u1, m1, cam), V(u0, m0, cam), [0, 1, 0]);
        G.color(rearC); G.quad(V(u0, m0, cam), V(u1, m1, cam), V(u1, b1, 0), V(u0, b0, 0), [0, 1, 0]);
      }
    });
  }
  if (o.legs) tag(2, 0, () => { G.color(lin(0x8a4038)); for (const s of [-1, 1]) { G.beam([s * 0.025, 0.075, 0.03], [s * 0.028, 0.0, 0.02], 0.004); G.beam([s * 0.028, 0.004, 0.035], [s * 0.03, 0.004, -0.02], 0.004); } });
  const geo = G.toGeometry();
  const a = new Float32Array(G.count * 2);
  for (const [n0, n1, kind, sheen] of tags) for (let i = n0; i < n1; i++) { a[i * 2] = kind; a[i * 2 + 1] = sheen; }
  geo.setAttribute('aWing', new BufferAttribute(a, 2));
  return geo;
}

/** Long-winged gulls for the flocks (drawn pale grey over white, dark tips). */
export const gullGeometry = () => birdGeometry({
  span: 0.62, len: 0.46, girth: 0.068, tail: 0.8, tailW: 0.17,
  cols: { back: lin(0x8f949a), belly: lin(0xcfccc6), head: lin(0xd2cfc9), bill: lin(0x9a7a40), wing: lin(0x878d94), flight: lin(0x9ea2a6), tip: lin(0x2c2c2f), tail: lin(0xc8c6c1) },
  wing: [[0, -0.16, 0.17], [0.22, -0.2, 0.14], [0.44, -0.24, 0.07], [0.66, -0.17, 0.07], [0.85, -0.06, 0.09], [1, 0.11, 0.13]],
});

/** A town pigeon: slate back, pale wing with two dark bars, a neck with a green-violet sheen; it perches. */
export const pigeonGeometry = () => birdGeometry({
  span: 0.31, len: 0.3, girth: 0.062, tail: 0.92, tailW: 0.17, y: 0.115, legs: true, sheen: true,
  cols: { back: lin(0x74787f), belly: lin(0x80828a), head: lin(0x3f4550), bill: lin(0x2e2a2c), wing: lin(0x9a9ca2), flight: lin(0x55585f), tip: lin(0x3a3c42), tail: lin(0x4a4d55) },
  wing: [[0, -0.24, 0.3], [0.24, -0.32, 0.26], [0.44, -0.38, 0.18], [0.7, -0.22, 0.16], [0.88, -0.04, 0.18], [1, 0.16, 0.24]],
});

// ----------------------------------------------------------------- boat
/** A clinker-built wooden launch: sheer, flare, thwarts, a lantern on a post (its water glow is a decal). Bow -Z. */
export function boatGeometry() {
  const G = new Geo({ emit: true });
  // stations bow to stern: [z, half beam, keel y, gunwale y]
  const S = [[-2.72, 0.02, 0.02, 0.62], [-2.3, 0.33, -0.14, 0.55], [-1.6, 0.62, -0.2, 0.47], [-0.6, 0.80, -0.22, 0.42], [0.5, 0.82, -0.22, 0.41], [1.6, 0.74, -0.2, 0.44], [2.35, 0.60, -0.14, 0.49]];
  const prof = [[0, 0], [0.42, 0.10], [0.74, 0.34], [0.92, 0.66], [1, 1]];
  const pt = (s, [px, py], x, inn = 0) => [x * Math.max(0, s[1] * px - inn), s[2] + (s[3] - s[2]) * py + inn * 0.6, s[0]];
  const paint = [[0.05, 0.05, 0.05], [0.85, 0.85, 0.85], [0.95, 0.95, 0.95], [1, 1, 1]];
  for (const x of [-1, 1]) {
    for (let i = 0; i < S.length - 1; i++) {
      for (let k = 0; k < prof.length - 1; k++) {
        const a = pt(S[i], prof[k], x), b = pt(S[i + 1], prof[k], x), c = pt(S[i + 1], prof[k + 1], x), d = pt(S[i], prof[k + 1], x);
        G.color(paint[k]).quad(a, b, c, d, [x, -0.3, i < 2 ? -0.5 : 0]);
        const ai = pt(S[i], prof[k], x, 0.035), bi = pt(S[i + 1], prof[k], x, 0.035), ci = pt(S[i + 1], prof[k + 1], x, 0.035), di = pt(S[i], prof[k + 1], x, 0.035);
        G.color(shade(lin(0x7a5638), 0.55 + 0.12 * k)).quad(ai, bi, ci, di, [-x, 0.6, 0]);
      }
      // the varnished gunwale and a rubbing strake
      const a = pt(S[i], [1, 1], x), b = pt(S[i + 1], [1, 1], x);
      G.color(lin(0x8a5c36)).beam([a[0], a[1] + 0.01, a[2]], [b[0], b[1] + 0.01, b[2]], 0.032);
    }
    const st = S[S.length - 1]; // the transom
    G.color(lin(0x7a4c2c));
    for (let k = 0; k < prof.length - 1; k++) { const a = pt(st, prof[k], x), b = pt(st, prof[k + 1], x); G.quad([0, a[1], a[2]], a, b, [0, b[1], b[2]], [0, 0, 1]); G.quad([0, a[1], a[2] - 0.04], [a[0], a[1], a[2] - 0.04], [b[0], b[1], b[2] - 0.04], [0, b[1], b[2] - 0.04], [0, 0, -1]); }
  }
  // floor boards from flank to flank, above the waterline
  const inner = (s, y) => { let x = 0; for (let k = 0; k < prof.length - 1; k++) { const a = pt(s, prof[k], 1, 0.03), b = pt(s, prof[k + 1], 1, 0.03); if (y >= a[1] && y <= b[1]) x = a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]); } return x + 0.02; };
  for (let i = 0; i < S.length - 1; i++) {
    const x0 = inner(S[i], 0.1), x1 = inner(S[i + 1], 0.1), n = 5;
    for (let k = 0; k < n; k++) {
      const u0 = (k / n) * 2 - 1, u1 = ((k + 1) / n) * 2 - 1;
      G.color(shade(lin(0x6e5238), 0.8 + 0.14 * ((k * 2) % 3))).quad([x0 * u0, 0.1, S[i][0]], [x1 * u0, 0.1, S[i + 1][0]], [x1 * u1, 0.1, S[i + 1][0]], [x0 * u1, 0.1, S[i][0]], [0, 1, 0]);
    }
  }
  for (const z of [-1.35, -0.1, 1.2]) { G.color(lin(0x9a6c42)); G.abox(0, 0.24, z, 0.7, 0.018, 0.14); }
  G.color(lin(0x8a6a48));                                                               // oars shipped along the thwarts
  for (const s of [-1, 1]) { G.beam([s * 0.2, 0.29, -1.45], [s * 0.3, 0.3, 1.5], 0.02); G.obox([s * 0.31, 0.3, 1.75], [0.06, 0, 0], [0, 0.008, 0], [0, 0, 0.28]); }
  G.color(lin(0x3a3230)); G.cyl(0, 0.2, 2.1, 0.022, 0.018, 1.15, 5, false);           // the stern lantern
  G.color(lin(0x2a2624)); G.cyl(0, 1.56, 2.1, 0.09, 0.02, 0.08, 6); G.cyl(0, 1.32, 2.1, 0.06, 0.07, 0.03, 6);
  G.color(lin(0xffdca8)).emit(shade(lin(0xffc27a), 1.6), 1); G.cyl(0, 1.35, 2.1, 0.052, 0.06, 0.21, 6); G.emit(null);
  return G.toGeometry();
}

/** Tram rails along line {x, z0, z1}: grooved steel, polished where the wheels run. */
export function railGeometry(line) {
  const G = new Geo({ emit: true });
  const { x, z0, z1 } = line, zc = (z0 + z1) / 2, hz = Math.abs(z1 - z0) / 2;
  for (const s of [-0.72, 0.72]) {
    G.color(lin(0x2e2b29)); G.box(x + s, zc, 0, -1, hz, 0.06, 0.0, 0.034, ['-y']);
    G.color(lin(0xa8a49c)); G.box(x + s - Math.sign(s) * -0.012, zc, 0, -1, hz, 0.024, 0.034, 0.042, ['-y']);
  }
  return G.toGeometry();
}
