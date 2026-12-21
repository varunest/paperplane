// Scene fog: THREE.FogExp2 driven by the palette, plus two additions patched
// into three's fog shader chunks (so every fogged material in every module
// gets them for free):
//   * height fog: density is thicker near the street and thinner up high;
//   * sun in-scatter: fog looking toward the low sun glows with sun color;
//   * aerial perspective: fogColor is the air toward the sun, fogAway the cooler
//     air on the other side of the sky;
//   * her glow: fog toward her plaza picks up the same warm horizon glow as the sky.
// The extra uniforms are shared objects injected into ShaderLib/UniformsLib.
// A material that lacks them (a custom ShaderMaterial built without
// UniformsLib.fog) reads zeros, which turns both effects off: plain FogExp2.
import { ShaderChunk, ShaderLib, UniformsLib, Vector3 } from 'three';
import { installSunShadow } from './shaders/shadow.js';
import { SCATTER_GLSL, HER_GLOW_GLSL, AIR_GLSL } from './shaders/common.js';

// A Vector3 whose clone() returns itself, so UniformsUtils.clone keeps every
// material pointing at the same live value.
class SharedVector3 extends Vector3 {
  clone() { return this; }
}

export const fogUniforms = {
  fogSunDir: { value: new SharedVector3(0, 0.2, -1).normalize() },
  fogSunColor: { value: new SharedVector3(0, 0, 0) },
  // the air away from the sun (black = off: fogColor all round)
  fogAway: { value: new SharedVector3(0, 0, 0) },
  // lamplight and lit windows, diffused into the streets (see aomap_fragment)
  fogCity: { value: new SharedVector3(0, 0, 0) },
  // x: height strength (0 = off), y: scale height in m, z: base height
  fogHeight: { value: new SharedVector3(0, 30, 0) },
  // her glow (see shaders/common.js HER_GLOW_GLSL); a zero color turns it off
  fogHerDir: { value: new SharedVector3(0, 0.015, -1) },
  fogHerColor: { value: new SharedVector3(0, 0, 0) },
};

// x: how much every lit material may leave out: 0 nothing (also the value a material
// without the uniform reads), 1 reduced, 2 minimal. A uniform, not a define: a drop in
// quality must not recompile the city's shaders in mid flight.
export const atmoEco = { value: new SharedVector3(0, 0, 0) };

// The sky's soft light by direction, as 9 spherical-harmonic coefficients (environment.js
// fits them to the blurriest level of its bake; black = not fitted yet). Every lit pixel needs it, and this is cheaper than a cube lookup.
export const atmoSH = { value: Array.from({ length: 9 }, () => new SharedVector3(0, 0, 0)) };

let installed = false;

export function installFog() {
  if (installed) return;
  installed = true;

  ShaderChunk.fog_pars_vertex = /* glsl */`
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec4 vFogView; // xyz: world-space vector camera -> fragment, w: world y
#endif
`;

  ShaderChunk.fog_vertex = /* glsl */`
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vec4 atmoFogWP = vec4( position, 1.0 );
  #ifdef USE_INSTANCING
    atmoFogWP = instanceMatrix * atmoFogWP;
  #endif
  atmoFogWP = modelMatrix * atmoFogWP;
  vFogView = vec4( atmoFogWP.xyz - cameraPosition, atmoFogWP.y );
#endif
`;

  ShaderChunk.fog_pars_fragment = /* glsl */`
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying vec4 vFogView;
  uniform vec3 fogSunDir;
  uniform vec3 fogSunColor;
  uniform vec3 fogHeight;
  uniform vec3 fogAway;
  uniform vec3 fogCity;
  uniform vec3 fogHerDir;
  uniform vec3 fogHerColor;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  ${AIR_GLSL}
  ${SCATTER_GLSL}
  ${HER_GLOW_GLSL}
#endif
`;

  ShaderChunk.fog_fragment = /* glsl */`
#ifdef USE_FOG
  float atmoH = 1.0;
  if ( fogHeight.x > 0.0 ) {
    atmoH = ( 1.0 - 0.5 * fogHeight.x ) + fogHeight.x * exp( - max( vFogView.w - fogHeight.z, 0.0 ) / max( fogHeight.y, 1.0 ) );
  }
  #ifdef FOG_EXP2
    float atmoD = fogDensity * atmoH;
    float fogFactor = 1.0 - exp( - atmoD * atmoD * vFogDepth * vFogDepth );
    // the haze closes before the streamed city ends (world STREAM_RADIUS 660 m)
    // (not quite: the last roofs stay just darker than the painted skyline behind
    // them, and towers stand out of the haze, which lies low)
    if ( fogHeight.x > 0.0 ) fogFactor = max( fogFactor, ( 0.955 - 0.05 * smoothstep( 25.0, 90.0, vFogView.w ) ) * smoothstep( 250.0, 640.0, length( vFogView.xz ) ) );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 atmoFogCol = fogColor;
  if ( dot( fogAway, fogAway ) > 0.0 ) atmoFogCol = atmoAir( vFogView.xyz, fogSunDir, fogColor, fogAway );
  if ( dot( fogSunColor, fogSunColor ) > 0.0 ) {
    atmoFogCol += atmoSunScatter( normalize( vFogView.xyz ), fogSunDir, fogSunColor );
  }
  if ( dot( fogHerColor, fogHerColor ) > 0.0 ) {
    atmoFogCol += atmoHerGlow( normalize( vFogView.xyz ), fogHerDir, fogHerColor );
  }
  gl_FragColor.rgb = mix( gl_FragColor.rgb, atmoFogCol, fogFactor );
#endif
`;

  // Sky occlusion: the sky light (IBL, hemisphere) reaches the bottom of a street
  // canyon through a narrow slot. Every fogged standard material darkens its
  // indirect light toward the street, by world height; no texture, no extra pass.
  ShaderChunk.aomap_fragment = /* glsl */`
#if defined( USE_FOG ) && defined( STANDARD )
  if ( fogHeight.x > 0.0 ) {
    float atmoSky = mix( 0.55, 1.0, smoothstep( -2.0, 26.0, vFogView.w ) );
    reflectedLight.indirectDiffuse *= atmoSky;
    reflectedLight.indirectSpecular *= mix( atmoSky, 1.0, 0.35 );
    // ...and after dusk the street lights itself: a low warm glow with no source
    reflectedLight.indirectDiffuse += material.diffuseColor * fogCity * ( 1.0 - smoothstep( 0.0, 22.0, vFogView.w ) );
  }
#endif
` + ShaderChunk.aomap_fragment;

  ShaderChunk.common += /* glsl */`
uniform vec3 atmoSH[ 9 ];
vec3 atmoSkyLight( vec3 n ) {
  return max( atmoSH[ 0 ] + atmoSH[ 1 ] * n.y + atmoSH[ 2 ] * n.z + atmoSH[ 3 ] * n.x
    + atmoSH[ 4 ] * ( n.x * n.y ) + atmoSH[ 5 ] * ( n.y * n.z ) + atmoSH[ 6 ] * ( 3.0 * n.z * n.z - 1.0 )
    + atmoSH[ 7 ] * ( n.x * n.z ) + atmoSH[ 8 ] * ( n.x * n.x - n.y * n.y ), vec3( 0.0 ) );
}
`;
  const lookup = 'vec4 envMapColor = textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD );';
  ShaderChunk.envmap_physical_pars_fragment = ShaderChunk.envmap_physical_pars_fragment.replace(lookup, /* glsl */`
      vec4 envMapColor = vec4( atmoSkyLight( envMapRotation * worldNormal ), 1.0 );
      if ( atmoSH[ 0 ].y <= 0.0 ) envMapColor = textureLod( envMap, envMapRotation * worldNormal, ENVMAP_MAX_LOD ); // no fit yet
`);

  // A matt surface mirrors nothing you could tell from the light that falls on it: from
  // roughness 0.85 up the reflection is that light, and the second environment lookup
  // is left to what shines (from 0.6 on slow devices).
  ShaderChunk.lights_fragment_maps = ShaderChunk.lights_fragment_maps.replace(
    'vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );', /* glsl */`
    #if defined( ENVMAP_TYPE_PMREM ) && defined( STANDARD )
      vec3 iblRadiance = iblIrradiance * RECIPROCAL_PI;
      float atmoMatt = smoothstep( 0.78, 0.86, material.roughness + 0.2 * min( atmoCheap, 1.0 ) );
      if ( atmoMatt < 1.0 ) iblRadiance = mix( getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ), iblRadiance, atmoMatt );
    #else
      vec3 iblRadiance = getIBLRadiance( geometryViewDir, geometryNormal, material.roughness );
    #endif
`);

  // Three works out the energy split between gloss and body three times over (for the hemisphere
  // light, for the environment, and for a metal nobody asked about). Once is the same
  // light; metals take the second round. Materials with extra lobes keep three's own.
  ShaderChunk.lights_fragment_end = /* glsl */`
#if defined( STANDARD ) && defined( RE_IndirectSpecular ) && ! defined( USE_CLEARCOAT ) && ! defined( USE_SHEEN ) && ! defined( USE_IRIDESCENCE ) && ! defined( USE_DIFFUSE_ROUGHNESS )
  {
    vec3 atmoS = vec3( 0.0 ), atmoM = vec3( 0.0 );
    computeMultiscattering( material.dfg, material.specularColor, material.specularF90, atmoS, atmoM );
    vec3 atmoBody = material.diffuseContribution * ( 1.0 - atmoS - atmoM );
    if ( material.metalness > 0.0 ) {
      vec3 atmoS1 = vec3( 0.0 ), atmoM1 = vec3( 0.0 );
      computeMultiscattering( material.dfg, material.diffuseColor, material.specularF90, atmoS1, atmoM1 );
      atmoS = mix( atmoS, atmoS1, material.metalness );
      atmoM = mix( atmoM, atmoM1, material.metalness );
    }
    vec3 atmoE = iblIrradiance * RECIPROCAL_PI;
    reflectedLight.indirectDiffuse += atmoBody * ( irradiance * RECIPROCAL_PI + atmoE );
    reflectedLight.indirectSpecular += radiance * atmoS + atmoM * atmoE;
  }
#else
${ShaderChunk.lights_fragment_end}
#endif
`;

  installSunShadow();

  ShaderChunk.common += '\nuniform vec3 atmoEco;\n#define atmoCheap atmoEco.x\n';

  Object.assign(UniformsLib.fog, fogUniforms, { atmoEco, atmoSH });
  for (const lib of Object.values(ShaderLib)) {
    if (lib?.uniforms && 'fogColor' in lib.uniforms) Object.assign(lib.uniforms, fogUniforms, { atmoEco, atmoSH });
  }
}
