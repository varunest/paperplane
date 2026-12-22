// DEV ONLY: the New York trailer (cut `newyork`, 16:9, for X). Same shot kinds as
// shots.js, filmed with trailer.html?city=newyork. Everything is cut to the score
// (score.js): one bar is 150 frames (2.5 s, a slow waltz), so every shot is a whole
// or a half bar long.
import * as THREE from 'three';
import { play, kin, launch, vignette, follow, flyPath, linKeys, seg, smooth, easeInOutSine, V } from './rig.js';

export const BAR = 2.5;
const bars = (n) => n * BAR;

/** A camera that hangs behind the plane along its real line of flight (so it dives with it). */
const tail = ({ back = 5.5, up = 0.9, side = 0, ahead = 14, lookUp = 0, fov = 55, roll = 0.3 } = {}) => (t, pose) => {
  const d = pose.dir.clone().normalize();
  const r = new THREE.Vector3().crossVectors(d, new THREE.Vector3(0, 1, 0)).normalize();
  const u = new THREE.Vector3().crossVectors(r, d);
  const pos = pose.pos.clone().addScaledVector(d, -back).addScaledVector(u, up).addScaledVector(r, side);
  const look = pose.pos.clone().addScaledVector(d, ahead).add(new THREE.Vector3(0, lookUp, 0));
  return { pos, look, fov, roll: -(pose.bank ?? 0) * roll };
};

/** The plane circling (cx, cz), angles in degrees from +X toward +Z. */
const circle = ({ cx, cz, r, y0, y1, a0, a1, dur, bank = 0.35 }) => (t) => {
  const at = (q) => {
    const k = q / dur, a = THREE.MathUtils.degToRad(a0 + (a1 - a0) * k);
    return new THREE.Vector3(cx + r * Math.cos(a), y0 + (y1 - y0) * k, cz + r * Math.sin(a));
  };
  const pos = at(t), dir = at(t + 0.02).sub(pos).normalize();
  return { pos, dir, bank: Math.sign(a1 - a0) * bank, speed: 12, wind: 0.4 };
};

/** A camera on a wider, trailing circle, looking past the plane at the middle. */
const orbitCam = ({ cx, cz, r, lag, up, lookY, mix = 0.45, fov = 50 }) => (t, pose) => {
  const a = Math.atan2(pose.pos.z - cz, pose.pos.x - cx) + THREE.MathUtils.degToRad(lag);
  const pos = new THREE.Vector3(cx + r * Math.cos(a), pose.pos.y + up, cz + r * Math.sin(a));
  const look = pose.pos.clone().lerp(new THREE.Vector3(cx, lookY, cz), mix);
  return { pos, look, fov };
};

const EMPIRE = { cx: 126.5, cz: -297.5 }, SUNBURST = { cx: 546.5, cz: -867.5 };

export const NY_SHOTS = {
  // over the roofs toward the tallest tower, the sun behind it
  nyhook: (A, dur = bars(1.5)) => kin({
    name: 'nyhook', dur, p: 0.05,
    plane: flyPath([[50, 214, -70], [62, 207, -115], [74, 201, -165], [82, 199, -220], [84, 202, -290]], { speed: 24, d0: 6, wind: 0.5 }),
    cam: tail({ back: 6.2, up: 1.0, side: -1.0, ahead: 26, lookUp: 3, fov: 52 }),
  }),
  nyfold: (A, dur = bars(1)) => launch({
    name: 'nyfold', dur, from: 0.4, fov: 58,
    cam: (t, lt, engine) => {
      const a = engine.world.apartmentAnchor(), W = a.windowPos, F = a.facing.clone().setY(0).normalize();
      const S = new THREE.Vector3().crossVectors(F, new THREE.Vector3(0, 1, 0)).normalize();
      const k = smooth(t / dur);
      return {
        pos: W.clone().addScaledVector(F, 1.9 - 0.35 * k).addScaledVector(S, 0.8).add(new THREE.Vector3(0, 0.15, 0)),
        look: W.clone().addScaledVector(F, -0.45).addScaledVector(S, -0.15), fov: 34,
      };
    },
  }),
  nythrow: (A, dur = bars(1)) => launch({ name: 'nythrow', dur, from: 3.55, fov: 58 }),
  // off the ledge and down the face of the towers
  nydive: (A, dur = bars(1.5)) => kin({
    name: 'nydive', dur, p: 0.03,
    plane: flyPath([[0, 113, -20], [0.2, 104, -36], [0.6, 80, -50], [0.4, 52, -64], [0, 33, -88], [-0.5, 26, -122], [0, 25, -165]], { speed: 34, d0: 0, wind: 0.6 }),
    cam: tail({ back: 5.2, up: 0.9, ahead: 16, fov: 62 }),
  }),
  // the real game: hand on the stick, HUD on
  nyavenue: (A, dur = bars(1.5)) => play({
    name: 'nyavenue', dur, p: 0.08,
    start: { pos: [0, 74, -150], dir: [0, -0.04, -1], speed: 12 },
    input: (t) => ({ pitch: 0.12, yaw: linKeys([[-1, 0], [0.5, 0], [1.1, -0.55], [1.9, 0.1], [2.6, 0.6], [3.4, 0]], t) }),
    ui: (t) => smooth(seg(t, 0.1, 0.8)),
  }),
  nythermal: (A, dur = bars(1.5)) => play({
    name: 'nythermal', dur, p: 0.12,
    start: { pos: [80, 62, -205], dir: [0, 0, -1], speed: 12 },
    input: (t) => ({ pitch: linKeys([[-1, 0], [0.6, 0.2], [1.4, 0.8], [4, 0.6]], t), yaw: linKeys([[-1, 0], [1.8, 0], [2.6, 0.5], [3.7, 0.3]], t) }),
    ui: () => 1,
  }),
  // skimming the water tanks
  nyroofs: (A, dur = bars(1)) => kin({
    name: 'nyroofs', dur, p: 0.09,
    plane: flyPath([[36, 62, -50], [38, 57.5, -80], [41, 53, -120], [44, 48, -160], [46, 47, -200], [48, 52, -240]], { speed: 24, d0: 8, wind: 0.5 }),
    cam: tail({ back: 5.2, up: 1.1, side: 0.8, ahead: 16, lookUp: 1.5, fov: 55 }),
  }),
  // round the lit mast at sunset
  nyspire: (A, dur = bars(1.5)) => kin({
    name: 'nyspire', dur, p: 0.3,
    plane: circle({ ...EMPIRE, r: 25, y0: 268, y1: 276, a0: 38, a1: 112, dur }),
    cam: orbitCam({ ...EMPIRE, r: 33, lag: -9, up: 2.6, lookY: 272, mix: 0.5, fov: 56 }),
  }),
  // under both arches of the bridge
  nybridge: (A, dur = bars(1.5)) => kin({
    name: 'nybridge', dur, p: 0.44,
    plane: flyPath([[588, 21, -590], [588, 15, -625], [588, 11.5, -667], [588, 11, -696], [588, 13, -725], [588, 24, -775]], { speed: 34, d0: 4, wind: 0.5 }),
    cam: tail({ back: 5.4, up: 0.8, ahead: 18, fov: 60 }),
  }),
  nycleaner: (A, dur = bars(1)) => vignette({ name: 'nycleaner', dur, p: 0.16, id: 'dog', at: [9.6, 0.15, -95], surface: 'street', approach: [2, 8, -80], from: 1.9 }),
  // the glass canyon at dusk
  nycanyon: (A, dur = bars(1)) => kin({
    name: 'nycanyon', dur, p: 0.72,
    plane: flyPath([[588, 128, -770], [586, 126, -810], [585, 124, -850], [590, 123, -895], [592, 124, -940]], { speed: 22, d0: 5, wind: 0.5 }),
    cam: tail({ back: 5.6, up: 1.0, side: 0.6, ahead: 20, lookUp: 1, fov: 60 }),
  }),
  nysunburst: (A, dur = bars(0.5)) => kin({
    name: 'nysunburst', dur, p: 0.82,
    plane: circle({ ...SUNBURST, r: 24, y0: 205, y1: 209, a0: 60, a1: 92, dur }),
    cam: orbitCam({ ...SUNBURST, r: 33, lag: -10, up: 2.5, lookY: 206, mix: 0.5, fov: 58 }),
  }),
  nysigns: (A, dur = bars(0.5)) => kin({
    name: 'nysigns', dur, p: 0.94,
    plane: flyPath([[850, 12, -810], [890, 11, -811], [930, 10.5, -810], [980, 11, -809]], { speed: 20, d0: 4 }),
    cam: follow({ back: 5.2, up: 1.0, side: 0.6, lookAhead: 14, lookUp: 1.4, fov: 58 }),
  }),
  nyplaza: (A, dur = bars(1)) => kin({
    name: 'nyplaza', dur, p: 0.98,
    plane: flyPath([[1085, 36, -1038], [1110, 27, -1038.5], [1135, 19, -1037], [1160, 12, -1035]], { speed: 16, d0: 0 }),
    cam: tail({ back: 6, up: 1.4, side: -0.8, ahead: 16, fov: 55 }),
  }),
  nyher: (A, dur = bars(1)) => kin({
    name: 'nyher', dur, p: 1,
    cam: (t) => { const k = easeInOutSine(t / dur); return { pos: [1176.9 - 0.4 * k, 1.35 - 0.1 * k, -1037.6 + 0.9 * k], look: [1175.9, 0.95, -1033.4], fov: 34 }; },
    focus: [1176, 1, -1034],
  }),
  nyapproach: (A, dur = bars(1)) => kin({
    name: 'nyapproach', dur, p: 1,
    plane: flyPath([[1161, 3.0, -1034.3], [1165, 2.4, -1034.0], [1170, 1.7, -1033.7], [1175.4, 1.0, -1033.5]], { speed: 5.4, d0: 0 }),
    cam: (t, pose) => {
      const bag = new THREE.Vector3(1175.45, 0.9, -1033.5), to = bag.clone().sub(pose.pos).setY(0).normalize();
      return { pos: pose.pos.clone().addScaledVector(to, -7.5).add(new THREE.Vector3(0, 0.3, -0.7)), look: pose.pos.clone().lerp(bag, 0.5), fov: 26 };
    },
    focus: [1170, 1, -1034],
    after: (engine) => { engine.world.group.traverse((o) => { if (o.name === 'pedestrians') o.visible = false; }); },
  }),
  nyend: (A, dur = bars(2)) => kin({ name: 'nyend', dur, p: 1, cam: () => ({ pos: [1170, 2, -1042], look: [1176, 1, -1033], fov: 50 }), focus: [1176, 1, -1034] }),
};

export const NY_CUT = {
  shots: ['nyhook', 'nyfold', 'nythrow', 'nydive', 'nyavenue', 'nythermal', 'nyroofs', 'nyspire', 'nybridge', 'nycleaner', 'nycanyon', 'nysunburst', 'nysigns', 'nyplaza', 'nyher', 'nyapproach', 'nyend'],
  cards: (at) => [
    { kind: 'line', text: 'He wrote it a hundred times.', cls: 'tr-high', t0: at('nyfold', 0.2), t1: at('nyfold', 2.4), in: 0.6, out: 0.45 },
    { kind: 'line', text: 'Folded it once.', cls: 'tr-high', t0: at('nythrow', 0.1), t1: at('nythrow', 2.3), in: 0.5, out: 0.45 },
    { kind: 'line', text: 'Across the city, she has no idea.', t0: at('nyplaza', 0.3), t1: at('nyher', 1.4), in: 0.7, out: 0.6 },
    { kind: 'paper', t0: at('nyend', 0), t1: at('nyend', 99), in: 0.45, out: 0 },
    { kind: 'title', t0: at('nyend', 0.35), t1: at('nyend', 99), in: 0.9, out: 0, drift: 4 },
    { kind: 'cta', t0: at('nyend', 1.6), t1: at('nyend', 99), in: 0.9, out: 0, drift: 3 },
  ],
};
