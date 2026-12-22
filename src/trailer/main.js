// DEV ONLY: the trailer renderer. Builds the real game scene (world, flight,
// atmosphere, story, the game's own UI) and plays the scripted shot list in
// shots.js, one fixed 1/60 s step per rendered frame. Driven from Node by
// trailer/render.mjs (Playwright), which screenshots every frame.
//
// window.__trailer:
//   setup({aspect}) -> {frames, fps, shots}   (aspect '16x9' | '9x16' | 'loop')
//   frame(i)        renders global frame i (must be called in order; seeking
//                   back or skipping ahead re-runs the shot from its start)
//   scout({pos, look, p, fov, focus}) renders one still (layout exploration)
import * as THREE from 'three';
import { paletteAt, progressFromDistance } from '../core/palette.js';
import events from '../core/events.js';
import { createWorld } from '../world/index.js';
import { createFlight } from '../flight/index.js';
import { createAtmosphere } from '../atmosphere/index.js';
import { createStory } from '../story/index.js';
import { preloadCast } from '../story/cast/assets.js';
import { createUI } from '../ui/index.js';
import { projectToPath } from '../core/path.js';
import { buildTimeline } from './shots.js';
import { createCards } from './cards.js';
import { renderSoundtrack, wavBase64 } from './audio.js';
import './trailer.css';

const FPS = 60;
const DT = 1 / FPS;

const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.info.autoReset = false;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);

const world = createWorld(scene);
const flight = createFlight(scene, camera, world, events);
const atmosphere = createAtmosphere(renderer, scene, camera);
atmosphere.debug.applyQuality(2);
atmosphere.holdQuality(1e9); // never auto-drop quality in an offline render
// the modelled figures are here before anyone is filmed
await Promise.all(['thrower', 'dog', 'pigeon', 'cleaner', 'robin'].map(preloadCast));
const story = createStory(scene, camera, world, flight, events);
const uiRoot = document.getElementById('ui');
const ui = createUI(uiRoot, events);
const cards = createCards(document.getElementById('cards'));
document.body.classList.add('trailer');

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  atmosphere.resize(w, h);
}
resize();

// ---------------------------------------------------------------- engine
// What a shot can drive each frame (see shots.js):
//   p (palette progress 0..1), s (guide s for world life), focus (Vector3 the
//   world streams around), and anything on the engine handles below.
const engine = {
  THREE, scene, camera, world, flight, story, ui, cards, atmosphere, renderer, events,
  aspect: '16x9',
  palette: paletteAt(0),
  progressFromDistance, projectToPath,
};

engine._planeBaseScale = flight.plane.scale.clone(); // before the launch puts a small one in his hands

const focusV = new THREE.Vector3();

/** Stream the world fully around the focus (no pop-in): repeat dt=0 updates until settled. */
function settleWorld(s, focus, extra = 6) {
  for (let i = 0; i < extra; i++) {
    world.update(s, engine.palette, 0, focus);
    const pending = world.tiles().some((t) => t.lod !== t.want);
    if (!pending && i >= 1) break;
  }
}

function renderStep(dt, st, draw = true) {
  renderer.info.reset();
  engine.palette = paletteAt(st.p ?? 0);
  const focus = st.focus ?? camera.position;
  focusV.copy(focus);
  world.update(st.s ?? 0, engine.palette, dt, focusV);
  settleWorld(st.s ?? 0, focusV, st.settle ?? 3);
  story.update(dt, engine.palette);
  st.afterStory?.(dt);
  atmosphere.update(engine.palette, st.atmoFocus ?? focusV, dt);
  if (draw) atmosphere.render(dt);
}

let timeline = null;
let cur = { index: -1, shot: null, local: -1 };

function setup({ aspect = '16x9' } = {}) {
  engine.aspect = aspect;
  document.body.dataset.aspect = aspect === 'newyork' ? '16x9' : aspect;
  resize();
  timeline = buildTimeline(engine, aspect);
  cur = { index: -1, shot: null, local: -1 };
  return {
    fps: FPS,
    frames: timeline.frames,
    shots: timeline.shots.map((s) => ({ name: s.name, start: s.start, frames: s.frames })),
  };
}

/** Render global frame i. */
function frame(i, { quick = false } = {}) {
  const { shots } = timeline;
  let k = shots.findIndex((s) => i >= s.start && i < s.start + s.frames);
  if (k < 0) k = shots.length - 1;
  const shot = shots[k];
  const local = i - shot.start;
  if (k !== cur.index || local !== cur.local + 1) {
    // a new shot (or a seek): (re)start it from its first frame, warm, then roll to `local`
    cur = { index: k, shot, local: -1 };
    ui.hideAll?.();
    shot.begin?.(engine);
    // warm-up: a few silent frames so streaming, wind visuals and people settle
    const warm = shot.warm ?? 30;
    for (let w = 0; w < warm; w++) {
      const st = shot.frame(engine, -(warm - w) * DT, DT, true);
      renderStep(DT, st, !quick);
      window.__clock.advance(1000 / FPS);
    }
    while (cur.local + 1 < local) {
      cur.local++;
      const st = shot.frame(engine, cur.local * DT, DT, true);
      renderStep(DT, st, !quick || cur.local > local - 3);
      window.__clock.advance(1000 / FPS);
    }
  }
  cur.local = local;
  const t = local * DT;
  const st = shot.frame(engine, t, DT, false);
  renderStep(DT, st, !timeline.cards.some((c) => c.kind === 'paper' && i / FPS >= c.t0 && i / FPS <= c.t1)); // nothing shows through the paper
  cards.update(i / FPS, timeline, engine);
  window.__clock.advance(1000 / FPS);
  return { shot: shot.name, local, calls: renderer.info.render.calls };
}

/** Global frame i for a look: what leads up to it is simulated but not drawn. */
const still = (i) => frame(i, { quick: true });

/** One still for layout scouting. */
function scout({ pos, look, p = 0, fov = 60, focus = null, s = null, frames = 4 }) {
  camera.position.set(...pos);
  camera.up.set(0, 1, 0);
  camera.lookAt(new THREE.Vector3(...look));
  camera.fov = fov;
  camera.updateProjectionMatrix();
  const f = focus ? new THREE.Vector3(...focus) : new THREE.Vector3(...look);
  const sv = s ?? projectToPath(f).s;
  cards.clear();
  for (let i = 0; i < frames; i++) {
    flight.idle(DT, engine.palette);
    renderStep(DT, { p, s: sv, focus: f, settle: 8 });
    window.__clock.advance(1000 / FPS);
  }
  return { calls: renderer.info.render.calls, s: sv };
}

/** Debug: where a scripted shot's plane or camera would pass through something solid (no rendering). */
function clearance(name, aspect = engine.aspect, every = 3) {
  const shot = buildTimeline(engine, aspect).shots.find((s) => s.name === name);
  shot.begin?.(engine);
  const hits = [];
  for (let i = -(shot.warm ?? 30); i < shot.frames; i++) {
    const st = shot.frame(engine, i * DT, DT, true);
    if (i < 0 || i % every) continue;
    settleWorld(st.s ?? 0, st.focus ?? camera.position, 2);
    st.afterStory?.(DT);
    for (const [who, o, r] of [['plane', flight.plane, 0.6], ['camera', camera, 0.5]]) {
      const c = world.collide(o.position, r);
      if (c) hits.push(`${who} ${(i * DT).toFixed(2)}s ${o.position.toArray().map((n) => n.toFixed(1))} ${c.kind ?? ''} ${c.tag ?? ''}`);
    }
  }
  return hits;
}

/** Debug: wind sources within r of (x, z) (streams the world there first). */
function winds(x, z, r = 150) {
  const f = new THREE.Vector3(x, 20, z);
  settleWorld(projectToPath(f).s, f, 4);
  const out = [];
  for (const w of world.getWindSources()) {
    const c = w.center ?? (w.points ? w.points[Math.floor(w.points.length / 2)] : null);
    if (!c || Math.hypot(c.x - x, c.z - z) > r) continue;
    out.push({ type: w.type, c: [c.x, c.y ?? 0, c.z].map((n) => Math.round(n * 10) / 10), radius: w.radius, top: w.top, strength: w.strength, n: w.points?.length });
  }
  return out;
}

/** Debug: run a 'play' shot's physics only (no rendering); samples every `every` s. */
function sim(name, aspect = engine.aspect, every = 0.25) {
  const tl = buildTimeline(engine, aspect);
  const shot = tl.shots.find((s) => s.name === name);
  shot.begin?.(engine);
  const out = [];
  const warm = shot.warm ?? 30;
  const total = warm + shot.frames;
  for (let i = 0; i < total; i++) {
    const t = (i - warm) * DT;
    const st = shot.frame(engine, t, DT, true);
    world.update(st.s ?? 0, engine.palette, DT, st.focus ?? camera.position);
    const f = engine.lastFlight;
    if (f && Math.abs((t / every) - Math.round(t / every)) < 1e-6) {
      out.push({ t: +t.toFixed(2), p: [f.position.x, f.position.y, f.position.z].map((n) => +n.toFixed(1)), v: +f.speed.toFixed(1), alive: f.alive, wind: f.inWind, s: +f.s.toFixed(0) });
    }
  }
  return out;
}

/** The soundtrack for a cut: a 16-bit WAV, base64. */
async function audio(aspect = '16x9') {
  const tl = buildTimeline(engine, aspect);
  const out = await renderSoundtrack(tl.audio);
  return wavBase64(out);
}

window.__trailer = { setup, frame, still, scout, winds, sim, clearance, audio, engine, ready: true };
