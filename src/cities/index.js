// The cities one can fly over, and the one being flown.
//
// A city is a plain data record (this folder, no three.js, no world imports) plus,
// if it does not build like the first one, a set of hooks (hooks.js): its own block
// layouts, buildings and street furniture. Every city shares the street grid, the
// guide route and the wind rules, so the flight, the map and the story work anywhere.
//
// To add one: write <id>.js (see brownstone.js for every field), list it in CITIES,
// and give it hooks in hooks.js if its buildings need geometry of their own.
//
// The city is fixed for the life of the page: the layout caches and the shaders are
// built for it. Choosing another one stores it and reloads (cityUrl, below).
import { brownstone } from './brownstone.js';
import { newyork } from './newyork.js';
import { kyoto } from './kyoto.js';

export const CITIES = [brownstone, newyork, kyoto];
export const DEFAULT_CITY = CITIES[0].id;

export const cityById = (id) => CITIES.find((c) => c.id === id) ?? null;

const KEY = 'paperplane.city.v1';

/** Which city this page flies: the test/tool override, then ?city=, then the last choice, then the first. */
function currentId() {
  if (cityById(globalThis.__PAPERPLANE_CITY)) return globalThis.__PAPERPLANE_CITY;
  const search = globalThis.location?.search ?? '';
  const asked = new URLSearchParams(search).get('city');
  if (cityById(asked)) return asked;
  try {
    const kept = globalThis.localStorage?.getItem(KEY);
    if (cityById(kept)) return kept;
  } catch { /* storage blocked: the first city */ }
  return DEFAULT_CITY;
}

/** The city being flown. */
export const CITY = cityById(currentId());

/** Remember a choice for the next visit. */
export function keepCity(id) {
  try { globalThis.localStorage?.setItem(KEY, id); } catch { /* only this visit, by the address */ }
}

/** This page's address with another city in it (everything else in the query stays). */
export function cityUrl(id, href = globalThis.location?.href ?? 'http://localhost/') {
  const u = new URL(href);
  u.searchParams.set('city', id);
  return u.toString();
}
