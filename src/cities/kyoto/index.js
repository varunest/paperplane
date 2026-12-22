import * as layout from './layout.js';
import * as build from './build.js';
import * as furniture from './furniture.js';

export const kyotoHooks = { ...layout.hooks, ...build.hooks, ...furniture.hooks };
