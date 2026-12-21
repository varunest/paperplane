// Scene fog: THREE.FogExp2 driven by the palette, plus two additions patched
// into three's fog shader chunks (so every fogged material in every module
// gets them for free):
//   * height fog: density is thicker near the street and thinner up high;
//   * sun in-scatter: fog looking toward the low sun glows with sun color;
//   * her glow: fog toward her plaza picks up the same warm horizon glow as the sky.
// The extra uniforms are shared objects injected into ShaderLib/UniformsLib.
// A material that lacks them (a custom ShaderMaterial built without
// UniformsLib.fog) reads zeros, which turns both effects off: plain FogExp2.
import { ShaderChunk, ShaderLib, UniformsLib, Vector3 } from 'three';
import { SCATTER_GLSL, HER_GLOW_GLSL } from './shaders/common.js';

// A Vector3 whose clone() returns itself, so UniformsUtils.clone keeps every
// material pointing at the same live value.
class SharedVector3 extends Vector3 {
  clone() { return this; }
}

export const fogUniforms = {
  fogSunDir: { value: new SharedVector3(0, 0.2, -1).normalize() },
  fogSunColor: { value: new SharedVector3(0, 0, 0) },
  // x: height strength (0 = off), y: scale height in m, z: base height
  fogHeight: { value: new SharedVector3(0, 30, 0) },
  // her glow (see shaders/common.js HER_GLOW_GLSL); a zero color turns it off
  fogHerDir: { value: new SharedVector3(0, 0.015, -1) },
  fogHerColor: { value: new SharedVector3(0, 0, 0) },
};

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
  uniform vec3 fogHerDir;
  uniform vec3 fogHerColor;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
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
    if ( fogHeight.x > 0.0 ) fogFactor = max( fogFactor, smoothstep( 260.0, 640.0, length( vFogView.xz ) ) );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 atmoFogCol = fogColor;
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
    float atmoSky = mix( 0.5, 1.0, smoothstep( -2.0, 26.0, vFogView.w ) );
    reflectedLight.indirectDiffuse *= atmoSky;
    reflectedLight.indirectSpecular *= mix( atmoSky, 1.0, 0.35 );
  }
#endif
` + ShaderChunk.aomap_fragment;

  Object.assign(UniformsLib.fog, fogUniforms);
  for (const lib of Object.values(ShaderLib)) {
    if (lib?.uniforms && 'fogColor' in lib.uniforms) Object.assign(lib.uniforms, fogUniforms);
  }
}
