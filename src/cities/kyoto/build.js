// Kyoto's buildings drawn from their `form` (layout.js): timber walls (the facade
// shader's timber styles), tiled roofs from ring stacks (roofs.js), eaves, ridges,
// lattices, noren, lanterns. Walls and roofs go into F, so far tiles keep their
// silhouettes; everything small goes into P and C, which far tiles throw away.
import { mulberry32 } from '../../core/rng.js';
import { lin, shade, mixRGB } from '../../world/builder.js';
import { SURF } from '../../world/surf.js';
import { pottedPlant } from '../../world/flora.js';
import { roofHeight } from './roofs.js';

/** Facade styles compiled in under PP_TIMBER (shaders/timber.js). */
const TILES = 7, TIMBER = 8;
const TILE = [0x6d7276, 0x62676c, 0x787c7e, 0x5a5f66, 0x70706e].map(lin);
export const VERMILION = lin(0xb5402a);
export const DARK_WOOD = lin(0x3a2a20);
const CEDAR = lin(0x7d6a56);
const PALE_WOOD = lin(0xa4835c);
const PLASTER = lin(0xe6dfd0);
export const GRANITE = lin(0x9a968c);
const BRONZE = lin(0x5d7a68);
export const PAPER = lin(0xfff0d8);
export const FLAME = lin(0xffb066);
const NOREN = [0x27406b, 0x6e2b2b, 0x3c5a48, 0xd8cdb6, 0x4a3a5a, 0x8a4a2a].map(lin);
const POT = lin(0x5a5650);
const MOSS = [0x4d6a38, 0x5d7a40, 0x3f5a30, 0x6f8a4a].map(lin);

const UP = [0, 1, 0], DOWN = [0, -1, 0];
const SPLITS = [[-1, -0.86, -0.66, -0.35, 0.35, 0.66, 0.86, 1], [-1, -0.7, 0.7, 1], [-1, 1]];

/** The building's own axes: at(u, v) is a world [x, z]. */
function frame(b) {
  const bx = -b.az, bz = b.ax;
  return { bx, bz, at: (u, v) => [b.cx + b.ax * u + bx * v, b.cz + b.az * u + bz * v] };
}

/** World point on ring i, on side k (0 +b, 1 -b, 2 +a, 3 -a), t in -1..1 along it: its corners sweep up. */
function onRing(fr, roof, i, k, t, dy = 0, grow = 0) {
  const g = roof.rings[i], n = roof.rings.length - 1;
  const a = g.a + grow, b = g.b + grow, s = 1 - i / n;
  const p = k < 2 ? fr.at(t * a, k ? -b : b) : fr.at(k === 2 ? a : -a, t * b);
  return [p[0], g.y + dy + roof.lift * s * s * s * t ** 4, p[1]];
}

const SIDE_OUT = (b, fr, k) => (k === 0 ? [fr.bx, 0, fr.bz] : k === 1 ? [-fr.bx, 0, -fr.bz] : k === 2 ? [b.ax, 0, b.az] : [-b.ax, 0, -b.az]);

/** One roof: tiles, gables, eaves and ridges. wallA, wallB: the body it sits on. */
function drawRoof(b, fr, roof, F, P, lod, rgb, body, gableW, seed) {
  const R = roof.rings, n = R.length - 1;
  const ts = roof.lift > 0 ? SPLITS[lod] : SPLITS[2];
  let run = 0;
  for (let i = 0; i < n; i++) {
    const g = R[i], h = R[i + 1], hip = g.a - h.a > 1e-6;
    const len = Math.hypot(h.y - g.y, Math.max(g.b - h.b, 1e-3));
    F.w = [seed % 997, 0, 0, TILES];
    F.f = [0, 0, roof.temple ? 1 : 0, 1];
    F.color(rgb);
    for (let k = 0; k < (hip ? 4 : 2); k++) {
      const o = SIDE_OUT(b, fr, k), out = [o[0] * 0.5, 1, o[2] * 0.5];
      for (let j = 0; j < ts.length - 1; j++) {
        F.quad(onRing(fr, roof, i, k, ts[j]), onRing(fr, roof, i, k, ts[j + 1]), onRing(fr, roof, i + 1, k, ts[j + 1]), onRing(fr, roof, i + 1, k, ts[j]), out,
          [ts[j], run], [ts[j + 1], run], [ts[j + 1], run + len], [ts[j], run + len]);
      }
    }
    if (!hip) {
      // the upright gable, a little inside the tiles' end
      F.w = gableW; F.f = [0, 0, 1, 3]; F.color(PLASTER);
      for (const s of [-1, 1]) {
        const a = s * (g.a - roof.inset), q = [fr.at(a, -g.b), fr.at(a, g.b), fr.at(a, h.b), fr.at(a, -h.b)];
        F.quad([q[0][0], g.y - 0.06, q[0][1]], [q[1][0], g.y - 0.06, q[1][1]], [q[2][0], h.y - 0.06, q[2][1]], [q[3][0], h.y - 0.06, q[3][1]], [s * b.ax, 0, s * b.az],
          [0, -0.5], [2 * g.b, -0.5], [2 * g.b, -0.5], [0, -0.5]);
      }
    }
    run += len;
  }
  if (lod > 1) return;

  // the eave: the row of tile ends, the board under it, and the underside back to the wall
  const wood = b.form.mat === 2 ? VERMILION : DARK_WOOD;
  const hipped = R[0].a - R[1].a > 1e-6;
  const inA = body.halfA, inB = body.halfB, yIn = roofHeight(R, hipped ? 0 : 0, inB) - 0.12;
  for (let k = 0; k < 4; k++) {
    if (k > 1 && !hipped) continue;
    const o = SIDE_OUT(b, fr, k);
    for (let j = 0; j < ts.length - 1; j++) {
      const p = (t, dy) => onRing(fr, roof, 0, k, t, dy);
      P.surf(SURF.CLAY).color(shade(rgb, 0.72));
      P.quad(p(ts[j], -0.09), p(ts[j + 1], -0.09), p(ts[j + 1], 0.02), p(ts[j], 0.02), o);
      P.surf(SURF.WOOD).color(wood);
      P.quad(p(ts[j], -0.2), p(ts[j + 1], -0.2), p(ts[j + 1], -0.09), p(ts[j], -0.09), o);
      const w = (t) => { const q = k < 2 ? fr.at(t * inA, k ? -inB : inB) : fr.at(k === 2 ? inA : -inA, t * inB); return [q[0], yIn, q[1]]; };
      P.color(shade(b.form.mat === 2 ? PLASTER : wood, 0.8));
      P.quad(p(ts[j], -0.18), p(ts[j + 1], -0.18), w(ts[j + 1]), w(ts[j]), DOWN);
    }
    if (lod === 0) {
      // rafters
      const half = k < 2 ? R[0].a : R[0].b, wall = k < 2 ? inA : inB, step = roof.temple ? 0.62 : 0.5;
      const m = Math.floor((2 * wall) / step);
      P.color(shade(wood, 1.15));
      for (let q = 0; q <= m; q++) {
        const x = -wall + (q + 0.5) * ((2 * wall) / (m + 1)), e = onRing(fr, roof, 0, k, x / half, -0.22);
        const c = k < 2 ? fr.at(x, k ? -inB : inB) : fr.at(k === 2 ? inA : -inA, x);
        P.beam([c[0], yIn - 0.05, c[1]], [e[0] - o[0] * 0.08, e[1], e[2] - o[2] * 0.08], 0.045);
      }
    }
  }

  // ridges: a stack of flat tiles under a round one
  const T = R[n], ridge = shade(rgb, 0.82), big = roof.temple ? 1.5 : 1;
  P.surf(SURF.CLAY).color(ridge);
  if (T.a > 0.6 && T.b < 0.2) {
    const h = 0.3 * big;
    P.box(b.cx, b.cz, b.ax, b.az, T.a + 0.04, 0.13 * big, T.y - 0.1, T.y + h);
    P.color(shade(ridge, 1.2));
    P.box(b.cx, b.cz, b.ax, b.az, T.a + 0.07, 0.17 * big, T.y + h, T.y + h + 0.07 * big);
    if (lod === 0) {
      P.color(ridge);
      for (const s of [-1, 1]) {
        // the end tile, shouldered, with its horn
        const [x, z] = fr.at(s * (T.a + 0.08), 0);
        P.box(x, z, b.ax, b.az, 0.08, 0.25 * big, T.y - 0.22, T.y + h * 0.7, null);
        P.box(x, z, b.ax, b.az, 0.08, 0.16 * big, T.y + h * 0.7, T.y + h + 0.14 * big, null);
        P.cyl(x, T.y + h + 0.1 * big, z, 0.06 * big, 0.03, 0.18 * big, 6);
      }
    }
  }
  if (lod === 0 || roof.temple) {
    P.color(ridge);
    const r = 0.1 * big;
    for (let i = 0; i < n; i++) {
      const hip = R[i].a - R[i + 1].a > 1e-6;
      for (const su of [-1, 1]) {
        for (const sv of [-1, 1]) {
          // down the hips, and down the gables' edges
          const p = onRing(fr, roof, i, su > 0 ? 2 : 3, sv, 0.07, hip ? 0 : -0.12), q = onRing(fr, roof, i + 1, su > 0 ? 2 : 3, sv, 0.07, hip ? 0 : -0.12);
          if (!hip) { p[1] -= roof.lift * (1 - i / n) ** 3; q[1] -= roof.lift * (1 - (i + 1) / n) ** 3; }
          P.beam(p, q, r);
        }
      }
      if (!hip && lod === 0) {
        // the barge boards under them
        P.surf(SURF.WOOD).color(wood);
        for (const su of [-1, 1]) {
          for (const sv of [-1, 1]) {
            const a = su * (R[i].a - 0.05), p = fr.at(a, sv * R[i].b), q = fr.at(a, sv * R[i + 1].b);
            P.beam([p[0], R[i].y - 0.15, p[1]], [q[0], R[i + 1].y - 0.15, q[1]], 0.085);
          }
        }
        P.surf(SURF.CLAY).color(ridge);
      }
    }
  }
  P.surf(0);
}

/** A paper lantern on a bracket or a cord: ribs, dark rims, light inside. */
export function chochin(P, x, y, z, r = 0.2, h = 0.5, red = false) {
  const c = red ? lin(0xd8452e) : PAPER;
  P.surf(SURF.GLASS).color(c).emit(shade(red ? lin(0xff5a34) : FLAME, 0.62), 1);
  P.cyl(x, y - h * 0.5, z, r * 0.62, r, h * 0.22, 10, false);
  P.cyl(x, y - h * 0.28, z, r, r, h * 0.56, 10, false);
  P.cyl(x, y + h * 0.28, z, r, r * 0.62, h * 0.22, 10, false);
  P.emit(null).surf(SURF.WOOD).color(lin(0x1c1814));
  P.cyl(x, y - h * 0.56, z, r * 0.64, r * 0.64, h * 0.08, 10, true, true);
  P.cyl(x, y + h * 0.48, z, r * 0.64, r * 0.64, h * 0.08, 10, true, true);
  P.surf(0);
}

/** A split curtain in a doorway: it stirs with the breeze. */
function noren(C, P, c, ex, ez, nx, nz, w, y, h, rgb, r) {
  P.surf(SURF.WOOD).color(PALE_WOOD);
  P.box(c[0], c[1], ex, ez, w / 2 + 0.12, 0.025, y - 0.02, y + 0.03, null);
  P.surf(0);
  const n = Math.max(2, Math.round(w / 0.6)), pw = w / n;
  for (let k = 0; k < n; k++) {
    const o0 = -w / 2 + k * pw + 0.012, o1 = o0 + pw - 0.024;
    C.color(rgb); C.s = [0, r() * 6.28];
    for (let q = 0; q < 3; q++) {
      const ya = y - (h * q) / 3, yb = y - (h * (q + 1)) / 3, sa = q / 6, sb = (q + 1) / 6;
      const p = (o, yy) => [c[0] + ex * o, yy, c[1] + ez * o];
      for (const s of [1, -1]) {
        C.tri(p(o0, ya), p(o1, ya), p(o1, yb), [nx * s, 0, nz * s], null, null, null, sa, sa, sb);
        C.tri(p(o0, ya), p(o1, yb), p(o0, yb), [nx * s, 0, nz * s], null, null, null, sa, sb, sb);
      }
    }
  }
}

/** The street face: {o along it, d out of it} -> world. */
function faceFrame(b, t, name) {
  const bx = -b.az, bz = b.ax;
  const [nx, nz, ex, ez, half, dist] = name === '+a' ? [b.ax, b.az, bx, bz, t.halfB, t.halfA]
    : name === '-a' ? [-b.ax, -b.az, -bx, -bz, t.halfB, t.halfA]
      : name === '+b' ? [bx, bz, -b.ax, -b.az, t.halfA, t.halfB] : [-bx, -bz, b.ax, b.az, t.halfA, t.halfB];
  const fx = b.cx + nx * dist, fz = b.cz + nz * dist;
  return { nx, nz, ex, ez, half, pos: (o, d) => [fx + ex * o + nx * d, fz + ez * o + nz * d] };
}

/** The tiled skirt over a shop front. */
function pentRoof(b, t, f, F, P, lod, rgb, seed) {
  const { y, depth } = b.form.pent, rise = depth * 0.42, h = f.half + 0.12;
  const at = (o, d, yy) => { const p = f.pos(o, d); return [p[0], yy, p[1]]; };
  F.w = [seed % 997, 0, 0, TILES]; F.f = [0, 0, 0, 1]; F.color(rgb);
  const L = Math.hypot(depth, rise);
  F.quad(at(-h, depth, y), at(h, depth, y), at(h, 0, y + rise), at(-h, 0, y + rise), [f.nx, 1, f.nz], [0, 0], [1, 0], [1, L], [0, L]);
  if (lod > 1) return;
  const wood = DARK_WOOD, out = [f.nx, 0, f.nz];
  P.surf(SURF.CLAY).color(shade(rgb, 0.72));
  P.quad(at(-h, depth, y - 0.08), at(h, depth, y - 0.08), at(h, depth, y + 0.02), at(-h, depth, y + 0.02), out);
  P.surf(SURF.WOOD).color(wood);
  P.quad(at(-h, depth, y - 0.18), at(h, depth, y - 0.18), at(h, depth, y - 0.08), at(-h, depth, y - 0.08), out);
  P.color(shade(wood, 0.8));
  P.quad(at(-h, depth, y - 0.17), at(h, depth, y - 0.17), at(h, 0, y + rise - 0.2), at(-h, 0, y + rise - 0.2), DOWN);
  for (const s of [-1, 1]) P.quad(at(s * h, depth, y - 0.18), at(s * h, 0, y + rise - 0.2), at(s * h, 0, y + rise), at(s * h, depth, y + 0.02), [s * f.ex, 0, s * f.ez]);
  P.surf(SURF.CLAY).color(shade(rgb, 0.85));
  { const [x, z] = f.pos(0, 0.08); P.box(x, z, f.ex, f.ez, h, 0.09, y + rise - 0.05, y + rise + 0.13); }
  if (lod === 0) {
    P.surf(SURF.WOOD).color(shade(wood, 1.2));
    const m = Math.floor((2 * h) / 0.5);
    for (let q = 0; q <= m; q++) {
      const o = -h + 0.1 + q * ((2 * h - 0.2) / m);
      P.beam(at(o, 0, y + rise - 0.26), at(o, depth - 0.05, y - 0.2), 0.035);
    }
  }
  P.surf(0);
}

/** What stands and hangs at a near house's door. */
function doorLife(b, t, f, P, C, r, yHead, depth) {
  const form = b.form, half = f.half;
  const door = (r() < 0.5 ? -1 : 1) * half * (0.15 + 0.4 * r());
  // a granite threshold, and the bamboo fence that leans on the wall
  P.surf(SURF.STONE).color(GRANITE);
  { const [x, z] = f.pos(door, 0.35); P.box(x, z, f.ex, f.ez, 0.95, 0.35, 0.12, 0.24, null); }
  if (!form.rich) {
    P.surf(SURF.WOOD).color(shade(CEDAR, 0.8 + 0.4 * r()));
    for (const [a, c] of [[-half + 0.25, door - 1.2], [door + 1.2, half - 0.25]]) {
      if (c - a < 1.4 || r() < 0.35) continue;
      const n = Math.ceil((c - a) / 0.22);
      for (let k = 0; k < n; k++) {
        const o = a + (k + 0.5) * ((c - a) / n), p = f.pos(o, 0.5), q = f.pos(o, 0.28), w = f.pos(o, 0.06);
        P.beam([p[0], 0.12, p[1]], [q[0], 0.62, q[1]], 0.035);
        P.beam([q[0], 0.62, q[1]], [w[0], 0.95, w[1]], 0.035);
      }
    }
  }
  if (form.noren) {
    const w = form.kind === 'house' && !form.rich ? 1.8 + r() * 1.2 : 3;
    noren(C, P, f.pos(door, depth * 0.45), f.ex, f.ez, f.nx, f.nz, w, yHead - 0.28, 0.75, NOREN[Math.floor(r() * NOREN.length)], r);
  }
  if (form.lantern) {
    const red = r() < 0.4, n = form.kind === 'house' && !form.rich ? 1 : 2;
    for (const s of n === 1 ? [1] : [-1, 1]) {
      const [x, z] = f.pos(door + s * 1.35, depth * 0.72);
      P.color(DARK_WOOD); P.beam([x, yHead - 0.05, z], [x, yHead - 0.38, z], 0.012);
      chochin(P, x, yHead - 0.72, z, 0.21, 0.6, red);
    }
  }
  if (form.shop) {
    // the shop's name on a cedar board, over the skirt
    const w = 0.8 + r() * 0.7, o = -door * 0.6, [x, z] = f.pos(o, 0.16);
    const y = (form.pent?.y ?? yHead) + (form.pent ? form.pent.depth * 0.42 : 0) + 0.3;
    P.surf(SURF.WOOD, (Math.atan2(f.ex, f.ez) / Math.PI) * 255).color(PALE_WOOD);
    P.box(x, z, f.ex, f.ez, w, 0.05, y, y + 0.55, null);
    P.surf(0).color(lin(0x17120e));
    const [gx, gz] = f.pos(o, 0.215);
    for (let k = -1; k <= 1; k++) {
      // brush strokes, not letters
      const c = k * w * 0.55;
      for (const [a, h, u, v] of [[0, 0.4, 0.13, 0.018], [0, 0.27, 0.1, 0.015], [-0.02, 0.27, 0.018, 0.15], [0.07, 0.17, 0.04, 0.02]]) P.box(gx + f.ex * (c + a), gz + f.ez * (c + a), f.ex, f.ez, u, 0.006, y + h - v, y + h + v, null);
    }
  }
  for (let k = Math.floor(r() * 3.6); k > 0; k--) {
    const o = door + (r() < 0.5 ? -1 : 1) * (1.25 + r() * Math.max(0.2, half - 2)), [x, z] = f.pos(Math.max(-half + 0.4, Math.min(half - 0.4, o)), 0.75);
    pottedPlant(P, x, 0.12, z, { r: 0.17, h: 0.3, col: shade(POT, 0.7 + 0.8 * r()) }, {
      r: 0.3, h: 0.35 + 0.5 * r(), greens: MOSS, blooms: r() < 0.3 ? [lin(0xe88aa0), lin(0xf0e6e0)] : null, flowers: 5, seed: (b.seed * 31 + k) >>> 0, sway: 0.04, shape: k % 2 ? 'mound' : 'spiky', lod: 0,
    });
  }
}

/** Bracketing under a temple's eave: a beam ring and blocks. */
function brackets(b, fr, t, y, P, lod, rgb, out) {
  P.surf(SURF.WOOD).color(rgb);
  P.box(b.cx, b.cz, b.ax, b.az, t.halfA + 0.12, t.halfB + 0.12, y - 0.62, y - 0.36, null);
  P.box(b.cx, b.cz, b.ax, b.az, t.halfA + out * 0.36, t.halfB + out * 0.36, y - 0.16, y - 0.02, null);
  if (lod) return;
  for (let k = 0; k < 4; k++) {
    const half = k < 2 ? t.halfA : t.halfB, n = Math.max(3, Math.round(half * 2 / 1.7)), o = SIDE_OUT(b, fr, k);
    for (let q = 0; q <= n; q++) {
      const x = -half + (q / n) * 2 * half;
      const p = k < 2 ? fr.at(x, (k ? -1 : 1) * t.halfB) : fr.at((k === 2 ? 1 : -1) * t.halfA, x);
      const ex = -o[2], ez = o[0];
      P.color(rgb);
      P.box(p[0] + o[0] * out * 0.18, p[1] + o[2] * out * 0.18, o[0], o[2], out * 0.2, 0.08, y - 0.36, y - 0.16, null);
      P.color(shade(rgb, 0.85));
      P.box(p[0] + o[0] * out * 0.34, p[1] + o[2] * out * 0.34, ex, ez, 0.36, 0.09, y - 0.3, y - 0.16, null);
    }
  }
  P.surf(0);
}

/** A rail round a storey: posts and two bars. */
function balustrade(b, ha, hb, y, P, rgb, lod) {
  P.surf(SURF.WOOD).color(rgb);
  for (const [cx, cz, ax, az, h, d] of [[0, 1, 1, 0, ha, hb], [0, -1, 1, 0, ha, hb], [1, 0, 0, 1, hb, ha], [-1, 0, 0, 1, hb, ha]]) {
    const ux = b.ax * cx - b.az * cz, uz = b.az * cx + b.ax * cz, ex = b.ax * ax - b.az * az, ez = b.az * ax + b.ax * az;
    const x = b.cx + ux * d, z = b.cz + uz * d;
    P.box(x, z, ex, ez, h + 0.12, 0.05, y + 0.62, y + 0.7, null);
    if (lod) continue;
    P.box(x, z, ex, ez, h, 0.035, y + 0.32, y + 0.37, null);
    const n = Math.max(2, Math.round(h * 2 / 1.1));
    for (let k = 0; k <= n; k++) { const o = -h + (k / n) * 2 * h; P.box(x + ex * o, z + ez * o, ex, ez, 0.045, 0.045, y, y + 0.66); }
  }
  P.surf(0);
}

/** His window in a storey narrower than the ground floor: the same place, counted from its own corner. */
function shiftHole(APT, halfB) {
  const d = (APT.width / 2 - halfB) / APT.bay;
  return { ...APT.hole, u0: APT.hole.u0 - d, u1: APT.hole.u1 - d };
}

function* building(b, F, P, C, api) {
  const form = b.form, lod = b.lod ?? 0, fr = frame(b), seed = b.seed ?? 1;
  const r = mulberry32(seed * 9973 + 17);
  const tile = shade(TILE[seed % TILE.length], 0.9 + 0.2 * r());
  const wallRGB = lin(b.color), keep = form.kind === 'keep';
  const bay = keep ? b.halfB * 2 / 9 : form.kind === 'house' ? 1.9 : form.kind === 'inn' ? 2.3 : form.kind === 'kura' ? 2.6 : 2.3;
  const base = b.base ?? 0, fh = b.floorH;
  const street = keep ? '+a' : b.side > 0 ? '-b' : '+b';
  const body = form.kind === 'house' || form.kind === 'kura';
  const style = (blank) => [seed % 997, blank ? 0 : b.winW, b.winH, TIMBER + 0.1 * form.mat + (form.shop && !blank ? 0.05 : 0)];
  const y0 = form.base ?? 0; // halls stand on a stone platform

  for (let k = 0; k < b.tiers.length; k++) {
    const t = b.tiers[k], A = t.halfA, B = t.halfB;
    const c = (u, v) => fr.at(u * A, v * B);
    const foot = k ? t.y0 : y0;
    const fb = form.kind === 'pagoda' || form.kind === 'hall' ? foot : base, h = form.kind === 'pagoda' || form.kind === 'hall' ? t.y1 - foot : fh;
    for (const [name, p0, p1, out] of [['+a', c(1, -1), c(1, 1), [b.ax, 0, b.az]], ['-a', c(-1, 1), c(-1, -1), [-b.ax, 0, -b.az]], ['+b', c(1, 1), c(-1, 1), [fr.bx, 0, fr.bz]], ['-b', c(-1, -1), c(1, -1), [-fr.bx, 0, -fr.bz]]]) {
      F.w = style(body && name[1] === 'a'); F.color(wallRGB);
      api.wall(F, p0, p1, foot, t.y1 + (k === b.tiers.length - 1 ? 0.1 : 0.5), out, fb, h, bay, keep && name === '+a' && t.y0 < api.APT.holeY0 && t.y1 > api.APT.holeY1 ? shiftHole(api.APT, B) : null);
    }
    if (lod === 0 && k % 2) yield;
  }
  yield;

  const gableW = [seed % 997, 0, 0, TIMBER + 0.1 * (form.mat === 2 ? 2 : form.mat)];
  let n = 0;
  for (const roof of form.roofs) {
    const under = keep ? b.tiers.findLast((t) => t.y0 < roof.rings[0].y + 0.6) : b.tiers[Math.min(n, b.tiers.length - 1)];
    drawRoof(b, fr, roof, F, P, lod, tile, under, gableW, seed);
    n++;
    if (lod === 0) yield;
  }

  const T0 = b.tiers[0];
  if (form.pent && b.side) pentRoof(b, T0, faceFrame(b, T0, street), F, P, lod, tile, seed);
  if (lod > 1) return;

  if (form.kind === 'hall' || form.kind === 'pagoda') {
    const wood = form.mat === 2 ? VERMILION : CEDAR, temple = form.kind === 'hall';
    // a dressed stone platform, steps up to it on the front
    const m = temple ? 1.9 : 1.5;
    P.surf(SURF.STONE, 45).color(GRANITE);
    P.box(b.cx, b.cz, b.ax, b.az, T0.halfA + m, T0.halfB + m, 0, y0 - 0.12);
    P.color(shade(GRANITE, 1.12));
    P.box(b.cx, b.cz, b.ax, b.az, T0.halfA + m + 0.1, T0.halfB + m + 0.1, y0 - 0.12, y0);
    const f = faceFrame(b, T0, street), w = temple ? 2.6 : 1.3;
    for (let k = 0; k < 4; k++) { const [x, z] = f.pos(0, m + 0.1 + 0.17 + k * 0.32); P.box(x, z, f.ex, f.ez, w, 0.18, 0, y0 * (1 - (k + 1) / 5)); }
    P.surf(0);
    if (temple) {
      // round posts under the eave, tied by a beam
      const u = T0.halfA + 1.35, v = T0.halfB + 1.35, eave = roofHeight(form.roofs[0].rings, 0, v) - 0.3;
      P.surf(SURF.WOOD).color(wood);
      for (const s of [-1, 1]) {
        for (let k = 0; k <= 6; k++) { const [x, z] = fr.at(-u + (k / 6) * 2 * u, s * v); P.cyl(x, y0, z, 0.21, 0.19, eave - y0, lod ? 6 : 12, false); }
        for (let k = 1; k < 4; k++) { const [x, z] = fr.at(s * u, -v + (k / 4) * 2 * v); P.cyl(x, y0, z, 0.21, 0.19, eave - y0, lod ? 6 : 12, false); }
        const [x, z] = fr.at(0, s * v); P.box(x, z, b.ax, b.az, u + 0.5, 0.1, eave - 0.55, eave - 0.28, null);
        const [x2, z2] = fr.at(s * u, 0); P.box(x2, z2, b.az, b.ax, v + 0.5, 0.1, eave - 0.55, eave - 0.28, null);
      }
      P.surf(0);
      if (lod === 0) for (const s of [-1, 1]) { const [x, z] = f.pos(s * 3.4, 1.35); chochin(P, x, eave - 1.2, z, 0.42, 1.15, form.mat === 2); }
    }
    for (let k = 0; k < b.tiers.length; k++) {
      const t = b.tiers[k];
      brackets(b, fr, t, t.y1 + (temple ? 0 : -0.15), P, lod, wood, temple ? 1.7 : 1.9);
      if (k && !temple) balustrade(b, t.halfA + 0.55, t.halfB + 0.55, t.y0 + 0.72, P, wood, lod);
      if (lod === 0) yield;
    }
    if (form.finial) {
      // the bronze mast: a base, nine rings, a flame
      const y = b.top, H = form.finial;
      P.surf(SURF.METAL, 160, 110).color(BRONZE);
      P.box(b.cx, b.cz, b.ax, b.az, 0.55, 0.55, y - 0.3, y + 0.25);
      P.cyl(b.cx, y + 0.25, b.cz, 0.5, 0.2, 0.5, 10);
      P.cyl(b.cx, y + 0.3, b.cz, 0.075, 0.04, H, 6);
      for (let k = 0; k < 9; k++) { const q = 0.5 - k * 0.028, yy = y + H * (0.2 + k * 0.065); P.cyl(b.cx, yy, b.cz, q, q * 0.92, 0.1, 12, true, true); }
      P.blob(b.cx, y + H * 0.9, b.cz, 0.2, 0.4, 0.2, 1, 0, 1, null, true);
      P.blob(b.cx, y + H + 0.25, b.cz, 0.16, 0.2, 0.16, 1, 0, 1, null, true);
      P.surf(0);
    }
    return;
  }

  // a stone foot all round
  P.surf(SURF.STONE).color(shade(GRANITE, 0.8));
  P.box(b.cx, b.cz, b.ax, b.az, T0.halfA + 0.06, T0.halfB + 0.06, 0, 0.32);
  P.surf(0);
  if (form.kind === 'kura') {
    if (lod) return;
    // thick shutters stand open at its one high window
    const f = faceFrame(b, T0, '+a');
    P.color(PLASTER);
    for (const s of [-1, 1]) { const [x, z] = f.pos(s * 0.72, 0.2); P.box(x, z, f.nx, f.nz, 0.2, 0.09, 2.9, 3.9, null); }
    P.color(lin(0x1a1613)); { const [x, z] = f.pos(0, 0.02); P.box(x, z, f.ex, f.ez, 0.5, 0.03, 2.95, 3.85, null); }
    return;
  }
  if (lod) return;
  yield;
  if (keep) {
    // rails and the odd lantern along its storeys, clear of the open window and the way out of it
    const f = faceFrame(b, T0, '+a');
    for (let k = 1; k < 3; k++) {
      if (base + k * fh < 2) continue;
      for (const o of [-9.6, -7.2, 7.2, 9.6]) if (r() < 0.5) { const [x, z] = f.pos(o, 0.72); chochin(P, x, base + (k + 1) * fh - 0.75, z, 0.19, 0.5, k % 3 === 0); }
    }
    doorLife({ ...b, form: { ...form, kind: 'inn', shop: true, lantern: true, noren: true } }, T0, f, P, C, r, 3.1, 1.2);
    return;
  }
  const f = faceFrame(b, T0, street);
  if (!b.side) return;
  const yHead = form.pent ? form.pent.y - 0.2 : fh - 0.45, depth = form.pent?.depth ?? 1.5;
  doorLife(b, T0, f, P, C, r, yHead, depth);
  if (form.kind === 'inn') {
    // rails on the upper floors, lanterns under the first skirt
    for (let k = 1; k < b.tiers.length; k++) balustrade(b, b.tiers[k].halfA + 0.5, b.tiers[k].halfB + 0.5, b.tiers[k].y0 + 0.42, P, DARK_WOOD, 0);
    const n = Math.floor(f.half * 2 / 1.7);
    for (let k = 0; k <= n; k++) { const [x, z] = f.pos(-f.half + 0.3 + k * ((2 * f.half - 0.6) / n), 0.95); chochin(P, x, fh - 0.85, z, 0.17, 0.44, true); }
  } else if (r() < 0.6) {
    // reed blinds over the upper windows
    const n = Math.round(f.half * 2 / 1.9), w = f.half * 2 / n;
    P.surf(SURF.WOOD, 0, 3).color(shade(lin(0xa8905c), 0.8 + 0.3 * r()));
    for (let k = 0; k < n; k++) { if (r() < 0.45) continue; const [x, z] = f.pos(-f.half + (k + 0.5) * w, 0.13); P.box(x, z, f.ex, f.ez, w * 0.42, 0.015, fh * 1.24 + 0.5 * r(), fh * 1.24 + 1.45, null); }
    P.surf(0);
  }
}

export const hooks = { building };
export { MOSS, UP };
