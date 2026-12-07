/* Portal flows: designed screens for Library, Builder and the organisation Portal. All content is fictional.
   Shared helpers first (frames, sheet, consent map, tables), then LIB, BLD, PTL renderers. Exposes PORTAL_RENDERERS and PORTAL_UI. */
{
const E = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => E[c]);
const hue = s => { if (/^agent$/i.test(String(s))) return 28; let h = 0; for (const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
const av = n => `<i class="av" style="--h:${hue(n)}" aria-hidden="true">${e(String(n).split(' ').map(w => w[0]).slice(0, 2).join(''))}</i>`;
const ai = a => `<i class="ai" style="--h:${a.h}" aria-hidden="true">${e(a.n[0])}</i>`;
const pl = (t, k) => `<span class="pl ${k || ''}">${t}</span>`;
const ad = x => x === true ? 'data-flow-next' : typeof x === 'number' ? `data-flow-go="${x}"` : (typeof x === 'string' && x) ? `data-flow-open="${x}"` : '';
// T: a control that advances when nx is set, otherwise a plain box
const T = (nx, cls, html, x = '') => { const a = ad(nx); return a ? `<button type="button" class="${cls}" ${a} ${x}>${html}</button>` : `<div class="${cls}" ${x}>${html}</div>`; };
const nx = (l, c, x = '') => `<button type="button" class="btn ${c === undefined ? 'primary' : c}" data-flow-next ${x}>${l}</button>`;
const go = (n, l, c = '') => `<button type="button" class="btn ${c}" data-flow-go="${n}">${l}</button>`;
const bk = l => `<button type="button" class="btn" data-flow-back>${l || 'Back'}</button>`;
const bt = (l, c = '', x = '') => `<button type="button" class="btn ${c}" ${x}>${l}</button>`;
const done = (l, d, c = '') => `<button type="button" class="btn ${c}" data-done="${d}">${l}</button>`;
const val = (c, k, d) => { if (c.state[k] == null) c.state[k] = d; return c.state[k]; };
const fld = (c, k, label, def, o = {}) => `<label class="fl"><span>${label}</span><input class="in" data-k="${k}" value="${e(val(c, k, def))}"${o.ph ? ` placeholder="${e(o.ph)}"` : ''}${o.type ? ` type="${o.type}"` : ''}${o.mono ? ' spellcheck="false"' : ''}></label>`;
const tg = (c, k, label, def) => `<button type="button" class="tg" role="switch" aria-checked="${!!val(c, k, def)}" aria-label="${e(label)}" data-tg="${k}"><i></i></button>`;
const pk = (c, k, opts, def) => { const cur = val(c, k, def); return `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-pk="${k}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join('')}</div>`; };
const opts = (c, k, list, def) => { const cur = val(c, k, def); return `<div class="opts" role="radiogroup">${list.map(([v, t, s, d]) => `<button type="button" class="opt" role="radio" data-pk="${k}" data-v="${v}" aria-checked="${cur === v}" aria-pressed="${cur === v}"${d ? ' disabled' : ''}><span class="dot"></span><span><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span></button>`).join('')}</div>`; };
const row = o => { const a = ad(o.nx != null ? o.nx : o.go); const inner = `${o.a ? `<span class="rl">${o.a}</span>` : ''}<span class="rm"><b>${o.t}</b>${o.s ? `<small>${o.s}</small>` : ''}</span>${o.r ? `<span class="rr">${o.r}</span>` : ''}`; if (a && /<(button|a)\b/.test(o.r || '')) return `<div class="rw${o.on ? ' on' : ''}" ${a} style="cursor:pointer">${inner}</div>`; /* a <button> cannot hold a <button>; the player adds role and tabindex */ return a ? `<button type="button" class="rw${o.on ? ' on' : ''}" ${a}>${inner}</button>` : `<div class="rw${o.on ? ' on' : ''}">${inner}</div>`; };
const lst = (xs, c) => `<div class="rws${c ? ' ' + c : ''}">${xs.map(row).join('')}</div>`;
const card = (h, c = '') => `<div class="cd ${c}">${h}</div>`;
const tbl = (heads, rows, c = '') => `<div class="tbw"><table class="pt ${c}"><thead><tr>${heads.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr${r.on ? ' class="on"' : ''}>${(r.on ? r.c : r).map(x => `<td>${x}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
const lk = (t, x = true) => `<button type="button" class="lk" ${ad(x)}>${t}</button>`;
const bar = (p, c = '') => `<div class="pr ${c}" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>`;
const kv = xs => `<dl class="kv">${xs.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const note = (h, k = 'info') => `<div class="nt ${k}" role="${k === 'err' ? 'alert' : 'status'}">${h}</div>`;
const sheet = (t, sub, body, foot, w) => `<div class="sc"><div class="sh" role="dialog" aria-label="${e(t)}"${w ? ` style="--w:${w}px"` : ''}><h4>${t}</h4>${sub ? `<p class="mut">${sub}</p>` : ''}<div class="sb">${body}</div><div class="ft">${foot || ''}</div></div></div>`;
const toast = (m, a) => `<div class="ts" role="status"><span>${m}</span>${a || ''}</div>`;
const g = (n, xs) => `<div class="g${n}">${xs.join('')}</div>`;
const code = (lines, c = '') => `<pre class="code ${c}" tabindex="0">${lines.map(l => `<span>${e(l)}</span>`).join('\n')}</pre>`;
const term = (lines, c = '') => `<div class="term ${c}" role="log" aria-label="Terminal">${lines.map(l => `<div>${/^\$ /.test(l) ? `<b>$</b> ${e(l.slice(2))}` : e(l)}</div>`).join('')}</div>`;
const stat = (n, l, k = '') => `<div class="stt ${k}"><b>${n}</b><span>${l}</span></div>`;
const pr = n => av(n);
const who = n => `<span class="wh">${av(n)}${e(n)}</span>`;
const ff = (l, b) => `<div class="ff"><label>${l}</label>${String(b).replace(/<(input|select|textarea)\b(?![^>]*aria-label)/, `<$1 aria-label="${String(l).replace(/<[^>]*>/g, '').replace(/"/g, '&quot;')}"`)}</div>`;

/* ---------- data ---------- */
const A = {
  focus: { n: 'Focus', pub: 'Halcyon Works', h: 215, v: '1.4.0', k: 'App', caps: ['kv', 'ntf'], d: {}, src: 'Org', desc: 'A focus timer with a daily notes page. Sessions stay on this Mac.' },
  board: { n: 'Team board', pub: 'Halcyon Works', h: 262, v: '2.3.0', k: 'App', caps: ['kv', 'portal+', 'ntf'], d: { portal: 'Read and change tasks you can already see' }, src: 'Org', desc: 'Kanban board backed by your organisation portal.' },
  term: { n: 'Terminal Buddy', pub: 'Lumen Labs', h: 160, v: '0.9.2', k: 'App', caps: ['pty+', 'proc+', 'fs+', 'net+'], d: { fs: 'Read and change files in ~/Projects', net: 'api.github.com, registry.npmjs.org', proc: 'git, node, npm' }, src: 'Mini CDN', desc: 'Explains command output and suggests the next command.', up: { v: '1.0.0', add: ['vault+', 'bro+'], d: { vault: 'Use the saved login named “GitHub”', bro: 'Read history to suggest repos' } } },
  notes: { n: 'Meeting Notes', pub: 'Okra Tools', h: 28, v: '1.2.0', k: 'App', caps: ['kv', 'mic+', 'model'], d: { mic: 'Only while the Record button is held' }, src: 'Mini CDN', desc: 'Records, transcribes and summarises meetings.', up: { v: '1.3.0', add: ['net+', 'portal+'], d: { net: 'transcribe.okra.example', portal: 'Post summaries to a project you pick' } } },
  quick: { n: 'Quick commands', pub: 'You (local build)', h: 330, v: '0.1.0', k: 'App', caps: ['kv'], d: {}, src: 'This Mac', desc: 'Snippets you can paste anywhere.' },
  stand: { n: 'Standup bot', pub: 'Okra Tools', h: 95, v: '0.4.1', k: 'App', caps: ['msg+', 'sched', 'portal+', 'ntf'], d: { msg: 'Post in #standup as the bot', sched: 'Weekdays at 09:30' }, src: 'Halcyon Works', desc: 'Collects yesterday/today/blockers and posts one summary.', up: { v: '0.5.0', add: ['vault+', 'bro+'], d: { vault: 'Use the saved login “Slack bridge”', bro: 'Read bookmarks to link docs' } } },
  gl: { n: 'GitLens Lite', pub: 'Lumen Labs', h: 190, v: '2.0.0', k: 'Add-on', caps: ['fs', 'net'], d: { fs: 'Read files in the open repository' }, src: 'Mini CDN', desc: 'Blame and history panel for the Editor.' },
  dusk: { n: 'Dusk', pub: 'Halcyon Works', h: 250, v: '1.1.0', k: 'Theme', caps: [], d: {}, src: 'Built in', desc: 'A calm dark pack that turns the sidebar into a rail.' },
  chart: { n: 'Gradient charts', pub: 'Gradient Co', h: 330, v: '0.8.0', k: 'Widget', caps: ['kv', 'net'], d: { net: 'charts.gradient.example' }, src: 'Mini CDN', desc: 'Sparkline and ring widgets for any number.' },
  reader: { n: 'Reader', pub: 'Halcyon Works', h: 20, v: '3.1.0', k: 'App', caps: ['fs', 'web'], d: { fs: 'Read documents you open' }, src: 'Org', desc: 'PDF and article reader with notes in the margin.' }
};
const TILES = [
  ['Your stuff', [['fs', 'Files', '▤', 'Read files in folders you pick'], ['kv', 'Own storage', '▥', 'Keep its own data on this Mac'], ['bro', 'Browser data', '◷', 'Read and change history, bookmarks and downloads'], ['vault', 'Vault', '⚿', 'Use saved logins; secrets are never shown to the app']]],
  ['Your machine', [['pty', 'Terminal', '›_', 'Open terminal sessions on this Mac'], ['proc', 'Run programs', '▸', 'Run programs on this Mac'], ['mic', 'Microphone', '◉', 'Use your microphone while you talk to it'], ['net', 'Network', '◍', 'Send and receive data over the internet']]],
  ['Mini itself', [['apps', 'Other apps', '⧉', 'Use actions other apps offer'], ['ntf', 'Top bar alerts', '▔', 'Show progress and messages in Mini'], ['sched', 'Schedule', '◴', 'Run its own actions on a schedule'], ['web', 'Web pages', '◫', 'Show web pages inside Mini']]],
  ['Together', [['portal', 'Portal', '⌂', 'Talk to your organisation’s portal as you'], ['msg', 'Team messages', '✉', 'Read and send your team chats as you'], ['model', 'AI models', '✦', 'Ask your connected models with your keys'], ['act', 'Activity log', '≡', 'Read the activity log']]]
];
const SENS = new Set(['bro', 'vault', 'pty', 'proc', 'mic', 'msg', 'portal', 'act']);
const TMETA = {}; TILES.forEach(([, ts]) => ts.forEach(t => { TMETA[t[0]] = t; }));
// touch: the consent map. caps like 'fs+' mark a broad grant; opts.add lights new areas; opts.rv makes lit tiles revocable
const touch = (a, o = {}) => {
  const caps = (a.caps || []).concat(o.add || []); const on = {}; caps.forEach(c => { on[c.replace('+', '')] = c.endsWith('+') || SENS.has(c.replace('+', '')); });
  const add = new Set((o.add || []).map(c => c.replace('+', ''))); const d = Object.assign({}, a.d, o.d || {});
  return `<div class="tm${o.sm ? ' sm' : ''}" role="group" aria-label="Parts of Mini ${e(a.n)} can reach">${TILES.map(([z, ts]) => `<div class="tm-z"><h5>${z}</h5>${ts.map(([id, t, gl, s]) => {
    const lit = id in on, st = !lit ? 'dim' : (add.has(id) ? 'new ' : '') + (on[id] ? 'lit hot' : 'lit');
    const inner = `<span class="gl" aria-hidden="true">${gl}</span><b>${t}</b>${lit ? `<small>${e(d[id] || s)}</small>` : '<small>Not reachable</small>'}${add.has(id) ? '<em>new</em>' : ''}`;
    return o.rv && lit ? `<button type="button" class="tm-t ${st}" data-tg="off_${id}" aria-pressed="false" title="${e(s)}. Click to revoke.">${inner}</button>` : `<div class="tm-t ${st}" title="${e(s)}">${inner}</div>`; }).join('')}</div>`).join('')}</div>`;
};
const sentences = (a, o = {}) => { const all = (a.caps || []).concat(o.add || []); const addS = new Set((o.add || []).map(c => c.replace('+', ''))); const d = Object.assign({}, a.d, o.d || {}); return `<ul class="sen">${all.map(c => { const id = c.replace('+', ''); const m = TMETA[id]; return `<li class="${addS.has(id) ? 'new' : ''}"><span class="gl" aria-hidden="true">${m[2]}</span><span>${e(d[id] || m[3])}${(c.endsWith('+') || SENS.has(id)) ? ' ' + pl('Sensitive', 'warn') : ''}${addS.has(id) ? ' ' + pl('New in this update', 'info') : ''}</span></li>`; }).join('') || '<li><span class="gl">✓</span><span>Nothing beyond drawing in its own window.</span></li>'}</ul>`; };
const asked = a => `<p class="mut small">You will be asked each time before it ${(a.caps || []).some(c => /^(pty|proc)/.test(c)) ? 'runs a program' : (a.caps || []).some(c => /^(mic)/.test(c)) ? 'listens' : 'does anything beyond its own window'}.</p>`;

/* ---------- frames ---------- */
const SEC = { org: [['home', 'Home'], ['messages', 'Messages'], ['projects', 'Projects'], ['shared', 'Shared and skills'], ['knowledge', 'Knowledge'], ['releases', 'Release readiness'], ['people', 'People'], ['workspaces', 'Workspaces'], ['teambots', 'Team bots'], ['compute', 'Shared compute'], ['requests', 'My requests'], ['controlroom', 'Run desk'], ['jointruns', 'Joint runs']], admin: [['overview', 'Overview'], ['members', 'Members'], ['offboarding', 'Offboarding'], ['groups', 'Groups and roles'], ['adminws', 'Workspaces & projects'], ['policies', 'Policies'], ['appsettings', 'App settings'], ['gateway', 'AI Gateway'], ['catalog', 'Catalog'], ['approvals', 'Approvals'], ['devices', 'Devices'], ['audit', 'Audit log'], ['organisation', 'Organisation']], op: [['server', 'Server']] };
const LBL = {}; Object.values(SEC).forEach(l => l.forEach(([i, t]) => { LBL[i] = t; }));
const BADGE = { approvals: 4, requests: 2, messages: 3, devices: 1 };
const P = (sec, title, body, o = {}) => {
  const grp = SEC.admin.some(x => x[0] === sec) ? 'admin' : sec === 'server' ? 'op' : 'org'; const me = o.me || (grp === 'org' ? 'Dana Okafor' : 'Priya Nair');
  const side = SEC[grp].map(([id, t]) => `<div class="pf-n${id === sec ? ' on' : ''}">${t}${BADGE[id] && !o.nobadge ? `<b>${BADGE[id]}</b>` : ''}</div>`).join('');
  return `<div class="pf${o.narrow ? ' narrow' : ''}"><nav class="pf-side" aria-label="Portal sections"><div class="pf-org">${ai({ n: 'H', h: 215 })}<b>Halcyon Works</b></div><div class="pf-grp"><span class="${grp === 'org' ? 'on' : ''}">Org</span><span class="${grp !== 'org' ? 'on' : ''}">${grp === 'op' ? 'Operator' : 'Admin'}</span></div>${side}<div class="pf-me">${av(me)}<span>${e(me)}<small>${o.role || (grp === 'org' ? 'Member' : 'Admin')}</small></span></div></nav><div class="pf-main"><div class="pf-head"><div><div class="pf-eye">${grp === 'org' ? 'Portal' : grp === 'op' ? 'Operator' : 'Portal › Admin'} › ${LBL[sec]}</div><h3>${title}</h3>${o.sub ? `<p class="mut">${o.sub}</p>` : ''}</div><div class="pf-act">${o.act || ''}</div></div><div class="pf-body">${body}</div></div>${o.over || ''}</div>`;
};
const LB = (tab, body, o = {}) => {
  const tabs = ['Apps', 'Installed', 'Updates · 3'].map(t => { const on = t.startsWith(tab); const x = o.tabnx ? 'data-flow-next' : ''; return x ? `<button type="button" class="lb-t${on ? ' on' : ''}" ${x}>${t}</button>` : `<span class="lb-t${on ? ' on' : ''}"${on ? ' aria-current="true"' : ''}>${t}</span>`; }).join('');
  const chips = o.nochips ? '' : `<div class="chips">${['All', 'Apps', 'Add-ons', 'Themes', 'Engines', 'Widgets'].map(k => { const on = (o.kind || 'All') === k; return o.chipnx ? `<button type="button" class="chip${on ? ' on' : ''}" data-flow-next data-set="kind=${k}">${k}</button>` : `<span class="chip${on ? ' on' : ''}">${k}</span>`; }).join('')}<i class="sep"></i>${['Anywhere', 'Org', 'Mine'].map(k => `<span class="chip${(o.scope || 'Anywhere') === k ? ' on' : ''}">${k}</span>`).join('')}</div>`;
  return `<div class="pf lb"><div class="pf-main"><div class="pf-head"><div><div class="pf-eye">Mini › Library</div><h3>Library</h3></div><div class="pf-act"><label class="srch"><span class="sr">Search apps</span><input class="in sm" data-k="q" placeholder="Search apps, add-ons, themes" value="${e(o.q || '')}"></label>${o.act || ''}</div></div><div class="lb-tabs">${tabs}</div>${chips}<div class="pf-body">${body}</div></div>${o.over || ''}</div>`;
};
const BTABS = ['Compose', 'Code', 'Widget', 'Visual', 'Problems', 'Readiness', 'Bot', 'Ship', 'Workshop'];
const BD = (tab, body, o = {}) => `<div class="pf bd"><nav class="pf-side" aria-label="Builder tools"><div class="pf-org">${ai({ n: 'F', h: 30 })}<b>${e(o.app || 'Focus timer')}</b></div>${BTABS.map(t => `<div class="pf-n${t === tab ? ' on' : ''}">${t}${t === 'Problems' && o.prob ? `<b>${o.prob}</b>` : ''}</div>`).join('')}<div class="pf-me"><span>${o.status || 'Draft'}<small>com.halcyon.focus 0.1.0</small></span></div></nav><div class="pf-main"><div class="pf-head"><div><div class="pf-eye">Builder › ${tab}</div><h3>${o.title || tab}</h3></div><div class="pf-act">${o.act || ''}</div></div><div class="pf-body">${body}</div></div>${o.over || ''}</div>`;
// a Mini window shell: sidebar of apps + body
const SH = (body, o = {}) => { const items = o.items || [['Dashboard', 210], ['Browser', 160], ['Notes', 40], ['Agent', 280], ['Library', 20], ['Portal', 215]]; return `<div class="pf sh0"><nav class="pf-side rail" aria-label="Sidebar">${items.map(([t, h, bd]) => T(o.nxOn === t, `pf-n${t === o.on ? ' on' : ''}`, `<i class="ai sm" style="--h:${h}" aria-hidden="true">${t[0]}</i><span class="lb2">${t}</span>${bd || ''}`)).join('')}</nav><div class="pf-main"><div class="pf-body wide">${body}</div></div>${o.over || ''}</div>`; };
const shop = (a, o = {}) => T(o.nx, `shop${o.cls ? ' ' + o.cls : ''}`, `<span class="aw" aria-hidden="true"></span><span class="st">${ai(a)}<b>${e(a.n)}</b></span><small>${e(a.pub)}</small><span class="sfoot">${o.foot || pl(a.k || 'App')}</span>`, `style="--h:${a.h}"`);
const detail = (a, f, o = {}) => `<div class="det"><div class="det-h">${ai(a)}<div><h5>${e(a.n)} <small>${e(a.v)}</small></h5><p class="mut small">${e(a.pub)} ${pl('Verified publisher', 'ok')}</p></div></div>
 <section class="${f && f !== 'about' ? 'dim' : 'hl'}"><p>${e(a.desc)}</p><div class="shots" aria-label="Screenshots"><i></i><i></i><i></i></div></section>
 <section class="${f === 'perm' ? 'hl' : f ? 'dim' : ''}"><h6>Where it appears</h6><p>${['Pane', 'Sidebar', 'Top bar', a.k === 'Widget' ? 'Dashboard widget' : 'Split view'].map(s => pl(s)).join(' ')}</p><h6>What it can touch</h6>${o.map ? touch(a, { sm: true }) : sentences(a)}</section>
 <section class="${f === 'ver' ? 'hl' : f ? 'dim' : ''}"><h6>Versions</h6>${lst([{ t: `${e(a.v)} · current`, s: 'Fixes a crash when the window is resized. Same permissions.', r: pl('Signed', 'ok') }, { t: '0.9.0', s: 'First public release.', r: pl('Signed', 'ok') }])}</section></div>`;
const wire = (root, c) => {
  const s = c.state;
  const sync = () => {
    root.querySelectorAll('[data-when]').forEach(n => { const [k, v] = n.getAttribute('data-when').split('='); n.hidden = String(s[k]) !== v; });
    root.querySelectorAll('[data-bind]').forEach(n => { const k = n.getAttribute('data-bind'); if (s[k] != null && s[k] !== '') n.textContent = s[k]; });
  };
  root.querySelectorAll('[data-k]').forEach(i => i.addEventListener('input', () => { s[i.getAttribute('data-k')] = i.value; sync(); }));
  root.querySelectorAll('[data-tg]').forEach(b => { const k = b.getAttribute('data-tg'); if (s[k] === undefined) s[k] = b.getAttribute('aria-checked') === 'true'; });
  root.querySelectorAll('[data-drop],.tgt').forEach(d => { d.addEventListener('dragover', ev => { ev.preventDefault(); d.classList.add('over'); }); d.addEventListener('drop', ev => { ev.preventDefault(); c.next(); }); });
  root.querySelectorAll('[data-slug]').forEach(o => { const src = root.querySelector('[data-k="' + o.getAttribute('data-slug') + '"]'); if (src) src.addEventListener('input', () => { o.textContent = src.value.toLowerCase().replace(/[^a-z0-9]+/g, '-'); }); });
  root.querySelectorAll('[data-tg]').forEach(b => b.addEventListener('click', () => { const k = b.getAttribute('data-tg'); s[k] = !s[k]; b.setAttribute('aria-checked', String(!!s[k])); b.setAttribute('aria-pressed', String(!!s[k])); sync(); }));
  root.querySelectorAll('[data-pk]').forEach(b => b.addEventListener('click', () => { const k = b.getAttribute('data-pk'); s[k] = b.getAttribute('data-v'); root.querySelectorAll('[data-pk="' + k + '"]').forEach(x => { x.setAttribute('aria-pressed', String(x === b)); x.setAttribute('aria-checked', String(x === b)); }); sync(); }));
  root.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => { const [k, v] = b.getAttribute('data-set').split('='); s[k] = v; }));
  root.querySelectorAll('[data-done]').forEach(b => b.addEventListener('click', () => { b.textContent = b.getAttribute('data-done'); b.disabled = true; b.classList.add('ok'); }));
  root.querySelectorAll('[data-all]').forEach(b => b.addEventListener('click', () => { root.querySelectorAll('[data-done]').forEach(x => x.click()); b.disabled = true; }));
  root.querySelectorAll('[data-rv]').forEach(b => b.addEventListener('click', () => { const t = root.querySelector('#' + b.getAttribute('data-rv')); if (t) t.hidden = !t.hidden; }));
  sync();
};
// flow(...steps): step i is steps[i](c, state). The wrapper wires inputs for every screen.
const flow = (...st) => { const fn = c => { c.after(r => wire(r, c)); const f = st[Math.min(c.index, st.length - 1)]; return f(c, c.state); }; fn.n = st.length; return fn; };
const R = {};
const sel = (c, k, d) => val(c, k, d);

/* ================= LIBRARY, LAUNCHER, WIDGETS ================= */
A.chromium = { n: 'Chromium engine', pub: 'Halcyon Works', h: 10, v: '126.0', k: 'Engine', caps: ['web', 'net'], d: { net: 'Pages you open' }, src: 'Built in', desc: 'An optional engine for sites that need it.' };
const ALL = ['focus', 'board', 'term', 'notes', 'stand', 'gl', 'dusk', 'chart', 'reader', 'chromium'];
const KIND = { Apps: 'App', 'Add-ons': 'Add-on', Themes: 'Theme', Widgets: 'Widget', Engines: 'Engine' };
const grid = (ids, o = {}) => `<div class="shops">${ids.map(i => shop(A[i], { nx: o.nx, cls: o.cls && o.cls(i), foot: o.foot ? o.foot(A[i], i) : '' })).join('')}</div>`;
const filt = c => ALL.filter(i => (!c.state.kind || c.state.kind === 'All' || A[i].k === KIND[c.state.kind]) && (!c.state.q || (A[i].n + A[i].pub).toLowerCase().includes(String(c.state.q).toLowerCase())));
const SCOPE = { me: 'just you', ws: 'the Platform workspace', proj: 'the Atlas project', org: 'the whole organisation' };
const scopeOf = c => SCOPE[val(c, 'scope', 'me')];
const review = (a, o = {}) => sheet(o.title || `Add ${e(a.n)} ${e(a.v)}?`, o.sub || `${e(a.pub)} · ${o.scope || 'for just you'}`, `${o.top || ''}${touch(a, o)}${sentences(a, o)}${o.after || asked(a)}`, o.foot, 640);
const prog = (steps, p) => `<ol class="steps">${steps.map((s, i) => `<li class="${i * 100 / steps.length < p ? 'ok' : ''}">${s}</li>`).join('')}</ol>${bar(p)}`;
const updIc = (t = 'Update available - click to update') => `<span class="upd" title="${t}" aria-label="${t}">↑</span>`;
const usage = (n, w) => `<span class="use" title="Opened ${n} times this month"><i style="width:${w}%"></i></span><small>Opened ${n}× this month</small>`;

R['LIB-01'] = flow(
  c => SH(`<div class="hero"><h3>Good morning</h3><p class="mut">Your Dashboard is empty. The Library has everything you can add to Mini.</p></div>`, { on: 'Dashboard', nxOn: 'Library' }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { tabnx: true, nochips: true }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { chipnx: true }),
  c => LB('Apps', grid(filt(c)) + (filt(c).length ? '' : note('Nothing matches. Try a shorter word.')), { kind: c.state.kind, q: c.state.q, act: nx('Show cards', '') }),
  c => LB('Apps', grid(filt(c), { nx: false }) + `<p class="mut small">${filt(c).length} results from 3 sources</p>`, { kind: c.state.kind, q: c.state.q, act: nx('Done', 'ghost') })
);
R['LIB-02'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 6), { nx: true }), {}),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('App detail', '', detail(A.term), nx('Read on'), 560) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('App detail', '', detail(A.term, 'about'), nx('Read permissions'), 560) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('App detail', '', detail(A.term, 'perm'), nx('Check versions'), 560) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('App detail', '', detail(A.term, 'ver'), nx('Back to Install'), 560) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('App detail', '', detail(A.term), nx('Install'), 560) })
);
R['LIB-03'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('Terminal Buddy', 'Lumen Labs', detail(A.term), nx('Install'), 560) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('Who is this for?', 'Pick where Terminal Buddy lives.', opts(c, 'scope', [['me', 'Just me', 'Only in your own Mini'], ['ws', 'This workspace', 'Platform · 14 people, they can turn it off'], ['proj', 'A project', 'Atlas'], ['org', 'Whole organisation', 'Admins only: your role can’t install for everyone', true]], 'me'), bk('Back') + nx('Continue'), 520) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: review(A.term, { scope: 'for ' + scopeOf(c), foot: bk('Cancel') + nx('Looks right'), after: `<div class="nt info"><b>You will be asked</b> before it runs any program, and each time it changes a file outside ~/Projects.</div>` }) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('Confirm', '', `<p>Install <b>Terminal Buddy 0.9.2</b> for <b>${scopeOf(c)}</b>.</p>${sentences(A.term)}`, bk('Cancel') + nx(`Install for ${scopeOf(c)}`), 520) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: sheet('Installing Terminal Buddy', 'Verified signed download', prog(['Download 2.4 MB', 'Check signature', 'Unpack', 'Register actions'], 62), nx('Continue', 'ghost'), 480) }),
  c => SH(`<div class="hero"><h3>Terminal Buddy is ready</h3><p class="mut">Installed for ${scopeOf(c)}. It shows in your sidebar.</p>${nx('Open Terminal Buddy')}</div>`, { on: 'Terminal Buddy', items: [['Dashboard', 210], ['Notes', 40], ['Terminal Buddy', 160, '<em class="newb">new</em>']], over: toast('Installed Terminal Buddy', bt('Undo for 10 minutes', 'ghost')) })
);
R['LIB-04'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: review(A.term, { foot: bk('Cancel') + nx('Add it') }) }),
  c => LB('Apps', grid(ALL.slice(0, 6)), { over: review(A.term, { foot: `${bk('Cancel')}${nx('Accept')}`, after: note('Accepting grants these reaches. Nothing else can be reached.', 'info') }) }),
  c => SH(`<div class="termwin">${term(['$ git status', 'On branch main', '2 files changed'])}</div>`, { on: 'Terminal Buddy', items: [['Notes', 40], ['Terminal Buddy', 160]], over: sheet('Terminal Buddy wants to run a program', 'Each risky action asks, even after you accepted', `<p><code>git push origin main</code></p><p class="mut small">In ~/Projects/atlas · uses the network to reach github.com</p>`, `${nx('Allow once', '')}${nx('Allow for this task', '')}${nx('Don’t allow', '')}<p class="mut small">A push sends commits off this computer, so it never offers Always.</p>`, 460) }),
  c => LB('Installed', `<div class="cd"><h5>Terminal Buddy · What it can touch</h5>${touch(A.term, { rv: true })}<p class="mut small">Click a lit area to revoke it. It takes effect now; the app is told it lost access.</p></div>`, { nochips: true, act: nx('Done', 'ghost') })
);
R['LIB-05'] = flow(
  c => LB('Apps', `${g(2, [card('<h5>From the Library</h5><p class="mut">The ⋯ menu next to Search offers Install from file…</p>', 'pick'), card('<h5>From Developer settings</h5><p class="mut">Settings › Developer › Install from file…</p>', 'pick')])}`, { nochips: true, act: nx('Open the ⋯ menu', '') }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: `<div class="pop" role="menu" style="top:64px;right:16px">${row({ t: 'Install from file…', nx: true, a: '⇪' })}${row({ t: 'Publish…', a: '↥' })}${row({ t: 'Catalog sources', a: '⛁' })}</div>` }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: sheet('Install from file', 'Choose a .minipkg', `<div class="drop"><b>Drop quick-commands-0.1.0.minipkg here</b><span class="mut">or</span>${nx('Choose file…', '')}</div><p class="mut small">38 KB · built on this Mac</p>`, '', 480) }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: review(A.quick, { title: 'Add Quick commands 0.1.0?', sub: 'From a file · publisher not verified', top: note('Mini can’t check who made this file. Only install files you trust.', 'warn'), foot: bk('Cancel') + nx('Install anyway') }) }),
  c => SH(`<div class="hero"><h3>Quick commands installed</h3><p class="mut">It only keeps its own snippets on this Mac.</p></div>`, { items: [['Dashboard', 210], ['Quick commands', 330, '<em class="newb">new</em>']], over: toast('Installed Quick commands from file', nx('Done', 'ghost')) })
);
R['LIB-06'] = flow(
  c => `<div class="split">${term(['$ mini app install ./terminal-buddy-0.9.2.minipkg', 'Waiting for review in Mini…'], 'live')}<div class="cd"><h5>Mini</h5><p class="mut">Switch to Mini to answer.</p>${nx('Switch to Mini')}</div></div>`,
  c => SH(`<div class="hero"><p class="mut">Dashboard</p></div>`, { over: review(A.term, { title: 'Install request from the mini command line', sub: 'mini app install ./terminal-buddy-0.9.2.minipkg · user scope', foot: bk('Cancel') + nx('Confirm') }) }),
  c => g(2, [term(['$ mini app install ./terminal-buddy-0.9.2.minipkg', 'Waiting for review in Mini…', '✓ Installed Terminal Buddy 0.9.2 (user scope)']), `<div class="cd">${toast('Terminal Buddy installed', '')}<p class="mut small">Your confirm answered the terminal. Cancel would have exited it with code 1.</p></div>`])
);
const updRows = (o = {}) => lst([
  { a: ai(A.term), t: 'Terminal Buddy', s: '0.9.2 → 1.0.0', r: `${pl('+ Vault', 'warn')} ${pl('+ Browser data', 'warn')} ${o.btn ? done('Review', 'Needs your OK') : ''}` },
  { a: ai(A.focus), t: 'Focus', s: '1.3.0 → 1.4.0 · same permissions', r: o.btn ? done('Update', 'Updated ✓') : pl('No new access', 'ok') },
  { a: ai(A.notes), t: 'Meeting Notes', s: '1.1.0 → 1.2.0', r: `${pl('+ AI models', 'info')} ${o.btn ? done('Update', 'Updated ✓') : ''}` }]);
R['LIB-07'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 6)), { nochips: true, tabnx: true }),
  c => LB('Updates', updRows(), { nochips: true, act: nx('Choose', 'ghost') }),
  c => LB('Updates', updRows({ btn: true }), { nochips: true, act: `<button type="button" class="btn primary" data-all>Update all</button>` })
);
R['LIB-08'] = flow(
  c => g(3, [card(`<h6>Sidebar entry</h6><div class="pf-n">${ai(A.term)}<span class="lb2">Terminal Buddy</span>${updIc()}</div>`), card(`<h6>Launcher tile</h6><div class="tile">${ai(A.term)}<span>Terminal Buddy</span>${updIc()}</div>`), card(`<h6>Library card</h6>${shop(A.term, { foot: updIc() + ' 1.0.0' })}`)]) + `<div>${nx('Hover the icon')}</div>`,
  c => `<div class="stage-c"><div class="pf-n hov">${ai(A.term)}<span class="lb2">Terminal Buddy</span>${updIc()}</div><div class="tip" role="tooltip">Update available - click to update</div><div>${nx('Click it')}</div></div>`,
  c => `<div class="stage-c"><div class="pf-n">${ai(A.term)}<span class="lb2">Terminal Buddy</span><span class="spin" aria-hidden="true"></span></div><p>Updating Terminal Buddy to 1.0.0…</p>${bar(55)}${nx('Continue')}</div>`,
  c => g(2, [card(`<h6>It worked</h6><div class="pf-n">${ai(A.term)}<span class="lb2">Terminal Buddy 1.0.0</span><em class="newb">updated</em></div>`), card(`<h6>It failed</h6><div class="pf-n">${ai(A.term)}<span class="lb2">Terminal Buddy</span>${pl('Update failed · Retry', 'err')}</div><p class="mut small">The download could not be verified. You are still on 0.9.2.</p>${bt('Retry')}`)])
);
R['LIB-09'] = flow(
  c => SH(`<div class="hero"><p class="mut">Terminal Buddy has an update that asks for more access.</p></div>${nx('Open the update')}`, { items: [['Notes', 40], ['Terminal Buddy', 160, pl('Needs review', 'warn')]], on: 'Terminal Buddy' }),
  c => LB('Updates', updRows(), { nochips: true, over: review(A.term, { title: 'Terminal Buddy 1.0.0 needs more', sub: 'Added lines are marked', add: A.term.up.add, d: A.term.up.d, foot: bk('Back') + nx('Decide') }) }),
  c => LB('Updates', updRows(), { nochips: true, over: sheet('Terminal Buddy 1.0.0 needs more', '', sentences(A.term, { add: A.term.up.add, d: A.term.up.d }), `<button type="button" class="btn" data-flow-next data-set="choice=keep">Keep current</button><button type="button" class="btn primary" data-flow-next data-set="choice=accept">Accept and update</button>`, 560) }),
  c => LB('Updates', c.state.choice === 'accept' ? note('Updating to 1.0.0. It starts a 24 hour probation and rolls back if it misbehaves.', 'ok') : note('Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it.', 'info'), { nochips: true })
);
R['LIB-10'] = flow(
  c => `<div class="cd"><h5>Terminal Buddy 1.0.0 · on probation</h5>${bar(25)}<p class="mut small">6 of 24 hours · 0 crashes · previous version 0.9.2 kept ready</p></div>${nx('Fast-forward')}`,
  c => `<div class="cd bad"><h5>Terminal Buddy 1.0.0 · probation failed</h5>${bar(30, 'err')}<p><b>3 crashes in 40 minutes</b> when opening a terminal tab.</p></div>${nx('Continue')}`,
  c => `<div class="cd"><h5>Rolling back</h5>${prog(['Stop 1.0.0', 'Restore 0.9.2 and its settings', 'Re-check signature', 'Start 0.9.2'], 75)}</div>${nx('Continue')}`,
  c => LB('Updates', note('<b>Terminal Buddy 1.0.0 failed probation.</b> You are back on 0.9.2. The publisher was told. <button type="button" class="lk">See details</button>', 'warn') + updRows(), { nochips: true, act: nx('Dismiss', 'ghost') })
);
const instRows = (o = {}) => lst([
  { a: ai(A.term), t: 'Terminal Buddy', s: usage(31, 90), r: o.btn ? lk('Settings') : tg({ state: {} }, 'x', 'Terminal Buddy', true), nx: o.nx },
  { a: ai(A.focus), t: 'Focus', s: usage(18, 55), r: tg({ state: {} }, 'y', 'Focus', true) },
  { a: ai(A.quick), t: 'Quick commands', s: usage(1, 6) + ' · nudge: remove?', r: tg({ state: {} }, 'z', 'Quick commands', true) }]);
const settingsPage = (o = {}) => `<div class="stack"><div class="cd"><h5>Access</h5>${touch(A.term, { rv: true, sm: true })}</div>${g(2, [card(`<h5>Settings</h5>${ff('Default shell', '<input class="in" aria-label="Default shell" value="zsh">')}${ff('Explain output', tg({ state: {} }, 'ex', 'Explain output', true))}`), card(`<h5>Actions it offers</h5><ul class="plain"><li><code>buddy.explain.v1</code></li><li><code>buddy.suggest.v1</code></li></ul><h5>Data</h5><p class="mut">3.2 MB on this Mac</p>${bt('Clear data')}`)])}<div class="cd danger"><h5>Uninstall</h5><p class="mut">Removes the app. You choose what happens to its data.</p>${o.un ? nx('Uninstall…', 'danger') : bt('Uninstall…', 'danger', 'disabled')}</div></div>`;
R['LIB-11'] = flow(
  c => LB('Installed', instRows(), { nochips: true, act: nx('Choose an app', 'ghost') }),
  c => LB('Installed', instRows({ btn: true, nx: true }), { nochips: true }),
  c => `<div class="settings-h"><div>${ai(A.term)}<b>Terminal Buddy</b> ${pl('0.9.2')}</div></div>${settingsPage()}`
);
R['LIB-12'] = flow(
  c => `<div class="settings-h"><div>${ai(A.term)}<b>Terminal Buddy</b> settings</div></div>${settingsPage({ un: true })}`,
  c => `<div class="settings-h"><div>${ai(A.term)}<b>Terminal Buddy</b> settings</div></div>${settingsPage({ un: true })}<div class="focusring"><span class="mut small">Press Uninstall…</span></div>`,
  c => `<div class="settings-h"><b>Terminal Buddy</b></div>${sheet('Uninstall Terminal Buddy?', '', `${g(2, [card('<h6>Removed</h6><ul class="plain"><li>The app and its updates</li><li>Its access grants</li><li>Sidebar entry and widgets</li></ul>'), card('<h6>Kept or not</h6>' + opts(c, 'keep', [['keep', 'Keep my data 30 days', 'Reinstall and it’s back'], ['wipe', 'Delete data too', '3.2 MB, cannot be undone']], 'keep'))])}`, `${bk('Cancel')}${nx('Continue')}`, 560)}`,
  c => sheet('Confirm uninstall', '', `<p>${c.state.keep === 'wipe' ? 'Terminal Buddy and its 3.2 MB of data will be deleted.' : 'Terminal Buddy will be removed. Its data stays for 30 days.'}</p>`, bk('Cancel') + nx('Uninstall', 'danger'), 440),
  c => SH(`<div class="hero"><p class="mut">Terminal Buddy left the sidebar.</p></div>`, { items: [['Dashboard', 210], ['Notes', 40]], over: toast(c.state.keep === 'wipe' ? 'Uninstalled. Data deleted, so this can’t be undone.' : 'Uninstalled. Data kept for 30 days.', c.state.keep === 'wipe' ? '' : bt('Undo for 30 days', 'ghost')) })
);
R['LIB-13'] = flow(
  c => LB('Installed', lst([{ a: ai(A.focus), t: 'Focus', s: 'Running · widget on Dashboard', r: tg(c, 'on', 'Focus enabled', true) }]), { nochips: true, act: nx('Continue', 'ghost') }),
  c => LB('Installed', lst([{ a: ai(A.focus), t: 'Focus', s: 'Off · stopped, widgets paused', r: tg({ state: {} }, 'a', 'Focus enabled', false) }]) + `<div class="tile ghosty">Focus today<small>Paused</small></div>`, { nochips: true, act: nx('Turn back on', 'ghost') }),
  c => LB('Installed', lst([{ a: ai(A.focus), t: 'Focus', s: 'Running · widget live again', r: tg({ state: {} }, 'b', 'Focus enabled', true) }]), { nochips: true, act: nx('Done', 'ghost') })
);
R['LIB-14'] = flow(
  c => LB('Apps', grid(['gl', 'chart', 'dusk'], { foot: a => pl('Adds to ' + (a.n === 'GitLens Lite' ? 'Editor' : 'Dashboard')) }), { kind: 'Add-ons', chipnx: true }),
  c => `<div class="cd"><h5>GitLens Lite adds to Editor</h5><div class="host"><div class="slot s1">Panel · Blame</div><div class="slot s2">Toolbar item · History</div><div class="slot s3">Renderer · .diff files</div><div class="hostbody">Editor</div></div></div>${nx('Install it')}`,
  c => sheet('Add GitLens Lite 2.0.0?', 'Add-on for Editor', touch(A.gl, { sm: true }) + sentences(A.gl), bk('Cancel') + nx('Install'), 560),
  c => `<div class="cd"><h5>Editor › Add-ons</h5>${lst([{ a: ai(A.gl), t: 'GitLens Lite 2.0.0', s: 'Panel, toolbar item', r: tg(c, 'gl', 'GitLens Lite', true) }])}</div>`
);
R['LIB-15'] = flow(
  c => `<div class="cd"><h5>Editor · 3 add-on frames mounted</h5><div class="host"><div class="slot s1">Blame</div><div class="slot s2">Outline</div><div class="slot s3">Todo list</div><div class="hostbody">main.rs</div></div></div>${nx('Continue')}`,
  c => g(2, [card(`<h6>Editor › Add-ons</h6>${note('3 add-ons are running at once. Editor may feel slower. <button type="button" class="lk">Open System Monitor</button>', 'warn')}`), card(`<h6>Library › Installed</h6>${note('Add-on load is high in Editor.', 'warn')}`)]) + nx('Follow the link'),
  c => `<div class="cd"><h5>System Monitor › Mini’s own use</h5>${[['Blame', 38], ['Outline', 22], ['Todo list', 9]].map(([n, p]) => `<div class="mb"><span>${n}</span>${bar(p)}<small>${p * 3} MB</small></div>`).join('')}</div>${nx('Disable one')}`,
  c => `<div class="cd"><h5>Editor › Add-ons</h5>${lst([{ t: 'Blame', s: '114 MB', r: tg(c, 'a1', 'Blame', false) }, { t: 'Outline', s: '66 MB', r: tg(c, 'a2', 'Outline', true) }, { t: 'Todo list', s: '27 MB', r: tg(c, 'a3', 'Todo list', true) }])}${note('Back to two add-ons. Warning cleared.', 'ok')}</div>`
);
R['LIB-16'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 6)), { tabnx: false, chipnx: true, act: '' }),
  c => LB('Apps', `<div class="shops">${[['Dusk', 250], ['Paper', 45], ['Harbor', 190]].map(([n, h]) => `<button type="button" class="shop" data-flow-next style="--h:${h}"><span class="aw"></span><span class="st"><i class="sw" style="--h:${h}"></i><b>${n}</b></span><small>Theme pack</small></button>`).join('')}</div>`, { kind: 'Themes', chipnx: false }),
  c => LB('Apps', grid(['dusk']), { kind: 'Themes', over: sheet('Dusk 1.1.0', 'Theme pack · Halcyon Works', `<p>${e(A.dusk.desc)}</p>${sentences(A.dusk)}`, nx('Install Dusk'), 460) }),
  c => `<div class="cd"><h5>Settings › Appearance › Theme pack</h5>${opts(c, 'pack', [['classic', 'Classic', 'Mini’s default look'], ['dusk', 'Dusk', 'Calm dark pack, sidebar becomes a rail']], 'classic')}<div class="themeprev" data-when="pack=dusk" hidden><i></i><i></i><i></i> Dusk preview</div></div>`
);
const LAUNCH = (o = {}) => `<div class="launch"><div class="lh"><b>Launcher</b><span>${o.arr ? '' : bt('Arrange', 'ghost')}</span></div><div class="tiles">${['Dashboard', 'Browser', 'Notes', 'Agent', 'Terminal Buddy', 'Focus', 'Library', 'Portal'].map((n, i) => T(o.nx === n, 'tile' + (o.hov === n ? ' hov' : ''), `${ai({ n, h: hue(n) })}<span>${n}</span><kbd class="kbd">⌘${i + 1}</kbd>${o.hov === n ? updIc() : ''}`)).join('')}</div></div>`;
R['LIB-17'] = flow(
  c => SH(`<div class="hero"><p class="mut">Press <kbd class="kbd">⌘</kbd><kbd class="kbd">Space</kbd> or the grid icon.</p>${nx('Open Launcher')}</div>`, { on: 'Dashboard' }),
  c => LAUNCH() + nx('Continue'),
  c => LAUNCH({ nx: 'Notes' }) + '<p class="mut small">Click a tile, or press ⌘1 to ⌘9.</p>',
  c => LAUNCH({ hov: 'Terminal Buddy' }) + `<div class="tip" role="tooltip">Update available - click to update</div>`
);
R['LIB-18'] = flow(
  c => LAUNCH() + nx('Arrange'),
  c => `<div class="launch"><div class="lh"><b>Arrange</b></div><div class="tiles">${['Notes', 'Agent', 'Focus'].map(n => `<button type="button" class="tile" draggable="true" data-flow-next aria-label="Move ${n} to Favourites">${ai({ n, h: hue(n) })}<span>${n}</span></button>`).join('')}</div><div class="targets"><div class="tgt">★ Favourites</div><div class="tgt">▥ Sidebar</div><div class="tgt">▢ New folder</div></div><p class="mut small">Drag a tile onto a target, or press Enter on a tile to move it to Favourites.</p></div>`,
  c => `<div class="launch"><div class="lh"><b>Arrange</b>${nx('Done')}</div><div class="tgt on">★ Favourites: Notes</div><p class="mut small">Notes moved to Favourites.</p></div>`,
  c => LAUNCH({ arr: true }) + `<div class="cd"><p><kbd class="kbd">⌥</kbd><kbd class="kbd">←</kbd><kbd class="kbd">→</kbd> reorder · <kbd class="kbd">⌥</kbd><kbd class="kbd">↑</kbd> to Favourites</p><p class="sr-live" role="status">Notes moved to Favourites, position 1 of 3.</p></div>`
);
R['LIB-19'] = flow(
  c => `<div class="cd"><h5>Reader · selected text</h5><p>“…the board approved the Q1 plan.”</p>${nx('Send to…')}</div>`,
  c => `<div class="chooser" role="listbox" aria-label="Send to">${[['Notes', 'Append to a note'], ['Agent', 'Ask about this'], ['Team board', 'Make a task']].map(([n, t], i) => row({ a: ai({ n, h: hue(n) }), t: n, s: t, r: `<kbd class="kbd">⌘${i + 1}</kbd>`, on: i === 0 })).join('')}</div>${nx('Choose')}`,
  c => `<div class="chooser">${[['Notes', 'Append to a note'], ['Agent', 'Ask about this'], ['Team board', 'Make a task']].map(([n, t], i) => row({ a: ai({ n, h: hue(n) }), t: n, s: t, r: `<kbd class="kbd">⌘${i + 1}</kbd>`, on: i === 1 })).join('')}</div><p class="mut small"><kbd class="kbd">↑</kbd><kbd class="kbd">↓</kbd> move · <kbd class="kbd">↵</kbd> choose · <kbd class="kbd">⌘1</kbd>–<kbd class="kbd">⌘9</kbd> jump</p>${nx('Press Enter')}`,
  c => `<div class="chooser">${row({ a: ai({ n: 'Notes', h: hue('Notes') }), t: 'Notes', s: 'Append to a note', on: true })}<label class="chk"><span>Always use this for “Share text”</span>${tg(c, 'always', 'Always use Notes', true)}</label></div>${nx('Send')}`,
  c => `<div class="cd"><p class="mut">Reader</p></div>${toast('Sent to Notes. Notes is now your default for text.', bt('Change', 'ghost'))}`
);
const wprev = (n, k, v, o = {}) => `<div class="wtile ${o.cls || ''}"><small>${n}</small><b>${v}</b>${k === 'spark' ? '<svg viewBox="0 0 80 24" aria-hidden="true"><path d="M0 18 L12 12 L24 15 L36 6 L48 10 L60 4 L80 8" fill="none" stroke="currentColor" stroke-width="2"/></svg>' : k === 'ring' ? '<i class="ring"></i>' : '<small>3 sessions</small>'}</div>`;
const WGS = c => g(3, [wprev('Focus today', 'metric', '75 min'), wprev('System', 'spark', '22% CPU'), wprev('Open tasks', 'ring', '7 left'), wprev('Standup', 'metric', '09:30'), wprev('Gradient chart', 'spark', '+4.1%'), wprev('Review queue', 'ring', '3')]);
R['LIB-20'] = flow(
  c => SH(`<div class="hero"><h3>Dashboard</h3><p class="mut">Nothing here yet.</p>${nx('Add widgets')}</div>`, { on: 'Dashboard' }),
  c => `<div class="pf-head"><h3>Widget Gallery</h3></div>${WGS(c)}${nx('Pick one')}`,
  c => `${WGS(c)}<div class="pop" role="menu" style="top:70px;left:30%">${['Sidebar', 'Dashboard', 'Top bar', 'Menu bar'].map(t => row({ t: 'Add to ' + t, nx: t === 'Dashboard' })).join('')}${row({ t: 'Add to team layout', r: pl('Admin', 'info') })}</div>`,
  c => `<div class="cd"><h5>Style</h5>${pk(c, 'sty', [['glass', 'Glass'], ['flat', 'Flat']], 'flat')}<div class="g2"><div data-when="sty=glass" hidden>${wprev('Focus today', 'metric', '75 min', { cls: 'glassy' })}</div><div data-when="sty=flat">${wprev('Focus today', 'metric', '75 min')}</div></div><p class="mut small">Glass appears when your Mac supports it.</p></div>${nx('Add to Dashboard')}`
);
R['LIB-21'] = flow(
  c => `<div class="cd"><h5>Suggested for you</h5><p class="mut">A shelf at the end of the gallery and on the Dashboard.</p></div>${nx('Show the shelf')}`,
  c => `<div class="cd sug">${wprev('Check-in', 'metric', '09:00')}<p><b>Check-in</b></p><p class="mut">Because you open Check-in around 9:00 most weekdays.</p>${nx('Continue')}</div>`,
  c => `<div class="cd sug">${wprev('Check-in', 'metric', '09:00')}<div class="acts">${nx('Add', 'primary')}${nx('Not now', '')}${nx('Don’t suggest', 'ghost')}</div><p class="mut small">“Don’t suggest” stops all widget suggestions.</p></div>`
);
R['LIB-22'] = flow(
  c => `<div class="g3">${wprev('Focus today', 'metric', '75 min')}${wprev('System', 'spark', 'paused', { cls: 'paused' })}${wprev('Open tasks', 'ring', '7 left')}</div>${nx('Look closer')}`,
  c => `<div class="wtile paused big"><small>System</small><b>Paused</b><span class="pl warn">Using too much CPU, paused for 10 minutes</span></div>${nx('Open diagnostics')}`,
  c => `<div class="cd"><h5>Settings › Diagnostics › Widgets</h5>${tbl(['Widget', 'App', 'CPU', 'Refresh', 'State'], [['System', 'Sysmon', '9.4%', '1 s', pl('Paused', 'warn')], ['Focus today', 'Focus', '0.1%', '60 s', pl('Running', 'ok')], ['Open tasks', 'Team board', '0.3%', '30 s', pl('Running', 'ok')]])}${nx('Resume System')}</div>`,
  c => `<div class="cd"><h5>Widgets</h5>${tbl(['Widget', 'CPU', 'Refresh', 'State'], [['System', '1.2%', '5 s (slowed)', pl('Running', 'ok')]])}</div>${toast('System resumed with a slower refresh', '')}`
);
R['LIB-23'] = flow(
  c => P('catalog', 'Catalog', `<div class="cd">${row({ a: ai(A.term), t: 'Terminal Buddy 1.0.0', s: 'Lumen Labs', r: pl('Listed', 'ok') })}</div>`, { over: sheet('Block Terminal Buddy 1.0.0?', 'For everyone in Halcyon Works', `${ff('Reason', '<input class="in" value="Asks for the Vault, security review SR-14">')}<p class="mut small">Installed copies stop; members are told who blocked it.</p>`, nx('Block version', 'danger'), 480) }),
  c => LB('Apps', `<div class="shops">${shop(A.term, { cls: 'blocked', foot: pl('Blocked by Priya Nair', 'err') })}${shop(A.focus)}</div><p class="mut small">Blocked on 3 Dec · security review SR-14</p>`, { nochips: true, act: nx('Open Installed', 'ghost') }),
  c => LB('Installed', lst([{ a: ai(A.term), t: 'Terminal Buddy', s: 'Stopped. 1.0.0 was blocked by Halcyon Works. You can stay on 0.9.2 until an admin allows it.', r: pl('Rolled back to 0.9.2', 'warn') }]), { nochips: true })
);
R['LIB-24'] = flow(
  c => g(3, [card('<h6>Built in</h6><p>Agent, Browser, Notes</p>'), card('<h6>Halcyon portal</h6><p>Focus, Team board, Standup bot, Notes</p>'), card('<h6>Mini CDN <small>later</small></h6><p>Terminal Buddy, Meeting Notes, Reader…</p>')]) + `<div class="merge">▼ merged</div>${nx('Merge')}`,
  c => `<div class="cd"><h5>Notes appears twice</h5><div class="g2">${row({ a: ai(A.notes), t: 'Notes', s: 'Built in 1.8', r: pl('Built in') })}${row({ a: ai(A.notes), t: 'Notes', s: 'Halcyon portal 1.8', r: pl('Org') })}</div><div class="merge">▼ one card, newest version, both sources kept</div></div>${nx('Continue')}`,
  c => LB('Apps', grid(['focus', 'notes', 'term', 'board'], { foot: (a) => pl(a.src, a.src === 'Org' || a.src === 'Halcyon Works' ? 'info' : '') }), { nochips: true })
);
R['LIB-25'] = flow(
  c => LB('Apps', grid(['reader', 'term']), { over: sheet('Reader 3.1.0', 'Not bundled with Mini', `<p>${e(A.reader.desc)}</p><p class="mut small">Bundled apps are Agent, Browser and Notes. Everything else downloads when you install it.</p>`, nx('Install'), 460) }),
  c => sheet('Downloading Reader', 'From the Mini CDN', prog(['Download 3.1 MB', 'Signature: Halcyon Works key ✓', 'sha256 matches the catalog ✓'], 66), nx('Continue', 'ghost'), 480),
  c => SH(`<div class="hero"><h3>Reader installed</h3><p class="mut">Verified, signed, unpacked.</p></div>`, { items: [['Dashboard', 210], ['Reader', 20, '<em class="newb">new</em>']], over: toast('Reader installed from the Mini CDN', nx('Open Reader', 'ghost')) })
);
R['LIB-26'] = flow(
  c => SH(`<div class="hero"></div>`, { items: [['Dashboard', 210], ['Focus', 215], ['Notes', 40]], on: 'Focus', over: `<div class="pop" role="menu" style="top:50px;left:150px">${row({ t: 'Open', a: '↗' })}${row({ t: 'Surfaces…', a: '▥', nx: true })}${row({ t: 'Move to top', a: '↑' })}</div>` }),
  c => `<div class="cd"><h5>Focus · Surfaces</h5>${[['Status item', 'ste', 'Shows live minutes in the top bar'], ['Sidebar footer item', 'sfi', 'A small row at the bottom of the sidebar'], ['Settings page', 'spg', 'Focus appears in Settings']].map(([t, k, s]) => row({ t, s, r: tg(c, k, t, k === 'spg') })).join('')}</div>${nx('Turn on status item')}`,
  c => `<div class="cd"><h5>Focus · Surfaces</h5>${row({ t: 'Status item', s: 'Shows live minutes in the top bar', r: tg({ state: {} }, 'a', 'Status item', true) })}</div>${nx('See it')}`,
  c => `<div class="topbar"><span>Mini</span><span class="statusi">● Focus 12:40</span></div><p class="mut">The status item appeared in the top bar.</p>${nx('Turn it off')}`,
  c => `<div class="topbar"><span>Mini</span></div><div class="cd">${row({ t: 'Status item', s: 'Off', r: tg({ state: {} }, 'b', 'Status item', false) })}</div>`
);
R['LIB-27'] = flow(
  c => LB('Apps', note('You’re offline. No portal or network.', 'warn'), { nochips: true, act: nx('Open the list', 'ghost') }),
  c => LB('Apps', grid(['notes'].concat([]), {}) + `<p class="mut small">3 built-in apps. Seed apps still install.</p>`, { nochips: true, act: nx('Check other sources', 'ghost') }),
  c => LB('Apps', grid(['notes']) + lst([{ t: 'Halcyon portal', s: 'Offline. Showing what was saved on 2 Dec.', r: bt('Try again', 'ghost') }, { t: 'Mini CDN', s: 'Offline note: only built-in apps are listed.', r: pl('Offline', 'warn') }]), { nochips: true })
);

/* ================= BUILDER AND PUBLISHING ================= */
const SENTENCE = 'A focus timer that logs my sessions and tells me when one ends';
const ta = (c, k, label, def, rows = 3) => `<label class="fl"><span>${label}</span><textarea class="in" rows="${rows}" data-k="${k}">${e(val(c, k, def))}</textarea></label>`;
// the app forming in a pane: n parts drawn so far (0 to 4)
const forming = (n, name = 'Focus timer') => `<div class="pv" aria-label="Live preview"><div class="pv-bar"><span class="lights"><i></i><i></i><i></i></span><b>${e(name)}</b></div><div class="pv-body">
  <div class="part ${n > 0 ? 'on' : ''}"><div class="clock">25:00</div></div><div class="part ${n > 1 ? 'on' : ''}"><button type="button" class="btn primary" tabindex="-1">Start session</button></div>
  <div class="part ${n > 2 ? 'on' : ''}"><ul class="plain"><li>09:10 · 25 min</li><li>10:05 · 25 min</li></ul></div><div class="part ${n > 3 ? 'on' : ''}"><div class="wtile"><small>Focus today</small><b>75 min</b></div></div></div></div>`;
const files = (ls, busy) => `<ul class="tree" aria-label="Files">${ls.map((f, i) => `<li class="${busy && i === ls.length - 1 ? 'busy' : ''}">${f}</li>`).join('')}</ul>`;
const FILES = ['manifest.json', 'src/main.tsx', 'src/worker.ts', 'icon.svg'];
const CAPLIST = [['kv', 'Its own storage', 'Keep your sessions on this Mac', 'Nothing is asked.', true], ['ntf', 'Top bar alerts', 'Tell you when a session ends', 'Shown as a top bar alert; you can mute it.', true], ['fs', 'Files', 'Read files in folders', 'You pick each folder when it first needs one.', false], ['net', 'Network', 'Reach websites', 'You see the list of sites before you accept.', false], ['mic', 'Microphone', 'Listen while you hold a button', 'macOS asks too.', false]];
const capsPane = (c, mode) => `<div class="stack">${CAPLIST.map(([id, t, s, ask, d]) => `<div class="cd capr"><div class="rw">${tg(c, 'cap_' + id, t, d)}<span class="rm"><b>${t}</b><small>${s}</small></span>${SENS.has(id) ? pl('Sensitive', 'warn') : ''}</div>${mode === 'ask' ? `<p class="ask"><b>A person will be asked:</b> ${ask}</p>` : ''}${mode === 'hint' && id === 'fs' ? note('Least privilege: pick <b>Files (read)</b>. Focus never changes a file.', 'info') : ''}${mode === 'hint' && id === 'net' ? note('Not needed: no code calls fetch. Leave it off.', 'info') : ''}</div>`).join('')}</div>`;
const draftBar = (o = {}) => `<div class="draftbar"><span><b>Draft ready</b> · 4 files · asks for storage and top bar alerts</span><span>${o.btn ? `${nx('Discard', '')}${nx('Accept')}` : ''}</span></div>`;
const probs = (c, fixed) => lst([
  { a: pl('Error', 'err'), t: 'The app says it uses the Network but never calls it', s: 'Remove the Network request to ask people for less.', r: done('Remove it', 'Removed ✓') },
  { a: pl('Warning', 'warn'), t: 'The action “focus.session.log.v1” has no description', s: 'People see this in the action list.', r: done('Add one', 'Added ✓') },
  { a: pl('Hint', 'info'), t: 'The icon is 20 px; Mini draws icons on a 16 px grid', s: 'A safe repair resizes it.', r: done('Resize', 'Resized ✓') }]);
const ready = c => `<div class="ready"><div class="score"><b>82</b><small>of 100</small></div><div class="stack">${[['Only asks for what it uses', 1], ['Every action has a description', 1], ['Widget has a preview', 1], ['Icon on the 16 px grid', 0], ['Tested on fixture data', 0]].map(([t, ok]) => `<div class="rw"><span class="rl">${ok ? pl('✓', 'ok') : pl('!', 'warn')}</span><span class="rm"><b>${t}</b></span></div>`).join('')}</div></div>`;
const pubRows = o => lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: o.s || 'Submitted just now to Halcyon Works', r: pl(o.st || 'Pending', o.k || 'warn') }]);

R['BLD-01'] = flow(
  c => SH(`<div class="hero"><h3>Builder</h3><p class="mut">Make an app, add-on, theme or widget.</p></div>`, { items: [['Dashboard', 210], ['Notes', 40], ['Builder', 30]], on: 'Dashboard', nxOn: 'Builder' }),
  c => `<h3>What are you making?</h3><div class="shops">${[['App', 'A pane people open', 215], ['Add-on', 'Adds a panel to another app', 190], ['Theme', 'Colours and rail', 250], ['Widget', 'A tile for the Dashboard', 330]].map(([t, s, h]) => `<button type="button" class="shop" data-flow-next data-set="bp=${t}" style="--h:${h}"><span class="aw"></span><span class="st"><i class="ai" style="--h:${h}">${t[0]}</i><b>${t}</b></span><small>${s}</small></button>`).join('')}</div>`,
  c => `<div class="cd"><h5>Name your ${e(val(c, 'bp', 'App').toLowerCase())}</h5>${fld(c, 'name', 'Name', 'Focus timer')}${nx('Create')}</div>`,
  c => BD('Compose', `<div class="split">${forming(4, val(c, 'name', 'Focus timer'))}<div class="cd"><h5>Working ${e(val(c, 'bp', 'App').toLowerCase())}</h5><p class="mut">The blueprint runs in the preview before you change a line.</p>${files(FILES)}</div></div>`, { app: val(c, 'name', 'Focus timer') })
);
R['BLD-02'] = flow(
  c => BD('Compose', capsPane(c, ''), { title: 'What it may use', act: nx('Show what people see', '') }),
  c => BD('Compose', capsPane(c, 'ask'), { title: 'What it may use', act: nx('Check hints', '') }),
  c => BD('Compose', capsPane(c, 'hint'), { title: 'What it may use' })
);
R['BLD-03'] = flow(
  c => BD('Compose', `<div class="split">${ta(c, 'prompt', 'Describe your app', '', 4)}${forming(0)}</div><p class="mut small">Nothing yet. Try one sentence.</p>`, { act: nx('Start writing', '') }),
  c => BD('Compose', `<div class="split">${ta(c, 'prompt', 'Describe your app', SENTENCE, 4)}${forming(0)}</div><div class="chips">${['A snippet shelf for my team', 'A standup bot'].map(t => `<span class="chip">${t}</span>`).join('')}</div>`, { act: nx('Draft it') }),
  c => BD('Compose', `<div class="split"><div class="cd"><h5>Writing files…</h5>${files(FILES.slice(0, 3), true)}<p class="mut small">“${e(val(c, 'prompt', SENTENCE))}”</p></div>${forming(2)}</div>`, { act: nx('Continue', 'ghost') }),
  c => BD('Compose', `${draftBar()}<div class="split">${forming(4)}<div class="cd"><h5>Review</h5>${files(FILES)}${touch({ n: 'Focus', caps: ['kv', 'ntf'], d: {} }, { sm: true })}</div></div>`, { act: nx('Review the draft') }),
  c => BD('Compose', `${draftBar({ btn: true })}<div class="split">${forming(4)}<div class="cd"><h5>4 files changed</h5><p class="mut small">+118 lines · nothing else touched. Discarding restores your last version.</p></div></div>`, {})
);
const EDIT = ['export default function App() {', '  const [left, setLeft] = useState(25 * 60);', '  return <Clock seconds={left} onStart={start} />;', '}'];
R['BLD-04'] = flow(
  c => BD('Code', `<div class="split">${code(EDIT)}${forming(2)}</div>`, { act: nx('Edit and save', '') }),
  c => BD('Code', `<div class="split">${code(EDIT.map((l, i) => i === 1 ? '  const [left, setLeft] = useState(50 * 60);' : l))}${forming(2)}</div>`, { act: `<span class="pl ok">Saved ⌘S</span>${nx('Save', '')}` }),
  c => BD('Code', `<div class="split">${code(EDIT.map((l, i) => i === 1 ? '  const [left, setLeft] = useState(50 * 60);' : l))}<div class="pv"><div class="pv-bar"><b>Focus timer</b><span class="pl ok">Reloaded in 90 ms</span></div><div class="pv-body"><div class="clock">50:00</div></div></div></div>`, { act: nx('Check the tile', '') }),
  c => BD('Code', `<div class="cd"><h5>Widget tile preview</h5><div class="g3">${wprev('Focus today', 'metric', '75 min')}${wprev('Focus today', 'metric', '75 min', { cls: 'm' })}</div><p class="mut small">As the Dashboard draws it, at size S and M.</p></div>`, {})
);
R['BLD-05'] = flow(
  c => BD('Widget', `<div class="cd"><h5>This app has no widget yet</h5>${nx('Add a widget')}</div>`, {}),
  c => BD('Widget', `<div class="stack">${ff('Data action', '<select class="in" aria-label="Data action"><option>focus.widget.today.v1 · Minutes focused today</option></select>')}${ff('Face', pk(c, 'face', [['metric', 'Number'], ['spark', 'Sparkline'], ['ring', 'Ring']], 'metric'))}${ff('Size', pk(c, 'sz', [['s', 'S'], ['m', 'M']], 's'))}</div>`, { act: nx('See the tile', '') }),
  c => BD('Widget', `<div class="cd"><h5>Tile preview</h5><div class="dashstrip">${wprev('Check-in', 'metric', '09:00')}${wprev('Focus today', val(c, 'face', 'metric'), '75 min', { cls: val(c, 'sz', 's') === 'm' ? 'm' : '' })}</div><p class="mut small">Drawn exactly like the Dashboard does.</p></div>`, {})
);
R['BLD-06'] = flow(
  c => BD('Visual', `<div class="split"><div class="cd"><h6>Parts</h6>${['Title', 'Timer', 'Button', 'List'].map(t => `<span class="chip">${t}</span>`).join('')}</div>${forming(1)}</div>`, { act: nx('Arrange', '') }),
  c => BD('Visual', `<div class="split"><div class="cd"><h6>Canvas</h6>${['Timer', 'Button', 'List'].map((t, i) => `<div class="blk" draggable="true">⠿ ${t}</div>`).join('')}<p class="mut small">Drag to reorder. The right side follows.</p></div>${forming(3)}</div>`, { act: nx('Show the code', '') }),
  c => BD('Visual', `<div class="split">${forming(3)}${code(['<Stack gap={12}>', '  <Clock seconds={left} />', '  <Button onClick={start}>Start session</Button>', '  <Sessions items={today} />', '</Stack>'])}</div><p class="mut small">Generated from the canvas. You can keep editing it as code.</p>`, {})
);
R['BLD-07'] = flow(
  c => BD('Problems', `<div class="cd"><h5>Problems · 3</h5>${probs(c)}</div>`, { prob: 3, act: nx('Open Problems', '') }),
  c => BD('Problems', `<div class="cd"><h5>Problems · 3</h5>${probs(c)}</div>`, { prob: 3, act: nx('Fix the first one', '') }),
  c => BD('Problems', `<div class="cd"><h5>Problems · 3</h5>${probs(c)}</div>`, { prob: 3, act: `<button type="button" class="btn primary" data-all>Repair all safe ones</button>${nx('Next', '')}` }),
  c => BD('Readiness', `<div class="cd"><h5>Readiness</h5>${ready(c)}</div>`, { act: nx('Read the score', '') }),
  c => BD('Readiness', `<div class="cd"><h5>82 of 100</h5>${ready(c)}${note('Least privilege: it asks for only what it uses.', 'ok')}</div>`, { act: nx('Fix the rest', '') }),
  c => BD('Readiness', `<div class="cd"><h5>96 of 100</h5>${ready(c).replace('82', '96')}${note('Run it on fixture data to reach 100.', 'info')}</div>`, {})
);
R['BLD-08'] = flow(
  c => BD('Bot', `<div class="cd"><h5>Bot simulator</h5><p class="mut">Sample events to send to your bot.</p>${['mention in #standup', 'weekday 09:30', 'task assigned'].map(t => `<span class="chip">${t}</span>`).join('')}</div>`, { act: nx('Pick events', '') }),
  c => BD('Bot', `<div class="cd"><h5>Send events</h5>${lst([{ t: 'weekday 09:30', s: 'Schedule fires', r: nx('Send', '') }, { t: 'mention in #standup', s: '@Ines asks “what’s today?”', r: bt('Send') }])}</div>`, {}),
  c => BD('Bot', `<div class="cd"><h5>Actions it took</h5>${term(['09:30 weekday → asked 4 people for a standup', '09:34 reply received from Ines', '09:40 posted summary in #standup (dry run, nothing sent)'])}</div>`, {})
);
R['BLD-09'] = flow(
  c => BD('Ship', `<div class="cd"><h5>Ship</h5>${lst([{ t: 'Export a folder', s: 'Writes the app to disk through host.fs', nx: true }, { t: 'Download a zip', s: 'If Mini can’t write files here' }, { t: 'Install on this computer', s: 'Try it with real data' }])}</div>`, {}),
  c => BD('Ship', `<div class="split">${card(`<h5>Wrote 12 files</h5><p class="mut">~/Projects/focus-timer</p>${pl('host.fs write', 'ok')}`)}${card(`<h5>Can’t write here?</h5><p class="mut">Mini downloads <b>focus-timer.zip</b> (41 KB) instead.</p>${bt('Download zip')}`)}</div>`, { act: nx('Next: build and pack', '') }),
  c => BD('Ship', `<div class="cd"><h5>Build and pack</h5>${code(['cd ~/Projects/focus-timer', 'npm install && npm run build', 'node tools/pack-apps.mjs --apps focus-timer', '# → packages/com.halcyon.focus.minipkg'])}</div>`, {})
);
R['BLD-10'] = flow(
  c => BD('Ship', `<div class="cd"><h5>Ship</h5>${lst([{ t: 'Install on this computer', s: 'Try it with real data', nx: true, r: pl('Local') }])}</div>`, {}),
  c => BD('Ship', '', { over: review({ n: 'Focus timer', caps: ['kv', 'ntf'], d: {} }, { title: 'Add Focus timer 0.1.0?', sub: 'Local build · just you', foot: bk('Cancel') + nx('Install') }) }),
  c => BD('Ship', `<div class="cd">${note('Installed on this Mac only. Not signed, not shared.', 'warn')}<div class="split">${forming(4)}<div class="cd"><h5>Real data</h5><p class="mut">3 sessions today are already in it.</p></div></div></div>`, { status: 'Installed locally', act: nx('Use it', '') }),
  c => BD('Ship', `<div class="cd"><h5>Try it</h5><p class="mut">When you’re happy, use Library › Publish.</p></div>`, { status: 'Installed locally' })
);
R['BLD-11'] = flow(
  c => `<div class="cd"><h5>Settings › Developer</h5>${lst([{ t: 'Link a dev app', s: 'Load an app from a folder and reload it on every save', nx: true }, { t: 'Install from file…', s: 'A .minipkg you built' }])}</div>`,
  c => `<div class="cd"><h5>Link a dev app</h5>${fld(c, 'path', 'Folder', '~/Projects/focus-timer', { mono: 1 })}<p class="mut small">Mini serves this folder in dev mode.</p>${nx('Link')}</div>`,
  c => `<div class="cd"><h5>Focus timer · linked</h5>${pl('Dev', 'info')}<p class="mut small">${e(val(c, 'path', '~/Projects/focus-timer'))}</p>${term(['14:02:11 src/App.tsx changed', '14:02:11 reloaded Focus timer in 84 ms'])}</div>`
);
R['BLD-12'] = flow(
  c => term(['$ node tools/create-app.mjs focus-timer', '✓ Created apps/focus-timer (manifest, src, icon)']) + nx('Next: build'),
  c => term(['$ node tools/create-app.mjs focus-timer', '✓ Created apps/focus-timer', '$ npm run build --workspace @mini-app/focus-timer', '✓ built dist/ (manifest.json, icon.svg, worker.js, ui/)']) + nx('Next: pack'),
  c => term(['$ node tools/pack-apps.mjs --apps focus-timer', '✓ zipped apps/focus-timer/dist', '✓ wrote packages/com.halcyon.focus.minipkg (41 KB)']) + nx('See the file'),
  c => `<div class="cd"><h5>packages/</h5>${files(['com.halcyon.focus.minipkg · 41 KB', 'catalog.json'])}<p class="mut small">mini app new, dev and pack are not built yet; these scripts do the same job.</p></div>`
);
const SCOPES = [['user', 'Just me', 'Private. No approval.'], ['project', 'A project', 'Atlas'], ['workspace', 'A workspace', 'Platform'], ['org', 'Whole organisation', 'Halcyon Works'], ['public', 'Public', 'Anyone with the Library']];
const approver = { user: 'No one: it’s private to you.', project: 'A project manager must approve.', workspace: 'A workspace admin must approve.', org: 'An org admin or approver must approve (Marcus Lee, Priya Nair).', public: 'A portal operator must approve.' };
R['BLD-13'] = flow(
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: sheet('Publish', 'Library › Publish', `<p>Choose a package to publish: <b>focus-timer.minipkg</b> 0.1.0</p>`, nx('Continue'), 460) }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: sheet('Publish to…', '', `${ff('Portal account', '<select class="in" aria-label="Portal account"><option>Halcyon Works · you@halcyon.example</option></select>')}${opts(c, 'pscope', SCOPES, 'workspace')}`, bk('Cancel') + nx('Continue'), 520) }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: sheet('Who must approve', '', `<p><b>${e(approver[val(c, 'pscope', 'workspace')])}</b></p><p class="mut small">Publishing as ${e((SCOPES.find(s => s[0] === val(c, 'pscope', 'workspace')) || [])[1])}. You’ll see the status in My listings.</p>${touch({ n: 'Focus timer', caps: ['kv', 'ntf'], d: {} }, { sm: true })}`, bk('Back') + nx('Looks right'), 520) }),
  c => LB('Apps', grid(ALL.slice(0, 3)), { nochips: true, over: sheet('Submit Focus timer 0.1.0?', '', `<p>Scope: ${e((SCOPES.find(s => s[0] === val(c, 'pscope', 'workspace')) || [])[1])}</p>`, bk('Cancel') + nx('Submit'), 440) }),
  c => LB('Apps', pubRows({}), { nochips: true, act: nx('Open My listings', 'ghost') })
);
const myListings = (sel, o = {}) => `<div class="chips">${['Pending 1', 'Approved 4', 'Sent back 1', 'Withdrawn 2'].map(t => `<span class="chip${t.startsWith(sel) ? ' on' : ''}">${t}</span>`).join('')}</div>`;
R['BLD-14'] = flow(
  c => LB('Installed', lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: 'Workspace · Platform', r: pl('Pending', 'warn'), nx: true }]), { nochips: true, act: nx('My listings', 'ghost') }),
  c => `<div class="cd"><h5>My listings</h5>${myListings('Pending')}${lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: 'Pending since 09:12', r: pl('Pending', 'warn') }, { a: ai(A.quick), t: 'Quick commands 0.1.0', s: 'Sent back 30 Nov', r: pl('Sent back', 'err') }, { a: ai(A.chart), t: 'Gradient charts 0.7.0', s: 'Approved 21 Nov', r: pl('Approved', 'ok') }])}</div>${nx('Open the one sent back')}`,
  c => `<div class="cd"><h5>Quick commands 0.1.0 · Sent back</h5>${note('<b>Marcus Lee:</b> The “Run programs” access isn’t needed for snippets. Remove it and resubmit.', 'err')}</div>${nx('What now?')}`,
  c => `<div class="cd"><h5>Quick commands 0.1.0</h5><div class="acts">${done('Withdraw', 'Withdrawn')}${nx('Resubmit as 0.1.1')}</div></div>`
);
R['BLD-15'] = flow(
  c => P('approvals', 'Approvals', `<div class="cd"><p>You approve for <b>Platform</b> and <b>Atlas</b>.</p>${lst([{ a: av('Marcus Lee'), t: 'Marcus Lee', s: 'Approver · Security', r: pl('Approver', 'info') }])}</div>`, { me: 'Marcus Lee', role: 'Approver', act: nx('Open Approvals', '') }),
  c => P('approvals', 'Approvals', `<div class="chips"><span class="chip on">Listings 2</span><span class="chip">Agent requests 1</span><span class="chip">Devices 1</span></div>${lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: 'Tomasz Wren · Platform workspace · asked 09:12', r: pl('Scan clean', 'ok'), nx: true }, { a: ai(A.stand), t: 'Standup bot 0.4.1', s: 'Aiko Tanaka · Org', r: pl('Scan: 1 warning', 'warn') }])}`, { me: 'Marcus Lee', role: 'Approver' }),
  c => P('approvals', 'Focus timer 0.1.0', `<div class="split"><div class="cd"><h6>Scan</h6><ul class="plain"><li>${pl('✓', 'ok')} Signature valid</li><li>${pl('✓', 'ok')} No obfuscated code</li><li>${pl('✓', 'ok')} Declared access matches use</li></ul><h6>Changes from 0.0.9</h6>${tbl(['File', 'Change'], [['src/App.tsx', '+42 −9'], ['manifest.json', '+1 permission']])}</div><div class="cd"><h6>What it can touch</h6>${touch({ n: 'Focus timer', caps: ['kv'], d: {} }, { sm: true, add: ['ntf'] })}</div></div>`, { me: 'Marcus Lee', role: 'Approver', act: nx('Decide', '') }),
  c => P('approvals', 'Focus timer 0.1.0', `<div class="cd">${ff('Reason (kept on the listing)', '<input class="in" aria-label="Reason" value="Matches its description. Approved for Platform.">')}<div class="acts">${nx('Send back', '')}${nx('Approve')}</div></div>`, { me: 'Marcus Lee', role: 'Approver' })
);
R['BLD-16'] = flow(
  c => P('approvals', 'Workspace admin submits own app', `<div class="cd">${row({ a: av('Priya Nair'), t: 'Priya Nair submitted Gradient charts 0.8.0', s: 'to the Platform workspace' })}</div>`, { act: nx('Continue', '') }),
  c => P('approvals', 'Self-approve rule', g(2, [card(`<h6>org sharing.selfApprove: on</h6>${note('Priya is a workspace admin, so she can approve this herself.', 'ok')}${bt('Approve')}`), card(`<h6>selfApprove: off</h6>${note('Another approver must decide.', 'warn')}${bt('Approve', '', 'disabled')}`)]), { act: nx('See the blocked note', '') }),
  c => P('approvals', 'Gradient charts 0.8.0', `${note('You can’t approve your own submission. Your organisation turned self-approval off. Marcus Lee or Lena Brandt can decide.', 'err')}${bt('Approve', '', 'disabled')}`)
);
R['BLD-17'] = flow(
  c => BD('Workshop', `<div class="cd"><h5>Team workshop · Atlas</h5>${lst([{ t: 'Standup form', s: 'Template · collects yesterday, today and blockers', nx: true }, { t: 'Release checklist', s: 'Template' }])}</div>`, { app: 'Workshop' }),
  c => BD('Workshop', `<div class="split">${card(`<h5>Standup form</h5>${fld(c, 'fq', 'Question 1', 'What did you finish?')}${fld(c, 'fq2', 'Question 2', 'What’s blocking you?')}`)}${forming(1, 'Standup form')}</div>`, { app: 'Workshop', act: nx('Run it', '') }),
  c => BD('Workshop', `<div class="cd"><h5>Run on fixture data</h5>${term(['fixture: 6 people, 1 on leave', '5 answers collected', '1 blocker flagged: “waiting on legal”'])}</div>`, { app: 'Workshop', act: nx('Freeze draft', '') }),
  c => BD('Workshop', `<div class="cd"><h5>Frozen draft v1</h5><p class="mut">Nobody can edit it while it’s reviewed.</p><div class="acts">${nx('Submit to maintainers')}</div></div>`, { app: 'Workshop' }),
  c => P('approvals', 'Standup form · maintainers', `<div class="cd">${lst([{ a: av('Marcus Lee'), t: 'Marcus Lee', s: 'Maintainer · approved', r: pl('Approved', 'ok') }, { a: av('Priya Nair'), t: 'Priya Nair', s: 'Maintainer · reading', r: pl('Reading', 'warn') }])}</div>`, { me: 'Marcus Lee', role: 'Approver', act: nx('Continue', '') }),
  c => `<div class="cd"><h5>Atlas · Catalog</h5>${grid(['stand'], { foot: () => pl('New for Atlas', 'info') })}<p class="mut small">Everyone on the project sees it in the Library.</p></div>`
);
const ROLL = [['Product', 'ok', 'Works'], ['Platform', 'ok', 'Works'], ['Finance Ops', 'warn', 'Waiting']];
R['BLD-18'] = flow(
  c => P('catalog', 'Release Terminal Buddy 1.0.0', `<div class="cd"><h5>Staged rollout</h5><p class="mut">Pick pilot workspaces. The rest wait.</p>${lst([{ t: 'Platform', s: '14 people', r: tg(c, 'pw1', 'Platform', true) }, { t: 'Product', s: '22 people', r: tg(c, 'pw2', 'Product', true) }, { t: 'Finance Ops', s: '9 people', r: tg(c, 'pw3', 'Finance Ops', false) }])}</div>`, { act: nx('Start pilot', '') }),
  c => P('catalog', 'Pilot', `<div class="cd">${lst(ROLL.slice(0, 2).map(([n, k, t]) => ({ t: n, s: 'Reported: ' + t, r: pl('✓ ' + t, k) })))}${bar(100)}</div>`, { act: nx('Continue', 'ghost') }),
  c => P('catalog', 'Gate', `<div class="gate"><span class="pl ok">2 of 2 pilots report it works</span><b>Gate open</b></div>`, { act: nx('Release to the rest', '') }),
  c => P('catalog', 'Rollout', `<div class="cd">${ROLL.map(([n]) => `<div class="mb"><span>${n}</span>${bar(n === 'Finance Ops' ? 60 : 100)}</div>`).join('')}<p class="mut small">Finance Ops is receiving it now.</p></div>`, {})
);
const checks = [['Contrast between text and background', 1], ['Accent colour readable on both light and dark', 0], ['Sidebar tokens are all set', 1], ['Names are under 24 characters', 1]];
R['BLD-19'] = flow(
  c => `<div class="cd"><h5>Settings › Appearance</h5>${lst([{ t: 'Theme pack', s: 'Classic' }, { t: 'Add theme.json…', s: 'Or save the current look as a file', nx: true }])}</div>`,
  c => `<div class="cd"><h5>Add a theme pack</h5><div class="drop"><b>Drop theme.json here</b><span class="mut">or</span>${nx('Choose file…', '')}</div></div>`,
  c => `<div class="cd"><h5>harbor-theme.json · 1 problem</h5>${lst(checks.map(([t, ok]) => ({ a: pl(ok ? '✓' : '✗', ok ? 'ok' : 'err'), t, s: ok ? '' : 'Accent #7fa8ff on #ffffff is 2.3:1. It needs 4.5:1.' })))}</div>${nx('Fix and recheck')}`,
  c => `<div class="cd"><h5>Harbor</h5>${note('All 4 checks pass.', 'ok')}${opts(c, 'pk', [['classic', 'Classic'], ['harbor', 'Harbor', 'Just added']], 'harbor')}</div>`
);
R['BLD-20'] = flow(
  c => `<div class="palette"><input class="in" aria-label="Command palette" value="builder" readonly><div class="rws">${row({ t: 'Open visual Builder', s: 'Make or change an app', on: true, nx: true })}${row({ t: 'Open Library' })}</div></div>`,
  c => `<div class="palette"><div class="rws">${row({ t: 'Open visual Builder', s: 'Make or change an app', on: true })}</div></div><p class="mut">Choosing it opens the Builder dialog.</p>${nx('Choose it')}`,
  c => SH(`<div class="hero"></div>`, { over: sheet('Open the Builder', '', `<p>Launch the Builder in a new pane.</p>${card('<h6>Prepared for you</h6><p>Agent prepared <b>standup-form.minipkg</b> from your last request. Review it before it runs.</p>' + touch({ n: 'Standup form', caps: ['kv', 'msg+'], d: {} }, { sm: true }))}`, bk('Cancel') + nx('Continue'), 560) }),
  c => SH(`<div class="hero"></div>`, { over: sheet('Open the Builder', '', `<p>Open <b>standup-form.minipkg</b> in the Builder?</p>`, bk('Cancel') + nx('Open'), 420) }),
  c => BD('Compose', forming(3, 'Standup form'), { app: 'Standup form', title: 'Opened in a pane' })
);
R['BLD-21'] = flow(
  c => P('server', 'Server', `${tbl(['Org', 'Members', 'Catalog'], [['Halcyon Works', '58', '12 apps']])}`, { me: 'Lena Brandt', role: 'Operator', act: nx('Import signed bundle', '') }),
  c => P('server', 'Import a signed bundle', `<div class="drop"><b>halcyon-catalog-2026-12.bundle</b><span class="mut">11 apps · 38 MB</span>${nx('Open bundle', '')}</div>`, { me: 'Lena Brandt', role: 'Operator' }),
  c => P('server', 'Verify', `${prog(['Signature matches the Halcyon key ✓', 'sha256 of 11 packages ✓', 'No package newer than the manifest ✓'], 100)}`, { me: 'Lena Brandt', role: 'Operator', act: nx('Continue', 'ghost') }),
  c => P('server', 'Import 11 apps?', `<p>Halcyon Works’ private catalog will be replaced with this bundle.</p>`, { me: 'Lena Brandt', role: 'Operator', over: sheet('Confirm import', '', '<p>The current catalog stays available until the import finishes.</p>', bk('Cancel') + nx('Import'), 440) }),
  c => P('server', 'Catalog filled', `${note('Halcyon Works’ catalog now works offline: 11 apps, signed.', 'ok')}${grid(['focus', 'board', 'stand'])}`, { me: 'Lena Brandt', role: 'Operator' })
);

/* ================= PORTAL: MEMBER SIDE ================= */
const PEOPLE = [['Priya Nair', 'Admin', 'Platform'], ['Marcus Lee', 'Approver', 'Security'], ['Dana Okafor', 'Member', 'Product'], ['Tomasz Wren', 'Developer', 'Platform'], ['Ines Ferreira', 'Member', 'Finance Ops'], ['Sam Ortiz', 'Guest', 'Harbor'], ['Lena Brandt', 'Owner', 'Leadership'], ['Aiko Tanaka', 'Developer', 'Platform']];
const PROJ = [['Atlas', 'Platform', 72, 2], ['Harbor', 'Product', 40, 0], ['Quarter close', 'Finance Ops', 88, 1], ['Lantern', 'Product', 15, 0]];
const pcard = (p, o = {}) => T(o.nx, 'pcard', `<b>${p[0]}</b><small>${p[1]}</small>${bar(p[2])}<small>${p[2]}% · ${p[3] ? `<span class="od">${p[3]} overdue</span>` : 'on track'}</small>`);
const msg = (n, t, o = {}) => `<div class="bub${o.me ? ' me' : ''}${o.cls ? ' ' + o.cls : ''}">${o.me ? '' : av(n)}<div><small>${e(n)} · ${o.at || '09:41'}</small><p>${t}</p>${o.st ? `<small class="mut">${o.st}</small>` : ''}</div></div>`;
const needs = (nxs) => lst([{ a: pl('Task', 'info'), t: 'Review the Atlas launch checklist', s: 'Due today · handed to you by Marcus Lee', nx: nxs }, { a: pl('Mention', 'warn'), t: 'Tomasz mentioned you in #atlas-release', s: '09:41', nx: nxs }, { a: pl('Check-in', ''), t: 'Weekly check-in for Harbor', s: 'Due Friday', nx: nxs }]);
const POLICYSEN = c => `<div class="pol"><p>Members may use <span class="chp">Ask</span> and <span class="chp">Read</span> modes. <span class="chp">${val(c, 'full', false) ? 'Full mode is allowed' : 'Full mode needs an approver'}</span>.</p></div>`;
const orbs = (focus) => `<svg class="net" viewBox="0 0 320 190" role="img" aria-label="Network of people and bots"><g stroke="currentColor" stroke-opacity=".3" fill="none">${[[160, 30, 70, 85], [160, 30, 160, 95], [160, 30, 250, 85], [70, 85, 40, 150], [70, 85, 110, 150], [250, 85, 250, 150]].map(l => `<path d="M${l.join(' ')}"/>`.replace(/M(\d+) (\d+) (\d+) (\d+)/, 'M$1 $2 L$3 $4')).join('')}</g>${[[160, 30, 'Lena', 0], [70, 85, 'Priya', 0], [160, 95, 'Marcus', 0], [250, 85, 'Dana', 0], [40, 150, 'Aiko', 0], [110, 150, 'Tomasz', 0], [250, 150, 'Standup', 1]].map(([x, y, n, b]) => `<g class="${focus === n ? 'f' : ''}">${b ? `<rect x="${x - 22}" y="${y - 11}" width="44" height="22" rx="6"/>` : `<circle cx="${x}" cy="${y}" r="13"/>`}<text x="${x}" y="${y + 3.5}" text-anchor="middle">${n.slice(0, 2)}</text><text x="${x}" y="${y + 27}" text-anchor="middle" class="nl">${n}</text></g>`).join('')}</svg>`;
const MEMBERS = [['Priya Nair', 'Admin', 'priya@halcyon.example'], ['Marcus Lee', 'Approver', 'marcus@halcyon.example'], ['Dana Okafor', 'Member', 'dana@halcyon.example'], ['Lena Brandt', 'Owner', 'lena@halcyon.example']];

R['NTF-11'] = flow(
  c => P('home', 'Home', needs(false), { over: toast('<b>Marcus Lee</b> mentioned you in #atlas-release', nx('Open', 'ghost')) }),
  c => P('messages', 'Messages', `<div class="chips"><span class="chip on">Inbox 3</span><span class="chip">Channels</span><span class="chip">DMs</span></div>${lst([{ a: pl('Mention', 'warn'), t: 'Marcus Lee in #atlas-release', s: '“@Dana can you review the checklist?”', r: '<i class="udot"></i>', nx: true }, { a: pl('Hand-off', 'info'), t: 'Review the Atlas launch checklist', s: 'From Marcus Lee', r: '<i class="udot"></i>' }, { a: pl('Mention', 'warn'), t: 'Tomasz in #platform', s: '“thanks @Dana”' }])}`),
  c => P('messages', '#atlas-release', `${msg('Marcus Lee', '@Dana can you review the launch checklist today?')}<div class="cd handoff"><h6>Hand-off from Marcus Lee</h6><p><b>Review the Atlas launch checklist</b>, due today.</p>${val(c, 'ho', '') ? note(c.state.ho === 'ok' ? 'You accepted. It’s on your board.' : 'You declined. Marcus was told.', 'ok') : `<div class="acts"><button type="button" class="btn" data-flow-next data-set="ho=no">Decline</button><button type="button" class="btn primary" data-flow-next data-set="ho=ok">Accept</button></div>`}</div>`)
);
R['PTL-01'] = flow(
  c => SH(`<div class="hero"><h3>Good morning, Dana</h3></div>`, { items: [['Dashboard', 210], ['Browser', 160], ['Notes', 40], ['Portal', 215, '<i class="udot"></i>']], on: 'Dashboard', nxOn: 'Portal' }),
  c => P('home', 'Good morning, Dana', `${g(2, [card(`<h6>Halcyon Works</h6>${kv([['People', '58'], ['Workspaces', '3'], ['Your role', 'Member']])}`), card(`<h6>Approvals</h6><b class="big">4</b><p class="mut small">waiting for an approver</p>`)])}<div class="cd"><h6>What needs me</h6>${needs(false)}</div>`, { act: nx('Jump to a section', '') }),
  c => P('home', 'Good morning, Dana', `<div class="cd"><h6>What needs me</h6>${needs(true)}</div><p class="mut small">Each row opens its section: Projects, Messages, Check-ins.</p>`)
);
R['PTL-02'] = flow(
  c => P('messages', 'Messages', `<div class="empty"><h5>Pick a conversation</h5><p class="mut">Channels, DMs and hand-offs are here.</p>${nx('Open the list')}</div>`),
  c => P('messages', 'Messages', `${pk(c, 'kind', [['all', 'All'], ['ch', 'Channels'], ['dm', 'DMs']], 'all')}<input class="in" aria-label="Search messages" placeholder="Search messages"> ${lst([{ a: av('#'), t: '#atlas-release', s: 'Marcus: “@Dana can you review…”', r: '<b class="ub">2</b>', nx: true }, { a: av('Ines Ferreira'), t: 'Ines Ferreira', s: 'Thanks for the numbers.', r: '<small>Mon</small>' }, { a: av('#'), t: '#platform', s: 'Tomasz: build is green' }])}`),
  c => P('messages', '#atlas-release', `${msg('Tomasz Wren', 'Staging is ready for the checklist.', { at: '09:20' })}${msg('Marcus Lee', 'Great. @Dana can you review it today?')}<div class="composer"><input class="in" aria-label="Message" placeholder="Message #atlas-release"></div>`, { act: nx('Scroll up', '') }),
  c => P('messages', '#atlas-release', `<button type="button" class="btn ghost">Load earlier messages</button>${msg('Priya Nair', 'Retro notes are in Shared.', { at: 'Tue 16:02' })}${msg('Aiko Tanaka', 'Live: a new message just arrived', { cls: 'live', at: 'now' })}${msg('You', 'On it', { me: 1, st: '⏱ Waiting to send. You’re offline, it sends when you reconnect.' })}`, { act: nx('Write a mention', '') }),
  c => P('messages', '#atlas-release', `${msg('You', '@Priya Nair can you check the roadmap?', { me: 1, st: 'Sent. Priya gets a mention.' })}<div class="composer"><input class="in" aria-label="Message" value="@Pri"><div class="pop inl" role="listbox">${row({ a: av('Priya Nair'), t: 'Priya Nair', s: 'Admin · Platform', on: true })}</div></div>`)
);
R['PTL-03'] = flow(
  c => P('messages', 'New message', `${fld(c, 'to', 'To', 'mara@riverbend.example')}<p>${pl('Outside Halcyon Works', 'warn')}</p>${ta(c, 'body', 'Message', 'Hi Mara, here is the agenda for Thursday.', 3)}`, { act: nx('Send', '') }),
  c => P('messages', 'Sending outside', `<div class="route"><span class="pl info">Halcyon portal</span><i>→ signed →</i><span class="pl">Riverbend portal</span><i>→</i><span class="pl">${e(val(c, 'to', 'mara@riverbend.example'))}</span></div><p class="mut small">Federation sends the message portal to portal, signed. Nothing else leaves.</p>`, { act: nx('Continue', 'ghost') }),
  c => P('messages', 'To ' + e(val(c, 'to', 'mara@riverbend.example')), `${msg('You', e(val(c, 'body', 'Hi Mara, here is the agenda for Thursday.')), { me: 1, st: 'Sent ✓ · Delivered to Riverbend ✓ · Not read yet' })}`)
);
R['PTL-04'] = flow(
  c => P('projects', 'Projects', `<p class="mut">Loading your projects…</p>`, { act: nx('Open Projects', '') }),
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.map(p => pcard(p)).join('')}</div><p class="mut small">Progress and overdue counts are for the whole project; “mine” is your share.</p>`, { act: nx('Open one', '') }),
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.map((p, i) => pcard(p, { nx: i === 0 })).join('')}</div><div class="acts">${pl('Sheet', 'info')} ${pl('Board')}</div>`)
);
const psheet = o => `<div class="stack"><div class="g3">${stat('12', 'open tasks')}${stat('2', 'overdue', 'bad')}${stat('5', 'members')}</div>${g(2, [card(`<h6>Open tasks</h6>${lst([{ t: 'Write launch notes', s: 'Dana · Fri' }, { t: 'Run load test', s: 'Tomasz · overdue 2 d', r: pl('Overdue', 'err') }])}`), card(`<h6>Milestones</h6>${lst([{ t: 'Beta', s: '12 Dec', r: pl('On track', 'ok') }, { t: 'Launch', s: '20 Jan', r: pl('At risk', 'warn') }])}`)])}${o.edit ? `<div class="cd">${fld({ state: {} }, 'pn', 'Project name', 'Atlas')}${fld({ state: {} }, 'pd', 'Summary', 'Platform launch')}${nx('Save header', '')}</div>` : ''}</div>`;
R['PTL-05'] = flow(
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.map((p, i) => pcard(p, { nx: i === 0 })).join('')}</div>`),
  c => P('projects', 'Atlas', psheet({}), { sub: 'Platform · 5 members · check-in due Friday', act: nx('Edit as manager', '') }),
  c => P('projects', 'Atlas', psheet({ edit: true }), { me: 'Priya Nair', role: 'Manager' })
);
const phome = hl => `<div class="stack"><div class="cd ${hl === 1 ? 'hl' : ''}"><h6>What the team is working on</h6>${lst([{ a: av('Tomasz Wren'), t: 'Load test for staging', s: 'In progress' }, { a: av('Aiko Tanaka'), t: 'Rollback script', s: 'Review' }])}</div><div class="cd ${hl === 2 ? 'hl' : ''}"><h6>What needs me</h6>${lst([{ t: 'Review the launch checklist', s: 'Due today' }])}</div><div class="cd ${hl === 3 ? 'hl' : ''}"><h6>Evidence</h6><div class="acts">${pl('Board')} ${pl('Notes')} ${pl('Packets')}</div></div></div>`;
R['PTL-06'] = flow(
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.map((p, i) => pcard(p, { nx: i === 0 })).join('')}</div>`),
  c => P('projects', 'Atlas', `<div class="chips"><span class="chip on">Home</span><span class="chip">Sheet</span><span class="chip">Search</span></div>${phome(0)}`, { act: nx('Read the team’s work', '') }),
  c => P('projects', 'Atlas · Home', phome(1), { act: nx('What needs me', '') }),
  c => P('projects', 'Atlas · Home', phome(2), { act: nx('Open evidence', '') }),
  c => P('projects', 'Atlas · Home', phome(3) + `<div class="acts">${nx('Open Board', '')}</div>`)
);
const cal = (mini) => `<div class="cal${mini ? ' agenda' : ''}"><div class="mon">December</div>${[['5', 'Beta cut', 'ok', 'On track: 2 tasks left'], ['12', 'Beta ships', 'ok', 'On track'], ['20', 'Launch review', 'warn', 'At risk: 2 tasks overdue'], ['9 Jan', 'Docs freeze', 'err', 'Late: blocked on legal']].map(([d, t, k, h]) => `<div class="ev ${k}"><b>${d}</b><span>${t}<small>${h}</small></span></div>`).join('')}</div>`;
R['PTL-07'] = flow(
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.map(p => pcard(p)).join('')}</div>`, { act: nx('Roadmap', '') }),
  c => P('projects', 'Roadmap', `<div class="chips"><span class="chip">Projects</span><span class="chip on">Roadmap</span></div><p class="mut">By target date.</p>`, { act: nx('See the calendar', '') }),
  c => P('projects', 'Roadmap', cal(false), { act: nx('Make it narrow', '') }),
  c => P('projects', 'Roadmap', `<div class="narrowbox">${cal(true)}<p class="mut small">Under 640 px the calendar becomes a dated agenda.</p></div>`, { narrow: 1 })
);
const hits = (o = {}) => lst([{ a: pl('Task', 'info'), t: 'Run load test', s: 'Atlas › Board › In progress' }, { a: pl('Note', ''), t: 'Launch notes (draft)', s: 'Atlas › Notes › Launch' }, { a: pl('Packet', 'warn'), t: 'Evidence packet: staging checks', s: 'Atlas › Packets › Release 1' }]);
R['PTL-08'] = flow(
  c => P('projects', 'Atlas', psheet({}), { act: nx('Search tab', '') }),
  c => P('projects', 'Atlas · Search', `<div class="chips"><span class="chip">Home</span><span class="chip">Sheet</span><span class="chip on">Search</span></div><input class="in" aria-label="Search this project" placeholder="Search this project" data-k="ps" value="${e(val(c, 'ps', 'load test'))}">`, { act: nx('Search', '') }),
  c => P('projects', 'Atlas · Search', `<p class="mut">3 results for “${e(val(c, 'ps', 'load test'))}”</p>${hits()}`, { act: nx('Where from?', '') }),
  c => P('projects', 'Atlas · Search', `<p class="mut">Every hit says where it came from</p>${hits()}`)
);
R['PTL-09'] = flow(
  c => P('shared', 'Shared and skills', `<p class="mut">Opening…</p>`, { act: nx('Open Shared', '') }),
  c => P('shared', 'Shared and skills', g(2, [card(`<h6>Shared by teammates</h6>${lst([{ t: 'Atlas retro snapshot', s: 'Priya · 2 d ago' }, { t: 'Release checklist', s: 'Tomasz · Mon' }])}`), card(`<h6>Skills your agent has</h6>${lst([{ t: 'Write release notes', s: 'From Platform' }, { t: 'Review a PR', s: 'From Halcyon Works' }])}`)]), { act: nx('Pin or open', '') }),
  c => P('shared', 'Shared and skills', `${lst([{ t: 'Atlas retro snapshot', s: 'Priya · 2 d ago', r: done('Pin', 'Pinned ✓') }, { t: 'Release checklist', s: 'Tomasz · Mon', r: lk('Open', false) }])}${toast('Pinned to your Dashboard', '')}`)
);
R['PTL-10'] = flow(
  c => P('knowledge', 'Knowledge', `<p class="mut">Organisation knowledge lives in a git repository.</p>`, { act: nx('Open Knowledge', '') }),
  c => P('knowledge', 'Knowledge', `${kv([['Repository', 'knowledge.halcyon.example'], ['Last refresh', '09:02 today'], ['Entries', '212 readable']])}${pl('Up to date', 'ok')}`, { act: nx('Read entries', '') }),
  c => P('knowledge', 'Knowledge', lst([{ a: '▤', t: 'Onboarding guide', s: 'Everyone' }, { a: '▤', t: 'Incident runbook', s: 'Platform only' }, { a: '⚿', t: 'Finance calendar', s: 'Finance Ops (ACCESS file)', r: pl('You can’t read this', 'warn') }]) + `<p class="mut small">Who can read an entry comes from the ACCESS files in the repository.</p>`, { act: nx('Refresh', '') }),
  c => P('knowledge', 'Knowledge', `${note('Refreshed just now: 3 entries changed.', 'ok')}${kv([['Last refresh', 'just now']])}`)
);
R['PTL-11'] = flow(
  c => P('releases', 'Release readiness', note('Release readiness is hidden in the public beta. Shown here for design.', 'info'), { act: nx('Open Releases', '') }),
  c => P('releases', 'Release readiness', lst([{ t: 'Atlas 1.0 record', s: '6 items · 4 done', r: pl('In review', 'warn'), nx: true }]), {}),
  c => P('releases', 'Atlas 1.0', tbl(['Sign-off', 'Who', 'Version seen', 'Hash seen'], [['Security', 'Marcus Lee', '1.0.0-rc3', '3f9a…c1d2'], ['QA', 'Aiko Tanaka', '1.0.0-rc3', '3f9a…c1d2'], ['Docs', 'Dana Okafor', pl('1.0.0-rc2 (old)', 'warn'), '81b0…77aa']]), { act: nx('Decision', '') }),
  c => P('releases', 'Atlas 1.0', `${note('Decision: <b>Ship</b> — recorded by Lena Brandt on 3 Dec. Read-only.', 'ok')}`)
);

R['PTL-13'] = flow(
  c => P('people', 'People', lst(PEOPLE.slice(0, 4).map((p, i) => ({ a: av(p[0]), t: p[0], s: p[1] + ' · ' + p[2], nx: i === 3 }))), {}),
  c => P('people', 'Tomasz Wren', `<div class="cd"><div class="det-h">${av('Tomasz Wren')}<div><h5>Tomasz Wren</h5></div></div>${kv([['Title', 'Senior engineer'], ['Manager', 'Priya Nair'], ['Reports', '—'], ['Teams', 'Platform, Atlas']])}</div>`, { act: nx('Edit as admin', '') }),
  c => P('people', 'Tomasz Wren', `<div class="cd">${fld(c, 'title', 'Title', 'Senior engineer')}${ff('Manager', '<select class="in" aria-label="Manager"><option>Aiko Tanaka</option></select>')}${note('Aiko Tanaka already reports to Tomasz Wren, so that would make a loop. Pick someone else.', 'err')}<p class="mut small">Anyone can change their own title; managers change only by an admin.</p></div>`, { me: 'Priya Nair', role: 'Admin' })
);

R['PTL-15'] = flow(
  c => P('workspaces', 'Workspaces', `<p class="mut">Loading…</p>`, { act: nx('Open Workspaces', '') }),
  c => P('workspaces', 'Workspaces', `<h6>Mine</h6>${lst([{ t: 'Product', s: '22 people', r: pl('Member', 'ok') }])}<h6>Available</h6>${lst([{ t: 'Platform', s: '14 people', r: pl('Needs access') }, { t: 'Finance Ops', s: '9 people', r: pl('Needs access') }])}`, { act: nx('Request or open', '') }),
  c => P('workspaces', 'Workspaces', `${lst([{ t: 'Product', s: 'Open', r: lk('Open', false) }, { t: 'Platform', s: 'Request goes to Priya Nair', r: done('Request access', 'Requested ✓') }])}${toast('Request sent to Priya Nair', '')}`)
);
R['PTL-16'] = flow(
  c => P('teambots', 'Team bots', `<p class="mut">Loading…</p>`, { act: nx('Open Team bots', '') }),
  c => P('teambots', 'Team bots', lst([{ a: ai(A.stand), t: 'Standup bot', s: 'Owner Aiko Tanaka · Platform can use', r: pl('You can use', 'ok') }, { a: ai({ n: 'R', h: 20 }), t: 'Release bot', s: 'Owner Marcus Lee · Security only', r: pl('Request', 'warn') }]), { act: nx('Use or request', '') }),
  c => P('teambots', 'Team bots', `${lst([{ a: ai(A.stand), t: 'Standup bot', s: 'Using it starts your 09:30 standup', r: done('Use', 'In use ✓') }, { a: ai({ n: 'R', h: 20 }), t: 'Release bot', s: 'Request goes to Marcus Lee', r: done('Request', 'Requested ✓') }])}`)
);
R['PTL-17'] = flow(
  c => P('compute', 'Shared compute', `<div class="g3">${stat('6 / 8', 'runners busy')}${stat('2', 'jobs queued')}${stat('Platform', 'your team')}</div>`, { act: nx('Submit a job', '') }),
  c => P('compute', 'New job', `<div class="cd">${fld(c, 'job', 'Job', 'Nightly build · atlas')}${ff('Pool', '<select class="in" aria-label="Pool"><option>Platform pool (shared)</option></select>')}${nx('Submit to pool')}</div>`),
  c => P('compute', 'Jobs', tbl(['Job', 'Team', 'Status', ''], [[e(val(c, 'job', 'Nightly build · atlas')), 'Platform', pl('Queued', 'warn'), done('Cancel', 'Cancelled')], ['Index docs', 'Product', pl('Running', 'ok'), '—']]) + `<p class="mut small">You can share or cancel only your own team’s jobs.</p>`)
);
R['PTL-18'] = flow(
  c => P('requests', 'My requests', `<p class="mut">Open My requests.</p>`, { act: nx('Open', '') }),
  c => P('requests', 'My requests', lst([{ t: 'Access to Platform', s: 'Workspace · 2 d ago', r: pl('Pending', 'warn') }, { t: 'Focus timer listing', s: 'Listing · 09:12', r: pl('Pending', 'warn') }, { t: 'New laptop', s: 'Device · Mon', r: pl('Approved', 'ok') }]), { act: nx('Open one', '') }),
  c => P('requests', 'Access to Platform', kv([['Asked', '1 Dec'], ['Decider', 'Priya Nair (admin)'], ['Status', pl('Pending', 'warn')], ['Note', 'No reason needed']]), { act: nx('What can I do?', '') }),
  c => P('requests', 'Access to Platform', `<div class="acts">${done('Withdraw', 'Withdrawn')}${done('Follow up', 'Priya was nudged ✓')}</div>`)
);
R['PTL-19'] = flow(
  c => P('controlroom', 'Run desk', `<p class="mut">Shared Agent runs across teams.</p>`, { act: nx('Open', '') }),
  c => P('controlroom', 'Run desk', tbl(['Run', 'Team', 'State', 'Needs'], [['Triage backlog', 'Platform', pl('Running', 'ok'), '—'], ['Q4 summary', 'Finance Ops', pl('Waiting', 'warn'), 'An approver'], ['Doc cleanup', 'Product', pl('Done', '')]]), { act: nx('Open one', '') }),
  c => P('controlroom', 'Q4 summary', `${kv([['State', 'Waiting for approval'], ['Needs', 'Approver: Marcus Lee']])}<div class="acts">${nx('Open run', '')}${done('Stop', 'Stopped')}</div>`)
);
R['PTL-20'] = flow(
  c => P('controlroom', 'Run desk', tbl(['Job', 'State'], [['Export ledger', pl('Blocked', 'err')]]), { act: nx('Open it', '') }),
  c => P('controlroom', 'Export ledger', note('Blocked: needs read access to the Finance Ops workspace. Platform can’t see it.', 'err'), { act: nx('Who was told?', '') }),
  c => P('controlroom', 'Export ledger', `<h6>Escalated to</h6>${lst([{ a: av('Ines Ferreira'), t: 'Ines Ferreira', s: 'Finance Ops lead · 10:02' }, { a: av('Priya Nair'), t: 'Priya Nair', s: 'Platform lead · 10:02' }])}`, { act: nx('Read the acknowledgement', '') }),
  c => P('controlroom', 'Export ledger', `${note('Ines: “Acknowledged. I’ll grant read access after the review.” Both teams see this.', 'ok')}`)
);
R['PTL-21'] = flow(
  c => P('projects', 'Atlas', `<div class="chips"><span class="chip on">Home</span><span class="chip">Document reviews</span></div>${phome(0)}`, { act: nx('Document reviews', '') }),
  c => P('projects', 'Document reviews', lst([{ t: 'Launch plan v4', s: '3 notes · latest revision', nx: true }, { t: 'Runbook', s: '1 note' }]), {}),
  c => P('projects', 'Launch plan v4', lst([{ a: av('Marcus Lee'), t: '“Clarify the rollback owner”', s: 'On page 3 · still in the latest revision', r: pl('Open', 'warn') }, { a: av('Dana Okafor'), t: '“Typo in the schedule”', s: 'Was page 5 · fixed in revision 4', r: pl('Fixed', 'ok') }]), { act: nx('Open in Reader', '') }),
  c => g(2, [card('<h6>Reader</h6><p class="mut">Launch plan v4.pdf · page 3 with the note in the margin.</p>'), card(`<h6>Text fallback</h6><p class="mut small">If Reader isn’t installed, the note and a quote appear as text.</p>`)])
);
R['PTL-22'] = flow(
  c => P('projects', 'Share with a partner', `<div class="cd"><h6>Origin preview</h6>${kv([['Who receives', 'Mara Quinn · Riverbend'], ['What leaves', 'Atlas retro snapshot (3 pages)'], ['Stays inside', 'Names of your teammates, task comments']])}</div>`, { act: nx('Share', '') }),
  c => P('projects', 'Shared with Riverbend', note('Shared. Mara can read the snapshot until 31 Dec.', 'ok'), { act: nx('Continue', 'ghost') }),
  c => P('projects', 'Partner review', `<div class="cd">${msg('Mara Quinn', 'Looks good. One question on page 2.', { at: 'Wed 11:04' })}<p class="mut small">The partner’s comments appear here.</p></div>`, { act: nx('Revoke access', '') }),
  c => P('projects', 'Partner review', `${note('Access revoked. Mara can no longer open the snapshot.', 'warn')}`)
);
R['PTL-23'] = flow(
  c => P('projects', 'Projects', lst([{ t: 'Harbor', s: 'You lost access', r: pl('Removed', 'err'), nx: true }]), {}),
  c => P('projects', 'Harbor', note('<b>Priya Nair</b> removed you from Harbor on 2 Dec at 16:20.', 'warn'), { act: nx('Decide', '') }),
  c => P('projects', 'Harbor', `<div class="acts">${nx('Request access again', '')}${nx('Dismiss', '')}</div>`),
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.filter(p => p[0] !== 'Harbor').map(p => pcard(p)).join('')}</div><p class="mut small">Harbor is gone from your list.</p>`)
);

/* ================= PORTAL: ADMIN SIDE ================= */
const ZONES = [['Product', 22, ['F', 'B', 'N'], 1], ['Platform', 14, ['F', 'T', 'S', 'B'], 2], ['Finance Ops', 9, ['F', 'R'], 1], ['Design', 8, ['F', 'C'], 0]];
const plan = (o = {}) => `<div class="plan" role="img" aria-label="Floor plan: ${ZONES.map(r => r[0] + ' ' + r[1] + ' people').join(', ')}">${ZONES.map(([n, p, apps, rq]) => `<div class="zone"><h6>${n}</h6><div class="ppl">${'<i></i>'.repeat(Math.min(p, 14))}</div><div class="rapps">${apps.map(a => `<i class="ai sm" style="--h:${hue(a)}">${a}</i>`).join('')}</div>${rq ? `<div class="reqs">${'<span class="rq"></span>'.repeat(rq)}</div>` : ''}</div>`).join('')}<div class="zone desk"><h6>Front desk</h6><p>${o.pend == null ? 4 : o.pend} waiting</p></div></div>`;
const dots = (n, hit) => `<div class="dotsg" role="img" aria-label="${hit} of ${n} members affected">${Array.from({ length: n }, (_, i) => `<i class="${i < hit ? 'hit' : ''}"></i>`).join('')}</div>`;
const memT = (o = {}) => tbl(['Member', 'Role', 'Joined', ''], MEMBERS.map(([n, r, m], i) => [who(n), o.sel && i === 2 ? `<select class="in sm" aria-label="Role for ${n}"><option>Member</option><option>Approver</option><option>Admin</option></select>` : r, '2025', o.btn && i === 2 ? lk('Change role') : '']));
const POL = (c, ed) => `<div class="pols"><p class="polp">Members may use <b>Ask</b> and <b>Read</b> modes.</p>
 <p class="polp">${ed ? tg(c, 'full', 'Allow Full mode', false) : ''} <span data-when="full=true" ${val(c, 'full', false) ? '' : 'hidden'}>Members may use <b>Full</b> mode without asking.</span><span data-when="full=false" ${val(c, 'full', false) ? 'hidden' : ''}>Full mode needs an <b>approver</b> each time.</span></p>
 <p class="polp">Agents may act only in <b>organisation workspaces</b>, and secrets are <b>${val(c, 'sec', true) ? 'blocked' : 'allowed'}</b> in prompts. ${ed ? tg(c, 'sec', 'Block secrets in prompts', true) : ''}</p></div>
 <div class="compiled"><small>Compiled rules</small><code data-when="full=false" ${val(c, 'full', false) ? 'hidden' : ''}>agent.allowFull = false</code><code data-when="full=true" ${val(c, 'full', false) ? '' : 'hidden'}>agent.allowFull = true</code><code>agent.allowAsk = true · agent.allowRead = true</code><code>data.blockSecretsInPrompts = ${val(c, 'sec', true)}</code></div>`;
const POLAREAS = ['Agent', 'Browser', 'Data and sync', 'Models', 'Devices', 'Publishing', 'Dashboard', 'Background', 'Top bar', 'Services', 'Notifications', 'Apps'];

R['PTL-24'] = flow(
  c => SH(`<div class="hero"><p class="mut">Portal</p></div>`, { items: [['Dashboard', 210], ['Portal', 215, '<b class="ub">4</b>']], nxOn: 'Portal' }),
  c => P('overview', 'Overview', `<div class="g3">${stat('58', 'members')}${stat('12', 'apps')}${stat('41', 'devices')}</div>${plan()}`, { act: nx('Look at pending', '') }),
  c => P('overview', 'Overview', `<div class="g3">${stat('4', 'approvals waiting', 'warn')}${stat('1', 'device waiting', 'warn')}${stat('OK', 'health')}</div>${lst([{ t: '2 listings, 1 agent request, 1 joint run', s: 'Oldest waiting 2 days', r: pl('Needs approvers', 'warn') }, { t: 'Gateway, SSO and SIEM', s: 'All reporting', r: pl('Healthy', 'ok') }])}`, { act: nx('Jump to a section', '') }),
  c => P('overview', 'Overview', `<div class="g3">${['Approvals', 'Devices', 'Catalog'].map(t => `<button type="button" class="pcard" data-flow-next><b>${t}</b><small>Open ${t.toLowerCase()}</small></button>`).join('')}</div>`)
);
R['PTL-25'] = flow(
  c => P('members', 'Members', memT(), { act: nx('Invite', '') }),
  c => P('members', 'Invite members', `<div class="cd">${fld(c, 'em', 'Email', 'ravi@halcyon.example', { type: 'email' })}${ff('Role', '<select class="in" aria-label="Role"><option>Member</option><option>Developer</option><option>Guest</option></select>')}${ff('Workspace', '<select class="in" aria-label="Workspace"><option>Product</option><option>Platform</option></select>')}${nx('Next')}</div>`),
  c => P('members', 'Invite members', `<div class="cd"><h6>How to send it</h6>${opts(c, 'how', [['mail', 'Email it', 'Portal mails ' + e(val(c, 'em', 'ravi@halcyon.example'))], ['link', 'Copy a link', 'Valid 7 days, one person']], 'mail')}${nx('Send invite')}</div>`),
  c => P('members', 'Invites', tbl(['Invitee', 'Role', 'State', ''], [[e(val(c, 'em', 'ravi@halcyon.example')), 'Member', pl('Pending', 'warn'), ''], ['jo@halcyon.example', 'Guest', pl('Pending', 'warn'), '']]), { act: nx('Manage one', '') }),
  c => P('members', 'Invites', tbl(['Invitee', 'State', ''], [[e(val(c, 'em', 'ravi@halcyon.example')), pl('Pending', 'warn'), `${done('Resend', 'Resent ✓')} ${done('Revoke', 'Revoked')}`]]))
);
R['PTL-26'] = flow(
  c => P('members', 'Members', memT({ btn: true }), { act: nx('Open Dana’s row', '') }),
  c => P('members', 'Members', memT({ sel: true }), { act: nx('Change role', '') }),
  c => P('members', 'Members', `${memT({ btn: true })}${note('Lena Brandt is the last owner. An owner can’t be demoted until another owner exists. Only owners can make owners.', 'err')}`, { act: nx('Continue', '') }),
  c => P('members', 'Members', memT(), { over: sheet('Make Dana Okafor an approver?', '', '<p>Dana will decide high-risk agent requests and review catalog items.</p>', bk('Cancel') + nx('Change role'), 440) })
);
R['PTL-27'] = flow(
  c => P('offboarding', 'Offboarding', `<p class="mut">Who is leaving?</p>${lst(PEOPLE.slice(2, 5).map(p => ({ a: av(p[0]), t: p[0], s: p[2] })))}`, { act: nx('Pick Ines Ferreira', '') }),
  c => P('offboarding', 'Offboarding', `${lst([{ a: av('Ines Ferreira'), t: 'Ines Ferreira', s: 'Finance Ops · last day 12 Dec', r: pl('Selected', 'info') }])}${nx('Preview what moves')}`),
  c => P('offboarding', 'What moves', g(3, [card(`<h6>2 bots</h6><p class="mut small">to Priya Nair (manager)</p>`), card(`<h6>14 tasks</h6><p class="mut small">to Lena Brandt</p>`), card(`<h6>3 workspaces</h6><p class="mut small">access ends on 12 Dec</p>`)]), { act: nx('Continue', '') }),
  c => P('offboarding', 'Offboard Ines Ferreira?', '', { over: sheet('Offboard Ines Ferreira?', '', '<p>Her bots and tasks move today. Her access ends at 18:00 on 12 Dec.</p>', bk('Cancel') + nx('Confirm', 'danger'), 460) }),
  c => P('offboarding', 'Offboarding', note('Done. Ines Ferreira’s access ended. Everything moved as previewed.', 'ok'))
);
const MATRIX = tbl(['', 'Owner', 'Admin', 'Approver', 'Developer', 'Member', 'Guest'], [['Manage roles', '✓', '', '', '', '', ''], ['Manage members and policies', '✓', '✓', '', '', '', ''], ['Decide approvals', '✓', '✓', '✓', '', '', ''], ['Publish apps', '✓', '✓', '✓', '✓', '', ''], ['Use org apps', '✓', '✓', '✓', '✓', '✓', 'limited']], 'matrix');
R['PTL-28'] = flow(
  c => P('groups', 'Groups and roles', `<p class="mut">Roles decide what people can do. Groups from your identity provider fill them.</p>`, { act: nx('Open', '') }),
  c => P('groups', 'Groups and roles', MATRIX, { act: nx('Identity groups', '') }),
  c => P('groups', 'Identity groups', tbl(['IdP group', 'Workspace', 'Role'], [['eng-platform', 'Platform', 'Developer'], ['finance', 'Finance Ops', 'Member'], ['contractors', 'Product', 'Guest']]), { act: nx('Change a mapping', '') }),
  c => P('groups', 'Identity groups', `${tbl(['IdP group', 'Workspace', 'Role'], [['contractors', 'Product', `<b>Guest → none</b>`]])}${note('<b>Preview:</b> 6 contractors lose access to Product. Nobody else changes.', 'warn')}${dots(58, 6)}`, { act: nx('Continue', '') }),
  c => P('groups', 'Identity groups', `${note('Applied. 6 people lost access to Product. The change is in the audit log.', 'ok')}`)
);
R['PTL-29'] = flow(
  c => P('adminws', 'Workspaces & projects', lst([{ t: 'Product', s: '22 people · 2 projects' }, { t: 'Platform', s: '14 people · 3 projects' }]), { act: nx('New', '') }),
  c => P('adminws', 'Workspaces & projects', lst([{ t: 'New workspace', a: '＋', nx: true }, { t: 'New project in Platform', a: '＋' }]), {}),
  c => P('adminws', 'New workspace', `${fld(c, 'wsn', 'Name', 'Design Studio')}<p class="mut small">Slug <code data-slug="wsn">${e(String(val(c, 'wsn', 'Design Studio')).toLowerCase().replace(/[^a-z0-9]+/g, '-'))}</code></p>${nx('Create')}`),
  c => P('adminws', e(val(c, 'wsn', 'Design Studio')), `<div class="cd"><h6>Add members</h6>${lst([{ a: av('Dana Okafor'), t: 'Dana Okafor', r: '<select class="in sm" aria-label="Role"><option>Admin</option></select>' }, { a: av('Kofi Mensah'), t: 'Kofi Mensah', r: '<select class="in sm" aria-label="Role"><option>Member</option></select>' }])}</div>`)
);
R['PTL-30'] = flow(
  c => P('adminws', 'Atlas · Project access', `<div class="cd"><p class="mut">Open Project access.</p></div>`, { act: nx('Open', '') }),
  c => P('adminws', 'Atlas · Project access', lst([{ a: av('Sam Ortiz'), t: 'Sam Ortiz', s: 'Guest · because he’s in group contractors' }, { a: av('Dana Okafor'), t: 'Dana Okafor', s: 'Member · Product workspace' }]), { act: nx('Remove Sam', '') }),
  c => P('adminws', 'Atlas · Project access', `<div class="g3">${card('<h6>Lost</h6><p>Sam’s access to Atlas</p>')}${card('<h6>Kept</h6><p>Sam’s access to Harbor</p>')}${card('<h6>Left behind</h6><p>2 tasks he finished</p>')}</div>`, { act: nx('Continue', '') }),
  c => P('adminws', 'Atlas · Project access', '', { over: sheet('Remove Sam Ortiz from Atlas?', '', '<p>He loses access now. Tasks he finished stay.</p>', bk('Cancel') + nx('Remove', 'danger'), 440) }),
  c => P('adminws', 'Atlas · Project access', note('Verified: Sam Ortiz can no longer open Atlas. The portal checked it.', 'ok'))
);
R['PTL-31'] = flow(
  c => P('adminws', 'Move Atlas', g(2, [card('<h6>Travels</h6><ul class="plain"><li>Tasks and boards</li><li>Notes and packets</li><li>Milestones</li></ul>'), card('<h6>Stays here</h6><ul class="plain"><li>People and roles</li><li>Audit log</li><li>Shared snapshots</li></ul>')]), { act: nx('Export', '') }),
  c => P('adminws', 'Bundle', `${kv([['File', 'atlas-2026-12-03.bundle'], ['Size', '14.2 MB'], ['Signed', 'Halcyon portal']])}${nx('Take to the other portal')}`),
  c => P('adminws', 'Import on Harbor portal', note('Imported Atlas: 118 tasks, 31 notes. People are added by invite.', 'ok'), { role: 'Admin' })
);
R['PTL-32'] = flow(
  c => P('policies', 'Policies', `<div class="chips">${POLAREAS.map((t, i) => `<span class="chip${i === 0 ? ' on' : ''}">${t}</span>`).join('')}</div><p class="mut">Policies apply to organisation workspaces on members’ devices.</p>`, { act: nx('Open Agent', '') }),
  c => P('policies', 'Agent policy · v3', `${POL(c, false)}<p class="mut small">Published 28 Nov by Priya Nair.</p>`, { act: nx('Edit', '') }),
  c => P('policies', 'Agent policy · draft', POL(c, true), { act: nx('Preview', '') }),
  c => P('policies', 'Agent policy · draft', `<div class="cd"><h6>Changes from v3</h6><code class="diff">${val(c, 'full', false) ? '+ agent.allowFull = true' : '  agent.allowFull = false'}</code><code class="diff">${val(c, 'sec', true) ? '  data.blockSecretsInPrompts = true' : '- data.blockSecretsInPrompts = true'}</code></div>`, { act: nx('See who it affects', '') }),
  c => P('policies', 'Agent policy · impact', `<div class="split">${card(`<h6>Admin: who it affects</h6><b class="big">${val(c, 'full', false) ? 41 : 0}</b> of 58 members${dots(58, val(c, 'full', false) ? 41 : 0)}`)}${card(`<h6>Member: what Dana sees</h6><p>${val(c, 'full', false) ? 'You can now use Full mode without asking.' : 'Nothing changes for you.'}</p>`)}</div>`, { act: nx('Publish', '') }),
  c => P('policies', 'Agent policy · v4', note('Published v4. Members’ Minis pick it up within a minute. <button type="button" class="lk">View audit entry</button>', 'ok'), { over: toast('Agent policy v4 published', '') })
);
R['PTL-33'] = flow(
  c => P('appsettings', 'App settings', lst([{ a: ai(A.board), t: 'Team board', s: '3 org settings', nx: true }, { a: ai(A.focus), t: 'Focus', s: '1 org setting' }]), {}),
  c => P('appsettings', 'Team board · org settings', tbl(['Setting', 'Value', 'Level'], [['Default columns', 'To do, Doing, Review, Done', pl('Org', 'info')], ['WIP limit', '5', pl('Org', 'info')], ['Template', 'Sprint', pl('Org', 'info')]]), { act: nx('Set one', '') }),
  c => P('appsettings', 'Team board · org settings', `<div class="cd">${fld(c, 'wip', 'WIP limit', '5', { type: 'number' })}${ff('Applies to', pk(c, 'lvl', [['org', 'Whole organisation'], ['ws', 'One workspace']], 'org'))}${nx('Save')}</div>`),
  c => P('appsettings', 'Team board · Platform', tbl(['Setting', 'Value', 'Level'], [['WIP limit', '8', pl('Platform override', 'warn')], ['Default columns', 'To do, Doing, Review, Done', pl('Inherited', '')]]), { act: nx('Reset', '') }),
  c => P('appsettings', 'Team board · Platform', tbl(['Setting', 'Value', 'Level'], [['WIP limit', val(c, 'wip', '5'), pl('Inherited', '')]]) + toast('Reset to inherited', ''))
);
R['PTL-34'] = flow(
  c => P('appsettings', 'Team board · board settings', `<div class="g2">${fld(c, 'bn', 'Board name', 'Atlas')}${ff('Template', '<select class="in" aria-label="Template"><option>Sprint</option></select>')}</div>`, { act: nx('Fields and columns', '') }),
  c => P('appsettings', 'Team board · columns', `<div class="cd">${lst(['To do', 'Doing', 'Review', 'Done'].map(t => ({ a: '⠿', t, s: t === 'Review' ? 'Custom field: Reviewer' : '' })))}</div>`, { act: nx('Choose level', '') }),
  c => P('appsettings', 'Team board · save', `<div class="cd">${pk(c, 'lvl2', [['org', 'Organisation'], ['ws', 'Platform'], ['pj', 'Atlas']], 'pj')}${nx('Save')}<p class="mut small">Saved at the chosen level; lower levels can still override it.</p></div>`)
);
R['PTL-35'] = flow(
  c => P('gateway', 'AI Gateway', `<p class="mut">Open Gateway.</p>`, { act: nx('Open', '') }),
  c => P('gateway', 'AI Gateway', `${tbl(['Provider', 'Status'], [['Anthropic', pl('Connected', 'ok')], ['Local (Ollama)', pl('Connected', 'ok')]])}${tbl(['Team', 'Budget', 'Used'], [['Platform', '$400', '$286'], ['Product', '$250', '$91'], ['Finance Ops', '$120', '$119']])}`, { act: nx('Decision log', '') }),
  c => P('gateway', 'Decision log', tbl(['When', 'Who', 'Model', 'Decision'], [['09:12', 'Aiko', 'sonnet', pl('Allowed', 'ok')], ['09:30', 'Ines', 'opus', pl('Over budget: held', 'warn')]]) + `<p class="mut small">Run reconciliation: 212 runs match their charges.</p>`, { act: nx('Members’ view', '') }),
  c => P('gateway', 'My AI spend', `${stat('$18.40', 'this month')}${bar(18)}<p class="mut small">Only you see your own spend. Admins see team totals.</p>`, { me: 'Dana Okafor', role: 'Member' })
);
R['PTL-36'] = flow(
  c => P('catalog', 'Catalog', lst([{ a: ai(A.board), t: 'Team board 2.3.0', s: 'Org listing', r: pl('Required', 'info') }, { a: ai(A.term), t: 'Terminal Buddy', s: 'Lumen Labs', r: pl('Suggested') }]), { act: nx('Manage', '') }),
  c => P('catalog', 'Catalog', lst([{ a: ai(A.term), t: 'Terminal Buddy', s: 'Lumen Labs', r: `${done('Block', 'Blocked')} ${bt('Unblock', 'ghost')}` }]) + `<p class="mut small">Blocking stops installs and updates for everyone.</p>`, { act: nx('Template defaults', '') }),
  c => P('catalog', 'Template defaults', lst([{ a: ai(A.board), t: 'Team board', r: pk(c, 'a1', [['req', 'Required'], ['sug', 'Suggested']], 'req') }, { a: ai(A.focus), t: 'Focus', r: pk(c, 'a2', [['req', 'Required'], ['sug', 'Suggested']], 'sug') }]), { act: nx('Publish template', '') }),
  c => P('catalog', 'Template', note('Template published. New members get Team board, and are offered Focus.', 'ok'))
);
R['PTL-37'] = flow(
  c => P('approvals', 'Approvals', `<p class="mut">4 waiting.</p>`, { act: nx('Open the queue', '') }),
  c => P('approvals', 'Approvals', `<div class="chips"><span class="chip on">Listings 2</span><span class="chip">Agent requests 1</span><span class="chip">Devices 1</span><span class="chip">Joint runs 0</span></div>${lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: 'Tomasz Wren · Platform', nx: true }, { a: ai(A.stand), t: 'Standup bot 0.4.1', s: 'Aiko Tanaka · Org' }])}`),
  c => P('approvals', 'Focus timer 0.1.0', `<div class="split"><div class="cd"><h6>Scan</h6>${pl('✓ Signature valid', 'ok')}</div><div class="cd">${touch({ n: 'x', caps: ['kv'], d: {} }, { sm: true, add: ['ntf'] })}</div></div>`, { act: nx('Decide', '') }),
  c => P('approvals', 'Focus timer 0.1.0', `<div class="cd">${ff('Reason', '<input class="in" aria-label="Reason" placeholder="Required when sending back">')}<div class="acts">${nx('Send back', '')}${nx('Approve')}</div></div>`)
);
R['PTL-38'] = flow(
  c => P('devices', 'Devices', tbl(['Device', 'Owner', 'State'], [['MacBook Pro · Dana', 'Dana Okafor', pl('Approved', 'ok')], ['Linux box · Kofi', 'Kofi Mensah', pl('Waiting', 'warn')]]), { act: nx('Open pending', '') }),
  c => P('devices', 'Pending devices', lst([{ a: '▭', t: 'Linux box · Kofi', s: 'Mini 1.8.2 · disk encrypted · seen 09:50' }]), { act: nx('Decide', '') }),
  c => P('devices', 'Pending devices', `${lst([{ a: '▭', t: 'Linux box · Kofi', s: 'Mini 1.8.2 · disk encrypted', r: `${done('Approve', 'Approved ✓')} ${bt('Revoke', 'ghost')}` }])}`, { act: nx('See the audit', '') }),
  c => P('audit', 'Audit log', tbl(['When', 'Who', 'Event'], [['10:04', 'Priya Nair', 'Approved device “Linux box · Kofi”']]))
);
const AUD = tbl(['When', 'Actor', 'Area', 'Event'], [['10:04', 'Priya Nair', 'Devices', 'Approved a device'], ['09:12', 'Marcus Lee', 'Catalog', 'Approved Focus timer 0.1.0'], ['09:02', 'System', 'Knowledge', 'Refreshed repository']]);
R['PTL-39'] = flow(
  c => P('audit', 'Audit log', AUD, { act: nx('Filter', '') }),
  c => P('audit', 'Audit log', `<div class="chips"><span class="chip on">Actor: Priya Nair</span><span class="chip on">Area: Devices</span><span class="chip">Last 7 days</span></div>${tbl(['When', 'Actor', 'Event'], [['10:04', 'Priya Nair', 'Approved a device']])}`, { act: nx('Open the event', '') }),
  c => P('audit', 'Event', `${code(['{ "action": "device.approve", "actor": "priya", "device": "linux-kofi", "at": "2026-12-03T10:04Z" }'])}`, { act: nx('Export CSV', '') }),
  c => P('audit', 'Audit log', AUD, { over: toast('Downloaded audit-2026-12-03.csv · 3 rows', '') })
);
R['PTL-40'] = flow(
  c => P('organisation', 'Organisation', lst([{ t: 'Single sign-on', s: 'OIDC' }, { t: 'SIEM webhook', s: 'Send audit events out' }, { t: 'Federation', s: 'Talk to other portals' }]), { act: nx('Set up SSO', '') }),
  c => P('organisation', 'SSO (OIDC)', `${fld(c, 'iss', 'Issuer', 'https://login.halcyon.example', { mono: 1 })}${fld(c, 'cid', 'Client ID', 'mini-portal')}<p class="mut small">Redirect: portal.halcyon.example/auth/callback</p>`, { act: nx('Next: SIEM', '') }),
  c => P('organisation', 'SIEM webhook', `<div class="cd">${fld(c, 'wh', 'Webhook URL', 'https://siem.halcyon.example/ingest', { mono: 1 })}<div class="acts">${done('Send test event', 'Delivered ✓ 200')}</div>${tbl(['When', 'Result'], [['10:11', pl('200 OK', 'ok')], ['10:06', pl('503 retried', 'warn')]])}</div>`)
);
R['PTL-41'] = flow(
  c => P('organisation', 'Organisation', lst([{ t: 'Federation', s: 'Send and receive across portals', nx: true }]), {}),
  c => P('organisation', 'Federation', `${tg(c, 'fed', 'Federation on', true)}<p class="mut">Mail and direct messages between portals.</p>`, { act: nx('Peers', '') }),
  c => P('organisation', 'Federation', `${tbl(['Peer', 'Delivery', 'Policy'], [['riverbend.example', 'Signed ✓', 'Allow messages'], ['northshore.example', 'Signed ✓', 'Allow mail only']])}`, { act: nx('Test', '') }),
  c => P('organisation', 'Federation', `${note('Test message to riverbend.example: delivered, signature accepted.', 'ok')}`)
);
R['PTL-42'] = flow(
  c => P('organisation', 'Access reviews', `<div class="cd"><p>Check who can reach Platform.</p>${nx('Start review')}</div>`),
  c => P('organisation', 'Platform · access review', lst(PEOPLE.slice(0, 4).map(p => ({ a: av(p[0]), t: p[0], s: p[1], r: `${done('Keep', 'Kept ✓')} ${done('Remove', 'Remove')}` }))) + fld(c, 'why', 'Reason for removals', 'Left the team'), { act: nx('Decided all', '') }),
  c => P('organisation', 'Platform · access review', `<p>4 kept, 1 to remove. Close the review?</p>`, { act: nx('Close', '') }),
  c => P('organisation', 'Platform · access review', note('Closed. The portal removed 1 person: ' + e(val(c, 'why', 'Left the team')) + '. Everyone else keeps access.', 'ok'))
);
R['PTL-43'] = flow(
  c => P('jointruns', 'Joint runs', `<p class="mut">Work that needs two teams.</p>`, { act: nx('Propose', '') }),
  c => P('jointruns', 'Propose a joint run', `${fld(c, 'jr', 'Run', 'Reconcile Q4 spend')}${ff('With team', '<select class="in" aria-label="Team"><option>Finance Ops</option></select>')}${nx('Propose')}`),
  c => P('jointruns', e(val(c, 'jr', 'Reconcile Q4 spend')), `${lst([{ a: av('Priya Nair'), t: 'Platform · Priya Nair', r: pl('Allowed once', 'ok') }, { a: av('Ines Ferreira'), t: 'Finance Ops · Ines Ferreira', r: done('Allow once', 'Allowed once ✓') + ' ' + done('Allow for this task', 'Allowed for this task ✓') + ' ' + done('Don’t allow', 'Not allowed') }])}`, { act: nx('Continue', '') }),
  c => P('jointruns', e(val(c, 'jr', 'Reconcile Q4 spend')), tbl(['Attempt', 'Result'], [['#1', pl('Failed: missing ledger', 'err')], ['#2', pl('Succeeded', 'ok')]]), { act: nx('Wrap up', '') }),
  c => P('jointruns', e(val(c, 'jr', 'Reconcile Q4 spend')), `<div class="acts">${done('Reconcile', 'Reconciled ✓')}${done('Cancel', 'Cancelled')}</div>`)
);
R['PTL-44'] = flow(
  c => P('server', 'Server', `<p class="mut">You run this portal.</p>`, { me: 'Lena Brandt', role: 'Operator', act: nx('Open Server', '') }),
  c => P('server', 'Server', tbl(['Org', 'Members', 'Storage'], [['Halcyon Works', '58', '4.1 GB'], ['Riverbend', '23', '1.2 GB']]), { me: 'Lena Brandt', role: 'Operator', act: nx('Export health', '') }),
  c => P('server', 'Server', `${term(['$ GET /admin/health', '{ "db": "ok", "queue": 0, "orgs": 2 }'])}${toast('Health exported', '')}`, { me: 'Lena Brandt', role: 'Operator', act: nx('Block a version', '') }),
  c => P('server', 'Block a package version', fld(c, 'pv', 'Package', 'com.lumen.terminal-buddy 1.0.0', { mono: 1 }), { me: 'Lena Brandt', role: 'Operator', over: sheet('Block it everywhere?', '', `<p>${e(val(c, 'pv', 'com.lumen.terminal-buddy 1.0.0'))} will be blocked for every organisation on this server.</p>`, bk('Cancel') + nx('Block everywhere', 'danger'), 460) })
);
R['PTL-45'] = flow(
  c => P('approvals', 'Portal island', `<div class="cd"><p class="mut">The Portal publishes a small view for the top bar.</p></div>`, { act: nx('Show it', '') }),
  c => `<div class="topbar"><span>Mini</span><button type="button" class="isl" data-flow-next>◆ 4 to approve</button></div><p class="mut">The count of pending approvals sits in the top bar.</p>`,
  c => `<div class="topbar"><span>Mini</span><button type="button" class="isl on" data-flow-next>◆ 4 to approve</button></div><p class="mut">Click it.</p>`,
  c => P('approvals', 'Approvals', lst([{ a: ai({ n: 'F', h: 215 }), t: 'Focus timer 0.1.0', s: 'Tomasz Wren' }]), { me: 'Priya Nair' })
);
R['PTL-46'] = flow(
  c => `<div class="split"><div class="cd"><h6>640 px or wider</h6><p class="mut small">Section list beside the content.</p></div><div class="narrowbox"><h6>Narrower than 640 px</h6><p class="mut small">The pane is narrow now.</p></div></div>${nx('Narrow the Portal')}`,
  c => P('home', 'Portal', lst(SEC.org.slice(0, 6).map(([i, t]) => ({ t, r: '›', nx: i === 'projects' }))), { narrow: 1 }),
  c => P('projects', 'Projects', `<div class="pcards">${PROJ.slice(0, 2).map(p => pcard(p)).join('')}</div>`, { narrow: 1, act: nx('Roadmap', '') }),
  c => P('projects', 'Roadmap', cal(true), { narrow: 1, act: nx('Back', '') }),
  c => P('home', 'Portal', lst(SEC.org.slice(0, 6).map(([i, t]) => ({ t, r: '›' }))), { narrow: 1 })
);
R['PTL-47'] = flow(
  c => P('adminws', 'Platform · publish as kit', `<div class="cd"><p>Share this workspace’s apps, settings and boards as a starting point.</p>${nx('Publish kit v1')}</div>`),
  c => P('adminws', 'Platform kit', tbl(['Version', 'Notes', 'Adopted by'], [['v2', 'Adds Standup bot', '2 workspaces'], ['v1', 'First kit', '5 workspaces']]), { act: nx('See adoption', '') }),
  c => P('workspaces', 'Platform kit v2', note('A new version is available for your workspace. <button type="button" class="lk">Adopt update</button>', 'info'), { act: nx('Adopt', '') })
);

const tplRows = c => lst([{ a: ai(A.board), t: 'Team board', r: pk(c, 'ta', [['req', 'Required'], ['sug', 'Suggested']], 'req') }, { a: ai(A.focus), t: 'Focus', r: pk(c, 'tb', [['req', 'Required'], ['sug', 'Suggested']], 'sug') }, { a: ai(A.reader), t: 'Reader', r: pk(c, 'tc', [['req', 'Required'], ['sug', 'Suggested'], ['no', 'None']], 'no') }]);
R['PTL-49'] = flow(
  c => P('catalog', 'Catalog', lst([{ t: 'Org listings', s: '12 apps' }, { t: 'Template', s: 'What new members get', nx: true }]), {}),
  c => P('catalog', 'Template', `<p class="mut">Choose what new members get.</p>`, { act: nx('Mark apps', '') }),
  c => P('catalog', 'Template', tplRows(c), { act: nx('Preview', '') }),
  c => P('catalog', 'Template · preview', `<div class="cd"><h6>A new member gets</h6>${lst([{ a: ai(A.board), t: 'Team board', s: 'Installed for them', r: pl(val(c, 'ta', 'req') === 'req' ? 'Required' : 'Offered', 'info') }, { a: ai(A.focus), t: 'Focus', s: val(c, 'tb', 'sug') === 'req' ? 'Installed for them' : 'Offered, not installed' }])}</div>`, { act: nx('Save', '') }),
  c => P('catalog', 'Template', note('Saved as v5.', 'ok'), { act: nx('Continue', 'ghost') }),
  c => P('catalog', 'Template', note('It applies to the next person who joins. People already in keep what they have.', 'info'))
);
R['PTL-50'] = flow(
  c => P('overview', 'Admin', `<div class="cd"><p class="mut">Knowledge is not connected yet.</p></div>`, { act: nx('Open Knowledge', '') }),
  c => P('knowledge', 'Knowledge', `<div class="empty"><h5>No repository</h5>${nx('Connect a git repository')}</div>`, { role: 'Admin', me: 'Priya Nair' }),
  c => P('knowledge', 'Connect a repository', `${pk(c, 'conn', [['https', 'https'], ['ssh', 'ssh'], ['local', 'Local folder']], 'ssh')}${fld(c, 'repo', 'Repository', 'git@git.halcyon.example:wiki/knowledge.git', { mono: 1 })}`, { me: 'Priya Nair', act: nx('Next', '') }),
  c => P('knowledge', 'SSH key', `${fld(c, 'key', 'Key file name', 'knowledge_deploy_ed25519', { mono: 1 })}<p class="mut small">Only the file name is stored. The key stays in ~/.ssh.</p>`, { me: 'Priya Nair', act: nx('Connect', '') }),
  c => P('knowledge', 'Knowledge', `${kv([['Repository', e(val(c, 'repo', 'git@git.halcyon.example:wiki/knowledge.git'))], ['Entries', '212 read']])}${note('2 files skipped: too large. 1 fault: ACCESS file has a typo on line 4.', 'warn')}`, { me: 'Priya Nair', act: nx('Refresh', '') }),
  c => P('knowledge', 'Knowledge', note('Refreshed. 213 entries. 1 fault left.', 'ok'), { me: 'Priya Nair' })
);

/* ---------- live helpers for PTL-12, PTL-14, PTL-48 ---------- */
const RED = () => !!(window.hub && window.hub.reduced);
const ab = (l, a, c, x) => `<button type="button" class="btn ${c || ''}" data-a="${a}" ${x || ''}>${l}</button>`;
const aseg = (g, opts, cur, lab) => `<div class="seg" role="group" aria-label="${e(lab || g)}">${opts.map(([v, t]) => `<button type="button" data-a="${g}:${v}" aria-pressed="${String(v) === String(cur)}">${e(t)}</button>`).join('')}</div>`;
const alive = (ctx, build, onAct, o) => {
  o = o || {};
  ctx.after(root => {
    const box = root.querySelector('[data-lv]'); if (!box) return;
    let last = '';
    const paint = () => { box.innerHTML = build(); const f = last && box.querySelector('[data-a="' + last + '"]'); if (f && f.focus) f.focus(); last = ''; if (o.after) o.after(box, paint); };
    box.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('[data-a]'); if (!b || b.disabled) return; last = b.getAttribute('data-a'); if (onAct(last, b, paint, box) !== false) paint(); else last = ''; });
    if (o.setup) o.setup(box, paint, v => { last = v; });
    if (o.after) o.after(box, paint);
  });
  return `<div data-lv class="x-lv">${build()}</div>`;
};
const reg = (id, n, fn) => { fn.n = n; R[id] = fn; };

/* ---------- scoped CSS for the live Portal flows (PTL-12, PTL-14, PTL-48) ---------- */
if (typeof document !== 'undefined' && document.head) { const stp = document.createElement('style'); stp.setAttribute('data-portal-live', ''); stp.textContent = `
.x-lv{display:contents}.x-lv [hidden]{display:none!important}
.x12-bar,.x14-top{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.x12-c{display:inline-flex;gap:5px;align-items:center;font-size:12px;color:var(--ink-2)}
.x12-s{position:relative}
.x12-main{min-width:0}
.x12-tree,.x12-tree ul{list-style:none;margin:0;padding:0}.x12-tree ul{margin-left:22px;border-left:1px solid var(--hair);padding-left:10px}
.x12-row{display:flex;align-items:center;gap:6px;margin:3px 0}
.x12-n{display:inline-flex;align-items:center;gap:8px;padding:5px 10px;border:1px solid var(--hair);border-radius:10px;background:var(--surface);font:inherit;color:inherit;text-align:left;cursor:pointer}
.x12-n span{display:grid;line-height:1.25}.x12-n small{color:var(--muted);font-size:11px}
.x12-n:hover{border-color:var(--accent)}.x12-n.on{background:var(--accent-wash);border-color:var(--accent)}.x12-n.bot{border-style:dashed}
.x12-n.dim,.x12-g.dim{opacity:.3}
.x12-t{border:1px solid var(--hair);background:var(--surface);border-radius:999px;font:600 11px/1 var(--font);padding:4px 7px;color:var(--ink-2);cursor:pointer}
.x12-bots{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px;padding-top:10px;border-top:1px dashed var(--hair)}
.x12-g{cursor:pointer}.x12-g:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.x12-svg{max-height:260px}
.x14{display:flex;gap:12px;align-items:flex-start}.x14-c{flex:1;min-width:0;display:grid;gap:8px}
.x14-cv{border:1px solid var(--hair);border-radius:12px;background:var(--surface);overflow:hidden;touch-action:none}
.x14-svg{display:block;width:100%;height:auto;max-height:300px;color:var(--ink);cursor:grab;user-select:none}.x14-svg:active{cursor:grabbing}
.x14-svg:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.x14-svg path{stroke-width:1.5}.x14-svg path.hot{stroke:var(--accent);stroke-opacity:1}.x14-svg path.own{stroke-dasharray:4 3}
.x14-n{cursor:pointer}.x14-n circle,.x14-n rect{fill:var(--surface);stroke:currentColor;stroke-opacity:.45;stroke-width:1.4}
.x14-n text{font-size:10px;fill:currentColor;font-family:var(--font);pointer-events:none}.x14-n .nl{opacity:.65;font-size:9px}
.x14-n.f circle,.x14-n.f rect{fill:var(--accent-wash);stroke:var(--accent);stroke-opacity:1}
.x14-n.dim{opacity:.3}.x14-n.drop circle{stroke:var(--accent);stroke-width:3;stroke-opacity:1}
.x14-n:focus-visible{outline:none}.x14-n:focus-visible circle,.x14-n:focus-visible rect{stroke:var(--accent);stroke-width:3;stroke-opacity:1}
.x14-ctl{display:flex;gap:4px;align-items:center;flex-wrap:wrap}.x14-who{display:inline-flex;gap:6px;align-items:center;margin-left:auto;font-size:12px;color:var(--ink-2)}
.x14-dock{width:220px;flex:none;border:1px solid var(--hair);border-radius:12px;background:var(--surface);padding:12px;display:grid;gap:10px}
.x14-dock h5{margin:0}.x14-a{display:flex;gap:6px;flex-wrap:wrap}.x14-err{color:var(--err)}
.x14-h{margin:0}
@media (max-width:560px){.x14{flex-direction:column}.x14-dock{width:auto;align-self:stretch}}
.x48{display:grid;gap:10px}
.x48-strip{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:8px 10px;border:1px solid var(--hair);border-radius:10px;background:var(--surface-2)}
.x48-strip .sp{flex:1}.x48-age{font-variant-numeric:tabular-nums;color:var(--ink-2);font-size:12px}
.x48-row-new{animation:x48in .9s ease-out}.x48-row-new .rw,.rw.x48-new{background:var(--accent-wash)}
.x48-log{margin:0;padding:8px 10px;border:1px solid var(--hair);border-radius:10px;background:var(--surface-2);font:11.5px/1.6 var(--mono,ui-monospace,monospace);list-style:none;display:grid;gap:1px;max-height:116px;overflow:auto}
.x48-log li.ig{color:var(--muted)}.x48-log li.ap{color:var(--ink)}
.x48-ev{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.x48-hd{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
@keyframes x48in{from{background:var(--accent-wash)}to{background:transparent}}
@media (prefers-reduced-motion:reduce){.x48-row-new{animation:none}}
`; document.head.appendChild(stp); }

/* ===== PTL-12: People as list, org chart and network, with search and a person sheet ===== */
const PP_MGR0 = { 'Lena Brandt': '', 'Priya Nair': 'Lena Brandt', 'Marcus Lee': 'Lena Brandt', 'Dana Okafor': 'Lena Brandt', 'Ines Ferreira': 'Lena Brandt', 'Tomasz Wren': 'Priya Nair', 'Aiko Tanaka': 'Priya Nair', 'Sam Ortiz': 'Dana Okafor' };
const PP_INFO = { 'Lena Brandt': ['Owner', 'Leadership', 'lena@halcyon.example'], 'Priya Nair': ['Admin', 'Platform', 'priya@halcyon.example'], 'Marcus Lee': ['Approver', 'Security', 'marcus@halcyon.example'], 'Dana Okafor': ['Member', 'Product', 'dana@halcyon.example'], 'Ines Ferreira': ['Member', 'Finance Ops', 'ines@halcyon.example'], 'Tomasz Wren': ['Developer', 'Platform', 'tomasz@halcyon.example'], 'Aiko Tanaka': ['Developer', 'Platform', 'aiko@halcyon.example'], 'Sam Ortiz': ['Guest', 'Harbor', 'sam@harbor.example'] };
const PP_BOTS = [['Standup bot', 'Aiko Tanaka', 'Platform', 'Weekdays 09:30'], ['Release bot', 'Marcus Lee', 'Security', 'On a release'], ['Finance helper', 'Ines Ferreira', 'Finance Ops', 'On request']];
const PP = S => S.pp = S.pp || { view: 'list', q: '', sel: 'Priya Nair', bots: true, lines: true, sheet: false, closed: {}, back: [] };
const ppKids = (n, m) => Object.keys(m).filter(k => m[k] === n);
const ppMatch = (s, name) => { const q = s.q.trim().toLowerCase(); if (!q) return true; const i = PP_INFO[name]; const b = PP_BOTS.find(x => x[0] === name); const hay = (name + ' ' + (i ? i[0] + ' ' + i[1] : b ? 'bot ' + b[1] + ' ' + b[2] : '')).toLowerCase(); return hay.indexOf(q) >= 0; };
const ppAll = s => Object.keys(PP_INFO).concat(s.bots ? PP_BOTS.map(b => b[0]) : []);
const ppSel = (s, n) => n === s.sel;
const ppList = s => { const names = ppAll(s).filter(n => ppMatch(s, n)); return names.length ? `<div class="rws" role="list" aria-label="People">${names.map(n => { const i = PP_INFO[n], b = PP_BOTS.find(x => x[0] === n); return `<button type="button" class="rw${ppSel(s, n) ? ' on' : ''}" role="listitem" data-a="sel:${e(n)}"><span class="rl">${b ? ai({ n: n, h: 95 }) : av(n)}</span><span class="rm"><b>${e(n)}</b><small>${b ? 'Bot · owner ' + e(b[1]) : e(i[0]) + ' · ' + e(i[1]) + (PP_MGR0[n] ? ' · reports to ' + e(PP_MGR0[n]) : '')}</small></span><span class="rr">${b ? pl('Bot', 'info') : i[0] === 'Guest' ? pl('Guest', 'warn') : ''}</span></button>`; }).join('')}</div>` : `<div class="cd"><b>No one matches “${e(s.q)}”</b><p class="mut small">Try a name, a team or a role.</p>${ab('Clear search', 'clear', 'sm')}</div>`; };
const ppNode = (s, n) => { const i = PP_INFO[n], dim = !ppMatch(s, n); return `<button type="button" class="x12-n${ppSel(s, n) ? ' on' : ''}${dim ? ' dim' : ''}" data-a="sel:${e(n)}" aria-pressed="${ppSel(s, n)}">${av(n)}<span><b>${e(n)}</b><small>${e(i[0])}</small></span></button>`; };
const ppTree = (s, n) => { const kids = ppKids(n, PP_MGR0), closed = s.closed[n]; return `<li><div class="x12-row">${ppNode(s, n)}${kids.length ? `<button type="button" class="x12-t" data-a="fold:${e(n)}" aria-expanded="${!closed}" aria-label="${closed ? 'Show' : 'Hide'} ${kids.length} reports of ${e(n)}">${closed ? '+' + kids.length : '−'}</button>` : ''}</div>${kids.length && !closed ? `<ul>${kids.map(k => ppTree(s, k)).join('')}</ul>` : ''}</li>`; };
const ppChart = s => `<ul class="x12-tree" role="tree" aria-label="Org chart">${ppTree(s, 'Lena Brandt')}</ul>${s.bots ? `<div class="x12-bots"><span class="mut small">Bots, under their owners:</span>${PP_BOTS.map(b => `<button type="button" class="x12-n bot${ppSel(s, b[0]) ? ' on' : ''}${ppMatch(s, b[0]) ? '' : ' dim'}" data-a="sel:${e(b[0])}">${ai({ n: b[0], h: 95 })}<span><b>${e(b[0])}</b><small>${e(b[1])}</small></span></button>`).join('')}</div>` : ''}`;
const PP_POS = { 'Lena Brandt': [160, 30], 'Priya Nair': [60, 90], 'Marcus Lee': [130, 90], 'Dana Okafor': [200, 90], 'Ines Ferreira': [265, 90], 'Tomasz Wren': [30, 150], 'Aiko Tanaka': [90, 150], 'Sam Ortiz': [200, 150], 'Standup bot': [90, 185], 'Release bot': [130, 150], 'Finance helper': [265, 150] };
const ppNet = s => { const names = ppAll(s), pos = n => PP_POS[n]; const lines = s.lines ? Object.keys(PP_MGR0).filter(k => PP_MGR0[k]).map(k => `<path d="M${pos(PP_MGR0[k])[0]} ${pos(PP_MGR0[k])[1]} L${pos(k)[0]} ${pos(k)[1]}"/>`).join('') + (s.bots ? PP_BOTS.map(b => `<path class="own" d="M${pos(b[1])[0]} ${pos(b[1])[1]} L${pos(b[0])[0]} ${pos(b[0])[1]}"/>`).join('') : '') : '';
  return `<svg class="net x12-svg" viewBox="0 0 320 205" role="group" aria-label="Network of people and bots. Each node is a button"><g stroke="currentColor" stroke-opacity=".3" fill="none">${lines}</g>${names.map(n => { const p = pos(n), bot = !PP_INFO[n]; return `<g class="x12-g${ppSel(s, n) ? ' f' : ''}${ppMatch(s, n) ? '' : ' dim'}" tabindex="0" role="button" aria-pressed="${ppSel(s, n)}" aria-label="${e(n)}${bot ? ', bot' : ', ' + e(PP_INFO[n][0])}" data-a="sel:${e(n)}">${bot ? `<rect x="${p[0] - 23}" y="${p[1] - 11}" width="46" height="22" rx="6"/>` : `<circle cx="${p[0]}" cy="${p[1]}" r="13"/>`}<text x="${p[0]}" y="${p[1] + 3.5}" text-anchor="middle">${e(n.split(' ').map(w => w[0]).slice(0, 2).join(''))}</text><text x="${p[0]}" y="${p[1] + 25}" text-anchor="middle" class="nl">${e(n.split(' ')[0])}</text></g>`; }).join('')}</svg>`; };
const ppToolbar = (s, step) => `<div class="x12-bar">${aseg('view', [['list', 'List'], ['chart', 'Org chart'], ['net', 'Network']], s.view, 'People view')}${step >= 2 ? `<label class="srch x12-s"><span class="sr">Search people</span><input class="in sm" data-pp="q" value="${e(s.q)}" placeholder="Search people, teams, roles" aria-label="Search people"></label>` : ''}<label class="x12-c"><input type="checkbox" data-a="bots" ${s.bots ? 'checked' : ''} aria-label="Show bots"> Bots</label>${s.view === 'net' ? `<label class="x12-c"><input type="checkbox" data-a="lines" ${s.lines ? 'checked' : ''} aria-label="Show reporting lines"> Reporting lines</label>` : ''}</div>`;
const ppSheet = s => { const n = s.sel, i = PP_INFO[n], b = PP_BOTS.find(x => x[0] === n);
  const body = b ? kv([['Owner', `<button type="button" class="lk" data-a="goto:${e(b[1])}">${e(b[1])}</button>`], ['Team', e(b[2])], ['Runs', e(b[3])]]) + `<p class="mut small">Bots belong to the team that owns them. Using one asks that team’s owner.</p>` : kv([['Role', e(i[0])], ['Email', e(i[2])], ['Teams', e(i[1])], ['Manager', PP_MGR0[n] ? `<button type="button" class="lk" data-a="goto:${e(PP_MGR0[n])}">${e(PP_MGR0[n])}</button>` : '—'], ['Reports', ppKids(n, PP_MGR0).map(k => `<button type="button" class="lk" data-a="goto:${e(k)}">${e(k)}</button>`).join(', ') || '—'], ['Bots owned', PP_BOTS.filter(x => x[1] === n).map(x => `<button type="button" class="lk" data-a="goto:${e(x[0])}">${e(x[0])}</button>`).join(', ') || '—']]) + (i[0] === 'Guest' ? note('Guests see only the projects they are invited to.', 'info') : '');
  return sheet(e(n), b ? 'Bot' : e(i[0]) + ' · ' + e(i[1]), body, `${s.back.length ? ab('Back to ' + e(s.back[s.back.length - 1]), 'sback', '') : ''}${ab('Close', 'closesheet', 'primary')}`, 420); };
const ppBody = (S, i) => { const s = PP(S);
  if (i === 0) return P('people', 'People', `<div class="g3">${stat('58', 'people')}${stat('4', 'bots')}${stat('6', 'teams')}</div>${lst(Object.keys(PP_INFO).slice(0, 3).map(n => ({ a: av(n), t: e(n), s: e(PP_INFO[n][0] + ' · ' + PP_INFO[n][1]) })))}<p class="mut small">Open People to switch between the list, the org chart and the network.</p>`, { act: nx('Open People', '') });
  const main = s.view === 'list' ? ppList(s) : s.view === 'chart' ? ppChart(s) : ppNet(s);
  const count = ppAll(s).filter(n => ppMatch(s, n)).length;
  const act = i === 1 ? nx('Search', '') : i === 2 ? nx('Open a person', '') : '';
  return P('people', 'People', `<div class="stack">${ppToolbar(s, i)}${i >= 2 && s.q ? `<p class="mut small" role="status">${count} match${count === 1 ? '' : 'es'} for “${e(s.q)}”</p>` : ''}<div class="x12-main">${main}</div></div>`, { act, over: i === 3 || s.sheet ? ppSheet(s) : '' });
};
reg('PTL-12', 4, ctx => { const S = ctx.state, i = ctx.index, s0 = PP(S); if (i === 3) s0.sheet = true;
  return alive(ctx, () => ppBody(S, i), (a) => { const s = PP(S); const [k, v] = [a.split(':')[0], a.split(':').slice(1).join(':')];
    if (k === 'view') s.view = v; else if (k === 'sel') { s.sel = v; if (i === 3) s.sheet = true; } else if (a === 'bots') s.bots = !s.bots; else if (a === 'lines') s.lines = !s.lines; else if (a === 'clear') s.q = '';
    else if (k === 'fold') s.closed[v] = !s.closed[v]; else if (k === 'goto') { s.back.push(s.sel); s.sel = v; } else if (a === 'sback') s.sel = s.back.pop(); else if (a === 'closesheet') { s.sheet = false; s.back = []; if (i === 3) { ctx.go(2); return false; } } }
  , { setup: (box, paint) => { const s = PP(S);
      box.addEventListener('input', ev => { const t = ev.target; if (t.getAttribute && t.getAttribute('data-pp') === 'q') { s.q = t.value; const f = ppAll(s).filter(n => ppMatch(s, n)); if (f.length && f.indexOf(s.sel) < 0) s.sel = f[0]; const pos = t.selectionStart; paint(); const t2 = box.querySelector('[data-pp="q"]'); if (t2 && t2.focus) { t2.focus(); try { t2.setSelectionRange(pos, pos); } catch (x) { /* stub */ } } } });
      box.addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.getAttribute && ev.target.getAttribute('role') === 'button' && ev.target.getAttribute('data-a')) { ev.preventDefault(); ev.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); } else if (ev.key === 'Escape' && s.sheet && i === 3) { ev.preventDefault(); s.sheet = false; ctx.go(2); } else if (ev.key === 'Enter' && ev.target.getAttribute && ev.target.getAttribute('data-pp') === 'q') { ev.preventDefault(); const f = ppAll(s).filter(n => ppMatch(s, n)); if (f.length) { s.sel = f[0]; if (i === 2) { ctx.go(3); } else paint(); } } }); } });
});

/* ===== PTL-14: network canvas (pan, zoom, focus, docked panel, admin drags a person onto another) ===== */
const NW0 = { 'Lena Brandt': '', 'Priya Nair': 'Lena Brandt', 'Marcus Lee': 'Lena Brandt', 'Dana Okafor': 'Lena Brandt', 'Ines Ferreira': 'Dana Okafor', 'Tomasz Wren': 'Priya Nair', 'Aiko Tanaka': 'Priya Nair', 'Sam Ortiz': 'Dana Okafor' };
const NW_ROLE = { 'Lena Brandt': 'Owner', 'Priya Nair': 'Admin', 'Marcus Lee': 'Approver', 'Dana Okafor': 'Member', 'Ines Ferreira': 'Member', 'Tomasz Wren': 'Developer', 'Aiko Tanaka': 'Developer', 'Sam Ortiz': 'Guest' };
const NW_BOT = { 'Standup bot': ['Aiko Tanaka', 'Platform', 'Weekdays 09:30'], 'Release bot': ['Marcus Lee', 'Security only', 'On a release'], 'Finance helper': ['Ines Ferreira', 'Finance Ops', 'On request'] };
const NW = S => S.nw = S.nw || { k: 1, tx: 0, ty: 0, focus: '', sel: '', mgr: Object.assign({}, NW0), admin: false, ask: null, toast: '', err: '', undo: null, mv: '' };
const nwKids = (n, m) => Object.keys(m).filter(k => m[k] === n);
const nwUnder = (a, b, m) => { let x = b; for (let g = 0; g < 20 && x; g++) { if (x === a) return true; x = m[x]; } return false; };
const nwLayout = m => { const pos = {}; let leaf = 0; const walk = (n, d) => { const ks = nwKids(n, m); if (!ks.length) { pos[n] = [40 + leaf * 78, 40 + d * 82]; leaf++; } else { ks.forEach(k => walk(k, d + 1)); pos[n] = [ks.reduce((a, k) => a + pos[k][0], 0) / ks.length, 40 + d * 82]; } }; walk('Lena Brandt', 0); const maxY = Math.max.apply(null, Object.keys(pos).map(k => pos[k][1])); Object.keys(NW_BOT).forEach((b, i) => { const o = pos[NW_BOT[b][0]]; pos[b] = [o[0], maxY + 70 + (i % 2) * 0]; }); return pos; };
const nwLinks = (n, m) => { const s = new Set([n]); if (m[n]) s.add(m[n]); nwKids(n, m).forEach(k => s.add(k)); if (NW_BOT[n]) s.add(NW_BOT[n][0]); Object.keys(NW_BOT).forEach(b => { if (NW_BOT[b][0] === n) s.add(b); }); return s; };
const nwSvg = (s, step) => { const pos = nwLayout(s.mgr), foc = s.focus, near = foc ? nwLinks(foc, s.mgr) : null, vb = `0 0 640 ${step === 2 ? 340 : 340}`;
  const edges = Object.keys(s.mgr).filter(k => s.mgr[k]).map(k => { const a = pos[s.mgr[k]], b = pos[k], hot = near && near.has(k) && near.has(s.mgr[k]); return `<path d="M${a[0]} ${a[1]} L${b[0]} ${b[1]}" class="${hot ? 'hot' : ''}" ${near && !hot ? 'opacity=".25"' : ''}/>`; }).join('') + Object.keys(NW_BOT).map(b => { const a = pos[NW_BOT[b][0]], c = pos[b]; return `<path class="own" d="M${a[0]} ${a[1]} L${c[0]} ${c[1]}" ${near && !(near.has(b)) ? 'opacity=".25"' : ''}/>`; }).join('');
  const nodes = Object.keys(pos).map(n => { const p = pos[n], bot = !!NW_BOT[n], dim = near && !near.has(n), drop = s.mv && s.mv === n; return `<g class="x14-n${n === s.sel ? ' f' : ''}${dim ? ' dim' : ''}${drop ? ' drop' : ''}" data-n="${e(n)}" tabindex="0" role="button" aria-pressed="${n === s.sel}" aria-label="${e(n)}, ${bot ? 'bot owned by ' + e(NW_BOT[n][0]) : e(NW_ROLE[n]) + (s.mgr[n] ? ', reports to ' + e(s.mgr[n]) : '')}${s.admin && !bot && step === 2 ? '. Drag onto another person to change manager' : ''}">${bot ? `<rect x="${p[0] - 28}" y="${p[1] - 13}" width="56" height="26" rx="7"/>` : `<circle cx="${p[0]}" cy="${p[1]}" r="17"/>`}<text x="${p[0]}" y="${p[1] + 4}" text-anchor="middle">${e(n.split(' ').map(w => w[0]).slice(0, 2).join(''))}</text><text x="${p[0]}" y="${p[1] + 31}" text-anchor="middle" class="nl">${e(n.split(' ')[0])}</text></g>`; }).join('');
  return `<svg class="x14-svg" viewBox="${vb}" role="group" aria-label="Network canvas. Arrow keys pan, plus and minus zoom, 0 resets" data-svg tabindex="0"><rect class="bg" data-bg x="0" y="0" width="640" height="340" fill="transparent"/><g data-world transform="translate(${s.tx} ${s.ty}) scale(${s.k})"><g stroke="currentColor" stroke-opacity=".35" fill="none">${edges}</g>${nodes}</g></svg>`; };
const nwPanel = (s, step) => { const n = s.sel; if (!n) return `<div class="x14-dock"><p class="mut small">Select a person or a bot to dock its details here.</p></div>`; const bot = NW_BOT[n];
  const mgrs = Object.keys(NW_ROLE).filter(p => p !== n && !nwUnder(n, p, s.mgr));
  const body = bot ? kv([['Owner', e(bot[0])], ['Can use', e(bot[1])], ['Runs', e(bot[2])]]) + `<div class="x14-a">${ab('Use ' + e(n), 'usebot', '')}</div>` : kv([['Role', e(NW_ROLE[n])], ['Manager', e(s.mgr[n] || '—')], ['Reports', e(nwKids(n, s.mgr).join(', ') || '—')]]) + (step >= 2 ? (s.admin ? `<label class="fl"><span>Change manager</span><select class="in" data-nw="mgr" aria-label="New manager for ${e(n)}">${mgrs.map(p => `<option ${p === s.mgr[n] ? 'selected' : ''}>${e(p)}</option>`).join('')}</select></label><div class="x14-a">${ab('Change manager…', 'askmgr', 'primary', n === 'Lena Brandt' ? 'disabled' : '')}</div>` : note('Only admins change reporting lines.', 'info')) : '');
  return `<aside class="x14-dock" aria-label="${e(n)} details"><div class="det-h">${bot ? ai({ n, h: 95 }) : av(n)}<div><h5>${e(n)}</h5><p class="mut small">${bot ? 'Bot' : e(NW_ROLE[n])}</p></div></div>${body}<div class="x14-a">${ab('Close panel', 'closep', '')}</div></aside>`; };
const nwCtl = (s, step) => `<div class="x14-ctl" role="group" aria-label="Canvas controls">${ab('−', 'zoom:-1', 'sm', 'aria-label="Zoom out"')}<span class="pl" aria-live="polite">${Math.round(s.k * 100)}%</span>${ab('+', 'zoom:1', 'sm', 'aria-label="Zoom in"')}${ab('←', 'pan:l', 'sm', 'aria-label="Pan left"')}${ab('↑', 'pan:u', 'sm', 'aria-label="Pan up"')}${ab('↓', 'pan:d', 'sm', 'aria-label="Pan down"')}${ab('→', 'pan:r', 'sm', 'aria-label="Pan right"')}${ab('Reset view', 'reset', 'sm')}${s.focus ? ab('Clear focus', 'unfocus', 'sm') : ''}</div>`;
const nwBody = (S, i) => { const s = NW(S); const tb = `<div class="x14-top">${nwCtl(s, i)}${i === 2 ? `<span class="x14-who">View as ${aseg('admin', [['0', 'Member'], ['1', 'Admin']], s.admin ? '1' : '0', 'View as')}</span>` : ''}</div>`;
  const hint = i === 0 ? 'Drag the background to pan, ⌘ scroll or the buttons to zoom, Enter on a node to focus it.' : i === 1 ? 'Select a node to dock its details. Bots show owner and who can use them.' : s.admin ? 'Drag a person onto another to make them the manager. Or use the panel.' : 'Switch to Admin to change who reports to whom.';
  const confirm = s.ask ? sheet('Change manager?', 'Reporting line', `<p>Make <b>${e(s.ask[1])}</b> the manager of <b>${e(s.ask[0])}</b>?</p>${nwKids(s.ask[0], s.mgr).length ? `<p class="mut small">${e(s.ask[0])}'s reports (${e(nwKids(s.ask[0], s.mgr).join(', '))}) move with them.</p>` : ''}`, `${ab('Cancel', 'noask', '')}${ab('Change manager', 'yesask', 'primary')}`, 400) : '';
  return P('people', 'Network', `<div class="x14${s.sel ? ' dock' : ''}"><div class="x14-c">${tb}<div class="x14-cv">${nwSvg(s, i)}</div><p class="mut small x14-h" role="status">${s.err ? '<span class="x14-err">' + e(s.err) + '</span>' : e(hint)}</p></div>${s.sel ? nwPanel(s, i) : ''}</div>${s.undo ? toast('Manager changed. ' + e(s.undo[0]) + ' now reports to ' + e(s.mgr[s.undo[0]]) + '.', ab('Undo for 10 minutes', 'undo', 'sm')) : s.toast ? toast(e(s.toast)) : ''}`, { act: i === 0 ? nx('Focus Priya', '') : i === 1 ? nx('As admin', '') : '', over: confirm, me: i === 2 && s.admin ? 'Priya Nair' : undefined, role: i === 2 && s.admin ? 'Admin' : undefined }); };
const nwClamp = s => { s.k = Math.max(.5, Math.min(3, s.k)); s.tx = Math.max(-400, Math.min(400, s.tx)); s.ty = Math.max(-300, Math.min(300, s.ty)); };
const nwFocus = (s, n) => { const p = nwLayout(s.mgr)[n]; s.focus = n; s.sel = n; s.k = 1.8; s.tx = 320 - p[0] * 1.8; s.ty = 170 - p[1] * 1.8; nwClamp(s); };
reg('PTL-14', 3, ctx => { const S = ctx.state, i = ctx.index; if (i === 1 && !NW(S).sel) NW(S).sel = 'Standup bot'; if (i === 2) { const s0 = NW(S); if (!s0.sel || NW_BOT[s0.sel]) s0.sel = 'Dana Okafor'; s0.admin = true; }
  return alive(ctx, () => nwBody(S, i), (a, b) => { const s = NW(S); s.toast = ''; s.err = ''; const [k, v] = [a.split(':')[0], a.split(':')[1]];
    if (k === 'zoom') { s.k *= v === '1' ? 1.25 : .8; nwClamp(s); } else if (k === 'pan') { const d = 40; if (v === 'l') s.tx += d; else if (v === 'r') s.tx -= d; else if (v === 'u') s.ty += d; else s.ty -= d; nwClamp(s); } else if (a === 'reset') { s.k = 1; s.tx = 0; s.ty = 0; } else if (a === 'unfocus') s.focus = '';
    else if (a === 'closep') s.sel = ''; else if (a === 'usebot') s.toast = 'Asked ' + NW_BOT[s.sel][0] + ' for access to ' + s.sel + '.'; else if (k === 'admin') { s.admin = v === '1'; }
    else if (a === 'askmgr') { const dd = document.querySelector('[data-nw="mgr"]'); const to = dd ? dd.value : s.mgr[s.sel]; if (to === s.mgr[s.sel]) { s.err = s.sel + ' already reports to ' + to + '.'; } else s.ask = [s.sel, to]; }
    else if (a === 'noask') s.ask = null; else if (a === 'yesask') { const [p, to] = s.ask; s.undo = [p, s.mgr[p]]; s.mgr[p] = to; s.ask = null; } else if (a === 'undo') { s.mgr[s.undo[0]] = s.undo[1]; s.undo = null; s.toast = 'Reverted.'; } }
  , { setup: (box, paint) => { const s = NW(S); let drag = null, pan = null, moved = false;
      const world = () => box.querySelector('[data-world]'), svg = () => box.querySelector('[data-svg]');
      const apply = () => { const w = world(); if (w) w.setAttribute('transform', `translate(${s.tx} ${s.ty}) scale(${s.k})`); const p = box.querySelector('.x14-ctl .pl'); if (p) p.textContent = Math.round(s.k * 100) + '%'; };
      const toWorld = ev => { const sv = svg(), r = sv.getBoundingClientRect(); const w = r.width || 640, h = r.height || 340; const x = ((ev.clientX - (r.left || 0)) / w) * 640, y = ((ev.clientY - (r.top || 0)) / h) * 340; return [(x - s.tx) / s.k, (y - s.ty) / s.k]; };
      const nodeAt = (ev, skip) => { const pos = nwLayout(s.mgr), w = toWorld(ev); let best = '', bd = 26; Object.keys(pos).forEach(n => { if (n === skip || NW_BOT[n]) return; const d = Math.hypot(pos[n][0] - w[0], pos[n][1] - w[1]); if (d < bd) { bd = d; best = n; } }); return best; };
      box.addEventListener('pointerdown', ev => { const t = ev.target; const nd = t.closest && t.closest('[data-n]'); if (nd) { const n = nd.getAttribute('data-n'); moved = false; if (i === 2 && s.admin && !NW_BOT[n]) { drag = { n, x: ev.clientX, y: ev.clientY, on: false }; } return; } if (t.closest && t.closest('[data-svg]')) { pan = { x: ev.clientX, y: ev.clientY, tx: s.tx, ty: s.ty }; } });
      box.addEventListener('pointermove', ev => { if (drag) { if (!drag.on && Math.hypot(ev.clientX - drag.x, ev.clientY - drag.y) > 6) { drag.on = true; moved = true; } if (drag.on) { const to = nodeAt(ev, drag.n); s.mv = to && !nwUnder(drag.n, to, s.mgr) ? to : ''; box.querySelectorAll('[data-n]').forEach(g => { g.classList.toggle('drop', g.getAttribute('data-n') === s.mv); }); } return; } if (pan) { const dx = ev.clientX - pan.x, dy = ev.clientY - pan.y; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; s.tx = pan.tx + dx; s.ty = pan.ty + dy; nwClamp(s); apply(); } });
      const end = ev => { if (drag) { const d = drag; drag = null; if (d.on) { const to = nodeAt(ev, d.n); s.mv = ''; if (!to) { s.err = 'Drop on a person to change manager.'; } else if (nwUnder(d.n, to, s.mgr)) { s.err = d.n + ' cannot report to someone on their own team: that would loop.'; } else if (s.mgr[d.n] === to) { s.err = d.n + ' already reports to ' + to + '.'; } else { s.sel = d.n; s.ask = [d.n, to]; } paint(); return; } } if (pan) { pan = null; } };
      box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      box.addEventListener('click', ev => { const nd = ev.target.closest && ev.target.closest('[data-n]'); if (!nd || ev.target.closest('[data-a]') && !nd.contains(ev.target)) return; if (moved) { moved = false; return; } const n = nd.getAttribute('data-n'); if (i === 0) nwFocus(s, n); else { s.sel = n; s.focus = n; } paint(); });
      box.addEventListener('wheel', ev => { if (!(ev.target.closest && ev.target.closest('[data-svg]'))) return; if (!(ev.ctrlKey || ev.metaKey)) return; ev.preventDefault(); s.k *= ev.deltaY < 0 ? 1.1 : .9; nwClamp(s); apply(); }, { passive: false });
      box.addEventListener('keydown', ev => { const t = ev.target; if (t.getAttribute && t.getAttribute('data-n') && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); const n = t.getAttribute('data-n'); if (i === 0) nwFocus(s, n); else { s.sel = n; s.focus = n; } paint(); const g = box.querySelector('[data-n="' + n + '"]'); if (g && g.focus) g.focus(); return; } if (t.getAttribute && t.getAttribute('data-svg') != null) { const m = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[ev.key]; if (m) { ev.preventDefault(); s.tx += m[0]; s.ty += m[1]; nwClamp(s); apply(); } else if (ev.key === '+' || ev.key === '=') { ev.preventDefault(); s.k *= 1.25; nwClamp(s); apply(); } else if (ev.key === '-') { ev.preventDefault(); s.k *= .8; nwClamp(s); apply(); } else if (ev.key === '0') { ev.preventDefault(); s.k = 1; s.tx = 0; s.ty = 0; apply(); } } if (ev.key === 'Escape' && s.ask) { ev.preventDefault(); s.ask = null; paint(); } }); } });
});

/* ===== PTL-48: live updates (SSE, polling fallback, disconnected) ===== */
const LV_BASE = () => [{ id: 'a1', t: 'Focus timer 0.1.0', s: 'Tomasz Wren · Developer' }, { id: 'a2', t: 'Reader 2.0.0', s: 'Aiko Tanaka · Developer' }, { id: 'a3', t: 'Team board 1.4.0', s: 'Dana Okafor · Member' }, { id: 'a4', t: 'Finance helper 0.2.0', s: 'Ines Ferreira · Member' }];
const LV_NEW = [{ id: 'n1', t: 'Standup bot 0.4.1', s: 'Aiko Tanaka · Developer' }, { id: 'n2', t: 'Release bot 1.0.0', s: 'Marcus Lee · Approver' }, { id: 'n3', t: 'Notes sync 0.3.0', s: 'Sam Ortiz · Guest' }];
const LV = S => S.lv = S.lv || { mode: 'sse', srv: LV_BASE(), cl: LV_BASE(), q: '', age: 0, ev: ['connected: event stream open'], fresh: {}, nextNew: 0, missed: 0, sel: 'a2', note: '', clock: '14:02:07', offAt: '' };
const lvAge = a => a < 3 ? 'just now' : a < 60 ? a + ' s ago' : Math.floor(a / 60) + ' min ago';
const lvLog = (s, t, k) => { s.ev.push((k ? k + ' ' : '') + t); if (s.ev.length > 6) s.ev.shift(); };
const lvMatch = (s, r) => !s.q.trim() || (r.t + ' ' + r.s).toLowerCase().indexOf(s.q.trim().toLowerCase()) >= 0;
const lvStripIn = s => { const m = s.mode; const pill = m === 'sse' ? pl('● Live', 'ok') : m === 'poll' ? pl('● Checking every 30 s', 'warn') : pl('● Offline', 'err'); const stale = s.missed > 0;
  return `${pill}<span class="x48-age" data-r="age">${m === 'down' ? 'Showing the list as of ' + e(s.clock) + ' (' + lvAge(s.age) + ')' : 'Updated ' + lvAge(s.age)}</span>${stale ? pl(s.missed + ' change' + (s.missed === 1 ? '' : 's') + ' waiting', 'info') : ''}<span class="sp"></span>${m === 'poll' ? ab('Check now', 'pollnow', 'sm') + ab('Reconnect', 'retry', 'sm') : ''}${m === 'down' ? ab('Retry now', 'retry', 'sm') : ''}`; };
const lvStrip = s => `<div class="x48-strip" role="status" aria-live="polite" data-r="strip">${lvStripIn(s)}</div>`;
const lvList = s => { const rows = s.cl.filter(r => lvMatch(s, r)); return rows.length ? `<div class="rws" role="list" aria-label="Pending approvals">${rows.map(r => `<button type="button" class="rw${r.id === s.sel ? ' on' : ''}${s.fresh[r.id] ? ' x48-new' : ''}" role="listitem" data-a="sel:${r.id}" aria-pressed="${r.id === s.sel}"><span class="rm"><b>${e(r.t)}</b><small>${e(r.s)}</small></span><span class="rr">${s.fresh[r.id] ? pl('New', 'info') : ''}</span></button>`).join('')}</div>` : `<div class="cd"><b>${s.cl.length ? 'No approvals match “' + e(s.q) + '”' : 'Nothing waiting for approval'}</b><p class="mut small">${s.cl.length ? 'The filter is kept when the list updates.' : 'New requests show up here by themselves.'}</p></div>`; };
const lvLogIn = s => s.ev.map(t => `<li class="${/^ignored/.test(t) ? 'ig' : /^applied|^caught/.test(t) ? 'ap' : ''}">${e(t)}</li>`).join('');
const lvLogH = s => `<ul class="x48-log" aria-label="Events received" data-r="log">${lvLogIn(s)}</ul>`;
const lvEvents = (s, i) => `<div class="x48-ev" role="group" aria-label="Simulate an organisation event">${ab('A request arrives', 'ev:new', 'sm')}${i >= 1 ? ab('Another admin approves one', 'ev:dec', 'sm') + ab('A message arrives', 'ev:msg', 'sm') : ''}${i >= 2 ? ab('Drop the event stream', 'mode:poll', 'sm') + ab('Go offline', 'mode:down', 'sm') + ab('+10 s', 'tick10', 'sm', 'aria-label="Advance the clock by ten seconds"') : ''}</div>`;
const lvBody = (S, i) => { const s = LV(S); const t = i === 0 ? 'Approvals' : 'Approvals';
  const count = s.cl.length;
  const body = `<div class="x48">${lvStrip(s)}${i >= 1 ? `<label class="srch"><span class="sr">Filter approvals</span><input class="in sm" data-lvq value="${e(s.q)}" placeholder="Filter approvals" aria-label="Filter approvals" spellcheck="false"></label>` : ''}<div data-r="list">${lvList(s)}</div>${lvEvents(s, i)}${lvLogH(s)}${s.note ? note(e(s.note), s.mode === 'down' ? 'warn' : 'ok') : ''}<p class="mut small">${i === 0 ? 'Events come from the organisation event stream (SSE). The list refreshes by itself; there is nothing to reload.' : i === 1 ? 'Only events that touch Approvals refresh this list. Your filter text and selected row stay put.' : s.mode === 'sse' ? 'The age counts up from the last refresh. Choose an event to reset it.' : s.mode === 'poll' ? 'The stream dropped. The Portal falls back to checking every 30 s; changes wait until the next check.' : 'No connection. The list stays as it was and is marked old. Retry catches up in one refresh.'}</p></div>`;
  return P('approvals', t, body, { act: i < 2 ? nx(i === 0 ? 'Continue' : 'Continue', i === 0 ? '' : 'ghost') : '', me: 'Priya Nair', role: 'Admin' }); };
reg('PTL-48', 3, ctx => { const S = ctx.state, i = ctx.index; const s0 = LV(S);
    const sync = box => { const b = box.querySelector('.pf-n.on b'); if (b) b.textContent = String(s0.cl.length); };
  return alive(ctx, () => { const keep = BADGE.approvals; BADGE.approvals = s0.cl.length; try { return lvBody(S, i); } finally { BADGE.approvals = keep; } }, (a, btn, paint, box) => { const s = LV(S); const k = a.split(':')[0], v = a.split(':')[1];
    const apply = (why) => { s.cl = s.srv.map(r => r); const before = {}; s.fresh = {}; s.cl.forEach(r => { if (!s.seen || !s.seen[r.id]) s.fresh[r.id] = 1; }); s.seen = {}; s.cl.forEach(r => { s.seen[r.id] = 1; }); s.age = 0; s.missed = 0; s.clock = '14:' + String(2 + Math.floor(s.stamp = (s.stamp || 0) + 1)).padStart(2, '0') + ':' + '07'; };
    if (!s.seen) { s.seen = {}; s.cl.forEach(r => { s.seen[r.id] = 1; }); }
    const live = s.mode === 'sse';
    const patch = () => { const l = box.querySelector('[data-r="list"]'), st = box.querySelector('[data-r="strip"]'), lg = box.querySelector('[data-r="log"]'); if (l) l.innerHTML = lvList(s); if (st) st.innerHTML = lvStripIn(s); if (lg) lg.innerHTML = lvLogIn(s); sync(box); };
    const arrived = (ev, row, srvFn) => { srvFn(); if (s.mode === 'sse') { lvLog(s, ev, 'event'); apply(); lvLog(s, 'applied: list refreshed in place', ''); } else { s.missed++; lvLog(s, ev + ' (queued; not on screen yet)', 'event'); } };
    if (k === 'sel') { s.sel = v; return true; }
    if (a === 'ev:new') { const n = LV_NEW[s.nextNew++ % LV_NEW.length]; const row = Object.assign({}, n, { id: n.id + (s.nextNew > LV_NEW.length ? 'x' + s.nextNew : '') }); arrived('approval.requested ' + row.t, row, () => { s.srv.unshift(row); }); s.note = ''; if (s.mode === 'sse') { patch(); return false; } return true; }
    if (a === 'ev:dec') { const tgt = s.srv.filter(r => r.id !== s.sel)[0] || s.srv[0]; if (!tgt) { s.note = 'Nothing left to approve.'; return true; } arrived('approval.decided ' + tgt.t + ' (by Dana)', tgt, () => { s.srv = s.srv.filter(r => r.id !== tgt.id); }); s.note = ''; if (s.mode === 'sse') { if (!s.cl.some(r => r.id === s.sel)) s.sel = ''; patch(); return false; } return true; }
    if (a === 'ev:msg') { lvLog(s, 'message.received (not Approvals)', 'ignored'); s.note = ''; patch(); return false; }
    if (a === 'tick10') { s.age += 10; if (s.mode === 'poll' && s.age >= 30) { lvLog(s, 'poll tick: fetched approvals', 'caught'); if (s.missed) { apply(); lvLog(s, 'caught up with ' + 'queued changes', 'caught'); } else { s.age = 0; } } patch(); return false; }
    if (a === 'pollnow') { lvLog(s, 'poll: fetched approvals', 'applied'); const had = s.missed; apply(); s.note = had ? 'Checked just now: ' + had + ' change' + (had === 1 ? '' : 's') + ' applied.' : 'Checked just now: nothing new.'; return true; }
    if (k === 'mode') { if (v === 'poll') { s.mode = 'poll'; lvLog(s, 'stream closed: switching to polling', 'event'); s.note = 'Live updates paused. Checking every 30 s.'; } else { s.mode = 'down'; s.offAt = s.clock; lvLog(s, 'offline: no network', 'event'); s.note = 'You are offline. The list below may be out of date.'; } return true; }
    if (a === 'retry') { s.mode = 'sse'; const had = s.missed; lvLog(s, 'stream reopened', 'event'); apply(); lvLog(s, 'caught up with ' + had + ' missed change' + (had === 1 ? '' : 's'), 'caught'); s.note = had ? 'Back online. Caught up with ' + had + ' change' + (had === 1 ? '' : 's') + ' in one refresh.' : 'Back online. Nothing was missed.'; return true; }
    return true; }
  , { setup: (box, paint) => { const s = LV(S);
      box.addEventListener('input', ev => { const t = ev.target; if (!t.matches || !t.matches('[data-lvq]')) return; s.q = t.value; const l = box.querySelector('[data-r="list"]'); if (l) l.innerHTML = lvList(s); });
      const tick = () => { if (!box.isConnected) return; if (RED()) return; s.age++; const ag = box.querySelector('[data-r="age"]'); if (ag) ag.textContent = s.mode === 'down' ? 'Showing the list as of ' + s.clock + ' (' + lvAge(s.age) + ')' : 'Updated ' + lvAge(s.age); if (s.mode === 'poll' && s.age >= 30) { const b = box.querySelector('[data-a="pollnow"]'); if (b) b.click(); } setTimeout(tick, 1000); };
      if (!RED()) setTimeout(tick, 1000); } });
});
window.PORTAL_UI = { A, touch, sentences, plan, dots, forming, POL, wprev, esc: e };
window.PORTAL_RENDERERS = R;
}
