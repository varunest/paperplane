// DEV ONLY (G-Detail): a scratch street to look at the facade detail, roof kinds,
// every street prop kind and the city life, under the real atmosphere.
// Open /dev/detail-scratch.html?p=0.2 (palette progress 0..1). Not shipped.
// window.__scratch: view(name), setProgress(p), info, frame(n) for the pane.
import * as THREE from 'three';
import { paletteAt } from '../src/core/palette.js';
import { createAtmosphere } from '../src/atmosphere/index.js';
import { createMaterials } from '../src/world/materials.js';
import { Geo, lin } from '../src/world/builder.js';
import { TileGeo } from '../src/world/tileGeo.js';
import { buildBuilding, MATERIALS, ROOF_KINDS } from '../src/world/buildings.js';
import { tree, PoolGeo } from '../src/world/props.js';
import { STREET_PROP_KINDS, buildStreetProp } from '../src/world/streetProps.js';
import { createLife } from '../src/world/life.js';

const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.info.autoReset = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 3000);
const atmosphere = createAtmosphere(renderer, scene, camera);
const params = new URLSearchParams(location.search);
let progress = Number(params.get('p') ?? 0.15);

const group = new THREE.Group();
scene.add(group);
const mats = createMaterials();

// ---- a street along Z at x = 0 (carriageway 7.5 m, sidewalks to 12 m)
const F = new Geo({ facade: true }), P = new TileGeo(), C = new Geo({ sway: true }), pools = new PoolGeo();
P.color(lin(0x55514f)); P.quad([-7.5, 0, 40], [7.5, 0, 40], [7.5, 0, -420], [-7.5, 0, -420], [0, 1, 0]);
for (const s of [-1, 1]) {
  P.color(lin(0xb8ab9a)); P.quad([s * 7.5, 0.12, 40], [s * 40, 0.12, 40], [s * 40, 0.12, -420], [s * 7.5, 0.12, -420], [0, 1, 0]);
  P.color(lin(0xc9bfb2)); P.quad([s * 7.5, 0, 40], [s * 7.5, 0.12, 40], [s * 7.5, 0.12, -420], [s * 7.5, 0, -420], [-s, 0, 0]);
}
P.color(lin(0xe8dcc0));
for (let z = 30; z > -420; z -= 8) P.quad([-0.08, 0.03, z], [0.08, 0.03, z], [0.08, 0.03, z - 4], [-0.08, 0.03, z - 4], [0, 1, 0]);

// ---- buildings: every material and roof kind, shopfronts, fire escapes, flower boxes
const colors = [0xe9d3b4, 0xd9a88a, 0xc98f74, 0xe0b26e, 0xcf8a5e, 0xb9c2b0, 0xa86a58, 0xeed6b8, 0xbfc3c8];
let seed = 11, k = 0;
for (const side of [1, -1]) {
  let z = 20;
  while (z > -380) {
    const halfA = 6 + ((k * 37) % 5), halfB = 7;
    const floors = 4 + ((k * 13) % 6);
    const fh = 3.1;
    const top = floors * fh + 0.6;
    const style = k % 7 === 5 ? 3 : k % 7 === 3 ? 1 : k % 9 === 8 ? 2 : 0;
    const b = {
      cx: side * (12 + halfB), cz: z - halfA, ax: 0, az: -1, halfA, halfB, top, base: 0, floors, floorH: fh,
      tiers: [{ halfA, halfB, offA: 0, offB: 0, y0: 0, y1: top }],
      style, color: colors[k % colors.length], seed: seed++, winW: style === 2 ? 0.84 : 0.55, winH: 0.6,
      row: 1, side, s: 0, landmark: null, balconies: k % 3 !== 2 && style !== 2,
      roof: { tank: false, antenna: k % 5 === 0, ac: 2, solar: false, garden: false, seed: seed * 3 },
      awning: k % 4 === 1 ? { color: [0xc8574a, 0x3f7a6a, 0xe2b04a][k % 3], stripes: true } : null,
      bridge: false,
      material: MATERIALS[k % 3],
      roofKind: ROOF_KINDS[k % ROOF_KINDS.length],
      shopfront: k % 3 === 0,
      fireEscape: k % 4 === 2,
      flowerBoxes: (k % 5) * 0.12,
    };
    buildBuilding(b, F, P, C);
    z -= 2 * halfA + 1.5;
    k++;
  }
}

// ---- trees (blossom ones shed petals) and every street prop kind along the sidewalks
for (let i = 0; i < 8; i++) {
  tree(P, { x: (i % 2 ? 9.3 : -9.3), y: 0.12, z: -30 - i * 40, h: 7 + (i % 3), r: 2.6, kind: i % 2 ? 'blossom' : 'round', seed: 100 + i });
}
STREET_PROP_KINDS.forEach((kind, i) => {
  for (const side of [-1, 1]) {
    const x = side * (kind === 'boat' ? 4 : kind === 'manhole' || kind === 'puddle' ? 3 : 9.5);
    buildStreetProp(kind, { x, y: kind === 'manhole' || kind === 'puddle' || kind === 'boat' ? 0 : 0.12, z: -14 - i * 22 - (side > 0 ? 9 : 0), rotY: side > 0 ? -Math.PI / 2 : Math.PI / 2, variant: i + (side > 0 ? 1 : 0) }, P, C, pools);
  }
});

const add = (geo, mat, name, shadow = true) => {
  if (geo.isEmpty()) return;
  const m = new THREE.Mesh(geo.toGeometry(), mat);
  m.name = name; m.castShadow = shadow; m.receiveShadow = true;
  group.add(m);
};
add(F, mats.facade, 'scratch-facades');
for (let it = P.finish(), r = it.next(); ; r = it.next()) {
  if (!r.done) continue;
  for (const { geometry, leaf } of r.value) {
    const m = new THREE.Mesh(geometry, leaf ? mats.foliage : mats.props);
    m.castShadow = m.receiveShadow = true;
    if (leaf) m.customDepthMaterial = mats.leafDepth;
    group.add(m);
  }
  break;
}
add(C, mats.cloth, 'scratch-cloth');
if (!pools.isEmpty()) { const m = new THREE.Mesh(pools.toGeometry(), mats.pools); m.renderOrder = 2; group.add(m); }

const life = createLife(group, mats);

// ---- views
const VIEWS = {
  street: { pos: [2.5, 1.7, 6], look: [-1, 4, -60] },
  facade: { pos: [-1, 7, -40], look: [16, 8, -48] },
  shops: { pos: [-4, 2.2, -60], look: [14, 3, -72] },
  roofs: { pos: [-30, 36, -40], look: [10, 18, -110] },
  props: { pos: [0, 4.5, -12], look: [-8, 0.5, -60] },
  props2: { pos: [0, 4.5, -170], look: [9, 0.5, -230] },
  fly: { pos: [0, 26, 30], look: [0, 14, -120] },
};
let view = params.get('view') ?? 'fly';
function setView(name) {
  const v = VIEWS[name] ?? VIEWS.fly;
  view = name;
  camera.position.set(...v.pos);
  camera.lookAt(new THREE.Vector3(...v.look));
}
setView(view);

let time = 0, last = performance.now();
const hud = document.getElementById('hud');
function frame(dt) {
  time += dt;
  const pal = paletteAt(progress);
  mats.update(pal, time);
  life.update(progress * 2000, dt);
  atmosphere.update(pal, camera.position, dt);
  renderer.info.reset();
  atmosphere.render(dt);
  hud.textContent = `p=${progress.toFixed(2)} view=${view} calls=${renderer.info.render.calls} tris=${renderer.info.render.triangles}`;
}
function loop() {
  const now = performance.now();
  frame(Math.min(0.05, (now - last) / 1000));
  last = now;
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); atmosphere.resize?.(innerWidth, innerHeight); });

window.__scratch = {
  view: setView, setProgress(p) { progress = p; }, get info() { return renderer.info; },
  frame(n = 1, dt = 1 / 60) { for (let i = 0; i < n; i++) frame(dt); return renderer.info.render.calls; },
  camera, life, mats, scene,
};
