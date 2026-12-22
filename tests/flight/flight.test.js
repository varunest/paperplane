import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createFlight } from '../../src/flight/index.js';

function bus() {
  const log = [];
  return { log, emit: (name, p) => log.push([name, p]) };
}

// A wall occupying x > wallX (solid), optional soft blob, flat ground at 0.
function fakeWorld({ wallX = Infinity, soft = null, sources = [] } = {}) {
  return {
    getWindSources: () => sources,
    groundHeight: () => 0,
    surfaceAt: () => 'street',
    collide(pos, r) {
      if (pos.x + r > wallX) return { kind: 'solid', normal: new THREE.Vector3(-1, 0, 0), point: new THREE.Vector3(wallX, pos.y, pos.z) };
      if (soft && pos.distanceTo(soft.center) < soft.radius + r) {
        return { kind: 'soft', normal: pos.clone().sub(soft.center).normalize(), point: soft.center.clone() };
      }
      return null;
    },
  };
}

function setup(world, velocity, position = new THREE.Vector3(0, 20, 0)) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 1000);
  const events = bus();
  const flight = createFlight(scene, camera, world, events);
  flight.start({ position, velocity, s: 0 });
  return { flight, events, camera, scene };
}

const fly = (flight, seconds, input = { pitch: 0, yaw: 0 }) => {
  let st;
  for (let i = 0; i < Math.round(seconds * 60); i++) st = flight.update(1 / 60, null, input);
  return st;
};

describe('flight contacts', () => {
  it('a head-on solid hit ends the run with reason wall', () => {
    // flying straight at +X (path heads -Z, so yaw clamp would turn it; use a wall across -Z instead)
    const world = fakeWorld();
    world.collide = (pos, r) => (pos.z - r < -30 ? { kind: 'solid', normal: new THREE.Vector3(0, 0, 1), point: new THREE.Vector3(pos.x, pos.y, -30) } : null);
    const { flight, events } = setup(world, new THREE.Vector3(0, 0, -11));
    const st = fly(flight, 5);
    expect(st.alive).toBe(false);
    const end = events.log.find(([n]) => n === 'run:end');
    expect(end[1].reason).toBe('wall');
    expect(end[1].surface).toBe('street');
  });

  it('a glancing solid touch deflects and slows, and the run continues', () => {
    // wall to the right at x = 3; plane drifts right at a shallow angle
    const world = fakeWorld({ wallX: 3 });
    const { flight, events } = setup(world, new THREE.Vector3(2, 0, -11));
    const st = fly(flight, 3, { pitch: 0, yaw: 1 });
    expect(st.alive).toBe(true);
    expect(events.log.some(([n, p]) => n === 'run:contact' && p.severity === 'hard')).toBe(true);
    expect(st.position.x).toBeLessThan(3);
  });

  it('a soft hit slows the plane by 30 % and emits run:contact soft', () => {
    const soft = { center: new THREE.Vector3(0, 20, -15), radius: 1.5 };
    const { flight, events } = setup(fakeWorld({ soft }), new THREE.Vector3(0, 0, -11), new THREE.Vector3(0.6, 20, 0));
    let before = null, after = null;
    for (let i = 0; i < 180 && !after; i++) {
      const st = flight.update(1 / 60, null, { pitch: 0, yaw: 0 });
      const hit = events.log.find(([n]) => n === 'run:contact');
      if (!hit) before = st;
      else after = { st, hit };
    }
    expect(after).not.toBeNull();
    expect(after.hit[1].severity).toBe('soft');
    expect(after.st.alive).toBe(true);
    expect(after.hit[1].speed / before.speed).toBeLessThan(0.8);
  });

  it('touching the ground ends the run with reason ground', () => {
    const { flight, events } = setup(fakeWorld(), new THREE.Vector3(0, -3, -11), new THREE.Vector3(0, 3, 0));
    const st = fly(flight, 4);
    expect(st.alive).toBe(false);
    expect(events.log.find(([n]) => n === 'run:end')[1].reason).toBe('ground');
    expect(st.position.y).toBeGreaterThanOrEqual(0);
  });

  it('a large dt does not tunnel through a wall (Review Focus 1)', () => {
    const world = fakeWorld();
    world.collide = (pos, r) => (pos.z - r < -6 && pos.z + r > -7 ? { kind: 'solid', normal: new THREE.Vector3(0, 0, 1), point: new THREE.Vector3(pos.x, pos.y, -6) } : null);
    const { flight } = setup(world, new THREE.Vector3(0, 0, -11));
    let st;
    for (let i = 0; i < 10; i++) st = flight.update(1.0, null, { pitch: 0, yaw: 0 }); // huge frame gaps
    expect(st.alive).toBe(false);
    expect(st.position.z).toBeGreaterThan(-7);
  });

  it('an infinite or NaN dt neither hangs nor explodes (substeps are capped)', () => {
    const { flight } = setup(fakeWorld(), new THREE.Vector3(0, 0, -11));
    const t0 = performance.now();
    const a = flight.update(Infinity, null, { pitch: 0, yaw: 0 });
    const b = flight.update(NaN, null, { pitch: 0, yaw: 0 });
    expect(performance.now() - t0).toBeLessThan(500);
    expect(a.position.z).toBeGreaterThan(-3); // at most 8/60 s simulated
    expect(Number.isFinite(b.position.x + b.position.y + b.position.z)).toBe(true);
  });

  it('touching down on a roof (upward normal) ends the run as a landing with the world surface (I1)', () => {
    // a flat roof top at y = 18 under the whole area
    const world = fakeWorld();
    world.surfaceAt = (pos) => (pos.y > 10 ? 'roof' : 'street');
    world.collide = (pos, r) => (pos.y - r < 18 ? { kind: 'solid', normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3(pos.x, 18, pos.z) } : null);
    const { flight, events } = setup(world, new THREE.Vector3(0, 0, -11), new THREE.Vector3(0, 21, 0));
    const st = fly(flight, 6, { pitch: -1, yaw: 0 }); // shallowest physics dive is < 0.6 dot: used to skip
    expect(st.alive).toBe(false);
    const end = events.log.find(([n]) => n === 'run:end')[1];
    expect(end.reason).toBe('landing');
    expect(end.surface).toBe('roof');
    expect(events.log.some(([n]) => n === 'run:contact')).toBe(false);
  });

  it('a side graze on a wall stays a graze (normal mostly horizontal)', () => {
    const world = fakeWorld({ wallX: 3 });
    const { flight, events } = setup(world, new THREE.Vector3(2, 0, -11));
    fly(flight, 2, { pitch: 0, yaw: 1 });
    expect(events.log.some(([n]) => n === 'run:end')).toBe(false);
  });

  it('a head-on soft hit (wire across the way) slows once and does not re-hit every frame', () => {
    // a horizontal wire (soft) across the path at z = -15, y = 20
    const world = fakeWorld();
    world.collide = (pos, r) => {
      const dy = pos.y - 20, dz = pos.z + 15;
      const d = Math.hypot(dy, dz);
      return d < 1.5 + r ? { kind: 'soft', normal: new THREE.Vector3(0, dy, dz).normalize(), point: new THREE.Vector3(pos.x, 20, -15) } : null;
    };
    const { flight, events } = setup(world, new THREE.Vector3(0, 0, -11), new THREE.Vector3(0, 21, 0));
    let prevHeading = null, maxJump = 0, st;
    for (let i = 0; i < 180; i++) {
      st = flight.update(1 / 60, null, { pitch: 0, yaw: 0 });
      const h = Math.atan2(st.velocity.x, -st.velocity.z);
      if (prevHeading !== null) maxJump = Math.max(maxJump, Math.abs(Math.atan2(Math.sin(h - prevHeading), Math.cos(h - prevHeading))));
      prevHeading = h;
    }
    const contacts = events.log.filter(([n]) => n === 'run:contact');
    expect(contacts.length).toBe(1);
    expect(contacts[0][1].severity).toBe('soft');
    expect(st.alive).toBe(true);
    expect(st.position.z).toBeLessThan(-20); // got past the wire
    expect(maxJump).toBeLessThan(0.3);       // no heading snap
    expect(st.speed).toBeGreaterThan(6);
  });

  it('start() nudges a blocked pose clear instead of ending the run at once', () => {
    const world = fakeWorld();
    world.collide = (pos, r) => (pos.y - r < 30 && Math.abs(pos.z) < 3 ? { kind: 'solid', normal: new THREE.Vector3(0, 0, 1), point: pos.clone() } : null);
    const { flight, events } = setup(world, new THREE.Vector3(0, 0, -11), new THREE.Vector3(0, 28, 0));
    const st = flight.update(1 / 60, null, { pitch: 0, yaw: 0 });
    expect(st.alive).toBe(true);
    expect(events.log.some(([n]) => n === 'run:end')).toBe(false);
  });

  it('assist converges on a nearby target without orbiting (M6)', () => {
    const { flight } = setup(fakeWorld(), new THREE.Vector3(0, 0, -11), new THREE.Vector3(0, 20, 0));
    // target beside and slightly ahead: tighter than the old 1.2 rad/s turn radius
    const bag = new THREE.Vector3(6, 18, -4);
    flight.setAssistTarget(bag);
    let minD = Infinity;
    for (let i = 0; i < 60 * 4; i++) {
      const st = flight.update(1 / 60, null, { pitch: 0, yaw: 0 });
      minD = Math.min(minD, st.position.distanceTo(bag));
      if (minD < 1) break;
    }
    expect(minD).toBeLessThan(1);
  });

  it('emits wind:enter and reports inWind inside an updraft', () => {
    const sources = [{ type: 'updraft', center: new THREE.Vector3(0, 0, -20), radius: 30, top: 80, strength: 1 }];
    const { flight, events } = setup(fakeWorld({ sources }), new THREE.Vector3(0, 0, -11));
    const st = fly(flight, 2);
    expect(st.inWind).toBe('updraft');
    expect(events.log.some(([n, p]) => n === 'wind:enter' && p.type === 'updraft')).toBe(true);
    expect(st.velocity.y).toBeGreaterThan(0.5);
  });

  it('reports windSide in a crosswind (+ pushing the plane to its right) and passes side on wind:enter', () => {
    // flying -Z, the plane's right is +X; the crosswind blows toward +X
    const sources = [{ type: 'cross', center: new THREE.Vector3(0, 20, -25), halfSize: new THREE.Vector3(30, 10, 30), dir: new THREE.Vector3(1, 0, 0), strength: 1 }];
    const { flight, events } = setup(fakeWorld({ sources }), new THREE.Vector3(0, 0, -11));
    const st = fly(flight, 1.5);
    expect(st.inWind).toBe('cross');
    expect(st.windSide).toBeGreaterThan(0.2);
    expect(st.windSide).toBeLessThanOrEqual(1);
    expect(events.log.some(([n, p]) => n === 'wind:enter' && p.type === 'cross' && p.side === 1)).toBe(true);
    // and none in still air
    const calm = setup(fakeWorld(), new THREE.Vector3(0, 0, -11));
    expect(fly(calm.flight, 1).windSide).toBe(0);
  });
});

describe('camera modes', () => {
  it("'free' never touches the camera; 'chase' follows behind the plane", () => {
    const { flight, camera } = setup(fakeWorld(), new THREE.Vector3(0, 0, -11));
    flight.setCameraMode('free');
    camera.position.set(1, 2, 3);
    camera.fov = 45;
    const q = camera.quaternion.clone();
    fly(flight, 1);
    expect(camera.position.toArray()).toEqual([1, 2, 3]);
    expect(camera.fov).toBe(45);
    expect(camera.quaternion.equals(q)).toBe(true);

    flight.setCameraMode('chase');
    const st = fly(flight, 4);
    const d = camera.position.distanceTo(st.position);
    expect(d).toBeGreaterThan(4);
    expect(d).toBeLessThan(9);
    expect(camera.position.z).toBeGreaterThan(st.position.z); // behind (plane flies -Z)
  });
});

describe('airflow streak (C1)', () => {
  it('is a scene sibling: the plane group bounding box is unchanged by it', async () => {
    const { createPlaneMesh } = await import('../../src/flight/planeMesh.js');
    const sources = [{ type: 'stream', points: [new THREE.Vector3(0, 20, 10), new THREE.Vector3(0, 20, -200)], radius: 10, strength: 1 }];
    const { flight, scene } = setup(fakeWorld({ sources }), new THREE.Vector3(0, 0, -11));
    fly(flight, 2); // in the stream: the streak is showing
    const streak = scene.getObjectByName('plane-airflow');
    expect(streak.visible).toBe(true);
    let inside = false;
    flight.plane.traverse((o) => { if (o === streak) inside = true; });
    expect(inside).toBe(false);
    expect(streak.parent).toBe(scene);
    // the plane group's box equals a bare plane's box at the same pose
    const bare = createPlaneMesh().group;
    bare.position.copy(flight.plane.position);
    bare.quaternion.copy(flight.plane.quaternion);
    bare.updateMatrixWorld(true);
    flight.plane.updateMatrixWorld(true);
    const a = new THREE.Box3().setFromObject(flight.plane), b = new THREE.Box3().setFromObject(bare);
    const la = a.getSize(new THREE.Vector3()).length(), lb = b.getSize(new THREE.Vector3()).length();
    expect(Math.abs(la - lb)).toBeLessThan(0.15 * lb); // same object size (paper flutter aside)
    expect(la).toBeLessThan(3); // with the streak as a child it was ~4 (3.66 m long)
    // it follows the plane, and hides in 'free' camera mode
    expect(streak.position.distanceTo(flight.plane.position)).toBeLessThan(1e-6);
    flight.setCameraMode('free');
    expect(streak.visible).toBe(false);
  });
});

describe('wall cushion (air off the facades)', () => {
  const approach = (deg, input = { pitch: 0, yaw: 0 }, wallX = 8) => {
    const a = (deg * Math.PI) / 180;
    const world = fakeWorld({ wallX });
    const { flight, events } = setup(world, new THREE.Vector3(Math.sin(a) * 11, 0, -Math.cos(a) * 11));
    const st = fly(flight, 4, input);
    return { st, events };
  };

  it('a shallow approach (30°) hands-off slides along the wall without touching it', () => {
    const { st, events } = approach(30);
    expect(st.alive).toBe(true);
    expect(events.log.some(([n]) => n === 'run:contact' || n === 'run:end')).toBe(false);
    expect(st.position.x).toBeLessThan(8);
    expect(st.velocity.x).toBeLessThan(2); // turned along it (was 5.5 m/s toward it)
  });

  it('a moderate approach (40°) also eases along', () => {
    const { st, events } = approach(40);
    expect(st.alive).toBe(true);
    expect(events.log.some(([n]) => n === 'run:end')).toBe(false);
  });

  it('head-on (70°) still ends the run at the wall', () => {
    const { st, events } = approach(70);
    expect(st.alive).toBe(false);
    expect(events.log.find(([n]) => n === 'run:end')[1].reason).toBe('wall');
  });

  it('a soft skin in front of the wall (balconies) does not hide the wall from it', () => {
    const world = fakeWorld({ wallX: 8 });
    const solid = world.collide;
    world.collide = (pos, r) => solid(pos, r) ?? (pos.x + r > 6.8 ? { kind: 'soft', normal: new THREE.Vector3(-1, 0, 0), point: pos.clone() } : null);
    const a = (35 * Math.PI) / 180;
    const { flight, events } = setup(world, new THREE.Vector3(Math.sin(a) * 11, 0, -Math.cos(a) * 11));
    const st = fly(flight, 4);
    expect(st.alive).toBe(true);
    expect(events.log.some(([n]) => n === 'run:end')).toBe(false);
  });

  it('a firm hand can still steer into the wall (the cushion is weaker than full yaw)', () => {
    const { events } = approach(15, { pitch: 0, yaw: 1 }, 5);
    expect(events.log.some(([n]) => n === 'run:contact' || n === 'run:end')).toBe(true);
  });
});

describe('a glancing touch, as drawn', () => {
  it('turns the plane along the wall over a few frames, never in one', () => {
    const { flight, events } = setup(fakeWorld({ wallX: 3 }), new THREE.Vector3(5, 0, -10));
    const q = flight.plane.quaternion.clone(), p = flight.plane.position.clone();
    let worstTurn = 0, worstMove = 0;
    for (let i = 0; i < 120; i++) {
      flight.update(1 / 60, null, { pitch: 0, yaw: 0.6 });
      if (i) { worstTurn = Math.max(worstTurn, q.angleTo(flight.plane.quaternion)); worstMove = Math.max(worstMove, p.distanceTo(flight.plane.position)); }
      q.copy(flight.plane.quaternion); p.copy(flight.plane.position);
    }
    expect(events.log.some(([n]) => n === 'run:contact')).toBe(true);
    expect(worstTurn).toBeLessThan(0.12);
    expect(worstMove).toBeLessThan(0.4);
  });
});
