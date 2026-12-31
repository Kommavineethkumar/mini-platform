// files.write.many.v1 and its undo: several text files into one folder in one call, for a backup or an export. It only ever
// makes new files: a name that is taken by the same text is left as it is, and one taken by anything else gets a number, so
// nothing is replaced and one Undo takes away exactly what this call made.
//
// What it made is kept in Files' own storage (names and hashes of the text, never the text), for 30 days and the newest 10,
// as a tidy keeps its moves. The Undo moves each file that still holds what was written to Trash, all of them as one item, and
// then takes away the folders this call made if they are empty. A file changed since stays, and the answer says so.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, MAX_FILE_BYTES, nextFreeName, TRASH_PREFIX, type TrashItem } from "./core";
import { diskReason, diskWords } from "./diskWords";
import { joinPath, parentPath, pathSafety, requireLeafName } from "./policy";
import { type FilesUndo, undoTrash, undoWriteMany } from "./undo";
import { LISTED, type Skipped } from "./tidy";
import { fold, plural } from "./tidy/plan";

export interface NewFile { name: string; content: string }
export interface WroteMany {
  /** The file, when it is the only one; else the folder. */
  path: string; folder: string;
  written: number; bytes: number;
  /** Files that were there already with the same text. */
  same: number;
  /** At most 20 of the files that could not be written, and how many there are. */
  skipped: Skipped[]; skippedCount: number;
  text: string; undo?: FilesUndo;
}
export interface UnwroteMany { folder: string; putAway: number; left: Skipped[]; leftCount: number; foldersRemoved: number; text: string; undo?: FilesUndo }
export type WriteManyActions = {
  "files.write.many.v1": { input: { folder: string; files: NewFile[] }; output: WroteMany };
  "files.write.many.undo.v1": { input: { id: string }; output: UnwroteMany };
};

/** Files' own ways to the disk and its storage (worker.ts). */
export interface WriteManyHost {
  stat(ctx: WorkerCtx, path: string): Promise<{ exists?: boolean; kind?: string; size?: number }>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string }[]>;
  read(ctx: WorkerCtx, path: string): Promise<{ content: string }>;
  /** What a file is like now, as one short text. */
  state(ctx: WorkerCtx, path: string): Promise<string | undefined>;
  hostPath(path: string): string;
  /** A path outside Trash that is not blocked. */
  outsideTrash(input: unknown): string;
  recent(ctx: WorkerCtx, path: string, bytes: number): Promise<void>;
  /** A new, listed Trash item's id and time, and the folder of Trash it goes in. */
  slot(ctx: WorkerCtx): Promise<{ id: string; slot: string; at: number }>;
  /** What Files keeps about a file goes along to where it is now. */
  moved(ctx: WorkerCtx, from: string, to: string): Promise<unknown>;
  kv: {
    get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
    set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
    remove(ctx: WorkerCtx, key: string): Promise<unknown>;
    keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
  };
}

export const MANY_PREFIX = "files:many:";
export const MANY_KEPT = 10;
export const MANY_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
/** One call writes at most this many files, and this much text. */
export const MANY_FILES = 2500;
export const MANY_BYTES = 20_000_000;
const AT_ONCE = 8;
/** Numbered names looked into for the same text before only a free one is looked for. */
const MOST_TRIED = 50;
const MANY_ID = /^many_[0-9a-f-]{36}$/;
export const isManyId = (id: unknown): id is string => typeof id === "string" && MANY_ID.test(id);
/** Before a file's size and time where a hash of its text would stand: how a file that is not text is known again (pageFiles.ts). */
export const STATE_MARK = "state:";
export interface Kept { id: string; at: number; folder: string; made: string[]; files: [name: string, hash: string][] }

const encoder = new TextEncoder();
const coded = (code: "not_found" | "invalid_input" | "conflict", message: string) => Object.assign(new Error(message), { code });
const why = (error: unknown) => { const message = (error as { message?: unknown } | null)?.message; return typeof message === "string" && message ? diskWords(message) : "It could not be written."; };
const place = (folder: string) => folder ? `“${folder.split("/").at(-1)}”` : "the workspace folder";
const isKept = (v: Kept | null): v is Kept => !!v && typeof v.folder === "string" && typeof v.at === "number" && Array.isArray(v.made) && Array.isArray(v.files);

/** Lets go of the oldest lists. */
export async function pruneMany(kv: WriteManyHost["kv"], ctx: WorkerCtx): Promise<void> {
  const rows = await Promise.all((await kv.keys(ctx, MANY_PREFIX)).map(async (key) => ({ key, at: (await kv.get<Kept>(ctx, key))?.at ?? 0 })));
  const past = rows.sort((a, b) => b.at - a.at).filter((row, index) => index >= MANY_KEPT || Date.now() - row.at > MANY_KEPT_MS);
  for (const row of past) await kv.remove(ctx, row.key);
}

export function writeManyActions(host: WriteManyHost) {
  const prune = (ctx: WorkerCtx) => pruneMany(host.kv, ctx);
  const unchanged = async (ctx: WorkerCtx, path: string, hash: string): Promise<boolean> => hash.startsWith(STATE_MARK)
    ? await host.state(ctx, path).catch(() => undefined) === hash.slice(STATE_MARK.length)
    : host.read(ctx, path).then((r) => contentHash(r.content) === hash, () => false);
  const inTurns = async <T>(items: readonly T[], each: (item: T) => Promise<void>) => {
    for (let i = 0; i < items.length; i += AT_ONCE) await Promise.all(items.slice(i, i + AT_ONCE).map(each));
  };

  /** A disk that is full makes the file and then refuses its text: the empty one that is left would look like a note that was kept. */
  const clearEmpty = async (ctx: WorkerCtx, path: string, bytes: number) => {
    if (!bytes) return;
    try {
      const at = await host.stat(ctx, path) as { exists?: boolean; kind?: string; size?: number };
      if (at.exists && at.kind === "file" && at.size === 0) await ctx.cap("host.fs", "remove", { path: host.hostPath(path) });
    } catch { /* It is named as not written either way. */ }
  };

  return {
    async "files.write.many.v1"(input: { folder: string; files: NewFile[] }, ctx: WorkerCtx): Promise<WroteMany> {
      const folder = host.outsideTrash(input?.folder);
      const files: unknown = input?.files;
      if (!Array.isArray(files) || !files.length) throw coded("invalid_input", '"files" must be a list of files, each with its name and its text.');
      if (files.length > MANY_FILES) throw coded("invalid_input", `Files writes at most ${MANY_FILES} files at once. Nothing was written.`);
      const ready: { name: string; content: string; bytes: number }[] = [], skipped: Skipped[] = [];
      let total = 0;
      for (const file of files as Partial<NewFile>[]) {
        if (typeof file?.name !== "string" || typeof file.content !== "string") throw coded("invalid_input", "Each file needs a name and its text. Nothing was written.");
        const bytes = encoder.encode(file.content).byteLength;
        total += bytes;
        try {
          const name = requireLeafName(file.name);
          if (pathSafety(joinPath(folder, name)).blocked) throw new Error("Files keeps files with this name closed.");
          if (bytes > MAX_FILE_BYTES) throw new Error("It is too large.");
          ready.push({ name, content: file.content, bytes });
        } catch (error) { skipped.push({ name: file.name.slice(0, 200), reason: why(error) }); }
      }
      if (total > MANY_BYTES) throw coded("invalid_input", "That is more text than Files writes at once. Nothing was written.");

      // The folders on the way, the outer ones first. One that is there is used as it is.
      const missing: string[] = [];
      for (let at = folder; at; at = parentPath(at)) {
        const found = await host.stat(ctx, at);
        if (found.exists && found.kind !== "dir") throw coded("invalid_input", `${at} is a file, so nothing can be written in it.`);
        if (found.exists) break;
        missing.unshift(at);
      }
      const names = new Set(missing.includes(folder) ? [] : (await host.list(ctx, folder)).map((entry) => entry.name));
      // By the name as a disk may take it: capitals, and how an accent is written, do not count.
      const used = new Map([...names].map((name) => [fold(name), name]));
      let same = 0, held: string | undefined;
      const plan: { name: string; content: string; bytes: number; hash: string }[] = [];
      for (const file of ready) {
        const hash = contentHash(file.content);
        // "Plan.md", then "Plan 2.md" and so on, until one is free or holds this text already.
        const tried: string[] = [];
        let name = file.name, there = false;
        for (let twin = used.get(fold(name)); twin !== undefined; twin = used.get(fold(name))) {
          const look = tried.length < MOST_TRIED, at = names.has(name) ? name : twin;
          there = look && await host.read(ctx, joinPath(folder, at)).then((r) => r.content === file.content, () => false);
          if (there) { name = at; break; }
          tried.push(name);
          name = nextFreeName(file.name, look ? tried : names);
        }
        if (there) { same++; held = name; continue; }
        names.add(name); used.set(fold(name), name);
        plan.push({ ...file, name, hash });
      }

      const id = `many_${crypto.randomUUID()}`, key = MANY_PREFIX + id, made: string[] = [], done: typeof plan = [];
      const keep = (list: typeof plan, folders: string[]): Kept => ({ id, at: Date.now(), folder, made: folders, files: list.map((file) => [file.name, file.hash]) });
      if (plan.length) {
        // Kept before anything is written, so an Undo holds even when Mini stops part way. When it cannot be kept, nothing is.
        await host.kv.set(ctx, key, keep(plan, missing));
        for (const at of missing) if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(at), recursive: false }))?.created !== false) made.push(at);
        await inTurns(plan, async (file) => {
          try { await ctx.cap("host.fs", "create", { path: host.hostPath(joinPath(folder, file.name)), content: file.content }); done.push(file); }
          catch (error) { skipped.push({ name: file.name, reason: why(error) }); if ((error as { code?: unknown } | null)?.code !== "conflict") await clearEmpty(ctx, joinPath(folder, file.name), file.bytes); }
        });
        try { if (done.length || made.length) await host.kv.set(ctx, key, keep(done, made)); else await host.kv.remove(ctx, key); await prune(ctx); } catch { /* The first list stands. */ }
      }
      if (!done.length && !same) {
        const reason = skipped[0] && diskReason(skipped[0].reason);
        throw Object.assign(coded("invalid_input", `Nothing was written. ${skipped[0] ? `${skipped[0].name}: ${skipped[0].reason}` : ""}`.trim()), reason ? { detail: { reason } } : {});
      }
      const only = files.length === 1 ? done[0] : undefined, onlyName = files.length === 1 ? only?.name ?? held : undefined;
      if (only) await host.recent(ctx, joinPath(folder, only.name), only.bytes);
      return {
        path: onlyName ? joinPath(folder, onlyName) : folder, folder, written: done.length, bytes: done.reduce((n, file) => n + file.bytes, 0), same,
        skipped: skipped.slice(0, LISTED), skippedCount: skipped.length,
        text: [
          done.length ? `Wrote ${only ? `“${only.name}”` : plural(done.length, "file")} in ${place(folder)}.` : `Nothing new to write in ${place(folder)}.`,
          ...(same ? [`${same === 1 ? "1 file was" : `${same} files were`} there already with the same text.`] : []),
          ...(skipped.length ? [`${plural(skipped.length, "file")} could not be written:`, ...skipped.slice(0, 5).map((s) => `- ${s.name}: ${s.reason}`), ...(skipped.length > 5 ? [`- ${skipped.length - 5} more`] : [])] : []),
        ].join("\n"),
        ...(done.length ? { undo: undoWriteMany(id, folder, done.map((file) => file.name)) } : {}),
      };
    },

    async "files.write.many.undo.v1"(input: { id: string }, ctx: WorkerCtx): Promise<UnwroteMany> {
      const gone = () => coded("not_found", `This can no longer be undone. Files keeps the newest ${MANY_KEPT} for 30 days.`);
      if (typeof input?.id !== "string" || !MANY_ID.test(input.id)) throw gone();
      const key = MANY_PREFIX + input.id, kept = await host.kv.get<Kept>(ctx, key);
      if (!isKept(kept)) throw gone();
      if (Date.now() - kept.at > MANY_KEPT_MS) { await host.kv.remove(ctx, key); throw gone(); }
      const folder = host.outsideTrash(kept.folder);
      const here = new Set((await host.list(ctx, folder).catch(() => [])).map((entry) => entry.name));
      const left: Skipped[] = [], still: Kept["files"] = [], back: string[] = [];
      const away = kept.files.filter(([name]) => typeof name === "string" && here.has(name) && !/[\\/\0]/.test(name) && name !== ".." && !pathSafety(joinPath(folder, name)).blocked);
      await inTurns(away, async (file) => {
        if (await unchanged(ctx, joinPath(folder, file[0]), file[1])) back.push(file[0]);
        else { left.push({ name: file[0], reason: "It was changed since" }); still.push(file); }
      });
      if (!back.length && left.length) throw coded("conflict", left.length === 1 ? "That file changed since, so it was left as it is." : "Those files changed since, so they were left as they are.");

      // One item in Trash for all of them: the file itself, or a folder of the same name that holds them.
      let item: TrashItem | undefined, moved = 0;
      if (back.length) {
        const { id, slot, at } = await host.slot(ctx);
        const [one] = back, single = kept.files.length === 1 && one !== undefined;
        const name = single ? one : folder.split("/").at(-1) || "Files";
        const from = single ? joinPath(folder, one) : folder || name;
        const inside = single ? slot : `${slot}/${name}`;
        item = { id, name, from, kind: single ? "file" : "dir", size: 0, trashedAt: at };
        await ctx.cap("host.fs", "mkdir", { path: host.hostPath(inside), recursive: true });
        // Listed first, so what is moved can always be put back.
        await host.kv.set(ctx, TRASH_PREFIX + id, item);
        await inTurns(back, async (leaf) => {
          try { await ctx.cap("host.fs", "rename", { path: host.hostPath(joinPath(folder, leaf)), to: host.hostPath(`${inside}/${leaf}`) }); moved++; await host.moved(ctx, joinPath(folder, leaf), `${inside}/${leaf}`); }
          catch (error) { left.push({ name: leaf, reason: why(error) }); const file = kept.files.find((f) => f[0] === leaf); if (file) still.push(file); }
        });
        if (!moved) {
          await host.kv.remove(ctx, TRASH_PREFIX + id); item = undefined;
          await ctx.cap("host.fs", "remove", { path: host.hostPath(slot), recursive: true }).catch(() => undefined);
          throw Object.assign(new Error(`Nothing was moved to Trash. ${left[0] ? `${left[0].name}: ${left[0].reason}` : ""}`.trim()), { code: "upstream_error" });
        }
      }
      // Only a folder this call made, and only an empty one: without `recursive` the host refuses any other.
      let removed = 0;
      const foldersLeft: string[] = [];
      for (const at of [...kept.made].reverse()) {
        try { if (at !== folder && !folder.startsWith(`${at}/`)) continue; await ctx.cap("host.fs", "remove", { path: host.hostPath(host.outsideTrash(at)) }); removed++; }
        catch { foldersLeft.unshift(at); }
      }
      if (still.length) await host.kv.set(ctx, key, { ...kept, made: foldersLeft, files: still }); else await host.kv.remove(ctx, key);
      return {
        folder, putAway: moved, left: left.slice(0, LISTED), leftCount: left.length, foldersRemoved: removed,
        text: [
          moved ? `Moved ${plural(moved, "file")} from ${place(folder)} to Trash.` : "They were gone already.",
          ...(left.length ? [`${plural(left.length, "file")} stayed:`, ...left.slice(0, 5).map((s) => `- ${s.name}: ${s.reason}`), ...(left.length > 5 ? [`- ${left.length - 5} more`] : [])] : []),
        ].join("\n"),
        ...(item ? { undo: undoTrash(item) } : {}),
      };
    },
  };
}
