// What is being filled in, while it is: the fields, what was typed into them and put on the pages, and the copy of that kept on
// this device (storage.kv, one key for each PDF and workspace) until the person clears it. The page layers and the panel read it
// and redraw only for what they show. The rules are model.ts's.
import {
  canFill, clampSize, holdsWork, inTabOrder, isEmpty, ITEM_SIZE, MAX_ITEMS, mergeDrafts, newDraft, nextEmpty, progressOf, readDraft, tabStops,
  type Draft, type Field, type FieldValue, type Item, type MarkShape, type TabOrder, type Turn, type WordsItem,
} from "./model";

export interface KeepKv {
  get(key: string, workspace?: string): Promise<unknown>;
  set(key: string, value: unknown, workspace?: string): Promise<void>;
  delete(key: string, workspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, workspace?: string): Promise<boolean | undefined>;
}
export interface KeepAt { kv: KeepKv; key: string; workspace: string }
export type Tool = "words" | "tick" | "cross" | "date";

/** How long after the last change the draft is written. */
const WRITE_MS = 500;
const TRIES = 5;

export class FillStore {
  fields: Field[];
  /** The field the person is in or last went to. */
  at: string | null = null;
  tool: Tool | null = null;
  selected: string | null = null;
  /** The words being typed, when `selected` is open for typing. */
  editing: string | null = null;
  /** The size the next words are put down with: the last one used. */
  wordsSize: number = ITEM_SIZE.words;
  /** What the last removal took, for Undo. */
  undo: { text: string; run(): void } | null = null;
  /** The last change could not be kept on this device. */
  unkept = false;
  /** The PDF is not the one these answers were typed into. */
  otherVersion = false;
  /** A field to bring the keyboard to once its page is there. */
  wanted: string | null = null;
  private draft: Draft;
  private originals = new Map<string, FieldValue>();
  private byKey = new Map<string, Field>();
  private byWidget = new Map<string, Field>();
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writes: Promise<void> = Promise.resolve();
  private dirty = false;
  private itemList: Item[] | null = null;
  private stopList: string[] | null = null;
  private clock = 0;
  version = 0;

  constructor(fields: Field[], private doc: string, private keep: KeepAt | null, private now: () => number = Date.now) {
    this.fields = fields;
    this.draft = newDraft(doc);
    this.index();
  }
  private index() {
    this.byKey = new Map(this.fields.map((f) => [f.key, f]));
    this.originals = new Map(this.fields.map((f) => [f.key, f.value]));
    this.byWidget = new Map(this.fields.flatMap((f) => f.widgets.map((w) => [w.id, f] as const)));
    this.stopList = null;
  }
  subscribe = (fn: () => void): (() => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private tell() { this.version++; for (const fn of [...this.listeners]) fn(); }
  /** Later than anything stamped before, also when the clock has stood still. */
  private stamp(): number { this.clock = Math.max(this.clock + 1, this.now()); return this.clock; }

  /** What pdf-lib found in the file: the order of the boxes, the marks they ask for and names pdf.js does not give. */
  dress({ order, shapes, names }: { order: ReadonlyMap<number, TabOrder>; shapes: ReadonlyMap<string, MarkShape>; names: ReadonlyMap<string, string> }, turnOfPage: (page: number) => Turn) {
    this.fields = inTabOrder(this.fields, order, turnOfPage);
    for (const f of this.fields) for (const w of f.widgets) { const s = shapes.get(w.id), name = names.get(w.id); if (s) w.shape = s; if (name) f.label = name; }
    this.index();
    this.tell();
  }

  // ---- answers ----
  field = (key: string | null): Field | undefined => (key === null ? undefined : this.byKey.get(key));
  fieldOf = (widget: string): Field | undefined => this.byWidget.get(widget);
  value = (f: Field): FieldValue => { const e = this.draft.values[f.key]; return e && e.v !== null ? e.v : this.originals.get(f.key) ?? (f.kind === "list" ? [] : ""); };
  changed = (f: Field): boolean => { const v = this.draft.values[f.key]?.v; return v !== undefined && v !== null && JSON.stringify(v) !== JSON.stringify(this.originals.get(f.key)); };
  setValue(f: Field, v: FieldValue) {
    if (!canFill(f)) return;
    this.draft.values[f.key] = { t: this.stamp(), v };
    if (f.kind === "radio") this.stopList = null;
    this.touched();
  }
  progress() { return progressOf(this.fields, this.value); }
  nextEmpty(): Field | null { return nextEmpty(this.fields, this.value, this.at); }
  /** Answers kept from another version of this PDF that has no such box: shown, never dropped without a word. */
  homeless(): { name: string; text: string }[] {
    return Object.entries(this.draft.values).filter(([k, e]) => !this.byKey.has(k) && e.v !== null && !isEmpty(e.v))
      .map(([k, e]) => ({ name: k.slice(k.indexOf(":") + 1), text: Array.isArray(e.v) ? e.v.join(", ") : e.v ?? "" }));
  }

  // ---- going through the boxes ----
  stops(): string[] { this.stopList ??= tabStops(this.fields, this.value); return this.stopList; }
  /** The box after (or before) this one in the form's own order; null past the ends. */
  step(widget: string, by: 1 | -1): string | null {
    const f = this.fieldOf(widget), stops = this.stops();
    let i = stops.indexOf(widget);
    if (i < 0 && f) i = stops.findIndex((id) => this.fieldOf(id) === f);
    return i < 0 ? null : stops[i + by] ?? null;
  }
  visit(key: string | null) { if (this.at !== key) { this.at = key; this.tell(); } }
  want(widget: string | null) { this.wanted = widget; if (widget) this.at = this.fieldOf(widget)?.key ?? this.at; this.tell(); }

  // ---- things on the pages ----
  items(): Item[] {
    this.itemList ??= Object.values(this.draft.items).flatMap((e) => (e.v ? [e.v] : [])).sort((a, b) => a.page - b.page || (a.id < b.id ? -1 : 1));
    return this.itemList;
  }
  item = (id: string | null): Item | undefined => (id === null ? undefined : this.draft.items[id]?.v ?? undefined);
  arm(tool: Tool | null) { this.tool = tool; if (tool) { this.selected = null; this.editing = null; } this.tell(); }
  add(item: Item, edit = false): boolean {
    if (this.items().length >= MAX_ITEMS) return false;
    this.draft.items[item.id] = { t: this.stamp(), v: item };
    this.selected = item.id;
    this.editing = edit ? item.id : null;
    this.touched();
    return true;
  }
  patch(id: string, part: Partial<Pick<WordsItem, "x" | "y" | "size" | "text">>) {
    const it = this.item(id);
    if (!it) return;
    const next = { ...it, ...part, ...(part.size === undefined ? {} : { size: clampSize(part.size) }) } as Item;
    if (next.kind === "words") this.wordsSize = next.size;
    this.draft.items[id] = { t: this.stamp(), v: next };
    this.touched();
  }
  remove(id: string) {
    const it = this.item(id);
    if (!it) return;
    this.draft.items[id] = { t: this.stamp(), v: null };
    if (this.selected === id) { this.selected = null; this.editing = null; }
    const empty = it.kind === "words" && !it.text.trim();
    this.touched();
    if (!empty) this.offerUndo(it.kind === "words" ? "Words removed" : it.kind === "tick" ? "Tick removed" : "Cross removed", () => { this.add(it); });
  }
  select(id: string | null, edit = false) {
    const next = edit ? id : null;
    if (this.selected === id && this.editing === next) return;
    // Words left empty were never anything.
    const left = this.item(this.selected);
    this.selected = id;
    this.editing = next;
    if (left && left.id !== id && left.kind === "words" && !left.text.trim()) { this.remove(left.id); return; }
    this.tell();
  }
  private offerUndo(text: string, run: () => void) { this.undo = { text, run: () => { this.undo = null; run(); } }; this.tell(); }

  // ---- keeping it ----
  holds(): boolean { return holdsWork(this.draft); }
  private touched() {
    this.itemList = null;
    this.undo = null;
    this.draft.at = this.clock;
    this.dirty = true;
    this.tell();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), WRITE_MS);
  }
  /** What is kept for this PDF, read before anything is typed. */
  async read(): Promise<void> {
    if (!this.keep) return;
    const had = readDraft(await this.keep.kv.get(this.keep.key, this.keep.workspace));
    if (had) this.take(mergeDrafts(had, this.draft), holdsWork(had) && !!had.doc && !!this.doc && had.doc !== this.doc);
  }
  private take(d: Draft, other = this.otherVersion) {
    this.draft = { ...d, doc: this.doc };
    this.otherVersion = other;
    this.clock = Math.max(this.clock, ...Object.values(d.values).map((e) => e.t), ...Object.values(d.items).map((e) => e.t), d.at);
    this.itemList = this.stopList = null;
    this.tell();
  }
  /** Writes what has changed, joined with what another pane of the same PDF has written meanwhile. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const keep = this.keep;
    if (!this.dirty) return this.writes;
    this.writes = this.writes.then(async () => {
      if (!this.dirty) return;
      if (!keep) { this.unkept = true; return; }
      this.dirty = false;
      try {
        for (let i = 0; i < TRIES; i++) {
          const cur = await keep.kv.get(keep.key, keep.workspace), stored = readDraft(cur), next = mergeDrafts(stored, this.draft);
          const swapped = keep.kv.compareExchange ? await keep.kv.compareExchange(keep.key, cur ?? undefined, next, keep.workspace) : undefined;
          if (swapped === false) continue;
          if (swapped === undefined) await keep.kv.set(keep.key, next, keep.workspace);
          const news = stored && (Object.entries(stored.values).some(([k, e]) => e.t > (this.draft.values[k]?.t ?? -1)) || Object.entries(stored.items).some(([k, e]) => e.t > (this.draft.items[k]?.t ?? -1)));
          if (news) this.take(mergeDrafts(stored, this.draft));
          if (this.unkept) { this.unkept = false; this.tell(); }
          return;
        }
        throw new Error("The draft kept changing.");
      } catch (e) {
        console.warn("reader: what was typed could not be kept", e);
        this.dirty = true;
        if (!this.unkept) { this.unkept = true; this.tell(); }
      }
    });
    return this.writes;
  }
  /** Forgets everything typed into this PDF, here and on this device. One Undo brings it back. */
  async clear(): Promise<void> {
    const had = this.draft, keep = this.keep;
    clearTimeout(this.timer);
    await this.writes;
    this.dirty = false;
    if (keep) await keep.kv.delete(keep.key, keep.workspace);
    this.draft = newDraft(this.doc);
    this.selected = this.editing = this.tool = null;
    this.otherVersion = false;
    this.itemList = this.stopList = null;
    this.offerUndo("Cleared", () => { this.draft = mergeDrafts(had, this.draft); this.touched(); });
  }
}
