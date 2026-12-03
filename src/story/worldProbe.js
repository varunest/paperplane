// A local, exact view of the world around a vignette: the triangles of the
// world's merged tile meshes within a few meters of the landing spot, in a
// small xz grid, so the framing can ask "does anything drawn stand between the
// camera and the letter?", "is there room for a café table here?" and "where
// is the floor?" against exactly what the player sees (facades with their
// sills and awnings, roof huts, benches, trunks), not just the colliders.
//
// Built once when a vignette starts (one pass over the nearby tile meshes) and
// dropped with it; the *Steps generators let the vignette spread that pass
// over a few frames. Water and light-pool meshes don't count.
import * as THREE from 'three';
import { makeProbe, runSync } from './framing.js';

const CELL = 1.0;            // grid cell, m
const SKIP_NAME = /(water|pools|far-ground)/;

/**
 * Gather triangles of `meshes` overlapping the box center +- (R, yLo..yHi).
 * Returns null when there is nothing to gather from (node tests).
 */
export function createTriangleSoup(meshes, center, R = 11, yLo = -6, yHi = 30) {
  return runSync(triangleSoupSteps(meshes, center, R, yLo, yHi));
}

const CHUNK = 1500; // triangles between yields

/** createTriangleSoup as a generator: yields every CHUNK triangles. */
export function* triangleSoupSteps(meshes, center, R = 11, yLo = -6, yHi = 30) {
  const x0 = center.x - R, x1 = center.x + R, z0 = center.z - R, z1 = center.z + R;
  const y0 = center.y + yLo, y1 = center.y + yHi;
  const region = new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
  const tris = [];   // flat: 9 floats per triangle
  const tmpBox = new THREE.Box3();
  const v = new THREE.Vector3();
  for (const m of meshes) {
    if (!m?.isMesh || m.isInstancedMesh || !m.visible || !m.geometry?.attributes?.position) continue;
    if (SKIP_NAME.test(m.name ?? '')) continue;
    const g = m.geometry;
    m.updateMatrixWorld?.();
    const identity = m.matrixWorld.equals(IDENTITY);
    // a cheap reject on the bounds three keeps (the sphere it culls with; a
    // missing one costs a pass over the vertices, so it gets a step of its own)
    if (!g.boundingBox && !g.boundingSphere) { g.computeBoundingSphere(); yield; }
    if (g.boundingBox) {
      tmpBox.copy(g.boundingBox);
      if (!identity) tmpBox.applyMatrix4(m.matrixWorld);
    } else {
      g.boundingSphere.getBoundingBox(tmpBox);
      if (!identity) tmpBox.applyMatrix4(m.matrixWorld);
    }
    if (!tmpBox.intersectsBox(region)) continue;
    const pos = g.attributes.position;
    const arr = pos.array, stride = pos.isInterleavedBufferAttribute ? pos.data.stride : 3;
    const off = pos.isInterleavedBufferAttribute ? pos.offset : 0;
    const idx = g.index?.array ?? null;
    const n = idx ? idx.length : pos.count;
    const P = new Float32Array(9);
    for (let i = 0; i < n; i += 3) {
      if (i % (CHUNK * 3) === 0 && i) yield;
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx[i + k] : i + k;
        const o = vi * stride + off;
        let px = arr[o], py = arr[o + 1], pz = arr[o + 2];
        if (!identity) { v.set(px, py, pz).applyMatrix4(m.matrixWorld); px = v.x; py = v.y; pz = v.z; }
        P[k * 3] = px; P[k * 3 + 1] = py; P[k * 3 + 2] = pz;
        if (px < minX) minX = px; if (px > maxX) maxX = px;
        if (py < minY) minY = py; if (py > maxY) maxY = py;
        if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz;
      }
      if (maxX < x0 || minX > x1 || maxZ < z0 || minZ > z1 || maxY < y0 || minY > y1) continue;
      for (let k = 0; k < 9; k++) tris.push(P[k]);
    }
  }
  if (!tris.length) return null;
  yield;
  return yield* buildSoup(new Float32Array(tris), x0, z0, R * 2);
}
const IDENTITY = new THREE.Matrix4();

function* buildSoup(T, x0, z0, size) {
  const N = T.length / 9;
  const W = Math.ceil(size / CELL);
  const cells = new Array(W * W);
  const bb = new Float32Array(N * 6);   // minX, minY, minZ, maxX, maxY, maxZ
  for (let t = 0; t < N; t++) {
    if (t % CHUNK === 0 && t) yield;
    const o = t * 9;
    const minX = Math.min(T[o], T[o + 3], T[o + 6]), maxX = Math.max(T[o], T[o + 3], T[o + 6]);
    const minY = Math.min(T[o + 1], T[o + 4], T[o + 7]), maxY = Math.max(T[o + 1], T[o + 4], T[o + 7]);
    const minZ = Math.min(T[o + 2], T[o + 5], T[o + 8]), maxZ = Math.max(T[o + 2], T[o + 5], T[o + 8]);
    const b6 = t * 6;
    bb[b6] = minX; bb[b6 + 1] = minY; bb[b6 + 2] = minZ; bb[b6 + 3] = maxX; bb[b6 + 4] = maxY; bb[b6 + 5] = maxZ;
    const i0 = Math.max(0, Math.floor((minX - x0) / CELL)), i1 = Math.min(W - 1, Math.floor((maxX - x0) / CELL));
    const k0 = Math.max(0, Math.floor((minZ - z0) / CELL)), k1 = Math.min(W - 1, Math.floor((maxZ - z0) / CELL));
    for (let i = i0; i <= i1; i++) for (let k = k0; k <= k1; k++) (cells[i * W + k] ??= []).push(t);
  }
  const stamp = new Uint32Array(N);
  let tick = 0;

  /** Visit triangle ids in the cells a segment's xz shadow crosses (2D DDA, deduped). */
  function visitSegment(ax, az, bx, bz, fn) {
    tick++;
    let i = Math.floor((ax - x0) / CELL), k = Math.floor((az - z0) / CELL);
    const iEnd = Math.floor((bx - x0) / CELL), kEnd = Math.floor((bz - z0) / CELL);
    const dx = bx - ax, dz = bz - az;
    const si = dx > 0 ? 1 : -1, sk = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(CELL / dx) : Infinity, tdz = dz !== 0 ? Math.abs(CELL / dz) : Infinity;
    let tmx = dx !== 0 ? ((si > 0 ? (i + 1) * CELL + x0 - ax : ax - (i * CELL + x0)) / Math.abs(dx)) : Infinity;
    let tmz = dz !== 0 ? ((sk > 0 ? (k + 1) * CELL + z0 - az : az - (k * CELL + z0)) / Math.abs(dz)) : Infinity;
    for (let guard = 0; guard < 4 * W + 4; guard++) {
      if (i >= 0 && k >= 0 && i < W && k < W) {
        const list = cells[i * W + k];
        if (list) {
          for (const t of list) {
            if (stamp[t] === tick) continue;
            stamp[t] = tick;
            if (fn(t)) return true;
          }
        }
      }
      if (i === iEnd && k === kEnd) break;
      if (tmx < tmz) { tmx += tdx; i += si; } else { tmz += tdz; k += sk; }
      if (tmx > 1 + tdx && tmz > 1 + tdz) break;
    }
    return false;
  }

  // Möller–Trumbore, double sided. Returns t (0..1 along o + d) or -1; nUp gets the face normal's y sign info.
  function rayTri(t, ox, oy, oz, dx, dy, dz, hitN) {
    const o = t * 9;
    const e1x = T[o + 3] - T[o], e1y = T[o + 4] - T[o + 1], e1z = T[o + 5] - T[o + 2];
    const e2x = T[o + 6] - T[o], e2y = T[o + 7] - T[o + 1], e2z = T[o + 8] - T[o + 2];
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) return -1;
    const inv = 1 / det;
    const sx = ox - T[o], sy = oy - T[o + 1], sz = oz - T[o + 2];
    const u = (sx * px + sy * py + sz * pz) * inv;
    if (u < 0 || u > 1) return -1;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const w = (dx * qx + dy * qy + dz * qz) * inv;
    if (w < 0 || u + w > 1) return -1;
    const tt = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (tt < 0 || tt > 1) return -1;
    if (hitN) {
      // the face normal (winding order), normalised
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      const l = Math.hypot(nx, ny, nz) || 1;
      hitN[0] = nx / l; hitN[1] = ny / l; hitN[2] = nz / l;
    }
    return tt;
  }

  const n3 = [0, 0, 0];
  return {
    count: N,
    /** Fraction along a -> b of the first triangle hit (1: clear); normalOut (optional) gets its face normal. */
    segment(a, b, normalOut = null) {
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      let best = 1;
      visitSegment(a.x, a.z, b.x, b.z, (t) => {
        const o = t * 6;
        // quick reject on the segment's bounding box
        if (bb[o + 3] < Math.min(a.x, b.x) || bb[o] > Math.max(a.x, b.x)) return false;
        if (bb[o + 4] < Math.min(a.y, b.y) || bb[o + 1] > Math.max(a.y, b.y)) return false;
        if (bb[o + 5] < Math.min(a.z, b.z) || bb[o + 2] > Math.max(a.z, b.z)) return false;
        const tt = rayTri(t, a.x, a.y, a.z, dx, dy, dz, normalOut ? n3 : null);
        if (tt >= 0 && tt < best) {
          best = tt;
          if (normalOut) normalOut.set(n3[0], n3[1], n3[2]);
        }
        return false;
      });
      return best;
    },
    /**
     * Inside something drawn (a canopy, a hedge, a roof hut)? Rays out in six
     * directions: a ray whose first hit is the back of a face (the builders
     * wind faces outward) started inside that thing. Two such rays: inside.
     */
    inside(p, reach = 3) {
      let votes = 0, hits = 0;
      for (const [dx, dy, dz] of INSIDE_DIRS) {
        const bx = p.x + dx * reach, by = p.y + dy * reach, bz = p.z + dz * reach;
        let best = 1, back = false;
        visitSegment(p.x, p.z, bx, bz, (t) => {
          const o = t * 6;
          if (bb[o + 3] < Math.min(p.x, bx) || bb[o] > Math.max(p.x, bx)) return false;
          if (bb[o + 4] < Math.min(p.y, by) || bb[o + 1] > Math.max(p.y, by)) return false;
          if (bb[o + 5] < Math.min(p.z, bz) || bb[o + 2] > Math.max(p.z, bz)) return false;
          const tt = rayTri(t, p.x, p.y, p.z, bx - p.x, by - p.y, bz - p.z, n3);
          if (tt >= 0 && tt < best) { best = tt; back = n3[0] * dx + n3[1] * dy + n3[2] * dz > 0; }
          return false;
        });
        if (best < 1) { hits++; if (back) votes++; }
        if (votes >= 2) return true;
      }
      return false;
    },
    /** Any triangle crossing the axis-aligned box min..max? */
    box(min, max) {
      tick++;
      const i0 = Math.max(0, Math.floor((min.x - x0) / CELL)), i1 = Math.min(W - 1, Math.floor((max.x - x0) / CELL));
      const k0 = Math.max(0, Math.floor((min.z - z0) / CELL)), k1 = Math.min(W - 1, Math.floor((max.z - z0) / CELL));
      const c = _bc, h = _bh;
      c[0] = (min.x + max.x) / 2; c[1] = (min.y + max.y) / 2; c[2] = (min.z + max.z) / 2;
      h[0] = (max.x - min.x) / 2; h[1] = (max.y - min.y) / 2; h[2] = (max.z - min.z) / 2;
      for (let i = i0; i <= i1; i++) {
        for (let k = k0; k <= k1; k++) {
          const list = cells[i * W + k];
          if (!list) continue;
          for (const t of list) {
            if (stamp[t] === tick) continue;
            stamp[t] = tick;
            const o = t * 6;
            if (bb[o + 3] < min.x || bb[o] > max.x || bb[o + 4] < min.y || bb[o + 1] > max.y || bb[o + 5] < min.z || bb[o + 2] > max.z) continue;
            if (triBox(T, t, c, h)) return true;
          }
        }
      }
      return false;
    },
    /**
     * The first upward-facing surface straight down from (x, yTop, z) to yMin:
     * a sidewalk, a lawn, a roof inside its parapet. Leaves seen from inside a
     * canopy and the undersides of things are passed through.
     */
    floor(x, z, yTop, yMin) {
      const i = Math.floor((x - x0) / CELL), k = Math.floor((z - z0) / CELL);
      if (i < 0 || k < 0 || i >= W || k >= W) return null;
      const list = cells[i * W + k];
      if (!list) return null;
      const dy = yMin - yTop;
      let best = Infinity, bestNy = 0;
      for (const t of list) {
        const o = t * 6;
        if (bb[o] > x || bb[o + 3] < x || bb[o + 2] > z || bb[o + 5] < z || bb[o + 1] > yTop || bb[o + 4] < yMin) continue;
        const tt = rayTri(t, x, yTop, z, 0, dy, 0, n3);
        if (tt < 0 || tt >= best) continue;
        // the world's builders wind faces to their outward normal: a face that
        // looks down was hit from underneath/inside (a canopy, an awning): pass
        if (n3[1] < -0.3) continue;
        best = tt; bestNy = n3[1];
      }
      if (best === Infinity) return null;
      // a sloped or upright face first (an awning, a canopy top): not a floor
      return bestNy >= 0.8 ? yTop + dy * best : null;
    },
  };
}

const INSIDE_DIRS = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0], [0.6, 0.53, 0.6]];

// Triangle / AABB overlap (Akenine-Möller separating axes).
const _e = new Float64Array(9), _V = new Float64Array(9), _bc = [0, 0, 0], _bh = [0, 0, 0];
function triBox(T, t, c, h) {
  const o = t * 9;
  const v0x = T[o] - c[0], v0y = T[o + 1] - c[1], v0z = T[o + 2] - c[2];
  const v1x = T[o + 3] - c[0], v1y = T[o + 4] - c[1], v1z = T[o + 5] - c[2];
  const v2x = T[o + 6] - c[0], v2y = T[o + 7] - c[1], v2z = T[o + 8] - c[2];
  _e[0] = v1x - v0x; _e[1] = v1y - v0y; _e[2] = v1z - v0z;
  _e[3] = v2x - v1x; _e[4] = v2y - v1y; _e[5] = v2z - v1z;
  _e[6] = v0x - v2x; _e[7] = v0y - v2y; _e[8] = v0z - v2z;
  const V = _V;
  V[0] = v0x; V[1] = v0y; V[2] = v0z; V[3] = v1x; V[4] = v1y; V[5] = v1z; V[6] = v2x; V[7] = v2y; V[8] = v2z;
  // 9 edge cross axes: e x (1,0,0), e x (0,1,0), e x (0,0,1)
  for (let e = 0; e < 3; e++) {
    const ex = _e[e * 3], ey = _e[e * 3 + 1], ez = _e[e * 3 + 2];
    for (let a = 0; a < 3; a++) {
      const ax = a === 0 ? 0 : a === 1 ? ez : -ey;
      const ay = a === 0 ? -ez : a === 1 ? 0 : ex;
      const az = a === 0 ? ey : a === 1 ? -ex : 0;
      const p0 = V[0] * ax + V[1] * ay + V[2] * az;
      const p1 = V[3] * ax + V[4] * ay + V[5] * az;
      const p2 = V[6] * ax + V[7] * ay + V[8] * az;
      const r = h[0] * Math.abs(ax) + h[1] * Math.abs(ay) + h[2] * Math.abs(az);
      if (Math.min(p0, p1, p2) > r || Math.max(p0, p1, p2) < -r) return false;
    }
  }
  // the box's own axes
  for (let a = 0; a < 3; a++) {
    if (Math.min(V[a], V[3 + a], V[6 + a]) > h[a] || Math.max(V[a], V[3 + a], V[6 + a]) < -h[a]) return false;
  }
  // the triangle's plane
  const nx = _e[1] * _e[5] - _e[2] * _e[4], ny = _e[2] * _e[3] - _e[0] * _e[5], nz = _e[0] * _e[4] - _e[1] * _e[3];
  const d = nx * v0x + ny * v0y + nz * v0z;
  const r = h[0] * Math.abs(nx) + h[1] * Math.abs(ny) + h[2] * Math.abs(nz);
  return Math.abs(d) <= r;
}

/**
 * The framing probe for a vignette at `center`: world.collide plus, when the
 * world has meshes, a triangle soup of everything drawn nearby.
 * opts: {radius, ignore(hit, p), from (the camera now: the soup reaches it, so
 * the camera's move into the shot is checked against what is drawn too)}
 */
export function createWorldProbe(world, center, opts = {}) {
  return runSync(worldProbeSteps(world, center, opts));
}

/** createWorldProbe as a generator (the soup is gathered a slice at a time). */
export function* worldProbeSteps(world, center, { radius = 11, ignore = null, from = null } = {}) {
  let soup = null;
  // reach the camera we come from (within reason: a far chase camera's move is checked by colliders)
  const R = from ? THREE.MathUtils.clamp(Math.hypot(from.x - center.x, from.z - center.z) + 1.5, radius, 18) : radius;
  const yHi = from ? Math.max(30, from.y - center.y + 4) : 30;
  try {
    const meshes = world?.group?.children ?? [];
    if (meshes.length) soup = yield* triangleSoupSteps(meshes, center, R, -6, yHi);
  } catch { soup = null; }
  return makeProbe({
    collide: typeof world?.collide === 'function' ? (p, r) => world.collide(p, r) : null,
    soup,
    ignore,
    groundAt: typeof world?.groundHeight === 'function' ? (x, z) => world.groundHeight(x, z) : null,
  });
}
