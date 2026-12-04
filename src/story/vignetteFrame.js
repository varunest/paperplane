// Where each vignette stands on the street grid, and where its camera goes.
// planVignette() runs once when a vignette starts. It reads the world through
// a probe (framing.js: colliders, plus the drawn triangles nearby in the
// browser) and returns a plan the scene builders follow:
//
//   {base, toCam, floorY, shot: {dist, height, sideK, scale, sweep, frameY}, focus,
//    fountain, pond, worldTree, cleaner, flyEnd, clear}
//
// base: the scene's origin (its floor under the subject; the letter on the
// glass for the window cleaner; the catch point on a world tree's canopy).
// toCam: the scene's +Z, horizontal, toward the camera (the builders lay their
// props out in that frame, so every scene is composed for its camera).
import * as THREE from 'three';
import { pickShotSteps, settleSpotsSteps, makeProbe, shotPosition, runSync } from './framing.js';

const UP = new THREE.Vector3(0, 1, 0);
const _w = new THREE.Vector3();

/**
 * Each scene's camera, in its own frame (x right, y up, z toward the camera).
 * frameY: where the subject sits on screen (NDC; -1/3 the lower third, the
 * view level, the street and the facades behind it; absent: the centre).
 */
export const SHOTS = {
  dog: { focus: [0.05, 0.2, 0], dist: 1.45, height: 0.55, sideK: 0.15, frameY: -1 / 3 },
  pigeon: { focus: [-0.15, 0.15, 0], dist: 1.5, height: 0.42, sideK: 0.12, frameY: -1 / 3 },
  // low over the rim, looking a little past the letter: the falling sheet of water behind it
  fountain: { focus: [0, 0.32, -0.45], dist: 2.5, height: 0.82, sideK: 0.3 },
  // low over the water, the letter afloat in the near third, the ducks coming in behind it
  pond: { focus: [0, 0.1, -0.55], dist: 2.3, height: 0.7, sideK: 0.28, frameY: -0.2 },
  windowCleaner: { focus: [-0.2, -0.1, 0.25], dist: 2.6, height: 0.1, sideK: 0.85 },
  cafeTable: { focus: [0, 0.76, 0], dist: 1.55, height: 0.62, sideK: 0.3 },
  tree: { focus: [0.47, 1.64, 0.32], dist: 1.45, height: 0.22, sideK: 0.4 },
  // a world tree's crown is big and simple: stand back so it reads as a tree, the letter at its edge
  worldTree: { focus: [0, 0, 0], dist: 2.1, height: 0.35, sideK: 0.38 },
  // ...or the letter on the crown's silhouette, the crown to one side, open air beyond
  worldTreeEdge: { focus: [0, 0, 0], dist: 2.05, height: 0.22, sideK: 0.26 },
};

/** Room each ground scene needs: a cylinder of radius r, h tall, on a level floor. */
const FOOTPRINT = {
  dog: { radius: 0.78, height: 0.75 },
  pigeon: { radius: 1.0, height: 0.5 },
  cafeTable: { radius: 1.02, height: 1.05 },
  tree: { radius: 1.3, height: 4.2 },
};

/** World fountains (world/props.js): basin water top at y + 0.43, inner lip r + 0.12, falling sheet r 1.12. */
import { FOUNTAIN_GEO } from '../world/props.js'; export { FOUNTAIN_GEO };
import { POND } from '../world/districts.js';

/** Scene-local point (x right, y up, z toward the camera) to world, for a frame at base facing dir. */
export function localToWorld(base, dir, [x, y, z], out = new THREE.Vector3()) {
  const sx = dir.z, sz = -dir.x; // UP x dir, for a horizontal unit dir
  return out.set(base.x + sx * x + dir.x * z, base.y + y, base.z + sz * x + dir.z * z);
}

/** The nearest world fountain whose basin the point is in (or just beside), else null. */
export function fountainNear(world, p, margin = 1.5) {
  let best = null, bd = Infinity;
  try {
    for (const c of world.chunks?.() ?? []) {
      for (const f of c.fountains ?? []) {
        const d = Math.hypot(p.x - f.x, p.z - f.z);
        if (d < f.r + margin && d < bd) { best = f; bd = d; }
      }
    }
  } catch { best = null; }
  return best;
}

/**
 * The park pond whose open water the point is on (or just beside): {x, z, r, water}
 * (r: the water's radius, inside the kerb; water: its surface height), else null.
 * The world lists it as a 'pond' zone; the district data is the fallback.
 */
export function pondNear(world, p, margin = 1.0) {
  let best = null, bd = Infinity;
  try {
    for (const c of world?.chunks?.() ?? []) {
      for (const z of c.zones ?? []) {
        if (z.type !== 'pond') continue;
        const d = Math.hypot(p.x - z.x, p.z - z.z);
        if (d < z.r + margin && d < bd) { best = { x: z.x, z: z.z, r: z.r, water: z.water ?? POND.water }; bd = d; }
      }
    }
  } catch { best = null; }
  if (!best && Math.hypot(p.x - POND.x, p.z - POND.z) < POND.radius + margin) best = { x: POND.x, z: POND.z, r: POND.radius, water: POND.water };
  return best;
}

/** Open water for the letter: halfway between the falling sheet and the rim's inner lip. */
export function fountainRadius(f) {
  return (FOUNTAIN_GEO.sheet + f.r + FOUNTAIN_GEO.lipIn) / 2;
}

/**
 * Plan a vignette. ctx: {world, probe?, from? (camera position)}.
 * prefer: horizontal direction from the landing toward the camera we come from.
 */
export function planVignette(ctx, id, landing, surface, contactNormal, prefer) {
  return runSync(planVignetteSteps(ctx, id, landing, surface, contactNormal, prefer));
}

/** planVignette as a generator: yields between small pieces of work (framing.js createStepper). */
export function* planVignetteSteps({ world, probe = null, from = null }, id, landing, surface, contactNormal, prefer) {
  const pr = probe ?? makeProbe({
    collide: typeof world?.collide === 'function' ? (p, r) => world.collide(p, r) : null,
    ignore: ignoreFor(world, landing, surface),
    groundAt: typeof world?.groundHeight === 'function' ? (x, z) => world.groundHeight(x, z) : null,
  });
  const plan = yield* planOf(world, pr, from, id, landing, surface, contactNormal, prefer);
  plan.pathClear = plan.pathClear !== false;
  // the letter's drift from where it landed to where the scene has it (the
  // plan may have moved it off a bench or along a wall): hop high enough to
  // clear what it was moved off
  // (a letter caught in a crown moves through its own leaves: no hop)
  plan.driftLift = plan.worldTree ? 0.45 : yield* driftLiftSteps(pr, landing, plan.letter ?? plan.focus);
  return plan;
}

/** The letter's hop height (m above the higher end) for a drift from a to b that passes nothing. */
export function driftLift(probe, a, b) { return runSync(driftLiftSteps(probe, a, b)); }
function* driftLiftSteps(probe, a, b) {
  if (a.distanceTo(b) < 0.25) return 0.45;
  const ctrl = new THREE.Vector3(), p = new THREE.Vector3(), q = new THREE.Vector3();
  for (const lift of [0.45, 0.9, 1.5, 2.3]) {
    ctrl.copy(a).lerp(b, 0.5);
    ctrl.y = Math.max(a.y, b.y) + lift;
    let ok = true;
    q.copy(a);
    // the drift's quadratic arc, in 8 straight pieces (the last 0.2 m is the landing itself)
    for (let i = 1; i <= 8 && ok; i++) {
      if (i % 3 === 0) yield;
      const u = i / 8, w = 1 - u;
      p.set(0, 0, 0).addScaledVector(a, w * w).addScaledVector(ctrl, 2 * u * w).addScaledVector(b, u * u);
      if (probe.segmentFree(q, p, { r: 0.08, step: 0.4, skipA: i === 1 ? 0.15 : 0, skipB: i === 8 ? 0.2 : 0 }) < 1) ok = false;
      q.copy(p);
    }
    if (ok) return lift;
  }
  return 2.3;
}

function* planOf(world, pr, from, id, landing, surface, contactNormal, prefer) {
  const L = landing.clone();
  const pref = new THREE.Vector3(prefer?.x ?? 0, 0, prefer?.z ?? 1);
  if (pref.lengthSq() < 1e-9) pref.set(0, 0, 1);
  pref.normalize();
  let ground = Number(world?.groundHeight?.(L.x, L.z));
  if (!Number.isFinite(ground)) ground = 0;

  if (id === 'windowCleaner') return yield* planCleaner(world, pr, L, ground, contactNormal, pref, from);
  if (id === 'fountain') return yield* planFountain(world, pr, L, ground, surface, pref, from);
  if (id === 'pond') return yield* planPond(world, pr, L, ground, pref, from);
  if (id === 'tree') {
    // the letter caught in a real tree; with no tree to catch it, a pigeon on the
    // ground below (a tree built on the spot would pop into view out of nowhere)
    const p = surface === 'tree' ? yield* planWorldTree(world, pr, L, pref, from) : null;
    if (p) return p;
    return yield* planGround(world, pr, 'pigeon', L, ground, 'street', pref, from);
  }
  // a head-on wall hit (horizontal contact) partway up a building: the letter
  // flutters down to the ground (a balcony or roof scene would stand in mid-air)
  const wallHit = contactNormal && Math.abs(contactNormal.y) < 0.5;
  return yield* planGround(world, pr, id, L, ground, wallHit ? 'street' : surface, pref, from);
}

function shotOf(id, pick) {
  const s = SHOTS[id];
  return {
    dist: s.dist, height: pick.height ?? s.height, sideK: pick.sideK ?? s.sideK, scale: pick.scale ?? 1, sweep: pick.sweep ?? 0,
    frameY: s.frameY ?? 0,
  };
}
/** Rank of a pick: clear first, then an open move there. */
const rankOf = (p) => (p.clear ? 2 : 0) + (p.pathClear ? 1 : 0);

// ------------------------------------------------------------------ ground scenes
/** Score cost of a frame that is all near ground (asphalt, paving): see groundFill. */
const GROUND_W = 1.2;
function* planGround(world, probe, id, L, ground, surface, pref, from) {
  const key = SHOTS[id] ? id : 'pigeon';
  const fp = FOOTPRINT[key] ?? FOOTPRINT.pigeon;
  const raised = surface === 'roof' || surface === 'balcony';
  // the floor: a roof (inside its parapet), a sidewalk, a lawn; the street as a fallback
  const fallbackY = raised ? Math.max(ground, L.y - 0.08) : ground;
  const yTop = raised ? L.y + 0.9 : Math.min(L.y + 0.9, ground + 1.6);
  const spots = yield* settleSpotsSteps(L, probe, {
    radius: fp.radius, height: fp.height, yTop, yMin: Math.min(L.y - 3, ground - 0.6),
    floorFallback: probe.soup ? null : () => fallbackY,
  });
  if (!spots.length) spots.push({ x: L.x, y: probe.floor(L.x, L.z, yTop, ground - 0.6) ?? fallbackY, z: L.z, d: 0, forced: true });
  const shot = SHOTS[key];
  let best = null;
  for (const s of spots) {
    const base = new THREE.Vector3(s.x, s.y, s.z);
    const pick = yield* pickShotSteps({
      focusFor: (dir) => localToWorld(base, dir, shot.focus),
      prefer: pref, shot, probe, from,
      facing: nearWall(probe, base),
      groundW: GROUND_W,
    });
    const score = pick.score - s.d * 0.25;
    const rank = rankOf(pick);
    if (!best || rank > best.rank || (rank === best.rank && score > best.score)) best = { pick, base, score, s, rank };
    if (rank === 3) break; // nearest spot with a clear view and an open move there: done
  }
  const { pick, base } = best;
  const plan = {
    id, base, toCam: pick.dir, floorY: base.y, shot: shotOf(key, pick), focus: pick.focus,
    fountain: null, worldTree: false, cleaner: null, clear: pick.clear, pathClear: pick.pathClear, moved: best.s.d,
  };
  if (id === 'pigeon' || !SHOTS[id]) plan.flyEnd = pigeonFlight(probe, base, pick.dir);
  return plan;
}

/** A wall within a few meters of a spot: its outward normal (for a three-quarter view), else null. */
function nearWall(probe, p) {
  const c = probe.collide;
  if (typeof c !== 'function') return null;
  for (const r of [1.5, 3]) {
    const h = c(new THREE.Vector3(p.x, p.y + 1.2, p.z), r);
    if (h && h.kind === 'solid' && h.normal && Math.hypot(h.normal.x, h.normal.z) > 0.7) {
      return new THREE.Vector3(h.normal.x, 0, h.normal.z).normalize();
    }
  }
  return null;
}

/** The pigeon's way out with the letter: up and away, through open air. Local coordinates. */
const FLY_ENDS = [[3.5, 7.5, -5], [-3.5, 7.5, -5], [4.5, 7, 1], [-4.5, 7, 1], [0.8, 9, -3.5], [1.5, 6, 3]];
function pigeonFlight(probe, base, dir) {
  const a = localToWorld(base, dir, [-0.2, 0.3, 0]);
  let best = FLY_ENDS[0], bf = -1;
  for (const e of FLY_ENDS) {
    const b = localToWorld(base, dir, e);
    const f = probe.segmentFree(a, b, { r: 0.15, step: 0.4 });
    if (f >= 1) return e.slice();
    if (f > bf) { bf = f; best = e; }
  }
  return best.slice();
}

// ------------------------------------------------------------------ fountain
function* planFountain(world, probe, L, ground, surface, pref, from) {
  const shot = SHOTS.fountain;
  const f = fountainNear(world, L);
  if (f) {
    const fy = f.y ?? 0;
    const waterY = fy + FOUNTAIN_GEO.water;
    const rad = fountainRadius(f);
    const spotFor = (dir) => new THREE.Vector3(f.x + dir.x * rad, waterY, f.z + dir.z * rad);
    const pick = yield* pickShotSteps({
      focusFor: (dir) => localToWorld(spotFor(dir), dir, shot.focus),
      prefer: pref, shot, probe, from, skip: 0.3,
    });
    const base = spotFor(pick.dir);
    return {
      id: 'fountain', base, toCam: pick.dir, floorY: waterY, shot: shotOf('fountain', pick), focus: pick.focus,
      fountain: f, worldTree: false, cleaner: null, clear: pick.clear, pathClear: pick.pathClear, moved: Math.hypot(base.x - L.x, base.z - L.z),
      letter: base.clone(),
    };
  }
  // the river (or a fountain the world doesn't list): float where it fell
  const y = surface === 'fountain' ? ground + FOUNTAIN_GEO.water : ground;
  const base = new THREE.Vector3(L.x, y, L.z);
  const pick = yield* pickShotSteps({ focusFor: (dir) => localToWorld(base, dir, shot.focus), prefer: pref, shot, probe, from, skip: 0.3 });
  return {
    id: 'fountain', base, toCam: pick.dir, floorY: y, shot: shotOf('fountain', pick), focus: pick.focus,
    fountain: null, worldTree: false, cleaner: null, clear: pick.clear, pathClear: pick.pathClear, moved: 0, letter: base.clone(),
  };
}

// ------------------------------------------------------------------ pond
/**
 * The letter floats where it fell (kept off the kerb, with room for its
 * ripples); the camera stands wherever its view is open: on the lawn, or out
 * over the water (the water is no wall; trees and lamps round the kerb are).
 */
function* planPond(world, probe, L, ground, pref, from) {
  const shot = SHOTS.pond;
  const p = pondNear(world, L);
  let base;
  if (p) {
    const dx = L.x - p.x, dz = L.z - p.z, d = Math.hypot(dx, dz);
    const lim = Math.max(0, p.r - 1.0);
    const k = d > lim ? lim / d : 1;
    base = new THREE.Vector3(p.x + dx * k, p.water, p.z + dz * k);
  } else {
    // a pond the world doesn't list: float where it fell, a hand above the lawn
    base = new THREE.Vector3(L.x, ground + (POND.water - 0.2), L.z);
  }
  const pick = yield* pickShotSteps({ focusFor: (dir) => localToWorld(base, dir, shot.focus), prefer: pref, shot, probe, from, skip: 0.3 });
  return {
    id: 'pond', base, toCam: pick.dir, floorY: base.y, shot: shotOf('pond', pick), focus: pick.focus,
    fountain: null, pond: p, worldTree: false, cleaner: null, clear: pick.clear, pathClear: pick.pathClear,
    moved: Math.hypot(base.x - L.x, base.z - L.z), letter: base.clone(),
  };
}

// ------------------------------------------------------------------ world tree
function* planWorldTree(world, probe, L, pref, from) {
  const hit = typeof world?.collide === 'function' ? world.collide(L, 0.9) : null;
  const own = hit && hit.tag === 'tree' && hit.src ? hit.src : null;
  if (!own) return null;
  const ax = own.x, az = own.z;
  const out = new THREE.Vector3(L.x - ax, 0, L.z - az);
  if (out.lengthSq() < 1e-6) out.copy(pref);
  out.normalize();
  // look from the side we came from, as long as it is the outside of the canopy
  const prefer = out.clone().lerp(pref, out.dot(pref) > -0.2 ? 0.5 : 0.15).normalize();
  let y = L.y;
  // the canopy's visible edge along a direction, at height y
  const surfaceAt = (dir) => {
    const reach = own.r * 1.9;
    const a = new THREE.Vector3(ax + dir.x * reach, y, az + dir.z * reach);
    const b = new THREE.Vector3(ax, y, az);
    let edge;
    if (probe.soup) {
      const fr = probe.soup.segment(a, b);
      if (fr >= 1) return null; // no leaves at this height on that side
      edge = a.lerp(b, fr);
    } else {
      const dy = y - own.y;
      const rr = Math.sqrt(Math.max(0.04, own.r * own.r - dy * dy));
      edge = new THREE.Vector3(ax + dir.x * rr, y, az + dir.z * rr);
    }
    return edge.addScaledVector(dir, 0.06);
  };
  // ...or at the crown's edge as seen from the camera's side: the letter on the
  // silhouette, open air beyond it (k: the shot's side, the edge we look past)
  const edgeAt = (dir, k) => {
    if (!probe.soup) return null;
    // the camera stands toward the crown's middle (side k) and looks past the edge on the other side
    const sgn = k >= 0 ? -1 : 1;
    const sx = dir.z * sgn, sz = -dir.x * sgn; // (UP x dir) * sgn
    const reach = own.r * 1.9;
    const a = new THREE.Vector3(ax + sx * reach + dir.x * 0.6, y, az + sz * reach + dir.z * 0.6);
    const b = new THREE.Vector3(ax + dir.x * 0.6, y, az + dir.z * 0.6);
    const fr = probe.soup.segment(a, b);
    if (fr >= 1) return null;
    return a.lerp(b, fr).add(new THREE.Vector3(-sx * 0.06 + dir.x * 0.08, 0, -sz * 0.06 + dir.z * 0.08));
  };
  const shot = SHOTS.worldTree;
  // try a few heights in the crown too: the letter is caught wherever the
  // crown shows best (an edge with open air in front, no clump in the way)
  const crownLo = own.y - own.r * 0.6, crownHi = own.y + own.r * 0.75;
  let pick = null, bestScore = -Infinity;
  for (const dy of [0, 0.7, -0.7, 1.4, -1.4]) {
    const yy = THREE.MathUtils.clamp(L.y + dy, crownLo, crownHi);
    if (dy !== 0 && Math.abs(yy - L.y) < 0.3) continue;
    y = yy;
    for (const [focusFor, sh] of [[surfaceAt, shot], [edgeAt, SHOTS.worldTreeEdge]]) {
      const p = yield* pickShotSteps({
        focusFor, prefer, shot: sh, probe, from, skip: 0.3,
        yaws: [0, 0.45, -0.45, 0.9, -0.9, 1.3, -1.3],
        scales: [1, 1.2, 0.8],
        sideKs: focusFor === edgeAt ? [sh.sideK, -sh.sideK] : null,
        rescue: false,
      });
      if (!Number.isFinite(p.score)) continue;
      const score = rankOf(p) * 10 + p.score - Math.abs(dy) * 0.25;
      if (score > bestScore) { bestScore = score; pick = p; pick.base = sh; }
    }
    // (every height is tried: the plan runs a slice per frame while the camera holds,
    // and the best edge of the crown is worth the few frames)
  }
  if (!pick) return null;
  const base = pick.focus.clone();
  const plannedShot = { dist: pick.base.dist, height: pick.height ?? pick.base.height, sideK: pick.sideK, scale: pick.scale, sweep: pick.sweep };
  const record = treeRecord(world, own);
  return {
    id: 'tree', base, toCam: pick.dir, floorY: Number(world.groundHeight?.(base.x, base.z)) || 0,
    shot: plannedShot, focus: pick.focus, fountain: null, worldTree: true, cleaner: null,
    clear: pick.clear, pathClear: pick.pathClear, moved: base.distanceTo(L), tree: own, letter: base.clone(),
    blossom: record?.kind === 'blossom',
    dress: yield* crownDressing(probe, own, pick.focus, pick.dir, plannedShot),
  };
}

/** The world's tree record (kind, size) behind a canopy collider, if the world lists it. */
function treeRecord(world, own) {
  try {
    for (const c of world.chunks?.() ?? []) {
      for (const t of c.trees ?? []) if (Math.abs(t.x - own.x) < 1e-6 && Math.abs(t.z - own.z) < 1e-6) return t;
    }
  } catch { /* none */ }
  return null;
}

/**
 * Where the camera sees this crown around the letter: points on the drawn
 * canopy (with their face normals), found by casting a jittered grid of rays
 * from the planned camera across the frame. The scene dresses them with
 * fluttering leaves, so a close-up shows foliage, not a faceted blob.
 */
function* crownDressing(probe, own, focus, dir, shot) {
  const out = [];
  if (!probe.soup) return out;
  const cam = shotPosition(focus, dir, shot);
  const fwd = focus.clone().sub(cam);
  const d = fwd.length();
  if (d < 1e-3) return out;
  fwd.multiplyScalar(1 / d);
  const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd);
  // where the camera will be as it orbits (the keep-out follows every one of them)
  const sweep = shot.sweep ?? 0;
  const views = [0, 0.5, 1].map((k) => {
    const c = shotPosition(focus, dir, shot, new THREE.Vector3(), sweep * k);
    const fw = focus.clone().sub(c);
    const len = fw.length();
    return { c, fw: fw.multiplyScalar(1 / Math.max(1e-6, len)), len };
  });
  const n = new THREE.Vector3(), tgt = new THREE.Vector3(), end = new THREE.Vector3();
  let h = 1234567;
  const rnd = () => { h = (h * 16807) % 2147483647; return h / 2147483647; };
  const NX = 40, NY = 30;
  for (let i = 0; i < NX; i++) {
    for (let j = 0; j < NY; j++) {
      if (j % 10 === 0) yield;
      const u = ((i + rnd()) / NX) * 2 - 1, v = ((j + rnd()) / NY) * 2 - 1;
      tgt.copy(focus).addScaledVector(right, u * d * 0.85).addScaledVector(up, v * d * 0.62);
      end.copy(tgt).sub(cam).multiplyScalar(2.2).add(cam);
      const f = probe.soup.segment(cam, end, n);
      if (f >= 1) continue;
      const p = cam.clone().lerp(end, f);
      // this crown only (not the neighbours, a lamp, a wall behind)
      if (Math.hypot(p.x - own.x, p.z - own.z) > own.r * 1.6 || Math.abs(p.y - own.y) > own.r * 1.9) continue;
      // keep the letter in sight: no leaf on (or near) the line from the camera
      // to it (wherever the orbit has the camera), none crowding it, none brushing the lens
      if (p.distanceTo(focus) < 0.42) continue;
      let blocks = false;
      for (const vw of views) {
        _w.copy(p).sub(vw.c);
        const along = _w.dot(vw.fw);
        if (along < 0.7) { blocks = true; break; }
        const off = Math.sqrt(Math.max(0, _w.lengthSq() - along * along));
        // a card is up to ~0.12 m across and sits up to 0.075 m proud of the canopy
        if (along < vw.len + 0.2 && off < 0.2 + 0.22 * (along / vw.len)) { blocks = true; break; }
      }
      if (blocks) continue;
      if (n.dot(fwd) > 0) n.negate();
      out.push({ p, n: n.clone() });
    }
  }
  return out;
}
/**
 * What the framing should not count as an obstruction: the tree the letter is
 * caught in (its canopy colliders) for a tree landing. null otherwise.
 */
export function ignoreFor(world, L, surface) {
  if (surface !== 'tree' || typeof world?.collide !== 'function') return null;
  const h = world.collide(L, 0.9);
  const own = h && h.tag === 'tree' && h.src ? h.src : null;
  if (!own) return null;
  return (hit) => hit.tag === 'tree' && !!hit.src && Math.abs(hit.src.x - own.x) < 1e-6 && Math.abs(hit.src.z - own.z) < 1e-6;
}

// ------------------------------------------------------------------ window cleaner
const DU = [0, 0.5, -0.5, 1.0, -1.0, 1.5, -1.5, 2.1, -2.1, 2.8, -2.8, 3.6, -3.6];
const DV = [0, 0.7, -0.7, 1.4, -1.4];

/**
 * The cradle hangs in front of a real wall: the facade the letter hit (the
 * contact normal from flight, else a probe). Slide the scene along the wall
 * (and a little up or down) until the cradle's whole volume, 0.2 to 1.05 m
 * off the wall, is clear of sills, cornices, balconies, fire escapes,
 * neighbouring walls and street furniture; the letter sticks to flat glass.
 */
function* planCleaner(world, probe, L, ground, contactNormal, pref, from) {
  const shot = SHOTS.windowCleaner;
  const wall = findWall(world, probe, L, contactNormal);
  if (!wall) {
    // no wall here (a dev trigger in the open): hang it where it is, facing the camera
    const floor = Math.max(-1.25, ground - L.y + 0.02);
    const focus = localToWorld(L, pref, shot.focus);
    return {
      id: 'windowCleaner', base: L.clone(), toCam: pref.clone(), floorY: L.y + floor, shot: shotOf('windowCleaner', {}),
      focus, fountain: null, worldTree: false, cleaner: { floor, x: 0, z: 0, mirror: 1, rope: [40, 40], drop: 3.2, slid: 0 },
      clear: false, pathClear: true, moved: 0, letter: L.clone(),
    };
  }
  const { n, point } = wall;
  const t = new THREE.Vector3().crossVectors(UP, n).normalize(); // along the wall (the scene's +x)
  let best = null;
  for (const dv of DV) {
    for (const du of DU) {
      const P = point.clone().addScaledVector(t, du).addScaledVector(UP, dv).addScaledVector(n, 0.04);
      const g = Number(world?.groundHeight?.(P.x, P.z));
      const street = Number.isFinite(g) ? g : ground;
      if (P.y < street + 1.6) continue; // the deck must stay above the street
      const floor = Math.max(-1.25, street - P.y + 0.02);
      yield;
      const flat = wallFlatAt(probe, P, n, t);
      if (!flat) continue;
      const cradle = boxClear(probe, P, t, n, -1.25, 1.25, floor - 0.05, floor + 1.5, 0.2, 1.06);
      if (!cradle) continue;
      const glass = boxClear(probe, P, t, n, -0.3, 0.3, -0.28, 0.28, 0.03, 0.19);
      const score = -Math.abs(du) * 0.35 - Math.abs(dv) * 0.5 + (glass ? 1 : 0);
      if (!best || score > best.score) best = { P, floor, score, du, dv };
      if (glass && du === 0 && dv === 0) break;
    }
    if (best && best.score > 0.5 && best.dv === dv) break;
  }
  let cradle = { x: 0, z: 0 };
  if (!best) {
    // nowhere along this wall: stand the cradle off the wall at the landing (as before)
    const P = point.clone().addScaledVector(n, 0.04);
    const floor = Math.max(-1.25, ground - P.y + 0.02);
    best = { P, floor, score: -Infinity };
    outer: for (const dz of [0.15, 0.3, 0.45, 0.6, 0.8, 1.0]) {
      for (const dx of [0, 0.3, -0.3, 0.6, -0.6]) {
        yield;
        if (boxClear(probe, P, t, n, -1.25 + dx, 1.25 + dx, floor - 0.05, floor + 1.5, 0.2 + dz, 1.06 + dz)) { cradle = { x: dx, z: dz }; break outer; }
      }
    }
  }
  const P = best.P;
  // it comes down from above: only as far as the facade above it is clear
  let drop = 0;
  for (let h = 0.4; h <= 3.21; h += 0.4) {
    yield;
    if (!boxClear(probe, P, t, n, -1.25 + cradle.x, 1.25 + cradle.x, best.floor + 1.5 + h - 0.45, best.floor + 1.5 + h, 0.2 + cradle.z, 1.06 + cradle.z)) break;
    drop = h;
  }
  // the camera: beside the cradle, looking along the wall (both sides tried)
  const pick = yield* pickShotSteps({
    focusFor: (dir, k) => localToWorld(P, dir, [shot.focus[0] * (k >= 0 ? 1 : -1), shot.focus[1], shot.focus[2]]),
    prefer: n, shot, probe, from, yaws: [0], sideKs: sidesFor(pref, n, shot.sideK), facing: n, facingIdeal: 1.0,
    camRadius: 0.3, skip: 0.2,
  });
  const mirror = pick.sideK >= 0 ? 1 : -1;
  // ropes run up to whatever is above the hoists (a cornice, a balcony), at most 40 m
  const rope = [-1.0, 1.0].map((x) => {
    const a = localToWorld(P, n, [x * mirror + cradle.x, best.floor + 1.43, 0.62 + cradle.z]);
    const b = a.clone().addScaledVector(UP, 40);
    return Math.max(2, 40 * probe.segmentFree(a, b, { r: 0.03, step: 1.0 }) - 0.05);
  });
  return {
    id: 'windowCleaner', base: P, toCam: n.clone(), floorY: P.y + best.floor, shot: shotOf('windowCleaner', pick),
    focus: pick.focus, fountain: null, worldTree: false,
    cleaner: { floor: best.floor, x: cradle.x, z: cradle.z, mirror, rope, drop, slid: Math.hypot(best.du ?? 0, best.dv ?? 0) },
    clear: pick.clear, pathClear: pick.pathClear, moved: P.distanceTo(L), letter: P.clone().addScaledVector(n, 0.12),
  };
}
function sidesFor(pref, n, k) {
  // the side we come from first
  const t = new THREE.Vector3().crossVectors(UP, n);
  const s = Math.sign(pref.dot(t)) || 1;
  return [s * k, -s * k, s * k * 0.65, -s * k * 0.65];
}

/** The wall the letter hit: {n (horizontal, out of the wall), point (on the wall face at L's height)}. */
function findWall(world, probe, L, contactNormal) {
  let n = null;
  if (contactNormal && Math.hypot(contactNormal.x, contactNormal.z) > 0.5) n = new THREE.Vector3(contactNormal.x, 0, contactNormal.z).normalize();
  const hit = typeof world?.collide === 'function' ? world.collide(L, 1.6) : null;
  if (!n && hit?.normal && Math.hypot(hit.normal.x, hit.normal.z) > 0.5) n = new THREE.Vector3(hit.normal.x, 0, hit.normal.z).normalize();
  if (!n && probe.soup) {
    // the nearest drawn wall around
    let bd = 2.0;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
      const fr = probe.soup.segment(L, L.clone().addScaledVector(d, 2));
      if (fr < 1 && fr * 2 < bd) { bd = fr * 2; n = d.negate(); }
    }
  }
  if (!n) return null;
  // snap to the street grid's axes when close (facades run along world X and Z)
  if (Math.abs(n.x) > 0.96) n.set(Math.sign(n.x), 0, 0);
  else if (Math.abs(n.z) > 0.96) n.set(0, 0, Math.sign(n.z));
  // the face itself: along -n from L
  let point = null;
  if (probe.soup) {
    const a = L.clone().addScaledVector(n, 0.6), b = L.clone().addScaledVector(n, -2.2);
    const fr = probe.soup.segment(a, b);
    if (fr < 1) point = a.lerp(b, fr);
  }
  if (!point && hit?.point && hit.kind === 'solid') point = new THREE.Vector3(hit.point.x, L.y, hit.point.z);
  if (!point) point = L.clone();
  return { n, point };
}

/** The facade is there and flat at P (glass or wall right behind the letter, nothing proud of it). */
function wallFlatAt(probe, P, n, t) {
  if (!probe.soup) {
    const c = probe.collide;
    if (typeof c !== 'function') return true;
    const h = c(P.clone().addScaledVector(n, -0.12), 0.05);
    return !!h && h.kind === 'solid';
  }
  for (const [x, y] of [[0, 0], [-0.25, 0.15], [0.25, -0.15]]) {
    const q = P.clone().addScaledVector(t, x).addScaledVector(UP, y);
    const a = q.clone().addScaledVector(n, 0.5), b = q.clone().addScaledVector(n, -0.4);
    const fr = probe.soup.segment(a, b);
    const d = fr * 0.9; // distance from a to the face (P is 0.04 off it: 0.54 when flush)
    if (fr >= 1 || d < 0.42 || d > 0.8) return false;
  }
  return true;
}

/**
 * Is the wall-aligned box clear? u along t (x0..x1), v up from P (y0..y1),
 * w out of the wall (z0..z1). Triangles (as axis-aligned slices) and colliders.
 */
function boxClear(probe, P, t, n, x0, x1, y0, y1, z0, z1) {
  const c = new THREE.Vector3();
  if (probe.soup) {
    // slices along the wall: exact for axis-aligned walls, close for others
    const steps = Math.max(1, Math.ceil((x1 - x0) / 0.5));
    const mn = new THREE.Vector3(), mx = new THREE.Vector3();
    for (let i = 0; i < steps; i++) {
      const ua = x0 + ((x1 - x0) * i) / steps, ub = x0 + ((x1 - x0) * (i + 1)) / steps;
      mn.set(Infinity, P.y + y0, Infinity); mx.set(-Infinity, P.y + y1, -Infinity);
      for (const u of [ua, ub]) {
        for (const w of [z0, z1]) {
          c.copy(P).addScaledVector(t, u).addScaledVector(n, w);
          mn.x = Math.min(mn.x, c.x); mn.z = Math.min(mn.z, c.z);
          mx.x = Math.max(mx.x, c.x); mx.z = Math.max(mx.z, c.z);
        }
      }
      if (probe.soup.box(mn, mx)) return false;
    }
  }
  // colliders: balconies, fire escapes, a neighbour's wall, a lamp post
  for (const u of [x0 + 0.05, (x0 + x1) / 2, x1 - 0.05]) {
    for (const v of [y0 + 0.1, (y0 + y1) / 2, y1 - 0.1]) {
      for (const w of [z0 + 0.1, z1 - 0.05]) {
        c.copy(P).addScaledVector(t, u).addScaledVector(UP, v).addScaledVector(n, w);
        const h = probe.collide?.(c, 0.08);
        // with the triangles at hand the soft skins (balconies, fire escapes) are
        // judged by what is drawn; solids (a neighbour's wall) always count
        if (h && (h.kind === 'solid' || !probe.soup)) return false;
      }
    }
  }
  return true;
}
