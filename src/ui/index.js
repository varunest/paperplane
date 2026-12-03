// Paper Plane UI (Task 7). DOM only, no draw calls.
// Interface (Task 2 contract, ui/index.js):
//   createUI(root, events) => {
//     showTitle({best, delivered}) => Promise<void>,          // resolves on click
//     showHint(text), setDistance(m, remainingToHer),
//     showEndCard({distance, best, remaining, caption}) => Promise<'again'>,
//     showNote({text}) => Promise<'again'|'keep'>,
//     hideAll(),
//   }
// Extra (main.js): veil(on) => Promise, a short fade to paper over scene jumps.
// Emits 'ui:again' / 'ui:keep' / 'audio:mute' {muted} on the events bus.
// Every layer fades in and out via CSS classes (see styles.css); no hard cuts.
import './styles.css';
import { loadMuted, saveMuted } from './storage.js';
import { progressOf, easeToward, pixelPos, barVisible } from './progress.js';
import { createPaperMap } from './map.js';

const HER_AT = 2000;                       // m, mirrors core/config HER_DISTANCE
const TICKS = [500, 900, 1250, 1700];     // district boundaries

const fmt = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.max(0, Math.round(m))} m`);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SEAL = '<svg class="pp-seal" viewBox="0 0 22 16" aria-label="delivered"><rect x="1" y="1" width="20" height="14" rx="1.5" fill="#fff7e8" opacity=".9"/>'
  + '<path d="M1.5 2 L11 9 L20.5 2" fill="none" stroke="#c46240" stroke-width="1.2"/><circle cx="11" cy="9" r="2.6" fill="#c46240"/></svg>';
const SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
  + '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" fill-opacity=".25"/>'
  + '<path class="wave" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/><path class="x" d="M16 9l5 6M21 9l-5 6"/></svg>';

export function createUI(root, events) {
  root.classList.add('pp');

  const layer = (cls, html = '') => {
    const d = document.createElement('div');
    d.className = `pp-layer ${cls}`;
    d.innerHTML = html;
    root.appendChild(d);
    return d;
  };
  const show = (n) => { void n.offsetWidth; n.classList.add('is-on'); };
  const hide = (n) => n.classList.remove('is-on');

  const title = layer('pp-title');
  const hint = layer('pp-hint');
  const hud = layer('pp-hud', '<div class="pp-dist"></div>');
  const PLANE = '<svg viewBox="0 0 16 10" aria-hidden="true"><path d="M1 5 L15 .8 L10.2 9 L7.6 5.8 Z" fill="currentColor"/><path d="M7.6 5.8 L15 .8 L6.6 4.4 Z" fill="#fff" opacity=".55"/></svg>';
  const WINDOW = '<svg viewBox="0 0 10 12" aria-hidden="true"><rect x="1" y="1" width="8" height="10" rx="1" fill="none" stroke="currentColor" stroke-width="1"/><path d="M5 1v10M1 6h8" stroke="currentColor" stroke-width=".8"/></svg>';
  const ENVELOPE = '<svg viewBox="0 0 14 10" aria-hidden="true"><rect x=".7" y=".7" width="12.6" height="8.6" rx="1" fill="none" stroke="currentColor" stroke-width="1"/><path d="M1 1.4 L7 5.6 L13 1.4" fill="none" stroke="currentColor" stroke-width="1"/><circle cx="7" cy="5.6" r="1.3" fill="rgb(196,98,64)"/></svg>';
  const prog = layer('pp-prog', '<span class="pp-pm pp-pm-a">' + WINDOW + '</span><div class="pp-track"><i class="pp-fill"></i>'
    + TICKS.map((t) => `<b class="pp-tick" style="left:${(t / HER_AT) * 100}%"></b>`).join('')
    + '<span class="pp-plane">' + PLANE + '</span></div><span class="pp-pm pp-pm-b">' + ENVELOPE + '</span>');
  prog.style.setProperty('--fade', '900ms');
  const trackEl = prog.querySelector('.pp-track');
  const fillEl = prog.querySelector('.pp-fill');
  const planeEl = prog.querySelector('.pp-plane');
  let trackW = 0;
  let curP = 0;
  let lastPx = -1;
  let lastT = 0;
  const measure = () => { trackW = trackEl.clientWidth; lastPx = -1; };
  window.addEventListener('resize', measure);
  const map = createPaperMap(root); // the paper map; main.js drives it with ui.map.update(frame)
  const card = layer('pp-card');
  const note = layer('pp-note');
  const veilEl = layer('pp-veil');
  const VEIL_MS = 450;
  const distEl = hud.querySelector('.pp-dist');
  let hintTimer = 0;
  let noteTimer = 0;
  let lastDist = null;
  const cancels = {}; // per layer: detaches the pending listener
  const arm = (key, detach) => { cancels[key]?.(); cancels[key] = detach; };

  // ---- mute toggle (always present, persisted) ----
  let muted = loadMuted();
  const mute = document.createElement('button');
  mute.className = 'pp-layer pp-mute';
  mute.type = 'button';
  mute.innerHTML = SPEAKER;
  const syncMute = () => {
    mute.setAttribute('aria-pressed', String(muted));
    mute.setAttribute('aria-label', muted ? 'unmute sound' : 'mute sound');
    mute.title = muted ? 'sound off' : 'sound on';
  };
  syncMute();
  mute.addEventListener('pointerdown', (e) => e.stopPropagation()); // never starts a run
  mute.addEventListener('click', (e) => {
    e.stopPropagation();
    muted = saveMuted(!muted);
    syncMute();
    // a mouse click must not leave focus here, or Space (skip / start) would toggle mute
    if (e.detail > 0) mute.blur();
    events?.emit?.('audio:mute', { muted });
  });
  root.appendChild(mute);
  requestAnimationFrame(() => mute.classList.add('is-on'));
  // announce a saved preference once the rest of the game has subscribed
  if (muted) setTimeout(() => events?.emit?.('audio:mute', { muted }), 0);

  function waitForButton(key, node, map) {
    return new Promise((resolve) => {
      const onClick = (e) => {
        if (key === 'note' && !note.classList.contains('is-done')) {
          note.classList.add('is-done'); // a click finishes the write-on instantly
          return;
        }
        const v = e.target?.closest?.('[data-v]')?.dataset?.v;
        if (!v || !(v in map)) return;
        e.stopPropagation();
        node.removeEventListener('click', onClick);
        cancels[key] = null;
        hide(node);
        events?.emit?.(map[v].event);
        resolve(map[v].result);
      };
      node.addEventListener('click', onClick);
      arm(key, () => node.removeEventListener('click', onClick));
    });
  }

  const button = (v, label) => `<button class="pp-btn" type="button" data-v="${v}">${label}</button>`;

  // split a letter into paragraphs of words that write themselves on
  function letterHtml(text) {
    let i = 0;
    const html = String(text).trim().split(/\n\s*\n/).map((para) => {
      const words = para.replace(/\s*\n\s*/g, ' ').split(/ +/).filter(Boolean).map((w) => {
        const delay = 500 + i++ * 95;
        return `<span class="pp-w" style="animation-delay:${delay}ms">${esc(w)} </span>`;
      });
      return `<p>${words.join('')}</p>`;
    }).join('');
    return { html, count: i };
  }

  return {
    map,

    showTitle({ best = 0, delivered = false } = {}) {
      hide(hud); hide(prog); hide(hint);
      const bits = [best > 0 ? `best ${fmt(best)}` : '', delivered ? 'delivered' : ''].filter(Boolean).join(' · ');
      title.innerHTML = `<h1 class="pp-name">Paper Plane</h1>`
        + `<div class="pp-cta">click to throw</div>`
        + (bits ? `<div class="pp-best">${delivered ? SEAL : ''}<span>${bits}</span></div>` : '');
      show(title);
      return new Promise((resolve) => {
        const detach = () => {
          window.removeEventListener('pointerdown', onDown);
          window.removeEventListener('keydown', onDown);
        };
        const onDown = (e) => {
          if (e.target?.closest?.('.pp-mute')) return;
          // keyboard: Space or Enter throws (not while a button has focus)
          if (e.type === 'keydown' && (e.repeat || (e.key !== ' ' && e.key !== 'Enter') || e.target?.closest?.('button'))) return;
          if (e.type === 'keydown') e.preventDefault();
          detach();
          cancels.title = null;
          hide(title);
          resolve();
        };
        // defer so the click (or key) that dismissed a previous card does not also start a run
        let live = true;
        setTimeout(() => {
          if (!live) return;
          window.addEventListener('pointerdown', onDown);
          window.addEventListener('keydown', onDown);
        }, 0);
        arm('title', () => { live = false; detach(); });
      });
    },

    showHint(text) {
      hint.textContent = text;
      show(hint);
      clearTimeout(hintTimer);
      hintTimer = setTimeout(() => hide(hint), 4500);
    },

    setDistance(m, remainingToHer) {
      const d = fmt(m);
      if (d !== lastDist) { lastDist = d; distEl.textContent = d; }
      if (!hud.classList.contains('is-on')) show(hud);
      // journey bar: shown until she is reached; keep flying leaves it quietly gone
      const now = performance.now();
      const target = progressOf(m, HER_AT);
      if (barVisible(m, HER_AT)) {
        if (!prog.classList.contains('is-on')) { show(prog); measure(); curP = target; } // snap, no sweep on entry
        else curP = easeToward(curP, target, Math.min(0.1, (now - lastT) / 1000));
        if (!trackW) measure();
        const px = pixelPos(curP, trackW);
        if (px !== lastPx) {
          lastPx = px;
          planeEl.style.transform = `translate(${px}px, -50%)`;
          fillEl.style.width = `${px}px`;
        }
      } else hide(prog);
      lastT = now;
    },

    showEndCard({ distance = 0, best = 0, remaining = 0, caption = '' } = {}) {
      hide(hud); hide(prog);
      card.innerHTML = `<p class="pp-caption">${esc(caption)}</p><div class="pp-rule"></div>`
        + `<div class="pp-stats"><b>${fmt(distance)}</b>best ${fmt(best)}`
        + (remaining > 0 ? `<br>${fmt(remaining)} to her` : '') + `</div>`
        + button('fly again', 'fly again');
      show(card);
      return waitForButton('card', card, { 'fly again': { event: 'ui:again', result: 'again' } });
    },

    showNote({ text = '' } = {}) {
      hide(hud); hide(prog);
      const { html, count } = letterHtml(text);
      const actionsDelay = 500 + count * 95 + 700;
      note.innerHTML = `<div class="pp-sheet"><div class="pp-letter">${html}</div>`
        + `<div class="pp-actions" style="animation-delay:${actionsDelay}ms">`
        + button('fly again', 'fly again') + button('keep flying', 'keep flying') + `</div></div>`;
      note.classList.remove('is-done');
      clearTimeout(noteTimer);
      noteTimer = setTimeout(() => note.classList.add('is-done'), actionsDelay + 900);
      show(note);
      return waitForButton('note', note, {
        'fly again': { event: 'ui:again', result: 'again' },
        'keep flying': { event: 'ui:keep', result: 'keep' },
      });
    },

    /** Fade a paper veil over the whole view (on) or away; resolves when the fade is done. */
    veil(on) {
      if (on) show(veilEl); else hide(veilEl);
      return new Promise((resolve) => setTimeout(resolve, VEIL_MS));
    },

    hideAll() {
      clearTimeout(hintTimer);
      clearTimeout(noteTimer);
      // detach pending listeners so an abandoned promise can never resolve later
      for (const k of Object.keys(cancels)) { cancels[k]?.(); cancels[k] = null; }
      for (const n of [title, hint, hud, prog, card, note]) hide(n);
      map.hide();
    },
  };
}
