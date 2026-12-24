// The headless half: the launcher's list of table files, taking one off it, and what Mini's Agent hears of a table when the person
// asks it something (agentAnswers.ts). Everything else about a table happens in the view, on the person's own press.
import type { LauncherAnswer } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type AnswerInput, type Answered, answerFor, type Looked, type LookInput, look, type Unclear } from "./agentAnswers";
import { Keep, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { hostPath, requireTable } from "./policy";
import { findTables, type Listed } from "./walk";

export type TablesActions = {
  "tables.launcher.open.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "tables.forget.v1": { input: { path: string }; output: { forgotten: boolean } };
  "tables.look.v1": { input: LookInput; output: Looked };
  "tables.answer.v1": { input: AnswerInput; output: Answered | Unclear };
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

  async "tables.forget.v1"(input, ctx) {
    const path = requireTable(input?.path), keep = new Keep(storeOf(ctx));
    const was = await keep.recent(path);
    // A file with changes that are not saved stays on the list: it is the way back to them.
    if (!was || was.unsaved) return { forgotten: false };
    await keep.forget(path);
    return { forgotten: true };
  },

  "tables.look.v1": (input, ctx) => look(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
  "tables.answer.v1": (input, ctx) => answerFor(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
});
