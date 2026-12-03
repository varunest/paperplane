// A tiny geometry accumulator: flat-shaded triangles with vertex colours and
// optional custom attributes, flushed into one BufferGeometry per chunk and
// material (so each chunk is a handful of draw calls).
//
// Sway: any builder can carry an `aSway` (amount, phase) attribute. Cloth
// builders ({sway:true}) always have it; others create it lazily the first
// time something sways (tree crowns, awning valances), back-filled with zeros.
// Set `G.swayK` (amount) and `G.s[1]` (phase) around the swaying parts.
//
// Anchors: `G.anchor(kind, data)` records points of interest (chimneys,
// perches, blossom crowns, sidewalks...) that end up in the geometry's
// userData.anchors, so the moving life can find them in the built meshes.
import { BufferGeometry, BufferAttribute, Color, IcosahedronGeometry, Box3, Sphere, Vector3 } from 'three';

const _c = new Color();

/** Linear-space [r,g,b] from an sRGB hex. */
export function lin(hex) {
  _c.setHex(hex);
  return [_c.r, _c.g, _c.b];
}

/** Multiply / jitter a linear colour. */
export function shade(rgb, k, jitter = 0, rnd = Math.random) {
  const j = jitter ? 1 + (rnd() - 0.5) * 2 * jitter : 1;
  return [rgb[0] * k * j, rgb[1] * k * j, rgb[2] * k * j];
}

export function mixRGB(a, b, t) {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

// unit icosahedron triangles (detail 0 and 1), non-indexed, with a unique-vertex id per corner
const ICO = [0, 1].map((d) => {
  const g = new IcosahedronGeometry(1, d);
  const pos = Array.from(g.attributes.position.array);
  const ids = [];
  const seen = new Map();
  for (let i = 0; i < pos.length; i += 3) {
    const key = `${pos[i].toFixed(3)},${pos[i + 1].toFixed(3)},${pos[i + 2].toFixed(3)}`;
    let id = seen.get(key);
    if (id === undefined) { id = seen.size; seen.set(key, id); }
    ids.push(id);
  }
  return { pos, ids, n: seen.size };
});

// growable Float32 buffer. Growing a big one (a near tile's props reach ~500k
// vertices, five attributes) used to copy tens of MB in one go, a 3-8 ms hitch in a
// time-sliced build. Now the old contents move over in small slices as more
// vertices are written (new writes always land past them), finished on view().
const SLICE = 65536;      // floats moved per slice
const SLICE_EVERY = 4096; // floats written between slices
class Buf {
  constructor(n) { this.a = new Float32Array(n); this.i = 0; this.prev = null; this.done = 0; this.tick = 0; }
  room(k) {
    if (this.prev && (this.tick += k) >= SLICE_EVERY) { this.tick = 0; this._move(SLICE); }
    if (this.i + k <= this.a.length) return;
    this._move(Infinity);
    let cap = this.a.length * 2;
    while (cap < this.i + k) cap *= 2;
    const b = new Float32Array(cap);
    if (this.i <= SLICE) b.set(this.a.subarray(0, this.i));
    else { this.prev = this.a; this.done = 0; this.end = this.i; this.tick = 0; }
    this.a = b;
  }
  _move(n) {
    const p = this.prev;
    if (!p) return;
    const e = Math.min(this.end, this.done + n);
    this.a.set(p.subarray(this.done, e), this.done);
    this.done = e;
    if (e >= this.end) this.prev = null;
  }
  view() { this._move(Infinity); return this.a.subarray(0, this.i); }
}

// box corner i: bit0 = +X, bit1 = +Y, bit2 = +Z
const OBOX_K = new Float64Array(24);
const OBOX_FACES = [
  { name: '+x', axis: 0, sign: 1, idx: [1, 3, 7, 5] },
  { name: '-x', axis: 0, sign: -1, idx: [0, 4, 6, 2] },
  { name: '+y', axis: 1, sign: 1, idx: [2, 6, 7, 3] },
  { name: '-y', axis: 1, sign: -1, idx: [0, 1, 5, 4] },
  { name: '+z', axis: 2, sign: 1, idx: [4, 5, 7, 6] },
  { name: '-z', axis: 2, sign: -1, idx: [0, 2, 3, 1] },
];

export class Geo {
  /** opts: {facade, emit, sway} select which extra attributes are written. */
  constructor(opts = {}) {
    this.opts = opts;
    const n = 3 * 4096;
    this.pos = new Buf(n); this.nor = new Buf(n); this.col = new Buf(n);
    this.fac = opts.facade ? new Buf(4096 * 4) : null;
    this.win = opts.facade ? new Buf(4096 * 4) : null;
    this.em = opts.emit ? new Buf(4096 * 4) : null;
    this.sw = opts.sway ? new Buf(4096 * 2) : null;
    this.n = 0;
    this.c = [1, 1, 1];
    this.e = [0, 0, 0, 0];
    this.f = [0, 0, 1, 1];
    this.w = [0, 0.5, 0.5, 0];
    this.s = [0, 0];
    this.swayK = 0;
    this.anchors = null;
  }

  /** Record a point of interest (see the header). */
  anchor(kind, data) {
    if (!this.anchors) this.anchors = {};
    (this.anchors[kind] ??= []).push(data);
    return this;
  }

  /** Start a lazily created sway buffer (zeros for every vertex so far). */
  _startSway(before) {
    this.sw = new Buf(Math.max(4096 * 2, before * 4));
    this.sw.i = before * 2; // Float32Array starts zeroed
  }

  get count() { return this.n; }

  color(rgb) { this.c = rgb; return this; }
  hex(h) { this.c = lin(h); return this; }
  emit(rgb = null, channel = 0) {
    this.e = rgb ? [rgb[0], rgb[1], rgb[2], channel] : [0, 0, 0, 0];
    return this;
  }

  /** push one vertex; fu/fv are facade uv (only used with opts.facade), sw = sway amount */
  v(x, y, z, nx, ny, nz, fu = 0, fv = 0, sw = 0) {
    this.n++;
    const P = this.pos, N = this.nor, Co = this.col;
    P.room(3); N.room(3); Co.room(3);
    let a = P.a, i = P.i; a[i] = x; a[i + 1] = y; a[i + 2] = z; P.i = i + 3;
    a = N.a; i = N.i; a[i] = nx; a[i + 1] = ny; a[i + 2] = nz; N.i = i + 3;
    a = Co.a; i = Co.i; const c = this.c; a[i] = c[0]; a[i + 1] = c[1]; a[i + 2] = c[2]; Co.i = i + 3;
    if (this.fac) {
      const F = this.fac, W = this.win;
      F.room(4); W.room(4);
      a = F.a; i = F.i; a[i] = fu || 0; a[i + 1] = fv || 0; a[i + 2] = this.f[2]; a[i + 3] = this.f[3]; F.i = i + 4;
      a = W.a; i = W.i; const w = this.w; a[i] = w[0]; a[i + 1] = w[1]; a[i + 2] = w[2]; a[i + 3] = w[3]; W.i = i + 4;
    }
    if (this.em) {
      const E = this.em; E.room(4);
      a = E.a; i = E.i; const e = this.e; a[i] = e[0]; a[i + 1] = e[1]; a[i + 2] = e[2]; a[i + 3] = e[3]; E.i = i + 4;
    }
    const k = sw || this.swayK;
    if (k && !this.sw) this._startSway(this.n - 1); // this vertex is written below
    if (this.sw) {
      const S = this.sw; S.room(2);
      a = S.a; i = S.i; a[i] = k; a[i + 1] = this.s[1]; S.i = i + 2;
    }
  }

  /** Triangle; if `out` (a direction) is given the winding is flipped to face it. */
  tri(a, b, c, out, uvA, uvB, uvC, swA = 0, swB = 0, swC = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) return;
    nx /= len; ny /= len; nz /= len;
    if (out && nx * out[0] + ny * out[1] + nz * out[2] < 0) {
      [b, c] = [c, b];
      [uvB, uvC] = [uvC, uvB];
      [swB, swC] = [swC, swB];
      nx = -nx; ny = -ny; nz = -nz;
    }
    this.v(a[0], a[1], a[2], nx, ny, nz, uvA?.[0], uvA?.[1], swA);
    this.v(b[0], b[1], b[2], nx, ny, nz, uvB?.[0], uvB?.[1], swB);
    this.v(c[0], c[1], c[2], nx, ny, nz, uvC?.[0], uvC?.[1], swC);
  }

  /** Quad a,b,c,d (in order around the edge). */
  quad(a, b, c, d, out, uva, uvb, uvc, uvd) {
    this.tri(a, b, c, out, uva, uvb, uvc);
    this.tri(a, c, d, out, uva, uvc, uvd);
  }

  /**
   * Oriented box: centre c, half-extent vectors X, Y, Z (any orientation).
   * skip: set of face names to omit ('-y' for the bottom, etc.).
   * Fast path: corners and face normals computed once, vertices written directly
   * (boxes are most of a city's triangles).
   */
  obox(c, X, Y, Z, skip = null) {
    const K = OBOX_K;
    for (let i = 0; i < 8; i++) {
      const sx = (i & 1) ? 1 : -1, sy = (i & 2) ? 1 : -1, sz = (i & 4) ? 1 : -1;
      K[i * 3] = c[0] + X[0] * sx + Y[0] * sy + Z[0] * sz;
      K[i * 3 + 1] = c[1] + X[1] * sx + Y[1] * sy + Z[1] * sz;
      K[i * 3 + 2] = c[2] + X[2] * sx + Y[2] * sy + Z[2] * sz;
    }
    for (let f = 0; f < 6; f++) {
      const F = OBOX_FACES[f];
      if (skip && skip.includes(F.name)) continue;
      const A = F.axis === 0 ? X : F.axis === 1 ? Y : Z;
      let nx = A[0] * F.sign, ny = A[1] * F.sign, nz = A[2] * F.sign;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-12) { // degenerate along this axis: fall back to the generic path
        this.quad(...F.idx.map((i) => [K[i * 3], K[i * 3 + 1], K[i * 3 + 2]]), [nx, ny, nz]);
        continue;
      }
      nx /= l; ny /= l; nz /= l;
      // winding from the corner order; flip if it faces inward
      const i0 = F.idx[0] * 3, i1 = F.idx[1] * 3, i2 = F.idx[2] * 3, i3 = F.idx[3] * 3;
      const ux = K[i1] - K[i0], uy = K[i1 + 1] - K[i0 + 1], uz = K[i1 + 2] - K[i0 + 2];
      const vx = K[i2] - K[i0], vy = K[i2 + 1] - K[i0 + 1], vz = K[i2 + 2] - K[i0 + 2];
      const cxn = uy * vz - uz * vy, cyn = uz * vx - ux * vz, czn = ux * vy - uy * vx;
      if (cxn * cxn + cyn * cyn + czn * czn < 1e-24) continue; // zero-area face
      const flip = cxn * nx + cyn * ny + czn * nz < 0;
      const order = flip ? [i0, i2, i1, i0, i3, i2] : [i0, i1, i2, i0, i2, i3];
      for (let k = 0; k < 6; k++) {
        const j = order[k];
        this.v(K[j], K[j + 1], K[j + 2], nx, ny, nz);
      }
    }
  }

  /**
   * Upright box with a horizontal along-axis (ax, az): centre x,z, y from y0 to y1.
   * ha = half length along (ax, az), hb = half width across.
   */
  box(x, z, ax, az, ha, hb, y0, y1, skip = ['-y']) {
    const hy = (y1 - y0) / 2;
    this.obox([x, y0 + hy, z], [ax * ha, 0, az * ha], [0, hy, 0], [-az * hb, 0, ax * hb], skip);
  }

  /** Axis-aligned-ish small box helper (yaw 0). */
  abox(x, y, z, hx, hy, hz, skip = null) {
    this.obox([x, y, z], [hx, 0, 0], [0, hy, 0], [0, 0, hz], skip);
  }

  /** Vertical (optionally tapered) cylinder / cone. */
  cyl(x, y0, z, r0, r1, h, seg = 6, capTop = true, capBottom = false) {
    const y1 = y0 + h;
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const out = [Math.cos((a0 + a1) / 2), 0, Math.sin((a0 + a1) / 2)];
      this.quad(
        [x + c0 * r0, y0, z + s0 * r0], [x + c1 * r0, y0, z + s1 * r0],
        [x + c1 * r1, y1, z + s1 * r1], [x + c0 * r1, y1, z + s0 * r1], out,
      );
      if (capTop && r1 > 0) this.tri([x, y1, z], [x + c0 * r1, y1, z + s0 * r1], [x + c1 * r1, y1, z + s1 * r1], [0, 1, 0]);
      if (capBottom && r0 > 0) this.tri([x, y0, z], [x + c1 * r0, y0, z + s1 * r0], [x + c0 * r0, y0, z + s0 * r0], [0, -1, 0]);
    }
  }

  /** Lumpy ellipsoid (foliage, bushes, bulbs). detail 0 = 20 faces, 1 = 80 faces. */
  blob(x, y, z, rx, ry, rz, detail = 1, jitter = 0.18, seed = 1, colorFn = null, smooth = false) {
    const { pos: src, ids, n } = ICO[detail];
    let h = seed >>> 0;
    const rnd = () => {
      h = (h + 0x6d2b79f5) >>> 0;
      let t = Math.imul(h ^ (h >>> 15), h | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const jit = new Float32Array(n);
    for (let i = 0; i < n; i++) jit[i] = 1 + (rnd() - 0.5) * 2 * jitter;
    const P = (i) => {
      const k = jit[ids[i / 3]];
      return [x + src[i] * rx * k, y + src[i + 1] * ry * k, z + src[i + 2] * rz * k];
    };
    const base = this.c;
    for (let i = 0; i < src.length; i += 9) {
      const a = P(i), b = P(i + 3), c = P(i + 6);
      if (colorFn) this.c = colorFn((a[1] + b[1] + c[1]) / 3 - y, rnd);
      const cx = (a[0] + b[0] + c[0]) / 3 - x, cy = (a[1] + b[1] + c[1]) / 3 - y, cz = (a[2] + b[2] + c[2]) / 3 - z;
      if (!smooth) { this.tri(a, b, c, [cx, cy, cz]); continue; }
      // soft shading: ellipsoid normals per corner (no facets)
      let A = a, B = b, Cc = c;
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      if (fx * cx + fy * cy + fz * cz < 0) { B = c; Cc = b; }
      for (const q of [A, B, Cc]) {
        let nx = (q[0] - x) / Math.max(rx * rx, 1e-8), ny = (q[1] - y) / Math.max(ry * ry, 1e-8), nz = (q[2] - z) / Math.max(rz * rz, 1e-8);
        const l = Math.hypot(nx, ny, nz);
        if (l > 1e-12) this.v(q[0], q[1], q[2], nx / l, ny / l, nz / l);
        else this.v(q[0], q[1], q[2], 0, 1, 0);
      }
    }
    this.c = base;
  }

  /** Thin box between two points (wires, rails, ropes). */
  beam(a, b, r) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return;
    const X = [dx / 2, dy / 2, dz / 2];
    // a perpendicular pair
    let px = -dz, py = 0, pz = dx;
    let pl = Math.hypot(px, py, pz);
    if (pl < 1e-6) { px = 1; py = 0; pz = 0; pl = 1; }
    px /= pl; py /= pl; pz /= pl;
    const ux = dx / len, uy = dy / len, uz = dz / len;
    const qx = uy * pz - uz * py, qy = uz * px - ux * pz, qz = ux * py - uy * px;
    this.obox([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], X, [px * r, py * r, pz * r], [qx * r, qy * r, qz * r], ['+x', '-x']);
  }

  isEmpty() { return this.n === 0; }

  toGeometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.pos.view(), 3));
    g.setAttribute('normal', new BufferAttribute(this.nor.view(), 3));
    g.setAttribute('color', new BufferAttribute(this.col.view(), 3));
    if (this.fac) {
      g.setAttribute('aFacade', new BufferAttribute(this.fac.view(), 4));
      g.setAttribute('aWin', new BufferAttribute(this.win.view(), 4));
    }
    if (this.em) g.setAttribute('aEmit', new BufferAttribute(this.em.view(), 4));
    if (this.sw) g.setAttribute('aSway', new BufferAttribute(this.sw.view(), 2));
    if (this.anchors) g.userData.anchors = this.anchors;
    // bounds in one pass (computeBoundingSphere walks the data twice)
    const p = this.pos.view(), n = this.pos.i;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i += 3) {
      const x = p[i], y = p[i + 1], z = p[i + 2];
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    g.boundingBox = new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1));
    g.boundingSphere = new Sphere(
      new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
      Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2,
    );
    return g;
  }
}
