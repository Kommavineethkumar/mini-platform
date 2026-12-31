// The two screens of the Records window that look after many records at once (docs/design/builder-app-records-table.md): a table
// to search, sort and tick, and "the same one twice". What they do is worked out in bulk.ts; recordsPanel.ts has the window
// itself, the saving and the Undo, and hands them over as `ui`.
//
// One closed function, serialised with `toString()` into the window's file: nothing outside its own body.
import type { Picked, recordBulk, Sift, SiftField, Twins } from "./bulk";
import type { AppRecord, Move, RecordsIo, SomeRecords, TableField, TableSpec } from "./records";
import type { OutAsk } from "./takeOutPanel";

export const BULK_CSS = [
  "dialog.wide{width:min(1040px,calc(100vw - 32px))}",
  "dialog.wide .body{display:flex;flex-direction:column;gap:var(--sp-3);min-height:0}",
  "dialog.wide .body>*{flex:none}",
  "input[type=search],input.v{min-height:36px;padding:0 var(--sp-3);border:1px solid var(--border,currentColor);border-radius:var(--r-lg);background:var(--card,transparent)}",
  "input[type=search]{flex:1 1 200px;min-width:0;appearance:none}",
  ".row .pick{flex:0 1 180px}",
  ".bar{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);min-height:36px}",
  ".bar p{margin-right:var(--sp-2)}",
  ".sifts{display:grid;gap:var(--sp-2);justify-items:start}",
  ".sift{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);width:100%}",
  ".sift :is(select,input){flex:0 1 180px;width:auto;min-width:0}",
  ".sift input.few{flex-basis:72px}",
  ".act{display:flex;flex-wrap:wrap;align-items:center;gap:var(--sp-2);padding:var(--sp-3) var(--sp-35);border-radius:var(--r-lg);background:var(--accent-soft,transparent)}",
  ".act select,.act input,.act textarea{flex:1 1 160px;width:auto;max-width:260px}",
  ".act .with{display:flex;flex:1 1 160px;max-width:260px}",
  ".act p{flex:1 1 340px}",
  ".act p.all{flex-basis:100%}",
  ".act textarea{min-height:36px}",
  "dialog.wide .sheet{--row:36px;position:relative;flex:0 1 480px;min-height:200px;overflow:auto;border:1px solid var(--border,currentColor);border-radius:var(--r-lg);overscroll-behavior:contain}",
  ".sheet:focus-visible{outline-offset:-2px}",
  ".sheet .none{padding:var(--sp-6);text-align:center}",
  ".line{display:grid;height:var(--row);background:var(--card,Canvas)}",
  ".rows .line{position:absolute;left:0;right:0;border-top:1px solid var(--border,currentColor);cursor:default;user-select:none;-webkit-user-select:none}",
  '.rows [data-n="0"]{border-top-color:transparent}',
  ".rows .line:hover{background:var(--page,Canvas)}",
  '.line[aria-selected="true"],.rows .line[aria-selected="true"]:hover{background:linear-gradient(var(--accent-soft,transparent),var(--accent-soft,transparent)),var(--card,Canvas)}',
  ".sheet:focus-visible .at{outline:2px solid var(--accent,currentColor);outline-offset:-2px}",
  ".head{position:sticky;top:0;z-index:2;border-bottom:1px solid var(--border,currentColor)}", // style-ok: over the rows of its own list
  ".foot{position:sticky;bottom:0;z-index:2;height:auto;min-height:44px;border-top:1px solid var(--border,currentColor);font-weight:500}", // style-ok: under the rows of its own list
  ".foot>.n{flex-direction:column;align-items:flex-end;justify-content:center}",
  ".foot .sub{font-weight:400;font-size:var(--fs-xs,.85em)}",
  ".foot select{width:auto;max-width:100%;min-height:32px;padding-left:0;border-color:transparent;background-color:transparent;font-weight:500}",
  ".line>*{display:flex;align-items:center;min-width:0;padding:0 var(--sp-3) 0 0;background:inherit}",
  ".line>*>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  ".line>.n{justify-content:flex-end;padding-right:var(--sp-6)}",
  ".line>.t{position:sticky;left:0;z-index:1;justify-content:center;padding:0}", // style-ok: over the cells that slide under it
  ".line>.f{position:sticky;left:40px;z-index:1}", // style-ok: the same
  ".rows .f{font-weight:500}",
  ".head button{display:flex;gap:var(--sp-1);max-width:100%;height:100%;padding:0;border:0;background:none;color:var(--muted,inherit);font-size:var(--fs-body,1em);align-items:center;cursor:pointer;white-space:nowrap}",
  ".head button:hover,.head [aria-sort] button{color:var(--text,inherit)}",
  ".head button:focus-visible{outline-offset:-2px}",
  ".head button span{overflow:hidden;text-overflow:ellipsis}",
  ".t input{width:16px;height:16px;margin:0;accent-color:var(--accent,auto)}",
  ".rows{position:relative;touch-action:manipulation}", // a second tap is for the cell, not to zoom
  ".word{display:grid;gap:var(--sp-2)}",
  ".cell{position:absolute;z-index:3;display:grid;gap:var(--sp-1)}", // style-ok: over the cell it changes
  ".cell :is(input,select,textarea){width:100%;min-height:var(--row);padding:0 var(--sp-2);border-color:var(--accent,currentColor);border-radius:var(--r-md);background-color:var(--card,Canvas)}",
  ".cell select{padding-right:var(--sp-8)}",
  ".cell textarea{min-height:120px;padding:var(--sp-2)}",
  ".cell :focus-visible{outline-offset:0}",
  ".cell p{padding:var(--sp-15) var(--sp-2);border:1px solid var(--danger,currentColor);border-radius:var(--r-md);background:var(--card,Canvas);font-size:var(--fs-body,1em)}",
  ".rows .t input{pointer-events:none}",
  ".twins{overflow:auto;border:1px solid var(--border,currentColor);border-radius:var(--r-lg)}",
  ".twins table{table-layout:fixed;min-width:calc(96px + 150px*var(--n))}",
  ".twins th,.twins td{padding:var(--sp-2) var(--sp-3);text-align:left;vertical-align:top;overflow-wrap:anywhere}",
  ".twins th[scope=row]{width:130px;color:var(--muted,inherit)}",
  ".twins thead label.c{color:var(--text,inherit);font-weight:500}",
  ".twins thead .sub{padding-left:var(--sp-6)}",
  ".twins .on{background:var(--accent-soft,transparent)}",
  ".twins del{color:var(--muted,inherit)}",
  ".twins tbody label.c{color:inherit;gap:var(--sp-2);align-items:flex-start}",
  ".twins tbody label.c input{margin-top:3px}", // style-ok: a radio on the line of its first word
  ".twins th label.c{margin-top:var(--sp-1);font-weight:400}",
  ".twins .p{white-space:pre-line}",
  "@media (max-width:560px){.sift>:is(select,input:not(.few)){flex:1 1 38%}.line>.f{position:static}.twins table{min-width:calc(84px + 118px*var(--n))}.twins th,.twins td{padding:var(--sp-2)}.twins th[scope=row]{width:84px}}",
  "@media (pointer:coarse){.sheet{--row:44px}input[type=search],input.v{min-height:44px}}",
].join("");

type Child = Node | string | null | false | undefined;
/** What the window lends its two screens (recordsPanel.ts). */
export interface PanelUi {
  el<K extends keyof HTMLElementTagNameMap>(tag: K, props?: Record<string, unknown>, ...children: Child[]): HTMLElementTagNameMap[K];
  button(text: string, run: () => unknown, look?: string, more?: Record<string, unknown>): HTMLButtonElement;
  choose<T>(name: string, options: { label: string; value: T }[], now: number, pick: (v: T) => unknown): HTMLSelectElement;
  show(title: string, content: Child[], buttons?: Child[], wide?: boolean): void;
  home(): void;
  num(n: number): string;
  count(n: number, t: TableSpec): string;
  capital(s: string): string;
  /** Closes the window: back to the app. */
  close(): void;
  label(f: TableField): string;
  said(err: unknown): string;
  breathe(): Promise<void>;
  /** Saves an act, so that it can be taken back as one. Its words are what the note with Undo says. `small`: closing the window meanwhile waits for it. */
  act(words: string, moves: Move[], small?: boolean): Promise<void>;
  /** The note about the last act with its Undo, or false. `back` hears in words how taking it back went. */
  note(back: (words: string, bad?: boolean) => void): Child;
  /** Takes the last act back, as the note's Undo does. Nothing to take back, nothing done. */
  undo(back: (words: string, bad?: boolean) => void): Promise<void>;
  /** The groups of likely doubles that this person said are different ones. Kept on this computer. */
  left: Set<string>;
  /** Keeps them. */
  leave(): void;
  /** What each table was narrowed down to and sorted by the last time, kept with them. */
  kept: Record<string, KeptTable>;
  /** Once what was kept is read. */
  read: Promise<unknown>;
}
export interface KeptTable { only?: Sift[]; by?: [field: string, down: boolean] }
export interface BulkUi extends PanelUi {
  /** Opens "Print or save" (takeOutPanel.ts). */
  takeOut(ask: OutAsk): void;
  /** Puts these on the clipboard, as cells. Answers in words, and rejects with them. */
  copy(t: TableSpec, ids: string[]): Promise<string>;
  /** Finished work that nobody touched for a while, and may be archived by this person. */
  idle(t: TableSpec): AppRecord[];
  /** For how many days nobody did. */
  days: number;
}

export function recordsBulkScreens(win: Window, io: RecordsIo, ui: BulkUi, bulk: ReturnType<typeof recordBulk>) {
  const { el, button, choose, num, count, label } = ui;
  const { tools } = io;
  const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const full = () => io.tables.filter((t) => io.any(t.name));

  let t = io.tables[0] as TableSpec;
  /** The screen that is up: called when records changed, by whom ever. */
  let onChange: (() => void) | null = null;
  let busy = false;
  let due = false;
  io.onChange(() => {
    if (due) return;
    due = true;
    setTimeout(() => {
      due = false;
      if (!busy) onChange?.();
    }, 40);
  });

  /** While something is saved, only the line that says so is alive: nothing else can start from what is on its way. */
  const work = (on: boolean, screen: HTMLElement, but?: HTMLElement) => {
    busy = on;
    for (const e of screen.closest("dialog")?.querySelectorAll<HTMLElement>(".body>*,footer") ?? []) if (e !== but) e.inert = on;
  };

  /** While a pointer is down nothing may move: its press would land on something else. */
  let down = false;
  for (const type of ["pointerdown", "pointerup", "pointercancel"]) win.addEventListener(type, () => { down = type === "pointerdown"; }, true);
  const released = async () => {
    for (let i = 0; down && i < 60; i++) await new Promise((next) => setTimeout(next, 25));
    await ui.breathe();
  };

  // ---- the table

  const ticked = new Set<string>();
  let words = "";
  let by: { f: TableField; down: boolean } | null = null;
  /** The person's own order of a table, as it was the last time. */
  const sorted = (o: TableSpec): typeof by => {
    const [name, down] = ui.kept[o.name]?.by ?? [], f = o.fields.find((x) => x.name === name);
    return f ? { f, down: !!down } : null;
  };
  const shared = () => !!io.sharing();
  /** The table that is up. One that was opened before what was kept is read takes it then. */
  let up: HTMLElement | null = null;
  void ui.read.then(() => {
    if (!up?.isConnected || picked || busy || ticked.size > 0 || !ui.kept[t.name]) return;
    by = sorted(t);
    table();
  });
  let form: "" | "change" | "hand" | "delete" = "";
  /** Opened from the app's own list (`mini.several`): these records in that order, until all of the table are asked for. */
  let picked: { ids: string[]; all: boolean; /** The screen of this window that asked for them. */ back?: () => void } | null = null;
  /** What the line under the numbers says: 0 adds them up. */
  let how = 0;
  /** The record the keyboard was on when an act was taken back: the table opens there again. */
  let stand = "";
  /** The archived ones are on the screen, not the ones in use (docs/design/builder-app-archive.md). */
  let old = false;
  const isOld = (r: AppRecord) => !!tools.old(r);
  const table = (word = "", bad = false) => {
    if (!io.any(t.name) && !picked) t = full()[0] ?? t;
    if (!io.any(t.name) && !picked) return ui.home();
    // What names a record first, then the rest as the app has them.
    const fields = [...t.fields.filter((f) => f.name === t.title), ...t.fields.filter((f) => f.name !== t.title)];
    const wide = (f: TableField) => (f.name === t.title ? 200 : f.type === "yesno" ? 80 : f.type === "number" ? 110 : f.type === "long" ? 220 : f.type === "text" || f.type === "email" || f.type === "link" || f.type === "record" || f.type === "url" ? 160 : 130);
    const cols = `grid-template-columns:40px ${fields.map((f) => `minmax(${wide(f)}px,${wide(f)}fr)`).join(" ")}${old ? " minmax(190px,190fr)" : ""}`;
    const least = 40 + fields.reduce((n, f) => n + wide(f), 0) + (old ? 190 : 0);
    const high = win.matchMedia?.("(pointer:coarse)").matches ? 44 : 36;

    // Fields that work themselves out are in no kept record: each is filled in once, for as long as it is the same record.
    const works = fields.some((f) => f.works);
    const filled = new WeakMap<AppRecord, AppRecord>();
    const whole = (r: AppRecord): AppRecord => {
      if (!works) return r;
      let out = filled.get(r);
      if (!out) {
        out = tools.work(t, r);
        filled.set(r, out);
      }
      return out;
    };
    /** The filter, which the app's own list brings along itself where the window was opened from it. */
    const only: Sift[] = picked ? [] : (ui.kept[t.name]?.only ?? []).map((c) => bulk.siftNow(t, shared(), c));
    if (only.length > 0) ui.kept[t.name] = { ...ui.kept[t.name], only };
    const keep = () => {
      if (picked) return;
      ui.kept[t.name] = { ...(only.length > 0 ? { only } : {}), ...(by ? { by: [by.f.name, by.down] } : {}) };
      ui.leave();
    };
    const filters = () => bulk.siftWords(t, only, shared());
    /** Fewer than all are asked for, by words or by a filter. */
    const narrow = () => !!words.trim() || filters() !== "";
    /** The ones this screen is about. The archived ones come with the last one first. */
    const filledIn = () => {
      const list = io.rows(t.name).filter((r) => isOld(r) === old).map(whole);
      return old ? list.sort((a, b) => (tools.old(b)?.at ?? 0) - (tools.old(a)?.at ?? 0)) : list;
    };

    let shown: AppRecord[] = [];
    let at = -1;
    /** Where a run of rows starts: the last one ticked by hand. */
    let anchor = "";

    const note = el("div", { class: "word" });
    const bar = el("div", { class: "bar" });
    const sifting = el("div", { class: "sifts", hidden: true });
    const act = el("div", { class: "act", hidden: true });
    const every = el("input", { type: "checkbox", onchange: () => tickEvery() });
    const heads = fields.map((f) => {
      const b = el("button", { type: "button", onclick: () => {
        by = by?.f !== f ? { f, down: false } : by.down ? null : { f, down: true };
        keep();
        fresh();
      } });
      return el("div", { role: "columnheader", class: `${f.name === t.title ? "f" : ""}${f.type === "number" ? " n" : ""}` }, b);
    });
    const head = el("div", { class: "line head", role: "row", style: `${cols};min-width:${least}px` }, el("div", { class: "t", role: "columnheader" }, every), ...heads, old && el("div", { class: "sub", role: "columnheader" }, "Archived"));
    const rows = el("div", { class: "rows", role: "rowgroup" });
    const none = el("p", { class: "none sub", hidden: true });
    const foot = el("div", { class: "line foot", role: "row", hidden: true, style: `${cols};min-width:${least}px` });
    const spot = el("div", { class: "cell", hidden: true });
    const sheet = el("div", { class: "sheet", role: "grid", tabindex: "0", "aria-multiselectable": "true", "aria-label": ui.capital(t.many), "aria-describedby": "how" }, head, rows, none, foot, spot);

    // ---- drawing: only the rows that are in sight

    const line = (r: AppRecord, n: number) => {
      const on = ticked.has(r.id);
      return el("div", { class: `line${n === at ? " at" : ""}`, role: "row", id: `r${n}`, "data-n": n, "aria-rowindex": n + 2, "aria-selected": String(on), style: `${cols};top:${n * high}px` },
        el("div", { class: "t", role: "gridcell" }, el("input", { type: "checkbox", tabindex: "-1", "aria-hidden": "true", checked: on })),
        ...fields.map((f) => {
          // On one line, a long text is its words.
          const shown = bulk.show(f, bulk.value(t, r, f)), said = (f.type === "long" ? tools.plain(shown.slice(0, 1000)) : shown).slice(0, 200);
          // One that cannot be worked out says what is in the way.
          const text = said || (f.works ? tools.unworked(t, r, f.name) : "");
          return el("div", { role: "gridcell", class: `${f.name === t.title ? "f" : ""}${f.type === "number" ? " n" : ""}` }, el("span", { ...(text.length > 14 ? { title: text } : {}), ...(said ? {} : { class: "sub" }) }, text));
        }),
        old && el("div", { class: "sub", role: "gridcell" }, el("span", {}, when(r))));
    };
    /** When it was archived, and by whom where others can. */
    const when = (r: AppRecord) => {
      const got = tools.old(r);
      return got ? [new Date(got.at).toLocaleDateString(undefined, { dateStyle: "medium" }), got.by].filter(Boolean).join(", ") : "";
    };
    let from = -1;
    /** `again`: what is in the rows changed. A scroll keeps the rows that stay in sight, and draws only the ones that come into it. */
    const draw = (again = false) => {
      const first = Math.max(0, Math.floor(sheet.scrollTop / high) - 8);
      if (!again && Math.abs(first - from) < 4 && from !== -1) return;
      from = first;
      const last = Math.min(shown.length, first + Math.ceil((sheet.clientHeight || 480) / high) + 16);
      if (again) rows.replaceChildren();
      for (const e of Array.from(rows.children)) if (Number((e as HTMLElement).dataset.n) < first || Number((e as HTMLElement).dataset.n) >= last) e.remove();
      let next = rows.firstElementChild as HTMLElement | null;
      for (let n = first; n < last; n++) {
        if (next && Number(next.dataset.n) === n) next = next.nextElementSibling as HTMLElement | null;
        else rows.insertBefore(line(shown[n] as AppRecord, n), next);
      }
      if (at >= 0) sheet.setAttribute("aria-activedescendant", `r${at}`);
      else sheet.removeAttribute("aria-activedescendant");
    };
    let frame = false;
    sheet.addEventListener("scroll", () => {
      if (frame) return;
      frame = true;
      win.requestAnimationFrame(() => {
        frame = false;
        draw();
      });
    });

    /** What there is to search: the table's records, or the ones the app's list showed. */
    const base = () => {
      const all = filledIn();
      if (!picked || picked.all || old) return all;
      const now = new Map(all.map((r) => [r.id, r]));
      return picked.ids.flatMap((id) => now.get(id) ?? []);
    };
    /** The ticked ones this person may do that to: of shared records, some may be only their own. */
    const mine = (what: "edit" | "remove") => [...ticked].filter((id) => io.may(what, t.name, id));
    /** What the numbers of the ticked ones come to, or of all that are shown. Only of records that are here: nobody reads a total of others in it. */
    const HOW = ["Total", "Average", "Lowest", "Highest"];
    const totals = () => {
      const list = ticked.size > 0 ? filledIn().filter((r) => ticked.has(r.id)) : shown;
      const sums = new Map(fields.flatMap((f) => { const kind = tools.adding(t, f); return kind ? [[f, kind] as const] : []; }));
      foot.hidden = list.length < 2 || sums.size === 0;
      if (foot.hidden) return;
      foot.replaceChildren(el("div", { class: "t", role: "gridcell" }), ...fields.map((f) => {
        if (f.name === t.title) return el("div", { class: "f", role: "gridcell" }, choose("What the line under the numbers says", HOW.map((o, i) => ({ label: `${o} of ${num(list.length)}`, value: i })), how, (v) => {
          how = v;
          totals();
          foot.querySelector("select")?.focus();
        }));
        const kind = sums.get(f);
        if (!kind) return el("div", { role: "gridcell" });
        const got = tools.total(f.name, list);
        const mean = how === 1 || (how === 0 && kind === "average");
        const figure = (g: typeof got) => (mean ? g.average : how === 0 ? g.sum : how === 2 ? g.lowest : g.highest), v = figure(got), each = tools.apart(t, f, list, figure);
        const lacks = got.missing > 0 ? `${num(got.missing)} empty` : "";
        const text = got.count === 0 ? "" : each.length > 0 ? each.join(", ") : v === null ? "Too large" : bulk.show(f, v);
        return el("div", { class: "n", role: "gridcell" }, el("span", text.length > 12 ? { title: text } : {}, text), (lacks || (mean && how === 0)) && text ? el("span", { class: "sub" }, [mean && how === 0 && "average", lacks].filter(Boolean).join(", ")) : null);
      }), old ? el("div", { role: "gridcell" }) : "");
    };
    /** What the search and the ticks come to, in words, and what can be done with the ticked ones. */
    const ticks = () => {
      const all = filledIn().length;
      const total = base().length;
      const inside = shown.reduce((n, r) => n + (ticked.has(r.id) ? 1 : 0), 0);
      const away = ticked.size - inside;
      every.checked = inside > 0 && inside === shown.length;
      every.indeterminate = inside > 0 && inside < shown.length;
      every.setAttribute("aria-label", narrow() ? `Tick all ${num(shown.length)} that match` : `Tick all ${num(total)}`);
      const change = mine("edit").length;
      const go = mine("remove").length;
      const others = ticked.size - change;
      const kinds = old ? `archived ${t.many}` : t.many;
      // Nothing is ticked: what is out of the way, and what could be.
      const rest = old || ticked.size > 0 ? [] : io.rows(t.name).filter(isOld);
      const match = rest.length > 0 && narrow() ? bulk.search(t, bulk.sift(t, rest.map(whole), only, shared()), words).length : rest.length;
      const idle = old || picked || ticked.size > 0 || narrow() || io.sharing()?.problem ? [] : ui.idle(t);
      const problem = io.sharing()?.problem ?? (change + go === 0 ? `You can change the ${t.many} you added. ${ticked.size === 1 ? "The ticked one is not yours" : "None of the ticked ones is yours"}.` : undefined);
      const say = ticked.size === 0 ? (narrow() ? `${num(shown.length)} of ${num(total)} ${total === 1 ? (old ? `archived ${t.one}` : t.one) : kinds}` : `${old ? `${num(total)} ${total === 1 ? `archived ${t.one}` : kinds}` : count(total, t)}${total < all && !picked?.back ? ", as in the app" : ""}`) : `${num(ticked.size)} ticked${away > 0 ? `, ${num(away)} of them not ${filters() ? "shown now" : "in this search"}` : ""}`;
      bar.replaceChildren(el("p", { role: "status", class: ticked.size === 0 ? "sub" : "" }, say),
        ...(ticked.size === 0 && !old && !io.sharing()?.problem && shown.length > 0 && io.may("add", t.name) ? [el("p", { class: "sub" }, "Press a value twice to change it.")] : []),
        ...(ticked.size === 0 ? [] : problem ? [el("p", { class: "sub" }, problem)] : [
          old && change > 0 && button("Bring back", () => shelve(mine("edit"), false), "go"),
          !old && change > 0 && button("Change a field", () => open("change"), "", { "aria-expanded": String(form === "change") }),
          !old && change > 0 && (io.handTo?.() ?? []).length > 0 && button("Hand over", () => open("hand"), "", { "aria-expanded": String(form === "hand") }),
          !old && change > 0 && button("Archive", () => shelve(mine("edit"), true)),
          go > 0 && button("Delete", () => open("delete"), "", { "aria-expanded": String(form === "delete") }),
        ].filter((b) => b !== false)),
        ...(ticked.size > 1 && ticked.size <= SIDE && !problem && !old ? [button("Join into one…", () => { pair = [...ticked]; first = false; form = ""; twice(); })] : []),
        ...(total < all ? [button(`Show all ${num(all)}`, () => { if (picked) picked.all = true; fresh(); sheet.focus(); })] : []),
        ...(shown.length + ticked.size === 0 ? [] : [button("Print or save", takeOut)]),
        ...(idle.length > 0 ? [button(`Archive ${num(idle.length)} finished`, () => shelve(ui.idle(t).map((r) => r.id), true), "", { title: `Finished and not changed for ${num(ui.days)} days` })] : []),
        ...(match > 0 ? [button(narrow() ? `${num(match)} archived ${are(match, "matches", "match")}` : `Archived (${num(match)})`, () => turn(true))] : []),
        ...(ticked.size === 0 ? [] : [button("Untick all", () => { ticked.clear(); ticks(); sheet.focus(); })]),
        ...(ticked.size > 0 && !problem && others > 0 ? [el("p", { class: "sub" }, `${num(others)} of them ${are(others, "is not yours, so it stays as it is", "are not yours, so they stay as they are")}.`)] : []));
      if (ticked.size === 0 || problem) form = "";
      draw(true);
      totals();
      fill();
    };
    const open = (what: typeof form) => {
      form = form === what ? "" : what;
      ticks();
      (act.querySelector("select,button") as HTMLElement | null)?.focus();
    };
    const inOrder = (list: AppRecord[]) => (by ? bulk.sort(list, by.f, by.down) : list).map((r) => r.id);
    /** The ticked ones to the clipboard, as from a spreadsheet. */
    const copy = () => ui.copy(t, inOrder(filledIn().filter((r) => ticked.has(r.id)))).then((words) => say(words), (err) => say(ui.said(err), true));
    /** The ticked ones as they stand here, the ones that match, and all: whichever there are. */
    const takeOut = () => {
      const all = filledIn();
      const find = words.trim(), where = filters();
      /** On paper: why these. */
      const about = (one: boolean) => [where && `where ${where}`, find && `${where ? "and " : ""}that ${one ? "matches" : "match"} “${find}”`].filter(Boolean).join(" ");
      onChange = null;
      ui.takeOut({ t, back: () => table(), choices: [
        ...(ticked.size > 0 ? [{ label: ticked.size === 1 ? "the ticked one" : `the ${num(ticked.size)} ticked`, ids: inOrder(all.filter((r) => ticked.has(r.id))) }] : []),
        ...((find || where) && shown.length > 0 && shown.length < all.length ? [{ label: where ? `the ${num(shown.length)} shown now` : shown.length === 1 ? `the one that matches “${find}”` : `the ${num(shown.length)} that match “${find}”`, ids: shown.map((r) => r.id), about: about(shown.length === 1) }] : []),
        ...(!find && !where && shown.length > 0 && shown.length < all.length ? [{ label: shown.length === 1 ? "the one shown in the app" : `the ${num(shown.length)} shown in the app`, ids: shown.map((r) => r.id) }] : []),
        { label: `all ${count(all.length, t)}`, ids: inOrder(all) },
      ] });
    };
    const fresh = () => {
      let list = bulk.search(t, bulk.sift(t, base(), only, shared()), words);
      if (by) list = bulk.sort(list, by.f, by.down);
      const was = shown[at]?.id;
      shown = list;
      const here = new Set(filledIn().map((r) => r.id));
      for (const id of ticked) if (!here.has(id)) ticked.delete(id);
      at = was === undefined ? -1 : shown.findIndex((r) => r.id === was);
      heads.forEach((h, i) => {
        const f = fields[i] as TableField;
        const on = by?.f === f;
        if (on) h.setAttribute("aria-sort", by?.down ? "descending" : "ascending");
        else h.removeAttribute("aria-sort");
        (h.firstChild as HTMLElement).replaceChildren(el("span", {}, label(f)), ...(on ? [el("span", { "aria-hidden": "true" }, by?.down ? "↓" : "↑")] : []));
      });
      sheet.setAttribute("aria-rowcount", String(shown.length + 1));
      rows.setAttribute("style", `height:${shown.length * high}px;min-width:${least}px`);
      none.hidden = shown.length > 0;
      none.textContent = narrow() ? `No ${old ? "archived " : ""}${t.one} matches.` : old ? `No ${t.one} is archived.` : io.any(t.name) ? `Every ${t.one} is archived.` : `No ${t.one} is left here.`;
      rows.hidden = shown.length === 0;
      ticks();
      pin();
    };

    // ---- only those that…: up to three conditions, and all of them hold

    const SIFTS = 3;
    const sifter = button("Filter", () => {
      only.push(plain());
      sieve();
      (sifting.querySelector("select") as HTMLElement | null)?.focus();
    });
    /** What a filter begins with: how far something is, which most tables have, with nothing chosen yet. */
    const plain = (): Sift => {
      const all = bulk.siftable(t, shared());
      const f = all.find((x) => x.f?.type === "choice" && !only.some((c) => c.field === x.name)) ?? all.find((x) => x.name !== t.title && !only.some((c) => c.field === x.name)) ?? all[0];
      return { field: f?.name ?? "", how: f?.hows[0]?.how ?? "", v: "" };
    };
    const sifted = () => {
      sheet.scrollTop = 0;
      at = -1;
      keep();
      fresh();
    };
    /** Draws the conditions again; `n`, `which`: where the keyboard goes. */
    const sieve = (n = -1, which = 0) => {
      const all = bulk.siftable(t, shared());
      sifting.hidden = only.length === 0;
      sifter.hidden = only.length > 0;
      const lines = only.map((c, i) => {
        // One about a field that is gone, or that this Mini does not know, is said to be nothing.
        const field: SiftField = all.find((x) => x.name === c.field) ?? { name: "", label: "Choose a field", hows: [] };
        const list = field.name ? all : [field, ...all];
        const how = field.hows.find((h) => h.how === c.how) ?? field.hows[0];
        const set = (to: Partial<Sift>, which: number) => {
          Object.assign(c, to);
          sieve(i, which);
          sifted();
        };
        const typed = (v: string) => {
          c.v = v;
          sifted();
        };
        const name = `${field.label} ${how?.label ?? ""}`.trim();
        const f = field.f;
        const from = f?.type === "link" ? io.tables.find((o) => o.name === f.table) : undefined;
        const options = how?.takes !== "pick" ? []
          : field.name === "@who" ? [...new Set(io.rows(t.name).map((r) => String(r.addedBy ?? "")).filter(Boolean))].sort().map((v) => ({ label: v, value: v }))
          : f?.type === "yesno" ? [{ label: "Yes", value: "yes" }, { label: "No", value: "no" }]
          : from ? io.rows(from.name).map((r) => ({ label: tools.title(from, r), value: r.id })).sort((a, b) => a.label.localeCompare(b.label))
          : (f?.options ?? []).map((v) => ({ label: v, value: v }));
        // A word that is no longer one of them is still what is asked for.
        if (c.v && how?.takes === "pick" && !options.some((o) => o.value === c.v)) options.push({ label: from ? "one that is gone" : c.v, value: c.v });
        const pickable = [{ label: "Choose…", value: "" }, ...options];
        const box = (type: string, more: Record<string, unknown> = {}) => {
          const e = el("input", { class: "v", type, "aria-label": name, value: c.v, oninput: () => typed(e.value), ...more });
          return e;
        };
        return el("div", { class: "sift", role: "group", "aria-label": `Filter ${i + 1}` },
          choose("Filter by", list.map((x) => ({ label: x.label, value: x })), list.indexOf(field), (x) => set({ field: x.name, how: x.hows[0]?.how ?? "", v: "" }, 0)),
          field.hows.length > 1 && choose("How", field.hows.map((h) => ({ label: h.label, value: h })), how ? field.hows.indexOf(how) : 0, (h) => set({ how: h.how, ...(h.takes === how?.takes ? {} : { v: "" }) }, 1)),
          field.hows.length === 1 && el("span", {}, how?.label),
          how?.takes === "pick" && choose(name, pickable, Math.max(0, pickable.findIndex((o) => o.value === c.v)), typed),
          how?.takes === "number" && box("text", { inputmode: "decimal" }),
          how?.takes === "day" && box("date"),
          how?.takes === "days" && box("text", { inputmode: "numeric", class: "v few" }),
          how?.takes === "days" && el("span", {}, "days"),
          how?.takes === "text" && box("text"),
          button("Take off", () => {
            only.splice(i, 1);
            sieve(Math.min(i, only.length - 1));
            if (only.length === 0) sifter.focus();
            sifted();
          }, "", { "aria-label": `Take off: ${name}` }));
      });
      sifting.replaceChildren(...lines, ...(only.length > 0 && only.length < SIFTS ? [button("Add another", () => {
        only.push(plain());
        sieve(only.length - 1);
      })] : []));
      if (n >= 0) (sifting.children[n]?.querySelectorAll("select,input")[which] as HTMLElement | undefined)?.focus();
    };

    // ---- one value, changed where it stands, as in a spreadsheet

    /** What is being typed. `was`: what the record had when that began, `said`: how that stands in the box. */
    let cell: { id: string; f: TableField; was: unknown; said: string; v: unknown; bad: HTMLElement } | null = null;
    /** The field that Enter opens: the last one that was changed. */
    let last: TableField | null = null;
    /** One after the other: each is worked out from the record as the one before left it. `under`: the ones on their way. */
    let queue: Promise<void> = Promise.resolve();
    const under = new Set<string>();
    const alike = (a: unknown, b: unknown) => (tools.blank(a) && tools.blank(b)) || JSON.stringify(a) === JSON.stringify(b);
    const settable = fields.filter((f) => bulk.canSet(f));
    /** The box over its cell. The rows may have moved under it: a teammate added one, or the list is sorted by it. */
    const pin = () => {
      const now = cell;
      if (!now) return;
      const n = shown.findIndex((r) => r.id === now.id);
      if (n < 0) return void close();
      const h = heads[fields.indexOf(now.f)] as HTMLElement, first = heads[0] as HTMLElement;
      const wide = Math.min(Math.max(h.offsetWidth, now.f.type === "long" ? 320 : 180), Math.max(160, sheet.clientWidth - 16));
      const left = now.f === fields[0] ? 40 : Math.max(0, Math.min(h.offsetLeft, Math.max(least, sheet.clientWidth) - wide));
      spot.setAttribute("style", `top:${head.offsetHeight + n * high}px;left:${left - 8}px;width:${wide}px`);
      settle();
      return { left, wide, stays: now.f !== fields[0] && win.getComputedStyle(first).position === "sticky" ? 40 + first.offsetWidth : 0 };
    };
    /** Without saving. The keyboard goes back to the rows, where it still was in the box. */
    const close = () => {
      const held = !!spot.contains((sheet.getRootNode() as ShadowRoot).activeElement);
      cell = null;
      spot.hidden = true;
      spot.replaceChildren();
      if (held) sheet.focus({ preventScroll: true });
    };
    /** All of the box in sight, with what it says under it: the line with the totals stands over the last rows. */
    const settle = () => {
      // One that is taller than what is left under the last row stands higher.
      const end = Math.max(head.offsetHeight + shown.length * high, sheet.clientHeight - (foot.hidden ? 0 : foot.offsetHeight)) - 2;
      if (spot.offsetTop + spot.offsetHeight > end) spot.style.top = `${Math.max(head.offsetHeight, end - spot.offsetHeight)}px`;
      const over = spot.offsetTop + spot.offsetHeight + (foot.hidden ? 0 : foot.offsetHeight) + 4 - sheet.scrollTop - sheet.clientHeight;
      if (over > 0) sheet.scrollTop += over;
    };
    const edit = (n: number, f: TableField) => {
      const r = shown[n];
      if (!r || old || busy) return;
      // Straight back to what is still being saved: it opens on that.
      if (under.has(`${r.id}:${f.name}`)) return void queue.then(() => edit(shown.findIndex((x) => x.id === r.id), f));
      const problem = io.sharing()?.problem ?? (!io.may("edit", t.name, r.id) ? `You can change the ${t.many} you added. This one is not yours.` : bulk.canSet(f) ? "" : f.works ? `The ${tools.say(f)} works itself out from other fields.` : `The ${tools.say(f)} is changed in the app itself.`);
      if (problem) return say(problem);
      const was = bulk.value(t, r, f);
      const all = Array.isArray(was) ? was.map(String) : null;
      // A comma that is in one of the words does not part them.
      const by = all?.some((s) => s.includes(",")) ? "\n" : ", ";
      const near = f.type === "link" && was ? bulk.show(f, was) : "";
      const begin = all ? all.join(by) : bulk.box(was) ?? "";
      const bad = el("p", { class: "bad", role: "alert", hidden: true });
      const now = { id: r.id, f, was, said: String(begin), v: begin as unknown, bad };
      const typed = (v: unknown) => {
        now.v = all && by === "\n" ? String(v).split("\n") : v;
        bad.hidden = true;
      };
      const gone = f.type === "choice" && !(f.options ?? []).includes(String(was ?? ""));
      const made = gone ? choose(label(f), [String(was ?? ""), ...(f.options ?? [])].map((o) => ({ label: o, value: o })), 0, typed) : control(by === "\n" ? { ...f, type: "long" } : f, begin, typed);
      const box = (made.matches("input,select,textarea") ? made : made.querySelector("input")) as HTMLInputElement;
      // A list too long to choose from is found by the name.
      if (near && box.matches("input")) now.said = now.v = box.value = near as string;
      box.setAttribute("aria-label", `${label(f)} of ${tools.title(t, r) || t.one}`);
      box.addEventListener("keydown", (e) => {
        const key = e as KeyboardEvent;
        if (key.isComposing || !["Enter", "Tab", "Escape"].includes(key.key) || (key.key === "Enter" && key.shiftKey && box.matches("textarea"))) return;
        e.preventDefault();
        e.stopPropagation();
        if (key.key === "Escape") return close();
        const back = key.shiftKey ? -1 : 1;
        const next = key.key === "Tab" ? settable[settable.indexOf(f) + back] : undefined;
        void finish(key.key === "Enter" ? { row: back } : next ? { f: next } : {});
      });
      form = "";
      say();
      ticks();
      cell = now;
      last = f;
      at = n;
      spot.replaceChildren(made, bad);
      spot.hidden = false;
      go(n, false);
      const put = pin();
      if (put) {
        if (put.left < sheet.scrollLeft + put.stays) sheet.scrollLeft = f === fields[0] ? 0 : put.left - put.stays;
        else if (put.left + put.wide > sheet.scrollLeft + sheet.clientWidth) sheet.scrollLeft = put.left + put.wide - sheet.clientWidth;
      }
      box.focus({ preventScroll: true });
      if (box.matches("input")) box.select?.();
    };
    /** Saves what was typed, if anything was, and goes on to another row or field. It stays open where that is no good. */
    const finish = async (to: { row?: number; f?: TableField } | null) => {
      const now = cell;
      if (!now) return;
      const { id, f } = now;
      const n = shown.findIndex((r) => r.id === id);
      const after = to?.row ? shown[n + to.row]?.id ?? id : id;
      const move = () => {
        if (!to || !sheet.isConnected) return;
        const row = shown.findIndex((r) => r.id === after);
        if (to.f) return edit(shown.findIndex((r) => r.id === id), to.f);
        sheet.focus({ preventScroll: true });
        if (row >= 0) go(row, false);
      };
      const wrong = (words: string) => {
        now.bad.textContent = words;
        now.bad.hidden = false;
        settle();
      };
      if (String(Array.isArray(now.v) ? now.v.join("\n") : now.v) === now.said) {
        close();
        return move();
      }
      const plan = () => {
        const got = bulk.change(t, [id], f, now.v);
        if (got.left[0]) throw new Error(got.left[0].message);
        return got.moves;
      };
      // As it is kept now, which this screen may show a moment later.
      const r = io.rows(t.name).find((x) => x.id === id), here = r ? bulk.value(t, r, f) : now.was;
      try {
        // Somebody else changed it while this was typed: said once, then what is typed here counts.
        if (!alike(here, now.was)) {
          now.was = here;
          return wrong(`This was ${tools.blank(here) ? "emptied" : `changed to “${bulk.show(f, here).slice(0, 80)}”`} in the meantime. Press Enter to put yours in its place.`);
        }
        plan();
      } catch (err) {
        return wrong(ui.said(err));
      }
      const called = r ? tools.title(t, r).slice(0, 60) : "";
      close();
      const key = `${id}:${f.name}`;
      under.add(key);
      const save = async () => {
        if (!to) await released();
        try {
          const moves = plan();
          const v = moves.find((m) => m.from)?.to?.[f.name];
          if (moves.length > 0) await ui.act(`${f.name === t.title || !called ? label(f) : `${label(f)} of ${called}`} is now ${tools.blank(v) ? "empty" : bulk.show(f, v).slice(0, 80)}.${moves.some((m) => !m.from) ? " The next one is added." : ""}`, moves, true);
          if (!sheet.isConnected) return;
          bulk.changed();
          fresh();
          say();
        } catch (err) {
          if (sheet.isConnected) say(ui.said(err), true);
        } finally {
          under.delete(key);
        }
      };
      // On to the next one at once: who types down a column does not wait for each to be saved.
      move();
      queue = queue.then(save);
      await queue;
    };
    spot.addEventListener("focusout", (e) => {
      // Another window of the computer, or Mini around the app: what is typed waits.
      if (!cell || spot.contains((e as FocusEvent).relatedTarget as Node | null) || !win.document.hasFocus()) return;
      void finish(null);
    });

    // ---- ticking

    const tickEvery = () => {
      const all = shown.every((r) => ticked.has(r.id));
      for (const r of shown) if (all) ticked.delete(r.id); else ticked.add(r.id);
      ticks();
    };
    const tick = (n: number, run: boolean) => {
      const r = shown[n];
      if (!r) return;
      const start = run ? shown.findIndex((x) => x.id === anchor) : -1;
      if (start >= 0) for (const x of shown.slice(Math.min(start, n), Math.max(start, n) + 1)) ticked.add(x.id);
      else {
        if (!ticked.delete(r.id)) ticked.add(r.id);
        anchor = r.id;
      }
      at = n;
      ticks();
    };
    /** The last press on a value: a second one there, soon after, is to change it. */
    let press: { id: string; f: TableField; time: number; x: number; y: number } | null = null;
    rows.addEventListener("click", (e) => {
      const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-n]");
      if (!hit || busy) return;
      // Its box is only a picture of the tick: the row is what is pressed.
      e.preventDefault();
      const one = press;
      press = null;
      // By where the pointer is: the first press may have made room above the rows for what can be done with a ticked one.
      if (one && Date.now() - one.time < 500 && Math.abs(e.clientX - one.x) + Math.abs(e.clientY - one.y) < 12 && !e.shiftKey) {
        if (!ticked.delete(one.id)) ticked.add(one.id);
        ticks();
        return edit(shown.findIndex((r) => r.id === one.id), one.f);
      }
      const f = fields[Array.from(hit.children).indexOf((e.target as HTMLElement).closest('[role="gridcell"]') as Element) - 1], r = shown[Number(hit.dataset.n)];
      if (f && r) press = { id: r.id, f, time: Date.now(), x: e.clientX, y: e.clientY };
      tick(Number(hit.dataset.n), e.shiftKey);
      sheet.focus({ preventScroll: true });
    });
    const go = (n: number, run: boolean) => {
      const to = Math.max(0, Math.min(shown.length - 1, n));
      if (run && at >= 0 && !ticked.has(shown[at]?.id ?? "")) tick(at, false);
      at = to;
      const top = to * high;
      const room = (sheet.clientHeight || 480) - high * 2;
      if (top < sheet.scrollTop) sheet.scrollTop = top;
      else if (top > sheet.scrollTop + room) sheet.scrollTop = top - room;
      if (run) tick(to, true);
      else draw(true);
    };
    sheet.addEventListener("keydown", (e) => {
      if (e.target !== sheet || busy || shown.length === 0) return;
      const page = Math.max(1, Math.floor((sheet.clientHeight || 480) / high) - 2);
      const to = { ArrowDown: at + 1, ArrowUp: Math.max(at, 1) - 1, PageDown: at + page, PageUp: at - page, Home: 0, End: shown.length - 1 }[e.key];
      if (to !== undefined) go(to, e.shiftKey);
      else if (e.key === " ") tick(Math.max(at, 0), e.shiftKey);
      else if ((e.key === "Enter" || e.key === "F2") && !old && settable[0]) edit(Math.max(at, 0), last ?? settable[0]);
      else if (e.key.toLowerCase() === "a" && (e.metaKey || e.ctrlKey)) {
        for (const r of shown) ticked.add(r.id);
        ticks();
      } else if (e.key.toLowerCase() === "c" && (e.metaKey || e.ctrlKey) && ticked.size > 0) void copy();
      else if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey) queue = queue.then(() => ui.undo(undone)); // the last one may still be on its way
      else return;
      e.preventDefault();
    });

    // ---- acts

    /** Saves with the table still up: the bar says it is at work. */
    const run = async (doing: string, words: string, moves: Move[], more = false) => {
      work(true, sheet, bar);
      act.hidden = true;
      bar.replaceChildren(el("p", { role: "status" }, doing));
      await ui.breathe();
      let problem = "";
      try {
        await ui.act(words, moves);
      } catch (err) {
        problem = ui.said(err);
      }
      work(false, sheet, bar);
      form = "";
      bulk.changed();
      // Something comes after it: that says what went wrong.
      if (more && problem) {
        table(problem, true);
        throw new Error(problem);
      }
      if (problem || (!io.any(t.name) && !picked)) return table(problem, true);
      fresh();
      say();
      sheet.focus({ preventScroll: true });
    };
    /** Out of the way in one press, or back. Nothing is lost by it, so it asks nothing: the note has Undo. */
    const shelve = (ids: string[], on: boolean) => {
      const { moves } = bulk.archive(t, ids, on ? (io.sharing()?.me?.name ?? "") : null);
      const n = moves.length;
      if (n === 0) return void fresh();
      void run(`${on ? "Archiving" : "Bringing back"} ${count(n, t)}`, `${count(n, t)} ${are(n, "was", "were")} ${on ? "archived" : "brought back"}.`, moves);
    };
    const leftWords = (left: { message: string }[]) => (left.length === 0 ? "" : ` ${num(left.length)} ${are(left.length, "stays as it was", "stay as they were")}: ${left[0]?.message}`);

    let set: { f: TableField; v: unknown } | null = null;
    let drawn = "";
    const fill = () => {
      act.hidden = form === "" || ticked.size === 0;
      const ids = mine(form === "delete" ? "remove" : "edit");
      if (act.hidden) {
        drawn = "";
        return;
      }
      if (form === "delete") {
        const may = (table: string, id: string) => io.may("edit", table, id);
        const plan = bulk.remove(t, ids, may);
        const n = ids.length - plan.left.length;
        const more = [
          // Which records those are, and what of them is empty then.
          ...io.tables.flatMap((o) => o.fields.map((f) => {
            const n = f.type === "link" && f.table === t.name ? plan.moves.filter((m) => m.table === o.name && m.from?.[f.name] && m.to && !m.to[f.name]).length : 0;
            return n > 0 && `${count(n, o)} ${are(n, "stays", "stay")}, with “${label(f)}” empty.`;
          })),
          !!plan.still && `${num(plan.still)} ${are(plan.still, "link to them is", "links to them are")} not yours to change and ${are(plan.still, "stays", "stay")}.`,
          plan.left.length > 0 && `${count(plan.left.length, t)} ${are(plan.left.length, "stays", "stay")}, because ${tools.or([...new Set(plan.left.map((l) => l.message))]).replace(" or ", " and ")} must have one.`,
          io.sharing() && `${io.sharing()?.readers} loses them.`,
        ].filter(Boolean).join(" ");
        drawn = "";
        act.replaceChildren(el("p", {}, n > 0 ? `Delete ${count(n, t)}?${more ? ` ${more}` : ""}` : more),
          ...(n > 0 ? [button(`Delete ${count(n, t)}`, () => {
            // Worked out again now: a link may have come or gone since this was drawn.
            const ids = mine("remove");
            const now = bulk.remove(t, ids, may);
            const gone = ids.length - now.left.length;
            return run(`Deleting ${count(gone, t)}`, `${count(gone, t)} ${are(gone, "was", "were")} deleted.${now.left.length > 0 ? ` ${num(now.left.length)} ${are(now.left.length, "stays", "stay")}, because other records must have ${are(now.left.length, "it", "them")}.` : ""}`, now.moves);
          }, "stop")] : []), button("Cancel", () => { open(""); sheet.focus(); }));
        return;
      }
      if (form === "hand") return handing(ids);
      const many = ids.length > 1;
      const open_ = fields.filter((f) => bulk.canSet(f) && !(many && f.unique));
      const only = many ? fields.filter((f) => bulk.canSet(f) && f.unique) : [];
      if (!set || !open_.includes(set.f)) {
        const f = open_.find((f) => f.type === "choice") ?? open_.find((f) => f.name !== t.title) ?? open_[0];
        if (!f) return void act.replaceChildren(el("p", {}, "None of the fields can be changed here."));
        set = { f, v: start(f) };
      }
      const now = set;
      const f = now.f;
      // Drawn once: a value being typed stays when a teammate changes a record.
      const mark = `${f.name}:${many}`;
      if (drawn !== mark) {
        drawn = mark;
        const problem = el("p", { class: "all bad", role: "alert", hidden: true });
        const apply = button("", () => {
          try {
            const ids = mine("edit");
            const plan = bulk.change(t, ids, f, now.v);
            const n = plan.moves.filter((m) => m.from).length;
            const next = plan.moves.length - n;
            const value = tools.blank(now.v) ? "empty" : bulk.show(f, plan.moves[0]?.to?.[f.name] ?? now.v).slice(0, 80);
            const tail = `${plan.already > 0 ? ` ${num(plan.already)} had that already.` : ""}${leftWords(plan.left)}`;
            if (n > 0) return void run(`Changing ${count(n, t)}`, `${label(f)} is now ${value} in ${count(n, t)}.${next > 0 ? ` The next ${next === 1 ? "one is" : `${num(next)} are`} added.` : ""}${tail}`, plan.moves);
            problem.textContent = plan.left.length > 0 ? tail.trim() : `${are(ids.length, "It has", "They all have")} that already.`;
          } catch (err) {
            problem.textContent = ui.said(err);
          }
          problem.hidden = false;
        }, "go", { "data-go": "" });
        const typed = (v: unknown) => {
          now.v = v;
          problem.hidden = true;
          words_();
        };
        act.replaceChildren(choose("Field to change", open_.map((o) => ({ label: label(o), value: o })), open_.indexOf(f), (o) => {
          set = { f: o, v: start(o) };
          fill();
          (act.querySelector("select") as HTMLElement).focus();
        }), "to", control(f, now.v, typed), apply, button("Cancel", () => { open(""); sheet.focus(); }), problem,
          ...(only.length > 0 ? [el("p", { class: "all sub" }, `No two ${t.many} have the same ${tools.or(only.map((o) => tools.say(o)))}, so change that one by one.`)] : []));
      }
      words_();
    };
    /** Whom they are handed to. The field that says who does something takes the name too, so that the list says it as well. */
    let give: { to: string; f: TableField | null } | null = null;
    const handing = (ids: string[]) => {
      const names = io.handTo?.() ?? [];
      if (names.length === 0) return void open("");
      const who = fields.filter((f) => f.type === "text" && !f.unique && bulk.canSet(f) && (io.names?.(t.name, f.name) ?? []).length > 0);
      // Not a field for what somebody did already ("Asked by").
      const theirs = who.find((f) => /^(who|owner|assigne.*|responsible|lead|reviewer|approver|host|teammate|taken ?by|handled ?by)$/i.test(f.name.replace(/[_-]/g, " "))) ?? null;
      if (!give || !names.includes(give.to) || (give.f && !who.includes(give.f))) give = { to: names[0] as string, f: theirs };
      const now = give;
      const mark = `hand:${ids.length}:${names.join()}`;
      if (drawn === mark) return;
      drawn = mark;
      const problem = el("p", { class: "all bad", role: "alert", hidden: true });
      const go = async () => {
        const ids = mine("edit");
        // In the order they stand in here: Mini's form opens on the first.
        const order = [...shown.filter((r) => ids.includes(r.id)).map((r) => r.id), ...ids.filter((id) => !shown.some((r) => r.id === id))];
        const { to, f } = now;
        try {
          const plan = f ? bulk.change(t, ids, f, to) : null;
          if (plan && plan.left.length > 0) throw new Error(plan.left[0]?.message);
          if (f && plan && plan.moves.length > 0) {
            const n = plan.moves.filter((m) => m.from).length;
            await run(`Putting ${to} on ${count(n, t)}`, `${label(f)} is now ${to} in ${count(n, t)}.`, plan.moves, true);
          }
        } catch (err) {
          problem.textContent = ui.said(err);
          problem.hidden = false;
          return;
        }
        ui.close();
        io.handOver?.(t.name, order, to);
      };
      act.replaceChildren(el("span", {}, "Hand to"), choose("Teammate", names.map((n) => ({ label: n, value: n })), names.indexOf(now.to), (v) => { now.to = v; }),
        ...(who.length > 0 ? [el("span", {}, "and put their name in"), choose("Field for their name", [...who.map((f) => ({ label: label(f), value: f as TableField | null })), { label: "No field", value: null }], now.f ? who.indexOf(now.f) : who.length, (v) => { now.f = v; })] : []),
        button(`Hand over ${count(ids.length, t)}…`, go, "go", { "data-go": "" }), button("Cancel", () => { open(""); sheet.focus(); }), problem,
        el("p", { class: "all sub" }, "You can add a note before it is sent."));
    };
    /** The button says how many, and that an empty value empties them. */
    const words_ = () => {
      const go = act.querySelector<HTMLButtonElement>("[data-go]");
      const n = count(mine("edit").length, t);
      if (go && set) go.textContent = tools.blank(set.v) ? `Empty it in ${n}` : `Change ${n}`;
    };
    const start = (f: TableField): unknown => (f.type === "choice" ? f.options?.[0] : f.type === "yesno" ? true : "");
    const control = (f: TableField, v: unknown, typed: (v: unknown) => void): HTMLElement => {
      const name = label(f);
      if (f.type === "choice") return choose(name, (f.options ?? []).map((o) => ({ label: o, value: o })), Math.max(0, (f.options ?? []).indexOf(String(v))), typed);
      if (f.type === "yesno") return choose(name, [{ label: "Yes", value: true }, { label: "No", value: false }], v === false ? 1 : 0, typed);
      const to = f.type === "link" ? io.tables.find((o) => o.name === f.table) : undefined;
      const open = to ? io.rows(to.name).filter((r) => !isOld(r)) : [];
      if (to && open.length <= 200) {
        // What it says now is one of them, also where that one is archived.
        const now = v ? io.rows(to.name).find((r) => r.id === v) : undefined;
        const all = [{ label: `No ${to.one}`, value: "" }, ...(now && isOld(now) ? [now, ...open] : open).map((r) => ({ label: tools.title(to, r), value: r.id }))];
        return choose(name, all, Math.max(0, all.findIndex((o) => o.value === v)), typed);
      }
      if (f.type === "long") {
        const box = el("textarea", { rows: "1", "aria-label": name, oninput: () => typed(box.value) }, String(v ?? ""));
        return box;
      }
      const type = f.type === "date" ? "date" : f.type === "datetime" ? "datetime-local" : f.type === "email" ? "email" : "text";
      const box = el("input", { class: "v", type, "aria-label": name, ...(f.type === "number" ? { inputmode: "decimal" } : {}), placeholder: to ? `Name of the ${to.one}` : f.type === "list" ? "One, two" : "", value: String(v ?? ""), oninput: () => typed(box.value), onkeydown: (e: Event) => { if ((e as KeyboardEvent).key === "Enter") act.querySelector<HTMLButtonElement>("[data-go]")?.click(); } });
      const names = f.type === "text" ? (io.names?.(t.name, f.name) ?? []) : [];
      if (names.length === 0) return box;
      // Whose work it is: a teammate's name spelled as they are called, and anyone else's can still be typed.
      box.setAttribute("list", "names");
      return el("span", { class: "with" }, box, el("datalist", { id: "names" }, ...names.map((value) => el("option", { value }))));
    };

    // ---- the screen

    const undone = (words: string, bad?: boolean) => {
      bulk.changed();
      // The table is still there after a few, with its place and what was searched for.
      if (sheet.isConnected && (io.any(t.name) || picked)) {
        fresh();
        say(words, bad);
        if (!cell) sheet.focus({ preventScroll: true });
        return;
      }
      stand = shown[at]?.id ?? "";
      table(words, bad);
    };
    const say = (word = "", bad = false) => {
      const last = ui.note(undone);
      note.replaceChildren(...[word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word), last].filter((c): c is Node => !!c));
      note.hidden = note.childNodes.length === 0;
    };
    say(word, bad);
    const find = el("input", { type: "search", "aria-label": `Search ${old ? "archived " : ""}${t.many}`, placeholder: "Search", value: words, oninput: () => {
      words = find.value;
      sheet.scrollTop = 0;
      at = -1;
      fresh();
    } });
    const others = full();
    ui.show(old ? `Archived ${t.many}` : picked ? `Select several ${t.many}` : "Look after many at once", [
      note,
      el("div", { class: "row" },
        others.length > 1 && !picked && !old && el("div", { class: "pick" }, choose("Show", others.map((o) => ({ label: ui.capital(o.many), value: o })), others.indexOf(t), (o) => {
          pick(o);
          table();
        })),
        find,
        !picked && sifter,
        bulk.marks(t).length > 0 && !picked && !old && button(`Find the same ${t.one} twice`, () => { first = false; twice(); })),
      sifting, bar, act, sheet, !old && el("p", { class: "sr", id: "how" }, "Space ticks a row, and Control C copies the ticked ones. Enter changes a value in it, and Tab goes to the next value."),
    ], [picked?.back && button("Back", picked.back), old ? button("Back", () => turn(false)) : picked ? button("Done", () => ui.close()) : button("Back", () => {
      onChange = null;
      ui.home();
    })], true);
    up = sheet;
    sieve();
    fresh();
    const back = stand ? shown.findIndex((r) => r.id === stand) : -1;
    if (back >= 0) {
      go(back, false);
      sheet.focus({ preventScroll: true });
    }
    stand = "";
    onChange = () => {
      if (!sheet.isConnected) return;
      bulk.changed();
      fresh();
    };
    // Prepared while nobody waits, so that the first letter of a search is as quick as the next.
    void (async () => {
      const all = io.rows(t.name);
      for (let i = 0; i < all.length && sheet.isConnected; i++) {
        if (i % 1000 === 999) await ui.breathe();
        bulk.text(t, whole(all[i] as AppRecord));
      }
    })();
  };
  /** To the archived ones, or back to the ones in use. What was searched for stays: it may be in there. */
  const turn = (on: boolean) => {
    old = on;
    ticked.clear();
    form = "";
    table();
  };
  const pick = (o: TableSpec) => {
    if (o === t) return;
    t = o;
    ticked.clear();
    words = "";
    by = sorted(o);
    form = "";
  };

  // ---- the same one twice

  const nameOf = (o: TableSpec, g: Twins) => `${o.name}:${[...g.ids].sort().join()}`;
  const doubles = (o: TableSpec) => bulk.twins(o).filter((g) => !ui.left.has(nameOf(o, g)));
  /** Next to each other on one screen; the rest of a larger group comes after. */
  const SIDE = 5;
  /** The ones the person ticked in the table to make them one. */
  let pair: string[] = [];
  /** Which record's value stays, by field, while a group is on the screen. */
  let values: Picked = {};
  /** Asked from the window's first screen: it goes back there. */
  let first = false;
  const twice = (word = "", bad = false, keep = "") => {
    const rowsNow = () => new Map(io.rows(t.name).map((r) => [r.id, r]));
    const now = rowsNow();
    if (pair.some((id) => !now.has(id))) {
      pair = [];
      return table(word || "One of them is not there any more.", true);
    }
    const mine = pair.length > 0;
    const groups: Twins[] = mine ? [{ ids: pair, by: [] }] : doubles(t);
    const title = mine ? `Join ${num(pair.length)} ${t.many}` : `The same ${t.one} twice`;
    const note = ui.note((words, bad) => twice(words, bad));
    const said = word && el("p", { class: bad ? "bad" : "", role: bad ? "alert" : "status" }, word);
    const leave = () => {
      pair = [];
      if (!first) return table();
      onChange = null;
      ui.home();
    };
    const back = button("Back", leave);
    onChange = () => {
      if (!body.isConnected) return;
      // Drawn again only when it is about one of these: the rest changes nothing here.
      const rows = rowsNow();
      if (group.length === 0 || group.some((r) => rows.get(r.id) !== r)) twice("", false, kept.id);
    };
    const g = groups[0];
    const group = (g?.ids ?? []).slice(0, SIDE).map((id) => now.get(id) as AppRecord);
    const body = el("div", { class: "twins", tabindex: "0", role: "group", "aria-label": title });
    let kept = group.find((r) => r.id === keep) ?? (group.length > 0 ? bulk.best(t, group) : ({ id: "" } as AppRecord));
    if (kept.id !== keep) values = {};
    if (!g) {
      body.className = "";
      const left = [...ui.left].filter((name) => name.startsWith(`${t.name}:`) && bulk.twins(t).some((o) => nameOf(t, o) === name));
      const next = full().find((o) => o !== t && bulk.marks(o).length > 0 && doubles(o).length > 0);
      body.append(el("p", {}, `No two ${t.many} have the same ${tools.or(bulk.marks(t).map((f) => tools.say(f)))}${left.length > 0 ? ", apart from the ones you left" : ""}.`));
      return ui.show(title, [note, said, body], [back,
        left.length > 0 && button("Show the ones you left", () => {
          for (const name of left) ui.left.delete(name);
          ui.leave();
          twice();
        }),
        next && button(`Find the same ${next.one} twice`, () => {
          pick(next);
          twice();
        }, "go")], true);
    }
    const all = g.ids.length;
    const n = group.length - 1;
    const added = (r: AppRecord) => (r.createdAt > 0 ? `Added ${new Date(r.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}` : "");
    const fate = el("p", { class: "sub", role: "status" });
    const trouble = el("p", { class: "bad", role: "alert", hidden: true });
    const go = button("", () => join(), "go");
    /** Whoever joins two records changes one, deletes the other, and changes what is linked to that one: all of it has to be theirs to do. */
    const stop = (plan: ReturnType<typeof bulk.join>): string => {
      const problem = io.sharing()?.problem;
      if (problem) return problem;
      const not = plan.moves.filter((m) => !io.may(m.to ? "edit" : "remove", m.table, (m.from ?? m.to)?.id));
      const own = not.filter((m) => group.some((r) => r.id === m.from?.id && m.table === t.name)).length;
      if (own > 0) return `Joining changes one and deletes the ${are(n, "other", "others")}, and ${own === group.length ? "you may not do that here" : `${num(own)} of these ${are(own, "is", "are")} not yours to change`}. Someone who may change every ${t.one} can do it.`;
      if (not.length > 0) {
        const linked = io.tables.map((o) => [o, not.filter((m) => m.table === o.name).length] as const).filter(([, k]) => k > 0).map(([o, k]) => count(k, o));
        return `${tools.or(linked).replace(" or ", " and ")} linked to the ${are(n, "other", "others")} ${are(not.length, "is", "are")} not yours to change. Someone who may change ${are(not.length, "it", "them")} can join these.`;
      }
      return plan.wrong.map((w) => w.message).join(" ");
    };
    const says = (f: TableField, r: AppRecord) => bulk.show(f, bulk.value(t, r, f));
    const draw = (focus = "") => {
      const plan = bulk.join(t, kept.id, group.map((r) => r.id), values);
      const lines = t.fields.filter((f) => group.some((r) => says(f, r) !== "" && !(f.type === "yesno" && !group.some((o) => o[f.name] === true))));
      const set = (f: TableField, value: string) => {
        values = { ...values, [f.name]: value };
        draw(`v:${f.name}`);
      };
      body.replaceChildren(el("table", { style: `--n:${group.length}` },
        el("thead", {}, el("tr", {}, el("th", { scope: "row" }), ...group.map((r) => el("th", { scope: "col", class: r === kept ? "on" : "" }, el("label", { class: "c" }, el("input", { type: "radio", name: "keep", checked: r === kept, onchange: () => {
          kept = r;
          values = {};
          draw("keep");
        } }), "Keep this one"), el("div", { class: "sub" }, added(r)))))),
        el("tbody", {}, ...lines.map((f) => {
          const got = Object.hasOwn(plan.filled, f.name);
          const stayed = got ? plan.filled[f.name] : bulk.value(t, f.works ? { ...kept, ...plan.filled } : kept, f);
          const value = bulk.show(f, stayed);
          const sign = (r: AppRecord) => bulk.sign(f, bulk.value(t, r, f));
          // They say different things: the person chooses, one line at a time.
          const differ = bulk.canPick(f) && new Set(group.map(sign).filter(Boolean)).size > 1;
          const from = values[f.name] ?? (says(f, kept) ? kept.id : (group.find((r) => says(f, r) !== "" && sign(r) === bulk.sign(f, stayed))?.id ?? ""));
          const together = differ && bulk.canBoth(f);
          const radio = (id: string, name: string, ...words: Child[]) => el("label", { class: "c" }, el("input", { type: "radio", name: `v:${f.name}`, checked: from === id, "aria-label": `${label(f)}: ${name}`.slice(0, 200), onchange: () => set(f, id) }), ...words);
          return el("tr", {}, el("th", { scope: "row" }, label(f), together && radio("+", group.length > 2 ? "Keep all" : "Keep both", group.length > 2 ? "Keep all" : "Keep both")), ...group.map((r) => {
            // What works itself out is worked out again from what stays.
            const words = (r === kept && f.works ? value : says(f, r)).slice(0, 400);
            // Where the kept one says nothing, what comes from another stands in its place.
            if (r === kept && !words && got) return el("td", { class: "on" }, el("div", { class: "p" }, value.slice(0, 400)), el("div", { class: "sub" }, `From the other${group.length > 2 ? "s" : ""}`));
            // What will be gone is crossed out; what stays is not, wherever it says so.
            const stays = from === "+" || (r === kept && !!f.works) || sign(r) === bulk.sign(f, stayed);
            const text = words && el(stays ? "span" : "del", { class: "p" }, words);
            return el("td", { class: words && (from === r.id || from === "+") && (differ || r === kept) ? "on" : r === kept && !differ ? "on" : "" }, differ && words ? radio(r.id, words, text) : text);
          }));
        }))));
      const own = lines.some((f) => !tools.blank(plan.filled[f.name]) && tools.blank(kept[f.name]));
      const why = stop(plan);
      trouble.hidden = !why;
      trouble.textContent = why;
      go.disabled = !!why;
      fate.hidden = !!why;
      fate.textContent = `What is crossed out goes.${own ? ` Empty fields are filled from the ${are(n, "other", "others")}.` : ""}${plan.links > 0 ? ` ${num(plan.links)} ${are(plan.links, "link moves", "links move")} to the one you keep.` : ""}${io.sharing() ? ` ${io.sharing()?.readers} sees it.` : ""}`;
      go.textContent = "Join into one";
      if (focus) Array.from(body.querySelectorAll("input")).find((i) => i.name === focus && i.checked)?.focus();
    };
    const join = async () => {
      if (busy) return;
      const rows = rowsNow();
      if (group.some((r) => rows.get(r.id) !== r)) return twice(`One of these was changed just now. Look again before you go on.`, true, kept.id);
      const plan = bulk.join(t, kept.id, group.map((r) => r.id), values);
      // What this person may do can have changed since it was drawn.
      if (stop(plan)) return draw();
      work(true, body, fate);
      fate.textContent = "One moment.";
      let problem = "";
      try {
        const name = tools.title(t, plan.moves.find((m) => m.to?.id === kept.id)?.to ?? kept);
        await ui.act(`${name ? `"${name.slice(0, 60)}"` : `One ${t.one}`} is one ${t.one} now, joined from ${num(group.length)}.${plan.links > 0 ? ` ${num(plan.links)} ${are(plan.links, "link was", "links were")} moved to it.` : ""}`, plan.moves);
      } catch (err) {
        problem = ui.said(err);
      }
      work(false, body, fate);
      bulk.changed();
      // What was chosen is still chosen when it could not be saved.
      if (problem) return twice(problem, true, kept.id);
      values = {};
      if (!mine) return twice();
      pair = [];
      ticked.clear();
      table();
    };
    draw();
    const same = tools.or(g.by.map((f) => tools.say(f))).replace(" or ", " and ");
    const these = `These ${all > SIDE ? `${num(all)} (the first ${SIDE} are here)` : num(all)}`;
    ui.show(title, [
      note, said,
      el("p", { role: "status" }, mine ? "They become one. Choose what stays." : `${groups.length > 1 ? `${num(groups.length)} to look at. ` : ""}${these} have ${g.near ? `almost the same ${same}. Look closely: they may be different ones.` : `the same ${same}.`}`),
      body, trouble, fate,
    ], [back, !mine && button("Leave them", () => {
      ui.left.add(nameOf(t, g));
      ui.leave();
      twice();
    }), go], true);
  };

  return {
    /** `some`: the app's own list as it stands, with what it searches and how it sorts. `back`: another screen of this window asks. `archived`: the archived ones. */
    open: (some?: SomeRecords, back?: () => void, archived = false) => {
      // As it was left, but with nothing ticked from before, and with nothing left over from another way in.
      const spec = some && io.tables.find((o) => o.name === some.table);
      if (spec) t = spec;
      old = archived;
      if (spec || picked) {
        words = "";
        by = null;
      }
      if (!spec) by ??= sorted(t);
      picked = spec && !archived ? { ids: some.ids, all: false, ...(back ? { back } : {}) } : null;
      ticked.clear();
      form = "";
      pair = [];
      first = false;
      table();
    },
    /** The likely doubles at once, in the first table that has some. */
    twins: () => {
      old = false;
      ticked.clear();
      form = "";
      pair = [];
      first = true;
      const can = full().filter((o) => bulk.marks(o).length > 0);
      const some = can.find((o) => doubles(o).length > 0) ?? can[0];
      if (!some) return ui.home();
      pick(some);
      twice();
    },
    /** The window was closed, or shows something else. */
    away: () => {
      onChange = null;
    },
  };
}
