/* Command, notifications and voice: designed screens for every flow on command.html.
   Visual direction: the "rim and tide" shell. A window whose rim glows when something waits, one island at the top centre,
   a palette that is anchored to the focused pane. All content is fictional. */
{
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nx = (label, cls) => `<button type="button" class="btn primary sm ${cls || ''}" data-flow-next>${esc(label || 'Next')}</button>`;
const go = (label, n, cls) => `<button type="button" class="btn sm ${cls || ''}" data-flow-go="${n}">${esc(label)}</button>`;
const kb = k => `<span class="kbd">${esc(k)}</span>`;
const pill = (t, k) => `<span class="cm-pill ${k || ''}">${esc(t)}</span>`;
const hl = (t, q) => { const s = esc(t); if (!q) return s; const i = String(t).toLowerCase().indexOf(String(q).toLowerCase()); if (i < 0) return s; return esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length)); };
const SV = {
  bell: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M3.5 11.5h9l-1.2-1.8V7a3.3 3.3 0 0 0-6.6 0v2.7zM6.5 13a1.5 1.5 0 0 0 3 0"/></svg>',
  mic: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="5.5" y="1.8" width="5" height="8" rx="2.5"/><path d="M3 8.2a5 5 0 0 0 10 0M8 13.2v1.6"/></svg>',
  lock: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><rect x="3" y="7" width="10" height="7" rx="2"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/></svg>',
  spk: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2.5 6.2h2.7L8.5 3.5v9L5.2 9.8H2.5zM11 5.6a3.4 3.4 0 0 1 0 4.8"/></svg>'
};
const APP = {
  notes: { n: 'Notes', g: 'N', c: '--c-notes' }, web: { n: 'Browser', g: 'B', c: '--c-web' }, agent: { n: 'Agent', g: 'A', c: '--c-agent' },
  term: { n: 'Terminal', g: 'T', c: '--c-term' }, dash: { n: 'Dashboard', g: 'D', c: '--accent' }, sched: { n: 'Schedule', g: 'S', c: '--c-hot' },
  portal: { n: 'Portal', g: 'P', c: '--accent' }, voice: { n: 'Voice', g: 'V', c: '--c-voice' }, files: { n: 'Files', g: 'F', c: '--c-web' }
};
const ic = (g, c) => `<span class="ic" aria-hidden="true"${c ? ` style="color:var(${c});background:color-mix(in srgb,var(${c}) 15%,transparent)"` : ''}>${esc(g)}</span>`;
const appIc = a => ic(APP[a].g, APP[a].c);
const rail = (active, dots) => `<nav class="cm-rail" aria-hidden="true">${['notes', 'web', 'agent', 'term', 'dash', 'portal'].map(a => `<span class="cm-ri${a === active ? ' on' : ''}"${dots && dots.includes(a) ? ' data-dot' : ''}>${APP[a].g}</span>`).join('')}</nav>`;
const bell = n => `<span class="cm-bell" role="img" aria-label="Inbox${n ? ', ' + n + ' unread' : ''}">${SV.bell}${n ? `<b>${n}</b>` : ''}</span><span class="cm-av" aria-hidden="true">P</span>`;
const sc = (o = {}) => `<div class="cm-sc${o.cls ? ' ' + o.cls : ''}"${o.rim ? ` data-rim="${o.rim}"` : ''}>
<div class="cm-top"><div class="cm-tabs">${(o.tabs || [['Harbour', 1]]).map(([t, on]) => `<span class="cm-tab${on ? ' on' : ''}">${esc(t)}</span>`).join('')}</div><div class="cm-isw">${o.island || ''}</div><div class="cm-tr">${o.tr === undefined ? bell(o.bell) : o.tr}</div></div>
<div class="cm-main">${o.rail === false ? '' : rail(o.app, o.dots)}<div class="cm-body">${o.body || ''}</div></div>${o.tide || ''}${o.over || ''}</div>`;
const doc = (o = {}) => `<div class="cm-doc"><h4>${esc(o.t || 'Standup · Q3')}</h4><p>Release train slips to Thursday if the migration review lands late.</p><p class="mut">Priya: pricing page copy. Marco: staging env. Jun: on call this week.</p>${o.extra || ''}</div>`;
const web = (url, t, extra) => `<div class="cm-web"><div class="cm-url">${esc(url)}</div><h4>${esc(t)}</h4>${extra || '<p class="mut">Page content is shown here.</p>'}</div>`;
const term = lines => `<pre class="cm-term">${lines.map(esc).join('\n')}</pre>`;
const panes = (a, b) => `<div class="cm-split"><div>${a}</div><div>${b}</div></div>`;
/* palette */
const scopes = (active, adv) => `<div class="cm-chips" role="group" aria-label="Scope">${['All', 'Actions', 'Apps', 'Views', 'Settings', 'Clipboard', 'Windows', 'Snippets', 'Emoji'].map(s => `<button type="button" class="cm-sch" aria-pressed="${s === active}"${adv ? ` data-scope="${s}" data-flow-next` : ''}>${s}</button>`).join('')}</div>`;
const sec = l => `<div class="cm-sec">${esc(l)}</div>`;
const pr = r => `<button type="button" class="pr${r.sel ? ' sel' : ''}${r.dim ? ' dim' : ''}" role="option" aria-selected="${!!r.sel}"${r.n ? ' data-flow-next' : ''}${r.go != null ? ` data-flow-go="${r.go}"` : ''} ${r.attr || ''}>${r.ico || ic(r.g || '›', r.c)}<span class="tx"><b>${r.th || esc(r.t)}</b>${r.s ? `<small>${esc(r.s)}</small>` : ''}</span>${r.k ? `<span class="rk">${r.k}</span>` : ''}</button>`;
const pal = o => `<div class="cm-scrim"></div><div class="cm-pal${o.cls ? ' ' + o.cls : ''}" role="dialog" aria-label="Command palette">
<div class="cm-pi">${o.anchor ? `<span class="cm-anc">${esc(o.anchor)}</span>` : ''}${o.att ? `<span class="cm-att">${o.att}</span>` : ''}<input class="cm-inp" value="${esc(o.q || '')}" placeholder="${esc(o.ph || 'Search or run a command…')}" aria-label="Palette search"${o.live ? ' data-flow-enter' : ' readonly'}>${o.esc === false ? '' : kb('esc')}</div>
${o.scopes ? scopes(o.scope || 'All', o.adv) : ''}${o.notice || ''}<div class="cm-pl" role="listbox" aria-label="Results">${o.body || ''}</div>${o.foot ? `<div class="cm-pf">${o.foot}</div>` : ''}</div>`;
const toast = (msg, o = {}) => `<div class="cm-toast${o.err ? ' err' : ''}" role="status"><span>${esc(msg)}</span>${o.act ? `<button type="button" class="tb"${o.next ? ' data-flow-next' : ''}>${esc(o.act)}</button>` : ''}${o.bar ? `<i class="tbar" style="--d:${o.bar}"></i>` : ''}</div>`;
const sheet = (title, body, btns, o = {}) => `<div class="cm-scrim"></div><div class="cm-sheet${o.cls ? ' ' + o.cls : ''}" role="dialog" aria-label="${esc(title)}"><h3>${esc(title)}</h3>${body}<div class="cm-sa">${btns || ''}</div></div>`;
const tide = (segs, label, lvl) => `<div class="cm-tide" style="--lvl:${lvl == null ? 1 : lvl}" role="status" aria-label="${esc(label || 'Nothing waiting')}">${segs.map(([c, w]) => `<i style="flex:${w};background:var(${c})"></i>`).join('')}${label ? `<span>${esc(label)}</span>` : ''}</div>`;
const fld = (l, v, o = {}) => `<label class="cm-f"><span>${esc(l)}</span><input value="${esc(v)}"${o.ro === false ? '' : ' readonly'}${o.live ? ' data-flow-enter' : ''}></label>`;
const note = t => `<p class="cm-note">${esc(t)}</p>`;
const live = t => `<p class="cm-live"><span class="kbd">Screen reader</span> ${esc(t)}</p>`;
/* island */
const ISLD = {
  voice: { t: 'Listening', n: 'go ahead', tint: '--c-voice', orb: 1, label: 'Voice session' },
  agent: { t: 'Release bot', n: '62%', p: .62, tint: '--c-agent', label: 'Agent run' },
  timer: { t: 'Focus', n: '18:42', p: .38, tint: '--c-term', label: 'Timer' },
  dl: { t: 'harbour-2.4.dmg', n: '71%', p: .71, tint: '--c-web', label: 'Download' },
  appr: { t: 'Needs you', n: 'git push', tint: '--c-hot', label: 'Approval' }
};
const ISLB = { voice: ['Mute', 'Done'], agent: ['Pause', 'Open'], timer: ['Pause', '+5 min'], dl: ['Pause', 'Show'], appr: ['Don’t allow', 'Allow once'] };
const SUB = { voice: 'Hold ⌥Space to talk', agent: 'Running tests · 3 of 5 steps', timer: 'Deep work block', dl: '1.4 of 2.0 GB', appr: 'Release bot wants to push to harbour/api' };
const islPill = (k, o = {}) => { const d = ISLD[k]; return `<button type="button" class="isl${o.cls ? ' ' + o.cls : ''}" aria-label="${esc(d.label + ': ' + d.t)}"${o.attr ? ' ' + o.attr : ''}>${d.orb ? '<i class="orb2"></i>' : `<i class="d" style="--t:var(${d.tint})"></i>`}<b>${esc(o.t || d.t)}</b><em>${esc(o.n || d.n)}</em>${d.p != null ? `<s class="ln"><u style="width:${Math.round(d.p * 100)}%"></u></s>` : ''}${o.more ? `<span class="mo">+${o.more}</span>` : ''}</button>`; };
const islRow = (k, o = {}) => { const d = ISLD[k], b = ISLB[k]; return `<div class="ir"><i class="d" style="--t:var(${d.tint})"></i><div><b>${esc(d.t)}</b><span>${esc(SUB[k])}</span>${d.p != null ? `<s class="ln w"><u style="width:${Math.round(d.p * 100)}%"></u></s>` : ''}</div><div class="ib">${b.map((x, i) => `<button type="button" class="isb${i === 1 ? ' hot' : ''}"${o.attr ? ' ' + o.attr : ''}>${esc(x)}</button>`).join('')}</div></div>`; };
const islCard = (keys, o = {}) => `<div class="isl-card${o.cls ? ' ' + o.cls : ''}" role="dialog" aria-label="${esc(o.label || 'Activities')}">${keys.map(k => islRow(k, o)).join('')}${o.foot || ''}</div>`;
/* desktop (menu bar / tray / notch) */
const clock = '<span class="cm-clk">Thu 9:41</span>';
const desk = (plat, o = {}) => `<div class="cm-dk" data-plat="${plat}">
${plat === 'mac' || plat === 'macnn' ? `<div class="cm-mb"><span><b>◆ Mini</b> File Edit View Window</span><span class="cm-trayr">${o.tray || ''}<button type="button" class="cm-mi${o.dot ? ' dot' : ''}" aria-label="Mini menu-bar icon${o.dot ? ', something waits' : ''}"${o.miAttr ? ' ' + o.miAttr : ''}>◆</button>${clock}</span></div>` : ''}
${plat === 'linux' ? `<div class="cm-mb lx"><span><b>Activities</b></span><span class="cm-trayr">${o.tray || ''}<button type="button" class="cm-mi${o.dot ? ' dot' : ''}" aria-label="Mini tray icon${o.dot ? ', something waits' : ''}"${o.miAttr ? ' ' + o.miAttr : ''}>◆</button>${clock}</span></div>` : ''}
${plat === 'mac' && !o.noNotch ? '<i class="cm-notch" aria-hidden="true"></i>' : ''}
<div class="cm-dkwin">${o.win || '<div class="cm-fake"><i></i><i></i><i></i></div>'}</div>
${o.island ? `<div class="cm-fl">${o.island}</div>` : ''}${o.pop ? `<div class="cm-popw">${o.pop}</div>` : ''}
${plat === 'win' ? `<div class="cm-tb"><span>▦ Search</span><span class="cm-trayr">${o.tray || ''}<button type="button" class="cm-mi${o.dot ? ' dot' : ''}" aria-label="Mini tray icon${o.dot ? ', something waits' : ''}"${o.miAttr ? ' ' + o.miAttr : ''}>◆</button>${clock}</span></div>` : ''}${o.over || ''}</div>`;
const platSeg = (cur, only) => `<div class="seg cm-plat" role="group" aria-label="Platform">${[['mac', 'macOS'], ['macnn', 'Mac, no notch'], ['win', 'Windows'], ['linux', 'Linux']].filter(p => !only || only.includes(p[0])).map(([v, l]) => `<button type="button" data-plat="${v}" aria-pressed="${v === cur}">${l}</button>`).join('')}</div>`;
/* menu-bar popover body (glance model) */
const popBody = (o = {}) => o.locked
  ? `<div class="gp"><div class="gp-h">${SV.lock} Mini is ${o.presenting ? 'presenting' : 'locked'}</div><div class="gp-c"><b>2</b><span>need you</span></div><div class="gp-c"><b>3</b><span>running</span></div><p class="mut">Open Mini to see details. Nothing here acts while ${o.presenting ? 'you are presenting' : 'locked'}.</p><div class="gp-a"><button type="button" class="isb" disabled>Allow once</button><button type="button" class="isb" disabled>Don’t allow</button></div></div>`
  : `<div class="gp">${o.needs === false ? '' : `<div class="gp-s"${o.hl === 'needs' ? ' data-hl' : ''}><h5>Needs you · 2</h5>
<div class="gp-r"><div><b>Release bot · git push</b><small>harbour/api, main · medium risk</small></div><span class="gp-b"><button type="button" class="isb"${o.deny || ''}>Don’t allow</button><button type="button" class="isb hot"${o.allow || ''}>Allow once</button></span></div>
<div class="gp-r"><div><b>Triage bot · read Files</b><small>Q3 folder · low risk</small></div><span class="gp-b"><button type="button" class="isb">Don’t allow</button><button type="button" class="isb">Allow once</button></span></div></div>`}
<div class="gp-s"${o.hl === 'now' ? ' data-hl' : ''}><h5>Now</h5><div class="gp-r"><div><b>Release bot</b><small>Running tests · 62%</small><s class="ln w"><u style="width:62%"></u></s></div><span class="gp-b"><button type="button" class="isb"${o.pause || ''}>Pause</button></span></div>
<div class="gp-r"><div><b>harbour-2.4.dmg</b><small>71% · 1.4 of 2.0 GB</small></div><span class="gp-b"><button type="button" class="isb">Show</button></span></div></div>
<div class="gp-s"${o.hl === 'wq' ? ' data-hl' : ''}><h5>Widgets and quick actions</h5><div class="gp-w"><span><b>Next</b> Design crit 3:00</span><span><b>Focus</b> 18:42</span></div><div class="gp-q"><button type="button" class="isb">New note</button><button type="button" class="isb">Start voice</button><button type="button" class="isb">Lock Mini</button></div></div>
<div class="gp-f"><button type="button" class="isb"${o.custom || ''}>Customize…</button><button type="button" class="isb">Open Mini</button></div></div>`;
const flow = arr => ctx => (arr[Math.min(ctx.index, arr.length - 1)])(ctx, ctx.state);
const on = (ctx, sel, ev, fn) => ctx.after(root => root.querySelectorAll(sel).forEach(n => n.addEventListener(ev, e => fn(n, e))));
const phone = (body, o = {}) => `<div class="cm-phw"><div class="cm-phone" role="group" aria-label="Phone"><div class="cm-pn"></div><div class="cm-ps"><h4>${esc(o.t || 'Mini Remote')}</h4>${body}</div></div>${o.desk || ''}</div>`;
window.CM = { esc, desk, islPill, islCard, popBody, platSeg, SV, ISLD, ISLB, SUB };
const R = {};
const RECENT = [
  { g: 'N', c: '--c-notes', t: 'Standup · Q3', s: 'Note · Notes', k: 'Note' }, { g: 'B', c: '--c-web', t: 'Release dashboard', s: 'Open tab · Browser', k: 'Tab' },
  { g: '▥', t: 'Tile Window Left Half', s: 'Snap active window', k: kb('⌘1') }, { g: '◐', t: 'Toggle Light / Dark Appearance', s: 'System', k: 'System' }
];
const rows = (arr, selIdx, n) => arr.map((r, i) => pr({ ...r, sel: i === selIdx, n: n && i === selIdx })).join('');
const NB = (extra, o = {}) => sc({ app: 'notes', body: doc(), over: extra, ...o });

/* ---------- SRC ---------- */
R['SRC-01'] = flow([
  (c, s) => { on(c, '[data-mode]', 'click', n => { s.mode = n.dataset.mode; }); return NB('', { body: doc() + `<p class="cm-hint">Two ways in: ${kb('⌘K')} inside the Mini window, or the global hotkey ${kb('⌃⌥Space')} from any app.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-mode="modal" data-flow-next>Press ⌘K in the window</button><button type="button" class="btn sm" data-mode="global" data-flow-next>Press the global hotkey from Finder</button></div>` }); },
  (c, s) => s.mode === 'global'
    ? desk('mac', { win: '<div class="cm-fake fnd"><b>Finder</b><span>Downloads</span><span>Documents</span></div>', over: pal({ cls: 'float focus', foot: `<span class="mut">Floating palette over Finder. Mini does not take over.</span> ${nx('See recents')}` }) })
    : NB(pal({ cls: 'focus', anchor: 'in Notes', foot: `<span class="mut">The field is focused as it opens.</span> ${nx('See recents')}` })),
  (c, s) => s.mode === 'global'
    ? desk('mac', { win: '<div class="cm-fake fnd"><b>Finder</b></div>', over: pal({ cls: 'float', body: sec('Recent') + rows(RECENT, 0) }) })
    : NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0) }))
]);

const SCOPE_ROWS = {
  All: [{ g: '⚙', t: 'Dark mode', s: 'Settings › Appearance', k: 'Setting' }, { g: '◐', t: 'Toggle Light / Dark Appearance', s: 'System', k: 'Action' }, { g: 'N', c: '--c-notes', t: 'Dark mode palette', s: 'Note · Notes', k: 'Note' }],
  Actions: [{ g: '◐', t: 'Toggle Light / Dark Appearance', s: 'Switch between Light and Dark', k: 'Action' }, { g: '⏻', t: 'Lock Mini', s: 'Lock and clear session state', k: 'Action' }],
  Apps: [{ g: 'N', c: '--c-notes', t: 'Notes', s: 'Open app', k: 'App' }, { g: 'T', c: '--c-term', t: 'Terminal', s: 'Open app', k: 'App' }, { g: 'A', c: '--c-agent', t: 'Agent', s: 'Open app', k: 'App' }],
  Views: [{ g: '▤', t: 'Notes › All notes', s: 'View', k: 'View' }, { g: '▤', t: 'Agent › Conversations', s: 'View', k: 'View' }],
  Settings: [{ g: '⚙', t: 'Appearance › Theme', s: 'Light, Dark, Auto', k: 'Setting' }, { g: '⚙', t: 'Appearance › Reduce transparency', s: 'Setting', k: 'Setting' }],
  Clipboard: [{ g: '⎘', t: 'dark-mode tokens v2', s: 'Copied 4 min ago · Editor', k: 'Clip' }],
  Windows: [{ g: '▭', t: 'Harbour · Notes', s: 'Display 1', k: 'Window' }, { g: '▭', t: 'Release dashboard', s: 'Browser · Display 2', k: 'Window' }],
  Snippets: [{ g: '“', t: 'Dark-mode QA checklist', s: 'Snippet', k: 'Snippet' }],
  Emoji: [{ g: '🌙', t: 'crescent moon', s: 'Emoji · dark', k: 'Emoji' }]
};
R['SRC-02'] = flow([
  c => NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0), foot: `<span class="mut">Scopes sit under the field.</span> ${nx('Show scopes')}` })),
  c => NB(pal({ anchor: 'in Notes', scopes: true, scope: 'All', adv: true, body: sec('Pick a scope') + `<p class="cm-hint pad">Nine scopes. Press one to narrow the list.</p>` })),
  (c, s) => { const sc2 = s.scope || 'Settings'; return NB(pal({ anchor: 'in Notes', q: 'dark', live: true, scopes: true, scope: sc2, body: sec(sc2 + ' matching “dark”') + rows(SCOPE_ROWS[sc2] || SCOPE_ROWS.Settings, 0), foot: `<span class="mut">Only ${esc(sc2)} results are searched.</span>` })); }
]);
const OMNI = [
  ['Tabs', 'B', '--c-web', 'Release dashboard', 'Browser · harbour.dev/release'], ['Bookmarks', '★', '--c-web', 'Release process (wiki)', 'Browser'], ['History', '◷', '--c-web', 'Releases · Harbour changelog', 'Yesterday'],
  ['Notes', 'N', '--c-notes', 'Release checklist', 'Notes · edited today'], ['Files', 'F', '--c-web', 'release-notes-2.4.md', 'Files · Docs'], ['Tasks', '☑', '--c-term', 'Cut release branch', 'Team board · Due Fri'],
  ['Recipes', '▶', '--c-agent', 'Release recipe', 'Recipes'], ['Bots', 'A', '--c-agent', 'Release bot', 'Bot · idle'], ['Chats', '✉', '--c-agent', 'Release comms draft', 'Agent chat']
];
R['SRC-03'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'r', live: true, body: `<p class="cm-hint pad">Keep typing: search starts at 2 characters.</p>`, foot: `${nx('Type “release”')}` })),
  c => NB(pal({ anchor: 'in Notes', q: 'release', body: OMNI.map(([g, i, cc, t, s], k) => sec(g) + pr({ g: i, c: cc, t, s, sel: k === 3 })).join('') + `<p class="cm-hint pad">Up to five per group. Scroll for the rest.</p>`, foot: `${nx('Press Enter on the note')}`, cls: 'tall' })),
  c => sc({ app: 'notes', body: doc({ t: 'Release checklist', extra: '<ul class="cm-list"><li>Cut branch</li><li>Freeze strings</li><li>Smoke test on staging</li></ul>' }), over: toast('Opened in Notes: the app that owns the hit', {}) })
]);
R['SRC-04'] = flow([
  c => NB(pal({ anchor: 'in Harbour', q: 'invoice', body: sec('Notes') + pr({ g: 'N', c: '--c-notes', t: 'Invoice template', s: 'Notes' }) + sec('Files') + `<div class="cm-load">Searching Files…</div>` + sec('Tabs') + pr({ g: 'B', c: '--c-web', t: 'Invoices · Billing portal', s: 'Browser', sel: 1 }), foot: `<span class="mut">You switch to the Personal workspace while this runs.</span> ${nx('Answers land late')}` }), { tabs: [['Harbour', 0], ['Personal', 1]] }),
  c => NB(pal({ anchor: 'in Personal', q: 'invoice', notice: `<div class="cm-warnbar" role="status"><b>Files did not answer.</b> The other sources are shown. <button type="button" class="tb">Retry Files</button></div>`, body: sec('Notes') + pr({ g: 'N', c: '--c-notes', t: 'Invoice (Personal)', s: 'Notes · Personal' }) + `<p class="cm-hint pad">Harbour answers that landed after the switch were dropped.</p>`, foot: nx('Open a stale hit') })),
  c => NB(pal({ anchor: 'in Personal', q: 'invoice', body: sec('Tabs') + pr({ g: 'B', c: '--c-web', t: 'Invoices · Billing portal', s: 'Closed since you searched', dim: 1 }) }) + toast('That tab is gone. Search again to find it.', { err: 1, act: 'Search again' }))
]);
R['SRC-05'] = flow([
  c => NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0), foot: nx('Type “open app”') })),
  c => NB(pal({ anchor: 'in Notes', q: 'open app', live: true, body: sec('Actions') + pr({ g: '▭', t: 'Open app…', s: 'Pick an installed app', sel: 1, n: 1, k: kb('↵') }) + pr({ g: '▤', t: 'Open view…', s: 'Pick a view' }) })),
  (c, s) => { on(c, '[data-app]', 'click', n => { s.app = n.dataset.app; }); return NB(pal({ anchor: 'Open app', body: [['term', 'Terminal'], ['agent', 'Agent'], ['web', 'Browser'], ['dash', 'Dashboard']].map(([a, n], i) => pr({ ico: appIc(a), t: n, s: 'Opens in the focused pane', sel: i === 0, n: 1, attr: `data-app="${a}"`, k: i === 0 ? kb('↵') + ' ' + kb('⌥↵') : '' })).join(''), foot: `<span class="mut">${kb('↵')} opens in a pane. ${kb('⌥↵')} attaches to the stage strip.</span>` })); },
  (c, s) => { const a = s.app || 'term'; return sc({ app: a, tabs: [['Harbour', 1]], body: `<div class="cm-split"><div>${doc()}</div><div class="cm-pane new"><div class="cm-ph">${appIc(a)} <b>${APP[a].n}</b> ${pill('new pane', 'ok')}</div><p class="mut">Opened beside Notes. Press ⌥↵ next time to attach it to the stage strip instead.</p></div></div><div class="cm-strip" aria-label="Stage strip"><span>Stage:</span><span class="cm-sp">Notes</span><span class="cm-sp ghost">+ ${APP[a].n} (⌥↵)</span></div>` }); }
]);
R['SRC-06'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'post status', live: true, body: sec('Actions') + pr({ g: '↗', t: 'Post status to channel', s: 'Portal · takes a form', sel: 1, n: 1, k: pill('Sends outside', 'warn') }) + pr({ g: '＋', t: 'Create board task', s: 'Team board · takes a form', k: pill('Writes here', 'ok') }) })),
  (c, s) => NB(pal({ anchor: 'Post status to channel', body: `<div class="cm-form">${fld('Channel', '#launch', { ro: 0 })}${fld('Message', 'Release train slips to Thursday.', { ro: 0 })}<label class="cm-f"><span>Include link to Standup · Q3</span><input type="checkbox" checked></label></div>`, foot: `<span class="mut">Fields come from the action's schema.</span> ${nx('Run')}` })),
  c => NB(pal({ anchor: 'Post status to channel', body: `<div class="cm-form"><div class="cm-kv"><span>Channel</span><b>#launch</b></div><div class="cm-kv"><span>Message</span><b>Release train slips to Thursday.</b></div></div>`, foot: `${nx('Run')} <span class="mut">Running…</span>`, cls: 'busy' })),
  c => NB(pal({ anchor: 'Post status to channel', body: `<div class="cm-form"><div class="cm-kv"><span>Side effect</span>${pill('Sends outside Mini', 'warn')}</div><p class="cm-hint">This posts to 41 people in #launch and cannot be unsent. Reads and local writes would not ask.</p></div>`, foot: nx('Continue to confirm') })),
  c => NB(sheet('Post to #launch?', '<p>41 people will see “Release train slips to Thursday.”</p>', `<button type="button" class="btn sm">Cancel</button>${nx('Post it')}`)),
  c => NB(toast('Posted to #launch', { act: 'Open' }))
]);
R['SRC-07'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: '@triage why did last night’s build fail?', live: true, att: `<span class="cm-bot">@triage</span>`, body: `<p class="cm-hint pad">Questions and @bot mentions are sent to the Agent.</p>`, foot: nx('Show the Ask row') })),
  c => NB(pal({ anchor: 'in Notes', q: '@triage why did last night’s build fail?', body: pr({ g: 'A', c: '--c-agent', t: 'Ask Triage bot', s: 'why did last night’s build fail?', sel: 1, n: 1, k: kb('↵') }) + sec('Also') + pr({ g: '▥', t: 'Search “build fail” in workspace', s: 'Harbour' }) })),
  c => sc({ app: 'agent', rim: 'agent', cls: 'dim-pal', body: `<div class="cm-chat"><div class="cm-msg me">@triage why did last night’s build fail?</div><div class="cm-msg bot"><b>Triage bot</b> Reading the CI log for build 2291…<span class="cm-dots"><i></i><i></i><i></i></span></div></div><div class="cm-actions"><span class="mut">The palette is fading out as the run starts.</span> ${nx('Palette closed')}</div>`, over: `<div class="cm-pal ghosted" aria-hidden="true"><div class="cm-pi"><input class="cm-inp" value="" readonly aria-label="Closing"></div></div>`, tide: '' }),
  c => sc({ app: 'agent', rim: 'agent', body: `<div class="cm-chat"><div class="cm-msg me">@triage why did last night’s build fail?</div><div class="cm-msg bot"><b>Triage bot</b> Build 2291 failed on a flaky snapshot test in <code>pricing/</code>. Re-running that shard now.</div></div>`, island: islPill('agent', { t: 'Triage bot', n: 'running' }) })
]);
R['SRC-08'] = flow([
  (c, s) => { on(c, '[data-q]', 'click', n => { s.calc = n.dataset.q; }); return NB(pal({ anchor: 'in Notes', q: '5 km in mi', live: true, body: `<p class="cm-hint pad">Maths and units answer in place. Try one:</p><div class="cm-actions pad"><button type="button" class="btn sm" data-q="m" data-flow-next>12*4.5</button><button type="button" class="btn primary sm" data-q="u" data-flow-next>5 km in mi</button></div>` })); },
  (c, s) => { const m = s.calc === 'm'; return NB(pal({ anchor: 'in Notes', q: m ? '12*4.5' : '5 km in mi', body: pr({ ico: `<span class="ic big">=</span>`, th: `<span class="cm-ans">${m ? '54' : '3.107 mi'}</span>`, s: m ? '12 × 4.5' : '5 kilometres in miles', sel: 1, n: 1, k: kb('↵') + ' copy' }) })); },
  (c, s) => NB(toast(`Copied ${s.calc === 'm' ? '54' : '3.107 mi'} to the clipboard`, {}))
]);
R['SRC-09'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'yt cats', live: true, body: `<p class="cm-hint pad">Quicklinks are keyword + query.</p>`, foot: nx('Show the row') })),
  c => NB(pal({ anchor: 'in Notes', q: 'yt cats', body: pr({ g: '↗', t: 'Search YouTube for “cats”', s: 'Quicklink · yt', sel: 1, n: 1, k: kb('↵') }) + pr({ g: '↗', t: 'Search the web for “yt cats”', s: 'Default engine' }) })),
  c => sc({ app: 'web', body: web('https://www.youtube.com/results?search_query=cats', 'cats – YouTube', `<p class="mut cm-tpl">Template <code>https://www.youtube.com/results?search_query={query}</code>, with <code>{query}</code> = <b>cats</b></p>`) })
]);
R['SRC-10'] = flow([
  c => NB(pal({ anchor: 'in Notes', scopes: true, scope: 'Clipboard', body: `<div class="cm-optin"><b>Clipboard history is off</b><p>Keep the last 50 copies on this Mac. Anything copied from a password field or Vault is never stored.</p>${nx('Turn on')}</div>` })),
  c => NB(pal({ anchor: 'in Notes', scopes: true, scope: 'Clipboard', body: sec('Recent copies') + [['dark-mode tokens v2', 'Editor · 4 min ago'], ['https://harbour.dev/release', 'Browser · 11 min ago'], ['Standup · Q3 notes', 'Notes · 1 h ago']].map((x, i) => pr({ g: '⎘', t: x[0], s: x[1], sel: i === 0, n: i === 0 })).join('') + `<p class="cm-hint pad">${SV.lock} 1 concealed item was not stored.</p>` })),
  c => sc({ app: 'notes', body: doc({ extra: '<p class="cm-pasted">dark-mode tokens v2</p>' }) + `<div class="cm-actions">${nx('Clear Clipboard History')}</div>`, over: toast('Pasted into Notes, the front app', {}) }),
  c => NB(pal({ anchor: 'in Notes', scopes: true, scope: 'Clipboard', body: `<div class="cm-empty"><b>History cleared</b><p>Clipboard history and the pasteboard are empty.</p></div>`, foot: `<button type="button" class="btn sm">Clear Clipboard History</button> <span class="mut">Also in the System scope.</span>` }))
]);
const EMO = [['shrug', '¯\\_(ツ)_/¯'], ['shipped', '🚢'], ['sparkles', '✨']];
R['SRC-11'] = flow([
  (c, s) => { on(c, '[data-k]', 'click', n => { s.kind = n.dataset.k; }); return NB(pal({ anchor: 'in Notes', scopes: true, scope: 'All', body: `<p class="cm-hint pad">Choose what to insert:</p><div class="cm-actions pad"><button type="button" class="btn primary sm" data-k="snip" data-flow-next>Snippets</button><button type="button" class="btn sm" data-k="emoji" data-flow-next>Emoji</button></div>` })); },
  (c, s) => s.kind === 'emoji'
    ? NB(pal({ anchor: 'in Notes', q: 'ship', scopes: true, scope: 'Emoji', body: EMO.map((e, i) => pr({ ico: `<span class="ic big">${e[1].length > 3 ? '¯' : e[1]}</span>`, t: e[0], s: 'Emoji', sel: i === 1, n: i === 1 })).join('') }))
    : NB(pal({ anchor: 'in Notes', q: 'follow', scopes: true, scope: 'Snippets', body: pr({ g: '“', t: 'Meeting follow-up', s: 'Snippet · {name}, {date}', sel: 1, n: 1 }) + pr({ g: '“', t: 'Release follow-up', s: 'Snippet' }) })),
  (c, s) => s.kind === 'emoji'
    ? NB(toast('Inserted 🚢 at the cursor', {}), { body: doc({ extra: '<p class="cm-pasted">Shipped it 🚢</p>' }) })
    : NB(toast('Inserted snippet with placeholders filled', {}), { body: doc({ extra: '<p class="cm-pasted">Hi Marco, thanks for today. Follow-ups by Thu 4 Dec.<br><span class="mut">{name} and {date} were expanded.</span></p>' }) })
]);
const TILE = (l, r) => `<div class="cm-disp"><i class="cm-w" style="left:${l}%;width:${r}%"></i></div>`;
R['SRC-12'] = flow([
  c => desk('mac', { win: `<div class="cm-fake"><i></i><i></i></div>`, over: pal({ cls: 'float', body: sec('Recent') + rows(RECENT, 2), foot: nx('Type “tile”') }) }),
  c => desk('mac', { win: `<div class="cm-fake"></div>`, over: pal({ cls: 'float', q: 'tile', live: true, scopes: true, scope: 'Windows', body: ['Tile Window Left Half', 'Tile Window Right Half', 'Tile Window Top Half', 'Tile Window Bottom Half', 'Maximize Window', 'Center Window', 'Move Window to Next Display'].map((t, i) => pr({ g: '▥', t, s: 'Window', sel: i === 0, k: i < 4 ? kb('⌘' + (i + 1)) : '' })).join(''), foot: nx('Pick Tile Left Half') })}),
  c => desk('mac', { win: `<div class="cm-fake wide"></div>${TILE(0, 100)}`, over: pal({ cls: 'float', q: 'tile left', body: pr({ g: '▥', t: 'Tile Window Left Half', s: 'Snap active window to the left half', sel: 1, n: 1, k: kb('↵') }) }) }),
  c => desk('mac', { win: `<div class="cm-fake half"><i></i><i></i></div>${TILE(0, 50)}`, over: toast('Window tiled to the left half', {}) })
]);
R['SRC-13'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'system', live: true, body: sec('Recent') + rows(RECENT, 3), foot: nx('Show system commands') })),
  c => NB(pal({ anchor: 'in Notes', q: 'system', scopes: true, scope: 'Actions', body: [['⏻', 'Lock Mini', 'Lock and clear sensitive session state'], ['◐', 'Toggle Light / Dark Appearance', 'Switch between Light and Dark theme'], ['⌫', 'Clear Clipboard History', 'Wipe history and the pasteboard'], ['⏏', 'Quit Mini', 'Quit the desktop app']].map((x, i) => pr({ g: x[0], t: x[1], s: x[2], sel: i === 3, n: i === 3 })).join('') })),
  c => NB(sheet('Quit Mini?', '<p>Two things are still running. Quitting stops them.</p><ul class="cm-list"><li>Release bot: tests, 62%</li><li>harbour-2.4.dmg download, 71%</li></ul>', `<button type="button" class="btn sm">Keep working</button><button type="button" class="btn primary sm danger">Quit anyway</button>`))
]);
R['SRC-14'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'keynote', live: true, body: `<p class="cm-hint pad">Installed OS apps match by name too.</p>`, foot: nx('Show the row') })),
  c => NB(pal({ anchor: 'in Notes', q: 'keynote', body: pr({ g: 'K', t: 'Keynote', s: '/Applications/Keynote.app', sel: 1, n: 1, k: pill('OS app') + ' ' + kb('↵') }) })),
  c => desk('mac', { win: '<div class="cm-fake"></div>', over: toast('Opening Keynote…', {}), tray: '<span class="cm-dock">K</span>' })
]);
R['SRC-15'] = flow([
  c => NB(`<div class="cm-sheet use" role="img" aria-label="Usage over a week"><h3>Tile Window Left Half</h3><div class="cm-bars">${[2, 3, 1, 4, 3, 5, 6].map((h, i) => `<span style="--h:${h * 14}%"><i></i>${'MTWTFSS'[i]}</span>`).join('')}</div><p class="mut">Used 24 times this week. Recents, time of day and app all count.</p><div class="cm-sa">${nx('Open the palette')}</div></div>`, { body: '' }),
  c => NB(pal({ anchor: 'in Notes', q: 't', body: [['▥', 'Tile Window Left Half', 5], ['T', 'Terminal', 4], ['☑', 'Add as task', 3], ['▥', 'Tile Window Right Half', 1]].map((x, i) => pr({ g: x[0], t: x[1], s: 'Used ' + x[2] * 5 + ' times', sel: i === 0, k: `<span class="cm-freq" style="--w:${x[2] * 18}%"></span>` })).join(''), foot: `<span class="mut">Frequently used results rise.</span> ${nx('Open the row menu')}` })),
  c => NB(pal({ anchor: 'in Notes', q: 't', body: pr({ g: '▥', t: 'Tile Window Left Half', sel: 1 }) + pr({ g: 'T', t: 'Terminal' }) }) + `<div class="cm-menu" role="menu" aria-label="Row menu"><button type="button" role="menuitem" class="on" data-flow-next>Pin “Tile Window Left Half”</button><button type="button" role="menuitem">Hide from recents</button></div>`),
  c => NB(pal({ anchor: 'in Notes', q: 't', body: pr({ g: '▥', t: 'Tile Window Left Half', s: 'Pinned', k: '📌', sel: 1 }) + pr({ g: 'T', t: 'Terminal' }) }) + `<div class="cm-menu" role="menu" aria-label="Row menu"><button type="button" role="menuitem" class="on">Unpin “Tile Window Left Half”</button><button type="button" role="menuitem">Hide from recents</button></div>`)
]);
R['SRC-16'] = flow([
  c => sc({ app: 'web', body: web('harbour.dev/blog/launch', 'Launch week: what we learned', '<p>We <mark class="sel">cut onboarding from nine screens to four</mark> and activation rose.</p>') + `<div class="cm-actions">${nx('Press ⌘K')}</div>` }),
  c => sc({ app: 'web', body: web('harbour.dev/blog/launch', 'Launch week: what we learned'), over: pal({ anchor: 'in Browser', att: '“cut onboarding from nine screens to four…”', body: sec('With your selection') + pr({ g: 'A', c: '--c-agent', t: 'Ask about this', sel: 1 }) + pr({ g: 'N', c: '--c-notes', t: 'Save to Notes' }) + pr({ g: '☑', c: '--c-term', t: 'Add as task' }), foot: nx('Pick one') }) }),
  (c, s) => { on(c, '[data-pick]', 'click', (n, e) => { const r = c.root.querySelector('.cm-out'); if (r) r.textContent = n.dataset.pick; }); return sc({ app: 'web', body: web('harbour.dev/blog/launch', 'Launch week: what we learned'), over: pal({ anchor: 'in Browser', att: '“cut onboarding from nine screens…”', body: ['Ask about this|Agent opens with the quote attached', 'Save to Notes|Saved to Notes › Reading list', 'Add as task|Task added to Team board'].map((x, i) => pr({ g: ['A', 'N', '☑'][i], c: ['--c-agent', '--c-notes', '--c-term'][i], t: x.split('|')[0], sel: i === 1, attr: `data-pick="${esc(x.split('|')[1])}"` })).join(''), foot: `<span class="cm-out" role="status">Press a row to see what it does.</span>` }) }); }
]);
R['SRC-17'] = flow([
  c => NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0), foot: nx('Use the keys') })),
  (c, s) => { const L = ['Standup · Q3', 'Release dashboard', 'Tile Window Left Half', 'Toggle Light / Dark Appearance']; s.i = s.i || 0; ctxKeys(c, s, L, 'i'); return NB(pal({ anchor: 'in Notes', body: `<div class="cm-live-list" data-keys="${L.length}">${L.map((t, i) => pr({ g: '›', t, sel: i === s.i })).join('')}</div>`, foot: `<span class="mut">${kb('↑')} ${kb('↓')} move, ${kb('↵')} runs. Try them.</span> ${nx('Next')}` })); },
  c => NB(pal({ anchor: 'in Notes', q: 'tile', body: ['Left Half', 'Right Half', 'Top Half', 'Maximize'].map((t, i) => pr({ g: '▥', t: 'Tile Window ' + t, k: kb('⌘' + (i + 1)), sel: i === 1, n: i === 1 })).join(''), foot: `<span class="mut">${kb('⌘1')} to ${kb('⌘9')} run that row.</span>` })),
  (c, s) => { s.esc = 0; on(c, '[data-esc]', 'click', n => { const q = c.root.querySelector('.cm-inp'); const st = c.root.querySelector('.cm-escst'); if (q.value) { q.value = ''; st.textContent = 'First Esc cleared the field.'; } else { c.root.querySelector('.cm-pal').classList.add('ghosted'); st.textContent = 'Second Esc closed the palette.'; } }); return NB(pal({ anchor: 'in Notes', q: 'tile', live: false, body: pr({ g: '▥', t: 'Tile Window Left Half', sel: 1 }), foot: `<button type="button" class="btn sm" data-esc>Press Esc</button> <span class="cm-escst mut" role="status">Query is not empty.</span>` })) + ''; },
  c => NB(pal({ anchor: 'in Notes', body: ['Tile Window Left Half', 'Tile Window Right Half', 'Tile Window Top Half'].map((t, i) => pr({ g: '▥', t, sel: i === 1 })).join('') }) + live('“Tile Window Right Half, 2 of 3, selected.” The field is a combobox and the results a listbox.'))
]);
function ctxKeys(c, s, L, key) {
  c.after(root => {
    const draw = () => root.querySelectorAll('.cm-live-list .pr').forEach((b, i) => { b.classList.toggle('sel', i === s[key]); b.setAttribute('aria-selected', String(i === s[key])); });
    const h = e => { if (e.key === 'ArrowDown') { s[key] = (s[key] + 1) % L.length; draw(); e.preventDefault(); } else if (e.key === 'ArrowUp') { s[key] = (s[key] + L.length - 1) % L.length; draw(); e.preventDefault(); } };
    root.addEventListener('keydown', h);
    root.querySelectorAll('.cm-live-list .pr').forEach((b, i) => b.addEventListener('click', () => { s[key] = i; draw(); }));
  });
}
R['SRC-18'] = flow([
  c => NB(pal({ anchor: 'in Notes', q: 'zxqv lanterns', live: true, body: `<p class="cm-hint pad">Searching…</p>`, foot: nx('Nothing matches') })),
  c => NB(pal({ anchor: 'in Notes', q: 'zxqv lanterns', body: `<div class="cm-empty"><b>Nothing matches “zxqv lanterns”</b><p>Ask Mini or search the web instead.</p></div>` + pr({ g: 'A', c: '--c-agent', t: 'Ask Mini: “zxqv lanterns”', sel: 1 }) + pr({ g: '↗', t: 'Search the web for “zxqv lanterns”' }), foot: nx('Press Enter') })),
  c => sc({ app: 'agent', rim: 'agent', body: `<div class="cm-chat"><div class="cm-msg me">zxqv lanterns</div><div class="cm-msg bot"><b>Mini</b> I couldn't find that in your workspace. Did you mean the “Lantern” bookmark folder?</div></div>` })
]);
const setWin = (o = {}) => `<div class="cm-set"><div class="cm-side"><b>Settings</b>${['General', 'Appearance', 'Notifications', 'Models', 'Permissions', 'Voice'].map(x => `<span${o.hl === x ? ' class="on"' : ''}>${x}</span>`).join('')}</div><div class="cm-sm"><input class="cm-inp s" value="${esc(o.q || '')}" placeholder="Search settings" aria-label="Search settings"${o.live ? ' data-flow-enter' : ' readonly'}>${o.body || ''}</div></div>`;
R['SRC-19'] = flow([
  c => sc({ app: 'dash', rail: false, body: setWin({ body: `<p class="cm-hint">Every setting has keywords. Click the field.</p><div class="cm-actions">${nx('Focus the search')}</div>` }) }),
  c => sc({ app: 'dash', rail: false, body: setWin({ q: 'notif', live: true, body: `<div class="cm-actions">${nx('Show matches')}</div>` }) }),
  c => sc({ app: 'dash', rail: false, body: setWin({ q: 'notif', body: sec('Sections') + pr({ g: '🔔', t: 'Notifications', s: 'Section', sel: 1 }) + sec('Rows') + pr({ g: '›', t: 'Desktop notifications', s: 'Notifications' }) + pr({ g: '›', t: 'Notify when a task finishes', s: 'Notifications' }) + pr({ g: '›', t: 'Quiet hours', s: 'Notifications' }) + `<div class="cm-actions">${nx('Use ↑↓ then ↵')}</div>` }) }),
  (c, s) => { s.i = 1; ctxKeys(c, s, [0, 1, 2, 3], 'i'); return sc({ app: 'dash', rail: false, body: setWin({ q: 'notif', body: `<div class="cm-live-list">${['Notifications', 'Desktop notifications', 'Notify when a task finishes', 'Quiet hours'].map((t, i) => pr({ g: '›', t, sel: i === 1 })).join('')}</div><div class="cm-actions"><span class="mut">${kb('↑')} ${kb('↓')}</span> ${nx('Press ↵')}</div>` }) }); },
  c => sc({ app: 'dash', rail: false, body: setWin({ q: 'notif', hl: 'Notifications', body: `<div class="cm-rowset"><div><b>Desktop notifications</b><span>Tell me when Mini is in the background</span></div><span class="tg on" aria-label="on"></span></div><div class="cm-rowset hit"><div><b>Notify when a task finishes</b><span>Highlighted: the row you picked</span></div><span class="tg on" aria-label="on"></span></div><div class="cm-rowset"><div><b>Quiet hours</b><span>Off</span></div><span class="tg" aria-label="off"></span></div>` }) })
]);
R['SRC-20'] = flow([
  c => NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0), foot: nx('Type “search”') })),
  c => NB(pal({ anchor: 'in Notes', q: 'search', live: true, body: pr({ g: '⌕', t: 'Search this workspace…', s: 'Harbour only', sel: 1, n: 1, k: kb('↵') }) + pr({ g: '⌕', t: 'Search all workspaces…', s: 'Palette omni-search' }) })),
  c => NB(pal({ anchor: 'in Harbour', ph: 'Search Harbour', q: 'pricing', live: true, att: '<span class="cm-bot">Harbour only</span>', body: `<p class="cm-hint pad">Two other workspaces are not searched. Every app answers for this one only.</p>`, foot: nx('Show results') })),
  c => NB(pal({ anchor: 'in Harbour', q: 'pricing', att: '<span class="cm-bot">Harbour only</span>', body: sec('Notes') + pr({ g: 'N', c: '--c-notes', t: 'Pricing page copy', s: 'Notes' }) + sec('Files') + pr({ g: 'F', c: '--c-web', t: 'pricing-v3.fig', s: 'Files · Design' }) + sec('Browser') + pr({ g: 'B', c: '--c-web', t: 'Pricing · Competitors', s: 'Open tab' }) + sec('Team board') + pr({ g: '☑', c: '--c-term', t: 'Review pricing PR #418', s: 'Due Fri' }) }))
]);
R['SRC-21'] = flow([
  c => sc({ app: 'agent', body: `<div class="cm-chat"><div class="cm-msg bot"><b>Agent</b> Release comms draft is ready for review.</div></div><div class="cm-actions"><span class="mut">Inside the Agent view, ⌘K belongs to the Agent.</span> ${nx('Press ⌘K')}</div>`, over: '' }),
  c => sc({ app: 'agent', body: `<div class="cm-chat"><div class="cm-msg bot"><b>Agent</b> Release comms draft is ready for review.</div></div>`, over: pal({ anchor: 'in Agent', cls: 'agentpal', body: sec('Chats') + pr({ g: '✉', t: 'Release comms draft', s: 'Today', sel: 1 }) + pr({ g: '✉', t: 'Q3 planning', s: 'Yesterday' }) + sec('Bots') + pr({ g: 'A', c: '--c-agent', t: 'Triage bot', s: 'idle' }) + sec('Skills') + pr({ g: '✦', c: '--c-agent', t: 'Summarise thread', s: 'Skill' }), foot: nx('Pick one') }) }),
  c => sc({ app: 'agent', rim: 'agent', body: `<div class="cm-chat"><div class="cm-msg bot"><b>Triage bot</b> Switched. What should I look at?</div></div>`, over: toast('Chatting with Triage bot', {}) , tide: '' }).replace('<div class="cm-chat">', '<div class="cm-actions"><span class="mut">Press ⌘/ for shortcuts.</span> ' + nx('⌘/') + '</div><div class="cm-chat">'),
  c => sc({ app: 'agent', body: `<div class="cm-chat"></div>`, over: sheet('Shortcuts in the Agent', `<div class="cm-kvs"><span>${kb('⌘K')}</span><span>Chats, bots, skills</span><span>${kb('⌘/')}</span><span>This sheet</span><span>${kb('⌘↵')}</span><span>Send</span><span>${kb('⌘.')}</span><span>Stop the run</span></div>`, '') })
]);
/* ---------- NTF ---------- */
const bellBtn = (n, attr) => `<button type="button" class="cm-bell btn-like" aria-label="Inbox${n ? ', ' + n + ' unread' : ''}" ${attr || ''}>${SV.bell}${n ? `<b>${n}</b>` : ''}</button><span class="cm-av" aria-hidden="true">P</span>`;
const INBOX = [
  ['Marco approved your review on PR #418', 'Portal · 4 min', 1, 'A'], ['Jun mentioned you in #launch', 'Portal · 22 min', 1, 'J'], ['Weekly digest is ready', 'Portal · 1 h', 1, 'W'], ['Design crit moved to 3:00', 'Calendar · yesterday', 0, 'C']
];
const inbox = (o = {}) => `<div class="cm-inbox" role="dialog" aria-label="Inbox"><div class="cm-ih"><b>Inbox</b>${o.noMark ? '' : `<button type="button" class="tb"${o.markAttr || ''}>Mark all read</button>`}</div>${INBOX.map((x, i) => `<button type="button" class="cm-in${x[2] && !(o.read && o.read.includes(i)) ? ' un' : ''}"${i === (o.pick == null ? -1 : o.pick) && o.pickAttr ? ' ' + o.pickAttr : ''}><span class="cm-av s">${x[3]}</span><span><b>${esc(x[0])}</b><small>${esc(x[1])}</small></span></button>`).join('')}</div>`;
R['NTF-01'] = flow([
  c => NB('', { body: doc() + `<div class="cm-actions">${nx('Move to Archive')}</div>` }),
  c => NB(toast('Moved “Standup · Q3” to Archive', { act: 'Undo for 10 minutes', next: 1, bar: '6s' })),
  c => NB(toast('Moved “Standup · Q3” to Archive', { act: 'Undo for 10 minutes', bar: '6s' }) + `<div class="cm-ptr" aria-hidden="true">pointer over the toast: timer paused</div>`, { body: doc() + `<div class="cm-actions"><span class="mut">The bar stops while you hover or focus the toast.</span> ${nx('Read it aloud')}</div>` }),
  c => NB(toast('Moved “Standup · Q3” to Archive', { act: 'Undo for 10 minutes' }), { body: live('“Moved Standup Q3 to Archive. Undo for 10 minutes available.” Polite live region; it does not take focus.') })
]);
R['NTF-02'] = flow([
  c => NB('', { tr: bellBtn(3, 'data-flow-next'), body: doc() + `<p class="cm-hint">The bell shows 3 unread Portal notifications. Press it.</p>` }),
  c => NB(inbox({ pick: 0, pickAttr: 'data-flow-next' }), { tr: bellBtn(3) }),
  c => sc({ app: 'portal', body: `<div class="cm-card2"><b>PR #418 · Pricing page</b><p class="mut">Marco approved your review. 2 comments resolved.</p><div class="cm-actions"><span class="mut">The item opened in Portal, in the app that owns it.</span> ${nx('Back to the inbox')}</div></div>`, bell: 2, tr: bellBtn(2) }),
  c => NB(inbox({ read: [0], markAttr: ' data-flow-next' }), { tr: bellBtn(2) }),
  c => NB('', { tr: `<span class="cm-avs" role="img" aria-label="Online now: Marco, Jun, Aiko, and 2 more"><i>M</i><i>J</i><i>A</i><i class="more">+2</i></span>${bellBtn(0)}`, body: doc() + `<p class="cm-hint">Everything read, no badge. Online teammates stack beside the bell.</p>` })
]);
const REQS = [
  ['Release bot', 'A', '--c-agent', 'Run shell command', 'Terminal › harbour/api', 'Medium', 'warn', 'Waiting · 4:12'], ['Triage bot', 'A', '--c-agent', 'Read folder “Q3”', 'Files › Docs', 'Low', 'ok', 'Waiting · 9:40'],
  ['Orla (external)', 'O', '--c-guest', 'Connect as an agent', 'Mini › Agents', 'High', 'danger', 'Waiting · 14:03'], ['Priya', 'P', '--accent', 'Install “Sketch tool”', 'Library', 'Low', 'ok', 'Allowed once'], ['Release bot', 'A', '--c-agent', 'Question: which branch?', 'Agent › chat', '—', 'neutral', 'Expired']
];
const reqPage = o => `<div class="cm-req"><div class="cm-rh"><b>Requests</b><span class="mut">${o.cnt || '3 waiting'}</span></div>
<div class="cm-chips" role="group" aria-label="Filters"><button type="button" class="cm-sch" aria-pressed="${!o.f}">All</button>${['App: Terminal', 'Agent: Release bot', 'Status: Waiting'].map(f => `<button type="button" class="cm-sch" aria-pressed="${o.f === f}"${o.fAttr && o.f !== f && o.fFirst === f ? ' ' + o.fAttr : ''}>${f}</button>`).join('')}</div>
<div class="cm-rtab" role="table" aria-label="Requests">${REQS.filter(r => !o.only || o.only(r)).map((r, i) => `<button type="button" class="cm-rr${o.sel === i ? ' sel' : ''}${o.hl === 'who' ? ' hw' : ''}${o.hl === 'agent' ? ' ha' : ''}"${o.open && i === 0 ? ' ' + o.open : ''}><span class="who">${ic(r[1], r[2])}<b>${esc(r[0])}</b></span><span class="what">${esc(r[3])}<small>${o.hl === 'chain' ? `<span class="cm-chain">${esc(r[0])} › ${esc(r[4].replace(' › ', ' › '))}</span>` : esc(r[4])}</small></span>${pill(r[5], r[6] === 'danger' ? 'err' : r[6])}<span class="mut">${esc(r[7])}</span></button>`).join('')}</div></div>`;
R['NTF-03'] = flow([
  c => sc({ app: 'dash', dots: ['dash'], body: `<div class="cm-actions"><b>Needs you</b> <span class="mut">3 waiting</span></div><p class="cm-hint">Requests (A3) lives in the sidebar under Activity.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Open Requests</button></div>` }),
  c => sc({ app: 'dash', body: reqPage({ hl: 'who' }) + `<div class="cm-actions">${nx('Look at the agent')}</div>` }),
  c => sc({ app: 'dash', body: reqPage({ hl: 'agent' }) + `<div class="cm-actions"><span class="mut">Agents show as bots with a face. Humans show as people.</span> ${nx('Follow the chain')}</div>` }),
  c => sc({ app: 'dash', body: reqPage({ hl: 'chain', only: r => r[0] === 'Release bot' }) + `<div class="cm-actions"><span class="mut">Who asked, through which app, on which resource.</span> ${nx('Filter')}</div>` }),
  c => sc({ app: 'dash', body: reqPage({ f: 'Agent: Release bot', only: r => r[0] === 'Release bot', cnt: '1 waiting · 1 expired' }) + `<div class="cm-actions"><span class="mut">Filter by app, agent or status; they combine.</span> ${nx('Open one')}</div>` }),
  c => sc({ app: 'dash', body: reqPage({ sel: 0, only: r => r[0] === 'Release bot' }), over: reqSheet({ side: 1 }) })
]);
const reqSheet = (o = {}) => `<div class="cm-sheet req${o.side ? ' side' : ''}" role="dialog" aria-label="Request"><div class="cm-rsh"><span class="ic" aria-hidden="true" style="color:var(--c-agent)">A</span><div><b>Release bot wants to run a command</b><small class="cm-chain">Release bot › Terminal › harbour/api</small></div>${o.risk === false ? '' : pill('Medium risk', 'warn')}</div>${o.body === undefined ? `<pre class="cm-term s">git push origin main --force-with-lease</pre><p class="mut">Pushes 3 commits. Overwrites nothing that was not fetched.</p>` : o.body}${o.cd ? `<div class="cm-cd"><i style="width:${o.cd}%"></i><span>${o.cdt || 'Expires in 4:12'}</span></div>` : ''}<div class="cm-sa">${o.btns || ''}</div></div>`;
const DEC = ['Allow once', 'Allow for this task', 'Don’t allow'];
R['NTF-04'] = flow([
  c => sc({ app: 'dash', rim: 'hot', dots: ['dash'], body: reqPage({}), over: reqSheet({ btns: nx('Read the details') }) }),
  c => sc({ app: 'dash', rim: 'hot', body: reqPage({}), over: reqSheet({ btns: nx('Choose'), body: `<div class="cm-kvs"><span>Command</span><code>git push origin main --force-with-lease</code><span>Where</span><span>harbour/api · branch main</span><span>Why</span><span>“Ship the release once tests pass”</span><span>Risk</span><span>Medium: changes a shared remote</span></div>` }) }),
  (c, s) => { on(c, '[data-d]', 'click', n => { s.d = n.dataset.d; }); return sc({ app: 'dash', rim: 'hot', body: reqPage({}), over: reqSheet({ cd: 70, btns: DEC.map((d, i) => `<button type="button" class="btn sm${i === 0 ? ' primary' : ''}" data-d="${esc(d)}" data-flow-next>${esc(d)}</button>`).join('') + '<span class="mut">A push changes a shared remote, so it never offers Always.</span>' }) }); },
  (c, s) => sc({ app: 'dash', body: reqPage({}), over: reqSheet({ cd: 68, cdt: 'The clock stops when you decide', btns: `<span class="mut">Sending “${esc(s.d || 'Allow once')}”…</span> ${nx('See the result')}` }) }),
  (c, s) => { const d = s.d || 'Allow once', deny = d === 'Don’t allow'; return sc({ app: 'dash', body: `<div class="cm-card2"><div class="cm-actions">${pill(deny ? 'Not allowed' : d.startsWith('Allow once') ? 'Allowed once' : 'Allowed for the task', deny ? 'err' : 'ok')}<b>Release bot · Run shell command</b></div><p class="mut">${deny ? 'The agent is told no and carries on without it.' : 'The agent continues now.'}${d.startsWith('Always') ? ' A rule was added: Settings › Permissions.' : ''}</p></div>`, over: toast(deny ? 'Not allowed' : 'Release bot is pushing…', {}) }); }
]);
const needs = (o = {}) => `<div class="cm-wg"><div class="cm-wgh"><b>Needs you</b><span class="mut">${o.n == null ? 3 : o.n} waiting</span>${o.set ? pill('Inline approvals: on', 'ok') : ''}</div>${[['Release bot · git push', 'Medium'], ['Triage bot · read Q3', 'Low'], ['Orla · connect', 'High']].filter((x, i) => !o.gone || !o.gone.includes(i)).map((x, i) => `<div class="cm-wgr${o.hl === i ? ' hl' : ''}"><div><b>${esc(x[0])}</b><small>${x[1]} risk</small></div><span><button type="button" class="isb"${o.deny || ''}>Don’t allow</button><button type="button" class="isb hot"${i === 0 && o.ap ? ' ' + o.ap : ''}>Allow once</button></span></div>`).join('')}</div>`;
R['NTF-05'] = flow([
  c => sc({ app: 'dash', rim: 'hot', body: `<div class="cm-grid2">${needs({ ap: 'data-flow-next' })}<div class="cm-wg"><div class="cm-wgh"><b>This week</b></div><p class="mut">Runs 18 · Tasks done 11</p></div></div>` }),
  c => sc({ app: 'dash', body: `<div class="cm-grid2">${needs({ set: 1, hl: 0, ap: 'data-flow-next' })}<div class="cm-card2"><b>Dashboard › Settings</b><div class="cm-rowset"><div><b>Approve in the widget</b><span>Managed by your organisation</span></div><span class="tg on" aria-label="on"></span></div></div></div>` }),
  c => sc({ app: 'dash', body: `<div class="cm-grid2">${needs({ n: 2, gone: [0] })}<div class="cm-card2"><b>Release bot</b><p class="mut">Approved from the Dashboard. The row cleared; the request is in Activity.</p></div></div>`, over: toast('Approved: Release bot · git push', {}) })
]);
R['NTF-06'] = flow([
  c => sc({ app: 'dash', rim: 'hot', body: reqPage({}), over: reqSheet({ cd: 22, cdt: 'Expires in 0:26', btns: nx('Nobody answers') }) }),
  c => sc({ app: 'dash', rim: 'hot', body: reqPage({}), over: reqSheet({ cd: 2, cdt: 'Expires in 0:01', btns: `<span class="mut">The countdown ends.</span> ${nx('Expire')}` }) }),
  c => sc({ app: 'dash', body: reqPage({ only: r => r[7] === 'Expired' }), over: toast('A request from Release bot expired', {}), tide: `<div class="cm-actions pad">${nx('Tell the agent')}</div>` }),
  c => sc({ app: 'agent', body: panes(`<div class="cm-chat"><div class="cm-msg bot"><b>Release bot</b> The push request expired with no answer. Continuing without pushing; I will ask again if it is still needed.</div></div>`, `<div class="cm-card2"><b>Activity</b><p>10:42 · Request expired<br><span class="mut">Release bot · Run shell command · no decision</span></p></div>`) })
]);
const NOTIF = (plat, extra) => {
  const n = `<div class="cm-os ${plat}" role="alert"><b>Mini · Release bot needs OK</b><span>git push to harbour/api. Click to review.</span>${extra || ''}</div>`;
  return n;
};
R['NTF-07'] = flow([
  (c, s) => desk('mac', { win: '<div class="cm-fake fnd"><b>Slides</b><span>Mini is in the background</span></div>', island: '', over: `<div class="cm-actions pad2">${nx('Release bot asks for OK')}</div>` }),
  (c, s) => { s.p = s.p || 'mac'; on(c, '.cm-plat button', 'click', n => { s.p = n.dataset.plat; c.go(c.index); }); return `<div class="cm-pw">${platSeg(s.p, ['mac', 'win', 'linux'])}${desk(s.p, { win: '<div class="cm-fake fnd"><b>Slides</b></div>', over: `<button type="button" class="cm-os ${s.p}" data-flow-next><b>${s.p === 'win' ? 'Mini' : 'Mini · Release bot needs OK'}</b><span>git push to harbour/api. Click to review.</span></button>` })}</div>`; },
  c => sc({ app: 'dash', rim: 'hot', body: reqPage({ sel: 0 }), over: reqSheet({ cd: 80, btns: `<button type="button" class="btn sm">Don’t allow</button><button type="button" class="btn primary sm">Allow once</button>` }) })
]);
R['NTF-09'] = flow([
  c => sc({ app: 'term', body: term(['priya@harbour api % ./scripts/nightly-sync', '… 412 rows', 'error: upstream timed out', 'priya@harbour api % echo $?', '1']) + `<div class="cm-actions"><span class="mut">The shell ended with exit 1. The routine “Nightly sync” failed too.</span> ${nx('Alert in the island')}</div>` }),
  c => sc({ app: 'term', island: islPill('appr', { t: 'Nightly sync failed', n: '', attr: '' }), body: term(['error: upstream timed out']), over: `<div class="isl-card alert" role="alertdialog" aria-label="Alert"><div class="ir"><i class="d" style="--t:var(--c-hot)"></i><div><b>Routine “Nightly sync” failed</b><span>Exit 1 at 02:14. Upstream timed out.</span></div></div><div class="ib b2"><button type="button" class="isb" data-flow-next>Dismiss</button><button type="button" class="isb hot" data-flow-next>Open run log</button></div></div>` }),
  c => sc({ app: 'sched', body: `<div class="cm-card2"><b>Nightly sync · run log</b>${term(['02:14 start', '02:14 GET /v2/export', '02:15 error: upstream timed out'])}<div class="cm-actions"><span class="mut">Open went to the run. Dismiss would have cleared the card.</span> ${nx('Wait 15 minutes')}</div></div>` }),
  c => sc({ app: 'sched', island: islPill('dl', { t: 'Mini', n: '' }), body: `<div class="cm-card2"><b>Alert expired</b><p class="mut">Unanswered alerts leave the island after 15 minutes. The failed run stays in Activity.</p><div class="cm-bar15"><i></i><span>15:00</span></div></div>` })
]);
R['NTF-10'] = flow([
  c => sc({ app: 'agent', island: islPill('agent', { more: 3, attr: 'data-flow-next' }), body: `<p class="cm-hint">The pill shows the most important activity. Others sit behind +3. Click it.</p>` }),
  c => sc({ app: 'agent', island: islPill('agent', { more: 3 }), body: '', over: islCard(['appr', 'agent', 'timer', 'dl', 'voice'].slice(0, 4), { foot: `<div class="ib b2"><button type="button" class="isb" data-flow-next>Dismiss Download</button></div>` }) }),
  c => sc({ app: 'agent', island: islPill('agent', { more: 2 }), body: '', over: islCard(['appr', 'agent', 'timer']) + toast('Download dismissed. It keeps running.', {}) })
]);
R['NTF-12'] = flow([
  c => sc({ app: 'dash', body: `<div class="cm-wg"><div class="cm-wgh"><b>Widget gallery</b></div><div class="cm-wgr"><div><b>Weather</b><small>Lisbon · 14°</small></div><button type="button" class="btn primary sm" data-flow-next>Add to top bar</button></div></div>` }),
  c => sc({ app: 'dash', tr: `<span class="cm-wchip" role="button" tabindex="0">☀ 14° Lisbon</span>${bell(0)}`, body: `<p class="cm-hint">A chip: icon plus up to 24 characters, ellipsised after.</p><div class="cm-actions">${nx('Use the keyboard')}</div>` }),
  (c, s) => { s.i = 0; c.after(root => { const chips = [...root.querySelectorAll('.cm-wchip')]; const set = i => chips.forEach((x, k) => x.setAttribute('tabindex', k === i ? '0' : '-1')); root.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { s.i = (s.i + (e.key === 'ArrowRight' ? 1 : -1) + chips.length) % chips.length; set(s.i); chips[s.i].focus(); e.preventDefault(); } }); }); return sc({ app: 'dash', tr: `<span class="cm-wchip" role="button" tabindex="0">☀ 14° Lisbon</span><span class="cm-wchip" role="button" tabindex="-1">⏱ Focus 18:42</span><span class="cm-wchip" role="button" tabindex="-1">☑ 3 due</span>`, body: `<p class="cm-hint">One tab stop for the whole strip. ${kb('←')} ${kb('→')} move between chips.</p><div class="cm-actions">${nx('Open a chip menu')}</div>` }); },
  c => sc({ app: 'dash', tr: `<span class="cm-wchip on" role="button" tabindex="0">☀ 14° Lisbon</span>${bell(0)}`, over: `<div class="cm-menu tr" role="menu" aria-label="Weather chip"><button type="button" role="menuitem" class="on">Open Weather</button><button type="button" role="menuitem">Remove from top bar</button></div>`, body: '' })
]);
R['NTF-13'] = flow([
  c => `<div class="cm-pw">${phone(`<div class="cm-ph-n"><b>Needs You · 2</b><div class="cm-wgr"><div><b>Release bot · git push</b><small>harbour/api · medium</small></div></div><div class="cm-actions"><button type="button" class="btn sm" data-flow-next>Don’t allow</button><button type="button" class="btn primary sm" data-flow-next>Allow once</button></div></div>`, { desk: '' })}<p class="cm-hint">Also on a Touch Bar: Allow once and Don’t allow sit in the strip while a request waits.</p></div>`,
  c => `<div class="cm-pw">${phone(`<div class="cm-ph-n"><b>Approve “git push”?</b><p class="mut">Release bot · harbour/api</p><div class="cm-actions"><button type="button" class="btn sm">Cancel</button><button type="button" class="btn primary sm" data-flow-next>Confirm approve</button></div></div>`)}</div>`,
  c => `<div class="cm-pw">${phone(`<div class="cm-ph-n ok"><b>Approved</b><p class="mut">Sent to your Mac.</p></div>`)}${sc({ app: 'dash', body: reqPage({ only: r => r[0] === 'Release bot' }), over: toast('Answered from your phone · request closed', {}) })}</div>`
]);
/* ---------- VOI ---------- */
const WV = '<span class="wv" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>';
const FACE = { idle: 'Mini', ready: 'Tap the orb to talk', listening: 'Go ahead, I’m listening', thinking: 'Working out what you said…', answering: 'Mini', muted: 'Muted', error: 'Needs attention' };
const vi = (face, text, attr) => `<button type="button" class="isl vi ${face}" aria-label="Voice island: ${esc(face)}"${attr ? ' ' + attr : ''}>${face === 'idle' ? '<i class="d" style="--t:var(--muted)"></i>' : face === 'thinking' ? '<i class="spin"></i>' : face === 'error' ? '<i class="d" style="--t:var(--c-hot)"></i>' : `<i class="orb2${face === 'listening' || face === 'answering' ? ' live' : ''}"></i>`}${face === 'listening' ? WV : ''}<b>${esc(text || FACE[face])}</b>${face === 'answering' ? SV.spk : ''}</button>`;
const chat = m => `<div class="cm-chat">${m.map(x => `<div class="cm-msg ${x[0]}">${x[0] === 'bot' ? '<b>Mini</b> ' : ''}${esc(x[1])}</div>`).join('')}</div>`;
const AG = (island, msgs, o = {}) => sc({ app: 'agent', rim: o.rim, island, body: chat(msgs) + (o.extra || ''), over: o.over });
R['VOI-01'] = flow([
  c => AG(vi('idle'), [['bot', 'Release comms draft is ready for review.']], { extra: `<div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Hold ⌥Space</button><span class="mut">Hold Talk shortcut</span></div>` }),
  c => AG(vi('listening'), [['bot', 'Release comms draft is ready for review.']], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">The bar turned into an orb that moves with your voice.</span> ${nx('Speak')}</div>` }),
  c => AG(vi('listening', 'move the standup note to…'), [['bot', 'Release comms draft is ready for review.']], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">Words appear as you say them.</span> ${nx('Release the key')}</div>` }),
  c => AG(vi('thinking', 'move the standup note to Friday’s folder'), [['bot', 'Release comms draft is ready for review.']], { extra: `<div class="cm-actions"><span class="mut">Key released. Sending…</span> ${nx('Words reach the Agent')}</div>` }),
  c => AG(vi('thinking', 'Sent to Agent'), [['me', 'move the standup note to Friday’s folder'], ['bot', '…']], { rim: 'agent', extra: `<div class="cm-actions">${nx('Answer arrives')}</div>` }),
  c => AG(vi('answering', 'Moved it to Friday'), [['me', 'move the standup note to Friday’s folder'], ['bot', 'Moved “Standup · Q3” to Notes › Fri 5 Dec.']], { extra: `<div class="cm-actions"><span class="mut">${SV.spk} Spoken aloud. Turn this off in Voice settings.</span></div>` })
]);
R['VOI-02'] = flow([
  c => AG(vi('idle'), [], { extra: `<div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Tap ⌥Space once</button></div>` }),
  c => AG(vi('listening', 'Session open: speak any time'), [], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">A quick tap keeps the session open instead of holding.</span> ${nx('Orb listens')}</div>` }),
  c => AG(vi('listening', 'open the release dashboard'), [['me', 'what’s on today?'], ['bot', 'Design crit at 3:00 and the release freeze.']], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">Several turns, no key held.</span> ${nx('Go quiet')}</div>` }),
  c => AG(vi('listening', 'Closing in 12 s'), [['me', 'what’s on today?'], ['bot', 'Design crit at 3:00 and the release freeze.']], { extra: `<div class="cm-actions"><div class="cm-bar15 b90"><i></i><span>90 s of quiet ends the session</span></div> ${nx('Stop it yourself')}</div>` }),
  (c, s) => { on(c, '[data-stop]', 'click', n => { const r = c.root; r.querySelector('.cm-isw').innerHTML = vi('idle'); const rim = r.querySelector('.cm-sc'); rim && rim.removeAttribute('data-rim'); r.querySelector('.cm-stat').textContent = 'Session ended (' + n.dataset.stop + ').'; }); return AG(vi('listening', 'Listening'), [['me', 'what’s on today?'], ['bot', 'Design crit at 3:00 and the release freeze.']], { rim: 'voice', extra: `<div class="cm-actions"><button type="button" class="btn sm" data-stop="orb tapped">Tap the orb</button><button type="button" class="btn sm" data-stop="Esc">Press Esc</button><span class="cm-stat mut" role="status">Session is open.</span></div>` }); }
]);
const stage = (o = {}) => `<div class="cm-vstage"><div class="bigorb${o.live === false ? '' : ' live'}"></div><p class="cm-cap">${esc(o.t || 'move the standup note to Friday’s folder')}</p>${o.btn || ''}</div>`;
R['VOI-03'] = flow([
  c => AG(vi('listening', 'Listening', 'data-flow-next'), [['me', 'what’s on today?']], { rim: 'voice', extra: `<p class="cm-hint">Press the island to expand it into the stage.</p>` }),
  c => sc({ app: 'agent', rim: 'voice', rail: false, island: '', tr: '', body: stage({ btn: `<button type="button" class="btn sm" data-flow-next>Fold back to the bar</button>` }) }),
  c => AG(vi('listening'), [['me', 'what’s on today?'], ['bot', 'Design crit at 3:00 and the release freeze.']], { rim: 'voice', extra: `<p class="cm-hint">Folded back. The session never stopped.</p>` })
]);
R['VOI-04'] = flow([
  c => AG(vi('answering', 'Mini'), [['me', 'summarise the release status'], ['bot', 'Tests are green on three of five shards. Two are running.']], { extra: `<div class="cm-actions"><span class="mut">${SV.spk} The reply is read out loud.</span> ${nx('Narrate steps')}</div>` }),
  c => AG(vi('answering', 'Checking CI shard 4…'), [['me', 'rerun the failing shard'], ['bot', 'Opening CI… selecting shard 4… pressing Rerun.']], { rim: 'agent', extra: `<div class="cm-actions"><span class="mut">“Say what it’s doing” is on: each step is spoken.</span> ${nx('Talk over it')}</div>` }),
  c => AG(vi('listening', 'Barge-in: you’re speaking'), [['bot', 'Opening CI… selecting shard 4…']], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">You spoke over it. The voice ducks and stops.</span> ${nx('Quiet stop')}</div>` }),
  c => AG(vi('listening', 'Go ahead, I’m listening'), [['bot', 'Opening CI…'], ['me', 'wait, skip that one']], { rim: 'voice', extra: `<p class="cm-hint">Spoken audio stopped without a click. What you said is the next turn.</p>` })
]);
R['VOI-05'] = flow([
  c => AG(vi('ready', 'Tap the orb to talk'), [], { extra: `<div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Tap the orb, first time</button></div>` }),
  (c, s) => { on(c, '[data-e]', 'click', n => { s.err = n.dataset.e; }); return AG(vi('ready'), [], { over: `<div class="cm-scrim"></div><div class="cm-sheet os" role="alertdialog" aria-label="Microphone access"><h3>“Mini” would like to access the microphone</h3><p>Voice needs it to hear you.</p><div class="cm-sa"><button type="button" class="btn sm" data-e="denied" data-flow-next>Don’t Allow</button><button type="button" class="btn sm" data-e="missing" data-flow-next>Allow, but no input device</button><button type="button" class="btn primary sm" data-flow-go="4">Allow once</button></div></div>` }); },
  (c, s) => AG(vi('error', 'Needs attention'), [], { rim: 'hot', extra: `<div class="cm-actions"><span class="mut">${s.err === 'missing' ? 'No input found.' : 'Access was denied.'}</span> ${nx('Read the message')}</div>` }),
  (c, s) => AG(vi('error'), [], { rim: 'hot', extra: `<div class="cm-card2 err"><b>${s.err === 'missing' ? 'No microphone found' : 'Mini can’t use the microphone'}</b><p>${s.err === 'missing' ? 'Plug one in, or pick another input device in Voice settings.' : 'Allow it in System Settings › Privacy &amp; Security › Microphone, then try again.'}</p><div class="cm-actions"><button type="button" class="btn sm">Open System Settings</button>${nx('Retry')}</div></div>` }),
  c => AG(vi('listening'), [], { rim: 'voice', extra: `<div class="cm-actions"><span class="mut">The microphone works. Listening.</span></div>` })
]);
const vApp = (o = {}) => `<div class="cm-vapp"><div class="cm-seg3" role="tablist"><span class="on">Live</span><span>Settings</span><span>Debrief</span></div>${o.body || ''}</div>`;
R['VOI-06'] = flow([
  c => sc({ app: 'agent', body: `<div class="cm-actions"><b>Apps</b></div><p class="cm-hint">Voice sits in the sidebar with the other apps.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Open Voice</button></div>`, dots: [] }),
  c => sc({ app: 'agent', body: vApp({ body: `<div class="cm-grid2"><div class="cm-card2"><b>Status</b><p>${pill('Ready', 'ok')} Hold ⌥Space to talk</p><b>Provider</b><p>OpenAI · gpt-4o-transcribe</p><b>Shortcut</b><p>${kb('⌥')} ${kb('Space')} <button type="button" class="tb">Record new</button></p></div><div class="cm-card2"><b>History</b>${[['Today 10:42', 'move the standup note…'], ['Today 09:58', 'what’s on today?'], ['Yesterday', 'open the release dashboard']].map(x => `<div class="cm-kv"><span>${x[0]}</span><b>${x[1]}</b></div>`).join('')}</div></div><div class="cm-actions">${nx('Stop or replay')}</div>` }) }),
  (c, s) => { on(c, '[data-act]', 'click', n => { c.root.querySelector('.cm-stat').textContent = n.dataset.act === 'r' ? 'Replaying “what’s on today?” …' : 'Stopped. The session is closed.'; }); return sc({ app: 'agent', body: vApp({ body: `<div class="cm-card2"><b>Session · Today 09:58</b><p>“what’s on today?” → “Design crit at 3:00 and the release freeze.”</p><div class="cm-actions"><button type="button" class="btn sm" data-act="r">${SV.spk} Replay</button><button type="button" class="btn sm" data-act="s">Stop</button><span class="cm-stat mut" role="status">Idle.</span></div></div>` }) }); }
]);
const recBan = t => `<div class="cm-rec" role="status"><i></i> Recording · ${t} <span>Everyone on this call can see this banner.</span> <button type="button" class="tb">Stop</button></div>`;
const DRAFT = 'Standup, Thu: release train slips to Thursday if the migration review lands late. Marco owns staging. Jun is on call. Decision: freeze strings Wed.';
R['VOI-07'] = flow([
  c => sc({ app: 'agent', body: vApp({ body: `<p class="cm-hint">Live, Settings, and Debrief: turn a meeting into a draft you control.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Open Debrief</button></div>` }) }),
  c => sc({ app: 'agent', body: vApp({ body: `<div class="cm-card2"><b>Debrief</b><p class="mut">Nothing is recorded until you press Record. Nothing is saved after you close this.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Record</button><button type="button" class="btn sm" data-flow-next>Paste notes instead</button></div></div>` }) }),
  c => sc({ app: 'agent', rim: 'hot', body: vApp({ body: recBan('02:14') + `<div class="cm-wave">${WV}${WV}${WV}</div><div class="cm-actions">${nx('Stop and draft')}</div>` }) }),
  c => sc({ app: 'agent', body: vApp({ body: `<div class="cm-card2"><b>Draft</b><label class="cm-f"><span class="vh">Edit the draft</span><textarea class="cm-ta" rows="4">${esc(DRAFT)}</textarea></label><div class="cm-actions">${nx('Preview exactly')}</div></div>` }) }),
  c => sc({ app: 'agent', body: vApp({ body: `<div class="cm-card2 pv"><b>Exactly what will be shared</b><blockquote>${esc(DRAFT)}</blockquote><p class="mut">No audio, no names beyond what is above, no transcript.</p><div class="cm-actions"><button type="button" class="btn sm">Back to edit</button>${nx('Share')}</div></div>` }) }),
  c => sc({ app: 'agent', body: vApp({ body: `<div class="cm-card2"><b>Share to</b>${[['#launch', 'Portal channel · 41 people'], ['Standup · Q3', 'Note · only you']].map((x, i) => `<div class="cm-rowset"><div><b>${x[0]}</b><span>${x[1]}</span></div><button type="button" class="btn sm${i ? '' : ' primary'}">${i ? 'Save' : 'Share'}</button></div>`).join('')}</div>` }), over: toast('Shared to #launch', { act: 'Open' }) })
]);
R['VOI-09'] = flow([
  c => sc({ app: 'agent', body: `<p class="cm-hint">The Island app lives in the sidebar under Apps.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Open Island</button></div>` }),
  c => sc({ app: 'agent', island: islPill('agent'), body: `<div class="cm-vapp"><h4>Island</h4><p>The island in the middle of the top bar shows what is happening: runs, timers, downloads, a voice session.</p><div class="cm-card2 ok2">${SV.mic} Voice is connected. A voice session takes over the bar. <button type="button" class="btn sm">Start voice</button></div><div class="cm-actions">${nx('Entries shown')}</div></div>` }),
  (c, s) => { s.max = s.max || 3; on(c, '[data-max]', 'click', n => { s.max = +n.dataset.max; c.root.querySelectorAll('[data-max]').forEach(b => b.setAttribute('aria-pressed', String(b === n))); const keys = ['agent', 'timer', 'dl', 'appr', 'voice'].slice(0, s.max); c.root.querySelector('.cm-isw').innerHTML = islPill(keys[0], { more: keys.length - 1 || null }); c.root.querySelector('.cm-stat').textContent = `The island shows ${s.max} ${s.max === 1 ? 'entry' : 'entries'}; the rest sit behind +n.`; }); const keys = ['agent', 'timer', 'dl', 'appr', 'voice'].slice(0, s.max); return sc({ app: 'agent', island: islPill(keys[0], { more: keys.length - 1 || null }), body: `<div class="cm-vapp"><div class="cm-rowset"><div><b>Entries shown</b><span>How many activities the island shows at once.</span></div><div class="seg" role="group" aria-label="Entries shown">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-max="${n}" aria-pressed="${n === s.max}">${n}</button>`).join('')}</div></div><p class="cm-stat mut" role="status">The island shows ${s.max} entries; the rest sit behind +n.</p><div class="cm-actions">${nx('Voice button')}</div></div>` }); },
  (c, s) => { s.vb = s.vb !== false; on(c, '[data-vb]', 'click', n => { s.vb = !s.vb; n.setAttribute('aria-pressed', String(s.vb)); n.classList.toggle('on', s.vb); c.root.querySelector('.cm-vbtn').hidden = !s.vb; }); return sc({ app: 'agent', island: islPill('agent') + `<button type="button" class="cm-vbtn isl" aria-label="Start voice"${s.vb ? '' : ' hidden'}>${SV.mic}</button>`, body: `<div class="cm-vapp"><div class="cm-rowset"><div><b>Voice button</b><span>Show a Voice button next to the island when Voice is installed.</span></div><button type="button" class="tg${s.vb ? ' on' : ''}" data-vb aria-pressed="${s.vb}" aria-label="Voice button"></button></div></div>` }); }
]);
R['VOI-10'] = flow([
  c => NB(pal({ anchor: 'in Notes', body: sec('Recent') + rows(RECENT, 0), foot: nx('Type “voice”') })),
  c => NB(pal({ anchor: 'in Notes', q: 'voice', live: true, body: pr({ g: '●', c: '--c-voice', t: 'Start voice', s: 'Open a voice session', sel: 1, n: 1, k: kb('↵') }) + pr({ g: '▤', t: 'Open Voice', s: 'App' }) })),
  c => NB('', { island: vi('listening'), rim: 'voice', body: doc() + `<p class="cm-hint">The palette closed and the session started in the island.</p>` })
]);
R['VOI-11'] = flow([
  c => sc({ app: 'dash', body: `<div class="cm-card2"><b>Library › Installed</b>${[['Voice Island', '1.3 · replaced by Voice + Island', 1], ['Voice', '2.0', 0], ['Island', '2.0', 0]].map(x => `<div class="cm-rowset"><div><b>${x[0]}</b><span>${x[1]}</span></div>${x[2] ? pill('Old', 'warn') : ''}</div>`).join('')}</div><div class="cm-actions">${nx('Mini notices it')}</div>` }),
  c => sc({ app: 'dash', body: '', over: sheet('Switch to Voice and Island?', '<p>Voice Island is now two apps: Voice (hearing) and Island (showing). Mini can swap them in one step.</p>', `<button type="button" class="btn sm">Not now</button>${nx('Switch')}`) }),
  c => sc({ app: 'dash', body: `<div class="cm-card2"><b>Moving your settings</b>${[['Shortcut', '⌥Space', 'kept'], ['Speech provider', 'OpenAI', 'kept'], ['Spoken replies', 'On', 'kept'], ['History', 'Not carried over', 'by design']].map(x => `<div class="cm-kv"><span>${x[0]}</span><b>${x[1]} ${pill(x[2], x[2] === 'kept' ? 'ok' : '')}</b></div>`).join('')}<div class="cm-actions">${nx('Remove the old one')}</div></div>` }),
  c => sc({ app: 'dash', island: vi('idle'), body: `<div class="cm-card2 ok2"><b>Voice Island removed</b><p>Voice and Island are installed. Your shortcut still works.</p></div>`, over: toast('Switched to Voice + Island', {}) })
]);
/* menu bar, tray and notch */
const deskP = (c, s, o) => { s.p = s.p || 'mac'; on(c, '.cm-plat button', 'click', n => { s.p = n.dataset.plat; c.go(c.index); }); return `<div class="cm-pw">${platSeg(s.p)}${desk(s.p, o)}</div>`; };
const popF = (s, inner) => `<div class="cm-pop" data-plat="${s.p}" role="dialog" aria-label="Mini popover">${inner}</div>`;
R['VOI-12'] = flow([
  (c, s) => deskP(c, s, { dot: 1, miAttr: 'data-flow-next', over: `<p class="cm-capd">${s.p === 'win' || s.p === 'linux' ? 'Tray icon' : 'Menu-bar icon'} with a dot: something waits. Click it.</p>` }),
  (c, s) => deskP(c, s, { dot: 1, pop: popF(s, popBody({})), over: `<div class="cm-capd">${nx('Answer a request')}</div>` }),
  (c, s) => deskP(c, s, { dot: 1, pop: popF(s, popBody({ hl: 'needs', allow: 'data-flow-next', deny: 'data-flow-next' })) }),
  (c, s) => deskP(c, s, { pop: popF(s, popBody({ hl: 'now', needs: false, pause: 'data-flow-next' })) }),
  (c, s) => deskP(c, s, { pop: popF(s, popBody({ hl: 'wq', needs: false })), over: `<div class="cm-capd">Widgets and quick actions are the ones you chose.</div>` })
]);
R['VOI-13'] = flow([
  (c, s) => deskP(c, s, { pop: popF(s, popBody({ needs: false, custom: ' data-flow-next' })) }),
  (c, s) => deskP(c, s, { pop: popF(s, popBody({ needs: false, hl: 'wq', custom: ' data-flow-next' })), over: `<div class="cm-capd">Customize… opens the main window.</div>` }),
  c => sc({ app: 'dash', rail: false, body: `<div class="cm-set"><div class="cm-side"><b>Settings</b><span>General</span><span>Notifications</span><span class="on">Menu bar</span><span>Voice</span></div><div class="cm-sm"><h4>Menu bar</h4><p class="mut">The popover shows requests, running activities, and what you choose below.</p><div class="cm-actions">${nx('Pick widgets')}</div></div></div>` }),
  (c, s) => { s.pick = s.pick || { 'Next event': 1, 'Focus timer': 1, 'Weather': 0 }; on(c, '[data-w]', 'click', n => { const k = n.dataset.w; s.pick[k] = s.pick[k] ? 0 : 1; n.setAttribute('aria-pressed', String(!!s.pick[k])); n.classList.toggle('on', !!s.pick[k]); }); return sc({ app: 'dash', rail: false, body: `<div class="cm-vapp"><h4>Widgets in the popover</h4>${['Next event', 'Focus timer', 'Weather'].map(k => `<div class="cm-rowset"><div><b>${k}</b></div><button type="button" class="tg${s.pick[k] ? ' on' : ''}" data-w="${k}" aria-pressed="${!!s.pick[k]}" aria-label="${k}"></button></div>`).join('')}<h4>Quick actions</h4>${['New note', 'Start voice', 'Lock Mini'].map(k => `<label class="cm-chk"><input type="checkbox" checked> ${k}</label>`).join('')}<div class="cm-actions">${nx('Hide an app')}</div></div>` }); },
  (c, s) => { on(c, '[data-hide]', 'click', n => { n.setAttribute('aria-pressed', String(n.getAttribute('aria-pressed') !== 'true')); n.classList.toggle('on'); }); return sc({ app: 'dash', rail: false, body: `<div class="cm-vapp"><h4>Hide an app’s activities</h4><p class="mut">Hidden apps still ask for approval; only their progress rows leave the popover.</p>${['Terminal', 'Downloads', 'Release bot'].map((k, i) => `<div class="cm-rowset"><div><b>${k}</b></div><button type="button" class="tg${i === 0 ? ' on' : ''}" data-hide aria-pressed="${i === 0}" aria-label="Hide ${k}"></button></div>`).join('')}</div>` }); }
]);
const notchIsl = (p, expanded, ap) => expanded ? islCard(['appr', 'agent'], { cls: 'notch', attr: ap }) : islPill('appr', { cls: 'notchp', t: 'Needs you', n: '2', attr: ap });
R['VOI-14'] = flow([
  c => sc({ app: 'dash', rail: false, body: `<div class="cm-set"><div class="cm-side"><b>Settings</b><span>Notifications</span><span class="on">Island</span></div><div class="cm-sm"><div class="cm-rowset"><div><b>Notch island</b><span>A compact island at the notch. Without one, a pill under the menu bar.</span></div><button type="button" class="tg" aria-pressed="false" aria-label="Notch island" data-flow-next></button></div></div></div>` }),
  (c, s) => deskP(c, s, { dot: 1, island: notchIsl(s.p, false, 'data-flow-next'), noNotch: s.p === 'macnn', over: `<p class="cm-capd">${s.p === 'mac' ? 'Compact, at the notch.' : s.p === 'macnn' ? 'No notch: a pill under the menu bar.' : 'No notch: it floats at the top centre of the screen.'}</p>` }),
  (c, s) => deskP(c, s, { dot: 1, island: notchIsl(s.p, true), over: `<div class="cm-capd">Pointer over the island: it expands. ${nx('Press a button')}</div>` }),
  (c, s) => deskP(c, s, { island: `<div class="isl-card notch" role="dialog" aria-label="Activities">${islRow('agent')}<div class="ir"><i class="d" style="--t:var(--c-hot)"></i><div><b>Release bot · git push</b><span>Approved in place</span></div><div class="ib"><span class="mut">Allowed once</span></div></div></div>`, over: toast('Allowed once, without opening Mini', {}) })
]);
R['VOI-15'] = flow([
  (c, s) => { on(c, '[data-aud]', 'click', n => { s.aud = n.dataset.aud; }); return sc({ app: 'dash', island: islPill('appr'), body: `<p class="cm-hint">Two things wait and three run. Who is looking now?</p><div class="cm-actions"><button type="button" class="btn primary sm" data-aud="locked" data-flow-next>Lock Mini</button><button type="button" class="btn sm" data-aud="presenting" data-flow-next>Start presenting</button></div>` }); },
  (c, s) => { const pr2 = s.aud === 'presenting'; return desk('mac', { dot: 1, island: `<button type="button" class="isl notchp" aria-label="Counts only"><i class="d" style="--t:var(--c-hot)"></i><b>2 need you</b><em>3 running</em></button>`, pop: popF({ p: 'mac' }, popBody({ locked: 1, presenting: pr2 })), over: `<div class="cm-capd">Only counts, never names. ${nx('Try pressing')}</div>` }); },
  (c, s) => desk('mac', { dot: 1, island: `<button type="button" class="isl notchp" aria-disabled="true"><i class="d" style="--t:var(--c-hot)"></i><b>2 need you</b></button>`, pop: popF({ p: 'mac' }, popBody({ locked: 1, presenting: s.aud === 'presenting' })), over: toast(`Nothing acts while ${s.aud === 'presenting' ? 'presenting' : 'locked'}. Unlock Mini to answer.`, {}) })
]);
const lockScr = o => `<div class="cm-lock"><div class="cm-lt"><b>9:41</b><span>Thursday 4 December</span><span class="cm-lk">${SV.lock} Mini is locked</span></div><div class="cm-lw">${o.w || ''}</div>${o.foot || ''}</div>`;
const LW = (hl) => [
  `<div class="cm-lwi${hl === 0 ? ' hl' : ''}"><b>Calendar</b><span class="mut">1 event · hidden while locked</span><i class="lbar red"></i></div>`,
  `<div class="cm-lwi${hl === 1 ? ' hl' : ''}"><b>Focus</b><span>18:42 left</span><s class="ln w"><u style="width:38%"></u></s></div>`,
  `<div class="cm-lwi${hl === 2 ? ' hl' : ''}"><b>Tasks</b><span>3 due today</span><span class="mut">Titles hidden</span></div>`
].join('');
R['VOI-16'] = flow([
  c => sc({ app: 'dash', body: `<p class="cm-hint">Mini locks after 5 minutes idle, or from the palette.</p><div class="cm-actions"><button type="button" class="btn primary sm" data-flow-next>Lock Mini</button></div>` }),
  c => sc({ app: 'dash', rail: false, tr: '', cls: 'lockd', body: lockScr({ w: LW(-1), foot: `<p class="cm-capd s">Calendar: a count only. Focus: a bar. Tasks: a count. The audience level decides.</p><div class="cm-actions c">${nx('Try clicking')}</div>` }) }),
  c => sc({ app: 'dash', rail: false, tr: '', cls: 'lockd nope', body: lockScr({ w: LW(2) }), over: toast('Locked: unlock Mini to open anything here', {}) })
]);
window.COMMAND_RENDERERS = R;
}
