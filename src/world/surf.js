// Surface kinds: what a vertex is made of. Written with Geo.surf(kind, a, b, c),
// drawn by the `props` material (shaders/surface.js). No imports: anyone may use it.
//
//   P.surf(SURF.STONE, 40).color(rgb); P.box(...); P.surf(0);
//
// It stays set until the next surf(); foliage cards ignore it.
//
// Parameters (bytes, 0..255) by kind:
//   PLAIN    -                         a little tone and roughness variation
//   ASPHALT  a: street axis  b: extra wetness
//   WALK     a: street axis (0: a yard)  slabs, a stone kerb, dirt at the wall
//   SETTS    a: street axis  b: extra wetness
//   PAINT    a: street axis  b, c: 0..255 across the mark (its edges chip)
//   LAWN     b: wear (255 = trodden earth)
//   GRAVEL   b: 255 at the border (spills into the grass)
//   WOOD     a: grain direction, yaw / pi * 255 (0: vertical)  b: board width, cm (0: one board)
//   METAL    a: metalness (0: painted)  b: roughness (0: the default, 115)
//   ROOF     a: 0 bitumen sheets, 1 gravel, 2 pale membrane
//   CLAY     -                         terracotta, weathered
//   STONE    a: course height, cm (0: a carved piece)
//   FLAGS    b: extra wetness          a stone flag (the joints are geometry)
//   GLASS    -                         a lamp glass: brightest at its heart
//   FABRIC   -                         canvas: woven, lit through by a low sun
//   IRONWORK a, b: 0..255 across the lid: a cast manhole cover
export const SURF = Object.freeze({
  PLAIN: 0, ASPHALT: 1, WALK: 2, SETTS: 3, PAINT: 4, LAWN: 5, GRAVEL: 6, WOOD: 7,
  METAL: 8, ROOF: 9, CLAY: 10, STONE: 11, FLAGS: 12, GLASS: 13, FABRIC: 14, IRONWORK: 15,
});
/** Street axis parameter: which way the street under this vertex runs. */
export const AXIS = Object.freeze({ NONE: 0, Z: 1, X: 2, CROSS: 3 });
