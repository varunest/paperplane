// The start screen is up before the game is: what it needs must stay light, and the
// still behind it must exist for every city.
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { CITIES } from '../../src/cities/index.js';

const root = resolve(import.meta.dirname, '../..');

/** Every module a file pulls in with static imports. */
function reach(file, seen = new Set()) {
  if (seen.has(file)) return seen;
  seen.add(file);
  for (const [, id] of readFileSync(file, 'utf8').matchAll(/^import\s(?:[^'"]*?from\s)?['"]([^'"]+)['"]/gm)) {
    if (!id.startsWith('.')) seen.add(id);
    else if (id.endsWith('.js')) reach(resolve(dirname(file), id), seen);
  }
  return seen;
}

describe('start screen', () => {
  it('does not wait for three.js or the world', () => {
    const all = [...reach(resolve(root, 'src/boot.js'))];
    expect(all.some((f) => f.endsWith('src/ui/title.js'))).toBe(true); // the walk works
    expect(all.filter((f) => f === 'three' || /src\/(world|main)/.test(f))).toEqual([]);
  });

  it('has a still of every city, and index.html knows them all', () => {
    const html = readFileSync(resolve(root, 'index.html'), 'utf8');
    const ids = JSON.parse(html.match(/var ids = (\[[^\]]*\])/)[1].replaceAll("'", '"'));
    expect(ids).toEqual(CITIES.map((c) => c.id));
    for (const id of ids) expect(existsSync(resolve(root, `public/start/${id}.webp`)), id).toBe(true);
  });
});
