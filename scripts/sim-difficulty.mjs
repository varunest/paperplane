// Headless difficulty simulation: flies the real world + flight modules with a
// "reasonable player" bot (scripts/bot.js) and a zero-skill (hands-off) throw.
//
//   node scripts/sim-difficulty.mjs [runs=120] [skill=comfortable|novice|all]
//   (env: TUNE='{"thermalK":1.5}' overrides WIND_TUNING; TRACE=1 prints each run; VERBOSE=1 lists failures)
//
// The city and wind are fixed (SEED); per-run randomness is the player's: their
// reaction time, aiming error and input jitter (seeded per run).
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { createWorld } from '../src/world/index.js';
import { WIND_TUNING } from '../src/world/windSources.js';
import { createFlight } from '../src/flight/index.js';
import { paletteAt } from '../src/core/palette.js';
import { HER_DISTANCE, APPROACH_START, LAUNCH_HEIGHT } from '../src/core/config.js';
import { createApproachAssist } from '../src/game/approach.js';
import { visibleWinds, chooseTarget, desiredInput, downdraftDodge, thermalDone, headingOf, botRand, gauss, SIGHT } from './bot.js';

const DT = 1 / 60;
const MAX_T = 400;
const DELIVERY_RADIUS = 4;

const SKILLS = {
  // a player who has learned to read the wind: picks streets, hops rooftop
  // thermals it can see within 120 m, steers round downdrafts and walls
  comfortable: { tau: [0.18, 0.32], aim: 1.6, jitter: 0.1, margin: [0.95, 1.25], think: 0.12, lapse: 0.015, sight: SIGHT, roofs: true, dodge: true },
  // the first few tries: light, slow, imprecise hands; reads only the air close
  // by, misjudges reach, doesn't know roofs or downdrafts yet, often distracted
  novice: { tau: [0.35, 0.6], aim: 3.5, jitter: 0.22, margin: [0.7, 1.4], think: 0.35, lapse: 0.08, sight: 60, roofs: false, dodge: false, gain: 0.6 },
};

// TUNE='{"thermalK":1.5}' tries other wind tuning without editing windSources.js
if (process.env.TUNE) Object.assign(WIND_TUNING, JSON.parse(process.env.TUNE));

const scene = new Scene();
const camera = new PerspectiveCamera();
const world = createWorld(scene);
let ended = null;
const events = { emit(name, p) { if (name === 'run:end') ended = p; } };
const flight = createFlight(scene, camera, world, events);
const palette = paletteAt(0);

// the launch hands over here (story/launch.js: 15.5 m out, 0.9 m down, 11 m/s)
function handoverPose() {
  const a = world.apartmentAnchor();
  const P0 = a.windowPos.clone().addScaledVector(a.facing, 0.3).add(new Vector3(0, 0.4, 0));
  const P1 = P0.clone().addScaledVector(a.facing, 5).add(new Vector3(0, 0.5, 0));
  const P2 = a.windowPos.clone().addScaledVector(a.facing, 15.5).add(new Vector3(0, -0.9, 0));
  const velocity = P2.clone().sub(P1).normalize().multiplyScalar(11);
  return { position: P2, velocity, s: 15.5 };
}

function resetWorld() {
  world.update(0, palette, DT, handoverPose().position);
}

/** One run. bot = null flies hands-off. Returns {distance, delivered, time, reason}. */
function runOnce(bot, seed = 0) {
  const tracing = process.env.TRACE && (!process.env.TRACE_SEED || Number(process.env.TRACE_SEED) === seed);
  resetWorld();
  ended = null;
  flight.setAssistTarget(null);
  flight.start(handoverPose());
  const bag = world.herAnchor().bagPos;
  const assist = createApproachAssist(flight, bag); // as main.js: only from her plaza's lane
  let t = 0, maxS = 0, approach = false;
  const stick = { pitch: 0, yaw: 0 };
  const noise = { pitch: 0, yaw: 0 };
  let target = null, thinkT = 0, aimErr = 0, lastTargetW = null, lapseT = 0, winds = [];
  const used = new Set();
  let st = flight.update(0, palette, stick);
  while (t < MAX_T) {
    if (bot) {
      thinkT -= DT;
      if (thermalDone(target, st)) { used.add(target.w); target = null; thinkT = 0; }
      if (thinkT <= 0) {
        thinkT = bot.think;
        winds = visibleWinds(world.getWindSources(), st, bot.sight);
        target = chooseTarget(winds, st, world, { margin: bot.margin, roofs: bot.roofs, stick: lastTargetW, used });
        if (target?.w !== lastTargetW) { lastTargetW = target?.w ?? null; aimErr = gauss(bot.rand) * bot.aim; }
        if (lapseT <= 0 && bot.rand() < bot.lapse) lapseT = 0.6 + bot.rand() * 1.4; // looked away for a moment
      }
      const dodge = bot.dodge ? downdraftDodge(winds, st.position, headingOf(st.velocity.x, st.velocity.z)) : 0;
      let want = desiredInput(st, target, world, { aimErr, inWind: st.inWind, dodge });
      if (bot.gain) want = { pitch: want.pitch * bot.gain, yaw: want.yaw * bot.gain }; // a light hand
      if (lapseT > 0) { lapseT -= DT; want = { pitch: 0, yaw: 0 }; }
      // Ornstein-Uhlenbeck jitter on the hand
      for (const k of ['pitch', 'yaw']) {
        noise[k] += (-noise[k] / 0.5) * DT + bot.jitter * Math.sqrt(2 * DT / 0.5) * gauss(bot.rand);
        const goal = Math.max(-1, Math.min(1, want[k] + noise[k]));
        stick[k] += (goal - stick[k]) * (1 - Math.exp(-DT / bot.tau));
      }
    }
    if (tracing && Math.round(t / DT) % (process.env.TRACE_EVERY ? Number(process.env.TRACE_EVERY) : 30) === 0) {
      const p = st.position;
      console.log(`t ${t.toFixed(1)} s ${st.s.toFixed(0)} lat ${st.lateral.toFixed(0)} pos ${p.x.toFixed(0)},${p.y.toFixed(1)},${p.z.toFixed(0)} v ${st.speed.toFixed(1)} hd ${(Math.atan2(st.velocity.x, -st.velocity.z) * 57.3).toFixed(0)} in ${st.inWind} tgt ${target ? `${target.kind}@${target.x.toFixed(0)},${target.z.toFixed(0)}` : '-'} stick ${stick.pitch.toFixed(2)},${stick.yaw.toFixed(2)} cush ${(st.cushion ?? 0).toFixed(2)}`);
    }
    const input = approach ? { pitch: 0, yaw: 0 } : stick;
    st = flight.update(DT, palette, input);
    t += DT;
    maxS = Math.max(maxS, st.s);
    world.update(Math.max(0, st.s), palette, DT, st.position);
    if ((ended || !st.alive) && tracing) console.log('END', JSON.stringify({ reason: ended?.reason, surface: ended?.surface, p: st.position }));
    if (ended || !st.alive) {
      // wall crashes: the incidence (deg from the wall plane) and speed, for the wall-cushion stats
      let inc = null;
      if (ended?.reason === 'wall' && ended.normal && ended.velocity) {
        const v = ended.velocity, n = ended.normal, vh = Math.hypot(v.x, v.z) || 1;
        inc = Math.round(Math.asin(Math.min(1, Math.max(0, -(v.x * n.x + v.z * n.z) / vh))) * 57.3);
      }
      return { distance: maxS, delivered: false, time: t, reason: ended?.reason ?? 'dead', surface: ended?.surface, inc, speed: st.speed };
    }
    if (!approach && st.s >= APPROACH_START) { approach = true; assist.begin(st); } else if (approach) assist.update(st);
    if (approach && (st.position.distanceTo(bag) < DELIVERY_RADIUS || st.s >= HER_DISTANCE)) {
      return { distance: Math.max(maxS, HER_DISTANCE), delivered: true, time: t, reason: 'delivered' };
    }
  }
  return { distance: maxS, delivered: false, time: t, reason: 'timeout' };
}

function makeBot(skill, seed) {
  const p = SKILLS[skill];
  const rand = botRand(seed * 7919 + 13);
  const lerp = ([a, b]) => a + (b - a) * rand();
  return { ...p, rand, tau: lerp(p.tau), margin: lerp(p.margin) };
}

const pct = (arr, q) => {
  const a = [...arr].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
};

function report(label, results) {
  const d = results.map((r) => r.distance);
  const delivered = results.filter((r) => r.delivered).length;
  const reasons = {};
  for (const r of results) reasons[r.reason] = (reasons[r.reason] ?? 0) + 1;
  const buckets = [0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000];
  const hist = buckets.map((b, i) => {
    const hi = buckets[i + 1] ?? Infinity;
    const n = d.filter((x) => x >= b && x < hi).length;
    return `${String(b).padStart(4)}+ ${'#'.repeat(Math.round((n / d.length) * 60))} ${n}`;
  });
  console.log(`\n== ${label}: ${results.length} runs`);
  console.log(`delivery rate ${(100 * delivered / results.length).toFixed(1)} %  (${delivered})`);
  console.log(`distance p10 ${pct(d, 0.1).toFixed(0)}  p25 ${pct(d, 0.25).toFixed(0)}  median ${pct(d, 0.5).toFixed(0)}  p75 ${pct(d, 0.75).toFixed(0)}  p90 ${pct(d, 0.9).toFixed(0)} m`);
  console.log(`ends: ${JSON.stringify(reasons)}`);
  console.log(hist.join('\n'));
  if (process.env.VERBOSE) console.log('failed at:', results.filter((r) => !r.delivered).map((r) => Math.round(r.distance)).sort((a, b) => a - b).join(' '));
}

const runs = Number(process.argv[2] ?? 120);
const which = process.argv[3] ?? 'all';

const t0 = performance.now();
const zero = runOnce(null);
console.log(`zero-skill (hands-off) glide: ${zero.time.toFixed(1)} s, ${zero.distance.toFixed(0)} m, ended by ${zero.reason}`);
console.log(`(launch height ${LAUNCH_HEIGHT} m)`);

for (const skill of which === 'all' ? Object.keys(SKILLS) : which === 'none' ? [] : [which]) {
  const results = [];
  const first = Number(process.env.SEED0 ?? 1);
  for (let i = 0; i < runs; i++) {
    const r = runOnce(makeBot(skill, first + i), first + i);
    if (process.env.VERBOSE) console.log(`  ${skill} seed ${first + i}: ${r.distance.toFixed(0)} m, ${r.reason}${r.surface ? ` (${r.surface})` : ''}, ${r.time.toFixed(0)} s${r.inc != null ? `, inc ${r.inc}° at ${r.speed.toFixed(1)} m/s` : ''}`);
    results.push(r);
  }
  report(skill, results);
}
console.log(`\n(${((performance.now() - t0) / 1000).toFixed(1)} s)`);
