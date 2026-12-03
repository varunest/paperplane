// Sky dome and the sun direction helpers.
import * as THREE from 'three';
import { sunDirection as coreSunDirection } from '../core/palette.js';
import { skyVertex, skyFragment } from './shaders/sky.js';

const MIN_LIGHT_ELEVATION = 0.2; // rad; the shadow-casting light never drops below this

/** Unit vector toward the sun (y = sin(sunElevation)). Returns a Vector3. */
export function sunDirection(palette, out = new THREE.Vector3()) {
  return coreSunDirection(palette, out);
}

/**
 * Direction for the directional light: the sun's azimuth, with the elevation
 * clamped so the light (and its shadows) stays usable at blue hour when the
 * visible sun has set.
 */
export function lightDirection(palette, out = new THREE.Vector3()) {
  const el = Math.max(palette.sunElevation, MIN_LIGHT_ELEVATION);
  return coreSunDirection({ sunElevation: el, sunAzimuth: palette.sunAzimuth }, out);
}

export const SKY_RADIUS = 2000;

export function createSky() {
  const uniforms = {
    skyTop: { value: new THREE.Color() },
    skyHorizon: { value: new THREE.Color() },
    skyGround: { value: new THREE.Color() },
    fogCol: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 0.2, -1).normalize() },
    sunCol: { value: new THREE.Color() },
    scatterCol: { value: new THREE.Color() },
    sunSize: { value: 0.022 },
    starAlpha: { value: 0 },
    time: { value: 0 },
    herDir: { value: new THREE.Vector3(0, 0.015, -1) },
    herCol: { value: new THREE.Color(0, 0, 0) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereSky',
    uniforms,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 48, 32), material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.matrixAutoUpdate = true;

  return {
    mesh,
    uniforms,
    /** colors: { scatter: Color } is shared with the fog. */
    update(palette, sunDir, scatterColor, cameraPos, dt) {
      uniforms.skyTop.value.copy(palette.skyTop);
      uniforms.skyHorizon.value.copy(palette.skyHorizon);
      uniforms.skyGround.value.copy(palette.skyGround);
      uniforms.fogCol.value.copy(palette.fogColor);
      uniforms.sunDir.value.copy(sunDir);
      // Disk: warm white at golden hour, deeper toward dusk.
      uniforms.sunCol.value.copy(palette.sunColor).lerp(_white, 0.35)
        .multiplyScalar(Math.min(1, palette.sunIntensity / 2.2));
      uniforms.scatterCol.value.copy(scatterColor);
      uniforms.starAlpha.value = palette.starAlpha;
      uniforms.time.value += dt;
      mesh.position.copy(cameraPos);
    },
  };
}

const _white = new THREE.Color(1, 0.97, 0.9);
