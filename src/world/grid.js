// The street grid: fixed, axis-aligned, in world space. Pure; node-safe.
//
//   Z-streets run along world Z at x = i * PX (i integer).
//   X-streets run along world X at z = Z0 - j * PZ.
//   Block (i, j) sits between Z-streets i, i+1 and X-streets j, j+1:
//     x in [i*PX + HS, (i+1)*PX - HS], z in [Z0 - (j+1)*PZ + HS, Z0 - j*PZ - HS]
//   (blockA = 90 m along Z, the guide's dominant direction; blockB = 60 m along X.)
//
// The apartment stands at the origin across the end of the avenue x = 0
// (the street i = 0 does not exist for j < 0), facing -Z down it; her plaza is
// on the intersection (14, 9) at guide s = 2000.
//
// Tiles stream the city: one tile = 2 x 2 blocks plus the streets it owns (its
// min-x Z-street and middle Z-street, its max-z X-street and middle X-street).
import { GRID } from '../core/config.js';
import { rngFor } from '../core/rng.js';

export const STREET = GRID.street;          // 24
export const HS = STREET / 2;               // 12
export const PX = GRID.blockB + STREET;     // 84
export const PZ = GRID.blockA + STREET;     // 114
export const Z0 = -HS;                      // the X-street in front of the apartment
export const TILE_X = 2 * PX;               // 168
export const TILE_Z = 2 * PZ;               // 228
export const ROAD_HALF = 7.5;               // carriageway half-width; sidewalks fill the rest

export const zStreetX = (i) => i * PX;
export const xStreetZ = (j) => Z0 - j * PZ;

/** Block rect (unclipped). */
export function blockRect(i, j) {
  return { x0: i * PX + HS, x1: (i + 1) * PX - HS, z0: Z0 - (j + 1) * PZ + HS, z1: Z0 - j * PZ - HS };
}

/** Tile rect (street centrelines on its borders). */
export function tileRect(I, J) {
  return { x0: I * TILE_X, x1: (I + 1) * TILE_X, z0: Z0 - (J + 1) * TILE_Z, z1: Z0 - J * TILE_Z };
}

/** Tile indices containing (x, z). */
export function tileOf(x, z) {
  return { I: Math.floor(x / TILE_X), J: Math.floor((Z0 - z) / TILE_Z) };
}

/** Block indices containing (x, z) (a point in a street belongs to the block after it). */
export function blockOf(x, z) {
  return { i: Math.floor(x / PX), j: Math.floor((Z0 - z) / PZ) };
}

/** True if the Z-street i exists between X-streets j and j+1 (the apartment closes i = 0 behind the start). */
export const zStreetExists = (i, j) => !(i === 0 && j < 0);

/**
 * Where (x, z) is on the grid: {kind:'block'|'zstreet'|'xstreet'|'cross', i, j,
 * dx (offset from the nearest Z-street centre), dz (from the nearest X-street centre)}.
 */
export function gridCell(x, z) {
  const i = Math.round(x / PX), j = Math.round((Z0 - z) / PZ);
  const dx = x - i * PX, dz = z - xStreetZ(j);
  const inZ = Math.abs(dx) < HS && zStreetExists(i, Math.floor((Z0 - z) / PZ));
  const inX = Math.abs(dz) < HS;
  const kind = inZ && inX ? 'cross' : inZ ? 'zstreet' : inX ? 'xstreet' : 'block';
  return { kind, i, j, dx, dz };
}

// ---------------------------------------------------------- street character
// Every street line has a stable base value; the district at a segment turns it
// into a character: 'steady' (low buildings, a long, wide, even breeze), 'canyon'
// (tall walls, a fast narrow stream that squeezes through), 'busy' (broken
// streams, warm roofs and thermals, crosswinds).
const charCache = new Map();
function lineBase(axis, n) {
  const key = `${axis}${n}`;
  let v = charCache.get(key);
  if (v === undefined) {
    v = rngFor('street', axis, n)();
    if (charCache.size > 8192) charCache.clear();
    charCache.set(key, v);
  }
  return v;
}

const CHAR_SPLIT = {
  // [canyon below, busy below] else steady
  residential: [0.12, 0.5],
  oldtown: [0.08, 0.62],
  park: [0.0, 0.35],
  downtown: [0.5, 0.78],
  cafe: [0.06, 0.45],
  plaza: [0.0, 0.3],
};

/** 'steady' | 'canyon' | 'busy' for street line (axis 'z' | 'x', index) in a district. */
export function streetCharacter(axis, n, districtId) {
  const v = lineBase(axis, n);
  const [c, b] = CHAR_SPLIT[districtId] ?? CHAR_SPLIT.residential;
  return v < c ? 'canyon' : v < b ? 'busy' : 'steady';
}

/** Height multiplier for buildings facing a street of this character. */
export const CHAR_HEIGHT = { steady: 0.72, busy: 1.0, canyon: 1.55 };

/**
 * The nearest street centreline to (x, z) running along `axis` ('x' | 'z'):
 * {x, z} snapped onto it. Handy for street life (cars, pedestrians, trams).
 */
export function snapToStreet(x, z, axis) {
  if (axis === 'z') return { x: Math.round(x / PX) * PX, z };
  return { x, z: xStreetZ(Math.round((Z0 - z) / PZ)) };
}
