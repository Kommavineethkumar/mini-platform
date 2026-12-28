// What a new record of a made app starts from (docs/design/builder-app-starts.md): values kept under a name, for the person alone or for
// everyone who uses the shared records, so nobody fills in the same fields again and again. Kept by `mini.starts(table)`, which is the
// keeper of the saved views (views.ts) with its own place and its own room. This is what a person sees of it: `fields` (blocks.ts) puts it
// into every form Mini draws, so the editor, the ready-made apps and a form of the app's own have it alike.

const r = String.raw;
const css = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mk-start{padding-bottom:14px;border-bottom:1px solid var(--border)}.mk-start[hidden],.mk-keep[hidden]{display:none}.mk-from{display:flex;gap:8px}.mk-from>select{flex:1;min-width:0}.mk-from>.button{flex:none}.mk-start>.sub:empty,.mk-keep>.sub:empty{display:none}.mk-keep{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px}.mk-keep>.button{margin-inline-start:-8px;padding-inline:8px;color:var(--muted)}.mk-keep>.button:hover{color:var(--text)}.mk-ticks{display:grid;gap:4px;max-height:38vh;margin:0;padding:0;border:0;overflow:auto}.mk-ticks legend{padding:0 0 4px;color:var(--muted);font-size:12px;font-weight:500}.mk-ticks .mk-check{min-height:32px}.mk-ticks .mk-check>span{min-width:0;overflow-wrap:anywhere}.mk-ticks .sub{margin-inline-start:8px;font-size:inherit}",
);

/**
 * `miniStarts(o)`: `top` is "Start from" for a new record, there once there is a template; `foot` is "Save as template"; `none()` puts
 * the first back to Blank. `all`: the fields of the form (blocks.ts). What was typed and what the app gave (`given`) stay as they are:
 * a template fills in the rest, and another one takes back what the one before filled in.
 */
export const STARTS_BLOCK = r`function miniStarts(o) {
  miniCss("starts", ${css});
  const { el, all, id, host, table, given } = o, off = { top: "", foot: "", none: () => {} };
  const api = host && host.starts && !el.closest("fieldset:disabled") && (!host.can || host.can("add", table)) ? host.starts(table) : null;
  // A number no two may have, and a file, belong to one record. A form with a field or two needs no template.
  const some = () => all.filter((f) => f.type !== "file" && !f.only && !f.input.closest("[hidden]"));
  if (!api || all.filter((f) => f.type !== "file" && !f.only).length < 3) return off;
  const line = () => miniEl("span", "sub", "", { role: "status" }), top = miniEl("div", "label whole mk-start", null, { hidden: "" }), from = miniEl("div", "mk-from"), foot = miniEl("div", "whole mk-keep"), filled = line(), saved = line(), at = "mini-start-" + (miniStarts.count = (miniStarts.count || 0) + 1);
  const select = miniEl("select", "field", null, { id: at, "data-k": "start" }), edit = miniEl("button", "button quiet", "Edit template", { type: "button" }), save = miniEl("button", "button quiet", "Save as template", { type: "button" });
  from.append(select, edit);
  top.append(miniEl("label", "", "Start from", { for: at }), from, filled);
  foot.append(save, saved);
  const noon = (x) => new Date(x).setHours(12, 0, 0, 0), dated = (f) => /^date/.test(f.input.type);
  const day = (n, f, time) => { const d = new Date(); d.setDate(d.getDate() + n); return new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) + (f.input.type === "date" ? "" : "T" + (time || "09:00")); };
  // What a field holds, as a template keeps it: a day is so many days from the one the record is made on.
  const held = (f) => {
    const x = f.raw();
    if (typeof x === "boolean") return x || f.was ? x : undefined;
    if (f.far) return x || undefined;
    if (!x.trim()) return undefined;
    if (!dated(f)) return x;
    const n = Math.round((noon(x.slice(0, 10) + "T12:00") - noon((id && o.made) || Date.now())) / 864e5);
    return n < 0 ? undefined : { in: n, ...(x.length > 10 ? { at: x.slice(11, 16) } : {}) };
  };
  const word = (f, x) => {
    if (typeof x === "boolean") return x ? "Yes" : "No";
    if (typeof x === "object") return x.name || new Intl.RelativeTimeFormat(document.documentElement.lang || undefined, { numeric: "auto" }).format(x.in, "day") + (x.at ? ", " + x.at : "");
    const one = f.input.tagName === "SELECT" && [...f.input.options].find((n) => n.value === x);
    return one ? one.textContent : x.length > 80 ? x.slice(0, 80) + "…" : x;
  };
  const cap = (f) => f.label.charAt(0).toUpperCase() + f.label.slice(1);
  // A field may be called something else today, or in the version a teammate has: kept under its first name, read under today's; a linked record that was joined into another is that one.
  const about = (k) => (api.field ? api.field(k) : { names: [], was: {} }), oldest = (k) => about(k).names.filter((n) => about(n).names[0] === k).at(-1) || k;
  const list = () => api.list().map((v) => ({ ...v, set: Object.fromEntries(Object.entries(v.state.set || {}).map(([k, x]) => { const a = about(k); const n = a.names[0] || k; return [n, typeof x !== "string" ? x : Object.hasOwn(a.was, x) ? a.was[x] : api.linked ? api.linked(n, x) : x]; })) }));
  let now = "", drawn = "", put = {};
  const one = () => list().find((v) => v.id === now) || null;
  // The field may be of another kind here than where the template was made: a link to another app's record is a name in a line of text.
  const turned = (f, x) => {
    if (f.type === "yesno") return typeof x === "boolean" ? x : undefined;
    if (dated(f)) return typeof x === "object" && Number.isInteger(x.in) ? day(x.in, f, x.at) : undefined;
    if (f.far) return typeof x === "string" ? { ref: "", name: x } : x.name ? x : undefined;
    return typeof x === "string" ? x : /^(text|long|list|choice|record)$/.test(f.type) ? x.name : undefined;
  };
  const lay = (v) => {
    for (const f of all) if (f.name in put && JSON.stringify(f.raw()) === put[f.name]) f.set(f.was);
    put = {};
    const did = [];
    for (const f of v ? some() : []) {
      const x = v.set[f.name], g = given[f.name], had = f.raw();
      if (x === undefined || f.typed || (g !== undefined && g !== null && g !== "")) continue;
      const to = turned(f, x);
      if (to !== undefined) f.set(to);
      // What it named is gone, or the field takes something else by now.
      if (to === undefined || (typeof to === "string" && (f.input.tagName === "SELECT" ? f.input.value !== to : !f.input.value))) { f.set(had); continue; }
      put[f.name] = JSON.stringify(f.raw());
      did.push(cap(f));
    }
    filled.textContent = v ? "Fills in: " + (did.join(", ") || "nothing") : "";
    o.after();
  };
  const paint = () => {
    if (id) return;
    const rows = list(), v = one(), key = JSON.stringify([rows.map((x) => [x.id, x.name, x.team, x.may]), now]);
    if (key === drawn) return;
    drawn = key;
    const group = (label, of) => { const g = miniEl("optgroup", "", null, { label }); g.append(...of.map((x) => miniEl("option", "", x.name, { value: x.id }))); return of.length ? [g] : []; };
    select.replaceChildren(miniEl("option", "", "Blank", { value: "" }), ...group("Yours", rows.filter((x) => !x.team)), ...group("The team's", rows.filter((x) => x.team)));
    now = select.value = v ? now : "";
    edit.hidden = !(v && v.may);
    top.hidden = !rows.length;
  };
  const ask = (v) => {
    saved.textContent = "";
    const box = miniEl("fieldset", "mk-ticks"), ticks = [];
    box.append(miniEl("legend", "", "What it fills in"));
    for (const f of some()) {
      const kept = v ? v.set[f.name] : undefined, x = kept !== undefined && !f.typed ? kept : held(f);
      if (x === undefined) continue;
      // Of a record that is there, its name is its own, and so is what every new one starts with anyway.
      const on = kept !== undefined || (id ? f.name !== o.title && String(o.blank[f.name] ?? (f.input.tagName === "SELECT" ? f.input.options[0].value : "")) !== String(f.raw()) : JSON.stringify(f.raw()) !== JSON.stringify(f.was));
      const row = miniEl("label", "mk-check"), tick = miniEl("input", "", null, { type: "checkbox" }), said = miniEl("span", "", cap(f));
      tick.checked = on;
      said.append(miniEl("span", "sub", word(f, x)));
      row.append(tick, said);
      box.append(row);
      ticks.push([f.name, x, tick]);
    }
    if (!ticks.length) { saved.textContent = "Fill in something first."; return; }
    const out = (set) => ({ set: Object.fromEntries(Object.entries(set).map(([k, x]) => [oldest(k), x])) });
    miniNamed({
      api, one: v, title: v ? "Edit template" : "Save as template", name: "", body: box, was: v && out(v.set),
      words: ["Everyone who can add records here can start from it.", "Nobody else can start from it then.", "Nobody else sees this template."],
      state: () => {
        const set = v ? { ...v.set } : {};
        for (const [k, x, tick] of ticks) if (tick.checked) set[k] = x; else delete set[k];
        return Object.keys(set).length ? out(set) : "Tick at least one field.";
      },
      done: (to) => {
        if (id) saved.textContent = "Saved. A new one can start from it.";
        else { now = to; paint(); if (v) lay(one()); }
        (id || !v ? save : select).focus();
      },
      // Beside the button, since the page behind the form can't be reached.
      tell: (text, undo) => {
        saved.textContent = text;
        const b = undo && miniEl("button", "button quiet", "Undo", { type: "button" });
        if (b) { b.addEventListener("click", () => { saved.textContent = ""; undo(); }, { once: true }); saved.append(b); }
        save.focus();
      },
      gone: () => { now = ""; paint(); lay(null); },
      back: (to) => { now = to; paint(); lay(one()); if (!Object.keys(put).length) filled.textContent = ""; select.focus(); },
    });
  };
  select.addEventListener("change", () => { now = select.value; paint(); lay(one()); });
  edit.addEventListener("click", () => { const v = one(); if (v) ask(v); });
  save.addEventListener("click", () => ask());
  // One listener for each table, however often its form is opened.
  const seen = miniStarts.seen = miniStarts.seen || {};
  if (!seen[table]) api.onChange(() => seen[table]());
  seen[table] = paint;
  paint();
  return { top, foot, none: () => { now = ""; put = {}; filled.textContent = ""; paint(); } };
}`;
export const STARTS_NEEDS: readonly string[] = ["miniEl", "miniCss", "miniNamed"];
