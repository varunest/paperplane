// One final full-screen pass: occlusion, light shafts and bloom are laid over the
// HDR frame, then exposure + tone mapping, sRGB, the film grade, lens softness in
// the far corners, a light vignette and fine grain. Replaces OutputPass.
export const finalVertex = /* glsl */`
precision highp float;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
attribute vec3 position;
attribute vec2 uv;
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const finalFragment = /* glsl */`
precision highp float;
uniform sampler2D tDiffuse;
uniform sampler2D tBloom;
uniform sampler2D tShafts;
uniform float uBloom;
uniform float uScatter;
uniform vec3 uScatterTint;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
uniform vec2 uResolution;
#ifdef USE_AO
uniform sampler2D tAO;
uniform sampler2D tDepth;
uniform vec2 uNearFar;
uniform vec2 uAOTexel;
uniform float uFogDensity;
#endif
varying vec2 vUv;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;
  vec2 p = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
  float rr = length((vUv - 0.5) * vec2(1.25, 1.0));

  // An old prime lens: the last bit of the corners is a touch soft.
  float soft = smoothstep(0.52, 0.8, rr);
  if (soft > 0.0) {
    vec2 o = soft * 1.5 * uResolution.y / 1080.0 / uResolution;
    vec3 s = texture2D(tDiffuse, vUv + o * vec2(1.0, 0.4)).rgb + texture2D(tDiffuse, vUv + o * vec2(-0.4, 1.0)).rgb
           + texture2D(tDiffuse, vUv + o * vec2(-1.0, -0.4)).rgb + texture2D(tDiffuse, vUv + o * vec2(0.4, -1.0)).rgb;
    col = mix(col, s * 0.25, 0.8);
  }

#ifdef USE_AO
  {
    float z = uNearFar.x * uNearFar.y / (uNearFar.y - texture2D(tDepth, vUv).x * (uNearFar.y - uNearFar.x));
    // upsample along surfaces, never across an edge
    float ao = 0.0, w = 1e-4;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i < 2 ? -0.5 : 0.5, (i == 0 || i == 2) ? -0.5 : 0.5) * uAOTexel;
      vec2 a = texture2D(tAO, vUv + o).rg;
      float k = 1.0 / (0.02 + abs(a.g - z) / (0.1 + 0.02 * z));
      ao += a.r * k; w += k;
    }
    ao = clamp(ao / w, 0.0, 1.0);
    // haze in front of a surface is not occluded; nor is anything that shines
    float fog = uFogDensity * z;
    float open = 1.0 - exp(-fog * fog);
    open = max(open, smoothstep(0.55, 1.4, max(col.r, max(col.g, col.b))));
    ao = mix(ao, 1.0, open);
    // light that does get in has bounced off warm walls: less blue in the creases
    col *= mix(vec3(ao), vec3(1.0), vec3(0.07, 0.03, 0.0) * (1.0 - ao));
  }
#endif

  col += texture2D(tBloom, vUv).rgb * uBloom;
  if (uScatter > 0.001) col += uScatterTint * (texture2D(tShafts, vUv).r * uScatter);

  vec4 outCol = vec4(col, 1.0);
  #if defined( ACES_FILMIC_TONE_MAPPING )
    outCol.rgb = ACESFilmicToneMapping(outCol.rgb);
  #elif defined( AGX_TONE_MAPPING )
    outCol.rgb = AgXToneMapping(outCol.rgb);
  #elif defined( NEUTRAL_TONE_MAPPING )
    outCol.rgb = NeutralToneMapping(outCol.rgb);
  #elif defined( LINEAR_TONE_MAPPING )
    outCol.rgb = LinearToneMapping(outCol.rgb);
  #endif
  #ifdef SRGB_TRANSFER
    outCol = sRGBTransferOETF(outCol);
  #endif

  // Grade (display space). AgX comes out soft and a little grey: a print-like
  // S-curve, colour back in the mids, cool shadows against warm highlights.
  {
    vec3 c = clamp(outCol.rgb, 0.0, 1.0);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.62);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float sat = 1.2 - 0.14 * smoothstep(0.6, 1.0, l);
    c = mix(vec3(l), c, sat);
    c += vec3(-0.010, 0.001, 0.014) * (1.0 - smoothstep(0.0, 0.4, l)) * smoothstep(0.0, 0.08, l);
    c += vec3(0.012, 0.004, -0.012) * smoothstep(0.45, 0.9, l);
    outCol.rgb = clamp(c, 0.0, 1.0);
  }

  // Vignette (aspect-correct, soft).
  float v = smoothstep(1.15, 0.3, length(p));
  outCol.rgb *= mix(1.0 - uVignette, 1.0, v);

  // Fine film grain, strongest in the midtones.
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  float lum = dot(outCol.rgb, vec3(0.299, 0.587, 0.114));
  outCol.rgb += g * uGrain * (0.35 + 0.65 * (1.0 - abs(lum * 2.0 - 1.0)));

  gl_FragColor = outCol;
}
`;
