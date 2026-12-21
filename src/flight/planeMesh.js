// The folded-paper plane: a sheet of letter paper folded into a classic dart.
//
// Shape: the keel is the sheet's centre fold (two walls meeting in a crease at the
// bottom, a narrow slot between them at the top), each wing leaves the top of its
// keel wall along a second fold, bows convex the way paper does, and ends in a small
// upturned tip. Two folded-over flaps lie on each wing, so you can see the layers
// step down from the nose; every outer edge has the thickness of its layers.
//
// Paper: one generated sheet texture in planform space (shared by both faces, so
// the ink on top really is where it bleeds through below):
//    R tone (mottle, creases: soft shade either side of a worn, lighter line)
//    G how many layers of paper lie there       B ink
// The material is a rough dielectric that light also passes through: the sun (with its
// shadow) and the sky on the far side of the sheet glow through it, filtered warm, less
// where layers overlap and where there is ink. No emissive: in the shade it is a sheet
// of paper in the shade.
//
// Motion (flutter, wing flex, crumple) is a deformation in the vertex shader, shared by
// the shadow pass; normals come from the same function, so nothing is rebuilt per frame.
//
//   createPlaneMesh() => { group, update(dt, palette, {speed, bank, windLevel}), tick, setCrumple, reset }
//     group.userData.paper = { tick(dt, palette, opts), setCrumple(k), reset() } for whoever owns the plane
//   createTrail(scene) => { update(dt, palette, wingtipL, wingtipR, strength), reset() }
// Draw calls: plane 1, trail 1 (only in strong air).
import * as THREE from 'three';
import { sunDirection } from '../core/palette.js';
import { noiseTexture } from '../core/noiseTex.js';

// Local: forward -Z, up +Y, right +X. Authored at unit scale (nose z = -0.65, tail
// z = +0.4) and scaled so the plane reads at chase distance.
const SCALE = 1.4;
const NOSE = -0.65, TAIL = 0.4, LEN = TAIL - NOSE;
const ROWS = 18, TIP_ROW = 14;    // rows of the wing's grid; the row where the tip begins
const TIP_Z = NOSE + LEN * (TIP_ROW / ROWS); // where the leading edge meets the wingtip
const TIP_X = 0.43, TIP_X2 = 0.46; // half span there, and at the trailing corner
const KEEL_D = 0.2;               // keel depth at the tail
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;

/** Half span of the flat part of the wing at z. */
const halfSpan = (z) => (z < TIP_Z ? 0.004 + (TIP_X - 0.004) * ((z - NOSE) / (TIP_Z - NOSE)) : mix(TIP_X, TIP_X2, (z - TIP_Z) / (TAIL - TIP_Z)));
/** Half width of the slot between the keel walls (closed at the nose, sprung open at the tail). */
const slot = (z) => 0.0025 + 0.02 * ((z - NOSE) / LEN) ** 1.6;
/** Height of the wing surface: dihedral, bowed convex across the span, a breath of camber along it. */
function wingY(x, z) {
  const a = Math.abs(x), r = (z - NOSE) / LEN;
  const bow = a * (0.47 - 0.33 * a);
  return bow + 0.012 * Math.sin(r * Math.PI) * smooth(0.02, 0.25, a) - 0.01 * smooth(0.75, 1, r) * smooth(0.1, 0.4, a);
}

// ---------------------------------------------------------------- the sheet texture
const SHEET = 1024;   // drawing units across the sheet
const SHEET_PX = 512; // the texture itself
const HEART = [0.752, 0.93]; // where the small heart is painted (planform 0..1, v down)
// flaps, planform points per side (x mirrored): [root end z, leading edge end z]
const FLAPS = [[0.1, 0.1], [-0.2, -0.13]];

/** Planform -> canvas pixels (nose at the top, his writing upright seen from behind). */
const cx = (x) => (x + 0.5) * SHEET;
const cy = (z) => ((z - NOSE) / LEN) * SHEET;

function makeSheetTexture() {
  if (typeof document === 'undefined') return null;
  let seed = 12345;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const layer = () => { const c = document.createElement('canvas'); c.width = c.height = SHEET_PX; const g = c.getContext('2d'); g.scale(SHEET_PX / SHEET, SHEET_PX / SHEET); return g; };
  const N = SHEET;
  const path = (g, pts) => { g.beginPath(); pts.forEach(([x, z], i) => (i ? g.lineTo(cx(x), cy(z)) : g.moveTo(cx(x), cy(z)))); };
  const flapPts = (f, s) => [[0, NOSE - 0.02], [s * slot(f[0]), f[0]], [s * halfSpan(f[1]), f[1]], [s * 0.004, NOSE - 0.02]];

  // ---- R: tone
  const t = layer();
  t.fillStyle = 'rgb(204,204,204)'; t.fillRect(0, 0, N, N);
  for (let i = 0; i < 90; i++) { // cloudy formation: pulp is never even
    const x = rnd() * N, y = rnd() * N, r = 30 + rnd() * 110, v = rnd() < 0.5 ? 255 : 90;
    const rg = t.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, `rgba(${v},${v},${v},0.05)`); rg.addColorStop(1, `rgba(${v},${v},${v},0)`);
    t.fillStyle = rg; t.fillRect(x - r, y - r, 2 * r, 2 * r);
  }
  for (let i = 0; i < 800; i++) { // fibres
    const v = rnd() < 0.5 ? 245 : 120, x = rnd() * N, y = rnd() * N, a = rnd() * 6.28, l = 4 + rnd() * 12;
    t.strokeStyle = `rgba(${v},${v},${v},${0.05 + rnd() * 0.1})`; t.lineWidth = 0.8 + rnd() * 0.6;
    t.beginPath(); t.moveTo(x, y); t.quadraticCurveTo(x + Math.cos(a) * l, y + Math.sin(a) * l, x + Math.cos(a + 0.8) * l * 1.6, y + Math.sin(a + 0.8) * l * 1.6); t.stroke();
  }
  /** A fold: soft shade either side, a worn lighter line that breaks up along its length. */
  const crease = (x0, z0, x1, z1, k = 1) => {
    const X0 = cx(x0), Y0 = cy(z0), X1 = cx(x1), Y1 = cy(z1);
    const line = (w, style) => { t.strokeStyle = style; t.lineWidth = w; t.beginPath(); t.moveTo(X0, Y0); t.lineTo(X1, Y1); t.stroke(); };
    t.lineCap = 'round';
    line(22, `rgba(70,70,70,${0.035 * k})`); line(12, `rgba(60,60,60,${0.05 * k})`); line(6, `rgba(50,50,50,${0.08 * k})`);
    const n = Math.ceil(Math.hypot(X1 - X0, Y1 - Y0) / 7);
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1.3) / n;
      t.strokeStyle = `rgba(255,255,255,${(0.12 + 0.6 * rnd() * rnd()) * k})`; t.lineWidth = 1 + rnd() * 1.6;
      t.beginPath(); t.moveTo(mix(X0, X1, a), mix(Y0, Y1, a) + rnd() - 0.5); t.lineTo(mix(X0, X1, b), mix(Y0, Y1, b) + rnd() - 0.5); t.stroke();
    }
  };
  for (const s of [-1, 1]) {
    // the shade each folded-over flap throws on the layer below, along its free edge
    for (const f of FLAPS) {
      const [a, b] = [[s * slot(f[0]), f[0]], [s * halfSpan(f[1]), f[1]]];
      for (const [w, k] of [[34, 0.05], [18, 0.08], [8, 0.12]]) {
        t.strokeStyle = `rgba(30,30,30,${k})`; t.lineWidth = w;
        t.beginPath(); t.moveTo(cx(a[0]), cy(a[1])); t.lineTo(cx(b[0]), cy(b[1])); t.stroke();
      }
    }
    crease(s * 0.004, NOSE + 0.01, s * slot(TAIL), TAIL, 1.3);           // the wing fold
    crease(s * 0.004, NOSE + 0.01, s * TIP_X, TIP_Z, 1.1);               // the folded leading edge
    crease(s * TIP_X, TIP_Z, s * TIP_X2, TAIL, 1);                       // the upturned tip
    crease(s * 0.01, NOSE + 0.05, s * 0.235, TAIL, 0.55);                // creases from earlier folds
    crease(s * 0.1, TAIL, s * 0.44, 0.2, 0.3);
  }
  crease(-0.42, 0.262, 0.42, 0.25, 0.5);                                 // once folded in three, like a letter
  // handled edges: a faint toning toward the trailing edge and the tips
  const eg = t.createLinearGradient(0, cy(TAIL - 0.05), 0, N);
  eg.addColorStop(0, 'rgba(60,60,60,0)'); eg.addColorStop(1, 'rgba(60,60,60,0.14)');
  t.fillStyle = eg; t.fillRect(0, 0, N, N);

  // ---- G: layers (n / 4)
  const l = layer();
  l.fillStyle = 'rgb(64,64,64)'; l.fillRect(0, 0, N, N);
  for (const s of [-1, 1]) {
    FLAPS.forEach((f, i) => { path(l, flapPts(f, s)); l.closePath(); l.fillStyle = i ? 'rgb(192,192,192)' : 'rgb(128,128,128)'; l.fill(); });
    l.lineCap = 'butt'; l.strokeStyle = 'rgb(150,150,150)'; l.lineWidth = 13; // the narrow hem of the leading edge
    path(l, [[0, NOSE], [s * TIP_X, TIP_Z]]); l.stroke();
  }

  // ---- B: ink (his letter; upright seen from behind, turned where the paper is folded over)
  const w = layer();
  w.fillStyle = '#000'; w.fillRect(0, 0, N, N);
  const lines = [
    'my dear,', 'I tried to say this out loud', 'three times and lost my nerve,', 'so the wind can carry it.',
    'every evening on the way home', 'I take the long way past', 'the plaza, just in case.', 'the light is gold there',
    'and so are you.', 'if this reaches you,', 'look up. I’ll be at the', 'window, grinning.', 'always,', '— me',
  ];
  const write = (g, text, x, y, size) => {
    // word by word: the pen's pressure and the baseline wander a little
    g.font = `italic ${size}px "Snell Roundhand", "Segoe Script", "Apple Chancery", "Dancing Script", "URW Chancery L", cursive`;
    for (const word of text.split(' ')) {
      const v = Math.round(165 + rnd() * 80);
      g.fillStyle = `rgb(${v},${v},${v})`;
      g.save(); g.translate(x, y + (rnd() - 0.5) * 3); g.rotate((rnd() - 0.5) * 0.03); g.fillText(word, 0, 0); g.restore();
      x += g.measureText(word + ' ').width;
    }
  };
  const page = lines.slice(1, 12).join(' ').split(' ');
  write(w, lines[0], 130, 470, 44);
  for (let y = 522, i = 0; y < 1000; y += 46) {
    // fill the measure, the way a letter is written; the last lines are the goodbye
    if (y > 900) { write(w, y > 950 ? lines[13] : lines[12], y > 950 ? 640 : 590, y, 44); continue; }
    let row = '';
    w.font = 'italic 44px cursive';
    while (w.measureText(row).width < 760) row += page[i++ % page.length] + ' ';
    write(w, row.trim(), 92 + rnd() * 16, y, 40);
  }
  for (const s of [-1, 1]) {
    for (let k = 0; k < 2; k++) { // the flaps: other lines of the same page, at the angle of the fold
      w.save(); path(w, flapPts(FLAPS[k], s)); w.closePath(); w.clip();
      w.fillStyle = '#000'; w.fillRect(0, 0, N, N);
      w.translate(N / 2, cy(-0.25)); w.rotate(s * (k ? -1.95 : 0.98));
      for (let i = -7; i < 8; i++) write(w, lines[(i + 14 + k * 5) % 12] + ' ' + lines[(i + 19) % 12], -330, i * 44, 40);
      w.restore();
    }
  }
  // the heart after his name
  w.fillStyle = 'rgb(200,200,200)';
  const hx = HEART[0] * N, hy = HEART[1] * N;
  w.beginPath(); w.moveTo(hx, hy + 15);
  w.bezierCurveTo(hx - 21, hy, hx - 11, hy - 17, hx, hy - 4);
  w.bezierCurveTo(hx + 11, hy - 17, hx + 21, hy, hx, hy + 15);
  w.fill();

  // one channel each, added into the final sheet
  const out = layer();
  out.fillStyle = '#000'; out.fillRect(0, 0, N, N);
  for (const [g, c] of [[t, '#f00'], [l, '#0f0'], [w, '#00f']]) {
    g.globalCompositeOperation = 'multiply'; g.fillStyle = c; g.fillRect(0, 0, N, N);
    out.globalCompositeOperation = 'lighter'; out.drawImage(g.canvas, 0, 0, N, N);
  }
  const tex = new THREE.CanvasTexture(out.canvas);
  tex.colorSpace = THREE.NoColorSpace; // data
  tex.anisotropy = 8;
  tex.name = 'letter-sheet';
  return tex;
}

// ---------------------------------------------------------------- geometry
/** Every patch of the sheet: a grid of fn(u, v) -> [x, y, z] (unit scale), its normal on the +y / outer side. */
function sheetGeometry() {
  const pos = [], nor = [], tan = [], uv = [], prop = [], idx = [];
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), P = new THREE.Vector3();
  const at = (fn, u, v, o) => o.fromArray(fn(u, v));
  /**
   * opts: want = the direction the front should face; layers (0 = read the sheet), keel (0|1),
   * shade = fn(u, v) baked occlusion; uvOf = fn(x, y, z) -> planform point.
   */
  function patch(fn, nu, nv, { want = [0, 1, 0], layers = 0, keel = 0, shade = null, uvOf = null } = {}) {
    const base = pos.length / 3;
    const W = new THREE.Vector3(...want);
    // which way round the grid runs, judged mid-patch
    at(fn, 0.51, 0.5, _a).sub(at(fn, 0.5, 0.5, P)); at(fn, 0.5, 0.51, _b).sub(P);
    const flip = _n.crossVectors(_a, _b).dot(W) < 0 ? -1 : 1;
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const u = i / nu, v = j / nv, e = 1e-3;
        at(fn, u, v, P);
        at(fn, Math.min(1, u + e), v, _a).sub(at(fn, Math.max(0, u - e), v, _b)); const T = _a.clone();
        at(fn, u, Math.min(1, v + e), _a).sub(at(fn, u, Math.max(0, v - e), _b));
        _n.crossVectors(T, _a);
        // where a patch runs to a point (the nose) its grid has no slope of its own: borrow the facing
        if (_n.lengthSq() < 1e-14) { _n.copy(W); T.set(W.y, W.z, W.x).cross(W); if (flip < 0) _n.negate(); }
        T.normalize(); _n.normalize();

        _n.multiplyScalar(flip);
        pos.push(P.x * SCALE, P.y * SCALE, P.z * SCALE);
        nor.push(_n.x, _n.y, _n.z); tan.push(T.x, T.y, T.z);
        const [sx, sz] = uvOf ? uvOf(P.x, P.y, P.z) : [P.x, P.z];
        uv.push(sx + 0.5, 1 - (sz - NOSE) / LEN);
        prop.push(layers / 4, keel, shade ? shade(u, v) : 1);
      }
    }
    for (let j = 0; j < nv; j++) {
      for (let i = 0; i < nu; i++) {
        const a = base + j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1;
        if (flip > 0) idx.push(a, b, d, a, d, c); else idx.push(a, d, b, a, c, d);
      }
    }
  }
  /** The visible thickness of an edge: a small rounded lip from the surface down, along curve fn(t). */
  function lip(fn, out, thick, n, layers) {
    patch((u, v) => {
      const p = fn(u), a = v * Math.PI, k = thick * SCALE_T;
      return [p[0] + out[0] * Math.sin(a) * k * 0.5, p[1] - (1 - Math.cos(a)) * 0.5 * k, p[2] + out[1] * Math.sin(a) * k * 0.5];
    }, n, 3, { want: [out[0], 0.6, out[1]], layers });
  }
  const SCALE_T = 0.0034;

  for (const s of [-1, 1]) {
    const wing = (u, v) => {
      // rows run nose -> tail (bunched at the ends), columns root -> tip fold; the tail edge sweeps a touch
      const z0 = mix(NOSE, TAIL, v), hw = halfSpan(z0), r = slot(z0);
      const x = mix(r, hw, u), z = z0 - 0.02 * u * u * smooth(0.6, 1, v);
      return [s * x, wingY(x, z), z];
    };
    patch(wing, 9, ROWS, { shade: (u) => mix(0.8, 1, smooth(0, 0.12, u)) });
    // the upturned tip: a crease, then a gentle curl up
    patch((u, v) => {
      const e = wing(1, mix(TIP_ROW / ROWS, 1, v)), h = u * smooth(0, 0.85, v);
      return [e[0] + s * 0.03 * h, e[1] + 0.075 * h * (1 + 0.2 * h), e[2] - 0.03 * h * v];
    }, 4, ROWS - TIP_ROW, { want: [-s, 1, 0], layers: 1.2 });
    // the flaps folded over on top, their free edges lifting a little
    FLAPS.forEach((f, i) => {
      const A = [slot(f[0]), f[0]], B = [halfSpan(f[1]), f[1]];
      const flap = (u, v) => {
        const vv = Math.max(v, 0.004);
        const x = mix(0.0026, mix(A[0], B[0], u), vv), z = mix(NOSE, mix(A[1], B[1], u), vv);
        const lift = 0.0016 * (i + 1) + (0.0075 + 0.004 * s * (i ? -1 : 1)) * v ** 7 * Math.sin(Math.PI * (0.12 + 0.76 * u));
        return [s * x, wingY(x, z) + lift, z];
      };
      patch(flap, 6, 12, { shade: (u) => mix(0.84, 1, smooth(0, 0.12, u)) });
      lip((q) => flap(q, 1), [s * 0.35, 0.93], 1.1, 6, 2);
    });
    // keel wall: from the wing fold down to the centre crease, bellied out very slightly
    const wall = (u, v) => {
      const z0 = mix(NOSE, TAIL, v), r = v, d = KEEL_D * r ** 0.94;
      const y = -d * u, z = z0 - 0.03 * u * r;
      return [s * (slot(z0) * (1 - u) ** 0.9 + 0.0012 + 0.01 * r * Math.sin(Math.PI * u) * (1 - 0.4 * u)), y, z];
    };
    patch(wall, 5, 12, {
      want: [s, 0, 0], layers: 2.2, keel: 1, uvOf: (x, y, z) => [s * (0.12 - y * 1.35), z],
      shade: (u) => mix(0.72, 1, smooth(0, 0.5, u)),        // the wing shades the top of the keel
    });
    // outer edges: the folded leading edge is several sheets thick, the trailing edges one
    lip((q) => wing(1, q * (TIP_ROW / ROWS)), [s * 0.88, -0.47], 3, TIP_ROW, 3);
    lip((q) => wing(q, 1), [0, 1], 1, 9, 1.4);
    lip((q) => wall(q, 1), [s * 0.2, 1], 1, 5, 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('aTan', new THREE.Float32BufferAttribute(tan, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aPaper', new THREE.Float32BufferAttribute(prop, 3));
  g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------- shaders
// The sheet's movement. uFlex: [lift flex, bank flex, left tip, right tip], uRipple:
// [amplitude, phase], uCrumple 0..1. In plane space (scaled).
const DEFORM = /* glsl */`
uniform vec4 uFlex; uniform vec2 uRipple; uniform float uCrumple;
float ppTri( float x ) { return abs( fract( x ) - 0.5 ) * 2.0; }
vec3 ppDeform( vec3 q ) {
  vec3 p = q / ${SCALE.toFixed(2)};
  float side = p.x < 0.0 ? -1.0 : 1.0;
  float s = clamp( abs( p.x ) / 0.46, 0.0, 1.15 );
  float r = clamp( ( p.z + 0.65 ) / 1.05, 0.0, 1.0 );
  float wing = s * s;
  // the wings bend like springs: more toward the tips and the trailing edge
  p.y += wing * ( 0.45 + 0.55 * r ) * ( uFlex.x + side * uFlex.y );
  p.y += wing * s * r * ( side < 0.0 ? uFlex.z : uFlex.w );
  // a small wave running aft along the free trailing edge, alive only where nothing holds the paper
  float free = smoothstep( 0.12, 0.95, s ) * r * r * r;
  p.y += uRipple.x * free * ( sin( p.x * 13.0 + p.z * 9.0 - uRipple.y ) + 0.5 * sin( p.z * 17.0 - abs( p.x ) * 11.0 - uRipple.y * 1.37 ) );
  // the open tail of the keel breathes sideways
  p.x += uRipple.x * 0.35 * r * r * smoothstep( 0.0, -0.18, p.y ) * sin( uRipple.y * 0.8 + p.y * 14.0 );
  // landed: the wings slump unevenly, the nose is bent, the whole sheet buckles along sharp folds
  if ( uCrumple > 0.0 ) {
    float k = uCrumple;
    p.y -= k * wing * ( side < 0.0 ? 0.2 : 0.155 ) * ( 0.75 + 0.35 * r );
    p.x -= k * side * wing * 0.07;
    float nose = smoothstep( -0.38, -0.65, p.z );
    p.y -= k * nose * 0.045; p.x += k * nose * nose * 0.03; p.z += k * nose * 0.04;
    if ( p.y < 0.0 ) p.y *= 1.0 - 0.25 * k;
    float b = ppTri( p.x * 2.1 + p.z * 1.3 + 0.2 ) + 0.7 * ppTri( p.x * -1.7 + p.z * 3.1 + 0.6 ) + 0.45 * ppTri( p.x * 5.3 + p.z * 0.9 );
    p.y += k * ( b - 1.05 ) * 0.045 * ( 0.35 + 0.65 * s );
  }
  return p * ${SCALE.toFixed(2)};
}
`;

const PAPER_PARS = /* glsl */`
uniform sampler2D uSheet; uniform sampler2D uNoise; uniform float uCrumple; uniform float uSize; uniform vec3 uLamps;
varying vec3 vPaper; varying vec3 vRest;
// slopes of a sheet buckled along straight folds: flat facets that meet in sharp creases
vec3 ppFacets( vec2 q ) {
  vec2 g = vec2( 0.0 ); float worn = 0.0;
  vec3 ph[ 5 ];
  ph[ 0 ] = vec3( 2.1, 1.3, 0.2 ); ph[ 1 ] = vec3( -1.7, 3.1, 0.6 ); ph[ 2 ] = vec3( 5.3, 0.9, 0.0 ); ph[ 3 ] = vec3( 3.4, -4.6, 0.35 ); ph[ 4 ] = vec3( -6.9, -5.2, 0.8 );
  for ( int i = 0; i < 5; i ++ ) {
    float x = dot( q, ph[ i ].xy ) + ph[ i ].z, s = sin( x * 6.2831853 ), w = 0.1 + fwidth( x ) * 6.2831853;
    float a = 1.0 / length( ph[ i ].xy );
    g += ph[ i ].xy * a * clamp( s / w, -1.0, 1.0 ) * ( 0.6 + 0.4 * a );
    worn += ( 1.0 - smoothstep( 0.0, w, abs( s ) ) ) * 0.4;
  }
  return vec3( g, min( worn, 1.0 ) );
}
`;

function paperMaterial(sheet, uniforms) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xece5d8, roughness: 0.68, metalness: 0, side: THREE.DoubleSide });
  mat.shadowSide = THREE.DoubleSide;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms, { uSheet: { value: sheet }, uNoise: { value: noiseTexture() } });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aTan; attribute vec3 aPaper; varying vec3 vPaper; varying vec3 vRest; varying vec2 vSheet;
uniform vec3 uSunWorld;
${DEFORM}`)
      .replace('#include <beginnormal_vertex>', `
vec3 ppP = ppDeform( position );
vec3 objectNormal = cross( ppDeform( position + aTan * 0.02 ) - ppP, ppDeform( position + cross( normal, aTan ) * 0.02 ) - ppP );
objectNormal = normalize( objectNormal + normal * 1e-6 );
vPaper = aPaper; vRest = position / ${SCALE.toFixed(2)}; vSheet = uv;`)
      .replace('#include <begin_vertex>', 'vec3 transformed = ppP;')
      // The sun's shadow map is far too coarse for a 1.4 m plane to shade itself: look it up
      // two metres toward the sun, so only the city (never the plane) can shade the paper.
      .replace('#include <shadowmap_vertex>', `#ifdef USE_SHADOWMAP
worldPosition.xyz += uSunWorld * 2.0;
#endif
#include <shadowmap_vertex>`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vSheet;\n${PAPER_PARS}`)
      .replace('#include <map_fragment>', `
vec4 ppS = texture2D( uSheet, vSheet );
vec4 ppN = texture2D( uNoise, vSheet * 3.1 );
vec4 ppF = texture2D( uNoise, vSheet.yx * vec2( 9.7, 8.3 ) + 0.37 );
float ppLayers = vPaper.x > 0.0 ? vPaper.x * 4.0 : ppS.g * 4.0;
bool ppTop = gl_FrontFacing != ( vPaper.y > 0.5 );   // the written side: on top of the wings, inside the keel
vec3 ppFold = ppFacets( vec2( vRest.x + vRest.y * vPaper.y, vRest.z ) );
diffuseColor.rgb *= clamp( ppS.r * 1.25, 0.0, 1.25 ) * vPaper.z * ( 0.955 + 0.09 * ppF.g ) * ( 1.0 + ( ppFold.z - 0.25 ) * 0.09 * uCrumple );
float ppInk = ppS.b * ( 0.75 + 0.5 * ppN.r );
float ppHeart = 1.0 - smoothstep( 0.028, 0.032, distance( vSheet, vec2( ${HEART[0]}, ${(1 - HEART[1]).toFixed(3)} ) ) );
vec3 ppInkCol = mix( vec3( 0.035, 0.05, 0.14 ), vec3( 0.42, 0.06, 0.07 ), ppHeart );
diffuseColor.rgb = mix( diffuseColor.rgb, ppInkCol, ppInk * ( ppTop ? 0.62 : 0.07 ) );`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp( roughnessFactor + ( ppF.g - 0.5 ) * 0.25 - ( ppTop ? ppInk * 0.12 : 0.0 ), 0.3, 1.0 );')
      .replace('#include <normal_fragment_maps>', `
{
  // fibre bump, and the shallow facets of a sheet that has been folded and handled (deep once it is crumpled)
  float ppH = ( ppF.g * 0.00045 + ppF.r * 0.0009 + ppN.r * 0.0026 ) * uSize;
  vec3 dpx = dFdx( vViewPosition ), dpy = dFdy( vViewPosition );
  vec3 r1 = cross( dpy, normal ), r2 = cross( normal, dpx );
  float det = dot( dpx, r1 );
  vec3 bump = sign( det ) * ( dFdx( ppH ) * r1 + dFdy( ppH ) * r2 );
  vec3 n2 = abs( det ) * normal + bump * faceDirection;
  if ( dot( n2, n2 ) > 1e-16 ) normal = normalize( n2 );
  float amp = 0.03 + 0.035 * ppN.r + 0.3 * uCrumple * ( 0.45 + ppN.r );
  vec3 slope = ( viewMatrix * vec4( ppPlaneX, 0.0 ) ).xyz * ppFold.x + ( viewMatrix * vec4( ppPlaneZ, 0.0 ) ).xyz * ppFold.y;
  slope -= normal * dot( slope, normal );
  normal = normalize( normal + slope * amp * faceDirection );
}`)
      .replace('#include <lights_fragment_begin>', `#include <lights_fragment_begin>
// Light through the sheet: what falls on the far side comes out here, filtered warm by the
// pulp, less through every extra layer and through the ink. Paper scatters forward a little,
// so it glows most when we look toward the sun.
vec3 ppThrough = exp( - ppLayers * vec3( 0.5, 0.64, 0.86 ) ) * ( 1.0 - 0.45 * ppInk ) * ( 0.86 + 0.28 * ppN.r );
#if NUM_DIR_LIGHTS > 0
{
  float back = saturate( - dot( normal, directLight.direction ) );
  float ahead = saturate( - dot( geometryViewDir, directLight.direction ) );
  reflectedLight.directDiffuse += directLight.color * ppThrough * RECIPROCAL_PI * back * ( 0.9 + 1.5 * ahead * ahead * ahead );
}
#endif`)
      .replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
irradiance += getIBLIrradiance( - geometryNormal ) * ppThrough * 0.8;
#endif`);
    // after dusk: the glow of the lamps and lit windows, which are not lights in the scene
    // (the same warm key the people get, see story/characterMaterial.js)
    sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `float ppKey = 0.5 + 0.5 * dot( normal, normalize( vec3( 0.45, 0.8, 0.4 ) ) );
outgoingLight += diffuseColor.rgb * uLamps * ( ppKey * ppKey * ppKey + 0.2 * ppThrough );
#include <opaque_fragment>`);
    sh.fragmentShader = sh.fragmentShader.replace('uniform sampler2D uSheet;', 'uniform vec3 ppPlaneX; uniform vec3 ppPlaneZ; uniform sampler2D uSheet;');
  };
  mat.customProgramCacheKey = () => 'letter-paper';
  return mat;
}

// ---------------------------------------------------------------- the plane
export function createPlaneMesh() {
  const group = new THREE.Group();
  group.name = 'plane';
  const geo = sheetGeometry();
  const uniforms = {
    uFlex: { value: new THREE.Vector4() }, uRipple: { value: new THREE.Vector2() }, uCrumple: { value: 0 }, uSize: { value: 1 }, uLamps: { value: new THREE.Color(0, 0, 0) },
    uSunWorld: { value: new THREE.Vector3(0, 0.3, -1).normalize() },
    ppPlaneX: { value: new THREE.Vector3(1, 0, 0) }, ppPlaneZ: { value: new THREE.Vector3(0, 0, 1) },
  };
  const paper = new THREE.Mesh(geo, paperMaterial(makeSheetTexture(), uniforms));
  paper.name = 'plane-paper';
  paper.castShadow = true;    // the sun's shadow box follows the player: a little shadow on roofs and streets
  paper.receiveShadow = true; // in a building's shade the paper is lit by the sky alone
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${DEFORM}`).replace('#include <begin_vertex>', 'vec3 transformed = ppDeform( position );');
  };
  depth.customProgramCacheKey = () => 'letter-paper-depth';
  paper.customDepthMaterial = depth;
  paper.onBeforeRender = () => {
    const e = paper.matrixWorld.elements;
    uniforms.uSize.value = Math.hypot(e[8], e[9], e[10]);  // small in his hands: so is the relief of the paper
    uniforms.ppPlaneX.value.set(e[0], e[1], e[2]).normalize();
    uniforms.ppPlaneZ.value.set(e[8], e[9], e[10]).normalize();
  };
  group.add(paper);

  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  geo.boundingSphere.radius *= 1.15; // flutter and crumple stay well inside this

  // ---- animation state
  let t = Math.random() * 10;
  let phase = t * 9;
  let crumpleK = 0;
  const flex = { lift: 0, bank: 0 };
  const TIP = [0.485, 0.225, 0.35].map((v) => v * SCALE);
  const tipLocal = { left: new THREE.Vector3(-TIP[0], TIP[1], TIP[2]), right: new THREE.Vector3(TIP[0], TIP[1], TIP[2]) };

  function animate(dt, speed, bank, windLevel) {
    t += dt;
    const fast = Math.min(1.6, Math.max(0, speed - 8) / 8), air = Math.min(1, Math.max(0, windLevel));
    const calm = 1 - crumpleK * 0.92;
    phase = (phase + dt * (8 + 5 * fast + 5 * air)) % 6283.1853; // the wave runs with the air
    // the load on the wings: speed and lift bend them up, a bank loads the lower wing; both eased, paper is springy
    const k = 1 - Math.exp(-dt * 5);
    flex.lift += (0.008 * fast + 0.022 * air + 0.012 * Math.min(1, Math.abs(bank)) - flex.lift) * k;
    flex.bank += (THREE.MathUtils.clamp(bank, -1, 1) * 0.022 - flex.bank) * k;
    const breathe = Math.sin(t * 1.9) * 0.0035 + Math.sin(t * 3.1 + 1) * 0.002;
    const amp = 0.0045 + 0.005 * fast + 0.012 * air;
    const tipOf = (o) => (Math.sin(t * 5.3 + o) * 0.6 + Math.sin(t * 8.9 + o * 2.3) * 0.4) * amp;
    const L = tipOf(0.4), R = tipOf(2.9);
    uniforms.uFlex.value.set((flex.lift + breathe) * calm, flex.bank * calm, L * calm, R * calm);
    uniforms.uRipple.value.set((0.0022 + 0.0022 * fast + 0.0055 * air) * calm, phase);
    tipLocal.left.y = TIP[1] + (flex.lift + breathe - flex.bank + L) * SCALE;
    tipLocal.right.y = TIP[1] + (flex.lift + breathe + flex.bank + R) * SCALE;
  }

  function applyPalette(palette, lamps) {
    uniforms.uLamps.value.setRGB(1, 0.552, 0.254).multiplyScalar(lamps * (palette?.streetLights ?? 0)); // 0xffc48a, linear
    if (!palette?.sunColor || !Number.isFinite(palette.sunElevation)) return;
    // toward the shadow-casting light (which never sinks below 0.2 rad, see atmosphere/sky.js)
    sunFrom.sunElevation = Math.max(0.2, palette.sunElevation); sunFrom.sunAzimuth = palette.sunAzimuth;
    sunDirection(sunFrom, uniforms.uSunWorld.value);
  }
  const sunFrom = { sunElevation: 0.2, sunAzimuth: 0 };

  function setCrumple(k) {
    const next = THREE.MathUtils.clamp(k || 0, 0, 1);
    if (Math.abs(next - crumpleK) < 1e-4) return;
    crumpleK = next;
    uniforms.uCrumple.value = next;
    animate(0, 0, 0, 0);
  }

  animate(0, 11, 0, 0);
  const update = (dt, palette, { speed = 11, bank = 0, windLevel = 0, lamps = 0.16 } = {}) => {
    animate(dt || 0, speed, bank, windLevel);
    applyPalette(palette, lamps); // up over the roofs only a little lamplight reaches it; down with people, more
  };
  const api = {
    /** Self-driven life while someone else (story) owns the plane: flutter, palette. */
    tick(dt, palette, { speed = 9, bank = 0, windLevel = 0.15 } = {}) { update(dt, palette, { speed, bank, windLevel, lamps: 0.6 }); },
    setCrumple,
    get crumple() { return crumpleK; },
    reset() { setCrumple(0); },
  };
  group.userData.paper = api;
  /** update: speed m/s, bank rad, windLevel 0..1 */
  return { group, tipLocal, setCrumple, reset: api.reset, tick: api.tick, update };
}

// ---------------------------------------------------------------- wingtip vapour
// A breath of vapour off each wingtip in strong air: two short, soft-edged wisps that
// widen and dissolve. No core line: the profile is a gaussian, broken up by noise.
const TRAIL_N = 16; // samples per tip (~0.27 s, ends well before the chase camera)

export function createTrail(scene) {
  // one ribbon per wingtip, both in one geometry: 2 tips × TRAIL_N × 2 verts
  const count = 2 * TRAIL_N * 2;
  const pos = new Float32Array(count * 3);
  const data = new Float32Array(count * 3); // [alpha, across -1..1, along]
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
  geo.setAttribute('aVap', new THREE.BufferAttribute(data, 3));
  geo.setIndex(idx);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0xfff1c9) }, uOpacity: { value: 0 }, uNoise: { value: noiseTexture() } },
    vertexShader: /* glsl */`
      attribute vec3 aVap; varying vec3 vVap;
      void main() { vVap = aVap; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; uniform float uOpacity; uniform sampler2D uNoise; varying vec3 vVap;
      void main() {
        float n = texture2D(uNoise, vec2(vVap.z * 0.11, vVap.y * 0.09 + vVap.z * 0.02)).r;
        float across = vVap.y + (n - 0.5) * 0.9;
        float body = exp(-across * across * 5.0) * (1.0 - vVap.y * vVap.y) * smoothstep(0.25, 0.75, n + 0.15);
        gl_FragColor = vec4(uColor, vVap.x * uOpacity * body);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.name = 'plane-trail';
  scene.add(mesh);

  // ring buffers of preallocated points (no per-frame allocation)
  const ring = [0, 1].map(() => Array.from({ length: TRAIL_N }, () => new THREE.Vector3()));
  const dist = [new Float32Array(TRAIL_N), new Float32Array(TRAIL_N)]; // metres flown at each sample: the noise stays put in the air
  const head = [0, 0], filled = [0, 0];
  let opacity = 0;

  return {
    mesh,
    reset() { filled[0] = filled[1] = 0; opacity = 0; },
    update(dt, palette, tipL, tipR, strength) {
      opacity += (strength - opacity) * (1 - Math.exp(-dt * 2));
      mat.uniforms.uOpacity.value = opacity * 0.16;
      if (palette?.windRibbon) mat.uniforms.uColor.value.copy(palette.windRibbon);
      for (let k = 0; k < 2; k++) {
        const prev = head[k], tip = k === 0 ? tipL : tipR;
        head[k] = (prev + 1) % TRAIL_N;
        dist[k][head[k]] = filled[k] ? (dist[k][prev] + Math.min(5, ring[k][prev].distanceTo(tip))) % 9000 : 0;
        ring[k][head[k]].copy(tip);
        filled[k] = Math.min(TRAIL_N, filled[k] + 1);
      }
      mesh.visible = opacity > 0.01;
      if (!mesh.visible) return;
      for (let k = 0; k < 2; k++) {
        const n = filled[k];
        for (let i = 0; i < TRAIL_N; i++) {
          const j = (head[k] - Math.min(i, n - 1) + TRAIL_N) % TRAIL_N;
          const p = ring[k][j], vI = (k * TRAIL_N + i) * 2, q = i / (TRAIL_N - 1);
          const w = 0.03 + 0.16 * q;                       // it spreads as it slows
          const a = (1 - q) ** 1.5 * Math.min(1, i / 4) * (i < n ? 1 : 0);
          pos[vI * 3] = p.x; pos[vI * 3 + 1] = p.y + w; pos[vI * 3 + 2] = p.z;
          pos[vI * 3 + 3] = p.x; pos[vI * 3 + 4] = p.y - w; pos[vI * 3 + 5] = p.z;
          data[vI * 3] = data[vI * 3 + 3] = a;
          data[vI * 3 + 1] = 1; data[vI * 3 + 4] = -1;
          data[vI * 3 + 2] = data[vI * 3 + 5] = dist[k][j];
        }
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.aVap.needsUpdate = true;
    },
  };
}
