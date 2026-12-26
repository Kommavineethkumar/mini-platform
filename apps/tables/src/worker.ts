// The headless half: the launcher's list of table files and its search, the widget with the ones opened lately, taking one off that list, and
// what Mini's Agent hears of a table when the person asks it something (agentAnswers.ts). Changing and saving a table happens in the
// view, on the person's own press. Two things are written from here, both set up by the person in Mini's Browser and never by an agent:
// a log, rows at the end of the CSV file they chose (append.ts), and a file that follows a table on a web page (pageLink.ts).
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { linkedItems, type LinkedItem, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { AGENT_APP, type AnswerInput, type Answered, answerFor, type Looked, type LookInput, look, type Unclear } from "./agentAnswers";
import { type Added, appendRows, appendWords, createTable, type Known, namesOf, readRows } from "./append";
import { isNoFolder } from "./disk";
import { diskOver, plainBase64 } from "./diskOver";
import { Keep, pathKey, type Recent, readRecent, type Store } from "./keep";
import { tablesScreen } from "./launcherScreen";
import { type MakeIn, makeTable, workerDisk } from "./makeTable";
import { linkId, moveLink, type PageLink, readLink, readPage, PAGE_PREFIX, stampOf, startLink, stopLink, type Startup, type Updated, updateLink } from "./pageLink";
import { basename, folderOf, hostPath, requireTable } from "./policy";
import { offerData, type OffersData } from "@mini/sdk/offerData";
import { liveRoomHere, roomHere } from "@mini/sdk/teamCopy";
import { badRow, badTable, idOf, inOrder, LIST_ROOM, roomOf, type TeamRow, type TeamTable } from "./teamTables";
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
  "tables.create.v1": { input: { name: string; columns: string[]; expectedWorkspace?: string }; output: { path: string; /** "noFolder": the workspace has no folder yet. */ why?: string; words?: string } };
  /** A new table with all its rows, for Mini's Agent. */
  "tables.make.v1": { input: MakeIn; output: { path: string; name: string; rows: number } };
  /** The tables a log can go into, by name, for that same app's own list. */
  "tables.files.v1": { input: Record<string, never> | undefined; output: { files: { path: string; name: string; folder: string }[]; why?: "noFolder" } };
  /** A new CSV file with a page's table in it, which follows the page from then on (docs/design/page-tables.md). `id` is the caller's name for the link. */
  "tables.page.start.v1": { input: { id: string; url: string; title: string; name: string; when: string; table: PageTableIn; /** Which of its columns, by place; all when left out. */ take?: number[]; expectedWorkspace?: string }; output: Startup };
  /** The page's table as it is now. Without `table`: go on with the one that waits, `anyway` as the person says that it is right. */
  "tables.page.update.v1": { input: { id: string; when?: string; table?: PageTableIn; anyway?: boolean; /** Where the person says the file is now. */ file?: string; expectedWorkspace?: string }; output: Updated };
  "tables.page.state.v1": { input: { id: string }; output: { link: PageLink | null } };
  /** The file stays, and no longer follows the page. `back` takes that back. */
  "tables.page.stop.v1": { input: { id: string; back?: boolean; expectedWorkspace?: string }; output: { done: boolean } };
  "tables.widget.recent.v1": { input: Record<string, never> | undefined; output: WidgetData };
  "tables.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "tables.look.v1": { input: LookInput; output: Looked };
  "tables.answer.v1": { input: AnswerInput; output: Answered | Unclear };
};

/** `part`: the page had more rows than are here. `header`: false when the page gave the columns no names. */
export interface PageTableIn { columns: string[]; header?: boolean; rows: string[][]; part?: boolean }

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
  if (ctx.task || !(a.kind === "user" || a.kind === "system" || (a.kind === "app" && LOGGERS.has(a.appId)))) throw Object.assign(new Error("Only a log or a page you set up yourself can write into a table."), { code: "forbidden" });
  if (workspace !== undefined && workspace !== ctx.context.workspace) throw Object.assign(new Error("The workspace changed. Go back to the one the table is in."), { code: "conflict" });
}
/** Mini's Agent may make new tables, and only new ones ("Yes, new tables only", 25 December 2026). Nobody else has this door: not an outside agent, not another app. */
function forAgent(ctx: WorkerCtx): void {
  if (ctx.actor.kind !== "agent" || ctx.actor.appId !== AGENT_APP) throw Object.assign(new Error("Only Mini's Agent makes a table this way."), { code: "forbidden" });
}
const diskOf = (ctx: WorkerCtx) => diskOver((op, args) => ctx.cap("host.fs", op, args), plainBase64);
/** Under which names a log's columns were found the last time, so a column the person calls something else is still found. */
const LOG_PREFIX = "tables:log:";
const readKnown = (raw: unknown, path: string): Known | null => {
  const r = (raw ?? {}) as { path?: unknown; as?: unknown; names?: unknown };
  return r.path === path && r.as && typeof r.as === "object" && Array.isArray(r.names) ? { as: r.as as Record<string, string>, names: r.names.map(String) } : null;
};

export default defineWorker<TablesActions & OffersData>({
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
    return r.path ? { path: r.path } : { path: "", ...("words" in r ? { why: r.why, words: r.words } : { words: appendWords("other", "The table") }) };
  },

  async "tables.make.v1"(input, ctx) {
    forAgent(ctx);
    return makeTable(input, workerDisk((c, op, args) => ctx.cap(c, op, args)));
  },

  async "tables.files.v1"(_input, ctx) {
    forLog(ctx);
    const list = async (folder: string) => (await ctx.cap<{ entries?: Listed[] }>("host.fs", "list", { path: hostPath(folder) }))?.entries ?? [];
    const found = await findTables(list, { limits: LAUNCHER_LIMITS }).catch((e) => { if (isNoFolder(e)) return null; throw e; });
    return !found ? { files: [], why: "noFolder" } : { files: found.files.filter((f) => !/\.xlsx$/i.test(f.path)).slice(0, 100).map((f) => ({ path: f.path, name: basename(f.path), folder: folderOf(f.path) })) };
  },

  async "tables.page.start.v1"(input, ctx) {
    forLog(ctx, input?.expectedWorkspace);
    const url = String(input?.url ?? "");
    if (!/^https?:\/\/[^\s]{1,2040}$/i.test(url)) throw Object.assign(new Error('"url" must be the address of the page'), { code: "invalid_input" });
    return startLink(diskOf(ctx), storeOf(ctx), { id: linkId(input?.id), url, title: String(input?.title ?? ""), name: String(input?.name ?? ""), when: stampOf(input?.when), page: readPage(input?.table), ...(Array.isArray(input?.take) ? { take: input.take } : {}) });
  },

  async "tables.page.update.v1"(input, ctx) {
    forLog(ctx, input?.expectedWorkspace);
    const id = linkId(input?.id), store = storeOf(ctx), given = input?.table === undefined ? null : { page: readPage(input.table), when: stampOf(input.when) };
    const unsaved = async (path: string) => !!(await new Keep(store).recent(path))?.unsaved;
    if (input?.file !== undefined) return moveLink(diskOf(ctx), store, id, requireTable(input.file), { unsaved });
    return updateLink(diskOf(ctx), store, id, given, { anyway: input?.anyway === true, unsaved });
  },

  async "tables.page.state.v1"(input, ctx) {
    forLog(ctx);
    return { link: readLink(await storeOf(ctx).get(PAGE_PREFIX + linkId(input?.id))) };
  },

  async "tables.page.stop.v1"(input, ctx) {
    forLog(ctx, input?.expectedWorkspace);
    return { done: await stopLink(storeOf(ctx), linkId(input?.id), input?.back === true) };
  },

  async "tables.widget.recent.v1"(_input, ctx) {
    return recentTables(isPerson(ctx) ? await new Keep(storeOf(ctx)).recents(false) : [], Date.now());
  },

  // The tables the team shares here, by the key their page gives Mini. A file of the person's own has no name but its path, so it can't be
  // linked. An assistant hears of none, as of the person's list.
  async "tables.linked.items.v1"(input, ctx) {
    const who = whoAsksLinked(ctx.actor, ctx.task), entries = (who === "person" && (await roomHere(ctx, LIST_ROOM, () => null))?.entries) || [];
    const tables = entries.filter((e) => badTable(e.id, e.value) === null).map((e) => ({ id: idOf(e.id), ...(e.value as TeamTable) })).sort((a, b) => b.at - a.at);
    return linkedItems(input, tables.map((t) => ({ key: t.id, title: t.name, kind: "Table", detail: "Shared with your team" })));
  },

  "tables.look.v1": (input, ctx) => look(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
  "tables.answer.v1": (input, ctx) => answerFor(ctx, input, (path) => new Keep(storeOf(ctx)).recent(path)),
  ...offerData({
    async "team-tables"(ctx) {
      const room = await liveRoomHere<TeamTable>(ctx, LIST_ROOM, badTable);
      if (!room) return [];
      return room.entries
        .map((e) => ({ id: idOf(e.id), ...e.value }))
        .sort((a, b) => b.at - a.at)
        .map((t) => ({
          id: t.id,
          name: t.name,
          columns: t.columns.map((c) => c.name).join(", "),
          rows: t.rows,
          updatedAt: t.at,
        }));
    },
    async "team-rows"(ctx) {
      const list = await liveRoomHere<TeamTable>(ctx, LIST_ROOM, badTable);
      if (!list) return [];
      const tables = list.entries.map((e) => ({ id: idOf(e.id), ...e.value })).sort((a, b) => b.at - a.at).slice(0, 20);
      const out: { tableId: string; tableName: string; rowId: string; summary: string; updatedAt: number | null }[] = [];
      for (const table of tables) {
        if (out.length >= 500) break;
        const rowsRoom = await liveRoomHere<TeamRow>(ctx, roomOf(table.id), badRow);
        if (!rowsRoom) continue;
        const placed = rowsRoom.entries
          .map((e) => ({ id: idOf(e.id), row: e.value, at: e.at }))
          .sort(inOrder);
        for (const p of placed) {
          if (out.length >= 500) break;
          const summary = table.columns
            .map((c) => {
              const v = p.row[c.id]?.trim();
              return v ? `${c.name}: ${v}` : "";
            })
            .filter(Boolean)
            .join(" · ");
          out.push({
            tableId: table.id,
            tableName: table.name,
            rowId: p.id,
            summary,
            updatedAt: p.at || table.at || null,
          });
        }
      }
      return out;
    },
  }),
});
