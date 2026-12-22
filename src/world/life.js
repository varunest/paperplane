// The moving city, all instanced (one draw call per kind):
//   cars (driven, and parked along the kerbs), cyclists and pedestrians on the
//   street grid's lanes and sidewalks near the view; a slow tram up and down the
//   apartment's avenue; launches drifting on the river; gulls wheeling ahead and
//   swallows high above; pigeons perched on parapets that scatter when the plane
//   passes close; chimney smoke; petals shed by blossom trees and carried by
//   the breeze. One more instanced mesh lays every mover's contact shadow, lamp
//   pool or wake on the ground.
// Looks live in lifeGeo.js and shaders/vehicles.js, shaders/people.js; here is
// only where things are and how they move.
// Per-run randomness (rngFor('run', Date.now())). Chimneys, perches and blossom
// crowns are found through anchors in the built world meshes (builder.js).
// The breeze grid in materials.js is re-centred on the view here every frame.
import {
  InstancedMesh, InstancedBufferAttribute, BufferGeometry, BufferAttribute, Float32BufferAttribute,
  Matrix4, Quaternion, Vector3, Euler, Color, DynamicDrawUsage, PlaneGeometry,
} from 'three';
import { rngFor } from '../core/rng.js';
import { CORRIDOR_HALF_WIDTH } from '../core/config.js';
import { pathFrame, pathPoint, projectToPath } from '../core/path.js';
import * as Districts from './districts.js';
import * as Grid from './grid.js';
import {
  carGeometry, tramGeometry, pedGeometry, cyclistGeometry, gullGeometry, pigeonGeometry, boatGeometry, lookCode,
} from './lifeGeo.js';
import { WHEELS } from './shaders/vehicles.js';
import { TRAM_LINE, generateTile } from './tiles.js';
import { CITY } from '../cities/index.js';

const { cars: CARS, parked: PARKED, people: PEDS, cyclists: CYCLISTS, petals: PETALS, tram: TRAM } = CITY.life;
const BOATS = 4, FLOCKS = 4, PER_FLOCK = 9, PIGEONS = 30;
const SMOKE_CHIMNEYS = 12, PUFFS = 9;
const RANGE = 230;           // m around the view where street life lives
// car paint as it is on a real street: mostly white, grey and black, the odd quiet colour
const PAINT = [
  0xdcdcd8, 0xd2d2ce, 0xe4e2da, 0x9a9da0, 0x868a8e, 0xa9aaa8, 0x54585c, 0x3f4347, 0x1b1c1f, 0x141518, 0x202226,
  0x2f4258, 0x47617a, 0x5d1f1f, 0x7a2f28, 0x33473c, 0x8c7f6a, 0x6f7f86,
].map((h) => new Color(h));
const TAXI = new Color(0xc8921e);
const CLOTHES = [0x1f2836, 0x2b2c30, 0x3c4450, 0x6b6258, 0x8f7a5c, 0xb9ab94, 0x4b5140, 0x5a2f30, 0x4a5f73, 0xd0c8ba, 0x7d7f82, 0x8a5b3c, 0x9c8f9c, 0x35403c].map((h) => new Color(h));
const HULLS = [0xd8d4c8, 0x3c5468, 0x5c2a26, 0x3f5a4c].map((h) => new Color(h));
const PIGEON = [0xffffff, 0xd8d6da, 0xf2ece6, 0xb4b2ba, 0xe6e6ea].map((h) => new Color(h));

// ---------------------------------------------------------------- geometry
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

// (the tram's rails are drawn into the road by its surface: shaders/surface.js)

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

// The side (sign of x across the avenue) of the tram stop on each block of the
// tram's run: its platform and shelter take the whole lane there. The tiles are
// deterministic, so two layouts read once say where they are.
let stops = null;
function stopSide(k) {
  if (!stops) {
    stops = new Map();
    const x = Grid.zStreetX(TRAM_LINE.n ?? 0), a = Grid.tileOf(x + 1, TRAM_LINE.z0), b = Grid.tileOf(x + 1, TRAM_LINE.z1);
    for (let J = a.J; J <= b.J; J++) {
      for (const p of generateTile(a.I, J).streetProps) if (p.kind === 'tramStop') stops.set(Math.floor((Z0 - p.z) / Grid.PZ), Math.sign(p.x - x));
    }
  }
  return stops.get(k) ?? 0;
}

/**
 * Does segment k of street line (axis, n) exist? Z-street segment k runs between
 * X-streets k and k+1 (the grid leaves some out: the apartment closes the x = 0
 * avenue behind the start); X-street segment k between Z-streets k and k+1. Cars
 * also keep out of the plaza.
 */
function segOK(axis, n, k, car, dir = 0) {
  if (axis === 'z') {
    if (!zStreetExists(n, k)) return false;
    if (car && dir && n === (TRAM_LINE.n ?? 0) && stopSide(k) === -dir) return false; // a tram stop fills that lane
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
function lineBounds(line, along, car, dir = 0) {
  const { axis, n } = line;
  const k0 = axis === 'z' ? Math.floor((Z0 - along) / Grid.PZ) : Math.floor(along / Grid.PX);
  if (!segOK(axis, n, k0, car, dir)) return false;
  let ka = k0, kb = k0;
  while (kb - k0 < SEG_LOOK && segOK(axis, n, kb + 1, car, dir)) kb++;
  while (k0 - ka < SEG_LOOK && segOK(axis, n, ka - 1, car, dir)) ka--;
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
const WHITE = new Color(1, 1, 1);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
/** A stable 0..1 value for three integers (which kerb slots hold a car, and which one). */
const slotHash = (a, b, c) => { const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453; return v - Math.floor(v); };
/** Right-hand traffic: the side of the centre line (onLine's `off`) a driver heading `dir` keeps to. */
const RIGHT = -1;
const CAR_LANE = { car: true }, WALK_LANE = { car: false };
const headingOf = (line, dir) => (line.axis === 'z' ? (dir > 0 ? Math.PI : 0) : (dir > 0 ? -Math.PI / 2 : Math.PI / 2));
/** Slope of the ground along +z (the bridge decks), as rise per metre. */
const slopeZ = (x, z) => (streetY(x, z + 1, false) - streetY(x, z - 1, false)) / 2;

function instanced(geo, mat, n, name, shadows = false) {
  const m = new InstancedMesh(geo, mat, n);
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  m.frustumCulled = false;
  m.castShadow = shadows;
  if (shadows) {
    // The sun's far map is a still picture, redrawn every few seconds (lights.js): what moves
    // would leave its shadow behind in it. Out there the soft decals ground them instead.
    let all = n;
    m.onBeforeShadow = (r, o, c, shadowCamera) => { all = m.count; if (shadowCamera.right > 200) m.count = 0; };
    m.onAfterShadow = () => { m.count = all; };
  }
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
    const bs = o.geometry.userData.anchorSphere ?? o.geometry.boundingSphere;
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
  // the first CARS instances drive, the rest stand at the kerb
  const NC = Math.max(1, CARS + PARKED); // (a city without cars keeps one hidden instance)
  const carGeo = carGeometry();
  const carAttr = new Float32Array(NC * 4); // (type, wheel turn, lamps, steer), see shaders/vehicles.js
  const carAttrB = new InstancedBufferAttribute(carAttr, 4);
  carAttrB.setUsage(DynamicDrawUsage);
  carGeo.setAttribute('aCar', carAttrB);
  const cars = instanced(carGeo, mats.vehicles, NC, 'cars', true);
  cars.customDepthMaterial = mats.vehicleDepth;
  cars.onBeforeShadow = () => carGeo.setDrawRange(0, carGeo.userData.shadowCount);
  cars.onAfterShadow = () => carGeo.setDrawRange(0, Infinity);
  const carScale = new Float32Array(NC); // some hatchbacks are the taller, chunkier kind
  /** Type and paint for instance i from two 0..1 values. */
  function dress(i, a, b) {
    const type = a < 0.4 ? 0 : a < 0.8 ? 1 : a < 0.93 ? 2 : 3;
    carAttr[i * 4] = type;
    carScale[i] = type === 1 && a > 0.58 ? 1.085 : 1;
    cars.setColorAt(i, type === 3 ? TAXI : PAINT[Math.floor((type === 2 && b < 0.6 ? b * 0.2 : b) * PAINT.length)]);
  }
  const car = [];
  for (let i = 0; i < CARS; i++) {
    car.push({
      line: null, along: 0, dir: 1, speed: rand(6, 9), v: 6, acc: 0, pitch: 0, roll: 0, lane: 0, placed: false, hint: 0,
      x: 0, z: 0, yaw: 0, steer: 0, turn: -1, len: 1, ax: 0, az: 0, bx: 0, bz: 0, cx: 0, cz: 0, next: null, nextDir: 1, nextAlong: 0, brake: 0, stuck: 0,
    });
    dress(i, r(), r());
  }
  meshes.push(cars);
  // parked cars: which kerb slot each instance stands in (key), and how far it has arrived (grow)
  const park = Array.from({ length: PARKED }, () => ({ key: '', x: 0, z: 0, yaw: 0, grow: 0, placed: false, shown: -1 }));

  // --------------------------------------------------------- pedestrians
  const pedGeo = pedGeometry();
  const pedAttr = new Float32Array(PEDS * 4);
  pedGeo.setAttribute('aPed', new InstancedBufferAttribute(pedAttr, 4));
  // their shadows need the depth pass that poses them and hides what they do not carry
  const peds = instanced(pedGeo, mats.props, PEDS, 'pedestrians', true);
  peds.customDepthMaterial = mats.peopleDepth;
  const ped = [];
  for (let i = 0; i < PEDS; i++) {
    const q = r();
    const variant = q < 0.3 ? 1 : q < 0.34 ? 2 : 0; // bag, umbrella, neither
    // every fourth pair of walkers belongs together: side by side, in step with each other's pace
    const mate = i % 2 === 1 && r() < 0.34 ? ped[i - 1] : null;
    const stand = mate ? mate.stand : r() < 0.16;
    const speed = mate ? mate.speed : rand(0.85, 1.45);
    ped.push({ line: null, along: 0, dir: r() < 0.5 ? 1 : -1, side: r() < 0.5 ? 1 : -1, off: r(), speed, stand, mate, phase: r() * 6.28, placed: false, tall: rand(0.93, 1.05), yaw: 0, turned: false });
    pedAttr.set([variant, r() * 6.28, stand ? 0 : speed, lookCode(r)], i * 4);
    peds.setColorAt(i, CLOTHES[Math.floor(r() * CLOTHES.length)]);
  }
  meshes.push(peds);

  // ------------------------------------------------------------ cyclists
  const cycGeo = cyclistGeometry();
  const cycAttr = new Float32Array(CYCLISTS * 4);
  cycGeo.setAttribute('aPed', new InstancedBufferAttribute(cycAttr, 4));
  const cyclists = instanced(cycGeo, mats.props, CYCLISTS, 'cyclists', true);
  cyclists.customDepthMaterial = mats.peopleDepth;
  const cyc = [];
  for (let i = 0; i < CYCLISTS; i++) {
    const speed = rand(3.5, 5.5);
    cycAttr.set([3, r() * 6.28, speed, 512 + (lookCode(r) % 64)], i * 4); // no long hair or skirts on a bike
    cyc.push({ line: null, along: 0, dir: 1, speed, placed: false, x: 0, z: 0, yaw: 0, turn: -1, len: 1, ax: 0, az: 0, bx: 0, bz: 0, cx: 0, cz: 0, next: null, nextDir: 1, nextAlong: 0, lean: 0, lane: 0 });
    cyclists.setColorAt(i, CLOTHES[Math.floor(r() * CLOTHES.length)]);
  }
  meshes.push(cyclists);

  // ---------------------------------------------------------------- tram
  // up and down the apartment's avenue (x = 0), slowly, pausing at each end
  const TL = TRAM_LINE ?? { n: 0, z0: -40, z1: -520 }; // the layout's line (tram stops sit along it)
  const tramLine = { x: Grid.zStreetX ? Grid.zStreetX(TL.n ?? 0) : 0, z0: TL.z0, z1: TL.z1 };
  const tram = instanced(tramGeometry(), mats.vehicles, 1, 'tram', true);
  tram.customDepthMaterial = mats.vehicleDepth;
  tram.setColorAt(0, WHITE);
  const tramState = { z: rand(tramLine.z1, tramLine.z0), dir: -1, wait: 0 };
  meshes.push(tram);

  // --------------------------------------------------------------- boats
  const boats = instanced(boatGeometry(), mats.props, BOATS, 'boats', true);
  const boat = [];
  for (let i = 0; i < BOATS; i++) {
    boat.push({ x: 0, off: rand(-10, 10), dir: r() < 0.5 ? 1 : -1, speed: rand(0.6, 1.4), ph: r() * 6.28, placed: false });
    boats.setColorAt(i, HULLS[i % HULLS.length]);
  }
  meshes.push(boats);

  // ------------------------------------------------------- on the ground
  // contact shadows, lamp pools and wakes: one quad each, one draw call for all
  const ND = NC + PEDS + CYCLISTS + 1 + BOATS, D_PED = NC, D_CYC = D_PED + PEDS, D_TRAM = D_CYC + CYCLISTS, D_BOAT = D_TRAM + 1;
  const decGeo = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const dec = new Float32Array(ND * 4);
  const decAttr = new InstancedBufferAttribute(dec, 4);
  decAttr.setUsage(DynamicDrawUsage);
  decGeo.setAttribute('aDecal', decAttr);
  const decals = instanced(decGeo, mats.decals, ND, 'life-ground');
  decals.renderOrder = 2.5; // over the street lamps' pools: a car's shadow darkens those too
  for (let i = 0; i < NC; i++) {
    const t = carAttr[i * 4];
    dec.set([1, t === 2 ? 0.92 : 0.9, t === 1 ? 2.04 : t === 2 ? 2.32 : 2.28, i < CARS ? 1 : 0], i * 4);
  }
  for (let i = 0; i < PEDS; i++) dec.set([0, 0.42, 0.42, 0], (D_PED + i) * 4);
  for (let i = 0; i < CYCLISTS; i++) dec.set([0, 0.42, 1.25, 0], (D_CYC + i) * 4);
  dec.set([2, 1.25, 9.1, 1], D_TRAM * 4);
  for (let i = 0; i < BOATS; i++) dec.set([3, 1, 1, clamp(boat[i].speed / 1.2, 0.3, 1)], (D_BOAT + i) * 4);
  meshes.push(decals);
  /** Lay instance d's quad under pose m, just above the ground (dy: its height over m's origin). */
  const layDecal = (d, m, dy) => {
    const e = m.elements, a = decals.instanceMatrix.array, o = d * 16;
    for (let k = 0; k < 16; k++) a[o + k] = e[k];
    a[o + 12] += e[4] * dy; a[o + 13] += e[5] * dy; a[o + 14] += e[6] * dy;
  };

  // -------------------------------------------------------------- birds
  // three loose parties of gulls, and one of swallows: small, quick and high
  const NB = FLOCKS * PER_FLOCK;
  const bg = gullGeometry();
  const birdAttr = new Float32Array(NB * 4); // (phase, beat rad/s, glide, half span), see shaders/people.js
  for (let i = 0; i < NB; i++) {
    const sw = i >= (FLOCKS - 1) * PER_FLOCK;
    birdAttr.set([r(), sw ? rand(15, 20) : rand(5.5, 7.5), sw ? 0.95 : rand(0.75, 1), 0.62], i * 4);
  }
  bg.setAttribute('aBird', new InstancedBufferAttribute(birdAttr, 4));
  bg.setAttribute('aRest', new InstancedBufferAttribute(new Float32Array(NB), 1)); // always on the wing
  const birds = instanced(bg, mats.birds, NB, 'birds');
  const SWALLOW = new Color(0.16, 0.17, 0.21);
  const flock = [];
  for (let f = 0; f < FLOCKS; f++) {
    const members = [];
    const swallow = f === FLOCKS - 1;
    for (let k = 0; k < PER_FLOCK; k++) {
      // each keeps its own loose place around the leader and wanders slowly inside it
      members.push({
        lag: k * rand(0.10, 0.17) * (r() < 0.5 ? 1 : 0.8), side: rand(-1, 1) * (swallow ? 9 : 5.5), dy: rand(-1, 1) * (swallow ? 5 : 2.2),
        w1: rand(0.13, 0.31), w2: rand(0.17, 0.4), p1: r() * 6.28, p2: r() * 6.28, size: rand(0.92, 1.1), x: NaN, y: 0, z: 0, yaw: 0, bank: 0, pitch: 0,
      });
      birds.setColorAt(f * PER_FLOCK + k, swallow ? SWALLOW : PIGEON[Math.floor(r() * PIGEON.length)]);
    }
    flock.push({ s: 0, lat: 0, y: 0, R: 0, w: 0, a: 0, members, placed: false, swallow });
  }
  meshes.push(birds);

  // ------------------------------------------------------------- pigeons
  const pg = pigeonGeometry();
  const pBird = new Float32Array(PIGEONS * 4), pRest = new Float32Array(PIGEONS).fill(1);
  for (let i = 0; i < PIGEONS; i++) pBird.set([r(), rand(17, 22), 0.55, 0.31], i * 4);
  pg.setAttribute('aBird', new InstancedBufferAttribute(pBird, 4));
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
      const dir = r() < 0.5 ? 1 : -1;
      if (!lineBounds(line, along, !!lane.car, dir)) continue;
      const x = line.axis === 'z' ? line.c : along, z = line.axis === 'z' ? along : line.c;
      if (!initial && Math.hypot(x - focus.x, z - focus.z) < 90) continue; // pop in out of sight
      const p = inBand(x, z, playerHint);
      if (!p) continue;
      const id = districtAt(p.s);
      if (lane.car && (id === 'park' || id === 'plaza')) continue;
      v.line = line; v.along = along; v.placed = true; v.dir = dir;
      return true;
    }
    v.placed = false;
    return false;
  }

  /** A walker past the end of its run of street (a T-junction, the plaza) turns round. */
  function walkerEnd(v) {
    const L = v.line;
    if (v.along >= L.lo && v.along <= L.hi) return;
    v.dir = -v.dir;
    v.along = Math.min(L.hi, Math.max(L.lo, v.along));
  }

  const TURN_AT = 8; // m before the crossing's centre where a turn begins (and after it, where it ends)
  /**
   * Drive a car or a cyclist dist metres on. Where its run of street ends it turns
   * into the cross street along an arc from lane to lane (a dead end: back the way
   * it came). Writes v.x, v.z, v.yaw.
   */
  function drive(v, dist, isCar) {
    if (v.turn >= 0) {
      v.turn += dist / v.len;
      if (v.turn >= 1) {
        v.line = v.next; v.dir = v.nextDir; v.along = v.nextAlong; v.turn = -1;
      } else {
        const t = v.turn, u = 1 - t;
        v.x = u * u * v.ax + 2 * u * t * v.bx + t * t * v.cx; v.z = u * u * v.az + 2 * u * t * v.bz + t * t * v.cz;
        const hx = u * (v.bx - v.ax) + t * (v.cx - v.bx), hz = u * (v.bz - v.az) + t * (v.cz - v.bz);
        v.yaw = Math.atan2(-hx, -hz);
        return;
      }
    } else v.along += v.dir * dist;
    const L = v.line, end = v.dir > 0 ? L.hi : L.lo;
    if (Number.isFinite(end) && (end - v.along) * v.dir < TURN_AT) {
      const axis = L.axis === 'z' ? 'x' : 'z';
      const n = axis === 'z' ? Math.round(end / Grid.PX) : Math.round((Z0 - end) / Grid.PZ);
      const d0 = r() < 0.5 ? 1 : -1;
      const past = (end - v.along) * v.dir < TURN_AT - 4; // placed right at the end: no room for an arc
      for (const d of [d0, -d0]) {
        const nl = { axis, c: end, n, lo: -Infinity, hi: Infinity };
        if (riverZ !== null && axis === 'x' && Math.abs(end - riverZ) < RIVER_HALF) break; // that cross street is the river
        const to = L.c + d * TURN_AT;
        if (!lineBounds(nl, to, isCar, d)) continue;
        if (past) { v.line = nl; v.dir = d; v.along = to; break; }
        const A = onLine(L, v.along, RIGHT * v.dir * v.lane); v.ax = A[0]; v.az = A[1];
        const C = onLine(nl, to, RIGHT * d * v.lane); v.cx = C[0]; v.cz = C[1];
        if (L.axis === 'z') { v.bx = v.ax; v.bz = v.cz; } else { v.bx = v.cx; v.bz = v.az; } // where the two lanes meet
        v.len = (Math.hypot(v.bx - v.ax, v.bz - v.az) + Math.hypot(v.cx - v.bx, v.cz - v.bz)) * 0.82;
        v.next = nl; v.nextDir = d; v.nextAlong = to; v.turn = 0;
        break;
      }
      if (v.turn < 0 && v.line === L && (end - v.along) * v.dir < 0.5) { v.dir = -v.dir; v.along = end; } // a dead end
    }
    if (v.turn < 0) {
      const p = onLine(v.line, v.along, RIGHT * v.dir * v.lane);
      v.x = p[0]; v.z = p[1]; v.yaw = headingOf(v.line, v.dir);
    } else { v.x = v.ax; v.z = v.az; }
  }

  /** How fast car i may go now: cars ahead, crossing traffic, the tram, a letter lying on the road. */
  function carLimit(i) {
    const c = car[i];
    if (c.stuck > 14) return 2.4; // two drivers waiting for each other: one goes
    const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
    let v = c.speed * (0.93 + 0.07 * Math.sin(time * 0.21 + i * 2.3));
    if (c.turn >= 0) v = Math.min(v, 3.6);
    for (let j = 0; j < CARS; j++) {
      const o = car[j];
      if (j === i || !o.placed) continue;
      const dx = o.x - c.x, dz = o.z - c.z;
      if (Math.abs(dx) > 22 || Math.abs(dz) > 22) continue;
      const a = dx * fx + dz * fz, l = Math.abs(dx * fz - dz * fx);
      const same = Math.cos(o.yaw - c.yaw);
      if (a > 0.5 && a < 20 && l < 1.7 && same > -0.3) v = Math.min(v, Math.sqrt(Math.max(0, a - 6.8) * 3.4));
    }
    // a letter (the plane) down on the road ahead: stop short of it
    if (focus.y < 1.6) {
      const dx = focus.x - c.x, dz = focus.z - c.z, a = dx * fx + dz * fz;
      if (a > 0 && a < 26 && Math.abs(dx * fz - dz * fx) < 2.6) v = Math.min(v, Math.sqrt(Math.max(0, a - 7) * 3.4));
    }
    if (c.turn >= 0) return v;
    // the next crossing: ease off; streets along x give way to the avenues along z
    const L = c.line, P = L.axis === 'z' ? Grid.PZ : Grid.PX, o0 = L.axis === 'z' ? Z0 : 0;
    const q = (c.along - o0) / P, k = c.dir > 0 ? Math.ceil(q) : Math.floor(q), at = o0 + k * P, d = (at - c.along) * c.dir;
    const end = c.dir > 0 ? L.hi : L.lo;
    if (Math.abs(end - at) < 1 && d < 34) v = Math.min(v, 3.4 + Math.max(0, d - TURN_AT) * 0.22);
    else if (d < 26) v = Math.min(v, c.speed * 0.8);
    if (d < 13.5 || d > 40) return v;
    let busy = false;
    for (let j = 0; j < CARS && !busy; j++) {
      const o = car[j];
      if (!o.placed || o.line.axis === L.axis) continue;
      const ox = L.axis === 'z' ? o.x - L.c : o.x - at, oz = L.axis === 'z' ? o.z - at : o.z - L.c;
      busy = L.axis === 'z' ? Math.abs(oz) < 6 && Math.abs(ox) < 9 : Math.abs(ox) < 6 && Math.abs(oz) < 26 && oz * o.dir < 7;
    }
    if (!busy && L.axis === 'x' && Math.abs(at - tramLine.x) < 1) busy = Math.abs(tramState.z - L.c) < 25 && (tramState.z - L.c) * tramState.dir < 14;
    if (busy) v = Math.min(v, Math.sqrt(Math.max(0, d - 15) * 3.2));
    return v;
  }

  /**
   * How far from the street's centre a walker keeps at `along`: its own lane of the
   * sidewalk, out onto the zebra where it crosses a side street, and in along the
   * parapet over a bridge (the deck is no wider than the carriageway).
   */
  function walkLane(L, along, lat, u, side) {
    if (riverZ !== null && L.axis === 'z') {
      const d = Math.abs(along - riverZ);
      if (d < 34) return lat + (6.1 + 0.8 * u - lat) * (1 - clamp((d - 27) / 6, 0, 1));
    }
    const P = L.axis === 'z' ? Grid.PZ : Grid.PX, o0 = L.axis === 'z' ? Z0 : 0;
    const k = Math.round((along - o0) / P), d = Math.abs(along - (o0 + k * P));
    if (d > 12) return lat;
    if (L.axis === 'x' && !zStreetExists(k, side > 0 ? L.n : L.n - 1)) return lat; // no side street here: the sidewalk runs on
    const t = clamp((12 - d) / 4, 0, 1);
    return lat + (13.1 + 1.6 * u - lat) * t * t * (3 - 2 * t);
  }

  // ------------------------------------------------------- parked cars
  // Kerb slots are fixed in the world (a hash says which hold a car, and which car),
  // so a street looks the same whenever you come back to it. The nearest slots, reaching
  // further ahead along the way the view is moving, get the instances.
  const SLOT = 6.1, MAX_SLOTS = 1200;
  const slotD = new Float32Array(MAX_SLOTS), slotSort = new Float32Array(MAX_SLOTS), slotAt = new Array(MAX_SLOTS).fill(null);
  const wanted = new Map(), headed = { x: 0, z: -1 };
  function slotCost(x, z) {
    const dx = x - focus.x, dz = z - focus.z, a = dx * headed.x + dz * headed.z, l = Math.abs(dx * headed.z - dz * headed.x);
    return (a > 0 ? a * 0.55 : -a * 1.6) + l * 1.25;
  }
  const segSlots = new Map(); // "axis,line,segment" -> its occupied slots, laid out once: [x, z, yaw, seed, key]
  function slotsOf(axis, ln, k) {
    const id = (axis === 'z' ? 1 : 2) * 1e8 + (ln + 2000) * 5000 + k + 2000;
    let out = segSlots.get(id);
    if (out) return out;
    out = [];
    if (segSlots.size > 600) segSlots.clear();
    segSlots.set(id, out);
    if (!segOK(axis, ln, k, true)) return out;
    const P = axis === 'z' ? Grid.PZ : Grid.PX, c = axis === 'z' ? Grid.zStreetX(ln) : Grid.xStreetZ(ln);
    if (axis === 'x' && riverZ !== null && Math.abs(c - riverZ) < RIVER_HALF + 4) return out;
    const mid = axis === 'z' ? Grid.xStreetZ(k) - P / 2 : Grid.zStreetX(k) + P / 2;
    const at = inBand(axis === 'z' ? c : mid, axis === 'z' ? mid : c);
    const district = at ? districtAt(at.s) : 'plaza';
    if (district === 'plaza') return out;
    const full = district === 'park' ? 0.22 : district === 'oldtown' ? 0.42 : district === 'cafe' ? 0.45 : 0.56;
    const stop = axis === 'z' && ln === (TRAM_LINE.n ?? 0) ? stopSide(k) : 0;
    const line = axis === 'z' ? 1000 + ln : 3000 + ln;
    for (let t = 20, si = 0; t <= P - 20; t += SLOT, si++) {
      for (const side of [-1, 1]) {
        const h = slotHash(line, k * 41 + si, side);
        // whole stretches fill or empty together
        if (h > full * (0.55 + 0.9 * slotHash(line, k * 7 + (si >> 2), side + 5))) continue;
        if (stop && side === stop && Math.abs(t - P / 2) < 6.5) continue; // the tram stop
        const along = (axis === 'z' ? Grid.xStreetZ(k) - t : Grid.zStreetX(k) + t) + (h - 0.3) * 0.6;
        const off = side * (ROAD_HALF - 1.07 - 0.12 * h);
        const x = axis === 'z' ? c + off : along, z = axis === 'z' ? along : c + off;
        if (riverZ !== null && Math.abs(z - riverZ) < (Districts.BRIDGE?.span ?? 26) + 5) continue;
        if (PLAZA_R && x > PLAZA_R.x0 - 3 && x < PLAZA_R.x1 + 3 && z > PLAZA_R.z0 - 3 && z < PLAZA_R.z1 + 3) continue;
        // at the right-hand kerb, nose the way that lane drives
        const yaw = (axis === 'z' ? (side > 0 ? 0 : Math.PI) : (side > 0 ? -Math.PI / 2 : Math.PI / 2)) + (slotHash(h * 91, si, 3) - 0.5) * 0.05;
        out.push([x, z, yaw, h, `${line},${k},${si},${side}`]);
      }
    }
    return out;
  }
  function parkCars(arrive) {
    let n = 0;
    const R = 200;
    for (let ax = 0; ax < 2; ax++) {
      const axis = ax ? 'x' : 'z', P = ax ? Grid.PX : Grid.PZ, Q = ax ? Grid.PZ : Grid.PX;
      const f = ax ? Z0 - focus.z : focus.x, g = ax ? focus.x : Z0 - focus.z; // across and along, in grid sense
      for (let ln = Math.ceil((f - R) / Q); ln <= Math.floor((f + R) / Q); ln++) {
        for (let k = Math.floor((g - R) / P); k <= Math.floor((g + R) / P); k++) {
          for (const q of slotsOf(axis, ln, k)) {
            if (n >= MAX_SLOTS) break;
            slotD[n] = slotCost(q[0], q[1]);
            slotAt[n++] = q;
          }
        }
      }
    }
    let max = Infinity;
    if (n > PARKED) { slotSort.set(slotD.subarray(0, n)); const v = slotSort.subarray(0, n); v.sort(); max = v[PARKED - 1]; }
    wanted.clear();
    for (let i = 0; i < n && wanted.size < PARKED; i++) if (slotD[i] <= max) wanted.set(slotAt[i][4], slotAt[i]);
    for (const p of park) {
      if (p.placed && wanted.has(p.key)) wanted.delete(p.key); // stays where it is
      else p.placed = false;
    }
    let i = 0, repaint = false;
    for (const [key, q] of wanted) {
      while (i < PARKED && park[i].placed) i++;
      if (i >= PARKED) break;
      const p = park[i], id = CARS + i;
      p.key = key; p.x = q[0]; p.z = q[1]; p.yaw = q[2]; p.placed = true; p.grow = arrive ? 1 : 0; p.shown = -1;
      const u = slotHash(q[3] * 977, 3, 1), w = slotHash(q[3] * 613, 5, 2);
      dress(id, u, w);
      carAttr[id * 4 + 1] = u * 6.28; carAttr[id * 4 + 3] = w < 0.25 ? (u - 0.5) * 0.7 : 0; // some left with the wheels turned
      const t = carAttr[id * 4];
      dec[id * 4 + 1] = t === 2 ? 0.92 : 0.9; dec[id * 4 + 2] = t === 1 ? 2.04 : t === 2 ? 2.32 : 2.28;
      repaint = true;
    }
    if (repaint) cars.instanceColor.needsUpdate = true;
  }

  /** World pose on a street line: off = offset across from the centre line (+ = right of travel along +axis). */
  function onLine(line, along, off) {
    if (line.axis === 'z') { xz[0] = line.c + off; xz[1] = along; } else { xz[0] = along; xz[1] = line.c - off; }
    return xz;
  }

  function placeFlock(f, playerS, initial) {
    f.s = playerS + (initial ? rand(40, 300) : rand(220, 320));
    f.lat = (r() < 0.5 ? -1 : 1) * rand(8, 60);
    f.y = f.swallow ? rand(48, 74) : rand(34, 62);
    f.R = f.swallow ? rand(16, 26) : rand(12, 24);
    f.w = (r() < 0.5 ? -1 : 1) * (f.swallow ? rand(0.45, 0.6) : rand(0.26, 0.4));
    f.a = r() * 6.28;
    f.placed = true;
    for (const m of f.members) m.x = NaN;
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
        for (const v of car) { v.placed = false; v.lane = 0; v.turn = -1; }
        for (const v of cyc) { v.placed = false; v.turn = -1; }
        for (const v of ped) v.placed = false;
      }
      if (anchorClock > 0.5 || jumped) {
        gatherAnchors(group, focus.x, focus.z, 260, anchors);
        // the nearest chimneys first (sorted here, twice a second, not every frame)
        if (anchors.chimneys.length > SMOKE_CHIMNEYS) {
          const fx = focus.x, fz = focus.z;
          anchors.chimneys.sort((a, b) => ((a[0] - fx) ** 2 + (a[2] - fz) ** 2) - ((b[0] - fx) ** 2 + (b[2] - fz) ** 2));
        }
        const mx = focus.x - anchorAt.x, mz = focus.z - anchorAt.z, ml = Math.hypot(mx, mz);
        if (!jumped && ml > 1) { // the way the view is moving
          headed.x += (mx / ml - headed.x) * 0.35; headed.z += (mz / ml - headed.z) * 0.35;
        } else if (jumped) { const T = pathFrame(Math.max(0, s)).tangent; if (T) { headed.x = T.x; headed.z = T.z; } }
        anchorClock = 0;
        anchorAt.copy(focus);
        parkCars(fresh);
        perchPigeons();
      }

      const far = (x, z) => Math.abs(x - focus.x) > RANGE + 40 || Math.abs(z - focus.z) > RANGE + 40;

      // cars: right-hand traffic, two lanes
      for (let i = 0; i < CARS; i++) {
        const c = car[i], o = i * 4;
        if (!c.placed) {
          if (!lanePlace(c, CAR_LANE, fresh)) { cars.setMatrixAt(i, HIDE); decals.setMatrixAt(i, HIDE); continue; }
          c.lane = rand(2.95, 3.3); c.turn = -1; c.v = c.speed; c.pitch = 0; c.roll = 0; c.brake = 0;
          drive(c, 0, true);
        }
        // pull away and brake gently; the body follows with a little pitch and lean
        const want = carLimit(i), dv = clamp((want - c.v) * 1.6, -3.4, 1.5);
        c.v = Math.max(0, c.v + dv * dt);
        if (want < 0.05 && c.v < 0.12) c.v = 0;
        c.stuck = c.v < 0.3 && focus.y > 1.6 ? c.stuck + dt : c.stuck > 14 ? c.stuck + dt : 0;
        if (c.stuck > 17) c.stuck = 0;
        const yaw0 = c.yaw;
        drive(c, c.v * dt, true);
        if (far(c.x, c.z)) { c.placed = false; c.lane = 0; c.turn = -1; cars.setMatrixAt(i, HIDE); decals.setMatrixAt(i, HIDE); continue; }
        let dy = c.yaw - yaw0;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        const rate = dt > 0 ? clamp(dy / dt, -1.2, 1.2) : 0, ease = Math.min(1, dt * 4);
        c.pitch += (dv * 0.0065 - c.pitch) * ease;
        c.roll += (-rate * c.v * 0.006 - c.roll) * ease;
        c.steer += (clamp((rate * 2.6) / Math.max(c.v, 1.5), -0.5, 0.5) - c.steer) * ease;
        c.brake += ((dv < -0.7 || c.v < 0.3 ? 1 : 0) - c.brake) * Math.min(1, dt * 9);
        carAttr[o + 1] = (carAttr[o + 1] + (c.v * dt) / WHEELS[0][2]) % 125.6637; // ten spoke patterns' worth: no jump
        carAttr[o + 2] = 1 + (c.brake > 0.5 ? 1 : 0);
        carAttr[o + 3] = c.steer;
        dec[o + 3] = carAttr[o + 2];
        const tilt = -Math.cos(c.yaw) * slopeZ(c.x, c.z);
        _e.set(c.pitch + Math.atan(tilt) + Math.sin(time * 6.1 + i) * 0.0008 * c.v * 0.2, c.yaw, c.roll, 'YXZ');
        _q.setFromEuler(_e);
        const k = carScale[i];
        cars.setMatrixAt(i, _m.compose(_p.set(c.x, streetY(c.x, c.z, false) - 0.035, c.z), _q, _s.set(k, k, k)));
        layDecal(i, _m, 0.045);
      }
      // the parked ones only move when a slot changes hands (they come in out of the haze)
      const down = focus.y < 1.5;
      for (let i = 0; i < PARKED; i++) {
        const p = park[i], id = CARS + i;
        if (p.placed && p.grow < 1) p.grow = Math.min(1, p.grow + dt * 1.8);
        // a letter that comes down right on a parked car: the vignette needs the spot
        const show = p.placed && !(down && Math.abs(focus.x - p.x) < 4 && Math.abs(focus.z - p.z) < 4) ? p.grow : 0;
        if (show === p.shown) continue;
        p.shown = show;
        if (!show) { cars.setMatrixAt(id, HIDE); decals.setMatrixAt(id, HIDE); continue; }
        const k = carScale[id] * show;
        _q.setFromAxisAngle(UP, p.yaw);
        cars.setMatrixAt(id, _m.compose(_p.set(p.x, 0.005, p.z), _q, _s.set(k, k, k)));
        layDecal(id, _m, 0.045);
      }
      cars.instanceMatrix.needsUpdate = true;
      carAttrB.needsUpdate = true;
      decAttr.needsUpdate = true;

      // cyclists: between the parked cars and the traffic
      for (let i = 0; i < CYCLISTS; i++) {
        const c = cyc[i];
        if (!c.placed) {
          if (!lanePlace(c, CAR_LANE, fresh)) { cyclists.setMatrixAt(i, HIDE); decals.setMatrixAt(D_CYC + i, HIDE); continue; }
          c.lane = ROAD_HALF - 2.62; c.turn = -1;
        }
        const yaw0 = c.yaw;
        drive(c, c.speed * dt * (c.turn >= 0 ? 0.75 : 1), true);
        if (far(c.x, c.z)) { c.placed = false; c.turn = -1; cyclists.setMatrixAt(i, HIDE); decals.setMatrixAt(D_CYC + i, HIDE); continue; }
        let dy = c.yaw - yaw0;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        c.lean += ((dt > 0 ? clamp(dy / dt, -1.2, 1.2) * 0.3 : 0) - c.lean) * Math.min(1, dt * 3);
        _e.set(Math.atan(-Math.cos(c.yaw) * slopeZ(c.x, c.z)), c.yaw, c.lean + Math.sin(time * 1.3 + i) * 0.02, 'YXZ');
        _q.setFromEuler(_e);
        cyclists.setMatrixAt(i, _m.compose(_p.set(c.x, streetY(c.x, c.z, false) - 0.035, c.z), _q, _s.set(1, 1, 1)));
        layDecal(D_CYC + i, _m, 0.05);
      }
      cyclists.instanceMatrix.needsUpdate = true;

      // pedestrians: on the sidewalks, some in pairs, a few standing about
      for (let i = 0; i < PEDS; i++) {
        const p = ped[i], M = p.mate;
        if (M) { // beside (or, standing, facing) the other one
          p.placed = M.placed;
          if (M.placed) { p.line = M.line; p.dir = M.dir; p.side = M.side; p.along = M.along + (p.stand ? 0.85 : 0.12); }
        } else if (!p.placed) {
          lanePlace(p, WALK_LANE, fresh);
          p.off = clamp(p.off, 0.02, 0.98);
          if (p.placed && p.stand) { // nobody loiters on a crossing
            const P = p.line.axis === 'z' ? Grid.PZ : Grid.PX, o0 = p.line.axis === 'z' ? Z0 : 0;
            const at = o0 + Math.round((p.along - o0) / P) * P, d = p.along - at;
            if (Math.abs(d) < 15) p.along = at + (d < 0 || at >= p.line.hi - 1 ? -15 - 6 * p.off : 15 + 6 * p.off);
          }
        }
        if (!p.placed) { peds.setMatrixAt(i, HIDE); decals.setMatrixAt(D_PED + i, HIDE); continue; }
        if (!M && !p.stand) { p.along += p.dir * p.speed * dt; walkerEnd(p); }
        const w = HS - ROAD_HALF - 1.6;
        let off = p.off * w;
        if (M) off = p.stand ? M.off * w : M.off * w + (M.off > 0.5 ? -0.62 : 0.62);
        const lat = walkLane(p.line, p.along, ROAD_HALF + 0.9 + off, p.off, p.side);
        const pos = onLine(p.line, p.along, p.side * lat), x = pos[0], z = pos[1];
        if (far(x, z)) { if (!M) p.placed = false; peds.setMatrixAt(i, HIDE); decals.setMatrixAt(D_PED + i, HIDE); continue; }
        if (down) { // a letter on the ground, the camera lying beside it: nobody walks over them
          const dx = focus.x - x, dz = focus.z - z, z0 = p.line.axis === 'z';
          if (Math.hypot(dx, dz) < 1.6) { peds.setMatrixAt(i, HIDE); decals.setMatrixAt(D_PED + i, HIDE); continue; } // already there
          const ahead = (z0 ? dz : dx) * p.dir;
          if (!M && !p.stand && ahead > 0 && ahead < 6 && Math.abs(z0 ? dx : dz) < 2.6) p.dir = -p.dir;
        }
        let to = headingOf(p.line, p.dir);
        if (!p.stand) to -= Math.atan((walkLane(p.line, p.along + p.dir * 0.2, ROAD_HALF + 0.9 + off, p.off, p.side) - lat) * 5) * p.side * p.dir;
        if (p.stand) to = M ? headingOf(p.line, -1) : p.phase < 3.1 ? headingOf(p.line, 1) : p.phase; // two who talk face each other
        let dy = to - p.yaw;
        dy = Math.atan2(Math.sin(dy), Math.cos(dy));
        p.yaw += Math.abs(dy) > 0.01 && !fresh ? dy * Math.min(1, dt * 3) : dy; // turning round takes a moment
        _q.setFromAxisAngle(UP, p.yaw + (p.stand ? 0 : Math.sin(time * 0.23 + p.phase) * 0.05));
        const k = p.tall;
        peds.setMatrixAt(i, _m.compose(_p.set(x, streetY(x, z, true) + 0.002, z), _q, _s.set(k, k, k)));
        if (peds.visible) layDecal(D_PED + i, _m, 0.018); else decals.setMatrixAt(D_PED + i, HIDE);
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
        _e.set(0, T.dir < 0 ? 0 : Math.PI, Math.sin(time * 1.1) * 0.002, 'YXZ');
        _q.setFromEuler(_e);
        _p.set(tramLine.x, 0.05, T.z);
        const show = TRAM && Math.hypot(tramLine.x - focus.x, T.z - focus.z) < 600;
        tram.setMatrixAt(0, show ? _m.compose(_p, _q, _s.set(1, 1, 1)) : HIDE);
        if (show) layDecal(D_TRAM, _m, 0.005); else decals.setMatrixAt(D_TRAM, HIDE);
        tram.instanceMatrix.needsUpdate = true;
      }

      // launches: drifting along the river near the view
      for (let i = 0; i < BOATS; i++) {
        const b = boat[i];
        if (riverZ === null || Math.abs(riverZ - focus.z) > RANGE + 100) { boats.setMatrixAt(i, HIDE); decals.setMatrixAt(D_BOAT + i, HIDE); b.placed = false; continue; }
        if (!b.placed || Math.abs(b.x - focus.x) > RANGE + 60) { b.x = focus.x + rand(-RANGE, RANGE); b.placed = true; }
        b.x += b.dir * b.speed * dt;
        const bob = Math.sin(time * 1.1 + b.ph) * 0.035, yaw = (b.dir > 0 ? -Math.PI / 2 : Math.PI / 2) + Math.sin(time * 0.17 + b.ph) * 0.05;
        _q.setFromAxisAngle(UP, yaw);
        _m.compose(_p.set(b.x, -0.57, riverZ + b.off), _q, _s.set(1, 1, 1));
        layDecal(D_BOAT + i, _m, 0); // the water stays flat under the rocking hull
        _e.set(0.02 + Math.sin(time * 0.9 + b.ph) * 0.018, yaw, Math.sin(time * 0.7 + b.ph) * 0.03, 'YXZ');
        _q.setFromEuler(_e);
        _p.set(b.x, -0.55 + bob, riverZ + b.off);
        boats.setMatrixAt(i, _m.compose(_p, _q, _s.set(1, 1, 1)));
      }
      boats.instanceMatrix.needsUpdate = true;
      decals.instanceMatrix.needsUpdate = true;

      // birds: loose parties wheeling ahead along the guide. The leader rides a slow
      // wandering loop; the others trail it, each drifting about its own place.
      for (let f = 0; f < FLOCKS; f++) {
        const F = flock[f];
        if (!F.placed || Math.abs(F.s - s) > 900) placeFlock(F, s, true);
        F.s += 2.2 * dt;
        F.a += F.w * dt;
        if (F.s < s - 40) placeFlock(F, s, false);
        const fr = pathFrame(Math.max(0, F.s));
        const qx = fr.point.x + fr.right.x * F.lat, qz = fr.point.z + fr.right.z * F.lat, dir = Math.sign(F.w);
        for (let k = 0; k < PER_FLOCK; k++) {
          const m = F.members[k];
          const a = F.a - dir * m.lag;
          const R = F.R * (1 + 0.3 * Math.sin(a * 0.5 + f)) + m.side + 1.6 * Math.sin(time * m.w1 + m.p1);
          const x = qx + Math.cos(a) * R * 1.5, z = qz + Math.sin(a) * R;
          const y = F.y + m.dy + 2.2 * Math.sin(a * 0.7 + f) + 0.9 * Math.sin(time * m.w2 + m.p2);
          if (!Number.isFinite(m.x)) { m.yaw = Math.atan2(Math.sin(a) * dir * 1.5, -Math.cos(a) * dir); m.bank = 0; m.pitch = 0; }
          else if (dt > 0) {
            // heading, bank and climb all from the path it really flies
            const vx = (x - m.x) / dt, vz = (z - m.z) / dt, vy = (y - m.y) / dt, sp = Math.hypot(vx, vz);
            if (sp > 0.2) {
              let dy = Math.atan2(-vx, -vz) - m.yaw;
              dy = Math.atan2(Math.sin(dy), Math.cos(dy));
              m.yaw += dy;
              const e = Math.min(1, dt * 2.5);
              m.bank += (clamp(Math.atan((dy / dt) * sp / 9.8) * 1.15, -0.95, 0.95) - m.bank) * e;
              m.pitch += (clamp(Math.atan2(vy, sp), -0.4, 0.4) - m.pitch) * e;
            }
          }
          m.x = x; m.y = y; m.z = z;
          _e.set(m.pitch, m.yaw, m.bank, 'YXZ');
          _q.setFromEuler(_e);
          const k1 = m.size * (F.swallow ? 0.36 : 1.05);
          birds.setMatrixAt(f * PER_FLOCK + k, _m.compose(_p.set(x, y, z), _q, F.swallow ? _s.set(k1, k1, k1 * 0.85) : _s.set(k1, k1, k1)));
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
        _e.set(g.state === 'flying' ? Math.atan2(g.vy, Math.hypot(g.vx, g.vz)) * 0.6 : 0, g.yaw, g.state === 'flying' ? Math.sin(g.t * 1.3 + i) * 0.22 : 0, 'YXZ');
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
    debug() { return { focus, anchors, pigeons: pigeon, tram: tramState, cars: car, parked: park, walkers: ped, flocks: flock, boats: boat, cyclists: cyc }; },

    dispose() {
      for (const m of meshes) {
        group.remove(m);
        m.geometry.dispose();
        m.dispose?.();
      }
    },
  };
}
