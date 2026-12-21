// GLSL shared by the thin things the wind carries: leaves and flags (flight/windVisuals.js),
// blossom petals and chimney smoke (world/materials.js).

/**
 * Light shining through a thin sheet (leaf, petal, cloth), added right after three's
 * direct lighting in a MeshStandardMaterial fragment shader. The sun is the last light
 * three evaluates, so `directLight` still holds its colour with the shadow applied.
 * `tint`: GLSL vec3 expression, what the sheet lets through (its own colour, richer).
 */
export const translucency = (tint) => /* glsl */`
#include <lights_fragment_begin>
#if NUM_DIR_LIGHTS > 0
{
  float back = saturate(dot(-normal, directLight.direction));
  float toSun = saturate(dot(-normalize(vViewPosition), directLight.direction));
  // wrapped a little: a thin sheet glows even when the sun only grazes it
  reflectedLight.directDiffuse += directLight.color * ${tint} * (0.75 * back + 0.25) * (0.35 + 0.65 * toSun * toSun) * RECIPROCAL_PI;
}
#endif`;

// ---------------------------------------------------------------- blossom petals
// A cupped petal with a notched tip. position.xy: across -1..1, base 0 .. tip 1.
export const PETAL_VERTEX = /* glsl */`
varying vec2 vPetal; varying float vPetalSeed;
vec3 ppPetal(vec2 q, float s) {
  float v = q.y;
  float w = 0.042 * pow(max(sin(3.1416 * pow(v * 0.93 + 0.02, 0.62)), 0.0), 0.8) + 0.004;
  float x = q.x * w;
  float notch = (1.0 - abs(q.x)) * smoothstep(0.75, 1.0, v) * 0.012;
  float cup = x * x * (9.0 + 5.0 * s) + (v - 0.45) * (v - 0.45) * 0.05 + 0.006 * sin(v * 5.0 + q.x * 2.0 + s * 9.0);
  return vec3(x, cup, (v - 0.5) * 0.085 - notch);
}`;

// ---------------------------------------------------------------- chimney smoke
// Wisps: each puff is one patch of the shared noise that turns and opens as it ages.
export const SMOKE_FRAGMENT = /* glsl */`
float sr = dot(vSUv, vSUv);
if (sr > 1.0 || vFade < 0.004) discard;
float ca = cos(vSmoke.x), sa = sin(vSmoke.x);
vec2 sq = mat2(ca, sa, -sa, ca) * vSUv;
float age = vSmoke.y;
float n1 = texture2D(uSmokeNoise, sq * (0.16 + 0.05 * age) + vSmoke.zw).r;
// the fine curls are dragged along by the large ones, and slide over them with time
float n2 = texture2D(uSmokeNoise, sq.yx * 0.42 + vSmoke.wz * 1.7 + vec2(n1, -n1) * 0.32 + vec2(0.0, age * 0.22)).r;
float edge = 1.0 - sr;
float dens = edge * edge * smoothstep(0.34 + 0.12 * age, 0.86, n1 * 0.55 + n2 * 0.62);
// thin smoke lets the low sun through: bright edges, a greyer heart
vec3 smokeCol = diffuse * mix(1.0, 0.72, dens);
#ifdef USE_FOG
{
  float m = max(dot(normalize(vFogView.xyz), fogSunDir), 0.0);
  smokeCol += fogSunColor * (0.35 + 2.2 * m * m * m) * (1.0 - 0.6 * dens);
}
#endif
vec4 diffuseColor = vec4(smokeCol, opacity * dens * vFade);`;
