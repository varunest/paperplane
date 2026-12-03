// Sun (directional, soft PCF shadows on a tight, texel-snapped frustum that
// follows the player) and a hemisphere sky/ground fill. Palette-driven.
import * as THREE from 'three';

const SHADOW_HALF = 90;      // m, half-size of the shadow frustum (texel ~9 cm at 2048)
const SHADOW_DIST = 260;     // m from focus back toward the sun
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
  sh.radius = 2.5;
  scene.add(hemi, sun, sun.target);

  const right = new THREE.Vector3();
  const up = new THREE.Vector3();
  const center = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);

  function setShadowSize(size) {
    if (sh.mapSize.x === size) return;
    sh.mapSize.set(size, size);
    if (sh.map) { sh.map.dispose(); sh.map = null; }
  }

  return {
    sun, hemi, setShadowSize,
    /** lightDir: unit vector toward the light. camera: for the lead direction. */
    update(palette, lightDir, focusPos, camera) {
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
      // Snap the centre to shadow-map texels in light space (no shimmer).
      right.crossVectors(Y, lightDir);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      up.crossVectors(lightDir, right).normalize();
      const texel = (2 * SHADOW_HALF) / sh.mapSize.x;
      const a = Math.round(center.dot(right) / texel) * texel;
      const b = Math.round(center.dot(up) / texel) * texel;
      const c = center.dot(lightDir);
      center.set(0, 0, 0).addScaledVector(right, a).addScaledVector(up, b).addScaledVector(lightDir, c);

      sun.target.position.copy(center);
      sun.position.copy(center).addScaledVector(lightDir, SHADOW_DIST);
      sun.target.updateMatrixWorld();
    },
  };
}
