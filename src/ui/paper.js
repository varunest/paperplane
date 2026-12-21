// The letter paper everything in the UI is made of, and the wax that seals it.
// All baked once into canvases (no live filters over the animating scene):
//   paperTile()                 one tileable 320 px swatch of laid-down fibre, lit from the upper left
//   bakeSheet(cv, w, h, opts)   a whole sheet: cut edge, fibre, folds, warm light falling across it
//   bakeSeal(cv, size)          a wax seal stamped with the paper plane
import { hash01 } from './mapCore.js';

export const LIGHT = [-0.62, -0.78]; // where the light comes from on the page (upper left, like the evening sun)
const TILE = 320;

const mk = (w, h = w) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const smooth = (t) => t * t * (3 - 2 * t);

let tile = null;
/** A tileable swatch of cotton paper, near white: multiply it into any paper colour. */
export function paperTile() {
  if (tile) return tile;
  const N = TILE;
  // fibres first, drawn as strokes that wrap round the edges; their tone is read back as height
  const f = mk(N), g = f.getContext('2d', { willReadFrequently: true });
  g.fillStyle = 'rgb(128,128,128)'; g.fillRect(0, 0, N, N);
  g.lineCap = 'round';
  for (let k = 0; k < 300; k++) {
    const x = hash01(k, 1, 71) * N, y = hash01(k, 2, 71) * N, a = hash01(k, 3, 71) * Math.PI * 2;
    const L = 7 + hash01(k, 4, 71) ** 2 * 44, bend = (hash01(k, 5, 71) - 0.5) * L * 0.7;
    const up = hash01(k, 6, 71) > 0.42;
    g.strokeStyle = up ? `rgba(255,255,255,${0.1 + hash01(k, 7, 71) * 0.24})` : `rgba(0,0,0,${0.06 + hash01(k, 7, 71) * 0.16})`;
    g.lineWidth = 0.7 + hash01(k, 8, 71) * 1.1;
    const ex = Math.cos(a) * L, ey = Math.sin(a) * L;
    for (let ox = -N; ox <= N; ox += N) for (let oy = -N; oy <= N; oy += N) {
      if (x + ox < -60 || x + ox > N + 60 || y + oy < -60 || y + oy > N + 60) continue;
      g.beginPath(); g.moveTo(x + ox, y + oy);
      g.quadraticCurveTo(x + ox + ex / 2 - ey / L * bend, y + oy + ey / 2 + ex / L * bend, x + ox + ex, y + oy + ey);
      g.stroke();
    }
  }
  const id = g.getImageData(0, 0, N, N), d = id.data;
  // height = pulp (three octaves of wrapped value noise) + fibre + tooth
  const H = new Float32Array(N * N), tone = new Float32Array(N * N);
  for (const [cell, amp, amt] of [[80, 0, 1], [32, 0.9, 0.5], [8, 0.62, 0.2], [4, 0.46, 0]]) {
    const n = N / cell, v = new Float32Array(n * n);
    for (let i = 0; i < n * n; i++) v[i] = hash01(i, cell, 37) - 0.5;
    const sx = new Float32Array(cell);
    for (let i = 0; i < cell; i++) sx[i] = smooth(i / cell);
    for (let y = 0; y < N; y++) {
      const cy = Math.floor(y / cell), ty = sx[y % cell], r0 = cy * n, r1 = ((cy + 1) % n) * n;
      for (let x = 0; x < N; x++) {
        const cx = Math.floor(x / cell), c1 = (cx + 1) % n, tx = sx[x % cell];
        const a = v[r0 + cx] + (v[r0 + c1] - v[r0 + cx]) * tx, b = v[r1 + cx] + (v[r1 + c1] - v[r1 + cx]) * tx;
        const q = a + (b - a) * ty, o = y * N + x;
        H[o] += q * amp; tone[o] += q * amt;
      }
    }
  }
  for (let i = 0; i < N * N; i++) H[i] += (d[i * 4] - 128) / 128 * 1.5 + (hash01(i, 5, 9) - 0.5) * 0.24;
  for (let y = 0; y < N; y++) {
    const yu = ((y + N - 1) % N) * N, yd = ((y + 1) % N) * N;
    for (let x = 0; x < N; x++) {
      const o = y * N + x, l = y * N + ((x + N - 1) % N), r = y * N + ((x + 1) % N);
      // light grazing the page: slopes facing it are lit
      const lit = (H[r] - H[l]) * -LIGHT[0] * -1 + (H[yd + x] - H[yu + x]) * -LIGHT[1] * -1;
      const v = 246 - lit * -9 + tone[o] * 5;
      const p = o * 4;
      d[p] = v + 2; d[p + 1] = v + tone[o] * 1.5; d[p + 2] = v - 4 + tone[o] * 5; d[p + 3] = 255;
    }
  }
  g.putImageData(id, 0, 0);
  // a few darker flecks, as in any rag paper
  for (let k = 0; k < 15; k++) {
    const x = 4 + hash01(k, 1, 83) * (N - 16), y = 4 + hash01(k, 2, 83) * (N - 16), a = hash01(k, 3, 83) * 6.3, L = 1 + hash01(k, 4, 83) * 5;
    g.strokeStyle = `rgba(128,92,58,${0.1 + hash01(k, 5, 83) * 0.2})`;
    g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * L, y + Math.sin(a) * L); g.stroke();
  }
  tile = f;
  return tile;
}

/** The outline of a hand-cut sheet: straight, but not machine straight. */
function cutPath(w, h, seed, amp) {
  const p = new Path2D();
  const side = (x0, y0, x1, y1, k) => {
    const L = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(L / 9));
    const nx = -(y1 - y0) / L, ny = (x1 - x0) / L; // inward (clockwise walk, y down)
    for (let i = 0; i <= n; i++) {
      const t = i / n, a = (hash01(k, i, seed) * 0.6 + hash01(k, i >> 3, seed + 1) * 0.9) * amp;
      const x = x0 + (x1 - x0) * t + nx * a, y = y0 + (y1 - y0) * t + ny * a;
      if (k === 0 && i === 0) p.moveTo(x, y); else p.lineTo(x, y);
    }
  };
  side(0, 0, w, 0, 0); side(w, 0, w, h, 1); side(w, h, 0, h, 2); side(0, h, 0, 0, 3);
  p.closePath();
  return p;
}

/**
 * Bake a sheet of w x h css px into `cv`.
 * folds: fractions of the height; vfolds: of the width; tilt: how each horizontal panel leans to the light.
 */
export function bakeSheet(cv, w, h, { folds = [], vfolds = [], tilt = [], seed = 3, dpr = 1, color = [255, 248, 233] } = {}) {
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.save();
  g.clip(cutPath(w, h, seed, 1));
  g.fillStyle = `rgb(${color.join(',')})`;
  g.fillRect(0, 0, w, h);
  const fill = (style) => { g.fillStyle = style; g.fillRect(0, 0, w, h); };
  const lin = (x0, y0, x1, y1, ...stops) => { const q = g.createLinearGradient(x0, y0, x1, y1); for (const [t, c] of stops) q.addColorStop(t, c); return q; };

  // fibre
  g.globalCompositeOperation = 'multiply';
  g.save(); g.scale(0.72, 0.72); g.fillStyle = g.createPattern(paperTile(), 'repeat'); g.fillRect(0, 0, w / 0.72, h / 0.72); g.restore();
  // the evening light falling across: warm from the upper left, falling off into a soft cool shade
  fill(lin(0, 0, w * 0.75, h, [0, 'rgb(255,252,244)'], [0.45, 'rgb(253,248,238)'], [1, 'rgb(236,224,212)']));
  // each panel leans a little differently after being folded
  const ys = [0, ...folds, 1];
  for (let i = 0; i < ys.length - 1; i++) {
    const y0 = ys[i] * h, y1 = ys[i + 1] * h, t = tilt[i] ?? 0;
    const near = `rgba(120,86,58,${Math.max(0, t)})`, far = `rgba(120,86,58,${Math.max(0, -t)})`;
    g.fillStyle = lin(0, y0, 0, y1, [0, near], [1, far]);
    g.fillRect(0, y0, w, y1 - y0);
  }
  g.globalCompositeOperation = 'source-over';

  // creases: shade gathering in the valley, a lit ridge under it, the fibre worn pale along the line
  const crease = (at, len, vertical, k) => {
    g.save();
    if (vertical) { g.translate(at, 0); g.rotate(Math.PI / 2); g.scale(1, -1); } else g.translate(0, at);
    g.fillStyle = lin(0, -15, 0, 17, [0, 'rgba(112,78,50,0)'], [0.36, 'rgba(112,78,50,.07)'], [0.465, 'rgba(96,64,40,.2)'], [0.5, 'rgba(255,252,244,.62)'], [0.6, 'rgba(255,252,244,.26)'], [1, 'rgba(255,252,244,0)']);
    g.fillRect(0, -15, len, 32);
    // the line itself wavers by a hair and comes and goes
    g.lineWidth = 0.8;
    for (let x = 0, y = -0.4; x < len; x += 11) {
      const v = hash01(Math.round(x), k, 6), y1 = -0.4 + (hash01(Math.round(x), k, 5) - 0.5) * 0.7;
      g.strokeStyle = `rgba(104,70,44,${0.08 + v * 0.16})`;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + 11, y1); g.stroke();
      y = y1;
    }
    g.restore();
  };
  folds.forEach((f, k) => crease(f * h, w, false, k + 1));
  vfolds.forEach((f, k) => crease(f * w, h, true, k + 11));

  // handling: the faintest buckles, wide and soft
  for (let k = 0; k < 5; k++) {
    const x = hash01(k, 1, seed + 40) * w, y = hash01(k, 2, seed + 40) * h, R = (0.16 + hash01(k, 3, seed + 40) * 0.2) * Math.max(w, h);
    const q = g.createRadialGradient(x, y, 0, x, y, R);
    const c = k & 1 ? '255,250,238' : '134,100,70';
    q.addColorStop(0, `rgba(${c},${k & 1 ? 0.2 : 0.055})`); q.addColorStop(1, `rgba(${c},0)`);
    fill(q);
  }
  g.restore();
  // the cut edge: thickness catching light above and left, in shade below and right
  const rim = cutPath(w, h, seed, 1);
  g.save(); g.clip(rim);
  g.lineWidth = 1.6; g.strokeStyle = lin(0, 0, w, h, [0, 'rgba(255,255,255,.9)'], [0.42, 'rgba(255,255,255,.35)'], [0.58, 'rgba(120,84,56,.22)'], [1, 'rgba(104,70,46,.42)']);
  g.stroke(rim);
  g.restore();
}

/** Press a wax seal of `size` css px into `cv`. Real relief: a height field, lit from the upper left. */
export function bakeSeal(cv, size, dpr = 2) {
  const N = Math.round(size * dpr);
  cv.width = cv.height = N;
  const g = cv.getContext('2d', { willReadFrequently: true });
  // the die: a paper plane inside a ring, slightly blurred by the wax
  const die = mk(N), q = die.getContext('2d', { willReadFrequently: true });
  const u = N / 100;
  q.filter = `blur(${0.7 * u}px)`;
  q.fillStyle = '#fff'; q.strokeStyle = '#fff'; q.lineJoin = 'round';
  q.lineWidth = 1.6 * u; q.beginPath(); q.arc(N / 2, N / 2, 29.5 * u, 0, 7); q.stroke();
  q.save(); q.translate(N / 2, N / 2 + 1 * u); q.rotate(-0.12); q.scale(u, u);
  q.fill(new Path2D('M-20 1 L20 -14 L-6 6Z')); q.fill(new Path2D('M-2 7.5 L20 -14 L8 15Z')); q.fill(new Path2D('M-5.5 8.5 L-1 11.5 L-5 17Z'));
  q.restore();
  const D = q.getImageData(0, 0, N, N).data;
  const H = new Float32Array(N * N), M = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x + 0.5) / N * 2 - 1, dy = (y + 0.5) / N * 2 - 1, r = Math.hypot(dx, dy), a = Math.atan2(dy, dx);
    // the wax ran a little before the stamp came down
    const edge = 0.86 + 0.035 * Math.sin(a * 3 + 0.7) + 0.024 * Math.sin(a * 5 + 2.1) + 0.014 * Math.sin(a * 9 + 4);
    const o = y * N + x, k = r / edge;
    M[o] = Math.min(1, Math.max(0, (edge - r) * N * 0.5));
    const rim = Math.sqrt(Math.max(0, 1 - Math.min(1, Math.max(0, (k - 0.82) / 0.18)) ** 2)); // the rounded outer lip
    const press = smooth(Math.min(1, Math.max(0, (0.78 - k) / 0.08)));                      // the flat the die left
    H[o] = (rim * 7 - press * 3.2 + (D[o * 4 + 3] / 255) * 2.3 * press + 0.25 * Math.sin(dx * 9 + dy * 4) * Math.sin(dy * 7)) * u;
  }
  const id = g.createImageData(N, N), d = id.data;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const o = y * N + x, p = o * 4;
    if (!M[o]) continue;
    const nx = H[y * N + Math.max(0, x - 1)] - H[y * N + Math.min(N - 1, x + 1)], ny = H[Math.max(0, y - 1) * N + x] - H[Math.min(N - 1, y + 1) * N + x];
    const l = Math.hypot(nx, ny, 2), X = nx / l, Y = ny / l, Z = 2 / l;
    const dif = Math.max(0, X * -0.45 + Y * -0.6 + Z * 0.66), h = Math.max(0, X * -0.27 + Y * -0.36 + Z * 0.89);
    const sp = h ** 26 * 0.16 + h ** 90 * 0.22, k = 0.36 + 0.78 * dif;
    d[p] = 158 * k + 255 * sp; d[p + 1] = 46 * k + 226 * sp; d[p + 2] = 34 * k + 196 * sp; d[p + 3] = 255 * M[o];
  }
  g.putImageData(id, 0, 0);
}
