import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createFlight } from '../../src/flight/index.js';

const wallWorld = () => ({
  getWindSources: () => [],
  groundHeight: () => 0,
  surfaceAt: () => 'balcony',
  collide: (pos, r) => (pos.z - r < -30 ? { kind: 'solid', normal: new THREE.Vector3(0, 0, 1), point: new THREE.Vector3(pos.x, pos.y, -30) } : null),
});

function setup(world) {
  const log = [];
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  const flight = createFlight(new THREE.Scene(), camera, world, { emit: (n, p) => log.push([n, p]) });
  return { flight, log, camera };
}

describe('flight integration (Task 9)', () => {
  it('run:end carries the collision normal for a wall hit', () => {
    const { flight, log } = setup(wallWorld());
    flight.start({ position: new THREE.Vector3(0, 20, 0), velocity: new THREE.Vector3(0, 0, -11), s: 0 });
    for (let i = 0; i < 300; i++) flight.update(1 / 60, null, { pitch: 0, yaw: 0 });
    const end = log.find(([n]) => n === 'run:end')[1];
    expect(end.reason).toBe('wall');
    expect(end.normal.z).toBeCloseTo(1, 5);
  });

  it('idle() ticks the wind visuals without moving the plane or the camera', () => {
    const { flight, camera } = setup(wallWorld());
    flight.start({ position: new THREE.Vector3(0, 20, 0), velocity: new THREE.Vector3(0, 0, -11), s: 0 });
    flight.setCameraMode('free');
    camera.position.set(1, 2, 3);
    const p = flight.plane.position.clone();
    for (let i = 0; i < 30; i++) flight.idle(1 / 60, null);
    expect(flight.plane.position.equals(p)).toBe(true);
    expect(camera.position.toArray()).toEqual([1, 2, 3]);
  });
});
