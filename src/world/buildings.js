// Building geometry: facade walls (window shader) + trims, roofs, balconies,
// AC units, awnings and rooftop clutter (vertex-coloured props). Everything for
// a chunk lands in three builders: F (facades), P (props), C (cloth).
//
// buildBuilding(b, F, P, C) reads the layout's building record. Optional
// fields (all have deterministic defaults from b.seed, see detailSpec):
//   b.lod          0 near (full detail) | 1 mid (massing, trims, roof kind) | 2 far
//                  (default from b.row: row<=1 -> 0, row 2 -> 1, else 2)
//   b.material     'brick' | 'stucco' | 'stone' | 'glass' (the facade shader's texture)
//   b.shopfront    ground floor shop: awning, painted sign, door, lit window at dusk
//   b.roofKind     'garden' | 'tanks' | 'chimneys' | 'skylights' | 'solar' | 'plain'
//   b.fireEscape   iron landings and stairs down one end of a street face
//   b.flowerBoxes  0..1, share of street windows with a flower box
//   b.streetFaces  face names that look onto a street ('+a' | '-a' | '+b' | '-b');
//                  default: the face toward the path (-side), the apartment's +a
// Near detail also records anchors (chimneys, perches) in P for life.js.
import { mulberry32 } from '../core/rng.js';
import { breezeAt } from '../core/breeze.js';
import { lin, shade, mixRGB } from './builder.js';
import * as Districts from './districts.js';
import { APT, WIN_Y0 } from './landmarks.js';
import { SURF } from './surf.js';
import { boxPlants, plant, pottedPlant, leaf, buildTree } from './flora.js';

const STYLE = Districts.STYLE ?? { PUNCHED: 0, SHUTTERED: 1, GLASS: 2, SHOP: 3 };

const WHITE = lin(0xf2ebe0);
const IRON = lin(0x4a4440);
const DARK_IRON = lin(0x2f2b2a);
const ROOF = [lin(0x6f6660), lin(0x7d7068), lin(0x5f5a5c), lin(0x8a7a6c)];
const TANK = lin(0x8a6448);
const METAL = lin(0x9aa0a6);
const BRICK = [lin(0x9a4f3c), lin(0xa8604a), lin(0x8a4636)];
const WOOD = lin(0x8a6244);
const DOOR = [lin(0x3f5a4e), lin(0x5a3a32), lin(0x2f3e5a), lin(0x6a4a32), lin(0x7a2e2e)];
const GREEN = [lin(0x5d7f45), lin(0x6f8f4a), lin(0x88a656), lin(0x4e6e3e)];
const FLOWERS = [lin(0xe86a7a), lin(0xf2c14e), lin(0xf4f0e8), lin(0xd36ab0), lin(0xff9a5c), lin(0xa77ad8)];
const POT = lin(0xb4643c);
const CLOTHES = [0xf4f0e8, 0x9fc3e0, 0xf2b8c6, 0xf2d46b, 0xa8d8c0, 0xd98b6a, 0xffffff, 0x7a8fc0].map(lin);
const SIGN = [0x2f5a4c, 0x6a2e2e, 0x2e3a5a, 0xb08a3a, 0x3a3230, 0x7a4a6a, 0xe8dcc0].map(lin);
const AWNING = [0xc8574a, 0x3f7a6a, 0xe2b04a, 0x5a6fa8, 0xd98b6a, 0x8a4a6a, 0x2f6b5e];
const FLAG = [[0xc8574a, 0xf3ead8], [0x3f6b8a, 0xf2d46b], [0x2f6b5e, 0xf3ead8], [0xe2b04a, 0x8a4a6a], [0xf3ead8, 0xc8574a]];
const BULB = lin(0xffc27a);

const BAY_TARGET = { [STYLE.PUNCHED]: 2.9, [STYLE.SHUTTERED]: 2.7, [STYLE.GLASS]: 1.9, [STYLE.SHOP]: 3.0 };

export const MATERIALS = ['stucco', 'brick', 'stone', 'glass'];
export const ROOF_KINDS = ['garden', 'tanks', 'chimneys', 'skylights', 'solar', 'plain'];
const FACES = ['+a', '-a', '+b', '-b'];

/**
 * Resolved detail options for a building: the optional layout fields where
 * given (and valid), otherwise deterministic defaults from b.seed. Pure.
 */
export function detailSpec(b) {
  const r = mulberry32(((b.seed ?? 1) * 7919 + 101) >>> 0);
  const q = [r(), r(), r(), r(), r(), r(), r(), r()]; // one draw per option, fixed order
  const lod = Number.isFinite(b.lod) ? Math.max(0, Math.min(2, b.lod)) : (b.row == null || b.row <= 1 ? 0 : b.row === 2 ? 1 : 2);
  const apt = b.landmark === 'apartment';
  const special = !!b.landmark || !!b.bridge;

  let material = MATERIALS.includes(b.material) ? b.material : null;
  if (!material) {
    if (b.style === STYLE.GLASS) material = 'glass';
    else if (apt) material = 'stucco';
    else if (b.style === STYLE.SHUTTERED) material = q[0] < 0.78 ? 'stucco' : 'stone';
    else if (b.style === STYLE.SHOP) material = q[0] < 0.5 ? 'brick' : 'stucco';
    else material = q[0] < 0.42 ? 'brick' : q[0] < 0.8 ? 'stucco' : 'stone';
  }

  const shopfront = typeof b.shopfront === 'boolean' ? b.shopfront
    : !apt && !b.bridge && b.landmark !== 'kiosk' && (b.style === STYLE.SHOP || (!!b.awning && b.style !== STYLE.GLASS));

  let roofKind = ROOF_KINDS.includes(b.roofKind) ? b.roofKind : null;
  if (!roofKind) {
    const R = b.roof;
    if (!R || b.bridge || b.landmark === 'kiosk') roofKind = 'plain';
    else if (R.garden) roofKind = 'garden';
    else if (R.tank) roofKind = 'tanks';
    else if (R.solar) roofKind = 'solar';
    else if (material !== 'glass' && q[1] < (material === 'brick' || material === 'stone' ? 0.6 : 0.35)) roofKind = 'chimneys';
    else if (q[1] > 0.72) roofKind = 'skylights';
    else roofKind = 'plain';
  }

  const fireEscape = typeof b.fireEscape === 'boolean' ? b.fireEscape
    : !special && lod === 0 && material === 'brick' && (b.floors ?? 0) >= 4 && (b.floors ?? 0) <= 11 && q[2] < 0.5;

  const flowerBoxes = Number.isFinite(b.flowerBoxes) ? Math.max(0, Math.min(1, b.flowerBoxes))
    : material === 'glass' ? 0 : b.style === STYLE.SHUTTERED ? 0.3 : material === 'stucco' ? 0.16 : 0.08;

  let streetFaces = Array.isArray(b.streetFaces) ? b.streetFaces.filter((f) => FACES.includes(f)) : null;
  if (!streetFaces) streetFaces = apt ? ['+a'] : b.side ? [b.side > 0 ? '-b' : '+b'] : [];

  const flag = typeof b.flag === 'boolean' ? b.flag : !special && lod === 0 && q[3] < (material === 'stone' || material === 'glass' ? 0.3 : 0.1);

  return { lod, material, shopfront, roofKind, fireEscape, flowerBoxes, streetFaces, flag, seed: q[4] };
}

/** Where the water tank stands on a roof (tier-local u along a, v along b). Layout colliders use the same spot. */
export function tankSpot(b, t) {
  return { u: t.halfA * 0.4, v: -(b.side || 1) * t.halfB * 0.3, r: 1.55, h: 5.2 };
}

/** One wall with facade uv. p0/p1: [x,z] ends; u runs 0..bays from p0 to p1. */
function wall(F, p0, p1, y0, y1, out, base, fh, bay, hole) {
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const bays = Math.max(1, Math.round(len / bay));
  const U = bays;
  F.f = [0, 0, len / bays, fh];
  const P = (u, y) => {
    const t = u / U;
    return [p0[0] + (p1[0] - p0[0]) * t, y, p0[1] + (p1[1] - p0[1]) * t];
  };
  const v = (y) => (y - base) / fh;
  const rect = (u0, u1, ya, yb) => {
    if (u1 - u0 < 1e-5 || yb - ya < 1e-5) return;
    F.quad(P(u0, ya), P(u1, ya), P(u1, yb), P(u0, yb), out,
      [u0, v(ya)], [u1, v(ya)], [u1, v(yb)], [u0, v(yb)]);
  };
  if (!hole) {
    rect(0, U, y0, y1);
    return;
  }
  const hy0 = base + hole.v0 * fh, hy1 = base + hole.v1 * fh;
  rect(0, U, y0, hy0);
  rect(0, U, hy1, y1);
  rect(0, hole.u0, hy0, hy1);
  rect(hole.u1, U, hy0, hy1);
}

/** Four boxes around a footprint (cornices, bands, plinths, copings). */
function ring(P, cx, cz, ax, az, ha, hb, y0, y1, out) {
  const bx = -az, bz = ax;
  for (const s of [-1, 1]) {
    // faces ±a (length across = 2hb)
    P.box(cx + ax * s * (ha + out / 2 - 0.15), cz + az * s * (ha + out / 2 - 0.15), ax, az, out / 2 + 0.15, hb + out, y0, y1, null);
    // faces ±b
    P.box(cx + bx * s * (hb + out / 2 - 0.15), cz + bz * s * (hb + out / 2 - 0.15), ax, az, ha + out, out / 2 + 0.15, y0, y1, null);
  }
}

/**
 * A face of a tier: n = outward normal, e = along the face (the facade u
 * direction, p0 -> p1), half = half length, (fx, fz) = face centre at ground.
 */
function faceOf(b, t, cx, cz, name) {
  const bx = -b.az, bz = b.ax;
  let n, e, half, dist;
  if (name === '+a') { n = [b.ax, b.az]; e = [bx, bz]; half = t.halfB; dist = t.halfA; }
  else if (name === '-a') { n = [-b.ax, -b.az]; e = [-bx, -bz]; half = t.halfB; dist = t.halfA; }
  else if (name === '+b') { n = [bx, bz]; e = [-b.ax, -b.az]; half = t.halfA; dist = t.halfB; }
  else { n = [-bx, -bz]; e = [b.ax, b.az]; half = t.halfA; dist = t.halfB; }
  return { name, nx: n[0], nz: n[1], ex: e[0], ez: e[1], half, fx: cx + n[0] * dist, fz: cz + n[1] * dist };
}

/** Build a building into F (facades), P (props) and C (cloth). See buildBuildingSteps. */
export function buildBuilding(b, F, P, C) {
  const it = buildBuildingSteps(b, F, P, C);
  while (!it.next().done) { /* run to the end */ }
}

/**
 * The same as a generator that yields between phases (each street face, every
 * couple of floors inside it, balconies, the fire escape, the roof), so a time-sliced builder can `yield*` it and split a
 * rich near building over frames.
 */
export function* buildBuildingSteps(b, F, P, C) {
  if (!(b.floorH > 0.5)) b = { ...b, floorH: 3.1 }; // a zero / bad floor height would never finish the floor loops
  const r = mulberry32(b.seed * 9973 + 17);
  const spec = detailSpec(b);
  const bx = -b.az, bz = b.ax;
  const base = b.base ?? 0;
  const fh = b.floorH;
  const wallRGB = shade(lin(b.color), 1, 0.06, r);
  const trimRGB = mixRGB(wallRGB, WHITE, 0.55);
  const darkRGB = shade(wallRGB, 0.72);
  const bayT = b.landmark === 'apartment' ? APT.bay : (BAY_TARGET[b.style] ?? 2.8) * (0.9 + r() * 0.25);
  const detailed = spec.lod === 0;
  const medium = spec.lod <= 1;
  // the shader's style word carries the wall material and the shopfront bit (see materials.js)
  const matIdx = b.landmark === 'apartment' ? 3 : MATERIALS.indexOf(spec.material);
  // material 'glass' on another style draws as a curtain wall (the shader's glass is by style)
  const styleW = spec.material === 'glass' && b.landmark !== 'apartment' ? STYLE.GLASS : b.style;
  const shopBit = spec.shopfront && styleW !== STYLE.SHOP ? 1 : 0;
  F.w = [b.seed % 997, b.winW, b.winH, styleW + 0.1 * Math.max(0, matIdx) + 0.05 * shopBit];

  for (let ti = 0; ti < b.tiers.length; ti++) {
    const t = b.tiers[ti];
    const last = ti === b.tiers.length - 1;
    const cx = b.cx + b.ax * t.offA + bx * t.offB, cz = b.cz + b.az * t.offA + bz * t.offB;
    const C2 = (u, v) => [cx + b.ax * u * t.halfA + bx * v * t.halfB, cz + b.az * u * t.halfA + bz * v * t.halfB];
    const wallTop = t.y1;
    const y0 = t.y0;
    F.color(wallRGB);
    const faces = [
      { p0: C2(1, -1), p1: C2(1, 1), out: [b.ax, 0, b.az], name: '+a' },
      { p0: C2(-1, 1), p1: C2(-1, -1), out: [-b.ax, 0, -b.az], name: '-a' },
      { p0: C2(1, 1), p1: C2(-1, 1), out: [bx, 0, bz], name: '+b' },
      { p0: C2(-1, -1), p1: C2(1, -1), out: [-bx, 0, -bz], name: '-b' },
    ];
    for (const fc of faces) {
      if (b.bridge && (fc.name === '+b' || fc.name === '-b')) continue;
      const hole = b.landmark === 'apartment' && fc.name === '+a' ? APT.hole : null;
      wall(F, fc.p0, fc.p1, y0, wallTop, fc.out, base, fh, bayT, hole);
    }
    if (b.bridge) {
      P.color(shade(wallRGB, 0.8));
      P.box(cx, cz, b.ax, b.az, t.halfA, t.halfB, y0 - 0.35, y0, ['+y']);
    }

    // roof (inside a parapet on the top tier, a terrace on setbacks)
    const roofRGB = ROOF[Math.floor(r() * ROOF.length)];
    const roofY = last ? wallTop - 0.45 : wallTop;
    P.color(roofRGB).surf(SURF.ROOF, b.seed % 3);
    const c00 = C2(-1, -1), c10 = C2(1, -1), c11 = C2(1, 1), c01 = C2(-1, 1);
    P.quad([c00[0], roofY, c00[1]], [c10[0], roofY, c10[1]], [c11[0], roofY, c11[1]], [c01[0], roofY, c01[1]], [0, 1, 0]);
    P.surf(0);
    if (last) {
      // inner parapet faces
      P.color(darkRGB);
      const corners = [c00, c10, c11, c01];
      for (let k = 0; k < 4; k++) {
        const a = corners[k], c = corners[(k + 1) % 4];
        P.quad([a[0], roofY, a[1]], [c[0], roofY, c[1]], [c[0], wallTop, c[1]], [a[0], wallTop, a[1]], [cx - (a[0] + c[0]) / 2, 0, cz - (a[1] + c[1]) / 2]);
      }
    }
    // coping / cornice
    P.color(trimRGB);
    ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, wallTop, wallTop + 0.14, 0.12);
    if (medium && b.style !== STYLE.GLASS && last && !b.bridge && b.floors > 1) {
      P.color(shade(trimRGB, 0.95));
      ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, wallTop - 1.0, wallTop - 0.7, 0.32);
      ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, wallTop - 0.7, wallTop - 0.55, 0.18);
      if (detailed) {
        // dentils under the cornice: a row of small blocks on the street faces
        P.color(shade(trimRGB, 0.88));
        for (const name of spec.streetFaces) {
          const fc = faceOf(b, t, cx, cz, name);
          const n = Math.floor((2 * fc.half) / 0.45);
          for (let k = 0; k < n; k++) {
            const o = -fc.half + (k + 0.5) * (2 * fc.half / n);
            P.box(fc.fx + fc.ex * o + fc.nx * 0.12, fc.fz + fc.ez * o + fc.nz * 0.12, fc.ex, fc.ez, 0.09, 0.12, wallTop - 1.18, wallTop - 1.0, ['-y']);
          }
        }
      }
    }
    if (ti === 0 && medium && !b.bridge) {
      // plinth
      P.color(shade(wallRGB, 0.62));
      ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, 0, Math.min(0.7, wallTop), 0.07);
      if ((b.style === STYLE.SHOP || spec.shopfront) && b.floors > 1) {
        P.color(trimRGB);
        ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, base + fh - 0.05, base + fh + 0.25, 0.14);
      } else if (detailed && b.floors > 2 && b.style !== STYLE.GLASS && spec.material !== 'brick') {
        // a string course over the ground floor
        P.color(shade(trimRGB, 0.97));
        ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, base + fh - 0.02, base + fh + 0.14, 0.08);
      }
    }
    // corner pilasters (a bevelled trim)
    if (detailed && (b.style === STYLE.PUNCHED || b.style === STYLE.SHUTTERED) && !b.landmark) {
      P.color(shade(trimRGB, spec.material === 'brick' ? 0.8 : 0.92));
      for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = C2(u, v);
        P.box(p[0] - (b.ax * u + bx * v) * 0.12, p[1] - (b.az * u + bz * v) * 0.12, b.ax, b.az, 0.3, 0.3, y0, wallTop - (last ? 0.9 : 0), null);
      }
    }
    if (ti === 0 && b.style === STYLE.GLASS && medium) {
      // a recessed dark lobby band
      P.color(shade(wallRGB, 0.45));
      ring(P, cx, cz, b.ax, b.az, t.halfA, t.halfB, 0, 0.25, 0.05);
    }

    if (ti === 0 && detailed && (spec.streetFaces.length || b.landmark === 'apartment')) {
      for (let fi = 0; fi < spec.streetFaces.length; fi++) {
        yield;
        const name = spec.streetFaces[fi];
        const fc = faceOf(b, t, cx, cz, name);
        yield* streetFace(b, t, fc, fi === 0, spec, F, P, C, r, wallRGB, trimRGB, bayT);
      }
      yield;
    }
    if (ti === 0 && medium && !b.bridge && b.landmark !== 'kiosk') acUnits(b, t, cx, cz, P, r);
    if (last && medium && !b.bridge && b.landmark !== 'kiosk') {
      yield;
      roofProps(b, t, cx, cz, roofY, wallTop, spec, P, C, r);
    }
  }

  if (b.landmark === 'kiosk') {
    const t = b.tiers[0];
    P.color(shade(wallRGB, 0.8));
    P.box(b.cx, b.cz, b.ax, b.az, t.halfA + 0.6, t.halfB + 0.7, t.y1, t.y1 + 0.18, null);
    P.color(lin(0xfff1d6)).emit(lin(0xffc07a).map((x) => x * 0.9), 1);
    P.box(b.cx, b.cz, b.ax, b.az, t.halfA * 0.8, t.halfB + 0.02, t.y1 - 0.55, t.y1 - 0.1, null);
    P.emit(null);
  }
}

/** Window bays of a face, matching the facade shader's grid (wall() above). */
function bayGrid(fc, bayT) {
  const len = 2 * fc.half;
  const nb = Math.max(1, Math.round(len / bayT));
  const bay = len / nb;
  return { nb, bay, at: (i) => -fc.half + (i + 0.5) * bay };
}

/**
 * Everything on a street face of a near building: sills, flower boxes, a door
 * and stoop or a shopfront (awning, painted sign, door), drainpipes, AC units,
 * balconies (primary face only), a fire escape.
 */
function* streetFace(b, t, fc, primary, spec, F, P, C, r, wallRGB, trimRGB, bayT) {
  const { nx, nz, ex, ez, fx, fz } = fc;
  const apt = b.landmark === 'apartment';
  const { nb, bay, at } = bayGrid(fc, bayT);
  const len = 2 * fc.half;
  const fh = b.floorH, base = b.base ?? 0;
  const floorsHere = Math.floor((t.y1 - base) / fh + 1e-6);
  const glass = b.style === STYLE.GLASS;
  const winW = b.winW * bay;
  const pos = (o, d) => [fx + ex * o + nx * d, fz + ez * o + nz * d];
  const boxAt = (o, d, ha, hb, y0, y1, skip = null) => {
    const [x, z] = pos(o, d);
    P.box(x, z, ex, ez, ha, hb, y0, y1, skip);
  };

  // which bays the fire escape takes (two at one end), so balconies keep clear
  const fe = spec.fireEscape && primary && !apt && nb >= 4 && floorsHere >= 3;
  const feEnd = r() < 0.5 ? 0 : nb - 2;
  const feBay = (i) => fe && i >= feEnd && i < feEnd + 2;

  // ---- ground floor: shopfront or a door with a stoop
  if (!apt) {
    if (spec.shopfront) shopfront(b, fc, primary, P, C, r, len, base, fh, trimRGB);
    else if (!glass && b.landmark !== 'kiosk') doorway(fc, nb, at, bay, base, fh, spec, P, r, trimRGB, wallRGB);
    else if (glass) {
      // a lobby: a lit glass door bay with a slim canopy
      const o = at(Math.floor(nb / 2));
      P.color(lin(0x2a2c30));
      boxAt(o, 0.9, bay * 0.45, 0.9, base + fh * 0.95, base + fh * 0.95 + 0.12);
      P.color(lin(0xfff0d6)).emit(shade(lin(0xffd6a0), 0.9), 1);
      boxAt(o, 0.03, bay * 0.3, 0.03, base + 0.05, base + fh * 0.8);
      P.emit(null);
    }
  }

  // ---- windows: sills, flower boxes, AC units
  if (!glass) {
    const sillRGB = mixRGB(trimRGB, WHITE, 0.25);
    for (let k = 1; k < floorsHere; k++) {
      const ySill = base + (k + WIN_Y0) * fh;
      if (ySill + 0.5 > t.y1) break;
      if (k > 1) yield; // a long face is split by floors (flower boxes are rich)
      for (let i = 0; i < nb; i++) {
        if (apt && k === APT.openFloor && i === APT.openBay) continue;
        if (feBay(i)) continue;
        const o = at(i);
        P.color(sillRGB);
        boxAt(o, 0.07, winW / 2 + 0.08, 0.09, ySill - 0.07, ySill);
        if (apt) continue;
        if (r() < spec.flowerBoxes) {
          const boxRGB = mixRGB(POT, trimRGB, r() * 0.5);
          P.color(boxRGB);
          boxAt(o, 0.22, winW / 2, 0.15, ySill - 0.3, ySill - 0.08);
          P.color(shade(boxRGB, 1.15));
          boxAt(o, 0.22, winW / 2 + 0.015, 0.165, ySill - 0.11, ySill - 0.075); // its lip
          // leafy mounds, trailing leaves and blossoms in one or two colours (flora.js)
          const fa = FLOWERS[Math.floor(r() * FLOWERS.length)], fb = r() < 0.5 ? fa : FLOWERS[Math.floor(r() * FLOWERS.length)];
          const leafRGB = shade(GREEN[Math.floor(r() * 4)], 1.15);
          const [x, z] = pos(o, 0.22);
          boxPlants(P, x, ySill - 0.09, z, ex, ez, nx, nz, winW / 2 * 0.92, (b.seed + k * 31 + i * 7) >>> 0, fa, fb, spec.lod || k > 1 ? 1 : 0, // full detail on the low floors only
            [leafRGB, shade(leafRGB, 0.85), GREEN[3], GREEN[1]]);
        } else if (k <= 6 && r() < 0.045) {
          // a window AC unit
          P.color(shade(METAL, 0.95 + r() * 0.15));
          boxAt(o + (r() - 0.5) * winW * 0.3, 0.3, 0.36, 0.3, ySill - 0.5, ySill - 0.02);
          P.color(shade(METAL, 0.55));
          boxAt(o, 0.32, 0.04, 0.26, ySill - 0.5, ySill - 0.48);
        }
      }
    }
  }

  yield;
  // ---- drainpipes: one or two, from the gutter to the pavement
  if (!glass) {
    const pipes = apt ? [fc.half - 0.25] : r() < 0.5 ? [fc.half - 0.35] : [-fc.half + 0.35, fc.half - 0.35];
    for (const o of pipes) {
      P.color(spec.material === 'brick' ? shade(DARK_IRON, 1.3) : shade(trimRGB, 0.7));
      boxAt(o, 0.12, 0.055, 0.055, 0, t.y1 - 0.25, ['-y']);
      boxAt(o, 0.12, 0.09, 0.09, t.y1 - 0.4, t.y1 - 0.2);
      for (let y = fh; y < t.y1 - 1; y += fh) boxAt(o, 0.06, 0.08, 0.06, y, y + 0.06);
      boxAt(o, 0.22, 0.06, 0.14, 0, 0.12);
    }
  }

  // ---- balconies (or flower boxes on the apartment), on the primary face
  if (primary && (b.balconies || apt)) yield* balconies(b, t, fc, nb, bay, at, floorsHere, feBay, P, C, r, trimRGB);

  // ---- fire escape
  if (fe) yield* fireEscape(fc, at(feEnd) - bay / 2, bay * 2, floorsHere, base, fh, t.y1, P);
}

function shopfront(b, fc, primary, P, C, r, len, base, fh, trimRGB) {
  const { nx, nz, ex, ez, fx, fz } = fc;
  const pos = (o, d) => [fx + ex * o + nx * d, fz + ez * o + nz * d];
  // the awning: the layout's (if any), or a house one
  let aw = b.awning;
  if (!aw && primary && r() < 0.7) aw = { color: AWNING[Math.floor(r() * AWNING.length)], stripes: r() < 0.6 };
  const y = base + fh * 0.86;
  if (aw) {
    const col = lin(aw.color);
    const drop = 0.55, depth = 1.7;
    const n = Math.max(2, Math.round((len * 0.9) / 0.55));
    const w = (len * 0.9) / n;
    P.s = [0, r() * 6.28];
    for (let k = 0; k < n; k++) {
      const o = -len * 0.45 + (k + 0.5) * w;
      P.color(aw.stripes && k % 2 ? lin(0xf3ead8) : col);
      const [x, z] = pos(o, depth / 2);
      const c = [x, y - drop / 2, z];
      const L = Math.hypot(depth, drop);
      P.obox(c, [ex * w / 2, 0, ez * w / 2], [nx * 0.03 * drop / L, 0.03 * depth / L, nz * 0.03 * drop / L], [nx * depth / 2, -drop / 2, nz * depth / 2]);
      // the valance flutters in the breeze, scalloped
      P.swayK = 0.16;
      const [vx, vz] = pos(o, depth);
      P.box(vx, vz, ex, ez, w / 2, 0.03, y - drop - (k % 2 ? 0.22 : 0.3), y - drop, null);
      P.swayK = 0;
    }
    if (b.landmark === 'cafe') {
      // bulbs along the awning edge
      for (let o = -len * 0.45; o <= len * 0.45; o += 0.7) {
        const [x, z] = pos(o, depth + 0.05);
        P.color(lin(0xffe2b0)).emit(shade(lin(0xffc070), 1.6), 1);
        P.blob(x, y - drop - 0.35, z, 0.08, 0.1, 0.08, 0, 0.05, 3);
      }
      P.emit(null);
    }
    // iron brackets
    P.color(DARK_IRON);
    for (const s of [-1, 1]) {
      const a = pos(s * len * 0.44, 0), bb = pos(s * len * 0.44, depth);
      P.beam([a[0], y - 0.9, a[1]], [bb[0], y - drop, bb[1]], 0.02);
    }
  }
  // painted sign board over the awning, its letters catch the light at dusk
  const signW = Math.min(3.2, len * 0.32);
  const sy = y + (aw ? 0.22 : 0.05);
  const so = (r() - 0.5) * (len * 0.5 - signW);
  P.color(SIGN[Math.floor(r() * SIGN.length)]);
  { const [x, z] = pos(so, 0.07); P.box(x, z, ex, ez, signW / 2, 0.06, sy, sy + 0.55, null); }
  P.color(shade(lin(0xd8b46a), 1.05));
  { const [x, z] = pos(so, 0.07); P.box(x, z, ex, ez, signW / 2 + 0.04, 0.075, sy - 0.03, sy, null); P.box(x, z, ex, ez, signW / 2 + 0.04, 0.075, sy + 0.55, sy + 0.58, null); }
  P.color(lin(0xf6ecd4)).emit(shade(lin(0xffd29a), 0.7), 1);
  let o = so - signW / 2 + 0.25;
  while (o < so + signW / 2 - 0.25) {
    const lw = 0.06 + r() * 0.12;
    if (r() < 0.85) { const [x, z] = pos(o + lw / 2, 0.14); P.box(x, z, ex, ez, lw / 2, 0.015, sy + 0.14 + r() * 0.05, sy + 0.38 + r() * 0.05, null); }
    o += lw + 0.06 + (r() < 0.15 ? 0.14 : 0);
  }
  P.emit(null);
  // a door at one end of the shop window, a step and two potted shrubs
  const dO = (r() < 0.5 ? -1 : 1) * (len * 0.5 - 1.0);
  P.color(DOOR[Math.floor(r() * DOOR.length)]);
  { const [x, z] = pos(dO, 0.04); P.box(x, z, ex, ez, 0.5, 0.05, base, base + 2.2, null); }
  P.color(lin(0xfff0d0)).emit(shade(BULB, 0.6), 1);
  { const [x, z] = pos(dO, 0.06); P.box(x, z, ex, ez, 0.32, 0.03, base + 1.1, base + 2.0, null); }
  P.emit(null);
  P.color(shade(trimRGB, 0.8));
  { const [x, z] = pos(dO, 0.25); P.box(x, z, ex, ez, 0.7, 0.25, 0, Math.max(0.15, base + 0.02), null); }
  if (r() < 0.7) {
    for (const s of [-1, 1]) {
      const [x, z] = pos(dO + s * 0.95, 0.4);
      const g = GREEN[Math.floor(r() * 4)];
      // a tall pot with a clipped ball on a little trunk
      P.color(POT); P.cyl(x, 0, z, 0.2, 0.25, 0.45, 9);
      P.color(shade(POT, 1.12)); P.cyl(x, 0.43, z, 0.27, 0.27, 0.05, 9);
      P.color(lin(0x5a3e2c)); P.cyl(x, 0.48, z, 0.025, 0.02, 0.25, 4, false);
      plant(P, x, 0.48, z, { r: 0.32, h: 0.38, shape: 'ball', greens: [g, shade(g, 0.85), GREEN[3]], seed: (b.seed + s * 3 + 1) >>> 0, sway: 0.04 });
    }
  }
  if (r() < 0.5) {
    // an A-frame menu board
    const [x, z] = pos(-dO * 0.4, 1.2);
    P.color(lin(0x2c2a28));
    P.obox([x, 0.5, z], [ex * 0.28, 0, ez * 0.28], [nx * 0.12, 0.5, nz * 0.12], [nx * 0.02, 0, nz * 0.02]);
    P.obox([x, 0.5, z], [ex * 0.28, 0, ez * 0.28], [-nx * 0.12, 0.5, -nz * 0.12], [nx * 0.02, 0, nz * 0.02]);
  }
}

function doorway(fc, nb, at, bay, base, fh, spec, P, r, trimRGB, wallRGB) {
  const { nx, nz, ex, ez, fx, fz } = fc;
  const pos = (o, d) => [fx + ex * o + nx * d, fz + ez * o + nz * d];
  const o = at(Math.floor(nb / 2)); // over a ground-floor window, which it hides
  const dw = 0.6, dh = Math.min(2.5, fh * 0.78);
  const y0 = Math.max(0, base);
  // surround and pediment
  P.color(shade(trimRGB, 1.02));
  { const [x, z] = pos(o, 0.08); P.box(x, z, ex, ez, dw + 0.16, 0.1, y0, y0 + dh + 0.18, null); }
  if (spec.material !== 'glass') {
    { const [x, z] = pos(o, 0.14); P.box(x, z, ex, ez, dw + 0.3, 0.16, y0 + dh + 0.18, y0 + dh + 0.32, null); }
  }
  // the door, a lit transom above it
  P.color(DOOR[Math.floor(r() * DOOR.length)]);
  { const [x, z] = pos(o, 0.14); P.box(x, z, ex, ez, dw, 0.05, y0, y0 + dh - 0.45, null); }
  P.color(shade(DOOR[0], 0.6));
  { const [x, z] = pos(o, 0.2); P.box(x, z, ex, ez, 0.015, 0.01, y0 + 0.1, y0 + dh - 0.55, null); }
  P.color(lin(0xfff0d0)).emit(shade(BULB, 0.75), 1);
  { const [x, z] = pos(o, 0.14); P.box(x, z, ex, ez, dw - 0.05, 0.04, y0 + dh - 0.38, y0 + dh - 0.05, null); }
  // a little wall lamp
  { const [x, z] = pos(o + dw + 0.45, 0.2); P.box(x, z, ex, ez, 0.08, 0.1, y0 + 1.9, y0 + 2.15, null); }
  P.emit(null);
  // the stoop: a few steps
  P.color(shade(mixRGB(trimRGB, wallRGB, 0.3), 0.85));
  const steps = spec.material === 'brick' ? 3 : 2;
  for (let k = 0; k < steps; k++) {
    const d = 0.3 + (steps - k) * 0.3;
    const [x, z] = pos(o, d / 2);
    P.box(x, z, ex, ez, dw + 0.3, d / 2, 0, 0.17 * (k + 1), null);
  }
  if (spec.material === 'brick') {
    // iron handrails down the stoop
    P.color(DARK_IRON);
    for (const s of [-1, 1]) {
      const a = pos(o + s * (dw + 0.25), 0.1), c = pos(o + s * (dw + 0.25), 0.3 + steps * 0.3);
      P.beam([a[0], 0.17 * steps + 0.85, a[1]], [c[0], 0.85, c[1]], 0.022);
      P.box(c[0], c[1], ex, ez, 0.025, 0.025, 0, 0.88, null);
    }
  }
}

function* balconies(b, t, fc, nb, bay, at, floorsHere, feBay, P, C, r, trimRGB) {
  const { nx, nz, ex, ez, fx, fz } = fc;
  const apt = b.landmark === 'apartment';
  const fh = b.floorH, base = b.base ?? 0;
  const stack = r() < 0.6;
  const pattern = [];
  for (let i = 0; i < nb; i++) pattern.push(r() < 0.45);
  for (let k = 1; k < floorsHere; k++) {
    if ((base + (k + 1) * fh) > t.y1 - 0.2) break;
    if (k > 1) yield; // one floor of balconies (potted plants) per step
    for (let i = 0; i < nb; i++) {
      const on = stack ? pattern[i] && (k % 2 === 1 || nb < 4) : r() < 0.3;
      const o = at(i);
      if (apt) {
        // flower boxes under windows; never on the open window
        if (k === APT.openFloor && i === APT.openBay) continue;
        if (r() > 0.28) continue;
        const y = base + (k + 0.22) * fh - 0.05;
        P.color(lin(0x9a5a3c));
        P.box(fx + ex * o + nx * 0.2, fz + ez * o + nz * 0.2, ex, ez, bay * 0.28, 0.18, y - 0.25, y, null);
        const cols = [0, 1, 2].map((q) => (q === 1 ? FLOWERS[Math.floor(r() * FLOWERS.length)] : GREEN[Math.floor(r() * 4)]));
        boxPlants(P, fx + ex * o + nx * 0.22, y - 0.02, fz + ez * o + nz * 0.22, ex, ez, nx, nz, bay * 0.26, (b.seed + k * 31 + i * 7) >>> 0,
          cols[1], cols[1], k > 1 ? 1 : 0, [cols[0], cols[2], GREEN[1]]);
        continue;
      }
      if (!on || feBay(i)) continue;
      const y = base + k * fh;
      const depth = 1.1, w = bay * 0.84;
      const cxb = fx + ex * o + nx * depth / 2, czb = fz + ez * o + nz * depth / 2;
      P.color(shade(trimRGB, 0.9));
      P.box(cxb, czb, ex, ez, w / 2, depth / 2, y - 0.16, y + 0.02, null);
      const rail = r() < 0.6 ? IRON : shade(trimRGB, 0.85);
      P.color(rail);
      // top rail, bottom rail and balusters: airy, not a solid block
      const rx = fx + ex * o + nx * depth, rz = fz + ez * o + nz * depth;
      P.box(rx, rz, ex, ez, w / 2, 0.035, y + 0.9, y + 0.97, null);
      P.box(rx, rz, ex, ez, w / 2, 0.025, y + 0.1, y + 0.15, null);
      const nBal = Math.max(3, Math.round(w / 0.4));
      for (let q = 0; q <= nBal; q++) {
        const oo = o - w / 2 + (q / nBal) * w;
        P.box(fx + ex * oo + nx * depth, fz + ez * oo + nz * depth, ex, ez, 0.018, 0.018, y + 0.02, y + 0.9, ['-y', '+y']);
      }
      for (const s of [-1, 1]) P.box(fx + ex * (o + s * w / 2) + nx * depth / 2, fz + ez * (o + s * w / 2) + nz * depth / 2, ex, ez, 0.025, depth / 2, y + 0.9, y + 0.97, null);
      // plants: pots with leafy (sometimes flowering) shrubs, the odd trailing vine
      const np = Math.floor(r() * 3.4);
      for (let q = 0; q < np; q++) {
        const oo = o + (r() - 0.5) * w * 0.8;
        const px = fx + ex * oo + nx * (depth - 0.3), pz = fz + ez * oo + nz * (depth - 0.3);
        const flower = r() < 0.4;
        const g = GREEN[Math.floor(r() * 4)];
        P.s = [0, r() * 6.28];
        const sd = b.seed + k * 13 + i * 5 + q;
        pottedPlant(P, px, y + 0.02, pz, { r: 0.18, h: 0.35, col: POT }, {
          r: 0.32, h: 0.5, greens: [g, shade(g, 0.85), GREEN[1], GREEN[3]], blooms: flower ? FLOWERS : null, flowers: 5,
          seed: sd >>> 0, sway: 0.05, shape: sd % 3 === 0 ? 'spiky' : 'mound', lod: k > 1 ? 1 : 0,
        });
      }
      if (r() < 0.2) {
        // ivy trailing over the rail: small clumps spilling down the front
        const io = o + (r() - 0.5) * w * 0.6;
        for (let q = 0; q < 5; q++) {
          const oo = io + (r() - 0.5) * 0.35;
          const vx = fx + ex * oo + nx * (depth + 0.06), vz = fz + ez * oo + nz * (depth + 0.06);
          const g = shade(GREEN[q % 2 ? 3 : 0], 0.9 + r() * 0.3);
          P.color(g);
          P.clump(vx, y + 0.95 - q * 0.2, vz, 0.1, 0.11, 0.1, 0, 0.3, b.seed + k * 7 + i + q, null, null);
          // ivy leaves hanging off the clump
          for (let m = 0; m < 3; m++) {
            const a = m * 2.1 + q;
            P.color(shade(g, 0.9 + m * 0.1));
            leaf(P, [vx + ex * Math.cos(a) * 0.06, y + 0.95 - q * 0.2, vz + ez * Math.cos(a) * 0.06],
              [nx * 0.5 + ex * Math.cos(a) * 0.5, -0.7, nz * 0.5 + ez * Math.cos(a) * 0.5], [nx, 0.2, nz], 0.13, 0.06, 0.03);
          }
        }
      }
      // laundry: a towel over the rail, or a little line across the balcony
      const lr = r();
      if (lr < 0.16) {
        C.color(CLOTHES[Math.floor(r() * CLOTHES.length)]);
        C.s = [0, r() * 6];
        const cw = 0.35 + r() * 0.3;
        const ox = fx + ex * (o + (r() - 0.5) * w * 0.5) + nx * (depth + 0.04), oz = fz + ez * (o + (r() - 0.5) * w * 0.5) + nz * (depth + 0.04);
        const top = y + 0.97, bot = y + 0.3;
        const A = [ox - ex * cw, top, oz - ez * cw], B = [ox + ex * cw, top, oz + ez * cw];
        const A2 = [ox - ex * cw, bot, oz - ez * cw], B2 = [ox + ex * cw, bot, oz + ez * cw];
        C.tri(A, B, B2, [nx, 0, nz], null, null, null, 0, 0, 0.5);
        C.tri(A, B2, A2, [nx, 0, nz], null, null, null, 0, 0.5, 0.5);
      } else if (lr < 0.26) {
        const ly = y + 1.85, d = depth * 0.6;
        P.color(lin(0xd8d0c4));
        P.beam([fx + ex * (o - w / 2) + nx * d, ly, fz + ez * (o - w / 2) + nz * d], [fx + ex * (o + w / 2) + nx * d, ly, fz + ez * (o + w / 2) + nz * d], 0.012);
        let oo = o - w / 2 + 0.1;
        while (oo < o + w / 2 - 0.3) {
          const cw = 0.22 + r() * 0.3, ch = 0.35 + r() * 0.4;
          C.color(CLOTHES[Math.floor(r() * CLOTHES.length)]);
          C.s = [0, r() * 6];
          const a = [fx + ex * oo + nx * d, ly, fz + ez * oo + nz * d], c = [fx + ex * (oo + cw) + nx * d, ly, fz + ez * (oo + cw) + nz * d];
          const a2 = [a[0], ly - ch, a[2]], c2 = [c[0], ly - ch, c[2]];
          C.tri(a, c, c2, [nx, 0, nz], null, null, null, 0, 0, 0.7);
          C.tri(a, c2, a2, [nx, 0, nz], null, null, null, 0, 0.7, 0.7);
          oo += cw + 0.08 + r() * 0.15;
        }
      }
    }
  }
}

/** Iron landings on every floor, zig-zag stairs between them, a drop ladder. */
function* fireEscape(fc, o0, w, floors, base, fh, top, P) {
  const { nx, nz, ex, ez, fx, fz } = fc;
  const depth = 1.25;
  const at = (o, d) => [fx + ex * o + nx * d, fz + ez * o + nz * d];
  const om = o0 + w / 2;
  P.color(DARK_IRON);
  let lastY = null;
  for (let k = 1; k < floors; k++) {
    const y = base + k * fh;
    if (y + 1.0 > top - 0.3) break;
    if (k % 3 === 0) yield;
    // landing: a grate with a rail
    const [lx, lz] = at(om, depth / 2);
    P.box(lx, lz, ex, ez, w / 2, depth / 2, y - 0.06, y, null);
    const [rx, rz] = at(om, depth);
    P.box(rx, rz, ex, ez, w / 2, 0.02, y + 0.92, y + 0.97, null);
    P.box(rx, rz, ex, ez, w / 2, 0.015, y + 0.45, y + 0.48, null);
    for (let q = 0; q <= 6; q++) {
      const [px, pz] = at(o0 + (q / 6) * w, depth);
      P.box(px, pz, ex, ez, 0.015, 0.015, y, y + 0.95, ['-y', '+y']);
    }
    for (const s of [0, 1]) {
      const [sx, sz] = at(o0 + s * w, depth / 2);
      P.box(sx, sz, ex, ez, 0.02, depth / 2, y + 0.92, y + 0.97, null);
    }
    // brackets under the landing
    for (const s of [0.1, 0.9]) {
      const a = at(o0 + s * w, 0.02), c = at(o0 + s * w, depth * 0.9);
      P.beam([a[0], y - 0.7, a[1]], [c[0], y - 0.05, c[1]], 0.025);
    }
    // stair from the landing below: alternating direction
    if (lastY !== null) {
      const dir = k % 2 ? 1 : -1;
      const sA = om - dir * w * 0.42, sB = om + dir * w * 0.12;
      for (const d of [0.25, depth * 0.62]) {
        const a = at(sA, d), c = at(sB, d);
        P.beam([a[0], lastY, a[1]], [c[0], y, c[1]], 0.03);
      }
      const steps = 8;
      for (let q = 1; q < steps; q++) {
        const tq = q / steps;
        const so = sA + (sB - sA) * tq, sy = lastY + (y - lastY) * tq;
        const [px, pz] = at(so, (0.25 + depth * 0.62) / 2);
        P.box(px, pz, ex, ez, 0.1, (depth * 0.62 - 0.25) / 2, sy - 0.02, sy + 0.02, null);
      }
    }
    lastY = y;
  }
  // the drop ladder, hanging from the first landing
  if (lastY !== null) {
    const y1 = base + fh;
    for (const s of [-0.22, 0.22]) {
      const [px, pz] = at(om + w * 0.3 + s, depth * 0.85);
      P.box(px, pz, ex, ez, 0.015, 0.015, y1 - 2.2, y1, null);
    }
    for (let y = y1 - 2.1; y < y1; y += 0.32) {
      const [px, pz] = at(om + w * 0.3, depth * 0.85);
      P.box(px, pz, ex, ez, 0.22, 0.012, y, y + 0.025, null);
    }
  }
}

function acUnits(b, t, cx, cz, P, r) {
  const bx = -b.az, bz = b.ax;
  const n = b.style === STYLE.GLASS ? 0 : Math.floor(r() * 5);
  for (let k = 0; k < n; k++) {
    // a side face (not the street face)
    const onA = r() < 0.6;
    const s = r() < 0.5 ? -1 : 1;
    let nx, nz, ex, ez, half, dist;
    if (onA) { nx = b.ax * s; nz = b.az * s; ex = bx; ez = bz; half = t.halfB; dist = t.halfA; }
    else { nx = bx * s; nz = bz * s; ex = b.ax; ez = b.az; half = t.halfA; dist = t.halfB; if (s === -b.side && b.row === 1) continue; }
    const o = (r() - 0.5) * 2 * (half - 1);
    const floor = 1 + Math.floor(r() * Math.max(1, b.floors - 2));
    const y = (b.base ?? 0) + floor * b.floorH + 0.1;
    if (y + 0.6 > t.y1 - 0.5) continue;
    P.color(shade(METAL, 0.9 + r() * 0.2));
    P.box(cx + nx * (dist + 0.24) + ex * o, cz + nz * (dist + 0.24) + ez * o, ex, ez, 0.42, 0.24, y, y + 0.58, null);
  }
}

// --------------------------------------------------------------- rooftops
/** Free spots on a roof, so the clutter does not stack up. */
function roofSpots(t, rr, taken) {
  return (ha, hb, margin = 0.7) => {
    for (let k = 0; k < 10; k++) {
      const u = (rr() * 2 - 1) * Math.max(0, t.halfA - ha - margin);
      const v = (rr() * 2 - 1) * Math.max(0, t.halfB - hb - margin);
      if (taken.every((q) => Math.abs(u - q[0]) > ha + q[2] + 0.3 || Math.abs(v - q[1]) > hb + q[3] + 0.3)) {
        taken.push([u, v, ha, hb]);
        return [u, v];
      }
    }
    return null;
  };
}

function roofProps(b, t, cx, cz, roofY, wallTop, spec, P, C, r) {
  const bx = -b.az, bz = b.ax;
  const R = b.roof ?? { tank: false, antenna: false, ac: 0, solar: false, garden: false, seed: b.seed };
  const rr = mulberry32((R.seed ?? b.seed) + 1);
  const pt = (u, v) => [cx + b.ax * u + bx * v, cz + b.az * u + bz * v];
  const side = b.side || 1;
  const near = spec.lod === 0;
  const kind = spec.roofKind;
  const taken = [];
  const spot = roofSpots(t, rr, taken);
  const roomy = t.halfA > 3.5 && t.halfB > 3.5;

  if (R.tank || (kind === 'tanks' && roomy)) {
    const ts = tankSpot(b, t);
    taken.push([ts.u, ts.v, 1.6, 1.6]);
    waterTank(P, ...pt(ts.u, ts.v), roofY);
  }
  if (R.antenna) {
    const u = -t.halfA * 0.3, v = side * t.halfB * 0.2;
    taken.push([u, v, 0.5, 0.5]);
    const [x, z] = pt(u, v);
    const h = b.style === STYLE.GLASS ? 6 + rr() * 9 : 3 + rr() * 4;
    P.color(shade(METAL, 0.7));
    P.box(x, z, 1, 0, 0.06, 0.06, roofY, roofY + h, null);
    for (let k = 1; k < 4; k++) P.box(x, z, b.ax, b.az, 0.5 - k * 0.1, 0.03, roofY + h * (k / 4), roofY + h * (k / 4) + 0.05, null);
    P.color(lin(0x802020)).emit(lin(0xff3a2a).map((q) => q * 1.4), 1);
    P.blob(x, roofY + h + 0.1, z, 0.12, 0.12, 0.12, 0, 0, 5);
    P.emit(null);
  }
  if (b.style !== STYLE.GLASS && rr() < 0.55 && t.halfA > 4 && t.halfB > 4) {
    // stair hut
    const u = -t.halfA + 1.8, v = -side * (t.halfB - 1.7);
    taken.push([u, v, 1.45, 1.35]);
    const [x, z] = pt(u, v);
    P.color(shade(lin(b.color), 0.85));
    P.box(x, z, b.ax, b.az, 1.3, 1.2, roofY, roofY + 2.3, null);
    P.color(ROOF[0]);
    P.box(x, z, b.ax, b.az, 1.45, 1.35, roofY + 2.3, roofY + 2.45, null);
    if (near) {
      // its door, with a lamp over it
      const [dx, dz] = pt(u + 1.31, v);
      P.color(DOOR[2]); P.box(dx, dz, bx, bz, 0.42, 0.03, roofY, roofY + 1.9, null);
      P.color(lin(0xfff0d0)).emit(shade(BULB, 0.8), 1);
      P.box(dx, dz, bx, bz, 0.08, 0.06, roofY + 2.0, roofY + 2.15, null);
      P.emit(null);
    }
  }
  for (let k = 0; k < (R.ac ?? 0); k++) {
    const s = spot(0.6, 0.5);
    if (!s) break;
    const [x, z] = pt(s[0], s[1]);
    P.color(shade(METAL, 1 + rr() * 0.15));
    P.box(x, z, b.ax, b.az, 0.6, 0.5, roofY, roofY + 0.9, null);
    P.color(shade(METAL, 0.4));
    P.cyl(x, roofY + 0.9, z, 0.35, 0.35, 0.04, 8);
  }
  if ((R.solar || kind === 'solar') && t.halfA > 4 && t.halfB > 4) {
    P.color(lin(0x24304a));
    for (let i = -1; i <= 1; i++) {
      for (let j = 0; j < 2; j++) {
        const u = i * 2.2 - t.halfA * 0.15, v = -side * (t.halfB * 0.45) + j * 1.6;
        const [x, z] = pt(u, v);
        P.obox([x, roofY + 0.7, z], [b.ax * 1.0, 0, b.az * 1.0], [0, 0.06, 0], [bx * 0.7, 0.35, bz * 0.7]);
        if (near) {
          P.color(shade(METAL, 0.8));
          P.box(x, z, b.ax, b.az, 0.04, 0.04, roofY, roofY + 0.55, null);
          P.color(lin(0x24304a));
        }
      }
    }
  }
  if ((R.garden || kind === 'garden') && t.halfA > 3 && t.halfB > 3) roofGarden(b, t, roofY, pt, spot, near, P, rr, R);
  if (kind === 'chimneys') {
    const n = 2 + Math.floor(rr() * 3);
    const brick = BRICK[Math.floor(rr() * BRICK.length)];
    for (let k = 0; k < n; k++) {
      // along the parapet, at the back or the ends
      const s = spot(0.45, 0.35, 0.2);
      if (!s) break;
      const [x, z] = pt(s[0], s[1]);
      const h = 1.4 + rr() * 1.4;
      P.color(shade(brick, 0.9 + rr() * 0.2));
      P.box(x, z, b.ax, b.az, 0.42, 0.32, roofY, roofY + h, null);
      P.color(shade(lin(0xcabba8), 0.9));
      P.box(x, z, b.ax, b.az, 0.5, 0.4, roofY + h, roofY + h + 0.12, null);
      P.color(lin(0x8a5a40));
      const pots = rr() < 0.5 ? 1 : 2;
      for (let q = 0; q < pots; q++) {
        const o = pots === 1 ? 0 : (q - 0.5) * 0.4;
        P.cyl(x + b.ax * o, roofY + h + 0.12, z + b.az * o, 0.11, 0.09, 0.38, 6, false);
      }
      P.anchor('chimneys', [x, roofY + h + 0.55, z, 0.6 + rr() * 0.4]);
    }
  }
  if (kind === 'skylights') {
    const n = 1 + Math.floor(rr() * 4);
    for (let k = 0; k < n; k++) {
      const s = spot(0.9, 0.7);
      if (!s) break;
      const [x, z] = pt(s[0], s[1]);
      P.color(shade(METAL, 0.75));
      P.box(x, z, b.ax, b.az, 0.9, 0.7, roofY, roofY + 0.35, null);
      // a pitched glass lantern: pale sky by day, warm at dusk
      P.color(lin(0x7f97a8)).emit(shade(lin(0xffc88a), 0.55), 1);
      P.obox([x + bx * 0.33, roofY + 0.55, z + bz * 0.33], [b.ax * 0.85, 0, b.az * 0.85], [bx * 0.02, 0.2, bz * 0.02], [bx * 0.33, -0.12, bz * 0.33]);
      P.obox([x - bx * 0.33, roofY + 0.55, z - bz * 0.33], [b.ax * 0.85, 0, b.az * 0.85], [-bx * 0.02, 0.2, -bz * 0.02], [-bx * 0.33, -0.12, -bz * 0.33]);
      P.emit(null);
    }
  }
  if (spec.flag && near && t.halfA > 3) flag(b, t, roofY, pt, side, P, C, rr);

  // pigeons perch along the parapet on the street side
  if (b.landmark !== 'apartment') {
    const fn = spec.streetFaces[0];
    if (fn) {
      const fc = faceOf(b, t, cx, cz, fn);
      const h = fc.half - 0.6;
      P.anchor('perches', [fc.fx - fc.ex * h - fc.nx * 0.05, wallTop + 0.14, fc.fz - fc.ez * h - fc.nz * 0.05,
        fc.fx + fc.ex * h - fc.nx * 0.05, wallTop + 0.14, fc.fz + fc.ez * h - fc.nz * 0.05, fc.nx, fc.nz]);
    }
  }
}

function waterTank(P, x, z, roofY) {
  P.surf(SURF.METAL);
  P.color(shade(IRON, 1.2));
  for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) P.box(x + a * 1.0, z + c * 1.0, 1, 0, 0.08, 0.08, roofY, roofY + 1.7, null);
  P.box(x, z, 1, 0, 1.2, 1.2, roofY + 1.6, roofY + 1.75, null);
  P.color(TANK).surf(SURF.WOOD, 0, 14); // upright staves
  P.cyl(x, roofY + 1.75, z, 1.45, 1.38, 2.6, 14, false);
  P.color(shade(IRON, 1.6)).surf(SURF.METAL);
  for (const hy of [0.4, 1.3, 2.2]) P.cyl(x, roofY + 1.75 + hy, z, 1.49, 1.49, 0.08, 14, false);
  P.color(shade(TANK, 0.6));
  P.surf(SURF.ROOF);
  P.cyl(x, roofY + 4.35, z, 1.55, 0.05, 0.85, 14, false);
  P.surf(0);
}

function roofGarden(b, t, roofY, pt, spot, near, P, rr, R) {
  // a timber deck
  const deck = spot(Math.min(3, t.halfA * 0.45), Math.min(2.2, t.halfB * 0.45), 0.5);
  if (deck && near) {
    const [x, z] = pt(deck[0], deck[1]);
    const ha = Math.min(3, t.halfA * 0.45), hb = Math.min(2.2, t.halfB * 0.45);
    for (let k = -2; k <= 2; k++) {
      P.color(shade(WOOD, 0.9 + rr() * 0.2));
      P.box(x + b.ax * k * ha / 2.5, z + b.az * k * ha / 2.5, b.ax, b.az, ha / 5 - 0.03, hb, roofY, roofY + 0.08, null);
    }
    // a little table with two chairs
    P.color(lin(0xf2ede4));
    P.cyl(x, roofY + 0.08, z, 0.04, 0.04, 0.68, 4, false);
    P.cyl(x, roofY + 0.76, z, 0.38, 0.38, 0.04, 8);
    P.color(lin(0x3f6b5e));
    for (const s of [-1, 1]) P.box(x + b.ax * s * 0.75, z + b.az * s * 0.75, b.ax, b.az, 0.2, 0.2, roofY + 0.08, roofY + 0.5, null);
  }
  const n = near ? 6 : 3;
  for (let k = 0; k < n; k++) {
    const s = spot(0.8, 0.4, 0.3);
    if (!s) break;
    const [x, z] = pt(s[0], s[1]);
    P.color(lin(0x7a5a44));
    P.box(x, z, b.ax, b.az, 0.8, 0.4, roofY, roofY + 0.45, null);
    P.s = [0, k * 1.3];
    if (near) {
      // a timber raised bed: plank lines, a cap, plants with flowers and herbs
      P.color(lin(0x6a4c38));
      for (const yy of [0.15, 0.3]) P.box(x, z, b.ax, b.az, 0.805, 0.405, roofY + yy, roofY + yy + 0.02, null);
      P.color(lin(0x8a6a50));
      P.box(x, z, b.ax, b.az, 0.84, 0.44, roofY + 0.45, roofY + 0.49, null);
      P.color(lin(0x3a2c22));
      P.box(x, z, b.ax, b.az, 0.76, 0.36, roofY + 0.49, roofY + 0.5, null);
      for (let q = 0; q < 3; q++) {
        const o = (q - 1) * 0.5;
        const spiky = (k + q) % 3 === 2;
        plant(P, x + b.ax * o, roofY + 0.5, z + b.az * o, {
          r: 0.32, h: spiky ? 0.55 : 0.42, blooms: spiky ? null : FLOWERS, flowers: 4, seed: ((R.seed ?? 1) + k * 3 + q) >>> 0,
          sway: 0.06, shape: spiky ? 'spiky' : 'mound', greens: [GREEN[(k + q) % 4], GREEN[(k + q + 1) % 4], GREEN[3]],
        });
      }
    } else {
      P.color(GREEN[k % 4]);
      const gx = Math.abs(b.ax) > Math.abs(b.az);
      P.blob(x, roofY + 0.8, z, gx ? 0.85 : 0.45, 0.5, gx ? 0.45 : 0.85, 0, 0.25, (R.seed ?? 1) + k, (h, q) => (q() < 0.25 ? FLOWERS[Math.floor(q() * FLOWERS.length)] : GREEN[Math.floor(q() * 4)]), true);
    }
  }
  if (rr() < 0.6) {
    const s = spot(1.1, 1.1, 0.4);
    if (s) {
      const [x, z] = pt(s[0], s[1]);
      P.color(POT); P.cyl(x, roofY, z, 0.5, 0.6, 0.6, near ? 12 : 7);
      if (near) { P.color(shade(POT, 1.12)); P.cyl(x, roofY + 0.56, z, 0.64, 0.64, 0.08, 12); }
      P.s = [0, 2.1];
      if (near) {
        // a little tree in its tub: a real (small) crown
        buildTree(P, { x, y: roofY + 0.6, z, h: 2.6, r: 1.1, kind: 'round', seed: ((R.seed ?? 1) * 7 + 99) & 0xffff }, 0, { lite: true });
      } else {
        P.color(lin(0x6a4a34)); P.cyl(x, roofY + 0.6, z, 0.1, 0.08, 1.2, 5);
        P.color(GREEN[1]);
        P.blob(x, roofY + 2.2, z, 1.1, 1.0, 1.1, 1, 0.22, (R.seed ?? 1) + 99);
      }
    }
  }
  if (near) {
    // string lights between posts at the corners
    const hu = t.halfA - 0.6, hv = t.halfB - 0.6;
    const corners = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]].map(([u, v]) => pt(u, v));
    P.color(DARK_IRON);
    for (const [x, z] of corners) P.box(x, z, 1, 0, 0.04, 0.04, roofY, roofY + 2.4, null);
    const order = rr() < 0.5 ? [[0, 2], [1, 3]] : [[0, 1], [1, 2], [2, 3], [3, 0]];
    for (const [a, c] of order) {
      const A = corners[a], B = corners[c];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      const nb = Math.max(4, Math.round(len / 0.9));
      const sag = (k) => roofY + 2.35 - 0.6 * 4 * (k / nb) * (1 - k / nb);
      const at = (k) => [A[0] + (B[0] - A[0]) * k / nb, sag(k), A[1] + (B[1] - A[1]) * k / nb];
      P.color(lin(0x2a2624));
      for (let k = 0; k < nb; k += 2) P.beam(at(k), at(Math.min(nb, k + 2)), 0.012);
      P.color(lin(0xfff0d0)).emit(shade(BULB, 1.15), 1);
      for (let k = 1; k < nb; k++) {
        const q = at(k);
        P.abox(q[0], q[1] - 0.1, q[2], 0.05, 0.07, 0.05);
      }
      P.emit(null);
    }
  }
}

/** A flagpole on a roof corner; the flag (cloth) is set downwind of the breeze. */
function flag(b, t, roofY, pt, side, P, C, rr) {
  const [x, z] = pt(t.halfA - 0.6, side * (t.halfB - 0.6) * -1);
  const h = 5 + rr() * 3;
  P.color(shade(METAL, 1.1));
  P.cyl(x, roofY, z, 0.06, 0.045, h, 5, false);
  P.blob(x, roofY + h + 0.06, z, 0.09, 0.09, 0.09, 0, 0, 3);
  const br = breezeAt(x, z, 0);
  const dx = br.dir.x, dz = br.dir.z;
  const L = 1.9 + rr() * 0.6, H = 1.2;
  const cols = FLAG[Math.floor(rr() * FLAG.length)].map(lin);
  C.s = [0, rr() * 6.28];
  const top = roofY + h - 0.1;
  const seg = 6, rows = 2;
  const nrm = [-dz, 0, dx];
  for (let rI = 0; rI < rows; rI++) {
    C.color(cols[rI % 2]);
    const ya = top - (H * rI) / rows, yb = top - (H * (rI + 1)) / rows;
    for (let k = 0; k < seg; k++) {
      const s0 = k / seg, s1 = (k + 1) / seg;
      const a0 = [x + dx * L * s0, ya, z + dz * L * s0], a1 = [x + dx * L * s1, ya, z + dz * L * s1];
      const b0 = [x + dx * L * s0, yb, z + dz * L * s0], b1 = [x + dx * L * s1, yb, z + dz * L * s1];
      C.tri(a0, a1, b1, nrm, null, null, null, s0, s1, s1);
      C.tri(a0, b1, b0, nrm, null, null, null, s0, s1, s0);
    }
  }
}
