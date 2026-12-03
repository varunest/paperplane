// Her glow (spec: "a faint warm glow on the horizon where she is").
// A soft, warm, additive light dome on the horizon in the direction of her
// plaza, drawn by the sky dome and the scene fog (no extra draw call). The
// palette sets its color and strength: barely there at golden hour, beside the
// sun, and a gentle beacon by blue hour. It fades out once she is close, and
// is switched off (eased) after delivery and while "keep flying".
import * as THREE from 'three';

export const HER_GLOW_NEAR = 150;  // m: fully gone this close to her
export const HER_GLOW_FAR = 320;   // m: full strength beyond this
export const HER_GLOW_ELEVATION = 0.015; // sine of the glow centre's elevation: on the horizon
const FADE_TAU = 1.2;              // s, on/off easing

/** Strength of the glow (before easing) for a palette and a horizontal distance to her. */
export function herGlowStrength(palette, distance) {
  const base = Math.max(0, palette?.herGlowIntensity ?? 0);
  if (!Number.isFinite(distance)) return 0;
  return base * THREE.MathUtils.smoothstep(distance, HER_GLOW_NEAR, HER_GLOW_FAR);
}

export function createHerGlow() {
  let target = null;   // Vector3 or null (off)
  let on = 0;          // eased 0..1
  let strength = 0;    // last computed, for debugging/tests
  let near = 1;        // distance fade at the last known target (kept while fading out)
  return {
    /** Where she is (a Vector3, copied), or null to fade the glow out. */
    setTarget(pos) {
      target = pos ? pos.clone() : null;
    },
    /** Snap the on/off easing (e.g. on the first frame). */
    snap() { on = target ? 1 : 0; },
    get strength() { return strength; },
    /**
     * Writes the shader direction (xz: unit horizontal toward her, y: glow
     * elevation) into outDir and the pre-scaled color into outCol.
     */
    update(palette, camPos, dt, outDir, outCol) {
      const goal = target ? 1 : 0;
      on += (goal - on) * (1 - Math.exp(-Math.max(0, dt || 0) / FADE_TAU));
      if (Math.abs(goal - on) < 1e-3) on = goal; // settle: exactly off (zero color skips the shader term)
      let dist = Infinity;
      if (target) {
        const dx = target.x - camPos.x, dz = target.z - camPos.z;
        dist = Math.hypot(dx, dz);
        if (dist > 1e-3) outDir.set(dx / dist, HER_GLOW_ELEVATION, dz / dist);
      }
      if (target) near = THREE.MathUtils.smoothstep(dist, HER_GLOW_NEAR, HER_GLOW_FAR);
      // with no target it keeps fading out in the last known direction
      strength = Math.max(0, palette?.herGlowIntensity ?? 0) * near * on;
      if (strength < 1e-4) strength = 0;
      outCol.copy(palette?.herGlow ?? BLACK).multiplyScalar(strength);
      return strength;
    },
  };
}

const BLACK = new THREE.Color(0, 0, 0);
