// The headless half: the launcher's list of table files and its search, the widget with the ones opened lately, taking one off that list, and
// what Mini's Agent hears of a table when the person asks it something (agentAnswers.ts). Changing and saving a table happens in the
// view, on the person's own press.
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type AnswerInput, type Answered, answerFor, type Looked, type LookInput, look, type Unclear } from "./agentAnswers";
import { Keep, type Recent, readRecent, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { hostPath, requireTable } from "./policy";
import { findTables, type Listed } from "./walk";
import { recentTables } from "./widget";

export type TablesActions = {
  "tables.launcher.open.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "tables.launcher.find.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "tables.forget.v1": { input: { path: string }; output: { forgotten: boolean; undo?: { action: string; input: { file: Recent }; title: string } } };
  /** Takes back a `forget`: `file` is what it answered. */
  "tables.remember.v1": { input: { file: unknown }; output: { kept: boolean } };
  "tables.widget.recent.v1": { input: Record<string, never> | undefined; output: WidgetData };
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
    return { forgotten: true, undo: { action: "tables.remember.v1", input: { file: was }, title: "Put the table back on the list" } };
  },

  async "tables.remember.v1"(input, ctx) {
    const file = readRecent(input?.file), path = requireTable(file?.path), keep = new Keep(storeOf(ctx));
    // Opened again since: that is newer than what is put back.
    if (!file || !isPerson(ctx) || await keep.recent(path)) return { kept: false };
    const { unsaved: _none, ...rest } = file;
    await keep.remember({ ...rest, path });
    return { kept: true };
  },

  async "tables.widget.recent.v1"(_input, ctx) {
    return recentTables(isPerson(ctx) ? await new Keep(storeOf(ctx)).recents(false) : [], Date.now());
  },

  "tables.look.v1": (input, ctx) => look(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
  "tables.answer.v1": (input, ctx) => answerFor(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
});
