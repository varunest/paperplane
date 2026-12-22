import { describe, it, expect } from 'vitest';
import { CITIES, CITY, DEFAULT_CITY, cityById, cityUrl } from '../../src/cities/index.js';
import { brownstone } from '../../src/cities/brownstone.js';

describe('cities', () => {
  it('flies the first city when nothing was chosen', () => {
    expect(CITY.id).toBe(DEFAULT_CITY);
    expect(cityById('atlantis')).toBeNull();
  });

  it('every city states every field, under its own id', () => {
    expect(new Set(CITIES.map((c) => c.id)).size).toBe(CITIES.length);
    for (const c of CITIES) {
      for (const k of Object.keys(brownstone)) expect(c, `${c.id}.${k}`).toHaveProperty(k);
      expect(c.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(Object.keys(c.life).sort()).toEqual(Object.keys(brownstone.life).sort());
    }
  });

  it('puts the city in the address and keeps the rest of the query', () => {
    expect(cityUrl('kyoto', 'https://x.test/?start=300&city=brownstone')).toBe('https://x.test/?start=300&city=kyoto');
  });
});
