import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { loadProgress, saveRun, loadMuted, saveMuted, _resetMemory } from '../../src/ui/storage.js';

function fakeStorage(overrides = {}) {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    _m: m,
    ...overrides,
  };
}

describe('storage', () => {
  beforeEach(() => { _resetMemory(); vi.stubGlobal('localStorage', fakeStorage()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('missing key gives defaults', () => {
    expect(loadProgress()).toEqual({ best: 0, delivered: false });
  });

  it('garbage JSON gives defaults', () => {
    localStorage.setItem('paperplane.progress.v1', '{not json');
    expect(loadProgress()).toEqual({ best: 0, delivered: false });
    localStorage.setItem('paperplane.progress.v1', '{"best":"x","delivered":"yes"}');
    expect(loadProgress()).toEqual({ best: 0, delivered: false });
  });

  it('setItem throwing does not throw and returns the computed value', () => {
    vi.stubGlobal('localStorage', fakeStorage({ setItem() { throw new Error('quota'); } }));
    let r;
    expect(() => { r = saveRun({ distance: 120, delivered: true }); }).not.toThrow();
    expect(r).toEqual({ best: 120, delivered: true });
  });

  it('keeps accumulating best in memory when setItem fails', () => {
    vi.stubGlobal('localStorage', fakeStorage({ setItem() { throw new Error('quota'); } }));
    saveRun({ distance: 100 });
    expect(saveRun({ distance: 50 }).best).toBe(100);
    expect(loadProgress().best).toBe(100);
    expect(saveRun({ distance: 200 }).best).toBe(200);
  });

  it('getItem throwing or missing localStorage falls back', () => {
    vi.stubGlobal('localStorage', fakeStorage({ getItem() { throw new Error('blocked'); } }));
    expect(loadProgress()).toEqual({ best: 0, delivered: false });
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    expect(saveRun({ distance: 5 })).toEqual({ best: 5, delivered: false });
  });

  it('best only increases', () => {
    saveRun({ distance: 300 });
    expect(saveRun({ distance: 100 }).best).toBe(300);
    expect(saveRun({ distance: 450 }).best).toBe(450);
    expect(loadProgress().best).toBe(450);
  });

  it('delivered sticks', () => {
    saveRun({ distance: 10, delivered: true });
    expect(saveRun({ distance: 20, delivered: false }).delivered).toBe(true);
    expect(loadProgress().delivered).toBe(true);
  });

  it('mute persists and is guarded', () => {
    expect(loadMuted()).toBe(false);
    saveMuted(true);
    expect(loadMuted()).toBe(true);
    vi.stubGlobal('localStorage', fakeStorage({ setItem() { throw new Error('x'); }, getItem() { throw new Error('x'); } }));
    expect(() => saveMuted(true)).not.toThrow();
    expect(loadMuted()).toBe(false);
  });
});

describe('storage blocked outright (M3)', () => {
  let desc;
  beforeEach(() => {
    desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    _resetMemory();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
  });
  afterEach(() => {
    delete globalThis.localStorage;
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
    _resetMemory();
  });

  it('best and delivered still accumulate within the session', () => {
    saveRun({ distance: 600 });
    expect(saveRun({ distance: 300 }).best).toBe(600);
    expect(loadProgress().best).toBe(600);
    saveRun({ distance: 2000, delivered: true });
    saveRun({ distance: 100 });
    expect(loadProgress()).toEqual({ best: 2000, delivered: true });
  });
});
