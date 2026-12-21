// R3 world detail: tree species with trunks, limbs and leafy crowns (rich near,
// cheap far), plants with leaves and blossoms, hedges, finer street props, and
// pedestrians with part-based clothing variety.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Group } from 'three';
import { medianMs, expectWithinBudget } from '../helpers/timing.js';
import { Geo } from '../../src/world/builder.js';
import { PoolGeo } from '../../src/world/props.js';
import { SPECIES, speciesOf, buildTree, plant, pottedPlant, boxPlants, hedge, flower, leaf, grassTuft } from '../../src/world/flora.js';
import { buildStreetProp } from '../../src/world/streetProps.js';
import { createLife } from '../../src/world/life.js';
import { createMaterials } from '../../src/world/materials.js';
import { leafAtlas, plantAtlas, LEAF_ATLAS_SIZE } from '../../src/world/leafAtlas.js';
import { LEAF_GLSL } from '../../src/world/shaders/foliage.js';

const T = (kind, seed, extra = {}) => ({ x: 10, y: 0, z: -20, h: 9, r: 3.2, kind, seed, ...extra });
const tris = (P) => P.count / 3;
function bounds(P) {
  const a = P.pos.view();
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < a.length; i += 3) {
    for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], a[i + k]); hi[k] = Math.max(hi[k], a[i + k]); }
  }
  return { lo, hi };
}

describe('flora: trees', () => {
  it('picks a species per tree, deterministically, and covers the palette of species', () => {
    const seen = new Set();
    for (const kind of ['round', 'tall', 'wide', 'blossom']) {
      for (let s = 1; s < 200; s += 7) {
        const sp = speciesOf(T(kind, s));
        expect(SPECIES).toContain(sp);
        expect(speciesOf(T(kind, s))).toBe(sp);
        seen.add(sp);
      }
    }
    for (const sp of SPECIES) expect(seen.has(sp)).toBe(true);
  });

  it('near trees are far richer than mid ones; the lite near crown sits between', () => {
    for (const kind of ['round', 'tall', 'wide', 'blossom']) {
      const near = new Geo({ emit: true }), lite = new Geo({ emit: true }), mid = new Geo({ emit: true });
      buildTree(near, T(kind, 5), 0);
      buildTree(lite, T(kind, 5), 0, { lite: true });
      buildTree(mid, T(kind, 5), 1);
      expect(tris(mid)).toBeGreaterThan(20);
      expect(tris(near)).toBeGreaterThan(tris(mid) * 4);
      expect(tris(lite)).toBeLessThanOrEqual(tris(near));
      expect(tris(lite)).toBeGreaterThan(tris(mid));
    }
  });

  it('is deterministic and stays inside its envelope (no crown through a wall)', () => {
    for (const kind of ['round', 'tall', 'wide', 'blossom']) {
      for (const lod of [0, 1]) {
        const a = new Geo({ emit: true }), b = new Geo({ emit: true });
        const t = T(kind, 11);
        buildTree(a, t, lod);
        buildTree(b, t, lod);
        expect(Array.from(a.pos.view())).toEqual(Array.from(b.pos.view()));
        const { lo, hi } = bounds(a);
        expect(hi[1]).toBeLessThanOrEqual(t.h * 1.08);
        expect(lo[1]).toBeGreaterThan(-0.3);
        for (const k of [0, 2]) {
          const c = k === 0 ? t.x : t.z;
          expect(hi[k] - c).toBeLessThan(t.r * 1.4);
          expect(c - lo[k]).toBeLessThan(t.r * 1.4);
        }
      }
    }
  });

  it('records the blossoms anchor for blossom trees and sways the crown, not the root', () => {
    const P = new Geo({ emit: true });
    buildTree(P, T('blossom', 3), 0);
    expect(P.anchors?.blossoms?.length).toBe(1);
    const sway = P.sway?.view?.() ?? null;
    if (sway) {
      let maxSway = 0;
      for (let i = 0; i < sway.length; i += 2) maxSway = Math.max(maxSway, sway[i]);
      expect(maxSway).toBeGreaterThan(0.05);
    }
    const plain = new Geo({ emit: true });
    buildTree(plain, T('round', 3), 0);
    expect(plain.anchors?.blossoms).toBeUndefined();
  });

  it('crowns are sprays cut per species (aLeaf) at every detail level, on barked wood', () => {
    const kindsOf = (P) => {
      const g = P.toGeometry(), a = g.attributes.aLeaf;
      expect(a).toBeTruthy();
      expect(a.count).toBe(g.attributes.position.count);
      const ks = new Set();
      for (let i = 0; i < a.count; i++) ks.add(a.getZ(i));
      return [...ks];
    };
    const kinds = new Map();
    for (const [kind, seed] of [['round', 1], ['round', 2], ['round', 3], ['round', 4], ['wide', 1], ['blossom', 1], ['tall', 3], ['tall', 50]]) {
      const t = T(kind, seed), sp = speciesOf(t);
      for (const [lod, opts] of [[0, {}], [0, { lite: true }], [1, {}]]) {
        const P = new Geo({ emit: true });
        buildTree(P, t, lod, opts);
        const ks = kindsOf(P);
        // one leaf per tree, the same one near and far (no change of look with distance)
        const card = ks.filter((k) => k > 0.5 && k < 8.5);
        expect(card.length).toBe(1);
        if (kinds.has(sp)) expect(card[0]).toBe(kinds.get(sp));
        kinds.set(sp, card[0]);
        // the inside of a bough is a shell of that same leaf; the wood is bark
        for (const k of ks) expect(k === card[0] || k === card[0] + 10 || (k > 20 && k < 25)).toBe(true);
        expect(ks.some((k) => k > 20)).toBe(true);
      }
    }
    // each species has its own leaf
    expect(new Set(kinds.values()).size).toBe(kinds.size);
    expect(kinds.size).toBeGreaterThanOrEqual(5);
  });

  it('a tree keeps its shape and tone from mid to near distance (no pop)', () => {
    const look = (P) => {
      const p = P.pos.view(), c = P.col.view(), l = P.lf.view();
      const m = [0, 0, 0], q = [0, 0, 0]; let n = 0, tone = 0;
      for (let i = 0; i < p.length; i += 3) {
        if (l[i + 2] < 0.5 || l[i + 2] > 8.5) continue; // the leaves
        n++; tone += c[i + 1];
        for (let k = 0; k < 3; k++) { m[k] += p[i + k]; q[k] += p[i + k] ** 2; }
      }
      return { mean: m.map((v) => v / n), size: q.map((v, k) => Math.sqrt(v / n - (m[k] / n) ** 2)), tone: tone / n };
    };
    for (const kind of ['round', 'tall', 'wide', 'blossom']) {
      for (const seed of [3, 11, 50]) {
        const a = new Geo({ emit: true }), b = new Geo({ emit: true });
        const t = T(kind, seed);
        buildTree(a, t, 0); buildTree(b, t, 1);
        const A = look(a), B = look(b);
        for (let k = 0; k < 3; k++) {
          expect(Math.abs(A.mean[k] - B.mean[k])).toBeLessThan(0.8);
          expect(B.size[k] / A.size[k]).toBeGreaterThan(0.7);
          expect(B.size[k] / A.size[k]).toBeLessThan(1.45);
        }
        expect(B.tone / A.tone).toBeGreaterThan(0.7);
        expect(B.tone / A.tone).toBeLessThan(1.4);
      }
    }
  });

  it('the leaf atlas builds in node, with mipmaps that keep every spray covered', () => {
    const t = leafAtlas();
    const N = LEAF_ATLAS_SIZE;
    expect(leafAtlas()).toBe(t); // shared
    expect(t.mipmaps.length).toBe(Math.log2(N) + 1);
    const cover = (lv, cx, cy) => {
      const { data, width: s } = t.mipmaps[lv]; let n = 0;
      for (let y = cy * s; y < (cy + 0.5) * s; y++) for (let x = cx * s; x < (cx + 0.5) * s; x++) if (data[(y * s + x) * 4 + 3] > 127) n++;
      return n / (s * s / 4);
    };
    for (const [cx, cy] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5]]) {
      const c0 = cover(0, cx, cy);
      expect(c0).toBeGreaterThan(0.15);
      expect(c0).toBeLessThan(0.7);
      for (const lv of [1, 2, 3, 4, 5]) expect(Math.abs(cover(lv, cx, cy) - c0)).toBeLessThan(0.08);
    }
  });

  it('the plant atlas has every cell drawn, and green stalks under coloured petals', () => {
    const t = plantAtlas(), N = LEAF_ATLAS_SIZE, { data } = t.mipmaps[0];
    expect(plantAtlas()).toBe(t);
    for (const [cx, cy, w, blooms] of [[0, 0, 2, 0], [2, 0, 2, 0], [0, 1, 1, 0], [1, 1, 1, 1], [2, 1, 1, 1], [3, 1, 1, 0]]) {
      let n = 0, green = 0, lit = 0;
      for (let y = cy * N / 2; y < (cy + 1) * N / 2; y++) for (let x = cx * N / 4; x < (cx + w) * N / 4; x++) {
        const o = (y * N + x) * 4;
        if (data[o + 3] > 127) { n++; if (data[o] < 51) green++; else lit++; }
      }
      expect(n / (w * N * N / 8)).toBeGreaterThan(0.12);
      expect(lit).toBeGreaterThan(200);
      if (blooms) expect(green).toBeGreaterThan(200);
    }
  });

  it('a near tree builds within a time slice', () => {
    const P = new Geo({ emit: true });
    const ms = medianMs(() => buildTree(P, T('round', 9), 0), 7);
    expectWithinBudget(expect, ms, 2.5);
  });
});

describe('flora: plants', () => {
  it('plants, pots, flower boxes, hedges and grass produce leaves and blossoms', () => {
    const run = (f) => { const P = new Geo({ emit: true }); f(P); return tris(P); };
    expect(run((P) => leaf(P, [0, 0, 0], [0, 1, 0], [0, 0, 1], 0.3, 0.1))).toBeGreaterThan(0);
    expect(run((P) => flower(P, [0, 0, 0], [0, 1, 0], 0.06, [1, 0.3, 0.3], [1, 0.9, 0.2]))).toBeGreaterThanOrEqual(5);
    expect(run((P) => grassTuft(P, 0, 0, 0, 0.2, [0.3, 0.5, 0.2], Math.random))).toBeGreaterThan(0);
    for (const shape of ['mound', 'spiky', 'ball']) {
      const near = run((P) => plant(P, 0, 0, 0, { shape, blooms: [[1, 0.4, 0.5]], seed: 4 }));
      const far = run((P) => plant(P, 0, 0, 0, { shape, blooms: [[1, 0.4, 0.5]], seed: 4, lod: 1 }));
      expect(near).toBeGreaterThan(far);
      expect(far).toBeGreaterThan(0);
    }
    expect(run((P) => pottedPlant(P, 0, 0, 0, { r: 0.2, h: 0.3 }, { seed: 2 }))).toBeGreaterThan(50);
    const box0 = run((P) => boxPlants(P, 0, 0, 0, 1, 0, 0, 1, 0.5, 3, [1, 0, 0], [1, 1, 0], 0));
    const box1 = run((P) => boxPlants(P, 0, 0, 0, 1, 0, 0, 1, 0.5, 3, [1, 0, 0], [1, 1, 0], 1));
    expect(box0).toBeGreaterThan(box1);
    expect(run((P) => hedge(P, 0, 0.2, 0, 1, 0, 1.5, 0.4, 0.8, 7))).toBeGreaterThan(100);
  });
});

describe('street props: finer detail and options', () => {
  const fresh = () => ({ P: new Geo({ emit: true }), C: new Geo({ sway: true }), pools: new PoolGeo() });
  it('near props carry real detail (spokes, slats, lanterns)', () => {
    for (const [kind, min] of [['bike', 300], ['bench', 150], ['lamp', 150], ['cafeSet', 200], ['busStop', 150]]) {
      const g = fresh();
      buildStreetProp(kind, { x: 0, z: 0, variant: 0, lod: 0 }, g.P, g.C, g.pools);
      expect(tris(g.P)).toBeGreaterThan(min);
    }
  });

  it('bench and lamp options change the build', () => {
    const a = fresh(), b = fresh();
    buildStreetProp('bench', { x: 0, z: 0, variant: 0 }, a.P, a.C, a.pools);
    buildStreetProp('bench', { x: 0, z: 0, variant: 0, opts: { plaque: false } }, b.P, b.C, b.pools);
    expect(b.P.count).toBeLessThan(a.P.count);
    const c = fresh(), d = fresh();
    buildStreetProp('lamp', { x: 0, z: 0, variant: 0, opts: { lantern: true, h: 4 } }, c.P, c.C, c.pools);
    buildStreetProp('lamp', { x: 0, z: 0, variant: 0, opts: { lantern: false, h: 6 } }, d.P, d.C, d.pools);
    expect(bounds(d.P).hi[1]).toBeGreaterThan(bounds(c.P).hi[1] + 1);
  });
});

describe('pedestrians: parts and looks', () => {
  it('walkers carry part ids for clothing variety and a look code per instance', () => {
    const group = new Group();
    const life = createLife(group, createMaterials());
    const meshes = [];
    group.traverse((o) => { if (o.isInstancedMesh && o.geometry.attributes.aPed) meshes.push(o); });
    expect(meshes.length).toBeGreaterThan(0);
    const ped = meshes.find((m) => m.geometry.attributes.aPart && Array.from(m.geometry.attributes.aPart.array).includes(10));
    expect(ped).toBeTruthy();
    const parts = new Set(Array.from(ped.geometry.attributes.aPart.array));
    for (const id of [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13]) expect(parts.has(id)).toBe(true);
    const looks = new Set();
    const a = ped.geometry.attributes.aPed;
    for (let i = 0; i < a.count; i++) looks.add(a.getW(i));
    expect(looks.size).toBeGreaterThan(4);
    life.dispose?.();
  });

  it('the props shader shows parts by look and tints skin, hair and legwear', () => {
    const src = readFileSync(new URL('../../src/world/materials.js', import.meta.url), 'utf8');
    expect(src).toMatch(/aPart/);
    expect(src).toMatch(/aPed\.w/);
    expect(src).toMatch(/pp-props-8/);
    expect(src).toMatch(/ppFoliageColor\(/); // leaves: shaders/foliage.js
    expect(LEAF_GLSL).toMatch(/ppLeaf\(/);
  });
});
