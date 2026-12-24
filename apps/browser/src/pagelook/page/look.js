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
  const KEY = "__miniLook";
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

  // ---------------------------------------------------------------- what can be changed of a part
  const seen = (c) => { const m = /^rgba?\(([^)]*)\)/.exec(c); return !m || m[1].split(/[\s,/]+/).filter(Boolean)[3] !== "0"; };
  const hex = (c) => { const m = /^rgba?\((\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c); return m ? `#${[m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("")}` : "#000000"; };
  const ROUND = 500;
  const look = (el) => {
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
    const css = getComputedStyle(el), raw = row.to.rule.style.getPropertyValue(row.prop).trim(), em = parseFloat(row.prop === "font-size" ? getComputedStyle(el.parentElement || el).fontSize : css.fontSize), rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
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
    const used = new Map();
    for (const e of [document.documentElement, document.body, ...document.body.querySelectorAll("*")].slice(0, 1500)) { const s = getComputedStyle(e); for (const c of [s.color, s.backgroundColor]) if (seen(c)) used.set(c, (used.get(c) || 0) + 1); }
    for (const [c] of [...used].sort((a, b) => b[1] - a[1])) if (out.size < 12 && ![...out.values()].some((o) => o.color === c)) out.set(c, { value: hex(c), color: c, name: hex(c) });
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
  const set = (row, value) => {
    const { rule } = row.to;
    if (!open.was.has(rule)) open.was.set(rule, rule.style.cssText);
    rule.style.setProperty(row.prop, value, rule.style.getPropertyPriority(row.prop));
    open.set.set(row, value);
  };
  const back = (was) => { for (const [rule, text] of was) rule.style.cssText = text; };
  const draw = () => {
    const { el, card, rows, wide } = open, name = [...el.classList].find((c) => !/^svelte-|^css-/.test(c)) || el.localName;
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
          for (const c of open.colors) { const s = button(c.name, `width:26px;height:26px;border-radius:999px;background:${c.color};box-shadow:${c.color === now ? "0 0 0 2px #1f1f22,0 0 0 4px #fff" : "inset 0 0 0 1.5px rgba(255,255,255,.35)"}`, () => { set(row, c.value); draw(); }); s.title = c.name; grid.append(s); }
          const other = make("label", "cursor:pointer;padding:5px 10px;border-radius:999px;background:rgba(255,255,255,.14)", "Other"), pick = document.createElement("input");
          pick.type = "color"; pick.value = hex(now);
          pick.style.cssText = "position:absolute;width:1px;height:1px;opacity:0";
          pick.addEventListener("input", () => { set(row, pick.value); b.style.background = pick.value; });
          other.append(pick);
          grid.append(other);
          card.append(grid);
        }
      } else {
        const value = make("span", "min-width:40px;text-align:center;font-variant-numeric:tabular-nums", shown(el, row)), by = (dir) => () => { set(row, step(el, row, dir)); value.textContent = shown(el, row); layer.mark(el.getBoundingClientRect(), true); };
        const less = button(`${row.label}: less`, "width:28px;height:28px;text-align:center;font-size:16px", by(-1)), more = button(`${row.label}: more`, "width:28px;height:28px;text-align:center;font-size:16px", by(1));
        less.textContent = "\u2212"; more.textContent = "+";
        line.append(less, value, more);
        card.append(line);
      }
    }
    const same = Math.max(0, ...rows.map((r) => { try { return document.querySelectorAll(r.to.rule.selectorText).length; } catch { return 0; } })), foot = make("div", `${LINE};margin-top:4px`);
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
    open = { el, card, rows: look(el), was: new Map(), set: new Map(), wide: null, colors: null };
    layer.root.append(card);
    layer.busy("Enter keeps it · Esc puts it back");
    draw();
  };
  const close = (undo) => { if (!open) return; if (undo) back(open.was); open.card.remove(); open = null; layer.busy(""); layer.mark(null); };
  const keep = () => {
    if (!open) return;
    const { el, was, set: values } = open, r = el.getBoundingClientRect(), parts = new Map();
    for (const [row, value] of values) { const p = parts.get(row.to) || []; p.push({ prop: row.prop, value }); parts.set(row.to, p); }
    close(false);
    if (!parts.size) return;
    made.set(++n, was);
    queue.push({ n, x: r.left + Math.min(6, r.width / 2), y: r.top + Math.min(6, r.height / 2), parts: [...parts].map(([to, list]) => ({ selector: to.rule.selectorText, media: to.media, file: to.file || "", set: list })) });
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
    if (a.do === "say") layer.note(a.n, a.text, a.act);
    const takes = a.do === "take" || a.do === "stop";
    return { on: !off || layer.noted(), live: !off, editing: !!open, changes: takes ? queue.splice(0) : [], acts: takes ? acts.splice(0) : [] };
  };
  if (typeof ask.x === "number") go(ask.x, ask.y);
  return { on: true, live: true, editing: !!open, changes: [], acts: [] };
})
