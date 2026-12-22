// Sky dome: a palette-led gradient shaped like real scattering (warm low band by
// the sun, cool pink-over-blue on the far side, deep zenith), horizon haze that
// is exactly the scene fog, a faint far skyline in that haze, the sun's small
// disk and aureole in HDR, clouds, a thin moon and stars at blue hour.
import { HASH_GLSL, SCATTER_GLSL, HER_GLOW_GLSL, AIR_GLSL } from './common.js';
import { CLOUDS_GLSL } from './clouds.js';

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
uniform vec3 skyHorizon;   // the horizon under the sun
uniform vec3 skyAnti;      // the horizon opposite it
uniform vec3 skyGround;
uniform vec3 fogCol;
uniform vec3 fogAwayCol;
uniform vec3 beltCol;      // Belt of Venus, pre-scaled
uniform vec3 sunDir;
uniform vec3 sunCol;       // sun disk color (HDR)
uniform vec3 scatterCol;   // matches the fog in-scatter
uniform float sunSize;     // angular radius, radians
uniform float starAlpha;
uniform float time;
uniform vec3 herDir;       // see HER_GLOW_GLSL
uniform vec3 herCol;       // pre-scaled; zero = off
uniform vec4 moon;         // xyz: direction, w: brightness
uniform vec3 cityLights;   // far lit windows in the skyline
varying vec3 vDir;
${HASH_GLSL}
${AIR_GLSL}
${SCATTER_GLSL}
${HER_GLOW_GLSL}
#ifndef ENV_BAKE
${CLOUDS_GLSL}
uniform sampler2D cloudBuf;  // the clouds, drawn first at half size (sky.js)
uniform vec2 cloudTexel;     // 1 / size of the frame
// The buffer holds clouds only where no building stood in front (elsewhere alpha is
// CLOUD_HOLE): along a roof line, blend just the texels that know the sky.
vec4 cloudsAt(vec2 uv, vec3 d, vec3 haze, float cosSun) {
  vec4 c = texture2D(cloudBuf, uv);
  if (c.a <= 1.001) return c;
  ivec2 size = textureSize(cloudBuf, 0);
  vec2 q = uv * vec2(size) - 0.5, f = fract(q);
  ivec2 i = ivec2(floor(q));
  float w = 0.0;
  c = vec4(0.0);
  for (int k = 0; k < 4; k++) {
    ivec2 o = ivec2(k & 1, k >> 1);
    vec4 t = texelFetch(cloudBuf, clamp(i + o, ivec2(0), size - 1), 0);
    if (t.a > 1.001) continue;
    float g = (o.x == 1 ? f.x : 1.0 - f.x) * (o.y == 1 ? f.y : 1.0 - f.y) + 1e-3;
    c += t * g; w += g;
  }
  return w > 0.0 ? c / w : atmoClouds(d, haze, cosSun); // a gap too narrow for the buffer
}
#else
uniform vec4 cloudParams;
uniform vec3 cloudSun;
uniform vec3 cloudAmbient;
#endif

// clear air, no sun: gradient by height and by angle to the sun
vec3 skyBase(vec3 d, float sunward) {
  float h = max(d.y, 0.0);
  float s2 = sunward * sunward;
  vec3 hor = mix(skyAnti, skyHorizon, smoothstep(0.15, 1.0, sunward));
  // the warm band stands higher on the sun's side. Mixed in a gamma-ish space so
  // warm -> blue passes through a clean pale tone instead of grey.
  float t = 1.0 - exp(-h * mix(6.0, 3.7, s2));
  vec3 col = mix(sqrt(hor), sqrt(skyTop), t);
  col *= col;
  // the pale straw-to-aqua step between them that keeps orange + blue from going mauve
  col *= 1.0 + mix(vec3(-0.05, 0.09, -0.05), vec3(0.0, -0.015, 0.05), smoothstep(0.06, 0.15, sunDir.y)) * (4.0 * t * (1.0 - t)) * s2;
  // zenith darkening, away from the sun a little more
  col *= 1.0 - 0.28 * smoothstep(0.35, 1.0, h) * (1.0 - 0.4 * s2);
  // Belt of Venus: a rose band over the earth's own blue shadow
  float anti = 1.0 - smoothstep(0.05, 0.6, sunward);
  float b = (h - 0.17) / 0.085;
  if (anti > 0.0) col += beltCol * exp(-b * b) * anti;
  return col;
}

// two layers of far roofs, 0..1 = height above the horizon line in units of y
float ridge(float a, float f, float seed) {
  float x = a * f, i = floor(x);
  float h0 = atmoHash12(vec2(i, seed)), h1 = atmoHash12(vec2(i + 1.0, seed));
  float w = smoothstep(0.92, 1.0, x - i);          // steep steps, not saw teeth
  float mass = 0.5 + 0.5 * sin(a * 5.0 + seed) * sin(a * 2.3 + seed * 1.7);
  return mix(h0, h1, w) * (0.35 + 0.65 * mass) + 0.25 * mass;
}

vec3 starField(vec3 d, float px) {
  vec3 p = d * 95.0;
  vec3 c = floor(p);
  float h = atmoHash13(c);
  if (h < 0.93) return vec3(0.0);
  float k = fract(h * 1433.7);
  vec3 o = vec3(atmoHash13(c + 7.1), atmoHash13(c + 13.7), atmoHash13(c + 29.3)) * 0.6 + 0.2;
  // many faint, few bright: a real magnitude distribution
  float mag = 0.1 + 0.5 * k * k * k + 2.2 * pow(k, 24.0);
  float size = max(0.00065 + 0.0007 * pow(k, 12.0), px * 0.95) * 95.0; // never under a pixel
  float r = length(fract(p) - o) / size;
  float tw = 0.9 + 0.1 * sin(time * (0.5 + k) + h * 600.0);
  vec3 tint = mix(vec3(1.0, 0.86, 0.72), vec3(0.76, 0.86, 1.0), smoothstep(0.15, 0.75, fract(h * 7919.0)));
  return tint * exp(-r * r * 1.6) * mag * tw;
}

void main() {
  vec3 d = normalize(vDir);
  float h = d.y;
  float sunward = atmoSunward(d, sunDir);
  float cosA = dot(d, sunDir);
  vec3 air = atmoAir(d, sunDir, fogCol, fogAwayCol);

#ifdef ENV_BAKE
  // the light bake: below the horizon is the street's own dim bounce, not haze
  if (h < 0.0) {
    gl_FragColor = vec4(mix(air * 0.55, skyGround, smoothstep(0.0, 0.12, -h)), 1.0);
    return;
  }
#endif
  vec3 col = skyBase(d, sunward);

  // Horizon haze melts into the scene fog. Below the horizon it IS the fog,
  // so distant fogged geometry has no seam against the dome.
  float haze = exp(-max(h + 0.004, 0.0) * 8.0);
  haze = h < 0.0 ? 1.0 : haze;
  col = mix(col, air, haze);

  // Sun glow: identical in-scatter to the fog near the horizon, a softer
  // version higher up.
  vec3 glow = atmoSunScatter(d, sunDir, scatterCol);
  col += glow * mix(0.6, 1.0, haze);

  // Her glow: a warm light dome on the horizon where she is.
  if (dot(herCol, herCol) > 0.0) col += atmoHerGlow(d, herDir, herCol);

#ifdef ENV_BAKE
  // clouds as their average: no map, no march
  float cov = cloudParams.x * 0.35 * smoothstep(0.02, 0.2, h);
  col = mix(col, cloudSun * 0.4 + cloudAmbient, cov);
  gl_FragColor = vec4(max(col, 0.0), 1.0);
  return;
#endif

#ifdef CLOUD_PASS
  gl_FragColor = atmoClouds(d, col, cosA);
  return;
#endif
  vec3 hazeCol = col;

  // The sun: a small disk with a softer limb, in its aureole. Near the horizon it
  // sinks into the haze: dimmer and redder, never a hole in the skyline.
  vec3 sunLight = vec3(0.0);
  if (cosA > 0.72) { // the aureole is under 1/1000 beyond 0.77 rad
    float ang = acos(min(cosA, 1.0));
    float low = smoothstep(-0.012, 0.05, h);
    float disk = 1.0 - smoothstep(sunSize * 0.82, sunSize * 1.08, ang);
    float aur = 1.1 * exp(-ang * 42.0) + 0.3 * exp(-ang * 10.0);
    sunLight = sunCol * (disk * mix(1.4, 26.0, low * low) + aur) * smoothstep(-0.02, 0.012, h);
    sunLight.gb *= mix(vec2(0.5, 0.22), vec2(1.0), smoothstep(-0.01, 0.13, h));
  }

  vec3 behind = vec3(0.0);
  if (starAlpha > 0.001 && h > 0.02) {
    behind += starField(d, cloudParams.w) * starAlpha * smoothstep(0.05, 0.35, h) * (0.35 + 0.65 * smoothstep(0.95, 0.3, sunward));
  }
  // A young moon after sunset: a hairline crescent and a breath of earthshine
  if (moon.w > 0.001) {
    float ca = dot(d, moon.xyz);
    if (ca > 0.9996) {
      const float MR = 0.0125;
      vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), moon.xyz));
      vec2 m = vec2(dot(d, right), dot(d, cross(moon.xyz, right))) / MR;
      float aa = cloudParams.w / MR;
      float body = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, length(m));
      vec3 n = vec3(m, sqrt(max(1.0 - dot(m, m), 0.0)));
      vec3 toSun = normalize(vec3(dot(sunDir - moon.xyz, right), dot(sunDir - moon.xyz, cross(moon.xyz, right)), -0.42));
      float lit = smoothstep(0.0, 0.22, dot(n, toSun));
      behind += vec3(1.0, 0.95, 0.86) * body * (lit * 3.2 + 0.02) * moon.w;
    }
    if (ca > 0.99) behind += vec3(0.8, 0.88, 1.0) * exp((ca - 1.0) * 900.0) * 0.035 * moon.w;
  }

#if !defined( ENV_BAKE ) && !defined( CLOUD_PASS )
  vec4 cl = cloudsAt(gl_FragCoord.xy * cloudTexel, d, hazeCol, cosA);
#else
  vec4 cl = vec4(0.0);
#endif
  float clear = 1.0 - cl.a;
  col = col * clear + cl.rgb + behind * clear + sunLight * mix(0.1, 1.0, clear * clear);

  // The city goes on: two ranges of far roofs, barely darker than the haze.
#ifdef HILLS
  // wooded mountains round a valley: three ranges, each paler than the one before it
  if (h < HILLS * 1.15 && h > -0.05) {
    float az = atan(d.x, -d.z), px = max(cloudParams.w, 0.0008);
    float sunAz = atan(sunDir.x, -sunDir.z), da = atan(sin(az - sunAz), cos(az - sunAz));
    float gap = 0.42 + 0.58 * smoothstep(0.1, 0.9, abs(da));    // the valley opens where the sun goes down
    for (int i = 0; i < 3; i++) {
      float k = float(i), a = az + k * 1.7;                      // whole waves only: no seam behind
      float crest = 0.52 + 0.2 * sin(a * 3.0 + k) + 0.15 * sin(a * 5.0 + 2.1 * k + 0.6) + 0.07 * sin(a * 11.0 + k * 3.0) + 0.035 * sin(a * 23.0 + 1.3) + 0.012 * sin(a * 67.0) + 0.006 * sin(a * 151.0);
      float top = HILLS * gap * crest * (1.0 - 0.27 * k);
      float in1 = 1.0 - smoothstep(top - px, top + px, h);
      float mist = smoothstep(top, -0.004, h);                   // haze lies in the folds and at their feet
      vec3 hill = mix(air * vec3(0.4, 0.5, 0.66), air + glow * 0.7, 0.62 - 0.17 * k + 0.4 * mist * mist);
      col = mix(col, hill, in1 * smoothstep(-0.05, 0.0, h) * 0.94);
    }
  }
#else
  if (h < 0.075 && h > -0.05) {
    float az = atan(d.x, -d.z);
    float px = max(cloudParams.w, 0.0008);
    float r1 = 0.006 + 0.034 * ridge(az, 26.0, 3.0);
    float rr2 = 0.002 + 0.024 * ridge(az + 0.4, 47.0, 9.0);
    float s1 = 1.0 - smoothstep(r1 - px, r1 + px, h);
    float s2 = 1.0 - smoothstep(rr2 - px, rr2 + px, h);
    float base = smoothstep(-0.05, 0.004, h);      // their feet are lost in the haze
    vec3 far = mix(air + glow, air * vec3(0.74, 0.8, 0.9), 0.32);
    col = mix(col, far, s1 * base * 0.55);
    col = mix(col, far * 0.94, s2 * base * 0.5);
    // a few lit windows after dusk
    if (cityLights.r > 0.001) {
      vec2 g = vec2(az * 420.0, h * 420.0);
      float w = step(0.982, atmoHash12(floor(g))) * (0.3 + 0.7 * fract(atmoHash12(floor(g) + 5.0) * 7.0));
      vec2 q = fract(g) - 0.5;
      col += cityLights * w * exp(-dot(q, q) * 14.0) * max(s1, s2) * smoothstep(-0.03, 0.0, h);
    }
  }
#endif

  // Dither against banding in the smooth gradient.
  col += (atmoHash12(gl_FragCoord.xy + fract(time) * 61.0) - 0.5) / 255.0 * (0.3 + col);

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;
