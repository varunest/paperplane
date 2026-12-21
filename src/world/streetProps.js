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
import { lin, shade, mixRGB } from './builder.js';
import { SURF, AXIS } from './surf.js';
import { flower, leaf, plant, pottedPlant, BLOOMS } from './flora.js';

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

// materials: [SURF kind, a, b] for Frame.paint
const IRONED = [SURF.METAL, 0, 125];   // painted cast iron
const ENAMEL = [SURF.METAL, 0, 90];    // smooth sheet-metal paint
const CHROME = [SURF.METAL, 215, 85];  // bare, brushed metal
const TIMBER = [SURF.WOOD, 1, 0];
const CLAY = [SURF.CLAY, 0, 0];
const MASONRY = [SURF.STONE, 0, 0];
const CANOPY = [SURF.FABRIC, 0, 0];
const OPAL = [SURF.GLASS, 0, 0];
const PANE = [SURF.METAL, 0, 25];      // clear glass: a dark, glossy sheet

/** A placement-local frame: local x right, y up, z forward, rotated by rotY. */
class Frame {
  constructor(P, pl) {
    this.P = P;
    this.x = pl.x ?? 0; this.y = pl.y ?? 0; this.z = pl.z ?? 0;
    const a = pl.rotY ?? 0;
    this.c = Math.cos(a); this.s = Math.sin(a);
    // boards run along local x: their grain's yaw, as a WOOD parameter (never 0, which means upright)
    this.grain = Math.max(1, Math.round((((Math.atan2(-this.s, this.c) + 2 * Math.PI) % Math.PI) / Math.PI) * 255));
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
  /** colour and surface together (see shaders/surface.js); no surface = plain */
  paint(col, m = null) {
    if (!m) this.P.surf(0);
    else this.P.surf(m[0], m[0] === SURF.WOOD ? this.grain : m[1], m[2]);
    return this.P.color(col);
  }
  beam(a, b, r) { this.P.beam(this.w(...a), this.w(...b), r); }
  blob(lx, ly, lz, rx, ry, rz, detail, jitter, seed, colorFn = null) {
    const p = this.w(lx, ly, lz);
    // ellipsoids are drawn axis-aligned; keep rx == rz where orientation matters
    this.P.blob(p[0], p[1], p[2], rx, ry, rz, detail, jitter, seed, colorFn);
  }
  quad(a, b, c, d, out) { this.P.quad(this.w(...a), this.w(...b), this.w(...c), this.w(...d), this.dir(out)); }
  tri(a, b, c, out) { this.P.tri(this.w(...a), this.w(...b), this.w(...c), this.dir(out)); }
  /** a smooth tube through local points */
  tube(pts, rad, seg = 6, sway = null, colorFn = null) { this.P.tube(pts.map((p) => this.w(p[0], p[1], p[2])), rad, seg, sway, colorFn); }
  /** a capped cylinder between two local points (any axis) */
  rod(a, b, r, seg = 8) {
    this.tube([a, b], [r, r], seg);
    const A = this.w(...a), B = this.w(...b);
    const d = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
    const l = Math.hypot(...d) || 1;
    const n = [d[0] / l, d[1] / l, d[2] / l];
    const ref = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let u = [n[1] * ref[2] - n[2] * ref[1], n[2] * ref[0] - n[0] * ref[2], n[0] * ref[1] - n[1] * ref[0]];
    const ul = Math.hypot(...u); u = u.map((q) => q / ul);
    const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    for (const [C, s] of [[B, 1], [A, -1]]) {
      for (let i = 0; i < seg; i++) {
        const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
        const p0 = [C[0] + (u[0] * Math.cos(a0) + w[0] * Math.sin(a0)) * r, C[1] + (u[1] * Math.cos(a0) + w[1] * Math.sin(a0)) * r, C[2] + (u[2] * Math.cos(a0) + w[2] * Math.sin(a0)) * r];
        const p1 = [C[0] + (u[0] * Math.cos(a1) + w[0] * Math.sin(a1)) * r, C[1] + (u[1] * Math.cos(a1) + w[1] * Math.sin(a1)) * r, C[2] + (u[2] * Math.cos(a1) + w[2] * Math.sin(a1)) * r];
        this.P.tri(C, p0, p1, [n[0] * s, n[1] * s, n[2] * s]);
      }
    }
  }
  /** a closed ring (a loop tube) in the plane spanned by local unit vectors u, v */
  ring(c, u, v, R, r, n = 12, seg = 4) {
    const pts = [], rad = [];
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * Math.PI * 2;
      pts.push([c[0] + (u[0] * Math.cos(a) + v[0] * Math.sin(a)) * R, c[1] + (u[1] * Math.cos(a) + v[1] * Math.sin(a)) * R, c[2] + (u[2] * Math.cos(a) + v[2] * Math.sin(a)) * R]);
      rad.push(r);
    }
    this.tube(pts, rad, seg);
  }
  /** a flat disc (both faces) in the plane of local unit vectors u, v */
  disc(c, u, v, R, n = 10) {
    const nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      const p0 = [c[0] + (u[0] * Math.cos(a0) + v[0] * Math.sin(a0)) * R, c[1] + (u[1] * Math.cos(a0) + v[1] * Math.sin(a0)) * R, c[2] + (u[2] * Math.cos(a0) + v[2] * Math.sin(a0)) * R];
      const p1 = [c[0] + (u[0] * Math.cos(a1) + v[0] * Math.sin(a1)) * R, c[1] + (u[1] * Math.cos(a1) + v[1] * Math.sin(a1)) * R, c[2] + (u[2] * Math.cos(a1) + v[2] * Math.sin(a1)) * R];
      this.tri(c, p0, p1, nrm);
      this.tri(c, p1, p0, [-nrm[0], -nrm[1], -nrm[2]]);
    }
  }
  /** a small bolt head on a face whose outward local normal is n */
  bolt(lx, ly, lz, n, s = 0.012) {
    this.box(lx + n[0] * s * 0.5, ly - s, lz + n[2] * s * 0.5, s, ly + s + (n[1] > 0.5 ? s : 0), s);
  }
  dir(v) { return [v[0] * this.c + v[2] * this.s, v[1], -v[0] * this.s + v[2] * this.c]; }
}

// ------------------------------------------------------------------ kinds
/** A bistro chair at local (cx, cz), facing (fx, fz): a woven seat, splayed legs, a bent-hoop back. */
function chair(f, cx, cz, fx, fz, col, lod) {
  const sx = -fz, sz = fx;
  const at = (u, y, w) => [cx + sx * u + fx * w, y, cz + sz * u + fz * w];
  f.paint(col, TIMBER);
  f.obox(at(0, 0.45, 0), [sx * 0.2, 0, sz * 0.2], [0, 0.022, 0], [fx * 0.19, 0, fz * 0.19]);
  if (!lod) {
    // the rattan weave: lighter strands across the seat
    f.paint(shade(col, 1.3), TIMBER);
    for (const w of [-0.08, 0.08]) f.obox(at(0, 0.474, w), [sx * 0.19, 0, sz * 0.19], [0, 0.003, 0], [fx * 0.018, 0, fz * 0.018]);
  }
  f.paint(IRON, IRONED);
  const seg = 3;
  for (const [u, w] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) f.tube([at(u * 0.16, 0.44, w * 0.15), at(u * 0.19, 0, w * 0.18)], [0.014, 0.011], seg);
  if (!lod) {
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([u, w]) => at(u * 0.178, 0.17, w * 0.168));
    f.tube(ring, ring.map(() => 0.007), 3);
  }
  f.paint(shade(col, 0.85), TIMBER);
  const hoop = [at(-0.17, 0.46, -0.17), at(-0.18, 0.7, -0.21), at(-0.1, 0.86, -0.24), at(0.1, 0.86, -0.24), at(0.18, 0.7, -0.21), at(0.17, 0.46, -0.17)];
  f.tube(hoop, hoop.map(() => 0.016), seg);
  if (!lod) for (const u of [-0.05, 0.05]) f.beam(at(u, 0.47, -0.18), at(u, 0.85, -0.235), 0.008);
}

/** A café parasol: ribs, eight panels bellied between them, a scalloped valance that stirs, a finial. */
function parasol(f, col, r, lod) {
  f.paint(lin(0xd8d0c4), ENAMEL);
  f.cyl(0, 0.745, 0, 0.022, 0.022, 1.75, 6, false);
  if (lod >= 2) { f.paint(col, CANOPY); f.cyl(0, 2.0, 0, 1.3, 0.05, 0.45, 8); return; }
  f.cyl(0, 1.35, 0, 0.04, 0.04, 0.1, 6); // the crank
  const ribs = 8, R = 1.32, apex = [0, 2.47, 0], under = [0, 2.36, 0];
  f.P.s = [0, r() * 6.28];
  for (let k = 0; k < ribs; k++) {
    const a0 = (k / ribs) * Math.PI * 2, a1 = ((k + 1) / ribs) * Math.PI * 2, am = (a0 + a1) / 2;
    const ca = Math.cos(am), sa = Math.sin(am);
    const p0 = [Math.cos(a0) * R, 2.0, Math.sin(a0) * R], p1 = [Math.cos(a1) * R, 2.0, Math.sin(a1) * R];
    const pm = [ca * R * 0.96, 2.07, sa * R * 0.96];
    f.paint(k % 2 && !lod ? shade(col, 0.93) : col, CANOPY);
    f.tri(apex, p0, pm, [ca * 0.45, 1, sa * 0.45]);
    f.tri(apex, pm, p1, [ca * 0.45, 1, sa * 0.45]);
    f.paint(shade(col, 0.62), CANOPY);
    f.tri(under, p1, p0, [0, -1, 0]);
    if (!lod) {
      f.paint(lin(0xd8d0c4), ENAMEL);
      if (k % 2 === 1) f.tube([[0, 1.75, 0], [Math.cos(a0) * R * 0.62, 2.15, Math.sin(a0) * R * 0.62]], [0.008, 0.008], 3);
      if (k % 2 === 0) f.tube([[Math.cos(a0) * R * 0.99, 1.99, Math.sin(a0) * R * 0.99], [0, 2.35, 0]], [0.01, 0.01], 3);
    }
    // the valance: a panel and a scallop, stirring in the breeze
    f.paint(shade(col, 0.88), CANOPY);
    f.P.swayK = lod ? 0 : 0.08;
    const d0 = [p0[0], 1.86, p0[2]], d1 = [p1[0], 1.86, p1[2]];
    f.quad(p0, p1, d1, d0, [ca, 0, sa]);
    f.quad(p1, p0, d0, d1, [-ca, 0, -sa]);
    if (!lod) f.tri(d0, d1, [ca * R, 1.78, sa * R], [ca, 0, sa]);
    f.P.swayK = 0;
  }
  f.paint(shade(col, 0.8), CANOPY);
  f.cyl(0, 2.44, 0, 0.05, 0.015, 0.13, 6);
}

/** Bus / tram stop timetable lines on a lit panel (local, facing +z). */
function timetable(f, x, y0, y1, z, hw) {
  f.paint(CREAM).emit(shade(lin(0xfff0d0), 0.5), 1);
  f.box(x, y0, z, hw, y1, 0.008);
  f.P.emit(null); f.paint(lin(0x3a3a3a));
  for (let y = y1 - 0.08; y > y0 + 0.06; y -= 0.055) f.box(x, y, z + 0.009, hw * 0.8, y + 0.012, 0.002);
}

const BUILDERS = {
  cafeSet(f, r, v, lod, pools, C, o = {}) {
    const top = o.top ?? (v % 3 === 0 ? lin(0x3f6b5e) : lin(0xf2ede4));
    const chairCol = o.chair ?? (v % 2 ? lin(0x9a6a44) : lin(0x3a5a50));
    const n = o.chairs ?? 2 + (v % 2);
    const umbrella = o.umbrella !== undefined ? o.umbrella : v % 2 === 1 ? CANVAS[(v >> 1) % CANVAS.length] : null;
    f.paint(IRON, IRONED);
    if (lod >= 2) {
      f.cyl(0, 0, 0, 0.25, 0.25, 0.03, 6);
      f.cyl(0, 0.03, 0, 0.035, 0.035, 0.7, 4, false);
      f.paint(top, ENAMEL);
      f.cyl(0, 0.72, 0, 0.42, 0.42, 0.04, 6);
    } else {
      // a cast base: three curved feet, a column with a knop, a spider under the top
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2 + 0.5, ca = Math.cos(a), sa = Math.sin(a);
        f.tube([[0, 0.16, 0], [ca * 0.17, 0.07, sa * 0.17], [ca * 0.3, 0.015, sa * 0.3]], [0.035, 0.025, 0.02], lod ? 4 : 5);
      }
      f.cyl(0, 0.0, 0, 0.06, 0.045, 0.18, 6);
      f.cyl(0, 0.18, 0, 0.028, 0.028, 0.5, 6, false);
      f.cyl(0, 0.34, 0, 0.045, 0.045, 0.05, 6);
      f.cyl(0, 0.66, 0, 0.03, 0.12, 0.05, 6);
      f.paint(shade(top, 0.78), ENAMEL);
      f.cyl(0, 0.71, 0, 0.425, 0.43, 0.022, 12, false);
      f.paint(top, ENAMEL);
      f.cyl(0, 0.732, 0, 0.43, 0.414, 0.01, 12);
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r() * 0.6;
        chair(f, Math.cos(a) * 0.78, Math.sin(a) * 0.78, -Math.cos(a), -Math.sin(a), chairCol, lod);
      }
      // a candle in a jar; near: a cup on its saucer and a bud vase with a flower
      if (o.candle !== false) {
        f.paint(lin(0xffe8c0)).emit(shade(BULB, 0.8), 1);
        f.cyl(0.1, 0.742, -0.05, 0.045, 0.045, 0.09, 6);
        f.P.emit(null);
      }
      if (!lod) {
        f.paint(lin(0xf4f0e8), ENAMEL);
        f.cyl(-0.15, 0.742, 0.1, 0.07, 0.07, 0.008, 7);
        f.cyl(-0.15, 0.75, 0.1, 0.038, 0.032, 0.065, 6, false);
        f.paint(lin(0x4a2a1a));
        f.cyl(-0.15, 0.812, 0.1, 0.034, 0.034, 0.002, 6);
        f.paint(lin(0xbcd0d4), PANE);
        f.cyl(0.06, 0.742, 0.17, 0.025, 0.017, 0.12, 6, false);
        f.paint(shade(LEAF[0], 0.9));
        const vb = f.w(0.06, 0.86, 0.17), vt = f.w(0.08, 0.98, 0.15);
        f.P.beam(vb, vt, 0.004);
        flower(f.P, vt, [0, 1, 0], 0.035, FLOWERS[v % FLOWERS.length], lin(0xf2d04a), v);
      }
    }
    if (umbrella) parasol(f, umbrella, r, lod);
  },

  bike(f, r, v, lod) {
    const frame = PAINT[v % PAINT.length];
    const lean = 0.12; // propped on its stand
    const W = (x, y, dz = 0) => [x, y, y * lean + dz];
    const ul = Math.hypot(1, lean), vU = [0, 1 / ul, lean / ul];
    const onWheel = (c, a, R, dz = 0) => [c[0] + Math.cos(a) * R, c[1] + Math.sin(a) * R * vU[1], c[2] + Math.sin(a) * R * vU[2] + dz];
    const tyre = lin(0x1e1c1c), metal = lin(0xa8aeb4);
    const seg = lod ? 8 : 12;
    const hubs = [W(-0.55, 0.34), W(0.55, 0.34)];
    for (const c of hubs) {
      f.paint(tyre);
      if (lod >= 2) {
        for (let k = 0; k < 6; k++) f.beam(onWheel(c, (k / 6) * Math.PI * 2, 0.33), onWheel(c, ((k + 1) / 6) * Math.PI * 2, 0.33), 0.022);
        continue;
      }
      f.ring(c, [1, 0, 0], vU, 0.322, 0.024, seg, 3);
      f.paint(metal, CHROME);
      f.ring(c, [1, 0, 0], vU, 0.285, 0.011, seg, 3);
      const ns = lod ? 6 : 8;
      for (let k = 0; k < ns; k++) f.tube([[c[0], c[1], c[2] + (k % 2 ? 0.025 : -0.025)], onWheel(c, (k / ns) * Math.PI * 2 + 0.1, 0.28)], [0.0035, 0.0035], 3);
      f.rod([c[0], c[1], c[2] - 0.05], [c[0], c[1], c[2] + 0.05], 0.022, 6);
    }
    // the frame: smooth tubes
    const bb = W(-0.05, 0.3), seatC = W(-0.2, 0.8), headT = W(0.38, 0.88), headB = W(0.42, 0.7);
    const ts = 4;
    f.paint(frame, ENAMEL);
    f.tube([seatC, headT], [0.02, 0.02], ts);
    f.tube([headB, bb], [0.024, 0.022], ts);
    f.tube([bb, seatC], [0.021, 0.02], ts);
    f.tube([headB, W(0.38, 0.92)], [0.026, 0.026], ts);
    for (const s of [-1, 1]) {
      f.tube([W(-0.05, 0.3, s * 0.03), W(-0.55, 0.34, s * 0.05)], [0.013, 0.011], ts);
      f.tube([W(-0.2, 0.78, s * 0.02), W(-0.55, 0.34, s * 0.05)], [0.012, 0.011], ts);
      f.tube([W(0.42, 0.7, s * 0.03), W(0.5, 0.48, s * 0.045), W(0.55, 0.34, s * 0.05)], [0.016, 0.014, 0.012], ts);
    }
    if (lod >= 2) return;
    // saddle on its post, a swept-back bar with grips and a bell
    f.paint(metal, CHROME);
    f.tube([seatC, W(-0.23, 0.92)], [0.012, 0.012], 4);
    f.tube([W(0.38, 0.92), W(0.36, 1.0)], [0.013, 0.013], 4);
    const bar = [W(0.28, 1.01, -0.27), W(0.38, 1.0, -0.15), W(0.37, 1.0, 0), W(0.38, 1.0, 0.15), W(0.28, 1.01, 0.27)];
    f.tube(bar, bar.map(() => 0.011), 5);
    f.paint(lin(0x3a2a22));
    f.obox(W(-0.27, 0.95), [0.07, 0, 0], [0, 0.028, 0], [0, 0, 0.085]);
    f.obox(W(-0.16, 0.95), [0.07, 0, 0], [0, 0.02, 0], [0, 0, 0.035]);
    for (const s of [-1, 1]) f.tube([W(0.29, 1.01, s * 0.2), W(0.27, 1.01, s * 0.29)], [0.017, 0.017], 5);
    if (!lod) {
      f.paint(metal, CHROME);
      // the chain set: a chainring, the chain, cranks and pedals
      f.disc(W(-0.05, 0.3, 0.06), [1, 0, 0], vU, 0.1, 12);
      f.paint(lin(0x4a4644), ENAMEL);
      const rear = W(-0.55, 0.34, 0.06);
      f.beam(onWheel(W(-0.05, 0.3, 0.06), Math.PI / 2, 0.1), onWheel(rear, Math.PI / 2, 0.045), 0.006);
      f.beam(onWheel(W(-0.05, 0.3, 0.06), -Math.PI / 2, 0.1), onWheel(rear, -Math.PI / 2, 0.045), 0.006);
      f.paint(metal, CHROME);
      const pa = W(-0.05 + 0.15, 0.3 + 0.06, 0.09), pb = W(-0.05 - 0.15, 0.3 - 0.06, -0.09);
      f.beam(W(-0.05, 0.3, 0.08), pa, 0.012);
      f.beam(W(-0.05, 0.3, -0.08), pb, 0.012);
      f.paint(lin(0x2a2826));
      f.box(pa[0], pa[1] - 0.012, pa[2] + 0.05, 0.045, pa[1] + 0.012, 0.05);
      f.box(pb[0], pb[1] - 0.012, pb[2] - 0.05, 0.045, pb[1] + 0.012, 0.05);
      // mudguards over both wheels, a stand, a little lamp
      f.paint(shade(frame, 1.1), ENAMEL);
      for (const c of hubs) {
        const arc = [];
        for (let i = 0; i <= 6; i++) arc.push(onWheel(c, Math.PI * (c[0] < 0 ? 0.25 + i * 0.1 : 0.15 + i * 0.1), 0.36));
        f.tube(arc, arc.map(() => 0.028), 3);
      }
      f.paint(lin(0x3a3634), ENAMEL);
      f.beam(W(-0.15, 0.3), [-0.25, 0.0, 0.2], 0.01);
      f.paint(lin(0xfff0d0), OPAL).emit(shade(BULB, 0.5), 1);
      f.rod(W(0.45, 0.82), W(0.5, 0.82), 0.035, 8);
      f.P.emit(null); f.paint(lin(0xd8c060), ENAMEL);
      const bp = W(0.37, 1.0, 0.1);
      f.cyl(bp[0], 1.01, bp[2], 0.022, 0.02, 0.02, 6); // the bell
    }
    if (v % 2 === 0) {
      // a wicker basket on the bars, flowers in it
      const bc = W(0.62, 0.86);
      f.paint(lin(0xb8925a), TIMBER);
      f.box(bc[0], 0.78, bc[2], 0.16, 0.8, 0.18);
      for (const [x, z] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (x) f.box(bc[0] + x * 0.155, 0.8, bc[2], 0.012, 0.99, 0.18);
        else f.box(bc[0], 0.8, bc[2] + z * 0.175, 0.16, 0.99, 0.012);
      }
      if (!lod) {
        f.paint(lin(0x8a6a3a), TIMBER);
        for (let y = 0.86; y < 0.98; y += 0.07) for (const z of [-1, 1]) f.box(bc[0], y, bc[2] + z * 0.182, 0.162, y + 0.012, 0.004);
        const P0 = f.w(bc[0], 0.99, bc[2]);
        for (let i = 0; i < 5; i++) {
          const a = i * 1.3 + v;
          f.paint(LEAF[i % LEAF.length]);
          leaf(f.P, P0, [Math.cos(a) * 0.6, 0.8, Math.sin(a) * 0.6], [0, 0.6, 0.8], 0.17, 0.05);
        }
        for (let i = 0; i < 4; i++) {
          const a = i * 1.7 + v;
          flower(f.P, [P0[0] + Math.cos(a) * 0.08, P0[1] + 0.08 + (i % 2) * 0.04, P0[2] + Math.sin(a) * 0.08], [Math.cos(a) * 0.3, 1, Math.sin(a) * 0.3], 0.045, FLOWERS[(v + i) % FLOWERS.length], lin(0xf2d04a), i);
        }
      } else {
        f.paint(LEAF[1]);
        f.blob(bc[0], 1.05, bc[2], 0.17, 0.12, 0.17, 0, 0.3, 7 + v, (h, rr) => (rr() < 0.5 ? FLOWERS[Math.floor(rr() * FLOWERS.length)] : LEAF[1]));
      }
    } else if (!lod) {
      // a rear rack
      f.paint(metal, CHROME);
      for (const s of [-1, 1]) f.beam(W(-0.5, 0.36, s * 0.06), W(-0.6, 0.7, s * 0.08), 0.008);
      f.box(-0.52, 0.7, 0.7 * lean, 0.14, 0.715, 0.09);
    }
  },

  bench(f, r, v, lod, pools, C, o = {}) {
    const wood = o.wood ?? (v % 2 ? lin(0x7a5236) : lin(0x8a5a38));
    const half = 0.95;
    const glow = o.glow ?? null; // her bench: a warm bounce keeps the wood warm, not black
    if (glow) f.P.emit(glow, 1);
    // the seat: four slats with gaps, their top edges eased
    for (let k = 0; k < 4; k++) {
      if (lod >= 2 && k % 2) continue;
      const z = -0.17 + k * 0.115;
      const c = shade(wood, 0.92 + 0.08 * ((k * 7 + v) % 3));
      f.paint(c, TIMBER);
      f.box(0, 0.42, z, half, 0.462, lod >= 2 ? 0.1 : 0.048);
      if (!lod) { f.paint(shade(c, 1.12), TIMBER); f.box(0, 0.462, z, half - 0.008, 0.47, 0.036); }
    }
    if (lod < 2) {
      // the backrest: three slats, leaning back
      for (let k = 0; k < 3; k++) {
        const yc = 0.6 + k * 0.13, zc = -0.27 - (yc - 0.55) * 0.18;
        f.paint(shade(wood, 0.95 + 0.1 * (k % 2)), TIMBER);
        f.obox([0, yc, zc], [half, 0, 0], [0, 0.05, -0.009], [0, 0.0035, 0.019]);
      }
    }
    f.P.emit(null);
    // cast-iron ends: curved legs, an arm with a scroll, the back support
    f.paint(o.iron ?? IRON, IRONED);
    for (const s of [-1, 1]) {
      const lx = s * (half - 0.12);
      if (lod >= 2) { f.box(lx, 0, 0, 0.035, 0.42, 0.26); continue; }
      const seg = lod ? 4 : 6;
      f.tube([[lx, 0, 0.25], [lx, 0.2, 0.2], [lx, 0.42, 0.18]], [0.026, 0.022, 0.02], seg);
      f.tube([[lx, 0, -0.27], [lx, 0.25, -0.22], [lx, 0.45, -0.24], [lx, 0.97, -0.37]], [0.026, 0.022, 0.022, 0.018], seg);
      f.box(lx, 0.39, -0.02, 0.025, 0.42, 0.22);
      f.tube([[lx, 0.42, 0.18], [lx, 0.6, 0.22], [lx, 0.66, 0.08], [lx, 0.64, -0.1], [lx, 0.62, -0.27]], [0.02, 0.022, 0.024, 0.022, 0.02], seg);
      if (!lod) {
        const sc = [];
        for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI * 1.6 + 1.2, rr = 0.06 * (1 - i / 12); sc.push([lx, 0.55 + Math.sin(a) * rr, 0.2 + Math.cos(a) * rr]); }
        f.tube(sc, sc.map((_, i) => 0.014 - i * 0.0008), 4);
        for (const z of [0.25, -0.27]) f.box(lx, 0, z, 0.045, 0.025, 0.05);
        f.paint(lin(0x9a948c), CHROME);
        for (let k = 0; k < 4; k++) f.box(lx, 0.47, -0.17 + k * 0.115, 0.009, 0.476, 0.009);
        f.paint(o.iron ?? IRON, IRONED);
      }
    }
    if (!lod && o.plaque !== false) {
      f.paint(lin(0xc8a050)).emit(shade(lin(0xc8a050), 0.02), 0);
      f.obox([0, 0.73, -0.281], [0.09, 0, 0], [0, 0.022, -0.004], [0, 0.0008, 0.004]);
      f.P.emit(null);
    }
  },

  busStop(f, r, v, lod) {
    const frame = v % 2 ? lin(0x2f4a5a) : lin(0x3a3a38);
    f.paint(frame, ENAMEL);
    for (const x of [-1.6, 1.6]) {
      for (const z of [-0.55, 0.45]) {
        f.box(x, 0, z, 0.04, 2.5, 0.04);
        if (lod < 2) f.box(x, 0, z, 0.08, 0.025, 0.08);
      }
    }
    // the roof, gently overhanging toward the street (+z), a pale fascia and a gutter
    f.box(0, 2.5, 0.05, 1.75, 2.62, 0.85);
    if (lod < 2) {
      f.paint(shade(frame, 1.5), ENAMEL);
      f.box(0, 2.52, 0.92, 1.76, 2.6, 0.025);
      f.paint(shade(frame, 0.7), ENAMEL);
      f.box(0, 2.62, 0.05, 1.68, 2.64, 0.78);
    }
    // back glass in a framed panel, the ad panel lit from inside
    f.paint(lin(0x2a3438), PANE);
    if (lod >= 2) f.box(-0.4, 0.15, -0.56, 1.15, 2.4, 0.015);
    else {
      // clear glass is mostly not there: its frosted bands (so nobody walks into it) and its green edges
      f.paint(lin(0xb4c2c0), PANE);
      for (const y of [0.95, 1.06, 1.17]) f.box(-0.4, y, -0.56, 1.13, y + 0.05, 0.004);
      f.paint(lin(0x3c5a50), PANE);
      for (const x of [-1.55, -0.42, 0.75]) f.box(x, 0.16, -0.56, 0.006, 2.38, 0.008);
    }
    f.P.emit(null); f.paint(frame, ENAMEL);
    if (lod < 2) for (const y of [0.12, 1.22, 2.38]) f.box(-0.4, y, -0.56, 1.16, y + 0.04, 0.025);
    f.box(1.25, 0.25, -0.56, 0.36, 2.25, 0.04);
    f.paint(lin(0xf4ecd8)).emit(shade(lin(0xfff0d0), 0.6), 1);
    f.box(1.25, 0.3, -0.515, 0.32, 2.2, 0.006);
    if (!lod) {
      // the poster: a sky, a sun, a line of type
      f.paint(PAINT[(v + 1) % PAINT.length]).emit(shade(PAINT[(v + 1) % PAINT.length], 0.3), 1);
      f.box(1.25, 1.2, -0.507, 0.26, 2.05, 0.002);
      f.paint(lin(0xf2d04a)).emit(shade(lin(0xf2d04a), 0.4), 1);
      f.disc([1.25, 1.7, -0.503], [1, 0, 0], [0, 1, 0], 0.1, 10);
      f.paint(lin(0x2a2826)).emit(null);
      for (let k = 0; k < 3; k++) f.box(1.25, 0.6 + k * 0.1, -0.507, 0.2 - k * 0.04, 0.64 + k * 0.1, 0.002);
    }
    f.P.emit(null);
    if (lod < 2) {
      // a slatted bench on two supports
      f.paint(WOOD, TIMBER);
      for (let k = 0; k < 3; k++) f.box(-0.4, 0.45, -0.38 + k * 0.1, 1.0, 0.49, 0.04);
      f.paint(IRON, IRONED);
      for (const x of [-1.2, 0.4]) { f.box(x, 0, -0.3, 0.03, 0.45, 0.15); f.box(x, 0, -0.3, 0.06, 0.02, 0.17); }
      timetable(f, -1.5, 1.0, 1.7, -0.5, 0.1);
      // the stop sign: a roundel on a pole
      f.paint(lin(0x9aa0a6), CHROME);
      f.cyl(2.2, 0, 0.6, 0.04, 0.04, 2.55, 6, false);
      f.cyl(2.2, 0, 0.6, 0.07, 0.06, 0.1, 6);
      f.paint(v % 2 ? lin(0xe2b04a) : lin(0x3f6b8a), ENAMEL);
      f.disc([2.2, 2.68, 0.64], [1, 0, 0], [0, 1, 0], 0.26, lod ? 8 : 16);
      f.paint(CREAM, ENAMEL);
      f.disc([2.2, 2.68, 0.646], [1, 0, 0], [0, 1, 0], 0.17, lod ? 8 : 16);
      f.paint(v % 2 ? lin(0x3f6b8a) : lin(0xc8402e), ENAMEL);
      f.box(2.2, 2.64, 0.652, 0.3, 2.72, 0.004);
      f.paint(CREAM, ENAMEL);
      f.box(2.2, 1.95, 0.64, 0.18, 2.35, 0.012);
      // a waste bin with a lid
      f.paint(lin(0x3a5a4a), ENAMEL);
      f.cyl(-2.1, 0, 0.3, 0.2, 0.22, 0.75, 10, false);
      f.paint(lin(0x2a3e34), ENAMEL);
      f.cyl(-2.1, 0.75, 0.3, 0.23, 0.16, 0.08, 10);
    }
  },

  lamp(f, r, v, lod, pools, C, o = {}) {
    const lantern = o.lantern ?? v % 2 === 0;
    const h = o.h ?? (v % 2 ? 6.0 : 4.6);
    const poolY = o.poolY ?? 0.13;
    const s8 = lod ? 5 : 6;
    f.paint(IRON, IRONED);
    // a moulded base, a fluted plinth, a tapering shaft with collars
    f.cyl(0, 0, 0, 0.2, 0.19, 0.08, s8);
    f.cyl(0, 0.08, 0, 0.16, 0.13, 0.42, s8, false);
    f.cyl(0, 0.5, 0, 0.15, 0.1, 0.08, s8);
    f.cyl(0, 0.58, 0, 0.085, 0.06, h - 0.58, s8, false);
    if (lod < 2) f.cyl(0, 0.95, 0, 0.09, 0.09, 0.04, s8, false);
    if (lantern) {
      f.cyl(0, h - 0.06, 0, 0.065, 0.15, 0.09, s8);
      f.cyl(0, h + 0.03, 0, 0.15, 0.16, 0.05, lod ? 6 : 12);
      f.paint(lin(0xfff0d0), OPAL).emit(shade(BULB, 1.0), 1);
      // an opal glass, swelling toward its shoulder, in a cage of six bars
      f.tube([[0, h + 0.08, 0], [0, h + 0.3, 0], [0, h + 0.5, 0], [0, h + 0.6, 0]], [0.1, 0.155, 0.18, 0.15], lod ? 6 : 10);
      f.P.emit(null); f.paint(IRON, IRONED);
      if (lod < 2) {
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
          f.tube([[ca * 0.12, h + 0.06, sa * 0.12], [ca * 0.17, h + 0.3, sa * 0.17], [ca * 0.2, h + 0.6, sa * 0.2]], [0.009, 0.009, 0.009], 3);
        }
      }
      // the hood: a rim, an ogee roof
      f.cyl(0, h + 0.58, 0, 0.23, 0.24, 0.04, lod ? 6 : 12);
      f.tube([[0, h + 0.62, 0], [0, h + 0.7, 0], [0, h + 0.8, 0], [0, h + 0.9, 0]], [0.25, 0.17, 0.09, 0.03], lod ? 6 : 12);
      if (lod < 2) {
        f.cyl(0, h + 0.88, 0, 0.03, 0.005, 0.1, 5);
        for (const s of [-1, 1]) {
          f.tube([[0, h - 0.45, 0], [s * 0.12, h - 0.3, 0], [s * 0.17, h - 0.1, 0], [s * 0.13, h + 0.02, 0]], [0.016, 0.014, 0.012, 0.01], 3);
        }
      }
      const p = f.w(0, 0, 0);
      pools?.add(p[0], f.y + poolY, p[2], h * 2.3, 0.85, h + 0.3);
      return;
    }
    // a swan-neck arm over the street (+z) with a scroll beneath, a bell hood
    f.tube([[0, h - 0.3, 0], [0, h + 0.12, 0.25], [0, h + 0.22, 0.8], [0, h + 0.2, 1.3]], [0.05, 0.045, 0.04, 0.035], lod ? 4 : 6);
    if (lod < 2) {
      f.tube([[0, h - 0.9, 0], [0, h - 0.45, 0.28], [0, h - 0.1, 0.62], [0, h + 0.15, 0.9]], [0.022, 0.02, 0.018, 0.016], 4);
      const sc = [];
      for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI * 1.7; sc.push([0, h - 0.5 + Math.cos(a) * 0.09 * (1 - i / 14), 0.2 + Math.sin(a) * 0.09 * (1 - i / 14)]); }
      f.tube(sc, sc.map(() => 0.013), 3);
    }
    f.cyl(0, h + 0.1, 1.3, 0.035, 0.035, 0.12, 6, false);
    // a bell hood, open below
    if (lod) f.cyl(0, h - 0.06, 1.3, 0.34, 0.07, 0.18, 6);
    else {
      f.tube([[0, h - 0.08, 1.3], [0, h - 0.02, 1.3], [0, h + 0.05, 1.3], [0, h + 0.13, 1.3]], [0.35, 0.29, 0.17, 0.06], 12);
      f.P.color(shade(IRON, 0.6));
      f.cyl(0, h - 0.078, 1.3, 0.34, 0.34, 0.004, 12, true);
    }
    f.paint(lin(0xfff0d0), OPAL).emit(shade(BULB, 1.0), 1);
    if (lod) f.cyl(0, h - 0.18, 1.3, 0.15, 0.26, 0.12, 6, false);
    else f.tube([[0, h - 0.075, 1.3], [0, h - 0.15, 1.3], [0, h - 0.23, 1.3], [0, h - 0.27, 1.3], [0, h - 0.285, 1.3]], [0.25, 0.235, 0.16, 0.08, 0.001], 12); // an opal bowl
    f.P.emit(null);
    if (lod < 2) { f.paint(IRON, IRONED); f.blob(0, h + 0.26, 1.3, 0.035, 0.05, 0.035, 0, 0, 3); }
    const p = f.w(0, 0, 1.3);
    pools?.add(p[0], f.y + poolY, p[2], h * 2.1, 1, h - 0.2);
  },

  hydrant(f, r, v, lod) {
    const col = v % 2 ? lin(0xe2b04a) : lin(0xc8402e);
    f.paint(lin(0x8a8078), MASONRY);
    f.cyl(0, 0, 0, 0.23, 0.23, 0.03, 10);
    f.paint(shade(col, 0.8), ENAMEL);
    f.cyl(0, 0.03, 0, 0.2, 0.2, 0.07, 10);
    f.paint(col, ENAMEL);
    if (lod >= 2) {
      f.cyl(0, 0.1, 0, 0.14, 0.13, 0.5, 8, false);
      f.cyl(0, 0.6, 0, 0.17, 0.03, 0.22, 8);
      return;
    }
    // the barrel (a few scuffs in the paint), the bonnet, the pentagon nut
    f.tube([[0, 0.1, 0], [0, 0.35, 0], [0, 0.58, 0]], [0.14, 0.132, 0.13], 12, null,
      (i, j) => shade(col, (i * 5 + j * 3 + v) % 7 === 0 ? 0.8 : 1));
    f.cyl(0, 0.56, 0, 0.17, 0.17, 0.05, 12);
    f.cyl(0, 0.61, 0, 0.15, 0.09, 0.12, 12);
    f.paint(shade(col, 0.82), ENAMEL);
    f.cyl(0, 0.73, 0, 0.04, 0.035, 0.05, 5);
    // side outlets and the pumper nozzle, capped
    for (const s of [-1, 1]) {
      f.paint(col, ENAMEL); f.rod([s * 0.1, 0.4, 0], [s * 0.2, 0.4, 0], 0.045, 10);
      f.paint(shade(col, 0.82), ENAMEL); f.rod([s * 0.2, 0.4, 0], [s * 0.235, 0.4, 0], 0.055, 6);
    }
    f.paint(col, ENAMEL); f.rod([0, 0.33, 0.08], [0, 0.33, 0.19], 0.06, 10);
    f.paint(shade(col, 0.82), ENAMEL); f.rod([0, 0.33, 0.19], [0, 0.33, 0.235], 0.072, 6);
    if (!lod) {
      // bolts round both flanges, the caps' chains
      f.paint(shade(col, 0.65), ENAMEL);
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        f.box(Math.cos(a) * 0.185, 0.1, Math.sin(a) * 0.185, 0.012, 0.116, 0.012);
        f.box(Math.cos(a) * 0.16, 0.61, Math.sin(a) * 0.16, 0.01, 0.624, 0.01);
      }
      f.paint(lin(0x3a3634), ENAMEL);
      for (const s of [-1, 1]) f.beam([s * 0.235, 0.36, 0.03], [s * 0.13, 0.29, 0.11], 0.005);
    }
  },

  planter(f, r, v, lod) {
    if (v % 2 === 0) {
      // a long terracotta trough on a stone plinth, a row of flowering plants
      const w = 1.6, tc = lin(0xb4643e);
      f.paint(lin(0xb8ab98), MASONRY);
      f.box(0, 0, 0, w / 2 + 0.05, 0.1, 0.46);
      f.paint(tc, CLAY);
      f.box(0, 0.1, 0, w / 2, 0.5, 0.4);
      if (!lod) {
        f.paint(shade(tc, 0.85), CLAY);
        for (const x of [-0.4, 0, 0.4]) for (const z of [-1, 1]) f.box(x, 0.18, z * 0.4, 0.012, 0.42, 0.008);
      }
      f.paint(shade(tc, 1.15), CLAY);
      f.box(0, 0.5, 0, w / 2 + 0.03, 0.56, 0.43);
      f.paint(lin(0x3a2c22));
      f.box(0, 0.56, 0, w / 2 - 0.05, 0.565, 0.36);
      const n = lod ? 2 : 4;
      for (let k = 0; k < n; k++) {
        const o = (k / (n - 1) - 0.5) * (w - 0.45);
        const p = f.w(o, 0.56, k % 2 ? 0.08 : -0.08);
        const spiky = k % 3 === 1;
        plant(f.P, p[0], p[1], p[2], {
          r: 0.3, h: spiky ? 0.5 : 0.4, blooms: spiky ? null : BLOOMS, flowers: 6, seed: v * 7 + k,
          sway: lod ? 0 : 0.05, lod: lod ? 1 : 0, shape: spiky ? 'spiky' : 'mound',
        });
      }
      return;
    }
    // a round pot with a clipped ball tree
    const pc = v % 4 === 1 ? lin(0xc9bfb2) : lin(0xa85a3a);
    f.paint(shade(pc, 0.85), CLAY);
    f.cyl(0, 0, 0, 0.44, 0.46, 0.06, 12);
    f.paint(pc, CLAY);
    f.cyl(0, 0.06, 0, 0.42, 0.52, 0.58, 12, false);
    f.paint(shade(pc, 1.12), CLAY);
    f.cyl(0, 0.64, 0, 0.56, 0.56, 0.08, 12, false);
    if (!lod) { f.paint(shade(pc, 0.9), CLAY); f.cyl(0, 0.3, 0, 0.47, 0.48, 0.04, 12, false); }
    f.paint(lin(0x3a2c22));
    f.cyl(0, 0.72, 0, 0.55, 0.55, 0.002, 12);
    f.paint(DARK_WOOD, TIMBER);
    f.cyl(0, 0.72, 0, 0.05, 0.04, 0.45, 5, false);
    const p = f.w(0, 0, 0);
    f.P.s = [0, v];
    plant(f.P, p[0], f.y + 0.72, p[2], { r: 0.42, h: 0.62, shape: 'ball', seed: 30 + v, sway: lod ? 0 : 0.08, lod: lod ? 1 : 0 });
  },

  manhole(f, r, v) {
    // a cast lid in its frame, flush with the road; the studs are the shader's (SURF.IRONWORK)
    const n = 18, R = 0.4, P = f.P, y = 0.014;
    const U = (q) => Math.round(127.5 + q * 127.5);
    P.color(lin(0x3a3634));
    const vtx = (a, k) => {
      const c = Math.cos(a) * k, d = Math.sin(a) * k, p = f.w(c * R, y, d * R);
      P.surf(SURF.IRONWORK, U(c), U(d));
      P.v(p[0], p[1], p[2], 0, 1, 0);
    };
    for (let k = 0; k < n; k++) {
      const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
      vtx(0, 0); vtx(a1, 1); vtx(a0, 1);
    }
  },

  newsStand(f, r, v, lod) {
    const col = v % 2 ? lin(0x2f5a4c) : lin(0x6a2e2e);
    f.paint(col, ENAMEL);
    f.box(0, 0, 0, 1.1, 2.3, 0.75);
    f.paint(shade(col, 0.85), ENAMEL);
    f.box(0, 2.3, 0.1, 1.3, 2.45, 0.95);
    // its lit name strip and the open front
    f.paint(CREAM).emit(shade(lin(0xffe2b0), 0.6), 1);
    f.box(0, 2.0, 0.77, 0.9, 2.25, 0.02);
    f.P.emit(null);
    f.paint(lin(0x2a2422));
    f.box(0, 0.9, 0.76, 0.85, 1.9, 0.01);
    if (lod < 2) {
      // racks of magazines and papers, bright covers
      for (let row = 0; row < 3; row++) {
        for (let k = 0; k < 6; k++) {
          f.paint(row === 2 ? lin(0xe8e0d0) : PAINT[(k * 3 + row + v) % PAINT.length]);
          f.obox([-0.7 + k * 0.28, 1.05 + row * 0.3, 0.8], [0.11, 0, 0], [0, 0.13, 0.02], [0, 0, 0.012]);
        }
      }
      // papers on a low table in front
      f.paint(WOOD, TIMBER);
      f.box(0, 0, 1.15, 0.9, 0.7, 0.3);
      f.paint(lin(0xe8e0d0));
      for (let k = -2; k <= 2; k++) f.box(k * 0.34, 0.7, 1.15, 0.14, 0.74, 0.2);
    }
  },

  marketStall(f, r, v, lod, pools, C) {
    // a trestle table heaped with produce under a striped canvas
    f.paint(WOOD, TIMBER);
    f.box(0, 0.78, 0, 1.4, 0.84, 0.6);
    f.paint(DARK_WOOD, TIMBER);
    for (const x of [-1.3, 1.3]) for (const z of [-0.5, 0.5]) f.box(x, 0, z, 0.04, 0.78, 0.04);
    for (const x of [-1.45, 1.45]) for (const z of [-0.75, 0.75]) f.box(x, 0, z, 0.035, z < 0 ? 2.5 : 2.15, 0.035);
    if (lod < 2) {
      for (let k = 0; k < 6; k++) {
        const x = -1.15 + k * 0.46;
        f.paint(lin(0xb8925a), TIMBER);
        f.box(x, 0.84, 0.05, 0.2, 0.98, 0.32);
        const col = PRODUCE[(k + v) % PRODUCE.length];
        f.paint(col);
        f.blob(x, 1.02, 0.05, 0.19, 0.1, 0.28, 0, 0.35, k + v * 13, (h, rr) => shade(col, 0.8 + rr() * 0.4));
      }
      // a scale, a chalkboard price sign
      f.paint(lin(0x9aa0a6), CHROME);
      f.box(1.2, 0.84, -0.4, 0.12, 0.96, 0.1);
      f.paint(lin(0x2c2a28));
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

  puddle(f, r, v, lod, pools, C, o = {}) {
    // The road itself again, wet: the same surface as the ground under it, its extra
    // wetness fading to nothing at the rim, so the water ends in the shader's own
    // ragged shoreline and the patch has no edge of its own.
    const n = 14, P = f.P;
    const R = (0.6 + (v % 3) * 0.35) * 1.45, sx = 1 + (v % 2) * 0.5;
    const kind = o.setts ? SURF.SETTS : SURF.ASPHALT, axis = o.axis ?? AXIS.NONE;
    P.color(o.color ?? lin(0x66635f));
    const rad = [];
    for (let k = 0; k < n; k++) rad.push(R * (0.85 + r() * 0.3));
    const vtx = (k, m, wet) => {
      const a = (k / n) * Math.PI * 2, q = rad[k % n] * m;
      const p = f.w(Math.cos(a) * q * sx, 0.01, Math.sin(a) * q);
      P.surf(kind, axis, wet);
      P.v(p[0], p[1], p[2], 0, 1, 0);
    };
    for (let k = 0; k < n; k++) {
      vtx(0, 0, 230); vtx(k + 1, 0.55, 170); vtx(k, 0.55, 170);
      vtx(k, 0.55, 170); vtx(k + 1, 0.55, 170); vtx(k + 1, 1, 0);
      vtx(k, 0.55, 170); vtx(k + 1, 1, 0); vtx(k, 1, 0);
    }
  },

  boat(f, r, v, lod) {
    // a small moored boat at the waterline (y), bow toward +z
    const hull = PAINT[(v + 2) % PAINT.length];
    const L = 2.4, B = 0.75;
    f.paint(hull, ENAMEL);
    // sides, a little flared, and a pointed bow
    for (const s of [-1, 1]) {
      f.obox([s * B * 0.95, 0.1, -0.2], [0.04, 0, 0], [s * 0.08, 0.32, 0], [0, 0, L * 0.75]);
      f.beam([s * B, 0.38, L * 0.55], [0, 0.45, L], 0.05);
      f.beam([s * B * 0.8, -0.1, L * 0.55], [0, 0.0, L - 0.05], 0.05);
    }
    f.box(0, -0.3, -0.2, B, -0.15, L * 0.75);
    f.paint(shade(hull, 0.7), ENAMEL);
    f.box(0, -0.2, -L * 0.95, B * 0.95, 0.42, 0.05); // transom
    f.paint(CREAM, ENAMEL);
    for (const s of [-1, 1]) f.box(s * B, 0.4, -0.2, 0.07, 0.46, L * 0.75); // gunwales
    f.paint(lin(0x6a5040), TIMBER);
    f.box(0, -0.15, -0.2, B * 0.92, -0.12, L * 0.72); // floor boards
    if (lod < 2) {
      f.paint(WOOD, TIMBER);
      for (const z of [-1.0, 0.2]) f.box(0, 0.15, z, B * 0.9, 0.2, 0.15);
      if (v % 3 === 2) {
        // a little mast with a furled sail
        f.paint(shade(WOOD, 0.8), TIMBER);
        f.cyl(0, 0.2, 0.6, 0.04, 0.03, 3.4, 5, false);
        f.paint(CREAM);
        f.beam([0, 0.9, 0.6], [0, 0.9, -1.2], 0.07);
      } else {
        f.paint(shade(WOOD, 0.85), TIMBER);
        for (const s of [-1, 1]) f.beam([s * B * 0.6, 0.22, -0.4], [s * (B + 0.9), -0.05, -1.0], 0.025);
      }
    }
  },

  tramStop(f, r, v, lod) {
    // a raised platform with a tactile edge, a canopy on two posts, a lit timetable, a bench
    f.paint(lin(0xb8ab98), MASONRY);
    f.box(0, 0, 0, 3.2, 0.25, 1.1);
    f.paint(lin(0xe8dcc0), MASONRY);
    f.box(0, 0.25, 0.95, 3.2, 0.26, 0.12);
    if (!lod) {
      f.paint(lin(0xe2b04a), MASONRY);
      for (let x = -3.05; x <= 3.05; x += 0.22) f.box(x, 0.26, 0.72, 0.08, 0.275, 0.09);
    }
    f.paint(lin(0x2f4a5a), ENAMEL);
    for (const x of [-2.2, 2.2]) {
      f.box(x, 0.25, -0.6, 0.06, 2.9, 0.06);
      if (lod < 2) { f.box(x, 0.25, -0.6, 0.11, 0.29, 0.11); f.box(x, 2.6, -0.6, 0.08, 2.66, 0.08); }
    }
    f.box(0, 2.9, -0.2, 2.8, 3.0, 0.9);
    if (lod < 2) {
      f.paint(shade(lin(0x2f4a5a), 1.6), ENAMEL);
      f.box(0, 2.88, 0.7, 2.82, 3.0, 0.025);
      f.paint(shade(lin(0x2f4a5a), 0.75), ENAMEL);
      for (const x of [-1.4, 0, 1.4]) f.box(x, 2.84, -0.2, 0.03, 2.9, 0.86);
    }
    f.paint(lin(0xf4ecd8)).emit(shade(lin(0xfff0d0), 0.7), 1);
    f.box(-2.2, 1.2, -0.5, 0.35, 2.1, 0.03);
    f.box(0, 2.72, 0.66, 1.2, 2.88, 0.02); // the stop's name, lit
    f.P.emit(null);
    if (!lod) {
      f.paint(lin(0x2a2826));
      for (let k = 0; k < 4; k++) f.box(-1.0 + k * 0.62, 2.78, 0.683, 0.22, 2.82, 0.002);
      for (let y = 1.3; y < 2.0; y += 0.07) f.box(-2.2, y, -0.468, 0.28, y + 0.015, 0.002);
    }
    if (lod < 2) {
      f.paint(WOOD, TIMBER);
      for (let k = 0; k < 3; k++) f.box(0.6, 0.7, -0.62 + k * 0.1, 1.1, 0.75, 0.04);
      for (let k = 0; k < 2; k++) f.box(0.6, 0.95 + k * 0.17, -0.74, 1.1, 1.08 + k * 0.17, 0.02);
      f.paint(IRON, IRONED);
      for (const x of [-0.4, 1.6]) { f.box(x, 0.25, -0.55, 0.03, 0.7, 0.18); f.box(x, 0.7, -0.75, 0.025, 1.3, 0.02); }
      // a waste bin with a lid
      f.paint(lin(0x3a5a4a), ENAMEL);
      f.cyl(2.7, 0.25, -0.5, 0.2, 0.21, 0.72, 10, false);
      f.paint(lin(0x2a3e34), ENAMEL);
      f.cyl(2.7, 0.97, -0.5, 0.22, 0.15, 0.08, 10);
    }
  },

  mailbox(f, r, v, lod) {
    if (v % 2 === 0) {
      // a red pillar box: plinth, mouldings, a domed cap with a boss, the slot under its hood
      const red = lin(0xc8302a);
      const sg = lod ? 10 : 14;
      f.paint(shade(red, 0.7), ENAMEL);
      f.cyl(0, 0, 0, 0.31, 0.31, 0.06, sg);
      f.cyl(0, 0.06, 0, 0.29, 0.27, 0.05, sg);
      f.paint(red, ENAMEL);
      f.cyl(0, 0.11, 0, 0.26, 0.26, 1.1, sg, false);
      f.paint(shade(red, 1.08), ENAMEL);
      f.cyl(0, 1.06, 0, 0.27, 0.27, 0.04, sg, false);
      f.cyl(0, 1.21, 0, 0.3, 0.31, 0.06, sg, false);
      f.cyl(0, 1.27, 0, 0.31, 0.26, 0.04, sg);
      f.cyl(0, 1.31, 0, 0.26, 0.06, 0.14, sg);
      if (lod < 2) f.blob(0, 1.46, 0, 0.05, 0.035, 0.05, 0, 0, 2);
      f.paint(shade(red, 0.9), ENAMEL);
      f.box(0, 1.04, 0.245, 0.16, 1.11, 0.045);
      f.paint(lin(0x1c1a1a), ENAMEL);
      f.box(0, 1.0, 0.258, 0.13, 1.035, 0.014);
      if (!lod) {
        f.paint(shade(red, 0.72), ENAMEL);
        for (const y of [0.3, 0.92]) f.box(0, y, 0.215, 0.17, y + 0.008, 0.05);
        for (const x of [-0.17, 0.17]) f.box(x, 0.3, 0.19, 0.006, 0.928, 0.012);
        f.paint(lin(0xf4f0e8));
        f.box(0, 0.7, 0.25, 0.08, 0.84, 0.014);
        f.paint(lin(0x2a2622));
        for (let q = 0; q < 3; q++) f.box(0, 0.73 + q * 0.03, 0.264, 0.06, 0.738 + q * 0.03, 0.002);
        f.paint(lin(0xf2d04a));
        f.box(0, 0.48, 0.255, 0.05, 0.6, 0.012);
        f.paint(lin(0x1c1a1a));
        f.box(0.11, 0.62, 0.24, 0.008, 0.645, 0.012);
      }
      return;
    }
    // a blue box on legs: a rounded top, a pull-down chute, a label and an emblem
    const blue = lin(0x2f4a7a);
    f.paint(blue, ENAMEL);
    f.box(0, 0.25, 0, 0.3, 1.1, 0.26);
    f.rod([-0.3, 1.1, 0], [0.3, 1.1, 0], 0.26, lod ? 8 : 12);
    f.paint(shade(blue, 0.8), ENAMEL);
    f.box(0, 0.25, 0, 0.31, 0.3, 0.27);
    f.paint(lin(0x1c1a1a), ENAMEL);
    for (const x of [-0.25, 0.25]) for (const z of [-0.2, 0.2]) { f.box(x, 0, z, 0.03, 0.25, 0.03); if (lod < 2) f.box(x, 0, z, 0.05, 0.015, 0.05); }
    f.paint(shade(blue, 1.2), ENAMEL);
    f.obox([0, 1.12, 0.29], [0.19, 0, 0], [0, 0.07, 0.04], [0, -0.01, 0.02]);
    f.paint(lin(0x1c1a1a), ENAMEL);
    f.box(0, 1.0, 0.27, 0.16, 1.03, 0.02);
    if (!lod) {
      f.paint(lin(0xf4f0e8));
      f.box(0, 0.55, 0.262, 0.17, 0.78, 0.004);
      f.paint(lin(0x2a2622));
      for (let q = 0; q < 4; q++) f.box(-0.03, 0.6 + q * 0.04, 0.267, 0.12 - (q % 2) * 0.03, 0.612 + q * 0.04, 0.002);
      f.paint(lin(0xe8e0d0));
      f.disc([0, 0.9, 0.262], [1, 0, 0], [0, 1, 0], 0.06, 12);
      f.paint(blue, ENAMEL);
      f.disc([0, 0.9, 0.264], [1, 0, 0], [0, 1, 0], 0.035, 8);
    }
  },

  signpost(f, r, v, lod) {
    f.paint(lin(0x2f3e36), ENAMEL);
    f.cyl(0, 0, 0, 0.11, 0.1, 0.25, 8);
    f.cyl(0, 0.25, 0, 0.075, 0.05, 2.85, 8, false);
    if (lod < 2) { f.cyl(0, 2.95, 0, 0.065, 0.065, 0.04, 8); f.cyl(0, 3.08, 0, 0.03, 0.0, 0.18, 6); }
    f.blob(0, 3.08, 0, 0.08, 0.06, 0.08, 0, 0, 3);
    const n = 2 + (v % 2);
    for (let k = 0; k < n; k++) {
      const a = (k * 2.1 + v) % (Math.PI * 2);
      const dx = Math.cos(a), dz = Math.sin(a);
      const y = 2.75 - k * 0.38;
      // a finger board with a pointed tip and a fine border
      f.paint(k % 2 ? CREAM : lin(0x2f5a4c), ENAMEL);
      f.obox([dx * 0.5, y, dz * 0.5], [dx * 0.45, 0, dz * 0.45], [0, 0.13, 0], [-dz * 0.025, 0, dx * 0.025]);
      const t0 = [dx * 0.95, y + 0.13, dz * 0.95], t1 = [dx * 0.95, y - 0.13, dz * 0.95], tip = [dx * 1.08, y, dz * 1.08];
      for (const s of [-1, 1]) f.tri([t0[0] - dz * 0.025 * s, t0[1], t0[2] + dx * 0.025 * s], [t1[0] - dz * 0.025 * s, t1[1], t1[2] + dx * 0.025 * s], [tip[0] - dz * 0.025 * s, tip[1], tip[2] + dx * 0.025 * s], [-dz * s, 0, dx * s]);
      if (lod < 2) {
        f.paint(k % 2 ? lin(0x2f5a4c) : CREAM).emit(shade(lin(0xffe2b0), 0.15), 1);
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
  const color = P.c, emit = P.e, surf = P.sf;
  fn(f, r, variant, lod, pools ?? null, C ?? null, pl.opts && typeof pl.opts === 'object' ? pl.opts : {});
  P.c = color; P.e = emit; P.sf = surf; P.swayK = 0;
  return true;
}

