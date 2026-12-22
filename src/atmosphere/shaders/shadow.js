// Sun shadows, patched into three's lighting chunks. The scene's first two
// directional lights are the sun and its far twin (lights.js); the twin gives no
// light, it only owns a second, coarse shadow map of the whole neighbourhood.
//   * near map: contact-hardening. Occlusion that comes from blockers well above
//     the surface is filtered wide, contact shadows stay crisp;
//   * the near box fades into the far map instead of cutting off;
//   * beyond both, the streets are assumed to be mostly in shade.
// It is the most expensive light in every pixel, so taps are spent where they show:
// a surface turned from the sun (most of what we see: the sun is ahead) takes none
// (ATMO_LAMBERT materials: plain diffuse, nothing shines through them), full light
// and full shade take a few, and only a penumbra near the camera takes them all.
// atmoCheap (fog.js; 0 full, 1 reduced, 2 minimal) thins them out on slow devices.
import { ShaderChunk } from 'three';

const SUN_SHADOW_GLSL = /* glsl */`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && defined( SHADOWMAP_TYPE_PCF )

float atmoFarShadow( float phi, float lift ) {
  vec3 c = vDirectionalShadowCoord[ 1 ].xyz / vDirectionalShadowCoord[ 1 ].w;
  c.z += directionalLightShadows[ 1 ].shadowBias - lift;
  vec2 e = abs( c.xy - 0.5 );
  float inside = 1.0 - smoothstep( 0.46, 0.5, max( e.x, e.y ) );
  if ( inside <= 0.0 || c.z > 1.0 ) return 0.75;
  vec2 r = directionalLightShadows[ 1 ].shadowRadius / directionalLightShadows[ 1 ].shadowMapSize;
  float s = texture( directionalShadowMap[ 1 ], c );
  // One tap already blends four 33 cm texels. Far off only an edge is worth more; within
  // 80 m those texels would show as stairs beside the edge, so there it is always four.
  if ( gl_FragCoord.w < 0.0125 && ( atmoCheap > 1.5 || s <= 0.0 || s >= 1.0 ) ) return mix( 0.75, s, inside );
  s = 0.0;
  for ( int i = 0; i < 4; i ++ ) s += texture( directionalShadowMap[ 1 ], vec3( c.xy + vogelDiskSample( i, 4, phi ) * r, c.z ) );
  return mix( 0.75, s * 0.25, inside );
}

float atmoSunShadow() {
  float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;
  vec3 c = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w;
  vec2 e = abs( c.xy - 0.5 );
  float away = smoothstep( 0.4, 0.49, max( e.x, e.y ) ); // 0 in the near box, 1 outside
  if ( away >= 1.0 || c.z > 1.0 ) return atmoFarShadow( phi, 0.0 );

  c.z += directionalLightShadows[ 0 ].shadowBias;
  vec2 texel = 1.0 / directionalLightShadows[ 0 ].shadowMapSize;
  // how much of the occlusion comes from things more than a few metres away?
  float near = 0.0, high = 0.0;
  vec2 wide = texel * directionalLightShadows[ 0 ].shadowRadius;
  bool blur = atmoCheap < 1.5;
  if ( blur ) for ( int i = 0; i < 3; i ++ ) near += texture( directionalShadowMap[ 0 ], vec3( c.xy + vogelDiskSample( i, 3, phi ) * wide, c.z - 0.004 ) );
  float s;
  if ( ! blur || near > 2.999 || near < 0.001 ) {
    s = texture( directionalShadowMap[ 0 ], c ); // open ground, a tight contact shadow, or full shade
  } else {
    for ( int i = 0; i < 3; i ++ ) high += texture( directionalShadowMap[ 0 ], vec3( c.xy + vogelDiskSample( i, 3, phi ) * wide, c.z - 0.03 ) );
    float k = ( 3.0 - high ) / max( 3.0 - near, 0.01 );
    vec2 r = mix( texel * 1.2, wide, clamp( k, 0.0, 1.0 ) );
    // beyond 60 m the penumbra is a few pixels wide
    int n = atmoCheap > 0.5 || gl_FragCoord.w < 0.0167 ? 5 : 12;
    s = 0.0;
    for ( int i = 0; i < 12; i ++ ) {
      if ( i >= n ) break;
      s += texture( directionalShadowMap[ 0 ], vec3( c.xy + vogelDiskSample( i, n, phi ) * r, c.z ) );
    }
    s /= float( n );
  }
  // towers farther toward the sun than the near box reaches
  if ( s > 0.0 ) s = min( s, max( atmoFarShadow( phi, 0.2 ), away ) );
  return away > 0.0 ? mix( s, atmoFarShadow( phi, 0.0 ), away ) : s;
}
#endif
`;

const LOOP = /#pragma unroll_loop_start\s+for \( int i = 0; i < NUM_DIR_LIGHTS; i \+\+ \) \{[\s\S]*?#pragma unroll_loop_end/;

export function installSunShadow() {
  ShaderChunk.shadowmap_pars_fragment += SUN_SHADOW_GLSL;
  const src = ShaderChunk.lights_fragment_begin;
  if (!LOOP.test(src)) return; // unknown three version: plain shadows still work
  ShaderChunk.lights_fragment_begin = src.replace(LOOP, (loop) => /* glsl */`
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 1 && defined( SHADOWMAP_TYPE_PCF )
  directionalLight = directionalLights[ 0 ];
  getDirectionalLightInfo( directionalLight, directLight );
#ifdef ATMO_LAMBERT
  if ( dot( geometryNormal, directLight.direction ) > 0.0 )
#endif
  {
    float atmoLit = ( directLight.visible && receiveShadow ) ? atmoSunShadow() : 1.0;
    directLight.color *= atmoLit;
    if ( atmoLit > 0.0 ) RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  }
#else
${loop}
#endif
`);
}
