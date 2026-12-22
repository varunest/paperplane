// Kyoto's blocks: rows of timber houses shoulder to shoulder on the four streets with
// gardens and white storehouses behind them, taller inns, and walled temple courts
// with a hall, a gate and now and then a pagoda. Pure data, deterministic.
import { range, irange, pick, chance } from '../../core/rng.js';
import { gable, irimoya, pyramid, skirt } from './roofs.js';

const TEMPLE = { residential: 0.08, oldtown: 0.14, park: 0.2, downtown: 0.46, cafe: 0.1, plaza: 0 };
const INN = { residential: 0.07, oldtown: 0.1, park: 0.1, downtown: 0.34, cafe: 0.16, plaza: 0.3 };

const seedOf = (r) => Math.floor(r() * 65536);
const tier = (halfA, halfB, y0, y1) => ({ halfA, halfB, offA: 0, offB: 0, y0, y1 });
const top = (roof) => roof.rings[roof.rings.length - 1].y;

/** Fields every record of this city shares. */
function record(api, blk, o) {
  return api.makeBuilding({
    style: 0, winW: 0.6, winH: 0.6, row: 1, side: 0, s: blk.s, block: [blk.i, blk.j],
    roof: null, awning: null, shopfront: false, roofKind: 'plain', fireEscape: false, flowerBoxes: 0, material: 'stucco', flag: false,
    ...o,
  });
}

/** A two-storey machiya: a long low roof along the street, a skirt of tiles over the shop. */
function house(api, blk, r, o) {
  const eave = range(r, 5.5, 6.7), hb = o.halfB;
  const roof = gable({ ha: o.halfA, hb, y: eave, rise: (hb + 0.9) * range(r, 0.44, 0.54), over: 0.9, overA: 0.24 });
  const shop = chance(r, o.shop ?? 0.5);
  return record(api, blk, {
    ...o, tiers: [tier(o.halfA, hb, 0, eave)], top: top(roof), floors: 2, floorH: eave / 2, seed: seedOf(r), color: pick(r, o.colors), shopfront: shop,
    form: { kind: 'house', mat: 0, roofs: [roof], pent: { y: eave / 2 - 0.05, depth: range(r, 1.0, 1.3) }, shop, lantern: chance(r, shop ? 0.75 : 0.25), noren: shop && chance(r, 0.8) },
  });
}

/** An inn or restaurant: three to four storeys, each a little smaller, a skirt of tiles between them. */
function inn(api, blk, r, o) {
  const floors = o.floors ?? irange(r, 3, 4), fh = range(r, 3.05, 3.25);
  const tiers = [], roofs = [];
  let ha = o.halfA, hb = o.halfB;
  for (let k = 0; k < floors; k++) {
    tiers.push(tier(ha, hb, k * fh, (k + 1) * fh));
    if (k === floors - 1) break;
    const na = Math.max(3, ha - 0.55), nb = Math.max(3, hb - 0.55);
    roofs.push(skirt({ ha: na, hb: nb, y: (k + 1) * fh + 0.45, out: 1.5, drop: 0.85 }));
    ha = na; hb = nb;
  }
  roofs.push(irimoya({ ha, hb, y: floors * fh, rise: Math.min(ha, hb) * 0.62 + 0.5, over: 1.2 }));
  return record(api, blk, {
    ...o, tiers, top: top(roofs[roofs.length - 1]), floors, floorH: fh, seed: seedOf(r), color: pick(r, o.colors), shopfront: true,
    form: { kind: 'inn', mat: 1, roofs, shop: true, lantern: true, noren: true },
  });
}

/** A temple hall: vermilion or bare cedar, a great sweeping roof. */
function hall(api, blk, r, o) {
  const base = 0.9, wall = o.wall ?? range(r, 5.2, 6.4);
  const roof = irimoya({ ha: o.halfA, hb: o.halfB, y: base + wall, rise: (o.halfB + 2.4) * 0.72, over: 2.4, curve: 0.42, lift: 0.7, n: 5, temple: true });
  return record(api, blk, {
    ...o, row: 2, tiers: [tier(o.halfA, o.halfB, 0, base + wall)], top: top(roof), floors: 1, floorH: base + wall, seed: seedOf(r), color: 0xe4ddcf,
    form: { kind: 'hall', mat: o.mat ?? (chance(r, 0.5) ? 2 : 3), base, roofs: [roof] },
  });
}

/** A five- (or three-) storey pagoda under a bronze finial. */
function pagoda(api, blk, r, o) {
  const n = o.storeys ?? (chance(r, 0.7) ? 5 : 3), base = 1.0, h0 = 4.7, tiers = [], roofs = [];
  let h = o.half ?? 3.7, y = 0;
  for (let k = 0; k < n; k++) {
    const sh = (k ? 4.0 : h0 + base) - k * 0.08;
    tiers.push(tier(h, h, y, y + sh));
    y += sh;
    if (k < n - 1) { const nh = h - 0.32; roofs.push(skirt({ ha: nh, hb: nh, y: y + 0.75, out: 2.5 - k * 0.1, drop: 1.45, curve: 0.45, lift: 0.42, temple: true })); h = nh; }
  }
  roofs.push(pyramid({ h, y, rise: 2.9, over: 2.1, curve: 0.45, lift: 0.45 }));
  const tip = top(roofs[roofs.length - 1]);
  return record(api, blk, {
    ...o, halfA: o.half ?? 3.7, halfB: o.half ?? 3.7, row: 2, tiers, top: tip, floors: n, floorH: 4.2, seed: seedOf(r), color: 0xe4ddcf,
    form: { kind: 'pagoda', mat: o.mat ?? 2, base, roofs, finial: n * 1.5 + 1 },
  });
}

/** A white, thick-walled storehouse in the garden behind. */
function kura(api, blk, r, o) {
  const eave = range(r, 4.6, 5.6);
  const roof = gable({ ha: o.halfA, hb: o.halfB, y: eave, rise: o.halfB * 0.62, over: 0.5, overA: 0.35, inset: 0.35 });
  return record(api, blk, {
    ...o, row: 2, tiers: [tier(o.halfA, o.halfB, 0, eave)], top: top(roof), floors: 1, floorH: eave, seed: seedOf(r), color: 0xe9e4d8,
    form: { kind: 'kura', mat: 4, roofs: [roof] },
  });
}

/** Rows of lots on the four sides of a rect. make(o) builds each. */
function rows(blk, r, api, R, depth, make) {
  const S = api.sides(blk), d = api.DISTRICTS[blk.district];
  const run = (a0, a1, place) => {
    let a = a0;
    while (a < a1 - 5) {
      let len = range(r, 7.5, 13.5);
      if (a1 - (a + len) < 7) len = a1 - a; // the last lot takes what is left
      if (len > 16) len /= 2;
      place(a + len / 2, len / 2 - 0.06);
      a += len;
    }
  };
  const put = (o) => blk.buildings.push(make({ ...o, colors: d.colors }));
  run(R.z0, R.z1, (z, h) => { const hb = depth() / 2; put({ cx: R.x0 + hb, cz: z, ax: 0, az: -1, halfA: h, halfB: hb, side: 1, street: S.W }); });
  run(R.z0, R.z1, (z, h) => { const hb = depth() / 2; put({ cx: R.x1 - hb, cz: z, ax: 0, az: -1, halfA: h, halfB: hb, side: -1, street: S.E }); });
  const xa = R.x0 + 12.6, xb = R.x1 - 12.6;
  if (xb - xa < 8) return;
  run(xa, xb, (x, h) => { const hb = depth() / 2; put({ cx: x, cz: R.z0 + hb, ax: 1, az: 0, halfA: h, halfB: hb, side: 1, street: S.N }); });
  run(xa, xb, (x, h) => { const hb = depth() / 2; put({ cx: x, cz: R.z1 - hb, ax: 1, az: 0, halfA: h, halfB: hb, side: -1, street: S.S }); });
}

const treeAt = (blk, r, x, z, kind, h, rad) => blk.trees.push({ x, z, y: 0.14, s: blk.s, h, r: rad, kind, seed: seedOf(r) });

/** A garden behind the houses: storehouses, pines, maples, a cherry. */
function garden(blk, r, api, g) {
  blk.garden = g;
  const taken = [];
  for (let k = irange(r, 1, 3); k > 0; k--) {
    const z = range(r, g.z0 + 5, g.z1 - 5), x = chance(r, 0.5) ? g.x0 + 4.4 : g.x1 - 4.4;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < 10)) continue;
    taken.push({ x, z });
    blk.buildings.push(kura(api, blk, r, { cx: x, cz: z, ax: 0, az: -1, halfA: range(r, 3.2, 4.2), halfB: range(r, 2.5, 3.1) }));
  }
  const kinds = ['pine', 'blossom', 'round', 'wide', 'pine', 'blossom'];
  for (let z = g.z0 + 5; z < g.z1 - 4; z += 9) {
    for (let x = g.x0 + 6; x < g.x1 - 4; x += 9) {
      if (!chance(r, 0.6)) continue;
      const tx = x + range(r, -2, 2), tz = z + range(r, -2, 2);
      if (taken.some((t) => Math.hypot(t.x - tx, t.z - tz) < 7)) continue;
      treeAt(blk, r, tx, tz, pick(r, kinds), range(r, 5.5, 8), range(r, 2.2, 3.2));
    }
  }
}

/** A temple: a tiled wall all round, a gate on the street, a hall across a gravel court, perhaps a pagoda. */
function temple(blk, r, api) {
  const R = blk.rect, cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  const sgn = chance(r, 0.5) ? 1 : -1;             // the gate looks along +z or -z
  const gz = sgn > 0 ? R.z1 - 1 : R.z0 + 1;
  const mat = chance(r, 0.55) ? 2 : 3;
  blk.temple = { gx: cx, gz, sgn };
  const depth = R.z1 - R.z0;
  const hz = cz - sgn * depth * 0.13;
  blk.buildings.push(hall(api, blk, r, { cx, cz: hz, ax: 1, az: 0, halfA: 11.5, halfB: 8, side: -sgn, mat }));
  if (depth > 70) blk.buildings.push(hall(api, blk, r, { cx: cx + 3, cz: cz - sgn * depth * 0.38, ax: 1, az: 0, halfA: 8, halfB: 4.6, side: -sgn, mat: 3, wall: 4 }));
  const px = cx + (chance(r, 0.5) ? 1 : -1) * 20.5, pz = cz + sgn * depth * 0.22;
  const tall = chance(r, 0.62);
  if (tall) blk.buildings.push(pagoda(api, blk, r, { cx: px, cz: pz, ax: 1, az: 0, side: -sgn, mat }));
  else blk.buildings.push(kura(api, blk, r, { cx: px, cz: pz, ax: 0, az: -1, halfA: 4.4, halfB: 3.2 }));
  // the wall, broken by the gate
  const W = (x0, z0, x1, z1) => blk.extras.push({ kind: 'wall', x: (x0 + x1) / 2, z: (z0 + z1) / 2, ax: x1 > x0 ? 1 : 0, az: x1 > x0 ? 0 : 1, len: Math.max(x1 - x0, z1 - z0) });
  const e = 0.7, gw = 5.2;
  const far = sgn > 0 ? R.z0 + e : R.z1 - e, near = sgn > 0 ? R.z1 - e : R.z0 + e;
  W(R.x0 + e, far, R.x1 - e, far);
  W(R.x0 + e, near, cx - gw, near); W(cx + gw, near, R.x1 - e, near);
  W(R.x0 + e, R.z0 + e, R.x0 + e, R.z1 - e); W(R.x1 - e, R.z0 + e, R.x1 - e, R.z1 - e);
  blk.extras.push({ kind: 'gate', x: cx, z: near, ax: 1, az: 0, mat });
  // lanterns up the path, trees round the court
  for (let k = 0; k < 4; k++) {
    const z = near - sgn * (6 + k * 5.2);
    if (Math.abs(z - hz) < 13) break;
    for (const s of [-1, 1]) blk.extras.push({ kind: 'toro', x: cx + s * 3.6, z, ax: 1, az: 0 });
  }
  for (const u of [-1, 1]) {
    for (let z = R.z0 + 6; z < R.z1 - 5; z += range(r, 8, 11)) {
      const x = cx + u * range(r, 24, 26.4);
      if (Math.hypot(x - px, z - pz) < 8.5) continue;
      treeAt(blk, r, x, z, pick(r, ['pine', 'blossom', 'pine', 'blossom', 'round']), range(r, 6.5, 9.5), range(r, 2.3, 3.2));
    }
  }
  treeAt(blk, r, cx - Math.sign(px - cx) * 14, pz, 'blossom', 8.5, 4);
}

function block(blk, r, api) {
  const R = blk.rect, W = R.x1 - R.x0, D = R.z1 - R.z0;
  blk.extras = [];
  if (W > 55 && D > 64 && chance(r, TEMPLE[blk.district] ?? 0.08)) { temple(blk, r, api); return true; }
  const p = INN[blk.district] ?? 0.08;
  const shop = blk.district === 'residential' ? 0.35 : blk.district === 'cafe' || blk.district === 'plaza' ? 0.9 : 0.65;
  rows(blk, r, api, R, () => range(r, 9.2, 12), (o) => (chance(r, p) ? inn(api, blk, r, o) : house(api, blk, r, { ...o, shop })));
  if (W > 34 && D > 34) garden(blk, r, api, { x0: R.x0 + 13.5, x1: R.x1 - 13.5, z0: R.z0 + 13.5, z1: R.z1 - 13.5 });
  return true;
}

/** Far blocks: the same roofs, fewer of them, and a pagoda here and there on the skyline. */
function massing(blk, r, api) {
  const R = blk.rect, colors = api.DISTRICTS[blk.district]?.colors ?? [0xd8cdb8];
  blk.extras = [];
  const far = (b) => { b.row = 3; b.lod = 2; blk.buildings.push(b); };
  if (chance(r, 0.13)) {
    const cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
    far(hall(api, blk, r, { cx, cz, ax: 1, az: 0, halfA: 12, halfB: 8, side: 1 }));
    far(pagoda(api, blk, r, { cx: cx - 20, cz: cz + 20, ax: 1, az: 0, side: 1, storeys: 5 }));
    return true;
  }
  const n = Math.max(2, Math.round((R.z1 - R.z0) / 15)), D = (R.z1 - R.z0) / n;
  for (const side of [1, -1]) {
    for (let k = 0; k < n; k++) {
      const hb = range(r, 5.2, 7), o = { cx: side > 0 ? R.x0 + hb : R.x1 - hb, cz: R.z0 + (k + 0.5) * D, ax: 0, az: -1, halfA: D / 2 - 0.2, halfB: hb, side, colors, street: null };
      far(chance(r, 0.1) ? inn(api, blk, r, o) : house(api, blk, r, o));
    }
  }
  const cx = (R.x0 + R.x1) / 2;
  for (let k = 0; k < 2; k++) far(house(api, blk, r, { cx, cz: R.z0 + (0.28 + 0.44 * k) * (R.z1 - R.z0), ax: 1, az: 0, halfA: range(r, 6, 9), halfB: 5.5, side: 1, colors, street: null }));
  return true;
}

/** His house: a tall timber inn at the end of the avenue, lower ones shoulder to shoulder with it. */
function apartment(b, APT) {
  // it steps in by a whole bay a side, so his window stays on the facade's grid
  const roofs = [], tiers = [], bays = (k) => (k < 3 ? 9 : k < 6 ? 7 : 5);
  for (let k = 0; k < APT.floors; k++) {
    const y0 = APT.base + k * APT.floorH, hb = bays(k) * APT.bay / 2, last = tiers[tiers.length - 1];
    if (last?.halfB === hb) last.y1 = y0 + APT.floorH; else tiers.push(tier(b.halfA, hb, last ? y0 : 0, y0 + APT.floorH));
    if (y0 < 1.5) continue;
    const step = bays(k) < bays(k - 1);
    roofs.push({ ...skirt({ ha: b.halfA, hb, y: y0 + (step ? 0.75 : 0.34), out: 1.05, outB: step ? APT.bay + 1.1 : 1.05, drop: step ? 1.0 : 0.56, lift: step ? 0.3 : 0.12 }), ghost: true });
  }
  tiers[tiers.length - 1].y1 = APT.top - 0.4;
  roofs.push(irimoya({ ha: b.halfA, hb: tiers[tiers.length - 1].halfB, y: APT.top - 0.4, rise: 5.2, over: 1.5, lift: 0.5, curve: 0.38, n: 5 }));
  return { ...b, tiers, collideInset: 1, top: top(roofs[roofs.length - 1]), color: 0xe0d6c2, form: { kind: 'keep', mat: 1, roofs } };
}

function home(blk, r, api) {
  blk.extras = [];
  const { APT, HOME_RECT: R } = api, colors = api.DISTRICTS.residential.colors;
  for (const b of api.apartmentBuildings(api.makeBuilding)) if (b.landmark === 'apartment') blk.buildings.push({ ...apartment(b, APT), block: [-1, -1], roofKind: 'plain', flowerBoxes: 0, fireEscape: false });
  for (const sgn of [-1, 1]) {
    let x = APT.width / 2 + 0.7, k = 0;
    while (x < R.x1 - 6) {
      const len = Math.min(R.x1 - x - 0.3, k === 0 ? 15 : range(r, 8, 13));
      const o = { cx: sgn * (x + len / 2), cz: 6.4, ax: 1, az: 0, halfA: len / 2 - 0.05, halfB: 6.2, side: 1, colors, street: { axis: 'x', n: 0, char: 'steady' } };
      blk.buildings.push(k === 0 ? inn(api, blk, r, { ...o, floors: 4 }) : house(api, blk, r, o));
      x += len; k++;
    }
    blk.buildings.push(house(api, blk, r, { cx: sgn * 42, cz: 40, ax: 0, az: -1, halfA: 12, halfB: 6, side: sgn, colors, street: null, row: 2 }));
  }
  return true;
}

/** The park along the river: a torii at each end of its long path, stone lanterns, and a pavilion where the paths cross. */
function park(blk, r, api) {
  blk.extras = [];
  const R = blk.rect, cx = (R.x0 + R.x1) / 2, cz = (R.z0 + R.z1) / 2;
  if (R.z1 - R.z0 < 30) return;
  for (const s of [-1, 1]) blk.extras.push({ kind: 'torii', x: cx, z: s < 0 ? R.z0 + 2 : R.z1 - 2, ax: 1, az: 0, w: 2.5, h: 5.4 });
  for (let k = 1; k < 5; k++) for (const s of [-1, 1]) for (const e of [-1, 1]) blk.extras.push({ kind: 'toro', x: cx + e * 3.1, z: cz + s * k * 7.6, ax: 1, az: 0 });
  if (chance(r, 0.4) && !blk.ponds) {
    const x = cx + (chance(r, 0.5) ? 1 : -1) * 16, z = cz + (chance(r, 0.5) ? 1 : -1) * 20;
    blk.trees = blk.trees.filter((t) => Math.hypot(t.x - x, t.z - z) > 11);
    blk.buildings.push(pagoda(api, blk, r, { cx: x, cz: z, ax: 1, az: 0, side: 1, mat: 2 }));
  }
}

/** The tea house on her plaza. */
function plazaCafe(b) {
  const eave = 6.2, roof = irimoya({ ha: b.halfA, hb: b.halfB, y: eave, rise: 4.4, over: 1.3, lift: 0.3 });
  return {
    ...b, tiers: [tier(b.halfA, b.halfB, 0, eave)], top: top(roof), floorH: eave / 2, color: 0xe0d2b6, roofKind: 'plain', flowerBoxes: 0, awning: null, roof: null,
    form: { kind: 'house', mat: 1, roofs: [roof], pent: { y: 3.05, depth: 1.5 }, shop: true, lantern: true, noren: true, rich: true },
  };
}

/** Along the streets: standing paper lanterns by the doors, stone ones by the temples, and torii over a few of them. */
function street(tile, g, r, api) {
  const lit = g.district === 'oldtown' || g.district === 'cafe';
  for (const side of [-1, 1]) {
    for (let t = range(r, 4, 9); t < g.len - 4; t += lit ? range(r, 7, 11) : range(r, 16, 26)) {
      const p = api.segPoint(g, t, side * 8.1);
      if (api.blocked(p) || tile.lamps.some((l) => Math.hypot(l.x - p.x, l.z - p.z) < 2) || tile.trees.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1.4)) continue;
      tile.extras.push({ kind: 'andon', x: p.x, z: p.z, ax: g.ax, az: g.az });
    }
  }
}

/** Her plaza: a great torii on the street she looks down, stone lanterns round the bench. */
function plaza(tile, api) {
  const S = api.HER_DISTANCE;
  const put = (kind, s, lat, o = {}) => {
    const p = api.at(s, lat);
    if (api.inRect(tile.rect, p.x, p.z)) tile.extras.push({ kind, x: p.x, z: p.z, ax: -p.tz, az: p.tx, ...o });
  };
  put('torii', S - 96, 0, { w: 9.2, h: 27 }); // tall as Heian's: the wind carries the plane in under it
  for (const s of [-84, -70, -30, -18, 18, 30]) for (const l of [-7.6, 7.8]) put('toro', S + s, l);
}

export const hooks = { block, massing, home, park, plazaCafe, street, plaza };
