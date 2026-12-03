// The folded-paper plane: a classic dart with real crease geometry (keel, two-layer
// wings with an inner fold, slight dihedral and upturned wingtips), two-tone faces
// (top paper warm, underside cool and shaded) and crisp crease lines.
//
// Detail (all procedural):
//  - every face is subdivided (3x3) so the paper can ripple and crumple;
//  - a paper grain bump map and fibres, ghost creases from earlier folds, and the
//    letter itself: faint bleed-through on the outside, the handwritten lines on
//    the inside of the wings (the underside, mirrored so it reads from below);
//  - a thin folded edge (the layered leading edges and the trailing edge);
//  - a cheap "subsurface" warmth: when the sun is behind the paper (from the
//    camera's view) it glows with the palette's sun colour and the ink shows through;
//  - a wing flutter: the wingtips flap and a small ripple runs along the trailing
//    edges, growing with speed and wind;
//  - crumple(k): the landed letter, creased and slumped (story's vignettes).
//
//   createPlaneMesh() => { group, update(dt, palette, {speed, bank, windLevel}), tick, setCrumple, reset }
//     group.userData.paper = { tick(dt, palette, opts), setCrumple(k), reset() } for whoever owns the plane
//   createTrail(scene) => { update(dt, palette, wingtipL, wingtipR, strength), reset() }
// Draw calls: plane 2 (paper + creases), trail 1.
import * as THREE from 'three';
import { sunDirection } from '../core/palette.js';


// Key points (local: forward -Z, up +Y, right +X), authored at unit scale (tail edge
// z = +0.4, nose z = -0.65) and scaled by SCALE so the plane reads at chase distance.
const SCALE = 1.4;
const NZ = -0.65 * SCALE, TZ = 0.4 * SCALE;
const TZ0 = 0.4;
const P0 = {
  nose: [0, 0, -0.65],
  tail: [0, 0, TZ0],                 // spine (top of keel) at the tail
  // the keel: two layers of paper splayed into a narrow V under the spine, deep
  // enough (and open enough) to read as a fold below from the chase camera
  keelTailL: [-0.04, -0.2, TZ0 - 0.03],
  keelTailR: [0.04, -0.2, TZ0 - 0.03],
  keelMidL: [-0.022, -0.14, -0.1],    // slight belly below the nose→keelTail line
  keelMidR: [0.022, -0.14, -0.1],
  foldL: [-0.14, 0.05, TZ0],         // inner fold line: the inner panels rise from the spine in a V
  foldR: [0.14, 0.05, TZ0],
  tipL: [-0.46, 0.15, TZ0 - 0.02],   // wingtip trailing corner (clear dihedral, tips up)
  tipR: [0.46, 0.15, TZ0 - 0.02],
  wingletL: [-0.485, 0.23, TZ0 - 0.05], // upturned winglet corner
  wingletR: [0.485, 0.23, TZ0 - 0.05],
  tipFrontL: [-0.43, 0.14, TZ0 - 0.24],
  tipFrontR: [0.43, 0.14, TZ0 - 0.24],
};
const P = Object.fromEntries(Object.entries(P0).map(([k, v]) => [k, v.map((c) => c * SCALE)]));
const NAMES = Object.keys(P);
const NI = Object.fromEntries(NAMES.map((n, i) => [n, i]));

// Faces as triangles of named points. Each is emitted twice (top and underside).
// [a, b, c, shadeTop, shadeBottom] — shade is a per-face multiplier for the two-tone look.
const FACES = [
  // left wing: inner panel (spine to fold, brightest), outer panel (fold to tip,
  // a step darker so the crease reads), leading panel, winglet (darkest)
  ['nose', 'foldL', 'tail', 1.0, 0.8],
  ['nose', 'tipL', 'foldL', 0.86, 0.74],
  ['nose', 'tipFrontL', 'tipL', 0.93, 0.72],
  ['tipFrontL', 'wingletL', 'tipL', 0.78, 0.68],
  // right wing
  ['nose', 'tail', 'foldR', 1.0, 0.8],
  ['nose', 'foldR', 'tipR', 0.86, 0.74],
  ['nose', 'tipR', 'tipFrontR', 0.93, 0.72],
  ['tipFrontR', 'tipR', 'wingletR', 0.78, 0.68],
  // keel: two layers of paper hanging under the spine, in the wings' shadow
  ['nose', 'keelTailL', 'tail', 0.66, 0.6],
  ['nose', 'keelMidL', 'keelTailL', 0.66, 0.6],
  ['nose', 'tail', 'keelTailR', 0.66, 0.6],
  ['nose', 'keelTailR', 'keelMidR', 0.66, 0.6],
];

const CREASES = [
  ['nose', 'tail'], ['nose', 'foldL'], ['nose', 'foldR'], ['nose', 'tipFrontL'], ['nose', 'tipFrontR'],
  ['tipFrontL', 'tipL'], ['tipFrontR', 'tipR'], ['nose', 'keelTailL'], ['nose', 'keelTailR'],
];

// Outer paper edges that get a thin folded thickness (layered leading edges, trailing edge).
const EDGES = [
  ['nose', 'tipFrontL', 1.6], ['tipFrontL', 'wingletL', 1.0], ['wingletL', 'tipL', 0.8], ['tipL', 'foldL', 0.8], ['foldL', 'tail', 1.1],
  ['nose', 'tipFrontR', 1.6], ['tipFrontR', 'wingletR', 1.0], ['wingletR', 'tipR', 0.8], ['tipR', 'foldR', 0.8], ['foldR', 'tail', 1.1],
  ['keelMidL', 'keelTailL', 0.8], ['keelMidR', 'keelTailR', 0.8],
];
const EDGE_T = 0.0075 * SCALE;  // a few layers of paper (thicker on the leading edges)

// Flutter weights: how much each point moves with the paper flutter.
const FLUTTER = { tipL: 1, tipR: 1, wingletL: 1.3, wingletR: 1.3, tipFrontL: 0.6, tipFrontR: 0.6, foldL: 0.25, foldR: 0.25, keelTailL: 0.3, keelTailR: 0.3 };
// Crumple: how the named points slump (unit space, scaled by k * SCALE).
const SLUMP = {
  tipL: [0.08, -0.16, 0.02], tipR: [-0.06, -0.12, 0.03],
  wingletL: [0.1, -0.24, 0.04], wingletR: [-0.09, -0.2, 0.02],
  tipFrontL: [0.05, -0.08, 0.03], tipFrontR: [-0.04, -0.1, 0.0],
  foldL: [0.03, -0.03, -0.02], foldR: [-0.02, -0.02, -0.03],
  nose: [0.03, -0.05, 0.05], keelTailL: [0.02, 0.05, 0], keelTailR: [-0.01, 0.06, 0],
};

const SUB = 3; // each face is split into SUB*SUB triangles

/** Unfolded-sheet UV for a point (0..1 across the sheet), wings spread flat, keel beyond the spine. */
function sheetUv(name, p, side) {
  const v = (p[2] - NZ) / (TZ - NZ); // nose 0 → tail 1
  if (name.startsWith('keel')) return [0.5 + side * (0.08 + (Math.abs(p[1]) / SCALE) * 0.9), v];
  return [0.5 + (p[0] / SCALE) * 0.95, v];
}

/** Deterministic hash of a rest position → [-1, 1] (same for a point shared by two faces). */
function hash3(x, y, z, k) {
  const qx = Math.round(x * 2000), qy = Math.round(y * 2000), qz = Math.round(z * 2000);
  let h = (qx * 73856093) ^ (qy * 19349663) ^ (qz * 83492791) ^ (k * 2654435761);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  h ^= h >>> 15;
  return ((h >>> 0) / 4294967295) * 2 - 1;
}

// ---------------------------------------------------------------- textures
const rnd = (() => { let s = 12345; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();

/**
 * 1024x512 sheet: left half the outside of the paper (grain, ghost creases, the
 * letter faintly bleeding through, mirrored), right half the inside (ruled lines
 * and the handwriting).
 */
function makeLetterTexture() {
  const W = 1024, H = 512, HW = 512;
  const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
  if (!canvas) return null;
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const paper = (x0) => {
    const grad = g.createLinearGradient(x0, 0, x0 + HW, H);
    grad.addColorStop(0, '#fbf6ec');
    grad.addColorStop(1, '#f1e8d8');
    g.fillStyle = grad;
    g.fillRect(x0, 0, HW, H);
    // fibres and a fine mottle
    for (let i = 0; i < 1400; i++) {
      g.fillStyle = `rgba(120,100,80,${0.012 + rnd() * 0.022})`;
      g.fillRect(x0 + rnd() * HW, rnd() * H, 1 + rnd() * 3, 1);
    }
    for (let i = 0; i < 260; i++) {
      g.fillStyle = `rgba(255,255,250,${0.05 + rnd() * 0.06})`;
      g.beginPath(); g.arc(x0 + rnd() * HW, rnd() * H, 2 + rnd() * 6, 0, Math.PI * 2); g.fill();
    }
  };
  const writing = (x0, mirror, ink, ruled) => {
    g.save();
    g.beginPath(); g.rect(x0, 0, HW, H); g.clip();
    g.translate(x0 + HW / 2, H / 2);
    if (mirror) g.scale(-1, 1);
    g.rotate(Math.PI / 2); // lines run along the plane's length
    g.translate(-HW / 2, -H / 2);
    if (ruled) {
      g.strokeStyle = 'rgba(110,130,170,0.16)';
      g.lineWidth = 1;
      for (let y = 40; y < H; y += 26) { g.beginPath(); g.moveTo(16, y); g.lineTo(HW - 16, y); g.stroke(); }
      g.strokeStyle = 'rgba(190,110,110,0.14)'; // the margin
      g.beginPath(); g.moveTo(22, 0); g.lineTo(22, H); g.stroke();
    }
    g.fillStyle = ink;
    g.font = 'italic 21px "Snell Roundhand", "Segoe Script", "Apple Chancery", cursive';
    const lines = [
      'my dear,', 'I tried to say this out loud', 'three times and lost my nerve,', 'so the wind can carry it.',
      'every evening on the way home', 'I take the long way past', 'the plaza, just in case.', 'the light is gold there',
      'and so are you.', 'if this reaches you,', 'look up. I’ll be at the', 'window, grinning.', 'always,', '— me',
    ];
    lines.forEach((t, i) => g.fillText(t, 28 + (i % 3) * 6, 36 + i * 26 - 4));
    // a small heart after the signature
    g.beginPath();
    const hx = 110, hy = 36 + 13 * 26 - 10;
    g.moveTo(hx, hy + 8);
    g.bezierCurveTo(hx - 10, hy, hx - 5, hy - 8, hx, hy - 2);
    g.bezierCurveTo(hx + 5, hy - 8, hx + 10, hy, hx, hy + 8);
    g.fill();
    g.restore();
  };
  const ghostCreases = (x0) => {
    // creases from the folds before this one (he folded it more than once)
    const lines = [[0.5, 0.02, 0.18, 0.98], [0.5, 0.02, 0.82, 0.98], [0.08, 0.35, 0.92, 0.35], [0.5, 0, 0.5, 1], [0.22, 0.6, 0.62, 0.15]];
    for (const [a, b, c, d] of lines) {
      for (const [off, col] of [[0, 'rgba(110,90,70,0.10)'], [1.5, 'rgba(255,255,255,0.32)']]) {
        g.strokeStyle = col; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(x0 + a * HW + off, b * H); g.lineTo(x0 + c * HW + off, d * H); g.stroke();
      }
    }
  };
  paper(0); paper(HW);
  ghostCreases(0); ghostCreases(HW);
  writing(0, true, 'rgba(52,58,96,0.10)', false);   // the outside: faint bleed-through, mirrored
  writing(HW, false, 'rgba(46,54,104,0.42)', true); // the inside of the wings: the letter
  // soft vignette toward the edges (paper looks handled)
  for (const x0 of [0, HW]) {
    const v = g.createRadialGradient(x0 + HW / 2, H / 2, HW * 0.25, x0 + HW / 2, H / 2, HW * 0.75);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(90,70,40,0.10)');
    g.fillStyle = v;
    g.fillRect(x0, 0, HW, H);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Fine paper grain for the bump map (tiles). */
function makeGrainTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const img = g.createImageData(256, 256);
  for (let i = 0; i < 256 * 256; i++) {
    const v = 128 + (rnd() - 0.5) * 70;
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // fibres
  for (let i = 0; i < 500; i++) {
    g.strokeStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${0.08 + rnd() * 0.1})`;
    g.lineWidth = 1;
    const x = rnd() * 256, y = rnd() * 256, a = rnd() * Math.PI, l = 3 + rnd() * 9;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 3);
  return tex;
}

// ---------------------------------------------------------------- the plane
export function createPlaneMesh() {
  const group = new THREE.Group();
  group.name = 'plane';

  // ---- paper: subdivided faces (top + underside) and the folded edges, one geometry.
  // Every vertex is a weighted mix of up to three named points, so flutter and
  // crumple move the whole sheet consistently.
  const verts = []; // { a, b, c, wa, wb, wc, rest:[x,y,z], down, uv:[u,v], col:[r,g,b], tri }
  const RIDGE = { tail: 0.66, nose: 0.86, foldL: 1.06, foldR: 1.06, tipL: 0.9, tipR: 0.9, tipFrontL: 0.98, tipFrontR: 0.98 };
  const shadeAt = (name, shade0, under) => (under ? shade0 : shade0 * (RIDGE[name] ?? 1));
  const colOf = (s, under) => (under ? [s * 0.9, s * 0.94, s * 1.04] : [s, s * 0.985, s * 0.94]);
  let tri = 0;

  for (const [a, b, c, top, bottom] of FACES) {
    const side = P[a][0] + P[b][0] + P[c][0] < 0 ? -1 : 1;
    for (const under of [false, true]) {
      const shade0 = under ? bottom : top;
      const sideUv = under ? -side : side;
      const cornerUv = [a, b, c].map((n) => {
        const [u, v] = sheetUv(n, P[n], sideUv);
        return under ? [0.5 + (1 - u) * 0.5, v] : [u * 0.5, v];
      });
      const cornerCol = [a, b, c].map((n) => colOf(shadeAt(n, shade0, under), under));
      const make = (i, j) => {
        // barycentric grid point: i steps toward b, j steps toward c
        const wb = i / SUB, wc = j / SUB, wa = 1 - wb - wc;
        const mix = (arr) => arr[0].map((_, k) => arr[0][k] * wa + arr[1][k] * wb + arr[2][k] * wc);
        return {
          a: NI[a], b: NI[b], c: NI[c], wa, wb, wc,
          rest: mix([P[a], P[b], P[c]]), down: 0,
          uv: mix(cornerUv), col: mix(cornerCol),
        };
      };
      const emit = (v1, v2, v3) => {
        // top faces CCW from above; underside reversed
        const list = under ? [v1, v3, v2] : [v1, v2, v3];
        for (const v of list) verts.push({ ...v, tri });
        tri++;
      };
      for (let i = 0; i < SUB; i++) {
        for (let j = 0; j < SUB - i; j++) {
          emit(make(i, j), make(i + 1, j), make(i, j + 1));
          if (j < SUB - i - 1) emit(make(i + 1, j), make(i + 1, j + 1), make(i, j + 1));
        }
      }
    }
  }
  // folded edges: a thin strip hanging under each outer edge, both windings
  for (const [a, b, thick] of EDGES) {
    for (let s = 0; s < SUB; s++) {
      const w0 = s / SUB, w1 = (s + 1) / SUB;
      const pt = (w, down) => {
        const rest = P[a].map((v, k) => v * (1 - w) + P[b][k] * w);
        const [u, v] = sheetUv(a, rest, rest[0] < 0 ? -1 : 1);
        return { a: NI[a], b: NI[b], c: NI[a], wa: 1 - w, wb: w, wc: 0, rest, down: down ? EDGE_T * thick : 0, uv: [u * 0.5, v], col: down ? [0.86, 0.83, 0.78] : [1.04, 1.02, 0.97] };
      };
      const p00 = pt(w0, false), p10 = pt(w1, false), p01 = pt(w0, true), p11 = pt(w1, true);
      for (const quad of [[p00, p01, p10, p10, p01, p11], [p00, p10, p01, p10, p11, p01]]) {
        for (let q = 0; q < 6; q += 3) { for (let k = 0; k < 3; k++) verts.push({ ...quad[q + k], tri }); tri++; }
      }
    }
  }

  const VN = verts.length;
  const pos = new Float32Array(VN * 3);
  const uv = new Float32Array(VN * 2);
  const col = new Float32Array(VN * 3);
  const baseCol = new Float32Array(VN * 3);
  const triJitter = new Float32Array(tri);
  for (let i = 0; i < tri; i++) triJitter[i] = hash3(i, 3, 7, 11);
  const va = new Uint8Array(VN), vb = new Uint8Array(VN), vc = new Uint8Array(VN);
  const wts = new Float32Array(VN * 3);
  const crumple = new Float32Array(VN * 3);   // per-vertex crumple offset (unit k)
  const ripple = new Float32Array(VN * 2);    // [weight, phase]
  const downs = new Float32Array(VN);
  const vtri = new Uint16Array(VN);
  verts.forEach((v, i) => {
    va[i] = v.a; vb[i] = v.b; vc[i] = v.c;
    wts.set([v.wa, v.wb, v.wc], i * 3);
    uv.set(v.uv, i * 2);
    baseCol.set(v.col, i * 3);
    downs[i] = v.down;
    vtri[i] = v.tri;
    const [x, y, z] = v.rest;
    const span = Math.min(1, Math.abs(x) / (0.46 * SCALE));
    const crush = (0.35 + 0.65 * span) * SCALE;
    crumple[i * 3] = hash3(x, y, z, 1) * 0.022 * crush;
    crumple[i * 3 + 1] = hash3(x, y, z, 2) * 0.05 * crush;
    crumple[i * 3 + 2] = hash3(x, y, z, 3) * 0.018 * crush;
    // trailing-edge ripple: outer wing, toward the tail
    const rear = THREE.MathUtils.clamp((z - NZ) / (TZ - NZ), 0, 1);
    const wing = THREE.MathUtils.smoothstep(Math.abs(x) / SCALE, 0.12, 0.46);
    ripple[i * 2] = wing * rear * rear;
    ripple[i * 2 + 1] = z * 7 + Math.sign(x) * 1.3;
  });
  col.set(baseCol);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

  const tex = makeLetterTexture();
  const grain = makeGrainTexture();
  const mat = new THREE.MeshStandardMaterial({
    // a cream a little below white, so the low sun doesn't clip the folds' shading to flat white
    color: 0xe2dacd, map: tex, vertexColors: true, roughness: 0.82, metalness: 0,
    bumpMap: grain, bumpScale: 0.35,
    side: THREE.FrontSide, emissive: new THREE.Color(0x000000),
  });
  // subsurface-ish warmth: thin paper glows when the sun is behind it
  const uSunView = { value: new THREE.Vector3(0, 0.3, -1).normalize() };
  const uGlow = { value: new THREE.Color(0, 0, 0) };
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSunView = uSunView;
    sh.uniforms.uGlow = uGlow;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform vec3 uSunView;\nuniform vec3 uGlow;')
      .replace('#include <opaque_fragment>', [
        'vec3 ppV = normalize(vViewPosition);',
        'float ppThrough = clamp(-dot(normal, uSunView), 0.0, 1.0);',                   // the sun is on the other side of this face
        'float ppBack = pow(clamp(dot(-ppV, uSunView), 0.0, 1.0), 2.0);',               // looking toward the sun
        'outgoingLight += uGlow * diffuseColor.rgb * ppThrough * (0.35 + 0.65 * ppBack);',
        '#include <opaque_fragment>',
      ].join('\n'));
  };
  mat.customProgramCacheKey = () => 'paper-plane-sss';
  const paper = new THREE.Mesh(geo, mat);
  paper.name = 'plane-paper';
  paper.castShadow = true;    // the sun's shadow box follows the player: a little shadow on roofs and streets
  paper.receiveShadow = false;
  const sunWorld = new THREE.Vector3(0, 0.3, -1).normalize();
  paper.onBeforeRender = (renderer, scene, camera) => {
    uSunView.value.copy(sunWorld).transformDirection(camera.matrixWorldInverse);
  };
  group.add(paper);

  // ---- crease lines (slightly raised so they don't z-fight)
  const linePos = new Float32Array(CREASES.length * 6);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const lineMat = new THREE.LineBasicMaterial({ color: 0x7a6a5a, transparent: true, opacity: 0.6, depthWrite: false });
  const creases = new THREE.LineSegments(lineGeo, lineMat);
  creases.name = 'plane-creases';
  group.add(creases);

  // ---- animated point positions
  const live = NAMES.map((k) => new THREE.Vector3().fromArray(P[k]));
  const liveBy = Object.fromEntries(NAMES.map((k, i) => [k, live[i]]));
  let t = Math.random() * 10;
  let crumpleK = 0;
  let rippleAmp = 0;
  const _c = new THREE.Color();
  const _w = new THREE.Color(1, 1, 1);
  const _paperGlow = new THREE.Color(0xffe6c4);

  function rebuild() {
    for (let i = 0; i < VN; i++) {
      const A = live[va[i]], B = live[vb[i]], C = live[vc[i]];
      const wa = wts[i * 3], wb = wts[i * 3 + 1], wc = wts[i * 3 + 2];
      let x = A.x * wa + B.x * wb + C.x * wc;
      let y = A.y * wa + B.y * wb + C.y * wc - downs[i];
      let z = A.z * wa + B.z * wb + C.z * wc;
      if (crumpleK > 0) { x += crumple[i * 3] * crumpleK; y += crumple[i * 3 + 1] * crumpleK; z += crumple[i * 3 + 2] * crumpleK; }
      const rw = ripple[i * 2];
      if (rw > 0 && rippleAmp > 0) y += Math.sin(t * 23 + ripple[i * 2 + 1]) * rippleAmp * rw;
      pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();
    for (let i = 0; i < CREASES.length; i++) {
      const pa = liveBy[CREASES[i][0]], pb = liveBy[CREASES[i][1]];
      const o = i * 6;
      linePos[o] = pa.x; linePos[o + 1] = pa.y + 0.004; linePos[o + 2] = pa.z;
      linePos[o + 3] = pb.x; linePos[o + 4] = pb.y + 0.004; linePos[o + 5] = pb.z;
    }
    lineGeo.attributes.position.needsUpdate = true;
  }

  function placePoints(speed, bank, windLevel) {
    // flutter grows with speed and wind; two incommensurate frequencies so it never loops visibly
    const amp = 0.006 + 0.0012 * Math.max(0, speed - 8) + 0.012 * windLevel;
    rippleAmp = (0.0025 + 0.0006 * Math.max(0, speed - 8) + 0.008 * windLevel) * (1 - crumpleK * 0.8);
    for (let n = 0; n < NAMES.length; n++) {
      const k = NAMES[n];
      const base = P[k];
      const w = (FLUTTER[k] ?? 0) * (1 - crumpleK * 0.7);
      const side = base[0] < 0 ? -1 : base[0] > 0 ? 1 : 0;
      const f = Math.sin(t * 17.0 + side * 1.3) * 0.7 + Math.sin(t * 29.0 + side * 0.4) * 0.3;
      live[n].set(base[0], base[1] + f * amp * w + side * bank * 0.015 * w, base[2]);
      const s = SLUMP[k];
      if (s && crumpleK > 0) live[n].x += s[0] * SCALE * crumpleK, live[n].y += s[1] * SCALE * crumpleK, live[n].z += s[2] * SCALE * crumpleK;
    }
    rebuild();
  }

  function applyPalette(palette) {
    // palette: paper is lit by the scene; a little hemi-sky self-light keeps it legible at blue hour,
    // and the creases take the shadowed tone of the sky
    if (!palette) return;
    if (palette.hemiSky) {
      // a faint warm self-light so the paper stays cream (not grey) when it flies through shade
      mat.emissive.copy(palette.hemiSky);
      if (palette.sunColor) mat.emissive.lerp(palette.sunColor, 0.4);
      // at blue hour it catches the warm city light, so the letter stays the brightest thing in frame
      mat.emissive.lerp(_paperGlow, 0.5 * (palette.streetLights ?? 0));
      mat.emissive.multiplyScalar(0.09 + 0.2 * (palette.windowGlow ?? 0));
    }
    if (palette.hemiGround) lineMat.color.copy(_c.copy(palette.hemiGround).lerp(_w, 0.2));
    if (palette.sunColor && Number.isFinite(palette.sunElevation)) {
      sunDirection(palette, sunWorld);
      // the glow fades as the sun sets below the roofs
      const sun = Math.min(1, (palette.sunIntensity ?? 1) / 3) * THREE.MathUtils.smoothstep(palette.sunElevation, -0.06, 0.05);
      uGlow.value.copy(palette.sunColor).multiplyScalar(0.55 * sun);
    }
  }

  function setCrumple(k) {
    const next = THREE.MathUtils.clamp(k || 0, 0, 1);
    if (Math.abs(next - crumpleK) < 1e-4) return;
    crumpleK = next;
    // crinkled facets: each little triangle a touch lighter or darker
    for (let i = 0; i < VN; i++) {
      const j = 1 + triJitter[vtri[i]] * 0.16 * crumpleK;
      col[i * 3] = baseCol[i * 3] * j; col[i * 3 + 1] = baseCol[i * 3 + 1] * j; col[i * 3 + 2] = baseCol[i * 3 + 2] * j;
    }
    geo.attributes.color.needsUpdate = true;
    lineMat.opacity = 0.6 + 0.25 * crumpleK;
    placePoints(0, 0, 0);
  }

  placePoints(11, 0, 0);
  geo.computeBoundingSphere();
  // the flutter/crumple stays well inside this; avoid recomputing it every frame
  geo.boundingSphere.radius *= 1.15;
  lineGeo.computeBoundingSphere();
  lineGeo.boundingSphere.radius *= 1.15;

  const api = {
    /** Self-driven life while someone else (story) owns the plane: flutter, palette. */
    tick(dt, palette, { speed = 9, bank = 0, windLevel = 0.15 } = {}) {
      t += dt;
      placePoints(speed, bank, windLevel);
      applyPalette(palette);
    },
    setCrumple,
    get crumple() { return crumpleK; },
    reset() { setCrumple(0); },
  };
  group.userData.paper = api;

  return {
    group,
    tipLocal: { left: liveBy.wingletL, right: liveBy.wingletR },
    setCrumple,
    reset: api.reset,
    tick: api.tick,
    /** speed m/s, bank rad, windLevel 0..1 */
    update(dt, palette, { speed = 11, bank = 0, windLevel = 0 } = {}) {
      t += dt;
      placePoints(speed, bank, windLevel);
      applyPalette(palette);
    },
  };
}

// ---------------------------------------------------------------- wingtip trail
const TRAIL_N = 14; // samples per tip (~0.25 s, ends well before the chase camera)

export function createTrail(scene) {
  // one ribbon per wingtip, both in one geometry: 2 tips × TRAIL_N × 2 verts
  const count = 2 * TRAIL_N * 2;
  const pos = new Float32Array(count * 3);
  const alpha = new Float32Array(count);
  const idx = [];
  for (let tip = 0; tip < 2; tip++) {
    const base = tip * TRAIL_N * 2;
    for (let i = 0; i < TRAIL_N - 1; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('alpha', new THREE.BufferAttribute(alpha, 1));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xfff1c9) }, uOpacity: { value: 0 } },
    vertexShader: /* glsl */`
      attribute float alpha; varying float vA;
      void main() { vA = alpha; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity; varying float vA;
      void main() { gl_FragColor = vec4(uColor, vA * uOpacity); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'plane-trail';
  scene.add(mesh);

  // ring buffers of preallocated points (no per-frame allocation)
  const ring = [0, 1].map(() => Array.from({ length: TRAIL_N }, () => new THREE.Vector3()));
  const head = [0, 0], filled = [0, 0];
  const at = (k, i) => ring[k][(head[k] - i + TRAIL_N) % TRAIL_N]; // i = 0 is newest
  let opacity = 0;
  const WIDTH = 0.05;

  return {
    mesh,
    reset() { filled[0] = filled[1] = 0; opacity = 0; },
    update(dt, palette, tipL, tipR, strength) {
      opacity += (strength - opacity) * (1 - Math.exp(-dt * 2));
      mat.uniforms.uOpacity.value = opacity * 0.22;
      if (palette?.windRibbon) mat.uniforms.uColor.value.copy(palette.windRibbon);
      for (let k = 0; k < 2; k++) {
        head[k] = (head[k] + 1) % TRAIL_N;
        ring[k][head[k]].copy(k === 0 ? tipL : tipR);
        filled[k] = Math.min(TRAIL_N, filled[k] + 1);
      }
      mesh.visible = opacity > 0.01;
      if (!mesh.visible) return;
      for (let k = 0; k < 2; k++) {
        const n = filled[k];
        for (let i = 0; i < TRAIL_N; i++) {
          const p = at(k, Math.min(i, n - 1));
          const vI = (k * TRAIL_N + i) * 2;
          const w = WIDTH * (1 - i / TRAIL_N);
          pos[vI * 3] = p.x; pos[vI * 3 + 1] = p.y + w; pos[vI * 3 + 2] = p.z;
          pos[vI * 3 + 3] = p.x; pos[vI * 3 + 4] = p.y - w; pos[vI * 3 + 5] = p.z;
          const a = (1 - i / (TRAIL_N - 1)) ** 2 * Math.min(1, i / 3) * (i < n ? 1 : 0);
          alpha[vI] = a; alpha[vI + 1] = a;
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.alpha.needsUpdate = true;
    },
  };
}
