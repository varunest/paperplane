// Sky dome: gradient (top / horizon / ground), horizon haze that matches the
// scene fog (same sun in-scatter), sun disk + halo in HDR (so bloom picks it
// up), her warm glow on the horizon, procedural stars that fade in with starAlpha, and dithering.
import { HASH_GLSL, SCATTER_GLSL, HER_GLOW_GLSL } from './common.js';

export const skyVertex = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position; // the dome is never rotated: local position == view direction
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}
`;

export const skyFragment = /* glsl */`
uniform vec3 skyTop;
uniform vec3 skyHorizon;
uniform vec3 skyGround;
uniform vec3 fogCol;
uniform vec3 sunDir;
uniform vec3 sunCol;       // sun disk color (HDR)
uniform vec3 scatterCol;   // matches the fog in-scatter
uniform float sunSize;     // angular radius, radians
uniform float starAlpha;
uniform float time;
uniform vec3 herDir;       // see HER_GLOW_GLSL
uniform vec3 herCol;       // pre-scaled; zero = off
varying vec3 vDir;
${HASH_GLSL}
${SCATTER_GLSL}
${HER_GLOW_GLSL}

float stars(vec3 d) {
  vec3 p = d * 160.0;
  vec3 c = floor(p);
  float h = atmoHash13(c);
  if (h < 0.965) return 0.0;
  vec3 o = vec3(atmoHash13(c + 7.1), atmoHash13(c + 13.7), atmoHash13(c + 29.3)) * 0.6 + 0.2;
  float r = length(fract(p) - o);
  float size = mix(0.07, 0.16, fract(h * 37.0));
  float b = smoothstep(size, 0.0, r);
  float tw = 0.85 + 0.15 * sin(time * (0.6 + fract(h * 91.0)) + h * 60.0); // slow, gentle
  return b * tw * mix(0.4, 1.4, fract(h * 13.0));
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;

  // Base gradient.
  // Mixed in a gamma-ish space so warm horizon -> blue top passes through
  // a clean pastel instead of linear-space gray.
  vec3 col;
  if (h >= 0.0) {
    float t = pow(smoothstep(0.0, 1.0, h), 0.45);
    col = mix(sqrt(skyHorizon), sqrt(skyTop), t);
    col *= col;
  } else {
    col = mix(skyHorizon, skyGround, smoothstep(0.0, 0.2, -h));
  }
#ifdef ENV_BAKE
  // the light bake: below the horizon is the street's own dim bounce, not haze
  if (h < 0.0) {
    gl_FragColor = vec4(mix(fogCol * 0.55, skyGround, smoothstep(0.0, 0.12, -h)), 1.0);
    return;
  }
#endif
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = max(mix(vec3(lum), col, 1.18), 0.0);

  // Horizon haze melts into the scene fog. Below the horizon it IS the fog,
  // so distant fogged geometry has no seam against the dome.
  float haze = exp(-max(h + 0.012, 0.0) * 7.0);  // 1 at and below the horizon
  col = mix(col, fogCol, haze);

  // Sun glow: identical in-scatter to the fog near the horizon, a softer
  // version higher up.
  vec3 glow = atmoSunScatter(d, sunDir, scatterCol);
  col += glow * mix(0.55, 1.0, haze);

  // Her glow: a warm light dome on the horizon where she is.
  if (dot(herCol, herCol) > 0.0) col += atmoHerGlow(d, herDir, herCol);

#ifdef ENV_BAKE
  gl_FragColor = vec4(max(col, 0.0), 1.0);
  return;
#endif

  // Sun disk + tight halo (HDR), hidden below the horizon line.
  float cosA = dot(d, sunDir);
  float above = smoothstep(-0.004, 0.006, h);
  float disk = smoothstep(cos(sunSize), cos(sunSize * 0.75), cosA);
  float halo = pow(max(cosA, 0.0), 1100.0) * 1.2 + pow(max(cosA, 0.0), 260.0) * 0.28;
  col += sunCol * (disk * 14.0 + halo) * above;

  // Stars.
  if (starAlpha > 0.001 && h > 0.0) {
    col += vec3(0.9, 0.93, 1.0) * stars(d) * starAlpha * smoothstep(0.04, 0.3, h) * 1.6;
  }

  // Dither against banding in the smooth gradient.
  col += (atmoHash12(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) / 255.0;

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
