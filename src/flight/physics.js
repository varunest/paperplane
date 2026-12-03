// Arcade glider. Pure (three.js math + core/path only); safe in node tests.
//
//   createGliderState({position, velocity, s?}) => GliderState
//   stepGlider(state, input, windVec, dt) => new GliderState (input state untouched)
//
// input: {pitch:-1..1 (+ = nose up), yaw:-1..1 (+ = turn right), assistTarget?: Vector3|null,
//         cushion?: -1..1 (wall cushion from flight/index.js: + eases the plane to its right)}
// windVec: air-mass velocity (m/s) from sampleWind; it is low-passed inside the state
// so gusts arrive softly. Any dt is split into <= 1/60 s substeps, so one big step
// equals many small ones (Review Focus 1).
//
// Model: the plane flies at airspeed `speed` along heading/gamma (flight-path angle).
// It always sinks gently (GLIDE). Gravity acts along the path and drag opposes it,
// so diving trades height for speed and climbing trades speed for height. Climb authority fades near MIN_SPEED, so the nose settles back
// to the glide instead of stalling.
//
// Street grid: steering is free (no yaw clamp), so a 90° turn into a cross street is
// easy. Only when the heading is more than TURN_BACK_ANGLE from the guide tangent does
// a soft, wind-like yaw bias ease the plane back around; near the band edge a gentle
// bias turns an outward heading back in (the edge winds in wind.js push too).
// Horizontal wind across the nose weathervanes the plane.
//
// Wind feel: the air the plane feels follows the sampled wind through a two-stage
// (S-curve) low-pass, quicker in than out: entering wind eases in, and leaving it the
// air carries you a moment (momentum). A tailwind (riding a stream) gives a slight
// airspeed gain.
import { Vector3, MathUtils } from 'three';
import { TURN_BACK_ANGLE, CORRIDOR_HALF_WIDTH } from '../core/config.js';
import { pathHeading, pathPoint, projectToPath } from '../core/path.js';

export const SUBSTEP = 1 / 60;
export const TRIM_SPEED = 11;        // m/s, hands-off glide speed
export const GLIDE = -0.14;          // rad, ~1.5 m/s sink at trim: an 18 s throw from 28 m
export const MIN_SPEED = 5.2;        // never slower (no stall)
export const MAX_SPEED = 22;
export const G = 9.81;
// Drag deceleration D(v) = PARASITIC*v^2 + INDUCED/v^2, minimum at TRIM_SPEED and
// exactly balancing gravity along the GLIDE path there. Slow flight costs drag too,
// so holding the nose up is no free ride (min sink is only ~12 % better than trim).
export const PARASITIC = (G * Math.sin(-GLIDE)) / (2 * TRIM_SPEED * TRIM_SPEED);
export const INDUCED = PARASITIC * TRIM_SPEED ** 4;
export const TRIM_K = 0.05;          // tiny pull toward trim speed, 1/s (neutral stability otherwise)
export const PITCH_UP = 0.36;        // rad of extra climb angle at full nose-up
export const PITCH_DOWN = 0.46;      // rad of extra dive angle at full nose-down
export const GAMMA_TAU = 0.45;       // s, pitch response
export const TURN_RATE = 0.75;       // rad/s at full yaw input
export const YAW_TAU = 0.4;          // s, turn-rate response
export const BANK_TAU = 0.32;        // s
export const MAX_BANK = 0.7;         // rad
export const WIND_IN_TAU = 0.24;     // s per stage, entering stronger air (S-curve ease-in)
export const WIND_OUT_TAU = 0.5;     // s per stage, leaving it: the air carries you a moment
export const STREAM_GAIN = 0.06;     // airspeed gain, (m/s^2) per m/s of tailwind above GAIN_FLOOR
export const GAIN_FLOOR = 0.6;       // m/s: the ambient drift alone gives no gain (base glide unchanged)
export const TURN_BACK_RATE = 0.55;  // rad/s of yaw bias, fully past TURN_BACK_ANGLE + TURN_BACK_SPAN
export const TURN_BACK_SPAN = 0.45;  // rad over which the turn-back bias eases in
export const EDGE_YAW = 0.35;        // rad/s of yaw bias turning an outward heading back in at the band edge
export const ENV_YAW_MAX = 0.6;      // rad/s: turn-back + edge + weathervane, summed, ease into this
export const CUSHION_YAW = 0.7;      // rad/s of yaw bias at full wall cushion (air deflecting off a facade)
export const YAW_CAP = 0.9;          // rad/s: total yaw rate (before the delivery assist) eases into this
export const MAX_S_STEP = 4;         // m: progress moves at most this far per substep (no jumps across a corner)
export const WEATHERVANE = 1.4;      // turn toward cross-flow, (rad/s) per (m/s / m/s)
export const ASSIST_TIME = 2;        // s to blend fully onto the assist target

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const smooth = (e0, e1, x) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
export const headingOf = (v) => Math.atan2(v.x, -v.z); // radians from -Z toward +X
// Path heading, cached on s (consecutive substeps ask for the same s); allocation-free.
let _phS = NaN, _phV = 0;
export const pathHeadingAt = (s) => {
  if (s !== _phS) { _phS = s; _phV = pathHeading(s); }
  return _phV;
};

export const MAX_STEP_DT = 1; // s; stepGlider never simulates more than this per call (an infinite dt can't hang)

export function createGliderState({ position, velocity, s = 0 }) {
  const v = velocity ?? new Vector3(0, 0, -TRIM_SPEED);
  const speed = MathUtils.clamp(v.length() || TRIM_SPEED, MIN_SPEED, MAX_SPEED);
  const horiz = Math.hypot(v.x, v.z);
  const st = {
    position: position.clone(),
    velocity: v.clone(),
    wind: new Vector3(),
    windMid: new Vector3(),
    backSide: 0,
    heading: horiz > 1e-6 ? headingOf(v) : 0,
    gamma: MathUtils.clamp(Math.atan2(v.y, Math.max(horiz, 1e-6)), -0.8, 0.5),
    speed,
    yawRate: 0,
    bank: 0,
    assist: 0,
    s,
    lateral: 0,
  };
  const p = projectToPath(st.position, s);
  st.s = p.s;
  st.lateral = p.lateral;
  return st;
}

export function cloneGliderState(st) {
  return {
    ...st,
    position: st.position.clone(),
    velocity: st.velocity.clone(),
    wind: st.wind.clone(),
    windMid: (st.windMid ?? st.wind).clone(),
  };
}

const _to = new Vector3();
const _proj = { s: 0, lateral: 0 };
const _gp = new Vector3();

const _gq = new Vector3(), _gt = new Vector3();
const LOCAL_WINDOW = 20; // m either side of the last s searched for the local closest point

function d2At(s, x, z) {
  pathPoint(s, _gp);
  const dx = x - _gp.x, dz = z - _gp.z;
  return dx * dx + dz * dz;
}

/** Unit tangent (xz) at s by central difference, written into out. */
function tangentAt(s, out) {
  pathPoint(s + 0.25, out);
  pathPoint(s - 0.25, _gq);
  out.sub(_gq).setY(0);
  const l = out.length();
  return l > 1e-9 ? out.divideScalar(l) : out.set(0, 0, -1);
}

/**
 * Guide projection that follows the last s: the closest guide point is searched
 * only within ±LOCAL_WINDOW m of hintS (a monotone local search, so progress can
 * never hop to the other leg of a corner), and s moves at most maxStep per call.
 * Only if the local minimum sits on the window edge (a teleport, a stale hint)
 * does it fall back to the global projection, still rate-limited. Returns {s, lateral}
 * (written into `out` when given: no allocation on the local path).
 */
export function projectGuarded(pos, hintS, maxStep = MAX_S_STEP, out = null) {
  const x = pos?.x, z = pos?.z;
  if (!Number.isFinite(hintS) || !Number.isFinite(x) || !Number.isFinite(z)) return projectToPath(pos, hintS);
  let best = hintS, bestD = Infinity;
  for (let k = -LOCAL_WINDOW; k <= LOCAL_WINDOW; k += 1) {
    const d = d2At(hintS + k, x, z);
    if (d < bestD) { bestD = d; best = hintS + k; }
  }
  let s;
  if (best <= hintS - LOCAL_WINDOW + 1 || best >= hintS + LOCAL_WINDOW - 1) {
    s = projectToPath(pos, hintS).s; // far from the last s: global fallback
  } else {
    s = best;
    for (let i = 0; i < 3; i++) { // refine along the local tangent
      pathPoint(s, _gp);
      tangentAt(s, _gt);
      const ds = (x - _gp.x) * _gt.x + (z - _gp.z) * _gt.z;
      s += Math.max(-1, Math.min(1, ds));
      if (Math.abs(ds) < 1e-4) break;
    }
  }
  if (Math.abs(s - hintS) > maxStep) s = hintS + Math.sign(s - hintS) * maxStep;
  pathPoint(s, _gp);
  tangentAt(s, _gt);
  // right = (-t.z, 0, t.x)
  const res = out ?? {};
  res.s = s;
  res.lateral = (x - _gp.x) * -_gt.z + (z - _gp.z) * _gt.x;
  return res;
}

/** Identity up to 75 % of cap, then eases smoothly (C1) into ±cap. */
export function softCap(x, cap) {
  const knee = 0.75 * cap, ax = Math.abs(x);
  if (ax <= knee) return x;
  const room = cap - knee;
  return Math.sign(x) * (knee + room * Math.tanh((ax - knee) / room));
}

/** Ease one stage of the wind filter: quick toward stronger air, slow toward weaker. */
function easeWind(cur, target, h) {
  const tau = target.lengthSq() >= cur.lengthSq() ? WIND_IN_TAU : WIND_OUT_TAU;
  cur.lerp(target, 1 - Math.exp(-h / tau));
}

function substep(st, input, windVec, h) {
  const pitch = MathUtils.clamp(input?.pitch ?? 0, -1, 1);
  const yaw = MathUtils.clamp(input?.yaw ?? 0, -1, 1);
  const target = input?.assistTarget ?? null;

  // wind arrives softly (S-curve) and lingers a moment after you leave it
  if (!st.windMid) st.windMid = st.wind.clone();
  easeWind(st.windMid, windVec, h);
  easeWind(st.wind, st.windMid, h);

  // assist blend ramps in over ASSIST_TIME, out over 1 s
  st.assist = target ? Math.min(1, st.assist + h / ASSIST_TIME) : Math.max(0, st.assist - h);
  const a = smooth(0, 1, st.assist);

  // ---- yaw
  const ph = pathHeadingAt(st.s);
  const rel = wrap(st.heading - ph);
  let rate = yaw * TURN_RATE;
  // turn-back: past TURN_BACK_ANGLE from the guide, the air eases you back around.
  // The side you went past on is latched, so past ±180° the bias saturates (keeps
  // turning you home the same way) instead of flipping and helping you round.
  if (Math.abs(rel) < TURN_BACK_ANGLE) st.backSide = 0;
  else if (!st.backSide) st.backSide = Math.sign(rel) || 1;
  const side = st.backSide || 0;
  const relU = side && Math.sign(rel) !== side ? rel + side * 2 * Math.PI : rel; // unwrapped past ±180°
  const back = side ? smooth(TURN_BACK_ANGLE, TURN_BACK_ANGLE + TURN_BACK_SPAN, Math.abs(relU)) : 0;
  let env = 0; // environmental yaw (turn-back, band edge, weathervane), capped as a sum
  if (back > 0) {
    if (side * rate > 0) rate *= 1 - 0.75 * back * (1 - a); // authority away from the guide fades
    env -= side * TURN_BACK_RATE * back;
  }
  // band edge: an outward heading is turned gently back in
  const lat = st.lateral;
  const edge = smooth(CORRIDOR_HALF_WIDTH - 20, CORRIDOR_HALF_WIDTH + 10, Math.abs(lat));
  if (edge > 0) {
    const outward = Math.sin(rel) * Math.sign(lat);
    if (outward > 0) env -= Math.sign(lat) * EDGE_YAW * edge * outward;
  }
  // weathervane: horizontal wind across the nose turns the plane with it
  const rx = Math.cos(st.heading), rz = Math.sin(st.heading); // right of heading
  const across = st.wind.x * rx + st.wind.z * rz;
  // (faded at the band edge: there the strong edge wind would fight the turn-back;
  // the edge yaw above does the turning and the edge wind only pushes)
  env += ((WEATHERVANE * across) / Math.max(st.speed, MIN_SPEED)) * (1 - 0.85 * edge);
  // wall cushion: air deflecting off a facade eases a shallow approach along the street
  // (a firm hand can still steer into the wall: CUSHION_YAW < TURN_RATE)
  env += MathUtils.clamp(input?.cushion ?? 0, -1, 1) * CUSHION_YAW;
  // the air never out-turns the player: its sum eases into ±ENV_YAW_MAX...
  env = softCap(env, ENV_YAW_MAX);
  rate += env * (1 - a);
  // ...and the total eases into ±YAW_CAP (calm and floaty, never a snap)
  rate = softCap(rate, YAW_CAP);

  let gammaTarget = GLIDE;
  if (pitch > 0) gammaTarget += pitch * PITCH_UP * smooth(MIN_SPEED, MIN_SPEED + 3.5, st.speed);
  else gammaTarget += pitch * PITCH_DOWN;
  // Mush, not stall: as speed nears the floor the nose eases down to the steady
  // angle for that speed (gravity balances drag), so slow flight sinks faster than trim.
  const slow = 1 - smooth(MIN_SPEED, MIN_SPEED + 3, st.speed);
  if (slow > 0) {
    const v = st.speed;
    const steady = -Math.asin(Math.min(1, (PARASITIC * v * v + INDUCED / (v * v)) / G));
    gammaTarget += (Math.min(gammaTarget, steady) - gammaTarget) * slow;
  }

  let capture = 0, flat = 0;
  if (a > 0 && target) {
    _to.subVectors(target, st.position);
    flat = Math.hypot(_to.x, _to.z);
    const dist = _to.length();
    // turn authority grows as the target gets close (turn radius stays under ~dist/2.5),
    // so the plane converges on it instead of orbiting
    const cap = Math.max(1.2, (2.5 * st.speed) / Math.max(dist, 0.5));
    if (flat > 0.5) {
      const want = MathUtils.clamp(wrap(headingOf(_to) - st.heading) * 2.2 * (cap / 1.2), -cap, cap);
      rate += (want - rate) * a;
    }
    // terminal capture: in the last ~8 m point straight at the target
    capture = a * (1 - smooth(3, 8, dist));
    const wantGamma = MathUtils.clamp(Math.atan2(_to.y, Math.max(flat, 0.5)), -0.7, 0.3);
    gammaTarget += (wantGamma - gammaTarget) * a;
  }

  st.yawRate += (rate - st.yawRate) * (1 - Math.exp(-h / YAW_TAU));
  st.heading = wrap(st.heading + st.yawRate * h);
  if (capture > 0 && flat > 0.3) {
    const k = capture * (1 - Math.exp(-h / 0.08));
    st.heading = wrap(st.heading + wrap(headingOf(_to) - st.heading) * k);
    gammaTarget += (MathUtils.clamp(Math.atan2(_to.y, flat), -1.2, 0.6) - gammaTarget) * capture;
  }

  // ---- pitch / energy
  const gTau = a > 0 ? GAMMA_TAU * (1 - 0.5 * a) * (1 - 0.8 * capture) : GAMMA_TAU;
  st.gamma += (gammaTarget - st.gamma) * (1 - Math.exp(-h / gTau));
  const v = st.speed;
  // riding a stream: a tailwind gives a slight airspeed gain
  const tailwind = st.wind.x * Math.sin(st.heading) - st.wind.z * Math.cos(st.heading);
  const dv = -G * Math.sin(st.gamma) - (PARASITIC * v * v + INDUCED / (v * v)) - TRIM_K * (v - TRIM_SPEED)
    + STREAM_GAIN * Math.max(0, tailwind - GAIN_FLOOR) * (1 - edge); // edge winds give no speed
  st.speed = MathUtils.clamp(st.speed + dv * h, MIN_SPEED, MAX_SPEED);

  // ---- bank follows turn rate (coordinated-turn angle, softened)
  const bankTarget = MathUtils.clamp(Math.atan((st.speed * st.yawRate) / 9.81) * 1.1, -MAX_BANK, MAX_BANK);
  st.bank += (bankTarget - st.bank) * (1 - Math.exp(-h / BANK_TAU));

  // ---- move
  const cg = Math.cos(st.gamma);
  st.velocity.set(Math.sin(st.heading) * cg, Math.sin(st.gamma), -Math.cos(st.heading) * cg)
    .multiplyScalar(st.speed)
    .add(st.wind);
  st.position.addScaledVector(st.velocity, h);

  const p = projectGuarded(st.position, st.s, MAX_S_STEP, _proj);
  st.s = p.s;
  st.lateral = p.lateral;
  return st;
}

/** Advance the glider by dt (any size; substepped). Returns a new state. */
export function stepGlider(state, input, windVec, dt) {
  const st = cloneGliderState(state);
  const wind = windVec ?? new Vector3();
  let left = Math.min(MAX_STEP_DT, Math.max(0, dt || 0));
  while (left > 1e-9) {
    const h = Math.min(SUBSTEP, left);
    substep(st, input, wind, h);
    left -= h;
  }
  return st;
}

/** Same as stepGlider but advances `state` in place (used per substep by flight/index.js). */
export function stepGliderInPlace(state, input, windVec, dt) {
  let left = Math.min(MAX_STEP_DT, Math.max(0, dt || 0));
  while (left > 1e-9) {
    const h = Math.min(SUBSTEP, left);
    substep(state, input, windVec, h);
    left -= h;
  }
  return state;
}
