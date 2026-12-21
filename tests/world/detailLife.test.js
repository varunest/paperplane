// G-Detail: city life. Street traffic on the grid, pigeons that scatter,
// chimney smoke from the built roofs, the breeze re-centred on the view.
import { describe, it, expect } from 'vitest';
import { Group, Mesh, BufferGeometry, Vector3, Matrix4, Sphere } from 'three';
import { createLife } from '../../src/world/life.js';
import { createMaterials } from '../../src/world/materials.js';
import * as Grid from '../../src/world/grid.js';
import { pathFrame } from '../../src/core/path.js';

function anchorMesh(anchors, center) {
  const g = new BufferGeometry();
  g.userData.anchors = anchors;
  g.boundingSphere = new Sphere(center.clone(), 30);
  return new Mesh(g);
}

const m4 = new Matrix4(), p = new Vector3(), q = new Vector3();
function visible(mesh) {
  const out = [];
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m4);
    q.setFromMatrixScale(m4);
    if (q.x > 1e-6) out.push(p.setFromMatrixPosition(m4).clone());
  }
  return out;
}

describe('createLife', () => {
  const group = new Group();
  const mats = createMaterials();
  const life = createLife(group, mats);
  const f = pathFrame(260);
  const focus = f.point.clone().setY(25);
  life.setFocus(focus);
  for (let k = 0; k < 30; k++) life.update(260, 1 / 30);

  it('keeps draw calls flat: one instanced mesh per kind', () => {
    expect(life.meshes.length).toBeLessThanOrEqual(11);
    for (const m of life.meshes) expect(group.children).toContain(m);
  });

  it('recentres the breeze samples on the view', () => {
    const o = mats.breeze.origin;
    const mid = (7 - 1) / 2 * o.z;
    expect(Math.abs(o.x + mid - focus.x)).toBeLessThanOrEqual(o.z);
    expect(Math.abs(o.y + mid - focus.z)).toBeLessThanOrEqual(o.z);
  });

  it('cars and pedestrians stay on the street grid near the view (no NaNs)', () => {
    const cars = visible(life.meshes.find((m) => m.name === 'cars'));
    const peds = visible(life.meshes.find((m) => m.name === 'pedestrians'));
    expect(cars.length).toBeGreaterThan(5);
    expect(peds.length).toBeGreaterThan(10);
    const offStreet = (v, limit) => {
      const dx = Math.abs(v.x - Math.round(v.x / Grid.PX) * Grid.PX);
      const dz = Math.abs(v.z - Grid.xStreetZ(Math.round((Grid.Z0 - v.z) / Grid.PZ)));
      return Math.min(dx, dz) > limit;
    };
    for (const v of cars) {
      expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
      expect(offStreet(v, Grid.ROAD_HALF)).toBe(false); // in the carriageway
      expect(v.distanceTo(focus)).toBeLessThan(400);
    }
    for (const v of peds) expect(offStreet(v, Grid.HS)).toBe(false); // on a sidewalk
  });

  it('traffic keeps right, clear of the parked cars, and every parked car stands at a kerb', () => {
    const { cars, parked } = life.debug();
    const standing = parked.filter((c) => c.placed);
    expect(standing.length).toBeGreaterThan(20);
    for (const c of standing) {
      const dx = Math.abs(c.x - Math.round(c.x / Grid.PX) * Grid.PX), dz = Math.abs(c.z - Grid.xStreetZ(Math.round((Grid.Z0 - c.z) / Grid.PZ)));
      const lat = Math.min(Math.abs(dx - 6.4), Math.abs(dz - 6.4));
      expect(lat).toBeLessThan(0.2);
      expect(Math.max(dx, dz)).toBeGreaterThan(Grid.HS + 4); // never in a crossing or on its zebra
    }
    for (const c of cars) {
      if (!c.placed || c.turn >= 0) continue;
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
      const off = c.line.axis === 'z' ? c.x - c.line.c : c.z - c.line.c;
      expect(Math.sign(off)).toBe(Math.sign(c.line.axis === 'z' ? -fz : fx)); // to the right of travel
      for (const p of standing) expect(Math.hypot(p.x - c.x, p.z - c.z)).toBeGreaterThan(2);
    }
  });

  it('chimney anchors in the built meshes get smoke; perches get pigeons that scatter when the plane comes close', () => {
    const c = focus.clone().add(new Vector3(60, 0, -40));
    const roof = 22;
    group.add(anchorMesh({
      chimneys: [[c.x, roof + 2, c.z, 1]],
      perches: [[c.x - 5, roof, c.z + 8, c.x + 5, roof, c.z + 8, 0, 1]],
    }, c));
    for (let k = 0; k < 40; k++) life.update(260, 1 / 30);
    const puffs = visible(life.meshes.find((m) => m.name === 'chimney-smoke'));
    expect(puffs.length).toBeGreaterThan(0);
    for (const v of puffs) expect(Math.hypot(v.x - c.x, v.z - c.z)).toBeLessThan(15);
    const { pigeons } = life.debug();
    const perched = pigeons.filter((g) => g.state === 'perched');
    expect(perched.length).toBeGreaterThan(0);
    // the plane sweeps right past them
    life.setFocus(new Vector3(c.x, roof + 1, c.z + 8));
    life.update(260, 1 / 30);
    life.update(260, 1 / 30);
    expect(pigeons.filter((g) => g.state === 'flying').length).toBeGreaterThan(0);
  });

  it('runs a long flight without trouble and tidies up', () => {
    for (let s = 260; s < 2400; s += 12) {
      const fr = pathFrame(s);
      life.setFocus(fr.point.clone().setY(30));
      life.update(s, 1 / 30);
    }
    const before = group.children.length;
    life.dispose();
    expect(group.children.length).toBe(before - life.meshes.length);
  });
});
