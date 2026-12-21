// Soft bloom: highlights only, spread through a chain of ever smaller images and
// tent-filtered back up. The falloff is the long smooth skirt of real lens glare,
// without the box shapes or the milky veil of a few wide gaussians.
export const quadVertex = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// Full resolution -> first level. Bright parts only, with a soft knee; each tap is
// weighted by 1/(1+luma) so a single hot pixel cannot flicker.
export const bloomPrefilter = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uTexel;       // of the source
uniform float uThreshold;
varying vec2 vUv;
vec4 tap(vec2 o) {
  vec3 c = texture2D(tMap, vUv + o * uTexel).rgb;
  c = (c.r >= 0.0 && c.g >= 0.0 && c.b >= 0.0) ? min(c, vec3(24.0)) : vec3(0.0); // also drops NaN
  float l = max(c.r, max(c.g, c.b));
  float knee = 0.5 * uThreshold;
  float s = clamp(l - uThreshold + knee, 0.0, 2.0 * knee);
  s = s * s / (4.0 * knee + 1e-4);
  c *= max(s, l - uThreshold) / max(l, 1e-4);
  float w = 1.0 / (1.0 + l);
  return vec4(c * w, w);
}
void main() {
  vec4 s = tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
  gl_FragColor = vec4(s.rgb / s.a, 1.0);
}
`;

export const bloomDown = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uTexel;
varying vec2 vUv;
vec3 t(float x, float y) { return texture2D(tMap, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = t(0.0, 0.0) * 0.125;
  c += (t(-1.0, -1.0) + t(1.0, -1.0) + t(-1.0, 1.0) + t(1.0, 1.0)) * 0.125;
  c += (t(-2.0, 0.0) + t(2.0, 0.0) + t(0.0, -2.0) + t(0.0, 2.0)) * 0.0625;
  c += (t(-2.0, -2.0) + t(2.0, -2.0) + t(-2.0, 2.0) + t(2.0, 2.0)) * 0.03125;
  gl_FragColor = vec4(c, 1.0);
}
`;

// Smaller level, tent filtered, blended over the next larger one by uRadius.
export const bloomUp = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uTexel;
uniform float uRadius;
varying vec2 vUv;
vec3 t(float x, float y) { return texture2D(tMap, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = t(0.0, 0.0) * 4.0;
  c += (t(-1.0, 0.0) + t(1.0, 0.0) + t(0.0, -1.0) + t(0.0, 1.0)) * 2.0;
  c += t(-1.0, -1.0) + t(1.0, -1.0) + t(-1.0, 1.0) + t(1.0, 1.0);
  gl_FragColor = vec4(c / 16.0, uRadius);
}
`;
