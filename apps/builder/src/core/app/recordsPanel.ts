// "Records" in an app that keeps some (docs/design/builder-app-import.md): bring them in from a spreadsheet, print them or
// save them as one, keep a copy of everything. Mini draws it, not the model, so it is there in every app, works the same in all, and
// follows the same rules as `mini.table`: it works on a `RecordsIo` (records.ts) and never on the app's page.
//
// Two parts, serialised with `toString()`, so neither may reference anything outside its own body. `recordsWay` is the button, in
// the page of an installed app. `recordsPanel` is the window and all it needs to read a spreadsheet: a file of its own beside the
// page (`PANEL_FILE`), loaded once the app is up, so an app that keeps records opens as fast as before. Each lives in a shadow
// root, so the app's styles and these do not meet, and the window sits beside <body>, where an app that draws its page again does
// not take it away.
import { typedAgain } from "@mini/types/plainLong";
import { columnReader } from "../sheet/columns";
import { SHEET_LIMITS, sheetReader, type Book, type Sheet } from "../sheet/read";
import { cellReader, COPY_KIND, type Goes, recordWriter, type RowProblem, rowTaker, type Taken, type WordMeans } from "./bring";
import { BROUGHT_IN, type Import, importBook } from "./broughtIn";
import { recordBulk } from "./bulk";
import { BULK_CSS, recordsBulkScreens } from "./bulkPanel";
import { JOINED_FROM, JOINED_MOST } from "./joined";
import { PRINT_CSS, printer } from "./print";
import type { AppRecord, Move, RecordsIo, Several, SomeRecords, TableField, TableSpec } from "./records";
import { sampleMaker } from "./sampleRecords";
import { recordsSaid, waySaid } from "./recordsWords";
import { REPORTS_FILE, REPORTS_NAME } from "./reports";
import { type Say, sayerSource } from "./say";
import { sheetWriter } from "./takeOut";
import { OUT_CSS, PAPER_CSS, recordsOutScreen } from "./takeOutPanel";
import { recordTies, TIES_CSS } from "./tiesPanel";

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
  ".over{position:fixed;inset:var(--sp-2);z-index:2147483000;display:grid;place-items:center;border:2px dashed var(--accent,currentColor);border-radius:var(--r-2xl);background:color-mix(in srgb,var(--card,Canvas) 88%,transparent);color:var(--text,CanvasText);font:500 var(--fs-title,14px)/1.5 var(--font-ui,system-ui,sans-serif);pointer-events:none}", // style-ok: over the whole app while a file is held above it
  "@media (pointer:coarse){.base{min-height:44px}}",
].join("");

/** The look of a window of Mini's in a made app, the reports' (reportsPanel.ts) too. */
export const WINDOW_CSS = [
  BASE,
  "button,input,select,textarea{font:inherit;color:inherit}",
  "dialog{width:min(620px,calc(100vw - 32px));max-height:min(760px,calc(100vh - 32px));margin:auto;padding:0;border:1px solid var(--border,currentColor);border-radius:var(--r-2xl);background:var(--card,Canvas);color:var(--text,CanvasText);box-shadow:var(--pop-shadow,none);overflow:hidden}",
  "dialog[open]{display:flex;flex-direction:column}",
  "dialog::backdrop{background:var(--scrim-modal,transparent)}",
  "header{display:flex;align-items:center;gap:var(--sp-3);padding-block:var(--sp-4) 0;padding-inline:var(--sp-6) var(--sp-3)}",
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
  "select{appearance:none;padding-inline-end:var(--sp-8);background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 16px) 55%,calc(100% - 11px) 55%;background-size:5px 5px;background-repeat:no-repeat;text-overflow:ellipsis}",
  "select:dir(rtl){background-position:11px 55%,16px 55%}",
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
  ".map>:nth-child(odd){padding-inline-end:var(--sp-4)}",
  ".map>:nth-child(-n+2){border-top:0}",
  ".cut{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "ul{display:grid;gap:var(--sp-1);margin:0;padding:0;list-style:none}",
  "ul.list{max-height:180px;padding:var(--sp-3) var(--sp-35);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);overflow:auto;font-size:var(--fs-body,1em)}",
  "table{width:100%;border-collapse:collapse}",
  "th,td{padding-block:var(--sp-2);padding-inline:var(--sp-3) 0;border-top:1px solid var(--border,currentColor);text-align:end;font-weight:400}",
  "thead th{border-top:0;color:var(--muted,inherit);font-size:var(--fs-body,1em)}",
  "th:first-child{padding-inline-start:0;text-align:start}",
  BULK_CSS,
  // What will be there, row by row.
  ".tabs{display:flex;flex-wrap:wrap;gap:var(--sp-1)}",
  ".tabs button{min-height:32px;padding:0 var(--sp-3);border:0;border-radius:var(--r-md);background:transparent;color:var(--muted,inherit);cursor:pointer}",
  ".tabs button:hover{background:var(--page,transparent)}",
  '.tabs button[aria-pressed="true"]{background:var(--accent-soft,transparent);color:var(--text,inherit);font-weight:500}',
  ".look{width:100%;max-height:320px;overflow:auto;border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".look table{width:auto;min-width:100%;border-collapse:separate;border-spacing:0}",
  ".look th,.look td{max-width:260px;padding:var(--sp-2) var(--sp-3);text-align:start;vertical-align:top;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".look thead th{position:sticky;top:0;z-index:1;background:var(--card,Canvas);border-bottom:1px solid var(--border,currentColor)}", // style-ok: over the rows of its own list
  ".look tbody tr:first-child>*{border-top:0}",
  ".look .r{color:var(--muted,inherit);text-align:end}",
  ".look .n{text-align:end}",
  ".look tbody th:not(.r){font-weight:500}",
  ".look del{color:var(--muted,inherit)}",
  ".look ins{padding:0 var(--sp-1);border-radius:var(--r-xs,3px);background:var(--accent-soft,transparent);text-decoration:none}",
  ".sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}",
  ".past{display:grid;gap:0;width:100%}",
  ".past li{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-1) var(--sp-3);padding:var(--sp-2) 0;border-top:1px solid var(--border,currentColor)}",
  ".past li:first-child{border-top:0}",
  ".past li>div{flex:1 1 220px;min-width:0}",
  OUT_CSS,
  TIES_CSS,
  "@media (max-width:480px){header{padding-inline-start:var(--sp-4)}.body{padding:var(--sp-3) var(--sp-4) var(--sp-4)}footer{padding:var(--sp-3) var(--sp-4)}.map{grid-template-columns:minmax(0,1fr) minmax(0,150px)}}",
  "@media (pointer:coarse){.b,select,.tabs button{min-height:44px}}",
].join("");

interface PanelConfig {
  brought: string;
  /** Where a record says which ones it was joined from, and how many it says (joined.ts). */
  joined: { field: string; most: number };
  /** The app's name, for file names and for whose copy it is. */
  app: string;
  css: string;
  limits: typeof SHEET_LIMITS;
  kind: string;
  /** The looks of paper: of the records on it, and of everything else while it is printed. */
  paper: string;
  ink: string;
}
interface PanelKit {
  say: Say;
  sheets: typeof sheetReader;
  columns: typeof columnReader;
  cells: typeof cellReader;
  taker: typeof rowTaker;
  again: typeof typedAgain;
  writer: typeof recordWriter;
  bulk: typeof recordBulk;
  book: typeof importBook;
  screens: typeof recordsBulkScreens;
  sheet: typeof sheetWriter;
  print: typeof printer;
  out: typeof recordsOutScreen;
  samples: typeof sampleMaker;
  ties: typeof recordTies;
}

const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** The button, as an expression for `recordBootSource`: a function of the records it is about. */
export const recordsWaySource = (code = ""): string => `(io)=>(${recordsWay.toString()})(window,io,${json({ css: WAY_CSS, file: PANEL_FILE, name: PANEL_NAME, reports: { file: REPORTS_FILE, name: REPORTS_NAME } })},${sayerSource(waySaid(code))})`;

/** The window, as the text of `PANEL_FILE`. `code`: whose words it speaks (language.ts `wordsFor`). */
export function recordsPanelSource(app: string, code = ""): string {
  const config: PanelConfig = { brought: BROUGHT_IN, joined: { field: JOINED_FROM, most: JOINED_MOST }, app, css: WINDOW_CSS, limits: SHEET_LIMITS, kind: COPY_KIND, paper: PAPER_CSS, ink: PRINT_CSS };
  const kit = `{say:${sayerSource(recordsSaid(code))},sheets:(${sheetReader.toString()}),columns:(${columnReader.toString()}),cells:(${cellReader.toString()}),taker:(${rowTaker.toString()}),again:(${typedAgain.toString()}),writer:(${recordWriter.toString()}),bulk:(${recordBulk.toString()}),book:(${importBook.toString()}),screens:(${recordsBulkScreens.toString()}),sheet:(${sheetWriter.toString()}),print:(${printer.toString()}),out:(${recordsOutScreen.toString()}),samples:(${sampleMaker.toString()}),ties:(${recordTies.toString()})}`;
  return `// Mini's own: brings records in from a spreadsheet, prints them or saves them as one, keeps a copy, and looks after many at once.\nwindow.${PANEL_NAME}=(io)=>(${recordsPanel.toString()})(window,io,${json(config)},${kit});\n`;
}

function recordsWay(win: Window, io: RecordsIo, cfg: { css: string; file: string; name: string; reports: { file: string; name: string } }, say: Say): (table: string) => Several | null {
  const doc = win.document;
  const way = doc.createElement("div");
  way.setAttribute("data-mini-records", "");
  const shadow = way.attachShadow({ mode: "open" });
  shadow.innerHTML = `<style>${cfg.css}</style><button type="button" class="base" aria-haspopup="dialog"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM4 10h16M4 15h16M10 10v10"/></svg><span></span></button><div class="over" hidden></div>`;
  const button = shadow.querySelector("button") as HTMLButtonElement;
  const reports = button.cloneNode(true) as HTMLButtonElement;
  reports.querySelector("path")?.setAttribute("d", "M4 20h16M7 16v-5M12 16V5M17 16v-8");
  button.after(reports);
  const wordsOf = (b: HTMLButtonElement) => b.querySelector("span") ?? b;
  // Empty, it says what it is for. Later it is only there.
  const label = () => {
    const some = io.tables.some((t) => io.any(t.name));
    wordsOf(button).textContent = say(some ? "Records" : "Bring in from a spreadsheet");
    // A person who may only look has nothing to bring.
    button.hidden = !some && !!io.sharing()?.problem;
    wordsOf(reports).textContent = say("Reports");
    // Of no records there is nothing to say.
    reports.hidden = !some;
  };

  const windows = win as unknown as Record<string, ((io: RecordsIo) => { open(file?: File, some?: SomeRecords): void }) | undefined>;
  const load = (one: { file: string; name: string }, then: () => void) => {
    if (windows[one.name]) return then();
    const script = doc.createElement("script");
    script.src = one.file;
    script.onload = script.onerror = () => {
      script.remove();
      then();
    };
    doc.head.append(script);
  };
  const panels = new Map<object, { open(file?: File, some?: SomeRecords): void }>();
  /** What opened the window: the keyboard goes back there, or to the window's own button when that went away meanwhile. */
  let opener = button;
  const show = (from: HTMLButtonElement, file?: File, some?: SomeRecords) => {
    const one = from === reports ? cfg.reports : cfg;
    load(one, () => {
      const make = windows[one.name];
      if (!make) {
        wordsOf(from).textContent = say("This could not be opened. Try again.");
        return;
      }
      label();
      opener = from;
      // One window whatever opened it, so that its Undo is there again from anywhere.
      const panel = panels.get(one) ?? make({ ...io, back: () => (opener.isConnected && !opener.hidden ? opener : button).focus() });
      panels.set(one, panel);
      panel.open(file, some);
    });
  };
  for (const from of [button, reports]) from.addEventListener("click", () => show(from));

  // A spreadsheet dropped anywhere on the app is brought in, unless the app takes what is dropped there itself.
  const over = shadow.querySelector(".over") as HTMLElement;
  over.textContent = say("Drop the spreadsheet to bring it in");
  const isSheet = (file: File) => /\.(xlsx|xlsm|csv|tsv)$/i.test(file.name);
  let left: ReturnType<typeof setTimeout> | undefined;
  win.addEventListener("dragover", (e) => {
    const items = Array.from(e.dataTransfer?.items ?? []);
    if (e.defaultPrevented || items.length !== 1 || items[0]?.kind !== "file" || !/csv|tab-separated|excel|spreadsheet/i.test(items[0].type)) return;
    e.preventDefault();
    over.hidden = false;
    clearTimeout(left);
    left = setTimeout(() => { over.hidden = true; }, 300);
  });
  win.addEventListener("drop", (e) => {
    over.hidden = true;
    const file = e.dataTransfer?.files[0];
    if (e.defaultPrevented || !file || !isSheet(file)) return;
    e.preventDefault();
    show(button, file);
  });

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
      way.style.cssText = "position:relative;inset-inline-start:var(--sp-2);margin-inline-start:auto";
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
    label();
    place();
    // An app that draws its page again takes it out with it.
    new MutationObserver(place).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-open"] });
    // Once the app is up: after a day in an open tab Mini may no longer hand this page its files.
    setTimeout(() => load(cfg, () => load(cfg.reports, () => undefined)), 3000);
  };
  io.onChange(label);
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", mount, { once: true });
  else setTimeout(mount, 0);

  // The way in from a list of the app's own: Mini's blocks (views.ts) put the button beside its search.
  return (table) => {
    if (!io.tables.some((t) => t.name === table)) return null;
    const key = doc.createElement("button");
    const words = say("Select several");
    key.type = "button";
    key.className = "button quiet";
    key.textContent = words;
    key.hidden = true;
    key.dataset.k = "several";
    key.setAttribute("aria-haspopup", "dialog");
    let ids: string[] = [];
    key.addEventListener("click", () => show(key, undefined, { table, ids }));
    return {
      key,
      look: (records) => {
        key.textContent = words;
        ids = records.filter((r) => r.demo !== true).map((r) => String(r.id));
        const some = (what: "edit" | "remove") => io.may(what, table) || ids.some((id) => io.may(what, table, id));
        key.hidden = ids.length < 2 || !io.any(table) || !(some("edit") || some("remove"));
      },
    };
  };
}

function recordsPanel(win: Window, io: RecordsIo, cfg: PanelConfig, kit: PanelKit) {
  const doc = win.document;
  const { tools } = io;
  const { say } = kit;
  const sheets = kit.sheets(cfg.limits);
  const columns = kit.columns((win as { miniHome?: { dates?: string } }).miniHome?.dates || win.navigator.language || "en");
  const cells = kit.cells(tools, columns);
  const writer = kit.writer(tools, cfg.kind);
  const book = kit.book(tools, io.tables, cfg.brought);

  // ---- small things

  const num = (n: number) => n.toLocaleString(undefined);
  const count = (n: number, t: TableSpec) => `${num(n)} ${n === 1 ? t.one : t.many}`;
  /** A text about `n` things, and the English one about a single one. The other languages have one text that is right beside any number. */
  const counted = (many: string, one: string, n: number, ...put: unknown[]) => say(n === 1 && !say.other ? one : many, ...put);
  const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const label = (f: TableField) => capital(tools.say(f));
  const said = (err: unknown) => (err instanceof Error && err.message ? say.why(err.message) : say("That did not work. Try again."));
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
  const save = (name: string, type: string, data: BlobPart) => {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = el("a", { href: url, download: name });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return name;
  };
  const today = () => {
    const d = new Date();
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  };
  const fileName = (s: string) => s.replace(/[\u0000-\u001f\u007f\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || say("Records");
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
  const x = el("button", { type: "button", class: "x", "aria-label": say("Close"), onclick: close });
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
    show(words, [el("p", { class: "sub", role: "status" }, say("One moment."))], [], dialog.classList.contains("wide"));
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
    void during(say("Taking it back"), async () => {
      const moves: Move[] = [];
      let kept = 0;
      const stay = new Set<string>();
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
          // The ones that were joined into it are records of their own again.
          const joined = (r: AppRecord | null) => { const v = (r as Record<string, unknown> | null)?.[cfg.joined.field]; return Array.isArray(v) ? (v as string[]) : []; };
          const apart = here ? joined(to).filter((id) => !joined(from).includes(id) && joined(here).includes(id)) : [];
          if (here && from && back.length + apart.length > 0) {
            const as: AppRecord = { ...here, ...tools.along(t, Object.fromEntries(back.map((f) => [f.name, from[f.name]])), here), updatedAt: Date.now() };
            if (apart.length > 0) {
              (as as Record<string, unknown>)[cfg.joined.field] = joined(here).filter((id) => !apart.includes(id));
              if (joined(as).length === 0) delete (as as Record<string, unknown>)[cfg.joined.field];
            }
            moves.push({ table: t.name, from: here, to: as });
          }
          if (back.length < mine.length || mine.length + apart.length === 0) kept++;
        }
      }
      // What a record that stays points to stays with it.
      const all = book.keepNeeded(moves, io.rows);
      const got = await io.apply(all.moves);
      kept += got.stay;
      const needs = [...all.needed.map((n) => n.t), ...got.needed.map((m) => io.tables.find((t) => t.name === m.table) as TableSpec)];
      for (const t of needs) stay.add(count(needs.filter((o) => o === t).length, t));
      last = null;
      return () => back([say("It is as it was before."), kept > 0 && (stay.size > 0
        ? counted("{0} records were changed since, so they stay, with the {1} they need.", "{0} record was changed since, so it stays, with the {1} it needs.", kept, num(kept), say.and([...stay]))
        : counted("{0} records were changed since, so they stay.", "{0} record was changed since, so it stays.", kept, num(kept)))].filter(Boolean).join(" "));
    }, (message) => back(message, true));
  };
  const note = (back: (words: string, bad?: boolean) => void) => {
    if (last && last.shared !== sharedNow()) last = null;
    return last && el("div", { class: "note" }, el("p", { role: "status" }, `${last.at}: ${last.words}`), button(say("Undo"), () => undo(back)));
  };

  const fill = () => {
    const made = kit.samples(tools)(io.tables, io.samples.starts, io.rows);
    if (Object.values(made).every((list) => list.length === 0)) return home(say("No samples fit what this app keeps."), true);
    io.samples.fill(made);
    // What the person wants to see is the app.
    dialog.close();
  };

  const filler = () => el("section", {}, el("h3", {}, say("See it filled first")), el("p", { class: "sub" }, say("Made-up {0}, marked as samples. Only you see them, they stay apart from your own records, and one press clears them.", say.and(io.tables.slice(0, 3).map((t) => t.many)))), button(say("Fill it with samples"), fill));

  // ---- the first screen

  let hurdle: string | undefined, looking = false;
  /** The shared records opened, or the connection went or came back, while this screen stood there: what can be pressed follows. */
  const follow = () => {
    looking = false;
    if (!dialog.open || busy || heading.textContent !== say("Records") || !io.sharing()) return;
    if (io.sharing()?.problem !== hurdle) return home();
    looking = true;
    setTimeout(follow, 700);
  };
  const home = (word = "", bad = false) => {
    const with_ = io.sharing();
    hurdle = with_?.problem;
    if (with_ && !looking) {
      looking = true;
      setTimeout(follow, 700);
    }
    const full = io.tables.filter((t) => io.rows(t.name).length > 0);
    const samples = io.samples.count();
    const files = io.file && io.tables.some((t) => t.fields.some((f) => f.type === "file"));
    show(say("Records"), [
      word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word),
      note(home),
      with_ && el("p", {}, with_.problem ?? say("These records are shared with {0}. {1} sees what you bring in.", with_.workspace, with_.readers)),
      full.length > 0 && el("section", {}, el("h3", {}, say("Look after many at once")), el("p", { class: "sub" }, say("Search, sort, change or delete them in a table, or join the ones that are in here twice.")), el("div", { class: "row" }, button(say("Open the table"), () => screens.open(), "go"), full.some((t) => bulk.marks(t).length > 0) && button(say("Find the same one twice"), () => screens.twins()), ties.any() && button(say("How they are linked"), () => ties.open()))),
      el("section", {}, el("h3", {}, say("Bring in")), el("p", { class: "sub" }, say("From Excel, Numbers, Google Sheets or a .csv file.")), button(say("Bring in from a spreadsheet"), () => bring(), full.length > 0 ? "" : "go", { disabled: !!with_?.problem })),
      past(!!with_?.problem),
      samples === 0 && filler(),
      samples > 0 && el("section", {}, el("h3", {}, say("Samples")), el("p", { class: "sub" }, counted("{0} made-up records are in the app. Only you see them, and they are not in what you save here. Clear them at the top of the app.", "{0} made-up record is in the app. Only you see it, and it is not in what you save here. Clear it at the top of the app.", samples, num(samples)))),
      full.length > 0 && el("section", {}, el("h3", {}, say("Print or save as a spreadsheet")), el("p", { class: "sub" }, say("A clean page for paper or a PDF, or a file for Excel, Numbers or Google Sheets.")), el("div", { class: "row" }, ...full.map((t) => button(`${capital(t.many)} (${num(io.rows(t.name).length)})`, () => out.open({ t, back: () => home() }), "", { "aria-label": say("Print or save the {0}", t.many) })), full.length > 1 && button(say("Everything"), () => out.open({ t: null, back: () => home() })))),
      el("section", {}, el("h3", {}, say("Keep a copy")), el("p", { class: "sub" }, say(files ? "One file with everything this app keeps, pictures and files too. Save one before a big change." : "One file with everything this app keeps. Save one before a big change.")), el("div", { class: "row" }, full.length > 0 && button(say("Save a copy of everything"), saveCopy), button(say("Put a copy back"), () => pickFile(".json,application/json", restore), "", { disabled: !!with_?.problem }))),
    ]);
  };

  // ---- what came in before

  let most = 3;
  const sizes = (one: Import, what: "added" | "changed") => one.tables.filter((x) => x[what].length > 0).sort((a, b) => b[what].length - a[what].length).map((x) => count(x[what].length, x.t));
  const day = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const whose = (one: Import) => (!one.by ? "" : one.by.id && one.by.id === io.sharing()?.me?.id ? say("You") : one.by.name);
  /** The imports that something is left of. Nothing is kept of one but what its records say themselves. */
  const past = (stop: boolean) => {
    const list = book.list(io.rows);
    if (list.length === 0) return null;
    return el("section", {}, el("h3", {}, say("Brought in before")), el("ul", { class: "past", role: "list" }, ...list.slice(0, most).map((one) => {
      const added = say.and(sizes(one, "added"));
      const changed = say.and(sizes(one, "changed"));
      const words = [added, changed && say("{0} updated", changed)].filter(Boolean).join(", ");
      const can = one.tables.some((x) => x.added.some((r) => io.may("remove", x.t.name, r.id)) || x.changed.some((r) => io.may("edit", x.t.name, r.id)));
      return el("li", {}, el("div", {}, el("div", {}, words), el("div", { class: "sub" }, [whose(one), day(one.at)].filter(Boolean).join(", "))), can && button(say("Take back…"), () => takeBack(one.id), "", { disabled: stop, "aria-label": say("Take back {0}, brought in {1}", words, day(one.at)) }));
    })), list.length > most && button(say("Show {0} more", num(Math.min(list.length - most, 20))), () => { most += 20; home(); }));
  };
  /** What taking it back comes to, before it is done. */
  const takeBack = (id: string, everything = false) => {
    const one = book.list(io.rows).find((x) => x.id === id);
    if (!one) return home(say("Nothing is left of it here."));
    const p = book.back(id, io.rows, io.may, everything);
    const with_ = io.sharing();
    const gone = io.tables.map((t) => [t, p.moves.filter((m) => m.table === t.name && !m.to).length] as const).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]);
    const [what, n] = [say.and(gone.map(([t, n]) => count(n, t))), num(p.restored)];
    const does = say.and([gone.length > 0 && counted("{0} are removed", "{0} is removed", p.removed, what), p.restored > 0 && counted("{0} go back to what they were", "{0} goes back to what it was", p.restored, n)].filter(Boolean) as string[]);
    const did = say.and([gone.length > 0 && counted("{0} were removed", "{0} was removed", p.removed, what), p.restored > 0 && counted("{0} went back to what they were", "{0} went back to what it was", p.restored, n)].filter(Boolean) as string[]);
    // Only a record that came with it can go although it was changed.
    const could = everything ? 0 : p.later.filter(({ t, r }) => one.tables.some((x) => x.t === t && x.added.includes(r))).length;
    const names = (items: { t: TableSpec; r: AppRecord }[]) => el("ul", { class: "list", tabindex: "0", role: "list" }, ...items.slice(0, 200).map(({ t, r }) => el("li", {}, tools.title(t, r) || say("{0} without a name", capital(t.one)))), items.length > 200 && el("li", { class: "sub" }, say("And {0} more.", num(items.length - 200))));
    show(say("Take this back?"), [
      el("p", { role: "status" }, el("strong", {}, say("{0}.", does ? capital(does) : say("Nothing changes"))), with_ && does && ` ${say("{0} sees that.", with_.readers)}`),
      (could > 0 || everything) && el("label", { class: "c" }, el("input", { type: "checkbox", checked: everything, onchange: () => takeBack(id, !everything) }), say("Also remove the ones that were changed since")),
      p.later.length > 0 && el("section", {}, el("h3", {}, counted("{0} were changed since and stay", "{0} was changed since and stays", p.later.length, num(p.later.length))), names(p.later)),
      p.needed.length > 0 && el("section", {}, el("h3", {}, counted("{0} stay, because other records need them", "{0} stays, because another record needs it", p.needed.length, num(p.needed.length))), names(p.needed)),
      p.theirs > 0 && el("p", { class: "sub" }, counted("{0} are not yours to change and stay.", "{0} is not yours to change and stays.", p.theirs, num(p.theirs))),
    ], [button(say("Back"), () => home()), button(say("Take it back"), () => during(say("Taking it back"), async () => {
      // Worked out again now: a teammate may have changed one while this was on the screen.
      const now = book.back(id, io.rows, io.may, everything);
      if (now.moves.length !== p.moves.length || now.later.length !== p.later.length || now.theirs !== p.theirs) return () => takeBack(id, everything);
      const got = await io.apply(now.moves);
      move(say("{0}.", capital(did)), got);
      return () => home();
    }, (message) => home(message, true)), "stop", { disabled: p.moves.length === 0 })]);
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
    /** The columns go where the person sent them the last time. */
    again?: boolean;
    /** The rows that are looked at in the last step, and how many. */
    look?: string;
    most?: number;
  }
  /** Where columns went the last time, per table and by the name of the column. "" is nowhere. */
  let went: Record<string, Record<string, string>> = {};
  /** Likely doubles that this person said are different ones (bulkPanel.ts). */
  const left = new Set<string>();
  void io.note?.get().then((v) => {
    const kept = (v && typeof v === "object" ? v : {}) as { went?: unknown; left?: unknown };
    if (kept.went && typeof kept.went === "object") went = kept.went as typeof went;
    for (const one of Array.isArray(kept.left) ? kept.left : []) if (typeof one === "string") left.add(one);
  }, () => undefined);
  /** Both are one note of the app: the latest ones, so that it stays small. */
  const remember = () => void io.note?.set({ went, left: [...left].filter((one) => one.length <= 400).slice(-300) }).catch(() => undefined);

  const bring = (problem = "") => {
    const text = el("textarea", { rows: "3", placeholder: say("Copy the cells in your spreadsheet, then paste them here"), "aria-label": say("Cells copied from a spreadsheet"), oninput: () => { use.hidden = !text.value.trim(); } });
    const use = button(say("Use these cells"), () => pasted(text.value), "", { hidden: true });
    const drop = el("div", { class: "drop" }, el("p", {}, say("Drop a spreadsheet here, or")), button(say("Choose a file"), () => pickFile(".xlsx,.xlsm,.csv,.tsv,.txt,text/csv,text/tab-separated-values", take), "go"), el("p", { class: "sub" }, say(".xlsx or .csv, up to 10 MB")));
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
    show(say("Bring in from a spreadsheet"), [problem && el("p", { class: "bad", role: "alert" }, problem), drop, el("section", {}, el("h3", {}, say("Or paste the cells")), text, use), all() === 0 && io.samples.count() === 0 && filler()], [button(say("Back"), () => home())]);
  };
  // Pasting anywhere on that screen does it: a person does not look for the field first.
  dialog.addEventListener("paste", (e) => {
    if (heading.textContent !== say("Bring in from a spreadsheet") || busy) return;
    const file = e.clipboardData?.files[0];
    const text = e.clipboardData?.getData("text/plain") ?? "";
    if (!text.trim() && !file) return;
    e.preventDefault();
    if (text.trim()) pasted(text);
    else if (file) take(file);
  });
  const take = (file: File) =>
    void during(say("Reading the spreadsheet"), async () => {
      if (file.size > cfg.limits.bytes) await sheets.open(new Uint8Array(cfg.limits.bytes + 1));
      return begin(file.name, await sheets.open(new Uint8Array(await file.arrayBuffer())));
    }, bring);
  const pasted = (text: string) =>
    void during(say("Reading the cells"), async () => {
      const sheet = sheets.text(text);
      return begin("", { names: [""], sheet: async () => sheet });
    }, bring);

  const begin = async (from: string, book: Book) => {
    let which = 0;
    let sheet = await book.sheet(0);
    // The first sheet is often a cover.
    while (sheet.rows.length === 0 && which + 1 < book.names.length) sheet = await book.sheet(++which);
    if (sheet.rows.length === 0) throw new Error(say("There is nothing in this spreadsheet."));
    const job = lay({ from, book, which, sheet });
    return () => match(job);
  };
  /** Reads the columns and guesses where they go: into the table whose fields they look most like. */
  const lay = (j: Pick<Job, "from" | "book" | "which" | "sheet"> & { named?: number; t?: TableSpec }): Job => {
    const read = columns.table(j.sheet, j.named);
    const cols = columns.columns(read);
    const fit = (t: TableSpec) => {
      const map = cells.guess(t, cols);
      const before = went[t.name] ?? {};
      let again = false;
      cols.forEach((c, i) => {
        const to = Object.hasOwn(before, c.header) ? before[c.header] : undefined;
        if (to === undefined || to === (map[i] ?? "") || (to && !t.fields.some((f) => f.name === to && f.type !== "file" && !f.works))) return;
        again = true;
        // A column that was only guessed to go there makes room.
        map.forEach((name, k) => { if (to && name === to && before[cols[k]?.header ?? ""] !== to) map[k] = null; });
        map[i] = to || null;
      });
      return { again, t, map, n: map.filter(Boolean).length - t.fields.filter((f) => f.required && !map.includes(f.name)).length };
    };
    const best = (j.t ? [j.t] : io.tables).map(fit).reduce((a, b) => (b.n > a.n || (b.n === a.n && b.t.fields.length > a.t.fields.length) ? b : a));
    return { ...j, t: best.t, read, cols, map: best.map, again: best.again, words: new Map(), found: "skip" };
  };

  // ---- 2, which column goes where

  const match = (j: Job) => {
    const { t, cols } = j;
    const again = (change: Partial<Job>) => match(lay({ from: j.from, book: j.book, which: j.which, sheet: j.sheet, t, ...(j.named === undefined ? {} : { named: j.named }), ...change }));
    const fields = t.fields.filter((f) => f.type !== "file" && !f.works);
    const joins = (f: TableField | undefined) => f?.type === "text" || f?.type === "long";
    const missing = t.fields.filter((f) => f.required && f.type !== "choice" && f.type !== "yesno" && !j.map.includes(f.name));
    const rows = j.read.rows.length;
    const guessed = cols.some((c, i) => c.assumed && /^(date|text$)/.test(t.fields.find((f) => f.name === j.map[i])?.type ?? ""));
    const tooMany = j.sheet.more || rows > cfg.limits.rows;
    const stop = tooMany ? say("This sheet has more than {0} rows. Split it into smaller ones, and bring them in one after the other.", num(cfg.limits.rows)) : rows === 0 ? say("There are no rows under the names of the columns.") : missing.length > 0 ? counted("Choose a column for {0}: each {1} needs them.", "Choose a column for {0}: each {1} needs one.", missing.length, say.and(missing.map((f) => `"${tools.say(f)}"`)), t.one) : "";
    const long = (month: number, date: number) => new Date(2026, month, date).toLocaleDateString(undefined, { dateStyle: "long" });
    const order = j.order ?? cols.find((c) => c.assumed)?.order ?? "day";
    show(say("Match the columns"), [
      el("p", { class: "sub" }, `${j.from ? `${j.from}: ` : ""}${[counted("{0} rows.", "{0} row.", rows, num(rows)), j.sheet.wide && say("Only the first {0} columns are read.", cfg.limits.columns), j.again && say("The columns go where you sent them last time.")].filter(Boolean).join(" ")}`),
      (j.book.names.length > 1 || io.tables.length > 1) &&
        el("div", { class: "two" },
          j.book.names.length > 1 && el("label", {}, el("span", { class: "sub" }, say("Sheet")), choose(say("Sheet"), j.book.names.map((name, value) => ({ label: name || say("Sheet {0}", value + 1), value })), j.which, (which) =>
            during(say("Reading the spreadsheet"), async () => {
              const sheet = await j.book.sheet(which);
              const next = lay({ from: j.from, book: j.book, which, sheet });
              return () => match(next);
            }, bring))),
          io.tables.length > 1 && el("label", {}, el("span", { class: "sub" }, say("Each row is")), choose(say("Each row is"), io.tables.map((v) => ({ label: say.other ? capital(v.one) : `${/^[aeiou]/i.test(v.one) ? "an" : "a"} ${v.one}`, value: v })), io.tables.indexOf(t), (v) => again({ t: v })))),
      el("label", { class: "c" }, el("input", { type: "checkbox", checked: j.read.named >= 0, onchange: (e: Event) => again({ named: (e.target as HTMLInputElement).checked ? 0 : -1 }) }), say("The first row holds the names of the columns")),
      el("div", { class: "map" }, ...cols.flatMap((c, i) => {
        const to = t.fields.find((f) => f.name === j.map[i]);
        const mates = to ? cols.filter((_, k) => k !== i && j.map[k] === to.name).map((o) => o.header) : [];
        const options = [{ label: say("Leave out"), value: null as string | null }, ...fields.map((f) => ({ label: label(f), value: f.name as string | null }))];
        return [
          el("div", {}, el("div", { class: "cut" }, c.header), el("div", { class: "sub cut" }, mates.length > 0 ? say("Joined with {0}", mates.join(", ")) : c.samples.join(", ") || say("Empty"))),
          el("div", {}, choose(say("Where {0} goes", c.header), options, options.findIndex((o) => o.value === (j.map[i] ?? null)), (name) => {
            const f = t.fields.find((v) => v.name === name);
            // Two columns make one text; anything else comes from one column.
            j.map = j.map.map((had, k) => (k === i ? name : had === name && !joins(f) ? null : had));
            match(j);
          })),
        ];
      })),
      guessed && el("label", {}, say("A date like 03/04/2026 is"), choose(say("A date like 03/04/2026 is"), [{ label: say.other ? long(3, 3) : "3 April 2026", value: "day" as const }, { label: say.other ? long(2, 4) : "March 4, 2026", value: "month" as const }], order === "day" ? 0 : 1, (v) => { j.order = v; })),
    ], [el("p", { class: `status${stop ? " bad" : ""}`, role: "status" }, stop), button(say("Back"), () => bring()), button(say("Next"), () => check(j), "go", { disabled: !!stop })]);
  };

  // ---- 3, what will happen

  interface Plan extends Taken {
    /** Values that do not fit and are left empty. */
    loose: RowProblem[];
    here: number;
    /** Which row of the spreadsheet a record comes from. */
    rows: Map<string, number>;
    /** Rows that bring nothing new, and the changes that are not this person's to make. */
    passed: { row: number; values: Record<string, unknown> }[];
    theirs: { from: AppRecord; to: AppRecord }[];
    goes: Goes[];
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
    const taker = kit.taker(tools, io.tables, t, rowsOf, { limit: io.limit(), whole: true, again: kit.again, ...(by && j.found !== "all" ? { match: t.title, found: j.found } : {}) });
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
          return err instanceof Error && err.message.startsWith("Several");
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
    const names = new Map<string, AppRecord[]>();
    for (const r of by ? rowsOf(t.name) : []) { const n = taker.sign(r[t.title]), all = names.get(n); if (all) all.push(r); else names.set(n, [r]); }
    let here = 0;
    const rows: Plan["rows"] = new Map();
    const passed: Plan["passed"] = [];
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
            else if (f.required) throw new Error(say("There is no \"{0}\" to link to.", cell.slice(0, 40)));
            return;
          }
          const most = f.type === "long" ? 20_000 : 500;
          if (f.type !== "list" && cell.length > most) {
            loose.push({ row: at, message: say("The {0} is cut to {1} characters.", tools.say(f), num(most)) });
            cell = cell.slice(0, most);
          }
          values[f.name] = cells.value(f, cell, { order: orders[k] ?? "day", comma: comma[k] ?? false, dates: /^date/.test(j.cols[g.columns[0] ?? 0]?.type ?? "") });
        } catch (err) {
          if (f.required) {
            fits = false;
            late.push({ row: at, message: said(err) });
          } else loose.push({ row: at, message: `${label(f)}: ${said(err)}` });
        }
      });
      if (!fits) continue;
      if (by && names.get(taker.sign(values[t.title]))?.some((r) => taker.belongs(r, values))) here++;
      const got = taker.take(at, { ...values });
      if (got === "skipped") passed.push({ row: at, values });
      else if (got !== "problem") rows.set(got.id, at);
    }
    const out = taker.done();
    const theirs = out.updated.filter((u) => !io.may("edit", t.name, u.from.id));
    if (theirs.length > 0) {
      const not = new Set(theirs.map((u) => u.to));
      out.updated = out.updated.filter((u) => !not.has(u.to));
      out.after = out.after.filter((r) => !theirs.some((u) => tools.nextId(u.from.id) === r.id));
      out.put = out.put.map((x) => ({ ...x, records: x.records.filter((r) => !not.has(r)) })).filter((x) => x.records.length > 0);
    }
    return { ...out, rows, passed, theirs, goes, problems: [...late, ...out.problems].sort((a, b) => a.row - b.row), loose, here, unknown };
  };

  const listOf = (items: RowProblem[]) => el("ul", { class: "list", tabindex: "0", role: "list" }, ...items.slice(0, 200).map((p) => el("li", {}, say("Row {0}: {1}", num(p.row), say.why(p.message)))), items.length > 200 && el("li", { class: "sub" }, say("And {0} more.", num(items.length - 200))));

  /** The records as they will be, the changes in the ones that are here, and the rows that bring nothing. */
  const preview = (j: Job, p: Plan) => {
    const { t } = j;
    const bulk = kit.bulk(tools, io.tables, io.rows, cfg.joined, () => io.sharing()?.me?.name ?? "", say);
    const coming = new Map(p.put.flatMap((x) => x.records.map((r) => [r.id, tools.title(io.tables.find((o) => o.name === x.table) as TableSpec, r)] as const)));
    const says = (f: TableField, v: unknown) => ((f.type === "link" && coming.get(String(v))) || bulk.show(f, v)).slice(0, 200);
    const fields = p.goes.map((g) => g.field).sort((a, b) => Number(b.name === t.title) - Number(a.name === t.title));
    type Line = { row: number | undefined; now: Record<string, unknown>; was?: Record<string, unknown> };
    const changes = (list: Plan["updated"]) => list.map((u): Line => ({ row: p.rows.get(u.to.id), now: u.to, was: u.from }));
    const kinds = ([
      ["new", say("New"), p.added.map((r): Line => ({ row: p.rows.get(r.id), now: r }))],
      ["changed", say("Changed"), changes(p.updated)],
      ["same", say(j.found === "skip" ? "Here already" : "Nothing new"), p.passed.map((x): Line => ({ row: x.row, now: x.values }))],
      ["theirs", say("Not yours to change"), changes(p.theirs)],
    ] as [string, string, Line[]][]).filter(([, , lines]) => lines.length > 0);
    if (kinds.length === 0) return null;
    const box = el("section", { "aria-label": say("What will be there") });
    const draw = () => {
      const [kind, , lines] = kinds.find(([k]) => k === j.look) ?? (kinds[0] as (typeof kinds)[number]);
      const most = j.most ?? 10;
      const at = shadow.activeElement?.textContent;
      const cell = (f: TableField, l: Line) => {
        const now = says(f, l.now[f.name]);
        const was = l.was ? says(f, l.was[f.name]) : now;
        return now === was ? [now] : [was && el("del", {}, el("span", { class: "sr" }, `${say("was")} `), was), was && " ", el("ins", {}, el("span", { class: "sr" }, `${say("now")} `), now || say("empty"))];
      };
      const side = (f: TableField) => (f.type === "number" ? { class: "n" } : {});
      box.replaceChildren(
        ...(kinds.length > 1 ? [el("div", { class: "tabs", role: "group", "aria-label": say("Rows to look at") }, ...kinds.map(([k, name, all]) => el("button", { type: "button", "aria-pressed": String(k === kind), onclick: () => { j.look = k; j.most = 10; draw(); } }, `${name} (${num(all.length)})`)))] : []),
        el("div", { class: "look", tabindex: "0", role: "region", "aria-label": say("{0}, as they will be", capital(t.many)) }, el("table", {},
          el("thead", {}, el("tr", {}, el("th", { scope: "col", class: "r" }, say("Row")), ...fields.map((f) => el("th", { scope: "col", ...side(f) }, label(f))))),
          el("tbody", {}, ...lines.slice(0, most).map((l) => el("tr", {}, el("td", { class: "r" }, l.row === undefined ? "" : num(l.row)), ...fields.map((f, i) => el(i === 0 ? "th" : "td", { ...(i === 0 ? { scope: "row" } : {}), ...side(f), title: says(f, l.now[f.name]) || undefined }, ...cell(f, l)))))))),
        ...(lines.length > most ? [el("div", { class: "row" }, el("span", { class: "sub", role: "status" }, say("{0} of {1}", num(most), num(lines.length))), button(say("Show more"), () => { j.most = most + 50; draw(); }))] : []),
      );
      if (at) Array.from(box.querySelectorAll("button")).find((b) => b.textContent === at)?.focus();
    };
    draw();
    return box;
  };
  /** Whether two looks at the same rows come to the same: somebody may have changed what is here in between. */
  const comesTo = (p: Plan) => JSON.stringify([p.added.length, p.skipped, p.problems.length, p.theirs.length, p.updated.map((u) => [u.from.id, u.from.updatedAt]), p.put.map((x) => [x.table, x.records.length])]);

  let turn = 0;
  const check = async (j: Job, moved = false) => {
    const mine = ++turn;
    const { t } = j;
    // The answers stay on the screen while the numbers are worked out again.
    if (heading.textContent !== say("Check before you bring them in")) show(say("Working it out"), [el("p", { class: "sub", role: "status" }, say("One moment."))], [], true);
    await breathe();
    let p: Plan;
    try {
      p = await plan(j);
    } catch (err) {
      if (mine !== turn) return;
      show(say("Check before you bring them in"), [el("p", { class: "bad", role: "alert" }, said(err))], [button(say("Back"), () => match(j))], true);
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
        const five = list.slice(0, 5).map((w) => w.word).join(", ");
        const some = list.length > 5 ? say("{0} and {1} more", five, num(list.length - 5)) : five;
        return el("section", {}, el("h3", {}, counted("{0} names are not in {1} yet", "{0} name is not in {1} yet", list.length, num(list.length), spec.many)), el("p", { class: "sub" }, can ? some : `${say("{0}.", some)} ${f.required ? counted("Add them to {0} first: every {1} needs one.", "Add it to {0} first: every {1} needs one.", list.length, spec.many, j.t.one) : say("The {0} is left empty there.", tools.say(f))}`),
          can && choose(say("Names not in {0}", spec.many), [{ label: say("Add them to {0}", spec.many), value: { add: true } as WordMeans }, { label: f.required ? counted("Leave out the rows with them", "Leave out the row with it", list.length) : say("Leave the {0} empty", tools.say(f)), value: { empty: true } }], add ? 0 : 1, (v) => set(f.name, "", v)));
      }
      const usual = f.options?.[0] ?? "";
      const options: { label: string; value: WordMeans }[] = [{ label: usual, value: { empty: true } }, ...(f.options ?? []).slice(1).map((option) => ({ label: option, value: { option } }))];
      return el("section", {}, el("h3", {}, counted("{0}: {1} words are new here", "{0}: {1} word is new here", list.length, label(f), num(list.length))), el("p", { class: "sub" }, counted("Choose what they are in this app. Without a choice it is {0}, the first one.", "Choose what it is in this app. Without a choice it is {0}, the first one.", list.length, usual)),
        el("div", { class: "map" }, ...list.slice(0, 40).flatMap((w) => {
          const means = answers?.get(cells.wordOf(w.word));
          const now = means && "option" in means ? options.findIndex((o) => "option" in o.value && o.value.option === means.option) : 0;
          return [el("div", {}, el("div", { class: "cut" }, w.word), el("div", { class: "sub" }, counted("{0} rows", "{0} row", w.times, num(w.times)))), el("div", {}, choose(say("What {0} means", w.word), options, Math.max(now, 0), (v) => set(f.name, cells.wordOf(w.word), v)))];
        })), list.length > 40 && el("p", { class: "sub" }, say("And {0} more words. Is this the right column?", num(list.length - 40))));
    });
    const with_ = io.sharing();
    const linked = p.put.flatMap((x) => (x.table === t.name ? [] : [[x.records.length, io.tables.find((o) => o.name === x.table) as TableSpec] as const]));
    const parts = [
      p.added.length > 0 && counted("{0} are added", "{0} is added", p.added.length, count(p.added.length, t)), p.updated.length > 0 && counted("{0} are updated", "{0} is updated", p.updated.length, num(p.updated.length)),
      p.skipped > 0 && counted("{0} are skipped", "{0} is skipped", p.skipped, num(p.skipped)), p.problems.length > 0 && counted("{0} are left out", "{0} is left out", p.problems.length, num(p.problems.length)),
      p.theirs.length > 0 && counted("{0} stay as they are", "{0} stays as it is", p.theirs.length, num(p.theirs.length)),
    ].filter(Boolean) as string[];
    const total = p.added.length + p.updated.length;
    const unread = j.cols.filter((c, i) => c.filled > 0 && !j.map[i]).map((c) => c.header);
    show(say("Check before you bring them in"), [
      moved && el("p", { class: "note", role: "alert" }, say("Something here was changed in the meantime. This is what would happen now.")),
      el("p", { role: "status" }, el("strong", {}, say("{0}.", capital(say.and(parts)) || say("Nothing is added"))), ...linked.map(([n, o]) => ` ${counted("{0} are added too.", "{0} is added too.", n, count(n, o))}`), p.after.length > 0 && ` ${counted("{0} come back on the next date.", "{0} comes back on the next date.", p.after.length, count(p.after.length, t))}`, with_ && ` ${say("{0} sees them.", with_.readers)}`),
      unread.length > 0 && el("p", { class: "sub" }, unread.length > 4 ? say("{0} columns are not read: {1} and {2} more.", num(unread.length), unread.slice(0, 3).join(", "), num(unread.length - 3)) : counted("{0} are not read. Go back to choose where they go.", "{0} is not read. Go back to choose where it goes.", unread.length, say.and(unread))),
      p.theirs.length > 0 && el("p", { class: "sub" }, counted("You can change the {0} you added. {1} of these were added by others, so they stay as they are.", "You can change the {0} you added. {1} of these was added by someone else, so it stays as it is.", p.theirs.length, t.many, num(p.theirs.length))),
      p.here > 0 && el("section", { role: "radiogroup", "aria-label": say("{0} that are here already", capital(t.many)) }, el("h3", {}, counted("{0} of these {1} are here already", "{0} of these {1} is here already", p.here, num(p.here), t.many)), ...([["skip", say("Skip the ones already here")], ["update", say("Update them with what the spreadsheet says")], ["all", say("Add all, also the ones already here")]] as const).map(([value, words]) => el("label", { class: "c" }, el("input", { type: "radio", name: "found", checked: j.found === value, onchange: () => { j.found = value; void check(j); } }), words))),
      ...words,
      preview(j, p),
      p.problems.length > 0 && el("section", {}, el("h3", {}, counted("{0} rows do not fit and are left out", "{0} row does not fit and is left out", p.problems.length, num(p.problems.length))), listOf(p.problems)),
      p.loose.length > 0 && el("section", {}, el("h3", {}, counted("{0} values do not fit", "{0} value does not fit", p.loose.length, num(p.loose.length))), el("p", { class: "sub" }, say("The rows are brought in, with these left empty or cut.")), listOf(p.loose)),
    ], [button(say("Back"), () => match(j)), button(p.added.length === 0 && total > 0 ? say("Update {0}", count(total, t)) : say("Bring in {0}", total > 0 ? count(total, t) : t.many), () => finish(j, p), "go", { disabled: total === 0 })], true);
  };

  /** Undo goes over what was done and nothing else: what somebody else was first with is theirs. */
  const move = (words: string, got: Awaited<ReturnType<RecordsIo["apply"]>>) => {
    const stay = got.stay > 0 ? ` ${counted("{0} records were changed at the same moment by someone else and stay as they have it.", "{0} record was changed at the same moment by someone else and stays as they have it.", got.stay, num(got.stay))}` : "";
    last = { words: words + stay, at: new Date().toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), moves: got.done, shared: sharedNow() };
  };
  const finish = (j: Job, seen: Plan) =>
    during(say("Saving"), async () => {
      const { t } = j;
      // What is saved is what was on the screen: a teammate may have brought in the same ones since.
      const p = await plan(j);
      if (comesTo(p) !== comesTo(seen)) return () => void check(j, true);
      const were = new Map(p.updated.map((u) => [u.to, u.from]));
      const moves = p.put.flatMap((x) => x.records.map((to): Move => ({ table: x.table, from: were.get(to) ?? null, to })));
      const stamped = [...book.stamp(moves, io.sharing()?.me), ...p.after.map((to): Move => ({ table: t.name, from: null, to }))];
      const got = await io.apply(stamped);
      went = { ...went, [t.name]: Object.fromEntries([...Object.entries(went[t.name] ?? {}), ...j.cols.map((c, i) => [c.header, j.map[i] ?? ""] as const)].slice(-120)) };
      remember();
      const parts = [p.added.length > 0 && counted("{0} were brought in", "{0} was brought in", p.added.length, count(p.added.length, t)), p.updated.length > 0 && counted("{0} were updated", "{0} was updated", p.updated.length, count(p.updated.length, t))].filter(Boolean) as string[];
      move(say("{0}.", capital(say.and(parts))), got);
      return () => show(say("Done"), [
        el("p", { role: "status" }, last?.words),
        p.problems.length > 0 && el("section", {}, el("h3", {}, counted("{0} rows were left out", "{0} row was left out", p.problems.length, num(p.problems.length))), listOf(p.problems)),
        el("p", { class: "sub" }, say(book.list(io.rows).length > 0 ? "You can also take this back later: open Records and look under Brought in before." : "You can take this back until you close the app.")),
      ], [button(say("Undo"), () => undo(home)), button(say("Done"), close, "go")]);
    }, (message) => show(say("It was not saved"), [el("p", { class: "bad", role: "alert" }, message)], [button(say("Back"), () => void check(j))]));

  // ---- a copy of everything

  const saveCopy = () =>
    during(say("Making the copy"), async () => {
      const files: Record<string, string> = {};
      let size = 0;
      let left = 0;
      for (const t of io.tables)
        for (const f of t.fields)
          if (f.type === "file" && io.file)
            for (const k of [...io.rows(t.name)].flatMap((r) => r[f.name])) {
              const id = (k as { id?: string } | null)?.id;
              if (!id || files[id]) continue;
              // 80 MB of them is as much as one file takes well.
              const address = size < 80_000_000 ? await io.file.url(k).catch(() => "") : "";
              size += address.length;
              if (address) files[id] = address;
              else left++;
            }
      const name = save(`${say("{0} copy {1}", fileName(cfg.app), today())}.json`, "application/json", writer.copy(cfg.app, io.tables, io.rows, files));
      return () => home([counted("Saved as {0}, with {1} records. Look in your downloads.", "Saved as {0}, with {1} record. Look in your downloads.", all(), name, num(all())), left > 0 && counted("{0} files are not in it, because they are not on this computer.", "{0} file is not in it, because it is not on this computer.", left, num(left))].filter(Boolean).join(" "));
    }, (message) => home(message, true));

  const restore = (file: File) =>
    void during(say("Reading the copy"), async () => {
      if (file.size > 150_000_000) throw new Error(say("This file is too large to be a copy of an app's records."));
      const copy = writer.read(await file.text(), io.tables, io.limit());
      const with_ = io.sharing();
      // A record keeps who added it, and somebody who may only add cannot add in another's name: said here, not refused after the press.
      const theirs = (t: TableSpec, r: AppRecord) => !!with_ && typeof r.addedById === "string" && r.addedById !== with_.me?.id && !io.may("edit", t.name);
      const lines = copy.tables.map(({ table: t, records }) => {
        const now = io.rows(t.name);
        const ids = new Set(now.map((r) => r.id));
        const gone = records.filter((r) => !ids.has(r.id));
        return { t, records, now, gone: gone.length, missing: gone.filter((r) => !theirs(t, r)) };
      });
      const held = lines.reduce((n, l) => n + l.records.length, 0);
      if (held === 0) throw new Error(say(copy.strange > 0 ? "This copy belongs to another app." : "There are no records in this copy."));
      const missing = lines.reduce((n, l) => n + l.missing.length, 0);
      const here = lines.reduce((n, l) => n + l.now.length, 0);
      const barred = lines.reduce((n, l) => n + l.gone, 0) - missing;
      let how: "add" | "replace" = missing > 0 || with_ ? "add" : "replace";
      const draw = () => {
        const gone = lines.flatMap((l) => (how === "add" ? [] : l.now.filter((r) => !l.records.some((o) => o.id === r.id)).map((from): Move => ({ table: l.t.name, from, to: null }))));
        const moves = [...lines.flatMap((l) => {
          const now = new Map(l.now.map((r) => [r.id, r]));
          return (how === "add" ? l.missing : l.records.filter((r) => !same(l.t, now.get(r.id) ?? null, r))).map((to): Move => ({ table: l.t.name, from: now.get(to.id) ?? null, to }));
        }), ...gone];
        const pick = (value: "add" | "replace", words: string, more: string) => el("label", { class: "c" }, el("input", { type: "radio", name: "how", checked: how === value, onchange: () => { how = value; draw(); } }), el("span", {}, words, el("br"), el("span", { class: "sub" }, more)));
        const run = () =>
          during(say("Putting it back"), async () => {
            for (const [id, address] of Object.entries(copy.files)) io.file?.put(id, address);
            const got = await io.apply(moves);
            move(how === "add" ? counted("{0} records were put back.", "{0} record was put back.", moves.length, num(moves.length)) : say("Everything was replaced with the copy."), got);
            return () => show(say("Done"), [el("p", { role: "status" }, last?.words), el("p", { class: "sub" }, say("You can take this back until you close the app."))], [button(say("Undo"), () => undo(home)), button(say("Done"), close, "go")]);
          }, (message) => home(message, true));
        show(say("Put a copy back"), [
          el("p", {}, say(copy.savedAt ? "A copy of {0}, saved {1}." : "A copy of {0}.", copy.app || say("an app"), copy.savedAt && new Date(copy.savedAt).toLocaleString(undefined, { dateStyle: "long", timeStyle: "short" }))),
          copy.app && copy.app !== cfg.app && el("p", { class: "bad" }, say("It was made in {0}, not in {1}. Look at the numbers before you go on.", copy.app, cfg.app)),
          el("table", {}, el("thead", {}, el("tr", {}, ...["", say("In the copy"), say("Here now"), say("Missing here")].map((h) => el("th", { scope: "col" }, h)))), el("tbody", {}, ...lines.map((l) => el("tr", {}, el("th", { scope: "row" }, capital(l.t.many)), ...[l.records.length, l.now.length, l.gone].map((v) => el("td", {}, num(v))))))),
          (copy.odd > 0 || copy.strange > 0) && el("p", { class: "sub" }, [copy.odd > 0 && counted("{0} records in the copy cannot be read and are left out.", "{0} record in the copy cannot be read and is left out.", copy.odd, num(copy.odd)), copy.strange > 0 && counted("The copy has {0} lists that this app does not keep.", "The copy has {0} list that this app does not keep.", copy.strange, num(copy.strange))].filter(Boolean).join(" ")),
          with_ ? el("p", {}, say("These records are shared with {0}, so only what is missing is added. Replacing would take away what others wrote.", with_.workspace))
            : here > 0 && el("section", { role: "radiogroup", "aria-label": say("How to put it back") }, pick("add", say("Add what is missing"), say("What is here stays as it is.")), pick("replace", say("Replace everything with the copy"), say("What was added or changed since goes away."))),
          barred > 0 && el("p", { class: "sub" }, counted("You can add your own records here. {0} of the missing ones were added by others, so only someone who can change everyone's records can put them back.", "You can add your own records here. {0} of the missing ones was added by others, so only someone who can change everyone's records can put it back.", barred, num(barred))),
        ], [button(say("Back"), () => home()), how === "add" || here === 0 ? button(moves.length > 0 ? counted("Add {0} records", "Add {0} record", moves.length, num(moves.length)) : say(barred > 0 ? "Nothing you can add" : "Nothing is missing"), run, "go", { disabled: moves.length === 0 }) : button(say(moves.length > 0 ? "Replace everything" : "It is the same already"), run, "stop", { disabled: moves.length === 0 })]);
      };
      return draw;
    }, (message) => home(message, true));

  const lent = {
    say, el, button, choose, show, close, home: () => home(), num, count, capital, label, said, breathe, note, during, save, fileName, today, left, leave: remember,
    act: async (words: string, moves: Move[]) => {
      busy = true;
      try {
        // Records that go, with others that change for it (links, a joined one): then it is all of it or nothing.
        move(words, await io.apply(moves, moves.some((m) => !m.to) && moves.some((m) => m.to)));
      } finally {
        busy = false;
      }
    },
  };
  const bulk = kit.bulk(tools, io.tables, io.rows, cfg.joined, () => io.sharing()?.me?.name ?? "", say);
  const out = kit.out(win, io, lent, cfg, kit.sheet(tools, io.tables, io.rows), kit.print(win, cfg.ink, say), bulk);
  const screens = kit.screens(win, io, { ...lent, takeOut: out.open }, bulk);
  const ties = kit.ties(io, lent, (some) => screens.open(some, () => ties.open()));

  // The app's own accent and surfaces: it may set them on its body, which this window is beside.
  const dress = () => {
    const look = win.getComputedStyle(doc.body);
    for (const name of ["page", "card", "border", "text", "muted", "accent", "accent-soft", "on-accent", "danger"]) host.style.setProperty(`--${name}`, look.getPropertyValue(`--${name}`));
    // Without it the boxes to tick are white in the dark.
    const mode = doc.documentElement.classList;
    host.style.colorScheme = mode.contains("dark") || (!mode.contains("light") && win.matchMedia?.("(prefers-color-scheme:dark)").matches) ? "dark" : "light";
  };
  // Mini goes light or dark while the window is open: it goes along.
  const Watch = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
  const turned = Watch ? new Watch(dress) : null;
  dialog.addEventListener("close", () => {
    turned?.disconnect();
    screens.away();
    out.away();
    io.back?.();
  });
  return {
    /** `file`: one that was dropped on the app. `some`: what the app's own list shows, to select from. */
    open: (file?: File, some?: SomeRecords) => {
      if (!host.isConnected) doc.documentElement.append(host);
      if (dialog.open) return;
      heading.textContent = "";
      dress();
      turned?.observe(doc.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
      dialog.showModal();
      if (some && io.any(some.table)) screens.open(some);
      else if (file && !io.sharing()?.problem) take(file);
      else if (all() > 0 || io.sharing()?.problem) home();
      else bring();
    },
  };
}
