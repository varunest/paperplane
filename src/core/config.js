// Shared constants. Y is up, units are meters. The route starts at s=0 (the
// apartment window) and heads roughly toward -Z.

import { CITY } from '../cities/index.js';

export const SEED = 1207;                 // same city every run
export const HER_DISTANCE = 2000;         // m along the path to her plaza
export const APPROACH_START = 1950;       // final-approach assist begins here

export const CHUNK_LENGTH = 80;           // m of path per world chunk
export const CHUNKS_AHEAD = 8;
export const CHUNKS_BEHIND = 2;

export const CORRIDOR_HALF_WIDTH = 140;   // m either side of the guide route (playable band)
export const LAUNCH_HEIGHT = CITY.launchHeight;          // apartment window height, m
export const TURN_BACK_ANGLE = (110 * Math.PI) / 180; // heading this far from the guide gets eased back
export const GRID = { blockA: 90, blockB: 60, street: 24 }; // m
