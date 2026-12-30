// Fill in and sign: one PDF being filled in. The bar, the pages and the dialogs show what this holds and tell it what was pressed.
// No drawing here, and what reaches the outside (storage, the file, words to say) is handed in, so it is tested without a window.
import type { PdfDocument } from "../pdf";
import type { Blank } from "./blanks";
import { added, asksToday, detailFor, learnt, offers, type Detail } from "./details";
import { stillEmpty, askedCount, answerOf, type Field } from "./fields";
import { NOTHING, blankAt, changed, dateWords, extent, fitted, isEmpty, kept, markFor, redone, resized, signFor, starting, textAt, textFor, undone, withItem, withValue, withoutItem, type Filled, type Item, type Past, type TextItem, type Value } from "./items";
import type { Look } from "./look";
import type { PageRead } from "./read";
import type { Permits } from "./save";
import { packDraft, type FillStore, type Packed, type Signatures, type Which } from "./store";
import { BASE, cleanText, type Measure } from "./text";

/** What a press on the page does. `auto`: what the place asks for: a square is ticked, a line written on, a place to sign signed. */
export type Tool = "auto" | "text" | "tick" | "date" | Which;
export type Shown = null | "sign" | "details" | "save";
export interface Target { page: number; x: number; y: number; blank?: Blank; field?: Field }
/** A thing on the page that waits for an answer. */
export type Gap = { page: number; x: number; y: number; w: number; h: number } & ({ field: Field } | { blank: Blank });

export interface DeskDeps {
  doc: PdfDocument;
  store: Pick<FillStore, "keepDraft" | "keepSignature" | "changeDetails">;
  /** The name this PDF's draft goes by. */
  key: string;
  read(n: number): Promise<PageRead>;
  measure: Measure;
  say(text: string): void;
  /** Something went wrong that the person has to know of. */
  problem?(text: string): void;
  /** Bring a place on a page into view, and put the keyboard on what was asked for once it is there. */
  show(page: number, y: number, x: number): void;
}
export interface DeskStart { fields: Field[]; filled?: Filled; /** What else was kept of it (store.ts `Draft.places`). */ places?: readonly unknown[]; signatures: Signatures; details: Detail[]; permits: Permits; signed: boolean }

const SIGNS = /\b(sign(ed|ature)?|unterschrift|firma|signature de|assinatura|podpis)\b/i, INITIALS = /\binitials?\b/i;
export const wantsSign = (label: string): Which | null => (INITIALS.test(label) ? "initials" : SIGNS.test(label) && !asksToday(label) ? "signature" : null);
const DRAFT_MS = 500, READ_AHEAD = 40;
export const NOT_KEPT = "What you fill in could not be kept on this device. It is here while this PDF is open. Save a filled copy to be sure of it.";
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 2 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 2;

export class FillDesk {
  past: Past;
  tool: Tool = "auto";
  /** The thing picked up, and the text being typed: it joins the rest once it holds words. */
  chosen: string | null = null;
  typing: TextItem | null = null;
  shown: Shown = null;
  /** Where the next signature goes once there is one. */
  waiting: { as: Which; at: Target | null } | null = null;
  signatures: Signatures;
  /** The signature in hand now, kept on this device or not. */
  inHand: Signatures;
  details: Detail[];
  readonly fields: Field[];
  readonly permits: Permits;
  readonly signed: boolean;
  readonly pages = new Map<number, PageRead>();
  /** The gap the keyboard should land on when its page is drawn. */
  focus: { id: string } | null = null;
  /** The place the keyboard was in last: a press on the bar takes it away, and "Next empty" goes on from there. */
  last: { page: number; x: number; y: number } | null = null;
  /** Since the last saved copy. */
  dirty = false;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private over = false;
  /** What was filled in when it was last kept. */
  private base: Packed;
  private writing: Promise<unknown> = Promise.resolve();
  /** Storage refused it, and that has been said. */
  private refused = false;

  constructor(readonly deps: DeskDeps, start: DeskStart) {
    this.past = starting(start.filled ?? NOTHING);
    this.fields = start.fields;
    this.signatures = start.signatures;
    this.inHand = { ...start.signatures };
    this.details = start.details;
    this.permits = start.permits;
    this.signed = start.signed;
    this.dirty = !isEmpty(this.past.now);
    const packed = this.packed(this.past.now);
    this.base = { ...packed, items: [...packed.items, ...(start.places ?? [])] };
  }
  /** As storage has it: no password, and no signature that is not kept here. */
  private packed(f: Filled): Packed { return packDraft(f, this.signatures, new Set(this.fields.filter((x) => x.secret).map((x) => x.key))); }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  tell(): void { for (const fn of this.listeners) fn(); }
  get filled(): Filled { return this.past.now; }
  get hasFields(): boolean { return this.fields.some((f) => !f.locked); }

  // ---------------------------------------------------------------- pages

  async load(n: number): Promise<PageRead | null> {
    const had = this.pages.get(n);
    if (had) return had;
    const read = await this.deps.read(n).catch(() => null);
    if (read && !this.over) {
      // Labels for boxes the file does not name come from the words beside them, which only the page's own reading knows.
      const names = new Map(read.fields.map((f) => [f.id, f.label]));
      for (const f of this.fields) if (f.page === n && !f.label) f.label = names.get(f.id) ?? "";
      this.pages.set(n, read);
      this.tell();
    }
    return read;
  }
  /** Reads the rest of a short document quietly, so "Next empty" knows what is further on. */
  async readOn(): Promise<void> { for (let n = 1; n <= Math.min(this.deps.doc.numPages, READ_AHEAD) && !this.over; n++) await this.load(n); }

  // ---------------------------------------------------------------- changing

  private set(now: Filled, of = ""): void {
    this.past = changed(this.past, now, of);
    this.dirty = true;
    this.keepSoon();
    this.tell();
  }
  value(f: Field): Value { return answerOf(f, this.filled); }
  answer(f: Field, v: Value): void {
    if (f.locked || !this.permits.fields) return;
    const clean = typeof v === "string" ? cleanText(v).slice(0, f.most && f.most > 0 ? f.most : undefined) : v;
    this.set(withValue(this.filled, f.key, clean), typeof v === "string" ? `field:${f.key}` : "");
  }
  item(id: string | null): Item | undefined { return id ? this.filled.items.find((i) => i.id === id) : undefined; }
  change(i: Item, of = ""): void { this.set(withItem(this.filled, i), of); }
  choose(id: string | null): void { if (this.chosen !== id) { this.chosen = id; this.tell(); } }
  remove(id: string): void { this.set(withoutItem(this.filled, id)); if (this.chosen === id) this.chosen = null; this.deps.say("Removed"); this.tell(); }
  resize(id: string, dir: 1 | -1): void { const i = this.item(id), p = i && this.pages.get(i.page); if (i && p) this.change(resized(i, dir, p), `size:${id}`); }
  move(id: string, dx: number, dy: number): void { const i = this.item(id), p = i && this.pages.get(i.page); if (i && p) this.change(kept({ ...i, x: i.x + dx, y: i.y + dy }, p), `move:${id}`); }
  /** Let go after a drag: words dropped by a line stand on it. */
  settle(id: string): void {
    const i = this.item(id), p = i && this.pages.get(i.page);
    this.past = { ...this.past, of: "" };
    if (i?.kind !== "text" || i.cells || !p) return;
    const foot = i.y + BASE * i.size, line = p.blanks.find((b) => b.kind === "line" && Math.abs(b.y + b.h - 2.4 - foot) < 5 && i.x > b.x - 8 && i.x < b.x + b.w);
    if (line && line.y + line.h - 2.4 !== foot) this.change({ ...i, y: line.y + line.h - 2.4 - BASE * i.size, x: Math.max(i.x, line.x + 2) }, `move:${id}`);
  }
  undo(): void { this.commit(); this.step(undone(this.past), "Undone"); }
  redo(): void { this.step(redone(this.past), "Done again"); }
  private step(p: Past, word: string): void { if (p === this.past) return; this.past = p; this.dirty = true; if (this.chosen && !this.item(this.chosen)) this.chosen = null; this.keepSoon(); this.deps.say(word); this.tell(); }
  clear(): void { this.commit(); this.set(NOTHING); this.chosen = null; this.deps.say("Everything you filled in is cleared"); this.tell(); }

  // ---------------------------------------------------------------- pressing the page

  setTool(t: Tool): void {
    this.commit();
    this.chosen = null;
    this.tool = this.tool === t ? "auto" : t;
    if ((t === "signature" || t === "initials") && this.tool === t && !this.inHand[t]) { this.waiting = { as: t, at: null }; this.shown = "sign"; }
    this.tell();
  }
  /** What stands on a blank already. */
  on(page: number, b: Blank): Item | undefined {
    const near = b.kind === "line" ? { ...b, y: b.y + b.h - 8, h: 8 } : b;
    return this.filled.items.find((i) => i.page === page && overlaps(i.kind === "text" ? { ...i, ...extent(i, this.deps.measure) } : i, near));
  }
  press(at: Target): void {
    const p = this.pages.get(at.page);
    if (!p || !this.permits.place) return;
    this.commit();
    const { tool } = this, b = at.blank ?? null;
    const blank = b ?? blankAt(p.blanks, at.x, at.y, tool === "tick") ?? (tool === "auto" ? blankAt(p.blanks, at.x, at.y, true) : null);
    const as = tool === "signature" || tool === "initials" ? tool : tool === "auto" && blank ? wantsSign(blank.label) : null;
    if (as) { this.sign(as, { ...at, blank: blank ?? undefined }); return; }
    if (tool === "tick" || (tool === "auto" && blank?.kind === "square")) {
      const had = blank && this.filled.items.find((i) => i.page === at.page && i.kind === "mark" && overlaps(i, blank));
      if (had) { this.set(withoutItem(this.filled, had.id)); this.deps.say(`Not ticked${blank?.label ? `: ${blank.label}` : ""}`); }
      else { const m = markFor(blank, at.x, at.y, at.page); this.change(kept(m, p)); if (!blank) this.chosen = m.id; this.deps.say(`Ticked${blank?.label ? `: ${blank.label}` : ""}`); }
      this.tell();
      return;
    }
    if (tool === "date") {
      const t = blank && blank.kind !== "square" ? textFor(blank, at.page) : textAt(at.x, at.y, at.page), text = this.today(blank);
      this.put({ ...t, text }, blank);
      this.tool = "auto";
      this.deps.say(`${text} is on the page`);
      this.tell();
      return;
    }
    const had = blank && this.on(at.page, blank);
    if (had?.kind === "text") { this.edit(had.id); return; }
    if (had) { this.choose(had.id); return; }
    // A PDF with its own boxes is filled in there; words go elsewhere on it only when asked for.
    if (!blank && tool === "auto" && this.hasFields) { this.choose(null); return; }
    this.chosen = null;
    this.typing = blank && blank.kind !== "square" ? textFor(blank, at.page) : textAt(at.x, at.y, at.page, this.usual(p));
    this.tell();
  }
  /** A tool chosen from the keyboard on a page with no line or box to go to: it lands on the paper, ready for typing or the arrow keys. */
  pressPaper(page: number): void {
    const p = this.pages.get(page), had = this.filled.items.length;
    if (!p || p.blanks.length || this.tool === "auto" || this.shown) return;
    this.press({ page, x: p.width * 0.3, y: p.height * 0.35 });
    const put = this.typing ? null : this.filled.items[had];
    if (put) { this.chosen = put.id; this.focus = { id: put.id }; this.tool = "auto"; this.tell(); }
  }
  private usual(p: PageRead): number { const last = [...this.filled.items].reverse().find((i): i is TextItem => i.kind === "text" && !i.cells); return last?.size ?? Math.round(p.blanks[0]?.near ?? 11); }
  today(b: Blank | null, more = ""): string { return dateWords(`${b?.label ?? ""} ${b?.hint ?? ""} ${more}`, b?.cells?.length ?? 0); }
  private put(t: TextItem, b: Blank | null): void { this.change(b ? fitted(t, b.w - 4, this.deps.measure) : t); }

  /** A press on one of the form's own boxes with a tool in hand. False when the box should just take it as it does. */
  pressField(f: Field, at: { x: number; y: number }): boolean {
    const { tool } = this;
    if (tool === "date" && f.kind === "text" && !f.locked) { const words = dateWords(f.label, f.comb ?? 0); this.tool = "auto"; this.answer(f, words); this.deps.say(`${words} is filled in`); return true; }
    if ((tool === "signature" || tool === "initials") && this.permits.place) { this.sign(tool, { page: f.page, ...at, field: f }); return true; }
    return false;
  }

  // ---------------------------------------------------------------- typing

  type(text: string): void {
    const t = this.typing;
    if (!t) return;
    const clean = cleanText(text);
    this.typing = { ...t, text: t.cells ? [...clean.replace(/\s/g, "")].slice(0, t.cells.length).join("") : clean };
    this.keepSoon();
    this.tell();
  }
  edit(id: string): void { const i = this.item(id); if (i?.kind !== "text") return; this.commit(); this.chosen = null; this.typing = i; this.tell(); }
  /** Typing is over: words join the page, nothing leaves nothing. */
  commit(): TextItem | null {
    const t = this.typing;
    if (!t) return null;
    this.typing = null;
    const was = this.item(t.id), text = t.text.replace(/\s+$/, "");
    if (!text) { if (was) this.set(withoutItem(this.filled, t.id)); else this.tell(); return null; }
    const p = this.pages.get(t.page), b = p?.blanks.find((k) => k.kind === "line" && Math.abs(k.y + k.h - 2.4 - (t.y + BASE * t.size)) < 1 && t.x >= k.x - 1 && t.x < k.x + k.w);
    const now = fitted({ ...t, text }, b ? b.x + b.w - t.x : p ? p.width - t.x - 6 : 1e4, this.deps.measure), size = extent(now, this.deps.measure);
    const done: TextItem = now.cells || now.w ? now : { ...now, h: size.h };
    if (JSON.stringify(done) !== JSON.stringify(was)) this.set(withItem(this.filled, done)); else this.tell();
    return done;
  }
  drop(): void { this.typing = null; this.tell(); }

  // ---------------------------------------------------------------- signing

  sign(as: Which, at: Target): void {
    const look = this.inHand[as];
    if (!look) { this.waiting = { as, at }; this.shown = "sign"; this.tell(); return; }
    const p = this.pages.get(at.page);
    if (!p) return;
    const b = at.blank ?? at.field ?? null, had = at.blank ? this.on(at.page, at.blank) : at.field ? this.filled.items.find((i) => i.kind === "sign" && i.page === at.page && overlaps(i, at.field as Field)) : undefined;
    if (had) { this.choose(had.id); return; }
    const item = signFor(b, at, at.page, look, as, p);
    this.change(item);
    this.chosen = item.id;
    this.tool = "auto";
    this.focus = { id: item.id };
    this.deps.say(as === "initials" ? "Your initials are on the page" : "Your signature is on the page");
    this.tell();
  }
  /** A signature was made or picked in the dialog. `keep`: also for next time, on this device. */
  async take(as: Which, look: Look, keep: boolean): Promise<void> {
    const had = this.signatures[as];
    this.inHand = { ...this.inHand, [as]: look };
    const next = { ...this.signatures, [as]: keep ? look : undefined };
    const at = this.waiting?.at;
    this.waiting = null;
    this.shown = null;
    if (keep || had) { this.signatures = next; const kept = await this.deps.store.keepSignature(as, keep ? look : undefined); if (kept) this.signatures = kept; else if (keep) this.deps.say("Your signature could not be kept on this device"); }
    if (at) this.sign(as, at); else { this.tool = as; this.tell(); }
    this.keepSoon();
  }
  async forget(as: Which): Promise<void> {
    this.signatures = { ...this.signatures, [as]: undefined };
    this.inHand = { ...this.inHand, [as]: undefined };
    this.signatures = await this.deps.store.keepSignature(as, undefined) ?? this.signatures;
    this.deps.say(as === "initials" ? "Your initials are removed from this device" : "Your signature is removed from this device");
    this.keepSoon();
    this.tell();
  }

  // ---------------------------------------------------------------- what is left, and what is known

  gaps(): Gap[] {
    const out: Gap[] = this.permits.fields ? stillEmpty(this.fields, this.filled).map((field) => ({ page: field.page, x: field.x, y: field.y, w: field.w, h: field.h, field })) : [];
    if (this.permits.place) for (const p of [...this.pages.values()]) for (const b of p.blanks) {
      // On a form with its own boxes only a drawn place to sign is one more thing to do; a page of ruled lines is all of them.
      if (b.kind === "square" || !b.label || (this.hasFields && !wantsSign(b.label))) continue;
      if (!this.on(p.page, b)) out.push({ page: p.page, x: b.x, y: b.y, w: b.w, h: b.h, blank: b });
    }
    return out.sort((a, b) => a.page - b.page || (Math.abs(a.y + a.h - b.y - b.h) < 7 ? a.x - b.x : a.y + a.h - b.y - b.h));
  }
  /** How many answers the form asks for in all; 0 for a page that only draws its lines, where that is a guess. */
  asked(): number {
    if (!this.hasFields) return 0;
    let drawn = 0;
    for (const p of this.pages.values()) for (const b of p.blanks) if (b.kind !== "square" && wantsSign(b.label)) drawn++;
    return askedCount(this.fields) + drawn;
  }
  /** The next gap after where the person is, round to the first again. */
  next(after: { page: number; y: number; x: number } | null, back = false): Gap | null {
    const all = this.gaps(), key = (g: { page: number; y: number; x: number }) => g.page * 1e8 + Math.round(g.y / 6) * 1e4 + g.x;
    if (!all.length) return null;
    const list = back ? all.reverse() : all, from = after ? key(after) : Number.NEGATIVE_INFINITY;
    return list.find((g) => (back ? key(g) < from - 1 : key(g) > from + 1)) ?? list[0] ?? null;
  }
  goTo(g: Gap): void {
    this.commit();
    this.chosen = null;
    // A line to write on opens with the caret in it, as a form's own box does; a place to sign waits for its press.
    if ("blank" in g && g.blank.kind !== "square" && !wantsSign(g.blank.label)) this.typing = textFor(g.blank, g.page);
    else this.focus = { id: "field" in g ? g.field.id : blankId(g.page, g.blank) };
    this.deps.show(g.page, g.y, g.x);
    this.tell();
  }

  /** Words to offer for a box, newest first: today where it asks for today, else what was typed into earlier forms. */
  offersFor(label: string, name = "", cells = 0, hint = ""): string[] {
    if (asksToday(label)) return [dateWords(`${label} ${hint}`, cells)];
    const kind = detailFor(label, name);
    return kind ? offers(kind, this.details) : [];
  }
  /** Every empty box whose answer is known, for one press. */
  known(): { gap: Gap; value: string }[] {
    return this.gaps().flatMap((gap) => {
      if ("field" in gap && gap.field.kind !== "text") return [];
      if ("blank" in gap && wantsSign(gap.blank.label)) return [];
      const label = "field" in gap ? gap.field.label : gap.blank.label;
      if (asksToday(label) || ("blank" in gap && gap.blank.row)) return [];
      const [value] = this.offersFor(label, "field" in gap ? gap.field.key : "");
      return value ? [{ gap, value }] : [];
    });
  }
  fillKnown(): number {
    const all = this.known();
    let now = this.filled;
    for (const { gap, value } of all) {
      if ("field" in gap) now = withValue(now, gap.field.key, value.slice(0, gap.field.most || undefined));
      else now = withItem(now, fitted({ ...textFor(gap.blank, gap.page), text: gap.blank.cells ? value.replace(/\s/g, "").slice(0, gap.blank.cells.length) : value }, gap.blank.w - 4, this.deps.measure));
    }
    if (all.length) { this.set(now); this.deps.say(`${all.length} filled in from your details. Undo takes them out again.`); }
    return all.length;
  }
  /** What this form would add to the details kept. */
  learns(): Detail[] {
    const words = this.fields.filter((f) => f.kind === "text" && !f.secret && !f.comb).map((f) => ({ label: f.label, name: f.key, value: String(this.filled.values[f.key] ?? "") }));
    const placed = this.filled.items.flatMap((i) => (i.kind === "text" && i.label && !i.cells ? [{ label: i.label, value: i.text }] : []));
    return learnt([...words, ...placed].filter((a) => a.value.trim()), this.details);
  }
  async remember(more: readonly Detail[]): Promise<void> { if (more.length) await this.changeDetails((d) => added(d, more)); }
  async forgetDetail(d: Detail | null): Promise<void> { await this.changeDetails((all) => (d ? all.filter((o) => o.kind !== d.kind || o.value !== d.value) : [])); }
  private async changeDetails(fn: (d: Detail[]) => Detail[]): Promise<void> { this.details = await this.deps.store.changeDetails(fn) ?? fn(this.details); this.tell(); }

  show(s: Shown): void { this.commit(); this.shown = s; if (s !== "sign") this.waiting = null; this.tell(); }

  // ---------------------------------------------------------------- keeping it

  private keepSoon(): void { clearTimeout(this.timer); this.timer = setTimeout(() => void this.keep(), DRAFT_MS); }
  /** Puts what is filled in so far into storage now. */
  async keep(): Promise<boolean> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const t = this.typing, now = t?.text.trim() ? withItem(this.filled, t) : this.filled, next = isEmpty(now) || !this.dirty ? null : this.packed(now);
    const run = this.writing.then(async () => {
      const ok = await this.deps.store.keepDraft(this.deps.key, next, undefined, this.base);
      if (ok) this.base = next ?? { values: {}, items: [] };
      else if (next && !this.refused) this.deps.problem?.(NOT_KEPT);
      this.refused = !ok;
      return ok;
    });
    this.writing = run;
    return run;
  }
  /** A copy was saved: there is nothing to come back to until something changes. */
  saved(): void { this.dirty = false; void this.keep(); this.tell(); }
  close(): void { this.commit(); if (this.timer) void this.keep(); this.over = true; this.listeners.clear(); }
}

export const blankId = (page: number, b: Blank): string => `blank-${page}-${Math.round(b.x)}-${Math.round(b.y)}`;
