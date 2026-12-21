// Shared world materials. All are three's standard (lit, fogged) materials,
// extended with onBeforeCompile, so the atmosphere's lights and fog apply.
//
//  facade  – walls with a procedural window shader: per-window curtains,
//            a parallax interior (room box), lit/unlit by palette.windowGlow,
//            warm emissive for bloom, sky reflections in the glass.
//  props   – vertex-coloured trims, roofs, trees, ground, street furniture,
//            with a per-vertex emissive (bulbs scale with palette.streetLights).
//  cloth   – laundry and curtains, swaying in the breeze.
//  water   – river and fountains, gently rippled.
//  pools   – additive light pools under street lamps at night.
//  birds   – instanced silhouettes with flapping wings.
//  petals  – drifting blossom petals.
//  smoke   – soft camera-facing chimney wisps (instanced, faded per instance).
//
// The breeze: a small grid of breezeAt() samples around the view (uBreeze,
// refreshed every frame) that the vertex shaders interpolate, so laundry,
// flags, awnings and tree crowns all lean with the same air the plane feels.
import {
  MeshStandardMaterial, MeshBasicMaterial, MeshDepthMaterial, Color, DoubleSide, AdditiveBlending,
  Vector3, Vector4,
} from 'three';
import { WIN_Y0 } from './landmarks.js';
import { breezeAt } from '../core/breeze.js';
import { noiseTexture } from '../core/noiseTex.js';
import { translucency, PETAL_VERTEX, SMOKE_FRAGMENT } from './shaders/wind.js';

/** Breeze grid: N x N samples, SPACING m apart, centred on the view. */
export const BREEZE_N = 7;
export const BREEZE_SPACING = 48;

/**
 * A grid of breeze samples (dir.x, dir.z, strength, gust) around a centre.
 * `vecs` and `origin` (x0, z0, spacing) feed the shader uniforms directly;
 * `sample` is the CPU mirror of the GLSL lookup (bilinear, clamped).
 */
export function createBreezeField(fn = breezeAt) {
  const N = BREEZE_N, S = BREEZE_SPACING;
  const vecs = Array.from({ length: N * N }, () => new Vector4(0, -1, 0, 0));
  const origin = new Vector3(0, 0, S);
  const tmp = { dir: new Vector3(), strength: 0, gust: 0 };
  return {
    vecs, origin,
    /** Resample around (cx, cz) at time t. The grid snaps to its spacing (no swimming). */
    update(cx, cz, t) {
      if (!Number.isFinite(cx) || !Number.isFinite(cz)) return; // keep the last good grid
      const x0 = Math.round(cx / S) * S - S * (N - 1) / 2;
      const z0 = Math.round(cz / S) * S - S * (N - 1) / 2;
      origin.set(x0, z0, S);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const b = fn(x0 + i * S, z0 + j * S, t, tmp);
          vecs[j * N + i].set(b.dir.x, b.dir.z, b.strength, b.gust);
        }
      }
    },
    /** Bilinear sample at (x, z) into out = {x: dir.x, z: dir.z, strength, gust}. */
    sample(x, z, out = { x: 0, z: 0, strength: 0, gust: 0 }) {
      // NaN in: the grid's centre (Math.min/max would pass NaN through to an undefined index)
      const gx = Number.isFinite(x) ? Math.min(N - 1.001, Math.max(0, (x - origin.x) / S)) : (N - 1) / 2;
      const gz = Number.isFinite(z) ? Math.min(N - 1.001, Math.max(0, (z - origin.y) / S)) : (N - 1) / 2;
      const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
      const a = vecs[j * N + i], b = vecs[j * N + i + 1], c = vecs[(j + 1) * N + i], d = vecs[(j + 1) * N + i + 1];
      const w00 = (1 - fx) * (1 - fz), w10 = fx * (1 - fz), w01 = (1 - fx) * fz, w11 = fx * fz; // no per-call closures
      out.x = a.x * w00 + b.x * w10 + c.x * w01 + d.x * w11;
      out.z = a.y * w00 + b.y * w10 + c.y * w01 + d.y * w11;
      out.strength = a.z * w00 + b.z * w10 + c.z * w01 + d.z * w11;
      out.gust = a.w * w00 + b.w * w10 + c.w * w01 + d.w * w11;
      return out;
    },
  };
}

const BREEZE_GLSL = /* glsl */`
uniform vec4 uBreeze[${BREEZE_N * BREEZE_N}];
uniform vec3 uBreezeO;
uniform float uTime;
// (dir.x, dir.z, strength, gust) at a world xz, bilinear over the sample grid
vec4 ppBreeze(vec2 p) {
  vec2 g = clamp((p - uBreezeO.xy) / uBreezeO.z, vec2(0.0), vec2(${(BREEZE_N - 1.001).toFixed(3)}));
  vec2 i = floor(g);
  vec2 f = g - i;
  int k = int(i.y) * ${BREEZE_N} + int(i.x);
  vec4 a = uBreeze[k], b = uBreeze[k + 1], c = uBreeze[k + ${BREEZE_N}], d = uBreeze[k + ${BREEZE_N + 1}];
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;

const HASH = /* glsl */`
float ppHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float ppNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(ppHash(i), ppHash(i + vec2(1.0, 0.0)), f.x),
             mix(ppHash(i + vec2(0.0, 1.0)), ppHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// NaN / Inf / absurd: the comparison is false for NaN even where isnan is optimised away
bool ppBad(vec3 v) {
  return any(isnan(v)) || any(isinf(v)) || !(abs(v.x) + abs(v.y) + abs(v.z) < 1e4);
}
`;

/**
 * Foliage (aLeaf = (u, v, kind)). Kinds 1-5 are cards, each cut here into a
 * dense cluster of small leaves (or blossoms): 1 plane (palmate lobes),
 * 2 linden (broad heart), 3 spreading broadleaf (ovate), 4 cherry (five-petal
 * blossoms, a few green leaves), 5 poplar (small, round). Kinds 11-15: a solid
 * leafy shell (a crown's inside, a hedge) drawn with the same leaves, mapped
 * from world position, nothing cut. 9: solid foliage, foliage lighting only.
 * ppLeafAt returns (inside, per-leaf random, vein / centre shade, green leaf in blossom).
 */
export const LEAF_GLSL = `
vec4 ppLeafAt(vec2 g, float kind, float N, bool disc) {
  // the four cells round this point (leaves reach under a cell from their centre)
  vec2 cell = floor(g - 0.5);
  vec4 res = vec4(0.0, 0.0, 1.0, 0.0);
  float top = -1.0;
  for (int j = 0; j <= 1; j++) {
    for (int i = 0; i <= 1; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      vec4 h = fract(sin(vec4(dot(c, vec2(127.1, 311.7)), dot(c, vec2(269.5, 183.3)),
                              dot(c, vec2(419.2, 371.9)), dot(c, vec2(91.7, 57.3))) + kind * 3.1) * 43758.5453);
      vec2 ctr = c + 0.5 + (h.xy - 0.5) * 0.5;
      // a card: leaves only inside a ragged disc, a few small gaps for the sky
      if (disc && (length(ctr / N - 0.5) > 0.47 - h.w * 0.1 || h.w < 0.03)) continue;
      if (h.y <= top) continue;
      vec2 d = g - ctr;
      float ang = h.z * 6.2832;
      float ca = cos(ang), sa = sin(ang);
      vec2 q = vec2(ca * d.x + sa * d.y, -sa * d.x + ca * d.y) / (0.95 + 0.3 * h.x);
      float inside = 0.0, vein = 1.0, green = 0.0;
      if (kind < 1.5) {
        // plane: a palmate leaf, five pointed lobes round a short stalk
        float th = atan(q.x, q.y), r = length(q);
        float lob = 0.3 + 0.24 * pow(abs(cos(th * 2.5)), 2.5);
        inside = step(r, lob) * step(-0.3, q.y);
        vein = 0.9 + 0.1 * smoothstep(0.0, 0.25, abs(sin(th * 2.5)));
      } else if (kind > 3.5 && kind < 4.5 && h.x > 0.15) {
        // a blossom: five round petals and a deeper centre
        float th = atan(q.x, q.y), r = length(q);
        inside = step(r, 0.32 * (0.62 + 0.38 * pow(abs(cos(th * 2.5)), 0.5)));
        vein = mix(0.75, 1.05, smoothstep(0.04, 0.11, r));
      } else {
        // an ovate leaf along +y: broad heart (linden), ovate, small round (poplar)
        float W = kind < 2.5 ? 0.36 : kind < 3.5 ? 0.25 : kind < 4.5 ? 0.2 : 0.34;
        float t = q.y + 0.48;
        float w = W * pow(max(sin(3.1416 * clamp(t, 0.0, 1.0)), 0.0), kind < 2.5 ? 0.55 : 0.8);
        if (kind < 2.5) w *= 1.0 + 0.3 * pow(1.0 - clamp(t, 0.0, 1.0), 3.0);
        inside = step(0.0, t) * step(t, 1.0) * step(abs(q.x), w);
        vein = 0.9 + 0.1 * smoothstep(0.0, 0.035, abs(q.x));
        green = (kind > 3.5 && kind < 4.5) ? 1.0 : 0.0;
      }
      if (inside > 0.5) { res = vec4(1.0, h.y, vein, green); top = h.y; }
    }
  }
  return res;
}
// leaves across a card: cells per card by kind (cards are ~1 m: leaves ~10-15 cm)
float ppLeafN(float kind) { return kind < 1.5 ? 7.0 : kind < 2.5 ? 8.0 : kind < 3.5 ? 8.0 : kind < 4.5 ? 9.0 : 10.0; }
vec4 ppLeaf(vec3 L) {
  float kind = floor(L.z + 0.5);
  float N = ppLeafN(kind);
  return ppLeafAt(L.xy * N, kind, N, true);
}
`;

export function createMaterials() {
  const U = {
    uTime: { value: 0 },
    uGlow: { value: 0 },          // palette.windowGlow
    uLights: { value: 0 },        // palette.streetLights
    uRun: { value: Math.random() * 100 },
    uSky: { value: new Color(0xffd49a) },
    uSkyTop: { value: new Color(0x7fa6d6) },
    uSun: { value: new Color(0xffc77a) },
    uFogDensity: { value: 0.0035 },
    uBreeze: { value: null },
    uBreezeO: { value: null },
  };
  const breeze = createBreezeField();
  U.uBreeze.value = breeze.vecs;
  U.uBreezeO.value = breeze.origin;
  breeze.update(0, 0, 0);

  // ---------------------------------------------------------------- facade
  const facade = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  facade.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uGlow: U.uGlow, uRun: U.uRun, uSky: U.uSky, uSkyTop: U.uSkyTop });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFacade;
attribute vec4 aWin;
varying vec4 vFacade;
varying vec4 vWin;
varying vec3 vWPos;
varying vec3 vWNrm;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vFacade = aFacade;
vWin = aWin;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform float uGlow;
uniform float uRun;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec4 vFacade;
varying vec4 vWin;
varying vec3 vWPos;
varying vec3 vWNrm;
${HASH}
const vec3 CURTAINS[6] = vec3[6](
  vec3(0.93, 0.80, 0.62), vec3(0.85, 0.42, 0.32), vec3(0.95, 0.90, 0.80),
  vec3(0.42, 0.55, 0.48), vec3(0.78, 0.55, 0.62), vec3(0.55, 0.58, 0.78));
float fWin = 0.0;
vec3 fEmit = vec3(0.0);
`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{
  vec2 uv = vFacade.xy;
  float bay = vFacade.z, fh = vFacade.w;
  float seed = vWin.x, winW = vWin.y, winH = vWin.z, style = vWin.w;
  vec2 cell = floor(uv);
  vec2 f = fract(uv);
  float h1 = ppHash(cell + seed * 0.0173);
  float h2 = ppHash(cell.yx * 1.31 + seed * 0.0291 + 7.1);
  float h3 = ppHash(cell * 0.71 + seed * 0.0517 + 13.7);
  float hb = ppHash(vec2(seed * 0.013, 3.3));          // per building
  // style carries extra bits in its fraction: 0.1 * material + 0.05 * shopfront
  float kBits = floor((style - floor(style)) * 20.0 + 0.5);
  float matId = floor(kBits * 0.5 + 0.01);           // 0 stucco, 1 brick, 2 stone, 3 glass
  bool shopBit = mod(kBits, 2.0) > 0.5;
  bool shop = (style > 2.5 || shopBit) && cell.y < 1.0;
  bool glass = style > 1.5 && style < 2.5;
  bool shutter = (style > 0.5 && style < 1.5) || (style < 0.5 && matId < 0.5 && hb > 0.62);

  float wx0 = 0.5 - winW * 0.5, wx1 = 0.5 + winW * 0.5;
  float wy0 = ${WIN_Y0.toFixed(3)}, wy1 = ${WIN_Y0.toFixed(3)} + winH;
  if (shop) { wx0 = 0.07; wx1 = 0.93; wy0 = 0.06; wy1 = 0.80; }
  if (cell.y < 0.0) { wx0 = 2.0; wx1 = 2.0; }   // below the base: plinth
  vec2 fw = max(fwidth(uv), vec2(1e-4));
  float mx = smoothstep(wx0 - fw.x, wx0 + fw.x, f.x) * (1.0 - smoothstep(wx1 - fw.x, wx1 + fw.x, f.x));
  float my = smoothstep(wy0 - fw.y, wy0 + fw.y, f.y) * (1.0 - smoothstep(wy1 - fw.y, wy1 + fw.y, f.y));
  float win = mx * my;

  vec3 wall = diffuseColor.rgb;
  // painterly wall: soft vertical weathering, a touch darker near the street
  float grime = 0.86 + 0.14 * smoothstep(0.0, 2.5, vWPos.y) - 0.05 * ppHash(vec2(cell.x, 0.0) + seed);
  wall *= grime;
  // wall material, in metres along the wall; detail fades out before it can alias
  if (!glass) {
    vec2 wm = vec2(uv.x * bay, vWPos.y);
    float px = max(fwidth(wm.x), fwidth(wm.y));
    if (matId > 0.5 && matId < 1.5) {
      // brick: running bond, per-brick tone, pale mortar
      float k = 1.0 - smoothstep(0.012, 0.035, px);
      float row = floor(wm.y / 0.077);
      float bxp = wm.x / 0.23 + 0.5 * mod(row, 2.0);
      float bid = ppHash(vec2(floor(bxp), row) + seed * 0.37);
      vec2 bf = vec2(fract(bxp), fract(wm.y / 0.077));
      float mortar = max(1.0 - smoothstep(0.0, 0.12, bf.y), 1.0 - smoothstep(0.0, 0.05, bf.x));
      vec3 bc = wall * (0.82 + 0.3 * bid) * mix(vec3(1.0), vec3(1.06, 0.95, 0.9), step(0.8, bid));
      wall = mix(wall * 0.97, bc, k);
      wall = mix(wall, mix(wall, vec3(0.86, 0.82, 0.75), 0.55), mortar * k * 0.8);
      wall *= 0.97 + 0.06 * ppNoise(wm * vec2(0.6, 0.9) + seed);
    } else if (matId > 1.5 && matId < 2.5) {
      // dressed stone: ashlar courses, rusticated on the ground floor
      float k = 1.0 - smoothstep(0.03, 0.09, px);
      float ch = cell.y < 1.0 ? 0.5 : 0.42;
      float row = floor(wm.y / ch);
      float sxp = wm.x / 0.95 + 0.5 * mod(row, 2.0);
      float sid = ppHash(vec2(floor(sxp), row) + seed * 0.53);
      vec2 sf = vec2(fract(sxp), fract(wm.y / ch));
      float jw = cell.y < 1.0 ? 0.09 : 0.035;
      float joint = max(1.0 - smoothstep(0.0, jw, sf.y), 1.0 - smoothstep(0.0, jw * 0.45, sf.x));
      wall = mix(wall, wall * (0.9 + 0.18 * sid), k);
      wall = mix(wall, wall * 0.68, joint * k);
      wall *= 0.95 + 0.08 * ppNoise(wm * 1.7 + seed);
    } else {
      // stucco: soft patchy plaster, rain streaks under the sills
      float n = ppNoise(wm * 0.55 + seed) * 0.6 + ppNoise(wm * 2.1 + seed * 1.3) * 0.4;
      wall *= 0.93 + 0.12 * n;
      float under = step(wx0, f.x) * step(f.x, wx1) * (1.0 - smoothstep(0.0, wy0, f.y));
      float streak = 0.5 + 0.5 * sin(f.x * 37.0 + h1 * 9.0);
      wall *= 1.0 - 0.07 * under * streak * step(1.0, cell.y) * step(0.35, h2);
    }
  }
  // horizontal floor line + frames + sills (light stone)
  float fr = 0.035;
  float frameMask = smoothstep(wx0 - fr - fw.x, wx0 - fr + fw.x, f.x) * (1.0 - smoothstep(wx1 + fr - fw.x, wx1 + fr + fw.x, f.x))
                  * smoothstep(wy0 - fr * 1.6 - fw.y, wy0 - fr * 1.6 + fw.y, f.y) * (1.0 - smoothstep(wy1 + fr - fw.y, wy1 + fr + fw.y, f.y));
  vec3 trim = mix(vec3(0.92, 0.88, 0.80), wall * 1.25, 0.35);
  if (glass) {
    // curtain wall: slim mullions, reflective spandrels
    trim = vec3(0.62, 0.64, 0.68);
    wall = mix(wall * 0.55, uSkyTop * 0.35 + wall * 0.25, 0.5);
  }
  vec3 col = mix(wall, trim, clamp(frameMask - win, 0.0, 1.0));
  // lintels over punched windows (a stone band with a keystone), none on shops / glass
  if (!glass && !shop && cell.y >= 1.0) {
    float lx = smoothstep(wx0 - fr - 0.05 - fw.x, wx0 - fr - 0.05 + fw.x, f.x) * (1.0 - smoothstep(wx1 + fr + 0.05 - fw.x, wx1 + fr + 0.05 + fw.x, f.x));
    float ly0 = wy1 + fr, ly1 = wy1 + fr + 0.075;
    float lyy = smoothstep(ly0 - fw.y, ly0 + fw.y, f.y) * (1.0 - smoothstep(ly1 - fw.y, ly1 + fw.y, f.y));
    float key = step(abs(f.x - 0.5), 0.03) * step(wy1, f.y) * step(f.y, ly1 + 0.02);
    vec3 lintel = matId > 0.5 && matId < 1.5 ? mix(wall * 0.85, trim, 0.35) : trim * 1.02;
    col = mix(col, lintel, clamp(max(lx * lyy, key), 0.0, 1.0) * (1.0 - win));
  }
  // shutters beside windows (old town)
  if (shutter && cell.y >= 1.0) {
    float sw = winW * 0.5 + 0.02;
    float inY = step(wy0, f.y) * step(f.y, wy1);
    float sh = inY * (step(wx0 - sw, f.x) * step(f.x, wx0 - 0.01) + step(wx1 + 0.01, f.x) * step(f.x, wx1 + sw));
    vec3 shCol = mix(vec3(0.27, 0.45, 0.38), vec3(0.30, 0.42, 0.62), step(0.5, hb));
    shCol = mix(shCol, vec3(0.62, 0.36, 0.22), step(0.8, hb));
    float slats = 0.85 + 0.15 * step(0.5, fract(f.y * fh * 5.0));
    if (h3 < 0.18) { sh = 0.0; win *= 1.0; }
    col = mix(col, shCol * slats, sh);
    if (h3 < 0.18) { col = mix(col, shCol * slats, win); win = 0.0; } // closed
  }

  // ---- the room behind the glass (a small interior box, ray-cast)
  vec3 N = normalize(vWNrm);
  // a flat face (a roof drawn with the facade material, far massing): plain wall, no windows,
  // and a safe tangent (cross(up, N) is zero there: normalizing it was NaN, which bloom spreads)
  vec3 Tc = cross(vec3(0.0, 1.0, 0.0), N);
  vec3 T = dot(Tc, Tc) > 1e-6 ? normalize(Tc) : vec3(1.0, 0.0, 0.0);
  if (abs(N.y) > 0.7) { col = wall * 0.9; win = 0.0; }
  vec3 V = normalize(cameraPosition - vWPos);
  float vz = clamp(dot(V, N), 0.06, 1.0); // two unit vectors can dot to 1.0000001
  vec2 winM = vec2((wx1 - wx0) * bay, (wy1 - wy0) * fh);
  vec2 wp = vec2((f.x - wx0) / max(wx1 - wx0, 1e-3), (f.y - wy0) / max(wy1 - wy0, 1e-3));
  vec3 ro = vec3((wp.x - 0.5) * winM.x, wp.y * winM.y, 0.0);
  vec3 rd = normalize(vec3(-dot(V, T), -dot(V, vec3(0.0, 1.0, 0.0)), vz));
  float roomW = winM.x * 0.5 + 0.9 + h2 * 1.2;
  float floorY = -wy0 * fh, ceilY = (1.0 - wy0) * fh - 0.15;
  float depth = 3.0 + h1 * 2.5;
  if (shop) { roomW = winM.x * 0.5 + 0.4; depth = 5.0; }
  float tx = (sign(rd.x) * roomW - ro.x) / (abs(rd.x) > 1e-4 ? rd.x : 1e-4);
  float ty = ((rd.y < 0.0 ? floorY : ceilY) - ro.y) / (abs(rd.y) > 1e-4 ? rd.y : 1e-4);
  float tz = depth / rd.z;
  float t = min(min(abs(tx), abs(ty)), tz);
  vec3 hp = ro + rd * t;
  vec3 roomTint = mix(vec3(0.95, 0.78, 0.58), vec3(0.85, 0.70, 0.62), h2);
  roomTint = mix(roomTint, vec3(0.70, 0.78, 0.86), step(0.82, h3));
  if (glass) roomTint = vec3(0.86, 0.88, 0.92);
  vec3 room;
  float surf;
  if (t == tz) { // back wall, with a picture or a shelf
    room = roomTint * 0.85;
    vec2 bp = vec2(hp.x, hp.y - floorY);
    float pic = step(abs(bp.x - (h1 - 0.5) * 1.2), 0.35) * step(abs(bp.y - 1.6), 0.25);
    room = mix(room, mix(vec3(0.45, 0.32, 0.28), vec3(0.32, 0.42, 0.55), h3), pic * (1.0 - float(glass)));
    float sofa = step(bp.y, 0.75) * step(abs(bp.x + (h2 - 0.5)), 0.9);
    room = mix(room, mix(vec3(0.35, 0.25, 0.22), vec3(0.28, 0.34, 0.42), h1), sofa);
    surf = 0.8;
  } else if (t == abs(ty)) {
    if (rd.y < 0.0) { room = mix(vec3(0.42, 0.27, 0.17), vec3(0.55, 0.45, 0.38), h3); surf = 0.55; }
    else { room = vec3(0.95, 0.92, 0.86); surf = 1.0;
      if (glass) room *= 0.8 + 0.6 * step(0.7, fract(hp.z * 0.6)); }
  } else { room = roomTint * 0.7; surf = 0.65; }
  // lamp light pooling near the ceiling / a lamp spot
  float depthFade = exp(-hp.z * 0.22);
  float lampSpot = exp(-dot(hp.xy - vec2((h2 - 0.5) * roomW, ceilY - 0.6), hp.xy - vec2((h2 - 0.5) * roomW, ceilY - 0.6)) * 0.6);

  // lit or not: by palette.windowGlow, per window, plus per-run variation
  float hr = ppHash(cell * 1.7 + seed * 0.011 + uRun);
  float litChance = (shop ? 0.08 + 0.85 * uGlow : 0.03 + 0.62 * uGlow);
  if (glass) litChance = 0.05 + 0.55 * uGlow;
  float lit = smoothstep(hr - 0.025, hr + 0.025, litChance);
  vec3 lampCol = mix(vec3(1.0, 0.72, 0.42), vec3(1.0, 0.82, 0.58), h1);
  if (glass) lampCol = mix(vec3(0.95, 0.92, 0.85), vec3(1.0, 0.85, 0.65), h3);
  float glowK = mix(1.1, 2.0, uGlow) * (0.75 + 0.5 * h3);
  vec3 roomLit = room * lampCol * (0.55 + 0.9 * lampSpot) * surf * (0.55 + 0.45 * depthFade) * glowK;
  vec3 roomDark = room * 0.05 * surf;

  // curtains (in the window plane): drawn to the sides, some sheers
  float cl = h3 * 0.38, cr = fract(h3 * 7.3) * 0.38;
  if (shop || glass) { cl = 0.0; cr = 0.0; }
  float folds = 0.82 + 0.18 * sin(wp.x * 70.0 + h1 * 6.0);
  float curtain = 1.0 - step(cl, wp.x) * step(wp.x, 1.0 - cr);
  vec3 cCol = CURTAINS[int(mod(floor(h1 * 6.0 + hb * 3.0), 6.0))];
  float sheer = (!shop && !glass && h2 > 0.72) ? 0.55 : 0.0; // a sheer across the whole window

  // glass: reflection of the sky, strongest at grazing angles and on dark windows
  float fres = 0.18 + 0.82 * pow(max(1.0 - vz, 0.0), 4.0);
  vec3 refl = mix(uSky, uSkyTop, clamp(wp.y * 0.8 + 0.2, 0.0, 1.0));

  vec3 glassAlb = mix(roomDark, vec3(0.02, 0.025, 0.035), 0.5);
  vec3 em = mix(vec3(0.0), roomLit, lit);
  // curtains: diffuse cloth, back-lit when the room is lit
  glassAlb = mix(glassAlb, cCol * folds * 0.75, curtain);
  em = mix(em, cCol * folds * lampCol * 0.9 * glowK * lit, curtain);
  glassAlb = mix(glassAlb, cCol * 0.6, sheer * (1.0 - curtain));
  em = mix(em, mix(em, cCol * lampCol * glowK * 0.8, 0.7) , sheer * (1.0 - curtain) * lit);
  // muntins: a cross on punched windows
  if (!shop && !glass) {
    float mt = (1.0 - step(0.022, abs(wp.x - 0.5))) + (1.0 - step(0.03, abs(wp.y - 0.62)));
    mt = clamp(mt, 0.0, 1.0);
    glassAlb = mix(glassAlb, trim * 0.9, mt);
    em *= 1.0 - mt;
  }
  if (glass) em *= 0.7;
  em += refl * fres * ((glass ? 0.6 : 0.42) - 0.3 * lit) * (1.0 - curtain * 0.7);

  col = mix(col, glassAlb, win);
  diffuseColor.rgb = col;
  fWin = win;
  // NaN-proof: a wall pixel never takes the window path's emission (NaN * 0 is NaN),
  // and a bad value anywhere falls back to the plain wall (bloom would spread it over the frame)
  fEmit = win > 0.0 ? em * win : vec3(0.0);
  if (ppBad(fEmit) || ppBad(col)) { fEmit = vec3(0.0); diffuseColor.rgb = wall; fWin = 0.0; }
}
`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.2, fWin);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += fEmit;`);
  };
  facade.customProgramCacheKey = () => 'pp-facade-4';

  // ----------------------------------------------------------------- props
  const props = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  props.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uLights: U.uLights, uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uSky: U.uSky, uSkyTop: U.uSkyTop,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
attribute vec4 aEmit;
attribute vec2 aSway;   // (amount, phase): tree crowns, awning valances
attribute float aPart;  // pedestrians: 1 bag, 2 umbrella, 3/4 legs, 5 skin, 6 hair, 7 own colour, 8 legwear,
                        // 9 long hair, 10 skirt, 11 scarf, 12 coat, 13 bun (see the vertex code)
attribute vec4 aPed;    // per instance: (variant, phase, stride rate, -)
attribute vec3 aLeaf;   // foliage: card uv and leaf kind (see LEAF_GLSL)
varying vec3 vLeaf;
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (aSway.x > 0.0) {
  vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec4 br = ppBreeze(wp0.xz);
  float push = br.z * (0.55 + 0.9 * br.w);
  float fl = sin(uTime * (1.1 + 1.9 * br.z) + aSway.y + dot(wp0.xz, vec2(0.23, 0.17)))
           + 0.4 * sin(uTime * (2.9 + 2.0 * br.z) + aSway.y * 1.7);
  transformed.xz += br.xy * aSway.x * (push * 0.75 + fl * 0.3 * push);
  transformed.y -= aSway.x * push * 0.08;
}
if (aPart > 0.5) {
  // aPed.w: the walker's look, packed: skin (2 bits), hair colour (2), legwear (2), style (2), scarf (1)
  float style = mod(floor(aPed.w / 64.0), 4.0);
  bool show = true;
  if (aPart > 2.5 && aPart < 4.5) {
    // legs swing about the hip
    float sgn = aPart < 3.5 ? 1.0 : -1.0;
    float a = sin(uTime * aPed.z + aPed.y) * sgn * 0.42 * step(0.01, aPed.z);
    float yy = transformed.y - 0.82;
    transformed.z += yy * sin(a);
    transformed.y = 0.82 + yy * cos(a);
  } else if (aPart < 2.5) {
    show = abs(aPart - aPed.x) < 0.1;                        // a bag or an umbrella: this one carries it?
  } else if (aPart > 8.5 && aPart < 9.5) {
    show = style > 0.5 && style < 2.5;                        // long hair
  } else if (aPart > 9.5 && aPart < 10.5) {
    show = style > 1.5 && style < 2.5;                        // a skirt
  } else if (aPart > 10.5 && aPart < 11.5) {
    show = mod(floor(aPed.w / 256.0), 2.0) > 0.5;             // a scarf
  } else if (aPart > 11.5 && aPart < 12.5) {
    show = style > 2.5;                                       // a long coat
  } else if (aPart > 12.5 && aPart < 13.5) {
    show = style > 2.5;                                       // a bun
  }
  if (!show) transformed *= 0.0;
}`)
      .replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
if (aPart > 2.5) {
  // the instance colour dresses the top (and a coat); skin, hair, legwear and accents
  // take their own tones from aPed.w, so a red jumper never tints a face
  float c = aPed.w;
  float sk = mod(c, 4.0), hc = mod(floor(c / 4.0), 4.0), lg = mod(floor(c / 16.0), 4.0);
  vec3 SKIN[4] = vec3[4](vec3(0.9, 0.66, 0.53), vec3(0.72, 0.49, 0.36), vec3(0.5, 0.32, 0.22), vec3(0.28, 0.17, 0.11));
  vec3 HAIR[4] = vec3[4](vec3(0.11, 0.06, 0.035), vec3(0.03, 0.028, 0.03), vec3(0.62, 0.46, 0.22), vec3(0.5, 0.48, 0.46));
  vec3 LEGS[4] = vec3[4](vec3(0.08, 0.13, 0.27), vec3(0.06, 0.06, 0.07), vec3(0.2, 0.17, 0.12), vec3(0.05, 0.06, 0.13));
  vec3 ACC[4] = vec3[4](vec3(0.62, 0.1, 0.08), vec3(0.75, 0.52, 0.1), vec3(0.08, 0.3, 0.24), vec3(0.85, 0.8, 0.7));
  vec3 tone = vec3(-1.0);
  if (aPart < 4.5 || (aPart > 7.5 && aPart < 8.5)) tone = LEGS[int(lg)];
  else if (aPart > 9.5 && aPart < 10.5) tone = ACC[int(mod(hc + lg + 1.0, 4.0))] * 0.75;
  else if (aPart < 5.5) tone = SKIN[int(sk)];
  else if (aPart < 6.5 || (aPart > 8.5 && aPart < 9.5) || aPart > 12.5) tone = HAIR[int(hc)];
  else if (aPart < 7.5) tone = vec3(1.0);
  else if (aPart > 10.5 && aPart < 11.5) tone = ACC[int(mod(hc + sk, 4.0))];
  if (tone.x >= 0.0) vColor.xyz = color.xyz * tone;
}
#endif`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vEmit = aEmit;
vLeaf = aLeaf;
vNW = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);
vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLights;
uniform float uTime;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec3 vLeaf;
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;
${LEAF_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float ppFol = step(0.5, vLeaf.z);
float ppRnd = 0.5;
float ppCut = step(0.5, vLeaf.z) * (step(vLeaf.z, 8.5) + step(10.5, vLeaf.z));
if (vLeaf.z > 0.5 && vLeaf.z < 8.5) {
  vec4 lf = ppLeaf(vLeaf);
  if (lf.x < 0.5) discard;
  // a card seen edge-on thins out (dithered by leaf) instead of showing a streak
  vec3 fN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
  if (abs(dot(fN, normalize(vViewPosition))) < 0.06 + 0.28 * lf.y) discard;
  ppRnd = lf.y;
  vec3 c = lf.w > 0.5 ? vec3(0.13, 0.26, 0.07) : diffuseColor.rgb;
  // gently dappled: each leaf its own value, a touch warmer or cooler, the odd early-autumn leaf
  c *= (0.88 + 0.24 * lf.y) * lf.z;
  c = mix(c, c * vec3(1.08, 1.05, 0.8), smoothstep(0.6, 1.0, lf.y) * 0.4);
  if (lf.y > 0.994 && lf.w < 0.5 && floor(vLeaf.z + 0.5) != 4.0) c = vec3(0.55, 0.3, 0.06) * dot(c, vec3(1.2));
  diffuseColor.rgb = c;
} else if (vLeaf.z > 10.5) {
  // a solid leafy shell: the same leaves mapped from the world position, dark between
  float kind = floor(vLeaf.z + 0.5) - 10.0;
  vec3 an = abs(vNW);
  vec2 wp = an.x > an.y && an.x > an.z ? vPW.zy : (an.y > an.z ? vPW.xz : vPW.xy);
  vec4 lf = ppLeafAt(wp * ppLeafN(kind) * 1.05, kind, 1.0, false);
  ppRnd = lf.y;
  diffuseColor.rgb *= lf.x > 0.5 ? (0.86 + 0.24 * lf.y) * lf.z : 0.64;
}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
if (ppFol > 0.5 && (vLeaf.z < 8.5 || vLeaf.z > 10.5)) {
  // each leaf tilts its own way: light breaks up over the crown
  vec3 jt = fract(vec3(ppRnd * 17.3, ppRnd * 31.7, ppRnd * 47.1)) - 0.5;
  normal = normalize(normal + jt * 0.7);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (ppFol > 0.5) {
  // foliage: a palette sky fill (crowns never go black at dusk) and light
  // through the leaves where the sun is behind them, strongest at the rim
  vec3 Vv = normalize(vViewPosition);
  float cut = ppCut; // cut leaves glow through; a solid shell only takes the fill
  // the fill takes the sky's brightness more than its hue: leaves stay green at blue hour
  vec3 skyF = mix(uSkyTop, uSky, 0.35);
  skyF = mix(vec3(dot(skyF, vec3(0.3, 0.5, 0.2))), skyF, 0.35);
  totalEmissiveRadiance += diffuseColor.rgb * skyF * (0.09 + 0.12 * cut);
#if NUM_DIR_LIGHTS > 0
  float back = pow(clamp(dot(-Vv, directionalLights[0].direction), 0.0, 1.0), 3.0);
  float rim = 1.0 - abs(dot(normal, Vv));
  vec3 sunC = directionalLights[0].color;
  sunC = mix(vec3(dot(sunC, vec3(0.3, 0.5, 0.2))), sunC, 0.6);
  totalEmissiveRadiance += diffuseColor.rgb * sunC * back * (0.25 + 0.75 * rim) * 0.4 * cut;
#endif
}
if (vEmit.a < 1.5) {
  totalEmissiveRadiance += vEmit.rgb * mix(1.0, 0.12 + uLights * 2.6, vEmit.a);
} else if (vEmit.a > 2.5) {
  // a falling sheet of water: soft streaks sliding down, a little sky in it
  float ang = atan(vPW.z - vEmit.b, vPW.x - vEmit.g);
  float fall = vPW.y * 2.6 + uTime * 2.2;
  float st = 0.5 + 0.5 * sin(ang * 19.0 + sin(ang * 7.0 + fall * 0.35) * 1.6 + sin(ang * 31.0 - fall * 0.2) * 0.5);
  float fl = 0.5 + 0.5 * sin(fall * 1.7 + ang * 9.0 + st * 2.0);
  float glint = smoothstep(0.55, 1.0, st) * (0.3 + 0.7 * fl);
  totalEmissiveRadiance += (mix(uSkyTop, uSky, 0.6) * 0.45 + vec3(0.62, 0.8, 0.86) * 0.3) * vEmit.r * (0.32 + 0.6 * glint);
} else {
  // a puddle / wet stone: the sky mirrored at grazing angles, lamp glints at dusk
  vec3 Vw = normalize(cameraPosition - vPW);
  float fres = 0.15 + 0.85 * pow(1.0 - clamp(Vw.y, 0.0, 1.0), 3.0);
  float rip = 0.5 + 0.5 * sin(vPW.x * 3.1 + vPW.z * 2.3);
  totalEmissiveRadiance += mix(uSkyTop, uSky, 0.55 + 0.25 * rip) * fres * 0.5 * vEmit.g
    + vec3(1.0, 0.72, 0.42) * uLights * vEmit.r * (0.6 + 0.6 * fres);
}`);
  };
  props.customProgramCacheKey = () => 'pp-props-6';
  // shadows from foliage cards follow the cut leaves, not the cards: a depth
  // material with the same cut, put on any props mesh that carries cards
  const leafDepth = new MeshDepthMaterial();
  leafDepth.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aLeaf;
varying vec3 vLeaf;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLeaf = aLeaf;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLeaf;
${LEAF_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vLeaf.z > 0.5 && vLeaf.z < 8.5 && ppLeaf(vLeaf).x < 0.5) discard;`);
  };
  leafDepth.customProgramCacheKey = () => 'pp-leaf-depth-2';
  props.onBeforeRender = (renderer, scene, camera, geometry, object) => {
    if (object.customDepthMaterial === undefined && geometry.attributes.aLeaf) object.customDepthMaterial = leafDepth;
  };

  // ----------------------------------------------------------------- cloth
  const cloth = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide });
  cloth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
attribute vec2 aSway;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  // aSway.x: how free this vertex is (0 at the line / pole, 1 at the free edge)
  vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec4 br = ppBreeze(wp0.xz);
  float wind = br.z * (0.6 + 0.9 * br.w);
  float ph = aSway.y + position.x * 0.35 + position.z * 0.35 - aSway.x * 2.6;
  float rate = 1.3 + 2.4 * wind;
  float w = sin(uTime * rate + ph) * 0.6 + sin(uTime * rate * 1.7 + ph * 1.7) * 0.25 + 0.25 + wind * 0.5;
  vec3 wd = vec3(br.x, 0.0, br.y);
  // flap across the cloth, lean downwind (blown out sideways when it is strong), droop when calm
  transformed += objectNormal * aSway.x * w * (0.18 + 0.4 * wind);
  transformed += wd * aSway.x * wind * 0.45;
  transformed.y += aSway.x * (wind * 0.12 - 0.04);
}`);
  };
  cloth.customProgramCacheKey = () => 'pp-cloth-2';

  // ----------------------------------------------------------------- water
  const water = new MeshStandardMaterial({ color: 0x3a5a6a, roughness: 0.1, metalness: 0.15 });
  water.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.uniforms.uSky = U.uSky;
    sh.uniforms.uSkyTop = U.uSkyTop;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPosW;`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vWPosW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec3 vWPosW;
float wRipple = 0.0;`)
      .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
{
  vec2 p = vWPosW.xz;
  float a = sin(p.x * 0.9 + uTime * 0.8) + sin(p.y * 1.3 - uTime * 0.6) * 0.7 + sin((p.x + p.y) * 2.3 + uTime * 1.4) * 0.35;
  float b = cos(p.y * 0.8 + uTime * 0.7) + cos(p.x * 1.7 - uTime * 0.9) * 0.6 + cos((p.x - p.y) * 2.9 + uTime * 1.1) * 0.3;
  vec3 wn = normalize(vec3(a * 0.05, 1.0, b * 0.05));
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
  wRipple = a * 0.5 + b * 0.5;
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // the sky, mirrored: strongest at grazing angles, broken up by ripples
  vec3 Vw = normalize(cameraPosition - vWPosW);
  float fres = 0.2 + 0.8 * pow(1.0 - clamp(Vw.y, 0.0, 1.0), 3.0);
  float band = 0.5 + 0.5 * sin(vWPosW.x * 0.35 + vWPosW.z * 0.21 + wRipple * 1.4);
  vec3 sky = mix(uSkyTop, uSky, clamp(0.35 + band * 0.4 + wRipple * 0.08, 0.0, 1.0));
  totalEmissiveRadiance += sky * fres * 0.55 + uSky * pow(max(wRipple, 0.0) * 0.55, 6.0) * 0.6;
}`);
  };
  water.customProgramCacheKey = () => 'pp-water-1';

  // ----------------------------------------------------------- light pools
  const pools = new MeshBasicMaterial({
    color: 0xffb870, transparent: true, blending: AdditiveBlending, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  pools.onBeforeCompile = (sh) => {
    sh.uniforms.uLights = U.uLights;
    sh.uniforms.uFogDensity = U.uFogDensity;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aPool;
varying vec3 vPool;
varying float vDist;`)
      .replace('#include <project_vertex>', `#include <project_vertex>
vPool = aPool;
vDist = -mvPosition.z;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLights;
uniform float uFogDensity;
varying vec3 vPool;
varying float vDist;`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
float r2 = dot(vPool.xy, vPool.xy);
float fall = exp(-r2 * 2.6) * (1.0 - r2) * (1.0 - r2) * step(r2, 1.0);
float fogD = uFogDensity * vDist; float fogK = exp(-fogD * fogD);
vec4 diffuseColor = vec4(diffuse * fall * uLights * 0.6 * vPool.z * fogK, 1.0);`);
  };
  pools.customProgramCacheKey = () => 'pp-pools-2';

  // ----------------------------------------------------------------- birds
  const birds = new MeshStandardMaterial({ color: 0x3a3440, roughness: 1, side: DoubleSide });
  birds.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uTime;
attribute float aPhase;
attribute float aRest; // pigeons: 1 = perched (wings folded, still), 0 = flying`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  float w = abs(position.x);
  float flap = sin(uTime * (5.5 + fract(aPhase * 3.1) * 2.0 ) + aPhase * 6.283);
  float glide = smoothstep(-0.2, 0.6, sin(uTime * 0.37 + aPhase * 11.0));
  transformed.y += w * flap * mix(0.75, 0.12, glide) * (1.0 - aRest);
  // folded wings when perched: pull the tips in along the body
  float fold = aRest * smoothstep(0.08, 0.2, w);
  transformed.x = mix(transformed.x, sign(transformed.x) * 0.08, fold * 0.85);
  transformed.y += fold * 0.06;
  // a perched pigeon bobs its head now and then
  transformed.z -= aRest * step(transformed.z, -0.14) * 0.04 * max(0.0, sin(uTime * 2.3 + aPhase * 17.0));
}`);
  };
  birds.customProgramCacheKey = () => 'pp-birds-2';

  // ---------------------------------------------------------------- petals
  // Cupped, notched, paper-thin: they glow when the low sun is behind them. The shape is
  // bent in the vertex shader from a flat grid (life.js), a little different per petal.
  const petals = new MeshStandardMaterial({ color: 0xf6c6d0, roughness: 0.55, side: DoubleSide });
  petals.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aSeed;
${PETAL_VERTEX}`)
      .replace('#include <beginnormal_vertex>', `
vec3 pP = ppPetal(position.xy, aSeed);
vec3 objectNormal = normalize(cross(ppPetal(position.xy + vec2(0.1, 0.0), aSeed) - pP, ppPetal(position.xy + vec2(0.0, 0.05), aSeed) - pP));
vPetal = position.xy; vPetalSeed = aSeed;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = pP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPetal; varying float vPetalSeed;')
      .replace('#include <color_fragment>', `#include <color_fragment>
// nearly white at the rim, blushing toward the base, with faint veins
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.84, 0.83), 0.55 * smoothstep(0.1, 0.9, vPetal.y) + 0.25 * vPetalSeed - 0.1);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.2, 0.3), 0.5 * (1.0 - smoothstep(0.0, 0.28, vPetal.y)));
diffuseColor.rgb *= 1.0 - 0.07 * sin(vPetal.x * 16.0 / (0.4 + vPetal.y)) * (1.0 - smoothstep(0.3, 0.9, fwidth(vPetal.x) * 5.0));`)
      .replace('#include <lights_fragment_begin>', translucency('diffuseColor.rgb * vec3(1.05, 0.8, 0.8)'));
  };
  petals.customProgramCacheKey = () => 'pp-petals-2';

  // ----------------------------------------------------------------- smoke
  // Instanced quads, turned to face the camera in the vertex shader; per-instance
  // opacity in aFade; aSmoke: turn, age 0..1, offset into the shared noise. Thin
  // back-lit wisps that curl open as they rise (see shaders/wind.js).
  const smoke = new MeshBasicMaterial({ color: 0xe8ddd0, transparent: true, depthWrite: false });
  smoke.onBeforeCompile = (sh) => {
    sh.uniforms.uSmokeNoise = { value: noiseTexture() };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aFade;
attribute vec4 aSmoke;
varying float vFade;
varying vec4 vSmoke;
varying vec2 vSUv;`)
      .replace('#include <project_vertex>', `
vec4 bc = vec4(0.0, 0.0, 0.0, 1.0);
float sc = 1.0;
#ifdef USE_INSTANCING
  bc = instanceMatrix * bc;
  sc = length(instanceMatrix[0].xyz);
#endif
vec4 mvPosition = modelViewMatrix * bc;
mvPosition.xy += position.xy * sc;
gl_Position = projectionMatrix * mvPosition;
vFade = aFade;
vSmoke = aSmoke;
vSUv = position.xy;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D uSmokeNoise;
varying float vFade;
varying vec4 vSmoke;
varying vec2 vSUv;`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', SMOKE_FRAGMENT);
  };
  smoke.customProgramCacheKey = () => 'pp-smoke-2';

  const all = [facade, props, cloth, water, pools, birds, petals, smoke];

  const tmp = new Color();
  return {
    facade, props, cloth, water, pools, birds, petals, smoke, uniforms: U, breeze,
    /** Re-centre the breeze samples on the view (life.js calls this every frame). */
    updateBreeze(x, z, time) { breeze.update(x, z, time); },
    update(palette, time) {
      U.uTime.value = time;
      if (!palette) return;
      U.uGlow.value = palette.windowGlow ?? 0;
      U.uLights.value = palette.streetLights ?? 0;
      if (palette.skyHorizon) U.uSky.value.copy(palette.skyHorizon);
      if (palette.skyTop) U.uSkyTop.value.copy(palette.skyTop);
      if (palette.sunColor) U.uSun.value.copy(palette.sunColor);
      U.uFogDensity.value = palette.fogDensity ?? 0.0035;
      const tint = palette.buildingTint;
      if (tint) {
        facade.color.copy(tint);
        props.color.copy(tint);
        cloth.color.copy(tint);
        petals.color.setHex(0xf6c6d0).lerp(tmp.setHex(0xfff2e6), 0.3).multiply(tint);
        birds.color.setHex(0x3a3440).lerp(tmp.copy(tint).multiplyScalar(0.25), 0.4);
        // smoke is lit by the sky around it: warm grey by day, slate at blue hour (the
        // sun shining through it is added in the shader)
        smoke.color.copy(palette.hemiSky).lerp(palette.skyHorizon, 0.45).multiplyScalar(0.42 - 0.2 * (palette.windowGlow ?? 0));
        smoke.opacity = 0.62 - 0.14 * (palette.windowGlow ?? 0);
      }
      if (palette.skyHorizon && palette.fogColor) {
        water.color.copy(palette.skyTop).lerp(tmp.setHex(0x1d3a48), 0.7);
      }
    },
    dispose() { for (const m of all) m.dispose(); },
  };
}
