// Wind field sampling. Pure (three.js math + core/path + core/breeze only); safe in node tests.
//
//   sampleWind(sources, pos, info:{s, lateral, t?}, out?) => Vector3 (m/s, air-mass velocity)
//   sampleWindDetailed(sources, pos, info, out?) =>
//     {wind: Vector3, dominant: null|'updraft'|'stream'|'cross'|'downdraft', level: 0..1, lift: 0..1, gust: 0..1}
//   (`t` is the flight clock in seconds; without it there is no ambient breeze and no gusts,
//   which keeps pure tests and the physics tests deterministic and calm.)
//
// WindSource (world contract). Both the grid shapes and the legacy ones are accepted:
//   {type:'stream', points:[Vector3|{x,y,z}...], radius, strength, squeeze?}  a polyline along a
//        street at flying height (may turn corners); pushes along the polyline. squeeze 0..1 is the
//        venturi: tall buildings squeeze the street, so the air is faster but the stream narrower.
//   {type:'stream', s0, s1, lateral, height, radius, strength}                legacy: along the guide
//   {type:'thermal'|'updraft', center:Vector3 (base), radius, top, strength, final?}
//        a warm rising column. Thermals weaken with progress (dusk cools the city), except the
//        soft final updraft at her plaza (final: true).
//   {type:'cross', center:Vector3, halfSize:Vector3, dir:Vector3, strength}
//   {type:'downdraft', center:Vector3 (base, on the ground), radius, top, strength}
//        gentle sinking air in a tower's lee. Bounded (DOWNDRAFT_MAX) and gone within
//        DOWNDRAFT_FLOOR m of its base, so on its own it can never push you into the ground.
//   edge winds are implied: past |lateral| > CORRIDOR_HALF_WIDTH - 20 the air turns you back.
//   the ambient breeze (core/breeze.js) adds a gentle drift everywhere, and its gust waves
//   swell the streams and crosswinds as they sweep down the streets.
import { Vector3 } from 'three';
import { CORRIDOR_HALF_WIDTH, HER_DISTANCE } from '../core/config.js';
import { pathFrame } from '../core/path.js';
import { breezeAt } from '../core/breeze.js';

export const UPDRAFT_LIFT = 3.7;   // m/s vertical at the core, strength 1 (net climb ~ +2.2 m/s)
export const THERMAL_LIFT = UPDRAFT_LIFT;
export const STREAM_PUSH = 3.6;    // m/s along the street, strength 1
export const STREAM_LIFT = 0.45;   // m/s, streams also buoy you a little
export const CROSS_PUSH = 2.6;     // m/s along dir, strength 1
export const VENTURI = 0.6;        // squeeze 1 => 60 % faster air...
export const VENTURI_NARROW = 0.3; // ...in a stream 30 % narrower
export const GUST_GAIN = 0.45;     // a full gust swells streams and crosswinds by 45 %
export const AMBIENT_PUSH = 0.6;   // m/s of ambient drift at breeze strength 1
export const DOWNDRAFT_SINK = 1.3; // m/s down at the core, strength 1
export const DOWNDRAFT_MAX = 2.2;  // m/s: total downdraft sink never exceeds this
export const DOWNDRAFT_FLOOR = 3;  // m above its base: no sink at all below this...
export const DOWNDRAFT_FULL = 10;  // ...full sink only from here up
export const THERMAL_FADE = 0.3;   // thermals lose up to 30 % of their lift as dusk cools the city
export const EDGE_START = CORRIDOR_HALF_WIDTH - 20;
export const EDGE_FULL = CORRIDOR_HALF_WIDTH + 10;
export const EDGE_PUSH = 4.5;      // m/s toward the guide at EDGE_FULL...
export const EDGE_GROW = 0.15;     // ...and growing (m/s per m) beyond it...
export const EDGE_MAX = 10;        // ...up to this
export const DEFAULT_UPDRAFT_HEIGHT = 60; // m, used when a source has no top
const ENDS = 8;                    // m of fade at each end of a stream
const DIR_BLEND = 12;              // m: how wide a corner blends the stream direction

const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const num = (x, d) => (Number.isFinite(x) ? x : d);

/** 1 at the core, easing to 0 at the edge (inner 55 % is full strength). */
function radial(d, r) {
  return 1 - smooth(r * 0.55, r, d);
}

/** Thermal lift factor at guide progress s: 1 early, easing to 1 - THERMAL_FADE by dusk. */
export function thermalFade(s) {
  return 1 - THERMAL_FADE * smooth(300, HER_DISTANCE * 0.9, num(s, 0));
}

function columnWeight(w, pos) {
  if (!w.center) return 0;
  const r = num(w.radius, 0) > 0 ? w.radius : 6;
  const dx = pos.x - w.center.x, dz = pos.z - w.center.z;
  const d = Math.hypot(dx, dz);
  if (d >= r) return 0;
  const base = num(w.center.y, 0);
  // guard: a missing or non-numeric top defaults to a 60 m column
  const top = num(w.top, base + DEFAULT_UPDRAFT_HEIGHT);
  if (pos.y < base - 2 || pos.y > top + 4) return 0;
  // full strength through the body, softening over the last ~8 m and gone 4 m above the top
  const vertical = smooth(base - 2, base + 1, pos.y) * (1 - smooth(top - 8, top + 4, pos.y));
  return radial(d, r) * vertical;
}

function legacyStreamWeight(w, pos, info) {
  const s = info.s;
  if (!(s >= w.s0 - ENDS && s <= w.s1 + ENDS)) return 0;
  const ends = smooth(w.s0 - ENDS, w.s0 + ENDS, s) * (1 - smooth(w.s1 - ENDS, w.s1 + ENDS, s));
  const d = Math.hypot(info.lateral - num(w.lateral, 0), pos.y - num(w.height, 15));
  const r = num(w.radius, 8) * (1 - VENTURI_NARROW * squeezeOf(w));
  if (d >= r) return 0;
  return ends * radial(d, r);
}

const squeezeOf = (w) => Math.min(1, Math.max(0, num(w.squeeze, 0)));

// ---- polyline streams: per-source cache of segments (keyed by the points array)
const polyCache = new WeakMap();
function polyOf(w) {
  const pts = w.points;
  let c = polyCache.get(pts);
  if (c) return c;
  const n = pts.length;
  const fallbackY = num(w.height, 15);
  const P = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    P[i * 3] = num(pts[i].x, 0); P[i * 3 + 1] = num(pts[i].y, fallbackY); P[i * 3 + 2] = num(pts[i].z, 0);
  }
  const segs = Math.max(0, n - 1);
  const T = new Float64Array(segs * 3), len = new Float64Array(segs), cum = new Float64Array(n);
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, P[i * 3]); maxX = Math.max(maxX, P[i * 3]);
    minY = Math.min(minY, P[i * 3 + 1]); maxY = Math.max(maxY, P[i * 3 + 1]);
    minZ = Math.min(minZ, P[i * 3 + 2]); maxZ = Math.max(maxZ, P[i * 3 + 2]);
  }
  for (let i = 0; i < segs; i++) {
    const dx = P[i * 3 + 3] - P[i * 3], dy = P[i * 3 + 4] - P[i * 3 + 1], dz = P[i * 3 + 5] - P[i * 3 + 2];
    const l = Math.hypot(dx, dy, dz);
    len[i] = l;
    cum[i + 1] = cum[i] + l;
    if (l > 1e-9) { T[i * 3] = dx / l; T[i * 3 + 1] = dy / l; T[i * 3 + 2] = dz / l; }
  }
  c = { n, P, T, len, cum, total: cum[n - 1] ?? 0, minX, maxX, minY, maxY, minZ, maxZ };
  polyCache.set(pts, c);
  return c;
}

const _dir = new Vector3();
/**
 * Polyline stream at pos: returns the weight (0..1) and writes the flow direction
 * into _dir (unit). Direction is a distance-weighted blend of the segment tangents,
 * so it turns smoothly through corners.
 */
function polyStreamWeight(w, pos) {
  if (!Array.isArray(w.points) || w.points.length < 2) return 0;
  const c = polyOf(w);
  const r = num(w.radius, 8) * (1 - VENTURI_NARROW * squeezeOf(w));
  if (!(r > 0)) return 0;
  const pad = Math.max(r, DIR_BLEND);
  if (pos.x < c.minX - pad || pos.x > c.maxX + pad || pos.z < c.minZ - pad || pos.z > c.maxZ + pad
    || pos.y < c.minY - r || pos.y > c.maxY + r) return 0;
  let best = Infinity, bestAlong = 0;
  let dx = 0, dy = 0, dz = 0;
  const inv = 1 / (DIR_BLEND * DIR_BLEND);
  for (let i = 0; i < c.n - 1; i++) {
    const l = c.len[i];
    if (l < 1e-9) continue;
    const ax = c.P[i * 3], ay = c.P[i * 3 + 1], az = c.P[i * 3 + 2];
    const tx = c.T[i * 3], ty = c.T[i * 3 + 1], tz = c.T[i * 3 + 2];
    const px = pos.x - ax, py = pos.y - ay, pz = pos.z - az;
    const u = Math.min(l, Math.max(0, px * tx + py * ty + pz * tz));
    const ex = px - tx * u, ey = py - ty * u, ez = pz - tz * u;
    const d2 = ex * ex + ey * ey + ez * ez;
    if (d2 < best) { best = d2; bestAlong = c.cum[i] + u; }
    const g = Math.exp(-d2 * inv);
    dx += tx * g; dy += ty * g; dz += tz * g;
  }
  const d = Math.sqrt(best);
  if (d >= r) return 0;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return 0;
  _dir.set(dx / len, dy / len, dz / len);
  const e = Math.min(ENDS, c.total / 4);
  const ends = smooth(-e, e, bestAlong) * (1 - smooth(c.total - e, c.total + e, bestAlong));
  return ends * radial(d, r);
}

function crossWeight(w, pos) {
  const hs = w.halfSize;
  if (!w.center || !hs) return 0;
  const ax = Math.abs(pos.x - w.center.x), ay = Math.abs(pos.y - w.center.y), az = Math.abs(pos.z - w.center.z);
  if (ax >= hs.x || ay >= hs.y || az >= hs.z) return 0;
  // soft box: fade over the outer 30 % of each half-extent
  return (1 - smooth(hs.x * 0.7, hs.x, ax)) * (1 - smooth(hs.y * 0.7, hs.y, ay)) * (1 - smooth(hs.z * 0.7, hs.z, az));
}

const _f = { tangent: new Vector3(), right: new Vector3() };
let _fS = NaN;
function frameAt(s) {
  if (s !== _fS) {
    const f = pathFrame(s);
    _f.tangent.copy(f.tangent);
    _f.right.copy(f.right);
    _fS = s;
  }
  return _f;
}

const _breeze = { dir: new Vector3(), strength: 0, gust: 0 };
const ZERO_INFO = { s: 0, lateral: 0 };

/** Wind velocity plus which source type dominates (for inWind / audio / visuals). */
export function sampleWindDetailed(sources, pos, pathInfo, out = new Vector3(), res = null) {
  out.set(0, 0, 0);
  const info = pathInfo ?? ZERO_INFO;
  const s = num(info.s, 0);
  let dominant = null, best = 0, level = 0, lift = 0, sink = 0, gust = 0;
  const list = sources ?? [];

  // the ambient breeze: a gentle drift everywhere, and gust waves for the streets
  if (Number.isFinite(info.t)) {
    breezeAt(pos.x, pos.z, info.t, _breeze);
    gust = _breeze.gust;
    out.addScaledVector(_breeze.dir, AMBIENT_PUSH * _breeze.strength);
  }
  const swell = 1 + GUST_GAIN * gust;

  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (!w) continue;
    const k = num(w.strength, 1);
    let wt = 0, mag = 0, type = w.type;
    if (type === 'updraft' || type === 'thermal') {
      type = 'updraft';
      wt = columnWeight(w, pos);
      if (wt > 0) {
        const fade = w.final ? 1 : thermalFade(s);
        mag = THERMAL_LIFT * k * wt * fade;
        out.y += mag;
        lift = Math.max(lift, Math.min(1, wt * k * fade));
      }
    } else if (type === 'stream') {
      const sq = squeezeOf(w);
      if (Array.isArray(w.points)) {
        wt = polyStreamWeight(w, pos);
        if (wt > 0) {
          mag = STREAM_PUSH * k * wt * (1 + VENTURI * sq) * swell;
          out.addScaledVector(_dir, mag);
        }
      } else {
        wt = legacyStreamWeight(w, pos, info);
        if (wt > 0) {
          mag = STREAM_PUSH * k * wt * (1 + VENTURI * sq) * swell;
          out.addScaledVector(frameAt(s).tangent, mag);
        }
      }
      if (wt > 0) out.y += STREAM_LIFT * k * wt;
    } else if (type === 'cross') {
      wt = crossWeight(w, pos);
      if (wt > 0) {
        const d = w.dir ?? _breeze.dir;
        const len = Math.hypot(d.x, d.y, d.z) || 1;
        mag = CROSS_PUSH * k * wt * swell;
        out.x += (d.x / len) * mag;
        out.y += (d.y / len) * mag;
        out.z += (d.z / len) * mag;
      }
    } else if (type === 'downdraft') {
      wt = columnWeight(w, pos);
      if (wt > 0) {
        // never near the ground: the sink fades out over the last DOWNDRAFT_FULL m above the base
        const h = pos.y - num(w.center.y, 0);
        const guard = smooth(DOWNDRAFT_FLOOR, DOWNDRAFT_FULL, h);
        mag = DOWNDRAFT_SINK * k * wt * guard;
        sink += mag;
      }
    } else {
      continue;
    }
    if (wt > 0.15 && mag > best) { best = mag; dominant = type; }
    level = Math.max(level, Math.min(1, wt * k));
  }
  if (sink > 0) out.y -= Math.min(DOWNDRAFT_MAX, sink);

  // implied edge wind: turns you back toward the guide, growing smoothly
  const a = Math.abs(num(info.lateral, 0));
  if (a > EDGE_START) {
    const push = Math.min(EDGE_MAX, EDGE_PUSH * smooth(EDGE_START, EDGE_FULL, a) + EDGE_GROW * Math.max(0, a - EDGE_FULL));
    out.addScaledVector(frameAt(s).right, -Math.sign(info.lateral) * push);
  }

  // (res: an object to reuse for the result, so the per-substep call allocates nothing)
  const r = res ?? {};
  r.wind = out; r.dominant = dominant; r.level = level; r.lift = lift; r.gust = gust;
  return r;
}

/** sampleWind(sources, pos, {s, lateral, t?}) => Vector3 wind velocity (m/s). */
export function sampleWind(sources, pos, pathInfo, out = new Vector3()) {
  return sampleWindDetailed(sources, pos, pathInfo, out).wind;
}
