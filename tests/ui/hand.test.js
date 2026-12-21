import { describe, it, expect } from 'vitest';
import { layoutHand, hasGlyph, flatten, parseStroke, pressure, handHeight } from '../../src/ui/hand.js';
import { letters } from '../../src/content/letters.js';
import { captions } from '../../src/content/captions.js';

const texts = [...letters, ...Object.values(captions).flat()];
const wordsOf = (t) => t.trim().split(/\s+/);

describe('the hand', () => {
  it('has a drawn form for every character in the letters and captions', () => {
    const missing = new Set([...texts.join('')].filter((c) => !/\s/.test(c) && !hasGlyph(c)));
    expect([...missing]).toEqual([]);
  });
  it('sets every word, unchanged and in order, inside the measure at every size', () => {
    for (const t of texts) for (const [width, unit] of [[250, 0.92], [300, 1.12], [500, 1.3]]) {
      const L = layoutHand(t, { width, unit });
      expect(L.words).toEqual(wordsOf(t));
      expect(handHeight(t, { width, unit })).toBeCloseTo(L.height, 6);
      for (const s of L.strokes) for (let i = 0; i < s.x.length; i++) {
        expect(s.x[i] > -8 * unit && s.x[i] < width + 8 * unit).toBe(true);
        expect(s.y[i] > 0 && s.y[i] < L.height).toBe(true);
      }
    }
  });
  it('is one continuous pen path: strokes follow on from each other in arc length', () => {
    const L = layoutHand(letters[0], { width: 480 });
    let at = 0;
    for (const s of L.strokes) { expect(s.start).toBeCloseTo(at, 6); at += s.len; }
    expect(L.total).toBeCloseTo(at, 6);
  });
  it('writes the same letter the same way each time', () => {
    expect(layoutHand(letters[1], { width: 480 })).toEqual(layoutHand(letters[1], { width: 480 }));
  });
  it('keeps a character without a drawn form (a system face draws it)', () => {
    const L = layoutHand('caf\u00e9', { width: 200 });
    expect(L.words).toEqual(['caf\u00e9']);
    expect(L.strokes.some((s) => s.char === '\u00e9')).toBe(true);
  });
  it('passes through its points and presses harder going down', () => {
    const f = flatten(parseStroke('0,10 0,0^ 5,10'));
    expect(f.x.every(Number.isFinite) && f.y.every(Number.isFinite)).toBe(true);
    expect(f.x.at(-1)).toBeCloseTo(5); expect(f.y.at(-1)).toBeCloseTo(10);
    const w = pressure(f.x, f.y);
    expect(w[5]).toBeGreaterThan(w[w.length - 8]);
  });
});
