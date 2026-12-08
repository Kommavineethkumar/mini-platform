// Visual gate: invariant checks evaluated inside the page (or inside an app frame). Plain browser JS, no imports: run.mjs
// injects this file as a string and calls `window.__gate.run(opts)`. Each check returns violations
// `{check, rule, sev, sig, sel, rect, msg, data}`; the runner adds pack/scheme/size/config/surface.
// Rects are CSS px in the evaluated document's viewport (run.mjs offsets app frames). Pixel contrast is done in Node
// (lib/contrast.mjs) from `collectText()`; colour leakage across packs/schemes is resolved in report.mjs from `palette()`.
(() => {
  if (window.__gate) return;
  const W = () => window.innerWidth, H = () => window.innerHeight;
  const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemradio], [role=menuitemcheckbox], [role=option], [role=checkbox], [role=radio], [role=switch], [role=link], [role=slider], [role=textbox], [role=searchbox], [role=combobox], [tabindex]:not([tabindex="-1"])';
  const OVERLAY = '.mini-menu, [role=menu], [role=listbox]:not(select), [role=dialog], [role=alertdialog], [role=tooltip], .mini-toast, .mini-dialog, .mini-sheet, [popover], [data-popover], [data-overlay]';
  const r2 = (n) => Math.round(n * 10) / 10;
  const rectOf = (r) => ({ x: r2(r.left), y: r2(r.top), w: r2(r.width), h: r2(r.height) });
  const cs = (el, p) => getComputedStyle(el, p);

  // ---------- identity
  const HASHY = /^(css-|sc-|_|[a-z]{1,2}-[a-z0-9]{5,}$)|[0-9a-f]{6,}/i;
  function stableClasses(el) {
    return [...(el.classList || [])].filter((c) => !HASHY.test(c) && !/^(sel|on|active|open|hover|focus|ready|is-|has-)/.test(c)).slice(0, 2);
  }
  function part(el) {
    let s = el.tagName.toLowerCase();
    const c = stableClasses(el); if (c.length) s += "." + c.join(".");
    const role = el.getAttribute && el.getAttribute("role"); if (role) s += `[role=${role}]`;
    return s;
  }
  function label(el) {
    const a = (el.getAttribute && (el.getAttribute("aria-label") || el.getAttribute("title"))) || "";
    const t = a || (el.textContent || "").replace(/\s+/g, " ").trim();
    return t.replace(/\d+/g, "#").slice(0, 32);
  }
  /** Stable signature: element path of up to 4 levels (no nth-child) plus its label; used to de-duplicate. */
  function sig(el) {
    const parts = []; let e = el;
    for (let i = 0; e && e.nodeType === 1 && i < 4; i++, e = e.parentElement) { parts.unshift(part(e)); if (e.id && !HASHY.test(e.id)) break; }
    return parts.join(">") + (label(el) ? ` "${label(el)}"` : "");
  }
  function sel(el) {
    const parts = []; let e = el;
    for (let i = 0; e && e.nodeType === 1 && e !== document.body && i < 7; i++, e = e.parentElement) {
      let s = part(e); const p = e.parentElement;
      if (p) { const same = [...p.children].filter((c) => c.tagName === e.tagName); if (same.length > 1) s += `:nth-of-type(${same.indexOf(e) + 1})`; }
      parts.unshift(s);
    }
    return parts.join(" > ");
  }

  // ---------- visibility
  function effOpacity(el) { let o = 1; for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(cs(e).opacity || "1"); return o; }
  function hiddenByTree(el) {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e.hasAttribute("inert") || e.getAttribute("aria-hidden") === "true" && e !== document.documentElement) return true;
      const s = cs(e); if (s.display === "none" || s.visibility === "hidden" || s.contentVisibility === "hidden") return true;
    }
    return false;
  }
  function visible(el, { allowInert = false } = {}) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const s = cs(el); if (s.visibility !== "visible") return false;
    // WebKit gives the content of a closed <details> real boxes, but it is not painted or hit.
    const dt = el.closest("details:not([open])"); if (dt && !el.closest("summary")) return false;
    if (!allowInert && hiddenByTree(el)) return false;
    if (effOpacity(el) < 0.05) return false;
    const c = clipRect(el); if (!c || c.w < 1 || c.h < 1) return false;
    return true;
  }
  /** The part of el not cut by ancestors' overflow clips or the viewport: {x,y,w,h} or null. */
  function clipRect(el, { stopAtScroll = false } = {}) {
    const r = el.getBoundingClientRect();
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    let fixed = false;
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e);
      if (s.position === "fixed") fixed = true;
      const ox = s.overflowX, oy = s.overflowY;
      if (ox !== "visible" || oy !== "visible" || s.contain.includes("paint")) {
        const p = e.getBoundingClientRect();
        if (stopAtScroll && /(auto|scroll)/.test(ox + oy)) break;
        if (ox !== "visible") { x0 = Math.max(x0, p.left); x1 = Math.min(x1, p.right); }
        if (oy !== "visible") { y0 = Math.max(y0, p.top); y1 = Math.min(y1, p.bottom); }
      }
      if (fixed && s.position === "fixed") { /* a fixed element escapes non-fixed ancestors' clips only if none contain it via transform; keep going */ }
    }
    x0 = Math.max(x0, 0); y0 = Math.max(y0, 0); x1 = Math.min(x1, W()); y1 = Math.min(y1, H());
    if (x1 <= x0 || y1 <= y0) return null;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  /** The region ancestors' overflow clips (and the window) leave visible, whatever el's own size. */
  function ancestorClip(el) {
    let x0 = 0, y0 = 0, x1 = W(), y1 = H();
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e);
      if (s.overflowX !== "visible" || s.contain.includes("paint")) { const p = e.getBoundingClientRect(); x0 = Math.max(x0, p.left); x1 = Math.min(x1, p.right); }
      if (s.overflowY !== "visible" || s.contain.includes("paint")) { const p = e.getBoundingClientRect(); y0 = Math.max(y0, p.top); y1 = Math.min(y1, p.bottom); }
    }
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }
  function nearestClipper(el) {
    for (let e = el.parentElement; e && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e); if (s.overflowX !== "visible" || s.overflowY !== "visible") return e;
    }
    return null;
  }
  function inScroller(el, upTo) {
    for (let e = el.parentElement; e && e !== upTo && e !== document.documentElement; e = e.parentElement) {
      const s = cs(e); if (/(auto|scroll)/.test(s.overflowX + s.overflowY)) return e;
    }
    return null;
  }
  const isInteractive = (el) => el.matches(INTERACTIVE) && !el.disabled && el.getAttribute("aria-disabled") !== "true";
  const overlayRoot = (el) => el.closest(OVERLAY);
  function allEls(root = document) { return [...root.querySelectorAll("body *")].filter((e) => !/^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|HEAD|META|LINK|OPTION|BR|WBR)$/.test(e.tagName)); }
  function ownText(el) { let t = ""; for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue; return t.replace(/\s+/g, " ").trim(); }
  function textRects(el) {
    const out = [];
    for (const n of el.childNodes) {
      if (n.nodeType !== 3 || !n.nodeValue.trim()) continue;
      const rg = document.createRange(); rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) if (r.width >= 1 && r.height >= 1) out.push(r);
    }
    return out;
  }
  const inter = (a, b) => { const x0 = Math.max(a.x, b.x), y0 = Math.max(a.y, b.y), x1 = Math.min(a.x + a.w, b.x + b.w), y1 = Math.min(a.y + a.h, b.y + b.h); return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null; };
  const R = (r) => ({ x: r.left, y: r.top, w: r.width, h: r.height });
  function v(check, rule, sev, el, msg, data = {}, rect) {
    return { check, rule, sev, sig: el ? sig(el) : rule, sel: el ? sel(el) : "", rect: rect ? rectOf({ left: rect.x, top: rect.y, width: rect.w, height: rect.h }) : el ? rectOf(el.getBoundingClientRect()) : null, msg, data };
  }
  const topAt = (x, y) => (x >= 0 && y >= 0 && x < W() && y < H() ? document.elementFromPoint(x, y) : null);
  const related = (a, b) => !!a && !!b && (a === b || a.contains(b) || b.contains(a));

  // ---------- 1. overflow / out of window
  function checkOverflow() {
    const out = [];
    const de = document.documentElement, b = document.body;
    const sw = Math.max(de.scrollWidth, b ? b.scrollWidth : 0);
    if (sw > W() + 1 && cs(de).overflowX !== "hidden" && (!b || cs(b).overflowX !== "hidden")) out.push(v(1, "page-hscroll", "S2", null, `page scrolls sideways: scrollWidth ${sw} > ${W()}`, { scrollWidth: sw }));
    // overlays fully inside the window with 4px margin
    const seen = new Set();
    for (const el of document.querySelectorAll(OVERLAY)) {
      if (el.tagName === "SELECT" || !visible(el, { allowInert: true })) continue;
      const parentOv = el.parentElement && el.parentElement.closest(OVERLAY); if (parentOv && seen.has(parentOv)) continue;
      seen.add(el);
      const r = el.getBoundingClientRect();
      if (r.width >= W() - 1 && r.height >= H() - 1) continue; // a scrim or full-window sheet
      const m = { left: r.left, top: r.top, right: W() - r.right, bottom: H() - r.bottom };
      const worst = Math.min(m.left, m.top, m.right, m.bottom);
      if (worst < 4 - 0.01) {
        const sides = Object.entries(m).filter(([, x]) => x < 4 - 0.01).map(([k, x]) => `${k} ${r2(x)}px`).join(", ");
        const edgeDocked = (m.left <= 0.5 && m.right <= 0.5) || (m.bottom <= 0.5 && m.left <= 0.5 && m.right <= 0.5);
        out.push(v(1, worst < -0.5 ? "overlay-outside-window" : "overlay-margin", worst < -0.5 ? "S2" : edgeDocked ? "S3" : "S3", el, `overlay ${worst < -0.5 ? "runs outside the window" : "closer than 4px to the window edge"}: ${sides}`, { margins: Object.fromEntries(Object.entries(m).map(([k, x]) => [k, r2(x)])) }));
      }
    }
    // interactive things partially cut by an ancestor's non-scrolling clip or the window
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (!isInteractive(el) || !visible(el)) continue;
      const r = el.getBoundingClientRect(); if (r.width < 4 || r.height < 4) continue;
      const clipper = nearestClipper(el);
      if (inScroller(el)) continue; // scrolled content: the scroller is judged by check 2
      const c = clipRect(el); if (!c) continue;
      const lost = (r.width * r.height - c.w * c.h) / (r.width * r.height);
      const cutPx = Math.max(r.right - (c.x + c.w), c.x - r.left, r.bottom - (c.y + c.h), c.y - r.top);
      if (cutPx > 1.5 && lost > 0.02 && lost < 0.98) {
        if (clipper && cs(clipper).textOverflow === "ellipsis") continue;
        out.push(v(1, "control-cut", "S2", el, `control cut by ${clipper ? part(clipper) : "the window"}: ${r2(cutPx)}px hidden (${Math.round(lost * 100)}% of its area)`, { cutPx: r2(cutPx), clipper: clipper ? sig(clipper) : "viewport" }));
      }
    }
    return out;
  }

  // ---------- 2. text clipping / scroll affordance
  function hasFade(el) {
    const s = cs(el);
    if ((s.maskImage && s.maskImage !== "none") || (s.webkitMaskImage && s.webkitMaskImage !== "none")) return true;
    for (const p of ["::before", "::after"]) { const ps = cs(el, p); if (ps.content !== "none" && /gradient/.test(ps.backgroundImage)) return true; }
    // a sibling fade/shadow element or a gradient on a positioned child
    const par = el.parentElement;
    if (par) for (const sib of par.children) if (sib !== el && /gradient/.test(cs(sib).backgroundImage) && cs(sib).position !== "static") return true;
    return false;
  }
  /** The screen-reader-only pattern (1px box, clipped): text meant to be invisible. */
  function visuallyHidden(el, s) {
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return true;
    if (/rect\(0(px)?,? 0(px)?,? 0(px)?,? 0(px)?\)|inset\(50%\)/.test(s.clip + " " + s.clipPath)) return true;
    return el.classList.contains("sr-only") || el.classList.contains("visually-hidden");
  }
  function checkClip() {
    const out = [];
    for (const el of allEls()) {
      const t = ownText(el); if (!t) continue;
      if (!visible(el)) continue;
      const s = cs(el);
      if (visuallyHidden(el, s)) continue;
      const ox = s.overflowX, oy = s.overflowY;
      const hidX = el.scrollWidth - el.clientWidth, hidY = el.scrollHeight - el.clientHeight;
      if (el.matches("input, textarea, select")) continue;
      if (hidX > 1 && ox !== "visible") {
        const ell = s.textOverflow === "ellipsis";
        if (!ell && !/(auto|scroll)/.test(ox)) out.push(v(2, "text-clipped-x", hidX > 4 ? "S2" : "S3", el, `text cut on the right by ${hidX}px with no ellipsis ("${t.slice(0, 40)}")`, { hidden: hidX }));
      }
      if (hidY > 2 && oy !== "visible" && !/(auto|scroll)/.test(oy)) {
        const clamp = s.webkitLineClamp && s.webkitLineClamp !== "none";
        if (!clamp && !(s.textOverflow === "ellipsis" && s.whiteSpace === "nowrap")) out.push(v(2, "text-clipped-y", hidY > 4 ? "S2" : "S3", el, `text cut at the bottom by ${hidY}px ("${t.slice(0, 40)}")`, { hidden: hidY }));
      }
      // text partially cut by an ancestor clip (not a scroller)
      const rs = textRects(el);
      if (rs.length && !inScroller(el)) {
        const u = rs.reduce((a, r) => ({ l: Math.min(a.l, r.left), t: Math.min(a.t, r.top), r: Math.max(a.r, r.right), b: Math.max(a.b, r.bottom) }), { l: 1e9, t: 1e9, r: -1e9, b: -1e9 });
        const c = clipRect(el);
        if (c) {
          const cut = Math.max(u.r - (c.x + c.w), c.x - u.l, u.b - (c.y + c.h), c.y - u.t);
          const clipper = nearestClipper(el);
          const ell = clipper && cs(clipper).textOverflow === "ellipsis" || s.textOverflow === "ellipsis";
          if (cut > 2 && !ell && (u.r - u.l) * (u.b - u.t) > 0 && c.w * c.h > 0) out.push(v(2, "text-cut-by-ancestor", cut > 6 ? "S2" : "S3", el, `text cut ${r2(cut)}px by ${clipper ? part(clipper) : "the window"} ("${t.slice(0, 40)}")`, { cutPx: r2(cut), clipper: clipper ? sig(clipper) : "viewport" }));
        }
      }
    }
    // scroll containers with content cut at an edge and no visible sign
    for (const el of allEls()) {
      const s = cs(el); if (!/(auto|scroll)/.test(s.overflowY + s.overflowX)) continue;
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect(); if (r.width < 40 || r.height < 14) continue;
      const vScroll = /(auto|scroll)/.test(s.overflowY) && el.scrollHeight - el.clientHeight > 4;
      const hScroll = /(auto|scroll)/.test(s.overflowX) && el.scrollWidth - el.clientWidth > 4;
      if (!vScroll && !hScroll) continue;
      if (vScroll && !hScroll && r.height < 40) continue;
      const bar = el.offsetWidth - el.clientWidth - parseFloat(s.borderLeftWidth) - parseFloat(s.borderRightWidth) > 2 || el.offsetHeight - el.clientHeight - parseFloat(s.borderTopWidth) - parseFloat(s.borderBottomWidth) > 2;
      if (bar || hasFade(el)) continue;
      // only when an item is actually cut by the edge (an item straddles the bottom/right edge)
      const edgeY = r.top + el.clientTop + el.clientHeight, edgeX = r.left + el.clientLeft + el.clientWidth;
      let straddler = null;
      for (const c of el.querySelectorAll("*")) {
        if (!(ownText(c) || c.matches(INTERACTIVE))) continue;
        const cr = c.getBoundingClientRect(); if (cr.height < 6 || cr.width < 6) continue;
        if (vScroll && cr.top < edgeY - 2 && cr.bottom > edgeY + 2) { straddler = c; break; }
        if (hScroll && cr.left < edgeX - 2 && cr.right > edgeX + 2 && cr.top >= r.top && cr.bottom <= r.bottom) { straddler = c; break; }
      }
      let beyond = 0;
      if (!straddler) for (const c of el.querySelectorAll("*")) {
        if (!(ownText(c) || c.matches(INTERACTIVE))) continue;
        const cr = c.getBoundingClientRect(); if (cr.height < 6 || cr.width < 6) continue;
        if ((vScroll && cr.top >= edgeY - 1) || (hScroll && cr.left >= edgeX - 1)) { straddler = straddler || c; beyond++; }
      }
      if (!straddler) continue;
      // sideways scrolling in a box that scrolls both ways (overflow:auto) is content too wide for it, not a designed scroller
      const designedRow = /flex/.test(s.display) && s.flexDirection.startsWith("row") && el.children.length >= 3;
      if (hScroll && !vScroll && !designedRow && !el.matches("[role=tablist], [role=toolbar]")) {
        out.push(v(2, "content-wider-than-box", "S2", el, `content is ${el.scrollWidth - el.clientWidth}px wider than its box and scrolls sideways; "${label(straddler)}" is cut at the right edge`, { more: el.scrollWidth - el.clientWidth, axis: "x", cut: sig(straddler) }));
        continue;
      }
      const mainPane = r.width >= W() * 0.45 && !el.matches("nav, [role=listbox], [role=menu], [role=tablist], aside");
      out.push(v(2, mainPane ? "scroll-cut-no-affordance-main" : "scroll-cut-no-affordance", mainPane ? "info" : "S3", el, `${vScroll ? "list" : "row"} scrolls (${vScroll ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth}px more) and cuts "${label(straddler)}" at the edge with no scrollbar or fade`, { more: vScroll ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth, axis: vScroll ? "y" : "x" }));
    }
    return out;
  }

  // ---------- 3. macOS window-button zone
  function trafficZone() {
    const root = cs(document.documentElement);
    const w = parseFloat(root.getPropertyValue("--traffic-w")) || 80, h = parseFloat(root.getPropertyValue("--traffic-h")) || 40;
    return { x: 0, y: 0, w, h };
  }
  function checkTraffic() {
    const out = []; const z = trafficZone();
    if (!document.documentElement.classList.contains("mini-macos")) return out;
    const cand = new Set();
    for (let x = 1; x < z.w; x += 6) for (let y = 1; y < z.h; y += 5) { const e = topAt(x, y); if (e) cand.add(e); }
    const reported = new Set();
    for (const hit of cand) {
      let el = hit.closest(INTERACTIVE);
      let kind = "control";
      if (!el || !isInteractive(el)) {
        if (ownText(hit) && textRects(hit).some((r) => inter(R(r), z))) { el = hit; kind = "text"; }
        else if (hit.closest("svg") && (hit.closest("svg").getBoundingClientRect().width >= 8)) { el = hit.closest("svg"); kind = "icon"; }
        else continue;
      }
      if (reported.has(el)) continue; reported.add(el);
      const r = kind === "text" ? textRects(el).map(R).find((x) => inter(x, z)) : R(el.getBoundingClientRect());
      const i = inter(r, z); if (!i || i.w < 2 || i.h < 2) continue;
      const underButtons = inter(r, { x: 8, y: 8, w: 62, h: 24 }); // where the three buttons actually draw
      out.push(v(3, `traffic-zone-${kind}`, kind === "control" && underButtons ? "S1" : "S2", el, `${kind} inside the window-button zone (${z.w}x${z.h}): overlaps ${r2(i.w)}x${r2(i.h)}px`, { zone: z, overlap: rectOf({ left: i.x, top: i.y, width: i.w, height: i.h }) }, r));
    }
    return out;
  }

  // ---------- 4. text + icon boxes for pixel contrast (computed in Node)
  function parseColor(c) {
    const m = c && c.match(/rgba?\(([^)]+)\)/); if (!m) { const n = c && c.match(/color\(srgb ([^)]+)\)/); if (!n) return null; const p = n[1].split(/[\s/]+/).map(Number); return [p[0] * 255, p[1] * 255, p[2] * 255, p[3] === undefined || Number.isNaN(p[3]) ? 1 : p[3]]; }
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
  }
  function collectText({ max = 600 } = {}) {
    const items = [];
    for (const el of allEls()) {
      if (items.length >= max) break;
      const t = ownText(el); if (!t || !/[\p{L}\p{N}]/u.test(t)) continue;
      if (!visible(el)) continue;
      const s = cs(el);
      const disabled = !!el.closest(":disabled, [aria-disabled=true], [data-disabled]");
      const fs = parseFloat(s.fontSize), fw = parseInt(s.fontWeight, 10) || 400;
      const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
      const c = clipRect(el); if (!c) continue;
      for (const r of textRects(el)) {
        const i = inter(R(r), c); if (!i || i.w < 3 || i.h < 4) continue;
        const cx = i.x + i.w / 2, cy = i.y + i.h / 2; const hit = topAt(cx, cy);
        if (!related(hit, el)) continue; // covered: check 5 reports it
        items.push({ kind: "text", sig: sig(el), sel: sel(el), rect: rectOf({ left: i.x, top: i.y, width: i.w, height: i.h }), color: parseColor(s.color), large, disabled, fs, fw, text: t.slice(0, 40) });
        break; // one line per element is enough
      }
    }
    // icons (svg) in controls: 3:1
    for (const svg of document.querySelectorAll("svg")) {
      if (items.length >= max + 150) break;
      const r = svg.getBoundingClientRect(); if (r.width < 8 || r.height < 8 || r.width > 64) continue;
      if (!visible(svg)) continue;
      const host = svg.closest(INTERACTIVE); if (!host) continue;
      const hit = topAt(r.left + r.width / 2, r.top + r.height / 2); if (!related(hit, svg) && !related(hit, host)) continue;
      const disabled = !!svg.closest(":disabled, [aria-disabled=true]");
      items.push({ kind: "icon", sig: sig(host) + " svg", sel: sel(svg), rect: rectOf(r), color: parseColor(cs(svg).color), large: true, disabled, text: label(host) });
    }
    return items;
  }

  // ---------- 5. overlap
  function layerOf(el) {
    const o = overlayRoot(el); if (o) return o;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) { const s = cs(e); if (s.position === "fixed" || s.position === "sticky") return e; }
    return document.body;
  }
  function opaqueAt(el, stop) {
    for (let e = el; e && e !== stop && e.nodeType === 1; e = e.parentElement) {
      const s = cs(e); const bg = parseColor(s.backgroundColor);
      if ((bg && bg[3] > 0.5) || (s.backgroundImage && s.backgroundImage !== "none") || (s.backdropFilter && s.backdropFilter !== "none") || (s.webkitBackdropFilter && s.webkitBackdropFilter !== "none")) return true;
      if (e.tagName === "IMG" || e.tagName === "svg" || e.tagName === "CANVAS" || e.tagName === "VIDEO" || e.tagName === "IFRAME") return true;
    }
    return false;
  }
  function checkOverlap() {
    const out = [];
    const items = [...document.querySelectorAll(INTERACTIVE)].filter((e) => isInteractive(e) && visible(e)).map((e) => ({ e, c: clipRect(e), L: layerOf(e) })).filter((x) => x.c && x.c.w >= 2 && x.c.h >= 2);
    for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (a.L !== b.L || related(a.e, b.e)) continue;
      const k = inter(a.c, b.c); if (!k || k.w < 2 || k.h < 2) continue;
      // labels wrapping inputs, and an element and its own label are fine
      if (a.e.tagName === "LABEL" || b.e.tagName === "LABEL") continue;
      const sepPair = a.e.matches("[role=separator]") || b.e.matches("[role=separator]");
      out.push(v(5, sepPair ? "handle-overlaps-control" : "controls-overlap", sepPair ? "S3" : "S2", a.e, `overlaps ${sig(b.e)} by ${r2(k.w)}x${r2(k.h)}px`, { other: sig(b.e), otherSel: sel(b.e) }, k));
      if (out.length > 60) return out;
    }
    // text covered by an opaque element
    for (const el of allEls()) {
      const t = ownText(el); if (!t || !visible(el)) continue;
      const c = clipRect(el); if (!c) continue;
      const myLayer = overlayRoot(el);
      for (const r of textRects(el).slice(0, 2)) {
        const i = inter(R(r), c); if (!i || i.w < 4 || i.h < 4) continue;
        const pts = [[0.5, 0.5], [0.15, 0.25], [0.85, 0.25], [0.15, 0.75], [0.85, 0.75]];
        let cover = null, n = 0;
        for (const [fx, fy] of pts) {
          const hit = topAt(i.x + i.w * fx, i.y + i.h * fy); if (!hit || related(hit, el)) continue;
          const ho = overlayRoot(hit); if (ho && ho !== myLayer) continue; // an open overlay covers the page on purpose
          if (hit.classList.contains("mini-menu-backdrop") || hit.classList.contains("mini-scrim") || hit.classList.contains("mini-sheet-scrim")) continue;
          // common ancestor; the covering branch must paint something
          let anc = hit; while (anc && !anc.contains(el)) anc = anc.parentElement;
          if (!opaqueAt(hit, anc)) continue;
          cover = hit; n++;
        }
        if (cover && n >= 2) { out.push(v(5, "text-covered", "S2", el, `text "${t.slice(0, 30)}" covered by ${sig(cover)} at ${n}/5 sample points`, { cover: sig(cover), coverSel: sel(cover) }, i)); break; }
      }
      if (out.length > 120) break;
    }
    return out;
  }

  // ---------- 6. alignment within rows
  function inkBox(el) {
    const rs = textRects(el); if (rs.length === 1) return R(rs[0]);
    const svg = el.tagName === "svg" ? el : (el.children.length === 1 && el.firstElementChild.tagName === "svg" ? el.firstElementChild : null);
    if (svg) return R(svg.getBoundingClientRect());
    return R(el.getBoundingClientRect());
  }
  const kindOf = (el) => part(el) + (el.matches(INTERACTIVE) ? "!" : "");
  function checkAlign() {
    const out = [];
    for (const row of allEls()) {
      const s = cs(row); if (!/flex/.test(s.display)) continue;
      const kids = [...row.children].filter((k) => visible(k) && cs(k).position !== "absolute" && cs(k).position !== "fixed");
      if (kids.length < 2) continue;
      const rr = row.getBoundingClientRect(); if (rr.width < 40) continue;
      const isRow = s.flexDirection.startsWith("row") && s.flexWrap === "nowrap";
      const isCol = s.flexDirection.startsWith("column");
      if (isRow && (s.alignItems === "center" || s.alignItems === "normal" && false)) {
        // vertical centres of the boxes (layout) and of same-kind controls' heights
        const boxes = kids.map((k) => ({ k, r: k.getBoundingClientRect() }));
        const cy = boxes.map((b) => b.r.top + b.r.height / 2);
        const dev = Math.max(...cy) - Math.min(...cy);
        if (dev > 1.01) {
          const worst = boxes[cy.indexOf(Math.max(...cy))].k;
          out.push(v(6, "row-centres", "S3", row, `children's vertical centres differ by ${r2(dev)}px in a centred row (worst: ${part(worst)})`, { dev: r2(dev) }));
        }
        const groups = {};
        for (const b of boxes) if (b.k.matches(INTERACTIVE)) (groups[kindOf(b.k)] ||= []).push(b);
        for (const [k, g] of Object.entries(groups)) {
          if (g.length < 2) continue;
          const hs = g.map((b) => b.r.height); const d = Math.max(...hs) - Math.min(...hs);
          if (d > 1.01) out.push(v(6, "row-control-heights", "S3", row, `same-kind controls (${k}) have heights ${[...new Set(hs.map(r2))].join("/")}px`, { heights: hs.map(r2) }));
          if (g.length >= 3) {
            const gaps = []; for (let i = 1; i < g.length; i++) gaps.push(g[i].r.left - g[i - 1].r.right);
            const gd = Math.max(...gaps) - Math.min(...gaps);
            if (gd > 1.01 && Math.min(...gaps) >= -0.5) out.push(v(6, "row-gaps", "S3", row, `gaps between same-kind controls (${k}) differ: ${gaps.map(r2).join("/")}px`, { gaps: gaps.map(r2) }));
          }
        }
      }
      if (isCol && kids.length >= 3 && s.alignItems !== "center" && s.textAlign !== "center") {
        const groups = {};
        for (const k of kids) if ((k.textContent || "").trim()) (groups[kindOf(k)] ||= []).push(k);
        for (const [k, g] of Object.entries(groups)) {
          if (g.length < 3) continue;
          const ls = g.map((x) => x.getBoundingClientRect().left); const d = Math.max(...ls) - Math.min(...ls);
          if (d > 1.01) out.push(v(6, "stack-left-edges", "S3", row, `stacked ${k} left edges differ by ${r2(d)}px`, { lefts: ls.map(r2) }));
          // content (ink) left edges of stacked same-kind items, e.g. menu item labels
          const il = g.map((x) => { const t = [...x.querySelectorAll("*"), x].find((y) => ownText(y)); return t ? (textRects(t)[0] || t.getBoundingClientRect()).left : null; }).filter((x) => x !== null);
          if (il.length >= 3) { const d2 = Math.max(...il) - Math.min(...il); if (d2 > 1.01 && d2 < 40) out.push(v(6, "stack-label-edges", "S3", row, `labels in stacked ${k} start at different x (spread ${r2(d2)}px)`, { lefts: il.map(r2) })); }
        }
      }
    }
    return out;
  }

  // ---------- 7. rendering
  function checkRender(dsf) {
    const out = [];
    const fontVars = new Set();
    const rootS = cs(document.documentElement);
    const shell = document.querySelector(".shell") || document.body;
    const shellS = cs(shell);
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } for (const r of rules) { if (!r.style) continue; for (const p of r.style) if (/^--(font|ff|face|type)/.test(p)) fontVars.add(p); } }
    const allowed = new Set([cs(document.body).fontFamily, shellS.fontFamily].map((f) => f.split(",")[0].trim().replace(/["']/g, "").toLowerCase()));
    for (const p of fontVars) for (const src of [rootS, shellS]) { const val = src.getPropertyValue(p).trim(); if (val) allowed.add(val.split(",")[0].trim().replace(/["']/g, "").toLowerCase()); }
    const UA_FALLBACK = /^(times|times new roman|serif|arial|helvetica|courier|courier new)$/i;
    const fontSeen = new Set();
    for (const el of allEls()) {
      if (!visible(el)) continue;
      const s = cs(el); const r = el.getBoundingClientRect();
      // 7a hairlines at fractional device pixels
      const bw = [s.borderTopWidth, s.borderBottomWidth, s.borderLeftWidth, s.borderRightWidth].map(parseFloat);
      const hair = (r.height <= 1.01 && r.width > 8) || (r.width <= 1.01 && r.height > 8);
      if (hair || (bw.some((b) => b > 0 && b <= 1) && /solid/.test(s.borderStyle))) {
        const edges = hair ? (r.height <= 1.01 ? [r.top] : [r.left]) : [r.left, r.top, r.right, r.bottom];
        const frac = edges.map((e) => Math.abs(e * dsf - Math.round(e * dsf))).filter((f) => f > 0.05);
        if (frac.length && (hair || frac.length >= 2)) out.push(v(7, "hairline-fractional", "info", el, `${hair ? "1px rule" : "1px border"} at fractional device pixels (x${dsf}: ${edges.map((e) => r2(e * dsf)).join(", ")})`, { dsf }));
      }
      // 7c child corner bleeding past a rounded parent that does not clip
      const pr = parseFloat(s.borderTopLeftRadius);
      if (pr >= 4 && s.overflowX === "visible") {
        for (const k of el.children) {
          const ks = cs(k); const bg = parseColor(ks.backgroundColor);
          if (!bg || bg[3] < 0.3 || !visible(k)) continue;
          const kr = k.getBoundingClientRect(); const bwL = parseFloat(s.borderLeftWidth) || 0, bwT = parseFloat(s.borderTopWidth) || 0;
          const corners = [["TopLeft", kr.left - r.left - bwL < 1 && kr.top - r.top - bwT < 1], ["TopRight", r.right - kr.right - bwL < 1 && kr.top - r.top - bwT < 1], ["BottomLeft", kr.left - r.left - bwL < 1 && r.bottom - kr.bottom - bwT < 1], ["BottomRight", r.right - kr.right - bwL < 1 && r.bottom - kr.bottom - bwT < 1]];
          for (const [c, touches] of corners) {
            if (!touches) continue;
            const pR = parseFloat(s[`border${c}Radius`]); const kR = parseFloat(ks[`border${c}Radius`]);
            if (pR >= 4 && kR < pR - bwL - 1.5) { out.push(v(7, "corner-bleed", "S3", k, `child's ${c} corner (radius ${kR}px) pokes past the parent's ${pR}px rounded corner (parent does not clip)`, { parentRadius: pR, childRadius: kR, parent: sig(el) })); break; }
          }
        }
      }
      // 7d font family resolves to an intended face
      if (ownText(el)) {
        const first = s.fontFamily.split(",")[0].trim().replace(/["']/g, "").toLowerCase();
        if (!allowed.has(first) && UA_FALLBACK.test(first) && !fontSeen.has(first + part(el))) {
          fontSeen.add(first + part(el));
          out.push(v(7, "font-fallback", "S2", el, `font-family resolves to "${first}" (shell uses ${[...allowed].slice(0, 3).join(", ")})`, { fontFamily: s.fontFamily }));
        }
      }
      // 7e unstyled UA defaults
      if (el.tagName === "SELECT" && (s.webkitAppearance === "menulist" || s.appearance === "auto" || s.appearance === "menulist")) out.push(v(7, "ua-select", "S2", el, `default <select> look (appearance ${s.appearance || s.webkitAppearance})`));
      if (el.tagName === "SUMMARY") {
        const m = cs(el, "::marker"); const disp = s.display;
        const markerShown = disp === "list-item" && s.listStyleType !== "none" && (m.content !== "none" && m.content !== '""') && parseFloat(m.fontSize || "1") > 0;
        const wk = cs(el, "::-webkit-details-marker"); const wkShown = wk && wk.display !== "none" && disp !== "list-item" ? false : false;
        if (markerShown || wkShown) out.push(v(7, "ua-details-marker", "S2", el, "default disclosure triangle on <summary> (display:list-item, marker not hidden)", { display: disp, listStyleType: s.listStyleType }));
      }
      if (el.tagName === "BUTTON" && /outset|inset/.test(s.borderTopStyle) && parseFloat(s.borderTopWidth) >= 1) out.push(v(7, "ua-button", "S2", el, `default button border (${s.borderTopStyle} ${s.borderTopWidth})`));
      if (el.tagName === "BUTTON" && /rgb\((239|240), (239|240), (239|240)\)/.test(s.backgroundColor) && /rgb\(0, 0, 0\)|rgb\(118, 118, 118\)/.test(s.borderTopColor) && parseFloat(s.borderTopWidth) >= 1) out.push(v(7, "ua-button", "S2", el, "default ButtonFace button background/border"));
    }
    return out;
  }
  /** Focus ring of the focused element: visible, unclipped, not the UA default colour. */
  function focusRet(el, s, r, ow, shadow) {
    return { sig: sig(el), sel: sel(el), rect: rectOf(r), ring: rectOf(r), hasRing: true, ow, shadow: String(shadow).slice(0, 80), clipped: 0, visible: visible(el, { allowInert: true }), uaColor: false, pseudo: true, outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, focusVisible: el.matches(":focus-visible") };
  }
  function focusState() {
    const el = document.activeElement; if (!el || el === document.body || el === document.documentElement) return { none: true };
    if (el.tagName === "IFRAME") return { iframe: true, sig: sig(el) };
    const s = cs(el); const r = el.getBoundingClientRect();
    const ow = s.outlineStyle !== "none" ? parseFloat(s.outlineWidth) || (s.outlineStyle === "auto" ? 3 : 0) : 0;
    const off = parseFloat(s.outlineOffset) || 0;
    let shadow = s.boxShadow && s.boxShadow !== "none";
    // Rings drawn on a pseudo-element (outline or shadow on ::before/::after, e.g. the lamp rail) count as rings.
    for (const pe of ["::before", "::after"]) {
      const p = getComputedStyle(el, pe); if (!p || p.content === "none" || p.display === "none") continue;
      if (p.outlineStyle !== "none" && parseFloat(p.outlineWidth) > 0) { shadow = shadow || `${pe} outline ${p.outlineWidth}`; }
      else if (p.boxShadow && p.boxShadow !== "none") { shadow = shadow || `${pe} ${p.boxShadow}`; }
    }
    if (shadow && typeof shadow === "string" && shadow.startsWith("::")) return focusRet(el, s, r, ow, shadow);
    let spread = 0; if (shadow) { const m = s.boxShadow.match(/(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px/); if (m) spread = Math.max(0, parseFloat(m[4])); }
    const ext = ow ? off + ow : spread;
    const ring = { x: r.left - ext, y: r.top - ext, w: r.width + 2 * ext, h: r.height + 2 * ext };
    const c = ancestorClip(el); const vis = visible(el, { allowInert: true });
    let clipped = 0;
    if (c && ext > 0) clipped = Math.max(ring.x < c.x - 0.5 ? c.x - ring.x : 0, ring.y < c.y - 0.5 ? c.y - ring.y : 0, ring.x + ring.w > c.x + c.w + 0.5 ? ring.x + ring.w - c.x - c.w : 0, ring.y + ring.h > c.y + c.h + 0.5 ? ring.y + ring.h - c.y - c.h : 0);
    const uaColor = s.outlineStyle === "auto" || /-webkit-focus-ring-color/.test(s.outlineColor) || (s.outlineColor === "rgb(16, 16, 16)" && s.outlineStyle === "auto");
    return { sig: sig(el), sel: sel(el), rect: rectOf(r), ring: rectOf({ left: ring.x, top: ring.y, width: ring.w, height: ring.h }), hasRing: ow > 0 || shadow || false, ow, shadow: shadow ? s.boxShadow.slice(0, 80) : "", clipped: r2(clipped), uaColor, outline: `${s.outlineStyle} ${s.outlineWidth} ${s.outlineColor}`, visible: vis, focusVisible: el.matches(":focus-visible") };
  }

  // ---------- 8. hit targets
  function enlarged(el, r) {
    let x0 = r.left, y0 = r.top, x1 = r.right, y1 = r.bottom;
    for (const p of ["::before", "::after"]) {
      const ps = cs(el, p); if (ps.content === "none" || ps.position !== "absolute") continue;
      const t = parseFloat(ps.top), l = parseFloat(ps.left), rr = parseFloat(ps.right), b = parseFloat(ps.bottom);
      if (t < 0) y0 = Math.min(y0, r.top + t); if (l < 0) x0 = Math.min(x0, r.left + l); if (rr < 0) x1 = Math.max(x1, r.right - rr); if (b < 0) y1 = Math.max(y1, r.bottom - b);
    }
    return { w: x1 - x0, h: y1 - y0 };
  }
  /** WCAG 2.5.8 spacing exception: a 24px circle on the target's centre meets no other target's 24px circle. */
  let targetCentres = null;
  function spaced(el, r) {
    if (!targetCentres) targetCentres = [...document.querySelectorAll(INTERACTIVE)].filter((e) => isInteractive(e) && visible(e)).map((e) => { const q = e.getBoundingClientRect(); return { e, x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return !targetCentres.some((t) => t.e !== el && !t.e.contains(el) && !el.contains(t.e) && Math.hypot(t.x - cx, t.y - cy) < 24);
  }
  function checkTargets() {
    targetCentres = null;
    const out = [];
    for (const el of document.querySelectorAll(INTERACTIVE)) {
      if (!isInteractive(el) || !visible(el)) continue;
      if (el.matches('input[type=checkbox], input[type=radio]') && el.closest("label")) continue;
      if (el.tagName === "A" && el.closest("p, li") && cs(el).display === "inline") continue; // inline link in text (WCAG exception)
      const r = el.getBoundingClientRect(); const e = enlarged(el, r);
      const w = Math.max(r.width, e.w), h = Math.max(r.height, e.h);
      const handle = el.matches("[role=separator], [role=slider]") && Math.max(w, h) >= 100; // resize handles: long and thin by design
      if ((w < 24 - 0.01 || h < 24 - 0.01) && !(w >= 16 && h >= 16 && spaced(el, r))) out.push(v(8, "target-under-24", (w < 16 || h < 16) && !handle ? "S2" : "S3", el, `hit target ${r2(w)}x${r2(h)}px (< 24)`, { w: r2(w), h: r2(h) }));
      else if (w < 32 || h < 32) out.push(v(8, "target-under-32", "info", el, `hit target ${r2(w)}x${r2(h)}px (< 32, info)`, { w: r2(w), h: r2(h) }));
    }
    return out;
  }

  // ---------- 9. colours used, for leakage (resolved in report.mjs) + the active tokens
  function tokens() {
    const names = new Set();
    for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; } const walk = (rs) => { for (const r of rs) { if (r.cssRules) walk(r.cssRules); if (!r.style) continue; for (const p of r.style) if (p.startsWith("--")) names.add(p); } }; walk(rules); }
    const host = document.querySelector("[data-frame] .shell, .shell") || document.body;
    const probe = document.createElement("div"); probe.style.cssText = "position:absolute;width:0;height:0;visibility:hidden"; host.appendChild(probe);
    const outT = {};
    for (const n of names) {
      probe.style.backgroundColor = ""; probe.style.backgroundColor = `var(${n})`;
      const c = cs(probe).backgroundColor; if (c && c !== "rgba(0, 0, 0, 0)" && probe.style.backgroundColor) outT[n] = c;
    }
    probe.remove();
    return outT;
  }
  function palette() {
    const out = [];
    for (const el of allEls()) {
      if (!visible(el)) continue;
      const s = cs(el); const r = el.getBoundingClientRect(); const area = r.width * r.height;
      const bg = s.backgroundColor;
      const bgc = parseColor(bg);
      if (bgc && bgc[3] > 0.5 && area >= 1500) out.push({ sig: sig(el), sel: sel(el), prop: "bg", color: bg, area: Math.round(area), rect: rectOf(r) });
      if (ownText(el)) out.push({ sig: sig(el), sel: sel(el), prop: "fg", color: s.color, area: Math.round(area), rect: rectOf(r) });
      if (out.length > 1500) break;
    }
    return out;
  }

  // ---------- 12. motion
  function checkMotion({ reduced }) {
    const out = [];
    if (reduced && document.getAnimations) {
      for (const a of document.getAnimations()) {
        if (a.playState !== "running") continue;
        const t = a.effect && a.effect.getTiming ? a.effect.getTiming() : {}; const dur = typeof t.duration === "number" ? t.duration : 0;
        if (dur <= 1) continue;
        const target = a.effect && a.effect.target;
        if (target && !visible(target, { allowInert: true })) continue;
        out.push(v(12, "running-animation", "S3", target || null, `animation "${a.animationName || a.transitionProperty || a.id || "?"}" (${dur}ms${t.iterations === Infinity ? ", infinite" : ""}) still running with reduced motion`, { name: a.animationName || a.transitionProperty || "", dur, infinite: t.iterations === Infinity }));
      }
    }
    for (const ov of document.querySelectorAll(OVERLAY)) {
      if (!visible(ov, { allowInert: true }) && effOpacity(ov) >= 0.05) continue;
      const r = ov.getBoundingClientRect(); if (r.width < 4) continue;
      const o = effOpacity(ov);
      if (o < 0.95 && cs(ov).visibility === "visible" && !hiddenByTree(ov)) out.push(v(12, "overlay-mid-fade", o < 0.1 ? "S2" : "S3", ov, `open overlay left at opacity ${r2(o)}`, { opacity: o }));
      const tf = cs(ov).transform; if (tf && tf !== "none") { const m = tf.match(/matrix\(([^)]+)\)/); if (m) { const p = m[1].split(",").map(Number); if (Math.abs(p[0] - 1) > 0.01 || Math.abs(p[3] - 1) > 0.01) out.push(v(12, "overlay-mid-transform", "S3", ov, `open overlay left mid-transform (${tf})`, { transform: tf })); } }
    }
    return out;
  }

  function state() {
    const de = document.documentElement; const frameEl = document.querySelector("[data-frame]");
    return {
      pack: de.getAttribute("data-theme-pack") || frameEl?.getAttribute("data-theme-pack") || "", frame: de.getAttribute("data-frame") || "",
      scheme: de.classList.contains("dark") || cs(de).colorScheme.includes("dark") && !cs(de).colorScheme.includes("light") ? "dark" : "light",
      colorScheme: cs(de).colorScheme, accent: de.getAttribute("data-accent") || "", density: de.getAttribute("data-density") || "",
      motion: de.getAttribute("data-motion") || "", transparency: de.getAttribute("data-transparency") || "", contrast: de.getAttribute("data-contrast") || "",
      material: document.querySelector("[data-material]")?.getAttribute("data-material") || "", textScale: de.style.getPropertyValue("--text-scale") || cs(de).getPropertyValue("--text-scale").trim(),
      w: W(), h: H(), dpr: devicePixelRatio, bodyBg: cs(document.body).backgroundColor, url: location.pathname + location.hash,
    };
  }

  function run(opts = {}) {
    const which = opts.checks || [1, 2, 3, 5, 6, 7, 8, 12];
    const res = { violations: [], errors: [] };
    const table = { 1: checkOverflow, 2: checkClip, 3: checkTraffic, 5: checkOverlap, 6: checkAlign, 7: () => checkRender(opts.dsf || devicePixelRatio || 1), 8: checkTargets, 12: () => checkMotion({ reduced: !!opts.reduced }) };
    for (const c of which) { if (!table[c]) continue; try { res.violations.push(...table[c]()); } catch (e) { res.errors.push(`check ${c}: ${String(e && e.stack || e).slice(0, 300)}`); } }
    return res;
  }
  window.__gate = { run, collectText, palette, tokens, focusState, state, sig, sel, trafficZone, OVERLAY, INTERACTIVE };
})();
