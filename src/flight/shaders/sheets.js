// GLSL for the solid things in the wind: leaves and paper scraps, and the pennants on
// the crosswind walls. Both patch a MeshStandardMaterial, so sun, shadow, sky light and
// fog are the scene's own; normals come from the bent surface itself.
import { AIR_PATH_GLSL } from './air.js';
import { BREEZE_GLSL } from '../../core/breeze.js';
import { translucency } from '../../world/shaders/wind.js';

// ---------------------------------------------------------------- leaves
const LEAF_HEAD = AIR_PATH_GLSL + /* glsl */`
attribute float aHead; attribute vec4 aRnd; attribute vec4 aTint; // rgb, w: 1 = a scrap of paper
varying vec2 vLf; varying vec4 vLfTint;
// the sheet: q.x across -1..1, q.y from the stem (0) to the tip (1). Length 1.
vec3 leafShape(vec2 q, float paper, vec4 s) {
  float v = clamp((q.y - 0.17) / 0.83, 0.0, 1.0);
  float w = q.y < 0.165 ? 0.012 : (0.25 + 0.1 * s.z) * sin(3.1416 * pow(v, 0.66)) * (1.0 - 0.25 * v) + 0.006;
  w = mix(w, 0.27 + 0.05 * sin(q.y * 11.0 + s.x * 20.0), paper);
  float x = q.x * w, c = q.y - 0.55;
  // folded along the midrib, curled along its length, twisted a little: dry leaves are never flat
  float leafY = 0.42 * abs(x) * (1.0 - 0.4 * s.y) + (0.35 + 0.6 * s.y) * c * c + 0.35 * (s.z - 0.5) * x * c * 4.0;
  float paperY = 0.9 * (s.y - 0.25) * (x * 0.8 + c) * (x * 0.8 + c) + 0.03 * sin(q.y * 7.0 + s.z * 9.0);
  return vec3(x + 0.12 * (s.x - 0.5) * c * c * 4.0, mix(leafY, paperY, paper), c);
}
mat3 lfRotX(float a) { float c = cos(a), s = sin(a); return mat3(1.0, 0.0, 0.0, 0.0, c, s, 0.0, -s, c); }
mat3 lfRotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }
mat3 lfRotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0.0, -s, c, 0.0, 0.0, 0.0, 1.0); }
`;

const LEAF_BODY = /* glsl */`
vec3 objectNormal = vec3(0.0, 1.0, 0.0);
vec3 lfP = vec3(0.0, -1.0e4, 0.0);
vLf = position.xy; vLfTint = aTint;
{
  Air A = airPath(aHead, aRnd, 1.0);
  float dist = distance(A.p, cameraPosition);
  if (dist < 260.0 && A.life > 0.0) {
    float h1 = airHash(aRnd.x * 7.0), h2 = airHash(aRnd.y * 11.0), h3 = airHash(aRnd.z * 5.0);
    float t = uTime * (0.8 + 0.5 * h1), ph = h2 * 6.2832;
    float yaw = h3 * 6.2832 + uTime * (h1 - 0.5) * 0.7;
    mat3 M;
    if (h2 < 0.62 || A.kind > 2.5) {
      // the falling-leaf glide: it swings from side to side, tilting into each swing,
      // slowest and flattest in the middle, dipping at the ends
      float sw = sin(t * 2.1 + ph), cw = cos(t * 2.1 + ph);
      vec3 side = vec3(cos(yaw), 0.0, -sin(yaw));
      float amp = A.kind > 2.5 ? 0.75 : 0.35;
      A.p += side * sw * amp + vec3(0.0, sw * sw * amp * 0.45, 0.0);
      M = lfRotY(yaw) * lfRotZ(cw * 0.35 + sw * 0.75) * lfRotX(0.3 * sin(t * 1.3 + ph * 2.0));
    } else {
      // autorotation about its long axis: quick over the top, hanging as it meets the air flat
      float a = t * 2.6 + ph;
      a += 0.32 * sin(a * 2.0) + 0.5 * sin(a);
      M = lfRotY(yaw) * lfRotX(0.35 * sin(t * 0.9 + ph)) * lfRotZ(a);
    }
    // life size nearby; the far ones are drawn larger so a stream still shows its leaves
    float size = (aTint.w > 0.5 ? 0.15 : 0.13 + 0.09 * h3) * (1.0 + min(dist * 0.016, 1.6));
    size *= smoothstep(0.0, 0.3, A.life) * (1.0 - smoothstep(225.0, 260.0, dist)) * smoothstep(0.6, 1.6, dist);
    vec3 s0 = leafShape(position.xy, aTint.w, aRnd);
    vec3 sx = leafShape(position.xy + vec2(0.05, 0.0), aTint.w, aRnd) - s0;
    vec3 sy = leafShape(position.xy + vec2(0.0, 0.03), aTint.w, aRnd) - s0;
    vec3 n = cross(sx, sy); // agrees with the winding, so the lit side is the right one
    objectNormal = M * (dot(n, n) > 1e-12 ? normalize(n) : vec3(0.0, 1.0, 0.0));
    lfP = A.p + M * s0 * size;
  }
}`;

// vFogView is computed from \`position\` in the fog chunk; ours are already world positions
const WORLD_FOG = /* glsl */`
#include <fog_vertex>
#ifdef USE_FOG
  vFogView = vec4(transformed - cameraPosition, transformed.y);
#endif`;

const LEAF_COLOR = /* glsl */`
#include <color_fragment>
{
  float mx = abs(vLf.x), my = vLf.y, wide = fwidth(my * 8.0) + fwidth(mx * 3.0);
  float fine = 1.0 - smoothstep(0.35, 1.1, wide);
  vec3 c = vLfTint.rgb;
  if (vLfTint.w < 0.5) {
    c *= 1.0 - 0.3 * smoothstep(0.55, 1.0, mx) - 0.16 * smoothstep(0.75, 1.0, my);  // dry, darker margins
    float side = abs(fract((my - mx * 0.22) * 7.0) - 0.5) * 2.0;
    float vein = max(1.0 - smoothstep(0.03, 0.12, mx), 0.55 * (1.0 - smoothstep(0.06, 0.24, side)) * step(0.17, my));
    c = mix(c, c * 1.35 + vec3(0.03, 0.025, 0.008), vein * fine);
    c = mix(c, vec3(0.13, 0.075, 0.035), 1.0 - smoothstep(0.14, 0.18, my));         // the stem
  } else {
    // a torn scrap with a few lines of somebody's handwriting
    float row = abs(fract(my * 6.0) - 0.5) * 2.0;
    float ink = (1.0 - smoothstep(0.12, 0.3, row)) * smoothstep(0.86, 0.7, mx) * step(0.3, fract(sin(floor(my * 6.0) * 12.9 + floor(vLf.x * 7.0) * 78.2) * 437.5));
    c = mix(c, c * vec3(0.45, 0.47, 0.6), ink * fine * 0.6);
  }
  diffuseColor.rgb = c;
}`;

export function patchLeaves(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${LEAF_HEAD}`)
      .replace('#include <beginnormal_vertex>', LEAF_BODY)
      .replace('#include <begin_vertex>', 'vec3 transformed = lfP;')
      .replace('#include <fog_vertex>', WORLD_FOG);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vLf; varying vec4 vLfTint;')
      .replace('#include <color_fragment>', LEAF_COLOR)
      // light through a leaf is yellower and more saturated than light off it
      .replace('#include <lights_fragment_begin>', translucency('(vLfTint.w > 0.5 ? diffuseColor.rgb * 0.5 : diffuseColor.rgb * vec3(1.5, 1.25, 0.55))'));
  };
  mat.customProgramCacheKey = () => 'pp-wind-leaf-1';
}

// ---------------------------------------------------------------- flags
// position: x 0 (hoist) .. FLAG_L, y 0 (top) .. -FLAG_H. The free end flies on the breeze:
// travelling folds that grow toward the fly end, slanted, with a sag that a gust lifts out.
export const FLAG_L = 1.9, FLAG_H = 0.95;
const FLAG_HEAD = BREEZE_GLSL + /* glsl */`
uniform float uTime;
attribute vec2 aFlag; // seed, colour
varying vec2 vFl; varying float vFlHue;
vec3 flagShape(vec2 p, vec3 down, float wind, float ph) {
  float x = p.x / ${FLAG_L.toFixed(2)}, y = -p.y / ${FLAG_H.toFixed(2)};
  float taper = 1.0 - 0.32 * x;                       // a burgee: narrowing to the fly
  vec3 q = vec3(p.x, (p.y + ${(FLAG_H / 2).toFixed(3)}) * taper - ${(FLAG_H / 2).toFixed(3)}, 0.0);
  float s = p.x * 3.1 - ph + 0.9 * y * x;
  float amp = x * (0.62 - 0.2 * x) * (0.34 + 0.12 * wind);
  float w1 = sin(s), w2 = sin(s * 1.83 + 1.3 + y * 1.1);
  q.z += amp * (w1 * 0.62 + w2 * 0.24) + 0.02 * x * sin(p.x * 13.0 - ph * 2.3 + y * 5.0);
  q.x -= amp * (0.32 + 0.12 * cos(s * 2.0));           // folds use up length
  q += down * x * x * mix(0.62, 0.16, wind) * (1.0 + 0.12 * sin(ph * 0.37));
  return q;
}
`;
const FLAG_BODY = /* glsl */`
vec3 flOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
vec4 flBr = breezeAt(flOrigin.xz, uTime);
float flWind = clamp(0.35 + 0.9 * flBr.z, 0.0, 1.0);
vec3 flDown = -vec3(instanceMatrix[0].y, instanceMatrix[1].y, instanceMatrix[2].y); // world down, seen from the flag
float flPh = uTime * 5.2 + aFlag.x * 40.0 + 1.6 * flBr.w;
vec3 flP = flagShape(position.xy, flDown, flWind, flPh);
vec3 flX = flagShape(position.xy + vec2(0.03, 0.0), flDown, flWind, flPh) - flP;
vec3 flY = flagShape(position.xy + vec2(0.0, 0.03), flDown, flWind, flPh) - flP;
vec3 objectNormal = normalize(cross(flX, flY));
vFl = uv; vFlHue = aFlag.y;`;
const FLAG_COLOR = /* glsl */`
#include <color_fragment>
{
  // sun-bleached bunting: faded red, indigo or ochre with a cream band, hemmed edges
  vec3 dye = vFlHue < 0.34 ? vec3(0.42, 0.075, 0.05) : (vFlHue < 0.67 ? vec3(0.07, 0.13, 0.27) : vec3(0.52, 0.3, 0.07));
  vec3 cream = vec3(0.68, 0.61, 0.48);
  float aa = max(fwidth(vFl.y), 0.004);
  float band = 1.0 - smoothstep(0.13 - aa, 0.13 + aa, abs(vFl.y - 0.5));
  vec3 c = mix(dye, cream, band);
  vec2 e = min(vFl, 1.0 - vFl) * vec2(${FLAG_L.toFixed(2)}, ${FLAG_H.toFixed(2)});
  float d = min(e.x, e.y);
  c *= 1.0 - 0.22 * (1.0 - smoothstep(0.02, 0.03 + aa * 2.0, d));
  c = mix(c, vec3(dot(c, vec3(0.3, 0.6, 0.1))) * 1.25, 0.18 * vFl.x);                 // the fly end fades first
  diffuseColor.rgb = c;
}`;

export function patchFlags(mat, uniforms) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${FLAG_HEAD}`)
      .replace('#include <beginnormal_vertex>', FLAG_BODY)
      .replace('#include <begin_vertex>', 'vec3 transformed = flP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vFl; varying float vFlHue;')
      .replace('#include <color_fragment>', FLAG_COLOR)
      .replace('#include <lights_fragment_begin>', translucency('diffuseColor.rgb * vec3(1.1, 0.95, 0.8)'));
  };
  mat.customProgramCacheKey = () => 'pp-wind-flag-1';
}
