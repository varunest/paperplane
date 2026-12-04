import { describe, it, expect } from 'vitest';
import { chooseVignette, VIGNETTE_IDS, vignetteOptions } from '../../src/story/vignettes.js';
import { captions } from '../../src/content/captions.js';
import { mulberry32 } from '../../src/core/rng.js';

const SURFACES = ['street', 'park', 'water', 'roof', 'tree', 'fountain', 'pond', 'cafe', 'balcony'];

describe('chooseVignette', () => {
  it('returns an id that has captions, for every surface and many rolls', () => {
    for (const surface of [...SURFACES, undefined, 'mystery']) {
      const r = mulberry32(42);
      for (let i = 0; i < 50; i++) {
        const id = chooseVignette(surface, r);
        expect(Object.keys(captions)).toContain(id);
        expect(Array.isArray(captions[id])).toBe(true);
        expect(captions[id].length).toBeGreaterThan(0);
      }
    }
  });

  it('is deterministic for the same rand stream', () => {
    for (const surface of SURFACES) {
      const a = mulberry32(7), b = mulberry32(7);
      const seqA = Array.from({ length: 20 }, () => chooseVignette(surface, a));
      const seqB = Array.from({ length: 20 }, () => chooseVignette(surface, b));
      expect(seqA).toEqual(seqB);
    }
  });

  it('maps surfaces sensibly', () => {
    const seen = (surface) => {
      const r = mulberry32(3);
      return new Set(Array.from({ length: 200 }, () => chooseVignette(surface, r)));
    };
    expect([...seen('street')].sort()).toEqual(['dog', 'pigeon']);
    // the tree scene needs a real tree to catch the letter (no tree conjured on a lawn)
    expect([...seen('park')].sort()).toEqual(['dog', 'pigeon']);
    expect([...seen('tree')]).toEqual(['tree']);
    expect([...seen('water')]).toEqual(['fountain']);
    expect([...seen('fountain')]).toEqual(['fountain']);
    expect([...seen('pond')]).toEqual(['pond']);
    expect([...seen('cafe')]).toEqual(['cafeTable']);
    expect([...seen('balcony')].sort()).toEqual(['pigeon', 'windowCleaner']);
    expect([...seen('roof')]).toEqual(['pigeon']);
  });

  it('a landing in the park pond always gets the pond ending', () => {
    expect(chooseVignette('pond')).toBe('pond');
    expect(chooseVignette('pond', () => 0.99)).toBe('pond');
    expect(VIGNETTE_IDS).toContain('pond');
    expect(captions.pond.length).toBe(3);
  });

  it('works with Math.random and with no rand at all', () => {
    expect(Object.keys(captions)).toContain(chooseVignette('street', Math.random));
    expect(Object.keys(captions)).toContain(chooseVignette('street'));
  });

  it('has at least 6 distinct vignette ids, all captioned', () => {
    expect(VIGNETTE_IDS.length).toBeGreaterThanOrEqual(6);
    for (const id of ['dog', 'pigeon', 'fountain', 'windowCleaner', 'cafeTable', 'tree']) {
      expect(VIGNETTE_IDS).toContain(id);
    }
    for (const id of VIGNETTE_IDS) expect(captions[id]).toBeDefined();
    const all = new Set(SURFACES.flatMap((s) => vignetteOptions(s)));
    expect(all.size).toBeGreaterThanOrEqual(6);
  });
});
