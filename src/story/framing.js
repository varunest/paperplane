// Vignette framing on the street grid: where the little scene stands and where
// the camera looks at it from. Everything here is pure (THREE math only) and
// node-safe: it sees the world through a `probe`, built from a collide
// function (world.collide, or a fake one in tests) and, in the browser, a
// local triangle soup of the real meshes (worldProbe.js) for exact occlusion.
//
//   shotPosition(focus, dir, shot, out?, orbit?)   the camera for a direction
//   makeProbe({collide, soup?, ignore?, groundAt?}) the world, as the framing sees it
//   pickShot({...})                                 the best clear camera direction
//   settleSpots(center, probe, {...})               clear, flat spots for a scene
//   runSync(gen) / createStepper(gen)               drive a *Steps generator at once / a few ms per frame
//   composeLook(cam, focus, frameY, fov)            where to look so the subject sits at a screen height
//   groundFill(probe, cam, look, {...})             how much of a view is ground close to the camera
//
// The expensive searches are generators (pickShotSteps, settleSpotsSteps) that
// yield between small pieces of work, so a vignette can plan over a few frames
// without a hitch; the plain functions run them to the end (tests, fallbacks).
//
// A shot is {dist, height, sideK, scale?}: the camera sits at
//   focus + dir * dist + (UP x dir) * dist * sideK + UP * height   (all * scale)
// and slowly orbits about the focus by up to `sweep` radians (sign of sideK).
import * as THREE from 'three';

const UP = new THREE.Vector3(0, 1, 0);
const _d = new THREE.Vector3(), _s = new THREE.Vector3();

/** Camera position for a horizontal direction from the focus (orbit: radians of slow orbit). */
export function shotPosition(focus, dir, shot, out = new THREE.Vector3(), orbit = 0) {
  const k = shot.scale ?? 1;
  _d.set(dir.x, 0, dir.z).normalize();
  if (orbit) _d.applyAxisAngle(UP, orbit * (shot.sideK >= 0 ? 1 : -1));
  _s.crossVectors(UP, _d);
  return out.copy(focus)
    .addScaledVector(_d, shot.dist * k)
    .addScaledVector(_s, shot.dist * k * shot.sideK)
    .addScaledVector(UP, shot.height * k);
}

/** Orbit angle at time t (s): a slow drift that eases to a stop at `sweep` radians. */
export function orbitAt(t, sweep, rate = 0.045) {
  if (!(sweep > 1e-4)) return 0;
  return sweep * Math.tanh((t * rate) / sweep);
}

// ------------------------------------------------------------------ composition
/**
 * Where the camera looks so the subject sits at screen height frameY (NDC,
 * -1 bottom .. 1 top; -1/3: the lower third) rather than dead centre. A small
 * subject on the street, framed that way, has the view level and the facades,
 * the street or the sky behind it, not the asphalt at its feet. fovDeg: the
 * vertical field of view. frameY 0: the focus itself.
 */
export function composeLook(cam, focus, frameY = 0, fovDeg = 60, out = new THREE.Vector3()) {
  out.copy(focus);
  if (!frameY) return out;
  const dh = Math.hypot(focus.x - cam.x, focus.z - cam.z);
  if (dh < 1e-4) return out;
  const below = Math.atan(-frameY * Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2));
  const elev = Math.atan2(focus.y - cam.y, dh); // the subject's elevation from the camera
  out.y = cam.y + dh * Math.tan(THREE.MathUtils.clamp(elev + below, -1.3, 1.3));
  return out;
}

/** Rays through the frame (NDC x, y) for groundFill: the lower part densest. */
const GROUND_RAYS = [];
for (const y of [-0.9, -0.6, -0.3, 0, 0.3, 0.6]) for (const x of [-0.8, 0, 0.8]) GROUND_RAYS.push([x, y]);
const _gf = new THREE.Vector3(), _gr = new THREE.Vector3(), _gu = new THREE.Vector3(), _gd = new THREE.Vector3(), _ge = new THREE.Vector3();

/**
 * The share of a view (camera at cam looking at look) that is ground close by:
 * of a grid of rays through the frame, the ones that reach the ground (the
 * street, a sidewalk, a lawn: anything within groundTol of the ground height
 * under the camera) within `near` m with nothing standing in between. 0..1.
 */
export function groundFill(probe, cam, look, { fovDeg = 60, aspect = 16 / 9, near = 6, floorY = null, groundTol = 0.2 } = {}) {
  const g = floorY ?? (probe.groundAt ? Number(probe.groundAt(cam.x, cam.z)) : NaN);
  if (!Number.isFinite(g) || cam.y <= g + 1e-3) return 0;
  _gf.subVectors(look, cam);
  if (_gf.lengthSq() < 1e-9) return 0;
  _gf.normalize();
  _gr.crossVectors(_gf, UP);
  if (_gr.lengthSq() < 1e-9) return 0;
  _gr.normalize();
  _gu.crossVectors(_gr, _gf);
  const ty = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2), tx = ty * aspect;
  let n = 0;
  for (const [x, y] of GROUND_RAYS) {
    _gd.copy(_gf).addScaledVector(_gr, x * tx).addScaledVector(_gu, y * ty).normalize();
    if (_gd.y >= -1e-4) continue;
    const t = (cam.y - g) / -_gd.y;
    if (t > near) continue;
    _ge.copy(cam).addScaledVector(_gd, t * 0.97);
    const f = probe.segmentFree(cam, _ge, { r: 0.05, step: 0.25 });
    // blocked: ground if what it met is low (a curb, a sidewalk), else a thing standing
    if (f >= 1 || cam.y + _gd.y * t * 0.97 * f < g + groundTol) n++;
  }
  return n / GROUND_RAYS.length;
}

// ------------------------------------------------------------------ time slicing
/** Run a *Steps generator to the end and return its value. */
export function runSync(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}

/**
 * Drive a *Steps generator a little at a time: step(budgetMs) runs it until
 * the budget is spent (checked between yields) and returns true once it has
 * finished; value then holds its result. An exception ends it: error holds it.
 * now: the clock (performance.now in the browser).
 */
export function createStepper(gen, now = () => (globalThis.performance?.now?.() ?? Date.now())) {
  const st = {
    done: false, value: undefined, error: null, steps: 0, worstMs: 0, worstStepMs: 0, totalMs: 0, frames: 0,
    step(budgetMs = 2) {
      if (st.done) return true;
      const t0 = now();
      st.frames++;
      try {
        // stop before a step like the last one would run past the budget
        let ts = t0, te, last = 0;
        do {
          const r = gen.next();
          st.steps++;
          te = now();
          last = te - ts;
          st.worstStepMs = Math.max(st.worstStepMs, last);
          ts = te;
          if (r.done) { st.done = true; st.value = r.value; break; }
        } while (te - t0 + last < budgetMs);
      } catch (e) {
        st.done = true; st.error = e;
      }
      const ms = now() - t0;
      st.totalMs += ms;
      st.worstMs = Math.max(st.worstMs, ms);
      return st.done;
    },
  };
  return st;
}

// ------------------------------------------------------------------ probe
const _p = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _side = new THREE.Vector3();

/**
 * The world as the framing sees it.
 *   collide(p, r) => null | {kind, normal, point, tag?, src?}   (world.collide)
 *   soup (optional): {segment(a, b) => fraction of the first hit (1 = clear),
 *                     box(min, max) => bool (any triangle inside), floor(x, z, yTop, yMin) => y|null}
 *   ignore(hit, p) (optional): hits that don't count (the tree the letter is in...)
 *   groundAt(x, z) (optional): the street level, for "not below ground".
 * With a soup, the triangles decide what you can see (exactly what is drawn),
 * and colliders only say "inside a building". Without one, every collider counts.
 */
export function makeProbe({ collide, soup = null, ignore = null, groundAt = null } = {}) {
  const hitAt = (p, r) => {
    if (typeof collide !== 'function') return null;
    const h = collide(p, r);
    if (!h) return null;
    // a roof is a solid box up to its parapet top; standing on the roof
    // (above its floor) is not "inside"
    const src = h.src;
    // (buildings only: a rooftop water tank is a thing to keep out of)
    if (h.kind === 'solid' && src && src.shape === 'box' && h.tag !== 'tank' && Number.isFinite(src.y1) && p.y >= src.y1 - 0.5) return null;
    if (ignore && ignore(h, p)) return null;
    return h;
  };
  const blocking = (p, r) => {
    const h = hitAt(p, r);
    if (!h) return false;
    return soup ? h.kind === 'solid' : true;
  };
  const _lo = new THREE.Vector3(), _hi = new THREE.Vector3();
  /** A camera-sized spot: no solid, and (with triangles) nothing drawn within reach, not inside a canopy. */
  const occupied = (p, r, deep = true) => {
    if (blocking(p, r)) return true;
    if (!soup) return false;
    const k = Math.min(r, 0.3) * 0.8;
    _lo.set(p.x - k, p.y - k, p.z - k); _hi.set(p.x + k, p.y + k, p.z + k);
    if (soup.box(_lo, _hi)) return true;
    return deep && typeof soup.inside === 'function' && soup.inside(p);
  };
  return {
    soup,
    collide,
    groundAt,
    /**
     * No room for a camera at p: a solid within r, something drawn right there,
     * or (deep) inside a canopy. deep = false skips the six-ray inside vote
     * (for points next to one already checked: the orbit, the headroom).
     */
    occupied(p, r = 0.3, deep = true) { return occupied(p, r, deep); },
    /** Inside (or touching) a solid: a building, a kiosk, a tank. */
    solid(p, r = 0.3) { const h = hitAt(p, r); return !!h && h.kind === 'solid'; },
    /**
     * How far along a -> b it is clear, 0..1 (1: clear all the way). skipA /
     * skipB (m) leave the ends out: the subject itself, a leaf it rests on.
     * thick (m): with triangles, two more rays this far to either side, so a
     * thin post just beside the line (into the subject) counts too.
     */
    segmentFree(a, b, { r = 0.1, skipA = 0, skipB = 0, step = 0.25, thick = 0 } = {}) {
      const len = a.distanceTo(b);
      if (len < 1e-6) return 1;
      const t0 = Math.min(0.5, skipA / len), t1 = Math.max(t0, 1 - skipB / len);
      let free = 1;
      if (soup) {
        _a.lerpVectors(a, b, t0);
        _b.lerpVectors(a, b, t1);
        const f = soup.segment(_a, _b);
        if (f < 1) free = t0 + (t1 - t0) * f;
        if (thick > 0) {
          _side.set(b.z - a.z, 0, a.x - b.x);
          if (_side.lengthSq() > 1e-9) {
            _side.normalize().multiplyScalar(thick);
            for (const sgn of [1, -1]) {
              _a.lerpVectors(a, b, t0).addScaledVector(_side, sgn);
              _b.lerpVectors(a, b, t1).addScaledVector(_side, sgn);
              const g = soup.segment(_a, _b);
              if (g < 1) free = Math.min(free, t0 + (t1 - t0) * g);
            }
          }
        }
      }
      const n = Math.max(2, Math.ceil(((t1 - t0) * len) / (soup ? Math.max(step, 0.5) : step)));
      for (let i = 0; i <= n; i++) {
        const t = t0 + ((t1 - t0) * i) / n;
        if (t >= free) break;
        _p.lerpVectors(a, b, t);
        if (blocking(_p, r)) { free = t; break; }
      }
      return free;
    },
    /** Nothing inside the upright box around c (half size `radius` in x and z, y0..y1)? */
    volumeClear(c, { radius = 0.6, y0, y1, samples = true } = {}) {
      if (soup) {
        _a.set(c.x - radius, y0, c.z - radius);
        _b.set(c.x + radius, y1, c.z + radius);
        if (soup.box(_a, _b)) return false;
      }
      if (!samples) return true;
      const ym = (y0 + y1) / 2, rr = Math.max(0.05, radius * 0.5);
      const pts = [[0, 0], [radius * 0.6, 0], [-radius * 0.6, 0], [0, radius * 0.6], [0, -radius * 0.6]];
      for (const [dx, dz] of pts) {
        for (const y of [y0 + rr, ym, y1 - rr]) {
          _p.set(c.x + dx, Math.max(y0 + 0.02, Math.min(y1, y)), c.z + dz);
          if (blocking(_p, rr)) return false;
        }
      }
      return true;
    },
    /** The walkable floor under (x, z) from yTop down to yMin (null: no soup / nothing). */
    floor(x, z, yTop, yMin) { return soup ? soup.floor(x, z, yTop, yMin) : null; },
    /**
     * Open distance (m) from `from` along horizontal `dir` before a solid
     * (a building wall), up to max: the depth of the view behind a subject.
     */
    openness(from, dir, max = 40, step = 2) {
      _d.set(dir.x, 0, dir.z);
      if (_d.lengthSq() < 1e-9) return max;
      _d.normalize();
      let open = max;
      for (let s = step; s <= max; s += step) {
        _p.copy(from).addScaledVector(_d, s);
        const h = hitAt(_p, 0.4);
        if (h && h.kind === 'solid') { open = s - step; break; }
      }
      if (soup) {
        // what is drawn close behind (a crown, a kiosk, a hedge) closes the view too
        const near = Math.min(open, 10.5);
        if (near > 0.8) {
          _a.copy(from).addScaledVector(_d, 0.6);
          _b.copy(from).addScaledVector(_d, near);
          const f = soup.segment(_a, _b);
          if (f < 1) open = Math.min(open, 0.6 + f * (near - 0.6));
        }
      }
      return open;
    },
  };
}

// ------------------------------------------------------------------ pickShot
/** Candidate yaws (radians) around the preferred direction: near ones first. */
export const SHOT_YAWS = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, 2.0, -2.0, 2.6, -2.6, Math.PI];
export const SHOT_SCALES = [1, 0.82, 0.66];

/**
 * Choose the camera for a vignette. Candidates: yaws around `prefer` (the
 * horizontal direction from the subject toward the camera we come from) x
 * pull-in scales x side signs. A candidate is rejected if the camera is inside
 * a solid, below the street, or its line to the subject is blocked. Clear ones
 * are scored: continuity with where we come from, depth behind the subject
 * (a street or the sky, not a wall), room around the camera, how far it may
 * orbit, a three-quarter angle to `facing` (a wall normal), little pull-in,
 * and (groundW) little ground close by in the frame (see groundFill), the
 * view composed with the subject at screen height frameY (see composeLook).
 *
 * The move there matters too: the camera blends in a straight line from
 * `from` (where it is now). A candidate whose move would pass through a wall
 * or a crown loses to any clear one whose move is open (pathClear); if no
 * clear candidate has an open move, the best one is returned with
 * pathClear = false and the scene cuts to it instead of sweeping through.
 *
 * If nothing at all is clear, a rescue pass tries a tight framing and a high
 * one (looking down past whatever is in the way) before the least-bad camera.
 *
 * opts: {
 *   focus | focusFor(dir, sideK) => Vector3|null   (the subject, per direction if it moves with the frame)
 *   prefer: Vector3 (horizontal), shot: {dist, height, sideK}, probe,
 *   from?: Vector3 (the camera now),
 *   facing?: Vector3 (horizontal; ideal view angle to it `facingIdeal`, rad),
 *   yaws?, scales?, sideKs?, sweepMax? (rad), skip? (m left out at the subject end), minUp? (m above ground),
 *   rescue? (default true), frameY? (NDC; default shot.frameY or 0), fovDeg?, aspect?, groundW? (default 0)
 * }
 * Returns {dir, focus, scale, sideK, height, lift, sweep, cam, clear, pathClear, score, ground, clutter}.
 */
export function pickShot(opts) { return runSync(pickShotSteps(opts)); }

/** pickShot as a generator: yields between small pieces of work (see createStepper). */
export function* pickShotSteps(opts) {
  const {
    focus = null, focusFor = null, prefer, shot, probe, from = null,
    facing = null, facingIdeal = 0.62,
    yaws = SHOT_YAWS, scales = SHOT_SCALES, sideKs = null, sweepMax = 0.36,
    skip = 0.25, minUp = 0.15, camRadius = 0.25, rayRadius = 0.1, rescue = true,
    frameY = shot.frameY ?? 0, fovDeg = 60, aspect = 16 / 9, groundW = 0,
  } = opts;
  const pref = new THREE.Vector3(prefer?.x ?? 0, 0, prefer?.z ?? 1);
  if (pref.lengthSq() < 1e-9) pref.set(0, 0, 1);
  pref.normalize();
  const sides = sideKs ?? [shot.sideK];
  const cam = new THREE.Vector3(), f = new THREE.Vector3(), v = new THREE.Vector3(), dir = new THREE.Vector3();
  const bf = new THREE.Vector3(), o = new THREE.Vector3(), fh = new THREE.Vector3(), look = new THREE.Vector3();
  let best = null, bestPath = null, fallback = null;
  // the normal search, then (only if nothing was clear) tight and high rescues
  const passes = [{ scs: scales, lift: 0 }];
  if (rescue) passes.push({ scs: [0.5], lift: 0 }, { scs: [0.7, 0.5], lift: 1.6 });
  for (let pi = 0; pi < passes.length; pi++) {
    if (pi > 0 && best) break;
    const { scs, lift } = passes[pi];
    for (const yaw of yaws) {
      for (const sideK of sides) {
        dir.copy(pref).applyAxisAngle(UP, yaw);
        const ff = focusFor ? focusFor(dir, sideK) : focus;
        if (!ff) continue;
        f.copy(ff);
        for (const scale of scs) {
          const sh = { dist: shot.dist, height: shot.height + lift, sideK, scale };
          shotPosition(f, dir, sh, cam);
          const g = probe.groundAt ? Number(probe.groundAt(cam.x, cam.z)) : NaN;
          const low = Number.isFinite(g) && cam.y < g + minUp;
          const inside = low || probe.occupied(cam, camRadius);
          const free = inside ? 0 : probe.segmentFree(cam, f, { r: rayRadius, skipB: skip, thick: rayRadius });
          yield;
          const cand = {
            dir: dir.clone(), focus: f.clone(), scale, sideK, height: sh.height, lift, cam: cam.clone(),
            clear: free >= 1, pathClear: false, sweep: 0, score: 0, free,
          };
          if (!cand.clear) {
            // remember the least bad one in case nothing is clear
            const sc = free - (1 - scale) * 0.3 - (yaw ? Math.abs(yaw) * 0.02 : 0) - (inside ? 1 : 0);
            if (!fallback || sc > fallback.score) { cand.score = sc; fallback = cand; }
            continue;
          }
          // how far may it orbit before something comes between?
          let sweep = 0;
          for (let k = 0.12; k <= sweepMax + 1e-6; k += 0.12) {
            shotPosition(f, dir, sh, o, k);
            const bad = probe.occupied(o, camRadius, false) || probe.segmentFree(o, f, { r: rayRadius, skipB: skip }) < 1;
            yield;
            if (bad) break;
            sweep = k;
          }
          cand.sweep = sweep;
          // the view: from the camera through the subject and beyond
          v.subVectors(f, cam).setY(0);
          if (v.lengthSq() < 1e-9) v.copy(dir).negate();
          v.normalize();
          bf.copy(f).addScaledVector(UP, 1.2);
          const depth = Math.min(1, probe.openness(bf, v, 40) / 40);
          yield;
          const cont = (1 + dir.dot(pref)) / 2;
          const roomy = probe.occupied(cam, 0.8, false) ? 0 : 1;
          let tq = 0;
          if (facing) {
            fh.set(facing.x, 0, facing.z);
            if (fh.lengthSq() > 1e-9) {
              fh.normalize();
              const ang = Math.acos(THREE.MathUtils.clamp(-v.dot(fh), -1, 1));
              tq = Math.exp(-(((ang - facingIdeal) / 0.45) ** 2));
            }
          }
          // the move from where the camera is now: open, or through something?
          cand.pathClear = !from || probe.segmentFree(from, cam, { r: 0.05, step: 0.6, skipA: 0.3 }) >= 1;
          yield;
          // the frame as it will be composed: its clutter, and the ground filling it
          composeLook(cam, f, frameY, fovDeg, look);
          cand.clutter = clutter(probe, cam, look);
          yield;
          cand.ground = groundW > 0 ? groundFill(probe, cam, look, { fovDeg, aspect }) : 0;
          if (groundW > 0) yield;
          cand.score = 0.9 * cont + 1.0 * depth + 0.3 * roomy + 0.35 * (sweep / Math.max(1e-6, sweepMax))
            + 0.7 * tq - 1.2 * Math.abs(1 - scale) - 0.6 * (lift > 0 ? 1 : 0) - 0.5 * (cand.pathClear ? 0 : 1) - 0.3 * cand.clutter
            - groundW * cand.ground;
          if (!best || cand.score > best.score) best = cand;
          if (cand.pathClear && (!bestPath || cand.score > bestPath.score)) bestPath = cand;
          break; // the widest clear framing for this yaw and side is the one
        }
      }
    }
  }
  const out = bestPath ?? best ?? fallback;
  if (out) return out;
  // nothing at all (no focus): straight back along prefer
  const f0 = focus ?? (focusFor ? focusFor(pref, shot.sideK) : null) ?? new THREE.Vector3();
  return {
    dir: pref.clone(), focus: f0.clone(), scale: 1, sideK: shot.sideK, height: shot.height, lift: 0, sweep: 0,
    cam: shotPosition(f0, pref, shot), clear: false, pathClear: false, score: -Infinity, free: 0,
  };
}

/**
 * Foreground clutter: of five lines from the camera to the frame around the
 * subject (left, right, above, and the two upper corners, at the subject's
 * distance), how many hit something in their nearer half? A branch, a lamp
 * post or a wall corner looming in the frame (not the ground: no lines go below).
 */
const _cf = new THREE.Vector3(), _cr = new THREE.Vector3(), _cu = new THREE.Vector3(), _ct = new THREE.Vector3();
const FRAME = [[-1, 0], [1, 0], [0, 1], [-0.8, 0.8], [0.8, 0.8]];
export function clutter(probe, cam, focus) {
  _cf.subVectors(focus, cam);
  const d = _cf.length();
  if (d < 1e-6) return 0;
  _cf.multiplyScalar(1 / d);
  _cr.crossVectors(_cf, UP);
  if (_cr.lengthSq() < 1e-9) return 0;
  _cr.normalize();
  _cu.crossVectors(_cr, _cf);
  const w = d * 0.5, h = d * 0.32;
  let n = 0;
  for (const [x, y] of FRAME) {
    _ct.copy(focus).addScaledVector(_cr, x * w).addScaledVector(_cu, y * h);
    if (probe.segmentFree(cam, _ct, { r: 0.05, step: 0.4 }) < 0.55) n++;
  }
  return n;
}

// ------------------------------------------------------------------ settleSpots
/** Ring offsets (m) and angles tried around the landing spot, nearest first. */
const RINGS = [0, 0.45, 0.9, 1.4, 1.9, 2.5, 3.2];

/**
 * Clear, level spots for a little ground scene near `center`: a cylinder of
 * `radius` from the floor up to `height` with nothing in it, and a floor that
 * is flat across it. Returns up to `max` spots, nearest first, each
 * {x, y (floor), z, d (distance moved)}. The floor comes from the probe's
 * triangles (a sidewalk, a roof inside its parapet, a lawn) or, without them,
 * from floorFallback(x, z).
 */
export function settleSpots(center, probe, opts) { return runSync(settleSpotsSteps(center, probe, opts)); }

/** settleSpots as a generator (yields after each spot tried). */
export function* settleSpotsSteps(center, probe, {
  radius = 0.7, height = 0.8, max = 4, rings = RINGS, angles = 8,
  yTop = center.y + 0.9, yMin = center.y - 3, flat = 0.07, floorFallback = null, lift = 0.06,
} = {}) {
  const out = [];
  const q = new THREE.Vector3();
  const floorAt = (x, z) => {
    const y = probe.floor(x, z, yTop, yMin);
    if (Number.isFinite(y)) return y;
    const fb = floorFallback ? Number(floorFallback(x, z)) : NaN;
    return Number.isFinite(fb) ? fb : null;
  };
  for (const r of rings) {
    const n = r === 0 ? 1 : angles;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + (r * 1.7) % (Math.PI / n);
      const x = center.x + Math.cos(a) * r, z = center.z + Math.sin(a) * r;
      if (r > 0) yield;
      const y = floorAt(x, z);
      if (y === null) continue;
      // level across the footprint (no curb, no parapet, no roof edge under it)
      let level = true;
      for (let k = 0; k < 4 && level; k++) {
        const b = (k / 4) * Math.PI * 2 + 0.4;
        const yk = floorAt(x + Math.cos(b) * radius * 0.85, z + Math.sin(b) * radius * 0.85);
        if (yk === null || Math.abs(yk - y) > flat) level = false;
      }
      if (!level) continue;
      q.set(x, y, z);
      if (!probe.volumeClear(q, { radius, y0: y + lift, y1: y + height })) continue;
      out.push({ x, y, z, d: r });
      if (out.length >= max) return out;
    }
  }
  return out;
}
