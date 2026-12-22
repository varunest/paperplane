// The robin's visit, as acting: down through the leaves on quick wings, brakes with tail and
// feet, lands, bobs, hops nearer and looks the letter over, one eye at a time.
// The perch is the origin of the bird's own space and he ends up facing +X.
import * as THREE from 'three';
import { wingbeat } from './bird.js';

const { sin, min, max, atan2, exp } = Math;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const mix = (a, b, k) => a + (b - a) * k;
const arc = (a, b, x) => { const u = clamp((x - a) / (b - a)); return 4 * u * (1 - u); };

const COME = 1.25, DOWN = 2.3;                                   // s: into sight, feet on the twig
const HOPS = [[2.78, 0.045], [3.02, 0.055]];                     // when, how far
const LOOK = [ // [time, yaw, pitch, roll]
  [0, 0, 0, 0], [2.44, 0.5, 0.1, 0.1], [2.68, 0, -0.2, 0], [3.26, 0.75, -0.22, -0.35], [3.66, -0.75, -0.24, 0.4], [4.06, 0.1, -0.35, 0],
  [4.4, 1.1, 0.12, 0.1], [4.9, 0.7, -0.2, -0.3], [5.5, -0.3, 0.05, 0],
];

/** from, ctrl: the way in (a quadratic arc to the origin), in the bird's space. Returns {step(t, dt)}. */
export function createRobinAct(bird, { from, ctrl }) {
  const P = bird.pose, beat = {}, vel = new THREE.Vector3();
  return {
    step(t, dt) {
      const u = clamp((t - COME) / (DOWN - COME)), e = 1 - (1 - u) * (1 - u) * (1 + 0.35 * u); // fast in, braking
      const k = (1 - e) * (1 - e), m = 2 * e * (1 - e);
      const brake = sstep(0.55, 0.9, u), air = 1 - sstep(DOWN - 0.03, DOWN + 0.09, t);
      bird.root.visible = t > COME;
      // the ground side: two hops, feet together, and the dip of a robin that has just landed
      let hop = 0, up = 0, load = 0;
      for (const [at, far] of HOPS) { hop += far * sstep(at, at + 0.13, t); up += 0.03 * arc(at, at + 0.13, t); load += arc(at - 0.09, at + 0.02, t) + arc(at + 0.12, at + 0.24, t); }
      P.from.set(hop, up, 0);
      const dip = arc(DOWN, DOWN + 0.22, t) + 0.7 * arc(3.42, 3.6, t) + 0.7 * arc(4.22, 4.4, t) + 0.6 * arc(5.2, 5.4, t); // he bobs as he thinks
      P.crouch = 0.022 * dip + 0.012 * load;
      P.neck = -0.004 + 0.01 * sstep(2.4, 2.5, t) * (1 - sstep(2.64, 2.72, t));
      let look = LOOK[0]; for (const l of LOOK) if (t >= l[0]) look = l;
      P.head.yaw = look[1] * (1 - air); P.head.pitch = look[2]; P.head.roll = look[3];
      P.pitch = -0.10 * dip; P.roll = 0; P.air = air; P.step = 0;
      P.tail = 0.05 + 0.30 * dip - 0.10 * load; P.fan = 0.1 * dip;
      P.flick = 0.55 * arc(DOWN + 0.12, DOWN + 0.26, t) + 0.45 * arc(3.42, 3.56, t) + 0.4 * arc(4.22, 4.36, t);
      P.jaw = 0.7 * (arc(3.90, 3.96, t) + arc(3.99, 4.05, t));                                       // tic, tic
      P.fold = 1; P.flap = 0; P.hand = 0; P.twist = 0; P.sweep = 0; P.tuck = 0;
      if (air > 0) {
        vel.copy(ctrl).sub(from).multiplyScalar(2 * (1 - e)).addScaledVector(ctrl, -2 * e);
        P.at.copy(from).multiplyScalar(k).addScaledVector(ctrl, m).add(bird.bodyRest);
        wingbeat((t - COME) * 11, mix(0.75, 1, brake), beat);
        const shut = sstep(DOWN - 0.02, DOWN + 0.12, t);
        P.fold = mix(beat.fold, 1, shut); P.flap = beat.flap * (1 - shut); P.hand = beat.hand; P.twist = beat.twist; P.sweep = beat.sweep;
        P.at.y += 0.008 * beat.bob;
        P.yaw = -atan2(vel.z, vel.x) * (1 - brake);
        P.pitch = mix(-0.25, 0.75, brake) * (1 - sstep(0.93, 1, u));                                 // nose down, then he stands on his tail
        P.roll = 0.35 * sin(u * 5) * (1 - brake);
        P.head.pitch = -0.5 * P.pitch;
        P.tuck = 1 - sstep(0.62, 0.92, u); P.fan = mix(0.15, 1, brake) * (1 - shut); P.tail = -0.35 * brake * (1 - shut);
      } else P.tail += 0.02 * sin(t * 3) * exp(-0.2 * t);
      bird.update(dt);
    },
  };
}
