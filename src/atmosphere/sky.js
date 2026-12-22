// Sky dome and the sun direction helpers.
import { CITY } from '../cities/index.js';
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
/** Camera layer of the large things that hide the sky (the facades, world/materials.js). */
export const OCCLUDERS = 1;

// The young moon stands above and to the right of where the sun went down.
const MOON = new THREE.Vector3(Math.sin(0.2) * Math.cos(0.235), Math.sin(0.235), -Math.cos(0.2) * Math.cos(0.235));

/** cloudUniforms: from createClouds(); the dome draws the clouds. */
export function createSky(cloudUniforms = {}) {
  const uniforms = {
    ...cloudUniforms,
    skyAnti: { value: new THREE.Color() },
    fogAwayCol: { value: new THREE.Color() },
    beltCol: { value: new THREE.Color() },
    moon: { value: new THREE.Vector4(MOON.x, MOON.y, MOON.z, 0) },
    cityLights: { value: new THREE.Color(0, 0, 0) },
    skyTop: { value: new THREE.Color() },
    skyHorizon: { value: new THREE.Color() },
    skyGround: { value: new THREE.Color() },
    fogCol: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 0.2, -1).normalize() },
    sunCol: { value: new THREE.Color() },
    scatterCol: { value: new THREE.Color() },
    sunSize: { value: 0.0125 },
    starAlpha: { value: 0 },
    time: { value: 0 },
    herDir: { value: new THREE.Vector3(0, 0.015, -1) },
    herCol: { value: new THREE.Color(0, 0, 0) },
    cloudBuf: { value: null },
    cloudTexel: { value: new THREE.Vector2(1, 1) },
  };
  const material = new THREE.ShaderMaterial({
    name: 'AtmosphereSky',
    defines: { CLOUD_STEPS: 4, ...(CITY.hills ? { HILLS: CITY.hills.toFixed(3) } : {}) },
    uniforms,
    vertexShader: skyVertex,
    fragmentShader: skyFragment,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  // The clouds march in a pass of their own, at half the frame's size: they are soft, a
  // quarter of the pixels hold all there is to see of them, and the dome lays them over
  // the clear sky at full size (sun disk, stars and skyline stay sharp).
  // Buildings are drawn into its depth first: no clouds are computed behind them.
  const cloudMat = new THREE.ShaderMaterial({
    name: 'AtmosphereClouds', defines: { CLOUD_PASS: '', CLOUD_STEPS: 4, ...(CITY.hills ? { HILLS: CITY.hills.toFixed(3) } : {}) },
    uniforms, vertexShader: skyVertex, fragmentShader: skyFragment,
    side: THREE.BackSide, depthWrite: false, fog: false, toneMapped: false,
  });
  const occluder = new THREE.MeshBasicMaterial({ colorWrite: false, fog: false });
  const HOLE = 1000; // alpha of a texel with no sky in it
  const clearWas = new THREE.Color();
  const cloudRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  cloudRT.texture.name = 'clouds';
  uniforms.cloudBuf.value = cloudRT.texture;
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(SKY_RADIUS, 48, 32), material);
  mesh.name = 'sky';
  mesh.frustumCulled = false;
  // last of the opaque things, at the far plane: behind a street the sky (its clouds are
  // the longest shader of the frame) is only computed where it shows
  mesh.renderOrder = 1000;
  mesh.matrixAutoUpdate = true;
  const cloudDome = new THREE.Mesh(mesh.geometry, cloudMat);
  cloudDome.frustumCulled = false;
  const cloudScene = new THREE.Scene();
  cloudScene.add(cloudDome);

  return {
    mesh,
    uniforms,
    /** Cloud shading cost: 4 steps (full), 3, or 2 (no cirrus, one light tap). */
    setCloudSteps(n) {
      for (const m of [cloudMat, material]) {
        if (m.defines.CLOUD_STEPS === n) continue;
        m.defines.CLOUD_STEPS = n;
        m.needsUpdate = true;
      }
    },
    /** Before the frame (w x h pixels) is drawn: the clouds, as `camera` sees them past the OCCLUDERS of `scene`. */
    renderClouds(renderer, scene, camera, w, h) {
      cloudRT.setSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
      uniforms.cloudTexel.value.set(1 / w, 1 / h);
      cloudDome.position.copy(mesh.position);
      const target = renderer.getRenderTarget(), auto = renderer.autoClear;
      const layers = camera.layers.mask, background = scene.background, over = scene.overrideMaterial;
      const alpha = renderer.getClearAlpha();
      renderer.getClearColor(clearWas);
      renderer.autoClear = false;
      renderer.setRenderTarget(cloudRT);
      renderer.setClearColor(0x000000, HOLE);
      renderer.clear();
      camera.layers.set(OCCLUDERS);
      scene.background = null; scene.overrideMaterial = occluder;
      renderer.render(scene, camera); // no light is on that layer, so no shadow map is drawn
      camera.layers.mask = layers;
      scene.background = background; scene.overrideMaterial = over;
      uniforms.cloudBuf.value = null; // never read what is being written
      renderer.render(cloudScene, camera);
      uniforms.cloudBuf.value = cloudRT.texture;
      renderer.setRenderTarget(target);
      renderer.setClearColor(clearWas, alpha);
      renderer.autoClear = auto;
    },
    /** colors: { scatter: Color } is shared with the fog. */
    update(palette, sunDir, scatterColor, cameraPos, dt) {
      uniforms.skyTop.value.copy(palette.skyTop);
      uniforms.skyHorizon.value.copy(palette.skyHorizon);
      uniforms.skyGround.value.copy(palette.skyGround);
      uniforms.skyAnti.value.copy(palette.skyAnti);
      uniforms.fogCol.value.copy(palette.fogColor);
      uniforms.fogAwayCol.value.copy(palette.fogAway);
      uniforms.beltCol.value.copy(palette.belt).multiplyScalar(palette.beltIntensity);
      uniforms.moon.value.w = palette.moon;
      uniforms.cityLights.value.setRGB(1, 0.62, 0.3).multiplyScalar(0.5 * palette.windowGlow * palette.windowGlow);
      uniforms.sunDir.value.copy(sunDir);
      // Disk: warm white at golden hour, deeper toward dusk.
      uniforms.sunCol.value.copy(palette.sunColor).lerp(_white, 0.3)
        .multiplyScalar(Math.min(1, palette.sunIntensity / 3));
      uniforms.scatterCol.value.copy(scatterColor);
      uniforms.starAlpha.value = palette.starAlpha;
      uniforms.time.value += dt;
      mesh.position.copy(cameraPos);
    },
  };
}

const _white = new THREE.Color(1, 0.97, 0.9);
