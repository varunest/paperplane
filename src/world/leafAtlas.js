// The leaf atlas: one 512 px texture of leafy sprays drawn in code, that every
// foliage card in the city is cut from (shaders/foliage.js).
//   four 256 px cells:  0 plane (palmate leaves)     1 broadleaf (ovate leaves)
//                       2 cherry (blossom clusters)  3 left half: a spruce branch,
//                                                      right half: a tuft of grass
//   R  value: a per-leaf tone with its veins; below 0.2 it is wood (twigs)
//   G,B the leaf's own tilt (x, z of a small normal offset, 0.5 = none), folded at the midrib
//   A  a distance field of the outline (cut at 0.5): crisp edges close up, and
//      mipmaps built by hand so every level keeps the coverage of the first (far crowns
//      neither dissolve nor sparkle)
// plantAtlas() is its sister for the small plants seen close (planters, sills, flower boxes,
// hedges), in the same encoding, except that below 0.2 R is green stalk and leaf, so that a
// flowering spray takes its petals from the vertex colour and stays green below them:
//   256 px cells:       31 geranium leaves on their stalks   32 a twiggy small-leaved shrub
//   128 x 256 px cells: 33 a trailing vine   34 lavender   35 small open flowers   36 strap leaves
// A spray grows from the bottom centre of its cell (0.5, 0) upward. Node-safe, built once.
import { DataTexture, RGBAFormat, UnsignedByteType, ClampToEdgeWrapping, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from 'three';
import { mulberry32 } from '../core/rng.js';

export const LEAF_ATLAS_SIZE = 512;
const N = LEAF_ATLAS_SIZE, C = N / 2;
const SPREAD = 5; // px of distance the alpha channel covers either side of the outline
let shared = null, sharedPlants = null;

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** A square drawing surface over one atlas cell (or half cell); y runs up. */
function surface(data, ox, oy, W, H) {
  // d: signed distance inside the shape (px); wins the colour where it is inside, or
  // where nothing solid is yet (so colour bleeds past the outline for the filter)
  const put = (x, y, d, r, g, b) => {
    const o = ((oy + y) * N + ox + x) * 4;
    const a = 255 * clamp01(0.5 + d / (2 * SPREAD));
    if (d >= 0 || (data[o + 3] < 127 && a >= data[o + 3])) { data[o] = r * 255; data[o + 1] = g * 255; data[o + 2] = b * 255; }
    if (a > data[o + 3]) data[o + 3] = a;
  };
  const box = (x0, y0, x1, y1, fn) => {
    const a = Math.max(1, Math.floor(x0)), b = Math.min(W - 2, Math.ceil(x1)), c = Math.max(0, Math.floor(y0)), e = Math.min(H - 2, Math.ceil(y1));
    for (let y = c; y <= e; y++) for (let x = a; x <= b; x++) fn(x, y);
  };
  return {
    W, H,
    /** A tapering line (twig, needle, blade), half widths wa -> wb. */
    line(x0, y0, x1, y1, wa, wb, r, g = 0.5, b = 0.5) {
      const dx = x1 - x0, dy = y1 - y0, l2 = dx * dx + dy * dy || 1, m = Math.max(wa, wb) + 1.6;
      box(Math.min(x0, x1) - m, Math.min(y0, y1) - m, Math.max(x0, x1) + m, Math.max(y0, y1) + m, (x, y) => {
        const t = clamp01(((x - x0) * dx + (y - y0) * dy) / l2);
        const ex = x - x0 - dx * t, ey = y - y0 - dy * t;
        const d = wa + (wb - wa) * t - Math.sqrt(ex * ex + ey * ey);
        if (d > -3) put(x, y, d, r, g, b);
      });
    },
    /**
     * A leaf (a stamp: OVATE or PALM) from (x, y) along (dx, dy) (unit), length L px.
     * tone 0..1, (tx, tz) its tilt; wide < 1 narrows it (seen turned away); green: it is
     * the green part of a flowering spray (see the header).
     */
    leaf(stamp, x0, y0, dx, dy, L, tone, tx, tz, wide = 1, green = false) {
      const cx = x0 + dx * L * 0.5, cy = y0 + dy * L * 0.5, m = L * 0.55 + 2, k = STAMP / 1.3 / L, h = STAMP / 2;
      const { d: D, vein } = stamp;
      box(cx - m, cy - m, cx + m, cy + m, (x, y) => {
        const px = x - x0, py = y - y0;
        const s = px * dy - py * dx; // across; along runs up the stamp
        const u = ((s * k) / wide + h) | 0, v = ((px * dx + py * dy) * k + STAMP * 0.115) | 0;
        if (u < 0 || v < 0 || u >= STAMP || v >= STAMP) return;
        const o = v * STAMP + u, d = D[o] * L * wide;
        if (d < -3) return;
        // the two halves fold a little along the midrib
        const f = s > 0 ? 0.13 : -0.13;
        const c = tone * vein[o];
        put(x, y, d, green ? 0.02 + 0.13 * c : Math.min(0.97, Math.max(0.24, c)), clamp01(tx + dy * f), clamp01(tz - dx * f));
      });
    },
    /** An open five-petal blossom, radius R px. */
    blossom(x0, y0, R, spin, tone, tx, tz) {
      box(x0 - R - 3, y0 - R - 3, x0 + R + 3, y0 + R + 3, (x, y) => {
        const px = x - x0, py = y - y0, r = Math.sqrt(px * px + py * py);
        if (r > R + 3) return;
        const th = Math.atan2(py, px) + spin;
        const k = Math.abs(Math.cos(th * 2.5));
        const d = (R * (0.66 + 0.34 * Math.sqrt(k)) - r) * 0.9;
        if (d < -3) return;
        const q = r / R;
        const v = tone * (q < 0.2 ? 0.62 : 0.9 + 0.1 * q) * (k < 0.25 ? 0.88 : 1);
        put(x, y, d, Math.max(0.24, v), clamp01(tx - (px / R) * 0.16), clamp01(tz + (py / R) * 0.16));
      });
    },
  };
}

const WOOD = 0.08;
// Leaf shapes, worked out once on a small grid (distance inside the outline per leaf
// length, and vein shading) and stamped at any size and angle. The grid spans 1.3 leaf
// lengths: across -0.65..0.65, along -0.15..1.15.
const STAMP = 72;
function stampOf(shape) {
  const d = new Float32Array(STAMP * STAMP), vein = new Float32Array(STAMP * STAMP);
  for (let j = 0; j < STAMP; j++) {
    for (let i = 0; i < STAMP; i++) {
      [d[j * STAMP + i], vein[j * STAMP + i]] = shape(((i + 0.5) / STAMP - 0.5) * 1.3, ((j + 0.5) / STAMP) * 1.3 - 0.15);
    }
  }
  return { d, vein };
}
const ovate = (s, t) => { // broad below the middle, pointed
  const as = Math.abs(s);
  const d = t < 0 ? t - as : t > 1 ? 1 - t - as : (0.33 * Math.sin(Math.PI * t ** 0.72) ** 0.85 - as) * 0.86;
  return [d, as < 0.022 ? 1.16 : 0.94 + 0.09 * Math.abs(((t * 6 - as * 5) % 1 + 1) % 1 - 0.5) * 2];
};
const palm = (s, t) => { // five pointed lobes round the leaf's middle, open at the stalk
  const ly = t - 0.42, th = Math.atan2(s, ly), ath = Math.abs(th);
  const k = Math.abs(((th / 1.12 + 2.5) % 1) - 0.5) * 2; // 0 on a lobe's axis
  const reach = (0.56 - 0.06 * ath) * (ath > 2.6 ? 0.5 : 1);
  return [(reach * (1 - 0.44 * Math.sqrt(k)) - Math.hypot(s, ly)) * 0.7, k < 0.1 ? 1.14 : 0.96];
};

/** Twigs of a spreading spray: a bent main stem with alternating side shoots. fn(x, y, ang, k) at each leaf node. */
function spray(S, r, nSide, open, step, fn) {
  const { W, H } = S, u = W;
  const bend = (r() - 0.5) * 0.16;
  const at = (t) => [W * 0.5 + bend * u * Math.sin(t * 2.6), H * (0.0 + 0.86 * t)];
  const nodes = [];
  const shoot = (x0, y0, ang, len, w) => {
    const curl = (r() - 0.5) * 0.7;
    let x = x0, y = y0, a = ang;
    const n = Math.max(2, Math.round(len / step));
    for (let i = 1; i <= n; i++) {
      a += curl / n;
      const nx = x + Math.cos(a) * (len / n), ny = y + Math.sin(a) * (len / n);
      S.line(x, y, nx, ny, w * (1 - (i - 1) / n) + 0.7, w * (1 - i / n) + 0.7, WOOD);
      nodes.push([nx, ny, a, i / n]);
      x = nx; y = ny;
    }
  };
  for (let i = 0; i < 6; i++) {
    const a = at(i / 6), b = at((i + 1) / 6);
    S.line(a[0], a[1], b[0], b[1], 2.9 * (1 - i / 6.5) + 0.6, 2.9 * (1 - (i + 1) / 6.5) + 0.6, WOOD);
    if (i > 2) nodes.push([b[0], b[1], Math.PI / 2, 1]);
  }
  for (let i = 0; i < nSide; i++) {
    const t = 0.1 + 0.78 * ((i + 0.5) / nSide), p = at(t), side = i % 2 ? 1 : -1;
    // an oval outline, ragged
    const len = u * 0.5 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.2 + t * 0.74)), 0.7) * (0.72 + 0.3 * r());
    shoot(p[0], p[1], Math.PI / 2 + side * (open - 0.35 * t + (r() - 0.5) * 0.3), len, 1.5);
  }
  // back to front: the later (nearer) leaves are the lighter ones
  for (let i = nodes.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [nodes[i], nodes[j]] = [nodes[j], nodes[i]]; }
  nodes.forEach((q, i) => fn(q[0], q[1], q[2], i / nodes.length));
}

let _ovate = null;
const ovateStamp = () => (_ovate ??= stampOf(ovate));
const tilts = (r) => () => 0.5 + (r() - 0.5) * 0.62;
/** Leaves at the nodes of a spray (see spray()): `per` at each, about L px long. */
const leafing = (r, tilt) => (S, stamp, L, per) => (x, y, a, k) => {
  for (let i = 0; i < per; i++) {
    const b = a + (i - (per - 1) / 2) * 1.15 + (r() - 0.5) * 0.9;
    const l = L * (0.72 + 0.5 * r());
    const dx = Math.cos(b), dy = Math.sin(b);
    // keep every leaf inside its cell
    const ex = x + dx * l, ey = y + dy * l;
    if (ex < 5 || ex > S.W - 5 || ey < 3 || ey > S.H - 5) continue;
    const tone = r() > 0.985 ? 1 : 0.38 + 0.32 * k + 0.27 * r();
    S.leaf(stamp, x, y, dx, dy, l, tone, tilt(), tilt());
  }
};

function draw(data) {
  const r = mulberry32(90210), tilt = tilts(r), leafy = leafing(r, tilt);
  let S = surface(data, 0, 0, C, C);
  spray(S, r, 15, 1.14, 13.5, leafy(S, stampOf(palm), 19.5, 3));
  S = surface(data, C, 0, C, C);
  spray(S, r, 17, 1.12, 10.5, leafy(S, ovateStamp(), 13, 3));
  // blossom: posies strung along bare dark twigs, a few bronze young leaves
  S = surface(data, 0, C, C, C);
  spray(S, r, 13, 1.05, 16, (x, y, a, k) => {
    const n = 3 + Math.floor(r() * 5);
    for (let i = 0; i < n; i++) {
      const b = r() * 6.283, d = Math.sqrt(r()) * 11, R = 3.6 + r() * 1.7;
      const px = x + Math.cos(b) * d, py = y + Math.sin(b) * d;
      if (px < R + 3 || px > S.W - R - 3 || py < R || py > S.H - R - 3) continue;
      S.blossom(px, py, R, r() * 6.283, 0.62 + 0.2 * k + 0.18 * r(), tilt(), tilt());
    }
  });
  // a spruce branch: a woody spine, side twigs swept forward, dense needles
  S = surface(data, C, C, C / 2, C);
  const mid = C / 4;
  const needles = (x0, y0, x1, y1, len) => {
    const l = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(l / 4)), a = Math.atan2(y1 - y0, x1 - x0);
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
      for (const s of [-1, 1]) {
        const b = a + s * (0.62 + r() * 0.35), q = len * (0.75 + 0.4 * r());
        S.line(x, y, x + Math.cos(b) * q, y + Math.sin(b) * q, 1.7, 0.7, 0.36 + 0.34 * r() + 0.24 * t, 0.5 + s * 0.2, tilt());
      }
    }
  };
  for (let i = 0; i < 30; i++) {
    const t = i / 30, y = 4 + t * 224, side = i % 2 ? 1 : -1;
    const len = 46 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.26 + 0.74 * t)), 0.7) * (0.5 + 0.6 * r()) + 5;
    const a = Math.PI / 2 + side * (0.95 - 0.35 * t + (r() - 0.5) * 0.4), b = a - side * (0.1 + r() * 0.5);
    // a kinked side twig: the outer half sweeps forward, some of them forked
    const xm = mid + Math.cos(a) * len * 0.5, ym = y + Math.sin(a) * len * 0.5;
    const x1 = xm + Math.cos(b) * len * 0.5, y1 = Math.min(C - 8, ym + Math.sin(b) * len * 0.5);
    S.line(mid, y, xm, ym, 1.2, 0.8, WOOD);
    needles(mid, y, xm, ym, 9);
    needles(xm, ym, x1, y1, 8);
    if (len > 26) needles(xm, ym, xm + Math.cos(a + side * 0.35) * len * 0.42, ym + Math.sin(a + side * 0.35) * len * 0.42, 7);
  }
  S.line(mid, 0, mid, 236, 2.2, 0.7, WOOD);
  needles(mid, 170, mid, 240, 10);
  // a tuft of grass: arching blades, a few seed heads
  S = surface(data, C + C / 2, C, C / 2, C);
  for (let i = 0; i < 46; i++) {
    const x0 = mid + (r() - 0.5) * 62, lean = (x0 - mid) / 40 + (r() - 0.5) * 0.9, h = 90 + 140 * r() * (1 - 0.35 * Math.abs(lean));
    const tone = 0.36 + 0.4 * (i / 46) + 0.2 * r(), g = tilt(), b = tilt();
    let px = x0, py = 0;
    for (let k = 1; k <= 5; k++) {
      const t = k / 5, x = Math.max(6, Math.min(S.W - 7, x0 + lean * 34 * t * t)), y = h * (t - 0.12 * t * t * Math.abs(lean));
      S.line(px, py, x, y, 2.3 * (1 - (k - 1) / 5.4), 2.3 * (1 - k / 5.4), tone * (0.75 + 0.3 * t), g, b);
      px = x; py = y;
    }
    if (i % 6 === 5) for (let k = 0; k < 7; k++) S.line(px, py - k * 5, px + (k % 2 ? 4 : -4), py - k * 5 + 6, 1.7, 0.8, 0.9, g, b);
  }
}

// A geranium's leaf: round, its rim scalloped, open at the stalk, a darker band inside.
const scallop = (s, t) => {
  const ly = t - 0.46, th = Math.atan2(s, ly), ath = Math.abs(th), q = Math.hypot(s, ly);
  const lobe = Math.abs(Math.sin(th * 4.5)); // 0 between two scallops
  const reach = (0.47 + 0.045 * Math.sqrt(lobe)) * (ath > 2.78 ? 0.4 : 1);
  const zone = Math.max(0, 1 - Math.abs(q - 0.27) / 0.09);
  return [(reach - q) * 0.95, (lobe > 0.965 && q > 0.05 ? 1.13 : 0.97) * (1 - 0.2 * zone) * (0.88 + 0.28 * q)];
};

function drawPlants(data) {
  const r = mulberry32(4711), tilt = tilts(r), leafy = leafing(r, tilt), UP = Math.PI / 2;
  const mid = C / 4;
  // geranium: every leaf on its own stalk from the crown of the plant, big ones low and outside
  let S = surface(data, 0, 0, C, C);
  const round = stampOf(scallop), n = 46;
  for (let i = 0; i < n; i++) {
    const k = i / n, a = UP + (r() - 0.5) * 2.7, reach = (0.26 + 0.74 * Math.sqrt(r())) * 176;
    const L = (50 - 16 * r()) * (1 - 0.14 * k), x = Math.max(L * 0.6, Math.min(C - L * 0.6, C / 2 + Math.cos(a) * reach * 0.86));
    const y = Math.max(L * 0.35, Math.min(C - L - 6, 8 + Math.sin(a) * reach));
    const b = a + (r() - 0.5) * 1.5, dx = Math.cos(b), dy = Math.sin(b);
    const mx = C / 2 + (x - C / 2) * 0.35, my = y * 0.6;
    S.line(C / 2 + (r() - 0.5) * 16, 0, mx, my, 2, 1.7, 0.09); S.line(mx, my, x, y, 1.7, 1.4, 0.12);
    if (x + dx * L < 6 || x + dx * L > C - 6 || y + dy * L > C - 6) continue;
    S.leaf(round, x, y, dx, dy, L, 0.4 + 0.36 * k + 0.2 * r(), tilt(), tilt(), 0.62 + 0.38 * r());
  }
  // a shrub: fine twigs, small oval leaves, close
  S = surface(data, C, 0, C, C);
  spray(S, r, 17, 1.05, 11, leafy(S, ovateStamp(), 15, 3));
  // a vine: three stems of uneven length, a leaf at each joint
  S = surface(data, 0, C, C / 2, C);
  for (let j = 0; j < 3; j++) {
    const len = [238, 176, 120][j], lean = [0, -19, 21][j], ph = r() * 6.28;
    const at = (t) => [mid + lean * Math.min(1, t * 2.2) + Math.sin(t * 7 + ph) * 7 * t, len * t];
    const m = Math.round(len / 8.5);
    for (let i = 0; i < m; i++) {
      const p = at(i / m), q = at((i + 1) / m), side = i % 2 ? 1 : -1;
      S.line(p[0], p[1], q[0], q[1], 1.5, 1.2, 0.1);
      const a = UP + side * (0.75 + 0.6 * r()), L = (24 - 11 * (i / m)) * (0.8 + 0.4 * r());
      const dx = Math.cos(a), dy = Math.sin(a);
      if (q[0] + dx * L < 5 || q[0] + dx * L > S.W - 5 || q[1] + dy * L > S.H - 5) continue;
      S.leaf(ovateStamp(), q[0], q[1], dx, dy, L, 0.42 + 0.4 * r() + 0.12 * (i / m), tilt(), tilt(), 1.15);
    }
  }
  // lavender: grey-green needles below, thin stalks, and loose spikes of florets
  S = surface(data, C / 2, C, C / 2, C);
  for (let i = 0; i < 30; i++) {
    const a = UP + (r() - 0.5) * 1.5, l = 46 + 56 * r(), x0 = mid + (r() - 0.5) * 24;
    S.line(x0, 0, Math.max(6, Math.min(S.W - 7, x0 + Math.cos(a) * l)), Math.sin(a) * l, 2.3, 0.8, 0.07 + 0.08 * r(), tilt(), tilt());
  }
  for (let i = 0; i < 13; i++) {
    const lean = ((i * 5) % 13 / 12 - 0.5) * 2, h = 150 + 88 * r() - 26 * Math.abs(lean), x0 = mid + lean * 9;
    const at = (t) => [x0 + lean * 40 * t * t, h * t], hd = 1 - (0.26 + 0.1 * r());
    const p = at(0.5), q = at(hd), e = at(1);
    S.line(x0, 0, p[0], p[1], 1.5, 1.3, 0.12); S.line(p[0], p[1], q[0], q[1], 1.3, 1.1, 0.13); S.line(q[0], q[1], e[0], e[1], 1.2, 0.9, 0.5);
    for (let k = 0; k < 9; k++) {
      const f = k / 8, c = at(hd + (1 - hd) * f), w = 4.6 * (1 - 0.6 * f) + 0.6;
      for (const s of [-1, 1]) S.line(c[0], c[1], c[0] + s * w, c[1] + 3.4, 2.4 - f, 1.3, 0.46 + 0.42 * r(), 0.5 + s * 0.24, tilt());
    }
  }
  // small open flowers and buds on branching stalks, with a few leaves of their own
  S = surface(data, C, C, C / 2, C);
  const heads = [];
  for (let i = 0; i < 6; i++) {
    const lean = ((i * 3) % 6 / 5 - 0.5) * 2, h = 128 + 78 * r(), x0 = mid + lean * 8, x1 = mid + lean * 30, xm = (x0 + x1) / 2 - lean * 5;
    S.line(x0, 0, xm, h * 0.55, 1.6, 1.4, 0.11); S.line(xm, h * 0.55, x1, h, 1.4, 1.1, 0.12);
    for (let k = 0; k < 5; k++) {
      const t = 0.2 + 0.15 * k, y = h * t, x = t < 0.55 ? x0 + (xm - x0) * t / 0.55 : xm + (x1 - xm) * (t - 0.55) / 0.45, a = UP + (k % 2 ? 1 : -1) * (0.7 + 0.5 * r()), L = 24 - 2.5 * k;
      if (x + Math.cos(a) * L > 5 && x + Math.cos(a) * L < S.W - 5) S.leaf(ovateStamp(), x, y, Math.cos(a), Math.sin(a), L, 0.45 + 0.5 * r(), tilt(), tilt(), 0.9, true);
    }
    for (let k = 0; k < 3; k++) {
      const a = UP + (k - 1) * 0.95 + (r() - 0.5) * 0.4, l = k === 1 ? 20 : 15 + 12 * r();
      const x = x1 + Math.cos(a) * l, y = h - 6 + Math.sin(a) * l;
      S.line(x1, h - 6, x, y, 1.1, 0.9, 0.12);
      heads.push([x, y]);
    }
  }
  heads.forEach(([x, y], i) => {
    const R = i % 5 === 4 ? 5.5 : 9.5 + 3.5 * r();
    S.blossom(Math.max(R + 4, Math.min(S.W - R - 4, x)), Math.min(S.H - R - 4, y), R, r() * 6.28, 0.58 + 0.4 * (((i * 7) % heads.length) / heads.length), tilt(), tilt());
  });
  // strap leaves: a fountain of arching blades, light along the rib
  S = surface(data, C + C / 2, C, C / 2, C);
  for (let i = 0; i < 17; i++) {
    const lean = ((i * 7) % 17 / 16 - 0.5) * 2, h = 238 - 96 * Math.abs(lean) - 40 * r(), x0 = mid + lean * 7, w = 3.6 + 1.3 * r();
    const tone = 0.4 + 0.3 * (i / 17) + 0.22 * r(), g = tilt(), b = tilt();
    let px = x0, py = 0;
    for (let k = 1; k <= 7; k++) {
      const t = k / 7, x = Math.max(6, Math.min(S.W - 7, x0 + lean * 48 * t ** 1.8)), y = h * (t - 0.34 * t ** 3 * Math.abs(lean));
      const wa = w * Math.sin(Math.PI * (0.22 + 0.76 * (k - 1) / 7)), wb = w * Math.sin(Math.PI * (0.22 + 0.76 * t));
      S.line(px, py, x, y, wa, wb, tone * (0.72 + 0.3 * t), g, b);
      px = x; py = y;
    }
  }
}

/** The mip chain: box filtered, each cell's alpha re-centred so its cut covers what level 0 covers. */
function mipmaps(base, cells) {
  const levels = [{ data: base, width: N, height: N }];
  const cover = cells.map(([cx, cy, w, h]) => {
    let n = 0;
    for (let y = cy * N; y < (cy + h) * N; y++) for (let x = cx * N; x < (cx + w) * N; x++) if (base[(y * N + x) * 4 + 3] > 127) n++;
    return n / (w * h * N * N);
  });
  const hist = new Uint32Array(256);
  let prev = base; // the unshifted chain (shifts must not pile up)
  for (let s = N / 2; s >= 1; s >>= 1) {
    const raw = new Uint8Array(s * s * 4), S2 = s * 2;
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const o = (y * s + x) * 4, a = (y * 2 * S2 + x * 2) * 4, b = a + 4, c = a + S2 * 4, d = c + 4;
        // colour weighted by how much leaf there is, so the empty ground never tints it
        const wa = prev[a + 3] + 1, wb = prev[b + 3] + 1, wc = prev[c + 3] + 1, wd = prev[d + 3] + 1, w = wa + wb + wc + wd;
        for (let k = 0; k < 3; k++) raw[o + k] = (prev[a + k] * wa + prev[b + k] * wb + prev[c + k] * wc + prev[d + k] * wd) / w;
        raw[o + 3] = (prev[a + 3] + prev[b + 3] + prev[c + 3] + prev[d + 3] + 2) >> 2;
      }
    }
    const out = raw.slice();
    if (s >= 8) {
      cells.forEach(([cx, cy, cw, ch], i) => {
        const x0 = cx * s, x1 = (cx + cw) * s, y0 = cy * s, y1 = (cy + ch) * s;
        hist.fill(0);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[raw[(y * s + x) * 4 + 3]]++;
        let want = cover[i] * (x1 - x0) * (y1 - y0), t = 255;
        for (; t > 1 && want > 0; t--) want -= hist[t];
        const k = 127.5 / Math.max(1, t);
        for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * s + x) * 4 + 3; out[o] = Math.min(255, raw[o] * k); }
      });
    }
    levels.push({ data: out, width: s, height: s });
    prev = raw;
  }
  return levels;
}

const QUAD = [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5]];
const TREES = [...QUAD, [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.25, 0.5], [0.75, 0.5, 0.25, 0.5]];
const PLANTS = [...QUAD, ...[0, 1, 2, 3].map((i) => [i / 4, 0.5, 0.25, 0.5])];

function build(paint, cells, name) {
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 140; data[i + 1] = 128; data[i + 2] = 128; }
  paint(data);
  const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  t.mipmaps = mipmaps(data, cells);
  t.generateMipmaps = false;
  t.wrapS = t.wrapT = ClampToEdgeWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = 2;
  t.colorSpace = NoColorSpace;
  t.name = name;
  t.needsUpdate = true;
  return t;
}

/** The shared atlas (built on first use). */
export function leafAtlas() {
  return (shared ??= build(draw, TREES, 'leaf-atlas'));
}

/** The small plants' atlas (built on first use). */
export function plantAtlas() {
  return (sharedPlants ??= build(drawPlants, PLANTS, 'plant-atlas'));
}
