// Headless file access for agents, the CLI and other apps. Everything goes through host.fs, which confines paths to the workspace.
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { type CommentList, listComments } from "./comments/agentList";
import { actionPath } from "./openPath";
import { relPath, toHostPath } from "./paths";
import { isNoWorkspaceError, projectWidget, recentWidget, scanChanged, type FsListEntry } from "./widgets";
import { changesWidget, noChanges } from "./changesWidget";
import { readRecent, recentKey } from "./recent";
import { readWork, workKey } from "./lastWork";
import { type MapNow, mapNow } from "./codemap/now";
import { lookAtCode, type LookItem, type Looked } from "./codenotes/look";
import { recentScreen } from "./launcherScreen";
import { type Kept, NOTHING, readKept as readTasks, taskOf, type TaskRef, tasksKey, toldPlaces, type ToldPlaces } from "./tasks/model";
import { commitsOf, type TaskCommit } from "./tasks/commits";
import type { GitCommit, GitCommitInfo, GitStatus, LauncherAnswer, WidgetData } from "@mini/types";
import { changeLook, type LookAnswer, type LookAsk } from "./pagelook/change";
import { changeClasses, type ClassesAnswer, type ClassesAsk } from "./pagelook/classes";
import { changeInFiles, type WordsAnswer, type WordsAsk } from "./pagewords/change";
import { readSession, sessionKey } from "./session";
import { madeKey, readMade, withMade } from "./place";
import { KIN_SOURCE_FIELD, kinSourceOf } from "@mini/types";
import { keepable, readKept, sha256Hex, textHash, undoHint, undoKey, withKept, withoutKept, UNDO_CHANGED, UNDO_GONE, UNDO_MISSING, UNDO_NOT_YOU, UNDO_TEXT_MAX, WRITE_CHANGED, WRITE_MISSING, type EditorUndo, type KeptWrite } from "./undo";

export interface RecentFile { path: string; active?: boolean; line?: number; exists?: boolean }

export type EditorActions = {
  "editor.read.v1": { input: { path: string; maxBytes?: number }; output: { path: string; content: string; size: number; sha256?: string } };
  "editor.write.v1": { input: { path: string; content: string; createDirs?: boolean; kinFrom?: string; expectedSha256?: string }; output: { path: string; bytes: number; undo?: EditorUndo } };
  "editor.write.undo.v1": { input: { id: string; path: string; writtenHash: string }; output: { path: string; bytes: number; restored: true; undo?: EditorUndo } };
  "editor.words.change.v1": { input: WordsAsk; output: WordsAnswer };
  "editor.look.change.v1": { input: LookAsk; output: LookAnswer };
  "editor.classes.change.v1": { input: ClassesAsk; output: ClassesAnswer };
  "editor.files.recent.v1": { input: { path?: string } | undefined; output: { workspace: string; files: RecentFile[] } };
  "editor.comments.list.v1": { input: { path?: string } | undefined; output: CommentList };
  "editor.code.look.v1": { input: { items: LookItem[] }; output: { items: Looked[] } };
  "editor.code.map.v1": { input: { kind: "file" | "folder"; path: string; known: string[] }; output: MapNow };
  "editor.widget.project.v1": { input: Record<string, never>; output: ReturnType<typeof projectWidget> };
  "editor.widget.recent.v1": { input: Record<string, never>; output: ReturnType<typeof recentWidget> };
  "editor.widget.changes.v1": { input: Record<string, never>; output: WidgetData };
  "editor.launcher.recent.v1": { input: Record<string, never> | undefined; output: LauncherAnswer };
  "editor.task.code.v1": { input: { task: string }; output: ToldPlaces & { commits?: TaskCommit[] } };
  "editor.task.now.v1": { input: Record<string, never> | undefined; output: { task?: TaskRef } };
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

/** Is the file still in the folder? Yes too when that can't be told: only a file known to be gone is left out. */
async function stillThere(ctx: WorkerCtx, path: string): Promise<boolean> {
  try { return (await ctx.cap<{ exists?: boolean } | undefined>("host.fs", "stat", { path: toHostPath(relPath(path, true)) }))?.exists !== false; } catch (e) { return (e as { code?: unknown })?.code !== "not_found"; }
}

/** The line the person edited last here (lastWork.ts), if that file is still there. The widget does without when it can't be told. */
async function lastEdit(ctx: WorkerCtx): Promise<{ path: string; line: number; at: number } | undefined> {
  try {
    const { edit } = readWork((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: workKey(ctx.context?.workspace ?? "") }))?.value);
    if (!edit) return undefined;
    const st = await ctx.cap<{ exists?: boolean; kind?: string }>("host.fs", "stat", { path: toHostPath(relPath(edit.path, true)) });
    return st?.exists === false || st?.kind === "dir" ? undefined : edit;
  } catch { return undefined; }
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

/**
 * The text `rel` holds now, when the person is writing over it and it can be kept for the bar's undo (undo.ts `keepable`);
 * undefined for a new file, a folder, a file too large or not plain text, or any failure to look. Never fails the write.
 */
async function textBefore(ctx: WorkerCtx, rel: string): Promise<string | undefined> {
  try {
    const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.kind === "dir" || (typeof st?.size === "number" && st.size > UNDO_TEXT_MAX * 4)) return undefined;
    const text = (await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(rel) }))?.content;
    return keepable(text) ? text : undefined;
  } catch { return undefined; }
}

/**
 * Change the kept copies in this workspace's undo key with a compare-and-swap, so two writes at once both keep theirs.
 * Answers whether it was stored. Never fails the call it serves.
 */
async function changeKept(ctx: WorkerCtx, change: (list: KeptWrite[]) => KeptWrite[]): Promise<boolean> {
  const key = undoKey(ctx.context?.workspace ?? "");
  const wrap = (v: unknown) => (v === undefined || v === null ? { present: false } : { present: true, value: v });
  try {
    for (let i = 0; i < 5; i++) {
      const cur = (await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value;
      const list = change(readKept(cur, Date.now()));
      const next = list.length ? { v: 1, kept: list } : null;
      const r = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: wrap(cur), replacement: wrap(next) });
      if (r?.swapped) return true;
    }
    ctx.log("undo copy not kept");
  } catch (e) {
    ctx.log("undo copy not kept", String((e as Error)?.message ?? e));
  }
  return false;
}

/** Keep `before` as the way back from a write that left `written` in `rel`, and answer the bar's hint, or undefined. */
async function keepForUndo(ctx: WorkerCtx, rel: string, before: string | undefined, written: string): Promise<EditorUndo | undefined> {
  if (before === undefined || before === written) return undefined;
  const entry: KeptWrite = { id: `uw_${crypto.randomUUID()}`, path: rel, before, writtenHash: textHash(written), at: Date.now() };
  return (await changeKept(ctx, (list) => withKept(list, entry))) ? undoHint(entry) : undefined;
}

const refuse = (message: string, code = "conflict") => Object.assign(new Error(message), { code });
const SHA256 = /^[0-9a-f]{64}$/;

/**
 * A guarded write (`expectedSha256`): refuse (`conflict`) unless `rel` is a file that holds exactly the text whose SHA-256 is
 * `expected` now, so a write that read the file first never writes over an edit made since, and never makes a file that is
 * not there. Without `expected`, nothing is checked, as before.
 */
async function checkExpected(ctx: WorkerCtx, rel: string, expected: unknown): Promise<void> {
  if (expected === undefined) return;
  const want = typeof expected === "string" ? expected.toLowerCase() : "";
  if (!SHA256.test(want)) throw new Error('"expectedSha256" must be the hex SHA-256 of the file\'s current text');
  let held: string;
  try {
    const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.kind === "dir") throw refuse(WRITE_MISSING);
    if (typeof st?.size === "number" && st.size > HARD_MAX) throw refuse(WRITE_CHANGED);
    const content = (await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(rel) }))?.content;
    if (typeof content !== "string") throw refuse(WRITE_CHANGED);
    held = content;
  } catch (e) {
    if ((e as { code?: unknown })?.code === "not_found") throw refuse(WRITE_MISSING);
    throw e;
  }
  if ((await sha256Hex(held)) !== want) throw refuse(WRITE_CHANGED);
}

/** The workspace's files, for what a person changed on a page they are building: found by the words in them, read and written. */
function folderFiles(ctx: WorkerCtx): { search(query: string): Promise<string[]>; read(path: string): Promise<string>; write(path: string, content: string): Promise<void> } {
  let scanned: Promise<string[]> | null = null;
  // Without the Files app, or when it does not answer, every file of the folder is looked in, up to a point.
  const scan = () => (scanned ??= scanChanged(async (dir) => (await ctx.cap<{ entries?: FsListEntry[] }>("host.fs", "list", { path: toHostPath(dir) }))?.entries ?? []).then((r) => r.files.map((f) => f.path)));
  return {
    search: async (query) => {
      const r = await ctx.invoke<{ results?: { path?: unknown; kind?: unknown }[] }>("files.search.v1", { query, maxDepth: 8, byteBudget: 5_000_000 }).catch(() => null);
      return Array.isArray(r?.results) ? r.results.flatMap((x) => (x.kind === "file" && typeof x.path === "string" ? [x.path] : [])) : scan();
    },
    read: async (path) => String((await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(path) }))?.content ?? ""),
    write: async (path, content) => { await ctx.cap("host.fs", "write", { path: toHostPath(path), content }); ctx.log("changed from the page", path); },
  };
}

const isPerson = (actor: unknown) => (actor as { kind?: unknown } | null | undefined)?.kind === "user";

/** Mini's own apps that may ask, for the person at them, which code belongs to which task. */
const TASK_APPS = new Set(["dev.mini.editor", "dev.mini.teamboard", "dev.mini.terminal"]);

/**
 * Which code belongs to which task (Labs, `labsTask`, ./tasks), as last kept for the board the caller is on. Only for the person and
 * the apps in `TASK_APPS`, with no agent run behind the call: an agent, a guest or any other app is refused. Empty while the lab is off.
 */
async function tasksKept(ctx: WorkerCtx): Promise<Kept> {
  const a = ctx.actor as { kind?: unknown; appId?: unknown } | null | undefined;
  if (ctx.task || !(isPerson(a) || (a?.kind === "app" && typeof a.appId === "string" && TASK_APPS.has(a.appId)))) {
    throw refuse("Which code belongs to which task is only for the person who wrote it, so this was not answered.", "forbidden");
  }
  if (ctx.settings?.labsTask !== true) return NOTHING;
  return readTasks((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: tasksKey(ctx.context) }))?.value);
}

export default defineWorker<EditorActions>({
  async "editor.read.v1"(input, ctx) {
    const rel = await actionPath(input?.path, (path) => ctx.cap("host.fs", "stat", { path }));
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    const max = Math.min(HARD_MAX, Math.max(1, Math.floor(Number(input.maxBytes ?? DEFAULT_MAX))));
    const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
    if (st?.kind === "dir") throw new Error(`${rel} is a folder, not a file`);
    if (typeof st?.size === "number" && st.size > max) throw new Error(`${rel} is ${st.size} bytes; the limit is ${max}. Pass a larger maxBytes (up to ${HARD_MAX}).`);
    const r = await ctx.cap<{ content: string }>("host.fs", "read", { path: toHostPath(rel) });
    // The whole file's text is returned (a larger one is refused above), so its hash is what a guarded write expects.
    const sha256 = typeof r.content === "string" ? await sha256Hex(r.content) : undefined;
    return { path: rel, content: r.content, size: typeof st?.size === "number" ? st.size : r.content.length, ...(sha256 ? { sha256 } : {}) };
  },

  async "editor.write.v1"(input, ctx) {
    const rel = await actionPath(input?.path, (path) => ctx.cap("host.fs", "stat", { path }));
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    if (typeof input.content !== "string") throw new Error('"content" must be a string');
    if (input.content.length > HARD_MAX) throw new Error(`content is too large (max ${HARD_MAX} characters)`);
    // A guarded write: only while the file holds exactly what the caller read (`conflict` otherwise). It keeps no copy
    // for the bar's Undo unless the person wrote it, as any write; the Agent's own swap has its own 10-second Undo.
    await checkExpected(ctx, rel, input.expectedSha256);
    // Kin `made`: only a file an agent run creates names the run's chat; writing over a file that was there never does.
    const maker = makerOf(input.kinFrom, ctx.actor);
    const existed = maker ? await existedBefore(ctx, rel) : null;
    // The bar's one undo: only the person's own write over a file that was there keeps what it held (undo.ts).
    const before = isPerson(ctx.actor) ? await textBefore(ctx, rel) : undefined;
    await ctx.cap("host.fs", "write", { path: toHostPath(rel), content: input.content, ...(input.createDirs ? { createDirs: true } : {}) });
    ctx.log("wrote", rel);
    if (maker && existed === false) await keepMaker(ctx, rel, maker);
    const undo = await keepForUndo(ctx, rel, before, input.content);
    return { path: rel, bytes: new TextEncoder().encode(input.content).length, ...(undo ? { undo } : {}) };
  },

  /**
   * Put a file back as it was before the person's write (the bar's Undo): only the person, only within 10 minutes, and only
   * while the file still holds exactly what that write left there. The kept copy goes; what the file held is kept in its
   * place, so the answer offers the write again.
   */
  async "editor.write.undo.v1"(input, ctx) {
    if (!isPerson(ctx.actor)) throw refuse(UNDO_NOT_YOU, "forbidden");
    const rel = relPath(input?.path, true);
    if (!rel) throw new Error('"path" must name a file, not the workspace root');
    const id = typeof input?.id === "string" ? input.id : "";
    let held: string;
    try {
      const st = await ctx.cap<{ kind?: string; size?: number }>("host.fs", "stat", { path: toHostPath(rel) });
      if (st?.kind === "dir") throw refuse(UNDO_MISSING);
      if (typeof st?.size === "number" && st.size > HARD_MAX) throw refuse(UNDO_CHANGED);
      held = String((await ctx.cap<{ content?: unknown }>("host.fs", "read", { path: toHostPath(rel) }))?.content ?? "");
    } catch (e) {
      if ((e as { code?: unknown })?.code === "not_found") throw refuse(UNDO_MISSING);
      throw e;
    }
    const holdsWritten = textHash(held) === input?.writtenHash;
    const kept = readKept((await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: undoKey(ctx.context?.workspace ?? "") }))?.value, Date.now())
      .find((k) => k.id === id && k.path === rel && k.writtenHash === input?.writtenHash);
    // The file no longer holds what was written (a later write, an edit, an undo already run): that comes first.
    if (!holdsWritten) throw refuse(UNDO_CHANGED);
    if (!kept) throw refuse(UNDO_GONE);
    await ctx.cap("host.fs", "write", { path: toHostPath(rel), content: kept.before });
    ctx.log("put back", rel);
    // One change of the key: the used copy goes and, when it can be kept, what the file held takes its place.
    const again: KeptWrite | null = keepable(held) && held !== kept.before ? { id: `uw_${crypto.randomUUID()}`, path: rel, before: held, writtenHash: textHash(kept.before), at: Date.now(), again: true } : null;
    const stored = await changeKept(ctx, (list) => (again ? withKept(withoutKept(list, kept.id), again) : withoutKept(list, kept.id)));
    const undo = again && stored ? undoHint(again, true) : undefined;
    return { path: rel, bytes: new TextEncoder().encode(kept.before).length, restored: true, ...(undo ? { undo } : {}) };
  },

  /** Words a person changed on a page they are building, in the file that has them (./pagewords/change). */
  "editor.words.change.v1": (input, ctx) => changeInFiles(input, folderFiles(ctx)),

  /** How a part looks, changed on that page, in the style sheet that says so (./pagelook/change). */
  "editor.look.change.v1": (input, ctx) => changeLook(input, folderFiles(ctx)),

  /** The same where the look comes from classes that a tool makes: other classes in the code that draws the part (./pagelook/classes). */
  "editor.classes.change.v1": (input, ctx) => changeClasses(input, folderFiles(ctx)),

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

  /** The open comments teammates left on lines (Labs, `labsComments`), of one file or of all: what this device already has of them. */
  async "editor.comments.list.v1"(input, ctx) {
    const path = input?.path === undefined ? undefined : await actionPath(input.path, (p) => ctx.cap("host.fs", "stat", { path: p }));
    if (path === "") throw new Error('"path" must name a file, not the workspace root');
    return listComments(ctx, path);
  },
  /** How the code kept in a note reads in its file now (./codenotes/look.ts). */
  "editor.code.look.v1": (input, ctx) => lookAtCode(input, ctx),
  "editor.code.map.v1": (input, ctx) => mapNow(input, ctx),

  /** The "Project" widget: the workspace folder, the line edited last and the files changed in it lately, from a bounded walk through host.fs. */
  async "editor.widget.project.v1"(_input, ctx) {
    try {
      const root = await ctx.cap<{ name?: string | null }>("host.fs", "stat", { path: toHostPath("") });
      const { files, truncated } = await scanChanged(async (dir) => (await ctx.cap<{ entries?: FsListEntry[] }>("host.fs", "list", { path: toHostPath(dir) }))?.entries ?? []);
      const last = await lastEdit(ctx);
      return projectWidget({ name: root?.name, files, truncated, ...(last ? { last } : {}) });
    } catch (e) {
      if (isNoWorkspaceError(e)) return projectWidget({ files: [], noWorkspace: true });
      throw e;
    }
  },

  /**
   * The "Recent files" widget: the files the person opened lately in this workspace, from the list the view keeps in
   * storage.kv (recent.ts), which the host scopes to the calling workspace. Paths only; it reads no file. One that is gone from
   * the folder is left out: Home offers the first of these as the way back.
   */
  async "editor.widget.recent.v1"(_input, ctx) {
    const stored = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: recentKey(ctx.context?.workspace ?? "") });
    const files = readRecent(stored?.value), here = await Promise.all(files.map((f) => stillThere(ctx, f.path)));
    return recentWidget({ stored: files.filter((_, i) => here[i]) });
  },

  /** The "Changes to commit" widget: `status` alone, which reads the folder and changes nothing. */
  async "editor.widget.changes.v1"(_input, ctx) {
    try { return changesWidget(await ctx.cap<GitStatus>("host.git", "status", {})); } catch (e) {
      const why = noChanges(e);
      if (why) return why;
      throw e;
    }
  },

  async "editor.launcher.recent.v1"(_input, ctx) {
    const stored = await ctx.cap<{ value?: unknown }>("storage.kv", "get", { key: recentKey(ctx.context?.workspace ?? "") });
    return recentScreen(stored?.value);
  },

  /** Where the code of a Board task is: files, parts and line numbers as last kept, newest first, and the commits that name it. No code, and no file is read. */
  async "editor.task.code.v1"(input, ctx) {
    const kept = await tasksKept(ctx), title = kept.now?.id === input?.task ? kept.now?.title : taskOf(kept, input?.task)?.title;
    const commits = title ? await commitsOf({
      log: async (o) => (await ctx.cap<{ commits?: GitCommit[] }>("host.git", "log", o)).commits as GitCommit[],
      commitInfo: (o) => ctx.cap<GitCommitInfo>("host.git", "commitInfo", o),
    }, title) : undefined;
    return { ...toldPlaces(kept, input?.task), ...(commits ? { commits } : {}) };
  },

  /** The Board task the person said they are working on, if any. */
  async "editor.task.now.v1"(_input, ctx) {
    const { now } = await tasksKept(ctx);
    return now ? { task: now } : {};
  },
});
