/* Mini design hub: Start page flow renderers (ONB + ACC). Window.START_RENDERERS, window.START_UI. Fictional sample content. */
{
const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ENT[c]);
const reduced = () => !!(window.hub && window.hub.reduced);

// ---------- icons ----------
const IC = {
  check: '<polyline points="20 6 9 17 4 12"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  key: '<circle cx="8" cy="15" r="3.5"/><path d="M10.5 12.5 19 4M16 7l2.5 2.5"/>', user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
  org: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M9 8h2M13 8h2M9 12h2M13 12h2M10 21v-4h4v4"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>', plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6 6 18"/>',
  chev: '<polyline points="9 6 15 12 9 18"/>', shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>', laptop: '<rect x="5" y="5" width="14" height="10" rx="1.5"/><path d="M2 19h20"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>', search: '<circle cx="11" cy="11" r="6"/><path d="m20 20-4-4"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>', clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
  server: '<rect x="4" y="4" width="16" height="6" rx="2"/><rect x="4" y="14" width="16" height="6" rx="2"/><path d="M8 7h.01M8 17h.01"/>', file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>', cog: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  grid: '<rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/>',
  warn: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v5M12 18h.01"/>', box: '<path d="M3 8l9-5 9 5v9l-9 5-9-5z"/><path d="M3 8l9 5 9-5M12 13v9"/>', play: '<polygon points="7 4 20 12 7 20"/>'
};
const ic = (n, sz) => `<svg class="s-svg" width="${sz || 16}" height="${sz || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || ''}</svg>`;

// ---------- small parts ----------
const PAL = ['#4f7cff', '#2fae7a', '#e0873a', '#b360d6', '#d9556b', '#2e9cb5', '#7a7f8c', '#b08a1e'];
const tint = n => { let h = 7; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return PAL[h % PAL.length]; };
const tile = n => `<span class="s-ic" style="--c:${tint(n)}" aria-hidden="true">${esc(String(n).charAt(0))}</span>`;
const mos = seed => `<span class="s-mos" aria-hidden="true">${[1, 2, 3, 4].map(i => `<i style="--c:${tint(seed + i)}"></i>`).join('')}</span>`;
const btn = (label, attr, cls) => `<button type="button" class="btn ${cls || ''}" ${attr || ''}>${label}</button>`;
const nx = (label, cls) => btn(label, 'data-flow-next', cls === undefined ? 'primary' : cls);
const bk = label => btn(label || 'Back', 'data-flow-back', 'ghost');
const gt = (label, i, cls) => btn(label, `data-flow-go="${i}"`, cls || '');
const badge = (t, k) => `<span class="s-badge ${k || ''}">${esc(t)}</span>`;
const kbd = t => `<kbd class="kbd">${esc(t)}</kbd>`;
const hint = label => `<div class="s-hint">${nx(label + ' ' + ic('chev', 12), 'ghost')}</div>`;
const sx = (body, season, cls) => `<div class="sx ${cls || ''}" data-season="${season || 'personal'}">${body}</div>`;
const field = (label, o) => { o = o || {}; return `<label class="s-lab"><span>${label}</span><input class="s-in" type="${o.type || 'text'}" value="${esc(o.value || '')}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.bind ? `data-bind="${o.bind}"` : ''} ${o.enter ? 'data-flow-enter' : ''} ${o.ro ? 'readonly' : ''} ${o.attr || ''}></label>`; };
const prog = (n, total) => `<div class="s-prog" role="img" aria-label="Step ${n} of ${total}">${Array.from({ length: total }, (_, i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</div>`;
const toast = (t, i) => `<div class="s-toast" role="status">${ic(i || 'check', 14)}<span>${t}</span></div>`;
const bar = (pct, attr) => `<div class="s-bar" aria-hidden="true"><i style="width:${pct}%" ${attr || ''}></i></div>`;
const li = (icon, t, sub, right) => `<div class="s-li">${icon}<div class="s-lt"><b>${t}</b>${sub ? `<span class="s-fine">${sub}</span>` : ''}</div>${right ? `<div class="s-lr">${right}</div>` : ''}</div>`;
const pickCard = (key, val, icon, t, sub, on, extra) => `<div class="s-opt" role="radio" aria-checked="${on}" tabindex="0" data-pick="${key}:${val}" data-label="${esc(t)}" ${extra || ''}><span class="s-tile">${ic(icon, 18)}</span><div><b>${t}</b><span class="s-fine">${sub}</span></div></div>`;
const dlg = (title, sub, body, foot, o) => { o = o || {}; return `<div class="s-scrim"><div class="s-dlg" role="dialog" aria-modal="true" aria-label="${esc(o.label || title)}" style="${o.w ? `width:min(${o.w}px,100%)` : ''}"><div><h3 class="s-h sm">${title}</h3>${sub ? `<p class="s-p s-fine" style="margin-top:3px">${sub}</p>` : ''}</div>${body}<div class="s-foot">${foot}</div></div></div>`; };
const code = (t, copyLabel) => `<div class="s-code"><code>${esc(t)}</code>${copyLabel === null ? '' : `<button type="button" class="btn" data-swap="${esc(ic('check', 14) + ' Copied')}">${ic('copy', 14)} ${copyLabel || 'Copy'}</button>`}</div>`;

// ---------- sidebar ----------
const APPS = ['Dashboard', 'Browser', 'Agent', 'Notes', 'Editor', 'Terminal', 'Files', 'System Monitor', 'Recipes', 'Team Board', 'Vault', 'Builder'];
function side(o) {
  o = o || {};
  const rows = (o.apps || []).map(a => `<div class="s-row${o.lit === a ? ' lit' : ''}" ${o.lit === a ? 'aria-current="true"' : ''}>${tile(a)}<span class="s-t">${esc(a)}</span>${o.dot === a ? '<i class="s-dot" aria-label="needs attention"></i>' : ''}${o.req && o.req.includes(a) ? `<span class="s-req" title="Required by your organisation">${ic('lock', 11)}</span>` : ''}</div>`).join('');
  const pend = (o.pending || []).map(p => `<div class="s-row pend" data-st="${p.st}">${tile(p.n)}<span class="s-t">${esc(p.n)}</span>${p.st === 'installing' ? '<span class="s-spin sm" aria-label="installing"></span>' : `<span aria-label="queued">${ic('download', 12)}</span>`}</div>`).join('');
  return `<aside class="s-side${o.locked ? ' locked' : ''}" aria-label="Sidebar"><div class="s-ws">${mos(o.ws || 'Personal')}<b class="s-t" ${o.echo ? `data-echo="${o.echo}" data-ph="Personal"` : ''}>${esc(o.ws || 'Personal')}</b>${o.locked ? `<span class="s-lk" aria-label="Locked while you set up">${ic('lock', 12)}</span>` : (o.swap ? `<span class="s-lk">${ic('swap', 13)}</span>` : '')}</div>${rows}${pend}${o.extra || ''}</aside>`;
}

// ---------- generic wiring (picks, toggles, binds, swaps, installs) ----------
const TXT = { waiting: 'Waiting', installing: 'Installing', installed: 'Ready', review: 'Needs your review', skipped: 'Skipped', failed: 'Failed' };
function runInstall(root, o) {
  o = o || {};
  const rows = [...root.querySelectorAll('[data-irow]')];
  if (!rows.length) return;
  const set = (r, st) => { r.setAttribute('data-st', st); const b = r.querySelector('.s-st'); if (b) { b.className = 's-st ' + st; b.textContent = TXT[st]; } };
  const settle = () => { const n = rows.filter(r => { const s = r.getAttribute('data-st'); return s !== 'waiting' && s !== 'installing'; }).length; root.querySelectorAll('[data-icount]').forEach(c => { c.textContent = n + ' of ' + rows.length + ' apps'; }); root.querySelectorAll('[data-ibar]').forEach(b => { b.style.width = Math.round(n / rows.length * 100) + '%'; }); };
  const end = o.end || {};
  const finish = r => set(r, end[r.getAttribute('data-irow')] || 'installed');
  if (reduced() || o.instant) { rows.forEach(finish); settle(); if (o.done) o.done(); return; }
  let i = 0;
  const tick = () => {
    if (root.isConnected === false) return;
    const batch = rows.slice(i, i + 3);
    batch.forEach(r => set(r, 'installing')); settle();
    setTimeout(() => { if (root.isConnected === false) return; batch.forEach(finish); i += 3; settle(); if (i < rows.length) setTimeout(tick, 160); else if (o.done) o.done(); }, 620);
  };
  tick();
}
function wire(root, s) {
  s.on = s.on || {};
  root.querySelectorAll('[data-pick]').forEach(b => {
    const [k, v] = b.getAttribute('data-pick').split(':');
    b.addEventListener('click', () => {
      s[k] = v;
      root.querySelectorAll('[data-pick]').forEach(x => { const [k2, v2] = x.getAttribute('data-pick').split(':'); if (k2 === k) x.setAttribute('aria-checked', String(v2 === v)); });
      root.querySelectorAll('[data-show]').forEach(x => { const [k2, v2] = x.getAttribute('data-show').split(':'); if (k2 === k) x.hidden = v2 !== v; });
      root.querySelectorAll('[data-echo-pick]').forEach(x => { if (x.getAttribute('data-echo-pick') === k) x.textContent = b.getAttribute('data-label') || v; });
    });
    b.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !/^(BUTTON|INPUT|A)$/.test(e.target.tagName) && !b.hasAttribute('data-flow-next')) { e.preventDefault(); b.click(); } });
  });
  root.querySelectorAll('[data-toggle]').forEach(b => {
    const k = b.getAttribute('data-toggle');
    const isBox = b.classList.contains('s-box');
    b.addEventListener('click', () => {
      if (isBox) { const on = !b.classList.contains('open'); b.classList.toggle('open', on); b.classList.toggle('sealed', !on); const t = b.querySelector('.s-bs'); if (t) t.textContent = on ? 'Bringing' : 'Sealed'; s.on[k] = on; return; }
      s.on[k] = !(k in s.on ? s.on[k] : b.getAttribute('aria-checked') === 'true');
      b.setAttribute('aria-checked', String(s.on[k]));
      const n = root.querySelectorAll('[data-toggle][aria-checked="true"]').length;
      root.querySelectorAll('[data-echo-count]').forEach(x => { x.textContent = n + ' selected'; });
    });
    b.addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !/^BUTTON$/.test(e.target.tagName)) { e.preventDefault(); b.click(); } });
  });
  root.querySelectorAll('[data-bind]').forEach(inp => {
    const k = inp.getAttribute('data-bind');
    if (s[k] != null) inp.value = s[k];
    const echo = () => root.querySelectorAll('[data-echo]').forEach(x => { if (x.getAttribute('data-echo') === k) x.textContent = inp.value.trim() || x.getAttribute('data-ph') || ''; });
    inp.addEventListener('input', () => { s[k] = inp.value; echo(); });
    echo();
  });
  root.querySelectorAll('[data-swap]').forEach(b => b.addEventListener('click', () => { b.innerHTML = b.getAttribute('data-swap'); b.classList.add('is-done'); s.copied = true; }));
  root.querySelectorAll('[data-reveal]').forEach(b => b.addEventListener('click', () => { const t = root.querySelector(b.getAttribute('data-reveal')); if (t) t.hidden = !t.hidden; b.setAttribute('aria-expanded', String(!!t && !t.hidden)); }));
  root.querySelectorAll('[data-ack]').forEach(c => c.addEventListener('change', () => root.querySelectorAll('[data-needs-ack]').forEach(x => { x.disabled = !c.checked; })));
}
// a flow is an array of per-step screens
const F = screens => ctx => {
  const fn = screens[ctx.index];
  if (!fn) return window.hub.flows.genericScreen(ctx);
  const html = fn(ctx);
  ctx.after(root => wire(root, ctx.state));
  return html;
};

const org = { name: 'Fieldwork Studio', host: 'portal.fieldwork.studio', who: 'Priya Raman', role: 'Member' };
const nm = s => (s.name && s.name.trim()) || 'Personal';

// ---------- shared screens: settings, browser chrome, palette, onboarding frames ----------
const SET_NAV = ['General', 'Appearance', 'Accounts', 'Workspaces', 'Models', 'Browser', 'Privacy and data'];
const settings = (active, body, o) => { o = o || {}; return sx(`<nav class="s-snav" aria-label="Settings sections">${SET_NAV.map(n => `<div class="s-sn${n === active ? ' on' : ''}" ${n === active ? 'aria-current="page"' : ''}>${esc(n)}</div>`).join('')}</nav><div class="sx-main top s-setmain"><h3 class="s-h sm">${o.title || esc(active)}</h3>${body}</div>${o.over || ''}`, o.season); };
const srow = (t, sub, ctl) => `<div class="s-srow"><div><b>${t}</b>${sub ? `<span class="s-fine">${sub}</span>` : ''}</div><div class="s-ctl">${ctl || ''}</div></div>`;
const PATH = { me: ['welcome', 'workspace', 'team', 'engine', 'apps', 'model'], org: ['welcome', 'workspace', 'team', 'account', 'managed', 'engine', 'apps', 'model'], portal: ['welcome', 'workspace', 'team', 'portal', 'account', 'managed', 'engine', 'apps', 'model'] };
const stepNo = (start, step) => { const f = PATH[start] || PATH.me; return step === 'done' ? f.length : f.indexOf(step) + 1; };
function onb(step, s, o) {
  o = o || {};
  const start = o.start || s.start || 'me', total = PATH[start].length, n = stepNo(start, step);
  return sx(`${o.side || ''}<div class="sx-main"><div class="s-frame">${prog(n, total)}<div><div class="s-eye">${o.eye || `Step ${n} of ${total}`}</div><h3 class="s-h">${o.title}</h3>${o.sub ? `<p class="s-p">${o.sub}</p>` : ''}</div>${o.body || ''}<div class="s-foot">${o.foot === undefined ? `${bk()}<span class="s-sp"></span>${nx('Continue')}` : o.foot}</div></div></div>${o.over || ''}`);
}
const lockedSide = (s, pending) => side({ ws: nm(s), echo: 'name', locked: true, apps: [], pending });

// welcome bento + in-place expansion
function welcome(s, o) {
  o = o || {};
  const sel = o.sel, cardAttr = o.pickAttr || '';
  const card = (v, icon, t, sub, lead) => `<div class="s-opt${lead ? ' lead' : ''}" role="radio" aria-checked="${sel === v}" tabindex="0" data-pick="start:${v}" data-label="${esc(t)}" ${cardAttr}><span class="s-tile">${ic(icon, 20)}</span><div><b>${t}</b><span class="s-fine">${sub}</span></div></div>`;
  let ex = '';
  if (o.open && sel === 'me') ex = `<div class="s-expand"><label class="s-lab"><span>Workspace name</span><input class="s-in" value="${esc(nm(s))}" data-bind="name" data-flow-enter ${o.focusName ? 'autofocus' : ''}></label><div class="s-row-b">${btn('Quick start ' + ic('chev', 12), o.quick || '', 'primary')}${btn('Customize setup…', o.custom || '', '')}</div><p class="s-fine">Quick start skips the questions: every built-in app, a model if Mini finds one on this computer, and your Dashboard.</p></div>`;
  else if (o.open && sel === 'org') ex = `<div class="s-expand"><label class="s-lab"><span>Invite link or work email</span><input class="s-in" placeholder="you@company.com or an invite link"></label><div class="s-row-b">${btn('Continue', o.cont || '', 'primary')}</div></div>`;
  else if (o.open && sel === 'portal') ex = `<div class="s-expand"><p class="s-p">Start a portal on this computer in one click, or point Mini at your own server.</p><div class="s-row-b">${btn('Continue', o.cont || '', 'primary')}</div></div>`;
  return sx(`<div class="sx-main"><div class="s-frame wide"><div><div class="s-eye">Welcome</div><h3 class="s-h">How do you want to use Mini?</h3></div><div class="s-bento ${o.leadGlow ? 'glow' : ''}" role="radiogroup" aria-label="How do you want to use Mini">${card('me', 'user', 'For me', 'Your own workspace on this Mac. Nothing leaves it.', true)}${card('org', 'org', 'Join my organisation', 'Use an invite, a link or your work email.')}${card('portal', 'server', 'Set up a team portal', 'Start one on this computer in one click, or on your own server.')}</div>${ex}${o.after || ''}</div></div>`);
}

// install rows
const irows = (states, only) => (only || APPS).map(a => { const st = (states && states[a]) || 'waiting'; return `<div class="s-irow" data-irow="${a}" data-st="${st}">${tile(a)}<span class="s-nm">${esc(a)}</span><span class="s-st ${st}">${TXT[st]}</span></div>`; }).join('');
const doneBody = (states, extra) => `<div class="s-list tight">${irows(states)}</div><div class="s-row-b"><span class="s-count" data-icount aria-live="polite">0 of 12 apps</span><span class="s-sp"></span>${extra || ''}</div>${bar(0, 'data-ibar')}`;
const keyPill = (attr) => `<button type="button" class="s-keypill" ${attr || ''}>${ic('key', 13)}<span>Save recovery key</span><em>recommended</em></button>`;

// step bodies
const teamBody = (s, attr) => `<div class="s-stack" role="radiogroup" aria-label="Your team">${pickCard('team', 'none', 'user', 'Not now', 'Just you for now. Connect a portal later in Settings.', (s.team || 'none') === 'none', attr || '')}${pickCard('team', 'join', 'org', 'Join an organisation', 'Sign in to a portal your team already runs.', s.team === 'join', attr || '')}${pickCard('team', 'portal', 'server', 'Start a portal', 'Run one here or on a server, then invite people.', s.team === 'portal', attr || '')}</div>`;
const ENG = [['builtin', 'globe', 'Built-in', 'Recommended. Starts instantly and needs no download.'], ['webkit', 'shield', 'WebKit', 'The system web engine. Light on battery.'], ['chromium', 'laptop', 'Chromium', 'Intended for developers. Downloads about 180 MB in the background.']];
const engineBody = (s, attr) => `<div class="s-stack" role="radiogroup" aria-label="Browser engine">${ENG.map(e => pickCard('engine', e[0], e[1], e[2] + (e[0] === 'builtin' ? ' ' + badge('Recommended', 'ok') : ''), e[3], (s.engine || 'builtin') === e[0], attr || '')).join('')}</div>`;
const appsBody = s => { const off = s.on || {}; return `<div class="s-apps" role="group" aria-label="Starter apps">${APPS.map(a => { const on = (a in off) ? off[a] : true; return `<div class="s-chk" role="checkbox" tabindex="0" aria-checked="${on}" data-toggle="${esc(a)}">${tile(a)}<span>${esc(a)}</span><i class="s-box-c">${ic('check', 12)}</i></div>`; }).join('')}</div><span class="s-count" data-echo-count aria-live="polite">${APPS.filter(a => !((s.on || {})[a] === false)).length} selected</span>`; };
const modelBody = (s, ctl) => `<div class="s-list"><div class="s-li">${tile('Ollama')}<div class="s-lt"><b>Ollama on this Mac</b><span class="s-fine">3 models: llama3.2, qwen2.5-coder, nomic-embed</span></div><div class="s-lr">${ctl && ctl.a ? ctl.a : btn('Connect', '', 'primary')}</div></div><div class="s-li">${tile('Anthropic')}<div class="s-lt"><b>Anthropic key in your environment</b><span class="s-fine">ANTHROPIC_API_KEY is set. Mini keeps it in Vault and never shows it.</span></div><div class="s-lr">${ctl && ctl.b ? ctl.b : btn('Connect', '', '')}</div></div></div><div class="s-row-b">${btn(ic('plus', 13) + ' Add a key', '', '')}</div>`;
const accountBody = s => `<div class="s-stack">${field('Portal address', { value: org.host, bind: 'host' })}${field('Email', { value: 'ana@fieldwork.studio', type: 'email' })}${field('Password', { value: 'correct horse', type: 'password' })}</div>`;
const managedItems = () => `<div class="s-li">${ic('lock', 16)}<div class="s-lt"><b>Required by ${org.name}</b><span class="s-fine">Agent, Team Board. They install now and cannot be removed.</span></div></div><div class="s-li">${ic('spark', 16)}<div class="s-lt"><b>Suggested</b><span class="s-fine">Notes, Terminal, Editor, Browser. You choose.</span></div></div><div class="s-li">${ic('shield', 16)}<div class="s-lt"><b>Organisation rules</b><span class="s-fine">The agent may not run shell commands outside org workspaces.</span></div></div>`;
const managedBody = () => `<div class="s-stack">${managedItems()}</div>`;
const portalBody = () => `<div class="s-stack"><div class="s-opt" role="button" tabindex="0"><span class="s-tile">${ic('laptop', 18)}</span><div><b>Start a portal on this Mac</b><span class="s-fine">Local only, 127.0.0.1:7420, with a sample board.</span></div></div><div class="s-opt" role="button" tabindex="0"><span class="s-tile">${ic('server', 18)}</span><div><b>Hosting on a remote server?</b><span class="s-fine">Copy one command, then enter its address.</span></div></div></div>`;
const STEPS = {
  workspace: s => ({ title: 'Name your workspace', sub: 'Your own space on this Mac. You can rename it later.', body: `<label class="s-lab"><span>Workspace name</span><input class="s-in" data-bind="name" value="${esc(nm(s))}" data-flow-enter></label>` }),
  team: s => ({ title: 'Is anyone joining you?', sub: 'You can skip this and connect later.', body: teamBody(s) }),
  engine: s => ({ title: 'How should Mini browse?', sub: 'You can change this later in Settings.', body: engineBody(s) }),
  apps: s => ({ title: 'Pick your starter apps', sub: 'Everything is ticked so Mini is complete on day one.', body: appsBody(s) }),
  model: s => ({ title: 'Connect a model for the agent', sub: 'Mini found these on this computer. Everything else works without one.', body: modelBody(s) }),
  account: s => ({ title: 'Sign in to your portal', sub: 'Use the address your admin gave you.', body: accountBody(s) }),
  managed: s => ({ title: `What ${org.name} sets`, sub: 'You see this before anything is installed.', body: managedBody() }),
  portal: s => ({ title: 'Set up a team portal', sub: 'Choose where to keep your team’s accounts, shared workspaces and app catalog.', body: portalBody() })
};
const step = (name, s, o) => { const d = STEPS[name](s); const side0 = o && o.noSide ? '' : lockedSide(s); return onb(name, s, Object.assign({ side: side0 }, d, o || {})); };
const doneScreen = (s, o) => onb('done', s, Object.assign({ side: lockedSide(s), title: 'Setting up your Mini', sub: 'Installing your starter pack.', body: doneBody(null, keyPill()), foot: `<span class="s-sp"></span>${nx('Open Dashboard')}` }, o || {}));
const dashPane = (s, o) => { o = o || {}; return `<div class="sx-main top"><div class="s-eye">Dashboard</div><h3 class="s-h sm">Good morning</h3><div class="s-grid2">${o.setup === false ? '' : setupCard(o.items, false, o.card)}<div class="s-card"><b>System Monitor</b><span class="s-fine">CPU 12% · Memory 8.1 of 16 GB</span>${bar(34)}</div><div class="s-card"><b>Team Board</b><span class="s-fine">My week · 2 doing · 3 to do</span></div></div></div>`; };
const SETUP = [['Save your recovery key', 'key'], ['Connect a model', 'spark'], ['Choose a browser engine', 'globe'], ['Invite your team', 'org'], ['Try the agent', 'play']];
const setupCard = (done, collapsed, o) => { done = done || []; o = o || {}; return `<div class="s-card setup"><div class="s-row-b"><b>Finish setting up</b><span class="s-sp"></span><span class="s-count">${done.length} of 5</span>${o.dismiss ? btn('Dismiss', 'data-flow-next', 'ghost') : ''}</div>${SETUP.map(([t, i], n) => collapsed && done.includes(n) ? '' : (() => { const tag = o.attr && n === 1 ? 'button type="button"' : 'div'; return `<${tag} class="s-srow s-chkrow ${done.includes(n) ? 'ok' : ''}" ${tag.length > 3 ? o.attr : ''} data-setup="${n}"><span>${done.includes(n) ? ic('check', 14) : ic(i, 14)} ${t}</span><span class="s-fine">${done.includes(n) ? 'Done' : 'Open'}</span></${tag.length > 3 ? 'button' : 'div'}>`; })()).join('')}${collapsed && done.length ? `<span class="s-fine">${done.length} finished, tucked away</span>` : ''}</div>`; };
const appPane = n => n === 'Editor' ? `<div class="sx-main top"><div class="s-eye">Editor</div><pre class="s-pre">fn main() {\n    println!("Hello, Mini");\n}</pre></div>` : n === 'Agent' ? `<div class="sx-main top"><div class="s-eye">Agent</div><div class="s-prompt">Summarise my open tabs</div><div class="s-prompt dim">Make a note from this page</div><div class="s-prompt dim">Plan my week on the board</div></div>` : `<div class="sx-main s-center"><div class="s-search">${ic('search', 15)}<span>Search or enter an address</span></div><div class="s-fine">Recent: Rust docs · Fieldwork handbook</div></div>`;

const R = {};
// ---------- ONB-01 .. ONB-22 ----------
const frc = (o) => { o = o || {}; return `<section class="s-frc" aria-labelledby="frh"><h3 class="s-h" id="frh">What would you like to start with?</h3><p class="s-p">You can open anything else from the sidebar or with ${kbd('⌘K')}.</p><div class="s-row-b">${['Browser', 'Editor', 'Agent'].map((n, i) => `<button type="button" class="s-frbtn${o.focus && i === 0 ? ' focus' : ''}" data-pick="first:${n}" ${o.attr || ''} aria-label="Start with ${n}">${n}</button>`).join('')}</div></section>`; };
R['ONB-01'] = F([
  c => sx(`<div class="sx-main s-center"><div class="s-logo">M</div><b>Mini</b><span class="s-fine">A fresh profile. Nothing installed yet.</span>${nx('Launch Mini')}</div>`),
  c => sx(`<div class="sx-main s-center">${frc()}</div>${hint('Look at the focus')}`),
  c => sx(`<div class="sx-main s-center">${frc({ focus: true })}<span class="s-fine">The first button has focus. ${kbd('Return')} opens it.</span></div>`) + hint('Pick one'),
  c => sx(`<div class="sx-main s-center">${frc({ focus: true, attr: 'data-flow-next' })}<span class="s-fine">Pick one. Anything else opens later from ⌘K.</span></div>`),
  c => { const n = c.state.first || 'Browser'; return sx(`${side({ ws: 'Personal', apps: ['Dashboard', n === 'Browser' ? 'Browser' : n], lit: n })}${appPane(n)}${toast(`Opened ${esc(n)}. The same path the sidebar uses.`)}`) + hint('Check the sidebar'); },
  c => sx(`${side({ ws: 'Personal', apps: ['Dashboard', c.state.first || 'Browser'], dot: 'Dashboard', extra: `<div class="s-minisetup"><b>Setup</b><span>1 of 5 · recovery key, model, engine, team, agent</span></div>` })}${appPane(c.state.first || 'Browser')}`)
]);
R['ONB-02'] = F([
  c => welcome(c.state, { pickAttr: '' }) + hint('Meet the lead card'),
  c => welcome(c.state, { leadGlow: true, sel: c.state.start || 'me', after: '<p class="s-fine">For me is the large lead card. Most people never need the other two.</p>' }) + hint('Pick a card'),
  c => welcome(c.state, { pickAttr: 'data-flow-next', after: '<p class="s-fine">Pick a card. Arrow keys move between them.</p>' }),
  c => welcome(c.state, { sel: c.state.start || 'me', open: true, quick: 'data-flow-next', custom: 'data-flow-next', cont: 'data-flow-next' }),
  c => { const st = c.state.start || 'me'; return onb('workspace', c.state, { start: st, side: lockedSide(c.state), title: 'Name your workspace', sub: 'The path you chose continues here.', body: `<label class="s-lab"><span>Workspace name</span><input class="s-in" value="Personal" data-bind="name"></label>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }); }
]);
R['ONB-03'] = F([
  c => welcome(c.state, { sel: 'me', open: true, quick: '', custom: '', cont: '' }) + hint('Look at the name'),
  c => welcome(c.state, { sel: 'me', open: true, focusName: true, after: '<p class="s-fine">Pre-filled with “Personal”. Change it or leave it.</p>' }) + hint('Press Quick start'),
  c => welcome(c.state, { sel: 'me', open: true, quick: 'data-flow-next', after: `<p class="s-fine">Press ${kbd('Return')} in the field to do the same.</p>` }),
  c => sx(`<div class="sx-main s-center"><div class="s-card wide" role="status" aria-live="polite"><div class="s-chkrow ok"><span>${ic('check', 14)} Workspace named “${esc(nm(c.state))}”</span></div><div class="s-chkrow ok"><span>${ic('check', 14)} Found Ollama on this Mac. Connected, 3 models</span></div><div class="s-chkrow"><span><i class="s-spin sm"></i> Getting the starter pack ready</span></div></div></div>`) + hint('Continue'),
  c => { c.after(r => runInstall(r, { done: () => {} })); return doneScreen(c.state, { title: 'Installing your starter pack', sub: 'Three apps at a time. You can start in the Dashboard as soon as the first ones are ready.', foot: `<span class="s-sp"></span>${nx('Open Dashboard')}` }); },
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard', dot: 'Dashboard' })}${dashPane(c.state, { items: [1] })}${toast('Quick start finished in 12 seconds. Your Dashboard is ready.')}`)
]);
R['ONB-04'] = F([
  c => welcome(c.state, { sel: 'me' }) + hint('Choose Customize'),
  c => welcome(c.state, { sel: 'me', open: true, quick: '', custom: 'data-flow-next' }),
  c => step('workspace', c.state, { start: 'me' }),
  c => step('team', c.state, { start: 'me' }),
  c => step('engine', c.state, { start: 'me' }),
  c => step('apps', c.state, { start: 'me' }),
  c => step('model', c.state, { start: 'me', foot: `${bk()}<span class="s-sp"></span>${nx('Skip', '')}${nx('Continue')}` }),
  c => { c.after(r => runInstall(r, {})); return doneScreen(c.state, { eye: 'Done · 6 clicks', title: 'You’re set', sub: 'This is the streamlined flow: six clicks from Welcome.' }); }
]);
R['ONB-05'] = F([
  c => step('workspace', c.state, { start: 'me' }),
  c => step('workspace', c.state, { start: 'me', sub: 'Type a name. The default is Personal.' }),
  c => step('workspace', c.state, { start: 'me', sub: 'The locked sidebar shows your name as you type.', body: `<label class="s-lab"><span>Workspace name</span><input class="s-in" data-bind="name" value="${esc(nm(c.state))}" data-flow-enter></label><span class="s-fine">${ic('eye', 12)} Type, and watch the sidebar header on the left change.</span>` }),
  c => step('workspace', c.state, { start: 'me', foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}`, sub: `“${esc(nm(c.state))}” will be your first workspace.` })
]);
R['ONB-06'] = F([
  c => step('team', c.state, { start: 'me', foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }),
  c => step('team', c.state, { start: 'me', body: teamBody(c.state, 'data-flow-next'), foot: `${bk()}<span class="s-sp"></span><span class="s-fine">Choose one</span>` }),
  c => { const t = c.state.team || 'none'; const st = t === 'join' ? 'org' : t === 'portal' ? 'portal' : 'me'; const flow = PATH[st].slice(2); return onb('team', c.state, { start: st, side: lockedSide(c.state), title: t === 'none' ? 'Straight to your engine' : t === 'join' ? 'Next: sign in, then see what the org sets' : 'Next: start a portal, create your account', sub: 'The rest of setup follows the path you chose.', body: `<ol class="s-path">${flow.map((n, i) => `<li class="${i === 0 ? 'now' : ''}">${esc({ team: 'Team', engine: 'Engine', apps: 'Apps', model: 'Model', account: 'Account', managed: 'Managed', portal: 'Portal' }[n])}</li>`).join('')}<li>Done</li></ol>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue', 'primary')}` }); }
]);
R['ONB-07'] = F([
  c => step('engine', c.state, { start: 'me' }),
  c => step('engine', c.state, { start: 'me', sub: 'Chromium is intended for developers. Most people keep Built-in.' }),
  c => step('engine', c.state, { start: 'me', body: engineBody(c.state, 'data-flow-next'), foot: `${bk()}<span class="s-sp"></span><span class="s-fine">Pick one</span>` }),
  c => { const e = ENG.find(x => x[0] === (c.state.engine || 'builtin')); return step('engine', c.state, { start: 'me', sub: `Saved: ${esc(e[2])}. You will only be asked once.`, over: toast('Saved once. Change it in Settings, Browser engine.') }); },
  c => { const ch = (c.state.engine || 'chromium') === 'chromium'; return step('apps', c.state, { start: 'me', over: `<div class="s-dl" role="status">${ch ? `<i class="s-spin sm"></i> Downloading Chromium 41% <span class="s-fine">in the background</span>${bar(41)}` : `${ic('check', 14)} ${esc(ENG.find(x => x[0] === (c.state.engine || 'builtin'))[2])} needs nothing to download`}</div>` }); }
]);
R['ONB-08'] = F([
  c => step('apps', c.state, { start: 'me' }),
  c => step('apps', c.state, { start: 'me', sub: 'All 12 are ticked by default.' }),
  c => step('apps', c.state, { start: 'me', sub: 'Tap an app to leave it out. You can add it later.' }),
  c => { c.after(r => runInstall(r, {})); return doneScreen(c.state, { title: 'Installing in batches of three', sub: 'Three at a time keeps your Mac responsive.', foot: `<span class="s-sp"></span>${nx('Continue')}` }); },
  c => doneScreen(c.state, { title: 'Where each app stands', sub: 'Most are ready. Two need a look and one was skipped.', body: `<div class="s-list tight">${irows({ Dashboard: 'installed', Browser: 'installed', Agent: 'installed', Notes: 'installed', Editor: 'installed', Terminal: 'review', Files: 'installed', 'System Monitor': 'installed', Recipes: 'skipped', 'Team Board': 'review', Vault: 'failed', Builder: 'waiting' })}</div><div class="s-row-b"><span class="s-count">8 ready · 2 need review · 1 skipped · 1 failed</span></div>`, foot: `<span class="s-sp"></span>${nx('Review the two apps')}` }),
  c => doneScreen(c.state, { title: 'Where each app stands', body: `<div class="s-list tight">${irows({ Terminal: 'review', 'Team Board': 'review' }, ['Terminal', 'Team Board'])}</div>`, foot: '', over: dlg('Review 2 apps together', 'One review instead of two. Nothing runs until you allow it.', `<div class="s-list tight">${li(tile('Terminal'), 'Terminal', 'Run commands in your workspace folder', badge('Asks'))}${li(tile('Team Board'), 'Team Board', 'Keep a local board, sync with a portal later', badge('Asks'))}</div>`, `${btn('Not now', 'data-flow-next', '')}<span class="s-sp"></span>${nx('Install and allow')}`) })
]);
R['ONB-09'] = F([
  c => step('model', c.state, { start: 'me', foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }),
  c => step('model', c.state, { start: 'me', sub: 'Found 1 local runtime and 1 key in the environment.' }),
  c => step('model', c.state, { start: 'me', body: modelBody(c.state, { a: btn('Connect', 'data-flow-next', 'primary'), b: btn('Connect', 'data-flow-next', '') }) + '<div class="s-row-b"><span class="s-fine">Or add a key by hand.</span></div>', foot: `${bk()}<span class="s-sp"></span>${nx('Skip', '')}` }),
  c => sx(`${side({ ws: nm(c.state), apps: ['Dashboard', 'Browser', 'Agent', 'Notes'], lit: 'Agent' })}<div class="sx-main top"><div class="s-eye">Agent · Ollama on this Mac</div><div class="s-prompt">Hello. What can you see?</div><div class="s-reply">${ic('spark', 14)} I can see your Dashboard and the Notes app. Want a summary of your week?</div></div>`)
]);
R['ONB-10'] = F([
  c => doneScreen(c.state, { title: 'Almost there', sub: 'Your starter pack is installing.', body: doneBody(null, keyPill()), foot: `<span class="s-sp"></span>${nx('Continue', '')}` }),
  c => { c.after(r => runInstall(r, {})); return doneScreen(c.state, { title: 'Installing your starter pack', sub: 'The count is live.', foot: `<span class="s-sp"></span>${nx('Continue', '')}` }); },
  c => doneScreen(c.state, { title: 'You’re set', sub: 'Two things wait for you, neither is urgent.', body: `<div class="s-stack">${li(ic('key', 16), 'Save your recovery key', 'Recommended. It is the only way back into sealed items.', keyPill())}${li(ic('check', 16), 'Finish setting up', 'Your Dashboard keeps a short checklist: model, engine, team, agent.')}</div>`, foot: `<span class="s-sp"></span>${nx('Open Dashboard')}` }),
  c => doneScreen(c.state, { title: 'Ready', body: `<div class="s-card wide">${ic('check', 16)} 12 apps ready · Dashboard is next</div>`, foot: `<span class="s-sp"></span>${nx('Open Dashboard')}` }),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 8), lit: 'Dashboard', dot: 'Dashboard' })}${dashPane(c.state, { items: [] })}`)
]);
R['ONB-11'] = F([
  c => sx(`${lockedSide(c.state)}<div class="sx-main s-center"><div class="s-card wide">${ic('lock', 16)} The sidebar is locked while you set up. It unlocks when you finish.</div></div>${hint('See what is coming')}`),
  c => sx(`${side({ ws: nm(c.state), echo: 'name', locked: true, pending: APPS.slice(0, 8).map((n, i) => ({ n, st: i < 3 ? 'installing' : 'queued' })) })}<div class="sx-main s-center"><div class="s-card wide"><b>${esc(nm(c.state))}</b><span class="s-fine">Each pending app has a download mark. They become real as installs finish.</span></div></div>${hint('Watch them turn real')}`),
  c => sx(`${side({ ws: nm(c.state), locked: true, apps: APPS.slice(0, 4), pending: APPS.slice(4, 8).map((n, i) => ({ n, st: i < 2 ? 'installing' : 'queued' })) })}<div class="sx-main s-center"><div class="s-card wide">${ic('check', 14)} 4 of 8 are real rows now</div></div>${hint('Finish')}`),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 8), lit: 'Dashboard' })}<div class="sx-main s-center"><div class="s-card wide ok">${ic('check', 14)} Sidebar unlocked. Everything is clickable.</div></div>`)
]);
R['ONB-12'] = F([
  c => sx(`<div class="s-menubar"><b></b><b>Mini</b><span>File</span><span>Edit</span><span>View</span></div><div class="s-menu"><div>About Mini</div><div>Settings…</div><div class="on">Quit Mini <span>${kbd('⌘Q')}</span></div></div><div class="sx-main s-center" style="padding-top:70px"><div class="s-card wide"><b>Step 4 of 6 · Starter apps</b><span class="s-fine">Nothing is installed yet, so quitting is safe.</span></div></div>${hint('Quit and wait')}`),
  c => sx(`<div class="sx-main s-center"><div class="s-dock" aria-hidden="true"><i></i><i></i><i class="m">M</i><i></i></div><span class="s-fine"><i class="s-spin sm"></i> Opening Mini…</span></div>${hint('Mini opens')}`),
  c => onb('apps', c.state, { start: 'me', side: lockedSide(c.state), eye: 'Welcome back · picking up where you left off', title: 'Pick your starter apps', sub: 'You were here when Mini quit. Your name and picks are kept.', body: appsBody(c.state) }),
  c => sx(`${lockedSide(c.state)}<div class="sx-main s-center"><div class="s-card wide"><b>Installed so far: none</b><span class="s-fine">Mini installs only when you press Done, so a quit leaves the profile untouched.</span></div></div>${hint('Carry on')}`),
  c => { c.after(r => runInstall(r, {})); return doneScreen(c.state, { title: 'Finishing setup', sub: 'Now the starter pack installs.' }); }
]);
R['ONB-13'] = F([
  c => doneScreen(c.state, { title: 'You’re set', sub: 'One recommendation left.', body: doneBody({}, keyPill('data-flow-next')), foot: '' }),
  c => doneScreen(c.state, { title: 'You’re set', foot: '', body: doneBody({}), over: dlg('Your recovery key', 'This is the only way back into sealed items if you forget your password. Mini cannot show it again.', `<div class="s-keybox" aria-label="Recovery key"><b>MINI</b> 7K2Q · H9TD · 4WXE · 2MRB · PF6A · 8CJN</div>`, `${btn('Not now', '', '')}<span class="s-sp"></span>${nx('I have it')}`, { w: 440 }) }),
  c => doneScreen(c.state, { title: 'You’re set', foot: '', body: doneBody({}), over: dlg('Your recovery key', 'Copy it or download a file. Store it somewhere that is not this Mac.', `<div class="s-keybox"><b>MINI</b> 7K2Q · H9TD · 4WXE · 2MRB · PF6A · 8CJN</div><div class="s-row-b">${btn(ic('copy', 14) + ' Copy', 'data-swap="' + esc(ic('check', 14) + ' Copied') + '"', '')}${btn(ic('download', 14) + ' Download', 'data-swap="' + esc(ic('check', 14) + ' Saved') + '"', '')}</div>`, `<span class="s-sp"></span>${nx('Continue')}`, { w: 440 }) }),
  c => doneScreen(c.state, { title: 'You’re set', foot: '', body: doneBody({}), over: dlg('Your recovery key', null, `<label class="s-chk plain"><input type="checkbox" data-ack> <span>I saved my recovery key somewhere safe</span></label>`, `${btn('Back', 'data-flow-back', 'ghost')}<span class="s-sp"></span><button type="button" class="btn primary" data-flow-next data-needs-ack disabled>Done</button>`, { w: 440 }) }),
  c => doneScreen(c.state, { title: 'You’re set', sub: 'The recovery key pill is gone. You can still find it in Settings, Privacy and data.', body: doneBody({}), foot: `<span class="s-sp"></span>${nx('Open Dashboard')}` })
]);
R['ONB-14'] = F([
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard' })}${dashPane(c.state, { items: [], card: { attr: 'data-flow-next' } })}`),
  c => settings('Models', `<div class="s-list">${li(tile('Ollama'), 'Ollama on this Mac', 'Detected · 3 models', btn('Connect', 'data-flow-next', 'primary'))}</div>`, { title: 'Models <span class="s-fine">· opened from the checklist</span>' }),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard' })}${dashPane(c.state, { items: [1] })}${toast('Model connected. The item ticked itself from host state.')}${hint('Keep going')}`),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard' })}<div class="sx-main top"><div class="s-eye">Dashboard</div><div class="s-grid2">${setupCard([0, 1, 2], true, { dismiss: true })}</div></div>`),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard' })}${dashPane(c.state, { setup: false })}${toast('Setup checklist hidden. Bring it back in Settings, General.')}`)
]);
R['ONB-15'] = F([
  c => settings('General', `${srow('Start page', 'Dashboard', btn('Change', '', ''))}${srow('Welcome tour', 'A short walk through the sidebar, palette and agent.', btn('Replay', 'data-flow-next', 'primary'))}${srow('Reduce motion', 'Follow the system', btn('System', '', ''))}`),
  c => settings('General', `${srow('Welcome tour', 'A short walk through the sidebar, palette and agent.', btn('Replay', '', 'primary'))}`, { over: toast('Starting the tour. Nothing will be reinstalled.', 'play') }) + hint('Start'),
  c => sx(`${side({ ws: nm(c.state), apps: APPS.slice(0, 6), lit: 'Dashboard' })}${dashPane(c.state, { setup: false })}<div class="s-coach" role="dialog" aria-label="Welcome tour"><span class="s-eye">Tour · 1 of 3</span><b>This is your sidebar</b><span class="s-fine">Apps live here. Nothing was reinstalled for this tour.</span><div class="s-row-b">${btn('Skip tour', 'data-flow-next', 'ghost')}<span class="s-sp"></span>${btn('Next', 'data-flow-next', 'primary')}</div></div>`)
]);
R['ONB-16'] = F([
  c => step('portal', c.state, { start: 'portal', body: portalBody() }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-stack"><button type="button" class="s-opt" data-flow-next><span class="s-tile">${ic('laptop', 18)}</span><div><b>Start a portal on this Mac</b><span class="s-fine">Local only. A sample board is seeded.</span></div></button><div class="s-opt"><span class="s-tile">${ic('server', 18)}</span><div><b>Hosting on a remote server?</b><span class="s-fine">Copy one command, then enter its address.</span></div></div></div>`, foot: `${bk()}` }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-card wide" role="status"><div class="s-chkrow ok"><span>${ic('check', 14)} Portal running on 127.0.0.1:7420</span></div><div class="s-chkrow ok"><span>${ic('check', 14)} Sample board seeded</span></div><div class="s-lab"><span>Your one-time setup code</span></div>${code('4F7K-92QD-MX3L')}</div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }),
  c => step('account', c.state, { start: 'portal', title: 'Create the first account', eye: 'Create account', sub: 'The setup code is filled in. The first account becomes the portal’s operator.', body: `<div class="s-stack">${field('Setup code', { value: '4F7K-92QD-MX3L', ro: true })}${field('Email', { value: 'ana@fieldwork.studio' })}${field('Password', { value: 'correct horse', type: 'password' })}</div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Create account')}` }),
  c => step('managed', c.state, { start: 'portal', title: 'Your organisation is ready', sub: 'Local portal · you are the operator.', body: `<div class="s-card wide ok">${ic('org', 18)} <div><b>Fieldwork Studio (local)</b><span class="s-fine">1 member · 1 workspace · Sample board</span></div></div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue', '')}` })
]);
R['ONB-17'] = F([
  c => step('portal', c.state, { start: 'portal' }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-stack"><div class="s-opt"><span class="s-tile">${ic('laptop', 18)}</span><div><b>Start a portal on this Mac</b></div></div><button type="button" class="s-opt" data-flow-next aria-expanded="true"><span class="s-tile">${ic('server', 18)}</span><div><b>Hosting on a remote server?</b><span class="s-fine">Open this to get the command.</span></div></button></div>`, foot: bk() }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-card wide"><div class="s-lab"><span>Run this on your server</span></div>${code('mini portal --listen 0.0.0.0:7420')}<span class="s-fine">It prints a one-time setup code. Already running it?</span><div class="s-row-b">${btn('My portal is running elsewhere', '', 'ghost')}</div></div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-card wide">${field('Portal address', { value: 'https://portal.fieldwork.studio', bind: 'host', enter: true })}<span class="s-fine">Mini will check the address before going on.</span></div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Check address')}` }),
  c => step('portal', c.state, { start: 'portal', body: `<div class="s-card wide ok" role="status">${ic('check', 16)} <div><b>Found a portal at ${esc((c.state.host || org.host).replace(/^https?:\/\//, ''))}</b><span class="s-fine">Version 1.4 · setup code expected next</span></div></div>`, foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` })
]);
const bmMgr = (over, rows) => sx(`${side({ ws: 'Personal', apps: ['Dashboard', 'Browser', 'Agent', 'Notes'], lit: 'Browser' })}<div class="sx-main top"><div class="s-row-b"><h3 class="s-h sm">Bookmarks</h3><span class="s-sp"></span>${over && over.imp ? over.imp : btn(ic('download', 14) + ' Import', '', '')}</div><div class="s-list tight">${rows || li(ic('folder', 16), 'Bookmarks bar', '6 items')}${li(ic('folder', 16), 'Reading list', '14 items')}</div></div>${over && over.pop || ''}${over && over.dlg || ''}${over && over.toast || ''}`);
R['ONB-18'] = F([
  c => bmMgr({ imp: btn(ic('download', 14) + ' Import', 'data-flow-next', 'primary') }),
  c => bmMgr({ pop: `<div class="s-pop" style="right:20px;top:92px"><button type="button" class="s-pi" data-flow-next>Import bookmarks from a file…</button><button type="button" class="s-pi dim">Import from another browser…</button></div>` }),
  c => bmMgr({ dlg: dlg('Choose a bookmarks file', 'Netscape HTML, exported from Safari, Chrome, Arc, Edge or Firefox.', `<div class="s-list tight"><button type="button" class="s-li s-btnrow" data-flow-next>${ic('file', 16)}<div class="s-lt"><b>bookmarks_12_03_26.html</b><span class="s-fine">Downloads · 412 KB</span></div></button><div class="s-li dim">${ic('file', 16)}<div class="s-lt"><b>notes-export.html</b><span class="s-fine">Downloads · not a bookmarks file</span></div></div></div>`, `${btn('Cancel', '', 'ghost')}`) }),
  c => bmMgr({ dlg: dlg('Preview', 'Nothing is imported yet.', `<div class="s-list tight"><div class="s-li"><input type="checkbox" checked aria-label="Bookmarks bar"> ${ic('folder', 16)}<div class="s-lt"><b>Bookmarks bar</b></div><div class="s-lr s-fine">121</div></div><div class="s-li"><input type="checkbox" checked aria-label="Recipes"> ${ic('folder', 16)}<div class="s-lt"><b>Recipes</b></div><div class="s-lr s-fine">44</div></div><div class="s-li"><input type="checkbox" checked aria-label="Reading list"> ${ic('folder', 16)}<div class="s-lt"><b>Reading list</b></div><div class="s-lr s-fine">38</div></div><div class="s-li"><input type="checkbox" aria-label="Old stuff"> ${ic('folder', 16)}<div class="s-lt"><b>Old stuff</b></div><div class="s-lr s-fine">209 · skipped</div></div></div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Import 203 bookmarks')}`) }),
  c => { c.after(r => { const b = r.querySelector('[data-ibar]'); if (b) { b.style.width = reduced() ? '100%' : '10%'; if (!reduced()) setTimeout(() => { if (r.isConnected !== false) b.style.width = '100%'; }, 60); } }); return bmMgr({ dlg: dlg('Importing…', '203 of 203', `${bar(100, 'data-ibar')}`, `<span class="s-sp"></span>${nx('Continue', '')}`) }); },
  c => bmMgr({ toast: toast('Imported 203 bookmarks into “Imported from Chrome”.') }, li(ic('folder', 16), 'Imported from Chrome', '203 items · 3 folders', badge('New', 'ok')) + li(ic('folder', 16), 'Bookmarks bar', '6 items'))
]);

// ---- Moving day in flows ----
const SRC = ['Chrome', 'Brave', 'Edge', 'Arc', 'Vivaldi', 'Firefox', 'Safari'];
const boxEl = (k, t, n, st, attr, lab) => { const lk = k === 'lock' || k === 'ck'; return `<button type="button" class="s-box ${lk ? 'lock' : ''} ${st}" ${attr || ''} aria-label="${esc(t)}, ${esc(n)}, ${esc(lab || st)}"><span class="s-tape"></span><span class="s-bl"><b>${t}</b><em>${n}</em></span>${lk ? ic('lock', 15) : ''}<span class="s-bs">${lab || (st === 'open' ? 'Bringing' : st === 'lock' ? 'Locked' : 'Sealed')}</span></button>`; };
const moveBase = (s, inner, o) => { o = o || {}; return sx(`<div class="sx-main top"><div class="s-row-b"><div><div class="s-eye">Moving in from ${esc(s.src || 'Chrome')}</div><h3 class="s-h sm">${o.title || 'Your things, in boxes'}</h3></div></div>${inner}${o.foot ? `<div class="s-foot">${o.foot}</div>` : ''}</div>${o.over || ''}`); };
R['ONB-19'] = F([
  c => sx(`<div class="sx-main s-center"><div class="s-card wide">${ic('box', 22)}<div><b>Moving in from another browser?</b><span class="s-fine">Mini only reads. Nothing in your old browser is changed or removed.</span></div></div><div class="s-row-b">${nx('Start moving in')}${btn('Not now', '', 'ghost')}<span class="s-fine">Also in Settings, Browser.</span></div></div>`),
  c => sx(`<div class="sx-main top"><h3 class="s-h sm">Where are you moving from?</h3><div class="s-srcgrid" role="radiogroup" aria-label="Browser">${SRC.map(n => `<button type="button" class="s-src" role="radio" aria-checked="${(c.state.src || 'Chrome') === n}" data-pick="src:${n}" data-label="${n}" data-flow-next>${tile(n)}<b>${n}</b></button>`).join('')}</div></div>`),
  c => moveBase(c.state, `<div class="s-boxes">${boxEl('bm', 'Bookmarks', '412', 'open', 'data-toggle="bm"')}${boxEl('hist', 'History', '9,840', 'open', 'data-toggle="hist"')}${boxEl('tabs', 'Open tabs', '14', 'sealed', 'data-toggle="tabs"')}${boxEl('lock', 'Passwords', '186 logins', 'lock open', '', 'Unpacks on visit')}${boxEl('ck', 'Cookies', 'per site', 'lock', '', 'Stay behind')}</div><p class="s-fine">Bookmarks and history unpack at once. Passwords move as one sealed box: each login unpacks the first time you visit its site, and only on your yes. Cookies never move by default; a site can bring its own when you visit it.</p>`, { foot: `${bk()}<span class="s-sp"></span>${nx('Preview')}` }),
  c => moveBase(c.state, `<div class="s-banner">${ic('eye', 14)} Read-only preview. Nothing leaves ${esc(c.state.src || 'Chrome')}.</div><div class="s-list tight">${li(ic('folder', 16), 'Bookmarks', '412 in 14 folders', badge('Unpack now', 'ok'))}${li(ic('clock', 16), 'History', '9,840 visits · last 90 days', badge('Unpack now', 'ok'))}${li(ic('globe', 16), 'Open tabs', '14 in 2 windows', badge('Sealed'))}${li(ic('lock', 16), 'Passwords', '186 logins in one sealed box · Touch ID once · each unpacks on its first visit', badge('Sealed'))}${li(ic('lock', 16), 'Cookies', '3,204 from 61 sites · stay behind · per site on visit', badge('Per site'))}</div>`, { title: 'What would move', foot: `${bk()}<span class="s-sp"></span>${nx('Move in')}` }),
  c => { c.after(r => { const b = r.querySelector('[data-ibar]'); if (b) { b.style.width = reduced() ? '100%' : '8%'; if (!reduced()) setTimeout(() => { if (r.isConnected !== false) b.style.width = '100%'; }, 60); } }); return moveBase(c.state, `<div class="s-card wide" role="status"><b>Unpacking bookmarks and history…</b><div class="s-boxes sm">${boxEl('bm', 'Bookmarks', '412', 'open', '', 'Unpacked')}${boxEl('hist', 'History', '9,840', 'open', '', 'Unpacked')}</div>${bar(100, 'data-ibar')}</div><div class="s-card wide">${ic('lock', 18)}<div><b>Seal the password box</b><span class="s-fine">Touch ID once, so Mini can read ${esc(c.state.src || 'Chrome')}’s logins and seal them in Vault. You won’t be asked again for this box. Windows Hello on Windows, the keyring password on Linux.</span></div></div>`, { title: 'Moving in', foot: `<span class="s-sp"></span>${nx('Seal with Touch ID')}` }); },
  c => moveBase(c.state, `<div class="s-list tight">${li(ic('check', 16), 'Unpacked', '412 bookmarks · 9,840 history visits', badge('Done', 'ok'))}${li(ic('lock', 16), 'Sealed in Vault', '186 logins. Each unpacks the first time you visit its site; logins for sites you never revisit stay in the box.', badge('Unpack on visit'))}${li(ic('lock', 16), 'Stayed behind', 'Cookies: bring a site’s cookies when you visit it. Open tabs (14): move any time.', badge('Per site'))}${li(ic('warn', 16), 'Can’t come', '9 extensions. Paste one’s store link and Mini says what it did and offers the built-in that does the job.', badge('Not supported', 'warn'))}</div>${toast('Done. ' + esc(c.state.src || 'Chrome') + ' was not changed.')}`, { title: 'Moved in' })
]);
const vaultPane = (inner, over) => sx(`${side({ ws: 'Personal', apps: ['Dashboard', 'Browser', 'Notes', 'Vault'], lit: 'Vault' })}<div class="sx-main top">${inner}</div>${over || ''}`);
const pwRows = (dup) => [['github.com', 'ana@fieldwork.studio', 0], ['figma.com', 'ana@fieldwork.studio', 0], ['bank.example', 'ana.ruiz', 1], ['pico.example', 'ana', 0]].map(r => `<div class="s-li">${ic('key', 15)}<div class="s-lt"><b>${r[0]}</b><span class="s-fine">${r[1]}</span></div><div class="s-lr">${r[2] && dup ? badge('Duplicate', 'warn') : badge('New', 'ok')}</div></div>`).join('');
const sealedBox = (n, un) => `<div class="s-list tight"><div class="s-li">${ic('lock', 16)}<div class="s-lt"><b>Sealed box · from Chrome Passwords.csv</b><span class="s-fine">${n} logins. Each unpacks the first time you visit its site; the box asks after 30 days whether to shred the rest.</span></div><div class="s-lr">${badge(n + ' sealed')}</div></div>${Object.keys(un).map(h => `<div class="s-li">${ic('key', 15)}<div class="s-lt"><b>${esc(h)}</b><span class="s-fine">ana@fieldwork.studio · unpacked on first visit</span></div><div class="s-lr">${badge('Unpacked', 'ok')}</div></div>`).join('')}</div>`;
R['ONB-20'] = F([
  c => vaultPane(`<div class="s-row-b"><h3 class="s-h sm">Vault</h3><span class="s-sp"></span>${btn(ic('download', 14) + ' Import', 'data-flow-next', 'primary')}</div><div class="s-card wide">${ic('lock', 18)}<div><b>Nothing here yet</b><span class="s-fine">Vault keeps logins and API keys sealed on this Mac. Imported logins arrive as a sealed box and unpack one site at a time, the first time you visit it.</span></div></div>`),
  c => vaultPane(`<h3 class="s-h sm">Vault</h3>`, `<div class="s-pop" style="left:210px;top:56px"><button type="button" class="s-pi" data-flow-next>Import passwords…</button><button type="button" class="s-pi dim">Add an API key</button></div>`),
  c => vaultPane(`<h3 class="s-h sm">Vault</h3>`, dlg('Import passwords', 'Choose the file you exported. Mini reads it once, here, on this Mac.', `<div class="s-list tight"><button type="button" class="s-li s-btnrow" data-flow-next>${ic('file', 16)}<div class="s-lt"><b>Chrome Passwords.csv</b><span class="s-fine">CSV · 186 rows</span></div></button><div class="s-li dim">${ic('file', 16)}<div class="s-lt"><b>1Password export (.1pux)</b><span class="s-fine">Bitwarden JSON also works</span></div></div></div>`, btn('Cancel', '', 'ghost'))),
  c => vaultPane(`<h3 class="s-h sm">Vault</h3>`, dlg('Preview 186 logins', '12 already exist in Vault. Nothing is unpacked now: the rest go into one sealed box.', `<div class="s-list tight">${pwRows(true)}</div><div class="s-row-b"><span class="s-fine">Duplicates:</span><span class="seg"><button type="button" aria-pressed="true">Skip</button><button type="button" aria-pressed="false">Keep both</button><button type="button" aria-pressed="false">Replace</button></span></div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Seal 174 in a box')}`, { w: 500 })),
  c => { c.after(r => { const b = r.querySelector('[data-ibar]'); if (b) { b.style.width = reduced() ? '100%' : '12%'; if (!reduced()) setTimeout(() => { if (r.isConnected !== false) b.style.width = '100%'; }, 60); } }); return vaultPane(`<h3 class="s-h sm">Vault</h3>${sealedBox(174, {})}`, dlg('Sealing 174 logins', 'Touch ID once for this box. Each login stays sealed until you visit its site.', bar(100, 'data-ibar'), `<span class="s-sp"></span>${nx('Continue', '')}`)); },
  c => {
    const s = c.state; s.un = s.un || {};
    c.after(r => { r.querySelectorAll('[data-v20]').forEach(b => b.addEventListener('click', () => { const a = b.getAttribute('data-v20'); if (a === 'shred') s.shred = 1; else if (a === 'keep') s.shred = 2; else if (a === 'visit') s.at = 'github.com'; else if (a === 'unpack') { s.un['github.com'] = 1; } else if (a === 'leave') s.left = 1; c.go(c.index); })); });
    const left = 174 - Object.keys(s.un).length;
    if (!s.shred) return vaultPane(`<h3 class="s-h sm">Vault</h3>${sealedBox(174, {})}${toast('174 logins sealed in Vault. 12 duplicates skipped.')}`, dlg('Delete the CSV?', 'Chrome Passwords.csv holds every password in plain text.', `<div class="s-banner warn">${ic('warn', 14)} Anyone who finds it can read it. Shredding overwrites it before deleting. Can’t be undone.</div>`, `${btn('Keep it', 'data-v20="keep"', 'ghost')}<span class="s-sp"></span>${btn('Shred file', 'data-v20="shred"', 'primary')}`));
    const bar2 = !s.at ? `<div class="s-row-b">${btn(ic('globe', 14) + ' Visit github.com', 'data-v20="visit"', 'primary')}<span class="s-fine">See a login unpack on its first visit.</span></div>`
      : s.un['github.com'] ? `<div class="s-banner" role="status">${ic('check', 14)} github.com: login unpacked from the box and filled. ${left} still sealed.</div>`
      : s.left ? `<div class="s-banner" role="status">github.com: left in the box. It won’t ask again on this site.</div>`
      : `<div class="s-banner" role="group" aria-label="First visit to github.com"><b>First visit to github.com since the import.</b><span class="s-fine">Your login (ana@fieldwork.studio) is in the sealed box.</span>${btn('Unpack this login', 'data-v20="unpack"', 'primary')}${btn('Leave it sealed', 'data-v20="leave"', '')}</div>`;
    return vaultPane(`<h3 class="s-h sm">Vault</h3>${s.shred === 1 ? `<div class="s-banner">${ic('check', 14)} Chrome Passwords.csv shredded.</div>` : `<div class="s-banner warn">${ic('warn', 14)} Chrome Passwords.csv is still in Downloads.</div>`}${sealedBox(left, s.un)}${bar2}`);
  }
]);
R['ONB-21'] = F([
  c => sx(`<div class="s-chrome"><div class="s-tabs"><div class="s-tab on">Rust docs</div></div><div class="s-addr"><span class="s-url">doc.rust-lang.org/book</span></div></div><div class="sx-main top"><h3 class="s-h sm">The Rust Programming Language</h3><p class="s-p">You browsed a page. This is the right moment to ask, not on first launch.</p></div>${hint('A moment later')}`, 'personal', 'col'),
  c => sx(`<div class="s-chrome"><div class="s-tabs"><div class="s-tab on">Rust docs</div></div><div class="s-addr"><span class="s-url">doc.rust-lang.org/book</span></div></div><div class="sx-main top"><h3 class="s-h sm">The Rust Programming Language</h3></div>${dlg('Make Mini your default browser?', 'Links from Mail, Slack and other apps will open in Mini. You can change this any time.', '', `${btn('Not now', '', 'ghost')}<span class="s-sp"></span>${nx('Open System Settings')}`)}`, 'personal', 'col'),
  c => sx(`<div class="sx-main s-center"><div class="s-sysset"><b>Desktop and Dock</b><div class="s-srow"><span>Default web browser</span><span class="s-fake">Mini ▾</span></div><span class="s-fine">Choose Mini in the list. Mini notices the change on its own.</span></div>${nx('Choose Mini')}</div>`),
  c => sx(`<div class="sx-main s-center"><div class="s-mail"><b>Priya Raman</b><span class="s-fine">Atlas plan for Friday</span><a class="s-lnk" href="#" onclick="return false">https://wiki.fieldwork.studio/atlas</a></div>${toast('Opened in Mini. Mini is your default browser.')}</div>`)
]);
// ---------- ONB-22: first-run hints. A real practice window, one-at-a-time hint queue, retire-on-use, reset in Settings ----------
try {
  const st = document.createElement('style'); st.setAttribute('data-onb22', '');
  st.textContent = `.o22{display:grid;gap:12px}.o22-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:14px;align-items:start}@media (max-width:1000px){.o22-grid{grid-template-columns:1fr}}
.o22 .sx{min-height:300px}.o22-main{padding:0!important;gap:0!important;justify-content:flex-start!important;position:relative}
.o22-tb{display:flex;align-items:center;gap:6px;padding:8px 10px;border-bottom:1px solid var(--hair);background:var(--surface-2);flex-wrap:wrap}
.o22-ib{display:inline-grid;place-items:center;width:30px;height:30px;border-radius:8px;border:1px solid transparent;background:transparent;color:var(--ink-2);cursor:pointer}.o22-ib:hover{background:var(--hair)}.o22-ib.on{background:var(--s-aw);color:var(--s-a)}
.o22-t{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);font:inherit;font-size:12.5px;color:var(--ink);cursor:grab;touch-action:none;user-select:none}.o22-t.drag{position:relative;z-index:6;box-shadow:0 8px 20px rgba(0,0,0,.25);cursor:grabbing}
.o22-sbtn,.o22-pbtn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);font:inherit;font-size:12.5px;color:var(--ink-2);cursor:pointer}.o22-pbtn{margin-left:auto;min-width:130px}
.ring{outline:2px solid var(--s-a);outline-offset:2px;animation:o22-p 1.8s ease-out infinite}@keyframes o22-p{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--s-a) 50%,transparent)}100%{box-shadow:0 0 0 9px transparent}}
.o22-panes{position:relative;flex:1;display:grid;grid-template-columns:1fr;gap:1px;background:var(--hair);min-height:190px}.o22-panes.two{grid-template-columns:1fr 1fr}
.o22-pane{background:var(--s-bg);padding:12px;display:grid;gap:7px;align-content:start}.o22-ln{display:block;height:6px;border-radius:3px;background:var(--hair-2)}
.o22-zone{position:absolute;top:6px;right:6px;bottom:6px;width:38%;display:grid;place-items:center;border-radius:10px;border:2px dashed var(--s-a);color:var(--s-a);background:var(--s-aw);font-weight:600;font-size:12.5px;opacity:.55;pointer-events:none}.o22-zone.lit{opacity:1;border-style:solid}.o22-zone[hidden]{display:none}
.o22-hint{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:8;display:flex;flex-wrap:wrap;align-items:center;gap:8px;max-width:calc(100% - 20px);padding:8px 10px 8px 12px;border-radius:12px;background:var(--surface);box-shadow:0 8px 24px rgba(0,0,0,.2),0 0 0 .5px var(--hair-2);font-size:12.5px}
.o22-keys{display:inline-flex;gap:3px}.o22-ov{position:absolute;inset:0;z-index:7;display:flex;justify-content:center;padding:44px 14px 0;background:rgba(10,10,14,.28)}
.o22-pal{width:min(380px,100%);height:max-content;padding:6px;border-radius:12px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2),0 20px 50px -12px rgba(0,0,0,.5);display:grid;gap:2px}
.o22-pin{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border-bottom:1px solid var(--hair);color:var(--muted)}.o22-pr{padding:6px 10px;border-radius:7px;font-size:13px}.o22-pr.on{background:var(--s-a);color:var(--on-accent)}
.o22-try{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.o22-try .btn{min-height:30px;padding:0 10px;font-size:12.5px}
.o22-live{min-height:1.4em;font-size:12.5px;color:var(--ink-2)}
.o22-st{width:100%;border-collapse:collapse;font-size:12.5px}.o22-st th,.o22-st td{padding:7px 8px;text-align:left;border-bottom:1px solid var(--hair);vertical-align:top}.o22-st th{font:600 10.5px var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}
.o22-rules{margin:0;padding-left:18px;display:grid;gap:5px;font-size:12.5px;color:var(--ink-2)}
.o22-an{display:grid;gap:5px;margin:0;padding:0;list-style:none;font-size:12.5px;color:var(--ink-2)}.o22-an li{display:flex;gap:8px;align-items:baseline}.o22-an b{flex:none;width:17px;height:17px;border-radius:50%;background:var(--wild);color:#fff;font:700 10px/17px var(--mono);text-align:center}
.o22-card{padding:12px;border-radius:12px;border:1px solid var(--hair);background:var(--surface);display:grid;gap:8px}`;
  document.head.appendChild(st);
} catch (e) { /* styles are optional */ }
const O22 = {
  sidebar: { n: 'Sidebar', t: 'Hide or show the sidebar any time', k: ['⌘', 'S'], when: 'The first time you open or close the sidebar with its button', gest: 'Press ⌘S' },
  split: { n: 'Split', t: 'Drag a tab to an edge to split the window', k: ['⌃', '⌘', '→'], when: 'The first time you split with the toolbar button', gest: 'Drag a tab to an edge, or ⌃⌘→' },
  palette: { n: 'Palette', t: 'Press ⌘K from anywhere to find or run anything', k: ['⌘', 'K'], when: 'The first time you open search from the toolbar', gest: 'Press ⌘K' }
};
const O22K = Object.keys(O22);
const o22Init = S => { if (!S.h22) S.h22 = { sidebar: { st: 'armed', shows: 0 }, split: { st: 'armed', shows: 0 }, palette: { st: 'armed', shows: 0 } }; if (!S.q22) S.q22 = []; if (!S.fade22) S.fade22 = {}; if (!S.hide22) S.hide22 = {}; return S.h22; };
const O22L = { armed: ['Waiting', ''], shown: ['Showing now', 'warn'], used: ['Retired: you used it', 'ok'], dismissed: ['Retired: dismissed', 'ok'], retired: ['Retired: shown 3 times', ''] };
const o22Chip = k => `<div class="o22-hint" role="status" aria-label="Tip: ${esc(O22[k].t)}">${ic('spark', 13)}<span>${esc(O22[k].t)}</span><span class="o22-keys">${O22[k].k.map(x => kbd(x)).join('')}</span>${btn('Got it', 'data-o22="gotit"', 'ghost')}</div>`;
function o22Win(S, o) {
  o = o || {};
  const H = S.h22, shown = o.preview ? (o.force || null) : (o.force || O22K.find(k => H[k].st === 'shown') || null), sideOn = S.o22side !== false, two = !!S.o22split, rg = k => shown === k ? ' ring' : '';
  const dis = o.preview ? ' disabled' : '';
  const ln = w => `<i class="o22-ln" style="width:${w}%"></i>`;
  const tb = `<div class="o22-tb"><button type="button" class="o22-ib${sideOn ? ' on' : ''}${rg('sidebar')}" data-o22="side" aria-pressed="${sideOn}" aria-label="Sidebar"${dis}>${ic('grid', 15)}</button><button type="button" class="o22-t${rg('split')}" data-o22tab aria-label="Rust docs tab (drag it to an edge to split)"${dis}>${ic('globe', 13)} Rust docs</button><button type="button" class="o22-sbtn" data-o22="split"${dis}>${ic('plus', 13)} ${two ? 'Close split' : 'Split right'}</button><button type="button" class="o22-pbtn${rg('palette')}" data-o22="pal"${dis}>${ic('search', 13)} Search</button></div>`;
  const panes = `<div class="o22-panes${two ? ' two' : ''}"><div class="o22-pane"><b>Rust docs</b>${ln(92)}${ln(78)}${ln(86)}${ln(54)}</div>${two ? `<div class="o22-pane"><b>Notes</b>${ln(80)}${ln(64)}${ln(90)}</div>` : ''}<div class="o22-zone" hidden>Drop to split</div></div>`;
  const pal = S.o22pal && !o.preview ? `<div class="o22-ov"><div class="o22-pal" role="dialog" aria-label="Search and commands"><div class="o22-pin">${ic('search', 14)}<span>Search or run a command</span></div><div class="o22-pr on">Open Notes</div><div class="o22-pr">Split right</div><div class="o22-pr">Ask the agent</div>${btn('Close (Esc)', 'data-o22="palclose"', 'ghost')}</div></div>` : '';
  const chip = shown ? o22Chip(shown) : '';
  return sx(`${sideOn ? side({ ws: 'Personal', apps: ['Dashboard', 'Browser', 'Agent', 'Notes'], lit: 'Browser' }) : ''}<div class="sx-main o22-main">${tb}${panes}${pal}${chip}</div>`);
}
const o22Table = S => `<table class="o22-st"><thead><tr><th scope="col">Tip</th><th scope="col">Fires</th><th scope="col">State</th></tr></thead><tbody>${O22K.map(k => { const h = S.h22[k], l = O22L[h.st]; return `<tr><td><b>${esc(O22[k].n)}</b></td><td>${esc(O22[k].when)}</td><td><span class="s-badge ${l[1]}">${esc(l[0])}</span></td></tr>`; }).join('')}</tbody></table>`;
const o22Try = () => `<div class="o22-try" role="group" aria-label="Gestures you can try"><span class="s-fine" style="display:inline">Try the gesture:</span>${btn('⌘S sidebar', 'data-o22="try-sidebar"')}${btn('⌃⌘→ split', 'data-o22="try-split"')}${btn('⌘K palette', 'data-o22="try-palette"')}</div>`;
function o22Body(S, mode) {
  const H = S.h22, waiting = S.q22.length, live = `<p class="o22-live" role="status" aria-live="polite">${esc(S.m22 || '')}</p>`;
  if (mode === 'preview') {
    const k = S.p22 || 'split', n = S.fade22[k] || 0, gone = S.hide22[k] || n >= 3;
    return `<div class="o22-grid"><div style="display:grid;gap:10px"><div class="seg" role="group" aria-label="Tip to preview">${O22K.map(x => `<button type="button" data-o22="pick:${x}" aria-pressed="${x === k}">${esc(O22[x].n)}</button>`).join('')}</div>${o22Win(S, { preview: 1, force: gone ? null : k })}<div class="s-row-b"><span class="s-badge ${n >= 3 ? '' : 'warn'}">Shown ${Math.max(n, 1)} of 3</span>${n >= 3 ? '<span class="s-fine" style="display:inline">Retired: it never returns.</span>' : '<span class="s-fine" style="display:inline">Ignored hints fade after 8 seconds and return on the next launch.</span>'}${btn('Let it fade', 'data-o22="fade"', 'ghost')}${S.hide22[k] ? btn('Replay hint', 'data-o22="replay"', 'ghost') : ''}</div></div>
      <div class="o22-card"><b>Anatomy of a hint</b><ol class="o22-an"><li><b>1</b><span>A spark icon: this is a tip, not an error</span></li><li><b>2</b><span>One line, at most 60 characters, in the imperative</span></li><li><b>3</b><span>The gesture as keycaps, so it can be learned in one glance</span></li><li><b>4</b><span>Got it ends the hint for good. The control it teaches pulses until then</span></li></ol><b>When it fires</b><ul class="o22-rules"><li>${esc(O22[k].when)}, never before</li><li>Not while a dialog, an approval or a recording is open</li><li>One at a time: a second tip waits in line</li><li>Never shown to someone who already used the gesture</li></ul></div></div>`;
  }
  const side2 = mode === 'play' ? `<div class="o22-card"><b>Tips</b>${o22Table(S)}<span class="s-fine">${waiting ? waiting + ' more tip' + (waiting > 1 ? 's' : '') + ' waiting behind the one on screen.' : 'Use a toolbar button the slow way and its tip appears once.'}</span></div>`
    : `<div style="display:grid;gap:10px"><div class="o22-card"><b>Tips</b>${o22Table(S)}</div><div class="o22-card"><b>Settings › General</b><div class="s-srow"><div><b>Show tips</b><span class="s-fine">Tips never repeat once you use the gesture or press Got it.</span></div><div class="s-ctl">${btn('Show tips again', 'data-o22="reset"')}</div></div></div></div>`;
  return `<div class="o22-grid"><div style="display:grid;gap:10px">${o22Win(S)}${o22Try()}${live}</div>${side2}</div>`;
}
function o22Mount(root, S, mode) {
  const box = root.querySelector('.o22'), H = S.h22;
  const cur = () => O22K.find(k => H[k].st === 'shown');
  const promote = () => { while (!cur() && S.q22.length) { const k = S.q22.shift(); if (H[k].st === 'armed') { H[k].st = 'shown'; H[k].shows++; } } };
  const slow = k => { if (H[k].st !== 'armed') return; if (cur()) { if (S.q22.indexOf(k) < 0) S.q22.push(k); S.m22 = 'A tip is already showing, so the ' + O22[k].n.toLowerCase() + ' tip waits in line.'; } else { H[k].st = 'shown'; H[k].shows++; S.m22 = 'First time: the ' + O22[k].n.toLowerCase() + ' tip appears, once.'; } };
  const used = k => { const was = H[k].st; if (was === 'shown') { H[k].st = 'used'; S.m22 = 'You did it, so the tip went away without a click.'; } else if (was === 'armed') { H[k].st = 'used'; S.q22 = S.q22.filter(x => x !== k); S.m22 = 'You already know this one, so its tip will never show.'; } else S.m22 = 'Done.'; promote(); };
  let focus = '';
  const paint = () => { box.innerHTML = o22Body(S, mode); if (focus) { const f = box.querySelector('[data-o22="' + focus + '"]'); if (f && f.focus) f.focus(); } };
  const toggleSide = () => { S.o22side = S.o22side === false; };
  const split = (via) => { S.o22split = !S.o22split; if (via === 'gesture') { if (S.o22split) used('split'); } else if (S.o22split) slow('split'); };
  const act = a => {
    focus = a;
    if (a === 'side') { toggleSide(); slow('sidebar'); }
    else if (a === 'try-sidebar') { toggleSide(); used('sidebar'); }
    else if (a === 'split') split('button');
    else if (a === 'try-split') { S.o22split = true; used('split'); }
    else if (a === 'pal') { S.o22pal = true; slow('palette'); }
    else if (a === 'try-palette') { S.o22pal = true; used('palette'); }
    else if (a === 'palclose') S.o22pal = false;
    else if (a === 'gotit') { if (mode === 'preview') S.hide22[S.p22 || 'split'] = true; else { const k = cur(); if (k) { H[k].st = 'dismissed'; S.m22 = 'Dismissed with Got it. It will not come back.'; promote(); } } }
    else if (a === 'reset') { O22K.forEach(k => { H[k].st = 'armed'; H[k].shows = 0; }); S.q22 = []; S.m22 = 'Tips reset. Each fires again on its next first use.'; }
    else if (a === 'fade') { const k = S.p22 || 'split'; S.fade22[k] = Math.min(3, (S.fade22[k] || 1) + 1); S.hide22[k] = false; }
    else if (a === 'replay') { S.hide22[S.p22 || 'split'] = false; }
    else if (a.indexOf('pick:') === 0) { S.p22 = a.slice(5); }
    paint();
  };
  box.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-o22]'); if (b) act(b.getAttribute('data-o22')); });
  box.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.o22pal) { e.preventDefault(); S.o22pal = false; focus = 'pal'; paint(); return; }
    if ((e.metaKey || e.ctrlKey) && /^[sk]$/i.test(e.key || '') && mode !== 'preview') { e.preventDefault(); act(e.key.toLowerCase() === 's' ? 'try-sidebar' : 'try-palette'); }
  });
  // a real drag: pointer events on the tab, edge zone lights near the right edge
  let d = null;
  box.addEventListener('pointerdown', e => { const t = e.target.closest && e.target.closest('[data-o22tab]'); if (!t || mode === 'preview') return; d = { x: e.clientX, y: e.clientY, moved: false, t }; try { t.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } });
  box.addEventListener('pointermove', e => {
    if (!d) return; const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    d.moved = true; d.t.classList.add('drag'); d.t.style.transform = 'translate(' + dx + 'px,' + dy + 'px)';
    const p = box.querySelector('.o22-panes'), z = box.querySelector('.o22-zone'); if (!p || !z || S.o22split) return;
    const r = p.getBoundingClientRect(), w = r.width || 1;
    z.hidden = false; z.classList.toggle('lit', (e.clientX - r.left) / w > .62);
    d.hit = (e.clientX - r.left) / w > .62;
  });
  const up = () => { if (!d) return; const o = d; d = null; if (!o.moved) return; if (o.hit && !S.o22split) { S.o22split = true; used('split'); S.m22 = S.m22 + ' (dropped on the right edge)'; focus = ''; } paint(); };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
}
R['ONB-22'] = c => {
  const S = c.state; o22Init(S);
  const i = c.index;
  if (i === 0) { c.after(root => o22Mount(root, S, 'play')); return `<div class="o22">${o22Body(S, 'play')}</div><div class="s-row-b" style="margin-top:10px">${nx('A hint on screen')}</div>`; }
  if (i === 1) { c.after(root => o22Mount(root, S, 'preview')); return `<div class="o22">${o22Body(S, 'preview')}</div><div class="s-row-b" style="margin-top:10px">${nx('Dismiss it')}</div>`; }
  if (!O22K.find(k => S.h22[k].st === 'shown')) { const k = O22K.find(x => S.h22[x].st === 'armed'); if (k) { S.h22[k].st = 'shown'; S.h22[k].shows++; } }
  c.after(root => o22Mount(root, S, 'dismiss'));
  return `<div class="o22">${o22Body(S, 'dismiss')}</div>`;
};

// ---------- ACC: shared pieces ----------
function doorSVG(open, small) {
  const w = small ? 90 : 220;
  return `<svg class="s-doorsvg${open ? ' open' : ''}" width="${w}" viewBox="0 0 220 250" role="img" aria-label="The entrance to ${esc(org.name)}, door ${open ? 'open' : 'closed'}"><rect class="d-wall" x="8" y="26" width="204" height="218" rx="8"/><rect class="d-win" x="26" y="48" width="38" height="44" rx="3"/><rect class="d-win" x="156" y="48" width="38" height="44" rx="3"/><rect class="d-win" x="26" y="112" width="38" height="44" rx="3"/><rect class="d-win" x="156" y="112" width="38" height="44" rx="3"/><rect class="d-plaque" x="62" y="12" width="96" height="26" rx="5"/><text class="d-ptext" x="110" y="29" text-anchor="middle">${esc(org.name)}</text><rect class="d-frame" x="76" y="104" width="68" height="140" rx="4"/>${open ? '<rect class="d-light" x="82" y="110" width="56" height="134"/><polygon class="d-leaf" points="82,110 106,120 106,244 82,244"/>' : '<rect class="d-leaf" x="82" y="110" width="56" height="134"/><circle class="d-knob" cx="130" cy="180" r="3.4"/>'}<rect class="d-step" x="68" y="244" width="84" height="6" rx="2"/></svg>`;
}
const DOOR_GROUPS = (role) => [
  ['manage', 'They can manage', 'accent', [['Which apps are required', 'Agent and Team Board install when you join and cannot be removed.'], ['Agent rules in org workspaces', 'For example, no shell commands outside the workspace.'], ['How you sign in', 'Single sign-on, and whether new computers need approval.'], ['Shared workspaces and projects', 'You get access to the ones you are added to.']]],
  ['see', 'They can see', '', [['Your work email and name', 'So colleagues can find and mention you.'], ['Activity in org workspaces', 'Boards, comments and agent runs inside shared projects.'], ['Which computers are signed in', 'A list of devices, not what is on them.']]],
  ['never', 'They can’t see', 'ok', [['Your Personal workspace', 'It stays on this Mac. The org never syncs it.'], ['Personal browsing, history and passwords', 'Personal and project profiles are separate stores.'], ['Notes and files outside org workspaces', 'Unless you move them in yourself.']]]
];
const doorPanel = (o) => { o = o || {}; const role = o.role || org.role; return `<div class="s-doorpanel"><div><div class="s-eye">Before you step in</div><h3 class="s-h sm">${esc(org.name)}</h3><p class="s-fine">Invited by <b>${esc(org.who)}</b>, Design lead · 2 days ago · you will join as <b>${esc(role)}</b></p></div>${DOOR_GROUPS(role).map(g => `<details class="s-dg ${g[2]}" ${o.open === g[0] || o.open === 'all' ? 'open' : ''}><summary><span>${g[1]}</span><span class="s-fine">${g[3].length}</span></summary><ul>${g[3].map(x => `<li><b>${x[0]}</b><span class="s-fine">${x[1]}</span></li>`).join('')}</ul></details>`).join('')}</div>`; };
const doorScene = (o) => { o = o || {}; return sx(`<div class="sx-main"><div class="s-doorrow"><div class="s-doorbox">${doorSVG(!!o.open)}<span class="s-fine">${esc(org.host)}</span></div>${o.right || doorPanel(o)}</div>${o.foot ? `<div class="s-foot">${o.foot}</div>` : ''}</div>${o.over || ''}`); };

const acctEmpty = o => { o = o || {}; return settings('Accounts', `${srow('Connect a portal', 'Sign in or join an organisation.', btn(ic('plus', 14) + ' Connect a portal', o.connect || '', 'primary'))}<div class="s-empty">${ic('org', 26)}<b>Just you, on this Mac</b><span class="s-fine">Connect a portal to join an organisation. You get its shared workspaces and apps, and it can manage settings like agent rules.</span>${o.extra || ''}</div>`, { title: 'Accounts and organisations', over: o.over }); };
const orgTree = () => `<div class="s-list tight">${li(ic('org', 16), esc(org.name), 'You are a member', badge('Org'))}${li(ic('folder', 15), 'Product', 'Workspace · 2 projects')}<div class="s-li indent">${ic('chev', 12)}<div class="s-lt"><b>Atlas</b><span class="s-fine">Project</span></div></div><div class="s-li indent">${ic('chev', 12)}<div class="s-lt"><b>Relay</b><span class="s-fine">Project</span></div></div>${li(ic('folder', 15), 'Design', 'Workspace · 1 project')}${li(ic('shield', 15), 'Org rules', '2 agent rules set by Fieldwork Studio', badge('Managed'))}</div>`;
const acctConnected = o => { o = o || {}; return settings('Accounts', `<div class="s-card wide"><div class="s-row-b"><div><b>Ana Ruiz</b><span class="s-fine">ana@fieldwork.studio · ${esc(org.host)}</span></div><span class="s-sp"></span>${o.op ? badge('Operator', 'ok') : ''}${badge('Connected', 'ok')}${btn('Leave…', o.leave || '', 'danger')}</div></div>${orgTree()}`, { title: 'Accounts and organisations', over: o.over }); };
const connectDlg = (n, o) => { o = o || {}; const mode = o.mode || 'Sign in'; return dlg('Connect a portal', 'A portal is where your organisation’s workspaces and apps live.', n === 1 ? `<div class="s-stack">${field('Portal address', { value: o.host || 'https://' + org.host, bind: 'host', enter: true })}</div>` : `<div class="s-stack"><span class="seg"><button type="button" aria-pressed="${mode === 'Sign in'}">Sign in</button><button type="button" aria-pressed="${mode !== 'Sign in'}">Create account</button><button type="button" aria-pressed="false">Organisation (SSO)</button></span>${o.codeField ? field('Setup code', { value: '4F7K-92QD-MX3L', ro: true }) : ''}${field('Email', { value: 'ana@fieldwork.studio', type: 'email' })}${field('Password', { value: 'correct horse', type: 'password' })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx(n === 1 ? 'Continue' : (mode === 'Sign in' ? 'Sign in' : 'Create account'))}`, { w: 480 }); };

// browser chrome and identity
const idChip = o => `<button type="button" class="s-idc" ${o.chip || ''} aria-haspopup="dialog" aria-label="Identity: ${esc(o.id || 'Personal')}"><i style="--c:${tint(o.id || 'Personal')}"></i>${esc(o.id || 'Personal')}</button>`;
const chrome = o => `<div class="s-chrome"><div class="s-tabs">${(o.tabs || [{ t: 'New tab', on: 1 }]).map(t => `<div class="s-tab${t.on ? ' on' : ''}">${esc(t.t)}</div>`).join('')}<button type="button" class="s-tabplus" ${o.plus || ''} aria-label="New tab">+</button></div><div class="s-addr">${idChip(o)}<span class="s-url ${o.url ? '' : 'dim'}">${esc(o.url || 'Search or enter an address')}</span></div></div>`;
const PROFS = [['Personal', 'Kept · your own sign-ins'], ['Atlas', 'Kept · Fieldwork Studio project'], ['Agent', 'Kept · the agent’s own browser'], ['Private', 'Forgotten when the tab closes']];
const idPanel = (sel, o) => { o = o || {}; return `<div class="s-pop wide" role="dialog" aria-label="Identity" style="left:12px;top:78px"><div class="s-eye">New tabs open in</div><div class="s-prof" role="listbox" aria-label="Profile for new tabs">${(o.profs || PROFS).map(p => `<button type="button" class="s-pi" role="option" aria-selected="${sel === p[0]}" data-pick="prof:${p[0]}" ${o.pickAttr || ''}><i style="--c:${tint(p[0])}"></i><span><b>${esc(p[0])}</b><em>${esc(p[1])}</em></span>${sel === p[0] ? ic('check', 14) : ''}</button>`).join('')}</div>${o.note === false ? '' : `<p class="s-fine">${o.note || `Site state for <b>${esc(sel)}</b> lives in its own store on this Mac. Changing this never moves open tabs.`}</p>`}<div class="s-pops">${btn(ic('plus', 13) + ' Add a profile for a project…', o.addAttr || '', 'ghost')}${btn(ic('trash', 13) + ' Clear this project profile…', o.clearAttr || '', 'ghost')}</div></div>`; };

// workspaces / palette / switcher
const CTX = { personal: { ws: 'Personal', season: 'personal', apps: ['Dashboard', 'Browser', 'Agent', 'Notes', 'Editor', 'Files'], mem: 'Trip notes · e-ink board', views: ['Reading list', 'Pico W wiring'] }, atlas: { ws: 'Atlas', season: 'work', apps: ['Dashboard', 'Team Board', 'Agent', 'Browser', 'Notes'], mem: 'Sprint 42 · invite flow', views: ['PR #482', 'Sprint board'] }, relay: { ws: 'Relay', season: 'work', apps: ['Dashboard', 'Team Board', 'Agent', 'Terminal'], mem: 'On-call notes', views: ['Runbook'] }, brand: { ws: 'Brand site', season: 'side', apps: ['Dashboard', 'Browser', 'Notes', 'Editor'], mem: 'Launch copy', views: ['Homepage draft'] } };
const ctxPane = k => { const c = CTX[k] || CTX.personal; return `<div class="sx-main top"><div class="s-eye">${esc(c.ws)}</div><h3 class="s-h sm">Open views</h3><div class="s-list tight">${c.views.map(v => li(ic('globe', 15), esc(v), '', '')).join('')}</div><div class="s-chip">${ic('spark', 12)} Agent remembers: ${esc(c.mem)}</div></div>`; };
const ctxSide = (k, o) => { const c = CTX[k] || CTX.personal; return side(Object.assign({ ws: c.ws, apps: c.apps, lit: 'Dashboard', swap: true, req: k === 'atlas' || k === 'relay' ? ['Agent', 'Team Board'] : [] }, o || {})); };
const switchPop = (sel, attr) => `<div class="s-pop wide" role="listbox" aria-label="Switch workspace" style="left:8px;top:48px"><button type="button" class="s-pi" role="option" aria-selected="${sel === 'personal'}" data-pick="ctx:personal" ${attr || ''}><i style="--c:${tint('Personal')}"></i><span><b>Personal</b><em>This Mac</em></span>${sel === 'personal' ? ic('check', 14) : ''}</button><div class="s-eye pad">Fieldwork Studio</div><button type="button" class="s-pi" role="option" aria-selected="${sel === 'atlas'}" data-pick="ctx:atlas" ${attr || ''}><i style="--c:${tint('Atlas')}"></i><span><b>Product › Atlas</b><em>Project</em></span>${sel === 'atlas' ? ic('check', 14) : ''}</button><button type="button" class="s-pi" role="option" aria-selected="${sel === 'relay'}" data-pick="ctx:relay" ${attr || ''}><i style="--c:${tint('Relay')}"></i><span><b>Product › Relay</b><em>Project</em></span>${sel === 'relay' ? ic('check', 14) : ''}</button><button type="button" class="s-pi" role="option" aria-selected="${sel === 'brand'}" data-pick="ctx:brand" ${attr || ''}><i style="--c:${tint('Brand site')}"></i><span><b>Design › Brand site</b><em>Project</em></span>${sel === 'brand' ? ic('check', 14) : ''}</button></div>`;
const palette = (q, rows, selIdx, attrAt) => `<div class="s-scrim top"><div class="s-pal" role="dialog" aria-label="Command palette"><div class="s-palin">${ic('search', 15)}<span>${q ? esc(q) : '<em>Type a command</em>'}</span></div>${rows.map((r, i) => `<button type="button" class="s-pr${i === selIdx ? ' on' : ''}" ${i === selIdx ? attrAt || '' : ''}><span>${r[0]}</span>${r[1] ? kbd(r[1]) : ''}</button>`).join('')}</div></div>`;
const wsScreen = (k, o) => { o = o || {}; const c = CTX[k] || CTX.personal; return sx(`${ctxSide(k, o.side)}${o.main || ctxPane(k)}${o.over || ''}`, c.season); };
const mapFrame = (k, label, views, sel, attr) => `<button type="button" class="s-mapf${sel === k ? ' on' : ''}" data-pick="map:${k}" ${attr || ''} aria-label="${esc(label)}, ${views.length} views"><b>${esc(label)}</b><span class="s-mapv">${views.map(v => `<i>${esc(v)}</i>`).join('')}</span></button>`;

// ---------- ACC flows ----------
R['ACC-01'] = F([
  c => acctEmpty({ connect: 'data-flow-next' }),
  c => acctEmpty({ over: connectDlg(1, c.state) }),
  c => acctEmpty({ over: connectDlg(2, c.state) }),
  c => acctEmpty({ over: dlg('Signed in', null, `<div class="s-card wide ok">${ic('check', 16)} <div><b>Welcome, Ana Ruiz</b><span class="s-fine">${esc((c.state.host || org.host).replace(/^https?:\/\//, ''))} · 1 organisation</span></div></div>`, `<span class="s-sp"></span>${nx('Done')}`, { w: 420 }) }),
  c => acctConnected({ over: toast('Signed in. Fieldwork Studio’s workspaces are in your sidebar.') })
]);
R['ACC-02'] = F([
  c => sx(`<div class="sx-main top"><div class="s-term" role="img" aria-label="Terminal output of mini portal"><div>$ mini portal --listen 127.0.0.1:7420</div><div class="g">Portal listening on 127.0.0.1:7420</div><div>First run. This one-time setup code creates the operator account:</div><div class="y">  Setup code  4F7K-92QD-MX3L</div><div class="g">Expires in 30 minutes. It works once.</div></div>${hint('Open Mini, Accounts')}</div>`),
  c => acctEmpty({ connect: 'data-flow-next' }),
  c => acctEmpty({ over: connectDlg(2, { mode: 'Create account', codeField: false }) }),
  c => acctEmpty({ over: connectDlg(2, { mode: 'Create account', codeField: true }) }),
  c => acctConnected({ op: true, over: toast('You are the first user, so you are this portal’s operator.') })
]);
R['ACC-03'] = F([
  c => sx(`<div class="sx-main s-center"><div class="s-mail"><div class="s-eye">Mail · Priya Raman</div><b>Join Fieldwork Studio on Mini</b><span class="s-fine">Priya invited you to Fieldwork Studio. The link opens Mini, not a web page.</span><button type="button" class="btn primary" data-flow-next>${ic('link', 14)} Open invite</button></div></div>`),
  c => doorScene({ open: 'all', foot: `<span class="s-fine">Nothing has changed yet. Read what they can see and manage.</span><span class="s-sp"></span>${nx('I’ve read this', '')}` }),
  c => doorScene({ open: 'manage', foot: `${btn('Not now', '', 'ghost')}<span class="s-sp"></span>${nx('Accept and step inside')}` }),
  c => doorScene({ open: true, right: `<div class="s-doorpanel"><div><div class="s-eye">You are at the door</div><h3 class="s-h sm">Set a password</h3></div><div class="s-stack"><span class="seg"><button type="button" aria-pressed="true">Create password</button><button type="button" aria-pressed="false">I already have an account</button></span>${field('Email', { value: 'ana@fieldwork.studio', type: 'email' })}${field('Password', { value: 'correct horse', type: 'password' })}</div></div>`, foot: `<span class="s-sp"></span>${nx('Join Fieldwork Studio')}` }),
  c => sx(`<div class="sx-main s-center"><div class="s-lobby">${doorSVG(true, true)}<div><div class="s-eye">You’re in</div><h3 class="s-h sm">Welcome to ${esc(org.name)}</h3><p class="s-fine">Joined as Member · invited by ${esc(org.who)}. Your Personal workspace is still only yours.</p></div></div>${nx('Set up the shared apps')}</div>`),
  c => { c.after(r => runInstall(r, {})); return sx(`${side({ ws: org.name, apps: ['Dashboard'], req: [], pending: [{ n: 'Agent', st: 'installing' }, { n: 'Team Board', st: 'queued' }] })}<div class="sx-main top"><div class="s-eye">Template apps · Fieldwork Studio</div><div class="s-list tight">${irows(null, ['Agent', 'Team Board'])}</div><span class="s-count" data-icount>0 of 2 apps</span>${bar(0, 'data-ibar')}</div>`, 'work'); }
]);
R['ACC-04'] = F([
  c => step('team', c.state, { start: 'org', foot: `${bk()}<span class="s-sp"></span>${nx('Continue')}` }),
  c => step('team', Object.assign(c.state, { team: 'join' }), { start: 'org', foot: `${bk()}<span class="s-sp"></span>${nx('Join')}` }),
  c => step('account', c.state, { start: 'org', foot: `${bk()}<span class="s-sp"></span>${nx('Sign in')}` }),
  c => step('managed', c.state, { start: 'org', title: `Before you step into ${org.name}`, body: `<div class="s-doorrow tight"><div class="s-doorbox">${doorSVG(false, true)}</div><div class="s-stack">${managedItems()}</div></div>` }),
  c => step('engine', c.state, { start: 'org' }),
  c => step('apps', c.state, { start: 'org' }),
  c => step('model', c.state, { start: 'org', foot: `${bk()}<span class="s-sp"></span>${nx('Skip', '')}${nx('Continue')}` }),
  c => { c.after(r => runInstall(r, {})); return doneScreen(c.state, { start: 'org', title: `Welcome to ${esc(org.name)}`, sub: 'Required apps first, then your starter pack.' }); }
]);
const ssoSteps = ['Open the identity provider', 'Return to Mini with a code', 'Exchange the code', 'Signed in'];
R['ACC-05'] = F([
  c => acctEmpty({ connect: 'data-flow-next' }),
  c => acctEmpty({ over: dlg('Connect a portal', null, `<div class="s-stack"><span class="seg"><button type="button" aria-pressed="false">Sign in</button><button type="button" aria-pressed="true">Organisation (SSO)</button></span>${field('Organisation', { value: 'fieldwork' })}<span class="s-fine">Your admin set up single sign-on. Mini opens your browser to finish.</span></div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Sign in with organisation')}`, { w: 460 }) }),
  c => sx(`<div class="s-ext"><div class="s-extbar"><span class="lights"><i></i><i></i><i></i></span><span class="s-url">login.fieldwork.studio/oidc/authorize</span></div><div class="s-extbody"><div class="s-card"><b>Fieldwork Studio</b><span class="s-fine">Sign in to continue to Mini</span>${field('Work email', { value: 'ana@fieldwork.studio' })}${btn('Continue', 'data-flow-next', 'primary')}</div></div></div>`, 'personal', 'col'),
  c => sx(`<div class="s-ext"><div class="s-extbar"><span class="lights"><i></i><i></i><i></i></span><span class="s-url">mini://auth/callback?code=…</span></div><div class="s-extbody"><div class="s-card wide">${ic('check', 16)} <div><b>You’re signed in</b><span class="s-fine">Returning to Mini. You can close this tab.</span></div></div>${nx('Back to Mini')}</div></div>`, 'personal', 'col'),
  c => acctEmpty({ over: dlg('Signing you in', null, `<div class="s-list tight">${li(ic('check', 15), 'Opened the identity provider', '', badge('Done', 'ok'))}${li(ic('check', 15), 'Got a code', '', badge('Done', 'ok'))}${li('<i class="s-spin sm"></i>', 'Exchanging the code with the portal', 'The code works once', '')}</div>`, `<span class="s-sp"></span>${nx('Continue', '')}`, { w: 420 }) }),
  c => acctConnected({ over: toast('Signed in with Fieldwork Studio single sign-on.') })
]);
R['ACC-06'] = F([
  c => sx(`${side({ ws: org.name, apps: ['Dashboard'] })}<div class="sx-main s-center"><div class="s-card wide ok">${ic('check', 16)} <div><b>You joined ${esc(org.name)}</b><span class="s-fine">The organisation’s template installs next.</span></div></div>${nx('See the template')}</div>`, 'work'),
  c => { c.after(r => runInstall(r, {})); return sx(`${side({ ws: org.name, apps: ['Dashboard'], pending: [{ n: 'Agent', st: 'installing' }, { n: 'Team Board', st: 'queued' }] })}<div class="sx-main top"><div class="s-eye">Required by ${esc(org.name)}</div><div class="s-list tight">${irows(null, ['Agent', 'Team Board'])}</div><span class="s-count" data-icount>0 of 2 apps</span>${bar(0, 'data-ibar')}<div class="s-row-b"><span class="s-fine">${ic('lock', 12)} Required apps cannot be removed while you are a member.</span><span class="s-sp"></span>${nx('Continue', '')}</div></div>`, 'work'); },
  c => sx(`${side({ ws: org.name, apps: ['Dashboard', 'Agent', 'Team Board'], req: ['Agent', 'Team Board'] })}<div class="sx-main top"><div class="s-eye">Suggested</div><h3 class="s-h sm">Four apps your team uses</h3><div class="s-apps">${['Notes', 'Terminal', 'Editor', 'Browser'].map(a => `<div class="s-chk" role="checkbox" tabindex="0" aria-checked="${a !== 'Terminal'}" data-toggle="sug-${a}">${tile(a)}<span>${a}</span><i class="s-box-c">${ic('check', 12)}</i></div>`).join('')}</div>${nx('Continue', '')}</div>`, 'work'),
  c => sx(`${side({ ws: org.name, apps: ['Dashboard', 'Agent', 'Team Board'], req: ['Agent', 'Team Board'] })}<div class="sx-main top"><div class="s-eye">Suggested</div><h3 class="s-h sm">Add 3 suggested apps?</h3><p class="s-p">You can skip all of them and add any app later from the sidebar.</p><div class="s-row-b">${btn('Skip suggestions', 'data-flow-next', '')}<span class="s-sp"></span>${btn('Add 3 apps', 'data-flow-next', 'primary')}</div></div>`, 'work'),
  c => sx(`${side({ ws: org.name, apps: ['Dashboard', 'Agent', 'Team Board', 'Notes', 'Editor', 'Browser'], req: ['Agent', 'Team Board'], lit: 'Team Board' })}<div class="sx-main s-center"><div class="s-card wide ok">${ic('check', 16)} <div><b>Your sidebar is updated</b><span class="s-fine">2 required and 3 suggested. Terminal was left out.</span></div></div></div>`, 'work')
]);
R['ACC-07'] = F([
  c => wsScreen('personal', { side: { swap: true } }) + hint('Open the switcher'),
  c => wsScreen('personal', { over: switchPop(c.state.ctx || 'personal') }) + hint('Pick one'),
  c => wsScreen('personal', { over: switchPop(c.state.ctx || 'atlas', 'data-flow-next') }),
  c => { const k = CTX[c.state.ctx] ? c.state.ctx : 'atlas'; const x = CTX[k]; return wsScreen(k, { over: toast(`Switched to ${esc(x.ws)}. Views, apps, sidebar and agent memory changed together.`) }); }
]);
R['ACC-08'] = F([
  c => settings('Workspaces', `${srow('Personal', '~/Mini/Personal · 12 apps', badge('Current', 'ok'))}${srow('Side projects', '~/Mini/Side projects · 6 apps', btn('Open', '', ''))}<div class="s-row-b">${btn(ic('plus', 14) + ' New workspace', 'data-flow-next', 'primary')}</div>`),
  c => settings('Workspaces', `${srow('Personal', '~/Mini/Personal', badge('Current', 'ok'))}`, { over: dlg('New workspace', 'A workspace keeps its own apps, views and agent memory.', `<div class="s-stack">${field('Name', { value: '', ph: 'Name your workspace', bind: 'wsname' })}${field('Folder', { value: '~/Mini/', ro: true })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Create')}`, { w: 440 }) }),
  c => settings('Workspaces', `${srow('Personal', '~/Mini/Personal', badge('Current', 'ok'))}`, { over: dlg('New workspace', null, `<div class="s-stack">${field('Name', { value: c.state.wsname || 'Recipes', bind: 'wsname' })}${field('Folder', { value: '~/Mini/' + (c.state.wsname || 'Recipes'), ro: true })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Create')}`, { w: 440 }) }),
  c => sx(`${side({ ws: c.state.wsname || 'Recipes', apps: ['Dashboard', 'Notes'], swap: true })}<div class="sx-main top"><div class="s-eye">Switcher</div><div class="s-list tight">${li(mos('Personal'), 'Personal', 'This Mac')}${li(mos(c.state.wsname || 'Recipes'), esc(c.state.wsname || 'Recipes'), '~/Mini/' + esc(c.state.wsname || 'Recipes'), badge('New', 'ok'))}</div></div>${toast('Workspace created. It is in the switcher.')}${hint('Manage it')}`),
  c => settings('Workspaces', `${srow('Personal', '~/Mini/Personal', badge('Current', 'ok'))}${srow(esc(c.state.wsname || 'Recipes'), 'Rename or remove', btn('Rename', '', '') + btn('Remove…', '', 'danger'))}`, { over: dlg('Remove “' + esc(c.state.wsname || 'Recipes') + '”?', 'Choose what happens to its files.', `<div class="s-stack" role="radiogroup" aria-label="What to do with the data">${pickCard('rm', 'keep', 'folder', 'Remove it, keep my files', 'The folder stays on disk. Only the workspace goes.', true)}${pickCard('rm', 'del', 'trash', 'Remove it and delete the files', 'Moves the folder to the Trash.', false)}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${btn('Remove workspace', '', 'danger')}`, { w: 440 }) })
]);
R['ACC-09'] = F([
  c => wsScreen('personal', { main: `<div class="sx-main s-center"><div class="s-card wide">${ic('grid', 18)}<div><b>Map</b><span class="s-fine">Every workspace, drawn as one frame.</span></div></div>${nx('Open Map')}</div>` }),
  c => sx(`<div class="sx-main top"><h3 class="s-h sm">Map</h3><div class="s-map" role="radiogroup" aria-label="Workspaces">${mapFrame('personal', 'Personal', ['Reading list', 'Pico W wiring', 'Notes'], c.state.map)}${mapFrame('atlas', 'Product › Atlas', ['PR #482', 'Sprint board', 'Agent'], c.state.map)}${mapFrame('brand', 'Design › Brand site', ['Homepage draft'], c.state.map)}</div>${hint('Click a frame')}</div>`),
  c => sx(`<div class="sx-main top"><h3 class="s-h sm">Map</h3><div class="s-map" role="radiogroup" aria-label="Workspaces">${mapFrame('personal', 'Personal', ['Reading list', 'Pico W wiring', 'Notes'], c.state.map)}${mapFrame('atlas', 'Product › Atlas', ['PR #482', 'Sprint board', 'Agent'], c.state.map || 'atlas', 'data-flow-next')}${mapFrame('brand', 'Design › Brand site', ['Homepage draft'], c.state.map)}</div></div>`),
  c => { const k = CTX[c.state.map] ? c.state.map : 'atlas'; return wsScreen(k, { over: toast(`Switched to ${esc(CTX[k].ws)} from the map.`) }); }
]);
R['ACC-10'] = F([
  c => wsScreen('personal', { over: '' }) + hint('Press the shortcut'),
  c => wsScreen('personal', { over: palette('next work', [['Next workspace', '⌃⌥→'], ['Previous workspace', '⌃⌥←'], ['New workspace…', '']], 0, 'data-flow-next') }),
  c => wsScreen('atlas', { over: '' }) + hint('Notice the toast'),
  c => wsScreen('atlas', { over: toast('Atlas · Next workspace. Press ⌃⌥← to go back.') })
]);
R['ACC-11'] = F([
  c => wsScreen('atlas', { over: '' }) + hint('Open the palette'),
  c => wsScreen('atlas', { over: palette('publish kit', [['Publish this workspace as a team kit…', ''], ['New workspace from a team kit…', ''], ['Save this workspace as a recipe', '']], 0, 'data-flow-next') }),
  c => wsScreen('atlas', { over: dlg('Publish as a team kit', 'Teammates can start a workspace from it.', `<div class="s-stack">${field('Kit name', { value: 'Atlas starter' })}${field('Version', { value: '1.0.0' })}<div class="s-two"><div class="s-card"><b>Carries</b><span class="s-fine">5 apps · layout · 2 recipes · agent rules</span></div><div class="s-card"><b class="neg">Never carries</b><span class="s-fine">files · notes · passwords · tokens · history · agent memory</span></div></div></div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Publish')}`, { w: 500 }) }),
  c => wsScreen('atlas', { over: toast('Published Atlas starter 1.0.0 to Fieldwork Studio.') })
]);
const kitCard = (n, v, d, attr) => `<button type="button" class="s-kit" ${attr || ''}><b>${n}</b><span class="s-fine">${d}</span>${badge(v)}</button>`;
R['ACC-12'] = F([
  c => wsScreen('personal', { over: '' }) + hint('Open the palette'),
  c => wsScreen('personal', { over: palette('new workspace kit', [['New workspace from a team kit…', ''], ['New workspace…', '']], 0, 'data-flow-next') }),
  c => wsScreen('personal', { over: dlg('Choose a team kit', 'From Fieldwork Studio', `<div class="s-stack">${kitCard('Atlas starter', '1.2', 'Team Board, Agent, Notes, Browser · sprint layout', 'data-flow-next')}${kitCard('Design review', '0.9', 'Browser, Notes · two panes', 'data-flow-next')}</div>`, btn('Cancel', '', 'ghost'), { w: 480 }) }),
  c => wsScreen('personal', { over: dlg('Atlas starter 1.2', 'Preview. Nothing is created yet.', `<div class="s-kitprev"><div class="s-kp-side">${['Team Board', 'Agent', 'Notes', 'Browser'].map(a => `<span>${tile(a)}${a}</span>`).join('')}</div><div class="s-kp-panes"><i>Team Board</i><i>Agent</i></div></div>`, `${btn('Back', 'data-flow-back', 'ghost')}<span class="s-sp"></span>${nx('Continue', '')}`, { w: 500 }) }),
  c => wsScreen('personal', { over: dlg('Create workspace', null, `<div class="s-stack">${field('Name', { value: 'Atlas' })}${field('Folder', { value: '~/Mini/Atlas', ro: true })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Create')}`, { w: 440 }) }),
  c => wsScreen('atlas', { over: toast('Workspace built from Atlas starter 1.2: 4 apps, 1 layout.') })
]);
R['ACC-13'] = F([
  c => wsScreen('atlas', { main: `<div class="sx-main top"><div class="s-eye">Atlas</div><div class="s-chip">${ic('box', 12)} From Atlas starter 1.2</div><div class="s-list tight">${li(ic('globe', 15), 'PR #482')}${li(ic('globe', 15), 'Sprint board')}</div></div>` }) + hint('Time passes'),
  c => wsScreen('atlas', { main: `<div class="sx-main top"><div class="s-eye">Atlas</div><div class="s-banner">${ic('spark', 14)} Atlas starter 1.3 is available. Your workspace is on 1.2.</div></div>` }) + hint('Open the update'),
  c => wsScreen('atlas', { main: `<div class="sx-main top"><div class="s-eye">Atlas</div><div class="s-banner">${ic('spark', 14)} Atlas starter 1.3 is available.${btn('Review the kit update…', 'data-flow-next', 'primary')}</div></div>` }),
  c => wsScreen('atlas', { over: dlg('Atlas starter 1.2 → 1.3', 'Your files and views are never touched.', `<div class="s-list tight">${li(badge('+', 'ok'), 'Recipes app added', 'Morning brief, Page to note')}${li(badge('~', 'warn'), 'Layout', 'Sprint board moves to the left pane')}${li(badge('−', 'bad'), 'Terminal removed', 'It is still installed, just not in the kit')}</div>`, `${btn('Skip this version', 'data-pick="kit:skip" data-flow-next', '')}<span class="s-sp"></span>${btn('Adopt 1.3', 'data-pick="kit:adopt" data-flow-next', 'primary')}`, { w: 500 }) }),
  c => wsScreen('atlas', { over: toast(c.state.kit === 'skip' ? 'Skipped 1.3. Mini will remind you with the next version.' : 'Adopted Atlas starter 1.3. Recipes added, layout updated.') })
]);
R['ACC-14'] = F([
  c => wsScreen('atlas', { over: '' }) + hint('Open the palette'),
  c => wsScreen('atlas', { over: palette('recipe', [['Save this workspace as a recipe', ''], ['Launch recipe…', ''], ['New workspace…', '']], 0, 'data-flow-next') }),
  c => wsScreen('atlas', { over: dlg('Save as a recipe', 'A recipe re-creates this layout and starts what it needs.', `<div class="s-stack">${field('Name', { value: 'Atlas morning', bind: 'rname', enter: true })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Save recipe')}`, { w: 440 }) }),
  c => wsScreen('personal', { over: palette('launch', [[`Launch recipe: ${esc(c.state.rname || 'Atlas morning')}`, ''], ['Launch recipe…', '']], 0, 'data-flow-next') }),
  c => wsScreen('personal', { over: dlg(`Launch “${esc(c.state.rname || 'Atlas morning')}”`, 'Fill in what this recipe asks for.', `<div class="s-stack">${field('Workspace name', { value: 'Atlas' })}${field('Address', { value: 'https://wiki.fieldwork.studio/atlas' })}${field('Command', { value: 'npm run dev' })}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Review')}`, { w: 460 }) }),
  c => wsScreen('personal', { over: dlg('What will happen', 'Read this before you launch.', `<div class="s-list tight">${li(ic('plus', 15), 'Create the workspace “Atlas”')}${li(ic('globe', 15), 'Open https://wiki.fieldwork.studio/atlas')}${li(ic('play', 15), 'Run “npm run dev” in the Terminal', 'In the workspace folder only', badge('Runs a command', 'warn'))}</div>`, `${btn('Back', 'data-flow-back', 'ghost')}<span class="s-sp"></span>${nx('Launch')}`, { w: 460 }) }),
  c => wsScreen('atlas', { over: toast('Launched. Atlas is ready, the dev server is starting.') })
]);
R['ACC-15'] = F([
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs', on: 1 }], url: 'doc.rust-lang.org/book', chip: 'data-flow-next' })}<div class="sx-main top"><div class="s-fine">Every tab sits in one identity, chosen when the tab opens. The chip says whose sign-ins these are.</div></div>`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs', on: 1 }], url: 'doc.rust-lang.org/book' })}<div class="sx-main top"></div>${idPanel('Personal')}${hint('Read the panel')}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs', on: 1 }], url: 'doc.rust-lang.org/book' })}<div class="sx-main top"></div>${idPanel('Personal', { note: 'Cookies, storage and sign-ins for <b>Personal</b> live in the personal store on this Mac. A project tab never sees them.' })}${hint('Choose a profile')}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Atlas', tabs: [{ t: 'Rust docs', on: 1 }], url: 'doc.rust-lang.org/book' })}<div class="sx-main top"></div>${idPanel(c.state.prof || 'Atlas', { pickAttr: '' })}${toast('New tabs open in ' + esc(c.state.prof || 'Atlas') + '. 1 open tab stays in Personal.')}`, 'personal', 'col')
]);
R['ACC-16'] = F([
  c => sx(`${chrome({ id: 'Personal', url: '' })}<div class="sx-main top"></div>${idPanel('Personal', { addAttr: 'data-flow-next' })}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Personal' })}<div class="sx-main top"></div>${idPanel('Personal', { addAttr: '' })}${dlg('Add a profile for a project', 'Pick a Portal project. Its sign-ins stay separate.', `<div class="s-stack">${pickCard('proj', 'Atlas', 'folder', 'Product › Atlas', 'Fieldwork Studio', true)}${pickCard('proj', 'Relay', 'folder', 'Product › Relay', 'Fieldwork Studio', false)}${pickCard('proj', 'Brand', 'folder', 'Design › Brand site', 'Fieldwork Studio', false)}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Choose project')}`, { w: 460 })}`, 'personal', 'col'),
  c => { const pj = c.state.proj || 'Atlas'; return sx(`${chrome({ id: pj })}<div class="sx-main top"></div>${dlg('Create the profile?', `“${esc(pj)}” gets its own cookies, storage and history.`, '', `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Create profile')}`, { w: 420 })}`, 'personal', 'col'); },
  c => { const pj = c.state.proj || 'Atlas'; return sx(`${chrome({ id: pj })}<div class="sx-main top"></div>${idPanel(pj)}${toast('Profile “' + esc(pj) + '” created. New tabs for it use it.')}${hint('Open a tab for it')}`, 'personal', 'col'); },
  c => { const pj = c.state.proj || 'Atlas'; return sx(`${chrome({ id: pj, tabs: [{ t: 'Atlas board', on: 1 }], url: 'wiki.fieldwork.studio/atlas' })}<div class="sx-main top"><div class="s-chip">${ic('shield', 12)} Signed in as Ana in the ${esc(pj)} profile only</div></div>`, 'personal', 'col'); }
]);
R['ACC-17'] = F([
  c => sx(`<div class="sx-main s-center"><div class="s-mail"><b>Priya Raman</b><span class="s-fine">The Relay runbook</span><button type="button" class="btn primary" data-flow-next>${ic('link', 14)} Open in Relay</button></div></div>`),
  c => sx(`${chrome({ id: 'Personal' })}<div class="sx-main top"></div>${dlg('This link belongs to “Relay”', 'There is no profile for Relay on this Mac. Mini will not open it in another profile.', `<div class="s-stack">${pickCard('dl', 'make', 'plus', 'Create a Relay profile', 'Recommended. Sign-ins stay inside Relay.', true)}${pickCard('dl', 'personal', 'user', 'Open as Personal', 'On purpose, this once.', false)}</div>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Continue')}`, { w: 460 })}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Relay' })}<div class="sx-main top"></div>${dlg('Creating “Relay”…', null, `<div class="s-list tight">${li(ic('check', 15), 'Profile store ready', '', badge('Done', 'ok'))}${li('<i class="s-spin sm"></i>', 'Opening the link in it', '', '')}</div>`, `<span class="s-sp"></span>${nx('Continue', '')}`, { w: 400 })}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Relay', tabs: [{ t: 'Relay runbook', on: 1 }], url: 'wiki.fieldwork.studio/relay/runbook' })}<div class="sx-main top"><div class="s-chip">${ic('shield', 12)} Opened in the Relay profile</div></div>`, 'personal', 'col')
]);
R['ACC-18'] = F([
  c => sx(`${chrome({ id: 'Atlas', tabs: [{ t: 'Atlas board', on: 1 }], url: 'wiki.fieldwork.studio/atlas' })}<div class="sx-main top"></div>${idPanel('Atlas', { clearAttr: 'data-flow-next' })}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Atlas' })}<div class="sx-main top"></div>${idPanel('Atlas', { clearAttr: '' })}${hint('Clear this profile')}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Atlas' })}<div class="sx-main top"></div>${dlg('Clear the “Atlas” profile?', 'Only this project profile. Personal is not touched.', `<div class="s-list tight">${['Cookies and sign-ins', 'Local storage', 'Saved site permissions', 'History visited in Atlas'].map(t => li(ic('trash', 14), t, '', badge('Goes', 'bad'))).join('')}</div><label class="s-chk plain"><input type="checkbox"> <span>Also remove the profile</span></label>`, `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Clear Atlas profile')}`, { w: 460 })}`, 'personal', 'col'),
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs', on: 1 }], url: 'doc.rust-lang.org/book' })}<div class="sx-main top"><div class="s-list tight">${li(ic('check', 15), 'Atlas profile cleared', '4 tabs closed · cookies, storage, permissions, history', badge('Done', 'ok'))}${li(ic('user', 15), 'Personal', 'Untouched', badge('Kept'))}${li(ic('globe', 15), 'Relay', 'Untouched', badge('Kept'))}</div></div>${toast('Only the Atlas profile was cleared.')}`, 'personal', 'col')
]);
R['ACC-19'] = F([
  c => acctConnected({ leave: '' }) + hint('Look at the signed-in row'),
  c => acctConnected({ leave: 'data-flow-next' }),
  c => acctConnected({ over: `<div class="s-pop" style="right:20px;top:104px"><button type="button" class="s-pi" data-flow-next>Sign out</button><button type="button" class="s-pi" data-flow-next>Disconnect this portal</button></div>` }),
  c => acctConnected({ over: dlg('Leave ' + esc(org.host) + '?', 'Its workspaces, organisation apps and org rules are removed from this Mac after you confirm. Your personal data and local workspaces stay.', '', `${btn('Cancel', '', 'ghost')}<span class="s-sp"></span>${nx('Sign out and leave', 'danger')}`, { w: 440 }) }),
  c => sx(`${side({ ws: 'Personal', apps: CTX.personal.apps, lit: 'Dashboard', swap: true })}<div class="sx-main top"><div class="s-eye">Switcher</div><div class="s-list tight">${li(mos('Personal'), 'Personal', 'This Mac', badge('Stays', 'ok'))}</div><p class="s-fine">The Fieldwork Studio contexts are gone from the switcher, the sidebar and the map.</p></div>${toast('Signed out. Organisation data was removed from this Mac.')}`)
]);
R['ACC-20'] = F([
  c => wsScreen('personal', { main: `<div class="sx-main s-center"><div class="s-card wide">${ic('user', 18)}<div><b>A fresh profile</b><span class="s-fine">No portal. The switcher shows one workspace and nothing else.</span></div></div>${nx('Open Settings, Accounts')}</div>` }),
  c => acctEmpty({ extra: hint('What stays local?') }),
  c => acctEmpty({ extra: `<div class="s-list tight">${['Notes and files', 'Vault, sealed on this Mac', 'Agent memory', 'Browsing and history'].map(t => li(ic('lock', 14), t, 'Stays on this Mac', badge('Local'))).join('')}</div>` }) + hint('Connect when ready'),
  c => acctEmpty({ connect: 'data-flow-next', extra: '<span class="s-fine">When you are ready: sign in, accept an invite, or start a portal.</span>' })
]);
R['ACC-21'] = F([
  c => sx(`<div class="sx-main s-center"><div class="s-card wide">${ic('laptop', 20)}<div><b>New computer · MacBook Air</b><span class="s-fine">Signing in to ${esc(org.name)} from a device the org has not seen.</span></div></div><div class="s-stack">${field('Email', { value: 'ana@fieldwork.studio' })}${field('Password', { value: 'correct horse', type: 'password' })}</div>${nx('Sign in')}</div>`),
  c => doorScene({ open: false, right: `<div class="s-doorpanel"><div><div class="s-eye">Waiting for approval</div><h3 class="s-h sm">Knocking on ${esc(org.name)}</h3><p class="s-p s-fine">${esc(org.name)} approves each new computer. Priya Raman (admin) has been asked. This can take a few minutes. You can keep using Personal meanwhile.</p></div><div class="s-chip"><i class="s-spin sm"></i> MacBook Air · asked 1 minute ago</div></div>`, foot: `<span class="s-sp"></span>${nx('Admin approves', '')}` }),
  c => sx(`<div class="s-ext"><div class="s-extbar"><span class="lights"><i></i><i></i><i></i></span><span class="s-url">portal.fieldwork.studio/admin/devices</span></div><div class="s-extbody"><div class="s-card wide"><b>Devices waiting</b>${li(ic('laptop', 16), 'MacBook Air · Ana Ruiz', 'First seen 1 minute ago · macOS', btn('Approve', 'data-flow-next', 'primary'))}</div></div></div>`, 'personal', 'col'),
  c => doorScene({ open: true, right: `<div class="s-doorpanel"><div class="s-eye">Approved</div><h3 class="s-h sm">You’re in</h3><p class="s-p s-fine">Priya approved this computer. Mini carried on by itself.</p></div>`, over: toast(`Approved. Welcome to ${esc(org.name)}.`) })
]);
R['ACC-22'] = F([
  c => settings('General', `${srow('Start page', 'What Mini shows when it opens', '<span class="s-fake">Dashboard ▾</span>')}${srow('Welcome tour', 'Replay the first-run tour', btn('Replay', '', ''))}`) + hint('Open the list'),
  c => settings('General', `${srow('Start page', 'What Mini shows when it opens', '')}<div class="s-stack" role="radiogroup" aria-label="Start page">${pickCard('start', 'dash', 'grid', 'Dashboard', 'Your widgets and the setup checklist.', true, 'data-flow-next')}${pickCard('start', 'tab', 'search', 'New tab', 'A search field and the next few things you might do.', false, 'data-flow-next')}${pickCard('start', 'last', 'clock', 'Last app', 'Pick up exactly where you left off.', false, 'data-flow-next')}</div>`),
  c => settings('General', `${srow('Start page', 'What Mini shows when it opens', `<span class="s-fake">${{ dash: 'Dashboard', tab: 'New tab', last: 'Last app' }[c.state.start] || 'New tab'} ▾</span>`)}`, { over: toast('Saved. Mini opens there next time.') }) + hint('See the org-locked case'),
  c => settings('General', `${srow('Start page', 'Set by your organisation', `<span class="s-lockline">${ic('lock', 13)} Fieldwork Studio · Dashboard</span>`)}<p class="s-fine">Your admin chose this. You can still open a new tab any time.</p>`, { season: 'work' })
]);
const nextCards = (picked) => [['Join Standup', 'Calendar · 9:30 · in 12 minutes', 'play'], ['Review Priya’s PR #482', 'Waiting on you since yesterday', 'check'], ['Pick up invite-flow.ts', 'Editor · you stopped at line 212', 'file']].map((x, i) => `<button type="button" class="s-nx${picked === i ? ' picked' : ''}" ${picked === undefined ? '' : 'disabled'}><span class="s-nxi">${ic(x[2], 16)}</span><span><b>${x[0]}</b><em>${x[1]}</em></span>${kbd(String(i + 1))}</button>`).join('');
const newTab = (o) => { o = o || {}; return sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs' }, { t: 'New tab', on: 1 }], url: o.q || '', plus: o.plus })}<div class="sx-main s-ntab"><div class="s-search ${o.q ? 'typing' : ''}">${ic('search', 15)}<span>${o.q ? esc(o.q) : 'Search or enter an address'}</span></div>${o.sugg || ''}<div class="s-nxs" ${o.q ? 'hidden' : ''}>${nextCards()}</div><div class="s-recents" ${o.q ? 'hidden' : ''}><span class="s-fine">Favourites</span>${['Fieldwork wiki', 'GitHub', 'Figma', 'Rust docs'].map(t => `<span class="s-fav">${tile(t)}${t}</span>`).join('')}</div>${o.foot || ''}</div>`, 'personal', 'col'); };
R['ACC-23'] = F([
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs', on: 1 }], plus: 'data-flow-next' })}<div class="sx-main top"><div class="s-fine">Press ${kbd('⌘T')} or the plus button.</div></div>`, 'personal', 'col'),
  c => newTab({ foot: hint('Type or pick') }),
  c => newTab({ q: 'rust trait objects', sugg: `<div class="s-list tight s-sugg">${li(ic('search', 14), 'rust trait objects', 'Search the web', kbd('Return'))}${li(ic('clock', 14), 'Trait objects, The Rust Book', 'doc.rust-lang.org · visited Monday', '')}</div>`, foot: `<div class="s-row-b">${nx('Search')}</div>` }),
  c => sx(`${chrome({ id: 'Personal', tabs: [{ t: 'Rust docs' }, { t: 'Trait Objects', on: 1 }], url: 'doc.rust-lang.org/book/ch17-02-trait-objects.html' })}<div class="sx-main top"><h3 class="s-h sm">Using Trait Objects That Allow for Values of Different Types</h3><p class="s-p">The page loaded in this tab’s own identity, Personal.</p></div>`, 'personal', 'col')
]);
R['ACC-24'] = F([
  c => doorScene({ role: 'Guest', right: `<div class="s-doorpanel"><div><div class="s-eye">You were invited as a guest</div><h3 class="s-h sm">${esc(org.name)}</h3><p class="s-fine">Priya Raman invited you to one project, Atlas, until 31 January. A guest sees only what is granted.</p></div><div class="s-list tight">${li(ic('check', 15), 'Can see', 'Atlas board and the people in it', badge('Granted', 'ok'))}${li(ic('lock', 15), 'Cannot see', 'Other workspaces, projects, or the org’s agent rules', badge('Hidden'))}</div></div>`, foot: `${btn('Not now', '', 'ghost')}<span class="s-sp"></span>${nx('Accept as guest')}` }),
  c => sx(`${side({ ws: org.name, apps: ['Team Board', 'Notes'], lit: 'Team Board', extra: '<div class="s-minisetup"><b>Atlas</b><span>The only project you can open</span></div>' })}<div class="sx-main top"><div class="s-eye">Switcher · guest</div><div class="s-list tight">${li(mos('Personal'), 'Personal', 'This Mac')}${li(mos('Atlas'), 'Product › Atlas', 'Guest access', badge('Guest'))}</div><p class="s-fine">The switcher lists only the workspaces and projects you were granted.</p></div>`, 'work') + hint('Open the directory'),
  c => sx(`${side({ ws: org.name, apps: ['Team Board', 'Notes'], lit: 'Team Board' })}<div class="sx-main top"><div class="s-eye">Directory · names only</div><div class="s-list tight">${['Priya Raman', 'Dev Anand', 'Mei Lin'].map(n => li(tile(n), n, 'In Atlas', '')).join('')}</div><p class="s-fine">A guest sees names. No emails, no activity, no other projects.</p></div>${hint('What about apps?')}`, 'work'),
  c => sx(`${side({ ws: org.name, apps: ['Team Board', 'Notes'], lit: 'Team Board', req: ['Team Board'] })}<div class="sx-main top"><div class="s-eye">Apps · guest</div><div class="s-card wide">${ic('lock', 16)} <div><b>Guests can’t install apps</b><span class="s-fine">You get Team Board and Notes. To add another app, ask a member to promote you.</span></div></div></div>`, 'work')
]);

window.START_UI = { esc, ic, tile, doorSVG, doorPanel, mos, tint, APPS };
window.START_RENDERERS = R;
}
