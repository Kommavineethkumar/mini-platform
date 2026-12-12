// Half-remembered (labs.recall), is it still there? (command.html#recall "Restoring uses the URL, document id or file path";
// FLOWS.md SRC-04 "stale hit re-checked on open and fails with a clear message"). The layout record keeps a note's id or a
// file's path, never the thing itself, so by the time a person asks for it again the note may be in Trash or deleted and the
// file moved. Just before "Open again", "Bring back this layout" or "Restore these" opens anything, each kept note, Editor
// file and Files folder is looked up through its own app's read-only (`none`) action, in the workspace in front:
//   notes: `notes.list.v1` and `notes.trash.list.v1` (one call each per Notes app, however many notes are checked);
//   Editor files: `editor.files.recent.v1 { path }`, which answers `exists`;
//   Files folders: `files.list.v1 { path }`, which fails `not_found` for a folder that is gone.
// A thing that is gone is not opened (a layout leaves that pane out and says so); one in Trash says where to restore it; one
// kept in another workspace says which. Nothing is restored from Trash, moved or switched for the person. When a check cannot
// run (no such action, the app did not answer), the thing opens as it did before: nothing is fetched from the web or sent.
// Pure: the store (state/layoutRecallStore.ts `recallPresence`) passes the catalog and the invoke call.
import type { ActionInfo, Context, InvokeRequest, InvokeResponse } from "@mini/types";
import type { RecallEntry, RecallView } from "./layoutRecall";
import { titlePhrase } from "./recallMatch";

/** What a kept view points at: still there, gone, in Trash, kept in another workspace, or not checked. */
export type Presence = "there" | "gone" | "trash" | "elsewhere" | "unknown";

export interface PresenceDeps {
  actions: readonly ActionInfo[];
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  /** The context in front, where the thing would open. */
  context?: Context;
}

/** The most notes one list call returns (`notes.list.v1` clamps to 500); a note not among a full page is not known to be gone. */
export const NOTES_PAGE = 500;

type Check = { kind: "note"; id: string } | { kind: "file"; path: string } | { kind: "folder"; path: string };
const NOTE_LIST = "notes.list.v1";
const NOTE_TRASH = "notes.trash.list.v1";
const EDITOR_FILE = "editor.files.recent.v1";
const FILES_LIST = "files.list.v1";

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const lastPart = (appId: string) => appId.toLowerCase().split(".").pop() ?? "";
const readOnly = (actions: readonly ActionInfo[], appId: string, id: string) => actions.some((a) => a.id === id && a.appId === appId && a.sideEffect === "none");

/**
 * Could this view need a check? Read without the catalog, so a layout of only web pages, PDFs and apps opens at once, as
 * before. Only a note id, or a path in the Editor or Files, is ever checked.
 */
export function mayNeedCheck(v: Pick<RecallView, "appId" | "params">): boolean {
  if (str(v.params?.noteId)) return true;
  return !!str(v.params?.path) && (lastPart(v.appId) === "editor" || lastPart(v.appId) === "files");
}

/** The check a view gets with this catalog, or none (its app offers no read-only way to look it up). */
export function checkOf(v: Pick<RecallView, "appId" | "params">, actions: readonly ActionInfo[]): Check | undefined {
  const id = str(v.params?.noteId);
  if (id) return readOnly(actions, v.appId, NOTE_LIST) ? { kind: "note", id } : undefined;
  const path = str(v.params?.path);
  if (!path) return undefined;
  if (readOnly(actions, v.appId, EDITOR_FILE)) return { kind: "file", path };
  if (readOnly(actions, v.appId, FILES_LIST)) return { kind: "folder", path };
  return undefined;
}

type Rows = { id?: unknown; path?: unknown; exists?: unknown }[];
const rows = (v: unknown, key: string): Rows | undefined => {
  const a = v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;
  return Array.isArray(a) ? (a.filter((x) => x && typeof x === "object") as Rows) : undefined;
};

/**
 * Where each of `views` stands now, in the order given. `workspace` is the one the layout was recorded in: a thing that is
 * not found here but was kept in another workspace is "elsewhere", not "gone". Never rejects; a check that fails is "unknown".
 */
export async function recallPresence(views: readonly RecallView[], workspace: string, deps: PresenceDeps): Promise<Presence[]> {
  const ctx = deps.context;
  const here = ctx?.workspace ?? "";
  const ask = async (appId: string, action: string, input: Record<string, unknown>): Promise<InvokeResponse | undefined> => {
    if (!readOnly(deps.actions, appId, action)) return undefined;
    try { return await deps.invoke({ action, input, ...(ctx ? { context: ctx } : {}) }); } catch { return undefined; }
  };
  const output = (r: InvokeResponse | undefined) => (r?.status === "ok" ? r.output : undefined);
  // Notes: one list and one Trash list per Notes app, read only when one of its notes is asked about.
  const notes = new Map<string, Promise<{ live?: Set<string>; full: boolean; trash?: Set<string> }>>();
  const notesOf = (appId: string) => {
    let p = notes.get(appId);
    if (!p) {
      p = (async () => {
        const [l, t] = await Promise.all([ask(appId, NOTE_LIST, { limit: NOTES_PAGE }), ask(appId, NOTE_TRASH, { limit: NOTES_PAGE })]);
        const live = rows(output(l), "notes");
        const trash = rows(output(t), "notes");
        const ids = (r: Rows | undefined) => (r ? new Set(r.map((n) => n.id).filter((x): x is string => typeof x === "string")) : undefined);
        return { live: ids(live), full: (live?.length ?? 0) >= NOTES_PAGE, trash: ids(trash) };
      })();
      notes.set(appId, p);
    }
    return p;
  };
  const gone = (): Presence => (workspace !== here ? "elsewhere" : "gone");
  const one = async (v: RecallView): Promise<Presence> => {
    const c = checkOf(v, deps.actions);
    if (!c) return "unknown";
    if (c.kind === "note") {
      const n = await notesOf(v.appId);
      if (!n.live) return "unknown";
      if (n.live.has(c.id)) return "there";
      if (n.trash?.has(c.id)) return "trash";
      // Not among a full page of notes, or Trash could not be read: not known to be gone.
      return n.full || !n.trash ? "unknown" : gone();
    }
    if (c.kind === "file") {
      const f = rows(output(await ask(v.appId, EDITOR_FILE, { path: c.path })), "files")?.[0];
      if (!f || typeof f.exists !== "boolean") return "unknown";
      return f.exists ? "there" : gone();
    }
    const r = await ask(v.appId, FILES_LIST, { path: c.path });
    if (r?.status === "ok") return "there";
    return r?.status === "denied" && r.error?.code === "not_found" ? gone() : "unknown";
  };
  return Promise.all(views.map(one));
}

/** Is any of these something that keeps a view from opening? */
export const blocks = (p: Presence | undefined): boolean => p === "gone" || p === "trash" || p === "elsewhere";

const baseName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;
const nounOf = (v: RecallView): "note" | "file" | "folder" => (str(v.params?.noteId) ? "note" : lastPart(v.appId) === "files" ? "folder" : "file");
/** How a message names the thing: its kept title, else its file or folder name, else "that note". */
function nameOf(v: RecallView): { name: string; named: boolean } {
  if (v.title) return { name: titlePhrase(v.title), named: true };
  const path = str(v.params?.path);
  if (path) return { name: baseName(path), named: true };
  return { name: `that ${nounOf(v)}`, named: false };
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const inWorkspace = (e: Pick<RecallEntry, "workspaceName">) => (e.workspaceName ? `the ${e.workspaceName} workspace` : "another workspace");

/** The toast for one thing that can't be opened again ("Open again"), or null when it can. */
export function presenceMessage(v: RecallView, p: Presence, e: Pick<RecallEntry, "workspaceName">, appName: string): string | null {
  const { name, named } = nameOf(v);
  const what = named ? name : cap(name);
  if (p === "trash") return `${what} is in Trash in ${appName}. Restore it there to open it again.`;
  if (p === "elsewhere") return `${what} was kept in ${inWorkspace(e)}, not this one. Switch there to open it again.`;
  if (p === "gone") return `${what} is no longer there. ${nounOf(v) === "note" ? "It was deleted" : "It was moved or deleted"}, so Mini didn't open it.`;
  return null;
}

/** Why a pane was left out of a restored layout, in a few words: "budget.csv (moved or deleted)". */
export function leftOutPhrase(v: RecallView, p: Presence, e: Pick<RecallEntry, "workspaceName">): string {
  const { name } = nameOf(v);
  const why = p === "trash" ? "in Trash" : p === "elsewhere" ? `in ${inWorkspace(e)}` : nounOf(v) === "note" ? "deleted" : "moved or deleted";
  return `${name} (${why})`;
}

/** "a, b and c". */
export const listed = (xs: readonly string[]): string => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
