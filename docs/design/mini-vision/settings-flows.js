/* Mini design hub · Settings page flow renderers. window.SETTINGS_RENDERERS, plus window.SETTINGS_KIT (shared with settings.html). All sample content is fictional. */
{
const ENT = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const e = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ENT[c]);

// ---------------------------------------------------------------- CSS (injected once; hub tokens only)
const CSS = `
.sf-win{display:flex;min-height:390px;font-size:13px;color:var(--ink);text-align:left}
.sf-nav{width:164px;flex:none;padding:10px 8px;background:var(--surface-2);border-right:1px solid var(--hair);display:flex;flex-direction:column;gap:1px;overflow:hidden}
.sf-nav .q{margin:0 2px 8px;padding:6px 9px;border:1px solid var(--hair);border-radius:8px;background:var(--surface);color:var(--muted);font-size:12px}
.sf-nav div{padding:6px 9px;border-radius:7px;color:var(--ink-2);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sf-nav div.on{background:var(--accent-wash);color:var(--accent);font-weight:600}
.sf-main{flex:1;padding:18px clamp(12px,3vw,26px) 16px;display:flex;flex-direction:column;gap:14px;position:relative;min-width:0}
.sf-h{display:grid;gap:2px}.sf-h h3{font-size:19px;letter-spacing:-.02em}.sf-h p{color:var(--muted);font-size:12.5px}
.sf-grp>h4{font:600 11px/1 var(--mono);text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:0 2px 7px}
.sf-grp>p{font-size:12px;color:var(--muted);margin:-3px 2px 8px}
.sf-card{border:1px solid var(--hair);border-radius:11px;background:var(--surface);overflow:hidden}
.sf-row{display:flex;align-items:center;gap:6px 12px;justify-content:space-between;flex-wrap:wrap;padding:10px 13px;border-top:1px solid var(--hair);min-height:46px}
.sf-row:first-child{border-top:0}
.sf-rt{display:grid;gap:1px;min-width:0;flex:1 1 170px}.sf-rt b{font-weight:600;font-size:13px}.sf-rt span{color:var(--muted);font-size:12px}
.sf-rc{display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.sf-row.hl{background:var(--accent-wash);box-shadow:inset 3px 0 0 var(--accent)}
.sf-row.lock .sf-rc{opacity:.5;pointer-events:none}
.sf-row.hide{display:none}
.sf-act{margin-top:auto;display:flex;align-items:center;justify-content:space-between;gap:8px 12px;flex-wrap:wrap;padding-top:4px}
.sf-act .h{font-size:12px;color:var(--muted);flex:1 1 180px}.sf-act .g{display:flex;gap:8px;flex-wrap:wrap}
.sf-tog{width:36px;height:22px;border-radius:99px;border:0;padding:2px;background:var(--hair-2);cursor:pointer;display:inline-flex;align-items:center;flex:none;transition:background .15s}
.sf-tog i{width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.3);transition:transform .15s}
.sf-tog[aria-checked=true]{background:var(--accent)}.sf-tog[aria-checked=true] i{transform:translateX(14px)}
.sf-selc,.sf-inp{min-height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--hair-2);background:var(--surface);color:var(--ink);font:inherit;font-size:12.5px;max-width:100%}
.sf-inp{min-width:0;width:200px}.sf-inp.w{width:100%}.sf-inp.bad{border-color:light-dark(#b3261e,#ff8a80)}
.sf-rng{width:140px;accent-color:var(--accent)}
.sf-chk{display:inline-flex;gap:6px;align-items:center;font-size:12.5px}
.sf-dots{display:inline-flex;gap:6px}.sf-dot{width:20px;height:20px;border-radius:50%;border:2px solid transparent;box-shadow:0 0 0 1px var(--hair-2);cursor:pointer;padding:0}
.sf-dot.on{border-color:var(--surface);box-shadow:0 0 0 2px var(--ink)}
.sf-ov{position:absolute;inset:0;background:rgba(10,12,20,.34);display:grid;place-items:center;padding:14px;z-index:6}
.sf-sheet{width:min(430px,100%);background:var(--surface);border:1px solid var(--hair-2);border-radius:14px;box-shadow:0 24px 60px -12px rgba(0,0,0,.45);padding:16px;display:grid;gap:10px}
.sf-sheet h3{font-size:15px}.sf-sheet p{font-size:12.5px;color:var(--ink-2)}.sf-sheet .bt{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
.sf-toast{position:absolute;top:12px;right:12px;z-index:7;max-width:min(300px,86%);display:flex;gap:9px;align-items:flex-start;padding:10px 12px;border-radius:11px;background:var(--ink);color:var(--bg);font-size:12.5px;box-shadow:0 10px 30px -8px rgba(0,0,0,.45)}
.sf-toast b{display:block;font-size:12.5px}.sf-toast .btn{min-height:26px;padding:0 9px;font-size:12px}
.sf-term{background:#0f1115;color:#d9dce4;font:12px/1.6 var(--mono);padding:14px 15px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;border:1px solid rgba(255,255,255,.08)}
.sf-term .p{color:#7fd4a1}.sf-term .d{color:#8a8f9e}.sf-term .o{color:#7fd4a1}.sf-term .w{color:#f5c26b}.sf-term .x{color:#ff8a80}.sf-term .a{color:#8fb5ff}
.sf-pad{padding:18px clamp(12px,3vw,26px);display:flex;flex-direction:column;gap:14px;min-height:390px}
.sf-chip{display:inline-flex;align-items:center;gap:5px;min-height:24px;padding:0 9px;border-radius:99px;background:var(--surface-2);border:1px solid var(--hair);font-size:12px;color:var(--ink-2)}
.sf-chip.ok{background:var(--ground-wash);color:var(--ground-ink);border-color:transparent}.sf-chip.wn{background:var(--wild-wash);color:var(--wild);border-color:transparent}
.sf-chip.er{background:light-dark(rgba(179,38,30,.1),rgba(255,138,128,.14));color:light-dark(#b3261e,#ff8a80);border-color:transparent}
.sf-chip.ac{background:var(--accent-wash);color:var(--accent);border-color:transparent}
.sf-chip.pick{cursor:pointer;font:inherit;font-size:12px}.sf-chip.pick[aria-pressed=true],.sf-chip.pick.on{background:var(--accent);color:var(--on-accent);border-color:transparent}
.sf-lines{display:grid;gap:0;border:1px solid var(--hair);border-radius:11px;background:var(--surface);overflow:hidden}
.sf-li{display:flex;gap:10px;align-items:center;padding:9px 13px;border-top:1px solid var(--hair);font-size:12.5px}.sf-li:first-child{border-top:0}
.sf-li .g{flex:1;min-width:0}.sf-li .g b{display:block;font-weight:600}.sf-li .g span{color:var(--muted);font-size:12px}
.sf-li .m{color:var(--muted);font-size:12px;font-family:var(--mono)}
.sf-li.hl{background:var(--accent-wash)}
.sf-sd-i{width:26px;height:26px;border-radius:7px;background:var(--surface-2);border:1px solid var(--hair);display:grid;place-items:center;font-size:12px;flex:none}
.sf-note{font-size:12.5px;color:var(--ink-2);padding:9px 12px;border-radius:10px;background:var(--surface-2);border:1px solid var(--hair)}
.sf-note.ac{background:var(--accent-wash);border-color:transparent;color:var(--ink)}
.sf-note.wn{background:var(--wild-wash);border-color:transparent;color:var(--ink)}
/* the shell as a drawing: pv (preview) + sh (shell mock) share tokens that live attributes change */
.pvv{--pb:#fbfbfc;--ps:#eeeff3;--pi:#17181d;--pm:#5f6270;--ph:rgba(0,0,0,.12);--pa:#0a63d6;--pw:linear-gradient(135deg,#9db8f0,#f0b8d0 55%,#f4d99a);--ts:1;--pd:1;background:var(--pb);color:var(--pi)}
.live[data-theme=dark] .pvv{--pb:#1c1d22;--ps:#26272e;--pi:#ececf0;--pm:#a1a3b0;--ph:rgba(255,255,255,.14);--pw:linear-gradient(135deg,#27356e,#5a2a56 55%,#6b4a1e)}
.live[data-accent=violet] .pvv{--pa:#7c3fd6}.live[data-accent=pink] .pvv{--pa:#c4246e}.live[data-accent=red] .pvv{--pa:#d0281f}.live[data-accent=orange] .pvv{--pa:#b04a00}.live[data-accent=green] .pvv{--pa:#1a7a35}.live[data-accent=graphite] .pvv{--pa:#5c5f66}
.live[data-text=small] .pvv{--ts:.9}.live[data-text=large] .pvv{--ts:1.15}.live[data-text=larger] .pvv{--ts:1.3}
.live[data-density=compact] .pvv{--pd:.65}
.live:is([data-contrast=more],[data-contrast=true]) .pvv{--ph:rgba(0,0,0,.6);--pm:#2c2e38}.live:is([data-contrast=more],[data-contrast=true])[data-theme=dark] .pvv{--ph:rgba(255,255,255,.7);--pm:#d6d8e2}
.live[data-tint=orange] .pvv{--ps:#f6e2cc}.live[data-tint=green] .pvv{--ps:#d8eddb}.live[data-tint=blue] .pvv{--ps:#d6e4fa}
.live[data-tint=orange][data-theme=dark] .pvv{--ps:#40301f}.live[data-tint=green][data-theme=dark] .pvv{--ps:#1f3a28}.live[data-tint=blue][data-theme=dark] .pvv{--ps:#1f3050}
.live[data-look=night] .pvv{--pb:#1c1d22;--ps:#26272e;--pi:#ececf0;--pm:#a1a3b0;--ph:rgba(255,255,255,.14);--pa:#c2570a;--pw:linear-gradient(135deg,#27356e,#5a2a56 55%,#6b4a1e)}
.live[data-look=focus] .pvv{--pa:#5c5f66;--pd:.65}.live[data-look=presentation] .pvv{--ts:1.3}
.live[data-lk=glass] .sf-pv .s{background:rgba(255,255,255,.3);backdrop-filter:blur(18px) saturate(1.8);margin:6px;border-radius:12px;border:1px solid rgba(255,255,255,.5)}
.live[data-pack=Night] .pvv{--pb:#15161a;--ps:#1f2026;--pi:#e8e8ee;--pm:#9a9cab;--ph:rgba(255,255,255,.12);--pa:#ffa766;--pw:linear-gradient(135deg,#1c2440,#3a2340)}.live[data-pack=Pearl] .pvv{--pb:#f6f3ee;--ps:#ebe6df;--pa:#8a6f4d;--pw:linear-gradient(135deg,#efe9df,#dcd3c6)}.live[data-pack=Pencil] .pvv{--pb:#fdfdfb;--ps:#f1f1ec;--pi:#2a2a2a;--ph:rgba(0,0,0,.35);--pa:#444;--pw:#e9e9e4}.live[data-pack=Poster] .pvv{--pb:#fff5d6;--ps:#ffd9a0;--pa:#c1272d;--pi:#1b1b1b;--pw:linear-gradient(135deg,#ffd9a0,#ffb4a0)}
.sf-pv{display:flex;height:158px;border:1px solid var(--ph);border-radius:11px;overflow:hidden;font-size:calc(11px*var(--ts));position:relative;background:var(--pw)}
.sf-pv .s{width:36%;flex:none;padding:calc(8px*var(--pd)) 7px;display:grid;gap:calc(3px*var(--pd));align-content:start;background:color-mix(in srgb,var(--ps) 58%,transparent);backdrop-filter:blur(10px);border-right:1px solid var(--ph);overflow:hidden}
.sf-pv .s .r{padding:calc(4px*var(--pd)) 7px;border-radius:5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sf-pv .s .r.on{background:var(--pa);color:#fff;font-weight:600}
.sf-pv .m{flex:1;background:var(--pb);padding:calc(9px*var(--pd)) 11px;display:grid;gap:calc(5px*var(--pd));align-content:start;overflow:hidden}
.sf-pv .m b{font-size:1.1em}.sf-pv .m p{color:var(--pm);margin:0;line-height:1.35}
.sf-pv .m .bt{justify-self:start;padding:calc(3px*var(--pd)) 10px;border-radius:6px;background:var(--pa);color:#fff;font-weight:600}
.sf-pv .m .ln{height:1px;background:var(--ph)}
.sf-pv .m .pulse{width:8px;height:8px;border-radius:50%;background:var(--pa);display:inline-block;margin-right:6px;animation:sf-pulse 1.6s ease-in-out infinite}
.live:is([data-motion=reduced],[data-rm=true]) .sf-pv .m .pulse{animation:none;opacity:.55}
.live[data-transp=reduced] .sf-pv .s,.live[data-transp=true] .sf-pv .s,.live:is([data-contrast=more],[data-contrast=true]) .sf-pv .s{background:var(--ps);backdrop-filter:none}
@keyframes sf-pulse{0%,100%{transform:scale(1);opacity:1}50%{transform:scale(1.5);opacity:.45}}
.sf-sh{display:flex;min-height:380px;position:relative;overflow:hidden;font-size:calc(12px*var(--ts));background:var(--pw)}
.sf-sd{width:150px;flex:none;padding:calc(10px*var(--pd)) 8px;display:flex;flex-direction:column;gap:calc(2px*var(--pd));background:color-mix(in srgb,var(--ps) 62%,transparent);backdrop-filter:blur(12px);border-right:1px solid var(--ph)}
.live:is([data-transp=reduced],[data-transp=true]) .sf-sd,.live:is([data-contrast=more],[data-contrast=true]) .sf-sd{background:var(--ps);backdrop-filter:none}
.sf-si{display:flex;gap:7px;align-items:center;padding:calc(5px*var(--pd)) 8px;border-radius:6px;color:var(--pi);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sf-si i{width:11px;height:11px;border-radius:3px;background:var(--ph);flex:none}.sf-si.on{background:color-mix(in srgb,var(--pa) 16%,transparent);color:var(--pa);font-weight:600}.sf-si.on i{background:var(--pa)}
.sf-si.hl{outline:2px solid var(--pa);outline-offset:-2px}
.sf-mn{flex:1;display:flex;flex-direction:column;background:var(--pb);min-width:0;position:relative}
.sf-bd{display:flex;align-items:center;gap:8px;padding:calc(7px*var(--pd)) 12px;border-bottom:1px solid var(--ph);font-size:.95em}
.sf-bd b{font-weight:600}.sf-bx{margin-left:auto;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}
.sf-bx .c{padding:2px 8px;border-radius:99px;border:1px solid var(--ph);color:var(--pm);font-size:.9em;white-space:nowrap}.sf-bx .c.on{border-color:var(--pa);color:var(--pa)}.sf-bx .c.hl{outline:2px solid var(--pa)}
.sf-bdy{flex:1;padding:12px 14px;color:var(--pi);display:grid;gap:8px;align-content:start;min-height:0}
.sf-bdy p{margin:0;color:var(--pm);line-height:1.4}.sf-bdy h5{font-size:1.15em;margin:0}
.sf-bdy .cardp{border:1px solid var(--ph);border-radius:9px;padding:calc(8px*var(--pd)) 10px;display:grid;gap:3px;background:color-mix(in srgb,var(--pb) 92%,var(--pi))}
.sf-bdy .hlx{outline:2px solid var(--pa);outline-offset:1px;border-radius:8px}
.sf-bdy .btp{justify-self:start;padding:calc(4px*var(--pd)) 11px;border-radius:7px;background:var(--pa);color:#fff;font-weight:600}
.sf-split{display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--ph);flex:1}.sf-split>div{background:var(--pb);padding:10px 12px;display:grid;gap:6px;align-content:start}
.sf-hud{position:absolute;top:36px;right:8px;width:min(330px,calc(100% - 16px));max-height:calc(100% - 44px);overflow:auto;z-index:8;border-radius:14px;padding:11px;background:color-mix(in srgb,var(--surface) 80%,transparent);backdrop-filter:blur(22px) saturate(1.6);border:1px solid var(--hair-2);box-shadow:0 20px 50px -10px rgba(0,0,0,.45);color:var(--ink);font-size:12px;display:grid;gap:9px;font-size:12px;line-height:1.4}
.sf-hud.sheet{position:absolute;top:auto;bottom:0;right:0;left:0;width:auto;max-height:78%;border-radius:18px 18px 0 0}
.sf-hud h5{font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:0 0 5px}
.sf-hud .rw{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.sf-hud .seg button{padding:3px 9px;min-height:24px;font-size:11.5px}
.sf-tile{width:56px;border:1px solid var(--hair-2);border-radius:8px;background:var(--surface);padding:4px;cursor:pointer;display:grid;gap:3px;font-size:10.5px;text-align:center}
.sf-tile i{display:block;height:24px;border-radius:4px;background:linear-gradient(90deg,var(--ps,#ddd) 30%,var(--b2,#fff) 30%)}
.sf-tile[aria-pressed=true]{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.sf-hud .hl-s{outline:2px solid var(--accent);outline-offset:3px;border-radius:8px}
.sf-ph{width:min(252px,100%);margin:0 auto;border:7px solid #17181c;border-radius:34px;background:var(--win-bg);overflow:hidden;min-height:440px;position:relative;display:flex;flex-direction:column;font-size:12px;color:var(--ink)}
.sf-ph::before{content:"";position:absolute;top:6px;left:50%;width:70px;height:18px;margin-left:-35px;border-radius:99px;background:#17181c;z-index:3}
.sf-ph .top{padding:34px 14px 8px;display:flex;justify-content:space-between;align-items:center;font-weight:600}
.sf-ph .bd{flex:1;padding:6px 12px 12px;display:flex;flex-direction:column;gap:8px;min-height:0}
.sf-ph .bar{display:flex;justify-content:space-around;padding:8px 6px 14px;border-top:1px solid var(--hair);background:var(--surface-2);font-size:11px;color:var(--muted)}
.sf-ph .bar .on{color:var(--accent);font-weight:600}
.sf-ph.lk{background:linear-gradient(160deg,#2b3a78,#6b2f64 60%,#8a5a2a);color:#fff}
.sf-ph.lk .top{justify-content:center;flex-direction:column;gap:2px;font-weight:300;font-size:46px;letter-spacing:-.03em;padding-top:42px}.sf-ph.lk .top small{font-size:12px;font-weight:500}
.sf-la{margin:8px 10px;border-radius:16px;padding:10px 12px;background:rgba(255,255,255,.18);backdrop-filter:blur(14px);border:1px solid rgba(255,255,255,.22);display:grid;gap:4px;font-size:12px}
.sf-la b{font-size:12.5px}.sf-la span{opacity:.85}
.sf-two{display:grid;grid-template-columns:1fr 260px;gap:18px;align-items:center;padding:18px clamp(12px,3vw,24px);min-height:390px}
.sf-bub{border-radius:12px;padding:8px 10px;background:var(--surface-2);border:1px solid var(--hair);font-size:12px}.sf-bub.me{background:var(--accent-wash);border-color:transparent}
.sf-kind{display:flex;gap:12px;padding:16px;border-radius:13px;border:1px solid var(--hair-2);background:var(--surface);max-width:580px;margin:auto;box-shadow:0 12px 36px -14px rgba(0,0,0,.3);width:100%}
.sf-kind.err{border-color:light-dark(rgba(179,38,30,.45),rgba(255,138,128,.5))}.sf-kind.warn{border-color:light-dark(rgba(161,92,0,.5),rgba(255,194,102,.5))}.sf-kind.ok{border-color:var(--ground-ink)}
.sf-k-ic{flex:none;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;background:var(--accent);color:var(--on-accent)}
.sf-kind.err .sf-k-ic{background:light-dark(#b3261e,#ff8a80);color:var(--surface)}.sf-kind.warn .sf-k-ic{background:light-dark(#a15c00,#ffc266);color:var(--surface)}.sf-kind.ok .sf-k-ic{background:var(--ground-ink);color:var(--surface)}.sf-kind.lock .sf-k-ic,.sf-kind.pol .sf-k-ic{background:var(--ink);color:var(--bg)}
.sf-k-b{min-width:0;flex:1}.sf-k-b h3{font-size:15px;letter-spacing:-.01em}
.sf-k-b dl{margin:9px 0;display:grid;grid-template-columns:auto 1fr;gap:6px 14px;font-size:13px}
.sf-k-b dt{font:600 10.5px/1.8 var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--muted);white-space:nowrap}.sf-k-b dd{margin:0;color:var(--ink-2)}
.sf-k-agent{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:var(--wild-wash);font-size:12.5px;color:var(--ink);margin-bottom:10px}.sf-k-agent i{font-style:normal;color:var(--wild);font-weight:700}
.sf-k-act{display:flex;gap:8px;flex-wrap:wrap}
.sf-ctx{position:relative;min-height:390px;display:grid;align-content:center;padding:18px clamp(10px,3vw,24px)}
.sf-ctx.dim::before{content:"";position:absolute;inset:0;background:repeating-linear-gradient(135deg,transparent 0 14px,var(--hair) 14px 15px);opacity:.7}.sf-ctx>*{position:relative}
.sf-kbar{display:flex;gap:7px;align-items:center;flex-wrap:wrap}
.sf-gs{filter:grayscale(1)}
.sf-fc{background:#000;color:#fff;border:1px solid #fff;border-radius:6px;padding:10px;display:grid;gap:7px;font-size:12.5px}.sf-fc .sel{background:#1aebff;color:#000;padding:3px 7px}.sf-fc .fr{outline:3px solid #ffff00;padding:3px 7px}.sf-fc .bd{border:1px solid #fff;padding:3px 7px}
.sf-code{font:12px/1.55 var(--mono)}.sf-diff{display:grid;border:1px solid var(--hair);border-radius:9px;overflow:hidden;font:12px/1.6 var(--mono)}.sf-diff div{padding:1px 10px;display:flex;gap:8px}.sf-diff .a{background:light-dark(rgba(23,133,66,.14),rgba(80,200,130,.16))}.sf-diff .r{background:light-dark(rgba(179,38,30,.12),rgba(255,138,128,.15))}.sf-diff b{font-weight:700;min-width:58px}
.sf-tl{display:flex;height:14px;border-radius:7px;overflow:hidden;background:var(--hair)}.sf-tl i{display:block;height:100%;background:var(--ground-ink)}.sf-tl i.x{background:light-dark(#b3261e,#ff8a80)}
.sf-qr{width:156px;height:156px;background:#fff;padding:8px;border-radius:10px;border:1px solid var(--hair-2)}
.sf-ring{outline:3px solid var(--accent);outline-offset:2px;border-radius:7px}
.sf-meter{height:8px;border-radius:5px;background:var(--hair);overflow:hidden}.sf-meter i{display:block;height:100%;background:var(--accent);transition:width .2s}
.sf-grid2{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.sf-lab{font:600 10.5px/1 var(--mono);text-transform:uppercase;letter-spacing:.07em;color:var(--muted)}
.sf-side-by{display:grid;grid-template-columns:1fr 1fr;gap:10px}.sf-side-by>div{display:grid;gap:6px}
.sf-menu{border:1px solid var(--hair-2);border-radius:10px;background:var(--surface);box-shadow:0 14px 34px -10px rgba(0,0,0,.4);padding:4px;display:grid;font-size:12.5px;min-width:190px}.sf-menu div,.sf-menu button{padding:6px 10px;border-radius:6px;display:flex;justify-content:space-between;gap:12px;border:0;background:transparent;text-align:left;cursor:default}.sf-menu .hv,.sf-menu button:hover{background:var(--accent);color:var(--on-accent)}
.sf-menubar{display:flex;justify-content:flex-end;gap:12px;align-items:center;padding:4px 12px;background:var(--win-bar);border-radius:8px;font-size:12px;color:var(--ink-2)}
.sf-qrp{display:grid;grid-template-columns:auto 1fr;gap:16px;align-items:center}
.sf-rad{display:grid;gap:8px}.sf-rad button{display:flex;gap:10px;align-items:flex-start;text-align:left;padding:10px 12px;border-radius:10px;border:1px solid var(--hair-2);background:var(--surface);cursor:pointer}
.sf-rad button[aria-pressed=true]{border-color:var(--accent);background:var(--accent-wash)}.sf-rad b{display:block;font-size:13px}.sf-rad span{font-size:12px;color:var(--muted)}
.sf-rad .rb{width:14px;height:14px;border-radius:50%;border:2px solid var(--hair-2);margin-top:2px;flex:none}.sf-rad button[aria-pressed=true] .rb{border-color:var(--accent);background:radial-gradient(var(--accent) 45%,transparent 50%)}
.fp-scr .btn.danger{color:light-dark(#b3261e,#ff8a80);border-color:light-dark(rgba(179,38,30,.45),rgba(255,138,128,.5))}
@keyframes sf-sl{from{transform:translateX(0)}to{transform:translateX(120px)}}@keyframes sf-fd{from{opacity:.15}to{opacity:1}}.sf-slide{animation:sf-sl 1.6s ease-in-out infinite alternate}.sf-fade{animation:sf-fd 1.6s ease-in-out infinite alternate}
@media (max-width:720px){.sf-nav{display:none}.sf-two{grid-template-columns:1fr}.sf-sd{width:92px}.sf-grid2,.sf-side-by{grid-template-columns:1fr}.sf-qrp{grid-template-columns:1fr}.sf-kind{flex-direction:column}.sf-win{min-height:0}.sf-hud{top:34px}}
@media (max-width:420px){.sf-sd{display:none}.sf-k-b dl{grid-template-columns:1fr}}
`;
if (typeof document !== 'undefined' && document.head && !document.getElementById('sf-css')) {
  const st = document.createElement('style'); st.id = 'sf-css'; st.textContent = CSS; document.head.appendChild(st);
}

// ---------------------------------------------------------------- tiny builders (all return HTML strings; interpolate only trusted text or e()-escaped values)
const nx = (l, c = 'primary') => `<button type="button" class="btn ${c}" data-flow-next>${l}</button>`;
const bk = l => `<button type="button" class="btn" data-flow-back>${l || 'Back'}</button>`;
const gb = (i, l, c = '') => `<button type="button" class="btn ${c}" data-flow-go="${i}">${l}</button>`;
const op = (id, l, c = '') => `<button type="button" class="btn ${c}" data-flow-open="${id}">${l}</button>`;
const A = (l, hint, extra = '') => `<div class="sf-act"><span class="h">${hint || ''}</span><span class="g">${extra}${nx(l)}</span></div>`;
const V = (c, k, d) => { if (c.state[k] === undefined) c.state[k] = d; return c.state[k]; };
const seg = (k, items, cur, lab) => `<div class="seg" role="group" aria-label="${e(lab || k)}" data-seg="${k}">${items.map(i => { const [v, l] = Array.isArray(i) ? i : [i, i]; return `<button type="button" data-v="${e(v)}" aria-pressed="${v === cur}">${l}</button>`; }).join('')}</div>`;
const tog = (k, on, lab) => `<button type="button" class="sf-tog" role="switch" aria-checked="${!!on}" aria-label="${e(lab)}" data-tog="${k}"><i></i></button>`;
const selc = (k, lab, opts, cur) => `<select class="sf-selc" aria-label="${e(lab)}" data-inp="${k}">${opts.map(o => `<option${o === cur ? ' selected' : ''}>${e(o)}</option>`).join('')}</select>`;
const inp = (k, lab, val, ph, cls = '') => `<input class="sf-inp ${cls}" aria-label="${e(lab)}" data-inp="${k}" value="${e(val)}" placeholder="${e(ph || '')}">`;
const rng = (k, lab, v, min = 0, max = 100) => `<input type="range" class="sf-rng" aria-label="${e(lab)}" min="${min}" max="${max}" value="${v}" data-inp="${k}">`;
const chk = (k, lab, on) => `<label class="sf-chk"><input type="checkbox" data-chk="${k}"${on ? ' checked' : ''}> ${lab}</label>`;
const kbd = (...ks) => ks.map(k => `<span class="kbd">${k}</span>`).join(' ');
const chip = (t, c = '') => `<span class="sf-chip ${c}">${t}</span>`;
const btn = (t, c = '', x = '') => `<button type="button" class="btn ${c}" ${x}>${t}</button>`;
const dots = (k, cur, list) => `<span class="sf-dots" role="group" aria-label="${e(k)}">${list.map(([v, col, nm]) => `<button type="button" class="sf-dot${v === cur ? ' on' : ''}" data-pick="${k}:${v}" aria-label="${e(nm)}" aria-pressed="${v === cur}" style="background:${col}"></button>`).join('')}</span>`;
const ACC = [['blue', '#0a63d6', 'Blue'], ['violet', '#7c3fd6', 'Violet'], ['pink', '#c4246e', 'Pink'], ['red', '#d0281f', 'Red'], ['orange', '#b04a00', 'Orange'], ['green', '#1a7a35', 'Green'], ['graphite', '#5c5f66', 'Graphite']];
const H = (t, s) => `<div class="sf-h"><h3>${t}</h3>${s ? `<p>${s}</p>` : ''}</div>`;
const G = (t, rows, sub) => `<section class="sf-grp">${t ? `<h4>${t}</h4>` : ''}${sub ? `<p>${sub}</p>` : ''}<div class="sf-card">${rows}</div></section>`;
const R = (t, s, c, o = {}) => `<div class="sf-row${o.hl ? ' hl' : ''}${o.lock ? ' lock' : ''}${o.cls ? ' ' + o.cls : ''}"${o.w ? ` data-when="${o.w}"` : ''}><div class="sf-rt"><b>${t}</b>${s ? `<span>${s}</span>` : ''}</div><div class="sf-rc">${c || ''}</div></div>`;
const NAV = ['General', 'Shortcuts', 'Appearance', 'Notifications', 'Voice', 'Accounts', 'Models', 'Privacy and data', 'Running', 'Diagnostics', 'Developer', 'Mini Relay', 'Devices', 'About'];
const SW = (g, main, ov = '') => `<div class="sf-win live"><nav class="sf-nav" aria-label="Settings groups"><div class="q">Search settings</div>${NAV.map(n => `<div${n === g ? ' class="on" aria-current="page"' : ''}>${n}</div>`).join('')}</nav><div class="sf-main">${main}${ov}</div></div>`;
const PAD = (main, extra = '') => `<div class="sf-pad live ${extra}">${main}</div>`;
const OV = (title, body, btns, sub) => `<div class="sf-ov"><div class="sf-sheet" role="dialog" aria-label="${e(title)}"><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ''}${body || ''}<div class="bt">${btns}</div></div></div>`;
const TOAST = (t, s, x = '') => `<div class="sf-toast" role="status"><span aria-hidden="true">✓</span><div><b>${t}</b>${s || ''}</div>${x}</div>`;
const TERM = lines => `<div class="sf-term" role="img" aria-label="Terminal output">${lines}</div>`;
const PV = (note, pack) => `<div class="pvv sf-pv" role="img" aria-label="Live preview of Mini"><div class="s"><div class="r on">Dashboard</div><div class="r">Browser</div><div class="r">Notes</div><div class="r">Agent</div></div><div class="m"><b>Weekly plan</b><p><i class="pulse"></i>Agent is drafting the Relay pairing copy.</p><span class="bt">Share</span><div class="ln"></div><p>Review Dusk contrast on Friday.</p></div></div>${note ? `<p class="sf-note" style="margin-top:8px">${note}</p>` : ''}`;
// A mock of the Mini shell. o: on (active sidebar row), side (rows), title, band (html chips), main, over, hl (sidebar row to ring), cls
const SIDE = ['Dashboard', 'Browser', 'Notes', 'Agent', 'Terminal'];
const SH = (o = {}) => `<div class="pvv sf-sh ${o.cls || ''}">${o.nosd ? '' : `<aside class="sf-sd" aria-label="Sidebar">${o.sidehtml || (o.side || SIDE).map(n => `<div class="sf-si${n === o.on ? ' on' : ''}${n === o.hl ? ' hl' : ''}"><i></i>${n}</div>`).join('')}</aside>`}<div class="sf-mn"><div class="sf-bd"><b>${o.title || o.on || 'Mini'}</b><span class="sf-bx">${o.band || ''}</span></div><div class="sf-bdy">${o.main || ''}</div>${o.over || ''}</div></div>`;
const NOTEP = '<h5>Weekly plan</h5><div class="cardp"><b>Mon</b><p>Pairing copy for Relay. Check the QR contrast.</p></div><div class="cardp"><b>Tue</b><p>Dusk rail review with the sidebar team.</p></div>';
// A state card with the Kind Failures anatomy: what happened, what is safe, one thing to do, and the agent's offer.
const K = o => `<div class="sf-kind ${o.t || 'err'}" role="${o.t === 'ok' ? 'status' : 'alert'}"><div class="sf-k-ic" aria-hidden="true">${({ err: '!', warn: '!', ok: '✓', info: 'i', lock: '⚿', pol: '⛔' })[o.t || 'err']}</div><div class="sf-k-b"><h3>${o.h}</h3><dl><dt>What happened</dt><dd>${o.w}</dd><dt>What is safe</dt><dd>${o.s}</dd><dt>One thing to do</dt><dd>${o.d}</dd></dl>${o.a ? `<div class="sf-k-agent"><i>✦</i><span>${o.a}</span></div>` : ''}<div class="sf-k-act">${o.b || ''}</div></div></div>`;
const LV = x => `<div class="live">${x}</div>`;
const CTX = (inner, dim = true) => `<div class="sf-ctx${dim ? ' dim' : ''} live">${inner}</div>`;
const PH = (inner, o = {}) => `<div class="sf-ph${o.lk ? ' lk' : ''} live">${inner}</div>`;
const rowsLi = (arr) => `<div class="sf-lines">${arr.map(r => `<div class="sf-li${r.hl ? ' hl' : ''}">${r.ic ? `<span class="sf-sd-i" aria-hidden="true">${r.ic}</span>` : ''}<div class="g"><b>${r.t}</b>${r.s ? `<span>${r.s}</span>` : ''}</div>${r.m ? `<span class="m">${r.m}</span>` : ''}${r.c || ''}</div>`).join('')}</div>`;
// Deterministic QR-like pattern (a drawing, not a working code)
const QR = (seed = 7) => { let s = seed, cells = ''; const r = () => (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff; const N = 21; for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const fin = (x < 7 && y < 7) || (x > 13 && y < 7) || (x < 7 && y > 13); if (fin) { const lx = x % 14 % 7, ly = y % 14 % 7; const on = lx === 0 || lx === 6 || ly === 0 || ly === 6 || (lx > 1 && lx < 5 && ly > 1 && ly < 5); if (on) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`; } else if (r() > .52) cells += `<rect x="${x}" y="${y}" width="1" height="1"/>`; } return `<svg class="sf-qr" viewBox="-1 -1 23 23" role="img" aria-label="Pairing QR code (drawing)" fill="#111">${cells}</svg>`; };

// ---------------------------------------------------------------- live wiring (segments, switches, inputs, picks, reveals, key capture)
function wire(c) {
  c.after(root => {
    const live = root.querySelector('.live') || root, S = c.state;
    const sync = () => {
      Object.keys(S).forEach(k => { const v = S[k]; if (typeof v === 'string' || typeof v === 'boolean' || typeof v === 'number') { try { live.setAttribute('data-' + k.toLowerCase(), String(v)); } catch (x) {} } });
      root.querySelectorAll('[data-when]').forEach(n => { const [k, vs] = n.getAttribute('data-when').split('='); n.hidden = vs === undefined ? !S[k] : !vs.split('|').includes(String(S[k])); });
      root.querySelectorAll('[data-bind]').forEach(n => { n.textContent = S[n.getAttribute('data-bind')] == null ? '' : String(S[n.getAttribute('data-bind')]); });
    };
    const LK = ['theme', 'accent', 'density', 'text'];
    const setK = (k, v) => { S[k] = v; if (LK.includes(k) && S.look && S.look !== 'custom') { S.look = 'custom'; root.querySelectorAll('[data-pick^="look:"]').forEach(x => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); }); } };
    root.querySelectorAll('[data-seg]').forEach(g => g.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; setK(g.dataset.seg, b.dataset.v); g.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); sync(); }));
    root.querySelectorAll('[data-tog]').forEach(b => b.addEventListener('click', () => { S[b.dataset.tog] = !S[b.dataset.tog]; b.setAttribute('aria-checked', String(!!S[b.dataset.tog])); sync(); }));
    root.querySelectorAll('[data-inp]').forEach(i => i.addEventListener('input', () => { S[i.dataset.inp] = i.value; sync(); }));
    root.querySelectorAll('[data-chk]').forEach(i => i.addEventListener('change', () => { S[i.dataset.chk] = i.checked; sync(); }));
    root.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => { const p = b.dataset.pick, k = p.split(':')[0], v = p.slice(k.length + 1); setK(k, v); root.querySelectorAll('[data-pick]').forEach(x => { if (x.dataset.pick.split(':')[0] === k) { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on)); } }); sync(); }));
    root.querySelectorAll('[data-hide]').forEach(b => b.addEventListener('click', () => { const t = root.querySelector('#' + b.dataset.hide); if (t) t.hidden = true; }));
    root.querySelectorAll('[data-reveal]').forEach(b => b.addEventListener('click', () => { const t = root.querySelector('#' + b.dataset.reveal); if (t) t.hidden = !t.hidden; }));
    root.querySelectorAll('[data-chord]').forEach(box => box.addEventListener('keydown', ev => { if (!ev.key || /^(Shift|Control|Alt|Meta|Tab)$/.test(ev.key)) return; ev.preventDefault(); const mods = [ev.metaKey && '⌘', ev.ctrlKey && '⌃', ev.altKey && '⌥', ev.shiftKey && '⇧'].filter(Boolean); S.chord = mods.concat(ev.key === ' ' ? 'Space' : ev.key.length === 1 ? ev.key.toUpperCase() : ev.key).join(' '); const t = root.querySelector('[data-chordshow]'); if (t) t.textContent = S.chord; }));
    sync();
  });
}
const F = {}, REND = {};
const def = (id, steps, partial) => { F[id] = steps; REND[id] = { partial: !!partial, render: c => { wire(c); const f = F[id][c.index]; return f ? f(c) : null; } }; };

// ================================================================ shared pages for settings flows
const UNDER = (inner, l, h, extra) => `${LV(inner)}<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A(l, h, extra)}</div>`;
const hlRow = (html, on) => on ? html.replace('class="sf-row', 'class="sf-row hl') : html;
const AROW = (c, id) => {
  const th = V(c, 'theme', 'light'), ac = V(c, 'accent', 'blue'), de = V(c, 'density', 'comfortable'), tx = V(c, 'text', 'default'), mo = V(c, 'motion', 'full'), tr = V(c, 'transp', 'system'), co = V(c, 'contrast', 'system'), lk = V(c, 'lk', 'classic'), pk = V(c, 'pack', 'Mini');
  return ({
    look: () => R('Look', 'Classic is the default.', seg('lk', [['classic', 'Classic'], ['glass', 'Liquid Glass']], lk)),
    theme: () => R('Theme', 'Light, dark, or follow your Mac.', seg('theme', [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']], th)),
    motion: () => R('Motion', 'Reduced keeps fades, drops movement.', seg('motion', [['full', 'Full'], ['reduced', 'Reduced']], mo)),
    text: () => R('Text size', 'Scales Mini’s text on this device.', seg('text', [['small', 'Small'], ['default', 'Default'], ['large', 'Large'], ['larger', 'Larger']], tx)),
    pack: () => R('Theme pack', 'Colour and shape sets, yours included.', selc('pack', 'Theme pack', ['Mini', 'Night', 'Shapes', 'Spine', 'Pearl', 'Dial', 'Pencil', 'Poster'], pk)),
    accent: () => R('Accent color', 'Buttons, selection and focus rings.', dots('accent', ac, ACC)),
    density: () => R('Density', 'Compact tightens controls for a mouse.', seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']], de)),
    transp: () => R('Reduce transparency', 'Menus, the palette and glass turn solid.', seg('transp', [['system', 'System'], ['reduced', 'On']], tr)),
    contrast: () => R('Increase contrast', 'Stronger borders and secondary text.', seg('contrast', [['system', 'System'], ['more', 'On']], co))
  })[id]();
};
const APR = (c, ids, hl, o = {}) => SW('Appearance', H('Appearance', 'How Mini looks') + (o.nopv ? '' : PV(o.note)) + G('Look', ids.map(i => hlRow(AROW(c, i), hl === i)).join('')) + (o.extra || '') + (o.act || ''), o.ov || '');
const ALL8 = ['look', 'theme', 'motion', 'text', 'pack', 'accent', 'density', 'transp', 'contrast'];
const NTFP = (c, hl, o = {}) => {
  const on = V(c, 'ntf', true), det = V(c, 'det', true), dnd = V(c, 'dnd', false), ap = ['Notes', 'Browser', 'Agent', 'Terminal'].map(a => R(a, a === 'Agent' ? 'Approvals always show' : '', tog('ap' + a, V(c, 'ap' + a, true), a + ' notifications'), { hl: hl === 'apps' }));
  const tr = [['Agent needs approval', 'trA'], ['A run finished', 'trB'], ['Relay session joined', 'trC'], ['Update available', 'trD']].map(([t, k]) => R(t, '', tog(k, V(c, k, true), t), { hl: hl === 'trig' }));
  return SW('Notifications', H('Notifications', 'Where Mini may interrupt you') + (dnd && o.banner ? `<p class="sf-note wn" data-when="dnd">Do Not Disturb is on until 6:00 pm. Only urgent items pass: approval requests for a run you are watching.</p>` : '') +
    G('On this computer', R('Show on this computer', 'Uses your system notification centre.', tog('ntf', on, 'Show notifications on this computer'), { hl: hl === 'ntf' }) + R('Show details', 'Previews of titles and counts. Content stays sealed.', tog('det', det, 'Show details'), { hl: hl === 'det' }) + R('Follow Do Not Disturb', 'Only urgent items pass while it is on.', tog('dnd', dnd, 'Follow Do Not Disturb'), { hl: hl === 'dnd' })) +
    G('Apps', ap.join('')) + G('Top-bar alerts', tr.join(''), 'Each trigger can light the island or the band.') + (o.act || ''), o.ov || '');
};
const VOP = (c, hl, o = {}) => SW('Voice', H('Voice', 'Talk to Mini and have it talk back') + G('Input', R('Input device', 'Where Mini listens.', selc('mic', 'Input device', ['MacBook Pro Microphone', 'AirPods Pro', 'Studio Display Mic'], V(c, 'mic', 'MacBook Pro Microphone')), { hl: hl === 'mic' })) +
    G('Listening', R('Listening', 'How a turn starts.', seg('lis', [['hold', 'Hold to talk'], ['tap', 'Tap to start'], ['wake', 'Always on']], V(c, 'lis', 'hold')), { hl: hl === 'lis' }) + R('Send after stop', 'Seconds of silence before sending.', rng('snd', 'Send after stop, seconds', V(c, 'snd', 12), 3, 30) + `<span class="mono"><span data-bind="snd">12</span>/10 s</span>`, { hl: hl === 'lis' })) +
    G('Speech', R('Speech engine', 'Spoken replies.', selc('eng', 'Speech engine', ['System voice (Samantha)', 'System voice (Daniel)', 'Off'], V(c, 'eng', 'System voice (Samantha)')) + seg('rate', [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']], V(c, 'rate', 'normal'), 'Rate'), { hl: hl === 'eng' }) +
      R('Noise and echo handling', 'Helps in a busy room or with speakers.', tog('noise', V(c, 'noise', true), 'Noise suppression') + tog('echo', V(c, 'echo', true), 'Echo cancellation'), { hl: hl === 'noise' })) + (o.test || '') + (o.act || ''), o.ov || '');

const HUD = (c, o = {}) => {
  const th = V(c, 'theme', 'light'), ac = V(c, 'accent', 'blue'), de = V(c, 'density', 'comfortable'), tx = V(c, 'text', 'default'), mo = V(c, 'motion', 'full'), lk = V(c, 'look', 'default'), h = k => o.hl === k ? ' class="hl-s"' : '';
  return `<div class="sf-hud${o.sheet ? ' sheet' : ''}" role="dialog" aria-label="Appearance and layout"><div${h('looks')}><h5>Looks</h5><div class="rw">${[['default', 'Default'], ['focus', 'Focus'], ['presentation', 'Presentation'], ['night', 'Night']].map(([v, l]) => `<button type="button" class="sf-chip pick" data-pick="look:${v}" aria-pressed="${lk === v}">${l}</button>`).join('')}${V(c, 'savedLook', '') ? `<button type="button" class="sf-chip pick on" aria-pressed="true">${e(c.state.savedLook)}</button>` : ''}</div></div>
<div><h5>Theme</h5><div class="rw">${[['light', 'Light'], ['dark', 'Dark'], ['system', 'System']].map(([v, l]) => `<button type="button" class="sf-tile" data-pick="theme:${v}" aria-pressed="${th === v}" aria-label="${l} theme"><i style="--ps:${v === 'dark' ? '#2a2b31' : '#e8e8ee'};--b2:${v === 'dark' ? '#1c1d22' : '#fff'}"></i>${l}</button>`).join('')}</div></div>
<div><h5>Accent</h5>${dots('accent', ac, ACC)}</div>
<div><h5>Size and motion</h5><div class="rw">${seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']], de, 'Density')}${seg('text', [['small', 'A'], ['default', 'A+'], ['large', 'A++'], ['larger', 'A+++']], tx, 'Text size')}${seg('motion', [['full', 'Full'], ['reduced', 'Reduced']], mo, 'Motion')}</div><div class="rw" style="margin-top:6px"><span>Reduce transparency</span>${tog('transp', V(c, 'transp', false), 'Reduce transparency')}<span>Increase contrast</span>${tog('contrast', V(c, 'contrast', false), 'Increase contrast')}</div></div>
${o.mid || ''}<div${h('sidebar')}><h5>Sidebar</h5><div class="rw">${seg('side', [['thread', 'Thread'], ['browser', 'Browser'], ['day', 'Day'], ['stacks', 'Stacks']], V(c, 'side', 'thread'), 'Sidebar layout')}</div></div>
<div><h5>Layout</h5><div class="rw"><span class="sf-chip">One pane</span><span class="sf-chip on ac">Two panes</span><span class="sf-chip">Three panes</span><span class="sf-chip">Swap panes</span></div></div>
<div class="rw" style="justify-content:space-between"><span>Edit layout… ${kbd('⌘', '⇧', 'E')}</span><span>All settings…</span></div></div>`;
};
const bandChips = c => `<span class="c" data-when="search">Search ⌘K</span><span class="c on" data-when="relay">● Relay · 1</span><span class="c" data-when="voice">Mic</span><span class="c on" data-when="island">Run 2 of 3</span>`;
const TOPB = (c, hl, act) => { ['search', 'relay', 'voice', 'island'].forEach(k => V(c, k, true)); return SW('Appearance', H('Appearance', 'Top bar') + `<div class="pvv" style="border:1px solid var(--ph);border-radius:10px"><div class="sf-bd"><b>Notes</b><span class="sf-bx">${bandChips(c)}</span></div></div>` + G('Top bar', R('Search entry', 'Shows ⌘K in the band.', tog('search', c.state.search, 'Search entry'), { hl: hl === 3 }) + R('Relay chip', 'Connected sessions at a glance.', tog('relay', c.state.relay, 'Relay chip'), { hl: hl === 3 }) + R('Voice button', 'Hold to talk from the band.', tog('voice', c.state.voice, 'Voice button'), { hl: hl === 3 })) + G('Top-bar island', R('Island', 'Shows what the agent is doing, in the band.', tog('island', c.state.island, 'Island') + btn('Manage'), { hl: hl === 2 })) + A(act[0], act[1])); };
const SIDX = [['Increase contrast', 'Appearance', 'Stronger borders and secondary text'], ['Reduce transparency', 'Appearance', 'Menus, the palette and glass turn solid'], ['Reduce motion', 'Appearance', 'Fades instead of movement'], ['Text size', 'Appearance', 'Scales Mini’s text on this device'], ['Accent color', 'Appearance', 'Buttons, selection and focus rings'], ['Theme', 'Appearance', 'Light, dark or system'], ['Start page', 'General', 'Where Mini opens'], ['Quicklinks', 'General', 'Shortcuts with {query}'], ['Auto-lock', 'Privacy and data', 'Lock after N minutes'], ['Retention', 'Privacy and data', 'How long Mini keeps things'], ['Talk shortcut', 'Voice', 'Hold to talk'], ['Start Mini at login', 'General', 'Background'], ['Verbose logs', 'Diagnostics', 'Turns off after 24 hours'], ['Developer mode', 'Developer', 'Inspect Element'], ['Mini Relay', 'Mini Relay', 'Reach this computer from a phone']];
const hits = q => { q = (q || '').trim().toLowerCase(); const m = q ? SIDX.filter(r => (r[0] + ' ' + r[1] + ' ' + r[2]).toLowerCase().includes(q)) : []; const mark = t => q ? e(t).replace(new RegExp('(' + q.replace(/[^a-z0-9 ]/g, '') + ')', 'ig'), '<mark>$1</mark>') : e(t); return m.length ? m.slice(0, 5).map((r, i) => `<div class="sf-li${i === 0 ? ' hl' : ''}" role="option" id="h${i}" aria-selected="${i === 0}"><div class="g"><b>${mark(r[0])}</b><span>${e(r[1])} · ${mark(r[2])}</span></div></div>`).join('') : `<div class="sf-li"><div class="g"><b>${q ? 'No settings match' : 'Type to search 143 settings'}</b><span>${q ? 'Try a shorter word. Settings search looks at names, groups and help.' : 'Names, groups and help text are searched.'}</span></div></div>`; };
const searchAfter = c => c.after(root => { const i = root.querySelector('input'), b = root.querySelector('.hits'); if (i && b) i.addEventListener('input', () => { c.state.q = i.value; b.innerHTML = hits(i.value); }); });
const SHEETK = (q, ov) => { const T = [['Layout', [['Toggle sidebar', '⌘B'], ['Appearance & layout', '⌘⇧L'], ['Edit layout', '⌘⇧E'], ['Split right', '⌘\\']]], ['Palette', [['Open palette', '⌘K'], ['Search settings', '⌘,'], ['Shortcuts sheet', '⌘/']]], ['Panes', [['Focus pane 1, 2, 3', '⌘1 ⌘2 ⌘3'], ['Close pane', '⌘W'], ['Move focus between panes', '⌃⌥ ←→']]]]; q = (q || '').toLowerCase(); return T.map(([g, rs]) => { const r = rs.filter(x => !q || x[0].toLowerCase().includes(q)); return r.length ? `<div class="sf-lab" style="margin:6px 0 3px">${g}</div>` + r.map(x => `<div class="sf-li" style="padding:5px 4px"><div class="g">${x[0]}</div><span>${kbd(...x[1].split(' '))}</span></div>`).join('') : ''; }).join('') || '<p class="sf-note">No binding matches. Try “split” or “pane”.</p>'; };
const LOOKS = { default: 'Light, blue, comfortable, default text', focus: 'Compact, graphite, quiet sidebar', presentation: 'Light, larger text, reduced motion', night: 'Dark, orange accent' };

// ================================================================ NTF-08, VOI-08, VOI-17, VOI-18
def('NTF-08', [
  c => NTFP(c, null, { act: A('Turn on Do Not Disturb', 'Notifications settings') }),
  c => { c.state.dnd = true; return NTFP(c, 'dnd', { banner: true, act: A('Mute an app', 'Only urgent passes: approvals for a run you are watching.') }); },
  c => { c.state.apBrowser = false; return NTFP(c, 'apps', { act: A('Switch triggers off', 'Browser is muted. Its badges stay; banners and sounds stop.') }); },
  c => { c.state.trB = false; c.state.trC = false; c.state.trD = false; return NTFP(c, 'trig', { act: A('Done', 'Only “Agent needs approval” still lights the island.'), ov: TOAST('Quiet mode set', 'Do Not Disturb, Browser muted, 3 triggers off.') }); }
]);
def('VOI-08', [
  c => VOP(c, null, { act: A('Open Talk shortcut', 'Settings › Voice') }),
  c => SW('Voice', H('Voice', 'Talk shortcut') + G('Shortcut', R('Talk shortcut', 'Hold this anywhere to talk to Mini.', `<span>${kbd('⌥', 'Space')}</span>${btn('Record', 'primary', 'data-flow-next')}`, { hl: true })) + A('Record', 'Click Record, then press the new keys.')),
  c => SW('Voice', H('Voice', 'Talk shortcut') + G('Shortcut', R('Talk shortcut', 'Recording. Press Esc to cancel.', `<span class="sf-inp" tabindex="0" data-chord style="display:inline-flex;align-items:center;min-width:170px;outline:2px solid var(--accent)" aria-label="Press the new shortcut"><span data-chordshow>Press the keys…</span></span>`, { hl: true })) + A('Press ⌘⇧Space', 'Type your own chord, or use the sample.')),
  c => SW('Voice', H('Voice', 'Talk shortcut') + G('Shortcut', R('Talk shortcut', 'A chord needs a modifier: ⌘ ⌃ ⌥ or ⇧. Plain Space would type a space.', `<span>${kbd('⌘', '⇧', 'Space')}</span>${chip('Modifier ✓', 'ok')}`, { hl: true })) + `<p class="sf-note er" style="display:none"></p>` + A('Show how it reads', 'Rejected on its own: “Space” alone, “A” alone.')),
  c => SW('Voice', H('Voice', 'Talk shortcut') + G('How each platform says it', R('macOS', 'Menus and the palette', kbd('⌘', '⇧', 'Space')) + R('Windows', 'Menus and tooltips', kbd('Ctrl', '+', 'Shift', '+', 'Space')) + R('Linux', 'Menus and tooltips', kbd('Ctrl', '+', 'Shift', '+', 'Space')), '⌘ becomes Ctrl; the saved value is the same “Mod+Shift+Space”.') + A('Save', 'Stored once as Mod+Shift+Space.')),
  c => SW('Voice', H('Voice', 'Talk shortcut') + G('Shortcut', R('Talk shortcut', 'Hold this anywhere to talk to Mini.', kbd('⌘', '⇧', 'Space') + btn('Record'))) + A('Done', 'Try it: hold the keys and speak.'), TOAST('Saved', 'Hold ⌘⇧Space to talk.'))
]);
def('VOI-17', [
  c => SW('General', H('General', 'Background') + G('Background', R('Keep Mini running in the background', 'Closing the window keeps services, schedules and Relay going.', tog('bg', V(c, 'bg', true), 'Keep Mini running in the background'), { hl: true }) + R('Start Mini at login', '', tog('login', false, 'Start Mini at login'))) + A('Close the window', 'Background is on.')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: '<span class="c on">● Relay · 1</span>' }) + '<div class="sf-ov" style="background:rgba(10,12,20,.12);place-items:start end"><div class="sf-chip wn">Closing the window… services keep running</div></div>', 'Window closed', 'The red button closes the window, not Mini.'),
  c => PAD(`<div class="sf-menubar" role="img" aria-label="macOS menu bar with the Mini icon"><span>Wi-Fi</span><span>Battery 82 %</span><b class="sf-chip ac">▣ Mini</b><span>Wed 3:14 pm</span></div><div class="sf-grid2"><div class="sf-note"><b>macOS</b><br>Menu bar icon. Click for status, Open Mini, Quit.</div><div class="sf-note"><b>Windows and Linux</b><br>Tray icon (Linux uses the StatusNotifier tray). Same menu, same wording.</div></div>${A('Check services', 'The icon stays so you can open Mini again.')}`),
  c => PAD(H('Background services', 'Running with no window') + rowsLi([{ t: 'Relay', s: 'Reachable from your phone', m: '1 session', ic: '⇄' }, { t: 'Scheduled tasks', s: 'Next: Weekly digest, 9:00 am', m: '3 queued', ic: '◷' }, { t: 'Watchers', s: 'Inbox and files', m: 'running', ic: '◉' }]) + A('Open the icon menu', 'Everything pauses only when you quit.')),
  c => PAD(`<div style="display:flex;justify-content:flex-end"><div class="sf-menu" role="menu"><div>Mini · running</div><div>Open Mini <span>${kbd('⌘', 'O')}</span></div><div>Pause schedules</div><div class="hv">Quit Mini <span>${kbd('⌘', 'Q')}</span></div></div></div><p class="sf-note">Quit stops Relay, scheduled tasks and watchers. Unsaved Editor drafts are kept for next time.</p>${A('Quit Mini', 'The only way to stop background work besides pausing it.')}`)
]);
def('VOI-18', [
  c => SW('General', H('General', 'Background') + G('Background', R('Keep Mini running in the background', '', tog('bg', true, 'Keep running')) + R('Start Mini at login', 'Starts quietly, with no window.', tog('login', false, 'Start Mini at login'))) + A('Turn on Start at login', 'Background settings')),
  c => SW('General', H('General', 'Background') + G('Background', R('Keep Mini running in the background', '', tog('bg', true, 'Keep running')) + R('Start Mini at login', 'macOS asks once in System Settings › Login Items.', tog('login', V(c, 'login', true), 'Start Mini at login'), { hl: true })) + `<p class="sf-note ac" data-when="login">On: Mini opens in the background at login. The window opens when you click the icon.</p>` + A('Log in next time', 'Windows uses the Startup folder; Linux an autostart entry.')),
  c => PAD(`<div class="sf-menubar" role="img" aria-label="Menu bar"><b class="sf-chip ac">▣ Mini</b><span>Wed 8:02 am</span></div>${K({ t: 'ok', h: 'Mini started in the background', w: 'You logged in at 8:02 am.', s: 'Your data was unlocked by the Mac keychain and nothing is shown.', d: 'Click the icon when you want the window.', b: btn('Open Mini', 'primary', 'data-flow-next') })}`)
]);

// ================================================================ SET-01..19
def('SET-01', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: `<span class="c">⌘,</span>` }), 'Open Settings (⌘,)', 'The Settings page opens in this window.'),
  c => SW('General', H('Settings', 'Find any setting') + `<input class="sf-inp w" role="combobox" aria-expanded="false" aria-label="Search settings" placeholder="Search settings">` + G('Groups', NAV.slice(0, 7).map(n => R(n, '')).join('')) + A('Type “contrast”', 'The group list stays below the search field.')),
  c => { const q = V(c, 'q', 'contrast'); searchAfter(c); return SW('General', H('Settings', 'Find any setting') + `<input class="sf-inp w" role="combobox" aria-expanded="true" aria-controls="hits" aria-label="Search settings" value="${e(q)}"><div class="sf-lines hits" id="hits" role="listbox" aria-label="Matching settings">${hits(q)}</div>` + A('See the hits', 'Matches the row name, group and help text.')); },
  c => { const q = V(c, 'q', 'contrast'); return SW('General', H('Settings', 'Find any setting') + `<input class="sf-inp w" role="combobox" aria-expanded="true" aria-label="Search settings" value="${e(q)}"><div class="sf-lines" role="listbox" aria-label="Matching settings"${hits(q).includes('id="h0"') ? ' aria-activedescendant="h0"' : ''}>${hits(q)}</div>` + A('Pick the first hit', '↓ ↑ move, Enter picks. The match count is announced.')); },
  c => APR(c, ['theme', 'motion', 'text', 'accent', 'transp', 'contrast'], 'contrast', { note: 'Scrolled to “Increase contrast” and highlighted for a moment.', ov: TOAST('Increase contrast', 'Appearance › 4 of 6 shown'), act: A('Done', 'The highlight fades after two seconds.') })
]);
def('SET-02', [
  c => SW('General', H('General', 'Start, layout and quick links') + G('Start', R('Start page', ''), '') + A('Change start page', 'General')),
  c => SW('General', H('General', 'Start, layout and quick links') + G('Start', R('Start page', 'What opens first.', selc('start', 'Start page', ['Dashboard', 'Last session', 'Browser', 'Notes'], V(c, 'start', 'Last session')), { hl: true }) + R('Layout mode', 'One surface at a time, or the full workspace.', seg('mode', [['shell', 'Shell'], ['browser', 'Browser'], ['harness', 'Agent'], ['ide', 'Editor'], ['terminal', 'Terminal']], V(c, 'mode', 'shell'), 'Layout mode'), { hl: true }) + R('My layout', 'Keep the edits you made in the layout editor.', tog('mine', V(c, 'mine', true), 'My layout') + btn('Edit layout…') + btn('Revert to original'), { hl: true })) + A('Save', 'Changes apply at once; nothing waits for Save.')),
  c => SW('General', H('General', 'Start, layout and quick links') + G('Start', R('Start page', '', `<b>${e(V(c, 'start', 'Last session'))}</b>`) + R('Layout mode', '', `<b>${e(V(c, 'mode', 'shell'))}</b>`) + R('My layout', '', '<b>On</b>')) + A('Done'), TOAST('Saved', 'Start page: ' + e(c.state.start || 'Last session') + '. Next launch opens there.'))
]);
def('SET-03', [
  c => SW('General', H('General', 'Start, layout and quick links') + G('Start', R('Start page', '', '<b>Last session</b>')) + G('Quicklinks', R('Quicklinks', '3 shortcuts for the palette.', btn('Open'), { hl: true })) + A('Open Quicklinks', 'General › Quicklinks')),
  c => SW('General', H('Quicklinks', 'Type a keyword in ⌘K, then a query') + rowsLi([{ t: 'docs', s: 'https://docs.mini.example/search?q={query}', m: '✓' }, { t: 'mdn', s: 'https://developer.example/search?q={query}', m: '✓' }, { t: 'issues', s: 'https://tracker.example/issues?text={query}', m: '✓' }]) + A('Add a quicklink', '')),
  c => { const n = V(c, 'qn', 'gh'), u = V(c, 'qu', 'https://code.example/search?q='); c.after(root => { const i = root.querySelector('[data-inp=qu]'), t = root.querySelector('.vchip'); const chk = () => { const ok = /^https?:\/\/\S+\{query\}/.test(i.value); t.className = 'sf-chip vchip ' + (ok ? 'ok' : 'wn'); t.textContent = ok ? 'Valid ✓' : 'Add {query} where the search goes'; }; i.addEventListener('input', chk); chk(); }); return SW('General', H('Quicklinks', 'New row') + `<div class="sf-card"><div class="sf-row"><div class="sf-rt"><b>Keyword</b>${inp('qn', 'Quicklink name', n, 'gh')}</div><div class="sf-rt" style="flex:2 1 260px"><b>URL</b>${inp('qu', 'Quicklink URL', u, 'https://…{query}', 'w')}</div><span class="sf-chip vchip wn">Add {query} where the search goes</span></div></div>` + A('Add {query} and save', 'A row saves only when its URL has {query} and starts with https.')); },
  c => SW('General', H('Quicklinks', '4 shortcuts') + rowsLi([{ t: 'docs', m: '✓' }, { t: 'mdn', m: '✓' }, { t: 'issues', m: '✓' }, { t: e(V(c, 'qn', 'gh')), s: e(V(c, 'qu', 'https://code.example/search?q=') + (/\{query\}/.test(c.state.qu || '') ? '' : '{query}')), m: '✓ saved', hl: true }]) + A('Try it in ⌘K'), TOAST('Saved', 'Valid quicklinks are saved as you type.')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov" style="place-items:start center;background:rgba(10,12,20,.2)"><div class="sf-sheet" style="margin-top:20px" role="dialog" aria-label="Command palette"><div class="sf-inp w" style="display:flex;align-items:center"><span>${e(V(c, 'qn', 'gh'))} mini relay</span></div><div class="sf-li hl"><div class="g"><b>Search with ${e(V(c, 'qn', 'gh'))}</b><span>“mini relay” at code.example · opens in a new tab</span></div></div><div class="sf-li"><div class="g"><b>docs mini relay</b><span>Quicklink</span></div></div></div></div>` }), 'Open the result', 'Quicklinks show above web suggestions.')
]);
const HYNOTE = `<p class="sf-note" data-when="os=mac"><b>macOS:</b> needs Input Monitoring (System Settings › Privacy &amp; Security), asked once. A tap on Caps Lock alone can still toggle caps, or send Escape.</p><p class="sf-note" data-when="os=win"><b>Windows:</b> a keyboard hook while Mini runs, no admin rights. It can’t see keys while an administrator app is in front. ⌘ is the Windows key here.</p><p class="sf-note" data-when="os=linux"><b>Linux:</b> X11 uses the XKB option caps:hyper, no permission. Wayland asks through the GlobalShortcuts portal; without it Hyper works only while Mini is in front.</p>`;
const HYK = t => `<span class="sf-chip ok" data-when="lit">${t}</span>`;
def('SET-04', [
  c => SW('General', H('Settings', 'Pick a group') + G('', R('Shortcuts', 'Every action the bar can search, with its key.', chip('New', 'wn') + btn('Open'), { hl: true }) + R('Appearance', 'Looks and themes.'))) + A('Open Shortcuts', 'A page built from the bar’s action catalog, plus the Hyper key.'),
  c => SW('Shortcuts', H('Shortcuts', 'Built from the bar’s action catalog') + G('', R('Find an action', '', inp('sq', 'Find an action', V(c, 'sq', ''), 'pane, agent, room'))) + G('Bar', R('Open the bar', '', kbd('⌘', 'K') + btn('Record')) + R('Change it by pointing', '', kbd('⌘', ',') + btn('Record'))) + G('Voice', R('Talk to Mini (hold)', '', kbd('⌘', '⇧', 'Space') + btn('Record'))) + G('Panes', R('Focus pane 1', '', kbd('⌘', '1')) + R('Split right', '', kbd('⌘', '\\'))) + A('Record a chord', 'An app’s own actions appear here under the app.')),
  c => SW('Shortcuts', H('Shortcuts', 'Recording: Open the bar') + G('Bar', R('Open the bar', 'Press the new chord. Esc cancels.', `<span class="sf-inp" tabindex="0" data-chord style="display:inline-flex;align-items:center;min-width:170px;outline:2px solid var(--accent)" aria-label="Press the new shortcut for Open the bar"><span data-chordshow>Press the keys…</span></span>`, { hl: true }) + R('Talk to Mini (hold)', '', kbd('⌘', '⇧', 'Space'))) + `<div class="sf-act" style="margin-top:0"><span class="h">Conflicts are resolved as you press. Try one the system owns:</span><span class="g">${btn('Press ⌘Space', '', 'data-reveal="sf04-os"')}</span></div><div id="sf04-os" hidden class="sf-note wn"><b>⌘Space</b> is macOS’s key for Spotlight, which gets it first, so Mini would never see it. Mini doesn’t change system keys.<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">${btn('Use Hyper Space instead', 'primary', 'data-flow-next')}${btn('Pick another', '', 'data-hide="sf04-os"')}</div></div>` + A('Use the Hyper key', 'Or record your own chord above.')),
  c => SW('Shortcuts', H('Shortcuts', 'Hyper key') + G('Hyper key', R('Caps Lock is Hyper', '⌃⌥⇧⌘ held together; almost nothing else uses it.', tog('hyper', V(c, 'hyper', true), 'Caps Lock is Hyper'), { hl: true }) + R('Show for', '', seg('os', [['mac', 'macOS'], ['win', 'Windows'], ['linux', 'Linux']], V(c, 'os', 'mac'), 'Platform')) + R('Hold to see', 'Holding Caps Lock lights each Hyper chord on the window.', tog('lit', V(c, 'lit', false), 'Show the Hyper map'))) + `<div data-when="hyper">${HYNOTE}</div>` + `<div class="live" data-when="hyper">${SH({ on: 'Notes', main: NOTEP + `<p style="margin:6px 0 0">${HYK('Hyper 1 · pane 1')} ${HYK('Hyper \\ · split')} ${HYK('Hyper A · agent')}</p>`, band: `<span class="c">Search ⌘K</span>${HYK('Hyper Space')}<span class="c">Mic</span>${HYK('Hyper V')}`, sidehtml: `<div class="sf-si on"><i></i>Weekly plan</div><div class="sf-si"><i></i>Docs</div>${HYK('Hyper R · rooms')}` })}</div>` + A('Check conflicts', 'Turn on Show the Hyper map to see what holding it does.')),
  c => SW('Shortcuts', H('Shortcuts', 'Conflicts, resolved here') + G('Hyper', R('Open the bar', 'Hyper Space is also Launcher Pro’s. Whichever starts first gets it.', seg('res', [['move', 'Move mine to Hyper K'], ['keep', 'Keep both']], V(c, 'res', 'move'), 'Resolve'), { hl: true }) + R('Quick Style', 'No conflict', kbd('Hyper', 'L') + chip('✓', 'ok'))) + `<p class="sf-note ac" data-when="res=move">Open the bar is now <b>Hyper K</b>, clear of Launcher Pro. Undo is in the toast for 10 seconds.</p><p class="sf-note wn" data-when="res=keep">Kept Hyper Space. If Launcher Pro starts first it wins; Mini won’t change another app’s keys.</p>` + A('Done', 'System keys are explained, never taken over.'))
]);
def('SET-05', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: `<span class="c">Help ▾</span>` }), 'Press ⌘/', 'Also in Help › Keyboard shortcuts.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov"><div class="sf-sheet" style="width:min(460px,100%)" role="dialog" aria-label="Keyboard shortcuts"><h3>Keyboard shortcuts</h3><p>Opening…</p></div></div>` }), 'See the groups', 'A sheet over the window.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov"><div class="sf-sheet" style="width:min(460px,100%);max-height:92%;overflow:auto" role="dialog" aria-label="Keyboard shortcuts"><h3>Keyboard shortcuts</h3>${SHEETK('')}</div></div>` }), 'Find a binding', 'Groups follow the shell’s key table.'),
  c => { c.after(root => { const i = root.querySelector('input'), b = root.querySelector('.res'); i.addEventListener('input', () => { b.innerHTML = SHEETK(i.value); }); }); return UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov"><div class="sf-sheet" style="width:min(460px,100%);max-height:92%;overflow:auto" role="dialog" aria-label="Keyboard shortcuts"><h3>Keyboard shortcuts</h3><input class="sf-inp w" aria-label="Find a binding" value="split"><div class="res">${SHEETK('split')}</div></div></div>` }), 'Close', 'Esc closes. Focus returns to the pane.'); },
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Shortcuts closed', 'Focus is back in Notes.') }), 'Done', '')
]);
def('SET-06', [
  c => APR(c, ['look', 'theme', 'motion', 'text', 'pack', 'accent', 'density'], null, { act: A('Choose theme and accent', 'Appearance'), note: 'This is how Mini looks right now.' }),
  c => APR(c, ['theme', 'accent'], 'theme', { note: 'The preview follows each click.', act: A('See it applied', 'Theme: Light, Dark or System. Accent: seven colours tuned for both.') }),
  c => APR(c, ['theme', 'accent'], null, { note: 'Applied to this window, others, and app frames (they get the accent as a message).', ov: TOAST('Applied everywhere', e(V(c, 'theme', 'light')) + ' · ' + e(V(c, 'accent', 'blue'))), act: A('Done') })
]);
def('SET-07', [
  c => APR(c, ['theme', 'text', 'density'], null, { act: A('Change density and text', 'Appearance'), note: 'Comfortable, Default.' }),
  c => APR(c, ['text', 'density'], 'text', { note: 'Small 90 %, Default 100 %, Large 115 %, Larger 130 %. Rows and buttons grow with it.', act: A('Rescale the UI', 'Compact tightens controls for a mouse; touch keeps finger-sized targets.') }),
  c => UNDER(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>' }), 'Done', 'Everything rescales together: sidebar, bands, panes. Set once per device.')
]);
def('SET-08', [
  c => SW('Appearance', H('Appearance', 'How Mini looks') + G('Look', R('Theme', '', '<b>Light</b>')) + G('Sidebar', R('Sidebar layout', 'Thread, Browser, Day or Stacks.', btn('Open'), { hl: true })) + G('Top bar', R('Top-bar island', '', btn('Manage'))) + A('Open Sidebar settings', '')),
  c => { const s = V(c, 'side', 'thread'); const sh = `<div data-when="side=thread"><div class="sf-si"><i></i>Today 9:40 Notes</div><div class="sf-si on"><i></i>10:15 Agent run</div></div><div data-when="side=browser"><div class="sf-si on"><i></i>Docs</div><div class="sf-si"><i></i>Tracker</div></div><div data-when="side=day"><div class="sf-si"><i></i>9 am Standup</div><div class="sf-si on"><i></i>11 am Review</div></div><div data-when="side=stacks"><div class="sf-si on"><i></i>Relay launch</div><div class="sf-si"><i></i>Dusk rail</div></div>`; return SW('Appearance', H('Appearance', 'Sidebar') + `<div class="pvv" style="display:flex;border:1px solid var(--ph);border-radius:10px;overflow:hidden;background:var(--pw);min-height:100px"><aside class="sf-sd" style="width:46%">${sh}</aside><div class="sf-bdy" style="background:var(--pb);flex:1"><h5>Notes</h5><p>The sidebar reshapes around the open app.</p></div></div>` + G('Sidebar', R('Sidebar layout', 'Thread puts stacks on today’s timeline.', seg('side', [['thread', 'Thread'], ['browser', 'Browser'], ['day', 'Day'], ['stacks', 'Stacks']], s, 'Sidebar layout'), { hl: true })) + A('Set color and transparency')); },
  c => SW('Appearance', H('Appearance', 'Sidebar') + PV('') + G('Sidebar', R('Sidebar color', 'Tint the glass.', dots('tint', V(c, 'tint', 'clear'), [['clear', 'transparent', 'Clear'], ['orange', '#ff9500', 'Orange'], ['green', '#34c759', 'Green'], ['blue', '#0a84ff', 'Blue']]), { hl: true }) + R('Sidebar transparency', '0% is opaque; 100% removes the overlay. macOS vibrancy only.', rng('tr', 'Sidebar transparency', V(c, 'tr', 60)) + '<span class="mono"><span data-bind="tr">60</span>%</span>', { hl: true })) + A('Turn on hover reveal', 'Windows and Linux have no vibrancy: the slider is hidden and the sidebar is opaque.')),
  c => SW('Appearance', H('Appearance', 'Sidebar') + G('Sidebar', R('Sidebar', 'Collapse it to a rail for more room.', seg('rail', [['full', 'Expanded'], ['rail', 'Rail']], V(c, 'rail', 'rail'))) + R('Sidebar hover reveal', 'Show it when the pointer rests at the edge.', tog('hov', V(c, 'hov', true), 'Sidebar hover reveal'), { hl: true })) + `<p class="sf-note ac" data-when="hov">Rest the pointer at the left edge for half a second and the sidebar slides over the pane.</p>` + A('Set the detached window sidebar', '')),
  c => SW('Appearance', H('Appearance', 'Sidebar') + G('Sidebar', R('Detached window sidebar', 'What a detached window’s sidebar shows.', seg('det', [['app', 'Current app only'], ['workspace', 'Full workspace']], V(c, 'det', 'app')), { hl: true })) + `<div class="sf-grid2"><div class="sf-note"><b>Current app only</b><br>Notes window: only Notes and its stacks.</div><div class="sf-note"><b>Full workspace</b><br>The whole sidebar follows into the new window.</div></div>` + A('See it live')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, hl: 'Notes', cls: '' }), 'Done', 'Everything in the preview is the real shell; the tint and layout you chose are applied.')
]);
def('SET-09', [
  c => SW('Appearance', H('Appearance', 'How Mini looks') + G('Sidebar', R('Sidebar layout', '', '<b>Thread</b>')) + G('Top bar', R('Top bar options', 'Search, relay chip, voice button.', btn('Open'), { hl: true }), '') + A('Open Top bar options')),
  c => TOPB(c, 1, ['Open island options', 'The band is a live strip.']), c => TOPB(c, 2, ['Toggle entries', 'Island: Manage opens the Library.']), c => TOPB(c, 3, ['See the band', 'Switch each one and the band changes.']),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: bandChips(c) }), 'Done', 'The band updates as you click; nothing waits for Apply.')
]);
def('SET-10', [
  c => SW('Appearance', H('Appearance', 'How Mini looks') + G('Look', R('Look', 'Classic or Liquid Glass.', btn('Open'), { hl: true })) + A('Open Look')),
  c => APR(c, ['look'], 'look', { act: A('Choose', 'Classic is the default.'), note: 'Look is the first row under Appearance.' }),
  c => APR(c, ['look'], 'look', { note: 'Glass previews what this computer can draw: true glass, the frosted sidebar, Mica or a tinted solid, and says which.', act: A('Check this computer', 'Glass fogs by itself when sidebar text would fall below 4.5:1.') }),
  c => { const cap = V(c, 'cap', 'mac26'); return SW('Appearance', H('Appearance', 'Look') + G('Look', R('This computer', 'Pretend to run Mini on…', seg('cap', [['mac26', 'macOS 26'], ['mac14', 'macOS 14'], ['win11', 'Windows 11'], ['linux', 'Linux']], cap, 'Platform'))) + `<div data-when="cap=mac26">${G('Liquid Glass', R('Refraction', '', rng('rf', 'Refraction', 40)) + R('Blur', '', rng('bl', 'Blur', 60)) + R('Specular rim', '', tog('rim', true, 'Specular rim')), 'This group appears only when this Mac supports it.')}</div><div data-when="cap=mac14" class="sf-note ac">Glass stays a choice here, labelled <b>Frosted</b>: the live blur macOS has had for years, without Liquid Glass&rsquo;s refraction. Fog still keeps sidebar text at 4.5:1.</div><div data-when="cap=win11" class="sf-note ac">Glass stays a choice here, labelled <b>Mica</b>: a tint sampled from the wallpaper, not see-through, so no fog is needed.</div><div data-when="cap=linux" class="sf-note ac">Glass stays a choice here, labelled <b>Tinted solid</b>: GNOME doesn&rsquo;t share blur with apps, so Mini draws a solid tinted from the wallpaper and says so.</div>` + A('Done', 'Reduce transparency turns glass into solid cards.')); }
]);
def('SET-11', [
  c => SW('Appearance', H('Appearance', 'How Mini looks') + G('Look', R('Theme', '', '<b>Light</b>') + R('Theme pack', '8 packs, plus yours.', btn('Open'), { hl: true })) + A('Open Theme pack')),
  c => APR(c, ['pack', 'theme'], 'pack', { note: 'Pick a pack; the preview changes with it.', act: A('Add or remove packs', 'Built-in: Night, Shapes, Spine, Pearl, Dial, Pencil, Poster.') }),
  c => APR(c, ['pack'], 'pack', { note: 'A pack is a theme.json: colours, shape and type. It is checked like the built-ins.', extra: G('Your packs', R('Add theme.json…', 'Drop a file or pick one.', btn('Choose file')) + R('Studio Warm (yours)', 'Checked: contrast 4.8:1', btn('Save as file') + btn('Remove'))), act: A('Done', 'A pack that fails a check is listed with the reason and never applied.') })
]);
def('SET-12', [
  c => APR(c, ['theme', 'accent'], null, { nopv: true, extra: G('Per-app looks', R('Per-app looks', '3 apps keep their own look.', btn('Open'), { hl: true })), act: A('Open Per-app looks') }),
  c => SW('Appearance', H('Appearance', 'Per-app looks') + `<p class="sf-note">An app can keep its own accent or Increase contrast. Mini’s own chrome and other apps never change.</p>` + G('', R('Notes', 'Own accent', chip('Green')) + R('Terminal', 'Own accent and contrast', chip('Graphite') + chip('Contrast on')) + R('Reader', 'Own contrast', chip('Contrast on'))) + A('See the list')),
  c => SW('Appearance', H('Appearance', 'Per-app looks') + `<div class="sf-lines"><div class="sf-li" id="pa1"><div class="g"><b>Notes</b><span>Accent: Green</span></div><button type="button" class="btn" data-hide="pa1">Reset</button></div><div class="sf-li" id="pa2"><div class="g"><b>Terminal</b><span>Accent: Graphite · Increase contrast: On</span></div><button type="button" class="btn" data-hide="pa2">Reset</button></div><div class="sf-li" id="pa3"><div class="g"><b>Reader</b><span>Increase contrast: On</span></div><button type="button" class="btn" data-hide="pa3">Reset</button></div></div>` + A('Reset all', 'Reset puts one app back on the global look.')),
  c => SW('Appearance', H('Appearance', 'Per-app looks') + `<div class="sf-lines"><div class="sf-li"><div class="g"><b>Notes</b><span>Accent: Green</span></div><button type="button" class="btn">Reset</button></div><div class="sf-li"><div class="g"><b>Dev Console</b><span>Not installed here. It may be installed in another workspace.</span></div>${chip('Not installed')}<button type="button" class="btn">Reset</button></div></div><div style="display:flex;justify-content:flex-end"><button type="button" class="btn">Reset all</button></div>` + A('Done', 'A look for an app that is not installed does nothing; Reset clears it.'))
]);
def('SET-13', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: `<span class="c">⌘⇧L</span>` }), 'Press ⌘⇧L', 'Anywhere in Mini, including inside an app frame.'),
  c => LV(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>', band: '<span class="c on">● Relay · 1</span>', over: HUD(c) })) + `<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A('Press Esc', 'Every control writes the same setting Appearance does. Nothing waits for Apply.')}</div>`,
  c => UNDER(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>', over: TOAST('Closed', 'Focus is back in Notes. Esc, a click outside or switching windows all close it.') }), 'Done', '')
]);
def('SET-14', [
  c => UNDER(SH({ on: 'Notes', title: 'Notes', main: NOTEP, band: '<span class="c on">App focused</span>' }), 'Press ⌘⇧L', 'An installed app has the focus, not a shell page.'),
  c => LV(SH({ on: 'Notes', main: NOTEP, over: HUD(c, { hl: 'looks', mid: `<div class="hl-s"><h5>This app</h5><div class="rw"><span class="sf-chip ac">Notes</span><span>Own look for Notes only</span></div></div>` }) })) + `<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A('Open “This app”')}</div>`,
  c => LV(SH({ on: 'Notes', main: NOTEP, over: HUD(c, { mid: `<div class="hl-s"><h5>This app · Notes</h5><div class="rw">${dots('appacc', V(c, 'appacc', 'green'), [['global', 'transparent', 'Use global'], ['green', '#1a7a35', 'Green'], ['violet', '#7c3fd6', 'Violet'], ['graphite', '#5c5f66', 'Graphite']])}${seg('appco', [['global', 'Global'], ['system', 'System'], ['more', 'On']], V(c, 'appco', 'more'), 'Increase contrast for this app')}</div></div>` }) })) + `<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A('Look at the panes', 'Mini’s own chrome and other apps keep the global look.')}</div>`,
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-split" style="min-height:230px"><div style="--pa:#1a7a35;outline:2px solid #1a7a35;outline-offset:-3px"><b>Notes</b><p>Green accent, strong borders</p><span class="btp">Share</span></div><div><b>Browser</b><p>Global blue, normal borders</p><span class="btp">Open</span></div></div>` }), 'Reset this app', 'Only Notes’ frames changed.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-split" style="min-height:230px"><div><b>Notes</b><p>Back to the global look</p><span class="btp">Share</span></div><div><b>Browser</b><p>Global blue</p><span class="btp">Open</span></div></div>`, over: TOAST('Notes reset', 'Using the global accent and contrast.') }), 'Done', '')
]);
def('SET-15', [
  c => LV(SH({ on: 'Notes', main: NOTEP, over: HUD(c, { mid: `<div class="hl-s"><h5>Auto</h5><div class="rw">${tog('auto', V(c, 'auto', true), 'Auto')}<span>Auto follows Theme. No rules yet.</span></div></div>` }) })) + `<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A('Add a rule')}</div>`,
  c => PAD(H('New Auto rule', 'When should this Look apply?') + seg('kind', [['time', 'Time'], ['app', 'App'], ['ws', 'Workspace']], V(c, 'kind', 'time'), 'Condition') + `<div class="sf-card" style="margin-top:4px"><div class="sf-row" data-when="kind=time"><div class="sf-rt"><b>From</b>${inp('from', 'From', '19:00', '')}</div><div class="sf-rt"><b>To</b>${inp('to', 'To', '07:00', '')}</div><div class="sf-rt"><b>Days</b><span>Every day</span></div></div><div class="sf-row" data-when="kind=app"><div class="sf-rt"><b>When the focused app is</b>${selc('appn', 'App', ['Terminal', 'Reader', 'Notes'], 'Reader')}</div></div><div class="sf-row" data-when="kind=ws"><div class="sf-rt"><b>When the workspace is</b>${selc('wsn', 'Workspace', ['Personal', 'Acme › Engineering'], 'Acme › Engineering')}</div></div></div>` + A('Choose its Look', 'Time rules use your local clock and cross midnight.')),
  c => PAD(H('New Auto rule', 'Which Look?') + `<div class="sf-rad" role="radiogroup" aria-label="Look">${Object.keys(LOOKS).map(k => `<button type="button" role="radio" aria-checked="${k === 'night'}" aria-pressed="${k === 'night'}" data-pick="alook:${k}"><span class="rb"></span><div><b>${k[0].toUpperCase() + k.slice(1)}</b><span>${LOOKS[k]}</span></div></button>`).join('')}</div>` + A('Save rule', 'Or just a theme: “Dark”.')),
  c => LV(SH({ on: 'Notes', main: NOTEP, cls: '', over: HUD(c, { mid: `<div class="hl-s"><h5>Auto</h5><p style="margin:0">Auto: Night · rule “Evenings” · until 07:00</p><div class="rw"><span>1 rule</span><button type="button" class="sf-chip pick">Edit</button></div></div>` }) })) + `<div class="sf-pad" style="min-height:0;padding:10px 18px 14px">${A('Edit in Settings', 'Your own change pauses Auto; “Resume” turns it back on.')}</div>`,
  c => APR(c, ['theme'], null, { nopv: true, extra: G('Auto rules', R('Evenings', '19:00 – 07:00 → Night', btn('↑') + btn('↓') + btn('Edit') + btn('Delete')) + R('Docs on Reader', 'App: Reader → Light', btn('↑') + btn('↓') + btn('Edit') + btn('Delete'))), act: A('Done', 'Up to 8 rules; the first that holds wins.') })
]);
def('SET-16', [
  c => PAD(H('Looks', 'One click changes the bundle') + `<div class="sf-rad" role="radiogroup" aria-label="Looks">${Object.keys(LOOKS).map(k => `<button type="button" role="radio" aria-checked="${k === V(c, 'look', 'default')}" aria-pressed="${k === c.state.look}" data-pick="look:${k}"><span class="rb"></span><div><b>${k[0].toUpperCase() + k.slice(1)}</b><span>${LOOKS[k]}</span></div></button>`).join('')}</div>` + PV('Theme, accent, density, text, motion and sidebar tint. Never layout, contrast or transparency.') + A('Apply the Look')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>', band: `<span class="c on">Look: ${e(V(c, 'look', 'default'))}</span>`, over: TOAST('Look applied', 'Theme, accent, density, text size, motion and tint all changed together.') }), 'Create my own', 'Your Increase contrast and Reduce transparency stay as they were: access needs, not a style.'),
  c => PAD(H('Save as Look', 'Up to 8 of your own') + `<div class="sf-card"><div class="sf-row"><div class="sf-rt"><b>Name</b>${inp('savedLook', 'Look name', V(c, 'savedLook', 'Studio evening'), 'Name', 'w')}</div>${btn('Save current as Look', 'primary')}</div></div>` + `<div class="rw" style="display:flex;gap:6px;flex-wrap:wrap">${['Default', 'Focus', 'Presentation', 'Night'].map(x => chip(x)).join('')}<span class="sf-chip ac" aria-live="polite"><span data-bind="savedLook">Studio evening</span> ✓</span></div>` + A('Done', 'Saving a name that exists updates that Look.'))
]);
def('SET-17', [
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%"><div class="sf-chip">◂ Window 520 px ▸ drag to narrow</div>${LV(SH({ on: 'Notes', main: NOTEP, nosd: 1 }))}</div>` + A('Press ⌘⇧L', 'Under 720 px the panel becomes a bottom sheet.')),
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%">${LV(SH({ on: 'Notes', main: NOTEP, band: '<span class="c">⌘⇧L</span>', nosd: 1 }))}</div>` + A('Open the sheet', '')),
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%">${LV(SH({ on: 'Notes', main: NOTEP, nosd: 1, over: HUD(c, { sheet: true }) }))}</div>` + A('Change a control', 'Targets stay 40 px or more under touch.')),
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%">${LV(SH({ on: 'Notes', main: NOTEP, nosd: 1, over: HUD(c, { sheet: true, hl: 'looks' }) }))}</div>` + A('Press Esc', 'The panel stays open on resize and navigation.')),
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%">${LV(SH({ on: 'Notes', main: NOTEP, nosd: 1, over: TOAST('Closed', 'Look is ' + e(V(c, 'theme', 'light')) + '.') }))}</div>` + A('Done'))
]);
def('SET-18', [
  c => NTFP(c, null, { act: A('Show on this computer', '') }), c => NTFP(c, 'ntf', { act: A('Show details', 'Your system notification centre decides sound and banners.') }), c => NTFP(c, 'det', { act: A('Follow Do Not Disturb', 'Details show titles and counts only; content stays sealed.') }),
  c => NTFP(c, 'dnd', { banner: true, act: A('Per-app switches') }), c => NTFP(c, 'apps', { act: A('Top-bar alerts') }), c => NTFP(c, 'trig', { act: A('Done', 'Each trigger can light the island or the band.') })
]);
def('SET-19', [
  c => VOP(c, null, { act: A('Pick the input device') }), c => VOP(c, 'mic', { act: A('Set listening') }), c => VOP(c, 'lis', { act: A('Pick the speech engine') }),
  c => VOP(c, 'eng', { act: A('Noise and echo handling') }), c => VOP(c, 'noise', { act: A('Test', 'Both default on; turn them off if your audio sounds thin.') }),
  c => VOP(c, null, { test: G('Test', R('Say something', 'Level and what Mini heard.', `<div class="sf-meter" style="width:140px"><i style="width:62%"></i></div>`) + R('Heard', '', '<b>“Remind me to review Dusk contrast on Friday.”</b>') + R('Speak it back', '', btn('Play reply'))), act: A('Done', 'Nothing is kept: test audio is discarded after the words are read.') })
]);

// ================================================================ SET-20..42 (privacy, system, developer, CLI)
const PRIV = (c, hl, o = {}) => SW('Privacy and data', H('Privacy and data', 'Encrypted on this computer. Only Mini can open it.') + (o.top || '') + G('Protection', R('Protection', 'Unlocked with this Mac’s keychain.', chip('Strong', 'ok'), { hl: hl === 'prot' }) + R('Passphrase', 'Optional. Adds another way to open your data.', btn('Choose a passphrase'), { hl: hl === 'pass' }) + R('Recovery key', 'Saved. Key check 7F2A-91C4', btn('Make a new key'), { hl: hl === 'rec' }), '') + G('What is sealed', R('Chats, memory, terminal text, history, activity', 'Sealed means encrypted on disk and opened only inside Mini.', chip('Sealed', 'ok'), { hl: hl === 'sealed' }), '') + G('Who can receive private content', R('Agents on this computer', 'Titles, counts and ids are always available.', seg('rc1', [['ask', 'Ask me'], ['allow', 'Allow'], ['never', 'Never']], V(c, 'rc1', 'ask'), 'Agents on this computer'), { hl: hl === 'recip' }) + R('Connected apps', '', seg('rc2', [['ask', 'Ask me'], ['allow', 'Allow'], ['never', 'Never']], V(c, 'rc2', 'ask'), 'Connected apps'), { hl: hl === 'recip' }) + R('Org portal', 'Content never leaves without approval.', seg('rc3', [['ask', 'Ask me'], ['never', 'Never']], V(c, 'rc3', 'never'), 'Org portal'), { hl: hl === 'recip' })) + G('Data', R('How long Mini keeps things', 'Older items are deleted once a day.', btn('Change'), { hl: hl === 'ret' }) + R('Delete browsing data', 'Clears history everywhere Mini keeps it.', btn('Delete…'), { hl: hl === 'del' }) + R('Export my data', 'One decrypted file.', btn('Export…'), { hl: hl === 'exp' }) + R('Back up and restore', 'A sealed file; restore adds, never overwrites.', btn('Back up') + btn('Restore'), { hl: hl === 'bak' }) + R('Auto-lock', 'Lock after N minutes idle.', selc('lock', 'Auto-lock', ['Never', '5 minutes', '15 minutes', '1 hour'], V(c, 'lock', '5 minutes')) + btn('Lock now'), { hl: hl === 'lock' }) + R('Presenting mode', 'Widgets and the lock screen redact.', tog('pres', V(c, 'pres', false), 'Presenting mode'), { hl: hl === 'pres' })) + (o.act || ''), o.ov || '');
def('SET-20', [
  c => PRIV(c, null, { act: A('See the status') }),
  c => PRIV(c, 'prot', { act: A('Change who can receive', 'Key in this Mac’s keychain; only Mini can ask for it.') }),
  c => PRIV(c, 'recip', { act: A('Done', 'Content waits for your approval by default.'), ov: TOAST('Saved', 'Org portal: never') })
]);
def('SET-21', [
  c => PRIV(c, null, { act: A('Choose a passphrase') }),
  c => { c.after(root => { const i = root.querySelector('[data-inp=pp]'), m = root.querySelector('.sf-meter i'), t = root.querySelector('.pwl'); const f = () => { const n = i.value.length; m.style.width = Math.min(100, n * 6) + '%'; t.textContent = n < 8 ? 'Too short: at least 8 characters' : n < 14 ? 'Fine for a passphrase' : 'Strong'; }; i.addEventListener('input', f); f(); }); return SW('Privacy and data', H('Choose a passphrase', 'It opens your data if the keychain is ever unavailable.') + G('', R('Passphrase', 'Mini cannot reset it. The recovery key can.', inp('pp', 'Passphrase', V(c, 'pp', 'harbour lamp seven drift'), '', 'w'), { hl: true }) + R('Strength', '', `<div class="sf-meter" style="width:160px"><i></i></div><span class="pwl"></span>`)) + A('Make a new recovery key', 'Never sent anywhere.')); },
  c => PRIV(c, 'rec', { ov: OV('Make a new recovery key?', '', btn('Cancel') + nx('Make new key'), 'The old key stops working at once.'), act: '' }),
  c => SW('Privacy and data', H('Your new recovery key', 'Save it now. Mini cannot show it again.') + `<div class="sf-term" style="font-size:15px;letter-spacing:.06em;text-align:center">KQ7M-2VXD-9R4T-HB3E-W8LA-5NPF</div><div class="sf-kbar">${btn('Show')} ${btn('Copy')} ${btn('Download')}${chk('saved', 'I saved it somewhere safe', false)}</div><p class="sf-note wn">Anyone with this key and your device can read your data. Store it in a password manager or print it.</p>` + A('Done', 'The old key no longer opens anything.'))
]);
def('SET-22', [
  c => PRIV(c, null, { act: A('Open retention') }),
  c => SW('Privacy and data', H('How Mini keeps things', 'Older items are deleted once a day. 0 keeps them until you delete them.') + G('', R('Browsing history', 'Now: until you delete it.', `<span class="mono">0 d</span>`) + R('Agent transcripts', 'Now: 30 days. Default.', `<span class="mono">30 d</span>`, { hl: true }) + R('Audit log', 'Now: 90 days. Set by your organisation.', `<span class="mono">90 d</span>`, { lock: true })) + A('Change transcripts', 'The audit log follows your org’s rule.')),
  c => SW('Privacy and data', H('How Mini keeps things', '') + G('', R('Agent transcripts', 'Delete after…', rng('ret', 'Transcripts, days', V(c, 'ret', 14), 0, 365) + '<b><span data-bind="ret">14</span> days</b>', { hl: true })) + A('Apply', '0 keeps everything.')),
  c => SW('Privacy and data', H('How Mini keeps things', '') + G('', R('Agent transcripts', 'Now: ' + e(V(c, 'ret', 14)) + ' days.', `<span class="mono">${e(c.state.ret)} d</span>`)) + `<p class="sf-note ac">Tonight at 3:00 am Mini deletes 212 transcripts older than ${e(c.state.ret)} days. They cannot be recovered.</p>` + A('Done'), TOAST('Retention saved', 'Applies on the next daily clean-up.'))
]);
def('SET-23', [
  c => PRIV(c, null, { act: A('Open Delete browsing data') }),
  c => PRIV(c, 'del', { act: A('Choose range and kinds', 'Visits by you and by the agent are cleared together.') }),
  c => SW('Privacy and data', H('Delete browsing data', 'Choose what and how far back') + G('', R('Time range', '', seg('rangeb', [['hour', 'Last hour'], ['day', 'Last day'], ['week', 'Last 7 days'], ['all', 'All time']], V(c, 'rangeb', 'all'), 'Time range')) + R('Kinds', '', chk('k1', 'History', true) + chk('k2', 'Cookies', false) + chk('k3', 'Site data', false))) + A('Delete…', 'Passwords and bookmarks are never part of this.')),
  c => PRIV(c, 'del', { ov: OV('Delete all browsing history?', '', btn('Cancel') + nx('Delete history', 'primary'), 'Visits by you and by the agent are deleted. This cannot be undone.') }),
  c => PRIV(c, 'del', { ov: TOAST('Cleared 1,284 visits', 'History is empty. Sealed notes and chats were not touched.'), act: A('Done') })
]);
def('SET-24', [
  c => PRIV(c, null, { act: A('Open Export my data') }),
  c => PRIV(c, 'exp', { act: A('Export…', 'Chats, memory, terminal text, history and activity, as one decrypted file.') }),
  c => PRIV(c, 'exp', { ov: OV('Export my data', `<input class="sf-inp w" type="password" aria-label="Passphrase or recovery key" value="harbour lamp" placeholder="Passphrase or recovery key">`, btn('Cancel') + nx('Export'), 'The file is not encrypted. Enter your passphrase or recovery key to allow it.') }),
  c => PRIV(c, 'exp', { ov: TOAST('Saved mini-export-2026-12-03.json', '38.2 MB in Downloads. This file is readable by anyone: keep it safe.'), act: A('Done') })
]);
def('SET-25', [
  c => PRIV(c, null, { act: A('Open Back up') }),
  c => PRIV(c, 'bak', { ov: TOAST('Backup saved', 'mini-backup-2026-12-03.minibak · 41.7 MB · sealed with your keys'), act: A('Restore later', 'The file is sealed; it opens only with your passphrase or recovery key.') }),
  c => SW('Privacy and data', H('Restore from backup', 'mini-backup-2026-12-03.minibak') + G('Report', R('Added', '12 notes, 3 chats, 41 bookmarks', chip('+56', 'ok')) + R('Skipped', 'Already here with the same id', chip('9')) + R('Changed', 'Nothing was overwritten', chip('0'))) + `<p class="sf-note ac">Restore adds, never overwrites.</p>` + A('Done'))
]);
const LOCK = (v = '') => `<div class="sf-pad" style="align-items:center;justify-content:center;background:linear-gradient(160deg,#243066,#5b2a56)"><div class="sf-sheet" style="text-align:center;color:var(--ink)" role="dialog" aria-label="Mini is locked"><div class="sf-k-ic" style="margin:auto" aria-hidden="true">⚿</div><h3>Mini is locked</h3><p>Sealed content is hidden until you unlock.</p><input class="sf-inp w" type="password" aria-label="Passphrase" placeholder="Passphrase or recovery key" value="${v}"><div class="bt" style="justify-content:center">${btn('Use recovery key')}${nx('Unlock')}</div></div></div>`;
def('SET-26', [
  c => PRIV(c, null, { act: A('Open Auto-lock') }), c => PRIV(c, 'lock', { act: A('Lock now', 'Auto-lock follows idle time; Presenting mode and sleep can lock sooner.') }), c => LOCK()
]);
def('SET-27', [
  c => PRIV(c, null, { act: A('Turn Presenting on') }),
  c => PRIV(c, 'pres', { top: '<p class="sf-note wn">Presenting is on. Titles and counts on widgets are hidden.</p>', act: A('See widgets', 'Turns off by itself when you stop mirroring the screen.') }),
  c => PAD(H('Dashboard', 'Presenting') + `<div class="sf-grid2"><div class="sf-note"><b>Unread mail</b><br><span style="background:var(--ink);color:transparent;border-radius:4px;padding:0 24px">██████</span> <span class="sf-chip">Hidden</span></div><div class="sf-note"><b>Next meeting</b><br><span style="background:var(--ink);color:transparent;border-radius:4px;padding:0 30px">████████</span></div></div><p class="sf-note">Lock screen: <b>no names or counts</b> while presenting.</p>` + A('Choose lock screen content')),
  c => SW('Privacy and data', H('Presenting and the lock screen', 'What shows to an audience') + `<div class="sf-rad" role="radiogroup" aria-label="Lock screen shows">${[['none', 'Nothing', 'Just the lock'], ['titles', 'Titles only', 'No counts or names'], ['counts', 'Counts', '3 notes, 1 approval']].map(([v, t, s]) => `<button type="button" role="radio" aria-checked="${v === 'none'}" aria-pressed="${v === 'none'}" data-pick="lsc:${v}"><span class="rb"></span><div><b>${t}</b><span>${s}</span></div></button>`).join('')}</div>` + A('Done'), TOAST('Saved', 'Lock screen shows what you chose.'))
]);
def('SET-28', [
  c => SW('Running', H('Running', 'Background services and scheduled tasks') + G('', R('Running', 'Nothing here uses your data without a grant.', chip('4 running', 'ok'))) + A('See what runs')),
  c => SW('Running', H('Running', 'Background services and scheduled tasks') + rowsLi([{ t: 'Relay', s: 'Phone and browser sessions', m: 'on', ic: '⇄' }, { t: 'Inbox watcher', s: 'Checks mail every 10 min', m: 'on', ic: '◉' }, { t: 'Weekly digest', s: 'Scheduled task · Notes', m: 'next 9:00', ic: '◷' }, { t: 'Nightly backup', s: 'Scheduled task · Privacy', m: 'next 1:00 am', ic: '◷' }]) + A('Look at when they run')),
  c => SW('Running', H('Running', 'When they run') + rowsLi([{ t: 'Weekly digest', s: 'Mondays 9:00 am. Last run: Mon 9:00 · 12 s', m: 'ok', ic: '◷', hl: true }, { t: 'Nightly backup', s: 'Every day 1:00 am. Last run: today 1:00 · 41 s', m: 'ok', ic: '◷' }, { t: 'Inbox watcher', s: 'Every 10 minutes while Mini is open or in the background', m: 'on', ic: '◉' }]) + A('Pause one')),
  c => SW('Running', H('Running', 'Pause or stop') + rowsLi([{ t: 'Weekly digest', s: 'Paused until you resume', m: 'paused', ic: '◷', c: btn('Resume') }, { t: 'Inbox watcher', s: 'Stopped. It will not start again until you turn it on.', m: 'stopped', ic: '◉', c: btn('Start') }, { t: 'Relay', s: 'Phone and browser sessions', m: 'on', ic: '⇄', c: btn('Pause') + btn('Stop') }]) + A('Done'), TOAST('Paused', 'Weekly digest will not run Monday.'))
]);
def('SET-29', [
  c => SW('Diagnostics', H('Diagnostics', 'Is Mini healthy?') + G('', R('System Monitor', 'CPU, memory, apps and the host in one page.', btn('Open'), { hl: true })) + A('Open System Monitor')),
  c => SW('Diagnostics', H('Diagnostics', 'System Monitor') + `<div class="sf-grid2"><div class="sf-note"><b>Host</b> 0.6 % CPU · 142 MB</div><div class="sf-note"><b>Shell</b> 3 frames · 311 MB</div></div><p class="sf-note wn">If System Monitor is not installed, this page offers it: <button type="button" class="btn">Install System Monitor</button></p>` + A('Copy diagnostics')),
  c => SW('Diagnostics', H('Diagnostics', 'System Monitor') + G('', R('Copy diagnostics', 'Versions, platform, settings flags. Never content.', btn('Copy', 'primary'))) + `<div class="sf-term">mini 1.4.2 (macOS 15.1, arm64)\nhost ok · relay running · portal acme.example reachable\nsettings: lock 5m, motion full, contrast system\ncontent: not included</div>` + A('Done'), TOAST('Copied', 'Paste it into a bug report. It holds no titles or text.'))
]);
def('SET-30', [
  c => SW('Diagnostics', H('Diagnostics', 'Logs') + G('', R('Verbose logs', 'Detailed logs for 24 hours, then off.', tog('vl', V(c, 'vl', false), 'Verbose logs'))) + A('Turn on for 24 hours')),
  c => SW('Diagnostics', H('Diagnostics', 'Logs') + G('', R('Verbose logs', 'On until tomorrow 3:14 pm. Then Mini turns them off by itself.', tog('vl', true, 'Verbose logs'), { hl: true }) + R('Log folder', '~/Library/Logs/Mini', btn('Reveal'))) + A('Reveal log folder', 'Verbose logs never include page text, chats or keys.')),
  c => SW('Diagnostics', H('Diagnostics', 'Logs') + G('', R('Log folder', '~/Library/Logs/Mini', btn('Reveal', 'primary'), { hl: true }) + R('Last 200 lines', 'Secrets removed.', btn('Copy'))) + A('Copy last 200 lines', 'Finder opens on mini.log.'), TOAST('Opened in Finder', 'mini.log · 2.1 MB')),
  c => SW('Diagnostics', H('Diagnostics', 'Logs') + G('', R('Last 200 lines', 'Secrets removed.', btn('Copy'), { hl: true })) + A('Done'), TOAST('Copied 200 lines', 'Tokens and keys were replaced with [removed].'))
]);
def('SET-31', [
  c => SW('About', H('About', 'Mini') + G('', R('About', '', btn('Open'))) + A('Open About')),
  c => SW('About', H('Mini 1.4.2', 'Built Nov 28, 2026 · macOS arm64') + G('', R('Version', '1.4.2 (build 4821)', btn('Copy')) + R('Host', 'mini-host 1.4.2', '') + R('Engine', 'System webview · Chromium pack not installed', '') + R('Updates', 'You are on the latest', chip('Up to date', 'ok'))) + A('See licences')),
  c => SW('About', H('Licences', '186 packages · notices are embedded, no network') + inp('lic', 'Search licences', 'lib', 'Search', 'w') + rowsLi([{ t: 'libwebkit', s: 'LGPL-2.1 · notice', m: '▸' }, { t: 'libsodium', s: 'ISC · notice', m: '▸' }, { t: 'Preact', s: 'MIT · notice', m: '▸' }, { t: 'SQLite', s: 'Public domain', m: '▸' }]) + A('Done'))
]);
def('SET-32', [
  c => SW('Developer', H('Developer', 'For people building apps') + G('', R('Developer mode', 'Inspect Element and dev apps. Off by default.', tog('dev', V(c, 'dev', false), 'Developer mode'))) + A('Turn on')),
  c => SW('Developer', H('Developer', 'For people building apps') + G('', R('Developer mode', 'Your organisation allows developer mode. If it did not, this row would say “Set by your organisation”.', tog('dev', true, 'Developer mode'), { hl: true })) + A('Right-click a page')),
  c => UNDER(SH({ on: 'Browser', main: '<h5>Release notes</h5><p>Right-click anywhere on a page.</p><div class="sf-menu" role="menu"><div>Back</div><div>Copy link</div><div class="hv">Inspect Element</div></div>' }), 'Done', 'Inspect Element appears in page and frame menus only in developer mode.')
]);
def('SET-33', [
  c => SW('Developer', H('Developer', 'For people building apps') + G('', R('Install from file', 'A .minipkg', btn('Choose…')) + R('Link a dev app', 'Live-reloads from a folder', btn('Link…')) + R('Installed versions', '', btn('View'))) + A('Install from file')),
  c => SW('Developer', H('Developer', 'Install from file') + `<div class="sf-ov" style="position:static;background:transparent;min-height:140px"><div style="border:2px dashed var(--hair-2);border-radius:12px;padding:22px;text-align:center;width:100%">Drop <b>notes-plus-0.3.0.minipkg</b> here<br><span class="sf-chip ok" style="margin-top:6px">Signature ok · asks for 2 grants</span></div></div>` + A('Link a dev app', 'Review shows every grant before it installs.')),
  c => SW('Developer', H('Developer', 'Link a dev app') + G('', R('Folder', '', inp('devp', 'Dev app folder', '~/code/pomodoro-app', '', 'w'), { hl: true }) + R('Status', 'Linked · reloads on change', chip('Live', 'ok'))) + A('Read Installed versions')),
  c => SW('Developer', H('Developer', 'Installed versions') + rowsLi([{ t: 'Notes', m: '2.6.0' }, { t: 'Browser', m: '1.9.3' }, { t: 'Pomodoro (dev)', s: 'Linked from ~/code', m: '0.0.1' }, { t: 'Terminal', m: '1.2.0' }]) + A('Copy a terminal command')),
  c => SW('Developer', H('Developer', 'Call an action from a terminal') + `${TERM('<span class="p">$</span> mini call notes.create.v1 \'{"title":"Standup"}\' --as-agent')}` + A('Done', 'Copied. Run it in any terminal on this computer.'), TOAST('Copied', 'mini call notes.create.v1 …'))
]);
def('SET-34', [
  c => SW('General', H('Library › Notes', 'Settings and permissions') + G('', R('Settings', 'This app’s own settings.', btn('Open', '', 'data-flow-next'), { hl: true })) + A('Open Notes settings', 'Also at Settings › Notes when the app has a page.')),
  c => SW('General', H('Notes settings', 'Typed fields from the app’s manifest') + G('', R('Default view', 'enum', selc('dv', 'Default view', ['List', 'Cards', 'Timeline'], 'List')) + R('Autosave seconds', 'number, 2 to 60', inp('as', 'Autosave seconds', '10', '', '')) + R('Spellcheck', 'boolean', tog('sp', true, 'Spellcheck')) + R('Signature', 'string', inp('sg', 'Signature', 'Sent from Mini', '')) + R('Templates', 'json', `<span class="sf-inp" style="display:inline-flex;align-items:center;font-family:var(--mono)">{"weekly":true}</span>`)) + A('Save')),
  c => SW('General', H('Notes settings', '') + G('', R('Default view', '', '<b>List</b>') + R('Autosave seconds', '', '<b>10</b>') + R('Spellcheck', '', '<b>On</b>')) + A('Done'), TOAST('Saved', 'Invalid values are marked and not saved.'))
]);
def('SET-35', [
  c => SW('Privacy and data', H('Privacy and data', 'Who can receive private content') + `<p class="sf-note"><b>Acme IT</b> changed the org policy: agents may not receive private content.</p>` + A('Open Privacy', 'An admin set this in the Portal.')),
  c => SW('Privacy and data', H('Privacy and data', 'Who can receive private content') + G('', R('Agents on this computer', 'Locked', seg('x', [['ask', 'Ask me'], ['never', 'Never']], 'never', 'Agents'), { lock: true }) + R('Connected apps', '', seg('x2', [['ask', 'Ask me'], ['allow', 'Allow']], 'ask', 'Apps'))) + A('Read why', 'The control is disabled; it is not hidden.')),
  c => SW('Privacy and data', H('Privacy and data', 'Who can receive private content') + G('', R('Agents on this computer', `<span class="sf-chip">⚿ Set by your organisation · Acme IT</span>`, seg('x', [['ask', 'Ask me'], ['never', 'Never']], 'never', 'Agents'), { lock: true })) + A('Open the policy note', '')),
  c => SW('Privacy and data', H('Privacy and data', 'Who can receive private content') + G('', R('Agents on this computer', `<span class="sf-chip">⚿ Set by your organisation · Acme IT</span>`, '', { lock: true })) + A('Pick another setting'), `<div class="sf-ov"><div class="sf-sheet" role="dialog" aria-label="Policy note"><h3>Agent access to private content</h3><p><b>Policy area:</b> data protection<br><b>Set by:</b> Acme IT, Nov 14<br><b>Why:</b> Private content may not be sent to model providers outside the company.</p><div class="bt">${nx('Close')}</div></div></div>`),
  c => APR(c, ['theme', 'accent', 'text'], 'theme', { note: 'Settings your organisation does not manage stay yours.', act: A('Done', 'Locked rows say who set them and why.') })
]);
def('SET-37', [
  c => PAD(`<div class="sf-grid2"><div class="sf-note">Window 1100 px wide: group list and page side by side.</div><div class="sf-note ac">Window 390 px wide: one list at a time, with a back button.</div></div>${A('Narrow the window')}`),
  c => PH(`<div class="top"><b>Settings</b></div><div class="bd">${['General', 'Appearance', 'Notifications', 'Voice', 'Privacy and data', 'Mini Relay'].map(n => `<div class="sf-li"><div class="g"><b>${n}</b></div><span class="m">›</span></div>`).join('')}</div><div class="bar"><span>${nx('Open Appearance', 'primary')}</span></div>`),
  c => PH(`<div class="top"><button type="button" class="btn ghost" data-flow-back>‹ Settings</button><b>Appearance</b><span></span></div><div class="bd">${R('Theme', '', seg('t', ['Light', 'Dark'], 'Light', 'Theme'))}${R('Text size', '', '<b>Default</b>')}${R('Density', '', '<b>Comfortable</b>')}</div><div class="bar"><span class="on">${nx('Done', 'primary')}</span></div>`)
]);
def('SET-38', [
  c => APR(c, ['theme', 'motion', 'transp', 'contrast'], null, { act: A('Find the three switches'), note: 'Motion, transparency and contrast live together.' }),
  c => APR(c, ['motion', 'transp', 'contrast'], 'motion', { note: 'Each setting also follows your system until you override it.', act: A('Turn them on') }),
  c => PAD(H('What changed', 'Same window, before and after') + `<div class="sf-side-by"><div><span class="sf-lab">Before</span><div class="live" data-theme="light">${PV('')}</div></div><div><span class="sf-lab">After</span><div class="live" data-motion="reduced" data-transp="reduced" data-contrast="more">${PV('Blur is opaque, hairlines are stronger, the pulse is still.')}</div></div></div>` + A('Done', 'Motion becomes fades; Mini stays alive without moving.'))
]);
def('SET-39', [
  c => PAD(`${TERM('<span class="p">$</span> mini serve')}<p class="sf-note">Run Mini with no window, for a server, a container or a second screen.</p>` + A('Run it', '')),
  c => PAD(`${TERM('<span class="p">$</span> mini serve\n<span class="o">✓</span> host listening on 127.0.0.1:7410\n<span class="d">  data  ~/.mini · 6 apps loaded</span>\n<span class="d">  token printed once: open the link below</span>')}` + A('Open in a browser')),
  c => PAD(`<div class="win" style="max-width:640px;margin:auto"><div class="win-bar"><span class="lights"><i></i><i></i><i></i></span><span class="title">127.0.0.1:7410</span></div>${LV(SH({ on: 'Notes', main: NOTEP }))}</div>` + A('Open a page', 'The same shell, in any browser.')),
  c => PAD(`<div class="sf-note wn"><b>Pages open in an embedded frame.</b> Without a native window, the Browser app shows sites in an iframe. Sites that forbid framing show “This site does not allow embedding” with an Open in a new tab link.</div>${K({ t: 'info', h: 'This page cannot be embedded', w: 'docs.example sends X-Frame-Options: deny.', s: 'Nothing was loaded and your session is untouched.', d: 'Open it in its own tab.', b: btn('Open in a new tab', 'primary', 'data-flow-next') })}`)
]);
def('SET-40', [
  c => PAD(`${TERM('<span class="p">$</span> mini call notes.create.v1 \'{"title":"Standup"}\' --as-agent')}` + A('Run it', 'Talks to this computer’s host. No network.')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov" style="background:rgba(10,12,20,.18);place-items:start end"><div class="sf-sheet" role="alertdialog" aria-label="Approval"><h3>Terminal wants to create a note</h3><p>notes.create.v1 as the agent · title “Standup”</p><div class="bt">${btn('Don’t allow')}${nx('Allow once')}</div></div></div>` }), 'Allow once', 'The terminal waits and prints “waiting for approval”.'),
  c => PAD(`${TERM('<span class="p">$</span> mini call notes.create.v1 … --as-agent\n<span class="d">waiting for approval in Mini…</span>\n<span class="o">✓</span> approved\n{ "id": "n_9f3a", "title": "Standup", "createdBy": "agent:cli" }')}` + A('Done', 'A denial prints “denied” and exits 2.'))
]);
def('SET-41', [
  c => PAD(`${TERM('<span class="p">$</span> mini logs --tail 6\n<span class="d">15:12:01</span> host ready 127.0.0.1:7410\n<span class="d">15:12:03</span> relay starting\n<span class="d">15:12:09</span> portal acme.example ok\n<span class="d">15:13:44</span> request notes.create.v1 granted\n<span class="d">15:13:51</span> run r_42 finished')}<p class="sf-note">Or open Settings › Diagnostics › Copy last 200 lines.</p>` + A('Check for secrets')),
  c => PAD(`${TERM('<span class="d">15:13:44</span> auth header [removed]\n<span class="d">15:13:44</span> token=<span class="w">[removed]</span>\n<span class="d">15:13:45</span> path /Users/[user]/Notes')}<p class="sf-note ac">Tokens, keys and your user name are replaced before the lines leave the log.</p>` + A('Send with a bug report')),
  c => PAD(K({ t: 'ok', h: 'Log ready to attach', w: 'Last 200 lines, 14 KB.', s: 'Secrets and your user name are already removed; no page text or chat content is in it.', d: 'Attach it to your bug report.', b: btn('Copy', 'primary', 'data-flow-next') + btn('Save as file') }))
]);
def('SET-42', [
  c => PAD(`${TERM('<span class="p">$</span> mini portal --seed-demo\n<span class="o">✓</span> Acme demo seeded\n  admin@acme.example   <span class="w">Mini-demo-4821</span>\n  dev@acme.example     <span class="w">Mini-demo-1177</span>\n<span class="d">shown once · store them now</span>')}` + A('Connect a portal')),
  c => SW('Accounts', H('Accounts', 'Connect a portal') + G('', R('Portal address', '', inp('purl', 'Portal address', 'http://127.0.0.1:8750', '', 'w'), { hl: true })) + A('Sign in as admin')),
  c => SW('Accounts', H('Accounts', 'Sign in') + G('', R('Email', '', inp('em', 'Email', 'admin@acme.example', '')) + R('Password', 'Typed here; never stored by the page.', '<input class="sf-inp" type="password" aria-label="Password" value="demo-password">')) + A('Switch to Acme', 'This is the demo org: nothing real.')),
  c => PAD(`<div class="sf-menu" role="menu" style="min-width:280px"><div>● Personal</div><div class="hv">Acme › Engineering › Mini 1.4 <span>✓</span></div><div>Acme › Design › Dusk</div></div>${K({ t: 'info', h: 'Acme › Engineering › Mini 1.4', w: 'You switched workspaces.', s: 'Your personal workspace is separate and untouched.', d: 'Open the Library to see the org’s required apps.', b: btn('Done', 'primary', 'data-flow-next') })}`)
]);

// ================================================================ SYN: Relay, environments, hand-off, mobile
const RLY = (main, ov) => SW('Mini Relay', H('Mini Relay', 'Reach this computer from your phone or any browser') + main, ov || '');
const RSTAT = (on) => G('Status', R('Relay', on ? 'Running · quick tunnel · 1 session' : 'Not running', chip(on ? 'Connected' : 'Off', on ? 'ok' : '')) );
const radc = (k, cur, items) => `<div class="sf-rad" role="radiogroup" aria-label="${e(k)}">${items.map(([v, t, s]) => `<button type="button" role="radio" aria-checked="${v === cur}" aria-pressed="${v === cur}" data-pick="${k}:${v}"><span class="rb"></span><div><b>${t}</b><span>${s}</span></div></button>`).join('')}</div>`;
const PHB = (t, body, bar) => PH(`<div class="top"><b>${t}</b><span class="sf-chip ok">● Mac</span></div><div class="bd">${body}</div><div class="bar">${bar || '<span class="on">Remote</span><span>Notes</span><span>Agent</span><span>More</span>'}</div>`);
const DEVROWS = (extra) => rowsLi([{ t: 'Vinny’s iPhone', s: 'Paired Dec 1 · last seen 2 s ago', m: 'online', ic: '▯', c: btn('Forget') }, { t: 'Studio iPad', s: 'Paired Nov 20 · last seen yesterday', m: 'offline', ic: '▭', c: btn('Forget') }].concat(extra || []));
def('SYN-01', [
  c => RLY(RSTAT(false) + A('Choose your connection', 'Relay lets a phone or browser reach Mini on this computer.')),
  c => RLY(G('Connection', radc('conn', V(c, 'conn', 'quick'), [['quick', 'Quick tunnel', 'A temporary address. No account. Changes when Mini restarts.'], ['named', 'Named tunnel', 'Your own hostname on Cloudflare DNS. Stays the same.'], ['lan', 'This network only', 'No tunnel. Phones on the same Wi-Fi.']])) + `<div class="sf-grp" data-when="conn=named"><div class="sf-card">${R('Hostname', '', inp('host', 'Public hostname', 'mini.studio.example', '', ''))}${R('DNS protocol', 'Auto picks the fastest that works.', selc('dns', 'DNS protocol', ['Auto', 'UDP', 'TCP', 'DoH', 'HTTP/3'], 'Auto'))}</div></div>` + A('Test the connection', 'System DNS is never changed.')),
  c => RLY(G('Connection test', rowsLi([{ t: 'Reach relay', s: 'edge.relay.example', m: '84 ms', c: chip('✓', 'ok') }, { t: 'TLS and certificate', m: 'ok', c: chip('✓', 'ok') }, { t: 'Round trip to this computer', m: '131 ms', c: chip('✓', 'ok') }, { t: 'Tunnel protocol', s: 'QUIC; HTTP/2 as fallback', m: 'auto' }])) + A('Save', 'Nothing is public until you pair a device.')),
  c => RLY(RSTAT(true) + A('Done'), TOAST('Relay saved', 'Quick tunnel is running. Next: pair a phone.'))
]);
def('SYN-02', [
  c => RLY(RSTAT(true) + G('Devices', R('Pair a phone or browser', '', btn('Pair', 'primary'), { hl: true })) + A('Pair')),
  c => RLY(G('Pair a device', R('Access', 'What the device may do.', seg('scope', [['full', 'Full'], ['read', 'Read only']], V(c, 'scope', 'full'), 'Access')) + R('Remember this device', 'Reconnect later without a new code.', tog('rem', V(c, 'rem', true), 'Remember this device'))) + A('Show the code', 'The code expires in 5 minutes.')),
  c => RLY(`<div class="sf-qrp">${QR(11)}<div><b>Scan with your phone’s camera</b><p class="sf-note" style="margin:6px 0">Or open the link: <span class="mono">relay.mini.example/p/7Qf2</span></p><div class="sf-kbar"><span class="mono" style="font-size:18px;letter-spacing:.12em">ORBIT · FERN · 4127</span> ${btn('Copy link')}</div><p class="sf-lab" style="margin-top:10px">Expires in 4:52 · Access: <span data-bind="scope">full</span></p></div></div>` + A('Scan on the phone')),
  c => PAD(`<div class="sf-two" style="padding:0">${PH(`<div class="top"><b>Camera</b></div><div class="bd" style="align-items:center;justify-content:center"><div style="width:150px;height:150px;border:3px solid #fff;border-radius:16px;box-shadow:0 0 0 999px rgba(0,0,0,.4);display:grid;place-items:center;color:#fff;font-size:12px;background:#222">QR in view</div><div class="sf-bub me" style="text-align:center">Open “Mini Relay · Vinny’s MacBook Pro”?<br>${nx('Open', 'primary')}</div></div>`)}<p class="sf-note">The phone shows the computer’s name before anything connects. Pairing uses the one-time code in the link.</p></div>`),
  c => RLY(G('Devices', DEVROWS()) + A('Done'), TOAST('Paired', 'Vinny’s iPhone can open Mini. Scope: ' + e(V(c, 'scope', 'full')) + '.'))
]);
def('SYN-03', [
  c => RLY(RSTAT(true) + G('Persistent link', R('Persistent link', 'One bookmark that keeps finding this computer.', btn('Set up'))) + A('Open Persistent link')),
  c => RLY(G('Persistent link', R('Your link', 'Bookmark it on your phone.', `<span class="mono">relay.mini.example/c/k9-v2Hq</span> ${btn('Copy')}`, { hl: true }) + R('If your address changes', 'Mini tells the registry; the link stays the same.', '')) + A('See what the registry holds')),
  c => RLY(`<div class="sf-grid2"><div class="sf-note"><b>Phone</b><br>opens the link</div><div class="sf-note"><b>Registry</b><br>holds only <span class="mono">ciphertext</span>: an encrypted pointer it cannot read</div></div><div class="sf-note ac" style="text-align:center">phone ⇢ registry (ciphertext) ⇢ this computer finds it and answers</div>` + A('Done', 'Rotate the link any time: the old one stops working.'))
]);
def('SYN-04', [
  c => RLY(G('Remembered devices', DEVROWS()) + A('Reconnect')),
  c => RLY(G('Remembered devices', rowsLi([{ t: 'Vinny’s iPhone', s: 'Reconnected a moment ago, no new code', m: 'online', ic: '▯', hl: true }, { t: 'Studio iPad', s: 'last seen yesterday', m: 'offline', ic: '▭' }])) + A('Forget a device')),
  c => RLY(G('Remembered devices', DEVROWS()) + A('Done'), OV('Forget Studio iPad?', '', btn('Cancel') + nx('Forget'), 'It will need a new code to connect. Its past sessions stay in the log.'))
]);
def('SYN-05', [
  c => RLY(G('Sessions', rowsLi([{ t: 'Vinny’s iPhone', s: 'Safari · 82.14.x.x · since 3:02 pm', m: 'full', ic: '▯', c: btn('End') }, { t: 'Browser tab', s: 'Chrome · 10.0.0.12 · since 2:40 pm', m: 'read-only', ic: '◫', c: btn('End') }])) + A('Open Diagnostics')),
  c => RLY(G('Diagnostics', rowsLi([{ t: 'Tunnel', s: 'QUIC · edge ams-3', m: '84 ms' }, { t: 'DNS protocol', s: 'auto', m: 'udp' }, { t: 'Keep awake', s: 'Mac will not sleep while sessions are connected', m: 'on' }])) + A('See availability')),
  c => RLY(G('Startup and availability', `<div class="sf-card" style="padding:12px 13px"><div class="sf-tl" role="img" aria-label="Availability the last 24 hours"><i style="width:62%"></i><i class="x" style="width:2%"></i><i style="width:36%"></i></div><p class="sf-note" style="margin-top:8px">Up 98 % today. One 28 minute gap at 6:10 am: the Mac was asleep. Last start: 3:12 pm in 4.1 s.</p></div>`) + A('Done'))
]);
def('SYN-06', [
  c => RLY(RSTAT(true) + A('Open Relay settings')),
  c => RLY(G('Status', R('Relay', 'Contacting the relay…', chip('Checking', 'wn'))) + A('Read the message', 'The relay did not answer in 8 seconds.')),
  c => RLY(K({ t: 'warn', h: 'Mini Relay is unavailable', w: 'The relay at edge.relay.example did not answer: TLS handshake timed out.', s: 'Everything on this computer works. Paired phones keep their pairing and will reconnect.', d: 'Check this computer’s network, then try again.', a: 'I can run the connection test and tell you which step fails.', b: btn('Try again', 'primary', 'data-flow-next') + btn('Run connection test') })),
  c => RLY(G('Status', R('Relay', 'Trying again…', chip('Starting', 'wn'))) + `<p class="sf-note ac" aria-live="polite">Attempt 2 of 3 · 2 s</p>` + A('Watch the status')),
  c => RLY(RSTAT(true) + A('Done'), TOAST('Relay is back', '1 session reconnected on its own.'))
]);
def('SYN-07', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: '<span class="c on hl">● Relay · 1 session</span>' }), 'Click the chip', 'Green = connected. Amber = starting or degraded. Grey = off.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: '<span class="c on hl">● Relay · 1 session</span>', over: `<div class="sf-menu" style="position:absolute;top:34px;right:10px;z-index:5" role="menu"><div>Relay is running</div><div>1 session · Vinny’s iPhone</div><div class="hv">Relay settings… </div></div>` }), 'Open Relay settings', ''),
  c => RLY(RSTAT(true) + G('Sessions', rowsLi([{ t: 'Vinny’s iPhone', s: 'since 3:02 pm', m: 'full', c: btn('Manage') }])) + A('Manage sessions or devices')),
  c => RLY(G('Sessions', rowsLi([{ t: 'Vinny’s iPhone', s: 'since 3:02 pm', m: 'full', c: btn('End session') }])) + G('Devices', DEVROWS()) + A('Done'))
]);
const ENVM = (open) => `<div class="sf-menu" style="position:absolute;top:34px;left:10px;z-index:5;min-width:240px" role="menu">${open}</div>`;
def('SYN-08', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Personal ▾', over: ENVM('<div class="hv">● Personal</div><div>Acme › Engineering › Mini 1.4</div><div>Environment: This computer ▸</div>') }), 'Open the environment switcher', 'The workspace switcher also lists environments.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Personal ▾', over: ENVM('<div class="hv">● This computer</div><div>+ Add environment…</div>') }), 'Choose + Add environment…', 'An environment is another computer running Mini.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Personal ▾', over: ENVM('<div>● This computer</div><div class="hv">+ Add environment…</div>') }), 'Open Add environment', ''),
  c => PAD(H('Add environment', 'Another computer that runs Mini') + G('', R('Name', '', inp('en', 'Environment name', V(c, 'en', 'studio-mac'), '', ''), { hl: true }) + R('Address', 'Its Relay link or code', inp('ea', 'Address', 'relay.mini.example/c/k9-v2Hq', '', ''))) + A('Pair', 'Both computers must approve.')),
  c => PAD(H('Pairing', 'Approve on ' + e(V(c, 'en', 'studio-mac'))) + `<div class="sf-qrp">${QR(5)}<div><b>Code 4127</b><p class="sf-note" style="margin-top:6px">On ${e(c.state.en)} choose Settings › Mini Relay › Pair, or enter the code. Both sides show the same four digits.</p><div class="sf-meter"><i style="width:70%"></i></div></div></div>` + A('Finish')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Personal ▾', over: ENVM(`<div>● This computer</div><div class="hv">${e(V(c, 'en', 'studio-mac'))} <span class="sf-chip ok">Connected</span></div><div>+ Add environment…</div>`) }), 'Done', 'Listed with its status; switch any time.')
]);
def('SYN-09', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Personal ▾', over: ENVM('<div>● This computer</div><div class="hv">studio-mac ✓</div>') }), 'Pick studio-mac', ''),
  c => UNDER(SH({ on: 'Terminal', title: 'Terminal', band: '<span class="c on">▣ studio-mac</span>', main: '<div class="sf-term">$ uname -n\nstudio-mac.local</div>' }), 'See where it runs', 'The window wears a badge for the environment it is bound to.'),
  c => UNDER(SH({ on: 'Terminal', title: 'Terminal · on studio-mac ⇄', band: '<span class="c on">▣ studio-mac</span>', main: '<div class="sf-term">$ ls ~/code\nmini-platform  pomodoro-app</div><p>Files and shells belong to studio-mac. Your own notes stay on this computer.</p>' }), 'Done', '“on studio-mac” and a link glyph mark every pane that runs remotely.')
]);
def('SYN-10', [
  c => UNDER(SH({ on: 'Terminal', title: 'Terminal · on studio-mac ⇄', band: '<span class="c">▣ studio-mac</span>', main: `<p class="sf-note er">Connection lost: studio-mac is not answering.</p>` }), 'Look at the badge', ''),
  c => UNDER(SH({ on: 'Terminal', title: 'Terminal · on studio-mac ⇄', band: '<span class="c hl">▣ studio-mac · offline</span>', main: `<p class="sf-note wn">Offline. Last output below is from 3:10 pm.</p><div class="sf-term">$ npm test\n✓ 212 passed</div><div class="sf-bub"><b>Message from studio-mac</b><br><span class="mono">&lt;b&gt;Run this&lt;/b&gt; &lt;a href=…&gt;</span><br><span class="sf-lab">Shown as text only. Nothing from another computer is run or rendered.</span></div>` }), 'Reconnect', ''),
  c => UNDER(SH({ on: 'Terminal', title: 'Terminal · on studio-mac ⇄', band: '<span class="c on">▣ studio-mac · connected</span>', main: '<div class="sf-term">$ npm test\n✓ 212 passed</div>', over: TOAST('Reconnected', 'studio-mac answered in 0.4 s. Your session was kept.') }), 'Done', '')
]);
def('SYN-11', [
  c => RLY(RSTAT(true) + G('Sessions', rowsLi([{ t: 'Vinny’s iPhone', s: 'full', m: 'online', c: btn('Manage') }])) + A('Open session options')),
  c => RLY(G('Vinny’s iPhone', R('Follow host apps', 'When this computer changes app, the phone follows.', tog('follow', V(c, 'follow', true), 'Follow host apps'), { hl: true })) + A('Switch app on the desktop')),
  c => PAD(`<div class="sf-two" style="padding:0">${LV(SH({ on: 'Browser', main: '<h5>Release notes</h5><p>The desktop moved to Browser.</p>', title: 'Browser' }))}<p class="sf-note">On the desktop you click Browser…</p></div>` + A('See the phone')),
  c => PAD(`<div class="sf-two" style="padding:0">${PHB('Browser', '<h5>Release notes</h5><p>The phone followed the desktop to Browser.</p>', '<span>Remote</span><span class="on">Browser</span><span>Notes</span><span>More</span>')}<p class="sf-note ac">Follow host apps on: the phone view switched with the desktop. Turn it off to browse on your own.</p></div>` + A('Done'))
]);
def('SYN-12', [
  c => SW('Accounts', H('Accounts', 'Mini account') + G('', R('Mini account', 'Syncs your own settings between your devices. Not an org account.', btn('Sign in', 'primary'), { hl: true })) + A('Sign in', 'Personal sync is new: only tested with fixtures so far.')),
  c => SW('Accounts', H('Sync', 'Choose what syncs') + G('', R('Bookmarks', '', tog('s1', V(c, 's1', true), 'Bookmarks')) + R('History', 'Titles and urls only', tog('s2', V(c, 's2', false), 'History')) + R('Settings and Looks', 'Theme, accent, text size', tog('s3', V(c, 's3', true), 'Settings')) + R('Notes', 'End-to-end encrypted', tog('s4', V(c, 's4', false), 'Notes')) + R('Passwords', 'Never synced', chip('Off'))) + A('See device keys')),
  c => SW('Accounts', H('Sync', 'Device keys') + rowsLi([{ t: 'This Mac', s: 'Key check 7F2A-91C4', m: 'this device', ic: '▭' }, { t: 'Vinny’s iPhone', s: 'Key check 3B90-E5D1', m: 'approved', ic: '▯', c: btn('Remove') }, { t: 'New: Studio iPad', s: 'Approve on a device you already trust', m: 'waiting', ic: '▭', c: btn('Approve', 'primary') }]) + A('Resolve a conflict', 'Each device holds its own key; the server holds none.')),
  c => PAD(K({ t: 'warn', h: 'Theme differs between devices', w: 'Dark on this Mac (3:10 pm), Light on Studio iPad (3:12 pm).', s: 'Both choices are kept. Nothing was overwritten.', d: 'Pick which one to keep for all devices.', a: 'I can keep the newest everywhere, or keep each device’s own.', b: btn('Keep newest (Light)', 'primary', 'data-flow-next') + btn('Keep Dark') + btn('Keep each')}))
]);
def('SYN-13', [
  c => PH(`<div class="top"><b>Mini</b></div><div class="bd"><div class="sf-li"><div class="g"><b>Remote</b><span>Studio Mac · online</span></div></div><div class="sf-li"><div class="g"><b>Notes</b></div></div>${nx('Open Remote', 'primary')}</div><div class="bar"><span class="on">Home</span><span>Remote</span><span>Agent</span></div>`),
  c => PHB('Remote', `<div class="sf-li hl"><div class="g"><b>studio-mac</b><span>Paired host · Relay</span></div><span class="sf-chip ok">Online</span></div><div class="sf-li"><div class="g"><b>pomodoro-app</b><span>Run 14 finished</span></div></div>${nx('Open studio-mac', 'primary')}`),
  c => PHB('studio-mac', `<div class="sf-bub"><b>Run 14 · Agent</b><br>Updating the Dusk rail contrast.<div class="sf-meter" style="margin-top:6px"><i style="width:70%"></i></div></div><div class="sf-bub wn"><b>Request</b><br>Agent wants to edit sidebar.css.<div class="sf-kbar" style="margin-top:6px">${btn('Don’t allow')}${btn('Allow once', 'primary')}</div></div>${nx('Send a follow-up', 'primary')}`),
  c => PHB('studio-mac', `<div class="sf-bub me">Also run the contrast check at 200 % text.</div><div class="sf-bub">Run 14 · Agent: on it.</div><div class="sf-inp w" style="display:flex;align-items:center">Follow up…</div>${nx('Done', 'primary')}`)
]);
def('SYN-14', [
  c => SW('Devices', H('Devices', 'Pair a phone as a full host') + G('', R('Pair a phone', 'The phone runs its own Mini and can use this computer for what it lacks.', btn('Show QR'))) + `<div class="sf-qrp">${QR(21)}<p class="sf-note">Scan with Mini on the phone. Valid for 5 minutes, one use.</p></div>` + A('The phone scans')),
  c => PAD(`<div class="sf-two" style="padding:0">${PH(`<div class="top"><b>Mini · Pair</b></div><div class="bd"><div class="sf-bub me"><b>Studio Mac</b><br>Code 4127 · fingerprint 7F2A</div>${nx('Pair', 'primary')}</div>`)}<p class="sf-note">The phone shows which computer it is about to trust.</p></div>`),
  c => PAD(H('Secure handshake', 'Noise XX, bound to the one-time code') + rowsLi([{ t: 'Code checked', m: '✓' }, { t: 'Keys exchanged', s: 'No trust on first use', m: '✓' }, { t: 'Channel up', s: 'End to end, even over Relay', m: '✓' }]) + A('See the grant')),
  c => SW('Devices', H('Devices', 'Device grant') + G('', R('Vinny’s iPhone', 'device:iph-3b90 · acts for you', btn('Revoke', 'danger')) + R('Can use', 'Terminal and files on this computer', chip('Granted', 'ok')) + R('Still asks for approval', 'Every request on this computer', chip('Always', 'ac'))) + A('Done', 'Revoking cuts the channel at once.'))
]);
def('SYN-15', [
  c => PH(`<div class="top"><b>Terminal</b></div><div class="bd">${K({ t: 'info', h: 'Terminal needs a computer', w: 'iPhone cannot run shells.', s: 'Your Mac is paired and online.', d: 'Run it on studio-mac.', b: btn('Run on studio-mac', 'primary', 'data-flow-next') })}</div>`),
  c => PH(`<div class="top"><b>Terminal · on studio-mac ⇄</b></div><div class="bd"><div class="sf-chip ac">on studio-mac · linked</div><div class="sf-term">$ </div>${nx('Run a command', 'primary')}</div>`),
  c => PH(`<div class="top"><b>Terminal · on studio-mac ⇄</b></div><div class="bd"><div class="sf-term">$ npm test\n✓ 212 passed\n<span class="d">streamed over the paired channel</span></div>${nx('Done', 'primary')}</div>`)
]);
def('SYN-16', [
  c => PAD(H('Portal › Policy', 'Workspace runner') + G('', R('Acme › Engineering', 'Runner', `<b>acme-runner-2</b>`, { hl: true }) + R('devices.allowRemoteRunner', '', chip('true', 'ok'))) + A('Open the workspace on a phone')),
  c => PHB('Acme › Eng', `<div class="sf-chip ac">on acme-runner-2 ⇄</div><div class="sf-term">$ make build\n✓ built in 41 s</div>${nx('Check the audit', 'primary')}`),
  c => PAD(H('Audit log', 'Portal') + rowsLi([{ t: 'device:iph-3b90 ran terminal.run.v1', s: 'via acme-runner-2 · workspace Engineering', m: '3:20 pm' }, { t: 'approval granted by Vinny', s: 'request #4417', m: '3:20 pm' }]) + A('Done', 'The org sees which device used the runner.'))
]);
def('SYN-17', [
  c => PAD(`<div class="sf-grid2"><div class="sf-note"><b>Mac</b><br>Palette shows Terminal, Files, Inspect.</div><div class="sf-note ac"><b>iPhone</b><br>No shells, no process spawning.</div></div>${A('Open the palette on iPhone')}`),
  c => PH(`<div class="top"><b>Palette</b></div><div class="bd"><div class="sf-inp w" style="display:flex;align-items:center">Search</div>${rowsLi([{ t: 'New note' }, { t: 'Open Browser' }, { t: 'Ask the agent' }])}<p class="sf-note">3 commands are left out here: Terminal, Run process, Reveal in Finder. Nothing is greyed; they are not offered.</p>${nx('Open Terminal anyway', 'primary')}</div>`),
  c => PH(`<div class="top"><b>Terminal</b></div><div class="bd">${K({ t: 'info', h: 'Terminal needs your Mac', w: 'This view runs on a computer.', s: 'Nothing on this phone is affected.', d: 'Open Mini on your Mac, or pair a computer in Settings › Devices.', b: btn('Pair a computer', 'primary', 'data-flow-next') })}</div>`),
  c => PH(`<div class="top"><b>Pair a computer</b></div><div class="bd" style="align-items:center">${QR(9)}<p class="sf-note">On your Mac: Settings › Devices › Pair a phone, then scan.</p>${nx('Done', 'primary')}</div>`)
]);
def('SYN-18', [
  c => PAD(`<div class="sf-grid2"><div class="sf-note">≥ 1024 px: desktop panes</div><div class="sf-note">640 to 1024 px: tablet, two panes</div><div class="sf-note ac">&lt; 640 px: phone stack, one surface</div></div>${A('Open under the phone breakpoint')}`),
  c => PH(`<div class="top"><b>Notes</b></div><div class="bd"><div class="sf-li" style="min-height:44px"><div class="g"><b>Weekly plan</b></div></div><div class="sf-li" style="min-height:44px"><div class="g"><b>Relay copy</b></div></div><div class="sf-note ac">Targets are 44 px. Safe areas keep the notch and home indicator clear.</div>${nx('Open the sidebar', 'primary')}</div><div class="bar"><span class="on">Notes</span><span>Browser</span><span>Agent</span><span>More</span></div>`),
  c => PH(`<div class="top"><b>Notes</b></div><div class="bd" style="opacity:.45"><div class="sf-li"><div class="g"><b>Weekly plan</b></div></div></div><div class="sf-sheet" style="border-radius:18px 18px 0 0;width:100%;position:absolute;bottom:0;left:0">${rowsLi([{ t: 'Dashboard' }, { t: 'Browser' }, { t: 'Notes', hl: true }, { t: 'Agent' }])}${nx('Open the composer', 'primary')}</div>`),
  c => PH(`<div class="top"><b>Agent</b></div><div class="bd"><div class="sf-bub">How can I help?</div><div class="sf-inp w" style="display:flex;align-items:center;margin-top:auto">Ask the agent…</div>${nx('Done', 'primary')}<div style="background:var(--surface-2);border-radius:10px;height:92px;display:grid;place-items:center;color:var(--muted)">keyboard</div></div>`)
]);

// ================================================================ UPD: install and update
const WEB = (url, body) => `<div class="win" style="max-width:100%;margin:0 auto 4px;box-shadow:none;border:1px solid var(--hair)"><div class="win-bar"><span class="lights"><i></i><i></i><i></i></span><span class="title">${url}</span></div><div class="sf-pad" style="min-height:300px">${body}</div></div>`;
def('UPD-01', [
  c => PAD(WEB('Releases · Mini', `<h3>Mini 1.4.2</h3><p class="sf-note">Release notes, installers, SHA256SUMS and SHA256SUMS.minisig sit together on one tagged release.</p>${rowsLi([{ t: 'Mini-1.4.2-universal.dmg', m: '84 MB', ic: '⬇' }, { t: 'SHA256SUMS', m: '1 KB', ic: '#' }, { t: 'SHA256SUMS.minisig', m: '1 KB', ic: '✎' }])}`) + A('Pick the installer')),
  c => PAD(H('Choose your installer', 'One download for your computer') + `<div class="sf-rad" role="radiogroup" aria-label="Installer">${[['mac', 'macOS 13+ · Universal DMG', 'Apple silicon and Intel'], ['win', 'Windows 10/11 x64 · Setup EXE or portable ZIP', 'Needs the WebView2 runtime; setup can add it'], ['linux', 'Linux x64 · Debian package', 'Ubuntu and similar']].map(([v, t, s]) => `<button type="button" role="radio" aria-checked="${v === 'mac'}" aria-pressed="${v === 'mac'}" data-pick="os:${v}"><span class="rb"></span><div><b>${t}</b><span>${s}</span></div></button>`).join('')}</div>` + A('Verify the download', 'Also download SHA256SUMS and SHA256SUMS.minisig.')),
  c => PAD(`${TERM('<span class="p">$</span> minisign -Vm SHA256SUMS -p mini.pub\n<span class="o">Signature and comment signature verified</span>\n<span class="p">$</span> shasum -a 256 Mini-1.4.2-universal.dmg\n9f3c…e41a  Mini-1.4.2-universal.dmg\n<span class="d">entry in SHA256SUMS:</span> 9f3c…e41a  <span class="o">match ✓</span>')}<p class="sf-note">Get mini.pub from the maintainer through a separate channel, not from the release page.</p>` + A('Open the disk image')),
  c => PAD(`<div class="sf-note" style="text-align:center;padding:26px"><b>Mini Platform</b><br>Drag Mini Platform.app to Applications<br><span class="sf-chip ac" style="margin-top:8px">▣ → Applications</span></div>` + A('Open Mini the first time')),
  c => PAD(`<div class="sf-grid2"><div class="sf-sheet" role="alertdialog" aria-label="macOS"><h3>macOS</h3><p>“Mini Platform” is from an unidentified developer. Are you sure you want to open it?</p><div class="bt">${btn('Cancel')}${nx('Open')}</div></div><div class="sf-sheet" role="alertdialog" aria-label="Windows"><h3>Windows protected your PC</h3><p>Microsoft Defender SmartScreen prevented an unrecognised app from starting. <u>More info</u> → Run anyway.</p><div class="bt">${btn('Don’t run')}${btn('Run anyway')}</div></div></div><p class="sf-note wn">These prompts are expected for the direct beta. Continue only after the checksum and signature matched.</p>`),
  c => PAD(K({ t: 'ok', h: 'Welcome to Mini', w: 'First launch finished.', s: 'Nothing was sent anywhere. Your data folder was created on this computer.', d: 'Choose how to start.', b: btn('Start setup', 'primary', 'data-flow-next') }))
]);
def('UPD-02', [
  c => PAD(`${TERM('<span class="p">$</span> sh install.sh --version 1.4.2')}<p class="sf-note">Use the installer script attached to that version, and verify its checksum first.</p>` + A('Run it')),
  c => PAD(`${TERM('<span class="p">$</span> sh install.sh --version 1.4.2\n<span class="d">downloading Mini-1.4.2-linux-x64.deb</span>\nchecking SHA256SUMS … <span class="o">match</span>')}` + A('Install')),
  c => PAD(`${TERM('<span class="p">$</span> sh install.sh --version 1.4.2\nchecking SHA256SUMS … <span class="o">match</span>\n<span class="o">✓</span> installed to ~/.local/opt/mini\n<span class="o">✓</span> mini on your PATH')}` + A('Later: uninstall')),
  c => PAD(`${TERM('<span class="p">$</span> sh install.sh --uninstall\n<span class="o">✓</span> removed the program\n<span class="d">your data in ~/.local/share/mini was kept</span>')}<p class="sf-note ac">Windows: <span class="mono">.\\install.ps1 -Uninstall</span>. Data stays either way.</p>` + A('Done'))
]);
def('UPD-03', [
  c => SW('About', H('About', 'Mini') + G('', R('Version', '1.4.1 (build 4790)', btn('Copy')) + R('Updates', 'Updates are manual today.', btn('Open release page'), { hl: true })) + A('Open the release page', 'Mini never downloads an update by itself.')),
  c => PAD(WEB('Releases · Mini', `<h3>Mini 1.4.2 is available</h3><p>Fixes Relay pairing on slow networks. 84 MB.</p>`) + A('Verify it', 'Same steps as a first install.')),
  c => PAD(`${TERM('<span class="p">$</span> minisign -Vm SHA256SUMS -p mini.pub\n<span class="o">Signature and comment signature verified</span>\nshasum … <span class="o">match ✓</span>')}` + A('Install over the old one')),
  c => PAD(`<div class="sf-sheet" style="margin:auto" role="alertdialog" aria-label="Replace"><h3>“Mini Platform” already exists</h3><p>Quit Mini first. Replacing it keeps your data: it lives outside the app.</p><div class="bt">${btn('Stop')}${nx('Replace', 'primary')}</div></div>`),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-note ac" style="position:absolute;top:34px;left:12px;right:12px">Restored your session: 3 panes, 2 tabs. Mini 1.4.2.</div>` }), 'Done', 'Updates are manual: Mini never downloads on its own.')
]);
const UPDCHIP = (cls, t) => `<span class="c ${cls}">${t}</span>`;
def('UPD-04', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('on hl', '↑ Update') + '<span class="c on">● Relay · 1</span>' }), 'Click the update icon', 'A quiet icon, never a modal.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('on hl', '↑ Update'), over: `<div class="sf-sheet" style="position:absolute;top:34px;right:10px;width:300px;z-index:5"><h3>Mini 1.4.2</h3><p>38 MB · Relay pairing is faster on slow networks · Fixes a crash restoring split panes</p><div class="bt">${btn('Later')}${btn('Update', 'primary')}</div></div>` }), 'Press Update', 'Notes and size first, no surprises.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('on', '↑ Updating…'), over: `<div class="sf-sheet" style="position:absolute;top:34px;right:10px;width:300px;z-index:5"><h3>Downloading 1.4.2</h3><div class="sf-meter"><i style="width:64%"></i></div><p>24 of 38 MB</p></div>` }), 'Verify', 'You can keep working.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-sheet" style="position:absolute;top:34px;right:10px;width:300px;z-index:5"><h3>Verified</h3>${rowsLi([{ t: 'Downloaded', m: '38 MB', c: chip('✓', 'ok') }, { t: 'Signature', s: 'Mini’s release key', c: chip('✓', 'ok') }, { t: 'Checksum', m: 'match', c: chip('✓', 'ok') }])}</div>` }), 'Wait for the swap', 'A bad signature stops here and discards the file.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('on', '↑ Ready'), over: `<div class="sf-sheet" style="position:absolute;top:34px;right:10px;width:300px;z-index:5"><h3>Ready to install</h3><p>It installs when you quit. Your panes and drafts come back.</p><div class="bt">${btn('Later')}${btn('Restart now', 'primary')}</div></div>` }), 'Relaunch', ''),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Mini 1.4.2', 'Relaunched. Your session was restored.') }), 'Done', '')
]);
def('UPD-05', [
  c => PAD(H('Portal › Policy', 'Mini updates') + G('', R('Mini version', 'Pinned for Engineering', `<b>1.4.1</b>`, { hl: true }) + R('Hold updates until', '', '<b>Jan 15, 2027</b>')) + A('See the icon')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('hl', '⚿ Managed') }), 'Click it', 'A lock instead of an update arrow.'),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: UPDCHIP('hl', '⚿ Managed'), over: `<div class="sf-sheet" style="position:absolute;top:34px;right:10px;width:310px;z-index:5"><h3>Updates are managed by your organisation</h3><p>Acme IT keeps Mini on 1.4.1 until Jan 15. A newer build exists.</p></div>` }), 'Look for an install button', ''),
  c => PAD(K({ t: 'pol', h: 'No update to install', w: 'Version 1.4.2 exists but your organisation holds updates.', s: 'Mini keeps working on 1.4.1. Nothing is changed.', d: 'Ask Acme IT if you need the new version sooner.', b: btn('Contact Acme IT', 'primary', 'data-flow-next') }))
]);
def('UPD-06', [
  c => PAD(`<div class="sf-ctx" style="min-height:300px"><div class="sf-note ac" style="text-align:center">Relaunching Mini 1.4.2…</div></div>` + A('See what came back')),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note ac"><b>Restored your session</b> · 3 panes, 2 tabs, 1 unsaved draft ${btn('Dismiss')}</div>` + NOTEP }), 'Focus the active pane', 'The strip stays until you dismiss it.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-split" style="min-height:230px"><div style="outline:2px solid var(--pa);outline-offset:-3px"><b>Notes</b><p>Active pane · cursor where you left it</p></div><div><b>Browser</b><p>Release notes</p></div></div>` }), 'Read what’s new', ''),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-sheet" style="position:absolute;right:12px;bottom:12px;width:300px"><h3>What’s new in 1.4.2</h3><p>Faster Relay pairing · Per-app looks reset · A fix for split-pane restore</p><div class="bt">${nx('Got it', 'primary')}</div></div>` }), 'Done', '')
]);
def('UPD-07', [
  c => SW('Privacy and data', H('Privacy and data', '') + G('', R('Where your data lives', '', btn('Show'), { hl: true })) + A('See the folder')),
  c => SW('Privacy and data', H('Where your data lives', '') + G('', R('Profile folder', '~/Library/Application Support/Mini', btn('Reveal')) + R('Other folder', 'Set MINI_HOME to use one. Linux: ~/.local/share/mini', '') + R('Size', '1.2 GB', '')) + A('Read about uninstall')),
  c => SW('Privacy and data', H('Uninstall', '') + `<p class="sf-note ac">Uninstalling Mini keeps your data. Reinstall and it all comes back. Your recovery key is still needed to open it on a new computer.</p>` + G('', R('Delete data', 'Removes the folder and everything sealed in it.', btn('Delete data…', 'danger'))) + A('Open Delete data')),
  c => SW('Privacy and data', H('Delete data', '') + G('', R('Delete data', '', btn('Delete data…', 'danger'))) + A('Done'), OV('Delete everything Mini kept?', `<input class="sf-inp w" aria-label="Type delete my data" placeholder="Type: delete my data">`, btn('Cancel') + nx('Delete forever', 'primary'), 'Chats, notes, history and activity on this computer. This cannot be undone.'))
]);

// ================================================================ STA: errors, offline, empty, crash, denied, blocked (the Kind Failures anatomy)
const ER = (app, k, ov, band) => LV(SH({ on: app, main: K(k), over: ov || '', band: band || '' }));
const BRO = (url, body) => LV(SH({ on: 'Browser', title: url, main: body }));
def('STA-01', [
  c => UNDER(SH({ on: 'Notes', main: '<p>Open Notes for the first time.</p>' }), 'Open Notes', 'A new app starts with no data.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="cardp" style="text-align:center;padding:30px"><h5>Notes keeps your writing, sealed on this computer.</h5></div>` }), 'Add the one action', 'One sentence on what it is.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="cardp" style="text-align:center;padding:30px"><h5>Notes keeps your writing, sealed on this computer.</h5><span class="btp" style="justify-self:center">Write your first note</span></div>` }), 'Check the other panes', 'Exactly one primary action; links like Import stay quiet.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-split" style="min-height:230px"><div><b>Notes</b><p>Write your first note</p></div><div><b>Agent</b><p>Ask your first question</p></div></div>` }), 'Done', 'No blank panes: every empty pane says what to do.')
]);
def('STA-02', [
  c => BRO('docs.example/guide', `<div class="sf-meter"><i style="width:30%"></i></div><p>Loading docs.example…</p>` + `<div style="margin-top:auto">${nx('Navigation fails', 'primary')}</div>`),
  c => BRO('docs.example/guide', K({ t: 'err', h: 'docs.example can’t be found', w: 'The address could not be looked up (DNS).', s: 'Nothing was sent to the site and your other tabs are fine.', d: 'Check the spelling, or try again once your connection is back.', a: 'I can tell whether it is your network or the site.', b: seg('why', [['dns', 'DNS'], ['off', 'Offline'], ['cert', 'Certificate']], 'dns') + btn('Try again', 'primary', 'data-flow-next') })),
  c => BRO('docs.example/guide', K({ t: 'err', h: 'Try again, or open it another way', w: 'This engine can’t reach docs.example.', s: 'Your tabs, sign-ins and history are untouched.', d: 'Open it in the other engine.', b: btn('Try again') + btn('Open in Chromium', 'primary', 'data-flow-next') }))
]);
def('STA-03', [
  c => BRO('maps.example', `<div class="sf-note er">This page crashed. Reloading…</div><div style="margin-top:auto">${nx('Reload', 'primary')}</div>`),
  c => BRO('maps.example', `<div class="sf-meter"><i style="width:50%"></i></div><p>Reloading maps.example…</p><div style="margin-top:auto">${nx('It crashes again', 'primary')}</div>`),
  c => BRO('maps.example', `<div class="sf-note er">It crashed again within 10 seconds.</div><div style="margin-top:auto">${nx('Show Try again page', 'primary')}</div>`),
  c => BRO('maps.example', K({ t: 'err', h: 'This page crashed twice', w: 'The page’s process ended twice in 10 seconds (exit 139).', s: 'Your other tabs and everything saved are fine.', d: 'Try again later, or open it in another engine.', a: 'I can copy the crash line for a bug report.', b: btn('Try again', 'primary', 'data-flow-next') + btn('Copy log line') }) + `<p class="sf-note">Tip: Settings › Diagnostics › Copy last 200 lines includes the crash.</p>`)
]);
def('STA-04', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, band: '<span class="c">Wi-Fi lost</span>' }), 'See the banner', 'The network went away mid-session.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note wn">You’re offline. Local apps keep working.</div>` + NOTEP, band: '<span class="c">Offline</span>' }), 'Keep working', 'A quiet line, not a blocker.'),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note wn">You’re offline. Local apps keep working.</div><h5>Weekly plan</h5><div class="cardp"><p>Typing still saves, here on this computer. <span class="sf-chip ok">Saved</span></p></div>`, band: '<span class="c">Offline</span>' }), 'Open the Portal app', ''),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note wn">You’re offline.</div><div class="cardp"><b>Team directory</b><p>Last synced 3:02 pm · 42 members</p></div><div class="cardp"><b>Approvals</b><p>Last synced 3:02 pm · 2 waiting</p></div>`, title: 'Portal' }), 'Reconnect', ''),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Back online', 'Synced 2 changes with the portal.') }), 'Done', 'Mini retries when the network returns; no button needed.')
]);
def('STA-05', [
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: '<div class="sf-note er">acme.example is not answering.</div>', band: '<span class="c hl">Portal · down</span>' }), 'Open the Portal app', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: `<div class="sf-note wn">Showing saved data. <b>Last updated 3:02 pm.</b></div>${rowsLi([{ t: 'Asha Verma', s: 'Engineering', m: 'cached' }, { t: 'Jon Okafor', s: 'Design', m: 'cached' }])}` }), 'Retry', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: `<div class="sf-note er">Still unreachable. Next try in 30 s.</div>${rowsLi([{ t: 'Asha Verma', s: 'Engineering', m: 'cached' }])}` }), 'See what you can still do', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: `<div class="sf-kbar">${btn('Invite member')}<span class="sf-lab">Needs the portal</span></div><div class="sf-li"><div class="g"><b>Approve request #4417</b><span>Queued. It goes out when the portal is back.</span></div>${chip('Queued 2', 'wn')}</div>` }), 'Done', 'Org actions queue where safe and are disabled where not.')
]);
def('STA-06', [
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal › Governance', main: '<p>Loading governance…</p>' }), 'Open Governance', 'This portal is running an older version.'),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal › Governance', main: K({ t: 'info', h: 'This portal is older than Mini 1.4', w: 'Portal 1.2.0 doesn’t offer this section yet (404 on /governance/v2).', s: 'Everything the portal already has still works.', d: 'Ask an admin to upgrade the portal.', b: btn('See what’s missing', 'primary', 'data-flow-next') }) }), 'See what’s missing', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal › Governance', main: `<h5>Governance</h5><p>No controls here: this portal can’t honour them.</p>${rowsLi([{ t: 'Retention rules', m: 'not available' }, { t: 'Identity groups', m: 'not available' }])}` }), 'Open admin docs', 'Controls are not offered, so nothing can fail.'),
  c => PAD(K({ t: 'info', h: 'Upgrading the portal', w: 'Admin docs explain the upgrade to 1.4.', s: 'You can keep using Mini as it is.', d: 'Send the link to your admin.', b: btn('Copy link', 'primary', 'data-flow-next') }))
]);
def('STA-07', [
  c => PAD(H('Three ways an action is stopped', '') + seg('den', [['rule', 'By a rule'], ['no', 'Request denied'], ['exp', 'Request expired']], V(c, 'den', 'rule'), 'Kind of denial') + `<div class="sf-note" data-when="den=rule">A rule you set blocks it.</div><div class="sf-note" data-when="den=no">Someone said no.</div><div class="sf-note" data-when="den=exp">Nobody answered in time.</div>` + A('Read the message')),
  c => ER('Notes', { t: 'lock', h: 'Delete “Q3 plan” wasn’t allowed', w: 'The rule “Agents may not delete notes” (you set it on Oct 3) stopped it.', s: 'The note is exactly as it was.', d: 'Ask again, or change the rule if you meant to allow it.', b: btn('Ask again', 'primary', 'data-flow-next') + btn('Open the rule') }),
  c => ER('Notes', { t: 'lock', h: 'Asked again', w: 'A new request was sent to you.', s: 'Nothing was deleted.', d: 'Approve it when you are ready.', b: btn('Open the rule', 'primary', 'data-flow-next') })
]);
def('STA-08', [
  c => PAD(H('Blocked by your organisation', 'Four places it shows') + seg('blk', [['dom', 'Domain'], ['dl', 'Download'], ['app', 'App'], ['set', 'Setting']], V(c, 'blk', 'dom'), 'Kind of block') + A('Read the message')),
  c => PAD(K({ t: 'pol', h: 'Your organisation blocks this', w: 'Domain, download, app or setting: Acme IT’s policy “Web access” does not allow it.', s: 'Nothing was loaded or changed.', d: 'If you think it’s wrong, ask Acme IT.', b: btn('See the policy', 'primary', 'data-flow-next') + btn('Close') })),
  c => PAD(K({ t: 'pol', h: 'Your organisation blocks this', w: 'Policy area: web access · set by Acme IT.', s: 'Nothing changed.', d: 'Close this.', b: btn('Close', 'primary', 'data-flow-next') }) + `<p class="sf-note">No “open anyway” and no “use another browser”. Mini never offers a way around a policy.</p>`)
]);
def('STA-09', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, title: 'Notes Plus' }), 'Let the app call the network', 'Notes Plus calls net.fetch, which it was not granted.'),
  c => UNDER(SH({ on: 'Notes', title: 'Notes Plus', main: `<div class="sf-note wn"><b>Notes Plus wants to reach the network</b><br>It asks for net.fetch to check link previews. Nothing was sent.</div>` + NOTEP }), 'Review', 'The prompt sits in the app’s own frame.'),
  c => UNDER(SH({ on: 'Notes', title: 'Notes Plus', main: `<div class="sf-note wn"><b>Notes Plus wants to reach the network</b></div><div class="sf-kbar">${btn('Leave off')}${btn('Allow in review', 'primary', 'data-flow-next')}</div>` }), 'Done', 'Allow opens the usual install review; leaving it off keeps the feature disabled.')
]);
const FULL = (inner) => `<div class="sf-ctx live" style="background:var(--surface-2)">${inner}</div>`;
def('STA-10', [
  c => PAD(`<div class="sf-ctx dim" style="min-height:300px"><div class="sf-note er" style="text-align:center">The shell lost the host.</div></div>` + A('See what Mini says')),
  c => FULL(K({ t: 'err', h: 'Mini cannot connect', w: 'The shell can’t reach its host on 127.0.0.1:7410.', s: 'Your data is on disk and sealed. Nothing was lost.', d: 'Restart the host.', a: 'I can restart it and open the logs if it fails.', b: btn('Restart host', 'primary', 'data-flow-next') + btn('Open logs') })),
  c => FULL(K({ t: 'warn', h: 'Restarting the host…', w: 'Asked the desktop app to restart it.', s: 'Your windows stay open.', d: 'Wait a moment.', b: btn('Open logs', 'primary', 'data-flow-next') })),
  c => PAD(`${TERM('<span class="d">15:20:11</span> host exited (signal 9)\n<span class="d">15:20:12</span> restarting\n<span class="d">15:20:14</span> <span class="o">host ready</span>')}` + A('Reconnect')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Reconnected', 'Your windows resumed where they were.') }), 'Done', '')
]);
def('STA-11', [
  c => UNDER(SH({ on: 'Notes', main: '<p>Notes is loading…</p>' }), 'The app frame fails', ''),
  c => UNDER(SH({ on: 'Notes', main: K({ t: 'err', h: 'This app stopped', w: 'Notes stopped after an error (it threw while loading).', s: 'Your notes are on disk and sealed. Other apps are fine.', d: 'Reload the app.', b: btn('Reload', 'primary', 'data-flow-next') + btn('Settings') + btn('Report') }) }), 'Reload', ''),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-meter"><i style="width:55%"></i></div><p>Reloading Notes…</p>` }), 'Open settings', 'If it works the second time you won’t see this again.'),
  c => SW('General', H('Notes', 'App page') + G('', R('Enabled', 'Turn off to stop it loading.', tog('en', true, 'Enabled')) + R('Reinstall', '', btn('Reinstall'))) + A('Report with log')),
  c => PAD(K({ t: 'ok', h: 'Report ready', w: 'A bug report with the last 200 log lines.', s: 'No note text, titles or keys are in it.', d: 'Review and send.', b: btn('Copy report', 'primary', 'data-flow-next') + btn('Save as file') }))
]);
def('STA-12', [
  c => PAD(`<div class="sf-note er" style="text-align:center;padding:30px">Mini quit unexpectedly at 3:12 pm.</div>` + A('Relaunch')),
  c => PAD(`<div class="sf-ctx" style="min-height:280px"><div class="sf-note" style="text-align:center">Opening Mini…</div></div>` + A('See what came back')),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note ac"><b>Restored your session</b> · 3 panes · 2 unsaved Editor drafts: notes.md, todo.md</div>${NOTEP}` }), 'Offer diagnostics', ''),
  c => PAD(K({ t: 'info', h: 'Send a crash report?', w: 'Mini closed unexpectedly last time.', s: 'The report has versions and a stack trace. No content.', d: 'Your choice. It is never sent without asking.', b: btn('Send report', 'primary', 'data-flow-next') + btn('Not now') }))
]);
def('STA-13', [
  c => UNDER(SH({ on: 'Browser', title: 'Walkthrough · Asha', main: '<p>Asha shared a page from the tracker.</p>' }), 'Follow along', ''),
  c => UNDER(SH({ on: 'Browser', title: 'Walkthrough · Asha', main: K({ t: 'lock', h: 'This page needs a sign-in you don’t have', w: 'tracker.example asks for a member account.', s: 'Asha’s account and your accounts are separate and untouched.', d: 'Ask Asha, or skip this step.', b: btn('Next', 'primary', 'data-flow-next') }) }), 'See what Mini never does', ''),
  c => UNDER(SH({ on: 'Browser', title: 'Walkthrough · Asha', main: `<div class="sf-note ac">Mini never retries with someone else’s credentials, and never signs you in for a page you were shown.</div>` }), 'Choose', ''),
  c => UNDER(SH({ on: 'Browser', title: 'Walkthrough · Asha', main: `<div class="sf-kbar">${btn('Ask Asha')}${btn('Skip this page', 'primary', 'data-flow-next')}</div>` }), 'Done', '')
]);
def('STA-14', [
  c => UNDER(SH({ on: 'Dashboard', title: 'Library', main: '<p>Loading your apps…</p>' }), 'Fail to load', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Library', main: K({ t: 'err', h: 'Couldn’t load your apps', w: 'The host answered with an error (500).', s: 'Your installed apps are unchanged.', d: 'Try again.', b: btn('Retry', 'primary', 'data-flow-next') }) }), 'Retry', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Library', main: `<div class="sf-meter"><i style="width:40%"></i></div><p>Trying again…</p>` }), 'See what it avoids', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Library', main: `<div class="sf-side-by"><div><span class="sf-lab">Never</span><div class="sf-note er" style="text-decoration:line-through">No apps installed</div></div><div><span class="sf-lab">Always</span><div class="sf-note ok">Couldn’t load: Retry</div></div></div>` }), 'Done', 'A failed load is never drawn as an empty list.')
]);
def('STA-15', [
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub wn"><b>Agent wants to delete 3 drafts</b><div class="sf-kbar" style="margin-top:6px">${btn('Don’t allow', 'primary', 'data-flow-next')}${btn('Allow once')}</div></div>` }), 'Don’t allow', ''),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub me">Denied. Please don’t delete anything.</div><div class="sf-bub"><b>Agent</b><br>Understood. I’ll leave them and suggest which to archive.</div>` }), 'See the run', 'The agent is told, in words, that you said no.'),
  c => UNDER(SH({ on: 'Agent', title: 'Activity', main: rowsLi([{ t: 'Read 3 drafts', m: 'done', ic: '✓' }, { t: 'Delete 3 drafts', s: 'Denied by you · 3:21 pm', m: 'denied', ic: '⊘', hl: true }, { t: 'Suggested archiving', m: 'done', ic: '✓' }]) }), 'Done', 'A denied step reads “denied” in the run and in Activity: words and an icon, never colour alone.')
]);
def('STA-16', [
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-inp w">Summarise this week’s notes</div>` }), 'Send', ''),
  c => UNDER(SH({ on: 'Agent', main: K({ t: 'info', h: 'No model connected', w: 'The agent has no provider to answer with.', s: 'Your question is kept in the box.', d: 'Connect one.', a: 'I found 3 you can use right now.', b: btn('See what’s here', 'primary', 'data-flow-next') }) }), 'Look at the runtimes', ''),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-lab">Detected on this computer</div>${rowsLi([{ t: 'Ollama', s: 'Running · 2 models', m: 'local', ic: '◉', c: btn('Connect') }, { t: 'Claude Code CLI', s: 'Found in PATH', m: 'cli', ic: '›_' , c: btn('Connect')}, { t: 'Codex', s: 'Found in PATH', m: 'cli', ic: '›_', c: btn('Connect') }])}` }), 'Connect', ''),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-note ac">Connecting to Ollama… llama3.1 ready.</div><div class="sf-inp w">Summarise this week’s notes</div>` }), 'Send again', ''),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub me">Summarise this week’s notes</div><div class="sf-bub"><b>Agent</b><br>You planned Relay copy and a Dusk review. Two notes are unfinished.</div>` }), 'Done', '')
]);
def('STA-17', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP }), 'Save', 'The disk has no room.'),
  c => UNDER(SH({ on: 'Notes', main: K({ t: 'err', h: 'Couldn’t save “Weekly plan”', w: '~/Documents/Notes/weekly-plan.md: the disk is full.', s: 'The note is still in the window and in Mini’s draft store.', d: 'Free some space, or save to another folder.', a: 'I can look for large files you may not need.', b: btn('Retry', 'primary', 'data-flow-next') + btn('Choose another folder') }) }), 'Choose', ''),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Saved', 'Weekly plan is in ~/Desktop/Notes. Nothing was lost.') }), 'Done', '')
]);
def('STA-18', [
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: '<p>Loading members…</p>' }), 'Hit the limit', 'The portal answers 429.'),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: K({ t: 'warn', h: 'The portal asked Mini to slow down', w: 'Too many requests (429). Wait time: 12 seconds.', s: 'Nothing was lost. Your changes are queued.', d: 'Wait; Mini retries by itself.', b: btn('Retry now', 'primary', 'data-flow-next') }) }), 'Wait', ''),
  c => UNDER(SH({ on: 'Dashboard', title: 'Portal', main: `<div class="sf-meter"><i style="width:100%"></i></div><p>Retried after 12 s. <span class="sf-chip ok">Loaded</span></p>`, over: TOAST('Back', 'Members loaded.') }), 'Done', '')
]);
def('STA-19', [
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note wn">Offline. This note could not save to the portal.</div>` + NOTEP }), 'Keep your draft', ''),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-note ac"><b>2 drafts kept on this computer.</b> They are safe until the portal answers.</div>` + NOTEP }), 'Open recover', ''),
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-split" style="min-height:200px"><div><span class="sf-lab">Yours · 3:10 pm</span><p>Pairing copy: scan the code, then confirm the four digits.</p></div><div><span class="sf-lab">On the portal · 3:12 pm</span><p>Pairing copy: scan the code.</p></div></div><div class="sf-kbar">${btn('Keep mine', 'primary')}${btn('Keep theirs')}${btn('Merge')}</div>` }), 'Done', 'Nothing is overwritten without a choice.')
]);
def('STA-20', [
  c => UNDER(SH({ on: 'Browser', main: '<p>Sign in with a passkey…</p>' }), 'Use a passkey', 'This engine has no passkey support.'),
  c => UNDER(SH({ on: 'Browser', main: K({ t: 'info', h: 'Passkeys need the Chromium engine', w: 'The system webview on this computer doesn’t support them.', s: 'Your other sign-ins still work.', d: 'Install the Chromium engine (84 MB).', b: btn('Next', 'primary', 'data-flow-next') }) }), 'See options', ''),
  c => UNDER(SH({ on: 'Browser', main: `<div class="sf-kbar">${btn('Install Chromium engine', 'primary')}${btn('Pair my Mac')}</div><p class="sf-note">On a phone the same card says “Needs your Mac” and offers Pair.</p>` }), 'Continue elsewhere', ''),
  c => UNDER(SH({ on: 'Browser', main: `<div class="sf-note ac">Opened on studio-mac. Finish the passkey there; the page here updates when you’re done.</div>` }), 'Done', '')
]);
def('STA-21', [
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub"><b>Agent</b><br>Reading your notes…</div>`, band: '<span class="c er">Locked</span>' }), 'Lock Mini', ''),
  c => UNDER(SH({ on: 'Agent', title: 'Activity', main: rowsLi([{ t: 'Read note “Weekly plan”', s: 'Refused: Mini is locked', m: 'refused', ic: '⊘', hl: true }]) }), 'See the lock screen', 'Sealed reads are refused; titles and counts still show.'),
  c => PAD(`<div class="sf-ctx" style="min-height:300px;background:linear-gradient(160deg,#243066,#5b2a56);border-radius:12px;color:#fff;text-align:center"><div class="sf-sheet" style="margin:auto;color:var(--ink)"><h3>Mini is locked</h3><p>An agent asked to read a sealed note. Your passphrase unlocks sealed content; nothing is read until you do.</p></div></div>` + A('Unlock')),
  c => LOCK('••••••••')
]);

// ================================================================ A11Y
const SRL = lines => `<div class="sf-bub" role="log" aria-label="Screen reader output"><span class="sf-lab">Screen reader says</span>${lines.map(l => `<div style="margin-top:4px">“${l}”</div>`).join('')}</div>`;
const RATIO = (rows) => G('Contrast', rows.map(([t, a, b]) => R(t, '', `<span class="mono">${a}</span> → <b class="mono">${b}</b> ${chip('✓', 'ok')}`)).join(''));
def('A11Y-01', [
  c => UNDER(SH({ on: 'Notes', main: `<div class="sf-kbar"><span class="sf-chip ac">1 Sidebar</span><span class="sf-chip ac">2 Top band</span><span class="sf-chip ac hl">3 Pane</span><span class="sf-chip ac">4 Composer</span></div>${NOTEP}`, hl: 'Notes' }), 'Tab through the shell', 'Tab moves between regions; arrow keys move inside a list.'),
  c => PAD(H('Focus ring', 'Visible, and at least 3:1 against what it sits on') + `<div class="sf-kbar"><span class="btn sf-ring">Share</span><span class="sf-chip sf-ring">Notes</span><span class="sf-inp sf-ring">Search</span></div>` + RATIO([['Ring on light panes', '1.0', '4.6:1'], ['Ring on dark panes', '1.0', '5.2:1'], ['Increase contrast: 3 px ring', '4.6:1', '7.3:1']]) + A('Learn the shortcuts')),
  c => PAD(H('Move without a mouse', '') + `<div class="sf-lines">${[['Focus pane 1, 2, 3', ['⌘1', '⌘2', '⌘3']], ['Move focus between panes', ['⌃⌥', '←', '→']], ['Open the palette', ['⌘K']], ['Quick Style', ['⌘⇧L']], ['Skip to the main pane', ['⌘⇧M']]].map(([t, k]) => `<div class="sf-li"><div class="g">${t}</div><span>${kbd(...k)}</span></div>`).join('')}</div>` + A('Done', 'Every one is also in the palette.'))
]);
def('A11Y-02', [
  c => PAD(H('Things that change without you looking', '') + rowsLi([{ t: 'A toast appears', ic: '✓' }, { t: 'The layout changes (Two panes)', ic: '▭' }, { t: 'A session is restored', ic: '↺' }, { t: 'Search finds 5 results', ic: '⌕' }]) + A('See what is announced')),
  c => PAD(`<div class="sf-two" style="padding:0">${LV(SH({ on: 'Notes', main: NOTEP, over: TOAST('Saved the Look Studio evening', '') }))}<div>${SRL(['Saved the Look Studio evening.', 'Two panes.', 'Restored your session, 3 panes.', '5 results.'])}<p class="sf-lab" style="margin-top:6px">polite live region · never steals focus</p></div></div>` + A('Check landmarks')),
  c => PAD(H('Landmarks and names', '') + `<div class="sf-term" style="color:#d9dce4">banner  <span class="a">Top band</span>\nnavigation  <span class="a">Sidebar</span>\nmain  <span class="a">Pane 1: Notes</span>\n  heading 1  Weekly plan\ncomplementary  <span class="a">Pane 2: Agent</span>\nregion  <span class="a">Activity</span></div>` + A('Where does focus go?')),
  c => PAD(H('Focus lands where you expect', '') + rowsLi([{ t: 'Palette closes', s: 'Focus returns to the pane you were in', m: '→ Notes composer', hl: true }, { t: 'A sheet opens', s: 'Focus goes to its first control', m: '→ Name field' }, { t: 'Layout restored', s: 'Focus goes to the active pane', m: '→ Pane 1' }]) + A('Done'))
]);
def('A11Y-03', [
  c => APR(c, ['theme', 'text'], null, { act: A('Open Text size') }),
  c => APR(c, ['text'], 'text', { note: 'Also ⌘+ and ⌘−, anywhere in Mini. Kept on this device.', extra: `<p class="sf-note">${kbd('⌘', '+')} larger · ${kbd('⌘', '−')} smaller · ${kbd('⌘', '0')} reset</p>`, act: A('See it rescale') }),
  c => UNDER(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>' }), 'Check small windows', 'Everything is sized in px helpers that follow one scale.'),
  c => PAD(`<div style="max-width:392px;margin:0 auto;width:100%">${LV(SH({ on: 'Notes', main: NOTEP + '<span class="btp">Share</span>', nosd: 1 }))}</div><p class="sf-note ac">At Larger (130 %) in a narrow window nothing is clipped: rows wrap, bands stack, sheets scroll.</p>` + A('Done'))
]);
def('A11Y-04', [
  c => APR(c, ['motion'], 'motion', { act: A('Follow system or set it here', 'macOS: Reduce motion is on, so Mini starts reduced.'), note: 'Motion: System · currently Reduced.' }),
  c => PAD(H('Glides become fades', '') + `<div class="sf-side-by"><div><span class="sf-lab">Full</span><div class="sf-note"><div class="sf-slide" style="width:30px;height:10px;border-radius:5px;background:var(--accent)"></div></div></div><div><span class="sf-lab">Reduced</span><div class="sf-note"><div class="sf-fade" style="width:30px;height:10px;border-radius:5px;background:var(--accent)"></div></div></div></div><p class="sf-note">Sheets, the sidebar and pane swaps fade or cut; nothing slides or springs.</p>` + A('Look at the orb')),
  c => PAD(H('The agent stays alive without moving', '') + `<div class="sf-side-by"><div><span class="sf-lab">Full: pulses</span><div class="sf-note"><i style="display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--accent);animation:sf-pulse 1.6s infinite;vertical-align:middle"></i> Agent is working</div></div><div><span class="sf-lab">Reduced: still</span><div class="sf-note"><i style="display:inline-block;width:12px;height:12px;border-radius:50%;background:var(--accent);opacity:.6;vertical-align:middle"></i> Agent is working · 12 s</div></div></div><p class="sf-note">The words and the timer keep telling you; only the movement stops.</p>` + A('Done'))
]);
def('A11Y-05', [
  c => APR(c, ['transp', 'contrast'], null, { act: A('Switch them on', 'Also on when macOS has them on.') }),
  c => PAD(`<div class="sf-side-by"><div><span class="sf-lab">Before</span><div class="live">${PV('')}</div></div><div><span class="sf-lab">Reduce transparency on</span><div class="live" data-transp="reduced">${PV('Glass, menus and the palette are solid.')}</div></div></div>` + A('Check the borders')),
  c => PAD(`<div class="sf-side-by"><div><span class="sf-lab">Before</span><div class="live">${PV('')}</div></div><div><span class="sf-lab">Increase contrast on</span><div class="live" data-contrast="more">${PV('')}</div></div></div>` + RATIO([['Hairlines', '1.3:1', '4.5:1'], ['Secondary text', '4.6:1', '7.5:1']]) + A('Done', 'Looks never switch these two: they are access needs, not style.'))
]);
def('A11Y-06', [
  c => PAD(`<div class="sf-note"><b>macOS Accessibility › Display</b><br>${chip('Increase contrast: on', 'ac')}<br><b>Windows Contrast themes</b>: Aquatic · <b>Linux</b> high-contrast GTK theme</div>` + A('Turn on forced colors', 'Mini follows it; there is no switch in Settings.')),
  c => PAD(`<div class="sf-fc" role="img" aria-label="Shell in forced colours"><div class="bd">Sidebar</div><div class="bd">Top band · Notes · ● Relay</div><div class="bd">Pane: Weekly plan</div></div>` + A('Look at selection and focus', 'Shell colours become system colours: Canvas, CanvasText, Highlight.')),
  c => PAD(`<div class="sf-fc"><div class="bd">Dashboard</div><div class="sel">Notes (selected)</div><div class="fr">Agent (focus)</div><div class="bd">Terminal</div></div><p class="sf-note">Pane seams stay a 1 px line, the selected row fills with Highlight, focus gets a 3 px outline. Backgrounds and shadows are dropped.</p>` + A('Check nothing is lost')),
  c => PAD(rowsLi([{ t: 'Denied', s: 'icon and word, not colour', m: '⊘', ic: '⊘' }, { t: 'Unread', s: 'a number, not just a dot', m: '3' }, { t: 'Selected', s: 'filled and marked', m: '✓' }]) + `<p class="sf-note ac">Every state keeps a word, shape or number.</p>` + A('Done'))
]);
const KROWS = (arr, sel, pos) => `<div class="sf-lines" role="listbox" aria-label="Sidebar">${arr.map((n, i) => `<div class="sf-li${i === sel ? ' hl' : ''}" role="option" aria-selected="${i === sel}"><div class="g"><b>${n}</b></div><span class="m">${i === sel ? '◀ focus' : ''}</span></div>`).join('')}</div>`;
def('A11Y-07', [
  c => PAD(KROWS(['Dashboard', 'Browser', 'Notes', 'Agent'], 2) + `<p class="sf-note">Focus is on “Notes”. Rows are one tab stop; arrows move through them.</p>` + A('Move it down', 'Alt+↓ moves the focused row.')),
  c => PAD(KROWS(['Dashboard', 'Browser', 'Agent', 'Notes'], 3) + `<p class="sf-note ac">Moved “Notes” down. The row kept focus.</p>` + A('Resize the sidebar', 'Divider: Shift+← →.')),
  c => PAD(`<div class="sf-grid2"><div class="sf-note"><b>Sidebar width</b><br><span class="mono">240 px → 256 px</span></div><div class="sf-meter" style="margin-top:14px"><i style="width:62%"></i></div></div>` + A('Hear it announced')),
  c => PAD(SRL(['Moved Notes down, position 4 of 4.', 'Sidebar width 256 pixels.']) + A('Press Esc')),
  c => PAD(KROWS(['Dashboard', 'Browser', 'Notes', 'Agent'], 2) + `<p class="sf-note">Esc cancelled the move: back to the original order, announced as “Cancelled”.</p>` + A('Done'))
]);
def('A11Y-08', [
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: `<div class="sf-ov" style="place-items:start center;background:rgba(10,12,20,.2)"><div class="sf-sheet" style="margin-top:20px" aria-label="Palette"><div class="sf-inp w" style="display:flex;align-items:center">Search or run a command</div></div></div>` }), 'Inspect the input', 'The palette and Settings search share one pattern.'),
  c => PAD(`<div class="sf-inp w" style="display:flex;align-items:center">dark</div><div class="sf-term">&lt;input <span class="a">role="combobox"</span> aria-expanded="true" aria-controls="list" aria-autocomplete="list"&gt;</div>` + A('Look at the list')),
  c => PAD(`<div class="sf-inp w" style="display:flex;align-items:center">dark</div><div class="sf-lines" id="list" role="listbox" aria-label="Results">${rowsLi([{ t: 'Theme: Dark' }, { t: 'Dark Sidebar tint' }]).replace(/<div class="sf-lines">|<\/div>$/g, '')}</div>` + A('Move through it')),
  c => PAD(`<div class="sf-lines" role="listbox"><div class="sf-li hl" role="option" aria-selected="true" id="o1"><div class="g"><b>Theme: Dark</b></div></div><div class="sf-li" role="option"><div class="g"><b>Dark Sidebar tint</b></div></div></div><div class="sf-term">aria-activedescendant="<span class="a">o1</span>"</div>${SRL(['Theme Dark, 1 of 2.'])}` + A('Press Enter')),
  c => UNDER(SH({ on: 'Notes', main: NOTEP, over: TOAST('Theme: Dark', 'Applied. Focus is back in Notes.') }), 'Done', '')
]);
def('A11Y-09', [
  c => PAD(`<div class="sf-diff" role="img" aria-label="Diff"><div class="r">- background: #fff;</div><div class="a">+ background: var(--surface);</div><div>  color: var(--ink);</div></div>` + A('Read it in words')),
  c => PAD(`<div class="sf-diff"><div class="r"><b>Removed</b> background: #fff;</div><div class="a"><b>Added</b> background: var(--surface);</div><div><b>Unchanged</b> color: var(--ink);</div></div>` + A('Check status chips')),
  c => PAD(`<div class="sf-kbar">${chip('✓ Passed', 'ok')}${chip('✕ Failed', 'er')}${chip('⊘ Denied', 'er')}${chip('… Running', 'ac')}${chip('! Needs you', 'wn')}</div><p class="sf-note">Every status has an icon and a word; colour only adds to it.</p>` + A('View in greyscale')),
  c => PAD(`<div class="sf-gs"><div class="sf-diff"><div class="r"><b>Removed</b> background: #fff;</div><div class="a"><b>Added</b> background: var(--surface);</div></div><div class="sf-kbar" style="margin-top:8px">${chip('✓ Passed', 'ok')}${chip('✕ Failed', 'er')}${chip('⊘ Denied', 'er')}</div></div><p class="sf-note ac">Greyscale: still unambiguous.</p>` + A('Done'))
]);
def('A11Y-10', [
  c => UNDER(SH({ on: 'Notes', title: 'Reader · report.pdf', main: '<div class="sf-note">VoiceOver is on. Reader offers Reflow first.</div>' }), 'Switch to Reflow', ''),
  c => PAD(H('Reflow view', 'An article, not a picture of pages') + `<div class="sf-term">article\n  heading 1  Quarterly report\n  heading 2  Highlights\n  paragraph  Revenue grew 12 %…\n  heading 2  Risks</div>` + A('Open the table')),
  c => PAD(`<table class="sf-card" style="width:100%;border-collapse:collapse;font-size:12.5px"><thead><tr><th scope="col" style="text-align:left;padding:8px">Region</th><th scope="col" style="padding:8px">Q3</th><th scope="col" style="padding:8px">Q4</th></tr></thead><tbody><tr><th scope="row" style="text-align:left;padding:8px">EMEA</th><td style="padding:8px">4.1</td><td style="padding:8px">4.6</td></tr><tr><th scope="row" style="text-align:left;padding:8px">APAC</th><td style="padding:8px">2.9</td><td style="padding:8px">3.2</td></tr></tbody></table>` + A('Open a scanned page', 'Headers are linked to cells: “APAC, Q4, 3.2”.')),
  c => PAD(K({ t: 'info', h: 'Page 7 is a scan', w: 'It has no text layer.', s: 'Pages 1 to 6 are fine.', d: 'Use the text fallback for this page.', a: 'I can read the scan and put the text here.', b: btn('Text fallback', 'primary', 'data-flow-next') }))
]);
def('A11Y-11', [
  c => PH(`<div class="top"><b>Settings</b></div><div class="bd"><div class="sf-chip ac">Touch density</div><p class="sf-note">pointer: coarse → targets 44 px.</p>${nx('Check the targets', 'primary')}</div>`),
  c => PH(`<div class="top"><b>Notes</b></div><div class="bd">${['Weekly plan', 'Relay copy', 'Dusk review'].map(n => `<div class="sf-li" style="min-height:44px;outline:1px dashed var(--accent)"><div class="g"><b>${n}</b></div><span class="m">44 px</span></div>`).join('')}${nx('Find hover-only actions', 'primary')}</div>`),
  c => PAD(`<div class="sf-side-by"><div><span class="sf-lab">Mouse</span><div class="sf-li">Weekly plan <span class="m">✕ shows on hover</span></div></div><div><span class="sf-lab">Touch</span><div class="sf-li" style="min-height:44px">Weekly plan ${btn('✕')}</div></div></div><p class="sf-note">Under touch nothing waits for a hover.</p>` + A('Try a long press')),
  c => PH(`<div class="top"><b>Notes</b></div><div class="bd"><div class="sf-li hl" style="min-height:44px"><div class="g"><b>Weekly plan</b></div><span class="sf-chip ac">holding…</span></div><div class="sf-menu"><div>Open in pane</div><div>Rename</div><div>Move to stack</div></div>${nx('Done', 'primary')}</div>`)
]);
def('A11Y-12', [
  c => UNDER(SH({ on: 'Terminal', main: '<div class="sf-term">$ npm test\n✓ 212 passed</div>' }), 'Move focus to the output', 'VoiceOver is on.'),
  c => UNDER(SH({ on: 'Terminal', main: '<div class="sf-term" style="outline:2px solid var(--pa)" role="region" aria-label="Scrollback">$ npm test\n✓ 212 passed</div>' }), 'Read as text', 'The scrollback is a labelled region, not pixels.'),
  c => PAD(`<div class="sf-lines" role="list"><div class="sf-li"><div class="g"><b>Command</b><span>npm test</span></div></div><div class="sf-li"><div class="g"><b>Output</b><span>212 passed, 0 failed</span></div></div><div class="sf-li"><div class="g"><b>Exit</b><span>0</span></div></div></div>` + A('Jump between commands')),
  c => PAD(SRL(['Commands, 3 items.', 'Command 2 of 3: npm test. Exit 0.']) + A('Done', 'The rotor lists commands; next and previous command keys move by block.'))
]);
def('A11Y-13', [
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-inp w" style="display:flex;justify-content:space-between;align-items:center"><span>Ask the agent…</span><button type="button" class="sf-chip ac pick">Hold to talk</button></div>` }), 'Hold to talk', 'Same words as typing, hands free.'),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub me">Summarise Friday’s notes.</div><div class="sf-bub">Agent: sending…</div>` }), 'See the captions', 'Your words go to the Agent as text.'),
  c => UNDER(SH({ on: 'Agent', main: `<div class="sf-bub me">Summarise Friday’s notes.</div>`, over: `<div class="sf-note ac" style="position:absolute;left:12px;right:12px;bottom:10px;text-align:center;font-size:1.1em">“Friday you reviewed Dusk contrast and planned Relay copy.”</div>` }), 'Choose if it speaks', 'Captions show on stage as it speaks.'),
  c => PAD(G('Voice', R('Speak replies', 'Optional. Text is always there.', tog('spk', V(c, 'spk', false), 'Speak replies'), { hl: true })) + A('Done', 'Voice is an input alternative, never a requirement.'))
]);

// ================================================================ exports
window.SETTINGS_RENDERERS = REND;
window.SETTINGS_KIT = { e, CSS, nx, V, seg, tog, selc, inp, rng, chk, kbd, chip, btn, dots, ACC, H, G, R, SW, PAD, OV, TOAST, TERM, PV, SH, LV, K, PH, rowsLi, QR, hits, SIDX, wire, REND, F };
}
