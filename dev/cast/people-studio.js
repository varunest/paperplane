// DEV ONLY: the modelled men in the studio, moving. (dev/cast.mjs dev/cast/thrower.js ...)
import { preloadCast } from '../../src/story/cast/assets.js';
import { createModelPerson, STYLE } from '../../src/story/cast/person.js';
export const make = (name, direct) => async function studio({ scene, THREE, soft }) {
  const a = await preloadCast(name);
  let seed = 7; Math.random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const p = createModelPerson(a, { material: soft, name, ...STYLE[name] });
  scene.add(p.root);
  window.__p = p;
  const d = direct?.(p, THREE);
  return { focus: [0, 0.9, 0], dist: 4, update(t, dt) { d?.(t); p.update(dt); } };
};
/** Arms at the sides, hands turned in. */
export const hang = (p) => { for (const A of Object.values(p.arms)) { A.aim.fingers.set(0.05 * A.side, -1, 0.16); A.aim.palm.set(-A.side, 0, -0.25); A.aim.w = 1; } };
