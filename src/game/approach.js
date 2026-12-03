// The final-approach assist (C1). Near her (s >= APPROACH_START) the flight's
// delivery assist steers the plane onto her tote, but only once the plane is in
// her plaza's lane: from a parallel street (lateral ~ +-114 m) the pull would
// cut diagonally across a block of buildings. Off the lane, the player flies on
// and the delivery triggers abreast of her (s >= HER_DISTANCE) as before.
// Pure (no DOM); main.js and scripts/sim-difficulty.mjs share it.
import { PLAZA } from '../world/districts.js';

/** Is a guide lateral offset inside her plaza's lane (open air to her bench)? */
export const inHerLane = (lateral) => Number.isFinite(lateral) && Math.abs(lateral) < PLAZA.halfWidth;

/**
 * flight: {setAssistTarget(Vector3|null)}; bagPos: her tote (fixed; cached by the caller).
 * begin(st) at the approach, update(st) every approach frame, reset() off it.
 */
export function createApproachAssist(flight, bagPos) {
  let on = false;
  return {
    get on() { return on; },
    begin(st) { on = false; this.update(st); },
    update(st) {
      if (!on && st && inHerLane(st.lateral)) { flight.setAssistTarget(bagPos); on = true; }
    },
    reset() { on = false; },
  };
}
