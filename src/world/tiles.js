// Street-grid layout: pure, deterministic data per world tile (2 x 2 blocks
// and the streets it owns; see grid.js). No meshes here (node-safe).
// index.js streams tiles by distance; buildings.js / props.js / streetProps.js
// / ground.js turn a tile into geometry; collisions come from its colliders.
//
// Blocks are classified by their distance from the guide:
//   'city'    within the playable band (+ a margin): full buildings, streets with life
//   'massing' further out: a few simple volumes (the skyline)
//   'park'    park-district blocks in the band: lawns, trees, paths, the fountain
//   'plaza'   swallowed by her plaza; 'home' the apartment's block; 'none' beyond the fog
//
// A tile record keeps the chunk-era fields the renderers know (buildings,
// trees, lamps, strings, laundry, tables, benches, planters, fountains, poles,
// zones, winds, colliders, grid, bounds) and adds: I, J, rect, blocks,
// segments, crossings, bridges, river, streetProps, inBand.
import { CORRIDOR_HALF_WIDTH } from '../core/config.js';
import { projectToPath } from '../core/path.js';
import { rngFor, range, irange, pick, chance } from '../core/rng.js';
import { DISTRICTS, districtIdAt, RIVER, PLAZA, FOUNTAIN, POND, STYLE } from './districts.js';
import { apartmentBuildings, plazaLayout, APT } from './landmarks.js';
import { makeBuilding, buildColliders, at } from './chunks.js';
import {
  PX, PZ, HS, blockRect, tileRect, zStreetX, xStreetZ, zStreetExists,
  streetCharacter, CHAR_HEIGHT,
} from './grid.js';
import { generateTileWinds } from './windSources.js';
import { CITY } from '../cities/index.js';
import { HOOKS } from '../cities/hooks.js';
import { HER_DISTANCE } from '../core/config.js';

export const BAND = CORRIDOR_HALF_WIDTH;   // 140
export const CITY_MARGIN = 45;            // blocks reaching within BAND + this are 'city'
export const SKYLINE_LAT = 560;           // massing out to here; nothing beyond (fog)
export const RIVER_CLEAR = RIVER.halfWidth + RIVER.bankWidth + 2; // blocks keep this far from the river centre

// Per-district building extras (rich-detail contract fields).
const EXTRAS = {
  residential: { materials: ['brick', 'stucco', 'stucco', 'brick'], shop: 0.3, fire: 0.35, flowers: [0.2, 0.7], roofs: ['tanks', 'garden', 'solar', 'plain', 'chimneys'] },
  oldtown: { materials: ['stone', 'stucco', 'stucco', 'brick'], shop: 0.55, fire: 0.1, flowers: [0.5, 1], roofs: ['chimneys', 'chimneys', 'tanks', 'garden', 'plain'] },
  park: { materials: ['stucco', 'brick'], shop: 0.15, fire: 0.2, flowers: [0.3, 0.8], roofs: ['garden', 'solar', 'plain', 'tanks'] },
  downtown: { materials: ['glass', 'glass', 'stone', 'brick'], shop: 0.35, fire: 0.05, flowers: [0, 0.2], roofs: ['tanks', 'plain', 'solar', 'skylights'] },
  cafe: { materials: ['stucco', 'brick', 'stucco', 'stone'], shop: 0.85, fire: 0.15, flowers: [0.5, 1], roofs: ['garden', 'skylights', 'chimneys', 'plain'] },
  plaza: { materials: ['stucco', 'stone'], shop: 0.7, fire: 0, flowers: [0.6, 1], roofs: ['garden', 'skylights', 'plain'] },
};
// floor caps (the canyons stay climbable: ~85 m at most)
const FLOOR_CAP = { residential: 12, oldtown: 8, park: 12, downtown: 22, cafe: 7, plaza: 7 };

// ------------------------------------------------------------- rect helpers
const area = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.z1 - r.z0);
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
export const inRect = (r, x, z) => x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1;

/** Pieces of a minus b (axis-aligned rects). */
export function subtractRect(a, b) {
  if (!overlaps(a, b)) return [a];
  const out = [];
  if (b.x0 > a.x0) out.push({ x0: a.x0, x1: b.x0, z0: a.z0, z1: a.z1 });
  if (b.x1 < a.x1) out.push({ x0: b.x1, x1: a.x1, z0: a.z0, z1: a.z1 });
  const x0 = Math.max(a.x0, b.x0), x1 = Math.min(a.x1, b.x1);
  if (b.z0 > a.z0) out.push({ x0, x1, z0: a.z0, z1: b.z0 });
  if (b.z1 < a.z1) out.push({ x0, x1, z0: b.z1, z1: a.z1 });
  return out.filter((r) => r.x1 - r.x0 > 1e-6 && r.z1 - r.z0 > 1e-6);
}

/** The biggest single rect left of a after removing b (keeps one side). */
function clipKeep(a, b) {
  if (!overlaps(a, b)) return a;
  const opts = [
    { ...a, x1: Math.min(a.x1, b.x0) }, { ...a, x0: Math.max(a.x0, b.x1) },
    { ...a, z1: Math.min(a.z1, b.z0) }, { ...a, z0: Math.max(a.z0, b.z1) },
  ];
  let best = null;
  for (const o of opts) if (o.x1 > o.x0 && o.z1 > o.z0 && (!best || area(o) > area(best))) best = o;
  return best;
}

export const RIVER_RECT = { x0: -1e7, x1: 1e7, z0: RIVER.z - RIVER_CLEAR, z1: RIVER.z + RIVER_CLEAR };
export const PLAZA_RECT = { ...PLAZA.rect };
const PLAZA_KEEP = { x0: PLAZA.rect.x0 - 2, x1: PLAZA.rect.x1 + 2, z0: PLAZA.rect.z0 - 2, z1: PLAZA.rect.z1 + 2 };
export const HOME_RECT = { x0: -PX + HS, x1: PX - HS, z0: 0, z1: PZ - 2 * HS };

// ----------------------------------------------------------------- blocks
const blockCache = new Map();

/** Guide relation of a rect: s at the centre, the smallest |lateral| over centre, corners, edge midpoints. */
function guideOf(r) {
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const c = projectToPath({ x: cx, z: cz });
  let minLat = Math.abs(c.lateral);
  for (const [x, z] of [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1], [cx, r.z0], [cx, r.z1], [r.x0, cz], [r.x1, cz]]) {
    minLat = Math.min(minLat, Math.abs(projectToPath({ x, z }).lateral));
  }
  return { s: c.s, lat: c.lateral, minLat };
}

/**
 * Block (i, j): {i, j, rect (clipped), kind, district, s, lat, minLat,
 * buildings, trees, benches, lamps, fountains, zones}.
 */
export function blockLayout(i, j) {
  const key = `${i},${j}`;
  let b = blockCache.get(key);
  if (b) return b;
  const raw = blockRect(i, j);
  const g = guideOf(raw);
  let district = districtIdAt(Math.max(0, g.s));
  let kind;
  let rect = raw;
  if (j === -1 && (i === -1 || i === 0)) { kind = 'home'; rect = HOME_RECT; }
  else if (g.minLat > SKYLINE_LAT) kind = 'none';
  else if (g.minLat > BAND + CITY_MARGIN) kind = 'massing';
  else if (district === 'park' && g.minLat < BAND) kind = 'park';
  else kind = 'city';
  if (kind !== 'home' && kind !== 'none') {
    rect = clipKeep(rect, RIVER_RECT);
    if (overlaps(rect, PLAZA_KEEP)) {
      rect = clipKeep(rect, PLAZA_KEEP);
      if (!rect || rect.x1 - rect.x0 < 18 || rect.z1 - rect.z0 < 18) { kind = 'plaza'; rect = clipKeep(raw, RIVER_RECT); }
    }
  }
  if (district === 'park' && kind === 'city') district = 'park';
  b = {
    i, j, rect, raw, kind, district, s: g.s, lat: g.lat, minLat: g.minLat,
    buildings: [], trees: [], benches: [], lamps: [], fountains: [], zones: [], planters: [],
  };
  const r = rngFor('block', i, j);
  if (kind === 'city') { if (!HOOKS.block?.(b, r, cityApi)) cityBlock(b, r); }
  else if (kind === 'massing') { if (!HOOKS.massing?.(b, r, cityApi)) massingBlock(b, r); }
  else if (kind === 'park') { parkBlock(b, r); HOOKS.park?.(b, r, cityApi); }
  else if (kind === 'home' && i === -1) { if (!HOOKS.home?.(b, r, cityApi)) homeBlock(b, r); } // (generated once, split by tile)
  if (blockCache.size > 3000) blockCache.clear();
  blockCache.set(key, b);
  return b;
}

/** Height (m) of the tallest building of the block within dist of (x, z) (0 if none). */
export function blockHeightNear(blk, x, z, dist = 1e9) {
  let h = 0;
  for (const b of blk.buildings) {
    if (b.obstacle) continue;
    const dx = Math.max(0, Math.abs(x - b.cx) - (Math.abs(b.ax) * b.halfA + Math.abs(b.az) * b.halfB));
    const dz = Math.max(0, Math.abs(z - b.cz) - (Math.abs(b.az) * b.halfA + Math.abs(b.ax) * b.halfB));
    if (Math.hypot(dx, dz) <= dist) h = Math.max(h, b.top);
  }
  return h;
}

// side records: which street a side of a block faces
function sides(blk) {
  const { i, j, district } = blk;
  return {
    W: { axis: 'z', n: i, char: streetCharacter('z', i, district) },
    E: { axis: 'z', n: i + 1, char: streetCharacter('z', i + 1, district) },
    N: { axis: 'x', n: j + 1, char: streetCharacter('x', j + 1, district) }, // z0 side (toward -Z)
    S: { axis: 'x', n: j, char: streetCharacter('x', j, district) },         // z1 side
  };
}

function lotBuilding(blk, r, d, ex, o) {
  const id = blk.district;
  const charK = CHAR_HEIGHT[o.char] ?? 1;
  let floors = Math.round(irange(r, d.floors[0], d.floors[1]) * charK * range(r, 0.88, 1.12));
  floors = Math.max(2, Math.min(FLOOR_CAP[id] ?? 12, floors));
  if (id === 'plaza') floors = Math.min(floors, 7);
  const floorH = range(r, d.floorH[0], d.floorH[1]);
  const material = pick(r, ex.materials);
  let style = pick(r, d.styles);
  if (material === 'glass') style = STYLE.GLASS;
  else if (style === STYLE.GLASS) style = STYLE.PUNCHED;
  const shop = o.row === 1 && style !== STYLE.GLASS && chance(r, ex.shop);
  if (shop && style === STYLE.PUNCHED && chance(r, 0.5)) style = STYLE.SHOP;
  const setbacks = [], shrink = [];
  if (floors >= 6 && chance(r, d.setback)) {
    const nTiers = id === 'downtown' && floors > 16 ? irange(r, 2, 3) : 1;
    let at0 = Math.round(floors * range(r, 0.45, 0.7));
    for (let k = 0; k < nTiers && at0 < floors - 1; k++) {
      setbacks.push(at0);
      shrink.push([range(r, 0.5, 3), range(r, 1.5, 4)]);
      at0 += Math.max(2, Math.round((floors - at0) * range(r, 0.4, 0.6)));
    }
  }
  const roofKind = pick(r, ex.roofs);
  const b = makeBuilding({
    cx: o.cx, cz: o.cz, ax: o.ax, az: o.az, halfA: o.halfA, halfB: o.halfB,
    floors, floorH, setbacks, shrink, style,
    color: pick(r, d.colors), seed: Math.floor(r() * 65536),
    winW: style === STYLE.GLASS ? range(r, 0.78, 0.9) : range(r, 0.42, 0.62),
    winH: style === STYLE.GLASS ? range(r, 0.62, 0.72) : range(r, 0.5, 0.64),
    row: o.row, side: o.side, s: blk.s,
    balconies: o.row === 1 && style !== STYLE.GLASS && chance(r, d.balconies),
    roof: {
      tank: roofKind === 'tanks' && floors < 16,
      antenna: chance(r, (id === 'downtown' ? 0.6 : 0.25) * d.roofProps),
      ac: irange(r, 0, Math.round(4 * d.roofProps)),
      solar: roofKind === 'solar',
      garden: roofKind === 'garden',
      seed: Math.floor(r() * 65536),
    },
    awning: o.row === 1 && (shop || style === STYLE.SHOP || style === STYLE.SHUTTERED) && chance(r, Math.max(d.awnings, shop ? 0.6 : 0))
      ? { color: pick(r, [0xc8574a, 0x3f7a6a, 0xe2b04a, 0x5a6fa8, 0xd98b6a, 0x8a4a6a]), stripes: chance(r, 0.6) }
      : null,
    shopfront: shop, roofKind, fireEscape: o.row === 1 && material === 'brick' && chance(r, ex.fire * 2),
    flowerBoxes: style === STYLE.GLASS ? 0 : 0.2 + 0.3 * range(r, ex.flowers[0], ex.flowers[1]), material, // 0.2-0.5 (G-Detail)
    street: o.street, block: [blk.i, blk.j],
  });
  return b;
}

// Stepped setback (I1): neighbouring lots in a row are independent draws, so a
// tall lot can rise 8-12 m straight up from a low neighbour's roof line; a plane
// skimming the low roofs meets that end face square on. Past STEP_UP the taller
// lot is split post hoc (no rng draws: the rest of the city is unchanged): a
// lower tier up to the neighbour's top plus a floor, and the rest set back
// (its end faces SETBACK_A m in, its street front SETBACK_FRONT m back).
export const STEP_UP = 6;
const SETBACK_A = 3, SETBACK_FRONT = 6;

function stepBack(b, h) {
  if (b.tiers.length !== 1 || b.floors < 4) return;
  const t = b.tiers[0];
  const k = Math.min(b.floors - 2, Math.max(1, Math.round((h - b.base) / b.floorH) + 1));
  const y = b.base + k * b.floorH;
  const ha = Math.max(3, t.halfA - SETBACK_A), hb = Math.max(3, t.halfB - SETBACK_FRONT / 2);
  // the front steps back, the back wall stays (makeBuilding's setback convention)
  b.frontTop = t.y1; // the original street-face height (layout draws that read it stay as they were)
  b.tiers = [{ ...t, y1: y }, { halfA: ha, halfB: hb, offA: t.offA, offB: t.offB + (b.side || 0) * (t.halfB - hb), y0: y, y1: t.y1 }];
}

/** Soften a step-up between neighbours a, b in one row (b.top is unchanged). */
export function softenStep(a, b) {
  if (b.top - a.top > STEP_UP) stepBack(b, a.top);
  else if (a.top - b.top > STEP_UP) stepBack(a, b.top);
}

/** Street-face height a layout draw reads (as before any stepped setback). */
const frontTop = (b) => b.frontTop ?? b.tiers[0].y1;

/** Perimeter lots facing the four streets (the corners belong to the long W/E rows). */
function cityBlock(blk, r) {
  const d = DISTRICTS[blk.district];
  const ex = EXTRAS[blk.district] ?? EXTRAS.residential;
  const R = blk.rect;
  const W = R.x1 - R.x0, D = R.z1 - R.z0;
  const S = sides(blk);
  const maxDepthWE = Math.min(26, W / 2 - 1.5);
  const depthW = range(r, Math.min(11, maxDepthWE), maxDepthWE);
  const depthE = range(r, Math.min(11, maxDepthWE), maxDepthWE);
  const rowAlong = (side, x, depth, sideSign) => {
    let z = R.z0 + range(r, 0, 1.5), prev = null;
    while (z < R.z1 - 6) {
      let len = 2 * range(r, d.halfA[0], d.halfA[1]);
      if (z + len > R.z1 - 0.3) {
        if (R.z1 - z < 6) break;
        len = R.z1 - z - 0.3;
      }
      // a remainder too short for a building: stretch this one to the corner
      if (R.z1 - (z + len) < 7 && R.z1 - z < 40) len = R.z1 - z - 0.3;
      const nb = lotBuilding(blk, r, d, ex, {
        cx: x, cz: z + len / 2, ax: 0, az: -1, halfA: len / 2, halfB: depth / 2,
        side: sideSign, row: 1, char: side.char, street: side,
      });
      if (prev) softenStep(prev, nb);
      blk.buildings.push(nb);
      prev = nb;
      z += len + range(r, d.gap[0], d.gap[1]);
    }
  };
  rowAlong(S.W, R.x0 + depthW / 2, depthW, 1);
  rowAlong(S.E, R.x1 - depthE / 2, depthE, -1);
  // short sides between the long rows
  const xa = R.x0 + depthW + 0.6, xb = R.x1 - depthE - 0.6;
  if (xb - xa > 6) {
    const maxDepthNS = Math.min(24, D / 2 - 2);
    for (const [side, sign] of [[S.N, 1], [S.S, -1]]) {
      const depth = range(r, Math.min(10, maxDepthNS), maxDepthNS);
      const zc = sign > 0 ? R.z0 + depth / 2 : R.z1 - depth / 2;
      let x = xa, prev = null;
      while (x < xb - 5) {
        let len = Math.min(xb - x, 2 * range(r, d.halfA[0], d.halfA[1]));
        if (xb - (x + len) < 6) len = xb - x;
        const nb = lotBuilding(blk, r, d, ex, {
          cx: x + len / 2, cz: zc, ax: 1, az: 0, halfA: len / 2, halfB: depth / 2,
          side: sign, row: 1, char: side.char, street: side,
        });
        if (prev) softenStep(prev, nb);
        blk.buildings.push(nb);
        prev = nb;
        x += len + range(r, 0.4, 2);
      }
    }
  }
  // a courtyard tree or two (seen from above)
  const cxm = (xa + xb) / 2, czm = (R.z0 + R.z1) / 2;
  if (xb - xa > 10 && chance(r, 0.55)) {
    for (let k = irange(r, 1, 2); k > 0; k--) {
      blk.trees.push({
        x: cxm + range(r, -3, 3), z: czm + range(r, -D / 6, D / 6), y: 0.12, s: blk.s,
        h: range(r, 6, 8.5), r: range(r, 2.2, 3), kind: pick(r, CITY.trees?.court ?? ['round', 'round', 'tall', 'blossom']), seed: Math.floor(r() * 65536),
      });
    }
  }
}

/** A few simple volumes per far block: the skyline. */
function massingBlock(blk, r) {
  const d = DISTRICTS[blk.district] ?? DISTRICTS.residential;
  const R = blk.rect;
  const n = irange(r, 2, 3);
  const D = (R.z1 - R.z0) / n;
  for (let k = 0; k < n; k++) {
    const z0 = R.z0 + k * D + 0.5, z1 = R.z0 + (k + 1) * D - 0.5;
    const floors = Math.max(3, Math.min(FLOOR_CAP[blk.district] ?? 12, Math.round(irange(r, d.floors[0], d.floors[1]) * range(r, 0.7, 1.3))));
    const style = pick(r, d.styles);
    blk.buildings.push(makeBuilding({
      cx: (R.x0 + R.x1) / 2, cz: (z0 + z1) / 2, ax: 0, az: -1, halfA: (z1 - z0) / 2, halfB: (R.x1 - R.x0) / 2 - 0.5,
      floors, floorH: range(r, d.floorH[0], d.floorH[1]), style,
      color: pick(r, d.colors), seed: Math.floor(r() * 65536),
      winW: style === STYLE.GLASS ? 0.85 : range(r, 0.45, 0.6), winH: style === STYLE.GLASS ? 0.66 : range(r, 0.5, 0.62),
      row: 3, side: 1, s: blk.s, lod: 2, roofKind: 'plain', block: [blk.i, blk.j],
    }));
  }
}

/** Lawns with paths crossing at the centre (the fountain sits on one crossing). */
function parkBlock(blk, r) {
  const R = blk.rect;
  const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  const fountainHere = CITY.fountains && inRect(R, FOUNTAIN.x, FOUNTAIN.z);
  const PATH = 2.6; // half width of the gravel paths
  if (fountainHere) {
    blk.fountains.push({ x: FOUNTAIN.x, z: FOUNTAIN.z, r: FOUNTAIN.radius, y: 0.2 });
    blk.zones.push({ type: 'fountain', x: FOUNTAIN.x, z: FOUNTAIN.z, r: FOUNTAIN.radius + 0.4 });
  }
  // trees: a jittered grid over the lawns, off the paths
  for (let x = R.x0 + 5; x < R.x1 - 3; x += 8.5) {
    for (let z = R.z0 + 5; z < R.z1 - 3; z += 8.5) {
      if (!chance(r, 0.58)) continue;
      const tx = x + range(r, -2.5, 2.5), tz = z + range(r, -2.5, 2.5);
      if (Math.abs(tx - cx) < PATH + 3 || Math.abs(tz - cz) < PATH + 3) continue;
      if (Math.hypot(tx - FOUNTAIN.x, tz - FOUNTAIN.z) < FOUNTAIN.radius + 7) continue;
      blk.trees.push({
        x: tx, z: tz, y: 0.2, s: blk.s,
        h: range(r, 6, 11), r: range(r, 2.4, 3.8),
        kind: pick(r, CITY.trees?.park ?? ['round', 'round', 'tall', 'blossom', 'wide']), seed: Math.floor(r() * 65536),
      });
    }
  }
  // lamps and benches along the paths
  for (const t of [-0.3, 0.3]) {
    const lz = cz + t * (R.z1 - R.z0);
    blk.lamps.push({ x: cx + PATH + 0.5, z: lz, dx: -1, dz: 0, h: 4.6, s: blk.s, park: true });
    const lx = cx + t * (R.x1 - R.x0);
    blk.lamps.push({ x: lx, z: cz - PATH - 0.5, dx: 0, dz: 1, h: 4.6, s: blk.s, park: true });
    if (chance(r, 0.7)) blk.benches.push({ x: cx - PATH - 0.9, z: lz + 4, ax: 0, az: -1, facing: 1 });
    if (chance(r, 0.6)) blk.benches.push({ x: lx + 4, z: cz + PATH + 0.9, ax: 1, az: 0, facing: -1 });
  }
  // the pond: after every draw above (the trees on it are taken away, not skipped,
  // so the rest of the park draws exactly as before)
  if (inRect(R, POND.x, POND.z)) {
    blk.ponds = [{ ...POND }];
    // a letter on the open water (not the kerb) lands in the pond; water is no wall
    blk.zones.push({ type: 'pond', x: POND.x, z: POND.z, r: POND.radius, water: POND.water });
    blk.trees = blk.trees.filter((t) => Math.hypot(t.x - POND.x, t.z - POND.z) > POND.radius + POND.kerb + t.r * 0.6);
    blk.benches = blk.benches.filter((b) => Math.hypot(b.x - POND.x, b.z - POND.z) > POND.radius + POND.kerb + 1.2);
  }
}

/** The apartment trio at the end of the avenue, with a row of neighbours along the cross street. */
function homeBlock(blk, r) {
  const d = DISTRICTS.residential;
  const ex = EXTRAS.residential;
  blk.buildings.push(...apartmentBuildings(makeBuilding).map((b) => ({ ...b, block: [-1, -1], roofKind: b.landmark === 'apartment' ? 'tanks' : 'garden' })));
  const R = HOME_RECT;
  const edge = APT.width / 2 + 2 * 9.4 + 0.1; // the neighbours' outer walls
  for (const sgn of [-1, 1]) {
    // front row along the cross street, facing -Z
    let x = edge + 0.6;
    while (x < R.x1 - 6) {
      const len = Math.min(R.x1 - x - 0.3, 2 * range(r, 6, 10));
      const cx = sgn * (x + len / 2);
      blk.buildings.push(lotBuilding({ ...blk, district: 'residential' }, r, d, ex, {
        cx, cz: 8, ax: 1, az: 0, halfA: len / 2, halfB: 8, side: 1, row: 1, char: 'steady', street: { axis: 'x', n: 0, char: 'steady' },
      }));
      x += len + range(r, 0.6, 2.5);
    }
    // behind: a quieter row (seen from the window as roofs)
    blk.buildings.push(lotBuilding({ ...blk, district: 'residential' }, r, d, ex, {
      cx: sgn * 42, cz: 62, ax: 0, az: -1, halfA: 22, halfB: 14, side: sgn, row: 2, char: 'steady', street: null,
    }));
  }
}

// --------------------------------------------------------------- streets
/**
 * A street segment between two intersections: Z-street (i, j) runs along x =
 * i*PX between X-streets j and j+1; X-street (i, j) runs along z = xStreetZ(j)
 * between Z-streets i and i+1. Returns its frame (start, unit along, right),
 * length, the two blocks it separates, district and character.
 */
export function segmentOf(axis, i, j) {
  if (axis === 'z') {
    const x = zStreetX(i), za = xStreetZ(j + 1) + HS, zb = xStreetZ(j) - HS;
    return {
      axis, i, j, line: i, x0: x - HS, x1: x + HS, z0: za, z1: zb,
      ox: x, oz: zb, ax: 0, az: -1, rx: 1, rz: 0, len: zb - za, cx: x, cz: (za + zb) / 2,
      left: [i - 1, j], right: [i, j],
    };
  }
  const z = xStreetZ(j), xa = zStreetX(i) + HS, xb = zStreetX(i + 1) - HS;
  return {
    axis, i, j, line: j, x0: xa, x1: xb, z0: z - HS, z1: z + HS,
    ox: xa, oz: z, ax: 1, az: 0, rx: 0, rz: 1, len: xb - xa, cx: (xa + xb) / 2, cz: z,
    left: [i, j], right: [i, j - 1],
  };
}

/** World point on a segment: t metres along it, lat to its right. */
export const segPoint = (g, t, lat) => ({ x: g.ox + g.ax * t + g.rx * lat, z: g.oz + g.az * t + g.rz * lat });

function facingBuildingAt(blk, g, t, sideSign) {
  // a front-row building of blk whose street face lines this segment at t
  const p = segPoint(g, t, 0);
  for (const b of blk.buildings) {
    if (b.row !== 1 || b.obstacle || b.landmark) continue;
    if (Math.abs(b.ax * g.ax + b.az * g.az) < 0.9) continue; // runs along the street
    const along = (p.x - b.cx) * b.ax + (p.z - b.cz) * b.az;
    if (Math.abs(along) > b.halfA - 1) continue;
    // its face is on the street side
    const lat = (b.cx - g.ox) * g.rx + (b.cz - g.oz) * g.rz;
    if (Math.sign(lat) !== sideSign) continue;
    if (Math.abs(lat) - b.halfB > HS + 1) continue;
    return { b, face: sideSign * (Math.abs(lat) - b.halfB) };
  }
  return null;
}

/** Street life and furniture for one owned segment (into tile). */
function streetscape(tile, g, r) {
  const L = blockLayout(...g.left), Rb = blockLayout(...g.right);
  const pr = projectToPath({ x: g.cx, z: g.cz });
  const id = districtIdAt(Math.max(0, pr.s));
  const d = DISTRICTS[id];
  g.district = id;
  g.char = streetCharacter(g.axis, g.line, id);
  g.s = pr.s; g.lat = pr.lateral;
  const live = (L.kind === 'city' || L.kind === 'home' || L.kind === 'park' || L.kind === 'plaza')
    || (Rb.kind === 'city' || Rb.kind === 'home' || Rb.kind === 'park' || Rb.kind === 'plaza');
  g.live = live;
  if (!live) return;
  const park = id === 'park';
  const onRiver = (t, lat) => {
    const p = segPoint(g, t, lat);
    return Math.abs(p.z - RIVER.z) < RIVER_CLEAR + 1 || inRect(PLAZA_KEEP, p.x, p.z);
  };
  // streetlights, both sides, staggered
  const phase = range(r, 4, 26);
  for (let t = phase; t < g.len - 3; t += 30) {
    for (const side of [-1, 1]) {
      const tt = t + (side > 0 ? 15 : 0);
      if (tt > g.len - 3 || onRiver(tt, side * 8.4)) continue;
      const p = segPoint(g, tt, side * 8.4);
      tile.lamps.push({ x: p.x, z: p.z, dx: -side * g.rx, dz: -side * g.rz, h: park ? 4.8 : 6.2, s: g.s, park });
    }
  }
  // avenue trees
  for (const side of [-1, 1]) {
    for (let t = range(r, 3, 9); t < g.len - 3; t += range(r, 11, 16)) {
      if (!chance(r, park ? 0.8 : d.avenueTrees) || onRiver(t, side * 10)) continue;
      const p = segPoint(g, t, side * range(r, 9.6, 10.4));
      if (tile.lamps.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < 3.5)) continue;
      const small = id === 'downtown';
      tile.trees.push({
        x: p.x, z: p.z, y: 0, s: g.s,
        h: small ? range(r, 5.5, 7) : range(r, 6.5, 9.5),
        r: small ? range(r, 1.8, 2.4) : range(r, 2.2, 3.0),
        kind: (id === 'cafe' || park) && chance(r, 0.5) ? 'blossom' : pick(r, CITY.trees?.avenue ?? ['round', 'round', 'tall']),
        seed: Math.floor(r() * 65536),
      });
    }
  }
  // café tables in front of shops
  for (const [blk, side] of [[L, -1], [Rb, 1]]) {
    for (const b of blk.buildings) {
      if (b.row !== 1 || b.obstacle || !(b.style === STYLE.SHOP || b.shopfront) || b.street?.axis !== g.axis || b.street?.n !== g.line) continue;
      if (!chance(r, Math.max(d.tables, b.shopfront ? 0.25 : 0))) continue;
      const tb = (b.cx - g.ox) * g.ax + (b.cz - g.oz) * g.az;
      if (tb < 2 || tb > g.len - 2) continue;
      const n = irange(r, 2, 3);
      for (let k = 0; k < n; k++) {
        const t = tb + (k - (n - 1) / 2) * 3.2;
        const p = segPoint(g, t, side * range(r, 9.8, 10.6));
        const seed = Math.floor(r() * 65536), umbrella = chance(r, 0.4);
        // her plaza is hand-made, and no tables on the quays (M3)
        if (Math.abs(p.z - RIVER.z) < RIVER_CLEAR + 1 || inRect(PLAZA_KEEP, p.x, p.z)) continue;
        tile.tables.push({ x: p.x, z: p.z, seed, umbrella });
        tile.zones.push({ type: 'cafe', x: p.x, z: p.z, r: 2.4 });
      }
    }
  }
  // the odd bench on the sidewalk
  if (chance(r, 0.45)) {
    const side = chance(r, 0.5) ? 1 : -1;
    const t = range(r, 8, g.len - 8);
    if (!onRiver(t, side * 10.8)) {
      const p = segPoint(g, t, side * 10.8);
      tile.benches.push({ x: p.x, z: p.z, ax: g.ax, az: g.az, facing: -side });
    }
  }
  overheadLines(tile, g, L, Rb, d, r);
  obstacles(tile, g, L, Rb, d, id, r);
  streetPropsFor(tile, g, L, Rb, id, r);
  HOOKS.street?.(tile, g, r, { ...cityApi, blocked: (p) => Math.abs(p.z - RIVER.z) < RIVER_CLEAR + 1 || inRect(PLAZA_KEEP, p.x, p.z) });
}

/** Laundry lines (old town) and string lights (old town, café quarter) across the street. */
function overheadLines(tile, g, L, Rb, d, r) {
  const tries = (spec) => (Array.isArray(spec) ? irange(r, spec[0], spec[1]) : 0);
  const span = (kind, n, yLo, yHi) => {
    for (let k = 0; k < n; k++) {
      const t = (k + range(r, 0.15, 0.85)) * (g.len / n);
      const A = facingBuildingAt(L, g, t, -1), B = facingBuildingAt(Rb, g, t + range(r, -3, 3), 1);
      if (!A || !B) continue;
      const maxY = Math.min(frontTop(A.b), frontTop(B.b)) - (A.b.form ? 0.6 : 1.2);
      if (maxY < yLo) continue;
      const y0 = range(r, yLo, Math.min(yHi, maxY));
      const y1 = Math.min(maxY, Math.max(yLo, y0 + range(r, -1.5, 1.5)));
      const pa = segPoint(g, t, A.face + 0.1), pb = segPoint(g, t + range(r, -5, 5), B.face - 0.1);
      const line = { x0: pa.x, y0, z0: pa.z, x1: pb.x, y1, z1: pb.z, sag: kind === 'laundry' ? range(r, 0.8, 1.4) : range(r, 0.6, 1.1), collide: true, seed: Math.floor(r() * 65536), warm: chance(r, 0.7) };
      // a stepped-back front is lower than the draws assumed: hang the line lower
      // (no line in the air), or leave it out if there is no room
      const frontY = Math.min(A.b.tiers[0].y1, B.b.tiers[0].y1) - (A.b.form ? 0.6 : 1.2);
      if (frontY < maxY) {
        if (frontY < yLo) continue;
        line.y0 = Math.min(line.y0, frontY); line.y1 = Math.min(line.y1, frontY);
      }
      (kind === 'laundry' ? tile.laundry : tile.strings).push(line);
    }
  };
  span('laundry', tries(d.laundry), 7, 17);
  span('string', tries(d.stringLights), CITY.stringY, 10);
}

/** A building seed from its place in the world: the same look whenever its tile is regenerated (M2). */
const placeSeed = (x, z) => ((Math.round(x * 4) * 73856093) ^ (Math.round(z * 4) * 19349663)) & 0xffff;

/** Gentle deliberate obstacles: a kiosk in the street, downtown skybridges. */
function obstacles(tile, g, L, Rb, d, id, r) {
  if (id !== 'plaza' && chance(r, d.kiosk * 0.6) && g.len > 50 && !onTram(g)) {
    const t = range(r, 18, g.len - 18);
    const p = segPoint(g, t, 0);
    if (Math.abs(p.z - RIVER.z) > RIVER_CLEAR + 8 && Math.hypot(p.x, p.z) > 60) {
      tile.buildings.push(makeBuilding({
        cx: p.x, cz: p.z, ax: g.ax, az: g.az, halfA: range(r, 2.2, 3), halfB: 1.3,
        floors: 1, floorH: 3.0, style: STYLE.SHOP, color: pick(r, [0x3f6b5e, 0x7a4a3a, 0x4a5a7a]),
        winW: 0.7, winH: 0.6, row: 0, side: 0, s: g.s, obstacle: true, landmark: 'kiosk', roof: null, seed: placeSeed(p.x, p.z),
      }));
      const a = segPoint(g, t - 5, 0), b = segPoint(g, t + 5, 0);
      tile.planters.push({ x: a.x, z: a.z, ax: g.ax, az: g.az, w: 3 });
      tile.planters.push({ x: b.x, z: b.z, ax: g.ax, az: g.az, w: 3 });
    }
  }
  if (g.char === 'canyon' && chance(r, d.skybridge)) {
    for (let t = 15; t < g.len - 15; t += 6) {
      const A = facingBuildingAt(L, g, t, -1), B = facingBuildingAt(Rb, g, t, 1);
      if (!A || !B || frontTop(A.b) < 26 || frontTop(B.b) < 26) continue;
      const y0 = range(r, 13, 17);
      if (Math.min(A.b.tiers[0].y1, B.b.tiers[0].y1) < y0 + 4.5) break; // a stepped-back front: no bridge
      const c = segPoint(g, t, (A.face + B.face) / 2);
      const hb = (B.face - A.face) / 2 + 0.6;
      tile.buildings.push(makeBuilding({
        cx: c.x, cz: c.z, ax: g.ax, az: g.az, halfA: 2.4, halfB: hb,
        floors: 1, floorH: 3.4, style: STYLE.GLASS, color: 0xc9ccd2, winW: 0.86, winH: 0.66,
        tiers: [{ halfA: 2.4, halfB: hb, offA: 0, offB: 0, y0, y1: y0 + 3.6 }],
        base: y0, row: 0, side: 0, s: g.s, obstacle: true, landmark: 'skybridge', bridge: true, seed: placeSeed(c.x, c.z),
      }));
      break;
    }
  }
}

/** New street furniture for G-Detail's streetProps.js (kinds not drawn by props.js). */
function streetPropsFor(tile, g, L, Rb, id, r) {
  const put = (kind, t, lat, rotY, variant = irange(r, 0, 3), y = 0) => {
    if (t < 1 || t > g.len - 1) return;
    const p = segPoint(g, t, lat);
    if (Math.abs(p.z - RIVER.z) < RIVER_CLEAR + 1) return;
    if (inRect(PLAZA_KEEP, p.x, p.z)) return;
    tile.streetProps.push({ kind, x: p.x, y, z: p.z, rotY, variant });
  };
  const yawAlong = Math.atan2(-g.ax, -g.az); // rotY that turns -Z onto the street direction
  const faceStreet = (side) => yawAlong + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
  for (const side of [-1, 1]) {
    if (chance(r, 0.6)) put('hydrant', range(r, 6, g.len - 6), side * 7.9, faceStreet(side));
    if (chance(r, 0.35)) put('mailbox', range(r, 6, g.len - 6), side * 8.2, faceStreet(side));
    for (let k = irange(r, 0, 2); k > 0; k--) put('puddle', range(r, 4, g.len - 4), side * range(r, 5.5, 7.2), range(r, 0, Math.PI));
  }
  for (let k = irange(r, 1, 2); k > 0; k--) put('manhole', range(r, 8, g.len - 8), range(r, -4, 4), range(r, 0, Math.PI));
  const side = chance(r, 0.5) ? 1 : -1;
  if ((id === 'residential' || id === 'downtown') && chance(r, 0.3)) put('busStop', range(r, 20, g.len - 20), side * 9.6, faceStreet(side));
  if ((id === 'downtown' || id === 'cafe') && chance(r, 0.3)) put('newsStand', range(r, 10, g.len - 10), -side * 10.2, faceStreet(-side));
  if (id === 'oldtown') {
    for (let k = irange(r, 0, 3); k > 0; k--) put('marketStall', range(r, 8, g.len - 8), side * 10, faceStreet(side));
  }
  // bikes leaning by shops
  for (const [blk, sd] of [[L, -1], [Rb, 1]]) {
    for (const b of blk.buildings) {
      if (!b.shopfront || b.street?.axis !== g.axis || b.street?.n !== g.line || !chance(r, 0.35)) continue;
      const tb = (b.cx - g.ox) * g.ax + (b.cz - g.oz) * g.az;
      put('bike', tb + range(r, -b.halfA + 1.5, b.halfA - 1.5), sd * 11, yawAlong + (chance(r, 0.5) ? 0 : Math.PI));
    }
  }
  if (onTram(g)) {
    // a stop beside the rails on each block of the tram's run
    const mid = segPoint(g, g.len / 2, 0);
    if (mid.z <= TRAM_LINE.z0 && mid.z >= TRAM_LINE.z1) put('tramStop', g.len / 2, chance(r, 0.5) ? 4.2 : -4.2, yawAlong);
  }
}

/** The avenue with the slow tram (life.js runs it): x = 0 from the apartment, z -40 to -520. */
export const TRAM_LINE = { axis: 'z', n: 0, z0: -40, z1: -520 };
const onTram = (g) => {
  if (!CITY.life.tram) return false;
  if (g.axis !== TRAM_LINE.axis || g.line !== TRAM_LINE.n) return false;
  const a = segPoint(g, 0, 0), b = segPoint(g, g.len, 0);
  return Math.max(a.z, b.z) > TRAM_LINE.z1 && Math.min(a.z, b.z) < TRAM_LINE.z0;
};

/** Intersection furniture: signposts at a corner. */
function crossingProps(tile, c, r) {
  if (chance(r, 0.5)) {
    const sx = chance(r, 0.5) ? 1 : -1, sz = chance(r, 0.5) ? 1 : -1;
    tile.streetProps.push({ kind: 'signpost', x: c.x + sx * 8.6, y: 0, z: c.z + sz * 8.6, rotY: range(r, 0, Math.PI * 2), variant: irange(r, 0, 3) });
  }
}

// ------------------------------------------------------------------ plaza
/** What a city's hooks may use (cities/hooks.js). */
const cityApi = { blockLayout, makeBuilding, sides, at, inRect, segPoint, apartmentBuildings, DISTRICTS, APT, HOME_RECT, HER_DISTANCE };

function layoutPlaza(tile) {
  const L = plazaLayout();
  const mine = (p) => inRect(tile.rect, p.x, p.z);
  for (const t of L.trees) {
    const p = at(t.s, t.lat);
    if (mine(p)) tile.trees.push({ x: p.x, z: p.z, y: 0, s: t.s, h: t.h, r: t.r, kind: t.kind, seed: Math.round(t.s * 13 + t.lat) & 0xffff, plaza: true });
  }
  const poleById = {};
  for (const pl of L.poles) {
    const p = at(pl.s, pl.lat);
    poleById[pl.id] = { x: p.x, z: p.z, h: pl.h, s: pl.s };
    if (mine(p)) tile.poles.push({ x: p.x, z: p.z, h: pl.h });
  }
  for (const [a, b] of L.strings) {
    const A = poleById[a], B = poleById[b];
    if (!mine({ x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 })) continue;
    // plaza strings are decorative only (no colliders): nothing should snag the final glide
    tile.strings.push({ x0: A.x, y0: A.h - 0.15, z0: A.z, x1: B.x, y1: B.h - 0.15, z1: B.z, sag: 0.9, collide: false, warm: true });
  }
  for (const l of L.lamps) {
    const p = at(l.s, l.lat);
    if (!mine(p)) continue;
    const side = Math.sign(l.lat);
    tile.lamps.push({ x: p.x, z: p.z, dx: -side * p.rx, dz: -side * p.rz, h: 4.4, s: l.s, park: true });
  }
  if (CITY.fountains) {
    const p = at(L.fountain.s, L.fountain.lat);
    if (mine(p)) {
      tile.fountains.push({ x: p.x, z: p.z, r: L.fountain.r, y: 0 });
      tile.zones.push({ type: 'fountain', x: p.x, z: p.z, r: L.fountain.r + 0.4 });
    }
  }
  {
    const c = L.cafe;
    const p = at(c.s, c.lat - c.halfB);
    if (mine(p)) {
      const dress = HOOKS.plazaCafe ?? ((b) => b);
      tile.buildings.push(dress(makeBuilding({
        cx: p.x, cz: p.z, ax: p.tx, az: p.tz, halfA: c.halfA, halfB: c.halfB,
        floors: 2, floorH: 3.4, style: STYLE.SHOP, color: 0xeed2b0, seed: 2024,
        winW: 0.56, winH: 0.6, row: 1, side: -1, s: c.s, landmark: 'cafe',
        roof: { tank: false, antenna: false, ac: 2, solar: false, garden: true, seed: 9 },
        awning: { color: 0x2f6b5e, stripes: true }, shopfront: true, roofKind: 'garden', flowerBoxes: 0.5, material: 'stucco',
      })));
    }
  }
  for (const t of L.tables) {
    const p = at(t.s, t.lat);
    if (!mine(p)) continue;
    tile.tables.push({ x: p.x, z: p.z, seed: Math.round(t.s * 7) & 0xffff, umbrella: false, candle: true });
    tile.zones.push({ type: 'cafe', x: p.x, z: p.z, r: 2.4 });
  }
  for (const pl of L.planters) {
    const p = at(pl.s, pl.lat);
    if (mine(p)) tile.planters.push({ x: p.x, z: p.z, ax: p.tx, az: p.tz, w: pl.w, plaza: true });
  }
  {
    const p = at(L.bench.s, L.bench.lat);
    if (mine(p)) tile.benches.push({ x: p.x, z: p.z, ax: p.tx, az: p.tz, facing: -1, hers: true });
  }
  HOOKS.plaza?.(tile, cityApi);
}

// ------------------------------------------------------------------- tile
/**
 * Deterministic layout for tile (I, J). See the header for the fields.
 * `index` is a stable integer id (for seeds and mesh names).
 */
export function generateTile(I, J) {
  const rect = tileRect(I, J);
  const tile = {
    I, J, index: tileId(I, J), key: `${I},${J}`, rect,
    home: false, plaza: overlaps(rect, PLAZA_RECT), river: false,
    blocks: [], segments: [], crossings: [], bridges: [],
    buildings: [], trees: [], lamps: [], strings: [], laundry: [], tables: [], benches: [],
    planters: [], fountains: [], poles: [], zones: [], winds: [], colliders: [], streetProps: [], extras: [],
    grid: new Map(), bounds: null, inBand: false, district: 'residential',
  };
  const i0 = 2 * I, j0 = 2 * J;
  for (let i = i0; i <= i0 + 1; i++) {
    for (let j = j0; j <= j0 + 1; j++) {
      const blk = blockLayout(i, j);
      tile.blocks.push(blk);
      if (blk.kind === 'home') {
        tile.home = true;
        const home = blockLayout(-1, -1);
        for (const b of home.buildings) if (inRect(rect, b.cx, b.cz)) tile.buildings.push(b);
        continue;
      }
      tile.buildings.push(...blk.buildings);
      tile.trees.push(...blk.trees);
      tile.benches.push(...blk.benches);
      tile.lamps.push(...blk.lamps);
      tile.fountains.push(...blk.fountains);
      tile.zones.push(...blk.zones);
      tile.planters.push(...blk.planters);
      tile.extras.push(...(blk.extras ?? []));
      if (blk.kind === 'city' || blk.kind === 'park' || blk.kind === 'plaza') tile.inBand = true;
    }
  }
  const centre = projectToPath({ x: (rect.x0 + rect.x1) / 2, z: (rect.z0 + rect.z1) / 2 });
  tile.s = centre.s;
  tile.lat = centre.lateral;
  tile.district = districtIdAt(Math.max(0, centre.s));

  // owned streets and intersections
  const rs = rngFor('tile', I, J, 'street');
  for (let i = i0; i <= i0 + 1; i++) {
    for (let j = j0; j <= j0 + 1; j++) {
      if (zStreetExists(i, j)) tile.segments.push(segmentOf('z', i, j));
      tile.segments.push(segmentOf('x', i, j));
      const c = { i, j, x: zStreetX(i), z: xStreetZ(j) };
      c.river = Math.abs(c.z - RIVER.z) < 1;
      c.plaza = inRect(PLAZA_RECT, c.x, c.z);
      tile.crossings.push(c);
      if (c.river) tile.bridges.push({ x: c.x, z: c.z, i });
    }
  }
  tile.river = tile.crossings.some((c) => c.river); // the tile that owns the river's line draws it
  for (const g of tile.segments) {
    // the river runs down the X-street j = 6: no street there, only quays
    g.river = g.axis === 'x' && Math.abs(g.oz - RIVER.z) < 1;
    if (g.river) { g.live = false; continue; }
    streetscape(tile, g, rs);
  }
  for (const c of tile.crossings) {
    const pr = projectToPath(c);
    c.s = pr.s; c.lat = pr.lateral;
    c.live = Math.abs(pr.lateral) < BAND + CITY_MARGIN && !c.plaza;
    if (c.live && !c.river) crossingProps(tile, c, rs);
  }
  if (tile.plaza) layoutPlaza(tile);
  // boats on the river
  if (tile.river && tile.inBand) {
    const rb = rngFor('tile', I, J, 'boats');
    for (let k = irange(rb, 1, 2); k > 0; k--) {
      const x = range(rb, rect.x0 + 12, rect.x1 - 12);
      if (Math.abs(((x % PX) + PX) % PX - 0) < 14 || Math.abs(((x % PX) + PX) % PX - PX) < 14) continue; // not under a bridge
      tile.streetProps.push({ kind: 'boat', x, y: -0.6, z: RIVER.z + range(rb, -10, 10), rotY: chance(rb, 0.5) ? Math.PI / 2 : -Math.PI / 2, variant: irange(rb, 0, 3) });
    }
  }

  if (CITY.streetProps) tile.streetProps = tile.streetProps.filter((p) => CITY.streetProps.includes(p.kind));
  tile.winds = generateTileWinds(tile, rngFor('tile', I, J, 'wind'), blockLayout);
  buildColliders(tile);
  return tile;
}

/** Stable integer id for tile (I, J). */
export function tileId(I, J) {
  return ((I + 2048) * 4096 + (J + 2048)) | 0;
}

