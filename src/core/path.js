// The guide route: an abstract staircase of straight runs joined by large
// rounded 90° corners, parameterised by arc length s (meters). s=0 is the
// apartment window at the origin, heading -Z. The guide is not a street: it
// defines progress, districts, the palette and where she is. It is snapped to
// the street grid (world/grid.js) so its straight runs lie on street centres
// and her plaza (s = HER_DISTANCE) sits on an intersection.
// Pure (three.js math only); safe to import in node tests.
//
// Headings alternate: -Z, (right) +X, (left) -Z, (right) +X, ... Corners turn
// right then left in turn, every ~450–600 m, radius GUIDE_R. Before s=0 the
// guide runs straight back along +Z.
import { Vector3 } from 'three';
import { SEED } from './config.js';

/** Longest supported arc length; the segment list never grows past this. */
export const MAX_PATH_S = 100000;

// Snap targets (must match world/grid.js: streets every 84 m in x, every 114 m in z, z0 = -12).
const PX = 84, PZ = 114, Z0 = -12;
// Her (s = 2000) on the intersection x = 14*84, z = Z0 - 9*114 needs
// 962 + R (6 - 1.5 pi) = 14*84, i.e. R ~ 166.2 m (see the G-Layout report).
export const GUIDE_R = (14 * PX - 962) / (6 - 1.5 * Math.PI);
const HALF_ARC = (GUIDE_R * Math.PI) / 4;  // a corner spans s in [mid - HALF_ARC, mid + HALF_ARC]
const L1 = 7 * PX - 2 * GUIDE_R;            // first +X straight: the next -Z run lies on x = 7*84
const L2 = 5 * PZ - 2 * GUIDE_R;            // the -Z straight between corners 2 and 3
const M1 = HALF_ARC + (4 * PZ - Z0) - GUIDE_R;  // first +X run on the street z = Z0 - 4*114

/** Corner midpoints (s) and turn (+1 right, -1 left). The first four are hand-placed. */
const corners = [];
{
  const m1 = M1;
  const m2 = m1 + 2 * HALF_ARC + L1;
  const m3 = m2 + 2 * HALF_ARC + L2;
  corners.push({ mid: m1, dir: 1 }, { mid: m2, dir: -1 }, { mid: m3, dir: 1 });
  // after her: her plaza (s 1895–2065) stays straight, so this run is longer
  corners.push({ mid: 2215, dir: -1 });
}

// deterministic spacing past the hand-placed corners (no rng import: keep path.js leaf-pure)
function spacing(k) {
  let h = (Math.imul(k + 1, 0x9e3779b1) ^ SEED) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return 450 + 150 * (h / 4294967296);
}

// Segments: {type:'line'|'arc', s0, s1, x, z, th (heading at s0), dir, cx, cz}
const segs = [];
let builtTo = 0; // s up to which segments exist

function headingVec(th) { return [Math.sin(th), -Math.cos(th)]; }

function pushLine(s0, s1, x, z, th) {
  segs.push({ type: 'line', s0, s1, x, z, th });
  const [tx, tz] = headingVec(th);
  return [x + tx * (s1 - s0), z + tz * (s1 - s0)];
}

function pushArc(s0, s1, x, z, th, dir) {
  // centre is to the right (dir=+1) or left (dir=-1) of the heading
  const rx = Math.cos(th), rz = Math.sin(th);
  const cx = x + dir * GUIDE_R * rx, cz = z + dir * GUIDE_R * rz;
  segs.push({ type: 'arc', s0, s1, x, z, th, dir, cx, cz });
  const th1 = th + dir * (s1 - s0) / GUIDE_R;
  return [cx - dir * GUIDE_R * Math.cos(th1), cz - dir * GUIDE_R * Math.sin(th1)];
}

function ensure(sMax) {
  if (!(sMax > builtTo - 1)) return;
  sMax = Math.min(sMax, MAX_PATH_S + 1000);
  while (builtTo <= sMax) {
    const k = segs.length / 2; // one line + one arc per corner
    while (corners.length <= k) {
      const last = corners[corners.length - 1];
      corners.push({ mid: last.mid + spacing(corners.length), dir: -last.dir });
    }
    const c = corners[k];
    let x = 0, z = 0, th = 0;
    if (segs.length) {
      const p = endOf(segs[segs.length - 1]);
      x = p[0]; z = p[1]; th = p[2];
    }
    const a = c.mid - HALF_ARC, b = c.mid + HALF_ARC;
    [x, z] = pushLine(builtTo, a, x, z, th);
    pushArc(a, b, x, z, th, c.dir);
    builtTo = b;
  }
}

function endOf(g) {
  if (g.type === 'line') {
    const [tx, tz] = headingVec(g.th);
    return [g.x + tx * (g.s1 - g.s0), g.z + tz * (g.s1 - g.s0), g.th];
  }
  const th1 = g.th + g.dir * (g.s1 - g.s0) / GUIDE_R;
  return [g.cx - g.dir * GUIDE_R * Math.cos(th1), g.cz - g.dir * GUIDE_R * Math.sin(th1), th1];
}

// Non-finite s (NaN, +-Infinity) never reaches the segments: NaN -> 0, and
// everything is clamped to [-MAX_PATH_S, MAX_PATH_S].
function safeS(s) {
  if (Number.isNaN(s)) return 0;
  return Math.max(-MAX_PATH_S, Math.min(MAX_PATH_S, s));
}

function segAt(s) {
  ensure(s + 1);
  let lo = 0, hi = segs.length - 1;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (segs[m].s1 <= s) lo = m + 1; else hi = m;
  }
  return segs[lo];
}

/** Heading at s (radians from -Z toward +X). */
function headingAt(s) {
  s = safeS(s);
  if (s <= 0) return 0;
  const g = segAt(s);
  return g.type === 'line' ? g.th : g.th + g.dir * (s - g.s0) / GUIDE_R;
}

/** Ground point (y=0) at arc length s. Before s=0 the guide runs straight back along +Z. */
export function pathPoint(s, out = new Vector3()) {
  s = safeS(s);
  if (s <= 0) return out.set(0, 0, -s);
  const g = segAt(s);
  if (g.type === 'line') {
    const [tx, tz] = headingVec(g.th);
    return out.set(g.x + tx * (s - g.s0), 0, g.z + tz * (s - g.s0));
  }
  const th = g.th + g.dir * (s - g.s0) / GUIDE_R;
  return out.set(g.cx - g.dir * GUIDE_R * Math.cos(th), 0, g.cz - g.dir * GUIDE_R * Math.sin(th));
}

/** Guide heading at s (radians from -Z toward +X, wrapped to ±pi). Allocation-free. */
export function pathHeading(s) {
  const th = headingAt(s);
  return Math.atan2(Math.sin(th), Math.cos(th));
}

/**
 * {point (y=0), tangent (unit, xz), right (unit, = tangent x up)} at s.
 * Returns fresh vectors.
 */
export function pathFrame(s) {
  const point = pathPoint(s);
  const th = headingAt(s);
  const tangent = new Vector3(Math.sin(th), 0, -Math.cos(th));
  const right = new Vector3(-tangent.z, 0, tangent.x);
  return { point, tangent, right };
}

/** The guide's corners up to sMax: [{mid, s0, s1, dir}] (for layout and tests). */
export function guideCorners(sMax) {
  ensure(Math.min(sMax, MAX_PATH_S));
  const out = [];
  for (const g of segs) if (g.type === 'arc' && g.s0 <= sMax) out.push({ mid: (g.s0 + g.s1) / 2, s0: g.s0, s1: g.s1, dir: g.dir, cx: g.cx, cz: g.cz });
  return out;
}

// --------------------------------------------------------------- projection
// u = x - z grows monotonically along the guide (every heading is between -Z
// and +X), at 1..sqrt(2) per metre. That bounds where the nearest point can be.
const uOf = (x, z) => x - z;

function sForU(u) {
  // smallest s with u(s) >= u (binary search on s; u(s) is increasing)
  if (u <= 0) return u; // behind the start: u(s) = s for s <= 0
  let lo = 0, hi = Math.max(1, u);
  ensure(hi + 1);
  for (let k = 0; k < 34; k++) {
    const m = (lo + hi) / 2;
    pathPoint(m, _p);
    if (uOf(_p.x, _p.z) < u) lo = m; else hi = m;
  }
  return hi;
}

const _p = new Vector3();

/** Exact closest point on one segment: {s, d2, lat}. */
function projectSeg(g, x, z, best) {
  let s;
  if (g.type === 'line') {
    const [tx, tz] = headingVec(g.th);
    const t = Math.max(0, Math.min(g.s1 - g.s0, (x - g.x) * tx + (z - g.z) * tz));
    s = g.s0 + t;
  } else {
    // direction from the centre to the point gives the heading of the nearest arc point
    const vx = x - g.cx, vz = z - g.cz;
    let th = Math.atan2(-g.dir * vz, -g.dir * vx);
    let dth = (th - g.th) * g.dir; // travelled angle
    dth = ((dth % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI; // to (-pi, pi]
    const span = (g.s1 - g.s0) / GUIDE_R;
    if (vx * vx + vz * vz < 1e-9) dth = span / 2;
    s = g.s0 + Math.max(0, Math.min(span, dth)) * GUIDE_R;
  }
  pathPoint(s, _p);
  const dx = x - _p.x, dz = z - _p.z;
  const d2 = dx * dx + dz * dz;
  if (d2 < best.d2 - 1e-9) { best.d2 = d2; best.s = s; }
}

/**
 * Closest guide point to pos (xz only). The answer is unique inside the
 * playable band (|lateral| < GUIDE_R), so it never jumps across a corner;
 * hintS only breaks exact ties (the start, far outside the band).
 * Returns {s, lateral}; lateral is positive to the right of the guide.
 */
export function projectToPath(pos, hintS = 0) {
  const x = pos?.x, z = pos?.z;
  const hint = Number.isFinite(hintS) ? safeS(hintS) : 0;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { s: hint, lateral: 0 };

  const best = { s: hint, d2: Infinity };
  // behind the start: the straight back along +Z
  {
    const s = Math.min(0, Math.max(-MAX_PATH_S, -z));
    const d2 = x * x + (z + s) ** 2;
    best.s = s; best.d2 = d2;
  }
  // |u(s*) - u| <= sqrt(2) d* <= sqrt(2) d(s_u), so only that s range can hold the nearest point
  const u = uOf(x, z);
  const su = Math.max(0, sForU(u));
  pathPoint(su, _p);
  const du2 = (x - _p.x) ** 2 + (z - _p.z) ** 2;
  if (du2 < best.d2) { best.d2 = du2; best.s = su; }
  const dMax = Math.sqrt(best.d2) * 1.4143 + 1;
  const sLo = Math.max(0, sForU(u - dMax) - 1);
  const sHi = Math.min(MAX_PATH_S, sForU(u + dMax) + 1);
  if (sHi > 0) {
    ensure(sHi + 1);
    for (const g of segs) {
      if (g.s1 < sLo) continue;
      if (g.s0 > sHi) break;
      projectSeg(g, x, z, best);
    }
  }
  const s = safeS(best.s);
  pathPoint(s, _p);
  const th = headingAt(s);
  // right = (cos th, sin th)
  const lateral = (x - _p.x) * Math.cos(th) + (z - _p.z) * Math.sin(th);
  return { s, lateral };
}
