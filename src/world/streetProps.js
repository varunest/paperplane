// Street props: small hand-made pieces of street life, built into the tile's
// shared builders (P props, C cloth, pools light pools), so a tile's draw
// calls stay flat however many props it has. Self-contained: no layout imports.
//
//   buildStreetProp(kind, placement, P, C, pools) -> true if built, false for an unknown kind
//   placement = { x, y, z, rotY, variant, lod? }  (y: ground height; rotY: about +Y,
//   the prop's local +Z faces (sin rotY, cos rotY); variant: any integer; lod 0 near .. 2 far)
//
// STREET_PROP_INFO[kind] = { radius, height, soft, surface? } helps the layout
// with colliders and surfaces (radius: footprint circle, m; height above y).
import { mulberry32 } from '../core/rng.js';
import { lin, shade } from './builder.js';

export const STREET_PROP_KINDS = [
  'cafeSet', 'bike', 'bench', 'busStop', 'lamp', 'hydrant', 'planter', 'manhole', 'newsStand',
  'marketStall', 'puddle', 'boat', 'tramStop', 'mailbox', 'signpost',
];

export const STREET_PROP_INFO = {
  cafeSet: { radius: 1.6, height: 2.6, soft: true, surface: 'cafe' },
  bike: { radius: 1.0, height: 1.2, soft: true },
  bench: { radius: 1.1, height: 1.0, soft: true },
  busStop: { radius: 2.4, height: 2.9, soft: false },
  lamp: { radius: 1.6, height: 6.4, soft: true },
  hydrant: { radius: 0.4, height: 0.9, soft: true },
  planter: { radius: 1.2, height: 1.7, soft: true },
  manhole: { radius: 0.5, height: 0.05, soft: true },
  newsStand: { radius: 1.6, height: 2.9, soft: false },
  marketStall: { radius: 1.9, height: 2.7, soft: true },
  puddle: { radius: 1.6, height: 0.05, soft: true },
  boat: { radius: 2.9, height: 3.9, soft: true },
  tramStop: { radius: 3.3, height: 3.1, soft: false },
  mailbox: { radius: 0.45, height: 1.5, soft: true },
  signpost: { radius: 1.0, height: 3.3, soft: true },
};

const IRON = lin(0x2f2c2c);
const WOOD = lin(0x8a6244);
const DARK_WOOD = lin(0x5a3e2c);
const BULB = lin(0xffc27a);
const LEAF = [0x5d7f45, 0x6f8f4a, 0x88a656, 0x4e6e3e].map(lin);
const FLOWERS = [0xe86a7a, 0xf2c14e, 0xf4f0e8, 0xd36ab0, 0xff9a5c, 0xa77ad8].map(lin);
const PAINT = [0xc8574a, 0x3f6b8a, 0x2f6b5e, 0xe2b04a, 0x8a4a6a, 0xe8e0d0, 0x5a6fa8].map(lin);
const CANVAS = [0xc8574a, 0x3f7a6a, 0xe2b04a, 0x5a6fa8, 0xd98b6a].map(lin);
const CREAM = lin(0xf3ead8);
const PRODUCE = [0xf28c28, 0xe84a3a, 0x9cc04a, 0xf2d04a, 0x7a3a6a, 0x5aa04a].map(lin);

/** A placement-local frame: local x right, y up, z forward, rotated by rotY. */
class Frame {
  constructor(P, pl) {
    this.P = P;
    this.x = pl.x ?? 0; this.y = pl.y ?? 0; this.z = pl.z ?? 0;
    const a = pl.rotY ?? 0;
    this.c = Math.cos(a); this.s = Math.sin(a);
  }
  /** world [x, y, z] of a local point */
  w(lx, ly, lz) { return [this.x + lx * this.c + lz * this.s, this.y + ly, this.z - lx * this.s + lz * this.c]; }
  /** local box: centre (lx, lz), y from y0 to y1, half sizes hx (local x) and hz (local z) */
  box(lx, y0, lz, hx, y1, hz, skip = null) {
    const p = this.w(lx, (y0 + y1) / 2, lz);
    const hy = (y1 - y0) / 2;
    this.P.obox(p, [this.c * hx, 0, -this.s * hx], [0, hy, 0], [this.s * hz, 0, this.c * hz], skip);
  }
  /** a box with a free local Y axis (tilted parts): centre local c, half axes local X, Y, Z */
  obox(c, X, Y, Z) {
    const r = (v) => [v[0] * this.c + v[2] * this.s, v[1], -v[0] * this.s + v[2] * this.c];
    this.P.obox(this.w(c[0], c[1], c[2]), r(X), r(Y), r(Z));
  }
  cyl(lx, y0, lz, r0, r1, h, seg = 6, capTop = true) {
    const p = this.w(lx, 0, lz);
    this.P.cyl(p[0], this.y + y0, p[2], r0, r1, h, seg, capTop);
  }
  beam(a, b, r) { this.P.beam(this.w(...a), this.w(...b), r); }
  blob(lx, ly, lz, rx, ry, rz, detail, jitter, seed, colorFn = null) {
    const p = this.w(lx, ly, lz);
    // ellipsoids are drawn axis-aligned; keep rx == rz where orientation matters
    this.P.blob(p[0], p[1], p[2], rx, ry, rz, detail, jitter, seed, colorFn);
  }
  quad(a, b, c, d, out) { this.P.quad(this.w(...a), this.w(...b), this.w(...c), this.w(...d), this.dir(out)); }
  dir(v) { return [v[0] * this.c + v[2] * this.s, v[1], -v[0] * this.s + v[2] * this.c]; }
}

// ------------------------------------------------------------------ kinds
const BUILDERS = {
  cafeSet(f, r, v, lod) {
    const top = v % 3 === 0 ? lin(0x3f6b5e) : lin(0xf2ede4);
    f.P.color(IRON);
    f.cyl(0, 0, 0, 0.25, 0.25, 0.03, 6);
    f.cyl(0, 0.03, 0, 0.035, 0.035, 0.7, 4, false);
    f.P.color(top);
    f.cyl(0, 0.72, 0, 0.42, 0.42, 0.04, lod ? 6 : 10);
    if (lod < 2) {
      const n = 2 + (v % 2);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.6;
        const cx = Math.cos(a) * 0.78, cz = Math.sin(a) * 0.78;
        const fx = -Math.cos(a), fz = -Math.sin(a); // chair faces the table
        const chair = v % 2 ? lin(0x9a6a44) : lin(0x3a5a50);
        f.P.color(chair);
        f.obox([cx, 0.445, cz], [fz * 0.2, 0, -fx * 0.2], [0, 0.025, 0], [fx * 0.2, 0, fz * 0.2]);
        f.obox([cx - fx * 0.2, 0.68, cz - fz * 0.2], [fz * 0.2, 0, -fx * 0.2], [0, 0.22, 0], [fx * 0.03, 0, fz * 0.03]);
        f.P.color(IRON);
        for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
          f.box(cx + (fz * u + fx * w) * 0.16, 0, cz + (-fx * u + fz * w) * 0.16, 0.015, 0.42, 0.015, ['-y', '+y']);
        }
      }
      // a candle in a jar, and a cup
      f.P.color(lin(0xffe8c0)).emit(shade(BULB, 0.8), 1);
      f.cyl(0.1, 0.76, -0.05, 0.045, 0.045, 0.09, 5);
      f.P.emit(null).color(lin(0xf4f0e8));
      f.cyl(-0.15, 0.76, 0.1, 0.04, 0.035, 0.07, 5);
    }
    if (v % 2 === 1) {
      const c = CANVAS[(v >> 1) % CANVAS.length];
      f.P.color(lin(0xd8d0c4));
      f.cyl(0, 0.76, 0, 0.03, 0.03, 1.6, 4, false);
      f.P.color(c);
      f.cyl(0, 2.0, 0, 1.3, 0.05, 0.45, 8);
      f.P.color(shade(c, 0.85));
      if (lod < 2) {
        f.P.swayK = 0.08; f.P.s = [0, r() * 6.28];
        f.cyl(0, 1.84, 0, 1.3, 1.3, 0.16, 8, false); // a valance that stirs
        f.P.swayK = 0;
      }
    }
  },

  bike(f, r, v, lod) {
    const frame = PAINT[v % PAINT.length];
    const lean = 0.12; // propped on its stand
    const W = (x, y) => [x, y, y * lean];
    // wheels: rings of thin beams
    f.P.color(lin(0x1e1c1c));
    const seg = lod ? 6 : 10;
    for (const cx of [-0.55, 0.55]) {
      for (let k = 0; k < seg; k++) {
        const a0 = (k / seg) * Math.PI * 2, a1 = ((k + 1) / seg) * Math.PI * 2;
        f.beam(W(cx + Math.cos(a0) * 0.34, 0.34 + Math.sin(a0) * 0.34), W(cx + Math.cos(a1) * 0.34, 0.34 + Math.sin(a1) * 0.34), 0.022);
      }
    }
    f.P.color(frame);
    const hub = [W(-0.55, 0.34), W(0.55, 0.34)];
    const seat = W(-0.2, 0.86), bar = W(0.42, 0.92), crank = W(-0.05, 0.34);
    f.beam(hub[0], seat, 0.02); f.beam(seat, crank, 0.02); f.beam(crank, hub[0], 0.02);
    f.beam(crank, bar, 0.022); f.beam(bar, hub[1], 0.02);
    if (lod < 2) {
      f.P.color(lin(0x3a2a22));
      f.box(-0.2, 0.86, 0.86 * lean, 0.12, 0.92, 0.06);
      f.P.color(lin(0x9aa0a6));
      f.beam([0.42, 0.98, 0.98 * lean - 0.25], [0.42, 0.98, 0.98 * lean + 0.25], 0.015);
      if (v % 2 === 0) {
        // a wicker basket with flowers
        f.P.color(lin(0xb8925a));
        f.box(0.62, 0.78, 0.8 * lean, 0.16, 1.0, 0.18);
        f.P.color(LEAF[1]);
        f.blob(0.62, 1.05, 0.8 * lean, 0.17, 0.12, 0.17, 0, 0.3, 7 + v, (h, rr) => (rr() < 0.5 ? FLOWERS[Math.floor(rr() * FLOWERS.length)] : LEAF[1]));
      }
    }
  },

  bench(f, r, v, lod) {
    const wood = v % 2 ? lin(0x7a5236) : lin(0x8a5a38);
    const half = 0.95;
    f.P.color(wood);
    for (let k = 0; k < 3; k++) f.box(0, 0.42, (k - 1) * 0.15, half, 0.47, 0.06);
    if (lod < 2) {
      for (let k = 0; k < 2; k++) f.box(0, 0.6 + k * 0.17, -0.26 - k * 0.03, half, 0.72 + k * 0.17, 0.03);
    }
    f.P.color(IRON);
    for (const s of [-1, 1]) {
      const lx = s * (half - 0.12);
      f.box(lx, 0, 0, 0.035, 0.42, 0.26);
      if (lod < 2) {
        f.box(lx, 0.42, -0.25, 0.035, 0.95, 0.03);
        f.box(lx, 0.6, 0.02, 0.035, 0.65, 0.24);
      }
    }
  },

  busStop(f, r, v, lod) {
    const frame = v % 2 ? lin(0x2f4a5a) : lin(0x3a3a38);
    f.P.color(frame);
    for (const x of [-1.6, 1.6]) for (const z of [-0.55, 0.45]) f.box(x, 0, z, 0.04, 2.5, 0.04);
    // roof, gently overhanging toward the street (+z)
    f.box(0, 2.5, 0.05, 1.75, 2.62, 0.85);
    // back glass, the ad panel lit from inside
    f.P.color(lin(0x8fa8b4)).emit(shade(lin(0x9fc8d8), 0.05), 0);
    f.box(-0.4, 0.15, -0.56, 1.15, 2.4, 0.015);
    f.P.color(lin(0xf4ecd8)).emit(shade(lin(0xfff0d0), 0.6), 1);
    f.box(1.25, 0.3, -0.56, 0.32, 2.2, 0.03);
    f.P.emit(null);
    if (lod < 2) {
      // bench
      f.P.color(WOOD);
      f.box(-0.4, 0.45, -0.3, 1.0, 0.5, 0.18);
      f.P.color(IRON);
      for (const x of [-1.2, 0.4]) f.box(x, 0, -0.3, 0.03, 0.45, 0.15);
      // the stop sign on a pole
      f.P.color(lin(0x9aa0a6));
      f.cyl(2.2, 0, 0.6, 0.04, 0.04, 2.6, 5, false);
      f.P.color(v % 2 ? lin(0xe2b04a) : lin(0x3f6b8a));
      f.cyl(2.2, 2.6, 0.6, 0.28, 0.28, 0.06, 10);
      f.P.color(CREAM);
      f.box(2.2, 2.0, 0.6, 0.18, 2.45, 0.03);
    }
  },

  lamp(f, r, v, lod, pools) {
    f.P.color(IRON);
    f.cyl(0, 0, 0, 0.16, 0.13, 0.5, 6);
    const h = v % 2 ? 6.0 : 4.6;
    f.cyl(0, 0.5, 0, 0.08, 0.06, h - 0.5, 6, false);
    if (v % 2 === 0) {
      // a lantern on top
      f.box(0, h, 0, 0.22, h + 0.08, 0.22);
      f.P.color(lin(0xfff0d0)).emit(shade(BULB, 1.0), 1);
      f.box(0, h + 0.08, 0, 0.17, h + 0.62, 0.17);
      f.P.emit(null).color(IRON);
      f.cyl(0, h + 0.62, 0, 0.3, 0.02, 0.3, 4);
      if (lod < 2) for (const s of [-1, 1]) f.beam([0, h - 0.5, 0], [s * 0.2, h + 0.05, 0], 0.02);
      const p = f.w(0, 0, 0);
      pools?.add(p[0], f.y + 0.13, p[2], 4.2);
      return;
    }
    // arm over the street (+z)
    f.beam([0, h - 0.05, 0], [0, h + 0.15, 1.3], 0.045);
    if (lod < 2) f.beam([0, h - 0.6, 0], [0, h + 0.05, 0.7], 0.025);
    f.box(0, h, 1.3, 0.18, h + 0.22, 0.42);
    f.P.color(lin(0xfff0d0)).emit(shade(BULB, 1.0), 1);
    f.box(0, h - 0.06, 1.3, 0.13, h + 0.01, 0.34);
    f.P.emit(null);
    const p = f.w(0, 0, 1.3);
    pools?.add(p[0], f.y + 0.13, p[2], 5.5);
  },

  hydrant(f, r, v) {
    const col = v % 2 ? lin(0xe2b04a) : lin(0xc8402e);
    f.P.color(shade(col, 0.8));
    f.cyl(0, 0, 0, 0.2, 0.2, 0.08, 8);
    f.P.color(col);
    f.cyl(0, 0.08, 0, 0.14, 0.13, 0.52, 8, false);
    f.cyl(0, 0.6, 0, 0.17, 0.17, 0.06, 8);
    f.cyl(0, 0.66, 0, 0.12, 0.03, 0.16, 8);
    f.P.color(shade(col, 0.85));
    f.box(0, 0.36, 0, 0.24, 0.48, 0.06);
    f.box(0, 0.36, 0.1, 0.06, 0.48, 0.12);
  },

  planter(f, r, v, lod) {
    if (v % 2 === 0) {
      // a long terracotta trough on a stone plinth
      const w = 1.6;
      f.P.color(lin(0xb8ab98));
      f.box(0, 0, 0, w / 2 + 0.04, 0.1, 0.45);
      f.P.color(lin(0xb4643e));
      f.box(0, 0.1, 0, w / 2, 0.5, 0.4);
      f.P.color(lin(0x3a2c22));
      f.box(0, 0.5, 0, w / 2 - 0.06, 0.54, 0.34);
      const n = lod ? 2 : 4;
      for (let k = 0; k < n; k++) {
        const o = (k / (n - 1) - 0.5) * (w - 0.45);
        f.P.color(LEAF[k % LEAF.length]);
        f.P.swayK = lod ? 0 : 0.04; f.P.s = [0, k];
        f.blob(o, 0.82, 0, 0.34, 0.32, 0.32, 0, 0.3, v * 7 + k,
          (h, rr) => (rr() < 0.3 && h > 0.05 ? FLOWERS[Math.floor(rr() * FLOWERS.length)] : shade(LEAF[Math.floor(rr() * LEAF.length)], 0.85 + 1.2 * Math.max(0, h))));
        f.P.swayK = 0;
      }
      return;
    }
    // a round pot with a little clipped tree
    f.P.color(v % 4 === 1 ? lin(0xc9bfb2) : lin(0xa85a3a));
    f.cyl(0, 0, 0, 0.42, 0.52, 0.7, 8);
    f.P.color(DARK_WOOD);
    f.cyl(0, 0.7, 0, 0.05, 0.04, 0.5, 4, false);
    f.P.color(LEAF[2]);
    f.P.swayK = lod ? 0 : 0.08; f.P.s = [0, v];
    f.blob(0, 1.4, 0, 0.42, 0.42, 0.42, lod ? 0 : 1, 0.15, 30 + v);
    f.P.swayK = 0;
  },

  manhole(f, r, v) {
    f.P.color(lin(0x3a3634));
    f.cyl(0, 0.004, 0, 0.42, 0.42, 0.012, 12);
    f.P.color(lin(0x4a4542));
    f.cyl(0, 0.016, 0, 0.3, 0.3, 0.006, 10);
    for (let k = -2; k <= 2; k++) f.box(k * 0.1, 0.016, 0, 0.018, 0.024, 0.24);
  },

  newsStand(f, r, v, lod) {
    const col = v % 2 ? lin(0x2f5a4c) : lin(0x6a2e2e);
    f.P.color(col);
    f.box(0, 0, 0, 1.1, 2.3, 0.75);
    f.P.color(shade(col, 0.85));
    f.box(0, 2.3, 0.1, 1.3, 2.45, 0.95);
    // its lit name strip and the open front
    f.P.color(CREAM).emit(shade(lin(0xffe2b0), 0.6), 1);
    f.box(0, 2.0, 0.77, 0.9, 2.25, 0.02);
    f.P.emit(null);
    f.P.color(lin(0x2a2422));
    f.box(0, 0.9, 0.76, 0.85, 1.9, 0.01);
    if (lod < 2) {
      // racks of magazines and papers, bright covers
      for (let row = 0; row < 3; row++) {
        for (let k = 0; k < 6; k++) {
          f.P.color(row === 2 ? lin(0xe8e0d0) : PAINT[(k * 3 + row + v) % PAINT.length]);
          f.obox([-0.7 + k * 0.28, 1.05 + row * 0.3, 0.8], [0.11, 0, 0], [0, 0.13, 0.02], [0, 0, 0.012]);
        }
      }
      // papers on a low table in front
      f.P.color(WOOD);
      f.box(0, 0, 1.15, 0.9, 0.7, 0.3);
      f.P.color(lin(0xe8e0d0));
      for (let k = -2; k <= 2; k++) f.box(k * 0.34, 0.7, 1.15, 0.14, 0.74, 0.2);
    }
  },

  marketStall(f, r, v, lod, pools, C) {
    // a trestle table heaped with produce under a striped canvas
    f.P.color(WOOD);
    f.box(0, 0.78, 0, 1.4, 0.84, 0.6);
    f.P.color(DARK_WOOD);
    for (const x of [-1.3, 1.3]) for (const z of [-0.5, 0.5]) f.box(x, 0, z, 0.04, 0.78, 0.04);
    for (const x of [-1.45, 1.45]) for (const z of [-0.75, 0.75]) f.box(x, 0, z, 0.035, z < 0 ? 2.5 : 2.15, 0.035);
    if (lod < 2) {
      for (let k = 0; k < 6; k++) {
        const x = -1.15 + k * 0.46;
        f.P.color(lin(0xb8925a));
        f.box(x, 0.84, 0.05, 0.2, 0.98, 0.32);
        const col = PRODUCE[(k + v) % PRODUCE.length];
        f.P.color(col);
        f.blob(x, 1.02, 0.05, 0.19, 0.1, 0.28, 0, 0.35, k + v * 13, (h, rr) => shade(col, 0.8 + rr() * 0.4));
      }
      // a scale, a chalkboard price sign
      f.P.color(lin(0x9aa0a6));
      f.box(1.2, 0.84, -0.4, 0.12, 0.96, 0.1);
      f.P.color(lin(0x2c2a28));
      f.box(-1.2, 0.84, 0.62, 0.2, 1.15, 0.015);
    }
    // canvas: a sloped striped roof of cloth, its front edge flutters
    const cv = CANVAS[v % CANVAS.length];
    const G = C ?? f.P;
    const stripes = lod ? 3 : 7;
    for (let k = 0; k < stripes; k++) {
      const x0 = -1.6 + (k / stripes) * 3.2, x1 = -1.6 + ((k + 1) / stripes) * 3.2;
      G.color(k % 2 ? CREAM : cv);
      G.s = [0, v * 1.3];
      const A = f.w(x0, 2.55, -0.85), B = f.w(x1, 2.55, -0.85), Cc = f.w(x1, 2.2, 0.95), D = f.w(x0, 2.2, 0.95);
      const up = f.dir([0, 1, 0.2]);
      if (G === C) {
        C.tri(A, B, Cc, up, null, null, null, 0, 0, 0.35);
        C.tri(A, Cc, D, up, null, null, null, 0, 0.35, 0.35);
        // the scalloped front valance
        const E = [Cc[0], Cc[1] - 0.25, Cc[2]], H = [D[0], D[1] - 0.25, D[2]];
        C.tri(D, Cc, E, f.dir([0, 0, 1]), null, null, null, 0.35, 0.35, 0.7);
        C.tri(D, E, H, f.dir([0, 0, 1]), null, null, null, 0.35, 0.7, 0.7);
      } else {
        f.P.quad(A, B, Cc, D, up);
      }
    }
  },

  puddle(f, r, v) {
    // an irregular disc of wet stone: mirrors the sky, glints with lamplight at dusk
    const n = 11;
    const R = 0.6 + (v % 3) * 0.35;
    const rad = [];
    for (let k = 0; k < n; k++) rad.push(R * (0.7 + r() * 0.5));
    const sx = 1 + (v % 2) * 0.5;
    f.P.color(lin(0x22252a)).emit([0.9, 1.0, 0], 2); // channel 2: (lamp glint, sky mirror)
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
      const r0 = rad[k], r1 = rad[(k + 1) % n];
      f.P.tri(f.w(0, 0.01, 0), f.w(Math.cos(a0) * r0 * sx, 0.01, Math.sin(a0) * r0), f.w(Math.cos(a1) * r1 * sx, 0.01, Math.sin(a1) * r1), [0, 1, 0]);
    }
    f.P.emit(null);
  },

  boat(f, r, v, lod) {
    // a small moored boat at the waterline (y), bow toward +z
    const hull = PAINT[(v + 2) % PAINT.length];
    const L = 2.4, B = 0.75;
    f.P.color(hull);
    // sides, a little flared, and a pointed bow
    for (const s of [-1, 1]) {
      f.obox([s * B * 0.95, 0.1, -0.2], [0.04, 0, 0], [s * 0.08, 0.32, 0], [0, 0, L * 0.75]);
      f.beam([s * B, 0.38, L * 0.55], [0, 0.45, L], 0.05);
      f.beam([s * B * 0.8, -0.1, L * 0.55], [0, 0.0, L - 0.05], 0.05);
    }
    f.box(0, -0.3, -0.2, B, -0.15, L * 0.75);
    f.P.color(shade(hull, 0.7));
    f.box(0, -0.2, -L * 0.95, B * 0.95, 0.42, 0.05); // transom
    f.P.color(CREAM);
    for (const s of [-1, 1]) f.box(s * B, 0.4, -0.2, 0.07, 0.46, L * 0.75); // gunwales
    f.P.color(lin(0x6a5040));
    f.box(0, -0.15, -0.2, B * 0.92, -0.12, L * 0.72); // floor boards
    if (lod < 2) {
      f.P.color(WOOD);
      for (const z of [-1.0, 0.2]) f.box(0, 0.15, z, B * 0.9, 0.2, 0.15);
      if (v % 3 === 2) {
        // a little mast with a furled sail
        f.P.color(shade(WOOD, 0.8));
        f.cyl(0, 0.2, 0.6, 0.04, 0.03, 3.4, 5, false);
        f.P.color(CREAM);
        f.beam([0, 0.9, 0.6], [0, 0.9, -1.2], 0.07);
      } else {
        f.P.color(shade(WOOD, 0.85));
        for (const s of [-1, 1]) f.beam([s * B * 0.6, 0.22, -0.4], [s * (B + 0.9), -0.05, -1.0], 0.025);
      }
    }
  },

  tramStop(f, r, v, lod) {
    // a raised platform, a canopy on two posts, a lit timetable, a bench
    f.P.color(lin(0xb8ab98));
    f.box(0, 0, 0, 3.2, 0.25, 1.1);
    f.P.color(lin(0xe8dcc0));
    f.box(0, 0.25, 0.95, 3.2, 0.26, 0.12);
    f.P.color(lin(0x2f4a5a));
    for (const x of [-2.2, 2.2]) f.box(x, 0.25, -0.6, 0.06, 2.9, 0.06);
    f.box(0, 2.9, -0.2, 2.8, 3.0, 0.9);
    f.P.color(lin(0xf4ecd8)).emit(shade(lin(0xfff0d0), 0.7), 1);
    f.box(-2.2, 1.2, -0.5, 0.35, 2.1, 0.03);
    f.box(0, 2.72, 0.66, 1.2, 2.88, 0.02); // the stop's name, lit
    f.P.emit(null);
    if (lod < 2) {
      f.P.color(WOOD);
      f.box(0.6, 0.7, -0.55, 1.1, 0.75, 0.2);
      f.box(0.6, 0.95, -0.72, 1.1, 1.3, 0.03);
      f.P.color(IRON);
      for (const x of [-0.4, 1.6]) f.box(x, 0.25, -0.55, 0.03, 0.7, 0.18);
      // a waste bin
      f.P.color(lin(0x3a5a4a));
      f.cyl(2.7, 0.25, -0.5, 0.2, 0.2, 0.75, 8);
    }
  },

  mailbox(f, r, v) {
    if (v % 2 === 0) {
      // a red pillar box
      const red = lin(0xc8302a);
      f.P.color(shade(red, 0.7));
      f.cyl(0, 0, 0, 0.3, 0.3, 0.1, 10);
      f.P.color(red);
      f.cyl(0, 0.1, 0, 0.26, 0.26, 1.15, 10, false);
      f.cyl(0, 1.25, 0, 0.3, 0.3, 0.06, 10);
      f.cyl(0, 1.31, 0, 0.27, 0.05, 0.16, 10);
      f.P.color(lin(0x1c1a1a));
      f.box(0, 1.0, 0.25, 0.14, 1.04, 0.03);
      f.P.color(lin(0xf2d04a));
      f.box(0, 0.6, 0.26, 0.08, 0.75, 0.01);
      return;
    }
    // a blue box on legs
    const blue = lin(0x2f4a7a);
    f.P.color(blue);
    f.box(0, 0.25, 0, 0.3, 1.15, 0.26);
    f.cyl(0, 1.15, 0, 0.3, 0.3, 0.12, 8);
    f.P.color(lin(0x1c1a1a));
    for (const x of [-0.25, 0.25]) for (const z of [-0.2, 0.2]) f.box(x, 0, z, 0.03, 0.25, 0.03);
    f.box(0, 1.0, 0.27, 0.16, 1.04, 0.02);
  },

  signpost(f, r, v, lod) {
    f.P.color(lin(0x2f3e36));
    f.cyl(0, 0, 0, 0.07, 0.05, 3.1, 6, false);
    f.blob(0, 3.15, 0, 0.08, 0.08, 0.08, 0, 0, 3);
    const n = 2 + (v % 2);
    for (let k = 0; k < n; k++) {
      const a = (k * 2.1 + v) % (Math.PI * 2);
      const dx = Math.cos(a), dz = Math.sin(a);
      const y = 2.75 - k * 0.38;
      f.P.color(k % 2 ? CREAM : lin(0x2f5a4c));
      f.obox([dx * 0.55, y, dz * 0.55], [dx * 0.5, 0, dz * 0.5], [0, 0.13, 0], [-dz * 0.025, 0, dx * 0.025]);
      if (lod < 2) {
        // painted letters, a little bright at dusk
        f.P.color(k % 2 ? lin(0x2f5a4c) : CREAM).emit(shade(lin(0xffe2b0), 0.15), 1);
        for (let q = 0; q < 5; q++) {
          const o = 0.2 + q * 0.14;
          f.obox([dx * o, y, dz * o], [dx * 0.045, 0, dz * 0.045], [0, 0.05, 0], [-dz * 0.032, 0, dx * 0.032]);
        }
        f.P.emit(null);
      }
    }
  },
};

/**
 * Build one street prop into the shared builders. Returns false (and builds
 * nothing) for an unknown kind. C (cloth) and pools are optional.
 */
export function buildStreetProp(kind, placement, P, C, pools) {
  const fn = typeof kind === 'string' && Object.hasOwn(BUILDERS, kind) ? BUILDERS[kind] : null;
  if (!fn || !P) return false;
  const pl = placement && typeof placement === 'object' ? placement : {};
  for (const k of ['x', 'y', 'z', 'rotY']) if (pl[k] !== undefined && !Number.isFinite(pl[k])) return false; // never NaN geometry
  const v0 = Number(pl.variant ?? 0);
  const variant = Number.isFinite(v0) ? Math.abs(Math.trunc(v0)) % 1024 : 0; // NaN, Infinity, 2^31+1: safe
  const lod = Math.max(0, Math.min(2, pl.lod ?? 0));
  const seed = (Math.floor((pl.x ?? 0) * 7.3) * 73856093) ^ (Math.floor((pl.z ?? 0) * 7.3) * 19349663) ^ (variant * 83492791);
  const r = mulberry32(seed >>> 0);
  const f = new Frame(P, pl);
  const color = P.c, emit = P.e;
  fn(f, r, variant, lod, pools ?? null, C ?? null);
  P.c = color; P.e = emit; P.swayK = 0;
  return true;
}

