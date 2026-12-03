// "Reasonable player" bots for the difficulty simulation (scripts/sim-difficulty.mjs),
// for the street grid. Pure helpers (three.js math + core/path + world/grid only),
// tested in tests/scripts/bot.test.js.
//
// Honesty: a bot only uses what a player can see on screen.
//   - wind sources within its sight (SIGHT = 120 m for a comfortable player) and
//     not behind it (the wind visuals show where they are: ribbons down the
//     streets, shimmer over warm roofs, falling leaves in downdrafts),
//   - solid obstacles along a line it could fly (buildings are visible),
//   - its own height, speed and heading, the street grid around it, and roughly
//     which way she is (her glow on the horizon: the guide direction ahead).
// It never reads future wind or wind out of sight, and its hands are imperfect:
// a reaction lag, an aiming error per target, input jitter and the odd lapse.
//
// Wind shapes (world contract): stream {points, radius, strength, squeeze}
// (legacy {s0, s1, lateral, height} too), thermal / legacy updraft
// {center, radius, top, strength}, cross {center, halfSize, dir, strength},
// downdraft {center, radius, top, strength}.
import { Vector3 } from 'three';
import { pathFrame, projectToPath } from '../src/core/path.js';
import { PX, PZ, Z0, gridCell, blockOf, blockRect } from '../src/world/grid.js';

export const SIGHT = 120;          // m a comfortable player reads the wind ahead
export const SINK = 1.6;           // m/s a player expects to lose gliding hands-off
export const HER_AHEAD = 50;       // m of guide ahead that says which way she is

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const headingOf = (vx, vz) => Math.atan2(vx, -vz);

/** Seeded uniform PRNG (mulberry32), for the bot's own per-run randomness. */
export function botRand(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal from a uniform source. */
export function gauss(rand) {
  const u = Math.max(1e-9, rand()), v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** The world axis direction toward her from guide s: {x, z} with one of them ±1. */
export function towardHer(s) {
  const t = pathFrame(Math.max(0, s) + HER_AHEAD).tangent;
  return Math.abs(t.x) > Math.abs(t.z) ? { x: Math.sign(t.x), z: 0 } : { x: 0, z: Math.sign(t.z) || -1 };
}

/** Guide s of a wind source (cached on the source; layout puts an approximate s on most). */
function sourceS(w) {
  if (w._botS !== undefined) return w._botS;
  let p = w.center;
  if (!p && Array.isArray(w.points) && w.points.length) p = w.points[Math.floor(w.points.length / 2)];
  w._botS = p ? projectToPath(p).s : (w.s ?? (w.s0 !== undefined ? (w.s0 + w.s1) / 2 : 0));
  return w._botS;
}

const _q = { x: 0, y: 0, z: 0 };
/**
 * Nearest point on a stream's polyline to pos: {x, y, z, dist (horizontal), tx, tz
 * (unit direction of the air there), along, total}. Legacy streams (no points) => null.
 */
export function streamNearest(w, pos) {
  const P = w.points;
  if (!Array.isArray(P) || P.length < 2) return null;
  let best = null, cum = 0;
  for (let i = 0; i < P.length - 1; i++) {
    const a = P[i], b = P[i + 1];
    const ex = b.x - a.x, ez = b.z - a.z;
    const l = Math.hypot(ex, ez);
    if (l < 1e-6) continue;
    const tx = ex / l, tz = ez / l;
    const u = clamp((pos.x - a.x) * tx + (pos.z - a.z) * tz, 0, l);
    _q.x = a.x + tx * u; _q.z = a.z + tz * u;
    _q.y = (a.y ?? w.height ?? 15) + ((b.y ?? a.y ?? 15) - (a.y ?? 15)) * (u / l);
    const d = Math.hypot(pos.x - _q.x, pos.z - _q.z);
    if (!best || d < best.dist) best = { x: _q.x, y: _q.y, z: _q.z, dist: d, tx, tz, along: cum + u };
    cum += l;
  }
  if (best) best.total = cum;
  return best;
}

/** Horizontal distance from pos to a source (thermal/downdraft centre, stream line, cross box). */
function sourceDist(w, pos) {
  if (w.center) return Math.hypot(w.center.x - pos.x, w.center.z - pos.z);
  const n = streamNearest(w, pos);
  return n ? n.dist : Infinity;
}

/**
 * Wind sources a player can see from the plane: within sight (horizontally), and
 * not behind it along the guide (the one being ridden stays visible).
 */
export function visibleWinds(sources, st, sight = SIGHT) {
  const out = [];
  const pos = st.position;
  for (const w of sources ?? []) {
    if (!w || !w.type) continue;
    const d = sourceDist(w, pos);
    if (!(d <= sight)) continue;
    if (w.type === 'stream' && Array.isArray(w.points)) {
      // a street breeze is "ahead" while some of it is still in front of us
      const n = streamNearest(w, pos);
      if (n.along > n.total - 10) continue;
    } else if (sourceS(w) < st.s - Math.max(12, (w.radius ?? 8) + 4)) continue;
    out.push(w);
  }
  return out;
}

/** Height a hands-off glide from y keeps after flying dist m (margin scales the caution). */
export const arriveHeight = (y, dist, speed, margin = 1) => y - SINK * (dist / Math.max(speed, 6)) * margin;

const _probe = new Vector3();

/**
 * Is a straight glide from `from` (height y0) to (x, z) at height y1 free of solid
 * obstacles (buildings, kiosks, chimneys) and above the ground? What a player sees.
 */
export function lineClear(world, from, x, z, y0, y1, { step = 4, radius = 1.4 } = {}) {
  const d = Math.hypot(x - from.x, z - from.z);
  const n = Math.max(1, Math.ceil(d / step));
  for (let i = 1; i <= n; i++) {
    const k = i / n;
    _probe.set(from.x + (x - from.x) * k, y0 + (y1 - y0) * k, from.z + (z - from.z) * k);
    const g = world.groundHeight?.(_probe.x, _probe.z) ?? 0;
    if (_probe.y < g + 1) return false;
    const hit = world.collide?.(_probe, radius);
    if (hit && hit.kind === 'solid') return false;
  }
  return true;
}

/**
 * Choose what to fly toward. Returns null (follow the streets toward her) or
 * {kind:'thermal'|'stream', x, z, height, w}.
 * opts: margin (caution), roofs (will hop onto rooftop thermals), lowHeight,
 * stick (the current target: a small bonus, no dithering), used (a Set of
 * thermals already flown through: a pass gives its lift once).
 */
export function chooseTarget(winds, st, world, { margin = 1, roofs = true, lowHeight = 16, stick = null, used = null } = {}) {
  const pos = st.position, y = pos.y, speed = st.speed;
  const D = towardHer(st.s);
  const hdg = headingOf(st.velocity.x, st.velocity.z);
  let best = null, bestScore = Infinity;
  for (const w of winds) {
    if (used?.has(w)) continue; // a column already flown through
    let cand = null, score = 0;
    if (w.type === 'thermal' || w.type === 'updraft') {
      const c = w.center;
      const base = c.y ?? 0, top = w.top ?? base + 60;
      if (!roofs && base > 2) continue;
      const d = Math.hypot(c.x - pos.x, c.z - pos.z);
      if (y > top - 6) continue;                                 // nothing left to gain
      const arrive = arriveHeight(y, d, speed, margin);
      if (arrive < base + 3.5 || arrive > top - 3) continue;     // can't get there with height to use
      // no backtracking, no U-turns: it must lie ahead, toward her, within the band
      const back = -((c.x - pos.x) * D.x + (c.z - pos.z) * D.z);
      if (back > 8) continue;
      const turn = d > 6 ? Math.abs(wrap(headingOf(c.x - pos.x, c.z - pos.z) - hdg)) : 0;
      if (turn > 1.6) continue;
      const tLat = Math.abs(projectToPath(c).lateral);
      if (tLat > 100) continue;
      if (d > (w.radius ?? 8) && !lineClear(world, pos, c.x, c.z, y, arrive)) continue;
      cand = { kind: 'thermal', x: c.x, z: c.z, height: arrive, w };
      // out toward the band edge costs: the air there turns you back
      score = d + turn * 35 + Math.max(0, back) * 2 - (base > 2 ? 0 : 6) + 2 * Math.max(0, tLat - Math.max(50, Math.abs(st.lateral ?? 0)));
      if (y < lowHeight) score -= 15;                            // low: lift first
    } else if (w.type === 'stream') {
      const n = streamNearest(w, pos);
      if (!n) continue;
      const toward = n.tx * D.x + n.tz * D.z;
      if (toward < 0.5) continue;                                 // it must carry us toward her
      const join = Math.min(n.along + 12, n.total - 8);
      if (join <= n.along) continue;
      // join a little way along it
      const P = w.points;
      const jx = n.x + n.tx * (join - n.along), jz = n.z + n.tz * (join - n.along);
      const d = Math.hypot(jx - pos.x, jz - pos.z);
      const arrive = arriveHeight(y, d, speed, margin);
      const r = w.radius ?? 8;
      // join near its core height: climbing up to one is impossible, a long dive wastes height
      if (arrive < n.y - r * 0.6 || arrive > n.y + r * 0.5) continue;
      if (n.total - join < 20 || !P) continue;
      const turn = d > 6 ? Math.abs(wrap(headingOf(jx - pos.x, jz - pos.z) - hdg)) : 0;
      if (turn > 1.2) continue;
      if (n.dist > 3 && !lineClear(world, pos, jx, jz, y, arrive)) continue;
      cand = { kind: 'stream', x: jx, z: jz, height: n.y, w, tx: n.tx, tz: n.tz };
      score = d + turn * 35 + (y < lowHeight ? 45 : 20);
    }
    if (!cand) continue;
    if (stick && cand.w === stick) score -= 20;                   // don't dither between targets
    if (score < bestScore) { bestScore = score; best = cand; }
  }
  return best;
}

/** The next intersection centre ahead along the street the plane is on (axis 'x' | 'z'). */
function nextCrossing(pos, axis, dirSign) {
  if (axis === 'z') {
    // X-streets at z = Z0 - j*PZ; moving along z by dirSign
    const j = (Z0 - pos.z) / PZ;
    const jn = dirSign < 0 ? Math.floor(j + 1e-6) + 1 : Math.ceil(j - 1e-6) - 1;
    return { x: Math.round(pos.x / PX) * PX, z: Z0 - jn * PZ };
  }
  const i = pos.x / PX;
  const inext = dirSign > 0 ? Math.floor(i + 1e-6) + 1 : Math.ceil(i - 1e-6) - 1;
  return { x: inext * PX, z: Z0 - Math.round((Z0 - pos.z) / PZ) * PZ };
}

/**
 * Where to fly with no wind target: down the street the plane is on, toward
 * her; at a corner of the guide, on to the next intersection and turn into the
 * cross street there (never through a block). High above the roofs, straight on.
 */
export function cruiseAim(st) {
  const pos = st.position, v = st.velocity;
  const D = towardHer(st.s);
  if (gridCell(pos.x, pos.z).kind === 'block') {
    // over a block (after a rooftop hop): back down into the street beside it
    // that leads toward her, before sinking below the roofs
    const { i, j } = blockOf(pos.x, pos.z);
    const R = blockRect(i, j);
    const exits = [
      { x: R.x0 - 12, z: pos.z, nx: -1, nz: 0 }, { x: R.x1 + 12, z: pos.z, nx: 1, nz: 0 },
      { x: pos.x, z: R.z0 - 12, nx: 0, nz: -1 }, { x: pos.x, z: R.z1 + 12, nx: 0, nz: 1 },
    ];
    let best = null, bc = Infinity;
    for (const e of exits) {
      const c = Math.hypot(e.x - pos.x, e.z - pos.z) - 25 * (e.nx * D.x + e.nz * D.z);
      if (c < bc) { bc = c; best = e; }
    }
    return { x: best.x + D.x * 20, z: best.z + D.z * 20 };
  }
  // pushed out to the band edge (the edge wind is in your face): turn back in
  if (Math.abs(st.lateral ?? 0) > 105) {
    const g = pathFrame(Math.max(0, st.s) + 40).point;
    return { x: g.x, z: g.z };
  }
  const want = D.x !== 0 ? 'x' : 'z';
  // already heading roughly her way (e.g. leaving a thermal diagonally): that street
  const vl = Math.hypot(v.x, v.z) || 1;
  const along = (v.x * D.x + v.z * D.z) / vl > 0.6 ? want : Math.abs(v.x) > Math.abs(v.z) ? 'x' : 'z';
  const sgn = along === 'z' ? Math.sign(v.z) || -1 : Math.sign(v.x) || 1;
  // the nearest intersection on this street: a turn takes ~15 m, so turn when it
  // is close ahead or just behind (still in the crossing)
  const near = { x: Math.round(pos.x / PX) * PX, z: Z0 - Math.round((Z0 - pos.z) / PZ) * PZ };
  const ahead = along === 'z' ? (near.z - pos.z) * sgn : (near.x - pos.x) * sgn;
  const inCrossing = Math.abs(pos.x - near.x) < 18 && Math.abs(pos.z - near.z) < 18;
  const lead = Math.max(30, 2.4 * (st.speed ?? 11)); // a faster plane turns wider: start sooner
  const atCrossing = (ahead < lead && ahead > -10) || inCrossing;
  if (along === want) {
    // far out toward the band edge: take the next cross street back toward the guide
    const lat = st.lateral ?? 0;
    if (Math.abs(lat) > 80 && atCrossing) {
      const r = pathFrame(Math.max(0, st.s)).right;
      const inX = want === 'z' ? -Math.sign(lat) * Math.sign(r.x || 1) : 0;
      const inZ = want === 'x' ? -Math.sign(lat) * Math.sign(r.z || 1) : 0;
      return { x: near.x + inX * 40, z: near.z + inZ * 40 };
    }
    // hold the street centreline (the nearest street along this axis); from the
    // cross street, through the middle of the intersection first
    const c = gridCell(pos.x, pos.z);
    if (want === 'z') {
      const sx = Math.round(pos.x / PX) * PX;
      if (c.kind === 'xstreet' && Math.abs(pos.x - sx) > 9) return { x: sx, z: near.z + D.z * 12 };
      return { x: sx, z: pos.z + D.z * 30 };
    }
    const sz = Z0 - Math.round((Z0 - pos.z) / PZ) * PZ;
    if (c.kind === 'zstreet' && Math.abs(pos.z - sz) > 9) return { x: near.x + D.x * 12, z: sz };
    return { x: pos.x + D.x * 30, z: sz };
  }
  if (atCrossing) return { x: near.x + D.x * 40, z: near.z + D.z * 40, turn: true }; // round the corner toward her
  return nextCrossing(pos, along, sgn);                           // on to the intersection
}

/** True once the plane has passed through (or by) a thermal target: drop it and mark it used. */
export function thermalDone(target, st) {
  if (!target || target.kind !== 'thermal') return false;
  const dx = target.x - st.position.x, dz = target.z - st.position.z;
  const d = Math.hypot(dx, dz);
  const r = target.w.radius ?? 8;
  const ahead = dx * st.velocity.x + dz * st.velocity.z;
  return d < r * 0.35 || (ahead < 0 && d < r * 1.6) || st.position.y > (target.w.top ?? 60) - 4;
}

/** Lateral nudge (m, + = right of the heading) that keeps the line ahead out of visible downdrafts. */
export function downdraftDodge(winds, pos, heading, ahead = 60) {
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  let nudge = 0;
  for (const w of winds) {
    if (w.type !== 'downdraft' || !w.center) continue;
    const dx = w.center.x - pos.x, dz = w.center.z - pos.z;
    const a = dx * fx + dz * fz;
    if (a < -2 || a > ahead) continue;
    const lat = dx * -fz + dz * fx; // + = right
    const need = (w.radius ?? 8) + 4;
    if (Math.abs(lat) < need) nudge += (lat >= 0 ? -1 : 1) * (need - Math.abs(lat));
  }
  return clamp(nudge, -10, 10);
}

/**
 * Is something solid on the line of flight? Probes along a heading/climb at a
 * few distances (what a player sees straight ahead). Returns the distance or 0.
 */
export function lineBlocked(world, pos, heading, gamma, dists = [5, 10, 16, 24]) {
  const ch = Math.cos(gamma);
  for (const d of dists) {
    _probe.set(pos.x + Math.sin(heading) * ch * d, pos.y + Math.sin(gamma) * d, pos.z - Math.cos(heading) * ch * d);
    const ground = world.groundHeight?.(_probe.x, _probe.z) ?? 0;
    if (_probe.y < ground + 0.6) return d;
    const hit = world.collide?.(_probe, 0.9);
    if (hit && hit.kind === 'solid') return d;
  }
  return 0;
}

/**
 * The bot's desired stick for this moment (before reaction lag and jitter).
 * st: FlightState; target: from chooseTarget (or null); aimErr: m of aiming error.
 * opts.dodge: m of lateral nudge (downdraft avoidance).
 */
export function desiredInput(st, target, world, { aimErr = 0, inWind = null, dodge = 0 } = {}) {
  const { position, velocity } = st;
  const heading = headingOf(velocity.x, velocity.z);
  const flat = Math.hypot(velocity.x, velocity.z);
  const gamma = Math.atan2(velocity.y, Math.max(flat, 1e-3));

  let aim, pitch = 0;
  // a corner of the route comes first: a thermal in the crossing is not worth
  // overshooting the turn (at speed the turn is wide)
  const corner = cruiseAim(st);
  if (target && corner.turn && Math.hypot(target.x - position.x, target.z - position.z) > 6) target = null;
  if (target) {
    aim = { x: target.x, z: target.z };
    if (target.kind === 'thermal') {
      const d = Math.hypot(target.x - position.x, target.z - position.z);
      // in the column: ease the nose up a little to linger in the lift
      if (inWind === 'updraft' || d < (target.w.radius ?? 8) * 0.7) pitch = st.speed > 9 ? 0.3 : 0;
    } else {
      // settle onto the stream's height, then ride it along the street
      pitch = clamp((target.height - position.y) * 0.08, -0.15, 0.3);
      aim = { x: target.x + target.tx * 25, z: target.z + target.tz * 25 };
    }
  } else aim = corner;
  // aiming error and dodges are across the line of flight
  const fx = Math.sin(heading), fz = -Math.cos(heading);
  const lat = aimErr + dodge;
  aim = { x: aim.x - fz * lat, z: aim.z + fx * lat };
  // keep the glide efficient: slow flight sinks fast, so win back trim speed
  if (pitch <= 0 && st.speed < 9.5 && inWind !== 'updraft') pitch = Math.min(pitch, -0.18);
  const desired = headingOf(aim.x - position.x, aim.z - position.z);
  let yaw = clamp(1.8 * wrap(desired - heading), -1, 1);
  // a sharp turn at speed: bleed some off first (a slower plane turns tighter)
  if (Math.abs(wrap(desired - heading)) > 0.6 && st.speed > 12.5) pitch = Math.max(pitch, 0.45);

  // obstacle ahead: look for a clear way (side, or over)
  const blocked = lineBlocked(world, position, heading, gamma);
  if (blocked) {
    // the side the aim is on first, then over, then the other side
    const k = wrap(desired - heading) >= 0 ? 1 : -1;
    const options = [
      { yaw: k, pitch, dh: 0.5 * k }, { yaw: k, pitch: 0.6, dh: 0.4 * k, dg: 0.15 },
      { yaw, pitch: 0.8, dh: 0, dg: 0.25 },
      { yaw: -k, pitch, dh: -0.5 * k }, { yaw: -k, pitch: 0.6, dh: -0.4 * k, dg: 0.15 },
    ];
    let bestOpt = null, bestD = blocked;
    for (const o of options) {
      const b = lineBlocked(world, position, heading + o.dh, gamma + (o.dg ?? 0));
      if (!b) { bestOpt = o; break; }
      if (b > bestD) { bestD = b; bestOpt = o; }
    }
    if (bestOpt) { yaw = bestOpt.yaw; pitch = bestOpt.pitch; } else pitch = 0.5;
  }
  return { pitch: clamp(pitch, -1, 1), yaw };
}
