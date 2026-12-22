// The dog (public/cast/dog.glb, sculpted by dev/cast/dog): a small scruffy terrier lying on
// his mat, chin on his paws. Faces +X, his right side to the camera (+Z).
//   coat   one skinned mesh drawn LAYERS times (instanced), each layer a little further out
//          along the lie of the coat with fewer strands left in it: fur with depth
//   tufts  ribbons of longer hair, cut into strands in the shader: beard, brows, outline
//   hard   nose, eyes, lids, claws, collar, tag
// createModelDog(asset, {soft}) -> {root, update(time, dt, cues), letterAnchor, dispose}.
// Cues say what he is doing (see REST); everything below them is his own: breath, dreams,
// and springs that let ears, tail, brows and the tag arrive after the head does.
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { makeCastMaterial } from './castMaterial.js';
import { sampleTrack, segment, smoother, easeInOutSine, easeOutCubic } from '../cameraPaths.js';

const LAYERS = 14;
/** Where the letter lies on his back (rest space); the coat is pressed flat under it. */
const LETTER = new THREE.Vector3(-0.135, 0.246, 0.004);

/** Asleep. lift: head up 0..1; yaw (toward the camera +), pitch (up +), roll; lids 0 shut..1 open. */
export const REST = { lift: 0, yaw: 0, pitch: 0, roll: 0, lidR: 0, lidL: 0, brow: 0, earR: 0, earL: 0, sniff: 0, thump: 0, sigh: 0, press: 0 };

const FLOW_VERTEX = /* glsl */`
attribute vec4 _fur;
uniform vec4 uLetter; uniform float uTime;
varying float vH; varying vec3 vP0; varying vec3 vStrand; varying float vLen;`;

function coatMaterial(soft, uniforms) {
  return makeCastMaterial({
    like: soft, kind: 'fur', fuzz: 0.75, key: 'dog-coat', vertexColors: true, roughness: 0.92,
    patch(sh) {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\n${FLOW_VERTEX}`)
        .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
vH = float( gl_InstanceID ) / ${(LAYERS - 1).toFixed(1)};
vP0 = position;
float under = uLetter.w * ( 1.0 - smoothstep( 0.05, 0.12, length( ( position - uLetter.xyz ) * vec3( 0.8, 0.6, 1.0 ) ) ) );
vLen = _fur.w * ( 1.0 - 0.72 * under );
vec3 lie = _fur.xyz * ( 1.0 + under );
lie.y -= 0.35;                                   // hair hangs
lie += 0.10 * sin( uTime * vec3( 1.3, 1.1, 1.7 ) + position.zxy * 21.0 );   // and stirs
transformed += ( normal * vH * ( 1.0 - 0.28 * vH ) + lie * vH * vH * 0.62 ) * vLen;
#ifdef USE_SKINNING
vStrand = ( bindMatrixInverse * skinMatrix * bindMatrix * vec4( _fur.xyz + normal * 0.5, 0.0 ) ).xyz;
#else
vStrand = _fur.xyz;
#endif
vStrand = normalMatrix * vStrand;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */`#include <common>
varying float vH; varying vec3 vP0; varying vec3 vStrand; varying float vLen;
vec4 furHash( vec3 p ) { vec4 q = fract( vec4( p.xyzx ) * vec4( 0.1031, 0.1030, 0.0973, 0.1099 ) ); q += dot( q, q.wzxy + 33.33 ); return fract( ( q.xxyz + q.yzzw ) * q.zywx ); }`)
        .replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
{
  // strands stand in cells of the coat's own space, so they never swim or show a seam;
  // toward the tips neighbours lean together into locks
  vec3 lean = sin( vP0.yzx * 330.0 + 2.0 * sin( vP0.zxy * 170.0 ) ) + 0.6 * sin( vP0.zxy * 610.0 );
  vec3 q = ( vP0 + lean * vH * vH * 0.0022 ) * 370.0;
  vec3 c = floor( q ); vec4 r = furHash( c );
  float d = length( q - c - 0.5 - ( r.xyz - 0.5 ) * 0.5 );
  float tall = 0.55 + 0.45 * r.w;
  float rad = 0.74 * sqrt( max( 0.0, 1.0 - vH / tall ) );
  float w = fwidth( d ) + 1e-4;
  float a = vH < 0.01 ? 1.0 : saturate( 0.5 + ( rad - d ) / max( w, 0.12 ) );
  // too small to draw one by one: fade to an even cover instead of sparkling
  a = mix( a, vH < 0.01 ? 1.0 : saturate( 1.25 * rad * rad * 1.6 ), smoothstep( 0.7, 1.6, w ) );
  if ( a < 0.5 ) discard;
  float lock = 0.5 + 0.5 * sin( vP0.x * 210.0 + 2.2 * sin( vP0.y * 140.0 ) + 1.7 * sin( vP0.z * 160.0 ) );
  diffuseColor.rgb *= mix( mix( 0.72, 0.34, smoothstep( 0.004, 0.015, vLen ) ), 1.08, pow( vH, 0.8 ) ) * ( 0.84 + 0.28 * r.w ) * ( 0.86 + 0.22 * lock );
}`)
        .replace('#include <aomap_fragment>', STRAND_LIGHT);
    },
  });
}

/** Two soft highlights along the hair (the sun's, and the sky's), for coat and tufts alike. */
const STRAND_LIGHT = /* glsl */`{
  vec3 T = normalize( vStrand + 1e-5 );
  #if NUM_DIR_LIGHTS > 0
    vec3 Hh = normalize( directLight.direction + geometryViewDir + 1e-4 ); float th = dot( T, Hh );
    reflectedLight.directSpecular += directLight.color * diffuseColor.rgb * 0.13 * pow( max( 1.0 - th * th, 0.0 ), 10.0 ) * smoothstep( -0.2, 0.5, dot( normal, directLight.direction ) ) * vH;
  #endif
  vec3 Hs = normalize( cUp + geometryViewDir + 1e-4 ); float ts = dot( T, Hs );
  cSky += diffuseColor.rgb * 0.30 * pow( max( 1.0 - ts * ts, 0.0 ), 8.0 ) * vH;
}
#include <aomap_fragment>`;

function tuftMaterial(soft, uniforms) {
  return makeCastMaterial({
    like: soft, kind: 'fur', fuzz: 0.6, key: 'dog-tufts', vertexColors: true, roughness: 0.9, side: THREE.DoubleSide,
    patch(sh) {
      Object.assign(sh.uniforms, uniforms);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float _lock;\nuniform float uTime; uniform vec4 uLetter;\nvarying vec2 vRib; varying float vLock; varying float vH; varying vec3 vStrand;')
        .replace('#include <begin_vertex>', /* glsl */`#include <begin_vertex>
vRib = uv; vLock = _lock; vH = 0.25 + 0.75 * uv.y;
transformed += 0.0016 * uv.y * uv.y * sin( uTime * vec3( 1.9, 1.3, 1.6 ) + _lock * 40.0 );
float under = uLetter.w * ( 1.0 - smoothstep( 0.05, 0.11, length( ( position - uLetter.xyz ) * vec3( 0.8, 0.4, 1.0 ) ) ) );
transformed.y -= under * uv.y * 0.016;
vStrand = vec3( 0.0, -1.0, 0.0 );`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vRib; varying float vLock; varying float vH; varying vec3 vStrand;')
        // both faces of a ribbon are lit as the coat it lies on
        .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0;\nvec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;')
        .replace('#include <map_fragment>', /* glsl */`#include <map_fragment>
{
  float x = vRib.x * 5.0, id = floor( x ), f = abs( fract( x ) - 0.5 ) * 2.0;
  float r = fract( sin( id * 12.9 + floor( vLock * 997.0 ) * 7.13 ) * 43758.5 );
  float end = 0.55 + 0.45 * r, t = vRib.y / end;
  float wide = 1.05 - 0.95 * smoothstep( 0.25, 1.0, t );
  float a = t > 1.0 ? 0.0 : saturate( 0.5 + ( wide - f ) / max( 2.0 * fwidth( x ), 0.25 ) );
  if ( a < 0.5 ) discard;
  diffuseColor.rgb *= ( 0.72 + 0.5 * r ) * mix( 0.42, 1.12, smoothstep( 0.0, 0.7, vRib.y ) );
}`)
        .replace('#include <aomap_fragment>', STRAND_LIGHT);
    },
  });
}

function hardMaterial(soft) {
  return makeCastMaterial({
    like: soft, kind: 'plain', key: 'dog-hard', vertexColors: true, roughness: 1, side: THREE.DoubleSide,
    patch(sh) {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float _surf;\nvarying float vSurf; varying vec3 vP0;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurf = _surf; vP0 = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vSurf; varying vec3 vP0;')
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = min( vSurf, 0.9 );')
        // the pebbled leather of his nose
        .replace('#include <map_fragment>', '#include <map_fragment>\nif ( vSurf > 0.42 && vSurf < 0.9 && vP0.x > 0.42 ) diffuseColor.rgb *= 0.75 + 0.5 * smoothstep( -0.4, 0.6, sin( vP0.x * 3100.0 ) * sin( vP0.y * 2900.0 ) * sin( vP0.z * 3000.0 ) );')
        .replace('#include <opaque_fragment>', 'if ( vSurf > 0.99 ) outgoingLight = max( outgoingLight, vec3( 0.75 ) * ( 0.45 + reflectedLight.indirectDiffuse / max( diffuseColor.rgb, vec3( 0.05 ) ) ) );\n#include <opaque_fragment>');
    },
  });
}

/** A damped spring on an angle. */
function spring(k, c) {
  const s = { x: 0, v: 0, step(target, dt) { for (let h = Math.min(dt, 0.1); h > 1e-6; h -= 1 / 90) { const d = Math.min(h, 1 / 90); s.v += (k * (target - s.x) - c * s.v) * d; s.x += s.v * d; } return s.x; } };
  return s;
}
const bump = (t, a, b) => { const u = segment(t, a, b); return u > 0 && u < 1 ? Math.sin(u * Math.PI) ** 2 : 0; };

export function createModelDog(asset, { soft }) {
  const root = new THREE.Group();
  root.name = 'dog';
  const scene = cloneSkinned(asset.scene);
  root.add(scene);
  const uniforms = { uTime: { value: 0 }, uLetter: { value: new THREE.Vector4(LETTER.x, LETTER.y - 0.03, LETTER.z, 0) } };
  const materials = { coat: coatMaterial(soft, uniforms), tufts: tuftMaterial(soft, uniforms), hard: hardMaterial(soft) };
  const bone = {}, owned = [];
  scene.traverse((o) => {
    if (o.isBone) bone[o.name] = o;
    if (!o.isSkinnedMesh) return;
    const name = o.name in materials ? o.name : o.material.name;
    o.material = materials[name];
    o.frustumCulled = false;
    o.receiveShadow = true;
    if (name !== 'coat') return;
    const g = new THREE.InstancedBufferGeometry();
    g.setIndex(o.geometry.index);
    for (const [k, a] of Object.entries(o.geometry.attributes)) g.setAttribute(k, a);
    g.instanceCount = LAYERS;
    o.geometry = g;
    owned.push(g);
    o.castShadow = true; // of the skin alone
    o.onBeforeShadow = () => { g.instanceCount = 1; };
    o.onAfterShadow = () => { g.instanceCount = LAYERS; };
  });
  const rest = {};
  for (const [k, b] of Object.entries(bone)) rest[k] = b.position.clone();

  const letterAnchor = new THREE.Object3D();
  letterAnchor.position.copy(LETTER).sub(new THREE.Vector3(-0.13, 0.165, 0));
  bone.spine1.add(letterAnchor);

  const turn = (name, x, y, z) => bone[name].rotation.set(x, y, z, 'YZX');
  const move = (name, x, y, z) => bone[name].position.set(rest[name].x + x, rest[name].y + y, rest[name].z + z);
  const S = { earR: spring(150, 13), earL: spring(135, 12), earRy: spring(120, 11), earLy: spring(130, 12), tag: spring(210, 5), tagY: spring(180, 5), browR: spring(260, 24), browL: spring(230, 23), skin: spring(90, 12) };
  const tail = Array.from({ length: 6 }, (_, i) => ({ y: spring(190 - i * 18, 17), z: spring(210 - i * 20, 18) }));
  let prev = null;

  function update(time, dt, cues = REST) {
    const c = { ...REST, ...cues }, D = Math.max(dt, 1e-4);
    uniforms.uTime.value = time;
    uniforms.uLetter.value.w = c.press;
    const awake = Math.max(c.lift, c.lidR * 0.5), asleep = 1 - awake;

    // ---- breath: in over two fifths of the cycle, a longer fall, a rest at the bottom
    const u = (time * (0.24 + 0.05 * awake)) % 1;
    const inOut = u < 0.4 ? easeInOutSine(u / 0.4) : u < 0.85 ? 1 - easeInOutSine((u - 0.4) / 0.45) : 0;
    const breath = inOut * (1 - Math.abs(c.sigh)) * 0.9 + c.sigh * 1.9;
    const swell = 0.0052 * breath;
    move('ribR', -swell * 0.3, swell * 0.7, swell); move('ribL', -swell * 0.3, swell * 0.7, -swell);
    const late = 0.004 * breath; // the belly follows the ribs
    move('belly', 0, -late * 0.6, 0);
    move('spine1', 0, 0.0016 * breath, 0); move('spine2', 0, 0.0030 * breath, 0);

    // ---- the letter's touch gives the back a little; a relaxed curl toward the camera
    turn('hips', 0.05, 0.10, 0);
    turn('spine1', 0.02, -0.10, -0.012 * c.press);
    turn('spine2', 0, -0.10, 0.012 * c.press);
    turn('chest', -0.03 * c.lift, -0.06 - 0.12 * Math.max(0, c.yaw) * 0.3, 0.05 * c.lift + 0.006 * breath);

    // ---- head and neck. Down: the neck lies along the paws, the chin between them.
    const down = 1 - c.lift, nod = 0.012 * breath * down;
    const yaw = -c.yaw;
    turn('neck1', 0, yaw * 0.34 + 0.05 * down, -1.10 * down + 0.16 * c.lift + nod);
    turn('neck2', c.roll * 0.3, yaw * 0.26, -0.05 * down + 0.12 * c.lift);
    turn('head', c.roll * 0.7, yaw * 0.40 + 0.04 * down, 1.10 * down - 0.26 * c.lift + c.pitch - nod * 0.6);
    const sn = c.sniff * (0.5 + 0.5 * Math.sin(time * 31)) * (0.6 + 0.4 * Math.sin(time * 5.1));
    move('nose', -0.0008 * sn, 0.0016 * sn, 0);
    turn('jaw', 0, 0, 0.0 - 0.05 * Math.max(0, c.sigh) - 0.012 * sn);
    bone.head.rotation.z += 0.02 * sn;

    // ---- how fast the head is going, for all that hangs from it
    const now = { z: -1.1 * down + c.pitch + 0.2 * c.lift, y: yaw, x: c.roll };
    const vel = prev ? { z: (now.z - prev.z) / D, y: (now.y - prev.y) / D, x: (now.x - prev.x) / D } : { z: 0, y: 0, x: 0 };
    prev = now;
    const cl = THREE.MathUtils.clamp;

    // ---- dreams: now and then a paw paddles, an ear flicks
    const dream = asleep * asleep, cyc = time % 7.3;
    const paddle = dream * (bump(cyc, 4.6, 4.85) + 0.7 * bump(cyc, 4.95, 5.15) + 0.5 * bump(cyc, 5.3, 5.5));
    turn('pawR', 0, 0.05 * paddle, 0.16 * paddle); turn('toesR', 0, 0, 0.22 * paddle - 0.05);
    turn('pawL', 0, -0.02, 0.05 * dream * bump(cyc, 4.8, 5.1));
    turn('footR', 0, 0, 0.12 * dream * bump(cyc, 5.0, 5.3)); 
    const flick = dream * (bump(cyc, 2.1, 2.24) + 0.6 * bump(cyc, 2.3, 2.42));

    // ---- ears: pricked by the cues, dragged by the head, folded loosely at the tip
    const eR = S.earR.step(c.earR + flick + cl(-vel.z * 0.05, -0.5, 0.8), dt), eL = S.earL.step(c.earL + cl(-vel.z * 0.05, -0.5, 0.8), dt);
    const yR = S.earRy.step(cl(-vel.y * 0.035, -0.4, 0.4), dt), yL = S.earLy.step(cl(-vel.y * 0.035, -0.4, 0.4), dt);
    turn('ear1R', -0.05 * eR, -0.12 * eR + yR * 0.3, 0.10 * eR); turn('ear1L', 0.05 * eL, 0.12 * eL + yL * 0.3, 0.10 * eL);
    turn('ear2R', -0.08 * eR - 0.4 * c.roll, yR * 0.5, 0.18 * eR + 0.25 * down); turn('ear2L', 0.08 * eL - 0.4 * c.roll, yL * 0.5, 0.18 * eL + 0.25 * down);
    turn('ear3R', -0.05 * eR - 0.3 * c.roll, yR * 0.5, 0.20 * eR + 0.15 * down); turn('ear3L', 0.05 * eL - 0.3 * c.roll, yL * 0.5, 0.20 * eL + 0.15 * down);

    // ---- lids and brows. Rest geometry: eyes open.
    for (const [n, s, open] of [['R', 1, c.lidR], ['L', -1, c.lidL]]) {
      const shut = 1 - open;
      bone[`lidU${n}`].quaternion.setFromAxisAngle(_ax.set(-0.50 * s, 0, 0.86).normalize(), -0.86 * shut);
      bone[`lidD${n}`].quaternion.setFromAxisAngle(_ax, 0.22 * shut);
      bone[`eye${n}`].rotation.set(0, 0, 0.0);
    }
    const bR = S.browR.step(c.brow + 0.3 * c.lidR, dt), bL = S.browL.step(c.brow * 0.7 + 0.3 * c.lidL, dt);
    move('browR', 0, 0.0052 * bR, 0); move('browL', 0, 0.0052 * bL, 0);

    // ---- tail: thumps travel out to the tip; the tag swings on its ring
    let ty = 0, tz = c.thump;
    tail.forEach((s, i) => {
      const y = s.y.step(ty, dt), z = s.z.step(tz, dt);
      const a = bone[`tail${i + 1}`];
      a.rotation.set(i ? 0 : 0, y + 0.05 * Math.sin(time * 0.7 + i), 0, 'YZX');
      // lift about the axis across each piece: toward the camera side the tail runs along +Z
      _ax.subVectors(TAIL_DIR[i], _v.set(0, 0, 0)).cross(UP).normalize();
      a.quaternion.multiply(_q.setFromAxisAngle(_ax, z * (i === 0 ? 0.55 : 0.12)));
      ty = y * 0.9; tz = z;
    });
    const tag = S.tag.step(cl(-vel.z * 0.22, -0.9, 0.9), dt), tagY = S.tagY.step(cl(vel.y * 0.12, -0.8, 0.8), dt);
    turn('tag', tagY, 0, 0.9 * down + tag);
  }

  update(0, 0, REST);
  return {
    root, bones: bone, letterAnchor, update,
    dispose() {
      root.parent?.remove(root);
      for (const g of owned) { g.setIndex(null); for (const k of Object.keys(g.attributes)) g.deleteAttribute(k); g.dispose(); }
      for (const m of Object.values(materials)) m.dispose();
      scene.traverse((o) => o.isSkinnedMesh && o.skeleton.dispose());
    },
  };
}
const _ax = new THREE.Vector3(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);
const TAIL_DIR = [[-0.038, -0.032, 0.006], [-0.028, -0.04, 0.016], [-0.01, -0.034, 0.032], [0.01, -0.014, 0.04], [0.024, -0.004, 0.038], [0.03, -0.002, 0.032]].map((d) => new THREE.Vector3(...d));

// ------------------------------------------------------------------ the scene
const io = easeInOutSine, s = smoother, out = easeOutCubic;
/**
 * He sleeps; a letter comes down on his back. Times are seconds after it touches (`land`).
 * (at PACE 1). Every action has its small wind-up and its overlap: ear, then eye, then brow, then head.
 */
const T = {
  earR: [[0.02, 0], [0.16, 1.15, out], [0.34, 0.35, io], [0.5, 0.95, out], [1.0, 0.7, io], [2.5, 0.75, io], [2.85, 1.15, out], [3.9, 0.9, io], [5.2, 0, s]],
  earL: [[0.35, 0], [0.55, 0.6, out], [1.1, 0.45, io], [2.55, 0.5, io], [2.95, 1.2, out], [3.9, 0.9, io], [5.3, 0, s]],
  lidR: [[0.28, 0], [0.46, 0.62, out], [0.62, 0.5, io], [0.82, 1, s], [1.72, 0.95], [1.8, 0.1, io], [1.92, 1, io], [3.35, 1], [3.43, 0.05, io], [3.55, 1, io], [4.3, 0.9, io], [5.2, 0.28, s], [5.9, 0, s]],
  lidL: [[0.62, 0], [0.86, 0.9, out], [1.72, 0.95], [1.8, 0.1, io], [1.92, 1, io], [3.35, 1], [3.43, 0.05, io], [3.55, 1, io], [4.2, 0.9, io], [5.0, 0.15, s], [5.5, 0, s]],
  brow: [[0.3, 0], [0.55, 1, out], [0.95, 0.5, io], [2.3, 0.6, io], [2.75, 1.25, out], [3.7, 0.9, io], [4.8, 0, s]],
  lift: [[0.62, 0], [0.8, -0.05, io], [1.60, 1.03, s], [1.95, 0.97, io], [4.15, 0.97], [4.35, 1.02, io], [5.45, -0.03, s], [5.8, 0, io]],
  yaw: [[0.7, 0], [0.82, -0.06, io], [1.88, 1.74, s], [2.05, 1.80, io], [2.35, 1.84, io], [2.95, 0.98, s], [3.2, 1.05, io], [4.1, 1.03], [5.35, 0.02, s], [5.8, 0.06, io]],
  pitch: [[0.8, 0], [1.80, -0.18, s], [2.05, -0.30, io], [2.35, -0.26, io], [2.9, 0.04, s], [4.2, 0.03], [4.7, 0.05, io], [5.6, 0, s]],
  roll: [[2.6, 0], [3.0, 0.34, s], [3.35, 0.30, io], [4.0, 0.31], [4.7, 0, s]],
  sniff: [[1.75, 0], [1.9, 1, io], [2.3, 1], [2.45, 0, io]],
  sigh: [[4.15, 0], [4.75, 0.9, io], [5.75, -0.35, s], [6.6, 0, io]],
};
/** Three soft thumps: up slowly, down by its own weight. */
const THUMPS = [[2.95, 1], [3.42, 0.9], [3.9, 0.55]];
const PACE = 1.22; // the letter's ending is only a few seconds: he has seen it, and you, before the card
export function letterCues(time, land) {
  const t = (time - land) * PACE, c = {};
  for (const [k, tr] of Object.entries(T)) c[k] = t < tr[0][0] ? tr[0][1] : sampleTrack(tr, t);
  c.thump = 0;
  for (const [a, k] of THUMPS) c.thump += k * (smoother(segment(t, a, a + 0.2)) - segment(t, a + 0.2, a + 0.33) ** 2);
  c.press = easeOutCubic(segment(t, -0.02, 0.35)) + 0.35 * bump(t, 0, 0.4);
  return c;
}

/** The dev studio (dev/cast-studio.js): the scene with the letter landing at 1.5 s. */
export async function studio({ scene, soft }) {
  const { preloadCast } = await import('./assets.js');
  const dog = createModelDog(await preloadCast('dog'), { soft });
  scene.add(dog.root);
  const letter = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.2).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xf6f0e2, side: THREE.DoubleSide }));
  dog.letterAnchor.add(letter); letter.castShadow = true;
  const LAND = 1.5;
  return { focus: [0.05, 0.14, 0], dist: 1.6, update(t, dt) { letter.visible = t > LAND && !globalThis.__noLetter; dog.update(t, dt, letterCues(t, LAND)); } };
}
