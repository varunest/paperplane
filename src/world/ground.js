// Ground for a street-grid tile: carriageways, sidewalks and curbs, crossings
// and zebra stripes, block paving, park lawns and paths (and the pond), her plaza's paving,
// the river with its quays, and a bridge on every street over it.
// Writes into the tile's builders: P (props, vertex colour + emissive), W
// (water), pools (light pools). `lod` 0 near (full), 1 mid (simple quads).
import { mulberry32 } from '../core/rng.js';
import { HER_DISTANCE } from '../core/config.js';
import { lin, shade, mixRGB } from './builder.js';
import { RIVER, BRIDGE, STYLE, deckHeight } from './districts.js';
import { HER, plazaLayout } from './landmarks.js';
import { at } from './chunks.js';
import { HS, ROAD_HALF, PX } from './grid.js';
import { subtractRect, PLAZA_RECT, HOME_RECT } from './tiles.js';
import { SURF, AXIS } from './surf.js';
import { CITY } from '../cities/index.js';
import { HOOKS } from '../cities/hooks.js';

export const ROAD = lin(0x66635f);  // asphalt
export const SETT = lin(0x7d6c60);  // old town's stone setts
const WALK = lin(0xb8ab9a);
const WALK_OLD = lin(0xb4a088);
const CURB = lin(0xc9bfb2);
const PAVING = lin(0x8f857a);
const LAWN = lin(0x6f8a4c);
const GRAVEL = lin(0xb39e7c);
const STONE = lin(0x8c8074);
const DASH = lin(0xe8dcc0);
const ZEBRA = lin(0xece4d4);
const QUAY = lin(0xb8a68c);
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

/** The same with its own coordinates (0..255 across it) in the surface parameters b, c: road paint. */
function marked(P, r, y, kind, axis) {
  const v = (x, z, b, c) => { P.surf(kind, axis, b, c); P.v(x, y, z, 0, 1, 0); };
  v(r.x0, r.z0, 0, 0); v(r.x0, r.z1, 0, 255); v(r.x1, r.z1, 255, 255);
  v(r.x0, r.z0, 0, 0); v(r.x1, r.z1, 255, 255); v(r.x1, r.z0, 255, 0);
  P.surf(0);
}

const clipTo = (r, c) => {
  const o = { x0: Math.max(r.x0, c.x0), x1: Math.min(r.x1, c.x1), z0: Math.max(r.z0, c.z0), z1: Math.min(r.z1, c.z1) };
  return o.x1 > o.x0 && o.z1 > o.z0 ? o : null;
};
const minus = (rects, cut) => rects.flatMap((r) => subtractRect(r, cut));

/** A street segment's ground: carriageway, sidewalks and curbs (with its exclusions cut out). */
function segmentGround(P, g, lod) {
  const old = CITY.setts || g.district === 'oldtown';
  const road = old ? SETT : ROAD;
  const walk = old ? WALK_OLD : WALK;
  const isZ = g.axis === 'z';
  const across = (a, b) => (isZ
    ? { x0: g.ox + a, x1: g.ox + b, z0: g.z0, z1: g.z1 }
    : { x0: g.x0, x1: g.x1, z0: g.oz + a, z1: g.oz + b });
  const cuts = [PLAZA_RECT, ...(isZ ? [RIVER_BAND] : [])];
  const pieces = (r) => cuts.reduce((acc, c) => minus(acc, c), [r]);
  const axis = isZ ? AXIS.Z : AXIS.X;
  // one quad each: the tone, wear and wetness are the surface shader's
  P.surf(old ? SURF.SETTS : SURF.ASPHALT, axis).color(road);
  for (const r of pieces(across(-ROAD_HALF, ROAD_HALF))) flat(P, r, 0);
  for (const sd of [-1, 1]) {
    const a = sd < 0 ? -HS : ROAD_HALF, b = sd < 0 ? -ROAD_HALF : HS;
    for (const r of pieces(across(a, b))) {
      P.surf(SURF.WALK, axis).color(walk);
      flat(P, r, 0.12);
      if (lod === 0) {
        // curb face toward the road
        P.surf(SURF.STONE).color(CURB);
        const e = sd < 0 ? b : a;
        if (isZ) P.quad([g.ox + e, 0, r.z0], [g.ox + e, 0, r.z1], [g.ox + e, 0.12, r.z1], [g.ox + e, 0.12, r.z0], [-sd, 0, 0]);
        else P.quad([r.x0, 0, g.oz + e], [r.x1, 0, g.oz + e], [r.x1, 0.12, g.oz + e], [r.x0, 0.12, g.oz + e], [0, 0, -sd]);
      }
    }
  }
  P.surf(0);
  if (lod === 0 && !old && g.district !== 'park' && g.district !== 'plaza') {
    // a dashed centre line
    P.color(DASH);
    for (let t = 2; t < g.len - 2; t += 8) {
      const r = isZ
        ? { x0: g.ox - 0.08, x1: g.ox + 0.08, z0: g.oz - t - 3, z1: g.oz - t }
        : { x0: g.ox + t, x1: g.ox + t + 3, z0: g.oz - 0.08, z1: g.oz + 0.08 };
      for (const q of pieces(r)) marked(P, q, 0.03, SURF.PAINT, axis);
    }
  }
}

/** An intersection: road cross, raised corners, zebra stripes on each arm that exists. */
function crossingGround(P, c, lod) {
  const sq = { x0: c.x - HS, x1: c.x + HS, z0: c.z - HS, z1: c.z + HS };
  if (c.river) return; // the bridge deck carries the Z-street over the river here
  const keep = (r) => subtractRect(r, PLAZA_RECT);
  P.surf(CITY.setts ? SURF.SETTS : SURF.ASPHALT, AXIS.CROSS).color(CITY.setts ? SETT : ROAD);
  for (const r of keep(sq)) flat(P, r, 0);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const r = { x0: c.x + (sx < 0 ? -HS : ROAD_HALF), x1: c.x + (sx < 0 ? -ROAD_HALF : HS), z0: c.z + (sz < 0 ? -HS : ROAD_HALF), z1: c.z + (sz < 0 ? -ROAD_HALF : HS) };
      P.surf(SURF.WALK, AXIS.CROSS).color(CITY.setts ? WALK_OLD : WALK);
      for (const q of keep(r)) {
        flat(P, q, 0.125);
        if (lod !== 0) continue;
        // the kerb round the corner, toward both roads
        P.surf(SURF.STONE).color(CURB);
        const ex = sx < 0 ? q.x1 : q.x0, ez = sz < 0 ? q.z1 : q.z0;
        P.quad([ex, 0, q.z0], [ex, 0, q.z1], [ex, 0.125, q.z1], [ex, 0.125, q.z0], [-sx, 0, 0]);
        P.quad([q.x0, 0, ez], [q.x1, 0, ez], [q.x1, 0.125, ez], [q.x0, 0.125, ez], [0, 0, -sz]);
        P.surf(SURF.WALK, AXIS.CROSS).color(WALK);
      }
    }
  }
  P.surf(0);
  if (lod !== 0 || c.plaza || CITY.setts) return;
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
      for (const q of keep(r)) marked(P, q, 0.03, SURF.PAINT, ax === 0 ? AXIS.Z : AXIS.X);
    }
    // a stop line for the lane that arrives here (right-hand traffic)
    const o = HS + 4.6, w = 0.2;
    const stop = ax === 0
      ? { x0: c.x + (az < 0 ? -7.1 : 0.25), x1: c.x + (az < 0 ? -0.25 : 7.1), z0: c.z + az * o - w, z1: c.z + az * o + w }
      : { x0: c.x + ax * o - w, x1: c.x + ax * o + w, z0: c.z + (ax > 0 ? -7.1 : 0.25), z1: c.z + (ax > 0 ? -0.25 : 7.1) };
    for (const q of keep(stop)) marked(P, q, 0.03, SURF.PAINT, ax === 0 ? AXIS.Z : AXIS.X);
  }
}

/** A shallow park pond: water (the palette-tinted water material) inside a low stone kerb. */
function pond(P, W, o, rect, lod) {
  if (!(o.x >= rect.x0 && o.x < rect.x1 && o.z >= rect.z0 && o.z < rect.z1)) return;
  const n = lod === 0 ? 28 : 12;
  const ri = o.radius, ro = o.radius + o.kerb;
  W.color([1, 1, 1]);
  P.surf(SURF.STONE);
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
  P.surf(0);
}

/** One lawn, trodden toward the paths that cross at c: its wear (0..255) runs through a border strip. */
function lawn(P, q, rect, lod, c) {
  const B = 1.3;
  const wear = (x, z) => {
    const px = Math.min(Math.abs(x - q.x0) + (q.x0 > c[0] ? 0 : 1e3), Math.abs(x - q.x1) + (q.x1 < c[0] ? 0 : 1e3));
    const pz = Math.min(Math.abs(z - q.z0) + (q.z0 > c[1] ? 0 : 1e3), Math.abs(z - q.z1) + (q.z1 < c[1] ? 0 : 1e3));
    return Math.round(255 * Math.max(0, 1 - Math.min(px, pz) / B));
  };
  const xs = lod === 0 ? [q.x0, q.x0 + B, q.x1 - B, q.x1] : [q.x0, q.x1];
  const zs = lod === 0 ? [q.z0, q.z0 + B, q.z1 - B, q.z1] : [q.z0, q.z1];
  const y = 0.2;
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const r = clipTo({ x0: xs[i], x1: xs[i + 1], z0: zs[j], z1: zs[j + 1] }, rect);
      if (!r) continue;
      for (const [x, z] of [[r.x0, r.z0], [r.x0, r.z1], [r.x1, r.z1], [r.x0, r.z0], [r.x1, r.z1], [r.x1, r.z0]]) {
        P.surf(SURF.LAWN, 0, lod === 0 ? wear(x, z) : 0);
        P.v(x, y, z, 0, 1, 0);
      }
    }
  }
}

function parkGround(P, W, blk, rect, lod) {
  const R = blk.rect;
  const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  const PATH = 2.6;
  // lawn quarters around the cross of paths
  const quads = [
    { x0: R.x0, x1: cx - PATH, z0: R.z0, z1: cz - PATH }, { x0: cx + PATH, x1: R.x1, z0: R.z0, z1: cz - PATH },
    { x0: R.x0, x1: cx - PATH, z0: cz + PATH, z1: R.z1 }, { x0: cx + PATH, x1: R.x1, z0: cz + PATH, z1: R.z1 },
  ];
  P.color(LAWN);
  for (const q of quads) lawn(P, q, rect, lod, [cx, cz]);
  P.surf(SURF.GRAVEL).color(GRAVEL);
  for (const q of [{ x0: cx - PATH, x1: cx + PATH, z0: R.z0, z1: R.z1 }, { x0: R.x0, x1: R.x1, z0: cz - PATH, z1: cz + PATH }]) {
    const r = clipTo(q, rect);
    if (r) flat(P, r, 0.21);
  }
  P.surf(SURF.WALK).color(PAVING);
  // the gap between the clipped park and the raw block (river side): paving
  for (const q of subtractRect(blk.raw, RIVER_BAND)) {
    for (const g of subtractRect(q, R)) { const r = clipTo(g, rect); if (r) flat(P, r, 0.12); }
  }
  P.surf(0);
  for (const o of blk.ponds ?? []) pond(P, W, o, rect, lod);
}

function blockGround(P, W, blk, rect, lod) {
  if (blk.kind === 'none') return;
  if (blk.kind === 'park') { parkGround(P, W, blk, rect, lod); return; }
  let base = blk.kind === 'home' ? [HOME_RECT] : subtractRect(blk.raw, RIVER_BAND);
  base = minus(base, PLAZA_RECT);
  P.surf(SURF.WALK).color(PAVING);
  for (const q of base) {
    const r = clipTo(q, rect);
    if (r) flat(P, r, 0.12);
  }
  P.surf(0);
  HOOKS.blockGround?.(P, blk, rect, lod);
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
  P.surf(SURF.FLAGS).color(shade(STONE, 0.62));
  flat(P, r, 0.025);
  if (lod !== 0) { P.color(STONE); flat(P, r, 0.04); P.surf(0); return; }
  const g = 0.009;
  let cols = 0;
  for (let x = Math.floor(r.x0); x < r.x1; ) {
    const fx = Math.min(r.x1, x + (Math.abs(x - bench.x) < 26 ? 1 : 2));
    for (let z = Math.floor(r.z0); z < r.z1; ) {
      const near = Math.abs(x - bench.x) < 26 && Math.abs(z - bench.z) < 26;
      const fz = Math.min(r.z1, z + (near ? 1 : 2));
      const x0 = Math.max(r.x0, x), z0 = Math.max(r.z0, z);
      const cx = (x0 + fx) / 2, cz = (z0 + fz) / 2;
      const d = Math.hypot(cx - bench.x, cz - bench.z);
      let c = shade(STONE, 1, 0.08, rnd);
      const pk = rnd();
      if (pk < 0.16) c = mixRGB(c, lin(0xb08a68), 0.2);
      else if (pk < 0.3) c = mixRGB(c, lin(0x76808e), 0.18);
      else if (pk < 0.36) c = shade(c, 0.88);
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
  P.surf(SURF.METAL).color(IRON);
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
  P.surf(0);
}

// ------------------------------------------------------------------ river
function riverGround(P, W, pools, tile, lod) {
  const R = tile.rect;
  const zr = RIVER.z;
  // water
  W.color([1, 1, 1]);
  W.quad([R.x0, -0.6, zr - WATER_EDGE - 0.5], [R.x0, -0.6, zr + WATER_EDGE + 0.5], [R.x1, -0.6, zr + WATER_EDGE + 0.5], [R.x1, -0.6, zr - WATER_EDGE - 0.5], up);
  for (const sd of [-1, 1]) {
    const e = zr + sd * WATER_EDGE;
    // quay wall and walkway
    P.surf(SURF.STONE, 42).color(shade(QUAY, 0.8));
    P.quad([R.x0, -1.2, e], [R.x1, -1.2, e], [R.x1, 0.22, e], [R.x0, 0.22, e], [0, 0, -sd]);
    P.surf(SURF.STONE, 80).color(QUAY);
    const w0 = Math.min(e, zr + sd * QUAY_EDGE), w1 = Math.max(e, zr + sd * QUAY_EDGE);
    flat(P, { x0: R.x0, x1: R.x1, z0: w0, z1: w1 }, 0.22);
    // its step down to the bank behind
    const o = zr + sd * QUAY_EDGE;
    P.quad([R.x0, 0, o], [R.x1, 0, o], [R.x1, 0.22, o], [R.x0, 0.22, o], [0, 0, sd]);
    // low parapet along the quay, broken by the bridges
    if (lod === 0) {
      P.surf(SURF.STONE, 63).color(shade(QUAY, 1.05));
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
  P.surf(0);
  for (const b of tile.bridges) bridge(P, pools, b.x, lod);
}

/** A stone bridge carrying the Z-street at x over the river: an arched deck along Z. */
function bridge(P, pools, x, lod) {
  if (HOOKS.bridge) { HOOKS.bridge(P, pools, x, lod); return; }
  const zr = RIVER.z, span = BRIDGE.span, hw = BRIDGE.halfWidth;
  const n = lod === 0 ? 14 : 6;
  for (let i = 0; i < n; i++) {
    const za = zr - span + (2 * span * i) / n, zb = zr - span + (2 * span * (i + 1)) / n;
    const ya = deckHeight(za - zr), yb = deckHeight(zb - zr);
    P.surf(SURF.ASPHALT, AXIS.Z).color(ROAD);
    P.quad([x - hw, ya, za], [x - hw, yb, zb], [x + hw, yb, zb], [x + hw, ya, za], up);
    const archY = (dz) => deckHeight(dz) - 0.9;
    P.surf(SURF.STONE, 45).color(BRIDGE_SIDE);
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
  P.surf(0);
  if (lod !== 0) return;
  for (const z of [zr - 14, zr + 14]) {
    for (const side of [-1, 1]) {
      const px = x + side * (hw + 0.1);
      const y = deckHeight(z - zr);
      P.surf(SURF.METAL).color(IRON);
      P.cyl(px, y, z, 0.16, 0.12, 0.5, 8);
      P.cyl(px, y + 0.5, z, 0.085, 0.055, 3.6, 8, false);
      P.cyl(px, y + 4.1, z, 0.06, 0.15, 0.09, 10);
      P.surf(SURF.GLASS).color(lin(0xfff0d0)).emit(shade(BULB, 1.0), 1);
      P.blob(px, y + 4.42, z, 0.24, 0.25, 0.24, 1, 0, 3, null, true); // an opal globe
      P.emit(null).surf(SURF.METAL).color(IRON);
      P.cyl(px, y + 4.64, z, 0.09, 0.02, 0.12, 8);
      P.surf(0);
      pools.add(px - side * 1.2, y + 0.05, z, 7.5, 0.8, 4.4);
    }
  }
}

/** Street trees stand in a pit of bare earth, edged in stone (sidewalk trees only). */
function treePits(P, tile) {
  const h = 0.62, e = 0.09, y = 0.128;
  for (const t of tile.trees) {
    if (t.y !== 0 || t.plaza) continue;
    const r = { x0: t.x - h, x1: t.x + h, z0: t.z - h, z1: t.z + h };
    P.surf(SURF.STONE).color(CURB);
    flat(P, { ...r, x1: r.x0 + e }, y); flat(P, { ...r, x0: r.x1 - e }, y);
    flat(P, { x0: r.x0 + e, x1: r.x1 - e, z0: r.z0, z1: r.z0 + e }, y);
    flat(P, { x0: r.x0 + e, x1: r.x1 - e, z0: r.z1 - e, z1: r.z1 }, y);
    P.surf(SURF.LAWN, 0, 255).color(LAWN);
    flat(P, { x0: r.x0 + e, x1: r.x1 - e, z0: r.z0 + e, z1: r.z1 - e }, y - 0.004);
  }
  P.surf(0);
}

/** Warm light from the shopfronts, lying on the sidewalk before them. */
function shopSpill(tile, pools) {
  for (const b of tile.buildings) {
    if (b.row !== 1 || b.obstacle || !(b.shopfront || b.style === STYLE.SHOP) || !b.side || b.base > 0.5) continue;
    const t = b.tiers[0];
    // the street face looks along -side * the across axis
    const nx = b.az * b.side, nz = -b.ax * b.side;
    const cx = b.cx + b.ax * t.offA + -b.az * t.offB, cz = b.cz + b.az * t.offA + b.ax * t.offB;
    pools.spill(cx + nx * t.halfB, 0.16, cz + nz * t.halfB, nx, nz, t.halfA - 0.4, 3.8, 0.8);
  }
}

/** All ground of a tile at a detail level (0 near, 1 mid), as a generator (yields between pieces). */
export function* buildTileGroundSteps(tile, P, W, pools, lod) {
  const rnd = mulberry32((tile.index * 2654435761) >>> 0);
  for (const blk of tile.blocks) { blockGround(P, W, blk, tile.rect, lod); yield; }
  for (const g of tile.segments) {
    if (g.river) continue;
    if (lod > 0 && !g.live) continue;
    segmentGround(P, g, lod);
    yield;
  }
  for (const c of tile.crossings) if (lod === 0 || c.live) crossingGround(P, c, lod);
  yield;
  if (tile.plaza) yield* plazaGround(P, tile.rect, lod, rnd);
  if (lod === 0) { treePits(P, tile); shopSpill(tile, pools); }
  if (tile.river) { riverGround(P, W, pools, tile, lod); yield; }
}

/** The same, all at once. */
export function buildTileGround(tile, P, W, pools, lod) {
  for (const _ of buildTileGroundSteps(tile, P, W, pools, lod)) void _;
}
