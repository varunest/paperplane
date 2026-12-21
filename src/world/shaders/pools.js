// Light on the ground under lamps, strings of bulbs and shop windows. The quads
// multiply what is already drawn (blending: dst * (1 + src)), so paving, paint,
// leaves and wet patches are lit rather than veiled, and the light has no edge:
// a lamp's falls off as cos(theta) / d^2 on the ground, as it does in the world.
// A lamp also draws its reflection toward the eye where the ground is damp.
import { noiseTexture } from '../../core/noiseTex.js';

const FRAGMENT = /* glsl */`
float lit = 0.0, hot = 0.0;
float edge = 1.0 - dot(vPool.xy, vPool.xy);
if (vSpot.x < -0.5) {
  // a shop window: broad at its foot, fanning out and dying away; mullions leave soft bars
  float u = abs(vPool.x), v = vPool.y;
  float hw = mix(vSpot.y, 1.0, v);              // the lit width at this distance
  float soft = 0.05 + 0.3 * v;
  lit = (1.0 - smoothstep(hw - soft * 2.0, hw, u)) * pow(clamp(1.0 - v, 0.0, 1.0), 1.6) * smoothstep(0.0, 0.06, v + 0.03);
  lit *= 0.7;
} else if (vSpot.x < 0.5) {
  edge = max(edge, 0.0);
  lit = edge * edge * exp(-dot(vPool.xy, vPool.xy) * 1.2) * 0.8;
} else {
  edge = max(edge, 0.0);
  float win = edge * edge * (3.0 - 2.0 * edge);
  vec2 m = vPool.xy * vSpot.y;                  // metres from the lamp's foot
  float h = vSpot.x;
  float d2 = dot(m, m) / (h * h);
  lit = pow(1.0 + d2, -1.5) * win;
  // the lamp mirrored in damp ground: a long soft streak toward the eye
  vec3 V = normalize(cameraPosition - vPoolW);
  vec3 L = normalize(vec3(-m.x, h, -m.y));
  vec3 H = normalize(V + L);
  vec4 n = texture2D(tNoise, vPoolW.xz * 0.171 + 0.31);
  vec4 g = texture2D(tNoise, vPoolW.xz * 0.9);
  float a = mix(0.11, 0.035, smoothstep(0.4, 0.65, n.r)) * (0.75 + 0.5 * g.g);
  float c = max(H.y, 0.0);
  float q = c * c * (a * a - 1.0) + 1.0;
  float D = a * a / max(3.1416 * q * q, 1e-6);
  float F = 0.04 + 0.96 * pow(1.0 - clamp(dot(V, H), 0.0, 1.0), 5.0);
  hot = min(D * F * 0.9, 9.0) * win / (1.0 + d2);
}
float fogD = uFogDensity * vDist;
float fogK = exp(-fogD * fogD);
// the eye adapts: against a bright dusk the lamps count for little
float on = uLights * uLights * vPool.z * fogK;
// (warm, over ground that dusk has already tinted blue)
vec3 src = diffuse * (lit * 16.0 + hot * 9.0) * on;
vec4 diffuseColor = vec4(max(src, vec3(0.0)), 1.0);
`;

export function installPools(sh, U) {
  sh.uniforms.uLights = U.uLights;
  sh.uniforms.uFogDensity = U.uFogDensity;
  sh.uniforms.tNoise = { value: noiseTexture() };
  sh.vertexShader = sh.vertexShader
    .replace('#include <common>', `#include <common>
attribute vec3 aPool; // (u, v, strength)
attribute vec2 aSpot; // (lamp height; 0 a glow, -1 a window, reach in m)
varying vec3 vPool;
varying vec2 vSpot;
varying vec3 vPoolW;
varying float vDist;`)
    .replace('#include <project_vertex>', `#include <project_vertex>
vPool = aPool;
vSpot = aSpot;
vPoolW = (modelMatrix * vec4(transformed, 1.0)).xyz;
vDist = -mvPosition.z;`);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', `#include <common>
uniform float uLights;
uniform float uFogDensity;
uniform sampler2D tNoise;
varying vec3 vPool;
varying vec2 vSpot;
varying vec3 vPoolW;
varying float vDist;`)
    .replace('vec4 diffuseColor = vec4( diffuse, opacity );', FRAGMENT);
}
