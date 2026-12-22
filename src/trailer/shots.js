// DEV ONLY: the trailer's shot list, one list for every cut with per-aspect
// framing. buildTimeline(engine, aspect) => {frames, shots[], cards[]}.
import * as THREE from 'three';
import { play, kin, launch, vignette, follow, flyPath, keys, linKeys, seg, smooth, V } from './rig.js';
import { NY_SHOTS, NY_CUT, NY_AUDIO } from './newyork.js';

const FPS = 60;

// ------------------------------------------------------------------ shots
// Each factory takes the aspect ('16x9' | '9x16') and returns a shot.
const FOLD = { out: 1.9, side: 0.8, up: 0.15, lookUp: 0.0, fov: 34, fovV: 50 };
const S = {
  // HOOK: the letter bursts out of the open window past the camera, into the golden avenue
  hook: (A, dur = 2.6) => {
    const fly = flyPath([[0, 28.1, -0.4], [0.1, 27.9, -6], [0.4, 27.2, -18], [0.2, 26.0, -40], [-0.6, 24.4, -70]], { speed: 10, d0: 2.6 });
    return kin({
      name: 'hook', dur, p: 0.0,
      plane: fly,
      cam: (t, pose) => {
        const v = A === '9x16';
        const k = smooth(t / dur);
        const back = 2.5 + 2.6 * k, up = 0.5 + 0.7 * k;
        const pos = pose.pos.clone().add(new THREE.Vector3(0.12, up, back));
        const look = pose.pos.clone().add(new THREE.Vector3(0, 0.1, -14));
        return { pos, look, fov: v ? 70 : 46 };
      },
      focus: [0, 20, -60],
    });
  },

  // the window: he folds the last crease (the game's launch cinematic)
  // seen from just outside the open window, so his face and the letter read
  fold: (A, dur = 2.8) => launch({
    name: 'fold', dur, from: 0.4, fov: A === '9x16' ? 78 : 58,
    cam: (t, lt, engine) => {
      const a = engine.world.apartmentAnchor();
      const W = a.windowPos, F = a.facing.clone().setY(0).normalize();
      const S = new THREE.Vector3().crossVectors(F, new THREE.Vector3(0, 1, 0)).normalize();
      const k = smooth(t / dur), v = A === '9x16';
      const pos = W.clone().addScaledVector(F, FOLD.out - 0.35 * k).addScaledVector(S, FOLD.side).add(new THREE.Vector3(0, FOLD.up, 0));
      const look = W.clone().addScaledVector(F, -0.45).addScaledVector(S, -0.15).add(new THREE.Vector3(0, FOLD.lookUp, 0));
      return { pos, look, fov: v ? FOLD.fovV : FOLD.fov };
    },
  }),

  // the throw: out of the window, the camera follows it into the chase framing
  throw: (A, dur = 2.2) => launch({ name: 'throw', dur, from: 3.75, fov: A === '9x16' ? 78 : 58 }),

  // GAMEPLAY 1: the handover, gliding down the golden avenue; the HUD fades in
  glide: (A, dur = 3.2) => play({
    name: 'glide', dur, p: 0.02,
    start: { pos: [0, 27, -16], dir: [0, -0.06, -1], speed: 11 },
    input: (t) => ({ pitch: 0, yaw: linKeys([[-1, 0], [0.4, 0], [1.0, -0.45], [1.7, 0], [2.2, 0.4], [2.9, 0]], t) }),
    ui: (t) => smooth(seg(t, 0.4, 1.4)),
    fovScale: A === '9x16' ? 1.15 : 1,
  }),

  // GAMEPLAY 2: catching a warm rooftop thermal at the corner and rising over the roofs
  thermal: (A, dur = 3.4) => play({
    name: 'thermal', dur, p: 0.08,
    start: { pos: [-3, 17, -200], dir: [-0.05, -0.05, -1], speed: 11.5 },
    input: (t) => ({ pitch: linKeys([[-1, 0], [0.3, 0], [0.8, 0.8], [3.5, 0.6]], t), yaw: linKeys([[-1, -0.1], [0.5, -0.05], [3, 0]], t) }),
    ui: () => 1,
    fovScale: A === '9x16' ? 1.15 : 1,
  }),

  // GAMEPLAY 3: a deliberate bank into the cross street
  turn: (A, dur = 3.6) => play({
    name: 'turn', dur, p: 0.12,
    start: { pos: [-8, 22, -318], dir: [0, -0.04, -1], speed: 11.5 },
    input: (t) => ({ pitch: 0.1, yaw: linKeys([[-1, 0], [0.35, 0], [0.7, 1], [2.9, 1], [3.4, 0.2]], t) }),
    ui: () => 1,
    fovScale: A === '9x16' ? 1.15 : 1,
  }),
  // ---- the city's detail (montage): the letter passes through, the camera on its own
  river: (A, dur = 2.2) => kin({
    name: 'river', dur, p: 0.42,
    plane: flyPath([[520, 6, -697], [545, 5.2, -697.5], [570, 4.8, -697], [600, 4.8, -696.5], [630, 5, -696]], { speed: 10 }),
    cam: (t, pose) => follow({ back: 4.2, up: 1.0, side: A === '9x16' ? 0.3 : 1.2, lookAhead: 12, lookUp: -0.6, fov: A === '9x16' ? 72 : 50 })(t, pose),
  }),

  oldtown: (A, dur = 2.2) => kin({
    name: 'oldtown', dur, p: 0.32,
    plane: flyPath([[240, 12, -462], [290, 11, -466], [340, 10.5, -470], [390, 10.5, -469]], { speed: 10.5 }),
    cam: (t, pose) => follow({ back: 4.6, up: 1.1, side: -0.4, lookAhead: 10, lookUp: 0.2, fov: A === '9x16' ? 72 : 50 })(t, pose),
  }),

  fountain: (A, dur = 2.0) => kin({
    name: 'fountain', dur, p: 0.45,
    plane: flyPath([[630, 6.5, -728], [630.5, 5.5, -745], [631, 5.0, -762], [631, 5.0, -780]], { speed: 8.5, d0: 4 }),
    cam: (t, pose) => follow({ back: 4.0, up: 1.6, side: 0.8, lookAhead: 9, lookUp: -2.4, fov: A === '9x16' ? 72 : 52 })(t, pose),
  }),

  tram: (A, dur = 2.0) => kin({
    name: 'tram', dur, p: 0.1,
    plane: flyPath([[3, 9, -200], [2, 8, -230], [0.5, 7.4, -260], [0, 7, -290]], { speed: 10.5, d0: 4 }),
    cam: (t, pose) => follow({ back: 4.6, up: 1.0, side: -1.0, lookAhead: 12, lookUp: -1.2, fov: A === '9x16' ? 72 : 52 })(t, pose),
  }),

  // ---- short landings (wordless humour beats): the game's own vignettes
  pigeon: (A, dur = 2.6) => vignette({ name: 'pigeon', dur, p: 0.18, id: 'pigeon', at: [-8.5, 0.12, -150], surface: 'street', approach: [-2, 9, -130], from: 1.6 }),
  ducks: (A, dur = 2.4) => vignette({ name: 'ducks', dur, p: 0.4, id: 'pond', at: [565, 0.3, -611], surface: 'pond', approach: [565, 9, -585], from: 1.8 }),

  // ---- blue hour: the café quarter under string lights
  bluehour: (A, dur = 2.6) => kin({
    name: 'bluehour', dur, p: 0.93,
    plane: flyPath([[880, 10, -1036], [930, 9, -1038], [980, 8.5, -1039], [1030, 8, -1038]], { speed: 9.5 }),
    cam: (t, pose) => follow({ back: 6.5, up: 0.9, side: 1.4, lookAhead: 12, lookUp: 0.8, fov: A === '9x16' ? 72 : 50 })(t, pose),
  }),

  // ---- her: on the bench in the lantern-lit plaza, unaware
  her: (A, dur = 2.8) => kin({
    name: 'her', dur, p: 1,
    cam: (t) => {
      const v = A === '9x16';
      const k = smooth(t / dur);
      return { pos: [1176.9 - 0.4 * k, 1.35 - 0.1 * k, -1037.6 + 0.9 * k], look: [1175.9, 0.95, -1033.4], fov: v ? 50 : 34 };
    },
    focus: [1176, 1, -1034],
  }),

  // ---- the letter drifting toward her bag (cut before it lands)
  approach: (A, dur = 2.2) => kin({
    name: 'approach', dur, p: 1,
    plane: flyPath([[1161, 3.0, -1034.3], [1165, 2.4, -1034.0], [1170, 1.7, -1033.7], [1175.4, 1.0, -1033.5]], { speed: 5.6, d0: 0 }),
    cam: (t, pose) => {
      const v = A === '9x16';
      const bag = new THREE.Vector3(1175.45, 0.9, -1033.5);
      const to = bag.clone().sub(pose.pos).setY(0).normalize();
      const pos = pose.pos.clone().addScaledVector(to, -7.5).add(new THREE.Vector3(0, 0.3, -0.7));
      const look = pose.pos.clone().lerp(bag, 0.5);
      return { pos, look, fov: v ? 40 : 26 };
    },
    focus: [1170, 1, -1034],
    // a passer-by walked through the frame here: keep the moment hers
    after: (engine) => { engine.world.group.traverse((o) => { if (o.name === 'pedestrians') o.visible = false; }); },
  }),

  // ---- the end cards sit on paper; the scene underneath is the plaza
  end: (A, dur = 6) => kin({
    name: 'end', dur, p: 1,
    cam: () => ({ pos: [1170, 2, -1042], look: [1176, 1, -1033], fov: 50 }),
    focus: [1176, 1, -1034],
  }),
  // ---- the website hero loop: one long, calm glide down the golden avenue (silent)
  loopflight: (A, dur = 13) => kin({
    name: 'loopflight', dur, p: 0.03,
    plane: flyPath([[0.5, 23, -30], [-1.5, 21.5, -70], [1, 20, -110], [-1, 18.5, -150], [0.5, 17.5, -190]], { speed: 10, bankGain: 3 }),
    cam: (t, pose) => {
      const c = follow({ back: 5.2, up: 1.5, side: 1.2 * Math.sin(t * 0.48), lookAhead: 12, lookUp: -0.8, fov: 50 })(t, pose);
      return c;
    },
  }),

  // ---- the poster: the hook's golden avenue, held
  poster: (A, dur = 1 / 60) => {
    const fly = flyPath([[0, 28.1, -0.4], [0.1, 27.9, -6], [0.4, 27.2, -18], [0.2, 26.0, -40], [-0.6, 24.4, -70]], { speed: 10, d0: 9 });
    return kin({
      name: 'poster', dur, p: 0.0, warm: 60,
      plane: (t) => fly(0),
      cam: (t, pose) => ({ pos: pose.pos.clone().add(new THREE.Vector3(0.9, 1.3, 4.6)), look: pose.pos.clone().add(new THREE.Vector3(-0.3, 0.9, -14)), fov: 50 }),
      focus: [0, 20, -60],
    });
  },
  ...NY_SHOTS,
};

// ------------------------------------------------------------------ cuts
const CUTS = {
  newyork: NY_CUT,
  '16x9': {
    shots: ['hook', 'fold', 'throw', ['glide', 3.0], ['thermal', 3.2], ['turn', 3.4], 'river', 'oldtown', 'fountain', 'tram', 'pigeon', 'ducks', 'bluehour', 'her', 'approach', ['end', 5.2]],
    cards: (at) => [
      { kind: 'line', text: 'He wrote it a hundred times.', cls: 'tr-high', t0: at('fold', 0.25), t1: at('fold', 2.7), in: 0.7, out: 0.5 },
      { kind: 'line', text: 'Folded it once.', cls: 'tr-high', t0: at('throw', 0.05), t1: at('throw', 2.1), in: 0.6, out: 0.5 },
      { kind: 'line', text: 'Across the city, she has no idea.', t0: at('bluehour', 0.3), t1: at('her', 1.6), in: 0.7, out: 0.7 },
      { kind: 'paper', t0: at('end', 0), t1: at('end', 99), in: 0.45, out: 0 },
      { kind: 'title', t0: at('end', 0.35), t1: at('end', 99), in: 0.9, out: 0, drift: 4 },
      { kind: 'cta', t0: at('end', 1.6), t1: at('end', 99), in: 0.9, out: 0, drift: 3 },
    ],
  },
  '9x16': {
    shots: [['hook', 2.0], ['fold', 2.2], ['throw', 1.8], ['thermal', 2.4], ['turn', 2.9], ['river', 1.5], ['pigeon', 2.0], ['bluehour', 2.0], ['her', 1.9], ['approach', 1.6], ['end', 4.6]],
    cards: (at) => [
      { kind: 'line', text: 'He wrote it a hundred times.', cls: 'tr-high', t0: at('fold', 0.2), t1: at('fold', 2.15), in: 0.55, out: 0.4 },
      { kind: 'line', text: 'Folded it once.', cls: 'tr-high', t0: at('throw', 0.05), t1: at('throw', 1.75), in: 0.45, out: 0.4 },
      { kind: 'line', text: 'Across the city, she has no idea.', t0: at('bluehour', 0.2), t1: at('her', 1.6), in: 0.55, out: 0.5 },
      { kind: 'paper', t0: at('end', 0), t1: at('end', 99), in: 0.4, out: 0 },
      { kind: 'title', t0: at('end', 0.3), t1: at('end', 99), in: 0.8, out: 0, drift: 4 },
      { kind: 'cta', t0: at('end', 1.4), t1: at('end', 99), in: 0.8, out: 0, drift: 3 },
    ],
  },
  loop: {
    shots: ['loopflight'],
    cards: () => [],
  },
  poster: {
    shots: ['poster'],
    cards: () => [
      { kind: 'title', cls: 'tr-light', t0: -1, t1: 99, in: 0, out: 0, drift: 0 },
      { kind: 'cta', cls: 'tr-light', t0: -1, t1: 99, in: 0, out: 0, drift: 0 },
    ],
  },
};

// ------------------------------------------------------------------ sound
// Per shot (times relative to the shot): mix level, the flight state the wind
// bed hears ({t0, t1, speed, inWind}), and one-shot cues (src/audio/sfx.js names).
const AUDIO = {
  ...NY_AUDIO,
  hook: { music: 0.2, level: 0.9, states: [{ t0: 0, t1: 99, speed: 10.5 }], cues: [{ t: 0.02, name: 'throw' }] },
  fold: { music: 0.12, level: 0.62, states: [], cues: [{ t: 0.6, name: 'rustle' }, { t: 1.7, name: 'rustle' }] },
  throw: { music: 0.4, level: 1.0, states: [{ t0: 0.4, t1: 99, speed: 10.5 }], cues: [{ t: 0.37, name: 'throw' }] },
  glide: { music: 0.45, level: 1.0, states: [{ t0: 0, t1: 99, speed: 11, bank: 0.2 }], cues: [{ t: 1.0, name: 'rustle' }, { t: 2.3, name: 'rustle' }] },
  thermal: { music: 0.5, level: 1.0, states: [{ t0: 0, t1: 1.8, speed: 13, inWind: 'stream' }, { t0: 1.8, t1: 99, speed: 10, inWind: 'updraft', lift: 0.8 }], cues: [{ t: 1.8, name: 'updraft' }] },
  turn: { music: 0.5, level: 1.0, states: [{ t0: 0, t1: 1.75, speed: 11, bank: 0.5 }, { t0: 1.75, t1: 2.8, speed: 11.5, inWind: 'stream', bank: 0.5 }, { t0: 2.8, t1: 99, speed: 11 }], cues: [{ t: 0.75, name: 'rustle' }, { t: 1.75, name: 'stream' }] },
  river: { music: 0.4, level: 0.82, states: [{ t0: 0, t1: 99, speed: 10 }], cues: [] },
  oldtown: { music: 0.4, level: 0.82, states: [{ t0: 0, t1: 99, speed: 10.5, inWind: 'cross' }], cues: [{ t: 0.3, name: 'cross', arg: -1 }] },
  fountain: { music: 0.4, level: 0.8, states: [{ t0: 0, t1: 99, speed: 8.5 }], cues: [] },
  tram: { music: 0.4, level: 0.8, states: [{ t0: 0, t1: 99, speed: 10.5, inWind: 'stream' }], cues: [{ t: 0.2, name: 'stream' }] },
  pigeon: { music: 0.35, level: 0.75, states: [], cues: [{ t: 0.1, name: 'rustle' }] },
  ducks: { music: 0.35, level: 0.75, states: [], cues: [] },
  bluehour: { music: 0.75, level: 0.92, states: [{ t0: 0, t1: 99, speed: 9.5 }], cues: [] },
  her: { music: 0.85, level: 0.92, states: [], cues: [] },
  approach: { music: 0.95, level: 1.0, states: [{ t0: 0, t1: 99, speed: 6 }], cues: [{ t: 0.9, name: 'rustle' }] },
  end: { music: 1.0, level: 1.0, states: [], cues: [{ t: 0.25, name: 'delivered' }] },
};

function buildAudio(shots, total) {
  const spec = { duration: total, master: [], progress: [], states: [], cues: [] };
  for (const shot of shots) {
    const a = AUDIO[shot.name] ?? { level: 0.8, states: [], cues: [] };
    const t0 = shot.start / FPS, t1 = (shot.start + shot.frames) / FPS;
    const p = a.music ?? (typeof shot.p === 'function' ? shot.p(0) : (shot.p ?? 0));
    spec.master.push([t0 + 0.15, a.level], [t1 - 0.15, a.level]);
    spec.progress.push([t0 + 0.1, p], [t1 - 0.1, p]);
    for (const st of a.states) spec.states.push({ ...st, t0: t0 + st.t0, t1: Math.min(t1, t0 + st.t1) });
    for (const c of a.cues) spec.cues.push({ ...c, t: t0 + c.t });
  }
  spec.master.unshift([0, 0.0], [0.08, spec.master[0][1]]);
  // the end: hold the swell under the title, then a gentle 2 s fade to silence
  const FADE = 2.0;
  const last = spec.master[spec.master.length - 1][1];
  spec.master = spec.master.filter(([t]) => t < total - FADE);
  spec.master.push([total - FADE, last], [total - 0.02, 0]);
  spec.master.sort((a, b) => a[0] - b[0]);
  return spec;
}

export function buildTimeline(engine, aspect = '16x9') {
  const cut = CUTS[aspect] ?? CUTS['16x9'];
  const A = aspect === '9x16' ? '9x16' : '16x9';
  let start = 0;
  const shots = cut.shots.map((entry) => {
    const [key, dur] = Array.isArray(entry) ? entry : [entry];
    const shot = S[key](A, dur);
    shot.start = start;
    start += shot.frames;
    return shot;
  });
  const at = (name, dt = 0) => {
    const s = shots.find((x) => x.name === name);
    return s.start / FPS + dt;
  };
  return { frames: start, shots, cards: cut.cards(at), audio: { ...buildAudio(shots, start / FPS), score: !!cut.score } };
}
