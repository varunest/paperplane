// DEV ONLY: the pigeon in the studio (dev/cast.mjs dev/cast/bird/birdStudio.js out.jpg '[...]').
//   t 0-1 standing   1-2 the wings opening from the fold   2-3 open   3-4 closing   5-7 walking   8-9 a flap in place
import { preloadCast } from '../../../src/story/cast/assets.js';
import { createModelBird, wingbeat } from '../../../src/story/cast/bird.js';

const NAME = new URLSearchParams(globalThis.location?.search).get('mod')?.includes('obin') ? 'robin' : 'pigeon';
const s = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export async function studio({ scene, soft }, name = NAME) {
  const b = createModelBird(await preloadCast(name), { soft, robin: name === 'robin' });
  scene.add(b.root);
  const w = {};
  return {
    focus: [-0.03, 0.15, 0], dist: 0.75,
    update(t, dt) {
      const p = b.pose;
      p.fold = 1 - s(1, 2, t) + s(3, 4, t);
      p.flap = 0.12; p.fan = s(1, 2, t) - s(3, 4, t);
      const walking = s(4.9, 5.1, t) - s(6.9, 7.1, t);
      p.step = walking; p.walk = Math.max(0, Math.min(t, 7) - 5) * 0.4;
      p.from.x = -Math.max(0, Math.min(t, 7) - 5) * 0; p.head.yaw = 0;
      if (t > 8) { wingbeat((t - 8) * 7, 1, w); Object.assign(p, { fold: w.fold, flap: w.flap, hand: w.hand, twist: w.twist, sweep: w.sweep, fan: 0.9 }); }
      b.update(dt);
    },
  };
}
