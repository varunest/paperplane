// Screen-space helpers that read the frame's depth.
//  * ambient occlusion: half resolution, 10 taps in a spiral, then a two-pass
//    depth-aware blur. Output: r = occlusion (1 = open), g = view depth in m.
//  * light shafts: quarter resolution. Only open sky near the sun sends light, so
//    a sun behind a tower gives shafts around its edges and nothing in front of it.
const DEPTH_GLSL = /* glsl */`
uniform sampler2D tDepth;
uniform vec2 uNearFar;
float viewDepth(vec2 uv) {
  float z = texture2D(tDepth, uv).x;
  return uNearFar.x * uNearFar.y / (uNearFar.y - z * (uNearFar.y - uNearFar.x));
}
`;

export const aoFragment = /* glsl */`
${DEPTH_GLSL}
uniform vec2 uTexel;    // of the depth buffer
uniform vec2 uProj;     // tan(half fov) * (aspect, 1)
uniform float uFogDensity;
varying vec2 vUv;
#define TAPS 10

vec3 at(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0) * uProj, 1.0) * z; }
vec3 at(vec2 uv) { return at(uv, viewDepth(uv)); }

void main() {
  float z = viewDepth(vUv);
  // gone before the haze hides it, and nothing on the sky
  float fade = 1.0 - smoothstep(120.0, 320.0, z);
  if (fade <= 0.0) { gl_FragColor = vec4(1.0, z, 0.0, 1.0); return; }
  vec3 p = at(vUv, z);
  // normal from the nearer neighbour on each axis: clean at silhouettes
  vec3 l = at(vUv - vec2(uTexel.x, 0.0)), r = at(vUv + vec2(uTexel.x, 0.0));
  vec3 b = at(vUv - vec2(0.0, uTexel.y)), t = at(vUv + vec2(0.0, uTexel.y));
  vec3 dx = abs(l.z - z) < abs(r.z - z) ? p - l : r - p;
  vec3 dy = abs(b.z - z) < abs(t.z - z) ? p - b : t - p;
  vec3 n = cross(dy, dx);
  n = n / max(length(n), 1e-8);
  if (dot(n, p) > 0.0) n = -n;

  float radius = mix(1.1, 4.5, smoothstep(4.0, 110.0, z));  // m: small creases up close, whole eaves far off
  vec2 rad = radius / (z * uProj * 2.0);
  rad *= min(1.0, 0.11 / rad.y);
  float phi = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
  float occ = 0.0;
  float bias = 0.03 + z * 0.0022;
  for (int i = 0; i < TAPS; i++) {
    float k = (float(i) + 0.6) / float(TAPS);
    float a = phi + float(i) * 2.3999632;
    vec3 v = at(vUv + vec2(cos(a), sin(a)) * rad * k) - p;
    float vv = dot(v, v);
    float fall = max(1.0 - vv / (radius * radius), 0.0);
    occ += max(dot(v, n) - bias, 0.0) / (sqrt(vv) + 0.05) * fall;
  }
  float ao = clamp(1.0 - occ * 2.3 / float(TAPS), 0.0, 1.0);
  gl_FragColor = vec4(mix(1.0, ao, fade), z, 0.0, 1.0);
}
`;

export const aoBlurFragment = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec2 c = texture2D(tMap, vUv).rg;
  float sum = c.r * 0.3, w = 0.3;
  for (int i = 1; i <= 2; i++) {
    for (int s = -1; s <= 1; s += 2) {
      vec2 q = texture2D(tMap, vUv + uStep * float(i * s) * 1.3).rg;
      float k = (i == 1 ? 0.24 : 0.12) * max(0.0, 1.0 - abs(q.g - c.g) / (0.12 + 0.025 * c.g));
      sum += q.r * k; w += k;
    }
  }
  gl_FragColor = vec4(sum / w, c.g, 0.0, 1.0);
}
`;

export const shaftFragment = /* glsl */`
${DEPTH_GLSL}
uniform vec2 uSunUv;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec2 delta = (uSunUv - vUv) * 0.9 / 12.0;
  vec2 uv = vUv;
  float acc = 0.0, w = 1.0, tot = 0.0;
  for (int i = 0; i < 12; i++) {
    vec2 q = (uv - uSunUv) * vec2(uAspect, 1.0);
    vec2 inb = step(vec2(0.0), uv) * step(uv, vec2(1.0));
    float sky = step(0.999999, texture2D(tDepth, uv).x);
    acc += sky * inb.x * inb.y * exp(-dot(q, q) * 26.0) * w;
    tot += w; w *= 0.93;
    uv += delta;
  }
  gl_FragColor = vec4(acc / tot, 0.0, 0.0, 1.0);
}
`;

// a second, finer radial blur fills the gaps between the first pass's steps
export const shaftBlurFragment = /* glsl */`
uniform sampler2D tMap;
uniform vec2 uSunUv;
varying vec2 vUv;
void main() {
  vec2 delta = (uSunUv - vUv) * 0.9 / 12.0 / 6.0;
  float acc = 0.0;
  for (int i = 0; i < 6; i++) acc += texture2D(tMap, vUv + delta * (float(i) - 2.5)).r;
  gl_FragColor = vec4(acc / 6.0, 0.0, 0.0, 1.0);
}
`;
