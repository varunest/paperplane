import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { generateTile, blockLayout, PLAZA_RECT, BAND, TRAM_LINE } from '../../src/world/tiles.js';
import { tankSpot } from '../../src/world/buildings.js';
import { STREET_PROP_INFO } from '../../src/world/streetProps.js';
import { collideChunks } from '../../src/world/chunks.js';
import { herAnchorData, apartmentAnchorData } from '../../src/world/landmarks.js';
import { projectToPath, pathPoint } from '../../src/core/path.js';
import { LAUNCH_HEIGHT, HER_DISTANCE } from '../../src/core/config.js';
import { RIVER, FOUNTAIN } from '../../src/world/districts.js';
import { PX, PZ, Z0, HS, tileOf, zStreetExists } from '../../src/world/grid.js';

const footprint = (b) => ({ cx: b.cx, cz: b.cz, ax: b.ax, az: b.az, halfA: b.halfA, halfB: b.halfB, top: b.top });

/** Axis-aligned bounds of a building's footprint (all grid buildings are axis-aligned). */
function aabb(b) {
  const ex = Math.abs(b.ax) * b.halfA + Math.abs(b.az) * b.halfB;
  const ez = Math.abs(b.az) * b.halfA + Math.abs(b.ax) * b.halfB;
  return { x0: b.cx - ex, x1: b.cx + ex, z0: b.cz - ez, z1: b.cz + ez };
}

function distToFootprint(b, p) {
  const dx = p.x - b.cx, dz = p.z - b.cz;
  const u = dx * b.ax + dz * b.az, v = dx * -b.az + dz * b.ax;
  const eu = Math.max(0, Math.abs(u) - b.halfA), ev = Math.max(0, Math.abs(v) - b.halfB);
  return Math.hypot(eu, ev);
}

// tiles along the route to her and a bit beyond, with their neighbours
const routeTiles = (() => {
  const keys = new Map();
  for (let s = -100; s <= 2400; s += 40) {
    const p = pathPoint(s);
    for (const dx of [-160, 0, 160]) {
      for (const dz of [-160, 0, 160]) {
        const t = tileOf(p.x + dx, p.z + dz);
        keys.set(`${t.I},${t.J}`, t);
      }
    }
  }
  return [...keys.values()].map((t) => generateTile(t.I, t.J));
})();
const allWinds = routeTiles.flatMap((t) => t.winds);
const allBuildings = routeTiles.flatMap((t) => t.buildings);

describe('street-grid tiles', () => {
  it('generateTile is deterministic, also after other tiles in between', () => {
    for (const [I, J] of [[0, 0], [0, 2], [3, 2], [6, 4], [-1, -1], [9, 7]]) {
      const a = generateTile(I, J);
      for (const [i, j] of [[5, 5], [-3, 1], [12, 9]]) generateTile(i, j);
      const b = generateTile(I, J);
      expect(JSON.stringify(a.buildings.map(footprint))).toBe(JSON.stringify(b.buildings.map(footprint)));
      expect(JSON.stringify(a.winds)).toBe(JSON.stringify(b.winds));
      expect(JSON.stringify(a.streetProps)).toBe(JSON.stringify(b.streetProps));
    }
  });

  it('buildings stay off the streets (only low kiosks and high skybridges stand in them)', () => {
    let obstacles = 0;
    for (const b of allBuildings) {
      const r = aabb(b);
      // Z-streets
      for (let i = Math.floor(r.x0 / PX) - 1; i <= Math.ceil(r.x1 / PX) + 1; i++) {
        const x0 = i * PX - HS, x1 = i * PX + HS;
        if (!(r.x0 < x1 - 0.01 && r.x1 > x0 + 0.01)) continue;
        // the street must exist where the building is
        const jb = Math.floor((Z0 - (r.z0 + r.z1) / 2) / PZ);
        if (!zStreetExists(i, jb)) continue;
        if (b.landmark === 'cafe') continue; // her café stands in the plaza square
        expect(b.obstacle, `building at ${b.cx.toFixed(1)},${b.cz.toFixed(1)} in Z-street ${i}`).toBe(true);
      }
      // X-streets
      for (let j = Math.floor((Z0 - r.z1) / PZ) - 1; j <= Math.ceil((Z0 - r.z0) / PZ) + 1; j++) {
        const zc = Z0 - j * PZ;
        if (!(r.z0 < zc + HS - 0.01 && r.z1 > zc - HS + 0.01)) continue;
        if (b.landmark === 'cafe') continue;
        expect(b.obstacle, `building at ${b.cx.toFixed(1)},${b.cz.toFixed(1)} in X-street ${j}`).toBe(true);
      }
      if (b.obstacle) {
        obstacles++;
        if (b.landmark === 'kiosk') expect(b.top).toBeLessThan(5);
        if (b.landmark === 'skybridge') expect(b.base).toBeGreaterThanOrEqual(12);
      }
    }
    expect(obstacles).toBeGreaterThan(0); // the city does have some gentle obstacles
  });

  it('no section is liftless: every 120 m of progress has a reachable thermal or a stream in the band', () => {
    const solids = routeTiles;
    const reach = [];
    for (const w of allWinds) {
      if ((w.type === 'thermal' || w.type === 'updraft') && w.center.y <= 1) {
        const p = projectToPath(w.center);
        if (Math.abs(p.lateral) > BAND - 8) continue;
        // in open air (not inside a building)
        const hit = collideChunks(solids, new Vector3(w.center.x, 6, w.center.z), 0.5);
        if (hit?.kind === 'solid') continue;
        reach.push(p.s);
      } else if (w.type === 'stream') {
        for (let k = 0; k + 1 < w.points.length; k++) {
          const a = w.points[k], b = w.points[k + 1];
          for (let t = 0; t <= 1; t += 0.05) {
            const p = projectToPath({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
            if (Math.abs(p.lateral) <= BAND - 8) reach.push(p.s);
          }
        }
      }
    }
    reach.sort((a, b) => a - b);
    for (let s = 0; s <= 2200; s += 10) {
      const ok = reach.some((r) => r >= s && r <= s + 120);
      expect(ok, `no lift in s ${s}..${s + 120}`).toBe(true);
    }
  });

  it('streets differ in character: steady, canyon and busy all appear, canyons are taller and faster', () => {
    const streams = allWinds.filter((w) => w.type === 'stream');
    const kinds = new Set(streams.map((w) => w.kind));
    for (const k of ['steady', 'canyon', 'busy']) expect(kinds.has(k), k).toBe(true);
    const mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
    const of = (k, f) => mean(streams.filter((w) => w.kind === k).map(f));
    expect(of('canyon', (w) => w.strength)).toBeGreaterThan(of('steady', (w) => w.strength));
    expect(of('canyon', (w) => w.squeeze)).toBeGreaterThan(of('steady', (w) => w.squeeze));
    expect(of('canyon', (w) => w.radius)).toBeLessThan(of('steady', (w) => w.radius));
    const h = (k) => mean(allBuildings.filter((b) => b.street?.char === k).map((b) => b.top));
    expect(h('canyon')).toBeGreaterThan(h('steady') * 1.5);
    // every wind type the spec names is placed somewhere on the way
    for (const t of ['stream', 'thermal', 'cross', 'downdraft']) expect(allWinds.some((w) => w.type === t), t).toBe(true);
  });

  it('wind sources have the contract shapes, thermals clear the local blocks, downdrafts never block an intersection', () => {
    for (const w of allWinds) {
      expect(['stream', 'thermal', 'cross', 'downdraft']).toContain(w.type);
      expect(w.strength).toBeGreaterThan(0);
      if (w.type === 'stream') {
        expect(w.points.length).toBeGreaterThanOrEqual(2);
        for (const p of w.points) expect(p).toBeInstanceOf(Vector3);
        expect(w.radius).toBeGreaterThan(0);
        expect(w.squeeze).toBeGreaterThanOrEqual(0);
        expect(w.squeeze).toBeLessThanOrEqual(1);
      } else if (w.type === 'cross') {
        expect(w.center).toBeInstanceOf(Vector3);
        expect(w.halfSize).toBeInstanceOf(Vector3);
        expect(w.dir.length()).toBeCloseTo(1, 5);
      } else {
        expect(w.center).toBeInstanceOf(Vector3);
        expect(w.top).toBeGreaterThan(w.center.y);
        expect(w.radius).toBeGreaterThan(0);
      }
      if (w.type === 'thermal' && w.kind === 'street') {
        // tall enough to lift you over the blocks around it
        let local = 0;
        for (const b of allBuildings) if (!b.obstacle && distToFootprint(b, w.center) < 14) local = Math.max(local, b.top);
        expect(w.top, `thermal at ${w.center.x},${w.center.z}`).toBeGreaterThanOrEqual(local + 10);
      }
      if (w.type === 'downdraft') {
        const ix = Math.round(w.center.x / PX) * PX, iz = Z0 - Math.round((Z0 - w.center.z) / PZ) * PZ;
        expect(Math.hypot(w.center.x - ix, w.center.z - iz)).toBeGreaterThan(20);
        expect(w.strength).toBeLessThanOrEqual(0.8);
        for (const t of allWinds) {
          if (t.type !== 'thermal') continue;
          expect(Math.hypot(t.center.x - w.center.x, t.center.z - w.center.z)).toBeGreaterThan(t.radius + w.radius);
        }
      }
    }
  });

  it('far beyond her (s ~ 3000-4000) tiles generate fine with lift', () => {
    for (const s of [3000, 3500, 4000]) {
      const p = pathPoint(s);
      const { I, J } = tileOf(p.x, p.z);
      const t = generateTile(I, J);
      expect(t.buildings.length).toBeGreaterThan(0);
      expect(t.winds.some((w) => w.type === 'thermal' || w.type === 'stream')).toBe(true);
      for (const b of t.buildings) expect(Number.isFinite(b.cx + b.cz + b.top)).toBe(true);
    }
  });

  it('her plaza sits on an intersection, is clear, and has no tall buildings near her bench', () => {
    const { benchPos, bagPos } = herAnchorData();
    expect(benchPos.distanceTo(bagPos)).toBeLessThan(1.5);
    const her = pathPoint(HER_DISTANCE);
    expect(Math.abs(her.x / PX - Math.round(her.x / PX))).toBeLessThan(0.01);
    expect(Math.abs((Z0 - her.z) / PZ - Math.round((Z0 - her.z) / PZ))).toBeLessThan(0.01);
    const plazaTiles = routeTiles.filter((t) => t.plaza);
    expect(plazaTiles.length).toBeGreaterThan(0);
    let cafe = 0;
    for (const t of plazaTiles) {
      for (const b of t.buildings) {
        if (b.landmark === 'cafe') { cafe++; continue; }
        if (b.top > 10) expect(distToFootprint(b, benchPos)).toBeGreaterThanOrEqual(25);
        const r = aabb(b);
        expect(r.x1 <= PLAZA_RECT.x0 || r.x0 >= PLAZA_RECT.x1 || r.z1 <= PLAZA_RECT.z0 || r.z0 >= PLAZA_RECT.z1, 'building in the plaza').toBe(true);
      }
    }
    expect(cafe).toBe(1);
    expect(plazaTiles.some((t) => t.benches.some((b) => b.hers))).toBe(true);
    // the glide in along the guide is open above 6 m
    for (let s = HER_DISTANCE - 100; s <= HER_DISTANCE - 4; s += 2) {
      const p = pathPoint(s);
      const hit = collideChunks(routeTiles, new Vector3(p.x, 7, p.z), 0.5);
      expect(hit?.kind === 'solid', `s=${s}`).toBe(false);
    }
  });

  it('collide: soft for laundry, string lights and trees; solid for walls; open air above the avenue', () => {
    for (const tag of ['laundry', 'stringLight', 'tree']) {
      const col = routeTiles.flatMap((t) => t.colliders).find((c) => c.tag === tag);
      expect(col, tag).toBeTruthy();
      const p = col.shape === 'sphere'
        ? new Vector3(col.x, col.y, col.z)
        : new Vector3((col.x0 + col.x1) / 2, (col.y0 + col.y1) / 2, (col.z0 + col.z1) / 2);
      const hit = collideChunks(routeTiles, p, 0.3);
      expect(hit, tag).toBeTruthy();
      expect(hit.kind, tag).toBe('soft');
      expect(hit.normal.length()).toBeCloseTo(1, 5);
    }
    const b = allBuildings.find((x) => x.row === 1 && !x.obstacle && !x.landmark && x.tiers[0].y1 > 8);
    const bx = -b.az, bz = b.ax;
    const p = new Vector3(b.cx - b.side * bx * (b.halfB + 0.2), b.tiers[0].y1 * 0.5, b.cz - b.side * bz * (b.halfB + 0.2));
    const hit = collideChunks(routeTiles, p, 0.5);
    expect(hit?.kind).toBe('solid');
    expect(collideChunks(routeTiles, new Vector3(0, 60, -5), 0.5)).toBe(null);
  });

  it('the apartment window is at launch height, looking down an open avenue', () => {
    const { windowPos, facing } = apartmentAnchorData();
    expect(windowPos.y).toBeCloseTo(LAUNCH_HEIGHT, 5);
    expect(Math.hypot(windowPos.x, windowPos.z)).toBeLessThan(1);
    expect(facing.z).toBeLessThan(-0.99);
    expect(routeTiles.some((t) => t.buildings.some((b) => b.landmark === 'apartment'))).toBe(true);
    // nothing solid in the avenue straight ahead above the kiosks
    for (let z = -2; z > -280; z -= 3) {
      const hit = collideChunks(routeTiles, new Vector3(0, 12, z), 1);
      expect(hit?.kind === 'solid', `z=${z}`).toBe(false);
    }
  });

  it('the river crosses the grid near s~1140 with a bridge on every street; the park spans blocks with the fountain', () => {
    expect(Math.abs(RIVER.s - 1080)).toBeLessThan(80);
    const riverTiles = routeTiles.filter((t) => t.river);
    expect(riverTiles.length).toBeGreaterThan(2);
    for (const t of riverTiles) {
      const xs = t.bridges.map((b) => b.x).sort((a, b) => a - b);
      // every Z-street inside the tile
      const want = [t.rect.x0, t.rect.x0 + PX];
      expect(xs).toEqual(want);
    }
    // no block reaches into the river
    for (const b of allBuildings) {
      const r = aabb(b);
      expect(r.z1 <= RIVER.z - RIVER.halfWidth - RIVER.bankWidth || r.z0 >= RIVER.z + RIVER.halfWidth + RIVER.bankWidth).toBe(true);
    }
    const parks = new Set();
    for (const t of routeTiles) for (const blk of t.blocks) if (blk.kind === 'park') parks.add(`${blk.i},${blk.j}`);
    expect(parks.size).toBeGreaterThanOrEqual(4);
    const f = routeTiles.flatMap((t) => t.fountains).filter((x) => Math.hypot(x.x - FOUNTAIN.x, x.z - FOUNTAIN.z) < 0.1);
    expect(f.length).toBe(1);
    const { i, j } = { i: Math.floor(FOUNTAIN.x / PX), j: Math.floor((Z0 - FOUNTAIN.z) / PZ) };
    expect(blockLayout(i, j).kind).toBe('park');
  });

  it('street props come in the contract format', () => {
    const props = routeTiles.flatMap((t) => t.streetProps);
    expect(props.length).toBeGreaterThan(200);
    const kinds = new Set(props.map((p) => p.kind));
    for (const k of ['hydrant', 'manhole', 'puddle', 'boat', 'signpost', 'marketStall', 'bike']) expect(kinds.has(k), k).toBe(true);
    for (const p of props) {
      expect(Number.isFinite(p.x + p.y + p.z + p.rotY)).toBe(true);
      expect(Number.isInteger(p.variant)).toBe(true);
    }
  });

  it('buildings carry the rich-detail fields', () => {
    const near = allBuildings.filter((b) => !b.landmark && b.row === 1);
    expect(near.some((b) => b.shopfront)).toBe(true);
    expect(near.some((b) => b.fireEscape)).toBe(true);
    const roofKinds = new Set(near.map((b) => b.roofKind));
    for (const k of ['garden', 'tanks', 'chimneys', 'solar', 'plain']) expect(roofKinds.has(k), k).toBe(true);
    const mats = new Set(near.map((b) => b.material));
    for (const m of ['brick', 'stucco', 'stone', 'glass']) expect(mats.has(m), m).toBe(true);
    for (const b of near) {
      if (b.material === 'glass') expect(b.flowerBoxes).toBe(0);
      else { expect(b.flowerBoxes).toBeGreaterThanOrEqual(0.2); expect(b.flowerBoxes).toBeLessThanOrEqual(0.5); }
    }
    // massing rows leave the detail fields to buildings.js detailSpec
    const back = allBuildings.filter((b) => !b.landmark && b.row >= 3);
    expect(back.length).toBeGreaterThan(0);
    for (const b of back) { expect(b.material).toBeUndefined(); expect(b.fireEscape).toBeUndefined(); }
  });

  it('colliders: tanks at the renderer spot, fire escapes soft, street props per STREET_PROP_INFO', () => {
    const cols = routeTiles.flatMap((t) => t.colliders);
    const tanks = cols.filter((c) => c.tag === 'tank');
    expect(tanks.length).toBeGreaterThan(5);
    for (const c of tanks) expect(c.kind).toBe('solid');
    // one tank collider sits on its building's roof at tankSpot
    const withTank = allBuildings.find((b) => b.roof?.tank);
    const t = withTank.tiers[withTank.tiers.length - 1];
    const ts = tankSpot(withTank, t);
    const u = t.offA + ts.u, v = t.offB + ts.v;
    const tx = withTank.cx + withTank.ax * u - withTank.az * v, tz = withTank.cz + withTank.az * u + withTank.ax * v;
    expect(tanks.some((c) => Math.hypot(c.cx - tx, c.cz - tz) < 0.01 && Math.abs(c.y0 - t.y1) < 0.01)).toBe(true);
    const fe = cols.filter((c) => c.tag === 'fireEscape');
    expect(fe.length).toBeGreaterThan(3);
    for (const c of fe) expect(c.kind).toBe('soft');
    for (const kind of ['busStop', 'hydrant', 'bike', 'boat']) {
      const cs = cols.filter((c) => c.tag === kind);
      expect(cs.length, kind).toBeGreaterThan(0);
      for (const c of cs) expect(c.kind).toBe(STREET_PROP_INFO[kind].soft ? 'soft' : 'solid');
    }
    expect(cols.some((c) => c.tag === 'puddle' || c.tag === 'manhole')).toBe(false);
  });

  it('the tram avenue (x = 0, z -40 to -520) has stops and no kiosks', () => {
    const tiles = [];
    for (const J of [0, 1, 2]) for (const I of [-1, 0]) tiles.push(generateTile(I, J));
    const stops = tiles.flatMap((t) => t.streetProps).filter((p) => p.kind === 'tramStop');
    expect(stops.length).toBeGreaterThan(0);
    for (const p of stops) {
      expect(Math.abs(p.x)).toBeLessThan(6);
      expect(p.z).toBeLessThan(-40);
      expect(p.z).toBeGreaterThan(-520);
    }
    expect(TRAM_LINE).toMatchObject({ axis: 'z', n: 0, z0: -40, z1: -520 });
    const kiosks = tiles.flatMap((t) => t.buildings).filter((b) => b.landmark === 'kiosk' && Math.abs(b.cx) < 8 && b.cz < -40 && b.cz > -520);
    expect(kiosks.length).toBe(0);
  });
});

describe('G-Tune layout minors', () => {
  it('M2: kiosk and skybridge looks are fixed by their place, not by generation order', () => {
    const pick = (t) => t.buildings.filter((b) => b.landmark === 'kiosk' || b.landmark === 'skybridge').map((b) => `${b.cx.toFixed(2)},${b.cz.toFixed(2)}:${b.seed}`);
    const tiles = routeTiles.filter((t) => pick(t).length);
    expect(tiles.length).toBeGreaterThan(0);
    for (const t of tiles.slice(0, 6)) {
      generateTile(t.I + 3, t.J); // something else generated in between
      expect(pick(generateTile(t.I, t.J))).toEqual(pick(t));
    }
  });

  it('M3: only her own candle-lit tables stand inside her plaza', () => {
    for (const t of routeTiles) {
      for (const tb of t.tables) {
        const inPlaza = tb.x >= PLAZA_RECT.x0 - 2 && tb.x < PLAZA_RECT.x1 + 2 && tb.z >= PLAZA_RECT.z0 - 2 && tb.z < PLAZA_RECT.z1 + 2;
        if (inPlaza) expect(tb.candle).toBe(true);
      }
    }
  });
});

describe('story relay (G-Tune): her bench, café tables, trees', () => {
  const near = (b, R = 60) => {
    const seen = new Map();
    for (const dx of [-R, 0, R]) for (const dz of [-R, 0, R]) {
      const t = tileOf(b.x + dx, b.z + dz);
      const k = `${t.I},${t.J}`;
      if (!seen.has(k)) seen.set(k, generateTile(t.I, t.J));
    }
    return [...seen.values()];
  };

  it('nothing tall stands straight behind her bench (the delivery shot looks past her)', () => {
    const { benchPos: b, facing } = herAnchorData();
    const back = facing.clone().negate(), along = new Vector3(-back.z, 0, back.x);
    for (const tile of near(b)) {
      for (const kind of ['lamps', 'poles', 'trees']) {
        for (const o of tile[kind] ?? []) {
          const d = new Vector3(o.x - b.x, 0, o.z - b.z);
          const behind = d.dot(back), side = Math.abs(d.dot(along));
          if (behind > 0 && behind < 12) expect(side, `${kind} at ${o.x.toFixed(1)},${o.z.toFixed(1)}`).toBeGreaterThan(5);
        }
      }
    }
  });

  it('café tables get soft colliders (not hers), and tree colliders point back at their tree', () => {
    let tables = 0, trees = 0;
    for (let s = 300; s <= 1900; s += 100) {
      const p = pathPoint(s);
      const { I, J } = tileOf(p.x, p.z);
      const tile = generateTile(I, J);
      for (const c of tile.colliders) {
        if (c.tag === 'cafeTable') { tables++; expect(c.kind).toBe('soft'); }
        if (c.tag === 'tree') { trees++; expect(tile.trees).toContain(c.tree); }
      }
      const cand = tile.colliders.filter((c) => c.tag === 'cafeTable');
      for (const t of (tile.tables ?? []).filter((t) => t.candle)) {
        expect(cand.some((c) => c.cx === t.x && c.cz === t.z)).toBe(false);
      }
    }
    expect(tables).toBeGreaterThan(0);
    expect(trees).toBeGreaterThan(0);
  });
});

describe('fountain geometry is shared with the story (G-Tune)', () => {
  it('story frames the fountain with the constants the world builds it from', async () => {
    const { FOUNTAIN_GEO } = await import('../../src/world/props.js');
    const story = await import('../../src/story/vignetteFrame.js');
    expect(story.FOUNTAIN_GEO).toBe(FOUNTAIN_GEO);
    expect(FOUNTAIN_GEO.water).toBeLessThan(FOUNTAIN_GEO.rimY0);
    expect(FOUNTAIN_GEO.lipIn).toBeLessThan(FOUNTAIN_GEO.rimOut);
  });
});
