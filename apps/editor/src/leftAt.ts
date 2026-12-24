// Where each file was left, so opening it again, from the list, Quick open, a recent file or the next day, goes back to the
// same lines instead of the top, and going from tab to tab keeps what was on screen.
//
// Kept per workspace in the host key-value store (storage.kv, already scoped to app and workspace), beside the open tabs
// (session.ts) and the recent files (recent.ts): a path, three numbers and a short hash of the cursor's line (sameLine.ts), which
// finds that line again in a file that changed meanwhile. Never a file's text. At most MAX_LEFT files, the
// last ones left. Best effort: a refused read means files open at the top, a refused write is logged and nothing more.
import { movedPath } from "./kinMoves";
import type { RecentKv } from "./recent";

/** 1-based: the cursor's line and column, and the first line on screen when it could be told. */
export interface LeftAt { line: number; column: number; top?: number; /** How the cursor's line read (sameLine.ts). */ hash?: string }
interface LeftFile extends LeftAt { path: string; at: number }

export const LEFT_PREFIX = "editor.left.v1:";
export const MAX_LEFT = 200;
/** A write waits this long for the next move, so scrolling is one host call and not many. */
export const LEFT_WRITE_DELAY_MS = 1_000;
/** A file never waits longer than this for the kept places: it opens at the top instead. */
export const LEFT_READ_MS = 600;
const TRIES = 5;

export const leftKey = (workspace: string): string => `${LEFT_PREFIX}${encodeURIComponent(workspace)}`;

const isLine = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n >= 1;
const isPath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096 && !p.startsWith("draft:");

/** A stored list read back defensively: malformed entries are dropped, the newest of each path kept, newest first. */
export function readLeft(raw: unknown): LeftFile[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.filter((e): e is LeftFile => {
    const f = e as Partial<LeftFile> | null;
    return !!f && isPath(f.path) && isLine(f.line) && isLine(f.column) && typeof f.at === "number" && Number.isFinite(f.at);
  });
  const seen = new Set<string>();
  return [...ok].sort((a, b) => b.at - a.at)
    .filter((e) => !seen.has(e.path) && !!seen.add(e.path))
    .slice(0, MAX_LEFT)
    .map(({ path, line, column, top, hash, at }) => ({ path, line, column, ...(isLine(top) ? { top } : {}), ...(typeof hash === "string" && hash && hash.length <= 8 ? { hash } : {}), at }));
}

/** At the very start there is nothing to come back to. */
const atStart = (w: LeftAt): boolean => w.line === 1 && w.column === 1 && (w.top ?? 1) === 1;

export class LeftStore {
  private files = new Map<string, LeftFile>();
  /** What changed here since the last write: only these are written, so another Editor's files keep their places. */
  private changed = new Set<string>();
  private workspace = "";
  private read: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private writes: Promise<void> = Promise.resolve();
  private now: () => number;

  constructor(private kv: RecentKv | null, opts: { now?: () => number } = {}) { this.now = opts.now ?? Date.now; }

  /** The places of `workspace` are in, or will not come soon. Read once per workspace; never throws. */
  ready(workspace: string): Promise<void> {
    if (this.workspace !== workspace || !this.read) {
      this.flush();
      this.workspace = workspace;
      this.files.clear();
      this.changed.clear();
      this.read = this.load(workspace);
    }
    return this.read;
  }

  private async load(workspace: string): Promise<void> {
    const kv = this.kv;
    if (!kv) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reading = kv.get(leftKey(workspace), workspace).then((raw) => {
      // A place kept here while the read was out is newer than the stored one.
      if (this.workspace === workspace) for (const f of readLeft(raw)) if (!this.files.has(f.path)) this.files.set(f.path, f);
    }).catch(() => {});
    await Promise.race([reading, new Promise<void>((done) => { timer = setTimeout(done, LEFT_READ_MS); })]);
    clearTimeout(timer);
  }

  /** Where `path` was left, or undefined when it was not opened before or was left at its start. */
  of(path: string): LeftAt | undefined {
    const f = this.files.get(path);
    return f && !atStart(f) ? f : undefined;
  }

  /** `path` is at `where` now. `store` false (storage taken back) keeps it for this view only. */
  keep(workspace: string, path: string, where: LeftAt, store = true): void {
    if (!isPath(path) || workspace !== this.workspace || !isLine(where.line) || !isLine(where.column)) return;
    const was = this.files.get(path);
    // The first line on screen could not be told (another view is in its place): the last one known still holds for this line.
    const top = isLine(where.top) ? where.top : was?.line === where.line ? was.top : undefined;
    if (was && was.line === where.line && was.column === where.column && was.top === top && was.hash === where.hash) return;
    if (!was && atStart({ ...where, top })) return;
    this.files.set(path, { path, line: where.line, column: where.column, ...(top ? { top } : {}), ...(where.hash ? { hash: where.hash } : {}), at: this.now() });
    if (!store || !this.kv) return;
    this.changed.add(path);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.flush(); }, LEFT_WRITE_DELAY_MS);
  }

  /** A file or folder was renamed: its files keep their places under their new paths. */
  moved(from: string, to: string): void {
    for (const f of [...this.files.values()]) {
      const path = movedPath(f.path, from, to);
      if (path === null) continue;
      this.files.delete(f.path); this.files.set(path, { ...f, path });
      this.changed.add(f.path); this.changed.add(path);
    }
    if (this.changed.size) this.flush();
  }

  /** Write what is waiting now (hidden, another workspace, closing). */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    const kv = this.kv, ws = this.workspace;
    if (!kv || !this.changed.size) return this.writes;
    const mine = new Map([...this.changed].map((path) => [path, this.files.get(path)]));
    this.changed.clear();
    this.writes = this.writes.then(() => this.write(kv, ws, mine)).catch((e) => { console.warn("[editor] could not keep where files were left", e); });
    return this.writes;
  }

  /** A compare-and-swap, so two Editors leaving files at once both keep theirs; a plain write where the host has none. */
  private async write(kv: RecentKv, workspace: string, mine: Map<string, LeftFile | undefined>): Promise<void> {
    const key = leftKey(workspace);
    for (let i = 0; i < TRIES; i++) {
      const cur = await kv.get(key, workspace);
      const next = readLeft([...readLeft(cur).filter((f) => !mine.has(f.path)), ...[...mine.values()].filter((f) => f && !atStart(f))]);
      const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
      if (swapped === undefined) { await kv.set(key, next, workspace); return; }
      if (swapped) return;
    }
  }
}
