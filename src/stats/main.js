// The private stats page (/stats): fetches /api/stats and draws it in ink on paper.
// ?demo=1 draws made-up numbers (for local previews; nothing is fetched).
import './stats.css';
import { aggregate } from '../../functions/api/_stats.js';
import { demoRows } from './demo.js';

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (v) => Number(v).toLocaleString('en');
const demo = new URLSearchParams(location.search).has('demo');

const ENDING_LABEL = {
  wall: 'hit a wall', street: 'street', roof: 'a roof', park: 'the park', pond: 'the pond', fountain: 'the fountain',
  water: 'the river', tree: 'a tree', cafe: 'a café table', balcony: 'a balcony', unknown: 'unknown',
};
const LEAVE_LABEL = {
  title: 'on the title', click: 'during the throw', handover: 'just thrown', flight: 'mid-flight', approach: 'nearly there',
  end: 'at a landing / end card', delivered: 'during the delivery', note: 'reading the note', unknown: 'unknown',
};

async function load(days) {
  $('#status').textContent = 'Loading…';
  $('#status').hidden = false;
  try {
    let data;
    if (demo) data = aggregate(demoRows(days), days);
    else {
      const res = await fetch(`/api/stats?days=${days}`, { credentials: 'same-origin' });
      data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    }
    render(data);
    $('#status').hidden = !demo;
    if (demo) $('#status').textContent = 'Demo data — made-up numbers for previewing the layout.';
  } catch (err) {
    $('#content').hidden = true;
    $('#status').textContent = `Couldn't load the stats: ${err.message}`;
  }
}

function render(d) {
  const t = d.totals;
  const c = $('#content');
  c.hidden = false;
  c.innerHTML = `
    <div class="tiles">
      ${tile('Visits', fmt(t.visits), `${t.returningShare}% returning`)}
      ${tile('Played', `${t.playRate}%`, `${fmt(t.players)} visitors threw the plane`)}
      ${tile('Runs per player', t.runsPerPlayer, `${fmt(t.runs)} runs · avg ${t.avgRunSeconds} s`)}
      ${tile('Completion', `${t.completionRate}%`, `of players delivered the letter · ${t.deliveryPerRun}% of runs`)}
    </div>

    ${card('Funnel', 'Share of visits that reached each step (once per visit).',
      bars(d.funnel.map((f) => ({ label: f.step, value: f.sessions, note: `${f.pct}%` })), { max: d.funnel[0]?.sessions || 1 }),
      table(['Step', 'Visits', '% of visits'], d.funnel.map((f) => [f.step, fmt(f.sessions), `${f.pct}%`])))}

    ${card('Where runs end', 'Runs by distance flown when they came down. Deliveries are counted separately.',
      columns(d.dropoff.map((b) => ({ label: b.bucket === '2000+' ? '2 km+' : `${b.bucket} m`, value: b.runs }))),
      table(['From', 'Runs'], d.dropoff.map((b) => [b.bucket === '2000+' ? '2000 m+' : `${b.bucket} m`, fmt(b.runs)])))}

    <div class="pair">
      ${card('How runs end', 'What the letter hit.',
        bars(d.endings.map((e) => ({ label: ENDING_LABEL[e.key] ?? e.key, value: e.n }))),
        table(['Ending', 'Runs'], d.endings.map((e) => [ENDING_LABEL[e.key] ?? e.key, fmt(e.n)])))}
      ${card('Where people leave', 'The game state when the tab was closed or hidden.',
        bars(d.leaveStates.map((e) => ({ label: LEAVE_LABEL[e.key] ?? e.key, value: e.n }))),
        table(['State', 'Leaves'], d.leaveStates.map((e) => [LEAVE_LABEL[e.key] ?? e.key, fmt(e.n)])))}
    </div>

    ${card('Where visitors come from', 'The site that linked here, or the utm_source tag on the link. "direct" = typed, bookmarked or an app that hides the referrer; "unknown" = visits from before sources were tracked.',
      bars(d.sources.map((e) => ({ label: e.key, value: e.visits, note: `${e.playRate}% played` }))),
      table(['Source', 'Visits', 'Played', 'Delivered'], d.sources.map((e) => [e.key, fmt(e.visits), `${e.playRate}%`, `${e.deliveryRate}%`])))}

    ${d.campaigns.length ? card('Campaigns', 'Visits from links tagged with utm_campaign.',
      bars(d.campaigns.map((e) => ({ label: e.key, value: e.visits, note: `${e.playRate}% played` }))),
      table(['Campaign', 'Visits', 'Played', 'Delivered'], d.campaigns.map((e) => [e.key, fmt(e.visits), `${e.playRate}%`, `${e.deliveryRate}%`]))) : ''}

    ${card('Every day', 'Visits, throws and deliveries per day (UTC).', lineChart(d.daily),
      table(['Day', 'Visits', 'Throws', 'Deliveries'], d.daily.map((r) => [r.day, fmt(r.visit), fmt(r.throw), fmt(r.delivered)])))}

    <div class="pair">
      ${card('After the note', 'What players chose after delivering.',
        bars([{ label: 'keep flying', value: d.choices.keep || 0 }, { label: 'fly again', value: d.choices.again || 0 }]),
        table(['Choice', 'Times'], [['keep flying', fmt(d.choices.keep || 0)], ['fly again', fmt(d.choices.again || 0)]]))}
      ${card('Visitors', 'Top countries; device by pointer type.',
        bars(d.countries.map((e) => ({ label: e.key, value: e.n }))) +
        `<p class="small">${Object.entries(d.devices).map(([k, v]) => `${esc(k)} ${fmt(v)}`).join(' · ') || '—'}</p>`,
        table(['Country', 'Visits'], d.countries.map((e) => [e.key, fmt(e.n)])))}
    </div>`;
  wireLineHover(c);
}

const tile = (label, value, sub) => `
  <div class="tile"><div class="tile-label">${esc(label)}</div><div class="tile-value">${esc(value)}</div><div class="tile-sub">${esc(sub)}</div></div>`;

const card = (title, sub, body, tableHtml) => `
  <article class="card">
    <h2>${esc(title)}</h2><p class="sub">${esc(sub)}</p>
    ${body}
    <details><summary>Table</summary>${tableHtml}</details>
  </article>`;

function bars(rows, { max } = {}) {
  if (!rows.length) return '<p class="empty">No data yet.</p>';
  const m = max ?? Math.max(1, ...rows.map((r) => r.value));
  return `<div class="bars">${rows.map((r) => `
    <div class="bar-row" title="${esc(r.label)}: ${fmt(r.value)}${r.note ? ` (${esc(r.note)})` : ''}">
      <span class="bar-label">${esc(r.label)}</span>
      <span class="bar-track"><span class="bar" style="width:${Math.max(r.value > 0 ? 0.8 : 0, (r.value / m) * 100)}%"></span></span>
      <span class="bar-value">${fmt(r.value)}${r.note ? ` <em>${esc(r.note)}</em>` : ''}</span>
    </div>`).join('')}</div>`;
}

function columns(rows) {
  if (!rows.length) return '<p class="empty">No runs yet.</p>';
  const m = Math.max(1, ...rows.map((r) => r.value));
  return `<div class="cols">${rows.map((r) => `
    <div class="col" title="${esc(r.label)}: ${fmt(r.value)} runs">
      <span class="col-value">${fmt(r.value)}</span>
      <span class="col-track"><span class="col-bar" style="height:${Math.max(r.value > 0 ? 1.5 : 0, (r.value / m) * 100)}%"></span></span>
      <span class="col-label">${esc(r.label)}</span>
    </div>`).join('')}</div>`;
}

const SERIES = [['visit', 'Visits'], ['throw', 'Throws'], ['delivered', 'Deliveries']];

function lineChart(daily) {
  if (!daily.length) return '<p class="empty">No days yet.</p>';
  const W = 720, H = 220, L = 40, R = 86, T = 12, B = 26;
  const max = Math.max(1, ...daily.flatMap((r) => SERIES.map(([k]) => r[k] || 0)));
  const x = (i) => L + (daily.length === 1 ? (W - L - R) / 2 : (i / (daily.length - 1)) * (W - L - R));
  const y = (v) => T + (1 - v / max) * (H - T - B);
  const ticks = [0, max / 2, max].map((v) => Math.round(v));
  const grid = ticks.map((v) => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="axis" x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`).join('');
  const xl = [0, Math.floor((daily.length - 1) / 2), daily.length - 1].filter((v, i, a) => a.indexOf(v) === i)
    .map((i) => `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="middle">${esc(daily[i].day.slice(5))}</text>`).join('');
  const last = daily.length - 1;
  const lines = SERIES.map(([k, name], si) => {
    const pts = daily.map((r, i) => `${x(i).toFixed(1)},${y(r[k] || 0).toFixed(1)}`).join(' ');
    const dots = daily.length <= 2 ? daily.map((r, i) => `<circle class="s${si + 1}" cx="${x(i)}" cy="${y(r[k] || 0)}" r="4"/>`).join('') : '';
    return `<polyline class="line s${si + 1}" points="${pts}"/>${dots}
      <text class="direct" x="${x(last) + 8}" y="${y(daily[last][k] || 0) + 4 + (si - 1) * 0}">${esc(name)}</text>`;
  }).join('');
  const legend = SERIES.map(([, name], si) => `<span class="key"><i class="sw s${si + 1}"></i>${esc(name)}</span>`).join('');
  return `<div class="legend">${legend}</div>
    <div class="line-wrap" data-daily='${esc(JSON.stringify(daily))}' data-geo='${JSON.stringify({ W, L, R, n: daily.length })}'>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Visits, throws and deliveries per day">
        ${grid}${xl}${lines}<line class="cross" x1="0" x2="0" y1="${T}" y2="${H - B}" visibility="hidden"/>
      </svg>
      <div class="tip" hidden></div>
    </div>`;
}

function wireLineHover(root) {
  const wrap = $('.line-wrap', root);
  if (!wrap) return;
  const daily = JSON.parse(wrap.dataset.daily), g = JSON.parse(wrap.dataset.geo);
  const svg = $('svg', wrap), cross = $('.cross', wrap), tip = $('.tip', wrap);
  svg.addEventListener('pointermove', (ev) => {
    const r = svg.getBoundingClientRect();
    const vx = ((ev.clientX - r.left) / r.width) * g.W;
    const i = g.n === 1 ? 0 : Math.round(((vx - g.L) / (g.W - g.L - g.R)) * (g.n - 1));
    if (i < 0 || i >= g.n) { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; return; }
    const cx = g.n === 1 ? (g.W - g.R + g.L) / 2 : g.L + (i / (g.n - 1)) * (g.W - g.L - g.R);
    cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('visibility', 'visible');
    const d = daily[i];
    tip.innerHTML = `<b>${esc(d.day)}</b>${SERIES.map(([k, n], si) => `<div><i class="sw s${si + 1}"></i>${esc(n)} <span>${fmt(d[k] || 0)}</span></div>`).join('')}`;
    tip.hidden = false;
    const px = (cx / g.W) * r.width;
    tip.style.left = `${Math.min(r.width - 150, px + 12)}px`;
  });
  svg.addEventListener('pointerleave', () => { cross.setAttribute('visibility', 'hidden'); tip.hidden = true; });
}

function table(head, rows) {
  if (!rows.length) return '<p class="empty">No data.</p>';
  return `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

let days = 30;
for (const b of document.querySelectorAll('.filters button')) {
  b.addEventListener('click', () => {
    days = Number(b.dataset.days);
    for (const o of document.querySelectorAll('.filters button')) o.setAttribute('aria-pressed', String(o === b));
    load(days);
  });
}
load(days);
