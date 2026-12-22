// Paper Plane UI (Task 7). DOM only, no draw calls.
// Interface (Task 2 contract, ui/index.js):
//   createUI(root, events) => {
//     showTitle({best, delivered, cities, city, onCity}) => Promise<void>, // resolves on click;
//       cities [{id, name, line, stamp}]: postage stamps to choose from, onCity(id) when one is picked
//     showHint(text), setDistance(m, remainingToHer),
//     showEndCard({distance, best, remaining, caption}) => Promise<'again'>,
//     showNote({text}) => Promise<'again'|'keep'>,
//     hideAll(),
//   }
// Extra (main.js): veil(on) => Promise, a short fade to paper over scene jumps.
// Emits 'ui:again' / 'ui:keep' / 'audio:mute' {muted} on the events bus.
// Every layer fades in and out via CSS classes (see styles.css); no hard cuts.
// Everything solid here is the same letter paper (paper.js) and everything written is in
// the same hand (hand.js, wordmark.js), both baked once into canvases. The words are
// always in the DOM as real text too: the ink is aria-hidden.
import './styles.css';
import { loadMuted, saveMuted } from './storage.js';
import { progressOf, easeToward, pixelPos, barVisible } from './progress.js';
import { createPaperMap } from './map.js';
import { layoutHand, handHeight, drawHand } from './hand.js';
import { wordmark } from './wordmark.js';
import { paperTile, bakeSheet, bakeSeal } from './paper.js';

const HER_AT = 2000;                       // m, mirrors core/config HER_DISTANCE
const TICKS = [500, 900, 1250, 1700];     // district boundaries

const fmt = (m) => (m >= 1000 ? `${(m / 1000).toFixed(2)} km` : `${Math.max(0, Math.round(m))} m`);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// an envelope closed with wax: "delivered"
const SEAL = '<svg class="pp-seal" viewBox="0 0 30 22" role="img" aria-label="delivered"><path d="M1.6 2.2 28.3 1.6 28.7 20.2 1.3 20.6Z" fill="#f6ead2"/>'
  + '<path d="M1.6 2.2 28.3 1.6 15.4 12.6Z" fill="#fffaf0"/><path d="M1.3 20.6 11.9 10 M28.7 20.2 18.4 9.8" stroke="#a98a68" stroke-width=".6" fill="none"/>'
  + '<path d="M1.6 2.2 15.4 12.6 28.3 1.6" stroke="#8d6d4e" stroke-width=".8" fill="none" stroke-linejoin="round"/>'
  + '<path d="M15.2 8.6c2 0 3.6 1.2 3.5 3.2s-1.3 3.5-3.4 3.5-3.7-1.3-3.6-3.4 1.5-3.3 3.5-3.3Z" fill="#a33a29"/><path d="M12.9 11.2c.3-1 1.2-1.6 2.3-1.6" stroke="#e08d74" stroke-width=".6" fill="none" stroke-linecap="round"/></svg>';
const SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<path d="M3.8 9.9c1 .1 2.2.1 3.3-.1 1.5-1 3-2.3 4.5-3.9.3 4 .3 8.2 0 12.2-1.5-1.5-3-2.8-4.5-3.8-1.1-.2-2.3-.2-3.3-.1-.2-1.4-.2-2.9 0-4.3Z"/>'
  + '<path class="wave" d="M15 9.3c1.3 1.6 1.3 3.8 0 5.4M17.7 6.9c2.6 3 2.6 7.2 0 10.2"/><path class="x" d="M15.3 9.5l4.9 5.2M20.1 9.4l-4.7 5.3"/></svg>';
const INK = { full: [44, 28, 24], pale: [102, 72, 56], nib: 1.32, font: 'Georgia, serif' };
const WRITE_AT = 1900;                    // ms: the sheet has unfolded; the pen starts
const WORD_MS = 125;                      // ms a word takes to write

/** The cities as postage stamps on a slip of paper at the foot of the title, clear of where one clicks to throw; the one being flown is postmarked. */
function stampRow(cities, city) {
  return '<div class="pp-cities" role="group" aria-labelledby="pp-cities-h"><div class="pp-cities-h" id="pp-cities-h">Choose your city</div><div class="pp-cities-row">' + cities.map((c) => {
    const here = c.id === city;
    return `<button type="button" class="pp-stamp${here ? ' is-here' : ''}" data-city="${esc(c.id)}" aria-pressed="${here}" title="${esc(c.line)}">`
      + `<span class="pp-stamp-paper"><svg viewBox="0 0 40 48" aria-hidden="true">${c.stamp}</svg>`
      + (here ? '<svg class="pp-postmark" viewBox="0 0 60 40" aria-hidden="true" fill="none" stroke="currentColor"><circle cx="20" cy="20" r="14.500" stroke-width="1.5"/><circle cx="20" cy="20" r="9.500" stroke-width=".9"/><path d="M34 12c5-3 8 3 13 0s7 1 10 0M35 20c5-3 8 3 13 0s6 1 9 0M34 28c5-3 8 3 13 0s7 1 10 0" stroke-width="1.3"/></svg>' : '')
      + `</span><span class="pp-stamp-name">${esc(c.name)}</span><span class="pp-stamp-here">${here ? 'flying here' : '&nbsp;'}</span></button>`;
  }).join('') + '</div></div>';
}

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
  const PLANE = '<svg viewBox="0 0 26 16" aria-hidden="true"><path d="M1 6.6 25 1 9.8 9.8Z" fill="#fffaf0"/><path d="M9.8 9.8 25 1 16.6 13.8 12.2 10.7Z" fill="#efe0c6"/><path d="M9.8 9.8 25 1 12.2 10.7 10.3 14.6Z" fill="#a98a68"/></svg>';
  const WINDOW = '<svg viewBox="0 0 14 18" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 15.2V6.4C2.5 3.6 4.5 1.6 7 1.6s4.5 2 4.5 4.8v8.8" stroke-width=".95"/><path d="M1 15.4h12M7 1.8v13.3M2.6 8.4h8.8" stroke-width=".7"/></svg>';
  const ENVELOPE = '<svg viewBox="0 0 20 14" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round"><path d="M1.2 1.3 18.8 1.1 18.9 12.7 1.1 12.9Z" stroke-width=".95"/><path d="M1.4 1.5 10 8 18.6 1.3" stroke-width=".8"/><circle cx="10" cy="7.7" r="2" fill="#b8452f" stroke="none"/></svg>';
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
          finishNote?.(); // a click finishes the write-on instantly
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

  // ---- paper and ink ----
  const ratio = () => Math.min(2, window.devicePixelRatio || 1);
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let finishNote = null;  // completes the letter at once (while it is being written)
  let refit = null;       // re-bakes the paper surface on show after a resize
  let noteRaf = 0;
  let refitTimer = 0;
  window.addEventListener('resize', () => { clearTimeout(refitTimer); refitTimer = setTimeout(() => refit?.(), 160); });

  // the real words, for reading and for screen readers; the ink itself is a picture of them
  const said = (text) => String(text).trim().split(/\n\s*\n/).map((p) => `<p class="pp-sr">${esc(p.replace(/\s*\n\s*/g, ' '))}</p>`).join('');

  /** Lay `text` out in the hand on a canvas `width` css px wide. => {L, draw(from, to)} */
  function handOn(cv, text, width, opts) {
    const L = layoutHand(text, { ...opts, width });
    const d = ratio();
    cv.width = Math.ceil(width * d); cv.height = Math.ceil(L.height * d);
    cv.style.height = `${L.height}px`;
    const g = cv.getContext('2d');
    g.setTransform(d, 0, 0, d, 0, 0);
    return { L, draw: (from, to) => drawHand(g, L, from, to, INK) };
  }

  // the seal is pressed once, when first needed
  let sealUrl = '';
  const seal = () => {
    if (!sealUrl) { const c = document.createElement('canvas'); bakeSeal(c, 72); sealUrl = c.toDataURL(); }
    return sealUrl;
  };
  // the veil is the same paper; the tile is made while the title is up
  (window.requestIdleCallback ?? ((fn) => setTimeout(fn, 200)))(() => {
    paperTile().toBlob?.((b) => { if (b) root.style.setProperty('--tile', `url(${URL.createObjectURL(b)})`); });
    setTimeout(seal, 400);
  });

  return {
    map,

    showTitle({ best = 0, delivered = false, cities = [], city = null, onCity = null } = {}) {
      hide(hud); hide(prog); hide(hint);
      const bits = [best > 0 ? `best ${fmt(best)}` : '', delivered ? 'delivered' : ''].filter(Boolean).join(' · ');
      const mark = wordmark();
      title.style.setProperty('--written', reduced() ? '0s' : `${(mark.seconds * 0.6).toFixed(2)}s`);
      title.innerHTML = `<div class="pp-shade"></div><h1 class="pp-name"><span class="pp-sr">Paper Plane</span>${mark.html}</h1>`
        + `<div class="pp-under"><div class="pp-cta">${window.matchMedia?.('(pointer: coarse)').matches ? 'tap' : 'click'} to throw${cities.length > 1 ? ` over ${esc(cities.find((c) => c.id === city)?.name ?? 'the city')}` : ''}</div>`
        + (bits ? `<div class="pp-best">${delivered ? SEAL : ''}<span>${bits}</span></div>` : '') + `</div>`
        + (cities.length > 1 ? stampRow(cities, city) : '');
      for (const b of title.querySelectorAll('.pp-stamp')) {
        b.addEventListener('click', () => { if (b.dataset.city !== city) onCity?.(b.dataset.city); });
      }
      for (const c of title.querySelectorAll('.pp-glow')) mark.glow(c);
      show(title);
      return new Promise((resolve) => {
        const detach = () => {
          window.removeEventListener('pointerdown', onDown);
          window.removeEventListener('keydown', onDown);
        };
        const onDown = (e) => {
          if (e.target?.closest?.('.pp-mute, .pp-cities')) return;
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
          fillEl.style.transform = `scaleX(${trackW ? px / trackW : 0})`;
        }
      } else hide(prog);
      lastT = now;
    },

    showEndCard({ distance = 0, best = 0, remaining = 0, caption = '' } = {}) {
      hide(hud); hide(prog);
      card.innerHTML = `<div class="pp-leaf"><canvas class="pp-paper" aria-hidden="true"></canvas>`
        + `<div class="pp-caption">${said(caption)}<canvas aria-hidden="true"></canvas></div>`
        + `<div class="pp-stats"><b>${fmt(distance)}</b><span>best ${fmt(best)}</span>`
        + (remaining > 0 ? `<br><span>${fmt(remaining)} to her</span>` : '') + `</div>`
        + button('fly again', 'fly again') + `</div>`;
      const leaf = card.firstElementChild, ink = card.querySelector('.pp-caption canvas');
      refit = () => {
        const w = ink.parentNode.clientWidth;
        handOn(ink, caption, w, { unit: Math.min(1.36, Math.max(1.05, w / 250)), align: 'center', seed: 9 }).draw(0, Infinity);
        const W = leaf.offsetWidth, H = leaf.offsetHeight;
        const fold = (card.querySelector('.pp-stats').offsetTop - 4) / H; // the crease falls between the words and the tally
        bakeSheet(leaf.firstElementChild, W, H, { folds: [fold], tilt: [0.045, -0.07], seed: 12, dpr: ratio() });
      };
      refit();
      show(card);
      return waitForButton('card', card, { 'fly again': { event: 'ui:again', result: 'again' } });
    },

    showNote({ text = '' } = {}) {
      hide(hud); hide(prog);
      note.innerHTML = `<div class="pp-sheet"><div class="pp-cast"></div><canvas class="pp-paper" aria-hidden="true"></canvas>`
        + `<div class="pp-folds" aria-hidden="true">${['b', 'm', 't'].map((k) => `<div class="pp-panel pp-panel-${k}"><canvas></canvas><i></i></div>`).join('')}</div>`
        + `<div class="pp-letter">${said(text)}<canvas aria-hidden="true"></canvas></div>`
        + `<div class="pp-actions">` + button('fly again', 'fly again') + button('keep flying', 'keep flying')
        + `<img class="pp-wax" alt="" src="${seal()}"></div></div>`;
      note.querySelector('.pp-panel-t').insertAdjacentHTML('beforeend', `<img class="pp-wax pp-wax-shut" alt="" src="${seal()}">`);
      note.scrollTop = 0;
      note.classList.remove('is-done', 'is-flat');
      const sheet = note.firstElementChild, paper = sheet.querySelector('.pp-paper');
      const letter = sheet.querySelector('.pp-letter'), ink = letter.querySelector('canvas');
      let pen = null, at = 0;
      const fit = () => {
        // the largest hand that keeps the whole letter in view (never smaller than is easy to read)
        const w = letter.clientWidth, rest = sheet.offsetHeight - letter.offsetHeight;
        const room = note.clientHeight * 0.95 - Math.max(150, Math.min(rest, 230));
        let unit = w > 420 ? Math.min(1.6, w / 384) : 1.12;
        while (unit > 0.92 && handHeight(text, { width: w, unit }) > room) unit -= 0.04;
        const was = pen ? at / pen.L.total : 0;
        pen = handOn(ink, text, w, { unit });
        at = was * pen.L.total;
        if (at) pen.draw(0, at);
        const W = sheet.offsetWidth, H = sheet.offsetHeight, d = ratio();
        bakeSheet(paper, W, H, { folds: [1 / 3, 2 / 3], tilt: [0.05, -0.09, 0.06], dpr: d });
        // the same sheet in three, for the unfolding
        if (!note.classList.contains('is-flat')) ['t', 'm', 'b'].forEach((k, i) => {
          const c = sheet.querySelector(`.pp-panel-${k} canvas`), h = paper.height / 3;
          c.width = paper.width; c.height = Math.ceil(h);
          c.getContext('2d').drawImage(paper, 0, -Math.round(i * h));
        });
      };
      refit = fit;
      fit();
      cancelAnimationFrame(noteRaf);
      clearTimeout(noteTimer);
      const flat = () => note.classList.add('is-flat'); // the three panels give way to the whole sheet
      finishNote = () => {
        finishNote = null;
        cancelAnimationFrame(noteRaf);
        clearTimeout(noteTimer);
        flat();
        pen.draw(at, Infinity);
        at = pen.L.total;
        note.classList.add('is-done');
      };
      if (reduced()) finishNote();
      else {
        const t0 = performance.now(), writing = pen.L.words.length * WORD_MS;
        const step = () => {
          const t = performance.now() - t0 - WRITE_AT;
          if (t >= 0) {
            if (!note.classList.contains('is-flat')) flat();
            const to = Math.min(1, t / writing) * pen.L.total;
            if (to > at) { pen.draw(at, to); at = to; }
            if (t >= writing) { noteTimer = setTimeout(() => finishNote?.(), 450); return; }
          }
          noteRaf = requestAnimationFrame(step);
        };
        noteRaf = requestAnimationFrame(step);
      }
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
      cancelAnimationFrame(noteRaf);
      finishNote = null; refit = null;
      // detach pending listeners so an abandoned promise can never resolve later
      for (const k of Object.keys(cancels)) { cancels[k]?.(); cancels[k] = null; }
      for (const n of [title, hint, hud, prog, card, note]) hide(n);
      map.hide();
    },
  };
}
