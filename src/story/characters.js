// Stylized procedural people (and a pigeon/robin and a dog) built from
// capsules, lathes and soft ellipsoids. No detailed faces: silhouette, hair
// volume and clothing do the work. Each rigid body part is ONE merged,
// vertex-coloured mesh, so a whole person is about 9 draw calls (lower body,
// torso, head, swaying hair locks, eyes, two upper arms, two forearms+hands).
//
// Fine detail is a shared canvas atlas (knit, hair strands, woven cloth, fur /
// feathers) applied per vertex through a `dtl` attribute [weight, tile], so a
// sweater can be knit while the hand beside it stays plain skin, in one mesh.
// Tile 4 is an iridescent sheen (the pigeon's neck).
//
// Rig (character local +Z is forward, +X is the character's left):
//   root -> hips (lower body mesh) -> chest (torso) -> head -> hair sway, eyes
//                                     chest -> shoulderL/R -> elbow -> hand
// Arms are posed with a two-bone IK (solveTwoBone) from hand targets given in
// chest space, so animation is just easing hand targets along curves.
// Idle life is built in: breathing, blinks, small weight shifts, a drifting
// gaze, and hair that lags behind head turns (and sways in pose.breeze).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { damp } from './cameraPaths.js';
import { runSync } from './framing.js';

// ------------------------------------------------------------------ IK (pure)
const _d = new THREE.Vector3();
const _perp = new THREE.Vector3();

/**
 * Two-bone IK. S shoulder, T target, L1/L2 bone lengths, pole = preferred
 * elbow direction. Writes the elbow into outE and the reached hand into outH.
 */
export function solveTwoBone(S, T, L1, L2, pole, outE, outH) {
  _d.subVectors(T, S);
  let dist = _d.length();
  if (dist < 1e-6) { _d.set(0, -1, 0); dist = 0; } else _d.divideScalar(dist);
  const minD = Math.abs(L1 - L2) + 1e-3, maxD = L1 + L2 - 1e-4;
  dist = Math.min(Math.max(dist, minD), maxD);
  outH.copy(S).addScaledVector(_d, dist);
  const a = (L1 * L1 - L2 * L2 + dist * dist) / (2 * dist);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  _perp.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_perp.lengthSq() < 1e-10) {
    _perp.set(1, 0, 0).addScaledVector(_d, -_d.x);
    if (_perp.lengthSq() < 1e-10) _perp.set(0, 0, 1).addScaledVector(_d, -_d.z);
  }
  _perp.normalize();
  outE.copy(S).addScaledVector(_d, a).addScaledVector(_perp, h);
  return outE;
}

// ------------------------------------------------------------------ detail atlas
/** Detail tiles for the `dtl` attribute. */
export const D = { KNIT: 0, HAIR: 1, WEAVE: 2, FUR: 3, IRID: 4 };

let detailTex = null;
/**
 * 512x512 atlas of four tileable 256 px greyscale multipliers (mean ~0.85,
 * scaled x1.18 in the shader): knit stitches, hair strands, woven cloth, fur.
 * Shared by every soft material and never disposed (it is tiny).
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
  // knit: columns of V stitches (16 x 16 per tile)
  tile(0, () => {
    g.fillStyle = grey(150); g.fillRect(0, 0, 256, 256);
    for (let cx = 0; cx < 16; cx++) {
      for (let cy = 0; cy < 16; cy++) {
        const x = cx * 16 + 8, y = cy * 16 + 8;
        const v = 222 + Math.round((r() - 0.5) * 20);
        for (const s of [-1, 1]) {
          const grd = g.createLinearGradient(x + s * 4, y - 6, x + s * 4, y + 7);
          grd.addColorStop(0, grey(v + 22)); grd.addColorStop(1, grey(v - 40));
          g.fillStyle = grd;
          g.beginPath();
          g.ellipse(x + s * 3.6, y, 3.6, 7.6, -s * 0.5, 0, Math.PI * 2);
          g.fill();
        }
      }
    }
  });
  // hair: long strands with a gentle wave (tileable vertically: whole periods)
  tile(1, () => {
    g.fillStyle = grey(206); g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 260; i++) {
      const x = r() * 256, v = 140 + Math.round(r() * 115), w = 0.6 + r() * 1.6, ph = r() * 6.28, a = 1 + r() * 2.5;
      g.strokeStyle = grey(v, 0.55 + r() * 0.4); g.lineWidth = w;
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
    g.fillStyle = grey(198); g.fillRect(0, 0, 256, 256);
    g.lineCap = 'round';
    for (let i = 0; i < 1100; i++) {
      const x = r() * 256, y = r() * 256, a = Math.PI / 2 + (r() - 0.5) * 0.7, l = 6 + r() * 12;
      const v = r() < 0.55 ? 236 + r() * 19 : 140 + r() * 40;
      g.strokeStyle = grey(Math.round(v), 0.5 + r() * 0.4); g.lineWidth = 0.8 + r() * 1.4;
      wrap((dx, dy) => {
        if (x + dx < -20 || x + dx > 276 || y + dy < -20 || y + dy > 276) return;
        g.beginPath(); g.moveTo(x + dx, y + dy); g.lineTo(x + dx + Math.cos(a) * l, y + dy + Math.sin(a) * l); g.stroke();
      });
    }
  });
  detailTex = new THREE.CanvasTexture(c);
  detailTex.colorSpace = THREE.NoColorSpace; // a multiplier, not a colour
  detailTex.anisotropy = 4;
  return detailTex;
}

// ------------------------------------------------------------------ materials
/**
 * Soft matte vertex-coloured material with a painterly rim term (uRim) and a
 * fill emissive; both are driven from the palette by the story module. The
 * detail atlas is applied per vertex (`dtl` attribute; absent = plain).
 */
export function makeSoftMaterial({ side = THREE.FrontSide, roughness = 0.86 } = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness, metalness: 0, side });
  m.map = detailTexture();
  const uRim = { value: new THREE.Color(0, 0, 0) };
  const uKey = { value: new THREE.Color(0, 0, 0) };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = uRim;
    sh.uniforms.uKey = uKey;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 dtl;\nvarying vec2 vDtl;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDtl = dtl;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uRim;\nuniform vec3 uKey;\nvarying vec2 vDtl;')
      .replace('#include <map_fragment>', [
        '#ifdef USE_MAP',
        'if (vDtl.x > 0.001 && vDtl.y < 3.5) {',
        '  float tId = floor(vDtl.y + 0.5);',
        '  vec2 tOff = vec2(mod(tId, 2.0), floor(tId * 0.5));',
        '  vec2 tUv = (fract(vMapUv) * 0.96 + 0.02 + tOff) * 0.5;',
        '  vec4 tTx = textureGrad(map, tUv, dFdx(vMapUv) * 0.48, dFdy(vMapUv) * 0.48);',
        '  diffuseColor.rgb *= mix(vec3(1.0), tTx.rgb * 1.18, vDtl.x);',
        '}',
        // iridescent sheen: green to violet with the viewing angle
        'if (vDtl.y > 3.5) {',
        '  float fr = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));',
        '  vec3 irid = mix(vec3(0.3, 0.66, 0.46), vec3(0.6, 0.34, 0.72), smoothstep(0.1, 0.8, fr + 0.18 * sin(vMapUv.x * 25.0 + vMapUv.y * 9.0)));',
        '  diffuseColor.rgb = mix(diffuseColor.rgb, irid, vDtl.x * (0.3 + 0.7 * fr));',
        '}',
        '#endif',
      ].join('\n'))
      .replace('#include <opaque_fragment>', [
        // soft rim on silhouettes
        'float storyRim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 4.0);',
        'outgoingLight += uRim * storyRim;',
        // a gentle camera-side key (string lights / low sun) that keeps clothing colours alive
        'float storyKey = 0.5 + 0.5 * dot(normal, normalize(vec3(0.35, 0.75, 0.55)));',
        'outgoingLight += diffuseColor.rgb * uKey * storyKey * storyKey;',
        '#include <opaque_fragment>',
      ].join('\n'));
  };
  m.customProgramCacheKey = () => 'story-soft-rim-key-dtl';
  m.userData.rim = uRim.value;
  m.userData.key = uKey.value;
  return m;
}

/** Light the soft material from the palette: warm rim from the sun/lights, faint fill. */
export function tintSoftMaterial(m, palette, { rim = 0.35, fill = 0.05, warm = 0, key = 0.35 } = {}) {
  if (!palette || !m) return;
  const lights = palette.streetLights ?? 0;
  const sun = Math.min(1, (palette.sunIntensity ?? 1) / 3);
  // rim: low sun at golden hour, warm string/street lights at blue hour
  m.userData.rim.copy(palette.sunColor).lerp(WARM_LIGHT, Math.min(1, lights * (0.6 + warm)))
    .multiplyScalar(rim * (0.25 + 0.75 * Math.max(sun, lights * (0.35 + warm * 0.5))));
  m.emissive.copy(palette.hemiSky).multiplyScalar(fill * 0.5);
  // warm key fades in as the street lights come on (dusk, blue hour)
  m.userData.key.copy(WARM_LIGHT).multiplyScalar(key * lights * (1 + warm));
}
const WARM_LIGHT = new THREE.Color(0xffc48a);

// ------------------------------------------------------------------ geometry helpers
const _col = new THREE.Color();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _m4 = new THREE.Matrix4();

function paint(geo, hex) {
  _col.set(hex);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  geo.setAttribute('dtl', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  return geo;
}

/**
 * Give a painted part a detail tile (D.*) at `weight`, repeating the tile
 * ru x rv times over the part's own uv (sphere/capsule/lathe: u around, v along).
 */
export function detail(geo, tile, weight = 1, ru = 1, rv = 1) {
  const uv = geo.attributes.uv;
  if (uv && (ru !== 1 || rv !== 1)) for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * rv);
  let d = geo.attributes.dtl;
  if (!d) { d = new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2); geo.setAttribute('dtl', d); }
  for (let i = 0; i < d.count; i++) d.setXY(i, weight, tile);
  return geo;
}

/** Multiply a part's vertex colours by a gradient along an axis (soft shading baked into cloth). */
export function shadeAlong(geo, axis, from, to, k0, k1) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const v = axis === 'x' ? p.getX(i) : axis === 'y' ? p.getY(i) : p.getZ(i);
    const u = THREE.MathUtils.clamp((v - from) / (to - from), 0, 1);
    const k = k0 + (k1 - k0) * u;
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}

function place(geo, pos, rot) {
  if (rot) geo.applyMatrix4(_m4.makeRotationFromEuler(new THREE.Euler(rot[0], rot[1], rot[2], 'YXZ')));
  if (pos) geo.translate(pos[0], pos[1], pos[2]);
  return geo;
}

/** Ellipsoid with radii r=[rx,ry,rz]. */
export function ell(r, hex, pos, rot, seg = 14) {
  const g = new THREE.SphereGeometry(1, seg, Math.max(6, Math.round(seg * 0.7)));
  g.scale(r[0], r[1], r[2]);
  return paint(place(g, pos, rot), hex);
}

/** Capsule from point a to point b with radius r. */
export function limb(a, b, r, hex, radial = 10) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b);
  const len = Math.max(A.distanceTo(B), 1e-3);
  const g = new THREE.CapsuleGeometry(r, len, 4, radial);
  _q.setFromUnitVectors(_up, B.clone().sub(A).normalize());
  g.applyMatrix4(_m4.makeRotationFromQuaternion(_q));
  const mid = A.add(B).multiplyScalar(0.5);
  g.translate(mid.x, mid.y, mid.z);
  return paint(g, hex);
}

/** Lathe from [[r, y], ...], optionally squashed in x/z. */
export function lathe(profile, hex, { seg = 18, sx = 1, sz = 1, pos, rot } = {}) {
  const g = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 1e-4), y)), seg);
  g.scale(sx, 1, sz);
  return paint(place(g, pos, rot), hex);
}

export function torus(R, r, hex, { arc = Math.PI * 2, pos, rot, scale, seg = 8, tseg = 20 } = {}) {
  const g = new THREE.TorusGeometry(R, r, seg, tseg, arc);
  if (scale) g.scale(scale[0], scale[1], scale[2]);
  return paint(place(g, pos, rot), hex);
}

export function box(size, hex, pos, rot) {
  const g = new THREE.BoxGeometry(size[0], size[1], size[2]);
  return paint(place(g, pos, rot), hex);
}

export function cyl(rTop, rBot, h, hex, { pos, rot, seg = 18, open = false } = {}) {
  const g = new THREE.CylinderGeometry(rTop, rBot, h, seg, 1, open);
  return paint(place(g, pos, rot), hex);
}

/** Bring a geometry to the common attribute set (indexed; position, normal, uv, color, dtl). */
function normalizeGeo(g) {
  const n = g.attributes.position.count;
  if (!g.index) {
    const idx = new (n > 65535 ? Uint32Array : Uint16Array)(n);
    for (let i = 0; i < n; i++) idx[i] = i;
    g.setIndex(new THREE.BufferAttribute(idx, 1));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  if (!g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  if (!g.attributes.dtl) g.setAttribute('dtl', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!KEEP.has(k)) g.deleteAttribute(k);
  return g;
}
const KEEP = new Set(['position', 'normal', 'uv', 'color', 'dtl']);

/** Merge painted geometries into one; disposes the parts. */
export function merge(list) {
  const flat = list.filter(Boolean).map(normalizeGeo);
  const geo = mergeGeometries(flat, false);
  for (const g of flat) g.dispose();
  return geo;
}

/** A mesh helper that keeps track of what it owns. */
export function makeMesh(geoList, material, owner) {
  const geo = merge(geoList);
  const mesh = new THREE.Mesh(geo, material);
  owner?.geos.push(geo);
  return mesh;
}

/**
 * A flattened hair lock lying on an ellipsoid (centre c, radii r) at spherical
 * direction (theta around Y from +Z, phi from straight up), flowing down the
 * surface (rotated by `twist` about the normal). size = [length, width, thickness].
 */
function lockOn(c, r, theta, phi, size, hex, twist = 0, lift = 0.35) {
  const d = new THREE.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
  const n = new THREE.Vector3(d.x / r[0], d.y / r[1], d.z / r[2]).normalize();
  const flow = new THREE.Vector3(0, -1, 0).addScaledVector(n, n.y);
  if (flow.lengthSq() < 1e-4) flow.set(0, 0, -1).addScaledVector(n, -n.z);
  flow.normalize().applyAxisAngle(n, twist);
  const sideV = new THREE.Vector3().crossVectors(n, flow).normalize();
  const g = ell([size[1], size[2], size[0]], hex, null, null, 12);
  g.applyMatrix4(_m4.makeBasis(sideV, n, flow));
  g.translate(c[0] + d.x * r[0] + n.x * size[2] * lift, c[1] + d.y * r[1] + n.y * size[2] * lift, c[2] + d.z * r[2] + n.z * size[2] * lift);
  return g;
}

/** Soft pleats: darken the vertex colours in stripes across x (period in metres). */
function pleats(geo, period) {
  const p = geo.attributes.position, c = geo.attributes.color;
  for (let i = 0; i < p.count; i++) {
    const k = 0.9 + 0.1 * Math.cos((p.getX(i) / period) * Math.PI * 2);
    c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k);
  }
  return geo;
}

/** Shift a list of geometries (e.g. into a pivot's local space). */
function shift(list, x, y, z) {
  for (const g of list) g.translate(x, y, z);
  return list;
}

// ------------------------------------------------------------------ faces
// Front surface of the head (skull ellipsoid + soft jaw, as built below), in head space.
function faceZ(x, y) {
  const skull = 1 - (x / 0.104) ** 2 - ((y - 0.12) / 0.124) ** 2;
  const jaw = 1 - (x / 0.075) ** 2 - ((y - 0.055) / 0.05) ** 2;
  return Math.max(skull > 0 ? 0.11 * Math.sqrt(skull) : 0, jaw > 0 ? 0.035 + 0.07 * Math.sqrt(jaw) : 0);
}

/** A thin arc (TorusGeometry, built flat in XY) laid onto the face at (cx, cy). */
function faceArc(R, r, arc, rotZ, sy, cx, cy, hex) {
  const g = new THREE.TorusGeometry(R, r, 5, 14, arc);
  g.rotateZ(rotZ);
  g.scale(1, sy, 0.55);
  g.computeBoundingBox();
  g.translate(cx, cy - (g.boundingBox.max.y + g.boundingBox.min.y) / 2, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, faceZ(p.getX(i), p.getY(i)) + 0.0008 + p.getZ(i));
  g.computeVertexNormals();
  return paint(g, hex);
}

/** A short ink stroke laid on the face from (x0,y0) to (x1,y1). */
function faceTick(x0, y0, x1, y1, r, hex) {
  const g = limb([x0, y0, 0], [x1, y1, 0], r, hex, 4);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) p.setZ(i, faceZ(p.getX(i), p.getY(i)) + 0.0006 + p.getZ(i) * 0.4);
  g.computeVertexNormals();
  return g;
}

const EYE_Y = 0.121;

/**
 * Two closed-eye arcs (happy, upturned), built around y = 0 so the eyes mesh can
 * squeeze them for a blink; lashes for her.
 */
function eyeParts(c, lashes) {
  const ink = c.ink ?? 0x4a2c24;
  const parts = [
    faceArc(0.017, 0.0034, Math.PI, 0, 0.6, 0.041, EYE_Y, ink),
    faceArc(0.017, 0.0034, Math.PI, 0, 0.6, -0.041, EYE_Y, ink),
  ];
  if (lashes) {
    for (const sx of [1, -1]) {
      const ox = sx * 0.041 + sx * 0.016, oy = EYE_Y + 0.001;
      parts.push(faceTick(ox, oy, ox + sx * 0.009, oy + 0.006, 0.0018, ink));
      parts.push(faceTick(ox - sx * 0.004, oy + 0.005, ox + sx * 0.002, oy + 0.012, 0.0016, ink));
    }
  }
  return shift(parts, 0, -EYE_Y, 0);
}

/** Brows and the tiny smile (static, in the head mesh). */
function faceParts(c) {
  const ink = c.ink ?? 0x4a2c24;
  return [
    faceArc(0.015, 0.003, Math.PI * 0.8, Math.PI * 1.1, 0.55, 0, 0.067, c.lips ?? 0xa4504a),
    faceArc(0.022, 0.0028, Math.PI * 0.55, Math.PI * 0.22, 0.42, 0.043, 0.163, c.brow ?? c.hair ?? ink),
    faceArc(0.022, 0.0028, Math.PI * 0.55, Math.PI * 0.23, 0.42, -0.043, 0.163, c.brow ?? c.hair ?? ink),
  ];
}

// ------------------------------------------------------------------ people
const L1 = 0.27; // upper arm
const L2 = 0.26; // forearm to hand centre
const SHOULDER_Y = 0.42;
const SHOULDER_X = 0.19;
const NECK_Y = 0.56;

/**
 * A relaxed hand in forearm space (hand centre near y = -L2): a flattened palm
 * facing the body (-sx X), four curled fingers in two segments, and a thumb
 * forward. Fingers spread front (index) to back (little finger) along Z.
 */
function handParts(sx, skin, skin2) {
  const parts = [];
  const y0 = -L2;
  parts.push(ell([0.016, 0.038, 0.032], skin, [0, y0 + 0.012, 0.004]));            // palm
  parts.push(ell([0.018, 0.014, 0.034], skin, [sx * 0.002, y0 - 0.016, 0.004]));   // knuckles
  const fingers = [[0.021, 0.0074, 0.032], [0.007, 0.0078, 0.036], [-0.007, 0.0074, 0.034], [-0.02, 0.0064, 0.026]];
  for (const [z, r, len] of fingers) {
    const k = [0, y0 - 0.02, z + 0.004];
    const m = [-sx * 0.005, k[1] - len * 0.58, z * 1.04 + 0.004];
    const tip = [-sx * 0.015, m[1] - len * 0.42, z * 0.95 + 0.004];
    parts.push(limb(k, m, r, skin, 6), limb(m, tip, r * 0.9, skin, 6));
    parts.push(ell([r * 0.6, r * 0.9, r * 0.5], skin2, [tip[0] + sx * 0.004, tip[1] + 0.004, tip[2]])); // nail-side highlight
  }
  parts.push(limb([-sx * 0.004, y0 + 0.022, 0.024], [-sx * 0.011, y0 - 0.008, 0.04], 0.0094, skin, 6)); // thumb
  parts.push(limb([-sx * 0.011, y0 - 0.008, 0.04], [-sx * 0.017, y0 - 0.027, 0.041], 0.0084, skin, 6));
  return parts;
}

/**
 * Build a stylized person.
 * spec: { pose:'stand'|'sit', seatHeight, scale, colors:{skin, hair, top, top2, bottom, shoes, accent, accent2},
 *         hair:'tousled'|'bob'|'cap', outfit:'sweater'|'cardigan'|'overalls', sleeves:'rolled'|'long',
 *         watch, earrings, lashes }
 */
export function createPerson(spec) { return runSync(createPersonSteps(spec)); }

/** createPerson as a generator: yields between the big pieces (legs, torso, head) so a scene can build over frames. */
export function* createPersonSteps(spec) {
  const c = spec.colors;
  const owner = { geos: [] };
  const material = spec.material ?? makeSoftMaterial();
  const ownsMaterial = !spec.material;
  const root = new THREE.Group();
  root.name = spec.name ?? 'person';
  root.scale.setScalar(spec.scale ?? 1);
  const shoe2 = c.shoes2 ?? c.shoes;
  const sole = c.sole ?? 0xe8dcc6;

  const sitting = spec.pose === 'sit';
  const hips = new THREE.Group();
  const hipsY = sitting ? 0.09 : 0.92;
  hips.position.set(0, hipsY, sitting ? -0.06 : 0);
  root.add(hips);

  // ---- lower body
  const lower = [];
  const cloth = (g, w = 0.55, ru = 3, rv = 4) => detail(g, D.WEAVE, w, ru, rv);
  if (!sitting) {
    lower.push(cloth(ell([0.145, 0.1, 0.1], c.bottom, [0, -0.02, 0])));
    for (const sx of [1, -1]) {
      lower.push(cloth(limb([sx * 0.08, -0.04, 0], [sx * 0.088, -0.45, 0.015], 0.08, c.bottom)));
      lower.push(cloth(limb([sx * 0.088, -0.45, 0.015], [sx * 0.095, -0.8, 0], 0.066, c.bottom)));
      // pressed front crease, a soft fold behind the knee, a turned-up hem
      lower.push(limb([sx * 0.085, -0.12, 0.077], [sx * 0.09, -0.43, 0.093], 0.006, c.bottom2 ?? c.bottom, 5));
      lower.push(limb([sx * 0.091, -0.48, 0.078], [sx * 0.095, -0.77, 0.064], 0.005, c.bottom2 ?? c.bottom, 5));
      for (let i = 0; i < 2; i++) lower.push(ell([0.05, 0.007, 0.02], c.bottom3 ?? c.bottom, [sx * 0.09, -0.43 - i * 0.03, -0.06], [0.2, 0, 0]));
      lower.push(cloth(torus(0.066, 0.011, c.bottom, { pos: [sx * 0.095, -0.79, 0], rot: [Math.PI / 2, 0, 0], tseg: 16 }), 0.5, 12, 1));
      // a glimpse of sock, then the shoe: upper, toe cap, gum sole, heel, laces
      lower.push(detail(limb([sx * 0.095, -0.81, 0], [sx * 0.098, -0.845, 0.005], 0.05, c.socks ?? c.shoes, 10), D.KNIT, 0.7, 6, 1));
      const fx = sx * 0.1;
      lower.push(ell([0.056, 0.042, 0.108], c.shoes, [fx, -0.88, 0.045]));
      lower.push(ell([0.05, 0.031, 0.05], shoe2, [fx, -0.89, 0.102]));
      lower.push(ell([0.062, 0.014, 0.122], sole, [fx, -0.918, 0.045]));
      lower.push(box([0.07, 0.022, 0.05], sole, [fx, -0.92, -0.03]));
      lower.push(ell([0.025, 0.008, 0.035], c.shoes, [fx, -0.842, 0.055], [-0.5, 0, 0])); // tongue
      for (let i = 0; i < 3; i++) {
        const z = 0.04 + i * 0.019, y = -0.846 - i * 0.008;
        lower.push(limb([fx - 0.022, y, z], [fx + 0.022, y - 0.004, z + 0.008], 0.0032, c.laces ?? sole, 4));
      }
    }
  } else {
    const drop = -(spec.seatHeight ?? 0.45) - 0.09; // hips to ground
    lower.push(cloth(ell([0.165, 0.11, 0.13], c.bottom, [0, 0.02, -0.01])));
    // skirt draped over the thighs, a little flare at the knees, soft pleats and a hem
    lower.push(pleats(shadeAlong(cloth(ell([0.2, 0.085, 0.25], c.bottom, [0, 0.025, 0.17], null, 36)), 'z', 0.4, -0.05, 1.04, 0.9), 0.052));
    lower.push(pleats(cloth(ell([0.215, 0.06, 0.07], c.bottom, [0, 0.0, 0.38], null, 36)), 0.052));
    lower.push(ell([0.214, 0.012, 0.03], c.bottom2 ?? c.bottom, [0, -0.04, 0.42]));
    for (const sx of [1, -1]) {
      const knee = [sx * 0.098, 0.03, 0.43];
      const ankle = [sx * 0.085, drop + 0.09, 0.5];
      lower.push(limb([sx * 0.09, 0.0, 0.05], knee, 0.066, c.legs ?? c.bottom));
      lower.push(shadeAlong(limb(knee, ankle, 0.052, c.legs ?? c.bottom), 'y', 0.03, drop + 0.09, 1.08, 0.92));
      // Mary Janes: upper, sole, strap and a tiny buckle
      const fx = sx * 0.08, fy = drop + 0.045, rotY = -sx * 0.18;
      lower.push(ell([0.055, 0.048, 0.11], c.shoes, [fx, fy, 0.56], [0, rotY, 0]));
      lower.push(ell([0.059, 0.012, 0.116], c.sole ?? 0x2a1d1a, [fx, drop + 0.006, 0.56], [0, rotY, 0]));
      lower.push(limb([fx - 0.05, fy + 0.03, 0.535], [fx + 0.05, fy + 0.03, 0.535], 0.0065, c.shoes2 ?? c.shoes, 5));
      lower.push(ell([0.008, 0.008, 0.005], c.accent2 ?? 0xf0c35a, [fx + sx * 0.05, fy + 0.03, 0.535]));
      lower.push(ell([0.02, 0.012, 0.03], c.shoes2 ?? c.shoes, [fx, fy + 0.03, 0.62], [0, rotY, 0])); // toe shine
    }
  }
  yield;
  const lowerMesh = makeMesh(lower, material, owner);
  yield;
  hips.add(lowerMesh);

  // ---- torso
  const chest = new THREE.Group();
  chest.position.set(0, 0.04, 0);
  hips.add(chest);
  const torsoParts = [];
  const knit = (g, ru, rv, w = 0.9) => detail(g, D.KNIT, w, ru, rv);
  const torsoProfile = spec.outfit === 'cardigan'
    ? [[0, -0.02], [0.16, -0.01], [0.168, 0.06], [0.165, 0.18], [0.176, 0.3], [0.172, 0.38], [0.145, 0.44], [0.09, 0.49], [0.05, 0.5], [0, 0.5]]
    : [[0, -0.11], [0.15, -0.1], [0.158, 0.0], [0.16, 0.18], [0.178, 0.3], [0.176, 0.38], [0.15, 0.44], [0.09, 0.488], [0.05, 0.5], [0, 0.5]];
  const torso = lathe(torsoProfile, c.top, { sx: 1.13, sz: 0.78, seg: 24 });
  shadeAlong(torso, 'y', -0.1, 0.45, 0.9, 1.04);
  torsoParts.push(spec.outfit === 'overalls' ? torso : knit(torso, 8, 5, 0.75));
  for (const sx of [1, -1]) torsoParts.push(knit(ell([0.064, 0.06, 0.064], c.top, [sx * 0.175, 0.405, 0]), 3, 2, spec.outfit === 'overalls' ? 0 : 0.9));
  torsoParts.push(limb([0, 0.45, 0], [0, 0.58, 0.005], 0.046, c.skin));
  yield;
  if (spec.outfit === 'sweater') {
    // ribbed hem and crew neck, a shirt collar (button-down) peeking out
    torsoParts.push(knit(torus(0.15, 0.026, c.top3 ?? c.top, { pos: [0, -0.09, 0], rot: [Math.PI / 2, 0, 0], scale: [1.14, 0.8, 1], tseg: 32 }), 40, 1, 1));
    torsoParts.push(torus(0.062, 0.02, c.top2, { pos: [0, 0.49, 0.005], rot: [Math.PI / 2 - 0.25, 0, 0] }));
    torsoParts.push(knit(torus(0.078, 0.017, c.top3 ?? c.top, { pos: [0, 0.474, 0.0], rot: [Math.PI / 2 - 0.2, 0, 0], scale: [1.08, 1, 1], tseg: 28 }), 30, 1, 1));
    for (const sx of [1, -1]) {
      torsoParts.push(ell([0.035, 0.012, 0.03], c.top2, [sx * 0.035, 0.5, 0.06], [0.3, sx * 0.4, sx * 0.5]));
      torsoParts.push(ell([0.0045, 0.0045, 0.003], 0xf4efe6, [sx * 0.05, 0.492, 0.082]));      // collar buttons
    }
    torsoParts.push(ell([0.006, 0.006, 0.004], 0xf4efe6, [0, 0.47, 0.084]));                    // top shirt button
    // soft folds: bunching above the hem, drag lines from the armpits
    for (let i = 0; i < 3; i++) torsoParts.push(ell([0.085 - i * 0.012, 0.008, 0.012], c.top3 ?? c.top, [(i - 1) * 0.02, -0.045 + i * 0.032, 0.116 + i * 0.002], [0.12, 0, (i - 1) * 0.08]));
    for (const sx of [1, -1]) torsoParts.push(ell([0.007, 0.085, 0.01], c.top3 ?? c.top, [sx * 0.118, 0.19, 0.104], [0, 0, sx * 0.55]));
  } else if (spec.outfit === 'cardigan') {
    // ribbed hem; button band with the opening and five pearl buttons; patch pockets
    torsoParts.push(knit(torus(0.153, 0.02, c.top, { pos: [0, 0.0, 0], rot: [Math.PI / 2, 0, 0], scale: [1.14, 0.8, 1], tseg: 32 }), 44, 1, 1));
    torsoParts.push(knit(ell([0.02, 0.215, 0.008], c.top, [0, 0.2, 0.129]), 1, 8));
    torsoParts.push(limb([0, -0.01, 0.137], [0, 0.4, 0.13], 0.0022, c.top3 ?? 0x8a4f55, 4));
    for (let i = 0; i < 5; i++) {
      torsoParts.push(ell([0.0095, 0.0095, 0.006], c.top2, [0.004, 0.025 + i * 0.075, 0.138]));
      torsoParts.push(ell([0.004, 0.004, 0.002], c.top3 ?? 0x8a4f55, [0.004, 0.025 + i * 0.075, 0.1435]));
    }
    for (const sx of [1, -1]) {
      torsoParts.push(knit(box([0.075, 0.07, 0.012], c.top, [sx * 0.088, 0.075, 0.108], [0, sx * 0.42, 0]), 3, 3));
      torsoParts.push(knit(box([0.077, 0.012, 0.014], c.top3 ?? c.top, [sx * 0.088, 0.11, 0.109], [0, sx * 0.42, 0]), 6, 1, 1));
      // soft folds at the elbows of the torso (where the arms rest) and under the bust
      torsoParts.push(ell([0.007, 0.07, 0.01], c.top3 ?? c.top, [sx * 0.125, 0.23, 0.098], [0, 0, sx * 0.5]));
    }
    // scarf: a snug wrap low on the neck, the knot tied off to one side at the collar
    // (well below the chin, so it never reads as part of her face in the close-up),
    // a tail hanging down the front, striped, ending in a fringe
    const sc = c.accent, sc2 = c.accent3 ?? 0xf6e3b4;
    torsoParts.push(knit(torus(0.074, 0.034, sc, { pos: [0, 0.462, 0.0], rot: [Math.PI / 2 - 0.08, 0, 0], scale: [1.12, 1, 1], tseg: 28 }), 24, 2, 1));
    torsoParts.push(knit(ell([0.027, 0.023, 0.022], sc, [0.066, 0.437, 0.088], [0, 0.6, 0]), 3, 2));  // knot
    torsoParts.push(knit(ell([0.019, 0.036, 0.011], sc, [0.083, 0.395, 0.104], [0.2, 0.55, -0.4]), 2, 2)); // a short end, tucked aside
    torsoParts.push(knit(ell([0.027, 0.088, 0.009], sc, [0.082, 0.33, 0.129], [-0.1, 0.18, -0.13], 20), 2, 4));
    for (const y of [0.275, 0.3]) torsoParts.push(ell([0.0272, 0.006, 0.0094], sc2, [0.082 + (0.33 - y) * 0.13, y, 0.13 + (0.33 - y) * 0.1], [-0.1, 0.18, -0.13]));
    for (let i = 0; i < 7; i++) {
      const x = 0.067 + i * 0.0068, y = 0.247 - (i - 3) * 0.0035;
      torsoParts.push(limb([x, y, 0.137], [x + 0.002, y - 0.026 - (i % 2) * 0.006, 0.14], 0.0026, sc, 4));
    }
  } else if (spec.outfit === 'overalls') {
    const ov = (g) => detail(g, D.WEAVE, 0.6, 3, 3);
    torsoParts.push(ov(box([0.2, 0.2, 0.04], c.bottom, [0, 0.15, 0.115])));
    for (const sx of [1, -1]) {
      torsoParts.push(ov(limb([sx * 0.08, 0.24, 0.125], [sx * 0.1, 0.43, 0.06], 0.014, c.bottom)));
      torsoParts.push(ell([0.011, 0.011, 0.006], 0xd8c08a, [sx * 0.08, 0.235, 0.14]));            // brass buttons
    }
    torsoParts.push(ov(box([0.07, 0.06, 0.02], c.bottom, [0.05, 0.22, 0.138])));
    torsoParts.push(limb([0.025, 0.25, 0.149], [0.075, 0.25, 0.149], 0.0025, 0xe0b85a, 4));         // pocket stitching
    torsoParts.push(limb([0.02, 0.23, 0.15], [0.02, 0.27, 0.15], 0.004, 0xe6e9ec, 4));              // a pencil
    torsoParts.push(ov(torus(0.15, 0.03, c.bottom, { pos: [0, 0.03, 0], rot: [Math.PI / 2, 0, 0], scale: [1.15, 0.8, 1] })));
  }
  yield;
  const torsoMesh = makeMesh(torsoParts, material, owner);
  yield;
  chest.add(torsoMesh);

  // ---- head
  const head = new THREE.Group();
  head.position.set(0, NECK_Y, 0);
  head.rotation.order = 'YXZ';
  chest.add(head);
  const hp = [];
  const sway = [];             // hair that lags behind head turns / sways in the breeze
  let swayPivot = [0, 0.2, 0];
  const H = (g, ru = 6, rv = 1, w = 0.8) => detail(g, D.HAIR, w, ru, rv);
  const hair2 = c.hair2 ?? c.hair;
  hp.push(ell([0.104, 0.124, 0.11], c.skin, [0, 0.12, 0.0], null, 18));
  hp.push(ell([0.075, 0.05, 0.07], c.skin, [0, 0.055, 0.035]));        // soft jaw
  hp.push(ell([0.016, 0.022, 0.02], c.skin2 ?? c.skin, [0, 0.1, 0.112])); // nose
  for (const sx of [1, -1]) {
    hp.push(ell([0.02, 0.033, 0.014], c.skin2 ?? c.skin, [sx * 0.104, 0.11, -0.004]));
    hp.push(ell([0.008, 0.018, 0.006], c.skin3 ?? c.skin2 ?? c.skin, [sx * 0.114, 0.11, 0.0]));   // inner ear
    hp.push(ell([0.026, 0.014, 0.008], c.blush ?? 0xe79a8a, [sx * 0.058, 0.08, 0.094], [0, sx * 0.55, 0]));
    if (spec.earrings) {
      hp.push(ell([0.0055, 0.0055, 0.0055], c.accent2 ?? 0xf0c35a, [sx * 0.108, 0.079, 0.002]));
      hp.push(limb([sx * 0.108, 0.075, 0.002], [sx * 0.108, 0.062, 0.002], 0.0012, c.accent2 ?? 0xf0c35a, 4));
      hp.push(ell([0.0075, 0.009, 0.0075], 0xf8f1e6, [sx * 0.108, 0.055, 0.002]));                // pearl drop
    }
  }
  if (spec.face !== false) hp.push(...faceParts(c));
  yield;
  if (spec.hair === 'tousled') {
    hp.push(H(ell([0.118, 0.1, 0.122], c.hair, [0, 0.165, -0.014])));
    hp.push(H(ell([0.112, 0.105, 0.09], c.hair, [0, 0.115, -0.048])));
    for (const sx of [1, -1]) {
      hp.push(H(ell([0.032, 0.055, 0.055], c.hair, [sx * 0.1, 0.15, 0.02], [0, 0, sx * 0.25])));
      hp.push(H(ell([0.012, 0.03, 0.02], c.hair, [sx * 0.1, 0.1, 0.035], [0.1, 0, sx * 0.15])));  // sideburn
    }
    // layered locks over the crown and the back, lighter strands catching the sun
    const crown = [0, 0.165, -0.014], crownR = [0.118, 0.1, 0.122];
    const back = [0, 0.115, -0.048], backR = [0.112, 0.105, 0.09];
    let li = 0;
    for (const [phi, n0, spread, src, R, len] of [[0.55, 5, 2.8, crown, crownR, 0.075], [1.2, 6, 3.2, crown, crownR, 0.075], [1.75, 5, 2.4, back, backR, 0.06]]) {
      for (let i = 0; i < n0; i++) {
        const theta = Math.PI + (i / (n0 - 1) - 0.5) * spread + (li % 2 ? 0.07 : -0.05);
        hp.push(H(lockOn(src, R, theta, phi, [len, 0.048, 0.0065], li % 3 === 0 ? hair2 : c.hair, (li % 3 - 1) * 0.3, 0), 2, 1, 0.9));
        li++;
      }
    }
    // the fringe (swept, in three overlapping locks) and one stubborn tuft: these sway
    swayPivot = [0, 0.235, 0.02];
    sway.push(H(ell([0.1, 0.042, 0.05], c.hair, [0.012, 0.212, 0.072], [0.55, 0, -0.12])));
    sway.push(H(ell([0.055, 0.038, 0.045], c.hair, [-0.058, 0.2, 0.078], [0.6, 0.2, 0.35])));
    sway.push(H(ell([0.05, 0.034, 0.04], hair2, [0.07, 0.19, 0.07], [0.6, -0.3, -0.5])));
    sway.push(H(ell([0.014, 0.05, 0.012], c.hair, [0.035, 0.19, 0.098], [0.35, 0, 0.35])));          // a loose strand
    sway.push(H(ell([0.016, 0.03, 0.014], c.hair, [-0.02, 0.255, -0.04], [-0.9, 0, 0.5])));   // one stubborn tuft
  } else if (spec.hair === 'bob') {
    hp.push(H(ell([0.12, 0.098, 0.122], c.hair, [0, 0.17, -0.022]), 8));
    // back of the bob: narrower at ear height, so the hair is tucked behind the ears
    hp.push(H(ell([0.116, 0.15, 0.11], c.hair, [0, 0.075, -0.05]), 8));
    for (const sx of [1, -1]) {
      hp.push(H(ell([0.014, 0.045, 0.026], c.hair, [sx * 0.112, 0.15, -0.035], [0.5, 0, sx * 0.25])));   // tucked over the ear
      hp.push(H(ell([0.04, 0.012, 0.03], hair2, [sx * 0.095, 0.205, 0.04], [0.3, sx * 0.3, sx * 0.6]))); // parting strands
    }
    // long locks flowing from the crown down the back of the bob
    const crown = [0, 0.17, -0.022], crownR = [0.12, 0.098, 0.122];
    const back = [0, 0.075, -0.05], backR = [0.116, 0.15, 0.11];
    let li = 0;
    for (const [phi, n0, spread, src, R, len] of [[0.55, 6, 3.2, crown, crownR, 0.06], [1.2, 7, 3.0, back, backR, 0.08], [1.75, 6, 2.6, back, backR, 0.06]]) {
      for (let i = 0; i < n0; i++) {
        const theta = Math.PI + (i / (n0 - 1) - 0.5) * spread;
        hp.push(H(lockOn(src, R, theta, phi, [len, 0.042, 0.009], li % 3 === 1 ? hair2 : c.hair, (i / (n0 - 1) - 0.5) * -0.5, -0.1), 2, 1, 0.9));
        li++;
      }
    }
    hp.push(H(ell([0.108, 0.046, 0.052], c.hair, [0.02, 0.2, 0.066], [0.45, 0, -0.3]))); // side-swept fringe
    hp.push(H(ell([0.05, 0.03, 0.036], hair2, [-0.06, 0.196, 0.08], [0.6, 0, 0.4])));
    hp.push(H(ell([0.06, 0.06, 0.06], c.hair, [0, 0.03, -0.12]), 4, 2)); // low bun
    hp.push(torus(0.03, 0.007, c.accent ?? 0xe7b54f, { pos: [0, 0.045, -0.1], rot: [0.5, 0, 0] })); // a hair tie
    // the clip: a little gold barrette with three pearls
    hp.push(box([0.042, 0.007, 0.008], c.accent2 ?? 0xf0c35a, [-0.084, 0.205, 0.074], [0.3, 0.6, 0.5]));
    for (let i = -1; i <= 1; i++) hp.push(ell([0.0055, 0.0055, 0.0055], 0xfbf4e8, [-0.084 + i * 0.012, 0.205 + i * 0.0085, 0.08 - i * 0.006]));
    // the bob's sides and flicked ends swing when she turns her head
    swayPivot = [0, 0.19, -0.03];
    for (const sx of [1, -1]) {
      sway.push(H(ell([0.046, 0.125, 0.07], c.hair, [sx * 0.108, 0.06, -0.075], [0, 0, sx * 0.08])));
      sway.push(H(ell([0.05, 0.035, 0.06], c.hair, [sx * 0.122, -0.055, -0.06], [0, 0, -sx * 0.5])));
      sway.push(H(ell([0.014, 0.07, 0.02], hair2, [sx * 0.118, 0.04, -0.03], [0, 0, sx * 0.12])));    // a loose strand
    }
  } else if (spec.hair === 'cap') {
    const cap = (g) => detail(g, D.WEAVE, 0.5, 4, 2);
    hp.push(cap(ell([0.118, 0.085, 0.122], c.accent, [0, 0.175, -0.005])));
    hp.push(cap(ell([0.09, 0.012, 0.085], c.accent, [0, 0.155, 0.1], [-0.12, 0, 0])));
    hp.push(ell([0.016, 0.01, 0.016], c.accent2 ?? c.accent, [0, 0.26, -0.005]));
    for (let i = 0; i < 6; i++) {   // panel seams
      const a = (i / 6) * Math.PI * 2;
      hp.push(limb([0, 0.258, -0.005], [Math.sin(a) * 0.11, 0.18, -0.005 + Math.cos(a) * 0.11], 0.0018, c.accent2 ?? c.accent, 3));
    }
    hp.push(H(ell([0.1, 0.07, 0.07], c.hair, [0, 0.1, -0.06])));
    for (const sx of [1, -1]) hp.push(H(ell([0.03, 0.04, 0.04], c.hair, [sx * 0.1, 0.12, -0.03])));
  }
  yield;
  const headMesh = makeMesh(hp, material, owner);
  yield;
  head.add(headMesh);
  const hairSway = new THREE.Group();
  hairSway.position.fromArray(swayPivot);
  head.add(hairSway);
  if (sway.length) hairSway.add(makeMesh(shift(sway, -swayPivot[0], -swayPivot[1], -swayPivot[2]), material, owner));
  yield;
  const eyes = new THREE.Group();
  eyes.position.y = EYE_Y;
  head.add(eyes);
  if (spec.face !== false) eyes.add(makeMesh(eyeParts(c, spec.lashes), material, owner));
  yield;

  // ---- arms
  function buildArm(sx) {
    const shoulder = new THREE.Group();
    shoulder.position.set(sx * SHOULDER_X, SHOULDER_Y, 0);
    chest.add(shoulder);
    const sleeveKnit = spec.outfit === 'overalls' ? 0 : 0.85;
    const upper = [knit(limb([0, 0, 0], [0, -L1, 0], 0.052, c.top), 4, 3, sleeveKnit)];
    // the sleeve bunches a little at the elbow
    for (let i = 0; i < 2; i++) upper.push(knit(torus(0.05, 0.0055, c.top3 ?? c.top, { pos: [0, -L1 + 0.05 + i * 0.03, 0.005], rot: [Math.PI / 2 + 0.25 - i * 0.4, 0, 0] }), 8, 1, sleeveKnit));
    if (spec.elbowPatch) upper.push(detail(ell([0.026, 0.04, 0.012], spec.elbowPatch, [0, -L1 + 0.035, -0.045]), D.FUR, 0.35, 2, 2));
    const elbow = new THREE.Group();
    elbow.position.set(0, -L1, 0);
    shoulder.add(elbow);
    const fore = [];
    if (spec.sleeves === 'rolled') {
      fore.push(knit(limb([0, 0, 0], [0, -0.05, 0], 0.048, c.top), 4, 2, sleeveKnit));
      fore.push(knit(torus(0.046, 0.017, c.top, { pos: [0, -0.07, 0], rot: [Math.PI / 2, 0, 0] }), 16, 1, sleeveKnit));
      fore.push(knit(torus(0.048, 0.012, c.top3 ?? c.top, { pos: [0, -0.052, 0], rot: [Math.PI / 2, 0, 0] }), 16, 1, sleeveKnit));
      fore.push(limb([0, -0.07, 0], [0, -0.2, 0], 0.037, c.skin));
    } else {
      fore.push(knit(limb([0, 0, 0], [0, -0.19, 0], 0.046, c.top), 4, 3, sleeveKnit));
      for (let i = 0; i < 2; i++) fore.push(knit(torus(0.045, 0.005, c.top3 ?? c.top, { pos: [0, -0.07 - i * 0.05, 0], rot: [Math.PI / 2 + (i ? -0.2 : 0.25), 0, 0] }), 8, 1, sleeveKnit));
      fore.push(knit(torus(0.043, 0.013, c.top2 ?? c.top, { pos: [0, -0.2, 0], rot: [Math.PI / 2, 0, 0], tseg: 24 }), 24, 1, sleeveKnit));
      fore.push(limb([0, -0.2, 0], [0, -0.215, 0.002], 0.031, c.skin));
    }
    if (spec.watch && sx === 1) {
      // on his left wrist: a leather strap, a brass case, a cream dial with hands
      const wy = -0.188;
      fore.push(torus(0.0365, 0.0062, spec.watch.strap, { pos: [0, wy, 0], rot: [Math.PI / 2, 0, 0], scale: [1, 1.15, 1], tseg: 18 }));
      fore.push(cyl(0.0135, 0.0135, 0.007, spec.watch.case, { pos: [sx * 0.037, wy, 0.002], rot: [0, 0, Math.PI / 2], seg: 16 }));
      fore.push(cyl(0.011, 0.011, 0.002, spec.watch.dial, { pos: [sx * 0.041, wy, 0.002], rot: [0, 0, Math.PI / 2], seg: 16 }));
      fore.push(box([0.0012, 0.008, 0.0015], 0x2a2522, [sx * 0.0422, wy + 0.003, 0.002]));
      fore.push(box([0.0012, 0.0015, 0.006], 0x2a2522, [sx * 0.0422, wy, 0.004]));
      fore.push(ell([0.002, 0.0025, 0.002], spec.watch.case, [sx * 0.039, wy + 0.0148, 0.002]));  // crown
    }
    fore.push(...handParts(sx, c.skin, c.skin2 ?? c.skin));
    if (spec.tool && sx === -1) fore.push(...spec.tool());
    shoulder.add(makeMesh(upper, material, owner));
    elbow.add(makeMesh(fore, material, owner));
    const hand = new THREE.Object3D();
    hand.position.set(0, -L2, 0.01);
    elbow.add(hand);
    return {
      shoulder, elbow, hand, side: sx,
      target: new THREE.Vector3(sx * 0.17, 0.0, 0.08),
      pole: new THREE.Vector3(sx * 0.6, -0.35, -0.7),
    };
  }
  const armL = buildArm(1);
  yield;
  const armR = buildArm(-1);
  yield;
  const arms = { L: armL, R: armR };

  // ---- runtime
  const pose = {
    lean: 0, twist: 0, sway: 0,             // chest rotation x / y / z (additive)
    headYaw: 0, headPitch: 0, headRoll: 0,  // additive head offsets
    breath: 1, shrug: 0,
    idle: 1,                                // weight shifts, gaze drift, blinks (0 = still)
    breeze: 0,                              // wind in the hair (0..1)
  };
  const look = { target: null, weight: 0 };
  const headState = { yaw: 0, pitch: 0, roll: 0 };
  let time = Math.random() * 10;
  let blinkIn = 1 + Math.random() * 2.5, blinkK = -1, doubleBlink = false;
  const hairS = { y: 0, z: 0, x: 0, vy: 0, vz: 0, vx: 0, prevYaw: 0, prevRoll: 0, prevPitch: 0, primed: false };

  const _S = new THREE.Vector3(), _E = new THREE.Vector3(), _H = new THREE.Vector3();
  const _dir = new THREE.Vector3(), _qInv = new THREE.Quaternion();
  const _neg = new THREE.Vector3(0, -1, 0);
  const _lt = new THREE.Vector3();

  function solveArm(arm) {
    arm.shoulder.position.y = SHOULDER_Y + pose.shrug;
    _S.copy(arm.shoulder.position);
    solveTwoBone(_S, arm.target, L1, L2, arm.pole, _E, _H);
    _dir.subVectors(_E, _S).normalize();
    arm.shoulder.quaternion.setFromUnitVectors(_neg, _dir);
    _dir.subVectors(_H, _E).normalize();
    _qInv.copy(arm.shoulder.quaternion).invert();
    _dir.applyQuaternion(_qInv);
    arm.elbow.quaternion.setFromUnitVectors(_neg, _dir);
  }

  function blink(dt) {
    blinkIn -= dt;
    if (blinkIn <= 0 && blinkK < 0) {
      blinkK = 0;
      doubleBlink = Math.random() < 0.2;
      blinkIn = 2.4 + Math.random() * 3.6;
    }
    if (blinkK < 0) return;
    blinkK += dt / 0.17;
    const k = blinkK >= 1 ? 0 : Math.sin(blinkK * Math.PI);
    eyes.scale.set(1 + k * 0.06, 1 - 0.7 * k, 1);
    eyes.position.y = EYE_Y - 0.0035 * k;
    if (blinkK >= 1) {
      blinkK = -1;
      if (doubleBlink) { doubleBlink = false; blinkIn = 0.12; }
    }
  }

  function hairSpring(dt) {
    if (!sway.length) return;
    const h = Math.min(dt, 1 / 30);
    if (!hairS.primed || h <= 0) {
      hairS.prevYaw = headState.yaw; hairS.prevRoll = headState.roll; hairS.prevPitch = headState.pitch; hairS.primed = true;
      if (h <= 0) return;
    }
    const yawRate = (headState.yaw - hairS.prevYaw) / h;
    const rollRate = (headState.roll - hairS.prevRoll) / h;
    const pitchRate = (headState.pitch - hairS.prevPitch) / h;
    hairS.prevYaw = headState.yaw; hairS.prevRoll = headState.roll; hairS.prevPitch = headState.pitch;
    const bz = pose.breeze;
    const gust = bz * (0.55 + 0.3 * Math.sin(time * 0.9) + 0.15 * Math.sin(time * 2.3 + 1));
    const tY = THREE.MathUtils.clamp(-yawRate * 0.11, -0.3, 0.3) + gust * Math.sin(time * 3.1) * 0.05;
    const tZ = THREE.MathUtils.clamp(-rollRate * 0.12 - yawRate * 0.03, -0.25, 0.25) + gust * (Math.sin(time * 4.3) * 0.05 + 0.03);
    const tX = THREE.MathUtils.clamp(-pitchRate * 0.08, -0.2, 0.2) - gust * (0.05 + Math.sin(time * 5.7 + 2) * 0.04);
    const K = 90, C = 8;
    hairS.vy += (K * (tY - hairS.y) - C * hairS.vy) * h; hairS.y += hairS.vy * h;
    hairS.vz += (K * (tZ - hairS.z) - C * hairS.vz) * h; hairS.z += hairS.vz * h;
    hairS.vx += (K * (tX - hairS.x) - C * hairS.vx) * h; hairS.x += hairS.vx * h;
    hairSway.rotation.set(hairS.x, hairS.y, hairS.z);
  }

  function update(dt) {
    time += dt;
    const idle = pose.idle;
    // breathing: chest swells, shoulders lift a touch
    const b = Math.sin(time * 1.9) * pose.breath;
    chest.scale.set(1 + b * 0.006, 1 + b * 0.012, 1 + b * 0.01);
    // small weight shifts: the hips settle from one leg to the other, the chest counters
    const ws = (Math.sin(time * 0.29) * 0.7 + Math.sin(time * 0.71 + 1.3) * 0.3) * idle;
    if (!sitting) {
      hips.rotation.z = ws * 0.016;
      hips.position.x = ws * 0.006;
    }
    chest.rotation.set(pose.lean + b * 0.01, pose.twist + ws * 0.012, pose.sway - ws * (sitting ? -0.006 : 0.012), 'YXZ');

    // head look-at (in chest space) with soft damping, and a slowly drifting gaze
    let yaw = 0, pitch = 0;
    if (look.target && look.weight > 0) {
      root.updateMatrixWorld(true);
      _lt.copy(look.target);
      chest.worldToLocal(_lt);
      _lt.sub(head.position);
      yaw = THREE.MathUtils.clamp(Math.atan2(_lt.x, _lt.z), -1.1, 1.1) * look.weight;
      pitch = THREE.MathUtils.clamp(-Math.atan2(_lt.y - 0.1, Math.hypot(_lt.x, _lt.z)), -0.6, 0.75) * look.weight;
    }
    yaw += (Math.sin(time * 0.61) * 0.018 + Math.sin(time * 1.37 + 2) * 0.006) * idle;
    pitch += Math.sin(time * 0.47 + 1) * 0.012 * idle;
    const k = damp(6, dt);
    headState.yaw += (yaw + pose.headYaw - headState.yaw) * k;
    headState.pitch += (pitch + pose.headPitch - headState.pitch) * k;
    headState.roll += (pose.headRoll + Math.sin(time * 0.37) * 0.01 * idle - headState.roll) * k;
    head.rotation.set(headState.pitch - b * 0.012, headState.yaw, headState.roll, 'YXZ');

    if (idle > 0) blink(dt);
    hairSpring(dt);
    solveArm(arms.L);
    solveArm(arms.R);
  }

  /** World point -> chest space (for hand targets on world objects). */
  function toChest(worldPoint, out = new THREE.Vector3()) {
    root.updateMatrixWorld(true);
    return chest.worldToLocal(out.copy(worldPoint));
  }

  function dispose() {
    root.parent?.remove(root);
    for (const g of owner.geos) g.dispose();
    if (ownsMaterial) material.dispose();
  }

  update(0);
  return { root, hips, chest, head, hairSway, eyes, arms, pose, look, material, update, toChest, dispose };
}

// ------------------------------------------------------------------ the cast
export function createThrower() {
  const p = createPerson({
    name: 'thrower', pose: 'stand', scale: 0.98, hair: 'tousled', outfit: 'sweater', sleeves: 'rolled',
    watch: { strap: 0x6a4630, case: 0xc9a35c, dial: 0xf4ecda },
    elbowPatch: 0x8c6b52,
    colors: {
      skin: 0xf0c2a0, skin2: 0xe5ad8c, skin3: 0xd99a80, hair: 0x4a3226, hair2: 0x6e4a33,
      top: 0xe9dcc4, top2: 0x9fbad6, top3: 0xdccdb2,
      bottom: 0x3d4660, bottom2: 0x4d5775, bottom3: 0x343c54, socks: 0xd9a441,
      shoes: 0x5a4034, shoes2: 0x6b4c3d, sole: 0xe6d8bd, laces: 0xeadfca, blush: 0xe8a08e,
    },
  });
  return p;
}

export function createHer(seatHeight = 0.45) { return runSync(createHerSteps(seatHeight)); }
export function* createHerSteps(seatHeight = 0.45) {
  return yield* createPersonSteps({
    name: 'her', pose: 'sit', seatHeight, scale: 0.95, hair: 'bob', outfit: 'cardigan', sleeves: 'long',
    earrings: true, lashes: true,
    colors: {
      skin: 0xf3c9ae, skin2: 0xe8b597, skin3: 0xdca088, hair: 0x7a3f2c, hair2: 0x9a5538,
      top: 0xd98f8f, top2: 0xf4ead8, top3: 0xc27a7c,
      bottom: 0x2f5e63, bottom2: 0x284f54, legs: 0x4a3550, shoes: 0x3b2a26, shoes2: 0x4e3832, sole: 0x221816,
      accent: 0xe7b54f, accent2: 0xf6e3b4, accent3: 0xf4ead8,
      blush: 0xef9a92,
    },
  });
}

export function createCleaner(material) { return runSync(createCleanerSteps(material)); }
export function* createCleanerSteps(material) {
  return yield* createPersonSteps({
    name: 'windowCleaner', pose: 'stand', scale: 1.0, hair: 'cap', outfit: 'overalls', sleeves: 'rolled', material,
    colors: {
      skin: 0xd9a07c, skin2: 0xc98e6c, hair: 0x3a2c26, top: 0xf2efe6, top2: 0xf2efe6, top3: 0xe2ddd0,
      bottom: 0x3f7f8c, bottom2: 0x4a8d9a, shoes: 0x2f2a28, sole: 0x4a4440, laces: 0xd8c9a8,
      socks: 0x9a3b32, accent: 0xd65a48, accent2: 0xf2efe6,
    },
    tool: () => [
      // squeegee: a wooden handle with a rubber grip, the brass channel and the blade
      limb([0, -0.24, 0.02], [0, -0.44, 0.02], 0.012, 0x8a6a4a),
      limb([0, -0.25, 0.02], [0, -0.31, 0.02], 0.0145, 0x2c2c30),
      box([0.05, 0.03, 0.03], 0xc9a35c, [0, -0.45, 0.02]),
      box([0.25, 0.026, 0.022], 0xc9a35c, [0, -0.462, 0.02]),
      box([0.25, 0.012, 0.012], 0x1f1f22, [0, -0.481, 0.02]),
    ],
  });
}

// ------------------------------------------------------------------ animals
/** Pigeon (or, recoloured and smaller, a robin). Faces +X. */
export function createBird(material, owner, opts) { return runSync(createBirdSteps(material, owner, opts)); }
export function* createBirdSteps(material, owner, { robin = false } = {}) {
  const col = robin
    ? { body: 0x8a6d55, belly: 0xe2874e, dark: 0x5e4a3c, neck: 0xd97a45, head: 0x8a6d55, beak: 0x2e2622, leg: 0x8a6a5a, mid: 0x7a5f4a, bar: 0x6b523f, eye: 0x1c1616 }
    : { body: 0x9aa1b5, belly: 0xb9bdcc, dark: 0x6b7186, neck: 0x6f9a86, head: 0x8c93a8, beak: 0x3a3236, leg: 0xe0796a, mid: 0xa9b0c2, bar: 0x3e4252, eye: 0xe08a3a };
  const F = (g, w = 0.45, ru = 3, rv = 2) => detail(g, D.FUR, w, ru, rv);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const bp = [
    F(ell([0.13, 0.095, 0.09], col.body, [0, 0.13, 0], [0, 0, 0.25])),
    F(ell([0.1, 0.075, 0.075], col.belly, [0.035, 0.11, 0], [0, 0, 0.35])),
  ];
  // the tail: a fan of feathers with a dark band at the tips
  for (let i = -2; i <= 2; i++) {
    const a = i * 0.075;
    bp.push(F(ell([0.09, 0.008, 0.022], i % 2 ? col.dark : col.mid, [-0.17, 0.118 + Math.abs(i) * 0.002, Math.sin(a) * 0.05], [0, -a, 0.3]), 0.5, 2, 1));
    bp.push(ell([0.024, 0.0085, 0.021], robin ? col.dark : 0x2e3140, [-0.243, 0.098, Math.sin(a) * 0.08], [0, -a, 0.3]));
  }
  if (!robin) bp.push(detail(ell([0.07, 0.06, 0.082], col.neck, [0.075, 0.17, 0], [0, 0, 0.6]), D.IRID, 0.85, 2, 2)); // breast sheen
  for (const sz of [1, -1]) {
    bp.push(limb([0.01, 0.07, sz * 0.03], [0.015, 0.012, sz * 0.03], 0.008, col.leg, 6));
    // toes: three forward, one back
    for (const a of [-0.45, 0, 0.45]) bp.push(limb([0.015, 0.007, sz * 0.03], [0.015 + Math.cos(a) * 0.035, 0.004, sz * 0.03 + Math.sin(a) * 0.03], 0.0045, col.leg, 4));
    bp.push(limb([0.015, 0.007, sz * 0.03], [-0.012, 0.004, sz * 0.03], 0.0045, col.leg, 4));
  }
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.09, 0.19, 0);
  body.add(head);
  const hpts = [
    robin ? F(ell([0.055, 0.065, 0.058], col.neck, [-0.005, -0.01, 0]))
      : detail(ell([0.056, 0.066, 0.059], col.neck, [-0.005, -0.01, 0]), D.IRID, 1, 3, 2),
    F(ell([0.048, 0.046, 0.044], col.head, [0.03, 0.055, 0]), 0.35),
    ell([0.026, 0.008, 0.009], col.beak, [0.083, 0.05, 0], [0, 0, -0.15]),
  ];
  for (const sz of [1, -1]) {
    hpts.push(ell([0.0095, 0.0095, 0.005], col.eye, [0.058, 0.07, sz * 0.038]));        // iris (orange on a pigeon)
    hpts.push(ell([0.005, 0.005, 0.003], 0x161212, [0.06, 0.07, sz * 0.0425]));         // pupil
    hpts.push(ell([0.0022, 0.0022, 0.0015], 0xffffff, [0.062, 0.073, sz * 0.0438]));   // glint
  }
  if (!robin) {
    hpts.push(ell([0.012, 0.007, 0.011], 0xeae6e2, [0.07, 0.058, 0]));                  // cere
  }
  head.add(makeMesh(hpts, material, owner));
  yield;
  const beakTip = new THREE.Object3D();
  beakTip.position.set(0.1, 0.045, 0);
  head.add(beakTip);
  const wings = [1, -1].map((sz) => {
    const w = new THREE.Group();
    w.position.set(0.03, 0.17, sz * 0.07);
    const parts = [F(ell([0.12, 0.022, 0.055], col.body, [-0.06, 0, sz * 0.012], [0, 0, 0.2]))];
    // layered coverts (rows of small overlapping feathers), two wing bars, primaries
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 4; i++) {
        const x = -0.02 - i * 0.03 - row * 0.022, y = 0.024 - row * 0.004 - i * 0.004;
        parts.push(F(ell([0.024, 0.006, 0.02], row === 1 ? col.mid : col.body, [x, y, sz * (0.03 + row * 0.006)], [0, 0.1 * sz, 0.22]), 0.4, 1, 1));
      }
    }
    if (!robin) for (const x of [-0.07, -0.11]) parts.push(ell([0.012, 0.007, 0.03], col.bar, [x, 0.012, sz * 0.042], [0, 0.1 * sz, 0.2]));
    for (let i = 0; i < 4; i++) parts.push(F(ell([0.07, 0.006, 0.016], i % 2 ? col.dark : col.bar, [-0.125 - i * 0.008, 0.004 - i * 0.004, sz * (0.03 - i * 0.004)], [0, (0.02 + i * 0.015) * sz, 0.22]), 0.4, 2, 1));
    w.add(makeMesh(parts, material, owner));
    body.add(w);
    return w;
  });
  return { root, body, head, beakTip, wings };
}

/**
 * A dabbling duck afloat (a mallard drake, or a speckled brown hen). Faces +X;
 * y = 0 is the waterline (the body sits half under). {root, body, head}.
 */
export function createDuck(material, owner, opts) { return runSync(createDuckSteps(material, owner, opts)); }
export function* createDuckSteps(material, owner, { hen = false } = {}) {
  const col = hen
    ? { body: 0x9a7552, back: 0x7d5a3c, chest: 0xa57e58, tail: 0x6e4f35, head: 0x8f6b4a, bill: 0xd98a3a, stripe: 0x4f3a2a, wing: 0x7a5a3e }
    : { body: 0xc9c6bf, back: 0x8f8b86, chest: 0x7a4a36, tail: 0x2c2f33, head: 0x2f6b4f, bill: 0xe2c25a, stripe: 0x2a2a2a, wing: 0x9a958e };
  const F = (g, w = 0.45, ru = 3, rv = 2) => detail(g, D.FUR, w, ru, rv);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const bp = [
    F(ell([0.17, 0.075, 0.095], col.body, [0, 0.025, 0])),
    F(ell([0.14, 0.04, 0.08], col.back, [-0.02, 0.07, 0]), 0.5),
    F(ell([0.075, 0.07, 0.08], col.chest, [0.1, 0.045, 0], [0, 0, -0.3])),
    F(ell([0.06, 0.025, 0.045], col.tail, [-0.165, 0.065, 0], [0, 0, 0.55]), 0.4, 2, 1),
  ];
  if (!hen) bp.push(torus(0.022, 0.006, 0x2a2d30, { pos: [-0.2, 0.1, 0], rot: [Math.PI / 2, 0, 0], arc: Math.PI, tseg: 10 }));   // the drake's curl
  for (const sz of [1, -1]) {
    // folded wings, with the blue speculum showing
    bp.push(F(ell([0.11, 0.03, 0.03], col.wing, [-0.03, 0.06, sz * 0.068], [0, sz * 0.08, 0.1]), 0.5, 2, 1));
    bp.push(detail(ell([0.035, 0.012, 0.01], 0x3f5fb0, [-0.04, 0.05, sz * 0.092], [0, sz * 0.08, 0.1]), D.IRID, 0.9, 1, 1));
  }
  if (hen) for (let i = 0; i < 10; i++) {   // speckles
    const a = i * 2.4, y = 0.02 + (i % 4) * 0.014;
    bp.push(ell([0.012, 0.006, 0.006], 0x5a3f2a, [Math.cos(a) * 0.11, y, Math.sin(a) * 0.088], [0, a, 0], 6));
  }
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.12, 0.1, 0);
  body.add(head);
  const hp = [
    F(ell([0.035, 0.06, 0.035], col.head, [0, 0.015, 0], [0, 0, -0.2]), 0.4),      // neck
    hen ? F(ell([0.05, 0.045, 0.042], col.head, [0.02, 0.075, 0]))
      : detail(ell([0.05, 0.045, 0.042], col.head, [0.02, 0.075, 0]), D.IRID, 1, 3, 2),
    ell([0.04, 0.009, 0.019], col.bill, [0.085, 0.066, 0], [0, 0, -0.12]),
    ell([0.006, 0.004, 0.008], 0x2a2420, [0.12, 0.063, 0]),                        // the nail
  ];
  if (!hen) hp.push(torus(0.031, 0.005, 0xf4f1e8, { pos: [0.005, 0.03, 0], rot: [Math.PI / 2, 0, 0.25], tseg: 16 }));   // white collar
  for (const sz of [1, -1]) {
    if (hen) hp.push(ell([0.03, 0.005, 0.004], col.stripe, [0.035, 0.083, sz * 0.038], [0, 0, -0.1], 6));   // eye stripe
    hp.push(ell([0.007, 0.007, 0.004], 0x161212, [0.04, 0.085, sz * 0.039]));
    hp.push(ell([0.002, 0.002, 0.0015], 0xffffff, [0.042, 0.088, sz * 0.0425]));
  }
  head.add(makeMesh(hp, material, owner));
  return { root, body, head };
}

/** A sleeping dog lying down, head on paws. Faces +X, near side is +Z. */
export function createDog(material, owner) { return runSync(createDogSteps(material, owner)); }
export function* createDogSteps(material, owner) {
  const C = { coat: 0xd49a5c, coat2: 0xbf8248, cream: 0xf3e0c2, ear: 0xa8693c, nose: 0x2a201c, collar: 0xc8574a, tag: 0xf0c35a, pad: 0x4a3530 };
  const F = (g, w = 0.6, ru = 4, rv = 3) => detail(g, D.FUR, w, ru, rv);
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const bp = [
    F(ell([0.32, 0.15, 0.18], C.coat, [0, 0.15, 0])),
    F(ell([0.26, 0.09, 0.14], C.cream, [0.03, 0.09, 0.05])),
    F(ell([0.15, 0.12, 0.13], C.coat, [-0.19, 0.13, 0.07])),
    F(ell([0.09, 0.04, 0.055], C.cream, [-0.08, 0.035, 0.18])),
    F(ell([0.2, 0.055, 0.14], C.coat2, [-0.02, 0.238, -0.03], [0, 0, 0.05]), 0.5),  // a darker saddle (under the letter)
    F(limb([0.18, 0.07, 0.09], [0.43, 0.04, 0.1], 0.045, C.coat), 0.5, 3, 2),
    F(limb([0.18, 0.07, -0.06], [0.43, 0.04, -0.05], 0.045, C.coat), 0.5, 3, 2),
    ell([0.05, 0.03, 0.045], C.cream, [0.46, 0.03, 0.1]),
    ell([0.05, 0.03, 0.045], C.cream, [0.46, 0.03, -0.05]),
    torus(0.078, 0.022, C.collar, { pos: [0.27, 0.19, 0.01], rot: [0, Math.PI / 2, 0.5] }),
    ell([0.012, 0.016, 0.01], 0xc9a35c, [0.275, 0.16, 0.083]),                              // collar buckle
  ];
  // toes on the front paws
  for (const pz of [0.1, -0.05]) for (const dz of [-0.025, 0, 0.025]) bp.push(ell([0.018, 0.017, 0.015], C.cream, [0.5, 0.028, pz + dz]));
  // fur tufts: a chest ruff, along the back, at the elbows and the hip
  const tufts = [
    [0.27, 0.06, 0.1, 0.4, C.cream], [0.25, 0.05, 0.05, 0.6, C.cream], [0.29, 0.07, -0.02, 0.3, C.cream],
    [0.06, 0.25, 0.13, -0.3, C.coat], [-0.08, 0.25, 0.13, -0.5, C.coat2], [-0.2, 0.22, 0.15, -0.7, C.coat],
    [0.17, 0.06, 0.14, 0.8, C.coat], [-0.28, 0.17, 0.16, -0.9, C.coat],
  ];
  for (const [x, y, z, rz, cc] of tufts) bp.push(F(ell([0.03, 0.012, 0.022], cc, [x, y, z], [0.3, 0.2, rz]), 0.7, 1, 1));
  body.add(makeMesh(bp, material, owner));
  yield;
  const head = new THREE.Group();
  head.position.set(0.3, 0.2, 0.02);
  head.rotation.order = 'YXZ';
  body.add(head);
  head.add(makeMesh([
    F(ell([0.12, 0.1, 0.11], C.coat, [0.1, -0.03, 0]), 0.5, 3, 2),
    F(ell([0.075, 0.05, 0.06], C.cream, [0.2, -0.07, 0]), 0.4, 2, 1),
    ell([0.06, 0.03, 0.03], C.cream, [0.12, 0.05, 0], [0, 0, 0.15]),                   // a blaze up the forehead
    ell([0.022, 0.018, 0.024], C.nose, [0.27, -0.055, 0]),
    ell([0.008, 0.005, 0.008], 0x5a4a44, [0.284, -0.048, 0.006]),                       // a shine on the nose
    ell([0.02, 0.004, 0.006], 0x3a2a24, [0.16, 0.0, 0.08], [0, 0.6, 0.2]), // sleepy closed eyes
    ell([0.02, 0.004, 0.006], 0x3a2a24, [0.16, 0.0, -0.08], [0, -0.6, 0.2]),
    ell([0.012, 0.008, 0.008], C.cream, [0.155, 0.028, 0.072]),                         // eyebrow spots
    ell([0.012, 0.008, 0.008], C.cream, [0.155, 0.028, -0.072]),
    ...[0, 1, 2].map((i) => ell([0.003, 0.003, 0.003], 0x6a4a3a, [0.225 + i * 0.012, -0.06, 0.05 - i * 0.004])), // whisker dots
    F(ell([0.05, 0.09, 0.022], C.ear, [0.06, -0.06, -0.1], [0.3, 0, 0]), 0.5, 2, 2),   // far ear
    F(ell([0.03, 0.018, 0.03], C.coat, [0.02, -0.08, 0.09], [0, 0, 0.4]), 0.7, 1, 1),  // cheek tufts
  ], material, owner));
  const ear = new THREE.Group();
  ear.position.set(0.06, 0.03, 0.09);
  head.add(ear);
  ear.add(makeMesh([
    F(ell([0.05, 0.09, 0.022], C.ear, [0, -0.08, 0.01], [-0.3, 0, 0]), 0.5, 2, 2),
    ell([0.032, 0.06, 0.01], 0xc98d6a, [0.002, -0.07, -0.005], [-0.3, 0, 0]),           // inner ear
  ], material, owner));
  // the tag hangs from the collar and jingles when he lifts his head
  const tag = new THREE.Group();
  tag.position.set(0.25, 0.12, 0.1);
  body.add(tag);
  tag.add(makeMesh([
    torus(0.007, 0.0018, 0xc9a35c, { pos: [0, -0.004, 0], rot: [0, Math.PI / 2, 0] }),
    cyl(0.019, 0.019, 0.004, C.tag, { pos: [0, -0.024, 0], rot: [Math.PI / 2, 0, 0], seg: 16 }),
    cyl(0.011, 0.011, 0.0045, 0xe0a23a, { pos: [0, -0.024, 0], rot: [Math.PI / 2, 0, 0], seg: 5 }), // a little star stamped on it
  ], material, owner));
  const tail = new THREE.Group();
  tail.position.set(-0.3, 0.14, 0.02);
  body.add(tail);
  tail.add(makeMesh([
    F(ell([0.06, 0.04, 0.04], C.coat, [-0.04, -0.02, 0.05])),
    F(ell([0.06, 0.035, 0.035], C.coat, [-0.05, -0.06, 0.13])),
    F(ell([0.05, 0.03, 0.03], C.cream, [-0.02, -0.09, 0.2])),
    F(ell([0.03, 0.02, 0.03], C.cream, [-0.005, -0.1, 0.235], [0, 0.3, 0.3]), 0.8, 1, 1),  // the fluffy tip
  ], material, owner));
  return { root, body, head, ear, tail, tag };
}
