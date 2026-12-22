// Wind placement for a street-grid tile. Pure and deterministic (fixed seed per
// tile), so routes and winds can be learned. Placement decides route choice and
// difficulty: each street has a character (grid.js) and its air follows it.
//
// WindSource (world contract, read by flight/wind.js):
//   {type:'stream',   points:[Vector3...], radius, strength, squeeze}   a polyline along a street
//        (straight streams parallel to the guide also carry the legacy {s0, s1, lateral, height})
//   {type:'thermal',  center:Vector3 (base of the column), radius, top, strength}
//   {type:'cross',    center:Vector3, halfSize:Vector3 (world-axis-aligned), dir:Vector3, strength}
//   {type:'downdraft', center:Vector3 (base), radius, top, strength}
// Extra fields (s, street, kind, ...) are informational.
//
// Roles:
//   steady streets: long, wide, even streams near every segment (the safe route)
//   canyons:        fast narrow streams squeezed by tall walls (venturi), downdrafts in the lee of towers
//   busy streets:   broken streams, but thermals at most intersections and on warm roofs
//   cross streets:  crosswinds through the intersections
// Every ~120 m of progress has at least one reachable lift (tests/world/tiles.test.js).
import { Vector3 } from 'three';
import { HER_DISTANCE } from '../core/config.js';
import { pathFrame, projectToPath } from '../core/path.js';
import { range, chance, irange } from '../core/rng.js';
import { CITY } from '../cities/index.js';
import { districtIdAt, RIVER } from './districts.js';
import { plazaLayout } from './landmarks.js';
import { at } from './chunks.js';
import { HS, PX, PZ, xStreetZ, streetCharacter } from './grid.js';

// lift tuning (G-Tune retunes these with the bot)
export const WIND_TUNING = {
  stream: { steady: 0.92, canyon: 0.85, busy: 0.45 },   // P(stream) on a parallel segment
  thermal: { steady: 0.85, canyon: 0.85, busy: 0.95 },  // P(thermal) at an intersection (G-Tune: was 0.4 / 0.5 / 0.78)
  roofThermals: { steady: [0, 1, 0.35], canyon: [0, 1, 0.3], busy: [1, 2, 0.85] }, // [min, max, P(any)] per block
  cross: { steady: 0.18, canyon: 0.5, busy: 0.42 },
  downdraft: 0.4,                                        // per downtown tower >= 45 m on a parallel street
  bandLat: 132,                                          // sources only this far from the guide (edge winds at 120+)
  // strength multipliers (G-Tune, from the bot): one pass through a street thermal
  // should be worth about a block of gliding, so a route is a chain of them
  // (G-Tune: thermalK 1 -> 1.73, roofK 1 -> 2, lateBoost 0 -> 0.2, thermalTop [12, 18] -> [20, 30];
  //  with the wall cushion in flight: about 1 comfortable flight in 5 delivers)
  thermalK: 1.73, roofK: 2, streamK: 1, crossK: 1, downK: 1,
  lateBoost: 0.2,                                         // extra street/park thermal strength ramping in over s 900..1800 (dusk fades lift)
  earlyBoost: 0.6,                                        // extra street thermal strength over the first stretch, fading out over s 400..700: carries new players through the first corner
  thermalOffset: [0.85, 1],                              // × radius: the first stretch's street thermals sit upwind of the throw line...
  teachUntil: 400,                                       // ...up to this s
  thermalRadius: [8.5, 10.5],
  thermalTop: [20, 30],                                  // m above the local roofs where a street thermal tops out
  teachOffset: 7.5,                                      // m: the first thermal is beside the avenue, not on the throw line
};

/** Street and park thermal strength multiplier at guide s (G-Tune). */
export function thermalGain(s, T = WIND_TUNING) {
  const k = Math.min(1, Math.max(0, (s - 900) / 900));
  const e = 1 - Math.min(1, Math.max(0, (s - 400) / 300));
  return T.thermalK * CITY.airPower * (1 + T.lateBoost * k * k * (3 - 2 * k) + (T.earlyBoost ?? 0) * e * e * (3 - 2 * e));
}

/** Highest a lift may reach at guide s: over a tall city it comes down with the glide toward her. */
export function airCeiling(s) {
  if (!CITY.airLift || s > HER_DISTANCE) return CITY.airCeiling;
  return Math.min(CITY.airCeiling, 26 + Math.max(0, HER_DISTANCE - 60 - s) * 0.17);
}
/** How far above their usual height the street winds blow at guide s. */
export function airLift(s) {
  return CITY.airLift * Math.min(1, Math.max(0, (HER_DISTANCE - 120 - s) / 400));
}

const LIFT_BANDS = (char) => {
  if (char === 'canyon') return { h: [14, 22], radius: [6.0, 7.2], strength: [1.05, 1.2] };
  if (char === 'busy') return { h: [11, 19], radius: [7.0, 8.5], strength: [0.8, 1.0] };
  return { h: [10, 17], radius: [8.0, 9.5], strength: [0.85, 0.95] };
};

// legacy stream fields for flight code that still reads {s0, s1, lateral, height}
function legacy(w) {
  const a = projectToPath(w.points[0]), b = projectToPath(w.points[w.points.length - 1]);
  const mid = w.points[0].clone().lerp(w.points[w.points.length - 1], 0.5);
  w.s0 = Math.min(a.s, b.s);
  w.s1 = Math.max(a.s, b.s);
  w.lateral = projectToPath(mid).lateral;
  w.height = w.points[0].y;
}

function blockTop(blocks, x, z, dist) {
  let h = 0;
  for (const blk of blocks) {
    for (const b of blk.buildings) {
      if (b.obstacle) continue;
      const ex = Math.abs(b.ax) * b.halfA + Math.abs(b.az) * b.halfB;
      const ez = Math.abs(b.az) * b.halfA + Math.abs(b.ax) * b.halfB;
      const dx = Math.max(0, Math.abs(x - b.cx) - ex), dz = Math.max(0, Math.abs(z - b.cz) - ez);
      if (Math.hypot(dx, dz) <= dist) h = Math.max(h, b.top);
    }
  }
  return h;
}

/** Wind sources for a tile (see tiles.js). */
export function generateTileWinds(tile, r, blockAt) {
  const winds = [];
  const T = WIND_TUNING;
  const blocksAround = (c) => [blockAt(c.i - 1, c.j - 1), blockAt(c.i, c.j - 1), blockAt(c.i - 1, c.j), blockAt(c.i, c.j)];
  const skybridges = tile.buildings.filter((b) => b.landmark === 'skybridge');
  const clearOfSkybridges = (x, z, rad) => skybridges.every((b) => Math.hypot(x - b.cx, z - b.cz) > rad + 6);
  const thermals = [];

  // --- streams along streets roughly parallel to the guide
  for (const g of tile.segments) {
    if (!g.live || g.river || Math.abs(g.lat) > T.bandLat) continue;
    const f = pathFrame(Math.max(0, g.s));
    const dot = g.ax * f.tangent.x + g.az * f.tangent.z;
    g.parallel = Math.abs(dot) >= 0.6;
    if (!g.parallel) continue;
    const later = Math.min(1, Math.max(0, (g.s - HER_DISTANCE) / 4000));
    const p = Math.min(0.98, T.stream[g.char] + 0.12 * later + (Math.abs(g.lat) < 30 ? 0.05 : 0));
    if (!chance(r, p)) continue;
    const L = LIFT_BANDS(g.char);
    const sgn = dot >= 0 ? 1 : -1;
    // intersection centre to intersection centre (busy streets: a shorter, broken stretch)
    let t0 = -HS, t1 = g.len + HS;
    if (g.char === 'busy') {
      const len = (t1 - t0) * range(r, 0.55, 0.8);
      t0 += range(r, 0, (t1 - t0) - len);
      t1 = t0 + len;
    }
    let h = range(r, L.h[0], L.h[1]) + airLift(g.s);
    // squeeze from the walls on both sides (venturi)
    const mid = { x: g.cx, z: g.cz };
    const walls = Math.min(
      blockTop([blockAt(...g.left)], mid.x, mid.z, HS + 2),
      blockTop([blockAt(...g.right)], mid.x, mid.z, HS + 2),
    );
    const squeeze = g.char === 'canyon'
      ? Math.min(1, Math.max(0.35, (walls - 14) / 36))
      : g.char === 'busy' ? Math.min(0.5, Math.max(0, (walls - 18) / 50)) : Math.min(0.25, Math.max(0, (walls - 16) / 60));
    if (walls > 0) h = Math.min(h, Math.max(9, walls + CITY.airRise / 2 - 3)); // stay below the cornices
    const P = (t) => new Vector3(g.ox + g.ax * t, h, g.oz + g.az * t);
    let points = sgn > 0 ? [P(t0), P(t1)] : [P(t1), P(t0)];
    // around a guide corner: follow it into the cross street at the far intersection
    const end = points[1];
    const pe = projectToPath(end);
    const fe = pathFrame(Math.max(0, pe.s + 40));
    const along = { x: (points[1].x - points[0].x), z: (points[1].z - points[0].z) };
    const alen = Math.hypot(along.x, along.z) || 1;
    along.x /= alen; along.z /= alen;
    const keep = along.x * fe.tangent.x + along.z * fe.tangent.z;
    let turned = false;
    if (keep < 0.85 && g.char !== 'busy') {
      const perp = { x: -along.z, z: along.x };
      const side = perp.x * fe.tangent.x + perp.z * fe.tangent.z >= 0 ? 1 : -1;
      // snap the corner onto the intersection centre
      const cx = Math.round(end.x / PX) * PX, cz = xStreetZ(Math.round((xStreetZ(0) - end.z) / PZ));
      const corner = new Vector3(g.axis === 'z' ? g.ox : cx, h, g.axis === 'z' ? cz : g.oz);
      const turn = corner.clone().add(new Vector3(perp.x * side * 42, 0, perp.z * side * 42));
      if (Math.abs(turn.z - RIVER.z) > 26) { points = [points[0], corner, turn]; turned = true; }
    }
    const w = {
      type: 'stream', points, radius: range(r, L.radius[0], L.radius[1]), strength: range(r, L.strength[0], L.strength[1]) * T.streamK,
      squeeze, s: g.s, street: `${g.axis}${g.line}`, kind: g.char,
    };
    if (!turned && Math.abs(dot) > 0.9) legacy(w);
    winds.push(w);
  }

  // --- intersections: thermals that clear the local blocks, crosswinds through cross streets
  for (const c of tile.crossings) {
    if (!c.live || Math.abs(c.lat) > T.bandLat) continue;
    const f = pathFrame(Math.max(0, c.s));
    const alongZ = Math.abs(f.tangent.z) >= Math.abs(f.tangent.x);
    const id = districtIdAt(Math.max(0, c.s));
    const parChar = alongZ ? streetCharacter('z', c.i, id) : streetCharacter('x', c.j, id);
    const crossChar = alongZ ? streetCharacter('x', c.j, id) : streetCharacter('z', c.i, id);
    const later = Math.min(1, Math.max(0, (c.s - HER_DISTANCE) / 4000));
    const pTh = T.thermal[parChar] * (1 - 0.2 * later) + (Math.abs(c.lat) < 30 ? 0.12 : 0);
    if (c.i === 0 && c.j === 0) {
      // the first one teaches: right in front of the window, down the avenue
      continue;
    }
    if (chance(r, pTh)) {
      // to one side of the street toward her: a hands-off glide down the middle
      // only grazes it, a player who reads the shimmer steers into the core
      const radius = range(r, T.thermalRadius[0], T.thermalRadius[1]);
      // the first stretch teaches: its thermals sit to the upwind side of the street
      // (the breeze drifts a hands-off plane toward +x and -z), so a hands-off throw
      // glides past and a player steers into the shimmer. Further on they sit near
      // the middle of the crossing: no lift that leads you into a wall.
      const teach = c.s < T.teachUntil;
      const od = teach ? radius * range(r, T.thermalOffset[0], T.thermalOffset[1]) * (alongZ ? -1 : 1) : range(r, -2.5, 2.5);
      const ow = range(r, -2, 2);
      const x = c.x + (alongZ ? od : ow), z = c.z + (alongZ ? ow : od);
      const around = blocksAround(c);
      const local = blockTop(around, c.x, c.z, 20);
      const top = Math.min(airCeiling(c.s), Math.max(30, local + CITY.airRise + range(r, T.thermalTop[0], T.thermalTop[1])));
      if (clearOfSkybridges(x, z, radius)) {
        const w = { type: 'thermal', center: new Vector3(x, 0, z), radius, top, strength: range(r, 0.95, 1.15) * (1 - 0.1 * later) * thermalGain(c.s, T), s: c.s, kind: 'street' };
        winds.push(w);
        thermals.push(w);
      }
    }
    const minorTurn = Math.min(Math.abs(f.tangent.x), Math.abs(f.tangent.z)) > 0.35;
    if (!minorTurn && !c.river && chance(r, T.cross[crossChar] + (id === 'downtown' ? 0.15 : 0))) {
      const hy = range(r, 8, 11);
      const sgn = (c.i * 7 + c.j * 13) % 2 === 0 ? 1 : -1; // a street blows one way
      const dir = alongZ ? new Vector3(sgn, 0, 0) : new Vector3(0, 0, sgn);
      const halfSize = alongZ ? new Vector3(22, hy, HS - 1) : new Vector3(HS - 1, hy, 22);
      winds.push({ type: 'cross', center: new Vector3(c.x, hy + 4 + airLift(c.s), c.z), halfSize, dir, strength: range(r, 0.6, 0.95) * T.crossK, s: c.s, kind: crossChar });
    }
  }

  // the first thermal teaches: in the avenue just ahead of the window
  if (tile.crossings.some((c) => c.i === 0 && c.j === 0)) {
    const w = { type: 'thermal', center: new Vector3(-T.teachOffset, 0, -58), radius: 8.5, top: 42, strength: 1.1 * T.thermalK, s: 58, kind: 'teach' };
    winds.push(w);
    thermals.push(w);
  }

  // --- warm roofs: thermals from the rooftops (to climb over a block)
  for (const blk of tile.blocks) {
    if (blk.kind !== 'city' || blk.minLat > T.bandLat) continue;
    const cands = blk.buildings.filter((b) => !b.obstacle && !b.landmark && b.top > 8);
    if (!cands.length) continue;
    const chars = cands.map((b) => b.street?.char ?? 'steady');
    const busy = chars.filter((c) => c === 'busy').length >= chars.length / 3;
    const spec = T.roofThermals[busy ? 'busy' : chars.includes('canyon') ? 'canyon' : 'steady'];
    if (!chance(r, spec[2])) continue;
    const n = Math.max(1, irange(r, spec[0], spec[1]));
    const warm = cands.filter((b) => b.roofKind === 'chimneys' || b.roofKind === 'solar' || b.roofKind === 'plain');
    const pool = warm.length ? warm : cands;
    for (let k = 0; k < n && pool.length; k++) {
      const b = pool.splice(Math.floor(r() * pool.length), 1)[0];
      const t = b.tiers[b.tiers.length - 1];
      const bx = -b.az, bz = b.ax;
      const x = b.cx + b.ax * t.offA + bx * t.offB, z = b.cz + b.az * t.offA + bz * t.offB;
      const radius = Math.min(9.5, Math.max(6.5, Math.min(t.halfA, t.halfB) + 3));
      if (CITY.airLift && b.top > airCeiling(blk.s) - 20) continue; // too high to be reached
      const w = { type: 'thermal', center: new Vector3(x, b.top, z), radius, top: b.top + CITY.airRise + range(r, 18, 26), strength: range(r, 0.9, 1.1) * T.roofK, s: blk.s, kind: 'roof' };
      winds.push(w);
      thermals.push(w);
    }
  }

  // --- park: warm paths
  for (const blk of tile.blocks) {
    if (blk.kind !== 'park' || blk.minLat > T.bandLat) continue;
    if (!chance(r, 0.75)) continue;
    const R = blk.rect;
    const x = (R.x0 + R.x1) / 2 + range(r, -12, 12) * (chance(r, 0.5) ? 1 : 0), z = (R.z0 + R.z1) / 2 + range(r, -20, 20);
    const w = { type: 'thermal', center: new Vector3(x, 0.2, z), radius: range(r, 9, 11), top: Math.min(airCeiling(blk.s), range(r, 34, 44) + 1.7 * airLift(blk.s)), strength: range(r, 0.95, 1.1) * thermalGain(blk.s, T), s: blk.s, kind: 'park' };
    winds.push(w);
    thermals.push(w);
  }

  // --- the soft final thermal in her plaza
  {
    const P = plazaLayout().updraft;
    const p = at(P.s, P.lat);
    if (p.x >= tile.rect.x0 && p.x < tile.rect.x1 && p.z >= tile.rect.z0 && p.z < tile.rect.z1) {
      winds.push({ type: 'thermal', center: new Vector3(p.x, 0, p.z), radius: P.radius, top: P.top, strength: P.strength, s: P.s, kind: 'plaza', final: true });
    }
  }

  // --- downdrafts in the lee of downtown towers (a soft hazard, never a trap)
  for (const g of tile.segments) {
    if (!g.live || !g.parallel || g.char !== 'canyon' || Math.abs(g.lat) > T.bandLat - 10) continue;
    for (const [blk, sd] of [[blockAt(...g.left), -1], [blockAt(...g.right), 1]]) {
      for (const b of blk.buildings) {
        if (b.top < 45 || b.obstacle || b.street?.axis !== g.axis || b.street?.n !== g.line || !chance(r, T.downdraft)) continue;
        const f = pathFrame(Math.max(0, g.s));
        const dot = g.ax * f.tangent.x + g.az * f.tangent.z >= 0 ? 1 : -1;
        const tb = (b.cx - g.ox) * g.ax + (b.cz - g.oz) * g.az + dot * (b.halfA + 9);
        if (tb < 14 || tb > g.len - 14) continue; // keep the intersections free
        const x = g.ox + g.ax * tb + g.rx * sd * 5, z = g.oz + g.az * tb + g.rz * sd * 5;
        if (thermals.some((w) => Math.hypot(w.center.x - x, w.center.z - z) < w.radius + 16)) continue;
        winds.push({ type: 'downdraft', center: new Vector3(x, 0, z), radius: range(r, 7, 8.5), top: b.top * 0.5, strength: range(r, 0.5, 0.75) * T.downK, s: g.s, kind: 'lee' });
      }
    }
  }
  return winds;
}
