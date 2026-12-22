// Kyoto's street furniture: paper street lamps, lantern rows over the lanes, stone
// lanterns, torii, temple walls and gates, the river's wooden bridges, and moss,
// gravel and raked sand where other cities have paving.
import { mulberry32 } from '../../core/rng.js';
import { lin, shade } from '../../world/builder.js';
import { SURF } from '../../world/surf.js';
import { RIVER, BRIDGE, deckHeight } from '../../world/districts.js';
import { chochin, VERMILION, DARK_WOOD, GRANITE, PAPER, FLAME } from './build.js';

const TILE_DARK = lin(0x565b60);
const PLASTER = lin(0xe2d8c2);
const EARTH = lin(0xb79a72);
const INK = lin(0x1b1815);
const BRONZE = lin(0x5d7a68);
const CEDAR = lin(0x7d6a56);
const SAND = lin(0xbdb6a6);
const MOSS_GROUND = lin(0x5f7a3e);
const up = [0, 1, 0];

/** A little tiled roof along a wall or a gate: two slopes and a ridge. */
function capRoof(P, x, z, ax, az, ha, hb, y, rise) {
  const bx = -az, bz = ax, at = (u, v, yy) => [x + ax * u + bx * v, yy, z + az * u + bz * v];
  P.surf(SURF.CLAY).color(TILE_DARK);
  for (const s of [-1, 1]) {
    P.quad(at(-ha, s * hb, y), at(ha, s * hb, y), at(ha, 0, y + rise), at(-ha, 0, y + rise), [bx * s, 1.5, bz * s]);
    P.quad(at(-ha, s * hb, y - 0.09), at(ha, s * hb, y - 0.09), at(ha, s * hb, y), at(-ha, s * hb, y), [bx * s, 0, bz * s]);
    P.tri(at(s * ha, -hb, y), at(s * ha, hb, y), at(s * ha, 0, y + rise), [ax * s, 0, az * s]);
    // round tiles down the slope
    P.color(shade(TILE_DARK, 1.18));
    const n = Math.round(ha * 2 / 0.6);
    for (let k = 0; k <= n; k++) { const u = -ha + (k / n) * 2 * ha; P.beam(at(u, s * hb, y + 0.02), at(u, 0, y + rise + 0.02), 0.045); }
    P.color(TILE_DARK);
  }
  P.quad(at(-ha, -hb, y - 0.09), at(ha, -hb, y - 0.09), at(ha, hb, y - 0.09), at(-ha, hb, y - 0.09), [0, -1, 0]);
  P.box(x, z, ax, az, ha + 0.05, 0.1, y + rise - 0.04, y + rise + 0.16);
}

const DRAW = {
  /** A temple's boundary: a stone foot, ochre plaster with pale lines, a tiled cap. */
  wall(e, P, lod) {
    const h = 2.3;
    P.surf(SURF.STONE, 40).color(GRANITE); P.box(e.x, e.z, e.ax, e.az, e.len / 2, 0.36, 0, 0.5);
    P.surf(0).color(EARTH); P.box(e.x, e.z, e.ax, e.az, e.len / 2, 0.27, 0.5, h);
    if (lod) { P.surf(SURF.CLAY).color(TILE_DARK); P.box(e.x, e.z, e.ax, e.az, e.len / 2, 0.55, h, h + 0.3); P.surf(0); return; }
    P.color(PLASTER);
    for (const y of [0.95, 1.35, 1.75]) P.box(e.x, e.z, e.ax, e.az, e.len / 2, 0.285, y, y + 0.05, ['-y', '+y']);
    P.surf(SURF.WOOD).color(DARK_WOOD); P.box(e.x, e.z, e.ax, e.az, e.len / 2, 0.33, h - 0.12, h);
    capRoof(P, e.x, e.z, e.ax, e.az, e.len / 2, 0.66, h + 0.08, 0.42);
    P.surf(0);
  },

  /** The gate: four posts, a beam, a tiled roof one flies over or under. */
  gate(e, P, lod) {
    const wood = e.mat === 2 ? VERMILION : CEDAR, bx = -e.az, bz = e.ax;
    P.surf(SURF.WOOD).color(wood);
    for (const u of [-3.6, 3.6]) for (const v of [-1.3, 1.3]) {
      P.cyl(e.x + e.ax * u + bx * v, 0.3, e.z + e.az * u + bz * v, 0.24, 0.22, 4.9, lod ? 6 : 12, false);
      P.surf(SURF.STONE).color(GRANITE); P.cyl(e.x + e.ax * u + bx * v, 0, e.z + e.az * u + bz * v, 0.38, 0.32, 0.32, 10); P.surf(SURF.WOOD).color(wood);
    }
    for (const v of [-1.3, 1.3]) for (const [y, a] of [[4.2, 4.3], [4.85, 4.7]]) P.box(e.x + bx * v, e.z + bz * v, e.ax, e.az, a, 0.13, y, y + 0.3, null);
    P.color(PLASTER).surf(0); P.box(e.x, e.z, e.ax, e.az, 4.3, 1.2, 4.75, 5.15, null);
    P.surf(SURF.WOOD).color(shade(wood, 0.8)); P.box(e.x, e.z, e.ax, e.az, 5.0, 2.2, 5.12, 5.26, null);
    capRoof(P, e.x, e.z, e.ax, e.az, 5.3, 2.7, 5.3, 1.7);
    P.surf(0);
    if (!lod) chochin(P, e.x, 3.55, e.z, 0.5, 1.2, true);
  },

  /** A stone lantern, a small flame in it. */
  toro(e, P, lod, pools) {
    const { x, z } = e, k = 1;
    P.surf(SURF.STONE).color(shade(GRANITE, 0.92));
    P.cyl(x, 0, z, 0.42, 0.36, 0.22, 6); P.cyl(x, 0.22, z, 0.15, 0.13, 0.95 * k, 8, false); P.cyl(x, 1.17, z, 0.18, 0.36, 0.16, 6);
    P.box(x, z, 1, 0, 0.21, 0.21, 1.33, 1.72, null);
    P.cyl(x, 1.7, z, 0.56, 0.1, 0.3, 6, true, true); P.cyl(x, 2.0, z, 0.1, 0.02, 0.22, 6);
    P.surf(SURF.GLASS).color(PAPER).emit(shade(FLAME, 0.8), 1);
    for (const [ax, az] of [[1, 0], [0, 1]]) P.box(x, z, ax, az, 0.216, 0.11, 1.4, 1.64, ['-y', '+y', '+z', '-z']);
    P.emit(null).surf(0);
    if (!lod) pools?.add(x, 0.17, z, 3.2, 0.3, 1.5);
  },

  /** A torii: two leaning posts, a tie, a sweeping lintel. w: half its opening, h: its height. */
  torii(e, P, lod) {
    const { x, z, ax, az, w, h } = e, r = Math.max(0.16, h * 0.034), at = (u, y) => [x + ax * u, y, z + az * u];
    P.surf(SURF.STONE).color(INK);
    for (const s of [-1, 1]) { const p = at(s * (w + h * 0.02), 0); P.cyl(p[0], 0, p[2], r * 1.5, r * 1.35, h * 0.07, 14); }
    P.surf(SURF.WOOD).color(VERMILION);
    for (const s of [-1, 1]) P.tube([at(s * (w + h * 0.02), 0.03), at(s * w * 0.985, h * 0.5), at(s * w * 0.95, h * 0.9)], [r * 1.08, r, r * 0.92], lod ? 8 : 14);
    const beam = (a, y, hh, d) => P.box(x, z, ax, az, a, d, y, y + hh, null);
    beam(w * 1.2, h * 0.7, h * 0.05, r * 0.55);
    beam(h * 0.022, h * 0.75, h * 0.13, r * 0.4);
    // the lintel, swept up at its ends: vermilion under a black cap
    const L = w * 1.42, n = lod ? 4 : 10, yb = h * 0.875;
    for (let k = 0; k < n; k++) {
      const u0 = -L + (k / n) * 2 * L, u1 = -L + ((k + 1) / n) * 2 * L, c = (u) => h * 0.045 * (u / L) ** 2;
      const y = (c(u0) + c(u1)) / 2, m = (u0 + u1) / 2, X = [ax * (u1 - u0) / 2, (c(u1) - c(u0)) / 2, az * (u1 - u0) / 2];
      P.color(VERMILION); P.obox([x + ax * m, yb + y + h * 0.03, z + az * m], X, [0, h * 0.03, 0], [-az * r * 0.75, 0, ax * r * 0.75], null);
      P.color(INK); P.obox([x + ax * m, yb + y + h * 0.078, z + az * m], X, [0, h * 0.018, 0], [-az * r * 1.15, 0, ax * r * 1.15], null);
    }
    P.surf(0);
  },

  /** A knee-high paper lantern standing at the kerb. */
  andon(e, P, lod, pools) {
    if (lod) return;
    P.surf(SURF.WOOD).color(DARK_WOOD);
    P.box(e.x, e.z, e.ax, e.az, 0.17, 0.17, 0.12, 0.2, null); P.box(e.x, e.z, e.ax, e.az, 0.18, 0.18, 0.86, 0.91, null);
    for (const s of [-1, 1]) for (const q of [-1, 1]) P.box(e.x + (e.ax * s - e.az * q) * 0.145, e.z + (e.az * s + e.ax * q) * 0.145, e.ax, e.az, 0.018, 0.018, 0.2, 0.86);
    P.surf(SURF.GLASS).color(PAPER).emit(shade(FLAME, 0.7), 1);
    P.box(e.x, e.z, e.ax, e.az, 0.13, 0.13, 0.22, 0.84, null);
    P.emit(null).surf(0);
    pools?.add(e.x, 0.17, e.z, 2.6, 0.3, 0.6);
  },
};

function extra(e, P, C, pools, lod) { DRAW[e.kind]?.(e, P, lod, pools); }

function extraColliders(e, add) {
  const box = (u, v, ha, hb, y0, y1, kind = 'solid') => add({ shape: 'box', kind, tag: e.kind, cx: e.x + e.ax * u - e.az * v, cz: e.z + e.az * u + e.ax * v, ax: e.ax, az: e.az, ha, hb, y0, y1 });
  const post = (u, v, r, y1, kind = 'solid') => { const x = e.x + e.ax * u - e.az * v, z = e.z + e.az * u + e.ax * v; add({ shape: 'seg', kind, tag: e.kind, x0: x, y0: 0, z0: z, x1: x, y1, z1: z, r }); };
  if (e.kind === 'wall') box(0, 0, e.len / 2, 0.5, 0, 2.7);
  else if (e.kind === 'gate') {
    for (const u of [-3.6, 3.6]) for (const v of [-1.3, 1.3]) post(u, v, 0.22, 4.9);
    box(0, 0, 5, 2.2, 4.3, 5.9); box(0, 0, 5, 1.0, 5.9, 6.9);
  } else if (e.kind === 'torii') {
    const r = Math.max(0.16, e.h * 0.034);
    post(-e.w, 0, r, e.h * 0.95); post(e.w, 0, r, e.h * 0.95);
    box(0, 0, e.w * 1.2, r * 0.6, e.h * 0.7, e.h * 0.75); box(0, 0, e.w * 1.4, r, e.h * 0.875, e.h * 0.98);
  } else if (e.kind === 'toro') post(0, 0, 0.3, 1.9, 'soft');
}

/** The street lamp: a dark cedar post, a small roof, a square paper lantern. */
function lamp(L, P, pools) {
  const dx = L.dx ?? 0, dz = L.dz ?? 1, h = Math.min(L.h, 4.2), x = L.x + dx * 0.55, z = L.z + dz * 0.55;
  P.surf(SURF.STONE).color(GRANITE); P.box(L.x, L.z, 1, 0, 0.17, 0.17, 0, 0.35);
  P.surf(SURF.WOOD).color(DARK_WOOD);
  P.box(L.x, L.z, 1, 0, 0.075, 0.075, 0.35, h);
  P.box(L.x + dx * 0.32, L.z + dz * 0.32, dx, dz, 0.5, 0.045, h - 0.35, h - 0.24, null);
  P.beam([L.x, h - 0.95, L.z], [L.x + dx * 0.45, h - 0.36, L.z + dz * 0.45], 0.03);
  P.box(x, z, dx, dz, 0.3, 0.3, h - 0.5, h - 0.44, null);
  P.box(x, z, dx, dz, 0.18, 0.18, h - 1.1, h - 1.04, null);
  for (const s of [-1, 1]) for (const q of [-1, 1]) P.beam([x + (dx * s - dz * q) * 0.21, h - 0.5, z + (dz * s + dx * q) * 0.21], [x + (dx * s - dz * q) * 0.16, h - 1.06, z + (dz * s + dx * q) * 0.16], 0.014);
  P.surf(SURF.GLASS).color(PAPER).emit(shade(FLAME, 1.0), 1);
  P.box(x, z, dx, dz, 0.165, 0.165, h - 1.04, h - 0.5, null);
  P.emit(null).surf(0);
  pools.add(x, L.park ? 0.25 : 0.17, z, 6.5, 0.8, h - 0.8);
}

/** A cord of paper lanterns, white and red in turn. */
function strings(l, P) {
  const r = mulberry32((l.seed ?? 7) + 3), n = 10, start = r() < 0.5 ? 0 : 1;
  const pt = (t) => [l.x0 + (l.x1 - l.x0) * t, l.y0 + (l.y1 - l.y0) * t - l.sag * 4 * t * (1 - t), l.z0 + (l.z1 - l.z0) * t];
  P.color(INK);
  for (let i = 0; i < n; i++) P.beam(pt(i / n), pt((i + 1) / n), 0.014);
  const len = Math.hypot(l.x1 - l.x0, l.z1 - l.z0), m = Math.max(4, Math.round(len / 1.25));
  for (let i = 1; i < m; i++) { const p = pt(i / m); chochin(P, p[0], p[1] - 0.3, p[2], 0.17, 0.44, (i + start) % 2 === 0); }
}

/** The river's bridges: planks on timber trestles; the guide's own in vermilion with bronze caps. */
function bridge(P, pools, x, lod) {
  const zr = RIVER.z, S = BRIDGE.span, hw = BRIDGE.halfWidth, red = Math.round(x / 84) === 7;
  const rail = red ? VERMILION : CEDAR, n = lod ? 8 : 18, y = (z) => deckHeight(z - zr);
  for (let i = 0; i < n; i++) {
    const za = zr - S + (2 * S * i) / n, zb = zr - S + (2 * S * (i + 1)) / n, ya = y(za), yb = y(zb);
    P.surf(SURF.WOOD, 128, 28).color(shade(CEDAR, 0.95));
    P.quad([x - hw, ya, za], [x - hw, yb, zb], [x + hw, yb, zb], [x + hw, ya, za], up);
    P.color(shade(CEDAR, 0.5));
    P.quad([x - hw, ya - 0.5, za], [x + hw, ya - 0.5, za], [x + hw, yb - 0.5, zb], [x - hw, yb - 0.5, zb], [0, -1, 0]);
    for (const s of [-1, 1]) {
      const c = [x + s * hw, (ya + yb) / 2, (za + zb) / 2], Z = [0, (yb - ya) / 2, (zb - za) / 2];
      P.surf(SURF.WOOD).color(rail);
      P.obox([c[0], c[1] - 0.2, c[2]], Z, [0, 0.32, 0], [0.16, 0, 0], null);
      P.obox([c[0], c[1] + 1.05, c[2]], Z, [0, 0.075, 0], [0.09, 0, 0], null);
      if (!lod) P.obox([c[0], c[1] + 0.62, c[2]], Z, [0, 0.05, 0], [0.05, 0, 0], null);
      const cap = i % 3 === 0;
      P.box(x + s * hw, za, 1, 0, cap ? 0.13 : 0.07, cap ? 0.13 : 0.07, ya, ya + (cap ? 1.35 : 1.05));
      if (cap) { P.surf(SURF.METAL, 150, 110).color(red ? BRONZE : INK); P.cyl(x + s * hw, ya + 1.35, za, 0.15, 0.13, 0.16, 8); P.blob(x + s * hw, ya + 1.62, za, 0.13, 0.17, 0.13, 1, 0, 1, null, true); }
    }
  }
  P.surf(SURF.WOOD).color(shade(CEDAR, 0.7));
  for (const z of [zr - 12, zr - 4, zr + 4, zr + 12]) {
    for (const u of [-6, -2, 2, 6]) P.cyl(x + u, -1.3, z, 0.26, 0.24, y(z) + 0.8, lod ? 5 : 10, false);
    P.box(x, z, 1, 0, hw, 0.2, y(z) - 0.95, y(z) - 0.5, null);
    P.box(x, z, 1, 0, hw - 1, 0.09, 0.15, 0.45, null);
  }
  P.surf(0);
  if (lod) return;
  for (const z of [zr - 14, zr + 14]) for (const s of [-1, 1]) {
    P.surf(SURF.WOOD).color(rail); P.box(x + s * hw, z, 1, 0, 0.1, 0.1, y(z), y(z) + 2.6);
    P.box(x + s * (hw - 0.25), z, 1, 0, 0.4, 0.05, y(z) + 2.5, y(z) + 2.6, null); P.surf(0);
    chochin(P, x + s * (hw - 0.5), y(z) + 2.05, z, 0.24, 0.62, false);
    pools.add(x + s * (hw - 0.9), y(z) + 0.05, z, 4.5, 0.5, 2);
  }
}

const clip = (r, c) => { const o = { x0: Math.max(r.x0, c.x0), x1: Math.min(r.x1, c.x1), z0: Math.max(r.z0, c.z0), z1: Math.min(r.z1, c.z1) }; return o.x1 > o.x0 && o.z1 > o.z0 ? o : null; };

/** Over the plain paving inside a block: moss and gravel in the gardens, raked sand and a stone path in a temple. */
function blockGround(P, blk, rect, lod) {
  const lay = (r, y, kind, rgb, a = 0) => { const q = clip(r, rect); if (!q) return; P.surf(kind, a).color(rgb); P.quad([q.x0, y, q.z0], [q.x0, y, q.z1], [q.x1, y, q.z1], [q.x1, y, q.z0], up); };
  const R = blk.rect;
  if (blk.temple) {
    const { gx, gz, sgn } = blk.temple, cz = (R.z0 + R.z1) / 2;
    lay({ x0: R.x0 + 1, x1: R.x1 - 1, z0: R.z0 + 1, z1: R.z1 - 1 }, 0.135, SURF.GRAVEL, SAND);
    for (const [x0, x1] of [[R.x0 + 1, gx - 21], [gx + 21, R.x1 - 1]]) lay({ x0, x1, z0: R.z0 + 1, z1: R.z1 - 1 }, 0.15, SURF.LAWN, MOSS_GROUND);
    lay({ x0: gx - 2, x1: gx + 2, z0: Math.min(gz, cz), z1: Math.max(gz, cz) }, 0.165, SURF.WALK, shade(GRANITE, 1.05));
    void sgn;
  } else if (blk.garden) {
    const g = blk.garden, mx = (g.x0 + g.x1) / 2;
    lay({ x0: g.x0 - 1, x1: g.x1 + 1, z0: g.z0 - 1, z1: g.z1 + 1 }, 0.135, SURF.LAWN, MOSS_GROUND);
    if (!lod) lay({ x0: mx - 1.1, x1: mx + 1.1, z0: g.z0, z1: g.z1 }, 0.15, SURF.GRAVEL, SAND);
  }
  P.surf(0);
}

export const hooks = { extra, extraColliders, lamp, strings, bridge, blockGround };
