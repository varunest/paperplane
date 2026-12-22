// Shared layout helpers and collision (pure, node-safe):
//   * guide-frame helpers (frameAt, at, atExact) and the river frame, used by
//     props.js / life.js / landmarks for things placed along the guide;
//   * makeBuilding (the building record) and buildColliders (box/sphere/capsule
//     colliders + a spatial hash per tile);
//   * collideChunks / nearTag / roofAt over a list of tiles (any objects with
//     {colliders, grid, bounds}).
// The street-grid layout itself lives in tiles.js.
//
// Frames: a building is an oriented box. (ax, az) is its unit along-axis, b =
// (-az, ax) its lateral axis; its street face looks along -side * b.
// halfA / halfB are half-extents along a / b.
import { Vector3 } from 'three';
import { pathFrame, pathPoint } from '../core/path.js';
import { RIVER } from './districts.js';
import { detailSpec, tankSpot } from './buildings.js';
import { STREET_PROP_INFO } from './streetProps.js';
import { roofHeight } from '../cities/kyoto/roofs.js';
import { HOOKS } from '../cities/hooks.js';

export const CELL = 16; // spatial hash cell, m

// ------------------------------------------------------------------ helpers
const frameCache = new Map();
/** {x, z, tx, tz, rx, rz} at s (cached, read-only). */
export function frameAt(s) {
  const key = Math.round(s * 4) / 4;
  let f = frameCache.get(key);
  if (!f) {
    const p = pathFrame(key);
    f = { x: p.point.x, z: p.point.z, tx: p.tangent.x, tz: p.tangent.z, rx: p.right.x, rz: p.right.z };
    if (frameCache.size > 20000) frameCache.clear();
    frameCache.set(key, f);
  }
  return f;
}

/** World xz at (s, lateral). */
export function at(s, lat) {
  const f = frameAt(s);
  return { x: f.x + f.rx * lat, z: f.z + f.rz * lat, tx: f.tx, tz: f.tz, rx: f.rx, rz: f.rz };
}

/** Like at(), unquantised (for things that move smoothly). Reuses `out`. */
const _pa = new Vector3(), _pb = new Vector3();
export function atExact(s, lat, out = {}) {
  pathPoint(s - 0.5, _pa);
  pathPoint(s + 0.5, _pb);
  let tx = _pb.x - _pa.x, tz = _pb.z - _pa.z;
  const l = Math.hypot(tx, tz) || 1;
  tx /= l; tz /= l;
  out.tx = tx; out.tz = tz; out.rx = -tz; out.rz = tx;
  out.x = (_pa.x + _pb.x) / 2 + out.rx * lat;
  out.z = (_pa.z + _pb.z) / 2 + out.rz * lat;
  return out;
}

// river: a straight band crossing the path at RIVER.s
const RF = (() => {
  const p = pathFrame(RIVER.s);
  return { x: p.point.x, z: p.point.z, tx: p.tangent.x, tz: p.tangent.z };
})();
/** Signed distance from the river's centre line, measured along the path tangent at the crossing. */
export function riverAlong(x, z) {
  return (x - RF.x) * RF.tx + (z - RF.z) * RF.tz;
}
export const riverFrame = RF;

// -------------------------------------------------------------- buildings
let seedCounter = 0;
/** Fill in the derived fields of a building record (tiers, colliders data). */
export function makeBuilding(o) {
  const floorH = o.floorH;
  const base = o.base ?? 0;
  const floors = o.floors;
  const tiers = [];
  const parapet = 0.6;
  if (o.tiers) {
    tiers.push(...o.tiers);
  } else {
    let y0 = 0, ha = o.halfA, hb = o.halfB, offA = 0, offB = 0;
    const splits = o.setbacks ?? [];
    let floorAt = 0;
    const cuts = [...splits, floors];
    for (let k = 0; k < cuts.length; k++) {
      const top = base + cuts[k] * floorH + (k === cuts.length - 1 ? parapet : 0);
      tiers.push({ halfA: ha, halfB: hb, offA, offB, y0, y1: top });
      y0 = base + cuts[k] * floorH;
      floorAt = cuts[k];
      // shrink for the next tier, stepping back from the street side
      const sa = o.shrink?.[k]?.[0] ?? 0, sb = o.shrink?.[k]?.[1] ?? 0;
      ha = Math.max(3, ha - sa);
      const nb = Math.max(3, hb - sb);
      offB += (o.side || 0) * (hb - nb); // keep the back wall, step the front back
      hb = nb;
    }
    void floorAt;
  }
  const top = o.top ?? tiers[tiers.length - 1].y1;
  return {
    cx: o.cx, cz: o.cz, ax: o.ax, az: o.az, halfA: o.halfA, halfB: o.halfB,
    top, base, floors, floorH, tiers,
    style: o.style, color: o.color, seed: o.seed ?? (seedCounter++ & 0xffff),
    winW: o.winW ?? 0.55, winH: o.winH ?? 0.6,
    row: o.row ?? 1, side: o.side ?? 0, s: o.s ?? 0,
    obstacle: !!o.obstacle, landmark: o.landmark ?? null,
    balconies: !!o.balconies, roof: o.roof ?? null, awning: o.awning ?? null,
    collideInset: o.collideInset ?? 0, bridge: !!o.bridge,
    // street-grid / rich-detail fields (optional for the renderer; see the plan's contract)
    // left undefined when not set, so buildings.js detailSpec picks its own defaults
    shopfront: o.shopfront, roofKind: o.roofKind, fireEscape: o.fireEscape,
    flowerBoxes: o.flowerBoxes, material: o.material, lod: o.lod,
    street: o.street ?? null, block: o.block ?? null,
    form: o.form ?? null, // a city's own kind of building (cities/hooks.js)
  };
}

// --------------------------------------------------------------- colliders
function addCollider(chunk, c) {
  chunk.colliders.push(c);
}

/** Colliders + spatial hash + bounds for a tile layout (mutates it). */
export function buildColliders(chunk) {
  for (const b of chunk.buildings) {
    for (const t of b.tiers) {
      const bx = -b.az, bz = b.ax;
      let ha = t.halfA, offA = t.offA;
      if (b.collideInset) { ha -= b.collideInset / 2; offA -= b.collideInset / 2; }
      addCollider(chunk, {
        shape: 'box', kind: 'solid', tag: b.landmark ?? 'building',
        cx: b.cx + b.ax * offA + bx * t.offB, cz: b.cz + b.az * offA + bz * t.offB,
        ax: b.ax, az: b.az, ha, hb: t.halfB, y0: t.y0, y1: t.y1,
      });
    }
    if (b.crown) HOOKS.crownColliders?.(b, (c) => addCollider(chunk, c));
    for (const roof of b.form?.roofs ?? []) {
      // pitched tiles (cities/kyoto/roofs.js); a ghost is drawn but never in the way
      if (roof.ghost) continue;
      const R = roof.rings;
      addCollider(chunk, {
        shape: 'roof', kind: 'solid', tag: b.landmark ?? 'building', rings: R,
        cx: b.cx, cz: b.cz, ax: b.ax, az: b.az, ha: R[0].a, hb: R[0].b, y0: R[0].y - 0.2, y1: R[R.length - 1].y,
      });
    }
    if (b.form?.pent && b.side) {
      // the tiled skirt over a shop front
      const { y, depth } = b.form.pent, v = -b.side * (b.tiers[0].halfB + depth / 2);
      addCollider(chunk, {
        shape: 'box', kind: 'solid', tag: b.landmark ?? 'building', cx: b.cx - b.az * v, cz: b.cz + b.ax * v, ax: b.ax, az: b.az,
        ha: b.tiers[0].halfA, hb: depth / 2, y0: y - 0.2, y1: y + depth * 0.3,
      });
    }
    const spec = detailSpec(b);
    const top = b.tiers[b.tiers.length - 1];
    if (b.roof?.tank || (spec.roofKind === 'tanks' && top.halfA > 3.5 && top.halfB > 3.5)) {
      // the water tank sits on the roof (the renderer's own spot); solid
      const ts = tankSpot(b, top);
      const bx = -b.az, bz = b.ax;
      const u = top.offA + ts.u, v = top.offB + ts.v;
      addCollider(chunk, {
        shape: 'box', kind: 'solid', tag: 'tank',
        cx: b.cx + b.ax * u + bx * v, cz: b.cz + b.az * u + bz * v, ax: b.ax, az: b.az,
        ha: ts.r, hb: ts.r, y0: top.y1, y1: top.y1 + ts.h,
      });
    }
    const face = spec.streetFaces[0];
    if (spec.fireEscape && face && b.landmark !== 'apartment' && b.floors >= 3) {
      // iron landings and stairs on the primary street face: a soft skin
      const t = b.tiers[0];
      const bx = -b.az, bz = b.ax;
      const alongA = face === '+b' || face === '-b';
      const sg = face[0] === '+' ? 1 : -1;
      const nx = alongA ? sg * bx : sg * b.ax, nz = alongA ? sg * bz : sg * b.az;
      const dist = (alongA ? t.halfB : t.halfA) + 0.65;
      const tcx = b.cx + b.ax * t.offA + bx * t.offB, tcz = b.cz + b.az * t.offA + bz * t.offB;
      addCollider(chunk, {
        shape: 'box', kind: 'soft', tag: 'fireEscape',
        cx: tcx + nx * dist, cz: tcz + nz * dist,
        ax: alongA ? b.ax : bx, az: alongA ? b.az : bz,
        ha: Math.max(1, (alongA ? t.halfA : t.halfB) - 0.5), hb: 0.65, y0: (b.base ?? 0) + b.floorH - 0.2, y1: t.y1 - 0.3,
      });
    }
    if (b.balconies) {
      // a soft skin in front of the street face where the balconies hang
      const t = b.tiers[0];
      const bx = -b.az, bz = b.ax;
      const v = t.offB - b.side * (t.halfB + 0.6);
      addCollider(chunk, {
        shape: 'box', kind: 'soft', tag: 'balcony',
        cx: b.cx + b.ax * t.offA + bx * v, cz: b.cz + b.az * t.offA + bz * v, ax: b.ax, az: b.az,
        ha: t.halfA - 0.5, hb: 0.6, y0: b.floorH, y1: t.y1 - b.floorH,
      });
    }
  }
  for (const t of chunk.trees) {
    // canopy as two soft spheres; `tree` points back at the layout tree (collide() hits
    // carry the collider as `src`, so story can tell which tree a letter is in)
    addCollider(chunk, { shape: 'sphere', kind: 'soft', tag: 'tree', tree: t, x: t.x, y: t.y + t.h - t.r * 0.9, z: t.z, r: t.r });
    addCollider(chunk, { shape: 'sphere', kind: 'soft', tag: 'tree', tree: t, x: t.x, y: t.y + t.h - t.r * 1.9, z: t.z, r: t.r * 0.85 });
  }
  const lineColliders = (line, tag, radius, drop) => {
    if (!line.collide) return;
    const mx = (line.x0 + line.x1) / 2, mz = (line.z0 + line.z1) / 2;
    const my = (line.y0 + line.y1) / 2 - line.sag - drop;
    addCollider(chunk, { shape: 'seg', kind: 'soft', tag, x0: line.x0, y0: line.y0 - drop, z0: line.z0, x1: mx, y1: my, z1: mz, r: radius });
    addCollider(chunk, { shape: 'seg', kind: 'soft', tag, x0: mx, y0: my, z0: mz, x1: line.x1, y1: line.y1 - drop, z1: line.z1, r: radius });
  };
  for (const l of chunk.laundry) lineColliders(l, 'laundry', 0.9, 0.5);
  for (const l of chunk.strings) lineColliders(l, 'stringLight', 0.45, 0.1);
  for (const sp of chunk.streetProps ?? []) {
    const info = STREET_PROP_INFO[sp.kind];
    if (!info || info.height < 0.3) continue; // puddles, manholes: flat
    const r = info.radius * 0.75;
    addCollider(chunk, {
      shape: 'box', kind: info.soft ? 'soft' : 'solid', tag: sp.kind,
      cx: sp.x, cz: sp.z, ax: Math.cos(sp.rotY ?? 0), az: -Math.sin(sp.rotY ?? 0), ha: r, hb: r, y0: sp.y ?? 0, y1: (sp.y ?? 0) + info.height,
    });
  }
  for (const t of chunk.tables ?? []) {
    // café sets (table, chairs, umbrella): soft, so a low pass brushes through them.
    // Her plaza's candle-lit tables stay decorative: nothing snags the final glide.
    if (t.candle) continue;
    addCollider(chunk, {
      shape: 'box', kind: 'soft', tag: 'cafeTable', cx: t.x, cz: t.z, ax: 1, az: 0, ha: 0.95, hb: 0.95, y0: 0, y1: t.umbrella ? 2.4 : 0.95,
    });
  }
  for (const l of chunk.lamps) {
    addCollider(chunk, { shape: 'seg', kind: 'soft', tag: 'pole', x0: l.x, y0: 0, z0: l.z, x1: l.x, y1: l.h, z1: l.z, r: 0.25 });
  }

  for (const e of chunk.extras ?? []) HOOKS.extraColliders?.(e, (c) => addCollider(chunk, c));

  chunk.grid = new Map();
  chunk.bounds = null;
  hashColliders(chunk, chunk.colliders);
}

/** Add colliders to a layout after the fact (e.g. chimneys found while building), hashed in. */
export function addColliders(chunk, list) {
  for (const c of list) chunk.colliders.push(c);
  hashColliders(chunk, list);
}

function hashColliders(chunk, list) {
  const bd = chunk.bounds ?? { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const c of list) {
    const bb = colliderBounds(c);
    c.bb = bb;
    bd.minX = Math.min(bd.minX, bb[0]); bd.maxX = Math.max(bd.maxX, bb[1]);
    bd.minZ = Math.min(bd.minZ, bb[2]); bd.maxZ = Math.max(bd.maxZ, bb[3]);
    const i0 = Math.floor(bb[0] / CELL), i1 = Math.floor(bb[1] / CELL);
    const k0 = Math.floor(bb[2] / CELL), k1 = Math.floor(bb[3] / CELL);
    for (let i = i0; i <= i1; i++) {
      for (let k = k0; k <= k1; k++) {
        const key = cellKey(i, k);
        let cell = chunk.grid.get(key);
        if (!cell) chunk.grid.set(key, (cell = []));
        cell.push(c);
      }
    }
  }
  chunk.bounds = bd;
}

const cellKey = (i, k) => (i + 32768) * 65536 + (k + 32768);

function colliderBounds(c) {
  if (c.shape === 'box' || c.shape === 'roof') {
    const ex = Math.abs(c.ax) * c.ha + Math.abs(c.az) * c.hb;
    const ez = Math.abs(c.az) * c.ha + Math.abs(c.ax) * c.hb;
    return [c.cx - ex, c.cx + ex, c.cz - ez, c.cz + ez];
  }
  if (c.shape === 'sphere') return [c.x - c.r, c.x + c.r, c.z - c.r, c.z + c.r];
  return [Math.min(c.x0, c.x1) - c.r, Math.max(c.x0, c.x1) + c.r, Math.min(c.z0, c.z1) - c.r, Math.max(c.z0, c.z1) + c.r];
}

// ----------------------------------------------------------------- collide
const _n = new Vector3();

// testCollider(c, pos, radius, out?): with `out` ({normal: Vector3, point: Vector3})
// a hit is written into it (no allocation) and `out` is returned.
function hitInto(out, kind, nx, ny, nz, px, py, pz, tag, src) {
  if (!out) return { kind, normal: new Vector3(nx, ny, nz), point: new Vector3(px, py, pz), tag, src };
  out.kind = kind; out.normal.set(nx, ny, nz); out.point.set(px, py, pz); out.tag = tag; out.src = src;
  return out;
}

const _slope = { du: 0, dv: 0 };
/** A pitched roof: solid from its eave line up to the tiles; one can fly under the eaves. */
function testRoof(c, pos, radius, out) {
  if (pos.y > c.y1 + radius || pos.y < c.y0 - radius) return null;
  const dx = pos.x - c.cx, dz = pos.z - c.cz;
  const u = dx * c.ax + dz * c.az, v = -dx * c.az + dz * c.ax;
  const qu = Math.max(-c.ha, Math.min(c.ha, u)), qv = Math.max(-c.hb, Math.min(c.hb, v));
  const h = roofHeight(c.rings, qu, qv, _slope);
  const eu = u - qu, ev = v - qv, side = Math.hypot(eu, ev);
  let nu, ny, nv, qy;
  if (side > 1e-6) {
    // beside it: the eave's edge
    qy = Math.max(c.y0, Math.min(h, pos.y));
    const ey = pos.y - qy, d = Math.hypot(side, ey);
    if (d > radius) return null;
    nu = eu / d; ny = ey / d; nv = ev / d;
  } else if (pos.y < c.y0) {
    nu = 0; ny = -1; nv = 0; qy = c.y0;
  } else {
    const k = 1 / Math.hypot(1, _slope.du, _slope.dv);
    if ((pos.y - h) * k > radius) return null;
    nu = -_slope.du * k; ny = k; nv = -_slope.dv * k; qy = h;
  }
  return hitInto(out, c.kind, nu * c.ax - nv * c.az, ny, nu * c.az + nv * c.ax,
    c.cx + qu * c.ax - qv * c.az, qy, c.cz + qu * c.az + qv * c.ax, c.tag, c);
}

function testCollider(c, pos, radius, out = null) {
  if (c.shape === 'roof') return testRoof(c, pos, radius, out);
  if (c.shape === 'box') {
    const dx = pos.x - c.cx, dz = pos.z - c.cz;
    const u = dx * c.ax + dz * c.az, v = -dx * c.az + dz * c.ax;
    const qu = Math.max(-c.ha, Math.min(c.ha, u));
    const qy = Math.max(c.y0, Math.min(c.y1, pos.y));
    const qv = Math.max(-c.hb, Math.min(c.hb, v));
    const eu = u - qu, ey = pos.y - qy, ev = v - qv;
    const d2 = eu * eu + ey * ey + ev * ev;
    if (d2 > radius * radius) return null;
    let nu = eu, ny = ey, nv = ev;
    if (d2 < 1e-9) {
      // inside: push out through the nearest face
      const pu = c.ha - Math.abs(u), pv = c.hb - Math.abs(v), pt = c.y1 - pos.y, pb = pos.y - c.y0;
      const m = Math.min(pu, pv, pt, pb);
      nu = 0; ny = 0; nv = 0;
      if (m === pt) ny = 1; else if (m === pb) ny = -1; else if (m === pu) nu = Math.sign(u) || 1; else nv = Math.sign(v) || 1;
    }
    const len = Math.hypot(nu, ny, nv);
    nu /= len; ny /= len; nv /= len;
    return hitInto(out, c.kind, nu * c.ax - nv * c.az, ny, nu * c.az + nv * c.ax,
      c.cx + qu * c.ax - qv * c.az, qy, c.cz + qu * c.az + qv * c.ax, c.tag, c);
  }
  if (c.shape === 'sphere') {
    _n.set(pos.x - c.x, pos.y - c.y, pos.z - c.z);
    const d = _n.length();
    if (d > c.r + radius) return null;
    if (d < 1e-6) _n.set(0, 1, 0); else _n.multiplyScalar(1 / d);
    return hitInto(out, c.kind, _n.x, _n.y, _n.z, c.x + _n.x * c.r, c.y + _n.y * c.r, c.z + _n.z * c.r, c.tag, c);
  }
  // segment (capsule)
  const ex = c.x1 - c.x0, ey = c.y1 - c.y0, ez = c.z1 - c.z0;
  const l2 = ex * ex + ey * ey + ez * ez;
  let t = l2 > 0 ? ((pos.x - c.x0) * ex + (pos.y - c.y0) * ey + (pos.z - c.z0) * ez) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const px = c.x0 + ex * t, py = c.y0 + ey * t, pz = c.z0 + ez * t;
  _n.set(pos.x - px, pos.y - py, pos.z - pz);
  const d = _n.length();
  if (d > c.r + radius) return null;
  if (d < 1e-6) _n.set(0, 1, 0); else _n.multiplyScalar(1 / d);
  return hitInto(out, c.kind, _n.x, _n.y, _n.z, px, py, pz, c.tag, c);
}

/**
 * Collide a sphere against the colliders of the given chunks (spatial hash per
 * chunk, bounds rejection first). Solid hits win over soft ones.
 * Returns null | {kind:'solid'|'soft', normal, point, tag, src (the collider itself)}.
 * With `out` ({normal: Vector3, point: Vector3}) the hit is written into it and
 * nothing is allocated (out is overwritten on every call: copy what you keep).
 */
const _try = { kind: null, normal: new Vector3(), point: new Vector3(), tag: null, src: null };
function copyHit(dst, h) {
  dst.kind = h.kind; dst.normal.copy(h.normal); dst.point.copy(h.point); dst.tag = h.tag; dst.src = h.src;
  return dst;
}
export function collideChunks(chunks, pos, radius, out = null) {
  let soft = null;
  for (const chunk of chunks) {
    const b = chunk.bounds;
    if (!b || pos.x < b.minX - radius || pos.x > b.maxX + radius || pos.z < b.minZ - radius || pos.z > b.maxZ + radius) continue;
    const i0 = Math.floor((pos.x - radius) / CELL), i1 = Math.floor((pos.x + radius) / CELL);
    const k0 = Math.floor((pos.z - radius) / CELL), k1 = Math.floor((pos.z + radius) / CELL);
    for (let i = i0; i <= i1; i++) {
      for (let k = k0; k <= k1; k++) {
        const list = chunk.grid.get(cellKey(i, k));
        if (!list) continue;
        for (let n = 0; n < list.length; n++) {
          const c = list[n];
          const hit = testCollider(c, pos, radius, out ? _try : null);
          if (!hit) continue;
          if (hit.kind === 'solid') return out ? copyHit(out, hit) : hit;
          if (!soft) soft = out ? copyHit(out, hit) : hit;
        }
      }
    }
  }
  return soft;
}

/** Nearest collider of a tag within dist of pos (used by surfaceAt). */
export function nearTag(chunks, pos, dist, tags) {
  for (const chunk of chunks) {
    const b = chunk.bounds;
    if (!b || pos.x < b.minX - dist || pos.x > b.maxX + dist || pos.z < b.minZ - dist || pos.z > b.maxZ + dist) continue;
    const i0 = Math.floor((pos.x - dist) / CELL), i1 = Math.floor((pos.x + dist) / CELL);
    const k0 = Math.floor((pos.z - dist) / CELL), k1 = Math.floor((pos.z + dist) / CELL);
    for (let i = i0; i <= i1; i++) {
      for (let k = k0; k <= k1; k++) {
        const list = chunk.grid.get(cellKey(i, k));
        if (!list) continue;
        for (const c of list) {
          if (!tags.includes(c.tag)) continue;
          if (testCollider(c, pos, dist)) return c;
        }
      }
    }
  }
  return null;
}

/**
 * Height of the highest solid box top under pos (at most `step` above it), or
 * -Infinity. Unlike a collide hit, nothing beside the point can hide it.
 */
export function topUnder(chunks, pos, step = 0) {
  let best = -Infinity;
  for (const chunk of chunks) {
    const b = chunk.bounds;
    if (!b || pos.x < b.minX || pos.x > b.maxX || pos.z < b.minZ || pos.z > b.maxZ) continue;
    const list = chunk.grid.get(cellKey(Math.floor(pos.x / CELL), Math.floor(pos.z / CELL)));
    if (!list) continue;
    for (const c of list) {
      if (c.shape !== 'box' || c.kind !== 'solid' || c.y1 > pos.y + step || c.y1 <= best) continue;
      const dx = pos.x - c.cx, dz = pos.z - c.cz;
      if (Math.abs(dx * c.ax + dz * c.az) <= c.ha && Math.abs(-dx * c.az + dz * c.ax) <= c.hb) best = c.y1;
    }
  }
  return best;
}

/**
 * The box top the point is resting on (or hovering just above): pos inside a
 * box footprint (plus margin) with pos.y between y1 - below and y1 + above.
 * The highest such top under the point wins, so a low roof beside a tower is
 * still that roof, not the tower's wall.
 */
export function roofAt(chunks, pos, tags, margin = 0.6, below = 1.2, above = 2.5) {
  let best = null;
  for (const chunk of chunks) {
    const b = chunk.bounds;
    if (!b || pos.x < b.minX - margin || pos.x > b.maxX + margin || pos.z < b.minZ - margin || pos.z > b.maxZ + margin) continue;
    const list = chunk.grid.get(cellKey(Math.floor(pos.x / CELL), Math.floor(pos.z / CELL)));
    if (!list) continue;
    for (const c of list) {
      const pitched = c.shape === 'roof';
      if ((c.shape !== 'box' && !pitched) || !tags.includes(c.tag)) continue;
      if (!pitched && (pos.y < c.y1 - below || pos.y > c.y1 + above)) continue;
      const dx = pos.x - c.cx, dz = pos.z - c.cz;
      const u = dx * c.ax + dz * c.az, v = -dx * c.az + dz * c.ax;
      if (Math.abs(u) > c.ha + margin || Math.abs(v) > c.hb + margin) continue;
      if (pitched) {
        const h = roofHeight(c.rings, Math.max(-c.ha, Math.min(c.ha, u)), Math.max(-c.hb, Math.min(c.hb, v)));
        if (pos.y < h - below || pos.y > h + above) continue;
      }
      if (!best || c.y1 > best.y1) best = c;
    }
  }
  return best;
}
