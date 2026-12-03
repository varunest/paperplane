// "Keep flying" restart height. Pure (core/path + a world-like probe object);
// safe in node tests.
//
//   safeRestartHeight(world, s, opts?) => y
//
// Main restarts the plane on the path at s (just past her). The default is the
// launch height, but the night city past her can be taller, so this probes the
// glide line ahead with world.collide and lifts the start until the first
// stretch of a hands-off glide (and a little air to either side) is clear.
import { Vector3 } from 'three';
import { LAUNCH_HEIGHT } from '../core/config.js';
import { pathFrame, projectToPath } from '../core/path.js';
import { snapToStreet } from '../world/grid.js';

export const RESTART_LOOKAHEAD = 70;   // m of glide checked ahead
export const RESTART_SLOPE = 0.15;     // m of sink per m flown (a touch steeper than trim)
export const RESTART_RADIUS = 1.6;     // m of clearance around the line
export const RESTART_MAX_LIFT = 45;    // m above LAUNCH_HEIGHT, never more
export const RESTART_MIN_AGL = 6;      // m above the ground at every probe

const _p = new Vector3();

/** True when a hands-off glide from height y at s stays clear for the look-ahead. */
export function glideLineClear(world, s, y, { lookahead = RESTART_LOOKAHEAD, slope = RESTART_SLOPE, radius = RESTART_RADIUS } = {}) {
  for (let d = 0; d <= lookahead; d += 2) {
    const f = pathFrame(s + d);
    const h = y - d * slope;
    for (const lat of [0, -2.5, 2.5]) {
      _p.copy(f.point).addScaledVector(f.right, lat);
      const ground = Number(world?.groundHeight?.(_p.x, _p.z)) || 0;
      if (h - ground < RESTART_MIN_AGL) return false;
      _p.y = h;
      if (world?.collide?.(_p, radius)) return false;
    }
  }
  return true;
}

/** Lowest height >= LAUNCH_HEIGHT (in 1 m steps) whose glide line is clear, plus 1 m of margin. */
export function safeRestartHeight(world, s, opts = {}) {
  const base = opts.base ?? LAUNCH_HEIGHT;
  for (let lift = 0; lift <= RESTART_MAX_LIFT; lift += 1) {
    if (glideLineClear(world, s, base + lift, opts)) return base + lift + (lift > 0 ? 1 : 0);
  }
  return base + RESTART_MAX_LIFT;
}

// ------------------------------------------------------------ street grid
// The guide cuts across blocks on its corner arcs, so a pose taken straight from
// it can start inside a building. streetPose snaps onto the nearest street that
// runs toward her (the guide's direction a little ahead) and faces along it.

export const STREET_AHEAD = 60; // m of guide ahead that decides which way "toward her" is

/** {position (y = 0), dir (unit, world-axis-aligned), s (guide projection)} on a street at about s. */
export function streetPose(s, ahead = STREET_AHEAD) {
  s = Math.max(15, s); // out of the apartment's window, onto the avenue
  const f = pathFrame(s);
  const t = pathFrame(s + ahead).tangent;
  const alongX = Math.abs(t.x) > Math.abs(t.z);
  const snap = snapToStreet(f.point.x, f.point.z, alongX ? 'x' : 'z');
  const position = new Vector3(snap.x, 0, snap.z);
  const dir = alongX ? new Vector3(Math.sign(t.x) || 1, 0, 0) : new Vector3(0, 0, Math.sign(t.z) || -1);
  return { position, dir, s: projectToPath(position).s };
}

/** True when a hands-off glide from height y along the street pose stays clear for the look-ahead. */
export function streetLineClear(world, pose, y, { lookahead = RESTART_LOOKAHEAD, slope = RESTART_SLOPE, radius = RESTART_RADIUS } = {}) {
  const { position: o, dir } = pose;
  for (let d = 0; d <= lookahead; d += 2) {
    const h = y - d * slope;
    for (const lat of [0, -2.5, 2.5]) {
      _p.set(o.x + dir.x * d - dir.z * lat, 0, o.z + dir.z * d + dir.x * lat);
      const ground = Number(world?.groundHeight?.(_p.x, _p.z)) || 0;
      if (h - ground < RESTART_MIN_AGL) return false;
      _p.y = h;
      if (world?.collide?.(_p, radius)) return false;
    }
  }
  return true;
}

/** Lowest height >= LAUNCH_HEIGHT whose glide down the street is clear, plus 1 m of margin. */
export function safeStreetHeight(world, pose, opts = {}) {
  const base = opts.base ?? LAUNCH_HEIGHT;
  for (let lift = 0; lift <= RESTART_MAX_LIFT; lift += 1) {
    if (streetLineClear(world, pose, base + lift, opts)) return base + lift + (lift > 0 ? 1 : 0);
  }
  return base + RESTART_MAX_LIFT;
}
