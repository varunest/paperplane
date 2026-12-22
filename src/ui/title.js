// The start screen: the name of the game over the open window, and the letter waiting to
// be thrown. The letter carries the choice of city (its stamps), who it is for, and the
// button that throws it.
//
// It is up before the game is (boot.js), so it stands on its own: no three.js.
//   createTitle(root) => {
//     paint(opts)   puts it up; a throw asked for now is kept until show() is called
//     show(opts)    => Promise, resolves on the throw. Uses what paint() put up, if it is still there.
//       opts {best, delivered, cities [{id, name, line, stamp}], city, onCity(id), writing}
//       writing: the name writes itself on (the trailer); in the game it is simply there
//     hide(), fail(text)
//   }
//   startTitle(root)  the page's one title: boot.js puts it up, main.js takes it over
import './styles.css';
import { wordmark } from './wordmark.js';
import { bakeSheet } from './paper.js';
import { esc, fmt, handOn, ratio } from './ink.js';

// an envelope closed with wax: "delivered"
const SEAL = '<svg class="pp-seal" viewBox="0 0 30 22" aria-hidden="true"><path d="M1.6 2.2 28.3 1.6 28.7 20.2 1.3 20.6Z" fill="#f6ead2"/>'
  + '<path d="M1.6 2.2 28.3 1.6 15.4 12.6Z" fill="#fffaf0"/><path d="M1.3 20.6 11.9 10 M28.7 20.2 18.4 9.8" stroke="#a98a68" stroke-width=".6" fill="none"/>'
  + '<path d="M1.6 2.2 15.4 12.6 28.3 1.6" stroke="#8d6d4e" stroke-width=".8" fill="none" stroke-linejoin="round"/>'
  + '<path d="M15.2 8.6c2 0 3.6 1.2 3.5 3.2s-1.3 3.5-3.4 3.5-3.7-1.3-3.6-3.4 1.5-3.3 3.5-3.3Z" fill="#a33a29"/><path d="M12.9 11.2c.3-1 1.2-1.6 2.3-1.6" stroke="#e08d74" stroke-width=".6" fill="none" stroke-linecap="round"/></svg>';
const POSTMARK = '<svg class="pp-postmark" viewBox="0 0 60 40" aria-hidden="true" fill="none" stroke="currentColor"><circle cx="20" cy="20" r="14.500" stroke-width="1.5"/><circle cx="20" cy="20" r="9.500" stroke-width=".9"/><path d="M34 12c5-3 8 3 13 0s7 1 10 0M35 20c5-3 8 3 13 0s6 1 9 0M34 28c5-3 8 3 13 0s7 1 10 0" stroke-width="1.3"/></svg>';

const stamp = (c, here) => `<button type="button" class="pp-stamp${here ? ' is-here' : ''}" data-city="${esc(c.id)}" aria-pressed="${here}" title="${esc(c.line)}">`
  + `<span class="pp-stamp-paper"><svg viewBox="0 0 40 48" aria-hidden="true">${c.stamp}</svg>${POSTMARK}</span><span class="pp-stamp-name">${esc(c.name)}</span></button>`;

export function createTitle(root) {
  root.classList.add('pp');
  const node = document.createElement('div');
  node.className = 'pp-layer pp-title';
  root.prepend(node);

  let up = false;       // painted, and not yet thrown or hidden
  let asked = false;    // thrown before the game was there to throw it
  let resolve = null;   // show()'s promise
  let detach = null;
  let ink = null;       // lays the paper and the address again (another width, another city)
  let refit = 0;
  window.addEventListener('resize', () => { clearTimeout(refit); refit = setTimeout(() => { if (up) ink?.(); }, 160); });

  function hide() {
    detach?.(); detach = null;
    up = asked = false; resolve = null; ink = null;
    node.classList.remove('is-on');
  }

  function throwIt() {
    if (!up) return;
    if (resolve) { const done = resolve; hide(); done(); return; }
    asked = true;
    const b = node.querySelector('.pp-throw');
    b.textContent = 'Folding the letter…';
    b.setAttribute('aria-disabled', 'true');
  }

  function paint({ best = 0, delivered = false, cities = [], city = null, onCity = null, writing = false } = {}) {
    hide();
    const mark = wordmark();
    const choice = cities.length > 1;
    const record = delivered ? 'Delivered to her' : best > 0 ? `Your best: ${fmt(best)}` : '';
    node.classList.toggle('is-writing', writing);
    node.classList.remove('is-ready');
    node.innerHTML = `<div class="pp-shade"></div><h1 class="pp-name"><span class="pp-sr">Paper Plane</span>${mark.html}</h1>`
      + '<div class="pp-slip"><canvas class="pp-paper" aria-hidden="true"></canvas>'
      + (choice ? `<div class="pp-cities" role="group" aria-labelledby="pp-cities-h"><div class="pp-cities-h" id="pp-cities-h">Choose your city</div><div class="pp-cities-row">${cities.map((c) => stamp(c, c.id === city)).join('')}</div></div>` : '')
      + '<div class="pp-address"><span class="pp-sr"></span><canvas aria-hidden="true"></canvas></div>'
      + '<div class="pp-send"><button type="button" class="pp-throw">Throw the letter</button>'
      + (record ? `<span class="pp-best">${delivered ? SEAL : ''}${record}</span>` : '') + '</div></div>';
    for (const c of node.querySelectorAll('.pp-glow')) mark.glow(c);

    const slip = node.querySelector('.pp-slip'), address = node.querySelector('.pp-address');
    const to = (id) => {
      const name = cities.find((c) => c.id === id)?.name;
      return choice && name ? `To her, across ${name}` : 'To her, across the city';
    };
    ink = () => {
      const text = to(city), w = address.clientWidth;
      address.firstElementChild.textContent = text;
      handOn(address.lastElementChild, text, w, { unit: Math.min(1.3, Math.max(0.92, w / 330)), seed: 4 }).draw(0, Infinity);
      bakeSheet(slip.firstElementChild, slip.offsetWidth, slip.offsetHeight, { seed: 21, dpr: ratio() });
    };
    for (const b of node.querySelectorAll('.pp-stamp')) {
      b.addEventListener('click', () => {
        if (b.dataset.city === city || !up) return;
        // answer at once: the postmark and the address move to the new city while its page loads
        city = b.dataset.city;
        for (const s of node.querySelectorAll('.pp-stamp')) {
          s.classList.toggle('is-here', s === b);
          s.setAttribute('aria-pressed', String(s === b));
        }
        ink();
        detach?.(); detach = null; asked = false; resolve = null; up = false; // no throw from here: this page is going
        onCity?.(city);
      });
    }
    node.querySelector('.pp-throw').addEventListener('click', throwIt);

    // anywhere over the scene throws too, and so do Space and Enter
    const onDown = (e) => {
      if (e.target?.closest?.('.pp-mute, .pp-slip')) return;
      if (e.type === 'keydown') {
        if (e.repeat || (e.key !== ' ' && e.key !== 'Enter') || e.target?.closest?.('button')) return;
        e.preventDefault();
      }
      throwIt();
    };
    // deferred, so the click (or key) that dismissed a previous card does not also throw
    const timer = setTimeout(() => {
      window.addEventListener('pointerdown', onDown);
      window.addEventListener('keydown', onDown);
    }, 0);
    detach = () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onDown);
    };
    up = true;
    ink();
    void node.offsetWidth;
    node.classList.add('is-on');
  }

  return {
    paint,
    show(opts) {
      if (!up && !node.classList.contains('is-on')) paint(opts);
      node.classList.add('is-ready'); // the plane comes to rest at the end of the name
      return new Promise((r) => {
        resolve = r;
        if (asked) throwIt();
      });
    },
    hide,
    fail(text) {
      const send = node.querySelector('.pp-send');
      detach?.(); detach = null;
      if (send) send.innerHTML = `<p class="pp-fail" role="alert">${esc(text)}</p>`;
    },
  };
}

let one = null;
export const startTitle = (root) => (one ??= createTitle(root));
