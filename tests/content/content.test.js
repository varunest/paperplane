import { describe, it, expect } from 'vitest';
import { letters } from '../../src/content/letters.js';
import { captions } from '../../src/content/captions.js';

const words = (t) => t.trim().split(/\s+/).filter(Boolean).length;

describe('letters', () => {
  it('has at least 5, each non-empty and at most 90 words', () => {
    expect(letters.length).toBeGreaterThanOrEqual(5);
    for (const l of letters) {
      expect(typeof l).toBe('string');
      expect(words(l)).toBeGreaterThan(10);
      expect(words(l)).toBeLessThanOrEqual(90);
    }
  });
  it('are distinct', () => {
    expect(new Set(letters).size).toBe(letters.length);
  });
});

describe('captions', () => {
  for (const id of ['dog', 'pigeon', 'fountain', 'windowCleaner', 'cafeTable', 'tree']) {
    it(`${id} has at least 2 non-empty variants`, () => {
      expect(Array.isArray(captions[id])).toBe(true);
      expect(captions[id].length).toBeGreaterThanOrEqual(2);
      for (const c of captions[id]) expect(c.trim().length).toBeGreaterThan(0);
    });
  }
  it('keeps the pigeon line verbatim', () => {
    expect(captions.pigeon).toContain("The pigeon read it. He's flattered, but it's not him.");
  });
});
