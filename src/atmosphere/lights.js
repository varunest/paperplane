// Sun (directional, soft PCF shadows on a tight, texel-snapped frustum that
// follows the player), its far twin (a coarse shadow map of the whole
// neighbourhood, redrawn only now and then) and a hemisphere sky/ground fill.
// Palette-driven. The two maps are combined in shaders/shadow.js.
import * as THREE from 'three';

const SHADOW_HALF = 90;      // m, half-size of the shadow frustum (texel ~9 cm at 2048)
const SHADOW_DIST = 260;     // m from focus back toward the sun
const FAR_HALF = 340;        // m, the far map: ~33 cm texels at 2048
const FAR_DIST = 700;        // m
const FAR_STEP = 35;         // m of travel between redraws of the far map
const FAR_AGE = 5;           // s, and at least this often (tiles stream in)
const LEAD = 45;             // m the shadow box leads the player along the view

export function createLights(renderer, scene) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
  hemi.name = 'atmosphere-hemi';

  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.name = 'atmosphere-sun';
  sun.castShadow = true;
  const sh = sun.shadow;
  sh.mapSize.set(2048, 2048);
  sh.camera.left = -SHADOW_HALF; sh.camera.right = SHADOW_HALF;
  sh.camera.top = SHADOW_HALF; sh.camera.bottom = -SHADOW_HALF;
  sh.camera.near = 1; sh.camera.far = SHADOW_DIST + 200;
  sh.camera.updateProjectionMatrix();
  sh.bias = -0.0004;
  sh.normalBias = 0.04;
  sh.radius = 5.5; // the widest penumbra, in texels (~50 cm); contact shadows use ~1

  // The far twin. Black: it only owns a shadow map. Must follow `sun` in the scene.
  const far = new THREE.DirectionalLight(0x000000, 0);
  far.name = 'atmosphere-sun-far';
  far.castShadow = true;
  const fs = far.shadow;
  fs.mapSize.set(2048, 2048);
  fs.camera.left = -FAR_HALF; fs.camera.right = FAR_HALF;
  fs.camera.top = FAR_HALF; fs.camera.bottom = -FAR_HALF;
  fs.camera.near = 1; fs.camera.far = FAR_DIST + 600;
  fs.camera.updateProjectionMatrix();
  fs.bias = -0.0008;
  fs.normalBias = 0.3;
  fs.radius = 1.6;
  fs.autoUpdate = false;
  scene.add(hemi, sun, sun.target, far, far.target);
  const farAt = new THREE.Vector3(1e9, 0, 0);
  const farDir = new THREE.Vector3();
  let farAge = 0;

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const center = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const snapped = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);

  function setShadowSize(size) {
    for (const s of [sh, fs]) {
      if (s.mapSize.x === size) continue;
      s.mapSize.set(size, size);
      if (s.map) { s.map.dispose(); s.map = null; }
    }
    sh.needsUpdate = fs.needsUpdate = true;
  }

  // Centre a shadow box on `center`, snapped to its texels in light space (no
  // shimmer), and put the light `dist` back along the sun direction.
  function place(light, half, dist, lightDir) {
    const texel = (2 * half) / light.shadow.mapSize.x;
    const a = Math.round(center.dot(right) / texel) * texel;
    const b = Math.round(center.dot(up) / texel) * texel;
    const c = center.dot(lightDir);
    snapped.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(lightDir, c);
    light.target.position.copy(snapped);
    light.position.copy(snapped).addScaledVector(lightDir, dist);
    light.target.updateMatrixWorld();
  }

  return {
    sun, far, hemi, setShadowSize,
    /** lightDir: unit vector toward the light. camera: for the lead direction. */
    update(palette, lightDir, focusPos, camera, dt = 0) {
      hemi.color.copy(palette.hemiSky);
      hemi.groundColor.copy(palette.hemiGround);
      hemi.intensity = palette.hemiIntensity;
      sun.color.copy(palette.sunColor);
      sun.intensity = palette.sunIntensity;

      // Lead the box a little along the horizontal view direction.
      center.copy(focusPos);
      if (camera) {
        camera.getWorldDirection(fwd);
        fwd.y = 0;
        if (fwd.lengthSq() > 1e-6) center.addScaledVector(fwd.normalize(), LEAD);
      }
      right.crossVectors(Y, lightDir);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      up.crossVectors(lightDir, right).normalize();

      // The far map holds still between redraws; on the frame it is redrawn the
      // near map keeps last frame's picture, so the cost never doubles up.
      farAge += dt;
      const jump = farAt.distanceToSquared(center);
      if (jump > FAR_STEP * FAR_STEP || farAge > FAR_AGE || farDir.dot(lightDir) < 0.99995) {
        const first = jump > 200 * 200; // a new place: both now
        place(far, FAR_HALF, FAR_DIST, lightDir);
        fs.needsUpdate = true;
        farAt.copy(center); farDir.copy(lightDir); farAge = 0;
        sh.autoUpdate = first;
        if (!first) return;
      } else sh.autoUpdate = true;
      place(sun, SHADOW_HALF, SHADOW_DIST, lightDir);
    },
  };
}
