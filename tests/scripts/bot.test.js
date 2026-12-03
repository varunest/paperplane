import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import {
  visibleWinds, chooseTarget, lineBlocked, lineClear, desiredInput, cruiseAim, towardHer,
  streamNearest, downdraftDodge, thermalDone, botRand, gauss, SIGHT, headingOf,
} from '../../scripts/bot.js';
import { projectToPath } from '../../src/core/path.js';
import { PX } from '../../src/world/grid.js';

const v = (x, y, z) => new Vector3(x, y, z);
const thermal = (x, z, { base = 0, radius = 9, top = 45, strength = 2 } = {}) => ({ type: 'thermal', center: v(x, base, z), radius, top, strength });
const flightAt = (x, y, z, vx = 0, vz = -11) => {
  const position = v(x, y, z);
  const pr = projectToPath(position);
  return { s: pr.s, lateral: pr.lateral, position, speed: Math.hypot(vx, vz), velocity: v(vx, 0, vz), inWind: null };
};
const openWorld = { collide: () => null, groundHeight: () => 0 };

describe('grid bot: honest perception', () => {
  it('sees wind within SIGHT and not behind it (a stream stays visible while it lies ahead)', () => {
    const st = flightAt(0, 25, -100);
    const near = thermal(0, -160), far = thermal(0, -100 - SIGHT - 40), behind = thermal(0, -40);
    const stream = { type: 'stream', points: [v(0, 15, -80), v(0, 15, -200)], radius: 8, strength: 1 };
    const passed = { type: 'stream', points: [v(0, 15, 0), v(0, 15, -95)], radius: 8, strength: 1 };
    const seen = visibleWinds([near, far, behind, stream, passed, null, { type: 'bogus' }], st);
    expect(seen).toContain(near);
    expect(seen).toContain(stream);
    expect(seen).not.toContain(far);
    expect(seen).not.toContain(behind);
    expect(seen).not.toContain(passed);
  });

  it('a novice sees less (shorter sight)', () => {
    const st = flightAt(0, 25, -100);
    const w = thermal(0, -190);
    expect(visibleWinds([w], st)).toContain(w);
    expect(visibleWinds([w], st, 60)).not.toContain(w);
  });

  it('knows which way she is: the guide direction ahead, as a street axis', () => {
    expect(towardHer(100)).toEqual({ x: 0, z: -1 });
    expect(towardHer(520)).toEqual({ x: 1, z: 0 }); // past the first (right) corner, streets run +X
  });

  it('finds the nearest point and the air direction on a stream polyline round a corner', () => {
    const w = { type: 'stream', points: [v(0, 12, 0), v(0, 12, -100), v(40, 12, -100)], radius: 8 };
    const a = streamNearest(w, v(3, 20, -50));
    expect(a.dist).toBeCloseTo(3, 5);
    expect(a.tz).toBeCloseTo(-1, 5);
    const b = streamNearest(w, v(20, 20, -103));
    expect(b.tx).toBeCloseTo(1, 5);
    expect(b.total).toBeCloseTo(140, 5);
  });
});

describe('grid bot: choices', () => {
  it('chooses a reachable thermal ahead, not one it cannot reach or one behind a wall', () => {
    const st = flightAt(0, 24, -100);
    const ok = thermal(2, -150), low = thermal(0, -200, { base: 26 }), spent = thermal(0, -130, { top: 26 });
    expect(chooseTarget([low, spent, ok], st, openWorld).w).toBe(ok);
    // a wall between: not a target
    const wall = { groundHeight: () => 0, collide: (p) => (p.z < -120 && p.z > -125 ? { kind: 'solid' } : null) };
    expect(chooseTarget([ok], st, wall)).toBe(null);
  });

  it('hops onto a rooftop thermal only with height to spare, and only if it hops roofs at all', () => {
    const roof = thermal(0, -150, { base: 18, top: 44 });
    expect(chooseTarget([roof], flightAt(0, 30, -100), openWorld)?.w).toBe(roof);
    expect(chooseTarget([roof], flightAt(0, 30, -100), openWorld, { roofs: false })).toBe(null);
    expect(chooseTarget([roof], flightAt(0, 19, -100), openWorld)).toBe(null);
  });

  it('never targets a column it has already flown through, and lets go once past it', () => {
    const w = thermal(0, -150);
    const st = flightAt(0, 24, -100);
    expect(chooseTarget([w], st, openWorld, { used: new Set([w]) })).toBe(null);
    const t = chooseTarget([w], st, openWorld);
    expect(thermalDone(t, st)).toBe(false);
    expect(thermalDone(t, flightAt(0, 26, -152))).toBe(true);
  });

  it('joins a stream that carries it toward her near its height, not one blowing the other way', () => {
    const st = flightAt(0, 16, -100);
    const along = { type: 'stream', points: [v(0, 14, -90), v(0, 14, -220)], radius: 8, strength: 1 };
    const against = { type: 'stream', points: [v(0, 14, -220), v(0, 14, -90)], radius: 8, strength: 1 };
    expect(chooseTarget([against], st, openWorld)).toBe(null);
    const t = chooseTarget([along, against], st, openWorld);
    expect(t.kind).toBe('stream');
    expect(t.w).toBe(along);
  });

  it('steers round a visible downdraft on its line', () => {
    const dd = { type: 'downdraft', center: v(2, 0, -140), radius: 7, top: 30, strength: 0.6 };
    const nudge = downdraftDodge([dd], v(0, 20, -100), 0);
    expect(Math.abs(nudge)).toBeGreaterThan(5);
    expect(nudge).toBeLessThan(0); // it lies to the right: go left
    expect(downdraftDodge([dd], v(0, 20, -100), Math.PI / 2)).toBe(0); // not on this line
  });
});

describe('grid bot: streets and steering', () => {
  it('cruises down the street centreline toward her', () => {
    const a = cruiseAim(flightAt(4, 20, -150));
    expect(a.x).toBe(0);
    expect(a.z).toBeLessThan(-150);
  });

  it('turns into the cross street at a guide corner (at the intersection, not through a block)', () => {
    // flying -Z down x=0 toward the first corner (z=-468, the guide turns to +X)
    const far = cruiseAim(flightAt(0, 20, -360));
    expect(far.turn).toBeUndefined();
    expect(far.x).toBe(0);
    const at = cruiseAim(flightAt(0, 20, -455));
    expect(at.turn).toBe(true);
    expect(at.x).toBeGreaterThan(20);
    expect(at.z).toBeCloseTo(-468, 0);
  });

  it('over a block after a rooftop hop, it heads back down into a street', () => {
    const a = cruiseAim(flightAt(40, 30, -60));
    const toStreet = Math.min(Math.abs(a.x % PX), Math.abs(PX - Math.abs(a.x % PX)));
    expect(toStreet < 13 || Math.abs((a.z + 12) % 114) < 13).toBe(true);
  });

  it('pushed out to the band edge, it turns back in', () => {
    const st = flightAt(-168, 20, -240, -11, 0); // out on the street x = -168, flying further out
    const a = cruiseAim(st);
    expect(a.x).toBeGreaterThan(st.position.x);
  });

  it('turns toward a target off to the right', () => {
    const st = flightAt(0, 24, -100);
    const t = chooseTarget([thermal(10, -150)], st, openWorld);
    expect(desiredInput(st, t, openWorld).yaw).toBeGreaterThan(0.2);
  });

  it('sees a wall on its line of flight and steers or climbs away', () => {
    const st = flightAt(0, 10, -100);
    const wall = { groundHeight: () => 0, collide: (p) => (p.distanceTo(st.position) > 8 && p.distanceTo(st.position) < 14 ? { kind: 'solid' } : null) };
    expect(lineBlocked(wall, st.position, headingOf(st.velocity.x, st.velocity.z), 0)).toBeGreaterThan(0);
    const inp = desiredInput(st, null, wall);
    expect(Math.abs(inp.yaw) > 0.5 || inp.pitch > 0.4).toBe(true);
    expect(lineClear(openWorld, st.position, 0, -150, 10, 4)).toBe(true);
    expect(lineClear(openWorld, st.position, 0, -150, 10, 0.5)).toBe(false); // into the ground
  });

  it('bot randomness is seeded and roughly normal', () => {
    const a = botRand(5), b = botRand(5);
    expect(a()).toBe(b());
    const r = botRand(9);
    let sum = 0, sq = 0;
    for (let i = 0; i < 4000; i++) { const g = gauss(r); sum += g; sq += g * g; }
    expect(Math.abs(sum / 4000)).toBeLessThan(0.08);
    expect(Math.abs(sq / 4000 - 1)).toBeLessThan(0.1);
  });
});
