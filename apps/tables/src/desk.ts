// The files open in one Tables view and everything the person does to them: opening, looking, typing, saving. One file is in front;
// the others keep their sheet, order, words and place. A plain observable class, so the view draws from it and the tests drive it
// without one. It owns no words of the start screen and no DOM.
import type { FileSheet, RowSort, TableFile } from "@mini/tables";
import { fingerprint, readAll, replaceFile, same, Stopped, writeNew, type Disk, type Stamp } from "./disk";
import { Edits, type Typed } from "./edits";
import { fitsDraft, type Draft, type Keep, type Recent, type SheetPlace } from "./keep";
import { find, openTable, order, withCells } from "./parts";
import { basename, joinPath, requireTable, wrongKind } from "./policy";
import { copyFailure, count, openFailure, saveFailure, type Failure } from "./words";

export interface SheetView extends SheetPlace {
  /** The sheet as the file had it when it was opened. */
  base: FileSheet;
  /** The sheet as it reads now, with what was typed. */
  shown: FileSheet;
  /** The rows to draw, in order. Typing never moves or hides a row: they are put in order again when the person asks. */
  rows: readonly number[];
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
}

/** Files without unsaved changes kept in memory; the one used longest ago is let go first and is read again when it is wanted. */
const MAX_IDLE = 5;
/** Words are looked for at once in a table up to this long, and after a short rest in a longer one. */
const QUICK_ROWS = 5000;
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

  constructor(private readonly d: DeskDeps) {}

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

  // ---------------------------------------------------------------------------------------------- opening

  find(path: string): OpenFile | undefined { return this.files.find((f) => f.path === path && f.path); }
  view(f: OpenFile | null = this.front): SheetView | undefined { return f?.sheets.get(f.sheet); }
  unsaved(f: OpenFile): number { return f.status === "ready" ? f.edits.unsaved().length : 0; }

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
      await this.place(f, await this.d.keep.recent(path).catch(() => null));
      if (!f.readOnly) await this.bringBack(f);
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

  private add(id: string, path: string, name: string): OpenFile {
    const f: OpenFile = {
      id, path, name, status: "opening", progress: 0, problem: "", readOnly: null, bytes: new Uint8Array(), stamp: { size: 0, mtime: 0 }, table: null,
      sheet: 0, sheets: new Map(), edits: new Edits((i) => f.sheets.get(i)?.base), notice: null, saving: false, usedAt: this.use(),
    };
    this.files.push(f);
    this.show(f);
    return f;
  }

  /** `before` runs with the table read and before it is shown, so it appears where the person left it and does not jump there. */
  private async load(f: OpenFile, read: (signal: AbortSignal, onProgress: (done: number) => void) => Promise<{ bytes: Uint8Array; stamp: Stamp }>, before?: () => Promise<void>): Promise<void> {
    const stop = new AbortController();
    this.stops.set(f, stop);
    try {
      const { bytes, stamp } = await read(stop.signal, (done) => { f.progress = done; this.tell(); });
      if (stop.signal.aborted) throw new Stopped();
      f.progress = null;
      this.tell();
      const table = await openTable(bytes, f.name, { signal: stop.signal, ...(this.d.dayFirst === undefined ? {} : { dayFirst: this.d.dayFirst }) });
      if (stop.signal.aborted) throw new Stopped();
      Object.assign(f, { bytes, stamp, table });
      await this.sheetView(f, 0);
      await before?.();
      if (stop.signal.aborted) throw new Stopped();
      f.status = "ready";
    } catch (e) {
      if (stop.signal.aborted) return; // put away: there is no one to tell
      f.status = "failed";
      f.problem = openFailure(f.name, e);
    } finally { this.stops.delete(f); this.tell(); }
  }

  private async sheetView(f: OpenFile, i: number, at?: SheetPlace): Promise<SheetView | undefined> {
    const have = f.sheets.get(i);
    if (have || !f.table?.sheets[i]) return have;
    const base = await f.table.sheet(i);
    const again = f.sheets.get(i);
    if (again) return again;
    const v: SheetView = { base, shown: base, rows: [], sort: null, words: "", top: 0, left: 0, ...at };
    if (v.sort && v.sort.column >= base.columns.length) v.sort = null;
    f.sheets.set(i, v);
    this.arrange(v);
    return v;
  }

  /** Back to the sheet, the order, the words and the place the file was left at. */
  private async place(f: OpenFile, last: Recent | null): Promise<void> {
    for (const [i, at] of Object.entries(last?.places ?? {})) {
      const n = Number(i), v = f.sheets.get(n);
      if (v) { Object.assign(v, at); if (v.sort && v.sort.column >= v.base.columns.length) v.sort = null; this.arrange(v); }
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
    if (d && !f.edits.canUndo && await this.apply(f, d)) f.notice = { kind: "back", cells: d.cells.length };
    if (waiting) { this.aside.set(f, waiting); f.notice = { kind: "aside", cells: waiting.cells.length }; }
    this.tell();
  }
  /** Changes typed into another version of a file, until the person says what to do with them. They are kept apart from new ones. */
  private aside = new Map<OpenFile, Draft>();
  private async setAside(f: OpenFile, d: Draft): Promise<void> {
    this.aside.set(f, d);
    f.notice = { kind: "aside", cells: d.cells.length };
    this.tell();
    if (await this.d.keep.keepDraft(d, "aside").catch(() => false)) await this.d.keep.dropDraft(f.path).catch(() => {});
  }

  private async apply(f: OpenFile, d: Draft): Promise<boolean> {
    const typed: Typed[] = [];
    for (const i of new Set(d.cells.map((c) => c.sheet))) {
      const v = await this.sheetView(f, i).catch(() => undefined);
      if (!v) continue;
      const then = d.rows[i] ?? v.base.rows;
      for (const c of d.cells) {
        if (c.sheet !== i || c.col >= v.base.columns.length) continue;
        const row = c.row >= then ? v.shown.rows + (c.row - then) : c.row;
        if ((row < v.base.rows || c.row >= then) && !(row < v.base.rows && v.base.formula(row, c.col) !== null)) typed.push({ ...c, row });
      }
    }
    if (!f.edits.type(typed)) return false;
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

  show(f: OpenFile | null): void {
    if (f !== this.front) this.flush(); // the list of recent files is read right after
    this.front = f;
    if (f) f.usedAt = this.use();
    const idle = this.files.filter((x) => x !== f && x.status !== "opening" && !x.saving && !this.unsaved(x) && !this.aside.has(x)).sort((a, b) => b.usedAt - a.usedAt);
    for (const old of idle.slice(MAX_IDLE)) this.drop(old);
    this.tell();
  }
  /** Would closing this file lose changes that cannot be kept for later? */
  wouldLose(f: OpenFile): boolean { const d = this.draftOf(f); return !!d && !fitsDraft(d); }

  /** Puts a file away. Unsaved changes are kept on this device and come back when it is opened again. */
  close(f = this.front, how: { quiet?: boolean } = {}): void {
    if (!f) return;
    const n = this.unsaved(f);
    if (n && f.path && !this.wouldLose(f)) {
      this.store(f);
      if (!how.quiet) this.d.toast(`Your ${count(n, "change")} to ${f.name} ${n === 1 ? "is" : "are"} kept for when you open it again.`);
    } else if (n && f.path) { void this.d.keep.dropDraft(f.path).catch(() => {}); f.edits.leave(); this.note(f); }
    this.flush();
    this.drop(f);
    this.tell();
  }
  private drop(f: OpenFile): void {
    this.stops.get(f)?.abort();
    clearTimeout(this.waits.get(`draft:${f.id}`));
    this.files = this.files.filter((x) => x !== f);
    this.places.delete(f);
    this.aside.delete(f);
    if (this.front === f) this.front = null;
  }

  async setSheet(i: number, f = this.front): Promise<void> {
    if (!f?.table?.sheets[i]) return;
    try {
      await this.sheetView(f, i, this.places.get(f)?.[i]);
      f.sheet = i;
      this.note(f);
    } catch (e) { this.d.toastError(openFailure(f.name, e)); }
    this.tell();
  }

  // ---------------------------------------------------------------------------------------------- looking

  private arrange(v: SheetView): void {
    v.rows = order(v.shown, v.words.trim() ? find(v.shown, v.words) : all(v.shown.rows), v.sort);
  }
  setSort(sort: RowSort | null): void {
    const f = this.front, v = this.view();
    if (!f || !v) return;
    v.sort = sort;
    this.arrange(v);
    this.note(f);
    this.tell();
  }
  setWords(words: string): void {
    const f = this.front, v = this.view();
    if (!f || !v || v.words === words) return;
    v.words = words;
    const go = () => { this.arrange(v); this.note(f); this.tell(); };
    if (v.shown.rows <= QUICK_ROWS) go(); else { this.later("words", 150, go); this.tell(); }
  }
  scrolled(top: number, left: number): void {
    const f = this.front, v = this.view();
    if (!f || !v || (v.top === top && v.left === left)) return;
    v.top = Math.round(top); v.left = Math.round(left);
    this.note(f);
  }

  // ---------------------------------------------------------------------------------------------- typing

  canType(f = this.front): boolean { return !!f && f.status === "ready" && !f.readOnly; }

  type(row: number, col: number, text: string): void {
    const f = this.front, v = this.view();
    if (!f || !v || !this.canType(f)) return;
    if (row < v.base.rows && v.base.formula(row, col) !== null) { this.d.toast("A formula works this cell out, so it cannot be typed over."); return; }
    if (f.edits.type([{ sheet: f.sheet, row, col, text }])) { this.redraw(f); this.typed(f); }
  }
  /** An empty row at the end. Says which one it is, so the view can go there. */
  addRow(): number | null {
    const f = this.front, v = this.view();
    if (!f || !v || !this.canType(f)) return null;
    const row = v.shown.rows;
    if (!f.edits.type([{ sheet: f.sheet, row, col: 0, text: "" }])) return null;
    this.redraw(f);
    this.typed(f);
    return row;
  }
  undo(): Promise<{ row: number; col: number } | null> { return this.step((e) => e.undo()); }
  redo(): Promise<{ row: number; col: number } | null> { return this.step((e) => e.redo()); }
  private async step(go: (e: Edits) => { sheet: number; row: number; col: number } | null): Promise<{ row: number; col: number } | null> {
    const f = this.front, at = f && f.status === "ready" ? go(f.edits) : null;
    if (!f || !at) return null;
    this.redraw(f);
    this.typed(f);
    if (at.sheet !== f.sheet) await this.setSheet(at.sheet, f);
    return at;
  }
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
      const had = v.shown.rows;
      v.shown = withCells(v.base, f.edits.cells(i));
      const { rows } = v.shown;
      if (rows !== had) v.rows = [...v.rows.filter((r) => r < rows), ...all(rows).slice(had)];
    }
  }
  /** After the changes changed: the screen now, the storage in a moment. */
  private typed(f: OpenFile): void {
    if (f.notice?.kind === "back" || (f.notice?.kind === "failed" && !this.unsaved(f))) f.notice = null;
    if (f.path) this.later(`draft:${f.id}`, this.d.settleMs ?? 500, () => this.store(f));
    this.tell();
  }

  private draftOf(f: OpenFile): Draft | null {
    const cells = f.path && f.status === "ready" ? f.edits.unsaved() : [];
    if (!cells.length) return null;
    const rows: Record<string, number> = {};
    for (const c of cells) rows[c.sheet] = f.sheets.get(c.sheet)?.base.rows ?? 0;
    return { path: f.path, at: this.now(), ...f.stamp, print: fingerprint(f.bytes), rows, cells };
  }
  /** Keeps what is not saved on this device, or forgets it once there is nothing */
  private store(f: OpenFile): void {
    clearTimeout(this.waits.get(`draft:${f.id}`));
    this.waits.delete(`draft:${f.id}`);
    this.note(f);
    const d = this.draftOf(f);
    void (d ? this.d.keep.keepDraft(d) : this.d.keep.dropDraft(f.path)).catch(() => { /* the next change tries again */ });
  }
  /** Remembers the file and where the person is in it. */
  private note(f: OpenFile): void {
    if (!f.path || f.status !== "ready") return;
    this.later(`note:${f.id}`, this.d.settleMs ?? 500, () => { void this.d.keep.remember(this.recentOf(f)).catch(() => { /* a list of recent files is not worth a word */ }); });
  }
  private recentOf(f: OpenFile): Recent {
    const places: Record<string, SheetPlace> = { ...this.places.get(f) };
    for (const [i, v] of f.sheets) places[i] = { sort: v.sort, words: v.words, top: v.top, left: v.left };
    const unsaved = this.unsaved(f) || this.aside.get(f)?.cells.length || 0;
    return { path: f.path, at: f.usedAt, sheet: f.sheet, places, ...(unsaved ? { unsaved } : {}) };
  }
  /** Everything that waits is written now: the view is about to go. */
  flush(): void {
    for (const f of this.files) {
      if (!f.path || f.status !== "ready") continue;
      if (this.waits.has(`draft:${f.id}`)) this.store(f);
      if (this.waits.has(`note:${f.id}`)) { clearTimeout(this.waits.get(`note:${f.id}`)); this.waits.delete(`note:${f.id}`); void this.d.keep.remember(this.recentOf(f)).catch(() => {}); }
    }
  }

  // ---------------------------------------------------------------------------------------------- saving

  async save(f = this.front): Promise<boolean> {
    if (!f?.table || !this.canType(f) || f.saving || !this.unsaved(f)) return false;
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
      this.store(f);
      this.d.toast(`Saved ${f.name}`, "Undo", () => { void this.unsave(f, next, before, was); });
      return true;
    } finally { f.saving = false; this.tell(); }
  }

  /** Puts the bytes from before a save back, while the file still is what that save wrote. The changes are then unsaved again. */
  private async unsave(f: OpenFile, saved: Uint8Array, before: Uint8Array, was: ReturnType<Edits["mark"]>): Promise<void> {
    if (f.saving) return;
    f.saving = true;
    this.tell();
    const r = f.bytes === saved ? await replaceFile(this.d.disk, f.path, saved, before) : ({ ok: false, why: "changed", untouched: true } as const);
    f.saving = false;
    if (r.ok) {
      f.edits.wasSaved(was);
      Object.assign(f, { bytes: before, stamp: r.stamp });
      this.store(f);
      const n = this.unsaved(f);
      this.d.toast(`${f.name} is as it was before you saved.${n ? ` Your ${count(n, "change")} ${n === 1 ? "is" : "are"} still here.` : ""}`);
    } else this.d.toastError(r.why === "changed" ? `${f.name} changed since you saved it, so it was left as it is.` : saveFailure(f.name, r, 0).title);
    this.tell();
  }

  /** What a copy would hold: the file with everything typed here. Words for the person when it cannot be made. */
  async saveCopy(folder: string, name: string, f = this.front): Promise<{ ok: true; path: string } | { ok: false; words: string }> {
    if (!f?.table) return { ok: false, words: "There is nothing to copy." };
    const path = joinPath(folder, name);
    let bytes: Uint8Array;
    try { bytes = f.edits.changes().length ? await f.table.save(f.edits.changes()) : f.bytes; } catch (e) { return { ok: false, words: e instanceof Error ? e.message : String(e) }; }
    const r = await writeNew(this.d.disk, path, bytes);
    if (!r.ok) return { ok: false, words: copyFailure(name, r) };
    // Where this file cannot be saved into, the person goes on in the copy, which has their changes. Otherwise they stay where they are.
    if (f.readOnly || f.notice?.kind === "changed" || f.notice?.kind === "failed") {
      const at = this.recentOf(f);
      if (f.path) { f.edits.leave(); this.store(f); }
      await this.d.keep.remember({ ...at, path, at: this.now(), unsaved: 0 }).catch(() => {});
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
      if (same(bytes, f.bytes)) { f.stamp = { size: bytes.length, mtime: st.mtime }; return; }
      if (this.unsaved(f)) { f.notice = { kind: "changed" }; this.tell(); return; }
      await this.reload(f);
    } catch { /* a look is not something the person asked for: opening or saving says what is wrong */ }
  }

  /** Shows the file as it is on disk now. Unsaved changes are set aside, not lost. */
  async reload(f = this.front): Promise<void> {
    if (!f?.path) return;
    const d = this.draftOf(f), at = this.recentOf(f), wasFront = this.front === f;
    const fresh: OpenFile = { ...f, status: "opening", progress: 0, notice: null, sheets: new Map(), sheet: 0, edits: new Edits((i) => fresh.sheets.get(i)?.base) };
    await this.load(fresh, async (signal, onProgress) => {
      const st = await this.d.disk.stat(f.path), bytes = await readAll(this.d.disk, f.path, { signal, onProgress });
      return { bytes, stamp: { size: bytes.length, mtime: st.mtime } };
    });
    if (!this.files.includes(f)) return;
    if (fresh.status !== "ready") { f.notice = { kind: "failed", failure: { title: `${f.name} could not be opened again.`, body: fresh.problem, ways: ["copy"] } }; this.tell(); return; }
    this.files = this.files.map((x) => (x === f ? fresh : x));
    if (wasFront && this.front === f) this.front = fresh;
    await this.place(fresh, at);
    if (d) await this.setAside(fresh, d);
    this.note(fresh);
    this.tell();
  }
}
