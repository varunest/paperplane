// Readable air, without drawing it: no lines, no ribbons. What you see is what real air
// carries at golden hour, moving the way the wind of the game moves:
//   motes   pollen, dust, fluff and dandelion seeds, thousands of them, riding soft braids
//           along each stream, spiralling up each thermal. They light up between us and the
//           low sun, dim in the shade of a house, and blur into soft discs near the lens.
//   mist    wide, faint, noise-textured puffs of haze drifting along the same braids.
//   leaves  autumn leaves and the odd scrap of paper that flutter, glide and tumble.
//   flags   pennants on the walls beside a crosswind.
//   stream    -> all of it runs down the street at the air's own speed, round its corners
//   thermal   -> (also legacy 'updraft') a warm, slow, widening spiral
//   cross     -> low quick sweeps through the gap
//   downdraft -> leaves rocking down through faint cool mist
// A gust of the shared breeze travels down the street as a wave of more, brighter, quicker
// matter; the street you ride (ctx.ride) and the thermal that lifts you (ctx.lift) come
// alive around the plane.
//
// Everything moves on the GPU: a particle is four fixed random numbers and the index of
// its source's record in one small float texture (layout in shaders/air.js), so nothing is
// rebuilt or uploaded per frame, and a source keeps its particles exactly where they were
// when others stream in. Per source the data is built once (cached by content, time-sliced)
// and copied into shared buffers when the set of sources changes.
// Draw calls: 5 (motes, mist, leaves, flags, flag poles).
//
//   createWindVisuals(scene) => { update(dt, palette, sources, world, ctx?), dispose() }
//   ctx: { plane: Vector3|null, ride: 0..1, level: 0..1, lift: 0..1, alive }
import * as THREE from 'three';
import { pathFrame } from '../core/path.js';
import { HER_DISTANCE } from '../core/config.js';
import { noiseTexture } from '../core/noiseTex.js';
import { fogUniforms, atmoEco } from '../atmosphere/fog.js';
import {
  DEFAULT_UPDRAFT_HEIGHT, STREAM_PUSH, CROSS_PUSH, THERMAL_LIFT, VENTURI, VENTURI_NARROW,
  DOWNDRAFT_SINK, thermalFade,
} from './wind.js';
import { HEAD_TEXELS, PATH_W, STEP, moteVertex, moteFragment, wispVertex, wispFragment } from './shaders/air.js';
import { FLAG_L, FLAG_H, patchLeaves, patchFlags } from './shaders/sheets.js';

const KIND = { stream: 0, cross: 1, thermal: 2, downdraft: 3 };
// how much matter each kind of air carries: a number per source, or per metre of street
const MOTES = { stream: 7.0, cross: 300, thermal: 210, downdraft: 80 };
const WISPS = { stream: 0.85, cross: 12, thermal: 12, downdraft: 6 };
const LEAVES = { stream: 0.85, cross: 20, thermal: 18, downdraft: 26 };
const MAX_FLAGS = 48;
const AIRY = [1, 0.7, 0.5];       // share of motes and mist at quality 2, 1, 0
const SEEN = 310;                // m: the shaders draw nothing farther than 285 m from the eye
const BUILD_MS = 1.5;            // per-frame budget for building new source visuals (time-sliced)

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

// ----------------------------------------------------------------- source records
// One record per source: HEAD_TEXELS header texels, then (streams) the centreline.
function record(w, type, seed) {
  const k = num(w.strength, 1);
  if (type === 'stream') {
    const sq = Math.min(1, Math.max(0, num(w.squeeze, 0)));
    const r = num(w.radius, 8) * (1 - VENTURI_NARROW * sq);
    const raw = Array.isArray(w.points)
      ? w.points.map((p) => ({ x: p.x, y: num(p.y, num(w.height, 15)), z: p.z }))
      : legacyCenterline(w);
    if (raw.length < 2) return null;
    const line = smoothPolyline(raw, Math.max(10, r * 2.2));
    const n = line.length;
    if (n < 2) return null;
    const length = (n - 2) * STEP + line[n - 1].distanceTo(line[n - 2]);
    const data = new Float32Array((HEAD_TEXELS + n) * 4);
    data.set([KIND.stream, n, r, STREAM_PUSH * k * (1 + VENTURI * sq), length, 0, 0, seed, k], 0);
    line.forEach((p, i) => data.set([p.x, p.y, p.z, 0], (HEAD_TEXELS + i) * 4));
    return { data, size: length };
  }
  const data = new Float32Array(HEAD_TEXELS * 4);
  if (type === 'cross') {
    const d = new THREE.Vector3(w.dir?.x ?? 1, 0, w.dir?.z ?? 0);
    if (d.lengthSq() < 1e-6) d.set(1, 0, 0);
    d.normalize();
    const hs = w.halfSize;
    const along = Math.abs(d.x) * hs.x + Math.abs(d.z) * hs.z;
    const across = Math.abs(d.z) * hs.x + Math.abs(d.x) * hs.z;
    data.set([KIND.cross, 0, across, CROSS_PUSH * k * 1.6, w.center.x, w.center.y, w.center.z, seed, d.x, d.z, along, across, hs.y], 0);
    return { data, size: 1, d, along, across };
  }
  const base = num(w.center.y, 0);
  const R = num(w.radius, 0) > 0 ? w.radius : (type === 'thermal' ? 6 : 10);
  if (type === 'thermal') {
    const h = Math.max(4, num(w.top, base + DEFAULT_UPDRAFT_HEIGHT) - base);
    data.set([KIND.thermal, 0, R, THERMAL_LIFT * Math.min(k, 1.6) * 0.55, w.center.x, base, w.center.z, seed, h, k], 0);
    return { data, size: Math.min(1.4, Math.max(0.6, h / 42)) };
  }
  const top = num(w.top, base + 40), h = Math.max(6, top - base - 1);
  data.set([KIND.downdraft, 0, R, DOWNDRAFT_SINK * k * 1.1, w.center.x, top, w.center.z, seed, h, k], 0);
  return { data, size: 1 };
}

/** n particles of a source: four fixed random numbers each (seeded by its content). */
function sprinkle(n, seed) {
  const out = new Float32Array(n * 4);
  for (let i = 0; i < out.length; i++) out[i] = hash(seed * 977 + i * 1.618);
  return out;
}

// Leaf colours, linear albedo: what falls in a city street in October, and some paper.
const LEAF_TINTS = [
  [0.46, 0.27, 0.05], [0.55, 0.36, 0.08], [0.4, 0.17, 0.04], [0.33, 0.1, 0.035], [0.22, 0.12, 0.05],
  [0.17, 0.2, 0.05], [0.24, 0.27, 0.07], [0.3, 0.17, 0.07],
];
function leafTints(rnd, paperShare) {
  const n = rnd.length / 4, out = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const a = hash(rnd[i * 4] * 311), b = hash(rnd[i * 4 + 1] * 173);
    const paper = b < paperShare;
    const t = paper ? [0.74, 0.7, 0.62] : LEAF_TINTS[Math.floor(a * LEAF_TINTS.length) % LEAF_TINTS.length];
    const v = 0.8 + 0.4 * hash(a * 57);
    out.set([t[0] * (paper ? 1 : v), t[1] * (paper ? 1 : v), t[2] * (paper ? 1 : v), paper ? 1 : 0], i * 4);
  }
  return out;
}

// ----------------------------------------------------------------- shared instance buffers
/** Instanced geometry whose particles are { aHead, aRnd, (aTint) }; grows when needed, never per frame. */
function makeSwarm(base, withTint) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  geo.instanceCount = 0;
  let cap = 0;
  const alloc = (n) => {
    if (n <= cap) return;
    if (cap) geo.dispose(); // frees the outgrown GPU buffers; three uploads the new ones
    cap = Math.ceil(n * 1.3);
    geo.setAttribute('aHead', new THREE.InstancedBufferAttribute(new Float32Array(cap), 1));
    geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
    if (withTint) geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4));
  };
  alloc(64);
  return {
    geo,
    /** share: how many of each source's particles (they are in random order: fewer is just thinner). */
    fill(items, field, share = 1) {
      const some = (it) => Math.max(1, Math.round((it[field].length / 4) * share));
      let n = 0;
      for (const it of items) n += some(it);
      alloc(n);
      const { aHead, aRnd, aTint } = geo.attributes;
      let i = 0;
      for (const it of items) {
        const m = some(it);
        aRnd.array.set(share < 1 ? it[field].subarray(0, m * 4) : it[field], i * 4);
        aHead.array.fill(it.head, i, i + m);
        if (aTint) aTint.array.set(share < 1 ? it.tints.subarray(0, m * 4) : it.tints, i * 4);
        i += m;
      }
      aHead.needsUpdate = aRnd.needsUpdate = true;
      if (aTint) aTint.needsUpdate = true;
      geo.instanceCount = n;
    },
  };
}

/** A flat grid with position = (u -1..1, v 0..1, 0): the shaders bend it. */
function sheetGrid(nu, nv) {
  const pos = [], idx = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) pos.push(-1 + (2 * i) / nu, j / nv, 0);
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i, b = a + nu + 1;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  return g;
}

function makePathTexture(rows) {
  const t = new THREE.DataTexture(new Float32Array(PATH_W * rows * 4), PATH_W, rows, THREE.RGBAFormat, THREE.FloatType);
  t.name = 'wind-paths'; // nearest, no mipmaps: it is a table, read with texelFetch
  return t;
}

// ----------------------------------------------------------------- main
export function createWindVisuals(scene) {
  const air = { // shared by every material here
    uPath: { value: makePathTexture(4) }, uTime: { value: 0 },
  };
  const uniforms = {
    ...air,
    uNoise: { value: noiseTexture() }, uFog: { value: 0.002 },
    fogHeight: fogUniforms.fogHeight, fogSunDir: fogUniforms.fogSunDir,
    uSunCol: { value: new THREE.Color() }, uSkyCol: { value: new THREE.Color() }, uLampCol: { value: new THREE.Color() },
    uShadow: { value: null }, uShadowM: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 },
    uPx: { value: 600 }, uMist: { value: new THREE.Vector2(0.36, 0.8) },
    uPlane: { value: new THREE.Vector3(0, -1e4, 0) }, uRide: { value: 0 }, uLift: { value: 0 }, uThermal: { value: 1 },
  };
  // premultiplied: matter both covers a little of what is behind it and adds its own light
  const matter = (name, vertexShader, fragmentShader) => new THREE.ShaderMaterial({
    name, uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  });

  const quad = new THREE.PlaneGeometry(2, 2);
  // a puff has faded to nothing at 0.88 of its radius: an octagon round that covers a
  // third less of the screen than a square, and mist is the frame's largest overdraw
  const puff = new THREE.CircleGeometry(0.88 / Math.cos(Math.PI / 8), 8, Math.PI / 8);
  const motes = makeSwarm(quad), wisps = makeSwarm(puff), leaves = makeSwarm(sheetGrid(2, 6), true);
  const add = (geo, mat, name, order) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name; m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false;
    scene.add(m);
    return m;
  };
  const wispMesh = add(wisps.geo, matter('wind-mist', wispVertex, wispFragment), 'wind-mist', 2);
  const moteMesh = add(motes.geo, matter('wind-motes', moteVertex, moteFragment), 'wind-motes', 3);
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, side: THREE.DoubleSide });
  patchLeaves(leafMat, air);
  const leafMesh = add(leaves.geo, leafMat, 'wind-leaves', 0);
  leafMesh.receiveShadow = true;

  let sun = null;
  const size = new THREE.Vector2();
  wispMesh.onBeforeRender = moteMesh.onBeforeRender = (renderer, root, camera) => {
    renderer.getDrawingBufferSize(size);
    uniforms.uPx.value = Math.max(1, size.y) * camera.projectionMatrix.elements[5];
    sun ??= root.getObjectByName?.('atmosphere-sun') ?? null;
    const depth = sun?.castShadow && renderer.shadowMap.enabled ? sun.shadow.map?.depthTexture : null;
    uniforms.uShadowOn.value = depth?.compareFunction ? 1 : 0;
    uniforms.uShadow.value = depth?.compareFunction ? depth : null;
    if (depth) uniforms.uShadowM.value.copy(sun.shadow.matrix);
  };

  // ---- flags
  const flagGeo = new THREE.PlaneGeometry(FLAG_L, FLAG_H, 22, 6);
  flagGeo.translate(FLAG_L / 2, -FLAG_H / 2, 0); // hoist at x = 0, top edge at y = 0
  const aFlag = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FLAGS * 2), 2);
  flagGeo.setAttribute('aFlag', aFlag);
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, side: THREE.DoubleSide });
  patchFlags(flagMat, { uTime: air.uTime });
  const flags = new THREE.InstancedMesh(flagGeo, flagMat, MAX_FLAGS);
  const poleGeo = new THREE.CylinderGeometry(0.022, 0.034, 1, 8, 1);
  poleGeo.translate(0, 0.5, 0);
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x8d8478, roughness: 0.45, metalness: 0.7 }), MAX_FLAGS);
  for (const [m, name] of [[flags, 'wind-flags'], [poles, 'wind-flag-poles']]) {
    m.name = name; m.count = 0; m.frustumCulled = false; m.receiveShadow = true;
    scene.add(m);
  }

  const cache = new Map(); // content key -> built source
  let setKey = null;
  let lastList = null, lastLen = -1, keyAge = 0;
  let time = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(1, 1, 1);
  const UP = new THREE.Vector3(0, 1, 0);

  function build(w, key) {
    const type = typeOf(w) in KIND ? typeOf(w) : null;
    if (!type) return null;
    const seed = hash(key.length * 0.137 + [...key].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 100003, 7) * 0.0137);
    const rec = record(w, type, seed);
    if (!rec || !rec.data.every(Number.isFinite)) return null;
    const rnd = (table, salt) => sprinkle(Math.max(1, Math.round(table[type] * rec.size)), seed + salt);
    const lf = rnd(LEAVES, 0.61);
    return {
      ...rec, type, w, key, seed, head: 0,
      motes: rnd(MOTES, 0), wisps: rnd(WISPS, 0.37), leaves: lf,
      tints: leafTints(lf, type === 'cross' ? 0.3 : type === 'downdraft' ? 0 : 0.14),
    };
  }

  // Only the sources in sight are handed to the GPU: every particle of the others would be
  // worked out just to be thrown away. Looked at again every 12 m of flight.
  let all = [], inSight = '', thinned = 0;
  const lookedFrom = new THREE.Vector3(1e9, 0, 0);
  const reach = (it, x, z) => {
    const { w } = it;
    if (it.type !== 'stream') return Math.hypot(w.center.x - x, w.center.z - z) - Math.max(it.along ?? 0, it.across ?? 0);
    let d = Infinity;
    for (let i = HEAD_TEXELS * 4; i < it.data.length; i += 4) d = Math.min(d, Math.hypot(it.data[i] - x, it.data[i + 2] - z));
    return d;
  };
  function fillSwarms(at, force) {
    const eco = atmoEco.value.x; // slow devices get thinner air
    if (!force && eco === thinned && (!at || at.distanceToSquared(lookedFrom) < 144)) return;
    if (at) lookedFrom.copy(at); else lookedFrom.set(1e9, 0, 0);
    const seen = at ? all.filter((it) => reach(it, at.x, at.z) < SEEN) : all;
    const key = eco + ':' + seen.map((it) => it.head).join();
    thinned = eco;
    if (!force && key === inSight) return;
    inSight = key;
    motes.fill(seen, 'motes', AIRY[eco]);
    wisps.fill(seen, 'wisps', AIRY[eco]);
    leaves.fill(seen, 'leaves');
  }

  function rebuild(items, world) {
    let texels = 0;
    for (const it of items) { it.head = texels; texels += it.data.length / 4; }
    const rows = Math.max(4, Math.ceil(texels / PATH_W));
    if (rows > air.uPath.value.image.height) {
      air.uPath.value.dispose();
      air.uPath.value = uniforms.uPath.value = makePathTexture(rows + 2);
    }
    const tex = air.uPath.value;
    for (const it of items) tex.image.data.set(it.data, it.head * 4);
    tex.needsUpdate = true;
    all = items;
    fillSwarms(eye, true);
    hangFlags(items, world);
  }

  // Two pennants per crosswind, on the house corners either side at the upwind end of the
  // gap, so they fly across it. Where no wall stands (a park, a plaza) there is no flag.
  function hangFlags(items, world) {
    let n = 0;
    const p = new THREE.Vector3(), out = new THREE.Vector3(), at = new THREE.Vector3(), pole = new THREE.Vector3(), z = new THREE.Vector3();
    for (const it of items) {
      if (it.type !== 'cross') continue;
      const { w, d, along, across } = it;
      p.set(-d.z, 0, d.x);
      for (const side of [-1, 1]) {
        if (n >= MAX_FLAGS) break;
        const h = w.center.y + (side < 0 ? 0.1 : -0.25) * w.halfSize.y;
        out.copy(p).multiplyScalar(side);
        let wall = world?.surfaceAt ? -1 : across + 1;
        for (let a = across; wall < 0 && a < across + 7; a += 0.4) {
          at.copy(w.center).addScaledVector(d, -along * 0.68).addScaledVector(out, a).setY(h);
          if (world.surfaceAt(at) === 'balcony') wall = a + 1.5; // "beside a wall": within 1.6 m of it
        }
        if (wall < 0) continue;
        at.copy(w.center).addScaledVector(d, -along * 0.68).addScaledVector(out, wall).setY(h);
        pole.copy(out).multiplyScalar(-1).addScaledVector(UP, 0.75).normalize();
        const len = 3.4;
        m4.compose(at, q.setFromUnitVectors(UP, pole), sc.set(1, len, 1));
        poles.setMatrixAt(n, m4);
        at.addScaledVector(pole, len - 0.06);
        m4.makeBasis(d, pole, z.crossVectors(d, pole)).setPosition(at); // hoisted along the pole, flying downwind
        flags.setMatrixAt(n, m4);
        const seed = hash(w.center.z * 0.21 + side * 5.5 + w.center.x);
        aFlag.setXY(n, seed, hash(seed * 13));
        n++;
      }
    }
    flags.count = poles.count = n;
    flags.instanceMatrix.needsUpdate = poles.instanceMatrix.needsUpdate = aFlag.needsUpdate = true;
  }

  // Builds new source visuals within BUILD_MS per frame; the previous set stays on
  // screen until the whole new one is ready, then one cheap copy swaps it.
  let pending = false;
  let eye = null; // where the plane is, once it flies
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

  const white = new THREE.Color(1, 1, 1);
  return {
    update(dt, palette, sources, world, ctx) {
      time += dt || 0;
      const list = Array.isArray(sources) ? sources : [];
      eye = ctx?.plane ?? null;
      // the content key is only rebuilt when the list looks different (new array or new
      // length) or every 0.25 s, not every frame: tiles stream in slowly
      keyAge += dt || 0;
      if (pending || list !== lastList || list.length !== lastLen || keyAge > 0.25) {
        lastList = list; lastLen = list.length; keyAge = 0;
        refresh(list, world);
        fillSwarms(eye, false);
      }

      const U = uniforms;
      air.uTime.value = time;
      if (ctx?.plane) U.uPlane.value.copy(ctx.plane); else U.uPlane.value.set(0, -1e4, 0);
      const ease = 1 - Math.exp(-(dt || 0) / 0.5);
      U.uRide.value += ((ctx?.alive ? ctx.ride ?? 0 : 0) - U.uRide.value) * ease;
      U.uLift.value += ((ctx?.alive ? ctx.lift ?? 0 : 0) - U.uLift.value) * ease;

      if (palette) {
        const dusk = palette.windowGlow ?? 0;
        U.uFog.value = palette.fogDensity ?? 0.002;
        U.uThermal.value = thermalFade((palette.progress ?? 0) * HER_DISTANCE);
        // sunlight and skylight as the matter scatters them (radiance, before tone mapping)
        U.uSunCol.value.copy(palette.sunColor).lerp(palette.windRibbon, 0.2).multiplyScalar((palette.sunIntensity ?? 3) / Math.PI);
        U.uSkyCol.value.copy(palette.windRibbon).lerp(palette.skyHorizon ?? white, 0.45).multiplyScalar(0.3 + 0.6 * dusk);
        U.uLampCol.value.copy(palette.herGlow ?? palette.sunColor).multiplyScalar(1.6 * (palette.streetLights ?? 0));
        // as the city darkens a little mist goes a long way, and rising air must not look like smoke
        U.uMist.value.set(0.16 - 0.07 * dusk, 0.27 - 0.18 * dusk);
      }
    },

    dispose() {
      for (const o of [wispMesh, moteMesh, leafMesh, flags, poles]) {
        scene.remove(o);
        o.geometry.dispose();
        o.material.dispose();
        o.dispose?.();
      }
      quad.dispose();
      puff.dispose();
      air.uPath.value.dispose();
      cache.clear();
    },
  };
}
