// Flight input. Interface (Task 2 contract):
//   createInput(canvas) => {read() => {pitch:-1..1, yaw:-1..1}}
// Extra: arm() at each handover; steering authority then eases in over ARM_RAMP.
// pitch +1 = nose up (climb), yaw +1 = turn right.
//
// Mouse: the pointer's position relative to the screen centre steers. A round dead
// zone in the middle means "hold steady"; outside it the response eases in (no jump
// at the edge) with a gentle expo curve. Touch: drag from where the finger landed.
// Keys: WASD / arrows ramp smoothly and override the mouse while held.
// All channels are low-passed in read() so the plane never twitches.

export const DEAD_ZONE = 0.1;    // fraction of the half-screen
const FULL_AT = 0.75;            // full deflection at 75 % of the way to the edge
const EXPO = 0.45;               // 0 = linear, 1 = cubic
const SMOOTH_TAU = 0.12;         // s, low-pass on the output
const KEY_RAMP = 2.8;            // units/s key ramp
const TOUCH_RANGE = 0.22;        // fraction of the shorter screen side for full deflection
export const ARM_RAMP = 0.8;     // s; after arm(), steering authority eases 0 -> 1
export const RELEASE_TAU = 0.1;  // s; when the pointer leaves / the window blurs, the mouse eases to centre
                                 // (with the output low-pass this settles in about 0.3 s, no jerk)

/** Dead zone + expo shaping of one axis. Odd, monotonic, 0 inside the dead zone, 1 at FULL_AT+. */
export function shapeAxis(v) {
  const a = Math.abs(v);
  if (a <= DEAD_ZONE) return 0;
  const t = Math.min(1, (a - DEAD_ZONE) / (FULL_AT - DEAD_ZONE));
  const y = (1 - EXPO) * t + EXPO * t * t * t;
  return Math.sign(v) * y;
}

/** Radial dead zone for a 2D stick: returns shaped {x, y}. */
export function shapeStick(x, y) {
  const r = Math.hypot(x, y);
  if (r <= DEAD_ZONE) return { x: 0, y: 0 };
  const k = shapeAxis(r) / r;
  return { x: Math.max(-1, Math.min(1, x * k)), y: Math.max(-1, Math.min(1, y * k)) };
}

export function createInput(canvas) {
  const target = typeof window !== 'undefined' ? window : null;
  const mouse = { x: 0, y: 0, active: false, away: false };
  const touch = { id: null, x0: 0, y0: 0, x: 0, y: 0 };
  const keys = new Set();
  const keyAxis = { pitch: 0, yaw: 0 };
  const out = { pitch: 0, yaw: 0 };
  let last = performance.now();
  let authority = 1; // 0..1, ramps in after arm()

  const size = () => ({ w: window.innerWidth || 1, h: window.innerHeight || 1 });

  if (target) {
    target.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') {
        if (e.pointerId === touch.id) { touch.x = e.clientX; touch.y = e.clientY; }
        return;
      }
      const { w, h } = size();
      mouse.x = (e.clientX / w) * 2 - 1;
      mouse.y = (e.clientY / h) * 2 - 1;
      mouse.active = true;
      mouse.away = false;
    });
    // Pointer off the page (to the dock, the tab bar...), window blurred or tab hidden:
    // hold steady instead of keeping the last (edge) deflection.
    const release = () => { mouse.away = true; };
    const doc = typeof document !== 'undefined' ? document : null;
    doc?.documentElement?.addEventListener?.('pointerleave', release);
    target.addEventListener('pointerout', (e) => { if (!e.relatedTarget && e.pointerType !== 'touch') release(); });
    doc?.addEventListener?.('visibilitychange', () => {
      if (doc.visibilityState === 'hidden') { release(); keys.clear(); touch.id = null; }
    });
    target.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || touch.id !== null) return;
      touch.id = e.pointerId;
      touch.x0 = touch.x = e.clientX;
      touch.y0 = touch.y = e.clientY;
    });
    const endTouch = (e) => { if (e.pointerId === touch.id) touch.id = null; };
    target.addEventListener('pointerup', endTouch);
    target.addEventListener('pointercancel', endTouch);
    target.addEventListener('keydown', (e) => keys.add(e.key.toLowerCase()));
    target.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
    target.addEventListener('blur', () => { keys.clear(); touch.id = null; release(); });
  }
  // keep the page from scrolling under a steering finger
  if (canvas?.style) canvas.style.touchAction = 'none';

  const approach = (cur, goal, maxStep) => cur + Math.max(-maxStep, Math.min(maxStep, goal - cur));

  return {
    /**
     * Call at each handover to flight: read() has not run during the launch,
     * so the first read must not take a stale step, and wherever the pointer
     * happens to be, steering eases in instead of pitching or banking at once.
     */
    arm() {
      last = performance.now();
      out.pitch = 0;
      out.yaw = 0;
      authority = 0;
    },

    read() {
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;

      if (mouse.away) {
        const k = Math.exp(-dt / RELEASE_TAU);
        mouse.x *= k;
        mouse.y *= k;
      }
      let pitch = 0, yaw = 0;
      if (touch.id !== null) {
        const { w, h } = size();
        const range = Math.min(w, h) * TOUCH_RANGE;
        const s = shapeStick((touch.x - touch.x0) / range * FULL_AT, (touch.y - touch.y0) / range * FULL_AT);
        yaw = s.x;
        pitch = -s.y;
      } else if (mouse.active) {
        const s = shapeStick(mouse.x, mouse.y);
        yaw = s.x;
        pitch = -s.y;
      }

      const kUp = keys.has('w') || keys.has('arrowup');
      const kDown = keys.has('s') || keys.has('arrowdown');
      const kLeft = keys.has('a') || keys.has('arrowleft');
      const kRight = keys.has('d') || keys.has('arrowright');
      const kp = (kUp ? 1 : 0) - (kDown ? 1 : 0);
      const ky = (kRight ? 1 : 0) - (kLeft ? 1 : 0);
      keyAxis.pitch = approach(keyAxis.pitch, kp, KEY_RAMP * dt);
      keyAxis.yaw = approach(keyAxis.yaw, ky, KEY_RAMP * dt);
      if (kUp || kDown || Math.abs(keyAxis.pitch) > 0.01) pitch = keyAxis.pitch;
      if (kLeft || kRight || Math.abs(keyAxis.yaw) > 0.01) yaw = keyAxis.yaw;

      const k = 1 - Math.exp(-dt / SMOOTH_TAU);
      out.pitch += (pitch - out.pitch) * k;
      out.yaw += (yaw - out.yaw) * k;
      if (Math.abs(out.pitch) < 1e-4) out.pitch = 0;
      if (Math.abs(out.yaw) < 1e-4) out.yaw = 0;
      if (authority < 1) {
        authority = Math.min(1, authority + dt / ARM_RAMP);
        const a = authority * authority * (3 - 2 * authority);
        return { pitch: out.pitch * a, yaw: out.yaw * a };
      }
      return { pitch: out.pitch, yaw: out.yaw };
    },
  };
}
