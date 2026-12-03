// Deterministic random numbers. Pure; safe to import anywhere.
import { SEED } from './config.js';

/** mulberry32 PRNG: returns a function producing floats in [0,1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// FNV-1a over a string, then a murmur-style finaliser.
function hashString(str, h = 0x811c9dc5) {
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function fmix(h) {
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * A stream keyed by SEED plus any keys, e.g. rngFor('chunk', 12, 'buildings').
 * Same keys give the same stream every run. For per-run randomness use
 * rngFor('run', Date.now()).
 */
export function rngFor(...keys) {
  let h = hashString(`seed:${SEED}`);
  for (const k of keys) h = hashString(`|${typeof k}:${String(k)}`, h);
  return mulberry32(fmix(h));
}

/** Float in [a, b). */
export const range = (r, a, b) => a + (b - a) * r();
/** Integer in [a, b] inclusive. */
export const irange = (r, a, b) => a + Math.floor(r() * (b - a + 1));
/** Random element of arr. */
export const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
/** True with probability p. */
export const chance = (r, p) => r() < p;
