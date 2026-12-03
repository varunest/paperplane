// Soft procedural cloud billboards (one instanced draw). Each instance wraps
// around the camera on a large tile so the sky never runs out of clouds, and
// fades out near the tile edge so wrapping is invisible.
import { HASH_GLSL, NOISE_GLSL, SCATTER_GLSL } from './common.js';

export const cloudVertex = /* glsl */`
attribute vec3 aBase;   // x, altitude, z
attribute vec3 aShape;  // width, height, seed
uniform vec3 uCam;
uniform float uHalf;
uniform float uTime;
uniform vec3 uSunDir;
varying vec2 vUv;
varying vec2 vSunUv;
varying float vSeed;
varying float vFade;
varying vec3 vViewDir;

float wrapA(float v, float c, float h) { return c + mod(v - c + h, 2.0 * h) - h; }

void main() {
  vec3 c = aBase;
  c.x = wrapA(aBase.x + uTime * 1.2, uCam.x, uHalf);  // a very slow drift
  c.z = wrapA(aBase.z, uCam.z, uHalf);

  vec3 toCam = normalize(uCam - c);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 up = cross(toCam, right);

  vec3 wp = c + right * position.x * aShape.x + up * position.y * aShape.y;
  vUv = position.xy * 2.0;
  vec2 s = vec2(dot(uSunDir, right), dot(uSunDir, up));
  vSunUv = length(s) > 1e-4 ? normalize(s) : vec2(0.0, 1.0);
  vSeed = aShape.z;
  float horiz = length(c.xz - uCam.xz);
  vFade = 1.0 - smoothstep(uHalf * 0.72, uHalf * 0.98, horiz);
  vViewDir = normalize(wp - uCam);
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`;

export const cloudFragment = /* glsl */`
uniform vec3 uLit;
uniform vec3 uShade;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform vec3 uScatter;
uniform float uOpacity;
varying vec2 vUv;
varying vec2 vSunUv;
varying float vSeed;
varying float vFade;
varying vec3 vViewDir;
${HASH_GLSL}
${NOISE_GLSL}
${SCATTER_GLSL}

void main() {
  vec2 uv = vUv;
  vec2 q = uv * vec2(1.6, 1.0) + vSeed * 17.0;
  float n = atmoFbm(q * 1.4);
  float n2 = atmoNoise(q * 4.1 + 3.0);
  // Puffy top, flatter base.
  float base = smoothstep(-0.75, -0.25, uv.y + (n - 0.5) * 0.35);
  float r = length(uv * vec2(1.0, 1.15 + 0.35 * step(uv.y, 0.0)));
  float dens = smoothstep(0.95, 0.5, r + (n - 0.5) * 0.85 + (n2 - 0.5) * 0.15) * base;
  if (dens < 0.003) discard;

  // Fake lighting: brighter on the sun-facing side and on top.
  float side = dot(uv, vSunUv);
  float lit = clamp(0.45 + 0.45 * side + 0.35 * uv.y + (n - 0.5) * 0.6, 0.0, 1.0);
  vec3 col = mix(uShade, uLit, lit);
  // Silver lining when the sun is behind the cloud: thin edges glow.
  float forward = pow(max(dot(vViewDir, uSunDir), 0.0), 6.0);
  col += uLit * forward * (1.0 - dens) * 1.6;
  // Aerial perspective: low, distant clouds sink into the horizon haze.
  float low = exp(-max(vViewDir.y, 0.0) * 6.0);
  col = mix(col, uHorizon + atmoSunScatter(vViewDir, uSunDir, uScatter) * 0.6, low * 0.55);

  float a = dens * uOpacity * vFade;
  gl_FragColor = vec4(col * a, a); // premultiplied
}
`;
