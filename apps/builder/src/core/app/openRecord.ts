// Opening an app at one record: from Mini's launcher and search (launch.ts), a row of the app's widget, or a link. The shell
// opens the view with the params `{ table, record }`, or sends them to a view that is already open; the page looks the record up
// and hands it to the app's own `mini.onOpen(function (record, table) { ... })`. An app that does not have one, or that answers
// `false`, still shows something sensible: Mini draws the record in a small window of its own, with Edit, from the declaration
// (docs/design/builder-app-surfaces.md "Opening a record"). It is drawn in a shadow root, so the app's page is not touched and
// the app's styles do not reach it.
//
// What arrives is a name and an id from outside the page: the table has to be declared and the record has to be there. All the
// functions below are serialised into the page with `toString()`: none may reference anything outside its own body.
// Pure: no DOM at module level, no Preact.
import { stepPlanOf } from "@mini/types/recordSteps";
import type { DraftHold } from "./drafts";
import { pageLanguage, wordsFor } from "./language";
import { QUICK_CSS, type QuickAsk } from "./quickActs";
import type { AppRecord, RecordDueHere, RecordLinksHere, recordTools, TableField, TableSpec } from "./records";
import { type Question, recordRemoval } from "./removeRecord";
import { readOfferedSharedData } from "./sharedData";
import { stepsView } from "./steps";
import { type Beside, bootBeside } from "./wideRoom";
import { type WindowWords, windowWords } from "./windowWords";

/** `mini.onOpen` as a call or a test, never `somemini.onOpen`. */
export const OPEN_RECORD_USE = /(?<![\w$.])mini\s*\.\s*onOpen(?![\w$])/;

/** The builder's line (prompt.ts, beside the other lines about records). */
export const OPEN_RECORD_BUILD_TEXT =
  "- mini.onOpen((record, table) => { ... }): opened from Mini's search or a widget. Show it as a press on it does; return false without a page for it.";

/** What Mini opened: names from outside the page, not checked yet. */
export interface OpenedAt {
  table: string;
  record: string;
}

interface OpenBootConfig {
  tables: TableSpec[];
  /** The names as the app wrote them: `TableSpec.name` is in lower case. */
  names: Record<string, string>;
  /** What another app calls each table: the id of its set (sharedData.ts), when that is not the table's name. */
  sets: Record<string, string>;
  /** The app's script uses `mini.onOpen`, so its answer is waited for. */
  own: boolean;
  /** How long a record that was only just added may take to reach the page (ms). */
  waitMs: number;
}

/** The names of the declared tables as they are written, by the name in lower case. */
function namesOf(html: string): Record<string, string> {
  const block = /<script\b[^>]*\sdata-mini-tables(?=[\s=>])[^>]*>([\s\S]*?)<\/script\s*>/i.exec(html)?.[1];
  try {
    return Object.fromEntries(Object.keys(JSON.parse(block ?? "{}") as object).map((k) => [k.toLowerCase(), k]));
  } catch {
    return {};
  }
}

/**
 * The source the page runs before the app's script when it declares tables, or "". records.ts `recordBootSource` puts it where
 * `tools` is in reach.
 */
export function openRecordBootSource(tables: readonly TableSpec[], html: string): string {
  if (tables.length === 0) return "";
  const config: OpenBootConfig = { tables: [...tables], names: namesOf(html), sets: Object.fromEntries(readOfferedSharedData(html, tables).sets.flatMap((s) => (s.from.kind === "table" && s.from.table !== s.id ? [[s.id, s.from.table] as const] : []))), own: OPEN_RECORD_USE.test(html), waitMs: 2500 };
  const json = (of: unknown) => JSON.stringify(of).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  // The window stands over the app's page, so it speaks the app's language and writes a day the way that page does (language.ts).
  return `((own)=>(${bootOpenRecord.toString()})(window,${json(config)},(${recordWords.toString()})(tools,own,(window.miniHome||{}).dates),(${recordSheet.toString()}),own,${tables.some((t) => stepPlanOf(t.fields, t.steps)) ? `(${stepsView.toString()})` : "null"},(${bootBeside.toString()})(window),${json(QUICK_CSS)},(${recordRemoval.toString()})))(${json(windowWords(wordsFor(pageLanguage(html))))});`;
}

/** How a value of a record is said to a person. Shared by the launcher's rows (launch.ts) and the window in the page. */
export function recordWords(tools: ReturnType<typeof recordTools>, own: WindowWords | null = null, here = "") {
  const MONTHS = "January February March April May June July August September October November December".split(" ");
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  const day = (v: string, short = false) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?/.exec(v);
    // In the page, `here` is its way of writing a day: the app's language and the person's country.
    if (m && here) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), ...((m[4]?.split(":").map(Number) ?? []) as [number, number])).toLocaleString(here, { day: "numeric", month: "long", ...(short ? {} : { year: "numeric" }), ...(m[4] ? { hour: "numeric", minute: "2-digit" } : {}) });
    return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1] ?? ""}${short ? "" : ` ${m[1]}`}${m[4] ? ` at ${m[4]}` : ""}` : v;
  };
  return {
    cap,
    /** `short`: without its year. */
    day,
    /** What a table says when it cannot keep something, in the app's language. */
    told: (m: string): string => {
      for (const [p, w] of own?.errors ?? []) {
        const x = new RegExp(p).exec(m);
        if (x) return cap(w.replace(/\$(\d)/g, (_, n) => x[Number(n)] ?? ""));
      }
      return m;
    },
    /** A time as it stood on the clock of whoever wrote it ("2026-03-31T10:00+05:30"), with its day where that is another one than `shown`. */
    wrote: (at: string, shown: string): string => {
      const text = day(at.slice(0, 16));
      if (at.slice(0, 10) !== shown.slice(0, 10)) return text;
      return here ? new Date(at.slice(0, 16)).toLocaleString(here, { hour: "numeric", minute: "2-digit" }) : at.slice(11, 16);
    },
    an: (word: string) => (/^[aeiou]/i.test(word) ? `an ${word}` : `a ${word}`),
    label: (f: TableField) => cap(tools.say(f)),
    /** What a record is called: its number before its name, where it has one. */
    title: tools.called,
    plain: tools.plain,
    /** A text of the window in the app's language, with what goes into it. */
    say: (en: string, ...of: unknown[]): string => (own?.words[en] ?? en).replace(/\{(\d)\}/g, (_, n) => String(of[Number(n)] ?? "")),
    /** A field's name inside a sentence: a small letter where English has one, as it is elsewhere. */
    named: (f: TableField): string => (own ? cap(tools.say(f)) : tools.say(f).toLowerCase()),
    /** Why an answer is missing: `tools` has the words of the app's language. */
    unworked: tools.unworked,
    /** What the numbers of these records come to, in words: "Hours: 12.5". The one that is worked out before the others, two at most. */
    totals: (t: TableSpec, list: AppRecord[]): string[] =>
      [...t.fields].filter((f) => tools.adding(t, f) === "sum").sort((a, b) => Number(!!b.works) - Number(!!a.works)).flatMap((f) => {
        const got = tools.total(f.name, list), each = tools.apart(t, f, list, undefined, own ? here || undefined : undefined);
        return got.count > 0 ? [`${cap(tools.say(f))}: ${own && each.length > 0 ? each.join(", ") : own ? got.sum?.toLocaleString(here || undefined, { maximumFractionDigits: 10 }) ?? tools.noTotal(f, got) : tools.totalWords(f, got, each)}`] : [];
      }).slice(0, 2),
    /** One field: "" when it holds nothing. `linked` gives the name of a record of another table. */
    said: (f: TableField, r: Record<string, unknown>, linked: (table: string, id: string) => string): string => {
      const v = r[f.name];
      if (v === null || v === undefined || v === "") return "";
      if (f.type === "yesno") return own?.words[v === true ? "Yes" : "No"] ?? (v === true ? "Yes" : "No");
      if (f.type === "link") return linked(String(f.table), String(v));
      if (f.repeat) return own?.words[String(v)] ?? String(v);
      if (f.type === "date" || f.type === "datetime") return day(String(v));
      if (Array.isArray(v)) return v.map((x) => (x && typeof x === "object" ? String((x as { name?: unknown }).name ?? "") : String(x))).join(", ");
      if (typeof v === "object") return String((v as { name?: unknown }).name ?? "");
      return String(v);
    },
  };
}

/** What a record holds of its file (files.ts). */
interface Kept {
  id: string;
  name: string;
  type: string;
}
interface TableApi {
  all(): AppRecord[];
  get(id: string): AppRecord | null;
  update(id: string, patch: Record<string, unknown>, opened?: AppRecord): AppRecord;
  check?(values: Record<string, unknown>, id: string): Record<string, string>;
  older?(id: string): Record<string, { message: string; was: string }>;
  onChange(fn: () => void): () => void;
  /** Finished work out of the way (archived.ts). `archivedAt` says when and by whom, or null. */
  archive?(id: string): AppRecord;
  unarchive?(id: string): AppRecord;
  archived?(): AppRecord[];
  archivedAt?(id: string): { at: number; by: string } | null;
  why?(id: string): { text: string; undo(): unknown } | null;
}
type Api = { table(name: string): TableApi; quick?(table: string, record: AppRecord, o: QuickAsk): HTMLElement; beside?: Beside; written?(table: string, id?: string): Record<string, string> | null; long?: ((what: unknown, words?: string[]) => HTMLElement) & { css: string; words: readonly string[] }; front?(): (() => void) | null; draft?(table: string, id: string): DraftHold | null; fileUrl?(kept: unknown): Promise<string>; viewFile?(kept: unknown, all?: unknown): boolean; keepFile?(file: unknown): Promise<unknown>; records?(kind: string): { pick?(now: unknown): Promise<{ ref: string; name: string } | null | undefined>; show?(value: unknown): unknown }; comments?(table: string, id: string): { count: number; open(): void; hand?(): void; history?(): void } | null; links?(table: string, id: string): RecordLinksHere | null; reminder?(table: string, id: string): RecordDueHere | null; can?(what: string, table?: string, record?: string): boolean; viewing?(table?: string | null, id?: string | null, sheet?: boolean): void; missing?(table: string, id: string): boolean };
type Plug = (host: { onOpen?(fn: (at: OpenedAt) => void): void } | null, local: unknown, fail: (err: unknown) => void, mini: () => Api) => Record<string, unknown>;

/** Adds `mini.onOpen` and answers what Mini opens, through the runtime's `__mb.plug`. In the preview nothing is ever opened. */
function bootOpenRecord(win: Window & { __mb?: unknown }, cfg: OpenBootConfig, words: ReturnType<typeof recordWords>, makeSheet: typeof recordSheet, own: WindowWords | null, makeSteps: typeof stepsView | null, beside: Beside, quickCss: string, removal: typeof recordRemoval) {
  const mb = win.__mb as { plug?: (plug: Plug) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  mb.plug((host, _local, fail, mini) => {
    let handler: ((record: AppRecord, table: string) => unknown) | null = null;
    let sheet: ReturnType<typeof recordSheet> | null = null;
    let turn = 0;
    const steps = makeSteps?.(win.document, cfg.tables, words, mini) ?? null;
    if (steps) queueMicrotask(steps.start);
    const wait = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
    const open = async (at: OpenedAt) => {
      const mine = ++turn;
      const asked = String(at.table);
      const t = cfg.tables.find((o) => o.name === (Object.hasOwn(cfg.sets, asked) ? cfg.sets[asked] : asked.toLowerCase()));
      if (!t || typeof at.record !== "string" || !at.record || at.record.length > 200) return;
      // The app's script runs first: its `mini.onOpen` may only be there after it has started.
      await wait(0);
      const until = Date.now() + cfg.waitMs;
      let record = mini().table(t.name).get(at.record);
      while (!record && Date.now() < until && mine === turn) {
        await wait(120);
        record = mini().table(t.name).get(at.record);
      }
      while (cfg.own && !handler && Date.now() < until) await wait(50);
      // Opened again meanwhile: only the last press counts.
      if (mine !== turn) return;
      // One that is out of the way opens in Mini's window, which says so and brings it back.
      if (record && handler && !mini().table(t.name).archivedAt?.(record.id)) {
        const back = mini().front?.();
        try {
          if ((await handler(record, cfg.names[t.name] ?? t.name)) !== false) return sheet?.close();
        } catch (err) {
          fail(err);
        }
        back?.();
      }
      // Nobody deleted it: it is in the records a teammate shares, and this person uses their own. Mini's line above the app offers those.
      if (!record && mini().missing?.(t.name, at.record)) return sheet?.close();
      if (record) shown().show(t, record.id);
      else shown().gone(t);
    };
    const shown = () => (sheet ??= makeSheet(win.document, cfg.tables, words, mini, own, quickCss, steps));
    host?.onOpen?.((at) => void open(at));
    return {
      onOpen: (fn: unknown) => {
        if (typeof fn === "function") handler = fn as typeof handler;
      },
      // For `update` (records.ts), when only the steps of a record are in the way of finishing it.
      ...(steps ? { stepsFirst: steps.first } : {}),
      // Stands a dialog that shows one record beside the page (wideRoom.ts): the sheet below and the block `editor`.
      beside,
      // For Mini's own list of what is this person's (yours.ts): opens one as Mini's search does.
      showRecord: (table: unknown, record: unknown) => void open({ table: String(table), record: String(record) }),
      // Beside Remove in the form of the ready-made apps: puts this record out of the way, or brings it back. It is drawn here, since their
      // pages are near the usual size. Where a form has no Remove it is not there either. `toast` is the page's own: what happened, and how to take it back.
      archiver: (remove: HTMLElement, table: string, id: string | undefined, toast: (said: string, undo: () => void) => void) => {
        const t = cfg.tables.find((o) => o.name === (cfg.sets[table] ?? table.toLowerCase())), at = t && mini().table(t.name);
        if (!t || !at?.archive) return;
        let button = remove.nextElementSibling as HTMLElement | null;
        if (!button?.dataset.archiver) {
          button = win.document.createElement("button");
          button.className = "button quiet";
          button.setAttribute("type", "button");
          button.dataset.archiver = "1";
          remove.after(button);
        }
        const it = button;
        it.hidden = true;
        // The page may hide its Remove a line later.
        queueMicrotask(() => { it.hidden = !id || remove.hidden; });
        if (!id) return;
        const back = () => void at.unarchive?.(id), old = at.archivedAt?.(id);
        it.textContent = words.say(old ? "Bring back" : "Archive");
        it.onclick = () => {
          it.closest("dialog")?.close();
          // Someone may have removed it while the form was open.
          if (!at.get(id)) return;
          try {
            if (old) return back();
            toast(`${words.say("Archived")}: ${words.title(t, at.archive?.(id) as AppRecord)}`, back);
          } catch (err) {
            fail(err);
          }
        };
      },
      // For the `editor` block and Mini's ready-made apps: removes a record, and says first what hangs on it (removeRecord.ts).
      removeRecord: removal(cfg.tables, words, mini, shown),
    };
  });
}

/** One record in a window Mini draws over the app: its fields in words, what it belongs to, what belongs to it, and Edit. */
function recordSheet(doc: Document, tables: TableSpec[], words: ReturnType<typeof recordWords>, mini: () => Api, own: WindowWords | null, quickCss = "", steps: ReturnType<typeof stepsView> | null = null) {
  const { say } = words;
  const CSS = [
    ":host{all:initial}",
    "dialog{box-sizing:border-box;width:min(27rem,calc(100vw - 2rem));max-height:calc(100vh - 4rem);padding:0;border:1px solid var(--border,var(--hair));border-radius:var(--r-2xl,14px);background:var(--card,var(--pop,Canvas));color:var(--text,var(--ink,CanvasText));box-shadow:var(--pop-shadow,none);font:400 var(--fs-body,calc(13px*var(--text-scale,1)))/1.5 var(--font,system-ui,sans-serif);overflow:hidden}",
    "dialog[open]{display:flex;flex-direction:column}",
    "dialog[open]:not(:modal){position:fixed;inset:0 0 var(--mini-dock,0px);margin:auto;max-height:calc(100vh - var(--mini-dock,0px) - 2rem);z-index:39}", // style-ok: under the bar of the meeting, over the app
    "dialog::backdrop{background:var(--scrim-modal,transparent)}",
    "footer{flex-wrap:wrap}",
    "footer:empty{display:none}",
    "header,footer{display:flex;align-items:center;gap:var(--sp-2,8px);padding:var(--sp-3,12px) var(--sp-4,16px)}",
    "header{align-items:flex-start;padding-top:var(--sp-4,16px)}",
    "header>div{flex:1;min-width:0}",
    "footer{justify-content:flex-end;border-top:1px solid var(--border,var(--hair))}",
    ".kind,dt,label,.more{color:var(--muted)}",
    ".kind,h3,label{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)))}",
    "h2{margin:0;font-size:var(--fs-lg,calc(16px*var(--text-scale,1)));font-weight:600;line-height:1.35;overflow-wrap:anywhere;outline:none}",
    "h3{margin:0;font-weight:500;color:var(--muted)}",
    ".body{flex:0 1 auto;min-height:0;overflow:auto;display:grid;gap:var(--sp-4,16px);padding:var(--sp-1,4px) var(--sp-4,16px) var(--sp-4,16px)}",
    "dl{display:grid;grid-template-columns:minmax(5rem,auto) minmax(0,1fr);gap:var(--sp-2,8px) var(--sp-4,16px);margin:0}",
    "dd{margin:0;overflow-wrap:anywhere}",
    "p{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}",
    "section{display:grid;gap:var(--sp-1,4px)}",
    ".why{display:flex;flex-wrap:wrap;align-items:baseline;gap:var(--sp-1,4px) var(--sp-3,12px);color:var(--muted);font-size:var(--fs-sm,calc(12px*var(--text-scale,1)))}",
    ".why p{flex:1 1 12rem}",
    "button{font:inherit;font-weight:500;color:inherit;cursor:pointer;min-height:2.25rem;padding:0 var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:transparent}",
    "button:hover{border-color:var(--muted)}",
    "button.main{border-color:transparent;background:var(--accent);color:var(--on-accent,Canvas)}",
    "button.stop{border-color:var(--danger,currentColor);color:var(--danger,currentColor)}",
    "h3.tied{color:inherit;font-size:inherit}",
    "button.icon{flex:none;display:grid;place-items:center;width:2.25rem;padding:0;border-color:transparent;color:var(--muted)}",
    "button.link{min-height:0;padding:0;border:0;color:var(--accent);text-align:start;overflow-wrap:anywhere}",
    "button.link:hover{text-decoration:underline}",
    "button.file{display:flex;align-items:center;gap:var(--sp-2,8px)}",
    "button.file img{flex:none;width:3rem;height:3rem;object-fit:cover;border:1px solid var(--border,var(--hair));border-radius:var(--r-md,8px)}",
    "dd.files{display:grid;gap:var(--sp-2,8px)}",
    ".held{display:grid;gap:var(--sp-1,4px)}.held:empty{display:none}",
    ".pick{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2,8px)}",
    ".pick>span{flex:1;min-width:8rem;overflow-wrap:anywhere}",
    "[hidden]{display:none!important}",
    "button.from{width:100%;font-weight:400;text-align:start;background:var(--page,transparent);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
    ":is(button,input,select,textarea):focus-visible{outline:2px solid var(--accent,Highlight);outline-offset:2px}",
    ".box{display:grid;gap:var(--sp-1,4px)}",
    ".box.tick{display:flex;align-items:center;gap:var(--sp-2,8px)}",
    ".box.tick label{color:inherit;font-size:inherit}",
    ".box:not(.tick) :is(input,select,textarea){box-sizing:border-box;width:100%;min-height:2.25rem;padding:var(--sp-1,4px) var(--sp-3,12px);border:1px solid var(--border,var(--hair));border-radius:var(--r-lg,10px);background:var(--page,transparent);color:inherit;font:inherit}",
    ".box:not(.tick) select{appearance:none;padding-inline-end:var(--sp-8,32px);background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-size:.3rem .3rem;background-position:calc(100% - 1.05rem) 50%,calc(100% - .75rem) 50%;background-repeat:no-repeat}",
    ".box:not(.tick) select:dir(rtl){background-position:.75rem 50%,1.05rem 50%}",
    "textarea{min-height:6rem;resize:vertical}",
    ".error{color:var(--danger)}",
    ".box>.error{font-size:var(--fs-sm,calc(12px*var(--text-scale,1)))}",
    ".box.tick{flex-wrap:wrap}",
    ".box.tick>.error{flex-basis:100%}",
    '.box:not(.tick) [aria-invalid="true"]{border-color:var(--danger)}',
    ".draft{display:flex;align-items:center;justify-content:space-between;gap:var(--sp-1,4px) var(--sp-3,12px);padding:var(--sp-1,4px) var(--sp-1,4px) var(--sp-1,4px) var(--sp-3,12px);border-radius:var(--r-lg,10px);background:var(--accent-soft,transparent);text-wrap:balance}",
    ".draft button{flex:none;border-color:transparent;background:none}",
    "@media (pointer:coarse){button:not(.link){min-height:2.75rem}}",
    ".acts{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2,8px)}",
    ".acts [role=status]{overflow-wrap:anywhere}",
    steps?.css ?? "",
  ].join("\n") + quickCss;
  const ICONS: Record<string, string> = { close: "M6 6l12 12M18 6L6 18", back: "M15 5l-7 7 7 7" };
  const holder = doc.createElement("mini-record");
  const root = holder.attachShadow({ mode: "closed" });
  const style = doc.createElement("style");
  style.textContent = CSS + (mini().long?.css ?? "");
  const dialog = doc.createElement("dialog");
  dialog.setAttribute("aria-labelledby", "title");
  root.append(style, dialog);

  const el = (tag: string, text = "", cls = ""): HTMLElement => {
    const e = doc.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const button = (text: string, press: () => void, cls = ""): HTMLElement => {
    const b = el("button", text, cls);
    b.setAttribute("type", "button");
    b.addEventListener("click", press);
    return b;
  };
  const iconButton = (icon: string, name: string, press: () => void): HTMLElement => {
    const b = button("", press, "icon");
    b.setAttribute("aria-label", name);
    b.title = name;
    const NS = "http://www.w3.org/2000/svg";
    const svg = doc.createElementNS(NS, "svg");
    const path = doc.createElementNS(NS, "path");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: "16", height: "16", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    path.setAttribute("d", ICONS[icon] ?? "");
    svg.append(path);
    b.append(svg);
    return b;
  };

  /** The way here: a press on a linked record goes one further, Back one less. */
  let trail: Array<{ t: TableSpec; id: string } | { ask: () => Question | null }> = [];
  let editing = false;
  /** What one press did to the record that is shown (quickActs.ts), with its Undo: a message below would be behind this window. */
  let did: { id: string; text: string; undo: (() => void) | null } | null = null;
  /** It was opened during a meeting or stands beside the page, so it is no modal window. */
  let beside = false;
  /** Something is asked before it is done. It can stand over a form of the app, so it is a modal window in a meeting too. */
  const asking = () => trail.some((at) => "ask" in at);
  const meeting = () => !asking() && doc.documentElement.getAttribute("data-mini-meeting") === "in";
  let stop: Array<() => void> = [];
  const nameOf = (table: string, id: string): string => {
    const t = tables.find((o) => o.name === table);
    const r = t ? mini().table(t.name).get(id) : null;
    return t && r ? words.title(t, r) || say("{0} without a name", words.cap(t.one)) : "";
  };
  const close = () => {
    for (const s of stop) s();
    stop = [];
    trail = [];
    did = null;
    editing = false;
    if (dialog.open) dialog.close();
    holder.remove();
    mini().viewing?.(null, null, true);
  };
  const head = (kind: string, title: string): HTMLElement => {
    const h = el("header");
    if (trail.length > 1) h.append(iconButton("back", say("Back"), () => { trail.pop(); draw(); }));
    const texts = el("div");
    if (kind) texts.append(el("span", kind, "kind"));
    const name = el("h2", title);
    name.id = "title";
    name.tabIndex = -1;
    texts.append(name);
    h.append(texts, iconButton("close", say("Close"), close));
    return h;
  };
  const put = (...parts: HTMLElement[]) => {
    dialog.replaceChildren(...parts);
    if (!holder.isConnected) doc.body.append(holder);
    // In a meeting the bar at the foot of the page leads on from here, so this window leaves it in reach and the keyboard where it is.
    // In a wide window it stands beside the page, so the list it was opened from can be used (wideRoom.ts).
    if (!dialog.open) {
      const still = meeting(), at = trail[trail.length - 1];
      // A question stands over the page: beside it, it would take the place of the form that asks it.
      beside = !asking() && (mini().beside?.(dialog as HTMLDialogElement, at && "id" in at ? at.id : undefined, still) || still);
      if (!beside) dialog.showModal();
      else if (still) dialog.open = true;
    }
    holder.toggleAttribute("data-editing", editing);
  };
  const go = (t: TableSpec, id: string) => {
    trail.push({ t, id });
    draw();
  };

  /** A file's name, with the picture small beside it: a press opens it. */
  const fileLine = (kept: Kept, all: unknown[]): HTMLElement => {
    if (!mini().viewFile) return el("span", kept.name);
    const b = button("", () => mini().viewFile?.(kept, all), "link file");
    b.setAttribute("aria-label", say("Open {0}", kept.name));
    b.append(el("span", kept.name));
    if (/^image\//.test(kept.type))
      mini().fileUrl?.(kept).then((src) => {
        const img = doc.createElement("img");
        img.alt = "";
        img.src = src;
        b.prepend(img);
      }, () => undefined);
    return b;
  };

  type Other = { ref?: string; name?: string } | null;
  /** The records of other apps that a field looks for (sharedRecordLinks.ts), when this page can look for them. */
  const others = (f: TableField) => (f.type === "record" ? mini().records?.(String(f.kind)) : undefined);

  /** Out of the way or back, in one press. The window stays, with the way to undo it in it. */
  const shelve = (act: () => unknown, by: HTMLElement) => {
    try {
      act();
      draw();
    } catch (err) {
      const why = el("p", err instanceof Error && err.message && !own ? err.message : say("That could not be saved. Try again."), "error");
      why.setAttribute("role", "alert");
      by.after(why);
    }
  };

  const view = (t: TableSpec, r: AppRecord) => {
    const body = el("div", "", "body");
    const may = mini().can?.("edit", t.name, r.id) ?? true;
    const table = mini().table(t.name);
    const old = table.archivedAt?.(r.id);
    if (old) {
      const at = new Date(old.at);
      const on = words.day(`${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`);
      const s = el("div", "", "draft");
      s.append(el("span", old.by ? say("Archived by {0} on {1}", old.by, on) : say("Archived on {0}", on)));
      if (may) s.append(button(say("Bring back"), () => shelve(() => table.unarchive?.(r.id), s)));
      body.append(s);
    }
    const list = el("dl");
    const long: HTMLElement[] = [], wrote = mini().written?.(t.name, r.id);
    for (const f of t.fields) {
      if (f.name === t.title) continue;
      const v = words.said(f, r, nameOf);
      // An answer that cannot be worked out says what is in the way, where any other empty field just stays out.
      const why = !v && f.works ? words.unworked(t, r, f.name) : "";
      if (why) list.append(el("dt", words.label(f)), el("dd", why, "more"));
      if (!v) continue;
      if (f.type === "long") {
        const s = el("section");
        s.append(el("h3", words.label(f)), mini().long?.(v) ?? el("p", v));
        long.push(s);
        continue;
      }
      const dd = el("dd");
      if (f.type === "link") dd.append(button(v, () => go(tables.find((o) => o.name === f.table) as TableSpec, String(r[f.name])), "link"));
      else if (f.type === "file") {
        const all = t.fields.filter((o) => o.type === "file").flatMap((o) => r[o.name]);
        for (const k of [r[f.name]].flat() as Kept[]) dd.append(fileLine(k, all));
        if (f.many) dd.className = "files";
      }
      else if ((r[f.name] as Other)?.ref && others(f)?.show) dd.append(button(v, () => void others(f)?.show?.(r[f.name] as Other), "link"));
      else dd.textContent = v;
      // A teammate wrote it in another time zone: it is on this person's clock, and says what that one showed.
      const there = f.type === "datetime" && wrote?.[f.name];
      if (there) dd.append(el("div", say("{0} where it was written", words.wrote(there, String(r[f.name]))), "more"));
      list.append(el("dt", words.label(f)), dd);
    }
    if (list.childElementCount) body.append(list);
    body.append(...long);
    // What it did by itself, and the way back.
    const why = mini().table(t.name).why?.(r.id);
    if (why) {
      const s = el("div", "", "why");
      const wrong = (err: unknown) => { s.replaceChildren(el("p", err instanceof Error ? err.message : "That could not be put back.")); };
      s.append(el("p", why.text));
      if (mini().can?.("edit", t.name, r.id) ?? true) s.append(button("Undo", () => { try { why.undo(); draw(); } catch (err) { wrong(err); } }, "link"));
      body.append(s);
    }
    const first = steps?.box(t.name, r.id, draw);
    if (first) body.append(first);
    // What belongs to it: the visits of a customer.
    for (const o of tables) {
      const by = o.fields.filter((f) => f.type === "link" && f.table === t.name);
      const of = mini().table(o.name);
      const mine = (list: AppRecord[]) => list.filter((x) => by.some((f) => x[f.name] === r.id)).sort((a, b) => b.updatedAt - a.updatedAt);
      // The archived ones last: what was done for this customer is still theirs.
      const held = by.length ? [...mine(of.all()), ...mine(of.archived?.() ?? [])] : [];
      if (held.length === 0) continue;
      const s = el("section");
      s.append(el("h3", words.cap(o.many)));
      for (const x of held.slice(0, 5)) s.append(button(`${nameOf(o.name, x.id)}${of.archivedAt?.(x.id) ? ` (${say("Archived")})` : ""}`, () => go(o, x.id), "link"));
      if (held.length > 5) s.append(el("span", say("and {0} more", held.length - 5), "more"));
      const sums = held.length > 1 ? words.totals(o, held) : [];
      if (sums.length) s.append(el("span", sums.join(" · "), "more"));
      body.append(s);
    }
    const where = mini().links?.(t.name, r.id), due = mini().reminder?.(t.name, r.id);
    if (where?.task || where?.approval || due?.line) {
      const s = el("section");
      s.append(el("h3", say("With your team")));
      const task = where?.task, a = where?.approval;
      if (due?.line) s.append(el("span", due.line, "more"));
      if (task) s.append(el("span", task.who ? say("On the Board: {0}, with {1}", task.column, task.who) : say("On the Board: {0}", task.column), "more"));
      const by = a?.by || say("Someone");
      // Everybody who was asked and what they said: in Mini's words, and in the app's language where that is another. An older Mini knows only the last word.
      const each = !own ? a?.lines : a?.people && [
        ...(a.state === "asked" ? [`${say("Waiting for approval")}${a.note ? `: ${a.note}` : ""}`] : []),
        ...a.people.filter((p) => p.said || a.state === "asked").map((p) => `${p.said ? (p.said === "approved" ? say("{0} approved it", p.name) : say("{0} asked for changes", p.name)) : say("{0} has not answered yet", p.name)}${p.note ? `: ${p.note}` : ""}`),
        ...(a.changed ? [say("It was changed since it was approved.")] : []),
      ];
      if (each?.length) for (const line of each) s.append(el("span", line, "more"));
      else if (a) s.append(el("span", a.state === "asked" ? (a.to?.length ? say("Waiting for approval from {0}", a.to.join(", ")) : say("Waiting for approval")) : `${a.state === "approved" ? say("{0} approved it", by) : say("{0} asked for changes", by)}${a.note ? `: ${a.note}` : ""}`, "more"));
      body.append(s);
    }
    if (did && did.id !== r.id) did = null;
    // The next step is for work that goes on: an archived one is brought back first.
    const acts = table.archivedAt?.(r.id) ? null : mini().quick?.(t.name, r, { most: 3, words: true, said: (text, undo) => { did = { id: r.id, text, undo }; if (trail.length) draw(); } });
    if (acts && (!acts.hidden || did)) {
      const line = el("div", "", "acts");
      line.append(acts);
      if (did) {
        const { text, undo } = did, words = el("span", text);
        words.setAttribute("role", "status");
        line.append(words);
        if (undo) line.append(button("Undo", () => { did = null; undo(); draw(); }, "link"));
      }
      body.prepend(line);
    }
    if (!body.childElementCount) body.append(el("p", say("Nothing else is filled in yet."), "more"));
    const foot = el("footer");
    // Shared records have comments. Mini shows them in its own line in the page, so this window makes way.
    const said = mini().comments?.(t.name, r.id);
    if (said) foot.append(button(said.count === 1 ? say("1 comment") : said.count ? say("{0} comments", said.count) : say("Comment"), () => { close(); said.open(); }));
    if (said?.hand) foot.append(button(say("Hand to a teammate…"), () => said.hand?.()));
    // What Mini's own apps have on it (madeLinks.ts). Asking for approval is in its comments: this row stays short.
    if (where?.answer) foot.append(button(say("Answer…"), () => { close(); where.answer?.(); }));
    if (where?.board) foot.append(button(where.task ? say("Open its task") : say("Add to the Board"), () => where.board?.()));
    if (due?.remind) foot.append(button(say("Reminders…"), () => due.remind?.()));
    if (said?.history) foot.append(button(say("History"), () => said.history?.()));
    if (may && table.archive && !old) foot.append(button(say("Archive"), () => shelve(() => table.archive?.(r.id), body)));
    if (may) foot.append(button(say("Edit"), () => { editing = true; draw(); }, "main"));
    put(head(words.cap(t.one), words.title(t, r) || say("{0} without a name", words.cap(t.one))), body, foot);
  };

  const edit = (t: TableSpec, r: AppRecord) => {
    const form = doc.createElement("form");
    form.style.cssText = "display:contents";
    const body = el("div", "", "body");
    type Given = { f: TableField; box: HTMLElement; on: HTMLElement; err: HTMLElement; old?: HTMLElement; was: unknown; now: () => unknown; set: (v: unknown) => void };
    const given = new Map<string, Given>();
    const table = mini().table(t.name);
    /** What is from before a rule of today: said beside the field, in the way of nothing. */
    const older = table.older?.(r.id) ?? {};
    /** What was typed here before and not saved (drafts.ts). */
    const draft = mini().draft?.(t.name, r.id) ?? null;
    const changed = () => Array.from(given.values()).filter((g) => g.now() !== g.was && !(g.f.many && JSON.stringify(g.now()) === JSON.stringify(g.was)));
    const keep = () => {
      const of = changed();
      if (of.length) draft?.keep(Object.fromEntries(of.map((g) => [g.f.name, g.now()])), Object.fromEntries(of.map((g) => [g.f.name, g.was])));
      else draft?.drop();
    };
    const { told } = words;
    /** Half a day typed reads as none at all. */
    const half = (g: Given) => (g.f.type === "date" || g.f.type === "datetime") && (g.on as HTMLInputElement).validity?.badInput === true;
    const problems = (): Record<string, string> => ({
      ...Object.fromEntries(Object.entries(table.check?.(Object.fromEntries(changed().map((g) => [g.f.name, g.now()])), r.id) ?? {}).map(([k, m]) => [k, told(m)])),
      ...Object.fromEntries(Array.from(given.values()).filter(half).map((g) => [g.f.name, say("Finish the {0}, or clear it.", words.named(g.f))])),
    });
    const mark = (g: Given, why = "") => {
      if (g.err.textContent !== why) g.err.textContent = why;
      g.err.hidden = !why;
      if (why) g.on.setAttribute("aria-invalid", "true");
      else g.on.removeAttribute("aria-invalid");
      hint(g);
    };
    const hint = (g: Given) => { if (g.old) g.old.hidden = g.now() !== g.was || !g.err.hidden; };
    /** Beside the field, as it is left; one that is said goes as soon as it is right. */
    const look = () => {
      const no = problems();
      for (const g of given.values()) mark(g, g.now() !== g.was || half(g) ? no[g.f.name] : "");
    };
    const take = (f: TableField, box: HTMLElement, on: HTMLElement, was: unknown, now: () => unknown, set: (v: unknown) => void) => {
      const err = el("span", "", "error");
      err.id = `${on.id}-e`;
      err.hidden = true;
      err.setAttribute("aria-live", "polite");
      on.setAttribute("aria-describedby", err.id);
      box.append(err);
      const g: Given = { f, box, on, err, was, now, set };
      const old = older[f.name];
      if (old) {
        g.old = el("span", `${told(old.message)}${old.was ? ` ${say("It was “{0}” before.", old.was)}` : ""}`, "more");
        g.old.id = `${on.id}-o`;
        on.setAttribute("aria-describedby", `${err.id} ${g.old.id}`);
        box.append(g.old);
      }
      given.set(f.name, g);
      const typed = () => {
        hint(g);
        keep();
        if (g.err.textContent) look();
      };
      on.addEventListener("input", typed);
      on.addEventListener("change", typed);
      // A press on Save or Cancel is on its way when the field is left by it: a line that came in now would move the button.
      on.addEventListener("focusout", () => {
        if (!pressing) look();
        else form.addEventListener("pointerup", () => setTimeout(() => { if (form.isConnected) look(); }, 60), { once: true });
      });
    };
    let pressing = false;
    form.addEventListener("pointerdown", () => { pressing = true; }, true);
    for (const type of ["pointerup", "pointercancel"]) form.addEventListener(type, () => { pressing = false; }, true);
    let adding = 0;
    const error = el("p", "", "error");
    error.setAttribute("role", "alert");
    const wrong = (err: unknown) => {
      error.textContent = err instanceof Error && err.message ? told(err.message) : say("That could not be saved. Try again.");
      if (!error.isConnected) body.append(error);
      error.scrollIntoView?.({ block: "nearest" });
    };
    t.fields.forEach((f, i) => {
      if (f.works || (f.type === "file" && !mini().keepFile)) return;
      const v = r[f.name];
      const box = el("div", "", f.type === "yesno" ? "box tick" : "box");
      const name = el("label", words.label(f));
      name.setAttribute("for", `f${i}`);
      if (f.type === "file") {
        // One file is kept by itself, several as a list: `now` hands back what was there until something was changed.
        let kept = ([] as Kept[]).concat((v as Kept | Kept[] | null) ?? []);
        let now = v ?? null;
        const most = f.many ? 12 : 1; // records.ts RECORD_LIMITS.files
        const set = (next: Kept[]) => { kept = next; now = f.many ? next : (next[0] ?? null); };
        const pick = doc.createElement("input");
        pick.type = "file";
        pick.id = `f${i}`;
        pick.hidden = true;
        pick.multiple = f.many === true;
        const list = el("div", "", "held");
        const line = el("div", "", "pick");
        const said = el("span");
        said.setAttribute("role", "status");
        const choose = button("", () => pick.click());
        const paint = (busy = "") => {
          list.replaceChildren(...kept.map((k) => {
            const row = el("div", "", "pick");
            const off = button(say("Remove"), () => { set(kept.filter((o) => o !== k)); paint(); keep(); choose.focus(); });
            off.setAttribute("aria-label", f.many ? say("Remove the file {0}", k.name) : say("Remove the {0}", words.named(f)));
            row.append(el("span", k.name), off);
            return row;
          }));
          said.textContent = busy;
          said.hidden = !busy;
          choose.hidden = f.many === true && kept.length >= most;
          choose.textContent = say(f.many ? (kept.length ? "Add more" : "Choose files") : kept.length ? "Replace" : "Choose a file");
          choose.setAttribute("aria-label", `${choose.textContent}: ${words.label(f)}`);
        };
        pick.addEventListener("change", async () => {
          const room = f.many ? most - kept.length : 1;
          const all = Array.from(pick.files ?? []);
          const chosen = all.slice(0, room);
          pick.value = "";
          if (!chosen.length) return;
          error.remove();
          adding++;
          for (const [n, one] of chosen.entries()) {
            paint(chosen.length > 1 ? say("Adding file {0} of {1}", n + 1, chosen.length) : say("Adding the file"));
            try {
              const k = (await mini().keepFile?.(one)) as Kept;
              set(f.many ? [...kept, k] : [k]);
            } catch (err) {
              wrong(err);
            }
          }
          adding--;
          paint();
          if (form.isConnected) keep();
          if (all.length > room && !error.isConnected) wrong(new Error(say("The {0} can hold up to {1} files, so not all of them were added.", words.named(f), most)));
        });
        line.append(said, choose, pick);
        box.append(name, list, line);
        paint();
        choose.id = `c${i}`;
        take(f, box, choose, now, () => now, (x) => { kept = ([] as Kept[]).concat((x as Kept | Kept[] | null) ?? []); now = (x as Kept | Kept[] | null) ?? null; paint(); });
        body.append(box);
        return;
      }
      const from = others(f);
      if (from?.pick) {
        let now = v as Other;
        const pick = button("", async () => {
          const got = await from.pick?.(now);
          if (got !== undefined) now = got;
          paint();
          keep();
          pick.focus();
        }, "from");
        const paint = () => { pick.textContent = now?.name || say("Choose {0}", words.an(words.label({ name: String(f.kind).replace(/-/g, "_") } as TableField).toLowerCase())); };
        paint();
        pick.id = `f${i}`;
        name.id = `n${i}`;
        pick.setAttribute("aria-labelledby", `n${i} f${i}`);
        pick.setAttribute("aria-haspopup", "dialog");
        box.append(name, pick);
        take(f, box, pick, v, () => now, (x) => { now = x as Other; paint(); });
        body.append(box);
        return;
      }
      let field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
      if (f.type === "choice" || f.type === "link") {
        const pick = doc.createElement("select");
        const to = tables.find((o) => o.name === f.table);
        const options = f.type === "choice" ? (f.options ?? []).map((o) => [o, f.repeat ? say(o) : o]) : to ? mini().table(to.name).all().map((o) => [o.id, nameOf(to.name, o.id)]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))) : [];
        if (f.type === "link" && (!f.required || !v)) options.unshift(["", say("None")]);
        // A link to a record that is gone stays what it was until something else is picked.
        if (f.type === "link" && v && !options.some((o) => o[0] === v)) options.unshift([String(v), nameOf(String(f.table), String(v)) || say("One that was deleted")]);
        for (const [value, text] of options) {
          const o = doc.createElement("option");
          o.value = String(value);
          o.textContent = String(text);
          pick.append(o);
        }
        field = pick;
      } else if (f.type === "long") field = doc.createElement("textarea");
      else {
        const input = doc.createElement("input");
        input.type = f.type === "yesno" ? "checkbox" : f.type === "number" ? "number" : f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : "text";
        if (f.type === "number") input.step = "any";
        if (f.type === "list") input.placeholder = say("Separate them with commas");
        field = input;
      }
      field.id = `f${i}`;
      if (f.type === "yesno") {
        (field as HTMLInputElement).checked = v === true;
        box.append(field, name);
        take(f, box, field, v === true, () => (field as HTMLInputElement).checked, (x) => { (field as HTMLInputElement).checked = x === true; });
      } else {
        const text = v === null || v === undefined ? "" : Array.isArray(v) ? v.join(", ") : f.type === "record" ? String((v as Other)?.name ?? "") : String(v);
        field.value = text;
        const long = f.type === "long" ? mini().long : null, bar = long?.(field, long.words.map((w) => say(w)));
        if (bar) {
          const top = el("div", "", "mini-write");
          top.append(name, bar);
          box.append(top, field);
        } else box.append(name, field);
        if (f.type === "datetime" && mini().written?.(t.name)) box.append(el("span", say("In your own time"), "more"));
        if (f.type === "url") field.addEventListener("change", () => { if (/^[^\s:/@]+\.[^\s:/@]{2,}(\/\S*)?$/.test(field.value.trim())) field.value = `https://${field.value.trim()}`; });
        take(f, box, field, field.value, () => field.value, (x) => { field.value = String(x ?? ""); });
      }
      body.append(box);
    });
    if (Array.from(given.values()).some((g) => g.old)) body.prepend(el("p", say("Some of this does not fit what is asked for now. It can stay as it is."), "more"));
    const back = () => { editing = false; draw(); };
    const foot = el("footer");
    const save = el("button", say("Save"), "main");
    save.setAttribute("type", "submit");
    foot.append(button(say("Cancel"), () => { draft?.drop(); back(); }), save);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      // Only what was changed here goes in, so a change someone made meanwhile to another field stays.
      const patch = Object.fromEntries(Array.from(given).filter(([, g]) => g.now() !== g.was).map(([k, g]) => [k, g.now()]));
      try {
        if (adding) throw new Error(say("Wait a moment: the file is still being added."));
        const no = problems();
        const bad = Array.from(given.values()).filter((g) => no[g.f.name]);
        for (const g of given.values()) mark(g, no[g.f.name]);
        error.remove();
        if (bad.length) {
          bad[0]?.on.focus();
          bad[0]?.box.scrollIntoView?.({ block: "nearest" });
          return;
        }
        draft?.given(true);
        if (Object.keys(patch).length) table.update(r.id, patch, r);
        back();
      } catch (err) {
        draft?.given(false);
        // Its steps came up over this window: finishing from there saves what was typed here, and until then it is a draft.
        if ((err as { shown?: boolean } | null)?.shown) return back();
        wrong(err);
      }
    });
    if (draft?.kept) {
      const { v, w, at } = draft.kept;
      for (const g of given.values()) {
        if (!Object.hasOwn(v, g.f.name)) continue;
        const now = g.now();
        g.set(v[g.f.name]);
        // The word or the record that was picked is not there any more.
        if ((g.on as HTMLElement).tagName === "SELECT" && g.now() !== v[g.f.name]) g.set(now);
        hint(g);
        const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
        if (Object.hasOwn(w, g.f.name) && !same(w[g.f.name], g.was) && !same(v[g.f.name], g.was)) g.box.append(el("span", words.said(g.f, r, nameOf) ? say("Changed meanwhile to “{0}”. Saving puts yours back.", words.said(g.f, r, nameOf).slice(0, 80)) : say("Changed meanwhile. It is empty there. Saving puts yours back."), "more"));
      }
      if (changed().length) {
        const line = el("div", "", "draft");
        line.setAttribute("role", "status");
        const day = new Date(at);
        const today = new Date().toDateString() === day.toDateString();
        line.append(el("span", say("Your draft from {0} is back. Only you see it.", today ? day.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : day.toLocaleDateString([], { day: "numeric", month: "long" }))), button(say("Start over"), () => { draft.drop(); draw(); }));
        body.prepend(line);
      } else draft.drop();
    }
    form.append(body, foot);
    put(head(words.cap(t.one), say("Edit {0}", words.title(t, r) || t.one)), form);
    body.querySelector<HTMLElement>("input:not([hidden]),select,textarea,button")?.focus();
  };

  const gone = (t: TableSpec) => {
    editing = false;
    const body = el("div", "", "body");
    body.append(el("p", say("It is no longer in this app."), "more"));
    const foot = el("footer");
    foot.append(button(say("Close"), close, "main"));
    put(head("", say("That {0} was deleted", own ? words.cap(t.one) : t.one)), body, foot);
  };

  /** What hangs on a record, before it goes. The names lead to the records, and Back leads here again. */
  const question = (q: Question) => {
    const name = words.title(q.t, q.r) || say("{0} without a name", words.cap(q.t.one));
    const body = el("div", "", "body");
    for (const g of q.groups) {
      const s = el("section");
      s.append(el("h3", `${g.rows.length} ${g.rows.length === 1 ? g.t.one : g.t.many}`, "tied"), el("p", g.says, g.lost ? "error" : "more"));
      for (const x of g.rows.slice(0, 5)) s.append(button(nameOf(g.t.name, x.id), () => go(g.t, x.id), "link"));
      if (g.rows.length > 5) s.append(el("span", say("and {0} more", g.rows.length - 5), "more"));
      body.append(s);
    }
    if (q.lines.length) {
      const s = el("section");
      s.append(...q.lines.map((line) => el("p", line)));
      body.append(s);
    }
    if (!q.held) body.append(el("p", say("You can undo it right after."), "more"));
    const foot = el("footer");
    foot.append(button(say(q.held ? "Close" : "Keep it"), close, q.held ? "main" : ""));
    if (!q.held) foot.append(button(q.all > 1 ? say("Remove all {0}", q.all) : say("Remove"), q.press, "stop"));
    put(head(words.cap(q.t.one), q.held ? say("{0} can’t be removed yet", name) : say("Remove {0}?", name)), body, foot);
  };

  /** Drawn again whenever a record changes. A form being filled in is left alone; what it saves goes over the newest record anyway. */
  const from = (at: (typeof trail)[number]) => {
    close();
    trail = [at];
    stop = tables.map((o) => mini().table(o.name).onChange(() => { if (!editing && trail.length) draw(); }));
    draw();
  };

  function draw() {
    const at = trail[trail.length - 1];
    if (!at) return;
    if ("ask" in at) {
      const q = at.ask();
      // Somebody else removed it meanwhile.
      if (!q) return close();
      question(q);
      return void root.getElementById("title")?.focus();
    }
    const r = mini().table(at.t.name).get(at.id);
    if (!r) return gone(at.t);
    mini().viewing?.(at.t.name, r.id, true);
    if (editing) edit(at.t, r);
    else {
      const on = (root.activeElement as HTMLElement | null)?.dataset?.step;
      if (steps) steps.kept(root, () => view(at.t, r));
      else view(at.t, r);
      if (!meeting() && !on) root.getElementById("title")?.focus();
    }
  }

  // The app's own shortcuts and "press outside to close" are for its page, not for what is typed and pressed in here.
  for (const type of ["keydown", "keyup", "keypress", "input", "change", "submit", "click", "pointerdown", "mousedown", "paste"]) dialog.addEventListener(type, (e) => e.stopPropagation());
  // Beside a meeting it is no modal window, and Escape is then not the browser's to answer.
  dialog.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !beside) return;
    e.preventDefault();
    if (editing) { editing = false; draw(); } else close();
  });
  dialog.addEventListener("cancel", (e) => {
    e.preventDefault();
    if (editing) { editing = false; draw(); } else close();
  });
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog && !editing) close();
  });

  return {
    close,
    gone: (t: TableSpec) => { close(); gone(t); },
    show: (t: TableSpec, id: string) => from({ t, id }),
    ask: (read: () => Question | null) => from({ ask: read }),
  };
}
