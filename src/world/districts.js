// Districts along the route. Pure data + lookups; safe in node tests.
//
//   0–500    residential mid-rise (balconies, plants, water tanks)
//   500–900  old town (narrow, shuttered, laundry lines, string lights)
//   900–1250 park + river (bridges on every street)
//   1250–1700 downtown (towers, setbacks, crosswind gaps, skybridges)
//   1700–1895 café quarter (awnings, tables, blossom trees, string lights)
//   1895–2065 her plaza (bench under string lights at s=2000, café, trees)
//   2065+    the night mix: 400 m stretches picked from the districts above
import { HER_DISTANCE } from '../core/config.js';
import { rngFor, pick } from '../core/rng.js';
import { pathFrame, projectToPath } from '../core/path.js';

// The river runs along world X, centred on the X-street j = 6 (z = -696), and
// crosses the guide on its -Z run near s = 1141. Every Z-street bridges it.
const RIVER_Z = -12 - 6 * 114;
export const RIVER = {
  z: RIVER_Z, halfWidth: 18, bankWidth: 4,
  s: projectToPath({ x: 7 * 84, z: RIVER_Z }).s, // guide s at the crossing (~1141)
};
// bridge spans (z within RIVER.z +- span), deck half-width and arch rise; s0/s1 kept for path-based callers
export const BRIDGE = { span: 26, s0: RIVER.s - 26, s1: RIVER.s + 26, halfWidth: 7.5, rise: 2.6 };
/** Bridge deck height at signed distance dz from the river's centre line (0.2 at the ends). */
export function deckHeight(dz) {
  const t = dz / BRIDGE.span;
  return 0.2 + Math.max(0, BRIDGE.rise * (1 - t * t));
}
// Her plaza: s range and lateral half-width along the guide (straight here, heading +X).
export const PLAZA = { s0: HER_DISTANCE - 105, s1: HER_DISTANCE + 65, halfWidth: 38 };
{
  const a = pathFrame(PLAZA.s0), b = pathFrame(PLAZA.s1);
  const xs = [a.point.x, b.point.x], zs = [a.point.z, b.point.z];
  for (const f of [a, b]) for (const k of [-1, 1]) { xs.push(f.point.x + f.right.x * k * PLAZA.halfWidth); zs.push(f.point.z + f.right.z * k * PLAZA.halfWidth); }
  PLAZA.rect = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
}
// The park's fountain: in the park block just south of the river, east of the guide.
export const FOUNTAIN = { x: 630, z: -759, radius: 4.2 };
{
  const p = projectToPath(FOUNTAIN);
  FOUNTAIN.s = p.s; FOUNTAIN.lateral = p.lateral;
}

// The park's pond (spec: "park lawns with paths and a pond"): shallow, with a low
// stone kerb, in the north-east lawn of the park block (6, 5) beside the guide.
export const POND = { x: 563, z: -612, radius: 6.5, kerb: 0.7, water: 0.3, top: 0.42 };

// Warm plaster / brick / stone colours (sRGB hex). Tinted by the palette.
const WARM = [0xe9d3b4, 0xe5c09a, 0xd9a88a, 0xf0dcc0, 0xd8b58e, 0xc98f74, 0xe8cdb6, 0xb9c2b0, 0xc7a58a, 0xaebac4, 0xf2ece2, 0xa86a58, 0xc9cfbf];
const OLD = [0xe0b26e, 0xcf8a5e, 0xd99a7c, 0xe8c88f, 0xb9765c, 0xe3a98e, 0xd7b98a, 0xc46f55, 0xe9dcc4, 0xa9b9a6, 0xd3a3a8];
const DOWN = [0xbfc3c8, 0xa9b2bb, 0xd2ccc2, 0x9fa9b4, 0xc8bba9, 0xb4aca4, 0xd9d4cc];
const CAFE = [0xeed6b8, 0xe4b48c, 0xd99f86, 0xf2e2c8, 0xcf9e7a, 0xe7c4a4, 0xb98a6e, 0xbfc9c0, 0xd9c6d6, 0xf4eee4];

// Facade styles understood by the window shader (materials.js).
export const STYLE = { PUNCHED: 0, SHUTTERED: 1, GLASS: 2, SHOP: 3 };

export const DISTRICTS = {
  residential: {
    id: 'residential',
    inner: [16, 19], halfA: [6, 11], halfB: [6, 10], gap: [0.6, 3.5],
    floors: [5, 9], floorH: [3.0, 3.3], styles: [STYLE.PUNCHED, STYLE.PUNCHED, STYLE.SHOP],
    colors: WARM, balconies: 0.6, setback: 0.25, roofProps: 1, rows: 3,
    avenueTrees: 0.7, laundry: 0, stringLights: 0, awnings: 0.15, tables: 0, kiosk: 0.3,
    updrafts: [1, 2], updraftTop: [36, 46], skybridge: 0, crossGaps: false,
  },
  oldtown: {
    id: 'oldtown',
    inner: [15, 16.2], halfA: [4, 8], halfB: [6, 9], gap: [0, 1.2],
    floors: [3, 6], floorH: [3.1, 3.4], styles: [STYLE.SHUTTERED],
    colors: OLD, balconies: 0.45, setback: 0.1, roofProps: 0.7, rows: 3,
    avenueTrees: 0.15, laundry: [2, 4], stringLights: [2, 4], awnings: 0.35, tables: 0.3, kiosk: 0,
    updrafts: [2, 2], updraftTop: [32, 42] /* Task 10: was [1, 2]; gaps of 90–106 m were a wall */, skybridge: 0, crossGaps: false,
  },
  park: {
    id: 'park',
    inner: [70, 76], halfA: [8, 14], halfB: [8, 12], gap: [1, 4],
    floors: [5, 10], floorH: [3.0, 3.3], styles: [STYLE.PUNCHED],
    colors: WARM, balconies: 0.3, setback: 0.2, roofProps: 0.8, rows: 2,
    avenueTrees: 0, laundry: 0, stringLights: 0, awnings: 0, tables: 0, kiosk: 0,
    updrafts: [2, 2], updraftTop: [34, 44], skybridge: 0, crossGaps: false,
  },
  downtown: {
    id: 'downtown',
    inner: [17, 20], halfA: [9, 15], halfB: [9, 15], gap: [2.5, 5],
    floors: [11, 28], floorH: [3.6, 4.0], styles: [STYLE.GLASS, STYLE.GLASS, STYLE.PUNCHED],
    colors: DOWN, balconies: 0, setback: 0.7, roofProps: 1, rows: 3,
    avenueTrees: 0.4, laundry: 0, stringLights: 0, awnings: 0.1, tables: 0, kiosk: 0.15,
    updrafts: [2, 2], updraftTop: [48, 60], skybridge: 0.35, crossGaps: true,
  },
  cafe: {
    id: 'cafe',
    inner: [15, 17], halfA: [5, 9], halfB: [6, 9], gap: [0, 2],
    floors: [3, 5], floorH: [3.1, 3.4], styles: [STYLE.SHOP],
    colors: CAFE, balconies: 0.4, setback: 0.15, roofProps: 0.6, rows: 3,
    avenueTrees: 0.8, laundry: 0, stringLights: [2, 3], awnings: 0.85, tables: 0.45, kiosk: 0,
    updrafts: [1, 2], updraftTop: [32, 42], skybridge: 0, crossGaps: false,
  },
  plaza: {
    id: 'plaza',
    inner: [40, 44], halfA: [6, 10], halfB: [7, 10], gap: [0, 2],
    floors: [4, 7], floorH: [3.1, 3.4], styles: [STYLE.SHOP, STYLE.PUNCHED],
    colors: CAFE, balconies: 0.5, setback: 0.2, roofProps: 0.6, rows: 2,
    avenueTrees: 0, laundry: 0, stringLights: 0, awnings: 0.5, tables: 0, kiosk: 0,
    updrafts: [1, 1], updraftTop: [24, 30], skybridge: 0, crossGaps: false,
  },
};

const NIGHT_MIX = ['residential', 'oldtown', 'downtown', 'cafe', 'park', 'residential', 'cafe'];
const NIGHT_START = PLAZA.s1;
const NIGHT_LEN = 400;
const nightCache = new Map();

/** District id at arc length s. */
export function districtIdAt(s) {
  if (s < 500) return 'residential';
  if (s < 900) return 'oldtown';
  if (s < 1250) return 'park';
  if (s < 1700) return 'downtown';
  if (s < PLAZA.s0) return 'cafe';
  if (s < PLAZA.s1) return 'plaza';
  const seg = Math.floor((s - NIGHT_START) / NIGHT_LEN);
  if (seg === 0) return 'cafe'; // ease out of the plaza
  let id = nightCache.get(seg);
  if (id === undefined) {
    id = pick(rngFor('nightmix', seg), NIGHT_MIX);
    if (nightCache.size > 4096) nightCache.clear();
    nightCache.set(seg, id);
  }
  return id;
}

export function districtAt(s) {
  return DISTRICTS[districtIdAt(s)];
}

/** True if s is inside the plaza stretch. */
export const inPlaza = (s) => s >= PLAZA.s0 && s < PLAZA.s1;
