// Flora: trees, shrubs, flowers, grass and hedges, built into a shared Geo
// (merged per tile, so they cost no draw calls of their own).
//
// Trees come in species (plane, linden, a spreading broadleaf, blossoming
// cherry, poplar and conifer), picked from the layout's kind and seed (no new
// layout randomness). Near (lod 0): a tapered trunk with a root flare and
// buttress roots, limbs and twigs reaching up into the crown, and a crown of
// many leaf clumps whose normals lean toward the crown's (one soft volume, a
// leafy outline), each studded with leaf cards. Mid (lod 1): a few soft clumps
// on a simple trunk. Crowns, limbs and leaves sway with the breeze (aSway),
// more toward the top.
//
// Small plants: leaf cards with a folded midrib, five-petal flowers, stems,
// grass tufts; composed into potted plants, flower-box rows and clipped hedges.
import { mulberry32 } from '../core/rng.js';
import { lin, shade, mixRGB } from './builder.js';

const hexes = (a) => a.map(lin);
export const SPECIES = ['plane', 'linden', 'wide', 'cherry', 'poplar', 'conifer'];

const PAL = {
  plane: { leaf: hexes([0x5e8c46, 0x6a9a4e, 0x78a456, 0x527e40]), hi: lin(0xb4c870), bark: lin(0x857b66), bark2: lin(0xcbbf9c) },
  linden: { leaf: hexes([0x76a24e, 0x84ac56, 0x6a9444, 0x8eb45e]), hi: lin(0xc8d67c), bark: lin(0x5a4a3c) },
  wide: { leaf: hexes([0x6a8c4c, 0x77985a, 0x5e8044, 0x82a05a]), hi: lin(0xacc06e), bark: lin(0x5c4838) },
  cherry: { leaf: hexes([0xf2b8c6, 0xf6d2dc, 0xe89fb4, 0xfbe6ea, 0xf0a6bc]), hi: lin(0xfff4f6), bark: lin(0x4a3230), green: lin(0x7a9a50) },
  poplar: { leaf: hexes([0x5f8a4a, 0x6f9a52, 0x7aa258, 0x58804a]), hi: lin(0xbccb98), bark: lin(0x8c877c) },
  conifer: { leaf: hexes([0x2f5a44, 0x3a6a4c, 0x456f4e, 0x2a5040]), hi: lin(0x6e9060), bark: lin(0x5a3e30) },
};
const WARM = lin(0xffb070);
// foliage cards per species: leaf kind (the shader's cut, see LEAF_GLSL in
// materials.js), cards per near crown, card half size (m)
const FOLIAGE = {
  plane: { kind: 1, cards: 112, half: 0.6 },
  linden: { kind: 2, cards: 108, half: 0.56 },
  wide: { kind: 3, cards: 116, half: 0.6 },
  cherry: { kind: 4, cards: 108, half: 0.55 },
  poplar: { kind: 5, cards: 92, half: 0.48 },
};
const SOLID_FOLIAGE = [0.5, 0.5, 9]; // foliage lighting, no cut (a crown's core, mid crowns)
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** The species a layout tree grows as (deterministic from its kind and seed). */
export function speciesOf(t) {
  const q = (((t.seed ?? 0) * 2654435761) >>> 8) % 100;
  switch (t.kind) {
    case 'blossom': return 'cherry';
    case 'tall': return q < 34 ? 'conifer' : 'poplar';
    case 'wide': return 'wide';
    default: return q < 55 ? 'plane' : 'linden';
  }
}

/** Crown envelope (centre y, radii) and the fork height, inside the layout's h / r (colliders). */
function crownOf(sp, t) {
  const y = t.y ?? 0, H = t.h, R = t.r;
  let c;
  switch (sp) {
    case 'plane': c = { cy: y + H - R * 0.95, rx: R * 1.02, ry: R * 0.92, fork: y + H - R * 1.75, limbs: 4, n: 34 }; break;
    case 'linden': c = { cy: y + H - R * 1.1, rx: R * 0.9, ry: R * 1.1, fork: y + H - R * 1.95, limbs: 4, n: 34 }; break;
    case 'wide': c = { cy: y + H - R * 0.74, rx: R * 1.06, ry: R * 0.6, fork: y + H - R * 1.05, limbs: 5, n: 36 }; break;
    case 'cherry': c = { cy: y + H - R * 0.75, rx: R * 0.98, ry: R * 0.74, fork: y + H - R * 1.75, limbs: 4, n: 34 }; break;
    default: { // poplar: a tall narrow column
      const bot = y + Math.max(1.5, H * 0.2);
      c = { cy: (bot + y + H) / 2, rx: R * 0.56, ry: (y + H - bot) / 2, fork: bot + 0.5, limbs: 3, n: 30 };
    }
  }
  // keep the crown off the ground and the fork above head height
  const top = c.cy + c.ry, bot = Math.max(y + 1.7, c.cy - c.ry);
  c.cy = (top + bot) / 2; c.ry = (top - bot) / 2;
  c.fork = Math.max(y + 1.2, Math.min(c.fork, c.cy - c.ry * 0.3));
  return c;
}

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** Any two unit vectors across n. */
function basis(n) {
  const a = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm([n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]]);
  const w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
  return [u, w];
}

/**
 * A leaf: a pointed diamond from `base` along unit `dir`, facing `n`, its two
 * halves folded a little along the midrib (soft normals). sw: sway at the tip.
 */
export function leaf(P, base, dir, n, len, wid, sw = 0) {
  const s = norm([dir[1] * n[2] - dir[2] * n[1], dir[2] * n[0] - dir[0] * n[2], dir[0] * n[1] - dir[1] * n[0]]);
  const m = [base[0] + dir[0] * len * 0.42 + n[0] * len * 0.06, base[1] + dir[1] * len * 0.42 + n[1] * len * 0.06, base[2] + dir[2] * len * 0.42 + n[2] * len * 0.06];
  const tip = [base[0] + dir[0] * len, base[1] + dir[1] * len, base[2] + dir[2] * len];
  const l = [m[0] + s[0] * wid, m[1] + s[1] * wid, m[2] + s[2] * wid];
  const r = [m[0] - s[0] * wid, m[1] - s[1] * wid, m[2] - s[2] * wid];
  const nl = norm([n[0] + s[0] * 0.45, n[1] + s[1] * 0.45, n[2] + s[2] * 0.45]);
  const nr = norm([n[0] - s[0] * 0.45, n[1] - s[1] * 0.45, n[2] - s[2] * 0.45]);
  const k = P.swayK;
  P.triN(base, l, tip, n, nl, n, k, sw || k, sw || k);
  P.triN(base, tip, r, n, n, nr, k, sw || k, sw || k);
}

/**
 * A five-petal flower facing `up` (unit) at c, radius r: petals in `col`, a
 * small eye in `eye`. 6 triangles.
 */
export function flower(P, c, up, r, col, eye, spin = 0) {
  const [u, w] = basis(up);
  const at = (a, k) => [c[0] + (u[0] * Math.cos(a) + w[0] * Math.sin(a)) * k, c[1] + (u[1] * Math.cos(a) + w[1] * Math.sin(a)) * k, c[2] + (u[2] * Math.cos(a) + w[2] * Math.sin(a)) * k];
  const base = P.c;
  P.c = col;
  for (let i = 0; i < 5; i++) {
    const a = spin + (i / 5) * Math.PI * 2;
    // a cupped petal: its rim lifts a little toward `up`
    const p1 = at(a - 0.36, r), p2 = at(a + 0.36, r);
    p1[0] += up[0] * r * 0.25; p1[1] += up[1] * r * 0.25; p1[2] += up[2] * r * 0.25;
    p2[0] += up[0] * r * 0.25; p2[1] += up[1] * r * 0.25; p2[2] += up[2] * r * 0.25;
    P.triN(c, p1, p2, up, up, up);
  }
  P.c = eye;
  const lift = (p) => [p[0] + up[0] * r * 0.12, p[1] + up[1] * r * 0.12, p[2] + up[2] * r * 0.12];
  P.triN(lift(at(0.3, r * 0.32)), lift(at(2.4, r * 0.32)), lift(at(4.5, r * 0.32)), up, up, up);
  P.c = base;
}

/** A thin stem: one tapered triangle strip (two triangles) from a to b, facing `face`. */
export function stem(P, a, b, w, face) {
  const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  const s = norm([d[1] * face[2] - d[2] * face[1], d[2] * face[0] - d[0] * face[2], d[0] * face[1] - d[1] * face[0]]);
  const n = norm(face);
  P.triN([a[0] - s[0] * w, a[1] - s[1] * w, a[2] - s[2] * w], [a[0] + s[0] * w, a[1] + s[1] * w, a[2] + s[2] * w], b, n, n, n);
}

/** A tuft of grass blades (single triangles, leaning out) at x, y, z. */
export function grassTuft(P, x, y, z, h, col, rnd, blades = 6) {
  const base = P.c;
  for (let i = 0; i < blades; i++) {
    const a = rnd() * Math.PI * 2, lean = 0.25 + rnd() * 0.45, hh = h * (0.6 + rnd() * 0.5);
    const ca = Math.cos(a), sa = Math.sin(a);
    const w = 0.022 + rnd() * 0.012;
    const ox = (rnd() - 0.5) * 0.08, oz = (rnd() - 0.5) * 0.08;
    const n = norm([ca * 0.4, 0.7, sa * 0.4]);
    P.c = shade(col, 0.75 + rnd() * 0.5);
    P.triN([x + ox - sa * w, y, z + oz + ca * w], [x + ox + sa * w, y, z + oz - ca * w],
      [x + ox + ca * lean * hh, y + hh, z + oz + sa * lean * hh], n, n, n, 0, 0, P.swayK ? 0.05 : 0);
  }
  P.c = base;
}

// ------------------------------------------------------------------ trees
/** A crown face's colour: the clump's own tone, lighter toward the top, a sunlit tint up there. */
function crownLeafColor(pal, sp, c, h01, rr) {
  const k = (0.62 + 0.6 * h01) * (0.95 + 0.1 * rr());
  if (sp === 'cherry' && rr() < 0.08) return shade(pal.green, 0.8 + 0.4 * h01);
  return mixRGB(shade(c, k), pal.hi, Math.max(0, h01 - 0.55) * 0.5);
}

/** A broadleaf crown, limbs and trunk (near). */
function broadleafNear(P, t, sp, pal, r, K, lite = false) {
  const x = t.x, y = t.y ?? 0, z = t.z, R = t.r;
  const c = crownOf(sp, t);
  const k = R / 2.8;
  const r0 = 0.2 * k + 0.06;
  // ---- trunk: a gentle lean and S-curve, flaring into the roots
  const lx = (r() - 0.5) * 0.35, lz = (r() - 0.5) * 0.35;
  const fh = c.fork - y;
  const tp = (f, wob) => [x + lx * f + wob * Math.sin(f * 3.1), y + f * fh, z + lz * f + wob * 0.6 * Math.cos(f * 2.7)];
  const wob = (r() - 0.5) * 0.12;
  const trunk = [[x, y - 0.05, z], tp(0.12 / Math.max(1, fh) + 0.02, wob), tp(0.35, wob), tp(0.7, wob), tp(1, wob)];
  const trad = [r0 * 1.75, r0 * 1.15, r0 * 0.98, r0 * 0.86, r0 * 0.74];
  trunk[1][1] = y + 0.3;
  const barkFn = sp === 'plane'
    ? (i, j) => { const q = r(); return shade(q < 0.38 ? pal.bark2 : pal.bark, (0.85 + 0.25 * r()) * (i === 0 ? 0.82 : 1)); }
    : (i, j) => shade(pal.bark, (0.8 + 0.3 * r()) * (i === 0 ? 0.85 : 1) * (j % 3 === 0 ? 0.88 : 1));
  P.swayK = 0;
  P.tube(trunk, trad, lite ? 5 : 8, null, barkFn);
  // buttress roots spreading over the ground
  const nr = lite ? 2 : 4 + Math.floor(r() * 2);
  for (let i = 0; i < nr; i++) {
    const a = (i / nr) * Math.PI * 2 + r() * 0.6;
    const ca = Math.cos(a), sa = Math.sin(a);
    P.color(shade(pal.bark, 0.75 + 0.2 * r()));
    P.tube([[x + ca * r0 * 0.4, y + 0.5, z + sa * r0 * 0.4], [x + ca * r0 * 1.55, y + 0.12, z + sa * r0 * 1.55], [x + ca * r0 * (2.6 + r()), y - 0.03, z + sa * r0 * (2.6 + r())]],
      [r0 * 0.55, r0 * 0.32, r0 * 0.06], lite ? 3 : 4);
  }
  // ---- limbs from the fork up into the crown, each with a couple of twigs
  const F = trunk[trunk.length - 1];
  const rTop = trad[trad.length - 1];
  const nl = lite ? Math.min(3, c.limbs) : c.limbs;
  const rot = r() * 6.28;
  for (let i = 0; i < nl; i++) {
    const a = rot + (i / nl) * Math.PI * 2 + (r() - 0.5) * 0.7;
    const ca = Math.cos(a), sa = Math.sin(a);
    const reach = sp === 'poplar' ? 0.35 : 0.6;
    const E = [x + ca * c.rx * reach, c.cy + c.ry * (0.05 + r() * 0.35), z + sa * c.rx * reach];
    const M = [(F[0] + E[0]) / 2 + ca * c.rx * 0.12, (F[1] + E[1]) / 2 + 0.1, (F[2] + E[2]) / 2 + sa * c.rx * 0.12];
    P.color(shade(pal.bark, 0.85 + 0.2 * r()));
    P.tube([[F[0], F[1] - 0.25, F[2]], M, E], [rTop * 0.72, rTop * 0.45, rTop * 0.18], lite ? 4 : 5, [0, K * 0.25, K * 0.5]);
    for (const s of lite ? (i % 2 ? [] : [1]) : [-1, 1]) {
      const b = a + s * (0.5 + r() * 0.4);
      const T = [x + Math.cos(b) * c.rx * (0.75 + r() * 0.15), c.cy - c.ry * (0.2 + r() * 0.35), z + Math.sin(b) * c.rx * (0.75 + r() * 0.15)];
      P.tube([M, [(M[0] + T[0]) / 2, (M[1] + T[1]) / 2 + 0.15, (M[2] + T[2]) / 2], T], [rTop * 0.3, rTop * 0.16, 0.015], lite ? 3 : 4, [K * 0.25, K * 0.45, K * 0.65]);
    }
  }
  const glow = P.e;
  // ---- crown: foliage cards through the envelope (the deeper ones darker),
  // each cut into a cluster of this species' leaves in the shader: many
  // leaves, a ragged outline with sky through it, for four triangles a card
  const crown = { x, y: c.cy, z, rx: c.rx, ry: c.ry, rz: c.rx, k: 0.92 };
  const swayAt = (py) => K * (0.45 + 0.55 * Math.max(0, Math.min(1, (py - (c.cy - c.ry)) / (2 * c.ry))));
  const fol = (px, py, pz) => norm([(px - x) / (c.rx * c.rx), (py - c.cy) / (c.ry * c.ry), (pz - z) / (c.rx * c.rx)]);
  const seed = t.seed ?? 1;
  const yaw = r() * 6.28;
  const FO = FOLIAGE[sp];
  // a leafy inner shell (drawn with the species' leaves, nothing cut): the crown
  // reads full, sky only shows through the fringe of cards round it
  P.L = [0, 0, 10 + FO.kind];
  P.swayK = swayAt(c.cy);
  const sh = lite ? 0.66 : 0.74;
  P.clump(x, c.cy, z, c.rx * sh, c.ry * sh, c.rx * sh, 1, 0.16, seed + 5,
    (h) => shade(sp === 'cherry' ? pal.leaf[0] : mixRGB(pal.leaf[0], pal.leaf[1], 0.5), (sp === 'cherry' ? 0.95 : lite ? 0.88 : 0.8) + 0.14 * Math.max(0, Math.min(1, 0.5 + h / (2 * c.ry)))), crown);
  P.L = null;
  const n = Math.round(FO.cards * (lite ? (sp === 'poplar' ? 0.75 : 0.56) : 1));
  const half = FO.half * (lite ? 1.15 : 1);
  for (let i = 0; i < n; i++) {
    const vy = 1 - (2 * (i + 0.5)) / n;
    if (vy < -0.8 && sp !== 'poplar') continue; // an open underside: the limbs show
    const rad = Math.sqrt(1 - vy * vy), a = i * GOLDEN + yaw;
    // the cards: a fringe over the shell, packed, kept inside the envelope
    const kk = Math.min((lite ? 0.7 : 0.76) + r() * 0.26, Math.max(0.7, 1 - (half * 0.5) / Math.min(c.rx, c.ry * 1.3)));
    const px = x + Math.cos(a) * rad * c.rx * kk, py = c.cy + vy * c.ry * kk, pz = z + Math.sin(a) * rad * c.rx * kk;
    const o = fol(px, py, pz);
    const cn = norm([o[0] * 0.35 + (r() - 0.5) * 2, o[1] * 0.35 + (r() - 0.5) * 2 + 0.3, o[2] * 0.35 + (r() - 0.5) * 2]);
    const [u0, w0] = basis(cn);
    const sp0 = r() * 6.28, cs = Math.cos(sp0), sn = Math.sin(sp0);
    const hs = half * (0.8 + r() * 0.4);
    const u = [(u0[0] * cs + w0[0] * sn) * hs, (u0[1] * cs + w0[1] * sn) * hs, (u0[2] * cs + w0[2] * sn) * hs];
    const w = [(w0[0] * cs - u0[0] * sn) * hs, (w0[1] * cs - u0[1] * sn) * hs, (w0[2] * cs - u0[2] * sn) * hs];
    const cor = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [px + u[0] * p + w[0] * q, py + u[1] * p + w[1] * q, pz + u[2] * p + w[2] * q]);
    const nrm = cor.map((v) => { const f = fol(v[0], v[1], v[2]); return norm([f[0] * 0.8 + cn[0] * 0.2, f[1] * 0.8 + cn[1] * 0.2, f[2] * 0.8 + cn[2] * 0.2]); });
    const h01 = Math.max(0, Math.min(1, (py - (c.cy - c.ry)) / (2 * c.ry)));
    const tone = pal.leaf[Math.floor(r() * pal.leaf.length)];
    P.color(sp === 'cherry'
      ? (r() < 0.25 ? pal.hi : shade(tone, 0.95 + 0.25 * h01))
      : mixRGB(shade(tone, (0.8 + 0.3 * h01) * (0.92 + 0.16 * r())), pal.hi, Math.max(0, h01 - 0.6) * 0.3));
    // light through the outer leaves: a soft, warm translucency up top
    if (h01 > 0.45) P.emit(shade(mixRGB(tone, pal.hi, 0.5), 0.03 * h01), 0);
    P.card(cor, nrm, FO.kind, cor.map((v) => swayAt(v[1]) * 1.15));
    if (h01 > 0.45) P.e = glow;
  }
  P.swayK = 0;
  return c;
}

/** A conifer (near): a straight trunk and whorls of drooping sprays around cone cores. */
function coniferNear(P, t, pal, r, K, lite = false) {
  const x = t.x, y = t.y ?? 0, z = t.z, H = t.h, R = t.r;
  const r0 = 0.2 * (R / 2.8) + 0.06;
  P.swayK = 0;
  P.tube([[x, y - 0.05, z], [x, y + 0.3, z], [x, y + H * 0.5, z], [x, y + H * 0.93, z]], [r0 * 1.6, r0 * 1.05, r0 * 0.6, 0.04], 7, [0, 0, K * 0.4, K],
    (i, j) => shade(pal.bark, (0.8 + 0.3 * r()) * (i === 0 ? 0.85 : 1)));
  P.L = SOLID_FOLIAGE;
  const y0 = y + 1.1, y1 = y + H - 0.5;
  const nw = Math.max(lite ? 4 : 5, Math.round((y1 - y0) / (lite ? 1.5 : 1.05)));
  let rot = r() * 6.28;
  for (let w = 0; w < nw; w++) {
    const f = w / (nw - 1);
    const hy = y0 + f * (y1 - y0);
    const rr = R * 0.92 * Math.pow(1 - f, 0.95) + 0.28;
    const sw = K * (0.2 + 0.8 * f);
    P.swayK = sw;
    // the dark cone core
    P.color(shade(pal.leaf[3], 0.7 + 0.2 * f));
    P.cyl(x, hy - 0.4, z, rr * 0.52, rr * 0.14, 1.05, 7, false);
    const m = Math.max(5, 9 - Math.floor(f * 4));
    rot += GOLDEN;
    for (let s = 0; s < m; s++) {
      for (const layer of [0, 1]) {
        const a = rot + ((s + layer * 0.5) / m) * Math.PI * 2 + (r() - 0.5) * 0.3;
        const ca = Math.cos(a), sa = Math.sin(a);
        const L = rr * (layer ? 0.85 : 1) * (0.85 + r() * 0.25);
        const yb = hy - layer * 0.22;
        const B = [x + ca * 0.08, yb + 0.08, z + sa * 0.08];
        const T = [x + ca * L, yb - L * (0.3 + layer * 0.12), z + sa * L];
        const M = [x + ca * L * 0.55, yb + L * 0.02 - layer * 0.05, z + sa * L * 0.55];
        const wid = L * 0.24;
        const sx = -sa * wid, sz = ca * wid;
        const nUp = norm([ca * 0.55, 0.85, sa * 0.55]), nOut = norm([ca, 0.35, sa]);
        const n = layer ? nOut : nUp;
        const tip = mixRGB(pal.leaf[Math.floor(r() * pal.leaf.length)], pal.hi, 0.18 + 0.2 * f);
        P.color(shade(pal.leaf[Math.floor(r() * pal.leaf.length)], 0.8 + 0.3 * f));
        P.triN(B, [M[0] + sx, M[1], M[2] + sz], T, n, n, n, sw * 0.3, sw, sw * 1.3);
        P.color(tip);
        P.triN(B, T, [M[0] - sx, M[1], M[2] - sz], n, n, n, sw * 0.3, sw * 1.3, sw);
      }
    }
  }
  // the leader
  P.swayK = K;
  P.color(shade(pal.leaf[1], 1.05));
  P.cyl(x, y + H - 0.9, z, 0.32, 0.0, 0.95, 6, false);
  P.swayK = 0;
}

/** Mid detail: a simple trunk and a few soft clumps (or stacked cones). */
function treeMid(P, t, sp, pal, r, K) {
  const x = t.x, y = t.y ?? 0, z = t.z, H = t.h, R = t.r;
  const k = R / 2.8;
  P.color(shade(pal.bark, 0.95));
  if (sp === 'conifer') {
    P.cyl(x, y, z, 0.2 * k + 0.05, 0.08, H * 0.5, 5, false);
    P.L = SOLID_FOLIAGE;
    for (let i = 0; i < 4; i++) {
      const f = i / 4;
      P.swayK = K * (0.3 + 0.7 * f);
      P.color(shade(pal.leaf[i % pal.leaf.length], 0.85 + 0.25 * f));
      const rr = R * 0.95 * (1 - f * 0.8) + 0.2;
      P.cyl(x, y + 1.1 + f * (H - 1.6), z, rr, rr * 0.15, (H - 1.1) * 0.42, 7, false);
    }
    P.swayK = 0;
    return;
  }
  const c = crownOf(sp, t);
  P.cyl(x, y, z, 0.2 * k + 0.05, 0.12 * k + 0.03, Math.max(1.2, c.fork - y + 0.6), 5, false);
  const crown = { x, y: c.cy, z, rx: c.rx, ry: c.ry, rz: c.rx, k: 0.88 };
  const n = 7, yaw = r() * 6.28;
  P.L = SOLID_FOLIAGE;
  const cr = Math.sqrt((c.rx * c.rx * 2 + c.ry * c.ry) / 3) * 0.55;
  P.swayK = K * 0.7;
  P.clump(x, c.cy, z, c.rx * 0.7, c.ry * 0.7, c.rx * 0.7, 0, 0.1, (t.seed ?? 1) + 5, (h, rr) => shade(pal.leaf[0], 0.6), crown);
  for (let i = 0; i < n; i++) {
    const vy = 1 - (2 * (i + 0.5)) / n, rad = Math.sqrt(1 - vy * vy), a = i * GOLDEN + yaw;
    const px = x + Math.cos(a) * rad * c.rx * 0.62, py = c.cy + vy * c.ry * 0.62, pz = z + Math.sin(a) * rad * c.rx * 0.62;
    const h01 = (vy + 1) / 2;
    P.swayK = K * (0.45 + 0.55 * h01);
    const tone = pal.leaf[i % pal.leaf.length];
    P.clump(px, py, pz, cr, cr * 0.86, cr, 0, 0.2, ((t.seed ?? 1) * 17 + i) >>> 0,
      (h, rr) => crownLeafColor(pal, sp, tone, Math.max(0, Math.min(1, h01 + h / (2 * c.ry))), rr), crown);
  }
  P.swayK = 0;
}

/**
 * A layout tree ({x, y, z, h, r, kind, seed, plaza?}) into P at a detail level
 * (0 near, 1 mid). Records a 'blossoms' anchor for blossom trees. opts.lite (near
 * only): a lighter crown (fewer, faceted clumps) for tiles dense with trees (the park).
 */
export function buildTree(P, t, lod = 0, opts = {}) {
  const r = mulberry32(((t.seed ?? 0) + 11) >>> 0);
  const sp = speciesOf(t);
  const pal = PAL[sp];
  // the crown leans and stirs with the breeze (props shader); taller trees more
  const K = Math.min(0.45, 0.12 + t.h * 0.025) * (sp === 'conifer' ? 0.6 : sp === 'poplar' ? 1.15 : 1);
  P.s = [0, r() * 6.28];
  // a faint glow so canopies keep their colour at blue hour; plaza trees are
  // lit warm from below by the string lights
  P.emit(t.plaza ? shade(mixRGB(WARM, pal.leaf[0], 0.6), 0.008) : shade(pal.leaf[0], 0.015), 1);
  if (lod >= 1) treeMid(P, t, sp, pal, r, K);
  else if (sp === 'conifer') coniferNear(P, t, pal, r, K, !!opts.lite);
  else {
    broadleafNear(P, t, sp, pal, r, K, !!opts.lite);
    if (!opts.lite && (t.y ?? 0) > 0.15 && (t.y ?? 0) < 0.3) lawnBase(P, t, r); // a park lawn: grass and wildflowers round the foot
  }
  P.swayK = 0;
  P.L = null;
  P.emit(null);
  if (t.kind === 'blossom') P.anchor('blossoms', [t.x, (t.y ?? 0) + t.h - t.r, t.z, t.r]);
}

const GRASS = lin(0x6f8f48);
const WILD = hexes([0xf4f0e8, 0xf2d04a, 0xb48ad8, 0xf2a0b4]);
const EYE = lin(0xe8b830);

/** Grass tufts and a few wildflowers round a park tree's foot. */
function lawnBase(P, t, r, lite = false) {
  const y = t.y ?? 0;
  P.emit(null);
  P.swayK = 0.04;
  for (let i = 0; i < (lite ? 3 : 9); i++) {
    const a = r() * 6.28, d = 0.45 + r() * t.r * 0.7;
    grassTuft(P, t.x + Math.cos(a) * d, y, t.z + Math.sin(a) * d, 0.22 + r() * 0.18, GRASS, r, 5);
  }
  for (let i = 0; i < (lite ? 1 : 4); i++) {
    const a = r() * 6.28, d = 0.6 + r() * t.r * 0.8;
    const fx = t.x + Math.cos(a) * d, fz = t.z + Math.sin(a) * d, fh = 0.14 + r() * 0.12;
    P.color(shade(GRASS, 0.8));
    stem(P, [fx, y, fz], [fx, y + fh, fz], 0.012, [Math.cos(a), 0, Math.sin(a)]);
    flower(P, [fx, y + fh, fz], norm([(r() - 0.5) * 0.5, 1, (r() - 0.5) * 0.5]), 0.045 + r() * 0.02, WILD[Math.floor(r() * WILD.length)], EYE, r() * 6);
  }
  P.swayK = 0;
}

// ------------------------------------------------------------------ plants
export const LEAF_GREENS = hexes([0x4e7a3e, 0x5d8a46, 0x6f9a4e, 0x3f6a3a, 0x86a852]);
export const BLOOMS = hexes([0xe86a7a, 0xf2c14e, 0xf4f0e8, 0xd36ab0, 0xff9a5c, 0xa77ad8, 0xf2a0b4]);
const EYES = hexes([0xf2d04a, 0x6a4a2a, 0xf2e8c0]);

/**
 * A leafy plant (a shrub, a geranium, a fern) on the ground or in a pot:
 * a soft core, leaves on stalks fanning out and up, and flowers on stems.
 * o: {r (radius), h (height), greens, blooms (null: no flowers), flowers (count),
 *     seed, sway, lod (1: fewer leaves, no stems), shape: 'mound' | 'spiky' | 'ball'}
 */
export function plant(P, x, y, z, o = {}) {
  const r = mulberry32(((o.seed ?? 1) * 7919 + 13) >>> 0);
  const R = o.r ?? 0.35, Hh = o.h ?? R * 1.1;
  const greens = o.greens ?? LEAF_GREENS;
  const lod = o.lod ?? 0;
  const sw = o.sway ?? 0.05;
  const shape = o.shape ?? 'mound';
  const base = P.c;
  P.swayK = sw * 0.5;
  if (shape === 'ball') {
    // a clipped ball (topiary): a solid leafy core and three crossed foliage
    // cards (cut into small leaves in the shader) for a soft, leafy outline
    const cy = y + Hh;
    const crown = { x, y: cy, z, rx: R, ry: R, rz: R, k: 0.9 };
    P.L = SOLID_FOLIAGE;
    P.clump(x, cy, z, R * 0.86, R * 0.84, R * 0.86, 0, 0.12, (o.seed ?? 1) * 13,
      (h, rr) => shade(greens[Math.floor(rr() * greens.length)], 0.8 + 0.5 * Math.max(0, 0.5 + h / R)), crown);
    P.L = null;
    if (!lod) {
      const rot = r() * 3.14;
      const ax = [[Math.cos(rot), 0, Math.sin(rot)], [-Math.sin(rot), 0, Math.cos(rot)], [0, 1, 0]];
      for (let i = 0; i < 3; i++) {
        const u = ax[i], w = ax[(i + 1) % 3];
        const h = R * 1.08;
        const cor = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [x + (u[0] * p + w[0] * q) * h, cy + (u[1] * p + w[1] * q) * h, z + (u[2] * p + w[2] * q) * h]);
        const nrm = cor.map((v) => norm([v[0] - x, v[1] - cy + R * 0.3, v[2] - z]));
        P.color(shade(greens[Math.floor(r() * greens.length)], 1.05 + 0.15 * r()));
        P.card(cor, nrm, 5, cor.map(() => sw * 0.6));
      }
    }
    P.c = base; P.swayK = 0;
    return;
  }
  // the core: a soft leafy clump (foliage lit), then leaves: two crossed
  // foliage cards for a mound (cut into leaves in the shader), blades for a spiky one
  const crown = { x, y: y + Hh * 0.45, z, rx: R, ry: Hh * 0.55, rz: R, k: 0.8 };
  P.L = SOLID_FOLIAGE;
  P.clump(x, y + Hh * 0.4, z, R * 0.62, Hh * 0.42, R * 0.62, 0, 0.25, (o.seed ?? 1) * 7,
    (h, rr) => shade(greens[Math.floor(rr() * greens.length)], 0.66 + rr() * 0.25), crown);
  P.L = null;
  if (shape === 'spiky') {
    const nl = lod ? 4 : 11;
    for (let i = 0; i < nl; i++) {
      const a = i * GOLDEN * 1.7 + r() * 0.5;
      const el = 0.9 + r() * 0.5;
      const ca = Math.cos(a), sa = Math.sin(a);
      const dir = norm([ca * Math.cos(el), Math.sin(el), sa * Math.cos(el)]);
      const b = [x + ca * R * 0.15, y + Hh * (0.25 + r() * 0.35), z + sa * R * 0.15];
      const n = norm([-dir[0] * Math.sin(el) * 0.6, Math.cos(el) * 0.8 + 0.3, -dir[2] * Math.sin(el) * 0.6]);
      const L = Hh * 0.9 * (0.75 + r() * 0.4);
      P.color(shade(greens[Math.floor(r() * greens.length)], 0.85 + 0.35 * Math.sin(el)));
      leaf(P, b, dir, n, L, L * 0.09, sw);
    }
  } else if (!lod) {
    const rot = r() * 3.14;
    for (let i = 0; i < 2; i++) {
      const a = rot + i * 1.5708, ca = Math.cos(a), sa = Math.sin(a);
      const hw = R * 1.05, cy = y + Hh * 0.55, hh = Hh * 0.62;
      const cor = [[x - ca * hw, cy - hh, z - sa * hw], [x + ca * hw, cy - hh, z + sa * hw], [x + ca * hw, cy + hh, z + sa * hw], [x - ca * hw, cy + hh, z - sa * hw]];
      const nrm = cor.map((v) => norm([v[0] - x, (v[1] - y) * 0.8, v[2] - z]));
      P.color(shade(greens[Math.floor(r() * greens.length)], 1.0 + 0.2 * r()));
      P.card(cor, nrm, 2, [0, 0, sw, sw]);
    }
  }
  // flowers on stems, above the leaves
  if (o.blooms && (o.flowers ?? 5) > 0) {
    const nf = lod ? Math.min(2, o.flowers ?? 5) : Math.min(4, o.flowers ?? 5);
    const bl = o.blooms;
    const c1 = bl[Math.floor(r() * bl.length)], c2 = r() < 0.6 ? c1 : bl[Math.floor(r() * bl.length)];
    for (let i = 0; i < nf; i++) {
      const a = r() * 6.28, d = R * (0.1 + r() * 0.65);
      const fx = x + Math.cos(a) * d, fz = z + Math.sin(a) * d, fy = y + Hh * (0.8 + r() * 0.35);
      P.swayK = sw;
      if (!lod) {
        P.color(shade(greens[0], 0.85));
        stem(P, [x + Math.cos(a) * d * 0.3, y + Hh * 0.35, z + Math.sin(a) * d * 0.3], [fx, fy, fz], 0.012, [Math.cos(a), 0.2, Math.sin(a)]);
      }
      const up = norm([Math.cos(a) * 0.35 * d / R, 1, Math.sin(a) * 0.35 * d / R]);
      const fr = (o.bloomR ?? 0.055) * (0.8 + r() * 0.4);
      flower(P, [fx, fy, fz], up, fr, i % 2 ? c1 : c2, EYES[Math.floor(r() * EYES.length)], r() * 6);
      if (!lod && r() < 0.25) flower(P, [fx + 0.03, fy - 0.04, fz - 0.03], up, fr * 0.8, i % 2 ? c2 : c1, EYES[0], r() * 6);
    }
  }
  P.c = base; P.swayK = 0;
}

/**
 * The plants in a window flower box: low leafy mounds along it, leaves trailing
 * over the front lip, and blossoms in one or two colours. Box frame: centre
 * (x, y top of the soil, z), along (ex, ez), out (nx, nz), half length hl.
 */
export function boxPlants(P, x, y, z, ex, ez, nx, nz, hl, seed, fa, fb, lod = 0, greens = LEAF_GREENS) {
  const r = mulberry32((seed * 2654435761 + 7) >>> 0);
  const base = P.c;
  const nm = 1;
  P.swayK = 0.03; P.s = [0, r() * 6.28];
  for (let i = 0; i < nm; i++) {
    const o = (nm === 1 ? 0 : (i / (nm - 1) - 0.5) * 1.3) * hl;
    const g = greens[Math.floor(r() * greens.length)];
    P.color(g);
    P.L = SOLID_FOLIAGE;
    P.clump(x + ex * o, y + 0.06, z + ez * o, hl / nm * 0.85 + 0.04, 0.15, hl / nm * 0.85 + 0.04, 0, 0.22, seed * 5 + i,
      (h, rr) => shade(g, 0.7 + rr() * 0.25 + h * 2.2), null);
    P.L = null;
  }
  if (!lod) {
    // trailing foliage over the front lip: two leaf cards, cut into leaves in the shader
    for (let i = 0; i < 2; i++) {
      const o = (i - 0.5) * hl * 0.9;
      const cx = x + ex * o + nx * 0.12, cz = z + ez * o + nz * 0.12;
      const hw = hl * 0.42, dy = 0.2;
      const cor = [[cx - ex * hw + nx * 0.04, y - dy, cz - ez * hw + nz * 0.04], [cx + ex * hw + nx * 0.04, y - dy, cz + ez * hw + nz * 0.04],
        [cx + ex * hw, y + 0.16, cz + ez * hw], [cx - ex * hw, y + 0.16, cz - ez * hw]];
      const nn = norm([nx, 0.5, nz]);
      P.color(shade(greens[Math.floor(r() * greens.length)], 1.0 + r() * 0.2));
      P.card(cor, [nn, nn, nn, nn], 2, [0.03, 0.03, 0.02, 0.02]);
    }
  }
  const nf = lod ? 1 : 4;
  for (let i = 0; i < nf; i++) {
    const o = (r() - 0.5) * 1.8 * hl;
    const up = norm([nx * 0.45 + (r() - 0.5) * 0.3, 1, nz * 0.45 + (r() - 0.5) * 0.3]);
    flower(P, [x + ex * o + nx * (r() * 0.08), y + 0.17 + r() * 0.08, z + ez * o + nz * (r() * 0.08)], up, 0.05 + r() * 0.025, r() < 0.5 ? fa : fb, EYES[0], r() * 6);
  }
  P.c = base; P.swayK = 0;
}

/** A terracotta pot (rim, foot, a little soil) with a plant in it. pot: {r, h, col}. */
export function pottedPlant(P, x, y, z, pot, o) {
  const pr = pot.r ?? 0.2, ph = pot.h ?? 0.32;
  const col = pot.col ?? lin(0xb4643c);
  const ps = o?.lod ? 6 : 7;
  P.swayK = 0;
  P.color(shade(col, 0.8));
  P.cyl(x, y, z, pr * 0.78, pr * 0.82, 0.04, ps, false);                 // foot
  P.color(col);
  P.cyl(x, y + 0.04, z, pr * 0.8, pr, ph - 0.1, ps, false);              // body
  P.color(shade(col, 1.12));
  P.cyl(x, y + ph - 0.06, z, pr * 1.1, pr * 1.1, 0.06, ps, true);        // rolled rim (soil on its cap)
  P.color(lin(0x3a2c22));
  P.cyl(x, y + ph, z, pr * 0.95, pr * 0.95, 0.005, ps, true);
  plant(P, x, y + ph, z, { r: pr * 1.6, h: pr * 1.8, ...o });
}

/**
 * A clipped hedge: a leafy body and rounded top (small leaves, from the shader)
 * and leaf-cluster cards over its faces and top. Centre (x, z) on ground y, along (ax, az).
 */
export function hedge(P, x, y, z, ax, az, ha, hb, h, seed, lod = 0) {
  const r = mulberry32((seed * 2246822519 + 3) >>> 0);
  const bx = -az, bz = ax;
  const g = LEAF_GREENS;
  const base = mixRGB(g[1], g[0], 0.5);
  P.swayK = 0;
  // a clipped body drawn with small leaves (a leafy shell, nothing cut), a
  // rounded leafy top, and leaf-cluster cards breaking the faces and the outline
  P.L = [0, 0, 12];
  P.color(shade(base, 0.85));
  P.box(x, z, ax, az, ha - 0.06, hb - 0.06, y, y + h - 0.16, null);
  const n = Math.max(2, Math.round(ha / 0.6));
  P.swayK = 0.02;
  const crown = { x, y: y + h * 0.5, z, rx: Math.max(ha, hb), ry: h * 0.6, rz: Math.max(ha, hb), k: 0.5 };
  for (let i = 0; i < n; i++) {
    const o = (i / (n - 1) - 0.5) * (ha * 2 - hb);
    P.clump(x + ax * o, y + h - 0.2, z + az * o, ha / n + hb * 0.4, 0.24, hb * 0.98, 0, 0.12, seed * 11 + i,
      (hh) => shade(base, 0.95 + hh), crown);
  }
  P.L = null;
  if (lod) { P.swayK = 0; return; }
  const per = Math.max(2, Math.round(ha * 2.2));
  for (const s of [-1, 1]) {
    for (let i = 0; i < per; i++) {
      const o = ((i + 0.5) / per - 0.5) * 2 * (ha - 0.2) + (r() - 0.5) * 0.2;
      const cy = y + h * (0.35 + r() * 0.5), hw = 0.42, hh = 0.36;
      // a card leaning out of the face, a little twisted
      const t = (r() - 0.5) * 0.6;
      const cx = x + ax * o + bx * s * (hb + 0.02), cz = z + az * o + bz * s * (hb + 0.02);
      const ux = ax * Math.cos(t) + bx * s * Math.sin(t) * 0.5, uz = az * Math.cos(t) + bz * s * Math.sin(t) * 0.5;
      const cor = [[cx - ux * hw, cy - hh, cz - uz * hw], [cx + ux * hw, cy - hh, cz + uz * hw],
        [cx + ux * hw + bx * s * 0.12, cy + hh, cz + uz * hw + bz * s * 0.12], [cx - ux * hw + bx * s * 0.12, cy + hh, cz - uz * hw + bz * s * 0.12]];
      const nn = norm([bx * s, 0.3, bz * s]);
      P.color(shade(g[Math.floor(r() * g.length)], 0.95 + 0.2 * r()));
      P.card(cor, [nn, nn, nn, nn], 2, [0, 0, 0.02, 0.02]);
    }
  }
  for (let i = 0; i < per; i++) {
    const o = ((i + 0.5) / per - 0.5) * 2 * (ha - 0.15);
    const cx = x + ax * o, cz = z + az * o, cy = y + h - 0.02;
    const hw = 0.45, hd = hb + 0.06;
    const cor = [[cx - ax * hw - bx * hd, cy, cz - az * hw - bz * hd], [cx + ax * hw - bx * hd, cy, cz + az * hw - bz * hd],
      [cx + ax * hw + bx * hd, cy + 0.06, cz + az * hw + bz * hd], [cx - ax * hw + bx * hd, cy + 0.06, cz - az * hw + bz * hd]];
    const nn = [0, 1, 0];
    P.color(shade(g[Math.floor(r() * g.length)], 1.05 + 0.15 * r()));
    P.card(cor, [nn, nn, nn, nn], 2, [0.02, 0.02, 0.02, 0.02]);
  }
  P.swayK = 0;
}
