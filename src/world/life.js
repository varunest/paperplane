// The moving city, all instanced (one draw call per kind):
//   cars, cyclists and pedestrians (some with a bag or an umbrella, legs that
//   swing) on the street grid's lanes and sidewalks near the view; a slow tram
//   up and down the apartment's avenue; boats drifting on the river; bird flocks
//   circling ahead; pigeons perched on parapets that scatter when the plane
//   passes close; chimney smoke; petals shed by blossom trees and carried by
//   the breeze.
// Per-run randomness (rngFor('run', Date.now())). Chimneys, perches and blossom
// crowns are found through anchors in the built world meshes (builder.js).
// The breeze grid in materials.js is re-centred on the view here every frame.
import {
  InstancedMesh, InstancedBufferAttribute, BufferGeometry, BufferAttribute, Float32BufferAttribute,
  Matrix4, Quaternion, Vector3, Euler, Color, DynamicDrawUsage, Mesh, PlaneGeometry,
} from 'three';
import { rngFor } from '../core/rng.js';
import { CORRIDOR_HALF_WIDTH } from '../core/config.js';
import { pathFrame, pathPoint, projectToPath } from '../core/path.js';
import { Geo, lin, shade } from './builder.js';
import * as Districts from './districts.js';
import * as Grid from './grid.js';
import { buildStreetProp } from './streetProps.js';
import { TRAM_LINE } from './tiles.js';

const CARS = 30, PEDS = 72, CYCLISTS = 10, BOATS = 4, FLOCKS = 4, PER_FLOCK = 9, PIGEONS = 30, PETALS = 280;
const SMOKE_CHIMNEYS = 12, PUFFS = 9;
const RANGE = 230;           // m around the view where street life lives
const PAINT = [0xc8574a, 0x3f6b8a, 0xe8e0d0, 0x2f3438, 0x6a8a5a, 0xe2b04a, 0x8a4a5a, 0x9fb4c4, 0xd98b6a].map((h) => new Color(h));
const CLOTHES = [0x2f3a5a, 0x8a4a3a, 0xc8a04a, 0x5a6a4a, 0xe8dcc8, 0x6a3a4a, 0x3a3a3a, 0x9a6a8a, 0x4a6a7a, 0xc8574a, 0xe2b04a].map((h) => new Color(h));
const PIGEON = [0xb8b4b8, 0x9a979e, 0xc8c2bc, 0x7a7680, 0xd8d0c8].map((h) => new Color(h));

// ---------------------------------------------------------------- geometry
function carGeometry() {
  const G = new Geo({ emit: true });
  // forward is -Z
  G.color([1, 1, 1]);
  G.box(0, 0, 0, -1, 2.1, 0.86, 0.32, 0.95, null);
  G.color(shade(lin(0xffffff), 0.85));
  G.box(0, 0.25, 0, -1, 1.15, 0.78, 0.95, 1.5, null);
  G.color([0.08, 0.09, 0.11]);
  G.box(0, -0.35, 0, -1, 0.02, 0.7, 1.0, 1.42, null); // windscreen strip
  G.box(0, 0.95, 0, -1, 0.02, 0.7, 1.0, 1.42, null);
  G.color([0.05, 0.05, 0.05]);
  for (const [x, z] of [[-0.82, -1.35], [0.82, -1.35], [-0.82, 1.35], [0.82, 1.35]]) G.box(x, z, 0, -1, 0.34, 0.1, 0, 0.62, null);
  G.color([1, 0.95, 0.85]).emit(shade(lin(0xfff0d0), 1.1), 1);
  for (const x of [-0.6, 0.6]) G.box(x, -2.1, 0, -1, 0.03, 0.18, 0.62, 0.78, null);
  G.color([0.6, 0.1, 0.08]).emit(shade(lin(0xff3a2a), 0.9), 1);
  for (const x of [-0.65, 0.65]) G.box(x, 2.1, 0, -1, 0.03, 0.16, 0.66, 0.8, null);
  return G.toGeometry();
}

/** Builds with Geo, tagging each part's vertices with aPart (see the props shader). */
function partGeometry(build) {
  const G = new Geo({ emit: true });
  const parts = [];
  const part = (id, fn) => { const n0 = G.count; fn(G); parts.push([n0, G.count, id]); };
  build(G, part);
  const g = G.toGeometry();
  const a = new Float32Array(G.count);
  for (const [n0, n1, id] of parts) a.fill(id, n0, n1);
  g.setAttribute('aPart', new BufferAttribute(a, 1));
  return g;
}

// A small person, forward -Z, hip at y = 0.82, about 1.7 m. Parts (aPart, see the props
// shader): 0 the top (instance colour), 3/4 the legs (swing; legwear tone), 5 skin, 6 hair,
// 7 own colour, 8 legwear, 9 long hair, 10 skirt, 11 scarf, 12 coat, 13 bun; 1 a tote, 2 an umbrella.
function person(G, part, opts = {}) {
  const W = [1, 1, 1];
  // legs: tapered trouser legs with a crease of shade, shoes
  if (!opts.seated) {
    for (const [id, x] of [[3, -0.085], [4, 0.085]]) {
      part(id, () => {
        G.color(W);
        G.tube([[x, 0.86, 0], [x * 1.05, 0.5, 0.005], [x * 1.1, 0.12, 0.01]], [0.08, 0.06, 0.047], 7);
        G.color([0.14, 0.13, 0.13]);
        G.obox([x * 1.1, 0.045, -0.035], [0.048, 0, 0], [0, 0.045, 0], [0, 0, 0.11]);
        G.color([0.35, 0.33, 0.32]);
        G.obox([x * 1.1, 0.008, -0.035], [0.05, 0, 0], [0, 0.008, 0], [0, 0, 0.115]); // a paler sole
      });
    }
    part(8, () => { G.color(W); G.blob(0, 0.9, 0, 0.165, 0.11, 0.115, 1, 0, 3, null, true); });
    part(10, () => {
      G.color(W);
      G.tube([[0, 0.98, 0], [0, 0.72, 0], [0, 0.5, 0]], [0.16, 0.21, 0.25], 10);
    });
  }
  part(0, () => {
    // the torso: a chest wider than deep, a waist, shoulders; a placket and a hem in shade
    G.color(W);
    G.blob(0, 1.27, 0, 0.19, 0.19, 0.11, 1, 0, 5, null, true);
    G.blob(0, 1.03, 0, 0.155, 0.13, 0.095, 1, 0, 4, null, true);
    G.blob(0, 1.4, 0, 0.215, 0.07, 0.105, 1, 0, 6, null, true);
    G.color([0.82, 0.82, 0.82]);
    G.obox([0, 1.17, -0.105], [0.008, 0, 0], [0, 0.2, 0], [0, 0, 0.006]);
    G.color([0.7, 0.7, 0.7]);
    G.tube([[0, 0.94, 0.0], [0, 0.98, 0.0]], [0.16, 0.165], 10);
    // arms: sleeves with a bend at the elbow
    G.color(W);
    for (const s of [-1, 1]) G.tube([[s * 0.2, 1.41, 0], [s * 0.245, 1.15, 0.02], [s * 0.24, 0.92, -0.035]], [0.055, 0.047, 0.042], 6);
    // a collar
    G.color([0.9, 0.9, 0.9]);
    G.tube([[0, 1.45, 0.005], [0, 1.5, 0.01]], [0.075, 0.062], 8);
  });
  part(5, () => {
    // neck, head, nose, ears, hands
    G.color(W);
    G.tube([[0, 1.44, 0.01], [0, 1.56, 0.01]], [0.048, 0.045], 6);
    G.blob(0, 1.655, 0, 0.098, 0.118, 0.108, 1, 0, 7, null, true);
    G.blob(0, 1.645, -0.104, 0.016, 0.026, 0.022, 0, 0, 8, null, true);
    for (const s of [-1, 1]) G.blob(s * 0.098, 1.65, 0.008, 0.016, 0.028, 0.02, 0, 0, 9, null, true);
    G.color([0.85, 0.85, 0.85]);
    for (const s of [-1, 1]) G.blob(s * 0.24, 0.86, -0.04, 0.035, 0.05, 0.03, 0, 0, 10, null, true);
  });
  part(6, () => {
    // hair: a cap of hair over the crown and the back of the head, a fringe
    G.color(W);
    G.blob(0, 1.705, 0.018, 0.106, 0.088, 0.112, 1, 0, 11, null, true);
    G.blob(0, 1.73, -0.055, 0.085, 0.04, 0.06, 0, 0, 12, null, true);
  });
  part(9, () => { G.color(W); G.obox([0, 1.55, 0.065], [0.098, 0, 0], [0, 0.15, 0], [0, 0, 0.045]); G.blob(0, 1.42, 0.07, 0.09, 0.04, 0.04, 0, 0, 13, null, true); });
  part(13, () => { G.color(W); G.blob(0, 1.73, 0.1, 0.055, 0.05, 0.05, 0, 0, 14, null, true); });
  part(11, () => {
    G.color(W);
    G.tube([[0, 1.44, 0.0], [0, 1.47, 0.0]], [0.09, 0.085], 10);
    G.obox([0.05, 1.3, -0.12], [0.035, 0, 0], [0, 0.14, 0], [0, 0, 0.012]);
  });
  part(12, () => {
    G.color(W);
    G.tube([[0, 1.02, 0], [0, 0.82, 0], [0, 0.62, 0]], [0.18, 0.2, 0.215], 10);
    G.color([0.75, 0.75, 0.75]);
    G.obox([0, 0.82, -0.205], [0.008, 0, 0], [0, 0.2, 0], [0, 0, 0.006]);
  });
}

function pedGeometry() {
  return partGeometry((G, part) => {
    person(G, part);
    part(1, () => {
      // a canvas tote on the shoulder: a body, a gusset seam, two handles
      G.color([0.85, 0.75, 0.6]);
      G.obox([0.3, 0.92, 0.02], [0.035, 0, 0], [0, 0.17, 0], [0, 0, 0.16]);
      G.color([0.7, 0.6, 0.48]);
      G.obox([0.3, 1.07, 0.02], [0.037, 0, 0], [0, 0.012, 0], [0, 0, 0.162]);
      G.color([0.6, 0.5, 0.38]);
      for (const z of [-0.08, 0.1]) G.tube([[0.3, 1.08, z], [0.27, 1.3, z * 0.5], [0.21, 1.42, 0]], [0.01, 0.01, 0.01], 3);
    });
    part(2, () => {
      // an umbrella, a little tilted: a shaft, ribs, eight panels, a crook handle
      G.color([0.25, 0.22, 0.22]);
      G.beam([0.24, 1.0, -0.1], [0.12, 2.1, 0.05], 0.012);
      G.tube([[0.24, 1.0, -0.1], [0.25, 0.94, -0.12], [0.29, 0.93, -0.1]], [0.012, 0.012, 0.012], 3);
      const c = [0.12, 2.08, 0.05];
      G.color([1, 1, 1]);
      for (let k = 0; k < 8; k++) {
        const a0 = (k / 8) * Math.PI * 2, a1 = ((k + 1) / 8) * Math.PI * 2;
        const p0 = [c[0] + Math.cos(a0) * 0.62, 1.84, c[2] + Math.sin(a0) * 0.62], p1 = [c[0] + Math.cos(a1) * 0.62, 1.84, c[2] + Math.sin(a1) * 0.62];
        const pm = [c[0] + Math.cos((a0 + a1) / 2) * 0.58, 1.9, c[2] + Math.sin((a0 + a1) / 2) * 0.58];
        G.tri(c, p0, pm, [0, 1, 0]); G.tri(c, pm, p1, [0, 1, 0]);
        G.tri([c[0], 2.0, c[2]], p1, p0, [0, -1, 0]);
      }
    });
  });
}

function cyclistGeometry() {
  return partGeometry((G, part) => {
    part(7, () => {
      const Pr = { x: 0, y: 0, z: 0, rotY: -Math.PI / 2, variant: 1, lod: 1 };
      buildStreetProp('bike', Pr, G, null, null); // the bike, side-on along x: turned to face -Z
    });
    // the rider, leaning into the bars: a torso, arms to the grips, legs to the pedals
    part(0, () => {
      G.color([1, 1, 1]);
      G.blob(0, 1.2, 0.08, 0.18, 0.24, 0.12, 1, 0, 5, null, true);
      G.blob(0, 1.38, -0.02, 0.2, 0.07, 0.11, 1, 0, 6, null, true);
      for (const s of [-1, 1]) G.tube([[s * 0.2, 1.38, -0.02], [s * 0.23, 1.18, -0.24], [s * 0.26, 1.02, -0.4]], [0.05, 0.045, 0.04], 6);
    });
    part(8, () => {
      G.color([1, 1, 1]);
      G.blob(0, 0.98, 0.16, 0.16, 0.1, 0.13, 1, 0, 3, null, true);
      G.tube([[-0.1, 0.95, 0.15], [-0.11, 0.72, -0.12], [-0.1, 0.4, -0.02]], [0.075, 0.055, 0.045], 6);
      G.tube([[0.1, 0.95, 0.15], [0.11, 0.62, 0.05], [0.1, 0.32, 0.12]], [0.075, 0.055, 0.045], 6);
      G.color([0.2, 0.2, 0.2]);
      G.obox([-0.1, 0.38, -0.06], [0.045, 0, 0], [0, 0.04, 0], [0, 0, 0.1]);
      G.obox([0.1, 0.3, 0.08], [0.045, 0, 0], [0, 0.04, 0], [0, 0, 0.1]);
    });
    part(5, () => {
      G.color([1, 1, 1]);
      G.tube([[0, 1.44, -0.05], [0, 1.55, -0.1]], [0.048, 0.045], 6);
      G.blob(0, 1.64, -0.14, 0.098, 0.115, 0.108, 1, 0, 7, null, true);
      G.blob(0, 1.62, -0.245, 0.016, 0.026, 0.022, 0, 0, 8, null, true);
      for (const s of [-1, 1]) G.blob(s * 0.26, 0.99, -0.42, 0.035, 0.035, 0.04, 0, 0, 10, null, true);
    });
    part(6, () => { G.color([1, 1, 1]); G.blob(0, 1.69, -0.12, 0.104, 0.08, 0.11, 1, 0, 11, null, true); });
    part(7, () => {
      // a helmet over the hair
      G.color([0.85, 0.82, 0.75]);
      G.blob(0, 1.71, -0.13, 0.12, 0.085, 0.14, 1, 0, 12, null, true);
      G.color([0.2, 0.2, 0.22]);
      G.beam([-0.1, 1.66, -0.2], [-0.08, 1.56, -0.18], 0.008);
      G.beam([0.1, 1.66, -0.2], [0.08, 1.56, -0.18], 0.008);
    });
  });
}

function tramGeometry() {
  // two linked cars along -Z, 9 m each; cream over green, a lit window band
  const G = new Geo({ emit: true });
  for (const zc of [-4.7, 4.7]) {
    G.color(lin(0x2f6b5e));
    G.box(0, zc, 0, -1, 4.4, 1.25, 0.35, 1.3, null);
    G.color(lin(0xf0e6d0));
    G.box(0, zc, 0, -1, 4.4, 1.25, 2.35, 3.05, null);
    G.color(lin(0x2a2c30)).emit(shade(lin(0xffd6a0), 0.7), 1);
    G.box(0, zc, 0, -1, 4.3, 1.22, 1.3, 2.35, null);
    G.emit(null).color(lin(0x8a8a88));
    G.box(0, zc, 0, -1, 4.2, 1.15, 3.05, 3.2, null);
    G.color(lin(0x1e1c1c));
    for (const z of [zc - 3, zc + 3]) G.box(0, z, 0, -1, 0.6, 1.0, 0.05, 0.35, null);
  }
  // the pantograph
  G.color(lin(0x3a3a3a));
  G.beam([0, 3.2, -6], [0, 4.0, -4.6], 0.03);
  G.beam([0, 4.0, -4.6], [0, 4.25, -5.4], 0.03);
  G.box(0, -5.4, 0, -1, 0.04, 0.6, 4.25, 4.3, null);
  // headlight and the destination sign
  G.color(lin(0xfff0d0)).emit(shade(lin(0xfff0d0), 1.2), 1);
  G.box(0, -9.12, 0, -1, 0.02, 0.2, 0.7, 0.9, null);
  G.box(0, -9.12, 0, -1, 0.02, 0.6, 2.6, 2.85, null);
  G.emit(null);
  return G.toGeometry();
}

function boatGeometry() {
  const G = new Geo({ emit: true });
  buildStreetProp('boat', { x: 0, y: 0, z: 0, rotY: Math.PI, variant: 0 }, G, null, null); // bow toward -Z
  return G.toGeometry();
}

function birdGeometry() {
  // wings span x; flapping is done in the vertex shader from |x|
  const pos = [
    0, 0, -0.18, -0.46, 0.02, 0.05, 0, 0.02, 0.1,
    0, 0, -0.18, 0, 0.02, 0.1, 0.46, 0.02, 0.05,
    0, 0, -0.22, -0.04, 0, 0.12, 0.04, 0, 0.12,
  ];
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function pigeonGeometry() {
  // a plump body and head (|x| small: they barely move) plus wings that fold when perched
  const G = new Geo();
  G.color([1, 1, 1]);
  G.blob(0, 0.12, 0.02, 0.08, 0.08, 0.15, 0, 0.05, 3);
  G.blob(0, 0.21, -0.13, 0.05, 0.05, 0.05, 0, 0.05, 5);
  G.color([0.85, 0.85, 0.9]);
  G.tri([-0.05, 0.16, -0.05], [-0.34, 0.17, 0.06], [-0.05, 0.16, 0.12], [0, 1, 0]);
  G.tri([0.05, 0.16, -0.05], [0.05, 0.16, 0.12], [0.34, 0.17, 0.06], [0, 1, 0]);
  G.tri([-0.05, 0.16, -0.05], [-0.05, 0.16, 0.12], [-0.34, 0.17, 0.06], [0, -1, 0]);
  G.tri([0.05, 0.16, -0.05], [0.34, 0.17, 0.06], [0.05, 0.16, 0.12], [0, -1, 0]);
  G.color([0.6, 0.6, 0.65]);
  G.tri([-0.04, 0.12, 0.14], [0.04, 0.12, 0.14], [0, 0.1, 0.3], [0, 1, 0]);
  const g = G.toGeometry();
  g.deleteAttribute('color'); // the birds material is not vertex coloured
  return g;
}

/** A flat grid, x across -1..1, y base 0 .. tip 1; the petals material bends it into a cupped petal. */
function petalGeometry() {
  const NU = 4, NV = 4, pos = [], idx = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) pos.push(-1 + (2 * i) / NU, j / NV, 0);
  for (let j = 0; j < NV; j++) {
    for (let i = 0; i < NU; i++) {
      const a = j * (NU + 1) + i, b = a + NU + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function railGeometry(line) {
  const G = new Geo({ emit: true });
  const { x, z0, z1 } = line;
  G.color(lin(0x4a4744));
  for (const s of [-0.72, 0.72]) {
    G.box(x + s, (z0 + z1) / 2, 0, -1, Math.abs(z1 - z0) / 2, 0.05, 0.02, 0.045, ['-y']);
  }
  // a soft sheen where the wheels polish the steel
  G.color(lin(0x9a948c)).emit([0.012, 0.01, 0.008], 0);
  for (const s of [-0.72, 0.72]) G.box(x + s, (z0 + z1) / 2, 0, -1, Math.abs(z1 - z0) / 2, 0.018, 0.045, 0.05, ['-y']);
  return G.toGeometry();
}

/** A walker's look (aPed.w): skin, hair colour, legwear, style (short / long hair / skirt / coat and bun), scarf. */
function lookCode(r) {
  const sk = Math.floor(r() * 4), hc = Math.floor(r() * 4), lg = Math.floor(r() * 4), st = Math.floor(r() * 4), sc = r() < 0.25 ? 1 : 0;
  return sk + hc * 4 + lg * 16 + st * 64 + sc * 256;
}

// ------------------------------------------------------------- the grid
const ROAD_HALF = Grid.ROAD_HALF ?? 7.5;
const HS = Grid.HS ?? 12;
const RIVER = Districts.RIVER;
const riverZ = Number.isFinite(RIVER?.z) ? RIVER.z : null;
const RIVER_HALF = (RIVER?.halfWidth ?? 18) + (RIVER?.bankWidth ?? 4);

/** Ground height for street life at (x, z): bridge decks over the river, else the street. */
function streetY(x, z, sidewalk) {
  if (riverZ !== null && Math.abs(z - riverZ) < (Districts.BRIDGE?.span ?? 26)) {
    return Districts.deckHeight ? Districts.deckHeight(z - riverZ) : 0.2;
  }
  return sidewalk ? 0.12 : 0.04;
}

const Z0 = Grid.Z0 ?? -12;
const zStreetExists = Grid.zStreetExists ?? (() => true);
const PLAZA_R = Districts.PLAZA?.rect ?? null;
const SEG_LOOK = 4; // segments looked at each way (further than street life ever goes)

/**
 * A street line near (x, z): {axis, c (centre coordinate across), n (line index),
 * lo, hi (the along range that exists, see lineBounds)}. axis 'z': runs along
 * world Z at x = c; 'x': along world X at z = c. Null if the grid is unavailable
 * or that line is the river.
 */
function streetNear(x, z, r) {
  if (!Grid.zStreetX || !Grid.xStreetZ || !Grid.PX || !Grid.PZ) return null;
  const axis = r() < 0.6 ? 'z' : 'x';
  if (axis === 'z') {
    const n = Math.round(x / Grid.PX) + Math.round((r() - 0.5) * 3);
    return { axis, c: Grid.zStreetX(n), n, lo: -Infinity, hi: Infinity };
  }
  const n = Math.round((Z0 - z) / Grid.PZ) + Math.round((r() - 0.5) * 3);
  const c = Grid.xStreetZ(n);
  if (riverZ !== null && Math.abs(c - riverZ) < RIVER_HALF) return null; // that one is the river
  return { axis, c, n, lo: -Infinity, hi: Infinity };
}

/**
 * Does segment k of street line (axis, n) exist? Z-street segment k runs between
 * X-streets k and k+1 (the grid leaves some out: the apartment closes the x = 0
 * avenue behind the start); X-street segment k between Z-streets k and k+1. Cars
 * also keep out of the plaza.
 */
function segOK(axis, n, k, car) {
  if (axis === 'z') {
    if (!zStreetExists(n, k)) return false;
    if (car && PLAZA_R) {
      const x = Grid.zStreetX(n), za = Grid.xStreetZ(k + 1), zb = Grid.xStreetZ(k);
      if (x > PLAZA_R.x0 && x < PLAZA_R.x1 && zb > PLAZA_R.z0 && za < PLAZA_R.z1) return false;
    }
    return true;
  }
  if (car && PLAZA_R) {
    const z = Grid.xStreetZ(n), xa = Grid.zStreetX(k), xb = Grid.zStreetX(k + 1);
    if (z > PLAZA_R.z0 && z < PLAZA_R.z1 && xb > PLAZA_R.x0 && xa < PLAZA_R.x1) return false;
  }
  return true;
}

/**
 * Clip a line to the run of existing segments around `along`: sets line.lo / hi
 * (±Infinity where the run goes on beyond SEG_LOOK). False if `along` itself is
 * on a missing segment.
 */
function lineBounds(line, along, car) {
  const { axis, n } = line;
  const k0 = axis === 'z' ? Math.floor((Z0 - along) / Grid.PZ) : Math.floor(along / Grid.PX);
  if (!segOK(axis, n, k0, car)) return false;
  let ka = k0, kb = k0;
  while (kb - k0 < SEG_LOOK && segOK(axis, n, kb + 1, car)) kb++;
  while (k0 - ka < SEG_LOOK && segOK(axis, n, ka - 1, car)) ka--;
  const openA = k0 - ka >= SEG_LOOK, openB = kb - k0 >= SEG_LOOK;
  if (axis === 'z') { // k grows toward -z
    line.lo = openB ? -Infinity : Grid.xStreetZ(kb + 1);
    line.hi = openA ? Infinity : Grid.xStreetZ(ka);
  } else {
    line.lo = openA ? -Infinity : Grid.zStreetX(ka);
    line.hi = openB ? Infinity : Grid.zStreetX(kb + 1);
  }
  return true;
}

function inBand(x, z, hint) {
  const p = projectToPath({ x, z }, hint);
  return Math.abs(p.lateral) < CORRIDOR_HALF_WIDTH + 30 ? p : null;
}

function districtAt(s) {
  return Districts.districtIdAt ? Districts.districtIdAt(s) : 'residential';
}

const _m = new Matrix4(), _q = new Quaternion(), _p = new Vector3(), _s = new Vector3(), _e = new Euler();
const UP = new Vector3(0, 1, 0);
const HIDE = new Matrix4().makeScale(0, 0, 0);

function instanced(geo, mat, n, name, shadows = false) {
  const m = new InstancedMesh(geo, mat, n);
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  m.frustumCulled = false;
  m.castShadow = shadows;
  m.receiveShadow = shadows;
  m.name = name;
  for (let i = 0; i < n; i++) m.setMatrixAt(i, HIDE);
  return m;
}

/** Collects anchors of the given kinds from built meshes near (x, z). */
function gatherAnchors(group, x, z, range, out) {
  for (const k in out) out[k].length = 0;
  group.traverse((o) => {
    const A = o.geometry?.userData?.anchors;
    if (!A) return;
    const bs = o.geometry.boundingSphere;
    if (bs && Math.hypot(bs.center.x - x, bs.center.z - z) > range + bs.radius) return;
    for (const k in out) if (A[k]) for (const a of A[k]) out[k].push(a);
  });
  return out;
}

export function createLife(group, mats) {
  const r = rngFor('run', Date.now(), 'life');
  const rand = (a, b) => a + (b - a) * r();
  const meshes = [];
  const focus = new Vector3();
  const xz = [0, 0]; // onLine's result (no per-mover allocation)
  let placeBudget = 0; // placement tries left this frame (spreads a jump's re-placement over frames)
  let freshUntil = 0;
  let focusFromCamera = 0; // seconds since a camera reported in
  const explicitFocus = new Vector3();
  let hasExplicit = false;

  // ---------------------------------------------------------------- cars
  const cars = instanced(carGeometry(), mats.props, CARS, 'cars', true);
  const car = [];
  for (let i = 0; i < CARS; i++) {
    car.push({ line: null, along: 0, dir: 1, speed: rand(5, 8.5), placed: false, hint: 0 });
    cars.setColorAt(i, PAINT[Math.floor(r() * PAINT.length)]);
  }
  meshes.push(cars);

  // --------------------------------------------------------- pedestrians
  const pedGeo = pedGeometry();
  const pedAttr = new Float32Array(PEDS * 4);
  pedGeo.setAttribute('aPed', new InstancedBufferAttribute(pedAttr, 4));
  // no shadows: the default depth pass knows nothing of the per-instance parts (every
  // walker would cast an umbrella and a bag) or the leg swing, and they are tiny anyway
  const peds = instanced(pedGeo, mats.props, PEDS, 'pedestrians', false);
  const ped = [];
  for (let i = 0; i < PEDS; i++) {
    const q = r();
    const variant = q < 0.22 ? 1 : q < 0.3 ? 2 : 0; // bag, umbrella, neither
    const speed = rand(0.8, 1.5), stand = r() < 0.12;
    ped.push({ line: null, along: 0, dir: r() < 0.5 ? 1 : -1, side: r() < 0.5 ? 1 : -1, off: r(), speed, stand, phase: r() * 6.28, placed: false });
    pedAttr.set([variant, r() * 6.28, stand ? 0 : speed * 3.4, lookCode(r)], i * 4);
    peds.setColorAt(i, CLOTHES[Math.floor(r() * CLOTHES.length)]);
  }
  meshes.push(peds);

  // ------------------------------------------------------------ cyclists
  const cycGeo = cyclistGeometry();
  const cycAttr = new Float32Array(CYCLISTS * 4);
  cycGeo.setAttribute('aPed', new InstancedBufferAttribute(cycAttr, 4));
  const cyclists = instanced(cycGeo, mats.props, CYCLISTS, 'cyclists', true);
  const cyc = [];
  for (let i = 0; i < CYCLISTS; i++) {
    cycAttr.set([0, 0, 0, lookCode(r) % 64], i * 4); // no long hair or skirts on a bike
    cyc.push({ line: null, along: 0, dir: 1, speed: rand(3.5, 5.5), placed: false });
    cyclists.setColorAt(i, CLOTHES[Math.floor(r() * CLOTHES.length)]);
  }
  meshes.push(cyclists);

  // ---------------------------------------------------------------- tram
  // up and down the apartment's avenue (x = 0), slowly, pausing at each end
  const TL = TRAM_LINE ?? { n: 0, z0: -40, z1: -520 }; // the layout's line (tram stops sit along it)
  const tramLine = { x: Grid.zStreetX ? Grid.zStreetX(TL.n ?? 0) : 0, z0: TL.z0, z1: TL.z1 };
  const tram = instanced(tramGeometry(), mats.props, 1, 'tram', true);
  const rails = new Mesh(railGeometry(tramLine), mats.props);
  rails.name = 'tram-rails';
  rails.receiveShadow = true;
  rails.matrixAutoUpdate = false;
  const tramState = { z: rand(tramLine.z1, tramLine.z0), dir: -1, wait: 0 };
  meshes.push(tram, rails);

  // --------------------------------------------------------------- boats
  const boats = instanced(boatGeometry(), mats.props, BOATS, 'boats', true);
  const boat = [];
  for (let i = 0; i < BOATS; i++) boat.push({ x: 0, off: rand(-10, 10), dir: r() < 0.5 ? 1 : -1, speed: rand(0.6, 1.4), ph: r() * 6.28, placed: false });
  meshes.push(boats);

  // -------------------------------------------------------------- birds
  const NB = FLOCKS * PER_FLOCK;
  const bg = birdGeometry();
  const phases = new Float32Array(NB);
  for (let i = 0; i < NB; i++) phases[i] = r();
  bg.setAttribute('aPhase', new InstancedBufferAttribute(phases, 1));
  const birds = instanced(bg, mats.birds, NB, 'birds');
  const flock = [];
  for (let f = 0; f < FLOCKS; f++) {
    const members = [];
    for (let k = 0; k < PER_FLOCK; k++) members.push({ a: r() * 6.28, rr: rand(0.6, 1.4), dy: rand(-2, 2), sp: rand(0.9, 1.1) });
    flock.push({ s: 0, lat: 0, y: 0, R: 0, w: 0, a: 0, members, placed: false });
  }
  meshes.push(birds);

  // ------------------------------------------------------------- pigeons
  const pg = pigeonGeometry();
  const pPhase = new Float32Array(PIGEONS), pRest = new Float32Array(PIGEONS).fill(1);
  for (let i = 0; i < PIGEONS; i++) pPhase[i] = r();
  pg.setAttribute('aPhase', new InstancedBufferAttribute(pPhase, 1));
  const restAttr = new InstancedBufferAttribute(pRest, 1);
  restAttr.setUsage(DynamicDrawUsage);
  pg.setAttribute('aRest', restAttr);
  const pigeons = instanced(pg, mats.birds, PIGEONS, 'pigeons');
  const pigeon = [];
  for (let i = 0; i < PIGEONS; i++) {
    pigeon.push({ state: 'idle', x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, t: 0, key: '' });
    pigeons.setColorAt(i, PIGEON[Math.floor(r() * PIGEON.length)]);
  }
  meshes.push(pigeons);

  // ---------------------------------------------------------------- smoke
  const smokeGeo = new PlaneGeometry(2, 2);
  const fade = new Float32Array(SMOKE_CHIMNEYS * PUFFS);
  const fadeAttr = new InstancedBufferAttribute(fade, 1);
  fadeAttr.setUsage(DynamicDrawUsage);
  smokeGeo.setAttribute('aFade', fadeAttr);
  const curl = new Float32Array(SMOKE_CHIMNEYS * PUFFS * 4); // turn, age, noise offset (see materials.js)
  const curlAttr = new InstancedBufferAttribute(curl, 4);
  curlAttr.setUsage(DynamicDrawUsage);
  smokeGeo.setAttribute('aSmoke', curlAttr);
  const smoke = instanced(smokeGeo, mats.smoke ?? mats.petals, SMOKE_CHIMNEYS * PUFFS, 'chimney-smoke');
  smoke.renderOrder = 3;
  meshes.push(smoke);

  // --------------------------------------------------------------- petals
  const petalGeo = petalGeometry();
  petalGeo.setAttribute('aSeed', new InstancedBufferAttribute(Float32Array.from({ length: PETALS }, (_, i) => (i * 0.618034) % 1), 1));
  const petals = instanced(petalGeo, mats.petals, PETALS, 'petals');
  const petal = [];
  for (let i = 0; i < PETALS; i++) {
    petal.push({ x: 0, y: 0, z: 0, rx: rand(0.5, 2.5), ry: rand(0.5, 2.5), ph: r() * 6.28, fall: rand(0.25, 0.6), sway: rand(0.3, 0.9), placed: false });
  }
  meshes.push(petals);

  for (const m of meshes) group.add(m);

  // the camera reports in when a life mesh renders (the shadow pass uses an ortho camera: skipped)
  birds.onBeforeRender = (renderer, scene, camera) => {
    if (camera.isPerspectiveCamera) { focus.copy(camera.position); focusFromCamera = 0; }
  };

  // ------------------------------------------------------------- anchors
  const anchors = { chimneys: [], perches: [], blossoms: [] };
  let anchorClock = 1e9;
  const anchorAt = new Vector3(1e9, 0, 0);

  let time = 0;
  let playerHint = 0;
  const br = { x: 0, z: -1, strength: 0.4, gust: 0 };
  const breezeAt = (x, z) => (mats.breeze ? mats.breeze.sample(x, z, br) : br);

  // ---------------------------------------------------------- placement
  function lanePlace(v, lane, initial) {
    // a street line near the view, inside the band, on a street that exists, not through the park or plaza
    for (let tries = 0; tries < 8; tries++) {
      if (placeBudget <= 0) break; // the rest wait for the next frames
      placeBudget--;
      const line = streetNear(focus.x + rand(-RANGE, RANGE) * 0.7, focus.z + rand(-RANGE, RANGE) * 0.7, r);
      if (!line) continue;
      const along = line.axis === 'z' ? focus.z + rand(-RANGE, RANGE) : focus.x + rand(-RANGE, RANGE);
      if (!lineBounds(line, along, !!lane.car)) continue;
      const x = line.axis === 'z' ? line.c : along, z = line.axis === 'z' ? along : line.c;
      if (!initial && Math.hypot(x - focus.x, z - focus.z) < 90) continue; // pop in out of sight
      const p = inBand(x, z, playerHint);
      if (!p) continue;
      const id = districtAt(p.s);
      if (lane.car && (id === 'park' || id === 'plaza')) continue;
      v.line = line; v.along = along; v.placed = true;
      return true;
    }
    v.placed = false;
    return false;
  }

  /**
   * Past the end of its run of street (a T-junction, the plaza): a car or a
   * cyclist turns into the cross street there, a walker turns round.
   */
  function streetEnd(v, car, walker) {
    const L = v.line;
    if (v.along >= L.lo && v.along <= L.hi) return;
    const end = v.along > L.hi ? L.hi : L.lo;
    if (!walker) {
      const axis = L.axis === 'z' ? 'x' : 'z';
      const n = axis === 'z' ? Math.round(end / Grid.PX) : Math.round((Z0 - end) / Grid.PZ);
      const nl = { axis, c: end, n, lo: -Infinity, hi: Infinity };
      const d0 = r() < 0.5 ? 1 : -1;
      for (const d of [d0, -d0]) {
        if (lineBounds(nl, L.c + d * 0.5, car)) {
          v.line = nl; v.dir = d; v.along = L.c + d * 0.5;
          return;
        }
      }
    }
    v.dir = -v.dir; // a dead end: back the way it came
    v.along = Math.min(L.hi, Math.max(L.lo, v.along));
  }

  /** World pose on a street line: off = offset across from the centre line (+ = right of travel along +axis). */
  function onLine(line, along, off) {
    if (line.axis === 'z') { xz[0] = line.c + off; xz[1] = along; } else { xz[0] = along; xz[1] = line.c - off; }
    return xz;
  }

  function placeFlock(f, playerS, initial) {
    f.s = playerS + (initial ? rand(40, 300) : rand(220, 320));
    f.lat = (r() < 0.5 ? -1 : 1) * rand(8, 60);
    f.y = rand(34, 66);
    f.R = rand(7, 16);
    f.w = (r() < 0.5 ? -1 : 1) * rand(0.18, 0.32);
    f.a = r() * 6.28;
    f.placed = true;
  }

  function placePetal(p, initial) {
    const B = anchors.blossoms;
    if (B.length && r() < 0.85) {
      const b = B[Math.floor(r() * B.length)];
      const a = r() * 6.28, d = r() * b[3];
      p.x = b[0] + Math.cos(a) * d; p.z = b[2] + Math.sin(a) * d;
      p.y = b[1] + rand(-b[3] * 0.5, b[3] * 0.6) - (initial ? r() * b[1] * 0.6 : 0);
    } else {
      // a few ambient petals, upwind of the view so they drift through it
      const w = breezeAt(focus.x, focus.z);
      p.x = focus.x - w.x * 30 + rand(-40, 40); p.z = focus.z - w.z * 30 + rand(-40, 40);
      p.y = rand(3, 30);
    }
    p.placed = true;
  }

  function perchPigeons() {
    // assign idle pigeons to perches near the view, a few per perch
    const P = anchors.perches;
    if (!P.length) return;
    for (let i = 0; i < PIGEONS; i++) {
      const g = pigeon[i];
      if (g.state !== 'idle') continue;
      if (r() > 0.3) continue;
      const k = Math.floor(r() * P.length);
      const a = P[k];
      const t = r();
      const x = a[0] + (a[3] - a[0]) * t, y = a[1] + (a[4] - a[1]) * t, z = a[2] + (a[5] - a[2]) * t;
      if (Math.hypot(x - focus.x, y - focus.y, z - focus.z) < 40) continue; // not right under the plane
      g.state = 'perched'; g.x = x; g.y = y; g.z = z;
      // mostly looking out over the street, the odd one turned around
      g.yaw = Math.atan2(-a[6], -a[7]) + (r() < 0.2 ? Math.PI : (r() - 0.5) * 1.2);
      g.t = 0;
      pRest[i] = 1;
    }
    restAttr.needsUpdate = true;
  }

  return {
    meshes,

    /** Where the plane (or the camera) is; overrides the camera / path guess. */
    setFocus(pos) {
      if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y) && Number.isFinite(pos.z)) { explicitFocus.copy(pos); hasExplicit = true; }
    },

    update(playerS, dt) {
      time += dt;
      const s = Number.isFinite(playerS) ? playerS : 0;
      playerHint = s;
      focusFromCamera += dt;
      if (hasExplicit) focus.copy(explicitFocus);
      else if (focusFromCamera > 0.5) pathPoint(Math.max(0, s), focus).setY(25);
      mats.updateBreeze?.(focus.x, focus.z, time);

      // anchors: refreshed twice a second, or at once after a jump
      anchorClock += dt;
      const jumped = anchorAt.distanceTo(focus) > 120;
      // after a jump (a new run, ?start) street life may appear right around the view
      if (jumped) freshUntil = time + 0.6;
      const fresh = time < 0.3 || time < freshUntil;
      placeBudget = fresh ? 48 : 16;
      if (jumped) {
        for (const v of car) { v.placed = false; v.lane = 0; }
        for (const v of cyc) v.placed = false;
        for (const v of ped) v.placed = false;
      }
      if (anchorClock > 0.5 || jumped) {
        gatherAnchors(group, focus.x, focus.z, 260, anchors);
        // the nearest chimneys first (sorted here, twice a second, not every frame)
        if (anchors.chimneys.length > SMOKE_CHIMNEYS) {
          const fx = focus.x, fz = focus.z;
          anchors.chimneys.sort((a, b) => ((a[0] - fx) ** 2 + (a[2] - fz) ** 2) - ((b[0] - fx) ** 2 + (b[2] - fz) ** 2));
        }
        anchorClock = 0;
        anchorAt.copy(focus);
        perchPigeons();
      }

      const far = (x, z) => Math.abs(x - focus.x) > RANGE + 40 || Math.abs(z - focus.z) > RANGE + 40;

      // cars: right-hand traffic, two lanes
      for (let i = 0; i < CARS; i++) {
        const c = car[i];
        if (!c.placed && !lanePlace(c, { car: true }, fresh)) { cars.setMatrixAt(i, HIDE); continue; }
        if (!c.lane) { c.dir = r() < 0.5 ? 1 : -1; c.lane = rand(2.9, 3.4); }
        c.along += c.dir * c.speed * dt;
        streetEnd(c, true, false);
        const [x, z] = onLine(c.line, c.along, c.dir * c.lane);
        if (far(x, z)) { c.placed = false; c.lane = 0; cars.setMatrixAt(i, HIDE); continue; }
        const heading = c.line.axis === 'z' ? (c.dir > 0 ? Math.PI : 0) : (c.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
        _q.setFromAxisAngle(UP, heading);
        _p.set(x, streetY(x, z, false) + Math.sin(time * 9 + i) * 0.006, z);
        cars.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, 1, 1)));
      }
      cars.instanceMatrix.needsUpdate = true;

      // cyclists: near the kerb
      for (let i = 0; i < CYCLISTS; i++) {
        const c = cyc[i];
        if (!c.placed) {
          if (!lanePlace(c, { car: false }, fresh)) { cyclists.setMatrixAt(i, HIDE); continue; }
          c.dir = r() < 0.5 ? 1 : -1;
        }
        c.along += c.dir * c.speed * dt;
        streetEnd(c, false, false);
        const [x, z] = onLine(c.line, c.along, c.dir * (ROAD_HALF - 1.1));
        if (far(x, z)) { c.placed = false; cyclists.setMatrixAt(i, HIDE); continue; }
        const heading = c.line.axis === 'z' ? (c.dir > 0 ? Math.PI : 0) : (c.dir > 0 ? -Math.PI / 2 : Math.PI / 2);
        _e.set(0, heading, Math.sin(time * 1.3 + i) * 0.04, 'YXZ');
        _q.setFromEuler(_e);
        _p.set(x, streetY(x, z, false), z);
        cyclists.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, 1, 1)));
      }
      cyclists.instanceMatrix.needsUpdate = true;

      // pedestrians: on the sidewalks, a few standing about
      for (let i = 0; i < PEDS; i++) {
        const p = ped[i];
        if (!p.placed && !lanePlace(p, { car: false }, fresh)) { peds.setMatrixAt(i, HIDE); continue; }
        if (!p.stand) { p.along += p.dir * p.speed * dt; streetEnd(p, false, true); }
        const off = p.side * (ROAD_HALF + 0.9 + p.off * (HS - ROAD_HALF - 1.6));
        const [x, z] = onLine(p.line, p.along, off);
        if (far(x, z)) { p.placed = false; peds.setMatrixAt(i, HIDE); continue; }
        const heading = (p.line.axis === 'z' ? (p.dir > 0 ? Math.PI : 0) : (p.dir > 0 ? -Math.PI / 2 : Math.PI / 2)) + (p.stand ? p.phase : 0);
        const step = p.stand ? 0 : Math.abs(Math.sin(time * p.speed * 3.4 + p.phase));
        _q.setFromAxisAngle(UP, heading);
        _p.set(x, streetY(x, z, true) + step * 0.03, z);
        peds.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, 0.94 + 0.12 * p.off, 1)));
      }
      peds.instanceMatrix.needsUpdate = true;

      // the tram: slow, easing into each end, a pause, then back
      {
        const T = tramState;
        const len = 9.4;
        if (T.wait > 0) T.wait -= dt;
        else {
          const toEnd = T.dir < 0 ? T.z - (tramLine.z1 + len) : (tramLine.z0 - len) - T.z;
          const v = Math.min(4.2, 0.4 + toEnd * 0.25);
          T.z += T.dir * v * dt;
          if (toEnd < 0.05) { T.dir = -T.dir; T.wait = 6; }
        }
        _q.setFromAxisAngle(UP, T.dir < 0 ? 0 : Math.PI);
        _p.set(tramLine.x, 0.05, T.z);
        const show = Math.hypot(tramLine.x - focus.x, T.z - focus.z) < 600;
        tram.setMatrixAt(0, show ? _m.compose(_p, _q, _s.set(1, 1, 1)) : HIDE);
        tram.instanceMatrix.needsUpdate = true;
      }

      // boats: drifting along the river near the view
      for (let i = 0; i < BOATS; i++) {
        const b = boat[i];
        if (riverZ === null || Math.abs(riverZ - focus.z) > RANGE + 100) { boats.setMatrixAt(i, HIDE); b.placed = false; continue; }
        if (!b.placed || Math.abs(b.x - focus.x) > RANGE + 60) { b.x = focus.x + rand(-RANGE, RANGE); b.placed = true; }
        b.x += b.dir * b.speed * dt;
        const bob = Math.sin(time * 1.1 + b.ph) * 0.04;
        _e.set(Math.sin(time * 0.9 + b.ph) * 0.025, b.dir > 0 ? -Math.PI / 2 : Math.PI / 2, Math.sin(time * 0.7 + b.ph) * 0.035, 'YXZ');
        _q.setFromEuler(_e);
        _p.set(b.x, -0.62 + bob, riverZ + b.off);
        boats.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, 1, 1)));
      }
      boats.instanceMatrix.needsUpdate = true;

      // birds: slow circling flocks ahead along the guide
      for (let f = 0; f < FLOCKS; f++) {
        const F = flock[f];
        if (!F.placed || Math.abs(F.s - s) > 900) placeFlock(F, s, true);
        F.s += 2.2 * dt;
        F.a += F.w * dt;
        if (F.s < s - 40) placeFlock(F, s, false);
        const fr = pathFrame(Math.max(0, F.s));
        const qx = fr.point.x + fr.right.x * F.lat, qz = fr.point.z + fr.right.z * F.lat;
        for (let k = 0; k < PER_FLOCK; k++) {
          const m = F.members[k];
          const a = F.a * m.sp + m.a;
          const R = F.R * m.rr;
          const x = qx + Math.cos(a) * R, z = qz + Math.sin(a) * R;
          const y = F.y + m.dy + Math.sin(time * 0.7 + m.a) * 0.8;
          const hx = -Math.sin(a) * Math.sign(F.w), hz = Math.cos(a) * Math.sign(F.w);
          _e.set(0, Math.atan2(-hx, -hz), -Math.sign(F.w) * 0.35, 'YXZ');
          _q.setFromEuler(_e);
          birds.setMatrixAt(f * PER_FLOCK + k, _m.compose(_p.set(x, y, z), _q, _s.set(1.4, 1.4, 1.4)));
        }
      }
      birds.instanceMatrix.needsUpdate = true;

      // pigeons: perched, until the plane comes close; then off they go, downwind and up
      let restDirty = false;
      for (let i = 0; i < PIGEONS; i++) {
        const g = pigeon[i];
        if (g.state === 'idle') { pigeons.setMatrixAt(i, HIDE); continue; }
        if (g.state === 'perched') {
          const d = Math.hypot(g.x - focus.x, g.y - focus.y, g.z - focus.z);
          if (d < 22 || Math.abs(g.x - focus.x) > 320 || Math.abs(g.z - focus.z) > 320) {
            if (d > 300) { g.state = 'idle'; pigeons.setMatrixAt(i, HIDE); continue; }
            // scatter: away from the plane, with the breeze, climbing
            const w = breezeAt(g.x, g.z);
            const ax = g.x - focus.x, az = g.z - focus.z, al = Math.hypot(ax, az) || 1;
            const sp = rand(5, 8);
            g.vx = (ax / al) * sp + w.x * 2; g.vz = (az / al) * sp + w.z * 2; g.vy = rand(2.5, 4);
            g.state = 'flying'; g.t = 0;
            pRest[i] = 0; restDirty = true;
          }
        }
        if (g.state === 'flying') {
          g.t += dt;
          g.x += g.vx * dt; g.y += g.vy * dt; g.z += g.vz * dt;
          g.vy *= 1 - 0.3 * dt;
          g.yaw = Math.atan2(-g.vx, -g.vz);
          if (g.t > 7) { g.state = 'idle'; pigeons.setMatrixAt(i, HIDE); continue; }
        }
        const sc = g.state === 'flying' ? Math.min(1, (7 - g.t) * 0.8) : 1;
        _e.set(g.state === 'flying' ? -0.25 : 0, g.yaw, 0, 'YXZ');
        _q.setFromEuler(_e);
        pigeons.setMatrixAt(i, _m.compose(_p.set(g.x, g.y, g.z), _q, _s.set(sc, sc, sc)));
      }
      if (restDirty) restAttr.needsUpdate = true;
      pigeons.instanceMatrix.needsUpdate = true;

      // chimney smoke: soft wisps rising and leaning downwind
      {
        const C = anchors.chimneys;
        let n = 0;
        // the nearest chimneys first
        const nc = Math.min(C.length, SMOKE_CHIMNEYS); // sorted nearest first when gathered
        for (let ci = 0; ci < nc; ci++) {
          const c = C[ci];
          const w = breezeAt(c[0], c[2]);
          const push = 1.2 + 4.5 * w.strength * (0.6 + w.gust);
          for (let k = 0; k < PUFFS; k++) {
            const turn = time * 0.085 * (0.8 + c[3] * 0.4) + k / PUFFS + c[0] * 0.013;
            const age = turn % 1, gen = Math.floor(turn) + k * 7 + ci * 13; // a new shape every time round
            const rise = c[3] * 4.4 * age * (1.25 - 0.45 * age); // hot and quick at first, then it slackens
            const lean = age * age * push * 2.2;
            const wob = Math.sin(time * 0.5 - age * 5 + c[2]) * 0.4 * age; // one lazy S along the whole plume
            _p.set(c[0] + w.x * lean - w.z * wob, c[1] + rise, c[2] + w.z * lean + w.x * wob);
            const sc = 0.24 + 1.9 * Math.pow(age, 0.8);
            smoke.setMatrixAt(n, _m.compose(_p, _q.identity(), _s.set(sc, sc, sc)));
            fade[n] = Math.min(1, age * 9) * (1 - age) * (1 - age);
            const o = n * 4;
            curl[o] = gen * 2.4 + age * (gen % 2 ? 0.9 : -0.9); curl[o + 1] = age;
            curl[o + 2] = (gen * 0.371) % 1; curl[o + 3] = (gen * 0.617) % 1;
            n++;
          }
        }
        for (; n < SMOKE_CHIMNEYS * PUFFS; n++) { smoke.setMatrixAt(n, HIDE); fade[n] = 0; }
        smoke.instanceMatrix.needsUpdate = true;
        fadeAttr.needsUpdate = curlAttr.needsUpdate = true;
      }

      // petals: shed by blossom crowns, carried by the breeze, tumbling down
      for (let i = 0; i < PETALS; i++) {
        const p = petal[i];
        if (!p.placed || far(p.x, p.z)) placePetal(p, true);
        const w = breezeAt(p.x, p.z);
        const carry = 0.5 + 2.4 * w.strength * (0.6 + w.gust);
        // it swings from side to side as it sinks, tilting into each swing, and now and
        // then, more often in a gust, turns right over
        const beat = time * (1.1 + 0.35 * p.rx) + p.ph;
        const sw = Math.sin(beat) * p.sway;
        p.x += (w.x * carry - w.z * sw) * dt;
        p.z += (w.z * carry + w.x * sw) * dt;
        p.y -= p.fall * (0.55 + 0.9 * Math.cos(beat) ** 2) * (1 - 0.5 * w.gust) * dt;
        if (p.y < 0.2) placePetal(p, false);
        const flip = time * p.ry * 0.35 + p.ph;
        _e.set(0.35 * Math.sin(beat * 0.6) + flip + 0.8 * Math.sin(flip), p.ph * 5 + time * (p.rx - 1.5) * 0.4, 0.85 * Math.cos(beat));
        _q.setFromEuler(_e);
        petals.setMatrixAt(i, _m.compose(_p.set(p.x, p.y, p.z), _q, _s.set(1, 1, 1)));
      }
      petals.instanceMatrix.needsUpdate = true;
    },

    /** Debug / tests: the current focus and anchor lists. */
    debug() { return { focus, anchors, pigeons: pigeon, tram: tramState }; },

    dispose() {
      for (const m of meshes) {
        group.remove(m);
        m.geometry.dispose();
        m.dispose?.();
      }
    },
  };
}
