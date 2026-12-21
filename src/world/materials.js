// Shared world materials. All are three's standard (lit, fogged) materials,
// extended with onBeforeCompile, so the atmosphere's lights and fog apply.
//
//  facade  – walls, recessed windows with rooms behind them (lit by
//            palette.windowGlow), curtain-wall towers and flat roofs
//            (shaders/facade.js).
//  props   – vertex-coloured trims, roofs, trees, ground, street furniture,
//            with a per-vertex emissive (bulbs scale with palette.streetLights) and a
//            per-vertex surface kind (asphalt, stone, lawn, wood...: shaders/surface.js).
//  cloth   – laundry and curtains, swaying in the breeze.
//  water   – river, pond and fountains (shaders/water.js).
//  pools   – light under street lamps, strings and shop windows at night (shaders/pools.js).
//  birds   – instanced silhouettes with flapping wings.
//  petals  – drifting blossom petals.
//  smoke   – soft camera-facing chimney wisps (instanced, faded per instance).
//
// The breeze: a small grid of breezeAt() samples around the view (uBreeze,
// refreshed every frame) that the vertex shaders interpolate, so laundry,
// flags, awnings and tree crowns all lean with the same air the plane feels.
import {
  MeshStandardMaterial, MeshBasicMaterial, MeshDepthMaterial, Color, DoubleSide, CustomBlending, AddEquation, DstColorFactor, OneFactor,
  Vector3, Vector4,
} from 'three';
import { breezeAt } from '../core/breeze.js';
import { noiseTexture } from '../core/noiseTex.js';
import { CLOTH_PARS, CLOTH_SURFACE, CLOTH_LIGHT } from './shaders/cloth.js';
import { FACADE_VARYINGS, FACADE_PARS, FACADE_SURFACE, FACADE_NORMAL, FACADE_SPECULAR, FACADE_LIGHT } from './shaders/facade.js';
import { installSurface } from './shaders/surface.js';
import { installWater } from './shaders/water.js';
import { installPools } from './shaders/pools.js';
import { leafAtlas } from './leafAtlas.js';
import { LEAF_GLSL, FOLIAGE_SWAY, FOLIAGE_PARS, FOLIAGE_LIGHT, FOLIAGE_SKY } from './shaders/foliage.js';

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
    uLeafTex: { value: leafAtlas() },      // foliage (shaders/foliage.js)
    uFolNoise: { value: noiseTexture() },
  };
  const breeze = createBreezeField();
  U.uBreeze.value = breeze.vecs;
  U.uBreezeO.value = breeze.origin;
  breeze.update(0, 0, 0);

  // ---------------------------------------------------------------- facade
  const facade = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  facade.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uGlow: U.uGlow, uRun: U.uRun, uNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFacade;
attribute vec4 aWin;
${FACADE_VARYINGS}`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vFacade = aFacade;
vWin = aWin;
vWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vWNrm = normalize(mat3(modelMatrix) * objectNormal);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${HASH}\n${FACADE_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FACADE_SURFACE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = fRough;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FACADE_NORMAL}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${FACADE_SPECULAR}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FACADE_LIGHT}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += fEmit;`);
  };
  facade.customProgramCacheKey = () => 'pp-facade-5';

  // ----------------------------------------------------------------- props
  const props = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  props.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, {
      uLights: U.uLights, uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uSky: U.uSky, uSkyTop: U.uSkyTop,
      uLeafTex: U.uLeafTex, uFolNoise: U.uFolNoise,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
${FOLIAGE_SWAY}
attribute vec4 aEmit;
attribute vec2 aSway;   // (amount, phase): tree crowns, awning valances
attribute float aPart;  // pedestrians: 1 bag, 2 umbrella, 3/4 legs, 5 skin, 6 hair, 7 own colour, 8 legwear,
                        // 9 long hair, 10 skirt, 11 scarf, 12 coat, 13 bun (see the vertex code)
attribute vec4 aPed;    // per instance: (variant, phase, stride rate, -)
attribute vec3 aLeaf;   // foliage and bark: uv and kind (see shaders/foliage.js)
varying vec4 vLeaf;     // aLeaf, and how hard the leaves tremble here
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
float ppFlut = 0.0;
if (aLeaf.z > 0.5) {
  ppFlut = ppFoliageSway(transformed, aSway, aLeaf, (modelMatrix * vec4(transformed, 1.0)).xyz);
} else if (aSway.x > 0.0) {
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
vLeaf = vec4(aLeaf, ppFlut);
vNW = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);
vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLights;
uniform float uTime;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec4 vLeaf;
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;
${LEAF_GLSL}
${FOLIAGE_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FOLIAGE_LIGHT}`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FOLIAGE_SKY}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
ppFoliageColor(diffuseColor.rgb, vLeaf, vPW, vNW, vViewPosition);`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
ppFoliageNormal(normal, vViewPosition, faceDirection);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vEmit.a < 1.5) {
  totalEmissiveRadiance += vEmit.rgb * mix(1.0, 0.12 + uLights * 2.6, vEmit.a) * sGlass;
} else if (vEmit.a > 2.5) {
  // the fountain's falling water (its strands: shaders/surface.js): light caught inside it
  totalEmissiveRadiance += (uSkyTop * 0.5 + uSky * 0.5) * diffuseColor.rgb * 0.22;
}`);
    installSurface(sh, U); // what everything else is made of (ground, street furniture, roofs)
  };
  props.customProgramCacheKey = () => 'pp-props-7';
  // shadows from foliage cards follow the cut leaves, not the cards: a depth
  // material with the same cut (and sway), put on any props mesh that carries cards
  const leafDepth = new MeshDepthMaterial();
  leafDepth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uLeafTex: U.uLeafTex });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
${FOLIAGE_SWAY}
attribute vec2 aSway;
attribute vec3 aLeaf;
varying vec3 vLeaf;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLeaf = aLeaf;
if (aLeaf.z > 0.5) ppFoliageSway(transformed, aSway, aLeaf, (modelMatrix * vec4(transformed, 1.0)).xyz);`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vLeaf;
${LEAF_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
if (vLeaf.z > 0.5 && vLeaf.z < 8.5 && ppLeaf(vLeaf).a < 0.5) discard;`);
  };
  leafDepth.customProgramCacheKey = () => 'pp-leaf-depth-3';
  props.onBeforeRender = (renderer, scene, camera, geometry, object) => {
    if (object.customDepthMaterial === undefined && geometry.attributes.aLeaf) object.customDepthMaterial = leafDepth;
  };

  // ----------------------------------------------------------------- cloth
  const cloth = new MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: DoubleSide });
  cloth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
attribute vec2 aSway;
varying vec3 vClothP;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vClothP = position;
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
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${CLOTH_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${CLOTH_SURFACE}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${CLOTH_LIGHT}`);
  };
  cloth.customProgramCacheKey = () => 'pp-cloth-3';

  // ----------------------------------------------------------------- water
  const water = new MeshStandardMaterial({ color: 0x16302c, roughness: 0.05, metalness: 0 });
  water.onBeforeCompile = (sh) => installWater(sh, U, BREEZE_GLSL);
  water.customProgramCacheKey = () => 'pp-water-2';

  // ----------------------------------------------------------- light pools
  // multiplies the ground it lies on (dst * (1 + src)): see shaders/pools.js
  const pools = new MeshBasicMaterial({
    color: 0xffc266, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    blending: CustomBlending, blendEquation: AddEquation, blendSrc: DstColorFactor, blendDst: OneFactor,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  pools.onBeforeCompile = (sh) => installPools(sh, U);
  pools.customProgramCacheKey = () => 'pp-pools-3';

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
  const petals = new MeshStandardMaterial({ color: 0xf6c6d0, roughness: 0.8, side: DoubleSide, emissive: 0x000000 });

  // ----------------------------------------------------------------- smoke
  // Instanced quads, turned to face the camera in the vertex shader; per-instance
  // opacity in aFade. Soft round wisps, tinted by the palette (see update).
  const smoke = new MeshBasicMaterial({ color: 0xe8ddd0, transparent: true, depthWrite: false });
  smoke.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aFade;
varying float vFade;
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
vSUv = position.xy;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vFade;
varying vec2 vSUv;`)
      .replace('vec4 diffuseColor = vec4( diffuse, opacity );', `
float sr = length(vSUv);
float soft = smoothstep(1.0, 0.05, sr);
vec4 diffuseColor = vec4(diffuse, opacity * soft * soft * vFade);`);
  };
  smoke.customProgramCacheKey = () => 'pp-smoke-1';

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
        petals.emissive.copy(petals.color).multiplyScalar(0.45);
        birds.color.setHex(0x3a3440).lerp(tmp.copy(tint).multiplyScalar(0.25), 0.4);
        // pale warm wisps by day, cooler and fainter at blue hour
        smoke.color.setHex(0xefe4d6).multiply(tint);
        smoke.opacity = 0.5 - 0.2 * (palette.windowGlow ?? 0);
      }
      if (palette.skyHorizon && palette.fogColor) {
        water.color.copy(palette.skyTop).lerp(tmp.setHex(0x1c443e), 0.9); // the body of the water: green, dark
      }
    },
    dispose() { for (const m of all) m.dispose(); },
  };
}
