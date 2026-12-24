// The headless half: the launcher's list of table files and its search, the widget with the ones opened lately, taking one off that list, and
// what Mini's Agent hears of a table when the person asks it something (agentAnswers.ts). Changing and saving a table happens in the
// view, on the person's own press. The one thing written from here is a log the person set up in another app of Mini: rows at the end
// of the CSV file they chose (append.ts), never by an agent.
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { linkedItems, type LinkedItem, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type AnswerInput, type Answered, answerFor, type Looked, type LookInput, look, type Unclear } from "./agentAnswers";
import { type Added, appendRows, appendWords, createTable, type Known, namesOf, readRows } from "./append";
import { diskOver, plainBase64 } from "./diskOver";
import { Keep, pathKey, type Recent, readRecent, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { basename, folderOf, hostPath, requireTable } from "./policy";
import { entriesHere } from "./teamCopy";
import { badTable, idOf, LIST_ROOM, type TeamTable } from "./teamTables";
import { findTables, type Listed } from "./walk";
import { recentTables } from "./widget";

export type TablesActions = {
  "tables.launcher.open.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "tables.launcher.find.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "tables.forget.v1": { input: { path: string }; output: { forgotten: boolean; undo?: { action: string; input: { file: Recent }; title: string } } };
  /** Takes back a `forget`: `file` is what it answered. */
  "tables.remember.v1": { input: { file: unknown }; output: { kept: boolean } };
  /** Rows at the end of a CSV file, for a log the person set up. Answers how many were added, or why none could be, in words. */
  "tables.append.v1": { input: { path: string; columns: string[]; rows: string[][]; once?: boolean; expectedWorkspace?: string }; output: Added };
  /** The empty table such a log begins with. */
  "tables.create.v1": { input: { name: string; columns: string[]; expectedWorkspace?: string }; output: { path: string; words?: string } };
  /** The tables a log can go into, by name, for that same app's own list. */
  "tables.files.v1": { input: Record<string, never> | undefined; output: { files: { path: string; name: string; folder: string }[] } };
  "tables.widget.recent.v1": { input: Record<string, never> | undefined; output: WidgetData };
  "tables.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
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

/** The apps a person can set a log up in. Each writes only what the person asked it to keep, and shows them which table it goes to. */
const LOGGERS = new Set(["dev.mini.browser", "dev.mini.tables"]);
/** An agent may not change a table through this app, nor through an app that keeps a log: a run always has a task. */
function forLog(ctx: WorkerCtx, workspace?: string): void {
  const a = ctx.actor;
  if (ctx.task || !(a.kind === "user" || a.kind === "system" || (a.kind === "app" && LOGGERS.has(a.appId)))) throw Object.assign(new Error("Only a log you set up yourself can add rows to a table."), { code: "forbidden" });
  if (workspace !== undefined && workspace !== ctx.context.workspace) throw Object.assign(new Error("The workspace changed. Go back to the one the table is in."), { code: "conflict" });
}
const diskOf = (ctx: WorkerCtx) => diskOver((op, args) => ctx.cap("host.fs", op, args), plainBase64);
/** Under which names a log's columns were found the last time, so a column the person calls something else is still found. */
const LOG_PREFIX = "tables:log:";
const readKnown = (raw: unknown, path: string): Known | null => {
  const r = (raw ?? {}) as { path?: unknown; as?: unknown; names?: unknown };
  return r.path === path && r.as && typeof r.as === "object" && Array.isArray(r.names) ? { as: r.as as Record<string, string>, names: r.names.map(String) } : null;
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

  async "tables.append.v1"(input, ctx) {
    forLog(ctx, input?.expectedWorkspace);
    const path = requireTable(input?.path), ask = readRows(input), store = storeOf(ctx), key = LOG_PREFIX + pathKey(path);
    if (/\.xlsx$/i.test(path)) return { added: 0, why: "format", words: "New rows can go into CSV tables, not into Excel files yet. Choose a CSV table.", wait: false };
    const [was, recent] = await Promise.all([store.get(key), new Keep(store).recent(path)]), known = readKnown(was, path);
    const r = await appendRows(diskOf(ctx), path, ask, { known, unsaved: !!recent?.unsaved });
    // Best effort: without it a renamed column would only be added once more under its old name.
    if (r.known && JSON.stringify(r.known) !== JSON.stringify(known)) await store.set(key, { path, ...r.known }).catch(() => {});
    return r.answer;
  },

  async "tables.create.v1"(input, ctx) {
    forLog(ctx, input?.expectedWorkspace);
    const r = await createTable(diskOf(ctx), String(input?.name ?? ""), namesOf(input?.columns));
    return r.path ? { path: r.path } : { path: "", words: "words" in r ? r.words : appendWords("other", "The table") };
  },

  async "tables.files.v1"(_input, ctx) {
    forLog(ctx);
    const list = async (folder: string) => (await ctx.cap<{ entries?: Listed[] }>("host.fs", "list", { path: hostPath(folder) }))?.entries ?? [];
    const { files } = await findTables(list, { limits: LAUNCHER_LIMITS });
    return { files: files.filter((f) => !/\.xlsx$/i.test(f.path)).slice(0, 100).map((f) => ({ path: f.path, name: basename(f.path), folder: folderOf(f.path) })) };
  },

  async "tables.widget.recent.v1"(_input, ctx) {
    return recentTables(isPerson(ctx) ? await new Keep(storeOf(ctx)).recents(false) : [], Date.now());
  },

  // The tables the team shares here, by the key their page gives Mini. A file of the person's own has no name but its path, so it can't be
  // linked. An assistant hears of none, as of the person's list.
  async "tables.linked.items.v1"(input, ctx) {
    const who = whoAsksLinked(ctx.actor, ctx.task), entries = who === "person" ? await entriesHere(ctx, LIST_ROOM) : [];
    const tables = entries.filter((e) => badTable(e.id, e.value) === null).map((e) => ({ id: idOf(e.id), ...(e.value as TeamTable) })).sort((a, b) => b.at - a.at);
    return linkedItems(input, tables.map((t) => ({ key: t.id, title: t.name, kind: "Table", detail: "Shared with your team" })));
  },

  "tables.look.v1": (input, ctx) => look(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
  "tables.answer.v1": (input, ctx) => answerFor(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
});
