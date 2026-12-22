// DEV ONLY: the trailer's title cards and paper dips, as DOM layers over the
// canvas in the game's own type (the lettering of src/ui/wordmark.js and the Georgia
// ink-on-paper of the note and end card). Opacities are set per frame from the
// timeline (no CSS transitions), so the render is frame-exact.
//
// timeline.cards: [{t0, t1, kind, text?, in?, out?}]
//   kind 'line'  : a short script line over the footage
//   kind 'paper' : the paper sheet (a dip to paper; t0..t1 fully covered, in/out fades)
//   kind 'title' : "Paper Plane" in ink on the paper sheet
//   kind 'credit': a small line at the foot of the paper sheet
//   kind 'cta'   : the call to action and the URL, in ink on the paper sheet
import { wordmark } from '../ui/wordmark.js';
import { PLAY_URL } from './config.js';
import './cards.css';

const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const smooth = (x) => { x = Math.min(1, Math.max(0, x)); return x * x * (3 - 2 * x); };

export function createCards(root) {
  root.classList.add('tr-cards');
  const els = new Map();

  function el(card, i) {
    let e = els.get(i);
    if (e) return e;
    e = document.createElement('div');
    e.className = `tr-card tr-${card.kind}${card.cls ? ` ${card.cls}` : ''}`;
    if (card.kind === 'line') e.innerHTML = `<p>${esc(card.text)}</p>`;
    else if (card.kind === 'title') e.innerHTML = `<h1 aria-label="Paper Plane">${wordmark().html}</h1>`;
    else if (card.kind === 'cta') e.innerHTML = `<p class="tr-play">${esc(card.text ?? 'Play free in your browser')}</p><p class="tr-url">${esc(card.url ?? PLAY_URL)}</p>`;
    else if (card.kind === 'credit') e.innerHTML = `<p>${esc(card.text)}</p>`;
    else if (card.kind === 'paper') e.innerHTML = '<i class="tr-grain"></i>';
    e.style.opacity = '0';
    root.appendChild(e);
    for (const c of e.querySelectorAll('.pp-glow')) wordmark().glow(c);
    els.set(i, e);
    return e;
  }

  return {
    /** time: seconds into the cut. */
    update(time, timeline) {
      const list = timeline.cards ?? [];
      list.forEach((c, i) => {
        const e = el(c, i);
        const fi = c.in ?? 0.6, fo = c.out ?? 0.6;
        let a = 0;
        if (time >= c.t0 - (c.kind === 'paper' ? fi : 0) && time <= c.t1 + (c.kind === 'paper' ? fo : 0)) {
          if (c.kind === 'paper') {
            a = time < c.t0 ? smooth((time - (c.t0 - fi)) / fi) : time > c.t1 ? 1 - smooth((time - c.t1) / fo) : 1;
          } else {
            a = Math.min(fi > 0 ? smooth((time - c.t0) / fi) : 1, fo > 0 ? smooth((c.t1 - time) / fo) : 1);
          }
        }
        e.style.opacity = String(Math.round(a * 1000) / 1000);
        e.style.visibility = a > 0.001 ? 'visible' : 'hidden';
        // a slow drift upward while a line is on screen (calm, never static)
        if (c.kind === 'line' || c.kind === 'title' || c.kind === 'cta') {
          const u = (time - c.t0) / Math.max(0.1, c.t1 - c.t0);
          const y = (c.drift ?? 6) * (0.5 - Math.min(1, Math.max(0, u)));
          e.style.setProperty('--tr-y', `${y.toFixed(2)}px`);
        }
      });
    },
    clear() { for (const e of els.values()) e.remove(); els.clear(); },
  };
}
