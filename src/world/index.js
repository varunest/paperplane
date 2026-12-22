// World: the city on a fixed street grid, streamed in world-space tiles with
// level of detail. Interface (Task 2 contract, unchanged):
//   createWorld(scene) => {
//     update(playerS, palette, dt[, focus]), getWindSources() => WindSource[],
//     collide(pos, radius, out?) => null | {kind:'solid'|'soft', normal:Vector3, point:Vector3},
//       (out {normal, point}: the hit is written into it, no allocation; copy what you keep)
//     groundHeight(x, z) => number, surfaceAt(pos) => surface string,
//     apartmentAnchor() => {windowPos, facing}, herAnchor() => {benchPos, bagPos, facing},
//   }
// Extras (safe to ignore): apartmentAnchor() also returns floorY and sillY;
// collide() hits carry a `tag`; chunks() lists the loaded tile layouts.
//
// Streaming: tiles (tiles.js, 2 x 2 blocks, pure data) load within
// STREAM_RADIUS of the focus: the plane (an optional 4th update() argument,
// else the last collide() probe near the guide, else the guide point at s).
// Meshes per tile by distance: near (full detail: facades, props, street
// props, ground, cloth, water, light pools), mid (massing with the window
// shader, roofs, simple ground and trees), far (massing only, no shadows).
// LOD swaps and new tiles are built by time-sliced generators within
// BUILD_BUDGET_MS per frame; the old meshes stay until the new ones are ready.
import {
  Group, Mesh, PlaneGeometry, MeshStandardMaterial, Color, Vector3,
} from 'three';
import { pathPoint } from '../core/path.js';
import { generateTile, blockLayout, inRect } from './tiles.js';
import { collideChunks, nearTag, roofAt, topUnder, addColliders } from './chunks.js';
import { RIVER, BRIDGE, deckHeight } from './districts.js';
import { TILE_X, TILE_Z, Z0, PX, tileRect, blockOf } from './grid.js';
import { createMaterials } from './materials.js';
import { Geo } from './builder.js';
import { TileGeo, castLarge } from './tileGeo.js';
import { buildBuildingSteps } from './buildings.js';
import { buildPropsSteps, PoolGeo, tree } from './props.js';
import { buildTileGroundSteps } from './ground.js';
import { apartmentAnchorData, herAnchorData, buildApartmentDetails, APT } from './landmarks.js';
import { createLife } from './life.js';
import { HOOKS } from '../cities/hooks.js';


const BUILDING_TAGS = ['building', 'neighbour', 'apartment', 'cafe', 'kiosk', 'tank', 'skybridge'];

/** Per-frame CPU budget for building tile meshes, ms. */
export const BUILD_BUDGET_MS = 2.5;
/** Distance (m) from the focus to a tile's rect for each detail level, and for streaming. */
export const LOD_NEAR = 110;
export const LOD_MID = 380;
export const STREAM_RADIUS = 660;
const HYST = 30;      // LOD hysteresis, m
const WIND_RADIUS = LOD_MID + 80;

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

// a builder that swallows everything (far tiles have no cloth)
const NULL_GEO = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => NULL_GEO), set: (t, k, v) => { t[k] = v; return true; } });

/** The chunk-shaped view props.js draws from: no path ground, no river, no bollards (ground.js owns those). */
function propsView(data) {
  return {
    index: -1 - (data.index & 0xffff), s0: 0, s1: 0, river: false, plaza: false, home: false,
    groundByLayout: true,
    trees: data.trees, lamps: data.lamps, strings: data.strings, laundry: data.laundry, tables: data.tables,
    benches: data.benches, planters: data.planters, fountains: data.fountains, poles: data.poles,
    extras: data.extras,
    streetProps: data.streetProps, // buildPropsSteps yields every 8 street props
  };
}

/**
 * Build one tile's merged meshes at a detail level (0 near, 1 mid, 2 far) as a
 * generator: it yields between small pieces of work so the streamer can spread
 * a tile over several frames. Returns the meshes.
 */
export function* tileBuildSteps(data, mats, lod = 0) {
  const F = new Geo({ facade: true });
  const R = data.rect ?? tileRect(data.I, data.J);
  const P = new TileGeo(lod === 0 ? { x: (R.x0 + R.x1) / 2, z: (R.z0 + R.z1) / 2 } : null);
  const C = new Geo({ sway: true });
  const W = new Geo();
  const pools = new PoolGeo();
  for (const b of data.buildings) {
    if (lod === 2 && b.obstacle) continue;
    const rec = lod === 0 ? b : { ...b, row: Math.max(b.row, lod === 1 ? 2 : 3), lod: Math.max(b.lod ?? 0, lod) };
    if (lod === 2) {
      // far: facades only, one draw call (the roofs are in the facade builder)
      yield* buildBuildingSteps(rec, F, NULL_GEO, NULL_GEO);
    } else yield* buildBuildingSteps(rec, F, P, C);
    yield;
  }
  if (lod <= 1) yield* buildTileGroundSteps(data, P, W, pools, lod);
  if (lod === 0) {
    yield* buildPropsSteps(propsView(data), P, C, W, pools);
  } else if (lod === 1) {
    for (let i = 0; i < data.trees.length; i++) { tree(P, data.trees[i]); if (i % 6 === 5) yield; }
    for (const e of data.extras) HOOKS.extra?.(e, P, C, null, 1);
  }
  if (lod === 0 && !data.chimneyColliders && P.anchors?.chimneys) {
    // chimneys stand where the renderer put them: collide with them from now on
    data.chimneyColliders = true;
    addColliders(data, P.anchors.chimneys.map(([x, y, z]) => ({
      shape: 'seg', kind: 'solid', tag: 'chimney', x0: x, y0: y - 3.6, z0: z, x1: x, y1: y - 0.45, z1: z, r: 0.4,
    })));
  }
  if (data.home && lod <= 1 && data.buildings.some((b) => b.landmark === 'apartment')) { buildApartmentDetails(P, C, F); yield; }
  const out = [];
  const add = (geo, mat, name, shadows) => {
    if (geo.isEmpty?.()) return null;
    const g = geo.toGeometry?.() ?? geo;
    const m = mat === mats.facade && mats.facadeMesh ? mats.facadeMesh(g) : new Mesh(g, mat);
    m.name = `tile${data.I}_${data.J}-${name}`;
    m.castShadow = shadows;
    m.receiveShadow = lod < 2;
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    out.push(m);
    return m;
  };
  add(F, mats.facade, 'facades', lod < 2); yield;
  let solid = 0, cut = 0;
  for (const { geometry, leaf } of yield* P.finish()) {
    const m = leaf ? add(geometry, mats.foliage, `foliage${cut++ || ''}`, true) : add(geometry, mats.props, `props${solid++ || ''}`, true);
    castLarge(m);
    if (leaf) m.customDepthMaterial = mats.leafDepth;
  }
  yield;
  add(C, mats.cloth, 'cloth', true);
  add(W, mats.water, 'water', false);
  if (!pools.isEmpty()) {
    const m = new Mesh(pools.toGeometry(), mats.pools);
    m.name = `tile${data.I}_${data.J}-pools`;
    m.renderOrder = 2;
    m.matrixAutoUpdate = false;
    out.push(m);
  }
  return out;
}

/** Build the merged meshes for one tile's layout, all at once. */
export function buildTileMeshes(data, mats, lod = 0) {
  const it = tileBuildSteps(data, mats, lod);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Distance from (x, z) to a rect (0 inside). */
function rectDist(r, x, z) {
  const dx = Math.max(r.x0 - x, 0, x - r.x1), dz = Math.max(r.z0 - z, 0, z - r.z1);
  return Math.hypot(dx, dz);
}

export function createWorld(scene) {
  const group = new Group();
  group.name = 'world';
  scene.add(group);

  const mats = createMaterials();

  // a far ground plane under the tiles (out to the fog)
  const farMat = new MeshStandardMaterial({ color: 0x7a7068, roughness: 1 });
  const far = new Mesh(new PlaneGeometry(3200, 3200).rotateX(-Math.PI / 2), farMat);
  far.position.y = -1.4; // below the river surface (-0.6)
  far.receiveShadow = false;
  far.name = 'world-far-ground';
  group.add(far);
  const farBase = new Color(0x7a7068);

  const life = createLife(group, mats);

  // key -> {data, rect, d, lod (built, -1 none), want, job, jobLod, pending, meshes}
  const tiles = new Map();
  const relevance = new Map(); // key -> bool (the tile holds anything at all), memo
  let loaded = [];
  const winds = [];
  let windAt = { x: NaN, z: NaN };
  let lastS = 0;
  let time = 0;
  const focus = { x: 0, z: 0 };
  const lifeFocus = new Vector3();
  let probe = null;         // last collide() position (the plane or its camera)
  let probeFresh = false;
  let first = true;

  function relevant(I, J) {
    const key = `${I},${J}`;
    let v = relevance.get(key);
    if (v === undefined) {
      v = false;
      for (let i = 2 * I; i <= 2 * I + 1 && !v; i++) for (let j = 2 * J; j <= 2 * J + 1 && !v; j++) v = blockLayout(i, j).kind !== 'none';
      if (relevance.size > 20000) relevance.clear();
      relevance.set(key, v);
    }
    return v;
  }

  function refreshLists() {
    loaded = [];
    for (const e of tiles.values()) loaded.push(e.data);
    refreshWinds();
  }

  // One stable array, mutated in place: flight keeps per-source state and a
  // whole new set at once costs it a frame. Tiles join and leave one at a time.
  const windTiles = new Set();
  function refreshWinds() {
    const want = new Set();
    for (const e of tiles.values()) if (e.d <= WIND_RADIUS) want.add(e.data);
    let changed = false;
    for (const t of windTiles) if (!want.has(t)) { windTiles.delete(t); changed = true; }
    if (changed) {
      const keep = new Set();
      for (const t of windTiles) for (const w of t.winds) keep.add(w);
      let n = 0;
      for (let i = 0; i < winds.length; i++) if (keep.has(winds[i])) winds[n++] = winds[i];
      winds.length = n;
    }
    for (const t of want) {
      if (windTiles.has(t)) continue;
      windTiles.add(t);
      for (const w of t.winds) winds.push(w);
    }
    windAt = { x: focus.x, z: focus.z };
  }

  function disposeMeshes(list) {
    for (const m of list) {
      group.remove(m);
      m.geometry.dispose();
    }
  }

  function dispose(e) {
    disposeMeshes(e.meshes);
    disposeMeshes(e.pending);
    e.meshes = [];
    e.pending = [];
    e.job = null;
  }

  function wantLod(e) {
    const cur = e.lod;
    const near = cur === 0 ? LOD_NEAR + HYST : LOD_NEAR;
    const mid = cur <= 1 && cur >= 0 ? LOD_MID + HYST : LOD_MID;
    return e.d < near ? 0 : e.d < mid ? 1 : 2;
  }

  /** One step of e's build job; true when the job has finished (meshes pending). */
  function step(e) {
    if (!e.job) { e.job = tileBuildSteps(e.data, mats, e.want); e.jobLod = e.want; }
    const r = e.job.next();
    if (r.done) {
      disposeMeshes(e.pending);
      e.pending = r.value;
      e.pendingLod = e.jobLod;
      e.job = null;
      return true;
    }
    return false;
  }

  /** Put pending meshes in the scene: all at once when they replace others (no gap), else one per call. */
  function show(e, all) {
    if (!e.pending.length && e.pendingLod === undefined) return;
    if (e.meshes.length || all) {
      disposeMeshes(e.meshes);
      e.meshes = [];
      for (const m of e.pending) { group.add(m); e.meshes.push(m); }
      e.pending = [];
    } else {
      const m = e.pending.shift();
      if (m) { group.add(m); e.meshes.push(m); }
    }
    if (!e.pending.length) { e.lod = e.pendingLod; e.pendingLod = undefined; }
  }

  function finishNow(e) {
    e.want = wantLod(e);
    if (e.job && e.jobLod !== e.want) e.job = null;
    if (e.pendingLod !== undefined && e.pendingLod !== e.want) { disposeMeshes(e.pending); e.pending = []; e.pendingLod = undefined; }
    if (e.lod === e.want && !e.job && e.pendingLod === undefined) return;
    if (e.pendingLod === undefined) while (!step(e));
    show(e, true);
  }

  /**
   * Bring the tile set and its meshes up to date around the focus.
   * mode 'layout': tile layouts only (all of them); 'jump': all layouts, and the
   * meshes within LOD_MID built now (a load, a new run, ?start); 'frame': a
   * couple of layouts and BUILD_BUDGET_MS of mesh building.
   */
  function stream(mode) {
    const fx = focus.x, fz = focus.z;
    const R = STREAM_RADIUS;
    let changed = false;
    for (const [k, e] of tiles) {
      e.d = rectDist(e.rect, fx, fz);
      if (e.d > R + 120) { dispose(e); tiles.delete(k); changed = true; }
    }
    const I0 = Math.floor((fx - R) / TILE_X), I1 = Math.floor((fx + R) / TILE_X);
    const J0 = Math.floor((Z0 - fz - R) / TILE_Z), J1 = Math.floor((Z0 - fz + R) / TILE_Z);
    const missing = [];
    for (let I = I0; I <= I1; I++) {
      for (let J = J0; J <= J1; J++) {
        const key = `${I},${J}`;
        if (tiles.has(key)) continue;
        const rect = tileRect(I, J);
        const d = rectDist(rect, fx, fz);
        if (d > R || !relevant(I, J)) continue;
        missing.push({ I, J, key, rect, d });
      }
    }
    missing.sort((a, b) => a.d - b.d);
    // layouts: the ones around the plane now; the rest a couple per frame
    let made = 0;
    for (const m of missing) {
      if (mode === 'frame' && m.d > LOD_NEAR + HYST && made >= 1) break;
      tiles.set(m.key, { data: generateTile(m.I, m.J), rect: m.rect, d: m.d, lod: -1, want: 2, job: null, jobLod: -1, pending: [], pendingLod: undefined, meshes: [] });
      made++;
      changed = true;
    }
    if (changed) refreshLists();
    else if (Math.hypot(fx - windAt.x, fz - windAt.z) > 25) refreshWinds();
    if (mode === 'layout') return;

    const todo = [];
    for (const e of tiles.values()) {
      e.want = wantLod(e);
      if (e.job && e.jobLod !== e.want) e.job = null; // the plane moved on: rebuild at the new level
      if (e.lod !== e.want || e.pendingLod !== undefined || e.job) todo.push(e);
    }
    if (!todo.length) return;
    todo.sort((a, b) => a.d - b.d);

    if (mode === 'jump') {
      for (const e of todo) if (e.d < LOD_MID) finishNow(e);
      return;
    }
    // the plane outran the builder: whatever is right around it, now
    for (const e of todo) if (e.lod === -1 && e.d < LOD_NEAR) finishNow(e);
    // a frame that just generated a tile's layout has spent its share already
    if (made) return;

    let shown = false;
    const t0 = now();
    for (const e of todo) {
      if (e.lod === e.want && e.pendingLod === undefined && !e.job) continue;
      if (e.pendingLod !== undefined) {
        if (e.pendingLod === e.want) {
          if (!shown) { show(e, false); shown = true; }
          continue;
        }
        disposeMeshes(e.pending);
        e.pending = [];
        e.pendingLod = undefined;
      }
      // start a step only with room left for a typical one (a big facade flush can take ~2 ms)
      while (now() - t0 < BUILD_BUDGET_MS - 0.8) {
        if (step(e)) break;
      }
      if (now() - t0 >= BUILD_BUDGET_MS - 0.8) break;
    }
  }

  const apt = apartmentAnchorData();
  const her = herAnchorData();

  // ground height memo (flight may ask several times per frame)
  let gx = NaN, gz = NaN, gh = 0, gPark = false;
  function ground(x, z) {
    if (x === gx && z === gz) return;
    gx = x; gz = z; gPark = false;
    const dz = z - RIVER.z;
    const onBridge = Math.abs(x - Math.round(x / PX) * PX) < BRIDGE.halfWidth + 0.3;
    if (Math.abs(dz) < BRIDGE.span && onBridge) { gh = deckHeight(dz); return; }
    if (Math.abs(dz) < RIVER.halfWidth) { gh = -0.6; return; }
    if (Math.abs(dz) < RIVER.halfWidth + RIVER.bankWidth) { gh = 0.22; return; }
    const { i, j } = blockOf(x, z);
    const blk = blockLayout(i, j);
    if (blk.kind === 'park' && inRect(blk.rect, x, z)) { gh = 0.2; gPark = true; return; }
    gh = 0;
  }

  const tmpPos = new Vector3();

  function setFocus(s, given) {
    const g = pathPoint(Math.max(0, s), tmpPos);
    let x = g.x, z = g.z;
    const cand = given ?? (probeFresh ? probe : null);
    if (cand && Number.isFinite(cand.x) && Number.isFinite(cand.z) && Math.hypot(cand.x - g.x, cand.z - g.z) < 420) {
      x = cand.x; z = cand.z;
    }
    focus.x = x; focus.z = z;
    probeFresh = false;
  }

  // layout around the window right away (colliders, winds); meshes on the first update
  setFocus(0, null);
  stream('layout');

  return {
    group,
    materials: mats,

    /**
     * playerS: guide progress (drives life and the fallback focus). focus
     * (optional): the plane's world position; tiles stream around it.
     */
    update(playerS, palette, dt, focusPos) {
      const s = Number.isFinite(playerS) ? playerS : 0;
      lastS = s;
      time += dt || 0;
      const px = focus.x, pz = focus.z;
      setFocus(s, focusPos ?? null);
      const jumped = first || Math.hypot(focus.x - px, focus.z - pz) > 150;
      first = false;
      stream(jumped ? 'jump' : 'frame');
      mats.update(palette, time);
      lifeFocus.set(focus.x, focusPos?.y ?? 20, focus.z);
      life.setFocus?.(lifeFocus);
      life.update(s, dt || 0);
      far.position.set(focus.x, -1.4, focus.z);
      if (palette?.buildingTint) farMat.color.copy(farBase).multiply(palette.buildingTint);
    },

    getWindSources() {
      return winds;
    },

    collide(pos, radius, out = null) {
      if (pos && Number.isFinite(pos.x)) {
        probe = probe ?? new Vector3();
        probe.set(pos.x, pos.y, pos.z);
        probeFresh = true;
      }
      return collideChunks(loaded, pos, radius, out);
    },

    groundHeight(x, z) {
      ground(x, z);
      return gh;
    },

    /** What something falling at pos would land on: a roof, a ledge, the street (up to `step` m above pos). */
    floorAt(pos, step = 0) {
      ground(pos.x, pos.z);
      return Math.max(gh, topUnder(loaded, pos, step));
    },

    surfaceAt(pos) {
      // café tables, fountains and the park pond
      for (const c of loaded) {
        if (!c.zones.length || !inRect(c.rect, pos.x, pos.z)) continue;
        for (const zn of c.zones) {
          if (Math.hypot(pos.x - zn.x, pos.z - zn.z) < zn.r && pos.y < 3.5) return zn.type;
        }
      }
      // resting on (or just above) a roof top beats any nearby taller wall
      if (roofAt(loaded, pos, BUILDING_TAGS)) return 'roof';
      // chimneys stand on roofs: a crash on a tall chimney's top is a rooftop crash (M6)
      if (nearTag(loaded, pos, 1.2, ['chimney'])) return 'roof';
      if (nearTag(loaded, pos, 1.2, ['tree'])) return 'tree';
      if (nearTag(loaded, pos, 0.9, ['balcony'])) return 'balcony';
      const b = nearTag(loaded, pos, 1.6, BUILDING_TAGS);
      if (b) return b.shape === 'roof' || pos.y >= b.y1 - 1.5 ? 'roof' : 'balcony';
      ground(pos.x, pos.z);
      if (gh < -0.5) return 'water';
      if (gPark) return 'park';
      return 'street';
    },

    apartmentAnchor() {
      return {
        windowPos: apt.windowPos.clone(),
        facing: apt.facing.clone(),
        floorY: APT.roomFloor,
        sillY: APT.holeY0,
      };
    },

    herAnchor() {
      return { benchPos: her.benchPos.clone(), bagPos: her.bagPos.clone(), facing: her.facing.clone() };
    },

    /** Debug: loaded tile layouts (chunk-shaped: fountains, buildings, ...). */
    chunks() { return loaded; },

    /** Debug: tiles and their detail levels. */
    tiles() {
      return [...tiles.values()].map((e) => ({ I: e.data.I, J: e.data.J, d: e.d, lod: e.lod, want: e.want, meshes: e.meshes.length }));
    },

    /** Debug: the current streaming focus. */
    focus() { return { x: focus.x, z: focus.z, s: lastS }; },

    dispose() {
      for (const e of tiles.values()) dispose(e);
      tiles.clear();
      life.dispose();
      mats.dispose();
      scene.remove(group);
    },
  };
}
