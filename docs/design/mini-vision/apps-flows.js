/* Mini design hub: Apps flows. Renderers for the 91 flows on apps.html. Global: window.APPS_RENDERERS.
   Every flow is defined with F(id, [screen per step]). Shared helpers: pane() draws any app window body,
   one wrapper per app (Notes, Board, Sched, Check, Focus, Dash, Cap, Cv, Create, Mold, Sys) builds its content. */
{
const R = window.APPS_RENDERERS = {};
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const V = (c, k, d) => (c.state[k] == null || c.state[k] === '' ? d : c.state[k]);

/* ---------- styles (injected once, all prefixed .ap) ---------- */
const CSS = `
.ap{overflow:hidden;position:relative;display:flex;flex-direction:column;min-height:390px;font-size:13px;line-height:1.45;color:var(--ink);container-type:inline-size;--ac:var(--accent)}
.ap-tb{display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--hair);flex-wrap:wrap;background:var(--win-bg)}
.ap-ic{width:22px;height:22px;border-radius:6px;display:grid;place-items:center;color:var(--on-ac);font-size:12px;background:var(--ac);flex:none}
.ap-sp{flex:1}.ap-row{display:flex;flex:1}
.ap-side{width:205px;flex:none;border-right:1px solid var(--hair);background:var(--surface-2);padding:10px;display:flex;flex-direction:column;gap:6px;overflow:hidden}
.ap-main{flex:1;padding:14px;display:flex;flex-direction:column;gap:10px;min-width:0;overflow-x:auto}
.ap-b{display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:30px;padding:0 12px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);cursor:pointer;font-size:12.5px;font-weight:550;color:var(--ink);text-decoration:none;white-space:nowrap}
.ap-b:hover{background:var(--surface-2)}.ap-b.pr{background:var(--ac);border-color:transparent;color:var(--on-ac)}.ap-b.pr:hover{filter:brightness(1.07)}
.ap-b.dg{color:var(--bad)}.ap-b.gh{border-color:transparent;background:transparent}.ap-b.sm{min-height:26px;padding:0 9px;font-size:12px}
.ap-b[aria-pressed=true],.ap-b.on{background:var(--accent-wash);border-color:var(--ac);color:var(--ac)}.ap-b:disabled{opacity:.45;cursor:default}
.ap-in{width:100%;min-height:32px;padding:6px 10px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);color:var(--ink);font:inherit;font-size:13px}
textarea.ap-in{resize:vertical;font-family:var(--mono);font-size:12.5px;line-height:1.55}
.ap-lbl{font:600 10.5px/1 var(--mono);letter-spacing:.07em;text-transform:uppercase;color:var(--muted)}
.ap-f{display:grid;gap:5px}.ap-f>span{font-size:12px;color:var(--muted)}.ap-err{color:var(--bad);font-size:12px}
.ap-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:999px;background:var(--surface-2);border:1px solid var(--hair);font-size:11.5px;color:var(--ink-2);white-space:nowrap}
.ap-chip.ok{background:var(--ground-wash);color:var(--ground-ink);border-color:transparent}.ap-chip.warn{background:var(--wild-wash);color:var(--wild);border-color:transparent}
.ap-chip.bad{background:light-dark(rgba(179,38,30,.1),rgba(255,138,128,.14));color:var(--bad);border-color:transparent}.ap-chip.ac{background:var(--accent-wash);color:var(--ac);border-color:transparent}
.ap-av{display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;color:#fff;font-size:10.5px;font-weight:700;flex:none}
.ap-card{border:1px solid var(--hair);border-radius:10px;background:var(--surface);padding:10px 12px;display:grid;gap:4px}
.ap-hi{outline:2px solid var(--ac);outline-offset:2px;border-radius:10px}
.ap-muted{color:var(--muted)}.ap-h{font-size:15px;font-weight:650;letter-spacing:-.01em;margin:0}.ap-p{margin:0;color:var(--ink-2)}
.ap-line{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.ap-grid{display:grid;gap:10px}
.ap-ov{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;padding:14px;background:rgba(8,10,20,.36)}
.ap-ov.end{justify-content:flex-end;align-items:stretch;padding:0}
.ap-sheet{width:min(100%,440px);max-height:100%;overflow:auto;border-radius:12px;background:var(--surface);border:1px solid var(--hair);box-shadow:0 20px 50px -12px rgba(0,0,0,.45);padding:16px;display:grid;gap:10px;align-content:start}
.ap-ov.end .ap-sheet{border-radius:12px 0 0 12px;width:min(100%,330px)}
.ap-toast{position:absolute;left:50%;bottom:12px;transform:translateX(-50%);z-index:6;display:flex;align-items:center;gap:10px;max-width:calc(100% - 24px);padding:9px 12px;border-radius:10px;background:var(--ink);color:var(--bg);font-size:12.5px;box-shadow:0 10px 30px -8px rgba(0,0,0,.5)}
.ap-toast .ap-b{min-height:24px;background:transparent;color:inherit;border-color:rgba(127,127,127,.5)}
.ap-tabs{display:flex;gap:2px;padding:2px;border-radius:9px;background:var(--surface-2);border:1px solid var(--hair);overflow-x:auto;max-width:100%}
.ap-tabs button{border:0;background:transparent;padding:4px 11px;border-radius:7px;font-size:12px;font-weight:550;color:var(--muted);cursor:pointer;white-space:nowrap}
.ap-tabs button[aria-current=true]{background:var(--surface);color:var(--ink);box-shadow:0 0 0 .5px var(--hair-2),0 1px 2px rgba(0,0,0,.08)}
.ap-nr{display:grid;gap:2px;text-align:left;padding:8px 9px;border-radius:8px;border:1px solid transparent;background:transparent;cursor:pointer;font-size:12.5px;width:100%}
.ap-nr:hover{background:var(--surface)}.ap-nr.cur{background:var(--surface);border-color:var(--hair)}.ap-nr span{color:var(--muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ap-ag{font-size:10.5px;color:var(--wild);font-weight:700}
.ap-doc{border:1px solid var(--hair);border-radius:10px;background:var(--surface);padding:14px 16px;display:grid;gap:6px;align-content:start;flex:1}
.ap-doc h3{margin:0;font-size:18px;letter-spacing:-.015em}.ap-doc p{margin:0;color:var(--ink-2)}
.ap-cb{display:flex;gap:8px;align-items:center}.ap-cb i{width:14px;height:14px;border-radius:4px;border:1.5px solid var(--hair-2);display:inline-block;flex:none}.ap-cb i.on{background:var(--ac);border-color:var(--ac)}
.ap-caret::after{content:"";display:inline-block;width:2px;height:1em;background:var(--ac);vertical-align:-2px;margin-left:1px;animation:apb 1s steps(2) infinite}@keyframes apb{50%{opacity:0}}
.ap-mark{background:var(--wild-wash);color:var(--wild);border-radius:3px;padding:0 2px}
.ap-ins{background:var(--ground-wash);color:var(--ground-ink);display:block;padding:1px 6px;border-radius:4px}.ap-del{background:light-dark(rgba(179,38,30,.1),rgba(255,138,128,.14));color:var(--bad);display:block;padding:1px 6px;border-radius:4px;text-decoration:line-through}
.ap-banner{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:9px 14px;background:var(--wild-wash);border-bottom:1px solid var(--hair);font-size:12.5px}
.ap-cols{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;flex:1}
.ap-col{background:var(--surface-2);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;min-height:130px;border:2px solid transparent}.ap-col.over{border-color:var(--ac);background:var(--accent-wash)}
.ap-col>h5{margin:0 0 2px;font:600 10.5px/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.ap-tk{display:grid;gap:5px;text-align:left;padding:8px 9px;border-radius:9px;background:var(--surface);border:1px solid var(--hair);font-size:12.5px;width:100%;cursor:pointer;color:var(--ink)}
.ap-tk b{font-weight:600}.ap-tk.blk{border-left:3px solid var(--bad)}.ap-tk.new{border-color:var(--ac);box-shadow:0 0 0 3px var(--accent-wash)}.ap-tk.done b{text-decoration:line-through;color:var(--muted)}
.ap-tbl{width:100%;border-collapse:collapse;font-size:12.5px}.ap-tbl th,.ap-tbl td{padding:7px 9px;text-align:left;border-bottom:1px solid var(--hair)}.ap-tbl th{font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--muted);background:var(--surface-2)}
.ap-bar{height:8px;border-radius:5px;background:var(--surface-2);overflow:hidden;min-width:60px}.ap-bar i{display:block;height:100%;background:var(--ac);border-radius:5px}
.ap-gantt{display:grid;gap:7px}.ap-gr{display:grid;grid-template-columns:110px 1fr;gap:8px;align-items:center;font-size:12px}.ap-gt{position:relative;height:22px;border-radius:6px;background:var(--surface-2)}.ap-gt i{position:absolute;top:3px;bottom:3px;border-radius:5px;background:var(--ac)}.ap-gt b{position:absolute;top:-1px;width:12px;height:12px;rotate:45deg;background:var(--wild)}
.ap-wg{display:grid;grid-template-columns:34px repeat(5,1fr);border:1px solid var(--hair);border-radius:10px;overflow:hidden;background:var(--surface);font-size:11.5px}
.ap-wg>div{border-left:1px solid var(--hair)}.ap-wg>div:first-child{border-left:0}
.ap-wh{padding:6px 4px;text-align:center;font-weight:600;border-bottom:1px solid var(--hair);background:var(--surface-2)}.ap-wh.today{background:var(--ac);color:var(--on-ac)}
.ap-wc{position:relative;height:290px}.ap-wc.today{background:var(--accent-wash)}.ap-wc>i{position:absolute;left:0;right:0;border-top:1px solid var(--hair)}
.ap-ev{position:absolute;left:3px;right:3px;padding:3px 5px;border-radius:6px;font-size:11px;line-height:1.25;overflow:hidden;background:var(--ec);color:#fff;border:0;text-align:left;cursor:pointer}
.ap-ev.ghost{background:transparent;border:1.5px dashed var(--ec);color:var(--ink)}.ap-ev.solo{outline:2px dashed rgba(255,255,255,.7);outline-offset:-4px}
.ap-slot{position:absolute;left:3px;right:3px;height:28px;border:1.5px dashed var(--ac);border-radius:6px;color:var(--ac);background:var(--surface);cursor:pointer;font-size:11px}
.ap-rv{position:relative;height:104px;border-radius:12px;overflow:hidden;background:linear-gradient(180deg,var(--water),var(--water-2));box-shadow:inset 0 0 0 1px var(--hair)}
.ap-rv i{position:absolute;font-style:normal;font-size:10.5px;font-weight:600;line-height:1.1}
.ap-rv .is{top:20px;height:56px;border-radius:50%/40%;background:var(--isle);color:var(--isle-ink);display:grid;place-items:center;padding:0 4px;text-align:center;overflow:hidden}
.ap-rv .cl{top:0;bottom:0;background:linear-gradient(180deg,var(--clear),transparent 130%);border-inline:1.5px solid rgba(255,255,255,.7);padding:4px;color:var(--ink)}
.ap-rv .bu{bottom:6px;transform:translateX(-50%);background:var(--surface);color:var(--buoy);border:1px solid var(--buoy);border-radius:999px;padding:2px 6px}
.ap-rv .nw{top:0;bottom:0;width:2px;background:var(--ac)}.ap-rv .ro{outline:2px dashed var(--isle-ink);outline-offset:-4px}
.ap-ring{position:relative;width:132px;height:132px;flex:none}.ap-ring svg{width:100%;height:100%;transform:rotate(-90deg)}.ap-ring b{position:absolute;inset:0;display:grid;place-items:center;font:600 24px var(--mono);letter-spacing:-.02em}
.ap-dim{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:10px;border-radius:12px;background:var(--surface-2)}.ap-dim>div{position:relative;border-radius:9px;background:var(--surface);border:1px solid var(--hair);padding:9px;display:grid;gap:5px;font-size:11.5px}
.ap-dim>div::after{content:"";position:absolute;inset:0;border-radius:9px;background:rgba(6,10,24,.9);opacity:var(--dm,.6)}.ap-dim>.lit::after{opacity:0}.ap-dim>.lit{box-shadow:0 0 0 2px var(--ac),0 0 28px -4px var(--ac)}
.ap-dim s{display:block;height:6px;border-radius:3px;background:var(--hair-2);text-decoration:none}
.ap-shore{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-radius:10px;background:linear-gradient(0deg,var(--water-2),var(--water));font-size:12px}
.ap-isl{display:inline-flex;align-items:center;gap:8px;padding:4px 12px;border-radius:999px;background:var(--ink);color:var(--bg);font:600 12px var(--mono)}
.ap-gw{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:9px}.ap-w{border:1px solid var(--hair);border-radius:12px;background:var(--surface);padding:10px 12px;display:grid;gap:5px;align-content:start;font-size:12.5px}.ap-w h5{margin:0;font-size:12.5px}.ap-w.s2{grid-column:span 2}.ap-w.fail{border-color:var(--bad)}.ap-w.pin{border-color:var(--ac)}.ap-w .why{font-size:11.5px;color:var(--wild);background:var(--wild-wash);border-radius:7px;padding:4px 7px}
.ap-w .rd{display:block;height:9px;border-radius:5px;background:var(--hair-2)}
.ap-sent{font-size:clamp(16px,2.3vw,19px);line-height:1.5;letter-spacing:-.01em;margin:0;max-width:46ch}.ap-sent b{font-weight:650;border-bottom:2px solid var(--ac)}
.ap-cv{position:relative;flex:1;min-height:250px;border-radius:10px;border:1px solid var(--hair);overflow:hidden;background:radial-gradient(var(--hair-2) 1px,transparent 1.5px) 0 0/18px 18px,var(--surface)}
.ap-sh{position:absolute;border:1.5px solid var(--ac);display:grid;place-items:center;font-size:12px;background:var(--accent-wash);color:var(--ink)}.ap-sh.el{border-radius:50%}.ap-sh.fr{background:transparent;border-style:dashed;place-items:start;padding:4px 6px;font-size:11px;color:var(--muted)}.ap-sh.st{background:var(--sticky);border-color:transparent;color:var(--sticky-ink);border-radius:3px;box-shadow:0 6px 10px -6px rgba(0,0,0,.4)}
.ap-sh.sel{outline:2px solid var(--ac);outline-offset:3px}.ap-cur{position:absolute;font-size:10.5px;font-weight:700;color:#fff;padding:1px 7px;border-radius:999px;pointer-events:none}.ap-cur::before{content:"▲ ";font-size:8px}
.ap-tool{display:flex;flex-direction:column;gap:4px;padding:8px;border-right:1px solid var(--hair);background:var(--surface-2)}.ap-tool .ap-b{width:36px;min-height:34px;padding:0}
.ap-msg{display:grid;gap:2px;padding:7px 10px;border-radius:10px;background:var(--surface-2);font-size:12.5px;max-width:92%}.ap-msg.me{background:var(--accent-wash);justify-self:end}
.ap-cr{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:flex-end;padding:12px;border-radius:12px;background:radial-gradient(120% 100% at 50% 0%,var(--water),var(--water-2))}.ap-cr div{display:grid;justify-items:center;gap:3px;font-size:11px}.ap-cr span{display:grid;place-items:center;border-radius:46% 54% 50% 50%/55% 50% 50% 45%;background:var(--cc);animation:apz var(--du,3s) ease-in-out infinite}.ap-cr span.zz{animation:none;opacity:.7}.ap-cr em{display:flex;gap:30%;width:50%;justify-content:center}.ap-cr em i{width:22%;aspect-ratio:1;border-radius:50%;background:#101820}.ap-cr span.zz em i{height:2px;aspect-ratio:auto;width:26%}@keyframes apz{50%{transform:scale(1.07)}}
.ap-code{font:12px/1.6 var(--mono);background:var(--surface-2);border:1px solid var(--hair);border-radius:10px;padding:10px 12px;white-space:pre-wrap;margin:0;color:var(--ink)}
.ap-code .k{color:var(--ac)}.ap-code .bp{background:var(--bad);color:#fff;border-radius:50%;display:inline-block;width:9px;height:9px;margin-right:6px}.ap-code .cu{background:var(--wild-wash);display:block}
.ap-step{display:flex;gap:8px;align-items:center;font-size:12.5px}.ap-step i{width:16px;height:16px;border-radius:50%;border:1.5px solid var(--hair-2);display:grid;place-items:center;font-size:10px;font-style:normal}.ap-step.on i{background:var(--ground-ink);border-color:transparent;color:var(--surface)}
.ap-seg{display:inline-flex;gap:2px;padding:2px;border-radius:9px;background:var(--surface-2);border:1px solid var(--hair)}.ap-seg button{border:0;background:transparent;padding:4px 11px;border-radius:7px;font-size:12px;color:var(--muted);cursor:pointer}.ap-seg button[aria-pressed=true]{background:var(--surface);color:var(--ink);box-shadow:0 0 0 .5px var(--hair-2)}
.ap-launch{display:flex;flex:1;min-height:340px}.ap-launch .ap-side{width:190px;border-right:1px solid var(--hair)}.ap-launch .ap-nr b::before{content:"";display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:7px;background:var(--dc,var(--hair-2))}
.ap-kbd{display:inline-block;min-width:1.7em;padding:1px 6px;border-radius:5px;border:1px solid var(--hair-2);border-bottom-width:2px;background:var(--surface);font:500 11.5px/1.5 var(--mono);text-align:center}
.ap-lg{display:grid;gap:6px}.ap-lg>div{display:grid;grid-template-columns:90px 1fr auto;gap:8px;align-items:center;font-size:12px}
@container (max-width:560px){.ap-row{flex-direction:column}.ap-side{width:auto;border-right:0;border-bottom:1px solid var(--hair);max-height:230px;overflow:auto}.ap-cols{grid-template-columns:1fr}.ap-wg{font-size:10px}.ap-dim{grid-template-columns:1fr}.ap-launch{flex-direction:column}.ap-launch .ap-side{width:auto;max-height:none;flex-direction:row;flex-wrap:wrap;border-right:0;border-bottom:1px solid var(--hair)}.ap-launch .ap-nr{width:auto}.ap-gr{grid-template-columns:70px 1fr}}
`;
try { const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); } catch (e) {}

/* ---------- tiny building blocks ---------- */
const nx = (l, c, x) => `<button type="button" class="ap-b ${c == null ? 'pr' : c}" data-flow-next ${x || ''}>${l}</button>`;
const go = (i, l, c) => `<button type="button" class="ap-b ${c || ''}" data-flow-go="${i}">${l}</button>`;
const bk = l => `<button type="button" class="ap-b gh" data-flow-back>${l || 'Back'}</button>`;
const btn = (l, c, x) => `<button type="button" class="ap-b ${c || ''}" ${x || ''}>${l}</button>`;
const chip = (t, k) => `<span class="ap-chip ${k || ''}">${t}</span>`;
const hue = n => { let h = 0; for (const c of String(n)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const av = n => `<span class="ap-av" style="background:hsl(${hue(n)} 52% 46%)" title="${esc(n)}">${esc(String(n).charAt(0))}</span>`;
const who = n => `<span class="ap-line" style="gap:5px">${av(n)}${esc(n)}</span>`;
const kbd = k => `<span class="ap-kbd">${k}</span>`;
const inp = (k, d, label, x) => `<input class="ap-in" data-st="${k}" value="${esc(d)}" aria-label="${esc(label)}" ${x || ''}>`;
const ta = (k, d, label, rows) => `<textarea class="ap-in" data-st="${k}" rows="${rows || 5}" aria-label="${esc(label)}">${esc(d)}</textarea>`;
const fld = (l, inner) => `<label class="ap-f"><span>${l}</span>${inner}</label>`;
const pk = (key, opts, cur, label) => `<div class="ap-seg" role="group" aria-label="${esc(label || key)}" data-pk="${key}">${opts.map(o => `<button type="button" data-v="${esc(o)}" aria-pressed="${o === cur}">${esc(o)}</button>`).join('')}</div>`;
const sheet = (inner, label, end) => `<div class="ap-ov${end ? ' end' : ''}"><div class="ap-sheet" role="dialog" aria-label="${esc(label || 'Dialog')}">${inner}</div></div>`;
const toast = (t, b) => `<div class="ap-toast" role="status"><span>${t}</span>${b || ''}</div>`;
const tabs = (items, cur, adv) => `<div class="ap-tabs" role="tablist">${items.map(t => `<button type="button" role="tab" aria-current="${t === cur}" ${t === adv ? 'data-flow-next' : ''}>${t}</button>`).join('')}</div>`;
const bar = p => `<span class="ap-bar"><i style="width:${p}%"></i></span>`;
const rowL = (a, b, r) => `<div class="ap-line" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--hair)"><span><b style="font-weight:600">${a}</b>${b ? `<br><span class="ap-muted">${b}</span>` : ''}</span>${r || ''}</div>`;
const note = t => `<p class="ap-muted" style="margin:0;font-size:12px">${t}</p>`;
const hi = (on, inner) => on ? `<div class="ap-hi">${inner}</div>` : inner;

const APPS = { notes: ['Notes', '✎', '#a8680f', '#e8b04a'], team: ['Team board', '▦', '#2f6fd0', '#7aa7ff'], sched: ['Schedule', '≋', '#1f7f73', '#5fd0c0'], check: ['Check-ins', '✓', '#7c5cd6', '#b39dff'], focus: ['Focus', '◐', '#4a5bd6', '#8f9cff'], dash: ['Dashboard', '◫', '#c4521a', '#ff9a63'], cap: ['Capital', '◇', '#1f8553', '#6fd9a0'], canvas: ['Canvas', '▱', '#c2337a', '#ff8fc0'], create: ['Creative', '✦', '#a63fb8', '#e29bf0'], mold: ['Moldable', '◈', '#4a66c4', '#9db4ff'], sys: ['System Monitor', '◉', '#58708a', '#9fb8d2'], portal: ['Portal', '◎', '#3a6ea5', '#8fbbef'], agent: ['Agent', '◆', '#c4521a', '#ff9a63'] };
const acv = k => `--ac:light-dark(${APPS[k][2]},${APPS[k][3]});--on-ac:light-dark(#fff,#0d0d10)`;
const ORDER = ['dash', 'notes', 'team', 'sched', 'check', 'focus', 'cap', 'canvas', 'create', 'mold', 'sys'];
const pane = (app, o) => { o = o || {}; const a = APPS[app]; return `<div class="ap" style="${acv(app)}"><div class="ap-tb"><span class="ap-ic" aria-hidden="true">${a[1]}</span><b>${o.title || a[0]}</b>${o.tabs || ''}<span class="ap-sp"></span>${o.tb || ''}</div>${o.banner || ''}<div class="ap-row">${o.side ? `<aside class="ap-side">${o.side}</aside>` : ''}<div class="ap-main">${o.main || ''}</div></div>${o.ov || ''}${o.toast || ''}</div>`; };
/* launcher: Mini sidebar with the app list; the target app advances */
const launch = (target, main) => `<div class="ap" style="${acv(target)}"><div class="ap-launch"><aside class="ap-side"><span class="ap-lbl">Apps</span>${ORDER.map(k => `<button type="button" class="ap-nr" style="--dc:${APPS[k][3]}" ${k === target ? 'data-flow-next' : ''} ${k === target ? 'aria-label="Open ' + APPS[k][0] + '"' : ''}><b>${APPS[k][0]}</b></button>`).join('')}</aside><div class="ap-main" style="align-items:center;justify-content:center;text-align:center">${main || `<span class="ap-muted">Choose an app in the sidebar.</span>`}</div></div></div>`;

/* ---------- wiring: inputs, pick groups, toggles, reveal ---------- */
const wire = (root, ctx) => {
  if (!root || !root.querySelectorAll) return;
  const st = ctx.state;
  root.querySelectorAll('[data-st]').forEach(el => {
    const k = el.getAttribute('data-st');
    if (el.type === 'checkbox') { if (st[k] == null) st[k] = !!el.checked; el.checked = !!st[k]; el.addEventListener('change', () => { st[k] = el.checked; }); return; }
    if (st[k] == null) st[k] = el.value; else el.value = st[k];
    el.addEventListener('input', () => { st[k] = el.value; });
  });
  root.querySelectorAll('[data-pk]').forEach(g => {
    const k = g.getAttribute('data-pk'), kids = Array.from(g.querySelectorAll('[data-v]'));
    if (st[k] != null) kids.forEach(b => b.setAttribute('aria-pressed', String(b.getAttribute('data-v') === st[k])));
    else { const on = kids.find(b => b.getAttribute('aria-pressed') === 'true'); if (on) st[k] = on.getAttribute('data-v'); }
    kids.forEach(b => b.addEventListener('click', () => { st[k] = b.getAttribute('data-v'); kids.forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  });
  root.querySelectorAll('[data-set]').forEach(el => el.addEventListener('click', () => { const p = el.getAttribute('data-set').split('='); st[p[0]] = p[1]; }));
  root.querySelectorAll('[data-reveal]').forEach(el => el.addEventListener('click', () => { root.querySelectorAll(el.getAttribute('data-reveal')).forEach(n => { n.hidden = !n.hidden; }); }));
  root.querySelectorAll('[data-drop]').forEach(d => { d.addEventListener('dragover', e => { e.preventDefault(); d.classList.add('over'); }); d.addEventListener('dragleave', () => d.classList.remove('over')); d.addEventListener('drop', e => { e.preventDefault(); ctx.next(); }); });
  root.querySelectorAll('[data-flip]').forEach(el => el.addEventListener('click', () => { el.setAttribute('aria-pressed', String(el.getAttribute('aria-pressed') !== 'true')); }));
};
/* F(id, [screen per step]) registers a flow; every step has its own screen function */
const F = (id, fns) => { R[id] = ctx => { const fn = fns[Math.min(ctx.index, fns.length - 1)]; const out = fn(ctx); if (ctx.after) ctx.after(root => wire(root, ctx)); return out; }; R[id].steps = fns.length; };

/* ================= NOTES ================= */
const NT = [['Launch checklist', 'Pricing page live, notes to press', 'atlas', 1], ['Meeting notes, Tue', 'Decisions on rollout', 'atlas', 0], ['Ideas', 'Offline mode, #later', 'later', 0], ['Reading list', 'Three links to read', '', 0]];
const nrow = (n, o) => { o = o || {}; return `<button type="button" class="ap-nr${o.cur ? ' cur' : ''}" ${o.adv ? 'data-flow-next' : ''}><b>${n[3] ? '★ ' : ''}${esc(n[0])}${n[4] ? ' <span class="ap-ag">◆ Agent</span>' : ''}</b><span>${esc(n[1])}</span>${n[2] ? chip('#' + n[2]) : ''}</button>`; };
const Notes = o => {
  o = o || {}; const items = o.items || NT;
  const side = `<input class="ap-in" placeholder="Search notes" aria-label="Search notes" value="${esc(o.q || '')}"><div class="ap-line" style="justify-content:space-between"><span class="ap-lbl">${o.view === 'trash' ? 'Trash' : 'Notes'}</span>${o.view === 'trash' ? '' : `<span class="ap-muted">${items.length}</span>`}</div>${o.pinHead ? '<span class="ap-lbl">Pinned</span>' : ''}${items.map((n, i) => nrow(n, { cur: o.cur === i, adv: o.adv === i })).join('')}`;
  const ed = o.editor || `<div class="ap-doc"><h3>${esc((items[o.cur || 0] || items[0])[0])}</h3><p>${esc((items[o.cur || 0] || items[0])[1])}</p></div>`;
  return pane('notes', { side: o.noSide ? '' : side, main: o.main || ed, tb: o.tb || '', banner: o.banner, ov: o.ov, toast: o.toast });
};
const mdTitle = b => (String(b || '').split('\n')[0].replace(/^#+\s*/, '').trim()) || 'Untitled';
const TB_NEW = `<button type="button" class="ap-b sm">Search</button>`;

F('APP-NOTES-01', [
  c => Notes({ tb: nx('+ New note', 'pr sm') + ' ' + kbd('⌘N'), main: `<div class="ap-doc" style="place-content:center;text-align:center"><p>Pick a note, or press ${kbd('⌘N')}.<br>"Save to Notes" from any page also creates one.</p></div>` }),
  c => Notes({ cur: -1, tb: btn('Search', 'sm'), main: `<div class="ap-doc ap-hi"><h3 class="ap-caret ap-muted">Untitled</h3><p class="ap-muted">Empty note, cursor ready. Start typing.</p></div><div>${nx('Start typing')}</div>` }),
  c => Notes({ cur: -1, main: `<div class="ap-doc"><span class="ap-lbl">Markdown</span>${ta('body', '# Launch checklist\n- [ ] Pricing page live\n- [ ] Notes to press', 'Note text', 7)}</div><div>${nx('Pause typing')}</div>` }),
  c => Notes({ cur: -1, main: `<div class="ap-doc"><h3>${esc(mdTitle(V(c, 'body', '# Launch checklist')))}</h3><div class="ap-cb"><i></i>Pricing page live</div><div class="ap-cb"><i></i>Notes to press</div></div><div class="ap-line">${chip('✓ Saved just now', 'ok')} ${nx('See it in the list')}</div>` }),
  c => Notes({ items: [[mdTitle(V(c, 'body', '# Launch checklist')), 'Pricing page live, notes to press', '', 0]].concat(NT.slice(1)), cur: 0, main: `<div class="ap-grid"><div class="ap-card"><span class="ap-lbl">Sidebar · Recent widget</span>${rowL(esc(mdTitle(V(c, 'body', '# Launch checklist'))), 'just now')}${rowL('Meeting notes, Tue', '2 days ago')}</div>${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-NOTES-02', [
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><p class="ap-caret">- [ ]</p></div><div>${nx('Finish the line')}</div>` }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><div class="ap-cb"><i></i>Pricing page live</div><p class="ap-caret">#atl</p><div class="ap-muted">The box is clickable. #tag turns into a chip when you pause.</div></div><div>${nx('Type #atlas')}</div>` }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><div class="ap-cb"><i></i>Pricing page live ${chip('#atlas', 'ac')}</div><p class="ap-caret">See [[</p></div><div>${nx('Link another note')}</div>` }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><div class="ap-cb"><i></i>Pricing page live ${chip('#atlas', 'ac')}</div><p>See [[</p><div class="ap-card" style="max-width:300px"><span class="ap-lbl">Link to a note</span>${nrow(NT[1], { adv: 1 })}${nrow(NT[2])}${nrow(NT[3])}</div></div>` }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><div class="ap-cb"><i></i>Pricing page live ${chip('#atlas', 'ac')}</div><p>See <span style="color:var(--ac);text-decoration:underline">Meeting notes, Tue</span> for the rollout decisions.</p></div><div>${nx('Open the linked note')}</div>` }),
  c => Notes({ cur: 1, main: `<div class="ap-doc"><h3>Meeting notes, Tue</h3><p>Decisions on rollout.</p><div class="ap-card ap-hi"><span class="ap-lbl">Linked from</span>${rowL('Launch checklist', 'mentions this note in line 4')}</div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-03', [
  c => Notes({ tb: nx('Search', 'pr sm') + ' ' + kbd('⌘⇧F'), main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press.</p></div>` }),
  c => Notes({ q: V(c, 'q', 'launch'), main: `<div class="ap-doc">${inp('q', 'launch', 'Search notes')}<p class="ap-muted">Searching titles and text as you type.</p>${nx('Show results')}</div>` }),
  c => Notes({ q: V(c, 'q', 'launch'), noSide: 1, main: `<div class="ap-grid"><span class="ap-lbl">2 results for "${esc(V(c, 'q', 'launch'))}"</span><button type="button" class="ap-nr cur" data-flow-next><b>Launch checklist</b><span>… the <mark class="ap-mark">launch</mark> checklist: pricing page live …</span></button><button type="button" class="ap-nr"><b>Meeting notes, Tue</b><span>… agreed to <mark class="ap-mark">launch</mark> to 10% first …</span></button></div>` }),
  c => Notes({ cur: 0, q: V(c, 'q', 'launch'), main: `<div class="ap-doc"><h3>Launch checklist</h3><p>The <mark class="ap-mark">launch</mark> checklist: pricing page live, notes to press.</p></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-04', [
  c => Notes({ main: `<div class="ap-doc"><h3>Select a note</h3><p>Open a row's menu with the three dots.</p><div class="ap-line">${nx('⋯ Row menu', 'pr sm')}</div></div>` }),
  c => Notes({ cur: 2, main: `<div class="ap-card" style="max-width:220px"><button type="button" class="ap-nr" data-flow-next><b>Pin</b></button><button type="button" class="ap-nr"><b>Duplicate</b></button><button type="button" class="ap-nr"><b>Export…</b></button><button type="button" class="ap-nr"><b style="color:var(--bad)">Delete</b></button></div>` }),
  c => Notes({ items: [['Ideas', 'Offline mode, #later', 'later', 1], NT[0], NT[1], NT[3]], pinHead: 1, cur: 0, main: `<div class="ap-grid"><div class="ap-card"><span class="ap-lbl">Dashboard · Pinned widget</span>${rowL('Ideas', 'pinned just now')}${rowL('Launch checklist', 'pinned')}</div>${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-NOTES-05', [
  c => Notes({ cur: 3, main: `<div class="ap-card" style="max-width:220px"><button type="button" class="ap-nr"><b>Pin</b></button><button type="button" class="ap-nr" data-flow-next><b style="color:var(--bad)">Delete</b></button></div>` }),
  c => Notes({ items: NT.slice(0, 3), cur: 0, toast: toast('Moved to Trash. Not deleted for good.', btn('Undo')) , main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press.</p></div><div>${nx('Open Trash', 'sm pr')}</div>` }),
  c => Notes({ view: 'trash', items: [['Reading list', 'Deleted just now · kept 30 days', '', 0]], cur: 0, tb: '', main: `<div class="ap-doc"><h3>Reading list</h3><p>Three links to read.</p></div><div class="ap-line">${nx('Select to restore', 'sm')}</div>` }),
  c => Notes({ view: 'trash', items: [['Reading list', 'Deleted just now', '', 0]], cur: 0, tb: `<button type="button" class="ap-b dg sm" data-reveal="#em">Empty Trash</button>`, main: `<div class="ap-doc"><h3>Reading list</h3><p>Three links to read.</p><div class="ap-line"><button type="button" class="ap-b pr sm" data-reveal="#rs">Restore</button></div></div><div id="rs" hidden class="ap-chip ok">Restored to Notes. Nothing lost.</div><div id="em" hidden class="ap-card"><b>Empty Trash?</b> This deletes 1 note for good.<div class="ap-line"><button type="button" class="ap-b dg sm" data-reveal="#em">Delete for good</button>${btn('Cancel', 'sm', 'data-reveal="#em"')}</div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-06', [
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press, announce on Friday.</p></div>`, tb: nx('History', 'sm') }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press, announce on Friday.</p></div>`, tb: btn('History', 'sm on'), ov: sheet(`<b>History</b>${nx('Show revisions', 'pr sm')}`, 'History') }),
  c => Notes({ cur: 0, ov: sheet(`<b>Revisions</b>${[['Today 14:02', 'You'], ['Today 11:40', 'Maya'], ['Yesterday 17:15', '◆ Agent'], ['Mon 09:30', 'You']].map((r, i) => `<button type="button" class="ap-nr ${i === 1 ? 'cur' : ''}" ${i === 1 ? 'data-flow-next' : ''}><b>${r[0]}</b><span>by ${r[1]}</span></button>`).join('')}`, 'Revisions', 1) }),
  c => Notes({ cur: 0, ov: sheet(`<b>Today 11:40 by Maya</b><span class="ap-ins">+ Pricing page live</span><span class="ap-del">- Pricing page: draft</span><span class="ap-del">- announce on Friday</span><div class="ap-line">${nx('Restore revision', 'pr sm')}${btn('Close', 'sm')}</div>`, 'Revision preview', 1) }),
  c => Notes({ cur: 0, main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press.</p></div>${go(0, 'Replay', 'sm')}`, toast: toast('Restored the 11:40 version. Your latest text is kept in History.') })
]);
F('APP-NOTES-07', [
  c => Notes({ cur: 0, banner: `<div class="ap-banner"><b>Two versions disagree.</b> You and Dev edited this note at the same time. ${nx('Compare', 'pr sm')}</div>`, main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Showing your version.</p></div>` }),
  c => Notes({ cur: 0, main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Mine · 14:02</span><span class="ap-ins">+ announce on Friday</span><p>Pricing page live</p></div><div class="ap-card"><span class="ap-lbl">Dev's · 14:03</span><span class="ap-del">- announce on Friday</span><span class="ap-ins">+ announce Monday</span><p>Pricing page live</p></div></div>${nx('Choose what to keep', 'sm pr')}` }),
  c => Notes({ cur: 0, main: `<div class="ap-card"><b>Which version do you want?</b><div class="ap-line"><button type="button" class="ap-b" data-flow-next data-set="keep=Mine">Keep mine</button><button type="button" class="ap-b" data-flow-next data-set="keep=Dev's">Keep theirs</button><button type="button" class="ap-b pr" data-flow-next data-set="keep=A merge of both">Merge</button></div>${note('Nothing is saved until you press one.')}</div>` }),
  c => Notes({ cur: 0, toast: toast('Saved. Kept: ' + esc(V(c, 'keep', 'A merge of both')) + '.'), main: `<div class="ap-doc"><h3>Launch checklist</h3><p>${chip('No banner. Saved only after your press.', 'ok')}</p></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-08', [
  c => pane('notes', { title: 'Notes · Atlas', side: `<span class="ap-lbl">Atlas project</span><button type="button" class="ap-nr" data-flow-next><b>Brief</b><span>shared by the team</span></button>${nrow(NT[0])}${nrow(NT[1])}`, main: `<div class="ap-doc"><p>Open Brief in the project sidebar.</p></div>` }),
  c => pane('notes', { title: 'Brief · Atlas', main: ['Goal', 'Scope', 'Risks', 'Open questions'].map((s, i) => `<div class="ap-card"><b>${s}</b><span class="ap-muted">${['Ship Atlas to 10% on Dec 12.', 'Web and desktop. No mobile.', 'Pricing copy waits on legal.', '2 open'][i]}</span></div>`).join('') + nx('Choose a section', 'sm pr') }),
  c => pane('notes', { title: 'Brief · Atlas', main: `<div class="ap-line">${kbd('↑')} ${kbd('↓')} choose · ${kbd('Enter')} edit</div>` + ['Goal', 'Scope', 'Risks', 'Open questions'].map((s, i) => `<button type="button" class="ap-nr ${i === 2 ? 'cur ap-hi' : ''}" ${i === 2 ? 'data-flow-next' : ''}><b>${s}</b><span>${['Ship Atlas to 10% on Dec 12.', 'Web and desktop. No mobile.', 'Pricing copy waits on legal.', '2 open'][i]}</span></button>`).join('') }),
  c => pane('notes', { title: 'Brief · Atlas', main: `<div class="ap-card"><b>Risks</b><p class="ap-p ap-caret">Pricing copy waits on legal.</p><div class="ap-line">${av('Maya')} Maya is also editing this section ${chip('live', 'warn')}</div></div>${nx('See saved drafts', 'sm pr')}` }),
  c => pane('notes', { title: 'Brief · Atlas', ov: sheet(`<b>Kept drafts for Risks</b><div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Kept draft · yours</span><span class="ap-ins">+ legal review by Dec 8</span></div><div class="ap-card"><span class="ap-lbl">Current</span><p class="ap-p">Pricing copy waits on legal.</p></div></div><div class="ap-line">${btn('Recover my draft', 'pr sm')}${btn('Drop it', 'sm')}${go(0, 'Replay', 'sm')}</div>`, 'Kept drafts') })
]);
F('APP-NOTES-09', [
  c => pane('notes', { title: 'Notes · Room: Atlas', side: `<span class="ap-lbl">Room entries</span>${nrow(NT[0], { adv: 0 })}${nrow(NT[1])}${nrow(NT[2])}`, main: `<div class="ap-card"><b>Org workspace</b><span class="ap-muted">Notes here are entries in the Atlas room. Everyone in the room sees them.</span><div class="ap-line">${['Maya', 'Dev', 'Iris', 'You'].map(av).join('')}</div></div><div>${nx('Open the room', 'sm pr')}</div>` }),
  c => pane('notes', { title: 'Notes · Room: Atlas', side: `<span class="ap-lbl">Pinned order</span>${nrow(NT[0], { cur: 1 })}${nrow(NT[1])}`, main: `<div class="ap-doc"><h3>Launch checklist</h3><p class="ap-caret">Pricing page live</p><div class="ap-line">${av('Dev')} Dev is typing <span class="ap-chip ac">live</span></div></div><div class="ap-line">${chip('Maya moved Meeting notes to the top', 'warn')} ${nx('Go offline', 'sm')}</div>` }),
  c => pane('notes', { title: 'Notes · Room: Atlas', banner: `<div class="ap-banner">Offline. 2 edits are waiting. They merge when you reconnect. ${btn('Reconnect', 'sm pr', 'data-reveal="#mg"')}</div>`, main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, <b>announce Monday</b></p></div><div id="mg" hidden class="ap-chip ok">Back online. Your 2 edits merged with Dev's. No conflicts.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-10', [
  c => pane('agent', { main: `<div class="ap-msg me">Capture today's decisions in Atlas notes.</div><div class="ap-card"><span class="ap-lbl">Tool call</span><code>notes.search({ q: "decisions" })</code><code>notes.create({ title: "Decisions, Thu" })</code><code>notes.update({ id: "n_91", text: "…" })</code></div>${nx('Show Notes', 'sm pr')}` }),
  c => Notes({ items: [['Decisions, Thu', 'Roll out to 10% on Dec 12', 'atlas', 0, 1]].concat(NT.slice(0, 3)), cur: 0, main: `<div class="ap-doc"><h3>Decisions, Thu ${chip('◆ Agent', 'warn')}</h3><p>Roll out to 10% on Dec 12. Pricing copy waits on legal.</p></div><div>${nx('Not quite right? Open History', 'sm')}</div>` }),
  c => Notes({ items: [['Decisions, Thu', 'Roll out to 10% on Dec 12', 'atlas', 0, 1]].concat(NT.slice(0, 3)), cur: 0, ov: sheet(`<b>Revisions</b>${rowL('Today 14:20 · ◆ Agent', 'created')}${rowL('Today 14:21 · ◆ Agent', 'updated text')}<div class="ap-line">${btn('Restore 14:20', 'pr sm', 'data-reveal="#ap-rev"')}</div><div id="ap-rev" hidden class="ap-chip ok">Reverted. The agent's edit stays in History.</div>${go(0, 'Replay', 'sm')}`, 'Revisions', 1) })
]);
F('APP-NOTES-11', [
  c => Notes({ cur: 0, tb: nx('⋯ Note menu', 'sm'), main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Pricing page live, notes to press.</p></div>` }),
  c => Notes({ cur: 0, ov: sheet(`<b>Export "Launch checklist"</b>${['Markdown (.md)', 'HTML (.html)', 'PDF (.pdf)', 'Word (.docx)', 'Print…'].map((x, i) => `<button type="button" class="ap-nr" ${i === 2 ? 'data-flow-next' : ''}><b>${x}</b></button>`).join('')}`, 'Export') }),
  c => Notes({ cur: 0, toast: toast('Saved Launch checklist.pdf to Downloads.', btn('Show in Finder')), main: `<div class="ap-doc"><h3>Launch checklist</h3><p>Checklist boxes, #tags and [[links]] kept in the PDF.</p></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-NOTES-12', [
  c => pane('notes', { title: 'Settings · Notes', main: `<div class="ap-card"><b>Sort notes by</b><span class="ap-muted">How the list is ordered.</span>${nx('Change…', 'sm pr')}</div>` }),
  c => pane('notes', { title: 'Settings · Notes', main: `<div class="ap-card"><b>Sort notes by</b>${pk('sort', ['Recent', 'Title'], 'Recent', 'Sort notes by')}<div>${nx('Apply', 'sm pr')}</div></div>` }),
  c => Notes({ items: V(c, 'sort', 'Recent') === 'Title' ? [NT[2], NT[0], NT[1], NT[3]].sort((a, b) => a[0] < b[0] ? -1 : 1) : NT, cur: 0, tb: chip('Sorted by ' + esc(V(c, 'sort', 'Recent')).toLowerCase(), 'ac'), main: `<div class="ap-doc"><p>The list is now in ${V(c, 'sort', 'Recent') === 'Title' ? 'A to Z order' : 'most recent order'}.</p>${go(0, 'Replay', 'sm')}</div>` })
]);

/* ================= TEAM BOARD ================= */
const COLS = ['To do', 'Doing', 'Done'];
const TK = [['t1', 'Pricing page copy', 0, 'Maya', 'Fri'], ['t2', 'Docs freeze', 0, 'Dev', 'Mon', 'blk'], ['t3', 'Release notes', 1, 'Iris', 'Thu'], ['t4', 'QA sweep', 1, '◆ Scout', 'Fri'], ['t5', 'Onboarding video', 0, 'Tomás', 'Dec 9'], ['t6', 'Fix export bug', 2, 'Dev', 'Wed']];
const tkc = (t, o) => { o = o || {}; const n = String(t[3]).replace('◆ ', ''); return `<button type="button" class="ap-tk${t[5] === 'blk' ? ' blk' : ''}${o.cls ? ' ' + o.cls : ''}" ${o.adv ? 'data-flow-next' : ''} ${o.drag ? 'draggable="true"' : ''}><b>${esc(t[1])}</b><span class="ap-line" style="gap:6px">${t[3] === '◆ Scout' ? chip('◆ Scout', 'warn') : av(n)}${chip('due ' + esc(t[4]))}${t[5] === 'blk' ? chip('blocked', 'bad') : ''}${o.extra || ''}</span></button>`; };
const cols = (cards, o) => { o = o || {}; return `<div class="ap-cols">${COLS.map((c, i) => `<div class="ap-col${o.over === i ? ' over' : ''}" ${o.drop === i ? 'data-drop' : ''}><h5>${c} · ${cards.filter(t => t[2] === i).length}</h5>${cards.filter(t => t[2] === i).map(t => tkc(t, { adv: o.adv === t[0], drag: o.drag === t[0], cls: o.hl === t[0] ? 'new' : '', extra: o.extra && o.extra[t[0]] })).join('')}</div>`).join('')}</div>`; };
const Board = o => {
  o = o || {}; const v = o.view || 'Board';
  return pane('team', { title: o.title || 'Team board · Atlas', tabs: tabs(['Board', 'Table', 'Timeline', 'Mine', 'Portfolio'], v, o.advTab), tb: o.tb || '', banner: o.banner, main: o.main || cols(o.cards || TK, o), ov: o.ov, toast: o.toast, side: o.side });
};
const drawer = (t, body, foot) => sheet(`<div class="ap-line" style="justify-content:space-between"><b>${t}</b>${btn('Close', 'gh sm')}</div>${body}${foot || ''}`, t, 1);
const taskBody = o => { o = o || {}; return `<h3 class="ap-h">${esc(o.title || 'Pricing page copy')}</h3><div class="ap-line">${chip(o.status || 'To do')} ${who('Maya')} ${chip('due ' + esc(o.due || 'Fri'))}</div><div class="ap-card"><span class="ap-lbl">Notes</span><span class="ap-p">Final copy for the three plans. Legal reviews Friday.</span></div><div class="ap-card"><span class="ap-lbl">Decision</span><span>Ship the new plan names? 2 of 3 agree</span><div class="ap-line">${btn('Agree', 'sm')}${btn('Not yet', 'sm')}</div></div>${o.extra || ''}<div class="ap-card"><span class="ap-lbl">History</span><span class="ap-muted">Maya moved this to To do · Tue 10:12</span></div>`; };

F('APP-TEAM-01', [
  c => launch('team', `<div><b>Team board</b><br><span class="ap-muted">Your organisation's shared task board.</span></div>`),
  c => Board({ title: 'Team board · Atlas', tb: chip('Columns set by your admin', 'ac'), main: cols(TK) + nx('Look at a card', 'sm pr') }),
  c => Board({ main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div>${tkc(TK[0], { cls: 'new' })}</div><div class="ap-card"><span class="ap-lbl">Card fields</span><span>Title</span><span>Assignee: person or agent</span><span>Due date</span><span>Status flag (blocked)</span></div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-TEAM-02', [
  c => Board({ tb: nx('+ New task', 'pr sm') }),
  c => Board({ ov: sheet(`<b>New task</b>${fld('Title', inp('title', 'Write launch email', 'Title'))}${fld('Notes', ta('tnotes', 'Draft for Friday send.', 'Notes', 2))}<div class="ap-grid" style="grid-template-columns:1fr 1fr">${fld('Due', inp('due', 'Fri', 'Due'))}${fld('Assignee', `<select class="ap-in" data-st="who" aria-label="Assignee"><option>Maya</option><option>Dev</option><option>◆ Scout (agent)</option></select>`)}</div><div class="ap-line">${nx('Create task', 'pr')}${btn('Cancel', 'sm')}</div>`, 'New task') }),
  c => Board({ cards: TK.concat([['t7', V(c, 'title', 'Write launch email'), 0, V(c, 'who', 'Maya').replace(' (agent)', ''), V(c, 'due', 'Fri')]]), hl: 't7', extra: { t7: chip('just now', 'ok') }, toast: toast('Created. Maya and Dev see it live.'), tb: `<span class="ap-line">${av('Maya')}${av('Dev')} viewing ${go(0, 'Replay', 'sm')}</span>` })
]);
F('APP-TEAM-03', [
  c => Board({ adv: 't3', drag: 't3', drop: 2, main: cols(TK, { adv: 't3', drag: 't3', drop: 2 }) + `<div class="ap-line">${note('Drag Release notes to Done, or focus it and press')} ${kbd('→')}</div>` }),
  c => Board({ cards: TK.map(t => t[0] === 't3' ? [t[0], t[1], 2, t[3], t[4]] : t), hl: 't3', tb: chip('Release notes → Done', 'ok') + nx('See it live', 'sm pr') }),
  c => pane('team', { title: 'Team board · Maya\'s screen', tb: chip('live', 'ac'), main: cols(TK.map(t => t[0] === 't3' ? [t[0], t[1], 2, t[3], t[4]] : t), { hl: 't3', extra: { t3: chip('moved by You · now', 'warn') } }) + `<div>${nx('Back on your screen', 'sm')}</div>` }),
  c => Board({ cards: TK.map(t => t[0] === 't3' ? [t[0], t[1], 2, t[3], t[4]] : t), toast: toast('Moved Release notes to Done.', btn('Undo', 'sm', 'data-flow-go="0"')) })
]);
F('APP-TEAM-04', [
  c => Board({ main: cols(TK, { adv: 't1' }) }),
  c => Board({ ov: drawer('Pricing page copy', taskBody(), nx('Edit', 'pr sm')) }),
  c => Board({ ov: drawer('Edit task', `${fld('Title', inp('title', 'Pricing page copy', 'Title'))}${fld('Due', inp('due', 'Fri', 'Due'))}${fld('Assignee', inp('as', 'Maya', 'Assignee'))}`, nx('Save', 'pr')) }),
  c => Board({ cards: TK.map(t => t[0] === 't1' ? [t[0], V(c, 'title', 'Pricing page copy'), 0, V(c, 'as', 'Maya'), V(c, 'due', 'Fri')] : t), hl: 't1', toast: toast('Saved. Everyone sees the change.'), tb: go(0, 'Replay', 'sm') })
]);
F('APP-TEAM-05', [
  c => Board({ ov: drawer('Pricing page copy', taskBody(), nx('Write a comment', 'pr sm')) }),
  c => Board({ ov: drawer('Pricing page copy', taskBody({ extra: `<div class="ap-card"><span class="ap-lbl">Comment</span><textarea class="ap-in" rows="2" aria-label="Comment" data-st="cm">Can you review the Pro plan line, </textarea></div>` }), nx('Mention someone', 'pr sm')) }),
  c => Board({ ov: drawer('Pricing page copy', taskBody({ extra: `<div class="ap-card"><span class="ap-lbl">Comment</span><span>Can you review the Pro plan line, @ma</span><div class="ap-card" style="padding:4px"><button type="button" class="ap-nr cur" data-flow-next><b>Maya Okafor</b><span>Atlas · designer</span></button><button type="button" class="ap-nr"><b>Marcus Hale</b><span>Northwind · finance</span></button></div></div>` })) }),
  c => Board({ ov: drawer('Pricing page copy', taskBody({ extra: `<div class="ap-card"><span class="ap-lbl">Comments</span><span>${av('You')} Can you review the Pro plan line, <b style="color:var(--ac)">@Maya Okafor</b>? · just now</span></div>` }), nx('See Maya\'s side', 'pr sm')) }),
  c => pane('dash', { title: 'Maya · Inbox', main: `<div class="ap-card ap-hi"><span class="ap-lbl">Mention</span><b>You mentioned Maya on "Pricing page copy"</b><span class="ap-muted">Can you review the Pro plan line…</span><div class="ap-line">${btn('Open task', 'pr sm')}</div></div>${go(0, 'Replay', 'sm')}` })
]);
const tableRows = (o) => { o = o || {}; const rows = (o.sort ? TK.slice().sort((a, b) => a[4] < b[4] ? -1 : 1) : TK).filter(t => !o.only || t[2] === o.only - 1); return `<table class="ap-tbl"><thead><tr><th>Task</th><th>Status ${o.sortKey === 's' ? '↑' : ''}</th><th>Assignee</th><th>Due ${o.sort ? '↑' : ''}</th></tr></thead><tbody>${rows.map(t => `<tr><td>${esc(t[1])}</td><td>${COLS[t[2]]}</td><td>${esc(t[3])}</td><td>${o.edit === t[0] ? `<input class="ap-in" value="${esc(t[4])}" aria-label="Due" style="width:90px;min-height:26px">` : esc(t[4])}</td></tr>`).join('')}</tbody></table>`; };
F('APP-TEAM-06', [
  c => Board({ advTab: 'Table', main: cols(TK) }),
  c => Board({ view: 'Table', main: `<div class="ap-line"><button type="button" class="ap-b sm on" data-flow-next>Sort by Due ↑</button></div>` + tableRows({ sort: 1 }) }),
  c => Board({ view: 'Table', main: `<div class="ap-line">${nx('Save the edit', 'pr sm')}${note('Click a cell to edit in place.')}</div>` + tableRows({ sort: 1, edit: 't3' }) }),
  c => Board({ view: 'Table', main: `<div class="ap-line">${chip('Status: Doing ×', 'ac')} ${chip('Assignee: anyone')} ${go(0, 'Replay', 'sm')}</div>` + tableRows({ only: 2 }) })
]);
const gantt = (o) => { o = o || {}; const rows = [['Pricing copy', 5, 30], ['Docs freeze', 25, 25], ['Onboarding video', o.moved ? 50 : 42, 30], ['Release notes', 15, 30]]; return `<div class="ap-gantt"><div class="ap-gr"><span></span><span class="ap-line" style="justify-content:space-between"><span class="ap-muted">Nov 30</span><span class="ap-muted">Dec 7</span><span class="ap-muted">Dec 14</span></span></div>${rows.map((r, i) => `<div class="ap-gr"><span>${r[0]}</span><div class="ap-gt">${i === 2 && o.drag ? `<i data-flow-next draggable="true" style="left:${r[1]}%;width:${r[2]}%;cursor:grab" aria-label="Onboarding video, drag to reschedule"></i>` : `<i style="left:${r[1]}%;width:${r[2]}%"></i>`}${i === 1 ? '<b style="left:74%" title="Release Dec 12"></b>' : ''}</div></div>`).join('')}</div>${o.foot || ''}`; };
F('APP-TEAM-07', [
  c => Board({ advTab: 'Timeline', main: cols(TK) }),
  c => Board({ view: 'Timeline', main: gantt({ foot: `<div class="ap-line">${chip('◆ Release Dec 12', 'warn')} ${nx('Rearrange', 'sm pr')}</div>` }) }),
  c => Board({ view: 'Timeline', main: gantt({ drag: 1, moved: 1, foot: `<div class="ap-line">${chip('Onboarding video: Dec 9 → Dec 11', 'ok')} ${note('Drag the bar; press it to confirm.')}</div>` }) })
]);
F('APP-TEAM-08', [
  c => Board({ main: `<div class="ap-line"><input class="ap-in" style="max-width:260px" placeholder="Search tasks" aria-label="Search tasks" data-st="q" value="docs"> ${nx('Search', 'pr sm')}</div>` + cols(TK) }),
  c => Board({ main: `<div class="ap-line"><input class="ap-in" style="max-width:200px" aria-label="Search tasks" value="${esc(V(c, 'q', 'docs'))}"><button type="button" class="ap-b sm" data-flip aria-pressed="false">Mine</button><button type="button" class="ap-b sm" data-flip aria-pressed="false">Overdue</button><button type="button" class="ap-b sm on" data-flip aria-pressed="true">Blocked</button>${nx('Apply filters', 'sm pr')}</div>` + cols(TK) }),
  c => Board({ main: `<div class="ap-line">${chip('"' + esc(V(c, 'q', 'docs')) + '"', 'ac')} ${chip('Blocked', 'ac')} <span class="ap-muted">1 of 6 tasks</span> ${nx('Clear filters', 'sm')}</div>` + cols(TK.filter(t => t[5] === 'blk')) }),
  c => Board({ main: `<div class="ap-line"><span class="ap-muted">6 of 6 tasks</span>${go(0, 'Replay', 'sm')}</div>` + cols(TK) })
]);
F('APP-TEAM-09', [
  c => Board({ advTab: 'Mine', main: cols(TK) }),
  c => Board({ view: 'Mine', main: `<span class="ap-lbl">My open tasks · 3 projects</span>${[['Pricing copy', 'Atlas'], ['Review brand deck', 'Harbor'], ['Q1 plan outline', 'Northwind ops']].map(r => rowL(r[0], r[1])).join('')}${nx('Mark one done', 'sm pr')}` }),
  c => Board({ view: 'Mine', main: `<span class="ap-lbl">My open tasks · 2 left</span>${rowL('<s>Pricing copy</s>', 'Atlas · done just now', chip('✓ done', 'ok'))}${rowL('Review brand deck', 'Harbor')}${rowL('Q1 plan outline', 'Northwind ops')}${go(0, 'Replay', 'sm')}` })
]);
F('APP-TEAM-10', [
  c => Board({ advTab: 'Portfolio', main: cols(TK) }),
  c => Board({ view: 'Portfolio', main: `<div class="ap-gw">${[['Atlas', 68, 'on track'], ['Harbor', 41, 'at risk'], ['Northwind ops', 90, 'on track']].map(p => `<div class="ap-w"><h5>${p[0]}</h5>${bar(p[1])}<span class="ap-line">${p[1]}% ${chip(p[2], p[2] === 'at risk' ? 'warn' : 'ok')}</span></div>`).join('')}</div>${nx('Open a project', 'sm pr')}` }),
  c => Board({ view: 'Portfolio', main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Risks</span>${rowL('Harbor: legal review late', 'blocks 3 tasks')}</div><div class="ap-card"><span class="ap-lbl">Dependencies</span>${rowL('Atlas docs → Harbor launch', 'waits on Dec 8')}</div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-TEAM-11', [
  c => Board({ main: cols(TK, { adv: 't4' }) }),
  c => Board({ ov: drawer('QA sweep', taskBody({ title: 'QA sweep', status: 'Doing' }), nx('▶ Run with Agent', 'pr')) }),
  c => pane('team', { title: 'Team board · Agent panel', main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div>${tkc(TK[3], { cls: 'new' })}</div><div class="ap-card"><span class="ap-lbl">Agent · ready to review</span><textarea class="ap-in" rows="4" aria-label="Prompt to send" data-st="p">Run the QA sweep for Atlas: check the pricing page, export and sign-up on web and desktop. Comment results on the card.</textarea>${nx('Send to the agent', 'pr sm')}</div></div>` }),
  c => Board({ ov: drawer('QA sweep', taskBody({ title: 'QA sweep', status: 'Doing', extra: `<div class="ap-card"><span class="ap-lbl">Comments</span><span>${chip('◆ Agent', 'warn')} Checked 14 pages. 2 problems: export button label, sign-up focus ring.</span></div>` }), go(0, 'Replay', 'sm')) })
]);
F('APP-TEAM-12', [
  c => Board({ main: cols(TK, { adv: 't2' }), tb: chip('Docs freeze waits on Pricing copy', 'warn') }),
  c => Board({ cards: TK, main: cols(TK) + `<div class="ap-line">${chip('Docs freeze stays in To do', 'bad')} ${nx('Try Start anyway', 'sm pr')}</div>` }),
  c => Board({ ov: sheet(`<b>Start anyway?</b><span class="ap-p">Docs freeze waits on <b>Pricing page copy</b> (Maya, due Fri, not done).</span><div class="ap-line">${nx('Start anyway', 'pr')}${btn('Cancel', '', 'data-flow-go="1"')}</div>`, 'Start anyway?') }),
  c => Board({ cards: TK.map(t => t[0] === 't2' ? [t[0], t[1], 1, t[3], t[4], 'blk'] : t), hl: 't2', toast: toast('Started. Maya is told the freeze began early.'), tb: go(0, 'Replay', 'sm') })
]);
F('APP-TEAM-13', [
  c => Board({ tb: nx('Board settings', 'sm') }),
  c => pane('team', { title: 'Board settings · admin', tabs: tabs(['Fields', 'Columns', 'Card fields'], 'Columns'), main: `<span class="ap-lbl">Columns</span>${['To do', 'Doing', 'Done'].map(x => `<div class="ap-line" style="padding:6px 0;border-bottom:1px solid var(--hair)">⠿ ${inp('col' + x, x, 'Column ' + x, 'style="max-width:200px"')}</div>`).join('')}${btn('+ Add column', 'sm')}${nx('Preview a card', 'sm pr')}` }),
  c => { c.after(root => { if (!root.querySelector) return; const cb = root.querySelector('[data-st="eff"]'), e = root.querySelector('[data-eff]'); if (cb && e) cb.addEventListener('change', () => { e.hidden = !cb.checked; }); }); return pane('team', { title: 'Board settings · admin', main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Card fields</span><label class="ap-cb"><input type="checkbox" checked> Assignee</label><label class="ap-cb"><input type="checkbox" checked> Due date</label><label class="ap-cb"><input type="checkbox" data-st="eff" ${V(c, 'eff', false) ? 'checked' : ''}> Effort (custom)</label></div><div><span class="ap-lbl">Live preview</span>${tkc(TK[0], { extra: `<span data-eff ${V(c, 'eff', false) ? '' : 'hidden'}>${chip('effort 3')}</span>` })}</div></div>${nx('Choose where to save', 'sm pr')}` }); },
  c => pane('team', { title: 'Board settings · admin', main: `<span class="ap-lbl">Save at</span>${pk('scope', ['Project', 'Workspace', 'Organisation'], 'Project', 'Save level')}${note('Organisation-level settings apply to every project and need an admin.')}<div class="ap-line">${nx('Save', 'pr')}${btn('Cancel', 'sm')}</div>` })
]);
F('APP-TEAM-14', [
  c => Board({ banner: `<div class="ap-banner"><b>Choose a template for your boards.</b> You can change it later. ${nx('Choose', 'pr sm')}</div>` }),
  c => pane('team', { title: 'Board templates', side: ['Simple', 'Software release', 'Content calendar'].map((t, i) => `<button type="button" class="ap-nr ${i === 1 ? 'cur' : ''}"><b>${t}</b></button>`).join(''), main: `<span class="ap-lbl">Software release</span><div class="ap-cols" style="grid-template-columns:repeat(4,1fr)">${['Backlog', 'In build', 'In review', 'Shipped'].map(x => `<div class="ap-col"><h5>${x}</h5><div class="ap-tk"><b>Sample card</b></div></div>`).join('')}</div>${nx('Use this template', 'pr sm')}` }),
  c => Board({ ov: sheet(`<b>Apply "Software release"?</b><span class="ap-p">Columns become Backlog, In build, In review, Shipped. Your 6 cards move to Backlog. You can undo this.</span><div class="ap-line">${nx('Apply', 'pr')}${btn('Cancel', 'sm')}</div>`, 'Apply template') }),
  c => pane('team', { title: 'Team board · Atlas', main: `<div class="ap-card"><b>Template applied.</b><span class="ap-muted">Prefer your old columns?</span><div class="ap-line">${btn('Keep my columns', 'sm', 'data-reveal="#kp"')}${go(0, 'Replay', 'sm')}</div></div><div id="kp" hidden class="ap-chip ok">Kept To do, Doing, Done. Nothing moved.</div>` })
]);
F('APP-TEAM-15', [
  c => Board({ tb: nx('⋯ Board menu', 'sm') }),
  c => Board({ tb: btn('⋯', 'sm on'), ov: sheet(`<b>Board menu</b><button type="button" class="ap-nr" data-flow-next><b>Share snapshot</b><span>A read-only copy for your org</span></button><button type="button" class="ap-nr"><b>Board settings</b></button>`, 'Board menu') }),
  c => Board({ ov: sheet(`<b>Share snapshot</b><span class="ap-p">Included: 6 tasks, 3 columns, assignees, due dates.<br>Not included: comments, history, private notes.</span>${bar(15)}<span class="ap-muted">38 KB of 256 KB</span><div class="ap-line">${nx('Send to org', 'pr')}${btn('Cancel', 'sm')}</div>`, 'Share snapshot') }),
  c => Board({ toast: toast('Sent to Northwind. Everyone in the org can open it.'), main: cols(TK) + `<div>${nx('See what teammates see', 'sm pr')}</div>` }),
  c => pane('team', { title: 'Snapshot · Atlas · Thu 14:02', banner: `<div class="ap-banner">Read-only snapshot from You. It does not update. ${btn('Ask for the live board', 'sm')}</div>`, main: cols(TK) + go(0, 'Replay', 'sm') })
]);
F('APP-TEAM-16', [
  c => pane('team', { title: 'Team board', side: `<span class="ap-lbl">Workspaces</span><button type="button" class="ap-nr" data-flow-next><b>Personal</b><span>Local · this device</span></button><button type="button" class="ap-nr"><b>Northwind</b><span>Organisation</span></button>`, main: `<div class="ap-card"><b>Switch to Personal</b><span class="ap-muted">A local workspace.</span></div>` }),
  c => pane('team', { title: 'Team board · Personal', tb: chip('On this device', 'ok'), main: cols(TK.slice(0, 3).map(t => [t[0], t[1], t[2], 'You', t[4]])) + `<div class="ap-line">${note('Saved only on this Mac. Nothing leaves your device.')} ${nx('Check the views', 'sm pr')}</div>` }),
  c => pane('team', { title: 'Team board · Personal', tabs: tabs(['Board', 'Table', 'Timeline', 'Mine'], 'Board'), tb: chip('No portal needed', 'ac'), main: cols(TK.slice(0, 3).map(t => [t[0], t[1], t[2], 'You', t[4]])) + `<div class="ap-line">${note('Same views. No people, Portfolio or sharing in a local workspace.')} ${go(0, 'Replay', 'sm')}</div>` })
]);
const KEYS = [['j / k', 'Move down / up'], ['h / l', 'Move between columns'], ['e', 'Edit the card'], ['n', 'New task'], ['/', 'Search'], ['Esc', 'Close']];
F('APP-TEAM-17', [
  c => Board({ main: cols(TK) + `<div class="ap-line">${nx('Press ?', 'sm pr')} ${note('Shortcuts work whenever the board has focus.')}</div>` }),
  c => Board({ ov: sheet(`<div class="ap-line" style="justify-content:space-between"><b>Keyboard shortcuts</b>${kbd('Esc')}</div>${KEYS.map(k => rowL(k[1], '', kbd(k[0]))).join('')}${nx('Try the keys', 'pr sm')}`, 'Keyboard shortcuts') }),
  c => Board({ ov: sheet(`<b>Keyboard shortcuts</b>${KEYS.map((k, i) => rowL(k[1], '', i < 3 ? `<b>${kbd(k[0])}</b>` : kbd(k[0]))).join('')}${nx('Close and use them', 'pr sm')}`, 'Keyboard shortcuts') }),
  c => Board({ main: cols(TK, { hl: 't3' }) + `<div class="ap-line">${kbd('j')} moved to Release notes · ${kbd('e')} opens edit ${nx('Press Esc', 'sm')}</div>` }),
  c => Board({ main: cols(TK) + `<div class="ap-line">${chip('Dialog closed with Esc', 'ok')} ${go(0, 'Replay', 'sm')}</div>` })
]);

/* ================= SCHEDULE (week grid + the river strip from the concept) ================= */
const EVC = { meeting: '#2f6fd0', brainstorm: '#8a5cd6', build: '#1f8478', review: '#b85c12', task: '#c2410c', check: '#7c5cd6', focus: '#4a5bd6' };
const hm = h => { const m = Math.round(h * 60); return Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0'); };
const EV = [[0, 9.5, 10, 'Standup', 'meeting'], [1, 9.5, 10, 'Standup', 'meeting'], [2, 9.5, 10, 'Standup', 'meeting'], [3, 9.5, 10, 'Standup', 'meeting'], [4, 9.5, 10, 'Standup', 'meeting'], [1, 13, 14.5, 'Brainstorm: pricing', 'brainstorm'], [2, 10, 12, 'Build session', 'build'], [3, 11, 12, 'Design review', 'review'], [3, 14, 14.5, '1:1 with Priya', 'meeting'], [3, 16, 17, 'Release sync', 'meeting'], [4, 11, 12, 'Planning review', 'review']];
const OVL = [[3, 15, 15.5, 'Docs due', 'task', 'ghost'], [4, 15, 15.5, 'Weekly check-in', 'check', 'ghost'], [3, 10, 11, 'Focus: API review', 'focus', 'ghost']];
const week = o => {
  o = o || {}; const evs = (o.events || EV).concat(o.overlay ? OVL : []), top = h => ((h - 8) * 10) + '%';
  const days = ['Mon 30', 'Tue 1', 'Wed 2', 'Thu 3', 'Fri 4'];
  const lines = Array.from({ length: 10 }, (_, i) => `<i style="top:${i * 10}%"></i>`).join('');
  return `<div class="ap-wg"><div><div class="ap-wh">&nbsp;</div><div class="ap-wc">${Array.from({ length: 5 }, (_, i) => `<span style="position:absolute;top:${i * 20}%;right:3px;color:var(--muted)">${8 + i * 2}</span>`).join('')}</div></div>${days.map((d, di) => `<div><div class="ap-wh${di === 3 && !o.noToday ? ' today' : ''}">${o.shift ? ['Mon 7', 'Tue 8', 'Wed 9', 'Thu 10', 'Fri 11'][di] : d}</div><div class="ap-wc${di === 3 && !o.noToday ? ' today' : ''}">${lines}${evs.filter(e => e[0] === di).map((e, k) => `<button type="button" class="ap-ev${e[5] === 'solo' ? ' solo' : ''}${e[5] === 'ghost' ? ' ghost' : ''}" style="top:${top(e[1])};height:${(e[2] - e[1]) * 10}%;--ec:${EVC[e[4]]};${o.hl === e[3] ? 'outline:2px solid var(--ac);outline-offset:1px;' : ''}" ${o.adv === e[3] ? 'data-flow-next' : ''}>${esc(e[3])}<br>${hm(e[1])}${e[5] === 'solo' ? ' · only me' : ''}</button>`).join('')}${o.slot && o.slot[0] === di ? `<button type="button" class="ap-slot" style="top:${top(o.slot[1])}" ${o.slotAdv ? 'data-flow-next' : ''}>+ New event</button>` : ''}</div></div>`).join('')}</div>`;
};
const rv = o => {
  o = o || {}; const p = h => ((h - 8) / 10 * 100).toFixed(1) + '%', w = (s, e) => Math.max((e - s) / 10 * 100, 7).toFixed(1) + '%';
  const isl = (o.events || EV.filter(e => e[0] === 3)).map(e => `<i class="is${e[5] === 'solo' ? ' ro' : ''}" style="left:${p(e[1])};width:${w(e[1], e[2])}">${esc(e[3])}</i>`).join('');
  const cl = (o.focus || [[10, 11, 'Focus: API review']]).map(f => `<i class="cl" style="left:${p(f[0])};width:${w(f[0], f[1])}">${esc(f[2])}</i>`).join('');
  const bu = (o.buoys || [[12.5, '◉ Post check-in']]).map(b => `<i class="bu" style="left:${p(b[0])}">${b[1]}</i>`).join('');
  return `<div class="ap-rv" role="img" aria-label="Today as a river, 8:00 to 18:00">${cl}${isl}${bu}<i class="nw" style="left:${p(o.now || 9.25)}"></i></div>`;
};
const Sched = o => { o = o || {}; return pane('sched', { title: o.title || 'Schedule', tb: o.tb || `<span class="ap-line">${btn('◀', 'sm', 'aria-label="Previous week"')}<b>${o.label || 'Nov 30 – Dec 4'}</b>${btn('▶', 'sm', 'aria-label="Next week"')}${btn('Today', 'sm')}</span>`, main: (o.top || '') + (o.main || week(o)), ov: o.ov, toast: o.toast, banner: o.banner }); };
const evDialog = o => { o = o || {}; return sheet(`<b>${o.head || 'New event'}</b>${fld('Title' + (o.errT ? ' ' : ''), `<input class="ap-in" data-st="evt" value="${esc(o.title == null ? '' : o.title)}" aria-label="Title" placeholder="What is it?" ${o.errT ? 'aria-invalid="true" style="border-color:var(--bad)"' : ''}>`)}${o.errT ? `<span class="ap-err">Add a title.</span>` : ''}${pk('evtype', ['meeting', 'brainstorm', 'build session', 'review'], o.type || 'meeting', 'Type')}<div class="ap-grid" style="grid-template-columns:1fr 1fr">${fld('Start', inp('evs', o.s || '13:00', 'Start'))}${fld('End', `<input class="ap-in" data-st="eve" value="${esc(o.e || '14:00')}" aria-label="End" ${o.errE ? 'style="border-color:var(--bad)"' : ''}>`)}</div>${o.errE ? `<span class="ap-err">End must be after the start.</span>` : ''}${fld('Repeat', `<select class="ap-in" data-st="evrep" aria-label="Repeat"><option>Does not repeat</option><option>Every weekday</option><option>Weekly</option></select>`)}<label class="ap-cb"><input type="checkbox" data-st="evsolo" ${o.solo ? 'checked' : ''}> Only me <span class="ap-muted">(stays on this device)</span></label><div class="ap-line">${o.foot || ''}</div>`, 'Event'); };

F('APP-SCHED-01', [
  c => launch('sched', `<div><b>Schedule</b><br><span class="ap-muted">The week of your workspace, shared with your team.</span></div>`),
  c => Sched({ noToday: 1, main: week({ noToday: 1 }) + `<div>${nx('Which day is today?', 'sm pr')}</div>` }),
  c => Sched({ top: `<div><span class="ap-lbl">Today, Thursday, as a river</span>${rv()}</div>`, main: week() + `<div>${nx('Next week ▶', 'sm pr')}</div>` }),
  c => Sched({ label: 'Dec 7 – Dec 11', shift: 1, noToday: 1, events: EV.filter(e => e[3] === 'Standup' || e[3] === 'Planning review'), main: undefined, tb: `<span class="ap-line">${nx('◀ Previous', 'sm')}<b>Dec 7 – Dec 11</b>${btn('Next ▶', 'sm')}${go(0, 'Replay', 'sm gh')}</span>` })
]);
F('APP-SCHED-02', [
  c => Sched({ slot: [4, 13], slotAdv: 1 }),
  c => Sched({ slot: [4, 13], ov: evDialog({ title: '', foot: nx('Fill it in', 'pr sm') }) }),
  c => Sched({ slot: [4, 13], ov: evDialog({ title: 'Docs jam', type: 'build session', foot: nx('Save', 'pr sm') + btn('Cancel', 'sm') }) }),
  c => Sched({ slot: [4, 13], ov: evDialog({ title: '', e: '12:00', errT: 1, errE: 1, foot: nx('Fix and Save', 'pr sm') }) }),
  c => Sched({ events: EV.concat([[4, 13, 14, V(c, 'evt', 'Docs jam'), 'build']]), hl: V(c, 'evt', 'Docs jam'), toast: toast('Added "' + esc(V(c, 'evt', 'Docs jam')) + '" on Fri 13:00. Your team sees it.'), tb: go(0, 'Replay', 'sm') })
]);
F('APP-SCHED-03', [
  c => Sched({ adv: 'Standup', hl: 'Standup' }),
  c => Sched({ ov: evDialog({ head: 'Standup · every weekday', title: 'Standup', s: '9:45', e: '10:15', foot: nx('Save…', 'pr sm') }) }),
  c => Sched({ ov: sheet(`<b>Change a repeating event</b><span class="ap-p">Standup repeats every weekday.</span>${pk('scope', ['This event', 'All events'], 'This event', 'Apply to')}<div class="ap-line">${nx('Continue', 'pr')}${btn('Cancel', 'sm')}</div>`, 'Repeating event') }),
  c => Sched({ ov: sheet(`<b>Standup · ${esc(V(c, 'scope', 'This event')).toLowerCase()}</b><div class="ap-line"><button type="button" class="ap-b pr" data-reveal="#sv">Save</button><button type="button" class="ap-b dg" data-reveal="#dl">Delete</button></div><div id="sv" hidden class="ap-chip ok">Saved for ${esc(V(c, 'scope', 'This event')).toLowerCase()}. Standup moves to 9:45.</div><div id="dl" hidden class="ap-chip bad">Deleted ${esc(V(c, 'scope', 'This event')).toLowerCase()}.</div>${go(0, 'Replay', 'sm')}`, 'Repeating event') })
]);
F('APP-SCHED-04', [
  c => Sched({ events: EV.concat([[3, 13, 14, 'Brainstorm: pricing', 'brainstorm']]), hl: 'Brainstorm: pricing', ov: sheet(`<b>Brainstorm: pricing</b><span class="ap-p">Thu 13:00 to 14:00 · live in Mini · host Priya</span>${chip('Starts in 2 min', 'warn')}<div>${nx('Join in Mini', 'pr')}</div>`, 'Event') }),
  c => Sched({ ov: sheet(`<b>Brainstorm: pricing</b><span class="ap-p">Opening the live session…</span><div class="ap-bar"><i style="width:70%"></i></div>${nx('Open session', 'pr sm')}`, 'Joining') }),
  c => pane('create', { title: 'Creative · Brainstorm: pricing', tb: chip('Live', 'ok'), main: `<div class="ap-line">${who('Priya')} ${chip('Host', 'ac')} ${chip('Starts in 01:48', 'warn')}</div><div class="ap-line">${['Priya', 'Maya', 'Dev', 'You'].map(av).join('')} <span class="ap-muted">4 here</span></div><div class="ap-card"><b>Waiting for the host to start</b><span class="ap-muted">You land on the session, not the app home.</span></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-SCHED-05', [
  c => Sched({ tb: `<span class="ap-line"><b>Nov 30 – Dec 4</b>${nx('Overlays', 'sm')}</span>` }),
  c => Sched({ overlay: 1, tb: `<span class="ap-line"><b>Nov 30 – Dec 4</b>${chip('Tasks ✓', 'ac')}${chip('Check-ins ✓', 'ac')}${chip('Focus ✓', 'ac')}</span>`, main: `<div class="ap-line">${note('Dashed items belong to other apps. They are read-only here.')}</div>` + rv() + week({ overlay: 1 }) + nx('Click one', 'sm pr') }),
  c => Sched({ overlay: 1, ov: sheet(`<b>Docs due</b><span class="ap-p">Task from Team board · Thu 15:00 · Dev</span><div class="ap-line">${nx('Open in Team board', 'pr sm')}${btn('Close', 'sm')}</div>`, 'Overlay item') }),
  c => Sched({ tb: `<span class="ap-line"><b>Nov 30 – Dec 4</b>${chip('Overlays off')}</span>`, main: week() + `<div class="ap-line">${chip('Back to events only', 'ok')} ${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-SCHED-06', [
  c => pane('dash', { title: 'Dashboard', tb: nx('Widget Gallery', 'pr sm'), main: `<div class="ap-gw"><div class="ap-w"><h5>Needs you</h5><span>2 requests</span></div><div class="ap-w"><h5>Today</h5><span>3 waiting</span></div></div>` }),
  c => pane('dash', { title: 'Widget Gallery', main: `<input class="ap-in" value="next" aria-label="Search widgets"><div class="ap-gw"><div class="ap-w ap-hi"><h5>Schedule · Next</h5><span class="ap-muted">Your next event and when it starts.</span>${nx('Choose', 'sm pr')}</div><div class="ap-w"><h5>Capital · Next hour</h5><span class="ap-muted">The hour you planned.</span></div></div>` }),
  c => pane('dash', { title: 'Add "Next"', main: `<div class="ap-card"><b>Where should it go?</b><div class="ap-line"><button type="button" class="ap-b pr" data-flow-next data-set="where=sidebar">Add to sidebar</button><button type="button" class="ap-b" data-flow-next data-set="where=dashboard">Add to Dashboard</button></div></div>` }),
  c => pane(V(c, 'where', 'sidebar') === 'sidebar' ? 'sched' : 'dash', { title: V(c, 'where', 'sidebar') === 'sidebar' ? 'Sidebar' : 'Dashboard', main: `<button type="button" class="ap-w ap-hi" data-flow-next style="text-align:left;cursor:pointer;color:var(--ink);max-width:260px"><h5>Next</h5><b style="font-size:15px">Design review</b><span class="ap-muted">11:00 · in 47 min · Maya, Tomás</span></button><p class="ap-muted">Added to your ${esc(V(c, 'where', 'sidebar'))}. Click the tile.</p>` }),
  c => Sched({ hl: 'Design review', toast: toast('Opened Schedule at Design review.'), main: week({ hl: 'Design review' }) + go(0, 'Replay', 'sm') })
]);
F('APP-SCHED-07', [
  c => Sched({ slot: [2, 15], slotAdv: 1 }),
  c => Sched({ slot: [2, 15], ov: evDialog({ title: 'Dentist', foot: nx('Mark it Only me', 'pr sm') }) }),
  c => Sched({ slot: [2, 15], ov: evDialog({ title: 'Dentist', solo: 1, s: '15:00', e: '16:00', foot: nx('Save', 'pr sm') + btn('Cancel', 'sm') }) }),
  c => Sched({ events: EV.concat([[2, 15, 16, 'Dentist', 'meeting', 'solo']]), hl: 'Dentist', tb: `<span class="ap-line"><b>Nov 30 – Dec 4</b>${chip('Dentist: on this device', 'ok')}</span>` , main: week({ events: EV.concat([[2, 15, 16, 'Dentist', 'meeting', 'solo']]), hl: 'Dentist' }) + `<div>${nx('See it from Maya', 'sm pr')}</div>` }),
  c => pane('sched', { title: 'Schedule · Maya\'s screen', main: `<div class="ap-card ap-hi"><b>Wed 15:00 looks free to Maya.</b><span class="ap-muted">Only me events never leave your device, not even as "busy".</span></div>` + week() + go(0, 'Replay', 'sm') })
]);

/* ================= CHECK-INS ================= */
const Check = o => { o = o || {}; return pane('check', { side: ['Latest', 'Drafts', 'Checks', 'Readiness'].map(t => `<button type="button" class="ap-nr${o.nav === t ? ' cur' : ''}" ${o.advNav === t ? 'data-flow-next' : ''}><b>${t}</b></button>`).join(''), main: o.main, tb: o.tb, ov: o.ov, toast: o.toast, title: o.title }); };
const DRAFT = 'Atlas this week: pricing page is in review, docs freeze moves to Monday. 6 tasks open, 2 done. Risk: legal copy. Next: QA sweep Friday.';
F('APP-CHECK-01', [
  c => launch('check', `<div><b>Check-ins</b><br><span class="ap-muted">Share project check-ins and review readiness.</span></div>`),
  c => Check({ nav: 'Latest', main: `<div class="ap-card" style="place-items:start"><b>No check-in yet this week</b><span class="ap-muted">Mini can draft one from what happened in the project.</span>${nx('Draft', 'pr sm')}</div>` }),
  c => Check({ nav: 'Drafts', main: `<span class="ap-lbl">Gathering project facts</span>${[['Team board', '6 open tasks, 2 done'], ['Notes', '2 notes changed'], ['Schedule', '3 meetings this week']].map(r => `<div class="ap-step on"><i>✓</i><span><b>${r[0]}</b> · ${r[1]}</span></div>`).join('')}<div>${nx('Edit the text', 'pr sm')}</div>` }),
  c => Check({ nav: 'Drafts', main: `<span class="ap-lbl">Draft · Atlas</span>${ta('ci', DRAFT, 'Check-in text', 6)}<div class="ap-line">${nx('Preview', 'pr sm')}${note('Edit anything. Nothing is posted yet.')}</div>` }),
  c => Check({ nav: 'Drafts', main: `<span class="ap-lbl">Preview · how #atlas will see it</span><div class="ap-card">${who('You')}<span class="ap-p">${esc(V(c, 'ci', DRAFT))}</span></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CHECK-02', [
  c => Check({ nav: 'Drafts', main: `<span class="ap-lbl">Draft · Atlas</span><div class="ap-card"><span class="ap-p">${esc(DRAFT)}</span></div>${nx('Review and post', 'pr sm')}` }),
  c => Check({ nav: 'Drafts', ov: sheet(`<b>Post to #atlas?</b><span class="ap-p">6 people can read this.</span><div class="ap-line">${nx('Post', 'pr')}${btn('Keep editing', 'sm')}</div>`, 'Post check-in') }),
  c => pane('check', { title: '#atlas · project channel', main: `<div class="ap-card ap-hi">${who('You')}<span class="ap-p">${esc(DRAFT)}</span><span class="ap-muted">Check-in · just now</span></div>${nx('Dashboard widget', 'sm pr')}` }),
  c => pane('dash', { title: 'Dashboard', main: `<div class="ap-gw"><div class="ap-w ap-hi"><h5>Latest check-in</h5><span>Atlas · just now</span><span class="ap-muted">${esc(DRAFT.slice(0, 60))}…</span></div><div class="ap-w"><h5>Today</h5><span>3 waiting</span></div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CHECK-03', [
  c => Check({ nav: 'Checks', main: `<div class="ap-card" style="place-items:start"><b>No recurring checks</b><span class="ap-muted">A project check gathers facts on a schedule.</span>${nx('+ New check', 'pr sm')}</div>` }),
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Atlas weekly · preview</span><div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">It gathers</span><span>Team board status</span><span>Notes tagged #atlas</span><span>Next week's meetings</span></div><div class="ap-card"><span class="ap-lbl">Who reads it</span><span class="ap-line">${['Maya', 'Dev', 'Iris', 'Tomás'].map(av).join('')}</span><span class="ap-muted">6 people in #atlas</span></div></div>${nx('Looks right', 'pr sm')}` }),
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">When</span>${pk('every', ['Daily', 'Weekly', 'Monthly'], 'Weekly', 'Frequency')}<div class="ap-grid" style="grid-template-columns:1fr 1fr">${fld('Day', inp('day', 'Friday', 'Day'))}${fld('Time', inp('tm', '16:00', 'Time'))}</div>${nx('Save the schedule', 'pr sm')}` }),
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Checks</span>${rowL('Atlas weekly', V(c, 'every', 'Weekly') + ' · ' + esc(V(c, 'day', 'Friday')) + ' ' + esc(V(c, 'tm', '16:00')) + ' · 6 readers', chip('On', 'ok'))}${go(0, 'Replay', 'sm')}`, toast: toast('Saved. First run: Friday 16:00.') })
]);
F('APP-CHECK-04', [
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Checks</span><button type="button" class="ap-nr cur" data-flow-next><b>Atlas weekly</b><span>Fridays 16:00 · last run 2 days ago</span></button>` }),
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Run history · Atlas weekly</span>${[['Dec 3 · 16:00', 'Waiting for approval', 'warn', 1], ['Nov 26 · 16:00', 'Posted', 'ok'], ['Nov 19 · 16:00', 'Posted with 1 gap', 'warn']].map(r => `<button type="button" class="ap-nr ${r[3] ? 'cur' : ''}" ${r[3] ? 'data-flow-next' : ''}><b>${r[0]}</b>${chip(r[1], r[2])}</button>`).join('')}` }),
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Run · Dec 3 16:00</span><div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Gathered</span><span class="ap-step on"><i>✓</i>Team board</span><span class="ap-step on"><i>✓</i>Notes</span><span class="ap-step"><i style="color:var(--bad)">!</i>Capital: not reachable</span></div><div class="ap-card"><span class="ap-lbl">Who saw it</span><span class="ap-muted">Nobody yet. It is waiting.</span></div></div>${nx('Handle the wait', 'pr sm')}` }),
  c => Check({ nav: 'Checks', main: `<div class="ap-card"><b>This run waits for you</b><span class="ap-muted">Your org asks for approval before a check posts.</span><div class="ap-line"><button type="button" class="ap-b pr" data-reveal="#ap">Approve and post</button>${btn('Skip this run', 'sm')}</div></div><div id="ap" hidden class="ap-chip ok">Approved. Posted to #atlas · 6 people can read it.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CHECK-05', [
  c => Check({ nav: 'Checks', main: `<span class="ap-lbl">Checks</span><button type="button" class="ap-nr cur" data-flow-next><b>Atlas weekly</b><span>Fridays 16:00 · on</span></button>` }),
  c => Check({ nav: 'Checks', main: `<div class="ap-card"><b>Atlas weekly</b>${chip('On', 'ok')}<div class="ap-line">${nx('Pause', 'sm pr')}${btn('Run now', 'sm')}${btn('Remove', 'sm dg')}</div></div>` }),
  c => Check({ nav: 'Checks', main: `<div class="ap-card"><b>Atlas weekly</b>${chip('Paused', 'warn')}<div class="ap-line">${btn('Resume', 'sm')}${nx('Run now', 'sm pr')}</div></div>` }),
  c => Check({ nav: 'Checks', main: `<div class="ap-card"><b>Run result</b><span class="ap-step on"><i>✓</i>Gathered 3 sources</span><span class="ap-p">Atlas is on track. 2 tasks blocked.</span><span class="ap-muted">Ran just now · not posted because the check is paused</span>${nx('Remove this check', 'sm dg')}</div>` }),
  c => Check({ nav: 'Checks', ov: sheet(`<b>Remove "Atlas weekly"?</b><span class="ap-p">Old check-ins stay posted. The schedule is deleted.</span><div class="ap-line"><button type="button" class="ap-b dg" data-reveal="#rm">Remove</button>${btn('Cancel', 'sm')}</div><div id="rm" hidden class="ap-chip ok">Removed.</div>${go(0, 'Replay', 'sm')}`, 'Remove check') })
]);
F('APP-CHECK-06', [
  c => Check({ nav: 'Latest', advNav: 'Readiness', main: `<div class="ap-card"><b>Atlas 1.0</b><span class="ap-muted">Release readiness review is under Readiness.</span></div>` }),
  c => Check({ nav: 'Readiness', main: `<span class="ap-lbl">Evidence from the project · Atlas 1.0</span>${[['Tests', '412 passed, 0 failed', 'ok'], ['Open bugs', '2 minor, 0 blocking', 'ok'], ['Docs', 'Freeze Monday', 'warn'], ['QA sweep', 'Friday', 'warn']].map(r => rowL(r[0], r[1], chip(r[2] === 'ok' ? '✓ ok' : 'watch', r[2]))).join('')}${nx('Who signed off?', 'sm pr')}` }),
  c => Check({ nav: 'Readiness', main: `<span class="ap-lbl">Sign-off</span>${[['Maya', 'Design', 1], ['Dev', 'Engineering', 1], ['Iris', 'Docs', 0]].map(r => rowL(r[0] + ' · ' + r[1], '', chip(r[2] ? '✓ signed' : 'waiting', r[2] ? 'ok' : 'warn'))).join('')}${nx('Open the record', 'sm pr')}` }),
  c => pane('portal', { title: 'Portal · Releases', main: `<div class="ap-card ap-hi"><b>Atlas 1.0 · release record</b><span class="ap-muted">Evidence and sign-offs are kept here as a record.</span>${chip('2 of 3 signed', 'warn')}</div>${go(0, 'Replay', 'sm')}` })
]);

/* ================= FOCUS (ring, island, dimmed world, the shore) ================= */
const ringSvg = (p, label) => `<div class="ap-ring" role="img" aria-label="${esc(label)}"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" fill="none" stroke="var(--hair-2)" stroke-width="8"/><circle cx="60" cy="60" r="54" fill="none" stroke="var(--ac)" stroke-width="8" stroke-linecap="round" stroke-dasharray="339.3" stroke-dashoffset="${(339.3 * (1 - p)).toFixed(1)}"/></svg><b>${esc(label)}</b></div>`;
const world = (dm, held) => `<div class="ap-dim" style="--dm:${dm}"><div class="lit"><b>Notes · Launch checklist</b><s style="width:80%"></s><s style="width:55%"></s></div><div><b>Browser</b><s style="width:70%"></s><s style="width:90%"></s></div><div><b>Team board</b><s style="width:60%"></s></div><div><b>Agent</b><s style="width:75%"></s></div></div><div class="ap-shore">${held ? `${chip(held + ' held at the shore', 'ac')} <span class="ap-muted">handed back as a digest when the block ends</span>` : '<span class="ap-muted">Quiet shore.</span>'}</div>`;
const Focus = o => { o = o || {}; const st = o.state || 'idle', L = o.left || '50:00';
  return pane('focus', { title: o.title || 'Focus', tb: o.tb, ov: o.ov, toast: o.toast, main: (o.island ? `<div class="ap-line" style="justify-content:center"><span class="ap-isl">◐ ${esc(o.ftitle || 'API review')} · ${st === 'pause' ? 'paused ' : ''}${L}</span></div>` : '') + (o.mid || `<div class="ap-line" style="gap:18px">${ringSvg(st === 'idle' ? 0 : o.p || .5, st === 'idle' ? (o.min || '50') + ':00' : L)}<div class="ap-grid" style="flex:1">${o.form || `<b class="ap-h">${esc(o.ftitle || 'API review')}</b><span class="ap-muted">${st === 'run' ? 'Running' : st === 'pause' ? 'Paused' : 'Ready'}</span>`}${o.ctrl || ''}</div></div>`) + (o.world ? world(o.dm || .62, o.held) : '') + (o.extra || '') }); };
const PRES = [['Deep work', 50, 'Build'], ['Quick pass', 25, 'Admin'], ['Reading', 90, 'Learn']];

F('APP-FOCUS-01', [
  c => launch('focus', `<div><b>Focus</b><br><span class="ap-muted">A calm private focus timer. Also: "Start a focus block" from any intent.</span></div>`),
  c => Focus({ form: `${fld('What are you focusing on?', inp('ft', 'API review', 'Title'))}<span class="ap-lbl">Minutes</span>${pk('fm', ['25', '50', '90'], '50', 'Minutes')}`, ctrl: nx('Next', 'pr sm') }),
  c => Focus({ min: V(c, 'fm', '50'), ftitle: V(c, 'ft', 'API review'), ctrl: nx('Start', 'pr') }),
  c => Focus({ state: 'run', island: 1, ftitle: V(c, 'ft', 'API review'), left: V(c, 'fm', '50') + ':00', p: .02, mid: world(.62, 0) + `<div class="ap-line">${chip('The world is dimmed. Notifications wait at the shore.', 'ac')} ${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-FOCUS-02', [
  c => Focus({ state: 'run', island: 1, left: '31:40', p: .37, ctrl: `<div class="ap-line">${nx('Pause', 'sm pr')}${btn('Cancel', 'sm dg')}</div>`, world: 1, held: 1 }),
  c => Focus({ state: 'pause', island: 1, left: '31:40', p: .37, ctrl: `<div class="ap-line">${nx('Resume', 'sm pr')}${btn('Cancel', 'sm dg')}</div>`, extra: `<div class="ap-chip warn">Paused. The light comes back up while you are away.</div>` }),
  c => Focus({ state: 'run', island: 1, left: '31:40', p: .37, ctrl: `<div class="ap-line">${btn('Pause', 'sm')}${nx('Cancel…', 'sm dg')}</div>`, world: 1, held: 1 }),
  c => Focus({ state: 'run', island: 1, left: '31:40', p: .37, ov: sheet(`<b>Cancel this block?</b><span class="ap-p">18 minutes so far won't be saved.</span><div class="ap-line"><button type="button" class="ap-b dg" data-reveal="#ca">Cancel block</button>${btn('Keep going', 'sm', 'data-flow-go="2"')}</div><div id="ca" hidden class="ap-chip ok">Block cancelled. Nothing saved.</div>${go(0, 'Replay', 'sm')}`, 'Cancel block') })
]);
F('APP-FOCUS-03', [
  c => Focus({ state: 'run', island: 1, left: '00:00', p: 1, ctrl: `<span class="ap-chip ok">Time's up</span>${nx('Show the alert', 'sm pr')}`, extra: '' }),
  c => Focus({ state: 'run', island: 1, left: '00:00', p: 1, ov: `<div class="ap-ov" style="align-items:flex-start;justify-content:flex-end"><div class="ap-sheet" role="alert" style="width:280px"><b>Focus · API review finished</b><span class="ap-muted">50 minutes. 3 notifications waited.</span><div class="ap-line">${nx('Complete', 'pr sm')}${btn('Add 10 min', 'sm')}</div></div></div>` }),
  c => Focus({ state: 'run', island: 1, left: '00:00', p: 1, ov: sheet(`<b>How did it go?</b><div class="ap-line">${['Done', 'Mostly', 'Not really'].map((x, i) => `<button type="button" class="ap-b" data-flip aria-pressed="${i === 0}">${x}</button>`).join('')}</div>${fld('One line for later', inp('fn', 'Endpoints reviewed. Two follow-ups.', 'Summary'))}${nx('Complete', 'pr')}`, 'Complete block') }),
  c => Focus({ title: 'Focus · Digest', mid: `<div class="ap-card ap-hi"><b>API review · 50 min</b><span class="ap-p">${esc(V(c, 'fn', 'Endpoints reviewed. Two follow-ups.'))}</span><span class="ap-muted">Held at the shore: Maya's comment, a calendar change, a request. All handed back below.</span></div><div class="ap-card"><span class="ap-lbl">While you were focused</span>${rowL('Maya commented on Pricing copy', '10:12')}${rowL('Release sync moved to 16:30', '10:31')}${rowL('Scout asks to run the QA sweep', '10:48')}</div>${go(0, 'Replay', 'sm')}`, toast: toast('Digest saved.') })
]);
F('APP-FOCUS-04', [
  c => Focus({ mid: `<span class="ap-lbl">Presets</span>${PRES.map(p => rowL(p[0], p[1] + ' min · ' + p[2], btn('Start', 'sm'))).join('')}${nx('+ Save a new preset', 'sm pr')}` }),
  c => Focus({ mid: `<span class="ap-lbl">New preset</span>${fld('Name', inp('pn', 'Writing', 'Name'))}<div class="ap-grid" style="grid-template-columns:1fr 1fr">${fld('Minutes', inp('pm', '40', 'Minutes'))}${fld('Category', inp('pc', 'Build', 'Category'))}</div>${nx('Save preset', 'pr sm')}` }),
  c => Focus({ mid: `<span class="ap-lbl">Presets</span>${rowL('Deep work', '50 min · Build', btn('Start', 'sm'))}${rowL(esc(V(c, 'pn', 'Writing')), esc(V(c, 'pm', '40')) + ' min · ' + esc(V(c, 'pc', 'Build')), `<button type="button" class="ap-b pr sm" data-reveal="#st">Start</button>`)}<div id="st" hidden class="ap-line"><span class="ap-isl">◐ ${esc(V(c, 'pn', 'Writing'))} · ${esc(V(c, 'pm', '40'))}:00</span> ${chip('Started with one tap', 'ok')}</div>${go(0, 'Replay', 'sm')}` })
]);
const capRows = o => `${rowL('09:00 · Standup prep', 'Admin', chip('closed', 'ok'))}${rowL('10:00 · API review', 'Build · expected leverage high', o.start ? `<button type="button" class="ap-b pr sm" data-flow-next>Start focus</button>` : o.done ? chip('closed · focus 50 min', 'ok') : '')}${rowL('11:00 · Open', '')}`;
const Cap = o => { o = o || {}; return pane('cap', { tabs: tabs(['Today', 'Backlog', 'Agent queue', 'Patterns', 'Backup'], o.tab || 'Today', o.advTab), tb: o.tb, ov: o.ov, toast: o.toast, main: o.main }); };
F('APP-FOCUS-05', [
  c => Cap({ main: `<p class="ap-sent">Next hour: <b>API review</b>, build work you expect to compound.</p>${capRows({ start: 1 })}` }),
  c => Focus({ banner: 1, form: `<b class="ap-h">API review</b>${chip('Linked to your 10:00 hour', 'ac')}`, min: '50', ctrl: nx('Start', 'pr sm') }),
  c => Focus({ state: 'run', island: 1, left: '49:58', p: .01, mid: `<div class="ap-card"><span class="ap-lbl">What was saved</span><span>linkedHourId = <code>h_1000</code></span><span class="ap-muted">The block now knows which planned hour it belongs to.</span></div>${nx('Work for 50 minutes', 'sm pr')}` }),
  c => Cap({ main: `<p class="ap-sent">You finished <b>50 minutes</b> of focus inside your 10:00 hour. Close it when you are ready.</p>${capRows({ done: 1 })}${go(0, 'Replay', 'sm')}` })
]);
F('APP-FOCUS-06', [
  c => Focus({ title: 'Focus', mid: `<div class="ap-card"><b>API review</b>${chip('Finished 10:50', 'ok')}</div><div>${nx('Digests', 'pr sm')}</div>` }),
  c => Focus({ title: 'Focus · Digests', mid: `<span class="ap-lbl">Today</span><button type="button" class="ap-nr cur" data-flow-next><b>API review · 50 min</b><span>10:00 to 10:50</span></button><button type="button" class="ap-nr"><b>Standup prep · 25 min</b><span>09:00</span></button><span class="ap-lbl">Yesterday</span><button type="button" class="ap-nr"><b>Release notes · 50 min</b><span>15:10</span></button>` }),
  c => Focus({ title: 'Focus · Digests', mid: `<div class="ap-card"><b>API review</b><span class="ap-p">Endpoints reviewed. Two follow-ups.</span><span class="ap-muted">3 notifications waited at the shore.</span>${nx('See the linked hour', 'sm pr')}</div>` }),
  c => Cap({ main: `<p class="ap-sent">Your 10:00 hour, <b>API review</b>, had 50 minutes of focus.</p>${capRows({ done: 1 })}${go(0, 'Replay', 'sm')}` })
]);

/* ================= DASHBOARD ================= */
const W = (t, body, o) => { o = o || {}; return `<${o.adv ? 'button type="button" data-flow-next' + (o.drag ? ' draggable="true"' : '') : 'div'} class="ap-w${o.cls ? ' ' + o.cls : ''}${o.hi ? ' ap-hi' : ''}" style="${o.adv ? 'text-align:left;cursor:pointer;color:var(--ink);' : ''}${o.span ? 'grid-column:span ' + o.span : ''}"><h5>${t}</h5>${body}${o.why ? `<span class="why">Because: ${o.why}</span>` : ''}${o.foot || ''}</${o.adv ? 'button' : 'div'}>`; };
const rd = n => Array.from({ length: n || 2 }, (_, i) => `<span class="rd" style="width:${90 - i * 22}%"></span>`).join('');
const NEEDS = [['Scout asks to run the QA sweep', 'Request · 2 min ago'], ['Which plan names do we ship?', 'Question from Maya · 1 h ago'], ['Open pricing preview (staging)', 'Request · 3 h ago']];
const needsCard = o => { o = o || {}; return `<div class="ap-card${o.hi ? ' ap-hi' : ''}"><span class="ap-lbl">Needs you · 3</span>${NEEDS.map((n, i) => rowL(o.redact ? '<span class="rd" style="display:inline-block;width:150px"></span>' : esc(n[0]), o.redact ? '' : n[1], i !== 1 && o.inline ? `<span class="ap-line">${btn('Deny', 'sm')}${o.adv && i === 0 ? nx('Approve', 'sm pr') : btn('Approve', 'sm pr')}</span>` : '')).join('')}</div>`; };
const todayW = o => W('Today', o && o.redact ? rd(4) : `<span>2 waiting · 1 running · next at 11:00</span><span class="ap-muted">Design review in 47 min</span>`, o);
const WGS = { notes: o => W('Pinned notes', o && o.redact ? rd(2) : `<span>★ Launch checklist</span><span>★ Ideas</span>`, o), next: o => W('Next', o && o.redact ? rd(2) : `<b>Design review</b><span class="ap-muted">11:00 · Maya, Tomás</span>`, o), lev: o => W('Weekly leverage', o && o.redact ? rd(1) + rd(1) : `${bar(72)}<span class="ap-muted">14 hours closed, 9 on build</span>`, o), fleet: o => W('Bot fleet', o && o.redact ? rd(2) : `<span>Scout · running QA sweep</span><span class="ap-muted">1 idle</span>`, o), sys: o => W('Mini uses', o && o.redact ? rd(1) : `<span>1.2 GB · 9% processor</span>`, o) };
const greet = o => `<div class="${o && o.hi ? 'ap-hi' : ''}"><h3 class="ap-h" style="font-size:19px">Good morning, Jo.</h3><span class="ap-muted">Thursday, Dec 3 · 3 things need you</span><input class="ap-in" style="margin-top:8px" placeholder="Ask Mini anything…" aria-label="Ask the agent" ${o && o.ask ? `data-st="ask" value="${esc(o.ask)}"` : ''}></div>`;
const Dash = o => { o = o || {}; const g = o.grid || [todayW(o.w), WGS.notes(o.w), WGS.next(o.w), WGS.lev(o.w)];
  return pane('dash', { title: o.title || 'Dashboard', tb: o.tb, banner: o.banner, ov: o.ov, toast: o.toast, side: o.side, main: o.main || ((o.noGreet ? '' : greet(o.g)) + (o.noNeeds ? '' : needsCard(o.n || { inline: 1 })) + (o.noGrid ? '' : `<div class="ap-gw${o.hiGrid ? ' ap-hi' : ''}">${g.join('')}</div>`) + (o.extra || '')) }); };

F('APP-DASH-01', [
  c => launch('dash', `<div><b>Start Mini</b><br><span class="ap-muted">Your start page opens with the Dashboard.</span></div>`),
  c => Dash({ g: { hi: 1 }, noNeeds: 1, noGrid: 1, extra: `<div>${nx('What needs me?', 'sm pr')}</div>` }),
  c => Dash({ noGrid: 1, n: { hi: 1, inline: 1 }, extra: `<div>${nx('Show my widgets', 'sm pr')}</div>` }),
  c => Dash({ hiGrid: 1, extra: `<div>${nx('Pulse and setup', 'sm pr')}</div>` }),
  c => Dash({ extra: `<div class="ap-line ap-hi" style="padding:8px">${chip('Pulse: 3 apps running', 'ac')}${chip('Agent idle')}${chip('Synced 2 min ago', 'ok')}</div><div class="ap-card"><span class="ap-lbl">Finish setting up · 2 of 4</span><span class="ap-step on"><i>✓</i>Connect a model</span><span class="ap-step on"><i>✓</i>Pin a note</span><span class="ap-step"><i></i>Invite a teammate</span><span class="ap-step"><i></i>Set your focus hours</span></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-DASH-02', [
  c => Dash({ g: { ask: 'What changed in Atlas since Monday?' }, noNeeds: 1, noGrid: 1, extra: `<div>${nx('Done typing', 'sm pr')}</div>` }),
  c => Dash({ g: { ask: V(c, 'ask', 'What changed in Atlas since Monday?') }, noNeeds: 1, noGrid: 1, extra: `<div class="ap-line">${nx('Press Enter', 'sm pr')} ${kbd('↩')}</div>` }),
  c => pane('dash', { title: 'Dashboard · Agent panel', main: `<div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Dashboard</span><span class="ap-muted">Ask box is clear again.</span></div><div class="ap-card ap-hi"><span class="ap-lbl">Agent</span><div class="ap-msg me">${esc(V(c, 'ask', 'What changed in Atlas since Monday?'))}</div><span class="ap-muted">Working on it…</span></div></div>${go(0, 'Replay', 'sm')}` })
]);
const catalog = [['Notes', 'Pinned notes'], ['Team board', 'Due soon'], ['Capital', 'Weekly leverage'], ['Schedule', 'Next'], ['System Monitor', 'Mini uses']];
F('APP-DASH-03', [
  c => Dash({ tb: nx('Edit', 'pr sm') }),
  c => Dash({ tb: chip('Editing'), noNeeds: 1, noGreet: 1, side: `<span class="ap-lbl">Catalog</span>${['Notes', 'Team board', 'Capital', 'Schedule', 'System Monitor'].map(a => `<button type="button" class="ap-nr"><b>${a}</b></button>`).join('')}`, extra: nx('Browse widgets', 'sm pr') }),
  c => Dash({ tb: chip('Editing'), noGreet: 1, noNeeds: 1, noGrid: 1, main: `<span class="ap-lbl">Catalog · every widget of every app, from a static preview</span><div class="ap-gw">${catalog.map(x => W(x[1], rd(2) + `<span class="ap-muted">${x[0]}</span>`)).join('')}</div>${nx('Pick Weekly leverage', 'sm pr')}` }),
  c => Dash({ tb: chip('Editing'), noGreet: 1, noNeeds: 1, noGrid: 1, main: `<div class="ap-gw"><div style="grid-column:span 1">${W('Weekly leverage', rd(2), { adv: 1, hi: 1, drag: 1 })}</div><div class="ap-w" data-drop style="border:2px dashed var(--hair-2);place-content:center;text-align:center;grid-column:span 2" >Drop here · 2 × 1 cells</div></div><p class="ap-muted">Drag the tile into the dashed slot, or press it.</p>`.replace('<div class="ap-w" data-drop', '<div class="ap-w" data-drop') }),
  c => { c.after(root => { if (!root.querySelector) return; const g = root.querySelector('[data-pk="size"]'), w = root.querySelector('.ap-w.ap-hi'); if (!g || !w) return; const map = { s: 1, m: 2, l: 3, xl: 4 }; g.addEventListener('click', e => { const b = e.target.closest && e.target.closest('[data-v]'); if (b) w.style.gridColumn = 'span ' + map[b.getAttribute('data-v')]; }); }); return Dash({ tb: chip('Editing'), noGreet: 1, noNeeds: 1, grid: [todayW(), WGS.lev({ span: { s: 1, m: 2, l: 3, xl: 4 }[V(c, 'size', 'm')], hi: 1 })], extra: `<div class="ap-line"><span class="ap-lbl">Size</span>${pk('size', ['s', 'm', 'l', 'xl'], 'm', 'Widget size')}</div>${go(0, 'Replay', 'sm')}` }); }
]);
F('APP-DASH-04', [
  c => Dash({ tb: nx('Gallery', 'pr sm') }),
  c => pane('dash', { title: 'Widget Gallery', main: `${inp('gq', 'moldable', 'Search widgets')}<div class="ap-gw">${W('Moldable · Recent', `<span class="ap-muted">Pages and tools you opened</span>`, { cls: 'pin' })}</div>${nx('Add it', 'pr sm')}` }),
  c => pane('dash', { title: 'Widget Gallery', ov: sheet(`<b>Moldable is not installed</b><span class="ap-p">Install Moldable and add "Recent" to your Dashboard?</span><div class="ap-line"><button type="button" class="ap-b pr" data-reveal="#in">Install and add</button>${btn('Not now', 'sm')}</div><div id="in" hidden class="ap-chip ok">Installed. "Recent" is on your Dashboard.</div>${go(0, 'Replay', 'sm')}`, 'Install app') })
]);
F('APP-DASH-05', [
  c => Dash({ tb: nx('Build your own', 'pr sm') }),
  c => pane('dash', { title: 'Builder · 1 Data', main: `<span class="ap-lbl">Pick data</span>${['teamboard.tasks.list.v1', 'notes.list.v1', 'capital.analytics.weekly.v1'].map((a, i) => `<button type="button" class="ap-nr ${i === 0 ? 'cur' : ''}"><b>${a}</b><span>${['Tasks you can see', 'Your notes', 'This week'][i]}</span></button>`).join('')}${nx('Use tasks', 'pr sm')}` }),
  c => pane('dash', { title: 'Builder · 2 Map fields', main: `${fld('Label', `<select class="ap-in" aria-label="Label"><option>title</option><option>assignee</option></select>`)}${fld('Value', `<select class="ap-in" aria-label="Value"><option>due</option><option>status</option></select>`)}${nx('Next', 'pr sm')}` }),
  c => pane('dash', { title: 'Builder · 3 Shape', main: `${pk('shape', ['List', 'Bar chart'], 'List', 'Shape')}${W('Preview', `<span>Pricing copy · Fri</span><span>Docs freeze · Mon</span>`)}${nx('Next', 'pr sm')}` }),
  c => pane('dash', { title: 'Builder · 4 Style', main: `${pk('sty', ['Glass', 'Flat'], 'Flat', 'Style')}<span class="ap-muted">Glass only appears when your system supports it.</span>${nx('Next', 'pr sm')}` }),
  c => pane('dash', { title: 'Builder · 5 Save', main: `${fld('Name', inp('wn', 'Due soon', 'Widget name'))}${nx('Save widget', 'pr sm')}` }),
  c => Dash({ grid: [todayW(), WGS.next(), W(esc(V(c, 'wn', 'Due soon')), V(c, 'shape', 'List') === 'List' ? `<span>Pricing copy · Fri</span><span>Docs freeze · Mon</span>` : bar(60) + bar(30), { hi: 1, cls: V(c, 'sty', 'Flat') === 'Glass' ? 'pin' : '' })], noNeeds: 1, toast: toast('Added "' + esc(V(c, 'wn', 'Due soon')) + '" to your grid.'), extra: go(0, 'Replay', 'sm') })
]);
F('APP-DASH-06', [
  c => Dash({ tb: chip('Editing'), noGreet: 1, noNeeds: 1, noGrid: 1, main: `<span class="ap-lbl">Catalog · Widgets and Actions</span><div class="ap-gw">${W('Pinned notes', rd(2))}</div>${nx('Switch to Actions', 'pr sm')}` }),
  c => pane('dash', { title: 'Catalog · Actions', main: `<span class="ap-lbl">Pin an action as a tile</span>${[['action:notes:notes.new.v1', 'New note'], ['action:capital:capital.hour.plan.v1', 'Plan an hour'], ['action:notes:notes.trash.empty', 'Empty trash']].map((a, i) => `<button type="button" class="ap-nr ${i === 0 ? 'cur' : ''}" ${i === 0 ? 'data-flow-next' : ''}><b>${a[1]}</b><span>${a[0]}</span></button>`).join('')}` }),
  c => Dash({ noGreet: 1, noNeeds: 1, grid: [todayW(), W('New note', `<span class="ap-muted">Runs notes.new.v1</span>`, { hi: 1, foot: nx('Run', 'sm pr') })] }),
  c => Dash({ noGreet: 1, noNeeds: 1, grid: [todayW(), W('Empty trash', `<span class="ap-muted">Destructive</span>`)], ov: sheet(`<b>Empty trash?</b><span class="ap-p">Runs as you, not as the dashboard. This deletes 3 notes for good. A destructive tile asks every time.</span><div class="ap-line"><button type="button" class="ap-b dg" data-reveal="#et">Empty trash</button>${btn('Cancel', 'sm')}</div><div id="et" hidden class="ap-chip ok">Done. Asks again next time.</div>${go(0, 'Replay', 'sm')}`, 'Run action') })
]);
const todayLines = o => [['Waiting', '2 requests, 1 question'], ['Running', 'Scout: QA sweep'], ['Running', 'Release check'], ['Coming up', 'Design review 11:00'], ['Coming up', 'Release sync 16:00'], ['Coming up', 'Docs freeze Monday']].map(r => `<div class="ap-line" style="justify-content:space-between"><span class="ap-muted">${r[0]}</span><span>${r[1]}</span></div>`).join('');
F('APP-DASH-07', [
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [W('Today', `<span class="ap-muted">Tap to read</span>`, { adv: 1, hi: 1 }), WGS.notes()] }),
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [W('Today', todayLines(), { hi: 1, span: 2 })], extra: nx('And missing apps?', 'sm pr') }),
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [W('Today', todayLines().replace('Release check', 'Release check') + `<div class="ap-line" style="justify-content:space-between"><span class="ap-muted">Check-ins</span><span class="ap-muted">not installed</span></div>`, { span: 2, hi: 1 })], extra: `<p class="ap-muted">A missing app becomes one quiet line, never an error. ${go(0, 'Replay', 'sm')}</p>` })
]);
F('APP-DASH-08', [
  c => Dash({ noNeeds: 1, extra: `<div class="ap-card ap-hi"><span class="ap-lbl">Suggested</span><b>Notes · Atlas notes</b><span class="ap-muted">You wrote 6 notes tagged #atlas this week.</span><div>${nx('Choose', 'sm pr')}</div></div>` }),
  c => Dash({ noNeeds: 1, extra: `<div class="ap-card"><span class="ap-lbl">Suggested</span><b>Notes · Atlas notes</b><span class="ap-muted">You wrote 6 notes tagged #atlas this week.</span><div class="ap-line"><button type="button" class="ap-b pr sm" data-flow-next>Add</button><button type="button" class="ap-b sm" data-flow-next>Build one</button><button type="button" class="ap-b sm" data-flow-next>Not now</button><button type="button" class="ap-b sm" data-flow-next>Don't suggest this</button></div></div>` }),
  c => Dash({ noNeeds: 1, extra: `<div class="ap-card"><span class="ap-lbl">Suggested · 1 more</span><b>Team board · Waiting on</b><span class="ap-muted">2 tasks you blocked are still waiting.</span><div>${nx('Check the grid', 'sm pr')}</div></div>` }),
  c => Dash({ noNeeds: 1, toast: toast('0 widgets added. The grid only changes when you click Add.'), extra: go(0, 'Replay', 'sm') })
]);
F('APP-DASH-09', [
  c => Dash({ tb: nx('Presets', 'pr sm') }),
  c => pane('dash', { title: 'Presets', main: `<span class="ap-lbl">Pick a whole dashboard</span>${[['Focus day', 'Today, Next, Pinned notes'], ['Team lead', 'Needs you, Portfolio, Bot fleet'], ['Minimal', 'Today only']].map((p, i) => `<button type="button" class="ap-nr ${i === 1 ? 'cur' : ''}" ${i === 1 ? 'data-flow-next' : ''}><b>${p[0]}</b><span>${p[1]}</span></button>`).join('')}` }),
  c => pane('dash', { title: 'Presets · Team lead', main: `<span class="ap-lbl">Preview</span><div class="ap-gw">${W('Needs you', rd(2))}${W('Portfolio', rd(2))}${W('Bot fleet', rd(2))}</div>${nx('Apply', 'pr sm')}` }),
  c => Dash({ title: 'Dashboard · Team lead', noGreet: 1, grid: [WGS.fleet(), W('Portfolio', bar(68) + bar(41)), WGS.next()], extra: `<div class="ap-line">${chip('or add Today and Bot fleet to what you have', 'ac')}</div>`, toast: toast('Team lead applied.', nx('Undo', 'sm')) }),
  c => Dash({ title: 'Dashboard', toast: toast('Back to your old layout.'), extra: go(0, 'Replay', 'sm') })
]);
F('APP-DASH-10', [
  c => pane('portal', { title: 'Portal · Team dashboard', main: `<div class="ap-card"><b>Team layout</b>${pk('tl', ['Suggested', 'Fixed'], 'Fixed', 'Team layout')}<span class="ap-muted">Fixed: members cannot change it.</span>${nx('Publish layout', 'pr sm')}</div>` }),
  c => Dash({ banner: `<div class="ap-banner">Layout set by Northwind. ${nx('See what I can change', 'sm')}</div>`, title: 'Dashboard · member', noNeeds: 1 }),
  c => Dash({ title: 'Dashboard · member', noNeeds: 1, tb: `<button type="button" class="ap-b sm" disabled>Edit</button>`, extra: `<p class="ap-muted">Edit is off because your organisation fixed this layout. Ask an admin to make it suggested. ${go(0, 'Replay', 'sm')}</p>` })
]);
F('APP-DASH-11', [
  c => Dash({ noGreet: 1, noGrid: 1, n: { hi: 1 }, extra: nx('Something changed…', 'sm pr') }),
  c => Dash({ noGreet: 1, noGrid: 1, n: { inline: 0 }, main: `<div class="ap-card"><span class="ap-lbl">Needs you · 3</span>${rowL('Scout asks to run the QA sweep on desktop and web', 'Request · updated just now', chip('latest text', 'ac'))}${rowL('Which plan names do we ship?', 'Question from Maya · 1 h ago')}${rowL('Open pricing preview (staging)', 'Request · 3 h ago')}</div><p class="ap-muted">The line shows the request as it is now. Old wording never sticks.</p>${nx('Decide', 'sm pr')}` }),
  c => Dash({ noGreet: 1, noGrid: 1, n: { inline: 1 }, extra: `<div class="ap-line">${btn('Open Requests', 'sm')}${go(0, 'Replay', 'sm')}</div>`, toast: toast('Approve and Deny work here when "Approve and deny on the dashboard" is on.') })
]);
F('APP-DASH-12', [
  c => Dash({ tb: nx('Presenting', 'sm pr'), title: 'Dashboard' }),
  c => Dash({ tb: chip('Presenting', 'warn'), w: { redact: 1 }, n: { redact: 1, inline: 0 }, g: { hi: 0 }, extra: `<div class="ap-line">${chip('Private text is drawn as bars', 'ac')}${nx('Stop presenting', 'sm pr')}</div>` }),
  c => Dash({ tb: chip('Presenting off'), toast: toast('Presenting is off. Unlocking restores text.'), extra: `<div>${nx('Look again', 'sm pr')}</div>` }),
  c => Dash({ extra: `<div class="ap-line">${chip('Text is back', 'ok')} ${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-DASH-13', [
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [W('Today', todayLines().split('</div>').slice(0, 2).join('</div>') + '</div>', { foot: `<span class="ap-muted">refreshes every 30 s</span>` }), WGS.lev({ foot: `<span class="ap-muted">every 5 min</span>` }), WGS.sys({ foot: `<span class="ap-muted">every 10 s</span>` })], extra: nx('Wait a refresh', 'sm pr') }),
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [todayW(), W('Weekly leverage', `<span class="ap-err">Couldn't refresh</span>`, { cls: 'fail' }), WGS.sys()], extra: nx('Look at the tile', 'sm pr') }),
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [todayW(), W('Weekly leverage', `<span class="ap-err">Couldn't reach Capital.</span><span class="ap-muted">Last good: 4 min ago. Showing that.</span>`, { cls: 'fail', foot: nx('Retry', 'sm pr') }), WGS.sys()] }),
  c => Dash({ noNeeds: 1, noGreet: 1, grid: [todayW(), WGS.lev({ foot: `<span class="ap-chip ok">refreshed just now</span>` }), WGS.sys()], extra: `<div>${nx('Switch to another app', 'sm pr')}</div>` }),
  c => pane('sys', { title: 'Settings · Diagnostics · Widgets', main: `<div class="ap-card"><b>Dashboard is in the background</b><span class="ap-muted">Its 3 widgets stopped refreshing. They catch up when you come back.</span></div>${rowL('Today', 'paused while hidden', chip('paused'))}${rowL('Weekly leverage', 'paused while hidden', chip('paused'))}${go(0, 'Replay', 'sm')}` })
]);

/* ================= CAPITAL (sentences first, numbers second) ================= */
F('APP-CAP-01', [
  c => Cap({ main: `<p class="ap-sent">You have <b>2 hours</b> planned today and one open at 11:00.</p>${capRows({})}<div>${nx('Plan the 11:00 hour', 'sm pr')}</div>` }),
  c => Cap({ main: `<span class="ap-lbl">Plan 11:00 to 12:00</span>${fld('Task', inp('ct', 'Write the rollout plan', 'Task'))}<span class="ap-lbl">Category</span>${pk('cat', ['Build', 'Learn', 'Admin'], 'Build', 'Category')}<span class="ap-lbl">Expected leverage</span>${pk('lev', ['Low', 'Medium', 'High'], 'High', 'Expected leverage')}${nx('Save the plan', 'pr sm')}` }),
  c => Cap({ main: `<p class="ap-sent">Next hour: <b>${esc(V(c, 'ct', 'Write the rollout plan'))}</b>. ${esc(V(c, 'cat', 'Build'))} work, expected to be ${esc(V(c, 'lev', 'High')).toLowerCase()} leverage.</p>${rowL('11:00 · ' + esc(V(c, 'ct', 'Write the rollout plan')), esc(V(c, 'cat', 'Build')), chip('planned', 'ac'))}${nx('See the Next hour widget', 'sm pr')}`, toast: toast('Planned.') }),
  c => pane('dash', { title: 'Dashboard', main: `<div class="ap-gw">${W('Next hour', `<b>${esc(V(c, 'ct', 'Write the rollout plan'))}</b><span class="ap-muted">11:00 · ${esc(V(c, 'cat', 'Build'))} · ${esc(V(c, 'lev', 'High')).toLowerCase()} leverage</span>`, { hi: 1 })}${todayW()}</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CAP-02', [
  c => Cap({ banner: 1, main: `<div class="ap-card ap-hi"><b>It is 11:00.</b><span class="ap-muted">Close the 10:00 hour, API review?</span>${nx('Close the hour', 'sm pr')}</div>${capRows({})}` }),
  c => Cap({ ov: sheet(`<b>Close 10:00 to 11:00</b>${fld('How did it go?', ta('refl', 'Reviewed 9 endpoints. Found two gaps in pagination.', 'Reflection', 3))}<span class="ap-lbl">Outcome</span>${pk('out', ['Shipped', 'Progress', 'Stuck'], 'Progress', 'Outcome')}${nx('Close hour', 'pr')}`, 'Close hour') }),
  c => Cap({ main: `<p class="ap-sent">You closed the 10:00 hour with <b>${esc(V(c, 'out', 'Progress')).toLowerCase()}</b>. ${esc(V(c, 'refl', 'Reviewed 9 endpoints.'))}</p>${rowL('10:00 · API review', esc(V(c, 'out', 'Progress')), chip('closed', 'ok'))}<p class="ap-muted">No streaks. No score. Just what happened.</p>${go(0, 'Replay', 'sm')}` })
]);
const BL = [['Write rollout plan', 'Build', 'High'], ['Tidy the Notes tags', 'Admin', 'Low'], ['Read the export spec', 'Learn', 'Medium']];
F('APP-CAP-03', [
  c => Cap({ advTab: 'Backlog', main: capRows({}) }),
  c => Cap({ tab: 'Backlog', main: `<div class="ap-line">${inp('bi', 'Prepare launch FAQ', 'New item', 'style="max-width:280px"')}${nx('Add', 'pr sm')}</div>${BL.map(b => rowL(b[0], b[1] + ' · ' + b[2])).join('')}` }),
  c => Cap({ tab: 'Backlog', main: `${rowL(esc(V(c, 'bi', 'Prepare launch FAQ')), 'Learn · Medium', chip('new', 'ac'))}<div class="ap-card"><span class="ap-lbl">Edit</span><div class="ap-line">${pk('bcat', ['Build', 'Learn', 'Admin'], 'Learn', 'Category')}${pk('blev', ['Low', 'Medium', 'High'], 'Medium', 'Leverage')}</div>${nx('Save fields', 'pr sm')}</div>` }),
  c => Cap({ tab: 'Backlog', main: `<div class="ap-line"><span class="ap-cb"><i></i>${esc(V(c, 'bi', 'Prepare launch FAQ'))}</span>${nx('Complete it', 'sm pr')}</div>${BL.map(b => rowL(b[0], b[1])).join('')}` }),
  c => Cap({ tab: 'Backlog', main: `${rowL('<s>' + esc(V(c, 'bi', 'Prepare launch FAQ')) + '</s>', 'completed', btn('Delete', 'sm dg', 'data-reveal="#dc"'))}${BL.map(b => rowL(b[0], b[1])).join('')}<div id="dc" hidden class="ap-card"><b>Delete this item?</b><span class="ap-muted">Completed hours stay in your history.</span><div class="ap-line"><button type="button" class="ap-b dg sm" data-reveal="#dc">Delete</button>${btn('Cancel', 'sm', 'data-reveal="#dc"')}</div></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CAP-04', [
  c => Cap({ tab: 'Backlog', main: BL.map((b, i) => rowL(b[0], b[1] + ' · ' + b[2], i === 1 ? nx('Queue for agent', 'sm pr') : '')).join('') }),
  c => Cap({ tab: 'Agent queue', main: `${rowL('Tidy the Notes tags', 'queued for ◆ Scout', chip('queued', 'ac'))}${rowL('Summarise the export spec', 'running · 3 of 5 steps', chip('running', 'warn'))}${nx('Check the result', 'sm pr')}` }),
  c => Cap({ tab: 'Agent queue', main: `<div class="ap-card"><b>Tidy the Notes tags</b>${chip('Ready to review', 'ok')}<span class="ap-p">Merged #launch and #launches. 14 notes updated. Nothing deleted.</span><div class="ap-line"><button type="button" class="ap-b pr sm" data-reveal="#ok">Accept</button>${btn('Send back with a note', 'sm')}</div></div><div id="ok" hidden class="ap-chip ok">Accepted. Item completed.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CAP-05', [
  c => Cap({ advTab: 'Patterns', main: capRows({}) }),
  c => Cap({ tab: 'Patterns', main: `<p class="ap-sent">This week you closed <b>14 hours</b>. <b>9</b> went to work that compounds. Your best hour was Tuesday's API review.</p>${['Mon', 'Tue', 'Wed', 'Thu'].map((d, i) => `<div class="ap-lg"><div><span>${d}</span>${bar([60, 90, 35, 70][i])}<span class="ap-muted">${[3, 4, 2, 5][i]} h</span></div></div>`).join('')}${nx('Read the notes', 'sm pr')}` }),
  c => Cap({ tab: 'Patterns', main: `<div class="ap-card"><span class="ap-lbl">Notes</span><span>Mornings carried most of your build work.</span><span>Wednesday afternoon filled with interruptions.</span><span class="ap-muted">No guilt messages. No single score. Hover a sentence to see its source.</span></div>${nx('Adjust next week', 'sm pr')}` }),
  c => Cap({ tab: 'Patterns', main: `<span class="ap-lbl">Next week's plan</span>${[['Build', 10], ['Learn', 3], ['Admin', 2]].map(r => `<div class="ap-line" style="justify-content:space-between"><span>${r[0]}</span><b class="mono">${r[1]} h</b></div>`).join('')}<div class="ap-line">${btn('Protect Wednesday 13:00 to 17:00', 'sm', 'data-reveal="#pw"')}</div><div id="pw" hidden class="ap-chip ok">Wednesday afternoon is clear water next week.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CAP-06', [
  c => Cap({ tab: 'Backlog', main: BL.map((b, i) => rowL(b[0], b[1] + ' · ' + b[2], i === 0 ? nx('⋯', 'sm') : '')).join('') }),
  c => Cap({ tab: 'Backlog', main: `<div class="ap-card"><b>Write rollout plan</b><div class="ap-line">${nx('Promote to Team board', 'pr sm')}${btn('Edit', 'sm')}</div></div>` }),
  c => Cap({ ov: sheet(`<b>Promote to Team board</b><div class="ap-grid" style="grid-template-columns:1fr 1fr"><div class="ap-card"><span class="ap-lbl">Leaves your device</span><span>Title</span><span>Notes</span><span>Due date</span></div><div class="ap-card"><span class="ap-lbl">Stays private</span><span>Hours and reflections</span><span>Leverage guesses</span></div></div><div class="ap-line">${nx('Create team task', 'pr')}${btn('Cancel', 'sm')}</div>`, 'Promote') }),
  c => Board({ cards: TK.concat([['t8', 'Write rollout plan', 0, 'You', 'Fri']]), hl: 't8', extra: { t8: chip('from Capital', 'ac') }, toast: toast('Created on Atlas. Your Capital item is marked promoted.'), tb: go(0, 'Replay', 'sm') })
]);
F('APP-CAP-07', [
  c => Cap({ advTab: 'Backup', main: capRows({}) }),
  c => Cap({ tab: 'Backup', main: `<p class="ap-sent">Your hours and backlog live on this device. A backup is one file you keep.</p><div class="ap-line">${nx('Export file', 'pr sm')}</div>` }),
  c => Cap({ tab: 'Backup', main: `<div class="ap-chip ok">Saved capital-backup-2026-12-03.json (24 KB)</div><p class="ap-p">Later, on any device:</p><div class="ap-line">${nx('Import a file…', 'pr sm')}</div>` }),
  c => Cap({ tab: 'Backup', main: `<p class="ap-sent">Merged. <b>12 hours</b> were new, <b>3</b> already there, <b>0</b> replaced.</p>${rowL('capital-backup-2026-12-03.json', 'merged by id, nothing overwritten', chip('✓ done', 'ok'))}${go(0, 'Replay', 'sm')}` })
]);

/* ================= CANVAS ================= */
try { const st2 = document.createElement('style'); st2.textContent = `.ap-pn{width:236px;flex:none;border-left:1px solid var(--hair);padding:10px;display:flex;flex-direction:column;gap:8px;background:var(--surface-2)}.ap-cvw{display:flex;flex:1;min-height:270px;margin:-14px}.ap-cvw>.ap-cv{border:0;border-radius:0;min-height:270px}@container (max-width:560px){.ap-pn{width:150px}}`; document.head.appendChild(st2); } catch (e) {}
const SHP = [['rect', 6, 10, 24, 22, 'Sign-up'], ['rect', 38, 10, 24, 22, 'Pricing'], ['el', 70, 12, 20, 26, 'Done'], ['frame', 5, 48, 58, 44, 'Onboarding flow'], ['st', 70, 58, 22, 24, 'Ask legal about the plan names?']];
const TOOLS = [['↖', 'Select'], ['▭', 'Rectangle'], ['◯', 'Ellipse'], ['T', 'Text'], ['#', 'Frame']];
const shp = (s, o) => { o = o || {}; const k = { rect: '', el: ' el', frame: ' fr', st: ' st' }[s[0]]; const sel = o.sel === s[5]; return `<div class="ap-sh${k}${sel ? ' sel' : ''}" ${o.adv === s[5] ? 'data-flow-next' : ''} style="left:${s[1]}%;top:${s[2]}%;width:${s[3]}%;height:${s[4]}%${o.sel === s[5] ? ';cursor:grab' : ''}">${esc(s[5])}</div>`; };
const Cv = o => { o = o || {}; const shapes = (o.shapes || SHP).map(s => shp(s, o)).join('') + (o.extra || '') + (o.cursors || []).map(u => `<span class="ap-cur" style="left:${u[1]}%;top:${u[2]}%;background:hsl(${hue(u[0])} 55% 42%)">${u[0]}</span>`).join('');
  const tools = `<div class="ap-tool" role="toolbar" aria-label="Tools">${TOOLS.map(t => `<button type="button" class="ap-b${o.tool === t[1] ? ' on' : ''}" aria-label="${t[1]}" aria-pressed="${o.tool === t[1]}" ${o.dis ? 'disabled' : ''} ${o.toolAdv === t[1] ? 'data-flow-next' : ''}>${t[0]}</button>`).join('')}</div>`;
  return pane('canvas', { title: o.title || 'Canvas · Atlas flows', tb: o.tb, banner: o.banner, ov: o.ov, toast: o.toast, main: `<div class="ap-cvw">${tools}<div class="ap-cv">${shapes}</div>${o.panel ? `<aside class="ap-pn">${o.panel}</aside>` : ''}</div>` }); };
const pres = `<span class="ap-line">${['Maya', 'Dev'].map(av).join('')}<span class="ap-muted">2 here</span></span>`;
F('APP-CANVAS-01', [
  c => Cv({ tool: 'Select', toolAdv: 'Rectangle', tb: pres }),
  c => Cv({ tool: 'Rectangle', tb: pres, extra: `<div class="ap-sh" style="left:38%;top:48%;width:22%;height:18%;border-style:dashed">120 × 80</div><div style="position:absolute;left:4%;bottom:6px">${nx('Release', 'sm pr')}</div>` }),
  c => Cv({ tool: 'Select', tb: pres, shapes: SHP.concat([['rect', 42, 50, 22, 16, 'Plans']]), sel: 'Plans', adv: 'Plans', extra: `<div style="position:absolute;left:4%;bottom:6px" class="ap-muted">Drag it. Press to continue.</div>` }),
  c => Cv({ tool: 'Select', tb: pres, shapes: SHP.concat([['rect', 52, 54, 22, 16, 'Plans']]), sel: 'Plans', cursors: [['Maya', 22, 28], ['Dev', 48, 76]], extra: `<div class="ap-sh" style="left:6%;top:10%;width:24%;height:22%;border-color:hsl(${hue('Maya')} 55% 42%);border-width:2.5px;background:transparent"></div>` + `<div style="position:absolute;left:4%;bottom:6px">${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-CANVAS-02', [
  c => Cv({ tool: 'Select', tb: nx('Chat', 'sm pr') + pres }),
  c => Cv({ tb: btn('Chat', 'sm on'), panel: `<span class="ap-lbl">Chat</span><div class="ap-msg">${who('Maya')} Pricing frame looks tight.</div><span class="ap-lbl">Message</span><textarea class="ap-in" rows="2" aria-label="Message">Agreed, @De</textarea><div class="ap-card" style="padding:4px"><button type="button" class="ap-nr cur" data-flow-next><b>Dev Rao</b></button><button type="button" class="ap-nr"><b>Devika N.</b></button></div>` }),
  c => Cv({ tb: `${chip('Offline', 'bad')}`, panel: `<span class="ap-lbl">Chat</span><div class="ap-msg me">Agreed, <b style="color:var(--ac)">@Dev Rao</b>, shall we widen it?<span class="ap-muted">Waiting to send · you are offline</span></div>${nx('Reconnect', 'sm pr')}` }),
  c => Cv({ tb: chip('Online', 'ok') + pres, panel: `<span class="ap-lbl">Chat</span><div class="ap-msg me">Agreed, @Dev Rao, shall we widen it?<span class="ap-muted">Sent 14:06</span></div><div class="ap-line" style="border-top:2px solid var(--ac);padding-top:4px"><span class="ap-muted">Read by</span>${av('Maya')}${av('Dev')}</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CANVAS-03', [
  c => Cv({ sel: 'Onboarding flow', adv: 'Onboarding flow', tb: note('Select the frame') }),
  c => Cv({ sel: 'Onboarding flow', panel: `<span class="ap-lbl">Feedback · Onboarding flow</span><span class="ap-muted">1 open thread</span><div class="ap-card">${who('Maya')}<span>Step 2 needs a skip.</span></div>${nx('Reply', 'sm pr')}` }),
  c => Cv({ sel: 'Onboarding flow', panel: `<span class="ap-lbl">Feedback · Onboarding flow</span><div class="ap-card">${who('Maya')}<span>Step 2 needs a skip.</span><span class="ap-muted">You: Added in the Pricing frame.</span></div><textarea class="ap-in" rows="2" aria-label="Reply">Added a Skip link.</textarea>${nx('Send', 'sm pr')}` }),
  c => Cv({ sel: 'Onboarding flow', panel: `<span class="ap-lbl">Feedback</span><div class="ap-card"><span class="ap-chip ok">Resolved</span><span class="ap-muted">Step 2 needs a skip.</span></div><div class="ap-card"><span class="ap-muted"><s>Old Welcome frame</s></span>${chip('Frame removed', 'warn')}</div><div class="ap-muted">Threads on removed frames stay readable.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CANVAS-04', [
  c => Cv({ tb: chip('Workshop'), panel: `<span class="ap-lbl">Workshop · Rename the plans</span>${[['Ideas', 'on'], ['Review and vote', ''], ['Decide', '']].map(s => `<div class="ap-step ${s[1]}"><i>${s[1] ? '●' : ''}</i>${s[0]}</div>`).join('')}${nx('Add ideas', 'sm pr')}` }),
  c => Cv({ panel: `<span class="ap-lbl">Ideas · drafts are private</span><div class="ap-chip warn">Only you see these until the host reveals.</div>${['Starter, Team, Scale', 'Free, Pro, Org'].map(x => `<div class="ap-card"><span>${x}</span></div>`).join('')}${nx('Reveal and review', 'sm pr')}` }),
  c => Cv({ panel: `<span class="ap-lbl">Review and vote · revealed</span>${[['Starter, Team, Scale', 3], ['Free, Pro, Org', 1], ['Basic, Plus, Max', 0]].map((x, i) => `<div class="ap-card"><span>${x[0]}</span><span class="ap-line">${'●'.repeat(x[1]) || '·'} ${i === 0 ? '' : ''}${btn('Vote', 'sm', i === 0 ? 'data-flow-next' : '')}</span></div>`).join('')}` }),
  c => Cv({ panel: `<span class="ap-lbl">Decided · frozen</span><div class="ap-card ap-hi"><b>Starter, Team, Scale</b><span class="ap-muted">3 votes · decided by Priya</span></div><div class="ap-chip">Locked. Nobody can edit the ideas now.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CANVAS-05', [
  c => launch('canvas', `<div><b>Canvas</b><br><span class="ap-muted">In your Personal workspace.</span></div>`),
  c => Cv({ title: 'Canvas · Personal', tool: 'Select', tb: nx('Done drawing', 'sm pr') }),
  c => Cv({ title: 'Canvas · Personal', banner: `<div class="ap-banner">This canvas stays on this device. ${nx('OK', 'sm pr')}</div>` }),
  c => Cv({ title: 'Canvas · Personal', tb: chip('On this device', 'ok'), extra: `<div style="position:absolute;left:4%;bottom:6px" class="ap-muted">No collaborators, cursors or chat. ${go(0, 'Replay', 'sm')}</div>` })
]);
F('APP-CANVAS-06', [
  c => Cv({ title: 'Canvas · Atlas flows · view only', tb: nx('Open the board', 'sm pr') }),
  c => Cv({ title: 'Canvas · Atlas flows', dis: 1, tb: nx('Try a tool', 'sm pr') }),
  c => Cv({ title: 'Canvas · Atlas flows', dis: 1, banner: `<div class="ap-banner">You can view this board. Editing needs the Editor role in Atlas. ${nx('What can I do?', 'sm')}</div>` }),
  c => Cv({ title: 'Canvas · Atlas flows', dis: 1, ov: sheet(`<b>View only</b><span class="ap-p">Ask Priya, who owns this board, for edit access, or go back.</span><div class="ap-line"><button type="button" class="ap-b pr" data-reveal="#ra">Request access</button>${btn('Leave', 'sm')}</div><div id="ra" hidden class="ap-chip ok">Asked Priya. You will hear back in your inbox.</div>${go(0, 'Replay', 'sm')}`, 'View only') })
]);

/* ================= CREATIVE ================= */
const Create = o => { o = o || {}; return pane('create', { title: o.title || 'Creative', tb: o.tb, banner: o.banner, ov: o.ov, toast: o.toast, main: o.main }); };
const SESS = [['Brainstorm: pricing', 'brainstorm', 'Thu 13:00'], ['Build: export fix', 'build', 'Fri 10:00'], ['Review: onboarding', 'review', 'Mon 14:00']];
const IDEAS = ['Starter, Team, Scale', 'Free, Pro, Org', 'Annual discount', 'Per-seat vs flat', 'Rename Pro'];
const idea = (t, o) => `<button type="button" class="ap-tk" ${o && o.adv ? 'data-flow-next' : ''} ${o && o.drag ? 'draggable="true"' : ''}><b>${esc(t)}</b>${o && o.v ? `<span class="ap-muted">${'●'.repeat(o.v)} ${o.v} vote${o.v > 1 ? 's' : ''}</span>` : ''}</button>`;
F('APP-CREATE-01', [
  c => Create({ tb: nx('New session', 'pr sm'), main: `<span class="ap-lbl">Sessions</span>${SESS.map(s => rowL(s[0], s[1] + ' · ' + s[2])).join('')}` }),
  c => Create({ ov: sheet(`<b>New session</b><div class="ap-grid" style="grid-template-columns:1fr 1fr">${['Brainstorm', 'Build', 'Review', 'Meeting'].map((t, i) => `<button type="button" class="ap-nr ${i === 0 ? 'cur' : ''}"><b>${t}</b><span>${['Sort and vote on ideas', 'Plan a work block', 'Look at work together', 'Agenda and notes'][i]}</span></button>`).join('')}${nx('Choose a type', 'pr sm')}</div>`, 'New session') }),
  c => Create({ ov: sheet(`<b>Brainstorm</b>${fld('Title', inp('st', 'Rename the plans', 'Title'))}<div class="ap-line">${nx('Create', 'pr')}${btn('Back', 'sm')}</div>`, 'New session') }),
  c => Create({ title: 'Creative · ' + esc(V(c, 'st', 'Rename the plans')), tb: chip('Brainstorm', 'ac'), main: `<div class="ap-cols">${['Ideas', 'Group A', 'Group B'].map((g, i) => `<div class="ap-col"><h5>${g}</h5>${i === 0 ? '<span class="ap-muted">Add the first card.</span>' : ''}</div>`).join('')}</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CREATE-02', [
  c => Create({ title: 'Creative · Rename the plans', main: `<div class="ap-line">${inp('ci2', 'Annual discount', 'New card', 'style="max-width:260px"')}${nx('Add card', 'pr sm')}</div><div class="ap-cols">${['Ideas', 'Group A', 'Group B'].map((g, i) => `<div class="ap-col"><h5>${g}</h5>${i === 0 ? IDEAS.slice(0, 3).map(x => idea(x)).join('') : ''}</div>`).join('')}</div>` }),
  c => Create({ title: 'Creative · Rename the plans', main: `<div class="ap-cols"><div class="ap-col"><h5>Ideas</h5>${idea(IDEAS[2])}</div><div class="ap-col" data-drop><h5>Group A · names</h5>${idea(IDEAS[0], { adv: 1, drag: 1 })}</div><div class="ap-col"><h5>Group B · pricing</h5></div></div><p class="ap-muted">Drag a card into a group, or press it.</p>` }),
  c => Create({ title: 'Creative · Rename the plans', main: `<div class="ap-cols"><div class="ap-col"><h5>Ideas</h5>${idea(IDEAS[2])}</div><div class="ap-col"><h5>Group A · names</h5>${idea(IDEAS[0], { v: 2 })}${idea(IDEAS[1], { v: 1 })}</div><div class="ap-col"><h5>Group B · pricing</h5>${idea(IDEAS[3])}</div></div><div class="ap-line">${nx('Vote (2 left)', 'pr sm')}</div>` }),
  c => Create({ title: 'Creative · Rename the plans', main: `<span class="ap-lbl">Results</span>${[[IDEAS[0], 4], [IDEAS[1], 2], [IDEAS[3], 1]].map(r => rowL(r[0], '', `<span class="ap-line">${bar(r[1] * 25)}${r[1]} votes</span>`)).join('')}${go(0, 'Replay', 'sm')}` })
]);
F('APP-CREATE-03', [
  c => Create({ title: 'Creative · Rename the plans', tb: nx('Start live', 'pr sm'), main: `<div class="ap-cols">${['Ideas', 'Group A', 'Group B'].map((g, i) => `<div class="ap-col"><h5>${g}</h5>${i === 1 ? idea(IDEAS[0]) : ''}</div>`).join('')}</div>` }),
  c => Create({ title: 'Creative · Live', tb: chip('Live', 'ok'), main: `<div class="ap-line">${who('Priya')} ${chip('Host', 'ac')} ${chip('Ends in 24:10', 'warn')}</div><div class="ap-line">${['Priya', 'Maya', 'Dev', 'You'].map(av).join('')} <span class="ap-muted">4 here</span></div><div class="ap-cols">${['Ideas', 'Group A'].map((g, i) => `<div class="ap-col"><h5>${g}</h5>${i === 1 ? idea(IDEAS[0]) : idea(IDEAS[2])}</div>`).join('')}<div class="ap-col"><h5>On screen</h5><span class="ap-muted">Nothing yet</span></div></div>${nx('Join in', 'sm pr')}` }),
  c => Create({ title: 'Creative · Live', tb: chip('Live', 'ok'), main: `<div class="ap-line"><button type="button" class="ap-b" data-flip aria-pressed="false">Raise hand</button>${[1, 2, 3].map((e, i) => `<button type="button" class="ap-b sm" aria-label="React ${i + 1}" data-flip aria-pressed="false">${['+1', '♥', '!'][i]}</button>`).join('')}${nx('Next: the host shares', 'sm pr')}</div><div class="ap-cols"><div class="ap-col"><h5>Ideas</h5>${idea(IDEAS[2])}</div><div class="ap-col"><h5>Group A</h5>${idea(IDEAS[0])}</div><div class="ap-col"><h5>On screen</h5><span class="ap-muted">Nothing yet</span></div></div><span class="ap-chip warn">Maya raised a hand</span>` }),
  c => Create({ title: 'Creative · Live', tb: chip('Live', 'ok'), main: `<div class="ap-card ap-hi" style="text-align:center;padding:26px"><span class="ap-lbl">Priya put this on screen for everyone</span><b style="font-size:20px">${IDEAS[0]}</b><span class="ap-muted">4 votes · everyone sees this card now</span></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-CREATE-04', [
  c => Sched({ events: EV.concat([[3, 13, 14, 'Brainstorm: pricing', 'brainstorm']]), adv: 'Brainstorm: pricing', hl: 'Brainstorm: pricing' }),
  c => Sched({ ov: sheet(`<b>Brainstorm: pricing</b><span class="ap-muted">Live in Mini · host Priya</span>${nx('Join in Mini', 'pr')}`, 'Event') }),
  c => Create({ title: 'Creative · Brainstorm: pricing', tb: chip('Live', 'ok'), main: `<div class="ap-line">${who('Priya')} ${chip('Host', 'ac')} ${chip('Ends in 58:40', 'warn')}</div><div class="ap-cols"><div class="ap-col"><h5>Ideas</h5>${idea(IDEAS[2])}</div><div class="ap-col"><h5>Group A</h5>${idea(IDEAS[0])}</div><div class="ap-col"><h5>Group B</h5></div></div>${go(0, 'Replay', 'sm')}` })
]);

/* ================= MOLDABLE ================= */
const Mold = o => { o = o || {}; return pane('mold', { tabs: tabs(['Play', 'Notebook', 'Examples', 'Code', 'Tools'], o.tab || 'Play', o.advTab), tb: btn('⌕', 'sm', 'aria-label="Spotter"'), banner: o.banner, ov: o.ov, toast: o.toast, main: o.main }); };
const SCRIPT = 'const orders = [\n  { id: 1042, status: "open", amount: 240 },\n  { id: 1043, status: "shipped", amount: 90 },\n  { id: 1044, status: "open", amount: 410 }\n];\norders';
const coach = (n, adv) => `<div class="ap-card"><span class="ap-lbl">First run · steps tick themselves</span>${['Run it', 'Add a view', 'Run again'].map((s, i) => `<div class="ap-step ${i < n ? 'on' : ''}"><i>${i < n ? '✓' : ''}</i>${s}</div>`).join('')}<span class="ap-muted">Load sample notebook · Skip</span>${adv || ''}</div>`;
F('APP-MOLD-01', [
  c => launch('mold', `<div><b>Moldable</b><br><span class="ap-muted">Make a system explainable.</span></div>`),
  c => Mold({ main: coach(0, nx('Run it', 'pr sm')) + `<pre class="ap-code">${esc(SCRIPT)}</pre>` }),
  c => Mold({ main: coach(3) + `<pre class="ap-code">${esc(SCRIPT)}</pre><div class="ap-chip ok">That tab is your tool. Find it in Tools.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-MOLD-02', [
  c => Mold({ main: `<pre class="ap-code" style="min-height:90px;color:var(--muted)">Write a script, then press Run.</pre>${nx('Write one', 'sm pr')}` }),
  c => Mold({ main: `${ta('script', 'const prices = [240, 90, 410];\nconst total = prices.reduce((a, b) => a + b, 0);\ntotal', 'Script', 5)}<div class="ap-line">${nx('Run', 'pr sm')} ${kbd('⌘↩')}</div>` }),
  c => Mold({ main: `<pre class="ap-code">${esc(V(c, 'script', 'total'))}</pre><div class="ap-chip warn">Running…</div>${nx('See the result', 'sm pr')}` }),
  c => Mold({ main: `<pre class="ap-code">${esc(V(c, 'script', 'total'))}</pre><div class="ap-card ap-hi"><span class="ap-lbl">Result</span><b class="mono">740</b></div><div class="ap-card"><span class="ap-lbl">Variables left behind</span><span class="mono">prices = [240, 90, 410]</span><span class="mono">total = 740</span></div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-MOLD-03', [
  c => Mold({ main: `<div class="ap-card"><span class="ap-lbl">Result</span><b>orders: Array(3)</b>${nx('Inspect', 'sm pr')}</div>` }),
  c => Mold({ main: `<div class="ap-tabs" style="align-self:flex-start"><button aria-current="true">Raw</button><button>Meta</button></div><pre class="ap-code"><span class="k">defineView</span>({ title: "By status", for: Array,\n  render: o => bars(groupBy(o, "status")) })</pre><div class="ap-line">${nx('Run again', 'pr sm')}${note('Or describe it: "bars by status". The agent writes the script as a diff you accept.')}</div>` }),
  c => Mold({ main: `<div class="ap-tabs" style="align-self:flex-start"><button aria-current="true">By status</button><button>Raw</button><button>Meta</button></div><div class="ap-card">${rowL('open', '', `<span class="ap-line">${bar(80)}2</span>`)}${rowL('shipped', '', `<span class="ap-line">${bar(40)}1</span>`)}</div>${nx('Save as tool', 'pr sm')}` }),
  c => Mold({ tab: 'Tools', main: `<span class="ap-lbl">Tools</span>${rowL('By status', 'applies to Array of orders', chip('on', 'ok'))}<div class="ap-chip ok">Saved. It appears wherever it matches.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-MOLD-04', [
  c => Mold({ tab: 'Notebook', main: `<span class="ap-lbl">Pages</span>${rowL('Orders model', '3 links in')}${rowL('Why exports fail', 'edited yesterday')}${nx('New page', 'pr sm')}` }),
  c => Mold({ tab: 'Notebook', main: `${fld('Page name', inp('pg', 'Pricing findings', 'Page name'))}${nx('Create page', 'pr sm')}` }),
  c => Mold({ tab: 'Notebook', main: `<span class="ap-lbl">${esc(V(c, 'pg', 'Pricing findings'))}</span><div class="ap-doc"><p>Orders from the last week group into two states. See <span style="color:var(--ac);text-decoration:underline">Orders model</span>.</p><pre class="ap-code">orders.groupBy("status")</pre></div>${nx('Save', 'pr sm')}` }),
  c => Mold({ tab: 'Notebook', toast: toast('Saved "' + esc(V(c, 'pg', 'Pricing findings')) + '".'), main: `<span class="ap-lbl">Pages</span>${rowL(esc(V(c, 'pg', 'Pricing findings')), 'just now · links to Orders model', chip('new', 'ac'))}${rowL('Orders model', '4 links in')}${go(0, 'Replay', 'sm')}` })
]);
F('APP-MOLD-05', [
  c => Mold({ ov: sheet(`<div class="ap-line">${inp('sp', '', 'Search', 'placeholder="Search pages, examples, views, files, actions"')}</div>${nx('Type to search', 'pr sm')}<span class="ap-muted">${kbd('⌘K')} opens Spotter</span>`, 'Spotter') }),
  c => Mold({ ov: sheet(`<div class="ap-line">${inp('sp', 'ord', 'Search')}</div>${nx('Show hits', 'pr sm')}`, 'Spotter') }),
  c => Mold({ ov: sheet(`<div class="ap-line">${inp('sp', 'ord', 'Search')}</div>${[['Pages', 'Orders model'], ['Tools', 'By status (orders)'], ['Examples', 'orders total is 740'], ['Files', 'src/orders.ts']].map(r => `<div><span class="ap-lbl">${r[0]}</span>${rowL(r[1], '')}</div>`).join('')}${go(0, 'Replay', 'sm')}`, 'Spotter') })
]);
F('APP-MOLD-06', [
  c => Mold({ tab: 'Examples', main: `<span class="ap-lbl">Examples · 3</span>${['orders total is 740', 'shipped is below open', 'export keeps ids'].map(x => rowL(x, '', chip('not run'))).join('')}${nx('Run all', 'pr sm')}` }),
  c => Mold({ tab: 'Examples', main: `<span class="ap-lbl">Running…</span>${bar(66)}${['orders total is 740', 'shipped is below open', 'export keeps ids'].map((x, i) => rowL(x, '', chip(i < 2 ? 'running' : 'queued'))).join('')}${nx('See results', 'pr sm')}` }),
  c => Mold({ tab: 'Examples', main: `<span class="ap-lbl">1 failed. First: export keeps ids</span>${[['orders total is 740', 'pass'], ['shipped is below open', 'pass'], ['export keeps ids', 'fail']].map(r => rowL(r[0], r[1] === 'fail' ? 'expected id 1043, got nothing' : '', chip(r[1], r[1] === 'pass' ? 'ok' : 'bad'))).join('')}${go(0, 'Replay', 'sm')}` })
]);
const dbg = (n, bp, cur) => `<pre class="ap-code">${['const rows = load();', 'let sum = 0;', 'for (const r of rows) {', '  sum += r.amount;', '}', 'sum'].map((l, i) => `${i === cur ? '<span class="cu">' : ''}${bp && i === 3 ? '<span class="bp"></span>' : '  '}${esc(l)}${i === cur ? '</span>' : ''}`).join('\n')}</pre>`;
F('APP-MOLD-07', [
  c => Mold({ main: dbg(0, 0, -1) + `<div class="ap-line">${nx('Debug', 'pr sm')}</div>` }),
  c => Mold({ main: dbg(0, 1, 3) + `<div class="ap-line">${chip('Paused at line 4', 'warn')}${nx('Step', 'sm pr')}</div>` }),
  c => Mold({ main: dbg(0, 1, 3) + `<div class="ap-card"><span class="ap-lbl">Variables</span><span class="mono">sum = 240</span><span class="mono">r = { id: 1042, amount: 240 }</span></div>${nx('Show call stack', 'sm pr')}` }),
  c => Mold({ main: dbg(0, 1, 3) + `<div class="ap-card"><span class="ap-lbl">Call stack</span><span class="mono">sumOrders (line 4)</span><span class="mono">main (line 1)</span></div>${nx('Choose', 'sm pr')}` }),
  c => Mold({ main: dbg(0, 1, 3) + `<div class="ap-line"><button type="button" class="ap-b pr sm" data-reveal="#cn">Continue</button><button type="button" class="ap-b sm" data-reveal="#cn">Stop</button></div><div id="cn" hidden class="ap-chip ok">Finished. Result: 740. Variables kept in Play.</div>${go(0, 'Replay', 'sm')}` })
]);
F('APP-MOLD-08', [
  c => Mold({ main: `<div class="ap-card"><b>Code</b><span class="ap-muted">Browse the files of this workspace.</span></div>`, tab: 'Play', advTab: 'Code' }),
  c => Mold({ tab: 'Code', main: `<div class="ap-tabs" style="align-self:flex-start"><button aria-current="true">Files</button><button>Outline</button><button>Imports</button><button>History</button></div>${['src/', '  orders.ts', '  export.ts', 'notes/', '  findings.md'].map((f, i) => `<button type="button" class="ap-nr ${i === 1 ? 'cur' : ''}" ${i === 1 ? 'data-flow-next' : ''}><b class="mono">${f.replace(/ /g, '&nbsp;')}</b></button>`).join('')}` }),
  c => Mold({ tab: 'Code', main: `<div class="ap-tabs" style="align-self:flex-start"><button aria-current="true">Source</button><button>Outline</button><button>By status</button></div><pre class="ap-code"><span class="k">export function</span> total(orders) {\n  return orders.reduce((a, o) => a + o.amount, 0)\n}</pre>${go(0, 'Replay', 'sm')}` })
]);

/* ================= SYSTEM MONITOR (creatures + charts) ================= */
const CRE = [['Browser', 612, 9, '#7aa7ff'], ['Agent', 240, 22, '#ffb067'], ['Moldable', 120, 12, '#c79bff'], ['Dashboard', 96, 4, '#6fd9a0'], ['Team board', 64, .5, '#ff9ec2'], ['Notes', 38, .3, '#8fe3e0']];
const pond = list => `<div class="ap-cr">${(list || CRE).map(a => { const s = Math.round(26 + Math.sqrt(a[1]) * 2.4); return `<div><span class="${a[2] < 1 ? 'zz' : ''}" style="--cc:${a[3]};width:${s}px;height:${Math.round(s * .86)}px;--du:${Math.max(.8, 3.4 - a[2] / 8).toFixed(1)}s"><em><i></i><i></i></em></span>${a[0]}<span class="mono" style="background:none;animation:none;width:auto;height:auto">${a[1]} MB</span></div>`; }).join('')}</div>`;
const spark = (v, l) => `<div class="ap-card"><span class="ap-lbl">${l}</span><svg viewBox="0 0 100 24" width="100%" height="34" role="img" aria-label="${l} over time"><polyline fill="none" stroke="var(--ac)" stroke-width="1.6" points="${v.map((y, i) => `${i * (100 / (v.length - 1))},${24 - y}`).join(' ')}"/></svg></div>`;
const Sys = o => { o = o || {}; return pane('sys', { title: o.title || 'System Monitor', tb: o.tb, ov: o.ov, toast: o.toast, banner: o.banner, main: o.main }); };
F('APP-SYSMON-01', [
  c => launch('sys', `<div><b>System Monitor</b><br><span class="ap-muted">Only ever looks at Mini, never at your other programs.</span></div>`),
  c => Sys({ main: `${pond()}<div class="ap-grid" style="grid-template-columns:repeat(3,1fr)">${spark([6, 9, 8, 12, 11, 14, 13, 15], 'Memory · 1.2 GB')}${spark([3, 8, 5, 12, 7, 5, 9, 6], 'Processor · 9%')}${spark([10, 10, 11, 11, 11, 12, 12, 12], 'Disk · 2.4 GB')}</div>${nx('Change refresh', 'sm pr')}` }),
  c => Sys({ tb: `<span class="ap-line"><span class="ap-muted">Refresh every</span>${pk('rf', ['2 s', '5 s', '10 s'], '5 s', 'Refresh interval')}</span>`, main: `${pond()}<p class="ap-muted">Open views look again every ${esc(V(c, 'rf', '5 s'))}. Widgets refresh on their own schedule.</p>${go(0, 'Replay', 'sm')}` })
]);
const REPORT = 'Mini 1.4.2 · macOS 15.2 · arm64\nMemory 1.2 GB · Processor 9%\nDisk 2.4 GB (cache 420 MB)\nApps: Browser, Agent, Moldable, Dashboard, Team board, Notes';
F('APP-SYSMON-02', [
  c => Sys({ title: 'Settings · Diagnostics', main: `<pre class="ap-code">${esc(REPORT)}</pre>${nx('Review it', 'sm pr')}` }),
  c => Sys({ title: 'Settings · Diagnostics', main: `<pre class="ap-code">${esc(REPORT)}</pre><div class="ap-line"><button type="button" class="ap-b pr sm" data-flow-next>Copy report</button><span class="ap-muted">No names, no paths, nothing about other programs.</span></div>` }),
  c => pane('agent', { title: 'Support chat', main: `<div class="ap-msg me">Atlas feels slow. Report below.<pre class="ap-code" style="font-size:11px">${esc(REPORT)}</pre></div><div class="ap-msg">Thanks. The cache looks large; try Clear cache in Diagnostics.</div>${go(0, 'Replay', 'sm')}` })
]);
const disk = (n) => [['Web cache', n ? 8 : 420], ['Agent history', 310], ['Notes and files', 96], ['Everything else', 40]].map(r => rowL(r[0], '', `<span class="ap-line">${bar(Math.min(100, r[1] / 5))}<span class="mono">${r[1]} MB</span></span>`)).join('');
F('APP-SYSMON-03', [
  c => Sys({ title: 'Settings · Diagnostics', main: `<p class="ap-sent">Mini keeps <b>2.4 GB</b> on this Mac. Most of it is the web cache.</p>${nx('Where does it go?', 'sm pr')}` }),
  c => Sys({ title: 'Settings · Diagnostics', main: `<span class="ap-lbl">Disk use by area</span>${disk(0)}${nx('Clear cache', 'sm pr')}` }),
  c => Sys({ title: 'Settings · Diagnostics', ov: sheet(`<b>Clear the web cache?</b><span class="ap-p">Pages load a little slower once. Passwords, tabs and notes are not touched.</span><div class="ap-line">${nx('Clear cache', 'pr')}${btn('Cancel', 'sm')}</div>`, 'Clear cache') }),
  c => Sys({ title: 'Settings · Diagnostics', main: `<p class="ap-sent">Freed <b>412 MB</b>. Mini now keeps 2.0 GB.</p>${disk(1)}${go(0, 'Replay', 'sm')}` })
]);
F('APP-SYSMON-04', [
  c => Sys({ title: 'Sidebar', main: `<div class="ap-card" style="max-width:240px"><b>Panels</b><button type="button" class="ap-nr cur" data-flow-next><b>◉ System Monitor</b></button><button type="button" class="ap-nr"><b>Notes</b></button></div>` }),
  c => Sys({ title: 'Sidebar · narrow', main: `<div class="ap-card" style="max-width:240px"><b>Mini uses</b><span>1.2 GB · 9% · 2.4 GB disk</span><span class="ap-muted">Compact view replaces the full page here.</span>${nx('Read the bars', 'sm pr')}</div>` }),
  c => Sys({ title: 'Sidebar · narrow', main: `<div class="ap-card" style="max-width:240px"><span class="ap-lbl">Memory</span>${bar(60)}<span class="ap-lbl">Processor</span>${bar(9)}<span class="ap-lbl">Disk</span>${bar(48)}${spark([6, 9, 8, 12, 11, 14], 'Memory 10 min')}${nx('Open full page', 'sm pr')}</div>` }),
  c => Sys({ main: `${pond()}<p class="ap-muted">The full page has the pond, charts and Diagnostics. ${go(0, 'Replay', 'sm')}</p>` })
]);
F('APP-SYSMON-05', [
  c => Dash({ noGreet: 1, noNeeds: 1, grid: [W('Mini by app', `<span>Browser 612 MB</span><span>Agent 240 MB</span><span class="ap-muted">+4 more</span>`, { adv: 1, hi: 1 }), todayW()] }),
  c => Sys({ title: 'Mini by app', main: `<span class="ap-lbl">Which apps use what</span>${CRE.slice(0, 5).map(a => rowL(a[0], a[2] < 1 ? 'asleep' : a[2] + '% processor', `<span class="ap-line">${bar(a[1] / 6.2)}<span class="mono">${a[1]} MB</span></span>`)).join('')}${nx('Widget costs', 'sm pr')}` }),
  c => pane('sys', { title: 'Settings · Widgets costs', main: `<span class="ap-lbl">Widgets</span>${rowL('Weekly leverage', 'paused: Dashboard is hidden', btn('Resume', 'sm pr', 'data-reveal="#rs"'))}${rowL('System summary', 'refreshes every 10 s', chip('running', 'ok'))}<div id="rs" hidden class="ap-chip ok">Resumed Weekly leverage.</div>${go(0, 'Replay', 'sm')}` })
]);
/* honest coverage: designed for every step, but these lean on placeholders for other surfaces or simplified mechanics */
['APP-CHECK-06', 'APP-DASH-10', 'APP-NOTES-09', 'APP-CANVAS-04', 'APP-MOLD-07'].forEach(id => { const f = R[id]; R[id] = { render: f, partial: true, steps: f.steps }; });
}
