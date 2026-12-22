/** Deterministic hash -> [0, 1). */
export function hash01(a, b, c = 0) {
  let h = Math.imul((a | 0) ^ 0x2c1b3c6d, 0x9e3779b1) ^ Math.imul((b | 0) + 0x297a2d39, 0x85ebca6b) ^ Math.imul((c | 0) + 0x6b43a9b5, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d);
  h ^= h >>> 12; h = Math.imul(h, 0x297a2d39);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
