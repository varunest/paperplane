import { describe, it, expect } from 'vitest';
import { Scene, PerspectiveCamera, Vector3 } from 'three';
import { createWorld } from '../../src/world/index.js';
import { createFlight } from '../../src/flight/index.js';
import { paletteAt } from '../../src/core/palette.js';
import { pathFrame } from '../../src/core/path.js';
import { HER_DISTANCE, APPROACH_START } from '../../src/core/config.js';
import { createApproachAssist, inHerLane } from '../../src/game/approach.js';

describe('final-approach assist (C1)', () => {
  it('is gated on her plaza lane', () => {
    expect(inHerLane(0)).toBe(true);
    expect(inHerLane(-30)).toBe(true);
    expect(inHerLane(114)).toBe(false);
    expect(inHerLane(NaN)).toBe(false);
    const calls = [];
    const a = createApproachAssist({ setAssistTarget: (t) => calls.push(t) }, new Vector3(1, 2, 3));
    a.begin({ lateral: 114 });
    expect(calls).toHaveLength(0);
    a.update({ lateral: 20 });
    a.update({ lateral: 10 });
    expect(calls).toHaveLength(1);
  });

  it('delivers from the guide street and from the parallel streets (lateral +-114 m, 12-30 m high), hands off', () => {
    const scene = new Scene();
    const world = createWorld(scene);
    let ended = null;
    const flight = createFlight(scene, new PerspectiveCamera(), world, { emit(n, p) { if (n === 'run:end') ended = p; } });
    const pal = paletteAt(0.9);
    const bag = world.herAnchor().bagPos;
    const out = [];
    for (const [dz, y] of [[0, 20], [-114, 20], [114, 20], [-114, 30], [114, 30], [114, 12], [-114, 12]]) {
      const s0 = APPROACH_START - 20;
      const f = pathFrame(s0);
      const pos = new Vector3(f.point.x, y, f.point.z).addScaledVector(f.right, dz);
      world.update(s0, pal, 1 / 60, pos);
      ended = null;
      flight.setAssistTarget(null);
      flight.start({ position: pos, velocity: f.tangent.clone().multiplyScalar(11), s: s0 });
      const assist = createApproachAssist(flight, bag);
      let approach = false, result = 'timeout';
      for (let t = 0; t < 40; t += 1 / 60) {
        const st = flight.update(1 / 60, pal, { pitch: 0, yaw: 0 });
        world.update(Math.max(0, st.s), pal, 1 / 60, st.position);
        if (ended || !st.alive) { result = `${ended?.reason ?? 'dead'} at s ${st.s.toFixed(0)}`; break; }
        if (!approach && st.s >= APPROACH_START) { approach = true; assist.begin(st); } else if (approach) assist.update(st);
        if (approach && (st.position.distanceTo(bag) < 4 || st.s >= HER_DISTANCE)) { result = 'delivered'; break; }
      }
      out.push(`${dz}/${y}: ${result}`);
    }
    expect(out).toEqual(out.map((r) => r.replace(/: .*/, ': delivered')));
  }, 60000);
});
