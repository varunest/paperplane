// Foliage and bark for the props material (flora.js builds the geometry).
//
// aLeaf = (u, v, kind):
//   1..7    a card cut from the leaf atlas (leafAtlas.js): 1 plane, 2 linden, 3 spreading
//           broadleaf, 4 cherry blossom, 5 poplar, 6 spruce branch, 7 a tuft of grass
//   31..36  a card cut from the plant atlas: 31 geranium leaves, 32 small-leaved shrub, 33 trailing
//           vine, 34 lavender, 35 small flowers, 36 strap leaves (their stalks are green)
//   9       plain foliage (a blade, a petal, a small leaf): leaf light, no cut
//   11..17  a solid shell drawn with the same leaves (kind - 10), mapped from the world:
//           the dark inside of a bough; 12, a clipped hedge, has the shrub's small leaves
//   21..24  bark: 21 plane (peeling, mottled), 22 ridged, 23 cherry (banded), 24 plated
// Leaves are lit as thin sheets: they reflect on the sunny side, and let a yellower light
// through on the other. The low sun is ahead of us, so that glow is most of what we see.

/** Atlas lookup shared by the colour and the shadow pass. */
export const LEAF_GLSL = /* glsl */`
uniform sampler2D uLeafTex;
// card uv (0..1) -> atlas uv for a kind
vec2 ppLeafUv(vec2 uv, float k) {
  uv = clamp(uv, 0.006, 0.994);
  if (k < 1.5) return uv * 0.5;
  if (k > 6.5) return vec2(0.75 + uv.x * 0.25, 0.5 + uv.y * 0.5);
  if (k > 5.5) return vec2(0.5 + uv.x * 0.25, 0.5 + uv.y * 0.5);
  if (k > 3.5 && k < 4.5) return vec2(uv.x * 0.5, 0.5 + uv.y * 0.5);
  return vec2(0.5 + uv.x * 0.5, uv.y * 0.5);
}
uniform sampler2D uPlantTex;
vec2 ppPlantUv(vec2 uv, float k) {
  uv = clamp(uv, 0.006, 0.994);
  if (k < 32.5) return vec2((k - 31.0) * 0.5 + uv.x * 0.5, uv.y * 0.5);
  return vec2((k - 33.0) * 0.25 + uv.x * 0.25, 0.5 + uv.y * 0.5);
}
bool ppIsCard(float k) { return (k > 0.5 && k < 8.5) || k > 30.5; }
vec4 ppLeaf(vec3 L) {
  float k = floor(L.z + 0.5);
  if (k > 30.5) return texture2D(uPlantTex, ppPlantUv(L.xy, k), -0.5);
  return texture2D(uLeafTex, ppLeafUv(L.xy, k), -0.5);
}
`;

/**
 * Three layers of motion, all from the breeze field: the crown leans and slowly breathes,
 * each bough bobs in its own time (aSway.y), and the ends of the sprays tremble in gusts.
 * Fixed frequencies: only the amplitudes follow the wind, so nothing ever jumps or races.
 */
export const FOLIAGE_SWAY = /* glsl */`
float ppFoliageSway(inout vec3 p, vec2 sway, vec3 leaf, vec3 wp) {
  if (sway.x <= 0.0) return 0.0;
  vec4 br = ppBreeze(wp.xz);
  float g = br.z * (0.55 + 0.9 * br.w), a = sway.x;
  float slow = sin(uTime * 0.6 + dot(wp.xz, vec2(0.045, 0.038)));
  float b1 = sin(uTime * 1.27 + sway.y), b2 = sin(uTime * 0.83 + sway.y * 1.7 + 1.0);
  vec2 side = vec2(-br.y, br.x);
  p.xz += br.xy * a * g * (0.6 + 0.26 * slow) + (br.xy * b1 + side * b2 * 0.7) * a * a * g * 0.75;
  p.y += a * a * (0.12 + g) * b2 * 0.45 - a * g * 0.07;
  float tip = leaf.z < 8.5 || leaf.z > 30.5 ? leaf.y : 0.0;
  float ph = uTime * 3.9 + sway.y * 7.0 + dot(wp, vec3(2.3, 1.7, 1.9));
  float fl = g * (0.35 + br.w);
  p += vec3(sin(ph), 0.8 * sin(ph * 1.31 + 1.0), cos(ph * 0.9)) * tip * fl * (leaf.z > 30.5 ? 0.007 : 0.022);
  return fl;
}
`;

/** Fragment functions; goes after the varyings (vLeaf, vPW, vNW) and vColor's own chunk. */
export const FOLIAGE_PARS = /* glsl */`
uniform sampler2D uFolNoise;
float ppFol = 0.0;          // 1: lit as a leaf
float ppThru = 0.0;         // how much light passes through it
float ppBark = 0.0;
vec3 ppTilt = vec3(0.0);    // the leaf's own lean off the crown's normal (world)
float ppBarkH = 0.0;
float ppGlow = 1.0;         // how much of the warm bounce (aEmit) this leaf catches

void ppFoliageColor(inout vec3 col, vec4 L, vec3 pw, vec3 nw, vec3 vp) {
  float k = floor(L.z + 0.5);
  if (k < 0.5) return;
  if (ppIsCard(k)) {
    vec4 t = ppLeaf(L.xyz);
    // a spray seen edge-on thins away leaf by leaf instead of showing as a streak
    vec3 fN = cross(dFdx(vp), dFdy(vp));
    float edge = abs(dot(fN, vp)) / max(length(fN) * length(vp), 1e-9);
    if (t.a < 0.5 + 0.5 * (1.0 - smoothstep(0.1, 0.42, edge))) discard;
    float wood = 1.0 - smoothstep(0.12, 0.24, t.r);
    float petal = (k > 3.5 && k < 4.5) || (k > 33.5 && k < 35.5) ? 1.0 : 0.0;
    vec3 c = col * mix(0.2 + 1.25 * t.r, k > 30.5 ? 0.12 + 1.05 * t.r : 0.6 + 0.5 * t.r, petal);
    // leaf by leaf a little warmer or cooler; one in a hundred is already turning
    float id = fract(t.g * 7.3 + t.b * 5.1);
    c *= mix(mix(vec3(0.94, 1.0, 0.95), vec3(1.18, 1.0, 0.68), id), vec3(1.0), petal);
    c = mix(c, vec3(0.24, 0.13, 0.03) * dot(col, vec3(4.0)), smoothstep(0.96, 0.99, t.r) * (1.0 - petal) * (k < 5.5 ? 0.8 : 0.0));
    if (k > 30.5) {
      // green stalks (and the small leaves of a flowering spray)
      vec3 g = petal > 0.5 ? vec3(0.062, 0.088, 0.034) : col * 0.9;
      col = mix(c, g * (0.35 + 6.0 * t.r), wood);
      ppThru = 0.8 - 0.4 * wood;
      ppGlow = 0.35 + 0.9 * t.r;
    } else {
      // some twigs stand out in the light, others hide in the bough: soft patches a hand or an
      // arm across, and the ones turned up toward the sky a little cooler and paler
      vec2 q = pw.xz * 0.21 + pw.y * vec2(0.17, -0.12);
      float patchy = texture2D(uFolNoise, q).r;
      c *= mix(0.62 + 0.76 * patchy, 1.0, petal * 0.6);
      c *= mix(vec3(1.0), vec3(0.97, 1.03, 1.12) * 1.14, clamp(nw.y, 0.0, 1.0) * (1.0 - petal));
      col = mix(c, vec3(0.045, 0.034, 0.027), wood);
      ppThru = (k > 5.5 && k < 6.5 ? 0.3 : 1.0) * (1.0 - wood);
      ppGlow = 0.4 + 0.9 * t.r;
    }
    ppFol = 1.0;
    float shim = sin(uTime * 3.3 + id * 40.0 + dot(pw, vec3(1.1, 0.7, 0.9))) * L.w;
    ppTilt = vec3(t.g - 0.5, (t.r - 0.6) * 0.5 + shim * 0.14, t.b - 0.5) * 1.9;
  } else if (k < 9.5) {
    ppFol = 1.0; ppThru = 0.75;
  } else if (k < 18.5) {
    ppGlow = 0.5;
    // the leaves of the atlas' dense middle, mirrored end to end over the surface
    vec3 an = abs(nw);
    vec2 wp = an.x > an.y && an.x > an.z ? pw.zy : (an.y > an.z ? pw.xz : pw.xy);
    bool hedge = k > 11.5 && k < 12.5;
    vec2 m = abs(fract(wp * (hedge ? 1.9 : 0.55)) * 2.0 - 1.0);
    vec2 cell = vec2(0.2, 0.28) + m * vec2(0.6, 0.55);
    vec4 t = hedge ? texture2D(uPlantTex, ppPlantUv(cell, 32.0)) : texture2D(uLeafTex, ppLeafUv(cell, k - 10.0));
    // a bough's heart has holes; a clipped hedge does not
    if (t.a < 0.4 && !hedge) discard;
    float leafy = smoothstep(0.42, 0.56, t.a);
    col *= mix(k > 11.5 && k < 12.5 ? 0.55 : 0.4, 0.42 + 0.9 * t.r, leafy);
    ppFol = 1.0; ppThru = 0.22 * leafy;
    ppTilt = vec3(t.g - 0.5, 0.0, t.b - 0.5) * 1.3 * leafy;
  } else {
    ppBark = 1.0;
    vec4 a = texture2D(uFolNoise, L.xy * vec2(1.0, 0.45));
    vec4 b = texture2D(uFolNoise, L.xy * vec2(2.0, 1.1) + 0.37);
    if (k < 21.5) {
      // plane tree: thin plates peel away, olive and grey over cream
      float p1 = smoothstep(0.47, 0.53, a.r + (b.g - 0.5) * 0.25), p2 = smoothstep(0.52, 0.57, b.r + (a.g - 0.5) * 0.3);
      vec3 c = mix(vec3(0.34, 0.31, 0.21), vec3(0.17, 0.165, 0.11), p1);
      col *= mix(c, vec3(0.115, 0.1, 0.075), p2 * 0.8) * (0.8 + 0.4 * b.g) * 1.25;
      ppBarkH = (p1 + p2) * 0.006 + b.g * 0.003;
    } else if (k < 22.5) {
      // long broken ridges
      vec4 r1 = texture2D(uFolNoise, L.xy * vec2(3.0, 0.42) + (a.rg - 0.5) * 0.1);
      float h = smoothstep(0.02, 0.5, r1.b) * (0.75 + 0.5 * b.g);
      col *= 0.42 + 0.8 * h;
      ppBarkH = h * 0.022;
    } else if (k < 23.5) {
      // cherry: satin, wrapped in fine horizontal lenticels
      vec4 r1 = texture2D(uFolNoise, L.xy * vec2(0.5, 4.6));
      float l = smoothstep(0.56, 0.66, r1.r);
      col *= mix(0.9 + 0.6 * a.r, 2.6, l * 0.6);
      ppBarkH = l * 0.004 + b.g * 0.003;
    } else {
      float h = smoothstep(0.0, 0.3, texture2D(uFolNoise, L.xy * vec2(1.0, 0.7)).b);
      col *= 0.5 + 0.62 * h * (0.7 + 0.6 * b.g);
      ppBarkH = h * 0.012;
    }
  }
}

void ppFoliageNormal(inout vec3 n, vec3 vp, float face) {
  if (ppFol > 0.5) {
    n = normalize(n + mat3(viewMatrix) * ppTilt);
  } else if (ppBark > 0.5) {
    // bump from the bark's height, faded before it gets finer than a pixel
    float px = length(fwidth(vp));
    vec3 sx = dFdx(-vp), sy = dFdy(-vp);
    vec2 dh = vec2(dFdx(ppBarkH), dFdy(ppBarkH)) * (1.0 - smoothstep(0.012, 0.05, px));
    vec3 r1 = cross(sy, n), r2 = cross(n, sx);
    float det = dot(sx, r1) * face;
    n = normalize(abs(det) * n - sign(det) * (dh.x * r1 + dh.y * r2) + n * 1e-9);
  }
}
`;

/** The leaf's response to a lamp or the sun (directLight.color already carries its shadow). */
export const FOLIAGE_LIGHT = /* glsl */`
vec3 ppThruColor(vec3 alb) {
  // chlorophyll passes yellow-green; petals pass their own colour
  float green = clamp((alb.g - alb.r) / max(alb.g, 1e-4) * 3.0, 0.0, 1.0);
  return alb * mix(vec3(1.0, 0.93, 0.9), vec3(2.1, 1.55, 0.5), green);
}
void RE_Direct_Foliage(const in IncidentLight light, const in vec3 P, const in vec3 N, const in vec3 V, const in vec3 ccN,
  const in PhysicalMaterial material, inout ReflectedLight rl) {
  if (ppFol < 0.5) { RE_Direct_Physical(light, P, N, V, ccN, material, rl); return; }
  vec3 Ld = light.direction;
  float nl = dot(N, Ld);
  float front = clamp((nl + 0.25) / 1.25, 0.0, 1.0);
  // through the leaf: from any side the sun is not on, most of all straight toward it
  float vl = clamp(dot(-V, Ld), 0.0, 1.0);
  float thru = ppThru * clamp(0.62 - 0.5 * nl, 0.0, 1.0) * (0.5 + 1.5 * vl * vl * vl);
  rl.directDiffuse += light.color * RECIPROCAL_PI * (material.diffuseColor * front + ppThruColor(material.diffuseColor) * thru);
  // the wax on the leaf: a broad, soft gloss
  vec3 H = normalize(Ld + V + vec3(1e-5));
  float nh = clamp(dot(N, H), 0.0, 1.0), vh = clamp(dot(V, H), 0.0, 1.0);
  float fr = 0.04 + 0.5 * pow(1.0 - vh, 5.0);
  rl.directSpecular += light.color * fr * pow(nh, 18.0) * 0.8 * clamp(nl * 4.0, 0.0, 1.0) * step(0.2, ppThru);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Foliage
`;

/** After three's lights_fragment_maps: the sky behind a leaf shines through it too. */
export const FOLIAGE_SKY = /* glsl */`
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
if (ppFol > 0.5) iblIrradiance += getIBLIrradiance(-geometryNormal) * (0.22 + 0.62 * ppThru);
#endif
`;
