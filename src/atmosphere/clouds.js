// Layered soft clouds: one InstancedMesh of camera-facing billboards with a
// procedural shader, lit by the palette's sun color. Wraps around the camera.
import * as THREE from 'three';
import { rngFor } from '../core/rng.js';
import { cloudVertex, cloudFragment } from './shaders/clouds.js';

/** Wrap v into [center - half, center + half). */
export function wrapAround(v, center, half) {
  const span = 2 * half;
  return center + ((((v - center + half) % span) + span) % span) - half;
}

const HALF = 1500; // m, half-size of the wrapping tile

export function createClouds({ count = 44 } = {}) {
  const rand = rngFor('atmosphere', 'clouds');
  const geo = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  geo.index = quad.index;
  geo.setAttribute('position', quad.getAttribute('position'));
  const base = new Float32Array(count * 3);
  const shape = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const streak = rand() < 0.3;
    // Keep a clear column right overhead; clouds sit around and ahead.
    let x, z;
    do { x = (rand() * 2 - 1) * HALF; z = (rand() * 2 - 1) * HALF; } while (Math.hypot(x, z) < 250);
    base[i * 3] = x;
    base[i * 3 + 1] = streak ? 260 + rand() * 220 : 150 + rand() * 220;
    base[i * 3 + 2] = z;
    const w = streak ? 420 + rand() * 380 : 170 + rand() * 230;
    shape[i * 3] = w;
    shape[i * 3 + 1] = streak ? w * (0.1 + rand() * 0.08) : w * (0.32 + rand() * 0.2);
    shape[i * 3 + 2] = rand() * 10;
  }
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 3));
  geo.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 3));
  geo.instanceCount = count;

  const uniforms = {
    uCam: { value: new THREE.Vector3() },
    uHalf: { value: HALF },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 0.2, -1).normalize() },
    uLit: { value: new THREE.Color() },
    uShade: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uScatter: { value: new THREE.Color() },
    uOpacity: { value: 0.9 },
  };
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereClouds',
    uniforms,
    vertexShader: cloudVertex,
    fragmentShader: cloudFragment,
    transparent: true,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'clouds';
  mesh.frustumCulled = false;
  mesh.renderOrder = -900;

  const tmp = new THREE.Color();
  return {
    mesh,
    uniforms,
    update(palette, sunDir, scatterColor, cameraPos, dt) {
      uniforms.uCam.value.copy(cameraPos);
      uniforms.uTime.value += dt;
      uniforms.uSunDir.value.copy(sunDir);
      // Lit side: sun color over the warm horizon; shade: sky top into fog.
      const sunK = Math.min(1.2, palette.sunIntensity / 2.4);
      uniforms.uLit.value.copy(palette.skyHorizon).multiplyScalar(0.55)
        .add(tmp.copy(palette.sunColor).multiplyScalar(0.75 * sunK));
      uniforms.uShade.value.copy(palette.skyTop).lerp(palette.fogColor, 0.45)
        .lerp(palette.hemiGround, 0.25);
      uniforms.uHorizon.value.copy(palette.fogColor).lerp(palette.skyHorizon, 0.4);
      uniforms.uScatter.value.copy(scatterColor);
      // Thin out a little at blue hour so the stars come through.
      uniforms.uOpacity.value = 0.92 - 0.3 * palette.starAlpha;
    },
  };
}
