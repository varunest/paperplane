// The clouds. Two parts:
//  * a bake, run once on the GPU: one tileable 1024px map of cloud shapes;
//  * CLOUDS_GLSL, used by the sky dome: a slab of broken cumulus marched in a few
//    steps with a short light march toward the sun, under a thin veil of cirrus.
// All detail is in the map, so the dome needs ~10 texture taps per pixel, and its
// mipmaps keep distant clouds from shimmering.

export const cloudBakeVertex = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

// R: cumulus thickness (billowed, eroded)   G: the same, soft (for shadowing)
// B: cirrus (long combed fibres along x)    A: large-scale weather
export const cloudBakeFragment = /* glsl */`
varying vec2 vUv;

vec2 h22(vec2 p, float s) {
  vec3 q = fract(vec3(p.xyx + s) * vec3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}
// periodic gradient noise, about -1..1
float gnoise(vec2 p, vec2 per, float s) {
  vec2 i = floor(p), f = p - i;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 a = h22(mod(i, per), s) * 2.0 - 1.0;
  vec2 b = h22(mod(i + vec2(1.0, 0.0), per), s) * 2.0 - 1.0;
  vec2 c = h22(mod(i + vec2(0.0, 1.0), per), s) * 2.0 - 1.0;
  vec2 d = h22(mod(i + vec2(1.0, 1.0), per), s) * 2.0 - 1.0;
  return 1.35 * mix(mix(dot(a, f), dot(b, f - vec2(1.0, 0.0)), u.x),
             mix(dot(c, f - vec2(0.0, 1.0)), dot(d, f - vec2(1.0, 1.0)), u.x), u.y);
}
float gfbm(vec2 uv, vec2 per, float s, int oct) {
  float a = 0.55, r = 0.0;
  for (int i = 0; i < 7; i++) {
    if (i >= oct) break;
    r += a * gnoise(uv * per, per, s + float(i) * 7.0);
    per *= 2.0; a *= 0.5;
  }
  return r;
}
// periodic round puffs: 1 at a cell centre
float puff(vec2 uv, float per, float s) {
  vec2 p = uv * per, i = floor(p), f = p - i;
  float d = 1.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 r = g + h22(mod(i + g, vec2(per)), s) - f;
    d = min(d, dot(r, r));
  }
  return 1.0 - sqrt(d);
}

void main() {
  vec2 w = vec2(gfbm(vUv, vec2(6.0), 3.0, 4), gfbm(vUv, vec2(6.0), 41.0, 4));
  vec2 uv = vUv + w * 0.045;
  float big = 0.5 + 0.62 * gfbm(uv, vec2(5.0), 11.0, 3);
  float b1 = puff(uv, 11.0, 5.0) * 0.55 + puff(uv, 23.0, 6.0) * 0.3 + puff(uv, 47.0, 7.0) * 0.15;
  vec2 uv2 = uv + w.yx * 0.012;
  float b2 = puff(uv2, 61.0, 8.0) * 0.5 + puff(uv2, 113.0, 9.0) * 0.3 + puff(uv2, 211.0, 10.0) * 0.2;
  float wisp = gfbm(uv2, vec2(38.0), 12.0, 5);
  float soft = clamp(big * 0.8 + b1 * 0.34, 0.0, 1.0);
  // fine billows and torn wisps eat the edges, not the hearts
  float r = clamp(soft - (1.0 - b2) * 0.09 + wisp * 0.13, 0.0, 1.0);

  // cirrus: fibres combed along x, curling, in loose bundles
  vec2 cu = vUv + vec2(0.0, 0.05 * gnoise(vUv * 3.0, vec2(3.0), 61.0) + 0.012 * gnoise(vUv * vec2(9.0, 7.0), vec2(9.0, 7.0), 62.0));
  float fib = 0.5 + 0.8 * gfbm(cu, vec2(3.0, 26.0), 71.0, 6);
  float bundle = 0.5 + 0.8 * gfbm(cu, vec2(3.0, 6.0), 81.0, 4);
  float ci = clamp(fib * 0.55 + bundle * 0.75 - 0.25, 0.0, 1.0);

  float weather = clamp(0.5 + 0.85 * gfbm(vUv, vec2(3.0), 91.0, 4), 0.0, 1.0);
  gl_FragColor = vec4(r, soft, ci, weather);
}
`;

// Needs: sunDir, skyBase() colours are passed in. Returns premultiplied rgb + alpha
// of everything between the eye and the clear sky.
export const CLOUDS_GLSL = /* glsl */`
uniform sampler2D cloudMap;
uniform vec4 cloudOffset;   // xy: cumulus, zw: cirrus, in m
uniform vec4 cloudParams;   // x: cumulus cover, y: cirrus cover, z: opacity, w: pixel angle (rad)
uniform vec3 cloudSun;      // direct sunlight on the clouds
uniform vec3 cloudAmbient;  // sky light from above
uniform vec3 cloudBelow;    // light from the horizon and the city below

#ifndef CLOUD_STEPS
  #define CLOUD_STEPS 4
#endif
#define CLOUD_BASE 1050.0
#define CLOUD_THICK 420.0
#define CLOUD_TILE 9000.0
#define CIRRUS_ALT 5200.0

// distance to a cloud deck at altitude H on a (small) round planet: decks curve
// down to the horizon instead of racing off to infinity
float deckDist(float y, float H) {
  const float R = 260000.0;
  float b = R * y;
  return sqrt(b * b + 2.0 * R * H + H * H) - b;
}

float cloudThick(vec2 m, float lod, float cover) {
  float n = textureLod(cloudMap, m / CLOUD_TILE, lod).r;
  return (n - cover) * 2.6;
}

vec4 atmoClouds(vec3 d, vec3 hazeCol, float cosSun) {
  if (d.y < 0.012) return vec4(0.0);
  float edge = smoothstep(0.012, 0.075, d.y);
  vec2 sunXZ = normalize(sunDir.xz);
  float s = max(cosSun, 0.0);
  float p2 = s * s, p4 = p2 * p2, p8 = p4 * p4, p16 = p8 * p8, p32 = p16 * p16, p128 = p32 * p32 * p32 * p32;
  float phase = 0.5 + 0.35 * p2 * s + 1.1 * p16 * p8 + 2.4 * p128 * p32;
  vec3 rgb = vec3(0.0);
  float tr = 1.0;

  // ---- broken cumulus: a slab with flat bases and billowed tops
  float t0 = deckDist(d.y, CLOUD_BASE);
  vec2 p0 = d.xz * t0 + cloudOffset.xy;
  float weather = textureLod(cloudMap, p0 / 41000.0 + 0.37, 0.0).a;
  float cover = 1.0 - cloudParams.x * (0.12 + 1.5 * weather);
  // mip from the pixel footprint: geometric mean of the across / along stretch
  float lod = 0.6 + log2(max(t0 * cloudParams.w / sqrt(max(d.y, 0.03)) * 1024.0 / CLOUD_TILE, 1.0));
  float stepT = (deckDist(d.y, CLOUD_BASE + CLOUD_THICK) - t0) / float(CLOUD_STEPS);
  float stepH = 1.0 / float(CLOUD_STEPS);
  float sig = 2.4 * min(stepT / (CLOUD_THICK * stepH), 3.0) * stepH;
  vec2 hit = vec2(0.0);
  float hitZ = 0.0, hitW = 0.0, thin = 0.0;
  for (int i = 0; i < CLOUD_STEPS; i++) {
    float z = (float(i) + 0.5) * stepH;
    vec2 p = p0 + d.xz * stepT * (float(i) + 0.5);
    float n = cloudThick(p, lod, cover);
    // soft bases; tops rise with the thickness of the cloud under them
    float den = clamp(n - z * 0.75, 0.0, 1.0) * 2.1;
    if (den <= 0.0) continue; // a gap in the deck
    float a = 1.0 - exp(-den * sig);
    float w = a * tr;
    hit += p * w; hitZ += z * w; hitW += w;
    tr *= 1.0 - a;
    if (tr < 0.02) break;
  }
  if (hitW > 0.004) {
    hit /= hitW; hitZ /= hitW;
    // light march: the low sun shines nearly along the deck
    float slope = max(sunDir.y, 0.02) / CLOUD_THICK;
    float tau = 0.0;
#if CLOUD_STEPS >= 4
    tau += max(cloudThick(hit + sunXZ * 80.0, lod, cover) - (hitZ + slope * 80.0) * 0.75, 0.0) * 1.0;
    tau += max(cloudThick(hit + sunXZ * 230.0, lod, cover) - (hitZ + slope * 230.0) * 0.75, 0.0) * 1.7;
#endif
    tau += max(cloudThick(hit + sunXZ * 520.0, lod + 1.0, cover) - (hitZ + slope * 520.0) * 0.75, 0.0) * 2.4;
    // two lobes stand in for multiple scattering: deep parts never go black
    float beam = 0.8 * exp(-tau * 3.6) + 0.2 * exp(-tau * 0.7);
    // seen against the sun, a thick heart is in its own shade
    beam *= 1.0 - 0.72 * (1.0 - tr) * s * s;
    // the silver lining: thin edges between us and the sun pass the light on
    float rim = 1.0 + 2.2 * tr * p8;
    vec3 c = cloudSun * beam * phase * rim;
    c += mix(cloudBelow, cloudAmbient, 0.25 + 0.75 * hitZ);
    // aerial perspective
    float far = 1.0 - exp(-t0 / 15000.0);
    c = mix(c, hazeCol, far * 0.85);
    float a = (1.0 - tr) * edge * cloudParams.z;
    rgb = c * a;
    tr = 1.0 - a;
  } else tr = 1.0;

  // ---- cirrus: a thin combed veil far above, lit through
#if CLOUD_STEPS >= 3
  float t1 = deckDist(d.y, CIRRUS_ALT);
  vec2 q = d.xz * t1 + cloudOffset.zw;
  q = vec2(q.x * 0.83 + q.y * 0.56, q.y * 0.83 - q.x * 0.56); // combed across the route
  float lod1 = log2(max(t1 * cloudParams.w / sqrt(max(d.y, 0.03)) * 1024.0 / 30000.0, 1.0));
  vec4 c0 = textureLod(cloudMap, q / 30000.0, lod1);
  float fine = textureLod(cloudMap, q * vec2(1.0, 1.3) / 11000.0 + 0.21, lod1 + 1.4).b;
  float ci = smoothstep(1.0 - cloudParams.y, 1.75 - cloudParams.y, c0.b * 0.72 + fine * 0.36 + (c0.a - 0.5) * 0.7);
  ci *= edge * 0.62 * cloudParams.z;
  vec3 cc = cloudSun * (0.34 + 0.5 * phase) * 0.62 + cloudAmbient * 0.75;
  cc = mix(cc, hazeCol, (1.0 - exp(-t1 / 42000.0)) * 0.8);
  rgb += cc * ci * tr;
  tr *= 1.0 - ci;
#endif
  return vec4(rgb, 1.0 - tr);
}
`;
