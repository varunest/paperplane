// Words on paper: what the start screen and the rest of the UI share.
import { layoutHand, drawHand } from './hand.js';

export const INK = { full: [44, 28, 24], pale: [102, 72, 56], nib: 1.32, font: 'Georgia, serif' };
export const ratio = () => Math.min(2, window.devicePixelRatio || 1);
export const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
export const fmt = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.max(0, Math.round(m))} m`);
export const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// the real words, for reading and for screen readers; the ink itself is a picture of them
export const said = (text) => String(text).trim().split(/\n\s*\n/).map((p) => `<p class="pp-sr">${esc(p.replace(/\s*\n\s*/g, ' '))}</p>`).join('');

/** Lay `text` out in the hand on a canvas `width` css px wide. => {L, draw(from, to)} */
export function handOn(cv, text, width, opts) {
  const L = layoutHand(text, { ...opts, width });
  const d = ratio();
  cv.width = Math.ceil(width * d); cv.height = Math.ceil(L.height * d);
  cv.style.height = `${L.height}px`;
  const g = cv.getContext('2d');
  g.setTransform(d, 0, 0, d, 0, 0);
  return { L, draw: (from, to) => drawHand(g, L, from, to, INK) };
}
