// Ground for a street-grid tile: carriageways, sidewalks and curbs, crossings
// and zebra stripes, block paving, park lawns and paths (and the pond), her plaza's paving,
// the river with its quays, and a bridge on every street over it.
// Writes into the tile's builders: P (props, vertex colour + emissive), W
// (water), pools (light pools). `lod` 0 near (full), 1 mid (simple quads).
import { mulberry32 } from '../core/rng.js';
import { HER_DISTANCE } from '../core/config.js';
import { lin, shade, mixRGB } from './builder.js';
import { RIVER, BRIDGE, deckHeight } from './districts.js';
import { HER, plazaLayout } from './landmarks.js';
import { at } from './chunks.js';
import { HS, ROAD_HALF, PX } from './grid.js';
import { subtractRect, PLAZA_RECT, HOME_RECT } from './tiles.js';

const ASPHALT = lin(0x55514f);
const COBBLE = lin(0x7d6c60);
const WALK = lin(0xb8ab9a);
const WALK_OLD = lin(0xb4a088);
const CURB = lin(0xc9bfb2);
const PAVING = lin(0x8f857a);
const LAWN = lin(0x6f8a4c);
const GRAVEL = lin(0xc4b49a);
const LEAF = [0x6f9450, 0x82a457, 0x9cb862, 0x638a48].map(lin);
const STONE = lin(0x8c8074);
const DASH = lin(0xe8dcc0);
const ZEBRA = lin(0xece4d4);
const QUAY = lin(0xb8a68c);
const DECK = lin(0x6a625c);
const BRIDGE_SIDE = lin(0xcdb89a);
const IRON = lin(0x2f2c2c);
const BULB = lin(0xffc27a);

const WATER_EDGE = RIVER.halfWidth;                 // 18: quay wall
const QUAY_EDGE = RIVER.halfWidth + RIVER.bankWidth; // 22: walkway outer edge
const RIVER_BAND = { x0: -1e7, x1: 1e7, z0: RIVER.z - QUAY_EDGE, z1: RIVER.z + QUAY_EDGE };

const up = [0, 1, 0];
function flat(P, r, y) {
  P.quad([r.x0, y, r.z0], [r.x0, y, r.z1], [r.x1, y, r.z1], [r.x1, y, r.z0], up);
}

/** Axis-aligned rect, cut into cells of about `step` m, each its own jittered shade. */
function tiled(P, r, y, col, j, step, rnd, tint = null) {
  const nx = Math.max(1, Math.round((r.x1 - r.x0) / step)), nz = Math.max(1, Math.round((r.z1 - r.z0) / step));
  for (let a = 0; a < nx; a++) {
    for (let b = 0; b < nz; b++) {
      let c = shade(col, 1, j, rnd);
      if (tint) c = tint(c);
      P.color(c);
      flat(P, {
        x0: r.x0 + ((r.x1 - r.x0) * a) / nx, x1: r.x0 + ((r.x1 - r.x0) * (a + 1)) / nx,
        z0: r.z0 + ((r.z1 - r.z0) * b) / nz, z1: r.z0 + ((r.z1 - r.z0) * (b + 1)) / nz,
      }, y);
    }
  }
}

const clipTo = (r, c) => {
  const o = { x0: Math.max(r.x0, c.x0), x1: Math.min(r.x1, c.x1), z0: Math.max(r.z0, c.z0), z1: Math.min(r.z1, c.z1) };
  return o.x1 > o.x0 && o.z1 > o.z0 ? o : null;
};
const minus = (rects, cut) => rects.flatMap((r) => subtractRect(r, cut));

/** A street segment's ground: carriageway, sidewalks and curbs (with its exclusions cut out). */
function segmentGround(P, g, lod, rnd) {
  const old = g.district === 'oldtown';
  const road = old ? COBBLE : ASPHALT;
  const walk = old ? WALK_OLD : WALK;
  const isZ = g.axis === 'z';
  const across = (a, b) => (isZ
    ? { x0: g.ox + a, x1: g.ox + b, z0: g.z0, z1: g.z1 }
    : { x0: g.x0, x1: g.x1, z0: g.oz + a, z1: g.oz + b });
  const cuts = [PLAZA_RECT, ...(isZ ? [RIVER_BAND] : [])];
  const pieces = (r) => cuts.reduce((acc, c) => minus(acc, c), [r]);
  const step = lod === 0 ? (old ? 2.4 : 6) : 1e9;
  for (const r of pieces(across(-ROAD_HALF, ROAD_HALF))) tiled(P, r, 0, road, old ? 0.12 : 0.04, step, rnd);
  for (const sd of [-1, 1]) {
    const a = sd < 0 ? -HS : ROAD_HALF, b = sd < 0 ? -ROAD_HALF : HS;
    for (const r of pieces(across(a, b))) {
      tiled(P, r, 0.12, walk, 0.04, lod === 0 ? 4.5 : 1e9, rnd);
      if (lod === 0) {
        // curb face toward the road
        P.color(CURB);
        const e = sd < 0 ? b : a;
        if (isZ) P.quad([g.ox + e, 0, r.z0], [g.ox + e, 0, r.z1], [g.ox + e, 0.12, r.z1], [g.ox + e, 0.12, r.z0], [-sd, 0, 0]);
        else P.quad([r.x0, 0, g.oz + e], [r.x1, 0, g.oz + e], [r.x1, 0.12, g.oz + e], [r.x0, 0.12, g.oz + e], [0, 0, -sd]);
      }
    }
  }
  if (lod === 0 && !old && g.district !== 'park' && g.district !== 'plaza') {
    // a dashed centre line
    P.color(DASH);
    for (let t = 2; t < g.len - 2; t += 8) {
      const r = isZ
        ? { x0: g.ox - 0.08, x1: g.ox + 0.08, z0: g.oz - t - 3, z1: g.oz - t }
        : { x0: g.ox + t, x1: g.ox + t + 3, z0: g.oz - 0.08, z1: g.oz + 0.08 };
      for (const q of pieces(r)) flat(P, q, 0.03);
    }
  }
}

/** An intersection: road cross, raised corners, zebra stripes on each arm that exists. */
function crossingGround(P, c, lod, rnd) {
  const sq = { x0: c.x - HS, x1: c.x + HS, z0: c.z - HS, z1: c.z + HS };
  if (c.river) return; // the bridge deck carries the Z-street over the river here
  const keep = (r) => subtractRect(r, PLAZA_RECT);
  for (const r of keep(sq)) tiled(P, r, 0, ASPHALT, 0.04, lod === 0 ? 8 : 1e9, rnd);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const r = { x0: c.x + (sx < 0 ? -HS : ROAD_HALF), x1: c.x + (sx < 0 ? -ROAD_HALF : HS), z0: c.z + (sz < 0 ? -HS : ROAD_HALF), z1: c.z + (sz < 0 ? -ROAD_HALF : HS) };
      P.color(WALK);
      for (const q of keep(r)) flat(P, q, 0.125);
    }
  }
  if (lod !== 0 || c.plaza) return;
  // zebra crossings just outside the junction, on the arms that exist
  P.color(ZEBRA);
  const arms = [[0, -1], [0, 1], [-1, 0], [1, 0]];
  for (const [ax, az] of arms) {
    if (az > 0 && c.i === 0 && c.j <= 0) continue; // the apartment closes the avenue
    const cx = c.x + ax * (HS + 2), cz = c.z + az * (HS + 2);
    if (Math.abs(cz - RIVER.z) < QUAY_EDGE + 2) continue;
    for (let l = -6.6; l <= 6.6; l += 1.2) {
      const r = ax === 0
        ? { x0: c.x + l - 0.3, x1: c.x + l + 0.3, z0: cz - 1.6, z1: cz + 1.6 }
        : { x0: cx - 1.6, x1: cx + 1.6, z0: c.z + l - 0.3, z1: c.z + l + 0.3 };
      for (const q of keep(r)) flat(P, q, 0.03);
    }
  }
}

/** A shallow park pond: water (the palette-tinted water material) inside a low stone kerb. */
function pond(P, W, o, rect, lod) {
  if (!(o.x >= rect.x0 && o.x < rect.x1 && o.z >= rect.z0 && o.z < rect.z1)) return;
  const n = lod === 0 ? 28 : 12;
  const ri = o.radius, ro = o.radius + o.kerb;
  W.color([1, 1, 1]);
  for (let k = 0; k < n; k++) {
    const a0 = (k / n) * Math.PI * 2, a1 = ((k + 1) / n) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    W.tri([o.x, o.water, o.z], [o.x + c1 * ri, o.water, o.z + s1 * ri], [o.x + c0 * ri, o.water, o.z + s0 * ri], up);
    // the kerb: a flat stone ring, and its inner lip down to the water
    P.color(shade(STONE, 1.05));
    P.quad([o.x + c0 * ri, o.top, o.z + s0 * ri], [o.x + c1 * ri, o.top, o.z + s1 * ri], [o.x + c1 * ro, o.top, o.z + s1 * ro], [o.x + c0 * ro, o.top, o.z + s0 * ro], up);
    if (lod === 0) {
      P.color(shade(STONE, 0.8));
      P.quad([o.x + c0 * ri, o.water - 0.05, o.z + s0 * ri], [o.x + c1 * ri, o.water - 0.05, o.z + s1 * ri], [o.x + c1 * ri, o.top, o.z + s1 * ri], [o.x + c0 * ri, o.top, o.z + s0 * ri], [-(c0 + c1) / 2, 0, -(s0 + s1) / 2]);
      P.color(shade(STONE, 0.9));
      P.quad([o.x + c0 * ro, o.top, o.z + s0 * ro], [o.x + c1 * ro, o.top, o.z + s1 * ro], [o.x + c1 * ro, 0.18, o.z + s1 * ro], [o.x + c0 * ro, 0.18, o.z + s0 * ro], [(c0 + c1) / 2, 0, (s0 + s1) / 2]);
    }
  }
}

function parkGround(P, W, blk, rect, lod, rnd) {
  const R = blk.rect;
  const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  const PATH = 2.6;
  const lawn = (c) => mixRGB(c, LEAF[Math.floor(rnd() * LEAF.length)], 0.25);
  // lawn quarters around the cross of paths
  const quads = [
    { x0: R.x0, x1: cx - PATH, z0: R.z0, z1: cz - PATH }, { x0: cx + PATH, x1: R.x1, z0: R.z0, z1: cz - PATH },
    { x0: R.x0, x1: cx - PATH, z0: cz + PATH, z1: R.z1 }, { x0: cx + PATH, x1: R.x1, z0: cz + PATH, z1: R.z1 },
  ];
  for (const q of quads) { const r = clipTo(q, rect); if (r) tiled(P, r, 0.2, LAWN, 0.1, lod === 0 ? 6 : 1e9, rnd, lawn); }
  for (const q of [{ x0: cx - PATH, x1: cx + PATH, z0: R.z0, z1: R.z1 }, { x0: R.x0, x1: R.x1, z0: cz - PATH, z1: cz + PATH }]) {
    const r = clipTo(q, rect);
    if (r) tiled(P, r, 0.21, GRAVEL, 0.05, lod === 0 ? 5.5 : 1e9, rnd);
  }
  // the gap between the clipped park and the raw block (river side): paving
  for (const q of subtractRect(blk.raw, RIVER_BAND)) {
    for (const g of subtractRect(q, R)) { const r = clipTo(g, rect); if (r) tiled(P, r, 0.12, PAVING, 0.05, 1e9, rnd); }
  }
  for (const o of blk.ponds ?? []) pond(P, W, o, rect, lod);
}

function blockGround(P, W, blk, rect, lod, rnd) {
  if (blk.kind === 'none') return;
  if (blk.kind === 'park') { parkGround(P, W, blk, rect, lod, rnd); return; }
  let base = blk.kind === 'home' ? [HOME_RECT] : subtractRect(blk.raw, RIVER_BAND);
  base = minus(base, PLAZA_RECT);
  for (const q of base) {
    const r = clipTo(q, rect);
    if (r) tiled(P, r, 0.12, PAVING, 0.06, lod === 0 ? 15 : 1e9, rnd);
  }
}

// ------------------------------------------------------------------ plaza
let plazaLights = null;
function plazaLight(x, z) {
  if (!plazaLights) {
    const L = plazaLayout();
    const bench = at(HER_DISTANCE, HER.benchLateral);
    plazaLights = [{ x: bench.x, z: bench.z, r: 5.5, k: 1 }];
    const pole = Object.fromEntries(L.poles.map((p) => [p.id, at(p.s, p.lat)]));
    for (const [a, b] of L.strings) {
      for (const t of [0.15, 0.38, 0.62, 0.85]) {
        plazaLights.push({ x: pole[a].x + (pole[b].x - pole[a].x) * t, z: pole[a].z + (pole[b].z - pole[a].z) * t, r: 3.2, k: 0.42 });
      }
    }
  }
  let e = 0;
  for (const l of plazaLights) {
    const d2 = ((x - l.x) ** 2 + (z - l.z) ** 2) / (l.r * l.r);
    if (d2 < 9) e += l.k * Math.exp(-d2);
  }
  return Math.min(1.2, e);
}

/** Her plaza's stone flags: 1 m near the bench (rings of alternating stone), 2 m further out. */
function* plazaGround(P, rect, lod, rnd) {
  const r = clipTo(PLAZA_RECT, rect);
  if (!r) return;
  const bench = at(HER_DISTANCE, HER.benchLateral);
  // grout under the flags
  P.emit(null);
  P.color(shade(STONE, 0.6));
  flat(P, r, 0.025);
  if (lod !== 0) { P.color(STONE); flat(P, r, 0.04); return; }
  const g = 0.022;
  let cols = 0;
  for (let x = Math.floor(r.x0); x < r.x1; ) {
    const fx = Math.min(r.x1, x + (Math.abs(x - bench.x) < 26 ? 1 : 2));
    for (let z = Math.floor(r.z0); z < r.z1; ) {
      const near = Math.abs(x - bench.x) < 26 && Math.abs(z - bench.z) < 26;
      const fz = Math.min(r.z1, z + (near ? 1 : 2));
      const x0 = Math.max(r.x0, x), z0 = Math.max(r.z0, z);
      const cx = (x0 + fx) / 2, cz = (z0 + fz) / 2;
      const d = Math.hypot(cx - bench.x, cz - bench.z);
      let c = shade(STONE, 1, 0.16, rnd);
      const pk = rnd();
      if (pk < 0.16) c = mixRGB(c, lin(0xb08a68), 0.55);
      else if (pk < 0.3) c = mixRGB(c, lin(0x76808e), 0.5);
      else if (pk < 0.36) c = shade(c, 0.78);
      const ring = Math.floor(d / 2.2) % 2 === 0 ? 1.04 : 0.88;
      c = shade(c, d < 22 ? ring : 0.95 + 0.07 * ((Math.floor(x) + Math.floor(z)) % 2 === 0 ? 1 : 0));
      const k = plazaLight(cx, cz);
      P.emit(k > 0.01 ? shade(mixRGB(c, lin(0xffb878), 0.25), 0.1 * k) : null, 1);
      P.color(c);
      flat(P, { x0: x0 + g, x1: fx - g, z0: z0 + g, z1: fz - g }, 0.04);
      z = fz;
    }
    x = fx;
    if (++cols % 4 === 0) yield;
  }
  P.emit(null);
  // bollards where the streets give way to the plaza
  P.color(IRON);
  for (const side of [-1, 1]) {
    // across the Z-street arms (north and south of the intersection)
    const zz = side < 0 ? PLAZA_RECT.z0 + 0.8 : PLAZA_RECT.z1 - 0.8;
    for (let l = -9; l <= 9; l += 1.8) {
      const x = Math.round(bench.x / PX) * PX + l;
      if (x >= rect.x0 && x < rect.x1 && zz >= rect.z0 && zz < rect.z1) P.cyl(x, 0, zz, 0.12, 0.1, 0.85, 6);
    }
  }
  for (const xx of [PLAZA_RECT.x0 + 0.8, PLAZA_RECT.x1 - 0.8]) {
    for (let l = -9; l <= 9; l += 1.8) {
      const z = bench.z - HER.benchLateral + l;
      if (xx >= rect.x0 && xx < rect.x1 && z >= rect.z0 && z < rect.z1) P.cyl(xx, 0, z, 0.12, 0.1, 0.85, 6);
    }
  }
}

// ------------------------------------------------------------------ river
function riverGround(P, W, pools, tile, lod, rnd) {
  const R = tile.rect;
  const zr = RIVER.z;
  // water
  W.color([1, 1, 1]);
  W.quad([R.x0, -0.6, zr - WATER_EDGE - 0.5], [R.x0, -0.6, zr + WATER_EDGE + 0.5], [R.x1, -0.6, zr + WATER_EDGE + 0.5], [R.x1, -0.6, zr - WATER_EDGE - 0.5], up);
  for (const sd of [-1, 1]) {
    const e = zr + sd * WATER_EDGE;
    // quay wall and walkway
    P.color(shade(QUAY, 0.8));
    P.quad([R.x0, -1.2, e], [R.x1, -1.2, e], [R.x1, 0.22, e], [R.x0, 0.22, e], [0, 0, -sd]);
    P.color(QUAY);
    const w0 = Math.min(e, zr + sd * QUAY_EDGE), w1 = Math.max(e, zr + sd * QUAY_EDGE);
    if (lod === 0) {
      for (let x = R.x0; x < R.x1; x += 6) P.color(shade(QUAY, 1, 0.05, rnd)).quad([x, 0.22, w0], [x, 0.22, w1], [Math.min(R.x1, x + 6), 0.22, w1], [Math.min(R.x1, x + 6), 0.22, w0], up);
    } else flat(P, { x0: R.x0, x1: R.x1, z0: w0, z1: w1 }, 0.22);
    // low parapet along the quay, broken by the bridges
    if (lod === 0) {
      P.color(shade(QUAY, 1.05));
      let x = R.x0;
      while (x < R.x1) {
        let x1 = Math.min(R.x1, x + 8);
        const n = Math.round(x / PX) * PX;
        if (x < n + BRIDGE.halfWidth + 1 && x1 > n - BRIDGE.halfWidth - 1) {
          if (x >= n - BRIDGE.halfWidth - 1) { x = n + BRIDGE.halfWidth + 1; continue; }
          x1 = n - BRIDGE.halfWidth - 1;
        }
        if (x1 - x > 0.5) P.box((x + x1) / 2, e + sd * 0.3, 1, 0, (x1 - x) / 2, 0.22, 0.22, 0.85, null);
        x = x1;
      }
    }
  }
  for (const b of tile.bridges) bridge(P, pools, b.x, lod);
}

/** A stone bridge carrying the Z-street at x over the river: an arched deck along Z. */
function bridge(P, pools, x, lod) {
  const zr = RIVER.z, span = BRIDGE.span, hw = BRIDGE.halfWidth;
  const n = lod === 0 ? 14 : 6;
  for (let i = 0; i < n; i++) {
    const za = zr - span + (2 * span * i) / n, zb = zr - span + (2 * span * (i + 1)) / n;
    const ya = deckHeight(za - zr), yb = deckHeight(zb - zr);
    P.color(DECK);
    P.quad([x - hw, ya, za], [x - hw, yb, zb], [x + hw, yb, zb], [x + hw, ya, za], up);
    const archY = (dz) => deckHeight(dz) - 0.9;
    P.color(BRIDGE_SIDE);
    for (const s of [-1, 1]) {
      const ex = x + s * (hw + 0.3);
      const ba = Math.min(ya - 0.9, archY(za - zr)), bb = Math.min(yb - 0.9, archY(zb - zr));
      P.quad([ex, ba, za], [ex, bb, zb], [ex, yb + 0.15, zb], [ex, ya + 0.15, za], [s, 0, 0]);
      if (lod === 0) {
        const gx = x + s * (hw + 0.1);
        P.obox([gx, (ya + yb) / 2 + 0.55, (za + zb) / 2], [0, (yb - ya) / 2, (zb - za) / 2], [0, 0.45, 0], [0.22, 0, 0]);
      }
    }
    P.color(shade(BRIDGE_SIDE, 0.6));
    const ua = Math.min(ya - 0.9, archY(za - zr)), ub = Math.min(yb - 0.9, archY(zb - zr));
    P.quad([x - hw - 0.3, ua, za], [x + hw + 0.3, ua, za], [x + hw + 0.3, ub, zb], [x - hw - 0.3, ub, zb], [0, -1, 0]);
  }
  if (lod !== 0) return;
  for (const z of [zr - 14, zr + 14]) {
    for (const side of [-1, 1]) {
      const px = x + side * (hw + 0.1);
      const y = deckHeight(z - zr);
      P.color(IRON);
      P.cyl(px, y, z, 0.09, 0.07, 4.2, 6, false);
      P.color(lin(0xfff0d0)).emit(shade(BULB, 1.0), 1);
      P.blob(px, y + 4.4, z, 0.22, 0.28, 0.22, 0, 0, 3);
      P.emit(null);
      pools.add(px - side * 1.5, y + 0.05, z, 4.5);
    }
  }
}

/** All ground of a tile at a detail level (0 near, 1 mid), as a generator (yields between pieces). */
export function* buildTileGroundSteps(tile, P, W, pools, lod) {
  const rnd = mulberry32((tile.index * 2654435761) >>> 0);
  for (const blk of tile.blocks) { blockGround(P, W, blk, tile.rect, lod, rnd); yield; }
  for (const g of tile.segments) {
    if (g.river) continue;
    if (lod > 0 && !g.live) continue;
    segmentGround(P, g, lod, rnd);
    yield;
  }
  for (const c of tile.crossings) if (lod === 0 || c.live) crossingGround(P, c, lod, rnd);
  yield;
  if (tile.plaza) yield* plazaGround(P, tile.rect, lod, rnd);
  if (tile.river) { riverGround(P, W, pools, tile, lod, rnd); yield; }
}

/** The same, all at once. */
export function buildTileGround(tile, P, W, pools, lod) {
  for (const _ of buildTileGroundSteps(tile, P, W, pools, lod)) void _;
}
