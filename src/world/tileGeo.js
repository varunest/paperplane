// A near or mid tile's props, sorted while they are built so that the GPU never
// touches more of them than it must. TileGeo is a drop-in Geo ({emit: true}) that
// sends every triangle to one of several smaller geometries:
//   * by place: a near tile splits in 2 x 2 (one per block), so three's frustum
//     culling (camera and shadow box) can leave out the blocks out of view;
//   * leaves and bark apart from everything solid: only leaves are cut out with
//     `discard`, and a material that discards loses early depth rejection (and, on
//     Apple GPUs, hidden surface removal) for everything drawn with it;
//   * by size, inside each geometry: large triangles first, then middling, then fine
//     ones. The sun's near map draws only the first two, its far map only the first
//     (userData.cast): a shadow thinner than a texel is no shadow.
// The attributes are packed too (normals and colours as 16-bit integers).
import { BufferGeometry, BufferAttribute, Box3, Sphere, Vector3 } from 'three';
import { atmoEco } from '../atmosphere/fog.js';
import { Geo } from './builder.js';

const FINE = 0.12 ** 2; // m^2: longest edge under a near shadow texel or so
const MID = 0.4 ** 2;   // m^2: under a far shadow texel
// staging layout, floats per vertex: position 3, normal 3, colour 3, emit 4, leaf 3, sway 2, surface 1 (bits)
const K = 19, T = 3 * K;
const SLICE = 6000;     // vertices packed between yields

/** A growable run of staged triangles. */
class Run {
  constructor() { this.a = null; this.i = 0; }
  push(tri) {
    if (!this.a) this.a = new Float32Array(T * 64);
    else if (this.i + T > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a.set(tri, this.i);
    this.i += T;
  }
}

class Part {
  constructor(leaf) {
    this.leaf = leaf; this.sway = false;
    this.runs = [new Run(), new Run(), new Run()]; // large, middling, fine
    this.x0 = this.y0 = this.z0 = Infinity; this.x1 = this.y1 = this.z1 = -Infinity;
  }
  get n() { return (this.runs[0].i + this.runs[1].i + this.runs[2].i) / K; }
}

const edge2 = (t, a, b) => (t[a] - t[b]) ** 2 + (t[a + 1] - t[b + 1]) ** 2 + (t[a + 2] - t[b + 2]) ** 2;
const u16 = (x) => (x <= 0 ? 0 : x >= 1 ? 65535 : Math.round(x * 65535));

export class TileGeo extends Geo {
  /** split: {x, z}, the lines that cut the tile in four; null keeps it whole. */
  constructor(split = null) {
    super({ emit: true });
    this.split = split;
    this.parts = [];
    this.tri3 = new Float32Array(T);
    this.bits = new Int32Array(this.tri3.buffer);
    this.k = 0;
  }

  v(x, y, z, nx, ny, nz, fu = 0, fv = 0, sw = 0) {
    this.n++;
    const t = this.tri3, i = this.k, c = this.c, e = this.e, l = this.L;
    t[i] = x; t[i + 1] = y; t[i + 2] = z;
    t[i + 3] = nx; t[i + 4] = ny; t[i + 5] = nz;
    t[i + 6] = c[0]; t[i + 7] = c[1]; t[i + 8] = c[2];
    t[i + 9] = e[0]; t[i + 10] = e[1]; t[i + 11] = e[2]; t[i + 12] = e[3];
    if (l) { t[i + 13] = l[0]; t[i + 14] = l[1]; t[i + 15] = l[2]; } else t[i + 13] = t[i + 14] = t[i + 15] = 0;
    t[i + 16] = sw || this.swayK; t[i + 17] = this.s[1];
    this.bits[i + 18] = this.sf;
    this.k += K;
    if (this.k === T) { this.k = 0; this._commit(t); }
  }

  _commit(t) {
    const leaf = t[15] > 0.5 || t[12] > 2.5 ? 1 : 0; // (emit channel 3: the fountain's veil, cut out too)
    const cx = (t[0] + t[K] + t[2 * K]) / 3, cz = (t[2] + t[K + 2] + t[2 * K + 2]) / 3;
    const at = leaf + (this.split ? (cx > this.split.x ? 2 : 0) + (cz > this.split.z ? 4 : 0) : 0);
    const p = (this.parts[at] ??= new Part(!!leaf));
    if (t[16] || t[K + 16] || t[2 * K + 16]) p.sway = true;
    for (let j = 0; j < T; j += K) {
      const x = t[j], y = t[j + 1], z = t[j + 2];
      if (x < p.x0) p.x0 = x; if (x > p.x1) p.x1 = x;
      if (y < p.y0) p.y0 = y; if (y > p.y1) p.y1 = y;
      if (z < p.z0) p.z0 = z; if (z > p.z1) p.z1 = z;
    }
    const e = Math.max(edge2(t, 0, K), edge2(t, K, 2 * K), edge2(t, 0, 2 * K));
    p.runs[e >= MID ? 0 : e >= FINE ? 1 : 2].push(t);
  }

  /** The finished geometries, [{geometry, leaf}], as a generator: it yields between slices of packing. */
  * finish() {
    const out = [];
    for (const p of this.parts) {
      if (!p) continue;
      out.push({ geometry: yield* pack(p), leaf: p.leaf });
      yield;
    }
    if (this.anchors && out.length) {
      // found through one mesh, but they lie all over the tile
      const box = new Box3();
      for (const o of out) box.union(o.geometry.boundingBox);
      out[0].geometry.userData.anchors = this.anchors;
      out[0].geometry.userData.anchorSphere = box.getBoundingSphere(new Sphere());
    }
    return out;
  }

  toGeometry() { throw new Error('TileGeo: use finish()'); }
}

function* pack(p) {
  const n = p.n;
  const pos = new Float32Array(n * 3), nor = new Int16Array(n * 4), col = new Uint16Array(n * 4), em = new Float32Array(n * 4);
  const lf = p.leaf ? new Float32Array(n * 3) : null, sw = p.sway ? new Float32Array(n * 2) : null, su = new Int32Array(n);
  let o = 0;
  for (const r of p.runs) {
    const a = r.a;
    if (!a) continue;
    const bits = new Int32Array(a.buffer);
    for (let i = 0; i < r.i; i += K, o++) {
      const o3 = o * 3, o4 = o * 4;
      pos[o3] = a[i]; pos[o3 + 1] = a[i + 1]; pos[o3 + 2] = a[i + 2];
      nor[o4] = Math.round(a[i + 3] * 32767); nor[o4 + 1] = Math.round(a[i + 4] * 32767); nor[o4 + 2] = Math.round(a[i + 5] * 32767);
      col[o4] = u16(a[i + 6]); col[o4 + 1] = u16(a[i + 7]); col[o4 + 2] = u16(a[i + 8]); col[o4 + 3] = 65535;
      em[o4] = a[i + 9]; em[o4 + 1] = a[i + 10]; em[o4 + 2] = a[i + 11]; em[o4 + 3] = a[i + 12];
      if (lf) { lf[o3] = a[i + 13]; lf[o3 + 1] = a[i + 14]; lf[o3 + 2] = a[i + 15]; }
      if (sw) { sw[o * 2] = a[i + 16]; sw[o * 2 + 1] = a[i + 17]; }
      su[o] = bits[i + 18];
      if (o % SLICE === SLICE - 1) yield;
    }
    r.a = null; // staging done with
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('normal', new BufferAttribute(nor, 4, true));
  g.setAttribute('color', new BufferAttribute(col, 4, true));
  g.setAttribute('aEmit', new BufferAttribute(em, 4));
  if (sw) g.setAttribute('aSway', new BufferAttribute(sw, 2));
  if (lf) g.setAttribute('aLeaf', new BufferAttribute(lf, 3));
  g.setAttribute('aSurf', new BufferAttribute(new Uint8Array(su.buffer), 4)); // (little-endian, see builder.js)
  const box = g.boundingBox = new Box3(new Vector3(p.x0, p.y0, p.z0), new Vector3(p.x1, p.y1, p.z1));
  g.boundingSphere = box.getBoundingSphere(new Sphere());
  // how many vertices each sun shadow map draws
  g.userData.cast = { far: p.runs[0].i / K, near: (p.runs[0].i + p.runs[1].i) / K };
  return g;
}

// m: past these the fine triangles, then the middling ones, are a pixel or two in the
// haze; so small they also cost four times their size to shade
const FINE_SEEN = 75, MID_SEEN = 150;
const NEARER = [1, 0.7, 0.5]; // ...and at the reduced quality levels (coarser pixels, too)
const _eye = new Vector3();

/** Mesh hooks: a pass draws only the triangles it can resolve. */
export function castLarge(mesh) {
  mesh.onBeforeShadow = (renderer, object, camera, shadowCamera, geometry) => {
    const c = geometry.userData.cast;
    if (c) geometry.setDrawRange(0, shadowCamera.right > 200 || (atmoEco.value.x > 1.5 && c.far) ? c.far : c.near);
  };
  mesh.onAfterShadow = (renderer, object, camera, shadowCamera, geometry) => { geometry.setDrawRange(0, Infinity); };
  mesh.onBeforeRender = (renderer, scene, camera, geometry) => {
    const c = geometry.userData.cast;
    _eye.setFromMatrixPosition(camera.matrixWorld);
    if (!c?.far) return; // (nothing large in it: draw it all)
    const d = geometry.boundingBox.distanceToPoint(_eye) * 1.73 / camera.projectionMatrix.elements[5] // as at the usual field of view
      / NEARER[atmoEco.value.x];
    if (d > FINE_SEEN) geometry.setDrawRange(0, d > MID_SEEN ? c.far : c.near);
  };
  mesh.onAfterRender = (renderer, scene, camera, geometry) => { geometry.setDrawRange(0, Infinity); };
}
