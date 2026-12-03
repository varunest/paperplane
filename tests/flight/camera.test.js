import { describe, it, expect } from 'vitest';
import { fovForSpeed, FOV_MIN, FOV_MAX } from '../../src/flight/chaseCamera.js';

describe('fovForSpeed', () => {
  it('is 60 at cruise, widens toward 68 with speed, and is monotonic', () => {
    expect(FOV_MIN).toBe(60);
    expect(FOV_MAX).toBe(68);
    expect(fovForSpeed(11)).toBeLessThan(61);
    expect(fovForSpeed(5)).toBe(60);
    expect(fovForSpeed(22)).toBeCloseTo(68);
    expect(fovForSpeed(15)).toBeGreaterThan(fovForSpeed(13));
  });
});

describe('chase camera float', () => {
  it('strong lift floats the camera up a touch, gently', async () => {
    const THREE = await import('three');
    const { createChaseCamera } = await import('../../src/flight/chaseCamera.js');
    const run = (float) => {
      const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
      cam.position.set(0, 21.75, 5.3);
      cam.lookAt(0, 20, -5);
      const chase = createChaseCamera(cam);
      const st = { position: new THREE.Vector3(0, 20, 0), velocity: new THREE.Vector3(0, 0, -11), speed: 11, bank: 0, float };
      chase.seed(st.position);
      for (let i = 0; i < 60 * 5; i++) chase.update(1 / 60, st, null);
      return cam.position.y - st.position.y;
    };
    const calm = run(0), lifted = run(1);
    expect(lifted).toBeGreaterThan(calm + 0.2);
    expect(lifted).toBeLessThan(calm + 0.8);
  });
});
