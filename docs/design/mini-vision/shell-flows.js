{
// Shell area: kit (a drawn Mini window, panes, menus, dialogs) + the 34 SHL flow screens. Exposes window.SHELL_KIT and window.SHELL_RENDERERS.
const css = `
.fp .fp-win{background:none;box-shadow:none;overflow:visible;max-width:920px}
.fp .fp-win>.win-bar{display:none}
.fp .fp-screen{min-height:0}
.sx{container-type:inline-size;position:relative;display:flex;flex-direction:column;height:var(--h,330px);max-width:100%;border-radius:12px;background:var(--win-bg);box-shadow:var(--win-shadow);overflow:hidden;color:var(--ink);font:12px/1.35 var(--font);text-align:left}
.sx *{min-width:0}
.sx button,.sx input{font:inherit;color:inherit}
.sx .btn{min-height:28px;padding:0 11px;font-size:12px;border-radius:8px}
.sx-band{flex:none;display:flex;align-items:center;gap:6px;height:36px;padding:0 10px;background:var(--win-bar);border-bottom:1px solid var(--hair);position:relative;z-index:3;transition:opacity .35s,transform .35s}
.sx-band.slim{height:30px}
.sx-lights{display:inline-flex;gap:8px;margin-right:6px;flex:none}
.sx-lights i{width:12px;height:12px;border-radius:50%;background:#ff5f57;box-shadow:inset 0 0 0 .5px rgba(0,0,0,.2)}
.sx-lights i:nth-child(2){background:#febc2e}.sx-lights i:nth-child(3){background:#28c840}
button.sx-lights{border:0;background:none;padding:6px 4px;margin:0 2px 0 -4px;cursor:pointer}
.sx-ws{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 8px;border-radius:7px;font-weight:600;white-space:nowrap;flex:none}
.sx-ws i{width:14px;height:14px;border-radius:4px;background:linear-gradient(135deg,var(--accent),var(--wild))}
.sx-ttl{color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:26ch}
.sx-url{display:flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:7px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2);color:var(--ink-2);flex:1 1 120px;max-width:280px;white-space:nowrap;overflow:hidden}
.sx-isl{margin:0 auto;display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 10px;border-radius:999px;background:var(--ink);color:var(--bg);font-size:11px;white-space:nowrap;flex:none}
.sx-isl.q{background:var(--surface);color:var(--muted);box-shadow:0 0 0 .5px var(--hair-2)}
.sx-r{margin-left:auto;display:flex;align-items:center;gap:2px;flex:none}
.sx-isl+.sx-r{margin-left:0}
.sx-ib{position:relative;display:inline-grid;place-items:center;width:26px;height:26px;border:0;border-radius:7px;background:transparent;color:var(--ink-2);flex:none}
button.sx-ib{cursor:pointer}.sx-ib:hover{background:var(--hair)}.sx-ib.on{background:var(--accent-wash);color:var(--accent)}
.sx-dot{position:absolute;top:3px;right:3px;min-width:8px;height:8px;border-radius:99px;background:var(--wild)}
.sx-wd{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 8px;border-radius:6px;font-size:11px;color:var(--ink-2);background:var(--hair);white-space:nowrap}
.sx-chip{display:inline-flex;align-items:center;gap:5px;height:22px;padding:0 9px;border-radius:999px;font-size:11px;background:var(--accent-wash);color:var(--accent);white-space:nowrap}
.sx-capw{align-self:stretch;display:flex;margin:0 -10px 0 6px}
.sx-cap{display:inline-grid;place-items:center;width:44px;border:0;background:transparent;color:var(--ink)}
.sx-cap:hover{background:var(--hair)}.sx-cap.x:hover{background:#c42b1c;color:#fff}
.sx-lc{width:20px;height:20px;border-radius:50%;border:0;background:var(--hair-2);display:inline-grid;place-items:center;margin-left:6px}
.sx-body{flex:1;display:flex;min-height:0;position:relative}
.sx-side{position:relative;flex:none;width:146px;display:flex;flex-direction:column;gap:1px;padding:8px 6px;background:var(--surface-2);border-right:1px solid var(--hair);overflow:hidden;transition:opacity .35s,transform .35s}
.sx-side.sheet{position:absolute;inset:0 auto 0 0;z-index:6;width:190px;background:var(--surface);box-shadow:12px 0 32px -10px rgba(0,0,0,.4)}
.sx-sh{padding:8px 8px 3px;font:600 10px/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
.sx-sr{display:flex;align-items:center;gap:7px;height:24px;padding:0 8px;border-radius:6px;color:var(--ink-2);border:0;background:transparent;text-align:left;white-space:nowrap;overflow:hidden;width:100%}
button.sx-sr{cursor:pointer}.sx-sr:hover{background:var(--hair)}.sx-sr.on{background:var(--accent-wash);color:var(--accent);font-weight:600}
.sx-sr small{margin-left:auto;color:var(--muted);font-size:10px}
@container (max-width:520px){.sx-side:not(.sheet){display:none}}.sx-side.full{display:flex!important}
.sx-main{flex:1;display:flex;flex-direction:column;min-width:0;position:relative}
.sx-strip{flex:none;display:flex;align-items:center;gap:8px;height:28px;padding:0 10px;background:var(--accent-wash);border-bottom:1px solid var(--hair)}
.sx-strip .sp,.sx-ph .sp{flex:1}
.sx-panes{flex:1;display:grid;grid-template-columns:var(--cols,1fr);gap:1px;background:var(--hair);min-height:0;position:relative;transition:grid-template-columns .3s cubic-bezier(.3,.7,.2,1)}
.sx-pane{position:relative;display:flex;flex-direction:column;background:var(--win-bg);min-height:0;overflow:hidden;transition:opacity .4s,filter .4s}
.sx-pane.f::after{content:"";position:absolute;inset:0;box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--accent) 60%,transparent);pointer-events:none}
.sx-pane.empty{background:var(--surface-2);align-items:center;justify-content:center;color:var(--muted)}
.sx-pane.fade{opacity:.1}.sx-pane.soft{opacity:.38}
.sx-ph{flex:none;display:flex;align-items:center;gap:6px;height:28px;padding:0 8px;border-bottom:1px solid var(--hair);font-size:11.5px}
.sx-ph b{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.sx-ph em{font-style:normal;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.sx-ph .ico{color:var(--muted);display:inline-flex}
.sx-pb{flex:1;min-height:0;overflow:hidden;padding:10px;display:flex;flex-direction:column;gap:6px}
.sx-dock{flex:none;height:var(--dh,34%);border-top:1px solid var(--hair);display:flex;flex-direction:column;background:var(--win-bg);position:relative}
.sx-dock.mini{height:28px}
.b{display:block;height:6px;border-radius:3px;background:var(--hair-2);flex:none}
.b.s{height:5px;opacity:.7}.b.a{background:var(--accent);opacity:.55}.b.w{background:var(--wild);opacity:.6}.b.g{background:var(--ground-ink);opacity:.55}
.sx-hero{height:48px;border-radius:8px;flex:none;background:linear-gradient(120deg,var(--stage-a),var(--stage-b))}
.sx-nt{font-size:14px;font-weight:700;letter-spacing:-.01em}
.sx-code{display:flex;gap:8px;align-items:center;font:10.5px var(--mono);color:var(--muted)}.sx-code span{width:10px;text-align:right;flex:none}.sx-code .b{height:5px}
.sx-bub{max-width:84%;padding:6px 9px;border-radius:10px;background:var(--surface-2);font-size:11px;color:var(--ink-2)}.sx-bub.me{align-self:flex-end;background:var(--accent-wash);color:var(--ink)}
.sx-term{margin:-10px;padding:10px;flex:1;background:#101114;color:#cfd2da;font:10.5px/1.55 var(--mono);overflow:hidden}.sx-term b{color:#7ee0a5;font-weight:500}
.sx-ov{position:absolute;inset:0;z-index:7;display:flex;align-items:flex-start;justify-content:center;padding:14px}
.sx-ov.scrim{background:rgba(10,10,14,.34)}.sx-ov.mid{align-items:center}
.sx-pop{position:absolute;z-index:8;min-width:190px;max-width:94%;padding:5px;border-radius:10px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2),0 14px 34px -8px rgba(0,0,0,.4)}
.sx-mi{display:flex;align-items:center;gap:8px;width:100%;min-height:27px;padding:3px 9px;border:0;border-radius:6px;background:transparent;text-align:left;color:var(--ink);line-height:1.25}
button.sx-mi{cursor:pointer}.sx-mi:hover,.sx-mi.on{background:var(--accent);color:var(--on-accent)}
.sx-mi small{display:block;opacity:.7;font-size:10.5px}.sx-mi kbd{margin-left:auto;font:11px var(--font);opacity:.65;white-space:nowrap}
.sx-mi.dim{color:var(--muted)}.sx-msep{height:1px;background:var(--hair);margin:4px 2px}.sx-mh{padding:6px 9px 3px;font:600 10px/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;color:var(--muted)}
[data-hint]{animation:sx-pulse 1.8s ease-out infinite}
@keyframes sx-pulse{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--accent) 55%,transparent)}100%{box-shadow:0 0 0 9px transparent}}
.sx-toast{position:absolute;z-index:9;left:50%;bottom:12px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;padding:6px 7px 6px 14px;border-radius:999px;background:var(--ink);color:var(--bg);white-space:nowrap;max-width:94%}
.sx-toast button{border:0;border-radius:999px;padding:3px 11px;background:color-mix(in srgb,var(--bg) 20%,transparent);cursor:pointer;color:var(--bg);font-weight:600}
.sx-dlg{width:min(390px,100%);padding:16px;border-radius:14px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2),0 24px 60px -12px rgba(0,0,0,.5);display:grid;gap:10px;font-size:12.5px}
.sx-dlg h4{font-size:14px}.sx-dlg p{color:var(--ink-2)}
.sx-acts{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
.sx-pal{width:min(430px,100%);border-radius:12px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2),0 24px 60px -12px rgba(0,0,0,.5);padding:6px}
.sx-pal .in{display:flex;align-items:center;gap:8px;height:34px;padding:0 10px;border-bottom:1px solid var(--hair);margin-bottom:4px;font-size:13px}
.caret{width:1px;height:15px;background:var(--accent);animation:sx-blink 1s steps(2) infinite}@keyframes sx-blink{50%{opacity:0}}
.gl{display:inline-grid;grid-template-columns:var(--c);gap:1px;width:26px;height:18px;border-radius:3px;overflow:hidden;background:var(--hair-2);box-shadow:0 0 0 1px var(--hair-2);flex:none}
.gl i{background:var(--surface)}.gl i.dk{grid-column:1/-1;background:var(--accent-wash)}.gl.d{grid-template-rows:2fr 1fr}.gl i.on{background:var(--accent-wash)}
.fx-in{height:28px;width:100%;border-radius:7px;border:1px solid var(--hair-2);background:var(--surface);padding:0 9px}
.fx-lb{display:grid;gap:4px;font-weight:600;font-size:11.5px;color:var(--ink-2)}
.fx-opt{display:flex;align-items:center;gap:9px;padding:7px 9px;border-radius:8px;border:1px solid var(--hair);background:var(--surface);cursor:pointer;width:100%;text-align:left}
.fx-opt small{display:block;color:var(--muted);font-weight:400}.fx-opt[aria-checked=true],.fx-opt.on{border-color:var(--accent);background:var(--accent-wash)}
.fx-radio{width:13px;height:13px;border-radius:50%;border:1.5px solid var(--hair-2);flex:none}.on>.fx-radio,[aria-checked=true]>.fx-radio{border:4px solid var(--accent)}
.fx-box{width:14px;height:14px;border-radius:4px;border:1.5px solid var(--hair-2);display:inline-grid;place-items:center;flex:none;font-size:10px;color:var(--on-accent)}.on>.fx-box,[aria-checked=true]>.fx-box{background:var(--accent);border-color:var(--accent)}
.fx-sw{width:30px;height:18px;border-radius:99px;background:var(--hair-2);position:relative;flex:none;border:0;padding:0}.fx-sw::after{content:"";position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:#fff;transition:left .2s}.fx-sw[aria-checked=true]{background:var(--accent)}.fx-sw[aria-checked=true]::after{left:14px}
.fx-n{position:absolute;z-index:6;width:17px;height:17px;border-radius:50%;background:var(--wild);color:#fff;font:700 10px/17px var(--mono);text-align:center;box-shadow:0 0 0 2px var(--win-bg)}
.fx-legend{display:grid;gap:5px;margin:10px 2px 0;padding:0;list-style:none;font-size:12.5px;color:var(--ink-2);grid-template-columns:repeat(auto-fit,minmax(210px,1fr))}
.fx-legend li{display:flex;gap:8px;align-items:baseline}.fx-legend b{flex:none;width:17px;height:17px;border-radius:50%;background:var(--wild);color:#fff;font:700 10px/17px var(--mono);text-align:center}
.fx-cap{margin:10px 2px 0;font-size:12.5px;color:var(--ink-2)}.fx-cap strong{color:var(--ink)}
.fx-stage{position:relative;height:var(--h,340px);container-type:inline-size}
.fx-w{position:absolute;transition:left .5s cubic-bezier(.3,.7,.2,1),top .5s cubic-bezier(.3,.7,.2,1),opacity .4s,transform .5s}
.fx-w .sx{height:100%}
.fx-edge{position:absolute;top:8%;bottom:8%;width:5px;border-radius:5px;z-index:9;background:var(--accent);box-shadow:0 0 14px 3px var(--accent);opacity:var(--o,.5)}
.fx-lit{position:absolute;z-index:6;display:grid;place-items:center;border-radius:8px;font-weight:600;color:var(--accent);background:var(--accent-wash);box-shadow:inset 0 0 0 2px var(--accent)}
.fx-zone{position:absolute;z-index:5;display:grid;place-items:center;border-radius:8px;border:1.5px dashed var(--hair-2);color:var(--muted);font-size:11px;transition:all .15s}
.fx-zone.lit{border:2px solid var(--accent);background:var(--accent-wash);color:var(--accent);font-weight:600}
.fx-grip{position:absolute;top:0;bottom:0;width:11px;margin-left:-5px;z-index:4;cursor:col-resize;display:grid;place-items:center;touch-action:none}
.fx-grip::after{content:"";width:3px;height:36px;border-radius:3px;background:var(--hair-2);transition:background .15s,height .15s}.fx-grip:hover::after,.fx-grip:focus-visible::after,.fx-grip.drag::after{background:var(--accent);height:56px}
.fx-grip.snap::after{background:var(--wild)}
.fx-ghost{position:absolute;z-index:9;pointer-events:none;padding:5px 10px;border-radius:8px;background:var(--surface);box-shadow:0 0 0 1.5px var(--accent),0 10px 24px -6px rgba(0,0,0,.4);font-weight:600;white-space:nowrap}
.fx-tab{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:7px;border:0;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2);cursor:grab}
.fx-card{padding:10px 12px;border-radius:10px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2)}
.fx-row{display:flex;align-items:center;gap:9px;padding:7px 9px;border-radius:8px}.fx-row+.fx-row{border-top:1px solid var(--hair)}
.fx-ava{width:24px;height:24px;border-radius:50%;display:grid;place-items:center;font-size:10px;font-weight:700;color:#fff;background:var(--accent);flex:none}
.fx-split{display:grid;grid-template-columns:1fr 1fr;gap:12px}
@container (max-width:560px){.fx-split{grid-template-columns:1fr}}
.fx-wrap{container-type:inline-size;display:grid;gap:12px}
.fx-sel{outline:2px solid var(--accent);outline-offset:-2px;background:var(--accent-wash)}
.fx-outline{outline:1.5px dashed var(--accent);outline-offset:-3px;position:relative}
.fx-outline[data-lb]::before{content:attr(data-lb);position:absolute;top:2px;left:4px;z-index:5;padding:1px 5px;border-radius:4px;background:var(--accent);color:var(--on-accent);font:600 9px/1.4 var(--mono)}
.fx-lock{position:absolute;inset:0;z-index:20;display:grid;place-items:center;padding:14px;background:color-mix(in srgb,var(--bg) 70%,transparent);backdrop-filter:blur(22px) saturate(1.3)}
.fx-shake{animation:fx-sh .4s}@keyframes fx-sh{25%{transform:translateX(-6px)}75%{transform:translateX(6px)}}
.fx-redact{display:inline-block;height:.8em;width:6em;vertical-align:-1px;border-radius:3px;background:var(--hair-2)}
.fx-ring{width:36px;height:36px;border-radius:50%;background:conic-gradient(var(--ground-ink) calc(var(--p,0)*1%),var(--hair) 0);display:grid;place-items:center}.fx-ring::after{content:"";width:26px;height:26px;border-radius:50%;background:var(--surface)}
.sx.skel .sx-ph b,.sx.skel .sx-ws,.sx.skel .sx-sr,.sx.skel .sx-ttl,.sx.skel .sx-nt,.sx.skel .sx-wd{color:transparent;background:var(--hair-2);border-radius:4px;box-shadow:none}.sx.skel .sx-ph .ico,.sx.skel .sx-sr svg,.sx.skel .sx-sh{opacity:.25}
.sx.ghost .sx-pb,.sx.ghost .sx-side{opacity:.68;filter:blur(.3px)}
.sx.focus .sx-band{background:transparent;border-color:transparent}.sx.focus .sx-band>*:not(.keep){opacity:0;pointer-events:none}.sx.focus .sx-side:not(.sheet){opacity:0;transform:translateX(-12px)}.sx.focus .sx-pane:not(.f){opacity:.1}
.fx-dockbar{display:flex;gap:8px;justify-content:center;padding:6px 10px;border-radius:14px;background:color-mix(in srgb,var(--surface) 70%,transparent);box-shadow:0 0 0 .5px var(--hair-2);width:max-content;max-width:100%;margin:0 auto}
.fx-dockbar span{position:relative;width:30px;height:30px;border-radius:8px;background:var(--hair-2);display:grid;place-items:center}.fx-dockbar span.mini{background:linear-gradient(135deg,var(--accent),var(--wild))}.fx-dockbar span.run::after{content:"";position:absolute;bottom:-5px;left:50%;margin-left:-2px;width:4px;height:4px;border-radius:50%;background:var(--ink)}
.fx-bounce{animation:fx-bn 1s ease-in-out infinite}@keyframes fx-bn{50%{transform:translateY(-12px)}}
.fx-desk{border-radius:12px;padding:12px;background:linear-gradient(135deg,var(--stage-a),var(--stage-b));min-height:140px;position:relative;overflow:hidden}
.fx-menubar{display:flex;align-items:center;gap:10px;height:22px;padding:0 10px;border-radius:6px;background:color-mix(in srgb,var(--surface) 75%,transparent);font-size:11px}.fx-menubar .sp{flex:1}
.fx-pill{position:absolute;z-index:6;left:50%;top:8px;transform:translateX(-50%);padding:2px 10px;border-radius:99px;background:var(--ink);color:var(--bg);font:600 11px var(--mono)}
.fx-ruler{position:relative;height:22px;margin:0 0 -22px}.fx-ruler i{position:absolute;bottom:0;width:1px;height:8px;background:var(--hair-2)}.fx-ruler i.hot{background:var(--wild);height:14px}.fx-ruler b{position:absolute;bottom:10px;transform:translateX(-50%);font:600 9px var(--mono);color:var(--muted)}
.ovh>*{pointer-events:auto}
.sx.reg .sx-band,.sx.reg .sx-side,.sx.reg .sx-pane{outline:1.5px dashed var(--accent);outline-offset:-3px}
.sx.reg .sx-band::after,.sx.reg .sx-side::after,.sx.reg .sx-pane::before{position:absolute;z-index:6;padding:1px 5px;border-radius:4px;background:var(--accent);color:var(--on-accent);font:600 9px/1.4 var(--mono)}
.sx.reg .sx-band::after{content:"shell.topband";left:10px;bottom:-9px}.sx.reg .sx-side::after{content:"shell.sidebar";left:6px;bottom:6px}.sx.reg .sx-pane::before{content:attr(data-k) "/body";right:6px;bottom:6px}
.sx.sel .sx-side{outline:2px solid var(--wild);background:var(--wild-wash)}
.sx-pane.fs .sx-ph{padding-left:72px;border-bottom-color:transparent}
.fx-prog{height:5px;border-radius:3px;background:var(--hair);overflow:hidden}.fx-prog i{display:block;height:100%;background:var(--accent)}
.dk{position:relative;height:330px;border-radius:12px;overflow:hidden;background:linear-gradient(135deg,var(--stage-a),var(--stage-b));box-shadow:var(--win-shadow);user-select:none}
.dk [data-drag]{touch-action:none}
.dk [hidden]{display:none!important}
.dk-confirm{position:absolute;inset:0;z-index:50}
.dk-closed{position:absolute;inset:0;z-index:7;display:grid;place-items:center;align-content:center;gap:10px;text-align:center;color:var(--ink)}
.dk-os .dk-cb,.sx-band .dk-cb{margin-left:auto}.sx-band .dk-cb{align-self:stretch;margin:0 -10px 0 6px}.dk-w.fl .sx-band .sx-r{align-self:stretch;align-items:center;margin-right:-10px}.dk-w.fl .sx-band .sx-r .dk-cb{margin:0 0 0 6px}
.dk-mbar{position:absolute;left:0;right:0;top:0;z-index:30;height:22px;display:flex;align-items:center;gap:12px;padding:0 10px;background:color-mix(in srgb,var(--win-bar) 80%,transparent);font-size:11px;transition:transform .25s}
.dk-mbar b{font-weight:700}.dk.fs .dk-mbar{transform:translateY(-100%)}
.dk-area{position:absolute;left:0;right:0;top:22px;bottom:0}.dk.win .dk-area,.dk.gnome .dk-area,.dk.kde .dk-area{top:0;bottom:34px}.dk.fs .dk-area{top:0}
.dk-w{position:absolute;z-index:5;display:flex;flex-direction:column;min-width:150px;transition:left .22s,top .22s,width .22s,height .22s}.dk-w.drag{transition:none}
.dk-w[hidden]{display:none}.dk-w .sx{flex:1;height:auto;min-height:0;border-radius:0}.dk-w.round .sx{border-radius:10px}
.dk-w.mac,.dk-w.mac .sx{border-radius:12px}.dk.fs .dk-w,.dk-w.max.mac{border-radius:0}
.dk-os{display:flex;align-items:center;gap:8px;height:34px;flex:none;padding:0 0 0 10px;background:var(--surface-2);position:relative;z-index:6;cursor:grab;border-radius:10px 10px 0 0}
.dk-w.max .dk-os{border-radius:0}.dk-os .sx-ttl{max-width:none}
.dk-os.gnome{height:38px;justify-content:center;padding:0 8px;background:var(--win-bar)}.dk-os.gnome .sx-ttl{color:var(--ink);font-weight:700;margin:0 auto}
.dk-os.kde{background:color-mix(in srgb,var(--accent) 14%,var(--win-bar))}.dk-os.kde .sx-ttl{margin:0 auto;color:var(--ink)}
.dk-os.left{flex-direction:row-reverse;padding:0 10px 0 0}
.dk-cb{display:flex;align-self:stretch;position:relative}.dk-cb .sx-cap{height:100%}
.dk-gcb{display:flex;gap:7px;align-items:center}.dk-gcb button{width:22px;height:22px;border-radius:50%;border:0;background:var(--hair-2);display:inline-grid;place-items:center;cursor:pointer}.dk-gcb button:hover{background:var(--ink-2);color:var(--bg)}.dk-gcb button.x:hover{background:#c42b1c;color:#fff}
.dk-kcb{display:flex;gap:2px}.dk-kcb button{width:24px;height:24px;border-radius:4px;border:0;background:transparent;display:inline-grid;place-items:center;cursor:pointer;color:var(--ink)}.dk-kcb button:hover{background:var(--hair-2)}.dk-kcb button.x:hover{background:#c42b1c;color:#fff}
.dk-tl{display:inline-flex;gap:8px;margin-right:6px;flex:none}.dk-tl button{position:relative;width:12px;height:12px;border-radius:50%;border:0;padding:0;background:#ff5f57;display:inline-grid;place-items:center;color:rgba(0,0,0,.6);cursor:pointer}
.dk-tl button:nth-child(2){background:#febc2e}.dk-tl button:nth-child(3){background:#28c840}.dk-tl button svg{opacity:0;width:8px;height:8px}
.dk-tl:hover button svg,.dk-tl:focus-within button svg{opacity:1}.dk-tl button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.dk.fs .dk-tl{opacity:0}.dk.fs .sx-band:hover .dk-tl,.dk.fs .sx-band:focus-within .dk-tl{opacity:1}
.dk-maxw{position:relative;display:flex;align-self:stretch}
.dk-snap{display:none;position:absolute;right:0;top:100%;z-index:40;width:max-content;padding:8px;gap:8px;grid-template-columns:repeat(3,64px);border-radius:10px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2),0 12px 28px -6px rgba(0,0,0,.45)}
.dk-maxw:hover .dk-snap,.dk-maxw:focus-within .dk-snap,.dk-snap.open{display:grid}
.dk-lay{position:relative;height:42px;border-radius:5px;background:var(--hair);overflow:hidden}
.dk-lay button{position:absolute;border:1.5px solid var(--hair);border-radius:3px;background:var(--surface-2);padding:0;cursor:pointer}.dk-lay button:hover,.dk-lay button:focus-visible{background:var(--accent);border-color:var(--accent)}
.dk-tile{position:absolute;z-index:4;border-radius:10px;background:var(--accent-wash);box-shadow:inset 0 0 0 2px var(--accent);pointer-events:none;transition:all .15s}
.dk-task{position:absolute;left:0;right:0;bottom:0;z-index:30;height:34px;display:flex;align-items:center;gap:6px;padding:0 10px;background:color-mix(in srgb,var(--win-bar) 85%,transparent);backdrop-filter:blur(10px)}
.dk-task .btn{min-height:24px;padding:0 9px;font-size:11px}.dk-task .sp{flex:1}
.dk-dock{position:absolute;left:50%;bottom:6px;transform:translateX(-50%);z-index:30;display:flex;gap:8px;align-items:center;padding:5px 10px;border-radius:14px;background:color-mix(in srgb,var(--surface) 70%,transparent);box-shadow:0 0 0 .5px var(--hair-2);transition:transform .25s}
.dk.fs .dk-dock{transform:translate(-50%,140%)}
.dk-dock span,.dk-dock button{width:28px;height:28px;border-radius:8px;background:var(--hair-2);border:0;padding:0;display:inline-grid;place-items:center}
.dk-dock .mini{background:linear-gradient(135deg,var(--accent),var(--wild));cursor:pointer}.dk-dock .thumb{background:var(--surface);box-shadow:0 0 0 1.5px var(--accent);cursor:pointer;width:38px}
.dk-move{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}.dk-move .btn{min-height:28px;padding:0 10px;font-size:12px}.dk-move .lb{font-size:12px;color:var(--muted);margin-right:2px}
.dk-live{margin:8px 2px 0;font-size:12.5px;color:var(--ink-2);min-height:1.4em}
.dk-note{position:absolute;z-index:8;left:50%;bottom:44px;transform:translateX(-50%);max-width:92%;padding:5px 12px;border-radius:99px;background:var(--ink);color:var(--bg);font-size:11px;text-align:center}

.dk-w.round:not(.fl){box-shadow:var(--win-shadow);border-radius:10px}.dk-w.round:not(.fl) .sx{box-shadow:none;border-radius:0 0 10px 10px}.dk-w.max,.dk-w.max .sx,.dk-w.max .dk-os{border-radius:0!important}
.dk-sw{display:inline-flex;align-items:center;gap:8px;font-weight:600;font-size:12.5px}
.o31{display:grid;grid-template-columns:minmax(0,3fr) minmax(0,2fr);gap:12px;align-items:start}@container (max-width:620px){.o31{grid-template-columns:1fr}}
.o31-page{height:100%;overflow:auto;padding:10px;display:flex;flex-direction:column;gap:6px}
.o31-nv{position:relative;flex:1;min-height:0;border-radius:6px;overflow:hidden;box-shadow:inset 0 0 0 1.5px var(--wild)}
.o31-nv::after{content:"Native view";position:absolute;right:6px;top:4px;z-index:3;padding:1px 6px;border-radius:4px;background:var(--wild);color:#fff;font:600 9px/1.5 var(--mono)}
.o31-nv.snap{box-shadow:inset 0 0 0 1.5px var(--hair-2)}.o31-nv.snap::after{content:"Snapshot";background:var(--muted)}.o31-nv.snap .o31-page{filter:blur(2.5px) grayscale(.55);overflow:hidden;pointer-events:none}
.o31-nv.gone .o31-page{visibility:hidden}.o31-nv.gone::after{content:"Hidden";background:var(--hair-2);color:var(--ink-2)}
.o31-snapcl{padding:10px;display:flex;flex-direction:column;gap:6px}
.o31-over{position:absolute;inset:0;z-index:var(--z,7)}.o31-over.under{z-index:1}
.o31-lay{position:relative;height:52px;border-radius:9px;padding:8px 10px;display:flex;align-items:center;gap:8px;font-size:12px;background:var(--surface);box-shadow:0 0 0 .5px var(--hair-2);transition:transform .35s,opacity .35s,background .35s}
.o31-lay small{display:block;color:var(--muted)}.o31-lay.on{background:var(--accent-wash);box-shadow:inset 0 0 0 1.5px var(--accent)}.o31-lay.off{opacity:.42;border:1px dashed var(--hair-2);box-shadow:none}.o31-lay.bad{background:light-dark(rgba(179,38,30,.1),rgba(255,138,128,.14));box-shadow:inset 0 0 0 1.5px light-dark(#b3261e,#ff8a80)}
.o31-stack{display:grid;gap:8px}.o31-tl{display:grid;gap:5px;margin:0;padding:0;list-style:none;font-size:12px}.o31-tl li{display:flex;gap:8px;align-items:center;color:var(--muted);transition:color .2s}.o31-tl li b{width:16px;height:16px;border-radius:50%;background:var(--hair-2);color:var(--bg);font:700 9px/16px var(--mono);text-align:center;flex:none}.o31-tl li.done{color:var(--ink)}.o31-tl li.done b{background:var(--ground-ink)}
.o31-tab{width:100%;border-collapse:collapse;font-size:12px}.o31-tab th,.o31-tab td{padding:5px 8px;text-align:left;border-bottom:1px solid var(--hair)}.o31-tab th{font:600 10px var(--mono);text-transform:uppercase;letter-spacing:.05em;color:var(--muted)}.o31-tab td.ok{color:var(--ground-ink);font-weight:600}
`;
const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

// ---------------------------------------------------------------- kit
const E = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const IC = {
  sidebar: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M6 3v10"/>', layout: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M8 3v10"/>',
  inbox: '<path d="M2.5 9l1.8-5h7.4l1.8 5v3.5h-11z"/><path d="M2.5 9h3l.8 1.5h3.4L10.5 9h3"/>', update: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5.5v5M5.8 8.5L8 10.7l2.2-2.2"/>',
  search: '<circle cx="7" cy="7" r="4"/><path d="M10 10l3.5 3.5"/>', lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1.6"/><path d="M5.5 7V5.2a2.5 2.5 0 015 0V7"/>',
  more: '<circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/>', dock: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M2 9.5h12"/>',
  pop: '<path d="M9 2.5h4.5V7M13.5 2.5L8 8"/><path d="M12 10v2a1.5 1.5 0 01-1.5 1.5h-6A1.5 1.5 0 013 12V6a1.5 1.5 0 011.5-1.5H6"/>', x: '<path d="M4 4l8 8M12 4l-8 8"/>',
  min: '<path d="M3.5 8h9"/>', max: '<rect x="3.5" y="3.5" width="9" height="9"/>', restore: '<rect x="3.5" y="5.5" width="7" height="7"/><path d="M5.5 5.5v-2h7v7h-2"/>',
  swap: '<path d="M3 5.5h9.5M10 3l2.5 2.5L10 8M13 10.5H3.5M6 8l-2.5 2.5L6 13"/>', pin: '<path d="M6 2.5h4l-.5 4 2 2.2H4.5l2-2.2z"/><path d="M8 8.7v4.8"/>',
  share: '<path d="M8 10V2.5M5 5.2L8 2.5l3 2.7"/><path d="M3.5 8.5v4h9v-4"/>', check: '<path d="M3.5 8.5l3 3 6-7"/>', plus: '<path d="M8 3v10M3 8h10"/>',
  globe: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c2 2 2 9 0 11M8 2.5c-2 2-2 9 0 11"/>', code: '<path d="M5.5 5L2.8 8l2.7 3M10.5 5l2.7 3-2.7 3M9 3.5l-2 9"/>',
  spark: '<path d="M8 2.5l1.4 3.6 3.6 1.4-3.6 1.4L8 12.5 6.6 8.9 3 7.5l3.6-1.4z"/>', term: '<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M5 6.5L7 8.2 5 9.9M8.5 10h3"/>',
  doc: '<path d="M4 2.5h5.5L12.5 5.5v8h-8.5z"/><path d="M9.5 2.5v3h3M6 8.5h4.5M6 10.8h4.5"/>', folder: '<path d="M2.5 4.5h4l1.2 1.5h5.8v6.5h-11z"/>',
  grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
  eye: '<path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z"/><circle cx="8" cy="8" r="1.8"/>', moon: '<path d="M12.5 9.5A5 5 0 016.5 3.5a5 5 0 106 6z"/>',
  clock: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/>', user: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13c.6-2.4 2.6-3.6 5-3.6s4.4 1.2 5 3.6"/>',
  back: '<path d="M9.5 3.5L5 8l4.5 4.5"/>', fwd: '<path d="M6.5 3.5L11 8l-4.5 4.5"/>', reload: '<path d="M12.5 8a4.5 4.5 0 11-1.4-3.3M12.5 2.8v2.4h-2.4"/>', chev: '<path d="M4.5 6.5L8 10l3.5-3.5"/>',
  undo: '<path d="M5.5 4L2.8 6.7 5.5 9.4M3 6.7h6a3.5 3.5 0 010 7H6.5"/>', edit: '<path d="M3 13l.8-3L10.5 3.3a1.4 1.4 0 012 2L5.8 12z"/>', trash: '<path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M5 4.5l.5 8.5h5l.5-8.5"/>',
  shield: '<path d="M8 2.2l4.5 1.6v4c0 2.8-1.9 4.5-4.5 5.6-2.6-1.1-4.5-2.8-4.5-5.6v-4z"/>', star: '<path d="M8 2.6l1.6 3.4 3.7.4-2.8 2.5.8 3.7L8 10.7l-3.3 1.9.8-3.7L2.7 6.4l3.7-.4z"/>', box: '<rect x="3" y="3" width="10" height="10" rx="2"/>',
  bolt: '<path d="M9 2L3.8 9H8l-1 5L12.2 7H8z"/>', link: '<path d="M6.8 9.2a2.4 2.4 0 003.4 0l2-2a2.4 2.4 0 00-3.4-3.4l-.6.6M9.2 6.8a2.4 2.4 0 00-3.4 0l-2 2a2.4 2.4 0 003.4 3.4l.6-.6"/>',
  wifi: '<path d="M2.5 6.5a8 8 0 0111 0M4.8 8.8a5 5 0 016.4 0M7 11a1.4 1.4 0 012 0"/>', play: '<path d="M5 3.5l7 4.5-7 4.5z"/>', menu: '<path d="M3 4.5h10M3 8h10M3 11.5h10"/>', dl: '<path d="M8 2.5v8M5 7.8l3 3 3-3M3 13h10"/>'
};
const ic = (n, s = 14) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n] || IC.box}</svg>`;
const isCtl = o => !!o && (o.next || o.back || o.go != null || o.open || o.btn);
const A = o => !o ? '' : (o.next ? ' data-flow-next' : '') + (o.back ? ' data-flow-back' : '') + (o.go != null ? ` data-flow-go="${o.go}"` : '') + (o.open ? ` data-flow-open="${o.open}"` : '') + (o.hint ? ' data-hint' : '') + (o.raw ? ' ' + o.raw : '');
const APP = { browser: ['Browser', 'globe'], editor: ['Editor', 'code'], agent: ['Agent', 'spark'], notes: ['Notes', 'doc'], term: ['Terminal', 'term'], files: ['Files', 'folder'], board: ['Team board', 'grid'] };
const bar = (w, c = '') => `<i class="b ${c}" style="width:${w}%"></i>`;
const bars = (...ws) => ws.map(w => bar(w)).join('');
const BODY = {
  browser: () => `<div class="sx-hero"></div><b style="font-size:12px">Tideline Coffee: single-origin roasters</b>${bars(92, 78, 86, 54)}`,
  editor: () => ['a:34', 'w:58', 'g:42', ':70', 'a:26', ':64', 'w:48'].map((r, i) => { const [c, w] = r.split(':'); return `<div class="sx-code"><span>${i + 1}</span>${bar(w, c)}</div>`; }).join(''),
  agent: () => `<div class="sx-bub me">Summarise the three roaster pages</div><div class="sx-bub">Reading 3 sources… 2 of 3 done.</div><div class="sx-bub">${bars(100, 70).replace(/class="b /g, 'class="b s ')}</div>`,
  notes: () => `<div class="sx-nt">Launch brief</div>${bars(94, 82, 88, 58)}<div style="display:flex;gap:6px;align-items:center">${ic('check', 11)}${bar(46, 'a')}</div>`,
  term: () => `<div class="sx-term"><b>~/launch</b> $ pnpm test<br>✓ 42 passed<br><b>~/launch</b> $ <i class="caret" style="display:inline-block;vertical-align:-3px"></i></div>`,
  files: () => [70, 52, 64, 40].map(w => `<div style="display:flex;gap:7px;align-items:center">${ic('folder', 11)}${bar(w)}</div>`).join(''),
  board: () => `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">${[0, 1, 2, 3].map(() => `<div class="fx-card" style="padding:6px">${bars(80, 50)}</div>`).join('')}</div>`
};
function pane(o) {
  const a = APP[o.k] || APP.notes;
  const acts = o.acts === false ? '' : o.acts != null ? o.acts : (isCtl(o.menu) ? `<button type="button" class="sx-ib" style="width:22px;height:22px" aria-label="Pane menu"${A(o.menu)}>${ic('more', 12)}</button>` : `<span class="sx-ib" style="width:22px;height:22px" aria-hidden="true">${ic('more', 12)}</span>`);
  if (o.empty) return `<section class="sx-pane empty${o.cls ? ' ' + o.cls : ''}">${o.empty}</section>`;
  return `<section class="sx-pane${o.f ? ' f' : ''}${o.cls ? ' ' + o.cls : ''}" data-k="${o.k}"><header class="sx-ph"><span class="ico">${ic(a[1], 12)}</span><b>${E(o.t || a[0])}</b>${o.sub ? `<em>${E(o.sub)}</em>` : ''}<span class="sp"></span>${acts}</header><div class="sx-pb">${o.body != null ? o.body : BODY[o.k]()}</div>${o.ov || ''}</section>`;
}
const caps = plat => plat === 'win' ? `<span class="sx-capw" aria-hidden="true"><i class="sx-cap">${ic('min', 11)}</i><i class="sx-cap">${ic('max', 11)}</i><i class="sx-cap x">${ic('x', 11)}</i></span>`
  : plat === 'linux' ? `<span style="display:inline-flex" aria-hidden="true"><i class="sx-lc">${ic('min', 9)}</i><i class="sx-lc">${ic('max', 9)}</i><i class="sx-lc">${ic('x', 9)}</i></span>` : '';
const ib = (n, label, o) => isCtl(o) ? `<button type="button" class="sx-ib${o.on ? ' on' : ''}" aria-label="${E(label)}" title="${E(label)}"${A(o)}>${ic(n)}${o.dot ? '<i class="sx-dot"></i>' : ''}</button>` : `<span class="sx-ib${o && o.on ? ' on' : ''}" aria-hidden="true">${ic(n)}${o && o.dot ? '<i class="sx-dot"></i>' : ''}</span>`;
const nn = (o, k, html) => o.n && o.n[k] ? `<span style="position:relative;display:inline-flex;align-items:center">${html}<i class="fx-n" style="top:100%;left:50%;margin:-1px 0 0 -8px">${o.n[k]}</i></span>` : html;
function band(o = {}) {
  const hide = o.hide || [], h = k => !hide.includes(k), plat = o.plat || 'mac';
  const lights = plat === 'mac' && !o.nolights ? (isCtl(o.lights) ? `<button type="button" class="sx-lights" aria-label="Close window"${A(o.lights)}><i></i><i></i><i></i></button>` : '<span class="sx-lights" aria-hidden="true"><i></i><i></i><i></i></span>') : '';
  const chrome = o.chrome ? nn(o, 'chrome', `<span class="sx-r" style="margin:0">${ib('back', 'Back')}${ib('fwd', 'Forward')}${ib('reload', 'Reload')}</span><span class="sx-url">${ic('lock', 10)} ${E(o.url || 'tideline.example/roasters')}</span>`) : '';
  const ttl = o.chrome ? '' : `<span class="sx-ttl">${E(o.title || '')}</span>`;
  const isl = h('island') ? (o.island ? nn(o, 'island', `<span class="sx-isl${o.islq ? ' q' : ''}${o.keep ? ' keep' : ''}">${o.island}</span>`) : '<span style="flex:1"></span>') : '';
  const right = o.right != null ? o.right : [
    h('widgets') ? nn(o, 'widgets', '<span class="sx-wd" aria-hidden="true">11:30 Stand-up</span>') : '', o.agent ? ib('spark', 'Agent panel', o.agent) : '',
    h('layout') ? nn(o, 'layout', ib('layout', 'Layouts', o.lay)) : '', h('actions') ? ib('more', 'More actions', o.more) : '',
    h('inbox') ? nn(o, 'inbox', ib('inbox', 'Inbox', Object.assign({ dot: o.inbox !== 0 }, o.inb))) : '', o.update ? nn(o, 'update', ib('update', 'Update ready', o.upd)) : ''].join('');
  return `<div class="sx-band${o.cls ? ' ' + o.cls : ''}" role="group" aria-label="Top band">${lights}${o.sidebtn ? ib('sidebar', 'Sidebar', o.sidebtn) : ''}${h('ws') ? nn(o, 'ws', `<span class="sx-ws"><i></i>${E(o.ws || 'Harbour Lane')}${ic('chev', 11)}</span>`) : '<span class="sx-ws"><i></i></span>'}${chrome}${ttl}${isl}<span class="sx-r">${right}</span>${caps(plat)}</div>`;
}
const side = (o = {}) => {
  const xtra = o.extra || '';
  const row = (k, ic_, txt, on, extra) => { const c = o.act && o.act[k]; return isCtl(c) ? `<button type="button" class="sx-sr${on ? ' on' : ''}"${A(c)}>${ic(ic_, 12)}${E(txt)}${extra || ''}</button>` : `<div class="sx-sr${on ? ' on' : ''}">${ic(ic_, 12)}${E(txt)}${extra || ''}</div>`; };
  const pins = (o.pins || []).map(p => row('pin:' + p.n, 'layout', p.n, p.on, `<small>${E(p.hint || '')}</small>`)).join('');
  return `<aside class="sx-side${o.sheet ? ' sheet' : ''}${o.full ? ' full' : ''}" aria-label="Sidebar"${o.full ? ' style="width:auto;flex:1;border:0"' : ''}>${o.sheet ? `<button type="button" class="sx-ib" style="align-self:flex-end" aria-label="Close sidebar"${A(o.sheet)}>${ic('x', 12)}</button>` : ''}<div class="sx-sh">Favourites</div>${row('fav1', 'star', 'Launch brief')}${row('fav2', 'globe', 'Tideline roasters')}${pins}<div class="sx-sh">Apps</div>${['browser', 'notes', 'editor', 'agent', 'term'].map(k => row(k, APP[k][1], APP[k][0], o.on === k)).join('')}${xtra}</aside>`;
};
const gl = (ws, dock) => `<span class="gl${dock ? ' d' : ''}" style="--c:${ws.map(w => w + 'fr').join(' ')}" aria-hidden="true">${ws.map(() => '<i></i>').join('')}${dock ? '<i class="dk"></i>' : ''}</span>`;
function shell(o = {}) {
  const cols = o.cols || [{ k: 'notes', f: 1 }], ws = cols.map(c => c.w != null ? c.w : 1), sum = ws.reduce((a, b) => a + b, 0);
  const grip = o.grips ? `<div class="fx-grip" role="separator" aria-orientation="vertical" aria-label="Resize panes" tabindex="0" style="left:${(ws[0] / sum * 100).toFixed(1)}%"></div>` : '';
  const dock = o.dock ? `<div class="sx-dock${o.dock.mini ? ' mini' : ''}" style="${o.span === 'first' ? `width:${(ws[0] / sum * 100).toFixed(1)}%;` : ''}${o.dock.h ? `--dh:${o.dock.h}` : ''}">${pane(Object.assign({ cls: 'dk' }, o.dock))}</div>` : '';
  const panel = o.panel ? `<div class="sx-pane" style="flex:none;width:${o.panel.w || 38}%;border-left:1px solid var(--hair)">${pane(Object.assign({}, o.panel)).replace(/^<section[^>]*>|<\/section>$/g, '')}</div>` : '';
  const sd = o.side === false ? '' : side(Object.assign({}, o.sideO, { sheet: false }));
  return `<div class="sx${o.cls ? ' ' + o.cls : ''}" style="--h:${o.h || 330}px"${o.label ? ` role="group" aria-label="${E(o.label)}"` : ''}>${o.noband ? '' : band(o.band)}<div class="sx-body">${sd}<div class="sx-main">${o.stripRaw || (o.strip ? `<div class="sx-strip">${o.strip}</div>` : '')}<div style="display:flex;flex:1;min-height:0"><div class="sx-panes" style="--cols:${ws.map(w => w + 'fr').join(' ')};flex:1">${cols.map(c => pane(c)).join('')}${grip}${o.inpanes || ''}</div>${panel}</div>${dock}</div>${o.sheet ? side(Object.assign({}, o.sideO, { sheet: o.sheet })) : ''}</div>${o.ov || ''}${o.toast || ''}</div>`;
}
const popwin = o => `<div class="sx${o.cls ? ' ' + o.cls : ''}" style="--h:${o.h || 260}px"><div class="sx-band slim">${(o.plat || 'mac') === 'mac' ? '<span class="sx-lights" aria-hidden="true"><i></i><i></i><i></i></span>' : ''}<span class="sx-ttl" style="margin:0 auto 0 4px;max-width:none">${E(o.t)}</span>${o.right || ''}${caps(o.plat)}</div><div class="sx-body">${o.sheet ? side({ sheet: true }) : ''}<div class="sx-main"><div class="sx-panes" style="--cols:1fr">${pane({ k: o.k, f: o.f, t: o.pt, acts: o.acts })}</div></div></div>${o.ov || ''}${o.toast || ''}</div>`;
const fw = (st, html) => `<div class="fx-w" style="${st}">${html}</div>`;
function menu(items, o = {}) {
  const pos = `left:${o.x != null ? o.x : 'auto'};${o.r != null ? `right:${o.r};` : ''}top:${o.y != null ? o.y : '34px'};${o.w ? `width:${o.w}px` : ''}`;
  return `<div class="sx-pop" role="menu" style="${pos}">${items.map(m => m === '-' ? '<div class="sx-msep"></div>' : m.h ? `<div class="sx-mh">${E(m.h)}</div>` : isCtl(m) ? `<button type="button" role="menuitem" class="sx-mi${m.on ? ' on' : ''}"${A(m)}>${m.i ? ic(m.i, 13) : ''}<span>${E(m.t)}${m.s ? `<small>${E(m.s)}</small>` : ''}</span>${m.k ? `<kbd>${E(m.k)}</kbd>` : ''}</button>` : `<div class="sx-mi${m.on ? ' on' : ''}${m.dim ? ' dim' : ''}" role="menuitem" aria-disabled="${!!m.dim}">${m.i ? ic(m.i, 13) : ''}<span>${E(m.t)}${m.s ? `<small>${E(m.s)}</small>` : ''}</span>${m.k ? `<kbd>${E(m.k)}</kbd>` : ''}</div>`).join('')}</div>`;
}
const palette = (q, rows, o = {}) => `<div class="sx-ov scrim" role="dialog" aria-label="Command palette"><div class="sx-pal"><div class="in" role="combobox" aria-label="Command palette" aria-expanded="true">${ic('search', 14)}<span>${q ? E(q) : '<span style="color:var(--muted)">Search or run a command</span>'}</span><i class="caret"></i></div><div role="listbox">${rows.map(r => isCtl(r) ? `<button type="button" role="option" class="sx-mi${r.on ? ' on' : ''}" aria-selected="${!!r.on}"${A(r)}>${r.i ? ic(r.i, 13) : ''}<span>${E(r.t)}${r.s ? `<small>${E(r.s)}</small>` : ''}</span>${r.k ? `<kbd>${E(r.k)}</kbd>` : ''}</button>` : `<div class="sx-mi${r.on ? ' on' : ''}${r.dim ? ' dim' : ''}" role="option" aria-selected="${!!r.on}">${r.i ? ic(r.i, 13) : ''}<span>${E(r.t)}${r.s ? `<small>${E(r.s)}</small>` : ''}</span>${r.k ? `<kbd>${E(r.k)}</kbd>` : ''}</div>`).join('')}</div></div></div>`;
const dlg = (title, body, acts, o = {}) => `<div class="sx-ov scrim mid"><div class="sx-dlg" role="dialog" aria-modal="true" aria-label="${E(title)}" style="${o.w ? `width:min(${o.w}px,100%)` : ''}"><h4>${E(title)}</h4>${body}${acts ? `<div class="sx-acts">${acts}</div>` : ''}</div></div>`;
// An Undo is never shown without its horizon in words ("Undo for 4 hours"); callers may pass o.hz to say how long.
const toast = (txt, act, o) => `<div class="sx-toast" role="status">${E(txt)}${act ? `<button type="button"${A(o)}>${E(act === 'Undo' ? 'Undo for ' + ((o && o.hz) || '4 hours') : act)}</button>` : ''}</div>`;
const btn = (t, o = {}, k = '') => `<button type="button" class="btn ${k}"${A(Object.assign({ btn: 1 }, o))}${o.dis ? ' disabled' : ''}>${E(t)}</button>`;
const nb = (n, st) => `<i class="fx-n" style="${st}">${n}</i>`;
const legend = items => `<ol class="fx-legend">${items.map((t, i) => `<li><b>${i + 1}</b><span>${t}</span></li>`).join('')}</ol>`;
const cap = t => `<p class="fx-cap">${t}</p>`;
const seg = (id, opts, cur) => `<div class="seg" role="group" aria-label="${E(id)}" data-seg="${E(id)}">${opts.map(([v, t]) => `<button type="button" data-v="${v}" aria-pressed="${v === cur}">${E(t)}</button>`).join('')}</div>`;
const wrap = h => `<div class="fx-wrap">${h}</div>`;
const PRESETS = [['solo', 'Single stage', 'Full', [1]], ['split-even', 'Even split (50 / 50)', '50/50', [1, 1]], ['split-focus-left', 'Focus left (67 / 33)', '67/33', [2, 1]], ['split-focus-right', 'Focus right (33 / 67)', '33/67', [1, 2]], ['triple-even', 'Three columns', '3 Cols', [1, 1, 1]], ['triple-center', 'Center stage (25 / 50 / 25)', '25/50/25', [1, 2, 1]], ['main-dock', 'Main + bottom dock', 'Main + Dock', [1], 1], ['split-dock', 'Split + bottom dock', 'Split + Dock', [1, 1], 1]];
const SAVED = [{ n: 'Writing desk', g: [2, 1], hint: 'Notes + Browser' }, { n: 'Code and agent', g: [2, 1], hint: 'Editor + Agent' }, { n: 'Review bench', g: [1, 1, 1], hint: 'Editor, Browser, Terminal' }];
function picker(o = {}) {
  const row = p => { const on = o.sel === p[0], c = o.row && o.row(p); return `<${isCtl(c) ? 'button type="button"' : 'div'} class="sx-mi${on ? ' on' : ''}" role="menuitemradio" aria-checked="${on}"${A(c)} style="gap:9px">${gl(p[3], p[4])}<span>${p[1]}</span><kbd>${on ? '✓' : p[2]}</kbd></${isCtl(c) ? 'button' : 'div'}>`; };
  const saved = (o.saved || []).map(s => { const body = `${gl(s.g)}<span>${E(s.n)}<small>${E(s.hint)}${s.note ? ' · ' + E(s.note) : ''}</small></span>${s.pin ? `<kbd>${ic('pin', 12)}</kbd>` : ''}${s.fresh ? '<kbd>new</kbd>' : ''}`;
    return `<div style="display:flex;align-items:center;gap:2px">${isCtl(s.act) ? `<button type="button" class="sx-mi${s.on ? ' on' : ''}" style="flex:1;gap:9px"${A(s.act)}>${body}</button>` : `<div class="sx-mi${s.on ? ' on' : ''}" style="flex:1;gap:9px">${body}</div>`}${s.more ? `<button type="button" class="sx-ib" style="width:22px;height:22px" aria-label="More for ${E(s.n)}"${A(s.more)}>${ic('more', 12)}</button>` : ''}</div>`; }).join('');
  return `<div class="sx-pop" role="menu" aria-label="Arrange and saved layouts" style="right:${o.r || '8px'};top:34px;width:min(320px,94%)">${o.intent ? `<div style="padding:4px 4px 6px"><div class="fx-in" style="display:flex;align-items:center;gap:6px;color:var(--muted)">${ic('spark', 12)} Describe a layout…</div></div>` : ''}<div class="sx-mh">Arrange</div>${PRESETS.map(row).join('')}<div class="sx-mh">Saved layouts</div>${saved || '<div class="sx-mi dim">Save the arrangement on screen to bring it back in one click.</div>'}${o.foot || ''}</div>`;
}
const people = [['Priya Nair', 'PN', '#2f6fe4'], ['Tomas Reyes', 'TR', '#b4480a'], ['Ana Costa', 'AC', '#146c37']];
const NOTES_COLS = (f = 0) => [{ k: 'notes', f: f === 0, w: 2 }, { k: 'browser', f: f === 1, w: 1 }];
// event wiring helpers
const on = (root, sel, ev, fn) => root.querySelectorAll(sel).forEach(n => n.addEventListener(ev, e => fn(e, n)));
function setSeg(root, id, cur, fn) { on(root, `[data-seg="${id}"] button`, 'click', (e, b) => { root.querySelectorAll(`[data-seg="${id}"] button`).forEach(x => x.setAttribute('aria-pressed', String(x === b))); fn(b.dataset.v); }); }
window.SHELL_KIT = { E, ic, shell, pane, band, side, popwin, menu, palette, dlg, toast, btn, gl, seg, legend, cap, PRESETS, SAVED, A, isCtl, bars, bar, APP, BODY, people, picker, on, setSeg };
const R = {};
const nx = (t, o) => `<div class="sx-acts" style="justify-content:flex-start;margin-top:10px">${btn(t, Object.assign({ next: 1 }, o), 'primary')}</div>`;
const once = fn => { let d = 0; return (...a) => { if (!d) { d = 1; fn(...a); } }; };
const keepSwap = (root, sel, html) => { const n = root.querySelector(sel); if (n) n.innerHTML = html; };
const tick = (ctx, ms, fn) => ctx.after(root => { const t = setTimeout(() => { if (root.isConnected) fn(root); }, window.hub && window.hub.reduced ? 0 : ms); });

// ---- SHL-01: a small desk with a real window per platform (drag, snap, minimise, maximise, close)
const DSNAP = [['Halves', [['left half', 0, 0, 50, 100], ['right half', 50, 0, 50, 100]]], ['Two thirds and one third', [['left two thirds', 0, 0, 66.7, 100], ['right third', 66.7, 0, 33.3, 100]]],
  ['Three columns', [['left third', 0, 0, 33.3, 100], ['middle third', 33.3, 0, 33.4, 100], ['right third', 66.7, 0, 33.3, 100]]], ['Quarters', [['top left', 0, 0, 50, 50], ['top right', 50, 0, 50, 50], ['bottom left', 0, 50, 50, 50], ['bottom right', 50, 50, 50, 50]]],
  ['Half and two quarters', [['left half', 0, 0, 50, 100], ['top right', 50, 0, 50, 50], ['bottom right', 50, 50, 50, 50]]], ['Top and bottom', [['top half', 0, 0, 100, 50], ['bottom half', 0, 50, 100, 50]]]];
const snapFly = () => `<div class="dk-snap" role="group" aria-label="Snap Layouts">${DSNAP.map(([n, zs]) => `<div class="dk-lay" role="group" aria-label="${E(n)}">${zs.map(z => `<button type="button" data-snap="${z.slice(1).join(',')}" aria-label="Snap ${E(z[0])}" title="${E(z[0])}" style="left:${z[1]}%;top:${z[2]}%;width:calc(${z[3]}% - 2px);height:calc(${z[4]}% - 2px);margin:1px"></button>`).join('')}</div>`).join('')}</div>`;
const capBtn = (act, label, g, c) => `<button type="button" class="sx-cap${c || ''}" data-act="${act}" aria-label="${label}" title="${label}">${ic(g, 11)}</button>`;
const winCaps = () => `<span class="dk-cb" role="group" aria-label="Window controls">${capBtn('min', 'Minimize', 'min')}<span class="dk-maxw">${capBtn('max', 'Maximize (hover for Snap Layouts)', 'max')}${snapFly()}</span>${capBtn('close', 'Close', 'x', ' x')}</span>`;
const dkState = (S, key) => { if (S.dk !== key) { S.dk = key; S.win = { x: 8, y: 8, w: 66, h: 74 }; } return S.win; };
const PLAT_TXT = { mac: ['Mini is closed', 'Mini keeps running in the Dock. Press ⌘N, or click the Dock icon, to open a window.'], win: ['Mini is closed', 'Closing the last window ends Mini on Windows. A running agent task asks first.'], gnome: ['Mini is closed', 'Closing the last window ends Mini. A running agent task asks first.'], kde: ['Mini is closed', 'Closing the last window ends Mini. A running agent task asks first.'] };
function deskBlock(plat, S, o) {
  o = o || {};
  const fl = !!o.frameless, W = dkState(S, fl ? 'frameless' : plat), mac = plat === 'mac', side = S.btnSide || 'r';
  const content = band2 => shell({ band: band2, cols: NOTES_COLS(), side: false, ov: o.marks || '' });
  let win;
  if (mac) {
    const lights = `<span class="dk-tl" role="group" aria-label="Window controls"><button type="button" data-act="close" aria-label="Close window">${ic('x', 8)}</button><button type="button" data-act="min" aria-label="Minimise to the Dock">${ic('min', 8)}</button><button type="button" data-act="max" aria-label="Enter full screen">${ic('max', 8)}</button></span>`;
    win = content({ nolights: true, title: 'Launch brief', island: 'Agent idle', islq: 1 }).replace('aria-label="Top band">', 'aria-label="Top band" data-drag>' + lights);
  } else if (fl) {
    win = content({ plat: 'none', title: 'Launch brief', island: 'Agent idle', islq: 1, right: '<span class="sx-wd" aria-hidden="true">11:30 Stand-up</span>' + ib('layout', 'Layouts') + ib('inbox', 'Inbox') + winCaps() }).replace('aria-label="Top band">', 'aria-label="Top band" data-drag>');
  } else {
    const t = 'Mini: Launch brief';
    const bar2 = plat === 'win' ? `<div class="dk-os win" data-drag><span class="ico" aria-hidden="true">${ic('layout', 12)}</span><span class="sx-ttl" style="flex:1">${t}</span>${winCaps()}</div>`
      : plat === 'gnome' ? `<div class="dk-os gnome${side === 'l' ? ' left' : ''}" data-drag><span class="sx-ttl" style="flex:1;text-align:center">${t}</span><span class="dk-gcb" role="group" aria-label="Window controls"><button type="button" data-act="min" aria-label="Minimize">${ic('min', 10)}</button><button type="button" data-act="max" aria-label="Maximize">${ic('max', 10)}</button><button type="button" class="x" data-act="close" aria-label="Close">${ic('x', 10)}</button></span></div>`
      : `<div class="dk-os kde${side === 'l' ? ' left' : ''}" data-drag><span class="ico" aria-hidden="true">${ic('layout', 12)}</span><span class="sx-ttl" style="flex:1;text-align:center">${t}</span><span class="dk-kcb" role="group" aria-label="Window controls"><button type="button" data-act="min" aria-label="Minimize">${ic('min', 11)}</button><button type="button" data-act="max" aria-label="Maximize">${ic('max', 11)}</button><button type="button" class="x" data-act="close" aria-label="Close">${ic('x', 11)}</button></span></div>`;
    win = bar2 + content({ plat: 'none', title: 'Launch brief', island: 'Agent idle', islq: 1 });
  }
  const tray = mac ? `<div class="dk-dock"><span aria-hidden="true"></span><span aria-hidden="true"></span><span class="mini" aria-hidden="true"></span><button type="button" class="thumb" data-act="taskbtn" hidden aria-label="Restore Mini from the Dock">${ic('layout', 12)}</button></div>`
    : `<div class="dk-task"><span class="sx-chip">${ic('layout', 11)} ${plat === 'win' ? 'Start' : plat === 'gnome' ? 'Activities' : 'Launcher'}</span><button type="button" class="btn" data-act="taskbtn" aria-pressed="true">Mini: Launch brief</button><span class="sp"></span><span class="sx-wd" aria-hidden="true">11:30</span></div>`;
  const msg = PLAT_TXT[plat] || PLAT_TXT.win;
  const confirm = !mac ? `<div class="dk-confirm" hidden>${dlg('Close Mini?', '<p>An agent task is still running: “Summarise the three roaster pages”. Closing stops it.</p>', btn('Keep Mini open', { raw: 'data-act="keep"' }) + btn('Close anyway', { raw: 'data-act="force"' }, 'primary'), { w: 340 })}</div>` : '';
  const mv = `<div class="dk-move" role="group" aria-label="Move or snap the window without dragging"><span class="lb">No mouse?</span><button type="button" class="btn" data-act="mv:-6,0">← Left</button><button type="button" class="btn" data-act="mv:6,0">Right →</button><button type="button" class="btn" data-act="mv:0,-6">↑ Up</button><button type="button" class="btn" data-act="mv:0,6">↓ Down</button><button type="button" class="btn" data-snap="0,0,50,100">Snap left</button><button type="button" class="btn" data-snap="50,0,50,100">Snap right</button>${plat === 'win' ? '<button type="button" class="btn" data-act="flyout" aria-expanded="false">Snap Layouts (Win+Z)</button>' : ''}<button type="button" class="btn" data-act="reset">Reset</button></div>`;
  const sd = !mac && !fl && plat !== 'win' ? `<div style="margin:8px 0 0;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><span class="fx-lb" style="display:inline">Caption buttons</span>${seg('Buttons', [['r', 'Right'], ['l', 'Left']], side)}</div>` : '';
  return `<div class="dk ${fl ? 'win' : plat}"><div class="dk-mbar" aria-hidden="true"${mac ? '' : ' hidden'}><b>Mini</b><span>File</span><span>Edit</span><span>Window</span></div><div class="dk-area"><div class="dk-tile" hidden></div><div class="dk-w ${mac ? 'mac' : 'round'}${fl ? ' fl' : ''}" style="left:${W.x}%;top:${W.y}%;width:${W.w}%;height:${W.h}%">${win}</div><div class="dk-closed" hidden><b>${msg[0]}</b><span class="fx-cap" style="margin:0">${msg[1]}</span><button type="button" class="btn primary" data-act="reopen">Reopen Mini</button></div></div>${confirm}${tray}</div>${mv}${sd}<p class="dk-live" role="status" aria-live="polite"></p>`;
}
function dkMount(root, S, plat0, opt) {
  opt = opt || {};
  const box = root.querySelector('.dkb'); let plat = plat0;
  const q = s => box.querySelector(s), clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const say = t => { const l = q('.dk-live'); if (l) l.textContent = t; };
  const W = () => S.win;
  const sync = () => {
    const w = q('.dk-w'), d = q('.dk'), r = W().max ? { x: 0, y: 0, w: 100, h: 100 } : W(), mac = plat === 'mac';
    if (!w || !d) return;
    w.style.left = r.x + '%'; w.style.top = r.y + '%'; w.style.width = r.w + '%'; w.style.height = r.h + '%';
    w.classList.toggle('max', !!W().max); d.classList.toggle('fs', !!(W().max && mac));
    w.hidden = !!(W().min || W().closed);
    const cl = q('.dk-closed'); if (cl) cl.hidden = !W().closed;
    const mb = q('.dk-mbar'); if (mb) mb.hidden = !mac;
    box.querySelectorAll('[data-act="max"]').forEach(b => {
      const lab = mac ? (W().max ? 'Exit full screen' : 'Enter full screen') : (W().max ? 'Restore down' : 'Maximize (hover for Snap Layouts)');
      b.setAttribute('aria-label', lab); b.setAttribute('title', lab);
      if (!mac && !b.closest('.dk-gcb,.dk-kcb')) b.innerHTML = ic(W().max ? 'restore' : 'max', 11);
    });
    const th = q('.dk-dock .thumb'); if (th) th.hidden = !W().min;
    const tb = q('.dk-task [data-act="taskbtn"]'); if (tb) tb.setAttribute('aria-pressed', String(!W().min && !W().closed));
  };
  const place = (x, y, w, h, name) => { Object.assign(W(), { x, y, w, h, max: false, min: false }); sync(); say('Snapped to the ' + name + '.'); };
  const NAMES = { '0,0,50,100': 'left half', '50,0,50,100': 'right half' };
  let drag = null;
  box.addEventListener('pointerdown', e => {
    const h = e.target.closest && e.target.closest('[data-drag]'); if (!h || e.target.closest('button,.dk-maxw')) return;
    const area = q('.dk-area'), ar = area.getBoundingClientRect(), pw = ar.width || 800, ph = ar.height || 300;
    if (W().max) { W().max = false; W().x = clamp((e.clientX - ar.left) / pw * 100 - W().w / 2, 0, 100 - W().w); W().y = 0; sync(); }
    drag = { sx: e.clientX, sy: e.clientY, x: W().x, y: W().y, pw, ph, ar, tile: null };
    q('.dk-w').classList.add('drag'); try { h.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
  });
  box.addEventListener('pointermove', e => {
    if (!drag) return;
    const w = q('.dk-w'), t = q('.dk-tile');
    W().x = clamp(drag.x + (e.clientX - drag.sx) / drag.pw * 100, -W().w + 14, 86); W().y = clamp(drag.y + (e.clientY - drag.sy) / drag.ph * 100, 0, 88);
    w.style.left = W().x + '%'; w.style.top = W().y + '%';
    const px = (e.clientX - drag.ar.left) / drag.pw * 100, py = (e.clientY - drag.ar.top) / drag.ph * 100;
    drag.tile = plat === 'mac' ? null : px < 2 ? [0, 0, 50, 100] : px > 98 ? [50, 0, 50, 100] : py < 1.5 && drag.ph > 10 && e.clientY !== drag.sy ? [0, 0, 100, 100] : null;
    if (drag.tile) { t.hidden = false; t.style.left = drag.tile[0] + '%'; t.style.top = drag.tile[1] + '%'; t.style.width = drag.tile[2] + '%'; t.style.height = drag.tile[3] + '%'; } else t.hidden = true;
  });
  const end = () => {
    if (!drag) return; const d = drag; drag = null;
    q('.dk-w').classList.remove('drag'); q('.dk-tile').hidden = true;
    if (d.tile) { if (d.tile[2] === 100) { Object.assign(W(), { max: true }); sync(); say('Maximized by dragging to the top edge.'); } else place(d.tile[0], d.tile[1], d.tile[2], d.tile[3], NAMES[d.tile.join(',')] || 'edge'); } else { sync(); say('Window moved.'); }
  };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('dblclick', e => { if (e.target.closest && e.target.closest('[data-drag]') && !e.target.closest('button,.dk-maxw')) { W().max = !W().max; sync(); say(W().max ? 'Maximized.' : 'Restored.'); } });
  box.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-act],[data-snap]'); if (!b) return;
    const sn = b.getAttribute('data-snap');
    if (sn) { const [x, y, w, h] = sn.split(',').map(Number); place(x, y, w, h, NAMES[sn] || (b.getAttribute('aria-label') || b.textContent || 'chosen zone').replace(/^Snap /i, '').toLowerCase()); const f = q('.dk-snap'); if (f) f.classList.remove('open'); return; }
    const [a, arg] = b.getAttribute('data-act').split(':'), w = W();
    if (a === 'close') { if (plat !== 'mac') { const c = q('.dk-confirm'); if (c) { c.hidden = false; const k = c.querySelector('[data-act="keep"]'); if (k) k.focus(); say('Mini asks before it closes a running task.'); return; } } w.closed = true; sync(); say('Window closed.'); }
    else if (a === 'keep') { q('.dk-confirm').hidden = true; say('Kept open.'); }
    else if (a === 'force') { q('.dk-confirm').hidden = true; w.closed = true; sync(); say('Window closed; the task was stopped.'); }
    else if (a === 'reopen') { w.closed = false; w.min = false; sync(); say('Window reopened where it was.'); }
    else if (a === 'min') { w.min = true; sync(); say(plat === 'mac' ? 'Minimised to the Dock. Click its thumbnail to bring it back.' : 'Minimised to the taskbar.'); }
    else if (a === 'taskbtn') { if (w.closed) { w.closed = false; w.min = false; } else w.min = !w.min; sync(); say(w.min ? 'Minimised.' : 'Restored.'); }
    else if (a === 'max') { w.max = !w.max; sync(); say(plat === 'mac' ? (w.max ? 'Full screen: the menu bar and Dock hide, and the title bar returns when the pointer touches the top edge.' : 'Left full screen.') : (w.max ? 'Maximized. The button now restores down.' : 'Restored down.')); }
    else if (a === 'mv') { const [dx, dy] = arg.split(',').map(Number); w.max = false; w.x = clamp(w.x + dx, -w.w + 14, 86); w.y = clamp(w.y + dy, 0, 88); sync(); say('Window moved.'); }
    else if (a === 'flyout') { const f = q('.dk-snap'); const o = !f.classList.contains('open'); f.classList.toggle('open', o); b.setAttribute('aria-expanded', String(o)); say(o ? 'Snap Layouts open: choose a zone.' : 'Snap Layouts closed.'); }
    else if (a === 'reset') { Object.assign(w, { x: 8, y: 8, w: 66, h: 74, max: false, min: false, closed: false }); sync(); say('Window reset.'); }
  });
  const setup = () => { sync(); if (q('[data-seg="Buttons"]')) setSeg(box, 'Buttons', 0, v => { S.btnSide = v; const o = q('.dk-os'); if (o) o.classList.toggle('left', v === 'l'); say(v === 'l' ? 'Caption buttons on the left, as set in the desktop.' : 'Caption buttons on the right.'); }); };
  setup();
  return { repaint(pl) { plat = pl; box.innerHTML = deskBlock(pl, S, opt); setup(); } };
}
R['SHL-01'] = ctx => {
  const i = ctx.index, S = ctx.state;
  if (i === 0) {
    ctx.after(root => dkMount(root, S, 'mac'));
    const marks = nb(1, 'left:84px;top:24px') + nb(2, 'left:50%;top:24px;margin-left:-8px') + nb(3, 'left:10px;top:24px');
    return wrap(`<div class="dkb">${deskBlock('mac', S, { marks })}</div>` + legend(['Workspace chip sits right of the lights, which are inset like a native window', 'Transparent title bar: the band is the title bar, and the whole band drags the window. Drag it, or use the buttons.', 'Traffic lights keep their native behaviour: glyphs appear on hover, yellow minimises to the Dock, green enters full screen (the title bar then hides until the pointer reaches the top edge)']) + nx('Windows and Linux'));
  }
  if (i === 1) {
    const p = S.plat1 || 'win';
    const CAP1 = { win: '<strong>Windows 11.</strong> The OS draws the title bar and caption buttons (46 px wide, close turns red). Hover or focus Maximize to open the real Snap Layouts flyout and pick a zone, drag to a screen edge to see the snap preview, or use Win+Z. Mini’s own band sits underneath.', gnome: '<strong>Linux, GNOME.</strong> The compositor draws a header bar with round buttons. Double-click it to maximise and drag it to an edge to tile. The side the buttons sit on follows the desktop setting; try the toggle.', kde: '<strong>Linux, KDE Plasma.</strong> Breeze draws flat buttons and the user chooses their order and side. Mini keeps its band underneath and does not draw its own caption buttons.' };
    ctx.after(root => { const m = dkMount(root, S, p); setSeg(root, 'Platform', 0, v => { S.plat1 = v; m.repaint(v); root.querySelector('.dk-cap').innerHTML = CAP1[v]; }); });
    return wrap(`${seg('Platform', [['win', 'Windows 11'], ['gnome', 'Linux · GNOME'], ['kde', 'Linux · KDE']], p)}<div class="dkb">${deskBlock(p, S)}</div><p class="fx-cap dk-cap">${CAP1[p]}</p>` + nx('Frameless variant'));
  }
  ctx.after(root => dkMount(root, S, 'win', { frameless: true }));
  return wrap(`<div class="dkb">${deskBlock('win', S, { frameless: true, marks: nb(1, 'right:10px;top:24px;left:auto') })}</div>` + legend(['Minimize, maximize and close are drawn by Mini at the right of the band (46 px wide each). They do the real thing: minimise to the taskbar, maximise and restore, close with a prompt while a task runs', 'Everything else in the band still drags the window; double-click toggles maximise. Hover the maximise button: Windows still shows Snap Layouts because Mini answers the maximise hit-test', 'Windows only; Linux keeps the OS title bar. Drag to an edge for the snap preview.']));
};

R['SHL-02'] = ctx => {
  const i = ctx.index, base = { chrome: 1, update: 1, island: 'Agent: summarising 3 sources', ws: 'Harbour Lane' };
  if (i === 0) return wrap(shell({ band: Object.assign({ n: { ws: 1, chrome: 2, island: 3, widgets: 4, layout: 5, inbox: 6, update: 7 } }, base), cols: [{ k: 'browser', f: 1 }], h: 250, side: false }) +
    '<div style="height:18px"></div>' + legend(['Workspace and title', 'Browser chrome (back, forward, reload, address), or the focused app’s own actions', 'Island in the middle: live agent, voice and download activity', 'Widgets', 'Layout picker', 'Inbox with unread dot', 'Update icon, only when a build is ready']) + nx('Hover and focus states'));
  if (i === 1) return wrap(shell({ band: Object.assign({ lay: { btn: 1 }, inb: { btn: 1 } }, base), cols: [{ k: 'browser', f: 1 }], h: 120, side: false }) +
    `<div class="fx-card"><b>Try it:</b> Tab through the band and hover the buttons. Every icon button has a name, a 3:1 focus ring and a tooltip.<div style="display:flex;gap:18px;margin-top:10px;flex-wrap:wrap;align-items:center">${[['Rest', ''], ['Hover', 'background:var(--hair)'], ['Focus', 'outline:2px solid var(--accent);outline-offset:1px'], ['Pressed', 'background:var(--accent-wash);color:var(--accent)'], ['Unread', '']].map(([l, s], k) => `<div style="display:grid;gap:5px;justify-items:center"><button type="button" class="sx-ib" style="${s}" aria-label="${l} state sample">${ic('inbox')}${k === 4 ? '<i class="sx-dot"></i>' : ''}</button><small style="color:var(--muted)">${l}</small></div>`).join('')}</div></div>` + nx('Narrow the window'));
  ctx.after(root => {
    const host = root.querySelector('.bh'), lab = root.querySelector('.bl'), rng = root.querySelector('input[type=range]'), rows = root.querySelectorAll('[data-lv]');
    const draw = () => { const w = +rng.value, hide = w > 860 ? [] : w > 700 ? ['widgets'] : w > 560 ? ['widgets', 'island'] : ['widgets', 'island', 'ws', 'actions'];
      host.style.width = Math.min(100, Math.round(w / 12)) + '%'; host.innerHTML = shell({ band: Object.assign({ hide, more: {} }, base), cols: [{ k: 'browser', f: 1 }], h: 120, side: false });
      lab.textContent = w + ' px'; rows.forEach(r => r.style.fontWeight = hide.length === +r.dataset.lv ? '700' : '400'); };
    rng.addEventListener('input', draw); draw();
  });
  return wrap(`<label class="fx-lb">Window width <span class="bl pill"></span><input type="range" min="480" max="1200" value="1000" step="20" aria-label="Window width"></label><div class="bh" style="transition:width .2s"></div>` +
    cap('Items leave in a fixed order so the controls people use most stay put:') + `<ol class="fx-legend"><li data-lv="0"><b>1</b><span>Wide: everything shows</span></li><li data-lv="1"><b>2</b><span>Widgets go first</span></li><li data-lv="2"><b>3</b><span>Island goes next (it stays reachable from the inbox)</span></li><li data-lv="4"><b>4</b><span>Workspace shrinks to its glyph; actions fold into “More”</span></li></ol>`);
};

R['SHL-03'] = ctx => {
  const i = ctx.index, S = ctx.state, one = [{ k: 'browser', f: 1 }];
  if (i === 0) {
    const ovs = { sidebar: '', launcher: `<div class="sx-ov scrim mid"><div class="sx-dlg" role="dialog" aria-label="Launcher"><h4>Launcher</h4><div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">${['browser', 'notes', 'editor', 'agent'].map(k => `<button type="button" class="fx-opt" style="flex-direction:column;padding:10px 4px;justify-content:center"${A(k === 'notes' ? { next: 1, hint: 1 } : {})}>${ic(APP[k][1], 20)}<span>${APP[k][0]}</span></button>`).join('')}</div></div></div>`,
      palette: palette('open notes', [{ t: 'Open Notes', s: 'App', i: 'doc', on: 1, next: 1, hint: 1 }, { t: 'Open Notes: Launch brief', s: 'Recent', i: 'doc' }]) };
    ctx.after(root => setSeg(root, 'Entry', 0, v => keepSwap(root, '.ovh', ovs[v])));
    return wrap(`${seg('Entry', [['sidebar', 'Sidebar'], ['launcher', 'Launcher'], ['palette', 'Palette']], 'sidebar')}<div style="position:relative">${shell({ band: { title: '', chrome: 1 }, cols: one, h: 270, sideO: { act: { notes: { next: 1, hint: 1 } }, on: 'browser' } })}<div class="ovh" style="position:absolute;inset:0;pointer-events:none"></div></div>` + cap('Three doors to the same result. In the sidebar, the launcher or the palette, pick <strong>Notes</strong>.'));
  }
  if (i === 1) {
    const draw = free => shell({ band: { title: 'Notes', chrome: 0 }, cols: free ? [{ k: 'browser', w: 1 }, { k: 'notes', f: 1, w: 1 }] : [{ k: 'notes', f: 1 }], h: 270, sideO: { on: 'notes' } });
    ctx.after(root => setSeg(root, 'Panes', 0, v => keepSwap(root, '.sh', draw(v === 'free'))));
    return wrap(`${seg('Panes', [['free', 'A pane is free'], ['full', 'Every pane in use']], 'free')}<div class="sh">${draw(1)}</div>` + cap('Notes opens in the <strong>first free pane</strong> and takes focus. With no free pane it replaces the focused one, and the old view goes to Recents.') + nx('Pane header'));
  }
  return wrap(shell({ band: { title: 'Launch brief' }, cols: [{ k: 'browser', w: 1 }, { k: 'notes', f: 1, w: 1, t: 'Launch brief', sub: 'Harbour Lane', acts: `<span class="sx-ib" style="width:22px;height:22px" aria-hidden="true">${ic('share', 12)}</span><span class="sx-ib" style="width:22px;height:22px" aria-hidden="true">${ic('layout', 12)}</span><span class="sx-ib on" style="width:22px;height:22px" aria-hidden="true">${ic('more', 12)}</span>` }], h: 270, sideO: { on: 'notes' }, ov: menu([{ t: 'Pop pane out', i: 'pop' }, { t: 'Dock pane', i: 'dock' }, { t: 'Move view to new pane', i: 'layout' }, { t: 'Swap with next pane', i: 'swap' }, '-', { t: 'Close pane', i: 'x' }], { r: '10px', y: '70px' }) }) +
    legend(['Icon and title of the view, with the workspace as a quiet subtitle', 'Actions the app offers (Share, Layouts)', 'Pane menu: pop out, dock, move, swap, close']));
};

R['SHL-04'] = ctx => {
  const i = ctx.index, S = ctx.state, z = (st, t, lit) => `<div class="fx-zone${lit ? ' lit' : ''}" style="${st}">${t}</div>`;
  const one = (extra, cols) => shell({ band: { title: 'Tideline roasters' }, cols: cols || [{ k: 'browser', f: 1 }], h: 280, sideO: { on: 'browser' }, inpanes: extra || '' });
  if (i === 0) {
    ctx.after(root => { const c = root.querySelector('.fx-tab'); let sx = null; c.addEventListener('pointerdown', e => { sx = [e.clientX, e.clientY]; });
      root.addEventListener('pointermove', e => { if (sx && Math.hypot(e.clientX - sx[0], e.clientY - sx[1]) > 8) { sx = null; ctx.next(); } }); root.addEventListener('pointerup', () => { sx = null; }); });
    return wrap(one(`<button type="button" class="fx-tab" data-flow-next data-hint style="position:absolute;left:12px;top:46px;z-index:6" aria-label="Launch brief tab: drag toward a pane edge, or press Enter">${ic('doc', 12)} Launch brief</button>`) + cap('Grab the <strong>Launch brief</strong> tab and drag it toward the right edge of the pane (or press Enter on it).'));
  }
  if (i === 1) {
    ctx.after(root => { const pn = root.querySelector('.sx-panes'), zs = {}; pn.querySelectorAll('[data-z]').forEach(n => zs[n.dataset.z] = n);
      const pick = e => { const r = pn.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height; return y > .78 ? 'dock' : x < .25 ? 'left' : x > .75 ? 'right' : 'center'; };
      pn.addEventListener('pointermove', e => { const k = pick(e); S.zone = k; Object.entries(zs).forEach(([n, el]) => el.classList.toggle('lit', n === k)); });
      pn.addEventListener('click', e => { if (!e.target.closest('button')) ctx.next(); }); });
    return wrap(one(`<div data-z="left" class="fx-zone" style="left:4px;top:4px;bottom:46px;width:24%">Split left</div><div data-z="right" class="fx-zone lit" style="right:4px;top:4px;bottom:46px;width:24%">Split right</div><div data-z="dock" class="fx-zone" style="left:4px;right:4px;bottom:4px;height:38px">Dock</div><div data-z="center" class="fx-zone" style="left:27%;right:27%;top:20%;height:40%">Replace</div><span class="fx-ghost" style="right:10%;top:44%">${ic('doc', 12)} Launch brief</span><button type="button" class="btn primary" data-flow-next style="position:absolute;left:50%;bottom:48px;transform:translateX(-50%);z-index:7">Release on the right edge</button>`) + cap('Zones light up as the tab nears an edge. Move the pointer over each zone to see it change; click (or the button) to release.'));
  }
  if (i === 2) {
    ctx.after(root => requestAnimationFrame(() => requestAnimationFrame(() => { const p = root.querySelector('.sx-panes'); if (p) p.style.setProperty('--cols', '1fr 1fr'); })));
    return wrap(shell({ band: { title: 'Launch brief' }, cols: [{ k: 'browser', w: 1 }, { k: 'notes', f: 1, w: 0 }], h: 280, sideO: { on: 'notes' } }).replace('--cols:1fr 0fr', '--cols:1fr 0fr') + cap('The tab lands as a new column and takes focus. Nothing else is resized except by weight.') + nx('Try a third, then a fourth'));
  }
  if (i === 3) return wrap(one(`<div data-z="x" class="fx-zone" style="right:4px;top:4px;bottom:46px;width:24%">Replace right</div><div class="fx-zone lit" style="left:4px;right:4px;bottom:4px;height:38px">Dock</div><span class="fx-ghost" style="right:8%;top:36%">${ic('term', 12)} Terminal</span>`, [{ k: 'browser', w: 1 }, { k: 'notes', w: 1 }, { k: 'editor', f: 1, w: 1 }]) +
    cap('<span class="pill">Max 3 columns</span> With three columns, edges offer <strong>Replace</strong> and the dock only, so a fourth column never squeezes the others under 280 px.') + nx('Look at the seam'));
  return wrap(shell({ band: { title: 'Launch brief' }, cols: [{ k: 'browser', w: 1 }, { k: 'notes', f: 1, w: 1 }], h: 200, sideO: { on: 'notes' }, grips: 0 }) +
    `<div class="fx-split"><div class="fx-card"><b>Before: 8 px gutter</b><div style="display:flex;gap:8px;margin-top:8px;height:34px"><div style="flex:1;background:var(--hair);border-radius:5px"></div><div style="flex:1;background:var(--hair);border-radius:5px"></div></div></div><div class="fx-card"><b>Now: one hairline (1 px)</b><div style="display:flex;gap:1px;margin-top:8px;height:34px;background:var(--hair-2);border-radius:5px;overflow:hidden"><div style="flex:1;background:var(--surface-2)"></div><div style="flex:1;background:var(--surface-2)"></div></div><small style="color:var(--muted)">The 8 px grab area is invisible until hover or focus.</small></div></div>`);
};

function resizer(root, opt) {
  const pn = root.querySelector('.sx-panes'), g = root.querySelector('.fx-grip'), lab = root.querySelector('.fx-pill'), snapTo = [.25, 1 / 3, .5, 2 / 3, .75];
  const set = (f, snapped) => { f = Math.max(.2, Math.min(.8, f)); pn.style.setProperty('--cols', f.toFixed(3) + 'fr ' + (1 - f).toFixed(3) + 'fr'); g.style.left = (f * 100) + '%'; g.classList.toggle('snap', !!snapped);
    const a = Math.round(f * 100); if (lab) lab.textContent = snapped ? 'Snapped ' + (Math.abs(f - .5) < .01 ? 'even' : f > .5 ? '2 : 1' : '1 : 2') : a + ' / ' + (100 - a); opt.f = f; };
  const snap = f => { if (!opt.snap) return [f, 0]; const d = snapTo.find(s => Math.abs(s - f) < .03); return d ? [d, 1] : [f, 0]; };
  g.addEventListener('pointerdown', e => { g.setPointerCapture(e.pointerId); g.classList.add('drag'); opt.moved = 0; });
  g.addEventListener('pointermove', e => { if (!g.classList.contains('drag')) return; const r = pn.getBoundingClientRect(); opt.moved = 1; set(...snap((e.clientX - r.left) / r.width)); });
  g.addEventListener('pointerup', () => { g.classList.remove('drag'); if (opt.moved && opt.up) opt.up(opt.f); });
  g.addEventListener('dblclick', () => { set(.5, 1); if (opt.dbl) opt.dbl(); });
  g.addEventListener('keydown', e => { const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (k) { e.preventDefault(); set(...snap((opt.f || .5) + k * (e.shiftKey ? .1 : .02))); } else if (e.key === 'Home') { e.preventDefault(); set(.5, 1); } });
  set(opt.f || .5, 0);
}
R['SHL-05'] = ctx => {
  const i = ctx.index, S = ctx.state, win = (f, rul) => shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 250, grips: 1, sideO: { on: 'notes' }, inpanes: '<span class="fx-pill">50 / 50</span>' }) + (rul ? `<div class="fx-ruler" aria-hidden="true" style="margin:6px 0 0 146px;height:24px">${[.25, 1 / 3, .5, 2 / 3, .75].map((p, k) => `<i class="${k === 2 ? 'hot' : ''}" style="left:${p * 100}%"></i><b style="left:${p * 100}%">${['1/4', '1/3', '1/2', '2/3', '3/4'][k]}</b>`).join('')}</div>` : '');
  if (i < 2) { ctx.after(root => resizer(root, { snap: i === 1, f: S.f || .5, up: f => { S.f = f; if (i === 0) ctx.next(); } })); return wrap(win(0, i === 1) + cap(i === 0 ? 'Drag the grip between the panes, or focus it and use ← → (Shift for bigger steps). Releasing goes to the next step.' : 'Near a detent the grip <strong>snaps and turns orange</strong>: quarter, third, half, two thirds, three quarters. Drag across the ticks.') + nx(i ? 'Double-click to reset' : 'See the detents')); }
  if (i === 2) { ctx.after(root => resizer(root, { snap: 1, f: S.f && Math.abs(S.f - .5) > .05 ? S.f : .67, dbl: () => setTimeout(() => { if (ctx.root && ctx.root.isConnected) ctx.next(); }, 500) })); return wrap(win(0, 1) + cap('Double-click the grip (or press Home) to return to an even split.') + nx('Reset to even')); }
  ctx.after(root => setSeg(root, 'Preset', 0, v => root.querySelector('.sx-panes').style.setProperty('--cols', v)));
  return wrap(`${seg('Preset', [['1fr 1fr', '50/50'], ['2fr 1fr', '67/33'], ['1fr 2fr', '33/67']], '1fr 1fr')}` + shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 230, sideO: { on: 'notes' } }) +
    `<div class="fx-split"><div class="fx-card"><b>Presets glide</b><br><span style="color:var(--ink-2)">Layout presets animate over 280 ms with an ease-out curve. Dragging itself never animates.</span></div><div class="fx-card"><svg viewBox="0 0 120 50" width="100%" height="50" aria-label="Ease-out curve" role="img"><path d="M4 46C30 44 40 8 116 6" fill="none" stroke="var(--accent)" stroke-width="2"/><path d="M4 46H116" stroke="var(--hair-2)"/></svg><small style="color:var(--muted)">Reduced motion: presets jump with no glide.</small></div></div>`);
};

R['SHL-06'] = ctx => {
  const i = ctx.index, S = ctx.state, three = [{ k: 'notes', w: 1 }, { k: 'browser', w: 1 }, { k: 'term', f: 1, w: 1 }];
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief' }, cols: three.map(c => c.k === 'term' ? Object.assign({ menu: { next: 1, hint: 1 } }, c) : c), h: 280, sideO: { on: 'term' } }) + cap('The Terminal is in focus. Open its <strong>pane menu</strong> (⋯).'));
  if (i === 1) return wrap(shell({ band: { title: 'Launch brief' }, cols: three, h: 280, sideO: { on: 'term' }, ov: menu([{ t: 'Pop pane out', i: 'pop' }, { t: 'Dock pane', i: 'dock', next: 1, hint: 1, s: 'Stack the focused pane under the columns' }, { t: 'Move pane left', i: 'back' }, { t: 'Swap with next pane', i: 'swap' }, '-', { t: 'Close pane', i: 'x' }], { r: '10px', y: '70px', w: 250 }) }));
  const draw = span => shell({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', w: 1 }, { k: 'browser', f: 0, w: 1 }], dock: { k: 'term', f: 1, acts: '<span class="sx-ib" style="width:22px;height:22px" aria-hidden="true">' + ic('chev', 12) + '</span>' }, span, h: 300, sideO: { on: 'term' } });
  if (i === 2) { ctx.after(root => setSeg(root, 'Dock spans', 0, v => keepSwap(root, '.sh', draw(v)))); return wrap(`${seg('Dock spans', [['first', 'First column'], ['all', 'All columns']], 'all')}<div class="sh">${draw('all')}</div>` + cap('The Terminal drops to a <strong>bottom dock</strong>, 220 px tall. It spans every column by default and can be set to sit under the first column only.') + nx('Toggle or close the dock')); }
  const dk = c => shell({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', w: 1 }, { k: 'browser', w: 1 }], dock: c === 'gone' ? null : { k: 'term', f: 1, mini: c === 'min', acts: `<button type="button" class="sx-ib" style="width:22px;height:22px" data-d="toggle" aria-label="${c === 'min' ? 'Show dock' : 'Hide dock'}">${ic('chev', 12)}</button><button type="button" class="sx-ib" style="width:22px;height:22px" data-d="close" aria-label="Close dock">${ic('x', 12)}</button>` }, span: 'all', h: 300, sideO: { on: 'term' }, toast: c === 'gone' ? toast('Terminal closed. It’s in Recents.', 'Undo', { btn: 1, raw: 'data-d="undo"', hz: '30 days' }) : '' });
  ctx.after(root => { const go = c => { S.d = c; keepSwap(root, '.sh', dk(c)); }; root.addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (!b) return; const a = b.dataset.d; go(a === 'toggle' ? (S.d === 'min' ? 'open' : 'min') : a === 'close' ? 'gone' : 'open'); }); });
  return wrap(`<div class="sh">${dk(S.d || 'open')}</div>` + cap('<strong>Hide</strong> collapses the dock to its header and keeps the session running. <strong>Close</strong> ends the view; it stays reachable from Recents.'));
};

R['SHL-07'] = ctx => {
  const i = ctx.index, S = ctx.state, cols = [{ k: 'notes', f: 1, w: 2 }, { k: 'browser', w: 1 }];
  const task = `<div style="display:grid;gap:8px"><b>Summarising 3 roaster pages</b><div class="fx-prog"><i style="width:66%"></i></div><div style="display:grid;gap:4px;color:var(--ink-2)"><span>${ic('check', 11)} Read tideline.example</span><span>${ic('check', 11)} Read harbourbeans.example</span><span>${ic('clock', 11)} Reading northpier.example…</span></div><div class="fx-card" style="background:var(--accent-wash);box-shadow:none"><b>Agent wants to open a page</b><div style="display:grid;grid-template-columns:1fr 1fr;gap:1px;background:var(--hair);border-radius:8px;overflow:hidden;margin:6px 0;font-size:11.5px">${[['What', 'Open northpier.example'], ['Where', 'Browser, pane 2'], ['Cost', 'Free'], ['Undo', 'Read only']].map(c => `<div style="background:var(--surface);padding:5px 7px"><small style="display:block;font:600 9.5px/1 var(--mono);letter-spacing:.07em;text-transform:uppercase;color:var(--muted);margin-bottom:3px">${c[0]}</small>${c[1]}</div>`).join('')}</div><div style="display:flex;flex-wrap:wrap;gap:6px"><span class="btn" style="min-height:24px">Allow once</span><span class="btn" style="min-height:24px">Allow for this task</span><span class="btn" style="min-height:24px">Don’t allow</span></div></div></div>`;
  const panel = (acts, body) => ({ k: 'agent', t: 'Agent', body, acts, w: 36 });
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief', agent: { btn: 1, next: 1, hint: 1 } }, cols, h: 280, sideO: { on: 'notes' } }) + cap('Press the <strong>Agent</strong> button in the top band.'));
  if (i === 1) return wrap(shell({ band: { title: 'Launch brief', agent: { on: 1 } }, cols, panel: panel('', undefined), h: 280, sideO: { on: 'notes' } }) + cap('The Agent panel takes the single <strong>sidebar-panel</strong> slot beside the columns. Opening another panel view would replace it; the columns never shrink under 280 px.') + nx('See the current task'));
  if (i === 2) return wrap(shell({ band: { title: 'Launch brief', agent: { on: 1 } }, cols, panel: panel('', task), h: 300, sideO: { on: 'notes' } }) + cap('The panel opens on the <strong>current task</strong>: progress, finished steps and anything waiting for approval.') + nx('Close or promote'));
  const dr = promote => shell({ band: { title: 'Launch brief', agent: { on: !promote } }, cols: promote ? [...cols, { k: 'agent', w: 1 }] : cols, panel: promote ? null : panel(`<button type="button" class="btn" style="min-height:22px;padding:0 8px" data-a="promote">Promote to pane</button><button type="button" class="sx-ib" style="width:22px;height:22px" data-a="close" aria-label="Close panel">${ic('x', 12)}</button>`, task), h: 300, sideO: { on: 'notes' } });
  ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b) return; keepSwap(root, '.sh', b.dataset.a === 'promote' ? dr(1) : shell({ band: { title: 'Launch brief', agent: {} }, cols, h: 300, sideO: { on: 'notes' }, toast: toast('Agent panel closed. The task keeps running.') })); }));
  return wrap(`<div class="sh">${dr(0)}</div>` + cap('<strong>Promote to pane</strong> turns the panel into a third column. <strong>Close</strong> hides it; a running task keeps going and shows in the island.'));
};

R['SHL-08'] = ctx => {
  const i = ctx.index, S = ctx.state, src = S.src || 'dock', mk = (ch, stage) => {
    const base = [{ k: 'notes', w: 1, f: 1 }, { k: 'browser', w: 1 }];
    if (ch === 'move') return shell({ band: { title: 'Launch brief' }, cols: stage ? [...base, { k: 'agent', w: 1, f: 1 }] : [...base, { k: 'agent', w: 0 }], dock: stage ? null : { k: 'agent', f: 1, h: '34%' }, h: 290, sideO: { on: 'agent' } });
    return shell({ band: { title: 'Launch brief' }, cols: stage ? [{ k: 'browser', w: 1 }, { k: 'notes', w: 1, f: 1 }] : base, dock: { k: 'agent', h: '28%' }, h: 290, sideO: { on: 'notes' } });
  };
  if (i === 0) {
    const pick = v => `<div class="sh">${shell({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', w: 1, f: v === 'col' }, { k: 'browser', w: 1 }], dock: { k: 'agent', f: v === 'dock' }, h: 280, sideO: { on: v === 'dock' ? 'agent' : 'notes' }, ov: menu([{ t: 'Pop pane out', i: 'pop', dim: 1 }, { t: 'Move view to new pane', i: 'layout', s: 'From the dock or sidebar into a column', btn: 1, next: v === 'dock', hint: v === 'dock', raw: 'data-ch="move"', dim: v !== 'dock' }, { t: 'Swap with next pane', i: 'swap', s: 'Trade places with the pane beside it', btn: 1, next: v === 'col', hint: v === 'col', raw: 'data-ch="swap"', dim: v !== 'col' }], { r: '10px', y: v === 'dock' ? '150px' : '66px', w: 260 }) })}</div>`;
    ctx.after(root => { setSeg(root, 'Focused pane', 0, v => { S.src = v; keepSwap(root, '.host', pick(v)); }); root.addEventListener('click', e => { const b = e.target.closest('[data-ch]'); if (b) S.choice = b.dataset.ch; }); });
    return wrap(`${seg('Focused pane', [['dock', 'Agent in the dock'], ['col', 'Notes in a column']], src)}<div class="host">${pick(src)}</div>` + cap('The menu offers what fits the focused pane: <strong>Move view to new pane</strong> for a docked or sidebar view, <strong>Swap with next pane</strong> for a column.'));
  }
  const ch = S.choice || 'swap';
  if (i === 1) return wrap(`<div class="fx-split"><div><b>Before</b>${mk(ch, 0).replace('--h:290px', '--h:200px')}</div><div><b>After</b>${mk(ch, 1).replace('--h:290px', '--h:200px')}</div></div>` + cap(ch === 'move' ? '<strong>Move view to new pane:</strong> Agent leaves the dock and opens as a third column.' : '<strong>Swap with next pane:</strong> Notes and Browser trade places; focus stays with Notes.') + nx('Apply'));
  ctx.after(root => { const p = root.querySelector('.sx-panes'); if (ch === 'move') requestAnimationFrame(() => requestAnimationFrame(() => { p.style.setProperty('--cols', '1fr 1fr 1fr'); const d = root.querySelector('.sx-dock'); if (d) { d.style.transition = 'height .3s'; d.style.setProperty('--dh', '0%'); } })); else { const ps = [...p.querySelectorAll('.sx-pane')], before = ps.map(n => n.getBoundingClientRect().left); p.insertBefore(ps[1], ps[0]); ps.forEach((n, k) => { const dx = before[k] - n.getBoundingClientRect().left; n.style.transition = 'none'; n.style.transform = `translateX(${dx}px)`; requestAnimationFrame(() => requestAnimationFrame(() => { n.style.transition = 'transform .3s cubic-bezier(.3,.7,.2,1)'; n.style.transform = ''; })); }); } });
  return wrap(mk(ch, 0) + cap('The layout <strong>glides</strong> into place; with reduced motion it just changes.'));
};
const dockbar = (run, bounce) => `<div class="fx-dockbar" aria-label="Dock" role="img"><span></span><span></span><span class="mini${run ? ' run' : ''}${bounce ? ' fx-bounce' : ''}"></span><span></span></div>`;
const desk = (inner, o = {}) => `<div class="fx-desk"><div class="fx-menubar" aria-hidden="true"><b>Mini</b><span>File</span><span>Edit</span><span>Window</span><span class="sp"></span>${o.tray ? `<span class="sx-chip">${ic('layout', 11)} Mini</span>` : ''}<span>9:41</span></div><div class="fx-stage" style="--h:${o.h || 300}px;margin-top:10px">${inner}</div>${o.dock === false ? '' : dockbar(o.run !== false)}</div>`;
const THREE = (f) => [{ k: 'notes', w: 2, f: f === 'n' }, { k: 'browser', w: 1 }, { k: 'agent', w: 1, f: f === 'a' }];

R['SHL-09'] = ctx => {
  const i = ctx.index, S = ctx.state, two = [{ k: 'notes', f: 1, w: 2 }, { k: 'browser', w: 1 }];
  const main = shell({ band: { title: 'Launch brief' }, cols: two, h: 300, sideO: { on: 'notes' } });
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief' }, cols: THREE('a').map(c => c.k === 'agent' ? Object.assign({ menu: { next: 1, hint: 1 } }, c) : c), h: 290, sideO: { on: 'agent' } }) + cap('The Agent pane is focused. Open its <strong>pane menu</strong>.'));
  if (i === 1) return wrap(shell({ band: { title: 'Launch brief' }, cols: THREE('a'), h: 290, sideO: { on: 'agent' }, ov: menu([{ t: 'Pop pane out to its own window', i: 'pop', next: 1, hint: 1 }, { t: 'Dock pane', i: 'dock' }, { t: 'Move pane left', i: 'back' }, { t: 'Swap with next pane', i: 'swap' }, '-', { t: 'Close pane', i: 'x' }], { r: '10px', y: '70px', w: 260 }) }));
  const popv = sheet => popwin({ t: 'Agent · Harbour Lane', k: 'agent', f: 1, h: 280, sheet, right: ib('sidebar', 'Show sidebar', { btn: 1, raw: 'data-sb="1"', hint: !sheet }) , acts: `<span class="btn" style="min-height:22px;padding:0 8px" aria-hidden="true">Move back to main window</span>` });
  if (i === 2) return wrap(desk(fw('left:0;top:0;width:60%;height:100%', main) + fw('right:0;top:12%;width:44%;height:84%;box-shadow:0 20px 50px -10px rgba(0,0,0,.45);border-radius:12px', popv(0))) +
    legend(['The pane lifts out as its own window, same size and position', 'Slim title bar: lights and title only, no top band, no browser chrome', 'The main window now has two columns; nothing else changed']) + nx('Sidebar'));
  if (i === 3) { ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-sb]'); if (!b) return; S.sb = !S.sb; keepSwap(root, '.pw', popv(S.sb)); })); return wrap(`<div class="pw" style="max-width:520px;margin:0 auto">${popv(0)}</div>` + cap('A pop-out starts <strong>without a sidebar</strong>. The edge button opens it as a sheet only when you ask, then it closes again.') + nx('Close the main window')); }
  return wrap(desk(fw('left:0;top:0;width:60%;height:100%;opacity:.35', main) + `<div class="fx-pill" style="top:38%;z-index:20">Main window closed</div>` + fw('right:6%;top:8%;width:52%;height:86%;box-shadow:0 20px 50px -10px rgba(0,0,0,.45);border-radius:12px', popv(0)), { tray: 1 }) +
    cap('Closing the main window <strong>leaves the pop-out open</strong>; Mini keeps running (the dock dot stays). “Show main window” in its menu, or the dock icon, brings main back.'));
};

const SW = [{ n: 'Agent window', sub: 'win_2 · 1 pane', g: [1] }, { n: 'Review notes', sub: 'win_3 · 2 panes', g: [1, 1] }];
R['SHL-10'] = ctx => {
  const i = ctx.index, S = ctx.state, base = o => shell(Object.assign({ band: { title: 'Launch brief' }, cols: THREE('a'), h: 290, sideO: { on: 'agent' } }, o));
  if (i === 0) return wrap(base({ ov: palette('', [{ t: 'Detach focused pane to new window', i: 'pop', s: 'Layout' }, { t: 'Windows & runtimes…', i: 'layout', s: 'Layout' }, { t: 'Layout & Runtime Lab', i: 'grid', s: 'Layout' }, { t: 'Merge all windows into this one', i: 'swap', s: 'Layout', dim: 1 }]) }) + cap('Open the palette (<span class="kbd">⌘</span> <span class="kbd">K</span>) and start typing a layout command.') + nx('Type “detach”'));
  if (i === 1) return wrap(base({ ov: palette('detach', [{ t: 'Detach focused pane to new window', i: 'pop', s: 'Layout · Agent', on: 1, next: 1, hint: 1, k: '↩' }]) }));
  if (i === 2) return wrap(base({ cols: [{ k: 'notes', w: 2 }, { k: 'browser', w: 1, f: 1 }], ov: palette('windows', [{ t: 'Windows & runtimes…', i: 'layout', s: '2 other windows open', on: 1, next: 1, hint: 1, k: '↩' }]) }) + cap('The Agent pane left in its own window. To see every window, open the switcher.'));
  const draw = rows => `<div class="rsw" style="display:grid;gap:6px"><div role="listbox" aria-label="Open windows" tabindex="0" style="display:grid">${[{ n: 'Main window', sub: 'Workspace · 2 panes', g: [2, 1], here: 1 }].concat(rows).map((r, k) => `<div class="fx-row" role="option" aria-selected="${k === 0}">${gl(r.g)}<span style="flex:1"><b>${r.n}</b><br><small style="color:var(--muted)">${r.sub}</small></span>${r.here ? '<small style="color:var(--ground-ink)">● here</small>' : `<button type="button" class="btn" data-w="focus">Focus</button><button type="button" class="btn primary" data-w="${r.n}" data-hint>Attach here</button>`}</div>`).join('')}</div><small style="color:var(--muted)"><span class="kbd">↑↓</span> choose · <span class="kbd">↩</span> focus · <span class="kbd">A</span> attach</small></div>`;
  ctx.after(root => { S.rows = S.rows || SW.slice(); const redo = () => { keepSwap(root, '.swh', draw(S.rows)); const m = root.querySelector('[data-w="all"]'); if (m) m.disabled = !S.rows.length; }; root.addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (!b || b.dataset.w === 'focus') return; if (b.dataset.w === 'all') S.rows = []; else S.rows = S.rows.filter(r => r.n !== b.dataset.w); redo(); }); });
  S.rows = S.rows || SW.slice();
  return wrap(base({ ov: dlg('Windows', `<div class="swh">${draw(S.rows)}</div>`, `<button type="button" class="btn" data-w="all">Merge all into this window</button>`, { w: 480 }) }) + cap('<strong>Focus</strong> brings a window forward. <strong>Attach here</strong> (or <span class="kbd">A</span>) moves its views into this window. <strong>Merge all</strong> does it for every window.'));
};

R['SHL-11'] = ctx => {
  const i = ctx.index, S = ctx.state, side = S.side || 'right';
  const main = (cols, o) => shell(Object.assign({ band: { title: 'Launch brief' }, cols, h: 300, sideO: { on: 'notes' } }, o));
  const pop = (o) => popwin(Object.assign({ t: 'Agent', k: 'agent', f: 1, h: 280 }, o));
  const two = [{ k: 'notes', f: 1, w: 2 }, { k: 'browser', w: 1 }];
  const banner = (prev) => `<div class="sx-toast" style="top:40px;bottom:auto;left:50%;max-width:96%;border-radius:12px;padding:8px 10px;white-space:normal;flex-wrap:wrap;justify-content:center"><span>${ic('layout', 12)} Agent window is touching this one.</span><button type="button" class="btn primary" data-flow-next data-hint style="min-height:24px;background:var(--accent);color:var(--on-accent)">Merge</button><button type="button" data-m="prev" aria-pressed="${!!prev}">${prev ? 'Hide' : 'Show'} preview</button><button type="button" data-m="side">Switch side</button><button type="button">Dismiss</button></div>`;
  if (i === 0) return wrap(desk(fw('left:0;top:0;width:54%;height:100%', main(two)) + fw('left:66%;top:16%;width:34%;height:76%;box-shadow:0 20px 50px -10px rgba(0,0,0,.45);border-radius:12px', pop()), { dock: false }) + cap('Drag the Agent window by its title bar toward the main window.') + nx('Drag it closer'));
  if (i === 1) return wrap(desk(fw('left:0;top:0;width:54%;height:100%', main(two)) + fw('left:56%;top:16%;width:34%;height:76%;box-shadow:0 20px 50px -10px rgba(0,0,0,.45);border-radius:12px', pop()) + `<i class="fx-edge" style="left:calc(54% - 3px);--o:.9"></i><i class="fx-edge" style="left:calc(56% - 2px);--o:.9"></i>`, { dock: false }) + cap('Inside about 24 px, <strong>both windows glow on the facing edges</strong>, brighter as the gap closes. Nothing merges by itself.') + nx('Show the banner'));
  if (i === 2) {
    const draw = prev => `<div class="fx-stage" style="--h:300px">${fw('left:0;top:0;width:54%;height:100%', main(two, { ov: (prev ? `<div class="fx-zone lit" style="${side === 'right' ? 'right:6px' : 'left:152px'};top:42px;bottom:10px;width:24%">Agent lands here</div>` : '') + banner(prev) }))}${fw('left:56%;top:16%;width:34%;height:76%;border-radius:12px', pop({ ov: banner(prev).replace('top:40px', 'top:36px') }))}<i class="fx-edge" style="left:calc(54% - 3px);--o:1"></i><i class="fx-edge" style="left:calc(56% - 2px);--o:1"></i></div>`;
    ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (!b) return; if (b.dataset.m === 'prev') S.prev = !S.prev; else S.side = side === 'right' ? 'left' : 'right'; keepSwap(root, '.mg', draw(S.prev)); }));
    return wrap(`<div class="mg">${draw(S.prev)}</div>` + cap(`Direction: <strong>${side === 'right' ? 'Agent’s views go into Main' : 'Main’s views go into the Agent window'}</strong>. Try Show preview and Switch side, then press <strong>Merge</strong>.`));
  }
  if (i === 3) { ctx.after(root => requestAnimationFrame(() => requestAnimationFrame(() => { const w = root.querySelector('[data-fly]'); if (w) { w.style.left = '40%'; w.style.opacity = '0'; } }))); return wrap(desk(fw('left:0;top:0;width:54%;height:100%', main(two, { toast: toast('Merging…') })) + `<div class="fx-w" data-fly style="left:56%;top:16%;width:34%;height:76%;border-radius:12px;transition:left .5s,opacity .5s">${pop()}</div>`, { dock: false }) + cap('The Agent window slides into the main window’s edge.') + nx('Views join')); }
  return wrap(main([{ k: 'notes', w: 2 }, { k: 'browser', w: 1 }, { k: 'agent', w: 1, f: 1 }], { toast: toast('1 view joined on the right', 'Undo', { btn: 1 }) }) + cap('The views join as a column on the chosen side and the extra window closes. <strong>Undo</strong> tears it off again.'));
};

const LAB = [['Start sidebar-first', 'Mini opens with the sidebar showing, so every app is one click away.', 'Show the sidebar'], ['Open Agent beside', 'Open the agent next to what you are working on. It attaches on the right.', 'Open Agent beside'], ['Feel the resize detents', 'Drag the grip between two panes. It catches at a quarter, a third, a half, two thirds and three quarters.', 'Snap to two thirds'], ['Tear Agent off into its own window', 'Drag a pane header out of the window. The new window keeps running when the main window closes.', 'Tear off Agent'], ['Bring the windows edge to edge', 'Move one window close to another. The edge glows and shows where the views will land.', 'Show the preview'], ['Merge them back', 'Drop the window on the glowing edge, or press Attach, to bring its views back here.', 'Merge now']];
const labPage = (done, open, first) => { const n = done.filter(Boolean).length; return `<div style="display:grid;gap:10px"><div style="display:flex;align-items:center;gap:10px"><span class="fx-ring" style="--p:${Math.round(n / 6 * 100)}"></span><div><b style="font-size:14px">Layout &amp; Runtime Lab</b><br><span style="color:var(--muted)">${n} of 6 done · each step ticks from the real action</span></div></div><ol style="list-style:none;margin:0;padding:0;display:grid;gap:4px" aria-label="Layout tour, ${n} of 6 done">${LAB.map((l, k) => `<li class="fx-card" style="padding:7px 9px"><div style="display:flex;gap:8px;align-items:center"><span class="fx-box${done[k] ? '' : ''}" aria-hidden="true" style="${done[k] ? 'background:var(--ground-ink);border-color:transparent' : ''}">${done[k] ? '✓' : ''}</span><b style="flex:1">${l[0]}${done[k] ? ' (done)' : ''}</b><button type="button" class="btn" style="min-height:24px;padding:0 9px" data-lab="${k}"${first && k === 0 ? ' data-flow-next data-hint' : ''}>${done[k] ? 'Again' : 'Try it now'}</button></div>${open === k ? `<p style="margin:6px 0 2px 22px;color:var(--ink-2)">${l[1]}</p><button type="button" class="btn primary" data-lab="${k}" style="margin-left:22px;min-height:26px">${l[2]}</button>` : ''}</li>`).join('')}</ol></div>`; };
R['SHL-12'] = ctx => {
  const i = ctx.index, S = ctx.state, lab = body => shell({ band: { title: 'Layout & Runtime Lab' }, cols: [{ k: 'notes', t: 'Layout & Runtime Lab', f: 1, acts: false, body: `<div class="lh">${body}</div>` }], h: 380, sideO: { on: '' } });
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 290, sideO: { on: 'notes' }, ov: palette('layout lab', [{ t: 'Layout & Runtime Lab', i: 'grid', s: 'Guided tour of panes, windows and merging', on: 1, next: 1, hint: 1, k: '↩' }]) }));
  S.done = S.done || [1, 1, 0, 0, 0, 0];
  if (i === 1) return wrap(lab(labPage([0, 0, 0, 0, 0, 0], -1, 1)) + cap('The Lab opens as a page in the focused pane, with an <strong>Open windows</strong> list above the six steps.'));
  const paint = (root, open) => keepSwap(root, '.lh', labPage(S.done, open));
  ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-lab]'); if (!b) return; const k = +b.dataset.lab; if (i === 2) S.done[k] = S.done[k] ? 0 : 1; else { S.done[3] = 1; S.opened = true; } paint(root, i === 3 ? 3 : -1); }));
  if (i === 2) return wrap(lab(labPage(S.done, -1)) + cap('Steps tick when the real action happens (resize a pane, tear one off). Press <strong>Try it now</strong> to do one for you; here it toggles.') + nx('Open one step'));
  return wrap(lab(labPage(S.done, 3)) + cap('Each step explains itself and has a button that performs it, so the tour works even with a trackpad-free setup.'));
};
const KINDS = ['notes', 'browser', 'agent'];
const arranged = (pr, o = {}) => { const p = PRESETS.find(x => x[0] === pr) || PRESETS[2]; return shell(Object.assign({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: p[3].map((w, k) => ({ k: KINDS[k], w, f: k === 0 })), dock: p[4] ? { k: 'term', h: '32%' } : null, span: 'all', h: 300, sideO: { on: 'notes' } }, o)); };
const SAVE_BTN = `<div class="sx-msep"></div><button type="button" class="sx-mi" data-flow-next data-hint>${ic('plus', 13)}<span>Save current layout…</span></button>`;
const row3 = hl => [{ t: 'Apply', i: 'layout' }, { t: 'Rename…', i: 'edit' }, { t: 'Update from current', i: 'reload' }, { t: 'Pin to sidebar', i: 'pin', raw: 'data-op="pin"', next: hl === 'pin', hint: hl === 'pin', btn: 1 }, { t: 'Share…', i: 'share', next: hl === 'share', hint: hl === 'share', btn: 1 }, '-', { t: 'Delete', i: 'trash' }];

R['SHL-13'] = ctx => {
  const i = ctx.index, S = ctx.state, pr = S.preset || 'split-focus-left';
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief', lay: { btn: 1, next: 1, hint: 1 } }, cols: NOTES_COLS(), h: 290, sideO: { on: 'notes' } }) + cap('Press the <strong>layout button</strong> in the top band.'));
  if (i === 1) { ctx.after(root => on(root, '[data-p]', 'click', (e, b) => { S.preset = b.dataset.p; })); return wrap(shell({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 380, sideO: { on: 'notes' }, ov: picker({ sel: 'split-focus-left', intent: 1, saved: SAVED.slice(0, 2), row: p => ({ btn: 1, next: 1, raw: `data-p="${p[0]}"`, hint: p[0] === 'triple-center' }) }) }) + cap('Eight built-in arrangements, each drawn as a tiny glyph. Pick one; the field on top (“Describe a layout…”) is the intent tiling idea.')); }
  const p = PRESETS.find(x => x[0] === pr);
  return wrap(arranged(pr, { toast: toast('Arranged: ' + p[1]) }) + cap('Panes <strong>glide</strong> to the new weights. Views that no longer fit are closed to Recents, never lost, and a one-column window offers the dock layouts only when a view can dock.'));
};

R['SHL-14'] = ctx => {
  const i = ctx.index, S = ctx.state, name = S.name || 'Writing desk', glyphs = ['star', 'bolt', 'doc', 'code', 'globe', 'spark'];
  const bg = shell({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' } });
  if (i === 0) {
    const ovs = { picker: picker({ sel: 'split-focus-left', saved: [], foot: SAVE_BTN }), palette: palette('save layout', [{ t: 'Save current layout…', s: 'Layout', i: 'plus', on: 1, next: 1, hint: 1, k: '↩' }]) };
    ctx.after(root => setSeg(root, 'From', 0, v => keepSwap(root, '.ovh', ovs[v])));
    return wrap(`${seg('From', [['picker', 'Layout picker'], ['palette', 'Palette']], 'picker')}<div style="position:relative">${bg}<div class="ovh" style="position:absolute;inset:0;pointer-events:none">${ovs.picker}</div></div>` + cap('Either entry saves what is on screen right now.'));
  }
  const dlgBody = (editable) => `<label class="fx-lb">Name<input class="fx-in" aria-label="Layout name" value="${editable ? E(name) : ''}" placeholder="Writing desk"></label><div class="fx-lb">Glyph<div style="display:flex;gap:6px" role="group" aria-label="Glyph">${glyphs.map((g, k) => `<button type="button" class="sx-ib${(S.glyph || 'doc') === g ? ' on' : ''}" data-g="${g}" aria-pressed="${(S.glyph || 'doc') === g}" aria-label="${g}" style="box-shadow:0 0 0 .5px var(--hair-2)">${ic(g)}</button>`).join('')}</div></div><button type="button" class="fx-opt${S.bundle ? ' on' : ''}" role="switch" aria-checked="${!!S.bundle}" data-b="1"><span class="fx-sw" aria-checked="${!!S.bundle}" aria-hidden="true" style="pointer-events:none"></span><span>Bundle the apps<small>${S.bundle ? 'Saves the apps in each column, without their content, so it can start a new workspace.' : 'Structure only: column widths, dock and where things go.'}</small></span></button>`;
  if (i === 1) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' }, ov: dlg('Save current layout', `<p>2 columns · Notes, Browser · no dock</p>${dlgBody(0)}`, btn('Cancel') + btn('Continue', { next: 1 }, 'primary'), { w: 400 }) }));
  if (i === 2) { ctx.after(root => { const inp = root.querySelector('input'); inp.addEventListener('input', () => { S.name = inp.value; }); const dg = () => { keepSwap(root, '.fb', dlgBody(1)); }; root.addEventListener('click', e => { const g = e.target.closest('[data-g]'), b = e.target.closest('[data-b]'); if (g) S.glyph = g.dataset.g; else if (b) S.bundle = !S.bundle; else return; const v = root.querySelector('input').value; dg(); root.querySelector('input').value = v; root.querySelector('input').addEventListener('input', ev => { S.name = ev.target.value; }); }); });
    return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 360, sideO: { on: 'notes' }, ov: dlg('Save current layout', `<div class="fb" style="display:grid;gap:10px">${dlgBody(1)}</div>`, btn('Cancel') + btn('Save layout', { next: 1 }, 'primary'), { w: 400 }) }) + cap('Name it, pick a glyph, and choose whether to keep the apps. Edit the name; it carries to the next steps.')); }
  if (i === 3) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 300, sideO: { on: 'notes' }, toast: toast(`Saved “${name}”`, 'View', { btn: 1, next: 1 }) }) + cap('A quiet toast confirms. The layout also appears in the picker and the palette.'));
  return wrap(shell({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 380, sideO: { on: 'notes' }, ov: picker({ sel: 'split-focus-left', saved: [{ n: name, g: [2, 1], hint: S.bundle ? 'Notes + Browser · bundle' : 'Structure only · 2 columns', on: 1, fresh: 1 }].concat(SAVED.slice(0, 1)) }) }) + cap('It is listed under <strong>Saved layouts</strong> with its glyph, name and a hint of what it holds.'));
};

R['SHL-15'] = ctx => {
  const i = ctx.index, S = ctx.state, mk = (act, more, extra) => picker({ sel: 'split-focus-left', saved: [{ n: 'Writing desk', g: [2, 1], hint: 'Notes + Browser', act, more }, { n: 'Code and agent', g: [2, 1], hint: 'Editor + Agent', act, more }, { n: 'Review bench', g: [1, 1, 1], hint: 'Editor, Browser, Terminal', note: 'needs Terminal', act: act && Object.assign({}, act, { hint: 1 }), more }] });
  const bg = (o) => shell(Object.assign({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 400, sideO: { on: 'notes' } }, o));
  if (i === 0) return wrap(bg({ ov: mk({ btn: 1 }, { btn: 1 }) }) + cap('Saved layouts live under the arrangements. Each row applies on click and has a <strong>⋯</strong> for rename and delete.') + nx('Pick “Review bench”'));
  if (i === 1) return wrap(bg({ ov: mk({ btn: 1, next: 1 }, { btn: 1 }) }) + cap('“Review bench” uses Terminal, which is <strong>not installed</strong> here. Pick it.'));
  if (i === 2) return wrap(bg({ ov: dlg('Install Terminal first?', '<p>“Review bench” puts Terminal in the right column. It is a Mini app (2.1 MB) from your organisation’s library.</p><div class="fx-card" style="display:flex;gap:10px;align-items:center">' + ic('term', 18) + '<span><b>Terminal</b><br><small style="color:var(--muted)">Mini Library · v1.4 · no extra permissions</small></span></div>', btn('Apply without Terminal') + btn('Install and apply', { next: 1 }, 'primary'), { w: 400 }) }) + cap('Applying a layout <strong>never installs silently</strong>. You choose: install, skip that pane, or cancel.'));
  ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-op]'); if (!b) return; const nm = 'Review bench'; const m = root.querySelector('.rm'); if (b.dataset.op === 'rename') m.innerHTML = `<div style="padding:6px"><label class="fx-lb">Rename<input class="fx-in" value="${nm} (Q1)" aria-label="New name"></label><div class="sx-acts" style="margin-top:6px"><button type="button" class="btn primary" data-op="done">Rename</button></div></div>`; else if (b.dataset.op === 'delete') m.innerHTML = `<div style="padding:6px;display:grid;gap:6px"><b>Delete “${nm}”?</b><span style="color:var(--ink-2)">The layout is removed from this device. Panes on screen stay as they are.</span><div class="sx-acts"><button type="button" class="btn" data-op="done">Cancel</button><button type="button" class="btn" style="color:var(--wild)" data-op="done">Delete</button></div></div>`; else m.innerHTML = '<div class="sx-mi dim">Done. Your saved layouts are listed.</div>'; }));
  return wrap(bg({ cols: [{ k: 'editor', w: 1, f: 1 }, { k: 'browser', w: 1 }, { k: 'term', w: 1 }], ov: mk(null, { btn: 1 }) + `<div class="sx-pop rm" style="right:14px;top:210px;width:220px">${[{ t: 'Rename…', i: 'edit', raw: 'data-op="rename"' }, { t: 'Update from current', i: 'reload' }, { t: 'Pin to sidebar', i: 'pin' }, { t: 'Delete', i: 'trash', raw: 'data-op="delete"' }].map(m => `<button type="button" class="sx-mi" ${m.raw || ''}>${ic(m.i, 13)}<span>${m.t}</span></button>`).join('')}</div>` }) + cap('Terminal is installed and the whole arrangement is back. Open <strong>⋯</strong> on a row to <strong>rename</strong> or <strong>delete</strong>; deleting asks first.'));
};

R['SHL-16'] = ctx => {
  const i = ctx.index, S = ctx.state, nm = S.name || 'Writing desk', pin = { n: nm, hint: 'Notes + Browser', on: 1 };
  const bg = o => shell(Object.assign({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 380, sideO: { on: 'notes' } }, o));
  if (i === 0) return wrap(bg({ ov: picker({ sel: 'split-focus-left', saved: [{ n: nm, g: [2, 1], hint: 'Notes + Browser', more: {} }] }) + menu(row3('pin'), { r: '14px', y: '150px', w: 210 }) }) + cap('Open the layout’s menu and choose <strong>Pin to sidebar</strong>.'));
  if (i === 1) return wrap(bg({ ov: picker({ sel: 'split-focus-left', saved: [{ n: nm, g: [2, 1], hint: 'Notes + Browser', pin: 1 }] }), toast: toast('Pinned “' + nm + '” to the sidebar') }) + cap('The picker row now carries a pin. Pinning is per device and never moves anything.') + nx('See the sidebar'));
  if (i === 2) return wrap(bg({ sideO: { on: 'notes', pins: [pin] }, ov: `<div class="fx-pill" style="left:75%;top:50px">Pinned</div>` }) + legend(['Pinned layouts sit under Favourites with their glyph', 'The hint says what the layout holds, so you can tell two apart at a glance', 'Unpin from the same menu, or drag the row out of the sidebar']) + nx('One click applies it'));
  const strip = () => `<div style="width:300px;max-width:100%;margin:0 auto"><div class="sx" style="--h:300px">${band({ hide: ['widgets', 'island', 'layout', 'inbox', 'actions'], ws: 'Harbour Lane' })}<div class="sx-body">${side({ full: 1, on: '', pins: [pin], act: { ['pin:' + nm]: { btn: 1, hint: 1, raw: 'data-apply="1"' } } })}</div></div></div>`;
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-apply]')) keepSwap(root, '.sh', bg({ sideO: { on: 'notes', pins: [pin] }, toast: toast('Stage attached: ' + nm) })); }));
  return wrap(`<div class="sh">${strip()}</div>` + cap('The window is in <strong>launcher strip</strong> mode. One click on the pinned row attaches the stage: the window grows and the arrangement returns.'));
};

R['SHL-17'] = ctx => {
  const i = ctx.index, S = ctx.state, nm = 'Writing desk', who = S.who, parts = S.parts || { arr: 1, shell: 0, dash: 0 };
  const bg = o => shell(Object.assign({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 400, sideO: { on: 'notes' } }, o));
  if (i === 0) return wrap(bg({ ov: picker({ sel: 'split-focus-left', saved: [{ n: nm, g: [2, 1], hint: 'Notes + Browser', more: {} }] }) + menu(row3('share'), { r: '14px', y: '150px', w: 210 }) }) + cap('Open the layout’s menu and choose <strong>Share…</strong>.'));
  const peopleList = (pick) => people.map(([n, ini, c]) => `<${pick ? 'button type="button" data-flow-next' : 'div'} class="fx-opt${who === n ? ' on' : ''}" data-who="${n}" role="radio" aria-checked="${who === n}"><span class="fx-ava" style="background:${c}">${ini}</span>${n}<small style="margin-left:auto">${n === 'Ana Costa' ? 'Design' : 'Engineering'}</small></${pick ? 'button' : 'div'}>`).join('');
  if (i === 1) { ctx.after(root => on(root, '[data-who]', 'click', (e, b) => { S.who = b.dataset.who; })); return wrap(bg({ ov: dlg('Share “Writing desk”', `<label class="fx-lb">Find a person<input class="fx-in" type="search" aria-label="Find a person" placeholder="Name or email"></label><div role="radiogroup" aria-label="People" style="display:grid;gap:5px">${peopleList(1)}</div>`, btn('Cancel'), { w: 400 }) }) + cap('Pick a teammate from your organisation. One direct message goes to just them.')); }
  const pl = [['arr', 'Panes', 'Columns, widths and dock'], ['shell', 'Sidebar and top bar', 'Your band and sidebar edits'], ['dash', 'Dashboard', 'Widget layout only']];
  const body = () => `<div class="fx-row" style="padding:0"><span class="fx-ava" style="background:var(--accent)">${(who || 'Priya Nair').split(' ').map(w => w[0]).join('')}</span><b>${E(who || 'Priya Nair')}</b></div><div role="group" aria-label="Parts" style="display:grid;gap:5px">${pl.map(([k, t, d]) => `<button type="button" class="fx-opt${parts[k] ? ' on' : ''}" role="checkbox" aria-checked="${!!parts[k]}" data-part="${k}"><span class="fx-box">${parts[k] ? '✓' : ''}</span><span>${t}<small>${d}</small></span></button>`).join('')}</div><small style="color:var(--ground-ink)">${ic('check', 11)} About ${1 + (parts.shell ? 3 : 0) + (parts.dash ? 2 : 0)} KB: fits one message.</small>`;
  if (i === 2) { ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-part]'); if (!b) return; S.parts = parts; parts[b.dataset.part] = parts[b.dataset.part] ? 0 : 1; keepSwap(root, '.pb', body()); })); S.parts = parts; return wrap(bg({ ov: dlg('Share “Writing desk”', `<div class="pb" style="display:grid;gap:10px">${body()}</div>`, btn('Cancel') + btn('Send to ' + (who || 'Priya Nair').split(' ')[0], { next: 1 }, 'primary'), { w: 400 }) }) + cap('Choose the parts to send. Data and custom widgets are <strong>never</strong> part of a layout.')); }
  const lbl = pl.filter(([k]) => parts[k]).map(p => p[1].toLowerCase()).join(', ');
  return wrap(`<div class="fx-card" style="display:grid;gap:10px;max-width:520px;margin:0 auto"><div class="fx-row" style="padding:0"><span class="fx-ava" style="background:var(--accent)">${(who || 'Priya Nair').split(' ').map(w => w[0]).join('')}</span><b>${E(who || 'Priya Nair')}</b><small style="margin-left:auto;color:var(--muted)">Direct message · 9:42</small></div><div class="sx-bub me" style="max-width:100%;justify-self:end;display:grid;gap:8px;padding:10px">You shared a layout<div class="fx-card" style="display:flex;gap:10px;align-items:center">${gl([2, 1])}<span><b>Writing desk</b><br><small style="color:var(--muted)">${E(lbl || 'panes')} · 1 KB</small></span></div></div><div class="sx-bub" style="max-width:100%;color:var(--muted)">Too big for a message? Mini offers <b>Save as a file instead</b> and you send the file yourself.</div></div>` + cap('One direct message with a layout card goes to the person you chose. They see a preview and decide.'));
};
const TEAMS = [['Harbour Lane Studio', 'Workspace · 14 people'], ['Spring menu', 'Project · 5 people']];
R['SHL-18'] = ctx => {
  const i = ctx.index, S = ctx.state, tg = S.target || 'Harbour Lane Studio', mode = S.mode || 'suggested', parts = S.tp || { arr: 1, shell: 1 };
  const bg = o => shell(Object.assign({ band: { title: 'Launch brief', lay: { on: 1 } }, cols: NOTES_COLS(), h: 400, sideO: { on: 'notes' } }, o));
  const opt = (on, t, d, o) => `<button type="button" class="fx-opt${on ? ' on' : ''}" role="radio" aria-checked="${!!on}"${A(o)}><span class="fx-radio"></span><span>${t}<small>${d}</small></span></button>`;
  const D = (b, acts) => dlg('Make this the team layout', b, acts, { w: 420 });
  if (i === 0) return wrap(bg({ ov: picker({ sel: 'split-focus-left', saved: [{ n: 'Writing desk', g: [2, 1], hint: 'Notes + Browser', more: {} }], foot: `<div class="sx-msep"></div><button type="button" class="sx-mi" data-flow-next data-hint>${ic('shield', 13)}<span>Make this the team layout…<small>Shown to admins and project managers</small></span></button>` }) }) + cap('Admins and project managers see one extra item in the picker.'));
  if (i === 1) return wrap(bg({ ov: D('<p>Members of the workspace or project you pick see “Writing desk” in their layout picker. You can only choose places you manage, and the Portal checks that again when you publish.</p>', btn('Cancel') + btn('Choose where…', { next: 1 }, 'primary')) }));
  if (i === 2) { ctx.after(root => on(root, '[data-t]', 'click', (e, b) => { S.target = b.dataset.t; })); return wrap(bg({ ov: D(`<div role="radiogroup" aria-label="Where" style="display:grid;gap:6px">${TEAMS.map(t => opt(t[0] === tg, t[0], t[1], { btn: 1, next: 1, raw: `data-t="${t[0]}"` })).join('')}</div><small style="color:var(--muted)">Places you don’t manage aren’t listed.</small>`) }) + cap('Choose the workspace or project this layout is for.')); }
  if (i === 3) { ctx.after(root => on(root, '[data-m]', 'click', (e, b) => { S.mode = b.dataset.m; })); return wrap(bg({ ov: D(`<b>${E(tg)}</b><div role="radiogroup" aria-label="Mode" style="display:grid;gap:6px">${opt(mode === 'suggested', 'Suggested', 'Anyone with no layout of their own follows it; members can keep theirs', { btn: 1, next: 1, raw: 'data-m="suggested"' })}${opt(mode === 'fixed', 'Fixed', 'Everyone sees it and cannot change what it sets', { btn: 1, next: 1, raw: 'data-m="fixed"' })}</div>`) }) + cap('<strong>Suggested</strong> is a default people can leave. <strong>Fixed</strong> is policy.')); }
  const pl = [['arr', 'Panes'], ['shell', 'Sidebar and top bar'], ['dash', 'Dashboard']];
  if (i === 4) { ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-tp]'); if (!b) return; S.tp = parts; parts[b.dataset.tp] = parts[b.dataset.tp] ? 0 : 1; keepSwap(root, '.tpb', pl.map(([k, t]) => `<button type="button" class="fx-opt${parts[k] ? ' on' : ''}" role="checkbox" aria-checked="${!!parts[k]}" data-tp="${k}"><span class="fx-box">${parts[k] ? '✓' : ''}</span>${t}</button>`).join('')); })); S.tp = parts;
    return wrap(bg({ ov: D(`<b>${E(tg)} · ${mode === 'fixed' ? 'Fixed' : 'Suggested'}</b><div class="tpb" role="group" aria-label="Parts" style="display:grid;gap:5px">${pl.map(([k, t]) => `<button type="button" class="fx-opt${parts[k] ? ' on' : ''}" role="checkbox" aria-checked="${!!parts[k]}" data-tp="${k}"><span class="fx-box">${parts[k] ? '✓' : ''}</span>${t}</button>`).join('')}</div><small style="color:var(--muted)">No data, files or custom widgets are included.</small>`, btn('Back', { back: 1 }) + btn('Publish', { next: 1 }, 'primary')) }) + cap('Pick the parts the team gets, then publish.')); }
  return wrap(`<div class="fx-split"><div class="fx-card" style="display:grid;gap:6px;align-content:start"><b>${ic('check', 13)} Published to ${E(tg)}</b><span style="color:var(--ink-2)">${mode === 'fixed' ? 'Fixed' : 'Suggested'} · ${pl.filter(([k]) => parts[k]).map(p => p[1].toLowerCase()).join(' and ')}</span><span class="pill">The Portal re-checks every layout it serves</span></div><div>${shell({ band: { title: 'Launch brief', right: `<span class="sx-chip">${ic('lock', 11)} Set by ${E(tg)}</span>` + ib('layout', 'Layouts', { on: 1 }), plat: 'mac' }, cols: NOTES_COLS(), h: 260, sideO: { on: 'notes' }, ov: picker({ sel: 'split-focus-left', saved: [{ n: 'Writing desk', g: [2, 1], hint: mode === 'fixed' ? 'Team layout · fixed' : 'Team layout · suggested', on: 1, pin: 1 }] }) })}</div></div>` + cap(mode === 'fixed' ? 'Members get the layout and see <strong>Set by your organisation</strong>; the parts it sets are locked.' : 'Members with no layout of their own follow it; others see it offered.'));
};

R['SHL-19'] = ctx => {
  const i = ctx.index, S = ctx.state;
  const bg = o => shell(Object.assign({ band: { title: 'Launch brief', inb: { btn: 1 } }, cols: NOTES_COLS(), h: 380, sideO: { on: 'notes' } }, o));
  const card = (x) => `<div class="fx-card" style="display:grid;gap:8px"><div style="display:flex;gap:10px;align-items:center">${gl([1, 1, 1])}<span><b>Review bench</b><br><small style="color:var(--muted)">from Tomas Reyes · 3 columns</small></span></div>${x || ''}</div>`;
  if (i === 0) return wrap(bg({ ov: `<div class="sx-pop" style="right:8px;top:36px;width:min(300px,94%)"><div class="sx-mh">Inbox</div><div class="fx-row"><span class="fx-ava" style="background:#b4480a">TR</span><span style="flex:1"><b>Tomas Reyes</b> shared a layout<br><small style="color:var(--muted)">“Review bench”: editor, browser, terminal</small></span></div><div style="display:flex;gap:6px;justify-content:flex-end;padding:4px"><button type="button" class="btn">Not now</button><button type="button" class="btn primary" data-flow-next data-hint>Preview</button></div></div>` }) + cap('A layout arrives as one message from a teammate. Nothing changes on your screen until you apply it.'));
  const parts = `<div style="display:grid;gap:4px">${[['Panes', 'Editor, Browser and Terminal, equal widths'], ['Sidebar and top bar', 'Hides the widgets row'], ['Dashboard', 'Not included']].map(([t, d], k) => `<div class="fx-row" style="padding:3px 0">${k < 2 ? `<span style="color:var(--ground-ink)">${ic('check', 13)}</span>` : `<span style="color:var(--muted)">${ic('x', 13)}</span>`}<span><b>${t}</b><br><small style="color:var(--muted)">${d}</small></span></div>`).join('')}</div>`;
  if (i === 1) return wrap(bg({ ov: dlg('Review bench', card(parts + '<small style="color:var(--ground-ink)">' + ic('check', 11) + ' Terminal is installed</small>'), btn('Close') + btn('Apply…', { next: 1 }, 'primary'), { w: 420 }) }) + cap('Preview shows exactly which <strong>parts</strong> it sets.'));
  if (i === 2) return wrap(bg({ ov: dlg('Apply “Review bench”?', '<p>Your current arrangement is kept in history, so you can undo.</p><div class="fx-card" style="background:var(--surface-2);box-shadow:none"><b>What it never carries</b><ul style="margin:4px 0 0;padding-left:18px;color:var(--ink-2)"><li>Your files, notes or tabs</li><li>Custom widgets or their data</li><li>Anyone’s settings or accounts</li></ul></div>', btn('Cancel') + btn('Apply', { next: 1 }, 'primary'), { w: 420 }) }));
  const after = shell({ band: { title: 'Launch brief', hide: ['widgets'] }, cols: [{ k: 'editor', w: 1, f: 1 }, { k: 'browser', w: 1 }, { k: 'term', w: 1 }], h: 380, sideO: { on: 'editor' }, toast: toast('Applied Tomas’s “Review bench”', 'Undo', { btn: 1, raw: 'data-undo="1"' }) });
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-undo]')) keepSwap(root, '.sh', bg({ band: { title: 'Launch brief' }, toast: toast('Back to your arrangement') })); }));
  return wrap(`<div class="sh">${after}</div>` + cap('Applied. <strong>Undo</strong> returns your previous arrangement; try it.'));
};

const EDIT_BAR = (S, o = {}) => `<div class="sx-pop" style="left:50%;transform:translateX(-50%);top:40px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;width:max-content;max-width:96%"><span class="sx-chip">${ic('edit', 11)} Editing layout</span>${seg('Scope', [['all', 'Entire Mini'], ['pane', 'Pane'], ['area', 'Area']], 'all')}${o.look ? seg('Look', [['orig', 'Original'], ['ghost', 'Ghost'], ['skel', 'Skeleton']], S.look || 'orig') : ''}<button type="button" class="btn" style="min-height:24px">Cancel</button>${o.save ? btn('Save', { next: 1 }, 'primary') : ''}</div>`;
const editWin = (S, o = {}) => { const hit = o.hit ? `<button type="button" aria-label="Select the sidebar region" data-flow-next data-hint style="position:absolute;inset:0;opacity:0;cursor:pointer;border:0"></button>` : ''; return shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: o.h || 340, cls: (o.reg ? 'reg ' : '') + (o.sel ? 'sel ' : '') + (S.look === 'ghost' ? 'ghost ' : S.look === 'skel' ? 'skel' : ''), sideO: { on: 'notes', extra: hit + (o.badge ? `<span class="fx-pill" style="top:auto;bottom:34px;left:50%">${S.sbw || 146} × 292 px</span>` : '') }, ov: o.ov || '' }); };
R['SHL-20'] = ctx => {
  const i = ctx.index, S = ctx.state, look = r => ctx.after(root => { setSeg(root, 'Look', 0, v => { S.look = v; const x = root.querySelector('.sx'); x.classList.toggle('ghost', v === 'ghost'); x.classList.toggle('skel', v === 'skel'); }); });
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' }, ov: palette('edit layout', [{ t: 'Edit layout', s: 'Customise the sidebar, top band and panes', i: 'edit', on: 1, next: 1, hint: 1, k: '⌘⇧E' }]) }));
  if (i === 1) return wrap(editWin(S, { ov: EDIT_BAR(S) }) + cap('A scope bar asks what to edit: <strong>Entire Mini</strong> (default), one <strong>Pane</strong>, or a dragged <strong>Area</strong>. Cancel and Save sit outside any region, so they can never be hidden.') + nx('Show the regions'));
  if (i === 2) { look(); return wrap(editWin(S, { reg: 1, hit: 1, ov: EDIT_BAR(S, { look: 1 }) }) + cap('Regions are outlined with their ids. Try the <strong>Ghost</strong> and <strong>Skeleton</strong> looks (the layout never moves), then click the sidebar region.')); }
  if (i === 3) return wrap(editWin(S, { reg: 1, sel: 1, badge: 1, ov: EDIT_BAR(S, { look: 1 }) }) + cap('The selected region shows its size and drag handles. Everything outside it stays dimmed and inert.') + nx('Open the inspector'));
  const insp = `<div class="sx-pop" style="right:8px;top:80px;width:200px;display:grid;gap:6px;padding:10px"><b>shell.sidebar</b>${[['Width', 'sbw', 146], ['Padding', 'pad', 8], ['Gap', 'gap', 1], ['Radius', 'rad', 6]].map(([l, k, d]) => `<label class="fx-lb" style="grid-template-columns:1fr 64px;align-items:center">${l} (px)<input class="fx-in" type="number" data-f="${k}" value="${k === 'sbw' ? (S.sbw || d) : d}" aria-label="${l}"></label>`).join('')}<div style="display:flex;gap:6px"><button type="button" class="btn" style="flex:1">Move up</button><button type="button" class="btn" style="flex:1">Hide</button></div></div>`;
  if (i === 4) { ctx.after(root => on(root, '[data-f="sbw"]', 'input', (e, n) => { S.sbw = Math.max(110, Math.min(240, +n.value || 146)); root.querySelector('.sx-side').style.width = S.sbw + 'px'; })); return wrap(editWin(S, { reg: 1, sel: 1, ov: EDIT_BAR(S, { look: 1, save: 1 }) + insp }) + cap('The inspector holds the numbers: padding, gap, radius, width, hide and move. Change the width and watch the sidebar.')); }
  if (i === 5) return wrap(editWin(S, { reg: 0, ov: dlg('Save layout', `<p>You changed 1 region: sidebar width ${S.sbw || 146} px.</p><div role="radiogroup" aria-label="Scope" style="display:grid;gap:5px">${[['This app', 'Only Notes’ own regions'], ['This workspace', 'Harbour Lane on this device'], ['The organisation', 'Needs an admin']].map((t, k) => `<div class="fx-opt${k === 1 ? ' on' : ''}" role="radio" aria-checked="${k === 1}"><span class="fx-radio"></span><span>${t[0]}<small>${t[1]}</small></span></div>`).join('')}</div>`, btn('Revert to original') + btn('Save', { next: 1 }, 'primary'), { w: 400 }) }) + cap('Saving asks <strong>how far this reaches</strong>. “Revert to original” is always one click away.'));
  return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' }, toast: toast('Saved to My layout · Harbour Lane', 'Revert', { btn: 1 }) }).replace('class="sx-side"', `class="sx-side" style="width:${S.sbw || 146}px"`) + cap('Done. Edit mode is off and the sidebar keeps its new width; Revert and the palette both return to the original.'));
};

R['SHL-21'] = ctx => {
  const i = ctx.index, S = ctx.state, sc = S.scope || 'ws';
  const SC = [['app', 'This app', 'Only Notes’ own regions', 'only you'], ['ws', 'This workspace', 'Harbour Lane, on this device', 'you, on this device'], ['org', 'The organisation', 'Harbour Lane Studio · needs an admin', 'all 14 people, through the Portal']];
  const bg = o => shell(Object.assign({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 380, sideO: { on: 'notes' } }, o));
  const list = pick => `<div role="radiogroup" aria-label="Scope" style="display:grid;gap:5px">${SC.map(t => `<${pick ? 'button type="button"' : 'div'} class="fx-opt${t[0] === sc ? ' on' : ''}" role="radio" aria-checked="${t[0] === sc}" data-s="${t[0]}"${pick ? ' data-flow-next' : ''}><span class="fx-radio"></span><span>${t[1]}<small>${t[2]}</small></span></${pick ? 'button' : 'div'}>`).join('')}</div>`;
  if (i === 0) return wrap(bg({ ov: dlg('Save layout', '<p>2 changes: sidebar width 146 → 180 px, Notes composer padding 12 → 20 px.</p>', btn('Revert to original') + btn('Save…', { next: 1 }, 'primary'), { w: 400 }) }) + cap('Saving from the layout editor first asks where the change applies.'));
  if (i === 1) { ctx.after(root => on(root, '[data-s]', 'click', (e, b) => { S.scope = b.dataset.s; })); return wrap(bg({ ov: dlg('Where should this apply?', list(1), btn('Cancel'), { w: 400 }) }) + cap('Three reaches: one app, one workspace, or the whole organisation (admins only).')); }
  const reach = { app: 'Notes only', ws: 'Whole window · Harbour Lane', org: 'Every window of 14 people' }[sc];
  if (i === 2) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, cls: sc === 'app' ? '' : 'reg', sideO: { on: 'notes' }, ov: `<div class="sx-pop" style="right:8px;top:44px;width:230px;display:grid;gap:6px;padding:10px"><span class="pill accent">${ic('eye', 11)} Scope: ${SC.find(t => t[0] === sc)[1]}</span><b>${reach}</b><span style="color:var(--ink-2)">Seen by ${SC.find(t => t[0] === sc)[3]}.</span><ul style="margin:0;padding-left:16px;color:var(--ink-2)"><li>Sidebar width 146 → 180 px</li><li>Notes composer padding 12 → 20 px</li></ul>${sc === 'org' ? '<span class="pill">Admin approval recorded in the audit log</span>' : ''}</div>` }).replace('data-k="notes">', `data-k="notes" style="${sc === 'app' ? 'outline:2px solid var(--wild);outline-offset:-3px' : ''}">`) + cap('The overlay <strong>lights up what will change</strong> and says who will see it, before anything is saved.') + nx('Confirm'));
  return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' }, toast: toast(`Saved for ${SC.find(t => t[0] === sc)[1].toLowerCase()}`, 'Undo', { btn: 1, hz: '1 hour' }) }) + cap('Confirmed. Org-wide saves go through the Portal and show in everyone’s layout as a team layout.'));
};

const HIST = ['Resize to 67 / 33', 'Swap Notes with Browser', 'Dock Terminal', 'Open Agent beside'];
R['SHL-22'] = ctx => {
  const i = ctx.index, S = ctx.state, which = S.which || 'undo';
  const mk = (cols, dock, o) => shell(Object.assign({ band: { title: 'Launch brief' }, cols, dock, span: 'all', h: 350, sideO: { on: 'notes' } }, o));
  const cur = [{ k: 'notes', w: 2, f: 1 }, { k: 'browser', w: 1 }];
  if (i === 0) { ctx.after(root => on(root, '[data-w]', 'click', (e, b) => { S.which = b.dataset.w; })); return wrap(mk(cur, { k: 'term', h: '30%' }, { ov: palette('layout', [{ t: 'Undo layout change', s: 'Back out “Dock Terminal”', i: 'undo', on: 1, btn: 1, next: 1, raw: 'data-w="undo"', k: '⌘Z' }, { t: 'Restore default layout', s: 'Single stage, sidebar shown', i: 'reload', btn: 1, next: 1, raw: 'data-w="reset"' }]) }) + cap('Two commands: step back through history, or go straight back to the default.')); }
  const stack = `<div class="sx-pop" style="right:8px;top:44px;width:250px"><div class="sx-mh">Layout history · last 4 changes</div>${HIST.map((h, k) => `<div class="sx-mi${k === 0 && which === 'undo' ? ' on' : ''}">${ic(k === 0 ? 'undo' : 'clock', 12)}<span>${h}</span><kbd>${k === 0 ? 'next undo' : (k + 1) * 3 + ' min'}</kbd></div>`).join('')}<div class="sx-msep"></div><div class="sx-mi ${which === 'reset' ? 'on' : 'dim'}">${ic('reload', 12)}<span>Restore default layout</span></div></div>`;
  if (i === 1) return wrap(mk(cur, { k: 'term', h: '30%' }, { ov: stack }) + cap(which === 'undo' ? '<strong>Undo layout change</strong> pops the newest entry; repeat to walk back. Only arrangement is recorded, never content.' : '<strong>Restore default layout</strong> ignores history and resets the arrangement; history keeps the old one so it can be undone.') + nx('Confirm'));
  if (i === 2) return wrap(mk(cur, { k: 'term', h: '30%' }, { ov: dlg(which === 'undo' ? 'Undo “Dock Terminal”?' : 'Restore the default layout?', which === 'undo' ? '<p>Terminal returns to the right column. Nothing is closed.</p>' : '<p>The arrangement goes back to a single stage with the sidebar shown. Views you close stay in Recents.</p>', btn('Cancel') + btn(which === 'undo' ? 'Undo' : 'Restore', { next: 1 }, 'primary'), { w: 390 }) }));
  return wrap((which === 'undo' ? mk([{ k: 'notes', w: 2, f: 1 }, { k: 'browser', w: 1 }, { k: 'term', w: 1 }], null, { toast: toast('Undid “Dock Terminal”', 'Redo', { btn: 1 }) }) : shell({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', f: 1 }], h: 350, sideO: { on: 'notes' }, toast: toast('Default layout restored', 'Undo', { btn: 1 }) })) + cap('The layout resets. <strong>Undo</strong> or <strong>Redo</strong> sit in the toast for a few seconds and stay in the palette.'));
};
const MODES = { browser: ['Browser mode', 'globe'], agent: ['Agent mode', 'spark'], editor: ['Editor mode', 'code'], term: ['Terminal mode', 'term'] };
const pillExit = (label, o) => `<div class="sx-pop" style="left:50%;top:6px;transform:translateX(-50%);min-width:0;padding:3px"><button type="button" class="btn"${A(Object.assign({ btn: 1 }, o))} style="min-height:26px">${ic('sidebar', 12)} ${E(label)}</button></div>`;
const skinWin = (m, o = {}) => shell({ band: { chrome: m === 'browser', title: MODES[m][0], hide: ['ws', 'widgets', 'layout', 'actions', 'inbox'] }, cols: [{ k: m, f: 1, acts: false }], side: false, h: 320,
  stripRaw: m === 'browser' ? `<div class="sx-strip" style="background:var(--surface-2)"><span class="fx-tab" style="cursor:default">${ic('globe', 11)} Tideline roasters</span><span class="fx-tab" style="cursor:default;opacity:.7">Brewing guide</span><span class="sp"></span></div>` : '', ov: o.pill || '', toast: o.toast || '' });
R['SHL-23'] = ctx => {
  const i = ctx.index, S = ctx.state, m = S.mode || 'browser', bg = o => shell(Object.assign({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 320, sideO: { on: 'notes' } }, o));
  if (i === 0) return wrap(bg({ ov: palette('', [{ t: 'Switch to Browser mode', i: 'globe', s: 'Mode' }, { t: 'Fill window (Full skin)', i: 'max', s: 'Layout' }, { t: 'Focus mode: on', i: 'eye', s: 'Layout' }]) }) + cap('Modes turn Mini into one app that fills the whole window.') + nx('Type “mode”'));
  if (i === 1) { ctx.after(root => on(root, '[data-m]', 'click', (e, b) => { S.mode = b.dataset.m; })); return wrap(bg({ ov: palette('mode', Object.entries(MODES).map(([k, v], n) => ({ t: 'Switch to ' + v[0], i: v[1], s: 'Mode', btn: 1, next: 1, raw: `data-m="${k}"`, on: n === 0, hint: n === 0 }))) }) + cap('Browser, Agent, Editor or Terminal. Pick one.')); }
  if (i === 2) return wrap(skinWin(m) + cap(`<strong>${MODES[m][0]}</strong>: ${m === 'browser' ? 'tabs and address bar take the band' : 'the app is the whole window'}. The sidebar, panes and dock are gone, not lost; they wait behind the mode.`) + nx('Hover the top edge'));
  if (i === 3) return wrap(skinWin(m, { pill: pillExit('Exit ' + MODES[m][0], { next: 1, hint: 1 }) }) + cap('Moving the pointer to the top edge (or focusing the drag strip) drops an <strong>exit pill</strong>. The window still drags from that edge and the traffic lights keep their room.'));
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-x]')) keepSwap(root, '.sh', bg({ toast: toast('Back to your workspace') })); }));
  return wrap(`<div class="sh">${skinWin(m, { pill: pillExit('Exit ' + MODES[m][0], { raw: 'data-x="1"' }) })}</div>` + cap('Press the pill: your arrangement returns exactly as it was.'));
};

const stripBox = (o = {}) => `<div class="sx" style="--h:${o.h || 320}px;width:300px;max-width:100%;margin:0 auto">${band({ hide: ['widgets', 'island', 'layout', 'inbox', 'actions'] })}<div class="sx-body">${side({ full: 1, on: o.on || '', pins: o.pins, act: o.act, extra: `<div style="margin-top:auto;padding:6px"><span class="btn" aria-hidden="true" style="width:100%">Show full workspace</span></div>` })}</div></div>`;
R['SHL-24'] = ctx => {
  const i = ctx.index, S = ctx.state, full = (o) => shell(Object.assign({ band: { title: 'Launch brief' }, cols: THREE('n'), h: 320, sideO: { on: 'notes' } }, o));
  const animated = (from, to, inner, done) => { ctx.after(root => { const w = root.querySelector('[data-sh]'); requestAnimationFrame(() => requestAnimationFrame(() => { w.style.width = to; })); if (done) setTimeout(() => { if (root.isConnected) w.innerHTML = done; }, window.hub && window.hub.reduced ? 0 : 700); }); return `<div class="fx-stage" style="--h:320px"><div class="fx-w" data-sh style="left:0;top:0;height:100%;width:${from};transition:width .6s cubic-bezier(.3,.7,.2,1)">${inner}</div></div>`; };
  if (i === 0) return wrap(full({ ov: palette('sidebar only', [{ t: 'Sidebar only', s: 'Shrink the window to a launcher strip', i: 'sidebar', on: 1, next: 1, hint: 1, k: '↩' }]) }));
  if (i === 1) return wrap(animated('100%', '300px', full(), stripBox()) + cap('The window <strong>shrinks to a 300 px strip</strong> at its left edge; panes are remembered, not closed.') + nx('Continue'));
  if (i === 2) return wrap(stripBox() + legend(['Lights and workspace only: nothing else competes', 'Favourites, pinned layouts and every app are one click', '“Show full workspace” returns the whole arrangement']) + nx('Click an app'));
  if (i === 3) return wrap(stripBox({ act: { notes: { btn: 1, next: 1, hint: 1 } } }) + cap('Click an app. It opens beside the strip as a stage.'));
  if (i === 4) return wrap(animated('300px', '100%', shell({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', f: 1 }], h: 320, sideO: { on: 'notes' } }), '') + cap('The <strong>stage attaches</strong> and the window grows to the right of the strip, keeping the strip where it was.') + nx('Show full workspace'));
  return wrap(full({ toast: toast('Full workspace restored') }) + cap('<strong>Show full workspace</strong> brings back the saved arrangement: three columns here.'));
};

R['SHL-25'] = ctx => {
  const i = ctx.index, S = ctx.state, on_ = !!S.strip;
  if (i === 0) { ctx.after(root => on(root, '[role=switch]', 'click', (e, b) => { S.strip = !S.strip; b.setAttribute('aria-checked', String(!!S.strip)); b.querySelector('.fx-sw').setAttribute('aria-checked', String(!!S.strip)); })); S.strip = S.strip != null ? S.strip : 1;
    return wrap(shell({ band: { title: 'Settings' }, cols: [{ k: 'notes', t: 'Settings › Window', f: 1, acts: false, body: `<div style="display:grid;gap:8px"><div class="fx-card" style="display:grid;gap:4px"><b>Window</b><button type="button" class="fx-opt" role="switch" aria-checked="true"><span class="fx-sw" aria-checked="true" aria-hidden="true" style="pointer-events:none"></span><span>Start in the launcher strip<small>Open Mini as a 300 px strip with no panes. Setting: <code>shell.startInStrip</code></small></span></button><div class="fx-opt"><span class="fx-sw" aria-hidden="true" style="pointer-events:none"></span><span>Show the restored-session strip<small>After relaunch, say what came back</small></span></div></div></div>` }], h: 300, sideO: { on: '' } }) + cap('Turn on <strong>Start in the launcher strip</strong> in Settings › Window.') + nx('Quit and relaunch'));
  }
  if (i === 1) return wrap(desk(`<div style="display:grid;place-items:center;height:100%;text-align:center;gap:6px;align-content:center"><b>Launching Mini</b><span style="color:var(--ink-2)">No panes to restore: starting as a strip</span><div class="fx-prog" style="width:160px"><i style="width:70%"></i></div></div>`, { h: 150, run: 1 }).replace('<span class="mini run">', '<span class="mini run fx-bounce">') + cap('Mini launches with <strong>no panes</strong>, so it never opens a big empty window.') + nx('Mini opens'));
  return wrap(desk(`<div class="fx-w" style="left:0;top:0;height:100%;width:min(300px,100%)">${stripBox({ h: 300 })}</div>`, { h: 310 }) + cap('Mini opens as the <strong>launcher strip</strong>, at the position and screen it last had. Pick an app to attach a stage.'));
};

R['SHL-26'] = ctx => {
  const i = ctx.index, S = ctx.state, bg = o => shell(Object.assign({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 320, sideO: { on: 'notes' } }, o));
  const fullWin = pill => `<div class="sx" style="--h:320px"><span class="sx-lights" style="position:absolute;left:12px;top:11px;z-index:5" aria-hidden="true"><i></i><i></i><i></i></span><div class="sx-body"><div class="sx-main"><div class="sx-panes" style="--cols:1fr">${pane({ k: 'notes', f: 1, t: 'Launch brief', acts: false, cls: 'fs' })}</div></div></div>${pill || ''}</div>`;
  if (i === 0) return wrap(bg({ ov: palette('fill window', [{ t: 'Fill window (Full skin)', s: 'Give the focused pane the whole window', i: 'max', on: 1, next: 1, hint: 1, k: '↩' }]) }));
  if (i === 1) { ctx.after(root => requestAnimationFrame(() => requestAnimationFrame(() => { const l = root.querySelector('.fx-lit'); if (l) { l.style.left = l.style.top = l.style.bottom = l.style.right = '0'; } const s = root.querySelector('.sx-side'); if (s) s.style.opacity = '0'; }))); return wrap(bg({ inpanes: '<div class="fx-lit" style="left:0;top:0;bottom:0;right:34%;transition:all .5s cubic-bezier(.3,.7,.2,1);opacity:.55"></div>' }) + cap('Notes grows over its neighbours and the chrome fades.') + nx('Full window')); }
  if (i === 2) return wrap(fullWin() + cap('<strong>Full skin</strong>: the pane is the window. No band, no sidebar; the traffic lights stay, floating over the pane header.') + nx('Find the way out'));
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-x]')) keepSwap(root, '.sh', bg({ toast: toast('Back to your arrangement') })); }));
  return wrap(`<div class="sh">${fullWin(pillExit('Exit full window', { raw: 'data-x="1"' }))}</div>` + cap('Hover or focus the top edge and the pill drops in. <strong>Exit full window</strong> restores every pane where it was.'));
};

const focusWin = (cls, o = {}) => shell(Object.assign({ band: { title: 'Launch brief', island: `${ic('clock', 11)} Focus · ${o.t || '00:12'}`, islq: 1, keep: 1 }, cols: [{ k: 'notes', w: 2, f: 1 }, { k: 'browser', w: 1 }], h: 330, sideO: { on: 'notes' }, cls }, o));
R['SHL-27'] = ctx => {
  const i = ctx.index, S = ctx.state;
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 320, sideO: { on: 'notes' }, ov: palette('focus', [{ t: 'Focus mode: on', s: 'Hide the sidebar and band', i: 'eye', on: 1, next: 1, hint: 1, k: '⌘⇧\\' }]) }));
  if (i === 1) { ctx.after(root => setTimeout(() => { const x = root.querySelector('.sx'); if (x && root.isConnected) x.classList.add('focus'); }, window.hub && window.hub.reduced ? 0 : 500)); return wrap(focusWin('', { t: '00:00' }) + `<p class="fx-cap" role="status" style="background:var(--surface-2);padding:6px 10px;border-radius:8px"><strong>Announced:</strong> “Focus mode on. Sidebar hidden. Press Command Option Backslash to peek at it.”</p>` + nx('Look at it'));
  }
  if (i === 2) return wrap(focusWin('focus') + legend(['The pane you are in stays fully lit; the band, sidebar and other panes fade', 'A quiet timer is the only thing left in the band: no sound, no ring, no nag', 'One dial: the same switch closes your shutter to teammates, so a message to you says you are heads-down (Shutter, apps.html#shutter)', 'Click another pane and the light moves with you']) + nx('Peek at the sidebar'));
  if (i === 3) return wrap(focusWin('focus', { sheet: { btn: 1 } }) + cap('<span class="kbd">⌘</span><span class="kbd">⌥</span><span class="kbd">\\</span> or the left edge <strong>peeks</strong> at the sidebar as a sheet. Focus moves into it; <span class="kbd">Esc</span> puts it back where you were.') + nx('Turn focus mode off'));
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-off]')) keepSwap(root, '.sh', shell({ band: { title: 'Launch brief' }, cols: NOTES_COLS(), h: 330, sideO: { on: 'notes' }, toast: toast('Focus mode off. You focused for 42 min in Launch brief.') })); }));
  return wrap(`<div class="sh">${focusWin('focus', { t: '42:10', ov: palette('focus', [{ t: 'Focus mode: off', s: 'Show the sidebar and band again', i: 'eye', on: 1, btn: 1, raw: 'data-off="1"', hint: 1, k: '⌘⇧\\' }]) })}</div>` + cap('Choose <strong>Focus mode: off</strong>. Chrome returns and a one-line recap replaces any report.'));
};

R['SHL-28'] = ctx => {
  const i = ctx.index, S = ctx.state, cols = f => [{ k: 'browser', w: 1 }, { k: 'editor', w: 1, f: f === 'e' }, { k: 'agent', w: 1 }];
  const strip = `<span>${ic('check', 12)}</span><b>Restored 3 panes: Browser, Editor, Agent</b><span class="sp"></span><button type="button" class="sx-ib" style="width:22px;height:22px" aria-label="Dismiss"${S.dis || ''}>${ic('x', 12)}</button>`;
  if (i === 0) return wrap(desk(`<div style="display:grid;place-items:center;height:100%;text-align:center;gap:6px;align-content:center"><b>Restoring your windows…</b><div class="fx-prog" style="width:180px"><i style="width:45%"></i></div></div>`, { h: 150 }).replace('<span class="mini run">', '<span class="mini run fx-bounce">') + cap('You relaunch Mini after quitting with three panes open.') + nx('Mini opens'));
  if (i === 1) return wrap(shell({ band: { title: 'Launch brief' }, cols: cols(), strip, h: 330, sideO: { on: 'editor' } }) + cap('A strip under the band says <strong>what came back</strong>.') + nx('How long does it stay?'));
  if (i === 2) { ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('.sx-strip button') || e.target.closest('.sx-pane')) { const st = root.querySelector('.sx-strip'); if (st) st.remove(); const c = root.querySelector('.fx-cap'); if (c) c.innerHTML = '<strong>Dismissed.</strong> Panes moved up by the strip’s height; nothing else changed.'; } })); return wrap(shell({ band: { title: 'Launch brief' }, cols: cols(), strip, h: 330, sideO: { on: 'editor' } }) + cap('<strong>No timer</strong> (it would fail WCAG 2.2.1). It goes when you press ✕ or first act in a pane. Click either to see it go.') + nx('Where does focus go?')); }
  return wrap(shell({ band: { title: 'Launch brief' }, cols: cols('e'), h: 330, sideO: { on: 'editor' } }) + `<p class="fx-cap" role="status" style="background:var(--surface-2);padding:6px 10px;border-radius:8px"><strong>Announced:</strong> “Restored 3 panes. Editor is focused.”</p>` + cap('Focus lands on the <strong>active pane</strong> and a screen reader hears one summary, once.'));
};

const GLANCE = [['clock', 'Calendar', 'Next in 12 min', '<i class="fx-redact"></i>'], ['inbox', 'Inbox', '3 unread', '<i class="fx-redact"></i>'], ['spark', 'Agent', 'Working · 2 waiting', '<i class="fx-redact" style="width:8em"></i>']];
const lockScreen = (kind, S) => `<div class="fx-lock"><div class="sx-dlg" style="width:min(430px,100%);gap:12px;justify-items:center;text-align:center">${ic('lock', 26)}<b style="font-size:15px">Mini is locked</b><span style="font-size:26px;font-weight:300;letter-spacing:-.02em">9:41</span>${kind === 'glance' ? `<div style="display:grid;gap:6px;width:100%">${GLANCE.map(g => `<div class="fx-card" style="display:flex;gap:9px;align-items:center;text-align:left">${ic(g[0], 14)}<span style="flex:1"><b>${g[1]}</b><br><small style="color:var(--muted)">${g[2]}</small></span>${g[3]}</div>`).join('')}</div><small style="color:var(--muted)">Only counts and states show here. Titles, names and previews stay behind the lock.</small>${btn('Enter passphrase', { next: 1 }, 'primary')}` : `<label class="fx-lb" style="width:100%;text-align:left">${S.rec ? 'Recovery key' : 'Passphrase'}<input class="fx-in" type="password" aria-label="${S.rec ? 'Recovery key' : 'Passphrase'}" value="${S.rec ? '' : '••••••••••'}" placeholder="${S.rec ? 'XXXX-XXXX-XXXX-XXXX' : ''}" style="${S.err ? 'border-color:var(--wild)' : ''}"></label>${S.err ? '<div role="alert" style="color:var(--wild);font-weight:600">That passphrase didn’t match. 4 tries left.</div>' : ''}<div class="sx-acts" style="width:100%;justify-content:space-between"><span style="display:flex;gap:6px"><button type="button" class="btn ghost" data-l="rec">${S.rec ? 'Use passphrase' : 'Use recovery key'}</button><button type="button" class="btn ghost" data-l="err">Try a wrong one</button></span>${btn('Unlock', { next: 1 }, 'primary')}</div>`}</div></div>`;
R['SHL-29'] = ctx => {
  const i = ctx.index, S = ctx.state, base = o => shell(Object.assign({ band: { title: 'Launch brief' }, cols: [{ k: 'notes', w: 2, f: 1 }, { k: 'browser', w: 1 }], h: 350, sideO: { on: 'notes' } }, o));
  if (i === 0) return wrap(base({ ov: palette('lock', [{ t: 'Lock Mini', s: 'Cover Mini until you unlock it', i: 'lock', on: 1, next: 1, hint: 1, k: '⌃⌘L' }]) }) + cap('Lock it yourself, or let it lock when you’re away.'));
  if (i === 1) { ctx.after(root => setSeg(root, 'Locks', 0, v => keepSwap(root, '.sh', base(v === 'auto' ? { toast: toast('Locking in 10 s: no activity for 10 min', 'Stay unlocked', { btn: 1 }) } : { toast: toast('Locking Mini…') })))); return wrap(`${seg('Locks', [['now', 'Lock now'], ['auto', 'Auto-lock']], 'now')}<div class="sh">${base({ toast: toast('Locking Mini…') })}</div>` + cap('Auto-lock warns for ten seconds first, with a way to stay unlocked. Presenting or a running agent task never keeps it from locking.') + nx('It locks')); }
  if (i === 2) return wrap(`<div style="position:relative">${base({ cls: '' })}${lockScreen('glance', S).replace('fx-lock', 'fx-lock" style="border-radius:12px')}</div>` + cap('The shell underneath is blurred and <strong>inert</strong>: no keys or clicks reach it, and native pages are taken off the screen. What shows is what is safe over someone’s shoulder.'));
  if (i === 3) { ctx.after(root => root.addEventListener('click', e => { const b = e.target.closest('[data-l]'); if (!b) return; if (b.dataset.l === 'rec') S.rec = !S.rec; else S.err = !S.err; keepSwap(root, '.lk', lockScreen('pass', S)); })); return wrap(`<div class="lk" style="position:relative;height:350px;border-radius:12px;overflow:hidden">${lockScreen('pass', S)}</div>` + cap('Passphrase, or the recovery key if it’s forgotten. A wrong try shakes the field and says how many are left; try it.')); }
  return wrap(base({ toast: toast('Unlocked · welcome back') }) + cap('The shell returns <strong>exactly where it was</strong>: same panes, same focus, same scroll, unsent drafts intact.'));
};
const flipSwap = p => { const ps = [...p.querySelectorAll('.sx-pane')], before = ps.map(n => n.getBoundingClientRect().left); p.insertBefore(ps[1], ps[0]); ps.forEach((n, k) => { const dx = before[k] - n.getBoundingClientRect().left; n.style.transition = 'none'; n.style.transform = `translateX(${dx}px)`; requestAnimationFrame(() => requestAnimationFrame(() => { n.style.transition = 'transform .3s cubic-bezier(.3,.7,.2,1)'; n.style.transform = ''; })); }); };
R['SHL-30'] = ctx => {
  const i = ctx.index, S = ctx.state, pk = S.pane || 'notes';
  const tabs = k => `<div class="sx-strip" style="background:var(--surface-2)">${seg('Pane', [['notes', 'Notes'], ['browser', 'Browser'], ['agent', 'Agent']], k)}</div>`;
  const narrow = o => shell(Object.assign({ band: { title: 'Launch brief', hide: ['widgets', 'island', 'ws', 'actions'], sidebtn: { btn: 1 } }, cols: [{ k: S.pane || 'notes', f: 1, acts: false }], side: false, stripRaw: tabs(S.pane || 'notes'), h: 320 }, o));
  const wire = (root, f) => setSeg(root, 'Pane', 0, v => { S.pane = v; keepSwap(root, '.sh', f()); wire(root, f); });
  if (i === 0) { ctx.after(root => { const rng = root.querySelector('input'), lab = root.querySelector('.bl'); const draw = () => { const w = +rng.value; lab.textContent = w + ' px'; keepSwap(root, '.sh', w >= 800 ? shell({ band: { title: 'Launch brief' }, cols: THREE('n'), h: 320, sideO: { on: 'notes' } }) : narrow({ band: { title: 'Launch brief', hide: ['widgets', 'island', 'ws', 'actions'], sidebtn: {} } })); }; rng.addEventListener('input', draw); draw(); });
    return wrap(`<label class="fx-lb">Window width <span class="bl pill"></span><input type="range" min="520" max="1100" step="10" value="1000" aria-label="Window width"></label><div class="sh"></div>` + cap('Drag the width under <strong>800 px</strong> and the layout changes shape. (The preview is scaled; the 800 px rule is real.)') + nx('Look at the narrow layout')); }
  if (i === 1) { const f = () => narrow({ band: { title: 'Launch brief', hide: ['widgets', 'island', 'ws', 'actions'], sidebtn: { btn: 1, next: 1, hint: 1 } } }); ctx.after(root => wire(root, f)); return wrap(`<div class="sh">${f()}</div>` + cap('The sidebar is now a <strong>sheet</strong> and the three columns collapse to <strong>one</strong>, with a switcher for the others. Press the sidebar button.')); }
  return wrap(narrow({ band: { title: 'Launch brief', hide: ['widgets', 'island', 'ws', 'actions'], sidebtn: { on: 1 } }, sheet: { btn: 1 }, inpanes: '', ov: `<div class="sx-ov scrim" style="z-index:5"></div><span class="fx-pill" style="z-index:8;left:70%;top:60px">swipe from the left edge →</span>` }) + cap('The sheet slides over the pane with a scrim. Open it with a <strong>swipe from the left edge</strong> or the sidebar button; pick an app or press Esc to close.'));
};

// ---- SHL-31: overlays over a native web page (real scroll, a real snapshot, a toggle that shows what happens without occlusion)
const o31Rows = ['Ethiopia Guji · washed', 'Colombia Huila · honey', 'Kenya Nyeri · washed', 'Guatemala Antigua · natural', 'Brazil Cerrado · pulped natural'];
const o31Inner = (S, live) => `<div data-inner style="display:flex;flex-direction:column;gap:6px"><div class="sx-hero"></div><b style="font-size:12px">Tideline Coffee: single-origin roasters</b>${bars(92, 78, 86, 54)}<div class="fx-card" style="display:flex;gap:8px;align-items:center">${ic('play', 12)}<span style="white-space:nowrap">Brewing guide · playing 0:12</span>${bar(30, 'a')}</div>${live ? `<input class="fx-in o31-q" aria-label="Search roasters" placeholder="Search roasters" value="${E(S.q31 || '')}">` : `<div class="fx-in" style="display:flex;align-items:center;${S.q31 ? '' : 'color:var(--muted)'}">${E(S.q31 || 'Search roasters')}</div>`}${o31Rows.map(r => `<div class="fx-card">${E(r)}${bars(60)}</div>`).join('')}${bars(88, 70)}</div>`;
const o31Nv = (S, mode, top) => `<div class="o31-nv${mode === 'snap' ? ' snap' : ''}"${top ? ' style="z-index:50"' : ''}>${mode === 'snap' ? `<div class="o31-page" aria-hidden="true"><div style="transform:translateY(-${S.scroll}px)">${o31Inner(S, 0)}</div></div>` : `<div class="o31-page" data-pg tabindex="0" role="region" aria-label="Native web page, scrollable">${o31Inner(S, 1)}</div>`}</div>`;
const o31Over = S => S.ovs.map(k => k === 'palette' ? palette('open tab', [{ t: 'Open tab: Brewing guide', i: 'globe', on: 1, btn: 1, raw: 'data-o31="close"' }, { t: 'Open tab: Tideline roasters', i: 'globe', btn: 1, raw: 'data-o31="close"' }])
  : k === 'menu' ? menu([{ t: 'Reload page', i: 'reload', k: '⌘R', btn: 1, raw: 'data-o31="close"' }, { t: 'Copy link', i: 'link', btn: 1, raw: 'data-o31="close"' }, '-', { t: 'Close tab', i: 'x', btn: 1, raw: 'data-o31="close"' }], { r: '10px', y: '6px', w: 190 })
  : dlg('Close this tab?', '<p>The video will stop playing.</p>', btn('Keep tab', { raw: 'data-o31="close"' }) + btn('Close tab', { raw: 'data-o31="close"' }, 'primary'), { w: 300 })).join('');
const o31Win = S => {
  const open = S.ovs.length > 0, mode = open && S.occ ? 'snap' : 'live';
  return shell({ band: { title: 'tideline.example', chrome: 1, hide: ['ws', 'widgets'] }, cols: [{ k: 'browser', f: 1, acts: false, body: o31Nv(S, mode, open && !S.occ) }], h: 310, side: false, ov: open ? `<div class="o31-over" style="top:36px;--z:${S.occ ? 7 : 1}">${o31Over(S)}</div>` : '' });
};
const o31Layers = S => {
  const row = (c, t, s) => `<div class="o31-lay ${c}"><div><b>${t}</b><small>${s}</small></div></div>`, open = S.ovs.length > 0;
  if (!open) return row('on', '1 · Native page (OS view)', 'live, on top of the shell') + row('off', '2 · Shell overlay', 'nothing open') + row('on', '3 · Shell web content', 'band, sidebar, panes');
  if (S.occ) return row('on', '1 · Shell overlay: ' + S.ovs.join(' + '), 'drawn by the shell, clickable') + row('off', '2 · Native page (OS view)', 'hidden while an overlay is open') + row('on', '3 · Shell web content', 'shows a snapshot where the page was');
  return row('bad', '1 · Native page (OS view)', 'a real OS view always paints above web content') + row('bad', '2 · Shell overlay: ' + S.ovs.join(' + '), 'covered: invisible and unclickable') + row('on', '3 · Shell web content', 'no snapshot was taken');
};
const o31TlW = (S, n) => `<div class="o31-tlw">${o31Tl(S, n)}</div>`;
const o31Tl = (S, n) => S.occ ? `<ol class="o31-tl" aria-label="What happens, in order">${['Overlay requested (' + (S.ovs[S.ovs.length - 1] || S.k31) + ')', 'Frame of the page captured', 'Native view hidden', 'Overlay painted by the shell'].map((t, k) => `<li class="${k < n ? 'done' : ''}"><b>${k + 1}</b>${E(t)}</li>`).join('')}</ol>` : '<p class="fx-cap" style="margin:0"><strong>Occlusion is off.</strong> No snapshot, no hide. Try clicking the palette: nothing under the page can be reached.</p>';
R['SHL-31'] = ctx => {
  const i = ctx.index, S = ctx.state;
  if (S.scroll == null) S.scroll = 140; if (S.occ == null) S.occ = true; S.k31 = S.k31 || 'palette'; S.ovs = S.ovs || [];
  const wireScroll = root => { const pg = root.querySelector('[data-pg]'); if (!pg) return; pg.scrollTop = S.scroll; pg.addEventListener('scroll', () => { S.scroll = Math.round(pg.scrollTop); const r = root.querySelector('.o31-sc'); if (r) r.textContent = S.scroll + ' px'; }); const qi = pg.querySelector('.o31-q'); if (qi) qi.addEventListener('input', () => { S.q31 = qi.value; }); };
  const probe = () => `<p class="fx-cap" style="margin:6px 0 0">Page scroll <span class="pill o31-sc">${S.scroll} px</span> · search draft kept in the page</p>`;
  if (i === 0) {
    S.ovs = [];
    ctx.after(root => { wireScroll(root); root.querySelectorAll('[data-open31]').forEach(b => b.addEventListener('click', () => { S.k31 = b.getAttribute('data-open31'); S.ovs = [S.k31]; })); });
    const ob = (k, t, extra) => `<button type="button" class="btn primary" data-open31="${k}" data-flow-next${extra || ''}>${t}</button>`;
    return wrap(`<div class="o31"><div>${o31Win(S)}${probe()}</div><div class="o31-stack"><b>Two layers on screen</b>${o31Layers(S)}<small style="color:var(--muted)">Scroll the page, type in its search box, then open an overlay.</small><div class="sx-acts" style="justify-content:flex-start">${ob('palette', 'Open the palette (⌘K)')}${ob('menu', 'Open a menu')}${ob('dialog', 'Open a dialog')}</div></div></div>` + cap('A native web page sits on screen as a real OS view above the shell. Open the palette, a menu or a dialog over it.'));
  }
  if (i === 1) {
    if (!S.ovs.length) S.ovs = [S.k31];
    const repaint = (root, focus) => { keepSwap(root, '.o31', body()); wire(root); if (focus) { const f = root.querySelector(focus); if (f && f.focus) f.focus(); } };
    const body = () => `<div>${o31Win(S)}${probe()}</div><div class="o31-stack"><b>Layers, top to bottom</b>${o31Layers(S)}${o31TlW(S, S.occ ? 4 : 0)}<div class="sx-acts" style="justify-content:flex-start"><button type="button" class="btn" data-o31="occ" aria-pressed="${S.occ}">Occlusion: ${S.occ ? 'on' : 'off'}</button><button type="button" class="btn" data-o31="stack">Stack another overlay</button>${S.occ ? '<button type="button" class="btn" data-o31="replay">Replay</button>' : ''}</div><p class="fx-cap" style="margin:0">Overlays open: <strong>${S.ovs.length}</strong>${S.ovs.length > 1 ? '. The page stays stepped aside until both are closed.' : ''}</p></div>`;
    const seq = root => { if (!S.occ) return; if (window.hub && window.hub.reduced) return; let n = 0; keepSwap(root, '.o31-tlw', o31Tl(S, 0)); const step = () => { if (!root.isConnected) return; n++; const li = root.querySelectorAll('.o31-tl li'); li.forEach((x, k) => x.classList.toggle('done', k < n)); if (n < 4) setTimeout(step, 360); }; setTimeout(step, 240); };
    const wire = root => {
      wireScroll(root);
      root.querySelectorAll('[data-o31]').forEach(b => b.addEventListener('click', () => {
        const a = b.getAttribute('data-o31');
        if (a === 'occ') { S.occ = !S.occ; repaint(root, '[data-o31="occ"]'); if (S.occ) seq(root); }
        else if (a === 'stack') { const nx2 = ['menu', 'palette', 'dialog'].find(k => S.ovs.indexOf(k) < 0); if (nx2) S.ovs.push(nx2); repaint(root, '[data-o31="stack"]'); }
        else if (a === 'replay') { repaint(root, '[data-o31="replay"]'); seq(root); }
        else if (a === 'close') { S.ovs.pop(); repaint(root, ''); }
      }));
    };
    ctx.after(root => { wire(root); seq(root); root.querySelector('.o31').addEventListener('keydown', e => { if (e.key === 'Escape' && S.ovs.length) { e.preventDefault(); S.ovs.pop(); repaint(root, ''); } }); });
    // the timeline sits inside .o31-stack; wrap so seq can refresh it
    return wrap(`<div class="o31">${body()}</div>` + cap('The page <strong>steps aside</strong>: Mini captures a frame, hides the native view, and the overlay draws normally. Switch occlusion off to see the bug it prevents. Press Esc or pick an item to close.') + nx('Close the overlay'));
  }
  const closed = S.ovs.length === 0;
  const body2 = () => `<div>${o31Win(S)}${probe()}</div><div class="o31-stack"><b>${closed ? 'Overlay closed' : 'Layers, top to bottom'}</b>${o31Layers(S)}${closed ? `<table class="o31-tab"><thead><tr><th>State</th><th>Before</th><th>After</th></tr></thead><tbody><tr><td>Scroll</td><td>${S.scroll} px</td><td class="ok">${S.scroll} px</td></tr><tr><td>Search draft</td><td>${S.q31 ? '“' + E(S.q31) + '”' : 'empty'}</td><td class="ok">${S.q31 ? '“' + E(S.q31) + '”' : 'empty'}</td></tr><tr><td>Video</td><td>playing</td><td class="ok">still playing</td></tr><tr><td>Reload</td><td>none</td><td class="ok">none</td></tr></tbody></table><span class="pill accent" style="width:max-content">${ic('check', 11)} Page restored in place</span>` : `<div class="sx-acts" style="justify-content:flex-start"><button type="button" class="btn primary" data-o31="close">Close the top overlay (Esc)</button></div><p class="fx-cap" style="margin:0">Overlays open: <strong>${S.ovs.length}</strong></p>`}</div>`;
  const wire2 = root => {
    wireScroll(root);
    root.querySelectorAll('[data-o31="close"]').forEach(b => b.addEventListener('click', () => { S.ovs.pop(); keepSwap(root, '.o31', body2()); wire2(root); const f = root.querySelector('[data-o31="close"]'); if (f && f.focus) f.focus(); }));
  };
  ctx.after(root => { wire2(root); root.querySelector('.o31').addEventListener('keydown', e => { if (e.key === 'Escape' && S.ovs.length) { e.preventDefault(); S.ovs.pop(); keepSwap(root, '.o31', body2()); wire2(root); } }); });
  return wrap(`<div class="o31">${body2()}</div>` + cap('Esc or picking something closes the overlay and the <strong>page returns</strong> in place: same scroll, same draft, the video never stopped, no reload. If a second overlay is open the page waits for both.'));
};
const tray = (plat, pop) => { const icon = `<span class="sx-chip" style="${pop ? 'outline:2px solid var(--accent)' : ''}">${ic('layout', 11)} Mini</span>`; const bar = plat === 'win' ? `<div class="fx-menubar"><span>Start</span><span class="sp"></span>${icon}<span>9:41</span></div>` : `<div class="fx-menubar">${plat === 'mac' ? '<b>Finder</b>' : '<span>Activities</span>'}<span class="sp"></span>${icon}<span>9:41</span></div>`; return `<div class="fx-desk" style="min-height:230px;display:flex;flex-direction:${plat === 'win' ? 'column-reverse' : 'column'};gap:8px">${bar}<div style="display:flex;justify-content:flex-end">${pop || ''}</div></div>`; };
const PLAT = { mac: 'macOS menu bar', win: 'Windows tray', linux: 'Linux (StatusNotifier)' };
R['SHL-32'] = ctx => {
  const i = ctx.index, S = ctx.state, pl = S.pl || 'mac';
  if (i === 0) return wrap(shell({ band: { title: 'Launch brief', lights: { btn: 1, next: 1, hint: 1 } }, cols: NOTES_COLS(), h: 300, sideO: { on: 'notes' } }) + cap('Close the <strong>last window</strong> with the red light (or Ctrl+W on Windows and Linux).'));
  if (i === 1) { ctx.after(root => setSeg(root, 'Where', 0, v => { S.pl = v; keepSwap(root, '.tr', tray(v, '')); })); return wrap(`${seg('Where', [['mac', 'macOS'], ['win', 'Windows'], ['linux', 'Linux']], pl)}<div class="tr">${tray(pl, '')}</div>` + cap(`With <strong>background Mini</strong> on, the window closes but Mini stays: its icon remains in the ${PLAT[pl]}${pl === 'mac' ? ' and the Dock dot stays lit' : ''}.`) + nx('Open its menu')); }
  const svc = `<div class="sx-pop" style="position:static;width:min(280px,100%)"><div class="sx-mh">Mini is running · no windows</div>${[['spark', 'Agent', 'Summarising 3 sources · 2 of 3', 1], ['wifi', 'Sync', 'Up to date · 9:38', 0], ['clock', 'Schedule', 'Next: 5:00 pm check-in', 0]].map(([n, t, d, run]) => `<div class="sx-mi">${ic(n, 13)}<span>${t}<small>${d}</small></span>${run ? '<kbd>running</kbd>' : ''}</div>`).join('')}<div class="sx-msep"></div><button type="button" class="sx-mi" role="switch" aria-checked="true"${i === 2 ? ' data-flow-next data-hint' : ''}><span class="fx-sw" aria-checked="${i === 2}" aria-hidden="true" style="pointer-events:none"></span><span>Keep Mini running in the background</span></button><div class="sx-mi">${ic('x', 13)}<span>Quit Mini</span><kbd>⌘Q</kbd></div></div>`;
  if (i === 2) return wrap(tray(pl, svc) + cap('<strong>Services keep running</strong> with no window: the agent task, sync and the schedule carry on. The switch here is the same as Settings › Window.'));
  return wrap(`<div class="fx-desk" style="min-height:260px;display:grid;place-items:center"><div class="sx-dlg" style="width:min(400px,100%)" role="alertdialog" aria-label="Quit Mini?"><h4>Quit Mini?</h4><p>Background Mini is off, so quitting stops everything. 2 things are still running:</p><div class="fx-card" style="display:grid;gap:4px"><span>${ic('spark', 12)} Agent · Summarising 3 sources (2 of 3)</span><span>${ic('dl', 12)} Download · tideline-menu.pdf (64%)</span></div><div class="sx-acts"><button type="button" class="btn">Cancel</button><button type="button" class="btn">Keep running in background</button><button type="button" class="btn primary">Quit anyway</button></div></div></div>` + cap('With background Mini off, closing the last window <strong>asks before quitting</strong> and lists the running work, so a long task never dies silently.'));
};

R['SHL-33'] = ctx => {
  const i = ctx.index, S = ctx.state;
  const A_ = { k: 'browser', t: 'Tideline roasters', w: 1 }, B_ = { k: 'browser', t: 'Brewing guide', w: 1 };
  const bd = o => Object.assign({ chrome: 1, hide: ['ws', 'widgets'], url: 'tideline.example' }, o);
  const one = shell({ band: bd({}), cols: [Object.assign({ f: 1 }, A_)], h: 300, sideO: { on: 'browser' }, stripRaw: `<div class="sx-strip" style="background:var(--surface-2)"><span class="fx-tab" style="cursor:default">${ic('globe', 11)} Tideline roasters</span><span class="fx-tab" style="cursor:default;opacity:.7">Brewing guide</span></div>`, ov: `<div class="sx-pop" style="left:50%;transform:translateX(-50%);bottom:12px;top:auto;display:flex;gap:8px;align-items:center;min-width:0;width:max-content;max-width:96%"><span class="kbd">⌘</span><span class="kbd">⇧</span><span class="kbd">\\</span>${i === 0 ? btn('Split view', { next: 1, hint: 1 }, 'primary') : ''}</div>` });
  if (i === 0) return wrap(one + cap('Two tabs are open. Press <strong>⌘⇧\\</strong> to put them side by side.'));
  const sw = h => ({ right: ib('swap', 'Swap sides', h) + ib('layout', 'Exit split view') });
  if (i === 1) return wrap(shell({ band: bd(sw({ btn: 1, next: 1, hint: 1 })), cols: [Object.assign({ f: 1 }, A_), B_], h: 300, sideO: { on: 'browser' } }) + cap('Both pages show, each with its own scroll and history. The seam is the same one-pixel hairline as any other split. Press <strong>Swap sides</strong>.'));
  if (i === 2) { ctx.after(root => requestAnimationFrame(() => requestAnimationFrame(() => flipSwap(root.querySelector('.sx-panes'))))); return wrap(shell({ band: bd(sw({ btn: 1 })), cols: [Object.assign({ f: 1 }, A_), B_], h: 300, sideO: { on: 'browser' } }) + cap('The pages trade places and glide; focus stays with the page you were reading.') + nx('Relaunch Mini')); }
  return wrap(shell({ band: bd(sw({ btn: 1 })), cols: [B_, Object.assign({ f: 1 }, A_)], h: 300, sideO: { on: 'browser' }, strip: `${ic('check', 12)}<b>Restored split view: Brewing guide | Tideline roasters</b>` }) + cap('After a relaunch the split comes back <strong>in the swapped order</strong>, with the restored-session strip saying so.'));
};

R['SHL-34'] = ctx => {
  const i = ctx.index, S = ctx.state, main = (cols, o) => shell(Object.assign({ band: { chrome: 1, hide: ['ws', 'widgets'], url: 'tideline.example' }, cols, h: 300, sideO: { on: 'browser' } }, o));
  const one = [{ k: 'browser', f: 1, t: 'Tideline roasters' }], sh = 'box-shadow:0 20px 50px -10px rgba(0,0,0,.45);border-radius:12px';
  const pop = (t, o) => popwin(Object.assign({ t, k: 'browser', f: 1, h: 250, pt: t }, o));
  if (i === 0) return wrap(desk(fw('left:0;top:0;width:60%;height:100%', main(one)) + fw(`left:44%;top:16%;width:54%;height:78%;${sh}`, pop('New window · New tab', { pt: 'New tab' })), { dock: false }) + cap('<span class="kbd">⌘</span><span class="kbd">N</span> opens a second window, cascaded so you can see it, with a New tab ready.') + nx('Drag a tab out'));
  if (i === 1) return wrap(desk(fw('left:0;top:0;width:58%;height:100%', main(one, { ov: '<span class="fx-tab" style="position:absolute;left:150px;top:44px;z-index:6;box-shadow:0 0 0 1.5px var(--accent)" aria-hidden="true">Brewing guide</span>' })) + `<span class="fx-ghost" style="right:8%;top:30%">${ic('globe', 12)} Brewing guide</span><div class="fx-zone lit" style="right:2%;top:12%;bottom:12%;width:30%">Drop to open in a new window</div>`, { dock: false }) + cap('Drag a tab out of the <strong>sidebar or a pane header</strong> and past the window edge. The drop target says what will happen.') + nx('Release'));
  if (i === 2) return wrap(desk(fw('left:0;top:0;width:58%;height:100%', main(one)) + fw(`left:50%;top:10%;width:48%;height:84%;${sh}`, pop('Brewing guide', {})), { dock: false }) + cap('The tab becomes its own window with a slim title bar. The original window keeps everything else.') + nx('Drag it back'));
  ctx.after(root => root.addEventListener('click', e => { if (e.target.closest('[data-x]')) keepSwap(root, '.sh', main([{ k: 'browser', t: 'Tideline roasters', w: 1 }, { k: 'browser', f: 1, t: 'Brewing guide', w: 1 }], { toast: toast('Tab merged back as a column') })); }));
  return wrap(`<div class="sh">${main(one, { inpanes: `<div class="fx-zone lit" style="right:4px;top:4px;bottom:4px;width:34%;cursor:pointer" data-x="1" role="button" tabindex="0" aria-label="Drop on the right edge">Add as a column</div><span class="fx-ghost" style="right:14%;top:40%">${ic('globe', 12)} Brewing guide</span>` })}</div>` + cap('Drag the window’s tab back onto a pane edge and it <strong>merges</strong> as a column. Click the lit zone to drop it.'));
};
window.SHELL_RENDERERS = R;
}
