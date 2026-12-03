// Anonymous play telemetry: a handful of small events per visit, sent to the
// site's own /api/e (a Cloudflare Pages Function writing to Workers Analytics
// Engine). No cookies, no storage of its own, no IP, no fingerprinting: the
// session id is random per page load and dies with the tab.
//
// Off in dev, on localhost, with ?start=, and when the browser asks not to be
// tracked (Do Not Track / Global Privacy Control).

/** The events the server accepts, and the "kind" values each may carry. */
export const EVENTS = Object.freeze({
  visit: [],            // page loaded
  title: [],            // the title screen is up (first and after each run)
  throw: [],            // a run starts (the plane is thrown)
  end: [],              // a run ended; kind = landing surface (street, roof, park, pond, river, wall, ...)
  delivered: [],        // the letter reached her
  choice: ['keep', 'again'], // the note's button
  leave: [],            // the tab is hidden or closed; kind = game state at that moment
});

/** Distance buckets for the drop-off histogram (m). */
export const BUCKETS = [0, 50, 100, 200, 300, 500, 750, 1000, 1250, 1500, 1750, 2000];

export function bucketOf(distance) {
  const d = Number.isFinite(distance) ? Math.max(0, distance) : 0;
  let b = BUCKETS[0];
  for (const edge of BUCKETS) if (d >= edge) b = edge;
  return b >= 2000 ? '2000+' : `${b}`;
}

/** Should this page load send anything at all? */
export function telemetryAllowed({ dev = false, hostname = '', search = '', nav = {} } = {}) {
  if (dev) return false;
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname) || hostname.endsWith('.localhost')) return false;
  if (/[?&]start=/.test(search)) return false;
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl === true) return false;
  return true;
}

function randomId() {
  try { return crypto.randomUUID().replace(/-/g, '').slice(0, 16); }
  catch { return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10); }
}

/**
 * createTelemetry({ enabled, endpoint, send, now, returning, mobile })
 * `send(url, body)` defaults to navigator.sendBeacon (text/plain, no preflight)
 * with a keepalive fetch fallback. Never throws.
 */
export function createTelemetry({
  enabled = true,
  endpoint = '/api/e',
  send = defaultSend,
  now = () => performance.now(),
  returning = false,
  mobile = false,
} = {}) {
  const sid = randomId();
  const t0 = now();
  let run = 0;          // runs started this visit
  let runStart = 0;
  let sent = 0;
  const MAX_EVENTS = 400; // a runaway loop can't flood the endpoint

  function track(e, { kind = '', distance = 0 } = {}) {
    if (!enabled || !(e in EVENTS) || sent >= MAX_EVENTS) return;
    if (e === 'throw') { run += 1; runStart = now(); }
    const inRun = e === 'end' || e === 'delivered';
    const body = {
      sid, e,
      k: String(kind).slice(0, 24),
      n: run,
      d: Math.round(Number.isFinite(distance) ? distance : 0),
      t: Math.round((now() - (inRun ? runStart : t0)) / 100) / 10, // s: run length for run events, else time on page
      r: returning ? 1 : 0,
      m: mobile ? 1 : 0,
      b: inRun ? bucketOf(distance) : '',
    };
    sent += 1;
    try { send(endpoint, JSON.stringify(body)); } catch { /* telemetry never breaks the game */ }
  }

  return { track, get sid() { return sid; }, get runs() { return run; }, enabled };
}

function defaultSend(url, body) {
  if (typeof navigator !== 'undefined' && navigator.sendBeacon) {
    if (navigator.sendBeacon(url, new Blob([body], { type: 'text/plain' }))) return;
  }
  fetch(url, { method: 'POST', body, keepalive: true, headers: { 'content-type': 'text/plain' } }).catch(() => {});
}
