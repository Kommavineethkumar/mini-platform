// Headless file access for agents, the CLI and other apps. Everything goes through host.fs, which confines paths to the workspace.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { relPath, toHostPath } from "./paths";
import { isNoWorkspaceError, projectWidget, scanChanged, type FsListEntry } from "./widgets";
import { readSession, sessionKey } from "./session";
import { madeKey, readMade, withMade } from "./place";
import { KIN_SOURCE_FIELD, kinSourceOf } from "@mini/types";

export interface RecentFile { path: string; active?: boolean; line?: number; exists?: boolean }

export type EditorActions = {
  "editor.read.v1": { input: { path: string; maxBytes?: number }; output: { path: string; content: string; size: number } };
  "editor.write.v1": { input: { path: string; content: string; createDirs?: boolean; kinFrom?: string }; output: { path: string; bytes: number } };
  "editor.files.recent.v1": { input: { path?: string } | undefined; output: { workspace: string; files: RecentFile[] } };
  "editor.widget.project.v1": { input: Record<string, never>; output: ReturnType<typeof projectWidget> };
};

const DEFAULT_MAX = 1_000_000;
const HARD_MAX = 5_000_000;
const APP_ID = "dev.mini.editor";

/**
 * The chat a file an agent run creates was made by (Kin `made`): only when the host delivered the call from an agent run
 * (`actor.kind === "agent"`, with the app the host stamped) and `kinFrom` named an entry id of that app. Mini's Agent fills
 * it in from its guard with the run's own chat, never from what the model wrote; the app is never taken from the data. A
 * person, another app or the Editor itself names none, and an id the host's rule refuses is dropped, so a write never fails
 * over it. The same rule as Notes' `makerOf` (apps/notes/src/worker.ts).
 */
export function makerOf(kinFrom: unknown, actor: unknown): { appId: string; id: string } | undefined {
  const a = actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (a?.kind !== "agent" || typeof a.appId !== "string" || a.appId.trim() === APP_ID || typeof kinFrom !== "string") return undefined;
  const link = kinSourceOf({ [KIN_SOURCE_FIELD]: { id: kinFrom, appId: a.appId } });
  return link?.appId ? { appId: link.appId, id: link.id } : undefined;
}

/** Was `rel` in the folder before the write: false only when the host said it was not there; null when it could not tell. */
async function existedBefore(ctx: WorkerCtx, rel: string): Promise<boolean | null> {
  try { await ctx.cap("host.fs", "stat", { path: toHostPath(rel) }); return true; } catch (e) { return (e as { code?: unknown })?.code === "not_found" ? false : null; }
}

/**
 * Keep `maker` as the maker of the file `rel` this call created, in the Editor's own per-workspace key beside the places
 * (`madeKey`). A compare-and-swap, so two files a run writes at once both keep theirs. Never fails the write.
 */
async function keepMaker(ctx: WorkerCtx, rel: string, maker: { appId: string; id: string }): Promise<void> {
  const key = madeKey(ctx.context?.workspace ?? "");
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  try {
    for (let i = 0; i < 5; i++) {
      const cur = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
      const next = { v: 1, made: withMade(readMade(cur), rel, maker) };
      const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(cur), replacement: wrap(next) });
      if (r?.swapped) return;
    }
    ctx.log("maker not kept", rel);
  } catch (e) {
    ctx.log("maker not kept", rel, String((e as Error)?.message ?? e));
  }
}

export default defineWorker<EditorActions>({
  async "editor.read.v1"(input, ctx) {
    const rel = relPath(input?.path);
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    const max = Math.min(HARD_MAX, Math.max(1, Math.floor(Number(input.maxBytes ?? DEFAULT_MAX))));
    const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.kind === "dir") throw new Error(`${rel} is a folder, not a file`);
    if (typeof st?.size === "number" && st.size > max) throw new Error(`${rel} is ${st.size} bytes; the limit is ${max}. Pass a larger maxBytes (up to ${HARD_MAX}).`);
    const r = await ctx.cap<{ content: string }>("host.fs", "read", { path: toHostPath(rel) });
    return { path: rel, content: r.content, size: typeof st?.size === "number" ? st.size : r.content.length };
  },

  async "editor.write.v1"(input, ctx) {
    const rel = relPath(input?.path);
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    if (typeof input.content !== "string") throw new Error('"content" must be a string');
    if (input.content.length > HARD_MAX) throw new Error(`content is too large (max ${HARD_MAX} characters)`);
    // Kin `made`: only a file an agent run creates names the run's chat; writing over a file that was there never does.
    const maker = makerOf(input.kinFrom, ctx.actor);
    const existed = maker ? await existedBefore(ctx, rel) : null;
    await ctx.cap("host.fs", "write", { path: toHostPath(rel), content: input.content, ...(input.createDirs ? { createDirs: true } : {}) });
    ctx.log("wrote", rel);
    if (maker && existed === false) await keepMaker(ctx, rel, maker);
    return { path: rel, bytes: new TextEncoder().encode(input.content).length };
  },

  /**
   * The files the Editor has open in this workspace, read from the same per-workspace session the UI keeps (session.ts) in
   * storage.kv, which the host scopes to the calling workspace. Only file paths: draft tabs and their text are never kept
   * there. With `path` it answers only whether that file still exists, so a search result can be checked before it opens.
   */
  async "editor.files.recent.v1"(input, ctx) {
    const workspace = ctx.context?.workspace ?? "";
    if (typeof input?.path === "string") {
      const rel = relPath(input.path);
      if (!rel) throw new Error('"path" must name a file, not the workspace root');
      let exists = false;
      try { exists = (await ctx.cap<{ kind?: string }>("host.fs", "stat", { path: toHostPath(rel) }))?.kind !== "dir"; } catch (e) { if ((e as { code?: unknown })?.code !== "not_found") throw e; } // gone; anything else is not an answer
      return { workspace, files: [{ path: rel, exists }] };
    }
    const stored = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: sessionKey(workspace) });
    const s = readSession(stored?.value);
    if (!s) return { workspace, files: [] };
    const order = s.active ? [s.active, ...s.paths.filter((p) => p !== s.active)] : s.paths;
    return { workspace, files: order.map((p) => (p === s.active ? { path: p, active: true, ...(s.line ? { line: s.line } : {}) } : { path: p })) };
  },

  /** The "Project" widget: the workspace folder and the files changed in it lately, from a bounded walk through host.fs. */
  async "editor.widget.project.v1"(_input, ctx) {
    try {
      const root = await ctx.cap<{ name?: string | null }>("host.fs", "stat", { path: toHostPath("") });
      const { files, truncated } = await scanChanged(async (dir) => (await ctx.cap<{ entries?: FsListEntry[] }>("host.fs", "list", { path: toHostPath(dir) }))?.entries ?? []);
      return projectWidget({ name: root?.name, files, truncated });
    } catch (e) {
      if (isNoWorkspaceError(e)) return projectWidget({ files: [], noWorkspace: true });
      throw e;
    }
  },
});
