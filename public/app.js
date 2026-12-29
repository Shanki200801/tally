// All data shown here arrives from a public endpoint, so it is only ever set as text, never as HTML.
const app = document.getElementById('app');
const SVG = 'http://www.w3.org/2000/svg';
let range = localStorage.getItem('range') || '7d';

function h(tag, attrs, ...kids) {
  const node = tag === 'svg' || tag === 'rect' || tag === 'title'
    ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith('on')) node[k] = v; else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return node;
}

const n = (v) => Math.round(Number(v || 0)).toLocaleString();
const dur = (ms) => {
  const s = Math.round(Number(ms || 0) / 1000);
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
};
const when = (t) => new Date(t).toLocaleString(undefined, range === '24h' ? { hour: 'numeric' } : { month: 'short', day: 'numeric' });

async function api(path) {
  const res = await fetch(path);
  if (res.status === 401) { login(); throw new Error('unauthorized'); }
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

function login(message) {
  const input = h('input', { type: 'password', placeholder: 'Password', autofocus: 'autofocus', autocomplete: 'current-password' });
  app.replaceChildren(h('form', {
    onsubmit: async (e) => {
      e.preventDefault();
      const res = await fetch('/api/login', { method: 'POST', body: JSON.stringify({ token: input.value }) });
      if (res.ok) render(); else login('Wrong password');
    },
  }, input, h('button', {}, 'Sign in')), h('p', { class: 'empty', style: 'text-align:center' }, message || ''));
}

function header(title, live) {
  return h('header', {},
    h('h1', {}, h('a', { href: '#' }, 'tally'), title ? ` / ${title}` : ''),
    live != null && h('span', { class: 'empty' }, `${live} active now`),
    ['24h', '7d', '30d', '90d'].map((r) => h('button', {
      'aria-pressed': String(r === range),
      onclick: () => { range = r; localStorage.setItem('range', r); render(); },
    }, r)));
}

function chart(series, small) {
  const max = Math.max(1, ...series.map((p) => p.pageviews));
  const w = 100 / series.length;
  return h('svg', { viewBox: '0 0 100 100', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Page views over time' },
    series.map((p, i) => {
      const height = (p.pageviews / max) * 98;
      const tip = h('title', {}, `${when(p.t)}: ${p.pageviews} views, ${p.visitors} visitors`);
      return h('rect', { x: i * w + w * 0.1, width: w * 0.8, y: 100 - Math.max(height, small ? 1 : 0.5), height: Math.max(height, small ? 1 : 0.5) }, tip);
    }));
}

function stat(label, value, cur, prev, lowerIsBetter) {
  let change = null;
  if (prev) {
    const pct = Math.round(((cur - prev) / prev) * 100);
    if (pct) change = h('span', { class: (pct > 0) !== !!lowerIsBetter ? 'up' : 'down' }, ` ${pct > 0 ? '+' : ''}${pct}%`);
  }
  return h('div', { class: 'card stat' }, h('span', {}, label), h('b', {}, value), change);
}

function table(title, rows, cols, opts = {}) {
  const max = Math.max(1, ...rows.map((r) => Number(r[cols[0][1]])));
  return h('div', { class: `card ${opts.wrap ? 'wrap' : ''}` }, h('h2', {}, title),
    rows.length ? h('table', {},
      h('tr', {}, h('th', {}, ''), cols.map(([label]) => h('th', {}, label))),
      rows.map((r) => h('tr', {},
        h('td', { class: 'bar', style: `--w:${(Number(r[cols[0][1]]) / max) * 100}%`, title: String(r.key) }, String(r.key)),
        cols.map(([, key, fmt]) => h('td', {}, (fmt || n)(r[key]))))))
      : h('div', { class: 'empty' }, 'Nothing yet'));
}

function heatmap(cells) {
  const max = Math.max(1, ...cells.map((c) => c.views));
  const at = new Map(cells.map((c) => [`${c.dow}-${c.hour}`, c.views]));
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return h('div', { class: 'card' }, h('h2', {}, 'When people visit (day × hour)'), h('div', { class: 'heat' },
    days.map((day, d) => [h('span', {}, day), Array.from({ length: 24 }, (_, hour) => {
      const v = at.get(`${d}-${hour}`) || 0;
      return h('i', { style: `opacity:${v ? 0.2 + 0.8 * (v / max) : 0.07}`, title: `${day} ${hour}:00 — ${v} views` });
    })])));
}

async function overviewPage() {
  const sites = await api(`/api/overview?range=${range}`);
  sites.sort((a, b) => b.totals.visitors - a.totals.visitors || a.name.localeCompare(b.name));
  const sum = (k) => sites.reduce((t, s) => t + Number(s.totals[k] || 0), 0);
  app.replaceChildren(header(),
    h('div', { class: 'stats' },
      stat('Sites', n(sites.length)), stat('Visitors', n(sum('visitors'))),
      stat('Page views', n(sum('pageviews'))), stat('Sessions', n(sum('sessions')))),
    sites.length ? h('div', { class: 'grid' }, sites.map((s) => h('a', { class: 'card', href: `#${s.id}` },
      h('b', {}, s.name),
      h('div', { class: 'empty' }, `${n(s.totals.visitors)} visitors · ${n(s.totals.pageviews)} views · ${dur(s.totals.session_ms)} avg active`),
      chart(s.series, true))))
      : h('p', { class: 'empty' }, 'No sites yet. Add one: tally sites add <id> --domain example.com'));
}

async function sitePage(id) {
  const d = await api(`/api/sites/${encodeURIComponent(id)}?range=${range}`);
  const t = d.totals, p = d.previous;
  const views = [['Visitors', 'visitors'], ['Views', 'views']];
  const count = [['Count', 'views']];
  const events = d.events.map((e) => ({ ...e, key: e.detail ? `${e.name}: ${e.detail}` : e.name }));
  const journeys = d.journeys.map((j) => ({
    ...j, key: `${new Date(j.started).toLocaleString()} · ${[j.country, j.device, j.ref].filter(Boolean).join(' · ')} · ${j.trail}`,
  }));
  app.replaceChildren(header(id, d.live),
    h('div', { class: 'stats' },
      stat('Visitors', n(t.visitors), t.visitors, p.visitors),
      stat('Page views', n(t.pageviews), t.pageviews, p.pageviews),
      stat('Sessions', n(t.sessions), t.sessions, p.sessions),
      stat('Active time / session', dur(t.session_ms), t.session_ms, p.session_ms),
      stat('Pages / session', Number(t.pages_per_session || 0).toFixed(1), t.pages_per_session, p.pages_per_session),
      stat('Bounce rate', `${n(t.bounce)}%`, t.bounce, p.bounce, true),
      stat('Scroll depth', `${n(t.scroll)}%`, t.scroll, p.scroll),
      stat('Largest paint', t.lcp ? (t.lcp < 1000 ? `${n(t.lcp)}ms` : `${(t.lcp / 1000).toFixed(1)}s`) : '–', t.lcp, p.lcp, true)),
    h('div', { class: 'card', style: 'margin-top:12px' }, h('h2', {}, 'Page views'), chart(d.series),
      h('div', { class: 'empty', style: 'display:flex;justify-content:space-between' },
        h('span', {}, when(d.series[0].t)), h('span', {}, when(d.series[d.series.length - 1].t)))),
    h('div', { class: 'grid' },
      table('Pages', d.pages, [['Views', 'views'], ['Time', 'ms', dur], ['Scroll', 'scroll', (v) => `${n(v)}%`]]),
      table('Referrers', d.refs, views),
      table('Entry pages', d.entries, count),
      table('Exit pages', d.exits, count),
      table('Paths taken', d.flows, count, { wrap: true }),
      table('Events and clicks', events, [['Count', 'count'], ['People', 'visitors']]),
      table('Campaigns', d.campaigns, views),
      table('Countries', d.countries, views),
      table('Devices', d.devices, views),
      table('Browsers', d.browsers, views),
      table('Operating systems', d.os, views),
      table('Screens', d.screens, views),
      table('Languages', d.langs, views),
      table('JavaScript errors', d.errors, [['Count', 'count']], { wrap: true })),
    h('div', { class: 'grid' }, heatmap(d.heatmap)),
    h('div', { style: 'margin-top:12px' }, table('Recent sessions', journeys, [['Pages', 'pages'], ['Active', 'active_ms', dur]], { wrap: true })));
}

async function render() {
  try {
    const id = location.hash.slice(1);
    await (id ? sitePage(id) : overviewPage());
  } catch (e) {
    if (e.message !== 'unauthorized') app.replaceChildren(header(), h('p', { class: 'down' }, `Could not load: ${e.message}`));
  }
}
addEventListener('hashchange', render);
setInterval(() => { if (document.visibilityState === 'visible' && !app.querySelector('form')) render(); }, 60000);
render();
