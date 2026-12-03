// What audio.update hears each frame. Only live flight drives the wind bed and
// the updraft "air" band; everywhere else (vignette, end card, title, delivery,
// note) it gets a resting state, so ambience eases to its idle level instead of
// holding the last in-flight snapshot.
export const RESTING = Object.freeze({ speed: 0, inWind: null, bank: 0, windLevel: 0, gust: 0, lift: 0, windSide: 0 });

/** out (optional): an object to rewrite instead of allocating one per frame. */
export function audioInputFor(flying, flightState, progress = 0, out = null) {
  const o = out ?? {};
  if (!flying || !flightState) { Object.assign(o, RESTING); o.progress = progress; return o; }
  o.speed = flightState.speed ?? 0;
  o.progress = progress;
  o.inWind = flightState.inWind ?? null;
  o.bank = flightState.bank ?? 0;
  o.windLevel = flightState.windLevel ?? 0; // eased 0..1: how strongly the air holds the plane
  o.gust = flightState.gust ?? 0;           // 0..1: an ambient gust passing here
  o.lift = flightState.lift ?? 0;           // 0..1: eased thermal lift
  o.windSide = flightState.windSide ?? 0;   // -1..1: crosswind across the plane (+ pushes it right)
  return o;
}
