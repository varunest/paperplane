// The modelled cast (public/cast): skinned figures sculpted offline (dev/cast) and loaded
// once, early. <name>.glb holds geometry, skeleton and morphs (meshopt-compressed, no
// images); the textures are separate webp files, so the figure can be read without a DOM.
//   preloadCast(name)  start loading; resolves to the asset, or null if it can't be had
//   castAsset(name)    the asset if it is here, else null (callers then draw the older,
//                      procedural figure: nothing in the story ever waits for a download)
// An asset is {scene, textures: {key: Texture}} and is shared: clone the scene with
// SkeletonUtils and never dispose its geometry or textures.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** Texture files of each figure: key -> [file, is it a colour?]. */
export const CAST = {
  thrower: {
    skin: ['thrower-skin.webp', true], eyes: ['eyes.webp', true], hair: ['thrower-hair.webp', true], facehair: ['thrower-facehair.webp', true],
    sweater: ['thrower-sweater.webp', true], sweaterN: ['thrower-sweater-n.webp', false], knit: ['knit.webp', false],
    jeans: ['thrower-jeans.webp', true], jeansN: ['thrower-jeans-n.webp', false], shoes: ['thrower-shoes.webp', true],
  },
  cleaner: {
    skin: ['cleaner-skin.webp', true], eyes: ['eyes.webp', true], hair: ['cleaner-hair.webp', true], facehair: ['cleaner-facehair.webp', true],
    clothes: ['cleaner-clothes.webp', true], clothesN: ['cleaner-clothes-n.webp', false], shoes: ['cleaner-shoes.webp', true],
    cap: ['cleaner-cap.webp', true], capN: ['cleaner-cap-n.webp', false],
  },
  dog: {},
  pigeon: { body: ['pigeon-body.webp', true], bodyN: ['pigeon-body-n.webp', false], feather: ['pigeon-feather.webp', true], featherN: ['pigeon-feather-n.webp', false] },
  robin: { body: ['robin-body.webp', true], bodyN: ['robin-body-n.webp', false], feather: ['robin-feather.webp', true], featherN: ['robin-feather-n.webp', false] },
};

const ready = new Map(), pending = new Map();
let loader = null;
const base = () => `${import.meta.env?.BASE_URL ?? '/'}cast/`;

function loadTexture([file, colour]) {
  return new THREE.TextureLoader().loadAsync(base() + file).then((t) => {
    t.flipY = false; // glTF's uv origin
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  });
}

/** Read a figure from the bytes of its .glb (the tests read it from disk). */
export async function parseCast(name, buffer, textures = {}) {
  loader ??= new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(buffer, '');
  const asset = { scene: gltf.scene, textures };
  ready.set(name, asset);
  return asset;
}

export function preloadCast(name) {
  if (!pending.has(name)) {
    const files = Object.entries(CAST[name] ?? {});
    pending.set(name, Promise.all([
      fetch(`${base()}${name}.glb`).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); }),
      ...files.map(([, f]) => loadTexture(f)),
    ])
      .then(([buf, ...tex]) => parseCast(name, buf, Object.fromEntries(files.map(([k], i) => [k, tex[i]]))))
      .catch((e) => { console.warn(`[story] ${name} did not load, drawing the simpler figure:`, e); return null; }));
  }
  return pending.get(name);
}

export const castAsset = (name) => ready.get(name) ?? null;
