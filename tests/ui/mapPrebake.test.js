import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// A minimal 2D-canvas stand-in: every context call is a no-op; image data is real.
const calls = new Map(); // context method -> count (all contexts)
function fakeCtx() {
  const target = {
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (x, y, w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
  };
  return new Proxy(target, {
    get: (t, k) => (k in t ? t[k] : () => { calls.set(k, (calls.get(k) ?? 0) + 1); }),
    set: (t, k, v) => { t[k] = v; return true; },
  });
}
function fakeEl() {
  return {
    style: {}, width: 0, height: 0, clientWidth: 180, className: '',
    classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, remove() {},
    getContext: () => fakeCtx(),
  };
}

const saved = {};
const idleQueue = [];
beforeAll(() => {
  for (const k of ['document', 'window', 'Path2D']) saved[k] = globalThis[k];
  globalThis.document = { createElement: () => fakeEl() };
  globalThis.window = {
    devicePixelRatio: 1, addEventListener() {}, removeEventListener() {},
    requestIdleCallback: (fn) => idleQueue.push(fn),
  };
  globalThis.Path2D = class { moveTo() {} lineTo() {} quadraticCurveTo() {} bezierCurveTo() {} arc() {} closePath() {} rect() {} };
});
afterAll(() => { for (const k of Object.keys(saved)) globalThis[k] = saved[k]; });

describe('paper map: pre-cut off flight (I2)', () => {
  it('after a run ends far away, the title re-cuts the ink at the launch in slices; the first flight frame does not bake', async () => {
    const { createPaperMap } = await import('../../src/ui/map.js');
    const map = createPaperMap(fakeEl());
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 50 }); // startup bake at the launch
    const pal = { progress: 0 };
    // a run that ended 1 km away: the cut is there
    map.update({ flying: true, position: { x: 600, y: 20, z: -900 }, velocity: { x: 11, y: 0, z: 0 }, s: 1100, lateral: 0, palette: pal, herPos: null });
    expect(Math.hypot(map.inkCentre.x - 600, map.inkCentre.z + 900)).toBeLessThan(150);
    // the end card and title: not flying; the cut moves back to the launch, a slice at a time
    let frames = 0;
    do { map.update({ flying: false, position: null, palette: pal }); frames++; } while (map.baking && frames < 2000);
    expect(map.baking).toBe(false);
    expect(Math.hypot(map.inkCentre.x, map.inkCentre.z + 15.5)).toBeLessThan(MAP_COVER);
    // the handover frame finds the cut ready: no synchronous bake, the centre stays
    const before = { ...map.inkCentre };
    map.update({ flying: true, position: { x: 0, y: 27, z: -15.5 }, velocity: { x: 0, y: 0, z: -11 }, s: 15.5, lateral: 0, palette: pal, herPos: { x: 1176, z: -1038 } });
    expect(map.inkCentre).toEqual(before);
    // ?start: a rest point elsewhere is honoured
    do { map.update({ flying: false, position: null, palette: pal, restAt: { x: 588, z: -700, heading: Math.PI / 2 } }); frames++; } while ((map.baking || frames < 3) && frames < 4000);
    expect(Math.hypot(map.inkCentre.x - 588, map.inkCentre.z + 700)).toBeLessThan(MAP_COVER);
  });
});

const MAP_COVER = 135;

describe('paper map: the air (R3)', () => {
  it('inks the winds in view and keeps them drifting (redraws at <= 20 Hz while any is shown); no route dots', async () => {
    const { Vector3 } = await import('three');
    const { createPaperMap } = await import('../../src/ui/map.js');
    const map = createPaperMap(fakeEl());
    while (idleQueue.length) idleQueue.shift()({ timeRemaining: () => 50 });
    const pal = { progress: 0.3 };
    const winds = [
      { type: 'stream', points: [new Vector3(0, 12, 0), new Vector3(0, 12, -150), new Vector3(42, 12, -150)], radius: 8, strength: 1 },
      { type: 'thermal', center: new Vector3(-7.5, 0, -58), radius: 8.5, top: 42, strength: 1.9 },
      { type: 'cross', center: new Vector3(0, 12, -80), halfSize: new Vector3(22, 9, 5), dir: new Vector3(1, 0, 0), strength: 0.8 },
      { type: 'downdraft', center: new Vector3(5, 0, -120), radius: 8, top: 30, strength: 0.6 },
    ];
    let now = 1000;
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => now);
    const frame = { flying: true, position: { x: 0, y: 27, z: -15.5 }, velocity: { x: 0, y: 0, z: -11 }, s: 15.5, lateral: 0, palette: pal, herPos: { x: 1176, z: -1038 }, winds };
    map.update(frame);
    const count = (k) => calls.get(k) ?? 0;
    const dashes0 = count('setLineDash'), arcs0 = count('arc');
    // the plane holds still (a hover): the air still animates, at most every 50 ms
    let draws = 0;
    for (let k = 0; k < 20; k++) {
      now += 16;
      const before = count('drawImage');
      map.update(frame);
      if (count('drawImage') > before) draws++;
    }
    expect(draws).toBeGreaterThanOrEqual(5);
    expect(draws).toBeLessThanOrEqual(7); // 320 ms at <= 20 Hz
    expect(count('setLineDash')).toBeGreaterThan(dashes0); // flowing dashes and the sink's dotted edge
    expect(count('arc')).toBeGreaterThan(arcs0);           // thermal rings
    // without winds the still map does not redraw
    const still = { ...frame, winds: null };
    map.update(still); now += 60; map.update(still);
    const d0 = count('drawImage');
    for (let k = 0; k < 10; k++) { now += 16; map.update(still); }
    expect(count('drawImage')).toBe(d0);
    spy.mockRestore();
  });
});
