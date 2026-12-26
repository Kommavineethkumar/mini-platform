(function(){try{var q=new URLSearchParams(location.search).get("mb");if(!q)return;var b=JSON.parse(q),r=document.documentElement;
if(b.d===1)r.classList.add("dark");r.style.colorScheme=b.d===1?"dark":"light";var t=b.t;
if(t&&typeof t==="object")for(var k in t){var v=t[k];if(/^[a-z][a-z0-9-]{0,40}$/.test(k)&&typeof v==="string"&&v.length<80&&/^[#a-zA-Z0-9(),.%\s/+-]+$/.test(v))r.style.setProperty("--"+k,v)}
if(b.c||b.m){var mm=typeof matchMedia==="function"?matchMedia("(prefers-contrast: more)"):null;
if(mm&&!mm.matches&&(r.dataset||{}).contrast!=="more"){var N=["tab-sel-c","seg-c","seg-r","thumb-c","thumb-r","thumb-sh","row-r","row-hov-c","row-sel-c","row-sel-ink-c","row-sel-tile-c","row-sel-badge-c","tile-c","tile-r","tile-sh","tilea-c","tilea-sh","badge-c","badge-r","chip-c","chip-r","chip-sh","chip-glyph-c","btn-c","btn-r","btn-sh","btn-hov-sh","field-r","field-sh","field-hov-sh","card-c","card-r","card-sh","group-c","group-r","group-sh","label-wt","pop-c","pop-r","pop-sh","dlg-r"],c=b.c,ok=0,ms=[],i,x;
if(c&&typeof c==="object")for(var n in c){var w=c[n];if(N.indexOf(n)>=0&&typeof w==="string"&&w.length<80&&/^[#a-zA-Z0-9%\s,-]+$/.test(w)){r.style.setProperty("--c-"+n,w);ok=1}}
if(Array.isArray(b.m))for(i=0;i<b.m.length&&ms.length<12;i++){x=b.m[i];if(typeof x==="string"&&/^[a-z][a-z0-9-]{0,20}$/.test(x)&&ms.indexOf(x)<0)ms.push(x)}
if((ok||ms.length)&&r.setAttribute)r.setAttribute("data-look",ms.join(" "))}}}catch(e){}})();
(function(){try{var h=JSON.parse(new URLSearchParams(location.search).get("mb")).h;if(!h)return;new Intl.DateTimeFormat(h.dates);new Intl.NumberFormat(h.numbers);
(function installHome(win     , home      )       {
  const again = win.miniHome !== undefined;
  win.miniHome = home;
  if (again) return;
  const unsaid = (l         ) => l === undefined || (Array.isArray(l) && l.length === 0);
  const dates = () => win.miniHome.dates;
  // An amount in short words ("1.2 million", "3 euros", "5 hours") is words again, and those are English.
  const numbers = (o     ) => (o && (o.notation === "compact" || o.style === "unit" || o.currencyDisplay === "name") ? dates() : win.miniHome.numbers);
  const following = (made     , tag                    ) => new Proxy(made, {
    construct: (t, [l, o], target) => Reflect.construct(t, [unsaid(l) ? tag(o) : l, o], target),
    apply: (t, self, [l, o]) => Reflect.apply(t, self, [unsaid(l) ? tag(o) : l, o]),
  });
  win.Intl.DateTimeFormat = following(win.Intl.DateTimeFormat, dates);
  win.Intl.NumberFormat = following(win.Intl.NumberFormat, numbers);
  const late = (proto     , name        , tag                    ) => {
    const own = proto[name];
    Object.defineProperty(proto, name, { configurable: true, writable: true, enumerable: false, value: { [name](               l          , o          ) { return own.call(this, unsaid(l) ? tag(o) : l, o); } }[name] });
  };
  for (const name of ["toLocaleString", "toLocaleDateString", "toLocaleTimeString"]) late(win.Date.prototype, name, dates);
  late(win.Number.prototype, "toLocaleString", numbers);
})(window,h)}catch(e){}})();
