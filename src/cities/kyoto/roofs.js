// Tiled roofs as data: a stack of rings, eave first. A ring is a rectangle in the
// building's own axes: half sizes a (along) and b (across), at height y. Between two
// rings lie four slopes; where a stays the same the two ends are upright gables.
// Pure numbers, shared by the drawing (build.js) and the colliders (world/chunks.js).
//
//   {rings: [{a, b, y}], lift, inset, temple}
//   lift: m the corners sweep up; inset: m the gable wall stands in from the tiles' end;
//   temple: heavier round tiles, broader ridges

/** Height along a slope, 0..1 of its rise; c bends it (0 straight, 0.5 a temple's sweep). */
const bend = (t, c) => (1 - c) * t + c * t * t;

/** A house roof: ridge along a. hb, ha: the walls; over/overA: how far it reaches past them. */
export function gable({ ha, hb, y, rise, over = 0.8, overA = 0.3, curve = 0.12, n = 3, inset = 0.3 }) {
  const B = hb + over, rings = [];
  const y0 = y - 0.2 - rise * bend(over / B, curve) * 0.6;
  for (let i = 0; i <= n; i++) { const t = i / n; rings.push({ a: ha + overA, b: B * (1 - t), y: y0 + rise * bend(t, curve) }); }
  return { rings, lift: 0, inset, temple: false };
}

/** Hipped below, gabled above (irimoya): inns, halls, the keep. tb: where the gable starts, ga: its half length. */
export function irimoya({ ha, hb, y, rise, over = 1.4, curve = 0.35, tb = 0.42, lift = 0.35, n = 4, temple = false }) {
  const A = ha + over, B = hb + over, rings = [];
  const y0 = y - 0.25 - rise * bend(over / B, curve) * 0.5;
  const ga = Math.max(1, A - B * tb * 1.05);
  const ts = [0, tb * 0.5, tb];
  for (let i = 1; i <= n - 2; i++) ts.push(tb + (1 - tb) * (i / (n - 2)));
  for (const t of ts) rings.push({ a: t < tb ? A + (ga - A) * (t / tb) : ga, b: B * (1 - t), y: y0 + rise * bend(t, curve) });
  return { rings, lift, inset: 0.5, temple };
}

/** Four slopes to a point: a pagoda's last roof, a small pavilion. */
export function pyramid({ h, y, rise, over = 1.6, curve = 0.4, lift = 0.4, n = 3, temple = true }) {
  const A = h + over, y0 = y - 0.25 - rise * bend(over / A, curve) * 0.5, rings = [];
  for (let i = 0; i <= n; i++) { const t = i / n, a = A + (0.12 - A) * t; rings.push({ a, b: a, y: y0 + rise * bend(t, curve) }); }
  return { rings, lift, inset: 0, temple };
}

/** A skirt round a body: from the eave in to the walls of the storey above (ha, hb), whose foot is at y. */
export function skirt({ ha, hb, y, out = 1.1, outB = out, drop = 0.6, curve = 0.3, lift = 0.12, temple = false }) {
  const rings = [];
  for (const t of [0, 0.5, 1]) rings.push({ a: ha + out * (1 - t), b: hb + outB * (1 - t), y: y - drop + drop * bend(t, curve) });
  return { rings, lift, inset: 0, temple };
}

/** Height of the tiles over a point (u, v) in the building's axes; -Infinity outside the eaves. sl: the slope there, {du, dv}. */
export function roofHeight(rings, u, v, sl = null) {
  const au = Math.abs(u), av = Math.abs(v), r0 = rings[0];
  if (au > r0.a || av > r0.b) return -Infinity;
  for (let i = 0; i < rings.length - 1; i++) {
    const p = rings[i], q = rings[i + 1];
    if (au < q.a && av < q.b) continue; // further up
    const ta = p.a - q.a > 1e-6 ? (p.a - au) / (p.a - q.a) : 1, tb = p.b - q.b > 1e-6 ? (p.b - av) / (p.b - q.b) : 1;
    const t = Math.max(0, Math.min(1, ta, tb)), dy = q.y - p.y;
    if (sl) {
      sl.du = ta < tb ? (-Math.sign(u) * dy) / (p.a - q.a) : 0;
      sl.dv = ta < tb ? 0 : p.b - q.b > 1e-6 ? (-Math.sign(v) * dy) / (p.b - q.b) : 0;
    }
    return p.y + dy * t;
  }
  if (sl) { sl.du = 0; sl.dv = 0; }
  return rings[rings.length - 1].y;
}
