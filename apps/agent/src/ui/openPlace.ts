// Opening a file in the Editor from what a run wrote: a name in an answer (`src/a.ts:12`), a file a failed command names, a
// changed file. The names in an answer are only marked in the page (`data-file`, FileRefLink.tsx); one listener on the document
// opens them, so an answer needs nothing from the app to be drawn, and nothing is looked up until a press.
import { isWindowsPath, tidyPath } from "@mini/kit/src/nativePath";
import type { Conversation, ConversationSummary } from "../core/types";
import { fileElsewhere, type PlacedRun } from "../core/worksIn";
import { openInEditor, toastError } from "./common";
import { fileSearchSource } from "./composerAdd";
import type { Controller } from "./controller";
import { fileRefOf, refText, type FileRef } from "./fileRefs";
import { chatKinFrom } from "./sidebar";

type Host = Pick<Controller, "mini" | "state"> & Partial<Pick<Controller, "folderTaken">>;
type Chat = Pick<Conversation | ConversationSummary, "id" | "archived" | "lastRunId" | "worktree" | "projectId" | "projectWorkspace">;

/** The chat on screen: the open one, or the one the run shown on its own (`runId`, the Run view) belongs to. */
export function chatShown(c: Pick<Controller, "state">, runId?: string): Chat | undefined {
  if (c.state.conv) return c.state.conv;
  const of = runId ? c.state.runs?.[runId]?.conversationId : undefined;
  return of ? c.state.convs?.find((x) => x.id === of) : undefined;
}

// ------------------------------------------------------------------ asking the host

const WAIT_MS = 1_500;
interface Stat { exists: boolean; kind?: unknown; size?: unknown; mtime?: unknown }

/** What the host says is at `path` (nothing, for a path outside the workspace), or null when it does not say: no such check here, the folder taken back, too slow. */
async function statOf(c: Host, path: string): Promise<Stat | null> {
  const cap = c.mini.cap as unknown;
  if (typeof cap !== "function" || path.includes("${")) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (c.folderTaken?.()) return null;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), WAIT_MS); });
    const st = await Promise.race([Promise.resolve(cap.call(c.mini, "host.fs", "stat", { path })), late]) as Stat | null | undefined;
    return st && typeof st === "object" && typeof st.exists === "boolean" ? st : null;
  } catch (e) {
    return (e as { code?: unknown } | null)?.code === "forbidden" ? { exists: false } : null;
  } finally {
    clearTimeout(timer);
  }
}

const slashes = (p: string) => (isWindowsPath(p) ? tidyPath(p).replace(/\\/g, "/") : p);
export const isAbsolute = (p: string) => p.startsWith("/") || isWindowsPath(p);

/** The workspace's own folder on this computer, by workspace, as learned from a file seen under both of its names. */
const roots = new Map<string, string>();
const under = (path: string, root: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : undefined);

/**
 * An absolute path as the workspace names it (`src/a.ts`) when the file is in it, else as it came. No app is told where the
 * workspace is, so the host is asked which ending of the path is that very file (its kind, size and time); the longest wins, so
 * a file in a folder copy under `.mini/worktrees/` is never taken for the one it was copied from.
 */
export async function workspacePath(c: Host, path: string): Promise<string> {
  if (!isAbsolute(path)) return path;
  const at = c.mini.context?.workspace ?? "", full = slashes(path), root = roots.get(at);
  const known = root === undefined ? undefined : under(full, root);
  if (known) return known;
  const it = await statOf(c, path);
  if (!it?.exists || typeof it.mtime !== "number") return path;
  const parts = full.split("/").filter(Boolean);
  const ends = parts.map((_, i) => parts.slice(i).join("/")).filter((p) => !/^[A-Za-z]:/.test(p)).slice(-30);
  const same = await Promise.all(ends.map(async (p) => { const s = await statOf(c, p); return !!s?.exists && s.kind === it.kind && s.size === it.size && s.mtime === it.mtime; }));
  const hit = ends[same.indexOf(true)];
  if (!hit) return path;
  roots.set(at, full.slice(0, full.length - hit.length - 1));
  return hit;
}

/** For tests: forget the workspace folders learned. */
export const forgetRoots = () => roots.clear();

// ------------------------------------------------------------------ opening

/**
 * Open a file Mini itself listed (a change, a step's diff). An absolute path is first put as the workspace names it. `run` is the
 * one that touched it: a file it touched in another workspace opens there.
 */
export function openFileAt(c: Host, path: string, line?: number, column?: number, kinFrom?: string, run?: PlacedRun): void {
  const there = fileElsewhere(run, c.state.conv, c.mini.context);
  if (there) { void openThere(c, path, there, { line, column }).then((opened) => { if (!opened) openFileHere(c, path, line, column, kinFrom); }); return; }
  openFileHere(c, path, line, column, kinFrom);
}

/**
 * Open a file in the workspace it is in, which is not this one. No app is told what is in another workspace, so it is not looked for
 * first: the Editor says there when it is gone. A full path that is in this workspace after all (a chat's own folder copy) is not
 * opened: false, for the caller to open it here.
 */
async function openThere(c: Host, path: string, place: { workspace: string; project?: string }, at: { line?: number; column?: number }): Promise<boolean> {
  if (isAbsolute(path)) {
    const from = c.mini.context?.workspace, here = await statOf(c, path);
    if (c.mini.context?.workspace !== from) return true;
    if (here?.exists) return false;
  }
  if (!openInEditor(c, path, at.line, at.column, undefined, place)) toastError(c, "Could not open that file from here.");
  return true;
}

/** The same for a file of this workspace, whatever chat is open: what git lists here. */
export function openFileHere(c: Host, path: string, line?: number, column?: number, kinFrom?: string): void {
  if (!isAbsolute(path) || typeof c.mini.cap !== "function") { openInEditor(c, path, line, column, kinFrom); return; }
  const at = c.mini.context?.workspace;
  void workspacePath(c, path).then((p) => { if (c.mini.context?.workspace === at) openInEditor(c, p, line, column, kinFrom); });
}

const COPIES = ".mini/worktrees/";
const nameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/** The files in the workspace (or `folder` of it) whose path ends in `path`; empty when none does or nothing can look. */
async function endingIn(c: Host, path: string, folder?: string): Promise<string[]> {
  const action = fileSearchSource(c.state.actions ?? []);
  if (!action) return [];
  try {
    // Names only: the one-byte budget reads no file's text (as `searchFiles` in controller.ts).
    const res = await c.mini.invoke(action, { query: nameOf(path), byteBudget: 1, maxDepth: 8, ...(folder ? { path: folder } : {}) });
    const rows = res.status === "ok" ? (res.output as { results?: unknown } | undefined)?.results : undefined;
    const found = (Array.isArray(rows) ? rows : []).flatMap((r: { path?: unknown; match?: unknown; blocked?: unknown } | null) =>
      (r?.match === "name" && r.blocked !== true && typeof r.path === "string" && !isAbsolute(r.path) && !r.path.split("/").includes("..") ? [r.path] : []));
    return [...new Set(found)].filter((p) => p === path || p.endsWith(`/${path}`));
  } catch {
    return [];
  }
}

export const isTable = (path: string): boolean => /\.(csv|tsv|xlsx)$/i.test(path);
/** A table opens in Tables when that is here: in the Editor it is lines of commas. A line of it was asked for by its number, so that stays there. */
function openTable(c: Host, ref: FileRef, path: string): boolean {
  if (ref.line || isAbsolute(path) || !isTable(path) || !(c.state.actions ?? []).some((a) => a.id === "tables.open.v1")) return false;
  try { c.mini.ui.openView({ app: "dev.mini.tables", view: "main", params: { path } } as never); return true; } catch { return false; }
}

export type Opened = "opened" | "missing" | "many" | "left";

/**
 * Open a place written by a model or a program. It is looked for in the chat's own folder copy when the chat has one, else in the
 * workspace; a name that is not there as written but fits exactly one file opens that file; and one that is nowhere says so and
 * opens nothing. When the host cannot say, the Editor is asked, which explains itself. In a chat, or a `run`, that worked in
 * another workspace it is that workspace's file, and opens there.
 */
export async function openPlace(c: Host, ref: FileRef, chat?: Chat, run?: PlacedRun): Promise<Opened> {
  const at = c.mini.context?.workspace;
  const left = () => c.mini.context?.workspace !== at;
  const open = (path: string): Opened => { if (!openTable(c, ref, path)) openInEditor(c, path, ref.line, ref.column, chatKinFrom(chat, c.state.runs)); return "opened"; };
  const copy = chat?.worktree?.path && !ref.path.startsWith(COPIES) ? slashes(chat.worktree.path).replace(/\/+$/, "") : undefined;
  const absolute = isAbsolute(ref.path);
  const path = !absolute && copy ? `${copy}/${ref.path}` : ref.path;
  const there = fileElsewhere(run, chat, c.mini.context);
  if (there && await openThere(c, path, there, ref)) return left() ? "left" : "opened";
  const st = await statOf(c, path);
  if (left()) return "left";
  if (!st || st.exists) {
    const p = await workspacePath(c, path);
    return left() ? "left" : open(p);
  }
  if (!absolute) {
    const inside = copy ? await workspacePath(c, copy) : undefined;
    const found = inside && isAbsolute(inside) ? [] : await endingIn(c, ref.path, inside);
    if (left()) return "left";
    if (found.length === 1 && found[0]) return open(found[0]);
    if (found.length > 1) { toastError(c, `${found.length} files here match ${ref.path}. Open the one you want from Files.`); return "many"; }
  }
  toastError(c, copy && !absolute ? `${ref.path} is not in this chat's own folder.` : `${ref.path} is not in this workspace.`);
  return "missing";
}

// ------------------------------------------------------------------ the names in the page

let listening = 0;
/** Whether something opens the names marked in the page. Where nothing does (a view with no chat), they stay plain words. */
export const fileLinksOn = () => listening > 0;

/** The place a click or key means, or null when it is not ours: another button, a modifier, the end of selecting text. */
function placeOf(e: MouseEvent | KeyboardEvent, doc: Document): { el: Element; ref: FileRef } | null {
  if (e.defaultPrevented || e.altKey || e.shiftKey || ("key" in e ? e.key !== "Enter" || e.repeat || e.isComposing : e.button !== 0)) return null;
  const t = e.target as Element | null;
  const el = typeof t?.closest === "function" ? t.closest("[data-file]") : null;
  if (!el) return null;
  const sel = "key" in e ? null : doc.getSelection?.();
  if (sel && !sel.isCollapsed && String(sel) && sel.containsNode?.(el, true)) return null;
  // Read again by the same rules that drew it, so nothing else in the page can name a file this opens.
  const ref = fileRefOf(el.getAttribute("data-file") ?? "");
  return ref ? { el, ref } : null;
}

/** The run whose words a name stands in: the answer it is part of in the thread, or the run shown on its own (`runId`). */
function runAt(c: Host, el: Element, runId?: string): PlacedRun | undefined {
  const item = el.closest("[data-item]")?.getAttribute("data-item"), it = item ? c.state.conv?.items.find((x) => x.id === item) : undefined;
  const id = it?.kind === "run" ? it.runId : runId;
  return id ? c.state.runs?.[id] : undefined;
}

/** Listen for presses on file names; returns the function that stops. `runId`: the run a Run view shows. */
export function installFileOpen(c: Host, runId?: string, doc: Document = document): () => void {
  const opening = new Set<string>();
  const press = (e: MouseEvent | KeyboardEvent) => {
    const hit = placeOf(e, doc);
    if (!hit) return;
    e.preventDefault();
    const key = refText(hit.ref);
    if (opening.has(key)) return;
    opening.add(key);
    void openPlace(c, hit.ref, chatShown(c, runId), runAt(c, hit.el, runId)).finally(() => opening.delete(key));
  };
  doc.addEventListener("click", press);
  doc.addEventListener("keydown", press);
  listening++;
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    listening--;
    doc.removeEventListener("click", press);
    doc.removeEventListener("keydown", press);
  };
}
