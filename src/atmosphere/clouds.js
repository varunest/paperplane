// Clouds: the baked shape map, the slow drift, and the light on them. They are
// drawn by the sky dome itself (shaders/clouds.js), so they cost no draw call,
// sit behind everything, and veil the sun and the stars properly.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { cloudBakeVertex, cloudBakeFragment } from './shaders/clouds.js';

/** Wrap v into [center - half, center + half). */
export function wrapAround(v, center, half) {
  const span = 2 * half;
  return center + ((((v - center + half) % span) + span) % span) - half;
}

const MAP_SIZE = 1024;
// The offsets wrap where every sampling scale of the map repeats closely enough
// never to matter: far beyond a flight.
const HALF = 4.0e6;
const DRIFT = [5.5, 1.6];       // m/s, cumulus
const DRIFT_HIGH = [13, -4];    // m/s, cirrus
const START = [2300, 5200, 9000, 4000]; // which piece of the sky the flight begins under

function bakeMap(renderer) {
  const rt = new THREE.WebGLRenderTarget(MAP_SIZE, MAP_SIZE, {
    wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
    minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    generateMipmaps: true, depthBuffer: false,
  });
  rt.texture.name = 'cloud-map';
  const quad = new FullScreenQuad(new THREE.ShaderMaterial({
    name: 'AtmosphereCloudBake', vertexShader: cloudBakeVertex, fragmentShader: cloudBakeFragment,
    depthTest: false, depthWrite: false, toneMapped: false,
  }));
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt);
  quad.render(renderer);
  renderer.setRenderTarget(prev);
  quad.material.dispose(); quad.dispose();
  return rt.texture;
}

/** Uniforms for the sky dome (CLOUDS_GLSL) and their per-frame update. */
export function createClouds() {
  const uniforms = {
    cloudMap: { value: null },
    cloudOffset: { value: new THREE.Vector4(...START) },
    cloudParams: { value: new THREE.Vector4(0.6, 0.5, 1, 0.0013) },
    cloudSun: { value: new THREE.Color() },
    cloudAmbient: { value: new THREE.Color() },
    cloudBelow: { value: new THREE.Color() },
  };
  let time = 0;
  return {
    uniforms,
    /** Bake the shape map (once). */
    init(renderer) { uniforms.cloudMap.value ??= bakeMap(renderer); },
    /** pixelAngle: angular size of a pixel, radians (picks the mip level). */
    update(palette, cameraPos, dt, pixelAngle) {
      time += dt;
      const o = uniforms.cloudOffset.value;
      o.x = wrapAround(START[0] + cameraPos.x - time * DRIFT[0], 0, HALF);
      o.y = wrapAround(START[1] + cameraPos.z - time * DRIFT[1], 0, HALF);
      o.z = wrapAround(START[2] + cameraPos.x - time * DRIFT_HIGH[0], 0, HALF);
      o.w = wrapAround(START[3] + cameraPos.z - time * DRIFT_HIGH[1], 0, HALF);
      uniforms.cloudParams.value.set(palette.cloudCover, palette.cirrusCover, 1 - 0.35 * palette.starAlpha, pixelAngle);
      uniforms.cloudSun.value.copy(palette.cloudSun).multiplyScalar(palette.cloudSunIntensity);
      uniforms.cloudAmbient.value.copy(palette.cloudShade);
      uniforms.cloudBelow.value.copy(palette.cloudBelow);
    },
  };
}
