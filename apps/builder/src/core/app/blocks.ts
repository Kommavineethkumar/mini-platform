// The larger helpers a generated app may call (kit.ts `APP_HELPERS`): an edit form, a drag board, a month calendar, a chart, a
// filter and an Undo message. They are the parts models most often get wrong by hand, so Mini supplies tested ones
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

import { REPEAT_OPTIONS } from "@mini/types/recordRepeat";
import { EVERYDAY_BLOCKS, EVERYDAY_NEEDS, EVERYDAY_PARTS } from "./everyday";
import { SELECT_CSS } from "./kitLook";
import { HAND_NEEDS, HAND_PARTS } from "./hand";
import { INSIGHTS_BLOCKS, INSIGHTS_NEEDS } from "./insights";
import { RECORD_LIMITS } from "./records";
import { STARTS_BLOCK, STARTS_NEEDS } from "./starts";
import { NAMED_BLOCK, NAMED_NEEDS, VIEWS_BLOCK, VIEWS_NEEDS } from "./views";
import { WAYS_BLOCKS, WAYS_NEEDS, WAYS_PARTS } from "./ways";

const r = String.raw;

/** Small pieces the blocks share. Never taught to the model; their names are ones an app would not pick. */
export const BLOCK_PARTS: Readonly<Record<string, string>> = {
  ...EVERYDAY_PARTS,
  ...WAYS_PARTS,
  ...HAND_PARTS,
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
  // Setting it makes the browser lay the page out there and then, also where nobody sees it.
  if (x) el.scrollLeft = x;
  if (key === null) return;
  const all = [...el.querySelectorAll("[data-k]")], to = all.find((n) => n.getAttribute("data-k") === key) || all[0];
  if (!to || to === document.activeElement) return;
  to.focus({ preventScroll: true });
  if (typeof at === "number") try { to.setSelectionRange(at, at); } catch {}
}`,
  // How often a record comes back is kept in English, as everything that goes by it needs it, and shown in the app's language (words.ts).
  miniOften: r`function miniOften(v) {
  const at = "${REPEAT_OPTIONS.join("|")}".split("|").indexOf(v);
  return at < 0 ? String(v) : [${REPEAT_OPTIONS.map((o) => JSON.stringify(o)).join(", ")}][at];
}`,
  miniDay: r`function miniDay(v) {
  if (typeof v === "string" && /^\d{4}-\d\d-\d\d(T[\d:.]*)?$/.test(v)) return v.slice(0, 10);
  const d = new Date(v);
  if (!v || Number.isNaN(d.getTime())) return "";
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}`,
  miniText: r`function miniText() {
  return +document.documentElement.style.getPropertyValue("--text-scale") || 1;
}`,
  miniWide: r`function miniWide(el, s) {
  if (s.seen || typeof ResizeObserver === "undefined") return;
  let z = miniText();
  addEventListener("resize", () => { if (el.isConnected && z !== (z = miniText())) s.draw(); });
  s.seen = new ResizeObserver(() => requestAnimationFrame(() => { if (el.clientWidth && Math.abs(el.clientWidth - s.width) > 1) s.draw(); }));
  s.seen.observe(el);
}`,
  /**
   * A mouse or a pen carries what `how.pick(target)` answers ({ el, id }) to where `how.over(e, d)` says (null: nowhere), and
   * `how.drop(d)` moves it there. A finger scrolls. The mouse is held on `el`, so a redraw on the way loses nothing. The page scrolls along at its top and bottom.
   */
  miniDrag: r`function miniDrag(el, how) {
  let d = null, skip = false;
  const hush = (e) => e.preventDefault();
  const edge = () => {
    if (!d || !d.ghost) return;
    if (!el.isConnected) return stop(false);
    const by = d.at.clientY > innerHeight - 40 ? 10 : d.at.clientY < 40 ? -10 : 0;
    if (by && d.page) { d.page.scrollBy(0, by); d.over = how.over(d.at, d); }
    requestAnimationFrame(edge);
  };
  const stop = (drop) => {
    const was = d;
    d = null;
    if (!was || !was.ghost) return;
    was.ghost.remove();
    document.removeEventListener("keydown", was.key, true);
    for (const n of el.querySelectorAll(".mk-lifted")) n.classList.remove("mk-lifted");
    for (const n of el.querySelectorAll("[data-over]")) n.removeAttribute("data-over");
    if (how.off) how.off();
    skip = true;
    setTimeout(() => { skip = false; });
    if (drop && was.over !== null && was.over !== undefined) how.drop(was);
  };
  el.addEventListener("pointerdown", (e) => {
    const got = e.button || e.pointerType === "touch" ? null : how.pick(e.target);
    if (!got) return;
    const b = got.el.getBoundingClientRect();
    d = { ...got, x: e.clientX, y: e.clientY, left: b.left, top: b.top, width: b.width };
    document.addEventListener("selectstart", hush, true);
    document.addEventListener("pointerup", () => document.removeEventListener("selectstart", hush, true), { once: true, capture: true });
  });
  el.addEventListener("pointermove", (e) => {
    if (!d) return;
    if (!d.ghost) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      try { el.setPointerCapture(e.pointerId); } catch {}
      d.ghost = d.el.cloneNode(true);
      d.ghost.classList.add("mk-ghost");
      d.ghost.setAttribute("aria-hidden", "true");
      d.ghost.inert = true;
      d.ghost.style.width = d.width + "px";
      d.el.classList.add("mk-lifted");
      d.key = (k) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); stop(false); } };
      document.addEventListener("keydown", d.key, true);
      document.body.append(d.ghost);
      let page = el;
      while (page && !(page.scrollHeight > page.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(page).overflowY))) page = page.parentElement;
      d.page = page || document.scrollingElement;
      requestAnimationFrame(edge);
    }
    d.at = e;
    d.ghost.style.left = d.left + e.clientX - d.x + "px";
    d.ghost.style.top = d.top + e.clientY - d.y + "px";
    d.over = how.over(e, d);
  });
  el.addEventListener("pointerup", () => stop(true));
  el.addEventListener("pointercancel", () => stop(false));
  el.addEventListener("click", (e) => { if (skip) { e.preventDefault(); e.stopPropagation(); } }, true);
}`,
  /**
   * Moves one record and offers Undo. `m`: { id, text, go, undo, stays, key }. Nothing is said when the app has said it itself, or did
   * not take the move (`stays`). Several steps with the keyboard are one move: Undo goes back to where the first one started.
   */
  miniMoved: r`function miniMoved(s, m) {
  const find = () => document.querySelector("[data-mini-toast]"), had = find(), run = m.key && s.run && s.run.id === m.id && s.run.el === had && had ? s.run : null;
  let back;
  try { back = m.go(); } catch (e) { if (!e || !e.check) throw e; s.run = null; return e.shown ? undefined : undoToast(e.message); }
  const now = find(), on = document.activeElement;
  if (m.key && on && on.scrollIntoView) on.scrollIntoView({ block: "nearest", inline: "nearest" });
  s.run = null;
  if (back === false || (now && now !== had) || m.stays()) return;
  const own = typeof back === "function" ? back : null, undo = run ? (own ? () => { own(); run.undo(); } : run.undo) : own || m.undo;
  undoToast(m.text, undo);
  s.run = { id: m.id, el: find(), undo };
}`,
};

/** The rules each block needs beside the kit's, as a string literal for its source. They dress a made app, not Mini. */
const css = {
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  fields: JSON.stringify('[data-mini-fields]>.label{align-content:start}[data-mini-fields]>.mk-yes{align-content:end}.dialog:has([data-mini-fields]){scroll-padding-bottom:84px}.dialog>form:has([data-mini-fields])>.toolbar:last-child{position:sticky;bottom:-24px;z-index:1;margin-bottom:-24px;padding-block:12px 24px;background:var(--card)}:root.dark [data-mini-fields]{color-scheme:dark}.dialog:has(.mk-many){width:min(600px,calc(100vw - 32px))}.mk-far{overflow:hidden;white-space:nowrap;text-align:start;cursor:pointer}.mk-far.mk-none{color:var(--muted)}' + SELECT_CSS + '.mk-check{display:flex;align-items:center;gap:8px;min-height:var(--field,40px);color:var(--text);font-size:14px;cursor:pointer}.mk-check input{appearance:none;-webkit-appearance:none;display:grid;place-content:center;flex:none;width:18px;height:18px;margin:0;border:1.5px solid var(--muted);border-radius:5px;background:var(--card);cursor:pointer}.mk-check input:checked{border-color:var(--accent);background:var(--accent)}.mk-check input:checked::after{content:"";width:5px;height:9px;margin-top:-2px;border:solid var(--on-accent);border-width:0 2px 2px 0;transform:rotate(45deg)}.mk-file{display:flex;align-items:center;gap:8px;min-height:64px;color:var(--text);font-size:14px;overflow-wrap:anywhere}.mk-lot .mk-file,.mk-lot .mk-drop{min-height:52px}.mk-in{position:absolute;width:1px;height:1px;opacity:0}.mk-drop{position:relative;display:flex;align-items:center;justify-content:center;min-height:64px;padding:8px 12px;border:1px dashed var(--muted);border-radius:var(--radius,8px);color:var(--muted);font-size:14px;text-align:center;cursor:pointer}.mk-drop:hover,.mk-over .mk-drop{border-color:var(--accent);color:var(--text)}.mk-over .mk-drop{background:var(--accent-soft)}.mk-drop:focus-within{outline:2px solid var(--accent);outline-offset:2px}.mk-drop[hidden],.mk-draft[hidden]{display:none}.mk-draft{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;padding:6px 6px 6px 12px;border-radius:var(--radius,8px);background:var(--accent-soft);color:var(--text);font-size:13px}.mk-draft .button{min-height:32px;padding:0 10px;font-size:13px}.mk-say{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  board: JSON.stringify('.mk-lanes *{text-wrap:wrap}.mk-lanes .list,.mk-card,.mk-open{display:block}.mk-card+.mk-card{margin-top:8px}.mk-card{user-select:none;-webkit-user-select:none}.mk-card:not([data-move]){cursor:default}.mk-open{width:100%;border-radius:6px;outline-offset:0;min-height:28px;padding:0;border:0;background:none;color:inherit;font:inherit;font-weight:500;text-align:start;cursor:pointer;overflow-wrap:anywhere}.mk-open:hover{text-decoration:underline}span.mk-open{cursor:inherit;text-decoration:none}.mk-top{display:flex;align-items:center;gap:8px}.mk-top h2,.mk-foot .sub{flex:1;min-width:0;overflow-wrap:anywhere}.mk-foot{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:4px 8px;min-height:28px}.mk-foot .sub{flex:1 1 auto}.mk-move{appearance:none;-webkit-appearance:none;flex:none;min-width:52px;max-width:100%;height:28px;padding:0;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--muted);font:inherit;font-size:12px;text-align:center;text-align-last:center;cursor:pointer}.mk-move:hover{color:var(--text);border-color:var(--muted)}.mk-move option{background:var(--card);color:var(--text)}.mk-ghost{position:fixed;z-index:60;margin:0;pointer-events:none;box-shadow:0 12px 40px rgba(0,0,0,.2);list-style:none}.mk-lifted{opacity:.4}.lanes.mk-lanes{display:flex;gap:12px}.mk-lanes .lane{flex:1 0 78%}@media (min-width:761px){.lanes.mk-lanes{scroll-snap-type:none}.mk-lanes .lane{flex-basis:200px}}@media (prefers-reduced-motion:no-preference){.mk-card{transition:border-color 150ms,opacity 150ms}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  month: JSON.stringify('.mk-bar{margin-bottom:12px}.toolbar.mk-bar>h2.grow{flex-basis:8em;margin:0}.mk-turns{flex-wrap:nowrap}.mk-month{width:100%;table-layout:fixed;border-collapse:collapse}.mk-month th{padding:0 8px 8px;color:var(--muted);font-size:12px;font-weight:500;text-align:start}.mk-month td{height:104px;padding:4px;border:1px solid var(--border);vertical-align:top;overflow:hidden}.mk-month td[data-day]:hover,.mk-month td[data-over]{background:var(--accent-soft)}.mk-month td[data-over]{box-shadow:inset 0 0 0 2px var(--accent)}.mk-turn[data-over]{border-color:var(--accent);color:var(--accent)}.mk-ghost{position:fixed;z-index:60;margin:0;pointer-events:none;box-shadow:0 12px 40px rgba(0,0,0,.2)}.mk-ghost.mk-item{outline:1px solid var(--border);background:var(--card);background-image:linear-gradient(var(--accent-soft),var(--accent-soft))}.mk-lifted{opacity:.4}.mk-item[data-move]{user-select:none;-webkit-user-select:none}.mk-hint{min-height:20px;margin:8px 0 0;color:var(--muted);font-size:12px;line-height:20px;visibility:hidden}.mk-month:has([data-move]:focus-visible)+.mk-hint{visibility:visible}.mk-num{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;padding:0 4px;border:0;border-radius:999px;background:none;color:var(--text);font:inherit;font-size:12px}button.mk-num,button.mk-item,.mk-month td[data-day]{cursor:pointer}button.mk-num:hover{background:var(--accent-soft)}.mk-out .mk-num{color:var(--muted)}.mk-num.mk-now{background:var(--accent);color:var(--on-accent);font-weight:600}.mk-item{display:block;width:100%;min-height:28px;margin-top:2px;padding:4px 8px;border:0;border-radius:6px;background:var(--accent-soft);color:var(--text);font:inherit;font-size:12px;line-height:20px;text-align:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}button.mk-item:hover{box-shadow:inset 0 0 0 1px var(--accent)}.mk-item.mk-on{background:none;box-shadow:inset 0 0 0 1px var(--border);color:var(--muted)}.mk-item.mk-more{background:none;color:var(--muted)}.mk-agenda{display:grid;gap:16px}.mk-item{text-wrap:wrap}.mk-agenda .mk-item{margin-top:4px;padding:8px 12px;font-size:14px;white-space:normal;overflow-wrap:anywhere}.mk-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);font-size:1px;line-height:1px;text-overflow:ellipsis;white-space:nowrap}:dir(rtl)>.mk-turn svg{transform:scaleX(-1)}@media (forced-colors:active){.mk-num.mk-now,.mk-item{outline:1px solid}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  chart: JSON.stringify('.mk-chart{position:relative;min-width:0}.mk-name{text-wrap:wrap}.mk-chart svg{display:block;width:100%;height:220px;overflow:visible;direction:ltr;border-radius:6px;touch-action:pan-y}.mk-chart svg:focus{outline:none}.mk-chart svg:focus-visible{outline:2px solid var(--accent);outline-offset:4px}.mk-chart text{fill:var(--muted);font-size:11px}.mk-grid{stroke:var(--border)}.mk-bar1{fill:var(--accent);transition:opacity 150ms}.mk-dim .mk-bar1:not(.mk-on){opacity:.45}.mk-line{fill:none;stroke:var(--accent);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}.mk-area{fill:var(--accent-soft)}.mk-dot{fill:var(--accent);stroke:var(--card);stroke-width:2}.mk-tip{position:absolute;top:0;left:0;z-index:5;display:grid;max-width:200px;padding:6px 10px;border-radius:8px;background:var(--text);color:var(--page);font-size:12px;line-height:1.4;pointer-events:none;overflow-wrap:anywhere}.mk-tip strong{font-size:14px;font-variant-numeric:tabular-nums}.mk-split{display:flex;gap:2px;height:20px;margin-bottom:12px;border-radius:6px;overflow:hidden}.mk-split i,.mk-key,.mk-track i{display:block;min-width:3px;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--accent) 45%,transparent)}.mk-key{flex:none;width:12px;height:12px;border-radius:4px}.mk-parts{display:grid;gap:8px}.mk-parts li{display:flex;align-items:center;gap:8px}.mk-parts li>.sub{min-width:40px;text-align:end}.mk-parts .mk-name{flex:1;min-width:0;overflow-wrap:anywhere}.mk-rows{display:grid;gap:10px}.mk-rows li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px}.mk-rows .mk-name{min-width:0;overflow-wrap:anywhere}.mk-track{grid-column:1/-1;height:10px;border-radius:4px;background:var(--accent-soft)}.mk-track i{height:100%;border-start-end-radius:4px;border-end-end-radius:4px;background:var(--accent)}@media (forced-colors:active){.mk-bar1,.mk-dot{fill:CanvasText}.mk-line{stroke:CanvasText}.mk-split i,.mk-key,.mk-track i{forced-color-adjust:none;border:1px solid CanvasText}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  picker: JSON.stringify('.mk-pick{display:inline-flex;flex-wrap:wrap;gap:2px;max-width:100%;padding:3px;border:1px solid var(--border);border-radius:10px;background:var(--card)}.mk-pick button{min-height:max(28px,calc(var(--control,36px) - 8px));padding:0 12px;border:0;border-radius:7px;background:none;color:var(--muted);font:inherit;font-weight:500;cursor:pointer;transition:background-color 150ms,color 150ms}.mk-pick button:hover{color:var(--text)}.mk-pick button[aria-checked=true]{background:var(--accent-soft);color:var(--accent)}@media (forced-colors:active){.mk-pick button[aria-checked=true]{outline:2px solid Highlight}}'),
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  file: JSON.stringify('.mk-see{display:inline-flex;align-items:center;gap:8px;max-width:100%;min-height:28px;padding:0;border:0;border-radius:var(--radius,8px);background:none;color:inherit;font:inherit;text-align:start;overflow-wrap:anywhere;cursor:pointer}.mk-see:hover{text-decoration:underline}.mk-see.mk-doc{color:var(--accent)}.mk-see img{display:block;max-width:100%;max-height:240px;border-radius:var(--radius,8px)}.mk-files{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}.mk-files .mk-see img{width:144px;height:144px;object-fit:cover}.mk-see.mk-small img{flex:none;width:48px;height:48px;object-fit:cover}'),
};

export const BLOCKS: Readonly<Record<string, string>> = {
  fields: r`function fields(el, tableName, values, skip, fixed) {
  miniCss("fields", ${css.fields});
  const host = typeof mini === "undefined" ? null : mini, all = [];
  const said = document.querySelector("script[data-mini-tables]"), spec = said ? JSON.parse(said.textContent) : {};
  const find = (n) => spec[Object.keys(spec).find((k) => k.toLowerCase() === String(n).trim().toLowerCase())];
  const words = (n) => n.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase().trim();
  const t = find(tableName);
  if (!t) throw new Error('This app has no table called "' + tableName + '".');
  const table = host && host.table ? host.table(tableName) : {}, given = values || {}, id = given.id, from = !id && table.start ? table.start(given) : given;
  const draft = host && host.draft ? host.draft(tableName, id, given) : null, old = id && table.older ? table.older(id) : {};
  let box = [...el.children].find((n) => n.hasAttribute("data-mini-fields"));
  if (!box) el.prepend(box = miniEl("div", "form-grid whole", null, { "data-mini-fields": "" }));
  const form = el.closest("form"), foot = miniEl("p", "form-error whole", "", { role: "alert" }), nodes = [], top = miniEl("p", "sub whole", "Some of this does not fit what is asked for now. It can stay as it is.");
  if (form) form.noValidate = true;
  foot.hidden = true;
  const as = (f) => JSON.stringify(f.raw()) === JSON.stringify(f.was);
  const hint = (f) => {
    if (f.old) f.old.hidden = !as(f) || !f.err.hidden;
    top.hidden = !all.some((o) => o.old && as(o));
  };
  const mark = (f, message) => {
    if (f.err.textContent !== message) f.err.textContent = message;
    f.err.hidden = !message;
    if (message) f.input.setAttribute("aria-invalid", "true"); else f.input.removeAttribute("aria-invalid");
    hint(f);
  };
  for (const name of Object.keys(t.fields)) {
    const out = skip && skip.includes(name);
    // The one a record is called by stays, unless the app fills it in itself.
    if ((out || (t.hidden && t.hidden.includes(name))) && (name !== t.title || (out && !/!/.test(String(t.fields[name]))))) continue;
    const m = /^([a-z]+)\s*(!?)\s*(?::\s*([\s\S]*?))?\s*(!?)$/i.exec(String(t.fields[name]).trim().replace(/^([a-z]+ *!?) +unique/i, "$1").replace(/^repeat\b[\s\S]*/i, "choice: ${REPEAT_OPTIONS.join("|")}")) || [];
    const often = /^repeat\b/i.test(String(t.fields[name]).trim()), word = String(m[1]).toLowerCase(), many = word === "files", type = many ? "file" : word, more = m[3] || "", label = t.labels && t.labels[name] ? String(t.labels[name]) : words(name), had = from[name], pick = type === "choice" || type === "link", far = type === "record" && host && host.records ? host.records(more) : null;
    const need = Boolean(m[2] || m[4]) && !/^(choice|yesno|file)$/.test(type);
    if (/ed$/.test(type) || (type === "file" && !(host && host.keepFile))) continue;
    fields.count = (fields.count || 0) + 1;
    const id = "mini-field-" + fields.count, rule = (table.limits && table.limits[name]) || {}, f = { name, label, type, had, only: /\bunique\s*!?$/i.test(String(t.fields[name])), file: many ? [].concat(had || []) : had || null, far: Boolean(far && far.pick) };
    const kind = { number: "number", date: "date", datetime: "datetime-local", yesno: "checkbox", email: "email", url: "url", file: "file" }[type] || "text";
    const input = f.input = far && far.pick ? miniEl("button", "field mk-far", null, { id, type: "button", "data-k": "f:" + name, "aria-haspopup": "dialog", "aria-describedby": id + "-e" }) : miniEl(pick ? "select" : type === "long" ? "textarea" : "input", type === "yesno" ? "" : "field", null, { id, name, type: pick || type === "long" ? null : kind, step: type === "number" ? "any" : null, min: rule.min, max: rule.max, "data-k": "f:" + name, "aria-required": need ? "true" : null, "aria-describedby": id + "-e", placeholder: type === "list" ? "Separate with commas" : null, autocomplete: "off" });
    let value = had === null || had === undefined ? "" : Array.isArray(had) ? had.join(", ") : type === "record" ? had.name : String(had);
    if (pick) {
      let list = more.split("|").map((o) => o.trim()).filter(Boolean).map((o) => [o, often ? miniOften(o) : o]);
      if (type === "link") {
        const to = find(more) || { fields: {} }, title = to.fields[to.title] ? to.title : Object.keys(to.fields)[0], rows = host ? host.table(more).all() : [], now = host && value ? host.table(more).get(value) : null;
        // One that is archived is offered to nobody new, and stays where it is.
        if (now && !rows.some((x) => x.id === now.id)) rows.push(now);
        list = rows.map((x) => [String(x.id), String(x[title] || "Untitled")]).sort((a, b) => a[1].localeCompare(b[1]));
        list.unshift(["", !rows.length ? "None yet" : need ? "Choose one" : "None"]);
      } else if (!value) value = list.length ? list[0][0] : "";
      if (!list.some((o) => o[0] === value)) list.push([value, type === "link" ? "Not there any more" : value]);
      for (const o of list) input.append(miniEl("option", "", o[1], { value: o[0] }));
    }
    if (type === "yesno") input.checked = had === true; else if (type !== "file" && !f.far) input.value = type === "datetime" ? value.slice(0, 16) : value;
    f.raw = () => type === "yesno" ? input.checked : type === "file" || f.far ? f.file : input.value;
    f.was = f.raw();
    f.set = (v) => { if (type === "yesno") input.checked = v === true; else if (type === "file" || f.far) { f.file = v; f.paint(); } else input.value = v; };
    f.err = miniEl("span", "form-error", "", { id: id + "-e", "aria-live": "polite" });
    f.err.hidden = true;
    const text = label.charAt(0).toUpperCase() + label.slice(1);
    const row = miniEl("div", "label" + (type === "long" ? " whole" : many ? " whole mk-lot" : type === "yesno" ? " mk-yes" : ""));
    if (type === "yesno") {
      const line = miniEl("label", "mk-check");
      line.append(input, miniEl("span", "", text));
      row.append(line, f.err);
    } else {
      const cap = miniEl("label", "", text, { for: id });
      if (need) cap.append(miniEl("span", "", " (required)", { "aria-hidden": "true" }));
      if (type === "long" && host && host.long) {
        const top = miniEl("div", "mini-write");
        top.append(cap, host.long(input, ["Heading", "List", "Numbered list", "Link", "Name a teammate", "Paste a web address", "Add", "Text style"]));
        row.append(top);
      } else row.append(cap);
      if (f.far) {
        const paint = () => {
          input.textContent = f.file ? f.file.name : "Choose";
          input.classList.toggle("mk-none", !f.file);
          input.setAttribute("aria-label", text + (need ? " (required)" : "") + ": " + (f.file ? f.file.name : "none chosen"));
        };
        input.addEventListener("click", async () => {
          const got = await far.pick(f.file);
          if (got === undefined) return;
          f.file = got;
          mark(f, "");
          paint();
          input.dispatchEvent(new Event("change", { bubbles: true }));
        });
        f.paint = paint;
        paint();
      }
      if (type !== "file") {
        row.append(input);
        if (type === "datetime" && host && host.written && host.written(tableName)) {
          row.append(miniEl("span", "sub", "In your own time", { id: id + "-t" }));
          input.setAttribute("aria-describedby", id + "-e " + id + "-t");
        }
      } else {
        const drop = miniEl("label", "mk-drop"), held = miniEl("div"), said = miniEl("span", "mk-say", "", { role: "status" }), most = many ? ${RECORD_LIMITS.files} : 1;
        input.className = "mk-in";
        input.multiple = many;
        const ask = miniEl("span");
        drop.append(input, ask);
        const list = () => many ? f.file : f.file ? [f.file] : [];
        const set = (kept) => { f.file = many ? kept : kept[0] || null; };
        const paint = () => {
          const kept = list(), full = kept.length >= most;
          drop.hidden = Boolean(f.busy || full);
          ask.textContent = many ? (kept.length ? "Add more" : "Choose files or drop them here") : "Choose a file or drop it here";
          held.replaceChildren(...kept.map((k) => {
            const line = miniEl("div", "mk-file"), what = miniEl("span", "grow"), off = miniEl("button", "button quiet", "Remove", { type: "button", "aria-label": "Remove the " + (many ? "file " + k.name : label) });
            what.append(miniFile(k, true, many ? kept : undefined));
            off.hidden = Boolean(f.busy);
            off.addEventListener("click", () => { mark(f, ""); set(list().filter((o) => o !== k)); said.textContent = k.name + " removed"; paint(); keep(); input.focus(); });
            line.append(what, off);
            return line;
          }));
          if (f.busy) held.append(miniEl("div", "mk-file", f.busy));
        };
        const take = async (given) => {
          const chosen = [...(given || [])], room = many ? most - list().length : 1;
          if (!chosen.length || f.busy) return;
          mark(f, "");
          let why = many && chosen.length > room ? "The " + label + " can hold up to " + most + " files, so not all of them were added." : "";
          const now = chosen.slice(0, room);
          for (const one of now) {
            f.busy = now.length > 1 ? "Adding file " + (now.indexOf(one) + 1) + " of " + now.length : "Adding the file";
            said.textContent = f.busy;
            paint();
            try { const k = await host.keepFile(one); set(list().concat(k)); said.textContent = k.name + " added"; } catch (err) { why = err.message; }
          }
          f.busy = "";
          paint();
          if (why) mark(f, why);
          keep();
        };
        f.paint = paint;
        input.addEventListener("change", () => { const chosen = [...input.files]; input.value = ""; take(chosen); });
        const over = (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) e.preventDefault(); row.classList.toggle("mk-over", e.type === "dragover"); };
        row.addEventListener("dragover", over);
        row.addEventListener("dragleave", over);
        row.addEventListener("drop", (e) => { over(e); if (e.dataTransfer) take(e.dataTransfer.files); });
        row.addEventListener("paste", (e) => { if (e.clipboardData && e.clipboardData.files[0]) { e.preventDefault(); take(e.clipboardData.files); } });
        row.append(held, drop, said);
        paint();
      }
      row.append(f.err);
    }
    const e = old[name];
    if (e) {
      row.append(f.old = miniEl("span", "sub", e.message + (e.was ? " It was “" + e.was + "” before." : ""), { id: id + "-o" }));
      input.setAttribute("aria-describedby", id + "-e " + id + "-o");
    }
    if (type === "url") input.addEventListener("change", () => { if (/^[^\s:\/@]+\.[^\s:\/@]{2,}(\/\S*)?$/.test(input.value.trim())) input.value = "https://" + input.value.trim(); });
    const typed = () => {
      f.typed = true;
      f.said = "";
      hint(f);
      keep();
      if (f.err.textContent || ((type === "text" || type === "long") && input.value.length > 400)) look();
    };
    input.addEventListener("input", typed);
    input.addEventListener("change", typed);
    if (type !== "file") input.addEventListener("focusout", () => { if (f.typed) later(look); });
    all.push(f);
    nodes.push(row);
  }
  const half = (f) => /^date/.test(f.type) && f.input.validity && f.input.validity.badInput;
  const asked = () => {
    const out = {};
    for (const f of all) {
      const v = f.raw();
      if (f.type === "file" || f.type === "yesno" || f.far) out[f.name] = v;
      else if (v === f.was && f.had !== undefined && !half(f)) out[f.name] = f.had;
      else if (f.type === "number") out[f.name] = v !== "" ? Number(v) : f.input.validity && f.input.validity.badInput ? NaN : null;
      else if (f.type === "list") out[f.name] = v.split(/[,\n]/).map((i) => i.trim()).filter(Boolean);
      else out[f.name] = half(f) ? "unfinished" : v.trim() === "" ? null : v;
    }
    return out;
  };
  const wrong = () => {
    const out = table.check ? { ...table.check(asked(), id) } : {};
    for (const f of all) if (half(f)) out[f.name] = "Finish the " + f.label + ", or clear it.";
    return out;
  };
  // What is said of the whole form stands until something in it changes: a press on Save also ends the typing, which comes here after it.
  const typed = () => JSON.stringify(all.map((f) => f.raw()));
  let told = "";
  const look = () => {
    const no = wrong();
    for (const f of all) if (f.typed || f.err.textContent) mark(f, no[f.name] || f.said || "");
    if (!foot.hidden && !all.some((f) => f.err.textContent) && told !== typed()) foot.hidden = true;
  };
  const later = (fn) => {
    if (!fields.down) { fn(); return; }
    document.addEventListener("pointerup", () => setTimeout(() => { if (box.isConnected) fn(); }, 60), { once: true, capture: true });
  };
  if (!fields.heard) {
    fields.heard = true;
    document.addEventListener("pointerdown", () => { fields.down = true; }, true);
    for (const n of ["pointerup", "pointercancel"]) document.addEventListener(n, () => { fields.down = false; }, true);
  }
  const keep = () => {
    const shut = el.closest("dialog");
    if (!draft || (shut && !shut.open)) return;
    const v = {}, w = {};
    for (const f of all) if (!as(f)) { v[f.name] = f.raw(); w[f.name] = f.was; }
    if (Object.keys(v).length) draft.keep(v, w); else draft.drop();
  };
  const back = miniEl("div", "whole mk-draft", null, { role: "status" });
  back.hidden = true;
  const bring = (v, w, at) => {
    for (const f of all) {
      if (!(f.name in v)) continue;
      const now = f.raw(), moved = f.name in w && JSON.stringify(w[f.name]) !== JSON.stringify(f.was) && JSON.stringify(v[f.name]) !== JSON.stringify(f.was);
      f.set(v[f.name]);
      if (f.input.tagName === "SELECT" && f.input.value !== v[f.name]) f.set(now);
      if (moved) f.err.after(f.note = miniEl("span", "sub", "Changed meanwhile" + (f.type === "yesno" || f.type === "link" ? "" : f.type === "file" || f.far ? (f.was && f.was.name ? " to " + '"' + f.was.name + '"' : "") : f.was ? " to " + '"' + String(f.was).slice(0, 80) + '"' : ". It is empty there") + ". Saving puts yours back."));
      f.typed = true;
      hint(f);
    }
    if (all.every(as)) { draft.drop(); return; }
    const day = new Date(at), ago = Math.round((new Date().setHours(12, 0, 0, 0) - new Date(at).setHours(12, 0, 0, 0)) / 864e5), time = day.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const off = miniEl("button", "button quiet", "Start over", { type: "button" });
    back.hidden = false;
    back.replaceChildren(miniEl("span", "", "Your draft from " + (ago < 1 ? time : ago < 2 ? "yesterday, " + time : day.toLocaleDateString([], { day: "numeric", month: "long" })) + " is back. Only you see it."), off);
    off.addEventListener("click", () => {
      const had = {}, undo = miniEl("button", "button quiet", "Undo", { type: "button" });
      for (const f of all) {
        if (f.raw() !== f.was) had[f.name] = f.raw();
        f.set(f.was);
        f.typed = false;
        if (f.note) f.note.remove();
        mark(f, "");
      }
      starts.none();
      foot.hidden = true;
      draft.drop();
      back.replaceChildren(miniEl("span", "", "The draft is gone."), undo);
      undo.addEventListener("click", () => { bring(had, {}, at); keep(); all[0].input.focus(); });
      undo.focus();
    });
  };
  box.classList.toggle("mk-many", nodes.length > 5);
  for (const f of all) hint(f);
  const starts = miniStarts({ el, all, id, table: tableName, host, given: fixed || given, made: given.createdAt, blank: id && table.start ? table.start({}) : {}, title: t.title, after: () => { look(); keep(); } });
  miniKeep(el, () => box.replaceChildren(back, ...(top.hidden ? [] : [top]), starts.top, ...nodes, foot, starts.foot));
  if (draft && draft.kept) bring(draft.kept.v, draft.kept.w, draft.kept.at);
  return {
    read: () => {
      const slow = all.find((f) => f.busy);
      if (slow) throw new Error("Wait a moment: the " + slow.label + " is still being added.");
      if (draft) draft.given(true);
      return asked();
    },
    focus: () => { if (all[0]) all[0].input.focus(); },
    dirty: () => all.some((f) => f.busy || !as(f)),
    drop: () => { if (draft) draft.drop(); },
    keep,
    drafts: Boolean(draft),
    error: (message) => {
      if (draft) draft.given(false);
      for (const f of all) { f.said = ""; mark(f, ""); }
      const text = message ? String(message.message || message) : "";
      const flat = (v) => " " + v.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ", line = flat(text.replace(/"[^"]*"/g, " "));
      let to = null, at = Infinity;
      const no = message ? wrong() : {}, bad = all.filter((f) => no[f.name]);
      for (const f of bad) mark(f, no[f.name]);
      if (!bad.some((f) => no[f.name] === text)) for (const f of all) {
        const i = line.indexOf(flat(f.label));
        if (i >= 0 && (i < at || (i === at && f.label.length > to.label.length))) { to = f; at = i; }
      }
      if (to && !no[to.name]) { to.said = text; mark(to, text); bad.push(to); }
      const alone = text && !to && !bad.some((f) => half(f) || no[f.name] === text), first = all.find((f) => bad.includes(f));
      foot.textContent = alone ? text : bad.length > 1 ? "Look at the " + bad.length + " fields marked above." : "";
      foot.hidden = !foot.textContent;
      told = alone ? typed() : "";
      if (first) {
        first.input.focus();
        first.input.closest(".label").scrollIntoView({ block: "nearest" });
      }
    },
  };
}`,
  board: r`function board(el, options) {
  miniCss("board", ${css.board});
  const first = !el.miniBoard, s = el.miniBoard = el.miniBoard || {}, records = options.records || [];
  const inLane = (x) => String(x[options.by] === null || x[options.by] === undefined ? "" : x[options.by]);
  const name = (x) => String((options.title ? options.title(x) : x.title || x.name) || "Untitled");
  const columns = (options.columns || []).map(String), byLane = new Map();
  for (const x of records) {
    const lane = inLane(x), had = byLane.get(lane);
    if (had) had.push(x); else byLane.set(lane, [x]);
  }
  const lanes = [...new Set([...columns, ...byLane.keys()])];
  s.most = s.most || {};
  const fixed = (x) => !options.onMove || Boolean(options.fixed && options.fixed(x));
  s.columns = columns;
  s.records = records;
  s.move = (id, to, key) => {
    const x = records.find((v) => String(v.id) === id), from = x && x[options.by];
    if (!x || fixed(x) || to === undefined || inLane(x) === to) return;
    const stays = () => s.records !== records && s.records.some((v) => String(v.id) === id && inLane(v) !== to);
    s.moved = id;
    miniMoved(s, { id, key, stays, text: name(x) + " moved to " + to, go: () => options.onMove(x.id, to), undo: () => options.onMove(x.id, from) });
  };
  el.classList.add("lanes", "mk-lanes");
  miniKeep(el, () => el.replaceChildren(...lanes.map((lane) => {
    const mine = byLane.get(lane) || [], title = lane || "Not set";
    const part = miniEl("section", "lane", null, { "aria-label": title + ", " + mine.length, "data-lane": lane }), head = miniEl("header", "mk-top"), list = miniEl("ul", "list");
    head.append(miniEl("h2", "", title), miniEl("span", "tag", mine.length));
    // A long lane is drawn a part at a time: every card is drawn again at each change.
    const most = s.most[lane] || 50, moved = mine.length > most ? mine.findIndex((x) => String(x.id) === s.moved) : -1;
    const some = mine.slice(0, most).concat(moved >= most ? [mine[moved]] : []), left = mine.length - some.length;
    for (const x of some) {
      const id = String(x.id), moves = !fixed(x), li = miniEl("li", "tile mk-card", null, { "data-id": id, "data-move": moves ? "" : null }), foot = miniEl("div", "mk-foot"), sub = options.sub ? options.sub(x) : "";
      const open = options.onOpen ? miniEl("button", "mk-open", name(x), { type: "button", "data-k": "o:" + id, "aria-keyshortcuts": moves ? "[ ] Alt+ArrowLeft Alt+ArrowRight" : null }) : miniEl("span", "mk-open", name(x));
      if (options.onOpen) open.addEventListener("click", () => options.onOpen(x.id));
      foot.append(miniEl("span", "sub", sub === null || sub === undefined ? "" : sub));
      if (moves) {
        const to = miniEl("select", "mk-move", null, { "aria-label": "Move " + name(x) + " to", "data-k": "m:" + id });
        // As wide as its own word, not as the longest column.
        to.style.width = "calc(22px + " + "Move".length + "ch)";
        to.append(miniEl("option", "", "Move", { value: "", selected: "", hidden: "" }));
        for (const c of columns) if (c !== lane) to.append(miniEl("option", "", c, { value: c }));
        to.addEventListener("change", () => { const c = to.value; to.value = ""; if (c) s.move(id, c); });
        foot.append(to);
      }
      li.append(open);
      if (moves || sub) li.append(foot);
      list.append(li);
    }
    part.append(head, mine.length ? list : miniEl("p", "sub", options.empty || "Nothing here"));
    if (left > 0) {
      const more = miniEl("button", "button quiet", "Show " + Math.min(left, 50) + " more of " + left, { type: "button", "data-k": "more:" + lane });
      more.addEventListener("click", () => { s.most[lane] = most + 50; board(el, options); });
      part.append(more);
    }
    return part;
  })));
  if (!first) return;
  miniDrag(el, {
    pick: (n) => { const li = !n.closest("select") && n.closest(".mk-card[data-move]"); return li ? { el: li, id: li.getAttribute("data-id") } : null; },
    over: (e) => {
      const box = el.getBoundingClientRect();
      if (e.clientX > box.right - 32) el.scrollLeft += 14; else if (e.clientX < box.left + 32) el.scrollLeft -= 14;
      let over = null;
      for (const n of el.children) {
        const b = n.getBoundingClientRect(), lane = n.getAttribute("data-lane"), on = e.clientX >= b.left && e.clientX <= b.right && s.columns.includes(lane);
        if (on) over = lane;
        n.toggleAttribute("data-over", on);
      }
      return over;
    },
    drop: (d) => s.move(d.id, d.over),
  });
  el.addEventListener("keydown", (e) => {
    const li = e.target.closest(".mk-card"), side = getComputedStyle(el).direction === "rtl" ? -1 : 1, step = { "[": -1, "]": 1, ArrowLeft: e.altKey && -side, ArrowRight: e.altKey && side }[e.key];
    if (!li || !step || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    s.move(li.getAttribute("data-id"), s.columns[s.columns.indexOf(li.closest(".lane").getAttribute("data-lane")) + step], true);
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
  const name = (x) => String((options.title ? options.title(x) : x.title || x.name) || "Untitled"), field = options.date, records = s.records = options.records || [];
  const moves = (x) => Boolean(options.onMove) && !(options.fixed && options.fixed(x)), one = (list, id) => list.find((v) => String(v.id) === id);
  const later = (v, n) => {
    if (typeof v === "string" && miniDay(v) === v.slice(0, 10) && !/[zZ]$/.test(v)) return add(v.slice(0, 10), n) + v.slice(10);
    const d = new Date(v);
    d.setDate(d.getDate() + n);
    return typeof v === "number" ? d.getTime() : typeof v === "string" ? d.toISOString() : d;
  };
  s.move = (id, by, key) => {
    const x = one(records, id), day = x && add(miniDay(x[field]), by);
    if (!x || !by || !moves(x)) return;
    const was = { [field]: x[field] }, values = { [field]: later(x[field], by) };
    if (options.end && x[options.end]) { was[options.end] = x[options.end]; values[options.end] = later(x[options.end], by); }
    const put = (next, to, turn) => {
      const n = document.activeElement, had = el.contains(n) && n.getAttribute("data-k") || "", held = had.slice(0, 2) === "i:" && had.slice(13) === id, month = s.at;
      if (held && !to) to = add(had.slice(2, 12), by);
      if (!to) to = day;
      if (held) n.setAttribute("data-k", "i:" + to + ":" + id);
      if ((s.days.get(to) || []).length > 2) s.open = to;
      if (turn && to.slice(0, 7) !== month) s.at = to.slice(0, 7);
      const stay = () => {
        s.at = month;
        if (held) n.setAttribute("data-k", had);
        s.draw();
      };
      try {
        const out = options.onMove(x.id, next);
        if (out === false) stay();
        return out;
      } catch (err) {
        stay();
        throw err;
      } finally {
        if (s.at !== month && options.onMonth) options.onMonth(s.at);
      }
    };
    const stays = () => s.records !== records && Boolean(one(s.records, id)) && miniDay(one(s.records, id)[field]) !== day, from = miniDay(x[field]);
    const text = name(x) + " moved to " + say(day, { weekday: "short", month: "short", day: "numeric", year: day.slice(0, 4) === miniDay(new Date()).slice(0, 4) ? undefined : "numeric" });
    miniMoved(s, { id, key, stays, text, go: () => put(values, "", key), undo: () => put(was, from, !el.querySelector('[data-at="' + from + '"]')) });
  };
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
      const text = name(x), cls = "mk-item" + (miniDay(x[field]) < k ? " mk-on" : ""), can = moves(x), at = { title: text, "data-move": can ? "" : null };
      const n = options.onOpen || can ? miniEl("button", cls, text, { ...at, type: "button", "data-k": "i:" + k + ":" + x.id, "aria-keyshortcuts": can ? "Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown" : null }) : miniEl("span", cls, text, at);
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
    const first = s.at + "-01", now = miniDay(new Date()), slim = s.slim = s.width > 0 && s.width < (s.slim ? 580 : 560) * miniText(), title = say(first, { month: "long", year: "numeric" });
    const loc = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale), week = loc.getWeekInfo ? loc.getWeekInfo() : loc.weekInfo;
    const starts = window.miniHome ? window.miniHome.first % 7 : week ? week.firstDay % 7 : /^(en(?!-(GB|IE|AU|NZ))|ja|ko|he|hi|pt-BR|zh-TW)/.test(String(loc)) ? 0 : 1;
    const from = add(first, -((date(first).getDay() - starts + 7) % 7)), last = add(add(first, 32).slice(0, 7) + "-01", -1), days = s.days = new Map();
    let until = from;
    while (until <= last) until = add(until, 7);
    const inMonth = records.filter((x) => { const v = x[field]; return v && (!/^\d{4}-\d\d-\d\d/.test(v) || (v < until && (options.end || v >= from))); });
    for (const x of inMonth.sort((a, b) => String(a[field]).localeCompare(String(b[field])))) {
      const a = miniDay(x[field]), b = options.end ? miniDay(x[options.end]) : "";
      if (!a) continue;
      for (let k = a < from ? from : a; k < until && k <= (b > a ? b : a); k = add(k, 1)) {
        const had = days.get(k);
        if (had) had.push(x); else days.set(k, [x]);
      }
    }
    const bar = miniEl("div", "toolbar mk-bar"), jump = (label, n, path) => {
      const b = miniEl("button", "button icon mk-turn", null, { type: "button", "aria-label": label, "data-k": label }), v = miniEl("svg", "", null, { width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.75, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" });
      v.append(miniEl("path", null, null, { d: path }));
      b.append(v);
      b.addEventListener("click", () => show(miniDay(new Date(+s.at.slice(0, 4), s.at.slice(5) - 1 + n, 1)).slice(0, 7)));
      return b;
    }, today = miniEl("button", "button quiet", "Today", { type: "button", "data-k": "today" });
    today.addEventListener("click", () => show(now.slice(0, 7)));
    const turns = miniEl("div", "toolbar mk-turns");
    turns.append(today, jump("Previous month", -1, "M10 3 5 8l5 5"), jump("Next month", 1, "m6 3 5 5-5 5"));
    bar.append(miniEl("h2", "grow", title, { "aria-live": "polite" }), turns);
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
        const d = add(k, i), td = miniEl("td", d.slice(0, 7) === s.at ? "" : "mk-out", null, { "data-at": d, "data-day": options.onDay ? d : null });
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
    if (options.onMove) table.after(miniEl("p", "mk-hint", "Hold " + (/Mac|iP/.test(navigator.platform) ? "Option" : "Alt") + " and press an arrow key to move this to another day.", { "aria-hidden": "true" }));
  });
  s.turn = (n) => show(add(s.at + "-15", n * 30).slice(0, 7));
  s.draw();
  miniWide(el, s);
  if (s.on) return;
  s.on = true;
  let wait = 0, arrow = null;
  const rest = () => { clearTimeout(wait); arrow = null; }, inside = (e) => (n) => { const b = n.getBoundingClientRect(); return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; };
  const turn = (way, d) => {
    s.turn(way);
    for (const n of el.querySelectorAll("[data-move]")) if (n.getAttribute("data-k").slice(13) === d.id) n.classList.add("mk-lifted");
    el.querySelectorAll(".mk-turn")[way > 0 ? 1 : 0].setAttribute("data-over", "");
    wait = setTimeout(turn, 900, way, d);
  };
  miniDrag(el, {
    pick: (n) => { const b = n.closest("[data-move]"), k = b && b.getAttribute("data-k"); return b ? { el: b, day: k.slice(2, 12), id: k.slice(13) } : null; },
    over: (e, d) => {
      const at = [...el.querySelectorAll("td")].find(inside(e)), to = [...el.querySelectorAll(".mk-turn")], way = to.findIndex(inside(e));
      for (const n of el.querySelectorAll("[data-over]")) if (n !== at && n !== to[way]) n.removeAttribute("data-over");
      if (at || way >= 0) (at || to[way]).setAttribute("data-over", "");
      if (way !== arrow) {
        rest();
        arrow = way;
        if (way >= 0) wait = setTimeout(turn, 600, way ? 1 : -1, d);
      }
      return at ? at.getAttribute("data-at") : null;
    },
    off: rest,
    drop: (d) => s.move(d.id, Math.round((new Date(d.over) - new Date(d.day)) / 864e5)),
  });
  el.addEventListener("keydown", (e) => {
    const b = e.target.closest("[data-move]"), side = getComputedStyle(el).direction === "rtl" ? -1 : 1;
    const by = { "[": -1, "]": 1, "{": -7, "}": 7, ...(e.altKey ? { ArrowLeft: -side, ArrowRight: side, ArrowUp: -7, ArrowDown: 7 } : {}) }[e.key];
    if (!b || !by || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    s.move(b.getAttribute("data-k").slice(13), by, true);
  });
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
    const w = s.box.clientWidth || 640, h = 220, ch = 6.5 * miniText(), n = rows.length, longest = Math.max(...rows.map((x) => x.label.length));
    if (!line && n <= 12 && longest * ch + 8 > (w - 48) / n && !real.some((v) => v < 0)) {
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
    const left = Math.max(...marks.map((v) => text(v).length)) * ch + 12, slot = (w - left - 4) / n, x = (i) => left + slot * (i + 0.5), y = (v) => 10 + (hi - v) / (hi - lo) * (h - 36);
    const svg = miniEl("svg", "", null, { viewBox: "0 0 " + w + " " + h, role: "img", tabindex: 0, "data-k": "chart", "aria-label": name + ": " + rows.slice(-60).map((v) => v.label + " " + text(v.v)).join(", ") });
    for (const v of marks) svg.append(put("line", "mk-grid", { x1: left, x2: w, y1: y(v), y2: y(v) }), put("text", "", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, text(v)));
    const short = (v) => v.length > 14 ? v.slice(0, 13) + "\u2026" : v, size = Math.min(longest, 14) * ch * 0.95, every = Math.ceil((size * 1.5 + 8 - Math.min(size, slot) / 2) / slot);
    rows.forEach((v, i) => { if ((n - 1 - i) % every === 0) svg.append(put("text", "", { x: Math.max(size / 2, Math.min(w - short(v.label).length * ch * 0.48, x(i))), y: h - 6, "text-anchor": "middle" }, short(v.label))); });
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
      const b = miniEl("button", "", "Undo", { type: "button", "aria-keyshortcuts": "Control+Z Meta+Z" }), key = (e) => {
        if (!el.isConnected || !b.isConnected) return document.removeEventListener("keydown", key);
        if (e.key.toLowerCase() !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.defaultPrevented || e.target.closest("input, textarea, [contenteditable]")) return;
        e.preventDefault();
        b.click();
      };
      b.addEventListener("click", () => { document.removeEventListener("keydown", key); close(); undo(); }, { once: true });
      document.addEventListener("keydown", key);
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
  ...EVERYDAY_BLOCKS,
  ...WAYS_BLOCKS,
  ...INSIGHTS_BLOCKS,
};

/**
 * What the pages Mini composes itself (core/ready) call beside the blocks, and no model is told of: a table's fields as the page's
 * declaration has them, so one that was added, renamed or hidden by hand (core/fieldsEdit.ts) changes the whole app by itself.
 */
export const COMPOSED: Readonly<Record<string, string>> = {
  savedViews: VIEWS_BLOCK,
  miniNamed: NAMED_BLOCK,
  miniStarts: STARTS_BLOCK,
  /** A record's file: a picture small, or its name. A press opens it large in Mini's viewer (fileView.ts), which goes on to the others in `all`. Several of one field stand beside each other. */
  miniFile: r`function miniFile(v, small, all) {
  miniCss("file", ${css.file});
  if (Array.isArray(v)) {
    if (v.length < 2) return v[0] ? miniFile(v[0], small, all) : "";
    const row = miniEl("div", "mk-files");
    row.append(...v.map((x) => miniFile(x, small, all || v)));
    return row;
  }
  const host = typeof mini === "undefined" ? null : mini, el = miniEl("button", "mk-see" + (small ? " mk-small" : ""), v.name, { type: "button", "aria-label": "Open " + v.name });
  if (!host || !host.viewFile) return miniEl("span", "", v.name);
  el.addEventListener("click", (e) => { e.stopPropagation(); host.viewFile(v, all); });
  if (!/^image\//.test(v.type)) { el.classList.add("mk-doc"); return el; }
  const seen = miniFile.seen = miniFile.seen || {}, show = (src) => {
    const img = miniEl("img", "", null, { alt: small ? "" : v.name, src });
    seen[v.id] = src;
    if (small) el.prepend(img); else el.replaceChildren(img);
  };
  if (seen[v.id]) show(seen[v.id]); else host.fileUrl(v).then(show, () => undefined);
  return el;
}`,
  /** A date or a number as this computer writes it. Each way of writing one is made once: with thousands of records, making it is the slow part. */
  written: r`function written(value, how) {
  if (isNaN(value)) return String(value);
  // The person may pick another language or place while the app is open.
  if (written.home !== window.miniHome) { written.home = window.miniHome; written.ways = null; }
  const ways = written.ways = written.ways || {}, key = typeof value + JSON.stringify(how);
  return (ways[key] = ways[key] || (typeof value === "number" ? new Intl.NumberFormat(undefined, how) : new Intl.DateTimeFormat(undefined, how))).format(value);
}`,
  /** What is read while a page is drawn, read once: `whileRead(draw)`, and in it `once(key, read)`. Outside a drawing it is read each time, and what
   * that one read goes through is read once too: a list put in order by the parts of each thing in it would else read every part for every thing. */
  readsOnce: r`function readsOnce() {
  let seen = null;
  return {
    once: (key, read) => {
      if (!seen) {
        seen = new Map();
        try { return read(); } finally { seen = null; }
      }
      if (!seen.has(key)) seen.set(key, read());
      return seen.get(key);
    },
    whileRead: (work) => {
      seen = new Map();
      try { work(); } finally { seen = null; }
    },
  };
}`,
  /** The kinds of money apps offer, and that of where the person is. */
  placeMoney: r`function placeMoney() {
  const all = { US: "USD", CA: "CAD", AU: "AUD", NZ: "NZD", GB: "GBP", IN: "INR", JP: "JPY", CN: "CNY", KR: "KRW", BR: "BRL", MX: "MXN", ZA: "ZAR", NG: "NGN", KE: "KES", CH: "CHF", SE: "SEK", NO: "NOK", DK: "DKK", PL: "PLN", TR: "TRY", ID: "IDR", PH: "PHP", SG: "SGD", AE: "AED", DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", IE: "EUR", PT: "EUR", AT: "EUR", BE: "EUR", FI: "EUR", GR: "EUR" };
  return { all: Object.values(all), here: all[window.miniHome?.country || (navigator.language || "").slice(-2)] || "USD" };
}`,
  /** Gives an element the colour of a word that has one, or, without `known`, of a name. */
  tintsBy: r`function tintsBy(hues) {
  return (el, words, known) => {
    const has = Object.hasOwn(hues, words);
    if (known && !has) return el;
    const hue = has ? hues[words] : ([...String(words)].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 997, 7) % 12) * 30;
    el.classList.add("tint");
    el.style.setProperty("--hue", hue ?? 0);
    if (hue === null) el.style.setProperty("--chroma", 0);
    return el;
  };
}`,
  /** How far along something is: a share from 0 to 1, drawn as a line. */
  shareBar: r`function shareBar(share) {
  const part = Math.round(Math.max(0, Math.min(1, share)) * 100), el = miniEl("span", "bar-track", "", { role: "img", "aria-label": part + "% done" });
  el.append(miniEl("i"));
  el.firstChild.style.width = part + "%";
  return el;
}`,
  /** A person's initials in a round mark. Everyone keeps one colour, also when only their first name was typed. */
  faceOf: r`function faceOf(name, mine) {
  const words = (name || "").trim().split(/\s+/), el = miniEl("span", "face", name ? words.map((w) => w[0]).slice(0, 2).join("").toUpperCase() : "?", { "aria-hidden": "true" });
  el.toggleAttribute("data-me", !!mine);
  el.toggleAttribute("data-none", !name);
  el.style.setProperty("--hue", [...words[0].toLowerCase()].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 200));
  return el;
}`,
  /** A row of tabs, each with the view it opens in data-view: pressed, or gone through with the arrow keys. */
  tabsBy: r`function tabsBy(tabs, show) {
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => show(tab.dataset.view));
    tab.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: tabs.length - 1, ArrowRight: 1 }[e.key];
      if (!step) return;
      const next = tabs[(i + step) % tabs.length];
      show(next.dataset.view);
      next.focus();
    });
  });
}`,
  /** Long lists drawn a hundred at a time: `const upTo = inParts(redraw)`, then `list.replaceChildren(...upTo("people", all, row))`. The button for more ends the list. */
  inParts: r`function inParts(again) {
  const drawn = {};
  return (key, all, draw) => {
    const left = all.length - (drawn[key] = drawn[key] || 100), parts = all.slice(0, drawn[key]).flatMap((x) => draw(x));
    if (left <= 0) return parts;
    const tag = parts[0].tagName, item = miniEl({ LI: "li", TR: "tr" }[tag] || "div"), more = miniEl("button", "button quiet", "Show " + Math.min(left, 100) + " more of " + left, { type: "button", "data-key": "more " + key });
    more.addEventListener("click", () => { drawn[key] += 100; again(); });
    (tag === "TR" ? item.appendChild(miniEl("td", "", null, { colspan: "99" })) : item).append(more);
    return [...parts, item];
  };
}`,
  /** Undo for what is kept as one value: `now` with what led from `was` to `after` taken back, and whatever came later as it is. Things in a list go by their `id`. */
  undoneIn: r`function undoneIn(was, after, now) {
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b), lists = [was, after, now].every(Array.isArray), all = [was, after, now].flat();
  if (same(after, now)) return was;
  if (same(was, after)) return now;
  if (lists && all.every((x) => x && x.id)) {
    const [had, then] = [was, after].map((list) => new Map(list.map((x) => [x.id, x])));
    const out = now.filter((x) => had.has(x.id) || !same(then.get(x.id), x)).map((x) => (had.has(x.id) && then.has(x.id) ? undoneIn(had.get(x.id), then.get(x.id), x) : x));
    was.forEach((x, i) => { if (!then.has(x.id)) out.splice(i, 0, x); });
    return out;
  }
  if (lists || ![was, after, now].every((x) => x && typeof x === "object" && !Array.isArray(x))) return was;
  const out = {};
  for (const key of new Set([...Object.keys(now), ...Object.keys(was)])) { const x = undoneIn(was[key], after[key], now[key]); if (x !== undefined) out[key] = x; }
  return out;
}`,
  /** Records by what `of` says of each, in the order they come: a Map from that to its records. */
  partsBy: r`function partsBy(records, of) {
  const out = new Map();
  for (const one of records) {
    const key = of(one), some = out.get(key);
    if (some) some.push(one);
    else out.set(key, [one]);
  }
  return out;
}`,
  tableFields: r`function tableFields(name, say) {
  const all = tableFields.all = tableFields.all || {}, had = all[name];
  if (had) return had;
  const t = JSON.parse(document.querySelector("script[data-mini-tables]").textContent)[name], host = typeof mini === "undefined" ? null : mini;
  const has = (f) => f in t.fields && !(t.hidden && t.hidden.includes(f)), kind = (f) => /^[a-z]*/.exec(t.fields[f] || "")[0];
  const renamed = (f) => t.labels && t.labels[f], after = (f) => String(t.fields[f]).replace(/^[^:]*:/, "").split("|").map((w) => w.trim());
  const label = (f) => renamed(f) || (f.charAt(0).toUpperCase() + f.slice(1).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").toLowerCase());
  const more = (t.added || []).filter(has), long = (f) => /^(long|files?)$/.test(kind(f));
  const other = (of, v) => {
    const all = v.ref && host && host.records ? host.records(of) : null;
    if (!all || !all.show) return v.name;
    const b = miniEl("button", "", v.name, { type: "button", title: "See its details" });
    b.style.cssText = "padding:0;border:0;background:none;color:var(--accent);font:inherit;text-align:start;overflow-wrap:anywhere;cursor:pointer";
    b.addEventListener("click", (e) => { e.stopPropagation(); all.show(v); });
    return b;
  };
  const shown = (f, r, plain) => {
    const v = r[f], k = kind(f);
    if (k === "yesno") return v ? "Yes" : "No";
    if (v === null || v === undefined || v === "" || (k === "repeat" && v === "${REPEAT_OPTIONS[0]}")) return "";
    if (k === "date" || (k === "worked" && /(day|month)s (after|before) /.test(t.fields[f]))) return say.date(v);
    if (k === "datetime") return new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    if (k === "worked" && typeof v === "number" && !plain) return v.toLocaleString(undefined, { maximumFractionDigits: 20 });
    if (k === "link") return say.name(after(f)[0], v);
    if (k === "repeat") return miniOften(v);
    if (k === "list") return v.join(", ");
    if (k === "file" || k === "files") {
      const kept = [].concat(v), beside = Object.keys(t.fields).filter((x) => /^files?$/.test(kind(x))).flatMap((x) => r[x] || []);
      if (plain || !kept.length) return kept.map((x) => x.name).join(", ");
      if (k === "file") return miniFile(v, false, beside);
      const row = miniEl("div", "mk-files");
      row.append(...kept.map((x) => miniFile(x, false, beside)));
      return row;
    }
    if (k === "record") return plain ? v.name : other(after(f)[0], v);
    if (k === "long" && !plain && host && host.long) return host.long(v);
    return k === "url" && !plain ? say.link(v) : String(v);
  };
  // One that cannot be worked out says what is in the way ("Amount is empty"). An older Mini has no words for it.
  const why = (f, r) => { const at = /ed$/.test(kind(f)) && host && host.table(name); return at && at.reason ? at.reason(r, f) : ""; };
  return all[name] = {
    has, label, renamed, shown,
    words: (f) => kind(f) === "choice" ? after(f) : null,
    added: (r) => more.filter((f) => kind(f) !== "yesno").map((f) => shown(f, r, true)),
    worked: (r) => more.filter((f) => kind(f) === "worked" && shown(f, r)).slice(0, 2).map((f) => label(f) + " " + shown(f, r)).join(" · "),
    addedChoices: more.filter((f) => kind(f) === "choice"),
    lines: (r, own, texts) => {
      const names = Object.keys(t.fields).filter((f) => has(f) && (own.includes(f) || (more.includes(f) && long(f) === Boolean(texts)))), one = (f) => [label(f), shown(f, r) || why(f, r)];
      return [...own.map((x) => typeof x !== "string" ? [has(x[0]) ? label(x[0]) : x[0], x[1](r)] : names.length ? one(names.shift()) : ["", ""]), ...names.map(one)].filter((x) => x[1]);
    },
  };
}`,
};

/** What each block calls. */
export const BLOCK_NEEDS: Readonly<Record<string, readonly string[]>> = {
  miniCss: ["miniEl"],
  miniWide: ["miniText"],
  miniFile: ["miniEl", "miniCss"],
  fields: ["miniEl", "miniCss", "miniKeep", "miniFile", "miniOften", "miniStarts"],
  miniMoved: ["undoToast"],
  board: ["miniEl", "miniCss", "miniKeep", "miniDrag", "miniMoved"],
  month: ["miniEl", "miniCss", "miniKeep", "miniDay", "miniWide", "miniDrag", "miniMoved"],
  chart: ["miniEl", "miniCss", "miniKeep", "miniWide"],
  tableFields: ["miniEl", "miniFile", "miniOften"],
  savedViews: VIEWS_NEEDS,
  miniNamed: NAMED_NEEDS,
  miniStarts: STARTS_NEEDS,
  shareBar: ["miniEl"],
  inParts: ["miniEl"],
  faceOf: ["miniEl"],
  picker: ["miniEl", "miniCss", "miniKeep"],
  undoToast: ["miniEl"],
  ...EVERYDAY_NEEDS,
  ...WAYS_NEEDS,
  ...INSIGHTS_NEEDS,
  ...HAND_NEEDS,
};
