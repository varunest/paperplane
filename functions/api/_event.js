// Validation for one telemetry event (shared by the intake function and its tests).
// Files starting with "_" are not routes in Cloudflare Pages Functions.

const KINDS = {
  visit: null, title: null, throw: null, delivered: null,
  end: /^[a-z]{1,16}$/,
  choice: /^(keep|again)$/,
  leave: /^[a-z]{0,16}$/,
};
const BUCKET = /^(|\d{1,4}|2000\+)$/;

const num = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);

/** Parse and validate a raw event body. Returns a clean event or null. */
export function parseEvent(raw) {
  let o;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.sid !== 'string' || !/^[a-z0-9]{8,32}$/.test(o.sid)) return null;
  if (typeof o.e !== 'string' || !Object.hasOwn(KINDS, o.e)) return null;
  const rule = KINDS[o.e];
  const k = typeof o.k === 'string' ? o.k : '';
  if (rule === null ? k !== '' : !rule.test(k)) return null;
  const b = typeof o.b === 'string' ? o.b : '';
  if (!BUCKET.test(b)) return null;
  return {
    sid: o.sid,
    e: o.e,
    k,
    n: Math.round(num(o.n, 0, 10000)),
    d: Math.round(num(o.d, 0, 100000)),
    t: num(o.t, 0, 86400),
    r: o.r === 1 ? 1 : 0,
    m: o.m === 1 ? 1 : 0,
    b,
  };
}
