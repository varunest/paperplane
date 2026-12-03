// The paper map must draw exactly the blocks the world builds: compare its
// classification with world/tiles.js blockLayout over the corridor to past her.
import { describe, it, expect } from 'vitest';
import { mapBlockKind } from '../../src/ui/mapCore.js';
import { blockLayout } from '../../src/world/tiles.js';

describe('paper map / world parity', () => {
  it('kind and clipped rect match tiles.js blockLayout for every block along the route', () => {
    let checked = 0;
    const kinds = new Set();
    for (let j = -2; j <= 11; j++) {
      for (let i = -4; i <= 18; i++) {
        const w = blockLayout(i, j), m = mapBlockKind(i, j);
        expect(m.kind, `block ${i},${j}`).toBe(w.kind);
        expect(m.rect, `block ${i},${j}`).toEqual(w.rect);
        kinds.add(m.kind);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(250);
    // the sample covers every common kind ('plaza' only if a block is swallowed whole; checked when present)
    for (const k of ['home', 'city', 'massing', 'park']) expect(kinds.has(k), k).toBe(true);
  }, 60000);
});
