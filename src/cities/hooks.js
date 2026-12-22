// What a city builds in its own way. The world modules ask here first and fall back
// to their own work where the city in play has no hook. All optional:
//   block(blk, r, api)            fill a 'city' block's layout (tiles.js); true when done
//   massing(blk, r, api)          the same for a far block
//   home(blk, r, api)             the houses round the apartment's tower
//   park(blk, r, api)             after the default park layout
//   apartment(b) / plazaCafe(b)   dress those two landmark records
//   street(tile, g, r, api)       extra furniture along a street segment (tile.extras)
//   plaza(tile, api)              extra furniture in her plaza
//   building*(b, F, P, C, api)    draw a record that has a `form` (buildings.js)
//   crown(b, F, P, lod)           on top of a record that has a `crown`; crownColliders(b, add)
//   extra(e, P, C, pools, lod)    draw one of tile.extras
//   extraColliders(e, add)        and what it is to a paper plane
//   lamp(L, P, pools), strings(l, P)   instead of props.js's own
//   bridge(P, pools, x, lod, api) instead of ground.js's stone bridge
//   blockGround(P, blk, rect, lod) over the paving inside a city block
import { CITY } from './index.js';
import { newyorkHooks } from './newyork/index.js';
import { kyotoHooks } from './kyoto/index.js';

const ALL = { newyork: newyorkHooks, kyoto: kyotoHooks };
export const HOOKS = ALL[CITY.id] ?? {};
