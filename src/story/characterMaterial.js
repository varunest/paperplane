// The shared material of everyone in the story: skin, hair, wool, woven cloth, fur,
// feathers, one MeshStandardMaterial whose response is chosen per vertex by the `dtl`
// attribute [weight, tile], so a whole person is still a handful of draw calls.
//
//   skin   light bleeds past the terminator (warm, red first) and through thin edges
//          held against the sun (ears, fingers); a fine uneven sheen
//   hair   two highlights along the strands (Kajiya-Kay), one the colour of the light,
//          one the colour of the hair; thin edges glow when the sun is behind them
//   wool, fur   stitches or strokes in relief, a soft halo of fibres catching the light
//   weave  threads in relief
//   feather sheen  green to violet with the viewing angle
//
// The sun's shadow map is much too coarse for a person to shade themself, so its
// lookup is moved toward the sun: the city shades them, they don't.
// `userData.room` = Vector4(dir to the window, strength): indoors the sky only
// arrives from the window's side.
import * as THREE from 'three';
import { noiseTexture } from '../core/noiseTex.js';
import { sunDirection } from '../core/palette.js';

/** Detail tiles for the `dtl` attribute. */
export const D = { KNIT: 0, HAIR: 1, WEAVE: 2, FUR: 3, IRID: 4, SKIN: 5 };

let detailTex = null;
/**
 * 512x512 atlas of four tileable 256 px relief maps (also used as greyscale
 * multipliers, mean ~0.85, scaled x1.18 in the shader): knit stitches, hair
 * strands, woven cloth, fur. Shared by every material and never disposed (it is tiny).
 */
function detailTexture() {
  if (detailTex || typeof document === 'undefined') return detailTex;
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  let seed = 99;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  // uv (0,0) is the canvas' bottom-left (flipY): tile t at uv offset (t%2, t>>1) * 0.5
  const tile = (t, draw) => {
    const x0 = (t % 2) * 256, y0 = t < 2 ? 256 : 0;
    g.save();
    g.beginPath(); g.rect(x0, y0, 256, 256); g.clip();
    g.translate(x0, y0);
    draw();
    g.restore();
  };
  const wrap = (fn) => { for (const dx of [-256, 0, 256]) for (const dy of [-256, 0, 256]) fn(dx, dy); };
  const grey = (v, a = 1) => `rgba(${v},${v},${v},${a})`;
  // knit: columns of V stitches (16 x 16 per tile), each leg a plied, slightly uneven strand of yarn
  tile(0, () => {
    g.fillStyle = grey(96); g.fillRect(0, 0, 256, 256);
    g.lineCap = 'round';
    for (let cy = -1; cy < 17; cy++) {
      for (let cx = 0; cx < 16; cx++) {
        const x = cx * 16 + 8, y = cy * 16 + 8, v = 206 + Math.round(((cx * 7 + ((cy + 16) % 16) * 13) % 11) * 2.2);
        for (const s of [-1, 1]) {
          const leg = (w, val, off) => {
            g.strokeStyle = grey(val); g.lineWidth = w;
            g.beginPath(); g.moveTo(x + s * (6.4 + off), y - 8.5); g.quadraticCurveTo(x + s * (4.6 + off), y + 1, x + s * (1.4 + off * 0.4), y + 8); g.stroke();
          };
          leg(6.6, v - 58, 0); leg(4.8, v - 14, 0); leg(2.6, v + 18, -0.4);
          // the ply of the yarn
          g.strokeStyle = grey(v - 50, 0.5); g.lineWidth = 0.8;
          for (let k = 0; k < 3; k++) { const yy = y - 6 + k * 5, xx = x + s * (5.8 - k * 1.5); g.beginPath(); g.moveTo(xx - 1.8, yy - 1); g.lineTo(xx + 1.8, yy + 1.4); g.stroke(); }
        }
      }
    }
    // loose fibres
    for (let i = 0; i < 160; i++) {
      const x = r() * 256, y = r() * 256, a = r() * 6.28, l = 4 + r() * 9;
      g.strokeStyle = grey(235, 0.25); g.lineWidth = 0.7;
      wrap((dx, dy) => { g.beginPath(); g.moveTo(x + dx, y + dy); g.quadraticCurveTo(x + dx + Math.cos(a) * l, y + dy + Math.sin(a) * l, x + dx + Math.cos(a + 1) * l, y + dy + Math.sin(a + 1) * l); g.stroke(); });
    }
  });
  // hair: long fine strands with a gentle wave (tileable vertically: whole periods)
  tile(1, () => {
    g.fillStyle = grey(196); g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 420; i++) {
      const x = r() * 256, v = 120 + Math.round(r() * 135), w = 0.5 + r() * r() * 2.2, ph = r() * 6.28, a = 1 + r() * 2.5;
      g.strokeStyle = grey(v, 0.5 + r() * 0.45); g.lineWidth = w;
      for (const dx of [-256, 0, 256]) {
        g.beginPath();
        for (let y = 0; y <= 256; y += 8) {
          const xx = x + dx + Math.sin((y / 256) * Math.PI * 2 * 2 + ph) * a;
          if (y === 0) g.moveTo(xx, y); else g.lineTo(xx, y);
        }
        g.stroke();
      }
    }
  });
  // woven cloth: an over/under plain weave (4 px threads) and a few slubs
  tile(2, () => {
    g.fillStyle = grey(170); g.fillRect(0, 0, 256, 256);
    for (let y = 0; y < 256; y += 4) {
      for (let x = 0; x < 256; x += 4) {
        const over = ((x + y) / 4) % 2 === 0;
        const v = (over ? 228 : 196) + Math.round((r() - 0.5) * 18);
        g.fillStyle = grey(v);
        if (over) g.fillRect(x, y + 0.5, 4, 3); else g.fillRect(x + 0.5, y, 3, 4);
      }
    }
    for (let i = 0; i < 40; i++) {
      const x = r() * 256, y = Math.floor(r() * 64) * 4, l = 6 + r() * 20;
      g.fillStyle = grey(r() < 0.5 ? 245 : 165, 0.6);
      wrap((dx, dy) => g.fillRect(x + dx, y + dy + 1, l, 2));
    }
  });
  // fur / feathers: short soft strokes, mostly along v
  tile(3, () => {
    g.fillStyle = grey(190); g.fillRect(0, 0, 256, 256);
    g.lineCap = 'round';
    for (let i = 0; i < 1000; i++) {
      const x = r() * 256, y = r() * 256, a = Math.PI / 2 + (r() - 0.5) * 0.8, l = 7 + r() * 15;
      const v = r() < 0.55 ? 232 + r() * 23 : 118 + r() * 50;
      g.strokeStyle = grey(Math.round(v), 0.4 + r() * 0.4); g.lineWidth = 0.6 + r() * 1.3;
      wrap((dx, dy) => {
        if (x + dx < -24 || x + dx > 280 || y + dy < -24 || y + dy > 280) return;
        g.beginPath(); g.moveTo(x + dx, y + dy); g.quadraticCurveTo(x + dx + Math.cos(a) * l * 0.5, y + dy + Math.sin(a) * l * 0.5, x + dx + Math.cos(a + 0.25) * l, y + dy + Math.sin(a + 0.25) * l); g.stroke();
      });
    }
  });
  detailTex = new THREE.CanvasTexture(c);
  detailTex.colorSpace = THREE.NoColorSpace; // a multiplier, not a colour
  detailTex.anisotropy = 4;
  return detailTex;
}

const MAP_FRAGMENT = /* glsl */`
#ifdef USE_MAP
int stTile = int( vDtl.y + 0.5 );
float stW = vDtl.x;
float stTex = 0.85;
vec2 stDh = vec2( 0.0 );
if ( stW > 0.001 && stTile < 4 ) {
  vec2 off = vec2( mod( float( stTile ), 2.0 ), stTile > 1 ? 1.0 : 0.0 );
  vec2 dx = dFdx( vMapUv ), dy = dFdy( vMapUv );
  stTex = stSample( vMapUv, off, dx, dy );
  float hs = stTile == 0 ? 0.0030 : stTile == 1 ? 0.0016 : stTile == 2 ? 0.0006 : 0.0022;
  stDh = vec2( stSample( vMapUv + dx, off, dx, dy ) - stTex, stSample( vMapUv + dy, off, dx, dy ) - stTex ) * hs * stW;
  diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( stTex * 1.18 ), stW * ( stTile == 0 ? 0.75 : 1.0 ) );
}
// nothing living or worn is one flat colour
vec4 stNoise = texture2D( uNoise, vMapUv * 0.37 + vec2( vDtl.y * 0.13, 0.2 ) );
float stN = stNoise.r;
if ( stTile == 5 ) {
  diffuseColor.rgb *= mix( vec3( 0.97, 0.92, 0.9 ), vec3( 0.99, 1.04, 1.06 ), stN );
  // a weight over 1: freckles, faint, where the sun has been
  float fr5 = saturate( stW - 1.0 ) * ( stW > 1.02 ? smoothstep( 0.58, 0.72, texture2D( uNoise, vMapUv * 1.1 ).g ) : 0.0 );
  diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.9, 0.79, 0.72 ), fr5 );
}
else if ( stW > 0.001 ) diffuseColor.rgb *= 0.9 + 0.2 * stN;
if ( stTile == 4 ) {
  // the pigeon's neck: thin-film colours that slide from green to violet as the view turns
  float fr = 1.0 - abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
  float ph = fr * 1.25 + 0.16 * sin( vMapUv.x * 25.0 + vMapUv.y * 9.0 ) + 0.25 * ( stN - 0.5 );
  vec3 irid = mix( vec3( 0.05, 0.24, 0.13 ), vec3( 0.27, 0.09, 0.32 ), smoothstep( 0.25, 0.85, ph ) );
  diffuseColor.rgb = mix( diffuseColor.rgb, irid, stW * ( 0.45 + 0.5 * fr ) );
}
#endif`;

const LIGHTS_FRAGMENT = /* glsl */`#include <lights_fragment_begin>
#ifdef USE_MAP
{
  float nv = saturate( dot( normalize( vNormal ) * faceDirection, geometryViewDir ) ); // the form's own edge, not each stitch's
  float edge = 1.0 - nv;
  vec3 stUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
  #if NUM_DIR_LIGHTS > 0
    vec3 sL = directLight.direction, sC = directLight.color;
    float nl = dot( normal, sL );
    float toSun = saturate( - dot( geometryViewDir, sL ) );
    toSun *= toSun;
  #else
    vec3 sL = stUp, sC = vec3( 0.0 ); float nl = 0.0, toSun = 0.0;
  #endif
  vec3 alb = diffuseColor.rgb;
  vec3 kH = normalize( vec3( 0.45, 0.8, 0.4 ) * 0.985 + geometryViewDir );   // the lamps' key, see storyKey
  if ( stTile == 5 ) {
    // skin: scattered light wraps past the terminator, red the furthest
    vec3 w = vec3( 0.26, 0.13, 0.08 );
    vec3 wrap = saturate( ( vec3( nl ) + w ) / ( 1.0 + w ) ) - saturate( nl );
    reflectedLight.directDiffuse += sC * alb * RECIPROCAL_PI * ( wrap * 0.9 + vec3( 1.0, 0.42, 0.24 ) * edge * edge * edge * ( 0.05 + 0.95 * toSun ) * 0.36 );
    stKeySpec = vec3( 0.07 * pow( saturate( dot( normal, kH ) ), 22.0 ) );
  } else if ( stTile == 1 ) {
    // hair: tangents run along v of the strand's uv
    vec3 dp1 = dFdx( vViewPosition ), dp2 = dFdy( vViewPosition );
    vec2 du1 = dFdx( vMapUv ), du2 = dFdy( vMapUv );
    vec3 T = dp2 * du1.x - dp1 * du2.x;
    float tl = dot( T, T );
    if ( tl > 1e-22 ) {
      T *= inversesqrt( tl );
      // square to the smooth normal: the highlight runs on from facet to facet
      vec3 Ns = normalize( vNormal );
      T = normalize( T - Ns * dot( T, Ns ) + 1e-5 );
      float jitter = ( stTex - 0.8 ) * 0.7;
      vec3 T1 = normalize( T + normal * ( jitter - 0.08 ) ), T2 = normalize( T + normal * ( jitter + 0.14 ) );
      vec3 H = normalize( sL + geometryViewDir + 1e-4 ), Hs = normalize( stUp + geometryViewDir + 1e-4 );
      float a1 = dot( T1, H ), a2 = dot( T2, H ), b1 = dot( T1, Hs );
      float lit = smoothstep( -0.25, 0.4, nl );
      reflectedLight.directSpecular += sC * lit * ( 0.05 * pow( max( 1.0 - a1 * a1, 0.0 ), 45.0 ) + alb * 0.3 * pow( max( 1.0 - a2 * a2, 0.0 ), 9.0 ) ) * stW;
      float k1 = dot( T1, kH ), k2 = dot( T2, kH );
      stKeySpec = ( 0.09 * pow( max( 1.0 - k1 * k1, 0.0 ), 50.0 ) + alb * 0.6 * pow( max( 1.0 - k2 * k2, 0.0 ), 14.0 ) ) * smoothstep( -0.3, 0.6, dot( normal, kH ) ) * stW;
      stSky = ( 0.03 + alb * 0.55 ) * pow( max( 1.0 - b1 * b1, 0.0 ), 14.0 ) * smoothstep( -0.2, 0.7, dot( normal, stUp ) ) * stW;
    }
    // the sun through the outermost strands
    reflectedLight.directDiffuse += sC * ( alb * 1.6 + vec3( 0.02, 0.01, 0.004 ) ) * edge * edge * edge * toSun * 0.17;
  } else if ( stW > 0.001 && stTile != 4 ) {
    // wool and fur: a halo of loose fibres (woven cloth has only a little)
    float fuzz = ( stTile == 2 ? 0.25 : 1.0 ) * edge * edge * edge;
    reflectedLight.directDiffuse += sC * mix( alb, vec3( 0.8 ), 0.12 ) * fuzz * ( 0.07 + 0.32 * toSun + 0.1 * saturate( nl + 0.4 ) );
    stSky = alb * fuzz * 0.35;
  } else if ( stTile == 4 ) {
    vec3 H = normalize( sL + geometryViewDir + 1e-4 );
    reflectedLight.directSpecular += sC * mix( vec3( 0.1, 0.5, 0.3 ), vec3( 0.5, 0.2, 0.6 ), edge ) * 0.12 * pow( saturate( dot( normal, H ) ), 18.0 ) * stW;
    stSky = mix( vec3( 0.03, 0.16, 0.09 ), vec3( 0.16, 0.06, 0.2 ), edge ) * 0.6 * stW;
  }
}
#endif`;

// A neck bends instead of tilting with the skull: below the jaw, vertices (in head space)
// are turned back by uNeck, the inverse of the head's turn, more and more toward the collar.
const NECK_VERTEX = /* glsl */`#include <beginnormal_vertex>
float neckW = smoothstep( 0.0, 1.0, ( 0.012 - position.y - max( 0.0, position.z - 0.018 ) * 1.3 ) / 0.085 );
vec4 neckQ = normalize( mix( vec4( 0.0, 0.0, 0.0, 1.0 ), uNeck, neckW ) );
objectNormal = neckTurn( objectNormal, neckQ );`;

/**
 * The story material (see the top of the file). uRim: the warm lamps' rim after
 * dusk, uKey: their glow on the camera's side; both driven by tintSoftMaterial.
 */
export function makeSoftMaterial({ side = THREE.FrontSide, roughness = 0.86, like = null } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness: 0, side });
  m.map = detailTexture();
  // `like`: another soft material whose light this one shares (it only bends its own neck)
  const L = like?.userData;
  if (like) m.emissive = like.emissive;
  const uRim = { value: L?.rim ?? new THREE.Color(0, 0, 0) };
  const uKey = { value: L?.key ?? new THREE.Color(0, 0, 0) };
  const uBounce = { value: L?.bounce ?? new THREE.Color(0, 0, 0) };
  const uRoom = { value: L?.room ?? new THREE.Vector4(0, 0, -1, 0) };
  const uSunWorld = { value: L?.sun ?? new THREE.Vector3(0, 0.3, -1).normalize() };
  const uNeck = { value: new THREE.Quaternion() };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uRim, uKey, uBounce, uNeck, uRoom, uSunWorld, uNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 dtl;\nvarying vec2 vDtl;\nuniform vec3 uSunWorld;\nuniform vec4 uNeck;\nvec3 neckTurn( vec3 v, vec4 q ) { return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v ); }')
      .replace('#include <beginnormal_vertex>', NECK_VERTEX)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDtl = dtl;\ntransformed = neckTurn( transformed, neckQ );')
      .replace('#include <shadowmap_vertex>', '#ifdef USE_SHADOWMAP\nworldPosition.xyz += uSunWorld * 0.9;\n#endif\n#include <shadowmap_vertex>');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uRim; uniform vec3 uKey; uniform vec3 uBounce; uniform vec4 uRoom; uniform sampler2D uNoise;
varying vec2 vDtl;`)
      .replace('#include <map_pars_fragment>', `#include <map_pars_fragment>
#ifdef USE_MAP
float stSample( vec2 uv, vec2 off, vec2 dx, vec2 dy ) {
  return textureGrad( map, ( fract( uv ) * 0.96 + 0.02 + off ) * 0.5, dx * 0.48, dy * 0.48 ).r;
}
#endif`)
      .replace('#include <map_fragment>', MAP_FRAGMENT)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
vec3 stSky = vec3( 0.0 ), stKeySpec = vec3( 0.0 );
#ifdef USE_MAP
if ( stTile == 5 ) roughnessFactor = 0.5 + 0.18 * stN;
else if ( stTile == 4 ) roughnessFactor = 0.42;
else if ( stW > 0.001 ) roughnessFactor = stTile == 1 ? 0.62 : 0.95;
else roughnessFactor *= 0.62;   // buttons, leather, eyes, metal: smoother than any cloth
#endif`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
#ifdef USE_MAP
if ( dot( stDh, stDh ) > 0.0 ) {
  // the tile's relief, in metres, as three's bump map does it
  vec3 dpx = dFdx( - vViewPosition ), dpy = dFdy( - vViewPosition );
  vec3 r1 = cross( dpy, normal ), r2 = cross( normal, dpx );
  float det = dot( dpx, r1 ) * faceDirection;
  vec3 n2 = abs( det ) * normal - sign( det ) * ( stDh.x * r1 + stDh.y * r2 );
  if ( dot( n2, n2 ) > 1e-22 ) normal = normalize( n2 );
}
#endif`)
      .replace('#include <lights_fragment_begin>', LIGHTS_FRAGMENT)
      .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse += irradiance * stSky;
if ( uRoom.w > 0.0 ) {
  float toWindow = dot( inverseTransformDirection( normal, viewMatrix ), uRoom.xyz );
  float room = mix( 1.0, mix( 0.42, 1.0, smoothstep( -0.75, 0.85, toWindow ) ), uRoom.w );
  reflectedLight.indirectDiffuse *= room; reflectedLight.indirectSpecular *= room;
}
#include <aomap_fragment>`)
      .replace('#include <opaque_fragment>', [
        // the lamps after dusk: a soft rim, and a gentle key from the camera's side that keeps colours alive
        'float storyRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);',
        'outgoingLight += uRim * storyRim * (0.25 + diffuseColor.rgb);',
        'float storyKey = 0.5 + 0.5 * dot(normal, normalize(vec3(0.45, 0.8, 0.4)));',
        'outgoingLight += diffuseColor.rgb * uKey * storyKey * storyKey * storyKey + uKey * stKeySpec;',
        // light coming back up off a page being read
        'float storyUp = saturate(0.35 + 0.65 * dot(normal, normalize(vec3(-0.1, -0.7, 0.7))));',
        'outgoingLight += diffuseColor.rgb * uBounce * storyUp * storyUp;',
        '#include <opaque_fragment>',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'story-material';
  m.userData.rim = uRim.value;
  m.userData.key = uKey.value;
  m.userData.bounce = uBounce.value;
  m.userData.neck = uNeck.value;
  m.userData.room = uRoom.value;
  m.userData.sun = uSunWorld.value;
  return m;
}

const _sunFrom = { sunElevation: 0.2, sunAzimuth: 0 };
const WARM_LIGHT = new THREE.Color(0xffc48a);
/**
 * Light the soft material from the palette. The sun and the sky light it like
 * everything else; the lamps and string lights, which are not real lights in
 * the scene, are added here after dusk: a warm rim and a warm key.
 */
export function tintSoftMaterial(m, palette, { rim = 0.35, fill = 0.05, warm = 0, key = 0.35 } = {}) {
  if (!palette || !m) return;
  const lights = palette.streetLights ?? 0;
  m.userData.rim.copy(WARM_LIGHT).multiplyScalar(rim * lights * (0.35 + warm * 0.5));
  m.emissive.copy(palette.hemiSky).multiplyScalar(fill * 0.15);
  m.userData.key.copy(WARM_LIGHT).multiplyScalar(key * lights * (1 + warm));
  if (Number.isFinite(palette.sunElevation)) {
    // toward the shadow-casting light (it never sinks below 0.2 rad: atmosphere/sky.js)
    _sunFrom.sunElevation = Math.max(0.2, palette.sunElevation); _sunFrom.sunAzimuth = palette.sunAzimuth;
    sunDirection(_sunFrom, m.userData.sun);
  }
}
