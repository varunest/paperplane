// Shared GLSL snippets. The sun in-scatter term is used by both the patched
// scene fog and the sky dome, so distant fogged geometry melts into the sky
// at the horizon without a seam.

export const HASH_GLSL = /* glsl */`
float atmoHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float atmoHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
`;

// sunCol is pre-scaled on the CPU (zero disables the term entirely).
export const SCATTER_GLSL = /* glsl */`
vec3 atmoSunScatter(vec3 viewDir, vec3 sunDir, vec3 sunCol) {
  float s = max(dot(viewDir, sunDir), 0.0);
  return sunCol * (0.32 * pow(s, 5.0) + 0.55 * pow(s, 36.0));
}
`;

// Her glow: a soft warm light dome sitting on the horizon in her direction.
// herDir.xz is the unit horizontal direction to her, herDir.y the sine of the
// glow centre's elevation. herCol is pre-scaled on the CPU (zero = off).
// Shared by the sky dome and the fog, so fogged rooftops in front of it pick
// up the same glow and never cut a dark notch into it.
export const HER_GLOW_GLSL = /* glsl */`
vec3 atmoHerGlow(vec3 viewDir, vec3 herDir, vec3 herCol) {
  float l = length(viewDir.xz);
  if (l < 1e-4) return vec3(0.0);
  float c = max(dot(viewDir.xz / l, herDir.xz), 0.0);
  float el = viewDir.y - herDir.y;
  // soft upward falloff (a light dome), quicker below the horizon line
  float band = exp(-max(el, 0.0) * 14.0) * exp(min(el, 0.0) * 30.0);
  float core = pow(c, 260.0) * exp(-max(el, 0.0) * 30.0); // a few degrees wide
  float wide = pow(c, 22.0);                              // ~20 degrees of warm haze
  return herCol * band * (0.65 * core + 0.35 * wide);
}
`;

export const NOISE_GLSL = /* glsl */`
float atmoNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(atmoHash12(i), atmoHash12(i + vec2(1.0, 0.0)), u.x),
             mix(atmoHash12(i + vec2(0.0, 1.0)), atmoHash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float atmoFbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) { s += a * atmoNoise(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; }
  return s;
}
`;
