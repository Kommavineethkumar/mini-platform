// What is new here (Labs): what Files keeps in mind of the folders a person opens, for one workspace, in its own storage on this
// device: the listing each folder had when they last saw it, the changes they have seen since (for "this week"), and which files
// they changed here themselves. Bounded: past the limits the folders looked at longest ago are let go. Pure but for the storage it
// is handed.
import { contentHash } from "../core";
import { parentPath } from "../policy";
import { diffFolder, isUnder, leafOf, matchMoves, pack, unpack, type Change, type Fact, type Items, type Kind } from "./model";
import type { Own } from "./own";

/** One folder as it was last seen. Never changed in place: another look makes another one. */
export interface Rec {
  /** When the person last saw it, and when Files began to keep it. */
  at: number;
  first: number;
  items: string;
  /** What they had on screen as Files was put away. It counts once they have been gone for a while (`AWAY_MS`). */
  next?: { at: number; items: string };
}
export type Folders = ReadonlyMap<string, Rec>;

/** Away for less than this, a person is still looking at the same folder. */
export const AWAY_MS = 10 * 60_000;
export const PREFIX = "files:newhere:";
const LOG_KEY = `${PREFIX}log`;
export interface KeepLimits { /** Characters of all listings, and of one folder's. */ chars: number; one: number; folders: number; log: number; logMs: number; own: number }
export const KEEP_LIMITS: KeepLimits = { chars: 2_500_000, one: 850_000, folders: 4000, log: 1500, logMs: 60 * 86_400_000, own: 800 };
/** Listings share a few stored values, by a hash of the folder; a very large one has a value of its own, as one value holds 1 MB at most. */
const SHELVES = 24, LARGE = 90_000;

export interface KeepIo {
  /** Every value whose key begins with `prefix`. */
  all(prefix: string): Promise<{ key: string; value: unknown }[]>;
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  /** Size and date of one item as it is on disk now; nothing when it is not there. */
  fact(path: string): Promise<Fact | undefined>;
}

const read = new WeakMap<Rec, Map<string, Fact>>();
export const itemsIn = (rec: Rec): ReadonlyMap<string, Fact> => { let had = read.get(rec); if (!had) { had = unpack(rec.items); read.set(rec, had); } return had; };
const recOf = (items: Items, at: number, first: number): Rec => { const rec: Rec = { at, first, items: pack(items) }; read.set(rec, new Map(items)); return rec; };

const sizeOf = (path: string, rec: Rec) => path.length + rec.items.length + (rec.next?.items.length ?? 0) + 60;
const shelfOf = (path: string, rec: Rec): string => { const hash = contentHash(path); return PREFIX + (rec.items.length + (rec.next?.items.length ?? 0) > LARGE ? `large:${hash}` : `${Number.parseInt(hash.slice(0, 8), 16) % SHELVES}`); };

const isRec = (v: unknown): v is Rec => { const r = v as Partial<Rec> | null; return !!r && typeof r === "object" && Number.isFinite(r.at) && Number.isFinite(r.first) && typeof r.items === "string" && (r.next === undefined || (Number.isFinite(r.next?.at) && typeof r.next?.items === "string")); };
const foldersOf = (value: unknown): Record<string, Rec> => { const f = (value as { v?: unknown; folders?: unknown } | null)?.v === 1 ? (value as { folders?: unknown }).folders : undefined; return f && typeof f === "object" ? Object.fromEntries(Object.entries(f).filter(([, r]) => isRec(r))) : {}; };

type Line = [kind: string, path: string, size: number, sec: number, after: number, till: number, from: string, was: number, dir: 0 | 1];
const LETTER: Record<Kind, string> = { added: "a", touched: "t", changed: "c", moved: "m", gone: "g" }, KIND_OF = Object.fromEntries(Object.entries(LETTER).map(([k, l]) => [l, k as Kind]));
const lineOf = (c: Change): Line => [LETTER[c.kind], c.path, c.size, c.sec, c.after, c.till, c.from ?? "", c.was ?? -1, c.dir ? 1 : 0];
const changeOf = (l: unknown): Change[] => {
  if (!Array.isArray(l) || l.length !== 9) return [];
  const [kind, path, size, sec, after, till, from, was, dir] = l as Line, known = KIND_OF[kind];
  if (!known || typeof path !== "string" || !path || ![size, sec, after, till, was].every(Number.isFinite)) return [];
  return [{ kind: known, path, size, sec, after, till, ...(from ? { from } : {}), ...(was >= 0 ? { was } : {}), ...(dir ? { dir: true as const } : {}) }];
};

/** What the person changed here themselves: single files as they left them, and whole folders that came at once (a copy, one put back). */
export interface Mine { files: Map<string, Fact>; dirs: { path: string; till: number }[] }
export const isMine = (mine: Mine, path: string, fact?: Fact): boolean => {
  const own = mine.files.get(path);
  return !!fact && ((!!own && own.size === fact.size && own.sec === fact.sec) || mine.dirs.some((d) => isUnder(path, d.path) && fact.sec * 1000 <= d.till + 2000));
};

/** One thing the person did here, with what is on disk since. */
export type Did = { did: "wrote"; path: string; fact: Fact } | { did: "gone"; path: string } | { did: "moved"; from: string; to: string; fact: Fact };
/** The same listings with what the person did taken in, so that none of it is new to them. */
export function takeIn(folders: Folders, dids: readonly Did[]): { folders: Map<string, Rec>; touched: Set<string> } {
  const out = new Map(folders), touched = new Set<string>(), open = new Map<string, Map<string, Fact>>();
  const edit = (path: string, fact?: Fact) => {
    const folder = parentPath(path), rec = out.get(folder);
    if (!rec) return;
    const items = open.get(folder) ?? new Map(itemsIn(rec));
    open.set(folder, items);
    if (fact) items.set(leafOf(path), fact); else items.delete(leafOf(path));
  };
  const settle = () => { for (const [folder, items] of open) { const rec = out.get(folder); if (rec) { out.set(folder, recOf(items, rec.at, rec.first)); touched.add(folder); } } open.clear(); };
  const under = (path: string) => [...out.keys()].filter((k) => k === path || isUnder(k, path));
  /** A folder that was made on the way to a file is as much their own as the file. */
  const way = (path: string) => { for (let up = parentPath(path); up; up = parentPath(up)) { const over = out.get(parentPath(up)); if (over && !(open.get(parentPath(up)) ?? itemsIn(over)).has(leafOf(up))) edit(up, { size: 0, sec: 0, dir: true }); } };
  for (const d of dids) {
    if (d.did === "wrote") { way(d.path); edit(d.path, d.fact); }
    else if (d.did === "gone") { settle(); edit(d.path); for (const k of under(d.path)) { out.delete(k); touched.add(k); } }
    else {
      settle();
      edit(d.from);
      if (d.fact.dir) for (const k of under(d.from)) { const rec = out.get(k); out.delete(k); touched.add(k); if (rec) { const to = d.to + k.slice(d.from.length); out.set(to, rec); touched.add(to); } }
      edit(d.to, d.fact);
    }
  }
  settle();
  return { folders: out, touched };
}

const QUIET_MS = 200, SAVE_MS = 500;

export class Keep {
  folders: Map<string, Rec> = new Map();
  /** Changes the person has seen, the oldest first. */
  log: Change[] = [];
  mine: Mine = { files: new Map(), dirs: [] };
  /** Folders were let go to stay within the limits, and seen changes dropped: from when on it is all there. */
  letGo = false;
  since = 0;
  /** What was kept could not be read: this visit begins anew, and nothing is written over it. */
  broken = false;
  ready = false;
  /** Counts up with every change, for whoever draws from it. */
  turn = 0;
  private stored = new Map<string, string>();
  private dirty = new Set<string>();
  private logDirty = false;
  private waiting: Own[] = [];
  private timer?: ReturnType<typeof setTimeout>;
  private quiet?: ReturnType<typeof setTimeout>;
  private saving: Promise<void> = Promise.resolve();
  private listeners = new Set<() => void>();
  private didListeners = new Set<(dids: readonly Did[]) => void>();
  private closed = false;
  constructor(private io: KeepIo, private now: () => number = () => Date.now(), private limits: KeepLimits = KEEP_LIMITS) {}

  on(fn: () => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }
  /** Hears what the person did here once it is known what came of it. */
  onDid(fn: (dids: readonly Did[]) => void): () => void { this.didListeners.add(fn); return () => { this.didListeners.delete(fn); }; }
  private tell() { this.turn++; if (!this.closed) for (const fn of this.listeners) fn(); }

  async load(): Promise<void> {
    try {
      const now = this.now();
      for (const { key, value } of await this.io.all(PREFIX)) {
        if (key === LOG_KEY) { this.readLog(value); continue; }
        for (const [path, rec] of Object.entries(foldersOf(value))) {
          const had = this.folders.get(path);
          if (had && had.at >= rec.at) { this.dirty.add(path); continue; }
          this.stored.set(path, key);
          this.folders.set(path, rec);
        }
      }
      // What was on screen when Files was put away counts as seen once the person has been gone for a while.
      for (const [path, rec] of this.folders) if (rec.next && now - rec.next.at >= AWAY_MS) this.commit(path, unpack(rec.next.items), rec.next.at);
    } catch { this.broken = true; }
    this.ready = true;
    this.tell();
  }
  private readLog(value: unknown) {
    const v = value as { v?: unknown; log?: unknown; files?: unknown; dirs?: unknown; since?: unknown; letGo?: unknown } | null;
    if (v?.v !== 1) return;
    this.log = Array.isArray(v.log) ? v.log.flatMap(changeOf) : [];
    if (Array.isArray(v.files)) for (const f of v.files) if (Array.isArray(f) && typeof f[0] === "string" && Number.isFinite(f[1]) && Number.isFinite(f[2])) this.mine.files.set(f[0], { size: f[1], sec: f[2] });
    if (Array.isArray(v.dirs)) this.mine.dirs = v.dirs.filter((d): d is { path: string; till: number } => typeof d?.path === "string" && Number.isFinite(d.till));
    if (typeof v.since === "number") this.since = v.since;
    this.letGo = v.letGo === true;
  }

  /** The person did this here, or is still at it: what is known of it on disk may be behind. */
  isMine = (path: string, fact?: Fact): boolean => isMine(this.mine, path, fact) || this.waiting.some((o) => o.did === "moved" ? o.from === path || o.to === path || isUnder(path, o.to) : o.path === path || isUnder(path, o.path));

  /** A folder seen for the first time: nothing in it is new, and from now on Files can tell. False when it is too large to keep. */
  begin(folder: string, items: Items, at: number): boolean {
    if (this.folders.has(folder)) return true;
    const rec = recOf(items, at, at);
    if (rec.items.length > this.limits.one) return false;
    this.put(folder, rec);
    // A new folder that was gone into is not new any more.
    if (folder) { const over = this.folders.get(parentPath(folder)); if (over && !itemsIn(over).has(leafOf(folder))) this.seen(folder, { size: 0, sec: 0, dir: true }, at); }
    this.trim(folder);
    this.changed();
    return true;
  }
  /** What the person has seen of a folder is how they know it from now on; what was new in it goes among the seen changes. */
  commit(folder: string, items: Items, at: number, asked = false): void {
    const had = this.folders.get(folder);
    if (!had) return;
    const was = itemsIn(had);
    // Everything gone at once is a disk that is not there more often than a tidied folder: it stays marked until the person says so.
    if (!asked && !items.size && was.size >= 10) return;
    const diff = diffFolder(folder, was, items, had.at, at, this.isMine);
    const rec = diff.length || was.size !== items.size || had.next ? recOf(items, at, had.first) : { ...had, at };
    if (rec.items === had.items) read.set(rec, was as Map<string, Fact>);
    if (rec.items.length > this.limits.one) { this.folders.delete(folder); this.dirty.add(folder); this.changed(); return; }
    this.put(folder, rec);
    this.note(matchMoves(diff));
    this.changed();
  }
  /** All of these are seen, as they are now. Folders of `under` that are in none of them are gone. */
  commitAll(lists: ReadonlyMap<string, Items>, gone: readonly string[], changes: readonly Change[], at: number): void {
    for (const folder of gone) if (this.folders.delete(folder)) this.dirty.add(folder);
    for (const [folder, items] of lists) {
      const rec = recOf(items, at, this.folders.get(folder)?.first ?? at);
      if (rec.items.length <= this.limits.one) this.put(folder, rec);
    }
    this.note(changes);
    this.trim();
    this.changed();
  }
  /** One file was looked at: it is not new any more, though the rest of its folder may be. */
  seen(path: string, fact: Fact, at: number): void {
    const folder = parentPath(path), rec = this.folders.get(folder);
    if (!rec) return;
    const was = itemsIn(rec), had = was.get(leafOf(path));
    if (had && had.size === fact.size && had.sec === fact.sec && !!had.dir === !!fact.dir) return;
    this.note(diffFolder(folder, new Map(had ? [[leafOf(path), had]] : []), new Map([[leafOf(path), fact]]), rec.at, at, this.isMine));
    this.put(folder, recOf(new Map(was).set(leafOf(path), fact), rec.at, rec.first));
    this.changed();
  }
  /** Files may be put away now: this is what the person had on screen. */
  hold(folder: string, items: Items, at: number): void {
    const rec = this.folders.get(folder);
    if (!rec) return;
    const next: Rec = { ...rec, next: { at, items: pack(items) } };
    if (next.items.length + (next.next?.items.length ?? 0) > this.limits.one) return;
    read.set(next, itemsIn(rec) as Map<string, Fact>);
    this.put(folder, next);
    this.later();
  }

  private put(folder: string, rec: Rec) { this.folders.set(folder, rec); this.dirty.add(folder); }
  private note(changes: readonly Change[]) {
    if (!changes.length) return;
    this.log = [...this.log, ...changes].sort((a, b) => a.till - b.till);
    this.logDirty = true;
    this.trimLog();
  }
  private trimLog() {
    const old = this.now() - this.limits.logMs, keep = this.log.filter((c) => c.till >= old).slice(-this.limits.log), dropped = this.log.length - keep.length;
    if (dropped) this.since = Math.max(this.since, this.log[dropped - 1]?.till ?? 0);
    this.log = keep;
  }
  private trim(but?: string) {
    let chars = 0;
    for (const [path, rec] of this.folders) chars += sizeOf(path, rec);
    if (chars <= this.limits.chars && this.folders.size <= this.limits.folders) return;
    for (const [path, rec] of [...this.folders].sort((a, b) => a[1].at - b[1].at)) {
      if (chars <= this.limits.chars && this.folders.size <= this.limits.folders) break;
      if (path === but) continue;
      chars -= sizeOf(path, rec);
      this.folders.delete(path);
      this.dirty.add(path);
      this.letGo = this.logDirty = true;
    }
  }

  /** The person did something here. What it is on disk now is asked once it is quiet, many at a time. */
  own(own: Own): void {
    this.waiting.push(own);
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => void this.takeOwn(), QUIET_MS);
    this.tell();
  }
  private async takeOwn(): Promise<void> {
    const all = [...this.waiting], facts = new Map<string, Fact>();
    const ask = [...new Set(all.flatMap((o) => o.did === "wrote" ? [o.path] : o.did === "moved" ? [o.to] : []))].reverse();
    await Promise.all(Array.from({ length: 8 }, async () => { for (let path = ask.pop(); path !== undefined; path = ask.pop()) { const fact = await this.io.fact(path).catch(() => undefined); if (fact) facts.set(path, fact); } }));
    const till = this.now(), dids: Did[] = [];
    for (const o of all) {
      if (o.did === "gone") { dids.push(o); this.mine.files.delete(o.path); continue; }
      const fact = facts.get(o.did === "wrote" ? o.path : o.to);
      if (o.did === "moved") this.follow(o.from, o.to);
      if (!fact) { if (o.did === "moved") dids.push({ did: "gone", path: o.from }); continue; }
      dids.push(o.did === "wrote" ? { ...o, fact } : { ...o, fact });
      const path = o.did === "wrote" ? o.path : o.to;
      if (!fact.dir) { this.mine.files.delete(path); this.mine.files.set(path, fact); }
      else if (o.did === "wrote") this.mine.dirs = [...this.mine.dirs.filter((d) => d.path !== path), { path, till }].slice(-50);
    }
    for (const path of this.mine.files.keys()) { if (this.mine.files.size <= this.limits.own) break; this.mine.files.delete(path); }
    const next = takeIn(this.folders, dids);
    this.folders = next.folders;
    for (const folder of next.touched) this.dirty.add(folder);
    this.logDirty = true;
    this.waiting = this.waiting.slice(all.length);
    for (const fn of this.didListeners) fn(dids);
    this.changed();
  }
  /** What is noted about a path goes along when the person moves it. */
  private follow(from: string, to: string) {
    const at = (p: string) => p === from ? to : isUnder(p, from) ? to + p.slice(from.length) : p;
    this.log = this.log.map((c) => at(c.path) === c.path ? c : { ...c, path: at(c.path) });
    this.mine = { files: new Map([...this.mine.files].map(([p, f]) => [at(p), f])), dirs: this.mine.dirs.map((d) => ({ ...d, path: at(d.path) })) };
  }

  private changed() { this.later(); this.tell(); }
  private later() { if (this.broken) return; clearTimeout(this.timer); this.timer = setTimeout(() => void this.save(), SAVE_MS); }
  /** Write what changed now. Only the stored values that hold a changed folder are read and written again. */
  save(): Promise<void> {
    clearTimeout(this.timer);
    if (this.broken) return Promise.resolve();
    this.saving = this.saving.then(() => this.write()).catch(() => undefined);
    return this.saving;
  }
  private async write(): Promise<void> {
    const dirty = [...this.dirty], shelves = new Map<string, Map<string, Rec | undefined>>();
    this.dirty.clear();
    const lay = (key: string, path: string, rec: Rec | undefined) => { const shelf = shelves.get(key) ?? new Map(); shelf.set(path, rec); shelves.set(key, shelf); };
    for (const path of dirty) {
      const rec = this.folders.get(path), was = this.stored.get(path), key = rec && shelfOf(path, rec);
      if (was && was !== key) lay(was, path, undefined);
      if (rec && key) { lay(key, path, rec); this.stored.set(path, key); } else this.stored.delete(path);
    }
    for (const [key, changes] of shelves) {
      // Another window of Files may have written here since: its folders stay, and the newer look at one folder wins.
      const folders = foldersOf(await this.io.get(key));
      for (const [path, rec] of changes) { if (!rec) delete folders[path]; else if (!(folders[path] && folders[path].at > rec.at)) folders[path] = rec; }
      if (Object.keys(folders).length) await this.io.set(key, { v: 1, folders }); else await this.io.remove(key);
    }
    if (!this.logDirty) return;
    this.logDirty = false;
    await this.io.set(LOG_KEY, { v: 1, log: this.log.map(lineOf), files: [...this.mine.files].map(([p, f]) => [p, f.size, f.sec]), dirs: this.mine.dirs, since: this.since, letGo: this.letGo });
  }
  close(): void { this.closed = true; clearTimeout(this.quiet); void this.save(); }
}

/** The folders kept under `root`, nearest first, without it. */
export const keptUnder = (folders: Folders, root: string): string[] => [...folders.keys()].filter((k) => k !== root && k && isUnder(k, root)).sort((a, b) => a.split("/").length - b.split("/").length || (a < b ? -1 : 1));
