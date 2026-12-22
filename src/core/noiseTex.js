// One small tileable noise texture shared by every surface shader (walls,
// asphalt, roofs, water, bark, clouds). Sampling it is far cheaper than hash
// noise in the shader, and its mipmaps make fine detail fade out instead of
// shimmering in the distance. Generated once in code; node-safe.
//   R  soft fbm (large shapes)        G  fine fbm (grit)
//   B  cellular: distance to the nearest cell edge (cracks, stones, 0 at an edge)
//   A  per-texel grain (white noise)
import { DataTexture, RGBAFormat, UnsignedByteType, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter, NoColorSpace } from 'three';

export const NOISE_SIZE = 256;
let shared = null;

const fract = (x) => x - Math.floor(x);
const hash2 = (x, y, s) => fract(Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453);

function lattice(cells, seed) {
  const g = new Float32Array(cells * cells);
  for (let y = 0; y < cells; y++) for (let x = 0; x < cells; x++) g[y * cells + x] = hash2(x, y, seed);
  return (u, v) => { // u, v in [0,1), periodic
    const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y);
    let fx = x - i, fy = y - j;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const i0 = i % cells, i1 = (i + 1) % cells, j0 = (j % cells) * cells, j1 = ((j + 1) % cells) * cells;
    const a = g[j0 + i0] + (g[j0 + i1] - g[j0 + i0]) * fx;
    const b = g[j1 + i0] + (g[j1 + i1] - g[j1 + i0]) * fx;
    return a + (b - a) * fy;
  };
}

function build() {
  const N = NOISE_SIZE, data = new Uint8Array(N * N * 4);
  const soft = [4, 8, 16, 32].map((c, i) => lattice(c, i + 1));
  const fine = [32, 64, 128].map((c, i) => lattice(c, i + 11));
  const CELLS = 12, px = [], py = [];
  for (let j = 0; j < CELLS; j++) for (let i = 0; i < CELLS; i++) { px.push(0.15 + 0.7 * hash2(i, j, 31)); py.push(0.15 + 0.7 * hash2(i, j, 37)); }
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N, o = (y * N + x) * 4;
      let r = 0, a = 0.533;
      for (const f of soft) { r += a * f(u, v); a *= 0.5; }
      let g = 0; a = 0.571;
      for (const f of fine) { g += a * f(u, v); a *= 0.5; }
      const cx = u * CELLS, cy = v * CELLS, ci = Math.floor(cx), cj = Math.floor(cy);
      let d1 = 9, d2 = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const k = ((cj + j + CELLS) % CELLS) * CELLS + ((ci + i + CELLS) % CELLS);
          const d = Math.hypot(ci + i + px[k] - cx, cj + j + py[k] - cy);
          if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
        }
      }
      data[o] = 255 * r; data[o + 1] = 255 * g;
      data[o + 2] = 255 * Math.min(1, (d2 - d1) * 1.4);
      data[o + 3] = 255 * hash2(x, y, 53);
    }
  }
  const t = new DataTexture(data, N, N, RGBAFormat, UnsignedByteType);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 2; // every surface takes several taps of it: 4 costs a third more and shows no more
  t.colorSpace = NoColorSpace;
  t.name = 'shared-noise';
  t.needsUpdate = true;
  return t;
}

/** The shared texture (built on first use). Use it as a uniform: { value: noiseTexture() }. */
export function noiseTexture() {
  return (shared ??= build());
}
