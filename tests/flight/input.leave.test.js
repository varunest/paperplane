import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Minimal DOM-ish globals for node: window and document as EventTargets.
let now = 0;
function ev(type, props = {}) { return Object.assign(new Event(type), props); }

describe('input release (I2)', () => {
  let win, doc;
  beforeEach(() => {
    now = 0;
    win = new EventTarget();
    Object.assign(win, { innerWidth: 1000, innerHeight: 800 });
    doc = new EventTarget();
    doc.documentElement = new EventTarget();
    doc.visibilityState = 'visible';
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function setup() {
    const { createInput } = await import('../../src/flight/input.js');
    const input = createInput({ style: {} });
    // cursor at the bottom edge: full dive
    win.dispatchEvent(ev('pointermove', { clientX: 500, clientY: 800, pointerType: 'mouse' }));
    let r;
    for (let i = 0; i < 60; i++) { now += 1000 / 60; r = input.read(); }
    expect(r.pitch).toBeLessThan(-0.9);
    return input;
  }

  const settle = (input, seconds) => {
    let r, first = null;
    for (let i = 0; i < Math.round(seconds * 60); i++) { now += 1000 / 60; r = input.read(); if (!first) first = r; }
    return { first, last: r };
  };

  for (const [name, fire] of [
    ['pointerleave on the document', (w, d) => d.documentElement.dispatchEvent(ev('pointerleave'))],
    ['window blur', (w) => w.dispatchEvent(ev('blur'))],
    ['tab hidden', (w, d) => { d.visibilityState = 'hidden'; d.dispatchEvent(ev('visibilitychange')); }],
  ]) {
    it(`eases steering to neutral on ${name}, without a jerk`, async () => {
      const input = await setup();
      fire(win, doc);
      const { first, last } = settle(input, 0.6);
      expect(first.pitch).toBeLessThan(-0.6);        // no instant snap
      expect(Math.abs(last.pitch)).toBeLessThan(0.05); // neutral within ~0.3-0.6 s
      expect(Math.abs(last.yaw)).toBeLessThan(0.05);
    });
  }

  it('moving the mouse back in resumes steering', async () => {
    const input = await setup();
    doc.documentElement.dispatchEvent(ev('pointerleave'));
    settle(input, 0.6);
    win.dispatchEvent(ev('pointermove', { clientX: 1000, clientY: 400, pointerType: 'mouse' }));
    const { last } = settle(input, 0.5);
    expect(last.yaw).toBeGreaterThan(0.9);
  });
});

describe('input arm at handover (M4)', () => {
  let win, doc;
  beforeEach(() => {
    now = 0;
    win = new EventTarget();
    Object.assign(win, { innerWidth: 1000, innerHeight: 800 });
    doc = new EventTarget();
    doc.documentElement = new EventTarget();
    doc.visibilityState = 'visible';
    vi.stubGlobal('window', win);
    vi.stubGlobal('document', doc);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('eases steering in after arm(), even with the cursor at the edge after a long launch', async () => {
    const { createInput, ARM_RAMP } = await import('../../src/flight/input.js');
    const input = createInput({ style: {} });
    // the player clicked "throw" low on the screen, then 6 s of launch with no read()
    win.dispatchEvent(ev('pointermove', { clientX: 500, clientY: 800, pointerType: 'mouse' }));
    now += 6000;
    input.arm();
    now += 1000 / 60;
    const first = input.read();
    expect(Math.abs(first.pitch)).toBeLessThan(0.01); // no jump at handover
    let prev = first.pitch, r;
    const frames = Math.round((ARM_RAMP + 0.6) * 60);
    for (let i = 0; i < frames; i++) {
      now += 1000 / 60;
      r = input.read();
      expect(r.pitch).toBeLessThanOrEqual(prev + 1e-9); // monotonic ease toward the dive
      expect(prev - r.pitch).toBeLessThan(0.06);        // small steps, no jerk
      prev = r.pitch;
    }
    expect(r.pitch).toBeLessThan(-0.9); // full authority afterwards
  });
});
