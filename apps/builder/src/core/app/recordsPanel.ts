// "Records" in an app that keeps some (docs/design/builder-app-import.md): bring them in from a spreadsheet, save them as one, and
// keep a copy of everything. Mini draws it, not the model, so it is there in every app, works the same in all, and follows the same
// rules as `mini.table`: it works on a `RecordsIo` (records.ts) and never on the app's page.
//
// Two parts, serialised with `toString()`, so neither may reference anything outside its own body. `recordsWay` is the button, in
// the page of an installed app. `recordsPanel` is the window and all it needs to read a spreadsheet: a file of its own beside the
// page (`PANEL_FILE`), loaded once the app is up, so an app that keeps records opens as fast as before. Each lives in a shadow
// root, so the app's styles and these do not meet, and the window sits beside <body>, where an app that draws its page again does
// not take it away.
import { columnReader } from "../sheet/columns";
import { SHEET_LIMITS, sheetReader, type Book, type Sheet } from "../sheet/read";
import { cellReader, COPY_KIND, type Goes, recordWriter, type RowProblem, rowTaker, type Taken, type WordMeans } from "./bring";
import { recordBulk } from "./bulk";
import { BULK_CSS, recordsBulkScreens } from "./bulkPanel";
import type { AppRecord, Move, RecordsIo, TableField, TableSpec } from "./records";

/** The window's file in the package, beside the page, and the name it puts itself under. */
export const PANEL_FILE = "records.js";
const PANEL_NAME = "__mbRecords";

const BASE = [
  ":host{all:initial}",
  "*,*::before{box-sizing:border-box}",
  "[hidden]{display:none!important}",
  "@media print{:host{display:none!important}}",
  ":focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}",
  ".base{font:400 var(--fs-title,14px)/1.5 var(--font-ui,system-ui,-apple-system,\"Segoe UI\",sans-serif);color:var(--text,inherit);font-variant-numeric:tabular-nums}",
].join("");

const WAY_CSS = [
  BASE,
  ".base{display:inline-flex;align-items:center;gap:var(--sp-2);min-height:28px;margin:0;padding:0 var(--sp-2);border:0;border-radius:var(--r-md);background:transparent;color:var(--muted,inherit);font-size:var(--fs-body,1em);white-space:nowrap;cursor:pointer}",
  ".base:hover{background:var(--accent-soft,transparent);color:var(--text,inherit)}",
  "svg{width:16px;height:16px;flex:none}",
  "@media (pointer:coarse){.base{min-height:44px}}",
].join("");

const CSS = [
  BASE,
  "button,input,select,textarea{font:inherit;color:inherit}",
  "dialog{width:min(620px,calc(100vw - 32px));max-height:min(760px,calc(100vh - 32px));margin:auto;padding:0;border:1px solid var(--border,currentColor);border-radius:var(--r-2xl);background:var(--card,Canvas);color:var(--text,CanvasText);box-shadow:var(--pop-shadow,none);overflow:hidden}",
  "dialog[open]{display:flex;flex-direction:column}",
  "dialog::backdrop{background:var(--scrim-modal,transparent)}",
  "header{display:flex;align-items:center;gap:var(--sp-3);padding:var(--sp-4) var(--sp-3) 0 var(--sp-6)}",
  "h2{flex:1;margin:0;font-size:var(--fs-head,1.4em);font-weight:600;line-height:1.3}h2:focus-visible{outline:0}",
  "h3{margin:0;font:inherit;font-weight:600}",
  "p{margin:0}",
  ".x{width:32px;height:32px;padding:var(--sp-2);border:0;border-radius:var(--r-md);background:transparent;color:var(--muted,inherit);cursor:pointer}",
  ".x:hover{background:var(--page,transparent)}",
  ".body{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-5);padding:var(--sp-3) var(--sp-6) var(--sp-6);overflow:auto}",
  "footer{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:var(--sp-2);padding:var(--sp-35) var(--sp-6);border-top:1px solid var(--border,currentColor)}",
  "footer .status{flex:1 1 200px;align-self:center;color:var(--muted,inherit)}",
  "section{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--sp-2);justify-items:start}",
  "section>ul,section>.map,section>.drop{width:100%}",
  ".row{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2)}",
  ".sub{color:var(--muted,inherit);font-size:var(--fs-body,1em)}",
  ".bad{color:var(--danger,inherit)}",
  ".note{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2) var(--sp-3);padding:var(--sp-3) var(--sp-35);border-radius:var(--r-lg);background:var(--accent-soft,transparent)}",
  ".note p{flex:1 1 200px}",
  ".b{min-height:36px;padding:0 var(--sp-35);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);background:var(--card,transparent);font-weight:500;cursor:pointer}",
  ".b:hover{background:var(--page,transparent)}",
  ".b:disabled{opacity:.5;cursor:default}",
  ".b.go{border-color:var(--accent,currentColor);background:var(--accent,transparent);color:var(--on-accent,inherit)}",
  ".b.go:hover:enabled{filter:brightness(1.08)}",
  ".b.stop{border-color:var(--danger,currentColor);background:transparent;color:var(--danger,inherit)}",
  "select,textarea{width:100%;min-height:36px;padding:0 var(--sp-3);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);background:var(--card,transparent)}",
  "select{appearance:none;padding-right:var(--sp-8);background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 16px) 55%,calc(100% - 11px) 55%;background-size:5px 5px;background-repeat:no-repeat;text-overflow:ellipsis}",
  "textarea{min-height:72px;padding:var(--sp-2) var(--sp-3);resize:vertical}",
  "option{background:var(--card,Canvas);color:var(--text,CanvasText)}",
  "label{display:grid;gap:var(--sp-15)}",
  "label.c{display:flex;align-items:center;gap:var(--sp-2);cursor:pointer}",
  "label.c input{flex:none;width:16px;height:16px;margin:0;accent-color:var(--accent,auto)}",
  // Some browsers draw an empty one white, also in the dark.
  "input:is([type=checkbox],[type=radio]):not(:checked,:indeterminate){appearance:none;border:1px solid var(--muted,currentColor);border-radius:var(--r-xs,3px);background:transparent}",
  "input[type=radio]:not(:checked){border-radius:var(--r-round,50%)}",
  ".drop{display:grid;justify-items:center;gap:var(--sp-3);padding:var(--sp-8) var(--sp-4);border:1px dashed var(--border,currentColor);border-radius:var(--r-xl);text-align:center}",
  ".drop.over{border-color:var(--accent,currentColor);background:var(--accent-soft,transparent)}",
  ".two{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:var(--sp-3);width:100%}",
  ".map{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,220px)}",
  ".map>*{display:grid;align-content:center;padding:var(--sp-2) 0;border-top:1px solid var(--border,currentColor)}",
  ".map>:nth-child(odd){padding-right:var(--sp-4)}",
  ".map>:nth-child(-n+2){border-top:0}",
  ".cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "ul{display:grid;gap:var(--sp-1);margin:0;padding:0;list-style:none}",
  "ul.list{max-height:180px;padding:var(--sp-3) var(--sp-35);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);overflow:auto;font-size:var(--fs-body,1em)}",
  "table{width:100%;border-collapse:collapse}",
  "th,td{padding:var(--sp-2) 0 var(--sp-2) var(--sp-3);border-top:1px solid var(--border,currentColor);text-align:right;font-weight:400}",
  "thead th{border-top:0;color:var(--muted,inherit);font-size:var(--fs-body,1em)}",
  "th:first-child{padding-left:0;text-align:left}",
  BULK_CSS,
  "@media (max-width:480px){header{padding-left:var(--sp-4)}.body{padding:var(--sp-3) var(--sp-4) var(--sp-4)}footer{padding:var(--sp-3) var(--sp-4)}.map{grid-template-columns:minmax(0,1fr) minmax(0,150px)}}",
  "@media (pointer:coarse){.b,select{min-height:44px}}",
].join("");

interface PanelConfig {
  /** The app's name, for file names and for whose copy it is. */
  app: string;
  css: string;
  limits: typeof SHEET_LIMITS;
  kind: string;
}
interface PanelKit {
  sheets: typeof sheetReader;
  columns: typeof columnReader;
  cells: typeof cellReader;
  taker: typeof rowTaker;
  writer: typeof recordWriter;
  bulk: typeof recordBulk;
  screens: typeof recordsBulkScreens;
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** The button, as an expression for `recordBootSource`: a function of the records it is about. */
export const recordsWaySource = (): string => `(io)=>(${recordsWay.toString()})(window,io,${json({ css: WAY_CSS, file: PANEL_FILE, name: PANEL_NAME })})`;

/** The window, as the text of `PANEL_FILE`. */
export function recordsPanelSource(app: string): string {
  const config: PanelConfig = { app, css: CSS, limits: SHEET_LIMITS, kind: COPY_KIND };
  const kit = `{sheets:(${sheetReader.toString()}),columns:(${columnReader.toString()}),cells:(${cellReader.toString()}),taker:(${rowTaker.toString()}),writer:(${recordWriter.toString()}),bulk:(${recordBulk.toString()}),screens:(${recordsBulkScreens.toString()})}`;
  return `// Mini's own: brings records in from a spreadsheet, saves them as one, keeps a copy, and looks after many at once.\nwindow.${PANEL_NAME}=(io)=>(${recordsPanel.toString()})(window,io,${json(config)},${kit});\n`;
}

function recordsWay(win: Window, io: RecordsIo, cfg: { css: string; file: string; name: string }) {
  const doc = win.document;
  const way = doc.createElement("div");
  way.setAttribute("data-mini-records", "");
  const shadow = way.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${cfg.css}</style><button type="button" class="base" aria-haspopup="dialog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 10h16M4 15h16M10 10v10"/></svg><span></span></button>`;
  const words = shadow.querySelector("span") as HTMLElement;
  const button = shadow.querySelector("button") as HTMLButtonElement;
  // Empty, it says what it is for. Later it is only there.
  const say = () => {
    words.textContent = io.tables.some((t) => io.any(t.name)) ? "Records" : "Bring in from a spreadsheet";
  };

  const made = () => (win as unknown as Record<string, ((io: RecordsIo) => { open(): void }) | undefined>)[cfg.name];
  let panel: { open(): void } | null = null;
  const load = (then: () => void) => {
    if (made()) return then();
    const script = doc.createElement("script");
    script.src = cfg.file;
    script.onload = script.onerror = () => {
      script.remove();
      then();
    };
    doc.head.append(script);
  };
  button.addEventListener("click", () =>
    load(() => {
      const make = made();
      if (!make) {
        words.textContent = "This could not be opened. Try again.";
        return;
      }
      say();
      panel ??= make({ ...io, back: () => button.focus() });
      panel.open();
    }),
  );

  /** Beside the line that says who sees the records, where there is one; else at the top of the page, in the room above the title. */
  const place = () => {
    const bar = doc.querySelector("[data-mini-team-bar]:not([hidden])");
    const line = bar && !bar.hasAttribute("data-open") ? bar.querySelector(":scope>.mt-row") : null;
    // While the person has something open in the line, it is away: at the top of the page it would push everything down.
    if (bar?.getAttribute("data-open")) return way.remove();
    const page = doc.querySelector(".page") ?? doc.body;
    if (way.parentNode === (line ?? page)) return;
    if (line) {
      // style-ok: only pushes it to the end of the line, by the kit's own step.
      way.style.cssText = "position:relative;left:var(--sp-2);margin-left:auto";
      line.append(way);
      return;
    }
    const look = win.getComputedStyle(page);
    const above = parseFloat(look.paddingTop) || 0;
    // It takes the empty room above the title, not a line of its own. It stays in the flow, so it never lies over anything.
    way.style.cssText = `display:flex;justify-content:flex-end;flex:none;height:28px;margin:${page === doc.body && above < 8 ? "8px 8px 0" : `${-Math.max(0, Math.min(above - 6, 26))}px -8px ${page === doc.body ? 0 : -Math.max(0, (parseFloat(look.rowGap) || 0) - 4)}px 0`}`;
    page.prepend(way);
  };
  const mount = () => {
    say();
    place();
    // An app that draws its page again takes it out with it.
    new MutationObserver(place).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-open"] });
    // Once the app is up: after a day in an open tab Mini may no longer hand this page its files.
    setTimeout(() => load(() => undefined), 3000);
  };
  io.onChange(say);
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", mount, { once: true });
  else setTimeout(mount, 0);
}

function recordsPanel(win: Window, io: RecordsIo, cfg: PanelConfig, kit: PanelKit) {
  const doc = win.document;
  const { tools } = io;
  const sheets = kit.sheets(cfg.limits);
  const columns = kit.columns(win.navigator.language || "en");
  const cells = kit.cells(tools, columns);
  const writer = kit.writer(tools, cfg.kind);

  // ---- small things

  const num = (n: number) => n.toLocaleString(undefined);
  const count = (n: number, t: TableSpec) => `${num(n)} ${n === 1 ? t.one : t.many}`;
  const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const label = (f: TableField) => capital(tools.say(f));
  const said = (err: unknown) => (err instanceof Error && err.message ? err.message : "That did not work. Try again.");
  const breathe = () => new Promise<void>((go) => setTimeout(go, 0));
  const all = () => io.tables.reduce((n, t) => n + io.rows(t.name).length, 0);

  type Child = Node | string | null | false | undefined;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] => {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith("on")) e.addEventListener(k.slice(2), v as EventListener);
      else if (typeof v === "boolean") (e as unknown as Record<string, boolean>)[k] = v;
      else if (v !== undefined) e.setAttribute(k, String(v));
    }
    e.append(...children.filter((c): c is Node | string => c !== null && c !== false && c !== undefined));
    return e;
  };
  const icon = (d: string) => {
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
    return svg;
  };
  const button = (text: string, run: () => unknown, look = "", more: Record<string, unknown> = {}) => el("button", { type: "button", class: `b ${look}`.trim(), onclick: () => void run(), ...more }, text);
  const choose = <T>(name: string, options: { label: string; value: T }[], now: number, pick: (v: T) => unknown) => {
    const select = el("select", { "aria-label": name, onchange: () => void pick((options[select.selectedIndex] as { value: T }).value) }, ...options.map((o) => el("option", {}, o.label)));
    select.selectedIndex = now;
    return select;
  };
  const root = (host: HTMLElement) => {
    const shadow = host.attachShadow({ mode: "open" });
    shadow.append(el("style", {}, cfg.css));
    return shadow;
  };
  const save = (name: string, type: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = el("a", { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return name;
  };
  const today = () => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  };
  const fileName = (s: string) => s.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "Records";
  const pickFile = (accept: string, take: (file: File) => void) => {
    const input = el("input", { type: "file", accept, hidden: true, onchange: () => { input.remove(); if (input.files?.[0]) take(input.files[0]); } });
    // In the page while it is open: some browsers forget one that is nowhere.
    for (const old of Array.from(shadow.querySelectorAll('input[type="file"]'))) old.remove();
    shadow.append(input);
    input.click();
  };

  // ---- the window

  const host = el("div", { "data-mini-records-window": "" });
  const shadow = root(host);
  const heading = el("h2", { tabindex: "-1", id: "t" });
  const body = el("div", { class: "body" });
  const foot = el("footer");
  let busy = false;
  const close = () => {
    if (!busy) dialog.close();
  };
  const x = el("button", { type: "button", class: "x", "aria-label": "Close", onclick: close });
  x.append(icon("M6 6l12 12M18 6L6 18"));
  const dialog = el("dialog", { class: "base", "aria-labelledby": "t" }, el("header", {}, heading, x), body, foot);
  dialog.addEventListener("cancel", (e) => {
    if (busy) e.preventDefault();
  });
  shadow.append(dialog);
  // The app's own keys and drops are for the app: nothing typed or dropped here reaches it.
  for (const type of ["keydown", "keyup", "keypress", "paste", "dragover", "drop", "input", "change", "click"]) host.addEventListener(type, (e) => e.stopPropagation());

  const show = (title: string, content: Child[], buttons: Child[] = [], wide = false) => {
    dialog.classList.toggle("wide", wide);
    const was = heading.textContent;
    // The same screen drawn again: the keyboard stays where it was.
    const at = shadow.activeElement;
    const peers = () => Array.from(shadow.querySelectorAll<HTMLElement>("dialog button,dialog select,dialog input"));
    const place = at ? peers().indexOf(at as HTMLElement) : -1;
    const name = at?.getAttribute("aria-label");
    const top = body.scrollTop;
    heading.textContent = title;
    body.replaceChildren(...content.filter((c): c is Node | string => !!c));
    foot.replaceChildren(...buttons.filter((c): c is Node | string => !!c));
    foot.hidden = foot.childNodes.length === 0;
    if (was === title) {
      const now = peers();
      if (place >= 0) (now.find((e) => name && e.getAttribute("aria-label") === name) ?? now[place])?.focus();
      body.scrollTop = top;
      return;
    }
    body.scrollTop = 0;
    heading.focus();
  };
  /** Runs something that takes a while, then what `work` answers with: the next screen. What went wrong goes to `failed`, in words. */
  const during = async (words: string, work: () => Promise<() => void>, failed: (message: string) => void) => {
    busy = true;
    show(words, [el("p", { class: "sub", role: "status" }, "One moment.")], [], dialog.classList.contains("wide"));
    await breathe();
    const next = await work().catch((err: unknown) => () => failed(said(err)));
    busy = false;
    next();
  };

  /** The last thing done here, which can be taken back until the app is closed. */
  let last: { words: string; at: string; moves: Move[]; shared: boolean } | null = null;
  const sharedNow = () => io.sharing() !== null;
  const alike = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
  const same = (t: TableSpec, a: AppRecord | null, b: AppRecord | null) => a === b || (!!a && !!b && t.fields.every((f) => alike(a[f.name], b[f.name])));

  /** `back`: the screen it was asked from, which hears how it went. */
  const undo = (back: (words: string, bad?: boolean) => void) => {
    const done = last;
    if (!done) return back("");
    void during("Taking it back", async () => {
      const moves: Move[] = [];
      let kept = 0;
      for (const t of io.tables) {
        const now = new Map(io.rows(t.name).map((r) => [r.id, r]));
        for (const m of done.moves) {
          if (m.table !== t.name) continue;
          const here = now.get((m.to ?? m.from)?.id ?? "") ?? null;
          if (same(t, here, m.to)) {
            moves.push({ table: t.name, from: here, to: m.from });
            continue;
          }
          // Changed since: what was changed then goes back, unless that is what is newer. The other fields stay as they are.
          const { from, to } = m;
          const mine = from && to && here ? t.fields.filter((f) => !alike(from[f.name], to[f.name])) : [];
          const back = here && from ? mine.filter((f) => alike(here[f.name], to?.[f.name])) : [];
          if (here && from && back.length > 0) moves.push({ table: t.name, from: here, to: { ...here, ...Object.fromEntries(back.map((f) => [f.name, from[f.name]])), updatedAt: Date.now() } });
          if (back.length < mine.length || mine.length === 0) kept++;
        }
      }
      await io.apply(moves);
      last = null;
      return () => back(`It is as it was before.${kept > 0 ? ` ${num(kept)} ${are(kept, "record was", "records were")} changed since, so ${are(kept, "it stays", "they stay")}.` : ""}`);
    }, (message) => back(message, true));
  };
  const note = (back: (words: string, bad?: boolean) => void) => {
    if (last && last.shared !== sharedNow()) last = null;
    return last && el("div", { class: "note" }, el("p", { role: "status" }, `${last.at}: ${last.words}`), button("Undo", () => undo(back)));
  };

  // ---- the first screen

  const home = (word = "", bad = false) => {
    const with_ = io.sharing();
    const full = io.tables.filter((t) => io.rows(t.name).length > 0);
    const files = io.file && io.tables.some((t) => t.fields.some((f) => f.type === "file"));
    show("Records", [
      word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word),
      note(home),
      with_ && el("p", {}, with_.problem ?? `These records are shared with ${with_.workspace}. What you bring in, everyone there sees.`),
      full.length > 0 && el("section", {}, el("h3", {}, "Look after many at once"), el("p", { class: "sub" }, "Search, sort, change or delete them in a table, and find the same one twice."), button("Open the table", () => screens.open(), "go")),
      el("section", {}, el("h3", {}, "Bring in"), el("p", { class: "sub" }, "From Excel, Numbers, Google Sheets or a .csv file."), button("Bring in from a spreadsheet", () => bring(), full.length > 0 ? "" : "go", { disabled: !!with_?.problem })),
      full.length > 0 && el("section", {}, el("h3", {}, "Save as a spreadsheet"), el("p", { class: "sub" }, "A file you can open in Excel, Numbers or Google Sheets."), el("div", { class: "row" }, ...full.map((t) => button(`${capital(t.many)} (${num(io.rows(t.name).length)})`, () => home(`Saved as ${save(`${fileName(capital(t.many))} ${today()}.csv`, "text/csv;charset=utf-8", writer.csv(io.tables, t, io.rows))}. Look in your downloads.`), "", { "aria-label": `Save the ${t.many} as a spreadsheet` })))),
      el("section", {}, el("h3", {}, "Keep a copy"), el("p", { class: "sub" }, `One file with everything this app keeps${files ? ", pictures and files too" : ""}. Save one before a big change.`), el("div", { class: "row" }, full.length > 0 && button("Save a copy of everything", saveCopy), button("Put a copy back", () => pickFile(".json,application/json", restore), "", { disabled: !!with_?.problem }))),
    ]);
  };

  // ---- bring in: 1, the file

  interface Job {
    from: string;
    book: Book;
    which: number;
    sheet: Sheet;
    /** The person's own answer to which row names the columns. */
    named?: number;
    t: TableSpec;
    read: ReturnType<typeof columns.table>;
    cols: ReturnType<typeof columns.columns>;
    map: (string | null)[];
    order?: "day" | "month";
    /** What unknown words of a field mean, by field and word; for a link one answer for all, under "". */
    words: Map<string, Map<string, WordMeans>>;
    found: "skip" | "update" | "all";
  }

  const bring = (problem = "") => {
    const text = el("textarea", { rows: "3", placeholder: "Copy the cells in your spreadsheet, then paste them here", "aria-label": "Cells copied from a spreadsheet", oninput: () => { use.hidden = !text.value.trim(); } });
    const use = button("Use these cells", () => pasted(text.value), "", { hidden: true });
    const drop = el("div", { class: "drop" }, el("p", {}, "Drop a spreadsheet here, or"), button("Choose a file", () => pickFile(".xlsx,.xlsm,.csv,.tsv,.txt,text/csv,text/tab-separated-values", take), "go"), el("p", { class: "sub" }, ".xlsx or .csv, up to 10 MB"));
    const over = (on: boolean) => (e: Event) => {
      e.preventDefault();
      drop.classList.toggle("over", on);
    };
    drop.addEventListener("dragover", over(true));
    drop.addEventListener("dragleave", over(false));
    drop.addEventListener("drop", (e) => {
      over(false)(e);
      const file = e.dataTransfer?.files[0];
      if (file) take(file);
    });
    show("Bring in from a spreadsheet", [problem && el("p", { class: "bad", role: "alert" }, problem), drop, el("section", {}, el("h3", {}, "Or paste the cells"), text, use)], [button("Back", () => home())]);
  };
  // Pasting anywhere on that screen does it: a person does not look for the field first.
  dialog.addEventListener("paste", (e) => {
    if (heading.textContent !== "Bring in from a spreadsheet" || busy) return;
    const file = e.clipboardData?.files[0];
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text.trim() && !file) return;
    e.preventDefault();
    if (text.trim()) pasted(text);
    else if (file) take(file);
  });
  const take = (file: File) =>
    void during("Reading the spreadsheet", async () => {
      if (file.size > cfg.limits.bytes) await sheets.open(new Uint8Array(cfg.limits.bytes + 1));
      return begin(file.name, await sheets.open(new Uint8Array(await file.arrayBuffer())));
    }, bring);
  const pasted = (text: string) =>
    void during("Reading the cells", async () => {
      const sheet = sheets.text(text);
      return begin("", { names: [""], sheet: async () => sheet });
    }, bring);

  const begin = async (from: string, book: Book) => {
    let which = 0;
    let sheet = await book.sheet(0);
    // The first sheet is often a cover.
    while (sheet.rows.length === 0 && which + 1 < book.names.length) sheet = await book.sheet(++which);
    if (sheet.rows.length === 0) throw new Error("There is nothing in this spreadsheet.");
    const job = lay({ from, book, which, sheet });
    return () => match(job);
  };
  /** Reads the columns and guesses where they go: into the table whose fields they look most like. */
  const lay = (j: Pick<Job, "from" | "book" | "which" | "sheet"> & { named?: number; t?: TableSpec }): Job => {
    const read = columns.table(j.sheet, j.named);
    const cols = columns.columns(read);
    const fit = (t: TableSpec) => {
      const map = cells.guess(t, cols);
      return { t, map, n: map.filter(Boolean).length - t.fields.filter((f) => f.required && !map.includes(f.name)).length };
    };
    const best = (j.t ? [j.t] : io.tables).map(fit).reduce((a, b) => (b.n > a.n || (b.n === a.n && b.t.fields.length > a.t.fields.length) ? b : a));
    return { ...j, t: best.t, read, cols, map: best.map, words: new Map(), found: "skip" };
  };

  // ---- 2, which column goes where

  const match = (j: Job) => {
    const { t, cols } = j;
    const again = (change: Partial<Job>) => match(lay({ from: j.from, book: j.book, which: j.which, sheet: j.sheet, t, ...(j.named === undefined ? {} : { named: j.named }), ...change }));
    const fields = t.fields.filter((f) => f.type !== "file" && !f.works);
    const joins = (f: TableField | undefined) => f?.type === "text" || f?.type === "long";
    const missing = t.fields.filter((f) => f.required && f.type !== "choice" && f.type !== "yesno" && !j.map.includes(f.name));
    const rows = j.read.rows.length;
    const guessed = cols.some((c, i) => c.assumed && /^date/.test(t.fields.find((f) => f.name === j.map[i])?.type ?? ""));
    const tooMany = j.sheet.more || rows > cfg.limits.rows;
    const stop = tooMany ? `This sheet has more than ${num(cfg.limits.rows)} rows. Split it into smaller ones, and bring them in one after the other.` : rows === 0 ? "There are no rows under the names of the columns." : missing.length > 0 ? `Choose the column with the ${tools.or(missing.map((f) => tools.say(f))).replace(" or ", " and the ")} of each ${t.one}.` : "";
    const order = j.order ?? cols.find((c) => c.assumed)?.order ?? "day";
    show("Match the columns", [
      el("p", { class: "sub" }, `${j.from ? `${j.from}: ` : ""}${num(rows)} ${are(rows, "row", "rows")}.${j.sheet.wide ? ` Only the first ${cfg.limits.columns} columns are read.` : ""}`),
      (j.book.names.length > 1 || io.tables.length > 1) &&
        el("div", { class: "two" },
          j.book.names.length > 1 && el("label", {}, el("span", { class: "sub" }, "Sheet"), choose("Sheet", j.book.names.map((name, value) => ({ label: name || `Sheet ${value + 1}`, value })), j.which, (which) =>
            during("Reading the spreadsheet", async () => {
              const sheet = await j.book.sheet(which);
              const next = lay({ from: j.from, book: j.book, which, sheet });
              return () => match(next);
            }, bring))),
          io.tables.length > 1 && el("label", {}, el("span", { class: "sub" }, "Each row is"), choose("Each row is", io.tables.map((v) => ({ label: `${/^[aeiou]/i.test(v.one) ? "an" : "a"} ${v.one}`, value: v })), io.tables.indexOf(t), (v) => again({ t: v })))),
      el("label", { class: "c" }, el("input", { type: "checkbox", checked: j.read.named >= 0, onchange: (e: Event) => again({ named: (e.target as HTMLInputElement).checked ? 0 : -1 }) }), "The first row holds the names of the columns"),
      el("div", { class: "map" }, ...cols.flatMap((c, i) => {
        const to = t.fields.find((f) => f.name === j.map[i]);
        const mates = to ? cols.filter((_, k) => k !== i && j.map[k] === to.name).map((o) => o.header) : [];
        const options = [{ label: "Leave out", value: null as string | null }, ...fields.map((f) => ({ label: label(f), value: f.name as string | null }))];
        return [
          el("div", {}, el("div", { class: "cut" }, c.header), el("div", { class: "sub cut" }, mates.length > 0 ? `Joined with ${mates.join(", ")}` : c.samples.join(", ") || "Empty")),
          el("div", {}, choose(`Where ${c.header} goes`, options, options.findIndex((o) => o.value === (j.map[i] ?? null)), (name) => {
            const f = t.fields.find((v) => v.name === name);
            // Two columns make one text; anything else comes from one column.
            j.map = j.map.map((had, k) => (k === i ? name : had === name && !joins(f) ? null : had));
            match(j);
          })),
        ];
      })),
      guessed && el("label", {}, "A date like 03/04/2026 is", choose("A date like 03/04/2026 is", [{ label: "3 April 2026", value: "day" as const }, { label: "March 4, 2026", value: "month" as const }], order === "day" ? 0 : 1, (v) => { j.order = v; })),
    ], [el("p", { class: `status${stop ? " bad" : ""}`, role: "status" }, stop), button("Back", () => bring()), button("Next", () => check(j), "go", { disabled: !!stop })]);
  };

  // ---- 3, what will happen

  interface Plan extends Taken {
    /** Values that do not fit and are left empty. */
    loose: RowProblem[];
    here: number;
    unknown: { g: Goes; words: ReturnType<typeof cells.unknown> }[];
  }
  /** Works everything out without saving anything. It lets the page breathe, so many rows do not freeze it. */
  const plan = async (j: Job): Promise<Plan> => {
    const { t } = j;
    const kept = new Map<string, AppRecord[]>();
    const rowsOf = (name: string) => {
      let rows = kept.get(name);
      if (!rows) { rows = io.rows(name); kept.set(name, rows); }
      return rows;
    };
    const goes = cells.goes(t, j.map);
    const by = goes.find((g) => g.field.name === t.title && ["text", "long", "email", "url", "number"].includes(g.field.type));
    const taker = kit.taker(tools, io.tables, t, rowsOf, { limit: io.limit(), whole: true, ...(by && j.found !== "all" ? { match: t.title, found: j.found } : {}) });
    const loose: RowProblem[] = [];
    const late: RowProblem[] = [];
    const unknown: Plan["unknown"] = [];
    const link = new Map<string, (word: string) => AppRecord | null>();
    for (const g of goes) {
      const f = g.field;
      if (f.type !== "choice" && f.type !== "link") continue;
      const spec = io.tables.find((o) => o.name === f.table);
      const known = (word: string): boolean => {
        if (f.type === "choice") return (f.options ?? []).some((o) => cells.wordOf(o) === cells.wordOf(word));
        try {
          return !!taker.linked(f, word);
        } catch (err) {
          // Several of that name: there is one, and which is said by row.
          return /^Several/.test(said(err));
        }
      };
      const words = cells.unknown(g, j.read.rows, known);
      if (words.length > 0) unknown.push({ g, words });
      if (!spec) {
        // "Won deal" is very likely Won: it is chosen on the screen, where the person can change it.
        const answers = j.words.get(f.name) ?? new Map<string, WordMeans>();
        for (const w of words) if (w.near && !answers.has(cells.wordOf(w.word))) answers.set(cells.wordOf(w.word), { option: w.near });
        j.words.set(f.name, answers);
        continue;
      }
      const made = new Map<string, AppRecord | null>();
      const add = "add" in (j.words.get(f.name)?.get("") ?? { add: true });
      for (const w of words) {
        let r: AppRecord | null = null;
        // A record that needs more than its name cannot be made from its name.
        if (add) try { r = taker.link(spec, { [spec.title]: w.word }); } catch { r = null; }
        made.set(cells.wordOf(w.word), r);
      }
      link.set(f.name, (word) => made.get(cells.wordOf(word)) ?? null);
    }
    const comma = goes.map((g) => columns.usesComma(j.read.rows.slice(0, 1000).map((r) => cells.cellOf(g, r))));
    const orders = goes.map((g) => {
      const c = j.cols[g.columns[0] ?? 0];
      return c?.assumed ? (j.order ?? c.order ?? "day") : (columns.dateOrder(j.read.rows.map((r) => cells.cellOf(g, r)))?.order ?? "day");
    });
    const names = new Set(by ? rowsOf(t.name).map((r) => String(r[t.title] ?? "").trim().toLowerCase()) : []);
    let here = 0;
    for (let i = 0; i < j.read.rows.length; i++) {
      if (i % 200 === 199) await breathe();
      const row = j.read.rows[i] ?? [];
      const at = j.read.at[i] ?? i + 1;
      const values: Record<string, unknown> = {};
      let fits = true;
      goes.forEach((g, k) => {
        const f = g.field;
        let cell = cells.cellOf(g, row);
        try {
          if (!cell.trim()) return;
          if (f.type === "choice") {
            const means = (f.options ?? []).some((o) => cells.wordOf(o) === cells.wordOf(cell)) ? { option: cell } : j.words.get(f.name)?.get(cells.wordOf(cell));
            if (means && "option" in means) values[f.name] = (f.options ?? []).find((o) => cells.wordOf(o) === cells.wordOf(means.option));
            return;
          }
          if (f.type === "link") {
            const r = link.get(f.name)?.(cell);
            if (r) values[f.name] = r.id;
            else if (link.has(f.name) && !unknown.find((u) => u.g === g)?.words.some((w) => cells.wordOf(w.word) === cells.wordOf(cell))) values[f.name] = taker.linked(f, cell).id;
            else if (f.required) throw new Error(`There is no "${cell.slice(0, 40)}" to link to.`);
            return;
          }
          const most = f.type === "long" ? 20_000 : 500;
          if (f.type !== "list" && cell.length > most) {
            loose.push({ row: at, message: `The ${tools.say(f)} is cut to ${num(most)} characters.` });
            cell = cell.slice(0, most);
          }
          values[f.name] = cells.value(f, cell, { order: orders[k] ?? "day", comma: comma[k] ?? false });
        } catch (err) {
          if (f.required) {
            fits = false;
            late.push({ row: at, message: said(err) });
          } else loose.push({ row: at, message: `${label(f)}: ${said(err)}` });
        }
      });
      if (!fits) continue;
      if (by && names.has(String(values[t.title] ?? "").trim().toLowerCase())) here++;
      taker.take(at, values);
    }
    const out = taker.done();
    return { ...out, problems: [...late, ...out.problems].sort((a, b) => a.row - b.row), loose, here, unknown };
  };

  const listOf = (items: RowProblem[]) => el("ul", { class: "list", tabindex: "0", role: "list" }, ...items.slice(0, 200).map((p) => el("li", {}, `Row ${num(p.row)}: ${p.message}`)), items.length > 200 && el("li", { class: "sub" }, `And ${num(items.length - 200)} more.`));

  let turn = 0;
  const check = async (j: Job) => {
    const mine = ++turn;
    const { t } = j;
    // The answers stay on the screen while the numbers are worked out again.
    if (heading.textContent !== "Check before you bring them in") show("Working it out", [el("p", { class: "sub", role: "status" }, "One moment.")]);
    await breathe();
    let p: Plan;
    try {
      p = await plan(j);
    } catch (err) {
      if (mine !== turn) return;
      show("Check before you bring them in", [el("p", { class: "bad", role: "alert" }, said(err))], [button("Back", () => match(j))]);
      return;
    }
    if (mine !== turn || !dialog.open) return;
    const set = (field: string, word: string, means: WordMeans) => {
      const had = j.words.get(field) ?? new Map<string, WordMeans>();
      j.words.set(field, had.set(word, means));
      void check(j);
    };
    const words = p.unknown.map(({ g, words: list }) => {
      const f = g.field;
      const answers = j.words.get(f.name);
      const spec = io.tables.find((o) => o.name === f.table);
      if (spec) {
        const can = !spec.fields.some((o) => o.required && o.name !== spec.title && o.type !== "choice" && o.type !== "yesno") && spec.fields.some((o) => o.name === spec.title && ["text", "long"].includes(o.type));
        const add = can && "add" in (answers?.get("") ?? { add: true });
        const some = list.slice(0, 5).map((w) => w.word).join(", ");
        return el("section", {}, el("h3", {}, `${num(list.length)} ${are(list.length, "name is", "names are")} not in ${spec.many} yet`), el("p", { class: "sub" }, `${some}${list.length > 5 ? ` and ${num(list.length - 5)} more` : ""}${can ? "" : `. The ${tools.say(f)} is left empty there.`}`),
          can && choose(`Names not in ${spec.many}`, [{ label: `Add them to ${spec.many}`, value: { add: true } as WordMeans }, { label: `Leave the ${tools.say(f)} empty`, value: { empty: true } }], add ? 0 : 1, (v) => set(f.name, "", v)));
      }
      const usual = f.options?.[0] ?? "";
      const options: { label: string; value: WordMeans }[] = [{ label: usual, value: { empty: true } }, ...(f.options ?? []).slice(1).map((option) => ({ label: option, value: { option } }))];
      return el("section", {}, el("h3", {}, `${num(list.length)} ${are(list.length, "word is", "words are")} not a ${tools.say(f)} here`), el("p", { class: "sub" }, `Choose what ${are(list.length, "it is", "they are")} in this app. Without a choice it is ${usual}, the first one.`),
        el("div", { class: "map" }, ...list.slice(0, 40).flatMap((w) => {
          const means = answers?.get(cells.wordOf(w.word));
          const now = means && "option" in means ? options.findIndex((o) => "option" in o.value && o.value.option === means.option) : 0;
          return [el("div", {}, el("div", { class: "cut" }, w.word), el("div", { class: "sub" }, `${num(w.times)} ${are(w.times, "row", "rows")}`)), el("div", {}, choose(`What ${w.word} means`, options, Math.max(now, 0), (v) => set(f.name, cells.wordOf(w.word), v)))];
        })), list.length > 40 && el("p", { class: "sub" }, `And ${num(list.length - 40)} more words. Is this the right column?`));
    });
    const with_ = io.sharing();
    const linked = p.put.flatMap((x) => (x.table === t.name ? [] : [[x.records.length, io.tables.find((o) => o.name === x.table) as TableSpec] as const]));
    const parts = [p.added.length > 0 && `${count(p.added.length, t)} ${are(p.added.length, "is", "are")} added`, p.updated.length > 0 && `${num(p.updated.length)} ${are(p.updated.length, "is", "are")} updated`, p.skipped > 0 && `${num(p.skipped)} ${are(p.skipped, "is", "are")} skipped`, p.problems.length > 0 && `${num(p.problems.length)} ${are(p.problems.length, "is", "are")} left out`].filter(Boolean) as string[];
    const total = p.added.length + p.updated.length;
    show("Check before you bring them in", [
      el("p", { role: "status" }, el("strong", {}, `${tools.or(parts).replace(" or ", " and ") || "Nothing is added"}.`), ...linked.map(([n, o]) => ` ${count(n, o)} ${are(n, "is", "are")} added too.`), with_ && ` Everyone in ${with_.workspace} sees them.`),
      p.here > 0 && el("section", { role: "radiogroup", "aria-label": `${capital(t.many)} that are here already` }, el("h3", {}, `${num(p.here)} of these ${t.many} ${are(p.here, "is", "are")} here already`), ...([["skip", "Skip the ones already here"], ["update", "Update them with what the spreadsheet says"], ["all", "Add all, also the ones already here"]] as const).map(([value, words]) => el("label", { class: "c" }, el("input", { type: "radio", name: "found", checked: j.found === value, onchange: () => { j.found = value; void check(j); } }), words))),
      ...words,
      p.problems.length > 0 && el("section", {}, el("h3", {}, `${num(p.problems.length)} ${are(p.problems.length, "row does not fit and is left out", "rows do not fit and are left out")}`), listOf(p.problems)),
      p.loose.length > 0 && el("section", {}, el("h3", {}, `${num(p.loose.length)} ${are(p.loose.length, "value does", "values do")} not fit`), el("p", { class: "sub" }, "The rows are brought in, with these left empty or cut."), listOf(p.loose)),
    ], [button("Back", () => match(j)), button(p.added.length === 0 && total > 0 ? `Update ${count(total, t)}` : `Bring in ${total > 0 ? count(total, t) : t.many}`, () => finish(j, p), "go", { disabled: total === 0 })]);
  };

  const move = (words: string, moves: Move[]) => {
    last = { words, at: new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), moves, shared: sharedNow() };
  };
  const finish = (j: Job, p: Plan) =>
    during("Saving", async () => {
      const { t } = j;
      const were = new Map(p.updated.map((u) => [u.to, u.from]));
      const moves = p.put.flatMap((x) => x.records.map((to): Move => ({ table: x.table, from: were.get(to) ?? null, to })));
      await io.apply(moves);
      const parts = [p.added.length > 0 && `${count(p.added.length, t)} ${are(p.added.length, "was", "were")} brought in`, p.updated.length > 0 && `${count(p.updated.length, t)} ${are(p.updated.length, "was", "were")} updated`].filter(Boolean);
      move(`${parts.join(" and ")}.`, moves);
      return () => show("Done", [
        el("p", { role: "status" }, last?.words),
        p.problems.length > 0 && el("section", {}, el("h3", {}, `${num(p.problems.length)} ${are(p.problems.length, "row was", "rows were")} left out`), listOf(p.problems)),
        el("p", { class: "sub" }, "You can take this back until you close the app."),
      ], [button("Undo", () => undo(home)), button("Done", close, "go")]);
    }, (message) => show("It was not saved", [el("p", { class: "bad", role: "alert" }, message)], [button("Back", () => void check(j))]));

  // ---- a copy of everything

  const saveCopy = () =>
    during("Making the copy", async () => {
      const files: Record<string, string> = {};
      let size = 0;
      let left = 0;
      for (const t of io.tables)
        for (const f of t.fields)
          if (f.type === "file" && io.file)
            for (const r of io.rows(t.name)) {
              const id = (r[f.name] as { id?: string } | null)?.id;
              if (!id || files[id]) continue;
              // A teammate's file is on their computer. 80 MB of them is as much as one file takes well.
              const address = size < 80_000_000 ? await io.file.url(r[f.name]).catch(() => "") : "";
              size += address.length;
              if (address) files[id] = address;
              else left++;
            }
      const name = save(`${fileName(cfg.app)} copy ${today()}.json`, "application/json", writer.copy(cfg.app, io.tables, io.rows, files));
      return () => home(`Saved as ${name}, with ${num(all())} ${are(all(), "record", "records")}. Look in your downloads.${left > 0 ? ` ${num(left)} ${are(left, "file is", "files are")} not in it, because ${are(left, "it is", "they are")} not on this computer.` : ""}`);
    }, (message) => home(message, true));

  const restore = (file: File) =>
    void during("Reading the copy", async () => {
      if (file.size > 150_000_000) throw new Error("This file is too large to be a copy of an app's records.");
      const copy = writer.read(await file.text(), io.tables, io.limit());
      const lines = copy.tables.map(({ table: t, records }) => {
        const now = io.rows(t.name);
        const ids = new Set(now.map((r) => r.id));
        return { t, records, now, missing: records.filter((r) => !ids.has(r.id)) };
      });
      const held = lines.reduce((n, l) => n + l.records.length, 0);
      if (held === 0) throw new Error(copy.strange > 0 ? "This copy belongs to another app." : "There are no records in this copy.");
      const missing = lines.reduce((n, l) => n + l.missing.length, 0);
      const here = lines.reduce((n, l) => n + l.now.length, 0);
      const with_ = io.sharing();
      let how: "add" | "replace" = missing > 0 || with_ ? "add" : "replace";
      const draw = () => {
        const gone = lines.flatMap((l) => (how === "add" ? [] : l.now.filter((r) => !l.records.some((o) => o.id === r.id)).map((from): Move => ({ table: l.t.name, from, to: null }))));
        const moves = [...lines.flatMap((l) => {
          const now = new Map(l.now.map((r) => [r.id, r]));
          return (how === "add" ? l.missing : l.records.filter((r) => !same(l.t, now.get(r.id) ?? null, r))).map((to): Move => ({ table: l.t.name, from: now.get(to.id) ?? null, to }));
        }), ...gone];
        const pick = (value: "add" | "replace", words: string, more: string) => el("label", { class: "c" }, el("input", { type: "radio", name: "how", checked: how === value, onchange: () => { how = value; draw(); } }), el("span", {}, words, el("br"), el("span", { class: "sub" }, more)));
        const run = () =>
          during("Putting it back", async () => {
            for (const [id, address] of Object.entries(copy.files)) io.file?.put(id, address);
            await io.apply(moves);
            move(how === "add" ? `${num(moves.length)} ${are(moves.length, "record was", "records were")} put back.` : "Everything was replaced with the copy.", moves);
            return () => show("Done", [el("p", { role: "status" }, last?.words), el("p", { class: "sub" }, "You can take this back until you close the app.")], [button("Undo", () => undo(home)), button("Done", close, "go")]);
          }, (message) => home(message, true));
        show("Put a copy back", [
          el("p", {}, `A copy of ${copy.app || "an app"}${copy.savedAt ? `, saved ${new Date(copy.savedAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" })}` : ""}.`),
          copy.app && copy.app !== cfg.app && el("p", { class: "bad" }, `It was made in ${copy.app}, not in ${cfg.app}. Look at the numbers before you go on.`),
          el("table", {}, el("thead", {}, el("tr", {}, ...["", "In the copy", "Here now", "Missing here"].map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, ...lines.map((l) => el("tr", {}, el("th", { scope: "row" }, capital(l.t.many)), ...[l.records, l.now, l.missing].map((v) => el("td", {}, num(v.length))))))),
          (copy.odd > 0 || copy.strange > 0) && el("p", { class: "sub" }, [copy.odd > 0 && `${num(copy.odd)} ${are(copy.odd, "record", "records")} in the copy cannot be read and ${are(copy.odd, "is", "are")} left out.`, copy.strange > 0 && `The copy has ${num(copy.strange)} ${are(copy.strange, "list", "lists")} that this app does not keep.`].filter(Boolean).join(" ")),
          with_ ? el("p", {}, `These records are shared with ${with_.workspace}, so only what is missing is added. Replacing would take away what others wrote.`)
            : here > 0 && el("section", { role: "radiogroup", "aria-label": "How to put it back" }, pick("add", "Add what is missing", "What is here stays as it is."), pick("replace", "Replace everything with the copy", "What was added or changed since goes away.")),
        ], [button("Back", () => home()), how === "add" || here === 0 ? button(moves.length > 0 ? `Add ${num(moves.length)} ${are(moves.length, "record", "records")}` : "Nothing is missing", run, "go", { disabled: moves.length === 0 }) : button(moves.length > 0 ? "Replace everything" : "It is the same already", run, "stop", { disabled: moves.length === 0 })]);
      };
      return draw;
    }, (message) => home(message, true));

  const screens = kit.screens(win, io, {
    el, button, choose, show, home: () => home(), num, count, capital, label, said, breathe, note,
    act: async (words, moves) => {
      busy = true;
      try {
        await io.apply(moves);
        move(words, moves);
      } finally {
        busy = false;
      }
    },
  }, kit.bulk(tools, io.tables, io.rows));

  dialog.addEventListener("close", () => {
    screens.away();
    io.back?.();
  });
  return {
    open: () => {
      if (!host.isConnected) doc.documentElement.append(host);
      if (dialog.open) return;
      heading.textContent = "";
      // The app's own accent and surfaces: it may set them on its body, which this window is beside.
      const look = win.getComputedStyle(doc.body);
      for (const name of ["page", "card", "border", "text", "muted", "accent", "accent-soft", "on-accent", "danger"]) host.style.setProperty(`--${name}`, look.getPropertyValue(`--${name}`));
      // Without it the boxes to tick are white in the dark.
      const mode = doc.documentElement.classList;
      host.style.colorScheme = mode.contains("dark") || (!mode.contains("light") && win.matchMedia?.("(prefers-color-scheme:dark)").matches) ? "dark" : "light";
      dialog.showModal();
      if (all() > 0 || io.sharing()?.problem) home();
      else bring();
    },
  };
}
