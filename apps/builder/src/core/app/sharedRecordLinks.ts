// A record of another app in a field of this one: `"customer": "record: customer"` (docs/design/builder-app-record-links.md). The
// person picks it from the apps that keep customers, sees its details as they are there now, and opens it in its own app.
//
// It is a part of the handle of `mini.records(kind)` (sharedRecords.ts), which finds the apps, asks the person and brings the rows:
//   pick(now)    Mini's own window to look one up; what was picked, null when it was taken off, undefined when it was closed
//   at(value)    how the record stands: { state: "here" | "looking" | "away" | "gone" | "asks" | "name", name, row?, says }
//   show(value)  its live details in a small window, with a way to open it in its app
//   open(value)  opens it in its app: "" when it did, else one plain sentence
// What a field keeps is `{ ref, name }`: the name as it was picked, so it can be read with that app off, on another device and by a
// teammate. `ref` is "" for a name nobody has linked. The name shown is the one the other app has now; looking never writes.
//
// Pure: no DOM at module level, no Preact. Both functions are serialised with `toString()`: they reference nothing outside their body.
import type { OpenAnswer } from "./links";
import type { OtherRecord, OthersKnown, TableSpec } from "./records";
import type { RecordsHandle, RecordsInfo, RecordTools, SharedRecordRow } from "./sharedRecords";
import { SHOW_PRESS_MS } from "./shows";

/** The intent that opens one record of a made app: `{ set, id }`, to the app that keeps it (CONTRACT § 3.8). */
export const SHOW_RECORD = "show.record";

/** The kinds of record the fields of an app look for in other apps, each once. */
export const linkedKinds = (tables: readonly TableSpec[]): string[] => [...new Set(tables.flatMap((t) => [...t.fields, ...(t.hidden ?? [])].flatMap((f) => (f.type === "record" && f.kind ? [f.kind] : []))))];

const LINKS_CALL = /(?<![\w$.])mini\s*\.\s*records\s*\([^)]*\)\s*\.\s*(?:pick|at|show|open)(?![\w$])/;
/** Whether the page has a field of this type, or uses the windows for a record it keeps itself. */
export const usesRecordLinks = (html: string, tables: readonly TableSpec[]): boolean => linkedKinds(tables).length > 0 || LINKS_CALL.test(html);

/** For the models: one line, at the end of what they are told of other apps' records. */
export const RECORD_LINK_TEXT = `- To point at a record that another of the person's apps keeps (a customer), declare "customer": "record: customer". It holds { ref, name } or null. On a press, await mini.records("customer").pick(job.customer) looks one up: { ref, name }, null when taken off, undefined when closed. Show job.customer.name as a button that calls mini.records("customer").show(job.customer). Copy no other field of it.`;

export type RecordStanding = { state: "here" | "looking" | "away" | "gone" | "asks" | "name"; name: string; appName: string; row?: SharedRecordRow; says: string };
/** What this file adds to the handle of a kind. */
export interface RecordLinks extends OthersKnown {
  pick(now?: unknown): Promise<OtherRecord | null | undefined>;
  at(value: unknown): RecordStanding;
  show(value: unknown): void;
  open(value: unknown): Promise<string>;
}

/** The part as sharedRecords.ts takes it: the source of a function `(handle, tools) => members`. */
export const recordLinksPart = (): string => `(handle,tools)=>(${recordLinks.toString()})(window,handle,tools,(${linkWindows.toString()}),${JSON.stringify({ intent: SHOW_RECORD, pressMs: SHOW_PRESS_MS })})`;

type ShowHost = { show?(intent: string, data: Record<string, unknown>, to?: string): Promise<OpenAnswer> };

function recordLinks(win: Window, handle: RecordsHandle, tools: RecordTools, makeWindows: typeof linkWindows, cfg: { intent: string; pressMs: number }): RecordLinks {
  // Taken now, before the app's script can replace it. Older web views do not have it; the time of the press stands in.
  const activation = (win.navigator as { userActivation?: { isActive: boolean } }).userActivation;
  let pressedAt = 0;
  for (const type of ["pointerdown", "click", "keydown"]) win.addEventListener(type, (e) => { if (e.isTrusted) pressedAt = Date.now(); }, true);

  let rows: SharedRecordRow[] = [];
  let info: RecordsInfo = { state: "looking", says: "", sources: [], more: false, sample: false };
  const names = new Map<string, string>();
  const told = new Set<() => void>();
  const heard = new Set<() => void>();
  let on = false;
  /** Looks from now on. It asks the person nothing: an app they have not chosen, or have not said yes to, is not read. */
  const watch = () => {
    if (on) return;
    on = true;
    handle.watch((now, how) => {
      rows = now;
      info = how;
      let changed = false;
      const there = new Set(rows.map((r) => r.ref));
      // One that was joined into another goes by the other's name.
      for (const r of rows)
        for (const ref of [r.ref, ...(r.was ?? []).filter((x) => !there.has(x))]) {
          if (names.get(ref) === r.name) continue;
          names.set(ref, r.name);
          changed = true;
        }
      for (const fn of [...heard]) fn();
      if (changed) for (const fn of [...told]) fn();
    });
  };
  const refOf = (v: unknown): OtherRecord => {
    const k = (v && typeof v === "object" ? v : {}) as { ref?: unknown; name?: unknown };
    return { ref: typeof k.ref === "string" ? k.ref : "", name: typeof k.name === "string" ? k.name : typeof v === "string" ? v : "" };
  };
  const partsOf = (ref: string) => {
    const m = /^([^/]+)\/([^/]+)\/(.+)$/.exec(ref);
    return m ? { app: m[1] as string, set: m[2] as string, id: m[3] as string } : null;
  };

  const at = (value: unknown): RecordStanding => {
    const { ref, name } = refOf(value);
    const is = partsOf(ref);
    const says = (state: RecordStanding["state"], words: string, appName = "", row?: SharedRecordRow): RecordStanding => ({ state, name: row?.name || names.get(ref) || name, appName, says: words, ...(row ? { row } : {}) });
    if (!is) return says("name", "Only its name is kept here. Choose one to see its details.");
    watch();
    const row = rows.find((r) => r.ref === ref) ?? rows.find((r) => r.was?.includes(ref));
    if (row) return says("here", "", row.appName, row);
    const from = info.sources.find((s) => s.app === is.app && s.set === is.set) ?? info.sources.find((s) => s.app === is.app);
    const app = from?.appName ?? "";
    if (info.state === "looking" || from?.state === "waiting") return says("looking", "Looking…", app);
    if (from?.state === "ready") return says("gone", info.more ? `It is not among the latest ones in ${app}, which are the ones shown here.` : `It is not in ${app} here. It was removed, or a teammate keeps it and has not shared it.`, app);
    if (from?.state === "asks") return says("asks", `Mini asks you before this app looks in ${app}.`, app);
    if (from?.state === "free") return says("asks", `This app does not look in ${app} here.`, app);
    if (from) return says(from.state === "gone" ? "away" : "asks", from.says, app);
    // Not among the apps that keep this kind: turned off, taken away, or never on this device.
    return says("away", info.state === "problem" ? info.says : "The app it is kept in is not here, or it is turned off.");
  };

  let asking = false;
  const open = async (value: unknown): Promise<string> => {
    const is = partsOf(refOf(value).ref);
    if (!is) return "Only its name is known, so there is nothing to open.";
    const host = tools.host as unknown as ShowHost;
    if (tools.preview || typeof host.show !== "function") return "This opens once the app is added to Mini. Nothing opens in this preview.";
    if (asking) return "Mini is already opening something from this app.";
    // One press, one thing, as with `mini.show` (shows.ts).
    if (!(pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive))) return "Something is opened only when you press a button for it.";
    pressedAt = 0;
    asking = true;
    const app = info.sources.find((s) => s.app === is.app)?.appName || "The app it is kept in";
    try {
      const answer = await host.show(cfg.intent, { set: is.set, id: is.id }, is.app);
      if (answer.ok || answer.status === "cancelled") return "";
      if (answer.status === "none") return `${app} is not here, or it is turned off.`;
      return answer.message || `${app} could not open it. Try again.`;
    } catch (e) {
      return (e instanceof Error && e.message) || `${app} could not open it. Try again.`;
    } finally {
      asking = false;
    }
  };

  let made: ReturnType<typeof linkWindows> | null = null;
  const windows = () => (made ??= makeWindows(win.document, {
    words: tools.words,
    watch: (fn) => {
      heard.add(fn);
      watch();
      return () => void heard.delete(fn);
    },
    now: () => ({ rows, info }),
    choose: () => handle.choose(),
    at,
    open,
  }));
  return {
    nameOf: (ref) => names.get(ref) ?? "",
    named: (name) => {
      const said = name.trim().toLowerCase();
      const found = said && !info.sample ? rows.filter((r) => r.name.trim().toLowerCase() === said) : [];
      return found.length === 1 && found[0] ? { ref: found[0].ref, name: found[0].name } : null;
    },
    onNames: (fn) => {
      told.add(fn);
      watch();
    },
    pick: (now) => {
      const is = refOf(now);
      return windows().pick(is.ref || is.name ? is : null);
    },
    at,
    show: (value) => windows().show(refOf(value)),
    open,
  };
}

/** Mini's two windows for a record of another app, in a page of an app: looking one up, and its details. Serialised into the page. */
function linkWindows(doc: Document, io: {
  words: { one: string; many: string };
  watch(fn: () => void): () => void;
  now(): { rows: SharedRecordRow[]; info: RecordsInfo };
  choose(): Promise<RecordsInfo>;
  at(value: unknown): RecordStanding;
  open(value: unknown): Promise<string>;
}) {
  const CSS = [
    ":host{all:initial}",
    "[hidden]{display:none!important}",
    "dialog{box-sizing:border-box;width:min(27rem,calc(100vw - 2rem));max-height:min(36rem,calc(100vh - 4rem));padding:0;border:1px solid var(--border,var(--hair));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));box-shadow:var(--pop-shadow,none);font:400 var(--fs-body,calc(13px*var(--text-scale,1)))/1.5 var(--font,system-ui,sans-serif);overflow:hidden}",
    "dialog[open]{display:flex;flex-direction:column}",
    "dialog::backdrop{background:var(--scrim-modal,transparent)}",
    "header,footer{display:flex;align-items:center;gap:var(--sp-2,8px);padding:var(--sp-3,12px) var(--sp-4,16px)}",
    "header{align-items:flex-start;padding-top:var(--sp-4,16px)}",
    "header>div{flex:1;min-width:0}",
    "footer{flex-wrap:wrap;justify-content:flex-end;border-top:1px solid var(--border,var(--hair))}",
    "footer .left{margin-inline-end:auto}",
    "h2{margin:0;font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere;outline:none}",
    "p{margin:0;overflow-wrap:anywhere}",
    ".quiet,dt,small{color:var(--muted)}",
    "small,.kind{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)))}",
    ".kind{color:var(--muted)}",
    ".body{flex:1 1 auto;min-height:0;overflow:auto;display:grid;align-content:start;gap:var(--sp-3,12px);padding:var(--sp-1,4px) var(--sp-4,16px) var(--sp-4,16px)}",
    ".find{padding:0 var(--sp-4,16px) var(--sp-2,8px)}",
    "input{box-sizing:border-box;width:100%;min-height:2.25rem;padding:var(--sp-1,4px) var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:var(--page,transparent);color:inherit;font:inherit}",
    "input::placeholder{color:var(--muted)}",
    "[role=listbox]{display:grid;gap:1px;margin:0 calc(-1*var(--sp-2,8px));padding:0}",
    "[role=option]{display:flex;align-items:center;gap:var(--sp-2,8px);min-height:2.5rem;padding:var(--sp-1,4px) var(--sp-2,8px);border-radius:var(--r-lg,10px);cursor:pointer}",
    "[role=option]>span{flex:1;min-width:0;display:grid}",
    "[role=option] :is(b,small){overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    "[role=option] b{font-weight:500}",
    "[role=option].on{background:var(--hover,color-mix(in srgb,currentColor 8%,transparent))}",
    "[role=option][aria-selected=true] svg{color:var(--accent)}",
    "dl{display:grid;grid-template-columns:minmax(5rem,auto) minmax(0,1fr);gap:var(--sp-2,8px) var(--sp-4,16px);margin:0}",
    "dd{margin:0;overflow-wrap:anywhere;white-space:pre-wrap}",
    "button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:2.25rem;padding:0 var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:transparent}",
    "button:hover{border-color:var(--muted)}",
    "button.main{border-color:transparent;background:var(--accent);color:var(--on-accent,Canvas)}",
    "button.icon{flex:none;display:grid;place-items:center;width:2.25rem;padding:0;margin-block:calc(-1*var(--sp-1,4px));border-color:transparent;color:var(--muted)}",
    "input:focus{border-color:var(--accent);outline:2px solid var(--accent-soft,color-mix(in srgb,var(--accent) 25%,transparent));outline-offset:0}",
    "button:focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    ".error{color:var(--danger)}",
    "@media (pointer:coarse){button,[role=option]{min-height:2.75rem}}",
  ].join("\n");
  const SHOWN = 50;
  const holder = doc.createElement("mini-linked");
  const root = holder.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = CSS;
  const dialog = doc.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "title");
  root.append(style, dialog);
  const el = (tag: string, text = "", cls = ""): HTMLElement => {
    const e = doc.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const button = (text: string, press: () => void, cls = ""): HTMLButtonElement => {
    const b = el("button", text, cls) as HTMLButtonElement;
    b.type = "button";
    b.addEventListener("click", press);
    return b;
  };
  const drawn = (d: string, size: string) => {
    const NS = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(NS, "svg");
    const path = doc.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  };
  const { one, many } = io.words;
  const an = (word: string) => (/^[aeiou]/.test(word) ? `an ${word}` : `a ${word}`);
  const cap = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
  const said = (kind: string, v: unknown): string => {
    if (v === null || v === undefined || v === "") return "";
    // Where an app keeps which record of another app one came from, as `ref` has it: a name for programs, nothing to read.
    if (kind === "text" && /^[a-z][\w-]*(\.[\w-]+)+\/[\w-]+\/[\w-]+$/i.test(String(v))) return "";
    if (kind === "flag") return v === true ? "Yes" : "No";
    if (kind === "number" && typeof v === "number") return v.toLocaleString(undefined, { maximumFractionDigits: 10 });
    if (kind === "time" && typeof v === "number") return new Date(v).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    const day = kind === "date" || kind === "text" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v)) : null;
    return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).toLocaleDateString(undefined, { dateStyle: "medium" }) : String(v);
  };

  let stop: (() => void) | null = null;
  let done: ((v: { ref: string; name: string } | null | undefined) => void) | null = null;
  let before: Element | null = null;
  const close = (v?: { ref: string; name: string } | null) => {
    stop?.();
    stop = null;
    if (dialog.open) dialog.close();
    holder.remove();
    const back = before as HTMLElement | null;
    before = null;
    if (back?.isConnected) back.focus?.();
    const tell = done;
    done = null;
    tell?.(v);
  };
  const start = () => {
    close();
    before = doc.activeElement;
    doc.body.append(holder);
  };
  const head = (title: string, over = ""): HTMLElement => {
    const h = el("header");
    const texts = el("div");
    if (over) texts.append(el("span", over, "kind"));
    const name = el("h2", title);
    name.id = "title";
    name.tabIndex = -1;
    texts.append(name);
    const x = button("", () => close(), "icon");
    x.setAttribute("aria-label", "Close");
    x.title = "Close";
    x.append(drawn("M6 6l12 12M18 6L6 18", "16"));
    h.append(texts, x);
    return h;
  };

  const pick = (now: { ref: string; name: string } | null): Promise<{ ref: string; name: string } | null | undefined> => {
    start();
    const input = doc.createElement("input");
    input.type = "text";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = "Find by name";
    // A name nobody linked is what they most likely look for.
    if (now && !now.ref) input.value = now.name;
    for (const [k, v] of Object.entries({ role: "combobox", "aria-label": `Find ${an(one)}`, "aria-expanded": "true", "aria-controls": "list", "aria-autocomplete": "list" })) input.setAttribute(k, v);
    const find = el("div", "", "find");
    find.append(input);
    const body = el("div", "", "body");
    const list = el("div");
    list.id = "list";
    list.setAttribute("role", "listbox");
    list.setAttribute("aria-label", cap(many));
    const note = el("p", "", "quiet");
    note.setAttribute("role", "status");
    const foot = el("footer");
    let options: Array<{ take: () => void; row: HTMLElement }> = [];
    let on = 0;
    /** Mini's own question is up, because of a press here. */
    let asked = false;
    const mark = (to: number, scroll = true) => {
      options[on]?.row.classList.remove("on");
      on = Math.max(0, Math.min(options.length - 1, to));
      const row = options[on]?.row;
      if (!row) return input.removeAttribute("aria-activedescendant");
      row.classList.add("on");
      input.setAttribute("aria-activedescendant", row.id);
      if (scroll) row.scrollIntoView?.({ block: "nearest" });
    };
    const option = (title: string, under: string, picked: boolean, take: () => void) => {
      const row = el("div");
      row.id = `o${options.length}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(picked));
      const text = el("span");
      text.append(el("b", title));
      if (under) text.append(el("small", under));
      row.append(text);
      if (picked) row.append(drawn("M5 12.5l4.5 4.5L19 7.5", "16"));
      const mine = options.length;
      row.addEventListener("pointermove", () => { if (on !== mine) mark(mine, false); });
      row.addEventListener("click", take);
      options.push({ take, row });
      list.append(row);
    };
    const draw = () => {
      const { rows, info } = io.now();
      const typed = input.value.replace(/\s+/g, " ").trim();
      const words = typed.toLowerCase().split(" ").filter(Boolean);
      const others = (r: SharedRecordRow) => r.fields.map((f) => said(f.kind, f.value)).filter((v) => v && v !== r.name);
      // A number, and a yes or a no, say nothing without what they are.
      const told = (r: SharedRecordRow) => r.fields.filter((f) => said(f.kind, f.value) && f.value !== r.name).slice(0, 2).map((f) => (f.kind === "number" || f.kind === "flag" ? `${f.name}: ` : "") + said(f.kind, f.value));
      const apps = info.sources.filter((s) => s.chosen).length > 1;
      const fits = rows
        // Those whose name has the words come before those that have them elsewhere.
        .map((r) => ({ r, by: words.every((w) => r.name.toLowerCase().includes(w)) ? 0 : words.every((w) => [r.name, r.appName, ...others(r)].join(" ").toLowerCase().includes(w)) ? 1 : 2 }))
        .filter((x) => x.by < 2)
        .sort((a, b) => a.by - b.by)
        .map((x) => x.r);
      options = [];
      list.replaceChildren();
      for (const r of fits.slice(0, SHOWN)) option(r.name, [...(apps ? [r.appName] : []), ...told(r)].join(" · "), r.ref === now?.ref, () => close({ ref: r.ref, name: r.name }));
      const exact = rows.some((r) => r.name.trim().toLowerCase() === typed.toLowerCase());
      if (typed && !exact) option(`Use “${typed}”`, "Only the name, with no details", Boolean(now && !now.ref && now.name === typed), () => close({ ref: "", name: typed.slice(0, 200) }));
      if (info.state !== "looking") asked = false;
      note.textContent = (asked ? "Mini asks you first. Once you allow it, they show here." : info.state === "asks" ? `Mini asks you before this app looks in ${info.sources.filter((s) => s.state === "asks").map((s) => s.appName).join(" or ") || "it"}.` : info.says)
        || (rows.length === 0 ? `There are no ${many} there yet.`
          : fits.length === 0 ? `No ${one} with these words.`
          : fits.length > SHOWN ? `${fits.length - SHOWN} more. Type more of the name to find the right one.` : "");
      note.hidden = !note.textContent;
      const acts: HTMLElement[] = [];
      if (now) acts.push(button("Take it off", () => close(null), "left"));
      if (info.state === "choose") acts.push(button(info.sources.length === 1 && info.sources[0] ? `Look in ${info.sources[0].appName}` : "Choose an app", () => void look(), "main"));
      else if (!info.sample && info.sources.length > 0) acts.push(button(info.state === "asks" ? "Allow…" : "Choose apps…", () => void look()));
      foot.replaceChildren(...acts);
      foot.hidden = acts.length === 0;
      const mine = options.findIndex((o) => o.row.getAttribute("aria-selected") === "true");
      mark(typed || mine < 0 ? 0 : mine);
    };
    /** Which apps it looks in is asked in a window of its own, over this one. */
    const look = async () => {
      try { asked = (await io.choose()).state === "looking"; } catch { /* Closed: what was chosen before stays. */ }
      if (!dialog.open || stop === null) return;
      draw();
      input.focus();
    };
    input.addEventListener("input", draw);
    input.addEventListener("keydown", (e) => {
      if (e.isComposing) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        mark(on + (e.key === "ArrowDown" ? 1 : -1));
      } else if (e.key === "Enter") {
        e.preventDefault();
        options[on]?.take();
      }
    });
    body.append(note, list);
    dialog.replaceChildren(head(`Choose ${an(one)}`), find, body, foot);
    dialog.showModal();
    const answer = new Promise<{ ref: string; name: string } | null | undefined>((resolve) => { done = resolve; });
    stop = io.watch(draw);
    draw();
    input.focus();
    input.select();
    return answer;
  };

  const show = (value: { ref: string; name: string }) => {
    start();
    const problem = el("p", "", "error");
    problem.setAttribute("role", "alert");
    let opening = false;
    let last = "";
    const draw = (again = false) => {
      const is = io.at(value);
      // The same as it was: nothing is drawn, so that what has the keyboard keeps it.
      const key = JSON.stringify(is);
      if (key === last && !again) return;
      last = key;
      const body = el("div", "", "body");
      if (is.row) {
        const facts = el("dl");
        for (const f of is.row.fields) {
          const v = said(f.kind, f.value);
          if (v && v !== is.name) facts.append(el("dt", cap(f.name)), el("dd", v));
        }
        body.append(facts.childElementCount ? facts : el("p", "Nothing else is filled in there yet.", "quiet"));
      } else {
        const p = el("p", is.says, "quiet");
        p.setAttribute("role", "status");
        body.append(p);
      }
      if (problem.textContent) body.append(problem);
      const foot = el("footer");
      if (is.state === "asks") foot.append(button("Choose apps…", async () => { try { await io.choose(); } catch { /* Closed. */ } if (dialog.open) root.getElementById("title")?.focus(); }));
      if (value.ref && is.state !== "away" && is.state !== "gone") {
        foot.append(button(is.appName ? `Open in ${is.appName}` : "Open in its app", async () => {
          if (opening) return;
          opening = true;
          problem.textContent = await io.open(value);
          opening = false;
          if (!dialog.open) return;
          if (problem.textContent) draw(true); else close();
        }, "main"));
      }
      foot.hidden = foot.childElementCount === 0;
      const pressed = root.activeElement?.classList.contains("main");
      dialog.replaceChildren(head(is.name || cap(one), is.appName ? `${cap(one)} in ${is.appName}` : cap(one)), body, foot);
      const to = pressed ? root.querySelector<HTMLElement>("button.main") : null;
      (to ?? root.getElementById("title"))?.focus();
    };
    dialog.replaceChildren(el("h2", value.name));
    dialog.showModal();
    stop = io.watch(() => draw());
    draw();
  };

  // The app's own shortcuts and "press outside to close" are for its page, not for what is typed and pressed in here.
  for (const type of ["keydown", "keyup", "keypress", "input", "change", "click", "pointerdown", "mousedown", "paste"]) dialog.addEventListener(type, (e) => e.stopPropagation());
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) close(); });
  return { pick, show };
}
