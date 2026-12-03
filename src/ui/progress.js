// Pure helpers for the journey bar (no DOM). Tested in tests/ui/progress.test.js.

/** Fraction of the way to her, clamped to 0..1 (non-finite counts as 0). */
export function progressOf(distance, total) {
  if (!(total > 0) || !Number.isFinite(distance)) return 0;
  return Math.min(1, Math.max(0, distance / total));
}

/** Frame-rate independent exponential ease of `cur` toward `target` (tau in seconds). */
export function easeToward(cur, target, dt, tau = 0.35) {
  if (!(dt > 0)) return cur;
  const next = cur + (target - cur) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < 1e-5 ? target : next;
}

/** Whole-pixel position of a progress fraction along a track of `width` px. */
export function pixelPos(p, width) {
  return Math.round(Math.min(1, Math.max(0, p)) * Math.max(0, width));
}

/** Whether the bar is shown: flying toward her, not yet arrived (keep-flying hides it). */
export function barVisible(distance, total) {
  return Number.isFinite(distance) && distance < total;
}
