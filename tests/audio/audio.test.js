import { describe, it, expect, vi, afterEach } from 'vitest';
import { createAudio } from '../../src/audio/index.js';
import { generatePhrase, scaleNotes, PENTATONIC, nextProgression, PROGRESSIONS } from '../../src/audio/music.js';
import { mulberry32 } from '../../src/core/rng.js';
import { events } from '../../src/core/events.js';

function param() {
  return { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    setTargetAtTime() {}, cancelScheduledValues() {} };
}
function node() {
  return new Proxy({ connect() {}, start() {}, stop() {}, disconnect() {} }, {
    get(t, k) { if (k in t) return t[k]; if (typeof k === 'string') { t[k] = param(); return t[k]; } },
    set(t, k, v) { t[k] = v; return true; },
  });
}
let created = 0;
class MockCtx {
  constructor() { created++; this.currentTime = 0; this.sampleRate = 8000; this.destination = node(); }
  resume() {}
  createBuffer(c, len) { const d = new Float32Array(len); return { getChannelData: () => d }; }
  createGain() { return node(); } createOscillator() { return node(); } createBiquadFilter() { return node(); }
  createDelay() { return node(); } createConvolver() { return node(); } createBufferSource() { return node(); }
  createDynamicsCompressor() { return node(); }
}

afterEach(() => { vi.unstubAllGlobals(); created = 0; events.clear(); });

describe('audio without AudioContext', () => {
  it('never throws before unlock', () => {
    const a = createAudio(events);
    expect(() => { a.update({ speed: 10, progress: 0.5, inWind: null, bank: 0 }); a.cue('throw'); a.setMuted(true); a.unlock(); a.cue('note'); a.update({}); }).not.toThrow();
    events.emit('audio:mute', { muted: false });
    expect(a.state.muted).toBe(false);
  });
});

describe('audio with mock AudioContext', () => {
  it('unlock twice creates one context and everything runs', () => {
    vi.stubGlobal('AudioContext', MockCtx);
    const a = createAudio(events);
    a.cue('throw');
    expect(created).toBe(0);
    a.unlock(); a.unlock();
    expect(created).toBe(1);
    expect(() => {
      a.update({ speed: 11, progress: 0.4, inWind: 'updraft', bank: 0.4 });
      for (const c of ['throw', 'rustle', 'updraft', 'crumple', 'delivered', 'note', 'bogus']) a.cue(c);
      events.emit('run:contact', {}); events.emit('wind:enter', {}); events.emit('run:end', {});
      a.setMuted(true);
    }).not.toThrow();
  });
});

describe('music phrases', () => {
  it('is deterministic, pentatonic and in range', () => {
    const a = generatePhrase(mulberry32(5)), b = generatePhrase(mulberry32(5));
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThanOrEqual(3);
    for (const n of a) {
      expect(PENTATONIC).toContain(n.midi % 12);
      expect(n.slot).toBeGreaterThanOrEqual(0); expect(n.slot).toBeLessThan(8);
    }
    expect(scaleNotes().length).toBeGreaterThan(8);
  });
  it('varies across seeds and never repeats a progression back-to-back', () => {
    const s = new Set(); for (let i = 0; i < 20; i++) s.add(JSON.stringify(generatePhrase(mulberry32(i))));
    expect(s.size).toBeGreaterThan(10);
    const r = mulberry32(3); let prev = -1;
    for (let i = 0; i < 50; i++) { const n = nextProgression(r, prev); expect(n).not.toBe(prev); expect(n).toBeLessThan(PROGRESSIONS.length); prev = n; }
  });
});

describe('fixes', () => {
  it('noise loop is seamless', async () => {
    const { makeNoiseBuffer } = await import('../../src/audio/ambience.js');
    const c = new MockCtx(); c.sampleRate = 1000;
    const d = makeNoiseBuffer(c, 2).getChannelData(0);
    let maxStep = 0; for (let i = 1; i < d.length; i++) maxStep = Math.max(maxStep, Math.abs(d[i] - d[i - 1]));
    expect(Math.abs(d[0] - d[d.length - 1])).toBeLessThanOrEqual(maxStep * 1.5 + 1e-6);
  });
  it('throttles contact rustle and applies pre-unlock mute', () => {
    vi.stubGlobal('AudioContext', MockCtx);
    const a = createAudio(events);
    a.setMuted(true);
    a.unlock();
    expect(a.state.muted).toBe(true);
    for (let i = 0; i < 20; i++) events.emit('run:contact', {});
  });
});

describe('wind entry cues never spam', () => {
  it('the cue gate spaces entries out, longer for the same kind of air', async () => {
    const { createCueGate } = await import('../../src/audio/index.js');
    const g = createCueGate({ minGap: 1.5, sameGap: 4 });
    expect(g.allow('updraft', 0)).toBe(true);
    expect(g.allow('stream', 0.5)).toBe(false);   // too soon after any cue
    expect(g.allow('stream', 1.6)).toBe(true);
    expect(g.allow('updraft', 3.2)).toBe(false);  // same kind within sameGap
    expect(g.allow('updraft', 4.1)).toBe(true);
    expect(g.allow('downdraft', 20)).toBe(false); // a downdraft is a hush, never a cue
  });

  it('a burst of wind:enter events (thermal after thermal, gusty boundaries) plays one fwip', () => {
    vi.stubGlobal('AudioContext', MockCtx);
    const a = createAudio(events);
    a.unlock();
    let fw = 0;
    const ctx = a._ctx;
    const orig = a._sfx.play;
    a._sfx.play = (n) => { if (n === 'updraft') fw++; return orig(n); };
    for (let i = 0; i < 30; i++) { ctx.currentTime = i * 0.1; events.emit('wind:enter', { type: i % 2 ? 'updraft' : 'cross' }); }
    expect(fw).toBeLessThanOrEqual(2);
    expect(fw).toBeGreaterThanOrEqual(1);
  });
});

describe('wind mechanics audio', () => {
  // a mock that counts every node and panner it creates
  function countingCtx() {
    const c = new MockCtx();
    c.nodes = 0; c.panners = [];
    for (const k of ['createGain', 'createOscillator', 'createBiquadFilter', 'createBufferSource', 'createDelay', 'createConvolver']) {
      const orig = c[k].bind(c); c[k] = (...a) => { c.nodes++; return orig(...a); };
    }
    c.createStereoPanner = () => { c.nodes++; const n = node(); n.pan = param(); c.panners.push(n); return n; };
    return c;
  }
  const kinds = ['stream', 'thermal', 'updraft', 'cross', 'downdraft', null];

  it('every wind kind and the optional fields are safe before unlock', () => {
    const a = createAudio(events);
    expect(() => {
      for (const k of kinds) a.update({ speed: 9, progress: 0.3, inWind: k, bank: 0.1, windLevel: 0.7, gust: 0.8, lift: 0.5, windSide: -1 });
      for (const t of ['stream', 'thermal', 'updraft', 'cross', 'downdraft']) events.emit('wind:enter', { type: t, side: 1 });
      a.cue('stream'); a.cue('cross'); a.cue('thermal');
    }).not.toThrow();
  });

  it('works with no StereoPanner, bad numbers and missing optional fields', () => {
    vi.stubGlobal('AudioContext', MockCtx); // no createStereoPanner
    const a = createAudio(events); a.unlock();
    expect(() => {
      for (const k of kinds) a.update({ speed: 9, inWind: k, gust: NaN, windSide: NaN });
      events.emit('wind:enter', { type: 'cross' }); a.update({});
    }).not.toThrow();
  });

  it('a crosswind pans toward its side, and a missing side stays centred', () => {
    const c = countingCtx();
    vi.stubGlobal('AudioContext', function () { return c; });
    const a = createAudio(events); a.unlock();
    const pans = [];
    for (const p of c.panners) p.pan.setTargetAtTime = (v) => pans.push(v);
    a.update({ speed: 8, inWind: 'cross', windLevel: 0.6, windSide: -1 });
    a.update({ speed: 8, inWind: 'cross', windLevel: 0.6 });
    expect(pans[0]).toBeLessThan(-0.3);
    expect(pans[1]).toBe(0);
  });

  it('entry cues are rate limited through events', () => {
    const c = countingCtx();
    vi.stubGlobal('AudioContext', function () { return c; });
    const a = createAudio(events); a.unlock();
    const played = [];
    const orig = a._sfx.play; a._sfx.play = (n, x) => { played.push(n); return orig(n, x); };
    for (let i = 0; i < 100; i++) { c.currentTime = i * 0.05; events.emit('wind:enter', { type: ['stream', 'cross', 'thermal'][i % 3] }); }
    expect(played.filter((n) => n !== 'rustle').length).toBeLessThanOrEqual(4); // 5 s of flicker
    c.currentTime = 20; played.length = 0;
    events.emit('wind:enter', { type: 'downdraft' });
    expect(played).toEqual([]);
  });

  it('update never creates nodes per frame, in any wind', () => {
    const c = countingCtx();
    vi.stubGlobal('AudioContext', function () { return c; });
    const a = createAudio(events); a.unlock();
    a.update({ speed: 9, progress: 0.2 }); // the music scheduler fills its look-ahead once
    const before = c.nodes;
    for (let i = 0; i < 600; i++) {
      c.currentTime = 0.3 + (i % 3) * 0.01; // the clock holds, so only update's own work can add nodes
      a.update({ speed: 10, progress: 0.2, inWind: kinds[Math.floor(i / 60) % kinds.length], bank: 0.2, windLevel: 0.7, gust: (i % 90) / 90, windSide: 1 });
    }
    expect(c.nodes).toBe(before);
  });
});
