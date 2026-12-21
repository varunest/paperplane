// Quality auto-drop: if the average frame time over a window stays above the
// threshold, step the level down (2 = full, 1 = reduced, 0 = minimal, and if even
// that is too slow, level 0 at a lower render scale). Never
// steps back up (avoids oscillation), so it must only judge steady play:
// a warm-up ignores load and shader-compile hitches, and hold(seconds) lets the
// caller ignore cinematics, the title, and the frames after a world rebuild.
//
// Two speeds. A device a little too slow gets the whole window, so a busy corner
// passes without a change. One that is far too slow (`urgent`) is helped after a
// second, and one that is hopeless at this level (over twice that) goes straight to
// level 0, since a level is worth a third of the frame at most. The quick verdict leaves out
// the longest frame: a single hitch must never look like a slow device.
export function createQuality({ threshold = 0.020, window = 2, warmup = 3, start = 2, urgent = 0.028, urgentWindow = 1, settle = 0.5 } = {}) {
  let level = start;
  let renderScale = 1;
  let warm = 0;
  let held = 0;
  let acc = 0;
  let n = 0;
  let longest = 0;
  const clear = () => { acc = 0; n = 0; longest = 0; };
  function drop(steps) {
    if (level > 0) level = Math.max(0, level - steps);
    else if (renderScale === 1) renderScale = 0.75;
    else return false;
    held = Math.max(held, settle); // new targets and shadow maps: a hitch of our own making
    return true;
  }
  return {
    get level() { return level; },
    /** Render scale of the 3D frame: 1, or 0.75 as the last resort under level 0. */
    get renderScale() { return renderScale; },
    /** Ignore frames for the next `seconds` (and drop the partial window). */
    hold(seconds) {
      if (!(seconds > 0)) return;
      held = Math.max(held, seconds);
      clear();
    },
    /** Feed one frame's dt (seconds). Returns true when the level (or the render scale) changed. */
    sample(dt) {
      if (!(dt > 0)) return false;
      if (warm < warmup) { warm += dt; return false; }
      if (held > 0) { held -= dt; return false; }
      acc += dt; n++;
      longest = Math.max(longest, dt);
      if (acc >= Math.min(urgentWindow, window) && n > 3) {
        const pace = (acc - longest) / (n - 1);
        if (pace > urgent) { clear(); return drop(pace > 2.2 * urgent ? 2 : 1); }
      }
      if (acc < window) return false;
      const avg = acc / n;
      clear();
      return avg > threshold && drop(1);
    },
  };
}
