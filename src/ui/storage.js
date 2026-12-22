// STUB (Task 2). Interface: ui/storage.js in the Task 2 contract.
//   loadProgress() => {best, delivered}
//   saveRun({distance, delivered}) => {best, delivered}
// Never throws: missing, blocked or corrupt localStorage falls back to defaults.
// Also: loadMuted() / saveMuted(bool) for the mute toggle, guarded the same way.
import { CITY, DEFAULT_CITY } from '../cities/index.js';

// every city keeps its own best and its own delivery; the first one keeps the original key
const KEY = `paperplane.progress.v1${CITY.id === DEFAULT_CITY ? '' : `.${CITY.id}`}`;
const DEFAULTS = { best: 0, delivered: false };

function store() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

// In-memory fallback: if localStorage is blocked or full, progress still
// accumulates for the session.
let memory = null;
export function _resetMemory() { memory = null; }

export function loadProgress() {
  const disk = readDisk();
  if (!memory) return disk;
  return { best: Math.max(disk.best, memory.best), delivered: disk.delivered || memory.delivered };
}

function readDisk() {
  try {
    const raw = store()?.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const p = JSON.parse(raw);
    return {
      best: Number.isFinite(p?.best) ? Math.max(0, p.best) : 0,
      delivered: p?.delivered === true,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveRun({ distance = 0, delivered = false } = {}) {
  const prev = loadProgress();
  const next = {
    best: Math.max(prev.best, Number.isFinite(distance) ? distance : 0),
    delivered: prev.delivered || delivered === true,
  };
  const disk = store();
  if (!disk) {
    memory = next; // storage blocked outright: keep the session's progress in memory
    return next;
  }
  try {
    disk.setItem(KEY, JSON.stringify(next));
  } catch {
    memory = next; // progress just won't persist across sessions
  }
  return next;
}

const MUTE_KEY = 'paperplane.muted.v1';

export function loadMuted() {
  try {
    return store()?.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMuted(muted) {
  try {
    store()?.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // ignore: preference just won't persist
  }
  return !!muted;
}
