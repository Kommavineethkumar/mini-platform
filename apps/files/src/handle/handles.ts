// Which file or folder each handle (ref.ts) stands for, kept in Files' own storage, per workspace, on this device. The list follows a
// rename, a move, a tidy and their undos as the bookmarks do (`retrackAll` in worker.ts), and an item in Trash keeps its handle
// until it is put back.
//
// Both actions are for Files' own view and the person. Where a handle leads is a path, and an agent with a handle could leave a
// pointer to a file somewhere nobody asked for one, so an agent, any call in its run and every other app is refused.
import type { WorkerCtx } from "@mini/sdk/worker";
import { fileRef, MAKE_KEY } from "./ref";

export const HANDLE_PREFIX = "files:handle:";
/** The most kept for one workspace. The ones given out longest ago go first; their links then say the file is not here. */
export const HANDLES_KEPT = 1000;

/** `trash`: the id of the Trash item that holds it. `path` is then where it was. */
interface Handle { path: string; at: number; trash?: string }
interface Row extends Handle { ref: string }

export type Found =
  | { state: "here"; path: string; kind: "file" | "dir" }
  | { state: "trash"; name: string }
  /** Made on another computer, forgotten, or the file is gone: said without saying which. */
  | { state: "unknown" };
export type HandleActions = {
  "files.handle.v1": { input: { path: string }; output: { ref: string } };
  "files.handle.find.v1": { input: { ref: string } | { path: string }; output: { found?: Found; /** The handle of `path`, when it was given one. */ ref?: string } };
};

/** What this needs of worker.ts. */
export interface HandleHost {
  /** A path a person may name: inside the workspace, not blocked, not the workspace folder, not in Trash. */
  itemPath(input: unknown): string;
  stat(ctx: WorkerCtx, path: string): Promise<{ exists?: boolean; kind?: string }>;
  /** Whether a Trash item is still there. */
  inTrash(ctx: WorkerCtx, id: string): Promise<boolean>;
  kv: {
    get<T>(ctx: WorkerCtx, key: string): Promise<T | null>;
    set(ctx: WorkerCtx, key: string, value: unknown): Promise<unknown>;
    remove(ctx: WorkerCtx, key: string): Promise<unknown>;
    keys(ctx: WorkerCtx, prefix: string): Promise<string[]>;
  };
}

/** Files' own view, as the host verified it, and the person, with no agent run behind the call. */
export const mayAsk = (actor: { kind?: string; appId?: string } | undefined, task: unknown): boolean =>
  !(typeof task === "string" && task) && (actor?.kind === "user" || (actor?.kind === "app" && actor.appId === "dev.mini.files"));

const REFUSED = "Only Files itself and the person can use the links to files.";
const coded = (code: "forbidden" | "not_found" | "invalid_input", message: string) => Object.assign(new Error(message), { code });
const isHandle = (v: unknown): v is Handle => typeof v === "object" && v !== null && typeof (v as Handle).path === "string" && !!(v as Handle).path && typeof (v as Handle).at === "number";
const under = (path: string, top: string): boolean => path === top || path.startsWith(`${top}/`);
const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** 64 random bits, out of the parts of a version 4 id that are all random. */
export const newFileRef = (uuid = crypto.randomUUID()): string => { const hex = uuid.replace(/-/g, ""); return `f_${hex.slice(0, 12)}${hex.slice(-4)}`; };

export function handles(host: HandleHost) {
  const rows = async (ctx: WorkerCtx): Promise<Row[]> => {
    let kept: { key: string; value: unknown }[] | undefined;
    try { kept = (await ctx.cap<{ entries?: { key: string; value: unknown }[] } | null>("storage.kv", "getPrefix", { prefix: HANDLE_PREFIX }))?.entries; } catch { /* a host without it: one by one */ }
    if (!Array.isArray(kept)) kept = await Promise.all((await host.kv.keys(ctx, HANDLE_PREFIX)).map(async (key) => ({ key, value: await host.kv.get<unknown>(ctx, key) })));
    return kept.flatMap(({ key, value }) => { const ref = fileRef(key.slice(HANDLE_PREFIX.length)); return ref && isHandle(value) ? [{ ref, ...value }] : []; });
  };
  const keep = (ctx: WorkerCtx, { ref, ...handle }: Row) => host.kv.set(ctx, HANDLE_PREFIX + ref, handle);

  return {
    /** The writes that take the handles along with what moved. Not for what is in Trash: its place there is Trash's to say. */
    async moved(ctx: WorkerCtx, to: (path: string) => string): Promise<Promise<unknown>[]> {
      return (await rows(ctx)).filter((row) => !row.trash && to(row.path) !== row.path).map((row) => keep(ctx, { ...row, path: to(row.path) }));
    },
    /** `from`, and all it holds, went to Trash as item `id`. A failure loses a way back, never the file, so nothing is thrown. */
    async trashed(ctx: WorkerCtx, from: string, id: string): Promise<void> {
      try { await Promise.all((await rows(ctx)).filter((row) => !row.trash && under(row.path, from)).map((row) => keep(ctx, { ...row, trash: id }))); } catch { /* as above */ }
    },
    /** Item `id` came back out of Trash to `to`, which is another name when `from` was taken. */
    async restored(ctx: WorkerCtx, from: string, id: string, to: string): Promise<void> {
      try {
        await Promise.all((await rows(ctx)).filter((row) => row.trash === id).map(({ trash: _trash, ...row }) => keep(ctx, { ...row, path: to + row.path.slice(from.length) })));
      } catch { /* as above */ }
    },

    actions: {
      async "files.handle.v1"(input: { path: string }, ctx: WorkerCtx) {
        if (!mayAsk(ctx.actor, ctx.task)) throw coded("forbidden", REFUSED);
        if ((ctx.settings as Record<string, unknown> | undefined)?.[MAKE_KEY] !== true) throw coded("forbidden", "Links to files are off. Turn on “Make something from a file” in Settings › Advanced › Labs first.");
        const path = host.itemPath(input?.path), there = await host.stat(ctx, path);
        if (!there.exists) throw coded("not_found", `${path} no longer exists.`);
        const all = await rows(ctx), had = all.find((row) => !row.trash && row.path === path), ref = had?.ref ?? newFileRef();
        await keep(ctx, { ref, path, at: Date.now() });
        if (!had && all.length >= HANDLES_KEPT) {
          const past = all.sort((a, b) => a.at - b.at).slice(0, all.length + 1 - HANDLES_KEPT);
          await Promise.all(past.map((row) => host.kv.remove(ctx, HANDLE_PREFIX + row.ref)));
        }
        return { ref };
      },

      /** Where a handle leads, or the handle of a file. The ones already given out keep working with the switch off. */
      async "files.handle.find.v1"(input: { ref: string } | { path: string }, ctx: WorkerCtx): Promise<{ found?: Found; ref?: string }> {
        if (!mayAsk(ctx.actor, ctx.task)) throw coded("forbidden", REFUSED);
        if (input && "path" in input) {
          const path = host.itemPath(input.path);
          const last = (await rows(ctx)).filter((row) => !row.trash && row.path === path).sort((a, b) => b.at - a.at)[0];
          return last ? { ref: last.ref } : {};
        }
        const ref = fileRef(input?.ref), row = ref ? await host.kv.get<unknown>(ctx, HANDLE_PREFIX + ref) : null;
        if (!isHandle(row)) return { found: { state: "unknown" } };
        if (row.trash) return { found: await host.inTrash(ctx, row.trash) ? { state: "trash", name: nameOf(row.path) } : { state: "unknown" } };
        // Kept by Files itself, but checked like any other path before it is used.
        let path: string;
        try { path = host.itemPath(row.path); } catch { return { found: { state: "unknown" } }; }
        const there = await host.stat(ctx, path);
        return { found: there.exists ? { state: "here", path, kind: there.kind === "dir" ? "dir" : "file" } : { state: "unknown" } };
      },
    },
  };
}
