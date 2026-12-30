// Draw on the pages: one PDF with what is drawn on it. The bar and the pages show what this holds and tell it what was pressed. No
// drawing on screen here, and storage, words to say and moving about are handed in, so it is tested without a window.
import type { Rotation } from "../core";
import type { Dot } from "../fill/look";
import type { Measure } from "../fill/text";
import { straightened, strokeOf } from "./ink";
import { WIDTHS, around, changed, familyOf, isShape, newId, MAX_NOTE, noteAt, noteText, moved, reach, recoloured, redone, rewidthed, said, shapeOf, starting, stretched, undone, FIRST_PENS, type Colour, type Family, type Mark, type Marks, type NoteMark, type Past, type Pen, type Pens, type Shape, type Tool } from "./marks";
import { fits, type DrawStore } from "./store";
import { toBox, toSheet, type At, type Sheet } from "./turn";

/** Where the marks are kept: `yes` on this device, `open` only while this PDF is open, `no` storage refused, `unread` what is there is not ours to write over. */
export type Keeping = "yes" | "open" | "no" | "unread";
export type Shown = null | "save" | "pages";
export interface DeskDeps {
  store: Pick<DrawStore, "keep" | "keepPens"> | null;
  /** What its marks go by (key.ts `keptBy`). Empty for a PDF whose marks are not kept. */
  path: string;
  measure?: Measure;
  say(text: string): void;
  problem(text: string): void;
  /** Bring a place on a page into view, as parts of its box as drawn now. */
  show(page: number, at: { x: number; y: number }): void;
}
const KEEP_MS = 500;
export const FULL = "This PDF holds as many marks as can be kept. Save a copy with them, then erase some to go on.";
export const NOTE_FULL = `A note holds ${MAX_NOTE.toLocaleString("en")} characters, and this one is full. Go on in another note.`;
export const REFUSED = "Your marks could not be kept on this device. They are here while this PDF is open. Save a copy to be sure of them.";
export const UNREADABLE = "Marks kept here earlier could not be read, so new ones are not kept. They are here while this PDF is open.";

export class DrawDesk {
  past: Past;
  tool: Tool = "pen";
  pens: Pens = FIRST_PENS;
  /** What is picked up. */
  chosen: ReadonlySet<string> = new Set();
  /** The note being written: it joins the rest once it holds words. */
  typing: NoteMark | null = null;
  shown: Shown = null;
  keeping: Keeping;
  rotation: Rotation = 0;
  /** The last tool taken from More: it stays in the bar. */
  extra: Tool | null = null;
  /** The fingers on the pages: two of them move the pages. */
  readonly fingers = new Map<number, At>();
  /** A pen was used, so a finger or a palm moves the pages and leaves no mark. */
  penSeen = false;
  /** The pen that is on the page now. */
  penDown: number | null = null;
  /** The pages as laid out now, unturned, in points. */
  readonly sheets = new Map<number, Sheet>();
  /** The mark the keyboard should land on once it is drawn. */
  focus: string | null = null;
  /** Anything drawn since the last saved copy. */
  dirty = false;
  private base: Marks;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writing: Promise<void> | null = null;
  private step = 0;

  constructor(readonly deps: DeskDeps, start: { marks?: Marks; pens?: Pens; keeping?: Keeping } = {}) {
    this.past = starting(start.marks ?? []);
    this.base = this.past.now;
    if (start.pens) this.pens = start.pens;
    this.keeping = start.keeping ?? (deps.path && deps.store ? "yes" : "open");
    this.dirty = this.past.now.length > 0;
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  /** A finger or a pen has left the glass. */
  lift(id: number): void { this.fingers.delete(id); if (this.penDown === id) this.penDown = null; }
  tell(): void { for (const fn of this.listeners) fn(); }
  get marks(): Marks { return this.past.now; }
  /** Nothing was done here yet, so what is kept may still be read again. */
  get untouched(): boolean { return !this.past.back.length && !this.past.next.length && !this.typing; }
  on(page: number): Mark[] { return this.marks.filter((m) => m.page === page); }
  item(id: string | null): Mark | null { return this.marks.find((m) => m.id === id) ?? null; }
  get picked(): Mark[] { return this.chosen.size ? this.marks.filter((m) => this.chosen.has(m.id)) : []; }

  // ---------------------------------------------------------------- tools

  setTool(t: Tool): void {
    this.commit();
    this.tool = t;
    if (t !== "pen" && t !== "marker" && t !== "eraser") this.extra = t;
    if (t !== "select") this.chosen = new Set();
    this.tell();
  }
  /** What the colour and width are for: what is picked up, else the tool in hand. */
  get family(): Family {
    const [first] = this.picked;
    if (this.typing) return "note";
    if (first) return familyOf(first.kind);
    return this.tool === "eraser" || this.tool === "select" ? "pen" : familyOf(this.tool);
  }
  /** The colour and width shown in the bar. */
  get pen(): Pen { const m = this.typing ?? this.picked[0]; return m ? { colour: m.colour, width: m.width } : this.pens[this.family]; }
  restyle(o: { colour?: Colour; step?: 0 | 1 | 2 }): void {
    const f = this.family, apply = (m: Mark): Mark => { const c = o.colour ? recoloured(m, o.colour) : m; return o.step === undefined ? c : rewidthed(c, o.step); };
    if (this.typing) this.typing = apply(this.typing) as NoteMark;
    else if (this.chosen.size) this.put(this.marks.map((m) => (this.chosen.has(m.id) ? apply(m) : m)));
    if (this.typing || !this.chosen.size) {
      this.pens = { ...this.pens, [f]: { colour: o.colour ?? this.pens[f].colour, width: o.step === undefined ? this.pens[f].width : WIDTHS[f][o.step] } };
      void this.deps.store?.keepPens(this.pens);
      // A colour is chosen to draw with.
      if (this.tool === "eraser" || (this.tool === "select" && !this.typing)) this.tool = "pen";
    }
    this.tell();
  }

  // ---------------------------------------------------------------- marks

  /** One gesture, one step back. */
  gesture(): string { return `g${++this.step}`; }
  /** False when there is no room for it. */
  add(more: readonly Mark[], of = ""): boolean {
    const next = [...this.marks, ...more];
    if (!more.length) return true;
    if (!fits(next)) { this.deps.problem(FULL); return false; }
    this.put(next, of);
    return true;
  }
  stroke(kind: "pen" | "marker", page: number, dots: readonly Dot[], zoom: number, of = ""): boolean {
    const { colour, width } = this.pens[kind];
    return this.add(strokeOf(dots, width, zoom, kind === "marker").map((p, _, all) => ({ id: newId(), kind, page, colour, width, points: kind === "marker" && all.length === 1 ? straightened(p, width) : p })), of);
  }
  erase(which: readonly Mark[], of = ""): void {
    if (!which.length) return;
    const gone = new Set(which.map((m) => m.id));
    this.chosen = new Set([...this.chosen].filter((id) => !gone.has(id)));
    this.put(this.marks.filter((m) => !gone.has(m.id)), of);
  }
  choose(ids: Iterable<string>): void { this.chosen = new Set(ids); this.tell(); }
  remove(): void {
    const all = this.picked;
    if (!all.length) return;
    this.erase(all);
    this.deps.say(all.length === 1 ? `${said(all[0] as Mark)} deleted.` : `${all.length} marks deleted.`);
  }
  /** Where what was picked up is taken, from where it was when that began. */
  carry(from: readonly Mark[], dx: number, dy: number, of: string): void {
    const page = from[0]?.page, sheet = page ? this.sheets.get(page) : undefined, by = sheet ? reach(from, dx, dy, sheet, this.deps.measure) : { dx, dy };
    const next = new Map(from.map((m) => [m.id, moved(m, by.dx, by.dy)]));
    this.put(this.marks.map((m) => next.get(m.id) ?? m), of);
  }
  nudge(dx: number, dy: number, size = false): void {
    const all = this.picked, of = `${size ? "size" : "move"}:${[...this.chosen].join()}`;
    if (!all.length) return;
    if (!size) { this.carry(all, dx, dy, of); return; }
    const next = new Map(all.map((m) => [m.id, stretched(m, dx, dy)]));
    this.put(this.marks.map((m) => next.get(m.id) ?? m), of);
  }
  clear(): void { const n = this.marks.length; this.chosen = new Set(); this.typing = null; this.put([]); this.deps.say(`${n === 1 ? "The mark was" : `All ${n} marks were`} erased. Undo brings ${n === 1 ? "it" : "them"} back.`); }

  // ---------------------------------------------------------------- notes

  write(page: number, at: At): void {
    const sheet = this.sheets.get(page);
    if (!sheet) return;
    this.typing = noteAt(at.x, at.y, page, this.pens.note, sheet);
    this.chosen = new Set();
    this.tell();
  }
  edit(id: string): void {
    const m = this.item(id);
    if (m?.kind !== "note") return;
    this.typing = m;
    this.chosen = new Set();
    this.tell();
  }
  type(text: string): void {
    if (!this.typing) return;
    const words = noteText(text);
    if (words.length === MAX_NOTE && this.typing.text.length < MAX_NOTE) this.deps.say(NOTE_FULL);
    this.typing = { ...this.typing, text: words };
    this.keepSoon();
    this.tell();
  }
  /** The note is done: kept, or gone when it holds no words. */
  commit(): NoteMark | null {
    const n = this.typing;
    if (!n) return null;
    this.typing = null;
    const old = this.item(n.id), empty = !n.text.trim();
    if (old) { if (empty) this.erase([old]); else if (old !== n) this.replace(n); } else if (!empty && !this.add([n])) { this.typing = n; this.tell(); return null; }
    if (this.marks !== this.base) this.keepSoon(); // words that were kept while they were written, and are gone again
    this.tell();
    return empty ? null : n;
  }
  private replace(n: NoteMark): void {
    const next = this.marks.map((m) => (m.id === n.id ? n : m));
    if (fits(next)) this.put(next); else this.deps.problem(FULL);
  }

  // ---------------------------------------------------------------- without a pointer

  /** Puts what the tool makes in the middle of what is seen of a page, picked up so the arrow keys move it. `seen`: the part of its box in view, down the middle. */
  place(page: number, seen: { u: number; v: number }): boolean {
    const sheet = this.sheets.get(page), { tool } = this;
    if (!sheet || tool === "eraser" || tool === "select" || tool === "pen") return false;
    const at = toSheet(seen.u, seen.v, this.rotation, sheet);
    if (tool === "note") { this.write(page, { x: at.x - 60, y: at.y }); return true; }
    const w = Math.min(120, sheet.width * 0.4), h = tool === "line" || tool === "arrow" || tool === "marker" ? 0 : Math.min(70, sheet.height * 0.3);
    const a = { x: at.x - w / 2, y: at.y - h / 2 }, b = { x: at.x + w / 2, y: at.y + h / 2 }, mark: Mark = isShape(tool) ? shapeOf(tool as Shape, page, this.pens.pen, a, b)
      : { id: newId(), kind: "marker", page, ...this.pens.marker, points: [a.x, a.y, 1, b.x, b.y, 1].map((v) => Math.round(v * 10) / 10) };
    if (!this.add([mark])) return false;
    this.tool = "select"; this.extra = "select";
    this.chosen = new Set([mark.id]);
    this.focus = mark.id;
    this.deps.say(`${said(mark)} added. The arrow keys move it${isShape(mark.kind) ? ", and with Shift they change its size" : ""}.`);
    this.tell();
    return true;
  }
  /** Goes to a page's first mark. */
  goTo(page: number): void {
    const b = around(this.on(page), this.deps.measure), sheet = this.sheets.get(page), box = b && sheet ? toBox({ x: b.x, y: b.y }, this.rotation, sheet) : null;
    this.deps.show(page, box ? { x: Math.max(0, box.u - 0.1), y: Math.max(0, box.v - 0.12) } : { x: 0, y: 0 });
  }

  // ---------------------------------------------------------------- undo, and what is kept

  private put(now: Marks, of = ""): void {
    const next = changed(this.past, now, of);
    if (next === this.past) return;
    this.past = next;
    this.later();
    this.tell();
  }
  undo(): void {
    if (this.typing) {
      // The words being written are the last thing done: they go, and Redo brings them back.
      const { past } = this;
      this.commit();
      if (this.past === past) return;
    }
    this.go(undone(this.past), "Undone.", "There is nothing to undo.");
  }
  redo(): void { this.commit(); this.go(redone(this.past), "Done again.", "There is nothing to do again."); }
  private go(next: Past, did: string, none: string): void {
    if (next === this.past) { this.deps.say(none); return; }
    this.past = next;
    this.chosen = new Set([...this.chosen].filter((id) => next.now.some((m) => m.id === id)));
    this.later();
    this.tell();
    this.deps.say(did);
  }
  private later(): void {
    this.dirty = this.marks.length > 0;
    this.keepSoon();
  }
  private keepSoon(): void {
    clearTimeout(this.timer);
    if (this.deps.path && this.deps.store && this.keeping !== "unread") this.timer = setTimeout(() => void this.keep(), KEEP_MS);
  }
  /** What there is to keep: also the note being written, as Mini may put the window away before it is done. */
  private get whole(): Marks {
    const { typing: n, marks } = this;
    if (!n?.text.trim()) return marks;
    const all = this.item(n.id) ? marks.map((m) => (m.id === n.id ? n : m)) : [...marks, n];
    return fits(all) ? all : marks;
  }
  /** Keeps what is drawn now; one write at a time, the newest last. */
  async keep(): Promise<void> {
    clearTimeout(this.timer);
    while (this.writing) await this.writing;
    const { store, path } = this.deps, now = this.whole;
    if (!store || !path || now === this.base || this.keeping === "unread" || this.keeping === "open") return;
    this.writing = (async () => {
      const kept = await store.keep(path, this.base, now), was = this.keeping;
      if (kept === "yes") this.base = now;
      this.keeping = kept;
      if (was !== kept) { if (kept !== "yes") this.deps.problem(kept === "unread" ? UNREADABLE : REFUSED); this.tell(); }
    })();
    try { await this.writing; } finally { this.writing = null; }
  }
  close(): void { this.commit(); this.chosen = new Set(); void this.keep(); }
  show(s: Shown): void { this.commit(); this.shown = s; this.tell(); }
  saved(): void { this.dirty = false; this.tell(); }
}
