import { describe, it, expect } from 'vitest';
import { safeRestartHeight, glideLineClear, RESTART_MAX_LIFT } from '../../src/game/restart.js';
import { LAUNCH_HEIGHT } from '../../src/core/config.js';
import { pathPoint } from '../../src/core/path.js';

const openWorld = { collide: () => null, groundHeight: () => 0 };

describe('safe restart height', () => {
  it('keeps the launch height when the air is clear', () => {
    expect(safeRestartHeight(openWorld, 2015)).toBe(LAUNCH_HEIGHT);
  });

  it('lifts above a tall roof on the glide line', () => {
    const roofTop = 41;
    const p0 = pathPoint(2045);
    // a block 30–60 m ahead, up to 41 m
    const world = {
      groundHeight: () => 0,
      collide(pos, r) {
        const along = Math.hypot(pos.x - p0.x, pos.z - p0.z);
        return along < 15 && pos.y - r < roofTop ? { kind: 'solid', normal: { x: 0, y: 1, z: 0 } } : null;
      },
    };
    const y = safeRestartHeight(world, 2015);
    expect(y).toBeGreaterThan(LAUNCH_HEIGHT);
    expect(glideLineClear(world, 2015, y)).toBe(true);
    expect(glideLineClear(world, 2015, y - 2)).toBe(false);
  });

  it('never lifts without bound', () => {
    const walled = { groundHeight: () => 0, collide: () => ({ kind: 'solid' }) };
    expect(safeRestartHeight(walled, 2015)).toBe(LAUNCH_HEIGHT + RESTART_MAX_LIFT);
  });

  it('keeps clear of high ground', () => {
    const hill = { collide: () => null, groundHeight: () => 30 };
    expect(safeRestartHeight(hill, 2015)).toBeGreaterThanOrEqual(30 + 6 + 70 * 0.15);
  });
});

describe('street restart pose (?start and keep flying)', async () => {
  const { streetPose, safeStreetHeight } = await import('../../src/game/restart.js');
  const { gridCell } = await import('../../src/world/grid.js');
  const { pathFrame, projectToPath } = await import('../../src/core/path.js');

  it('snaps onto a street centreline, facing along it toward her, for any s (corner arcs too)', () => {
    for (let s = 0; s <= 3200; s += 37) {
      const p = streetPose(s);
      expect(['zstreet', 'xstreet', 'cross']).toContain(gridCell(p.position.x, p.position.z).kind);
      // axis-aligned heading
      expect(Math.abs(p.dir.x) + Math.abs(p.dir.z)).toBeCloseTo(1, 6);
      expect(Math.abs(p.dir.x * p.dir.z)).toBe(0);
      // toward her: along the guide a little ahead
      const t = pathFrame(p.s + 40).tangent;
      expect(p.dir.x * t.x + p.dir.z * t.z).toBeGreaterThan(0.3);
      // inside the band and its s is the projection
      const pr = projectToPath(p.position);
      expect(Math.abs(pr.lateral)).toBeLessThan(100);
      expect(p.s).toBeCloseTo(pr.s, 3);
    }
  });

  it('lifts the start above a wall standing in the street ahead', () => {
    const p = streetPose(1300);
    const wall = {
      groundHeight: () => 0,
      collide(pos) {
        const d = (pos.x - p.position.x) * p.dir.x + (pos.z - p.position.z) * p.dir.z;
        return d > 20 && d < 40 && pos.y < 50 ? { kind: 'solid' } : null;
      },
    };
    expect(safeStreetHeight(openWorld, p)).toBe(LAUNCH_HEIGHT);
    expect(safeStreetHeight(wall, p)).toBeGreaterThanOrEqual(50 + 20 * 0.15);
  });
});
