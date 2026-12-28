// The larger helpers a generated app may call (kit.ts `APP_HELPERS`): an edit form, a drag board, a month calendar, a chart, a
// filter, a table that sorts, number tiles, a meter and an Undo message. They are the parts models most often get wrong by hand, so Mini supplies tested ones
// (docs/design/builder-app-kit.md, "Blocks"). preview.ts `appPage` puts the ones a script calls (kit.ts `blocksFor`) in the page
// it builds, for the preview, the smoke run and the installed app alike. They are not kept in the app's own html, so they cost
// none of its size, and no change to an app ever sends them to the model or lets it edit them.
//
// Each is source text, added to the app's script as it stands here, so it is kept short and plain: no comments inside, no
// template strings (this file is one), no `<style` or `<script` text. Rules every block keeps:
//   - data reaches the page through textContent and setAttribute only, never as markup;
//   - calling it again redraws in place: focus (by `data-k`) and scroll stay where they were (`miniKeep`);
//   - it uses the kit's classes and variables. The few rules a block needs of its own (`mk-…`) go in once, after the kit and
//     before the app's styles (`miniCss`), so an app can still restyle them;
// Pure: no DOM at module level, no Preact.

const r = String.raw;

/** Small pieces the blocks share. Never taught to the model; their names are ones an app would not pick. */
export const BLOCK_PARTS: Readonly<Record<string, string>> = {
  miniEl: r`function miniEl(tag, cls, text, attrs) {
  const e = tag === "svg" || cls === null ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  if (cls) e.setAttribute("class", cls);
  if (text !== undefined && text !== null) e.textContent = String(text);
  for (const k in attrs) if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) e.setAttribute(k, attrs[k]);
  return e;
}`,
  miniCss: r`function miniCss(id, css) {
  if (document.getElementById("mini-css-" + id)) return;
  document.head.insertBefore(miniEl("style", "", css, { id: "mini-css-" + id }), document.head.querySelector("style[data-mini-style]"));
}`,
  miniKeep: r`function miniKeep(el, draw) {
  const a = document.activeElement, key = a && el.contains(a) ? a.getAttribute("data-k") : null, x = el.scrollLeft;
  let at = null;
  try { at = a.selectionStart; } catch {}
  draw();
  el.scrollLeft = x;
  if (key === null) return;
  const all = [...el.querySelectorAll("[data-k]")], to = all.find((n) => n.getAttribute("data-k") === key) || all[0];
  if (!to || to === document.activeElement) return;
  to.focus({ preventScroll: true });
  if (typeof at === "number") try { to.setSelectionRange(at, at); } catch {}
}`,
  miniDay: r`function miniDay(v) {
  if (typeof v === "string" && /^\d{4}-\d\d-\d\d(T[\d:.]*)?$/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}`,
  miniWide: r`function miniWide(el, s) {
  if (s.seen || typeof ResizeObserver === "undefined") return;
  s.seen = new ResizeObserver(() => requestAnimationFrame(() => { if (el.clientWidth && Math.abs(el.clientWidth - s.width) > 1) s.draw(); }));
  s.seen.observe(el);
}`,
};

/** The rules each block needs beside the kit's, as a string literal for its source. They dress a made app, not Mini. */
const css = {
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  fields: JSON.stringify('[data-mini-fields]>.label{align-content:start}[data-mini-fields]>.mk-yes{align-content:end}:root.dark [data-mini-fields]{color-scheme:dark}.dialog:has(.mk-many){width:min(600px,calc(100vw - 32px))}select.field{appearance:none;-webkit-appearance:none;padding-inline-end:32px;background:linear-gradient(45deg,transparent 50%,var(--muted) 50%) right 18px center/5px 5px no-repeat,linear-gradient(135deg,var(--muted) 50%,transparent 50%) right 13px center/5px 5px no-repeat,var(--card);text-overflow:ellipsis}select.field:dir(rtl){background-position:left 13px center,left 18px center}.mk-check{display:flex;align-items:center;gap:8px;min-height:var(--field,40px);color:var(--text);font-size:14px;cursor:pointer}.mk-check input{appearance:none;-webkit-appearance:none;display:grid;place-content:center;flex:none;width:18px;height:18px;margin:0;border:1.5px solid var(--muted);border-radius:5px;background:var(--card);cursor:pointer}.mk-check input:checked{border-color:var(--accent);background:var(--accent)}.mk-check input:checked::after{content:"";width:5px;height:9px;margin-top:-2px;border:solid var(--on-accent);border-width:0 2px 2px 0;transform:rotate(45deg)}.mk-file{display:flex;align-items:center;gap:8px;color:var(--text);font-size:14px;overflow-wrap:anywhere}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  board: JSON.stringify('.mk-lanes *{text-wrap:wrap}.mk-lanes .list,.mk-card,.mk-open{display:block}.mk-card+.mk-card{margin-top:8px}.mk-card{user-select:none;-webkit-user-select:none}.mk-card:not([data-move]){cursor:default}.mk-open{width:100%;border-radius:6px;outline-offset:0;min-height:28px;padding:0;border:0;background:none;color:inherit;font:inherit;font-weight:500;text-align:start;cursor:pointer;overflow-wrap:anywhere}.mk-open:hover{text-decoration:underline}span.mk-open{cursor:inherit;text-decoration:none}.mk-top{display:flex;align-items:center;gap:8px}.mk-top h2,.mk-foot .sub{flex:1;min-width:0;overflow-wrap:anywhere}.mk-foot{display:flex;align-items:center;gap:8px;min-height:28px}.mk-move{appearance:none;-webkit-appearance:none;flex:none;width:52px;height:28px;padding:0;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--muted);font:inherit;font-size:12px;text-align:center;text-align-last:center;cursor:pointer}.mk-move:hover{color:var(--text);border-color:var(--muted)}.mk-move option{background:var(--card);color:var(--text)}.mk-ghost{position:fixed;z-index:60;margin:0;pointer-events:none;box-shadow:0 12px 40px rgba(0,0,0,.2);list-style:none}.mk-lifted{opacity:.4}.lanes.mk-lanes{display:flex;gap:12px}.mk-lanes .lane{flex:1 0 78%}@media (min-width:761px){.lanes.mk-lanes{scroll-snap-type:none}.mk-lanes .lane{flex-basis:200px}}.mk-said{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);font-size:1px;line-height:1px;text-overflow:ellipsis;white-space:nowrap}@media (prefers-reduced-motion:no-preference){.mk-card{transition:border-color 150ms,opacity 150ms}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  month: JSON.stringify('.mk-bar{margin-bottom:12px}.mk-month{width:100%;table-layout:fixed;border-collapse:collapse}.mk-month th{padding:0 8px 8px;color:var(--muted);font-size:12px;font-weight:500;text-align:start}.mk-month td{height:104px;padding:4px;border:1px solid var(--border);vertical-align:top;overflow:hidden}.mk-month td[data-day]:hover{background:var(--accent-soft)}.mk-num{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;padding:0 4px;border:0;border-radius:999px;background:none;color:var(--text);font:inherit;font-size:12px}button.mk-num,button.mk-item,.mk-month td[data-day]{cursor:pointer}button.mk-num:hover{background:var(--accent-soft)}.mk-out .mk-num{color:var(--muted)}.mk-num.mk-now{background:var(--accent);color:var(--on-accent);font-weight:600}.mk-item{display:block;width:100%;min-height:28px;margin-top:2px;padding:4px 8px;border:0;border-radius:6px;background:var(--accent-soft);color:var(--text);font:inherit;font-size:12px;line-height:20px;text-align:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}button.mk-item:hover{box-shadow:inset 0 0 0 1px var(--accent)}.mk-item.mk-on{background:none;box-shadow:inset 0 0 0 1px var(--border);color:var(--muted)}.mk-item.mk-more{background:none;color:var(--muted)}.mk-agenda{display:grid;gap:16px}.mk-item{text-wrap:wrap}.mk-agenda .mk-item{margin-top:4px;padding:8px 12px;font-size:14px;white-space:normal;overflow-wrap:anywhere}.mk-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);font-size:1px;line-height:1px;text-overflow:ellipsis;white-space:nowrap}:dir(rtl)>.mk-turn svg{transform:scaleX(-1)}@media (forced-colors:active){.mk-num.mk-now,.mk-item{outline:1px solid}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  chart: JSON.stringify('.mk-chart{position:relative;min-width:0}.mk-name{text-wrap:wrap}.mk-chart svg{display:block;width:100%;height:220px;overflow:visible;direction:ltr;border-radius:6px;touch-action:pan-y}.mk-chart svg:focus{outline:none}.mk-chart svg:focus-visible{outline:2px solid var(--accent);outline-offset:4px}.mk-chart text{fill:var(--muted);font-size:11px}.mk-grid{stroke:var(--border)}.mk-bar1{fill:var(--accent);transition:opacity 150ms}.mk-dim .mk-bar1:not(.mk-on){opacity:.45}.mk-line{fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.mk-area{fill:var(--accent-soft)}.mk-dot{fill:var(--accent);stroke:var(--card);stroke-width:2}.mk-tip{position:absolute;top:0;left:0;z-index:5;display:grid;max-width:200px;padding:6px 10px;border-radius:8px;background:var(--text);color:var(--page);font-size:12px;line-height:1.4;pointer-events:none;overflow-wrap:anywhere}.mk-tip strong{font-size:14px;font-variant-numeric:tabular-nums}.mk-split{display:flex;gap:2px;height:20px;margin-bottom:12px;border-radius:6px;overflow:hidden}.mk-split i,.mk-key,.mk-track i{display:block;min-width:3px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent)}.mk-key{flex:none;width:12px;height:12px;border-radius:4px}.mk-parts{display:grid;gap:8px}.mk-parts li{display:flex;align-items:center;gap:8px}.mk-parts li>.sub{min-width:40px;text-align:end}.mk-parts .mk-name{flex:1;min-width:0;overflow-wrap:anywhere}.mk-rows{display:grid;gap:10px}.mk-rows li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}.mk-rows .mk-name{min-width:0;overflow-wrap:anywhere}.mk-track{grid-column:1/-1;height:10px;border-radius:4px;background:var(--accent-soft)}.mk-track i{height:100%;border-start-end-radius:4px;border-end-end-radius:4px;background:var(--accent)}@media (forced-colors:active){.mk-bar1,.mk-dot{fill:CanvasText}.mk-line{stroke:CanvasText}.mk-split i,.mk-key,.mk-track i{forced-color-adjust:none;border:1px solid CanvasText}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  picker: JSON.stringify('.mk-pick{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;padding:3px;border:1px solid var(--border);border-radius:10px;background:var(--card)}.mk-pick button{min-height:calc(var(--control,36px) - 8px);padding:0 12px;border:0;border-radius:7px;background:none;color:var(--muted);font:inherit;font-weight:500;cursor:pointer;transition:background-color 150ms,color 150ms}.mk-pick button:hover{color:var(--text)}.mk-pick button[aria-checked=true]{background:var(--accent-soft);color:var(--accent)}@media (forced-colors:active){.mk-pick button[aria-checked=true]{outline:2px solid Highlight}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  sheet: JSON.stringify('.mk-sheet th[aria-sort]{padding:0}.mk-sheet th button{display:flex;align-items:center;gap:4px;width:100%;min-height:var(--control,36px);padding:0 12px;border:0;border-radius:6px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}.mk-sheet th button:hover,.mk-sheet th[aria-sort$=ending] button{color:var(--text)}.mk-sheet th button::after{content:"\\2191";opacity:0}.mk-sheet th[aria-sort$=ending] button::after{opacity:1}.mk-sheet th[aria-sort=descending] button::after{content:"\\2193"}.mk-sheet th button:hover::after{opacity:.6}.mk-sheet th.cell-number button{justify-content:flex-end}.mk-sheet th button:focus-visible,.mk-go:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}.mk-sheet td{overflow-wrap:anywhere}.mk-sheet tbody tr:hover{background:var(--accent-soft)}.mk-go{min-height:28px;padding:0;border:0;border-radius:6px;background:none;color:inherit;font:inherit;font-weight:500;text-align:start;cursor:pointer}.mk-go:hover{text-decoration:underline}.mk-turn{justify-content:flex-end;padding-top:12px}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  stats: JSON.stringify('.mk-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px;margin:0}.mk-stats>div{display:grid;align-content:start;gap:4px;min-width:0;padding:12px 14px;border:1px solid var(--border);border-radius:12px;background:var(--card)}.mk-stats dt{color:var(--muted);font-size:12px;overflow-wrap:anywhere}.mk-stats dd{margin:0;overflow-wrap:anywhere}.mk-stats dd:nth-child(2){font-size:22px;font-weight:600;line-height:1.25;font-variant-numeric:tabular-nums}.mk-stats .sub{color:var(--muted)}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  meter: JSON.stringify('.mk-meter{display:grid;gap:6px;min-width:0}.mk-meter>div:first-child{display:flex;flex-wrap:wrap;justify-content:space-between;gap:2px 8px}.mk-meter>div:last-child{height:8px;border-radius:999px;background:var(--accent-soft);overflow:hidden}.mk-meter i{display:block;height:100%;border-radius:inherit;background:var(--accent);transform-origin:left;transition:transform 200ms}.mk-meter:dir(rtl) i{transform-origin:right}.mk-meter[data-full] i{background:var(--danger)}.mk-meter[data-full] .sub{color:var(--danger);font-weight:600}@media (prefers-reduced-motion:reduce){.mk-meter i{transition:none}}@media (forced-colors:active){.mk-meter>div:last-child{border:1px solid CanvasText}.mk-meter i{background:Highlight;forced-color-adjust:none}}'),
};

export const BLOCKS: Readonly<Record<string, string>> = {
  fields: r`function fields(el, tableName, values) {
  miniCss("fields", ${css.fields});
  const host = typeof mini === "undefined" ? null : mini, from = values || {}, all = [];
  const said = document.querySelector("script[data-mini-tables]"), spec = said ? JSON.parse(said.textContent) : {};
  const find = (n) => spec[Object.keys(spec).find((k) => k.toLowerCase() === String(n).trim().toLowerCase())];
  const words = (n) => n.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().trim();
  const t = find(tableName);
  if (!t) throw new Error('This app has no table called "' + tableName + '".');
  let box = [...el.children].find((n) => n.hasAttribute("data-mini-fields"));
  if (!box) el.prepend(box = miniEl("div", "form-grid whole", null, { "data-mini-fields": "" }));
  const form = el.closest("form"), foot = miniEl("p", "form-error whole", "", { role: "alert" }), nodes = [];
  if (form) form.noValidate = true;
  foot.hidden = true;
  const mark = (f, message) => {
    f.err.textContent = message;
    f.err.hidden = !message;
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
  };
  for (const name of Object.keys(t.fields)) {
    if (t.hidden && t.hidden.includes(name) && name !== t.title) continue;
    const m = /^([a-z]+)\s*(!?)\s*(?::\s*([\s\S]*?))?\s*(!?)$/i.exec(String(t.fields[name]).trim().replace(/^([a-z]+ *!?) +unique/i, "$1")) || [];
    const type = String(m[1]).toLowerCase(), more = m[3] || "", label = t.labels && t.labels[name] ? String(t.labels[name]) : words(name), had = from[name], pick = type === "choice" || type === "link";
    const need = Boolean(m[2] || m[4]) && !/^(choice|yesno|file)$/.test(type);
    if (type === "worked" || (type === "file" && !(host && host.keepFile))) continue;
    fields.count = (fields.count || 0) + 1;
    const id = "mini-field-" + fields.count, f = { name, label, type, had, file: had || null };
    const kind = { number: "number", date: "date", datetime: "datetime-local", yesno: "checkbox", email: "email", url: "url", file: "file" }[type] || "text";
    const input = f.input = miniEl(pick ? "select" : type === "long" ? "textarea" : "input", type === "yesno" ? "" : "field", null, { id, name, type: pick || type === "long" ? null : kind, step: type === "number" ? "any" : null, "data-k": "f:" + name, "aria-required": need ? "true" : null, "aria-describedby": id + "-e", placeholder: type === "list" ? "Separate with commas" : null, autocomplete: "off" });
    let value = had === null || had === undefined ? "" : Array.isArray(had) ? had.join(", ") : String(had);
    if (pick) {
      let list = more.split("|").map((o) => o.trim()).filter(Boolean).map((o) => [o, o]);
      if (type === "link") {
        const to = find(more) || { fields: {} }, title = to.fields[to.title] ? to.title : Object.keys(to.fields)[0], rows = host ? host.table(more).all() : [];
        list = rows.map((x) => [String(x.id), String(x[title] || "Untitled")]).sort((a, b) => a[1].localeCompare(b[1]));
        list.unshift(["", !rows.length ? "None yet" : need ? "Choose one" : "None"]);
      } else if (!value) value = list.length ? list[0][0] : "";
      if (!list.some((o) => o[0] === value)) list.push([value, type === "link" ? "Not there any more" : value]);
      for (const o of list) input.append(miniEl("option", "", o[1], { value: o[0] }));
    }
    if (type === "yesno") input.checked = had === true; else if (type !== "file") input.value = type === "datetime" ? value.slice(0, 16) : value;
    f.raw = () => type === "yesno" ? input.checked : type === "file" ? f.file : input.value;
    f.was = f.raw();
    f.err = miniEl("span", "form-error", "", { id: id + "-e" });
    f.err.hidden = true;
    const text = label.charAt(0).toUpperCase() + label.slice(1);
    const row = miniEl("div", "label" + (type === "long" ? " whole" : type === "yesno" ? " mk-yes" : ""));
    if (type === "yesno") {
      const line = miniEl("label", "mk-check");
      line.append(input, miniEl("span", "", text));
      row.append(line, f.err);
    } else {
      const cap = miniEl("label", "", text, { for: id });
      if (need) cap.append(miniEl("span", "", " (required)", { "aria-hidden": "true" }));
      row.append(cap, input);
      if (type === "file") {
        const line = miniEl("span", "mk-file"), what = miniEl("span", "grow", "", { role: "status" }), off = miniEl("button", "button quiet", "Remove", { type: "button", "aria-label": "Remove the " + label });
        const paint = () => {
          what.textContent = f.busy ? "Adding the file" : f.file ? f.file.name : "";
          line.hidden = !f.busy && !f.file;
          off.hidden = !f.file || f.busy;
        };
        off.addEventListener("click", () => { f.file = null; paint(); input.focus(); });
        input.addEventListener("change", async () => {
          const chosen = input.files && input.files[0];
          if (!chosen) return;
          mark(f, "");
          f.busy = true;
          paint();
          try { f.file = await host.keepFile(chosen); } catch (err) { mark(f, err.message); }
          f.busy = false;
          input.value = "";
          paint();
        });
        line.append(what, off);
        row.append(line);
        paint();
      }
      row.append(f.err);
    }
    input.addEventListener("input", () => mark(f, ""));
    all.push(f);
    nodes.push(row);
  }
  box.classList.toggle("mk-many", nodes.length > 5);
  miniKeep(el, () => box.replaceChildren(...nodes, foot));
  return {
    read: () => {
      const out = {};
      for (const f of all) {
        if (f.busy) throw new Error("Wait a moment: the " + f.label + " is still being added.");
        const v = f.raw();
        if (f.type === "file" || f.type === "yesno") out[f.name] = v;
        else if (v === f.was && f.had !== undefined) out[f.name] = f.had;
        else if (f.type === "number") out[f.name] = v !== "" ? Number(v) : f.input.validity && f.input.validity.badInput ? NaN : null;
        else if (f.type === "list") out[f.name] = v.split(/[,\n]/).map((i) => i.trim()).filter(Boolean);
        else out[f.name] = v.trim() === "" ? null : v;
      }
      return out;
    },
    focus: () => { if (all[0]) all[0].input.focus(); },
    dirty: () => all.some((f) => f.busy || f.raw() !== f.was),
    error: (message) => {
      for (const f of all) mark(f, "");
      const text = message ? String(message.message || message) : "";
      const flat = (v) => " " + v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ", line = flat(text.replace(/"[^"]*"/g, " "));
      let to = null, at = Infinity;
      for (const f of all) {
        const i = line.indexOf(flat(f.label));
        if (i >= 0 && (i < at || (i === at && f.label.length > to.label.length))) { to = f; at = i; }
      }
      foot.textContent = to ? "" : text;
      foot.hidden = Boolean(to) || !text;
      if (to) {
        mark(to, text);
        to.input.focus();
        to.input.closest(".label").scrollIntoView({ block: "nearest" });
      }
    },
  };
}`,
  board: r`function board(el, options) {
  miniCss("board", ${css.board});
  const first = !el.miniBoard, s = el.miniBoard = el.miniBoard || {}, records = options.records || [];
  const inLane = (x) => String(x[options.by] === null || x[options.by] === undefined ? "" : x[options.by]);
  const name = (x) => String((options.title ? options.title(x) : x.title || x.name) || "Untitled");
  const columns = (options.columns || []).map(String), lanes = [...new Set([...columns, ...records.map(inLane)])];
  s.can = Boolean(options.onMove);
  s.columns = columns;
  s.move = (id, to) => {
    const x = records.find((v) => String(v.id) === id);
    if (!x || !s.can || to === undefined || inLane(x) === to) return;
    if (!s.said) document.body.append(s.said = miniEl("div", "mk-said", "", { role: "status" }));
    s.said.textContent = name(x) + " moved to " + to;
    clearTimeout(s.quiet);
    s.quiet = setTimeout(() => { s.said.textContent = ""; }, 2000);
    options.onMove(x.id, to);
  };
  el.classList.add("lanes", "mk-lanes");
  miniKeep(el, () => el.replaceChildren(...lanes.map((lane) => {
    const mine = records.filter((x) => inLane(x) === lane), title = lane || "Not set";
    const part = miniEl("section", "lane", null, { "aria-label": title + ", " + mine.length, "data-lane": lane }), head = miniEl("header", "mk-top"), list = miniEl("ul", "list");
    head.append(miniEl("h2", "", title), miniEl("span", "tag", mine.length));
    for (const x of mine) {
      const id = String(x.id), li = miniEl("li", "tile mk-card", null, { "data-id": id, "data-move": s.can ? "" : null }), foot = miniEl("div", "mk-foot"), sub = options.sub ? options.sub(x) : "";
      const open = options.onOpen ? miniEl("button", "mk-open", name(x), { type: "button", "data-k": "o:" + id, "aria-keyshortcuts": s.can ? "[ ]" : null }) : miniEl("span", "mk-open", name(x));
      if (options.onOpen) open.addEventListener("click", () => options.onOpen(x.id));
      foot.append(miniEl("span", "sub", sub === null || sub === undefined ? "" : sub));
      if (s.can) {
        const to = miniEl("select", "mk-move", null, { "aria-label": "Move " + name(x) + " to", "data-k": "m:" + id });
        to.append(miniEl("option", "", "Move", { value: "", selected: "", hidden: "" }));
        for (const c of columns) if (c !== lane) to.append(miniEl("option", "", c, { value: c }));
        to.addEventListener("change", () => { const c = to.value; to.value = ""; if (c) s.move(id, c); });
        foot.append(to);
      }
      li.append(open);
      if (s.can || sub) li.append(foot);
      list.append(li);
    }
    part.append(head, mine.length ? list : miniEl("p", "sub", options.empty || "Nothing here"));
    return part;
  })));
  if (!first) return;
  let d = null, skip = false;
  const hush = (e) => e.preventDefault();
  const stop = (drop) => {
    const was = d;
    d = null;
    if (!was || !was.ghost) return;
    was.ghost.remove();
    document.removeEventListener("keydown", was.key, true);
    for (const n of el.querySelectorAll(".mk-lifted")) n.classList.remove("mk-lifted");
    for (const n of el.children) n.removeAttribute("data-over");
    skip = true;
    setTimeout(() => { skip = false; });
    if (drop && s.columns.includes(was.over)) s.move(was.id, was.over);
  };
  el.addEventListener("pointerdown", (e) => {
    const li = e.target.closest(".mk-card");
    if (!li || !s.can || e.button || e.pointerType === "touch" || e.target.closest("select")) return;
    const b = li.getBoundingClientRect();
    d = { li, id: li.getAttribute("data-id"), x: e.clientX, y: e.clientY, left: b.left, top: b.top, width: b.width };
    document.addEventListener("selectstart", hush, true);
    document.addEventListener("pointerup", () => document.removeEventListener("selectstart", hush, true), { once: true, capture: true });
  });
  el.addEventListener("pointermove", (e) => {
    if (!d) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      try { el.setPointerCapture(e.pointerId); } catch {}
      d.ghost = d.li.cloneNode(true);
      d.ghost.classList.add("mk-ghost");
      d.ghost.setAttribute("aria-hidden", "true");
      d.ghost.inert = true;
      d.ghost.style.width = d.width + "px";
      d.li.classList.add("mk-lifted");
      d.key = (k) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
      document.addEventListener("keydown", d.key, true);
      document.body.append(d.ghost);
    }
    d.ghost.style.left = d.left + e.clientX - d.x + "px";
    d.ghost.style.top = d.top + e.clientY - d.y + "px";
    const box = el.getBoundingClientRect();
    if (e.clientX > box.right - 32) el.scrollLeft += 14; else if (e.clientX < box.left + 32) el.scrollLeft -= 14;
    d.over = null;
    for (const n of el.children) {
      const b = n.getBoundingClientRect(), on = e.clientX >= b.left && e.clientX <= b.right;
      if (on) d.over = n.getAttribute("data-lane");
      n.toggleAttribute("data-over", on && s.columns.includes(d.over));
    }
  });
  el.addEventListener("pointerup", () => stop(true));
  el.addEventListener("pointercancel", () => stop(false));
  el.addEventListener("click", (e) => { if (skip) { e.preventDefault(); e.stopPropagation(); } }, true);
  el.addEventListener("keydown", (e) => {
    const li = e.target.closest(".mk-card"), step = e.key === "[" ? -1 : e.key === "]" ? 1 : 0;
    if (!li || !step || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    s.move(li.getAttribute("data-id"), s.columns[s.columns.indexOf(li.closest(".lane").getAttribute("data-lane")) + step]);
  });
}`,
  month: r`function month(el, options) {
  miniCss("month", ${css.month});
  const s = el.miniMonth = el.miniMonth || {}, at = options.at, given = at ? miniDay(typeof at === "string" && at.length === 7 ? at + "-01" : at) : "";
  if (!s.at || given !== s.given) { s.at = (given || miniDay(new Date())).slice(0, 7); s.open = ""; }
  s.given = given;
  const date = (k) => { const p = k.split("-"); return new Date(+p[0], p[1] - 1, +p[2]); };
  const add = (k, n) => { const d = date(k); d.setDate(d.getDate() + n); return miniDay(d); };
  const say = (k, how) => date(k).toLocaleDateString(undefined, how);
  const show = (to, day) => {
    const moved = to !== s.at;
    s.at = to;
    s.day = day;
    if (moved) s.open = "";
    s.draw();
    if (day) for (const n of el.querySelectorAll("button.mk-num")) if (n.getAttribute("data-k") === "d:" + day) n.focus();
    if (moved && options.onMonth) options.onMonth(to);
  };
  const items = (k, list) => {
    const few = list.length > 3 && s.open !== k ? list.slice(0, 3) : list;
    const out = few.map((x) => {
      const text = String((options.title ? options.title(x) : x.title || x.name) || "Untitled"), cls = "mk-item" + (miniDay(x[options.date]) < k ? " mk-on" : "");
      const n = options.onOpen ? miniEl("button", cls, text, { type: "button", title: text, "data-k": "i:" + k + ":" + x.id }) : miniEl("span", cls, text, { title: text });
      if (options.onOpen) n.addEventListener("click", () => options.onOpen(x.id));
      return n;
    });
    if (list.length > 3) {
      const more = miniEl("button", "mk-item mk-more", few === list ? "Show fewer" : list.length - 3 + " more", { type: "button", "aria-expanded": String(few === list), "data-k": "m:" + k });
      more.addEventListener("click", () => { s.open = s.open === k ? "" : k; s.draw(); });
      out.push(more);
    }
    return out;
  };
  s.draw = () => miniKeep(el, () => {
    s.width = el.clientWidth;
    const first = s.at + "-01", now = miniDay(new Date()), slim = s.slim = s.width > 0 && s.width < (s.slim ? 580 : 560), title = say(first, { month: "long", year: "numeric" });
    const loc = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale), week = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
    const starts = week ? week.firstDay % 7 : /^(en(?!-(GB|IE|AU|NZ))|ja|ko|he|hi|pt-BR|zh-TW)/.test(String(loc)) ? 0 : 1;
    const from = add(first, -((date(first).getDay() - starts + 7) % 7)), last = add(add(first, 32).slice(0, 7) + "-01", -1), days = new Map();
    let until = from;
    while (until <= last) until = add(until, 7);
    for (const x of [...(options.records || [])].sort((a, b) => String(a[options.date]).localeCompare(String(b[options.date])))) {
      const a = miniDay(x[options.date]), b = options.end ? miniDay(x[options.end]) : "";
      if (!a) continue;
      for (let k = a < from ? from : a; k < until && k <= (b > a ? b : a); k = add(k, 1)) days.set(k, [...(days.get(k) || []), x]);
    }
    const bar = miniEl("div", "toolbar mk-bar"), jump = (label, n, path) => {
      const b = miniEl("button", "button icon mk-turn", null, { type: "button", "aria-label": label, "data-k": label }), v = miniEl("svg", "", null, { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
      v.append(miniEl("path", null, null, { d: path }));
      b.append(v);
      b.addEventListener("click", () => show(miniDay(new Date(+s.at.slice(0, 4), s.at.slice(5) - 1 + n, 1)).slice(0, 7)));
      return b;
    }, today = miniEl("button", "button quiet", "Today", { type: "button", "data-k": "today" });
    today.addEventListener("click", () => show(now.slice(0, 7)));
    bar.append(miniEl("h2", "grow", title, { "aria-live": "polite" }), today, jump("Previous month", -1, "M10 3 5 8l5 5"), jump("Next month", 1, "m6 3 5 5-5 5"));
    const number = (k, text, tab) => {
      const n = (days.get(k) || []).length, cls = "mk-num" + (k === now ? " mk-now" : "");
      const words = say(k, { weekday: "long", month: "long", day: "numeric" }) + (k === now ? ", today" : "") + (n ? ", " + n : "");
      if (options.onDay) {
        const b = miniEl("button", cls, text, { type: "button", "aria-label": words, "aria-current": k === now ? "date" : null, "data-k": "d:" + k, tabindex: tab ? 0 : -1 });
        b.addEventListener("click", () => options.onDay(k));
        return b;
      }
      const v = miniEl("span", cls, text);
      if (k === now) v.append(miniEl("span", "mk-sr", ", today"));
      return v;
    };
    if (slim) {
      const list = miniEl("ul", "list mk-agenda", null, { "aria-label": title }), busy = [...days.keys()].filter((k) => k.slice(0, 7) === s.at).sort();
      for (const k of busy) {
        const li = miniEl("li");
        li.append(number(k, say(k, { weekday: "short", month: "short", day: "numeric" }), true), ...items(k, days.get(k)));
        list.append(li);
      }
      el.replaceChildren(bar, busy.length ? list : miniEl("p", "sub", "Nothing this month"));
      return;
    }
    const table = miniEl("table", "mk-month", null, { "aria-label": title }), top = miniEl("tr"), head = miniEl("thead"), body = miniEl("tbody");
    const on = s.day && s.day >= from && s.day < until ? s.day : now.slice(0, 7) === s.at ? now : first;
    for (let i = 0; i < 7; i++) top.append(miniEl("th", "", say(add(from, i), { weekday: "short" }), { scope: "col" }));
    head.append(top);
    for (let k = from; k < until; k = add(k, 7)) {
      const tr = miniEl("tr");
      for (let i = 0; i < 7; i++) {
        const d = add(k, i), td = miniEl("td", d.slice(0, 7) === s.at ? "" : "mk-out", null, { "data-day": options.onDay ? d : null });
        td.append(number(d, String(date(d).getDate()), d === on), ...items(d, days.get(d) || []));
        if (options.onDay) td.addEventListener("click", (e) => { if (e.target === td) options.onDay(d); });
        tr.append(td);
      }
      body.append(tr);
    }
    table.append(head, body);
    table.addEventListener("keydown", (e) => {
      const k = e.target.getAttribute("data-k") || "", side = getComputedStyle(el).direction === "rtl" ? -1 : 1, n = { ArrowLeft: -side, ArrowRight: side, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!n || k.slice(0, 2) !== "d:") return;
      e.preventDefault();
      const to = add(k.slice(2), n);
      show(to.slice(0, 7), to);
    });
    el.replaceChildren(bar, table);
  });
  s.draw();
  miniWide(el, s);
}`,
  chart: r`function chart(el, options) {
  miniCss("chart", ${css.chart});
  const s = el.miniChart = el.miniChart || {}, name = options.label || "Chart", line = options.kind === "line";
  const plain = new Intl.NumberFormat(), text = (v) => Number.isNaN(v) ? "nothing" : String(options.format ? options.format(v) : plain.format(v));
  const rows = (options.rows || []).map((x) => ({ label: String(x.label), v: x.value === null || x.value === undefined || x.value === "" ? NaN : Number(x.value) }));
  if (!s.box || s.box.parentNode !== el) el.append(s.box = miniEl("div", "mk-chart"));
  s.draw = () => miniKeep(el, () => {
    s.width = el.clientWidth;
    const real = rows.map((x) => x.v).filter((v) => !Number.isNaN(v)), put = (tag, cls, attrs, words) => { const n = miniEl(tag, null, words, attrs); if (cls) n.setAttribute("class", cls); return n; };
    if (!real.some((v) => v !== 0)) return s.box.replaceChildren(miniEl("p", "sub", "Nothing to show yet"));
    if (options.kind === "split") {
      let parts = rows.filter((x) => x.v > 0);
      const total = parts.reduce((n, x) => n + x.v, 0), share = new Intl.NumberFormat(undefined, { style: "percent" });
      if (parts.length > 6) {
        parts = [...parts].sort((a, b) => b.v - a.v);
        parts = [...parts.slice(0, 5), { label: "Other", v: parts.slice(5).reduce((n, x) => n + x.v, 0) }];
      }
      const bar = miniEl("div", "mk-split", null, { "aria-hidden": "true" }), list = miniEl("ul", "list mk-parts", null, { "aria-label": name });
      parts.forEach((x, i) => {
        const fill = "color-mix(in srgb, var(--accent) " + [100, 74, 54, 38, 24, 10][i] + "%, var(--card))", piece = miniEl("i"), key = miniEl("span", "mk-key"), li = miniEl("li");
        piece.style.flex = x.v + " 1 0";
        piece.style.background = key.style.background = fill;
        bar.append(piece);
        li.append(key, miniEl("span", "mk-name", x.label), miniEl("strong", "digits", text(x.v)), miniEl("span", "sub digits", share.format(x.v / total)));
        list.append(li);
      });
      return s.box.replaceChildren(bar, list);
    }
    const w = s.box.clientWidth || 640, h = 220, n = rows.length, longest = Math.max(...rows.map((x) => x.label.length));
    if (!line && n <= 12 && longest * 6.5 + 8 > (w - 48) / n && !real.some((v) => v < 0)) {
      const list = miniEl("ul", "list mk-rows", null, { "aria-label": name }), most = Math.max(...real);
      for (const x of rows) {
        const li = miniEl("li"), track = miniEl("span", "mk-track", null, { "aria-hidden": "true" }), fill = miniEl("i");
        fill.style.width = x.v / most * 100 + "%";
        if (x.v) track.append(fill);
        li.append(miniEl("span", "mk-name", x.label), miniEl("strong", "digits", text(x.v)), track);
        list.append(li);
      }
      return s.box.replaceChildren(list);
    }
    let lo = Math.min(...real), hi = Math.max(...real, 0);
    if (!(line && lo > hi * 0.6)) lo = Math.min(lo, 0);
    const raw = (hi - lo || Math.abs(hi) || 1) / 4, ten = Math.pow(10, Math.floor(Math.log10(raw)));
    let step = [1, 2, 2.5, 5, 10].map((v) => v * ten).find((v) => v >= raw - 1e-9);
    if (step < 1 && real.every(Number.isInteger)) step = 1;
    lo = Math.floor(lo / step + 1e-9) * step;
    const marks = [lo];
    while (marks[marks.length - 1] < hi - 1e-9) marks.push(Number((lo + step * marks.length).toFixed(10)));
    if (marks.length < 2) marks.push(lo + step);
    hi = marks[marks.length - 1];
    const left = Math.max(...marks.map((v) => text(v).length)) * 6.5 + 12, slot = (w - left - 4) / n, x = (i) => left + slot * (i + 0.5), y = (v) => 10 + (hi - v) / (hi - lo) * (h - 36);
    const svg = miniEl("svg", "", null, { viewBox: "0 0 " + w + " " + h, role: "img", tabindex: 0, "data-k": "chart", "aria-label": name + ": " + rows.slice(-60).map((v) => v.label + " " + text(v.v)).join(", ") });
    for (const v of marks) svg.append(put("line", "mk-grid", { x1: left, x2: w, y1: y(v), y2: y(v) }), put("text", "", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, text(v)));
    const short = (v) => v.length > 14 ? v.slice(0, 13) + "\u2026" : v, size = Math.min(longest, 14) * 6.2, every = Math.ceil((size * 1.5 + 8 - Math.min(size, slot) / 2) / slot);
    rows.forEach((v, i) => { if ((n - 1 - i) % every === 0) svg.append(put("text", "", { x: Math.max(size / 2, Math.min(w - short(v.label).length * 3.1, x(i))), y: h - 6, "text-anchor": "middle" }, short(v.label))); });
    const bars = [], dot = put("circle", "mk-dot", { r: 4.5 }), rule = put("line", "mk-grid", { y1: 10, y2: h - 26 }), tip = miniEl("div", "mk-tip", null, { role: "status" });
    if (line) {
      let path = "", area = "", from = -1;
      rows.forEach((v, i) => {
        if (Number.isNaN(v.v)) { from = -1; return; }
        path += (from < 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(v.v).toFixed(1);
        if (from < 0) from = i;
        if (i === n - 1 || Number.isNaN(rows[i + 1].v)) {
          if (from === i) svg.append(put("circle", "mk-dot", { r: 4.5, cx: x(i), cy: y(v.v) }));
          area += rows.slice(from, i + 1).map((q, j) => (j ? "L" : "M") + x(from + j).toFixed(1) + " " + y(q.v).toFixed(1)).join("") + "L" + x(i).toFixed(1) + " " + y(0) + "L" + x(from).toFixed(1) + " " + y(0) + "Z";
        }
      });
      svg.append(put("path", "mk-area", { d: lo > 0 ? "" : area }), put("path", "mk-line", { d: path }));
    } else rows.forEach((v, i) => {
      const wide = Math.max(1, Math.min(36, slot * 0.7)), a = x(i) - wide / 2, b = a + wide, zero = y(0), way = v.v < 0 ? -1 : 1, end = way > 0 ? Math.min(y(v.v), zero - 1) : y(v.v), c = Math.min(4, wide / 2, Math.abs(zero - end));
      const bar = put("path", "mk-bar1", { d: v.v ? "M" + a + " " + zero + "V" + (end + way * c) + "Q" + a + " " + end + " " + (a + c) + " " + end + "H" + (b - c) + "Q" + b + " " + end + " " + b + " " + (end + way * c) + "V" + zero + "Z" : "" });
      bars.push(bar);
      svg.append(bar);
    });
    tip.hidden = true;
    const point = (i) => {
      const on = i !== null && i >= 0 && i < n, v = rows[i];
      svg.classList.toggle("mk-dim", on);
      bars.forEach((b, j) => b.classList.toggle("mk-on", j === i));
      tip.hidden = !on;
      if (line) { rule.remove(); dot.remove(); }
      if (!on) return;
      s.i = i;
      tip.replaceChildren(miniEl("span", "", v.label), miniEl("strong", "", text(v.v)));
      const to = Number.isNaN(v.v) ? 0 : v.v;
      if (line) {
        rule.setAttribute("x1", x(i));
        rule.setAttribute("x2", x(i));
        svg.append(rule);
        if (!Number.isNaN(v.v)) { dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(to)); svg.append(dot); }
      }
      const half = tip.offsetWidth / 2, high = tip.offsetHeight + 10, up = Math.min(y(to), y(0));
      tip.style.transform = "translate(" + Math.max(0, Math.min(w - half * 2, x(i) - half)) + "px," + (up - high < -36 ? up + 12 : up - high) + "px)";
    };
    const near = (e) => { const b = svg.getBoundingClientRect(); point(Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - b.left) * w / (b.width || w) - left) / slot)))); };
    svg.addEventListener("pointermove", near);
    svg.addEventListener("pointerdown", near);
    svg.addEventListener("pointerleave", () => point(null));
    svg.addEventListener("focus", () => point(s.i < n ? s.i : n - 1));
    svg.addEventListener("blur", () => point(null));
    svg.addEventListener("keydown", (e) => {
      const to = { ArrowLeft: s.i - 1, ArrowRight: s.i + 1, Home: 0, End: n - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      point(Math.max(0, Math.min(n - 1, to)));
    });
    s.box.replaceChildren(svg, tip);
  });
  s.draw();
  miniWide(el, s);
}`,
  picker: r`function picker(el, options) {
  miniCss("picker", ${css.picker});
  const all = (options.options || []).map(String), value = String(options.value), on = Math.max(0, all.indexOf(value));
  const pick = (v) => { picker(el, { ...options, value: v }); if (v !== value && options.onPick) options.onPick(options.options[all.indexOf(v)]); };
  el.classList.add("mk-pick");
  el.setAttribute("role", "radiogroup");
  if (options.label) el.setAttribute("aria-label", options.label);
  miniKeep(el, () => el.replaceChildren(...all.map((v, i) => {
    const b = miniEl("button", "", v, { type: "button", role: "radio", "aria-checked": String(v === value), tabindex: i === on ? 0 : -1, "data-k": v });
    b.addEventListener("click", () => pick(v));
    b.addEventListener("keydown", (e) => {
      const side = getComputedStyle(el).direction === "rtl" ? -1 : 1, n = { ArrowLeft: -side, ArrowRight: side, ArrowUp: -1, ArrowDown: 1 }[e.key];
      const to = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : n ? (i + n + all.length) % all.length : -1;
      if (to < 0) return;
      e.preventDefault();
      el.children[to].focus();
      pick(all[to]);
    });
    return b;
  })));
}`,
  sheet: r`function sheet(el, options) {
  miniCss("sheet", ${css.sheet});
  const s = el.miniSheet = el.miniSheet || { sort: null, page: 0 }, o = options, size = o.pageSize || 50, cols = o.columns || [];
  const none = (v) => v === null || v === undefined || v === "" || Number.isNaN(v), at = (c, x) => c.value ? c.value(x) : x[c.key];
  const words = (v) => none(v) ? "" : v === true ? "Yes" : v === false ? "No" : typeof v === "number" ? v.toLocaleString() : Array.isArray(v) ? v.join(", ") : String(v);
  const draw = () => {
    const by = s.sort && cols.find((c) => c.key === s.sort.key), way = s.sort && s.sort.down ? -1 : 1;
    let rows = [...(o.records || [])];
    if (by) rows = rows.map((x) => [at(by, x), x]).sort((a, b) => none(a[0]) || none(b[0]) ? none(a[0]) - none(b[0]) : way * (typeof a[0] === "number" && typeof b[0] === "number" ? a[0] - b[0] : words(a[0]).localeCompare(words(b[0]), undefined, { numeric: true, sensitivity: "base" }))).map((x) => x[1]);
    const pages = Math.max(1, Math.ceil(rows.length / size)), from = (s.page = Math.min(s.page, pages - 1)) * size;
    if (!rows.length) return el.replaceChildren(miniEl("p", "empty", o.empty || "Nothing here yet"));
    const wrap = miniEl("div", "table-wrap"), table = miniEl("table", "data-table mk-sheet", null, { "aria-label": o.label }), head = miniEl("tr"), body = miniEl("tbody"), top = miniEl("thead");
    for (const c of cols) {
      const on = by === c, th = miniEl("th", c.number ? "cell-number" : "", null, { scope: "col", "aria-sort": on ? (s.sort.down ? "descending" : "ascending") : "none" });
      const b = miniEl("button", "", c.title || c.key, { type: "button", "data-k": "sort:" + c.key });
      b.addEventListener("click", () => { s.sort = { key: c.key, down: on ? !s.sort.down : Boolean(c.number) }; s.page = 0; miniKeep(el, draw); });
      th.append(b);
      head.append(th);
    }
    for (const x of rows.slice(from, from + size)) {
      const tr = miniEl("tr");
      cols.forEach((c, i) => {
        const td = miniEl("td", c.number ? "cell-number" : ""), text = c.format ? c.format(at(c, x), x) : words(at(c, x));
        if (i === 0 && o.onOpen) {
          const b = miniEl("button", "mk-go", none(text) ? "Untitled" : text, { type: "button", "data-k": "open:" + x.id });
          b.addEventListener("click", () => o.onOpen(x.id));
          td.append(b);
        } else td.textContent = text;
        tr.append(td);
      });
      body.append(tr);
    }
    top.append(head);
    table.append(top, body);
    wrap.append(table);
    el.replaceChildren(wrap);
    if (pages < 2) return;
    const foot = miniEl("div", "toolbar mk-turn"), turn = (label, to) => {
      const b = miniEl("button", "button", label, { type: "button", "data-k": label, disabled: to < 0 || to >= pages ? "" : null });
      b.addEventListener("click", () => {
        s.page = to;
        draw();
        const next = [...el.querySelectorAll(".mk-turn button")];
        (next.find((n) => n.textContent === label && !n.disabled) || next.find((n) => !n.disabled)).focus();
      });
      return b;
    };
    foot.append(miniEl("span", "sub", from + 1 + " to " + Math.min(from + size, rows.length) + " of " + rows.length, { role: "status" }), turn("Previous", s.page - 1), turn("Next", s.page + 1));
    el.append(foot);
  };
  miniKeep(el, draw);
}`,
  tiles: r`function tiles(el, options) {
  miniCss("stats", ${css.stats});
  const dl = miniEl("dl", "mk-stats", null, { "aria-label": options.label });
  for (const t of options.tiles || []) {
    const box = miniEl("div"), none = t.value === null || t.value === undefined || t.value === "";
    box.append(miniEl("dt", "", t.label), miniEl("dd", "", none ? "None yet" : typeof t.value === "number" ? t.value.toLocaleString() : t.value));
    if (t.note) box.append(miniEl("dd", "sub", t.note));
    dl.append(box);
  }
  el.replaceChildren(dl);
}`,
  meter: r`function meter(el, options) {
  miniCss("meter", ${css.meter});
  const o = options, max = Number(o.max) > 0 ? Number(o.max) : 1, part = Math.max(0, Number(o.value) || 0) / max, full = Boolean(o.limit) && part > 1;
  const text = (o.words || Math.round(part * 100) + "%") + (full ? ", over the limit" : "");
  if (!el.querySelector(":scope > div > i")) {
    const bar = miniEl("div", "", null, { role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100 }), top = miniEl("div");
    bar.append(miniEl("i"));
    top.append(miniEl("span"), miniEl("span", "sub"));
    el.replaceChildren(top, bar);
  }
  el.classList.add("mk-meter");
  el.toggleAttribute("data-full", full);
  const top = el.firstChild, bar = el.lastChild;
  top.firstChild.textContent = o.label || "Progress";
  top.lastChild.textContent = text;
  bar.setAttribute("aria-label", o.label || "Progress");
  bar.setAttribute("aria-valuenow", Math.round(Math.min(1, part) * 100));
  bar.setAttribute("aria-valuetext", text);
  bar.firstChild.style.transform = "scaleX(" + Math.min(1, part) + ")";
}`,
  undoToast: r`function undoToast(text, undo) {
  let el = document.querySelector("[data-mini-toast]"), timer = 0, back = null;
  if (el) el.remove();
  document.body.append(el = miniEl("div", "toast", null, { role: "status", "aria-live": "polite", "data-mini-toast": "" }));
  const close = () => {
    clearTimeout(timer);
    if (el.contains(document.activeElement) && back && back.isConnected) back.focus();
    el.removeAttribute("data-open");
    setTimeout(() => el.remove(), 200);
  }, wait = () => { clearTimeout(timer); timer = setTimeout(close, 8000); }, hold = () => clearTimeout(timer);
  setTimeout(() => {
    el.append(miniEl("span", "", text));
    if (undo) {
      const b = miniEl("button", "", "Undo", { type: "button" });
      b.addEventListener("click", () => { close(); undo(); }, { once: true });
      el.append(b);
    }
    el.setAttribute("data-open", "");
  }, 20);
  el.addEventListener("pointerenter", hold);
  el.addEventListener("pointerleave", wait);
  el.addEventListener("focusin", (e) => { if (!el.contains(e.relatedTarget)) back = e.relatedTarget; hold(); });
  el.addEventListener("focusout", wait);
  el.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  wait();
}`,
};

/**
 * What the pages Mini composes itself (core/ready) call beside the blocks, and no model is told of: a table's fields as the page's
 * declaration has them, so one that was added, renamed or hidden by hand (core/fieldsEdit.ts) changes the whole app by itself.
 */
export const COMPOSED: Readonly<Record<string, string>> = {
  tableFields: r`function tableFields(name, say) {
  const all = tableFields.all = tableFields.all || {}, had = all[name];
  if (had) return had;
  const t = JSON.parse(document.querySelector("script[data-mini-tables]").textContent)[name], host = typeof mini === "undefined" ? null : mini;
  const has = (f) => f in t.fields && !(t.hidden && t.hidden.includes(f)), kind = (f) => /^[a-z]*/.exec(t.fields[f] || "")[0];
  const renamed = (f) => t.labels && t.labels[f], after = (f) => String(t.fields[f]).replace(/^[^:]*:/, "").split("|").map((w) => w.trim());
  const label = (f) => renamed(f) || (f.charAt(0).toUpperCase() + f.slice(1).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase());
  const more = (t.added || []).filter(has), long = (f) => kind(f) === "long";
  const file = (v) => {
    if (!v || !host || !host.fileUrl) return v ? v.name : "";
    const a = miniEl("a", "", v.name, { download: v.name });
    host.fileUrl(v).then((src) => {
      a.href = src;
      if (!/^image\//.test(v.type)) return;
      const img = miniEl("img", "", null, { alt: v.name, src });
      img.style.cssText = "display:block;max-width:100%;max-height:240px;border-radius:var(--radius,8px)";
      a.replaceChildren(img);
    }, (e) => { a.textContent = v.name + ": " + e.message; });
    return a;
  };
  const shown = (f, r, plain) => {
    const v = r[f], k = kind(f);
    if (k === "yesno") return v ? "Yes" : "No";
    if (v === null || v === undefined || v === "") return "";
    if (k === "date") return say.date(v);
    if (k === "datetime") return new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    if (k === "worked" && typeof v === "number" && !plain) return v.toLocaleString(undefined, { maximumFractionDigits: 20 });
    if (k === "link") return say.name(after(f)[0], v);
    if (k === "list") return v.join(", ");
    if (k === "file") return plain ? v.name : file(v);
    return k === "url" && !plain ? say.link(v) : String(v);
  };
  return all[name] = {
    has, label, renamed, shown,
    words: (f) => kind(f) === "choice" ? after(f) : null,
    added: (r) => more.filter((f) => kind(f) !== "yesno").map((f) => shown(f, r, true)),
    worked: (r) => more.filter((f) => kind(f) === "worked" && shown(f, r)).slice(0, 2).map((f) => label(f) + " " + shown(f, r)).join(" · "),
    addedChoices: more.filter((f) => kind(f) === "choice"),
    lines: (r, own, texts) => {
      const names = Object.keys(t.fields).filter((f) => has(f) && (own.includes(f) || (more.includes(f) && long(f) === Boolean(texts)))), one = (f) => [label(f), shown(f, r)];
      return [...own.map((x) => typeof x !== "string" ? [has(x[0]) ? label(x[0]) : x[0], x[1](r)] : names.length ? one(names.shift()) : ["", ""]), ...names.map(one)].filter((x) => x[1]);
    },
  };
}`,
};

/** What each block calls. */
export const BLOCK_NEEDS: Readonly<Record<string, readonly string[]>> = {
  miniCss: ["miniEl"],
  fields: ["miniEl", "miniCss", "miniKeep"],
  board: ["miniEl", "miniCss", "miniKeep"],
  month: ["miniEl", "miniCss", "miniKeep", "miniDay", "miniWide"],
  chart: ["miniEl", "miniCss", "miniKeep", "miniWide"],
  tableFields: ["miniEl"],
  picker: ["miniEl", "miniCss", "miniKeep"],
  sheet: ["miniEl", "miniCss", "miniKeep"],
  tiles: ["miniEl", "miniCss"],
  meter: ["miniEl", "miniCss"],
  undoToast: ["miniEl"],
};
