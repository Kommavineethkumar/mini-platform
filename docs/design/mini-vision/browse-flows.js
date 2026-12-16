/* Mini design hub · Browse page flow renderers. Defines window.BROWSE_RENDERERS.
   One browser pane body (bar + page + overlays) and one body per app; flows switch on step index. */
{
const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const CSS = `
.bxw{display:flex;flex-direction:column;min-height:400px;--bad:light-dark(#b3261e,#ff8a80);--bad-wash:light-dark(rgba(179,38,30,.1),rgba(255,138,128,.14))}
.bxw,.ex-root{--guest:light-dark(#6d4fd6,#b9a2ff);--guest-w:light-dark(rgba(109,79,214,.12),rgba(185,162,255,.16))}
.ex-hole{display:inline-flex;align-items:center;gap:4px;height:26px;min-width:30px;padding:0 7px;border-radius:7px;border:1.5px dashed var(--hair-2);color:var(--muted);font-size:11px;font-weight:600;flex:none;white-space:nowrap;max-width:46%;overflow:hidden}
.ex-hole.fill{border-style:solid;border-color:var(--ground-ink);color:var(--ground-ink);background:var(--ground-wash)}
.ex-hole.guest{border-style:solid;border-color:var(--guest);color:var(--guest);background:var(--guest-w)}
.ex-card{display:grid;gap:8px;padding:12px 14px;border-radius:12px;border:1px solid var(--hair);background:var(--surface);font-size:13px;text-align:left}
.ex-card.guest{border-color:var(--guest);box-shadow:inset 3px 0 0 var(--guest)}.ex-card h5{margin:0;font-size:13.5px;letter-spacing:-.01em}.ex-card p{margin:0;color:var(--ink-2)}
.ex-one{font-size:15px;line-height:1.4;color:var(--ink)!important;font-weight:550}
.ex-alt{display:grid;gap:4px;padding:8px 10px;border-radius:10px;background:var(--ground-wash)}.ex-alt b{color:var(--ground-ink)}
.ex-cmp{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:8px}.ex-cmp ul{margin:0;padding-left:18px;color:var(--ink-2);display:grid;gap:2px}
.ex-gl{color:var(--guest);font-weight:650}.ex-touch{display:grid;gap:5px}.ex-touch label{display:flex;gap:8px;align-items:center;font-size:12.5px}
.ex-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}

.bx{flex:1;display:flex;flex-direction:column;position:relative;font-size:13px;min-height:360px;background:var(--win-bg);color:var(--ink)}
.bx-foot{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border-top:1px solid var(--hair);background:var(--surface-2);font-size:12px;color:var(--muted)}
.e-w{--eng:light-dark(#2f6fe4,#6ea0ff)}.e-c{--eng:light-dark(#c2410c,#ffa766)}.e-b{--eng:light-dark(#1b8a52,#4fc58a)}
.bx-bar{display:flex;align-items:center;gap:3px;padding:6px 8px;background:var(--surface-2);border-bottom:1px solid var(--hair);position:relative;flex:none}
.ib{flex:none;min-width:28px;height:28px;padding:0 6px;border-radius:7px;display:inline-grid;place-items:center;color:var(--ink-2);font-size:14px;line-height:1;border:0;background:transparent;font-family:inherit}
.ib.on{background:var(--accent-wash);color:var(--accent)}.ib.dim{opacity:.4}
button.ib{cursor:pointer}button.ib:hover{background:var(--hair)}
.bx-url{flex:1;min-width:0;display:flex;align-items:center;gap:6px;height:30px;padding:0 6px 0 10px;border-radius:16px;background:var(--surface);box-shadow:0 0 0 1.5px var(--eng,var(--hair-2));font-size:12.5px;white-space:nowrap;overflow:hidden;position:relative}
.bx-url .u{flex:1;overflow:hidden;text-overflow:ellipsis}.bx-url .u i{font-style:normal;color:var(--muted)}
.bx-url.priv{background:light-dark(#efe9fb,#2b2540)}
.chip{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 8px;border-radius:10px;font-size:11px;font-weight:600;background:var(--surface-2);color:var(--ink-2);border:1px solid var(--hair);white-space:nowrap;flex:none}
.chip.eng{background:color-mix(in srgb,var(--eng) 14%,transparent);color:var(--eng);border-color:transparent}
.chip.ok{background:var(--ground-wash);color:var(--ground-ink);border-color:transparent}.chip.warn{background:var(--wild-wash);color:var(--wild);border-color:transparent}
.chip.bad{background:var(--bad-wash);color:var(--bad);border-color:transparent}.chip.acc{background:var(--accent-wash);color:var(--accent);border-color:transparent}
.bx-load{position:absolute;left:0;bottom:-1px;height:2px;background:var(--eng,var(--accent));transition:width .4s}
.bx-page{position:relative;flex:1;overflow:hidden;background:var(--surface);min-height:260px}
.bx-ov{position:absolute;inset:0;display:grid;place-items:center;background:rgba(10,12,20,.32);z-index:5;padding:12px}
.bx-card{width:min(380px,100%);background:var(--surface);border:1px solid var(--hair);border-radius:14px;box-shadow:0 18px 50px -12px rgba(0,0,0,.45);padding:16px;display:grid;gap:10px;font-size:13px}
.bx-card h4{font-size:14px;letter-spacing:-.01em;margin:0}.bx-card p{color:var(--ink-2);margin:0}
.bx-acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
.bx-acts .btn,.bx-card .btn{min-height:30px;font-size:12.5px}
.bx-pop{position:absolute;z-index:6;width:min(280px,calc(100% - 20px));background:var(--surface);border:1px solid var(--hair-2);border-radius:12px;box-shadow:0 14px 40px -10px rgba(0,0,0,.4);padding:12px;display:grid;gap:8px;font-size:12.5px}
.bx-pop::before{content:"";position:absolute;top:-6px;left:var(--ax,24px);width:10px;height:10px;background:var(--surface);border-left:1px solid var(--hair-2);border-top:1px solid var(--hair-2);transform:rotate(45deg)}
.bx-pop h4{font-size:13px;margin:0}.bx-pop p{margin:0;color:var(--ink-2)}
.bx-menu{position:absolute;z-index:7;top:40px;right:8px;width:min(230px,calc(100% - 16px));background:var(--surface);border:1px solid var(--hair-2);border-radius:10px;box-shadow:0 14px 40px -10px rgba(0,0,0,.4);padding:4px;font-size:12.5px}
.mi{display:flex;justify-content:space-between;gap:10px;width:100%;padding:6px 9px;border-radius:6px;border:0;background:transparent;text-align:left;color:var(--ink);font:inherit;font-size:12.5px}
.mi small{color:var(--muted);font-size:11.5px}button.mi{cursor:pointer}button.mi:hover,.mi.hot{background:var(--accent-wash);color:var(--accent)}
.mi.sep{border-top:1px solid var(--hair);margin-top:3px;padding-top:6px;border-radius:0}
.bx-toast{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:9;display:flex;align-items:center;gap:10px;padding:8px 14px;border-radius:999px;background:var(--ink);color:var(--bg);font-size:12.5px;box-shadow:0 10px 30px -8px rgba(0,0,0,.5);max-width:calc(100% - 20px)}
.bx-in{width:100%;height:32px;padding:0 10px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);color:var(--ink);font:inherit;font-size:13px}
.bx-lbl{display:grid;gap:4px;font-size:11.5px;color:var(--muted);font-weight:600}
.bx-prog{height:5px;border-radius:3px;background:var(--hair);overflow:hidden}.bx-prog i{display:block;height:100%;background:var(--eng,var(--accent));border-radius:3px}
.bx-find{display:flex;align-items:center;gap:8px;padding:6px 10px;background:var(--surface-2);border-bottom:1px solid var(--hair)}
.bx-find .bx-in{height:26px;max-width:220px}
.pg{padding:16px clamp(14px,4vw,30px);display:grid;gap:10px;align-content:start}
.pg-nav{display:flex;gap:14px;align-items:center;font-size:12px;color:var(--muted);padding-bottom:8px;border-bottom:1px solid var(--hair)}.pg-nav b{color:var(--ink);font-size:14px;letter-spacing:-.02em}.pg-nav .sp{flex:1}
.pg h1{font-size:clamp(19px,3vw,25px);line-height:1.15;letter-spacing:-.02em;font-family:ui-serif,Georgia,serif}
.pg .by{font-size:12px;color:var(--muted)}
.pg-hero{height:90px;border-radius:8px;background:linear-gradient(120deg,var(--stage-a),var(--stage-c));position:relative}
.pg p{font-size:13px;color:var(--ink-2);max-width:62ch}
.ln{height:7px;border-radius:4px;background:var(--hair)}.ln.s{width:62%}.ln.m{width:84%}
mark.sel{background:light-dark(rgba(47,111,228,.25),rgba(110,160,255,.35));color:inherit;border-radius:3px}
mark.hit{background:light-dark(#ffe58a,#7a6200);color:inherit;border-radius:3px}mark.hit.cur{background:light-dark(#ffb347,#b36b00)}
.pg-ad{padding:2px 6px;border:1px dashed var(--hair-2);border-radius:4px;font-size:10px}
.pg-video{aspect-ratio:16/8;max-height:210px;border-radius:10px;background:linear-gradient(135deg,#1f3b57,#3b2a57);display:grid;place-items:center;color:#fff;position:relative}
.pg-video .play{width:46px;height:46px;border-radius:50%;background:rgba(255,255,255,.22);display:grid;place-items:center;font-size:18px}
.pg-video .ctl{position:absolute;left:10px;right:10px;bottom:8px;display:flex;align-items:center;gap:8px;font-size:11px}.ctl .tl{flex:1;height:3px;background:rgba(255,255,255,.3);border-radius:2px}.ctl .tl i{display:block;width:38%;height:100%;background:#fff;border-radius:2px}
.pg-form{display:grid;gap:10px;max-width:300px;margin:6px auto}
.pg-map{height:150px;border-radius:10px;background:repeating-linear-gradient(45deg,var(--surface-2) 0 14px,var(--hair) 14px 15px),var(--surface-2);position:relative}
.pg-err{display:grid;gap:10px;max-width:360px;margin:20px auto;text-align:left}
.pg-doc{display:grid;grid-template-columns:120px 1fr;gap:16px}.pg-doc aside{display:grid;gap:7px;align-content:start;font-size:12px;color:var(--muted)}
.fl{display:flex;align-items:center;gap:10px;padding:8px 10px;border:1px solid var(--hair);border-radius:9px;background:var(--surface)}
.ficon{width:30px;height:36px;border-radius:5px;background:var(--surface-2);border:1px solid var(--hair-2);display:grid;place-items:end center;font:700 8px/1 var(--mono);color:var(--muted);padding-bottom:4px;flex:none}
.ficon.pdf{color:var(--bad)}.ficon.zip{color:var(--wild)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--muted);display:inline-block;flex:none}.dot.g{background:var(--ground-ink)}.dot.a{background:var(--wild)}.dot.r{background:var(--bad)}.dot.b{background:var(--accent)}
.rw{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--hair);font-size:12.5px;width:100%;text-align:left;border-left:0;border-right:0;border-top:0;background:transparent;color:inherit;font-family:inherit}
.rw.sel{background:var(--accent-wash)}.rw .g{flex:1;min-width:0}.rw .g b{display:block;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.rw .g span{color:var(--muted);font-size:11.5px}
button.rw{cursor:pointer}button.rw:hover{background:var(--surface-2)}
.ab{display:flex;align-items:center;gap:6px;padding:6px 10px;background:var(--surface-2);border-bottom:1px solid var(--hair);flex-wrap:wrap}.ab .sp{flex:1}.ab .ttl{font-weight:650;font-size:12.5px}
.ab .btn{min-height:26px;padding:0 10px;font-size:12px}
.cols{display:flex;flex:1;min-height:0}.cols>.side{width:168px;flex:none;border-right:1px solid var(--hair);background:var(--surface-2);padding:8px;display:grid;gap:2px;align-content:start;font-size:12.5px}
.side .it{display:flex;gap:7px;align-items:center;padding:5px 8px;border-radius:6px;color:var(--ink-2);border:0;background:transparent;width:100%;text-align:left;font:inherit;font-size:12.5px}.side .it.on{background:var(--accent-wash);color:var(--accent);font-weight:600}.side .it.k{padding-left:22px}
.main{flex:1;padding:14px;display:grid;gap:10px;align-content:start;overflow:hidden}
.paper{background:#fff;color:#222;border-radius:3px;box-shadow:0 2px 14px rgba(0,0,0,.25);padding:20px 22px;display:grid;gap:7px;align-content:start;font-family:ui-serif,Georgia,serif}
.paper h2{font-size:17px;color:#111;margin:0}.paper .ln{background:#d8d8de}.paper.dark{background:#17181c;color:#ddd}.paper.dark h2{color:#eee}.paper.dark .ln{background:#3a3b44}.paper.sepia{background:#f3e8cf;color:#4b3b22}.paper.sepia h2{color:#3a2c14}.paper.sepia .ln{background:#d9c8a0}
.paper table{border-collapse:collapse;font:11px var(--font)}.paper td,.paper th{border:1px solid #ccc;padding:2px 8px}
.term{background:#14151a;color:#d7d9e0;font:12px/1.55 var(--mono);padding:10px 12px;flex:1;min-height:200px;display:block;overflow:hidden;white-space:pre-wrap}
.term .p{color:#7fd6a8}.term .d{color:#8b8fa3}.term .r{color:#ff8a80}.term .y{color:#ffd479}.term .b{color:#8ab4ff}.term .cur{display:inline-block;width:7px;height:13px;background:#d7d9e0;vertical-align:-2px}.term u{text-decoration:underline;color:#8ab4ff;cursor:pointer}
.term mark{background:#6b5b00;color:#fff}.term .ghost{color:#6b6f82}.term .risk{color:#ff8a80;background:rgba(255,138,128,.16);border-radius:3px}
.tabs{display:flex;gap:2px;padding:4px 6px 0;background:var(--surface-2);border-bottom:1px solid var(--hair);overflow:hidden}.tabs span{padding:5px 12px;border-radius:7px 7px 0 0;font-size:12px;color:var(--muted);white-space:nowrap}.tabs span.on{background:var(--win-bg);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--hair)}
.code{font:12px/1.65 var(--mono);display:grid;padding:8px 0;flex:1;overflow:hidden;background:var(--win-bg)}.code div{display:flex;gap:12px;padding:0 12px;white-space:pre}.code .n{color:var(--muted);width:22px;text-align:right;flex:none;user-select:none}.code .add{background:var(--ground-wash)}.code .del{background:var(--bad-wash)}.code .hl{background:var(--accent-wash)}
.code .k{color:light-dark(#8a2be2,#c792ea)}.code .s{color:light-dark(#0a7c43,#9ed49b)}.code .c{color:var(--muted)}
.vi{display:flex;align-items:center;gap:10px;padding:8px 12px;border-bottom:1px solid var(--hair);width:100%;border-left:0;border-right:0;border-top:0;background:transparent;font:inherit;font-size:12.5px;text-align:left;color:inherit}.vi.sel{background:var(--accent-wash)}
.mark{width:26px;height:26px;border-radius:7px;display:grid;place-items:center;font-weight:700;font-size:12px;color:#fff;flex:none}
.mk1{background:#2f6fe4}.mk2{background:#c2410c}.mk3{background:#1b8a52}.mk4{background:#7c3aed}.mk5{background:#475569}
.sheet{position:absolute;left:0;right:0;bottom:0;z-index:6;background:var(--surface);border-top:1px solid var(--hair-2);border-radius:14px 14px 0 0;box-shadow:0 -14px 40px -12px rgba(0,0,0,.4);padding:14px 16px;display:grid;gap:10px;font-size:13px}
.sheet h4{margin:0;font-size:14px}.sheet p{margin:0;color:var(--ink-2)}
.strip{display:flex;align-items:center;gap:6px;padding:6px 8px;border-radius:10px;background:#101114;color:#e6e7ec;font-size:12px;overflow:hidden}.strip .seg1{padding:5px 10px;border-radius:7px;background:#23252b;white-space:nowrap}.strip .seg1.hot{background:#2f6fe4;color:#fff}.strip .sp{flex:1}.strip .need{background:#7a3410;color:#ffd9bf}
button.seg1{border:0;font:inherit;font-size:12px;color:inherit;cursor:pointer}
.phone{width:min(250px,100%);margin:0 auto;border-radius:26px;border:6px solid #1d1e22;background:var(--win-bg);overflow:hidden;display:grid;grid-template-rows:auto 1fr auto;min-height:340px;box-shadow:0 14px 40px -10px rgba(0,0,0,.4)}
.qr{width:112px;height:112px;background:conic-gradient(#111 25%,#fff 0 50%,#111 0 75%,#fff 0) 0 0/16px 16px;border:6px solid #fff;border-radius:6px;box-shadow:0 0 0 1px var(--hair-2)}
.kv{display:grid;grid-template-columns:auto 1fr;gap:4px 12px;font-size:12.5px}.kv dt{color:var(--muted)}.kv dd{margin:0}
.agp{width:210px;flex:none;border-left:1px solid var(--hair);background:var(--surface-2);padding:10px;display:grid;gap:8px;align-content:start;font-size:12px}.msg{padding:8px 10px;border-radius:10px;background:var(--surface);border:1px solid var(--hair);color:var(--ink-2)}.msg.me{background:var(--accent-wash);border-color:transparent;color:var(--ink)}
.tb{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:8px;padding:6px 10px;background:var(--surface-2);border-bottom:1px solid var(--hair);font-size:12px}.tb .l,.tb .r{display:flex;gap:4px;align-items:center}.tb .r{justify-content:flex-end}.isl{padding:4px 14px;border-radius:999px;background:var(--ink);color:var(--bg);font-weight:600;font-size:12px;white-space:nowrap}
.c4{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--hair);border:1px solid var(--hair);border-radius:8px;overflow:hidden;font-size:11.5px;width:100%}.c4>div{background:var(--surface);padding:4px 8px;text-align:left}.c4 small{display:block;font:600 9px/1 var(--mono);letter-spacing:.07em;text-transform:uppercase;color:var(--muted);margin-bottom:2px}.c4 .bad{background:color-mix(in srgb,var(--bad) 10%,var(--surface))}
@media (max-width:620px){.agp{width:150px}}
.hint{font-size:12px;color:var(--muted)}.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.grow{flex:1}
.ring{width:34px;height:34px;border-radius:50%;background:conic-gradient(var(--accent) 62%,var(--hair) 0);display:grid;place-items:center;font:600 11px var(--mono)}.ring b{width:26px;height:26px;border-radius:50%;background:var(--surface);display:grid;place-items:center;font-weight:600}
.spread{display:grid;grid-template-columns:1fr 1fr 150px;gap:0;background:light-dark(#f4efe4,#24211b);color:light-dark(#2b2418,#e4dcc8);font-family:ui-serif,Georgia,serif;flex:1;min-height:260px}.spread>div{padding:16px 18px;display:grid;gap:6px;align-content:start;font-size:12.5px;line-height:1.55}.spread .m{border-left:1px solid var(--hair);font:11.5px/1.45 var(--font);color:var(--ink-2);background:light-dark(#ece5d3,#1d1a15)}.spread .m b{color:var(--accent)}
@media (max-width:620px){.cols>.side:not(.keep){display:none}.cols>.side.keep{width:120px}.spread{grid-template-columns:1fr}.spread .m{border-left:0;border-top:1px solid var(--hair)}.pg-doc{grid-template-columns:1fr}.pg-doc aside{display:none}.bx-url .chip.hide{display:none}}
`;
if (typeof document !== 'undefined' && document.head) { const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); }

// ---------- primitives ----------
const nx = (label, cls, attr) => `<button type="button" class="btn ${cls === undefined ? 'primary' : cls}" data-flow-next ${attr || ''}>${e(label)}</button>`;
const BK = label => `<button type="button" class="btn" data-flow-back>${e(label || 'Back')}</button>`;
const c4 = (w, wh, c, u, bad) => `<div class="c4"><div><small>What</small>${w}</div><div><small>Where</small>${wh}</div><div><small>Cost</small>${c}</div><div${bad ? ' class="bad"' : ''}><small>Undo</small>${u}</div></div>`;
const GO = (n, label, cls) => `<button type="button" class="btn ${cls || ''}" data-flow-go="${n}">${e(label)}</button>`;
const ln = (n, c) => Array.from({ length: n }, (_, i) => `<div class="ln ${(c && c[i]) || (i % 3 === 2 ? 's' : i % 3 === 1 ? 'm' : '')}"></div>`).join('');
const ck = '<span class="dot g"></span>';
const ENG = { w: 'WebKit', c: 'Chromium', b: 'Built-in' };
const card = (title, body, acts, cls) => `<div class="bx-ov"><div class="bx-card ${cls || ''}" role="dialog" aria-label="${e(title)}"><h4>${title}</h4>${body ? `<div>${body}</div>` : ''}<div class="bx-acts">${acts || ''}</div></div></div>`;
const toast = (msg, act) => `<div class="bx-toast" role="status"><span>${msg}</span>${act || ''}</div>`;
const mi = (label, hint, adv, hot) => adv ? `<button type="button" class="mi" data-flow-next>${e(label)}${hint ? `<small>${e(hint)}</small>` : ''}</button>` : `<span class="mi${hot ? ' hot' : ''}">${e(label)}${hint ? `<small>${e(hint)}</small>` : ''}</span>`;
const menu = (items, st) => `<div class="bx-menu" role="menu" ${st ? `style="${st}"` : ''}>${items.map(i => mi(i[0], i[1], i[2], i[3])).join('')}</div>`;
const pop = (st, ax, body) => `<div class="bx-pop" style="${st};--ax:${ax || 24}px" role="dialog">${body}</div>`;
const prog = (p, cls) => `<div class="bx-prog ${cls || ''}" role="progressbar" aria-valuenow="${p}" aria-valuemin="0" aria-valuemax="100"><i style="width:${p}%"></i></div>`;
const bar = (o = {}) => {
  const eng = o.eng || 'w', url = o.url == null ? 'harbourline.example/ferry' : o.url;
  const host = url.split('/')[0], rest = url.slice(host.length);
  const u = o.input != null ? `<input class="u" data-k="q" aria-label="Address and search" value="${e(o.input)}" placeholder="Search or enter address" style="border:0;background:transparent;color:var(--ink);font:inherit;height:24px;padding:0;outline:0">` : o.typing != null ? `<span class="u">${e(o.typing)}<span style="border-left:1.5px solid var(--accent);margin-left:1px"></span></span>` : `<span class="u"><b>${e(host)}</b><i>${e(rest)}</i></span>`;
  return `<div class="bx-bar e-${eng}"><span class="ib ${o.back === false ? 'dim' : ''}" aria-hidden="true">‹</span><span class="ib ${o.fwd ? '' : 'dim'}" aria-hidden="true">›</span><span class="ib" aria-hidden="true">${o.loading ? '✕' : '↻'}</span>
  <div class="bx-url ${o.priv ? 'priv' : ''}"><span aria-hidden="true">${o.priv ? '◐' : o.insecure ? '!' : '◉'}</span>${u}${o.priv ? '<span class="chip acc">Private</span>' : ''}${o.zoom ? `<span class="chip">${e(o.zoom)}</span>` : ''}${o.perm ? `<span class="chip ok" title="Site permission">${e(o.perm)}</span>` : ''}${o.shield != null ? `<span class="chip ${o.shield === 'off' ? 'warn' : 'ok'}">⛨ ${e(o.shield === 'off' ? 'off' : o.shield)}</span>` : ''}<span class="chip eng ${o.engHide ? 'hide' : ''}">${ENG[eng]}</span></div>
  <span class="ib ${o.reader ? 'on' : ''}" aria-hidden="true">Aa</span><span class="ib ${o.star ? 'on' : ''}" aria-hidden="true">${o.star ? '★' : '☆'}</span><span class="ib ${o.dl ? 'on' : ''}" aria-hidden="true">⤓</span>${o.ext || ''}<span class="ib ${o.more ? 'on' : ''}" aria-hidden="true">⋯</span>
  ${o.load != null ? `<div class="bx-load" style="width:${o.load}%"></div>` : ''}${o.sug ? sug(o.sug) : ''}</div>`;
};
const sug = rows => `<div class="bx-menu" style="left:8px;right:8px;top:38px;width:auto" role="listbox">${rows.map(r => r[3] ? `<button type="button" class="mi hot" data-flow-next>${e(r[0])}<small>${e(r[1])}</small></button>` : `<span class="mi">${e(r[0])}<small>${e(r[1])}</small></span>`).join('')}</div>`;
const findbar = (q, cnt, adv) => `<div class="bx-find"><input class="bx-in" aria-label="Find in page" data-k="q" value="${e(q || '')}" placeholder="Find in page"><span class="hint">${e(cnt || '')}</span><span class="ib" aria-hidden="true">↑</span><span class="ib" aria-hidden="true">↓</span><span class="sp grow"></span>${adv || '<span class="kbd">Esc</span>'}</div>`;
const page = (kind, o = {}) => {
  const P = {
    news: () => `<article class="pg"><div class="pg-nav"><b>Harbourline</b><span>World</span><span>Local</span><span>Culture</span><span class="sp"></span><span class="pg-ad">Ad</span></div>
      <h1>The ferry that taught a harbour town to wait</h1><p class="by">Elin Marsh · 8 min read</p><div class="pg-hero"></div>
      <p>When the old crossing closed, <mark class="${o.sel ? 'sel' : ''}">the town of Saltmere had to decide whether to rebuild the ferry or let the island go quiet.</mark> Nobody expected the vote to be close.</p>
      <p>${o.hit ? '<mark class="hit cur">Ferry</mark> timetables, <mark class="hit">ferry</mark> funding and the harbour committee fill the next pages.' : 'Timetables, funding and the harbour committee fill the next pages.'}</p>${ln(4)}</article>`,
    video: () => `<article class="pg"><div class="pg-nav"><b>Tidepool TV</b><span>Browse</span><span class="sp"></span></div><div class="pg-video"><span class="play">▶</span><div class="ctl"><span>2:14</span><span class="tl"><i></i></span><span>5:40</span></div></div><h1>Building a tide clock from scrap</h1><p class="by">Tidepool Workshop · 41k views</p>${ln(3)}</article>`,
    login: () => `<article class="pg"><div class="pg-nav"><b>Northwind</b><span class="sp"></span><span>Help</span></div><div class="pg-form"><h1 style="font-family:inherit;font-size:18px">Sign in to Northwind</h1><label class="bx-lbl">Email<input class="bx-in" aria-label="Email" value="${e(o.email || '')}" placeholder="you@example.com"></label><label class="bx-lbl">Password<input class="bx-in" type="password" aria-label="Password" value="${o.fill ? 'sample-secret' : ''}" placeholder="Password"></label><div class="ln s"></div></div></article>`,
    map: () => `<article class="pg"><div class="pg-nav"><b>Mapleton Maps</b><span>Places</span><span class="sp"></span></div><div class="pg-map"><span style="position:absolute;left:46%;top:44%;font-size:20px;color:var(--bad)">●</span></div><h1 style="font-size:17px">Find pharmacies near you</h1>${ln(2)}</article>`,
    docs: () => `<article class="pg"><div class="pg-nav"><b>Fernhill Docs</b><span>Guides</span><span>API</span><span class="sp"></span></div><div class="pg-doc"><aside><b style="color:var(--ink)">Guides</b><span>Install</span><span>Config</span><span>Deploy</span></aside><div style="display:grid;gap:8px"><h1 style="font-family:inherit;font-size:19px">Deploying to Fernhill</h1>${ln(6)}<div class="fl"><span class="ficon pdf">PDF</span><div class="g"><b>Deployment checklist.pdf</b><span class="hint">2.4 MB</span></div></div></div></div></article>`,
    files: () => `<article class="pg"><div class="pg-nav"><b>Quarry Files</b><span>Reports</span><span class="sp"></span></div><h1 style="font-family:inherit;font-size:18px">Quarterly reports</h1><div class="fl"><span class="ficon pdf">PDF</span><div class="g"><b>harbour-report-q3.pdf</b><span class="hint">18.2 MB · Q3 2026</span></div><span class="chip acc">${o.dlbtn || 'Download'}</span></div><div class="fl"><span class="ficon zip">ZIP</span><div class="g"><b>raw-data.zip</b><span class="hint">62 MB</span></div></div>${ln(2)}</article>`,
    meet: () => `<article class="pg"><div class="pg-nav"><b>Huddle</b><span class="sp"></span></div><div class="pg-video" style="background:linear-gradient(135deg,#2a2f3a,#3a3446)"><span class="play" style="font-size:12px;width:auto;padding:0 14px;height:30px;border-radius:15px">Join call</span></div><h1 style="font-size:17px;font-family:inherit">Design review, 10:30</h1>${ln(2)}</article>`,
    error: () => `<article class="pg"><div class="pg-err"><span class="chip bad" style="width:fit-content">Can't reach this page</span><h1 style="font-family:inherit;font-size:19px">harbourline.example didn't respond</h1><p>The connection timed out after 30 seconds. Your network looks fine; other sites load.</p><p class="hint">PageNotes · net::ERR_TIMED_OUT</p><div class="row">${o.errNext || ''}</div></div></article>`,
    blank: () => `<article class="pg" style="place-items:center;min-height:200px;align-content:center;text-align:center"><b style="font-size:20px;letter-spacing:-.02em">New tab</b><span class="hint">Type a site or ask Mini a question</span></article>`,
    pdflink: () => `<article class="pg"><div class="pg-nav"><b>Fernhill Docs</b><span class="sp"></span></div><h1 style="font-family:inherit;font-size:18px">Annual report 2026</h1>${ln(2)}<div class="fl"><span class="ficon pdf">PDF</span><div class="g"><b>annual-report-2026.pdf</b><span class="hint">48 pages</span></div><span class="chip acc">Open</span></div></article>`
  };
  return (P[kind] || P.news)();
};
// whole browser pane
const br = (o = {}) => `<div class="bx e-${o.eng || 'w'}">${o.noBar ? '' : o.band || bar(o)}${o.tabs ? tabsrow(o.tabs[0], o.tabs[1]) : ''}${o.find || ''}<div class="cols"><div class="bx-page" style="${o.z ? 'zoom:' + o.z : ''}">${o.pageHtml || page(o.page || 'news', o)}${o.pop || ''}${o.menu || ''}${o.ov || ''}${o.toast || ''}</div>${o.side || ''}</div></div>`;
const tabsrow = (list, cur) => `<div class="tabs">${list.map((t, i) => `<span class="${i === cur ? 'on' : ''}">${t}</span>`).join('')}</div>`;
const agp = (o = {}) => `<aside class="agp" aria-label="Agent panel"><b>Agent</b>${o.chip ? `<span class="chip acc" style="white-space:normal;height:auto;padding:4px 8px">${o.chip}</span>` : ''}${o.q ? `<div class="msg me">${o.q}</div>` : ''}${o.a ? `<div class="msg">${o.a}</div>` : ''}${o.extra || ''}</aside>`;

// ---------- app bodies ----------
const appbar = (title, left, right) => `<div class="ab"><span class="ttl">${e(title)}</span>${left || ''}<span class="sp"></span>${right || ''}</div>`;
const reader = (o = {}) => {
  const mode = o.mode || 'light', pg = o.pg || 3;
  const side = o.sb ? `<div class="side" style="width:130px">${o.sb === 'outline' ? ['1 Summary', '2 Harbour traffic', '3 Finances', '4 Outlook'].map((t, i) => `<span class="it ${i === 2 ? 'on' : ''}">${t}</span>`).join('') : [1, 2, 3, 4, 5].map(n => `<span class="it ${n === pg ? 'on' : ''}"><span style="width:24px;height:32px;background:#fff;border:1px solid var(--hair-2);border-radius:2px"></span>${n}</span>`).join('')}</div>` : '';
  const body = o.reflow ? `<div class="paper ${mode}" style="max-width:420px;margin:0 auto;font-size:${o.size || 14}px;line-height:${o.lh || 1.6}"><h2>Finances</h2><p style="margin:0">Revenue grew 12% as passenger numbers recovered across every route.</p>${ln(3)}<table><tr><th>Route</th><th>2025</th><th>2026</th></tr><tr><td>Saltmere</td><td>41k</td><td>48k</td></tr></table>${ln(3)}</div>` :
    o.present ? `<div class="paper dark" style="max-width:340px;margin:0 auto;min-height:230px;place-content:center;text-align:center"><h2 style="font-size:22px">Outlook 2027</h2>${ln(3)}</div>` :
    `<div class="paper ${mode}" style="max-width:360px;margin:0 auto;width:100%;font-size:${o.size || 13}px"><h2>Annual report 2026</h2>${o.hits ? `<p style="margin:0;font-size:12px"><mark class="hit cur">harbour</mark> traffic rose while <mark class="hit">harbour</mark> dues stayed flat.</p>` : ''}${o.sel ? `<p style="margin:0;font-size:12px"><mark class="sel">Net revenue grew 12% on 2025.</mark></p>` : ''}${ln(5)}<div style="height:50px;border:1px solid #ccc;border-radius:3px;display:grid;place-items:end start;padding:4px 8px;font:10px var(--font);color:#888">Chart: crossings per month</div>${ln(3)}</div>`;
  return `<div class="bx">${appbar('Reader', `<span class="chip">annual-report-2026.pdf</span><span class="hint">${pg} / 48</span>`, `<span class="ib" aria-hidden="true">⌕</span><span class="ib ${o.ap ? 'on' : ''}" aria-hidden="true">Aa</span><span class="ib" aria-hidden="true">▤</span>${o.review ? '<span class="chip acc">Review</span>' : ''}`)}
  ${o.find || ''}<div class="cols">${side}<div class="main" style="background:${o.mode === 'dark' ? '#0f1013' : o.mode === 'sepia' ? '#e9dcbc' : 'var(--surface-2)'}">${body}${o.prog ? `<div class="bx-prog" style="max-width:360px;margin:0 auto;width:100%"><i style="width:${o.prog}%"></i></div>` : ''}</div>${o.right || ''}</div>${o.ov || ''}${o.pop || ''}${o.toast || ''}</div>`;
};
const files = o => {
  const tree = [['workspace', 0, 1], ['docs', 1], ['reports', 2], ['q3-summary.md', 2, 0, 1], ['src', 1], ['notes.txt', 1]];
  const side = `<div class="side">${tree.map(t => `<span class="it ${t[3] ? 'on' : ''}" style="padding-left:${8 + t[1] * 12}px">${t[2] ? '▾' : t[0].includes('.') ? '·' : '▸'} ${e(t[0])}</span>`).join('')}${o.bm ? '<span class="hint" style="padding:8px 8px 0">Bookmarks</span><span class="it">★ reports</span>' : ''}</div>`;
  return `<div class="bx">${appbar('Files', '<span class="chip">~/harbour</span>', '<span class="ib" aria-hidden="true">⌕</span><span class="btn" style="min-height:26px;font-size:12px;display:inline-flex;align-items:center;padding:0 10px">New checkpoint</span>')}${o.find || ''}<div class="cols">${o.empty ? '' : side}<div class="main">${o.main || ''}</div></div>${o.ov || ''}${o.toast || ''}</div>`;
};
const term = (lines, o = {}) => `<div class="bx">${o.noTabs ? '' : `<div class="tabs"><span class="on">zsh · harbour</span>${o.tabs ? '<span>deploy</span><span style="color:var(--accent)">＋</span>' : '<span style="color:var(--accent)">＋</span>'}</div>`}${o.find || ''}<div style="display:flex;flex:1;min-height:0">${o.splitL ? `<div class="term" style="border-right:2px solid #2a2c35">${o.splitL}</div>` : ''}<div class="term">${lines}</div></div>${o.ov || ''}${o.pop || ''}${o.toast || ''}</div>`;
const T = { p: '<span class="p">harbour ❯</span> ', c: '<span class="cur"></span>' };
const edit = (o = {}) => {
  const code = o.code || [['<span class="k">export function</span> nextCrossing(t: Date) {'], ['  <span class="c">// ferries leave on the half hour</span>'], ['  <span class="k">const</span> m = t.getMinutes();'], ['  <span class="k">return</span> m &lt; 30 ? 30 : 60;'], ['}']];
  const rows = code.map((r, i) => `<div class="${r[1] || ''}"><span class="n">${i + 1}</span><span>${r[0]}</span></div>`).join('');
  const tree = `<div class="side" style="width:140px">${['▾ src', '  crossing.ts', '  timetable.ts', '▸ test', 'README.md'].map((t, i) => `<span class="it ${i === 1 ? 'on' : ''}" style="white-space:pre">${e(t)}</span>`).join('')}</div>`;
  return `<div class="bx"><div class="tabs">${(o.tabs || ['crossing.ts']).map((t, i) => `<span class="${i === (o.cur || 0) ? 'on' : ''}">${e(t)}${o.dirty && i === (o.cur || 0) ? ' <span style="color:var(--wild)">●</span>' : ''}</span>`).join('')}</div><div class="cols">${o.noTree ? '' : tree}<div class="code" style="flex:1">${rows}</div>${o.right || ''}</div>${o.ov || ''}${o.pop || ''}${o.toast || ''}</div>`;
};
const VI = [['Northwind', 'sam@harbour.example', 'mk1', 'N', 'Login'], ['Saltmere Bank', 'card · •••• 4417', 'mk2', 'S', 'Card'], ['Deploy token', 'API key', 'mk3', 'D', 'API key'], ['Wi-Fi notes', 'secure note', 'mk4', 'W', 'Note']];
const vault = (o = {}) => `<div class="bx">${appbar('Vault', o.lock ? '<span class="chip warn">Locked</span>' : '<span class="chip ok">Unlocked</span>', '<span class="ib" aria-hidden="true">⌕</span>')}<div class="cols"><div class="side keep" style="width:220px;padding:0">${VI.map((v, i) => `<div class="vi ${i === (o.sel == null ? 0 : o.sel) ? 'sel' : ''}"><span class="mark ${v[2]}">${v[3]}</span><div class="g"><b>${e(v[0])}</b><span class="hint">${e(v[1])}</span></div></div>`).join('')}</div><div class="main">${o.main || ''}</div></div>${o.ov || ''}${o.toast || ''}</div>`;
const engines = (o = {}) => {
  const rows = [['b', 'Built-in', 'System WebView · 17.4', 'Included', o.cur === 'b'], ['w', 'WebKit pack', '18.2 · stable · 74 MB', o.webkit || 'Ready', o.cur === 'w'], ['c', 'Chromium pack', o.cv || '126.0 · stable · 198 MB', o.cstate || 'Not installed', o.cur === 'c']];
  return `<div class="bx">${appbar('Settings › Browser engine')}<div class="main" style="max-width:560px;width:100%;margin:0 auto">${rows.map(r => `<div class="rw ${r[4] ? 'sel' : ''} e-${r[0]}" style="border:1px solid var(--hair);border-radius:10px"><span class="dot" style="background:var(--eng)"></span><div class="g"><b>${r[1]}${r[4] ? ' <span class="chip ok">Current</span>' : ''}</b><span>${r[2]}</span></div>${o['row' + r[0]] || `<span class="chip ${/Ready|Included/.test(r[3]) ? 'ok' : ''}">${r[3]}</span>`}</div>`).join('')}${o.extra || ''}</div>${o.ov || ''}${o.toast || ''}</div>`;
};
const remote = o => o.html;

// ---------- registry ----------
const R = {};
const wrap = (out, ctx) => {
  let html = Array.isArray(out) ? out[0] : out; const label = Array.isArray(out) ? out[1] : '';
  const last = ctx.index === ctx.total - 1;
  const has = /data-flow-(next|go|open)/.test(html);
  let foot = '';
  if (last) foot = `<div class="bx-foot"><span>End of flow</span>${GO(0, 'Replay')}</div>`;
  else if (!has) foot = `<div class="bx-foot"><span>${e(ctx.step.length > 70 ? ctx.step.slice(0, 68) + '…' : ctx.step)}</span>${nx(label || 'Continue')}</div>`;
  return `<div class="bxw">${html}${foot}</div>`;
};
const F = (id, scenes) => {
  const render = ctx => {
    const sc = scenes[ctx.index];
    if (!sc) return null;
    const S = ctx.state;
    const out = wrap(sc(S, ctx), ctx);
    ctx.after(root => {
      root.querySelectorAll('input[data-k]').forEach(i => i.addEventListener('input', () => { S[i.dataset.k] = i.value; }));
      root.querySelectorAll('[data-set]').forEach(b => b.addEventListener('click', () => { const [k, v] = b.dataset.set.split('='); S[k] = v; if (!b.hasAttribute('data-flow-next')) ctx.go(ctx.index); }));
    });
    return out;
  };
  R[id] = render;
};
const PZ = '<svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4.5h2.3a1.4 1.4 0 1 1 2.6 0h2.3v2.3a1.4 1.4 0 1 1 0 2.6v2.3h-7.2z"/></svg>';
const exHole = (st, label) => `<span class="ex-hole ${st || ''}" title="${e(label || 'Extension-shaped hole')}">${PZ}${label ? e(label) : ''}</span>`;
window.BROWSE_EXT = { PZ, exHole, c4 };
const set = (k, v, label, cls, adv) => `<button type="button" class="btn ${cls || ''}" data-set="${k}=${v}" ${adv ? 'data-flow-next' : ''}>${e(label)}</button>`;

// =============== ENG: browser engines ===============
const settingsSide = cur => `<div class="bx">${appbar('Settings')}<div class="cols"><div class="side keep">${['General', 'Appearance', 'Browser engine', 'Privacy', 'Accounts'].map(t => t === 'Browser engine' ? `<button type="button" class="it on" data-flow-next>${t}</button>` : `<span class="it">${t}</span>`).join('')}</div><div class="main"><b>Settings</b><span class="hint">Pick a section on the left.</span></div></div></div>`;
F('ENG-01', [
  () => settingsSide(),
  () => [engines({}), 'Show current'],
  () => engines({ cur: 'b' })
]);
F('ENG-02', [
  () => [engines({ rowc: '<span class="chip">Get</span>' }), 'Select the Chromium row'],
  () => engines({ rowc: '', ov: card('Chromium pack', '<p>About 200 MB. This engine is <b>intended for developers</b>: it adds DevTools parity, extensions and sites that need Chromium. Most people can stay on the built-in engine.</p>', nx('Download') + BK('Not now')) }),
  () => [engines({ cv: '126.0 · stable · 198 MB', cstate: '', rowc: `<div style="width:170px" class="hint"><div class="row" style="justify-content:space-between"><span>Verifying…</span><span>71%</span></div>${prog(71)}<div class="row" style="gap:10px;margin-top:4px"><span>✓ Downloading</span><b>● Verifying</b><span>○ Unpacking</span><span>○ Ready</span></div></div>` }), 'Wait for ready'],
  () => [engines({ rowc: `<span class="chip warn">Paused at 61% · Wi-Fi lost</span><span class="btn" style="min-height:26px;font-size:12px;display:inline-flex;align-items:center;padding:0 10px">Resume</span>`, toast: toast('Download will resume from 118 MB, not from zero') }), 'Resume'],
  () => engines({ rowc: '<span class="chip">Get</span>', toast: toast('Cancelled · partial file removed, 118 MB freed', '') , extra: `<div class="rw" style="border:1px solid var(--hair);border-radius:10px"><div class="g"><b>Cancel frees the partial file</b><span>Nothing is left in the engines folder.</span></div><span class="chip ok">0 MB used</span></div>` })
]);
F('ENG-03', [
  (S) => engines({ cur: 'w', rowc: `<span class="chip eng">Pick</span>`, extra: '<p class="hint">Choose the engine new tabs use by default.</p>' }),
  (S) => engines({ cur: 'w', ov: card('Switch default engine to Chromium?', `<label class="row"><input type="checkbox" checked aria-label="Migrate cookies"> <span>Migrate cookies and sessions so you stay signed in</span></label>`, nx('Switch') + BK('Cancel')) }),
  () => engines({ cur: 'w', ov: card('Switching to Chromium', `<div class="kv"><dt>1</dt><dd>${ck} Chromium started and checked</dd><dt>2</dt><dd>Moving cookies…</dd><dt>3</dt><dd class="hint">Save setting</dd></div>${prog(38, 'e-c')}<p class="hint">The new engine starts first, so a failure changes nothing.</p>`, '') }),
  () => engines({ cur: 'w', ov: card('Cookies moved', `<div class="kv"><dt>Moved</dt><dd><b>412</b> cookies for 38 sites</dd><dt>Skipped</dt><dd><b>9</b> · expired or from private tabs</dd></div>`, nx('Save setting')) }),
  () => [engines({ cur: 'c', webkit: 'Ready', toast: toast('Default engine saved') }), 'Done'],
  () => br({ eng: 'w', tabs: [['Harbourline <span class="chip eng e-w">WebKit</span>', 'Tidepool <span class="chip eng e-w">WebKit</span>', 'New tab <span class="chip eng e-c">Chromium</span>'], 2], toast: toast('Default engine is now Chromium. Open tabs keep their engine.'), page: 'blank' })
]);
F('ENG-04', [
  () => engines({ cur: 'w', rowc: '<span class="btn" style="min-height:26px;font-size:12px;display:inline-flex;align-items:center;padding:0 10px">Switch</span>', extra: '<p class="hint">Chromium pack is installed but the last check failed.</p>' }),
  () => engines({ cur: 'w', ov: card('Mini did not switch', `<p>Chromium could not start: <b>the pack is built for Intel and this Mac is Apple silicon.</b></p><div class="term" style="min-height:0;padding:8px;font-size:11px;border-radius:8px">exec: Bad CPU type in executable\n<span class="r">exit 86</span> · helper log, last 2 lines</div>`, nx('OK')) }),
  () => [engines({ cur: 'w', extra: `<div class="rw" style="border:1px solid var(--hair);border-radius:10px"><span class="chip ok">Unchanged</span><div class="g"><b>Still on WebKit pack</b><span>Nothing was migrated and open tabs kept their engine.</span></div></div>` }), 'Continue'],
  () => engines({ cur: 'w', ov: card('Try again?', '<p>Mini will run the engine check once more before switching.</p>', GO(1, 'Try again', 'primary') + BK('Not now')) })
]);
F('ENG-05', [
  () => br({ eng: 'w', menu: menu([['Reload', '⌘R'], ['Duplicate tab'], ['Engine', 'WebKit ›', 0, 1], ['Move to window'], ['Close tab', '⌘W']], 'top:40px;right:70px') }),
  () => br({ eng: 'w', menu: menu([['Engine · WebKit', '✓'], ['Open in Chromium', 'cookies sync', 1, 1], ['Always open this site in Chromium']], 'top:40px;right:70px') }),
  () => br({ eng: 'w', ov: card('Syncing cookies', `<div class="kv"><dt>Site</dt><dd>harbourline.example</dd><dt>Copied</dt><dd><b>23</b> cookies, 4 storage entries</dd></div>${prog(100, 'e-c')}`, nx('Open tab')) }),
  () => [br({ eng: 'c', load: 60, back: false }), 'Wait for load'],
  () => br({ eng: 'c', pop: pop('top:6px;right:10px', 150, '<h4>Chromium</h4><p>This tab runs on Chromium 126. Other tabs stay on WebKit.</p>') })
]);
F('ENG-06', [
  () => engines({ cur: 'w', extra: `<label class="rw" style="border:1px solid var(--hair);border-radius:10px"><input type="checkbox" checked aria-label="Ask before opening in another engine"><div class="g"><b>Ask before opening a tab in another engine</b><span>On</span></div></label>` }),
  () => [br({ eng: 'w', page: 'meet', ov: card('This site works best in Chromium', '<p><b>huddle.example</b> uses features WebKit lacks. Open this tab in Chromium?</p>', '<span class="hint">Choose how to answer next.</span>') }), 'See the choices'],
  (S) => br({ eng: S.pick === 'once' || S.pick === 'always' ? 'c' : 'w', page: 'meet', ov: card('Open in Chromium?', S.pick ? `<p class="chip ${S.pick === 'no' ? 'warn' : 'ok'}">${S.pick === 'once' ? 'Opening once' : S.pick === 'always' ? 'Rule saved: always for huddle.example. Undo for 30 days.' : 'Staying in WebKit'}</p>` : c4('Open huddle.example in Chromium', 'This tab, right now', 'About 200 MB engine, already installed. Cookies sync.', 'Undo for 30 days: remove the rule in Site settings'), set('pick', 'once', 'Allow once') + set('pick', 'always', 'Always for huddle.example', 'primary') + set('pick', 'no', 'Don’t allow')) })
]);
F('ENG-07', [
  () => br({ eng: 'w', pop: pop('top:4px;left:60px', 40, '<h4>harbourline.example</h4><p>Connection secure · 3 trackers blocked</p><span class="mi hot">Site settings ›</span>') }),
  () => br({ eng: 'w', pop: pop('top:4px;left:60px', 40, `<h4>harbourline.example</h4>${mi('Engine · WebKit', '✓')}${mi('Always open this site in Chromium', '', 1)}${mi('Camera, microphone, location…')}`) }),
  () => br({ eng: 'c', toast: toast('Rule saved: harbourline.example → Chromium'), ov: '' }),
  () => br({ eng: 'c', page: 'news', tabs: [['Harbourline <span class="chip eng e-c">Chromium</span>', 'New tab'], 1], find: '', pop: pop('top:4px;left:60px', 40, '<h4>New tab from a link</h4><p>harbourline.example opened in Chromium because of your site rule.</p>') }),
  () => [engines({ cur: 'w', extra: `<div class="rw" style="border:1px solid var(--hair);border-radius:10px"><div class="g"><b>Engine per site</b><span>harbourline.example → Chromium</span></div>${nx('Remove', '', '')}</div>` }), 'Remove rule']
]);
F('ENG-08', [
  () => engines({ cur: 'c', cstate: 'Updated 23 days ago', rowc: '<span class="chip warn">Update soon</span>' }),
  () => [engines({ cur: 'c', rowc: '<span class="chip warn">23 days old</span>', extra: `<div class="rw" style="border:1px solid var(--hair);border-radius:10px"><span class="chip warn">!</span><div class="g"><b>Chromium pack is 23 days old</b><span>Older than 21 days: update recommended. At 42 days Mini refuses to start it.</span></div></div>` }), 'Jump to day 44'],
  () => br({ eng: 'c', ov: card('Mini will not start this engine', '<p>The Chromium pack is <b>44 days old</b> and no longer receives security updates here. Tabs on it were moved to WebKit.</p>', nx('Choose')) }),
  () => engines({ cur: 'w', rowc: '<span class="chip bad">Refused · 44 days</span>', ov: card('Update or switch back', '<p>Updating takes about one minute on this connection.</p>', nx('Update Chromium') + GO(0, 'Switch back to WebKit')) })
]);
F('ENG-09', [
  () => engines({ cur: 'w', rowc: '<span class="chip bad">Check failed</span>' }),
  () => br({ eng: 'w', ov: card('Chromium cannot start', `<ul style="margin:0;padding-left:18px;color:var(--ink-2)"><li>Wrong CPU: pack is for Intel</li><li>Blocked by quarantine: open once from Finder</li><li class="hot"><b>Profile in use</b> by another Mini window</li></ul>`, nx('Close the other window')) }),
  () => [br({ eng: 'w', ov: card('Profile is free now', '<p>The other window closed. Check the engine again?</p>', nx('Try again')) }), 'Try again'],
  () => br({ eng: 'w', ov: card('Checking Chromium', `<div class="kv"><dt>${ck}</dt><dd>CPU matches</dd><dt>${ck}</dt><dd>Not quarantined</dd><dt>…</dt><dd>Starting helper</dd></div>${prog(66, 'e-c')}`, '') }),
  () => br({ eng: 'c', toast: toast('Chromium is ready'), ov: '', pop: '' })
]);
F('ENG-11', [
  () => [engines({ cur: 'w', rowc: '<span class="chip">Chromium row</span>', cstate: 'Ready · 198 MB' }), 'Open row'],
  () => engines({ cur: 'w', cstate: 'Ready', rowc: `<span class="chip ok">198 MB</span>${nx('Free download', '')}` }),
  () => engines({ cur: 'w', toast: toast('Freed 198 MB. Pack stays installed.'), extra: `<div class="rw" style="border:1px solid var(--hair);border-radius:10px"><div class="g"><b>What happens next</b><span>The helper stops after 5 minutes idle. Uninstalling the pack stops it right away.</span></div></div>` })
]);
F('ENG-12', [
  () => br({ eng: 'w', menu: menu([['Back'], ['Reload'], ['Save page as…'], ['Inspect Element', '⌥⌘I', 1, 1]], 'top:120px;left:200px;right:auto') }),
  () => [br({ eng: 'w', menu: menu([['Reload'], ['Inspect Element', '⌥⌘I', 1, 1]], 'top:120px;left:200px;right:auto') }), 'Choose Inspect Element'],
  () => br({ eng: 'w', ov: card('Developer mode is off', '<p>Inspect Element needs developer mode. It adds the inspector for every engine and the console for the agent.</p>', nx('Turn on') + BK('Not now')) }),
  () => br({ eng: 'w', ov: card('Developer mode', `<label class="row"><input type="checkbox" checked aria-label="Developer mode"> <b>Developer mode is on</b></label>`, nx('Open inspector')) }),
  () => br({ eng: 'w', side: `<aside class="agp" style="width:46%"><b>Inspector · Elements</b><div class="term" style="min-height:120px;border-radius:8px;font-size:11px">&lt;<span class="b">article</span> class="pg"&gt;\n  &lt;<span class="b">h1</span>&gt;The ferry that…\n  &lt;<span class="b">p</span> class="by"&gt;</div><span class="hint">Same inspector in WebKit and Chromium.</span></aside>` })
]);
// =============== BRW: browsing ===============
const SUGS = q => [[q || 'harbourline', 'Search · DuckDuckGo', 0, 0], ['Harbourline Times', 'harbourline.example · open tab', 0, 0], ['Ferry timetable', 'bookmark · Travel', 0, 0], ['harbourline.example/ferry', 'history · 3 visits', 0, 1]];
F('BRW-01', [
  () => br({ input: '', bar: 1, pop: '' }),
  (S) => br({ input: S.q == null ? 'harbourline' : S.q, sug: [['harbourline', 'Search', 0, 0]] }),
  (S) => br({ input: S.q == null ? 'harbourline' : S.q, sug: SUGS(S.q == null ? 'harbourline' : S.q).map((r, i) => i === 3 ? r : [r[0], r[1]]) .map(r => [r[0], r[1], 0, 0]) }),
  (S) => br({ input: 'harbourline.example/ferry', sug: SUGS('harbourline').map((r, i) => [r[0], r[1], 0, i === 3]) }),
  () => br({ load: 72, loading: true })
]);
F('BRW-02', [
  () => br({ input: 'why do ferries run on the half hour?', page: 'blank' }),
  () => br({ input: 'why do ferries run on the half hour?', page: 'blank', sug: [['Ask Mini: why do ferries run on the half hour?', '↩ answer · ⌥↩ in background', 0, 1], ['why do ferries run on the half hour', 'Search · DuckDuckGo', 0, 0]] }),
  () => [br({ input: 'why do ferries run on the half hour?', page: 'blank', toast: toast('Asking Mini…') }), 'Press Enter'],
  () => br({ page: 'blank', url: 'New tab', side: agp({ q: 'why do ferries run on the half hour?', a: 'Most small-harbour ferries leave on fixed half-hour slots so tides, crew shifts and bus connections line up. <span class="hint">Streaming…</span>', extra: '<span class="hint"><span class="kbd">⌥↩</span> would have run this in the background.</span>' }) })
]);
F('BRW-03', [
  () => [br({ fwd: true }), 'Press ⌘R'],
  () => [br({ load: 78, loading: true }), 'Finish loading'],
  () => br({ page: 'error', url: 'harbourline.example/ferry', errNext: '<span class="btn primary" style="display:inline-flex;align-items:center;min-height:30px;padding:0 12px">Reload</span><span class="btn" style="display:inline-flex;align-items:center;min-height:30px;padding:0 12px">Ask Mini why</span>' })
]);
const tband = (o = {}) => `<div class="tb"><div class="l"><span class="ib">‹</span><span class="ib dim">›</span><span class="ib">↻</span>${o.narrow ? '' : '<span class="chip" style="height:26px;padding:0 12px;font-size:12px">◉ harbourline.example</span>'}</div><span class="isl" ${o.hot ? 'style="outline:2px solid var(--accent);outline-offset:3px"' : ''}>Mini · Voice</span><div class="r">${o.narrow ? '<span class="ib">⋯</span>' : '<span class="chip">⛨ 3</span><span class="ib">Aa</span><span class="ib">☆</span><span class="ib">⤓</span><span class="ib">⋯</span>'}<span class="chip acc">Agent</span></div></div>`;
F('BRW-04', [
  () => br({ band: `<div class="tb"><div class="l"><b>Browser</b></div><span class="isl">Mini · Voice</span><div class="r"><span class="chip">Controls</span><span class="chip acc">Agent</span></div></div>` }),
  () => br({ band: tband() }),
  () => [br({ band: tband({ narrow: true }), toast: toast('Under 1000 px the page actions fold into ⋯') }), 'Widen again'],
  () => br({ band: tband({ hot: true }), pop: pop('top:6px;left:50%;margin-left:-130px', 130, '<h4>Island stays centred</h4><p>The URL pill is capped so it never pushes Mini · Voice off the window centre.</p>') })
]);
F('BRW-05', [
  () => [br({}), 'Press ⌘F'],
  () => br({ find: findbar('', '') }),
  (S) => br({ find: findbar(S.q == null ? 'ferry' : S.q, ''), hit: true }),
  () => br({ find: findbar('ferry', '1 of 4'), hit: true }),
  () => br({ find: findbar('ferry', '2 of 4', nx('Next ↓', '')), hit: true }),
  () => br({})
]);
F('BRW-06', [
  () => [br({ zoom: null }), 'Press ⌘+'],
  () => br({ z: 1.25, zoom: '125%' }),
  () => br({ z: 1.25, zoom: '125%', toast: toast('Zoom 125% remembered for harbourline.example') }),
  () => br({ z: 1.25, zoom: '125%', pop: pop('top:4px;right:140px', 120, '<h4>Zoom 125%</h4><p>Click to reset. Saved for this site only.</p>') }),
  () => br({ zoom: null, toast: toast('Zoom reset to 100% · ⌘0') })
]);
const spread = o => `<div class="spread"><div><h1 style="font-size:19px;margin:0 0 4px;font-family:inherit;font-weight:700">The ferry that taught a harbour town to wait</h1><span style="font-style:italic;font-size:11px">Elin Marsh</span><p style="margin:0;font-size:${o && o.size || 12.5}px">When the old crossing closed, the town of Saltmere had to decide whether to rebuild the ferry or let the island go quiet. Nobody expected the vote to be close.</p>${ln(5)}</div><div>${ln(4)}<p style="margin:0">The committee met every Thursday, <mark class="sel">usually past midnight.</mark></p>${ln(5)}</div><div class="m"><b>Summary</b><span>A small town voted 61 to 58 to rebuild its ferry.</span><b>Note</b><span>Cost estimate on p.3 is unaudited.</span></div></div>`;
F('BRW-07', [
  () => [br({ reader: false }), 'Press Reader'],
  () => br({ reader: true, pageHtml: spread() }),
  () => br({ reader: true, pageHtml: spread({ size: 14 }), pop: pop('top:4px;right:56px', 150, `<h4>Text</h4><div class="seg"><button class="on">Serif</button><button>Sans</button></div><label class="bx-lbl">Size<input type="range" aria-label="Text size" value="70" style="width:100%"></label><div class="row"><span class="chip">Paper</span><span class="chip">Sepia</span><span class="chip">Night</span></div>`) }),
  () => br({ reader: false, toast: toast('Reader closed · original page') })
]);
F('BRW-08', [
  () => br({ more: true, menu: menu([['Find in page', '⌘F'], ['Page layout…'], ['Print…', '⌘P'], ['Share page…'], ['Live walkthrough…']]) }),
  () => br({ more: true, menu: menu([['Find in page', '⌘F'], ['Print…', '⌘P', 1, 1], ['Export as PDF', '', 1]]) }),
  () => br({ ov: card('Print', `<div class="kv"><dt>Printer</dt><dd>Save as PDF</dd><dt>Pages</dt><dd>All (5)</dd><dt>Layout</dt><dd>Portrait · fit width</dd></div>`, nx('Save…', 'primary') + BK('Cancel')) }),
  () => br({ toast: toast('Saved “The ferry that taught a harbour town to wait.pdf” to Downloads') })
]);
F('BRW-09', [
  () => br({ more: true, menu: menu([['Print…'], ['Share page…', '', 1, 1], ['Live walkthrough…']]) }),
  () => [br({ more: true, menu: menu([['Print…'], ['Share page…', '', 1, 1]]) }), 'Share page…'],
  () => br({ ov: card('Share page to…', `<div style="display:grid;gap:4px">${['Save to Notes', 'Ask the Agent about it', 'Add as a task'].map((t, i) => `<span class="rw" style="border:1px solid var(--hair);border-radius:8px"><span class="mark mk${i + 1}">${t[0]}</span><b>${t}</b></span>`).join('')}</div>`, nx('Choose')) }),
  () => br({ ov: card('Share page to…', `<div style="display:grid;gap:4px"><button class="rw sel" style="border:1px solid var(--accent);border-radius:8px" data-flow-next><span class="mark mk1">S</span><b>Save to Notes</b></button><span class="rw" style="border:1px solid var(--hair);border-radius:8px"><span class="mark mk2">A</span>Ask the Agent about it</span></div>`, '') }),
  () => `<div class="bx">${appbar('Notes', '<span class="chip ok">Saved from Browser</span>')}<div class="main"><div class="card" style="padding:12px"><b>The ferry that taught a harbour town to wait</b><p class="hint" style="margin:2px 0 8px">harbourline.example/ferry</p><p style="margin:0;color:var(--ink-2);font-size:12.5px">“When the old crossing closed, the town of Saltmere had to decide…”</p></div></div></div>`
]);
F('BRW-10', [
  () => [br({ page: 'video', url: 'tidepool.example/watch' }), 'Hover the video'],
  () => br({ page: 'video', url: 'tidepool.example/watch', pop: pop('top:6px;right:50px', 170, '<h4>Picture in picture</h4><p>Press <span class="kbd">⌃⌘P</span> or this button.</p>' + nx('Float video', 'primary')) }),
  () => br({ page: 'video', url: 'tidepool.example/watch', pageHtml: `<article class="pg"><h1>Building a tide clock from scrap</h1>${ln(5)}<div class="pg-video" style="position:absolute;right:12px;bottom:12px;width:170px;aspect-ratio:16/9;box-shadow:0 14px 40px rgba(0,0,0,.5);outline:2px solid var(--accent)"><span class="play" style="width:30px;height:30px;font-size:12px">▶</span></div></article>`, toast: toast('Playing in a floating window · stays on top') }),
  () => br({ page: 'video', url: 'tidepool.example/watch', toast: toast('Back in the tab, still playing at 2:14') })
]);
F('BRW-11', [
  () => br({ menu: menu([['New tab', '⌘T'], ['New window', '⌘N'], ['New private tab', '⇧⌘N', 1, 1]], 'top:-6px;left:10px;right:auto') }),
  () => [br({ menu: menu([['New tab', '⌘T'], ['New private tab', '⇧⌘N', 1, 1]], 'top:-6px;left:10px;right:auto') }), 'New private tab'],
  () => br({ page: 'blank', priv: true, url: 'New private tab', tabs: [['Harbourline', '<span class="chip acc">Private</span> New tab'], 1], eng: 'b', pop: pop('top:6px;left:10px', 30, '<h4>Private · Personal identity</h4><p>No history, no saved logins. The agent cannot see this tab.</p>') }),
  () => br({ priv: true, eng: 'b', url: 'harbourline.example/ferry', tabs: [['Harbourline', '<span class="chip acc">Private</span> Ferry'], 1] }),
  () => br({ priv: true, eng: 'b', ov: card('Close private tab?', '<p>Cookies, site data and form entries from this tab are erased. It was never added to history.</p>', nx('Close and erase') + BK('Keep')) })
]);
F('BRW-12', [
  () => br({ page: 'meet', url: 'huddle.example/review' }),
  () => br({ page: 'meet', url: 'huddle.example/review', pop: pop('top:160px;left:50%;margin-left:-130px', 120, '<h4>huddle.example wants to use your camera</h4><p>The page is paused until you answer.</p>') }),
  (S) => br({ page: 'meet', url: 'huddle.example/review', pop: pop('top:160px;left:50%;margin-left:-160px;width:320px', 130, `<h4>Camera for huddle.example</h4><p>Asked by the <b>Join call</b> button on this page.</p>${c4('Camera for huddle.example', 'This tab, from Join call', 'Shows live video to everyone in the call', 'Undo for 30 days: the mark in the address')}<div class="row">${set('perm', 'once', 'Allow once', '', 1)}${set('perm', 'always', 'Always for huddle.example', 'primary', 1)}${set('perm', 'deny', 'Don’t allow', '', 1)}</div>`) }),
  (S) => br({ page: 'meet', url: 'huddle.example/review', perm: S.perm === 'deny' ? 'Camera blocked' : 'Camera · ' + (S.perm === 'once' ? 'once' : 'always'), pop: pop('top:160px;left:50%;margin-left:-110px', 100, `<h4>Remembered</h4><p>${S.perm === 'deny' ? 'Not allowed' : 'Allowed'} for huddle.example in this profile. A small mark stays next to the address. Undo for 30 days.</p>`) }),
  () => br({ page: 'meet', url: 'huddle.example/review', perm: 'Camera · always', pop: pop('top:4px;left:60px', 40, `<h4>huddle.example</h4>${mi('Camera', 'Always allowed')}${mi('Microphone', 'Ask')}<span class="chip warn" style="width:fit-content">Reset camera permission</span>`) })
]);
F('BRW-13', [
  () => [br({ url: 'staging.harbour.example/admin', load: 30, loading: true, page: 'blank' }), 'Show the prompt'],
  () => br({ url: 'staging.harbour.example/admin', page: 'blank', ov: card('Sign in to staging.harbour.example', `<label class="bx-lbl">User name<input class="bx-in" aria-label="User name" value="reviewer"></label><label class="bx-lbl">Password<input class="bx-in" type="password" aria-label="Password" value="sample"></label><p class="hint">Kept in memory only until the request is sent.</p>`, nx('Sign in') + BK('Cancel')) }),
  () => br({ url: 'staging.harbour.example/admin', toast: toast('Signed in · credentials discarded'), page: 'docs' })
]);
F('BRW-14', [
  () => [br({ page: 'docs', pageHtml: `<article class="pg"><h1 style="font-family:inherit">Cart</h1><div class="fl"><div class="g"><b>Tide clock kit × 1</b></div><span class="chip bad">Remove</span></div><div class="fl"><div class="g"><b>Attach a photo</b></div><span class="chip">Choose file</span></div></article>` }), 'Click Remove'],
  () => br({ page: 'docs', ov: card('harbourline.example says', '<p>Remove this item from your cart?</p>', nx('OK') + BK('Cancel')) }),
  () => br({ page: 'docs', ov: card('Choose a file', `<p>harbourline.example asked for a photo (images only).</p><div class="fl"><span class="ficon">PNG</span><div class="g"><b>tide-clock.png</b><span class="hint">1.2 MB</span></div></div>`, nx('Choose') + BK('Cancel')) }),
  () => br({ page: 'docs', toast: toast('Page resumed · 1 item removed, photo attached') })
]);
F('BRW-15', [
  () => [br({ page: 'files', url: 'quarry.example/reports', dlbtn: 'Download' }), 'Click Download'],
  () => br({ page: 'files', url: 'quarry.example/reports', dl: true, pop: pop('top:4px;right:20px', 190, `<h4>Downloads</h4><div class="fl"><span class="ficon pdf">PDF</span><div class="g"><b>harbour-report-q3.pdf</b>${prog(46)}<span class="hint">8.4 of 18.2 MB</span></div></div>`) }),
  () => br({ page: 'files', url: 'quarry.example/reports', dl: true, pop: pop('top:4px;right:20px', 190, `<h4>Downloads</h4><div class="fl"><span class="ficon pdf">PDF</span><div class="g"><b>harbour-report-q3.pdf</b><span class="hint">18.2 MB · done</span></div></div><div class="row">${nx('Open', 'primary')}<span class="btn">Show in folder</span><span class="btn">Cancel</span></div>`) }),
  () => br({ page: 'files', url: 'quarry.example/reports', dl: true, pop: pop('top:4px;right:20px', 190, `<h4>Downloads</h4><div class="fl" style="border-color:var(--bad)"><span class="ficon zip">ZIP</span><div class="g"><b>raw-data.zip</b><span class="hint" style="color:var(--bad)">Blocked by your organisation: archives from unmanaged sites.</span></div></div>`) })
]);
F('BRW-16', [
  () => [br({}), 'Press ⌘D'],
  () => br({ pop: pop('top:4px;right:30px', 190, `<h4>Add bookmark</h4><label class="bx-lbl">Name<input class="bx-in" data-k="bm" value="The ferry that taught a harbour town to wait" aria-label="Bookmark name"></label><label class="bx-lbl">Folder<span class="bx-in" style="display:flex;align-items:center">Reading list ▾</span></label>`) + '' }),
  (S) => br({ star: true, toast: toast('Bookmarked “' + e((S.bm || 'The ferry that taught a harbour town to wait').slice(0, 28)) + '…” in Reading list') }),
  () => br({ input: 'ferr', star: true, sug: [['The ferry that taught a harbour town to wait', '★ bookmark · Reading list', 0, 0], ['Ferry timetable', '★ bookmark · Travel', 0, 0]].map(r => [r[0], r[1], 0, 0]) }),
]);
F('BRW-17', [
  () => [br({ pageHtml: `<article class="pg"><h1 style="font-family:inherit">Bookmarks</h1><span class="hint">mini://bookmarks</span></article>`, url: 'mini://bookmarks' }), 'Open bookmarks'],
  () => br({ url: 'mini://bookmarks', pageHtml: `<div class="cols" style="height:100%"><div class="side"><span class="it on">All</span><span class="it">Reading list</span><span class="it">Travel</span><span class="it">Work</span></div><div class="main"><input class="bx-in" aria-label="Search bookmarks" placeholder="Search bookmarks" value="ferry">${['The ferry that taught a harbour town to wait', 'Ferry timetable'].map(t => `<span class="rw"><span class="dot b"></span><div class="g"><b>${t}</b><span>harbourline.example</span></div></span>`).join('')}</div></div>` }),
  () => br({ url: 'mini://bookmarks', pageHtml: `<div class="main"><span class="rw sel"><span class="dot b"></span><div class="g"><b>Ferry timetable</b><span>Travel</span></div>${nx('Rename…', '')}<span class="chip">Move</span><span class="chip">Copy address</span><span class="chip bad">Delete</span></span></div>`, toast: toast('Removed “Ferry timetable”', nx('Undo')) }),
  () => br({ url: 'mini://bookmarks', ov: card('Import bookmarks', `<div class="fl"><span class="ficon">HTML</span><div class="g"><b>bookmarks-export.html</b><span class="hint">Netscape format · 214 items in 9 folders</span></div></div>`, nx('Import') + BK('Cancel')) }),
  () => br({ input: 'tide', sug: [['Tide tables, Saltmere', '★ imported · Travel', 0, 0], ['Tide clock build log', '★ imported · Projects', 0, 0]], toast: toast('Imported 214 bookmarks · they show in suggestions now') })
]);
F('BRW-18', [
  () => [br({ url: 'mini://history', pageHtml: '<article class="pg"><h1 style="font-family:inherit">History</h1></article>' }), 'Open history ⌘Y'],
  () => br({ url: 'mini://history', pageHtml: `<div class="main"><b>Today</b>${[['Harbourline Times', 'you · 10:14'], ['Ferry timetable', 'agent · 10:02'], ['Tidepool TV', 'you · 09:40']].map(r => `<span class="rw"><span class="dot ${r[1].startsWith('agent') ? 'b' : ''}"></span><div class="g"><b>${r[0]}</b><span>${r[1]}${r[1].startsWith('agent') ? ' · visited by the agent' : ''}</span></div></span>`).join('')}<b>Yesterday</b><span class="rw"><div class="g"><b>Fernhill Docs</b><span>you · 17:22</span></div></span></div>` }),
  () => br({ url: 'mini://history', pageHtml: `<div class="main"><input class="bx-in" aria-label="Search history" value="ferry"><span class="rw"><span class="dot b"></span><div class="g"><b>Ferry timetable</b><span>agent · 10:02</span></div></span><span class="rw"><div class="g"><b>Harbourline Times</b><span>you · 10:14</span></div></span></div>` }),
  () => br({ url: 'mini://history', ov: card('Delete history', `<div class="seg" style="display:flex"><button class="on">This entry</button><button>Last hour</button><button>Today</button></div><p>Removes 1 entry. Agent visits are removed too.</p>`, nx('Delete') + BK('Cancel')) })
]);
F('BRW-19', [
  () => [br({ url: 'mini://extensions', ext: exHole(), pageHtml: `<div class="main"><b>Extensions</b><div class="ex-card"><p class="ex-one">Mini doesn’t run browser extensions yet.</p><p>Paste or open a store link and Mini says, in one sentence, what that extension does, then offers the built-in or a recipe that does the job. The dashed piece in the toolbar is the hole an extension would fill.</p></div><span class="hint">Coming later: extensions as guests, under the same card as everything else.</span></div>` }), 'Paste a store link'],
  () => br({ url: 'chromewebstore.google.com/detail/link-saver', ext: exHole(), pageHtml: `<div class="main"><div class="ex-card"><h5>Link Saver · from the Chrome Web Store</h5><p class="ex-one">Link Saver saves the page you are on to a reading list, with tags.</p><div class="ex-alt"><b>Mini already does this: Reading list</b><span>Press ⌘D, pick Reading list, add tags. Built in, on this Mac.</span></div><div class="bx-acts">${nx('Compare')}</div></div></div>` }),
  () => br({ url: 'chromewebstore.google.com/detail/link-saver', ext: exHole(), pageHtml: `<div class="main"><div class="ex-cmp"><div class="ex-card"><h5>Link Saver would need</h5><ul><li>Read and change data on every site</li><li>See your tabs and their titles</li><li>Updates from its developer, any time</li></ul></div><div class="ex-card"><h5>Reading list needs</h5><ul><li>Nothing new: it is part of Mini</li><li>Stays on this Mac</li><li>Same undo as bookmarks: 30 days</li></ul></div></div><div class="bx-acts">${nx('Use the built-in')}${BK('Back')}</div></div>` }),
  () => br({ url: 'chromewebstore.google.com/detail/link-saver', ext: exHole('fill', 'Reading list'), pageHtml: `<div class="main"><div class="ex-card"><h5>Nothing to grant</h5><p>A built-in needs no permission: it already lives inside Mini’s rules. Reading list is on, and the hole in the toolbar is filled with its button.</p></div></div>`, toast: toast('Reading list is in the toolbar · ⌘D saves this page') }),
  () => br({ ext: exHole('fill', 'Reading list'), pop: pop('top:4px;right:40px', 200, `<h4>Save to Reading list</h4><p>Where the extension’s button would have been. Tags: ferry, history.</p><div class="row">${nx('Save', 'primary')}</div>`) }),
  (S) => br({ url: 'mini://extensions', ext: exHole(S.g === 'ok' ? 'guest' : '', S.g === 'ok' ? 'Link Saver · guest' : ''), pageHtml: `<div class="main"><span class="chip" style="width:fit-content;color:var(--guest)">Later: v2 shape</span><div class="ex-card guest"><h5><span class="ex-gl">Link Saver</span> wants to come in as a guest</h5>${c4('Run Link Saver 1.4 in this profile', 'harbourline.example only; never private windows or Vault', 'It can read and change those pages', 'Remove it any time; pages it changed stay changed')}<div class="ex-touch"><b style="font-size:12px">What it can touch</b><label><input type="checkbox" checked aria-label="harbourline.example"> harbourline.example</label><label><input type="checkbox" aria-label="All sites"> All sites</label><label><input type="checkbox" aria-label="For agents: let the agent press its button"> For agents: let the agent press its button</label></div><span class="hint">Ends in 30 days, like every grant on the Earned leash; renewing is a new card.</span><div class="row">${S.g ? `<span class="chip ${S.g === 'ok' ? 'acc' : ''}">${S.g === 'ok' ? 'Allowed once · ends in 30 days' : 'Not allowed'}</span>` : set('g', 'ok', 'Allow once', 'primary') + set('g', 'no', 'Don’t allow')}</div></div></div>` })
]);
F('BRW-20', [
  () => [br({ shield: 7 }), 'Press the shield'],
  () => br({ shield: 7, pop: pop('top:40px;right:150px', 180, `<h4>7 blocked on this page</h4><div class="kv"><dt>Trackers</dt><dd>5 · adtrace, pixelhub…</dd><dt>Ads</dt><dd>2</dd><dt>Saved</dt><dd>340 kB · 0.4 s</dd></div>`) }),
  () => br({ shield: 'off', pop: pop('top:40px;right:150px', 180, `<h4>Content blocking</h4><label class="row"><input type="checkbox" aria-label="Block on this site"> <span>On for harbourline.example</span></label><span class="hint">Turned off for this site only.</span>`) }),
  () => br({ shield: 'off', load: 55, loading: true, toast: toast('Reloading without blocking · 0 blocked') })
]);
F('BRW-21', [
  () => [br({ sel: true }), 'Select the sentence'],
  () => [br({ sel: true, toast: toast('Right-click on the selection') }), 'Right-click'],
  () => br({ sel: true, menu: menu([['Copy', '⌘C'], ['Ask Mini', '', 1, 1], ['Summarize'], ['Translate'], ['Explain'], ['Look up']], 'top:150px;left:120px;right:auto') }),
  () => br({ sel: true, side: agp({ chip: '“the town of Saltmere had to decide…”', q: 'Explain this', a: 'Saltmere had to choose between paying for a new ferry or accepting that the island would lose its link. <span class="hint">Source: this page</span>' }) })
]);
F('BRW-22', [
  () => [br({ more: true, menu: menu([['Select text'], ['Lasso a region', '⇧⌘L', 1, 1], ['Screenshot page']]) }), 'Choose Lasso'],
  () => br({ pop: `<div style="position:absolute;left:12%;top:38%;width:62%;height:34%;border:2px dashed var(--accent);background:var(--accent-wash);border-radius:6px"></div><span class="chip acc" style="position:absolute;left:12%;top:30%">Drag to lasso · Esc cancels</span>` }),
  () => br({ pop: `<div style="position:absolute;left:12%;top:38%;width:62%;height:34%;border:2px solid var(--accent);border-radius:6px"></div>` + pop('top:76%;left:12%', 30, `<h4>Region selected</h4><div class="row">${nx('Ask about it', 'primary')}<span class="btn">Copy text (OCR)</span><span class="btn">Copy image</span></div>`) }),
  () => br({ side: agp({ chip: 'Region · image 62×34%', q: 'What does this chart show?', a: 'Crossings per month rose from 410 in Jan to 560 in Jun. <span class="hint">Read from the image, OCR confidence 97%.</span>' }) })
]);
F('BRW-23', [
  () => br({ more: true, menu: menu([['Find in page'], ['Page layout…', '', 1, 1], ['Print…']]) }),
  () => [br({ more: true, menu: menu([['Page layout…', '', 1, 1], ['Print…']]) }), 'Page layout'],
  () => br({ pageHtml: `<div class="tb" style="grid-template-columns:1fr auto"><b>Editing layout for harbourline.example</b><span class="chip acc">Edit mode</span></div>` + page('news').replace('class="pg-hero"', 'class="pg-hero" style="outline:2px dashed var(--accent)"').replace('class="pg-ad"', 'class="pg-ad" style="outline:2px dashed var(--accent)"') }),
  () => br({ pageHtml: `<div class="tb" style="grid-template-columns:1fr auto"><b>2 changes</b><span class="chip ok">Ad hidden · Hero moved</span></div><article class="pg"><h1>The ferry that taught a harbour town to wait</h1><p class="by">Elin Marsh</p>${ln(4)}<div class="pg-hero"></div></article>` }),
  () => br({ toast: toast('Saved for harbourline.example · applies on every visit'), pop: pop('top:4px;right:8px', 160, `<h4>Page layout saved</h4><p>2 changes for this site.</p>`) }),
  () => br({ more: true, menu: menu([['Page layout · 2 changes'], ['Reset to the site’s own', '', 1, 1]]), toast: toast('Layout reset to the site’s own') })
]);
F('BRW-24', [
  () => [`<div class="bx"><div class="tabs"><span class="on">Notes</span></div><div class="main"><b>Trip plan</b><p class="hint">Ferry tickets: harbourline.example/tickets</p><span class="chip acc" style="width:fit-content">Open link</span></div>${toast('Notes → Browser · open.url')}</div>`, 'Open the link'],
  () => `<div class="bx">${appbar('Open link')}<div class="main"><div class="bx-card" style="width:100%;max-width:380px;margin:0 auto"><h4>Open harbourline.example/tickets with…</h4><div class="rw sel" style="border-radius:8px"><span class="mark mk1">B</span><b>Mini Browser</b><span class="chip">Default</span></div><div class="rw" style="border-radius:8px"><span class="mark mk5">E</span>Chromium preview</div><div class="bx-acts">${nx('Open')}<label class="row hint"><input type="checkbox" checked aria-label="Always use this"> Always use Browser for web links</label></div></div></div></div>`,
  () => br({ url: 'harbourline.example/tickets', tabs: [['Harbourline', '<span class="dot b"></span> Tickets <span class="chip acc">Personal</span>'], 1], pop: pop('top:6px;left:10px', 30, '<h4>Opened in Personal</h4><p>The link went to the identity your Notes project uses.</p>') })
]);
const wt = (o = {}) => br(Object.assign({ pop: '' }, o));
F('BRW-25', [
  () => wt({ more: true, menu: menu([['Share page…'], ['Live walkthrough…', '', 1, 1], ['Send research packet…']]) }),
  () => [wt({ more: true, menu: menu([['Live walkthrough…', '', 1, 1]]) }), 'Live walkthrough…'],
  () => wt({ ov: card('Live walkthrough', `<label class="bx-lbl">Walkthrough name<input class="bx-in" value="Ferry review" aria-label="Walkthrough name"></label><div class="row"><span class="chip acc">Priya ✕</span><span class="chip acc">Jon ✕</span><span class="chip">＋ Invite</span></div>`, nx('Start walkthrough') + BK('Cancel')) }),
  () => wt({ ov: card('Share this page', `<p>You are the presenter. Teammates see each page you share, in their own browser.</p><div class="fl"><span class="dot g"></span><div class="g"><b>harbourline.example/ferry</b></div></div>`, nx('Share this page') ) }),
  () => wt({ pop: pop('top:4px;right:10px', 180, `<h4>Ferry review · live</h4>${['Priya · following', 'Jon · following'].map(t => mi(t, '')).join('')}<span class="hint">2 following this page</span>`) }),
  () => wt({ pop: pop('top:4px;right:10px', 180, `<h4>Ferry review · live</h4>${mi('Priya', 'following')}<span class="mi">Jon<small><button type="button" class="chip bad" data-flow-next style="border:0;cursor:pointer">Remove</button></small></span>`) }),
  () => wt({ pop: pop('top:4px;right:10px', 180, `<h4>Ferry review · live</h4><p>Ends for everyone. Nobody keeps any page data.</p><div class="row">${nx('End walkthrough', 'primary')}</div>`), toast: toast('Walkthrough ended') })
]);
F('BRW-26', [
  () => [wt({ toast: toast('Priya invited you to “Ferry review”', '<span class="chip">Join</span>') }), 'Join'],
  () => wt({ ov: card('Join “Ferry review”?', '<p>Priya will share pages. Each opens in your own tab with your own sign-in; nothing of hers is shared with you.</p>', nx('Join') + BK('Decline')) }),
  () => wt({ tabs: [['Notes', '<span class="dot b"></span> Ferry review · harbourline.example/ferry', '<span class="dot b"></span> Shared · ticket.example/order'], 1], pop: pop('top:70px;left:10px', 40, '<h4>Opened in your tab</h4><p>You are signed in as sam@harbour.example. Priya cannot see this.</p>') }),
  () => wt({ pop: pop('top:4px;right:10px', 150, `<h4>Following Priya</h4><p>Paused? Explore on your own, then rejoin.</p><div class="row"><span class="btn">Pause</span><span class="btn primary">Rejoin</span></div>`), toast: toast('You paused · browsing on your own') }),
  () => wt({ page: 'error', url: 'intranet.example/plan', ov: '', toast: toast('Priya’s page cannot open for you: it needs a sign-in you do not have') })
]);
F('BRW-27', [
  () => wt({ more: true, menu: menu([['Share page…'], ['Send research packet…', '', 1, 1], ['Live walkthrough…']]) }),
  () => [wt({ more: true, menu: menu([['Send research packet…', '', 1, 1]]) }), 'Send research packet…'],
  () => wt({ ov: card('Research packet', `<div style="display:grid;gap:4px">${['Harbourline Times · tab', 'Ferry timetable · bookmark', 'Tidepool TV · tab', 'Intranet plan · tab'].map((t, i) => `<label class="row"><input type="checkbox" ${i < 3 ? 'checked' : ''} aria-label="${t}"> ${t}</label>`).join('')}</div><label class="bx-lbl">Project<span class="bx-in" style="display:flex;align-items:center">Ferry feasibility ▾</span></label>`, nx('Review') + BK('Cancel')) }),
  () => wt({ ov: card('What is sent', `<div class="row" style="align-items:start"><div class="grow"><b class="chip ok">Sent</b><p>Titles, URLs, your notes, page text excerpts (3 pages)</p></div><div class="grow"><b class="chip warn">Left out</b><p>Cookies, sign-ins, private tabs, Intranet plan (no access for the project)</p></div></div>`, nx('Send') + BK('Back')) }),
  () => [wt({ ov: card('Send to Ferry feasibility?', '<p>3 pages go to the project as a snapshot.</p>', nx('Send')) }), 'Send'],
  () => `<div class="bx">${appbar('Portal › Ferry feasibility', '<span class="chip ok">Snapshot saved</span>')}<div class="main"><div class="card" style="padding:12px"><b>Research packet · from Sam</b><p class="hint" style="margin:2px 0 8px">3 pages · today 10:20</p><span class="rw"><b>Harbourline Times</b></span><span class="rw"><b>Ferry timetable</b></span><span class="rw"><b>Tidepool TV</b></span></div></div></div>`
]);
F('BRW-28', [
  () => [`<div class="bx">${appbar('Portal › Ferry feasibility')}<div class="main"><div class="card" style="padding:12px"><b>Research packet · from Priya</b><p class="hint">3 pages · yesterday</p></div></div></div>`, 'Open packet'],
  () => `<div class="bx">${appbar('Packet · entry 1 of 3', '', '<span class="chip">‹ ›</span>')}<div class="main"><div class="card" style="padding:12px"><b>Harbourline Times</b><p class="hint">harbourline.example/ferry · captured Tue</p><p style="font-size:12.5px;margin:6px 0 0">“…61 to 58 to rebuild.”</p>${nx('Next entry', '')}</div></div></div>`,
  () => br({ tabs: [['Packet', 'Harbourline <span class="chip acc">your browser</span>'], 1], pop: pop('top:70px;left:10px', 40, '<h4>Reopened in your browser</h4><p>Your own sign-in and engine.</p>') }),
  () => `<div class="bx">${appbar('Evidence check')}<div class="main">${['Harbourline Times · quote 61 to 58 · holds', 'Ferry timetable · 3 crossings daily · changed to 4'].map((t, i) => `<span class="rw"><span class="dot ${i ? 'a' : 'g'}"></span><div class="g"><b>${t.split(' · ')[0]}</b><span>${t.split(' · ').slice(1).join(' · ')}</span></div><span class="chip ${i ? 'warn' : 'ok'}">${i ? 'Changed' : 'Holds'}</span></span>`).join('')}</div></div>`,
  () => `<div class="bx">${appbar('Your note', '<span class="chip ok">Own snapshot</span>')}<div class="main"><textarea class="bx-in" style="height:70px;padding:8px" aria-label="Note">Timetable changed: now 4 crossings. Updating the plan.</textarea><p class="hint">Saved as your snapshot. Priya’s packet is untouched.</p></div></div>`
]);
F('BRW-29', [
  () => [br({ tabs: [['Harbourline', 'Docs <span class="hint">idle 3m</span>', 'Tidepool'], 0] }), 'Wait 3 minutes'],
  () => br({ tabs: [['Harbourline', 'Docs ᶻᶻ <span class="chip">asleep</span>', 'Tidepool'], 0], toast: toast('Docs asleep · freed 142 MB') }),
  () => [br({ tabs: [['Harbourline', 'Docs', 'Tidepool'], 1], page: 'docs', load: 40 }), 'Click the sleeping tab'],
  () => br({ tabs: [['Harbourline', 'Docs', 'Tidepool'], 1], page: 'docs', toast: toast('Back where you left it · scroll position and form text kept') })
]);
F('BRW-30', [
  () => [`<div class="bx">${appbar('Library › Browser › Settings')}<div class="main"><b>Browser</b><span class="hint">Search engine, home page, new tabs.</span></div></div>`, 'Open settings'],
  (S) => `<div class="bx">${appbar('Search engine')}<div class="main">${['DuckDuckGo', 'Google', 'Bing'].map(n => `<label class="rw" style="border:1px solid var(--hair);border-radius:9px"><input type="radio" name="se" ${((S.se || 'DuckDuckGo') === n) ? 'checked' : ''} data-set="se=${n}" aria-label="${n}"><b>${n}</b></label>`).join('')}</div></div>`,
  () => `<div class="bx">${appbar('Home page')}<div class="main"><label class="bx-lbl">Home page<input class="bx-in" data-k="home" value="harbourline.example" aria-label="Home page"></label></div></div>`,
  (S) => br({ page: 'blank', url: 'New tab', pageHtml: `<article class="pg" style="place-items:center;text-align:center"><b style="font-size:20px">${e(S.home || 'harbourline.example')}</b><span class="hint">New tabs open your home page · search with ${e(S.se || 'DuckDuckGo')}</span></article>` })
]);
const vfield = o => `<div style="position:relative">${page('login', { fill: o.fill })}${o.pop || ''}</div>`;
F('BRW-31', [
  () => [br({ page: 'login', url: 'northwind.example/login' }), 'Focus the email field'],
  () => br({ page: 'login', url: 'northwind.example/login', pop: pop('top:136px;left:50%;margin-left:-140px', 36, `<div class="row"><span class="mark mk1" style="width:30px;height:30px">N</span><div class="grow"><b>Northwind</b><p class="hint">sam@harbour.example</p></div></div>${nx('Use this login', 'primary')}`) }),
  () => br({ page: 'login', url: 'northwind.example/login', ov: card('Unlock Vault', `<div class="row"><span class="mark mk1">N</span><div><b>Fill Northwind login</b><p class="hint">Touch ID or passphrase</p></div></div>`, nx('Touch ID') + BK('Passphrase')) }),
  () => br({ page: 'login', fill: true, email: 'sam@harbour.example', url: 'northwind.example/login', toast: toast('Filled · the page sees it, the model never does') }),
  () => br({ page: 'login', fill: true, email: 'new-user@harbour.example', url: 'tidepool.example/signup', pop: pop('top:40px;right:8px', 180, `<h4>Save this login?</h4><div class="row"><span class="mark mk2">T</span><b>Tidepool TV</b></div><p class="hint">new-user@harbour.example · sealed in Vault</p>`) })
]);
F('BRW-32', [
  () => [br({ page: 'login', url: 'northwind.example/login', pop: pop('top:136px;left:50%;margin-left:-130px', 50, '<h4>northwind.example asks for a passkey</h4>') }), 'Show Mini’s reply'],
  () => br({ page: 'login', ov: card('Passkey: yours to use', `<p>Mini never sees a passkey. Reference <span class="mono">pk-7F3A</span> for northwind.example.</p><p class="hint">The agent hands this step to you.</p>`, nx('Use system sheet')) }),
  () => br({ page: 'login', ov: `<div class="bx-ov"><div class="bx-card" style="text-align:center;width:min(300px,100%)"><span class="mark mk1" style="margin:0 auto;width:40px;height:40px">◉</span><h4>Sign in to northwind.example with a passkey?</h4><p class="hint">Touch ID on this Mac</p><div class="bx-acts" style="justify-content:center"><span class="btn">Cancel</span><span class="btn primary">Continue</span></div></div></div>` })
]);
F('BRW-33', [
  () => [br({ page: 'pdflink', url: 'fernhill.example/reports' }), 'Click the PDF'],
  () => br({ page: 'pdflink', url: 'fernhill.example/reports', toast: toast('open.pdf · handing to Reader') }),
  () => br({ page: 'pdflink', url: 'fernhill.example/reports', side: `<aside class="agp" style="width:48%;padding:0;gap:0"><div class="ab"><span class="ttl">Reader</span><span class="chip">annual-report-2026.pdf</span></div><div class="paper" style="margin:10px;font-size:12px"><h2>Annual report 2026</h2>${ln(5)}</div></aside>` })
]);
F('BRW-34', [
  () => [br({ page: 'docs', pageHtml: `<article class="pg"><h1 style="font-family:inherit">Checkout</h1><div class="fl"><div class="g"><b>Pay with Saltmere Bank</b></div><span class="chip acc">Pay</span></div></article>` }), 'Click Pay'],
  () => br({ tabs: [['Checkout', '<span class="dot b"></span> Pay with Saltmere Bank <span class="hint">pop-up</span>'], 1], eng: 'w', page: 'login', url: 'pay.saltmere.example/auth', pop: pop('top:70px;left:10px', 40, '<h4>Pop-up opened as a tab</h4><p>Same identity and engine as Checkout. window.open reported a new window.</p>') }),
  () => br({ tabs: [['Checkout'], 0], toast: toast('Pop-up closed · back on Checkout') })
]);

// =============== APP-READER ===============
const kv = rows => `<dl class="kv">${rows.map(r => `<dt>${e(r[0])}</dt><dd>${r[1]}</dd>`).join('')}</dl>`;
const sheetOf = (t, body, acts) => `<div class="sheet" role="dialog" aria-label="${e(t)}"><h4>${t}</h4>${body}<div class="bx-acts">${acts || ''}</div></div>`;
const rdEmpty = ov => `<div class="bx">${appbar('Reader', '', '<button type="button" class="btn primary" data-flow-next>Open a PDF</button>')}<div class="main" style="place-content:center;text-align:center"><b style="font-size:17px">Drop a PDF here</b><span class="hint">or press ⌘O · or open one from the Browser</span></div>${ov || ''}</div>`;
F('APP-READER-01', [
  () => rdEmpty(),
  () => `<div class="bx">${appbar('Reader')}<div class="main"></div>${card('Open a PDF', `<button type="button" class="rw sel" style="border:1px solid var(--accent);border-radius:8px" data-flow-next><span class="ficon pdf">PDF</span><div class="g"><b>annual-report-2026.pdf</b><span>Documents · 6.1 MB</span></div></button><span class="rw"><span class="ficon pdf">PDF</span><div class="g"><b>ferry-timetable.pdf</b><span>Downloads</span></div></span>`, BK('Cancel'))}</div>`,
  () => reader({})
]);
F('APP-READER-02', [
  () => [reader({ pg: 3, prog: 6 }), 'Scroll'],
  () => reader({ pg: 3, sb: 'thumbs', prog: 6, right: '' }),
  () => reader({ pg: 3, sb: 'outline', pop: pop('top:42px;right:80px', 140, `<h4>Go to page</h4><input class="bx-in" aria-label="Page" value="12"><span class="hint">of 48</span>${nx('Go', 'primary')}`) }),
  () => reader({ pg: 12, prog: 25, toast: toast('Page 12 of 48 · progress saved for this document') }),
  () => reader({ pg: 12, prog: 25, toast: toast('Welcome back · resumed at page 12') })
]);
F('APP-READER-03', [
  () => [reader({}), 'Press ⌘F'],
  () => reader({ find: findbar('', '') }),
  () => reader({ find: findbar('harbour', '1 of 9', ''), hits: true, right: `<aside class="agp"><b>9 matches</b>${['p.2 · harbour traffic rose…', 'p.3 · harbour dues stayed flat', 'p.7 · the harbour committee'].map((t, i) => `<span class="rw" style="border:1px solid var(--hair);border-radius:8px;padding:6px 8px"><div class="g"><b>${t}</b></div></span>`).join('')}</aside>` })
]);
F('APP-READER-04', [
  () => [reader({}), 'Open Aa'],
  (S) => reader({ ap: true, pop: pop('top:42px;right:8px', 120, `<h4>Appearance</h4><div class="seg">${['light', 'dark', 'sepia', 'hdr'].map(m => `<button data-set="mode=${m}" class="${(S.mode || 'light') === m ? 'on' : ''}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div>${nx('Choose mode', 'primary')}`) }),
  (S) => reader({ ap: true, mode: S.mode || 'light', pop: pop('top:42px;right:8px', 120, `<h4>Appearance · ${e((S.mode || 'light'))}</h4><label class="bx-lbl">Text size<input type="range" aria-label="Text size" value="55" style="width:100%"></label>${nx('Apply', 'primary')}`) }),
  (S) => reader({ mode: S.mode || 'light', size: 15, toast: toast('Page restyled · ' + e(S.mode || 'light') + ', text 115%') })
]);
F('APP-READER-05', [
  () => [reader({}), 'Toggle Reading view'],
  () => reader({ reflow: true }),
  () => reader({ reflow: true, size: 16, lh: 1.8, pop: pop('top:42px;right:8px', 120, '<h4>Reading view</h4><label class="bx-lbl">Text size<input type="range" aria-label="Text size" value="70" style="width:100%"></label><label class="bx-lbl">Line height<input type="range" aria-label="Line height" value="60" style="width:100%"></label>') })
]);
F('APP-READER-06', [
  () => [reader({}), 'Choose Presentation'],
  () => reader({ present: true, mode: 'dark', pg: 1 }),
  () => reader({ present: true, mode: 'dark', pg: 2, right: `<div style="position:absolute;left:0;right:0;bottom:16px;display:flex;justify-content:center;gap:8px"><span class="btn">←</span>${nx('→', 'primary')}</div>` }),
  () => reader({ toast: toast('Presentation ended · back at page 2') })
]);
F('APP-READER-07', [
  () => [reader({}), 'Open Print'],
  () => reader({ ov: card('Print', `<div class="seg" style="display:flex"><button class="on">Current page</button><button>Range</button></div><input class="bx-in" aria-label="Range" value="3–5">`, nx('Next') + BK('Cancel')) }),
  () => reader({ ov: card('Print', `${kv([['Printer', 'Studio LaserJet'], ['Pages', '3–5']])}`, '<span class="btn primary">Print</span>' + nx('Save copy…', '')) }),
  () => reader({ toast: toast('Saved annual-report-2026 (pages 3–5).pdf to Documents') })
]);
F('APP-READER-08', [
  () => [reader({}), 'Open Properties'],
  () => reader({ ov: card('Properties', kv([['Name', 'annual-report-2026.pdf'], ['Size', '6.1 MB'], ['Pages', '48'], ['Modified', 'Nov 28, 2026']]), nx('Metadata') + BK('Close')) }),
  () => reader({ ov: card('Metadata', `<p class="hint">Shown as plain text, never run.</p><div class="term" style="min-height:0;font-size:11px;border-radius:8px;padding:8px">Title: Annual report 2026\nAuthor: Harbourline Trust\nProducer: Typeset 4.2\nKeywords: harbour, ferry</div>`, nx('Page size')) }),
  () => reader({ ov: card('Page size', kv([['Size', 'A4 · 210 × 297 mm'], ['Orientation', 'Portrait'], ['Rotation', '0°']]), BK('Close')) })
]);
F('APP-READER-09', [
  () => [reader({ review: true }), 'Open Review'],
  () => reader({ review: true, right: `<aside class="agp"><b>Review · rev 4</b>${['p.3 “Net revenue grew…” Priya: source?', 'p.7 Jon: typo in table'].map(t => `<div class="msg">${t}</div>`).join('')}${nx('Share for review', '')}</aside>` }),
  () => reader({ review: true, ov: card('Share for review', `<div class="row" style="align-items:start"><div class="grow"><b class="chip ok">Leaves Mini</b><p>This revision’s notes and a link to the page range</p></div><div class="grow"><b class="chip warn">Stays here</b><p>The file itself and your local notes</p></div></div>`, nx('Send to Portal') + BK('Cancel')) }),
  () => reader({ review: true, toast: toast('Sent to Portal · Document reviews') })
]);
F('APP-READER-10', [
  () => [`<div class="bx">${appbar('Portal › Document reviews')}<div class="main"><div class="card" style="padding:12px"><b>annual-report-2026 · rev 4</b><p class="hint">Priya left a note on p.3</p>${nx('Open in Reader', 'primary')}</div></div></div>`, ''],
  () => [`<div class="bx">${appbar('Portal › Document reviews')}<div class="main"><div class="card" style="padding:12px"><b>annual-report-2026 · rev 4</b>${nx('Open in Reader', 'primary')}</div></div></div>`, ''],
  () => reader({ pg: 3, sel: true, review: true, toast: toast('Revision 4 · page 3, the passage Priya noted') })
]);
F('APP-READER-11', [
  () => [reader({ sel: true }), 'Select text'],
  () => reader({ sel: true, pop: pop('top:200px;left:30%', 40, `<h4>Net revenue grew 12% on 2025.</h4><div class="row">${nx('Ask', 'primary')}<span class="btn">Define</span><span class="chip">cite page</span></div>`) }),
  () => reader({ sel: true, right: agp({ chip: 'p.3 · “Net revenue grew 12%…”', q: 'Is 12% in line with last year?', a: 'Last year it was 9% (p.31). Searched pages 28–34. <span class="chip acc" style="height:auto">p.31</span> <span class="chip acc" style="height:auto">p.3</span>' }) })
]);
F('APP-READER-12', [
  () => [reader({}), 'Press ?'],
  () => reader({ ov: card('Keyboard shortcuts', `<input class="bx-in" aria-label="Find a shortcut" placeholder="Find a shortcut">${kv([['Find', '⌘F'], ['Go to page', '⌘G']])}`, nx('Show groups')) }),
  () => reader({ ov: card('Keyboard shortcuts', `<b class="hint">Navigation</b>${kv([['Next page', '→'], ['Go to page', '⌘G']])}<b class="hint">View</b>${kv([['Presentation', '⌥⌘P'], ['Appearance', '⌘⇧A']])}<span class="hint">Groups come from the app’s own key table.</span>`, nx('Search')) }),
  () => reader({ ov: card('Keyboard shortcuts', `<input class="bx-in" aria-label="Find a shortcut" value="pres">${kv([['Presentation', '<span class="kbd">⌥⌘P</span>']])}`, nx('Esc')) }),
  () => reader({ toast: toast('Shortcut sheet closed') })
]);
F('APP-READER-13', [
  () => [rdEmpty(), ''],
  () => reader({ pg: 120, prog: 18, toast: toast('Streaming pages 118–126 · by range') }),
  () => reader({ pg: 612, prog: 82, ov: '', toast: toast('1,248 pages · 318 MB · no 10 MB limit') })
].map((f, i) => i === 0 ? () => `<div class="bx">${appbar('Reader', '<span class="chip">atlas-of-ports.pdf · 318 MB</span>', '')}<div class="main" style="place-content:center;text-align:center"><b>Opening a 1,248-page book</b>${prog(8)}<span class="hint">Only page 1 is fetched first.</span></div></div>` : f));

// =============== APP-FILES ===============
const fpre = `<div class="card" style="padding:12px"><b>q3-summary.md</b><p class="hint" style="margin:2px 0 8px">3.1 kB · edited today</p><p style="margin:0;font-size:12.5px;color:var(--ink-2)">Revenue grew 12%. Ferries ran 98% on time.</p></div>`;
F('APP-FILES-01', [
  () => [`<div class="bx">${appbar('Files')}<div class="main"><span class="hint">Open Files from the sidebar or ⌘⇧O</span></div></div>`, 'Open Files'],
  () => [files({ main: '<span class="hint">Pick a file to preview.</span>' }), 'Expand reports'],
  () => files({ main: fpre })
]);
F('APP-FILES-02', [
  () => [files({ main: fpre }), 'Press Find file'],
  () => files({ main: fpre, find: `<div class="bx-find"><input class="bx-in" data-k="ff" aria-label="Find file" value="summ" style="max-width:none"></div>` }),
  () => files({ main: `<div class="rw sel"><span class="dot b"></span><div class="g"><b>docs/reports/q3-summary.md</b><span>Enter to open</span></div></div>` + `<div class="rw"><div class="g"><b>docs/summary-old.md</b></div></div>`, find: findbar('summ', '2 files', nx('Open', 'primary')) })
]);
F('APP-FILES-03', [
  () => [files({ main: fpre }), 'New checkpoint'],
  () => files({ main: fpre, ov: card('New checkpoint', `<label class="bx-lbl">Name<input class="bx-in" data-k="ckn" value="Before Q3 rewrite" aria-label="Checkpoint name"></label>`, nx('Create') + BK('Cancel')) }),
  (S) => files({ main: `<div class="rw"><span class="dot g"></span><div class="g"><b>${e(S.ckn || 'Before Q3 rewrite')}</b><span>just now · 42 tracked files</span></div></div>`, toast: toast('Checkpoint saved') })
]);
F('APP-FILES-04', [
  () => [files({ main: `<b>Checkpoints</b><span class="rw"><div class="g"><b>Before Q3 rewrite</b><span>today 09:12</span></div></span><span class="rw"><div class="g"><b>Imported timetable</b><span>yesterday</span></div></span>` }), 'Pick one'],
  () => files({ main: `<span class="rw sel"><div class="g"><b>Before Q3 rewrite</b><span>3 files differ</span></div></span>` }),
  () => files({ main: `<div class="code" style="border:1px solid var(--hair);border-radius:8px;flex:none">${[['q3-summary.md', 'hl'], ['- Revenue grew 9%', 'del'], ['+ Revenue grew 12%', 'add']].map((r, i) => `<div class="${r[1]}"><span class="n">${i + 1}</span><span>${r[0]}</span></div>`).join('')}</div><span class="hint">2 more files changed</span>` }),
  () => files({ main: '', ov: card('Restore “Before Q3 rewrite”?', '<p>Rewinds 3 files. Today’s state is saved as a checkpoint first, so you can undo.</p>', nx('Restore') + BK('Cancel')) })
]);
F('APP-FILES-05', [
  () => [files({ main: fpre }), 'Select reports'],
  () => files({ main: fpre, ov: '', toast: toast('Bookmarked docs/reports') }),
  () => files({ bm: true, main: `<b>Recent files</b><span class="hint">widget</span><span class="rw"><span class="dot b"></span><div class="g"><b>★ docs/reports</b><span>bookmark</span></div></span>` }),
  () => files({ bm: true, main: fpre }),
  () => files({ bm: false, main: fpre, toast: toast('Bookmark removed') })
]);
F('APP-FILES-06', [
  () => [files({ main: `<span class="rw"><b>~/.ssh/id_ed25519</b></span>` }), 'Open the protected path'],
  () => files({ main: '', ov: card('Mini did not open it', '<p><span class="mono">~/.ssh/id_ed25519</span> is a protected path.</p>', nx('Why?')) }),
  () => files({ main: '', ov: card('Why it is off limits', '<p>It holds a private key. Mini never reads keychains, SSH keys or its own data, so neither you nor the agent can open them from here by accident.</p>', nx('Pick another')) }),
  () => files({ main: fpre })
]);
F('APP-FILES-07', [
  () => [files({ empty: true, main: '' }), 'Open Files'],
  () => files({ empty: true, main: `<div style="text-align:center;padding:30px 0"><b>No folder in this workspace</b><p class="hint">Files shows one folder per workspace. Choose where this workspace’s files live.</p>${nx('Choose folder', 'primary')}</div>` }),
  () => files({ empty: true, main: '', ov: card('Choose a folder', '<p>~/harbour selected</p>', nx('Choose')) }),
  () => files({ main: fpre })
].map((f, i) => i === 0 ? () => `<div class="bx">${appbar('Files')}<div class="main" style="place-content:center;text-align:center"><b>Open Files in a workspace with no folder</b><span class="hint">Workspace “Ferry notes”</span></div></div>` : i === 1 ? f : f));

// =============== APP-TERM ===============
const ghost = (cmd, risk) => `<span class="ghost">${cmd}</span>${risk ? '' : ''}`;
F('APP-TERM-01', [
  () => [`<div class="bx">${appbar('Terminal', '', '')}<div class="main"><span class="hint">Open Terminal from the sidebar or ⌃&#96;</span></div></div>`, 'Open Terminal'],
  () => term(`<span class="d">Last login: Thu Dec 3 09:12 on ttys001</span>\n<span class="d">cwd: ~/harbour (workspace folder)</span>\n`, {}),
  () => term(`${T.p}git <span class="ghost">status</span>${T.c}\n<span class="d">Tab to accept “status” · → word by word</span>`, {})
]);
F('APP-TERM-03', [
  () => [term(`${T.p}${T.c}`, { ov: '' }), 'Manage profiles'],
  () => term('', { noTabs: true, ov: card('Profile · Deploy', `<div class="kv"><dt>Command</dt><dd><span class="mono">/bin/zsh -l</span></dd><dt>Folder</dt><dd>~/harbour/deploy</dd><dt>Env</dt><dd class="mono">STAGE=prod</dd><dt>Colour</dt><dd>Dusk</dd></div>`, nx('Save') + BK('Cancel')) }),
  () => term(`<span class="d">profile: Deploy · cwd ~/harbour/deploy · STAGE=prod</span>\n${T.p}${T.c}`, { tabs: true, toast: toast('New terminal started with profile “Deploy”') })
]);
F('APP-TERM-04', [
  () => [term(`${T.p}${T.c}`, {}), 'Open snippets'],
  () => term(`${T.p}${T.c}`, { pop: pop('bottom:10px;left:10px', 30, `<h4>Snippets</h4><input class="bx-in" aria-label="Search snippets" placeholder="Search snippets"><span class="mi hot">deploy-staging</span><span class="mi">tail-logs</span><span class="mi">free-port</span>`) }),
  () => term(`${T.p}${T.c}`, { pop: pop('bottom:10px;left:10px', 30, `<h4>deploy-staging</h4><p class="mono">./deploy.sh --env {{env}} --tag {{tag}}</p><div class="row">${nx('Insert')}<span class="btn">Run</span></div>`) }),
  () => term(`${T.p}${T.c}`, { ov: card('Fill in placeholders', `<label class="bx-lbl">env<input class="bx-in" value="staging" aria-label="env"></label><label class="bx-lbl">tag<input class="bx-in" value="v1.6.2" aria-label="tag"></label>`, nx('Insert') + BK('Cancel')) }),
  () => term(`${T.p}./deploy.sh --env staging --tag v1.6.2${T.c}`, { pop: pop('top:8px;right:8px', 150, '<h4>Snippets</h4><div class="row"><span class="btn">＋ Add</span><span class="btn">Delete deploy-staging</span></div>'), toast: toast('Snippet saved') })
]);
F('APP-TERM-05', [
  () => [term(`${T.p}npm test\n<span class="d">✓ crossing.test.ts (4)</span>\n<span class="d">✓ timetable.test.ts (7)</span>`, {}), 'Press ⌘F'],
  () => term(`${T.p}npm test\n<span class="d">✓ crossing.test.ts (4)</span>\n<span class="d">✓ timetable.test.ts (7)</span>`, { find: findbar('', '') }),
  () => term(`${T.p}npm test\n<span class="d">✓ <mark>crossing</mark>.test.ts (4)</span>\n<span class="d">✓ timetable.test.ts (7)</span>`, { find: findbar('crossing', '') }),
  () => term(`${T.p}npm test\n<span class="d">✓ <mark>crossing</mark>.test.ts (4)</span>\n<span class="d">✓ <mark>crossing</mark>-times (3)</span>`, { find: findbar('crossing', '1 of 2', nx('Next ↓', '')) }),
  () => term(`${T.p}${T.c}`, {})
]);
F('APP-TERM-06', [
  () => [term(`${T.p}${T.c}`, {}), 'Open history ⌃R'],
  () => term(`${T.p}${T.c}`, { pop: pop('bottom:10px;left:10px', 30, `<h4>History</h4><input class="bx-in" aria-label="Search history" value="docker">${mi('docker compose up -d', '10:02')}${mi('docker ps', '09:58')}`) }),
  () => term(`${T.p}docker compose up -d\n<span class="d">[+] Running 3/3</span>`, { pop: pop('bottom:10px;left:10px', 30, `<h4>History</h4>${mi('docker compose up -d', 'Enter to rerun', 1, 1)}`) })
]);
F('APP-TERM-07', [
  () => [term(`<span class="d">shell integration: prompt marks (OSC 133), folder (OSC 7)</span>\n${T.p}${T.c}`, {}), 'Run a build'],
  () => term(`${T.p}npm run build\n<span class="r">error</span> in <u>src/crossing.ts:42</u>: Type 'string' is not assignable`, {}),
  () => term(`${T.p}npm run build\n<span class="r">error</span> in <u>src/crossing.ts:42</u>`, { pop: pop('top:40px;left:120px', 30, '<h4>Open in Editor</h4><p>src/crossing.ts, line 42</p>' + nx('Open', 'primary')) }),
  () => edit({ tabs: ['crossing.ts'], code: Array.from({ length: 5 }, (_, i) => [i === 2 ? `  <span class="k">return</span> m &lt; 30 ? <span class="r">'30'</span> : 60;` : '…', i === 2 ? 'hl' : '']), toast: toast('Opened src/crossing.ts at line 42') })
]);
F('APP-TERM-08', [
  () => [term(`${T.p}npm run dev\n<span class="d">ready on :3000</span>`, {}), 'Close the view'],
  () => `<div class="bx">${appbar('Terminal', '<span class="chip warn">view closed</span>')}<div class="main"><span class="hint">Sessions keep running in the background.</span><span class="rw"><span class="dot g"></span><div class="g"><b>zsh · harbour</b><span>npm run dev · running 12 min</span></div></span></div></div>`,
  () => `<div class="bx">${appbar('Sidebar › Sessions')}<div class="main"><span class="rw"><span class="dot g"></span><div class="g"><b>zsh · harbour</b><span>npm run dev</span></div>${nx('Open', '')}</span><span class="rw"><span class="dot"></span><div class="g"><b>deploy</b><span>idle</span></div></span></div></div>`,
  () => term(`<span class="d">reattached · 1,204 lines of scrollback kept</span>\n${T.p}npm run dev\n<span class="d">GET /ferry 200 · 14 ms</span>`, { toast: toast('Reattached to “zsh · harbour”') })
]);
F('APP-TERM-09', [
  () => [term(`${T.p}npm test\n<mark style="background:#2f4d8f">FAIL crossing.test.ts\n  expected 30, received 60</mark>`, {}), 'Select the output'],
  () => term(`${T.p}npm test\n<mark style="background:#2f4d8f">FAIL crossing.test.ts\n  expected 30, received 60</mark>`, { pop: pop('top:50px;left:100px', 30, '<h4>2 lines selected</h4><div class="row">' + nx('Ask Agent', 'primary') + '<span class="btn">Copy</span></div>') }),
  () => `<div class="bx"><div class="cols"><div class="term"><span class="d">FAIL crossing.test.ts</span></div>${agp({ chip: 'terminal · 2 lines', q: 'Why is this failing? <i>(prefilled, editable)</i>', extra: '<span class="chip acc" style="width:fit-content">Send ↩</span>' })}</div></div>`
]);
F('APP-TERM-10', [
  () => [term(`${T.p}exit 2`, {}), 'The shell exits'],
  () => term(`<span class="d">[Process exited with code 2]</span>`, { pop: `<div class="ab" style="position:absolute;top:0;left:0;right:0"><span class="chip bad">zsh exited · code 2</span><span class="sp"></span>${nx('Open new shell', '')}<span class="btn">Dismiss</span></div>` }),
  () => term(`${T.p}${T.c}`, { toast: toast('New shell started in ~/harbour') })
]);
F('APP-TERM-11', [
  () => [term(`${T.p}${T.c}`, {}), 'Press ⌘+'],
  () => term(`${T.p}${T.c}`, { ov: card('Terminal font', `<label class="bx-lbl">Family<span class="bx-in" style="display:flex;align-items:center">SF Mono ▾</span></label><label class="bx-lbl">Size · 14 pt<input type="range" aria-label="Size" value="60" style="width:100%"></label>`, nx('Apply')) }),
  () => term(`<span style="font-size:15px">${T.p}ls\n<span class="b">src</span>  <span class="b">test</span>  README.md${T.c}</span>`, { toast: toast('All terminals restyled live') }),
  () => term(`${T.p}${T.c}`, { toast: toast('Reset to 12 pt · ⌘0') })
]);
F('APP-TERM-12', [
  () => [`<div class="bx"><div class="tabs"><span class="on">Finder</span></div><div class="main"><div class="fl" style="width:fit-content"><span class="ficon">TXT</span><b>release notes.txt</b></div></div></div>`, 'Drag the file'],
  () => term(`${T.p}${T.c}`, { pop: `<div style="position:absolute;inset:40px 20px;border:2px dashed var(--accent);border-radius:12px;display:grid;place-items:center;color:var(--accent);background:var(--accent-wash)">Drop to paste path</div>` }),
  () => term(`${T.p}'/Users/sam/Docs/release notes.txt'${T.c}`, { toast: toast('Path pasted, quoted for the shell') }),
  () => term(`${T.p}cat '/Users/sam/Docs/release notes.txt'\n<span class="d">Version 1.6.2: faster tab wake…</span>`, {})
]);

// =============== APP-EDIT ===============
F('APP-EDIT-01', [
  () => [`<div class="bx">${appbar('Editor')}<div class="main"><span class="hint">Open Editor in a workspace with a folder</span></div></div>`, 'Open Editor'],
  () => `<div class="bx">${appbar('Editor', '<span class="chip">~/harbour</span>')}<div class="cols"><div class="side"><span class="it on">▾ src</span><span class="it k">crossing.ts</span><span class="it k">timetable.ts</span><span class="it">▸ test</span></div><div class="main"><span class="hint">Pick a file.</span></div></div></div>`,
  () => edit({ tabs: [], noTree: false, code: [['Opening…']] }),
  () => edit({ tabs: ['crossing.ts'] })
].map((f, i) => i === 2 ? () => edit({ tabs: ['crossing.ts'], toast: toast('Opened in a tab') }) : f));
F('APP-EDIT-02', [
  () => [edit({}), 'Press ⌘P'],
  () => edit({ ov: card('Quick open', `<input class="bx-in" data-k="qo" value="ttb" aria-label="Quick open">${mi('src/timetable.ts', 'fuzzy: t·t·b', 0, 1)}${mi('test/timetable.test.ts', '')}`, nx('Enter')) }),
  () => edit({ tabs: ['crossing.ts', 'timetable.ts'], cur: 1, toast: toast('Opened src/timetable.ts') })
]);
F('APP-EDIT-03', [
  () => [edit({}), 'Press ⌘⇧F'],
  () => edit({ right: `<aside class="agp"><b>Find in files</b><input class="bx-in" aria-label="Search workspace" data-k="fif" value="30"></aside>` }),
  () => edit({ right: `<aside class="agp"><b>3 results · 2 files</b>${['crossing.ts:4 return m &lt; 30', 'timetable.ts:12 every 30 min', 'timetable.ts:19 offset 30'].map(t => `<span class="rw"><div class="g"><b>${t}</b></div></span>`).join('')}</aside>` }),
  () => edit({ code: [['…'], ['…'], ['  <span class="k">const</span> m = t.getMinutes();', 'hl'], ['…']], toast: toast('Jumped to crossing.ts:4') })
]);
F('APP-EDIT-04', [
  () => [edit({}), 'Type a change'],
  () => edit({ dirty: true, code: [['<span class="k">export function</span> nextCrossing(t: Date) {'], ['  <span class="c">// ferries leave on the half hour</span>'], ['  <span class="k">const</span> m = t.getMinutes();'], ['  <span class="k">return</span> m &lt; 15 ? 15 : 30;', 'hl'], ['}']] }),
  () => edit({ toast: toast('Saved crossing.ts') }),
  () => edit({ tabs: ['crossing.ts', 'timetable.ts'], dirty: true, cur: 0, pop: pop('top:40px;right:10px', 130, '<h4>Still unsaved</h4><p>Switching workspace keeps your dirty tabs.</p>') })
]);
F('APP-EDIT-05', [
  () => [edit({ dirty: true }), 'Quit with unsaved edits'],
  () => [`<div class="bx"><div class="main" style="place-content:center;text-align:center"><b>Mini</b><span class="hint">Relaunching…</span>${prog(60)}</div></div>`, 'Relaunch'],
  () => edit({ dirty: true, tabs: ['crossing.ts'], toast: toast('Restored 1 draft for ~/harbour/src/crossing.ts') })
]);
const mdsrc = ['<span class="k"># Ferry notes</span>', 'Crossings run on the', '<span class="k">**half hour**</span>.', '- Saltmere', '- Dunmore'];
F('APP-EDIT-06', [
  () => [edit({ tabs: ['notes.md'], code: mdsrc.map(r => [r]) }), 'Open notes.md'],
  () => edit({ tabs: ['notes.md'], code: mdsrc.map(r => [r]), pop: pop('top:6px;right:10px', 130, '<h4>Markdown</h4>' + nx('Preview', 'primary')) }),
  () => edit({ tabs: ['notes.md'], code: mdsrc.map(r => [r]), right: `<aside class="agp" style="width:46%;font-size:13px"><h2 style="margin:0">Ferry notes</h2><p>Crossings run on the <b>half hour</b>.</p><ul style="margin:0;padding-left:18px"><li>Saltmere</li><li>Dunmore</li></ul></aside>` }),
  () => edit({ tabs: ['notes.md'], code: mdsrc.map(r => [r]) })
]);
const dcode = [['<span class="k">export function</span> nextCrossing(t: Date) {'], ['  <span class="k">const</span> m = t.getMinutes();'], ['- return m &lt; 30 ? 30 : 60;', 'del'], ['+ return m &lt; 15 ? 15 : 30;', 'add'], ['}']];
F('APP-EDIT-07', [
  () => [edit({ dirty: true }), 'Open the changed file'],
  () => edit({ pop: pop('top:6px;right:10px', 130, '<h4>View</h4><div class="seg"><button class="on">Edit</button><button>Diff</button></div>' + nx('Diff', 'primary')) }),
  () => edit({ code: dcode, pop: pop('top:6px;right:10px', 130, '<h4>Compare with</h4><div class="seg"><button class="on">Saved</button><button>Git HEAD</button></div>') }),
  () => edit({ code: dcode.map((r, i) => i === 3 ? [r[0], 'add hl'] : r), toast: toast('Hunk 1 of 2 · ⌥↓ next') }),
  () => edit({ toast: toast('Diff closed') })
]);
F('APP-EDIT-08', [
  () => [edit({ code: [['<span class="k">export function</span> nextCrossing(t: Date) {'], ['  <span class="hl">const m = t.getMinutes();</span>', 'hl'], ['  <span class="k">return</span> m &lt; 30 ? 30 : 60;'], ['}']] }), 'Select code'],
  () => edit({ pop: pop('top:90px;left:140px', 30, `<h4>Selection · 1 line</h4><div class="row">${nx('Explain', 'primary')}<span class="btn">Review</span><span class="btn">Fix</span></div>`) }),
  () => edit({ right: agp({ chip: 'crossing.ts:3 · code', q: 'Explain this code <i>(prefilled)</i>', extra: '<span class="chip acc" style="width:fit-content">Send ↩</span>' }) })
]);
F('APP-EDIT-09', [
  () => [`<div class="bx"><div class="cols"><div class="main"><span class="hint">Agent</span><div class="msg">I’ll make crossings leave every 15 minutes.</div></div></div></div>`, 'Agent proposes an edit'],
  () => edit({ code: dcode, right: `<aside class="agp"><b>Read-only review</b><span class="chip warn">Agent proposal · 1 file</span></aside>` }),
  () => edit({ code: dcode, right: `<aside class="agp"><b>Agent · approval</b><p>Apply the change to crossing.ts?</p>${c4('Apply 1 change to crossing.ts', 'The open file in the Editor', 'Edits 9 lines. Nothing leaves this Mac.', 'Undo for 30 days: ⌘Z on the run')}<div class="row"><span class="btn primary">Allow once</span><span class="btn">Allow for this task</span><span class="btn">Don’t allow</span></div></aside>`, toast: toast('Allowed once in Agent · applied to crossing.ts. Undo for 30 days.') })
].map((f, i) => i === 2 ? () => edit({ code: dcode, right: `<aside class="agp"><b>Agent · approval</b><p>Apply the change to crossing.ts?</p>${c4('Apply 1 change to crossing.ts', 'The open file in the Editor', 'Edits 9 lines. Nothing leaves this Mac.', 'Undo for 30 days: ⌘Z on the run')}<div class="row">${nx('Allow once', 'primary')}${nx('Allow for this task', '')}${nx('Don’t allow', '')}</div></aside>` }) : f));
F('APP-EDIT-10', [
  () => [`<div class="bx"><div class="tabs"><span class="on">Notes</span></div><div class="main"><b>Draft: release email</b><span class="chip acc" style="width:fit-content">Edit as a draft</span></div></div>`, 'Send to Editor'],
  () => edit({ tabs: ['release-email.md (draft)'], noTree: true, toast: toast('Notes → Editor · opening') }),
  () => edit({ tabs: ['release-email.md (draft)'], noTree: true, code: [['Subject: Ferry tickets are live'], [''], ['Hi all,'], ['…']] }),
  () => edit({ tabs: ['release-email.md (draft)'], noTree: true, dirty: true, toast: toast('Saved back to the Notes draft') })
]);
F('APP-EDIT-11', [
  () => [`<div class="bx">${appbar('Library')}<div class="main"><b>Language packs</b><span class="hint">Java, TypeScript, Rust, Python</span></div></div>`, 'Open Library'],
  () => `<div class="bx">${appbar('Library › Language packs')}<div class="main">${['TypeScript', 'Rust', 'Java', 'Python'].map((t, i) => `<span class="rw"><span class="mark mk${i + 1}">${t[0]}</span><div class="g"><b>${t}</b><span>diagnostics · completion · build tasks</span></div>${i === 0 ? nx('Install', '') : '<span class="chip">Install</span>'}</span>`).join('')}</div></div>`,
  () => `<div class="bx">${appbar('Review · TypeScript pack')}<div class="main"><div class="card" style="padding:12px"><b>Runs on your machine</b><ul style="margin:6px 0 0;padding-left:18px;color:var(--ink-2)"><li>Spawns tsserver (bundled)</li><li>Reads files in your workspace folder</li><li>No network access</li></ul>${nx('Install pack', 'primary')}</div></div></div>`,
  () => edit({ tabs: ['crossing.ts'] }),
  () => edit({ tabs: ['crossing.ts'], code: [['<span class="k">export function</span> nextCrossing(t: Date) {'], ['  <span class="k">return</span> <span style="text-decoration:underline wavy var(--bad)">m</span> &lt; 30;'], ['}']], right: `<aside class="agp"><b>Problems · 1</b><span class="msg">Cannot find name 'm' (2:12)</span><b>Tasks</b><span class="chip acc">tsc build</span><span class="chip">npm test</span></aside>` })
].map((f, i) => i === 3 ? () => edit({ tabs: ['crossing.ts'], toast: toast('Opened crossing.ts · TypeScript pack active') }) : f));

// =============== APP-VAULT ===============
F('APP-VAULT-01', [
  () => [vault({ lock: false, main: '<span class="hint">Select an item or create one.</span>' }), 'Open Vault'],
  () => vault({ main: '', ov: card('New item', `<div class="seg" style="display:flex">${['Login', 'Card', 'Note', 'API key'].map((t, i) => `<button class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>`, nx('Continue') + BK('Cancel')) }),
  () => vault({ main: `<b>New login</b><label class="bx-lbl">Name<input class="bx-in" value="Tidepool TV" aria-label="Name"></label><label class="bx-lbl">User name<input class="bx-in" value="sam@harbour.example" aria-label="User name"></label><label class="bx-lbl">Password<input class="bx-in" type="password" value="sample-secret" aria-label="Password"></label>` }),
  () => vault({ main: `<span class="chip ok">Sealed</span><b>Tidepool TV</b><span class="hint">sam@harbour.example · password hidden</span>`, toast: toast('Saved and sealed on this device') })
].map((f, i) => i === 2 ? () => [f(), 'Save (sealed)'] : f));
F('APP-VAULT-02', [
  () => [vault({ main: '<b>Northwind</b><span class="hint">sam@harbour.example · ••••••••••</span>' }), 'Select the item'],
  () => vault({ main: '<b>Northwind</b><span class="hint">••••••••••</span>', ov: card('Unlock to reveal', '<p>Touch ID or passphrase</p>', nx('Touch ID') + BK('Cancel')) }),
  () => vault({ main: `<b>Northwind</b><div class="fl"><span class="mono grow">sample-secret</span>${nx('Copy', 'primary')}</div><span class="hint">Clipboard clears in 30 s</span>`, toast: toast('Copied · clipboard clears in 30 s') })
]);
F('APP-VAULT-03', [
  () => [vault({ sel: 0, main: '<b>Northwind</b><span class="chip acc" style="width:fit-content">TOTP</span>' }), 'Select the TOTP item'],
  () => vault({ main: '<b>Northwind</b><div class="row"><div class="ring"><b>12</b></div><span class="mono" style="font-size:22px;letter-spacing:3px">482 913</span></div><span class="hint">Refreshes in 12 s</span>' }),
  () => vault({ main: `<b>Northwind</b><div class="row"><span class="mono" style="font-size:22px;letter-spacing:3px">482 913</span>${nx('Copy', 'primary')}</div>`, toast: toast('Code copied') })
]);
F('APP-VAULT-04', [
  () => [vault({ main: `<b>New login</b><label class="bx-lbl">Password<input class="bx-in" aria-label="Password"></label>` }), 'Press Generate'],
  () => vault({ main: `<b>New login</b>`, ov: card('Generate password', `<div class="fl mono">fern-quill-harbor-4417</div>`, nx('Options') + BK('Close')) }),
  () => vault({ main: `<b>New login</b>`, ov: card('Generate password', `<label class="bx-lbl">Length · 24<input type="range" aria-label="Length" value="70" style="width:100%"></label><div class="row">${['a–z', 'A–Z', '0–9', '!#%'].map(t => `<span class="chip ok">${t}</span>`).join('')}</div><div class="fl mono">k7!Rq2xW#nL9vD4s@Hm8Zp3Y</div>`, nx('Insert')) }),
  () => vault({ main: `<b>New login</b><label class="bx-lbl">Password<input class="bx-in" type="password" value="k7!Rq2xW#nL9vD4s" aria-label="Password"></label>`, toast: toast('Inserted into the password field') })
]);
F('APP-VAULT-05', [
  () => [vault({ main: '<b>Deploy token</b><span class="hint">API key</span>', sel: 2 }), 'Open the item'],
  () => vault({ sel: 2, main: `<b>Deploy token</b><div class="bx-lbl">Agent access</div><div class="seg" style="display:flex"><button class="on">Ask</button><button>Allow</button><button>Never</button></div>`.replace('class="seg" style="display:flex"><button class="on">Ask', 'class="seg" style="display:flex"><button class="on" data-flow-next>Ask') }),
  () => vault({ sel: 2, main: `<b>Deploy token</b><span class="chip warn">Agent: ask each time</span><div class="msg">Agent wants to sign in to deploy.harbour.example.</div>${c4('Fill Deploy token on deploy.harbour.example', 'This terminal task', 'The agent can act as you on that site', 'No undo once the site has it: rotate the token', 1)}<div class="row"><span class="btn primary">Allow once</span><span class="btn">Don’t allow</span></div><span class="hint">Always lives in this item’s Agent access setting, not on the card.</span>` })
]);
F('APP-VAULT-06', [
  () => [`<div class="bx">${appbar('Vault')}<div class="main"><span class="hint">Opening…</span></div></div>`, 'Open Vault'],
  () => `<div class="bx">${appbar('Vault')}<div class="main" style="place-content:center;text-align:center"><span class="chip bad" style="margin:0 auto">Vault unreachable</span><b>The host cannot reach the Vault</b></div></div>`,
  () => `<div class="bx">${appbar('Vault')}<div class="main" style="place-content:center;text-align:center"><b>Mini’s keychain service is not answering</b><p class="hint">Nothing was changed. Your items are still sealed on disk.</p></div></div>`,
  () => `<div class="bx">${appbar('Vault')}<div class="main" style="place-content:center;text-align:center"><b>Mini’s keychain service is not answering</b>${nx('Try again', 'primary')}</div></div>`,
  () => vault({ main: '<span class="hint">4 items loaded.</span>', toast: toast('Vault is back') })
]);
F('APP-VAULT-07', [
  () => [vault({ main: '<b>Export</b>' }), 'Press Export'],
  () => vault({ main: '', ov: card('Export Vault', `<label class="bx-lbl">Passphrase for the file<input class="bx-in" type="password" value="sample-pass-phrase" aria-label="Export passphrase"></label><p class="hint">Without it the file cannot be opened. Mini does not keep it.</p>`, nx('Export') + BK('Cancel')) }),
  () => vault({ main: '', toast: toast('Sealed file saved: vault-export.mini · 4 items') })
]);

// =============== APP-REMOTE ===============
const tbar = o => `<div class="strip" role="group" aria-label="Touch Bar strip">${o.left || '<span class="seg1">Browser ▾</span><span class="seg1 need">Needs You · 1</span>'}<span class="seg1 sp" style="flex:1">${o.mid || 'Agent: reading Ferry notes…'}</span>${o.right || '<span class="seg1">☀</span><span class="seg1">🔈</span>'}</div>`;
const rem = (body, o = {}) => `<div class="bx">${appbar('Remote', '<span class="chip ok">Connected</span>')}<div class="main">${body}</div>${o.ov || ''}${o.toast || ''}</div>`;
F('APP-REMOTE-01', [
  () => [rem('<span class="hint">Remote can dock to the top of the screen.</span>'), 'Open Remote or dock it'],
  () => rem(tbar({ mid: '', right: '<span class="seg1">—</span>' }) + '<span class="hint">App selector and Needs You sit on the left.</span>'),
  () => rem(tbar({}) + '<span class="hint">Live status and actions fill the scrubber.</span>'),
  () => rem(tbar({ right: '<span class="seg1">◐ DND</span><span class="seg1">⏸</span><span class="seg1">▶</span>' }) + '<span class="hint">Controls on the right.</span>')
]);
F('APP-REMOTE-02', [
  () => [rem(`<label class="row"><input type="checkbox" checked aria-label="Follow the active app"> Follow the active app</label>` + tbar({}) ), 'Turn Follow on'],
  () => rem(tbar({ left: '<span class="seg1">Editor ▾</span><span class="seg1">Save</span><span class="seg1">Diff</span>', mid: 'Editor focused · actions swapped' })),
  () => rem(`<div class="row"><span class="chip acc">Pin ▾</span>${['Browser', 'Editor', 'Terminal'].map(t => `<span class="chip">${t}</span>`).join('')}</div>` + tbar({ left: '<span class="seg1 hot">Terminal ▾ pinned</span>' }))
]);
F('APP-REMOTE-03', [
  () => [rem(tbar({ mid: '<button type="button" class="seg1 hot" data-flow-next>Restart dev server</button>' })), ''],
  () => rem(tbar({}), { ov: sheetOf('Restart dev server', `<label class="bx-lbl">Port<input class="bx-in" value="3000" aria-label="Port"></label><span class="hint">Form built from the action’s JSON schema, one row in the strip.</span>`, nx('Run') + BK('Cancel')) }),
  () => rem(tbar({}), { ov: sheetOf('Deploy to staging', '<p>This sends data outside your Mac. Confirm?</p>', nx('Confirm') + BK('Cancel')) }),
  () => rem(tbar({ mid: 'Restarted · 1.2 s' }), { toast: toast('Ran “Restart dev server”') })
]);
const deck = o => `<div class="bx">${appbar('Control Deck', '<span class="chip acc">Browser</span><span class="chip">Editor</span><span class="chip">Terminal</span>')}<div class="cols"><div class="main"><b>Needs You</b>${o.need || '<span class="rw"><span class="dot a"></span><div class="g"><b>Agent wants to run: npm publish</b><span>Terminal</span></div></span>'}<b>Live status</b><span class="rw"><span class="dot g"></span><div class="g"><b>Download 46%</b><span>harbour-report-q3.pdf</span></div></span></div><aside class="agp" style="width:150px"><b>Actions</b><span class="chip">New tab</span><span class="chip">Reload</span>${o.opts || ''}</aside></div>${o.ov || ''}${o.toast || ''}</div>`;
F('APP-REMOTE-05', [
  () => [rem('<span class="rw"><span class="dot a"></span><div class="g"><b>Needs You · 1</b><span>Open</span></div></span>'), 'Open Needs You'],
  () => rem(`<div class="msg">Agent wants to run <span class="mono">npm publish</span> in ~/harbour.</div>${c4('Run npm publish in ~/harbour', 'Terminal on your Mac', 'Publishes to the registry', 'No undo: a published version stays for good', 1)}`),
  () => rem(`<div class="msg">Agent wants to run <span class="mono">npm publish</span></div>${c4('Run npm publish in ~/harbour', 'Terminal on your Mac', 'Publishes to the registry', 'No undo: a published version stays for good', 1)}<div class="row">${nx('Don’t allow', '')}${nx('Allow once', 'primary')}<input class="bx-in" style="max-width:180px" placeholder="Or reply…" aria-label="Reply"></div><span class="hint">No “Always” on a publish.</span>`),
  () => rem('<span class="hint">Needs You · 0</span>', { toast: toast('Allowed once · the desktop row cleared too') })
].map((f, i) => i === 1 ? () => [f(), 'Read the request'] : f));
F('APP-REMOTE-06', [
  () => [rem('<span class="chip acc" style="width:fit-content">Top bar</span>'), 'Open the Top bar tab'],
  () => rem(`<b>Live activities</b><span class="rw"><span class="dot g"></span><div class="g"><b>Agent · reading 3 pages</b><span>Pause</span></div></span><b>Status</b><span class="chip ok">Battery 82%</span>`),
  () => rem(`<span class="rw"><span class="dot b"></span><div class="g"><b>Agent · reading 3 pages</b></div>${nx('Pause', '')}</span>`),
  () => rem(`<div class="row"><span class="chip warn">Do Not Disturb</span><span class="chip">Presenting</span><span class="chip acc">Agent mode</span></div>`, { toast: toast('Do Not Disturb on') })
]);
F('APP-REMOTE-07', [
  () => [rem('<span class="chip acc" style="width:fit-content">Pair a phone</span>'), 'Open Remote'],
  () => rem('', { ov: card('Pair a phone', '', nx('Pair')) }),
  () => rem('', { ov: card('How should the phone connect?', '<div class="seg" style="display:flex"><button class="on">Through the portal</button><button>Direct link</button></div>', nx('Continue')) }),
  () => rem('', { ov: card('Scan to pair', `<div class="row" style="align-items:center"><div class="qr"></div><dl class="kv"><dt>Link</dt><dd class="mono">remote.mini/p/7F3A</dd><dt>Code</dt><dd class="mono">482-913</dd></dl></div>`, nx('Scan with phone')) }),
  () => [rem('<span class="hint">Waiting for the phone…</span>', { ov: card('Waiting', prog(40), '') }), 'Phone scans'],
  () => rem('', { ov: card('Phone connected', '<p>Sam’s iPhone is now controlling this Mac.</p>', nx('Done')) }),
  () => rem(`<b>Paired phones</b><span class="rw"><span class="dot g"></span><div class="g"><b>Sam’s iPhone</b><span>paired just now</span></div></span>`)
]);
const ph = (inner, o = {}) => `<div class="bx" style="place-items:center;padding:14px"><div class="phone"><div class="ab"><span class="ttl">Mini Remote</span><span class="sp"></span><span class="chip ok">live</span></div><div class="main">${inner}</div>${o.tab || '<div class="tabs" style="justify-content:space-around;border-top:1px solid var(--hair)"><span class="on">Home</span><span>Needs</span><span>Bar</span></div>'}</div></div>`;
F('APP-REMOTE-08', [
  () => [ph('<span class="hint">Opening the link on the phone…</span>'), 'Open link on phone'],
  () => ph(`<div class="chip warn">Agent working</div>${tbar({ left: '<span class="seg1">Browser ▾</span>', mid: '', right: '<span class="seg1">⏸</span>' })}`, {}),
  () => ph(`<span class="hint">Tapped Pause on the phone.</span>`, {}) + ''
].map((f, i) => i === 2 ? () => ph(`<span class="chip ok">Paused on the desktop</span><span class="hint">Tapping on the phone acts on the Mac.</span>`) : f));
F('APP-REMOTE-10', [
  () => [rem('<span class="chip acc" style="width:fit-content">Pairing…</span>'), 'Open Pairing'],
  () => rem('', { ov: card('Pairing', `<div class="row">${nx('Rotate code', '')}<span class="btn">Stop sharing</span></div>`, BK('Close')) }),
  () => rem('', { ov: card('Paired phones', `<span class="rw"><span class="dot g"></span><div class="g"><b>Sam’s iPhone</b></div>${nx('Revoke', 'primary')}</span>`, '') }),
  () => ph('<span class="chip bad">Revoked</span><b>Enter the code shown in Mini</b>', { tab: '' })
]);
F('APP-REMOTE-11', [
  () => [ph(`<b>Live output</b><div class="term" style="min-height:90px;font-size:10.5px;border-radius:8px">${T.p}npm run dev\nready on :3000</div>`), 'Open Live output'],
  () => ph(`<div class="term" style="min-height:70px;font-size:10.5px;border-radius:8px">Agent: reading…</div><input class="bx-in" value="Summarise the ferry notes" aria-label="Prompt">${nx('Send', 'primary')}`),
  () => rem(`<div class="msg me">Summarise the ferry notes <span class="hint">from phone</span></div>`, { toast: toast('Shown on desktop · per-device setting “Show phone prompts”') })
]);

// =============== flows with live state: ENG-10, APP-TERM-02, APP-REMOTE-04, APP-REMOTE-09 ===============
if (typeof document !== 'undefined' && document.head) { const st2 = document.createElement('style'); st2.setAttribute('data-browse-live', ''); st2.textContent = `
/* flows ENG-10, APP-TERM-02, APP-REMOTE-04, APP-REMOTE-09: live boxes */
[data-lv] [hidden]{display:none!important}
.x10-body{display:flex;gap:12px;padding:12px;flex-wrap:wrap;flex:1;align-content:start}.x10-main{flex:1 1 300px;display:grid;gap:8px;align-content:start;min-width:0}.x10-side{flex:0 1 210px;display:grid;gap:8px;align-content:start;font-size:12.5px}
.x10-stage{position:relative;border-radius:10px;overflow:hidden;background:var(--surface-2);border:1px solid var(--hair);min-height:150px;display:grid;place-items:center}.x10-stage:focus-visible{outline:2px solid var(--accent)}
.x10-cv{display:block;width:100%;height:auto;max-height:230px;background:#eef1f6}.x10-stage.mv .x10-cv{filter:blur(.7px) contrast(.94);image-rendering:pixelated}.x10-stage.dim .x10-cv{opacity:.55}
.x10-tag{position:absolute;right:8px;top:8px}.x10-hud{display:flex;gap:6px;flex-wrap:wrap}
.x10-pipe{list-style:none;margin:0;padding:0;flex:0 1 190px;display:grid;gap:6px;align-content:start;font-size:12px}.x10-pipe li{display:grid;gap:1px;padding:7px 9px;border-radius:9px;border:1px solid var(--hair);background:var(--surface);color:var(--muted)}.x10-pipe li b{color:var(--ink);font-size:12.5px}.x10-pipe li.on{border-color:var(--eng,var(--accent));background:color-mix(in srgb,var(--eng,var(--accent)) 10%,var(--surface))}
.x10-form{place-items:start;padding:14px;gap:8px;min-height:130px;background:var(--surface)}.x10-field{display:flex;align-items:center;gap:1px;width:100%;max-width:300px;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);color:var(--ink);font:inherit;font-size:13px;text-align:left;cursor:text}.x10-field.foc{box-shadow:0 0 0 2px var(--eng,var(--accent))}.x10-field u{text-decoration:underline dotted;color:var(--accent)}
.x10-caret{display:none;width:1.5px;height:16px;background:var(--ink);margin-left:1px}.x10-field.foc .x10-caret{display:inline-block}
.x10-hid{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0}
.x10-log{list-style:none;margin:0;padding:0;display:grid;gap:4px;font-size:11.5px}.x10-log li{display:flex;gap:8px;justify-content:space-between;padding:3px 6px;border-radius:6px;background:var(--surface-2)}.x10-log code{font:11px var(--mono)}.x10-log span{color:var(--muted)}
.x10-bars{display:flex;align-items:flex-end;gap:3px;height:46px;padding:4px;border-radius:8px;background:var(--surface-2);border:1px solid var(--hair)}.x10-bars i{flex:1;max-width:14px;min-height:3px;border-radius:2px;background:var(--eng,var(--accent));opacity:.7}.x10-bars i.sharp{background:var(--ground-ink);opacity:1}
.x10 .tabs button{padding:5px 12px;border-radius:7px 7px 0 0;font:inherit;font-size:12px;color:var(--muted);white-space:nowrap;border:0;background:transparent;cursor:pointer}.x10 .tabs button.on{background:var(--win-bg);color:var(--ink);font-weight:600;box-shadow:0 0 0 1px var(--hair)}
.x10-bg{list-style:none;margin:0;padding:0;display:grid;gap:6px}.x10-bg li{display:flex;gap:8px;align-items:center}.x10-bg li>div{display:grid}.x10-th{width:42px;height:28px;border-radius:5px;background:linear-gradient(135deg,var(--stage-a),var(--stage-c));border:1px solid var(--hair-2);flex:none}
.x2{display:flex;flex-direction:column;flex:1;min-height:0;position:relative}.x2-tabs{align-items:flex-end}.x2-tabw{display:inline-flex;align-items:center;padding:0 2px 0 0!important}.x2-tab,.x2-tx{border:0;background:transparent;color:inherit;font:inherit;font-size:12px;cursor:pointer;padding:5px 8px}.x2-tx{padding:5px 6px;color:var(--muted);font-size:10px;border-radius:5px}.x2-tx:hover{background:var(--hair)}.x2-tabw.on .x2-tab{font-weight:600}
.x2-plus.hot,.x2-x.hot{outline:2px solid var(--accent);outline-offset:1px}.x2-tool{display:flex;gap:8px;flex-wrap:wrap;align-items:center;justify-content:space-between;padding:6px 10px;border-bottom:1px solid var(--hair);background:var(--surface-2)}.x2-tool .btn{min-height:26px;font-size:12px}
.x2-area{display:flex;flex:1;min-height:210px}.x2-area.h{flex-direction:column}.x2-pane{position:relative;display:flex;min-width:0;min-height:0}.x2-pane .term{flex:1;min-height:90px;outline-offset:-2px}.x2-pane .term:focus-visible{outline:2px solid var(--accent)}
.x2-ph{position:absolute;right:6px;top:6px;display:flex;gap:6px;align-items:center}.x2-sz{font-size:10.5px;color:#8b8fa3;background:rgba(0,0,0,.35);padding:1px 6px;border-radius:5px}.x2-x{background:rgba(0,0,0,.35);color:#d7d9e0;min-width:22px;height:22px}
.x2-div{flex:none;position:relative;background:#2a2c35;cursor:col-resize;touch-action:none}.x2-div.v{width:6px}.x2-div.h{height:6px;cursor:row-resize}.x2-div i{position:absolute;inset:0;margin:auto;width:2px;height:24px;border-radius:2px;background:#6b6f82}.x2-div.h i{width:24px;height:2px}.x2-div:hover,.x2-div.drag,.x2-div:focus-visible{background:var(--accent);outline:0}.x2-div:focus-visible i,.x2-div.drag i{background:#fff}
.x2-note{margin:0;padding:6px 10px;border-top:1px solid var(--hair)}
.x4{display:grid;gap:10px;padding:12px;align-content:start;flex:1}.x4-launch{display:grid;gap:8px;justify-items:start;max-width:340px;padding:14px;border:1px solid var(--hair);border-radius:12px;background:var(--surface)}.x4-launch p{margin:0}
.x4-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.x4-grid{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:10px}.x4-col{display:grid;gap:10px;align-content:start}
.x4-sec{display:grid;gap:4px;padding:10px;border:1px solid var(--hair);border-radius:12px;background:var(--surface);font-size:12.5px}.x4-sec h4{margin:0 0 2px;font-size:12.5px;display:flex;gap:8px;align-items:center;justify-content:space-between}.x4-sec h4 .hint{font-weight:400}
.x4-ring{box-shadow:0 0 0 2px var(--accent)}.x4 .rw{padding:6px 4px}.x4 .rw .btn{min-height:26px;font-size:12px;padding:0 10px}.x4.cmp .rw{padding:2px 4px}.x4 .rw.dim{opacity:.55}
.x4-acts{display:flex;gap:6px;flex-wrap:wrap}.x4-acts .btn{min-height:30px;font-size:12.5px}.x4-acts small{color:var(--muted);font-size:10.5px}.x4-log{margin:2px 0 0;padding-left:16px;font-size:12px;color:var(--ink-2)}
@media (max-width:620px){.x4-grid{grid-template-columns:1fr}}
.x9{display:grid;gap:10px;padding:12px;flex:1;align-content:start}.x9-two{display:grid;grid-template-columns:minmax(0,250px) minmax(0,1fr);gap:14px;align-items:start;justify-content:center}.x9-dev{display:grid;gap:6px;justify-items:center}.x9-dev>.hint{justify-self:start}.x9 .phone{min-height:300px}
.x9-mac{width:100%;border:1px solid var(--hair);border-radius:12px;overflow:hidden;background:var(--surface)}.x9-macb{padding:12px;display:grid;gap:8px}.x9-code{font-size:30px;letter-spacing:.12em;font-weight:600}.x9-code.x9-old{text-decoration:line-through;color:var(--muted)}.x9-err{white-space:normal;height:auto;padding:4px 8px}.x9 .phone .main{align-content:start}.x9-prev{gap:8px}
@media (max-width:620px){.x9-two{grid-template-columns:1fr}}
.x9 .x9-dev .bx{min-height:0;padding:0!important;background:transparent;flex:none}
`; document.head.appendChild(st2); }
// ===== shared helpers for the four flows below: a live box that repaints on [data-a] actions =====
const RED = () => !!(window.hub && window.hub.reduced);
const bb = (label, a, cls, x) => `<button type="button" class="btn ${cls || ''}" data-a="${a}" ${x || ''}>${e(label)}</button>`;
const bseg = (g, opts, cur, lab) => `<div class="seg" role="group" aria-label="${e(lab || g)}">${opts.map(([v, t]) => `<button type="button" data-a="${g}:${v}" aria-pressed="${String(v) === String(cur)}">${e(t)}</button>`).join('')}</div>`;
const lv = (ctx, cls, build, onAct, o) => {
  o = o || {};
  ctx.after(root => {
    const box = root.querySelector('[data-lv]'); if (!box) return;
    let last = '';
    const paint = () => { box.innerHTML = build(); const f = last && box.querySelector('[data-a="' + last + '"]'); if (f && f.focus) f.focus(); last = ''; if (o.after) o.after(box, paint); };
    box.addEventListener('click', ev => { const b = ev.target.closest && ev.target.closest('[data-a]'); if (!b || b.disabled) return; last = b.getAttribute('data-a'); if (onAct(last, b, paint, box) !== false) paint(); else last = ''; });
    if (o.setup) o.setup(box, paint);
    if (o.after) o.after(box, paint);
  });
  return wrap([`<div class="bx ${cls || ''}" data-lv>${build()}</div>`, o.label || ''], ctx);
};

// ===== ENG-10: off-screen engine page =====
const E10 = S => S.e10 = S.e10 || { fps: 30, run: !RED(), frame: 1204, txt: '', comp: '', log: [], fr: [], mode: 'resting', cur: 0, last: { 0: 1204, 1: 880, 2: 455 }, disc: false, st: 'live', foc: false };
const e10Draw = (cv, n, sharp) => {
  const g = cv && cv.getContext && cv.getContext('2d'); if (!g) return;
  const W = cv.width, H = cv.height;
  g.fillStyle = '#eef1f6'; g.fillRect(0, 0, W, H); g.fillStyle = '#1f3b57'; g.fillRect(0, 0, W, 26);
  g.fillStyle = '#fff'; g.font = '600 12px sans-serif'; g.fillText('Harbourline', 12, 17);
  g.fillStyle = '#222'; g.font = '600 15px serif'; g.fillText('The ferry that taught a harbour town to wait', 12, 52);
  g.fillStyle = '#c9d0dc'; for (let i = 0; i < 4; i++) g.fillRect(12, 70 + i * 12, W - 24 - (i % 2) * 60, 6);
  const x = 12 + ((n * 6) % (W - 60)); g.fillStyle = '#c2410c'; g.fillRect(x, H - 34, 26, 12); g.fillRect(x + 6, H - 42, 10, 8);
  g.fillStyle = '#2f6fe4'; g.fillRect(0, H - 18, W, 18);
  if (sharp) { g.fillStyle = '#1b8a52'; g.fillRect(W - 14, 8, 6, 6); }
};
const E10PIPE = [['Hidden window', 'Chromium paints off-screen, 1024 by 640'], ['Capture', 'one frame every 33 ms while something moves'], ['Compress', 'about 38 KB per frame'], ['Canvas', 'drawn into this pane']];
const e10Tabs = (S, s) => `<div class="tabs" role="tablist" aria-label="Browser tabs">${['Harbourline', 'Tidepool', 'Docs'].map((t, i) => `<button type="button" role="tab" id="x10t${i}" class="x10-tab ${i === s.cur ? 'on' : ''}" aria-selected="${i === s.cur}" tabindex="${i === s.cur ? 0 : -1}" data-a="tab:${i}">${t}</button>`).join('')}</div>`;
const e10Stage = (s, o) => `<div class="x10-stage ${o.cls || ''}">${o.inner}</div>`;
const e10Cv = (s, lab) => `<canvas class="x10-cv" data-cv width="360" height="190" role="img" aria-label="${e(lab)}">Streamed page frame</canvas>`;
const e10Hud = (s, extra) => `<div class="x10-hud"><span class="chip eng">Chromium · off-screen</span><span class="chip" data-hud="fr">frame #${s.frame}</span><span class="chip ${s.run ? 'warn' : ''}" data-hud="fps">${s.run ? s.fps + ' fps' : 'paused'}</span>${extra || ''}</div>`;
const e10Pipe = (on) => `<ol class="x10-pipe" aria-label="How a frame gets here">${E10PIPE.map((p, i) => `<li class="${on === true || on === i ? 'on' : ''}"><b>${p[0]}</b><span>${p[1]}</span></li>`).join('')}</ol>`;
const e10Step = [
  S => { const s = E10(S); return `${bar({ eng: 'c' })}<div class="x10-body"><div class="x10-main">${e10Stage(s, { inner: e10Cv(s, 'Frame ' + s.frame + ' of the Harbourline page, streamed from the hidden Chromium window') })}${e10Hud(s)}<div class="row">${bb(s.run ? 'Pause stream' : 'Play stream', 'play', 'primary')}${bb('Step one frame', 'step')}${bseg('fps', [[15, '15 fps'], [30, '30 fps']], s.fps, 'Frame rate')}</div><p class="hint" role="status" data-live>${s.run ? 'Streaming: the canvas is repainted for every frame Chromium produces.' : 'Paused: the canvas keeps the last frame. Step one frame to see the next.'}</p></div>${e10Pipe(s.run ? true : -1)}</div>`; },
  S => { const s = E10(S); const shown = s.txt + (s.comp ? `<u>${e(s.comp)}</u>` : ''); return `${bar({ eng: 'c', url: 'northwind.example/login' })}<div class="x10-body"><div class="x10-main"><div class="x10-stage x10-form"><b>Sign in to Northwind</b><span class="hint">Email</span><button type="button" class="x10-field ${s.foc ? 'foc' : ''}" data-a="focus" aria-label="Email field in the streamed page. Activate to type"><span data-field>${e(s.txt)}${s.comp ? `<u>${e(s.comp)}</u>` : ''}</span><i class="x10-caret"></i></button><input class="x10-hid" data-hid aria-label="Hidden text bridge to the Chromium page" autocomplete="off" spellcheck="false"><p class="hint">${s.foc ? 'Typing now goes through the hidden field to Chromium.' : 'Click the field, then type. Or use the buttons.'}</p></div><div class="row">${bb('Type “sam”', 'type')}${bb('Compose ひ then 日', 'ime')}${bb('Paste ⌘V', 'paste')}${bb('Clear', 'clear')}</div></div><div class="x10-side"><b>What Chromium receives</b><ol class="x10-log" data-log aria-label="Events sent to Chromium">${s.log.length ? s.log.map(l => `<li><code>${e(l[0])}</code><span>${e(l[1])}</span></li>`).join('') : '<li class="hint">Nothing yet.</li>'}</ol></div></div>`; },
  S => { const s = E10(S), mv = s.mode === 'moving'; return `${bar({ eng: 'c' })}<div class="x10-body"><div class="x10-main"><div class="x10-stage ${mv ? 'mv' : 'rest'}" data-stage tabindex="0" aria-label="Page stream. Move the pointer over it, or press Enter to scroll">${e10Cv(s, mv ? 'Compressed frame while the page moves' : 'One sharp full-resolution frame at rest')}<span class="chip ${mv ? 'warn' : 'ok'} x10-tag" data-tag>${mv ? 'moving · 30 fps · compressed' : 'resting · sharp'}</span></div><div class="x10-bars" role="img" aria-label="Frame sizes, newest on the right">${s.fr.slice(-14).map(f => `<i class="${f[1] ? 'sharp' : ''}" style="height:${Math.round(f[0] / 412 * 100)}%" title="${f[0]} KB"></i>`).join('') || '<span class="hint">No frames yet</span>'}</div><p class="hint" role="status">${mv ? 'The page is moving: small compressed frames, one every 33 ms.' : 'Nothing moved for 150 ms: Mini swapped the stream for one sharp 412 KB frame and stopped sending.'}</p><div class="row">${bb('Scroll the page', 'scroll', 'primary')}${bb('Hold still 150 ms', 'rest')}</div></div>${e10Pipe(mv ? true : 3)}</div>`; },
  S => { const s = E10(S), tabs = ['Harbourline', 'Tidepool', 'Docs']; return `${bar({ eng: 'c', url: ['harbourline.example/ferry', 'tidepool.example/watch', 'fernhill.example/docs'][s.cur] })}${e10Tabs(S, s)}<div class="x10-body"><div class="x10-main"><div class="x10-stage ${s.st === 'reload' ? 'dim' : ''}">${e10Cv(s, tabs[s.cur] + ' tab, frame ' + (s.last[s.cur] || s.frame))}${s.st === 'reload' ? '<span class="chip warn x10-tag">Reloading this tab…</span>' : `<span class="chip ok x10-tag">${s.st === 'restored' ? 'restored · frame #' + s.last[s.cur] : 'live'}</span>`}</div><label class="row"><input type="checkbox" data-a="disc" ${s.disc ? 'checked' : ''} aria-label="Pretend the other tabs were discarded to save memory"> Pretend background tabs were discarded to save memory</label><p class="hint" role="status">${s.st === 'reload' ? 'This tab was discarded. The last frame stays as a placeholder while Chromium reloads it.' : s.st === 'restored' ? 'Back on ' + tabs[s.cur] + ': its last frame was shown instantly, the stream is catching up.' : 'Switch tabs. Background tabs stop streaming and keep their last frame.'}</p></div><div class="x10-side"><b>Background tabs</b><ul class="x10-bg">${tabs.map((t, i) => i === s.cur ? '' : `<li><span class="x10-th"></span><div><b>${t}</b><span class="hint">paused · last frame #${s.last[i]}${s.disc ? ' · discarded' : ''}</span></div></li>`).join('')}</ul></div></div>${s.st === 'restored' ? toast('Back on ' + tabs[s.cur] + ': last frame restored instantly') : ''}`; }
];
R['ENG-10'] = ctx => {
  const S = ctx.state, s = E10(S), i = ctx.index;
  const build = () => e10Step[Math.min(i, 3)](S);
  const lbl = ['See input', 'See the resting frame', 'Switch tabs', ''][i];
  return lv(ctx, 'e-c x10', build, (a, b, paint, box) => {
    const s = E10(S); const [k, v] = a.split(':');
    if (i === 0) { if (a === 'play') { s.run = !s.run; box.__kick && box.__kick(); } else if (a === 'step') { s.frame++; s.run = false; } else if (k === 'fps') s.fps = +v; }
    else if (i === 1) {
      const hid = box.querySelector('[data-hid]');
      if (a === 'focus') { s.foc = true; paint(); const h = box.querySelector('[data-hid]'); if (h) { h.value = s.txt; h.focus(); } return false; }
      if (a === 'type') { s.txt += 'sam'; ['s', 'a', 'm'].forEach(c => s.log.push(['keydown ' + c, 'Input.dispatchKeyEvent'])); }
      else if (a === 'paste') { s.txt = 'sam@harbour.example'; s.log.push(['paste · 19 chars', 'Input.insertText']); }
      else if (a === 'clear') { s.txt = ''; s.comp = ''; s.log = []; }
      else if (a === 'ime') { s.comp = 'ひ'; s.log.push(['compositionstart', 'Input.imeSetComposition ひ']); const done = () => { s.comp = ''; s.txt += '日'; s.log.push(['compositionend 日', 'Input.insertText 日']); s.log = s.log.slice(-8); paint(); }; if (RED()) done(); else setTimeout(() => { if (box.isConnected) done(); }, 600); }
      s.log = s.log.slice(-8);
    }
    else if (i === 2) { if (a === 'scroll') { for (let n = 0; n < 6; n++) s.fr.push([36 + n * 2, 0]); s.mode = 'moving'; box.__rest && box.__rest(); } else if (a === 'rest') { box.__cancelRest && box.__cancelRest(); s.fr.push([412, 1]); s.mode = 'resting'; } }
    else { if (k === 'tab') { const n = +v; if (n === s.cur) return false; s.last[s.cur] = s.frame; s.cur = n; s.st = s.disc ? 'reload' : 'restored'; if (s.disc) { const done = () => { s.st = 'restored'; s.disc = false; paint(); }; if (RED()) done(); else setTimeout(() => { if (box.isConnected) done(); }, 800); } else if (!RED()) setTimeout(() => { if (box.isConnected && s.st === 'restored') { s.st = 'live'; paint(); } }, 900); } else if (a === 'disc') { s.disc = !s.disc; } }
  }, {
    label: lbl,
    setup: (box, paint) => {
      const s = E10(S); let tm = 0, rt = 0;
      if (i === 0) {
        const tick = () => { tm = 0; if (!box.isConnected || !s.run) return; s.frame++; const cv = box.querySelector('[data-cv]'); e10Draw(cv, s.frame, false); const f = box.querySelector('[data-hud="fr"]'); if (f) f.textContent = 'frame #' + s.frame; tm = setTimeout(tick, Math.round(1000 / s.fps)); };
        box.__kick = () => { if (s.run && !tm) tm = setTimeout(tick, 33); };
        box.__kick();
      }
      if (i === 1) {
        const hv = () => box.querySelector('[data-hid]');
        const upd = () => { const f = box.querySelector('[data-field]'); if (f) f.innerHTML = e(s.txt) + (s.comp ? '<u>' + e(s.comp) + '</u>' : ''); const l = box.querySelector('[data-log]'); if (l) l.innerHTML = s.log.length ? s.log.map(x => `<li><code>${e(x[0])}</code><span>${e(x[1])}</span></li>`).join('') : '<li class="hint">Nothing yet.</li>'; };
        box.addEventListener('keydown', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; if (ev.key && ev.key.length === 1 && !ev.isComposing && !ev.metaKey && !ev.ctrlKey) { s.log.push(['keydown ' + ev.key, 'Input.dispatchKeyEvent']); s.log = s.log.slice(-8); upd(); } else if (ev.key === 'Backspace') { s.log.push(['keydown Backspace', 'Input.dispatchKeyEvent']); s.log = s.log.slice(-8); } });
        box.addEventListener('compositionstart', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; s.log.push(['compositionstart', 'Input.imeSetComposition']); upd(); });
        box.addEventListener('compositionupdate', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; s.comp = ev.data || ''; upd(); });
        box.addEventListener('compositionend', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; s.comp = ''; s.log.push(['compositionend ' + (ev.data || ''), 'Input.insertText']); s.log = s.log.slice(-8); upd(); });
        box.addEventListener('input', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; if (!ev.isComposing) { s.txt = ev.target.value; upd(); } });
        box.addEventListener('paste', ev => { if (!ev.target.hasAttribute || !ev.target.hasAttribute('data-hid')) return; s.log.push(['paste', 'Input.insertText']); s.log = s.log.slice(-8); upd(); });
      }
      if (i === 2) {
        const rest = () => { if (rt) clearTimeout(rt); rt = setTimeout(() => { rt = 0; if (!box.isConnected) return; s.fr.push([412, 1]); s.mode = 'resting'; paint(); }, 150); };
        box.__rest = rest; box.__cancelRest = () => { if (rt) clearTimeout(rt); rt = 0; };
        const st = () => box.querySelector('[data-stage]');
        const bump = () => { s.fr.push([38, 0]); s.fr = s.fr.slice(-30); if (s.mode !== 'moving') { s.mode = 'moving'; paint(); } rest(); };
        box.addEventListener('pointermove', ev => { if (ev.target.closest && ev.target.closest('[data-stage]')) bump(); });
        box.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.hasAttribute && ev.target.hasAttribute('data-stage')) { ev.preventDefault(); for (let n = 0; n < 4; n++) bump(); } });
        if (!RED() && !s.fr.length) { s.mode = 'moving'; for (let n = 0; n < 8; n++) s.fr.push([36 + n, 0]); paint(); rest(); }
        else if (!s.fr.length) { s.fr.push([412, 1]); s.mode = 'resting'; paint(); }
      }
      if (i === 3) {
        box.addEventListener('keydown', ev => { const t = ev.target; if (!t.getAttribute || t.getAttribute('role') !== 'tab') return; const n = ['ArrowLeft', 'ArrowRight'].indexOf(ev.key); if (n < 0) return; ev.preventDefault(); const to = (s.cur + (n ? 1 : 2)) % 3; const b2 = box.querySelector('[data-a="tab:' + to + '"]'); if (b2) b2.click(); });
      }
    },
    after: (box) => { const s = E10(S); const cv = box.querySelector('[data-cv]'); if (cv) e10Draw(cv, s.frame + (i === 3 ? s.cur * 40 : 0), (i === 2 && s.mode === 'resting') || (i === 3 && s.st === 'live')); }
  });
};

// ===== APP-TERM-02: tabs and split panes =====
const T2 = S => S.t2 = S.t2 || { cur: 0, n: 2, seq: 3, ask: '', tabs: [{ id: 1, name: 'zsh · harbour', dir: '', ratio: 50, panes: [{ id: 1, run: '' }] }], note: '' };
const t2Tab = s => s.tabs[s.cur] || s.tabs[0];
const t2Ensure = s => { const t = t2Tab(s); if (t.panes.length < 2) { t.dir = t.dir || 'v'; t.panes = [{ id: 1, run: '' }, { id: ++s.seq, run: 'npm run dev' }]; } };
const T2OUT = { '': T.p + T.c, 'npm run dev': `${T.p}npm run dev\n<span class="d">ready on :3000</span>\n<span class="d">watching for changes…</span>`, 'tail -f deploy.log': `${T.p}tail -f deploy.log\n<span class="d">12:04 upload 94%</span>` };
const t2Cols = (ratio, dir) => dir === 'v' ? [Math.round(120 * ratio / 100), Math.round(120 * (100 - ratio) / 100)] : [Math.round(30 * ratio / 100), Math.round(30 * (100 - ratio) / 100)];
const t2Pane = (s, t, p, i, step) => {
  const fl = `flex:0 0 calc(${t.ratio}% - 3px)`;
  const sz = t2Cols(t.ratio, t.dir), dimv = t.dir === 'v' ? `${sz[i]}×30` : `120×${sz[i]}`;
  return `<div class="x2-pane" data-pane="${p.id}" ${i === 0 && t.panes.length > 1 ? `style="${fl}"` : t.panes.length > 1 ? 'style="flex:1 1 0"' : 'style="flex:1"'}><div class="term" tabindex="0" aria-label="Terminal pane ${i + 1}, ${dimv}">${T2OUT[p.run] || T2OUT['']}</div><div class="x2-ph"><span class="x2-sz mono" data-sz="${i}">${dimv}</span>${t.panes.length > 1 ? `<button type="button" class="ib x2-x ${step === 2 ? 'hot' : ''}" data-a="close:${p.id}" aria-label="Close pane ${i + 1}">✕</button>` : ''}</div></div>`;
};
const t2View = (S, step) => {
  const s = T2(S), t = t2Tab(s); if (step >= 1) t2Ensure(s);
  const two = t.panes.length > 1, d = t.dir || 'v';
  const strip = `<div class="tabs x2-tabs" role="tablist" aria-label="Terminal tabs">${s.tabs.map((x, i) => `<span class="x2-tabw ${i === s.cur ? 'on' : ''}"><button type="button" role="tab" class="x2-tab" aria-selected="${i === s.cur}" data-a="tab:${i}">${e(x.name)}</button>${s.tabs.length > 1 ? `<button type="button" class="x2-tx" data-a="xtab:${i}" aria-label="Close tab ${e(x.name)}">✕</button>` : ''}</span>`).join('')}<button type="button" class="ib x2-plus ${step === 0 ? 'hot' : ''}" data-a="newtab" aria-label="New tab">＋</button></div>`;
  const tool = `<div class="x2-tool"><div class="row">${bb('Split right', 'split:v', step === 0 ? 'primary' : '')}${bb('Split down', 'split:h')}<span class="hint">⌘D · ⇧⌘D</span></div>${step === 1 && two ? `<div class="row">${bb('◀ Narrower', 'nudge:-10')}${bb('Wider ▶', 'nudge:10')}${bb('Even 50/50', 'even')}</div>` : ''}</div>`;
  const sep = two ? `<div class="x2-div ${d}" data-div role="separator" tabindex="0" aria-orientation="${d === 'v' ? 'vertical' : 'horizontal'}" aria-label="Pane divider. Arrow keys resize, Home and End jump to the edges" aria-valuemin="15" aria-valuemax="85" aria-valuenow="${t.ratio}" aria-valuetext="${t.ratio}% first pane"><i></i></div>` : '';
  const panes = `<div class="x2-area ${d}" data-area>${t2Pane(s, t, t.panes[0], 0, step)}${sep}${two ? t2Pane(s, t, t.panes[1], 1, step) : ''}</div>`;
  const confirm = s.ask ? sheetOf('Close this pane?', `<p><span class="mono">${e(s.ask)}</span> is still running. Closing the pane stops it.</p>`, bb('Close and stop it', 'force', 'primary') + bb('Keep it', 'keep')) : '';
  const note = `<p class="hint x2-note" role="status">${e(s.note || (step === 0 ? 'Add a tab with ＋, or split the current one.' : step === 1 ? 'Drag the divider, or focus it and use the arrow keys.' : 'Close a pane with ✕. The neighbour takes the space.'))}</p>`;
  return `<div class="x2">${strip}${tool}${panes}${note}${confirm}</div>`;
};
R['APP-TERM-02'] = ctx => {
  const S = ctx.state, i = ctx.index;
  return lv(ctx, 'x2w', () => t2View(S, i), (a, b, paint, box) => {
    const s = T2(S), t = t2Tab(s); const [k, v] = a.split(':'); s.note = '';
    if (a === 'newtab') { if (s.tabs.length >= 5) { s.note = 'Five tabs is the limit. Close one first.'; return; } s.tabs.push({ id: ++s.seq, name: 'zsh · tab ' + (s.tabs.length + 1), dir: '', ratio: 50, panes: [{ id: ++s.seq, run: '' }] }); s.cur = s.tabs.length - 1; s.note = 'New tab opened in ~/harbour.'; }
    else if (k === 'tab') s.cur = +v;
    else if (k === 'split') { if (t.panes.length >= 2) { s.note = 'Two panes per tab in this mock. Close one to split again.'; return; } t.dir = v; t.ratio = 50; t.panes.push({ id: ++s.seq, run: 'tail -f deploy.log' }); s.note = 'Split ' + (v === 'v' ? 'right' : 'down') + ': a new shell opened in the same folder.'; }
    else if (k === 'nudge') { t.ratio = Math.max(15, Math.min(85, t.ratio + (+v))); }
    else if (a === 'even') t.ratio = 50;
    else if (k === 'xtab') { s.tabs.splice(+v, 1); s.cur = Math.max(0, Math.min(s.cur, s.tabs.length - 1)); s.note = 'Tab closed.'; }
    else if (k === 'close') { const idx = t.panes.findIndex(p => String(p.id) === v); const p = t.panes[idx]; if (p && p.run) { s.ask = p.run; s.askId = p.id; return; } t.panes.splice(idx, 1); t.ratio = 50; s.note = 'Pane closed. The other pane now fills the tab.'; if (!t.panes.length) { s.tabs.splice(s.cur, 1); s.cur = 0; s.note = 'Last pane closed, so the tab closed too.'; } }
    else if (a === 'keep') s.ask = '';
    else if (a === 'force') { const idx = t.panes.findIndex(p => p.id === s.askId); t.panes.splice(idx, 1); s.ask = ''; t.ratio = 50; s.note = 'Stopped “npm run dev” and closed the pane.'; }
    if (!s.tabs.length) { s.tabs.push({ id: ++s.seq, name: 'zsh · harbour', dir: '', ratio: 50, panes: [{ id: ++s.seq, run: '' }] }); s.note += ' A window always keeps one tab.'; s.cur = 0; }
  }, {
    label: ['Drag the divider', 'Close a pane', ''][Math.min(i, 2)],
    setup: (box, paint) => {
      const s = T2(S); let drag = null;
      const setRatio = (r, fin) => { const t = t2Tab(s); t.ratio = Math.max(15, Math.min(85, Math.round(r))); if (Math.abs(t.ratio - 50) <= 2) t.ratio = 50; const p0 = box.querySelector('[data-pane]'), dv = box.querySelector('[data-div]'); if (p0) p0.style.flex = "0 0 calc(" + t.ratio + "% - 3px)"; if (dv) { dv.setAttribute('aria-valuenow', String(t.ratio)); dv.setAttribute('aria-valuetext', t.ratio + '% first pane'); } const sz = t2Cols(t.ratio, t.dir); box.querySelectorAll('[data-sz]').forEach((n, j) => { n.textContent = t.dir === 'v' ? sz[j] + '×30' : '120×' + sz[j]; }); if (fin) { s.note = 'Divider at ' + t.ratio + '%.'; paint(); } };
      box.addEventListener('pointerdown', ev => { const d = ev.target.closest && ev.target.closest('[data-div]'); if (!d) return; ev.preventDefault && ev.preventDefault(); const ar = box.querySelector('[data-area]'); drag = { r: ar.getBoundingClientRect(), v: (t2Tab(s).dir || 'v') === 'v' }; if (d.setPointerCapture) { try { d.setPointerCapture(ev.pointerId); } catch (x) { /* stub */ } } d.classList && d.classList.add('drag'); });
      box.addEventListener('pointermove', ev => { if (!drag) return; const r = drag.r, len = drag.v ? r.width : r.height, pos = drag.v ? ev.clientX - r.left : ev.clientY - r.top; if (len > 0) setRatio(pos / len * 100, false); });
      const end = () => { if (!drag) return; drag = null; setRatio(t2Tab(s).ratio, true); };
      box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
      box.addEventListener('keydown', ev => { const d = ev.target.hasAttribute && ev.target.hasAttribute('data-div'); if (d) { const t = t2Tab(s), v = (t.dir || 'v') === 'v', dec = v ? 'ArrowLeft' : 'ArrowUp', inc = v ? 'ArrowRight' : 'ArrowDown'; let r = null; if (ev.key === dec) r = t.ratio - 5; else if (ev.key === inc) r = t.ratio + 5; else if (ev.key === 'Home') r = 15; else if (ev.key === 'End') r = 85; else if (ev.key === 'Enter') r = 50; if (r != null) { ev.preventDefault(); setRatio(r, false); } } else if (ev.key === 'Escape' && s.ask) { ev.preventDefault(); s.ask = ''; paint(); } else if (ev.target.getAttribute && ev.target.getAttribute('role') === 'tab' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); s.cur = (s.cur + (ev.key === 'ArrowRight' ? 1 : s.tabs.length - 1)) % s.tabs.length; paint(); } });
      box.addEventListener('keyup', ev => { if (ev.target.hasAttribute && ev.target.hasAttribute('data-div') && /^(Arrow|Home|End|Enter)/.test(ev.key || '')) { const t = t2Tab(s); s.note = 'Divider at ' + t.ratio + '%.'; const n = box.querySelector('.x2-note'); if (n) n.textContent = s.note; } });
    }
  });
};

// ===== APP-REMOTE-04: Control Deck =====
const DK_APPS = { Browser: { views: ['Tabs', 'Downloads'], acts: [['New tab', 'new', ''], ['Reload', 'reload', ''], ['Clear history', 'clear', 'confirm']], live: [['Download', 'harbour-report-q3.pdf', 46, 'dl'], ['Page', 'Ferry notes · loaded', 100, '']], opt: 'Show downloads in the top bar' },
  Editor: { views: ['Files', 'Problems'], acts: [['Save all', 'save', ''], ['Format file', 'fmt', ''], ['Discard changes', 'discard', 'confirm']], live: [['Tests', 'crossing.test.ts · 14 of 22', 64, 'tests'], ['Language server', 'idle', 100, '']], opt: 'Show problems count in the top bar' },
  Terminal: { views: ['Sessions', 'Output'], acts: [['New tab', 'newtab', ''], ['Interrupt', 'int', ''], ['Deploy to staging', 'deploy', 'confirm']], live: [['npm run dev', 'ready on :3000', 100, ''], ['deploy.sh', 'uploading 31%', 31, 'up']], opt: 'Show running commands in the top bar' } };
const DK = S => S.dk = S.dk || { open: false, app: 'Browser', view: { Browser: 'Tabs', Editor: 'Files', Terminal: 'Sessions' }, need: [['n1', 'Agent wants to run: npm publish', 'Terminal', 'Publishes to the registry', 'No undo: a published version stays for good', 1], ['n2', 'Agent wants to open fernhill.example/docs', 'Browser', 'Reads one page', 'Undo for 10 minutes: closes the tab', 0]], done: {}, prog: { dl: 46, tests: 64, up: 31 }, log: [], ask: '', opt: { top: true, follow: true, compact: false }, toast: '' };
const dkBadge = s => s.need.filter(n => !s.done[n[0]]).length;
const dkStrip = s => `<div class="strip" role="group" aria-label="Top bar preview"><span class="seg1">${e(s.app)} ▾</span>${dkBadge(s) ? `<span class="seg1 need">Needs You · ${dkBadge(s)}</span>` : ''}<span class="seg1 sp" style="flex:1">${e(DK_APPS[s.app].live[0][0])} ${s.prog[DK_APPS[s.app].live[0][3]] != null ? s.prog[DK_APPS[s.app].live[0][3]] + '%' : ''}</span>${s.opt.top ? `<span class="seg1">${e(DK_APPS[s.app].opt.split(' in ')[0].replace('Show ', ''))}</span>` : ''}<span class="seg1">⏸</span></div>`;
const dkView = (S, step) => {
  const s = DK(S), A = DK_APPS[s.app], ring = k => step === k ? ' x4-ring' : '';
  if (!s.open && step === 0) return `${appbar('Remote', '<span class="chip ok">Connected</span>')}<div class="main"><div class="x4-launch"><b>Control Deck</b><p class="hint">One page for the app in front: what needs you, what is running, and what you can do.</p>${bb('Open Control Deck', 'open', 'primary')}</div></div>`;
  const apps = `<div class="seg" role="tablist" aria-label="App">${Object.keys(DK_APPS).map(k => `<button type="button" role="tab" data-a="app:${k}" aria-selected="${k === s.app}" ${k === s.app ? '' : 'tabindex="-1"'}>${k}</button>`).join('')}</div>`;
  const views = bseg('view', A.views.map(v => [v, v]), s.view[s.app], A.views.join(' or ') + ' view');
  const need = s.need.filter(n => !s.done[n[0]]), done = s.need.filter(n => s.done[n[0]]);
  const needH = `<section class="x4-sec${ring(2)}" aria-label="Needs You"><h4>Needs You <span class="chip ${need.length ? 'warn' : 'ok'}">${need.length}</span></h4>${need.length ? need.map(n => `<div class="rw ${s.app === n[2] || !s.opt.follow ? '' : 'dim'}" style="flex-wrap:wrap"><span class="dot a"></span><div class="g"><b>${e(n[1])}</b><span>${e(n[2])}</span></div><div class="row">${bb('Don’t allow', 'deny:' + n[0])}${bb('Allow once', 'ok:' + n[0], 'primary')}</div><div style="flex-basis:100%">${c4(e(n[1].replace('Agent wants to ', '')), e(n[2]), e(n[3]), e(n[4]), n[5])}</div></div>`).join('') : '<p class="hint">Nothing waiting. New requests appear here and on the top bar.</p>'}${done.map(n => `<div class="rw"><span class="dot g"></span><div class="g"><b>${e(n[1])}</b><span>${e(s.done[n[0]])}</span></div></div>`).join('')}</section>`;
  const liveH = `<section class="x4-sec${ring(3)}" aria-label="Live status"><h4>Live status <span class="hint" role="status" data-upd>${RED() ? 'Updates when you refresh' : 'Updating every second'}</span></h4>${A.live.map((l, i) => `<div class="rw"><span class="dot ${l[2] >= 100 ? 'g' : 'b'}"></span><div class="g"><b>${e(l[0])}</b><span>${e(l[1])}</span>${prog(l[3] && s.prog[l[3]] != null ? s.prog[l[3]] : l[2])}</div><span class="chip" data-pc="${l[3] || ''}">${l[3] && s.prog[l[3]] != null ? s.prog[l[3]] : l[2]}%</span></div>`).join('')}${RED() ? `<div class="row">${bb('Refresh', 'refresh')}</div>` : ''}</section>`;
  const actH = `<section class="x4-sec${ring(4)}" aria-label="Actions"><h4>Actions · ${e(s.app)}</h4><div class="x4-acts">${A.acts.map(a => `<button type="button" class="btn ${a[2] ? 'x4-conf' : ''}" data-a="act:${a[1]}">${e(a[0])}${a[2] ? ' <small>asks first</small>' : ''}</button>`).join('')}</div>${s.log.length ? `<ul class="x4-log" aria-label="Recent actions">${s.log.slice(-3).map(l => `<li>${e(l)}</li>`).join('')}</ul>` : ''}</section>`;
  const optH = `<section class="x4-sec${ring(5)}" aria-label="Options"><h4>Options</h4><label class="row"><input type="checkbox" data-a="opt:top" ${s.opt.top ? 'checked' : ''} aria-label="Show this app in the top bar"> Show this app’s status in the top bar</label><label class="row"><input type="checkbox" data-a="opt:follow" ${s.opt.follow ? 'checked' : ''} aria-label="Follow the active app"> Follow the active app</label><label class="row"><input type="checkbox" data-a="opt:compact" ${s.opt.compact ? 'checked' : ''} aria-label="Compact rows"> Compact rows</label></section>`;
  const sheet = s.ask ? sheetOf(s.ask + '?', `<p>${s.ask === 'Deploy to staging' ? 'This sends data outside your Mac.' : s.ask === 'Discard changes' ? 'Unsaved edits in the open file are lost.' : 'This removes your browsing history on this Mac.'}</p>`, bb('Run it', 'go', 'primary') + bb('Cancel', 'no')) : '';
  return `${appbar('Control Deck', apps, `<span class="chip">${e(s.view[s.app])}</span>`)}<div class="x4 ${s.opt.compact ? 'cmp' : ''}"><div class="x4-row">${views}<span class="hint">${s.opt.follow ? 'Following the active app' : 'Pinned to ' + e(s.app)}</span></div><div class="x4-grid"><div class="x4-col">${needH}${liveH}</div><div class="x4-col">${actH}${optH}</div></div>${dkStrip(s)}</div>${sheet}${s.toast ? toast(e(s.toast)) : ''}`;
};
R['APP-REMOTE-04'] = ctx => {
  const S = ctx.state, i = ctx.index; if (i >= 1) DK(S).open = true;
  return lv(ctx, 'x4w', () => dkView(S, i), (a, b, paint, box) => {
    const s = DK(S); s.toast = ''; const [k, v] = a.split(':');
    if (a === 'open') { s.open = true; s.toast = 'Control Deck opened'; }
    else if (k === 'app') { s.app = v; s.ask = ''; }
    else if (k === 'view') s.view[s.app] = v;
    else if (k === 'ok') { s.done[v] = 'Allowed once just now'; s.toast = 'Allowed once. The desktop row cleared too.'; }
    else if (k === 'deny') { s.done[v] = 'Not allowed just now'; s.toast = 'Not allowed. The agent is told.'; }
    else if (a === 'refresh') { Object.keys(s.prog).forEach(p => { s.prog[p] = Math.min(100, s.prog[p] + 9); }); }
    else if (k === 'act') { const act = DK_APPS[s.app].acts.find(x => x[1] === v); if (act[2]) { s.ask = act[0]; s.askKey = v; return; } s.log.push('Ran ' + act[0] + ' · ' + s.app); s.toast = 'Ran ' + act[0]; }
    else if (a === 'go') { s.log.push('Ran ' + s.ask + ' after confirm · ' + s.app); s.toast = 'Ran ' + s.ask; s.ask = ''; }
    else if (a === 'no') { s.ask = ''; s.toast = 'Cancelled. Nothing ran.'; }
    else if (k === 'opt') { s.opt[v] = !s.opt[v]; s.toast = v === 'top' ? (s.opt.top ? 'Top bar shows this app' : 'Top bar hides this app') : ''; }
  }, {
    label: ['Open Control Deck', 'Pick an app and view', 'Read Needs You', 'Read live status', 'Run an action', 'Change options', ''][Math.min(i, 6)],
    setup: (box, paint) => {
      const s = DK(S); let tm = 0;
      box.addEventListener('keydown', ev => { const t = ev.target; if (t.getAttribute && t.getAttribute('role') === 'tab' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) { ev.preventDefault(); const ks = Object.keys(DK_APPS), j = ks.indexOf(s.app); s.app = ks[(j + (ev.key === 'ArrowRight' ? 1 : 2)) % 3]; paint(); const f = box.querySelector('[role="tab"][aria-selected="true"]'); if (f && f.focus) f.focus(); } else if (ev.key === 'Escape' && s.ask) { ev.preventDefault(); s.ask = ''; paint(); } });
      const tick = () => { tm = 0; if (!box.isConnected || RED()) return; Object.keys(s.prog).forEach(p => { if (s.prog[p] < 100) s.prog[p] = Math.min(100, s.prog[p] + 1); }); box.querySelectorAll('[data-pc]').forEach(n => { const k = n.getAttribute('data-pc'); if (k && s.prog[k] != null) { n.textContent = s.prog[k] + '%'; const bar2 = n.parentNode && n.parentNode.querySelector('.bx-prog i'); if (bar2) bar2.style.width = s.prog[k] + '%'; } }); tm = setTimeout(tick, 1000); };
      if (!RED() && i >= 3) tm = setTimeout(tick, 1000);
    }
  });
};

// ===== APP-REMOTE-09: unpaired, expired or revoked phone =====
const PR9 = ['482-913', '731-204', '905-366'];
const P9 = S => S.p9 = S.p9 || { ci: 0, exp: 540, paired: false, revoked: false, tries: 0, lock: 0, val: PR9[0], err: '', link: 'none', toast: '' };
const p9Code = s => PR9[s.ci % PR9.length];
const p9Clock = n => n <= 0 ? 'expired' : Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
const p9Mac = (s, step) => `<div class="x9-mac"><div class="ab"><span class="ttl">Remote · Pairing</span><span class="sp"></span><span class="chip ok">Connected</span></div><div class="x9-macb"><span class="hint">Code to type on the phone</span><div class="x9-code mono ${s.exp <= 0 ? 'x9-old' : ''}" aria-label="Pairing code ${p9Code(s).split('').join(' ')}" data-code>${p9Code(s)}</div><div class="row"><span class="chip ${s.exp <= 0 ? 'bad' : s.exp < 60 ? 'warn' : ''}" data-exp>${s.exp <= 0 ? 'Code expired' : 'Expires in ' + p9Clock(s.exp)}</span>${bb('Rotate code', 'rotate')}${s.exp > 0 ? bb('Expire it now', 'expire') : ''}</div><b>Paired phones</b>${s.paired ? `<div class="rw"><span class="dot ${s.revoked ? 'r' : 'g'}"></span><div class="g"><b>Sam’s iPhone</b><span>${s.revoked ? 'revoked just now' : 'paired just now'}</span></div>${s.revoked ? '' : bb('Revoke', 'revoke')}</div>` : s.revoked ? '<div class="rw"><span class="dot r"></span><div class="g"><b>Sam’s iPhone</b><span>revoked</span></div></div>' : '<p class="hint">No phone paired yet.</p>'}</div></div>`;
const p9Phone = (s, step) => {
  let inner; const rv = s.revoked || (step === 0 && s.link === 'revoked'), ok = s.paired && !s.revoked;
  if (ok) inner = `<span class="chip ok">Paired</span><b>Welcome back</b><span class="hint">Tapping here acts on the Mac.</span>`;
  else if (rv) inner = `<span class="chip bad">Revoked</span><b>This phone was removed in Mini</b><span class="hint">Ask for a new code on the Mac, then enter it here.</span>${GO(1, 'Enter a new code', 'primary')}`;
  else if (step === 0) inner = s.link === 'expired' ? `<span class="chip warn">Link expired</span><span class="hint">This pairing link is older than 10 minutes.</span>${bb('Enter a code instead', 'entercode', 'primary')}` : `<span class="chip bad">Not paired</span><span class="hint">This link has no token.</span>${bb('Enter a code instead', 'entercode', 'primary')}`;
  else inner = `<b>Enter the code shown in Mini</b><label class="bx-lbl">Pairing code<input class="bx-in mono" data-val value="${e(s.val)}" inputmode="numeric" maxlength="7" autocomplete="one-time-code" aria-label="Pairing code" ${s.lock > 0 ? 'disabled' : ''}></label>${s.err ? `<span class="chip bad x9-err" role="alert">${e(s.err)}</span>` : s.lock > 0 ? '' : `<span class="hint">${s.tries ? 3 - s.tries + ' tries left' : 'Type the 6 digits from the Mac.'}</span>`}${bb(s.lock > 0 ? 'Locked for 30 s' : 'Pair', 'pair', 'primary', s.lock > 0 ? 'disabled' : '')}`;
  return ph(inner, ok ? {} : { tab: ' ' });
};
const p9Seg = (s, step) => step === 0 ? `<div class="row x9-prev"><span class="hint">Preview the phone as</span>${bseg('link', [['none', 'Link without token'], ['expired', 'Expired link'], ['revoked', 'Revoked phone']], s.link, 'Phone state')}</div>` : '';
R['APP-REMOTE-09'] = ctx => {
  const S = ctx.state, i = ctx.index, s0 = P9(S);
  if (i === 2 && !s0.revoked) { s0.paired = true; }
  const build = () => { const s = P9(S); return `<div class="x9">${p9Seg(s, i)}<div class="x9-two"><div class="x9-dev"><span class="hint">Phone</span>${p9Phone(s, i)}</div><div class="x9-dev"><span class="hint">Mac</span>${p9Mac(s, i)}</div></div>${s.toast ? toast(e(s.toast)) : ''}</div>`; };
  return lv(ctx, 'x9w', build, (a, b, paint, box) => {
    const s = P9(S); s.toast = ''; const [k, v] = a.split(':');
    if (k === 'link') { s.link = v; }
    else if (a === 'entercode') { ctx.go(1); return false; }
    else if (a === 'rotate') { s.ci++; s.exp = 540; s.err = ''; s.tries = 0; s.lock = 0; s.val = ''; s.toast = 'New code ' + p9Code(s) + '. The old one stops working.'; }
    else if (a === 'expire') { s.exp = 0; s.toast = 'Code expired'; }
    else if (a === 'revoke') { s.revoked = true; s.toast = 'Sam’s iPhone revoked. It is signed out now.'; }
    else if (a === 'pair') {
      const t = (s.val || '').trim();
      if (s.lock > 0) return;
      if (s.exp <= 0) { s.err = 'That code expired. Ask for a new one on the Mac (Rotate code).'; }
      else if (t !== p9Code(s)) { s.tries++; s.err = 'That code doesn’t match.' + (s.tries >= 3 ? '' : ' ' + (3 - s.tries) + ' tries left.'); if (s.tries >= 3) { s.lock = 30; s.err = 'Too many wrong codes. Locked for 30 seconds.'; if (!RED()) { const lk = () => { s.lock = Math.max(0, s.lock - 1); if (!s.lock) { s.err = ''; s.tries = 0; } if (box.isConnected) { paint(); if (s.lock) setTimeout(lk, 1000); } }; setTimeout(lk, 1000); } } }
      else { s.paired = true; s.revoked = false; s.err = ''; s.tries = 0; s.toast = 'Paired'; ctx.go(2); return false; }
    }
  }, {
    label: ['Enter the code', 'Skip to paired', ''][Math.min(i, 2)],
    setup: (box, paint) => {
      const s = P9(S); let tm = 0;
      box.addEventListener('input', ev => { if (ev.target.hasAttribute && ev.target.hasAttribute('data-val')) { s.val = ev.target.value; s.err = ''; } });
      box.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.hasAttribute && ev.target.hasAttribute('data-val')) { ev.preventDefault(); const b = box.querySelector('[data-a="pair"]'); if (b) b.click(); } });
      const tick = () => { tm = 0; if (!box.isConnected || RED()) return; if (s.exp > 0) { s.exp--; const x = box.querySelector('[data-exp]'); if (x) { x.textContent = s.exp <= 0 ? 'Code expired' : 'Expires in ' + p9Clock(s.exp); if (s.exp <= 0) paint(); } } tm = setTimeout(tick, 1000); };
      if (!RED()) tm = setTimeout(tick, 1000);
    }
  });
};

window.BROWSE_RENDERERS = R;
}
