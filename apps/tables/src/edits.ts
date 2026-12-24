// What the person typed into one file: every step can be taken back and put again, also past a save, because the file as it was
// opened stays the ground everything is worked out from. Three things follow from the steps: what each sheet shows, what to hand
// `TableFile.save`, and what is not saved yet. Pure.
import type { FileSheet, SheetChanges } from "@mini/tables";

export type Cells = ReadonlyMap<string, string>;
export interface Typed { sheet: number; row: number; col: number; text: string }
interface Step { sheet: number; key: string; before: string | undefined; after: string | undefined }

export const cellKey = (row: number, col: number): string => `${row}:${col}`;
export const cellAt = (key: string): { row: number; col: number } => { const i = key.indexOf(":"); return { row: Number(key.slice(0, i)), col: Number(key.slice(i + 1)) }; };
/** Steps kept to take back. The changes themselves are never dropped. */
const MAX_STEPS = 1000;
const NONE: Cells = new Map();

export class Edits {
  private now = new Map<number, Map<string, string>>();
  private saved = new Map<number, Cells>();
  private done: Step[][] = [];
  private undone: Step[][] = [];

  /** `base` is the sheet as the file has it. It is asked only for sheets that were read. */
  constructor(private readonly base: (sheet: number) => FileSheet | undefined) {}

  /** What a sheet shows over the file, by `cellKey`. */
  cells(sheet: number): Cells { return this.now.get(sheet) ?? NONE; }
  get canUndo(): boolean { return this.done.length > 0; }
  get canRedo(): boolean { return this.undone.length > 0; }

  private original(sheet: number, key: string): string {
    const at = cellAt(key), base = this.base(sheet);
    return base && at.row < base.rows ? base.text(at.row, at.col) : "";
  }
  private put(sheet: number, key: string, text: string | undefined): void {
    const cells = new Map(this.cells(sheet));
    if (text === undefined) cells.delete(key); else cells.set(key, text);
    this.now.set(sheet, cells);
  }

  /** One step of the person's: any number of cells, taken back together. False when nothing is different. */
  type(typed: readonly Typed[]): boolean {
    const step: Step[] = [];
    for (const t of typed) {
      const key = cellKey(t.row, t.col), base = this.base(t.sheet), before = this.cells(t.sheet).get(key);
      // Typed back to what the file says: no change is left. An added row keeps its empty cell, or the row would go.
      const after = base && t.row < base.rows && base.text(t.row, t.col) === t.text ? undefined : t.text;
      if (before === after) continue;
      step.push({ sheet: t.sheet, key, before, after });
      this.put(t.sheet, key, after);
    }
    if (!step.length) return false;
    this.done.push(step);
    if (this.done.length > MAX_STEPS) this.done.shift();
    this.undone = [];
    return true;
  }

  /** Takes the last step back. Says where it was, so the view can show it. */
  undo(): { sheet: number; row: number; col: number } | null {
    const step = this.done.pop();
    if (!step) return null;
    for (const s of [...step].reverse()) this.put(s.sheet, s.key, s.before);
    this.undone.push(step);
    return where(step);
  }
  redo(): { sheet: number; row: number; col: number } | null {
    const step = this.undone.pop();
    if (!step) return null;
    for (const s of step) this.put(s.sheet, s.key, s.after);
    this.done.push(step);
    return where(step);
  }

  /** The cells that differ from the file on disk, as they are now. Empty when there is nothing to save. */
  unsaved(): Typed[] {
    const out: Typed[] = [];
    for (const sheet of new Set([...this.now.keys(), ...this.saved.keys()])) {
      const now = this.cells(sheet), was = this.saved.get(sheet) ?? NONE;
      if (now === was) continue;
      for (const key of new Set([...now.keys(), ...was.keys()])) {
        const text = now.get(key) ?? this.original(sheet, key);
        if (text !== (was.get(key) ?? this.original(sheet, key))) out.push({ sheet, ...cellAt(key), text });
      }
    }
    return out;
  }

  /** Everything that differs from the file as it was opened, for `TableFile.save`. Rows added at the end and left empty are not written. */
  changes(): SheetChanges[] {
    const out: SheetChanges[] = [];
    for (const [sheet, cells] of [...this.now].sort((a, b) => a[0] - b[0])) {
      const rows = this.base(sheet)?.rows ?? 0;
      let last = rows - 1;
      for (const [key, text] of cells) if (text) last = Math.max(last, cellAt(key).row);
      const kept = [...cells].map(([key, text]) => ({ ...cellAt(key), text })).filter((c) => c.row <= last).sort((a, b) => a.row - b.row || a.col - b.col);
      if (kept.length) out.push({ sheet, cells: kept });
    }
    return out;
  }

  /** What a save writes, to be told to `wasSaved` once it is on disk: the person may type on meanwhile. */
  mark(): ReadonlyMap<number, Cells> { return new Map(this.now); }
  /** The file on disk now holds this mark. Returns the one before it, for taking the save back. */
  wasSaved(mark: ReadonlyMap<number, Cells>): ReadonlyMap<number, Cells> { const before = this.saved; this.saved = new Map(mark); return before; }

  /** Back to what is on disk, as one step that can be taken back. */
  leave(): boolean {
    return this.type(this.unsaved().map((t) => ({ ...t, text: this.saved.get(t.sheet)?.get(cellKey(t.row, t.col)) ?? this.original(t.sheet, cellKey(t.row, t.col)) })));
  }
}

const where = (step: readonly Step[]): { sheet: number; row: number; col: number } => ({ sheet: step[0]!.sheet, ...cellAt(step[0]!.key) });
