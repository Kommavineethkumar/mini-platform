// The shared pages as this person last saw them, on this device only: nothing here goes into a room. Kept for the pages of one team, a
// few of them and not more than fits, and gone with a page that is no longer shared and with the person's access to the team.
import type { Kv } from "@mini/sdk";
import { bounded, changesIn, newsIn, readSeen, seenNow, type By, type Change, type PartNow, type SeenPage } from "./core/pageSeen";
import { calledBy, entryBytes } from "./core/teamPages";
import type { TeamBook } from "./teamBook";

export type SeenKv = Pick<Kv, "get" | "set" | "delete" | "list" | "getPrefix">;

export const PAGES_KEPT = 40;
export const BYTES_KEPT = 2 * 1024 * 1024;
const NAMES_KEPT = 100;
/** How long after coming a change still counts as made before: the room may bring it a moment after it says it is there. */
export const BACK_MS = 3000;
const WRITE_MS = 1000;
/** How long a page is gone before what was kept of it goes: a room that has just opened may be without a page for a moment. */
export const GONE_MS = 5000;

export class SeenStore {
  /** What teammates are called, by id: a snippet only has its writer's id, and who wrote it may not be here now. */
  readonly names = new Map<string, string>();
  private kept = new Map<string, { at: number; size: number }>();
  /** The pages the team shares. Until they are known nothing is let go, and once access ended nothing is kept. */
  private shared: ReadonlySet<string> | undefined;
  private ended = false;
  private broken = false;
  private sweep: ReturnType<typeof setTimeout> | undefined;
  private last: Promise<unknown>;
  private prefix: string;
  private namesKey: string;

  /** `workspace`: the one the team is of. A write that comes after the person went to another one is refused by Mini. */
  constructor(private kv: SeenKv, team: string, me: string, private workspace?: string) {
    const whose = `${encodeURIComponent(team)}:${encodeURIComponent(me)}`;
    this.prefix = `seen:${whose}:`;
    this.namesKey = `seen-names:${whose}`;
    this.last = this.load().catch(() => { this.broken = true; });
  }

  private async load(): Promise<void> {
    const { kv, workspace: ws } = this;
    const rows = kv.getPrefix ? await kv.getPrefix(this.prefix, 500, ws) : await Promise.all((await kv.list(this.prefix, ws)).map(async (key) => ({ key, value: await kv.get(key, ws) })));
    for (const { key, value } of rows) this.kept.set(key.slice(this.prefix.length), { at: readSeen(value)?.at ?? 0, size: entryBytes(value) });
    const names = await kv.get<Record<string, unknown>>(this.namesKey, ws);
    if (names && typeof names === "object") for (const [id, name] of Object.entries(names)) if (typeof name === "string" && !this.names.has(id)) this.names.set(id, calledBy(name));
  }

  /** One thing at a time, in order. */
  private run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.last.then(job);
    this.last = next.catch(() => {});
    return next;
  }

  /** Rejects when storage cannot be read: then nothing is said, and nothing is written over what is there. */
  get(page: string): Promise<SeenPage | null> {
    return this.run(async () => {
      if (this.broken) throw new Error("not readable");
      return readSeen(await this.kv.get(this.prefix + page, this.workspace));
    });
  }

  set(page: string, seen: SeenPage): void {
    void this.run(async () => {
      if (this.broken || this.ended || !this.shared?.has(page)) return;
      const value = bounded(seen);
      await this.kv.set(this.prefix + page, value, this.workspace);
      this.kept.set(page, { at: value.at, size: entryBytes(value) });
      let bytes = 0;
      for (const k of this.kept.values()) bytes += k.size;
      for (const [id, k] of [...this.kept].sort((a, b) => a[1].at - b[1].at)) {
        if (this.kept.size <= PAGES_KEPT && bytes <= BYTES_KEPT) break;
        if (id === page) continue;
        bytes -= k.size;
        await this.drop(id);
      }
    }).catch(() => { /* not kept: the page is said to have changed once more */ });
  }

  /** The pages the team shares now. What was kept of any other goes. */
  only(pages: readonly { id: string }[]): void {
    this.ended = false;
    this.shared = new Set(pages.map((p) => p.id));
    clearTimeout(this.sweep);
    this.sweep = setTimeout(() => void this.run(() => this.tidy()).catch(() => {}), GONE_MS);
  }
  private async tidy(): Promise<void> {
    if (this.shared) for (const id of [...this.kept.keys()]) if (!this.shared.has(id)) await this.drop(id);
  }
  private async drop(page: string): Promise<void> { this.kept.delete(page); await this.kv.delete(this.prefix + page, this.workspace); }

  /** Access to the team ended: nothing of it stays on this device. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.sweep);
    this.names.clear();
    void this.run(async () => {
      this.kept.clear();
      for (const key of [...await this.kv.list(this.prefix, this.workspace), this.namesKey]) await this.kv.delete(key, this.workspace);
    }).catch(() => {});
  }

  /** The room is closed. What is no longer shared goes the next time it is open for long enough to know. */
  close(): void { clearTimeout(this.sweep); }

  called(id: string, name: string): void {
    if (this.ended || this.names.get(id) === name) return;
    this.names.delete(id);
    this.names.set(id, name);
    for (const old of this.names.keys()) { if (this.names.size <= NAMES_KEPT) break; this.names.delete(old); }
    void this.run(async () => { if (!this.broken && !this.ended) await this.kv.set(this.namesKey, Object.fromEntries(this.names), this.workspace); }).catch(() => {});
  }
}

/**
 * One shared page while it is on screen. What teammates changed before the person came is news until they looked at it; what changes in
 * front of them is seen as it happens. Out of view, or without a connection, nothing counts as seen, and coming back is like opening it.
 */
export class PageSeen {
  changes: Change[] = [];
  private was: SeenPage | undefined;
  private news = new Map<string, By>();
  /** A removed snippet the person put back, and the one it is now. */
  private backAs = new Map<string, string>();
  private looked = false;
  private inView = true;
  private away = true;
  private read = false;
  private left = false;
  private backUntil = 0;
  private written = 0;
  private rev = -1;
  private last: PartNow[] = [];
  private write: ReturnType<typeof setTimeout> | undefined;
  private back: ReturnType<typeof setTimeout> | undefined;
  private off: () => void;

  constructor(private book: TeamBook, private store: SeenStore, readonly page: string, private changed: () => void) {
    this.off = book.onChange(() => this.follow());
    void this.look();
  }

  get since(): number { return this.was?.at ?? 0; }

  /** Read what is kept, also when coming back: another window may have shown the page meanwhile. */
  private async look(): Promise<void> {
    let kept: SeenPage | null;
    try { kept = await this.store.get(this.page); } catch { return; }
    if (this.left) return;
    if (kept && (!this.was || (kept.at > this.was.at && kept.at !== this.written))) { this.was = kept; this.news.clear(); this.looked = false; }
    this.read = true;
    this.rev = -1;
    this.follow();
  }

  /** The page is on the person's screen, or not. */
  view(on: boolean): void {
    if (on === this.inView) return;
    this.inView = on;
    if (on) { this.read = false; void this.look(); } else { this.keep(); this.away = true; }
  }

  private follow(): void {
    const { book } = this;
    if (!this.read || !this.inView) return;
    if (book.status !== "live") { this.away = true; return; }
    if (book.rev === this.rev && !this.away) return;
    const now = book.parts(this.page);
    if (!now) return;
    this.rev = book.rev;
    this.last = now;
    const came = this.away;
    // On the very first look there is nothing to compare with, so what comes late then is no news.
    if (came && this.was) {
      this.backUntil = Date.now() + BACK_MS;
      clearTimeout(this.back);
      this.back = setTimeout(() => { this.rev = -1; this.follow(); }, BACK_MS);
    }
    this.away = false;
    if (this.was && (came || Date.now() < this.backUntil)) for (const [id, by] of newsIn(this.was, now, book.me)) this.news.set(id, by);
    // Somebody else's later change to one of them is part of it.
    for (const p of now) if (p.by !== book.me && this.news.has(p.id)) this.news.set(p.id, { by: p.by, at: p.at });
    this.seen();
  }

  /** Everything but the news is seen as it reads now. */
  private seen(): void {
    const parts = seenNow(this.was, this.last, this.news), was = this.was;
    this.was = { v: 1, at: this.news.size && was ? was.at : Date.now(), parts };
    const there = new Set(this.last.map((p) => p.id));
    this.changes = changesIn(this.was, this.last, this.news).filter((c) => !there.has(this.backAs.get(c.id) ?? ""));
    if (!was || was.parts.length !== parts.length || parts.some((p, i) => p.seq !== was.parts[i]?.seq || p.id !== was.parts[i]?.id || p.source !== was.parts[i]?.source)) this.write ??= setTimeout(() => this.keep(), WRITE_MS);
    this.changed();
  }

  /** Keeps the page as it would be left now. */
  private keep(): void {
    clearTimeout(this.write);
    this.write = undefined;
    if (!this.read || !this.was) return;
    const all = this.looked || !this.changes.length;
    const seen: SeenPage = all ? { v: 1, at: Date.now(), parts: seenNow(this.was, this.last, new Map()) } : this.was;
    this.written = seen.at;
    this.store.set(this.page, seen);
  }

  /** The person asked to see the changes: leaving the page now makes them seen. */
  showed(): void { this.looked = true; }
  markSeen(): void { this.news.clear(); this.backAs.clear(); this.looked = false; this.seen(); this.keep(); }
  /** This person has just deleted the snippet, which is no news to them. */
  deleted(id: string): void {
    this.news.delete(id);
    if (this.was) this.was = { ...this.was, parts: this.was.parts.filter((p) => p.id !== id) };
    this.rev = -1;
    this.follow();
  }
  /** A removed snippet stands on the page again under another id: nothing more to say of it, unless that one goes. */
  putBack(id: string, as: string): void { this.backAs.set(id, as); this.rev = -1; this.follow(); }

  leave(): void {
    this.left = true;
    this.off();
    clearTimeout(this.back);
    if (this.inView) this.keep();
    clearTimeout(this.write);
  }
}
