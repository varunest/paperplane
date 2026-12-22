// Manhattan's blocks: each is cut into a few deep lots, and a lot is a loft building, a
// stepped tower of the twenties, a glass slab or a pencil tower. Pure data, deterministic.
import { range, irange, pick, chance } from '../../core/rng.js';
import { RIVER } from '../../world/districts.js';

const PUNCHED = 0, GLASS = 2;
/** Heights in metres by district: the ordinary roofs, the towers, and how many lots are towers. */
export const HEIGHTS = {
  residential: { roof: [36, 74], tower: [104, 168], p: 0.3, glass: 0.25 },
  oldtown: { roof: [32, 64], tower: [88, 135], p: 0.2, glass: 0.12 },
  park: { roof: [46, 88], tower: [130, 235], p: 0.34, glass: 0.45 },
  downtown: { roof: [56, 104], tower: [140, 245], p: 0.46, glass: 0.62 },
  cafe: { roof: [24, 46], tower: [58, 82], p: 0.12, glass: 0.3 },
  plaza: { roof: [18, 34], tower: [40, 50], p: 0, glass: 0 },
};
/** Three towers with a place of their own: {block: maker}. */
export const LANDMARKS = { '1,2': 'empire', '6,7': 'sunburst', '7,9': 'taper' };

const seedOf = (r) => Math.floor(r() * 65536);

function record(api, blk, r, o) {
  const b = api.makeBuilding({
    row: 1, side: 0, s: blk.s, block: [blk.i, blk.j], ax: 0, az: -1, seed: seedOf(r), style: PUNCHED, material: 'stone',
    winW: range(r, 0.42, 0.52), winH: 0.6, balconies: false, awning: null, shopfront: false, fireEscape: false, flowerBoxes: 0,
    roof: { tank: false, antenna: false, ac: 3, solar: false, garden: false, seed: seedOf(r) }, roofKind: 'plain', ...o,
  });
  b.crown = o.crown ?? null;
  return b;
}

/** Tiers from [floors up to, half sizes] steps: every setback falls on a floor. */
function stack(steps, fh) {
  let y = 0;
  return steps.map(([n, halfA, halfB], k) => {
    const y0 = y; y = n * fh;
    return { halfA, halfB, offA: 0, offB: 0, y0, y1: y + (k === steps.length - 1 ? 0.6 : 0) };
  });
}

/** An older loft or office building: a full lot, perhaps stepping back near the top, tanks on the roof. */
function loft(api, blk, r, o, H) {
  const fh = range(r, 3.5, 3.9), floors = Math.max(4, Math.round(H / fh)), brick = chance(r, 0.5);
  const steps = [[floors, o.halfA, o.halfB]];
  if (floors > 11 && chance(r, 0.6)) {
    const cut = Math.round(floors * range(r, 0.62, 0.8)), k = range(r, 1.6, 3);
    steps.splice(0, 1, [cut, o.halfA, o.halfB], [floors, Math.max(4, o.halfA - k), Math.max(4, o.halfB - k)]);
  }
  const roofKind = pick(r, ['tanks', 'tanks', 'plain', 'skylights', 'garden']);
  const b = record(api, blk, r, {
    ...o, floors, floorH: fh, tiers: stack(steps, fh), material: brick ? 'brick' : 'stone', color: pick(r, o.colors), shopfront: chance(r, 0.6), roofKind,
    roof: { tank: roofKind === 'tanks', antenna: chance(r, 0.2), ac: irange(r, 2, 5), solar: false, garden: roofKind === 'garden', seed: seedOf(r) },
  });
  return b;
}

/** A tower of the twenties: a podium the size of the lot, then step after step to a crown. */
function deco(api, blk, r, o, H) {
  const fh = 3.6, F = Math.round(H / fh), base = Math.round(range(r, 0.16, 0.24) * F);
  const shaftA = Math.min(o.halfA - 2, range(r, 8, 11)), shaftB = Math.min(o.halfB - 2, range(r, 8, 11));
  const mid = (k, a, b) => a + (b - a) * k;
  const steps = [[base, o.halfA, o.halfB]];
  steps.push([Math.round(F * range(r, 0.32, 0.42)), mid(0.5, o.halfA, shaftA), mid(0.5, o.halfB, shaftB)]);
  steps.push([Math.round(F * 0.84), shaftA, shaftB]);
  steps.push([Math.round(F * 0.93), shaftA - 1.6, shaftB - 1.6]);
  steps.push([F, shaftA - 3.4, shaftB - 3.4]);
  return record(api, blk, r, {
    ...o, floors: F, floorH: fh, tiers: stack(steps, fh), material: chance(r, 0.3) ? 'brick' : 'stone', color: pick(r, o.colors), shopfront: true,
    winW: range(r, 0.4, 0.48), winH: 0.64, crown: { kind: pick(r, ['copper', 'copper', 'spire', 'lantern', 'stepped']) },
  });
}

/** A curtain-wall slab on a low base. */
function slab(api, blk, r, o, H) {
  const fh = 3.9, F = Math.round(H / fh), k = range(r, 1.5, 4);
  const steps = [[irange(r, 3, 5), o.halfA, o.halfB], [F, Math.max(6, o.halfA - k), Math.max(6, o.halfB - k)]];
  return record(api, blk, r, {
    ...o, floors: F, floorH: fh, tiers: stack(steps, fh), style: GLASS, material: 'glass', color: pick(r, api.DISTRICTS.downtown.colors),
    winW: range(r, 0.8, 0.9), winH: range(r, 0.64, 0.74), crown: { kind: pick(r, ['slant', 'plant', 'plant', 'mast']) },
  });
}

/** Taller and thinner than anything has a right to be. */
function pencil(api, blk, r, o, H) {
  const fh = 4.1, F = Math.round(H * 1.12 / fh), h = range(r, 6.2, 7.6);
  return record(api, blk, r, {
    ...o, floors: F, floorH: fh, tiers: stack([[5, o.halfA, o.halfB], [Math.round(F * 0.7), h, h], [Math.round(F * 0.88), h, h - 1.4], [F, h - 1.4, h - 2.4]], fh),
    style: GLASS, material: 'glass', color: pick(r, [0xd8d6d0, 0xb9c4ca, 0xa8a294]), winW: 0.7, winH: 0.72, crown: { kind: 'plant' },
  });
}

const HERO = {
  /** The tall one down the avenue: broad shoulders, a long shaft, a lit mast. */
  empire(api, blk, r, o) {
    const fh = 3.7;
    return record(api, blk, r, {
      ...o, floors: 72, floorH: fh, color: 0xcfc6b4, winW: 0.44, winH: 0.7, shopfront: true,
      tiers: stack([[6, o.halfA, o.halfB], [21, o.halfA - 9, o.halfB - 4], [30, o.halfA - 13, o.halfB - 7], [62, 21, 15], [67, 18, 13], [70, 13, 10.5], [72, 9, 8]], fh),
      crown: { kind: 'empire' },
    });
  },
  /** Seven steel arches of triangular lights, and a needle. */
  sunburst(api, blk, r, o) {
    const fh = 3.7;
    return record(api, blk, r, {
      ...o, floors: 52, floorH: fh, color: 0xd9d6ce, winW: 0.46, winH: 0.62, shopfront: true,
      tiers: stack([[13, o.halfA, o.halfB], [19, o.halfA - 8, o.halfB - 6], [25, 17, 16], [46, 12, 12], [52, 10.4, 10.4]], fh),
      crown: { kind: 'sunburst' },
    });
  },
  /** A glass shaft that narrows all the way to its mast. */
  taper(api, blk, r, o) {
    const fh = 4, steps = [[6, 24, 24]];
    for (let k = 1; k <= 11; k++) steps.push([6 + k * 5, 23 - k * 0.85, 23 - k * 0.85]);
    return record(api, blk, r, {
      ...o, floors: 61, floorH: fh, tiers: stack(steps, fh), style: GLASS, material: 'glass', color: 0xa9bfcb, winW: 0.88, winH: 0.76, crown: { kind: 'tallmast' },
    });
  },
};

/** One lot: which of the four it is. */
function lot(api, blk, r, o) {
  const S = HEIGHTS[blk.district] ?? HEIGHTS.residential, slim = Math.min(o.halfA, o.halfB);
  if (slim < 7 || !chance(r, S.p)) return loft(api, blk, r, o, range(r, ...S.roof));
  const H = range(r, ...S.tower);
  if (chance(r, S.glass)) return H > 170 && chance(r, 0.4) ? pencil(api, blk, r, o, H) : slab(api, blk, r, o, H);
  return deco(api, blk, r, o, H);
}

/** Cut a block into rows across it; a row is one deep lot or two back to back. */
function block(blk, r, api) {
  const R = blk.rect, W = R.x1 - R.x0, D = R.z1 - R.z0, S = api.sides(blk), colors = api.DISTRICTS[blk.district].colors;
  const hero = LANDMARKS[`${blk.i},${blk.j}`];
  const whole = { cx: (R.x0 + R.x1) / 2, cz: (R.z0 + R.z1) / 2, halfA: D / 2 - 0.5, halfB: W / 2 - 0.5 };
  if (hero && D > 60 && W > 50) {
    const b = HERO[hero](api, blk, r, { ...whole, side: 1, street: S.W, colors });
    b.streetFaces = ['-b', '+b'];
    blk.buildings.push(b);
    return true;
  }
  const low = blk.district === 'cafe' || blk.district === 'plaza' || blk.district === 'oldtown';
  const n = Math.max(1, Math.round(D / (low ? range(r, 20, 26) : range(r, 28, 42))));
  const cuts = [0];
  for (let k = 1; k < n; k++) cuts.push((k + range(r, -0.16, 0.16)) / n);
  cuts.push(1);
  for (let k = 0; k < n; k++) {
    const z0 = R.z0 + cuts[k] * D + 0.15, z1 = R.z0 + cuts[k + 1] * D - 0.15, cz = (z0 + z1) / 2, halfA = (z1 - z0) / 2;
    const deep = W < 30 || (!low && chance(r, 0.5));
    if (deep) {
      const side = chance(r, 0.5) ? 1 : -1;
      const b = lot(api, blk, r, { cx: whole.cx, cz, halfA, halfB: W / 2, side, street: side > 0 ? S.W : S.E, char: S.W.char, colors });
      b.streetFaces = ['-b', '+b'];
      blk.buildings.push(b);
      continue;
    }
    const x = R.x0 + W * range(r, 0.44, 0.56);
    blk.buildings.push(
      lot(api, blk, r, { cx: (R.x0 + x) / 2, cz, halfA, halfB: (x - R.x0) / 2 - 0.15, side: 1, street: S.W, colors }),
      lot(api, blk, r, { cx: (R.x1 + x) / 2, cz, halfA, halfB: (R.x1 - x) / 2 - 0.15, side: -1, street: S.E, colors }),
    );
  }
  // the end lots look onto the cross streets as well
  for (const b of blk.buildings) {
    const f = b.streetFaces ?? [b.side > 0 ? '-b' : '+b'];
    if (b.cz - b.halfA < R.z0 + 1) f.push('+a');
    if (b.cz + b.halfA > R.z1 - 1) f.push('-a');
    b.streetFaces = f;
  }
  return true;
}

/** The far blocks: the same city, one or two lots deep. */
function massing(blk, r, api) {
  const R = blk.rect, n = irange(r, 1, 2), D = (R.z1 - R.z0) / n, colors = api.DISTRICTS[blk.district].colors;
  for (let k = 0; k < n; k++) {
    const b = lot(api, blk, r, { cx: (R.x0 + R.x1) / 2, cz: R.z0 + (k + 0.5) * D, halfA: D / 2 - 0.4, halfB: (R.x1 - R.x0) / 2 - 0.5, side: 1, street: null, colors });
    b.row = 3; b.lod = 2;
    blk.buildings.push(b);
  }
  return true;
}

/** The tower with the open window, stepping back above it, between two others across the end of the avenue. */
function home(blk, r, api) {
  const { APT, HOME_RECT: R } = api, y = APT.base + (APT.openFloor + 3) * APT.floorH;
  const apt = api.apartmentBuildings(api.makeBuilding).find((b) => b.landmark === 'apartment');
  const [t] = apt.tiers, cut = APT.bay * 2;
  apt.tiers = [{ ...t, y1: y }, { ...t, halfA: t.halfA - 1.5, offA: -1.5, halfB: t.halfB - cut, y0: y, y1: APT.top }];
  Object.assign(apt, { block: [-1, -1], roofKind: 'tanks', material: 'stone' });
  blk.buildings.push(apt);
  const colors = api.DISTRICTS.residential.colors, S = { axis: 'x', n: 0, char: 'steady' };
  for (const sgn of [-1, 1]) {
    let x = APT.width / 2 + 0.2;
    for (const H of sgn < 0 ? [84, 52, 128] : [66, 104, 58]) {
      const len = Math.min(R.x1 - x, 21);
      if (len < 12) break;
      const o = { cx: sgn * (x + len / 2), cz: 13, ax: 1, az: 0, halfA: len / 2 - 0.1, halfB: 13, side: 1, street: S, colors };
      blk.buildings.push(H > 100 ? deco(api, blk, r, o, H) : loft(api, blk, r, o, H));
      x += len;
    }
    blk.buildings.push(loft(api, blk, r, { cx: sgn * 42, cz: 62, halfA: 20, halfB: 14, side: sgn, street: null, colors, row: 2 }, 60));
  }
  return true;
}

/** The great bridge's towers stand on the banks, on the street the route takes over the river. */
function park(blk) {
  const R = blk.rect, x = 7 * 84;
  if (blk.i !== 7) return;
  for (const s of [-1, 1]) {
    const z = RIVER.z + s * 29;
    if (Math.abs((R.z0 + R.z1) / 2 - RIVER.z) < 70 && Math.sign((R.z0 + R.z1) / 2 - RIVER.z) === s) blk.extras = [...(blk.extras ?? []), { kind: 'bridgeTower', x, z, s }];
  }
}

export const hooks = { block, massing, home, park };
