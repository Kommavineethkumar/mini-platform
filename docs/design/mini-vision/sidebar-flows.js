/* Sidebar page: shared UI kit (window.SBX) and the 33 TAB flow renderers (window.SIDEBAR_RENDERERS).
   Design language: Rooms (the sidebar is a miniature of the screen). Flows about Thread + Lens (the built sidebar) say so on screen. */
{
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IC = {
  plus: 'M7 2.5v9M2.5 7h9', x: 'M3.5 3.5l7 7M10.5 3.5l-7 7', chev: 'M3.5 5.5L7 9l3.5-3.5', chevr: 'M5.5 3.5L9 7l-3.5 3.5',
  search: 'M6 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM9 9l3 3', dots: 'M2.8 7h1.2M6.4 7h1.2M10 7h1.2', pin: 'M5 2h4l-.5 4 2 2H3.5l2-2zM7 8v4',
  clock: 'M7 2a5 5 0 1 0 0 10A5 5 0 0 0 7 2zM7 4.5V7l2 1.2', check: 'M3 7.5l2.8 2.7L11 4.2', moon: 'M10.5 8.5A4.5 4.5 0 0 1 5.5 3.5a4.5 4.5 0 1 0 5 5z',
  undo: 'M4.5 3L2.5 5l2 2M2.7 5H8a3 3 0 0 1 0 6H6', spark: 'M7 1.5l1.2 3.3L11.5 6 8.2 7.2 7 10.5 5.8 7.2 2.5 6l3.3-1.2z', list: 'M3 4h8M3 7h8M3 10h8',
  grid: 'M2.5 2.5h3.5v3.5H2.5zM8 2.5h3.5v3.5H8zM2.5 8h3.5v3.5H2.5zM8 8h3.5v3.5H8z', gear: 'M7 5a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM7 1.8v1.4M7 10.8v1.4M1.8 7h1.4M10.8 7h1.4M3.3 3.3l1 1M9.7 9.7l1 1M10.7 3.3l-1 1M4.3 9.7l-1 1',
  book: 'M3 2.5h5.5a2 2 0 0 1 2 2v7H5a2 2 0 0 1-2-2zM3 9.5a2 2 0 0 1 2-2h5.5', bell: 'M7 2.5a3 3 0 0 0-3 3v2L3 9.5h8L10 7.5v-2a3 3 0 0 0-3-3zM6 11a1 1 0 0 0 2 0',
  lock: 'M4 6.5h6v5H4zM5.2 6.5V5a1.8 1.8 0 0 1 3.6 0v1.5', refresh: 'M11 7a4 4 0 1 1-1.2-2.8M11 2.5v2.2H8.8', trash: 'M3.5 4h7M5.5 4V2.8h3V4M4.5 4l.4 7h4.2l.4-7',
  grip: 'M5 3.5h.1M9 3.5h.1M5 7h.1M9 7h.1M5 10.5h.1M9 10.5h.1', lanes: 'M3 2.5v9M7 2.5v9M11 2.5v9', play: 'M4.5 3l6 4-6 4z', up: 'M7 11V3M3.5 6.5L7 3l3.5 3.5',
  down: 'M7 3v8M3.5 7.5L7 11l3.5-3.5', left: 'M11 7H3M6.5 3.5L3 7l3.5 3.5', copy: 'M5 5h6v6H5zM3 9V3h6', cal: 'M2.5 4h9v7.5h-9zM2.5 6.5h9M5 2.5v2.5M9 2.5v2.5',
  mail: 'M2.5 3.5h9v7h-9zM2.5 4l4.5 3.5L11.5 4', edit: 'M3 11l.5-2.5 5.5-5.5 2 2-5.5 5.5zM8 4l2 2', pause: 'M5 3.5v7M9 3.5v7', warn: 'M7 2.5l5 9H2zM7 6v2.5M7 10h.1'
};
const ic = (n, s = 14) => `<svg class="x-ic" width="${s}" height="${s}" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[n] || ''}"/></svg>`;
const N = ' data-flow-next';
const GO = i => ` data-flow-go="${i}"`;

/* ---------- sample workspace (fictional, same as the sidebar mock) ---------- */
const ST = {
  sidebar: { n: 'Sidebar redesign', c: 'blue', r: '1:50–2:40 PM' }, audit: { n: 'Audit queue', c: 'orange', r: '10:00–11:30 AM' },
  webkit: { n: 'WebKitGTK build', c: 'green', r: '11:30 AM–12:30 PM' }, prep: { n: 'Interview prep', c: 'purple', r: '9:00–9:40 AM' },
  trip: { n: 'Bengaluru trip', c: 'teal', r: '' }, cook: { n: 'Weekend cooking', c: 'amber', r: '' }
};
const scol = c => 'var(--s-' + c + ')';
const SC = k => scol(ST[k] ? ST[k].c : 'gray');
const tmin = s => { const m = /(\d+):(\d+)\s*(AM|PM)/.exec(s || ''); return m ? ((+m[1] % 12) + (m[3] === 'PM' ? 12 : 0)) * 60 + +m[2] : 0; };
const T = {
  pr: { t: 'PR #212 · sidebar layouts', l: 'G', c: '#3b414d', s: 'sidebar', m: '2:38 PM', a: 'browser', u: 'github.com/mini/mini-platform/pull/212' },
  tsx: { t: 'Sidebar.tsx', l: 'E', c: '#2f9aa6', s: 'sidebar', m: '2:31 PM', a: 'editor', u: 'mini://editor/ui/shell/src/frame/Sidebar.tsx' },
  sbm: { t: 'sidebarModel.ts', l: 'E', c: '#2f9aa6', s: 'sidebar', m: '2:05 PM', a: 'editor', u: 'mini://editor/ui/shell/src/state/sidebarModel.ts' },
  cl: { t: 'closed.ts', l: 'E', c: '#2f9aa6', s: 'sidebar', m: '1:20 PM', a: 'editor', u: 'mini://editor/apps/browser/src/core/closed.ts' },
  arc: { t: 'Arc help: Spaces', l: 'A', c: '#7a61d4', s: 'sidebar', m: '2:12 PM', a: 'browser', u: 'help.arc.example/spaces' },
  dn: { t: 'Day + Stacks notes', l: 'N', c: '#d9a53a', s: 'sidebar', m: '1:50 PM', a: 'notes', u: 'mini://notes/day-stacks' },
  es: { t: 'Elasticsearch bulk API', l: 'E', c: '#3aa08b', s: 'audit', m: '11:25 AM', a: 'browser', u: 'elastic.co/guide/elasticsearch/reference/bulk' },
  rb: { t: 'Ring buffer vs durable queue', l: 'R', c: '#c9694f', s: 'audit', m: '10:50 AM', a: 'browser', u: 'blog.example.dev/ring-buffer-vs-durable-queue' },
  ad: { t: 'ADMP audit design', l: 'N', c: '#d9a53a', s: 'audit', m: '10:12 AM', a: 'notes', u: 'mini://notes/admp-audit-design' },
  wk: { t: 'webkit2gtk-4.1 docs', l: 'W', c: '#3f78d8', s: 'webkit', m: '12:28 PM', a: 'browser', u: 'webkitgtk.org/reference/webkit2gtk-4.1' },
  wry: { t: 'wry issue #1208', l: 'G', c: '#3b414d', s: 'webkit', m: '12:10 PM', a: 'browser', u: 'github.com/tauri-apps/wry/issues/1208' },
  lp: { t: 'Linux packaging', l: 'N', c: '#d9a53a', s: 'webkit', m: '11:45 AM', a: 'notes', u: 'mini://notes/linux-packaging' },
  cb: { t: 'cargo build', l: 'T', c: '#4a4f5c', s: 'webkit', m: '12:20 PM', a: 'terminal', u: 'mini://terminal/mini-platform' },
  ts: { t: 'Two Sum · Blind 75', l: 'T', c: '#d9923a', s: 'prep', m: '9:35 AM', a: 'browser', u: 'practice.example/problems/two-sum' },
  bfs: { t: 'Graph BFS patterns', l: 'G', c: '#5a7d3a', s: 'prep', m: '9:12 AM', a: 'browser', u: 'patterns.example/graph-bfs' },
  hig: { t: 'Sidebars · Apple HIG', l: 'A', c: '#555a66', s: null, m: '2:25 PM', a: 'browser', u: 'developer.example/design/sidebars' },
  wwdc: { t: 'WWDC · Liquid Glass talk', l: 'V', c: '#cf4a4a', s: null, m: '1:58 PM', a: 'browser', u: 'video.example/watch/liquid-glass' },
  nav: { t: 'NavigationSplitView docs', l: 'S', c: '#e07a2f', s: null, m: '1:40 PM', a: 'browser', u: 'docs.example/navigationsplitview' },
  hn: { t: 'Hacker News', l: 'Y', c: '#e07a2f', s: null, m: '2:25 PM', a: 'browser', u: 'news.ycombinator.com' },
  wx: { t: 'Weather · Chennai', l: 'W', c: '#4e9ad9', s: null, m: '2:36 PM', a: 'browser', u: 'weather.example/chennai' },
  fl: { t: 'Flights CJB to BLR', l: 'F', c: '#2f6fe4', s: null, m: '12:40 PM', a: 'browser', u: 'flights.example/cjb-blr' },
  ho: { t: 'Hotels near Indiranagar', l: 'H', c: '#c9694f', s: null, m: '12:35 PM', a: 'browser', u: 'stays.example/indiranagar' },
  rec: { t: 'Pad Thai recipe', l: 'S', c: '#d9923a', s: null, m: '11:50 AM', a: 'browser', u: 'saltandstove.example/pad-thai' },
  rec2: { t: 'Mango sticky rice', l: 'S', c: '#d9923a', s: null, m: '11:45 AM', a: 'browser', u: 'saltandstove.example/mango-sticky-rice' },
  run1: { t: 'Summarising 6 PRs', l: 'A', c: '#d0641f', s: 'sidebar', m: '60%', a: 'agent', u: 'mini://agent/run/r1' },
  run2: { t: 'Push audit-batch', l: 'A', c: '#d0641f', s: 'audit', m: 'waiting', a: 'agent', u: 'mini://agent/run/r2' },
  lg: { t: 'Read Liquid Glass HIG', l: 'A', c: '#555a66', s: null, m: '9:05 AM', a: 'browser', u: 'developer.example/design/liquid-glass' },
  pri: { t: "Reply to Priya's review", l: 'G', c: '#3b414d', s: null, m: '8:50 AM', a: 'browser', u: 'github.com/mini/mini-platform/pull/209' }
};
const APPS = {
  browser: { n: 'Browser', l: 'B', c: '#4f7fe0', v: 'var(--s-blue)', acts: ['New tab', 'Reopen closed tab', 'Downloads'] },
  editor: { n: 'Editor', l: 'E', c: '#2f9aa6', v: 'var(--s-teal)', acts: ['New file', 'Open recent', 'Go to symbol'] },
  notes: { n: 'Notes', l: 'N', c: '#d9a53a', v: 'var(--s-amber)', acts: ['New note', 'Daily note', 'Search notes'] },
  agent: { n: 'Agent', l: 'A', c: '#d0641f', v: 'var(--s-orange)', acts: ['New chat', 'Runs', 'Rules'] },
  terminal: { n: 'Terminal', l: 'T', c: '#4a4f5c', v: 'var(--s-gray)', acts: ['New session', 'Split', 'Clear'] }
};
const RM = {
  sidebar: { n: 'Sidebar redesign', c: 'blue', last: 'now', vis: [8, 30, 52, 70, 96], panes: [{ k: 'pr', w: 1 }, { k: 'tsx', w: 1 }], tabs: ['pr', 'tsx', 'arc', 'dn'], run: 'run1' },
  audit: { n: 'Audit queue', c: 'orange', last: '11:25 AM', vis: [5, 18, 26], needs: 1, panes: [{ k: 'es', w: 1.2 }, { k: 'ad', w: 1 }, { k: 'run2', w: .9 }], tabs: ['es', 'rb', 'ad'], run: 'run2' },
  webkit: { n: 'WebKitGTK build', c: 'green', last: '12:28 PM', vis: [28, 40, 55], panes: [{ k: 'wk', w: 1 }, { k: 'cb', w: 1 }], tabs: ['wk', 'wry', 'lp'] },
  prep: { n: 'Interview prep', c: 'purple', last: '9:35 AM', vis: [2, 10], panes: [{ k: 'ts', w: 1 }], tabs: ['ts', 'bfs'] },
  trip: { n: 'Bengaluru trip', c: 'teal', last: 'just now', vis: [96], hidden: 1, panes: [{ k: 'fl', w: 1 }], tabs: ['fl', 'ho'] },
  cook: { n: 'Weekend cooking', c: 'amber', last: 'just now', vis: [96], hidden: 1, panes: [{ k: 'rec', w: 1 }], tabs: ['rec', 'rec2'] }
};
const RMV = () => Object.keys(RM).filter(x => !RM[x].hidden);
const FAVS = [
  { k: 'mail', t: 'Mail', l: 'M', c: '#4d8ff0', b: 3 }, { k: 'cal', t: 'Calendar', l: 'C', c: '#d9783f' }, { k: 'gh', t: 'GitHub', l: 'G', c: '#3b414d' },
  { k: 'chat', t: 'Chat', l: 'C', c: '#3fa56b' }, { k: 'notes', t: 'Notes', l: 'N', c: '#d9a53a' }, { k: 'term', t: 'Terminal', l: 'T', c: '#4a4f5c' },
  { k: 'agent', t: 'Agent', l: 'A', c: '#d0641f' }, { k: 'music', t: 'Music', l: 'M', c: '#cc4f86' }
];
const LOOSE = ['hig', 'wwdc', 'nav', 'fl', 'ho', 'rec', 'rec2', 'hn', 'wx'];

/* ---------- atoms ---------- */
const fv = (t, lg) => `<span class="x-fv${lg ? ' lg' : ''}" style="--fc:${t.c}">${E(t.l)}</span>`;
const kb = s => `<kbd class="x-k">${E(s)}</kbd>`;
const PN = { 2: ['left', 'right'], 3: ['left', 'middle', 'right'] };
const mark = (i, n, f, dock) => {
  const cw = 13 / n; let g = '<rect x=".5" y=".5" width="13" height="10" rx="2.2"/>';
  for (let k = 1; k < n; k++) g += `<path d="M${(.5 + cw * k).toFixed(1)} .5v10"/>`;
  g += dock ? '<rect x="1.9" y="7.3" width="10.2" height="2.3" rx=".8" fill="currentColor" stroke="none"/>' : `<rect x="${(.5 + cw * i + 1.4).toFixed(1)}" y="2.4" width="${(cw - 2.8).toFixed(1)}" height="6.2" rx="1" fill="currentColor" stroke="none"/>`;
  const w = dock ? 'In the dock' : 'In the ' + PN[n][i] + ' pane';
  return `<span class="x-pm${f ? ' f' : ''}" title="${w}" role="img" aria-label="${w}"><svg width="14" height="11" viewBox="0 0 14 11" fill="none" stroke="currentColor" stroke-width="1" aria-hidden="true">${g}</svg></span>`;
};
function row(k, o = {}) {
  const t = typeof k === 'string' ? T[k] : k;
  return `<div class="x-row${o.sel ? ' sel' : ''}${o.dim ? ' dim' + (o.dim === 2 ? ' dim2' : '') : ''}${o.hov ? ' hov' : ''}${o.cls ? ' ' + o.cls : ''}" role="button" tabindex="0"${o.drag ? ' draggable="true"' : ''} ${o.a || ''} style="--sc:${t.s ? SC(t.s) : 'transparent'}${o.st ? ';' + o.st : ''}">${o.pre || ''}${fv(t)}<span class="t">${E(o.title || t.t)}</span>${o.dot && t.s ? '<i class="x-dot"></i>' : ''}${o.mark || ''}${o.post || ''}<span class="m">${o.meta == null ? E(t.m || '') : o.meta}</span>${o.x ? `<button type="button" class="x-x" aria-label="Close tab" ${o.xa || ''}>${ic('x', 11)}</button>` : ''}</div>`;
}
const runRow = (k, o = {}) => {
  const t = T[k], needs = k === 'run2';
  return `<div class="x-run${needs ? ' needs' : ''}${o.pulse ? ' live' : ''}" role="button" tabindex="0" ${o.a || ''}><span class="x-ri">${ic('spark')}</span><span class="t">${needs ? 'Waiting for approval: push audit-batch' : o.line || 'Summarising 6 PRs · reading #212'}</span>${needs ? `<button type="button" class="x-b acc" ${o.ra || ''}>Review</button>` : `<span class="m">${o.pct || '60%'}</span><i class="x-bar" style="--p:${o.pct || '60%'}"></i>`}</div>`;
};
const sec = (t, r) => `<div class="x-sec"><span>${t}</span>${r || ''}</div>`;
const fan = (ks, sq) => `<span class="x-fan${sq ? ' sq' : ''}">${ks.slice(0, 3).map((k, i) => `<i style="--fc:${(T[k] || k).c};--i:${i}"></i>`).join('')}</span>`;
const pill = (t, cls) => `<span class="x-pill${cls ? ' ' + cls : ''}">${t}</span>`;
const hint = (msg, label, a, tag) => `<div class="x-hint">${tag ? pill(tag, tag.indexOf('Thread') === 0 ? 'built' : '') : ''}<span class="x-hm">${msg}</span>${label ? `<button type="button" class="btn primary" ${a || N}>${label}</button>` : ''}</div>`;
const menu = (items, o = {}) => `<div class="x-menu" role="menu" style="${o.st || 'top:120px;left:28px'}" ${o.id ? 'aria-label="' + o.id + '"' : ''}>${items.map(it => {
  if (it === '-') return '<hr>';
  const [label, a, ext] = it, e = ext || {};
  return `<button type="button" class="x-mi${e.on ? ' on' : ''}${e.danger ? ' danger' : ''}" role="menuitem" ${a || ''}>${e.ic ? ic(e.ic, 13) : '<span class="x-ico"></span>'}<span class="t">${label}</span>${e.k ? kb(e.k) : ''}${e.sub ? ic('chevr', 11) : ''}${e.check ? ic('check', 12) : ''}</button>`;
}).join('')}</div>`;
const sheet = (title, inner, foot, o = {}) => `<div class="x-scrim"></div><div class="x-sheet" role="dialog" aria-label="${E(title)}" style="${o.st || ''}"><div class="x-sh">${title}</div><div class="x-sb">${inner}</div>${foot ? `<div class="x-sf">${foot}</div>` : ''}</div>`;
const toast = (msg, btn) => `<div class="x-toast" role="status"><span>${msg}</span>${btn || ''}</div>`;
const pageTitleOf = u => { u = (u || '').trim() || 'elastic.co/guide/bulk'; const host = u.replace(/^https?:\/\//, '').split('/')[0]; const known = /bulk|elastic/i.test(u); return { t: known ? 'Elasticsearch bulk API' : host.replace(/^www\./, '').split('.')[0].replace(/^./, x => x.toUpperCase()) + ' · ' + host, l: (known ? 'E' : host[0] || 'W').toUpperCase(), c: known ? '#3aa08b' : '#6a7bd0', u: u.replace(/^https?:\/\//, ''), s: null, a: 'browser', m: 'now' }; };

/* ---------- page bodies and panes ---------- */
function pageBody(ak, t) {
  if (ak === 'editor') return `<div class="x-code">${['export function Sidebar() {', '  const lens = lensFor(app)', '  return <Rooms rooms={rooms}/>', '}', ''].map((s, i) => `<div><span>${i + 1}</span>${E(s)}</div>`).join('')}<i class="x-p"></i><i class="x-p s"></i></div>`;
  if (ak === 'notes') return `<div class="x-pt">${E(t.t)}</div><i class="x-p"></i><i class="x-p"></i><i class="x-p s"></i><i class="x-p"></i><i class="x-p s"></i>`;
  if (ak === 'terminal') return `<div class="x-term"><div>$ cargo build --release</div><div>   Compiling mini-host v0.9.2</div><div>   Compiling mini-shell v0.9.2</div><div class="ok">    Finished in 41.2s</div></div>`;
  if (ak === 'agent') return `<div class="x-bub me">Push the audit-batch branch</div><div class="x-bub">Ready. 3 commits, tests green. Needs your approval to push.</div><i class="x-p s"></i>`;
  return `<div class="x-pt">${E(t.t)}</div><i class="x-hero"></i><i class="x-p"></i><i class="x-p"></i><i class="x-p s"></i>`;
}
function pane(p, i) {
  const t = Object.assign({}, T[p.k] || {}, p.t ? { t: p.t } : {}), ak = p.a || t.a || 'browser', a = APPS[ak];
  const addr = p.addr != null ? p.addr : `<span class="x-addr">${ic('lock', 11)}<span class="t">${E(p.u || t.u || t.t)}</span></span>`;
  return `<div class="x-pane${p.f ? ' f' : ''}${p.dim ? ' dim' : ''}${p.cls ? ' ' + p.cls : ''}" style="--w:${p.w || 1};--ac:${a.v}" data-pane="${i}" ${p.at || ''}><div class="x-ph">${fv(a)}${addr}${p.ph || ''}</div><div class="x-pb">${p.body != null ? p.body : pageBody(ak, t)}</div>${p.sb != null ? `<i class="x-sbar" style="--p:${p.sb}%"></i>` : ''}${p.over || ''}</div>`;
}
const main = (panes, o = {}) => `<section class="sbx-main" aria-label="Screen"><div class="x-cols">${panes.map(pane).join('')}</div>${o.hint || ''}${o.over || ''}</section>`;
const rp = (k, f, ov) => RM[k].panes.map((p, i) => Object.assign({}, p, { f: i === (f || 0) }, (ov && ov[i]) || {}));

/* ---------- the miniature (Rooms) ---------- */
function mini(k, o = {}) {
  const r = o.room || RM[k], ps = o.panes || r.panes, foc = o.focus == null ? 0 : o.focus, big = !!o.big;
  const cells = ps.map((p, i) => {
    const t = T[p.k], a = APPS[t.a], at = o.cellA ? o.cellA(i) : '';
    const attrs = big ? ` role="button" tabindex="0" aria-pressed="${i === foc}" ${at}` : '';
    const dr = o.drop && o.drop.i === i ? ' drop drop-' + (o.drop.side || 'c') : '';
    return `<div class="x-cell${big && i === foc ? ' f' : ''}${dr}${o.cellCls ? ' ' + o.cellCls(i) : ''}" style="--w:${p.w || 1};--ac:${a.v}" data-cell="${i}"${attrs} aria-label="${a.n} pane: ${E(t.t)}"><span class="x-mhd">${fv(a)}<span class="t">${E(t.t)}</span></span><i class="x-hero"></i><i class="x-ln"></i><i class="x-ln s"></i>${o.cellX ? o.cellX(i) : ''}</div>`;
  }).join('');
  return `<div class="x-mini ${big ? 'big' : 'sm'}${o.cls ? ' ' + o.cls : ''}" style="--rc:${scol(r.c || 'gray')}"${big ? ` role="group" aria-label="Current room: ${E(r.n)}"` : ' aria-hidden="true"'}><div class="x-cells">${cells}</div>${o.dock ? `<div class="x-dock">${ic('lanes', 10)}${o.dock}</div>` : ''}</div>`;
}
const visStrip = k => `<span class="x-vs" style="--sc:${scol(RM[k].c)}" role="img" aria-label="Visits today">${RM[k].vis.map(p => `<i style="left:${p}%"></i>`).join('')}<b></b></span>`;
const roomRow = (k, o = {}) => { const r = RM[k]; return `<div class="x-rr${o.cls ? ' ' + o.cls : ''}" role="button" tabindex="0" data-room="${k}" ${o.a ? o.a(k) : ''} aria-label="Go to ${E(r.n)}, last here ${r.last}">${mini(k, { room: o.room })}<span class="x-rx"><span class="x-rn">${E(o.name || r.n)}${r.needs && !o.noNeeds ? '<i class="x-nd" title="Needs you"></i>' : ''}</span><span class="m">${o.sub || 'last here ' + r.last}</span>${visStrip(k)}</span></div>`; };
const hall = (o = {}) => `<div class="x-hall"><div class="x-tray${o.cls ? ' ' + o.cls : ''}"><div class="x-row" role="button" tabindex="0" ${o.a || ''}>${fan(o.keys || LOOSE, 1)}<span class="t">${o.label || 'Hallway · ' + (o.n == null ? LOOSE.length : o.n) + ' loose tabs'}</span>${ic('chev', 12)}</div>${o.busy ? `<span class="x-b busy">${ic('refresh', 11)}Sorting…</span>` : `<button type="button" class="x-b" ${o.tidyA || ''}>${ic('spark', 11)}Tidy</button>`}</div></div>`;
const later = (items, o = {}) => items && items.length ? sec('Later · ' + items.length) + items.map(([k, w, x]) => row(k, { pre: `<span class="x-lic">${ic('moon', 12)}</span>`, meta: E(w), cls: (x && x.cls) || '', a: (x && x.a) || '', post: (x && x.post) || '' })).join('') : '';
function roomRows(k, f, o = {}) {
  const r = RM[k], ps = o.panes || r.panes.map(p => p.k), n = ps.length;
  const foApp = T[ps[f] || ps[0]].a;
  const keys = (o.keys || r.tabs).slice().sort((a, b) => ((T[b].a === foApp) - (T[a].a === foApp)) || tmin(T[b].m) - tmin(T[a].m));
  const rows = keys.map(t => {
    const pi = ps.indexOf(t), sel = o.sel ? o.sel === t : pi === f;
    return row(t, { sel, a: o.rowA ? o.rowA(t) : '', mark: o.marks && pi >= 0 ? mark(pi, n, pi === f) : '', dim: o.dimOf ? o.dimOf(t) : 0, hov: o.hov === t, post: o.post ? o.post(t) : '', x: o.x !== false, xa: o.xa && o.xa(t), cls: o.cls ? o.cls(t) : '', drag: o.drag === t });
  }).join('');
  return rows + (r.run && o.run !== false ? runRow(r.run, o.runO) : '');
}
function roomsBody(o = {}) {
  const k = o.room || 'sidebar', r = RM[k], f = o.focus == null ? 0 : o.focus, others = RMV().filter(x => x !== k);
  let h = `<div class="x-rmh"><span class="x-rmt">Rooms</span><span class="m">${RMV().length}</span><span class="x-grow"></span><button type="button" class="x-tgl" aria-pressed="${!!o.flat}" data-flat ${o.flatA || ''}>${ic('list', 12)}All tabs</button></div>`;
  h += o.miniHtml != null ? o.miniHtml : mini(k, { big: true, focus: f, cellA: o.cellA, drop: o.drop, dock: o.dock, panes: o.mpanes, cellCls: o.cellCls, cellX: o.cellX, cls: o.mcls });
  h += `<div class="x-rc${o.rcCls ? ' ' + o.rcCls : ''}" ${o.rcA || ''} style="--sc:${scol(r.c)}"><i class="x-cdot"></i><b class="x-rn">${E(o.rname || r.n)}</b>${r.needs && o.needs !== false ? '<span class="x-need">Needs you</span>' : ''}<span class="x-grow"></span><span class="m">${o.rcount || (o.mpanes || r.panes).length + ' panes'}</span></div>`;
  if (o.appHead) h += o.appHead;
  if (o.flat) {
    h += sec('Every tab, newest first') + Object.keys(T).filter(x => !/^run/.test(x)).sort((a, b) => tmin(T[b].m) - tmin(T[a].m)).slice(0, 8).map(t => row(t, { dot: 1, x: 1 })).join('');
  } else {
    h += o.newRow === false ? '' : `<div class="x-row x-new" role="button" tabindex="0" ${o.newA || ''}>${ic('plus', 13)}<span class="t">New tab</span>${kb('⌘T')}</div>`;
    h += o.top || '';
    h += o.rows != null ? o.rows : roomRows(k, f, o);
    if (o.others !== false) h += sec('Other rooms · ' + others.length) + others.map(x => roomRow(x, { a: o.roomA })).join('');
    if (o.hall !== false) h += o.hallHtml != null ? o.hallHtml : hall(o.hallO || {});
  }
  return h + (o.later || '');
}

/* ---------- sidebar frame, screen, scene ---------- */
const searchPill = (q, a) => `<button type="button" class="x-search" ${a || ''}>${ic('search', 13)}<span class="t">${q ? E(q) : 'Search or ask'}</span>${kb('⌘K')}</button>`;
const lensSeg = (cur, a, auto) => `<div class="x-lens" role="group" aria-label="Group by">${[['day', 'Day'], ['stacks', 'Stacks'], ['tabs', 'Tabs']].map(([k, l]) => `<button type="button" aria-pressed="${k === cur}" ${a ? a(k) : ''}>${l}${auto === k ? '<i class="x-auto" title="Chosen automatically for this app"></i>' : ''}</button>`).join('')}</div>`;
const pins = (list, o = {}) => `<div class="x-pins" role="group" aria-label="Favourites">${list.map(f => `<div role="button" tabindex="0" class="x-pin${o.sel === f.k ? ' sel' : ''}${o.pop === f.k ? ' pop' : ''}" aria-label="${E(f.t)}" title="${E(f.t)}" ${o.a ? o.a(f.k) : ''}>${fv(f, 1)}${f.b ? `<span class="bd">${f.b}</span>` : ''}${o.badge && o.badge(f.k) || ''}${o.post ? o.post(f.k) : ''}</div>`).join('')}</div>`;
function side(o = {}) {
  const top = `<div class="x-top"><span class="x-mos" aria-hidden="true"><i></i><i></i><i></i><i></i></span><span class="x-ws">${E(o.ws || 'Personal')}</span>${o.topExtra || ''}<button type="button" class="x-ib" aria-label="Sidebar menu" ${o.menuA || ''}>${ic('dots')}</button></div>`;
  const foot = o.foot === false ? '' : `<div class="x-foot"><button type="button" class="x-ib" aria-label="Agent">${ic('spark')}</button><button type="button" class="x-ib" aria-label="Library">${ic('book')}</button><button type="button" class="x-ib" aria-label="Settings">${ic('gear')}</button><span class="x-grow"></span><span class="x-av" aria-hidden="true"></span></div>`;
  return `<aside class="x-side${o.cls ? ' ' + o.cls : ''}" aria-label="Sidebar">${top}${o.searchHtml != null ? o.searchHtml : (o.search === false ? '' : searchPill(o.sq, o.sa))}${o.lens ? lensSeg(o.lens, o.lensA, o.auto) : ''}${o.pinsHtml || (o.pins ? pins(o.pins, o.pinO) : '')}<div class="x-body${o.bodyCls ? ' ' + o.bodyCls : ''}">${o.body || ''}</div>${foot}${o.toast || ''}${o.over || ''}</aside>`;
}
const screen = (s, m, o = {}) => `<div class="sbx-w"><div class="sbx${o.cls ? ' ' + o.cls : ''}" style="--sbw:${o.w || 244}px">${s}${m}</div></div>`;
function scene(o = {}) {
  const k = o.room || 'sidebar', f = o.focus == null ? 0 : o.focus;
  const body = o.body != null ? o.body : roomsBody(Object.assign({ room: k, focus: f }, o.rb));
  return screen(side(Object.assign({ body, toast: o.toast, over: o.sOver }, o.side)), main(o.panes || rp(k, f, o.pov), { hint: o.hint, over: o.over }), { w: o.w, cls: o.cls });
}
const S = (c, a) => (a[c.index] ? a[c.index]() : hub.flows.genericScreen(c));
const wire = (c, sel, fn, ev) => c.after(r => r.querySelectorAll(sel).forEach(e => e.addEventListener(ev || 'click', x => fn(e, x))));
const dnd = (c, src, dst, onDrop) => c.after(r => {
  const d = r.querySelector(dst); if (!d) return;
  d.addEventListener('dragover', e => { e.preventDefault(); d.classList.add('over'); });
  d.addEventListener('dragleave', () => d.classList.remove('over'));
  d.addEventListener('drop', e => { e.preventDefault(); if (onDrop) onDrop(); c.next(); });
});

/* ---------- Thread + Lens builders (the built sidebar) ---------- */
function thread(o = {}) {
  const sp = o.spine !== false, bead = (k, inner, cls, rng) => `<section class="x-bd ${cls || ''}" style="--sc:${SC(k)}">${sp ? '<i class="x-bead"></i>' : ''}<div class="x-bh"><b>${ST[k].n}</b><span class="m">${rng || ST[k].r}</span></div>${inner}</section>`;
  const rows = ks => ks.map(t => row(t, { sel: t === o.sel, x: 1 })).join('');
  let h = `<div class="x-th${sp ? ' sp' : ''}">`;
  if (o.now !== false) h += `<${o.nowA ? 'button type="button"' : 'div'} class="x-now" ${o.nowA || ''}><i></i><span class="x-nowp">Now · 2:40 PM</span><i class="g"></i>${o.nowA ? ic('chev', 11) : ''}</${o.nowA ? 'button' : 'div'}>`;
  h += bead('sidebar', rows(['pr', 'tsx', 'arc', 'dn']) + runRow('run1', { pulse: 1 }), 'open');
  const old = [['webkit', ['wk', 'wry', 'lp']], ['audit', ['es', 'rb', 'ad']], ['prep', ['ts', 'bfs']]];
  const fold = o.fold || 'none';
  if (fold === 'folded' || fold === 'open') {
    h += `<button type="button" class="x-fold" aria-expanded="${fold === 'open'}" ${o.foldA || ''}>${ic('chev', 12)}<span class="t">Earlier today · 3 stacks · 9 AM–1 PM</span><span class="m">${fold === 'open' ? 'fold' : '7 tabs'}</span></button>`;
    if (fold === 'open') h += old.map(([k, ks], i) => bead(k, rows(ks), 'old o' + i)).join('');
  } else h += old.map(([k, ks], i) => bead(k, rows(ks), 'old o' + i)).join('');
  return h + '</div>';
}
function stacksLens(o = {}) {
  const open = o.open || ['sidebar'], keys = ['sidebar', 'audit', 'webkit', 'prep'];
  let h = '';
  keys.forEach(k => {
    const isO = open.includes(k), tabs = RM[k].tabs;
    h += `<section class="x-gr${isO ? ' open' : ''}${o.active === k ? ' act' : ''}" style="--sc:${SC(k)}"><button type="button" class="x-gh" aria-expanded="${isO}" ${o.gA ? o.gA(k) : ''}>${ic('chev', 12)}<i class="x-cdot"></i><span class="t">${E(ST[k].n)}</span>${o.active === k ? '<span class="x-pill">you are here</span>' : ''}${isO ? '' : fan(tabs, 0)}<span class="m">${tabs.length + (RM[k].run ? 1 : 0)}</span></button>${isO ? `<div class="x-gb">${tabs.map(t => row(t, { sel: t === o.sel, x: 1 })).join('')}${RM[k].run ? runRow(RM[k].run) : ''}</div>` : ''}</section>`;
  });
  if (o.extra) h = o.extra + h;
  return h + (o.loose === false ? '' : hall({ tidyA: o.tidyA, a: o.looseA }));
}
const tabsLens = (o = {}) => {
  const q = (o.q || '').toLowerCase(), all = Object.keys(T).filter(x => !/^run|^lg$|^pri$/.test(x)).sort((a, b) => tmin(T[b].m) - tmin(T[a].m));
  const hit = all.filter(k => !q || T[k].t.toLowerCase().includes(q));
  return (q ? sec(hit.length + ' of ' + all.length + ' tabs match') : '') + hit.slice(0, 9).map(k => row(k, { dot: 1, x: 1, sel: k === o.sel, cls: o.q ? 'x-keep' : '' })).join('');
};
const ribbon = (o = {}) => {
  const hrs = [['9', [['purple', 40]]], ['10', [['orange', 60]]], ['11', [['orange', 30], ['green', 30]]], ['12', [['green', 30]]], ['1', [['blue', 12]]], ['2', [['blue', 40]]]];
  return `<div class="x-rib" role="img" aria-label="Activity per hour, coloured by stack">${hrs.map(([h, seg], i) => `<span class="x-rb${o.at === i ? ' at' : ''}${o.at != null && i > o.at ? ' fut' : ''}"><span class="x-rbs">${seg.map(([c, m]) => `<i style="height:${Math.round(m * .5)}px;background:${scol(c)}"></i>`).join('')}</span><em>${h}${i === 5 ? ' now' : ''}</em></span>`).join('')}</div>`;
};
const OPEN_AT = [['prep', ['ts', 'bfs']], ['audit', ['es', 'rb', 'ad']], ['webkit', ['wk', 'wry', 'lp'], 'audit', ['es']], ['webkit', ['wk', 'wry']], ['sidebar', ['dn']], ['sidebar', ['pr', 'tsx', 'arc', 'dn']]];

/* ---------- concept builders reused by the page stages and the flows ---------- */
const LANE = { browser: ['pr', 'arc', 'es', 'rb', 'wk'], editor: ['tsx', 'sbm', 'cl'], notes: ['dn', 'ad', 'lp'] };
function lanes(o = {}) {
  const n = o.n || 1, apps = ['browser', 'editor', 'notes'].slice(0, n), foc = o.focus == null ? 0 : o.focus;
  const lr = (k, i, sel) => { const t = T[k]; return `<div class="x-lr${sel ? ' sel' : ''}" role="button" tabindex="0" ${o.rowA ? o.rowA(k) : ''} style="--sc:${t.s ? SC(t.s) : 'transparent'}" title="${E(t.t)}">${fv(t)}<span class="t">${E(t.t)}</span>${o.zip ? mark(i, n, i === foc) : ''}</div>`; };
  const cols = o.zip ? '1fr' : apps.map((a, i) => (i === foc && n > 1 ? '1.35fr' : '1fr')).join(' ');
  let inner;
  if (o.zip && n > 1) {
    const all = apps.flatMap((a, i) => LANE[a].map(k => ({ k, i }))).sort((x, y) => tmin(T[y.k].m) - tmin(T[x.k].m));
    inner = `<section class="x-ln f" style="--ac:${APPS[apps[foc]].v}"><button type="button" class="x-lh" ${o.zipA || ''}>${ic('lanes', 12)}<span class="t">All panes · newest first</span></button><div class="x-lb">${all.map(x => lr(x.k, x.i, T[x.k] === T[RM.sidebar.tabs[0]])).join('')}</div></section>`;
  } else {
    inner = apps.map((a, i) => `<section class="x-ln${i === foc ? ' f' : ''}" style="--ac:${APPS[a].v}"><button type="button" class="x-lh" aria-pressed="${i === foc}" ${o.laneA ? o.laneA(i) : ''}>${fv(APPS[a])}<span class="t">${n === 1 ? 'Browser · trail' : APPS[a].n}</span></button><div class="x-lb">${LANE[a].map((k, j) => lr(k, i, j === 0)).join('')}</div></section>`).join('');
  }
  return `<div class="x-rmh"><span class="x-rmt">Lanes</span><span class="m">${o.zip && n > 1 ? 'zipped' : n + (n > 1 ? ' lanes' : ' lane')}</span><span class="x-grow"></span>${n > 1 ? `<button type="button" class="x-tgl" aria-pressed="${!!o.zip}" ${o.zipA || ''} data-zip>${ic('lanes', 12)}${o.zip ? 'Unzip' : 'Zip'}</button>` : ''}</div><div class="x-lanes" style="grid-template-columns:${cols}">${inner}</div>`;
}
/* Journal, finished: Mini drafts a diary from what you did, on this Mac only. Every entry is a control; nothing is kept unless kept. */
const JE = [
  { id: 'j1', t: '1:50 – now', room: 'sidebar', ks: ['pr', 'tsx', 'dn'], p: c => `Since 1:50 you have been on <b>Sidebar redesign</b>: ${c('pr')} beside ${c('tsx')}. You started ${c('dn')}.`, redo: 'Redone: PR #212 and Sidebar.tsx are side by side again, at the lines you had.' },
  { id: 'j2', t: '11:25', room: 'audit', ks: ['es', 'ad'], p: c => `You left <b>Audit queue</b> mid-thought, with ${c('es')} and ${c('ad')} open. You had searched “bulk retry 429”.`, redo: 'Redone: “bulk retry 429” searched again in the left pane.' },
  { id: 'j3', t: 'Morning', room: 'webkit', ks: ['wk', 'wry', 'cb'], p: c => `The Linux build took 11:30 to 12:30: ${c('wk')}, ${c('wry')}, then ${c('cb')}.`, redo: 'Redone: “cargo build --release” is back in the terminal, typed but not run.' }
];
const JRET = ['1 day', '7 days', '30 days'];
function journal(o = {}) {
  const st = o.st || {}, kept = st.kept || {}, gone = st.gone || {}, ret = st.ret || '7 days', A = o.a || ((id, act) => `data-j="${act}:${id}"`);
  const chip = k => `<button type="button" class="x-chip${o.on === k ? ' on' : ''}" ${o.chipA ? o.chipA(k) : `data-chip="${k}"`}>${fv(T[k])}<span class="t">${E(T[k].t)}</span></button>`;
  let h = `<div class="x-rmh"><span class="x-rmt">Journal</span>${pill('This Mac only', 'ok')}<span class="x-grow"></span><button type="button" class="x-tgl" aria-pressed="${!!o.every}" ${o.everyA || 'data-every'}>${ic('list', 12)}Everything</button></div>`;
  h += `<div class="x-jctl"><button type="button" class="x-tgl" aria-pressed="${!!st.keepAll}" ${o.keepAllA || 'data-keepall'}>${ic('check', 12)}Keep my entries</button><button type="button" class="x-tgl" aria-pressed="${!!st.priv}" ${o.privA || 'data-priv'}>${ic('lock', 12)}Private window</button><label class="x-jret">Kept entries last <select ${o.retA || 'data-ret'}>${JRET.map(v => `<option${v === ret ? ' selected' : ''}>${v}</option>`).join('')}</select></label></div>`;
  const live = JE.filter(e => !gone[e.id]);
  if (o.every) return h + sec('Every tab and note in your entries') + live.flatMap(e => e.ks).map(k => row(k, { dot: 1, a: o.chipA ? o.chipA(k) : `data-chip="${k}"`, sel: o.on === k })).join('');
  const ent = e => {
    if (e.priv) return `<div class="x-jp priv"><span class="x-jt">${e.t}</span><p>Private window. Nothing recorded, nothing drafted.</p></div>`;
    if (gone[e.id]) return '';
    const k = kept[e.id] || st.keepAll;
    const acts = [['reopen', 'Reopen', 'grid'], ['redo', 'Redo', 'refresh'], ['note', 'Into a note', 'edit']].map(([a, l, i]) => `<button type="button" class="x-b" ${A(e.id, a)}>${ic(i, 11)}${l}</button>`).join('');
    return `<div class="x-jp ${k ? 'kept' : 'draft'}${o.lit === e.id ? ' lit' : ''}" data-entry="${e.id}"><span class="x-jt">${e.t}</span><div class="x-jx"><p>${e.p(chip)}</p><div class="x-ja" role="group" aria-label="Entry at ${e.t}">${acts}${k ? '' : `<button type="button" class="x-b acc" ${A(e.id, 'keep')}>Keep</button>`}<button type="button" class="x-b" ${A(e.id, 'not')}>Not this</button></div><span class="x-jk">${k ? 'Kept on this Mac · ' + ret : 'Draft · dissolves tonight unless kept'}</span></div></div>`;
  };
  const list = (st.priv ? [{ priv: 1, t: '2:41 – now' }] : []).concat([JE[0], { priv: 1, t: '12:40 – 1:05' }, JE[1], JE[2]]);
  h += `<div class="x-jl">${list.map(ent).join('')}</div>`;
  const rules = st.rules || [];
  if (rules.length) h += sec('Not drafting about') + rules.map(r => `<div class="x-jrule"><span class="t">${E(RM[r].n)}</span><button type="button" class="x-b" ${o.ruleA ? o.ruleA(r) : `data-unrule="${r}"`}>Draft again</button></div>`).join('');
  return h + `<p class="x-jfoot">Drafted from rooms, titles and times, never page text. Nothing leaves this Mac, and nothing stays past tonight unless you keep it.</p>`;
}
/* Tape, finished: records structure (layout, addresses, scroll, selection), never page content. Pixels only for pinned pages. Folded, it is the time ribbon. */
const FR = [
  { t: '2:38 PM', room: 'sidebar', panes: [['pr', .35, 1], ['tsx', .6]] },
  { t: '2:12 PM', room: 'sidebar', panes: [['arc', .2], ['tsx', .3]] },
  { t: '1:50 PM', room: 'sidebar', panes: [['dn', 0]] },
  { t: '1:05 PM', priv: 1, span: '12:40 – 1:05 PM' },
  { t: '12:28 PM', room: 'webkit', panes: [['wk', .55, 1], ['cb', 1]] },
  { t: '11:25 AM', room: 'audit', panes: [['es', .7], ['ad', .4], ['run2', 0]], pin: 'es' },
  { t: '10:50 AM', room: 'audit', panes: [['rb', .5], ['ad', .1]] },
  { t: '9:35 AM', room: 'prep', panes: [['ts', .3, 1]] }
];
const hostOf = u => String(u || '').replace(/^[a-z]+:\/\//, '').split('/')[0];
function tape(o = {}) {
  const fr = (f, i) => {
    if (f.priv) return `<div class="x-tf2 priv" role="button" tabindex="0" data-fr="${i}" data-t="${f.t}" ${o.a ? o.a(i) : ''} aria-label="${f.span}: private window, not recorded"><span>Private window · ${f.span}<br>not recorded</span></div>`;
    const r = RM[f.room], n = f.panes.length;
    const cells = f.panes.map(([k, sc, sel]) => { const t = T[k], a = APPS[t.a], px = f.pin === k; return `<i class="x-tc${px ? ' px' : ''}" style="--ac:${a.v};--fc:${t.c}"><b style="top:${Math.round(10 + sc * 75)}%"></b>${sel ? '<u></u>' : ''}</i>`; }).join('');
    return `<div class="x-tf2${o.sel === i ? ' sel' : ''}${o.live === i ? ' live' : ''}" role="button" tabindex="0" data-fr="${i}" data-t="${f.t}" ${o.a ? o.a(i) : ''} style="--sc:${scol(r.c)}" aria-label="${f.t}, ${E(r.n)}: ${n} pane${n > 1 ? 's' : ''}, structure only${f.pin ? ', one pinned page kept as pixels' : ''}"><span class="x-tfm" aria-hidden="true">${cells}</span><span class="x-ft2"><span class="t">${E(f.panes.map(p => hostOf(T[p[0]].u)).join(' · '))}</span><span class="m">${f.t.replace(' ', '')}</span></span>${f.pin ? `<span class="x-tpin">${ic('pin', 10)}pixels</span>` : ''}</div>`;
  };
  return `<div class="x-rmh"><span class="x-rmt">Tape</span><span class="m">${FR.length} frames · structure</span><span class="x-grow"></span><button type="button" class="x-tgl" aria-pressed="false" ${o.foldA || 'data-fold'}>${ic('down', 12)}Fold to ribbon</button></div><div class="x-tlg"><span><b>On the film</b>layout · addresses · scroll · selection</span><span><b>Never</b>page content · typing · private windows</span><span>${ic('pin', 10)} pixels only for pages you pinned</span></div><div class="x-tape" data-tape>${FR.map(fr).join('')}</div>`;
}
const tribbon = (sel, o = {}) => `<div class="x-rbn"><span class="x-rbl">${ic('clock', 11)}<span>${o.label || 'Time ribbon'}</span><b>${E(FR[sel].t)}</b>${o.extra || ''}</span><input type="range" class="x-rbr" min="0" max="${FR.length - 1}" step="1" value="${FR.length - 1 - sel}" aria-label="Time ribbon: scrub the desk back through today" aria-valuetext="${E(FR[sel].t)}" ${o.a || ''}></div>`;
const tprev = i => { const f = FR[i]; return f.priv ? `<div class="x-prevov" data-prev><span class="x-pill">${f.span}</span><b>Private window</b><span class="m">Nothing was recorded, so there is nothing to step back into.</span></div>` : `<div class="x-prevov" data-prev><span class="x-pill">Preview · structure only</span><b>${f.t} · ${E(RM[f.room].n)}</b><span class="m">Stepping in reloads these addresses at their scroll and selection. Nothing was stored from inside the pages${f.pin ? ' except the one you pinned' : ''}.</span><button type="button" class="x-b acc" data-stepin>Step in</button></div>`; };
const tpanes = (i, prev) => { const f = FR[i]; if (f.priv) return [{ k: 'pr', f: true, over: tprev(i) }, { k: 'tsx' }]; return f.panes.map(([k], j) => ({ k, w: 1, f: j === 0, over: prev && j === 0 ? tprev(i) : '' })); };

window.SBX = { E, ic, T, RM, APPS, ST, SC, scol, FAVS, LOOSE, tmin, fv, kb, mark, row, runRow, sec, fan, pill, hint, menu, sheet, toast, pane, main, rp, mini, roomRow, hall, later, roomRows, roomsBody, side, screen, scene, thread, stacksLens, tabsLens, ribbon, lanes, journal, tape, JE, FR, tribbon, tprev, tpanes, pins, lensSeg, searchPill, pageBody, pageTitleOf, OPEN_AT };

/* =====================  FLOWS  ===================== */
const R = {};
const BUILT = 'Thread + Lens (built)';
const none = '__none';
const newT = { t: 'New tab', l: '+', c: '#8a8d99', s: null, m: 'now' };
const wk = k => (T[k].t);

/* TAB-01 Open a new tab */
R['TAB-01'] = c => {
  const s = c.state; if (s.url == null) s.url = 'elastic.co/guide/bulk';
  const g = pageTitleOf(s.url), P = o => [Object.assign({ f: true, a: 'browser' }, o), { k: 'tsx' }];
  const blank = `<div class="x-nt"><div class="x-ntb">${ic('search', 14)} Search or enter address</div><div class="x-ntc">${['Mail', 'Calendar', 'GitHub', 'Notes'].map((n, i) => `<span>${fv(FAVS[i])}${n}</span>`).join('')}</div></div>`;
  const sugg = `<div class="x-sug"><div class="x-sg-h">Recent</div><div class="x-sg on">${ic('clock', 12)}<span class="t">Elasticsearch bulk API</span><span class="m">elastic.co/guide/…/bulk</span></div><div class="x-sg">${ic('clock', 12)}<span class="t">Ring buffer vs durable queue</span></div><div class="x-sg-h">Ask</div><div class="x-sg">${ic('spark', 12)}<span class="t">Ask Agent…</span></div></div>`;
  const rb = o => Object.assign({ top: row(newT, { sel: 1, cls: 'new', x: 1 }), sel: none }, o);
  return S(c, [
    () => scene({ side: { topExtra: `<button type="button" class="x-ib acc" aria-label="New tab" data-flow-next>${ic('plus')}</button>` }, rb: { newA: N }, hint: hint(`Press ${kb('⌘T')} or the + beside the room name.`, null) }),
    () => scene({ rb: rb(), pov: P({ t: 'New tab', addr: '<span class="x-addr muted">Search or enter address</span>', body: blank }), hint: hint('A blank row lands at the top of the room, selected.', 'Focus the address bar') }),
    () => scene({ rb: rb(), pov: P({ t: 'New tab', addr: '<span class="x-addr edit"><span class="x-caret"></span><span class="t muted">Search or enter address</span></span>', body: sugg }), hint: hint('The address bar is focused; suggestions wait below it.', 'Start typing') }),
    () => { c.after(r => { const i = r.querySelector('input'); if (!i) return; i.addEventListener('input', () => { s.url = i.value; }); i.focus(); }); return scene({ rb: rb(), pov: P({ t: 'New tab', addr: `<span class="x-addr edit"><input class="x-ai" aria-label="Address" value="${E(s.url)}" data-flow-enter></span>`, body: sugg }), hint: hint(`Type an address, then press ${kb('↩')}.`, 'Go') }); },
    () => scene({ rb: { top: row(g, { sel: 1, cls: 'new', x: 1 }), sel: none }, pov: P({ t: g.t, u: g.u }), toast: toast(`Row took the title and icon: <b>${E(g.t)}</b>`), hint: hint('The row now shows the page title and its icon.', 'Finish') })
  ]);
};

/* TAB-02 Switch tabs */
R['TAB-02'] = c => S(c, [
  () => scene({ rb: { rowA: t => (t === 'arc' ? N : '') }, hint: hint(`Click “Arc help: Spaces”, press ${kb('⌘3')}, or use ${kb('↑')} ${kb('↓')} through the list.`, null) }),
  () => scene({ rb: { sel: 'arc' }, pov: [{ k: 'arc', f: true }, {}], hint: hint('The left pane now shows that tab.', 'Show the pane mark') }),
  () => scene({ rb: { sel: 'arc', panes: ['arc', 'tsx'], marks: true }, pov: [{ k: 'arc', f: true }, {}], hint: hint('The selected row carries a pane mark: left pane. Rows on screen all show theirs.', 'Finish') })
]);

/* TAB-03 Close and reopen */
R['TAB-03'] = c => {
  const mk = (arcRow, extra) => `${row('pr', { sel: 1, x: 1 })}${row('tsx', { x: 1 })}${arcRow}${row('dn', { x: 1 })}${runRow('run1')}`;
  return S(c, [
    () => scene({ rb: { hov: 'arc', xa: t => (t === 'arc' ? N : ''), sel: 'pr' }, hint: hint(`Close with the × that shows on hover, or press ${kb('⌘W')}.`, null) }),
    () => scene({ rb: { rows: mk(`<div class="x-row x-gone" aria-hidden="true">${fv(T.arc)}<span class="t">Arc help: Spaces</span></div>`) }, toast: toast('Closed “Arc help: Spaces”', `<button type="button" class="x-b" data-flow-back>Undo</button>`), hint: hint('The row folds away; Undo stays for a few seconds.', `Press ⇧⌘T`) }),
    () => scene({ rb: { rows: mk(row('arc', { cls: 'new', x: 1, title: 'Arc help: Spaces' })) }, pov: [{ k: 'arc', f: true, sb: 62, ph: pill('scroll 62%') }, {}], toast: toast('Reopened with address, stack and scroll position'), hint: hint('Back in Sidebar redesign, in its old place, scrolled where you left it.', 'Finish') })
  ]);
};

/* TAB-04 Pin a tab or app */
R['TAB-04'] = c => {
  const s = c.state, esF = { k: 'es', t: 'Elasticsearch bulk API', l: 'E', c: '#3aa08b' };
  const slim = { room: 'audit', miniHtml: '', rcCls: 'x-off', others: false, hall: false };
  return S(c, [
    () => scene({ room: 'audit', rb: Object.assign({}, slim, { hov: 'es', sel: none, post: t => (t === 'es' ? menu([['Pin as favourite', N, { ic: 'pin' }], ['Snooze', '', { ic: 'moon', sub: 1 }], ['Move to stack', '', { ic: 'list', sub: 1 }], ['Copy link', '', { ic: 'copy' }], '-', ['Close tab', '', { ic: 'x', k: '⌘W' }]], { st: 'top:100%;left:22px' }) : '') }), side: { pins: FAVS.slice(0, 4) }, hint: hint('Open the row menu and choose Pin, or drag the row up into the favourites.', null) }),
    () => scene({ room: 'audit', rb: Object.assign({}, slim, { keys: ['rb', 'ad'] }), side: { pins: FAVS.slice(0, 7).concat([esF]), pinO: { pop: 'es' } }, hint: hint('A square tile appears. Favourites hold two rows at most, and the tab leaves the room list.', 'Click the tile') }),
    () => scene({ room: 'audit', rb: Object.assign({}, slim, { keys: ['rb', 'ad'] }), side: { pins: FAVS.slice(0, 7).concat([esF]), pinO: { sel: 'es' } }, toast: toast('Opened in the left pane'), hint: hint('Click opens the page in the focused pane; the tile is selected.', 'Unpin it') }),
    () => scene({ room: 'audit', rb: Object.assign({}, slim, { cls: t => (t === 'es' ? 'new' : '') }), side: { pins: FAVS.slice(0, 7) }, toast: toast('Unpinned · back in Audit queue', `<button type="button" class="x-b" data-flow-back>Pin again</button>`), hint: hint('Unpin from the tile menu and the tab returns to its room.', 'Finish') })
  ]);
};

/* TAB-05 Make a stack */
R['TAB-05'] = c => {
  const s = c.state; s.sel = s.sel || ['hig', 'wwdc', 'nav']; s.color = s.color || 'blue'; s.emoji = s.emoji == null ? '' : s.emoji; s.name = s.name || 'Sidebar references';
  const keys = ['hig', 'wwdc', 'nav', 'fl', 'ho'], on = k => s.sel.includes(k);
  const chk = k => row(k, { pre: `<span class="x-chk${on(k) ? ' on' : ''}">${on(k) ? '✓' : ''}</span>`, a: `data-sel="${k}"`, sel: on(k) });
  const rows = `<div class="x-sec"><span>Hallway · 9 loose tabs</span></div>${keys.map(chk).join('')}<div class="x-row m"><span class="t">+ 4 more</span></div>`;
  const selbar = (a, extra) => `<div class="x-selbar"><span><b>${s.sel.length}</b> selected</span><span class="x-grow"></span><button type="button" class="x-b acc" ${a || ''}>New stack ${kb('⌘G')}</button></div>`;
  const grp = (n, em) => `<section class="x-gr open new" style="--sc:${scol(s.color)}"><button type="button" class="x-gh" aria-expanded="true">${ic('chev', 12)}<i class="x-cdot"></i><span class="t">${E((em ? em + ' ' : '') + n)}</span><span class="m">${s.sel.length}</span></button><div class="x-gb">${s.sel.map(k => row(k, { x: 1, s: 1 })).join('')}</div></section>`;
  const toggle = () => wire(c, '[data-sel]', e => { const k = e.getAttribute('data-sel'); s.sel = on(k) ? s.sel.filter(x => x !== k) : s.sel.concat(k); c.go(c.index); });
  return S(c, [
    () => { toggle(); return scene({ rb: { rows, others: false, hall: false, top: selbar(N), miniHtml: '', rcCls: 'x-off', newRow: false }, hint: hint(`${kb('⌘')}-click rows to select them, then choose New stack.`, null) }); },
    () => scene({ rb: { rows, others: false, hall: false, top: selbar(), miniHtml: '', rcCls: 'x-off', newRow: false }, sOver: menu([[`New stack from ${s.sel.length} tabs`, N, { ic: 'plus', k: '⌘G' }], ['Add to Sidebar redesign…', '', { ic: 'list' }], ['Add to room Audit queue…', '', { ic: 'list' }], '-', ['Cancel', GO(0), {}]], { st: 'top:96px;left:44px' }), hint: hint('One menu: a new stack, or join one you have.', null) }),
    () => {
      c.after(r => {
        const inp = r.querySelector('.x-ni'), pv = r.querySelector('.x-prev');
        const upd = () => { pv.innerHTML = `<i class="x-cdot" style="background:${scol(s.color)}"></i>${E((s.emoji ? s.emoji + ' ' : '') + (s.name || 'Untitled'))}`; };
        inp.addEventListener('input', () => { s.name = inp.value; upd(); });
        r.querySelectorAll('[data-col]').forEach(b => b.addEventListener('click', () => { s.color = b.getAttribute('data-col'); r.querySelectorAll('[data-col]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); upd(); }));
        r.querySelectorAll('[data-em]').forEach(b => b.addEventListener('click', () => { s.emoji = b.getAttribute('data-em'); r.querySelectorAll('[data-em]').forEach(x => x.setAttribute('aria-pressed', String(x === b))); upd(); }));
        upd(); inp.focus();
      });
      const inner = `<label class="x-lab">Name<input class="x-ni" value="${E(s.name)}" data-flow-enter></label><div class="x-lab">Colour<div class="x-sw">${['blue', 'orange', 'green', 'purple', 'teal', 'amber'].map(k => `<button type="button" data-col="${k}" aria-pressed="${s.color === k}" aria-label="${k}" style="background:${scol(k)}"></button>`).join('')}</div></div><div class="x-lab">Emoji<div class="x-em">${['', '📐', '🧭', '🔎', '🍜'].map(e => `<button type="button" data-em="${e}" aria-pressed="${s.emoji === e}">${e || 'none'}</button>`).join('')}</div></div><label class="x-ck"><input type="checkbox" checked> Remember my split as a room</label><div class="x-prev"></div>`;
      return scene({ rb: { rows, others: false, hall: false, top: selbar(), miniHtml: '', rcCls: 'x-off', newRow: false }, over: sheet('New stack', inner, `<button type="button" class="btn" data-flow-back>Cancel</button><button type="button" class="btn primary" data-flow-next>Create stack</button>`, { st: 'width:min(340px,92%)' }) });
    },
    () => scene({ side: { lens: 'stacks', lensA: k => '' }, body: stacksLens({ extra: grp(s.name, s.emoji), active: null, open: [] }), over: `<div class="x-float"><b>On the spine</b><div class="x-th sp"><div class="x-now"><i></i><span class="x-nowp">Now</span><i class="g"></i></div><section class="x-bd open" style="--sc:${scol(s.color)}"><i class="x-bead"></i><div class="x-bh"><b>${E((s.emoji ? s.emoji + ' ' : '') + s.name)}</b><span class="m">just now</span></div></section></div><span class="m">In Rooms this stack is a room: it kept the split you had open.</span></div>`, hint: hint('The stack shows in the Stacks lens and as a bead on the Day spine.', 'Rename it', N, BUILT) }),
    () => {
      c.after(r => { const i = r.querySelector('.x-ren'); if (i) { i.addEventListener('input', () => { s.name = i.value; }); i.focus(); i.select(); } });
      const head = s.done ? `<span class="t">${E((s.emoji ? s.emoji + ' ' : '') + s.name)}</span>` : `<input class="x-ren" aria-label="Stack name" value="${E(s.name)}" data-flow-enter>`;
      return scene({ side: { lens: 'stacks' }, body: stacksLens({ open: [], extra: `<section class="x-gr open new" style="--sc:${scol(s.color)}"><div class="x-gh">${ic('chev', 12)}<i class="x-cdot"></i>${head}<span class="m">${s.sel.length}</span></div></section>` }), toast: s.done ? toast(`Renamed to <b>${E(s.name)}</b>`) : '', hint: hint(s.done ? 'Renamed. Beads and rooms follow the new name.' : `Double-click the name, type, press ${kb('↩')}.`, s.done ? 'Finish' : 'Rename', N, BUILT) });
    }
  ]);
};

/* TAB-06 Drag to stack, reorder, move to pane */
R['TAB-06'] = c => {
  const s = c.state;
  const hallRows = `<div class="x-sec"><span>Hallway · 9 loose tabs</span></div>${row('hig', { drag: 1, a: N, cls: 'lift', title: 'Sidebars · Apple HIG' })}${row('wwdc')}${row('nav')}`;
  return S(c, [
    () => { dnd(c, '[draggable]', '[data-dz]'); return scene({ rb: { others: false, hall: false, rcA: 'data-dz', rcCls: 'dz', top: '', rows: roomRows('sidebar', 0, { run: false }) + hallRows }, hint: hint('Drag “Sidebars · Apple HIG” onto the room header, or between two rows.', null) }); },
    () => scene({ rb: { keys: ['hig', 'pr', 'tsx', 'arc', 'dn'], cls: t => (t === 'hig' ? 'new' : ''), rcount: '5 tabs', rcCls: 'bump', sel: 'pr', others: false }, hint: hint('The stack count goes 4 to 5 and the row sits in the room.', 'Drag it to a pane') }),
    () => {
      dnd(c, '[draggable]', '[data-dz]', () => { s.done = 1; });
      const d = s.done, mp = d ? [{ k: 'pr', w: 1 }, { k: 'hig', w: 1 }] : null;
      return scene({ rb: { mpanes: mp || undefined, drop: d ? null : { i: 1, side: 'r' }, keys: ['hig', 'pr', 'tsx', 'arc', 'dn'], panes: ['pr', d ? 'hig' : 'tsx'], marks: d, others: false, rows: undefined, sel: 'pr' }, pov: [{ k: 'pr', f: true }, d ? { k: 'hig', cls: 'new' } : { k: 'tsx', over: `<div class="x-dz2" data-dz role="button" tabindex="0" data-flow-next>Drop to open on the right</div>` }], toast: d ? toast('Opened “Sidebars · Apple HIG” in the right pane') : '', hint: hint(d ? 'The row opened beside PR #212; the miniature redrew with it.' : 'Dropping on a pane of the miniature (or the screen) opens the tab there.', d ? 'Finish' : null) });
    }
  ]);
};

/* TAB-07 Tidy loose tabs */
R['TAB-07'] = c => {
  const s = c.state; s.ex = s.ex || [];
  const P = [{ n: 'Add to Sidebar redesign', col: 'blue', tabs: ['hig', 'wwdc', 'nav'], exist: 1 }, { n: 'Bengaluru trip', col: 'teal', tabs: ['fl', 'ho'] }, { n: 'Weekend cooking', col: 'amber', tabs: ['rec', 'rec2'] }];
  const kept = p => p.tabs.filter(t => !s.ex.includes(t)), moved = P.reduce((n, p) => n + kept(p).length, 0);
  const cards = edit => P.map(p => `<div class="x-pc" style="--sc:${scol(p.col)}"><div class="x-pch"><i class="x-cdot"></i>${edit && !p.exist ? `<input class="x-ni sm" aria-label="Stack name" value="${E(p.n)}">` : `<b>${E(p.n)}</b>`}<span class="m">${kept(p).length} tabs</span></div>${p.tabs.map(t => edit ? `<label class="x-pt2"><input type="checkbox" data-ex="${t}" ${s.ex.includes(t) ? '' : 'checked'}>${fv(T[t])}<span class="t">${E(T[t].t)}</span></label>` : `<span class="x-chip2">${fv(T[t])}<span class="t">${E(T[t].t)}</span></span>`).join('')}</div>`).join('') + `<div class="x-pc leave"><div class="x-pch"><b>Leave loose</b><span class="m">${2 + s.ex.length} tabs</span></div><span class="x-chip2 mut">Hacker News</span><span class="x-chip2 mut">Weather · Chennai</span></div>`;
  const sh = (edit, foot) => sheet(edit ? 'Review groupings' : 'Agent proposes 3 stacks', `<p class="x-sp">${edit ? 'Untick a tab to leave it loose. Rename new stacks in place.' : 'Sorted from titles, sites and when you opened them.'}</p><div class="x-pcs">${cards(edit)}</div>`, foot, { st: 'width:min(420px,94%)' });
  const roomsAfter = () => `${sec('New rooms · 2')}${roomRow('trip', { cls: 'new fly', sub: kept(P[1]).length + ' tabs', noNeeds: 1 })}${roomRow('cook', { cls: 'new fly', sub: kept(P[2]).length + ' tabs' })}`;
  const hallR = n => hall({ n, keys: ['hn', 'wx'], label: `Hallway · ${n} loose tabs` });
  const checks = () => wire(c, '[data-ex]', e => { const k = e.getAttribute('data-ex'); s.ex = e.checked ? s.ex.filter(x => x !== k) : s.ex.concat(k); const f = c.root && c.root.querySelector('.x-pcs'); }, 'change');
  return S(c, [
    () => scene({ rb: { hallO: { tidyA: N, cls: 'glow' }, others: false }, hint: hint('The hallway tray counts the tabs that belong to no room. Tidy asks the Agent to sort them.', null) }),
    () => scene({ rb: { others: false, hallO: { busy: 1 }, top: runRow('run1', { line: 'Tidy · reading 9 loose tabs', pct: '40%' }) }, hint: hint('Tidy hands the tabs to the Agent app. A run row shows progress.', 'Show the proposals') }),
    () => scene({ rb: { others: false, hallO: { busy: 1 } }, over: sh(false, `<button type="button" class="btn" data-flow-back>Not now</button><button type="button" class="btn primary" data-flow-next>Review groupings</button>`), hint: hint('', null) }),
    () => { checks(); return scene({ rb: { others: false, hallO: { busy: 1 } }, over: sh(true, `<button type="button" class="btn primary" data-flow-next>Looks right</button>`) }); },
    () => scene({ rb: { others: false, hallO: { busy: 1 } }, over: sheet('Move ' + moved + ' tabs?', `<p class="x-sp">${moved} tabs into 3 stacks (two new rooms). ${2 + s.ex.length} stay loose.</p>`, `<button type="button" class="btn" ${GO(3)}>Edit</button><button type="button" class="btn primary" data-flow-next>Accept all</button>`, { st: 'width:min(340px,92%)' }) }),
    () => scene({ rb: { keys: ['hig', 'wwdc', 'nav', 'pr', 'tsx', 'arc', 'dn'].filter(k => !s.ex.includes(k)), cls: t => (['hig', 'wwdc', 'nav'].includes(t) ? 'fly' : ''), others: false, hallHtml: hallR(2 + s.ex.length), rcount: 4 + P[0].tabs.filter(t => !s.ex.includes(t)).length + ' tabs', later: roomsAfter() }, hint: hint(`${moved} tabs fly out of the hallway into their stacks.`, 'Undo is on the toast') }),
    () => scene({ rb: s.done ? { hall: true } : { keys: ['hig', 'wwdc', 'nav', 'pr', 'tsx', 'arc', 'dn'], others: false, hallHtml: hallR(2), later: roomsAfter() }, toast: s.done ? toast('Undone · 9 loose tabs again') : toast(`Tidied ${moved} tabs into 3 stacks`, `<button type="button" class="x-b" data-flow-next>Undo</button>`), hint: hint(s.done ? 'One Undo puts every tab back where it was, new rooms removed.' : 'One Undo restores the hallway exactly.', s.done ? 'Finish' : null) }),
  ]);
};

/* TAB-08 Snooze a tab */
R['TAB-08'] = c => {
  const s = c.state; s.when = s.when || 'Tonight 6:00 PM';
  const base = { hov: 'arc', sel: 'pr', miniHtml: '', rcCls: 'x-off', others: false, hall: false };
  const at = (inner) => ({ post: t => (t === 'arc' ? inner : '') });
  const opts = [['Tonight', '6:00 PM'], ['Tomorrow', '9:00 AM'], ['Next week', 'Mon 9:00 AM'], ['Pick date and time…', 'Fri 9:00 AM']];
  return S(c, [
    () => scene({ rb: Object.assign({}, base, at(menu([['Pin as favourite', '', { ic: 'pin' }], ['Snooze', N, { ic: 'moon', sub: 1 }], ['Move to stack', '', { ic: 'list', sub: 1 }], ['Copy link', '', { ic: 'copy' }], '-', ['Close tab', '', { ic: 'x' }]], { st: 'top:100%;left:22px' }))), hint: hint('Open the row menu and choose Snooze.', null) }),
    () => { wire(c, '[data-when]', e => { s.when = e.getAttribute('data-when'); }); return scene({ rb: Object.assign({}, base, at(`<div class="x-menu pop" style="top:100%;left:22px;width:226px"><div class="x-ph2">Snooze “Arc help: Spaces”</div><button type="button" class="x-mi sugg" data-when="Tonight 6:00 PM" ${GO(3)}>${ic('spark', 13)}<span class="t">Tonight, 6:00 PM<small>after your 5:30 call</small></span></button><button type="button" class="x-mi" data-flow-next>${ic('clock', 13)}<span class="t">Other time…</span></button></div>`)), hint: hint('The Agent suggests a time from your calendar; or open the full list.', null) }); },
    () => { wire(c, '[data-when]', e => { s.when = e.getAttribute('data-when'); }); return scene({ rb: Object.assign({}, base, at(`<div class="x-menu pop" style="top:100%;left:22px;width:226px" role="menu" aria-label="Snooze until">${opts.map(([a, b]) => `<button type="button" class="x-mi" role="menuitem" data-when="${a} ${b}" data-flow-next>${ic('moon', 13)}<span class="t">${a}</span><span class="m">${b}</span></button>`).join('')}</div>`)), hint: hint('Tonight, Tomorrow, Next week, or pick a time.', null) }); },
    () => scene({ rb: { keys: ['pr', 'tsx', 'dn'], sel: 'pr', others: false, later: later([['arc', s.when.replace(/^(\w+) /, '$1 · ')]]) }, toast: toast(`Snoozed until <b>${E(s.when)}</b>`, `<button type="button" class="x-b" data-flow-back>Undo</button>`), hint: hint('The row moves to Later with its wake time.', 'Finish') })
  ]);
};

/* TAB-09 Wake from Later */
R['TAB-09'] = c => {
  const s = c.state;
  const L1 = [['arc', 'Tonight 6:00 PM'], ['lg', 'Tomorrow 9:00']];
  const act = c2 => wire(c2, '[data-act]', e => { s.pick = e.getAttribute('data-act'); });
  return S(c, [
    () => scene({ rb: { keys: ['pr', 'tsx', 'dn'], others: false, later: later(L1) }, side: { topExtra: pill(ic('clock', 11) + ' 5:59 PM') }, hint: hint('It is 5:59 PM. “Arc help: Spaces” wakes at 6:00.', 'Wait a minute') }),
    () => scene({ rb: { keys: ['arc', 'pr', 'tsx', 'dn'], cls: t => (t === 'arc' ? 'new' : ''), others: false, later: later([L1[1]]) }, over: `<div class="x-notif" role="status"><span class="x-ni2">${fv(APPS.browser)}</span><div><b>Mini · Later</b><span>“Arc help: Spaces” is back</span></div><button type="button" class="x-b acc" data-flow-next>Open</button></div>`, hint: hint('A notification fires and the row returns to Now at the top.', null) }),
    () => { act(c); return scene({ rb: { keys: ['arc', 'pr', 'tsx', 'dn'], sel: s.pick === 'open' ? 'arc' : none, cls: t => (t === 'arc' ? 'new' : ''), post: t => (t === 'arc' ? `<span class="x-inl"><button type="button" class="x-b acc" data-act="open" data-flow-next>Open</button><button type="button" class="x-b" data-act="again" data-flow-next>Snooze again</button></span>` : ''), others: false, later: later([['lg', 'Tomorrow 9:00', { post: `<button type="button" class="x-b" data-act="early" data-flow-next>Wake now</button>` }]]) }, pov: s.pick === 'open' ? [{ k: 'arc', f: true }, {}] : undefined, toast: s.pick ? toast(s.pick === 'open' ? 'Opened in the left pane' : s.pick === 'again' ? 'Snoozed again until Tomorrow 9:00 AM' : 'Woke “Read Liquid Glass HIG” early') : '', hint: hint(s.pick ? 'Done. Every path ends with the row where you want it.' : 'Open it, snooze it again, or wake another item early from the Later tray.', s.pick ? 'Finish' : null) }); }
  ]);
};

/* TAB-10 Day lens (Thread + Lens, built) */
const lensSide = (cur, o) => Object.assign({ lens: cur, pins: null }, o);
R['TAB-10'] = c => {
  const L = o => scene({ side: lensSide('day'), body: o.body, hint: o.hint, rb: {} });
  return S(c, [
    () => L({ body: thread({ spine: false, now: false, fold: 'none' }), hint: hint('The sidebar opens in the Day lens, the default.', 'Draw the spine', N, BUILT) }),
    () => L({ body: thread({ spine: true, now: false }), hint: hint('Each stack is a bead on a time spine; newest first.', 'Mark Now', N, BUILT) }),
    () => L({ body: thread({ spine: true, now: true }), hint: hint('The red Now marker sits above the stack you are in.', 'Fold the morning', N, BUILT) }),
    () => L({ body: thread({ fold: 'folded', foldA: N }), hint: hint('Earlier hours fade and fold into one row. Tap it.', null, N, BUILT) }),
    () => L({ body: thread({ fold: 'open', foldA: GO(3) }), hint: hint('The fold opens in place: three stacks, fading as the day gets older.', 'Finish', N, BUILT) })
  ]);
};

/* TAB-11 Time ribbon */
R['TAB-11'] = c => {
  const s = c.state, lab = ['9 AM', '10 AM', '11 AM', '12 PM', '1 PM', '2 PM'];
  const openAt = h => { const e = OPEN_AT[h], out = []; for (let i = 0; i < e.length; i += 2) out.push([e[i], e[i + 1]]); return out; };
  const h = (s.h == null || s.h === 5) ? 2 : s.h;
  const lst = hh => openAt(hh).map(([k, ks]) => `<div class="x-gr open ghost" style="--sc:${SC(k)}"><div class="x-gh"><i class="x-cdot"></i><span class="t">${ST[k].n}</span><span class="m">${ks.length}</span></div><div class="x-gb">${ks.map(t => row(t, { x: 0, post: c.index === 4 ? `<button type="button" class="x-b" data-act="r" data-flow-next>Restore</button>` : '', meta: '' })).join('')}</div></div>`).join('');
  const cnt = openAt(h).reduce((n, [, ks]) => n + ks.length, 0);
  return S(c, [
    () => scene({ side: lensSide('day'), body: thread({ fold: 'folded', nowA: N }), hint: hint('Tap the Now marker to open the day as a ribbon.', null, N, BUILT) }),
    () => scene({ side: lensSide('day'), body: `<div class="x-ribw">${ribbon({})}<span class="m">Activity per hour · coloured by stack</span></div>` + thread({ fold: 'folded', now: false }), hint: hint('A 24-hour ribbon opens: one bar per hour, coloured by stack.', 'Drag back', N, BUILT) }),
    () => {
      c.after(r => { const i = r.querySelector('.x-rs'), l = r.querySelector('.x-rl'); if (!i) return; i.addEventListener('input', () => { s.h = +i.value; l.textContent = lab[s.h] + (s.h === 5 ? ' · now' : ''); r.querySelectorAll('.x-rb').forEach((b, n) => { b.classList.toggle('at', n === s.h); b.classList.toggle('fut', n > s.h); }); }); });
      const cur = s.h == null ? 5 : s.h;
      return scene({ side: lensSide('day'), body: `<div class="x-ribw">${ribbon({ at: cur })}<input class="x-rs" type="range" min="0" max="5" step="1" value="${cur}" aria-label="Scrub back through the day"><span class="x-rl">${lab[cur]}${cur === 5 ? ' · now' : ''}</span></div>` + thread({ fold: 'folded', now: false }), hint: hint('Drag the handle left, or press ← on the slider.', 'See that moment', N, BUILT) });
    },
    () => scene({ side: lensSide('day'), body: `<div class="x-ribw">${ribbon({ at: h })}<span class="x-rl">${lab[h]}</span></div>${sec('Open at ' + lab[h].replace(' ', ':00 '), pill('read-only'))}${lst(h)}`, hint: hint(`At ${lab[h].replace(' ', ':00 ')} you had ${cnt} tabs open, drawn as they were.`, 'Restore', N, BUILT) }),
    () => { wire(c, '[data-act],[data-all]', () => { s.done = 1; }); return scene({ side: lensSide('day'), body: `<div class="x-ribw">${ribbon({ at: h })}<span class="x-rl">${lab[h]}</span></div>${sec('Open at ' + lab[h].replace(' ', ':00 '))}${lst(h)}<div class="x-selbar"><span>${cnt} tabs</span><span class="x-grow"></span><button type="button" class="x-b acc" data-all data-flow-next>Restore this hour</button></div>`, toast: s.done ? toast(`Restored ${cnt} tabs · rooms rebuilt`) : '', hint: hint(s.done ? 'Restored. The tabs came back as a room with their old split.' : 'Restore one tab, or the whole hour as a room.', s.done ? 'Finish' : null, N, BUILT) }); }
  ]);
};

/* TAB-12 Switch lens */
R['TAB-12'] = c => S(c, [
  () => scene({ side: lensSide('day', { lensA: k => (k === 'stacks' ? N : '') }), body: thread({ fold: 'folded' }), hint: hint('Three-way control under the search pill. Day is selected; press Stacks.', null, N, BUILT) }),
  () => scene({ side: lensSide('stacks'), bodyCls: 'slide', body: stacksLens({ open: ['sidebar'] }), hint: hint('Rows slide to the new grouping. Each tab keeps its key, so nothing is lost on the way.', 'Remember it', N, BUILT) }),
  () => scene({ side: lensSide('day', { auto: 'day', appHead: '' }), body: thread({ fold: 'folded' }), over: `<div class="x-pop2" role="note"><b>Remembered per app</b><div><span>${fv(APPS.browser)}Browser</span><span class="m">Day <i class="x-auto st"></i> auto</span></div><div><span>${fv(APPS.notes)}Notes</span><span class="m">Stacks · you chose</span></div><div><span>${fv(APPS.agent)}Agent</span><span class="m">Tabs <i class="x-auto st"></i> auto</span></div></div>`, hint: hint('A small dot means the lens came from the app; a choice you make sticks for that app.', 'Finish', N, BUILT) })
]);

/* TAB-13 Stacks lens */
R['TAB-13'] = c => {
  const L = (o, h) => scene({ side: lensSide('stacks'), body: stacksLens(o), hint: h });
  return S(c, [
    () => L({ open: ['sidebar', 'audit'], gA: k => (k === 'audit' ? N : '') }, hint('Groups fold, in your order: press the chevron of Audit queue.', null, N, BUILT)),
    () => L({ open: ['sidebar'], active: 'sidebar' }, hint('The stack you are in sits on top and stays open.', 'Look at the others', N, BUILT)),
    () => L({ open: ['sidebar'], active: 'sidebar' }, hint('Other stacks fold to a row: a fan of page thumbnails and the tab count.', 'Scroll to the end', N, BUILT)),
    () => L({ open: [], tidyA: N }, hint('Loose tabs come last, with Tidy to sort them.', null, N, BUILT)).replace('x-tray', 'x-tray glow')
  ]);
};

/* TAB-14 Tabs lens */
R['TAB-14'] = c => {
  const s = c.state; if (s.q == null) s.q = 'side';
  const filt = () => `<label class="x-search focus">${ic('search', 13)}<input class="x-fi" aria-label="Filter tabs" value="${E(s.q)}" placeholder="Filter tabs" data-flow-enter><button type="button" class="x-ib sm" aria-label="Clear filter" ${s.q ? '' : 'hidden'}>${ic('x', 11)}</button></label>`;
  const live = () => c.after(r => { const i = r.querySelector('.x-fi'), b = r.querySelector('.x-body'); if (i && b) i.addEventListener('input', () => { s.q = i.value; b.innerHTML = tabsLens({ q: s.q }); }); });
  return S(c, [
    () => scene({ side: lensSide('tabs'), body: tabsLens({}), hint: hint('A flat list, newest first. The dot is the stack colour; grey means no stack.', 'Filter', N, BUILT) }),
    () => { live(); return scene({ side: lensSide('tabs', { searchHtml: filt() }), body: tabsLens({ q: s.q }), hint: hint('Type in the filter: rows hide, the rest stay where they are.', 'Clear it', N, BUILT) }); },
    () => scene({ side: lensSide('tabs', { searchHtml: filt() }), body: tabsLens({ q: s.q }) + `<div class="x-callout">Order stays by recency while you type. Clear the filter and every row is where it was.</div>`, hint: hint('Sort is stable: matches never jump around.', 'Finish', N, BUILT) })
  ]);
};

/* TAB-15 Sidebar follows the open app */
const appHead = ak => `<div class="x-apph"><span class="x-an">${fv(APPS[ak])}<b>${APPS[ak].n}</b></span><span class="x-acts">${APPS[ak].acts.map(a => `<button type="button" class="x-b">${a}</button>`).join('')}</span></div>`;
R['TAB-15'] = c => S(c, [
  () => scene({ rb: { cellA: i => (i === 1 ? N : ''), rows: roomRows('sidebar', 0, { run: false }) + row('dn') + runRow('run1'), others: false, hall: false }, hint: hint('Focus a pane: click Editor in the miniature or on the screen.', null) }),
  () => scene({ focus: 1, rb: { focus: 1, appHead: appHead('editor'), rows: roomRows('sidebar', 1, { run: false }) + row('dn') + runRow('run1'), others: false, hall: false }, hint: hint('A slim app header: icon, name and up to three of its own actions.', 'Look at the rows') }),
  () => scene({ focus: 1, rb: { focus: 1, appHead: appHead('editor'), rows: roomRows('sidebar', 1, { run: false, keys: ['tsx', 'sbm', 'pr', 'arc'], dimOf: t => (T[t].a === 'editor' ? 0 : 1) }) + `<div class="x-sec"><span>Other apps</span></div>` + row('dn', { dim: 2 }) + `<div class="dim2">${runRow('run1')}</div>`, others: false, hall: false }, hint: hint('Editor rows full strength; Browser (on screen) softer; apps not on screen softest. Nothing is hidden.', 'Finish') })
]);

/* TAB-16 Pane map */
const P3 = [{ k: 'pr', w: 1.4 }, { k: 'tsx', w: 1 }, { k: 'cb', w: .8 }];
const p3 = f => P3.map((p, i) => Object.assign({}, p, { f: i === f }));
R['TAB-16'] = c => {
  const s = c.state; if (s.f == null) s.f = 1;
  const slim = { others: false, hall: false };
  return S(c, [
    () => scene({ panes: p3(0), rb: Object.assign({}, slim, { miniHtml: '', rcCls: 'x-off', rows: row('pr', { sel: 1 }) + row('tsx') + row('arc') + row('cb') }), hint: hint(`Open two or three panes (${kb('⌘\\')}). The sidebar so far is a plain list.`, 'Show the pane map') }),
    () => scene({ panes: p3(0), rb: Object.assign({}, slim, { mpanes: P3, dock: 'Dock · Agent', rcount: '3 panes · dock' }), hint: hint('A proportional map sits above the list: one cell per pane, sized by its width, the dock a strip under them.', 'Click a cell') }),
    () => { wire(c, '[data-cell]', e => { s.f = +e.getAttribute('data-cell'); c.go(c.index); }); return scene({ panes: p3(s.f), rb: Object.assign({}, slim, { mpanes: P3, focus: s.f, dock: 'Dock · Agent', rcount: '3 panes · dock' }), hint: hint('Click a cell to focus that pane; the pane header and the app header follow.', 'Drag a row') }); },
    () => {
      const d = s.done; dnd(c, '[draggable]', '[data-cell="1"],.x-dz2', () => { s.done = 1; });
      return scene({ panes: d ? [P3[0], { k: 'arc' }, P3[2]].map((p, i) => Object.assign({}, p, { f: i === 1, cls: i === 1 ? 'new' : '' })) : [Object.assign({ f: false }, P3[0]), Object.assign({ over: `<div class="x-dz2" role="button" tabindex="0" data-flow-next>Drop to open here</div>` }, P3[1]), P3[2]], rb: Object.assign({}, slim, { mpanes: d ? [P3[0], { k: 'arc', w: 1 }, P3[2]] : P3, drop: d ? null : { i: 1, side: 'c' }, focus: d ? 1 : s.f, dock: 'Dock · Agent', rcount: '3 panes · dock', rows: row('arc', { drag: 1, cls: 'lift', a: N }) + row('pr') + row('tsx') + row('cb') }), toast: d ? toast('Opened “Arc help: Spaces” in the middle pane') : '', hint: hint(d ? 'The row opened in the middle pane and the map redrew.' : 'Drag “Arc help: Spaces” onto a cell: it opens in that pane.', d ? 'Finish' : null) });
    }
  ]);
};

/* TAB-17 Pane marks on rows */
R['TAB-17'] = c => {
  const pn = ['pr', 'tsx'], R0 = { panes: pn, others: false, hall: false, run: false };
  return S(c, [
    () => scene({ rb: Object.assign({}, R0, { keys: ['pr', 'tsx', 'arc', 'dn'], cls: t => (pn.includes(t) ? 'onscr' : ''), sel: none }), hint: hint('Two of these rows are on screen right now; the other two are only in the room.', 'Show the marks') }),
    () => scene({ rb: Object.assign({}, R0, { keys: ['pr', 'tsx', 'arc', 'dn'], marks: true, sel: none }), hint: hint(`A column glyph on each row: ${mark(0, 2)} left, ${mark(1, 3)} middle, ${mark(1, 2)} right, ${mark(0, 1, 0, 1)} dock.`, 'Select a row') }),
    () => scene({ rb: Object.assign({}, R0, { keys: ['pr', 'tsx', 'arc', 'dn'], marks: true, sel: 'pr' }), hint: hint('The selected row is the one in the focused pane: its mark is filled.', 'Look at the edge') }),
    () => scene({ side: { cls: 'joinable', bodyCls: 'j' }, rb: Object.assign({}, R0, { keys: ['pr', 'tsx', 'arc', 'dn'], marks: true, sel: 'pr', cls: t => (t === 'pr' ? 'join' : '') }), pov: [{ k: 'pr', f: true, cls: 'joined' }, {}], hint: hint('In the first column the row fill runs across the sidebar edge into the pane: one continuous surface.', 'Finish') })
  ]);
};

/* TAB-18 Rooms */
R['TAB-18'] = c => {
  const s = c.state; if (!s.room) s.room = 'audit';
  return S(c, [
    () => scene({ hint: hint('The sidebar is a small copy of your screen: Browser on the left, Editor on the right. The room you are in is drawn large, on top.', 'See the other rooms') }),
    () => scene({ rb: { roomA: () => '' }, hint: hint('Every other room is a live diagram of its own split, with a strip of when you were in it today.', 'Click a room') }),
    () => {
      wire(c, '[data-room]', e => { s.room = e.getAttribute('data-room'); c.go(c.index); });
      return scene({ room: s.room, cls: 'rebuild', hint: hint(`Clicking a room rebuilds the whole screen: ${RM[s.room].panes.length} pane${RM[s.room].panes.length > 1 ? 's' : ''} for ${RM[s.room].n}. Try another room.`, 'Flatten it') });
    },
    () => { if (s.flat == null) s.flat = true; wire(c, '[data-flat]', () => { s.flat = !s.flat; c.go(c.index); }); return scene({ room: s.room, rb: { flat: s.flat }, hint: hint(s.flat ? 'Pulled down past the top: every tab of every room in one list, newest first.' : 'Back to rooms. Pull down again, or press All tabs.', 'Finish') }); }
  ]);
};

/* TAB-19 Lanes */
R['TAB-19'] = c => {
  const s = c.state; if (s.f == null) s.f = 0;
  const L = (n, zip, h) => { wire(c, '.x-lh[data-lane]', e => { s.f = +e.getAttribute('data-lane'); c.go(c.index); }); return scene({ side: { search: false }, body: lanes({ n, zip, focus: s.f, laneA: i => `data-lane="${i}"` }), panes: n === 1 ? [{ k: 'pr', f: true }] : rp('sidebar', s.f), hint: h }); };
  return S(c, [
    () => scene({ side: { search: false }, body: lanes({ n: 1 }), panes: [{ k: 'pr', f: true }], hint: hint('One pane, one lane: the pane’s trail, newest first.', 'Split right', N) }),
    () => L(2, false, hint('Split the screen and the sidebar splits with it: each lane sits above its pane and lists that pane’s own trail.', 'Merge the panes')),
    () => L(2, true, `<div class="x-hint"><span class="x-hm">Merge panes and the lanes zip into one timeline, each row marked with its pane.</span><button type="button" class="btn" ${GO(1)}>Unzip</button><button type="button" class="btn primary" data-flow-next>Finish</button></div>`)
  ]);
};

/* TAB-20 Journal (finished: drafted by Mini, local only, every entry a control, kept only when kept) */
R['TAB-20'] = c => {
  const s = c.state; if (!s.st) s.st = { kept: {}, gone: {}, rules: [], ret: '7 days' }; if (!s.chip) s.chip = 'es';
  const JS = o => scene({ side: { search: false }, body: o.body, panes: o.panes || rp('sidebar', 0), hint: o.hint, toast: o.toast });
  const jw = () => {
    wire(c, '[data-chip]', e => { s.chip = e.getAttribute('data-chip'); s.panes = [{ k: s.chip, f: true }, { k: 'tsx' }]; c.go(c.index); });
    wire(c, '[data-j]', e => { const [act, id] = e.getAttribute('data-j').split(':'), en = JE.find(x => x.id === id); if (act === 'reopen') { s.panes = rp(en.room, 0); s.msg = 'Reopened ' + RM[en.room].n + ' as it was at ' + en.t + '.'; } else if (act === 'keep') { s.st.kept[id] = 1; s.msg = 'Kept on this Mac for ' + s.st.ret + '.'; } else if (act === 'not') { s.st.gone[id] = 1; s.st.rules.push(en.room); s.msg = 'Removed. Mini won’t draft about ' + RM[en.room].n + ' again.'; } else s.msg = act === 'redo' ? en.redo : 'Dropped into “Day + Stacks notes” as a quote with its links.'; if (!e.hasAttribute('data-flow-next')) c.go(c.index); });
  };
  return S(c, [
    () => JS({ body: journal({ st: s.st, lit: 'j1' }), hint: hint('Mini drafts the sidebar as a diary of your day, on this Mac, from rooms, titles and times. Dashed entries are drafts: nothing is kept unless you keep it.', 'Click a chip') }),
    () => { jw(); return JS({ body: journal({ st: s.st, on: s.chip, chipA: k => `data-chip="${k}"`, a: (id, act) => `data-j="${act}:${id}"${id === 'j3' && act === 'not' ? ' data-flow-next' : ''}` }), panes: s.panes || [{ k: s.chip, f: true }, { k: 'tsx' }], toast: s.msg ? toast(E(s.msg)) : '', hint: hint('A chip opens that tab. Reopen puts back the whole room as it was; Redo repeats the step; Into a note quotes the entry with its links. Press Not this on the morning entry.', null) }); },
    () => { s.st.gone.j3 = 1; if (!s.st.rules.includes('webkit')) s.st.rules.push('webkit'); jw(); wire(c, '[data-unrule-flow],[data-unrule]', () => { delete s.st.gone.j3; s.st.rules = s.st.rules.filter(r => r !== 'webkit'); s.msg = 'Undone: the morning entry is back.'; c.go(1); }); return JS({ body: journal({ st: s.st, a: (id, act) => `data-j="${act}:${id}"${id === 'j2' && act === 'keep' ? ' data-flow-next' : ''}` }), panes: s.panes, toast: toast('Removed. Mini won’t draft about WebKitGTK build again.', `<button type="button" class="x-b" data-unrule-flow>Undo · 10 seconds</button>`), hint: hint('Not this is the reply: it removes the entry and teaches Mini what not to draft. Now keep the 11:25 entry.', null) }); },
    () => { s.st.kept.j2 = 1; wire(c, '[data-every]', () => { s.every = !s.every; c.go(c.index); }); wire(c, '[data-ret]', e => { s.st.ret = e.value; c.go(c.index); }, 'change'); wire(c, '[data-keepall]', () => { s.st.keepAll = !s.st.keepAll; c.go(c.index); }); return JS({ body: journal({ st: s.st, every: s.every }), panes: s.panes, hint: hint(s.every ? 'Everything: every tab and note in your entries as plain rows.' : `Kept entries last ${s.st.ret} on this Mac, on the undo ladder (1 day, 7 days, 30 days). Keep my entries is the opt-in that keeps every draft. Everything shows plain rows.`, 'Finish') }); }
  ]);
};

/* TAB-21 Tape (finished: structure, not pixels; folded, it is the time ribbon) */
R['TAB-21'] = c => {
  const s = c.state; if (s.sel == null) s.sel = 5;
  const ribW = () => c.after(r => { const rg = r.querySelector('.x-rbr'), rl = r.querySelector('.x-rbl b'), b = r.querySelector('.x-tpt b'); if (!rg) return; rg.addEventListener('input', () => { s.sel = FR.length - 1 - +rg.value; rl.textContent = FR[s.sel].t; if (b) b.textContent = FR[s.sel].t; rg.setAttribute('aria-valuetext', FR[s.sel].t); r.querySelectorAll('.x-tf2').forEach((f, i) => f.classList.toggle('sel', i === s.sel)); }); });
  const TP = (o, h, panes, extra) => { ribW(); return scene({ side: { search: false, bodyCls: 'col' }, body: tape(o), panes, hint: h, toast: extra && extra.toast, sOver: (o.chip ? `<div class="x-tpt" aria-hidden="true"><b>${o.chip}</b></div>` : '') + tribbon(o.sel == null ? 0 : o.sel, extra && extra.rib) }); };
  return S(c, [
    () => TP({ live: 0 }, hint('Tape records structure, not pixels: which panes, which addresses, how far down and what was selected. The legend on the film says so; page content is never stored.', 'Scrub time'), rp('sidebar', 0)),
    () => { c.after(r => { const t = r.querySelector('[data-tape]'), b = r.querySelector('.x-tpt b'); if (t && b) t.addEventListener('scroll', () => { const fs = t.querySelectorAll('.x-tf2'); let hit = fs[0]; fs.forEach(f => { if (f.offsetTop - t.scrollTop < 8) hit = f; }); if (hit) b.textContent = hit.getAttribute('data-t'); }); }); return TP({ chip: FR[s.sel].t, sel: s.sel, live: 0 }, hint('Scroll the film, or drag the hairline at the foot: the chip shows the hour you are passing.', 'Hover a frame'), rp('sidebar', 0)); },
    () => { c.after(r => { const p = r.querySelector('[data-prev]'); r.querySelectorAll('.x-tf2:not(.priv)').forEach(f => { const show = () => { const f2 = FR[+f.getAttribute('data-fr')]; if (p) { p.querySelector('b').textContent = f2.t + ' · ' + RM[f2.room].n; } }; f.addEventListener('mouseenter', show); f.addEventListener('focus', show); }); const b = r.querySelector('[data-stepin]'); if (b) b.setAttribute('data-flow-next', ''); r.querySelectorAll('.x-tf2:not(.priv)').forEach(f => f.addEventListener('click', () => { s.sel = +f.getAttribute('data-fr'); c.go(c.index); })); }); return TP({ sel: s.sel, live: 0 }, hint('Hover a frame and the pane behind previews that desk: the panes it had, their addresses and scroll. It is a diagram until you step in.', null), tpanes(s.sel, true)); },
    () => { if (FR[s.sel].priv) s.sel = 5; return TP({ sel: s.sel, live: s.sel }, hint('Stepped in: the room is rebuilt and each page reloads live at its address, scroll and selection. It shares Rewind the desk’s undo.', 'Fold to ribbon'), tpanes(s.sel, false).map((p, i) => Object.assign(p, i === 0 ? { cls: 'new' } : {})), { toast: toast(`Back at ${FR[s.sel].t}. Pages reloaded live.`, `<button type="button" class="x-b"${GO(2)}>Undo · 10 minutes</button>`) }); },
    () => { ribW(); return scene({ room: FR[s.sel].room || 'sidebar', side: { search: false }, sOver: tribbon(s.sel, { label: 'Tape, folded' }), hint: hint('Fold the tape and it becomes the time ribbon: a hairline at the sidebar foot, always there, that you grab to scrub the desk. Same film, same rules.', 'Finish') }); }
  ]);
};

/* TAB-22 Agent presence */
R['TAB-22'] = c => {
  const s = c.state; wire(c, '.x-run .x-b', () => { s.done = 1; });
  return S(c, [
    () => scene({ rb: { runO: { pulse: 1 } }, hint: hint('An agent run is a row: a live line of text and a 2 px progress hairline underneath.', 'Look at the stack') }),
    () => scene({ rb: { rcCls: 'pulse', mcls: 'pulse' }, hint: hint('The room the Agent works in pulses softly on its edge: you see where it is without opening anything.', 'Wait for a question') }),
    () => scene({ rb: { top: sec('Needs you · 1') + runRow('run2', { ra: N }), run: true }, sOver: '', toast: s.done ? toast('Approval opened in the Agent pane') : '', over: s.done ? sheet('Push audit-batch?', '<p class="x-sp">3 commits to origin/audit-batch. Tests passed. The Agent is waiting.</p>', `<button type="button" class="btn" data-flow-next>Not now</button><button type="button" class="btn primary" data-flow-next>Approve push</button>`, { st: 'width:min(340px,92%)' }) : '', hint: hint(s.done ? 'Review opens the approval where you are.' : 'Anything waiting gets a “Needs you” ring and floats to the top, whichever room it is in.', s.done ? 'Finish' : null) }),
  ]);
};

/* ---------- layouts (TAB-23..25) ---------- */
const LAYOUTS = [['browser', 'Browser'], ['day', 'Day'], ['stacks', 'Stacks'], ['zero', 'Tab Zero'], ['sites', 'Sites'], ['thread', 'Thread']];
const dayList = () => [['Now', ['pr', 'tsx', 'hn']], ['1 PM', ['arc', 'dn', 'wwdc']], ['12 PM', ['wk', 'wry']], ['11 AM', ['es', 'rb']]].map(([h, ks]) => `<div class="x-hr">${h}</div>${ks.map(k => row(k, { x: 1 })).join('')}`).join('');
const inbox = (keys, o = {}) => `<div class="x-inb"><span class="x-ring" style="--p:${Math.round((1 - keys.length / 6) * 100)}%"><b>${keys.length}</b></span><div><b>${keys.length ? keys.length + ' to clear' : 'Inbox zero'}</b><span class="m">Snooze it or close it; nothing stays by accident.</span></div></div>` + keys.map(k => `<div class="x-row x-ib2" data-k="${k}">${fv(T[k])}<span class="t">${E(T[k].t)}</span><span class="x-inl2"><button type="button" class="x-b" data-clr="snooze" aria-label="Snooze ${E(T[k].t)}">${ic('moon', 11)}</button><button type="button" class="x-b" data-clr="close" aria-label="Close ${E(T[k].t)}">${ic('x', 11)}</button></span></div>`).join('');
const SITES = [['github.com', ['pr', 'wry'], '#3b414d', 'G'], ['elastic.co', ['es'], '#3aa08b', 'E'], ['developer.example', ['hig', 'lg'], '#555a66', 'A'], ['mini://notes', ['dn', 'ad', 'lp'], '#d9a53a', 'N']];
const sites = (o = {}) => SITES.map(([h, ks, c, l]) => { const open = !(o.col || []).includes(h); return `<section class="x-gr${open ? ' open' : ''}"><button type="button" class="x-gh" aria-expanded="${open}" data-site="${h}" ${o.gA ? o.gA(h) : ''}>${ic('chev', 12)}${fv({ c, l })}<span class="t">${h}</span><span class="m">${ks.length}</span></button>${open ? `<div class="x-gb">${ks.map(k => row(k, { x: 1 })).join('')}</div>` : ''}</section>`; }).join('');
const arcLay = () => `<div class="x-sec"><span>Today</span></div>${['hn', 'wx'].map(k => row(k, { x: 1 })).join('')}<section class="x-gr open" style="--sc:var(--s-blue)"><div class="x-gh">${ic('chev', 12)}<i class="x-cdot"></i><span class="t">Sidebar redesign</span></div><div class="x-gb">${['pr', 'tsx', 'arc'].map(k => row(k, { x: 1 })).join('')}</div></section><section class="x-gr" style="--sc:var(--s-orange)"><div class="x-gh">${ic('chev', 12)}<i class="x-cdot"></i><span class="t">Audit queue</span><span class="m">3</span></div></section>`;
const layoutBody = (k, st) => ({ browser: arcLay, day: dayList, stacks: () => stacksLens({ open: ['sidebar'] }), zero: () => inbox(['wwdc', 'hig', 'nav', 'hn', 'wx', 'fl']), sites: () => sites(st), thread: () => thread({ fold: 'folded' }) }[k])();
const layMenu = (cur, mode) => menu(LAYOUTS.map(([k, l]) => [l, `data-layout="${k}" ${mode === 'pick' ? N : ''}`, { check: cur === k, ic: 'list' }]).concat(['-', ['Rooms (concept)', '', { ic: 'grid' }]]), { st: 'top:36px;right:8px' });
const baseMenu = () => menu([['Sidebar layout', N, { ic: 'list', sub: 1 }], ['Sidebar widgets', '', { ic: 'grid' }], ['Resize sidebar', '', { ic: 'lanes', k: '⇧←' }], '-', ['Hide sidebar', '', { ic: 'left', k: '⌘\\' }]], { st: 'top:36px;right:8px' });

/* TAB-23 Choose a sidebar layout */
R['TAB-23'] = c => {
  const s = c.state; s.layout = s.layout || 'stacks';
  wire(c, '[data-layout]', e => { s.layout = e.getAttribute('data-layout'); });
  const lay = () => scene({ side: { lens: null, search: true }, bodyCls: 'slide', body: layoutBody(s.layout), hint: hint(`The same entries, drawn as ${LAYOUTS.find(l => l[0] === s.layout)[1]}.`, 'Check it is saved', N, BUILT) });
  return S(c, [
    () => scene({ side: { menuA: N, over: baseMenu() }, body: layoutBody('thread'), rb: {}, hint: hint('Open the sidebar ⋯ menu and choose Sidebar layout.', null, N, BUILT) }),
    () => scene({ side: { over: layMenu('thread', 'pick') }, body: layoutBody('thread'), hint: hint('Six layouts. Pick one: the list redraws as you click.', null, N, BUILT) }),
    lay,
    () => scene({ side: { search: true }, body: layoutBody(s.layout), toast: toast('Saved to Settings · Appearance'), panes: [{ a: 'browser', t: 'Settings · Appearance', u: 'mini://settings/appearance', f: true, body: `<div class="x-pt">Sidebar layout</div><div class="x-lay" role="group" aria-label="Sidebar layout">${LAYOUTS.map(([k, l]) => `<span class="x-lo${k === s.layout ? ' on' : ''}">${l}</span>`).join('')}</div><i class="x-p"></i><i class="x-p s"></i>` }], hint: hint('The choice is saved per workspace and shows in Settings · Appearance.', 'Finish', N, BUILT) })
  ]);
};

/* TAB-24 Tab Zero */
R['TAB-24'] = c => {
  const s = c.state; if (!s.left) s.left = ['wwdc', 'hig', 'nav', 'hn', 'wx', 'fl'];
  const clr = () => wire(c, '[data-clr]', e => { const k = e.closest('[data-k]').getAttribute('data-k'); s.left = s.left.filter(x => x !== k); c.go(c.index); });
  return S(c, [
    () => scene({ side: { over: layMenu('stacks', 'pick').replace('data-layout="zero"', 'data-layout="zero" data-flow-next') }, body: layoutBody('stacks'), rb: {}, hint: hint('Choose Tab Zero in the layout menu.', null, N, BUILT) }),
    () => scene({ body: inbox(s.left), bodyCls: 'slide', hint: hint('Tabs become an inbox: six to clear, each with Snooze and Close.', 'Clear them', N, BUILT) }),
    () => { clr(); return scene({ body: inbox(s.left), toast: s.left.length < 6 ? toast(`${6 - s.left.length} cleared · ${s.left.length} left`) : '', hint: hint('Snooze or close each row; the ring fills as the inbox empties.', 'Skip to zero', N, BUILT) }); },
    () => scene({ body: `<div class="x-zero"><span class="x-zi">${ic('check', 22)}</span><b>Zero</b><span class="m">Nothing left to sort. Favourites and your open rooms stay put.</span><button type="button" class="x-b" ${GO(1)}>Bring back the inbox</button></div>`, hint: hint('Empty state: calm, with one way back.', 'Finish', N, BUILT) })
  ]);
};

/* TAB-25 Sites */
R['TAB-25'] = c => {
  const s = c.state; if (!s.col) s.col = [];
  const tog = () => wire(c, '[data-site]', e => { const h = e.getAttribute('data-site'); s.col = s.col.includes(h) ? s.col.filter(x => x !== h) : s.col.concat(h); c.go(c.index); });
  return S(c, [
    () => scene({ side: { over: layMenu('stacks', 'pick').replace('data-layout="sites"', 'data-layout="sites" data-flow-next') }, body: layoutBody('stacks'), rb: {}, hint: hint('Choose Sites in the layout menu.', null, N, BUILT) }),
    () => scene({ body: sites({ col: [], gA: h => (h === 'github.com' ? N : '') }), bodyCls: 'slide', hint: hint('Tabs grouped by site, with a count. Press the chevron of github.com.', null, N, BUILT) }),
    () => { tog(); return scene({ body: sites({ col: s.col.includes('github.com') ? s.col : ['github.com'] }), hint: hint('A collapsed site leaves one row with its count; the others stay open. Press it again to open.', 'Finish', N, BUILT) }); }
  ]);
};

/* TAB-26 Widgets */
const WD = [['cal', 'Calendar', 'cal', 'Design review', '3:00 PM · in 20 min', [2, 3, 5, 4, 6, 7]], ['agent', 'Agent', 'spark', '2 runs · 1 needs you', 'Summarising 6 PRs', [1, 3, 4, 4, 6, 7]], ['mail', 'Mail', 'mail', '3 unread', 'Priya, Review bot, Dev-weekly', [5, 4, 5, 3, 3, 3]]];
const spark = v => `<svg class="x-sp2" viewBox="0 0 60 16" width="60" height="16" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" points="${v.map((y, i) => `${i * 12},${15 - y * 2}`).join(' ')}"/></svg>`;
const widgets = (o = {}) => `<div class="x-wds${o.glow ? ' glow' : ''}"><div class="x-sec"><span>Widgets</span></div>${WD.map(([k, n, i, a, b, v], x) => {
  const st = (o.states || {})[k] || '';
  return `<div class="x-wd ${st}" data-w="${k}"><div class="x-wdh">${ic(i, 12)}<b>${n}</b>${st === 'stale' ? '<span class="m">Updated 2 h ago</span>' : st === 'paused' ? pill('Paused') : st === 'fail' ? pill('Can’t reach ' + n, 'bad') : ''}<span class="x-grow"></span><button type="button" class="x-ib sm" aria-label="${n} widget menu" ${o.menuA && o.menuA(k) || ''}>${ic('dots', 12)}</button>${o.menu && o.menu(k) || ''}</div><div class="x-wdb"><div><b>${st === 'fail' ? '—' : a}</b><span class="m">${st === 'paused' ? 'Updates are paused' : st === 'fail' ? 'Last good value 8 min ago' : b}</span></div>${st ? '' : spark(v)}${st === 'paused' ? '<button type="button" class="x-b">Resume</button>' : st === 'fail' ? `<button type="button" class="x-b" ${o.retryA || ''}>${ic('refresh', 11)}Retry</button>` : ''}</div></div>`;
}).join('')}</div>`;
R['TAB-26'] = c => {
  const s = c.state;
  const W = (o, h) => scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false, top: widgets(o) }, hint: h });
  return S(c, [
    () => W({}, hint('Widgets live in a block above the footer: small glances from other apps.', 'Look closer')),
    () => W({ glow: 1 }, hint('Each widget shows glance data (next event, runs, unread, a sparkline) without opening the app.', 'Open a widget menu')),
    () => W({ menu: k => (k === 'agent' ? menu([['Move up', '', { ic: 'up' }], ['Move down', '', { ic: 'down' }], '-', ['Size: Small', '', { check: 0 }], ['Size: Medium', '', { check: 1 }], '-', ['Remove', '', { ic: 'trash', danger: 1 }]], { st: 'top:100%;right:0' }) : '') }, hint('The menu moves, resizes or removes a widget; drag also reorders.', 'See the bad states')),
    () => { wire(c, '[data-retry]', () => { s.done = 1; }); return W({ states: s.done ? { cal: 'stale', agent: 'paused' } : { cal: 'stale', agent: 'paused', mail: 'fail' }, retryA: 'data-retry data-flow-next' }, hint(s.done ? 'Retry worked: Mail is back. Stale and paused stay visibly different.' : 'Stale (greyed with its age), paused (with Resume) and failing (with Retry): never a silent blank.', s.done ? 'Finish' : null)); }
  ]);
};

/* TAB-27 Resize, collapse and rail */
const railBody = () => `<div class="x-railb">${Object.keys(RM).filter(k => !RM[k].hidden).map((k, i) => `<span class="x-rch${i === 0 ? ' on' : ''}" style="--sc:${scol(RM[k].c)}" title="${E(RM[k].n)}" role="img" aria-label="${E(RM[k].n)}">${E(RM[k].n[0])}</span>`).join('')}<span class="x-rsep"></span>${FAVS.slice(0, 4).map(f => fv(f, 1)).join('')}</div>`;
const grip = a => `<button type="button" class="x-grip" aria-label="Sidebar edge: drag to resize" ${a || ''}><i></i></button>`;
R['TAB-27'] = c => {
  const s = c.state; if (!s.w) s.w = 200;
  const W = (w, o) => { const rail = w <= 80; return scene(Object.assign({ w, cls: rail ? 'rail' : '', body: rail ? railBody() : null, side: { search: !rail, cls: rail ? 'rail' : '' } }, o)); };
  const hid = (o, peek) => screen(peek ? side({ body: roomsBody({ others: false, hall: false }) }) : '', main(rp('sidebar', 0), { hint: o.hint, over: o.over }), { cls: peek ? 'peek' : 'hid' });
  return S(c, [
    () => W(244, { over: grip(N), hint: hint('Drag the grip on the sidebar edge. It resists, then snaps.', null) }),
    () => { wire(c, '[data-w]', e => { s.w = +e.getAttribute('data-w'); c.go(c.index); }); return W(s.w, { over: `<div class="x-det" role="group" aria-label="Detents">${[['Rail', 56], ['Compact', 200], ['Comfortable', 260]].map(([l, w]) => `<button type="button" data-w="${w}" aria-pressed="${s.w === w}">${l}</button>`).join('')}</div>`, hint: hint('Magnetic detents at rail, compact and comfortable; pick one to feel the snap.', 'Pull below 160') }); },
    () => hid({ over: `<div class="x-edge" aria-hidden="true"></div><div class="x-ghostw">${pill('140 px')} less than 160: the sidebar hides</div>`, hint: hint('Drag below 160 px and the sidebar tucks away; the panes take the room.', `Use ${kb('⇧←')}`) }),
    () => W(56, { hint: hint(`${kb('⇧')} ${kb('←')} steps the sidebar down to the rail: rooms as coloured chips, favourites as icons.`, 'Hide and hover') }),
    () => { wire(c, '[data-peek]', () => { s.peek = 1; c.go(c.index); }); return hid({ over: s.peek ? '' : `<button type="button" class="x-edge hot" data-peek aria-label="Hover or press to reveal the sidebar"></button>`, hint: hint(s.peek ? 'It floats over the panes while the pointer is on the edge, and leaves with it.' : 'Hover (or press) the left edge: the hidden sidebar slides over the panes.', s.peek ? 'Finish' : null) }, s.peek); }
  ]);
};

/* TAB-28 Search or ask pill */
R['TAB-28'] = c => {
  const s = c.state; if (s.q == null) s.q = 'bulk api';
  const typed = () => `<label class="x-search focus">${ic('search', 13)}<input class="x-fi" aria-label="Search or ask" value="${E(s.q)}" data-flow-enter><kbd class="x-k">⌘K</kbd></label>`;
  const pal = (v, body) => `<div class="x-pal" role="dialog" aria-label="Command palette"><label class="x-pi">${ic('search', 14)}<input class="x-fi" aria-label="Palette query" value="${E(v)}" placeholder="Search tabs, apps, or ask the Agent"></label>${body}</div>`;
  const rec = `<div class="x-sg-h">Recent</div><div class="x-sg on">${ic('clock', 12)}<span class="t">Elasticsearch bulk API</span></div><div class="x-sg">${ic('clock', 12)}<span class="t">Ring buffer vs durable queue</span></div>`;
  const res = (pick) => `<div class="x-sg-h">Open</div><div class="x-sg on" role="button" tabindex="0" data-pick="open" data-flow-next>${fv(T.es)}<span class="t">Elasticsearch bulk API</span><span class="m">open tab</span></div><div class="x-sg-h">Ask</div><div class="x-sg" role="button" tabindex="0" data-pick="ask" data-flow-next>${ic('spark', 13)}<span class="t">Ask Agent: “${E(s.q)}”</span><span class="m">new chat</span></div>`;
  wire(c, '[data-pick]', e => { s.pick = e.getAttribute('data-pick'); });
  return S(c, [
    () => { c.after(r => { const i = r.querySelector('.x-search input'); if (i) i.addEventListener('input', () => { s.q = i.value; }); }); return scene({ side: { searchHtml: typed() }, hint: hint(`Click the pill and start typing (or press ${kb('⌘K')}).`, 'Open the palette') }); },
    () => scene({ side: { searchHtml: typed() }, over: pal('', rec), hint: hint('The palette opens over the screen; recents wait first.', 'It carries your words') }),
    () => scene({ side: { searchHtml: typed() }, over: pal(s.q, `<div class="x-sg-h">Matches</div><div class="x-sg on">${fv(T.es)}<span class="t">Elasticsearch bulk API</span></div><div class="x-sg">${ic('spark', 13)}<span class="t">Ask Agent…</span></div>`), hint: hint(`The query is seeded with what you typed: “${E(s.q)}”.`, 'Choose what to do') }),
    () => scene({ side: { searchHtml: typed() }, over: s.pick ? '' : pal(s.q, res()), panes: s.pick === 'open' ? [{ k: 'es', f: true, cls: 'new' }, { k: 'tsx' }] : s.pick === 'ask' ? [{ k: 'pr' }, { a: 'agent', t: 'New chat', u: 'mini://agent/chat/new', f: true, cls: 'new', body: `<div class="x-bub me">${E(s.q)}</div><div class="x-bub">Searching your tabs and notes…</div><i class="x-p s"></i>` }] : undefined, toast: s.pick ? toast(s.pick === 'open' ? 'Opened in the left pane' : 'Started a chat with the Agent') : '', hint: hint(s.pick ? 'Done: Open jumped to the tab; Ask started a chat in the pane beside it.' : 'Pick Open to jump to a tab, or Ask to hand the words to the Agent.', s.pick ? 'Finish' : null) })
  ]);
};

/* TAB-29 App entry context menu and update icon */
R['TAB-29'] = c => {
  const s = c.state;
  const PN2 = (o) => scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false }, side: { pins: FAVS, pinO: o }, hint: o.hint });
  const upd = k => (k === 'notes' ? `<i class="x-upd" title="Update available" aria-label="Update available" ${s.step2 ? N : ''}>${ic('up', 9)}</i>` : '');
  return S(c, [
    () => { c.after(r => r.querySelectorAll('.x-pin').forEach(p => p.addEventListener('contextmenu', e => { e.preventDefault(); c.next(); }))); return scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false }, side: { pins: FAVS, pinO: { a: k => (k === 'notes' ? N : '') } }, hint: hint('Right-click (or long-press) an app button: here, Notes.', null) }); },
    () => scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false }, side: { pins: FAVS, pinO: { sel: 'notes', post: k => (k === 'notes' ? menu([['Open', N, { k: '↩' }], ['Open in new pane', '', { sub: 1 }], ['Notes in Library', '', { ic: 'book' }], '-', ['Surfaces', '', { sub: 1 }], ['  Sidebar item', '', { check: 1 }], ['  Dock', '', {}], ['  Island', '', {}]], { st: 'top:100%;left:0;width:200px' }) : '') } }, hint: hint('Open, its Library page, and the surfaces picker (where this app may appear).', null) }),
    () => { s.step2 = 1; return scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false }, side: { pins: FAVS, pinO: { badge: upd, a: () => '' } }, toast: toast('Notes 1.4.2 is available'), hint: hint('When an update exists, a small arrow appears on the app’s own button.', 'Click the arrow') }); },
    () => scene({ rb: { keys: ['pr', 'tsx'], run: false, miniHtml: '', rcCls: 'x-off', others: false, hall: false, newRow: false }, side: { pins: FAVS, pinO: {} }, toast: toast('Updated Notes to 1.4.2 · restarts next time you open it'), hint: hint('One click updates the app; the arrow goes away and a toast says what changed.', 'Finish') })
  ]);
};

/* TAB-30 Apps put items in the sidebar */
const spk = v => `<svg class="x-sp2 s" viewBox="0 0 40 12" width="40" height="12" aria-hidden="true"><polyline fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" stroke-linecap="round" points="${v.map((y, i) => `${i * 8},${11 - y * 1.4}`).join(' ')}"/></svg>`;
const aRow = (l, c0, t, sub, o = {}) => `<div class="x-row x-ar${o.sel ? ' sel' : ''}" role="button" tabindex="0" ${o.a || ''}>${fv({ l, c: c0 })}<span class="x-two"><span class="t">${E(t)}</span><span class="m">${E(sub)}</span></span>${o.sp ? spk(o.sp) : ''}</div>`;
const appGroups = o => `<div class="x-sec"><span>Notes</span></div>${aRow('N', '#d9a53a', 'Standup Dec 3', 'edited 2 min ago')}<div class="x-sec"><span>Terminal</span></div>${aRow('T', '#4a4f5c', 'zsh · mini-platform', 'cargo build · 41 s', { sp: [2, 3, 6, 4, 7], a: o.tA, sel: o.tSel })}<div class="x-sec"><span>Recipes</span></div>${aRow('R', '#c9694f', 'Pad Thai', '25 min · 2 ingredients missing')}<div class="x-sec"><span>Team board</span></div>${aRow('B', '#3f78d8', 'Sprint 14', '6 open · 3 due this week', { sp: [7, 6, 6, 4, 3] })}`;
R['TAB-30'] = c => S(c, [
  () => scene({ body: `<div class="x-callout">No app rows yet. Each app tells the shell what to list.</div>`, panes: [{ a: 'editor', t: 'shell.sidebar contract', u: 'docs/CONTRACT.md § 3.4', f: true, body: `<div class="x-code">${['shell.sidebar.publish([', '  { app: "notes", title: "Standup Dec 3", subtitle: "edited 2 min ago" },', '  { app: "terminal", title: "zsh · mini-platform", spark: [2,3,6,4,7] },', '  { app: "recipes", title: "Pad Thai" },', '  { app: "board", title: "Sprint 14", spark: [7,6,6,4,3] }', '])'].map((s2, i) => `<div><span>${i + 1}</span>${E(s2)}</div>`).join('')}</div>` }, { k: 'pr' }], hint: hint('Notes, Terminal, Recipes and Team board each publish entries: a title, an optional subtitle or sparkline.', 'Publish') }),
  () => scene({ body: appGroups({ tA: N }), bodyCls: 'slide', hint: hint('Rows appear under their app, with a subtitle and a tiny sparkline. Open the terminal session.', null) }),
  () => scene({ body: appGroups({ tSel: 1 }), panes: [{ k: 'pr' }, { k: 'cb', f: true, cls: 'new' }], hint: hint('Click opens the item in a pane; the app opens it, the sidebar only points at it.', 'Finish') })
]);

/* TAB-31 Keyboard reorder */
R['TAB-31'] = c => {
  const s = c.state; const items = ['pr', 'tsx', 'arc', 'dn'];
  const list = (order, o = {}) => `<div class="x-list" role="listbox" aria-label="Room tabs, reorderable with Alt and arrow keys">${order.map((k, i) => row(k, { sel: k === 'tsx', cls: (k === 'tsx' ? 'kf' : '') + (o.lift && k === 'tsx' ? ' lift' : ''), a: `data-k="${k}"` })).join('')}</div>`;
  const sr = t => `<div class="x-srb" role="status"><span class="x-vo">VoiceOver</span>${t}</div>`;
  const key = () => c.after(r => { const L = r.querySelector('.x-list'), b = r.querySelector('.x-srb'); if (!L) return; const f = L.querySelector('[data-k="tsx"]'); if (f) f.focus(); L.addEventListener('keydown', e => { const el = e.target.closest && e.target.closest('.x-row'); if (!el || !e.altKey) return; if (e.key === 'ArrowUp' && el.previousElementSibling) { e.preventDefault(); L.insertBefore(el, el.previousElementSibling); } else if (e.key === 'ArrowDown' && el.nextElementSibling) { e.preventDefault(); L.insertBefore(el.nextElementSibling, el); } else return; el.focus(); const n = [...L.children].indexOf(el) + 1; if (b) b.lastChild.textContent = ` “${T[el.getAttribute('data-k')].t}”, moved to position ${n} of 4`; }); });
  const S0 = (order, o, h, srt) => scene({ rb: { rows: list(order, o) + (srt ? sr(srt) : ''), others: false, hall: false, miniHtml: '', rcCls: 'x-off', newRow: false }, hint: h });
  return S(c, [
    () => S0(items, {}, hint(`Tab (or an arrow) to a row: it takes a focus ring. Then ${kb('Alt')} ${kb('↑')} ${kb('↓')} moves it.`, 'Pick it up')),
    () => { key(); return S0(['tsx', 'pr', 'arc', 'dn'], { lift: 1 }, hint(`Try it: focus the lifted row and press ${kb('Alt')}+${kb('↑')} / ${kb('↓')}. The row moves one place per press.`, 'Hear it')); },
    () => S0(['tsx', 'pr', 'arc', 'dn'], { lift: 1 }, hint('Every move is announced through a live region, so a screen reader hears where the row went.', 'Press Esc'), ' “Sidebar.tsx”, moved to position 1 of 4'),
    () => scene({ rb: { rows: list(items) + sr(' Move cancelled. “Sidebar.tsx” is back at position 2 of 4'), others: false, hall: false, miniHtml: '', rcCls: 'x-off', newRow: false }, hint: `<div class="x-hint"><span class="x-hm">${kb('Esc')} cancels the move and puts the row back where it started.</span><button type="button" class="btn primary" data-flow-next>Finish</button></div>` })
  ]);
};

/* TAB-32 Tab handed between Browser views */
R['TAB-32'] = c => {
  const s = c.state;
  const two = (a, b, h, tg) => scene({ rb: { mpanes: [{ k: 'pr', w: 1 }, { k: 'pr', w: 1 }], keys: ['pr', 'tsx', 'arc'], panes: ['pr', 'pr'], rows: row('pr', { sel: 1, mark: mark(0, 2, 1) + mark(1, 2, 0) }) + row('arc'), others: false, hall: false, rcount: '2 panes' }, panes: [Object.assign({ k: 'pr', f: true }, a), Object.assign({ k: 'pr' }, b)], hint: h });
  const card = (t, btn) => `<div class="x-hold"><b>${t}</b><span class="m">Only one Browser view runs a page at a time.</span>${btn || ''}</div>`;
  return S(c, [
    () => two({}, {}, hint('The same tab is open in two Browser panes: one row, two pane marks.', 'See who holds it')),
    () => two({ ph: pill('Holding', 'ok') }, { dim: true, ph: pill('Snapshot') }, hint('One pane holds the live page; the other shows a still snapshot of it.', 'Look at the other pane')),
    () => two({ ph: pill('Holding', 'ok') }, { dim: true, over: card('Another Browser view holds it', `<button type="button" class="x-b acc" data-flow-next>Take it</button>`) }, hint('The second pane says so plainly and offers Take it.', null)),
    () => two({ ph: pill('Handing over…') }, { dim: true, over: card('Taking it…', `<i class="x-bar2"></i>`) }, hint('Take it moves the page, with its scroll, form text and playing media.', 'The page moves')),
    () => { wire(c, '.x-hold .x-b', () => { s.back = 1; }); return two({ dim: true, over: card('Another Browser view holds it', `<button type="button" class="x-b acc" data-flow-next>Take it back</button>`) }, { f: true, ph: pill('Holding', 'ok'), cls: 'new' }, hint('The page is live on the right and the left pane now offers it back.', 'Finish', N)); }
  ]);
};

/* TAB-33 Earlier today and history */
R['TAB-33'] = c => {
  const s = c.state; if (s.q == null) s.q = 'bulk';
  const cx = [['Bulk indexing tips', 'closed 11:02 AM', '#3aa08b', 'E'], ['ES bulk API errors', 'closed 10:31 AM', '#3aa08b', 'E']];
  const H = (o, h) => scene({ side: lensSide('day', o.side), body: o.body, hint: h, toast: o.toast });
  const hrow = (t, m, cc, l, cls) => row({ t, l, c: cc, s: null }, { meta: m, cls: cls || 'closed', post: pill('closed') });
  const expanded = (extra, q) => {
    const all = [['11:25 AM', 'es'], ['10:50 AM', 'rb'], ['10:12 AM', 'ad']];
    const filt = k => !q || T[k].t.toLowerCase().includes(q.toLowerCase());
    const cxs = cx.filter(x => !q || x[0].toLowerCase().includes(q.toLowerCase()));
    return `<button type="button" class="x-fold" aria-expanded="true">${ic('chev', 12)}<span class="t">Earlier today · history</span><span class="m">${q ? 'search' : 'fold'}</span></button><div class="x-hist">${all.filter(a => filt(a[1])).map(a => row(a[1], { x: 0 })).join('')}${cxs.map(x => hrow(x[0], x[1], x[2], x[3], extra)).join('')}${q && !all.some(a => filt(a[1])) && !cxs.length ? '<div class="empty">Nothing in history matches.</div>' : ''}</div>`;
  };
  return S(c, [
    () => H({ body: thread({ fold: 'none' }).replace(/<section class="x-bd old[\s\S]*$/, '</div>') + `<div class="x-callout">Scroll past Now, down the spine, into the morning.</div>` }, hint('Scroll down past the Now marker: the morning is below.', 'Keep scrolling', N, BUILT)),
    () => H({ body: thread({ fold: 'folded', foldA: N }), toast: '' }, hint('Earlier hours fold into one row: “Earlier today”.', null, N, BUILT)),
    () => H({ body: thread({ fold: 'open', foldA: GO(1) }) }, hint('Expanded in place: stacks and the pages in them, newest first.', 'Reopen from history', N, BUILT)),
    () => H({ body: `<div class="x-th"><button type="button" class="x-fold" aria-expanded="true">${ic('chev', 12)}<span class="t">Earlier today · history</span></button></div><div class="x-hist">${row('es', {})}${hrow(cx[0][0], cx[0][1], cx[0][2], cx[0][3], 'closed hot').replace('class="x-row', 'data-flow-next class="x-row')}${hrow(cx[1][0], cx[1][1], cx[1][2], cx[1][3])}</div>` }, hint('Closed tabs live in history too. Click one to reopen it where it was.', null, N, BUILT)),
    () => { c.after(r => { const i = r.querySelector('.x-fi'), b = r.querySelector('.x-body'); if (i && b) i.addEventListener('input', () => { s.q = i.value; b.innerHTML = expanded('', s.q); }); }); return scene({ side: lensSide('day', { searchHtml: `<label class="x-search focus">${ic('search', 13)}<input class="x-fi" aria-label="Search history" value="${E(s.q)}" data-flow-enter></label>` }), body: expanded('', s.q), toast: toast('Reopened “Bulk indexing tips” in the left pane'), panes: [{ k: 'es', t: 'Bulk indexing tips', f: true, cls: 'new' }, { k: 'tsx' }], hint: hint('Search narrows open pages and history together as you type.', 'Finish', N, BUILT) }); }
  ]);
};

window.SIDEBAR_RENDERERS = R;
}
