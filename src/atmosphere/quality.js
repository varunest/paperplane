// Quality auto-drop: if the average frame time over a window stays above the
// threshold, step the level down (2 = full, 1 = reduced, 0 = minimal). Never
// steps back up (avoids oscillation), so it must only judge steady play:
// a warm-up ignores load and shader-compile hitches, and hold(seconds) lets the
// caller ignore cinematics, the title, and the frames after a world rebuild.
export function createQuality({ threshold = 0.020, window = 2, warmup = 3, start = 2 } = {}) {
  let level = start;
  let warm = 0;
  let held = 0;
  let acc = 0;
  let n = 0;
  return {
    get level() { return level; },
    /** Ignore frames for the next `seconds` (and drop the partial window). */
    hold(seconds) {
      if (!(seconds > 0)) return;
      held = Math.max(held, seconds);
      acc = 0; n = 0;
    },
    /** Feed one frame's dt (seconds). Returns true when the level changed. */
    sample(dt) {
      if (!(dt > 0)) return false;
      if (warm < warmup) { warm += dt; return false; }
      if (held > 0) { held -= dt; return false; }
      acc += dt; n++;
      if (acc < window) return false;
      const avg = acc / n;
      acc = 0; n = 0;
      if (avg > threshold && level > 0) { level--; return true; }
      return false;
    },
  };
}
