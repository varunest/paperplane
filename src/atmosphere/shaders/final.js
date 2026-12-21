// One final full-screen pass: radial light scatter (god rays from the
// half-res bloom texture toward the sun), tone mapping with exposure, sRGB
// output, vignette and fine film grain. Replaces OutputPass.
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
uniform vec2 uSunUv;
uniform float uScatter;
uniform vec3 uScatterTint;
uniform float uVignette;
uniform float uGrain;
uniform float uTime;
uniform vec2 uResolution;
varying vec2 vUv;

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

#define SCATTER_SAMPLES 20

void main() {
  vec3 col = texture2D(tDiffuse, vUv).rgb;

  if (uScatter > 0.001) {
    vec2 delta = (uSunUv - vUv) * (0.85 / float(SCATTER_SAMPLES));
    // Jitter the start to trade banding for (invisible, grain-masked) noise.
    vec2 uv = vUv + delta * hash12(gl_FragCoord.xy + uTime);
    vec3 acc = vec3(0.0);
    float w = 1.0;
    for (int i = 0; i < SCATTER_SAMPLES; i++) {
      uv += delta;
      vec2 inb = step(vec2(0.0), uv) * step(uv, vec2(1.0));
      acc += texture2D(tBloom, uv).rgb * w * inb.x * inb.y;
      w *= 0.95;
    }
    col += acc * (uScatter / float(SCATTER_SAMPLES)) * uScatterTint;
  }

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

  // Grade (display space): AgX comes out soft and a little grey. A gentle S-curve,
  // cool shadows against warm highlights, and some colour back.
  {
    vec3 c = clamp(outCol.rgb, 0.0, 1.0);
    c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
    float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(l), c, 1.2);
    c += vec3(-0.012, 0.0, 0.018) * (1.0 - smoothstep(0.0, 0.45, l));
    c += vec3(0.016, 0.005, -0.014) * smoothstep(0.45, 1.0, l);
    outCol.rgb = clamp(c, 0.0, 1.0);
  }

  // Vignette (aspect-correct, soft).
  vec2 p = (vUv - 0.5) * vec2(uResolution.x / uResolution.y, 1.0);
  float v = smoothstep(1.05, 0.25, length(p));
  outCol.rgb *= mix(1.0 - uVignette, 1.0, v);

  // Fine film grain, strongest in the midtones.
  float g = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 517.0) - 0.5;
  float lum = dot(outCol.rgb, vec3(0.299, 0.587, 0.114));
  outCol.rgb += g * uGrain * (0.35 + 0.65 * (1.0 - abs(lum * 2.0 - 1.0)));

  gl_FragColor = outCol;
}
`;
