// files.page.keep.v1: the files a person picked on a web page, kept in one folder (the Browser's lab "Save what's on this page"). One
// call per file, or per part of a large one, all of one save under one id, so that one files.write.many.undo.v1 takes the whole save
// away. It only ever makes new files: a name that is taken gets a number.
//
// The bytes come from a web page, so what may be asked for is small: only the Browser asks, the folder is one name at the top of the
// workspace, and a name with a path in it, one that cannot be seen, or one Files keeps closed is refused.
//
// files.phone.keep.v1 is the same for a file a person sends from their paired phone (Remote), in parts too: only the person asks.
import type { WorkerCtx } from "@mini/sdk/worker";
import { contentHash, nextFreeName } from "./core";
import { bytesOf, firstBytes } from "./pictures/keep";
import { joinPath, requireLeafName } from "./policy";
import { type FilesUndo, undoWriteMany } from "./undo";
import { isManyId, MANY_PREFIX, STATE_MARK, type Kept, type WriteManyHost } from "./writeMany";
import { isJunk, keyOf, safePath } from "./zip/paths";

/** The only app that may ask. An agent, a script or another app has files.write.v1, which writes text a person can read. */
export const PAGE_KEEPER = "dev.mini.browser";
/** One call carries at most this much of a file. */
export const PART_BYTES = 8 * 1024 * 1024;
/** One save makes at most this many files. */
export const PAGE_FILES = 600;
const PART = /^\.saving-[0-9a-f-]{36}$/;

export interface PageFileInput {
  /** The save this belongs to, as the first call answered it. */
  id?: string;
  /** First call: the folder at the top of the workspace. `fresh`: a new one, numbered when the name is taken. */
  folder?: string; fresh?: boolean;
  name?: string;
  /** Plain base64. */
  data?: string;
  /** The unfinished file this goes on with, and whether more of it follows. */
  part?: string; more?: boolean;
  /** Forget the unfinished file. */
  drop?: boolean;
}
export interface PageFileKept { id: string; folder: string; part?: string; path?: string; name?: string; bytes?: number; undo?: FilesUndo }
export type PageFileActions = { "files.page.keep.v1": { input: PageFileInput; output: PageFileKept }; "files.phone.keep.v1": { input: PageFileInput; output: PageFileKept } };

const coded = (code: "not_found" | "invalid_input" | "conflict" | "forbidden", message: string) => Object.assign(new Error(message), { code });

/** One name this computer can keep, or a refusal in words. */
function plainName(input: unknown): string {
  const name = requireLeafName(input), safe = safePath(name, "windows");
  if ("why" in safe) throw coded("invalid_input", `“${name.slice(0, 80)}”: ${safe.why}`);
  if (safe.path !== name.normalize("NFC") || isJunk(name) || name.startsWith(".")) throw coded("invalid_input", `Files can’t keep something named “${safe.path.slice(0, 80)}”. Choose another name.`);
  return safe.path;
}

export function pageFileActions(host: Pick<WriteManyHost, "stat" | "list" | "read" | "hostPath" | "outsideTrash" | "kv"> & { state(ctx: WorkerCtx, path: string): Promise<string | undefined>; prune(ctx: WorkerCtx): Promise<void> }) {
  const begin = async (ctx: WorkerCtx, input: PageFileInput): Promise<Kept> => {
    let folder = plainName(input.folder);
    const there = (await host.list(ctx, "")).map((entry) => entry.name);
    // The folder as it is spelled on the disk, which may not tell capitals apart.
    const same = there.find((name) => keyOf(name) === keyOf(folder));
    if (input.fresh) folder = nextFreeName(folder, there, "dir"); else if (same) folder = same;
    folder = host.outsideTrash(folder);
    const now = await host.stat(ctx, folder);
    if (now.exists && now.kind !== "dir") throw coded("conflict", `“${folder}” is a file, so nothing can be saved in it. Choose another name.`);
    const id = `many_${crypto.randomUUID()}`, kept: Kept = { id, at: Date.now(), folder, made: now.exists ? [] : [folder], files: [] };
    await host.kv.set(ctx, MANY_PREFIX + id, kept);
    if (!now.exists && (await ctx.cap<{ created?: boolean }>("host.fs", "mkdir", { path: host.hostPath(folder), recursive: false }))?.created === false) {
      // Made by something else in the meantime: it is not this save's to take away.
      kept.made = [];
      await host.kv.set(ctx, MANY_PREFIX + id, kept);
    }
    await host.prune(ctx).catch(() => undefined);
    return kept;
  };

  const asker = (ctx: WorkerCtx) => ctx.actor as { kind?: string; appId?: string } | undefined;
  return {
    async "files.page.keep.v1"(input: PageFileInput, ctx: WorkerCtx): Promise<PageFileKept> {
      if (asker(ctx)?.kind !== "app" || asker(ctx)?.appId !== PAGE_KEEPER) throw coded("forbidden", "Only the Browser can do this, when a person saves files from a page.");
      return keep(input, ctx);
    },
    async "files.phone.keep.v1"(input: PageFileInput, ctx: WorkerCtx): Promise<PageFileKept> {
      if (asker(ctx)?.kind !== "user" || ctx.task) throw coded("forbidden", "Only a person can do this, from their phone.");
      return keep(input, ctx);
    },
  };

  async function keep(input: PageFileInput, ctx: WorkerCtx): Promise<PageFileKept> {
    const data: unknown = input?.data;
    const name = input?.drop ? "" : plainName(input?.name);
    if (!input?.drop) {
      // A file that has all its parts already is closed with a call that brings nothing more.
      const ends = data === "" && !!input?.part && !input.more;
      if (typeof data !== "string" || (!ends && (!data || data.length % 4 || !firstBytes(data, 3)))) throw coded("invalid_input", "This file arrived damaged, so it was not saved.");
      if (bytesOf(data) > PART_BYTES) throw coded("invalid_input", "That is more of a file than fits in one call.");
    }
    if (input?.id !== undefined && !isManyId(input.id)) throw coded("invalid_input", "This save is not known.");
    const kept = input?.id ? await host.kv.get<Kept>(ctx, MANY_PREFIX + input.id) : input?.drop ? null : await begin(ctx, input);
    if (!kept) throw coded("not_found", "This save is over.");
    const { id } = kept, folder = host.outsideTrash(kept.folder), at = (leaf: string) => host.hostPath(joinPath(folder, leaf));
    if (kept.files.length >= PAGE_FILES) throw coded("invalid_input", `One save holds at most ${PAGE_FILES} files.`);
    if (input.part !== undefined && (typeof input.part !== "string" || !PART.test(input.part))) throw coded("invalid_input", "This file is not known.");
    if (input.drop) { if (input.part) await ctx.cap("host.fs", "remove", { path: at(input.part) }).catch(() => undefined); return { id, folder }; }

    let part = input.part;
    if (part && data) await ctx.cap("host.fs", "write", { path: at(part), content: data, encoding: "base64", append: true });
    else if (!part && input.more) { part = `.saving-${crypto.randomUUID()}`; await ctx.cap("host.fs", "create", { path: at(part), content: data, encoding: "base64" }); }
    if (input.more) return { id, folder, part };

    for (let attempt = 0; ; attempt++) {
      const free = nextFreeName(name, (await host.list(ctx, folder)).map((entry) => entry.name)), path = joinPath(folder, free);
      try {
        // Neither replaces a file that is there.
        if (part) await ctx.cap("host.fs", "rename", { path: at(part), to: at(free) });
        else await ctx.cap("host.fs", "create", { path: at(free), content: data, encoding: "base64" });
      } catch (error) {
        if (attempt >= 4 || !(await host.stat(ctx, path)).exists) throw error;
        continue;
      }
      const now = await host.stat(ctx, path);
      // The note beside the files is known by its words, so it is the same note again once what was added to it is taken back.
      const words = /\.md$/i.test(free) && (now.size ?? 0) < 256 * 1024 ? await host.read(ctx, path).then((r) => contentHash(r.content), () => undefined) : undefined;
      kept.files.push([free, words ?? STATE_MARK + ((await host.state(ctx, path)) ?? "")]); kept.at = Date.now();
      await host.kv.set(ctx, MANY_PREFIX + id, kept);
      return { id, folder, path, name: free, bytes: now.size ?? 0, undo: undoWriteMany(id, folder, kept.files.map(([leaf]) => leaf)) };
    }
  }
}
