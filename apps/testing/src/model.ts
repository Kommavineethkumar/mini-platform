// The state of the view and everything that changes it. The model holds what a person typed as they typed it, secrets too,
// in memory; `store.ts` is the only way out of it to disk, and takes every secret away.
import { labelOf, splitUrl, takeSignIn, withScheme } from "./core/address";
import { type Opened, fileName, writeFile } from "./core/file";
import { type Book, EMPTY_BOOK, noteOne, noteRun } from "./core/history";
import { type PageCheck, freshRef, pageReq } from "./core/pages";
import { alike, cleanValues, mergeCollection, mergeValues } from "./core/merge";
import { practiceSet } from "./core/practice";
import { copyReq, newCollection, newReq } from "./core/request";
import { type Deps, type Outcome, type RunResult, judge, runAll, runOne } from "./core/run";
import { scrubCollection, scrubReq, secretValue } from "./core/secrets";
import { type Place, NO_VALUES, changeBook, dropCollection, joinCollection, joinValues, loadBooks, loadCollections, loadPlace, loadValues, orderKept, saveOrder, savePlace, savePretend, saveTable, type Tabled } from "./core/store";
import { type Answer, type Collection, type NamedValue, type Req, type ValueSet, type Values, newId } from "./core/types";
import { type Lookup, lookIn } from "./core/values";
import { readCurl, looksLikeCurl } from "./core/curl";
import { type LabsOn, type Services, explain } from "./host";
import type { Pretend } from "./core/pretend";
import type { Watch } from "./core/watch";
import { Compare, type Comparison } from "./compare";
import { Pretending, type Standing } from "./pretend";
import { type Grid, type InRow, Rows } from "./rows";
import { type Trying, Watching } from "./watch";

/** The collection that is never saved: what another app or an agent filled in, until the person keeps it. */
export const DRAFT = "draft";
export interface Live { set: string; at: number; doing?: string; done: Outcome[]; result?: RunResult; setName?: string }
export interface Kept { value: string; from: string }
export interface State {
  ready: boolean; error?: string; saveError?: string;
  sets: Collection[]; books: Record<string, Book>; values: Values;
  /** What is shown: a request, a collection's run, or nothing yet. */
  set?: string; request?: string; view: "request" | "run" | "compare" | "pretend";
  labs: LabsOn;
  /** Labs, "Run once for each row": each collection's table, the grid of the last run, and the row a request is looked at with. */
  /** Labs, "Compare two servers". */
  compare?: Comparison;
  /** Labs, "Run by itself": what is kept of each, when it runs next, and a try that is going on. */
  watches: Record<string, Watch>; times: Record<string, { every: number; next?: number }>; trying?: Trying;
  /** Labs, "Pretend server": the answers kept for each collection, and the server while it runs. */
  pretends: Record<string, Pretend>; pretending?: Standing;
  tables: Record<string, Tabled>; grid?: Grid; inRow?: InRow;
  outcomes: Record<string, Outcome>; sending: Record<string, number>; run?: Live;
  kept: Record<string, Kept>;
  /** The Browser's page checks, while its Labs switch is on. */
  pages?: PageCheck[];
  /** What a pasted command could not bring along, by request. */
  notes: Record<string, string[]>;
  toast?: { id: number; text: string; undo?: () => void; bad?: boolean };
}

type Change<T> = (v: T) => T;
const swap = <T extends { id: string }>(list: readonly T[], id: string, change: Change<T>): T[] => list.map((x) => (x.id === id ? change(x) : x));
export function moved<T>(list: readonly T[], from: number, to: number): T[] { const out = [...list], [x] = out.splice(from, 1); if (x !== undefined) out.splice(Math.max(0, Math.min(out.length, to)), 0, x); return out; }

export class Tests {
  state: State = { ready: false, sets: [], books: {}, values: { sets: [], active: "" }, view: "request", labs: { rows: false, compare: false, watch: false, pretend: false }, pretends: {}, tables: {}, watches: {}, times: {}, outcomes: {}, sending: {}, kept: {}, notes: {} };
  private heard = new Set<() => void>();
  private dirty = new Map<string, ReturnType<typeof setTimeout> | 0>();
  private unsaved = new Map<string, () => Promise<void>>();
  /** What was last read or written of each collection, and of the values: what another window changed since is told by it. */
  private known = new Map<string, Collection>();
  private knownValues: Values = NO_VALUES;
  /** Deleted here. */
  private gone = new Set<string>();
  private line: Promise<unknown> = Promise.resolve();
  private held = false;
  private runs = 0;
  private stop = false;
  readonly rows = new Rows(this);
  readonly compare = new Compare(this);
  readonly watching = new Watching(this);
  readonly pretend = new Pretending(this);
  constructor(readonly host: Services, private saveMs = 500) { this.state = { ...this.state, labs: host.labs((labs) => { const { watch } = this.state.labs; this.put({ labs }); if (labs.watch && !watch) void this.watching.load(); if (!labs.pretend) void this.pretend.stop(); }) }; this.subscribe(() => this.pretend.follow()); }

  subscribe = (fn: () => void): (() => void) => { this.heard.add(fn); return () => this.heard.delete(fn); };
  /** For this class and the parts of it in files of their own (rows.ts). */
  put(patch: Partial<State>): void { this.state = { ...this.state, ...patch }; for (const fn of this.heard) fn(); }

  // ---------------------------------------------------------------- opening

  async load(): Promise<void> {
    try {
      const { cap } = this.host, [sets, values, place] = await Promise.all([loadCollections(cap), loadValues(cap), loadPlace(cap)]);
      this.known = new Map(sets.map((s) => [s.id, s]));
      this.knownValues = values;
      const books = await loadBooks(cap, sets.map((s) => s.id));
      await Promise.all([this.rows.load(sets.map((s) => s.id)), this.pretend.load(sets.map((s) => s.id))]);
      const set = sets.find((s) => s.id === place.set) ?? sets[0], request = set?.requests.find((r) => r.id === place.request) ?? set?.requests[0];
      this.put({ ready: true, error: undefined, sets: [...this.state.sets.filter((s) => s.id === DRAFT), ...sets], values, books, ...(this.state.set ? {} : { set: set?.id, request: request?.id }) });
      void this.watching.load();
    } catch (e) { this.put({ error: explain(e) }); }
  }
  /** A run from the command bar may have ended while this view was out of sight. */
  async refreshBooks(): Promise<void> {
    try { const books = await loadBooks(this.host.cap, this.state.sets.filter((s) => s.id !== DRAFT).map((s) => s.id)); const { run } = this.state, newest = run?.result && books[run.set]?.runs.at(-1);
      this.put({ books: { ...this.state.books, ...books }, ...(newest && newest.at > (run?.result?.at ?? 0) ? { run: undefined } : {}) });
      await this.watching.load();
    } catch { /* the ones here stay */ }
  }

  /** Asks the Browser for its page checks. They are its own: a row only names one, and shows it as it is there now. */
  async loadPages(): Promise<void> {
    const pages = await this.host.pages();
    this.put({ pages: pages ?? undefined });
    if (pages?.length) for (const s of this.state.sets) {
      const requests = s.requests.map((r) => { if (!r.page) return r; const page = freshRef(r.page, pages.find((p) => p.id === r.page?.check)); return JSON.stringify(page) === JSON.stringify(r.page) ? r : { ...r, page }; });
      if (requests.some((r, i) => r !== s.requests[i])) this.changeSet(s.id, (x) => ({ ...x, requests }));
    }
  }
  addPage(c: PageCheck, to?: string): void { this.add(pageReq(c), to); }

  setOf(id = this.state.set): Collection | undefined { return this.state.sets.find((s) => s.id === id); }
  find(id = this.state.request): { set: Collection; req: Req } | undefined {
    for (const set of this.state.sets) { const req = set.requests.find((r) => r.id === id); if (req) return { set, req }; }
    return undefined;
  }
  activeSet(): ValueSet | undefined { const { values } = this.state; return values.sets.find((s) => s.id === values.active) ?? values.sets[0]; }
  /** What a name stands for now: kept from an answer, else in the row that is looked at, else in the set in use. */
  get look(): Lookup { const kept = Object.fromEntries(Object.entries(this.state.kept).map(([k, v]) => [k, v.value])); return this.rows.look(lookIn(this.activeSet(), kept), kept); }
  private judged(req: Req, a: Answer): Outcome { return judge(req, a, this.state.labs.rows ? this.look : undefined); }

  // ---------------------------------------------------------------- saving

  private save(id: string): void {
    if (id === DRAFT) return;
    clearTimeout(this.dirty.get(id) || undefined);
    this.dirty.set(id, this.held ? 0 : setTimeout(() => void this.write(id), this.saveMs));
  }
  /** While an address is being typed nothing is written: a password in it may not look like one yet. */
  hold(on: boolean): void { this.held = on; if (!on) void this.flush(); }
  async flush(): Promise<void> { await Promise.all([orderKept(), ...[...this.unsaved].filter(([k]) => !this.dirty.has(k.slice(4))).map(([, again]) => again()), ...[...this.dirty.keys()].map((id) => this.write(id))]); }
  private async write(id: string): Promise<void> {
    clearTimeout(this.dirty.get(id) || undefined);
    this.dirty.delete(id);
    const c = this.state.sets.find((s) => s.id === id);
    if (!c) return;
    await this.keep(`set:${id}`, () => this.inLine(async () => {
      const now = this.state.sets.find((s) => s.id === id);
      if (!now) return;
      const kept = await joinCollection(this.host.cap, now, this.known.get(id));
      if (!this.gone.has(id)) this.join(id, kept, scrubCollection(now));
    }));
  }
  private keepOrder(): void { void this.keep("order", () => saveOrder(this.host.cap, this.state.sets.filter((s) => s.id !== DRAFT).map((s) => s.id), this.gone)); }
  /** One save after another: a slow one never puts back what a later one changed. */
  private inLine(save: () => Promise<unknown>): Promise<unknown> { const run = this.line.then(save); this.line = run.catch(() => {}); return run; }
  /** Folds what is kept of a collection into the one held here. Whatever was typed here since `base` stays. */
  private join(id: string, kept: Collection, base = this.known.get(id)): void {
    this.known.set(id, kept);
    const ours = this.state.sets.find((s) => s.id === id);
    if (!ours || alike(kept, base)) return;
    this.put({ sets: swap(this.state.sets, id, (c) => mergeCollection(base, c, kept)) });
    this.seen();
  }
  private joinedValues(kept: Values, base: Values): void { this.knownValues = kept; if (!alike(kept, base)) this.put({ values: mergeValues(base, this.state.values, kept) }); }
  /** What is open may have been deleted in another window: the next thing takes its place. */
  private seen(): void {
    const { set, request, view } = this.state, c = this.state.sets.find((s) => s.id === set) ?? this.state.sets[0];
    if (c?.id !== set) this.put({ set: c?.id, request: c?.requests[0]?.id, view: "request" });
    else if (view === "request" && c && !c.requests.some((r) => r.id === request)) this.put({ request: c.requests[0]?.id });
  }
  /** Another window, or this one, wrote something: what is new in it shows here. In line with the saves, so it never reads what one of them is about to change. */
  follow(): Promise<unknown> {
    const { cap } = this.host;
    if (!this.state.ready) return Promise.resolve();
    return this.inLine(async () => {
      await orderKept();
      const [sets, values] = await Promise.all([loadCollections(cap), loadValues(cap)]), there = new Set(sets.map((s) => s.id)), waits = (id: string) => this.dirty.has(id) || this.unsaved.has(`set:${id}`);
      if (values !== NO_VALUES) this.joinedValues(values, this.knownValues);
      const fresh = sets.filter((s) => !this.gone.has(s.id) && !this.state.sets.some((x) => x.id === s.id)), lost = this.state.sets.filter((s) => this.known.has(s.id) && !there.has(s.id));
      for (const s of sets) if (!this.gone.has(s.id)) this.join(s.id, s);
      if (!fresh.length && !lost.length) return;
      for (const s of lost) this.known.delete(s.id);
      // One that was deleted there goes here too, unless something in it waits to be saved: then it takes its place in the list again.
      const left = this.state.sets.filter((s) => !lost.some((x) => x.id === s.id) || waits(s.id)), rank = new Map(sets.map((s, i) => [s.id, i])), at = (s: Collection) => (s.id === DRAFT ? -1 : rank.get(s.id) ?? sets.length);
      this.put({ sets: [...left, ...fresh].sort((a, b) => at(a) - at(b)) });
      this.seen();
      if (lost.some((s) => waits(s.id))) this.keepOrder();
      if (fresh.length) await this.refreshBooks();
    }).catch(() => { /* what is here stays, and the next change or the next look reads again */ });
  }
  /** Saves one thing. When that fails it is said, and it stays on the list of what "Try again", the next `flush`, saves as it is by then. */
  async keep(what: string, save: () => Promise<unknown>, words = "Your changes are"): Promise<void> {
    try {
      await save();
      this.unsaved.delete(what);
      if (!this.unsaved.size && this.state.saveError) this.put({ saveError: undefined });
    } catch (e) { this.unsaved.set(what, () => this.keep(what, save, words)); this.put({ saveError: `${words} not being saved. ${explain(e)}` }); }
  }
  private here(p: Place): void { if (p.set !== DRAFT) savePlace(this.host.cap, p).catch(() => {}); }

  // ---------------------------------------------------------------- what is shown

  show(request: string): void {
    const at = this.find(request);
    if (!at) return;
    this.put({ set: at.set.id, request, view: "request", ...(this.state.inRow && this.state.inRow.set !== at.set.id ? { inRow: undefined } : {}) });
    this.here({ set: at.set.id, request });
  }
  showRun(set: string): void { this.put({ set, view: "run" }); }
  say(text: string, undo?: () => void, bad?: boolean): void { this.put({ toast: { id: Date.now() + Math.random(), text, ...(undo ? { undo } : {}), ...(bad ? { bad } : {}) } }); }
  hush(): void { this.put({ toast: undefined }); }

  // ---------------------------------------------------------------- requests

  change(id: string, change: Change<Req>): void {
    const at = this.find(id);
    if (!at) return;
    const req = change(at.req), old = this.state.outcomes[id];
    const outcomes = old?.answer && (req.checks !== at.req.checks || req.keeps !== at.req.keeps) ? { ...this.state.outcomes, [id]: { ...this.judged(req, old.answer), at: old.at } } : this.state.outcomes;
    this.put({ sets: swap(this.state.sets, at.set.id, (s) => ({ ...s, requests: swap(s.requests, id, () => req) })), outcomes });
    if (outcomes !== this.state.outcomes || outcomes[id] !== old) this.keepValues(outcomes[id]);
    this.save(at.set.id);
  }
  /** Fills a request from a curl command. Its name, checks and place in the list stay. */
  paste(id: string, text: string): boolean {
    const r = readCurl(text);
    if (!r.ok) { this.say(r.error, undefined, true); return false; }
    const before = this.find(id)?.req;
    this.change(id, (q) => ({ ...r.req, id: q.id, name: q.name, checks: q.checks, keeps: q.keeps }));
    this.put({ notes: { ...this.state.notes, [id]: r.notes }, outcomes: without(this.state.outcomes, id) });
    if (before?.url.trim()) this.say("Request replaced by the command", () => this.change(id, () => before));
    return true;
  }
  /** Moves a user name and password out of the address, into Sign-in. */
  tidy(id: string): void {
    const q = this.find(id)?.req, t = q && takeSignIn(q.url);
    if (!q || !t) return;
    this.change(id, (r) => ({ ...r, url: t.url, ...(r.signIn.as === "none" ? { signIn: { as: "basic" as const, name: "", user: t.user, secret: t.secret } } : {}) }));
  }

  /** Adds a request after the one shown, in the collection given, the open one, or a first one. */
  add(req: Req, to?: string, show = true): string {
    let set = this.state.sets.find((s) => s.id === (to ?? this.state.set) && s.id !== DRAFT) ?? this.state.sets.find((s) => s.id !== DRAFT);
    if (!set) { set = newCollection("My requests"); this.put({ sets: [...this.state.sets, set] }); this.keepOrder(); }
    const { id } = set, at = show ? set.requests.findIndex((r) => r.id === this.state.request) : -1;
    this.put({ sets: swap(this.state.sets, id, (s) => ({ ...s, requests: at < 0 ? [...s.requests, req] : [...s.requests.slice(0, at + 1), req, ...s.requests.slice(at + 1)] })) });
    this.save(id);
    if (show) this.show(req.id);
    return req.id;
  }
  /** An empty request to fill in: the one that is already there, if nothing was typed in it yet. */
  blank(to?: string): void {
    const set = this.setOf(to ?? this.state.set), old = set && set.id !== DRAFT ? set.requests.find((r) => !r.page && !r.url && !r.name && !r.headers.length && !r.checks.length && r.body.kind === "none") : undefined;
    if (old) this.show(old.id); else this.add(newReq(), to);
  }
  /** A request from what someone pasted: an address, or a whole curl command. */
  fromText(text: string): { req: Req; notes: string[] } | { error: string } {
    const t = text.trim();
    if (!looksLikeCurl(t)) {
      const taken = takeSignIn(t), url = withScheme(taken?.url ?? t);
      return { req: newReq({ url, ...(taken ? { signIn: { as: "basic", name: "", user: taken.user, secret: taken.secret } } : {}) }), notes: [] };
    }
    const r = readCurl(t);
    return r.ok ? r : { error: r.error };
  }
  /** Filled in by someone else: shown as not saved, and sent only when the person presses Send. */
  draft(text: string): boolean {
    const r = this.fromText(text);
    if ("error" in r) { this.say(r.error, undefined, true); return false; }
    const c: Collection = { id: DRAFT, name: "Not saved yet", requests: [r.req] };
    this.put({ sets: [c, ...this.state.sets.filter((s) => s.id !== DRAFT)], notes: { ...this.state.notes, [r.req.id]: r.notes }, set: DRAFT, request: r.req.id, view: "request" });
    return true;
  }
  keepDraft(): void {
    const req = this.setOf(DRAFT)?.requests[0];
    if (!req) return;
    this.put({ sets: this.state.sets.filter((s) => s.id !== DRAFT), set: undefined });
    this.add(req);
    this.say("Saved");
  }
  dropDraft(): void {
    const rest = this.state.sets.filter((s) => s.id !== DRAFT), first = rest[0];
    this.put({ sets: rest, set: first?.id, request: first?.requests[0]?.id });
  }

  noteDown(id: string, notes: string[]): void { if (notes.length) this.put({ notes: { ...this.state.notes, [id]: notes } }); }
  hushNotes(id: string): void { this.put({ notes: without(this.state.notes, id) }); }

  duplicate(id: string): void {
    const at = this.find(id);
    if (!at) return;
    this.put({ request: id });
    this.add({ ...copyReq(at.req), name: `${labelOf(at.req)} copy` }, at.set.id);
  }
  remove(id: string): void {
    const at = this.find(id);
    if (!at) return;
    const i = at.set.requests.findIndex((r) => r.id === id), rest = at.set.requests.filter((r) => r.id !== id), next = rest[Math.min(i, rest.length - 1)];
    this.put({ sets: swap(this.state.sets, at.set.id, (s) => ({ ...s, requests: rest })), ...(this.state.request === id ? { request: next?.id } : {}) });
    this.save(at.set.id);
    this.say(`Deleted “${labelOf(at.req)}”`, () => {
      this.put({ sets: swap(this.state.sets, at.set.id, (s) => ({ ...s, requests: [...s.requests.slice(0, i), at.req, ...s.requests.slice(i)] })) });
      this.save(at.set.id);
      this.show(id);
    });
  }
  /** Moves a request to `to` in the same collection or another one. */
  move(id: string, toSet: string, to: number): void {
    const at = this.find(id), target = this.setOf(toSet);
    if (!at || !target || toSet === DRAFT || at.set.id === DRAFT) return;
    const from = at.set.requests.findIndex((r) => r.id === id);
    if (at.set.id === toSet) { if (from === to) return; this.put({ sets: swap(this.state.sets, toSet, (s) => ({ ...s, requests: moved(s.requests, from, to) })) }); }
    else {
      this.put({ sets: this.state.sets.map((s) => (s.id === at.set.id ? { ...s, requests: s.requests.filter((r) => r.id !== id) } : s.id === toSet ? { ...s, requests: [...s.requests.slice(0, to), at.req, ...s.requests.slice(to)] } : s)), ...(this.state.request === id ? { set: toSet } : {}) });
      this.save(at.set.id);
    }
    this.save(toSet);
  }

  // ---------------------------------------------------------------- collections

  addSet(c: Collection, show = true): void {
    this.put({ sets: [...this.state.sets, c], books: { ...this.state.books, [c.id]: EMPTY_BOOK } });
    this.keepOrder();
    this.save(c.id);
    if (show) { this.put({ set: c.id, request: c.requests[0]?.id, view: "request" }); this.here({ set: c.id, request: c.requests[0]?.id }); }
  }
  addPractice(): void { this.addSet(practiceSet()); }
  changeSet(id: string, change: Change<Collection>): void { this.put({ sets: swap(this.state.sets, id, change) }); this.save(id); }
  duplicateSet(id: string): void { const c = this.setOf(id); if (c) this.addSet({ ...c, id: newId("c"), name: `${c.name} copy`, requests: c.requests.map(copyReq) }); }
  moveSet(id: string, by: number): void {
    const i = this.state.sets.findIndex((s) => s.id === id), to = i + by;
    if (i < 0 || to < 0 || to >= this.state.sets.length || this.state.sets[to]?.id === DRAFT) return;
    this.put({ sets: moved(this.state.sets, i, to) });
    this.keepOrder();
  }
  removeSet(id: string): void {
    const i = this.state.sets.findIndex((s) => s.id === id), c = this.state.sets[i], book = this.state.books[id] ?? EMPTY_BOOK, watch = this.state.watches[id];
    if (!c) return;
    const rest = this.state.sets.filter((s) => s.id !== id), next = rest[Math.min(i, rest.length - 1)];
    clearTimeout(this.dirty.get(id) || undefined);
    this.dirty.delete(id);
    this.known.delete(id);
    this.gone.add(id);
    this.put({ sets: rest, ...(this.state.set === id ? { set: next?.id, request: next?.requests[0]?.id, view: "request" as const } : {}) });
    this.keepOrder();
    const off = watch ? this.watching.turnOff(id) : undefined;
    void dropCollection(this.host.cap, id).catch(() => {});
    this.say(`Deleted “${c.name}”`, () => {
      this.gone.delete(id);
      this.put({ sets: [...this.state.sets.slice(0, i), c, ...this.state.sets.slice(i)], books: { ...this.state.books, [id]: book }, set: id, request: c.requests[0]?.id });
      this.keepOrder();
      this.save(id);
      const tabled = this.state.tables[id];
      if (tabled) void saveTable(this.host.cap, id, tabled).catch(() => {});
      if (this.state.pretends[id]) void savePretend(this.host.cap, id, this.pretend.of(id)).catch(() => {});
      if (watch) void off?.then(() => this.watching.back(id, watch));
      if (book.runs.length || Object.keys(book.last).length) void changeBook(this.host.cap, c, () => book).catch(() => {});
    });
  }
  exportSet(id: string): { left: string[] } | null {
    const c = this.setOf(id);
    if (!c) return null;
    const f = writeFile(c, this.activeSet());
    if (!this.host.download(fileName(c.name), f.text)) { this.say("This collection could not be saved as a file here.", undefined, true); return null; }
    return { left: f.left };
  }
  /** Adds what a file held, once it was looked over. Its values go into the set in use, and never over one that is there. */
  addOpened(o: Opened): void {
    this.addSet(o.collection);
    if (o.values.length) this.changeValues((v) => intoSet(v, (list) => [...list, ...o.values.filter((x) => !list.some((y) => y.name === x.name))]));
  }

  // ---------------------------------------------------------------- values

  changeValues(change: Change<Values>): void {
    const values = change(this.state.values);
    this.put({ values });
    void this.keep("values", () => this.inLine(async () => { const now = this.state.values; this.joinedValues(await joinValues(this.host.cap, now, this.knownValues), cleanValues(now)); }));
  }
  setValue(name: string, value: string): void {
    this.changeValues((v) => intoSet(v, (list) => (list.some((x) => x.name === name) ? list.map((x) => (x.name === name ? { id: x.id, name, value } : x)) : [...list, { id: newId("n"), name, value }])));
    if (this.state.kept[name]) this.put({ kept: without(this.state.kept, name) });
  }
  private keepValues(o: Outcome | undefined): void {
    if (o?.kept.length) this.put({ kept: { ...this.state.kept, ...Object.fromEntries(o.kept.map((k) => [k.name, { value: k.value, from: o.id }])) } });
  }

  // ---------------------------------------------------------------- sending

  readonly deps: Deps = { send: (w) => this.host.send(w), page: (check, values, stopped) => this.host.runPage(check, values, stopped), now: () => Date.now() };

  async send(id: string): Promise<void> {
    this.tidy(id);
    const at = this.find(id);
    if (!at || this.state.sending[id]) return;
    const ticket = Date.now() + Math.random();
    this.put({ sending: { ...this.state.sending, [id]: ticket }, notes: without(this.state.notes, id) });
    const o = await runOne(at.req, this.look, { ...this.deps, fillChecks: this.state.labs.rows }, () => this.state.sending[id] !== ticket);
    if (this.state.sending[id] !== ticket) return; // Cancelled, or the request is gone.
    this.settle(o);
    if (at.set.id === DRAFT || o.state === "blocked") return;
    try { const book = await changeBook(this.host.cap, at.set, (b) => noteOne(b, o)); this.put({ books: { ...this.state.books, [at.set.id]: book } }); } catch { /* the result is on screen; only its memory is lost */ }
  }
  private settle(o: Outcome): void {
    // Checks may have changed while the answer was on its way.
    const req = this.find(o.id)?.req, now = o.answer && req ? { ...this.judged(req, o.answer), at: o.at } : o;
    this.put({ sending: without(this.state.sending, o.id), outcomes: { ...this.state.outcomes, [o.id]: now } });
    this.keepValues(now);
  }
  /** Stops waiting. What was sent is sent: the server may still act on it. */
  cancel(id: string): void { this.put({ sending: without(this.state.sending, id) }); this.say(this.find(id)?.req.page ? "Stopped waiting. The page check may still go on in the Browser." : "Stopped waiting. The server may still have received it."); }

  /** Is a run of any kind going on? One at a time. */
  busy(): boolean { return (!!this.state.run && !this.state.run.result) || !!this.state.grid?.live || !!this.state.compare?.live || !!this.state.trying?.live; }
  async runAll(id: string): Promise<void> {
    const c = this.setOf(id);
    if (!c?.requests.length || this.busy()) return;
    if (this.state.labs.rows && this.state.tables[id]) return this.rows.run(c);
    const set = this.activeSet(), setName = this.state.values.sets.length > 1 ? set?.name : undefined, turn = ++this.runs;
    this.stop = false;
    this.put({ inRow: undefined, run: { set: id, at: Date.now(), done: [], ...(setName ? { setName } : {}) }, set: id, view: "run" });
    const res = await runAll(c, set, { ...this.deps, fillChecks: this.state.labs.rows }, {
      start: (r) => { if (turn === this.runs && this.state.run) this.put({ run: { ...this.state.run, doing: r } }); },
      done: (o) => { if (turn !== this.runs || !this.state.run) return; this.put({ run: { ...this.state.run, doing: undefined, done: [...this.state.run.done, o] }, outcomes: { ...this.state.outcomes, [o.id]: o } }); },
      stopped: () => this.stop || turn !== this.runs,
    });
    if (turn !== this.runs || !this.state.run) return;
    this.put({ run: { ...this.state.run, doing: undefined, result: res }, kept: { ...this.state.kept, ...Object.fromEntries(res.outcomes.flatMap((o) => o.kept.map((k) => [k.name, { value: k.value, from: o.id }]))) } });
    if (id === DRAFT) return;
    try { const book = await changeBook(this.host.cap, c, (b) => noteRun(b, c, res, newId("u"), setName)); this.put({ books: { ...this.state.books, [id]: book } }); } catch (e) { this.say(`The result of this run was not kept. ${explain(e)}`, undefined, true); }
  }
  stopRun(): void {
    this.stop = true;
    const { run } = this.state;
    // The request on its way is not waited for.
    if (run && !run.result) { this.runs++; this.put({ run: { ...run, doing: undefined, result: { outcomes: run.done, ms: Date.now() - run.at, at: run.at, stopped: true, kept: {} } } }); }
  }

  // ---------------------------------------------------------------- Vault

  /** What is typed as this request's key goes to Vault, and a key that stands for it takes its place. */
  async toVault(id: string, header?: string): Promise<void> {
    const at = this.find(id);
    if (!at) return;
    const h = header ? at.req.headers.find((x) => x.id === header) : undefined, bearer = h && /^authorization$/i.test(h.name) ? /^bearer\s+([\s\S]+)$/i.exec(h.value)?.[1] : undefined;
    const sign = h ? { as: bearer ? "bearer" as const : "header" as const, name: bearer ? "" : h.name, user: "", secret: bearer ?? h.value } : at.req.signIn;
    const { authority } = splitUrl(withScheme(at.req.url)), site = /[{}]/.test(authority) || !authority ? at.set.name : authority;
    const item = await this.host.keepInVault(sign, site, `${site}${sign.as === "basic" && sign.user ? ` (${sign.user})` : ""}`);
    this.change(id, (r) => ({ ...r, headers: h ? r.headers.filter((x) => x.id !== h.id) : r.headers, signIn: { as: sign.as, name: sign.name, user: "", secret: "", item } }));
    this.say("Kept in Vault");
  }
}

export function without<T>(o: Record<string, T>, key: string): Record<string, T> { const { [key]: _gone, ...rest } = o; return rest; }
const intoSet = (v: Values, change: Change<NamedValue[]>): Values => {
  if (!v.sets.length) { const s: ValueSet = { id: newId("s"), name: "Values", values: change([]) }; return { sets: [s], active: s.id }; }
  const id = v.sets.some((s) => s.id === v.active) ? v.active : v.sets[0]?.id ?? "";
  return { ...v, active: id, sets: swap(v.sets, id, (s) => ({ ...s, values: change(s.values) })) };
};
/** Would anything of this request be left out if Mini closed now? */
export const holdsSecret = (r: Req): boolean => { const s = scrubReq(r); return s.signIn.secret !== r.signIn.secret || s.url !== r.url || s.body.text !== r.body.text || s.headers.some((h, i) => h.value !== r.headers[i]?.value); };
export const isSecretValue = secretValue;
