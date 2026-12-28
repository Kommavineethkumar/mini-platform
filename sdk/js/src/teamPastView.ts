// Who changed what and when in the records an app shares, and the way back (docs/design/builder-team-data.md, "What a record was
// before"). Mini draws it in a window of its own over the app, in the app's colours, so every app has the same one and none has to
// be made with it. What goes back is said field by field before anything is changed, and a teammate's newer change stays.
import { changedFields, pastReader, putFields, putValue, rowsOf, type PastChange, type PastField, type PastPut, type PastReader, type PutField } from "./teamPast";
import { PLACED } from "./teamJoin";
import { fieldValue, labelOf, listen, readAs, short, titleOf, type TableWords } from "./teamBar";
import { isOwn } from "./teamRoles";
import type { RecordValue, TeamRecords } from "./teamRecords";
import { amount, foreign, say, why } from "./teamSay";

export type PastTeam = Pick<TeamRecords, "state" | "onState" | "past" | "records" | "may" | "me" | "store">;
export interface PastWindow { /** One record, or everything that happened. */ open(on?: { table: string; id: string }): void; close(): void }

/** How many more one press shows. */
const PAGE = 40;
/** The most fields told of a record as it was added or removed. */
const FIELDS = 6;
/** Several things often happen at once: they are read together. */
const CALM_MS = 300;
const holdsFile = (v: unknown) => (Array.isArray(v) ? v.length > 0 : !!v);
/** A file that no record names stays in the workspace for this long (teamFiles.ts). */
const FILE_MS = 7 * 24 * 60 * 60_000, oldFile = () => say("A file is kept for a week after it is taken off its record, so this one may not open any more.");

const WRITTEN_DATE = /^\d{4}-\d\d-\d\d(T\d\d:\d\d(:\d\d(\.\d+)?)?Z?)?$/;
/** A field's value as a person reads it, whole enough to tell two of them apart. `linked`: what a record of another table is called. */
export function pastValue(v: unknown, f: PastField, linked: (table: string, id: unknown) => string): string {
  if (v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length)) return say("empty");
  if (f.type === "link") return (f.table && linked(f.table, v)) || say("one that was removed");
  if (Array.isArray(v)) return short(v.map((x) => (f.type === "file" ? pastValue(x, f, linked) : String(x))).join(", "), f.type === "file" ? 600 : 160);
  if (typeof v === "object") { const { name } = v as { name?: unknown }; return typeof name === "string" && name ? short(name, 80) : say(f.type === "record" ? "a record" : "a file"); }
  if (f.type === "long") return short(String(v), 600);
  // A day or a time that an app keeps as words is still a day or a time.
  const dated = /^date/.test(f.type) ? f.type : typeof v === "string" && WRITTEN_DATE.test(v) ? (v.length > 10 ? "datetime" : "date") : "";
  return (typeof v === "string" && !dated ? short(v, 160) : fieldValue(v, dated || f.type)) || String(v);
}
/** Two long texts that begin the same are told from a little before where they part. */
export function apart(was: string, now: string): [string, string] {
  let i = 0;
  while (i < was.length && was[i] === now[i]) i++;
  const from = i > 60 ? was.lastIndexOf(" ", i - 24) + 1 : 0;
  return [was, now].map((t) => short(`${from ? "…" : ""}${t.slice(from)}`, 180)) as [string, string];
}
const dayOf = (at: number, now: number): string => {
  const d = new Date(at), today = new Date(now), before = new Date(now);
  before.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return say("Today");
  if (d.toDateString() === before.toDateString()) return say("Yesterday");
  return d.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", ...(d.getFullYear() === today.getFullYear() ? {} : { year: "numeric" }) });
};
const timeOf = (at: number) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

const CSS = [
  ":host{all:initial;color-scheme:inherit}",
  "dialog{box-sizing:border-box;width:min(34rem,calc(100vw - 2rem));height:min(40rem,calc(100vh - 4rem));padding:0;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));box-shadow:var(--pop-shadow,0 12px 40px rgb(0 0 0/.22));font:400 var(--fs-body,calc(13px*var(--text-scale,1)))/1.5 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif);overflow:hidden}",
  "dialog[open]{display:flex;flex-direction:column}",
  "dialog::backdrop{background:var(--scrim-modal,rgb(0 0 0/.35))}",
  "header{display:flex;align-items:flex-start;gap:8px;padding:16px 16px 8px}",
  "header>div{flex:1;min-width:0}",
  ".kind,.day,.when,.k,.was,.note,.quiet{color:var(--muted,GrayText)}",
  ".kind,.day,.note,.when{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)))}",
  "h2{margin:0;font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere;outline:none}",
  ".tabs{display:flex;gap:4px;padding:0 16px 10px}",
  ".tabs button{min-height:30px;padding:0 12px;border-color:transparent;border-radius:999px;color:var(--muted,GrayText)}",
  ".tabs button[aria-pressed=true]{border-color:var(--border,var(--hair,GrayText));color:inherit;background:color-mix(in srgb,currentColor 7%,transparent)}",
  ".body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 16px 16px}",
  ".body>p{margin:12px 0}",
  ".say{margin:0 16px 10px;padding:8px 12px;border-radius:var(--r-lg,10px);background:color-mix(in srgb,currentColor 7%,transparent)}",
  ".say:empty{display:none}",
  ".say[data-bad]{color:var(--danger,inherit)}",
  ".day{margin:0;padding:14px 0 6px;font-weight:500}",
  "ul{margin:0;padding:0;list-style:none}",
  "ul.sub{margin:4px 0 0;margin-inline-start:12px}",
  "ul.sub>li.row{padding:6px 0}",
  "li.row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 12px;align-items:baseline;padding:10px 0;border-top:1px solid var(--border,var(--hair,GrayText))}",
  ".day+ul>li.row:first-child{border-top:0;padding-top:4px}",
  "li.row>.wide{grid-column:1/-1}",
  ".who{min-width:0;overflow-wrap:anywhere;font-weight:500}",
  ".when{font-variant-numeric:tabular-nums;white-space:nowrap}",
  ".f{overflow-wrap:anywhere;white-space:pre-line}",
  ".was{text-decoration:line-through;text-decoration-thickness:1px}",
  ".arrow{display:inline-block;padding:0 5px;color:var(--muted,GrayText)}",
  ".arrow:dir(rtl),button[data-key=back] svg:dir(rtl){transform:scaleX(-1)}",
  ".do{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}",
  "button{box-sizing:border-box;max-width:100%;min-height:32px;padding:4px 12px;line-height:1.35;overflow-wrap:anywhere;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-lg,10px);background:transparent;color:inherit;font:inherit;font-weight:500;cursor:pointer}",
  "button:hover{border-color:var(--muted,GrayText)}",
  "button:disabled{opacity:.55;cursor:default}",
  "button.main{border-color:transparent;background:var(--accent,ButtonText);color:var(--on-accent,Canvas)}",
  "button.bad{color:var(--danger,inherit)}",
  "button.low{border-color:transparent;color:var(--muted,GrayText)}",
  "button.icon{flex:none;display:grid;place-items:center;width:32px;padding:0;border-color:transparent;color:var(--muted,GrayText)}",
  "button.name{min-height:0;padding:0;border:0;border-radius:4px;text-align:start;overflow-wrap:anywhere}",
  "button.name:hover{text-decoration:underline}",
  ":is(button,input):focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
  "fieldset{min-width:0;margin:10px 0 0;padding:12px;border:1px solid var(--border,var(--hair,GrayText));border-radius:var(--r-lg,10px)}",
  "legend{float:inline-start;width:100%;padding:0;margin-bottom:6px;font-weight:600}",
  "legend+*{clear:both}",
  "label.pick{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 10px;align-items:start;padding:5px 0;cursor:pointer}",
  "label.pick input{width:16px;height:16px;margin:2px 0 0;accent-color:var(--accent,auto)}",
  // On Linux the browser draws an empty one white, also in the dark.
  "label.pick input:not(:checked){appearance:none;border:1.5px solid var(--muted,GrayText);border-radius:4px;background:transparent}",
  "label.pick .note{grid-column:2}",
  "footer{display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;padding:12px 16px;border-top:1px solid var(--border,var(--hair,GrayText))}",
  "footer p{flex:1 1 14rem;margin:0}",
  ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  "@media (max-width:480px){dialog{width:calc(100vw - 1rem);height:calc(100vh - 2rem);max-width:none;max-height:none}}",
  "@media (pointer:coarse){button:not(.name){min-height:44px}button.icon{width:44px}button.name{min-height:44px}label.pick{padding:11px 0}}",
].join("\n");
const ICONS = { close: "M6 6l12 12M18 6L6 18", back: "M15 5l-7 7 7 7" };

export function pastWindow(doc: Document, team: PastTeam, o: { words?: TableWords; tables: readonly string[]; did(table: string, many: number): void }): PastWindow {
  const holder = doc.createElement("mini-history"), root = holder.attachShadow({ mode: "closed" }), style = doc.createElement("style"), dialog = doc.createElement("dialog");
  style.textContent = CSS;
  dialog.setAttribute("aria-labelledby", "title");
  root.append(style, dialog);

  type On = { table: string; id: string };
  let on: On | null = null, list: "all" | "gone" = "all", fromList = false;
  let reader: PastReader | null = null, loading = false, error = "", said = "", bad = false, busy = false;
  /** The change whose way back is open, what the person ticked there, and whether they see everything that was different. */
  let putting: { key: string; ticks: Map<string, boolean>; wider: boolean } | null = null;
  /** A row of many that is written out, and what is asked before it is done: many at once, or a record's past for good. */
  const spread = new Set<string>();
  let asking = "";
  let turn = 0, off: (() => void)[] = [], calm: ReturnType<typeof setTimeout> | undefined, listAt = 0;

  const keyOf = (c: PastChange) => `${c.table}/${c.id}/${c.began}`;
  const words = (table: string) => o.words?.[table];
  const fields = (table: string): readonly PastField[] => words(table)?.fields ?? [];
  /** A record as it is kept, and as the app reads it: an update may have given a field another name. */
  const keptNow = (table: string, id: string): RecordValue | null => team.records().find((r) => r.table === table && r.id === id)?.value ?? null;
  const asRead = (table: string, value: RecordValue | null): RecordValue | null => value && readAs(words(table), value);
  const current = (table: string, id: string) => asRead(table, keptNow(table, id));
  const read: PastTeam["past"]["read"] = async (q) => {
    const page = await team.past.read(q);
    return { ...page, changes: page.changes.map((c) => ({ ...c, kept: c.before, before: asRead(c.table, c.before), after: asRead(c.table, c.after) })) };
  };
  /** What goes back is what is kept, so an earlier version of the app reads it too. */
  const whole = (c: PastChange): PastPut => ({ id: c.id, value: (c.kept ?? c.before) as RecordValue, base: null });
  const some = (c: PastChange, names: readonly PastField[], now: RecordValue): PastPut => ({ id: c.id, value: putValue(now, c.kept ?? c.before ?? {}, names), base: now });
  const linked = (table: string, id: unknown) => { const v = current(table, String(id)); return v ? titleOf(table, v, o.words) : ""; };
  const nameOfOne = (table: string, value: RecordValue | null) => titleOf(table, value ?? {}, o.words);
  const manyOf = (table: string, n: number) => amount(n, words(table));
  /** "Asha changed Acme", "You put back what it was". */
  const didTo = (c: PastChange, what: string): string => {
    const { kind, mine } = c, { name } = c.by;
    if (kind === "add") return mine ? say("You added {0}", what) : say("{0} added {1}", name, what);
    if (kind === "gone") return mine ? say("You removed {0}", what) : say("{0} removed {1}", name, what);
    if (kind === "edit") return mine ? say("You changed {0}", what) : say("{0} changed {1}", name, what);
    if (c.before) return mine ? say("You put back what {0} was", what) : say("{0} put back what {1} was", name, what);
    return mine ? say("You put back {0}", what) : say("{0} put back {1}", name, what);
  };
  const writes = () => { const s = team.state(); return !s.readOnly && !s.offline; };
  /** Whose a record is, it says itself: who only adds brings back and changes their own. */
  const mayPut = (c: PastChange): boolean => writes() && (current(c.table, c.id) ? team.may("edit", c.table, c.id) : team.may("add", c.table) && (team.may("edit", c.table) || (!!c.before && isOwn(c.before, c.by.id, team.me().id))));

  // ---- drawing

  const el = (tag: string, text = "", cls = ""): HTMLElement => { const e = doc.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
  const button = (text: string, key: string, press: () => void, cls = ""): HTMLButtonElement => {
    const b = el("button", text, cls) as HTMLButtonElement;
    b.type = "button";
    b.disabled = busy;
    b.setAttribute("data-key", key);
    // The app's own code is in this page too: only a press a person made changes what everyone has.
    listen.call(b, "click", (e) => { if (e.isTrusted && !busy) press(); });
    return b;
  };
  const icon = (name: keyof typeof ICONS, label: string, press: () => void) => {
    const b = button("", name, press, "icon"), NS = "http://www.w3.org/2000/svg", svg = doc.createElementNS(NS, "svg"), path = doc.createElementNS(NS, "path");
    b.setAttribute("aria-label", label);
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    path.setAttribute("d", ICONS[name]);
    svg.append(path); b.append(svg);
    return b;
  };
  /** "Stage: Talking → Won", said to a screen reader as "Stage: was Talking, now Won". */
  const move = (f: PastField, from: unknown, to: unknown, wide = true): HTMLElement => {
    const line = el("div", "", wide ? "f wide" : "f"), [a, was] = apart(pastValue(from, f, linked), pastValue(to, f, linked));
    // Two photos are often called the same.
    const b = (f.type === "file" || f.type === "record") && a === was && a !== say("empty") ? say(Array.isArray(to) && to.length > 1 ? "other files with those names" : f.type === "file" ? "another file with that name" : "another record with that name") : was;
    const arrow = el("span", "→", "arrow");
    arrow.setAttribute("aria-hidden", "true");
    line.append(el("span", `${labelOf(f)}: `, "k"), el("span", `${say("was")} `, "sr"), el("span", a, a === say("empty") ? "k" : "was"), arrow, el("span", `, ${say("now")} `, "sr"), el("span", b));
    return line;
  };
  const facts = (table: string, value: RecordValue | null): HTMLElement[] => {
    const all = fields(table).filter((f) => f.name !== words(table)?.title && pastValue(value?.[f.name], f, linked) !== say("empty"));
    return all.slice(0, FIELDS).map((f) => { const line = el("div", "", "f wide"); line.append(el("span", `${labelOf(f)}: `, "k"), el("span", short(pastValue(value?.[f.name], f, linked), 180))); return line; });
  };
  const line = (c: PastChange, name: HTMLElement): HTMLElement => {
    const row = el("li", "", "row"), when = el("time", timeOf(c.at), "when");
    when.setAttribute("datetime", new Date(c.at).toISOString());
    row.append(name, when);
    return row;
  };
  /** A change of its place in the list alone: moved by hand, or pinned. */
  const placed = (c: PastChange): string => PLACED.filter((k) => JSON.stringify(c.before?.[k] ?? null) !== JSON.stringify(c.after?.[k] ?? null)).map((k) => (k === "~:pin" ? (c.after?.[k] === true ? say("Pinned to the top.") : say("Unpinned.")) : say("Moved in the order the team gave by hand."))).join(" ");

  /** One change to the record that is open. */
  const recordRow = (c: PastChange, later: PastChange[]): HTMLElement => {
    const now = current(c.table, c.id), row = line(c, el("span", didTo(c, foreign() ? nameOfOne(c.table, c.after ?? c.before) : "it"), "who"));
    if (c.before && c.after) {
      const moved = changedFields(c.before, c.after, fields(c.table));
      row.append(...(c.steps ?? []).map((t) => el("div", t, "f wide")));
      if (moved.length || placed(c) || !c.steps) row.append(...(moved.length ? moved.map((f) => move(f, c.before?.[f.name], c.after?.[f.name])) : [el("div", placed(c) || say("Something changed that the app does not show here."), "note wide")]));
    } else row.append(...facts(c.table, c.after ?? c.before));
    if (!mayPut(c)) return row;
    const key = keyOf(c);
    if (!now) {
      if (c.kind === "gone" && !later.length && c.before) { if (Date.now() - c.at > FILE_MS && fields(c.table).some((f) => f.type === "file" && holdsFile(c.before?.[f.name]))) row.append(el("div", oldFile(), "note wide")); const d = el("div", "", "do wide"); d.append(button(say("Put it back"), `put ${key}`, () => void put(c.table, [c], whole), "main")); row.append(d); }
      return row;
    }
    if (!c.before) return row;
    const all = putFields(c, now, later, fields(c.table));
    if (!all.length) return row;
    if (putting?.key !== key) { const d = el("div", "", "do wide"); d.append(button(say("Put back…"), `put ${key}`, () => { putting = { key, ticks: new Map(), wider: !all.some((p) => !p.wider) }; asking = ""; said = ""; draw(`pick ${key}`); })); row.append(d); return row; }
    row.append(preview(c, now, all, putting));
    return row;
  };
  const preview = (c: PastChange, now: RecordValue, all: PutField[], at: NonNullable<typeof putting>): HTMLElement => {
    const box = el("fieldset", "", "wide"), shown = all.filter((p) => !p.wider || at.wider), ticked = (p: PutField) => at.ticks.get(p.field.name) ?? p.on;
    box.append(el("legend", c.mine ? say("As it was before your change") : say("As it was before {0}'s change", c.by.name)));
    shown.forEach((p, i) => {
      const label = el("label", "", "pick"), tick = doc.createElement("input");
      tick.type = "checkbox";
      tick.checked = ticked(p);
      tick.disabled = busy;
      tick.setAttribute("data-key", i ? `tick ${p.field.name}` : `pick ${at.key}`);
      listen.call(tick, "change", () => { at.ticks.set(p.field.name, tick.checked); draw(); });
      label.append(tick, move(p.field, p.now, p.was, false));
      if (p.since) label.append(el("span", p.since.mine ? say(ticked(p) ? "You changed it since." : "You changed it since, so it stays as it is now.") : say(ticked(p) ? "{0} changed it since." : "{0} changed it since, so it stays as it is now.", p.since.name), "note"));
      if (p.field.type === "file" && holdsFile(p.was) && Date.now() - c.at > FILE_MS) label.append(el("span", oldFile(), "note"));
      box.append(label);
    });
    const d = el("div", "", "do"), names = shown.filter(ticked).map((p) => p.field), kept = keptNow(c.table, c.id) ?? now;
    const go = button(say("Put back"), "put now", () => void put(c.table, [c], () => some(c, names, kept)), "main");
    go.disabled = busy || !names.length;
    d.append(go);
    if (!at.wider && all.some((p) => p.wider)) d.append(button(say("Show what else was different"), "wider", () => { at.wider = true; draw("put now"); }));
    d.append(button(say("Cancel"), "cancel", () => { const { key } = at; putting = null; draw(`put ${key}`); }));
    box.append(d);
    return box;
  };

  /** One change in a list of many records. */
  const listRow = (c: PastChange, heading = true): HTMLElement => {
    const now = current(c.table, c.id), title = nameOfOne(c.table, c.after ?? c.before);
    const text = heading ? didTo(c, title) : title;
    const row = line(c, button(text, `open ${keyOf(c)}`, () => { listAt = body?.scrollTop ?? 0; fromList = true; show({ table: c.table, id: c.id }); }, "name who"));
    if (c.before && c.after) {
      const moved = changedFields(c.before, c.after, fields(c.table));
      const all = [...(c.steps ?? []).map((t) => el("div", t, "f wide")), ...moved.map((f) => move(f, c.before?.[f.name], c.after?.[f.name]))];
      row.append(...all.slice(0, 2));
      if (!all.length && placed(c)) row.append(el("div", placed(c), "note wide"));
      if (all.length > 2) row.append(el("div", say("and {0} more", all.length - 2), "note wide"));
    }
    if (c.kind === "gone" && !now && heading && mayPut(c)) { const d = el("div", "", "do wide"), b = button(say("Put it back"), `put ${keyOf(c)}`, () => void put(c.table, [c], whole)); b.setAttribute("aria-label", say("Put {0} back", title)); d.append(b); row.append(d); }
    return row;
  };
  /** What of these can go back as it was without touching what somebody changed since. */
  const backOf = (all: PastChange[]): PastChange[] => all.filter((c) => {
    if (!c.before || !mayPut(c)) return false;
    const now = current(c.table, c.id);
    if (c.kind === "gone") return !now;
    return !!now && c.kind === "edit" && putFields(c, now, [], fields(c.table)).some((p) => p.on);
  });
  const manyRow = (all: PastChange[], cutOff: boolean): HTMLElement => {
    const c = all[0] as PastChange, key = `many ${keyOf(all.at(-1) as PastChange)}`, open = spread.has(key), row = line(c, el("span", didTo(c, cutOff ? say("more than {0}", manyOf(c.table, all.length)) : manyOf(c.table, all.length)), "who"));
    const can = backOf(all), d = el("div", "", "do wide");
    const toggle = button(say(open ? "Hide them" : "Show them"), `spread ${key}`, () => { if (open) spread.delete(key); else spread.add(key); draw(); });
    toggle.setAttribute("aria-expanded", String(open));
    if (asking === key && can.length) {
      const rest = all.length - can.length, kept = c.kind === "gone" ? say(rest === 1 ? "The other one is here again." : "The other {0} are here again.", rest) : say(rest === 1 ? "The other one was changed since, so it stays." : "The other {0} were changed since, so they stay.", rest);
      row.append(el("div", `${say(c.kind === "gone" ? "Put {0} back for everyone?" : "Put {0} back as they were for everyone?", manyOf(c.table, can.length))}${rest ? ` ${kept}` : ""}`, "wide"));
      d.append(button(say("Put back"), `yes ${key}`, () => void put(c.table, can, (x) => {
        const kept = keptNow(x.table, x.id), now = current(x.table, x.id);
        return kept && now ? some(x, putFields(x, now, [], fields(x.table)).filter((p) => p.on).map((p) => p.field), kept) : whole(x);
      }), "main"), button(say("Cancel"), `no ${key}`, () => { asking = ""; draw(`ask ${key}`); }));
    } else {
      if (can.length) d.append(button(can.length < all.length ? say("Put {0} back…", can.length) : say("Put them all back…"), `ask ${key}`, () => { asking = key; putting = null; said = ""; draw(`yes ${key}`); }));
      d.append(toggle);
    }
    row.append(d);
    if (open) { const sub = el("ul", "", "sub wide"); sub.append(...all.map((x) => listRow(x, false))); row.append(sub); }
    return row;
  };

  let body: HTMLElement | null = null;
  function draw(focus?: string) {
    if (!holder.isConnected) return;
    const s = team.state(), inside = doc.activeElement === holder ? (root.activeElement as HTMLElement | null) : null, had = inside?.getAttribute("data-key") ?? null, top = body?.scrollTop ?? 0;
    const all = reader?.rows() ?? [], now = on ? current(on.table, on.id) : null;
    const head = el("header"), texts = el("div"), title = el("h2");
    title.id = "title"; title.tabIndex = -1;
    if (on) {
      const name = nameOfOne(on.table, now ?? all.find((c) => c.after ?? c.before)?.before ?? all[0]?.after ?? null);
      if (fromList) head.append(icon("back", say("Back to all changes"), backToList));
      texts.append(el("span", say(now || !all.length ? "History" : "History of a removed record"), "kind"));
      title.textContent = name.charAt(0).toUpperCase() + name.slice(1);
    } else { title.textContent = say("History"); texts.append(title, el("span", say("What everyone did with these records in the last {0} days", reader?.days() ?? 90), "kind")); }
    if (on) texts.append(title);
    head.append(texts, icon("close", say("Close"), close));
    const parts: HTMLElement[] = [head];
    // Who only looks is not shown what was removed.
    if (!on && !s.readOnly) {
      const tabs = el("div", "", "tabs");
      for (const [k, label] of [["all", say("All changes")], ["gone", say("Removed")]] as const) { const b = button(label, `tab ${k}`, () => { if (list !== k) { list = k; show(null); } }); b.setAttribute("aria-pressed", String(list === k)); tabs.append(b); }
      parts.push(tabs);
    }
    const news = el("div", said, "say");
    news.setAttribute("role", bad ? "alert" : "status");
    if (bad) news.setAttribute("data-bad", "");
    const main = el("div", "", "body");
    parts.push(news, main);
    if (error) { const p = el("p", error); p.setAttribute("role", "alert"); main.append(p, button(say("Try again"), "again", () => void load())); }
    else if (loading && !all.length) main.append(el("p", say("Looking it up…"), "quiet"));
    else {
      const shown = !on && list === "gone" ? all.filter((c) => !current(c.table, c.id)) : all;
      if (!shown.length) main.append(el("p", on ? say("Nothing changed here since this app keeps a history. What changes from now on is told here.") : list === "gone" ? say("No removed records. What someone removes can be put back from here.") : say("Nothing changed yet. What anyone adds, changes or removes from now on is told here."), "quiet"));
      let day = "", ul: HTMLElement | null = null;
      const add = (at: number, row: HTMLElement) => {
        const d = dayOf(at, Date.now());
        if (d !== day || !ul) { day = d; ul = el("ul"); const h = el("h3", d, "day"); main.append(h, ul); }
        ul.append(row);
      };
      if (on) shown.forEach((c, i) => { add(c.at, recordRow(c, shown.slice(0, i))); });
      else { const rows = rowsOf(shown); for (const r of rows) "one" in r ? add(r.one.at, listRow(r.one)) : add((r.all[0] as PastChange).at, manyRow(r.all, r === rows.at(-1) && !!reader?.more())); }
      if (reader?.more()) { const d = el("div", "", "do"), b = button(say(loading ? "Looking it up…" : "Show earlier"), "earlier", () => void load(true)); if (loading) b.disabled = true; d.append(b); main.append(d); }
    }
    if (on && all.length && !error && writes() && team.may("manage")) {
      const foot = el("footer");
      if (asking === "forget") foot.append(el("p", say(now ? "Delete what it was before? Nobody can put any of that back then. The record itself stays." : "Delete it for good? Nobody can put it back then.")), button(say("Cancel"), "no forget", () => { asking = ""; draw("forget"); }), button(say("Delete for good"), "yes forget", () => void forget(), "bad"));
      else foot.append(button(say(now ? "Delete this history…" : "Delete for good…"), "forget", () => { asking = "forget"; putting = null; draw("no forget"); }, "low"));
      parts.push(foot);
    }
    dialog.replaceChildren(...parts);
    body = main;
    main.scrollTop = top;
    const find = (key: string | null | undefined) => (key ? [...dialog.querySelectorAll<HTMLElement>("[data-key]")].find((b) => b.getAttribute("data-key") === key && !(b as HTMLButtonElement).disabled) : undefined);
    const to = find(focus) ?? find(had);
    if (to) to.focus({ preventScroll: !focus });
    else if (focus !== undefined || had || !inside) title.focus({ preventScroll: true });
    if (focus && to) to.scrollIntoView?.({ block: "nearest" });
  }

  // ---- doing

  const cut = (rows: PastChange[]) => { const last = rowsOf(rows).at(-1); return !on && !!last && "all" in last; };
  async function load(further = false) {
    const mine = ++turn;
    reader ??= pastReader({ read }, on ? [on.table] : o.tables, on ? { id: on.id } : list === "gone" ? { gone: true } : {});
    loading = true; error = "";
    draw();
    try { if (further || !reader.begun()) {
      await reader.further(PAGE);
      // Many done in one go are told with how many they were, so what is cut off there is read on.
      for (let i = 0; i < 5 && reader.more() && cut(reader.rows()) && mine === turn; i++) await reader.further(PAGE);
    } else await reader.fresh();
    }
    catch (e) { if (mine !== turn) return; if (reader.rows().length) { said = whyOf(e); bad = true; } else error = whyOf(e); }
    if (mine !== turn) return;
    loading = false;
    draw();
  }
  const whyOf = (e: unknown) => (e instanceof Error && e.message ? why(e.message) : say("That did not work. Try again."));
  function show(next: On | null) {
    on = next; reader = null; putting = null; asking = ""; said = ""; bad = false; body = null;
    void load();
    draw("");
  }
  const backToList = () => { fromList = false; const at = listAt; show(null); void Promise.resolve().then(async () => { for (let i = 0; i < 50 && loading; i++) await new Promise((r) => setTimeout(r, 40)); if (body && !on) body.scrollTop = at; }); };
  async function put(table: string, from: PastChange[], how: (c: PastChange) => PastPut) {
    const s = team.state();
    if (busy || s.offline) return;
    busy = true; said = from.length > 1 ? say("Putting them back…") : ""; bad = false; draw();
    let many = 0;
    try {
      const r = await team.past.putBack(table, from.map(how));
      many = r.done.length;
      const left = r.left.length;
      if (!left) said = many > 1 ? say("{0} put back.", manyOf(table, many)) : say("Put back.");
      else if (from.length === 1) { said = current(table, from[0]?.id ?? "") && !from[0]?.after ? say("It is here again already.") : say("Someone else changed this first, so nothing was put back. Look at what it is now."); bad = true; }
      else said = `${say("{0} put back.", manyOf(table, many))} ${say(left === 1 ? "One was changed by someone else first, so it stays as it is." : "{0} were changed by someone else first, so they stay as they are.", left)}`;
      putting = null; asking = "";
    } catch (e) { said = whyOf(e); bad = true; }
    busy = false;
    if (many) o.did(table, many);
    await load();
    draw("");
  }
  async function forget() {
    if (!on || busy) return;
    busy = true; draw();
    try { await team.past.forget(on.table, on.id); asking = ""; said = say("Deleted for good."); bad = false; reader = null; } catch (e) { said = whyOf(e); bad = true; }
    busy = false;
    const text = said, wrong = bad, was = on;
    // Of a removed record nothing is left to look at.
    if (!wrong && !current(was.table, was.id)) { fromList = false; show(null); said = text; }
    await load(); draw("");
  }

  const close = () => {
    turn++;
    clearTimeout(calm);
    for (const f of off) f();
    off = []; reader = null; busy = false; body = null;
    if (dialog.open) dialog.close();
    holder.remove();
  };
  /** Somebody did something: told here as well, without moving what the person looks at. */
  const look = () => { clearTimeout(calm); calm = setTimeout(() => { if (!holder.isConnected) return; if (busy || loading) look(); else void load(); }, CALM_MS); };

  // The app's own shortcuts and "press outside to close" are for its page, not for what is pressed in here.
  for (const type of ["keydown", "keyup", "keypress", "input", "change", "click", "pointerdown", "mousedown"]) dialog.addEventListener(type, (e) => e.stopPropagation());
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (busy) return;
    if (putting) { const { key } = putting; putting = null; draw(`put ${key}`); } else if (asking) { const was = asking; asking = ""; draw(was === "forget" ? was : `ask ${was}`); } else close();
  });
  dialog.addEventListener("click", (e) => { if (e.target === dialog && !putting && !asking && !busy) close(); });

  return {
    close,
    open(at) {
      close();
      if (!team.state().past) return;
      doc.body.append(holder);
      dialog.showModal();
      fromList = false; list = "all"; spread.clear();
      off = [team.onState(() => { if (!team.state().past) close(); else look(); }), ...o.tables.map((t) => team.store(t).subscribe(look))];
      show(at ?? null);
    },
  };
}
