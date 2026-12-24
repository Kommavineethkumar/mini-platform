// The headless half: the launcher's list of table files and its search, the widget with the ones opened lately, and taking one off that list, and for an agent or
// another app a new table and rows added to one (rowsIn.ts). All else a person does in the view; no action here (or in the view) answers with what is in a file.
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { Keep, type Recent, readRecent, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { addRows, type Change, createTable, type CreateIn, sumOf, takeBack, workerDisk } from "./rowsIn";
import { hostPath, requireTable } from "./policy";
import { findTables, type Listed } from "./walk";
import { recentTables } from "./widget";

export type TablesActions = {
  "tables.launcher.open.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "tables.launcher.find.v1": { input: { query?: string } | undefined; output: LauncherAnswer };
  "tables.forget.v1": { input: { path: string }; output: { forgotten: boolean; undo?: { action: string; input: { file: Recent }; title: string } } };
  /** Takes back a `forget`: `file` is what it answered. */
  "tables.remember.v1": { input: { file: unknown }; output: { kept: boolean } };
  "tables.create.v1": { input: CreateIn; output: { path: string; name: string; rows: number; undo?: Undo } };
  "tables.rows.add.v1": { input: { path: string; rows: unknown[] }; output: { path: string; name: string; rows: number; undo?: Undo } };
  /** Takes back one of the two above, by the id it answered. */
  "tables.change.undo.v1": { input: { id: string }; output: { undone: true; path: string } };
  "tables.widget.recent.v1": { input: Record<string, never> | undefined; output: WidgetData };
};

interface Undo { action: string; input: { id: string }; title: string }
const CHANGE = "change:", CHANGES = 100;
const change = (at: number) => `${at.toString(36)}${Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) => (n % 36).toString(36)).join("")}`;
/** Notes what a table was made or added to by, so that it can be taken back; the newest hundred are kept. Without it there is only no undo. */
async function noted(ctx: WorkerCtx, path: string, from: number | null, text: string, title: string): Promise<{ undo?: Undo }> {
  const at = Date.now(), id = change(at), value: Change = { v: 1, path, at, from, to: text.length, sum: sumOf(text) };
  try {
    await ctx.cap("storage.kv", "set", { key: CHANGE + id, value });
    const keys = ((await ctx.cap<{ keys?: string[] }>("storage.kv", "list", { prefix: CHANGE })).keys ?? []).sort();
    for (const key of keys.slice(0, Math.max(0, keys.length - CHANGES))) await ctx.cap("storage.kv", "delete", { key });
    return { undo: { action: "tables.change.undo.v1", input: { id }, title } };
  } catch { return {}; }
}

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

  async "tables.create.v1"(input, ctx) {
    const { path, name, rows, text } = await createTable(input, workerDisk((c, op, args) => ctx.cap(c, op, args)));
    return { path, name, rows, ...(await noted(ctx, path, null, text, `Take ${name} away again`)) };
  },

  async "tables.rows.add.v1"(input, ctx) {
    const { path, name, rows, before, added } = await addRows(input, workerDisk((c, op, args) => ctx.cap(c, op, args)));
    return { path, name, rows, ...(await noted(ctx, path, before.length, before + added, `Take ${rows === 1 ? "the row" : `${rows} rows`} out again`)) };
  },

  async "tables.change.undo.v1"(input, ctx) {
    const key = CHANGE + String(input?.id ?? ""), kept = (await ctx.cap<{ value?: Change | null }>("storage.kv", "get", { key }))?.value;
    if (kept?.v !== 1 || typeof kept.path !== "string") throw Object.assign(new Error("This change can no longer be taken back."), { code: "not_found" });
    await takeBack(kept, workerDisk((c, op, args) => ctx.cap(c, op, args)));
    await ctx.cap("storage.kv", "delete", { key });
    return { undone: true, path: kept.path };
  },

  async "tables.widget.recent.v1"(_input, ctx) {
    return recentTables(isPerson(ctx) ? await new Keep(storeOf(ctx)).recents(false) : [], Date.now());
  },
});
