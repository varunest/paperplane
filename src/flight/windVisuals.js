// Readable air. Every wind source the world reports gets a delicate, palette-tinted visual:
//   stream    → a sheaf of hair-thin lines that follow the street (and curve round its corners),
//               with soft light pulses flowing downwind at the air's own speed (faster in a
//               squeezed canyon), glinting motes swirling along them, and tumbling leaves and
//               paper scraps. Gust waves from the shared breeze sweep down the lines as a
//               travelling swell of light and sway. The street you are riding brightens.
//   thermal   → (also legacy 'updraft') rising heat: a few slow helical threads that widen as
//               they climb, shimmering, with pulses rising; warm dust motes spiralling up, and
//               the odd paper scrap lifted round and round. No pillars: no filled surfaces.
//   cross     → short lines streaming across the gap, scraps, and pennant flags on the walls.
//   downdraft → slowly falling, rocking leaves and three faint, cool threads spiralling down.
// Colours come from the palette (windRibbon, sunColor, skyTop, skyHorizon, hemiGround, fogDensity).
// The additive shaders fade with distance (FogExp2 shape, palette.fogDensity) and near the
// camera; lines are camera-facing and never thinner than ~1.6 px (thinner lines dim instead
// of shimmering). The flags use the standard three.js fog chunks.
// Draw calls: 6 (lines, thermal dust, glints, scraps, flags, flag poles). Geometry is built
// per source once (cached by content) and concatenated only when the set of sources changes;
// per frame only uniforms and the scrap matrices move.
//
//   createWindVisuals(scene) => { update(dt, palette, sources, world, ctx?), dispose() }
//   ctx: { plane: Vector3|null, ride: 0..1, level: 0..1, lift: 0..1, alive }
import * as THREE from 'three';
import { pathFrame } from '../core/path.js';
import { HER_DISTANCE } from '../core/config.js';
import { breezeAt, BREEZE_GLSL } from '../core/breeze.js';
import {
  DEFAULT_UPDRAFT_HEIGHT, STREAM_PUSH, CROSS_PUSH, THERMAL_LIFT, VENTURI, VENTURI_NARROW,
  DOWNDRAFT_SINK, thermalFade,
} from './wind.js';

const MAX_THERMALS = 48;
const MOTES_PER = 56;
const MAX_GLINTS = 1600;
const GLINTS_PER_STREAM = 22;
const MAX_SCRAPS = 320;
const SCRAPS_PER_STREAM = 10;
const SCRAPS_PER_CROSS = 6;
const LEAVES_PER_DOWNDRAFT = 16;
const MAX_FLAGS = 48;
const STEP = 3.5;               // m between line samples along streets (corners are filleted first)
const KIND = { stream: 0, cross: 1, thermal: 2, down: 3 };
const BUILD_MS = 1.5;            // per-frame budget for building new source visuals (time-sliced)

const FOG_GLSL = /* glsl */`
  uniform float uFog;
  float fogFade(float d) { return exp(-uFog * uFog * d * d); }
`;

function hash(n) {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const num = (x, d) => (Number.isFinite(x) ? x : d);
const typeOf = (w) => (w?.type === 'updraft' ? 'thermal' : w?.type);

// ----------------------------------------------------------------- source keys (content, not identity)
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '_');
function keyOf(w) {
  const t = typeOf(w);
  const k = `${f1(w.strength ?? 1)}`;
  if (t === 'stream') {
    if (Array.isArray(w.points)) {
      const p = w.points, a = p[0], b = p[p.length - 1], m = p[p.length >> 1];
      if (!a) return null;
      let sum = 0; // every point counts, so streams differing only in an inner corner never collide
      for (let i = 0; i < p.length; i++) sum += (p[i].x ?? 0) * 0.37 + (p[i].z ?? 0) * 0.61 + (p[i].y ?? 0) * 0.13 * (i + 1);
      return `S${p.length}:${f1(sum)}:${f1(a.x)},${f1(a.y)},${f1(a.z)}:${f1(m.x)},${f1(m.z)}:${f1(b.x)},${f1(b.y)},${f1(b.z)}:${f1(w.radius)}:${f1(w.squeeze ?? 0)}:${k}`;
    }
    if (!Number.isFinite(w.s0)) return null;
    return `L${f1(w.s0)},${f1(w.s1)},${f1(w.lateral)},${f1(w.height)},${f1(w.radius)}:${k}`;
  }
  if (!w.center) return null;
  const c = `${f1(w.center.x)},${f1(w.center.y)},${f1(w.center.z)}`;
  if (t === 'thermal') return `T${c}:${f1(w.radius)}:${f1(w.top)}:${k}`;
  if (t === 'downdraft') return `D${c}:${f1(w.radius)}:${f1(w.top)}:${k}`;
  if (t === 'cross' && w.halfSize) return `C${c}:${f1(w.halfSize.x)},${f1(w.halfSize.y)},${f1(w.halfSize.z)}:${f1(w.dir?.x)},${f1(w.dir?.z)}:${k}`;
  return null;
}

// ----------------------------------------------------------------- centerlines
/** Round the corners of a polyline (quadratic fillets), then resample every `step` m. */
export function smoothPolyline(pts, filletR, step = STEP) {
  const raw = [];
  const n = pts.length;
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  const din = new THREE.Vector3(), dout = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) { raw.push(new THREE.Vector3(pts[i].x, pts[i].y, pts[i].z)); continue; }
    A.set(pts[i - 1].x, pts[i - 1].y, pts[i - 1].z);
    B.set(pts[i].x, pts[i].y, pts[i].z);
    C.set(pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
    const la = din.subVectors(B, A).length(), lb = dout.subVectors(C, B).length();
    if (la < 1e-6 || lb < 1e-6) continue;
    din.divideScalar(la); dout.divideScalar(lb);
    const r = Math.min(filletR, la * 0.45, lb * 0.45);
    const p0 = B.clone().addScaledVector(din, -r), p1 = B.clone().addScaledVector(dout, r);
    const N = 10;
    for (let k = 0; k <= N; k++) {
      const t = k / N, u = 1 - t;
      raw.push(new THREE.Vector3(
        u * u * p0.x + 2 * u * t * B.x + t * t * p1.x,
        u * u * p0.y + 2 * u * t * B.y + t * t * p1.y,
        u * u * p0.z + 2 * u * t * B.z + t * t * p1.z,
      ));
    }
  }
  // resample by arc length
  const out = [raw[0].clone()];
  let carry = 0;
  for (let i = 1; i < raw.length; i++) {
    const a = raw[i - 1], b = raw[i];
    const l = a.distanceTo(b);
    if (l < 1e-9) continue;
    let d = step - carry;
    while (d <= l) {
      out.push(a.clone().lerp(b, d / l));
      d += step;
    }
    carry = l - (d - step);
  }
  const last = raw[raw.length - 1];
  if (out[out.length - 1].distanceTo(last) > step * 0.3) out.push(last.clone());
  return out;
}

function legacyCenterline(w) {
  const pts = [];
  const len = Math.max(4, w.s1 - w.s0);
  const n = Math.max(2, Math.ceil(len / STEP) + 1);
  for (let i = 0; i < n; i++) {
    const s = w.s0 + (i / (n - 1)) * len;
    const f = pathFrame(s);
    pts.push(f.point.clone().addScaledVector(f.right, num(w.lateral, 0)).setY(num(w.height, 15)));
  }
  return pts;
}

// ----------------------------------------------------------------- line geometry chunks
// A chunk is a set of strands: arrays of centre points with per-point tangents.
// Vertex layout (two per sample): position(3) aTan(3) aRib(4: u m, seed, endFade, side) aLook(4: width, speed, kind, alpha)
function makeChunk() { return { pos: [], tan: [], rib: [], look: [], idx: [], verts: 0 }; }

function addStrand(ch, pts, { seed, width, speed, kind, alpha, fadeIn = 6, fadeOut = 6 }) {
  const n = pts.length;
  if (n < 2) return;
  let u = 0, total = 0;
  for (let i = 1; i < n; i++) total += pts[i].distanceTo(pts[i - 1]);
  const t = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    if (i > 0) u += pts[i].distanceTo(pts[i - 1]);
    t.subVectors(pts[Math.min(i + 1, n - 1)], pts[Math.max(i - 1, 0)]);
    if (t.lengthSq() < 1e-12) t.set(0, 0, -1);
    t.normalize();
    const e = Math.min(1, u / Math.max(1e-3, fadeIn), (total - u) / Math.max(1e-3, fadeOut));
    const fade = e * e * (3 - 2 * e);
    for (const side of [-1, 1]) {
      ch.pos.push(pts[i].x, pts[i].y, pts[i].z);
      ch.tan.push(t.x, t.y, t.z);
      ch.rib.push(u, seed, fade, side);
      ch.look.push(width, speed, kind, alpha);
    }
    if (i < n - 1) {
      const a = ch.verts + i * 2;
      ch.idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  ch.verts += n * 2;
}

function streamChunk(w, seedBase) {
  const sq = Math.min(1, Math.max(0, num(w.squeeze, 0)));
  const r = num(w.radius, 8) * (1 - VENTURI_NARROW * sq);
  const k = num(w.strength, 1);
  const raw = Array.isArray(w.points)
    ? w.points.map((p) => ({ x: p.x, y: num(p.y, num(w.height, 15)), z: p.z }))
    : legacyCenterline(w);
  const center = smoothPolyline(raw, Math.max(10, r * 2.2));
  const n = center.length;
  const ch = makeChunk();
  const tangents = [], sides = [];
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const t = new THREE.Vector3().subVectors(center[Math.min(i + 1, n - 1)], center[Math.max(i - 1, 0)]).normalize();
    tangents.push(t);
    const s = new THREE.Vector3().crossVectors(t, up);
    if (s.lengthSq() < 1e-8) s.set(1, 0, 0);
    sides.push(s.normalize());
  }
  const air = STREAM_PUSH * k * (1 + VENTURI * sq);
  const strands = 5 + (sq > 0.5 ? 1 : 0);
  for (let j = 0; j < strands; j++) {
    const h1 = hash(seedBase + j * 7.31), h2 = hash(seedBase + j * 3.17 + 1), h3 = hash(seedBase + j * 5.53 + 2);
    const lat0 = (j / (strands - 1) - 0.5) * 1.25 + (h1 - 0.5) * 0.25; // spread across the street
    const ver0 = (h2 - 0.5) * 0.7;
    const pts = [];
    for (let i = 0; i < n; i++) {
      const u = i * STEP;
      const lat = r * (lat0 * 0.62 + 0.14 * Math.sin(u * 0.043 + h2 * 6.28));
      const ver = r * (ver0 * 0.5 + 0.12 * Math.cos(u * 0.031 + h3 * 6.28));
      pts.push(center[i].clone().addScaledVector(sides[i], lat).addScaledVector(up, ver));
    }
    const main = j === (strands >> 1);
    addStrand(ch, pts, {
      seed: h3, width: main ? 0.065 : 0.032 + 0.022 * h1,
      speed: air * (0.85 + 0.3 * h2), kind: KIND.stream, alpha: Math.min(1.3, 0.75 + 0.35 * k) * (main ? 1.15 : 1),
    });
  }
  return { ch, center, tangents, sides, r, air, k };
}

function thermalChunk(w, seedBase) {
  const base = num(w.center.y, 0);
  const h = Math.max(4, num(w.top, base + DEFAULT_UPDRAFT_HEIGHT) - base);
  const R = num(w.radius, 0) > 0 ? w.radius : 6;
  const k = num(w.strength, 1);
  const ch = makeChunk();
  const threads = 3;
  for (let j = 0; j < threads; j++) {
    const a0 = (j / threads) * Math.PI * 2 + hash(seedBase + j) * 0.8;
    const turns = 0.9 + 0.5 * hash(seedBase + j * 3.3);
    const pts = [];
    const n = Math.max(8, Math.ceil(h / 1.2));
    for (let i = 0; i <= n; i++) {
      const y = (i / n) * h;
      const f = y / h;
      const ang = a0 + f * turns * Math.PI * 2;
      const rr = R * (0.22 + 0.5 * f) * (0.85 + 0.15 * Math.sin(f * 9 + j));
      pts.push(new THREE.Vector3(w.center.x + Math.cos(ang) * rr, base + y, w.center.z + Math.sin(ang) * rr));
    }
    addStrand(ch, pts, {
      seed: hash(seedBase + j * 9.1), width: 0.075 + 0.03 * hash(seedBase + j * 2.7),
      speed: THERMAL_LIFT * k * 0.9, kind: KIND.thermal, alpha: Math.min(1.3, 0.8 + 0.3 * k),
      fadeIn: 3, fadeOut: h * 0.35,
    });
  }
  return { ch, base, h, R, k };
}

function downdraftChunk(w, seedBase) {
  const base = num(w.center.y, 0);
  const top = num(w.top, base + 40);
  const h = Math.max(6, top - base);
  const R = num(w.radius, 0) > 0 ? w.radius : 10;
  const k = num(w.strength, 1);
  const ch = makeChunk();
  for (let j = 0; j < 3; j++) {
    const a0 = (j / 3) * Math.PI * 2 + hash(seedBase + j) * 1.2;
    const pts = [];
    const n = Math.max(8, Math.ceil(h / 1.5));
    for (let i = 0; i <= n; i++) {
      const f = i / n; // from the top down
      const y = top - f * (h - 3);
      const ang = a0 - f * Math.PI * 1.4;
      const rr = R * (0.45 - 0.15 * f);
      pts.push(new THREE.Vector3(w.center.x + Math.cos(ang) * rr, y, w.center.z + Math.sin(ang) * rr));
    }
    addStrand(ch, pts, {
      seed: hash(seedBase + j * 4.4), width: 0.06, speed: DOWNDRAFT_SINK * k, kind: KIND.down, alpha: 1.0,
      fadeIn: h * 0.3, fadeOut: h * 0.3,
    });
  }
  return { ch, base, top, h, R, k };
}

function crossAxes(w) {
  const d = new THREE.Vector3(w.dir?.x ?? 1, 0, w.dir?.z ?? 0);
  if (d.lengthSq() < 1e-6) d.set(1, 0, 0);
  d.normalize();
  const p = new THREE.Vector3(-d.z, 0, d.x); // horizontal, across the flow
  const hs = w.halfSize;
  const along = Math.abs(d.x) * hs.x + Math.abs(d.z) * hs.z;
  const acrossExt = Math.abs(p.x) * hs.x + Math.abs(p.z) * hs.z;
  return { d, p, along, acrossExt };
}

function crossPoint(w, ax, u, seed, out) {
  // straight through the gap along dir, gently swaying
  const off = (hash(seed * 3.1) - 0.5) * 1.4 * ax.acrossExt;
  const hy = (hash(seed * 7.7) - 0.5) * 1.2 * w.halfSize.y;
  const x = (u - 0.5) * 2 * ax.along * 1.1;
  out.copy(w.center)
    .addScaledVector(ax.d, x)
    .addScaledVector(ax.p, off + Math.sin(x * 0.25 + seed * 5) * 0.6);
  out.y += hy + Math.sin(x * 0.18 + seed * 3) * 0.5;
  return out;
}

function crossChunk(w, seedBase) {
  const ax = crossAxes(w);
  const k = num(w.strength, 1);
  const ch = makeChunk();
  const n = Math.max(3, Math.ceil((ax.along * 2.2) / STEP) + 1);
  for (let j = 0; j < 4; j++) {
    const seed = hash(seedBase + j * 4.7);
    const pts = [];
    for (let i = 0; i < n; i++) pts.push(crossPoint(w, ax, i / (n - 1), seed, new THREE.Vector3()));
    addStrand(ch, pts, { seed, width: 0.05 + 0.03 * hash(seed * 3), speed: CROSS_PUSH * k, kind: KIND.cross, alpha: 0.9 });
  }
  return { ch, ax, k };
}

// ----------------------------------------------------------------- the line material (one mesh)
function makeLines(scene) {
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uFog: { value: 0.0035 }, uPixel: { value: 0.001 }, uOpacity: { value: 0.8 },
      uPlane: { value: new THREE.Vector3(0, -1e4, 0) }, uRide: { value: 0 }, uThermal: { value: 1 },
      uKind: { value: [new THREE.Color(), new THREE.Color(), new THREE.Color(), new THREE.Color()] },
    },
    vertexShader: BREEZE_GLSL + /* glsl */`
      attribute vec3 aTan; attribute vec4 aRib; attribute vec4 aLook;
      uniform float uTime; uniform float uPixel; uniform vec3 uPlane;
      varying vec4 vRib; varying vec4 vLook; varying float vDepth; varying float vThin; varying float vGust; varying float vNear; varying float vSide;
      void main() {
        vec3 p = position;
        float kind = aLook.z;
        float u = aRib.x, seed = aRib.y;
        vec4 br = breezeAt(p.xz, uTime);
        float gust = br.w;
        vec3 up = vec3(0.0, 1.0, 0.0);
        vec3 s0 = cross(aTan, up);
        s0 = dot(s0, s0) > 1e-6 ? normalize(s0) : vec3(1.0, 0.0, 0.0);
        if (kind < 1.5) {
          // streets: a slow undulation flowing downwind, swelling as a gust passes
          float amp = 0.22 + 0.55 * gust;
          p += s0 * sin(u * 0.09 - uTime * 0.8 + seed * 6.28) * amp;
          p.y += cos(u * 0.07 - uTime * 0.6 + seed * 3.0) * amp * 0.6;
        } else {
          // rising (or sinking) air: a fine heat shimmer
          p.x += sin(p.y * 1.7 - uTime * 4.0 + seed * 10.0) * 0.07 + sin(p.y * 0.3 - uTime * 0.7 + seed * 4.0) * 0.25;
          p.z += cos(p.y * 1.3 - uTime * 3.3 + seed * 7.0) * 0.07 + cos(p.y * 0.27 - uTime * 0.6 + seed * 5.0) * 0.25;
        }
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float depth = -mv.z;
        // camera-facing, never thinner than ~1.6 px (a thinner line dims instead)
        vec3 viewDir = normalize(cameraPosition - p);
        vec3 side = cross(aTan, viewDir);
        side = dot(side, side) > 1e-8 ? normalize(side) : s0;
        float w = aLook.x * (1.0 + 0.35 * gust);
        // a line aimed at the camera piles its whole length into a few pixels: dim it
        // in proportion (energy-conserving), so corners and vanishing points never blob
        vSide = clamp(length(cross(aTan, viewDir)) * 4.0, 0.2, 1.0);
        float wEff = max(w, 2.0 * uPixel * max(depth, 0.1));
        vThin = pow(w / wEff, 0.6); // dim, but keep far air readable
        p += side * aRib.w * wEff;
        vRib = aRib; vLook = aLook; vDepth = depth; vGust = gust;
        vNear = 1.0 - smoothstep(6.0, 40.0, distance(p, uPlane));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: FOG_GLSL + /* glsl */`
      uniform float uTime; uniform float uOpacity; uniform float uRide; uniform float uThermal;
      uniform vec3 uKind[4];
      varying vec4 vRib; varying vec4 vLook; varying float vDepth; varying float vThin; varying float vGust; varying float vNear; varying float vSide;
      void main() {
        float kind = vLook.z;
        float core = exp(-vRib.w * vRib.w * 2.6);
        // soft light pulses flowing along at the air's own speed (comet: bright head, long tail)
        float period = kind < 1.5 ? 24.0 : 9.0;
        float f = fract((vRib.x - uTime * vLook.y) / period + vRib.y * 7.0);
        float comet = pow(f, 5.0) * (1.0 - smoothstep(0.92, 1.0, f));
        float base = kind < 1.5 ? 0.16 : (kind < 2.5 ? 0.1 : 0.14);
        float a = core * (base + 0.95 * comet) * vThin * vSide * vRib.z * vLook.w * uOpacity;
        a *= fogFade(vDepth) * smoothstep(2.0, 12.0, vDepth); // soft where the camera passes through
        if (kind < 0.5) {
          a *= 1.0 + 0.8 * vGust;                 // a gust sweeps down the street as a swell of light
          a *= 1.0 + 1.0 * uRide * vNear;         // the street you ride brightens
        } else if (kind < 1.5) {
          a *= 1.0 + 0.8 * vGust;
        } else if (kind < 2.5) {
          a *= uThermal;                          // thermals weaken as dusk cools the city
        } else {
          a *= 0.8;
        }
        if (a < 0.002) discard;
        int ki = int(kind + 0.5);
        vec3 c = ki == 0 ? uKind[0] : (ki == 1 ? uKind[1] : (ki == 2 ? uKind[2] : uKind[3]));
        c *= 1.0 + 0.35 * comet;
        gl_FragColor = vec4(c * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.frustumCulled = false;
  mesh.name = 'wind-lines';
  mesh.renderOrder = 2;
  const sz = new THREE.Vector2();
  mesh.onBeforeRender = (renderer, _scene, camera) => {
    renderer.getDrawingBufferSize(sz);
    const fov = camera.isPerspectiveCamera ? camera.fov : 60;
    mat.uniforms.uPixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2)) / Math.max(1, sz.y);
  };
  scene.add(mesh);
  return { mesh, mat };
}

/** Freeze a chunk's plain arrays into typed arrays (fast to concatenate later). */
function packChunk(ch) {
  return {
    pos: Float32Array.from(ch.pos), tan: Float32Array.from(ch.tan), rib: Float32Array.from(ch.rib),
    look: Float32Array.from(ch.look), idx: Uint32Array.from(ch.idx), verts: ch.verts,
  };
}

function concatChunks(chunks) {
  let verts = 0, tris = 0;
  for (const c of chunks) { verts += c.verts; tris += c.idx.length; }
  const geo = new THREE.BufferGeometry();
  if (!verts) return geo;
  const pos = new Float32Array(verts * 3), tan = new Float32Array(verts * 3);
  const rib = new Float32Array(verts * 4), look = new Float32Array(verts * 4);
  const idx = new Uint32Array(tris);
  let v = 0, ii = 0;
  for (const c of chunks) {
    pos.set(c.pos, v * 3); tan.set(c.tan, v * 3); rib.set(c.rib, v * 4); look.set(c.look, v * 4);
    for (let i = 0; i < c.idx.length; i++) idx[ii + i] = c.idx[i] + v;
    v += c.verts; ii += c.idx.length;
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aTan', new THREE.BufferAttribute(tan, 3));
  geo.setAttribute('aRib', new THREE.BufferAttribute(rib, 4));
  geo.setAttribute('aLook', new THREE.BufferAttribute(look, 4));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

// ----------------------------------------------------------------- thermal dust motes
function makeMotes(scene) {
  const N = MAX_THERMALS * MOTES_PER;
  const geo = new THREE.BufferGeometry();
  const aBase = new Float32Array(N * 3);     // column base centre
  const aCol = new Float32Array(N * 4);      // radius, height, phase, speed
  const aOrb = new Float32Array(N * 3);      // angle, radial fraction, size
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  geo.setAttribute('aBase', new THREE.BufferAttribute(aBase, 3));
  geo.setAttribute('aCol', new THREE.BufferAttribute(aCol, 4));
  geo.setAttribute('aOrb', new THREE.BufferAttribute(aOrb, 3));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uFog: { value: 0.0035 },
      uScale: { value: 300 }, uThermal: { value: 1 },
    },
    vertexShader: /* glsl */`
      attribute vec3 aBase; attribute vec4 aCol; attribute vec3 aOrb;
      uniform float uTime; uniform float uScale;
      varying float vA; varying float vDepth;
      void main() {
        float h = aCol.y;
        float t = mod(aCol.z * h + uTime * aCol.w, h);
        float tn = t / h;
        // spiral up, the plume widening as it climbs
        float ang = aOrb.x + uTime * (0.35 + aOrb.y * 0.3) + t * 0.07;
        float r = aCol.x * aOrb.y * (0.45 + 0.55 * tn) * (0.85 + 0.15 * sin(uTime * 0.7 + aOrb.x * 3.0));
        vec3 p = aBase + vec3(cos(ang) * r, t, sin(ang) * r);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vDepth = -mv.z;
        vA = smoothstep(0.0, 0.08, tn) * (1.0 - smoothstep(0.65, 1.0, tn)) * step(0.01, aCol.x);
        vA *= 0.6 + 0.4 * sin(uTime * 3.0 + aOrb.x * 11.0); // twinkle softly
        float size = aOrb.z * uScale / max(vDepth, 0.5);
        vA *= min(1.0, size / 1.5);                         // sub-pixel motes dim instead of flickering
        gl_PointSize = max(size, 1.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: FOG_GLSL + /* glsl */`
      uniform vec3 uColor; uniform float uThermal; varying float vA; varying float vDepth;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float m = smoothstep(0.5, 0.0, length(d));
        float a = m * m * vA * fogFade(vDepth) * 1.6 * uThermal;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.name = 'wind-thermal-dust';
  points.renderOrder = 3;
  scene.add(points);
  return { points, geo, mat, aBase, aCol, aOrb };
}

// ----------------------------------------------------------------- glints riding the street lines
function makeGlints(scene) {
  const N = MAX_GLINTS;
  const geo = new THREE.BufferGeometry();
  const aBase = new Float32Array(N * 3);   // loop centre
  const aDir = new Float32Array(N * 4);    // unit tangent, loop length
  const aG = new Float32Array(N * 4);      // phase, speed (m/s), size, swirl radius
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  geo.setAttribute('aBase', new THREE.BufferAttribute(aBase, 3));
  geo.setAttribute('aDir', new THREE.BufferAttribute(aDir, 4));
  geo.setAttribute('aG', new THREE.BufferAttribute(aG, 4));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uFog: { value: 0.0035 }, uScale: { value: 300 },
      uPlane: { value: new THREE.Vector3(0, -1e4, 0) }, uRide: { value: 0 },
    },
    vertexShader: BREEZE_GLSL + /* glsl */`
      attribute vec3 aBase; attribute vec4 aDir; attribute vec4 aG;
      uniform float uTime; uniform float uScale; uniform vec3 uPlane; uniform float uRide;
      varying float vA; varying float vDepth;
      void main() {
        float L = aDir.w;
        float gust = breezeAt(aBase.xz, uTime).w;
        float x = mod(aG.x * L + uTime * aG.y * (1.0 + 0.4 * gust), L);
        float xn = x / L;
        vec3 t = aDir.xyz;
        vec3 s = normalize(cross(t, vec3(0.0, 1.0, 0.0)) + vec3(1e-5, 0.0, 0.0));
        vec3 up = cross(s, t);
        float ang = aG.x * 40.0 + uTime * (1.1 + aG.x);
        vec3 p = aBase + t * (x - 0.5 * L) + (s * cos(ang) + up * sin(ang)) * aG.w;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vDepth = -mv.z;
        vA = smoothstep(0.0, 0.2, xn) * (1.0 - smoothstep(0.75, 1.0, xn));
        vA *= 0.55 + 0.45 * sin(uTime * 4.0 + aG.x * 31.0);
        vA *= 1.0 + 0.8 * gust + 1.4 * uRide * (1.0 - smoothstep(3.0, 26.0, distance(p, uPlane)));
        float size = aG.z * uScale / max(vDepth, 0.5);
        vA *= min(1.0, size / 1.5);
        gl_PointSize = max(size, 1.5);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: FOG_GLSL + /* glsl */`
      uniform vec3 uColor; varying float vA; varying float vDepth;
      void main() {
        vec2 d = gl_PointCoord - 0.5;
        float m = smoothstep(0.5, 0.0, length(d));
        float a = m * m * vA * fogFade(vDepth) * smoothstep(1.5, 5.0, vDepth) * 0.9;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.name = 'wind-glints';
  points.renderOrder = 3;
  scene.add(points);
  return { points, geo, mat, aBase, aDir, aG };
}

// ----------------------------------------------------------------- scraps (leaves + paper)
function makeScraps(scene) {
  // a little leaf: diamond with a centre fold
  const g = new THREE.BufferGeometry();
  const L = 0.16, Wd = 0.08;
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
    0, 0, -L, -Wd, 0.012, 0, 0, 0, L,
    0, 0, -L, 0, 0, L, Wd, 0.012, 0,
  ]), 3));
  g.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide });
  const mesh = new THREE.InstancedMesh(g, mat, MAX_SCRAPS);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SCRAPS * 3), 3);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.name = 'wind-scraps';
  scene.add(mesh);
  return { mesh, mat };
}

// ----------------------------------------------------------------- flags (cross winds)
function makeFlags(scene) {
  const geo = new THREE.PlaneGeometry(1.5, 0.85, 12, 4);
  geo.translate(0.75, -0.42, 0); // attached at x=0, hanging from the top edge
  const aSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLAGS), 1);
  const aHue = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLAGS), 1);
  geo.setAttribute('aSeed', aSeed);
  geo.setAttribute('aHue', aHue);
  const mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() },
      uC: { value: new THREE.Color() }, uLight: { value: new THREE.Color() },
    }]),
    fog: true, // standard scene fog chunks (the atmosphere owns fog)
    vertexShader: /* glsl */`
      #include <fog_pars_vertex>
      attribute float aSeed; attribute float aHue;
      uniform float uTime;
      varying float vShade; varying float vHue; varying vec2 vUv;
      void main() {
        vec3 p = position;
        float x = p.x / 1.5;
        float ph = p.x * 3.4 - uTime * 7.5 + aSeed * 6.0;
        float wave = sin(ph) * 0.16 + sin(ph * 1.9 + 1.3) * 0.05;
        p.z += wave * x;
        p.y -= x * x * 0.12;                 // the free end droops a little
        vShade = 0.72 + 0.28 * cos(ph);      // slope → light and shadow ripples
        vHue = aHue; vUv = uv;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      #include <common>
      #include <fog_pars_fragment>
      uniform vec3 uA; uniform vec3 uB; uniform vec3 uC; uniform vec3 uLight;
      varying float vShade; varying float vHue; varying vec2 vUv;
      void main() {
        vec3 base = vHue < 0.34 ? uA : (vHue < 0.67 ? uB : uC);
        // a pale stripe near the hoist, like a pennant
        base = mix(base, vec3(1.0), smoothstep(0.12, 0.1, abs(vUv.y - 0.5)) * 0.35);
        gl_FragColor = vec4(base * uLight * vShade, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, MAX_FLAGS);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.name = 'wind-flags';
  scene.add(mesh);

  const poleGeo = new THREE.CylinderGeometry(0.035, 0.045, 1, 6, 1);
  poleGeo.translate(0, 0.5, 0);
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.5, metalness: 0.4 });
  const poles = new THREE.InstancedMesh(poleGeo, poleMat, MAX_FLAGS);
  poles.count = 0;
  poles.frustumCulled = false;
  poles.name = 'wind-flag-poles';
  scene.add(poles);
  return { mesh, mat, aSeed, aHue, poles, poleMat };
}

// ----------------------------------------------------------------- main
export function createWindVisuals(scene) {
  const lines = makeLines(scene);
  const motes = makeMotes(scene);
  const glints = makeGlints(scene);
  const scraps = makeScraps(scene);
  const flags = makeFlags(scene);

  const fogMats = [lines.mat, motes.mat, glints.mat];
  const timeMats = [lines.mat, motes.mat, glints.mat, flags.mat];
  const cache = new Map(); // content key -> built source visual
  let setKey = null;
  let lastList = null, lastLen = -1, keyAge = 0;
  let time = 0;
  let scrapList = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), v3 = new THREE.Vector3();
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  const breeze = { dir: new THREE.Vector3(), strength: 0, gust: 0 };
  let lastTintProgress = -1;

  function build(w, key) {
    const t = typeOf(w);
    const seed = hash(key.length * 0.137 + [...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100003, 7) * 0.0137);
    let it = null;
    if (t === 'stream') it = { type: t, w, ...streamChunk(w, seed * 100), seed };
    else if (t === 'thermal') it = { type: t, w, ...thermalChunk(w, seed * 100), seed };
    else if (t === 'downdraft') it = { type: t, w, ...downdraftChunk(w, seed * 100), seed };
    else if (t === 'cross') it = { type: t, w, ...crossChunk(w, seed * 100), seed };
    if (it) { it.ch = packChunk(it.ch); it.key = key; }
    return it;
  }

  function rebuild(items, world) {
    // ---- lines
    lines.mesh.geometry.dispose();
    lines.mesh.geometry = concatChunks(items.map((it) => it.ch));

    // ---- thermal dust
    const thermals = items.filter((it) => it.type === 'thermal').slice(0, MAX_THERMALS);
    thermals.forEach((it, i) => {
      const { w, base, h, R, k, seed } = it;
      for (let j = 0; j < MOTES_PER; j++) {
        const idx = i * MOTES_PER + j;
        const r = hash(seed * 100 + j);
        motes.aBase.set([w.center.x, base, w.center.z], idx * 3);
        motes.aCol.set([R, h, hash(r * 31 + 1), 1.4 + 2.0 * hash(r * 17 + 2) * k], idx * 4);
        const big = hash(r * 89 + 5) > 0.85;
        motes.aOrb.set([r * 6.283, 0.1 + 0.88 * Math.sqrt(hash(r * 53 + 3)), big ? 0.2 + 0.08 * hash(r * 71 + 4) : 0.09 + 0.09 * hash(r * 71 + 4)], idx * 3);
      }
    });
    for (const n of ['aBase', 'aCol', 'aOrb']) motes.geo.attributes[n].needsUpdate = true;
    motes.geo.setDrawRange(0, thermals.length * MOTES_PER);

    // ---- glints along the street lines
    let gi = 0;
    for (const it of items) {
      if (it.type !== 'stream') continue;
      const n = it.center.length;
      for (let j = 0; j < GLINTS_PER_STREAM && gi < MAX_GLINTS; j++, gi++) {
        const hj = hash(it.seed * 50 + j * 1.71);
        const i = Math.min(n - 1, Math.floor(hj * n));
        const c = it.center[i], t = it.tangents[i], s = it.sides[i];
        const lat = (hash(hj * 13) - 0.5) * 1.3 * it.r, ver = (hash(hj * 17) - 0.5) * 0.8 * it.r;
        glints.aBase.set([c.x + s.x * lat, c.y + ver, c.z + s.z * lat], gi * 3);
        glints.aDir.set([t.x, t.y, t.z, 8 + 8 * hash(hj * 19)], gi * 4);
        glints.aG.set([hash(hj * 23), it.air * (0.8 + 0.4 * hash(hj * 29)), 0.05 + 0.05 * hash(hj * 31), 0.2 + 0.6 * hash(hj * 37)], gi * 4);
      }
    }
    for (const n of ['aBase', 'aDir', 'aG']) glints.geo.attributes[n].needsUpdate = true;
    glints.geo.setDrawRange(0, gi);

    // ---- scraps (those of surviving sources keep their place in the air: no teleports)
    const carry = new Map();
    for (const p of scrapList) if (p.it?.key) carry.set(`${p.it.key}#${p.j}`, p);
    scrapList = [];
    const push = (p) => {
      if (scrapList.length >= MAX_SCRAPS) return;
      const old = carry.get(`${p.it.key}#${p.j}`);
      if (old && old.it === p.it) { p.x = old.x; p.u = old.u; p.y = old.y; }
      scrapList.push(p);
    };
    for (const it of items) {
      const sd = it.seed * 1000;
      if (it.type === 'stream') {
        const len = (it.center.length - 1) * STEP;
        for (let j = 0; j < SCRAPS_PER_STREAM; j++) {
          const s = hash(sd + j * 3.3);
          push({ kind: 'stream', j, it, x: hash(s * 9) * len, len, seed: s, leaf: hash(s * 5) < 0.7, speed: it.air * (0.65 + 0.4 * hash(s * 11)) });
        }
      } else if (it.type === 'cross') {
        for (let j = 0; j < SCRAPS_PER_CROSS; j++) {
          const s = hash(sd + j * 2.1);
          push({ kind: 'cross', j, it, u: hash(s * 9), seed: s, leaf: hash(s * 5) < 0.5,
            speed: (2 + 1.5 * hash(s * 11)) * it.k / Math.max(4, it.ax.along * 2.2) });
        }
      } else if (it.type === 'thermal') {
        // the odd paper scrap (or leaf) lifted round and round
        const s = hash(sd + 0.7);
        if (s < 0.75) push({ kind: 'thermal', j: 0, it, y: hash(s * 9) * it.h, seed: s, leaf: s < 0.25, speed: THERMAL_LIFT * it.k * 0.6 });
      } else if (it.type === 'downdraft') {
        for (let j = 0; j < LEAVES_PER_DOWNDRAFT; j++) {
          const s = hash(sd + j * 1.9);
          push({ kind: 'down', j, it, y: hash(s * 9), seed: s, leaf: true, speed: 0.7 + 0.5 * hash(s * 13) });
        }
      }
    }
    scraps.mesh.count = scrapList.length;
    lastTintProgress = -1;

    // ---- flags: two per cross source, on the walls either side of the gap, poles leaning into the gap
    let fi = 0;
    for (const it of items) {
      if (it.type !== 'cross') continue;
      const { w, ax } = it;
      for (const side of [-1, 1]) {
        if (fi >= MAX_FLAGS) break;
        const seed = hash(w.center.z * 0.21 + side * 5.5 + w.center.x);
        const hy = w.center.y + (side < 0 ? 0.25 : -0.15) * w.halfSize.y;
        const wall = tmpA.copy(w.center).addScaledVector(ax.p, side * ax.acrossExt * 0.95).setY(hy);
        wall.addScaledVector(ax.d, -ax.along * 0.4); // upwind end of the gap, so the flags fly across it
        const ground = world?.groundHeight ? world.groundHeight(wall.x, wall.z) : 0;
        if (wall.y < ground + 2) wall.y = ground + 2;
        const poleDir = tmpB.copy(ax.p).multiplyScalar(-side).add(new THREE.Vector3(0, 0.55, 0)).normalize();
        const poleLen = 2.4;
        q.setFromUnitVectors(UP, poleDir);
        m4.compose(wall, q, sc.set(1, poleLen, 1));
        flags.poles.setMatrixAt(fi, m4);
        const tip = wall.clone().addScaledVector(poleDir, poleLen);
        const xAxis = ax.d.clone(), yAxis = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis);
        m4.makeBasis(xAxis, yAxis, zAxis).setPosition(tip);
        flags.mesh.setMatrixAt(fi, m4);
        flags.aSeed.array[fi] = seed;
        flags.aHue.array[fi] = hash(seed * 13);
        fi++;
      }
    }
    flags.mesh.count = fi;
    flags.poles.count = fi;
    flags.mesh.instanceMatrix.needsUpdate = true;
    flags.poles.instanceMatrix.needsUpdate = true;
    flags.aSeed.needsUpdate = flags.aHue.needsUpdate = true;
  }

  // Builds new source visuals within BUILD_MS per frame; the previous geometry stays
  // on screen until the whole new set is ready, then one cheap concatenation swaps it.
  let pending = false;
  function refresh(list, world) {
    const keys = [];
    for (const w of list) {
      if (!w) continue;
      const k = keyOf(w);
      if (k) keys.push([k, w]);
    }
    const sk = keys.map((x) => x[0]).join('|');
    if (sk === setKey && !pending) return;
    const t0 = performance.now();
    let missing = 0;
    for (const [k, w] of keys) {
      if (cache.has(k)) continue;
      if (performance.now() - t0 > BUILD_MS) { missing++; continue; }
      let it = null;
      try { it = build(w, k); } catch { it = null; }
      cache.set(k, it); // null = unbuildable; never retried
    }
    setKey = sk;
    pending = missing > 0;
    if (pending) return;
    const used = new Set();
    const items = [];
    for (const [k] of keys) {
      used.add(k);
      const it = cache.get(k);
      if (it) items.push(it);
    }
    for (const k of cache.keys()) if (!used.has(k)) cache.delete(k);
    rebuild(items, world);
  }

  function tint(palette) {
    const leafA = new THREE.Color().copy(palette.sunColor).lerp(palette.hemiGround, 0.35);
    const leafB = new THREE.Color().copy(palette.sunColor).lerp(palette.skyHorizon ?? palette.sunColor, 0.5).multiplyScalar(0.85);
    const paper = new THREE.Color(1, 1, 1).lerp(palette.windRibbon, 0.4);
    const c = new THREE.Color();
    scrapList.forEach((p, i) => {
      if (p.leaf) c.copy(leafA).lerp(leafB, hash(p.seed * 19));
      else c.copy(paper).multiplyScalar(0.9 + 0.1 * hash(p.seed * 23));
      scraps.mesh.instanceColor.setXYZ(i, c.r, c.g, c.b);
    });
    scraps.mesh.instanceColor.needsUpdate = true;
  }

  function streamAt(it, x, out) {
    const n = it.center.length;
    const f = Math.min(n - 1.001, Math.max(0, x / STEP));
    const i = Math.floor(f), t = f - i;
    return out.copy(it.center[i]).lerp(it.center[Math.min(n - 1, i + 1)], t);
  }

  return {
    update(dt, palette, sources, world, ctx) {
      time += dt || 0;
      const list = Array.isArray(sources) ? sources : [];
      // the content key is only rebuilt when the list looks different (new array or new
      // length) or every 0.25 s, not every frame: tiles stream in slowly
      keyAge += dt || 0;
      if (pending || list !== lastList || list.length !== lastLen || keyAge > 0.25) {
        lastList = list; lastLen = list.length; keyAge = 0;
        refresh(list, world);
      }

      const U = lines.mat.uniforms;
      if (ctx?.plane) U.uPlane.value.copy(ctx.plane); else U.uPlane.value.set(0, -1e4, 0);
      U.uRide.value += ((ctx?.alive ? ctx.ride ?? 0 : 0) - U.uRide.value) * (1 - Math.exp(-(dt || 0) / 0.5));
      glints.mat.uniforms.uPlane.value.copy(U.uPlane.value);
      glints.mat.uniforms.uRide.value = U.uRide.value;

      if (palette) {
        const fog = palette.fogDensity ?? 0.0035;
        for (const m of fogMats) m.uniforms.uFog.value = fog;
        const night = palette.windowGlow ?? 0;
        const K = U.uKind.value;
        K[0].copy(palette.windRibbon).lerp(palette.sunColor, 0.18);                       // street air
        K[1].copy(palette.windRibbon).lerp(palette.skyHorizon ?? palette.windRibbon, 0.35); // crosswinds
        K[2].copy(palette.sunColor).lerp(palette.windRibbon, 0.45);                       // warm thermals
        K[3].copy(palette.skyTop).lerp(palette.windRibbon, 0.55);                          // cool sinking air
        U.uOpacity.value = 1.1 + 0.35 * night; // the air glows a little more as the sky darkens
        const fade = thermalFade((palette.progress ?? 0) * HER_DISTANCE);
        U.uThermal.value = fade;
        motes.mat.uniforms.uThermal.value = fade;
        motes.mat.uniforms.uColor.value.copy(palette.sunColor).lerp(palette.windRibbon, 0.35);
        glints.mat.uniforms.uColor.value.copy(palette.windRibbon).lerp(palette.sunColor, 0.1);
        flags.mat.uniforms.uA.value.copy(palette.sunColor);
        flags.mat.uniforms.uB.value.copy(palette.skyTop);
        flags.mat.uniforms.uC.value.copy(palette.skyHorizon ?? palette.windRibbon);
        flags.mat.uniforms.uLight.value.copy(palette.hemiSky).multiplyScalar(0.55 + 0.45 * (palette.hemiIntensity ?? 0.8));
        flags.poleMat.color.copy(palette.hemiGround).lerp(palette.hemiSky, 0.3);
        if (Math.abs((palette.progress ?? 0) - lastTintProgress) > 0.004) {
          lastTintProgress = palette.progress ?? 0;
          tint(palette);
        }
      }
      for (const m of timeMats) m.uniforms.uTime.value = time;
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      motes.mat.uniforms.uScale.value = 300 * dpr;
      glints.mat.uniforms.uScale.value = 300 * dpr;

      // scraps: leaves and paper in the air
      for (let i = 0; i < scrapList.length; i++) {
        const p = scrapList[i];
        const it = p.it;
        let scale = 1, edge = 1;
        if (p.kind === 'stream') {
          breezeAt(it.center[0].x, it.center[0].z, time, breeze);
          p.x += p.speed * (1 + 0.5 * breeze.gust) * dt;
          if (p.x > p.len) p.x -= p.len;
          streamAt(it, p.x, v3);
          edge = Math.min(1, p.x / 4, (p.len - p.x) / 4);
          const a = p.seed * 40 + time * (0.8 + p.seed);
          const r = it.r * 0.5 * (0.4 + 0.6 * hash(p.seed * 29));
          v3.x += Math.cos(a) * r; v3.y += Math.sin(a * 1.3) * r * 0.5; v3.z += Math.sin(a) * r;
          e.set(time * (2 + p.seed * 3) + p.seed * 9, time * (1.3 + p.seed) + p.seed * 4, time * (2.6 - p.seed) + p.seed);
        } else if (p.kind === 'cross') {
          p.u += p.speed * dt;
          if (p.u > 1) p.u -= 1;
          crossPoint(it.w, it.ax, p.u, p.seed + 0.37, v3);
          edge = Math.min(1, p.u / 0.06, (1 - p.u) / 0.06);
          const a = p.seed * 40 + time * (0.8 + p.seed);
          v3.x += Math.cos(a) * 1.2; v3.y += Math.sin(a * 1.3) * 0.7; v3.z += Math.sin(a) * 1.2;
          e.set(time * (2 + p.seed * 3) + p.seed * 9, time * (1.3 + p.seed) + p.seed * 4, time * (2.6 - p.seed) + p.seed);
        } else if (p.kind === 'thermal') {
          p.y += p.speed * dt;
          if (p.y > it.h * 0.85) p.y -= it.h * 0.85;
          const f = p.y / it.h;
          const ang = p.seed * 20 + time * 0.9;
          const r = it.R * (0.25 + 0.45 * f);
          v3.set(it.w.center.x + Math.cos(ang) * r, it.base + p.y, it.w.center.z + Math.sin(ang) * r);
          edge = Math.min(1, f / 0.08, (0.85 - f) / 0.1);
          e.set(time * 1.7 + p.seed * 9, -ang, Math.sin(time * 2.1 + p.seed) * 0.8);
          scale = p.leaf ? 1 : 1.5;
        } else { // falling leaves: rock and drift down slowly
          p.y += (p.speed / Math.max(4, it.h)) * dt;
          if (p.y > 1) p.y -= 1;
          const ang = p.seed * 17;
          const r = it.R * 0.75 * Math.sqrt(hash(p.seed * 7));
          const rock = Math.sin(time * (1.4 + p.seed) + p.seed * 9);
          v3.set(
            it.w.center.x + Math.cos(ang) * r + rock * 0.9 * Math.cos(ang + 1.6),
            it.top - p.y * (it.h - 2) - Math.abs(rock) * 0.25,
            it.w.center.z + Math.sin(ang) * r + rock * 0.9 * Math.sin(ang + 1.6),
          );
          edge = Math.min(1, p.y / 0.08, (1 - p.y) / 0.08);
          e.set(rock * 0.7, ang + time * 0.3, rock * 0.5);
          scale = 1.7; // big enough to read from up the street
        }
        q.setFromEuler(e);
        const s = (p.leaf ? 1 : 1.25) * scale * Math.max(0, edge);
        m4.compose(v3, q, sc.set(s, s, s * (p.leaf ? 1 : 0.8)));
        scraps.mesh.setMatrixAt(i, m4);
      }
      if (scrapList.length) scraps.mesh.instanceMatrix.needsUpdate = true;
    },

    dispose() {
      for (const o of [lines.mesh, motes.points, glints.points, scraps.mesh, flags.mesh, flags.poles]) {
        scene.remove(o);
        o.geometry?.dispose();
        o.material?.dispose();
      }
      cache.clear();
    },
  };
}
