// The material of the modelled cast: textured, skinned, and lit exactly like the rest of
// the story's people. It shares its light (lamp rim, key, page bounce, the room, the sun's
// direction) with a soft material from characterMaterial.js, so tintSoftMaterial on that
// one lights both. `kind` picks how the surface answers:
//   skin     light bleeds past the terminator, red first; thin edges glow against the sun
//   cloth    a soft halo of fibres (fuzz: 0 cotton .. 1 wool)
//   fur      as wool, with more light through the outline
//   feather  as cloth; `irid` (0..1 per vertex, the attribute `irid`) slides green to violet
//   hair     highlights stretched along the strands (they run along v of the uv)
//   plain    eyes, claws, buttons
import * as THREE from 'three';

const KIND = { plain: 0, skin: 1, cloth: 2, fur: 3, feather: 4, hair: 5 };

const LIGHTS = /* glsl */`#include <lights_fragment_begin>
vec3 cSky = vec3( 0.0 );
vec3 cUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
{
  float edge = 1.0 - saturate( dot( normalize( vNormal ) * faceDirection, geometryViewDir ) );
  #if NUM_DIR_LIGHTS > 0
    vec3 sL = directLight.direction, sC = directLight.color;
    float nl = dot( normal, sL ), toSun = saturate( - dot( geometryViewDir, sL ) ); toSun *= toSun;
  #else
    vec3 sL = cUp, sC = vec3( 0.0 ); float nl = 0.0, toSun = 0.0;
  #endif
  vec3 alb = diffuseColor.rgb;
  float e3 = edge * edge * edge;
  #if CAST_KIND == 1
    vec3 w = vec3( 0.24, 0.14, 0.1 );
    vec3 wrap = saturate( ( vec3( nl ) + w ) / ( 1.0 + w ) ) - saturate( nl );
    reflectedLight.directDiffuse += sC * alb * RECIPROCAL_PI * ( wrap * 0.9 + vec3( 1.0, 0.62, 0.46 ) * e3 * ( 0.05 + 0.95 * toSun ) * 0.2 );
  #elif CAST_KIND == 2 || CAST_KIND == 3 || CAST_KIND == 4
    float fz = uFuzz * e3;
    reflectedLight.directDiffuse += sC * mix( alb, vec3( 0.8 ), 0.12 ) * fz * ( 0.07 + 0.34 * toSun + 0.1 * saturate( nl + 0.4 ) );
    cSky = alb * fz * 0.35;
  #elif CAST_KIND == 5
    vec3 dp1 = dFdx( vViewPosition ), dp2 = dFdy( vViewPosition );
    vec2 du1 = dFdx( vMapUv ), du2 = dFdy( vMapUv );
    vec3 T = dp2 * du1.x - dp1 * du2.x;
    if ( dot( T, T ) > 1e-22 ) {
      T = normalize( T - normal * dot( T, normal ) + 1e-6 );
      vec3 H = normalize( sL + geometryViewDir + 1e-4 ), Hs = normalize( cUp + geometryViewDir + 1e-4 );
      float a = dot( normalize( T - normal * 0.08 ), H ), a2 = dot( normalize( T + normal * 0.14 ), H ), b = dot( T, Hs );
      reflectedLight.directSpecular += sC * smoothstep( -0.25, 0.4, nl ) * ( 0.05 * pow( max( 1.0 - a * a, 0.0 ), 45.0 ) + alb * 0.3 * pow( max( 1.0 - a2 * a2, 0.0 ), 9.0 ) );
      cSky = ( 0.03 + alb * 0.5 ) * pow( max( 1.0 - b * b, 0.0 ), 14.0 ) * smoothstep( -0.2, 0.7, dot( normal, cUp ) );
    }
    reflectedLight.directDiffuse += sC * alb * e3 * toSun * 0.25;
  #endif
}`;

/**
 * like: the soft material whose light this one shares (required).
 * Any MeshStandardMaterial parameter may be given besides; `patch(shader)` runs last, for
 * a figure's own shader work (fur shells, wing cloth); give it a `key` so programs are told apart.
 */
export function makeCastMaterial({ like, kind = 'plain', fuzz = 0.4, irid = false, patch = null, key = '', ...params }) {
  const L = like.userData;
  const m = new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.85, ...params });
  m.defines = { ...m.defines, CAST_KIND: KIND[kind] ?? 0, ...(irid ? { CAST_IRID: '' } : {}) };
  m.emissive = like.emissive;
  const uniforms = {
    uRim: { value: L.rim }, uKey: { value: L.key }, uBounce: { value: L.bounce }, uRoom: { value: L.room },
    uSunWorld: { value: L.sun }, uFuzz: { value: fuzz },
  };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunWorld;\n#ifdef CAST_IRID\nattribute float irid;\nvarying float vIrid;\n#endif')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef CAST_IRID\nvIrid = irid;\n#endif')
      // the sun's shadow map is far too coarse for a figure to shade itself: the city shades it
      .replace('#include <shadowmap_vertex>', '#ifdef USE_SHADOWMAP\nworldPosition.xyz += uSunWorld * 0.9;\n#endif\n#include <shadowmap_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim, uKey, uBounce; uniform vec4 uRoom; uniform float uFuzz;\n#ifdef CAST_IRID\nvarying float vIrid;\n#endif')
      .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef CAST_IRID
{
  float fr = 1.0 - abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
  vec3 film = mix( vec3( 0.05, 0.24, 0.13 ), vec3( 0.27, 0.09, 0.32 ), smoothstep( 0.25, 0.85, fr * 1.25 ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, film, vIrid * ( 0.4 + 0.5 * fr ) );
}
#endif`)
      .replace('#include <lights_fragment_begin>', LIGHTS)
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse += irradiance * cSky;
if ( uRoom.w > 0.0 ) {
  float room = mix( 1.0, mix( 0.42, 1.0, smoothstep( -0.75, 0.85, dot( inverseTransformDirection( normal, viewMatrix ), uRoom.xyz ) ) ), uRoom.w );
  reflectedLight.indirectDiffuse *= room; reflectedLight.indirectSpecular *= room;
}
#include <aomap_fragment>`)
      .replace('#include <opaque_fragment>', `float cRim = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 4.0 );
outgoingLight += uRim * cRim * ( 0.25 + diffuseColor.rgb );
float cKey = 0.5 + 0.5 * dot( normal, normalize( vec3( 0.45, 0.8, 0.4 ) ) );
outgoingLight += diffuseColor.rgb * uKey * cKey * cKey * cKey;
float cPage = saturate( 0.35 + 0.65 * dot( normal, normalize( vec3( -0.1, -0.7, 0.7 ) ) ) );
outgoingLight += diffuseColor.rgb * uBounce * cPage * cPage;
#include <opaque_fragment>`);
    patch?.(sh);
  };
  m.customProgramCacheKey = () => `cast-${key}`;
  return m;
}
