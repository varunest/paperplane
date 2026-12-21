import { describe, it, expect, vi } from 'vitest';
import { Vector3 } from 'three';
import { paletteAt } from '../../src/core/palette.js';
import { sunDirection, lightDirection } from '../../src/atmosphere/sky.js';
import { createPost, msaaSamples } from '../../src/atmosphere/post.js';
import { createQuality } from '../../src/atmosphere/quality.js';
import { wrapAround } from '../../src/atmosphere/clouds.js';

describe('sunDirection', () => {
  for (const p of [0, 0.35, 0.5, 0.7, 1]) {
    it(`is a unit vector with y = sin(sunElevation) at progress ${p}`, () => {
      const pal = paletteAt(p);
      const d = sunDirection(pal, new Vector3());
      expect(d.length()).toBeCloseTo(1, 6);
      expect(d.y).toBeCloseTo(Math.sin(pal.sunElevation), 6);
    });
  }
  it('puts the golden-hour sun ahead (-Z) and slightly to the side', () => {
    const d = sunDirection(paletteAt(0), new Vector3());
    expect(d.z).toBeLessThan(-0.8);
    expect(Math.abs(d.x)).toBeGreaterThan(0.1);
    expect(Math.abs(d.x)).toBeLessThan(0.5);
  });
  it('returns a fresh Vector3 without an out argument', () => {
    const d = sunDirection(paletteAt(0));
    expect(d.isVector3).toBe(true);
  });
  it('lightDirection keeps the shadow-casting light above the horizon at blue hour', () => {
    const pal = paletteAt(1);
    expect(pal.sunElevation).toBeLessThan(0);
    const l = lightDirection(pal, new Vector3());
    expect(l.length()).toBeCloseTo(1, 6);
    expect(l.y).toBeGreaterThan(0.1);
  });
});

function mockRenderer(pr = 2) {
  return {
    getPixelRatio: () => pr,
    getSize: (v) => v.set(800, 600),
    toneMappingExposure: 1,
    outputColorSpace: 'srgb',
  };
}
function mockComposer() {
  return { passes: [], addPass(p) { this.passes.push(p); }, setSize: vi.fn(), setPixelRatio: vi.fn(), render: vi.fn() };
}

describe('post resize (Review Focus 5)', () => {
  it('passes the same width/height to composer.setSize and syncs pixel ratio', () => {
    const composer = mockComposer();
    const post = createPost(mockRenderer(2), {}, {}, { makeComposer: () => composer });
    post.resize(1234, 567);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1.75);
    expect(composer.setSize).toHaveBeenLastCalledWith(1234, 567);
    post.resize(300, 200);
    expect(composer.setSize).toHaveBeenLastCalledWith(300, 200);
  });
  it('caps the composer pixel ratio: past 1.75 more pixels only cost', () => {
    const composer = mockComposer();
    const post = createPost(mockRenderer(3), {}, {}, { makeComposer: () => composer });
    post.resize(100, 100);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1.75);
  });
  it('builds render -> bloom -> final chain', () => {
    const composer = mockComposer();
    createPost(mockRenderer(1), {}, {}, { makeComposer: () => composer });
    expect(composer.passes.length).toBe(3);
  });
});

describe('quality auto-drop', () => {
  it('drops a level when the average frame time stays above 20 ms', () => {
    const q = createQuality({ window: 1.5 });
    let changed = 0;
    for (let i = 0; i < 200; i++) if (q.sample(0.025)) changed++;
    expect(q.level).toBeLessThan(2);
    expect(changed).toBeGreaterThan(0);
  });
  it('stays at full quality when frames are fast, and ignores single hitches', () => {
    const q = createQuality({ window: 1.5 });
    for (let i = 0; i < 300; i++) q.sample(i === 50 ? 0.2 : 0.016);
    expect(q.level).toBe(2);
  });
  it('never drops below 0', () => {
    const q = createQuality({ window: 0.5 });
    for (let i = 0; i < 5000; i++) q.sample(0.05);
    expect(q.level).toBe(0);
  });
});

describe('quality reacts quickly, but never to a hitch', () => {
  const run = (q, seconds, dt) => { let t = 0; while (t < seconds) { t += dt; if (q.sample(dt)) return t; } return null; };
  it('a far too slow device is helped after about a second', () => {
    const q = createQuality({ warmup: 0 });
    expect(run(q, 5, 0.035)).toBeLessThan(1.1);
    expect(q.level).toBe(1);
  });
  it('a slightly slow one gets the whole window', () => {
    const q = createQuality({ warmup: 0 });
    expect(run(q, 5, 0.023)).toBeGreaterThan(1.9);
    expect(q.level).toBe(1);
  });
  it('a hopeless one goes straight to level 0', () => {
    const q = createQuality({ warmup: 0 });
    run(q, 5, 0.08);
    expect([q.level, q.renderScale]).toEqual([0, 1]);
  });
  it('one long frame is no slow device', () => {
    const q = createQuality({ warmup: 0 });
    for (let i = 0; i < 2000; i++) q.sample(i % 400 === 50 ? 0.5 : 0.014);
    expect(q.level).toBe(2);
  });
  it('the frames right after its own change are not judged', () => {
    const q = createQuality({ warmup: 0 });
    run(q, 5, 0.035);
    for (let i = 0; i < 4; i++) expect(q.sample(0.12)).toBe(false);
    for (let i = 0; i < 1000; i++) q.sample(0.014);
    expect(q.level).toBe(1);
  });
  it('never climbs back', () => {
    const q = createQuality({ warmup: 0 });
    let last = q.level * 2 + q.renderScale;
    for (let i = 0; i < 6000; i++) {
      q.sample(Math.floor(i / 300) % 2 ? 0.04 : 0.01);
      const now = q.level * 2 + q.renderScale;
      expect(now).toBeLessThanOrEqual(last);
      last = now;
    }
  });
});

describe('last resort below level 0', () => {
  it('lowers the render scale once, only after every level is spent', () => {
    const q = createQuality({ window: 0.5, warmup: 0 });
    const seen = [];
    for (let i = 0; i < 5000; i++) if (q.sample(0.05)) seen.push([q.level, q.renderScale]);
    expect(seen).toEqual([[1, 1], [0, 1], [0, 0.75]]);
  });
  it('reaches the composer as a smaller pixel ratio', () => {
    const composer = mockComposer();
    const post = createPost(mockRenderer(2), {}, {}, { makeComposer: () => composer });
    post.setQuality(0, 0.75);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(0.75);
  });
});

describe('wrapAround', () => {
  it('keeps a value within [c - half, c + half)', () => {
    expect(wrapAround(10, 0, 100)).toBeCloseTo(10);
    expect(wrapAround(130, 0, 100)).toBeCloseTo(-70);
    expect(wrapAround(-130, 0, 100)).toBeCloseTo(70);
    expect(wrapAround(5, 1000, 100)).toBeCloseTo(1005);
  });
});

describe('msaaSamples', () => {
  it('uses 4x MSAA only at full quality on low-DPR screens', () => {
    expect(msaaSamples(2, 1)).toBe(4);
    expect(msaaSamples(2, 2)).toBe(0);
    expect(msaaSamples(1, 1)).toBe(0);
  });
});

describe('post quality', () => {
  it('level 0 renders fewer pixels than the screen has, also on a 1x screen', () => {
    const composer = mockComposer();
    const post = createPost(mockRenderer(1), {}, {}, { makeComposer: () => composer });
    post.setQuality(1);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1);
    post.setQuality(0);
    expect(composer.setPixelRatio.mock.lastCall[0]).toBeLessThan(1);
    expect(composer.setPixelRatio.mock.lastCall[0]).toBeGreaterThan(0.75);
  });
  it('setQuality re-applies size through the composer', () => {
    const composer = mockComposer();
    const post = createPost(mockRenderer(2), {}, {}, { makeComposer: () => composer });
    post.resize(640, 480);
    post.setQuality(0);
    expect(composer.setPixelRatio).toHaveBeenLastCalledWith(1);
    expect(composer.setSize).toHaveBeenLastCalledWith(640, 480);
  });
});

describe('quality hold (main ignores cinematics and rebuilds)', () => {
  it('ignores the first 3 s by default', () => {
    const q = createQuality({ window: 1 });
    for (let i = 0; i < 58; i++) expect(q.sample(0.05)).toBe(false); // 2.9 s of slow frames
    expect(q.level).toBe(2);
  });

  it('a held stretch of slow frames never lowers quality', () => {
    const q = createQuality({ window: 1, warmup: 0 });
    for (let i = 0; i < 300; i++) { q.hold(0.5); q.sample(0.05); }
    expect(q.level).toBe(2);
    // slow frames after the hold do count
    for (let i = 0; i < 10 + 22; i++) q.sample(0.05); // the rest of the hold, then one window
    expect(q.level).toBe(1);
  });

  it('a hold drops the partial window, so one rebuild hitch is forgotten', () => {
    const q = createQuality({ window: 1, warmup: 0, threshold: 0.02 });
    for (let i = 0; i < 30; i++) q.sample(0.016);
    q.sample(0.5);          // the rebuild frame
    q.hold(0.5);
    for (let i = 0; i < 200; i++) q.sample(0.016);
    expect(q.level).toBe(2);
  });
});
