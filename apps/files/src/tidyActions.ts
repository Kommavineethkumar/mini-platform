// The tidy actions (files.tidy.plan.v1, .apply.v1, .move.v1, .undo.v1) and files.large.v1: the disk and storage side of tidy.ts.
// An apply keeps the list of its moves in Files' own storage before the first file moves, so its Undo holds even when Mini
// stops part way. The list is names only, for 30 days and the newest 10 tidies.
import { diskWords } from "./diskWords";
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, nextFreeName, TRASH_DIR } from "./core";
import { isKeptDir } from "./keepfolder/keep";
import { joinPath, parentPath, pathSafety } from "./policy";
import { walk } from "./space/walk";
import { appliedText, checkBy, checkNumber, largeFiles, GONE, LISTED, NAME_USED, tidyPlan, tidyRefusal, undoneText, type LargeFile, type Skipped, type TidyAsk, type TidyBy, type TidyMove, type TidyPlan } from "./tidy";
import { tidyMove, type TidyMoved, type TidyMoveInput } from "./tidy/move";
import type { Entry } from "./tidy/plan";
import { type FilesUndo, undoTidy } from "./undo";

export interface TidyInput { path?: string; by: TidyBy; olderThanDays?: number }
export interface TidyApplied {
  path: string; moved: number; bytes: number;
  folders: { folder: string; count: number; made: boolean }[];
  /** At most 20 of the files that could not be moved, and how many there are. */
  skipped: Skipped[]; skippedCount: number;
  text: string; undo?: FilesUndo;
}
export interface TidyUndone { path: string; putBack: number; left: Skipped[]; leftCount: number; foldersRemoved: number; foldersLeft: string[]; text: string;
  /** Only when `most` was given: how many are still to put back, and each file that went back, from where and to where. */
  more?: number; back?: { from: string; to: string }[] }
export type TidyActions = {
  "files.tidy.plan.v1": { input: TidyInput; output: TidyPlan };
  "files.tidy.apply.v1": { input: TidyInput & { expectedDigest?: string }; output: TidyApplied };
  "files.tidy.move.v1": { input: TidyMoveInput; output: TidyMoved };
  "files.tidy.undo.v1": { input: { id: string; most?: number }; output: TidyUndone };
  "files.large.v1": { input: { path?: string; minMb?: number; olderThanDays?: number; limit?: number } | undefined; output: { path: string; files: LargeFile[]; count: number; bytes: number; complete: boolean; text: string } };
};

/** Files' own ways to the disk and its storage (worker.ts), so a tidy moves a file as every other action does. */
export interface TidyHost {
  list(ctx: WorkerCtx, path: string): Promise<{ name: string; kind: string; size: number; mtime?: number | null }[]>;
  hostPath(path: string): string;
  /** A folder of the workspace that is not Trash and is there. */
  folder(ctx: WorkerCtx, input: unknown): Promise<string>;
  renameToFreeName(ctx: WorkerCtx, from: string, folder: string, name: string, kind: string): Promise<string>;
  /** Bookmarks, Recent and checkpoints follow. False when some could not. */
  retrack(ctx: WorkerCtx, moved: (path: string) => string): Promise<boolean>;
  isConflict(error: unknown): boolean;
  kv: {
    get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
    set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
    remove(ctx: WorkerCtx, key: string): Promise<unknown>;
    keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
  };
  skipped: ReadonlySet<string>;
}

export const TIDY_PREFIX = "files:tidy:";
export const TIDY_KEPT = 10;
export const TIDY_KEPT_MS = 30 * 24 * 60 * 60 * 1000;
export const TIDY_ID = /^tidy_[0-9a-f-]{36}$/;
/** What a tidy did: each file's old name, its folder, and its new name when it got another. `stayed`: those an Undo already left. */
export interface Kept { id: string; at: number; path: string; made: string[]; moves: [name: string, folder: string, as?: string][]; stayed?: Kept["moves"] }

export const coded = (code: "not_found" | "invalid_input" | "conflict", message: string) => Object.assign(new Error(message), { code });
export const why = (error: unknown) => {
  const message = (error as { message?: unknown } | null)?.message;
  if (typeof message !== "string" || !message) return "It could not be moved.";
  return /permission denied/i.test(message) ? "This computer does not let Files change what is in this folder." : diskWords(message);
};
const LARGE_LIMITS = { items: 20_000, depth: 24, ms: 8_000, at: 6 };

export const isKept = (value: Kept | null): value is Kept => !!value && typeof value.path === "string" && typeof value.at === "number"
  && Array.isArray(value.made) && Array.isArray(value.moves);

/** A folder moved: the same list with the tidied folder, and those its files went to, under the names they have now. Nothing when it was not about them. */
export function movedTidy(kept: Kept, moved: (path: string) => string): Kept | undefined {
  const path = moved(kept.path);
  // What went out of the tidied folder is named as before: an Undo says that it is no longer there.
  const place = (folder: string) => { const to = moved(joinPath(kept.path, folder)); return !path ? to : to.startsWith(`${path}/`) ? to.slice(path.length + 1) : folder; };
  const follow = (moves: Kept["moves"]) => moves.map(([name, folder, ...as]): Kept["moves"][number] => [name, place(folder), ...as]);
  const next: Kept = { ...kept, path, made: kept.made.map(place), moves: follow(kept.moves), ...(kept.stayed ? { stayed: follow(kept.stayed) } : {}) };
  return JSON.stringify(next) === JSON.stringify(kept) ? undefined : next;
}

export function tidyActions(host: TidyHost) {
  const entriesOf = async (ctx: WorkerCtx, path: string): Promise<Entry[]> => (await host.list(ctx, path)).map((entry) => ({
    path: joinPath(path, entry.name), name: entry.name, kind: entry.kind, size: entry.size, mtime: entry.mtime ?? null,
    hidden: entry.name.startsWith("."), blocked: entry.name.includes("\\") || pathSafety(joinPath(path, entry.name)).blocked,
  }));
  /** Everything directly in `path`, or a refusal when its files are not to be moved. */
  const look = async (ctx: WorkerCtx, path: string): Promise<Entry[]> => {
    const above: string[] = [];
    for (let at = path; at;) { at = parentPath(at); above.push(at); }
    const [entries, over] = await Promise.all([
      entriesOf(ctx, path),
      // A folder above that cannot be read says nothing about this one.
      Promise.all(above.map(async (folder) => ({ path: folder, names: (await host.list(ctx, folder).catch(() => [])).map((entry) => entry.name) }))),
    ]);
    const refusal = tidyRefusal(path, entries, over);
    if (refusal) throw coded("invalid_input", refusal);
    return entries;
  };
  const ready = async (ctx: WorkerCtx, input: TidyInput | undefined) => {
    const by = checkBy(input?.by), olderThanDays = checkNumber(input?.olderThanDays, "olderThanDays");
    const path = await host.folder(ctx, input?.path ?? ""), entries = await look(ctx, path);
    const ask: TidyAsk = { path, by, ...(olderThanDays ? { olderThanDays } : {}) };
    return { path, entries, ...tidyPlan(ask, entries, Date.now(), contentHash) };
  };
  const namesIn = async (ctx: WorkerCtx, folder: string) => (await host.list(ctx, folder).catch(() => [])).map((entry) => entry.name);
  const prune = async (ctx: WorkerCtx) => {
    const rows = await Promise.all((await host.kv.keys(ctx, TIDY_PREFIX)).map(async (key) => ({ key, at: (await host.kv.get<Kept>(ctx, key))?.at ?? 0 })));
    const past = rows.sort((a, b) => b.at - a.at).filter((row, index) => index >= TIDY_KEPT || Date.now() - row.at > TIDY_KEPT_MS);
    for (const row of past) await host.kv.remove(ctx, row.key);
  };

  return {
    async "files.tidy.plan.v1"(input: TidyInput, ctx: WorkerCtx): Promise<TidyPlan> {
      return (await ready(ctx, input)).plan;
    },

    async "files.tidy.apply.v1"(input: TidyInput & { expectedDigest?: string }, ctx: WorkerCtx): Promise<TidyApplied> {
      const { path, plan, moves } = await ready(ctx, input);
      if (input.expectedDigest !== undefined && input.expectedDigest !== plan.digest) throw coded("conflict", "The folder changed since you looked at the plan, so nothing was moved. Look at the plan again.");
      if (!moves.length) return { path, moved: 0, bytes: 0, folders: [], skipped: [], skippedCount: 0, text: plan.text };

      // Every name is settled first: which folders are new, and what a file whose name is taken there will be called.
      const folders = plan.groups.map((group) => group.folder);
      const tops = [...new Set(folders.map((folder) => folder.split("/")[0] ?? folder))];
      const here = new Set(await namesIn(ctx, path)), taken = new Map<string, Set<string>>(), missing: string[] = [];
      for (const top of tops) {
        const held = new Set(here.has(top) ? await namesIn(ctx, joinPath(path, top)) : []);
        if (!here.has(top)) missing.push(top);
        for (const folder of folders) {
          if (folder === top) taken.set(folder, held);
          else if (folder.startsWith(`${top}/`)) {
            const there = held.has(folder.slice(top.length + 1));
            if (!there) missing.push(folder);
            taken.set(folder, new Set(there ? await namesIn(ctx, joinPath(path, folder)) : []));
          }
        }
      }
      const steps = moves.map((move) => {
        const names = taken.get(move.folder) ?? new Set<string>(), as = nextFreeName(move.name, names);
        names.add(as);
        return { ...move, as };
      });
      const id = `tidy_${crypto.randomUUID()}`, key = TIDY_PREFIX + id;
      const keep = (made: string[], done: typeof steps): Kept => ({ id, at: Date.now(), path, made, moves: done.map((step) => step.as === step.name ? [step.name, step.folder] : [step.name, step.folder, step.as]) });
      // Kept before anything moves. When it cannot be kept, nothing moves.
      await host.kv.set(ctx, key, keep(missing, steps));

      const made: string[] = [], shut = new Map<string, string>(), done: typeof steps = [], skipped: Skipped[] = [];
      for (const folder of missing) {
        const parent = shut.get(folder.split("/")[0] ?? "");
        if (parent) { shut.set(folder, parent); continue; }
        try { if ((await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(joinPath(path, folder)), recursive: false }))?.created === true) made.push(folder); }
        catch (error) { shut.set(folder, `The folder could not be made. ${why(error)}`); }
      }
      for (const step of steps) {
        const closed = shut.get(step.folder), from = joinPath(path, step.name), folder = joinPath(path, step.folder);
        if (closed) { skipped.push({ name: step.name, reason: closed }); continue; }
        try {
          try { await ctx.cap("host.fs", "rename", { path: host.hostPath(from), to: host.hostPath(joinPath(folder, step.as)) }); }
          catch (error) {
            if (!host.isConflict(error)) throw error;
            // Something took that name since: the next free one, as for a single move.
            const to = await host.renameToFreeName(ctx, from, folder, step.name, "file");
            step.as = to.slice(folder.length + 1);
          }
          done.push(step);
        } catch (error) { skipped.push({ name: step.name, reason: why(error) }); }
      }
      // A folder that no file reached goes again.
      const unused = made.filter((folder) => !done.some((step) => step.folder === folder || step.folder.startsWith(`${folder}/`))).reverse();
      for (const folder of unused) await ctx.cap("host.fs", "remove", { path: host.hostPath(joinPath(path, folder)) }).then(() => made.splice(made.indexOf(folder), 1), () => undefined);

      // The files are where they are now: what follows may fail without making that untrue. The list kept first still holds.
      try { if (done.length) await host.kv.set(ctx, key, keep(made, done)); else await host.kv.remove(ctx, key); await prune(ctx); } catch { /* The first list stands. */ }
      const now = new Map(done.map((step) => [joinPath(path, step.name), joinPath(path, `${step.folder}/${step.as}`)]));
      const tracked = !done.length || await host.retrack(ctx, (at) => now.get(at) ?? at);
      return {
        path, moved: done.length, bytes: done.reduce((n, step) => n + step.bytes, 0),
        folders: plan.groups.map(({ folder }) => ({ folder, count: done.filter((step) => step.folder === folder).length, made: made.includes(folder) })).filter((group) => group.count),
        skipped: skipped.slice(0, LISTED), skippedCount: skipped.length,
        text: appliedText(path, done satisfies TidyMove[], done.filter((step) => step.as !== step.name).length, skipped, skipped.length, plan.left, !tracked),
        ...(done.length ? { undo: undoTidy(id, path, done.length) } : {}),
      };
    },

    "files.tidy.move.v1": (input: TidyMoveInput, ctx: WorkerCtx) => tidyMove(host, { look, namesIn, prune }, input, ctx),

    async "files.tidy.undo.v1"(input: { id: string; most?: number }, ctx: WorkerCtx): Promise<TidyUndone> {
      const gone = () => coded("not_found", `This tidy can no longer be undone. Files keeps the newest ${TIDY_KEPT} for 30 days.`);
      if (typeof input?.id !== "string" || !TIDY_ID.test(input.id)) throw gone();
      const key = TIDY_PREFIX + input.id, kept = await host.kv.get<Kept>(ctx, key);
      if (!isKept(kept)) throw gone();
      if (Date.now() - kept.at > TIDY_KEPT_MS) { await host.kv.remove(ctx, key); throw gone(); }
      // A part at a time, the newest move first: what one part leaves is set aside, so the next part goes on from there.
      const most = Math.floor(checkNumber(input.most, "most") ?? 0), aside = kept.stayed ?? [];
      const all = !most ? [...aside, ...kept.moves] : kept.moves.length ? kept.moves : aside, cut = most ? Math.max(0, all.length - most) : 0;
      const rest = all.slice(0, cut), part = all.slice(cut), path = await host.folder(ctx, kept.path);
      const inside = new Map<string, Set<string>>(), here = new Set(await namesIn(ctx, path));
      for (const folder of new Set([...part.map((move) => move[1]), ...(rest.length ? [] : kept.made)])) inside.set(folder, new Set((await host.list(ctx, joinPath(path, folder)).catch(() => [])).map((entry) => entry.name)));

      const back = new Map<string, string>(), left: Skipped[] = [], still: Kept["moves"] = [];
      for (const move of [...part].reverse()) {
        const [name, folder, as = name] = move;
        const stay = (reason: string) => { left.push({ name, reason }); still.unshift(move); };
        // The names are Files' own, but they are still checked like any other path before they are used.
        if (![name, as].every((leaf) => leaf && !/[\\/\0]/.test(leaf) && leaf !== "..") || pathSafety(joinPath(path, `${folder}/${as}`)).blocked || folder.split("/").includes("..")) continue;
        if (!inside.get(folder)?.has(as)) { if (!here.has(name)) left.push({ name, reason: GONE }); continue; }
        if (here.has(name)) { stay(NAME_USED); continue; }
        const from = joinPath(path, `${folder}/${as}`), to = joinPath(path, name);
        try { await ctx.cap("host.fs", "rename", { path: host.hostPath(from), to: host.hostPath(to) }); back.set(from, to); here.add(name); }
        catch (error) { stay(host.isConflict(error) ? NAME_USED : why(error)); }
      }
      // Only a folder the tidy made, and only an empty one: without `recursive` the host refuses any other.
      let removed = 0;
      const foldersLeft: string[] = [];
      for (const folder of rest.length ? [] : [...kept.made].reverse()) {
        if (!folder || folder.split("/").some((part) => !part || part === "..") || (!inside.get(folder)?.size && !here.has(folder.split("/")[0] ?? ""))) continue;
        try { await ctx.cap("host.fs", "remove", { path: host.hostPath(joinPath(path, folder)) }); removed++; }
        catch { if ((await host.list(ctx, joinPath(path, folder)).then(() => true, () => false))) foldersLeft.unshift(folder); }
      }
      // Files whose old name is taken can be put back later; nothing else is kept.
      const { stayed: _, ...was } = kept, held = most && kept.moves.length ? [...still, ...aside] : still;
      if (rest.length) await host.kv.set(ctx, key, { ...was, moves: rest, ...(held.length ? { stayed: held } : {}) });
      else if (held.length) await host.kv.set(ctx, key, { ...was, made: foldersLeft, moves: held });
      else await host.kv.remove(ctx, key);
      const tracked = !back.size || await host.retrack(ctx, (at) => back.get(at) ?? at);
      return { path, putBack: back.size, left: most ? left : left.slice(0, LISTED), leftCount: left.length, foldersRemoved: removed, foldersLeft, text: undoneText(path, back.size, left, left.length, removed, foldersLeft, !tracked),
        ...(most ? { more: rest.length, back: [...back].map(([from, to]) => ({ from, to })) } : {}) };
    },

    async "files.large.v1"(input: { path?: string; minMb?: number; olderThanDays?: number; limit?: number } | undefined, ctx: WorkerCtx) {
      const minMb = checkNumber(input?.minMb, "minMb"), olderThanDays = checkNumber(input?.olderThanDays, "olderThanDays"), most = checkNumber(input?.limit, "limit");
      const path = await host.folder(ctx, input?.path ?? "");
      const changed = new Map<string, number | null>();
      const seen = await walk(path, {
        stopped: () => false,
        list: async (folder) => ({
          entries: (await entriesOf(ctx, folder)).filter((entry) => entry.path !== TRASH_DIR && !isKeptDir(entry.path)).map((entry) => {
            if (entry.kind === "file") changed.set(entry.path, entry.mtime ?? null);
            return { path: entry.path, name: entry.name, kind: entry.kind, size: entry.size, hidden: !!entry.hidden || (entry.kind === "dir" && host.skipped.has(entry.name)), blocked: !!entry.blocked };
          }),
        }),
      }, LARGE_LIMITS);
      const all = seen.files.map((file) => ({ path: file.path, name: file.path.slice(file.path.lastIndexOf("/") + 1), bytes: file.size, modifiedAt: changed.get(file.path) ?? null }));
      const complete = seen.ended === "all" && !seen.unread.length;
      const ask = { path, limit: Math.min(100, Math.max(1, Math.floor(most ?? 20))), ...(minMb ? { minMb } : {}), ...(olderThanDays ? { olderThanDays } : {}) };
      return { path, complete, ...largeFiles(ask, all, complete, Date.now()) };
    },
  };
}
