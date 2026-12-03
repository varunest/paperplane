// Shared ambient breeze: the one "air" that the plane feels and the city shows
// (flags, laundry, awnings, trees, smoke, petals). Pure; safe in node tests.
// OWNER: the flight agent (G-Flight).
//
//   breezeAt(x, z, t, out?) => { dir: Vector3 (unit, horizontal), strength: 0..1, gust: 0..1 }
//   BREEZE_GLSL: a GLSL port, `vec4 breezeAt(vec2 xz, float t)` => (dir.x, dir.z, strength, gust)
//
// The air drifts broadly along the route (toward -Z, a touch to the right), with
// slow, gentle turbulence in its direction and strength. Gusts are soft waves that
// travel downwind at BREEZE.gustSpeed: a gust seen up the street arrives here
// (distance / gustSpeed) seconds later, so the city can show it coming. Everything
// is a sum of slow sines (no tables), so the GLSL port matches the CPU exactly.
import { Vector3 } from 'three';

export const BREEZE = Object.freeze({
  baseAngle: 0.22,  // rad from -Z toward +X: the prevailing downwind direction
  gustSpeed: 6.5,   // m/s, gust fronts travel downwind
  gustLength: 150,  // m between the main gust fronts (about one every 23 s at a point)
});

const B = BREEZE.baseAngle, SB = Math.sin(B), CB = Math.cos(B);
const C = BREEZE.gustSpeed;
const K1 = (2 * Math.PI) / BREEZE.gustLength;
const K2 = (2 * Math.PI) / 235;

/**
 * Ambient breeze at a world position and time (seconds).
 * Deterministic for (x, z, t). Cheap: callable per prop instance per frame.
 * Pass `out` to avoid allocation.
 */
export function breezeAt(x, z, t, out = { dir: new Vector3(), strength: 0, gust: 0 }) {
  if (!Number.isFinite(x)) x = 0;
  if (!Number.isFinite(z)) z = 0;
  if (!Number.isFinite(t)) t = 0;
  // gentle turbulence: slow, large-scale wander of direction and strength
  const n1 = Math.sin(x * 0.011 + t * 0.13 + 1.7 * Math.sin(z * 0.007 - t * 0.05));
  const n2 = Math.sin(z * 0.013 - t * 0.17 + 1.3 * Math.sin(x * 0.009 + t * 0.07));
  const ang = B + 0.22 * n1 + 0.12 * n2;
  out.dir.set(Math.sin(ang), 0, -Math.cos(ang));

  // gust fronts: functions of (downwind distance - c t) and across only, so they travel
  const along = x * SB - z * CB;
  const across = x * CB + z * SB;
  const w = along - C * t;
  const f1 = 0.5 + 0.5 * Math.sin(w * K1 + 0.9 * Math.sin(across * 0.012 + w * 0.0011));
  const f2 = 0.5 + 0.5 * Math.sin(w * K2 + 1.7 + 0.7 * Math.sin(across * 0.017 - w * 0.0007));
  const a = f1 ** 6, b = 0.85 * f2 ** 8;
  const env = 0.6 + 0.4 * Math.sin(across * 0.0045 + w * 0.0023);
  const gust = env * (1 - (1 - a) * (1 - b));
  out.gust = Math.min(1, Math.max(0, gust));
  out.strength = Math.min(1, Math.max(0, 0.34 + 0.1 * n2 + 0.08 * n1 + 0.42 * out.gust));
  return out;
}

/**
 * GLSL port of breezeAt. Paste into a shader (vertex or fragment) and call
 * `breezeAt(worldPos.xz, uTime)` => vec4(dir.x, dir.z, strength, gust).
 */
export const BREEZE_GLSL = /* glsl */`
vec4 breezeAt(vec2 xz, float t) {
  float x = xz.x, z = xz.y;
  float n1 = sin(x * 0.011 + t * 0.13 + 1.7 * sin(z * 0.007 - t * 0.05));
  float n2 = sin(z * 0.013 - t * 0.17 + 1.3 * sin(x * 0.009 + t * 0.07));
  float ang = ${B.toFixed(6)} + 0.22 * n1 + 0.12 * n2;
  float along = x * ${SB.toFixed(6)} - z * ${CB.toFixed(6)};
  float across = x * ${CB.toFixed(6)} + z * ${SB.toFixed(6)};
  float w = along - ${C.toFixed(4)} * t;
  float f1 = 0.5 + 0.5 * sin(w * ${K1.toFixed(6)} + 0.9 * sin(across * 0.012 + w * 0.0011));
  float f2 = 0.5 + 0.5 * sin(w * ${K2.toFixed(6)} + 1.7 + 0.7 * sin(across * 0.017 - w * 0.0007));
  float a = pow(max(f1, 0.0), 6.0), b = 0.85 * pow(max(f2, 0.0), 8.0); // no pow of a negative base
  float env = 0.6 + 0.4 * sin(across * 0.0045 + w * 0.0023);
  float gust = clamp(env * (1.0 - (1.0 - a) * (1.0 - b)), 0.0, 1.0);
  float strength = clamp(0.34 + 0.1 * n2 + 0.08 * n1 + 0.42 * gust, 0.0, 1.0);
  return vec4(sin(ang), -cos(ang), strength, gust);
}
`;
