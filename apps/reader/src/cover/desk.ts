// Cover details in a PDF: one PDF being covered. The page, the bar and the list show what this holds and tell it what was
// pressed. It lives in memory alone: what was covered is never written down, and is gone when it closes.
import { barsFor, changed, groups, hides, partBars, onPage, redone, START, undone, whollyUnder, wordsUnder, type Cover, type Group, type Past } from "./covers";
import { findOn, KINDS, mentions, namesIn, spread, type Found, type Kind } from "./finders";
import type { Glyph, Rect } from "./glyphs";
import { needle, otherWays } from "./match";
import { type PageWords, type Word } from "./page";

export interface DeskDeps {
  pages: number;
  read(n: number): Promise<PageWords>;
  say(text: string): void;
  /** Bring a place on a page into view. */
  show(page: number, y: number, x: number): void;
}
export interface Mention { page: number; text: string; glyphs: Glyph[] }
export interface KindRow { kind: Kind; all: Found[]; left: number }

export class CoverDesk {
  past: Past = START;
  readonly pages = new Map<number, PageWords>();
  /** Pages that could not be read at all. */
  readonly failed = new Set<number>();
  found: Found[] = [];
  names: { name: string; count: number }[] = [];
  /** Names covered everywhere, for the other ways they are written. */
  asked: string[] = [];
  chosen: string | null = null;
  /** The bars let what is under them through, to look it over. */
  peek = false;
  saving = false;
  /** Found but not covered, lit on the page while a row of the list is looked at. */
  lit: Mention[] = [];
  /** Changed since the last saved copy. */
  dirty = false;
  /** The bar the keyboard should land on once it is drawn. */
  focus: string | null = null;
  private listeners = new Set<() => void>();
  private made = 0;
  private over = false;
  private bars = new Map<number, Rect[]>();

  constructor(readonly deps: DeskDeps) {}
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  tell(): void { for (const fn of this.listeners) fn(); }
  get covers(): Cover[] { return this.past.now; }
  get ready(): boolean { return this.pages.size + this.failed.size >= this.deps.pages; }

  // ---------------------------------------------------------------- reading

  async load(n: number): Promise<PageWords | null> {
    const had = this.pages.get(n);
    if (had) return had;
    const p = await this.deps.read(n).catch(() => null);
    if (this.over) return null;
    if (p) { if (!this.pages.has(n)) this.pages.set(n, p); this.failed.delete(n); } else this.failed.add(n);
    this.tell();
    return this.pages.get(n) ?? null;
  }
  /** Reads every page: a name is only covered everywhere once everywhere is known. */
  async readAll(): Promise<void> {
    for (let n = 1; n <= this.deps.pages && !this.over; n++) { await this.load(n); if (n % 4 === 0) await new Promise((r) => setTimeout(r)); }
    if (this.over) return;
    const all = this.all();
    this.found = spread(all, all.flatMap(findOn));
    this.names = namesIn(all);
    this.tell();
  }
  all(): PageWords[] { return [...this.pages.values()].sort((a, b) => a.page - b.page); }

  // ---------------------------------------------------------------- what is covered

  private set(now: Cover[]): void { this.past = changed(this.past, now); this.after(); }
  private after(): void { this.bars.clear(); this.dirty = this.covers.length > 0; if (this.chosen && !this.covers.some((c) => c.id === this.chosen)) this.chosen = null; this.tell(); }
  rects(page: number): Rect[] { const had = this.bars.get(page); if (had) return had; const r = onPage(this.covers, page); this.bars.set(page, r); return r; }
  isUnder(page: number, glyphs: readonly Glyph[]): boolean { return whollyUnder(this.rects(page), glyphs); }
  /** Of these, the ones that still show. */
  open<T extends Mention>(all: readonly T[]): T[] { return all.filter((m) => !this.isUnder(m.page, m.glyphs)); }
  private bar(m: Mention, how: Cover["how"]): Cover { return { id: `c${++this.made}`, page: m.page, how, text: m.text, rects: barsFor(this.pages.get(m.page) as PageWords, m.glyphs) }; }
  private add(all: readonly Mention[], how: Cover["how"]): number {
    const fresh = this.open(all).map((m) => this.bar(m, how));
    if (fresh.length) this.set([...this.covers, ...fresh]);
    return fresh.length;
  }
  kinds(): KindRow[] { return KINDS.flatMap((kind) => { const all = this.found.filter((f) => f.kind === kind); return all.length ? [{ kind, all, left: this.open(all).length }] : []; }); }
  coverKind(kind: Kind): void { const n = this.add(this.found.filter((f) => f.kind === kind), kind); this.lit = []; this.deps.say(`${n} covered`); this.tell(); }
  uncoverKind(kind: Kind): void { const mine = this.found.filter((f) => f.kind === kind); this.uncover((c) => c.how === kind || mine.some((f) => f.page === c.page && c.how !== "area" && f.text === c.text)); }
  /** Takes the bars off one thing that was found. */
  uncoverFound(f: Found): void { this.uncover((c) => c.page === f.page && c.how !== "area" && f.glyphs.some((g) => hides(c.rects, g))); }
  coverFound(f: Found): void { this.add([f], f.kind); this.deps.say("Covered"); }

  mentions(text: string): Mention[] { const look = needle(text); return look ? this.all().flatMap((p) => mentions(p, look).map((m) => ({ ...m, page: p.page }))) : []; }
  /** Covers a name wherever it stands. Answers how many places that was. */
  coverName(text: string): number {
    const name = text.trim().replace(/\s+/g, " "), n = this.add(this.mentions(name), "name");
    if (n && !this.asked.some((a) => a.toLowerCase() === name.toLowerCase())) this.asked = [...this.asked, name];
    this.lit = [];
    this.deps.say(n ? `${n} ${n === 1 ? "place" : "places"} covered` : "Not found in this PDF");
    this.tell();
    return n;
  }
  /** The same people written another way, where that still shows. */
  otherWays(): { text: string; count: number }[] {
    const seen = new Set(this.asked.map((a) => a.toLowerCase()));
    return this.asked.flatMap((a) => otherWays(a)).filter((w) => !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).flatMap((text) => { const count = this.open(this.mentions(text)).length; return count ? [{ text, count }] : []; }).slice(0, 4);
  }

  // ---------------------------------------------------------------- pressing the page

  wordAt(page: number, x: number, y: number): Word | null {
    const p = this.pages.get(page);
    if (!p) return null;
    const within = (w: Rect, by: number) => x >= w.x - by && x <= w.x + w.w + by && y >= w.y && y <= w.y + w.h;
    return p.words.find((w) => within(w, 0)) ?? p.words.find((w) => within(w, 3)) ?? null;
  }
  /** The words from one to another, down the column they are in. */
  between(page: number, a: Word, b: Word): Word[] {
    const p = this.pages.get(page), from = p?.pieces[a.piece], to = p?.pieces[b.piece];
    if (!p || !from || !to) return [a];
    const [first, last, one, two] = from.row < to.row || (from.row === to.row && a.x <= b.x) ? [from, to, a, b] : [to, from, b, a];
    if (first.row === last.row) return p.words.filter((w) => p.pieces[w.piece]?.row === first.row && w.x + w.w / 2 >= one.x && w.x + w.w / 2 <= two.x + two.w);
    const left = Math.min(first.u0, last.u0), right = Math.max(first.u1, last.u1);
    return p.words.filter((w) => { const q = p.pieces[w.piece]; return !!q && q.angle === first.angle && ((q === first && w.x >= one.x - 0.1) || (q === last && w.x + w.w <= two.x + two.w + 0.1) || (q.row > first.row && q.row < last.row && Math.min(q.u1, right) - Math.max(q.u0, left) > 0)); });
  }
  coverWords(page: number, words: readonly Word[]): void {
    const text = words.map((w) => w.text).join(" ").replace(/^[\s,;:(]+|[\s,;:)]+$/g, ""), before = new Set(this.covers.map((c) => c.id));
    if (!words.length || !this.add([{ page, text: text || words[0]?.text || "", glyphs: words.flatMap((w) => w.glyphs) }], "words")) return;
    this.pick(this.covers.find((c) => !before.has(c.id))?.id ?? null);
    this.deps.say("Covered");
  }
  coverArea(page: number, r: Rect, then = false): void {
    const p = this.pages.get(page);
    if (!p) return;
    const x = Math.max(0, r.x), y = Math.max(0, r.y), rect = { x, y, w: Math.min(p.width, r.x + r.w) - x, h: Math.min(p.height, r.y + r.h) - y };
    if (rect.w < 3 || rect.h < 3) return;
    const id = `c${++this.made}`;
    this.set([...this.covers, { id, page, how: "area", text: wordsUnder(p, [rect]).join(" "), rects: partBars(p, rect) }]);
    this.pick(id);
    if (then) { this.focus = id; this.deps.show(page, rect.y, rect.x); }
    this.deps.say("This part is covered");
  }
  /** Moves or resizes a covered part; steps that belong together are one step to undo. */
  reshape(id: string, to: Rect, more = false): void {
    const c = this.covers.find((o) => o.id === id), p = c && this.pages.get(c.page);
    if (!c || !p || c.how !== "area") return;
    const w = Math.min(p.width, Math.max(6, to.w)), h = Math.min(p.height, Math.max(6, to.h)), rect = { w, h, x: Math.min(p.width - w, Math.max(0, to.x)), y: Math.min(p.height - h, Math.max(0, to.y)) };
    const now = this.covers.map((o) => (o.id === id ? { ...o, rects: partBars(p, rect), text: wordsUnder(p, [rect]).join(" ") } : o));
    if (more) { this.past = { ...this.past, now }; this.after(); } else this.set(now);
  }
  pick(id: string | null): void { if (this.chosen !== id) { this.chosen = id; this.tell(); } }
  /** The same words elsewhere, still to be seen. */
  others(c: Cover): Mention[] { return c.how === "area" || !c.text ? [] : this.open(this.mentions(c.text)); }

  uncover(which: (c: Cover) => boolean): void { const left = this.covers.filter((c) => !which(c)); if (left.length === this.covers.length) return; this.deps.say(`${this.covers.length - left.length} uncovered`); this.set(left); }
  /** What the person covered beside the kinds that were found, which have rows of their own. */
  groups(): Group[] { const kinds = new Set<string>(this.found.map((f) => f.kind)); return groups(this.covers.filter((c) => !kinds.has(c.how))); }
  undo(): void { this.step(undone(this.past), "Undone"); }
  redo(): void { this.step(redone(this.past), "Done again"); }
  private step(p: Past, word: string): void { if (p === this.past) return; this.past = p; this.after(); this.deps.say(word); }

  // ---------------------------------------------------------------- looking over

  light(all: readonly Mention[]): void { if (!all.length && !this.lit.length) return; this.lit = [...all]; this.tell(); }
  goTo(at: { page: number; rects?: Rect[]; glyphs?: Glyph[] }): void { const r = at.rects?.[0] ?? at.glyphs?.[0]; if (r) this.deps.show(at.page, r.y, r.x); }
  /** Pages whose words cannot be read, wholly or in part: only a person can look them over. */
  blind(): number[] { return [...new Set([...this.failed, ...this.all().filter((p) => p.scan || p.cut || p.unread > 8).map((p) => p.page)])].sort((a, b) => a - b); }

  saved(): void { this.dirty = false; this.tell(); }
  close(): void { this.over = true; this.listeners.clear(); this.pages.clear(); this.found = []; this.names = []; this.asked = []; this.lit = []; this.past = START; }
}
