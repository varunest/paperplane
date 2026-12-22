import { describe, it, expect } from 'vitest';
import { Scene, Vector3 } from 'three';
import { createWorld, LOD_NEAR, LOD_MID } from '../../src/world/index.js';
import { paletteAt } from '../../src/core/palette.js';
import { pathFrame, pathPoint } from '../../src/core/path.js';
import { LAUNCH_HEIGHT } from '../../src/core/config.js';
import { RIVER, FOUNTAIN, POND } from '../../src/world/districts.js';
import { PX } from '../../src/world/grid.js';

const SURFACES = ['street', 'park', 'water', 'roof', 'tree', 'fountain', 'pond', 'cafe', 'balcony'];
const names = (scene) => new Set(scene.getObjectByName('world').children.map((c) => c.name));

describe('createWorld (contract)', () => {
  const scene = new Scene();
  const world = createWorld(scene);

  it('exposes the Task 2 interface', () => {
    for (const k of ['update', 'getWindSources', 'collide', 'groundHeight', 'surfaceAt', 'apartmentAnchor', 'herAnchor']) {
      expect(typeof world[k]).toBe('function');
    }
    const a = world.apartmentAnchor();
    expect(a.windowPos.y).toBeCloseTo(LAUNCH_HEIGHT, 5);
    // the launch point itself is clear
    expect(world.collide(a.windowPos, 0.4)).toBe(null);
    expect(world.getWindSources().length).toBeGreaterThan(0);
  });

  it('ground heights: street 0, water -0.6, bridge decks over it, park +0.2', () => {
    const st = pathFrame(200);
    expect(world.groundHeight(st.point.x, st.point.z)).toBe(0);
    world.update(RIVER.s, paletteAt(0.5), 0.016);
    const water = pathFrame(RIVER.s).point.clone().addScaledVector(pathFrame(RIVER.s).right, 30);
    expect(world.groundHeight(water.x, water.z)).toBeCloseTo(-0.6, 5);
    expect(world.surfaceAt(new Vector3(water.x, 0, water.z))).toBe('water');
    // every street crosses on a bridge
    for (const i of [5, 6, 7, 8]) expect(world.groundHeight(i * PX, RIVER.z)).toBeGreaterThan(2);
    world.update(1200, paletteAt(0.6), 0.016);
    expect(world.groundHeight(FOUNTAIN.x + 14, FOUNTAIN.z + 20)).toBeCloseTo(0.2, 5);
    expect(world.surfaceAt(new Vector3(FOUNTAIN.x + 14, 0.3, FOUNTAIN.z + 20))).toBe('park');
  });

  it('the park pond: its open water reads as pond, the lawn past its kerb as park, and the water is no wall', () => {
    const at = new Vector3(POND.x, 5, POND.z);
    for (let k = 0; k < 4; k++) world.update(1000, paletteAt(0.5), 0.016, at);
    const centre = new Vector3(POND.x, POND.water + 0.12, POND.z);
    expect(world.surfaceAt(centre)).toBe('pond');
    expect(world.collide(centre, 0.3)).toBe(null);
    const out = POND.radius + POND.kerb + 0.3;
    let checked = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const p = new Vector3(POND.x + dx * out, 0.32, POND.z + dz * out);
      if (world.collide(p, 0.05)) continue;   // (a lamp or a crown right there says otherwise)
      expect(world.surfaceAt(p)).toBe('park');
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(2);
  });

  it('surfaceAt always answers with a known surface', () => {
    for (const s of [30, 600, 1000, 1400, 1990]) {
      world.update(s, paletteAt(s / 2000), 0.016);
      const f = pathFrame(s);
      for (const lat of [-60, -12, 0, 5, 11, 40, 100]) {
        for (const y of [0.3, 8]) {
          const p = f.point.clone().addScaledVector(f.right, lat).setY(y);
          expect(SURFACES).toContain(world.surfaceAt(p));
        }
      }
    }
  });

  it('keeps streaming far past her, frees tiles behind, and rebuilds the apartment on a new run', () => {
    for (let s = 0; s <= 3400; s += 80) world.update(s, paletteAt(1), 0.05);
    for (let k = 0; k < 20; k++) world.update(3400, paletteAt(1), 0.05);
    const kids = scene.getObjectByName('world').children.length;
    expect(kids).toBeLessThan(220); // (near tiles are up to nine meshes: split so the camera can cull them)
    expect(world.getWindSources().some((w) => w.type === 'thermal')).toBe(true);
    expect(names(scene).has('tile0_-1-facades')).toBe(false);
    // back to the start (fly again): the apartment is rebuilt right away
    world.update(0, paletteAt(0), 0.016);
    expect(names(scene).has('tile0_-1-facades')).toBe(true);
  });
});

describe('tiles: level of detail, slicing, disposal', () => {
  // One world settled at s = 300 (every tile at its wanted detail), shared by the
  // read-only checks below; the chimney test, which flies on, uses it last.
  let settled = null;
  const settled300 = () => {
    if (!settled) {
      const scene = new Scene();
      const world = createWorld(scene);
      world.update(300, paletteAt(0.15), 0.016);
      for (let k = 0; k < 400; k++) world.update(300, paletteAt(0.15), 0.016);
      settled = { scene, world };
    }
    return settled;
  };

  it('near tiles get full detail, mid tiles massing, far tiles a single shadowless draw', () => {
    const { scene, world } = settled300();
    const ts = world.tiles();
    expect(ts.every((t) => t.lod === t.want)).toBe(true);
    const near = ts.filter((t) => t.d < LOD_NEAR), mid = ts.filter((t) => t.d > LOD_NEAR + 40 && t.d < LOD_MID), far = ts.filter((t) => t.d > LOD_MID + 40);
    expect(near.length && mid.length && far.length).toBeTruthy();
    for (const t of near) expect(t.lod).toBe(0);
    for (const t of mid) expect(t.lod).toBe(1);
    for (const t of far) {
      expect(t.lod).toBe(2);
      expect(t.meshes).toBeLessThanOrEqual(1);
    }
    const meshes = scene.getObjectByName('world').children;
    for (const t of far) {
      const m = meshes.find((x) => x.name === `tile${t.I}_${t.J}-facades`);
      if (m) expect(m.castShadow).toBe(false);
    }
    // the near tile around the plane has cloth/props, a far one only facades
    const n0 = near[0];
    expect(meshes.some((x) => x.name === `tile${n0.I}_${n0.J}-props`)).toBe(true);
    // world draw calls stay bounded (all of them, before culling: about half are drawn)
    expect(meshes.length).toBeLessThan(165);
  });

  it('swaps detail as the plane moves, without leaving a gap', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    world.update(0, paletteAt(0), 0.016);
    let gaps = 0;
    for (let s = 0; s <= 700; s += 0.4) {
      world.update(s, paletteAt(s / 2000), 0.016);
      // every tile within the near range has meshes in the scene
      for (const t of world.tiles()) if (t.d < LOD_NEAR - 20 && t.meshes === 0) gaps++;
    }
    expect(gaps).toBe(0);
  });

  it('roof tops: collide gives an upward normal and surfaceAt says roof, even beside taller neighbours', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    let checked = 0, bad = 0;
    for (const s of [160, 400, 700, 1500, 1800]) {
      world.update(s, paletteAt(s / 2000), 0.016);
      const p0 = pathPoint(s);
      for (const c of world.chunks()) {
        for (const b of c.buildings) {
          if (b.landmark === 'skybridge' || Math.hypot(b.cx - p0.x, b.cz - p0.z) > 150) continue;
          const t = b.tiers[b.tiers.length - 1];
          const bx = -b.az, bz = b.ax;
          for (const [u, v] of [[0, 0], [0.85, 0.85], [-0.85, 0.85], [0.85, -0.85], [-0.85, -0.85]]) {
            const ua = t.offA + u * t.halfA, vb = t.offB + v * t.halfB;
            const p = new Vector3(b.cx + b.ax * ua + bx * vb, t.y1 + 0.3, b.cz + b.az * ua + bz * vb);
            const hit = world.collide(p, 0.5);
            if (hit?.kind === 'solid' && hit.normal.y > 0.7) {
              checked++;
              if (world.surfaceAt(p) !== 'roof') bad++;
            }
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    expect(bad).toBe(0);
  });

  it('streams new tile meshes over several frames, the ones around a jump at once', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    world.update(0, paletteAt(0), 0.016); // load: the near and mid tiles are built synchronously
    expect(names(scene).has('tile0_-1-facades')).toBe(true);
    // fly on until a new tile comes into range: it is never built in a single frame
    let added = 0, frames = 0;
    let before = names(scene);
    for (let s = 0; s < 400 && !added; s += 0.3) {
      world.update(s, paletteAt(0), 0.016);
      const now = names(scene);
      for (const n of now) if (!before.has(n) && n.startsWith('tile')) added++;
      before = now;
      frames++;
    }
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThanOrEqual(1); // one new mesh per frame
    // a jump (?start / a new run) builds around the plane at once
    world.update(1500, paletteAt(0.75), 0.016);
    const near = world.tiles().filter((t) => t.d < LOD_NEAR);
    expect(near.length).toBeGreaterThan(0);
    for (const t of near) expect(t.lod).toBe(0);
    expect(frames).toBeGreaterThan(1);
  });

  it('uses the plane position (collide probes) as the focus, not only the guide', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    world.update(200, paletteAt(0.1), 0.016);
    const f = pathFrame(200);
    const off = f.point.clone().addScaledVector(f.right, 120).setY(20);
    world.collide(off, 0.4);
    world.update(200, paletteAt(0.1), 0.016);
    const fo = world.focus();
    expect(Math.hypot(fo.x - off.x, fo.z - off.z)).toBeLessThan(1);
    // the optional 4th argument wins
    world.update(200, paletteAt(0.1), 0.016, f.point);
    expect(Math.hypot(world.focus().x - f.point.x, world.focus().z - f.point.z)).toBeLessThan(1);
  });

  it('getWindSources is one stable array, updated in place as tiles come and go', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    world.update(0, paletteAt(0), 0.016);
    const a = world.getWindSources();
    const seen = new Set(a);
    let joined = 0;
    for (let s = 0; s <= 1000; s += 4) {
      world.update(s, paletteAt(s / 2000), 0.016);
      const b = world.getWindSources();
      expect(b).toBe(a);
      for (const w of b) if (!seen.has(w)) { seen.add(w); joined++; }
    }
    expect(joined).toBeGreaterThan(20);
    // no duplicates
    expect(new Set(a).size).toBe(a.length);
    // her plaza's last thermal is marked final (it keeps its strength at dusk)
    world.update(1990, paletteAt(1), 0.016);
    const fin = world.getWindSources().filter((w) => w.final);
    expect(fin.length).toBe(1);
    expect(fin[0].type).toBe('thermal');
  });

  it('M6: a crash on a chimney top reads as a rooftop crash', () => {
    const { world } = settled300();
    const chim = world.chunks().flatMap((c) => c.colliders).filter((c) => c.tag === 'chimney');
    expect(chim.length).toBeGreaterThan(0);
    for (const c of chim.slice(0, 40)) {
      expect(world.surfaceAt(new Vector3(c.x1, c.y1 + 0.3, c.z1))).toBe('roof');
    }
  });

  it('near tiles add solid chimney colliders where the renderer put the chimneys', () => {
    const { world } = settled300(); // last user of the shared world: this one flies on
    const chim = world.chunks().flatMap((c) => c.colliders).filter((c) => c.tag === 'chimney');
    expect(chim.length).toBeGreaterThan(0);
    const c = chim[0];
    const hit = world.collide(new Vector3(c.x1, c.y1 - 0.5, c.z1), 0.2);
    expect(hit?.kind).toBe('solid');
    // rebuilding a tile never duplicates them
    for (let s = 300; s < 700; s += 2) world.update(s, paletteAt(0.15), 0.016);
    for (let s = 700; s > 300; s -= 2) world.update(s, paletteAt(0.15), 0.016);
    const all = world.chunks().flatMap((t) => t.colliders).filter((x) => x.tag === 'chimney');
    expect(new Set(all.map((x) => `${x.x0.toFixed(3)},${x.z0.toFixed(3)},${x.y1.toFixed(3)}`)).size).toBe(all.length);
  });

  it('disposes geometry of tiles left behind', async () => {
    const { BufferGeometry } = await import('three');
    const scene = new Scene();
    const world = createWorld(scene);
    world.update(0, paletteAt(0), 0.016);
    let disposed = 0;
    const orig = BufferGeometry.prototype.dispose;
    BufferGeometry.prototype.dispose = function d() { disposed++; return orig.call(this); };
    try {
      for (let s = 0; s <= 1400; s += 4) world.update(s, paletteAt(s / 2000), 0.05);
    } finally {
      BufferGeometry.prototype.dispose = orig;
    }
    expect(disposed).toBeGreaterThan(30);
    expect(names(scene).has('tile0_-1-facades')).toBe(false);
  });
});
