// The files open in one Tables view and everything the person does to them: opening, looking, typing, saving. One file is in front;
// the others keep their sheet, order, words and place. A plain observable class, so the view draws from it and the tests drive it
// without one. It owns no words of the start screen and no DOM.
import type { Answer, FileSheet, Filter, Question, RowSort, TableFile, Work } from "@mini/tables";
import { another, answerCsv, answerName } from "./answerFile";
import { chosenAt, groupOf, handAfter, has, packAsk, questionOf, rowsOf, together, turnOf, unpackAsk, type Asked, type AskPlace } from "./asking";
import { fingerprint, readAll, refusalOf, replaceFile, same, Stopped, writeNew, type Disk, type Stamp, type Written } from "./disk";
import { Edits, type Mark, type Shape, type Typed } from "./edits";
import { bothDrafts, changesOf, fitsDraft, fitsMade, MAX_DRAFT_BYTES, type Draft, type Keep, type Recent, type SheetPlace } from "./keep";
import { EMPTY, fileNameOf, type Made, newKey, type Source } from "./made";
import { answer, canHold, csvBytes, find, fits, holdsAnything, keep, type GridLayout, type Making, newTable, openTable, order, pastedTable, read, rowsIn, runsOf, starters, withChanges, xlsxBytes, type Fix, countFilled, Work as Turns, usesOf, workTo } from "./parts";
import { filtersTo, questionTo, sortTo } from "./shifted";
import { packLook, PLAIN, renamed, TABLE, type Look } from "./views/look";
import type { Seen } from "./views/saved";
import { Shelf } from "./views/shelf";
import { layoutTo, widthsIn, widthsTo } from "./gridLook";
import { keptBy, savedAs } from "./works";
import { basename, folderOf, isTablePath, joinPath, requireTable, wrongKind } from "./policy";
import { copyFailure, count, goneButKept, openFailure, saveFailure, type Failure } from "./words";

/** What is being said to the person about the last thing they asked. */
export interface Talk {
  words: string;
  busy?: boolean;
  /** For when the work takes more than a moment. */
  wait?: string;
  note?: string;
  /** Their model was asked, whatever came of it. */
  sent?: boolean;
}
type Spot = { top: number; left: number };

/** So many questions can be gone back over. */
const MOST_PAST = 50;
/** A question that was on screen, as it stood. */
interface Passed extends Pick<AskPlace, "only" | "byModel"> { asked: Asked; hand: Filter[]; words: string }
export interface SheetView extends SheetPlace, AskPlace {
  /** The sheet as the file had it when it was opened. */
  base: FileSheet;
  /** The sheet as it reads now, with what was typed. */
  shown: FileSheet;
  /** The rows to draw, in order. Typing never moves or hides a row: they are put in order again when the person asks. */
  rows: readonly number[];
  /** The conditions the person set by pressing, not in the words of a question. */
  hand: Filter[];
  /** The question's answer over the sheet as it reads now. */
  answer: Answer | null;
  /** Questions worth asking of it. Null until there was a quiet moment to look. */
  starters: Question[] | null;
  talk: Talk;
  /** The questions before this one, the last one at the end: "Back to the last question". */
  past: Passed[];
  /** The words the question on screen was typed in. The field may say other ones by now. */
  spoken: string;
  /** What the last press on the sentence changed. Ticking six values of one condition is one change to go back over. */
  turn: string;
  /** What `shown` was made with, to know when rows or columns came or went. */
  shape: Shape | undefined;
  /** The number of the last row the file had, by which its line of totals is known. */
  lastRow(): number;
  /** How it is being looked at: as a table, or in one of the other views (views/registry.ts). */
  look: Look;
  /** The saved view it was put to (views/shelf.ts), by its id. The person may have changed something since. */
  saved?: string;
  /** The widths the person gave the columns, while the file is open. */
  widths: (number | undefined)[];
  /** Where the table is to be scrolled to. Another object: go there now. */
  at: Spot;
  /** Where the person was before the answer, and before one group's rows were gathered. */
  before: { answer?: Spot; group?: Spot; /** The order the rows were in before "the 5 highest" put its own first. */ sort?: RowSort | null };
}

/** The one line under the bar, the most important first (App draws one at a time). */
export type Notice =
  | { kind: "failed"; failure: Failure }
  /** The file on disk is not the one that was opened, and there are changes here. */
  | { kind: "changed" }
  /** Changes typed into another version of this file wait to be put back or left out. */
  | { kind: "aside"; cells: number }
  /** Changes from last time are in the table again, still not saved. */
  | { kind: "back"; cells: number };

/** Rows or columns could not be changed in this file: why, in a sentence, and whether a CSV copy would hold all of the sheet. */
export interface Refused { words: string; copy: boolean }

export type ReadOnly = "computer" | "link" | "locked";

export interface OpenFile {
  /** The workspace path, or "computer:N" for a file of this computer, which has no path a view may know. */
  id: string;
  path: string;
  name: string;
  status: "opening" | "ready" | "failed";
  /** 0 to 1 while the file is read, and null once it is being worked through. */
  progress: number | null;
  problem: string;
  /** Why it cannot be typed into, or null when it can. */
  readOnly: ReadOnly | null;
  /** The file on disk as it was opened or last saved. */
  bytes: Uint8Array;
  stamp: Stamp;
  table: TableFile | null;
  sheet: number;
  sheets: Map<number, SheetView>;
  edits: Edits;
  notice: Notice | null;
  /** A table that is no file yet, and where it was read. It has no path, and is kept under its key until it is saved. */
  made: { key: string; source?: Source; example?: true } | null;
  refused: Refused | null;
  /** Finding out whether a workbook can lose a row. */
  checking: boolean;
  saving: boolean;
  usedAt: number;
}

export interface DeskDeps {
  disk: Disk;
  keep: Keep;
  /** A line that goes by itself; `act` is what its button does. */
  toast(text: string, label?: string, act?: () => void): void;
  toastError(text: string): void;
  now?(): number;
  /** 03/04/2026 the way this person writes dates: is the day first? */
  dayFirst?: boolean;
  /** Writes to storage and slow looks wait this long for more. */
  settleMs?: number;
  /** False while the person is typing in a cell: nothing slow is done then. */
  quiet?(): boolean;
}

/** Files without unsaved changes kept in memory; the one used longest ago is let go first and is read again when it is wanted. */
const MAX_IDLE = 5;
/** Words are looked for at once in a table up to this long, and after a short rest in a longer one. */
const QUICK_ROWS = 5000;
const clean = (o: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(o).filter(([, x]) => x !== undefined));
/** `Math.min` of a list as long as a table is one argument for each, which is more than a call may have. */
const least = (list: Iterable<number>): number => { let n = Number.POSITIVE_INFINITY; for (const x of list) if (x < n) n = x; return n; };
const all = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

export class Desk {
  files: OpenFile[] = [];
  front: OpenFile | null = null;
  /** The workspace folder was taken away (App follows the shell's word): nothing is asked of it. */
  folderTaken = false;
  private listeners = new Set<() => void>();
  private stops = new Map<OpenFile, AbortController>();
  private waits = new Map<string, ReturnType<typeof setTimeout>>();
  private computer = 0;

  /** The views the person saved of each file. */
  readonly saved: Shelf;

  constructor(private readonly d: DeskDeps) { this.saved = new Shelf(this, d, () => this.tell()); }

  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private tell(): void { for (const fn of [...this.listeners]) fn(); }
  private now(): number { return this.d.now?.() ?? Date.now(); }
  /** The time, never the same twice, so the file used last is always known. */
  private use(): number { this.lastUse = Math.max(this.now(), this.lastUse + 1); return this.lastUse; }
  private lastUse = 0;
  private later(key: string, ms: number, fn: () => void): void {
    clearTimeout(this.waits.get(key));
    this.waits.set(key, setTimeout(() => { this.waits.delete(key); fn(); }, ms));
  }

  /** Work that would hold the page still for a moment: not while someone types. */
  private calmly(key: string, ms: number, fn: () => void): void { this.later(key, ms, () => { if (this.d.quiet?.() === false) this.calmly(key, 400, fn); else fn(); }); }

  // ---------------------------------------------------------------------------------------------- opening

  find(path: string): OpenFile | undefined { return this.files.find((f) => f.path === path && f.path); }
  view(f: OpenFile | null = this.front): SheetView | undefined { return f?.sheets.get(f.sheet); }
  unsaved(f: OpenFile): number {
    if (f.status !== "ready") return 0;
    if (!f.made) return f.edits.count();
    const v = f.sheets.get(0);
    return v && holdsAnything(v.shown) ? Math.max(1, f.edits.count()) : 0;
  }

  /** Opens a table of the workspace, or shows it when it is open. Throws, in words, for a path that may not be opened. */
  async open(input: unknown): Promise<OpenFile> {
    const path = requireTable(input), here = this.find(path);
    if (here && here.status !== "failed") { this.show(here); void this.look(here); return here; }
    if (here) this.drop(here);
    const f = this.add(path, path, basename(path));
    await this.load(f, async (signal, onProgress) => {
      const st = await this.d.disk.stat(path);
      const bytes = await readAll(this.d.disk, path, { signal, onProgress });
      f.readOnly = st.kind === "symlink" ? "link" : st.readonly ? "locked" : null;
      return { bytes, stamp: { size: bytes.length, mtime: st.mtime } };
    }, async () => {
      this.saved.leave(f);
      await this.place(f, await this.d.keep.recent(path).catch(() => null));
      if (!f.readOnly) await this.bringBack(f);
      await this.saved.arrive(f);
    });
    this.note(f);
    return f;
  }

  /** Opens a file of this computer to read. Its bytes are here, its place is not, so it can only be saved as a copy. */
  async openComputer(name: string, read: (signal: AbortSignal, onProgress: (done: number) => void) => Promise<Uint8Array>): Promise<OpenFile | null> {
    const wrong = wrongKind(name);
    if (wrong) { this.d.toastError(wrong); return null; }
    const f = this.add(`computer:${++this.computer}`, "", name);
    f.readOnly = "computer";
    await this.load(f, async (signal, onProgress) => { const bytes = await read(signal, onProgress); return { bytes, stamp: { size: bytes.length, mtime: 0 } }; });
    return f;
  }

  // ---------------------------------------------------------------------------------------------- a table that is no file yet

  /** An empty table to type into. */
  begin(): Promise<OpenFile> { return this.make({ name: "New table", ...EMPTY }); }
  /** A table made of cells: pasted, handed over by another app, or kept here from last time. */
  async make(from: Making & { name: string; key?: string; source?: Source; example?: true }): Promise<OpenFile> {
    const key = from.key ?? newKey(), id = `new:${key}`, here = this.files.find((f) => f.id === id);
    if (here) { this.show(here); return here; }
    const f = this.add(id, "", from.name);
    f.made = { key, ...(from.source ? { source: from.source } : {}), ...(from.example ? { example: true } : {}) };
    this.tell();
    await this.load(f, async () => ({ bytes: new Uint8Array(), stamp: { size: 0, mtime: 0 } }), () => this.saved.arrive(f), () => newTable(from, this.dayFirst()));
    this.typed(f);
    return f;
  }
  private dayFirst(): { dayFirst?: boolean } { return this.d.dayFirst === undefined ? {} : { dayFirst: this.d.dayFirst }; }
  private madeOf(f: OpenFile): Made | null {
    const v = f.sheets.get(0);
    if (!f.made || f.status !== "ready" || !v || !holdsAnything(v.shown)) return null;
    const s = v.shown, works = s.columns.flatMap((c, i) => (c.work && usesOf(c.work).every((x) => x >= 0) ? [[i, c.work] as const] : []));
    return { key: f.made.key, ...(works.length ? { works } : {}), name: f.name, at: this.now(), ...(f.made.source ? { source: f.made.source } : {}), ...(f.made.example ? { example: true } : {}), columns: s.columns.map((c) => (c.unnamed ? "" : c.name)), rows: all(s.rows).map((r) => s.columns.map((_, c) => s.text(r, c))) };
  }
  /** Writes the table to a new file of the workspace, and goes on in it. Words for the person when it could not be. */
  async saveMade(name: string, f = this.front): Promise<{ ok: true; path: string } | { ok: false; words: string }> {
    const v = f?.sheets.get(0);
    if (!f?.made || !v || f.saving) return { ok: false, words: "There is nothing to save yet." };
    if (!holdsAnything(v.shown)) return { ok: false, words: "There is nothing in this table yet." };
    f.saving = true;
    this.tell();
    try {
      let r: Written;
      try { r = await this.writeOut(f, name, async () => (/\.xlsx$/i.test(name) ? xlsxBytes(v.shown, name.replace(/\.xlsx$/i, "")) : csvBytes(v.shown))); } catch (e) { return { ok: false, words: e instanceof Error ? e.message : String(e) }; }
      if (!r.ok) return { ok: false, words: copyFailure(name, r, "table") };
      const at = this.recentOf(f), { key } = f.made;
      await this.d.keep.remember({ ...at, path: name, at: this.now(), unsaved: 0 }).catch(() => {});
      if (await this.saved.carry(f, name)) this.saved.forget(f);
      void this.d.keep.dropMade(key).catch(() => {});
      this.drop(f);
      await this.open(name);
      this.d.toast(`Saved as ${name}`);
      return { ok: true, path: name };
    } finally { f.saving = false; this.tell(); }
  }

  /** Writes a new file the person goes on in, and puts in what they typed while it was written. Throws what `bytes` throws. */
  private async writeOut(f: OpenFile, path: string, bytes: () => Promise<Uint8Array>): Promise<Written> {
    for (let last: Uint8Array | undefined; ;) {
      const mark = f.edits.mark(), next = await bytes(), r = last ? await replaceFile(this.d.disk, path, last, next) : await writeNew(this.d.disk, path, next);
      if (!r.ok || f.edits.is(mark)) return r;
      last = next;
    }
  }

  private add(id: string, path: string, name: string): OpenFile {
    const f: OpenFile = {
      id, path, name, status: "opening", progress: 0, problem: "", readOnly: null, bytes: new Uint8Array(), stamp: { size: 0, mtime: 0 }, table: null,
      sheet: 0, sheets: new Map(), edits: new Edits((i) => f.sheets.get(i)?.base, (i) => f.sheets.get(i)?.shown), notice: null, made: null, refused: null, checking: false, saving: false, usedAt: this.use(),
    };
    this.files.push(f);
    this.show(f);
    return f;
  }

  /** `before` runs with the table read and before it is shown, so it appears where the person left it and does not jump there. */
  private async load(f: OpenFile, read: (signal: AbortSignal, onProgress: (done: number) => void) => Promise<{ bytes: Uint8Array; stamp: Stamp }>, before?: () => Promise<void>, table0?: () => Promise<TableFile>): Promise<void> {
    const stop = new AbortController();
    this.stops.set(f, stop);
    try {
      const { bytes, stamp } = await read(stop.signal, (done) => { f.progress = done; this.tell(); });
      if (stop.signal.aborted) throw new Stopped();
      f.progress = null;
      this.tell();
      const table = await (table0?.() ?? openTable(bytes, f.name, { signal: stop.signal, ...this.dayFirst() }));
      if (stop.signal.aborted) throw new Stopped();
      Object.assign(f, { bytes, stamp, table });
      await this.sheetView(f, 0);
      await before?.();
      if (stop.signal.aborted) throw new Stopped();
      f.status = "ready";
    } catch (e) {
      if (stop.signal.aborted) return; // put away: there is no one to tell
      const kept = f.path && refusalOf(e) === "gone" ? await this.d.keep.draft(f.path).catch(() => null) : null;
      f.status = "failed";
      f.problem = kept ? goneButKept(f.name, changesOf(kept)) : openFailure(f.name, e);
    } finally { this.stops.delete(f); this.tell(); }
  }

  private async sheetView(f: OpenFile, i: number, at?: SheetPlace): Promise<SheetView | undefined> {
    const have = f.sheets.get(i);
    if (have || !f.table?.sheets[i]) return have;
    const base = await f.table.sheet(i);
    const again = f.sheets.get(i);
    if (again) return again;
    const v: SheetView = {
      base, shown: base, rows: [], sort: null, words: "", top: 0, left: 0, only: [], asked: null, chosen: null, was: [], hand: [], answer: null,
      starters: null, talk: { words: "" }, shape: undefined, lastRow: () => (v.shape?.rows ? f.edits.placeOf(i, base.rows - 1) : base.rows - 1), widths: [], at: { top: 0, left: 0 }, before: {}, past: [], turn: "", spoken: "", look: PLAIN,
    };
    f.sheets.set(i, v);
    this.settle(v, at, `reckon:${f.id}:${i}`);
    // The questions to start with are there with the table when that costs nothing, and come once it is drawn when it does.
    if (base.rows <= QUICK_ROWS) v.starters = starters(base);
    else this.calmly(`starters:${f.id}:${i}`, 300, () => {
      v.starters = starters(v.shown);
      this.tell();
      // The first reading of a long table is slow: done now, it is not when a question is typed.
      this.calmly(`starters:${f.id}:${i}`, 50, () => { read(v.shown, "total"); });
    });
    return v;
  }
  /** A sheet as it was left: its order, words, place, question and conditions, as far as they still fit it. */
  private settle(v: SheetView, at: SheetPlace | undefined, key: string): void {
    if (at) {
      const { ask, ...place } = at, kept = unpackAsk(v.base, ask);
      Object.assign(v, place, kept, { byModel: kept.byModel, hand: kept.asked ? kept.only.filter((f) => has(kept.was, f)) : kept.only, at: { top: at.top, left: at.left } });
      if (v.sort && [v.sort, ...(v.sort.also ?? [])].some((s) => s.column >= v.base.columns.length)) v.sort = null;
      v.widths = widthsIn(v.base, v.look.sets[TABLE]);
    }
    // A long table is drawn first and its answer worked out after.
    if (v.asked && v.base.rows > QUICK_ROWS) this.calmly(key, 100, () => { this.reckon(v); this.arrange(v); this.tell(); }); else this.reckon(v);
    this.arrange(v);
  }

  /** Back to the sheet, the order, the words and the place the file was left at. */
  private async place(f: OpenFile, last: Recent | null): Promise<void> {
    for (const [i, at] of Object.entries(last?.places ?? {})) {
      const n = Number(i), v = f.sheets.get(n);
      if (v) this.settle(v, at, `reckon:${f.id}:${n}`);
    }
    this.places.set(f, last?.places ?? {});
    if (last?.sheet && f.table?.sheets[last.sheet]) await this.setSheet(last.sheet, f).catch(() => { /* the first sheet is open */ });
    this.tell();
  }
  /** Places of sheets not opened yet. */
  private places = new Map<OpenFile, Record<string, SheetPlace>>();

  /** Changes kept from last time: put back when the file is the same, set aside when it is another by now. */
  private async bringBack(f: OpenFile): Promise<void> {
    const [d, waiting] = await Promise.all([this.d.keep.draft(f.path), this.d.keep.draft(f.path, "aside")]).catch(() => [null, null]);
    if (d && d.print !== fingerprint(f.bytes)) { await this.setAside(f, d); return; }
    if (d && !f.edits.canUndo && await this.apply(f, d)) f.notice = { kind: "back", cells: f.edits.count() };
    if (waiting) { this.aside.set(f, waiting); f.notice = { kind: "aside", cells: changesOf(waiting) }; }
    if (!d && !waiting) await this.comeAlong(f);
    this.tell();
  }
  /** A file that was moved or renamed with changes waiting: the very same file under another name gets them, once the old place is empty. */
  private async comeAlong(f: OpenFile): Promise<void> {
    for (const d of await this.d.keep.draftsOf(fingerprint(f.bytes)).catch(() => [])) {
if (d.path === f.path || (this.find(d.path)?.status ?? "failed") !== "failed" || await this.d.disk.stat(d.path).then((st) => st.exists, () => true)) continue;
      if (f.edits.canUndo || !(await this.apply(f, d))) continue;
      f.notice = { kind: "back", cells: f.edits.count() };
      if (await this.store(f)) { await this.d.keep.dropDraft(d.path).catch(() => {}); await this.d.keep.forget(d.path).catch(() => {}); }
      return;
    }
  }
  /** Changes typed into another version of a file, until the person says what to do with them. They are kept apart from new ones. */
  private aside = new Map<OpenFile, Draft>();
  private waitingIn(f: OpenFile): Notice | null { const d = this.aside.get(f); return d ? { kind: "aside", cells: changesOf(d) } : null; }
  /** What waits already goes on waiting, with these; all but what the file says by now, for it was saved from another window. */
  private async setAside(f: OpenFile, now: Draft): Promise<void> {
    const waiting = this.aside.get(f) ?? await this.d.keep.draft(f.path, "aside").catch(() => null);
    const says = (c: Typed): boolean => { const base = f.sheets.get(c.sheet)?.base; return !!base && c.row < base.rows && c.col < base.columns.length && base.text(c.row, c.col) === c.text; };
    const cells = waiting?.cells.filter((c) => !says(c)) ?? [], d = (waiting && cells.length ? bothDrafts({ ...waiting, cells }, now) : null) ?? now;
    this.aside.set(f, d);
    f.notice = { kind: "aside", cells: changesOf(d) };
    this.tell();
    if (await this.d.keep.keepDraft(d, "aside").catch(() => false)) await this.d.keep.dropDraft(f.path).catch(() => {});
  }

  private async apply(f: OpenFile, d: Draft): Promise<boolean> {
    const typed: Typed[] = [];
    let any = false;
    for (const i of new Set([...d.cells.map((c) => c.sheet), ...Object.keys(d.shapes ?? {}).map(Number)])) {
      const v = await this.sheetView(f, i).catch(() => undefined), shape = d.shapes?.[i];
      if (!v) continue;
      if (shape) {
        // Rows and columns taken out go by their number, which only fits a sheet that is as long and as wide as it was.
        if (v.base.rows !== d.rows[i] || d.wide?.[i] !== v.base.columns.length || f.edits.shape(i)) return false;
        any = f.edits.restore(i, shape, d.cells.filter((c) => c.sheet === i && !(c.row < v.base.rows && v.base.joined?.(c.row, c.col))), (d.n ?? d.cells.length) < d.cells.length) || any;
        continue;
      }
      const then = d.rows[i] ?? v.base.rows;
      for (const c of d.cells) {
        if (c.sheet !== i || c.col >= v.base.columns.length) continue;
        const row = c.row >= then ? v.shown.rows + (c.row - then) : c.row;
        if ((row < v.base.rows || c.row >= then) && !(row < v.base.rows && !canHold(v.base, row, c.col))) typed.push({ ...c, row });
      }
    }
    if (!f.edits.type(typed) && !any) return false;
    this.redraw(f);
    return true;
  }
  /** The person's answer about changes set aside. */
  async putBack(): Promise<void> {
    const f = this.front, d = f && this.aside.get(f);
    if (!f || !d) return;
    this.answered(f);
    if (!(await this.apply(f, d))) this.d.toast("Those changes no longer fit this file, so nothing was changed.");
    this.typed(f);
  }
  leaveOut(): void {
    const f = this.front;
    if (!f || !this.aside.has(f)) return;
    this.answered(f);
    this.note(f);
    this.tell();
  }
  private answered(f: OpenFile): void {
    this.aside.delete(f);
    f.notice = null;
    void this.d.keep.dropDraft(f.path, "aside").catch(() => {});
  }

  /** Stops reading a file that is being opened. */
  stopOpening(f = this.front): void { if (f?.status === "opening") this.close(f); }

  // ---------------------------------------------------------------------------------------------- which file, which sheet

  /** Asked before another file or sheet comes to the front: what is still being typed belongs to the one that is there. */
  leaving?: () => void;
  /** What stands in a field beside the table and is not in it yet (row/Panel.tsx): kept before its file or sheet leaves the front. */
  finish: (() => void) | null = null;
  show(f: OpenFile | null): void {
    if (f !== this.front) { this.leaving?.(); this.flush(); } // the list of recent files is read right after
    this.front = f;
    if (f) f.usedAt = this.use();
    const idle = this.files.filter((x) => x !== f && x.status !== "opening" && !x.saving && !this.unsaved(x) && !this.aside.has(x)).sort((a, b) => b.usedAt - a.usedAt);
    for (const old of idle.slice(MAX_IDLE)) this.drop(old);
    this.tell();
  }
  /** Would closing this file lose changes that cannot be kept for later? */
  wouldLose(f: OpenFile): boolean { if (f.made) { const m = this.madeOf(f); return !!m && !fitsMade(m); } if (this.tooMany(f)) return true; const d = this.draftOf(f); return !!d && !fitsDraft(d); }

  /** Puts a file away. Unsaved changes are kept on this device and come back when it is opened again. */
  close(f = this.front, how: { quiet?: boolean; /** Nothing of it is kept for later. */ drop?: boolean } = {}): void {
    if (!f) return;
    if (f === this.front) this.leaving?.();
    this.finish?.();
    const n = this.unsaved(f);
    /** The place for unsaved changes did not take them (this computer is full, say): the file is open again, as the one place they are in. */
    const back = (kept: boolean): void => {
      if (kept || this.files.some((x) => x === f || (!!f.path && x.path === f.path))) return;
      this.files = [...this.files, f];
      this.tell();
      this.d.toastError(`Your ${count(n, "change")} to ${f.name} could not be kept, so it is still open. Save it before you close Mini.`);
    };
    if (n && f.made && !how.drop && !this.wouldLose(f)) {
      void this.store(f).then(back);
      if (!how.quiet) this.d.toast(`${f.name} is kept on this device. You find it where you open a table.`);
    } else if (f.made) { void this.d.keep.dropMade(f.made.key).catch(() => {}); this.saved.forget(f); }
    else if (n && f.path && !this.wouldLose(f)) {
      void this.store(f).then(back);
      if (!how.quiet) this.d.toast(`Your ${count(n, "change")} to ${f.name} ${n === 1 ? "is" : "are"} kept for when you open it again.`);
    } else if (n && f.path) { void this.d.keep.dropDraft(f.path).catch(() => {}); f.edits.leave(); this.note(f); }
    this.flush();
    this.drop(f);
    this.tell();
  }
  /** A table that is no file goes for good, unlike one that is closed. */
  discard(f: OpenFile): void { if (!f.made) return; const { key } = f.made; this.drop(f); void this.d.keep.dropMade(key).catch(() => {}); this.saved.forget(f); this.tell(); }
  private drop(f: OpenFile): void {
    this.stops.get(f)?.abort();
    clearTimeout(this.waits.get(`draft:${f.id}`));
    for (const [key, timer] of this.waits) if (/^(starters|reckon):/.test(key) && key.slice(key.indexOf(":") + 1, key.lastIndexOf(":")) === f.id) { clearTimeout(timer); this.waits.delete(key); }
    this.files = this.files.filter((x) => x !== f);
    this.places.delete(f);
    this.aside.delete(f);
    if (this.front === f) this.front = null;
  }

  async setSheet(i: number, f = this.front): Promise<void> {
    if (!f?.table?.sheets[i]) return;
    if (f === this.front && f.sheet !== i) this.leaving?.();
    try {
      await this.sheetView(f, i, this.places.get(f)?.[i]);
      if (f === this.front && i !== f.sheet) this.finish?.();
      f.sheet = i;
      this.note(f);
    } catch (e) { this.d.toastError(openFailure(f.name, e)); }
    this.tell();
  }

  // ---------------------------------------------------------------------------------------------- looking

  private arrange(v: SheetView): void {
    const g = v.answer && groupOf(v.answer, v.chosen), m = v.answer?.question.measure;
    const kept = g ? g.rows : v.answer ? rowsOf(v.answer) : v.only.length ? keep(v.shown, v.only) : all(v.shown.rows);
    // "The highest" is a row to be looked at: it comes first, unless the person has an order of their own.
    const found = g && (m?.of === "highest" || m?.of === "lowest") ? { column: m.column, down: m.of === "highest" } : null;
    v.rows = order(v.shown, v.words.trim() ? find(v.shown, v.words, kept) : kept, v.sort ?? found);
  }
  setSort(sort: RowSort | null): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    v.sort = sort;
    this.arrange(v);
    this.note(f);
    this.tell();
  }
  /** Sees the sheet as a board, a calendar, ... or as the table again. The rows, their order and the conditions stay as they are. */
  setLook(kind: string): void {
    const f = this.front, v = this.view();
    if (!f || !v || v.look.kind === kind) return;
    v.look = { ...v.look, kind };
    this.note(f);
    this.tell();
  }
  /** Changes what the person chose in one view. A choice that is undefined goes. */
  setChoices(kind: string, change: Record<string, unknown>): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    v.look = { ...v.look, sets: { ...v.look.sets, [kind]: clean({ ...v.look.sets[kind], ...change }) } };
    this.note(f);
    this.tell();
  }
  /** Something about how the sheet is seen changed that only the place holds. */
  keepPlace(f = this.front): void { if (f) this.note(f); this.tell(); }
  /** Puts the sheet in front the way a saved view has it. An answer on screen goes: a view is of the rows, not of a question. */
  seeAs(seen: Seen, saved?: string, f = this.front, v = this.view(f)): void {
    if (!f || !v) return;
    const only = [...seen.only];
    Object.assign(v, { look: seen.look, sort: seen.sort, words: seen.words, only, hand: only, saved, asked: null, answer: null, was: [], chosen: null, byModel: undefined, past: [], turn: "", spoken: "", talk: { words: "" }, before: {}, top: 0, left: 0, at: { top: 0, left: 0 } });
    if (seen.look.kind === TABLE) v.widths = widthsIn(v.shown, seen.look.sets[TABLE]);
    this.counted(f, v);
  }
  /** Lays the table out in another way: which columns, groups, colours. With `said`, something went out of sight, and Undo brings it back. */
  layOut(change: Partial<GridLayout>, said?: string): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    const to = layoutTo(v.shown, change), was = v.look.sets[TABLE] ?? {}, back = Object.fromEntries(Object.keys(to).map((k) => [k, was[k]]));
    this.setChoices(TABLE, to);
    if (said) this.d.toast(said, "Undo", () => { if (this.view(f) === v && this.front === f) this.setChoices(TABLE, back); });
  }
  /** The widths the person gave. An edge that is dragged says a new one with every step, so they are kept when it rests. */
  setWidths(widths: (number | undefined)[]): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    v.widths = widths;
    this.later(`widths:${f.id}`, 400, () => { v.look = { ...v.look, sets: { ...v.look.sets, [TABLE]: clean({ ...v.look.sets[TABLE], ...widthsTo(v.shown, v.widths) }) } }; this.note(f); });
  }
  /** A line about something a view did, with a button: "Undo", "Open". */
  said(words: string, label?: string, act?: () => void): void { this.d.toast(words, label, act); }
  setWords(words: string): void {
    const f = this.front, v = this.view();
    if (!f || !v || v.words === words) return;
    v.words = words;
    const go = () => { this.arrange(v); this.note(f); this.tell(); };
    if (v.shown.rows <= QUICK_ROWS) go(); else { this.later("words", 150, go); this.tell(); }
  }

  // ---------------------------------------------------------------------------------------------- asking

  /** Works the answer out over the sheet as it reads now. A group that is gone is no longer chosen. */
  private reckon(v: SheetView): void {
    const q = questionOf(v);
    v.answer = q ? answer(v.shown, q) : null;
    if (v.chosen && !(v.answer && groupOf(v.answer, v.chosen))) v.chosen = null;
  }
  /** "The 5 highest" come in their own order. The one the person had chosen waits until those rows are gone again. */
  private inOrder(v: SheetView, now: Asked | null): void {
    if (now?.pick && !v.asked?.pick) { v.before.sort = v.sort; v.sort = null; }
    else if (!now?.pick && v.before.sort !== undefined) { v.sort ??= v.before.sort; v.before.sort = undefined; }
  }
  /** Keeps the question on screen to come back to, before another takes its place. */
  private pass(v: SheetView, next: Question, turn = ""): void {
    const now = questionOf(v);
    if (v.asked && now && JSON.stringify(now) !== JSON.stringify(next) && !(turn && turn === v.turn)) v.past = [...v.past, { asked: v.asked, only: v.only, hand: v.hand, byModel: v.byModel, words: v.spoken }].slice(-MOST_PAST);
    v.turn = turn;
  }
  /** The question before this one, with its conditions. */
  back(): void {
    const f = this.front, v = this.view(), last = v?.past.at(-1);
    if (!f || !v || !last) return;
    v.past = v.past.slice(0, -1); v.turn = "";
    this.inOrder(v, last.asked);
    v.before.group = undefined;
    Object.assign(v, { asked: last.asked, only: last.only, hand: last.hand, byModel: last.byModel, chosen: null, spoken: last.words, talk: { words: last.words } });
    this.counted(f, v);
  }
  private counted(f: OpenFile, v: SheetView): void { this.reckon(v); this.arrange(v); this.note(f); this.tell(); }

  /** Shows the answer to a question over the rows the person narrowed the table to. `v` may be behind another sheet by now. */
  ask(q: Question, how: { words?: string; byModel?: boolean; note?: string; sent?: boolean } = {}, f = this.front, v = this.view(f)): void {
    if (!f || !v) return;
    const { only, ...asked } = together(v.hand, q);
    this.pass(v, { ...asked, only });
    if (!v.asked) { v.was = v.only; v.before.answer = { top: v.top, left: v.left }; }
    v.before.group = undefined;
    this.inOrder(v, asked);
    Object.assign(v, { asked, only, chosen: null, byModel: how.byModel, spoken: how.words?.trim() ?? "", talk: { words: how.words ?? "", note: how.note, sent: how.sent } });
    this.counted(f, v);
  }
  /**
   * Opens a file at an answer the Agent gave from it (agentAnswers.ts), with the rows behind it gathered. The question is counted
   * again over the table as it is now, so what stands here is always true of it; one that no longer fits is said, not bent.
   */
  async openAt(input: unknown, sheet: unknown, kept: unknown): Promise<OpenFile> {
    const f = await this.open(input);
    if (f.status !== "ready" || this.front !== f) return f;
    if (typeof sheet === "string" && sheet) {
      const i = f.table?.sheets.findIndex((s) => s.name === sheet) ?? -1;
      if (i < 0) { this.d.toastError(`${f.name} has no sheet called “${sheet.slice(0, 60)}” any more.`); return f; }
      if (i !== f.sheet) await this.setSheet(i, f);
    }
    const v = this.view(f);
    if (!v || !kept) return f;
    const { asked, only } = unpackAsk(v.shown, kept);
    if (!asked) { this.d.toastError("This table changed since that answer, so its question no longer fits. Ask it again here."); return f; }
    // The answer was over all of the rows, not over the ones the table was narrowed to by hand.
    Object.assign(v, { hand: [], words: "" });
    this.ask({ ...asked, only }, {}, f, v);
    this.choose("all");
    return f;
  }
  /** One of the questions to start with, or one from a heading's menu. */
  start(q: Question): void { const v = this.view(), now = v && fits(v.shown, q); if (now) this.ask(now); }
  /** The sentence was changed by pressing its words: it says what is meant now, and the words typed before do not. */
  change(q: Question): void {
    const f = this.front, v = this.view(), { only, ...asked } = q;
    if (!f || !v) return;
    this.pass(v, q, turnOf(questionOf(v), q));
    this.inOrder(v, asked);
    Object.assign(v, { hand: handAfter(v.hand, v.only, only), asked, only, byModel: undefined, spoken: "", talk: { words: "" } });
    this.counted(f, v);
  }
  /** The conditions on the rows, set on the table itself. They are the question's too. */
  setOnly(only: Filter[]): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    if (v.asked) { this.change({ ...v.asked, only }); return; }
    v.only = v.hand = only;
    this.counted(f, v);
  }
  showEvery(): void { this.setWords(""); this.setOnly([]); }
  /** Gathers the rows behind a figure, or lets go of them. */
  choose(at: number | "all" | null): void {
    const f = this.front, v = this.view();
    if (!f || !v?.answer) return;
    if (v.chosen === null) v.before.group = { top: v.top, left: v.left };
    v.chosen = chosenAt(v.answer, at);
    this.arrange(v);
    if (v.chosen === null && v.before.group) { v.at = v.before.group; v.before.group = undefined; }
    this.note(f);
    this.tell();
  }
  /** Puts the answer away. The table is as it was before the question. */
  putAway(talk: Talk = { words: "" }, f = this.front, v = this.view(f)): void {
    if (!f || !v) return;
    const { asked } = v;
    v.talk = talk;
    if (asked) {
      this.inOrder(v, null);
      Object.assign(v, { asked: null, only: v.was, hand: v.was, was: [], chosen: null, byModel: undefined, past: [], turn: "" });
      if (v.before.answer) v.at = v.before.answer;
      v.before = {};
      this.counted(f, v);
    } else this.tell();
  }
  /** What is said about the question being worked out. */
  say(talk: Talk, v = this.view()): void { if (v) { v.talk = talk; this.tell(); } }

  /** Writes the answer to a CSV file of its own beside the table. A name that is taken is never written over. */
  async saveAnswer(f = this.front, v = this.view(f)): Promise<boolean> {
    if (!f || !v?.answer || this.folderTaken) return false;
    const sheets = f.table?.sheets ?? [], name = answerName(f.name, sheets.length > 1 ? sheets[f.sheet]?.name ?? "" : "", v.shown, v.answer);
    return this.saveBeside(f, name, answerCsv(v.shown, v.answer), "answers");
  }
  /** A CSV file of its own beside a table, or a picture. */
  async saveBeside(f: OpenFile, name: string, csv: string | Uint8Array, what: string): Promise<boolean> {
    if (this.folderTaken) return false;
    const r = await this.writeBeside(f, name, typeof csv === "string" ? new TextEncoder().encode(csv) : csv, what);
    if (!r.ok) this.d.toastError(r.words);
    return r.ok;
  }
  /** A new file of any kind beside a table. A name that is taken gets a number: nothing is ever written over. */
  async writeBeside(f: OpenFile, name: string, bytes: Uint8Array, what: string): Promise<{ ok: true; name: string } | { ok: false; words: string }> {
    const folder = folderOf(f.path);
    for (let n = 1; n <= 50; n++) {
      const as = another(name, n), r = await writeNew(this.d.disk, joinPath(folder, as), bytes);
      if (r.ok) { if (isTablePath(as)) this.d.toast(`Saved as ${as}`, "Open it", () => { void this.open(joinPath(folder, as)); }); else this.d.toast(`Saved as ${as}`); return { ok: true, name: as }; }
      if (r.why !== "exists") return { ok: false, words: copyFailure(as, r) };
    }
    return { ok: false, words: `There are many ${what} with this name already. Remove some and try again.` };
  }

  scrolled(top: number, left: number): void {
    const f = this.front, v = this.view();
    if (!f || !v || (v.top === top && v.left === left)) return;
    v.top = Math.round(top); v.left = Math.round(left);
    this.note(f);
  }

  // ---------------------------------------------------------------------------------------------- typing

  canType(f = this.front): boolean { return !!f && f.status === "ready" && !f.readOnly; }

  type(row: number, col: number, text: string): void { this.typeAll([{ row, col, text }]); }
  /** Several cells as one step: what was pasted, or emptied. By the places on screen; rows past the last one are new. */
  typeAll(cells: readonly { row: number; col: number; text: string }[]): void {
    const f = this.front, v = this.view();
    if (!f || !v || !this.canType(f)) return;
    const free = cells.filter((c) => canHold(v.shown, c.row, c.col));
    if (!free.length && cells.length) { this.d.toast(cells.some((c) => v.shown.joined?.(c.row, c.col)) ? "This cell is joined with others in Excel. Type in the first of them." : cells.every((c) => v.shown.columns[c.col]?.work) ? "This column is worked out from others, so it cannot be typed over." : "A formula works this cell out, so it cannot be typed over."); return; }
    const { columns } = v.shown, wide = free.reduce((n, c) => Math.max(n, c.col + 1), 0);
    let put = free, names: string[] | undefined;
    if (f.made && free.length > 1 && !holdsAnything(v.shown)) {
      // A whole table pasted into an empty one brings its names along.
      const lines: string[][] = [], top = least(free.map((c) => c.row)), side = least(free.map((c) => c.col));
      for (const c of free) { lines[c.row - top] ??= []; lines[c.row - top][c.col - side] = c.text; }
      const made = pastedTable(Array.from(lines, (l) => Array.from(l ?? [], (t) => t ?? "")));
      if (made && made.columns.length > 1) { names = [...made.columns]; put = made.rows.flatMap((r, row) => r.map((text, col) => ({ row, col, text }))); }
    }
    if (!names && wide > columns.length) {
      if (f.table?.kind === "csv" && v.base.whole && wide <= 200) names = Array.from({ length: wide }, (_, i) => (columns[i] ? (columns[i].unnamed ? "" : columns[i].name) : f.made ? "" : `Column ${i + 1}`));
      else this.d.toast("This table has no more columns, so what did not fit was left out.");
    }
    if (f.edits.typeAt(f.sheet, put, names)) { this.redraw(f); this.typed(f); }
  }
  /** The same, said in a line with Undo: for a change that takes something away from where the person looks. False when nothing changed. */
  typeSaid(cells: readonly { row: number; col: number; text: string }[], words: string): boolean {
    const f = this.front, was = f?.edits.last;
    this.typeAll(cells);
    if (!f || f.edits.last === was) return false;
    this.done(f, words);
    return true;
  }
  /** An empty row at the end. Says which one it is, so the view can go there. */
  addRow(): number | null {
    const f = this.front, v = this.view();
    if (!f || !v || !this.canType(f)) return null;
    const row = v.shown.rows;
    if (!f.edits.typeAt(f.sheet, [{ row, col: 0, text: "" }])) return null;
    this.redraw(f);
    this.typed(f);
    return row;
  }

  // ---------------------------------------------------------------------------------------------- rows and columns

  /**
   * Changes which rows and columns a sheet has, once the file says that it can: a workbook may have formulas, charts or comments that
   * would be spoilt. `next` is worked out again after that answer, for the person may have typed on meanwhile.
   */
  private async reshape(next: (e: Edits, sheet: number) => { shape: Shape; at: { row: number; col: number }; typed?: Typed[] } | null): Promise<boolean> {
    const f = this.front, v = this.view();
    if (!f?.table || !v || !this.canType(f) || f.checking) return false;
    const sheet = f.sheet, first = next(f.edits, sheet);
    if (!first || !(await this.allows(f, v, first.shape))) return false;
    const now = next(f.edits, sheet);
    if (!now || !this.files.includes(f) || !f.edits.reshape(sheet, now.shape, now.at, now.typed)) { this.tell(); return false; }
    this.redraw(f);
    this.typed(f);
    return true;
  }
  /** Whether the file can have these rows and columns. When it cannot, the person is told why. */
  private async allows(f: OpenFile, v: SheetView, shape: Shape): Promise<boolean> {
    const change = f.edits.change(f.sheet, { ...f.edits.shape(f.sheet), ...shape }, true);
    if (!change || !f.table?.refuses) return true;
    f.checking = true;
    this.tell();
    let words: string | null;
    try { words = await f.table.refuses({ ...change, cells: [] }); } catch (e) { words = e instanceof Error ? e.message : String(e); } finally { f.checking = false; }
    if (words !== null) f.refused = { words, copy: f.table.kind === "xlsx" && v.base.whole && !!f.path };
    this.tell();
    return words === null;
  }
  /** Takes rows out, by their places on screen. */
  async removeRows(places: readonly number[]): Promise<boolean> {
    const f = this.front;
    if (!f || !places.length) return false;
    const all = rowsIn(f.edits.rows(f.sheet)), rows = new Set(places.map((p) => all[p]).filter((r) => r !== undefined));
    if (!rows.size) return false;
    if (!(await this.reshape((e, sheet) => ({ shape: { rows: e.without(sheet, rows) }, at: { row: least(rows), col: 0 } })))) return false;
    this.done(f, `Removed ${count(rows.size, "row")}`);
    return true;
  }
  /**
   * Puts an empty row beside another. Says which one it is. `like`: the columns the rows stand in groups by. The new row starts with what
   * the row beside it says there, in the same step, so it stands in that group and not among the rows with nothing in them.
   */
  async insertRow(place: number, below: boolean, like: readonly number[] = []): Promise<number | null> {
    const f = this.front, v = this.view();
    if (!f || !v) return null;
    const { shown } = v, beside = f.edits.rowAt(f.sheet, place), own = like.filter((c) => shown.columns[c] && !shown.columns[c].work && canHold(shown, place, c));
    const says = own.map((col) => ({ col, text: shown.text(place, col) })).filter((x) => x.text !== "");
    /** What the table or a formula works out can't be put there by hand. */
    const works = like.find((c) => shown.columns[c] && !own.includes(c) && shown.text(place, c) !== "");
    let row = -1;
    if (!(await this.reshape((e, sheet) => { const made = e.with(sheet, { row: beside, below }), columns = e.columns(sheet); ({ row } = made); return { shape: { rows: made.rows }, at: { row, col: 0 }, typed: says.map(({ col, text }) => ({ sheet, row: made.row, col: columns[col].col, text })) }; }))) return null;
    const at = f.edits.placeOf(f.sheet, row), old = f.edits.placeOf(f.sheet, beside);
    // In a table that is in another order, or shows only some rows, it still comes right beside the row it was asked at.
    const rows = v.rows.filter((r) => r !== at), i = rows.indexOf(old);
    v.rows = i < 0 ? v.rows : [...rows.slice(0, i + (below ? 1 : 0)), at, ...rows.slice(i + (below ? 1 : 0))];
    this.tell();
    if (works !== undefined) this.said(`${shown.columns[works].name || "The group"} is worked out, so the new row moves to its group once there is something to work with`);
    return at;
  }
  /** The same rows once more, under the last of them and in the same order, as one step. By their places on screen; says where the first one is. */
  async duplicateRows(places: readonly number[]): Promise<number | null> {
    const f = this.front, v = this.view(), last = places.at(-1);
    if (!f || !v || last === undefined) return null;
    const { shown } = v, beside = f.edits.rowAt(f.sheet, last);
    // A column that works itself out does so in the new rows too. The formulas of a workbook are not written anew: what they come to is.
    let first = -1, figures = false;
    const says = places.map((p) => shown.columns.map((c, col) => { if (c.work) return ""; if (shown.formula(p, col) !== null) figures = true; return shown.text(p, col); }));
    if (!(await this.reshape((e, sheet) => {
      const made = e.under(sheet, beside, places.length), columns = e.columns(sheet);
      ({ first } = made);
      return { shape: { rows: made.rows }, at: { row: first, col: 0 }, typed: says.flatMap((line, i) => line.flatMap((text, k) => (text ? [{ sheet, row: made.first + i, col: columns[k].col, text }] : []))) };
    }))) return null;
    const at = f.edits.placeOf(f.sheet, first), old = f.edits.placeOf(f.sheet, beside), mine = (r: number): boolean => r >= at && r < at + places.length;
    // In a table that is in another order, or shows only some rows, they still come right under the ones they were made from.
    const rows = v.rows.filter((r) => !mine(r)), i = rows.indexOf(old);
    if (i >= 0) v.rows = [...rows.slice(0, i + 1), ...places.map((_, k) => at + k), ...rows.slice(i + 1)];
    this.tell();
    if (figures) this.done(f, `Duplicated ${count(places.length, "row")}, with results in place of formulas`);
    return at;
  }
  async renameColumn(col: number, name: string): Promise<boolean> {
    const said = name.replace(/\s+/g, " ").trim(), column = this.view()?.shown.columns[col];
    if (!column || !said || (said === column.name && !column.unnamed)) return false;
    const id = this.front?.edits.columns(this.front.sheet)[col]?.col;
    return this.reshape((e, sheet) => ({ shape: { columns: e.columns(sheet).map((c) => (c.col === id ? { ...c, name: said } : c)) }, at: { row: 0, col: id ?? 0 } }));
  }
  /** A column at the end. Says which one it is, so that it can be named. */
  async addColumn(): Promise<number | null> {
    const f = this.front, v = this.view();
    if (!f || !v) return null;
    if (v.shown.columns.length >= 200) { this.d.toast("Tables opens up to 200 columns, so no more can be added here."); return null; }
    const id = f.edits.newColumn(f.sheet), names = new Set(v.shown.columns.map((c) => c.name));
    // A file's own columns all have names, so a new one starts with one; in a new table it waits for it.
    let n = v.shown.columns.length + 1;
    while (names.has(`Column ${n}`)) n++;
    if (!(await this.reshape((e, sheet) => ({ shape: { columns: [...e.columns(sheet), { col: id, name: f.made ? "" : `Column ${n}` }] }, at: { row: 0, col: id } })))) return null;
    return (this.view(f)?.shown.columns.length ?? 0) - 1;
  }
  /**
   * A column that works itself out, at the end, or in place of how column `at` does. The work names columns by their places; one step,
   * taken back whole. Says which column it is.
   */
  async workOut(name: string, work: Work, at?: number): Promise<number | null> {
    const f = this.front, v = this.view();
    if (!f || !v) return null;
    if (at === undefined && v.shown.columns.length >= 200) { this.d.toast("Tables opens up to 200 columns, so no more can be added here."); return null; }
    const ids = f.edits.columns(f.sheet).map((c) => c.col), id = at === undefined ? f.edits.newColumn(f.sheet) : ids[at], one = { col: id, name, work: workTo(work, (c) => ids[c]) };
    if (!(await this.reshape((e, sheet) => ({ shape: { columns: at === undefined ? [...e.columns(sheet), one] : e.columns(sheet).map((c) => (c.col === id ? one : c)) }, at: { row: 0, col: id } })))) return null;
    return f.edits.columns(f.sheet).findIndex((c) => c.col === id);
  }
  /** Whether this file takes columns at all, asked before the person chooses which: a workbook may not. */
  async takesColumns(): Promise<boolean> {
    const f = this.front, v = this.view();
    if (!f || !v || !this.canType(f) || f.checking) return false;
    return this.allows(f, v, { columns: [...f.edits.columns(f.sheet), { col: f.edits.newColumn(f.sheet), name: "New" }] });
  }
  /**
   * Columns that come filled, from another table, as one step. `text` goes by the rows as they stand now. Says which is the first of
   * them. A long table is worked through in small steps, and nothing is changed before the last one.
   */
  async bringColumns(names: readonly string[], text: (row: number, i: number) => string, said: { words: string; lost: number } = { words: `Added ${count(names.length, "column")}`, lost: 0 }): Promise<number | null> {
    const f = this.front, v = this.view();
    if (!f || !v || !names.length || !this.canType(f) || f.checking) return null;
    if (v.shown.columns.length + names.length > 200) { this.d.toast("Tables opens up to 200 columns, so these can't be added here."); return null; }
    const { sheet } = f, at = v.shown.columns.length, own = v.base.rows, rows = rowsIn(f.edits.rows(sheet)), typed: Typed[] = [], work = new Turns();
    const columns = names.map((name) => ({ col: f.edits.newColumn(sheet), name, cells: new Array<string>(own).fill("") }));
    if (!(await this.allows(f, v, { columns: [...f.edits.columns(sheet), ...columns] }))) return null;
    for (const [place, row] of rows.entries()) {
      if ((place & 255) === 255 && work.due()) await work.rest(0);
      for (const [i, c] of columns.entries()) { const t = text(place, i); if (row < own) c.cells[row] = t; else if (t) typed.push({ sheet, row, col: c.col, text: t }); }
    }
    for (const c of columns) await countFilled(v.base, c.col, c.cells);
    if (!this.files.includes(f) || !f.edits.bring(sheet, columns, typed)) return null;
    this.redraw(f);
    this.typed(f);
    if (!said.lost) { this.done(f, said.words); return at; }
    // The rows without a match have nothing in any of the new columns: the one with the fewest other gaps tells them best.
    const gaps = columns.map((c) => c.cells.reduce((n, t) => (t ? n : n + 1), 0)), { col } = columns[gaps.indexOf(Math.min(...gaps))];
    this.d.toast(`${said.words}. ${count(said.lost, "row")} found no match.`, said.lost === 1 ? "Show it" : "Show them", () => {
      const now = this.files.includes(f) ? f.edits.columns(sheet).findIndex((c) => c.col === col) : -1;
      if (now < 0) return;
      this.show(f);
      void this.setSheet(sheet, f).then(() => { const to = this.view(f); if (to) this.setOnly([...to.only.filter((x) => x.column !== now), { column: now, is: "empty" }]); });
    });
    return at;
  }
  async removeColumn(col: number): Promise<boolean> {
    const f = this.front, column = this.view()?.shown.columns[col], id = f?.edits.columns(f.sheet)[col]?.col;
    if (!f || !column || id === undefined || (this.view()?.shown.columns.length ?? 0) < 2) return false;
    const kept = keptBy(this.view()?.shown.columns ?? [], col);
    if (!(await this.reshape((e, sheet) => ({ shape: { columns: e.columns(sheet).filter((c) => c.col !== id) }, at: { row: 0, col: id } })))) return false;
    this.done(f, `Removed ${column.unnamed ? "the column" : `the column ${column.name}`}${kept}`);
    return true;
  }
  /** A fix of "Tidy up" (Tidy.tsx), as one step. Its rows and columns are places on screen. False when nothing changed; the file may have refused, and says why. */
  async tidy(fix: Fix): Promise<boolean> {
    const f = this.front;
    if (!f || !this.canType(f)) return false;
    const { edits, sheet } = f;
    if (fix.is === "cells") { if (!edits.typeAt(sheet, fix.cells)) return false; this.redraw(f); this.typed(f); return true; }
    if (fix.is === "columns") { const gone = new Set(fix.columns.map((c) => edits.columns(sheet)[c]?.col)); return this.reshape((e) => ({ shape: { columns: e.columns(sheet).filter((c) => !gone.has(c.col)) }, at: { row: 0, col: [...gone][0] ?? 0 } })); }
    const all = rowsIn(edits.rows(sheet)), gone = new Set(fix.rows.map((place) => all[place]));
    return this.reshape((e) => ({ shape: { rows: runsOf(rowsIn(e.rows(sheet)).filter((r) => !gone.has(r))) }, at: { row: all[fix.rows[0]] ?? 0, col: 0 } }));
  }
  /** Says that something of how a view looks went away, with a way back. What is in the cells has `typeSaid`. */
  offer(words: string, back: () => void): void { this.d.toast(words, "Undo", back); }
  private done(f: OpenFile, words: string): void {
    const at = f.edits.mark();
    const step = f.edits.last;
    this.d.toast(words, "Undo", () => {
      if (!this.files.includes(f)) { this.d.toast(`${f.name} is closed, so nothing was changed.`); return; }
      this.show(f);
      if (f.edits.is(at)) void this.undo();
      else this.d.toast(f.edits.tookBack(step) ? "That is already undone." : "There are newer changes. Use Undo in the menu to go back step by step.");
    });
  }
  /** The person read why it could not be done. */
  understood(): void { if (this.front) { this.front.refused = null; this.tell(); } }
  /** The sheet as it reads now in a CSV file of its own, where rows and columns are free. The person goes on in it. */
  async copyAsCsv(f = this.front, v = this.view(f)): Promise<boolean> {
    if (!f || !v || this.folderTaken) return false;
    const sheets = f.table?.sheets ?? [], sheet = sheets.length > 1 ? `, ${sheets[f.sheet]?.name ?? ""}` : "", name = `${fileNameOf(`${f.name.replace(/\.[a-z]+$/i, "")}${sheet}`)}.csv`, folder = folderOf(f.path);
    let bytes: Uint8Array;
    try { bytes = csvBytes(v.shown); } catch (e) { this.d.toastError(e instanceof Error ? e.message : String(e)); return false; }
    for (let n = 1; n <= 50; n++) {
      const as = another(name, n), r = await writeNew(this.d.disk, joinPath(folder, as), bytes);
      if (r.ok) { f.refused = null; await this.saved.carry(f, joinPath(folder, as), f.sheet); await this.open(joinPath(folder, as)); this.d.toast(`Saved as ${as}. You are in the copy now.`); return true; }
      if (r.why !== "exists") { this.d.toastError(copyFailure(as, r)); return false; }
    }
    this.d.toastError("There are many copies with this name already. Remove some and try again.");
    return false;
  }

  undo(): Promise<{ row: number; col: number } | null> { return this.step((e) => e.undo()); }
  redo(): Promise<{ row: number; col: number } | null> { return this.step((e) => e.redo()); }
  private async step(go: (e: Edits) => { sheet: number; row: number; col: number } | null): Promise<{ row: number; col: number } | null> {
    const f = this.front, at = f && f.status === "ready" ? go(f.edits) : null;
    if (!f || !at) return null;
    this.redraw(f);
    this.typed(f);
    if (at.sheet !== f.sheet) await this.setSheet(at.sheet, f);
    // The cell is shown even where a condition or a word had left its row out.
    this.bring(at.row, f.sheets.get(at.sheet));
    return at;
  }
  /** Puts a row on screen that a condition or a word had left out. */
  bring(row: number, v = this.view()): void { if (v && row < v.shown.rows && !v.rows.includes(row)) { v.rows = order(v.shown, [...v.rows, row].sort((a, b) => a - b), v.sort); this.tell(); } }
  /** Takes back everything that is not saved. It is one step: Undo brings it all again. */
  leaveChanges(): void {
    const f = this.front, n = f ? this.unsaved(f) : 0;
    if (!f || !n || !f.edits.leave()) return;
    f.notice = null;
    this.redraw(f);
    this.typed(f);
    this.d.toast(`Took back ${count(n, "change")}`, "Undo", () => { if (this.files.includes(f)) { this.show(f); void this.undo(); } });
  }

  private redraw(f: OpenFile): void {
    for (const [i, v] of f.sheets) {
      const had = v.shown.rows, shape = f.edits.shape(i), was = v.shape, before = v.shown;
      v.shown = withChanges(v.base, f.edits.changed(i));
      const { rows } = v.shown;
      if (shape !== was) { v.shape = shape; const to = this.follow(v, was, had, before.columns.length, before); if (to) this.saved.follow(f, i, before, v.shown, to); } else if (rows !== had) v.rows = [...v.rows.filter((r) => r < rows), ...all(rows).slice(had)];
      if (f.made || shape?.columns !== was?.columns) this.calmly(`starters:${f.id}:${i}`, rows <= QUICK_ROWS ? 60 : 300, () => { v.starters = holdsAnything(v.shown) ? starters(v.shown) : []; this.tell(); });
      if (!v.asked) continue;
      const again = () => { const chosen = v.chosen; this.reckon(v); if (chosen && !v.chosen) this.arrange(v); };
      if (rows <= QUICK_ROWS) again(); else this.calmly(`reckon:${f.id}:${i}`, 250, () => { again(); this.tell(); });
    }
  }
  /** Rows or columns came or went: the rows on screen, the order, the conditions and the question go by their places, which moved. Says where a column is now, when they did. */
  private follow(v: SheetView, was: Shape | undefined, had: number, wide: number, before: FileSheet): ((col: number) => number) | undefined {
    const { base } = v, now = v.shape, numbers = (s: Shape | undefined, n: number): Int32Array => rowsIn(s?.rows ?? [[0, n]]);
    if (was?.rows !== now?.rows || v.shown.rows !== had) {
      const old = numbers(was, had), next = numbers(now, v.shown.rows), place = new Map<number, number>();
      next.forEach((r, i) => { place.set(r, i); });
      const shown = v.rows.map((r) => place.get(old[r]) ?? -1).filter((r) => r >= 0), there = new Set(old), come: number[] = [];
      next.forEach((r, i) => { if (!there.has(r)) come.push(i); });
      if (come.length > 50) { v.rows = shown; this.arrange(v); } else {
        for (const p of come) { const above = shown.indexOf(p - 1), below = above < 0 ? shown.indexOf(p + 1) : -1; shown.splice(above >= 0 ? above + 1 : below >= 0 ? below : shown.length, 0, p); }
        v.rows = shown;
      }
    }
    if (was?.columns === now?.columns) return undefined;
    const own = base.columns.map((_, i) => i), old = was?.columns?.map((c) => c.col) ?? own.slice(0, wide), next = now?.columns?.map((c) => c.col) ?? own, to = (c: number): number => next.indexOf(old[c]);
    v.sort = sortTo(v.sort, to);
    if (v.before.sort) v.before.sort = sortTo(v.before.sort, to);
    // The questions before this one speak of columns by where they stood.
    v.past = []; v.turn = "";
    v.widths = next.map((id) => v.widths[old.indexOf(id)]);
    v.look = renamed(v.look, before, v.shown, to);
    const kept = v.only.length;
    v.only = filtersTo(v.only, to); v.hand = filtersTo(v.hand, to); v.was = filtersTo(v.was, to);
    const asked = v.asked && questionTo(v.asked, to);
    // A question about a column that is gone says nothing any more.
    if (v.asked && !asked) { Object.assign(v, { asked: null, only: v.was, hand: v.was, was: [], chosen: null, byModel: undefined, answer: null, talk: { words: "" }, before: {} }); this.arrange(v); }
    else { v.asked = asked; if (v.only.length !== kept) { this.reckon(v); this.arrange(v); } }
    return to;
  }
  /** After the changes changed: the screen now, the storage in a moment. */
  private typed(f: OpenFile): void {
    if (f.notice?.kind === "back" || (f.notice?.kind === "failed" && !this.unsaved(f))) f.notice = null;
    if (f.path || f.made) this.later(`draft:${f.id}`, this.d.settleMs ?? 500, () => { void this.store(f).then((kept) => this.saysKept(f, kept)); });
    this.tell();
  }
  /** Files whose changes this device can't keep, once the person was told. */
  private notKept = new WeakSet<OpenFile>();
  /** A crash or a quit would lose them without a question, so it is said when it begins to be so. */
  private saysKept(f: OpenFile, kept: boolean): void {
    if (kept) { this.notKept.delete(f); return; }
    if (this.notKept.has(f) || !this.files.includes(f) || !this.unsaved(f)) return;
    this.notKept.add(f);
    this.d.toastError(`Your changes to ${f.name} can't be kept for later. Save them before you close Mini.`);
  }

  /** Mini was away and answers again: what could not be kept meanwhile is kept now, though nothing more is typed. */
  keepAgain(): void {
    for (const f of this.files) if (this.notKept.has(f) && this.unsaved(f)) void this.store(f).then((kept) => { if (kept) this.notKept.delete(f); });
  }

  private draftOf(f: OpenFile): Draft | null {
    const n = f.path && f.status === "ready" ? f.edits.count() : 0;
    if (!n) return null;
    const { cells, rows, shapes } = f.edits.draft(), any = Object.keys(shapes).length > 0;
    const wide = Object.fromEntries(Object.keys(shapes).map((i) => [i, f.edits.savedWidth(Number(i))]));
    return { path: f.path, at: this.now(), ...f.stamp, print: fingerprint(f.bytes), rows, cells, ...(any ? { shapes, wide } : {}), ...(n !== cells.length ? { n } : {}) };
  }
  /** More cells than this device keeps (keep.ts, MAX_DRAFT_BYTES), known without writing them all down first. */
  private tooMany(f: OpenFile): boolean { return f.edits.weight() * 12 > MAX_DRAFT_BYTES; }
  /** Keeps what is not saved on this device, or forgets it once there is nothing. False when it could not. */
  private store(f: OpenFile): Promise<boolean> {
    clearTimeout(this.waits.get(`draft:${f.id}`));
    this.waits.delete(`draft:${f.id}`);
    if (f.made) {
      const m = this.madeOf(f);
      return (m ? this.d.keep.keepMade(m) : this.d.keep.dropMade(f.made.key)).then((kept) => kept !== false, () => false); // the next change tries again
    }
    this.note(f);
    if (this.tooMany(f)) return Promise.resolve(false);
    const d = this.draftOf(f);
    return (d ? this.d.keep.keepDraft(d) : this.d.keep.dropDraft(f.path)).then((kept) => kept !== false, () => false); // the next change tries again
  }
  /** Remembers the file and where the person is in it. */
  private note(f: OpenFile): void {
    if (!f.path || f.status !== "ready") return;
    this.later(`note:${f.id}`, this.d.settleMs ?? 500, () => { void this.d.keep.remember(this.recentOf(f)).catch(() => { /* a list of recent files is not worth a word */ }); });
  }
  private recentOf(f: OpenFile): Recent {
    const places: Record<string, SheetPlace> = { ...this.places.get(f) };
    for (const [i, v] of f.sheets) { const ask = packAsk(v.shown, v); places[i] = { sort: v.sort, words: v.words, top: v.top, left: v.left, ...(ask ? { ask } : {}), ...(packLook(v.look) ? { look: v.look } : {}), ...(v.saved ? { saved: v.saved } : {}) }; }
    const unsaved = this.unsaved(f) || (this.aside.has(f) ? changesOf(this.aside.get(f) as Draft) : 0);
    return { path: f.path, at: f.usedAt, sheet: f.sheet, places, ...(unsaved ? { unsaved } : {}) };
  }
  /** Everything that waits is written now: the view is about to go. */
  flush(): void {
    this.finish?.();
    for (const f of this.files) {
      if ((!f.path && !f.made) || f.status !== "ready") continue;
      if (this.waits.has(`draft:${f.id}`) || this.notKept.has(f)) void this.store(f).then((kept) => { if (kept) this.notKept.delete(f); });
      if (this.waits.has(`note:${f.id}`)) { clearTimeout(this.waits.get(`note:${f.id}`)); this.waits.delete(`note:${f.id}`); void this.d.keep.remember(this.recentOf(f)).catch(() => {}); }
    }
  }

  // ---------------------------------------------------------------------------------------------- saving

  async save(f = this.front): Promise<boolean> {
    if (!f?.table || f.made || !this.canType(f) || f.saving || !this.unsaved(f)) return false;
    if (this.folderTaken) return false; // the line on screen says why
    const n = this.unsaved(f), mark = f.edits.mark();
    f.saving = true;
    if (f.notice?.kind === "failed" || f.notice?.kind === "back") f.notice = null;
    this.tell();
    try {
      let next: Uint8Array;
      try { next = await f.table.save(f.edits.changes()); } catch (e) {
        f.notice = { kind: "failed", failure: saveFailure(f.name, { ok: false, why: "other", error: e, untouched: true }, n) };
        return false;
      }
      const r = await replaceFile(this.d.disk, f.path, f.bytes, next);
      if (!r.ok) {
        f.notice = r.why === "changed" ? { kind: "changed" } : { kind: "failed", failure: saveFailure(f.name, r, n) };
        return false;
      }
      const before = f.bytes, was = f.edits.wasSaved(mark);
      Object.assign(f, { bytes: next, stamp: r.stamp, notice: this.aside.has(f) ? f.notice : null });
      void this.store(f);
      this.d.toast(`Saved ${f.name}${savedAs(f)}`, "Undo", () => { void this.unsave(f, next, before, was); });
      return true;
    } finally { f.saving = false; this.tell(); }
  }

  /** Puts the bytes from before a save back, while the file still is what that save wrote. The changes are then unsaved again. */
  private async unsave(f: OpenFile, saved: Uint8Array, before: Uint8Array, was: Mark): Promise<void> {
    if (f.saving) return;
    f.saving = true;
    this.tell();
    const r = f.bytes === saved ? await replaceFile(this.d.disk, f.path, saved, before) : ({ ok: false, why: "changed", untouched: true } as const);
    f.saving = false;
    if (r.ok) {
      f.edits.wasSaved(was);
      Object.assign(f, { bytes: before, stamp: r.stamp });
      void this.store(f);
      const n = this.unsaved(f);
      this.d.toast(`${f.name} is as it was before you saved.${n ? ` Your ${count(n, "change")} ${n === 1 ? "is" : "are"} still here.` : ""}`);
    } else this.d.toastError(r.why === "changed" ? `${f.name} changed since you saved it, so it was left as it is.` : saveFailure(f.name, r, 0).title);
    this.tell();
  }

  /** What a copy would hold: the file with everything typed here. Words for the person when it cannot be made. */
  async saveCopy(folder: string, name: string, f = this.front): Promise<{ ok: true; path: string } | { ok: false; words: string }> {
    const table = f?.table;
    if (!f || !table) return { ok: false, words: "There is nothing to copy." };
    const path = joinPath(folder, name);
    let r: Written;
    try { r = await this.writeOut(f, path, async () => { const all = f.edits.changes(); return all.length ? table.save(all) : f.bytes; }); } catch (e) { return { ok: false, words: e instanceof Error ? e.message : String(e) }; }
    if (!r.ok) return { ok: false, words: copyFailure(name, r) };
    // Where this file cannot be saved into, the person goes on in the copy, which has their changes. Otherwise they stay where they are.
    if (f.readOnly || f.notice?.kind === "changed" || f.notice?.kind === "failed") {
      const at = this.recentOf(f);
      if (f.path) { f.edits.leave(); void this.store(f); }
      await this.d.keep.remember({ ...at, path, at: this.now(), unsaved: 0 }).catch(() => {});
      await this.saved.carry(f, path);
      this.drop(f);
      await this.open(path);
      this.d.toast(`Saved as ${name}. You are in the copy now.`);
    } else this.d.toast(`Saved a copy as ${name}`, "Open copy", () => { void this.open(path); });
    return { ok: true, path };
  }

  // ---------------------------------------------------------------------------------------------- the file on disk

  /** Looks whether the file on disk is still the one shown here: another app may have saved it. */
  async look(f = this.front): Promise<void> {
    if (!f?.path || f.status !== "ready" || f.saving || this.folderTaken) return;
    try {
      const st = await this.d.disk.stat(f.path);
      if (!this.files.includes(f) || f.saving || !st.exists || (st.kind === "file" && st.size === f.stamp.size && st.mtime === f.stamp.mtime)) return;
      const bytes = await readAll(this.d.disk, f.path);
      if (!this.files.includes(f) || f.saving) return;
      if (f === this.front) this.finish?.();
      if (same(bytes, f.bytes)) {
        f.stamp = { size: bytes.length, mtime: st.mtime };
        // Whoever changed it took that back: there is nothing to choose any more.
        if (f.notice?.kind === "changed") { f.notice = this.waitingIn(f); this.tell(); }
        return;
      }
      if (f === this.front) this.leaving?.();
      if (this.unsaved(f)) { f.notice = { kind: "changed" }; this.tell(); return; }
      await this.reload(f);
    } catch { /* a look is not something the person asked for: opening or saving says what is wrong */ }
  }

  /** Shows the file as it is on disk now. Unsaved changes are set aside, not lost. */
  async reload(f = this.front): Promise<void> {
    if (!f?.path) return;
    const fresh: OpenFile = { ...f, status: "opening", progress: 0, notice: null, refused: null, checking: false, sheets: new Map(), sheet: 0, edits: new Edits((i) => fresh.sheets.get(i)?.base, (i) => fresh.sheets.get(i)?.shown) };
    await this.load(fresh, async (signal, onProgress) => {
      const st = await this.d.disk.stat(f.path), bytes = await readAll(this.d.disk, f.path, { signal, onProgress });
      return { bytes, stamp: { size: bytes.length, mtime: st.mtime } };
    });
    if (!this.files.includes(f)) return;
    if (fresh.status !== "ready") { f.notice = { kind: "failed", failure: { title: `${f.name} could not be opened again.`, body: fresh.problem, ways: ["copy"] } }; this.tell(); return; }
    // It is put as the person left it before it takes the place of the old one, so nothing jumps; and what was typed while it was read counts too.
    await this.place(fresh, this.recentOf(f));
    if (!this.files.includes(f)) return;
    // Also what the person began to type while the file was read: a moment later the same place is another row.
    if (f === this.front) { this.leaving?.(); this.finish?.(); }
    const d = this.draftOf(f);
    clearTimeout(this.waits.get(`draft:${f.id}`)); this.waits.delete(`draft:${f.id}`);
    this.files = this.files.map((x) => (x === f ? fresh : x));
    if (this.front === f) this.front = fresh;
    const waiting = this.aside.get(f);
    if (waiting) { this.aside.delete(f); this.aside.set(fresh, waiting); fresh.notice = this.waitingIn(fresh); }
    if (d) await this.setAside(fresh, d);
    this.note(fresh);
    this.tell();
  }
}
