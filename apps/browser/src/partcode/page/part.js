// The page side of "Open the code for this part" (Labs, `labsPartCode`): one classic script, run in a page on this computer
// through `host.webview` eval. It finds one element, by its path or by the point pressed, and notes what the page says about it:
// its names, its words, where it stands, and, when the page is a development build, which file draws it.
//
// It only reads. What a person typed is never read: no value, no text of a field or of an area they write in. Everything it
// answers is cleaned again by core.ts, because a page can patch any getter used here.
//
// A page built from other files (Vite, webpack) names the served file and line; real.js, handed in, finds the real ones. That is the
// one thing here that takes time: the answer waits in `window.__miniPart` until live.ts takes it.
//
// Loaded as text (`?raw`) and evaluated, so: no imports, no exports.
((ask, real) => {
  // biome-ignore lint/suspicious/noRedundantUseStrict: evaluated as a plain script, never as a module
  "use strict";
  const KEY = "__miniPart";
  const cut = (v, n) => String(v == null ? "" : v).slice(0, n);
  const tagOf = (n) => String(n?.localName || "").toLowerCase();
  const st = { n: ask.n, done: false, part: null };
  window[KEY] = st;
  const end = (part) => { st.part = part; st.done = true; };

  const DRAWN = /^(script|style|noscript|template|iframe|object|embed)$/;
  const written = (n) => { const e = n.closest ? n.closest("[contenteditable]") : null; return !!e && String(e.getAttribute("contenteditable")).toLowerCase() !== "false"; };
  const field = (n) => /^(input|textarea|select)$/.test(tagOf(n)) || written(n);
  /** The element's own words: what stands in it directly, else what is drawn inside it. */
  const ownWords = (n) => { let t = ""; for (const c of n.childNodes) if (c.nodeType === 3) t += ` ${c.nodeValue}`; return t.replace(/\s+/g, " ").trim(); };
  const words = (n) => {
    if (field(n) || DRAWN.test(tagOf(n))) return "";
    const own = ownWords(n);
    if (own) return cut(own, 300);
    if (n.querySelector("textarea,select,[contenteditable]")) { const h = n.querySelector("h1,h2,h3,h4,h5,h6,legend,label,button,a"); return h && !field(h) ? cut(ownWords(h), 300) : ""; }
    // biome-ignore lint/performance/useDomNodeTextContent: its lines as they are drawn, and nothing that is hidden
    return cut(String(n.innerText || n.textContent || "").trim().split("\n")[0], 300);
  };
  const names = (n) => ({ tag: tagOf(n), id: cut(n.id, 200), classes: cut(n.getAttribute("class"), 1000) });
  const READ = ["data-testid", "data-test-id", "data-test", "data-cy", "data-qa", "aria-label", "placeholder", "alt", "title", "name", "href", "src", "for"];

  const at = (n) => {
    // Attributes that tools leave on a page while it is being made, each with the file and often the line.
    const g = (k) => n.getAttribute(k);
    const both = g("data-inspector-relative-path") || g("data-component-path") || g("data-astro-source-file") || g("data-source-file");
    if (both) return `${both}:${g("data-inspector-line") || g("data-component-line") || g("data-astro-source-loc") || g("data-source-line") || ""}${g("data-inspector-column") ? `:${g("data-inspector-column")}` : ""}`;
    for (const k of ["data-v-inspector", "data-source-loc", "data-insp-path", "data-lov-id", "data-loc", "data-source"]) { const v = g(k); if (v && /\.[a-z]{1,8}:\d/i.test(v)) return v; }
    return "";
  };
  const frames = (stack) => {
    const out = [];
    for (const l of String(stack || "").split("\n")) {
      const m = /((?:https?|file):\/\/[^\s()]+?):(\d+):(\d+)\)?\s*$/.exec(l);
      if (m && !/\/node_modules\/|\/@vite\/|\/@react-refresh|\/@id\//.test(m[1])) out.push({ url: m[1], line: +m[2], col: +m[3] });
    }
    return out;
  };

  /**
   * React 19 in WebKit: a component's outermost element is made in its last call, `return <div>…`, which the engine leaves out of the
   * stack. What it does say: the component, whose own text stands as it is in the served file, and the place of something inside.
   */
  const outermost = (el, f) => {
    const t = f._debugOwner?.type, make = typeof t === "function" ? t : typeof t?.render === "function" ? t.render : typeof t?.type === "function" ? t.type : null;
    if (!make) return null;
    let inner = null, seen = 0;
    const look = (c) => { for (; c && !inner && seen++ < 60; c = c.sibling) { if (c._debugOwner === f._debugOwner) inner = frames(c._debugStack?.stack)[0] || null; if (!inner) look(c.child); } };
    look(f.child);
    return { code: Function.prototype.toString.call(make), tag: tagOf(el), inner };
  };
  /** Where that component's text stands in the files this page was served, and the element in it. */
  const locate = async ({ code, tag, inner }) => {
    const own = (u) => { try { const x = new URL(u); return x.origin === location.origin && !/\/node_modules\/|\/@vite\/|\/@react-refresh|\/@id\//.test(x.pathname) && /\.(?:[cm]?[jt]sx?|vue|svelte|astro|mdx)$/.test(x.pathname); } catch { return false; } };
    const urls = [...new Set([...(inner ? [inner.url] : []), ...performance.getEntriesByType("resource").map((e) => e.name).filter(own)])].slice(0, 300);
    if (code.length < 20) return null;
    for (let i = 0; i < urls.length; i += i ? 12 : 1) {
      const some = urls.slice(i, i ? i + 12 : 1);
      const texts = await Promise.all(some.map((u) => fetch(u, { cache: "force-cache", credentials: "same-origin" }).then((r) => r.text(), () => "")));
      for (let k = 0; k < texts.length; k++) {
        const from = texts[k].indexOf(code);
        if (from < 0) continue;
        const lines = texts[k].split("\n"), until = inner && inner.url === some[k] ? lines.slice(0, inner.line - 1).reduce((n, l) => n + l.length + 1, inner.col) - from : 0;
        // The last one before what is inside it; with nothing to go by, the first.
        const made = [...code.matchAll(new RegExp(`\\(\\s*["'\`]${tag}["'\`]`, "g"))].map((m) => m.index), at = from + ((until ? made.filter((x) => x < until).pop() : undefined) ?? made[0] ?? 0);
        const before = texts[k].slice(0, at + 1).split("\n");
        return { url: some[k], line: before.length, col: before[before.length - 1].length };
      }
    }
    return null;
  };

  /** What the framework that drew it knows: the parts it is in, the file, or the place in the served file. */
  const drawnBy = (el) => {
    const found = { parts: [], file: "", frame: null, outer: null };
    const part = (v) => { if (typeof v === "string" && /^[A-Z][\w$]{1,59}$/.test(v) && !found.parts.includes(v) && found.parts.length < 5) found.parts.push(v); };
    try {
      for (let n = el, hops = 0; n && n.nodeType === 1 && hops < 4 && !found.file; n = n.parentElement, hops++) {
        found.file = at(n);
        const loc = n.__svelte_meta?.loc;
        if (!found.file && loc && typeof loc.file === "string") found.file = `${loc.file}:${(+loc.line || 0) + (n.__svelte_meta.parent === undefined ? 1 : 0)}:${(+loc.column || 0) + 1}`;
      }
      const keys = Object.keys(el), key = keys.find((k) => k.startsWith("__reactFiber$") || k.startsWith("__reactInternalInstance$"));
      for (let f = key && el[key], hops = 0; f && hops < 40; f = f.return, hops++) {
        const t = f.type;
        if (t && typeof t !== "string") part(t.displayName || t.name || t.render?.displayName || t.render?.name || t.type?.displayName || t.type?.name);
        const s = f._debugSource;
        if (!found.file && s && typeof s.fileName === "string") found.file = `${s.fileName}:${+s.lineNumber || ""}${s.columnNumber ? `:${+s.columnNumber}` : ""}`;
        if (!found.file && !found.frame && f._debugStack) {
          found.frame = frames(f._debugStack.stack)[0] || null;
          if (!hops && !found.frame) found.outer = outermost(el, f);
        }
      }
      let v = null;
      for (let n = el; n && !v; n = n.parentElement) v = n.__vueParentComponent || null;
      for (let hops = 0; v && hops < 20; v = v.parent, hops++) {
        const f = v.type?.__file;
        part(v.type?.name || v.type?.__name);
        if (!found.file && typeof f === "string") found.file = f;
      }
      if (window.ng && typeof window.ng.getOwningComponent === "function") part(window.ng.getOwningComponent(el)?.constructor?.name?.replace(/^_/, ""));
    } catch { /* a page that answers oddly is a page that says nothing */ }
    return found;
  };

  // ---------------------------------------------------------------- the answer
  try {
    let el = ask.selector ? document.querySelector(ask.selector) : document.elementFromPoint(ask.x, ask.y);
    // What is inside a component of the page's own shows as its host element: go in as far as the page lets anyone.
    while (!ask.selector && el?.shadowRoot) { const inner = el.shadowRoot.elementFromPoint(ask.x, ask.y); if (!inner || inner === el) break; el = inner; }
    // The shape inside an icon is drawn by whoever put the icon there.
    const svg = el?.closest?.("svg");
    if (svg) el = svg;
    if (el?.nodeType !== 1 || el === document.documentElement || el === document.body) { end(null); return true; }
    const r = el.getBoundingClientRect(), by = drawnBy(el), attrs = {}, up = [];
    for (const k of READ) { const v = el.getAttribute(k); if (v) attrs[k] = cut(v, 300); }
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement && up.length < 4; a = a.parentElement) up.push(names(a));
    const part = {
      ...names(el), text: words(el), attrs, up, parts: by.parts, file: cut(by.file, 1000),
      rect: { x: r.left, y: r.top, w: r.width, h: r.height }, view: { w: innerWidth, h: innerHeight },
    };
    if (by.file || !by.frame) { end(part); return true; }
    // A server that is slow to say is not waited for: the names and words are enough to look with.
    const late = setTimeout(() => { if (!st.done) end(part); }, 2500);
    (by.outer ? locate(by.outer).catch(() => null) : Promise.resolve(null)).then((f) => real(f || by.frame)).then((f) => f, () => null).then((f) => {
      clearTimeout(late);
      if (!st.done) end(f ? { ...part, mapped: { file: cut(f.file, 1000), base: cut(f.base, 1000), line: f.line, col: f.col } } : part);
    });
  } catch { end(null); }
  return true;
})
