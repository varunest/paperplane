// The two hand-made places: the apartment with the open window at s=0, and her
// plaza at s=HER_DISTANCE. The layout functions are pure (node-safe); the
// mesh builders at the bottom add geometry to the world's builders.
import { Vector3 } from 'three';
import { HER_DISTANCE, LAUNCH_HEIGHT } from '../core/config.js';
import { pathFrame } from '../core/path.js';
import { CITY } from '../cities/index.js';
import { STYLE } from './districts.js';
import { lin as _lin, shade as _shade } from './builder.js';
import { pottedPlant, plant, flower, stem, roundLeaf } from './flora.js';

// Window rectangle inside a facade cell starts this far up the floor (shared with the shader).
export const WIN_Y0 = 0.22;

// ---------------------------------------------------------------- apartment
// The block faces down the avenue (-Z); its front wall is the plane z=0 and it
// runs back to z=DEPTH. The open window is one cell of the facade grid, so the
// opening lines up exactly with the window pattern around it.
export const APT = {
  bay: 2.4, bays: 9, floorH: 3.1, floors: CITY.tower.floors, winW: 0.62, winH: 0.62,
  openBay: 4, openFloor: CITY.tower.openFloor, depth: 14, color: 0xf0d2b4, style: STYLE.PUNCHED, seed: 77,
};
APT.width = APT.bay * APT.bays;
APT.base = LAUNCH_HEIGHT - APT.openFloor * APT.floorH - (WIN_Y0 + APT.winH / 2) * APT.floorH;
APT.top = APT.base + APT.floors * APT.floorH + 0.6;
// the opening, in facade uv (bays, floors) and in world x/y
APT.hole = {
  u0: APT.openBay + 0.5 - APT.winW / 2, u1: APT.openBay + 0.5 + APT.winW / 2,
  v0: APT.openFloor + WIN_Y0, v1: APT.openFloor + WIN_Y0 + APT.winH,
};
APT.holeX0 = -APT.width / 2 + APT.hole.u0 * APT.bay;
APT.holeX1 = -APT.width / 2 + APT.hole.u1 * APT.bay;
APT.holeY0 = APT.base + APT.hole.v0 * APT.floorH;
APT.holeY1 = APT.base + APT.hole.v1 * APT.floorH;
APT.roomFloor = APT.base + APT.openFloor * APT.floorH; // floor of the room behind the window

export function apartmentAnchorData() {
  return {
    windowPos: new Vector3(0, LAUNCH_HEIGHT, -0.15),
    facing: new Vector3(0, 0, -1),
  };
}

/** The apartment and its two neighbours, as building records (see chunks.js). */
export function apartmentBuildings(makeBox) {
  const out = [];
  // apartment: along-axis is the path tangent behind s=0 (= -Z), so u=+halfA is the street face.
  out.push(makeBox({
    cx: 0, cz: APT.depth / 2, ax: 0, az: -1, halfA: APT.depth / 2, halfB: APT.width / 2,
    floors: APT.floors, floorH: APT.floorH, base: APT.base, top: APT.top,
    style: APT.style, color: APT.color, seed: APT.seed, winW: APT.winW, winH: APT.winH,
    landmark: 'apartment', row: 0, side: 0, collideInset: 1.0,
  }));
  for (const side of [-1, 1]) {
    const halfB = 9.4;
    out.push(makeBox({
      cx: side * (APT.width / 2 + halfB + 0.05), cz: 7.2, ax: 0, az: -1, halfA: 7.2, halfB,
      floors: side < 0 ? 7 : 8, floorH: 3.15, base: 0,
      style: STYLE.SHOP, color: side < 0 ? 0xd9a88a : 0xe5c09a, seed: 78 + side,
      winW: 0.5, winH: 0.58, landmark: 'neighbour', row: 1, side,
    }));
  }
  return out;
}

// ---------------------------------------------------------------- her plaza
export const HER = { benchLateral: 4.5, seat: 0.45, bagAlong: -0.55, bagUp: 0.2 };

export function herAnchorData() {
  const f = pathFrame(HER_DISTANCE);
  const benchPos = f.point.clone().addScaledVector(f.right, HER.benchLateral).setY(HER.seat);
  // the tote sits on the seat beside her, on the side the plane arrives from
  const bagPos = benchPos.clone().addScaledVector(f.tangent, HER.bagAlong);
  bagPos.y = HER.seat + HER.bagUp;
  const facing = f.right.clone().negate();
  return { benchPos, bagPos, facing };
}

/**
 * Plaza items keyed by (s, lateral). Everything is low, soft or decorative:
 * the plane must be able to glide in to the bench.
 */
export function plazaLayout() {
  const S = HER_DISTANCE;
  const L = HER.benchLateral;
  const items = {
    trees: [
      { s: S - 9, lat: L + 4.5, h: 7.2, r: 3.0, kind: 'blossom' },
      { s: S + 10, lat: L + 4.8, h: 6.6, r: 2.8, kind: 'round' },
      { s: S - 30, lat: 16, h: 7.5, r: 3.2, kind: 'round' },
      { s: S + 28, lat: 17, h: 7.8, r: 3.2, kind: 'blossom' },
      { s: S - 26, lat: -28, h: 8, r: 3.4, kind: 'round' },
      { s: S + 32, lat: -27, h: 7.4, r: 3.0, kind: 'round' },
      { s: S - 62, lat: 22, h: 8, r: 3.3, kind: 'blossom' },
      { s: S - 64, lat: -20, h: 7.4, r: 3.1, kind: 'round' },
      { s: S - 86, lat: 14, h: 6.8, r: 2.8, kind: 'round' },
      { s: S - 88, lat: -14, h: 7.2, r: 3.0, kind: 'blossom' },
      { s: S + 52, lat: 26, h: 7.6, r: 3.2, kind: 'round' },
      { s: S + 50, lat: -30, h: 7.0, r: 3.0, kind: 'blossom' },
      { s: S - 44, lat: 31, h: 8.4, r: 3.4, kind: 'round' },
      { s: S + 8, lat: 30, h: 8.2, r: 3.4, kind: 'round' },
    ],
    // string-light poles: a canopy over the bench, lines crossing high above the path
    poles: [
      { id: 'a', s: S - 13, lat: L + 3.5, h: 5.6 },
      { id: 'b', s: S + 13, lat: L + 3.5, h: 5.6 },
      { id: 'c', s: S - 13, lat: -10, h: 6.2 },
      { id: 'd', s: S + 13, lat: -10, h: 6.2 },
      // off to her right-behind, not straight behind her head (the delivery shot looks past her)
      { id: 'e', s: S + 9, lat: L + 6, h: 6.4 },
    ],
    strings: [['a', 'e'], ['e', 'b'], ['a', 'd'], ['b', 'c'], ['a', 'c'], ['b', 'd']],
    lamps: [
      { s: S - 40, lat: 9 }, { s: S - 40, lat: -9 }, { s: S + 40, lat: 9 }, { s: S + 40, lat: -9 },
      { s: S - 78, lat: 10 }, { s: S - 78, lat: -10 }, { s: S + 20, lat: -14 },
    ],
    fountain: { s: S - 52, lat: -6, r: 3.4 },
    cafe: { s: S + 2, lat: -16, halfA: 11, halfB: 6.5 }, // lat = inner face (street side)
    tables: [
      { s: S - 6, lat: -12.2 }, { s: S + 1, lat: -12.6 }, { s: S + 8, lat: -12.0 }, { s: S + 14, lat: -12.8 },
    ],
    planters: [
      { s: S - 4, lat: L + 2.2, w: 3.2 }, { s: S + 4.5, lat: L + 2.2, w: 3.0 },
      { s: S - 50, lat: 12, w: 4 }, { s: S + 45, lat: 12, w: 4 },
    ],
    bench: { s: S, lat: L },
    updraft: { s: S - 50, lat: 0, radius: 9, top: 22, strength: 0.6 },
  };
  return items;
}

// ------------------------------------------------------- apartment details
// The open window: reveal, sill and a potted plant, casement panes swung
// open, curtains breathing in the breeze, and a warm little room behind.
// Leaves x in [-0.8, 0.8], z in [0.3, 1.6] clear for the thrower (story).
//
// With a facade builder F the walls and woodwork use its plaster and painted-wood
// surfaces (shaders/facade.js, styles 5 and 6); without one they go into P.
const PLASTER = 5, PAINT = 6;

/** Switch F to an indoor surface; `lift` is the share of the room's own light on it. */
function indoor(F, style, lift = 0) {
  F.f = [0, 0, 1, 1];
  F.w = [31, lift, 0, style];
}

/**
 * A moulding round a rectangle on a plane, mitred at the corners. O: a corner of the
 * plane; U, V, N: its axes (N toward the viewer). prof: [outset from the rectangle,
 * height off the plane]; negative outsets run inside it. sides: which of l, r, t, b.
 */
function frameOn(G, O, U, V, N, u0, u1, v0, v1, prof, sides = 'lrtb') {
  const at = (u, v, h) => [O[0] + U[0] * u + V[0] * v + N[0] * h, O[1] + U[1] * u + V[1] * v + N[1] * h, O[2] + U[2] * u + V[2] * v + N[2] * h];
  const dir = (du, dv, h) => [U[0] * du + V[0] * dv + N[0] * h, U[1] * du + V[1] * dv + N[1] * h, U[2] * du + V[2] * dv + N[2] * h];
  const hasB = sides.includes('b');
  const way = prof[prof.length - 1][0] >= prof[0][0] ? 1 : -1; // a profile may run outward or inward
  for (let i = 0; i < prof.length - 1; i++) {
    const [a, h] = prof[i], [c, k] = prof[i + 1];
    const o = (h - k) * way, up = (c - a) * way; // the step's normal in (outset, height)
    const b0 = hasB ? v0 - a : v0, b1 = hasB ? v0 - c : v0;
    if (sides.includes('l')) G.quad(at(u0 - a, b0, h), at(u0 - a, v1 + a, h), at(u0 - c, v1 + c, k), at(u0 - c, b1, k), dir(-o, 0, up));
    if (sides.includes('r')) G.quad(at(u1 + a, b0, h), at(u1 + a, v1 + a, h), at(u1 + c, v1 + c, k), at(u1 + c, b1, k), dir(o, 0, up));
    if (sides.includes('t')) G.quad(at(u0 - a, v1 + a, h), at(u1 + a, v1 + a, h), at(u1 + c, v1 + c, k), at(u0 - c, v1 + c, k), dir(0, o, up));
    if (hasB) G.quad(at(u0 - a, v0 - a, h), at(u1 + a, v0 - a, h), at(u1 + c, v0 - c, k), at(u0 - c, v0 - c, k), dir(0, -o, up));
  }
}

/** A turned shape: prof = [radius, y] from the bottom up, soft normals round it. */
function lathe(G, x, y, z, prof, seg = 22) {
  for (let i = 0; i < prof.length - 1; i++) {
    const [r0, y0] = prof[i], [r1, y1] = prof[i + 1];
    let nr = y1 - y0, ny = r0 - r1;
    const l = Math.hypot(nr, ny) || 1; nr /= l; ny /= l;
    for (let j = 0; j < seg; j++) {
      const a0 = (j / seg) * Math.PI * 2, a1 = ((j + 1) / seg) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const A = [x + c0 * r0, y + y0, z + s0 * r0], B = [x + c1 * r0, y + y0, z + s1 * r0];
      const C = [x + c1 * r1, y + y1, z + s1 * r1], D = [x + c0 * r1, y + y1, z + s0 * r1];
      const n0 = [c0 * nr, ny, s0 * nr], n1 = [c1 * nr, ny, s1 * nr];
      G.triN(A, B, C, n0, n1, n1);
      G.triN(A, C, D, n0, n1, n0);
    }
  }
}

export function buildApartmentDetails(P, C, F = P) {
  const x0 = APT.holeX0, x1 = APT.holeX1, y0 = APT.holeY0, y1 = APT.holeY1;
  const fl = APT.roomFloor;
  const white = _lin(0xd9d1c2), whiteDim = _shade(white, 0.86);
  const warm = (hex, k) => _shade(_lin(hex), k);
  const D = 0.34;
  const H = y1 - y0, X = [1, 0, 0], Y = [0, 1, 0], Zi = [0, 0, 1];

  // ---- the reveal: panelled linings, painted with the rest of the woodwork
  indoor(F, PAINT, 0.03);
  F.color(whiteDim);
  F.quad([x0, y1, 0], [x0, y1, D], [x1, y1, D], [x1, y1, 0], [0, -1, 0]);
  F.quad([x0, y0, 0], [x0, y0, D], [x0, y1, D], [x0, y1, 0], [1, 0, 0]);
  F.quad([x1, y0, 0], [x1, y1, 0], [x1, y1, D], [x1, y0, D], [-1, 0, 0]);
  const FIELD = [[0.004, 0.0005], [-0.003, 0.007], [-0.01, 0.009], [-0.017, 0.007], [-0.022, 0.002], [-0.032, 0.0025], [-0.038, 0.0006]];
  frameOn(F, [x0, y0, 0], Zi, Y, [1, 0, 0], 0.155, D - 0.04, 0.1, H - 0.07, FIELD);
  frameOn(F, [x1, y0, 0], Zi, Y, [-1, 0, 0], 0.155, D - 0.04, 0.1, H - 0.07, FIELD);
  frameOn(F, [x0, y1, 0], X, Zi, [0, -1, 0], 0.08, x1 - x0 - 0.08, 0.155, D - 0.04, FIELD);
  // the architrave round it in the room: a bead, a flat, an ogee and a back band
  F.color(white);
  indoor(F, PAINT, 0.1);
  const OGEE = [[-0.004, -0.01], [-0.004, 0.012], [0.004, 0.019], [0.014, 0.019], [0.02, 0.011], [0.066, 0.013], [0.074, 0.02], [0.084, 0.024], [0.094, 0.033], [0.104, 0.036], [0.104, 0.043], [0.126, 0.043], [0.13, 0.038], [0.13, 0]];
  frameOn(F, [0, 0, D], X, Y, Zi, x0, x1, y0 + 0.02, y1, OGEE, 'lrt');
  // the window board: a deep shelf with a rounded nose, an apron under it
  F.color(_shade(white, 1.02));
  F.quad([x0, y0 + 0.012, 0], [x1, y0 + 0.012, 0], [x1, y0 + 0.012, D], [x0, y0 + 0.012, D], [0, 1, 0]);
  {
    const nose = [[D - 0.01, 0.012], [D + 0.07, 0.012], [D + 0.082, 0.008], [D + 0.088, -0.002], [D + 0.082, -0.014], [D + 0.07, -0.018], [D, -0.018]];
    const w0 = x0 - 0.17, w1 = x1 + 0.17;
    for (let i = 0; i < nose.length - 1; i++) {
      const [za, ya] = nose[i], [zb, yb] = nose[i + 1];
      F.quad([w0, y0 + ya, za], [w1, y0 + ya, za], [w1, y0 + yb, zb], [w0, y0 + yb, zb], [0, zb - za, ya - yb]);
    }
    for (const s of [-1, 1]) F.abox(s < 0 ? w0 + 0.001 : w1 - 0.001, y0 - 0.003, D + 0.04, 0.0015, 0.014, 0.04);
    F.color(whiteDim);
    F.abox(0, y0 - 0.07, D + 0.012, (x1 - x0) / 2 + 0.12, 0.052, 0.012);
  }
  // stone sill outside, with a drip nose
  indoor(F, PLASTER, 0);
  F.color(_lin(0xb7ab99));
  F.abox(0, y0 - 0.05, -0.04, (x1 - x0) / 2 + 0.16, 0.06, 0.3);
  F.abox(0, y0 - 0.018, -0.35, (x1 - x0) / 2 + 0.17, 0.018, 0.014);

  // ---- the window: a box frame, rebated, with a bead against the lining
  indoor(F, PAINT, 0.02);
  F.color(white);
  F.abox(0, y1 - 0.035, 0.055, (x1 - x0) / 2, 0.035, 0.05);
  F.abox(x0 + 0.035, (y0 + y1) / 2, 0.055, 0.035, H / 2, 0.05);
  F.abox(x1 - 0.035, (y0 + y1) / 2, 0.055, 0.035, H / 2, 0.05);
  frameOn(F, [0, 0, 0.105], X, Y, Zi, x0, x1, y0, y1, [[-0.07, -0.02], [-0.07, 0], [-0.052, 0.004], [-0.044, 0.016], [-0.03, 0.02], [-0.018, 0.016], [-0.012, 0.03], [0, 0.034]], 'lrt');
  F.color(whiteDim);
  F.abox(0, y0 + 0.022, 0.055, (x1 - x0) / 2, 0.012, 0.05);
  // ---- the casements, swung open outward: moulded stiles and rails, two glazing
  // bars, clean glass (nothing drawn), iron hinges and a stay
  const pw = (x1 - x0) / 2 - 0.04;
  for (const s of [-1, 1]) {
    const hx = s < 0 ? x0 + 0.04 : x1 - 0.04;
    const ang = (112 * Math.PI) / 180;
    // closed, a pane points from its hinge toward the centre; open, it swings out (-z)
    const ex = (s < 0 ? 1 : -1) * Math.cos(ang), ez = -Math.sin(ang);
    const E = [ex, 0, ez], n = [-ez, 0, ex], v0 = y0 + 0.035, v1 = y1 - 0.045, h = v1 - v0;
    const bar = (u, v, hu, hv, t) => F.obox([hx + ex * u, v, ez * u], [ex * hu, 0, ez * hu], [0, hv, 0], [n[0] * t, 0, n[2] * t]);
    indoor(F, PAINT, 0.02);
    F.color(white);
    bar(pw / 2, v1 - 0.03, pw / 2, 0.03, 0.021);
    bar(pw / 2, v0 + 0.04, pw / 2, 0.04, 0.021);
    bar(0.027, (v0 + v1) / 2, 0.027, h / 2, 0.021);
    bar(pw - 0.027, (v0 + v1) / 2, 0.027, h / 2, 0.021);
    for (const k of [1, 2]) bar(pw / 2, v0 + 0.08 + (h - 0.14) * k / 3, pw / 2 - 0.05, 0.011, 0.014);
    for (const f of [-1, 1]) { // a bevel round each light, both faces
      const N = [n[0] * f, 0, n[2] * f], O = [hx + N[0] * 0.006, v0, N[2] * 0.006];
      for (let k = 0; k < 3; k++) {
        const a = 0.08 + (h - 0.14) * k / 3 + (k ? 0.011 : 0), c = 0.08 + (h - 0.14) * (k + 1) / 3 - (k < 2 ? 0.011 : 0);
        frameOn(F, O, E, Y, N, 0.054, pw - 0.054, a, c, [[0, 0.015], [-0.004, 0.013], [-0.012, 0.003], [-0.012, -0.006]]);
      }
    }
    P.color(_lin(0x4a4238)).emit(null);
    for (const v of [v0 + 0.16, v1 - 0.16]) P.cyl(hx, v - 0.035, 0.004, 0.009, 0.009, 0.07, 8);
    P.beam([hx + ex * 0.12, v0 + 0.02, ez * 0.12], [hx + (s < 0 ? 0.1 : -0.1), y0 + 0.04, 0.02], 0.004);
  }
  // the sill's pots: a geranium in flower, a small herb on the other side
  buildSillPlants(P, F);

  // curtains: two pleated cream panels hung from a rod inside the room, drawn
  // well back beside the opening (the title and launch cameras stand just inside)
  buildCurtains(P, C);

  // the room: inward-facing box, gently self-lit so it reads warm from outside. The
  // plaster's light is baked into its vertices: brightest round the opening, where the
  // evening bounces off the linings, the board and the floor, dim in the corners.
  const RX = 2.35, RZ0 = D, RZ1 = 4.6, RH = 2.95;
  const room = (hex, k = 0.32) => { P.color(_lin(hex)).emit(_shade(_lin(hex), k), 0); };
  room(0x9a6440, 0.22); // floor boards
  P.quad([-RX, fl, RZ0], [-RX, fl, RZ1], [RX, fl, RZ1], [RX, fl, RZ0], [0, 1, 0]);
  const plaster = (rgb, lift, O, U, V, N, uMax, vMax, cell, light, skip = null) => {
    indoor(F, PLASTER, lift);
    const nu = Math.max(1, Math.round(uMax / cell)), nv = Math.max(1, Math.round(vMax / cell));
    const at = (u, v) => [O[0] + U[0] * u + V[0] * v, O[1] + U[1] * u + V[1] * v, O[2] + U[2] * u + V[2] * v];
    const corner = (q) => { F.color(_shade(rgb, light(q[0], q[1], q[2]))); F.v(q[0], q[1], q[2], N[0], N[1], N[2]); };
    for (let i = 0; i < nu; i++) {
      for (let j = 0; j < nv; j++) {
        const a = at(uMax * i / nu, vMax * j / nv), b2 = at(uMax * (i + 1) / nu, vMax * j / nv);
        const c = at(uMax * (i + 1) / nu, vMax * (j + 1) / nv), d = at(uMax * i / nu, vMax * (j + 1) / nv);
        if (skip && skip((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)) continue;
        // wind to face N
        const cr = [(U[1] * V[2] - U[2] * V[1]), (U[2] * V[0] - U[0] * V[2]), (U[0] * V[1] - U[1] * V[0])];
        const flip = cr[0] * N[0] + cr[1] * N[1] + cr[2] * N[2] < 0;
        for (const q of flip ? [a, c, b2, a, d, c] : [a, b2, c, a, c, d]) corner(q);
      }
    }
  };
  const near = (d, k) => Math.exp(-Math.max(0, d) / k);
  const cornerAO = (x, y, z) => {
    const d = [y - fl, fl + RH - y, RX - Math.abs(x), z - RZ0, RZ1 - z].sort((p, q) => p - q)[1]; // the second nearest face
    return 0.62 + 0.38 * Math.min(1, Math.max(0, d) / 0.55);
  };
  const toOpening = (x, y) => Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, y0 - y, y - y1));
  const wallC = _lin(0xcdb99d);
  plaster(_lin(0xd3c8b6), 0.26, [-RX, fl + RH, RZ0], X, Zi, [0, -1, 0], 2 * RX, RZ1 - RZ0, 0.47, (x, y, z) => cornerAO(x, y, z) * (0.8 + 0.5 * near(z - RZ0, 1.2)));
  plaster(wallC, 0.3, [-RX, fl, RZ1], X, Y, [0, 0, -1], 2 * RX, RH, 0.47, cornerAO);
  plaster(wallC, 0.24, [-RX, fl, RZ0], Zi, Y, X, RZ1 - RZ0, RH, 0.47, (x, y, z) => cornerAO(x, y, z) * (0.85 + 0.4 * near(z - RZ0, 1.4)));
  plaster(wallC, 0.24, [RX, fl, RZ0], Zi, Y, [-1, 0, 0], RZ1 - RZ0, RH, 0.47, (x, y, z) => cornerAO(x, y, z) * (0.85 + 0.4 * near(z - RZ0, 1.4)));
  // inside of the front wall, in four pieces round the opening
  const front = (x, y, z) => cornerAO(x, y, RZ0 + 0.5) * (0.66 + 0.5 * near(toOpening(x, y), 0.45) - 0.34 * near(toOpening(x, y) - 0.13, 0.035));
  const strip = (xa, xb, ya, yb) => plaster(wallC, 0.16, [xa, ya, RZ0], X, Y, Zi, xb - xa, yb - ya, 0.12, front);
  strip(-RX, x0, y0, y1); strip(x1, RX, y0, y1);
  strip(-RX, RX, fl, y0); strip(-RX, RX, y1, fl + RH);
  // skirting board and a picture rail
  indoor(F, PAINT, 0.12);
  F.color(whiteDim);
  F.abox(0, fl + 0.09, RZ0 + 0.01, RX, 0.09, 0.012);
  // rug
  room(0xc98a8a, 0.25);
  P.quad([-1.1, fl + 0.01, 1.4], [-1.1, fl + 0.01, 3.4], [1.1, fl + 0.01, 3.4], [1.1, fl + 0.01, 1.4], [0, 1, 0]);
  // bookshelf on the left wall
  room(0x5a3a2a, 0.15);
  P.abox(-RX + 0.18, fl + 1.05, 2.6, 0.18, 1.05, 0.9);
  const books = [0xc85a5a, 0x3f6b8a, 0xe2b04a, 0x6a8a5a, 0xf2ede4, 0x8a5a8a];
  for (let shelf = 0; shelf < 4; shelf++) {
    for (let k = 0; k < 7; k++) {
      room(books[(shelf * 3 + k) % books.length], 0.2);
      const h = 0.22 + ((shelf + k) % 3) * 0.04;
      P.abox(-RX + 0.36, fl + 0.12 + shelf * 0.5 + h / 2, 1.85 + k * 0.2, 0.02, h / 2, 0.08);
    }
  }
  // desk under the right wall with the drafts of the letter (set back, clear of the curtain's billow)
  const dz = ROOM_FURNITURE.desk.z;
  room(0x7a5236, 0.2);
  P.abox(1.75, fl + 0.74, dz, 0.55, 0.03, 0.45);
  for (const [lx, lz] of [[1.25, -0.4], [2.2, -0.4], [1.25, 0.4], [2.2, 0.4]]) P.abox(lx, fl + 0.36, dz + lz, 0.03, 0.36, 0.03);
  room(0xfaf6ee, 0.35);
  P.abox(1.6, fl + 0.775, dz - 0.05, 0.15, 0.004, 0.2);
  P.abox(1.85, fl + 0.78, dz + 0.1, 0.14, 0.004, 0.19);
  for (let k = 0; k < 4; k++) P.blob(1.0 + k * 0.32, fl + 0.07, 1.9 + (k % 2) * 0.3, 0.07, 0.06, 0.07, 0, 0.4, 70 + k);
  // desk lamp, glowing
  room(0x2f2c2c, 0.05);
  P.cyl(2.05, fl + 0.77, dz + 0.25, 0.08, 0.02, 0.35, 5);
  P.color(_lin(0xffe0b0)).emit(warm(0xffb060, 2.2), 0);
  P.cyl(2.05, fl + 1.08, dz + 0.25, 0.16, 0.08, 0.16, 8);
  // floor lamp in the back corner
  room(0x2f2c2c, 0.05);
  P.cyl(1.8, fl, 4.1, 0.15, 0.03, 1.55, 6);
  P.color(_lin(0xfff0d8)).emit(warm(0xffb466, 2.6), 0);
  P.cyl(1.8, fl + 1.5, 4.1, 0.32, 0.2, 0.36, 10);
  // pictures on the back wall
  for (const [px2, py, w, h, hex] of [[-0.9, 1.75, 0.35, 0.45, 0x3f6b8a], [-0.3, 1.9, 0.25, 0.3, 0xc8574a], [0.5, 1.7, 0.5, 0.35, 0xe2b04a]]) {
    room(0x3a2a22, 0.1); P.abox(px2, fl + py, RZ1 - 0.03, w / 2 + 0.04, h / 2 + 0.04, 0.02);
    room(hex, 0.3); P.abox(px2, fl + py, RZ1 - 0.06, w / 2, h / 2, 0.01);
  }
  // fairy lights along the top of the back wall (always on)
  for (let k = 0; k <= 16; k++) {
    const t = k / 16;
    const bx2 = -RX + 0.2 + t * (2 * RX - 0.4);
    const by = fl + RH - 0.18 - Math.sin(t * Math.PI * 3) ** 2 * 0.18;
    P.color(_lin(0xfff0c0)).emit(warm(0xffc070, 2.0), 0);
    P.blob(bx2, by, RZ1 - 0.08, 0.035, 0.045, 0.035, 0, 0, 80 + k);
  }
  // a big leafy plant in the left front corner (behind the curtain's reach, clear of the shelf)
  buildCornerPlant(P);
  P.emit(null);
}

// ------------------------------------------------------------------ curtains
// The room's furniture near the window that the curtains must keep clear of
// (world metres; the room sits at the origin, y above the room floor).
export const ROOM_FURNITURE = {
  desk: { x0: 1.2, x1: 2.3, z: 1.7, halfZ: 0.45, y1: 1.25 },  // top, lamp included
  plant: { x: -1.9, z: 1.35, reach: 0.5, y1: 1.7 },           // pot and leaves
};

// Two pleated panels hung from a rod inside the room, beside the opening. They
// sway with the cloth shader (materials.js): a vertex moves by
//   n * k * w * (0.18 + 0.4 wind) + breezeDir * k * wind * 0.45 + up * k * (0.12 wind - 0.04)
// with k its aSway, w in [-0.6 + 0.5 wind, 1.1 + 0.5 wind], wind in [0, 1.5]. The
// normals face the room (+z), so the sway billows them inward; the hem's k is
// small enough that even the strongest gust keeps them off the front wall, the
// opening's reveal, the thrower and the furniture (tests/world/curtains.test.js).
export const CURTAIN = {
  z: 0.6,          // the panels' mean plane (the inside of the front wall is z = 0.34)
  inner: 0.19,     // m from the opening's side to a panel's inner edge
  width: 0.62,     // m across a panel
  pleats: 9,       // folds across a panel (the edges sit on crests)
  depth: 0.036,    // m pleat amplitude at the heading (softer toward the hem)
  sway: 0.13,      // aSway at the hem (0 at the rod)
  hem: 0.04,       // m above the floor
  rodAbove: 0.2,   // rod height above the opening's head
  cols: 72, rows: 16,
};

/** The two panels' x ranges [outer, inner] (left panel first). */
export function curtainPanels() {
  const C = CURTAIN;
  const l1 = APT.holeX0 - C.inner, r0 = APT.holeX1 + C.inner;
  return [{ side: -1, x0: l1 - C.width, x1: l1 }, { side: 1, x0: r0, x1: r0 + C.width }];
}

function buildCurtains(P, G) {
  const K = CURTAIN;
  const fl = APT.roomFloor;
  const rodY = APT.holeY1 + K.rodAbove;
  const top = rodY - 0.028, bot = fl + K.hem;
  // washed linen, unbleached; the cloth material lets the daylight behind it through
  const cream = _lin(0xe3d9c6), band = _lin(0xd6c8b0), head = _lin(0xd9ccb6);
  const NX = K.cols, NY = K.rows;
  const P0 = new Float64Array((NX + 1) * (NY + 1) * 3);
  const N0 = new Float64Array((NX + 1) * (NY + 1) * 3);
  const S0 = new Float64Array((NX + 1) * (NY + 1));
  const C0 = new Float64Array((NX + 1) * (NY + 1) * 3);
  // rows: a short gathered heading, then even drops to the hem
  const rowV = (j) => (j === 0 ? 0 : 0.06 + (1 - 0.06) * ((j - 1) / (NY - 1)));
  for (const pn of curtainPanels()) {
    const w = pn.x1 - pn.x0;
    G.s = [0, pn.side * 1.7];
    for (let j = 0; j <= NY; j++) {
      const v = rowV(j);
      const y = top - (top - bot) * v;
      const A = K.depth * (1 - 0.3 * v);
      // the hem flares a touch outward (away from the opening)
      const flare = 0.03 * v * v;
      for (let i = 0; i <= NX; i++) {
        const u = i / NX;
        // even at the heading, then each fold falls its own way: deeper, shallower, wandering
        const wob = v * (0.9 * Math.sin(u * 9.1 + pn.side + v * 1.7) + 0.5 * Math.sin(u * 17.3 + v * 2.9)) * u * (1 - u) * 3;
        const ph = 2 * Math.PI * K.pleats * u + wob;
        const own = 1 - 0.45 * v * (0.5 + 0.5 * Math.sin(u * 13 + pn.side * 2 + 1));
        const x = pn.x0 + w * u + (pn.side < 0 ? -1 : 1) * flare * (pn.side < 0 ? 1 - u : u);
        const z = K.z + A * own * Math.cos(ph);
        const dzdx = (-A * own * 2 * Math.PI * K.pleats * Math.sin(ph)) / w;
        let nx = -dzdx * 0.34, nz = 1; // a soft tilt: shades the folds without throwing them sideways
        const nl = Math.hypot(nx, nz); nx /= nl; nz /= nl;
        const q = j * (NX + 1) + i;
        P0[q * 3] = x; P0[q * 3 + 1] = y; P0[q * 3 + 2] = z;
        N0[q * 3] = nx; N0[q * 3 + 1] = 0; N0[q * 3 + 2] = nz;
        S0[q] = K.sway * Math.pow(v, 1.3);
        // folds: the valleys a little darker; a border band on the inner edge, a hem band, the heading
        const inner = pn.side < 0 ? 1 - u : u;
        const base = j === 0 ? head : inner < 0.03 || v > 0.95 ? band : cream;
        const k = 0.6 + 0.4 * (0.5 + 0.5 * Math.cos(ph)); // less light reaches into a fold
        C0[q * 3] = base[0] * k; C0[q * 3 + 1] = base[1] * k; C0[q * 3 + 2] = base[2] * k;
      }
    }
    const vert = (q) => {
      G.color([C0[q * 3], C0[q * 3 + 1], C0[q * 3 + 2]]);
      G.v(P0[q * 3], P0[q * 3 + 1], P0[q * 3 + 2], N0[q * 3], N0[q * 3 + 1], N0[q * 3 + 2], 0, 0, S0[q]);
    };
    for (let j = 0; j < NY; j++) {
      for (let i = 0; i < NX; i++) {
        const a = j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
        // wound to face the room (+z): a (top left), c (below), d, then a, d, b
        vert(a); vert(c); vert(d);
        vert(a); vert(d); vert(b);
      }
    }
  }
  G.s = [0, 0];

  // rod, brackets, finials and a ring at every pleat crest
  P.color(_lin(0x6e5238)).emit(null);
  const L = curtainPanels();
  const rx0 = L[0].x0 - 0.1, rx1 = L[1].x1 + 0.1;
  P.beam([rx0, rodY, K.z], [rx1, rodY, K.z], 0.014);
  for (const x of [rx0 + 0.05, rx1 - 0.05, 0]) {
    P.abox(x, rodY, (0.34 + K.z) / 2, 0.012, 0.012, (K.z - 0.34) / 2);
    P.abox(x, rodY, 0.36, 0.03, 0.04, 0.012); // wall plate
  }
  P.color(_lin(0x8a6a48));
  P.blob(rx0 - 0.03, rodY, K.z, 0.035, 0.035, 0.035, 1, 0, 101, null, true);
  P.blob(rx1 + 0.03, rodY, K.z, 0.035, 0.035, 0.035, 1, 0, 102, null, true);
  P.color(_lin(0x7a5c40));
  for (const pn of L) {
    for (let k = 0; k <= K.pleats * 2; k++) {
      const u = k / (K.pleats * 2);
      if (k % 2) continue; // crests only
      P.cyl(pn.x0 + (pn.x1 - pn.x0) * u, rodY - 0.022, K.z, 0.022, 0.022, 0.044, 6);
    }
  }
}

// ------------------------------------------------------------- window plants
// The sill's pots stand out on the sill (z < 0, in front of the facade), clear
// of the jambs, the swung-open casements and the thrower (tests/world/curtains.test.js).
export const SILL_POTS = {
  geranium: { dx: -0.27, z: -0.19, pot: 0.13, h: 0.24, r: 0.155 },  // from the right side of the opening
  herb: { dx: 0.24, z: -0.15, pot: 0.085, h: 0.17, r: 0.11 },      // from the left side
};
const GERANIUM = [0xe8505a, 0xf06a6e, 0xd8404e].map(_lin);
const GERANIUM_LEAVES = [0x4f7a3c, 0x5e8a44, 0x6c9448, 0x456e36].map(_lin);

/** A geranium umbel: a stalk up to a dome of small five-petal flowers. */
function umbel(P, base, top, rad, seed) {
  P.color(_shade(GERANIUM_LEAVES[0], 0.9));
  stem(P, base, top, 0.008, [1, 0.2, 0.3]);
  for (let k = 0; k < 9; k++) {
    const a = k * 2.399 + seed, rr = k === 0 ? 0 : rad * (0.45 + 0.55 * ((k * 37 + seed * 11) % 7) / 6);
    const up = [Math.cos(a) * rr / rad * 0.7, 1, Math.sin(a) * rr / rad * 0.7];
    const l = Math.hypot(up[0], up[1], up[2]); up[0] /= l; up[1] /= l; up[2] /= l;
    const c = [top[0] + Math.cos(a) * rr, top[1] + (rad - rr) * 0.5, top[2] + Math.sin(a) * rr];
    flower(P, c, up, rad * 0.42, GERANIUM[k % 3], _lin(0xf6e6b0), a);
  }
}

/** The two pots on the window sill (props builder). */
export function buildSillPlants(P, F = P) {
  const y0 = APT.holeY0 + 0.01;
  P.emit(null);
  // a thrown terracotta pot: a foot, a swelling body, a heavy rolled rim, damp soil inside
  const terracotta = (x, z, r, h, rgb, soilK) => {
    indoor(F, PLASTER, 0);
    const k = r / 0.13, foot = r * 0.66;
    F.color(_shade(rgb, 0.86));
    lathe(F, x, y0, z, [[r * 0.9, 0], [r * 0.97, 0.014 * k], [r * 0.93, 0.016 * k], [foot, 0.008 * k]]); // saucer
    F.color(rgb);
    lathe(F, x, y0, z, [[foot, 0.006], [foot * 1.1, h * 0.25], [r * 0.83, h * 0.55], [r * 0.9, h * 0.74], [r * 0.9, h * 0.76]]);
    F.color(_shade(rgb, 1.1));
    lathe(F, x, y0, z, [[r * 0.9, h * 0.75], [r * 0.985, h * 0.76], [r, h * 0.79], [r, h * 0.96], [r * 0.98, h * 0.99], [r * 0.93, h], [r * 0.88, h * 0.98], [r * 0.86, h * 0.88]]);
    F.color(_shade(_lin(0x3a2c20), soilK));
    lathe(F, x, y0, z, [[r * 0.87, h * 0.89], [r * 0.4, h * 0.92], [0.001, h * 0.9]], 14);
  };
  const G = SILL_POTS.geranium, gx = APT.holeX1 + G.dx;
  terracotta(gx, G.z, G.pot, G.h, _lin(0xa8684a), 1);
  // round leaves, each on its own stalk, in a loose dome: small and pale at the top, broad below
  const yS = y0 + G.h * 0.9;
  P.swayK = 0.012;
  for (let i = 0; i < 30; i++) {
    const f = (i + 0.5) / 30, a = i * 2.39996 + 0.4, j = ((i * 37) % 11) / 10 - 0.5;
    const rr = G.r * (0.12 + 0.62 * Math.sqrt(f)) * (1 + 0.16 * j), ca = Math.cos(a), sa = Math.sin(a);
    const c = [gx + ca * rr, yS + 0.05 + 0.115 * (1 - f * f) + 0.035 * j, G.z + sa * rr];
    const lean = 0.25 + 0.85 * f, l = Math.hypot(lean, 1, j * 0.6);
    const up = [(ca * lean - sa * j * 0.6) / l, 1 / l, (sa * lean + ca * j * 0.6) / l];
    P.color(_shade(GERANIUM_LEAVES[0], 0.5));
    stem(P, [gx + ca * 0.012, yS, G.z + sa * 0.012], c, 0.0035, [sa, 0.3, -ca]);
    roundLeaf(P, c, up, 0.03 + 0.014 * f + 0.008 * j, _shade(GERANIUM_LEAVES[i % 4], 0.62 + 0.3 * (1 - f) + 0.12 * j), a + 3.1);
  }
  P.swayK = 0;
  const top = y0 + G.h;
  for (const [ox, oz, oy, k] of [[-0.05, -0.03, 0.26, 1], [0.06, 0.02, 0.3, 2], [0.0, 0.07, 0.23, 3], [0.07, -0.06, 0.21, 4], [-0.07, 0.05, 0.19, 5]]) {
    umbel(P, [gx + ox * 0.3, top + 0.06, G.z + oz * 0.3], [gx + ox, top + oy, G.z + oz], 0.045, k);
  }
  const Hb = SILL_POTS.herb;
  terracotta(APT.holeX0 + Hb.dx, Hb.z, Hb.pot, Hb.h, _lin(0x9c8c78), 0.8);
  plant(P, APT.holeX0 + Hb.dx, y0 + Hb.h * 0.88, Hb.z, { r: Hb.r, h: 0.2, shape: 'spiky', blooms: null, seed: 61, sway: 0.03 });
}

/** The big leafy plant in the room's left front corner (props builder, gently self-lit like the room). */
export function buildCornerPlant(P) {
  const pl = ROOM_FURNITURE.plant, fl = APT.roomFloor;
  P.emit(_shade(_lin(0xffe2c0), 0.1), 0);
  pottedPlant(P, pl.x, fl, pl.z, { r: 0.24, h: 0.46, col: _lin(0xb4643c) },
    { r: 0.28, h: 0.75, shape: 'spiky', blooms: null, seed: 90, sway: 0 });
  P.emit(null);
}
