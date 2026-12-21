// The river, the pond and the fountains' basins. Real water is a dark, clear,
// slightly green body under a mirror: nearly all of its look is what it
// reflects. So: slopes from two drifting layers of the shared noise (their
// mipmaps calm them with distance, and the lost slope turns into roughness, so
// the glitter spreads into a soft path instead of shimmering), the sky from the
// environment map, and the banks (trees, the skyline with its lit windows) met
// analytically by the mirrored ray, which draws them out into trembling streaks.
import { noiseTexture } from '../../core/noiseTex.js';
import { BREEZE } from '../../core/breeze.js';
import { RIVER } from '../districts.js';

const f = (x) => Number(x).toFixed(4);

const PARS = /* glsl */`
uniform sampler2D tNoise;
uniform float uGlow;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec3 vWPosW;
vec3 wN = vec3(0.0, 1.0, 0.0);
float wFoam = 0.0, wRough = 0.05;
vec4 wHash(vec2 p) {
  vec4 q = fract(vec4(p.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
`;

const surface = () => /* glsl */`
bool wRiver = vWPosW.y < -0.3;
{
  vec2 p = vWPosW.xz;
  vec2 wd = vec2(${f(Math.sin(BREEZE.baseAngle))}, ${f(-Math.cos(BREEZE.baseAngle))}); // downwind
  float fp = max(length(dFdx(p)), length(dFdy(p)));
  // how hard the air presses here: cat's paws wander over the open river
  vec4 br = ppBreeze(p);
  float gust = br.z * (0.4 + 0.9 * br.w);
  float paw = texture2D(tNoise, p * 0.011 - wd * uTime * 0.012).r;
  float amp = wRiver ? 0.05 + 0.2 * gust * smoothstep(0.34, 0.66, paw) : 0.05 + 0.07 * gust;
  // slopes: long ripples across the wind, and finer ones running over them
  vec2 q = vec2(dot(p, wd), dot(p, vec2(-wd.y, wd.x)));
  vec2 a = q * vec2(0.115, 0.05) - vec2(uTime * 0.05, 0.0);
  vec2 b = mat2(0.86, 0.5, -0.5, 0.86) * q * vec2(0.42, 0.24) - vec2(uTime * 0.13, uTime * 0.03);
  vec4 na = texture2D(tNoise, a), nb = texture2D(tNoise, b);
  vec2 s = (vec2(na.r, na.g) - 0.5) * 1.1 + (vec2(nb.r, nb.g) - 0.5) * 1.5;
  s *= amp * 2.2;
  s = wd * s.x + vec2(-wd.y, wd.x) * s.y * 0.6;
  wN = normalize(vec3(-s.x, 1.0, -s.y));
  wRough = 0.045 + (wRiver ? 0.17 : 0.07) * smoothstep(0.02, 0.5, fp) * (0.4 + 3.0 * amp);
  // a little scum and foam where it laps the quay
  if (wRiver) {
    float edge = ${f(RIVER.halfWidth)} - abs(p.y - ${f(RIVER.z)});
    float lap = edge - 0.12 - 0.2 * nb.r - 0.05 * sin(uTime * 0.7 + p.x * 0.4);
    wFoam = (1.0 - smoothstep(0.0, 0.3, lap)) * smoothstep(0.4, 0.62, nb.g * 0.6 + na.r * 0.4) * 0.4;
    diffuseColor.rgb *= 0.75 + 0.5 * na.r;
    diffuseColor.rgb *= mix(0.55, 1.0, smoothstep(0.0, 2.5, edge)); // the wall's shade
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.33, 0.29), wFoam);
  }
}
`;

const reflect = () => /* glsl */`
{
  vec3 Vd = normalize(vWPosW - cameraPosition);
  vec3 R = reflect(Vd, wN);
  R.y = abs(R.y) + 1e-3;
  float nv = clamp(dot(-Vd, wN), 0.0, 1.0);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  float flatR = max(length(R.xz), 1e-3);
  vec3 seen = vec3(0.0);
  float hit = 0.0;
  if (wRiver) {
    // the mirrored ray against two upright planes along the river: the near trees and, far behind, the town
    float side = sign(R.z), rz = max(abs(R.z), 1e-3);
    float tT = (${f(RIVER.halfWidth + 12)} - (vWPosW.z - ${f(RIVER.z)}) * side) / rz;
    float xT = vWPosW.x + R.x * tT, yT = R.y * tT;
    float tn = texture2D(tNoise, vec2(xT * 0.019, side * 0.3)).r;
    float crown = 1.6 + 7.5 * smoothstep(0.4, 0.62, tn);
    float tree = (1.0 - smoothstep(crown * 0.7, crown * 1.15, yT)) * (1.0 - smoothstep(160.0, 420.0, tT)) * 0.86;
    float tH = tT + 85.0 / rz;
    float xH = vWPosW.x + R.x * tH, yH = R.y * tH;
    vec4 lot = wHash(vec2(floor(xH / 19.0), side + 2.0));
    float top = 16.0 + 26.0 * lot.x;
    float town = (1.0 - smoothstep(top - 3.0, top + 3.0, yH)) * (1.0 - smoothstep(350.0, 700.0, tH));
    vec2 w = vec2(xH / 3.4, yH / 3.4);
    vec4 id = wHash(floor(w) + side * 9.0);
    vec2 wf = abs(fract(w) - 0.5);
    float pane = (1.0 - smoothstep(0.1, 0.42, wf.x)) * (1.0 - smoothstep(0.12, 0.5, wf.y));
    float lit = step(id.x, 0.03 + 0.5 * uGlow) * pane;
    vec3 wall = (uSky * 0.55 + uSkyTop * 0.35) * (0.3 + 0.25 * lot.y);
    vec3 warm = vec3(1.0, 0.6, 0.28) * (0.6 + 1.4 * id.y) * uGlow * 1.6;
    float haze = 1.0 - exp(-tH * 0.0028);
    vec3 far_ = mix(wall + warm * lit, uSky, haze * 0.8);
    vec3 green = (uSky * 0.07 + uSkyTop * 0.13) * vec3(0.62, 0.86, 0.55);
    // under the trees' shadow, the quay's own pale foot
    seen = mix(far_, green, tree);
    hit = max(tree, town);
  } else {
    // pond and basin: a dark ring of trees round an open sky
    vec3 at = vWPosW + R * (15.0 / flatR);
    float crown = 1.0 + 8.0 * smoothstep(0.36, 0.6, texture2D(tNoise, at.xz * 0.017).r);
    hit = (1.0 - smoothstep(crown * 0.6, crown * 1.2, at.y)) * 0.85;
    seen = (uSky * 0.05 + uSkyTop * 0.13) * vec3(0.6, 0.9, 0.62);
  }
  reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, seen * F, hit * 0.94);
  // ripples show the eye more of the sky than a flat mirror would, looking down
  reflectedLight.indirectSpecular *= (1.0 + 1.1 * nv) * (1.0 - 0.7 * wFoam);
}
`;

/** Dresses the water material. breezeGLSL: materials.js's sampler of the breeze grid (ppBreeze, uTime). */
export function installWater(sh, U, breezeGLSL) {
  Object.assign(sh.uniforms, {
    tNoise: { value: noiseTexture() }, uTime: U.uTime, uGlow: U.uGlow, uSky: U.uSky, uSkyTop: U.uSkyTop,
    uBreeze: U.uBreeze, uBreezeO: U.uBreezeO,
  });
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vWPosW;')
    .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>\n${breezeGLSL}${PARS}`)
    .replace('#include <color_fragment>', `#include <color_fragment>\n${surface()}`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(wRough, 0.8, wFoam);')
    .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);')
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${reflect()}`);
}
