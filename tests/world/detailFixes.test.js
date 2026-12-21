// G-Detail review fixes: a NaN-proof facade shader, street life that keeps to
// streets that exist, no umbrella shadows, finer time slices, malformed input.
import { describe, it, expect } from 'vitest';
import { expectWithinBudget } from '../helpers/timing.js';
import { Group, ShaderLib, Vector3, Matrix4 } from 'three';
import { createMaterials, createBreezeField } from '../../src/world/materials.js';
import { createLife } from '../../src/world/life.js';
import * as Grid from '../../src/world/grid.js';
import { Geo } from '../../src/world/builder.js';
import { buildBuilding, buildBuildingSteps } from '../../src/world/buildings.js';
import { buildPropsSteps, PoolGeo } from '../../src/world/props.js';
import { STREET_PROP_KINDS, buildStreetProp } from '../../src/world/streetProps.js';

function facadeFragment() {
  const mats = createMaterials();
  const sh = {
    uniforms: {},
    vertexShader: ShaderLib.standard.vertexShader,
    fragmentShader: ShaderLib.standard.fragmentShader,
  };
  mats.facade.onBeforeCompile(sh);
  return sh.fragmentShader;
}

describe('facade shader is NaN-proof (source checks)', () => {
  const src = facadeFragment();

  it('clamps the view cosine to [0.06, 1] (two unit vectors can dot past 1)', () => {
    expect(src).toMatch(/float vz = clamp\(dot\(V, N\), 0\.06, 1\.0\)/);
  });

  it('every pow() base in the facade code is clamped or provably non-negative', () => {
    const body = src.slice(src.indexOf('float kBits'));
    const bases = [...body.matchAll(/pow\(([^,]+(?:\([^)]*\))?[^,]*),/g)].map((m) => m[1].trim());
    for (const b of bases) expect(b).toMatch(/^(max|clamp)\(/); // (none at all is fine)
    // roots only of guarded values
    for (const m of body.matchAll(/inversesqrt\((\w+)\)/g)) expect(body).toMatch(new RegExp(`${m[1]} > 1e-20 \\?`));
  });

  it('wall pixels never take window emission, and a bad value falls back to the plain wall', () => {
    expect(src).toMatch(/fEmit = win > 0\.0 \? em \* win : vec3\(0\.0\)/);
    expect(src).toMatch(/if \(ppBad\(fEmit\) \|\| ppBad\(col\)\)/);
    expect(src).toMatch(/bool ppBad\(vec3 v\)/);
  });

  it('flat faces get a safe tangent', () => {
    expect(src).toMatch(/dot\(Tc, Tc\) > 1e-6 \? normalize\(Tc\)/);
  });
});

describe('breeze field and life tolerate NaN input', () => {
  it('sample and update ignore non-finite positions', () => {
    const f = createBreezeField();
    f.update(10, 10, 0);
    const o = f.origin.clone();
    f.update(NaN, 5, 0);
    expect(f.origin.equals(o)).toBe(true);
    const s = f.sample(NaN, Infinity);
    for (const k of ['x', 'z', 'strength', 'gust']) expect(Number.isFinite(s[k])).toBe(true);
  });
});

const m4 = new Matrix4(), p = new Vector3(), q = new Vector3();
function visible(mesh) {
  const out = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m4);
    q.setFromMatrixScale(m4);
    if (q.x > 1e-6) out.push(p.setFromMatrixPosition(m4).clone());
  }
  return out;
}

describe('street life keeps to streets that exist', () => {
  it('nothing drives or walks through the apartment block behind the start (x = 0 avenue is closed for z > Z0)', () => {
    const mats = createMaterials();
    const life = createLife(new Group(), mats);
    const cars = life.meshes.find((m) => m.name === 'cars');
    const peds = life.meshes.find((m) => m.name === 'pedestrians');
    const cyc = life.meshes.find((m) => m.name === 'cyclists');
    let seen = 0;
    // the opening: hovering at the apartment, then a slow start
    for (let k = 0; k < 900; k++) {
      life.setFocus(new Vector3(0, 20, 60 - k * 0.15));
      life.update(0, 1 / 30);
      if (k % 15 !== 0) continue;
      for (const mesh of [cars, peds, cyc]) {
        for (const v of visible(mesh)) {
          seen++;
          expect(Grid.gridCell(v.x, v.z).kind).not.toBe('block');
          // the closed avenue: between the cross street in front of the apartment and the one behind it
          expect(Math.abs(v.x) < Grid.HS && v.z > Grid.Z0 + Grid.HS && v.z < Grid.xStreetZ(-1) - Grid.HS).toBe(false);
        }
      }
    }
    expect(seen).toBeGreaterThan(1000);
    life.dispose();
  });

  it('pedestrians cast shadows only through a depth pass that poses them and hides the parts they do not carry', () => {
    const life = createLife(new Group(), createMaterials());
    const peds = life.meshes.find((m) => m.name === 'pedestrians');
    if (peds.castShadow) {
      const sh = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>', fragmentShader: '' };
      peds.customDepthMaterial.onBeforeCompile(sh);
      expect(sh.vertexShader).toMatch(/ppShown\(\)/);
      expect(sh.vertexShader).toMatch(/ppPerson\(transformed/);
      expect(sh.uniforms.uTime).toBeTruthy();
    }
    life.dispose();
  });

  it('a NaN focus is ignored', () => {
    const life = createLife(new Group(), createMaterials());
    life.setFocus(new Vector3(30, 20, -200));
    life.update(200, 1 / 30);
    life.setFocus(new Vector3(NaN, 0, 0));
    expect(() => life.update(200, 1 / 30)).not.toThrow();
    expect(Number.isFinite(life.debug().focus.x)).toBe(true);
    life.dispose();
  });
});

function block(over = {}) {
  const floors = over.floors ?? 12, floorH = 3.1, top = floors * floorH + 0.6;
  return {
    cx: 0, cz: -20, ax: 0, az: -1, halfA: 30, halfB: 10, top, base: 0, floors, floorH,
    tiers: [{ halfA: 30, halfB: 10, offA: 0, offB: 0, y0: 0, y1: top }],
    style: 0, color: 0xd9a88a, seed: 4242, winW: 0.55, winH: 0.6, row: 1, side: 1, s: 20,
    obstacle: false, landmark: null, balconies: true,
    roof: { tank: false, antenna: false, ac: 2, solar: false, garden: false, seed: 7 },
    awning: null, collideInset: 0, bridge: false, ...over,
  };
}
const builders = () => [new Geo({ facade: true }), new Geo({ emit: true }), new Geo({ sway: true })];

describe('time slices and malformed input', () => {
  it('a long 12-floor face is split into many small steps', () => {
    const b = block({ shopfront: true, fireEscape: true, flowerBoxes: 1, roofKind: 'garden' });
    for (let k = 0; k < 3; k++) buildBuilding(b, ...builders()); // warm
    let steps = 0;
    // each step's best time over several runs, then the worst step: a GC pause or a
    // busy core lands on some step in most runs, but never on the same step every run
    const best = [];
    for (let run = 0; run < 7; run++) {
      steps = 0;
      const it = buildBuildingSteps(b, ...builders());
      for (;;) {
        const t0 = performance.now();
        const r = it.next();
        const dt = performance.now() - t0;
        best[steps] = Math.min(best[steps] ?? Infinity, dt);
        steps++;
        if (r.done) break;
      }
    }
    const worstStep = Math.max(...best);
    expect(steps).toBeGreaterThan(10);
    expectWithinBudget(expect, worstStep, 1.5); // budget 1.5 ms per step (PERF_STRICT=1)
  });

  it("material 'glass' on a punched style draws as a curtain wall", () => {
    const [F, P, C] = builders();
    buildBuilding(block({ material: 'glass' }), F, P, C);
    expect(Math.round(F.w[3])).toBe(2);
  });

  it('a zero floor height still finishes (no endless floor loops)', () => {
    const [F, P, C] = builders();
    buildBuilding(block({ floorH: 0, shopfront: true, fireEscape: true }), F, P, C);
    expect(F.count).toBeGreaterThan(0);
    for (const x of P.nor.view()) expect(Number.isFinite(x)).toBe(true);
  });

  it('bad street-prop variants and positions are safe; null entries are skipped', () => {
    for (const kind of STREET_PROP_KINDS) {
      for (const variant of [NaN, Infinity, -Infinity, 2 ** 31 + 1, -7.5, '3']) {
        const P = new Geo({ emit: true });
        expect(() => buildStreetProp(kind, { x: 1, z: 2, variant }, P, null, null)).not.toThrow();
      }
      const P = new Geo({ emit: true });
      expect(buildStreetProp(kind, { x: NaN, z: 2 }, P, null, null)).toBe(false);
      expect(P.count).toBe(0);
    }
    const P = new Geo({ emit: true }), C = new Geo({ sway: true }), W = new Geo(), pools = new PoolGeo();
    const view = { index: 3, groundByLayout: true, streetProps: [null, 7, { kind: 'bench', x: 0, z: 0 }] };
    expect(() => { for (const _ of buildPropsSteps(view, P, C, W, pools)) void _; }).not.toThrow();
    expect(P.count).toBeGreaterThan(0);
  });

  it('groundByLayout: the props draw only furniture (no path ground, no river)', () => {
    const P = new Geo({ emit: true }), C = new Geo({ sway: true }), W = new Geo(), pools = new PoolGeo();
    // s0..s1 spans the river: without the flag this chunk would draw path ground and the river
    const view = { index: 9, s0: 0, s1: 5000, river: true, plaza: false, groundByLayout: true };
    for (const _ of buildPropsSteps(view, P, C, W, pools)) void _;
    expect(P.count).toBe(0);
    expect(W.count).toBe(0);
  });
});
