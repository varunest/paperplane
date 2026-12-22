// What stands on the roofs: copper pyramids, lit lanterns, masts, sloping glass, and
// the crowns of the two famous towers. Shapes go into F (walls and metal that must be
// seen from far away) and, near by, into P. crownColliders gives their solid shape.
import { lin, shade } from '../../world/builder.js';

const COPPER = lin(0x6f9c88), STEEL = lin(0xb9bec4), DARK = lin(0x3a3f45), LIMESTONE = lin(0xcabfa9);
const WARM = lin(0xffd9a0), RED = lin(0xff4a36);
const ROOF_STYLE = 4;

const topTier = (b) => b.tiers[b.tiers.length - 1];
/** The crown's solid steps: [halfA, halfB, y0, y1] from the top of the last storey. */
function steps(b) {
  const t = topTier(b), y = t.y1, a = t.halfA, h = t.halfB, m = Math.min(a, h);
  switch (b.crown?.kind) {
    case 'copper': { const H = m * 2.1; return [0, 1, 2, 3].map((k) => [a * (1 - (k + 0.4) / 4.4), h * (1 - (k + 0.4) / 4.4), y + (k * H) / 4, y + ((k + 1) * H) / 4]); }
    case 'spire': return [[a * 0.7, h * 0.7, y, y + 4], [a * 0.42, h * 0.42, y + 4, y + 9], [0.28, 0.28, y + 9, y + 26]];
    case 'lantern': return [[a * 0.62, h * 0.62, y, y + 7], [a * 0.4, h * 0.4, y + 7, y + 10]];
    case 'stepped': return [[a * 0.74, h * 0.74, y, y + 3.6], [a * 0.5, h * 0.5, y + 3.6, y + 7.2], [a * 0.26, h * 0.26, y + 7.2, y + 10.8]];
    case 'plant': return [[a * 0.62, h * 0.62, y, y + 4.6]];
    case 'mast': return [[a * 0.55, h * 0.55, y, y + 4.2], [0.35, 0.35, y + 4.2, y + 30]];
    case 'slant': return [[a, h, y, y + m * 0.5], [a, h * 0.5, y + m * 0.5, y + m]];
    case 'empire': return [[6.4, 6, y, y + 6], [4.2, 4.2, y + 6, y + 27], [3, 3, y + 27, y + 33], [0.8, 0.8, y + 33, y + 72]];
    case 'sunburst': return [0, 1, 2, 3, 4].map((k) => [a * (1 - k * 0.19), h * (1 - k * 0.19), y + k * 6, y + (k + 1) * 6]).concat([[0.7, 0.7, y + 30, y + 58]]);
    case 'tallmast': return [[a * 0.8, h * 0.8, y, y + 5], [0.8, 0.8, y + 5, y + 66]];
    default: return [];
  }
}

/** A plain box in the facade builder (drawn at every distance). lit: how much it glows of its own at dusk. */
function boxF(F, b, ha, hb, y0, y1, rgb, lit = 0) {
  const bx = -b.az, bz = b.ax, c = (u, v) => [b.cx + b.ax * u * ha + bx * v * hb, b.cz + b.az * u * ha + bz * v * hb];
  F.color(rgb); F.w = [b.seed % 997, lit, 0, lit ? 6 : ROOF_STYLE]; F.f = [0, 0, ha, y1 - y0];
  const side = (p, q, out) => F.quad([p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], y1, q[1]], [p[0], y1, p[1]], out, [0, 0], [0, 0], [0, 0], [0, 0]);
  side(c(1, -1), c(1, 1), [b.ax, 0, b.az]); side(c(-1, 1), c(-1, -1), [-b.ax, 0, -b.az]);
  side(c(1, 1), c(-1, 1), [bx, 0, bz]); side(c(-1, -1), c(1, -1), [-bx, 0, -bz]);
  const T = [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)].map((p) => [p[0], y1, p[1]]);
  F.quad(...T, [0, 1, 0], [0, 0], [0, 0], [0, 0], [0, 0]);
}

/** A hipped or sloping top between two footprints. */
function frustum(F, b, a0, h0, y0, a1, h1, y1, rgb, lit = 0) {
  const bx = -b.az, bz = b.ax, p = (u, v, a, h, y) => [b.cx + b.ax * u * a + bx * v * h, y, b.cz + b.az * u * a + bz * v * h];
  F.color(rgb); F.w = [b.seed % 997, lit, 0, lit ? 6 : ROOF_STYLE]; F.f = [0, 0, a0, h0];
  const dy = y1 - y0;
  for (const [u0, v0, u1, v1, nx, nz, run] of [[1, -1, 1, 1, b.ax, b.az, a0 - a1], [-1, 1, -1, -1, -b.ax, -b.az, a0 - a1], [1, 1, -1, 1, bx, bz, h0 - h1], [-1, -1, 1, -1, -bx, -bz, h0 - h1]]) {
    F.quad(p(u0, v0, a0, h0, y0), p(u1, v1, a0, h0, y0), p(u1, v1, a1, h1, y1), p(u0, v0, a1, h1, y1), [nx * dy, run, nz * dy], [0, 0], [0, 0], [0, 0], [0, 0]);
  }
}

/** A round-headed steel arch with triangular lights, on each face of the famous crown. */
function arches(F, P, b, a, y, lod) {
  const bx = -b.az, bz = b.ax;
  for (let k = 0; k < 6; k++) {
    const w = a * (1 - k * 0.165), y0 = y + k * 5, rise = w * 1.05, n = lod === 2 ? 6 : 12;
    for (const [nx, nz, ex, ez] of [[b.ax, b.az, bx, bz], [-b.ax, -b.az, -bx, -bz], [bx, bz, -b.ax, -b.az], [-bx, -bz, b.ax, b.az]]) {
      const at = (o, yy, d) => [b.cx + nx * d + ex * o, yy, b.cz + nz * d + ez * o];
      F.color(STEEL); F.w = [b.seed % 997, 0.02, 0, 6]; F.f = [0, 0, 1, 1];
      for (let i = 0; i < n; i++) {
        const t0 = (i / n) * Math.PI, t1 = ((i + 1) / n) * Math.PI;
        const A = [-Math.cos(t0) * w, y0 + Math.sin(t0) * rise], B = [-Math.cos(t1) * w, y0 + Math.sin(t1) * rise];
        F.quad(at(A[0], y0 - 0.1, w), at(B[0], y0 - 0.1, w), at(B[0], B[1], w), at(A[0], A[1], w), [nx, 0, nz], [0, 0], [0, 0], [0, 0], [0, 0]);
        const out = [ex * -Math.cos((t0 + t1) / 2), Math.sin((t0 + t1) / 2), ez * -Math.cos((t0 + t1) / 2)];
        F.quad(at(A[0], A[1], w), at(B[0], B[1], w), at(B[0], B[1], 0), at(A[0], A[1], 0), out, [0, 0], [0, 0], [0, 0], [0, 0]);
      }
      if (lod === 2) continue;
      P.color(WARM).emit(WARM, 1);
      const m = 7;
      for (let i = 0; i < m; i++) {
        const t = ((i + 0.5) / m) * Math.PI, r0 = 0.72, r1 = 0.93, dt = 0.13;
        const q = (tt, rr) => at(-Math.cos(tt) * w * rr, y0 + Math.sin(tt) * rise * rr, w + 0.04);
        P.tri(q(t - dt, r0), q(t + dt, r0), q(t, r1), [nx, 0, nz]);
      }
      P.emit(null);
    }
  }
}

function crown(b, F, P, lod) {
  const S = steps(b), t = topTier(b), y = t.y1, kind = b.crown.kind;
  const keep = [F.w, F.f, F.c];
  const beacon = (yy) => { if (lod === 2) return; P.color(RED).emit(RED, 1); P.box(b.cx, b.cz, 1, 0, 0.3, 0.3, yy, yy + 0.6, null); P.emit(null); };
  const strip = ([a, h, y0, y1], n) => { // lit slots up a lantern's faces
    if (lod === 2) return;
    P.color(WARM).emit(WARM, 1);
    const bx = -b.az, bz = b.ax;
    for (let k = 0; k < n; k++) {
      const u = -1 + (2 * (k + 0.5)) / n;
      for (const s of [-1, 1]) {
        P.box(b.cx + b.ax * s * a + bx * u * h, b.cz + b.az * s * a + bz * u * h, b.ax, b.az, 0.05, (h / n) * 0.5, y0 + 0.8, y1 - 0.7, null);
        P.box(b.cx + bx * s * h + b.ax * u * a, b.cz + bz * s * h + b.az * u * a, b.ax, b.az, (a / n) * 0.5, 0.05, y0 + 0.8, y1 - 0.7, null);
      }
    }
    P.emit(null);
  };
  if (kind === 'copper') {
    const H = Math.min(t.halfA, t.halfB) * 2.1;
    frustum(F, b, t.halfA, t.halfB, y - 0.3, t.halfA * 0.16, t.halfB * 0.16, y + H, COPPER, 0.04);
    boxF(F, b, 0.35, 0.35, y + H, y + H + 5, COPPER);
  } else if (kind === 'slant') {
    const bx = -b.az, bz = b.ax, H = Math.min(t.halfA, t.halfB), p = (u, v, yy) => [b.cx + b.ax * u * t.halfA + bx * v * t.halfB, yy, b.cz + b.az * u * t.halfA + bz * v * t.halfB];
    F.color(STEEL); F.w = [b.seed % 997, 0.02, 0, 6]; F.f = [0, 0, 1, 1];
    const z = [0, 0];
    F.quad(p(-1, 1, y), p(1, 1, y), p(1, -1, y + H), p(-1, -1, y + H), [bx * H, 2 * t.halfB, bz * H], z, z, z, z);
    F.quad(p(-1, -1, y), p(1, -1, y), p(1, -1, y + H), p(-1, -1, y + H), [-bx, 0, -bz], z, z, z, z);
    for (const s of [-1, 1]) F.quad(p(s, -1, y), p(s, 1, y), p(s, 1, y), p(s, -1, y + H), [b.ax * s, 0, b.az * s], z, z, z, z);
  } else if (kind === 'sunburst') {
    arches(F, P, b, t.halfA, y, lod);
    frustum(F, b, 1.7, 1.7, y + 26, 0.12, 0.12, y + 58, STEEL, 0.05);
  } else if (kind === 'empire') {
    for (const s of S.slice(0, 3)) boxF(F, b, ...s, LIMESTONE, 0.05);
    strip(S[0], 5); strip(S[1], 3);
    frustum(F, b, 3, 3, y + 33, 0.9, 0.9, y + 38, STEEL, 0.05);
    frustum(F, b, 0.9, 0.9, y + 38, 0.18, 0.18, y + 72, STEEL, 0.05);
    beacon(y + 72);
  } else {
    const rgb = kind === 'plant' || kind === 'mast' || kind === 'tallmast' ? DARK : shade(LIMESTONE, 0.95);
    for (const s of S) boxF(F, b, ...s, s[0] < 1.2 ? STEEL : rgb);
    if (kind === 'lantern') strip(S[0], 4);
    if (kind === 'spire') { strip(S[1], 3); beacon(y + 26); }
    if (kind === 'mast') beacon(y + 30);
    if (kind === 'tallmast') { strip(S[0], 9); beacon(y + 66); }
  }
  [F.w, F.f, F.c] = keep;
}

function crownColliders(b, add) {
  for (const [ha, hb, y0, y1] of steps(b)) add({ shape: 'box', kind: 'solid', tag: 'building', cx: b.cx, cz: b.cz, ax: b.ax, az: b.az, ha: Math.max(0.3, ha), hb: Math.max(0.3, hb), y0, y1 });
}

export const hooks = { crown, crownColliders };
