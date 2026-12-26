// Several dashboards (core/pages.ts): which there are, which one is in front, and what is done with them. The Store owns this and keeps
// the one dashboard on screen; this reads and writes the list and the dashboards that are not. Every write of theirs takes what is
// stored now, changes it and puts it back only if nobody wrote in between, since another window or an agent's request may.
import { batch, computed, signal } from "@preact/signals";
import { asDashError } from "./client";
import { MAX_CUSTOMS, MAX_ITEMS, addInstance, dropUnusedCustoms, oddTiles, sanitizeDoc, uid, upsertCustom, withOddTiles } from "./core/doc";
import { sameLayout } from "./core/history";
import { applyInbox, type OffTile } from "./core/inbox";
import { FIRST, FRONT_KEY, MAIN, MAX_PAGES, PAGES_KEY, cleanName, freeName, freeTone, movedTo, pageById, pageKey, pagesFile, readPages, type Page, type PageTone } from "./core/pages";
import { tidyStacks } from "./core/stacks";
import type { Doc } from "./core/types";
import type { Kv, Store } from "./store";

/** Why something was not done, in words for the person. */
export type Done = { ok: true } | { ok: false; why: string };
const no = (why: string): Done => ({ ok: false, why });

const EMPTY: Doc = { v: 1, items: [], customs: {}, edited: true, seeded: [] };
export const emptyDoc = (): Doc => ({ ...EMPTY, items: [], customs: {}, seeded: [] });
const TRIES = 5;
const UNKNOWN = "Your other dashboards could not be read, so they are left as they are. An update of Mini may bring them back.";

/** Read, change, write; again when somebody else wrote meanwhile. `fn` answers undefined to leave it. False when it was left. */
export async function change(kv: Kv, key: string, ws: string, fn: (raw: unknown) => unknown): Promise<boolean> {
  for (let n = 0; n < TRIES; n++) {
    const raw = await kv.get(key, ws), next = fn(raw);
    if (next === undefined) return false;
    const put = await kv.compareExchange?.(key, raw === null ? undefined : raw, next, ws);
    if (put) return true;
    if (put === undefined) { await kv.set(key, next, ws); return true; }
  }
  throw new Error("Another window was changing it at the same time. Try again.");
}

export class Pages {
  /** In the order of the tabs. The first is always there. */
  readonly list = signal<Page[]>([FIRST]);
  /** The one the person is on, or is going to while it is read. */
  readonly front = signal(MAIN);
  /** Whether there is a choice: with one dashboard, or one the organisation set, nothing of this shows. */
  readonly several = computed(() => !this.store.fixed.value && this.list.value.length > 1);
  /** The first tab is in front: what is for the day, for the team or a suggestion shows there only. */
  readonly first = computed(() => !this.several.value || this.list.value[0]?.id === this.store.page.value);
  /** The list could be read, so it may be changed. */
  private ok = true;
  /** The tiles on the dashboards that are not on screen, by dashboard; missing while one was not read. */
  private readonly tiles = new Map<string, readonly string[]>();
  private seq = 0;
  /** Counts what was asked for, so only the last one says which tab is in front. */
  private going = 0;
  /** This view is deleting one, or bringing one back: it goes where it should by itself. */
  private own = 0;
  /** What this view did to the list, one after the other. */
  private line: Promise<unknown> = Promise.resolve();

  constructor(private store: Store) {}

  get current(): Page { return pageById(this.list.value, this.store.page.value) ?? FIRST; }
  get full(): boolean { return this.list.value.length >= MAX_PAGES; }
  /** The dashboard something is for: the named one while it is there, else the one on screen. */
  place(id: unknown): string { return (typeof id === "string" ? pageById(this.list.peek(), id)?.id : undefined) ?? this.store.page.peek(); }

  // ---------------------------------------------------------------- reading
  /** The list and the last one open, before the dashboard itself is read. A list that cannot be read leaves the first one, unharmed. */
  async read(ws: string): Promise<string> {
    const seq = ++this.seq;
    const [raw, front] = await Promise.all([this.store.kv.get(PAGES_KEY, ws).catch(() => ({ unread: true })), this.store.kv.get(FRONT_KEY, ws).catch(() => null)]);
    if (seq !== this.seq) return MAIN;
    const read = readPages(raw), id = pageById(read.pages, (front as { id?: string } | null)?.id)?.id ?? read.pages[0].id;
    this.ok = read.ok;
    this.tiles.clear();
    batch(() => { this.list.value = read.pages; this.front.value = id; });
    return id;
  }
  /** What stands on the others, once the one in front is drawn. */
  async readOthers(): Promise<void> {
    const ws = this.store.docWorkspace, seq = this.seq;
    await Promise.all(this.list.peek().filter((p) => p.id !== this.store.page.peek() && !this.tiles.has(p.id)).map(async (p) => {
      const doc = await this.store.kv.get(pageKey(p.id), ws).then(sanitizeDoc, () => undefined);
      if (doc !== undefined && seq === this.seq) this.tiles.set(p.id, (doc?.items ?? []).map((i) => i.id));
    }));
  }
  /** The tiles on every other dashboard; null while that is not known. What is kept about a tile is forgotten only when it is on none. */
  elsewhere(): ReadonlySet<string> | null {
    const others = this.list.peek().filter((p) => p.id !== this.store.page.peek());
    return others.every((p) => this.tiles.has(p.id)) ? new Set(others.flatMap((p) => this.tiles.get(p.id) ?? [])) : null;
  }
  note(page: string, doc: Doc | null): void { this.tiles.set(page, (doc?.items ?? []).map((i) => i.id)); }
  /** The dashboard another one's tile stands on. */
  async holding(tile: string): Promise<string | null> {
    await this.readOthers();
    return this.list.peek().find((p) => p.id !== this.store.page.peek() && this.tiles.get(p.id)?.includes(tile))?.id ?? null;
  }

  /** Another window or a request changed the list. */
  async heard(): Promise<void> {
    if (this.own) return;
    const ws = this.store.docWorkspace, seq = this.seq, raw = await this.store.kv.get(PAGES_KEY, ws).catch(() => undefined);
    if (raw === undefined || seq !== this.seq || ws !== this.store.docWorkspace) return;
    this.take(readPages(raw));
    // The one on screen was deleted there, or has taken the first one's place.
    const on = this.store.page.peek();
    if (!this.list.peek().some((p) => p.id === on)) { this.store.drop(on); await this.go(pageById(this.list.peek(), on)?.id ?? this.list.peek()[0].id); }
  }
  /** Another window changed a dashboard that is not on screen here. */
  async heardPage(page: string): Promise<void> {
    this.tiles.delete(page);
    await this.readOthers();
    // That window had a change of its own waiting, and wrote it over a tile that had just come from here: it goes there again.
    const there = this.tiles.get(page), now = Date.now();
    for (const [id, s] of [...this.sent]) if (s.until < now) this.sent.delete(id); else if (s.page === page && there && !there.includes(id)) { this.sent.delete(id); await this.give(page, [s.tile]); }
  }
  /** The tiles that went to another dashboard a moment ago. */
  private readonly sent = new Map<string, { page: string; tile: OffTile; until: number }>();

  private take(read: ReturnType<typeof readPages>): void {
    this.ok = read.ok;
    if (JSON.stringify(read.pages) !== JSON.stringify(this.list.peek())) this.list.value = read.pages;
  }

  // ---------------------------------------------------------------- going to one
  /** Bring a dashboard to the front. */
  async go(id: string): Promise<boolean> {
    const page = pageById(this.list.peek(), id);
    if (!page || this.store.fixed.peek()) return false;
    const was = this.store.page.peek(), n = ++this.going;
    this.front.value = page.id;
    if (page.id === was && !this.store.dropped) { this.store.stay(); return true; }
    const ok = await this.store.showPage(page.id, page.name);
    if (!ok && this.store.dropped) { await this.store.load(); return false; }
    if (!ok) { if (n === this.going) this.front.value = this.store.page.peek(); return false; }
    void this.store.kv.set(FRONT_KEY, { id: page.id }, this.store.docWorkspace).catch(() => { /* the next start opens another one */ });
    return true;
  }
  /** The next one, or the one before; from the last to the first again. */
  step(by: 1 | -1): void {
    const list = this.list.peek(), at = list.findIndex((p) => p.id === this.front.peek());
    void this.go(list[(at + by + list.length) % list.length].id);
  }

  // ---------------------------------------------------------------- changing the list
  /** One change of the list as it is stored now. The answer is what `fn` did not agree to, if anything. */
  private edit(fn: (pages: Page[]) => Page[] | string): Promise<Done> {
    const ws = this.store.docWorkspace;
    const run = async (): Promise<Done> => {
      if (this.store.fixed.peek()) return no("Your organisation sets this dashboard, so it can't be changed here.");
      let why = "", made: ReturnType<typeof readPages> | undefined;
      try {
        await change(this.store.kv, PAGES_KEY, ws, (raw) => {
          const read = readPages(raw);
          if (!read.ok) { why = UNKNOWN; return undefined; }
          const next = fn(read.pages);
          if (typeof next === "string") { why = next; return undefined; }
          const file = pagesFile(read, next);
          made = readPages(file);
          return file;
        });
      } catch (e) { return no(`Couldn't save that: ${asDashError(e).message}`); }
      if (made && ws === this.store.docWorkspace) this.take(made);
      return why ? no(why) : { ok: true };
    };
    const next = this.line.then(run, run);
    this.line = next;
    return next;
  }
  private refused(d: Done): boolean { if (!d.ok && d.why) this.store.say(d.why, "warn"); return !d.ok; }

  /** Make one with `doc` on it and go there. Answers its id. */
  async add(want: { name: string; icon: string; tone?: PageTone }, doc: Doc): Promise<string | null> {
    const id = uid("d"), ws = this.store.docWorkspace;
    if (!this.ok) { this.store.say(UNKNOWN, "warn"); return null; }
    try { await this.store.kv.set(pageKey(id), { ...doc, edited: true, inboxSeen: undefined }, ws); }
    catch (e) { this.store.say(`Couldn't make the dashboard: ${asDashError(e).message}`, "warn"); return null; }
    const done = await this.edit((pages) => (pages.length >= MAX_PAGES ? `There is room for ${MAX_PAGES} dashboards. Delete one first.`
      : [...pages, { id, name: freeName(want.name, pages), icon: want.icon, tone: want.tone ?? freeTone(pages) }]));
    if (this.refused(done)) { void this.forget(id, ws); return null; }
    this.note(id, doc);
    await this.go(id);
    return id;
  }

  async look(id: string, to: Partial<Pick<Page, "name" | "icon" | "tone">>): Promise<boolean> {
    const was = this.list.peek().find((p) => p.id === id), name = to.name === undefined ? undefined : cleanName(to.name);
    if (!was || name === "") return false;
    const put = (v: typeof to) => this.edit((pages) => pages.map((p) => (p.id === id ? { ...p, ...v } : p)));
    if (this.refused(await put({ ...to, ...(name ? { name } : {}) }))) return false;
    const back = { name: was.name, icon: was.icon, tone: was.tone };
    this.store.say(name && name !== was.name ? `${was.name} is now called ${name}.` : `${was.name} has its new look.`, "check", undefined, () => { void put(back).then((d) => { if (!this.refused(d)) this.store.say(`${was.name} is as it was before.`); }); });
    return true;
  }

  async reorder(id: string, to: number): Promise<void> {
    const was = this.list.peek(), page = was.find((p) => p.id === id), from = was.findIndex((p) => p.id === id), at = Math.max(0, Math.min(was.length - 1, to));
    if (!page || from === at) return;
    // Seen at once; storage follows, and has the last word.
    this.list.value = movedTo(was, id, at);
    if (this.refused(await this.edit((pages) => movedTo(pages, id, at)))) { this.list.value = was; return; }
    this.store.say(`${page.name}, dashboard ${at + 1} of ${was.length}.`, "check", undefined, () => { this.list.value = movedTo(this.list.peek(), id, from); void this.edit((pages) => movedTo(pages, id, from)); });
  }

  /**
   * Delete one, with a way back while the notice stands. When it is the first one ever, the next takes its place where an older Mini
   * looks, so there is always one there.
   */
  async remove(id: string): Promise<boolean> {
    this.own++;
    try { return await this.removeNow(id); } finally { this.own--; }
  }
  private async removeNow(id: string): Promise<boolean> {
    const { store } = this, ws = store.docWorkspace, list = this.list.peek(), at = list.findIndex((p) => p.id === id), page = list[at];
    if (!page || list.length < 2) return false;
    const heir = id === MAIN ? list.find((p) => p.id !== MAIN) : undefined, on = store.page.peek();
    // What is on screen and not saved yet is part of it.
    await store.saved();
    let gone: unknown, moved: unknown;
    try {
      gone = await store.kv.get(pageKey(id), ws);
      if (heir) { moved = await store.kv.get(pageKey(heir.id), ws); await store.kv.set(pageKey(MAIN), moved ?? emptyDoc(), ws); }
    } catch (e) { store.say(`Couldn't delete ${page.name}: ${asDashError(e).message}`, "warn"); return false; }
    const done = await this.edit((pages) => (pages.length < 2 ? "This is your only dashboard." : heir ? pages.flatMap((p) => (p.id === MAIN ? [] : p.id === heir.id ? [{ ...p, id: MAIN, was: heir.id }] : [p])) : pages.filter((p) => p.id !== id)));
    if (this.refused(done)) { if (heir && gone) await store.kv.set(pageKey(MAIN), gone, ws).catch(() => undefined); return false; }
    this.tiles.delete(id);
    // The one on screen went, or lives under another key now.
    if (on === id || on === heir?.id) { store.drop(on); const next = this.list.peek(); await this.go(on !== id ? pageById(next, on)?.id ?? next[0].id : next[Math.max(0, at - 1)].id); }
    void this.forget(heir ? heir.id : id, ws);
    if (heir) this.tiles.delete(heir.id);
    store.say(`${page.name} deleted.`, "check", undefined, () => { this.own++; void this.bringBack(page, at, gone, heir, ws).finally(() => { this.own--; }); });
    return true;
  }
  private async bringBack(page: Page, at: number, gone: unknown, heir: Page | undefined, ws: string): Promise<void> {
    const { store } = this;
    if (ws !== store.docWorkspace) { store.say("Return to the previous workspace to bring that dashboard back.", "info"); return; }
    await store.saved();
    try {
      if (heir) await store.kv.set(pageKey(heir.id), (await store.kv.get(pageKey(MAIN), ws)) ?? emptyDoc(), ws);
      // The first one had nothing of its own yet where it followed the team's layout.
      if (gone === undefined || gone === null) await this.forget(page.id, ws); else await store.kv.set(pageKey(page.id), gone, ws);
    } catch (e) { store.say(`Couldn't bring ${page.name} back: ${asDashError(e).message}`, "warn"); return; }
    const done = await this.edit((pages) => { const rest = heir ? pages.map((p) => { if (p.id !== MAIN) return p; const { was: _w, ...q } = p; return { ...q, id: heir.id }; }) : pages; return [...rest.slice(0, at), page, ...rest.slice(at)].slice(0, MAX_PAGES); });
    if (this.refused(done)) return;
    this.tiles.clear();
    store.drop(store.page.peek());
    await this.go(page.id);
    store.say(`${page.name} is back.`);
  }
  private async forget(id: string, ws: string): Promise<void> { try { await this.store.kv.delete?.(pageKey(id), ws); } catch { /* it is in no list, so nobody sees it */ } }

  // ---------------------------------------------------------------- a dashboard that is not on screen
  /** Change one that is not on screen, as it is stored now. A stored one that cannot be read is left alone. */
  private async write(page: string, fn: (d: Doc) => Doc | string): Promise<Done> {
    const ws = this.store.docWorkspace;
    let why = "", made: Doc | undefined;
    try {
      await change(this.store.kv, pageKey(page), ws, (raw) => {
        const doc = sanitizeDoc(raw);
        if (!doc && raw !== undefined && raw !== null) { why = "That dashboard could not be read, so it is left as it is."; return undefined; }
        const now = doc ?? emptyDoc(), next = fn(now);
        if (typeof next === "string") { why = next; return undefined; }
        made = next;
        return next === now ? undefined : withOddTiles(next, oddTiles(raw));
      });
    } catch (e) { return no(asDashError(e).message); }
    if (made) this.note(page, made);
    return why ? no(why) : { ok: true };
  }
  /** Put tiles on another dashboard, at the end: all of them, or none when there is no room. */
  async give(page: string, tiles: readonly OffTile[]): Promise<Done> {
    const name = pageById(this.list.peek(), page)?.name ?? "That dashboard";
    const done = await this.write(page, (d) => {
      const fresh = tiles.filter((t) => !d.items.some((i) => i.id === t.item.id));
      if (d.items.length + fresh.length > MAX_ITEMS || Object.keys(d.customs).length + fresh.filter((t) => t.custom).length > MAX_CUSTOMS) return `There is no room on ${name}: it holds at most ${MAX_ITEMS} widgets.`;
      return fresh.reduce((x, t) => addInstance(t.custom ? upsertCustom(x, t.custom) : x, t.item), d);
    });
    if (done.ok) for (const tile of tiles) this.sent.set(tile.item.id, { page, tile, until: Date.now() + 3000 });
    return done;
  }
  takeBack(page: string, ids: readonly string[]): Promise<Done> {
    for (const id of ids) this.sent.delete(id);
    return this.write(page, (d) => (d.items.some((i) => ids.includes(i.id)) ? dropUnusedCustoms({ ...d, items: tidyStacks(d.items.filter((i) => !ids.includes(i.id))) }) : d));
  }

  /** What was asked for one that is not on screen (core/inbox.ts). Answers what to say, or null when nothing changed. */
  async applyQueued(page: string, entries: readonly { id: string }[]): Promise<{ consumed: Set<string>; said: string | null; undo?: () => void }> {
    const consumed = new Set<string>();
    let said: string | null = null, before: Doc | undefined, after: Doc | undefined;
    const name = pageById(this.list.peek(), page)?.name ?? "another dashboard";
    const done = await this.write(page, (d) => {
      consumed.clear(); said = null;
      const seen = new Set(d.inboxSeen ?? []), fresh = entries.filter((e) => !seen.has(e.id));
      const r = applyInbox(d, fresh as unknown[], this.store.decls.peek());
      for (const e of entries) if (seen.has(e.id)) consumed.add(e.id);
      for (const n of r.consumed) { consumed.add(fresh[n].id); seen.add(fresh[n].id); }
      if (r.said) said = `${name}: ${r.said.charAt(0).toLowerCase()}${r.said.slice(1)}.`;
      else if (r.added.length) said = r.added.length === 1 && r.added[0] ? `Added “${r.added[0]}” to ${name}` : `Added ${r.added.length === 1 ? "a tile" : `${r.added.length} tiles`} to ${name}`;
      if (!r.consumed.length) return d;
      before = r.before ?? d;
      after = { ...r.doc, inboxSeen: [...seen], edited: true };
      return after;
    });
    if (!done.ok) { consumed.clear(); return { consumed, said: null }; }
    const [was, now] = [before, after], ws = this.store.docWorkspace;
    if (!said || !was || !now || sameLayout(was, now)) return { consumed, said };
    const undo = async () => {
      if (ws !== this.store.docWorkspace) return;
      // What came after it stays: then this one is no longer taken back from here.
      const d = page === this.store.page.peek() ? no(`Open the menu of the widget on ${name} to change it.`)
        : await this.write(page, (x) => (sameLayout(x, now) ? { ...x, items: was.items, customs: was.customs } : `${name} was changed since, so it stays as it is.`));
      this.store.say(d.ok ? `${name} is as it was before.` : d.why, d.ok ? "check" : "warn");
    };
    return { consumed, said, undo: () => { void undo(); } };
  }
}
