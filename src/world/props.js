// Static street furniture and ground for a chunk: ground strips (asphalt,
// cobbles, sidewalks, lawns, plaza paving), lane markings, trees, street
// lamps (+ light pools), string lights, laundry lines, café tables, benches,
// planters, fountains, and the river with its bridge.
import { BufferGeometry, Float32BufferAttribute } from 'three';
import { mulberry32 } from '../core/rng.js';
import { HER_DISTANCE } from '../core/config.js';
import { lin, shade, mixRGB } from './builder.js';
import { districtIdAt, RIVER, BRIDGE, PLAZA } from './districts.js';
import { at, riverAlong, riverFrame } from './chunks.js';
import { HER, plazaLayout } from './landmarks.js';
import { SURF, AXIS } from './surf.js';
import { projectToPath } from '../core/path.js';
import { buildStreetProp } from './streetProps.js';

/** Build cost of a street prop, in the step counter's units (about 0.1 ms). */
const STREET_PROP_COST = { bike: 3, cafeSet: 3, planter: 3, busStop: 1.5, tramStop: 1.5, hydrant: 1.2, bench: 1.5, puddle: 0.2, manhole: 0.3 };
import { buildTree, hedge, plant, BLOOMS } from './flora.js';
import { blockLayout } from './tiles.js';
import { blockOf, gridCell, zStreetX, xStreetZ, PX, PZ } from './grid.js';
import { ROAD, SETT } from './ground.js';
import { CITY } from '../cities/index.js';
import { HOOKS } from '../cities/hooks.js';

const IRON = lin(0x2f2c2c);
const LEAF = [0x6f9450, 0x82a457, 0x9cb862, 0x638a48, 0x8fae5a, 0xa8c46c].map(lin);
const FLOWERS = [0xe86a7a, 0xf2c14e, 0xf4f0e8, 0xd36ab0, 0xff9a5c, 0xa77ad8].map(lin);
const BULB_WARM = lin(0xffc27a);
const BULB_COLORS = [0xffc27a, 0xff9a8a, 0xa8e0c0, 0xffe08a, 0x9ac0ff].map(lin);
const CLOTHES = [0xf4f0e8, 0x9fc3e0, 0xf2b8c6, 0xf2d46b, 0xa8d8c0, 0xd98b6a, 0xffffff, 0x7a8fc0, 0xc85a5a].map(lin);

/** Height of the bridge deck at arc length s (0.2 at the ends). */
export function bridgeDeck(s) {
  const t = (s - RIVER.s) / ((BRIDGE.s1 - BRIDGE.s0) / 2);
  return 0.2 + Math.max(0, BRIDGE.rise * (1 - t * t));
}

// ------------------------------------------------------------------ pools
export class PoolGeo {
  constructor() { this.pos = []; this.uv = []; this.spot = []; }
  /**
   * Light on the ground round (x, z): r = how far it reaches, k = strength
   * (1 = a street lamp), h = height of the lamp above it (0: no single source,
   * a soft glow, as under string lights).
   */
  add(x, y, z, r, k = 1, h = 0) {
    const c = [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]]; // counter-clockwise from above
    for (const [u, v] of c) { this.pos.push(x + u * r, y, z + v * r); this.uv.push(u, v, k); this.spot.push(h, r); }
  }
  /**
   * Light spilling from a shop window onto the sidewalk: (x, z) the middle of the
   * window's foot, (nx, nz) the way it faces, hw its half width, d how far it reaches.
   */
  spill(x, y, z, nx, nz, hw, d, k = 1) {
    const w = hw + d * 0.45; // it fans out
    const c = [[-1, 0], [1, 0], [1, 1], [-1, 0], [1, 1], [-1, 1]];
    for (const [u, v] of c) {
      this.pos.push(x - nz * u * w + nx * v * d, y, z + nx * u * w + nz * v * d);
      this.uv.push(u, v, k); this.spot.push(-1, hw / w);
    }
  }
  isEmpty() { return this.pos.length === 0; }
  toGeometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aPool', new Float32BufferAttribute(this.uv, 3));
    g.setAttribute('aSpot', new Float32BufferAttribute(this.spot, 2)); // (lamp height or 0 / -1, reach)
    g.computeBoundingSphere();
    return g;
  }
}

// ----------------------------------------------------------------- ground
// Warm light on her plaza's paving, from the bench and under the string lights.
// It is baked into the flags' (albedo-tinted) emissive, so the stone keeps its
// tile variation instead of washing out under an additive pool.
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

/** at(s, lat), nudged ds metres along the path tangent (at() quantises s). */
function atAlong(s, lat, ds) {
  const p = at(s, lat);
  return { x: p.x + p.tx * ds, z: p.z + p.tz * ds };
}

function bands(id) {
  if (id === 'park') {
    return [
      { a: 0, b: 5.5, y: 0.2, col: lin(0xc4b49a), j: 0.05, step: 5.5 },
      { a: 5.5, b: 60, y: 0.2, col: lin(0x6f8a4c), j: 0.12, step: 6, grass: true },
      { a: 60, b: 170, y: 0.2, col: lin(0x667f48), j: 0.1, step: 22, grass: true },
    ];
  }
  if (id === 'plaza') {
    return [
      // mid-value stone (not a bright beige): the string-light pools do the lighting
      { a: 0, b: 40, y: 0.04, col: lin(0x8c8074), j: 0.06, step: 1, paving: true },
      { a: 40, b: 170, y: 0.04, col: lin(0x857a6f), j: 0.05, step: 26 },
    ];
  }
  const old = id === 'oldtown';
  return [
    { a: 0, b: 9.5, y: 0, col: old ? lin(0x7d6c60) : lin(0x55514f), j: old ? 0.12 : 0.04, step: old ? 2.4 : 4.75, cobble: old },
    { a: 9.5, b: 14.5, y: 0.12, col: old ? lin(0xb4a088) : lin(0xb8ab9a), j: 0.04, step: 5, curb: true },
    { a: 14.5, b: 60, y: 0.05, col: lin(0x8f857a), j: 0.06, step: 15 },
    { a: 60, b: 170, y: 0.05, col: lin(0x857c72), j: 0.06, step: 22 },
  ];
}

function ground(chunk, P, rnd) {
  const { s0, s1 } = chunk;
  const bench = at(HER_DISTANCE, HER.benchLateral);
  for (let s = s0; s < s1 - 1e-6; s += 4) {
    const sa = s, sb = Math.min(s1, s + 4);
    const id = districtIdAt((sa + sb) / 2);
    for (const band of bands(id)) {
      for (const side of [-1, 1]) {
        for (let l = band.a; l < band.b - 1e-6; l += band.step) {
          const la = side * l, lb = side * Math.min(band.b, l + band.step);
          const A = at(sa, la), B = at(sb, la), Cq = at(sb, lb), D = at(sa, lb);
          const mx = (A.x + Cq.x) / 2, mz = (A.z + Cq.z) / 2;
          if (chunk.river) {
            const ra = Math.abs(riverAlong(mx, mz));
            if (ra < RIVER.halfWidth + RIVER.bankWidth - 0.5) continue;
          }
          let col = shade(band.col, 1, band.j, rnd);
          if (band.grass) col = mixRGB(col, LEAF[Math.floor(rnd() * LEAF.length)], 0.25);
          const y = band.y;
          if (band.paving) {
            // 1 x 1 m flags: each its own stone (a little warmer, cooler, lighter or
            // darker), rings of alternating stone around her bench, a grid elsewhere.
            // Lit by a warm bounce that is strong at her bench and falls off to cool dusk.
            // grout: one dark strip under the band's flags, which are inset to show it
            const g = 0.022, lo = Math.min(la, lb) + g, hi = Math.max(la, lb) - g;
            P.emit(null);
            P.color(shade(band.col, 0.6));
            P.quad([A.x, y - 0.015, A.z], [B.x, y - 0.015, B.z], [Cq.x, y - 0.015, Cq.z], [D.x, y - 0.015, D.z], [0, 1, 0]);
            const nh = Math.max(1, Math.round(sb - sa));
            for (let h = 0; h < nh; h++) {
              // (at() quantises s, so the along-path inset is applied along the tangent)
              const s0h = sa + (sb - sa) * h / nh, s1h = sa + (sb - sa) * (h + 1) / nh;
              const A2 = atAlong(s0h, lo, g), B2 = atAlong(s1h, lo, -g), C2 = atAlong(s1h, hi, -g), D2 = atAlong(s0h, hi, g);
              const cx = (A2.x + C2.x) / 2, cz = (A2.z + C2.z) / 2;
              const d = Math.hypot(cx - bench.x, cz - bench.z);
              let c = shade(band.col, 1, 0.16, rnd);
              const pick = rnd();
              if (pick < 0.16) c = mixRGB(c, lin(0xb08a68), 0.55);        // warm sandstone
              else if (pick < 0.3) c = mixRGB(c, lin(0x76808e), 0.5);     // cool grey
              else if (pick < 0.36) c = shade(c, 0.78);                   // a darker, worn flag
              const ring = Math.floor(d / 2.2) % 2 === 0 ? 1.04 : 0.88;
              c = shade(c, d < 22 ? ring : 0.95 + 0.07 * ((Math.floor(l) + h) % 2));
              const k = plazaLight(cx, cz);
              P.emit(k > 0.01 ? shade(mixRGB(c, lin(0xffb878), 0.25), 0.1 * k) : null, 1);
              P.color(c);
              P.quad([A2.x, y, A2.z], [B2.x, y, B2.z], [C2.x, y, C2.z], [D2.x, y, D2.z], [0, 1, 0]);
            }
            P.emit(null);
            continue;
          }
          P.color(col);
          P.quad([A.x, y, A.z], [B.x, y, B.z], [Cq.x, y, Cq.z], [D.x, y, D.z], [0, 1, 0]);
          if (band.curb && l === band.a) {
            P.color(lin(0xc9bfb2));
            P.quad([A.x, 0, A.z], [B.x, 0, B.z], [B.x, y, B.z], [A.x, y, A.z], [-side * A.rx, 0, -side * A.rz]);
          }
        }
      }
    }
    // lane markings: a dashed centre line
    if (id !== 'park' && id !== 'plaza' && id !== 'oldtown' && Math.floor(s / 4) % 2 === 0) {
      P.color(lin(0xe8dcc0));
      for (const off of [-0.16, 0.16]) {
        const A = at(sa + 0.5, off - 0.06), B = at(sb - 0.5, off - 0.06), Cq = at(sb - 0.5, off + 0.06), D = at(sa + 0.5, off + 0.06);
        P.quad([A.x, 0.03, A.z], [B.x, 0.03, B.z], [Cq.x, 0.03, Cq.z], [D.x, 0.03, D.z], [0, 1, 0]);
      }
    }
  }
  // a zebra crossing per chunk in the streets
  const sc = s0 + 20 + rnd() * 40;
  const idc = districtIdAt(sc);
  if (idc !== 'park' && idc !== 'plaza' && chunk.index >= 0) {
    P.color(lin(0xece4d4));
    for (let l = -8.5; l <= 8.5; l += 1.2) {
      const A = at(sc - 1.6, l - 0.3), B = at(sc + 1.6, l - 0.3), Cq = at(sc + 1.6, l + 0.3), D = at(sc - 1.6, l + 0.3);
      P.quad([A.x, 0.03, A.z], [B.x, 0.03, B.z], [Cq.x, 0.03, Cq.z], [D.x, 0.03, D.z], [0, 1, 0]);
    }
  }
}

// ------------------------------------------------------------------ trees
/**
 * A layout tree into P (flora.js: species, trunk, limbs and a leafy crown).
 * lod 0: near (full detail), 1 (the default, as the mid-detail tiles call it): a few soft clumps.
 */
export function tree(P, t, lod = 1, opts) {
  buildTree(P, t, lod, opts);
}

// ------------------------------------------------------------------ lamps
function lamp(P, L, pools) {
  if (HOOKS.lamp) { HOOKS.lamp(L, P, pools); return; }
  // streetProps.js draws the lamp (moulded base, fluted shaft, lantern or swan-neck arm)
  buildStreetProp('lamp', {
    x: L.x, y: 0, z: L.z, rotY: Math.atan2(L.dx ?? 0, L.dz ?? 1), variant: 0,
    opts: { lantern: !!L.park, h: L.h, poolY: L.park ? 0.25 : 0.17 },
  }, P, null, pools);
}

// --------------------------------------------------------- overhead lines
function sagPoint(l, t) {
  return [
    l.x0 + (l.x1 - l.x0) * t,
    l.y0 + (l.y1 - l.y0) * t - l.sag * 4 * t * (1 - t),
    l.z0 + (l.z1 - l.z0) * t,
  ];
}

function stringLights(P, l) {
  if (HOOKS.strings) { HOOKS.strings(l, P); return; }
  const r = mulberry32((l.seed ?? 7) + 3);
  const n = 10;
  P.color(lin(0x2a2624));
  for (let i = 0; i < n; i++) P.beam(sagPoint(l, i / n), sagPoint(l, (i + 1) / n), 0.014);
  const len = Math.hypot(l.x1 - l.x0, l.y1 - l.y0, l.z1 - l.z0);
  const count = Math.max(4, Math.round(len / 0.85));
  for (let i = 1; i < count; i++) {
    const p = sagPoint(l, i / count);
    const c = l.warm ? BULB_WARM : BULB_COLORS[Math.floor(r() * BULB_COLORS.length)];
    P.color(mixRGB(c, [1, 1, 1], 0.4)).emit(shade(c, 1.15), 1);
    P.blob(p[0], p[1] - 0.12, p[2], 0.075, 0.1, 0.075, 0, 0, i);
  }
  P.emit(null);
}

function laundry(P, C, l) {
  const r = mulberry32((l.seed ?? 5) + 9);
  const n = 12;
  P.color(lin(0xd8d0c4));
  for (let i = 0; i < n; i++) P.beam(sagPoint(l, i / n), sagPoint(l, (i + 1) / n), 0.016);
  const len = Math.hypot(l.x1 - l.x0, l.z1 - l.z0);
  const dx = (l.x1 - l.x0) / len, dz = (l.z1 - l.z0) / len;
  const out = [-dz, 0, dx];
  let t = 0.05 + r() * 0.05;
  while (t < 0.95) {
    const w = 0.35 + r() * (r() < 0.25 ? 1.0 : 0.45);
    const h = 0.45 + r() * (w > 0.9 ? 0.9 : 0.5);
    const t1 = Math.min(0.97, t + w / len);
    const A = sagPoint(l, t), B = sagPoint(l, t1);
    C.color(CLOTHES[Math.floor(r() * CLOTHES.length)]);
    C.s = [0, r() * 6.28];
    const rows = 3;
    for (let k = 0; k < rows; k++) {
      const ya = -h * (k / rows), yb = -h * ((k + 1) / rows);
      const sa = k / rows, sb = (k + 1) / rows;
      const a0 = [A[0], A[1] + ya, A[2]], b0 = [B[0], B[1] + ya, B[2]];
      const a1 = [A[0], A[1] + yb, A[2]], b1 = [B[0], B[1] + yb, B[2]];
      C.tri(a0, b0, b1, out, null, null, null, sa, sa, sb);
      C.tri(a0, b1, a1, out, null, null, null, sa, sb, sb);
    }
    t = t1 + (0.08 + r() * 0.5) / len;
  }
}

// --------------------------------------------------------- small furniture
function table(P, t) {
  const r = mulberry32(t.seed + 1);
  const top = r() < 0.5 ? lin(0xf2ede4) : lin(0x3f6b5e);
  const rotY = r() * 6.28;
  const umbrella = t.umbrella ? lin([0xc8574a, 0x3f7a6a, 0xe2b04a, 0xf2ede4][Math.floor(r() * 4)]) : null;
  buildStreetProp('cafeSet', {
    x: t.x, y: 0, z: t.z, rotY, variant: (t.seed ?? 0) & 1023,
    opts: { top, chair: lin(0x9a6a44), chairs: 2, umbrella, candle: true },
  }, P, null, null);
}

function bench(P, b) {
  const f = b.facing || 1; // the sitter looks along f * b-axis
  const wood = b.hers ? lin(0x8a5a38) : lin(0x7a5236);
  const rotY = Math.atan2(-b.az, b.ax) + (f < 0 ? Math.PI : 0);
  buildStreetProp('bench', {
    x: b.x, y: 0, z: b.z, rotY, variant: 0,
    // her bench catches the string lights: a warm bounce keeps the wood warm, not black
    opts: { wood, glow: b.hers ? shade(mixRGB(wood, lin(0xffb878), 0.6), 0.035) : null },
  }, P, null, null);
  if (!b.hers && inPark(b.x, b.z)) {
    // a clipped hedge behind a park bench
    const bx = -b.az, bz = b.ax;
    hedge(P, b.x - bx * f * 1.0, 0.2, b.z - bz * f * 1.0, b.ax, b.az, 1.35, 0.32, 0.95, Math.floor(Math.abs(b.x * 7 + b.z * 13)));
  }
}

function inPark(x, z) {
  const { i, j } = blockOf(x, z);
  return blockLayout(i, j).kind === 'park';
}

const TERRACOTTA = lin(0xb4643e);
const PLANTER_LEAF = [0x3f6a3a, 0x4d7a40, 0x5a8a48, 0x36603a].map(lin);
const WARM_BOUNCE = lin(0xffb878);

/**
 * Terracotta trough on a pale stone plinth with a lip, dark-green foliage and a
 * few flowers. Plaza planters catch a little warm bounce from the string lights
 * (more on the lip and the leaf tops than on the sides) so they keep their form
 * and colour at blue hour instead of going black.
 */
function planter(P, p, seed) {
  const glow = p.plaza ? 1 : 0;
  const e = (col, k) => (glow ? P.emit(shade(mixRGB(col, WARM_BOUNCE, 0.5), k), 1) : P.emit(null));
  const bx = -p.az, bz = p.ax;
  P.surf(SURF.STONE); P.color(lin(0xb8ab98)); e(lin(0xb8ab98), 0.012);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 + 0.04, 0.49, 0, 0.1, null);             // plinth
  P.surf(SURF.CLAY); P.color(TERRACOTTA); e(TERRACOTTA, 0.016);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2, 0.45, 0.1, 0.5, null);                  // trough
  // panel grooves down its long sides
  P.color(shade(TERRACOTTA, 0.85));
  for (let o = -p.w / 2 + 0.5; o < p.w / 2 - 0.3; o += 0.5) {
    for (const s of [-1, 1]) P.box(p.x + p.ax * o + bx * s * 0.45, p.z + p.az * o + bz * s * 0.45, p.ax, p.az, 0.012, 0.008, 0.16, 0.44, null);
  }
  P.color(shade(TERRACOTTA, 1.18)); e(TERRACOTTA, 0.03);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 + 0.03, 0.48, 0.5, 0.56, null);         // lip
  P.surf(0); P.color(lin(0x3a2c22)); P.emit(null);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 - 0.08, 0.37, 0.55, 0.58, null);         // soil
  const n = Math.max(2, Math.round(p.w * 2));
  for (let k = 0; k < n; k++) {
    const o = (k / (n - 1) - 0.5) * (p.w - 0.5);
    const side = (k % 2 ? 0.14 : -0.14), s = k % 2 ? 1 : -1;
    const leafCol = PLANTER_LEAF[k % PLANTER_LEAF.length];
    if (glow) P.emit(shade(mixRGB(leafCol, WARM_BOUNCE, 0.26), 0.055), 1); // mostly their own green
    else P.emit(null);
    plant(P, p.x + p.ax * o + bx * side, 0.58, p.z + p.az * o + bz * side, {
      r: 0.38, h: k % 4 === 2 ? 0.62 : 0.46, greens: PLANTER_LEAF, blooms: k % 4 === 2 ? null : BLOOMS, flowers: 6,
      seed: seed * 13 + k, sway: 0.05, shape: k % 4 === 2 ? 'spiky' : 'mound',
      leaf: ['geranium', 'lavender', null, 'shrub'][k % 4], trail: [bx * s, bz * s], lip: 0.35, // over the lip on its own side
    });
  }
  P.emit(null);
}

/** A flat stone ring: outer wall, inner wall (facing the basin) and a top annulus. */
function rimRing(P, x, y0, z, rIn, rOut, h, seg, inDrop = 0) {
  const y1 = y0 + h, yi = y0 - inDrop;
  P.cyl(x, y0, z, rOut, rOut, h, seg, false);
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const mid = (a0 + a1) / 2;
    const inN = [-Math.cos(mid), 0, -Math.sin(mid)];
    P.quad([x + c1 * rIn, yi, z + s1 * rIn], [x + c0 * rIn, yi, z + s0 * rIn],
      [x + c0 * rIn, y1, z + s0 * rIn], [x + c1 * rIn, y1, z + s1 * rIn], inN);
    P.quad([x + c0 * rIn, y1, z + s0 * rIn], [x + c0 * rOut, y1, z + s0 * rOut],
      [x + c1 * rOut, y1, z + s1 * rOut], [x + c1 * rIn, y1, z + s1 * rIn], [0, 1, 0]);
  }
}

/** Fountain geometry (story's vignette framing reads these): basin water top at y + water,
 *  rim ring r + lipIn .. r + rimOut at rimY0..rimY1, basin wall r + baseOut, falling sheet radius. */
export const FOUNTAIN_GEO = { water: 0.43, lipIn: 0.12, rimOut: 0.35, baseOut: 0.25, rimY0: 0.55, rimY1: 0.65, sheet: 1.12, seg: 18 };

function fountain(P, W, f) {
  const G = FOUNTAIN_GEO;
  const y = f.y ?? 0;
  const stone = lin(0xc2b9a8);
  P.surf(SURF.STONE); P.color(stone);
  P.cyl(f.x, y, f.z, f.r + G.baseOut, f.r + G.baseOut, G.rimY0, G.seg, false);
  P.color(shade(stone, 1.08));
  // the rim is an open ring (outer lip, inner lip, flat top): a capped cylinder
  // here would lid the basin and hide the water (and a letter landing in it)
  rimRing(P, f.x, y + G.rimY0, f.z, f.r + G.lipIn, f.r + G.rimOut, G.rimY1 - G.rimY0, G.seg, 0.14); // inner lip reaches the water
  // the basin wall: a plinth moulding and pilasters round it
  P.color(shade(stone, 0.88));
  P.cyl(f.x, y, f.z, f.r + G.baseOut + 0.06, f.r + G.baseOut + 0.03, 0.12, G.seg * 2, false);
  P.color(shade(stone, 1.04));
  const np = 12;
  for (let k = 0; k < np; k++) {
    const a = (k / np) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    const R = f.r + G.baseOut + 0.02;
    P.box(f.x + ca * R, f.z + sa * R, -sa, ca, 0.09, 0.04, y + 0.12, y + G.rimY0 - 0.02, ['-y']);
  }
  // the column: a moulded foot, a shaft with rings, a carved bowl, the upper basin and a finial
  P.color(shade(stone, 0.95));
  P.cyl(f.x, y, f.z, 0.55, 0.45, 0.3, 16, true);
  P.cyl(f.x, y + 0.3, f.z, 0.4, 0.32, 1.0, 16, false);
  P.color(shade(stone, 1.06));
  for (const yy of [0.32, 0.75, 1.18]) P.cyl(f.x, y + yy, f.z, 0.36 - yy * 0.03, 0.36 - yy * 0.03, 0.07, 16, false);
  P.color(shade(stone, 0.92));
  P.cyl(f.x, y + 1.3, f.z, 0.25, 0.7, 0.2, 18, false);
  P.cyl(f.x, y + 1.5, f.z, 0.7, 1.15, 0.2, 18, true);
  P.color(shade(stone, 1.08));
  P.cyl(f.x, y + 1.62, f.z, 1.17, 1.17, 0.08, 18, false); // the bowl's lip
  P.color(shade(stone, 0.95));
  P.cyl(f.x, y + 1.7, f.z, 0.14, 0.1, 0.7, 10, false);
  P.cyl(f.x, y + 1.95, f.z, 0.16, 0.16, 0.06, 10, false);
  P.cyl(f.x, y + 2.4, f.z, 0.1, 0.5, 0.2, 12);
  P.color(shade(stone, 1.05));
  P.cyl(f.x, y + 2.6, f.z, 0.42, 0.18, 0.12, 12);
  P.clump(f.x, y + 2.86, f.z, 0.12, 0.17, 0.12, 0, 0.12, 9, null, null); // the finial: a carved pine cone
  P.surf(0);
  // water: the basin and the upper bowl
  W.color([1, 1, 1]);
  W.cyl(f.x, y + G.water - 0.01, f.z, f.r + 0.2, f.r + 0.2, 0.01, G.seg, true);
  W.cyl(f.x, y + 1.68, f.z, 1.05, 1.05, 0.01, 12, true);
  fallingSheet(P, f.x, y, f.z);
}

/** The sheet falling from the bowl lip to the basin: a gently bellied curtain
 *  (24 sides, four bands) whose streaks slide down in the props shader (emit channel 3). */
function fallingSheet(P, x, y, z) {
  const G = FOUNTAIN_GEO, seg = 24;
  // profile from the lip (r 1.12, y 1.7) out and down to the water, bellied a little
  const prof = [[1.13, 1.69], [1.16, 1.38], [1.17, 1.02], [1.15, 0.7], [G.sheet, G.water]];
  P.color(lin(0x8aa6b2)).emit([1, x, z], 3); // a water tint: the streaks carry the light
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const cm = Math.cos((a0 + a1) / 2), sm = Math.sin((a0 + a1) / 2);
    for (let k = 0; k < prof.length - 1; k++) {
      const [ra, ya] = prof[k], [rb, yb] = prof[k + 1];
      P.quad([x + c0 * rb, y + yb, z + s0 * rb], [x + c1 * rb, y + yb, z + s1 * rb],
        [x + c1 * ra, y + ya, z + s1 * ra], [x + c0 * ra, y + ya, z + s0 * ra], [cm, 0, sm]);
    }
  }
  P.emit(null);
}

// ------------------------------------------------------------ river+bridge
function river(chunk, P, W, pools) {
  if (!(RIVER.s >= chunk.s0 && RIVER.s < chunk.s1)) return;
  const R = riverFrame;
  const cx = -R.tz, cz = R.tx; // across the path = along the river
  const span = 240;
  const hw = RIVER.halfWidth;
  // water
  W.color([1, 1, 1]);
  const wq = (a0, a1) => {
    const p = (along, l) => [R.x + R.tx * along + cx * l, -0.6, R.z + R.tz * along + cz * l];
    W.quad(p(a0, -span), p(a1, -span), p(a1, span), p(a0, span), [0, 1, 0]);
  };
  wq(-hw - 0.5, hw + 0.5);
  // quay walls and walkways
  const stone = lin(0xb8a68c);
  for (const s of [-1, 1]) {
    const e = s * hw;
    const p = (along, l, y) => [R.x + R.tx * along + cx * l, y, R.z + R.tz * along + cz * l];
    P.color(shade(stone, 0.8));
    P.quad(p(e, -span, -1.2), p(e, span, -1.2), p(e, span, 0.22), p(e, -span, 0.22), [-s * R.tx, 0, -s * R.tz]);
    P.color(stone);
    P.quad(p(e, -span, 0.22), p(e, span, 0.22), p(e + s * (RIVER.bankWidth + 1), span, 0.22), p(e + s * (RIVER.bankWidth + 1), -span, 0.22), [0, 1, 0]);
    // low parapet along the quay
    P.color(shade(stone, 1.05));
    for (const seg of [[-span, -BRIDGE.halfWidth - 1], [BRIDGE.halfWidth + 1, span]]) {
      const m = (seg[0] + seg[1]) / 2, hl = (seg[1] - seg[0]) / 2;
      const q = p(e + s * 0.3, m, 0);
      P.box(q[0], q[2], cx, cz, hl, 0.22, 0.22, 0.85, null);
    }
  }
  // the bridge: an arched deck following the path
  const n = 14;
  const deckCol = lin(0x6a625c);
  const sideCol = lin(0xcdb89a);
  for (let i = 0; i < n; i++) {
    const sa = BRIDGE.s0 + (i / n) * (BRIDGE.s1 - BRIDGE.s0), sb = BRIDGE.s0 + ((i + 1) / n) * (BRIDGE.s1 - BRIDGE.s0);
    const ya = bridgeDeck(sa), yb = bridgeDeck(sb);
    const hw2 = BRIDGE.halfWidth;
    const A = at(sa, -hw2), B = at(sb, -hw2), Cq = at(sb, hw2), D = at(sa, hw2);
    P.color(deckCol);
    P.quad([A.x, ya, A.z], [B.x, yb, B.z], [Cq.x, yb, Cq.z], [D.x, ya, D.z], [0, 1, 0]);
    // fascia + arch underside
    const archY = (sv) => bridgeDeck(sv) - 0.9;
    P.color(sideCol);
    for (const s of [-1, 1]) {
      const E = at(sa, s * (hw2 + 0.3)), F = at(sb, s * (hw2 + 0.3));
      const ba = Math.min(ya - 0.9, archY(sa)), bb = Math.min(yb - 0.9, archY(sb));
      P.quad([E.x, ba, E.z], [F.x, bb, F.z], [F.x, yb + 0.15, F.z], [E.x, ya + 0.15, E.z], [s * A.rx, 0, s * A.rz]);
      // parapet
      const G = at(sa, s * (hw2 + 0.1)), H = at(sb, s * (hw2 + 0.1));
      P.obox([(G.x + H.x) / 2, (ya + yb) / 2 + 0.55, (G.z + H.z) / 2],
        [(H.x - G.x) / 2, (yb - ya) / 2, (H.z - G.z) / 2], [0, 0.45, 0], [A.rx * 0.22, 0, A.rz * 0.22]);
    }
    // underside
    P.color(shade(sideCol, 0.6));
    const ua = Math.min(ya - 0.9, archY(sa)), ub = Math.min(yb - 0.9, archY(sb));
    const A2 = at(sa, -hw2 - 0.3), B2 = at(sb, -hw2 - 0.3), C2 = at(sb, hw2 + 0.3), D2 = at(sa, hw2 + 0.3);
    P.quad([A2.x, ua, A2.z], [D2.x, ua, D2.z], [C2.x, ub, C2.z], [B2.x, ub, B2.z], [0, -1, 0]);
  }
  // lamps on the bridge
  for (const s of [RIVER.s - 14, RIVER.s + 14]) {
    for (const side of [-1, 1]) {
      const p = at(s, side * (BRIDGE.halfWidth + 0.1));
      const y = bridgeDeck(s);
      P.color(IRON);
      P.cyl(p.x, y, p.z, 0.09, 0.07, 4.2, 6, false);
      P.color(lin(0xfff0d0)).emit(shade(BULB_WARM, 1.0), 1);
      P.blob(p.x, y + 4.4, p.z, 0.22, 0.28, 0.22, 0, 0, 3);
      P.emit(null);
      pools.add(p.x - side * p.rx * 1.5, y + 0.05, p.z - side * p.rz * 1.5, 4.5, 0.8, 4.4);
    }
  }
}

// puddles are a patch of the road they lie on: tell them which
const LIES_ON_ROAD = new Set(['puddle']);
function onRoad(p) {
  const c = gridCell(p.x, p.z);
  const isX = c.kind === 'xstreet';
  // the district of the street segment (its middle), as the ground draws it
  const mid = isX
    ? { x: (Math.floor(p.x / PX) + 0.5) * PX, z: xStreetZ(c.j) }
    : { x: zStreetX(c.i), z: xStreetZ(0) - (Math.floor((xStreetZ(0) - p.z) / PZ) + 0.5) * PZ };
  const setts = CITY.setts || districtIdAt(Math.max(0, projectToPath(mid).s)) === 'oldtown';
  return { ...p, opts: { setts, axis: isX ? AXIS.X : AXIS.Z, color: setts ? SETT : ROAD } };
}

// ------------------------------------------------------------------ chunk
/** Static props of a chunk into P (props), C (cloth), W (water), pools. */
export function buildProps(chunk, P, C, W, pools) {
  for (const _ of buildPropsSteps(chunk, P, C, W, pools)) void _;
}

/**
 * The same, as a generator that yields between small pieces of work (for time
 * slicing): every few items, so no single step costs more than about a millisecond.
 * A view with `groundByLayout: true` (the street-grid layout) owns its ground,
 * river and plaza edge itself: only the furniture is drawn here.
 */
export function* buildPropsSteps(chunk, P, C, W, pools) {
  const own = !chunk.groundByLayout;
  const list = (a) => (Array.isArray(a) ? a : []);
  if (own) {
    const rnd = mulberry32((chunk.index * 2654435761) >>> 0);
    ground(chunk, P, rnd);
    yield;
  }
  // a cost-weighted step counter: yield once enough work has piled up
  // (a unit is about 0.1 ms: a lamp 1, a café set 3, a near tree 6)
  let work = 0;
  const STEP = 9;
  const trees = list(chunk.trees);
  // a tile dense with trees (the park) gets the lighter near crown: the triangle
  // count (drawn twice, with the shadow pass) stays near that of a street tile
  const treeOpts = { lite: trees.length > 48 };
  for (let i = 0; i < trees.length; i++) {
    tree(P, trees[i], 0, treeOpts);
    if ((work += 6) >= STEP) { work = 0; yield; }
  }
  for (const l of list(chunk.lamps)) { lamp(P, l, pools); if ((work += 1) >= STEP) { work = 0; yield; } }
  for (const l of list(chunk.strings)) { stringLights(P, l); if ((work += 2) >= STEP) { work = 0; yield; } }
  for (const l of list(chunk.laundry)) { laundry(P, C, l); if ((work += 2) >= STEP) { work = 0; yield; } }
  for (const t of list(chunk.tables)) { table(P, t); if ((work += 3) >= STEP) { work = 0; yield; } }
  for (const b of list(chunk.benches)) {
    bench(P, b);
    // her bench sits in a pool of warm light (gentle: the warm-lit paving carries most of
    // it, so the stone's tiles still read instead of washing out to flat beige)
    if (b.hers) pools.add(b.x, 0.06, b.z, 7.5, 0.12);
    if ((work += 3) >= STEP) { work = 0; yield; }
  }
  for (const l of list(chunk.strings)) {
    if (l.collide) continue;
    for (const t of [0.25, 0.5, 0.75]) pools.add(l.x0 + (l.x1 - l.x0) * t, 0.15, l.z0 + (l.z1 - l.z0) * t, 5.5, 0.22);
  }
  const planters = list(chunk.planters);
  for (let i = 0; i < planters.length; i++) {
    planter(P, planters[i], chunk.index * 100 + i);
    if ((work += 4) >= STEP) { work = 0; yield; }
  }
  for (const f of list(chunk.fountains)) { fountain(P, W, f); yield; }
  for (const p of list(chunk.poles)) {
    P.surf(SURF.METAL).color(IRON);
    P.cyl(p.x, 0, p.z, 0.16, 0.14, 0.12, 8);
    P.cyl(p.x, 0.12, p.z, 0.1, 0.07, p.h - 0.12, 8, false);
    P.cyl(p.x, p.h * 0.6, p.z, 0.095, 0.095, 0.05, 8, false);
    P.cyl(p.x, p.h - 0.08, p.z, 0.09, 0.09, 0.06, 8, false);
    P.blob(p.x, p.h + 0.05, p.z, 0.1, 0.12, 0.1, 0, 0, 1);
    P.surf(0);
  }
  yield;
  for (const e of list(chunk.extras)) { HOOKS.extra?.(e, P, C, pools, 0); if ((work += 1.5) >= STEP) { work = 0; yield; } }
  // street props from the layout ({kind, x, y, z, rotY, variant}); unknown kinds and bad entries are skipped
  const sp = list(chunk.streetProps);
  work = 0;
  for (let i = 0; i < sp.length; i++) {
    if (sp[i] && typeof sp[i] === 'object') {
      buildStreetProp(sp[i].kind, LIES_ON_ROAD.has(sp[i].kind) ? onRoad(sp[i]) : sp[i], P, C, pools);
      work += STREET_PROP_COST[sp[i].kind] ?? 1;
    }
    if (work >= STEP) { work = 0; yield; }
  }
  if (!own) return;
  yield;
  river(chunk, P, W, pools);
  if (chunk.plaza && PLAZA.s0 >= chunk.s0 && PLAZA.s0 < chunk.s1) {
    // bollards where the street gives way to the plaza
    P.color(IRON);
    for (let l = -9; l <= 9; l += 1.8) {
      const p = at(PLAZA.s0 + 1, l);
      P.cyl(p.x, 0, p.z, 0.12, 0.1, 0.85, 6);
    }
  }
}
