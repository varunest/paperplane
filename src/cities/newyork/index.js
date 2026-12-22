import { hooks as layout } from './layout.js';
import { hooks as crowns } from './crowns.js';
import { hooks as street } from './street.js';

export const newyorkHooks = { ...layout, ...crowns, ...street };
