// Flora: trees, shrubs, flowers, grass and hedges, built into a shared Geo
// (merged per tile, so they cost no draw calls of their own).
//
// Trees come in species (plane, linden, a spreading broadleaf, blossoming
// cherry, poplar and spruce), picked from the layout's kind and seed (no new
// layout randomness). A tree is a skeleton first: a trunk with a root flare and
// bark, a leader, and a limb out to each of its ten or so boughs. Each bough is
// a fan of leafy sprays (cards cut from leafAtlas.js) round a dark heart, so a
// crown is a cluster of boughs with sky between them. Every level of detail
// grows from the same skeleton: a far tree has fewer, larger sprays, not another
// shape. Light through the leaves, bark and motion live in shaders/foliage.js.
//
// Small plants use the same sprays, with blades, five-petal flowers and stems;
// composed into potted plants, flower-box rows and clipped hedges.
import { mulberry32 } from '../core/rng.js';
import { lin, shade, mixRGB } from './builder.js';

const hexes = (a) => a.map(lin);
export const SPECIES = ['plane', 'linden', 'wide', 'cherry', 'poplar', 'conifer'];

// Leaf reflectance in linear light: real foliage is dark (0.03-0.12) and greyer than one
// remembers it. The gold of an evening tree is light coming through (shaders/foliage.js).
const PAL = {
  plane: { leaf: [[0.0806, 0.122, 0.0364], [0.0962, 0.135, 0.0442], [0.065, 0.107, 0.0338]], bark: [1, 1, 1], kind: 1, wood: 21 },
  linden: { leaf: [[0.065, 0.117, 0.0312], [0.0832, 0.133, 0.0364], [0.052, 0.0962, 0.0312]], bark: lin(0x756c62), kind: 2, wood: 22 },
  wide: { leaf: [[0.0572, 0.091, 0.0338], [0.0728, 0.104, 0.039], [0.0468, 0.078, 0.0312]], bark: lin(0x6c645b), kind: 3, wood: 22 },
  cherry: { leaf: [[0.7, 0.55, 0.53], [0.74, 0.62, 0.59], [0.66, 0.47, 0.47]], bark: lin(0x6a5b55), kind: 4, wood: 23 },
  poplar: { leaf: [[0.052, 0.082, 0.032], [0.064, 0.094, 0.038], [0.044, 0.07, 0.03]], bark: lin(0x8a8478), kind: 5, wood: 24 },
  conifer: { leaf: [[0.042, 0.066, 0.036], [0.05, 0.076, 0.038], [0.036, 0.058, 0.036]], bark: lin(0x64544a), kind: 6, wood: 24 },
};
const WARM = lin(0xffb070);
const BLADE = [0.5, 0, 9]; // leaf light, no cut: blades, petals, small leaves
const GRASS_CARD = 7;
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

/**
 * Crown envelope (centre y, radii), the fork height, and how its boughs grow, inside
 * the layout's h / r (colliders). n: boughs; cr: a bough's radius against the crown's;
 * out: how far out the boughs sit; droop: the lean of the low sprays; up: of the high ones;
 * core: how solid the dark inside of a bough is (0: none).
 */
function crownOf(sp, t) {
  const y = t.y ?? 0, H = t.h, R = t.r;
  let c;
  switch (sp) {
    case 'plane': c = { cy: y + H - R * 1.02, rx: R * 0.98, ry: R * 1.02, fork: y + H - R * 1.85, n: 10, cr: 0.5, out: 0.6, droop: 0.45, up: 0.25, core: 0.42 }; break;
    case 'linden': c = { cy: y + H - R * 1.16, rx: R * 0.86, ry: R * 1.16, fork: y + H - R * 2.0, n: 10, cr: 0.51, out: 0.55, droop: 0.55, up: 0.45, core: 0.46 }; break;
    case 'wide': c = { cy: y + H - R * 0.78, rx: R * 1.06, ry: R * 0.74, fork: y + H - R * 1.2, n: 10, cr: 0.47, out: 0.64, droop: 0.25, up: 0.1, core: 0.42 }; break;
    case 'cherry': c = { cy: y + H - R * 0.82, rx: R * 1.0, ry: R * 0.8, fork: y + H - R * 1.75, n: 10, cr: 0.42, out: 0.68, droop: 0.4, up: 0.2, core: 0 }; break;
    default: { // poplar: a tall narrow column of upswept boughs
      const bot = y + Math.max(1.5, H * 0.18);
      c = { cy: (bot + y + H) / 2, rx: R * 0.5, ry: (y + H - bot) / 2, fork: bot + 0.3, n: 10, cr: 0.62, out: 0.5, droop: -0.5, up: 1.1, core: 0.42 };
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
  const k = P.swayK, L = P.L;
  P.L ??= BLADE;
  P.triN(base, l, tip, n, nl, n, k, sw || k, sw || k);
  P.triN(base, tip, r, n, n, nr, k, sw || k, sw || k);
  P.L = L;
}

/**
 * A five-petal flower facing `up` (unit) at c, radius r: petals in `col`, a
 * small eye in `eye`. 6 triangles.
 */
export function flower(P, c, up, r, col, eye, spin = 0) {
  const [u, w] = basis(up);
  const at = (a, k) => [c[0] + (u[0] * Math.cos(a) + w[0] * Math.sin(a)) * k, c[1] + (u[1] * Math.cos(a) + w[1] * Math.sin(a)) * k, c[2] + (u[2] * Math.cos(a) + w[2] * Math.sin(a)) * k];
  const base = P.c, L = P.L;
  P.L ??= BLADE; // petals pass light
  for (let i = 0; i < 5; i++) {
    const a = spin + (i / 5) * Math.PI * 2;
    // a cupped petal: its rim lifts a little toward `up`
    const p1 = at(a - 0.36, r), p2 = at(a + 0.36, r);
    p1[0] += up[0] * r * 0.25; p1[1] += up[1] * r * 0.25; p1[2] += up[2] * r * 0.25;
    p2[0] += up[0] * r * 0.25; p2[1] += up[1] * r * 0.25; p2[2] += up[2] * r * 0.25;
    P.c = shade(col, i % 2 ? 0.84 : 0.96); // no two petals quite alike
    P.triN(c, p1, p2, up, up, up);
  }
  P.c = eye;
  const lift = (p) => [p[0] + up[0] * r * 0.12, p[1] + up[1] * r * 0.12, p[2] + up[2] * r * 0.12];
  P.triN(lift(at(0.3, r * 0.32)), lift(at(2.4, r * 0.32)), lift(at(4.5, r * 0.32)), up, up, up);
  P.c = base; P.L = L;
}

/** A thin stem: one tapered triangle strip (two triangles) from a to b, facing `face`. */
export function stem(P, a, b, w, face) {
  const d = norm([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  const s = norm([d[1] * face[2] - d[2] * face[1], d[2] * face[0] - d[0] * face[2], d[0] * face[1] - d[1] * face[0]]);
  const n = norm(face);
  const L = P.L;
  P.L ??= BLADE;
  P.triN([a[0] - s[0] * w, a[1] - s[1] * w, a[2] - s[2] * w], [a[0] + s[0] * w, a[1] + s[1] * w, a[2] + s[2] * w], b, n, n, n);
  P.L = L;
}

/**
 * A tuft of long grass at x, y, z, h high: blades and seed heads cut from the atlas, on
 * one card (two crossed for a thick tuft of more than 6 blades).
 */
export function grassTuft(P, x, y, z, h, col, rnd, blades = 6) {
  const a0 = rnd() * Math.PI, hh = h * (0.9 + rnd() * 0.5);
  const g = col, v = 0.85 + rnd() * 0.4;
  const c1 = shade([g[0] * (1 + rnd() * 0.3), g[1], g[2]], v * 1.15), c0 = shade(g, v * 0.8);
  for (let i = 0; i < (blades > 6 ? 2 : 1); i++) {
    const a = a0 + i * 1.5, ca = Math.cos(a), sa = Math.sin(a);
    const d = norm([-sa * (rnd() - 0.5) * 0.5, 1, ca * (rnd() - 0.5) * 0.5]);
    sprayCard(P, [x, y - 0.02, z], d, hh, hh * 0.55, [-sa, 0, ca], () => [0, 1, 0], GRASS_CARD, c0, c1, 0.001, P.swayK ? Math.max(P.swayK, 0.06) : 0, rnd() < 0.5 ? 1 : -1);
  }
}

/** A given green brought down to what a leaf really reflects (callers pass brighter ones). */
function natural(c) {
  const l = c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1, k = Math.min(1, 0.1 / Math.max(l, 1e-4));
  const m = l * k * 0.22;
  return [c[0] * k * 0.78 + m, c[1] * k * 0.78 + m, c[2] * k * 0.62 + m * 0.7];
}

// ------------------------------------------------------------------ trees
/**
 * A bark tube through points: like Geo.tube, but carrying bark coordinates (round the
 * stem, along it) and its bark kind. lobe(i, a): a radius factor by ring and angle
 * (the root flare). aLeaf's u closes on a whole number of repeats: no seam.
 */
function bark(P, pts, rad, seg, sway, kind, lobe = null) {
  const n = pts.length, rings = [];
  const reps = Math.max(1, Math.round(rad[0] * 5));
  let ux = 1, uy = 0, uz = 0, len = 0;
  for (let i = 0; i < n; i++) {
    const p = pts[Math.min(n - 1, i + 1)], q = pts[Math.max(0, i - 1)], c = pts[i];
    let tx = p[0] - q[0], ty = p[1] - q[1], tz = p[2] - q[2];
    const tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl; tz /= tl;
    if (i === 0 && Math.abs(tx) > 0.8) { ux = 0; uz = 1; }
    const d = ux * tx + uy * ty + uz * tz;
    ux -= tx * d; uy -= ty * d; uz -= tz * d;
    const ul = Math.hypot(ux, uy, uz) || 1;
    ux /= ul; uy /= ul; uz /= ul;
    const wx = ty * uz - tz * uy, wy = tz * ux - tx * uz, wz = tx * uy - ty * ux;
    if (i) len += Math.hypot(c[0] - pts[i - 1][0], c[1] - pts[i - 1][1], c[2] - pts[i - 1][2]);
    const ring = [];
    for (let j = 0; j <= seg; j++) {
      const a = ((j % seg) / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      const nx = ux * ca + wx * sa, ny = uy * ca + wy * sa, nz = uz * ca + wz * sa;
      const r = rad[i] * (lobe ? lobe(i, a) : 1);
      ring.push([c[0] + nx * r, c[1] + ny * r, c[2] + nz * r, nx, ny, nz, (j / seg) * reps, len * 1.1]);
    }
    rings.push(ring);
  }
  const L = P.L;
  const put = (q, k) => { P.L = [q[6], q[7], kind]; P.v(q[0], q[1], q[2], q[3], q[4], q[5], 0, 0, k); };
  for (let i = 0; i < n - 1; i++) {
    const A = rings[i], B = rings[i + 1], sa = sway ? sway[i] : 0, sb = sway ? sway[i + 1] : 0;
    for (let j = 0; j < seg; j++) {
      put(A[j], sa); put(B[j + 1], sb); put(A[j + 1], sa);
      put(A[j], sa); put(B[j], sb); put(B[j + 1], sb);
    }
  }
  P.L = L;
}

/**
 * A spray of leaves: an atlas card growing from `b` along `d` (unit), length len, half
 * width hw, its face toward `f`. nrm(p) -> the soft normal there; c0, c1: its colour at
 * the stalk and at the tip; s0, s1: sway. Both sides are drawn, with the same normals.
 */
function sprayCard(P, b, d, len, hw, f, nrm, kind, c0, c1, s0, s1, flip) {
  // across the card: d x f
  const s = norm([d[1] * f[2] - d[2] * f[1], d[2] * f[0] - d[0] * f[2], d[0] * f[1] - d[1] * f[0]]);
  const V = [];
  for (let k = 0; k < 4; k++) {
    const q = k === 1 || k === 2 ? 1 : -1, v = k > 1 ? 1 : 0;
    const p = [b[0] + d[0] * len * v + s[0] * hw * q, b[1] + d[1] * len * v + s[1] * hw * q, b[2] + d[2] * len * v + s[2] * hw * q];
    V.push([p, nrm(p), (q * flip + 1) / 2, v]);
  }
  const L = P.L, C = P.c;
  for (const k of CARD_ORDER) {
    const [p, n, u, v] = V[k];
    P.L = [u, v, kind]; P.c = v ? c1 : c0;
    P.v(p[0], p[1], p[2], n[0], n[1], n[2], 0, 0, v ? s1 : s0);
  }
  P.L = L; P.c = C;
}
const CARD_ORDER = [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2];

/** Points round a crown where its boughs end: the same ones at every level of detail. */
function boughsOf(sp, c, t, r) {
  const x = t.x, z = t.z, out = [];
  const yaw = r() * 6.28, lean = r() * 6.28, lop = 0.1 + r() * 0.14; // no crown is even: one side reaches further
  const crMean = c.cr * Math.cbrt(c.rx * c.rx * Math.min(c.ry, c.rx * 1.3));
  for (let i = 0; i < c.n; i++) {
    const vy = i === c.n - 1 ? -0.1 : 0.93 - 1.55 * ((i + 0.35) / (c.n - 1)); // from the top down; an open underside
    const a = i * GOLDEN + yaw + (r() - 0.5) * 0.7;
    const rad = Math.sqrt(Math.max(0.06, 1 - vy * vy)) * (0.86 + 0.28 * r()) * (1 + lop * Math.cos(a - lean));
    const k = i === c.n - 1 ? 0.12 : c.out;                                   // the last one fills the middle
    const cr = crMean * (0.8 + 0.42 * r()) * (vy > 0.7 ? 0.85 : 1);
    const p = [x + Math.cos(a) * rad * c.rx * k, c.cy + vy * c.ry * (sp === 'poplar' ? 0.78 : 0.7) + (r() - 0.5) * 0.25 * cr, z + Math.sin(a) * rad * c.rx * k];
    out.push({ p, cr, vy, a, tone: 0.84 + 0.34 * r(), phase: r() * 6.28, h01: clamp01((p[1] - (c.cy - c.ry)) / (2 * c.ry)) });
  }
  return out;
}
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * A broadleaf tree. A skeleton first (trunk with its root flare, a leader, a limb out to
 * every bough), then each bough as leafy sprays fanning out of a dark heart, so the crown
 * is a cluster of boughs with sky between them.
 * q: detail (0 near, 1 lite near, 2 mid).
 */
function broadleaf(P, t, sp, pal, r, K, q) {
  const x = t.x, y = t.y ?? 0, z = t.z, R = t.r;
  const c = crownOf(sp, t);
  const boughs = boughsOf(sp, c, t, r);
  const k = R / 2.8;
  const r0 = (sp === 'poplar' ? 0.115 : sp === 'cherry' ? 0.12 : 0.14) * k + 0.04 + t.h * 0.004;
  // this tree's own green: a little yellower or bluer, lighter or darker than its neighbour's
  const hue = r() - 0.5, val = 0.84 + 0.36 * r();
  const own = (col, v) => [col[0] * v * val * (1 + hue * (sp === 'cherry' ? 0.06 : 0.36)), col[1] * v * val * (sp === 'cherry' ? 1 + hue * 0.12 : 1), col[2] * v * val * (1 - hue * 0.2)];

  // ---- trunk and leader
  const lx = (r() - 0.5) * 0.4, lz = (r() - 0.5) * 0.4, wob = (r() - 0.5) * 0.16;
  const fh = c.fork - y, top = c.cy + c.ry * 0.45 - y;
  const tp = (h) => { const f = h / fh; return [x + lx * f + wob * Math.sin(f * 3.1), y + h, z + lz * f + wob * 0.6 * Math.sin(f * 2.7)]; };
  const swayK = (h) => K * 0.4 * clamp01((h - fh * 0.6) / Math.max(0.5, top - fh * 0.6)) ** 1.5;
  P.s = [0, boughs[0].phase];
  P.color(shade(pal.bark, 0.9 + 0.2 * r()));
  if (q < 2) {
    const roots = q ? 3 : 4, ra = r() * 6.28;
    const flare = [1, 0.55, 0.16];
    const hs = [-0.1, 0.16, 0.55, fh * 0.6, fh, (fh + top) / 2, top];
    const rs = [1.75, 1.3, 1.05, 0.92, 0.82, 0.4, 0.05];
    bark(P, hs.map(tp), rs.map((v) => v * r0), q ? 6 : 8, hs.map(swayK), pal.wood,
      (i, a) => (i < 3 ? 1 + flare[i] * 0.24 * Math.cos(a * roots + ra) : 1));
  } else {
    bark(P, [tp(-0.05), tp(fh), tp(top)], [r0 * 1.25, r0 * 0.8, r0 * 0.12], 4, [0, swayK(fh), swayK(top)], pal.wood);
  }
  // ---- a limb out to each bough, leaving the trunk below it and bowing up
  for (let i = 0; i < boughs.length; i++) {
    const b = boughs[i];
    if (i === boughs.length - 1 || (q === 2 && (i % 3 !== 1))) continue; // the middle one hides the leader
    const rise = b.p[1] - y - Math.hypot(b.p[0] - x, b.p[2] - z) * (sp === 'poplar' ? 1.8 : 0.75);
    const h = Math.max(fh * 0.92, Math.min(top * 0.94, rise));
    const S = tp(h), sag = sp === 'poplar' ? -0.12 : 0.16;
    const M = [S[0] + (b.p[0] - S[0]) * 0.55, S[1] + (b.p[1] - S[1]) * (0.5 + sag), S[2] + (b.p[2] - S[2]) * 0.55];
    const thick = r0 * (0.46 - 0.28 * clamp01((h - fh) / Math.max(0.5, top - fh))) * (0.8 + 0.4 * r());
    const sb = bSway(K, b);
    P.s = [0, b.phase];
    if (q === 2) bark(P, [S, b.p], [thick * 0.8, 0.02], 3, [swayK(h), sb], pal.wood);
    else bark(P, [S, M, b.p], [thick, thick * 0.56, thick * 0.12], q ? 3 : 4, [swayK(h), (swayK(h) + sb) * 0.5, sb], pal.wood);
  }

  // ---- the boughs
  const per = q === 0 ? 10 : q === 1 ? 5 : 3;
  const dir = [0, 0, 0];
  const poplar = sp === 'poplar';
  for (let i = 0; i < boughs.length; i++) {
    const b = boughs[i], p = b.p;
    P.s = [0, b.phase];
    const sw = bSway(K, b);
    // toward the outside of the crown
    const o = norm([(p[0] - x) / c.rx, (p[1] - c.cy) / c.ry * 0.9 + 0.12, (p[2] - z) / c.rx]);
    // high boughs stand in the light; low and inner ones in the crown's own shade
    const inner = i === boughs.length - 1 ? 0.6 : 1;
    const lit = (sp === 'cherry' ? 0.9 + 0.16 * b.h01 : 0.88 + 0.42 * b.h01) * b.tone * inner;
    const base = pal.leaf[i % 3];
    // soft normals: half this bough's roundness, half the whole crown's
    const nrm = (v) => {
      const bx = (v[0] - p[0]) / b.cr, by = (v[1] - p[1]) / b.cr, bz = (v[2] - p[2]) / b.cr;
      const n = [bx * 0.55 + (v[0] - x) / c.rx * 0.75, by * 0.55 + (v[1] - c.cy) / c.ry * 0.75 + 0.12, bz * 0.55 + (v[2] - z) / c.rx * 0.75];
      return norm(n);
    };
    if (c.core && q < 2 && (inner < 1 || (q ? i % 3 === 1 && b.h01 < 0.85 : b.h01 < 0.8))) {
      const cr = b.cr * c.core * (inner < 1 ? 1.3 : 1);
      P.swayK = sw; P.L = [0, 0, 10 + pal.kind];
      const cc = own(base, lit * 0.7);
      P.clump(p[0], p[1], p[2], cr, cr * (poplar ? 1.3 : 0.85), cr, 0, 0.22, ((t.seed ?? 1) * 17 + i) >>> 0, () => cc,
        { x, y: c.cy, z, rx: c.rx, ry: c.ry, rz: c.rx, k: 0.6 });
      P.swayK = 0; P.L = null;
    }
    const rot = r() * 6.28, m = inner < 1 ? Math.ceil(per * 0.7) : per;
    for (let j = 0; j < m; j++) {
      // round the bough, leaving out the side toward the trunk
      const vy = 1 - (2 * (j + 0.5)) / m, rr = Math.sqrt(1 - vy * vy), a = j * GOLDEN + rot;
      const bend = b.h01 < 0.45 ? -c.droop * (0.45 - b.h01) * 2.2 : c.up * b.h01;
      dir[0] = Math.cos(a) * rr + o[0] * 0.75; dir[1] = vy * 0.85 + o[1] * 0.6 + bend; dir[2] = Math.sin(a) * rr + o[2] * 0.75;
      const d = norm(dir);
      const len = b.cr * (q === 2 ? 1.8 : q ? 1.45 : 1.32) * (0.82 + 0.4 * r()), hw = len * (poplar ? 0.44 : 0.5) * (q === 2 ? 1.05 : 1);
      // it faces up and out, turned at random about its stem
      const f0 = norm([o[0] * 0.5 + (r() - 0.5) * 1.7, 0.55 + (r() - 0.5) * 1.3, o[2] * 0.5 + (r() - 0.5) * 1.7]);
      const from = [p[0] - d[0] * len * 0.14, p[1] - d[1] * len * 0.14, p[2] - d[2] * len * 0.14];
      // never past the envelope: pull the spray in along its tip
      const e = Math.hypot((from[0] + d[0] * len - x) / c.rx, (from[1] + d[1] * len - c.cy) / c.ry, (from[2] + d[2] * len - z) / c.rx);
      if (e > 1.03) {
        const g = 1 - 1.03 / e;
        from[0] -= (from[0] + d[0] * len - x) * g; from[1] -= (from[1] + d[1] * len - c.cy) * g; from[2] -= (from[2] + d[2] * len - z) * g;
      }
      // nor its corners over the tree's height or out past its reach
      const over = from[1] + d[1] * len + hw * Math.sqrt(Math.max(0, 1 - d[1] * d[1])) - (y + t.h * 1.04);
      if (over > 0) from[1] -= over;
      const tx = from[0] + d[0] * len - x, tz = from[2] + d[2] * len - z, reach = Math.hypot(tx, tz), wide = reach + hw * 0.7 - R * 1.22;
      if (wide > 0 && reach > 0.1) { from[0] -= (tx / reach) * wide; from[2] -= (tz / reach) * wide; }
      const v = lit * (0.88 + 0.26 * r()) * (1 + 0.3 * d[1]);
      const tone = pal.leaf[Math.floor(r() * 3)];
      const col = mixRGB(base, tone, 0.6);
      const c1 = own(col, v * 1.12), c0 = own(col, v * (sp === 'cherry' ? 0.84 : 0.58));
      sprayCard(P, from, d, len, hw, f0, nrm, pal.kind, c0, c1, sw * 0.95, sw * 1.12, r() < 0.5 ? 1 : -1);
    }
  }
  P.swayK = 0;
}
const bSway = (K, b) => K * (0.5 + 0.5 * b.h01);

/**
 * A spruce: a straight stem, whorls of boughs that sweep out, sag, and hang their
 * needles in flat sprays, each rolled its own way; dark and close inside. q as in broadleaf().
 */
function conifer(P, t, pal, r, K, q) {
  const x = t.x, y = t.y ?? 0, z = t.z, H = t.h, R = t.r;
  const r0 = 0.13 * (R / 2.8) + 0.05;
  const val = 0.85 + 0.35 * r(), hue = r() - 0.5;
  const own = (c, v) => [c[0] * v * val * (1 + hue * 0.3), c[1] * v * val, c[2] * v * val * (1 - hue * 0.35)];
  P.s = [0, r() * 6.28];
  P.color(pal.bark);
  const swayAt = (f) => K * f * f;
  bark(P, [[x, y - 0.06, z], [x, y + 0.35, z], [x, y + H * 0.5, z], [x, y + H * 0.96, z]].filter((_, i) => q < 2 || i !== 1),
    q < 2 ? [r0 * 1.7, r0 * 1.1, r0 * 0.6, 0.025] : [r0 * 1.2, r0 * 0.6, 0.03], q < 2 ? 6 : 3, q < 2 ? [0, 0, K * 0.25, K * 0.9] : [0, K * 0.25, K * 0.9], pal.wood);
  const y0 = y + 1.35, y1 = y + H - 0.35;
  const nw = q === 0 ? 13 : q === 1 ? 10 : 5;
  if (q === 2) { // the shaded inside (near trees have the boughs for it)
    P.L = [0, 0, 16];
    P.color(own(pal.leaf[2], 0.7));
    P.swayK = K * 0.2;
    P.cyl(x, y0 - 0.1, z, R * 0.2, 0.03, (y1 - y0) * 0.8, 5, false);
    P.L = null;
  }
  let rot = r() * 6.28;
  for (let w = 0; w < nw; w++) {
    const f = w / (nw - 1);
    const hy = y0 + (0.96 * f + 0.04 * f * f) * (y1 - y0 - 0.3);
    const rr = (R * 0.98 * (1 - f) ** 0.8 + 0.42) * (0.9 + 0.18 * r());
    const m = q === 2 ? 4 : Math.max(4, (q ? 9 : 10) - Math.floor(f * 5));
    rot += GOLDEN;
    for (let s = 0; s < m; s++) {
      const a = rot + (s / m) * Math.PI * 2 + (r() - 0.5) * 0.45, ca = Math.cos(a), sa = Math.sin(a);
      const L = Math.min(rr * (0.84 + r() * 0.28), R * 1.18);
      // young top boughs reach up, old low ones sag
      const el = -0.45 + 0.95 * f * f + (r() - 0.5) * 0.3;
      const d = [ca * Math.cos(el), Math.sin(el), sa * Math.cos(el)];
      const hb = hy + (r() - 0.5) * 0.3;
      const from = [x + ca * 0.04, hb, z + sa * 0.04];
      const hw = L * (q === 2 ? 0.55 : 0.3) + 0.12;
      const v = (0.8 + 0.35 * f) * (0.8 + 0.4 * r());
      const c0 = own(pal.leaf[s % 3], v * 0.55), c1 = own(pal.leaf[s % 3], v * 1.35);
      const s0 = swayAt(f) + 0.02, s1 = s0 + K * 0.22;
      P.s = [0, a + w];
      // its flat of needles faces up, rolled well to one side or the other (seen level, a flat one would vanish)
      const roll = (r() < 0.5 ? -1 : 1) * (0.35 + 1.5 * r());
      sprayCard(P, from, d, L, hw, [-sa * roll, 1, ca * roll],
        (p) => norm([(p[0] - x) / R * 1.3 + ca * 0.2, 0.55, (p[2] - z) / R * 1.3 + sa * 0.2]), pal.kind, c0, c1, s0, s1, r() < 0.5 ? 1 : -1);
    }
  }
  P.swayK = 0;
}

/**
 * A layout tree ({x, y, z, h, r, kind, seed, plaza?}) into P at a detail level
 * (0 near, 1 mid). Records a 'blossoms' anchor for blossom trees. opts.lite (near
 * only): a lighter crown (fewer, larger sprays) for tiles dense with trees (the park).
 * Every level grows from the same skeleton, so a tree keeps its shape and tone as it nears.
 */
export function buildTree(P, t, lod = 0, opts = {}) {
  const r = mulberry32(((t.seed ?? 0) + 11) >>> 0);
  const sp = speciesOf(t);
  const pal = PAL[sp];
  // the crown leans and stirs with the breeze (props shader); taller trees more
  const K = Math.min(0.45, 0.12 + t.h * 0.025) * (sp === 'conifer' ? 0.6 : sp === 'poplar' ? 1.15 : 1);
  const q = lod >= 1 ? 2 : opts.lite ? 1 : 0;
  // plaza trees are lit warm from below by the string lights
  P.emit(t.plaza ? shade(mixRGB(WARM, pal.leaf[0], 0.6), 0.006) : null, 1);
  if (sp === 'conifer') conifer(P, t, pal, r, K, q);
  else broadleaf(P, t, sp, pal, r, K, q);
  P.emit(null);
  const y = t.y ?? 0;
  if (q < 2 && y > 0.15 && y < 0.3) lawnBase(P, t, r, q === 1); // a park lawn: grass and wildflowers round the foot
  P.swayK = 0;
  P.L = null;
  if (t.kind === 'blossom') P.anchor('blossoms', [t.x, y + t.h - t.r, t.z, t.r]);
}

const GRASS = [0.12, 0.165, 0.055];
const WILD = hexes([0xe6e2d8, 0xd9b645, 0x9a80b8, 0xd598a6]);
const EYE = lin(0xc89a30);

/** Grass tufts and a few wildflowers round a park tree's foot. */
function lawnBase(P, t, r, lite = false) {
  const y = t.y ?? 0;
  P.emit(null);
  P.swayK = 0.04;
  for (let i = 0; i < (lite ? 4 : 11); i++) {
    // thickest against the trunk, where the mower never reaches
    const a = r() * 6.28, d = 0.28 + r() * r() * t.r * 0.8;
    grassTuft(P, t.x + Math.cos(a) * d, y, t.z + Math.sin(a) * d, 0.2 + r() * 0.2, GRASS, r, 5);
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
export const LEAF_GREENS = [[0.05, 0.084, 0.03], [0.062, 0.096, 0.034], [0.076, 0.108, 0.036], [0.038, 0.068, 0.03], [0.092, 0.116, 0.044]];
export const BLOOMS = hexes([0xc84f5e, 0xd9a640, 0xe8e4da, 0xb0588f, 0xd8784a, 0x8a68b0, 0xd98c9e]);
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
  const greens = (o.greens ?? LEAF_GREENS).map(natural);
  const lod = o.lod ?? 0;
  const sw = o.sway ?? 0.05;
  const shape = o.shape ?? 'mound';
  const base = P.c;
  P.swayK = sw * 0.5;
  if (shape === 'ball') {
    // a clipped ball (box, bay): a dense leafy body, and short sprays breaking its outline
    const cy = y + Hh;
    const crown = { x, y: cy, z, rx: R, ry: R, rz: R, k: 0.9 };
    P.L = [0, 0, 12];
    P.clump(x, cy, z, R * 0.88, R * 0.86, R * 0.88, 0, 0.08, (o.seed ?? 1) * 13,
      (h, rr) => shade(greens[Math.floor(rr() * greens.length)], 0.8 + 0.35 * Math.max(0, 0.5 + h / R)), crown);
    P.L = null;
    if (!lod) {
      const rot = r() * 6.28, m = 7;
      for (let i = 0; i < m; i++) {
        const vy = 0.95 - (1.6 * i) / (m - 1), q = Math.sqrt(1 - vy * vy), a = i * GOLDEN + rot;
        const d = [Math.cos(a) * q, vy, Math.sin(a) * q];
        const g = shade(greens[Math.floor(r() * greens.length)], 0.95 + 0.3 * r());
        sprayCard(P, [x + d[0] * R * 0.3, cy + d[1] * R * 0.3, z + d[2] * R * 0.3], d, R * 0.82, R * 0.6, [r() - 0.5, 0.4, r() - 0.5],
          (v) => norm([v[0] - x, v[1] - cy + R * 0.25, v[2] - z]), 5, shade(g, 0.5), g, sw * 0.4, sw * 0.7, r() < 0.5 ? 1 : -1);
      }
    }
    P.c = base; P.swayK = 0;
    return;
  }
  // the core: a dark leafy heart, then leaves: sprays fanning up and out of it for a
  // mound, blades for a spiky one
  const crown = { x, y: y + Hh * 0.45, z, rx: R, ry: Hh * 0.55, rz: R, k: 0.8 };
  P.L = [0, 0, 12];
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
    const rot = r() * 6.28;
    for (let i = 0; i < 4; i++) {
      const a = rot + i * 1.62 + r() * 0.4, el = 0.55 + 0.75 * r();
      const d = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
      const g = shade(greens[Math.floor(r() * greens.length)], 0.95 + 0.3 * r());
      const len = Math.min(R * 0.85 / Math.max(0.4, Math.cos(el)), Hh * 1.05 / Math.sin(el));
      sprayCard(P, [x, y + Hh * 0.08, z], d, len, R * 0.55, [-d[0] * 0.8 + (r() - 0.5), 0.7, -d[2] * 0.8 + (r() - 0.5)],
        (v) => norm([v[0] - x, (v[1] - y) * 0.8 + 0.05, v[2] - z]), 2, shade(g, 0.45), g, 0.001, sw, r() < 0.5 ? 1 : -1);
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
  P.s = [0, r() * 6.28];
  // sprays standing up out of the box and spilling over its front lip
  for (let i = 0; i < (lod ? 3 : 6); i++) {
    const dn = i % 3 === 1, o = ((i + 0.5) / (lod ? 3 : 6) - 0.5) * 1.7 * hl;
    const lean = (r() - 0.5) * 0.9;
    const d = norm([nx * (dn ? 0.9 : 0.35) + ex * lean, dn ? -0.35 : 0.8, nz * (dn ? 0.9 : 0.35) + ez * lean]);
    const g = shade(natural(greens[Math.floor(r() * greens.length)]), 1.0 + r() * 0.4);
    sprayCard(P, [x + ex * o + nx * 0.02, y + (dn ? 0.1 : -0.03), z + ez * o + nz * 0.02], d, dn ? 0.34 : 0.3 + 0.08 * r(), hl * (lod ? 0.42 : 0.32) + 0.06, [nx, dn ? 0.9 : 0.3, nz],
      () => norm([nx, 0.9, nz]), 2, shade(g, 0.6), g, 0.001, 0.04, r() < 0.5 ? 1 : -1);
  }
  const nf = lod ? 2 : 5;
  for (let i = 0; i < nf; i++) {
    const o = (r() - 0.5) * 1.8 * hl;
    const up = norm([nx * 0.45 + (r() - 0.5) * 0.3, 1, nz * 0.45 + (r() - 0.5) * 0.3]);
    flower(P, [x + ex * o + nx * (r() * 0.08), y + 0.2 + r() * 0.1, z + ez * o + nz * (r() * 0.08)], up, 0.05 + r() * 0.025, r() < 0.5 ? fa : fb, EYES[0], r() * 6);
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
  const g = LEAF_GREENS.map(natural);
  const base = mixRGB(g[1], g[0], 0.5);
  P.swayK = 0;
  // a clipped body drawn with small leaves (a leafy shell, nothing cut), its shoulders
  // rounded over, and short sprays breaking the faces and the outline
  const L = [0, 0, 12];
  P.L = L;
  const top = y + h - 0.05, sh = top - 0.13, wa = ha - 0.05, wb = hb - 0.05, na = wa - 0.12, nb = wb - 0.12;
  const at = (p, q, py) => [x + ax * p + bx * q, py, z + az * p + bz * q];
  const lo = shade(base, 0.8), hi = shade(base, 1.3);
  P.swayK = 0;
  for (const [p0, q0, p1, q1, n] of [[-1, 1, 1, 1, [bx, bz]], [1, -1, -1, -1, [-bx, -bz]], [1, 1, 1, -1, [ax, az]], [-1, -1, -1, 1, [-ax, -az]]]) {
    const nf = norm([n[0], 0.12, n[1]]), nu = norm([n[0], 1.3, n[1]]);
    const V = [[at(p0 * wa, q0 * wb, y), nf, lo], [at(p1 * wa, q1 * wb, y), nf, lo], [at(p1 * wa, q1 * wb, sh), nf, hi], [at(p0 * wa, q0 * wb, sh), nf, hi],
      [at(p1 * na, q1 * nb, top), nu, hi], [at(p0 * na, q0 * nb, top), nu, hi]];
    for (const [a, b, c] of [[0, 1, 2], [0, 2, 3], [3, 2, 4], [3, 4, 5]]) {
      P.color(V[a][2]);
      P.triN(V[a][0], V[b][0], V[c][0], V[a][1], V[b][1], V[c][1]);
    }
  }
  P.color(hi);
  const up = [0, 1, 0], T = [at(-na, -nb, top), at(na, -nb, top), at(na, nb, top), at(-na, nb, top)];
  P.triN(T[0], T[1], T[2], up, up, up); P.triN(T[0], T[2], T[3], up, up, up);
  P.L = null;
  if (lod) return;
  P.s = [0, r() * 6.28];
  const n = Math.max(4, Math.round(ha * 5));
  for (const s of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const o = ((i + 0.5) / n - 0.5) * 2 * (ha - 0.12) + (r() - 0.5) * 0.12;
      // two in three along the shoulders, the rest low on the face
      const low = i % 3 === 1, cy = low ? y + h * (0.12 + 0.3 * r()) : top - 0.2 - 0.05 * r();
      const b = at(o, s * (hb - (low ? 0.06 : 0.16)), cy);
      const lean = (r() - 0.5) * 0.9;
      const d = norm([bx * s * 0.55 + ax * lean, 1, bz * s * 0.55 + az * lean]);
      const g1 = shade(g[Math.floor(r() * g.length)], 1.1 + 0.4 * r());
      const nn = low ? norm([bx * s, 0.35, bz * s]) : norm([bx * s * 0.6, 1, bz * s * 0.6]);
      sprayCard(P, b, d, low ? 0.46 : 0.42, 0.3, [bx * s, 0.2, bz * s], () => nn, 2, shade(g1, 0.6), g1, 0.001, 0.025, r() < 0.5 ? 1 : -1);
    }
  }
  // the ends and the top
  for (const e of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const q = (i - 1) * hb * 0.6, d = norm([ax * e * 0.5 + bx * (r() - 0.5) * 0.8, 1, az * e * 0.5 + bz * (r() - 0.5) * 0.8]);
      const nn = norm([ax * e, 0.6, az * e]), g1 = shade(g[Math.floor(r() * g.length)], 1.1 + 0.4 * r());
      sprayCard(P, at(e * (ha - 0.08), q, y + h * (i === 1 ? 0.2 : 0.55)), d, 0.44, 0.28, [ax * e, 0.2, az * e], () => nn, 2, shade(g1, 0.6), g1, 0.001, 0.025, i & 1 ? 1 : -1);
    }
  }
  for (let i = 0; i < n; i++) {
    const g1 = shade(g[Math.floor(r() * g.length)], 1.2 + 0.4 * r()), a = r() * 6.28;
    const d = norm([Math.cos(a) * 0.9, 0.8, Math.sin(a) * 0.9]);
    sprayCard(P, at(((i + 0.5) / n - 0.5) * 2 * na, (r() - 0.5) * nb, top - 0.12), d, 0.32, 0.26, [r() - 0.5, 0.6, r() - 0.5], () => up, 2, shade(g1, 0.7), g1, 0.001, 0.025, i & 1 ? 1 : -1);
  }
  P.swayK = 0;
}
