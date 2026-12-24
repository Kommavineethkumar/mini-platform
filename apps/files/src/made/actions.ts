// files.made.keep.v1 and files.made.look.v1: a file another app made (a board as a picture or as slides, Canvas), kept in the
// workspace and later brought up to date in the same place.
//
// A new file never replaces anything: a taken name gets a number. `replace` names one file and the revision it had when it was
// written here, and only a file that still holds exactly those bytes is replaced, so nothing a person did to it since is lost;
// that is also why a replace needs no undo. Everything is written to a hidden file beside the real one first and one rename puts it
// in place (as Tables saves, apps/tables/src/disk.ts), so a full disk or a stop part way never leaves half a file. The host has no
// compare and replace, so the file's size and time are looked at once more right before the rename.
import type { WorkerCtx } from "@mini/sdk/worker";
import { nextFreeName } from "../core";
import { bytesOf } from "../pictures/keep";
import { joinPath, parentPath } from "../policy";
import { type FilesUndo, undoCopy } from "../undo";
import { isMadeRevision, isMadeType, madeKind, madeName, madeRevision, madeTypeOf, MAX_MADE_BYTES, notThatKind, revisionBytes, TOO_LARGE, type MadeType } from "./keep";

export interface MadeInput { name: string; mediaType: MadeType; data: string; replace?: { path: string; revision: string } }
export interface MadeKept { path: string; name: string; bytes: number; revision: string; replaced: boolean; undo?: FilesUndo }
export interface MadeLook { path: string; exists: boolean; revision?: string }
export type MadeActions = {
  "files.made.keep.v1": { input: MadeInput; output: MadeKept };
  "files.made.look.v1": { input: { path: string }; output: MadeLook };
};

interface Meta { exists?: boolean; kind?: string; size?: number; mtime?: number | null; readonly?: boolean }
/** Files' own ways to the disk (worker.ts). */
export interface MadeHost {
  stat(ctx: WorkerCtx, path: string): Promise<Meta>;
  list(ctx: WorkerCtx, path: string): Promise<{ name: string }[]>;
  hostPath(path: string): string;
  /** A path outside Trash that is not blocked. */
  outsideTrash(input: unknown): string;
  recent(ctx: WorkerCtx, path: string, bytes: number): Promise<void>;
  /** What an item is like now, for an undo that leaves it alone once it changed. */
  state(ctx: WorkerCtx, path: string): Promise<string | undefined>;
  isConflict(error: unknown): boolean;
}

const coded = (code: "not_found" | "invalid_input" | "conflict", message: string) => Object.assign(new Error(message), { code });
const leafOf = (path: string) => path.split("/").at(-1) ?? path;

export function madeActions(host: MadeHost) {
  const read = async (ctx: WorkerCtx, path: string) => (await ctx.cap<{ content: string }>("host.fs", "read", { path: host.hostPath(path), encoding: "base64" })).content;
  /** The whole of `data` in a hidden file in `folder`. Nothing is left behind when it fails. */
  const writeBeside = async (ctx: WorkerCtx, folder: string, data: string): Promise<string> => {
    const temp = joinPath(folder, `.mini-made-${crypto.randomUUID()}.tmp`);
    try {
      // The host decodes all of it before it makes the file.
      await ctx.cap("host.fs", "create", { path: host.hostPath(temp), content: data, encoding: "base64" });
      if ((await host.stat(ctx, temp)).size !== bytesOf(data)) throw new Error("Not all of the file could be written, so nothing was changed.");
      return temp;
    } catch (error) {
      await sweep(ctx, temp);
      const failure = error as { code?: unknown; message?: unknown } | null;
      if (failure?.code === "invalid_input" && /base64/i.test(String(failure.message))) throw coded("invalid_input", "This file arrived damaged, so it was not kept.");
      throw error;
    }
  };
  const sweep = (ctx: WorkerCtx, temp: string) => ctx.cap("host.fs", "remove", { path: host.hostPath(temp) }).catch(() => { /* it was never made, or the folder cannot be reached */ });

  const replaceIn = async (ctx: WorkerCtx, asked: { path?: unknown; revision?: unknown }, type: MadeType, data: string): Promise<MadeKept> => {
    const path = host.outsideTrash(asked.path), name = leafOf(path), revision = asked.revision;
    if (madeTypeOf(path) !== type) throw coded("invalid_input", `Only a .${madeKind(type).extension} file can be replaced with this one.`);
    if (!isMadeRevision(revision)) throw coded("invalid_input", "“replace” must say which file as { path, revision }.");
    const changed = () => coded("conflict", `“${name}” was changed since it was saved, so it was left as it is.`);
    const before = await host.stat(ctx, path);
    if (!before.exists) throw coded("not_found", `“${name}” is no longer there.`);
    // A rename would take the place of a link, not of the file it leads to.
    if (before.kind !== "file") throw coded("conflict", `“${name}” is no longer a file, so it was left as it is.`);
    if (before.readonly) throw coded("conflict", `“${name}” is locked, so it was left as it is.`);
    if (before.size !== revisionBytes(revision) || madeRevision(await read(ctx, path)) !== revision) throw changed();
    const done = { path, name, bytes: bytesOf(data), revision: madeRevision(data), replaced: true };
    if (done.revision === revision) return done;
    const temp = await writeBeside(ctx, parentPath(path), data);
    try {
      const now = await host.stat(ctx, path);
      if (!now.exists || now.kind !== "file" || now.size !== before.size || now.mtime !== before.mtime) throw changed();
      await ctx.cap("host.fs", "rename", { path: host.hostPath(temp), to: host.hostPath(path), overwrite: true });
    } catch (error) { await sweep(ctx, temp); throw error; }
    await host.recent(ctx, path, done.bytes);
    return done;
  };

  const keepNew = async (ctx: WorkerCtx, asked: string, type: MadeType, data: string): Promise<MadeKept> => {
    const { folder } = madeKind(type), there = await host.stat(ctx, folder);
    if (there.exists && there.kind !== "dir") throw coded("conflict", `These files are kept in a folder named ${folder}, but this workspace has a file with that name. Rename the file first.`);
    if (!there.exists) await ctx.cap("host.fs", "mkdir", { path: host.hostPath(folder), recursive: true });
    const wanted = madeName(asked, type), temp = await writeBeside(ctx, folder, data);
    try {
      for (let attempt = 0; ; attempt++) {
        const name = nextFreeName(wanted, (await host.list(ctx, folder)).map((e) => e.name)), path = host.outsideTrash(joinPath(folder, name));
        try { await ctx.cap("host.fs", "rename", { path: host.hostPath(temp), to: host.hostPath(path) }); }
        catch (error) {
          // Something took the name first: the rename replaced nothing, so try the next one.
          if (!host.isConflict(error) || attempt >= 4) throw error;
          continue;
        }
        const bytes = bytesOf(data);
        await host.recent(ctx, path, bytes);
        const state = await host.state(ctx, path).catch(() => undefined);
        return { path, name, bytes, revision: madeRevision(data), replaced: false, ...(state ? { undo: undoCopy(path, state) } : {}) };
      }
    } catch (error) { await sweep(ctx, temp); throw error; }
  };

  return {
    async "files.made.keep.v1"(input: MadeInput, ctx: WorkerCtx): Promise<MadeKept> {
      const type: unknown = input?.mediaType, data: unknown = input?.data, replace: unknown = input?.replace;
      if (typeof input?.name !== "string") throw coded("invalid_input", "Give the file a name.");
      if (!isMadeType(type)) throw coded("invalid_input", "Files keeps a PNG picture or a PowerPoint file here. This is another kind of file.");
      if (typeof data !== "string" || !data) throw coded("invalid_input", "There is no file to keep.");
      if (bytesOf(data) > MAX_MADE_BYTES) throw coded("invalid_input", TOO_LARGE);
      if (data.length % 4) throw coded("invalid_input", "This file arrived damaged, so it was not kept.");
      const why = notThatKind(data, type);
      if (why) throw coded("invalid_input", why);
      if (replace === undefined) return keepNew(ctx, input.name, type, data);
      if (!replace || typeof replace !== "object") throw coded("invalid_input", "“replace” must say which file as { path, revision }.");
      return replaceIn(ctx, replace, type, data);
    },

    async "files.made.look.v1"(input: { path: string }, ctx: WorkerCtx): Promise<MadeLook> {
      const path = host.outsideTrash(input?.path);
      if (!madeTypeOf(path)) throw coded("invalid_input", "Name a .png or .pptx file to look at.");
      const meta = await host.stat(ctx, path);
      if (!meta.exists || meta.kind !== "file") return { path, exists: false };
      // One this large was never written here, so there is no revision it could match.
      if ((meta.size ?? 0) > MAX_MADE_BYTES) return { path, exists: true };
      return { path, exists: true, revision: madeRevision(await read(ctx, path)) };
    },
  };
}
