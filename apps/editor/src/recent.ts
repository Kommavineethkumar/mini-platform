// Recent files per workspace, for the "Recent files" widget (editor.widget.recent.v1).
//
// The view writes the files the person opens to the host key-value store (storage.kv), which is already scoped to app and
// workspace; the key repeats the workspace, as the open-tabs memory does (session.ts), so a value is self-describing. Only
// paths and when each was opened: never a file's text, never a draft tab. At most MAX_RECENT, newest first, one entry per
// path. Writing is best effort: a refused or failed write is logged and never fails opening the file.

import { movedPath } from "./kinMoves";

/** The slice of the sdk's `mini.kv` used here. */
export interface RecentKv {
  get(key: string, expectedWorkspace?: string): Promise<unknown>;
  set(key: string, value: unknown, expectedWorkspace?: string): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown, expectedWorkspace?: string): Promise<boolean | undefined>;
}

export interface RecentFile { path: string; openedAt: number }

export const RECENT_PREFIX = "editor.recent.v1:";
/** More recent files than this are not kept (the oldest go). */
export const MAX_RECENT = 20;
const TRIES = 5;

export const recentKey = (workspace: string): string => `${RECENT_PREFIX}${encodeURIComponent(workspace)}`;

const isFilePath = (p: unknown): p is string => typeof p === "string" && p.length > 0 && p.length <= 4096 && !p.startsWith("draft:");
const isTime = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;

/** A stored list read back defensively: malformed entries are dropped, the rest sorted newest first, one per path, at most MAX_RECENT. */
export function readRecent(raw: unknown): RecentFile[] {
  if (!Array.isArray(raw)) return [];
  const ok = raw.filter((e): e is RecentFile => !!e && typeof e === "object" && isFilePath((e as RecentFile).path) && isTime((e as RecentFile).openedAt));
  const seen = new Set<string>();
  const out: RecentFile[] = [];
  for (const e of [...ok].sort((a, b) => b.openedAt - a.openedAt)) {
    if (seen.has(e.path)) continue;
    seen.add(e.path);
    out.push({ path: e.path, openedAt: e.openedAt });
    if (out.length >= MAX_RECENT) break;
  }
  return out;
}

/** `list` with `path` opened at `at`: moved to the front (or added), the oldest dropped past MAX_RECENT. A draft or empty path changes nothing. */
export function withRecent(list: readonly RecentFile[], path: string, at: number): RecentFile[] {
  const kept = readRecent(list);
  if (!isFilePath(path) || !isTime(at)) return kept;
  return [{ path, openedAt: at }, ...kept.filter((e) => e.path !== path)].slice(0, MAX_RECENT);
}

/** `list` after `from` became `to`. A file that was at `to` before is not there any more, so the moved one wins. */
export function recentMoved(list: readonly RecentFile[], from: string, to: string): RecentFile[] {
  const moved = list.flatMap((e) => { const path = movedPath(e.path, from, to); return path === null ? [] : [{ ...e, path }]; });
  const there = new Set(moved.map((e) => e.path));
  return readRecent([...moved, ...list.filter((e) => movedPath(e.path, from, to) === null && !there.has(e.path))]);
}

/** The open files in the order Quick open lists them: the one the person was in before this one first, the one in front last. `visits`: newest first. */
export function lastFirst(open: readonly string[], visits: readonly string[], front: string | null): string[] {
  const been = visits.filter((p) => p !== front && open.includes(p)), seen = new Set(been);
  return [...been, ...open.filter((p) => p !== front && !seen.has(p)), ...open.filter((p) => p === front)];
}

export interface RecentStoreOptions { now?: () => number; log?: (msg: string, err?: unknown) => void }

/** Records opened files in `kv`, one write at a time per workspace. */
export class RecentStore {
  private chains = new Map<string, Promise<void>>();
  private now: () => number;
  private log: (msg: string, err?: unknown) => void;

  constructor(private kv: RecentKv | null, opts: RecentStoreOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.log = opts.log ?? ((msg, err) => console.warn(`[editor] ${msg}`, err));
  }

  /** Remember that `path` was opened in `workspace`. Never throws; the returned promise settles once the write is done or given up. */
  opened(workspace: string, path: string): Promise<void> {
    const kv = this.kv;
    if (!kv || !isFilePath(path)) return Promise.resolve();
    const at = this.now();
    return this.queue(kv, workspace, path, (list) => withRecent(list, path, at));
  }

  /** `from` was renamed to `to`: the list names it, or the files in it, where they are now. Never throws. */
  moved(workspace: string, from: string, to: string): Promise<void> {
    const kv = this.kv;
    return kv ? this.queue(kv, workspace, to, (list) => recentMoved(list, from, to)) : Promise.resolve();
  }

  private queue(kv: RecentKv, workspace: string, path: string, change: (list: RecentFile[]) => RecentFile[]): Promise<void> {
    const prev = this.chains.get(workspace) ?? Promise.resolve();
    const next = prev.then(() => this.write(kv, workspace, path, change)).catch((e) => this.log(`could not remember ${path} as a recent file`, e));
    this.chains.set(workspace, next);
    void next.finally(() => { if (this.chains.get(workspace) === next) this.chains.delete(workspace); });
    return next;
  }

  /** The recent files of `workspace`, newest first, once any write still going there is done. Never throws: [] when none can be read. */
  async list(workspace: string): Promise<RecentFile[]> {
    const kv = this.kv;
    if (!kv) return [];
    await (this.chains.get(workspace) ?? Promise.resolve()).catch(() => {});
    try { return readRecent(await kv.get(recentKey(workspace), workspace)); } catch { return []; }
  }

  /** A compare-and-swap, so two Editor panes opening files at once both keep theirs; a plain write where the host has none. */
  private async write(kv: RecentKv, workspace: string, path: string, change: (list: RecentFile[]) => RecentFile[]): Promise<void> {
    const key = recentKey(workspace);
    for (let i = 0; i < TRIES; i++) {
      const cur = await kv.get(key, workspace);
      const next = change(readRecent(cur));
      if (!kv.compareExchange) { await kv.set(key, next, workspace); return; }
      const swapped = await kv.compareExchange(key, cur ?? undefined, next, workspace);
      if (swapped === undefined) { await kv.set(key, next, workspace); return; }
      if (swapped) return;
    }
    this.log(`could not remember ${path} as a recent file: it kept changing`);
  }
}
