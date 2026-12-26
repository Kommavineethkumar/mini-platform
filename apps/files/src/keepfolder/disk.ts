// Keep a folder as it is now (Labs): the ways to the disk that keeping, comparing and putting back share. Files are read and
// written in pieces, so one larger than the host takes at once is kept too, and never more than two pieces are held.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, formatBytes, MAX_COPY_ITEMS, MAX_COPY_TOTAL_BYTES, TRASH_DIR } from "../core";
import { joinPath, pathSafety } from "../policy";
import { changesSince, copyOf, inOrder, isKeptDir, KEPT_DIR, KEPT_PREFIX, leaf, leftByName, readIndex, type ChangedItem, type KeptFolder, type KeptIndex, type LeftWhy, type Scan } from "./keep";

export interface Stat { exists?: boolean; kind?: string; size?: number; mtime?: number | null }
/** Files' own ways to the disk and its storage (worker.ts). */
export interface KeepHost {
  stat(ctx: WorkerCtx, path: string): Promise<Stat>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string; kind: string; size: number; mtime?: number | null }[]>;
  hostPath(path: string): string;
  /** A path that is not blocked and not in a folder Files manages itself. */
  outsideTrash(input: unknown): string;
  /** A new place in Trash, listed by the caller. */
  slot(ctx: WorkerCtx): Promise<{ id: string; slot: string; at: number }>;
  kv: {
    get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
    set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
    remove(ctx: WorkerCtx, key: string): Promise<unknown>;
    keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
  };
}
export type StoredKept = KeptFolder & { /** Its copies are still being made. */ pending?: true };

export const KEPT_ID = /^kf_[0-9a-f-]{36}$/;
const PIECE = 3 * 1024 * 1024, DEEPEST = 32;
/** Small files are copied a few at a time; a large one goes alone, so little is held at once. */
const AT_ONCE = 8, SMALL = 512 * 1024;
export async function inTurns<T>(items: readonly T[], size: (item: T) => number, each: (item: T) => Promise<void>): Promise<void> {
  const small = items.filter((item) => size(item) <= SMALL);
  for (let i = 0; i < small.length; i += AT_ONCE) {
    // All of a turn ends before a failure is told: nothing is still being written when the caller clears up.
    const failed = (await Promise.allSettled(small.slice(i, i + AT_ONCE).map(each))).find((result) => result.status === "rejected");
    if (failed?.status === "rejected") throw failed.reason;
  }
  for (const item of items) if (size(item) > SMALL) await each(item);
}
/** A folder that grew is still compared up to this many items. */
const MOST_COMPARED = MAX_COPY_ITEMS * 5;

export const coded = (code: "not_found" | "invalid_input" | "conflict", message: string) => Object.assign(new Error(message), { code });
export const codeOf = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;
export const why = (error: unknown, otherwise: string): string => { const message = (error as { message?: unknown } | null)?.message; return typeof message === "string" && message ? message : otherwise; };

export function keepDisk(host: KeepHost) {
  const piece = async (ctx: WorkerCtx, path: string, offset: number): Promise<string> => {
    const read = await ctx.cap<{ data?: string; content?: string }>("host.fs", "read", { path: host.hostPath(path), offset, length: PIECE, encoding: "base64" });
    return read.data ?? read.content ?? "";
  };
  const remove = (ctx: WorkerCtx, path: string, recursive = false) => ctx.cap("host.fs", "remove", { path: host.hostPath(path), ...(recursive ? { recursive } : {}) });
  const rename = (ctx: WorkerCtx, from: string, to: string) => ctx.cap("host.fs", "rename", { path: host.hostPath(from), to: host.hostPath(to) });

  /** Byte for byte, so a picture arrives as it is. "create" never replaces. */
  const copy = async (ctx: WorkerCtx, from: string, to: string, size: number) => {
    await ctx.cap("host.fs", "create", { path: host.hostPath(to), content: size ? await piece(ctx, from, 0) : "", encoding: "base64", createDirs: true });
    for (let at = PIECE; at < size; at += PIECE) await ctx.cap("host.fs", "write", { path: host.hostPath(to), content: await piece(ctx, from, at), encoding: "base64", append: true });
  };
  /** `go`: false once there is no more time for it, and nothing is answered then. */
  const sameBytes = async (ctx: WorkerCtx, a: string, b: string, size: number, go: () => boolean = () => true): Promise<boolean | undefined> => {
    for (let at = 0; at < size; at += PIECE) { if (!go()) return undefined; if (await piece(ctx, a, at) !== await piece(ctx, b, at)) return false; }
    return true;
  };

  /** All that is in a folder, by name, size and time. `keeping`: refuse one that is too big before anything is copied. */
  const scan = async (ctx: WorkerCtx, root: string, keeping: boolean): Promise<Scan> => {
    const now: Scan = { folders: new Set(), files: new Map(), left: [], bytes: 0 }, most = keeping ? MAX_COPY_ITEMS : MOST_COMPARED;
    const todo = [{ rel: "", depth: 0 }];
    for (let dir = todo.pop(); dir; dir = todo.pop()) {
      const entries = await host.list(ctx, dir.rel ? joinPath(root, dir.rel) : root).catch((error) => {
        // It was listed a moment ago.
        throw codeOf(error) === "not_found" ? coded("conflict", `“${leaf(joinPath(root, dir.rel))}” was moved or deleted at the same time. Try again in a moment.`) : error;
      });
      for (const entry of entries) {
        const rel = joinPath(dir.rel, entry.name), full = joinPath(root, rel);
        if (full === TRASH_DIR || isKeptDir(full)) continue;
        const reason: LeftWhy | undefined = leftByName(entry.name) ?? (pathSafety(full).blocked ? "protected" : entry.name.includes("\\") ? "name"
          : entry.kind !== "dir" && entry.kind !== "file" ? "link" : dir.depth >= DEEPEST ? "deep" : undefined);
        if (now.folders.size + now.files.size + now.left.length >= most) {
          throw coded("invalid_input", keeping ? `This folder holds more than ${most.toLocaleString("en-US")} items, the most Files can keep at once. Nothing was kept.`
            : `This folder now holds more than ${most.toLocaleString("en-US")} items, too many for Files to compare.`);
        }
        if (reason) { now.left.push({ path: rel, why: reason }); continue; }
        if (entry.kind === "dir") { now.folders.add(rel); todo.push({ rel, depth: dir.depth + 1 }); continue; }
        now.files.set(rel, { size: entry.size, mtime: entry.mtime ?? null });
        now.bytes += entry.size;
        if (keeping && now.bytes > MAX_COPY_TOTAL_BYTES) throw coded("invalid_input", `This folder is larger than ${formatBytes(MAX_COPY_TOTAL_BYTES)}, the most Files can keep at once. Nothing was kept.`);
      }
    }
    return now;
  };
  /** The same for a folder that may be gone by now: then all that was kept is gone. */
  const scanNow = async (ctx: WorkerCtx, path: string): Promise<Scan> => {
    const at = path ? await host.stat(ctx, path) : { exists: true, kind: "dir" };
    if (at.exists && at.kind !== "dir") throw coded("invalid_input", `${path} is no longer a folder.`);
    return at.exists ? scan(ctx, path, false) : { folders: new Set(), files: new Map(), left: [], bytes: 0 };
  };

  /** Kept versions, newest first. */
  const rows = async (ctx: WorkerCtx): Promise<StoredKept[]> => {
    const all = await Promise.all((await host.kv.keys(ctx, KEPT_PREFIX)).map((key) => host.kv.get<StoredKept>(ctx, key)));
    return all.filter((row): row is StoredKept => !!row && typeof row.id === "string" && KEPT_ID.test(row.id) && typeof row.path === "string" && typeof row.at === "number" && typeof row.bytes === "number")
      .sort((a, b) => b.at - a.at);
  };
  const get = async (ctx: WorkerCtx, id: unknown): Promise<KeptFolder> => {
    const row = typeof id === "string" && KEPT_ID.test(id) ? await host.kv.get<StoredKept>(ctx, KEPT_PREFIX + id) : null;
    if (!row || row.pending || row.id !== id || typeof row.path !== "string") throw coded("not_found", "That kept version was deleted.");
    // The row is Files' own, but its path is still checked like any other before it is used.
    return { ...row, path: host.outsideTrash(row.path) };
  };
  const indexOf = async (ctx: WorkerCtx, id: string): Promise<KeptIndex> => {
    const lost = () => coded("not_found", "The copies of this kept version are no longer on disk, so it cannot be compared or put back. You can delete it.");
    const path = `${KEPT_DIR}/${id}/index.json`;
    if (!(await host.stat(ctx, path)).exists) throw lost();
    const index = readIndex((await ctx.cap<{ content: string }>("host.fs", "read", { path: host.hostPath(path) })).content);
    // Only what a keep could have put in it: a list changed from outside never brings back a key or a part of Git's store.
    if (!index || index.files.some(([file]) => pathSafety(file).blocked || file.split("/").some(leftByName))) throw lost();
    return index;
  };

  /** What changed since. Only a file of the same size with another time is read. */
  const compare = async (ctx: WorkerCtx, kept: KeptFolder, now: Scan): Promise<{ index: KeptIndex; items: ChangedItem[]; same: number }> => {
    const index = await indexOf(ctx, kept.id), found = changesSince(index, now, contentHash);
    let same = found.same;
    for (const item of found.unsure) {
      const equal = await sameBytes(ctx, copyOf(kept.id, item.path), joinPath(kept.path, item.path), item.size).catch(() => false);
      if (equal) same++; else found.items.push(item);
    }
    return { index, items: inOrder(found.items), same };
  };
  return { copy, remove, rename, sameBytes, scan, scanNow, rows, get, compare };
}
export type KeepDisk = ReturnType<typeof keepDisk>;
