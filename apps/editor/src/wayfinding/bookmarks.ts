// Bookmarks on lines, kept per workspace in the host key-value store beside where each file was left (../leftAt.ts), and like
// there never a line's words: its number, a short hash that finds it again in a file that changed meanwhile (../sameLine.ts),
// and the name the person gave it. A file that may hold passwords keeps the number alone.
import { movedPath } from "../kinMoves";
import type { RecentKv } from "../recent";

/** 1-based. `name`: what the person called it. */
export interface Bookmark { id: string; line: number; hash?: string; name?: string }
export interface MarkedFile { path: string; marks: Bookmark[]; at: number }

export const BOOKMARKS_PREFIX = "editor.bookmarks.v1:";
export const MAX_FILES = 200;
export const MAX_IN_FILE = 200;
export const MAX_NAME = 80;
/** A write waits this long for the next change, so typing above a bookmark is one host call and not many. */
export const WRITE_DELAY_MS = 900;
const TRIES = 5;

export const bookmarksKey = (workspace: string): string => `${BOOKMARKS_PREFIX}${encodeURIComponent(workspace)}`;
export const newId = (): string => Math.random().toString(36).slice(2, 10);

const isLine = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096;
const kept = (path: string): boolean => !path.startsWith("draft:");
/** One bookmark to a line, in the file's order. */
export function tidy(marks: readonly Bookmark[]): Bookmark[] {
  const seen = new Set<number>();
  return [...marks].sort((a, b) => a.line - b.line || (a.name ? -1 : 1) - (b.name ? -1 : 1)).filter((m) => !seen.has(m.line) && !!seen.add(m.line)).slice(0, MAX_IN_FILE);
}

/** What was stored, read back defensively: what is malformed is left out. */
export function readMarked(raw: unknown): MarkedFile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.flatMap((e): MarkedFile[] => {
    const f = e as Partial<MarkedFile> | null;
    if (!f || !isPath(f.path) || !kept(f.path) || !Array.isArray(f.marks) || seen.has(f.path)) return [];
    const marks = tidy(f.marks.flatMap((m): Bookmark[] => {
      const b = m as Partial<Bookmark> | null;
      if (!b || !isLine(b.line)) return [];
      const name = typeof b.name === "string" ? b.name.trim().slice(0, MAX_NAME) : "";
      return [{ id: typeof b.id === "string" && b.id && b.id.length <= 16 ? b.id : newId(), line: b.line, ...(typeof b.hash === "string" && b.hash && b.hash.length <= 8 ? { hash: b.hash } : {}), ...(name ? { name } : {}) }];
    }));
    if (!marks.length) return [];
    seen.add(f.path);
    return [{ path: f.path, marks, at: typeof f.at === "number" && Number.isFinite(f.at) ? f.at : 0 }];
  }).sort((a, b) => b.at - a.at).slice(0, MAX_FILES);
}

const byName = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const same = (a: readonly Bookmark[], b: readonly Bookmark[]): boolean => a.length === b.length && a.every((m, i) => { const o = b[i]; return !!o && m.id === o.id && m.line === o.line && m.hash === o.hash && m.name === o.name; });

export class BookmarkStore {
  private files = new Map<string, MarkedFile>();
  /** What changed here since the last write: only these are written, so another Editor's bookmarks stay. */
  private changed = new Set<string>();
  private workspace: string | null = null;
  private reading: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writes: Promise<void> = Promise.resolve();
  private fns = new Set<() => void>();
  private readonly now: () => number;

  constructor(private readonly kv: RecentKv | null, opts: { now?: () => number } = {}) { this.now = opts.now ?? Date.now; }

  subscribe(fn: () => void): () => void { this.fns.add(fn); return () => { this.fns.delete(fn); }; }
  private tell(): void { for (const fn of [...this.fns]) fn(); }

  /** The bookmarks of `workspace` are in, or will not come. Read once per workspace; never throws. */
  ready(workspace: string): Promise<void> {
    if (this.workspace !== workspace || !this.reading) {
      void this.flush();
      const other = this.workspace !== workspace;
      this.workspace = workspace;
      if (other) { this.files.clear(); this.changed.clear(); this.tell(); }
      this.reading = !this.kv ? Promise.resolve() : this.kv.get(bookmarksKey(workspace), workspace).then((raw) => {
        if (this.workspace !== workspace) return;
        // What was marked here while the read was out is newer than what was stored.
        for (const f of readMarked(raw)) { const had = this.files.get(f.path); this.files.set(f.path, had ? { ...f, marks: tidy([...had.marks, ...f.marks]) } : f); }
        this.tell();
      }).catch(() => {});
    }
    return this.reading;
  }

  of(path: string): readonly Bookmark[] { return this.files.get(path)?.marks ?? []; }
  /** Every file with bookmarks, by path. */
  all(): readonly MarkedFile[] { return [...this.files.values()].sort((a, b) => byName(a.path, b.path)); }
  count(): number { let n = 0; for (const f of this.files.values()) n += f.marks.length; return n; }

  /** `path` has these bookmarks now. `store` false (the Editor's storage taken back) keeps them for this view only. */
  put(path: string, marks: readonly Bookmark[], store = true): void {
    if (!isPath(path) || this.workspace === null) return;
    const next = tidy(marks);
    if (same(this.of(path), next)) return;
    if (next.length) this.files.set(path, { path, marks: next, at: this.now() }); else this.files.delete(path);
    this.tell();
    if (!store || !kept(path)) return;
    this.changed.add(path);
    this.later();
  }

  /** A file or folder has another path now. */
  moved(name: (path: string) => string | null): void {
    let any = false;
    for (const f of [...this.files.values()]) {
      const path = name(f.path);
      if (path === null || path === f.path) continue;
      this.files.delete(f.path);
      this.files.set(path, { ...f, path });
      if (kept(f.path)) this.changed.add(f.path);
      if (kept(path)) this.changed.add(path);
      any = true;
    }
    if (any) { this.tell(); void this.flush(); }
  }
  renamed(from: string, to: string): void { this.moved((p) => movedPath(p, from, to)); }

  private later(): void { clearTimeout(this.timer); this.timer = setTimeout(() => { void this.flush(); }, WRITE_DELAY_MS); }
  /** Write what is waiting now (hidden, another workspace, closing). */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const kv = this.kv, ws = this.workspace;
    if (!kv || ws === null || !this.changed.size) return this.writes;
    const mine = new Map([...this.changed].map((path) => [path, this.files.get(path)]));
    this.changed.clear();
    this.writes = this.writes.then(() => this.write(kv, ws, mine)).catch((e) => { console.warn("[editor] could not keep the bookmarks", e); });
    return this.writes;
  }

  /** A compare-and-swap, so two Editors marking lines at once both keep theirs; a plain write where the host has none. */
  private async write(kv: RecentKv, workspace: string, mine: Map<string, MarkedFile | undefined>): Promise<void> {
    const key = bookmarksKey(workspace);
    for (let i = 0; i < TRIES; i++) {
      const cur = await kv.get(key, workspace);
      const next = readMarked([...readMarked(cur).filter((f) => !mine.has(f.path)), ...[...mine.values()].filter((f) => !!f)]);
      const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
      if (swapped === undefined) { await kv.set(key, next, workspace); return; }
      if (swapped) return;
    }
  }
}

/** The bookmark after (1) or before (-1) `here`, over all the files and around the end; null when there is no other. */
export function stepFrom(files: readonly MarkedFile[], here: { path: string | null; line: number }, dir: 1 | -1): { path: string; mark: Bookmark } | null {
  const all = files.flatMap((f) => f.marks.map((mark) => ({ path: f.path, mark })));
  if (!all.length) return null;
  const own = here.path === null ? [] : all.filter((x) => x.path === here.path);
  const inFile = dir > 0 ? own.find((x) => x.mark.line > here.line) : own.filter((x) => x.mark.line < here.line).at(-1);
  if (inFile) return inFile;
  const paths = files.map((f) => f.path), at = here.path === null ? -1 : paths.indexOf(here.path);
  if (at >= 0) {
    const next = files[(at + dir + files.length) % files.length];
    const mark = dir > 0 ? next?.marks[0] : next?.marks.at(-1);
    return next && mark ? { path: next.path, mark } : null;
  }
  const sorted = here.path === null ? 0 : paths.filter((p) => byName(p, here.path ?? "") < 0).length, next = files[dir > 0 ? sorted % files.length : (sorted - 1 + files.length) % files.length];
  const mark = dir > 0 ? next?.marks[0] : next?.marks.at(-1);
  return next && mark ? { path: next.path, mark } : null;
}
