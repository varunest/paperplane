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
//
// Colour lives in the light and the air, not in the materials: buildingTint stays
// close to white, the sun is warm and strong, and the sky fill (the IBL bake of
// this sky, scaled by envIntensity, plus a little hemisphere light) is cool.
const KEYS = [
  {
    at: 0.0, // golden hour
    skyTop: 0x4a7fc0, skyHorizon: 0xffdcae, skyGround: 0x6b5a4a,
    sunColor: 0xffb469, sunIntensity: 5.6, sunElevation: 0.18, sunAzimuth: -0.35,
    fogColor: 0xe8c9a6, fogDensity: 0.0017,
    hemiSky: 0xc4d2ee, hemiGround: 0x7a5c44, hemiIntensity: 0.35, envIntensity: 0.85,
    buildingTint: 0xfff8f0, windowGlow: 0.0, streetLights: 0.0,
    windRibbon: 0xfff1c9, exposure: 1.0, bloomStrength: 0.3, starAlpha: 0.0,
    // her glow on the horizon: barely there beside the golden sun
    herGlow: 0xffd9a0, herGlowIntensity: 0.07,
  },
  {
    at: 0.35, // the sun about to touch the rooftops: amber into rose
    skyTop: 0x4f74b4, skyHorizon: 0xffb98c, skyGround: 0x64504a,
    sunColor: 0xff8f4e, sunIntensity: 4.4, sunElevation: 0.09, sunAzimuth: -0.3,
    fogColor: 0xdcab92, fogDensity: 0.0021,
    hemiSky: 0xc0c4e6, hemiGround: 0x76584e, hemiIntensity: 0.4, envIntensity: 0.9,
    buildingTint: 0xfff4ee, windowGlow: 0.15, streetLights: 0.05,
    windRibbon: 0xffe2d0, exposure: 1.05, bloomStrength: 0.38, starAlpha: 0.0,
    herGlow: 0xffc98e, herGlowIntensity: 0.16,
  },
  {
    at: 0.7, // dusk: an ember line under a deep blue sky
    skyTop: 0x2e467e, skyHorizon: 0xe59c84, skyGround: 0x3e3a4c,
    sunColor: 0xe8785a, sunIntensity: 1.3, sunElevation: 0.02, sunAzimuth: -0.25,
    fogColor: 0x8d88a4, fogDensity: 0.0025,
    hemiSky: 0x9fb0dc, hemiGround: 0x4e4552, hemiIntensity: 0.42, envIntensity: 1.0,
    buildingTint: 0xf4f0f8, windowGlow: 0.55, streetLights: 0.5,
    windRibbon: 0xe6e0f6, exposure: 1.2, bloomStrength: 0.5, starAlpha: 0.2,
    herGlow: 0xffbf82, herGlowIntensity: 0.3,
  },
  {
    at: 1.0, // blue hour
    skyTop: 0x13234f, skyHorizon: 0x6482b8, skyGround: 0x20263a,
    sunColor: 0x8a9ad8, sunIntensity: 0.4, sunElevation: -0.05, sunAzimuth: -0.2,
    fogColor: 0x3d5480, fogDensity: 0.0029,
    hemiSky: 0x7088c4, hemiGround: 0x3a3440, hemiIntensity: 0.45, envIntensity: 1.1,
    buildingTint: 0xe8ecf8, windowGlow: 1.0, streetLights: 1.0,
    windRibbon: 0xd4e2ff, exposure: 1.35, bloomStrength: 0.6, starAlpha: 0.8,
    // a gentle warm beacon in the blue: string lights and lamps over her plaza
    herGlow: 0xffc27a, herGlowIntensity: 0.55,
  },
];

const COLOR_FIELDS = [
  'skyTop', 'skyHorizon', 'skyGround', 'sunColor', 'fogColor',
  'hemiSky', 'hemiGround', 'buildingTint', 'windRibbon', 'herGlow',
];
const NUMBER_FIELDS = [
  'sunIntensity', 'sunElevation', 'sunAzimuth', 'fogDensity', 'hemiIntensity', 'envIntensity',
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
