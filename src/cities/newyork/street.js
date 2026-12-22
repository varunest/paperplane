// Down in the streets and over the river: the stone bridge's towers and cables, and the
// bright signs on the last streets before her plaza.
import { range, chance, pick } from '../../core/rng.js';
import { lin, shade } from '../../world/builder.js';
import { SURF } from '../../world/surf.js';
import { deckHeight, RIVER } from '../../world/districts.js';

const GRANITE = lin(0xa8937a), CABLE = lin(0x6a6258), FRAME = lin(0x23262b);
const LIGHTS = [0xff5a6e, 0xffb13d, 0x35c4e8, 0x6f7bff, 0xf8f0dc, 0x45d6a0, 0xff7fc4].map(lin);
const T = { half: 10.6, thick: 3, h: 35, open: 7.7, spring: 15, head: 25 }; // the bridge tower, m: well under the wind, with room to fly through

const DRAW = {
  /** Two granite piers joined over a pointed arch; cables from the top to the banks and across. */
  bridgeTower(e, P, lod) {
    const { x, z, s } = e, n = lod ? 5 : 10;
    P.surf(SURF.STONE, 110).color(GRANITE);
    const pier = (T.half - T.open) / 2;
    for (const k of [-1, 1]) { P.box(x + k * (T.open + pier), z, 1, 0, pier, T.thick, -1.2, T.head, null); P.box(x + k * (T.open + pier), z, 1, 0, pier + 0.5, T.thick + 0.5, -1.2, 3); }
    P.box(x, z, 1, 0, T.half, T.thick, T.head, T.h, null);
    P.box(x, z, 1, 0, T.half + 0.7, T.thick + 0.7, T.h, T.h + 1.3, null); P.box(x, z, 1, 0, T.half + 0.4, T.thick + 0.4, T.head + 5, T.head + 5.7, null);
    // the pointed arch: spandrels between the springing and the head
    const arc = (t) => T.spring + (T.head - T.spring) * Math.sqrt(Math.max(0, 1 - t ** 1.7));
    for (const k of [-1, 1]) for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, a = [x + k * T.open * t0, arc(t0)], b = [x + k * T.open * t1, arc(t1)];
      for (const f of [-1, 1]) P.quad([a[0], a[1], z + f * T.thick], [b[0], b[1], z + f * T.thick], [b[0], T.head, z + f * T.thick], [a[0], T.head, z + f * T.thick], [0, 0, f]);
      P.quad([a[0], a[1], z - T.thick], [b[0], b[1], z - T.thick], [b[0], b[1], z + T.thick], [a[0], a[1], z + T.thick], [-k, -1, 0]);
    }
    P.surf(SURF.METAL, 120, 120).color(CABLE);
    const deck = (zz) => (Math.abs(zz - RIVER.z) < 26 ? deckHeight(zz - RIVER.z) : 0.2);
    for (const k of [-1, 1]) {
      const cx = x + k * 7.9, m = lod ? 6 : 14, half = Math.abs(z - RIVER.z);
      const main = (u) => 9 + (T.h - 9) * u * u;           // half the middle span: the middle to the tower
      const pts = [];
      for (let i = 0; i <= m; i++) pts.push([cx, main(i / m), RIVER.z + s * half * (i / m)]);
      const L = 62;                                         // and down to its anchorage
      for (let i = 1; i <= m; i++) pts.push([cx, 0.6 + (T.h - 0.6) * (1 - i / m) ** 1.6, z + s * L * (i / m)]);
      for (let i = 0; i + 1 < pts.length; i++) P.beam(pts[i], pts[i + 1], 0.22);
      if (!lod) for (const p of pts) { const y = deck(p[2]); if (p[1] - y > 1.5) P.beam([p[0], y, p[2]], p, 0.05); }
    }
    P.surf(0);
  },

  /** A bright sign on a front: panels of colour, bars and discs, no words. */
  sign(e, P, lod, pools) {
    const { x, z, nx, nz, w, y, h, art } = e, ex = -nz, ez = nx;
    P.surf(SURF.METAL).color(FRAME); P.box(x, z, ex, ez, w + 0.3, 0.35, y - 0.3, y + h + 0.3, null); P.surf(0);
    const r = (k) => { const v = Math.sin((e.seed + k) * 127.1) * 43758.5453; return v - Math.floor(v); };
    const at = (u, v) => [x + nx * 0.4 + ex * u * w, y + v * h, z + nz * 0.4 + ez * u * w];
    const panel = (u0, u1, v0, v1, rgb, k = 0.9, d = 0) => {
      P.color(shade(rgb, 0.5)).emit(shade(rgb, k), 0);
      const o = (p) => [p[0] + nx * d, p[1], p[2] + nz * d];
      P.quad(o(at(u0, v0)), o(at(u1, v0)), o(at(u1, v1)), o(at(u0, v1)), [nx, 0, nz]);
    };
    const [A, B, C] = art.map((i) => LIGHTS[i]);
    panel(-1, 1, 0, 1, A, 0.5);
    if (!lod) {
      const kind = Math.floor(r(1) * 3);
      if (kind === 0) for (let k = 0; k < 6; k++) panel(-0.86, -0.5 + 1.3 * r(k + 2), 0.08 + k * 0.145, 0.16 + k * 0.145, k % 2 ? B : C, 1.1, 0.03);
      else if (kind === 1) { panel(-1, 1, 0, 0.32, B, 0.7, 0.02); panel(-0.55, 0.55, 0.42, 0.86, C, 1.1, 0.03); }
      else for (let k = 0; k < 12; k++) {
        const a0 = (k / 12) * 2 * Math.PI, a1 = ((k + 1) / 12) * 2 * Math.PI, R = Math.min(w, h / 2) * 0.62, q = (a) => [(Math.cos(a) * R) / w, 0.5 + (Math.sin(a) * R) / h], c = at(0, 0.5), p0 = at(...q(a0)), p1 = at(...q(a1)), o = (p) => [p[0] + nx * 0.03, p[1], p[2] + nz * 0.03];
        P.color(shade(C, 0.5)).emit(shade(C, 1.1), 0); P.tri(o(c), o(p0), o(p1), [nx, 0, nz]);
      }
    }
    P.emit(null);
    if (y < 16) pools?.add(x + nx * 5, 0.17, z + nz * 5, w + 3, 0.35, 0.8);
  },
};

function extra(e, P, C, pools, lod) { DRAW[e.kind]?.(e, P, lod, pools); }

function extraColliders(e, add) {
  const box = (cx, cz, ax, az, ha, hb, y0, y1) => add({ shape: 'box', kind: 'solid', tag: 'building', cx, cz, ax, az, ha, hb, y0, y1 });
  if (e.kind === 'bridgeTower') {
    const pier = (T.half - T.open) / 2;
    for (const k of [-1, 1]) box(e.x + k * (T.open + pier), e.z, 1, 0, pier, T.thick, 0, T.head);
    box(e.x, e.z, 1, 0, T.half, T.thick, T.head, T.h + 1.3);
  } else if (e.kind === 'sign') box(e.x, e.z, -e.nz, e.nx, e.w, 0.4, e.y, e.y + e.h);
}

/** Signs up the fronts on the last streets before her plaza. */
function street(tile, g, r, api) {
  if (g.district !== 'cafe') return;
  // the front a sign hangs on: a building three metres in from the sidewalk's edge
  const front = (t, side) => {
    const p = api.segPoint(g, t, side * 15);
    return api.blockLayout(...(side < 0 ? g.left : g.right)).buildings.find((b) => Math.abs(p.x - b.cx) < (b.az ? b.halfB : b.halfA) && Math.abs(p.z - b.cz) < (b.az ? b.halfA : b.halfB));
  };
  for (const side of [-1, 1]) {
    for (let t = range(r, 6, 10); t < g.len - 6; t += range(r, 13, 18)) {
      let y = range(r, 6, 8);
      const w = range(r, 3.6, 5.6), p = api.segPoint(g, t, side * 11.6);
      if (api.blocked(p) || !chance(r, 0.85)) continue;
      const A = front(t - w, side), B = front(t + w, side);
      if (!A || !B) continue;
      for (let k = chance(r, 0.6) ? 2 : 1; k > 0; k--) {
        const h = range(r, 5, 9);
        if (y + h > Math.min(A.tiers[0].y1, B.tiers[0].y1) - 1) break;
        const a = Math.floor(r() * LIGHTS.length), art = [a, (a + pick(r, [1, 2, 3])) % LIGHTS.length, (a + pick(r, [4, 5])) % LIGHTS.length];
        tile.extras.push({ kind: 'sign', x: p.x, z: p.z, nx: -side * g.rx, nz: -side * g.rz, w, y, h, art, seed: Math.floor(r() * 9999) });
        y += h + 1.2;
      }
    }
  }
}

export const hooks = { extra, extraColliders, street };
