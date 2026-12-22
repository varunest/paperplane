// One palette drives sky, sun, fog, ambient, building tints, window glow and
// post-processing. It depends on progress along the route only, never on time.
// Pure; safe to import in node tests.
import { CITY } from '../cities/index.js';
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
//
// Every stage keeps two families of hue at once, as a real evening does: a warm
// low band by the sun against blue above and behind. skyHorizon / fogColor are the
// sun's side; skyAnti / fogAway the opposite side; belt is the rose band there.
const KEYS = [
  {
    at: 0.0, // golden hour: gold under clear blue
    skyTop: 0x4676ae, skyHorizon: 0xffc488, skyAnti: 0xb9cbe0, skyGround: 0x6b5a4a,
    sunColor: 0xffb566, sunIntensity: 5.8, sunElevation: 0.18, sunAzimuth: -0.35,
    fogColor: 0xdcb084, fogAway: 0xa9bcd2, fogDensity: 0.0014, scatter: 0.22,
    belt: 0xe8a8a0, beltIntensity: 0.04,
    cloudSun: 0xffd9a8, cloudSunIntensity: 2.1, cloudShade: 0x74889f, cloudBelow: 0x8c7e74, cloudCover: 0.44, cirrusCover: 0.5,
    hemiSky: 0xbdd0f0, hemiGround: 0x7a5c44, hemiIntensity: 0.32, envIntensity: 0.8,
    buildingTint: 0xfffaf4, windowGlow: 0.0, streetLights: 0.0,
    windRibbon: 0xfff1c9, exposure: 1.02, bloomStrength: 0.26, bloomThreshold: 1.4, starAlpha: 0.0, moon: 0,
    // her glow on the horizon: barely there beside the golden sun
    herGlow: 0xffd9a0, herGlowIntensity: 0.07,
  },
  {
    at: 0.2, // deeper gold, longer shadows
    skyTop: 0x426fa6, skyHorizon: 0xfab66e, skyAnti: 0xb4bfdc, skyGround: 0x68564a,
    sunColor: 0xffa554, sunIntensity: 5.3, sunElevation: 0.135, sunAzimuth: -0.32,
    fogColor: 0xdaa474, fogAway: 0xa4b2cc, fogDensity: 0.0016, scatter: 0.23,
    belt: 0xe8a098, beltIntensity: 0.07,
    cloudSun: 0xffc284, cloudSunIntensity: 2.0, cloudShade: 0x687c96, cloudBelow: 0x8a7668, cloudCover: 0.46, cirrusCover: 0.54,
    hemiSky: 0xbccbee, hemiGround: 0x785a46, hemiIntensity: 0.35, envIntensity: 0.85,
    buildingTint: 0xfff8f2, windowGlow: 0.06, streetLights: 0.0,
    windRibbon: 0xffebcc, exposure: 1.04, bloomStrength: 0.24, bloomThreshold: 1.5, starAlpha: 0.0, moon: 0,
    herGlow: 0xffd298, herGlowIntensity: 0.11,
  },
  {
    at: 0.35, // the sun about to touch the rooftops: amber, a breath of rose
    skyTop: 0x40679e, skyHorizon: 0xffad64, skyAnti: 0xb0b2d2, skyGround: 0x64504a,
    sunColor: 0xff9447, sunIntensity: 4.6, sunElevation: 0.09, sunAzimuth: -0.3,
    fogColor: 0xd69e70, fogAway: 0x9ea6c6, fogDensity: 0.0018, scatter: 0.24,
    belt: 0xe69a9c, beltIntensity: 0.11,
    cloudSun: 0xffa95c, cloudSunIntensity: 1.85, cloudShade: 0x607596, cloudBelow: 0x8c7468, cloudCover: 0.48, cirrusCover: 0.58,
    hemiSky: 0xb8c4ea, hemiGround: 0x76584a, hemiIntensity: 0.4, envIntensity: 0.95,
    buildingTint: 0xfff6f0, windowGlow: 0.15, streetLights: 0.05,
    windRibbon: 0xffe2d0, exposure: 1.1, bloomStrength: 0.26, bloomThreshold: 1.4, starAlpha: 0.0, moon: 0,
    herGlow: 0xffc98e, herGlowIntensity: 0.16,
  },
  {
    at: 0.5, // sunset: ember low down, clouds alight, blue holding above
    skyTop: 0x3c5c90, skyHorizon: 0xff9a56, skyAnti: 0x9c9fc6, skyGround: 0x584a4c,
    sunColor: 0xff7c3c, sunIntensity: 3.2, sunElevation: 0.05, sunAzimuth: -0.28,
    fogColor: 0xc08e70, fogAway: 0x8a94ba, fogDensity: 0.0021, scatter: 0.22,
    belt: 0xdc9096, beltIntensity: 0.13,
    cloudSun: 0xff8e48, cloudSunIntensity: 1.5, cloudShade: 0x4e648a, cloudBelow: 0x74605e, cloudCover: 0.5, cirrusCover: 0.6,
    hemiSky: 0xacbce8, hemiGround: 0x685052, hemiIntensity: 0.46, envIntensity: 1.1,
    buildingTint: 0xfcf4f2, windowGlow: 0.3, streetLights: 0.2,
    windRibbon: 0xf6e2de, exposure: 1.2, bloomStrength: 0.3, bloomThreshold: 1.25, starAlpha: 0.02, moon: 0,
    herGlow: 0xffc488, herGlowIntensity: 0.22,
  },
  {
    at: 0.7, // dusk: an ember line under a deep blue sky
    skyTop: 0x2c4a80, skyHorizon: 0xf2924e, skyAnti: 0x7485b2, skyGround: 0x3e3c4c,
    sunColor: 0xf0764a, sunIntensity: 1.3, sunElevation: 0.015, sunAzimuth: -0.25,
    fogColor: 0x9c8078, fogAway: 0x62749e, fogDensity: 0.0023, scatter: 0.15,
    belt: 0xb87c92, beltIntensity: 0.1,
    cloudSun: 0xf47a46, cloudSunIntensity: 0.9, cloudShade: 0x364a70, cloudBelow: 0x504a58, cloudCover: 0.48, cirrusCover: 0.56,
    hemiSky: 0x9cb2e2, hemiGround: 0x504a56, hemiIntensity: 0.55, envIntensity: 1.35,
    buildingTint: 0xf6f3f8, windowGlow: 0.55, streetLights: 0.55,
    windRibbon: 0xe6e0f6, exposure: 1.4, bloomStrength: 0.34, bloomThreshold: 1.1, starAlpha: 0.15, moon: 0.05,
    herGlow: 0xffbf82, herGlowIntensity: 0.3,
  },
  {
    at: 0.85, // the last ember goes out
    skyTop: 0x203a68, skyHorizon: 0xd09068, skyAnti: 0x4c669a, skyGround: 0x2c3246,
    sunColor: 0xb890a8, sunIntensity: 0.7, sunElevation: -0.02, sunAzimuth: -0.22,
    fogColor: 0x62697e, fogAway: 0x40567c, fogDensity: 0.0025, scatter: 0.05,
    belt: 0x7a6c98, beltIntensity: 0.05,
    cloudSun: 0xc0684c, cloudSunIntensity: 0.35, cloudShade: 0x2e4678, cloudBelow: 0x3e4664, cloudCover: 0.44, cirrusCover: 0.48,
    hemiSky: 0x86a0dc, hemiGround: 0x46424e, hemiIntensity: 0.65, envIntensity: 1.6,
    buildingTint: 0xeef0f8, windowGlow: 0.8, streetLights: 0.85,
    windRibbon: 0xdce2fa, exposure: 1.52, bloomStrength: 0.36, bloomThreshold: 1.0, starAlpha: 0.5, moon: 0.5,
    herGlow: 0xffc07e, herGlowIntensity: 0.43,
  },
  {
    at: 1.0, // blue hour: ozone blue, a pale line where the sun went, lamps in the streets
    skyTop: 0x182b54, skyHorizon: 0x9c9eaa, skyAnti: 0x3c547e, skyGround: 0x222a40,
    sunColor: 0x8ea6e4, sunIntensity: 0.55, sunElevation: -0.05, sunAzimuth: -0.2,
    fogColor: 0x4a5e7c, fogAway: 0x384c70, fogDensity: 0.0026, scatter: 0.02,
    belt: 0x4a5a94, beltIntensity: 0.02,
    cloudSun: 0x5a6896, cloudSunIntensity: 0.2, cloudShade: 0x22334e, cloudBelow: 0x2c3a5c, cloudCover: 0.38, cirrusCover: 0.4,
    hemiSky: 0x8298c8, hemiGround: 0x40404e, hemiIntensity: 0.75, envIntensity: 1.85,
    buildingTint: 0xe8ecf8, windowGlow: 1.0, streetLights: 1.0,
    windRibbon: 0xd4e2ff, exposure: 1.75, bloomStrength: 0.38, bloomThreshold: 0.95, starAlpha: 0.85, moon: 1,
    // a gentle warm beacon in the blue: string lights and lamps over her plaza
    herGlow: 0xffc27a, herGlowIntensity: 0.55,
  },
];

const COLOR_FIELDS = [
  'skyTop', 'skyHorizon', 'skyAnti', 'skyGround', 'sunColor', 'fogColor', 'fogAway', 'belt',
  'cloudSun', 'cloudShade', 'cloudBelow',
  'hemiSky', 'hemiGround', 'buildingTint', 'windRibbon', 'herGlow',
];
const NUMBER_FIELDS = [
  'sunIntensity', 'sunElevation', 'sunAzimuth', 'fogDensity', 'hemiIntensity', 'envIntensity',
  'windowGlow', 'streetLights', 'exposure', 'bloomStrength', 'starAlpha',
  'herGlowIntensity', 'scatter', 'beltIntensity', 'cloudSunIntensity', 'cloudCover', 'cirrusCover',
  'bloomThreshold', 'moon',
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
  const t = MathUtils.clamp((p - a.at) / (b.at - a.at), 0, 1); // linear: an easing per key would make the evening move in steps
  const out = { progress: p };
  for (const f of COLOR_FIELDS) out[f] = KEY_COLORS[i][f].clone().lerp(KEY_COLORS[i + 1][f], t);
  for (const f of NUMBER_FIELDS) out[f] = a[f] + (b[f] - a[f]) * t;
  CITY.palette?.(out, p); // the city's own air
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
