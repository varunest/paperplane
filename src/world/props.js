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
import { buildStreetProp } from './streetProps.js';

const BARK = lin(0x5a4232);
const IRON = lin(0x2f2c2c);
const LEAF = [0x6f9450, 0x82a457, 0x9cb862, 0x638a48, 0x8fae5a, 0xa8c46c].map(lin);
const BLOSSOM = [0xf2b8c6, 0xf6d2dc, 0xe89fb4, 0xfbe6ea, 0xf0a6bc].map(lin);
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
  constructor() { this.pos = []; this.uv = []; }
  /** k: pool brightness (1 = a street lamp). */
  add(x, y, z, r, k = 1) {
    const c = [[-1, -1], [-1, 1], [1, 1], [-1, -1], [1, 1], [1, -1]]; // counter-clockwise from above
    for (const [u, v] of c) { this.pos.push(x + u * r, y, z + v * r); this.uv.push(u, v, k); }
  }
  isEmpty() { return this.pos.length === 0; }
  toGeometry() {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aPool', new Float32BufferAttribute(this.uv, 3));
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
export function tree(P, t) {
  const r = mulberry32(t.seed + 11);
  const k = t.r / 2.8;
  P.color(shade(BARK, 1, 0.1, r));
  const trunkH = t.h - t.r * (t.kind === 'tall' ? 1.6 : 1.1);
  P.cyl(t.x, t.y, t.z, 0.2 * k + 0.05, 0.12 * k + 0.03, Math.max(1.2, trunkH), 5, false);
  const pal = t.kind === 'blossom' ? BLOSSOM : LEAF;
  const colorFn = (hy, rr) => {
    const c = pal[Math.floor(rr() * pal.length)];
    // lighter toward the top (sun-kissed), darker underneath
    return shade(c, 0.95 + 0.45 * Math.min(1, Math.max(0, (hy + t.r) / (2 * t.r))));
  };
  // a faint glow so canopies keep their colour at blue hour; plaza trees are
  // lit warm from below by the string lights
  P.emit(t.plaza ? shade(lin(0xffb070), 0.008) : shade(pal[0], 0.015), 1);
  const top = t.y + t.h;
  const R = t.r;
  const blobs = [];
  if (t.kind === 'tall') {
    for (let i = 0; i < 4; i++) blobs.push([0, top - R * 0.5 - i * R * 0.55, 0, R * (0.45 + i * 0.07), R * 0.7, R * (0.45 + i * 0.07)]);
  } else if (t.kind === 'wide') {
    blobs.push([0, top - R * 0.6, 0, R * 1.15, R * 0.5, R * 1.1]);
    blobs.push([R * 0.5, top - R * 0.3, R * 0.2, R * 0.7, R * 0.42, R * 0.7]);
    blobs.push([-R * 0.45, top - R * 0.35, -R * 0.3, R * 0.7, R * 0.4, R * 0.7]);
  } else {
    blobs.push([0, top - R * 1.0, 0, R * 0.9, R * 0.72, R * 0.9]);
    blobs.push([(r() - 0.5) * R * 0.5, top - R * 0.45, (r() - 0.5) * R * 0.5, R * 0.62, R * 0.5, R * 0.62]);
  }
  // the crown leans and stirs with the breeze (materials.js props shader); taller trees more
  P.swayK = Math.min(0.45, 0.12 + t.h * 0.025);
  P.s = [0, r() * 6.28];
  for (const [ox, y, oz, rx, ry, rz] of blobs) {
    P.blob(t.x + ox, y, t.z + oz, rx, ry, rz, 1, 0.1, Math.floor(r() * 1e6), colorFn, true);
  }
  // layered clumps around the crown break up the silhouette
  const clumps = t.kind === 'tall' ? 4 : 7;
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * Math.PI * 2 + r() * 0.8;
    const d = R * (t.kind === 'tall' ? 0.45 : 0.75);
    const y = top - R * (t.kind === 'wide' ? 0.55 : 0.6 + r() * 0.8);
    const cr = R * (0.38 + r() * 0.12);
    P.blob(t.x + Math.cos(a) * d, y, t.z + Math.sin(a) * d, cr, cr * 0.85, cr, 0, 0.06, Math.floor(r() * 1e6), colorFn, true);
  }
  P.swayK = 0;
  P.emit(null);
  if (t.kind === 'blossom') P.anchor('blossoms', [t.x, t.y + t.h - t.r, t.z, t.r]);
}

// ------------------------------------------------------------------ lamps
function lamp(P, L, pools) {
  const { x, z, dx, dz, h } = L;
  P.color(IRON);
  P.cyl(x, 0, z, 0.16, 0.13, 0.5, 6);
  P.cyl(x, 0.5, z, 0.08, 0.06, h - 0.5, 6, false);
  if (L.park) {
    // a lantern on top
    P.box(x, z, 1, 0, 0.22, 0.22, h, h + 0.08, null);
    P.color(lin(0xfff0d0)).emit(shade(BULB_WARM, 1.0), 1);
    P.box(x, z, 1, 0, 0.17, 0.17, h + 0.08, h + 0.62, null);
    P.emit(null).color(IRON);
    P.cyl(x, h + 0.62, z, 0.3, 0.02, 0.3, 4);
    pools.add(x, 0.25, z, 4.2);
    return;
  }
  // arm over the street
  const ax = x + dx * 1.3, az = z + dz * 1.3;
  P.beam([x, h - 0.05, z], [ax, h + 0.15, az], 0.045);
  P.box(ax, az, dx, dz, 0.42, 0.18, h, h + 0.22, null);
  P.color(lin(0xfff0d0)).emit(shade(BULB_WARM, 1.0), 1);
  P.box(ax, az, dx, dz, 0.34, 0.13, h - 0.06, h + 0.01, null);
  P.emit(null);
  pools.add(ax, 0.17, az, 5.5);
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
  const { x, z } = t;
  const top = r() < 0.5 ? lin(0xf2ede4) : lin(0x3f6b5e);
  P.color(IRON);
  P.cyl(x, 0, z, 0.25, 0.25, 0.03, 6);
  P.cyl(x, 0.03, z, 0.035, 0.035, 0.7, 4, false);
  P.color(top);
  P.cyl(x, 0.72, z, 0.42, 0.42, 0.04, 10);
  const chair = lin(0x9a6a44);
  for (let k = 0; k < 2; k++) {
    const a = r() * 6.28 + k * Math.PI;
    const cx = x + Math.cos(a) * 0.75, cz = z + Math.sin(a) * 0.75;
    const fx = -Math.cos(a), fz = -Math.sin(a);
    P.color(chair);
    P.box(cx, cz, fx, fz, 0.2, 0.2, 0.42, 0.47, null);
    P.box(cx - fx * 0.2, cz - fz * 0.2, fx, fz, 0.03, 0.2, 0.47, 0.9, null);
    P.color(IRON);
    P.box(cx, cz, fx, fz, 0.17, 0.17, 0, 0.42, ['-y', '+y']);
  }
  if (t.umbrella) {
    const c = lin([0xc8574a, 0x3f7a6a, 0xe2b04a, 0xf2ede4][Math.floor(r() * 4)]);
    P.color(lin(0xd8d0c4));
    P.cyl(x, 0.76, z, 0.03, 0.03, 1.6, 4, false);
    P.color(c);
    P.cyl(x, 2.0, z, 1.3, 0.05, 0.45, 8);
    P.cyl(x, 1.94, z, 1.3, 1.3, 0.06, 8, false);
  }
  // a little candle in a jar: always a touch warm, glowing at night
  P.color(lin(0xffe8c0)).emit(shade(BULB_WARM, 0.8), 1);
  P.cyl(x + 0.1, 0.76, z - 0.05, 0.045, 0.045, 0.09, 5);
  P.emit(null);
}

function bench(P, b) {
  const bx = -b.az, bz = b.ax;
  const f = b.facing || 1; // the sitter looks along f * b-axis
  const wood = b.hers ? lin(0x8a5a38) : lin(0x7a5236);
  const half = 0.95;
  // seat slats (her bench catches the string lights: a warm bounce keeps the wood warm, not black)
  P.color(wood);
  if (b.hers) P.emit(shade(mixRGB(wood, lin(0xffb878), 0.6), 0.035), 1);
  for (let k = 0; k < 3; k++) {
    const o = (k - 1) * 0.15;
    P.box(b.x + bx * o * f, b.z + bz * o * f, b.ax, b.az, half, 0.06, 0.42, 0.47, null);
  }
  // backrest (behind the sitter), tilted slightly
  for (let k = 0; k < 2; k++) {
    const y0 = 0.6 + k * 0.17;
    const o = -0.26 - k * 0.03;
    P.box(b.x + bx * o * f, b.z + bz * o * f, b.ax, b.az, half, 0.03, y0, y0 + 0.12, null);
  }
  P.color(IRON);
  for (const s of [-1, 1]) {
    const lx = b.x + b.ax * s * (half - 0.12), lz = b.z + b.az * s * (half - 0.12);
    P.box(lx, lz, b.ax, b.az, 0.035, 0.26, 0, 0.42, null);
    P.box(lx - bx * 0.25 * f, lz - bz * 0.25 * f, b.ax, b.az, 0.035, 0.03, 0.42, 0.95, null);
    P.box(lx + bx * 0.02 * f, lz + bz * 0.02 * f, b.ax, b.az, 0.035, 0.24, 0.6, 0.65, null);
  }
  P.emit(null);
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
  P.color(lin(0xb8ab98)); e(lin(0xb8ab98), 0.012);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 + 0.04, 0.49, 0, 0.1, null);             // plinth
  P.color(TERRACOTTA); e(TERRACOTTA, 0.016);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2, 0.45, 0.1, 0.5, null);                  // trough
  P.color(shade(TERRACOTTA, 1.18)); e(TERRACOTTA, 0.03);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 + 0.03, 0.48, 0.5, 0.56, null);         // lip
  P.color(lin(0x3a2c22)); P.emit(null);
  P.box(p.x, p.z, p.ax, p.az, p.w / 2 - 0.08, 0.37, 0.55, 0.58, null);         // soil
  const n = Math.max(2, Math.round(p.w * 1.3));
  for (let k = 0; k < n; k++) {
    const o = (k / (n - 1) - 0.5) * (p.w - 0.5);
    const leaf = PLANTER_LEAF[k % PLANTER_LEAF.length];
    P.color(leaf); e(leaf, 0.02);
    P.blob(p.x + p.ax * o, 0.86, p.z + p.az * o, 0.36, 0.32, 0.32, 0, 0.3, seed + k,
      (h, rr) => (rr() < 0.3 && h > 0.06 ? FLOWERS[Math.floor(rr() * FLOWERS.length)]
        : shade(PLANTER_LEAF[Math.floor(rr() * PLANTER_LEAF.length)], 0.8 + 1.4 * Math.max(0, h))));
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
  const stone = lin(0xcdbba0);
  P.color(stone);
  P.cyl(f.x, y, f.z, f.r + G.baseOut, f.r + G.baseOut, G.rimY0, G.seg, false);
  P.color(shade(stone, 1.08));
  // the rim is an open ring (outer lip, inner lip, flat top): a capped cylinder
  // here would lid the basin and hide the water (and a letter landing in it)
  rimRing(P, f.x, y + G.rimY0, f.z, f.r + G.lipIn, f.r + G.rimOut, G.rimY1 - G.rimY0, G.seg, 0.14); // inner lip reaches the water
  P.color(shade(stone, 0.95));
  P.cyl(f.x, y, f.z, 0.4, 0.32, 1.3, 8, false);
  P.cyl(f.x, y + 1.3, f.z, 0.25, 1.15, 0.4, 12);
  P.cyl(f.x, y + 1.7, f.z, 0.12, 0.1, 0.7, 6, false);
  P.cyl(f.x, y + 2.4, f.z, 0.1, 0.5, 0.2, 8);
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
      pools.add(p.x - side * p.rx * 1.5, y + 0.05, p.z - side * p.rz * 1.5, 4.5);
    }
  }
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
  let work = 0;
  const STEP = 12; // about 1 ms of small props (a tree counts 4)
  const trees = list(chunk.trees);
  for (let i = 0; i < trees.length; i++) {
    tree(P, trees[i]);
    if ((work += 4) >= STEP) { work = 0; yield; }
  }
  for (const l of list(chunk.lamps)) { lamp(P, l, pools); if ((work += 1) >= STEP) { work = 0; yield; } }
  for (const l of list(chunk.strings)) { stringLights(P, l); if ((work += 2) >= STEP) { work = 0; yield; } }
  for (const l of list(chunk.laundry)) { laundry(P, C, l); if ((work += 2) >= STEP) { work = 0; yield; } }
  for (const t of list(chunk.tables)) { table(P, t); if ((work += 1) >= STEP) { work = 0; yield; } }
  for (const b of list(chunk.benches)) {
    bench(P, b);
    // her bench sits in a pool of warm light (gentle: the warm-lit paving carries most of
    // it, so the stone's tiles still read instead of washing out to flat beige)
    if (b.hers) pools.add(b.x, 0.06, b.z, 7.5, 0.12);
    if ((work += 1) >= STEP) { work = 0; yield; }
  }
  for (const l of list(chunk.strings)) {
    if (l.collide) continue;
    for (const t of [0.25, 0.5, 0.75]) pools.add(l.x0 + (l.x1 - l.x0) * t, 0.06, l.z0 + (l.z1 - l.z0) * t, 3.6, 0.25);
  }
  const planters = list(chunk.planters);
  for (let i = 0; i < planters.length; i++) {
    planter(P, planters[i], chunk.index * 100 + i);
    if ((work += 1) >= STEP) { work = 0; yield; }
  }
  for (const f of list(chunk.fountains)) { fountain(P, W, f); yield; }
  for (const p of list(chunk.poles)) {
    P.color(IRON);
    P.cyl(p.x, 0, p.z, 0.1, 0.07, p.h, 6, false);
    P.blob(p.x, p.h + 0.05, p.z, 0.1, 0.12, 0.1, 0, 0, 1);
  }
  yield;
  // street props from the layout ({kind, x, y, z, rotY, variant}); unknown kinds and bad entries are skipped
  const sp = list(chunk.streetProps);
  for (let i = 0; i < sp.length; i++) {
    if (sp[i] && typeof sp[i] === 'object') buildStreetProp(sp[i].kind, sp[i], P, C, pools);
    if (i % 8 === 7) yield;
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
