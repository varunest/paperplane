// Crashes all over the real city: wherever the plane touches down, the letter must come
// to rest on something, never inside a building and never through a roof.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createWorld } from '../../src/world/index.js';
import { createFlight } from '../../src/flight/index.js';
import { createFall } from '../../src/story/fall.js';
import { pathPoint } from '../../src/core/path.js';
import { rngFor } from '../../src/core/rng.js';

describe('falls in the real city', () => {
  it('always end on a floor, outside the buildings', () => {
    const scene = new THREE.Scene(), world = createWorld(scene), rand = rngFor('fall-city', 1);
    let ended = null;
    const flight = createFlight(scene, new THREE.PerspectiveCamera(), world, { emit(n, p) { if (n === 'run:end') ended = p; } });
    const kinds = {}, bad = [], p = new THREE.Vector3(), q = new THREE.Quaternion();
    for (const s of [120, 260, 640, 980, 1420, 1800]) {
      const at = pathPoint(s, new THREE.Vector3());
      world.update(s, null, 1 / 60, at);
      for (let k = 0; k < 30; k++) {
        const a = rand() * Math.PI * 2;
        const pos = at.clone().add(new THREE.Vector3((rand() - 0.5) * 90, 0, (rand() - 0.5) * 90)).setY(4 + rand() * 40);
        if (world.collide(pos, 1.5) || world.floorAt(pos, 100) > pos.y) continue;
        ended = null;
        flight.start({ position: pos, velocity: new THREE.Vector3(Math.sin(a) * 11, -2 - rand() * 4, -Math.cos(a) * 11), s });
        for (let i = 0; i < 900 && !ended; i++) flight.update(1 / 60, null, { pitch: -0.3, yaw: 0 });
        if (!ended) continue;
        const fall = createFall(world, { ...ended, quaternion: flight.plane.quaternion });
        kinds[ended.reason] = (kinds[ended.reason] ?? 0) + 1;
        const lies = fall.rest.y - world.floorAt(fall.rest, 0.1);
        let inside = 0, jump = 0;
        const prev = fall.samples[0].p.clone();
        for (let t = 0; t < fall.duration; t += 1 / 60) {
          fall.sample(t, p, q);
          const h = world.collide(p, 0.01);
          if (h?.kind === 'solid') inside++;
          jump = Math.max(jump, p.distanceTo(prev) * 60);
          prev.copy(p);
        }
        if (lies > 0.2 || lies < 0 || inside > 6 || jump > ended.velocity.length() * 1.2 + 1 || fall.duration > 6.9) {
          bad.push(`${ended.reason} ${ended.surface} at ${ended.position.toArray().map((v) => v.toFixed(1))}: lies ${lies.toFixed(2)}, inside ${inside}, ${jump.toFixed(1)} m/s, ${fall.duration.toFixed(1)} s`);
        }
      }
    }
    expect(kinds.wall).toBeGreaterThan(10);
    expect(kinds.landing).toBeGreaterThan(5);
    expect(kinds.ground).toBeGreaterThan(10);
    expect(bad, `${JSON.stringify(kinds)}\n${bad.join('\n')}`).toEqual([]);
  });

  it('a landing that clips the rim of a roof tips in onto it, not down the alley', () => {
    const world = createWorld(new THREE.Scene());
    const position = new THREE.Vector3(28.733, 13.5336, -270.5917); // 6 cm outside the parapet
    world.update(250, null, 1 / 60, position);
    const hit = world.collide(position, 0.4);
    const velocity = new THREE.Vector3(12.25, -1.85, -0.73);
    const fall = createFall(world, { position, velocity, normal: hit.normal.clone() });
    expect(fall.rest.y).toBeGreaterThan(13);
    expect(world.surfaceAt(fall.rest)).toBe('roof');
    expect(fall.rest.z).toBeGreaterThan(-270.53 + 0.4); // in on the roof, not on the parapet
  });
});
