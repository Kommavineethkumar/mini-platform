// The page side of `coding.page` (@mini/sdk/site): one classic script, run in a page on this computer through `host.webview` eval
// while the Editor listens. The first run in a document starts noting which of its files the page asks its server for; every run
// says how the page is now. What a person typed is never read, and the page's own things are not changed.
//
// `ask.do`:
//   "look"  → { born, hot, live, ready, uses, moved, overlay, blank }
//   "watch" → the same, and from here on a change in the page counts as `moved` (the files `ask.files` were just written)
//   "find"  → starts looking for the real file and line of `ask.places`; "take" answers them once they are there
//
// Loaded as text (`?raw`) and evaluated: one expression, a function of the ask and of real.js.
((ask, real) => {
  const KEY = "__miniSite", cut = (v, n) => String(v == null ? "" : v).slice(0, n);
  const HOT = /[?&]t=\d{12,}|[./]hot-update\.|[?&]_hmr=/, LIVE = /\/@vite\/client|\/_next\/static\/|webpack-dev-server|sockjs-node|\/livereload\.js|browser-sync|\/__parcel|\/_nuxt\/|react-refresh/;
  let st = window[KEY];
  if (!st) {
    st = { hot: 0, live: false, vite: false, paths: new Set(), moved: 0, watch: null, found: new Map() };
    Object.defineProperty(window, KEY, { value: st, configurable: true });
    const note = (name, at) => {
      if (HOT.test(name)) st.hot = Math.max(st.hot, Math.round(performance.timeOrigin + at));
      if (LIVE.test(name)) st.live = true;
      if (name.includes("/@vite/client")) st.vite = true;
      try { const u = new URL(name); if (u.origin === location.origin && st.paths.size < 3000) st.paths.add(decodeURIComponent(u.pathname)); } catch { /* not an address */ }
    };
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) note(e.name, e.startTime); }).observe({ type: "resource", buffered: true }); } catch { for (const e of performance.getEntriesByType("resource")) note(e.name, e.startTime); }
  }
  if (ask.do === "find") {
    const got = { done: false, places: [] };
    st.found.set(ask.n, got);
    // A server that is slow to say is not waited for: the words are enough.
    const late = new Promise((r) => { setTimeout(r, 2500, null); });
    Promise.all(ask.places.map((p) => Promise.race([Promise.resolve().then(() => real({ url: p.url, line: p.line, col: 1 })).catch(() => null), late])))
      .then((all) => { got.places = all.map((f) => (f && typeof f.file === "string" ? { file: cut(f.file, 1000), base: cut(f.base, 1000), line: f.line } : null)); got.done = true; });
    return true;
  }
  if (ask.do === "take") {
    const got = st.found.get(ask.n);
    if (!got) return null;
    if (got.done) st.found.delete(ask.n);
    return got;
  }
  const overlay = () => {
    const o = document.querySelector("vite-error-overlay"), root = o?.shadowRoot;
    if (!root) return null;
    const say = (s) => cut(root.querySelector(s)?.textContent, 1000).trim();
    return { words: say(".message-body") || say(".message"), place: say(".file") };
  };
  if (ask.do === "watch") {
    st.watch?.disconnect();
    st.moved = 0;
    const seen = new MutationObserver(() => { st.moved = Date.now(); });
    seen.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["class", "style", "href", "src"] });
    st.watch = seen;
    setTimeout(() => { seen.disconnect(); if (st.watch === seen) st.watch = null; }, 15_000);
  }
  // A file is one the page uses when all of the shorter of the two paths is the end of the other.
  const uses = (file) => {
    const f = file.split("/").filter(Boolean).reverse();
    const ends = (path) => { const p = path.split("/").filter(Boolean).reverse(), n = Math.min(f.length, p.length); return n > 0 && f.slice(0, n).every((x, i) => x === p[i]); };
    const own = decodeURIComponent(location.pathname);
    return [own.endsWith("/") ? `${own}index.html` : own, /\.\w+$/.test(own) ? own : `${own}.html`, ...st.paths].some(ends);
  };
  /** Nothing is drawn: what a page shows when the code that draws it stopped. */
  const blank = () => {
    const b = document.body;
    // biome-ignore lint/performance/useDomNodeTextContent: only what is drawn counts, not a script's own text
    return !b || (!b.innerText.trim() && ![...b.querySelectorAll("img,svg,canvas,video,iframe,input,textarea,button,object")].some((e) => e.getClientRects().length));
  };
  return {
    born: Math.round(performance.timeOrigin), hot: st.hot, live: st.live, ready: document.readyState === "complete",
    // Vite asks for every piece of new code by name; elsewhere a change in the page is the only sign there may be.
    moved: st.vite ? 0 : st.moved,
    uses: (ask.files || []).some(uses), overlay: overlay(), blank: blank(), high: document.documentElement.scrollHeight,
  };
})
