// The headless half: the launcher's list of table files and its search, and taking one off it. Reading, changing and saving a table happens in the
// view, on the person's own press; no action here (or in the view) answers with what is in a file.
import type { LauncherAnswer } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { Keep, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { hostPath, requireTable } from "./policy";
import { findTables, type Listed } from "./walk";

export type TablesActions = {
  "tables.launcher.open.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "tables.launcher.find.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "tables.forget.v1": { input: { path: string }; output: { forgotten: boolean } };
};

/** The launcher waits 10 s for an answer, and a list that is there at once beats a complete one. */
const LAUNCHER_LIMITS = { folders: 200, ms: 2500, files: 150 };

const storeOf = (ctx: WorkerCtx): Store => ({
  get: async (key) => (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value,
  set: async (key, value) => { await ctx.cap("storage.kv", "set", { key, value }); },
  delete: async (key) => { await ctx.cap("storage.kv", "delete", { key }); },
  getPrefix: async (prefix, limit) => (await ctx.cap<{ entries?: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit }))?.entries ?? [],
});

/** The person's list is for the person and for Tables itself: an agent, a run or another app hears an empty one. */
const isPerson = (ctx: WorkerCtx): boolean => {
  const a = ctx.actor;
  return !ctx.task && (a.kind === "user" || a.kind === "system" || (a.kind === "app" && a.appId === "dev.mini.tables"));
};

export default defineWorker<TablesActions>({
  async "tables.launcher.open.v1"(_input, ctx) {
    if (!isPerson(ctx)) return tablesScreen([], []);
    const list = async (folder: string) => (await ctx.cap<{ entries?: Listed[] }>("host.fs", "list", { path: hostPath(folder) }))?.entries ?? [];
    const [recent, found] = await Promise.all([new Keep(storeOf(ctx)).recents(false).catch(() => []), findTables(list, { limits: LAUNCHER_LIMITS }).catch(() => ({ files: [] }))]);
    return tablesScreen(recent, found.files);
  },

  // For the launcher's search, asked as the person types: only the files opened here, so no folder is walked for it. Mini picks the
  // ones that have the words, and finds the other files by itself.
  async "tables.launcher.find.v1"(_input, ctx) {
    return tablesScreen(isPerson(ctx) ? await new Keep(storeOf(ctx)).recents(false) : [], []);
  },

  async "tables.forget.v1"(input, ctx) {
    const path = requireTable(input?.path), keep = new Keep(storeOf(ctx));
    const was = await keep.recent(path);
    // A file with changes that are not saved stays on the list: it is the way back to them.
    if (!was || was.unsaved) return { forgotten: false };
    await keep.forget(path);
    return { forgotten: true };
  },
});
