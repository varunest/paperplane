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
//  birds   – instanced gulls, swallows and pigeons: a jointed wing beat (shaders/people.js).
//  vehicles, decals – cars and the tram; the shadows and light they lay on the road (shaders/vehicles.js).
//  petals  – drifting blossom petals.
//  smoke   – soft camera-facing chimney wisps (instanced, faded per instance).
//
// The breeze: a small grid of breezeAt() samples around the view (uBreeze,
// refreshed every frame) that the vertex shaders interpolate, so laundry,
// flags, awnings and tree crowns all lean with the same air the plane feels.
import {
  Mesh, MeshStandardMaterial, MeshBasicMaterial, MeshDepthMaterial, Color, DoubleSide, CustomBlending, AddEquation, DstColorFactor, OneFactor,
  Vector3, Vector4,
} from 'three';
import { OCCLUDERS } from '../atmosphere/sky.js';
import { breezeAt } from '../core/breeze.js';
import { noiseTexture } from '../core/noiseTex.js';
import { CLOTH_PARS, CLOTH_SURFACE, CLOTH_LIGHT } from './shaders/cloth.js';
import { CITY } from '../cities/index.js';
import { FACADE_VARYINGS, FACADE_PARS, FACADE_SURFACE, FACADE_NORMAL, FACADE_SPECULAR, FACADE_LIGHT } from './shaders/facade.js';
import { installSurface } from './shaders/surface.js';
import { installWater } from './shaders/water.js';
import { installPools } from './shaders/pools.js';
import { leafAtlas, plantAtlas } from './leafAtlas.js';
import { LEAF_GLSL, FOLIAGE_SWAY, FOLIAGE_PARS, FOLIAGE_LIGHT, FOLIAGE_SKY } from './shaders/foliage.js';
import { PEOPLE_GLSL, BIRD_VERT_PARS, BIRD_VERT, peopleDepthMaterial } from './shaders/people.js';
import { vehicleMaterial, vehicleDepthMaterial, decalMaterial } from './shaders/vehicles.js';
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
    uPlantTex: { value: plantAtlas() },
  };
  const breeze = createBreezeField();
  U.uBreeze.value = breeze.vecs;
  U.uBreezeO.value = breeze.origin;
  breeze.update(0, 0, 0);

  // ---------------------------------------------------------------- facade
  // Buildings stand in front of buildings, and theirs is the longest shader of the city.
  // So they are drawn twice: their few triangles as depth alone, then in colour where
  // they are actually seen (facadeMesh). Made before `facade`: three draws by material id.
  const facadeDepth = new MeshBasicMaterial({ colorWrite: false, fog: false });
  const facade = new MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  // both passes must land on the very same depths
  const invariantPosition = (sh) => { sh.vertexShader = `invariant gl_Position;\n${sh.vertexShader}`; };
  facadeDepth.onBeforeCompile = invariantPosition;
  facadeDepth.customProgramCacheKey = () => 'pp-facade-depth-1';
  facade.onBeforeCompile = (sh) => {
    invariantPosition(sh);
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
      .replace('#include <common>', `#include <common>\n#define ATMO_LAMBERT\n${CITY.timberShader ? '#define PP_TIMBER\n' : ''}${HASH}\n${FACADE_PARS}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${FACADE_SURFACE}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = fRough;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${FACADE_NORMAL}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${FACADE_SPECULAR}`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${FACADE_LIGHT}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += fEmit;`);
  };
  facade.customProgramCacheKey = () => `pp-facade-6${CITY.timberShader ? '-timber' : ''}`;

  // ----------------------------------------------------------------- props
  // Two programs of one look: `props`, everything solid, and `foliage`, whatever is cut
  // out (leaves, the fountain's veil) and the bark that goes with it. Only the second
  // may discard: see tileGeo.js. Neither carries the other's code.
  const props = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  const foliage = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0 });
  const propsProgram = (sh, leaf) => {
    Object.assign(sh.uniforms, {
      uLights: U.uLights, uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uSky: U.uSky, uSkyTop: U.uSkyTop,
      uLeafTex: U.uLeafTex, uFolNoise: U.uFolNoise, uPlantTex: U.uPlantTex,
    });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BREEZE_GLSL}
${leaf ? FOLIAGE_SWAY : ''}
attribute vec4 aEmit;
attribute vec2 aSway;   // (amount, phase): tree crowns, awning valances
${leaf ? `attribute vec3 aLeaf;   // foliage and bark: uv and kind (see shaders/foliage.js)
varying vec4 vLeaf;     // aLeaf, and how hard the leaves tremble here` : `#ifdef USE_INSTANCING
attribute float aPart;  // people: which part of the figure this is (see shaders/people.js)
attribute vec4 aPed;    // per person: (variant, phase, speed, look)
${PEOPLE_GLSL}
#endif`}
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
${leaf ? '' : `#ifdef USE_INSTANCING
vec3 ppPersonP = position;
if (aPed.w > 511.5) ppPerson(ppPersonP, objectNormal, uTime); // pose a walker or a rider
#endif`}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${leaf ? `float ppFlut = 0.0;
if (aLeaf.z > 0.5) {
  ppFlut = ppFoliageSway(transformed, aSway, aLeaf, (modelMatrix * vec4(transformed, 1.0)).xyz);
} else ` : ''}if (aSway.x > 0.0) {
  vec3 wp0 = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vec4 br = ppBreeze(wp0.xz);
  float push = br.z * (0.55 + 0.9 * br.w);
  float fl = sin(uTime * (1.1 + 1.9 * br.z) + aSway.y + dot(wp0.xz, vec2(0.23, 0.17)))
           + 0.4 * sin(uTime * (2.9 + 2.0 * br.z) + aSway.y * 1.7);
  transformed.xz += br.xy * aSway.x * (push * 0.75 + fl * 0.3 * push);
  transformed.y -= aSway.x * push * 0.08;
}
#if defined( USE_INSTANCING ) && ${leaf ? 0 : 1}
if (aPed.w > 511.5) transformed = ppPersonP;
#endif`)
      .replace('#include <color_vertex>', `#include <color_vertex>
#if defined( USE_INSTANCING_COLOR ) && ${leaf ? 0 : 1}
if (aPart > 2.5) {
  // the instance colour dresses the top (and a coat); skin, hair, legwear and accents
  // take their own tones from aPed.w, so a red jumper never tints a face
  float c = aPed.w;
  float sk = mod(c, 4.0), hc = mod(floor(c / 4.0), 4.0), lg = mod(floor(c / 16.0), 4.0);
  float st = mod(floor(c / 64.0), 4.0);
  vec3 SKIN[4] = vec3[4](vec3(0.60, 0.40, 0.30), vec3(0.46, 0.29, 0.20), vec3(0.27, 0.155, 0.10), vec3(0.15, 0.085, 0.058));
  vec3 HAIR[4] = vec3[4](vec3(0.055, 0.032, 0.02), vec3(0.014, 0.013, 0.014), vec3(0.27, 0.185, 0.095), vec3(0.3, 0.29, 0.28));
  vec3 LEGS[4] = vec3[4](vec3(0.05, 0.075, 0.13), vec3(0.028, 0.028, 0.031), vec3(0.19, 0.155, 0.11), vec3(0.075, 0.08, 0.09));
  vec3 ACC[4] = vec3[4](vec3(0.22, 0.05, 0.045), vec3(0.34, 0.24, 0.1), vec3(0.06, 0.1, 0.09), vec3(0.46, 0.42, 0.36));
  vec3 tone = vec3(-1.0);
  if (aPart < 4.5 || (aPart > 7.5 && aPart < 8.5)) tone = st > 1.5 && st < 2.5 ? vec3(0.03, 0.028, 0.03) : LEGS[int(lg)];
  else if (aPart > 9.5 && aPart < 10.5) tone = ACC[int(mod(hc + lg + 1.0, 4.0))] * 0.75;
  else if (aPart < 5.5 || aPart > 15.5) tone = SKIN[int(sk)];
  else if (aPart < 6.5 || (aPart > 8.5 && aPart < 9.5) || (aPart > 12.5 && aPart < 13.5)) tone = HAIR[int(hc)];
  else if (aPart < 7.5) tone = vec3(1.0);
  else if (aPart > 10.5 && aPart < 11.5) tone = ACC[int(mod(hc + sk, 4.0))];
  if (tone.x >= 0.0) vColor.xyz = color.xyz * tone;
}
#endif`)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
vEmit = aEmit;
${leaf ? 'vLeaf = vec4(aLeaf, ppFlut);' : ''}
vNW = normalize((modelMatrix * vec4(objectNormal, 0.0)).xyz);
vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLights;
uniform float uTime;
uniform vec3 uSky;
uniform vec3 uSkyTop;
varying vec3 vNW;
varying vec4 vEmit;
varying vec3 vPW;
${leaf ? `varying vec4 vLeaf;\n${LEAF_GLSL}\n${FOLIAGE_PARS}` : '#define ATMO_LAMBERT // see atmosphere/shaders/shadow.js'}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vEmit.a < 1.5) {
  totalEmissiveRadiance += vEmit.rgb * mix(1.0, 0.12 + uLights * 2.6, vEmit.a) * sGlass${leaf ? ' * ppGlow' : ''};
} else if (vEmit.a > 2.5) {
  // the fountain's falling water (its strands: shaders/surface.js): light caught inside it
  totalEmissiveRadiance += (uSkyTop * 0.5 + uSky * 0.5) * diffuseColor.rgb * 0.22;
}`);
    if (leaf) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FOLIAGE_LIGHT}`)
        .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>\n${FOLIAGE_SKY}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
ppFoliageColor(diffuseColor.rgb, vLeaf, vPW, vNW, vViewPosition);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
ppFoliageNormal(normal, vViewPosition, faceDirection);`);
    }
    installSurface(sh, U, leaf); // what everything else is made of (ground, street furniture, roofs)
  };
  props.onBeforeCompile = (sh) => propsProgram(sh, false);
  foliage.onBeforeCompile = (sh) => propsProgram(sh, true);
  props.customProgramCacheKey = () => 'pp-props-8';
  foliage.customProgramCacheKey = () => 'pp-foliage-8';
  // shadows from foliage cards follow the cut leaves, not the cards: a depth
  // material with the same cut (and sway), for any mesh that wears `foliage`
  const leafDepth = new MeshDepthMaterial();
  leafDepth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uTime: U.uTime, uBreeze: U.uBreeze, uBreezeO: U.uBreezeO, uLeafTex: U.uLeafTex, uPlantTex: U.uPlantTex });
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
if (ppIsCard(vLeaf.z) && ppLeaf(vLeaf).a < 0.5) discard;`);
  };
  leafDepth.customProgramCacheKey = () => 'pp-leaf-depth-4';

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
  const birds = new MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.82, side: DoubleSide });
  birds.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = U.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
${BIRD_VERT_PARS}`)
      .replace('#include <beginnormal_vertex>', `${BIRD_VERT}
vec3 objectNormal = ppBirdN;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = ppBirdP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vSheen;
varying float vWingT;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // a pigeon's neck: green to violet as it turns; flight feathers let the low sun through
  float fc = abs(dot(normal, normalize(vViewPosition)));
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(0.10, 0.045, 0.12), vec3(0.03, 0.13, 0.085), smoothstep(0.35, 0.8, fc)), vSheen * 0.75);
#if NUM_DIR_LIGHTS > 0
  float bk = pow(clamp(dot(-normalize(vViewPosition), directionalLights[0].direction), 0.0, 1.0), 4.0);
  totalEmissiveRadiance += diffuseColor.rgb * directionalLights[0].color * bk * 0.10 * smoothstep(0.1, 0.5, vWingT);
#endif
}`);
  };
  birds.customProgramCacheKey = () => 'pp-birds-3';

  // --------------------------------------------- vehicles and what they lay on the road
  const vehicles = vehicleMaterial(U), vehicleDepth = vehicleDepthMaterial(), peopleDepth = peopleDepthMaterial(U);
  const decals = decalMaterial(U);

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

  const all = [facadeDepth, facade, props, foliage, leafDepth, cloth, water, pools, birds, petals, smoke, vehicles, vehicleDepth, peopleDepth, decals];

  /** A mesh of facades: depth first, then colour; its shadow is drawn once. */
  function facadeMesh(geometry) {
    const n = geometry.attributes.position.count;
    geometry.clearGroups();
    geometry.addGroup(0, n, 0);
    geometry.addGroup(0, n, 1);
    const m = new Mesh(geometry, [facadeDepth, facade]);
    m.layers.enable(OCCLUDERS); // the sky skips its clouds behind them
    m.onBeforeShadow = (r, o, c, sc, g, dm, group) => { if (group?.materialIndex === 0) g.setDrawRange(0, 0); };
    m.onAfterShadow = (r, o, c, sc, g) => { g.setDrawRange(0, Infinity); };
    return m;
  }

  const tmp = new Color();
  return {
    facadeMesh,
    facade, props, foliage, leafDepth, cloth, water, pools, birds, petals, smoke, vehicles, vehicleDepth, peopleDepth, decals, uniforms: U, breeze,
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
        foliage.color.copy(tint);
        cloth.color.copy(tint);
        petals.color.setHex(0xf6c6d0).lerp(tmp.setHex(0xfff2e6), 0.3).multiply(tint);
        // smoke is lit by the sky around it: warm grey by day, slate at blue hour (the
        // sun shining through it is added in the shader)
        smoke.color.copy(palette.hemiSky).lerp(palette.skyHorizon, 0.45).multiplyScalar(0.62 - 0.36 * (palette.windowGlow ?? 0));
        smoke.opacity = 0.95 - 0.3 * (palette.windowGlow ?? 0);
      }
      if (palette.skyHorizon && palette.fogColor) {
        water.color.copy(palette.skyTop).lerp(tmp.setHex(0x1c443e), 0.9); // the body of the water: green, dark
      }
    },
    dispose() { for (const m of all) m.dispose(); },
  };
}
