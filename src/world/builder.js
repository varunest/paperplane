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
//
// Surfaces: `G.surf(SURF.WOOD, a, b, c)` says what the next vertices are made of
// (kinds: surf.js; shaders/surface.js draws them). Four bytes a vertex, and only once a builder uses
// it: without it everything is SURF.PLAIN.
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
  constructor(n, T = Float32Array) { this.T = T; this.a = new T(n); this.i = 0; this.prev = null; this.done = 0; this.tick = 0; }
  room(k) {
    if (this.prev && (this.tick += k) >= SLICE_EVERY) { this.tick = 0; this._move(SLICE); }
    if (this.i + k <= this.a.length) return;
    this._move(Infinity);
    let cap = this.a.length * 2;
    while (cap < this.i + k) cap *= 2;
    const b = new this.T(cap);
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
    // staggered starting sizes: the buffers double at different vertex counts, so
    // a big tile never pays for five large reallocations in the same time slice
    const n = 3 * 4096;
    const st = (k, i) => Math.round(k * 2 ** (i / 6));
    this.pos = new Buf(n); this.nor = new Buf(st(n, 1)); this.col = new Buf(st(n, 2));
    this.fac = opts.facade ? new Buf(st(4096 * 4, 3)) : null;
    this.win = opts.facade ? new Buf(st(4096 * 4, 4)) : null;
    this.em = opts.emit ? new Buf(st(4096 * 4, 5)) : null;
    this.sw = opts.sway ? new Buf(st(4096 * 2, 3)) : null;
    this.lf = null;   // lazy: foliage card (u, v, kind), see card()
    this.L = null;
    this.su = null;   // lazy: surface kind + three parameters, packed in 4 bytes, see surf()
    this.sf = 0;
    this.n = 0;
    this.c = [1, 1, 1];
    this.e = [0, 0, 0, 0];
    this.f = [0, 0, 1, 1];
    this.w = [0, 0.5, 0.5, 0];
    this.s = [0, 0];
    this.swayK = 0;
    this.anchors = null;
    this.bx0 = Infinity; this.by0 = Infinity; this.bz0 = Infinity;
    this.bx1 = -Infinity; this.by1 = -Infinity; this.bz1 = -Infinity;
  }

  /** Record a point of interest (see the header). */
  anchor(kind, data) {
    if (!this.anchors) this.anchors = {};
    (this.anchors[kind] ??= []).push(data);
    return this;
  }

  /** Start a lazily created sway buffer (zeros for every vertex so far). */
  _startSway(before) {
    this.sw = new Buf(Math.max(Math.round(4096 * 2 * 2 ** 0.5), before * 4));
    this.sw.i = before * 2; // Float32Array starts zeroed
  }

  get count() { return this.n; }

  color(rgb) { this.c = rgb; return this; }
  hex(h) { this.c = lin(h); return this; }
  emit(rgb = null, channel = 0) {
    this.e = rgb ? [rgb[0], rgb[1], rgb[2], channel] : [0, 0, 0, 0];
    return this;
  }

  /** What the next vertices are made of: a SURF kind and three byte parameters (0..255). */
  surf(kind = 0, a = 0, b = 0, c = 0) {
    this.sf = (kind & 255) | ((a & 255) << 8) | ((b & 255) << 16) | ((c & 255) << 24);
    return this;
  }

  /** push one vertex; fu/fv are facade uv (only used with opts.facade), sw = sway amount */
  v(x, y, z, nx, ny, nz, fu = 0, fv = 0, sw = 0) {
    this.n++;
    // running bounds (toGeometry needs no pass over a big tile's vertices)
    if (x < this.bx0) this.bx0 = x; if (x > this.bx1) this.bx1 = x;
    if (y < this.by0) this.by0 = y; if (y > this.by1) this.by1 = y;
    if (z < this.bz0) this.bz0 = z; if (z > this.bz1) this.bz1 = z;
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
    if (this.L || this.lf) {
      if (!this.lf) { this.lf = new Buf(Math.max(4096 * 3, this.n * 6)); this.lf.i = (this.n - 1) * 3; }
      const Lb = this.lf; Lb.room(3);
      a = Lb.a; i = Lb.i; const l = this.L;
      if (l) { a[i] = l[0]; a[i + 1] = l[1]; a[i + 2] = l[2]; } else { a[i] = 0; a[i + 1] = 0; a[i + 2] = 0; }
      Lb.i = i + 3;
    }
    if (this.sf || this.su) {
      if (!this.su) { this.su = new Buf(Math.max(5000, this.n * 2), Int32Array); this.su.i = this.n - 1; }
      const U = this.su; U.room(1);
      U.a[U.i++] = this.sf;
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

  /**
   * Triangle with its own (soft) corner normals; the winding is flipped to face
   * their sum. sw*: per-corner sway (0: the builder's swayK).
   */
  triN(a, b, c, na, nb, nc, swA = 0, swB = 0, swC = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    if (fx * fx + fy * fy + fz * fz < 1e-18) return;
    if (fx * (na[0] + nb[0] + nc[0]) + fy * (na[1] + nb[1] + nc[1]) + fz * (na[2] + nb[2] + nc[2]) < 0) {
      [b, c] = [c, b]; [nb, nc] = [nc, nb]; [swB, swC] = [swC, swB];
    }
    this.v(a[0], a[1], a[2], na[0], na[1], na[2], 0, 0, swA);
    this.v(b[0], b[1], b[2], nb[0], nb[1], nb[2], 0, 0, swB);
    this.v(c[0], c[1], c[2], nc[0], nc[1], nc[2], 0, 0, swC);
  }

  /**
   * A foliage card: a quad of corners c[0..3] (counter-clockwise seen from its
   * front), drawn from both sides, cut into leaves in the props fragment shader
   * (aLeaf = card uv and the leaf kind). n[0..3]: per-corner (foliage) normals,
   * used for both sides so a crown shades as one soft volume. sw[0..3]: sway.
   */
  card(c, n, kind, sw = [0, 0, 0, 0]) {
    const uv = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const L = this.L;
    const vtx = (k) => { this.L = [uv[k][0], uv[k][1], kind]; this.v(c[k][0], c[k][1], c[k][2], n[k][0], n[k][1], n[k][2], 0, 0, sw[k]); };
    for (const k of [0, 1, 2, 0, 2, 3]) vtx(k);
    for (const k of [0, 2, 1, 0, 3, 2]) vtx(k);
    this.L = L;
  }

  /**
   * A smooth tapered tube through points (trunks, limbs, stems, scrolls): rings
   * of `seg` sides, parallel-transported (no twist), soft normals.
   * rad: radius per point; sway (optional): per-point sway amount;
   * colorFn(i, j) (optional): colour of the quad between rings i, i+1 at side j.
   */
  tube(pts, rad, seg = 6, sway = null, colorFn = null) {
    const n = pts.length;
    if (n < 2) return;
    const rings = [];
    let ux = 0, uy = 0, uz = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[Math.min(n - 1, i + 1)], q = pts[Math.max(0, i - 1)];
      let tx = p[0] - q[0], ty = p[1] - q[1], tz = p[2] - q[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl; ty /= tl; tz /= tl;
      if (i === 0) {
        // any vector across the first tangent
        if (Math.abs(ty) < 0.9) { ux = tz; uy = 0; uz = -tx; } else { ux = 0; uy = -tz; uz = ty; }
      }
      // transport the previous u onto this ring's plane
      const d = ux * tx + uy * ty + uz * tz;
      ux -= tx * d; uy -= ty * d; uz -= tz * d;
      const ul = Math.hypot(ux, uy, uz) || 1;
      ux /= ul; uy /= ul; uz /= ul;
      const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
      const ring = [];
      const r = rad[i];
      for (let j = 0; j < seg; j++) {
        const a = (j / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const nx = ux * ca + wx * sa, ny = uy * ca + wy * sa, nz = uz * ca + wz * sa;
        ring.push([pts[i][0] + nx * r, pts[i][1] + ny * r, pts[i][2] + nz * r, nx, ny, nz]);
      }
      rings.push(ring);
    }
    const base = this.c;
    for (let i = 0; i < n - 1; i++) {
      const A = rings[i], B = rings[i + 1];
      const sa = sway ? sway[i] : 0, sb = sway ? sway[i + 1] : 0;
      for (let j = 0; j < seg; j++) {
        const j1 = (j + 1) % seg;
        if (colorFn) this.c = colorFn(i, j);
        const a0 = A[j], a1 = A[j1], b0 = B[j], b1 = B[j1];
        this.triN(a0, a1, b1, [a0[3], a0[4], a0[5]], [a1[3], a1[4], a1[5]], [b1[3], b1[4], b1[5]], sa, sa, sb);
        this.triN(a0, b1, b0, [a0[3], a0[4], a0[5]], [b1[3], b1[4], b1[5]], [b0[3], b0[4], b0[5]], sa, sb, sb);
      }
    }
    this.c = base;
  }

  /**
   * A leaf clump: a lumpy ellipsoid like blob(smooth), but its normals lean
   * toward the normals of an enclosing crown ellipsoid (crown = {x, y, z, rx,
   * ry, rz, k}; k 0 = the clump's own, 1 = the crown's), so many clumps shade
   * as one soft volume while their outlines stay leafy.
   */
  clump(x, y, z, rx, ry, rz, detail, jitter, seed, colorFn, crown) {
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
    const k = crown ? crown.k : 0;
    const P = [], N = [];
    for (let i = 0; i < src.length; i += 3) {
      const j = jit[ids[i / 3]];
      const px = x + src[i] * rx * j, py = y + src[i + 1] * ry * j, pz = z + src[i + 2] * rz * j;
      let nx = src[i] / rx, ny = src[i + 1] / ry, nz = src[i + 2] / rz;
      let l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      if (k) {
        let cx = (px - crown.x) / (crown.rx * crown.rx), cy = (py - crown.y) / (crown.ry * crown.ry), cz = (pz - crown.z) / (crown.rz * crown.rz);
        l = Math.hypot(cx, cy, cz) || 1;
        nx = nx * (1 - k) + (cx / l) * k; ny = ny * (1 - k) + (cy / l) * k; nz = nz * (1 - k) + (cz / l) * k;
        l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
      }
      P.push([px, py, pz]); N.push([nx, ny, nz]);
    }
    const base = this.c;
    for (let t = 0; t < P.length; t += 3) {
      if (colorFn) this.c = colorFn((P[t][1] + P[t + 1][1] + P[t + 2][1]) / 3 - y, rnd);
      // wind outward from the clump centre (the soft normals may lean away from it)
      const a = P[t], b = P[t + 1], c = P[t + 2];
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
      const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
      const ox = (a[0] + b[0] + c[0]) / 3 - x, oy = (a[1] + b[1] + c[1]) / 3 - y, oz = (a[2] + b[2] + c[2]) / 3 - z;
      if (fx * ox + fy * oy + fz * oz >= 0) {
        this.v(a[0], a[1], a[2], N[t][0], N[t][1], N[t][2]);
        this.v(b[0], b[1], b[2], N[t + 1][0], N[t + 1][1], N[t + 1][2]);
        this.v(c[0], c[1], c[2], N[t + 2][0], N[t + 2][1], N[t + 2][2]);
      } else {
        this.v(a[0], a[1], a[2], N[t][0], N[t][1], N[t][2]);
        this.v(c[0], c[1], c[2], N[t + 2][0], N[t + 2][1], N[t + 2][2]);
        this.v(b[0], b[1], b[2], N[t + 1][0], N[t + 1][1], N[t + 1][2]);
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
    if (this.lf) g.setAttribute('aLeaf', new BufferAttribute(this.lf.view(), 3));
    if (this.su) {
      const u = this.su.view(); // kind in the first byte (every WebGL platform is little-endian)
      g.setAttribute('aSurf', new BufferAttribute(new Uint8Array(u.buffer, u.byteOffset, u.length * 4), 4));
    }
    if (this.anchors) g.userData.anchors = this.anchors;
    // bounds: kept up as the vertices were written
    const x0 = this.bx0, y0 = this.by0, z0 = this.bz0, x1 = this.bx1, y1 = this.by1, z1 = this.bz1;
    g.boundingBox = new Box3(new Vector3(x0, y0, z0), new Vector3(x1, y1, z1));
    g.boundingSphere = new Sphere(
      new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
      Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2,
    );
    return g;
  }
}
