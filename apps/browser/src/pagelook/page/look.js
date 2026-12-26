// The page side of "Change how it looks" (Labs, `labsPageLook`): one classic script, run in a page on this computer through `host.webview`
// eval. The person presses a part, and a small card beside it has what can be changed of its look: colors, the size of its text, the room
// inside and between, its corners. Each change is made in the page's own style rule, so every part that looks this way changes with it,
// as it will once it is written. Keep hands the values over (../live has them written into the style sheet); Esc puts all back.
//
// Only a rule that stands in a file of the page's own is changed: never one of a package, one from elsewhere, or a style on the element.
//
// `ask.do`: "start" ({ x, y } begins with the part there; { color }), "take", "undo" ({ n }), "say" ({ n, text, act }), "stop".
//
// Loaded as text (`?raw`) and evaluated: one expression, a function of the ask and of ../../onpage/stage.js.
((ask, stage) => {
  const KEY = "__miniLook", SETTLE_MS = 2500;
  if (ask.do !== "start") return window[KEY] ? window[KEY](ask) : null;
  const there = window[KEY]?.({ ...ask, do: "at" });
  if (there?.live) return there;

  const queue = [], acts = [], made = new Map();
  let open = null, n = 0, off = false;
  const layer = stage(ask.color || "Highlight", { idle: "Press a part to change how it looks", done: () => stop(), act: (k) => { acts.push(k); } });

  // ---------------------------------------------------------------- the page's rules
  /** Where a sheet comes from: a name to look for in the workspace. "" when the page does not say; null for one that is not the person's. */
  const fileOf = (sheet) => {
    const node = sheet.ownerNode, id = node?.getAttribute?.("data-vite-dev-id") || "";
    let file = id;
    if (!file && sheet.href) { const u = new URL(sheet.href, location.href); if (u.origin !== location.origin) return null; file = decodeURIComponent(u.pathname); }
    if (!file) {
      const m = /sourceMappingURL=data:application\/json[^,]*;base64,([\w+/=]+)/.exec(node?.textContent || "");
      try { file = m ? String(JSON.parse(atob(m[1])).sources?.[0] || "").replace(/^webpack:\/\/[^/]*\//, "") : ""; } catch { /* the page does not say */ }
      if (!file && node?.localName === "style" && !node.attributes.length) file = decodeURIComponent(location.pathname).replace(/\/$/, "/index.html");
    }
    return /(?:^|\/)node_modules\//.test(file) ? null : file.replace(/[?#].*$/, "");
  };
  /** How narrow a selector is, as three numbers in one. */
  const weight = (sel) => {
    const s = sel.replace(/:where\([^()]*\)/g, "").replace(/:(?:is|not|has)\(([^()]*)\)/g, " $1 ").replace(/"[^"]*"/g, "");
    return (s.match(/#[\w-]+/g) || []).length * 1e6 + (s.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):(?!:)[\w-]+/g) || []).length * 1e3 + (s.match(/(?:^|[\s>+~])[a-z][\w-]*|::[\w-]+/gi) || []).length;
  };
  const partsOf = (sel) => { const out = []; let d = 0, f = 0; for (let i = 0; i < sel.length; i++) { const c = sel[i]; if (c === "(" || c === "[") d++; else if (c === ")" || c === "]") d--; else if (c === "," && !d) { out.push(sel.slice(f, i)); f = i + 1; } } out.push(sel.slice(f)); return out.map((x) => x.trim()); };
  /** The rules that draw an element as it stands, the strongest last. */
  const rulesOf = (el) => {
    const out = [];
    const walk = (list, file, media, layered) => {
      for (const r of list) {
        if (r.selectorText && r.style) {
          // How it looks under the pointer or the keys is a look of its own.
          const w = Math.max(-1, ...partsOf(r.selectorText).filter((s) => !/::|:(?:hover|focus|active|visited|target)/.test(s)).map((s) => { try { return el.matches(s) ? weight(s) : -1; } catch { return -1; } }));
          if (w >= 0) out.push({ rule: r, file, media, w: w - (layered ? 1e9 : 0), i: out.length });
        } else if (r.media && r.cssRules) { if (matchMedia(r.media.mediaText).matches) walk(r.cssRules, file, [...media, r.media.mediaText], layered); }
        else if (r.styleSheet) { if (!r.media?.mediaText || matchMedia(r.media.mediaText).matches) { const f = fileOf(r.styleSheet); if (f !== undefined) try { walk(r.styleSheet.cssRules, f, media, layered); } catch { /* from elsewhere */ } } }
        else if (r.cssRules && r.constructor?.name !== "CSSKeyframesRule") walk(r.cssRules, file, media, layered || r.constructor?.name === "CSSLayerBlockRule");
      }
    };
    for (const sheet of [...document.styleSheets, ...(document.adoptedStyleSheets || [])]) {
      if (sheet.disabled) continue;
      try { walk(sheet.cssRules, sheet.ownerNode || sheet.href ? fileOf(sheet) : "", [], false); } catch { /* from elsewhere: not readable */ }
    }
    return out.sort((a, b) => a.w - b.w || a.i - b.i);
  };

  // ---------------------------------------------------------------- classes that a tool makes (Tailwind and the like)
  const ROOM = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, 20, 24, 28, 32], SIZES = { xs: 0.75, sm: 0.875, base: 1, lg: 1.125, xl: 1.25, "2xl": 1.5, "3xl": 1.875, "4xl": 2.25, "5xl": 3, "6xl": 3.75, "7xl": 4.5, "8xl": 6, "9xl": 8 }, CORNERS = { none: 0, sm: 0.25, md: 0.375, lg: 0.5, xl: 0.75, "2xl": 1, "3xl": 1.5, full: 624 };
  const CLASS = { "font-size": /^text-(xs|sm|base|lg|[2-9]?xl)$/, padding: /^(p[xy]?)-(\d+(?:\.5)?)$/, gap: /^(gap)-(\d+(?:\.5)?)$/, "border-radius": /^rounded(?:-(none|xs|sm|md|lg|[23]?xl|full))?$/ };
  /** What a part is called where its classes only say how it looks. */
  const PARTS = { a: "Link", button: "Button", p: "Text", span: "Text", img: "Picture", li: "Line", ul: "List", ol: "List", input: "Field", label: "Label", nav: "Menu", header: "Top", footer: "Bottom", body: "Page", main: "Page" };
  let tool = null;
  /** Whether the page's look comes from such classes: rules by the handful that are one class with a step in its name. */
  const byTool = () => {
    if (tool !== null) return tool;
    let count = 0;
    const walk = (list) => { for (const r of list) { if (r.selectorText) { if (/^\.-?(?:[mp][trblxyse]?|gap|text|bg|rounded|w|h|max-w)-[\w.\\/[\]#%()-]+$/.test(r.selectorText)) count++; } else if (r.cssRules) walk(r.cssRules); if (count > 3) return; } };
    for (const sheet of document.styleSheets) try { walk(sheet.cssRules); } catch { /* from elsewhere */ }
    tool = count > 3;
    return tool;
  };
  const next = (list, now, dir) => { const i = list.indexOf(now); return i < 0 ? now : list[Math.max(0, Math.min(list.length - 1, i + dir))]; };
  /** The class one step on, and what it looks like until the tool has made it. */
  const stepClass = (prop, name, dir) => {
    const m = CLASS[prop].exec(name);
    if (prop === "font-size") { const k = next(Object.keys(SIZES), m[1], dir); return [`text-${k}`, { "font-size": `${SIZES[k]}rem` }]; }
    if (prop === "border-radius") { const k = next(Object.keys(CORNERS), m[1] === "xs" ? "none" : m[1] || "sm", dir); return [`rounded-${k}`, { "border-radius": `${CORNERS[k]}rem` }]; }
    const v = next(ROOM, ROOM.reduce((a, b) => (Math.abs(b - m[2]) < Math.abs(a - m[2]) ? b : a)), dir), rem = `${v / 4}rem`;
    return [`${m[1]}-${v}`, m[1] === "gap" ? { gap: rem } : { ...(m[1] !== "py" ? { "padding-left": rem, "padding-right": rem } : {}), ...(m[1] !== "px" ? { "padding-top": rem, "padding-bottom": rem } : {}) }];
  };
  const classRows = (el) => {
    const names = [...el.classList], css = getComputedStyle(el), rows = [];
    const add = (kind, prop, label, own) => { if (own.length) rows.push({ kind, prop, label, own, first: own }); };
    // A color is one by what it does: "text-lg" and "text-center" begin like "text-white".
    const color = (prop, lead) => names.filter((c) => c.startsWith(lead) && !/^(?:text-(?:xs|sm|base|lg|[2-9]?xl|left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|opacity)|bg-(?:gradient|linear|radial|none|cover|contain|center|fixed|no-repeat|repeat|opacity|clip|origin|blend))\b/.test(c) && ruleSays(el, c, prop));
    add("color", "color", "Text", color("color", "text-"));
    add("size", "font-size", "Text size", names.filter((c) => CLASS["font-size"].test(c)));
    add("color", "background-color", "Background", color("background-color", "bg-"));
    add("size", "padding", "Room inside", names.filter((c) => CLASS.padding.test(c)));
    if (/flex|grid/.test(css.display)) add("size", "gap", "Room between", names.filter((c) => CLASS.gap.test(c)));
    add("size", "border-radius", "Corners", names.filter((c) => CLASS["border-radius"].test(c)));
    return rows;
  };
  const ruleSays = (el, name, prop) => rulesOf(el).some((r) => r.rule.selectorText === `.${CSS.escape(name)}` && r.rule.style.getPropertyValue(prop));

  // ---------------------------------------------------------------- what can be changed of a part
  const seen = (c) => { const m = /^rgba?\(([^)]*)\)/.exec(c); return m?.[1].split(/[\s,/]+/).filter(Boolean)[3] !== "0"; };
  const hex = (c) => { if (c[0] === "#") return c; const m = /^rgba?\((\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c); return m ? `#${[m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("")}` : "#000000"; };
  const ROUND = 500;
  const look = (el) => {
    if (byTool()) { const rows = classRows(el); if (rows.length) return rows; }
    const css = getComputedStyle(el), rules = rulesOf(el), words = [...el.childNodes].some((c) => c.nodeType === 3 && c.data.trim());
    const box = seen(css.backgroundColor) || css.backgroundImage !== "none" || parseFloat(css.borderTopWidth) > 0, img = el.localName === "img", inline = css.display === "inline";
    /** A rule of the person's own to put a value in that no rule says yet: the narrowest, and never one for the whole page. */
    const home = rules.findLast((r) => r.file !== null && /[.#[]/.test(r.rule.selectorText)) || rules.findLast((r) => r.file !== null && !/^(?::root|html|body|\*)(?:\s*,|$)/.test(r.rule.selectorText));
    const at = (prop) => {
      if (el.style.getPropertyValue(prop)) return null;
      const said = rules.filter((r) => r.rule.style.getPropertyValue(prop)), won = said.findLast((r) => r.rule.style.getPropertyPriority(prop)) || said.at(-1);
      // Half of it said by itself, as `padding-left`: the whole would undo that.
      if (!won && prop === "padding" && rules.some((r) => /padding-/.test(r.rule.style.cssText))) return null;
      return won ? (won.file === null ? null : won) : home || null;
    };
    const rows = [];
    const add = (kind, prop, label) => { const to = at(prop); if (to) rows.push({ kind, prop, label, to }); };
    if (words) { add("color", "color", "Text"); add("size", "font-size", "Text size"); }
    if (!img && !inline && (box || !words)) add("color", "background-color", "Background");
    if (box && !img) add("size", "padding", "Room inside");
    if (/flex|grid/.test(css.display) && el.children.length > 1) add("size", "gap", "Room between");
    if (box || img) add("size", "border-radius", "Corners");
    return rows;
  };

  // ---------------------------------------------------------------- numbers
  const STEP = { "font-size": (v) => (v < 20 ? 1 : v < 40 ? 2 : 4), padding: (v) => (v < 24 ? 2 : 4), gap: (v) => (v < 24 ? 2 : 4), "border-radius": (v) => (v < 24 ? 2 : 4) };
  /** The value in px, with the unit it is written in. Null for one that is reckoned (`calc`, `clamp`, a name): the page's own px then. */
  const tokens = (el, row) => {
    const css = getComputedStyle(el), raw = row.to ? row.to.rule.style.getPropertyValue(row.prop).trim() : "", em = parseFloat(row.prop === "font-size" ? getComputedStyle(el.parentElement || el).fontSize : css.fontSize), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const read = (s) => { const all = s.split(/\s+/).map((t) => { const m = /^([\d.]+)(px|rem|em)?$/.exec(t); return m && (m[2] || +m[1] === 0) ? { px: +m[1] * (m[2] === "rem" ? rem : m[2] === "em" ? em : 1), unit: m[2] || "px", by: m[2] === "rem" ? rem : m[2] === "em" ? em : 1 } : null; }); return all.every(Boolean) && all.length ? all : null; };
    const told = row.prop === "gap" ? css.gap.replace(/normal/g, "0px") : row.prop === "border-radius" ? css.borderTopLeftRadius.split(" ")[0] : css.getPropertyValue(row.prop);
    return (raw && read(raw)) || read(told) || [{ px: 0, unit: "px", by: 1 }];
  };
  const text = (t) => { const v = Math.round((t.px / t.by) * 1000) / 1000; return v ? `${v}${t.unit}` : "0"; };
  const step = (el, row, dir) => {
    const all = tokens(el, row), low = row.prop === "font-size" ? 6 : 0, zero = all.every((t) => !t.px), half = Math.min(el.offsetWidth, el.offsetHeight) / 2;
    if (row.prop === "border-radius" && dir < 0 && all[0].px >= ROUND) return `${Math.max(0, Math.round(half) - 2)}px`;
    if (row.prop === "border-radius" && dir > 0 && all[0].px + 2 >= half && all.length === 1) return `${ROUND * 2 - 1}px`;
    // What is nothing stays nothing while the others grow: "0 0 12px" is room under it only.
    return all.map((t) => (t.px || zero ? text({ ...t, px: Math.max(low, Math.round((t.px + dir * STEP[row.prop](dir < 0 ? t.px - 1 : t.px)) * 4) / 4) }) : "0")).join(" ");
  };
  const shown = (el, row) => {
    const all = tokens(el, row);
    if (row.prop === "border-radius" && all[0].px >= ROUND) return "Round";
    const px = all.map((t) => Math.round(t.px));
    return new Set(px).size === 1 ? String(px[0]) : px.join(" ");
  };
  /** The colors the page is made of: those it has names for, then those it uses most. */
  const palette = () => {
    const out = new Map(), probe = document.createElement("i");
    layer.root.append(probe);
    const real = (v) => { probe.style.color = ""; probe.style.color = v; return probe.style.color ? getComputedStyle(probe).color : ""; };
    for (const sheet of document.styleSheets) {
      let rules = [];
      try { rules = [...sheet.cssRules]; } catch { /* from elsewhere */ }
      for (const r of rules) if (/^(?::root|html)(?:\s*,|$)/.test(r.selectorText || "")) for (const p of r.style) if (p.startsWith("--") && out.size < 8) {
        const v = getComputedStyle(document.documentElement).getPropertyValue(p).trim(), c = v && !/^[\d.]/.test(v) ? real(v) : "";
        if (c && seen(c) && ![...out.values()].some((o) => o.color === c)) out.set(p, { value: `var(${p})`, color: c, name: p.slice(2).replace(/-/g, " ") });
      }
    }
    const used = new Map(), made = new Map();
    for (const e of [document.documentElement, document.body, ...document.body.querySelectorAll("*")].slice(0, 1500)) { const s = getComputedStyle(e); for (const c of [s.color, s.backgroundColor]) if (seen(c)) used.set(c, (used.get(c) || 0) + 1); if (byTool()) for (const k of e.classList) { const m = /^(text|bg)-((?:[a-z]+-)*[a-z]+(?:-\d{2,3})?)$/.exec(k); if (m) { const c = m[1] === "bg" ? s.backgroundColor : s.color; if (!made.has(c) && seen(c) && ruleSays(e, k, m[1] === "bg" ? "background-color" : "color")) made.set(c, m[2]); } } }
    for (const [c] of [...used].sort((a, b) => b[1] - a[1])) if (out.size < 12 && ![...out.values()].some((o) => o.color === c)) out.set(c, { value: hex(c), color: c, name: (made.get(c) || hex(c)).replace(/-/g, " "), made: made.get(c) });
    probe.remove();
    return [...out.values()];
  };

  // ---------------------------------------------------------------- the card
  const FONT = "font:500 13px/1.3 system-ui,sans-serif", LINE = "display:flex;align-items:center;gap:8px;min-height:32px";
  const make = (tag, style, words) => { const e = document.createElement(tag); e.style.cssText = `all:initial;box-sizing:border-box;color:#fff;${FONT};${style}`; if (words) e.textContent = words; return e; };
  const button = (label, style, go) => { const b = make("button", `cursor:pointer;border-radius:8px;background:rgba(255,255,255,.14);${style}`); b.type = "button"; b.setAttribute("aria-label", label); b.addEventListener("click", go); b.addEventListener("focus", () => { b.style.outline = b.matches(":focus-visible") ? "2px solid #fff" : ""; }); b.addEventListener("blur", () => { b.style.outline = ""; }); return b; };
  const place = () => {
    const { el, card } = open, r = el.getBoundingClientRect(), w = card.offsetWidth, h = card.offsetHeight, gap = 12;
    layer.mark(r, true);
    const under = r.bottom + gap + h < innerHeight - 8, over = r.top - gap - h > 8, side = r.right + gap + w < innerWidth - 8;
    card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, side && !under && !over ? r.right + gap : r.left))}px`;
    card.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, under ? r.bottom + gap : over ? r.top - gap - h : r.top))}px`;
  };
  /** The part and those beside it that are drawn by the same code, as far as the page shows. */
  const alike = (el, names) => [...(el.parentElement?.children || [el])].filter((e) => e.localName === el.localName && names.every((k) => e.classList.contains(k)));
  const dress = (row, css) => { for (const e of alike(open.el, row.first)) { if (!open.inline.has(e)) open.inline.set(e, e.getAttribute("style")); for (const [k, v] of Object.entries(css)) e.style.setProperty(k, v, "important"); } };
  const swap = (from, to) => { const first = [...open.swaps].find(([, now]) => now === from)?.[0] ?? from; if (first === to) open.swaps.delete(first); else open.swaps.set(first, to); };
  const press = (row, dir) => {
    if (row.to) { set(row, step(open.el, row, dir)); return; }
    row.own = row.own.map((name) => { const [to, css] = stepClass(row.prop, name, dir); swap(name, to); dress(row, css); return to; });
  };
  const paint = (row, c) => {
    if (row.to) { set(row, c.value); return; }
    const lead = row.prop === "color" ? "text" : "bg", to = `${lead}-${c.made || `[${hex(c.color)}]`}`;
    row.own = row.own.map((name) => { swap(name, to); return to; });
    dress(row, { [row.prop]: c.color });
  };
  const set = (row, value) => {
    const { rule } = row.to;
    if (!open.was.has(rule)) open.was.set(rule, rule.style.cssText);
    rule.style.setProperty(row.prop, value, rule.style.getPropertyPriority(row.prop));
    open.set.set(row, value);
  };
  const bare = (inline) => { for (const [e, style] of inline) if (style === null) e.removeAttribute("style"); else e.setAttribute("style", style); };
  const back = ({ was, inline }) => { for (const [rule, text] of was) rule.style.cssText = text; bare(inline); };
  const draw = () => {
    const { el, card, rows, wide } = open, name = byTool() ? PARTS[el.localName] || (/^h\d$/.test(el.localName) ? "Title" : "Part") : [...el.classList].find((c) => !/^svelte-|^css-/.test(c)) || el.localName;
    card.replaceChildren();
    const head = make("div", LINE), title = make("span", "flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600", name.replace(/^_([A-Za-z][\w-]*?)_[\w-]{4,8}_\d+$/, "$1").replace(/[-_]+/g, " "));
    head.append(title);
    const up = el.parentElement;
    if (up && up !== document.body && up !== document.documentElement) { const b = button("The part around it", "padding:5px 10px", () => { const to = up; close(true); show(to); }); b.textContent = "Around it"; head.append(b); }
    card.append(head);
    for (const row of rows) {
      const line = make("div", LINE);
      line.append(make("span", "flex:1;color:rgba(255,255,255,.72)", row.label));
      if (row.kind === "color") {
        const now = getComputedStyle(el).getPropertyValue(row.prop), b = button(`${row.label} color`, `width:44px;height:24px;border-radius:7px;background:${seen(now) ? now : "transparent"};box-shadow:inset 0 0 0 1.5px rgba(255,255,255,.5)`, () => { open.wide = wide === row ? null : row; draw(); });
        b.setAttribute("aria-expanded", String(wide === row));
        line.append(b);
        card.append(line);
        if (wide === row) {
          const grid = make("div", "display:flex;flex-wrap:wrap;gap:7px;padding:2px 0 8px");
          open.colors ||= palette();
          for (const c of open.colors) { const s = button(c.name, `width:26px;height:26px;border-radius:999px;background:${c.color};box-shadow:${c.color === now ? "0 0 0 2px #1f1f22,0 0 0 4px #fff" : "inset 0 0 0 1.5px rgba(255,255,255,.35)"}`, () => { paint(row, c); draw(); }); s.title = c.name; grid.append(s); }
          const other = make("label", "cursor:pointer;padding:5px 10px;border-radius:999px;background:rgba(255,255,255,.14)", "Other"), pick = document.createElement("input");
          pick.type = "color"; pick.value = hex(now);
          pick.style.cssText = "position:absolute;width:1px;height:1px;opacity:0";
          pick.addEventListener("input", () => { paint(row, { value: pick.value, color: pick.value }); b.style.background = pick.value; });
          other.append(pick);
          grid.append(other);
          card.append(grid);
        }
      } else {
        const value = make("span", "min-width:40px;text-align:center;font-variant-numeric:tabular-nums", shown(el, row)), by = (dir) => () => { press(row, dir); value.textContent = shown(el, row); layer.mark(el.getBoundingClientRect(), true); };
        const less = button(`${row.label}: less`, "width:28px;height:28px;text-align:center;font-size:16px", by(-1)), more = button(`${row.label}: more`, "width:28px;height:28px;text-align:center;font-size:16px", by(1));
        less.textContent = "\u2212"; more.textContent = "+";
        line.append(less, value, more);
        card.append(line);
      }
    }
    const same = Math.max(0, ...rows.map((r) => { if (!r.to) return 0; try { return document.querySelectorAll(r.to.rule.selectorText).length; } catch { return 0; } })), foot = make("div", `${LINE};margin-top:4px`);
    foot.append(make("span", "flex:1;color:rgba(255,255,255,.72);font-size:12px", !rows.length ? "Its look isn't in a style sheet of yours" : same > 1 ? `Changes all ${same} like it` : ""));
    if (rows.length) { const k = button("Keep", "padding:7px 14px;background:#fff;color:#1f1f22;border-radius:999px;font-weight:600", () => keep()); k.textContent = "Keep"; foot.append(k); }
    card.append(foot);
    // It stays where it is while the part grows and shrinks beside it: the next press is in the same place.
    if (!open.stands) place(); else { layer.mark(el.getBoundingClientRect(), true); card.style.top = `${Math.max(8, Math.min(innerHeight - card.offsetHeight - 8, parseFloat(card.style.top)))}px`; }
    open.stands = true;
  };
  const show = (el) => {
    const card = make("div", "position:fixed;width:264px;user-select:none;-webkit-user-select:none;padding:8px 8px 8px 14px;border-radius:14px;background:#1f1f22;box-shadow:0 10px 40px rgba(0,0,0,.35);pointer-events:auto");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-label", "Change how it looks");
    open = { el, card, rows: look(el), was: new Map(), set: new Map(), all: el.getAttribute("class") || "", swaps: new Map(), inline: new Map(), wide: null, colors: null };
    layer.root.append(card);
    layer.busy("Enter keeps it · Esc puts it back");
    draw();
  };
  const close = (undo) => { if (!open) return; if (undo) back(open); open.card.remove(); open = null; layer.busy(""); layer.mark(null); };
  const keep = () => {
    if (!open) return;
    const { el, was, inline, all, swaps, set: values } = open, r = el.getBoundingClientRect(), parts = new Map();
    for (const [row, value] of values) { const p = parts.get(row.to) || []; p.push({ prop: row.prop, value }); parts.set(row.to, p); }
    close(false);
    if (!parts.size && !swaps.size) { bare(inline); return; }
    made.set(++n, { was, inline });
    queue.push({ n, x: r.left + Math.min(6, r.width / 2), y: r.top + Math.min(6, r.height / 2), parts: [...parts].map(([to, list]) => ({ selector: to.rule.selectorText, media: to.media, file: to.file || "", set: list })), ...(swaps.size ? { classes: { all, swap: [...swaps].map(([from, to]) => ({ from, to })) } } : {}) });
  };

  // ---------------------------------------------------------------- picking
  const partAt = (x, y) => {
    const el = document.elementFromPoint(x, y), svg = el?.closest?.("svg");
    return !el || el === layer.host || el === document.documentElement || el === document.body ? null : svg?.parentElement || el;
  };
  const go = (x, y) => { const el = partAt(x, y); keep(); if (el?.isConnected) show(el); };
  const ours = (e) => e.composedPath().includes(layer.host);
  const on = {
    mousemove: (e) => { if (!open) layer.mark(ours(e) ? null : partAt(e.clientX, e.clientY)?.getBoundingClientRect(), false); },
    mousedown: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); e.preventDefault(); if (e.button === 0) go(e.clientX, e.clientY); },
    click: (e) => { if (ours(e)) return; e.stopImmediatePropagation(); e.preventDefault(); },
    keydown: (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); if (open) close(true); else stop(); return; }
      // Enter on a button of the card is a press on that button.
      if (open && e.key === "Enter" && !ours(e)) { e.preventDefault(); e.stopImmediatePropagation(); keep(); }
    },
    scroll: () => { if (open) place(); else layer.mark(null); },
    resize: () => { if (open) place(); },
  };
  for (const quiet of ["pointerdown", "pointerup", "mouseup", "dblclick", "auxclick", "touchstart", "touchend"]) on[quiet] = (e) => { if (!ours(e)) e.stopImmediatePropagation(); };
  for (const k of Object.keys(on)) window.addEventListener(k, on[k], true);
  const stop = () => {
    if (off) return;
    keep();
    off = true;
    for (const k of Object.keys(on)) window.removeEventListener(k, on[k], true);
    layer.end();
  };
  window[KEY] = (a) => {
    if (a.do === "stop") stop();
    if (a.do === "at") { if (off) { layer.forget(); return null; } if (typeof a.x === "number") go(a.x, a.y); }
    if (a.do === "undo") { const was = made.get(a.n); made.delete(a.n); if (was) back(was); }
    if (a.do === "say") {
      layer.note(a.n, a.text, a.act);
      // Written: the page draws it by itself once the tool has made the classes.
      const m = made.get(a.n);
      if (m?.inline.size) setTimeout(() => { bare(m.inline); m.inline.clear(); }, SETTLE_MS);
    }
    const takes = a.do === "take" || a.do === "stop";
    return { on: !off || layer.noted(), live: !off, editing: !!open, changes: takes ? queue.splice(0) : [], acts: takes ? acts.splice(0) : [] };
  };
  if (typeof ask.x === "number") go(ask.x, ask.y);
  return { on: true, live: true, editing: !!open, changes: [], acts: [] };
})
