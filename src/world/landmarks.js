// The two hand-made places: the apartment with the open window at s=0, and her
// plaza at s=HER_DISTANCE. The layout functions are pure (node-safe); the
// mesh builders at the bottom add geometry to the world's builders.
import { Vector3 } from 'three';
import { HER_DISTANCE, LAUNCH_HEIGHT } from '../core/config.js';
import { pathFrame } from '../core/path.js';
import { STYLE } from './districts.js';
import { lin as _lin, shade as _shade } from './builder.js';

// Window rectangle inside a facade cell starts this far up the floor (shared with the shader).
export const WIN_Y0 = 0.22;

// ---------------------------------------------------------------- apartment
// The block faces down the avenue (-Z); its front wall is the plane z=0 and it
// runs back to z=DEPTH. The open window is one cell of the facade grid, so the
// opening lines up exactly with the window pattern around it.
export const APT = {
  bay: 2.4, bays: 9, floorH: 3.1, floors: 10, winW: 0.62, winH: 0.62,
  openBay: 4, openFloor: 8, depth: 14, color: 0xf0d2b4, style: STYLE.PUNCHED, seed: 77,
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
export function buildApartmentDetails(P, C) {
  const x0 = APT.holeX0, x1 = APT.holeX1, y0 = APT.holeY0, y1 = APT.holeY1;
  const fl = APT.roomFloor;
  const wallC = _lin(APT.color);
  const white = _lin(0xf6f0e6);
  const warm = (hex, k) => _shade(_lin(hex), k);

  // reveal (wall thickness around the opening)
  P.color(_shade(wallC, 0.85));
  const D = 0.34;
  P.quad([x0, y0, 0], [x1, y0, 0], [x1, y0, D], [x0, y0, D], [0, 1, 0]);
  P.quad([x0, y1, 0], [x0, y1, D], [x1, y1, D], [x1, y1, 0], [0, -1, 0]);
  P.quad([x0, y0, 0], [x0, y0, D], [x0, y1, D], [x0, y1, 0], [1, 0, 0]);
  P.quad([x1, y0, 0], [x1, y1, 0], [x1, y1, D], [x1, y0, D], [-1, 0, 0]);
  // stone sill
  P.color(_lin(0xe9e0d0));
  P.abox(0, y0 - 0.05, -0.04, (x1 - x0) / 2 + 0.16, 0.06, 0.3);
  // window frame
  P.color(white);
  P.abox(0, y1 - 0.04, 0.05, (x1 - x0) / 2, 0.05, 0.05);
  P.abox(x0 + 0.04, (y0 + y1) / 2, 0.05, 0.05, (y1 - y0) / 2, 0.05);
  P.abox(x1 - 0.04, (y0 + y1) / 2, 0.05, 0.05, (y1 - y0) / 2, 0.05);
  // casement panes, swung open outward
  const pw = (x1 - x0) / 2 - 0.04;
  for (const s of [-1, 1]) {
    const hx = s < 0 ? x0 + 0.04 : x1 - 0.04;
    const ang = (112 * Math.PI) / 180;
    // closed, a pane points from its hinge toward the centre; open, it swings out (-z)
    const ex = (s < 0 ? 1 : -1) * Math.cos(ang), ez = -Math.sin(ang);
    const mid = [hx + ex * pw / 2, (y0 + y1) / 2, ez * pw / 2];
    P.color(white);
    const H = (y1 - y0) / 2 - 0.02;
    const X = [ex * pw / 2, 0, ez * pw / 2], Y = [0, H, 0], Z = [-ez * 0.025, 0, ex * 0.025];
    // frame bars
    P.obox([mid[0], y1 - 0.06, mid[2]], X, [0, 0.04, 0], Z);
    P.obox([mid[0], y0 + 0.06, mid[2]], X, [0, 0.04, 0], Z);
    P.obox([hx + ex * 0.03, mid[1], ez * 0.03], [ex * 0.03, 0, ez * 0.03], Y, Z);
    P.obox([hx + ex * (pw - 0.03), mid[1], ez * (pw - 0.03)], [ex * 0.03, 0, ez * 0.03], Y, Z);
    P.obox([mid[0], mid[1] + 0.2, mid[2]], X, [0, 0.02, 0], Z);
    // glass, catching the sky
    P.color(_lin(0x9fb4c4)).emit(_shade(_lin(0xffd8a8), 0.18), 0);
    P.obox(mid, [ex * (pw / 2 - 0.05), 0, ez * (pw / 2 - 0.05)], [0, H - 0.08, 0], [-ez * 0.008, 0, ex * 0.008]);
    P.emit(null);
  }
  // sill plant: terracotta pot, leaves and a few pink flowers
  const px = x1 - 0.24; // to the side, clear of the thrower in the middle
  P.color(_lin(0xb4643c));
  P.cyl(px, y0 + 0.01, -0.08, 0.13, 0.17, 0.26, 8);
  P.color(_lin(0x8a4a2c));
  P.cyl(px, y0 + 0.27, -0.08, 0.18, 0.18, 0.04, 8);
  const leaf = [0x5d7f45, 0x6f8f4a, 0x88a656].map(_lin);
  for (let k = 0; k < 5; k++) {
    const a = k * 1.3;
    P.color(leaf[k % 3]);
    P.blob(px + Math.cos(a) * 0.1, y0 + 0.45 + (k % 2) * 0.12, -0.08 + Math.sin(a) * 0.08, 0.16, 0.12, 0.12, 0, 0.3, 40 + k);
  }
  for (let k = 0; k < 4; k++) {
    P.color(_lin(0xf2a0b4)).emit(_shade(_lin(0xf2a0b4), 0.08), 0);
    P.blob(px + Math.cos(k * 1.7) * 0.13, y0 + 0.62 + (k % 2) * 0.06, -0.08 + Math.sin(k * 1.7) * 0.1, 0.05, 0.04, 0.05, 0, 0.1, 50 + k);
  }
  P.emit(null);
  // a small second pot on the other side
  P.color(_lin(0xc9b49a));
  P.cyl(x0 + 0.22, y0 + 0.01, -0.06, 0.09, 0.11, 0.18, 7);
  P.color(leaf[1]);
  P.blob(x0 + 0.22, y0 + 0.3, -0.06, 0.13, 0.15, 0.13, 0, 0.35, 61);

  // curtains: two cream panels just inside, billowing (cloth sway)
  const cTop = y1 + 0.28, cBot = fl + 0.35;
  C.color(_lin(0xf3dcc6));
  for (const s of [-1, 1]) {
    // drawn well back beside the opening: the title and launch cameras stand just
    // inside, and a panel reaching into the opening read there as a dark diagonal
    const xa = s < 0 ? x0 - 0.62 : x1 + 0.17, xb = s < 0 ? x0 - 0.17 : x1 + 0.62;
    const cols = 5, rows = 8;
    C.s = [0, s * 1.7];
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) {
        const xa2 = xa + (xb - xa) * (i / cols), xb2 = xa + (xb - xa) * ((i + 1) / cols);
        const ya = cTop - (cTop - cBot) * (j / rows), yb = cTop - (cTop - cBot) * ((j + 1) / rows);
        // gathered folds: alternate depth
        const za = 0.42 + (i % 2) * 0.07, zb = 0.42 + ((i + 1) % 2) * 0.07;
        // the edge nearest the opening sways most
        const edge = (x) => 0.4 + 0.6 * (1 - Math.min(1, Math.abs(x - (s < 0 ? xb : xa)) / 0.6));
        const swa = (j / rows) * 1.6, swb = ((j + 1) / rows) * 1.6;
        C.tri([xa2, ya, za], [xb2, ya, zb], [xb2, yb, zb], [0, 0, -1], null, null, null, swa * edge(xa2), swa * edge(xb2), swb * edge(xb2));
        C.tri([xa2, ya, za], [xb2, yb, zb], [xa2, yb, za], [0, 0, -1], null, null, null, swa * edge(xa2), swb * edge(xb2), swb * edge(xa2));
      }
    }
  }
  P.color(_lin(0x8a6a4a));
  P.beam([x0 - 0.7, cTop + 0.03, 0.42], [x1 + 0.7, cTop + 0.03, 0.42], 0.025);

  // the room: inward-facing box, gently self-lit so it reads warm from outside
  const RX = 2.35, RZ0 = D, RZ1 = 4.6, RH = 2.95;
  const room = (hex, k = 0.32) => { P.color(_lin(hex)).emit(_shade(_lin(hex), k), 0); };
  room(0x9a6440, 0.22); // floor boards
  P.quad([-RX, fl, RZ0], [-RX, fl, RZ1], [RX, fl, RZ1], [RX, fl, RZ0], [0, 1, 0]);
  room(0xf2e2c8, 0.3); // ceiling
  P.quad([-RX, fl + RH, RZ0], [RX, fl + RH, RZ0], [RX, fl + RH, RZ1], [-RX, fl + RH, RZ1], [0, -1, 0]);
  room(0xeac7a0); // back wall
  P.quad([-RX, fl, RZ1], [-RX, fl + RH, RZ1], [RX, fl + RH, RZ1], [RX, fl, RZ1], [0, 0, -1]);
  room(0xe3bd96, 0.28); // side walls
  P.quad([-RX, fl, RZ0], [-RX, fl + RH, RZ0], [-RX, fl + RH, RZ1], [-RX, fl, RZ1], [1, 0, 0]);
  P.quad([RX, fl, RZ0], [RX, fl, RZ1], [RX, fl + RH, RZ1], [RX, fl + RH, RZ0], [-1, 0, 0]);
  // inside of the front wall
  P.quad([-RX, fl, RZ0], [RX, fl, RZ0], [RX, y0, RZ0], [-RX, y0, RZ0], [0, 0, 1]);
  P.quad([-RX, y1, RZ0], [RX, y1, RZ0], [RX, fl + RH, RZ0], [-RX, fl + RH, RZ0], [0, 0, 1]);
  P.quad([-RX, y0, RZ0], [x0, y0, RZ0], [x0, y1, RZ0], [-RX, y1, RZ0], [0, 0, 1]);
  P.quad([x1, y0, RZ0], [RX, y0, RZ0], [RX, y1, RZ0], [x1, y1, RZ0], [0, 0, 1]);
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
  // desk under the right wall with the drafts of the letter
  room(0x7a5236, 0.2);
  P.abox(1.75, fl + 0.74, 1.2, 0.55, 0.03, 0.45);
  for (const [lx, lz] of [[1.25, 0.8], [2.2, 0.8], [1.25, 1.6], [2.2, 1.6]]) P.abox(lx, fl + 0.36, lz, 0.03, 0.36, 0.03);
  room(0xfaf6ee, 0.35);
  P.abox(1.6, fl + 0.775, 1.15, 0.15, 0.004, 0.2);
  P.abox(1.85, fl + 0.78, 1.3, 0.14, 0.004, 0.19);
  for (let k = 0; k < 4; k++) P.blob(1.0 + k * 0.32, fl + 0.07, 1.9 + (k % 2) * 0.3, 0.07, 0.06, 0.07, 0, 0.4, 70 + k);
  // desk lamp, glowing
  room(0x2f2c2c, 0.05);
  P.cyl(2.05, fl + 0.77, 1.45, 0.08, 0.02, 0.35, 5);
  P.color(_lin(0xffe0b0)).emit(warm(0xffb060, 2.2), 0);
  P.cyl(2.05, fl + 1.08, 1.45, 0.16, 0.08, 0.16, 8);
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
  // a big plant in the left front corner
  room(0xb4643c, 0.15);
  P.cyl(-1.7, fl, 0.9, 0.22, 0.28, 0.5, 8);
  for (let k = 0; k < 6; k++) {
    room([0x5d7f45, 0x6f8f4a, 0x88a656][k % 3], 0.12);
    P.blob(-1.7 + Math.cos(k) * 0.25, fl + 0.85 + (k % 3) * 0.25, 0.9 + Math.sin(k) * 0.25, 0.3, 0.22, 0.25, 0, 0.3, 90 + k);
  }
  P.emit(null);
}
