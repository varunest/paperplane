// Image-based light: the palette's sky (no sun disk; the DirectionalLight owns
// the sun) is baked into a small PMREM cube that lights every standard material
// and shows up in glass, water, metal and wet stone. The bake is refreshed only
// when the palette has moved on by a step, or on a jump.
import * as THREE from 'three';
import { skyVertex, skyFragment } from './shaders/sky.js';

const STEP = 0.02; // palette progress between bakes (40 m of flight)

export function createEnvironment(renderer, scene, skyUniforms) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereEnv',
    defines: { ENV_BAKE: '' },
    uniforms: skyUniforms, // the live sky's own values
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    toneMapped: false,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 24), material);
  dome.frustumCulled = false;
  envScene.add(dome);

  let target = null;
  let bakedAt = -1;

  return {
    get texture() { return target?.texture ?? null; },
    /** Call after the sky's uniforms are up to date. */
    update(palette) {
      const p = palette.progress ?? 0;
      scene.environmentIntensity = palette.envIntensity ?? 1;
      if (target && Math.abs(p - bakedAt) < STEP) return false;
      const next = pmrem.fromScene(envScene, 0, 0.1, 100);
      scene.environment = next.texture;
      target?.dispose();
      target = next;
      bakedAt = p;
      return true;
    },
  };
}
