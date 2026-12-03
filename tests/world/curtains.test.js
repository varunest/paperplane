import { describe, it, expect } from 'vitest';
import { Geo } from '../../src/world/builder.js';
import { buildApartmentDetails, buildSillPlants, buildCornerPlant, APT, CURTAIN, ROOM_FURNITURE, curtainPanels } from '../../src/world/landmarks.js';
import { BREEZE } from '../../src/core/breeze.js';

// The cloth shader's sway (src/world/materials.js), as a bound: for a vertex with
// normal n and sway k, every displacement it can take over wind in [0, 1.5],
// the flap w in [-0.6 + 0.5 wind, 1.1 + 0.5 wind], and the breeze direction
// within the turbulence's reach of its base angle.
function* displaced(p, n, k) {
  for (let wind = 0; wind <= 1.5001; wind += 0.25) {
    for (const w of [-0.6 + 0.5 * wind, 0.25 + 0.5 * wind, 1.1 + 0.5 * wind]) {
      for (let da = -0.34; da <= 0.3401; da += 0.17) {
        const ang = BREEZE.baseAngle + da;
        const dx = Math.sin(ang), dz = -Math.cos(ang);
        const f = k * w * (0.18 + 0.4 * wind);
        yield [
          p[0] + n[0] * f + dx * k * wind * 0.45,
          p[1] + n[1] * f + k * (wind * 0.12 - 0.04),
          p[2] + n[2] * f + dz * k * wind * 0.45,
        ];
      }
    }
  }
}

function curtainVerts() {
  const P = new Geo({ emit: true }), C = new Geo({ sway: true });
  buildApartmentDetails(P, C);
  const g = C.toGeometry();
  const pos = g.getAttribute('position').array, nor = g.getAttribute('normal').array, sw = g.getAttribute('aSway').array;
  const out = [];
  for (let i = 0; i < pos.length / 3; i++) {
    out.push({ p: [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], n: [nor[i * 3], nor[i * 3 + 1], nor[i * 3 + 2]], k: sw[i * 2] });
  }
  return out;
}

describe('apartment curtains (R3: no clipping into the walls)', () => {
  const verts = curtainVerts();
  const fl = APT.roomFloor;

  it('are two full pleated panels that sway at the hem and hang still at the rod', () => {
    expect(verts.length).toBe(2 * CURTAIN.cols * CURTAIN.rows * 6);
    const top = Math.max(...verts.map((v) => v.p[1]));
    for (const v of verts) if (v.p[1] > top - 1e-4) expect(v.k).toBe(0);
    expect(Math.max(...verts.map((v) => v.k))).toBeCloseTo(CURTAIN.sway, 5);
    // folds: the panel is not flat
    const zs = verts.map((v) => v.p[2]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(CURTAIN.depth);
    // the room faces +z: normals point into the room
    for (const v of verts) expect(v.n[2]).toBeGreaterThan(0.5);
  });

  it('stay inside the room at every moment of the breeze: off the wall, the opening, the thrower and the furniture', () => {
    const D = 0.34;           // the inside of the front wall (the reveal's depth)
    const RX = 2.35, RH = 2.95;
    const holeX0 = APT.holeX0, holeX1 = APT.holeX1;
    const desk = ROOM_FURNITURE.desk, plant = ROOM_FURNITURE.plant;
    let worstWall = Infinity, worstThrower = Infinity, worstOpening = Infinity;
    const bad = [];
    for (const v of verts) {
      for (const [x, y, z] of displaced(v.p, v.n, v.k)) {
        worstWall = Math.min(worstWall, z - D);
        // the thrower's space (story): x in [-0.8, 0.8], z in [0.3, 1.6]
        if (z < 1.6) worstThrower = Math.min(worstThrower, Math.abs(x) - 0.8);
        worstOpening = Math.min(worstOpening, x < 0 ? holeX0 - x : x - holeX1); // never across the opening
        if (Math.abs(x) > RX - 0.05 || y < fl || y > fl + RH) bad.push(['room', x, y, z]);
        if (x > desk.x0 && x < desk.x1 && Math.abs(z - desk.z) < desk.halfZ && y < fl + desk.y1) bad.push(['desk', x, y, z]);
        if (Math.hypot(x - plant.x, z - plant.z) < plant.reach && y < fl + plant.y1) bad.push(['plant', x, y, z]);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    expect(worstOpening).toBeGreaterThan(0.05);
    expect(worstWall).toBeGreaterThan(0.02);
    expect(worstThrower).toBeGreaterThan(0.02);
  });

  it('panels sit beside the opening, one each side, inside the room', () => {
    const [l, r] = curtainPanels();
    expect(l.x1).toBeLessThan(APT.holeX0);
    expect(r.x0).toBeGreaterThan(APT.holeX1);
    expect(CURTAIN.z).toBeGreaterThan(0.34);
  });
});

describe('window plants (R3: a geranium on the sill, a leafy corner plant)', () => {
  const verts = (fn) => {
    const P = new Geo({ emit: true });
    fn(P);
    const a = P.toGeometry().getAttribute('position').array;
    const out = [];
    for (let i = 0; i < a.length; i += 3) out.push([a[i], a[i + 1], a[i + 2]]);
    return out;
  };
  it('the sill pots are detailed and stay out on the sill, clear of the jambs, the open casements and the thrower', () => {
    const V = verts(buildSillPlants);
    expect(V.length).toBeGreaterThan(600); // leaves, stems, many small flowers
    const hx = APT.holeX1 - 0.04, ang = (112 * Math.PI) / 180;
    const bad = [];
    for (const [x, y, z] of V) {
      if (z > -0.01) bad.push(['inside the opening', x, y, z]);
      if (y > APT.holeY1 - 0.02) bad.push(['above the opening', x, y, z]);
      for (const s of [-1, 1]) {
        // each swung pane runs from its hinge out along (±cos, -sin): keep on the opening's side of it
        const ex = (s < 0 ? 1 : -1) * Math.cos(ang), ez = -Math.sin(ang);
        const Hx = s * hx, pw = (APT.holeX1 - APT.holeX0) / 2;
        let nx = -ez, nz = ex;
        if (nx * -Hx < 0) { nx = -nx; nz = -nz; } // toward the middle
        const t = (x - Hx) * ex + z * ez;
        if (t > -0.02 && t < pw + 0.02 && (x - Hx) * nx + z * nz < 0.015) bad.push(['casement', s, x, y, z]);
      }
    }
    expect(bad.slice(0, 3)).toEqual([]);
  });
  it('the corner plant stays within its declared reach, off the wall and the shelf', () => {
    const V = verts(buildCornerPlant);
    expect(V.length).toBeGreaterThan(300);
    const pl = ROOM_FURNITURE.plant, fl = APT.roomFloor;
    const bad = [];
    for (const [x, y, z] of V) {
      if (Math.hypot(x - pl.x, z - pl.z) >= pl.reach || y >= fl + pl.y1 || x < -2.33 || (x < -1.99 && z > 1.7)) bad.push([x, y, z]);
    }
    expect(bad.slice(0, 3)).toEqual([]);
  });
});
