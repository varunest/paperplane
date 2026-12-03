// Paper map: the pure parts (no DOM; node-safe, tested in tests/ui/map*.test.js).
//
//   worldToMap      world (x, z) -> map offset (px, y down) with heading-up rotation
//   edgePlacement   where her envelope sits when she is off the map
//   createVisibility the quiet / bright opacity logic (corner near, off course, band edge)
//   extractArea     deterministic ink geometry (blocks, park, river, bridges) around a point
//   nextCornerAhead distance along the guide to the next corner (no allocations)
//   selectWinds     the wind sources worth inking on the map now (in view, faded by distance, emphasis)
//   polyLength/polyAt  arc length along a stream's polyline
//   inkColors       palette progress -> ink / paper / wash colours (golden -> blue hour)
//
// Heading convention (matches core/path.js and flight/physics.js): radians from
// -Z toward +X; forward = (sin h, -cos h), right = (cos h, sin h).
import { CORRIDOR_HALF_WIDTH, HER_DISTANCE } from '../core/config.js';
import { guideCorners, projectToPath } from '../core/path.js';
import { PX, PZ, HS, Z0, blockRect, zStreetX } from '../world/grid.js';
import { RIVER, PLAZA, FOUNTAIN, POND, BRIDGE, districtIdAt } from '../world/districts.js';

export const MAP = {
  span: 340,            // m across the map, cruising
  spanCorner: 400,      // m across when a corner is near
  quiet: 0.35,          // opacity on course (golden hour)
  quietNight: 0.68,     // ... at blue hour: the paper must read over the night city
  bright: 0.9,          // opacity when it has something to say
  riseTime: 0.6,        // s to brighten
  fallTime: 1.4,        // s to fade back
  settle: 2.0,          // s on course before it fades back
  cornerNear: 150,      // m
  offCourse: (60 * Math.PI) / 180,
  bandEdge: 110,        // m |lateral|
  cacheRadius: 420,     // m of ink cut around its centre
  viewReach: 285,       // m from the plane to the far corner of the eased-out view (200 * sqrt 2) + a margin
  lookAhead: 60,        // m ahead of the plane (along its heading) that a new cut is centred
  recut: 50,            // m the look-ahead point may drift from the cut's centre before the next cut starts
};

const TAU = Math.PI * 2;
/** Wrap an angle to (-pi, pi]. */
export function wrapAngle(a) {
  a = ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return a === -Math.PI ? Math.PI : a;
}

/** Heading (rad from -Z toward +X) of a horizontal velocity, or `fallback` when still. */
export function headingFromVelocity(v, fallback = 0) {
  // below ~1.5 m/s horizontal (stall, spin, crash) the direction is noise: keep the last heading
  if (!v || !(v.x * v.x + v.z * v.z > 2.25)) return fallback;
  return Math.atan2(v.x, -v.z);
}

/**
 * World (x, z) to a map offset from the map centre, in pixels (x right, y down),
 * so that `heading` points straight up. `ppm` is pixels per metre. Writes `out`.
 */
export function worldToMap(x, z, cx, cz, heading, ppm, out) {
  const dx = x - cx, dz = z - cz;
  const s = Math.sin(heading), c = Math.cos(heading);
  const fwd = dx * s - dz * c;    // along the heading
  const right = dx * c + dz * s;  // to its right
  out.x = right * ppm;
  out.y = -fwd * ppm;
  return out;
}

/**
 * Her mark: inside the map (|x|, |y| <= half - margin) it sits where she is;
 * otherwise it rides the inset edge along the ray from the centre toward her.
 * Writes {x, y, inside, angle (rad, screen: 0 = up, clockwise)} into `out`.
 */
export function edgePlacement(mx, my, half, margin, out) {
  const lim = Math.max(1, half - margin);
  out.angle = Math.atan2(mx, -my);
  const ax = Math.abs(mx), ay = Math.abs(my);
  if (ax <= lim && ay <= lim) {
    out.x = mx; out.y = my; out.inside = true;
    return out;
  }
  const t = lim / Math.max(ax, ay);
  out.x = mx * t; out.y = my * t; out.inside = false;
  return out;
}

/**
 * Quiet by default; bright while something matters, then quiet again after
 * MAP.settle seconds on course. step(dt, cornerDist, headingOff, lateral) -> opacity.
 */
export function createVisibility(opts = {}) {
  const o = { ...MAP, ...opts };
  const v = { opacity: o.quiet, sinceAlert: Infinity, alert: false };
  v.step = (dt, cornerDist, headingOff, lateral) => {
    const d = dt > 0 ? Math.min(dt, 0.25) : 0;
    v.alert = cornerDist < o.cornerNear || Math.abs(headingOff) > o.offCourse || Math.abs(lateral) > o.bandEdge;
    v.sinceAlert = v.alert ? 0 : v.sinceAlert + d;
    const target = v.sinceAlert < o.settle ? o.bright : o.quiet;
    const span = o.bright - o.quiet;
    if (v.opacity < target) v.opacity = Math.min(target, v.opacity + (span * d) / o.riseTime);
    else if (v.opacity > target) v.opacity = Math.max(target, v.opacity - (span * d) / o.fallTime);
    return v.opacity;
  };
  v.reset = () => { v.opacity = o.quiet; v.sinceAlert = Infinity; v.alert = false; };
  return v;
}

/** 0 golden hour .. 1 blue hour, eased (the colours' own blend). */
export function duskOf(p) {
  const t = Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
  return t * t * (3 - 2 * t);
}
/** The quiet opacity for palette progress p: MAP.quiet by day, rising to MAP.quietNight at blue hour. */
export function quietFor(p) {
  return MAP.quiet + (MAP.quietNight - MAP.quiet) * duskOf(p);
}
/**
 * The visibility's opacity (MAP.quiet..MAP.bright) remapped onto the time of
 * day's range (quietFor(p)..MAP.bright): the same fades, a more opaque sheet at night.
 */
export function mapOpacity(o, p) {
  const q = quietFor(p);
  const f = Math.min(1, Math.max(0, (o - MAP.quiet) / (MAP.bright - MAP.quiet)));
  return q + (MAP.bright - q) * f;
}

// ------------------------------------------------------------- corners ahead
let cornerList = [];
let cornerTo = -1;
/** m along the guide from s to the next corner (0 while in one). Allocation-free once warm. */
export function nextCornerAhead(s) {
  if (!Number.isFinite(s)) return Infinity;
  if (s + 1200 > cornerTo) {
    cornerTo = Math.max(3000, s + 4000);
    cornerList = guideCorners(cornerTo);
  }
  // corners are sorted; few hundred at most
  for (let k = 0; k < cornerList.length; k++) {
    const c = cornerList[k];
    if (c.s1 < s) continue;
    return Math.max(0, c.s0 - s);
  }
  return Infinity;
}

// ---------------------------------------------------------------- the wind
// The map draws the air instead of a route (R3): street streams as flowing ink
// along their polylines, thermals as rising rings, crosswinds as short arrows,
// downdrafts as a faint hatched patch. Only sources in view, fading with
// distance, the strong ones darker.
export const WIND_MAP = {
  near: 0.22,      // × span: full strength within this distance of the plane
  far: 0.78,       // × span: faded to `faint` by here
  faint: 0.22,
  max: 40,         // sources drawn at most (the most telling first)
  maxThermals: 12, // of which thermals
  roofK: 0.55,     // roof thermals matter less than street, park and plaza ones
  // strength that reads as "strong" per type (the tiles' ranges, tuned values)
  ref: { stream: 1.15, thermal: 2.1, cross: 0.9, downdraft: 0.7 },
};

/** 0.35..1: how strongly a source is inked (by its strength for its type). */
export function windEmphasis(w) {
  const ref = WIND_MAP.ref[w.type] ?? 1;
  const k = (Number.isFinite(w.strength) ? w.strength : 0) / ref;
  return Math.min(1, Math.max(0.35, k));
}

/** Horizontal distance (m) from (x, z) to a source: to the polyline for streams, the centre otherwise. */
export function windDistance(w, x, z) {
  if (w.type === 'stream') {
    const P = w.points;
    if (!P || !P.length) return Infinity;
    let best = Infinity;
    for (let k = 0; k + 1 < P.length; k++) {
      const ax = P[k].x, az = P[k].z, bx = P[k + 1].x, bz = P[k + 1].z;
      const ux = bx - ax, uz = bz - az, L2 = ux * ux + uz * uz;
      const t = L2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * ux + (z - az) * uz) / L2)) : 0;
      best = Math.min(best, Math.hypot(x - (ax + ux * t), z - (az + uz * t)));
    }
    if (P.length === 1) best = Math.hypot(x - P[0].x, z - P[0].z);
    return best;
  }
  const c = w.center;
  return c ? Math.hypot(x - c.x, z - c.z) : Infinity;
}

/** A source's own reach on the map (m): how far it extends from its distance point. */
function windExtent(w) {
  if (w.type === 'cross') return Math.hypot(w.halfSize?.x ?? 0, w.halfSize?.z ?? 0);
  return w.radius ?? 0;
}

/** How much a picked source matters on the map (alpha × emphasis; roof thermals count for less). */
export function windPriority(p) {
  return p.a * p.e * (p.w.kind === 'roof' ? WIND_MAP.roofK : 1);
}

/**
 * Pick the sources to ink around the plane at (x, z) for a map `span` m across:
 * those that reach into the view (its half-diagonal), each with an alpha that
 * fades with distance and an emphasis by strength. Fills `out` (an array of
 * reusable {w, a, e} records, grown as needed) with the most telling first and
 * returns the count: at most WIND_MAP.max, of which at most WIND_MAP.maxThermals
 * thermals (the city has many warm roofs; the map shows the ones that matter).
 * Allocation-free once warm.
 */
export function selectWinds(winds, x, z, span, out) {
  let n = 0;
  if (!winds || !Number.isFinite(x) || !Number.isFinite(z)) return 0;
  const view = span * 0.5 * Math.SQRT2;
  const near = WIND_MAP.near * span, far = WIND_MAP.far * span;
  for (let i = 0; i < winds.length; i++) {
    const w = winds[i];
    if (!w || !w.type) continue;
    const d = windDistance(w, x, z);
    if (!(d - windExtent(w) <= view)) continue;
    const f = Math.min(1, Math.max(0, (d - near) / (far - near)));
    const r = out[n] ?? (out[n] = { w: null, a: 0, e: 0 });
    r.w = w;
    r.a = 1 - (1 - WIND_MAP.faint) * f * f * (3 - 2 * f);
    r.e = windEmphasis(w);
    n++;
  }
  // most telling first (insertion sort: a few dozen records, in place)
  for (let i = 1; i < n; i++) {
    const r = out[i], pr = windPriority(r);
    let j = i - 1;
    while (j >= 0 && windPriority(out[j]) < pr) { out[j + 1] = out[j]; j--; }
    out[j + 1] = r;
  }
  // keep the budget: swap dropped records past the end so they stay reusable
  let kept = 0, thermals = 0;
  for (let i = 0; i < n && kept < WIND_MAP.max; i++) {
    const r = out[i];
    if (r.w.type === 'thermal') { if (thermals >= WIND_MAP.maxThermals) continue; thermals++; }
    if (i !== kept) { out[i] = out[kept]; out[kept] = r; }
    kept++;
  }
  return kept;
}

/** Length (m, horizontal) of a polyline of {x, z} points. */
export function polyLength(P) {
  let L = 0;
  for (let k = 0; k + 1 < P.length; k++) L += Math.hypot(P[k + 1].x - P[k].x, P[k + 1].z - P[k].z);
  return L;
}

/** The point at arc length d along a polyline, with its unit direction: writes {x, z, dx, dz}. */
export function polyAt(P, d, out) {
  let rest = Math.max(0, d);
  for (let k = 0; k + 1 < P.length; k++) {
    const ax = P[k].x, az = P[k].z, ux = P[k + 1].x - ax, uz = P[k + 1].z - az;
    const L = Math.hypot(ux, uz);
    if (L <= 0) continue;
    if (rest <= L || k + 2 === P.length) {
      const t = Math.min(1, rest / L);
      out.x = ax + ux * t; out.z = az + uz * t; out.dx = ux / L; out.dz = uz / L;
      return out;
    }
    rest -= L;
  }
  out.x = P[0]?.x ?? 0; out.z = P[0]?.z ?? 0; out.dx = 0; out.dz = -1;
  return out;
}

// ------------------------------------------------------------------ colours
const lerp = (a, b, t) => a + (b - a) * t;
function mix3(a, b, t, out) { out[0] = lerp(a[0], b[0], t); out[1] = lerp(a[1], b[1], t); out[2] = lerp(a[2], b[2], t); return out; }
const C = {
  inkGold: [96, 58, 34], inkBlue: [36, 42, 96],
  // the paper stays lit paper at dusk: only a gentle cool tint (R3)
  paperGold: [250, 240, 220], paperBlue: [238, 232, 224],
  riverGold: [128, 150, 162], riverBlue: [92, 112, 152],
  parkGold: [138, 160, 96], parkBlue: [96, 128, 110],
  seal: [196, 98, 64],
  // the air: streams in a deep sea-blue ink, lift in warm amber, sink in slate
  windGold: [52, 92, 120], windBlue: [22, 40, 112],
  liftGold: [206, 120, 44], liftBlue: [190, 96, 28],
  sinkGold: [98, 88, 104], sinkBlue: [48, 46, 84],
  // block tints: ochre, rose, sage (golden) -> slate, lilac, teal (blue)
  tintGold: [[214, 168, 108], [210, 140, 120], [170, 176, 130]],
  tintBlue: [[120, 130, 176], [150, 128, 172], [110, 150, 160]],
};
/** Colours for palette progress p (0 golden hour .. 1 blue hour): {ink, paper, river, park, seal, wind, lift, sink} as [r,g,b]. */
export function inkColors(p, out) {
  const t = Math.min(1, Math.max(0, Number.isFinite(p) ? p : 0));
  const e = t * t * (3 - 2 * t);
  const o = out ?? {
    ink: [0, 0, 0], paper: [0, 0, 0], river: [0, 0, 0], park: [0, 0, 0], seal: C.seal, tints: [[0, 0, 0], [0, 0, 0], [0, 0, 0]],
    wind: [0, 0, 0], lift: [0, 0, 0], sink: [0, 0, 0],
  };
  for (let k = 0; k < 3; k++) mix3(C.tintGold[k], C.tintBlue[k], e, o.tints[k]);
  mix3(C.inkGold, C.inkBlue, e, o.ink);
  mix3(C.paperGold, C.paperBlue, e, o.paper);
  mix3(C.riverGold, C.riverBlue, e, o.river);
  mix3(C.parkGold, C.parkBlue, e, o.park);
  mix3(C.windGold, C.windBlue, e, o.wind);
  mix3(C.liftGold, C.liftBlue, e, o.lift);
  mix3(C.sinkGold, C.sinkBlue, e, o.sink);
  return o;
}

// -------------------------------------------------------------- ink geometry
/** Deterministic hash -> [0, 1). */
export function hash01(a, b, c = 0) {
  let h = Math.imul((a | 0) ^ 0x2c1b3c6d, 0x9e3779b1) ^ Math.imul((b | 0) + 0x297a2d39, 0x85ebca6b) ^ Math.imul((c | 0) + 0x6b43a9b5, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const jit = (a, b, c, amp) => (hash01(a, b, c) * 2 - 1) * amp;

const BAND = CORRIDOR_HALF_WIDTH;
const RIVER_CLEAR = RIVER.halfWidth + RIVER.bankWidth + 2;
const RIVER_RECT = { x0: -1e7, x1: 1e7, z0: RIVER.z - RIVER_CLEAR, z1: RIVER.z + RIVER_CLEAR };
const PLAZA_KEEP = { x0: PLAZA.rect.x0 - 2, x1: PLAZA.rect.x1 + 2, z0: PLAZA.rect.z0 - 2, z1: PLAZA.rect.z1 + 2 };
const HOME_RECT = { x0: -PX + HS, x1: PX - HS, z0: 0, z1: PZ - 2 * HS };
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
const area = (r) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.z1 - r.z0);
function clipKeep(a, b) {
  if (!overlaps(a, b)) return a;
  const opts = [
    { ...a, x1: Math.min(a.x1, b.x0) }, { ...a, x0: Math.max(a.x0, b.x1) },
    { ...a, z1: Math.min(a.z1, b.z0) }, { ...a, z0: Math.max(a.z0, b.z1) },
  ];
  let best = null;
  for (const q of opts) if (q.x1 > q.x0 && q.z1 > q.z0 && (!best || area(q) > area(best))) best = q;
  return best;
}

// Block classification. world/tiles.js owns these rules (blockLayout); this is
// the same logic without the buildings, kept in exact step by the parity test
// tests/ui/mapParity.test.js (which compares against the real blockLayout).
// TODO(tiles owner): export a `blockKind(i, j)` from tiles.js and import it here.
const SKYLINE_LAT = 560, CITY_MARGIN = 45;
function guideOf(r) {
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  const c = projectToPath({ x: cx, z: cz });
  let minLat = Math.abs(c.lateral);
  for (const [x, z] of [[r.x0, r.z0], [r.x1, r.z0], [r.x0, r.z1], [r.x1, r.z1], [cx, r.z0], [cx, r.z1], [r.x0, cz], [r.x1, cz]]) {
    minLat = Math.min(minLat, Math.abs(projectToPath({ x, z }).lateral));
  }
  return { s: c.s, lat: c.lateral, minLat };
}
const blockCache = new Map();
/** {i, j, kind ('home'|'none'|'massing'|'park'|'city'|'plaza'), rect, inBand, s} for block (i, j); cached. */
export function mapBlockKind(i, j) {
  const key = i * 100003 + j;
  let b = blockCache.get(key);
  if (b) return b;
  const raw = blockRect(i, j);
  const g = guideOf(raw);
  const district = districtIdAt(Math.max(0, g.s));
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
  b = { i, j, kind, rect, inBand: g.minLat < BAND + 20, s: g.s };
  if (blockCache.size > 4000) blockCache.clear();
  blockCache.set(key, b);
  return b;
}

/**
 * The ink for the area within `radius` m of (cx, cz). Deterministic: the same
 * inputs always give the same output. Returns
 *   {cx, cz, radius,
 *    edges: Float32Array of strokes [x0, z0, mx, mz, x1, z1, weight] (block outlines, quad curves, overshooting a little),
 *    washes: Float32Array [x0, z0, x1, z1, tone (0..2), alpha] (faint block tints),
 *    parks: [{x0, z0, x1, z1, trees: [x, z, r, ...]}], river: null | {z0, z1, x0, x1},
 *    bridges: [{x, z0, z1, half}], plaza: null | rect, fountain: null | {x, z, r}, pond: null | {x, z, r}, hatch: [{rect}]}
 * Coordinates are world metres.
 */
export function extractArea(cx, cz, radius) {
  const it = extractAreaSteps(cx, cz, radius);
  let r;
  while (!(r = it.next()).done);
  return r.value;
}

/** extractArea as a generator: yields after each block, returns the area. For time-sliced bakes. */
export function* extractAreaSteps(cx, cz, radius) {
  const i0 = Math.floor((cx - radius) / PX) - 1, i1 = Math.floor((cx + radius) / PX) + 1;
  const j0 = Math.floor((Z0 - (cz + radius)) / PZ) - 1, j1 = Math.floor((Z0 - (cz - radius)) / PZ) + 1;
  const edges = [];
  const parks = [];
  const hatch = [];
  const washes = [];
  const inArea = (r) => r.x1 > cx - radius && r.x0 < cx + radius && r.z1 > cz - radius && r.z0 < cz + radius;
  for (let j = j0; j <= j1; j++) {
    for (let i = i0; i <= i1; i++) {
      const b = mapBlockKind(i, j);
      yield;
      // the home rect is shared by (-1,-1) and (0,-1): draw it once; her plaza swallows 'plaza' blocks (drawn as the plaza)
      if (!b.rect || b.kind === 'none' || b.kind === 'plaza' || (b.kind === 'home' && i !== -1) || !inArea(b.rect)) continue;
      const r = b.rect;
      if (b.kind === 'park') {
        const trees = [];
        const n = 5 + Math.floor(hash01(i, j, 91) * 5);
        for (let k = 0; k < n; k++) {
          const tx = r.x0 + 5 + hash01(i, j, 100 + k) * (r.x1 - r.x0 - 10);
          const tz = r.z0 + 5 + hash01(i, j, 200 + k) * (r.z1 - r.z0 - 10);
          trees.push(tx, tz, 2.2 + hash01(i, j, 300 + k) * 1.6);
        }
        parks.push({ x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, trees, i, j });
      } else {
        if (b.inBand && hash01(i, j, 7) < 0.3) hatch.push({ x0: r.x0, z0: r.z0, x1: r.x1, z1: r.z1, i, j });
        // a faint watercolour tint per block (0..2 picks the tone; alpha by band)
        washes.push(r.x0, r.z0, r.x1, r.z1, Math.floor(hash01(i, j, 13) * 3), b.inBand ? 0.05 + hash01(i, j, 17) * 0.07 : 0.03);
      }
      // four edges, each a gentle quad curve that overshoots its corners a touch (a sketched map)
      const w = b.kind === 'park' ? 0.55 : b.inBand ? 1 : 0.55;
      const pts = [r.x0, r.z0, r.x1, r.z0, r.x1, r.z1, r.x0, r.z1];
      for (let e = 0; e < 4; e++) {
        const ax = pts[e * 2], az = pts[e * 2 + 1];
        const bx = pts[((e + 1) % 4) * 2], bz = pts[((e + 1) % 4) * 2 + 1];
        const len = Math.hypot(bx - ax, bz - az) || 1;
        const ux = (bx - ax) / len, uz = (bz - az) / len;
        const o0 = 0.6 + hash01(i, j, e * 4 + 1) * 2.4, o1 = -0.8 + hash01(i, j, e * 4 + 2) * 2.6;
        const bow = jit(i, j, e * 4 + 3, 0.9);
        edges.push(
          ax - ux * o0 + jit(i, j, e * 4 + 10, 0.35), az - uz * o0 + jit(i, j, e * 4 + 11, 0.35),
          (ax + bx) / 2 - uz * bow, (az + bz) / 2 + ux * bow,
          bx + ux * o1 + jit(i, j, e * 4 + 12, 0.35), bz + uz * o1 + jit(i, j, e * 4 + 13, 0.35),
          w,
        );
      }
    }
  }
  let river = null;
  const bridges = [];
  if (Math.abs(RIVER.z - cz) < radius + RIVER.halfWidth) {
    river = { x0: cx - radius, x1: cx + radius, z0: RIVER.z - RIVER.halfWidth, z1: RIVER.z + RIVER.halfWidth };
    for (let i = i0; i <= i1; i++) {
      const x = zStreetX(i);
      if (Math.abs(x - cx) < radius) bridges.push({ x, z0: RIVER.z - RIVER.halfWidth - 3, z1: RIVER.z + RIVER.halfWidth + 3, half: BRIDGE.halfWidth });
    }
  }
  const plaza = inArea(PLAZA.rect) ? { ...PLAZA.rect } : null;
  const fountain = Math.hypot(FOUNTAIN.x - cx, FOUNTAIN.z - cz) < radius + 10 ? { x: FOUNTAIN.x, z: FOUNTAIN.z, r: FOUNTAIN.radius + 2 } : null;
  const pond = Math.hypot(POND.x - cx, POND.z - cz) < radius + 10 ? { x: POND.x, z: POND.z, r: POND.radius + POND.kerb } : null;
  return { cx, cz, radius, edges: new Float32Array(edges), washes: new Float32Array(washes), parks, river, bridges, plaza, fountain, pond, hatch };
}

/** Where the next ink cut is centred: MAP.lookAhead m ahead along the heading, on a 10 m grid. */
export function inkTarget(x, z, heading, out) {
  out.x = Math.round((x + Math.sin(heading) * MAP.lookAhead) / 10) * 10;
  out.z = Math.round((z - Math.cos(heading) * MAP.lookAhead) / 10) * 10;
  return out;
}

/** True when a cut centred at `centre` ({x, z} or {cx, cz}) no longer suits the target. */
export function needsRecut(target, centre) {
  const cx = centre.cx ?? centre.x, cz = centre.cz ?? centre.z;
  return !(Math.hypot(target.x - cx, target.z - cz) <= MAP.recut);
}

export { HER_DISTANCE };
