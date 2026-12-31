// Two folders side by side, in the worker: compare them, put one file in an exact place, and take that back.
//
// Nothing is ever overwritten or deleted. What stands in the way of a copy goes to Trash first, whole, and only while it is as the
// caller saw it. A large copy, or one that replaces, is made in a folder of Files' own and renamed into place, so a full disk or a
// stop leaves both sides as they were.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, nextFreeName, TRASH_DIR, TRASH_PREFIX, type TrashItem } from "../core";
import { coded, codeOf, inTurns, keepDisk, type KeepHost } from "../keepfolder/disk";
import { KEPT_DIR } from "../keepfolder/keep";
import { joinPath, parentPath } from "../policy";
import type { FilesUndo } from "../undo";
import { cannotCompare, comparedWords, inPathOrder, pairUp, pathOn, stateText, type Compared, type FileFacts } from "./model";

export type IfTaken = "stop" | "number" | "replace";
export interface PutAsk { path: string; to: string; ifTaken?: IfTaken; /** What `path` and what is at `to` were like when the person chose. */ state?: string; over?: string }
export interface PutBackAsk { path: string; state: string; trashId?: string; made?: string[] }
export interface Put { path: string; from: string; bytes: number; state: string; /** What was replaced, in Trash. */ trashId?: string; /** Folders made on the way, the outer one first. */ made: string[]; undo: FilesUndo }
export type TwoFoldersActions = {
  "files.folders.compare.v1": { input: { left: string; right: string }; output: Compared };
  "files.folders.list.v1": { input: { path: string }; output: { path: string; folders: string[]; files: { path: string; size: number }[]; leftOut: number } };
  "files.folders.put.v1": { input: PutAsk; output: Put };
  "files.folders.put.undo.v1": { input: PutBackAsk; output: { path: string; restored: boolean } };
};

const PIECE = 3 * 1024 * 1024;
/** Files of one size are read this long to see if they are the same. What is left then is said to be not known. */
const READ_MS = 45_000;
/** Pairs found the same, by path, size and time, so the next look does not read them again. */
export const SAME_KEY = "files:two-folders:same";
const SAME_KEPT = 20_000;
const MOST_LISTED = 10_000, DEEPEST = 32;
const TRASH_ID = /^t_[0-9a-z-]{1,64}$/i;
const leaf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

export interface TwoHost extends KeepHost { isConflict(error: unknown): boolean; blocked(path: string): boolean; noted(ctx: WorkerCtx, from: string, to: string, size: number): Promise<unknown> }

export function twoFoldersActions(host: TwoHost) {
  const disk = keepDisk(host);
  /** A path given by the caller: one that can't be used is their mistake, not a fault of Files. */
  const safe = (input: unknown, field: string): string => {
    try { return host.outsideTrash(input); }
    catch (error) { throw codeOf(error) ? error : coded("invalid_input", input === undefined ? `"${field}" is missing.` : String((error as Error).message)); }
  };
  const item = (input: unknown, field: string) => { const path = safe(input, field); if (!path) throw coded("invalid_input", `"${field}" must name a file or folder in the workspace.`); return path; };
  const facts = async (ctx: WorkerCtx, path: string) => {
    const at = await host.stat(ctx, path);
    return at.exists ? { kind: at.kind ?? "file", size: at.size ?? 0, mtime: at.mtime ?? null } : undefined;
  };
  const stateAt = (at: { kind: string } & FileFacts) => stateText(at.kind === "dir" ? undefined : at);
  /** The state of an item: a folder only counts as "as it was" while it is empty. */
  const isStill = async (ctx: WorkerCtx, path: string, at: { kind: string } & FileFacts, state: string) => stateAt(at) === state && (at.kind !== "dir" || !(await host.list(ctx, path)).length);

  const pairKey = (a: string, x: FileFacts, b: string, y: FileFacts) => {
    const one = `${a}\n${x.size}:${x.mtime}`, two = `${b}\n${y.size}:${y.mtime}`;
    return contentHash(one < two ? `${one}\n${two}` : `${two}\n${one}`);
  };
  const readSame = async (ctx: WorkerCtx): Promise<string[]> => { const kept = await host.kv.get<unknown>(ctx, SAME_KEY); return Array.isArray(kept) ? kept.filter((key): key is string => typeof key === "string") : []; };
  /** A convenience: comparing works without it. */
  const noteSame = async (ctx: WorkerCtx, known: readonly string[], fresh: readonly string[]) => { if (fresh.length) await host.kv.set(ctx, SAME_KEY, [...known, ...fresh].slice(-SAME_KEPT)).catch(() => undefined); };

  /** Folders missing on the way, made one at a time. A file or a link in the way is never written through. */
  const makeFolders = async (ctx: WorkerCtx, folder: string): Promise<string[]> => {
    const missing: string[] = [], made: string[] = [];
    for (let at = folder; at; at = parentPath(at)) {
      const now = await facts(ctx, at);
      if (now && now.kind !== "dir") throw coded("conflict", `“${leaf(at)}” is not a folder there.`);
      if (now) break;
      missing.unshift(at);
    }
    try { for (const at of missing) if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(at), recursive: false }))?.created !== false) made.push(at); }
    catch (error) { await clearFolders(ctx, made); throw error; }
    return made;
  };
  /** Only empty ones go: the host refuses to remove a folder that holds something. */
  const clearFolders = async (ctx: WorkerCtx, made: readonly string[]) => { for (const at of [...made].sort((a, b) => b.length - a.length)) await disk.remove(ctx, at).catch(() => undefined); };

  /** To Trash as an item of its own. Its marks and links stay with the place, for the file that comes there. */
  const toTrash = async (ctx: WorkerCtx, path: string, at: { kind: string } & FileFacts): Promise<string> => {
    const { id, slot, at: when } = await host.slot(ctx), name = leaf(path);
    await ctx.cap("host.fs", "mkdir", { path: host.hostPath(slot), recursive: true });
    try {
      // Listed first, so what is moved can always be put back.
      await host.kv.set(ctx, TRASH_PREFIX + id, { id, name, from: path, kind: at.kind, size: at.kind === "dir" ? 0 : at.size, trashedAt: when } satisfies TrashItem);
      await disk.rename(ctx, path, `${slot}/${name}`);
    } catch (error) {
      await host.kv.remove(ctx, TRASH_PREFIX + id).catch(() => undefined); await disk.remove(ctx, slot).catch(() => undefined);
      throw error;
    }
    return id;
  };
  const fromTrash = async (ctx: WorkerCtx, id: string, path: string) => {
    await disk.rename(ctx, `${TRASH_DIR}/${id}/${leaf(path)}`, path);
    await host.kv.remove(ctx, TRASH_PREFIX + id); await disk.remove(ctx, `${TRASH_DIR}/${id}`).catch(() => undefined);
  };

  return {
    async "files.folders.compare.v1"(input: { left: string; right: string }, ctx: WorkerCtx): Promise<Compared> {
      const left = safe(input?.left, "left"), right = safe(input?.right, "right"), no = cannotCompare(left, right);
      if (no) throw coded("invalid_input", no);
      for (const path of [left, right]) if (path && (await facts(ctx, path))?.kind !== "dir") throw coded("not_found", `The folder ${path} does not exist.`);
      const [a, b] = await Promise.all([disk.scan(ctx, left, false), disk.scan(ctx, right, false)]);
      const { items, unsure } = pairUp(a, b), known = unsure.length ? await readSame(ctx) : [], had = new Set(known), fresh: string[] = [], until = Date.now() + READ_MS;
      await inTurns(unsure, (one) => one.left?.size ?? 0, async (one) => {
        const at = [joinPath(left, one.path), joinPath(right, pathOn(one, "right"))] as const, x = one.left ?? { size: 0, mtime: null }, y = one.right ?? { size: 0, mtime: null };
        const key = pairKey(at[0], x, at[1], y);
        if (had.has(key)) { items.push({ ...one, state: "same", why: undefined }); return; }
        // One that can't be read is not known either: it is never called the same.
        const equal = await disk.sameBytes(ctx, at[0], at[1], x.size, () => Date.now() < until).catch(() => undefined);
        if (equal) fresh.push(key);
        items.push(equal ? { ...one, state: "same", why: undefined } : equal === false ? one : { ...one, state: "differs", why: "unread" });
      });
      await noteSame(ctx, known, fresh);
      const leftOut = a.left.length + b.left.length;
      return { left, right, items: inPathOrder(items).map(({ why, ...one }) => (why ? { ...one, why } : one)), leftOut, text: comparedWords(items, leftOut) };
    },

    /** All that a folder holds, for a copy that goes file by file. Unlike a comparison it leaves out only what can't be copied. */
    async "files.folders.list.v1"(input: { path: string }, ctx: WorkerCtx) {
      const path = item(input?.path, "path");
      if ((await facts(ctx, path))?.kind !== "dir") throw coded("not_found", `The folder ${path} does not exist.`);
      const folders: string[] = [], files: { path: string; size: number }[] = [], todo = [{ rel: "", depth: 0 }];
      let leftOut = 0;
      for (let dir = todo.pop(); dir; dir = todo.pop()) for (const entry of await host.list(ctx, joinPath(path, dir.rel).replace(/\/$/, ""))) {
        const rel = joinPath(dir.rel, entry.name);
        if (host.blocked(joinPath(path, rel)) || entry.name.includes("\\") || (entry.kind !== "dir" && entry.kind !== "file") || dir.depth >= DEEPEST) { leftOut++; continue; }
        if (folders.length + files.length >= MOST_LISTED) throw coded("invalid_input", `This folder holds more than ${MOST_LISTED.toLocaleString("en-US")} items, the most Files can copy at once. Nothing was copied.`);
        if (entry.kind === "dir") { folders.push(rel); todo.push({ rel, depth: dir.depth + 1 }); } else files.push({ path: rel, size: entry.size });
      }
      return { path, folders: folders.sort(), files: inPathOrder(files), leftOut };
    },

    async "files.folders.put.v1"(input: PutAsk, ctx: WorkerCtx): Promise<Put> {
      const from = item(input?.path, "path"), asked = item(input.to, "to"), ifTaken = input.ifTaken ?? "stop";
      if (!["stop", "number", "replace"].includes(ifTaken)) throw coded("invalid_input", '"ifTaken" must be stop, number or replace.');
      if (asked === from && ifTaken !== "number") throw coded("invalid_input", "It is already there.");
      if (asked.startsWith(`${from}/`)) throw coded("invalid_input", "A folder cannot be copied into itself.");
      const source = await facts(ctx, from);
      if (!source) throw coded("not_found", `${from} no longer exists.`);
      if (source.kind !== "file" && source.kind !== "dir") throw coded("invalid_input", `${from} is a link, which Files does not copy.`);
      if (source.kind === "dir" && (await host.list(ctx, from)).length) throw coded("invalid_input", `${from} is a folder with something in it. This copies one file or an empty folder.`);
      if (input.state !== undefined && !(await isStill(ctx, from, source, input.state))) throw coded("conflict", `“${leaf(from)}” changed since, so it was not copied.`);
      let to = asked, there = await facts(ctx, to);
      if (there && ifTaken === "stop") throw coded("conflict", `“${leaf(to)}” is already there, so it was left as it is.`);
      const free = async () => joinPath(parentPath(asked), nextFreeName(leaf(asked), (await host.list(ctx, parentPath(asked))).map((e) => e.name), source.kind));
      if (there && ifTaken === "number") { to = await free(); there = undefined; }
      if (there && there.kind !== source.kind) throw coded("conflict", `“${leaf(to)}” is a ${there.kind === "dir" ? "folder" : "file"} there, so it was left as it is.`);
      if (there?.kind === "dir") throw coded("conflict", `The folder “${leaf(to)}” is already there.`);
      const overChanged = () => coded("conflict", `The “${leaf(to)}” that is there changed since, so it was left as it is.`);
      if (input.over !== undefined && (!there || stateAt(there) !== input.over)) throw overChanged();

      const made = await makeFolders(ctx, parentPath(to));
      const staging = `${KEPT_DIR}/put_${crypto.randomUUID()}`, copy = `${staging}/0`;
      let trashId: string | undefined, staged = false, placed = false;
      try {
        if (source.kind === "dir") {
          if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(to), recursive: false }))?.created === false) throw coded("conflict", `The folder “${leaf(to)}” is already there.`);
          placed = true;
        } else if (!there && source.size <= PIECE) {
          // In one piece and never over anything: there is no half of it to clear up.
          for (let attempt = 0; !placed; attempt++) {
            try { await disk.copy(ctx, from, to, source.size); placed = true; }
            catch (error) { if (ifTaken !== "number" || attempt >= 4 || !(await facts(ctx, to))) throw error; to = await free(); }
          }
        } else {
          staged = true;
          await disk.copy(ctx, from, copy, source.size);
          const [now, ready] = [await facts(ctx, from), await facts(ctx, copy)];
          if (!now || stateAt(now) !== stateAt(source) || ready?.size !== source.size) throw coded("conflict", `“${leaf(from)}” changed while it was copied. Try again.`);
          if (there) {
            const still = await facts(ctx, to);
            if (!still || stateAt(still) !== stateAt(there)) throw overChanged();
            trashId = await toTrash(ctx, to, there);
          }
          for (let attempt = 0; !placed; attempt++) {
            try { await disk.rename(ctx, copy, to); placed = true; }
            catch (error) { if (ifTaken !== "number" || attempt >= 4 || !host.isConflict(error)) throw error; to = await free(); }
          }
        }
      } catch (error) {
        if (trashId) await fromTrash(ctx, trashId, to).catch(() => undefined);
        await clearFolders(ctx, made);
        throw error;
      } finally { if (staged) await disk.remove(ctx, staging, true).catch(() => undefined); }
      const done = await facts(ctx, to) ?? source, state = stateAt(done);
      if (source.kind === "file") {
        await host.noted(ctx, from, to, source.size);
        // A large one is not read again to find that the two are the same.
        if (source.size > PIECE) await noteSame(ctx, await readSame(ctx), [pairKey(from, source, to, done)]);
      }
      return { path: to, from, bytes: source.size, state, made, ...(trashId ? { trashId } : {}),
        undo: { action: "files.folders.put.undo.v1", input: { path: to, state, ...(trashId ? { trashId } : {}), ...(made.length ? { made } : {}) }, title: trashId ? `Put the earlier “${[...leaf(to)].slice(0, 40).join("")}” back` : `Move “${[...leaf(to)].slice(0, 40).join("")}” to Trash` } };
    },

    async "files.folders.put.undo.v1"(input: PutBackAsk, ctx: WorkerCtx) {
      const path = item(input?.path, "path"), { trashId } = input, made = input.made ?? [];
      if (typeof input.state !== "string") throw coded("invalid_input", '"state" must be the one the copy answered.');
      if (!Array.isArray(made) || !made.every((at) => typeof at === "string" && path.startsWith(`${at}/`))) throw coded("invalid_input", '"made" must be the folders the copy made.');
      if (trashId !== undefined) {
        const row = typeof trashId === "string" && TRASH_ID.test(trashId) ? await host.kv.get<TrashItem>(ctx, TRASH_PREFIX + trashId) : null;
        if (row?.from !== path || row.name !== leaf(path) || !(await host.stat(ctx, `${TRASH_DIR}/${trashId}/${row.name}`)).exists) throw coded("not_found", `What “${leaf(path)}” replaced is no longer in Trash, so it was left as it is.`);
      }
      const now = await facts(ctx, path);
      if (now && !(await isStill(ctx, path, now, input.state))) throw coded("conflict", `“${leaf(path)}” changed since, so it was left as it is.`);
      if (!now && !trashId) throw coded("not_found", `${path} no longer exists.`);
      // The copy goes to Trash too: an Undo deletes nothing. An empty folder has nothing to keep.
      if (now?.kind === "dir") await disk.remove(ctx, path);
      const copyId = now && now.kind !== "dir" ? await toTrash(ctx, path, now) : undefined;
      if (trashId) {
        try { await fromTrash(ctx, trashId, path); }
        catch (error) { if (copyId) await fromTrash(ctx, copyId, path).catch(() => undefined); throw error; }
      } else await clearFolders(ctx, made.map((at) => safe(at, "made")));
      return { path, restored: !!trashId };
    },
  };
}
