// One palette drives sky, sun, fog, ambient, building tints, window glow and
// post-processing. It depends on progress along the route only, never on time.
// Pure; safe to import in node tests.
import { Color, MathUtils } from 'three';
import { HER_DISTANCE } from './config.js';

/** clamp(s / HER_DISTANCE, 0, 1). Past her it stays at blue hour. */
export function progressFromDistance(s) {
  return MathUtils.clamp(s / HER_DISTANCE, 0, 1);
}

// Keyframes. Colors are sRGB hex. sunAzimuth is radians from -Z toward +X
// (the route's forward direction), so the low sun sits ahead and a little left
// and backlights the city. sunElevation is radians above the horizon.
const KEYS = [
  {
    at: 0.0, // golden hour
    skyTop: 0x7fa6d6, skyHorizon: 0xffd49a, skyGround: 0xd9a77a,
    // a touch less haze and a cooler, dimmer sky fill than the sun: facades
    // keep the glow on their lit faces but their shadow sides go cool and deep
    sunColor: 0xffc77a, sunIntensity: 3.3, sunElevation: 0.18, sunAzimuth: -0.35,
    fogColor: 0xf2c493, fogDensity: 0.0027,
    hemiSky: 0xd4d4e4, hemiGround: 0x6a5246, hemiIntensity: 0.72,
    buildingTint: 0xffe6c8, windowGlow: 0.0, streetLights: 0.0,
    windRibbon: 0xfff1c9, exposure: 1.0, bloomStrength: 0.35, starAlpha: 0.0,
    // her glow on the horizon: barely there beside the golden sun
    herGlow: 0xffd9a0, herGlowIntensity: 0.07,
  },
  {
    at: 0.35, // warm rose
    skyTop: 0x8a8fc4, skyHorizon: 0xffa98f, skyGround: 0xc98a7c,
    sunColor: 0xff9a6e, sunIntensity: 2.3, sunElevation: 0.09, sunAzimuth: -0.3,
    fogColor: 0xeba596, fogDensity: 0.0036,
    hemiSky: 0xf7c2b6, hemiGround: 0x76566a, hemiIntensity: 0.8,
    buildingTint: 0xf6cdc4, windowGlow: 0.15, streetLights: 0.05,
    windRibbon: 0xffd8d0, exposure: 1.0, bloomStrength: 0.45, starAlpha: 0.0,
    herGlow: 0xffc98e, herGlowIntensity: 0.16,
  },
  {
    at: 0.7, // violet dusk
    skyTop: 0x4a4a8c, skyHorizon: 0xc98aa8, skyGround: 0x6e5a80,
    sunColor: 0xd9788a, sunIntensity: 1.2, sunElevation: 0.02, sunAzimuth: -0.25,
    fogColor: 0x9a7ea6, fogDensity: 0.0042,
    hemiSky: 0xb6a0d0, hemiGround: 0x4a3c5c, hemiIntensity: 0.65,
    buildingTint: 0xc9b6dc, windowGlow: 0.55, streetLights: 0.5,
    windRibbon: 0xe8d8ff, exposure: 1.05, bloomStrength: 0.6, starAlpha: 0.25,
    herGlow: 0xffbf82, herGlowIntensity: 0.3,
  },
  {
    at: 1.0, // blue hour
    skyTop: 0x1c2452, skyHorizon: 0x5a6aa8, skyGround: 0x2e3358,
    sunColor: 0x7a7ec0, sunIntensity: 0.35, sunElevation: -0.05, sunAzimuth: -0.2,
    fogColor: 0x3e4a7a, fogDensity: 0.0048,
    hemiSky: 0x6a7ab8, hemiGround: 0x2a2840, hemiIntensity: 0.5,
    buildingTint: 0x8f9ad0, windowGlow: 1.0, streetLights: 1.0,
    windRibbon: 0xcfe0ff, exposure: 1.1, bloomStrength: 0.8, starAlpha: 0.8,
    // a gentle warm beacon in the blue: string lights and lamps over her plaza
    herGlow: 0xffc27a, herGlowIntensity: 0.55,
  },
];

const COLOR_FIELDS = [
  'skyTop', 'skyHorizon', 'skyGround', 'sunColor', 'fogColor',
  'hemiSky', 'hemiGround', 'buildingTint', 'windRibbon', 'herGlow',
];
const NUMBER_FIELDS = [
  'sunIntensity', 'sunElevation', 'sunAzimuth', 'fogDensity', 'hemiIntensity',
  'windowGlow', 'streetLights', 'exposure', 'bloomStrength', 'starAlpha',
  'herGlowIntensity',
];

// Pre-convert hex keyframe colors once; never handed out (always cloned).
const KEY_COLORS = KEYS.map((k) => {
  const c = {};
  for (const f of COLOR_FIELDS) c[f] = new Color(k[f]);
  return c;
});

/**
 * Palette at progress in [0,1] (clamped). Returns a fresh object: Colors are
 * new THREE.Color instances; numbers are plain numbers.
 */
export function paletteAt(progress) {
  const p = MathUtils.clamp(Number.isFinite(progress) ? progress : 0, 0, 1);
  let i = 0;
  while (i < KEYS.length - 2 && p > KEYS[i + 1].at) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const t = MathUtils.smoothstep(p, a.at, b.at); // monotonic in p
  const out = { progress: p };
  for (const f of COLOR_FIELDS) out[f] = KEY_COLORS[i][f].clone().lerp(KEY_COLORS[i + 1][f], t);
  for (const f of NUMBER_FIELDS) out[f] = a[f] + (b[f] - a[f]) * t;
  return out;
}

/** Unit vector toward the sun for a palette (same azimuth convention as above). */
export function sunDirection(palette, out) {
  const el = palette.sunElevation, az = palette.sunAzimuth;
  const v = out ?? { x: 0, y: 0, z: 0 };
  const x = Math.sin(az) * Math.cos(el), y = Math.sin(el), z = -Math.cos(az) * Math.cos(el);
  if (typeof v.set === 'function') return v.set(x, y, z);
  v.x = x; v.y = y; v.z = z;
  return v;
}
