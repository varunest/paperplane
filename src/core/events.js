// Tiny global event bus. Pure; safe to import anywhere.
//
// Event names and payloads:
//   'run:launch'                                   launch cinematic starts
//   'run:handover'                                 control handed to the player
//   'run:contact'  {severity:'soft'|'hard', kind, point:Vector3, normal:Vector3, speed}
//                  ('hard' = a glancing touch on a solid; a head-on hit is a run:end)
//   'run:end'      {reason:'ground'|'wall'|'landing', position:Vector3, surface:string,
//                   velocity:Vector3, cameraVelocity:Vector3, normal?:Vector3}   ('landing' = settled on a roof/ledge)
//   'run:approach'                                 final approach to her begins
//   'run:delivered'                                letter is in her bag
//   'wind:enter'   {type:'updraft'|'stream'|'cross'}
//   'ui:again'     'ui:keep'
//   'audio:mute'   {muted:boolean}

const listeners = new Map();

/** Subscribe; returns an unsubscribe function. */
export function on(name, fn) {
  let set = listeners.get(name);
  if (!set) listeners.set(name, (set = new Set()));
  set.add(fn);
  return () => off(name, fn);
}

export function off(name, fn) {
  listeners.get(name)?.delete(fn);
}

/** Call every listener for name. A throwing listener is logged, not fatal. */
export function emit(name, payload) {
  const set = listeners.get(name);
  if (!set) return;
  for (const fn of [...set]) {
    try {
      fn(payload);
    } catch (err) {
      console.error(`[events] listener for "${name}" threw`, err);
    }
  }
}

/** Remove all listeners (tests / hot reload). */
export function clear() {
  listeners.clear();
}

/** The bus as an object, for APIs that take `events` (createFlight, createUI, createAudio). */
export const events = { on, off, emit, clear };
export default events;
