import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { stepGlider, createGliderState, MIN_SPEED, TRIM_SPEED, projectGuarded, YAW_CAP, softCap } from '../../src/flight/physics.js';
import { sampleWind } from '../../src/flight/wind.js';
import { LAUNCH_HEIGHT, CORRIDOR_HALF_WIDTH, TURN_BACK_ANGLE } from '../../src/core/config.js';
import { pathFrame, projectToPath, guideCorners } from '../../src/core/path.js';

const NO_WIND = new Vector3();
const H = 1 / 60;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function launch(s = 0, height = LAUNCH_HEIGHT, speed = 11) {
  const f = pathFrame(s);
  return createGliderState({
    position: f.point.clone().setY(height),
    velocity: f.tangent.clone().multiplyScalar(speed),
    s,
  });
}

function fly(state, input, windFn, seconds, h = H) {
  let st = state;
  const n = Math.round(seconds / h);
  for (let i = 0; i < n; i++) st = stepGlider(st, input, windFn ? windFn(st) : NO_WIND, h);
  return st;
}

describe('stepGlider', () => {
  it('(a) a clean throw with no input or wind lands in 14-22 s', () => {
    let st = launch(0);
    let t = 0;
    while (st.position.y > 0 && t < 60) {
      st = stepGlider(st, { pitch: 0, yaw: 0 }, NO_WIND, H);
      t += H;
    }
    expect(t).toBeGreaterThanOrEqual(14);
    expect(t).toBeLessThanOrEqual(22);
  });

  it('(b) pitch down speeds up, pitch up slows down, never below 5 m/s', () => {
    const base = launch(0, 200);
    const down = fly(base, { pitch: -1, yaw: 0 }, null, 3);
    expect(down.speed).toBeGreaterThan(11.5);
    let up = base;
    let minSpeed = Infinity;
    for (let i = 0; i < 60 * 20; i++) {
      up = stepGlider(up, { pitch: 1, yaw: 0 }, NO_WIND, H);
      minSpeed = Math.min(minSpeed, up.speed);
    }
    expect(fly(base, { pitch: 1, yaw: 0 }, null, 3).speed).toBeLessThan(10.5);
    expect(minSpeed).toBeGreaterThanOrEqual(5);
    expect(MIN_SPEED).toBeGreaterThanOrEqual(5);
  });

  it('(c) inside a strength-1 updraft the plane climbs at >= +0.5 m/s', () => {
    const st0 = launch(0, 20);
    const draft = [{ type: 'updraft', center: st0.position.clone().setY(0), radius: 40, top: 200, strength: 1 }];
    const windFn = (st) => sampleWind(draft, st.position, { s: st.s, lateral: st.lateral });
    const st = fly(st0, { pitch: 0, yaw: 0 }, windFn, 2);
    expect(st.velocity.y).toBeGreaterThanOrEqual(0.5);
  });

  it('(e) one dt=1.0 call matches 60 calls of 1/60 and never over-travels', () => {
    const a0 = launch(100, 60);
    const input = { pitch: -0.4, yaw: 0.6 };
    const big = stepGlider(a0, input, NO_WIND, 1.0);
    const small = fly(a0, input, null, 1.0);
    const dBig = big.position.distanceTo(a0.position);
    const dSmall = small.position.distanceTo(a0.position);
    expect(Math.abs(dBig - dSmall) / dSmall).toBeLessThan(0.05);
    expect(big.position.distanceTo(small.position)).toBeLessThan(0.05 * dSmall);
    expect(Math.abs(big.speed - small.speed) / small.speed).toBeLessThan(0.05);
    const maxSpeed = Math.max(a0.speed, big.speed);
    expect(dBig).toBeLessThanOrEqual(maxSpeed * 1.0 + 1e-6);
    // input state is not mutated
    expect(a0.position.y).toBe(60);
  });

  it('banks into a turn (bank follows yaw rate)', () => {
    const st = fly(launch(0, 100), { pitch: 0, yaw: 1 }, null, 1);
    expect(st.bank).toBeGreaterThan(0.1);
    const st2 = fly(launch(0, 100), { pitch: 0, yaw: -1 }, null, 1);
    expect(st2.bank).toBeLessThan(-0.1);
  });

  it('assist blends the flight direction toward the target over ~2 s', () => {
    const st0 = launch(0, 30);
    const target = st0.position.clone().add(new Vector3(20, -10, -60));
    const st = fly(st0, { pitch: 0, yaw: 0, assistTarget: target }, null, 2.5);
    const toT = target.clone().sub(st.position).normalize();
    const dir = st.velocity.clone().normalize();
    expect(dir.dot(toT)).toBeGreaterThan(0.97);
  });
});

describe('stepGlider robustness', () => {
  it('an infinite dt is capped (no hang) and the state stays finite', () => {
    const st = stepGlider(launch(0, 300), { pitch: 0, yaw: 0 }, NO_WIND, Infinity);
    expect(Number.isFinite(st.position.length())).toBe(true);
    expect(st.position.distanceTo(launch(0, 300).position)).toBeLessThan(25); // <= 1 s of flight
  });

  it('heading stays wrapped and the clamp never halves the turn rate when not at the limit', () => {
    // fly straight down the path near heading +-pi (path heads -Z => heading 0; reversed launch at s<0 heads +Z)
    let st = launch(500, 300);
    for (let i = 0; i < 600; i++) {
      st = stepGlider(st, { pitch: 0, yaw: Math.sin(i / 40) * 0.3 }, NO_WIND, H);
      expect(Math.abs(st.heading)).toBeLessThanOrEqual(Math.PI + 1e-9);
    }
    // a gentle constant turn well inside the limit settles at the commanded rate (not halved)
    let g = launch(300, 300);
    for (let i = 0; i < 90; i++) g = stepGlider(g, { pitch: 0, yaw: 0.2 }, NO_WIND, H);
    expect(g.yawRate).toBeGreaterThan(0.2 * 0.75 * 0.8);
  });
});

describe('sampleWind', () => {
  it('an updraft without a top (or radius) is guarded, not NaN', () => {
    const d = [{ type: 'updraft', center: new Vector3(0, 0, 0), strength: 1 }];
    const w = sampleWind(d, new Vector3(0, 20, 0), { s: 0, lateral: 0 });
    expect(Number.isFinite(w.y)).toBe(true);
    expect(w.y).toBeGreaterThan(2);
  });

  it('(d) edge wind pushes back toward the path beyond CORRIDOR_HALF_WIDTH-10', () => {
    const s = 400;
    const f = pathFrame(s);
    for (const side of [1, -1]) {
      const lateral = side * (CORRIDOR_HALF_WIDTH - 5);
      const pos = f.point.clone().addScaledVector(f.right, lateral).setY(20);
      const w = sampleWind([], pos, { s, lateral });
      expect(w.dot(f.right) * side).toBeLessThan(-0.1);
    }
    const inside = sampleWind([], f.point.clone().setY(20), { s, lateral: 0 });
    expect(inside.length()).toBe(0);
  });

  it('updraft lifts inside, nothing outside or far above the top', () => {
    const d = [{ type: 'updraft', center: new Vector3(0, 10, 0), radius: 6, top: 40, strength: 1 }];
    expect(sampleWind(d, new Vector3(0, 20, 0), { s: 0, lateral: 0 }).y).toBeGreaterThan(2);
    expect(sampleWind(d, new Vector3(20, 20, 0), { s: 0, lateral: 0 }).y).toBe(0);
    expect(sampleWind(d, new Vector3(0, 60, 0), { s: 0, lateral: 0 }).y).toBe(0);
  });

  it('stream pushes along the path tangent; cross pushes along dir', () => {
    const s = 250;
    const f = pathFrame(s);
    const stream = [{ type: 'stream', s0: 200, s1: 300, lateral: 0, height: 15, radius: 8, strength: 1 }];
    const w = sampleWind(stream, f.point.clone().setY(15), { s, lateral: 0 });
    expect(w.dot(f.tangent)).toBeGreaterThan(1.5);
    const dir = new Vector3(1, 0, 0);
    const cross = [{ type: 'cross', center: new Vector3(0, 15, 0), halfSize: new Vector3(10, 10, 10), dir, strength: 1 }];
    const c = sampleWind(cross, new Vector3(0, 15, 0), { s: 0, lateral: 0 });
    expect(c.x).toBeGreaterThan(1);
  });
});

// ---------------------------------------------------------------- street grid: free steering
const relHeading = (st) => {
  const t = pathFrame(st.s).tangent;
  return wrap(st.heading - Math.atan2(t.x, -t.z));
};
/** Launch at s, `lateral` m off the guide, heading `rel` rad from the guide tangent. */
function launchRel(s, rel, { height = 400, lateral = 0, speed = TRIM_SPEED } = {}) {
  const f = pathFrame(s);
  const h = Math.atan2(f.tangent.x, -f.tangent.z) + rel;
  return createGliderState({
    position: f.point.clone().addScaledVector(f.right, lateral).setY(height),
    velocity: new Vector3(Math.sin(h), 0, -Math.cos(h)).multiplyScalar(speed),
    s,
  });
}

describe('free steering (street grid)', () => {
  it('a 90° turn into a cross street completes in ~2-5 s at full input', () => {
    for (const yaw of [1, -1]) {
      let st = launchRel(300, 0);
      const h0 = st.heading;
      let t = 0;
      while (Math.abs(wrap(st.heading - h0)) < Math.PI / 2 && t < 10) {
        st = stepGlider(st, { pitch: 0, yaw }, NO_WIND, H);
        t += H;
      }
      expect(t).toBeGreaterThan(2);
      expect(t).toBeLessThan(5);
      expect(Math.sign(wrap(st.heading - h0))).toBe(Math.sign(yaw));
    }
  });

  it('holds a 90° heading hands-off (no pull back below TURN_BACK_ANGLE)', () => {
    let st = launchRel(300, Math.PI / 2);
    const h0 = st.heading;
    st = fly(st, { pitch: 0, yaw: 0 }, null, 4);
    expect(Math.abs(wrap(st.heading - h0))).toBeLessThan(0.03);
  });

  it('turn-back: heading far from the guide is eased back, softly', () => {
    for (const side of [1, -1]) {
      let st = launchRel(300, side * 2.6); // ~150° away
      let maxRate = 0;
      for (let i = 0; i < 60 * 10; i++) {
        st = stepGlider(st, { pitch: 0, yaw: 0 }, NO_WIND, H);
        maxRate = Math.max(maxRate, Math.abs(st.yawRate));
      }
      expect(Math.abs(relHeading(st))).toBeLessThan(TURN_BACK_ANGLE + 0.12);
      expect(maxRate).toBeLessThan(0.7); // wind-like, not a snap
    }
  });

  it('turn-back: holding full turn away from the guide cannot fly you backwards', () => {
    for (const yaw of [1, -1]) {
      let st = launchRel(300, 0);
      let maxRel = 0;
      for (let i = 0; i < 60 * 15; i++) {
        st = stepGlider(st, { pitch: 0, yaw }, NO_WIND, H);
        maxRel = Math.max(maxRel, Math.abs(relHeading(st)));
      }
      expect(maxRel).toBeLessThan((150 * Math.PI) / 180);
    }
  });

  it('edge winds at the band edge turn a plane heading straight out back in', () => {
    for (const side of [1, -1]) {
      let st = launchRel(400, side * Math.PI / 2, { lateral: side * 100 });
      let maxLat = 0;
      for (let i = 0; i < 60 * 30; i++) {
        const w = sampleWind([], st.position, { s: st.s, lateral: st.lateral });
        st = stepGlider(st, { pitch: 0, yaw: 0 }, w, H);
        maxLat = Math.max(maxLat, Math.abs(st.lateral));
      }
      expect(maxLat).toBeGreaterThan(CORRIDOR_HALF_WIDTH - 20);
      expect(maxLat).toBeLessThan(CORRIDOR_HALF_WIDTH + 35);
      expect(Math.abs(st.lateral)).toBeLessThan(maxLat - 10); // on its way back in
    }
  });

  it('band edge, full opposing input, living air: yaw rate stays under the cap and the heading settles (I1)', () => {
    expect(softCap(0.5, 0.9)).toBe(0.5);          // normal turning is untouched
    expect(softCap(5, 0.9)).toBeLessThanOrEqual(0.9);
    expect(softCap(1, 0.9)).toBeLessThan(0.9);
    for (const side of [1, -1]) {
      for (const lat0 of [140, 155]) {
        // heading straight out, and the player keeps turning further round (away from home)
        let st = launchRel(400, side * Math.PI / 2, { lateral: side * lat0 });
        let maxRate = 0, t = 0;
        const rels = [];
        for (let i = 0; i < 60 * 15; i++) {
          t += H;
          const w = sampleWind([], st.position, { s: st.s, lateral: st.lateral, t });
          st = stepGlider(st, { pitch: 0, yaw: side }, w, H);
          maxRate = Math.max(maxRate, Math.abs(st.yawRate));
          rels.push(relHeading(st));
        }
        expect(maxRate).toBeLessThanOrEqual(YAW_CAP);
        // settled: no wobble over the last 3 s, and well short of flying backwards
        const last = rels.slice(-180);
        expect(Math.max(...last) - Math.min(...last)).toBeLessThan(0.05);
        expect(Math.abs(last[last.length - 1])).toBeLessThan((140 * Math.PI) / 180);
        expect(Math.abs(st.lateral)).toBeLessThan(CORRIDOR_HALF_WIDTH + 45);
      }
    }
  });

  it('progress follows the last s through a corner, even cutting it from deep inside (M1)', () => {
    const corner = (guideCorners?.(1500) ?? [])[0];
    if (!corner) return; // guide without corners (transition): nothing to check
    const a = pathFrame(corner.s0 - 40), b = pathFrame(corner.s1 + 40);
    const inside = corner.dir ?? 1; // the corner's centre is on this side of the guide
    const A = a.point.clone().addScaledVector(a.right, inside * 150);
    const B = b.point.clone().addScaledVector(b.right, inside * 150);
    let s = corner.s0 - 40;
    const n = Math.ceil(A.distanceTo(B));
    for (let i = 1; i <= n; i++) {
      const p = A.clone().lerp(B, i / n).setY(20);
      const g = projectGuarded(p, s, 4);
      expect(g.s).toBeGreaterThanOrEqual(s - 1e-6); // monotone along the cut
      expect(g.s - s).toBeLessThanOrEqual(4 + 1e-9);
      expect(Number.isFinite(g.lateral)).toBe(true);
      s = g.s;
    }
    // the chord is shorter than the arc: s then catches up (at most 4 m per step) and is fully credited
    for (let i = 0; i < 200; i++) {
      const g = projectGuarded(B.clone().setY(20), s, 4);
      expect(g.s).toBeGreaterThanOrEqual(s - 1e-6);
      s = g.s;
    }
    expect(s).toBeCloseTo(corner.s1 + 40, 0);
  });

  it('progress never jumps: the guide projection is rate-limited near the last s', () => {
    const far = pathFrame(600).point.clone().setY(20);
    expect(projectToPath(far, 300).s).toBeGreaterThan(590); // the raw search would jump
    const g = projectGuarded(far, 300, 4);
    expect(g.s).toBeLessThanOrEqual(304 + 1e-9);
    expect(g.s).toBeGreaterThan(300);
    const near = pathFrame(302).point.clone();
    expect(projectGuarded(near, 300, 4).s).toBeCloseTo(302, 3);
    // in flight, s advances smoothly
    let st = launchRel(100, 0.3, { height: 200 });
    for (let i = 0; i < 60 * 5; i++) {
      const s0 = st.s;
      st = stepGlider(st, { pitch: -0.5, yaw: Math.sin(i / 30) }, NO_WIND, H);
      expect(Math.abs(st.s - s0)).toBeLessThan(1);
    }
  });
});

describe('wind feel: easing, momentum, speed gain, bounded downdrafts', () => {
  const tail = (st, m) => new Vector3(Math.sin(st.heading), 0, -Math.cos(st.heading)).multiplyScalar(m);

  it('entering wind eases in (an S-curve, not a step)', () => {
    let st = launchRel(300, 0);
    const W = tail(st, 3.6);
    const seen = [];
    for (let i = 1; i <= 120; i++) {
      st = stepGlider(st, { pitch: 0, yaw: 0 }, W, H);
      seen[i] = st.wind.length() / 3.6;
    }
    expect(seen[3]).toBeLessThan(0.03);    // 0.05 s: barely moving
    expect(seen[6]).toBeLessThan(0.15);    // 0.1 s
    expect(seen[90]).toBeGreaterThan(0.9); // 1.5 s: fully in
    // the rise accelerates first (S-curve): the 2nd 0.1 s gains more than the 1st
    expect(seen[12] - seen[6]).toBeGreaterThan(seen[6]);
  });

  it('leaving wind carries you a moment (momentum), then lets go', () => {
    let st = launchRel(300, 0);
    const W = tail(st, 3.6);
    st = fly(st, { pitch: 0, yaw: 0 }, () => W, 3);
    const full = st.wind.length();
    st = fly(st, { pitch: 0, yaw: 0 }, null, 0.5);
    expect(st.wind.length()).toBeGreaterThan(0.5 * full);
    st = fly(st, { pitch: 0, yaw: 0 }, null, 2.5);
    expect(st.wind.length()).toBeLessThan(0.1 * full);
  });

  it('riding a stream (a tailwind) gives a slight airspeed gain', () => {
    const calm = fly(launchRel(300, 0), { pitch: 0, yaw: 0 }, null, 20);
    const ride = fly(launchRel(300, 0), { pitch: 0, yaw: 0 }, (st) => tail(st, 3.6), 20);
    expect(ride.speed).toBeGreaterThan(calm.speed + 0.6);
    expect(ride.speed).toBeLessThan(calm.speed + 3);
  });

  it('a downdraft on its own can never force a crash from above ~8 m', () => {
    // isolate the downdraft: an extra +1.6 m/s cancels the plane's own glide sink
    const D = [{ type: 'downdraft', center: new Vector3(0, 0, 0), radius: 400, top: 80, strength: 2 }];
    let st = createGliderState({ position: new Vector3(0, 8.5, 0), velocity: new Vector3(0, 0, -TRIM_SPEED), s: 0 });
    let minY = Infinity;
    const windFn = (s) => sampleWind(D, s.position, { s: s.s, lateral: s.lateral }).add(new Vector3(0, 1.6, 0));
    for (let i = 0; i < 60 * 30; i++) {
      st = stepGlider(st, { pitch: 0, yaw: 0 }, windFn(st), H);
      minY = Math.min(minY, st.position.y);
    }
    expect(minY).toBeGreaterThan(2);
  });
});
