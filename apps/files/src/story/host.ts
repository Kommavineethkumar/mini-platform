// About this file (Labs): what it reads and writes through Mini. Notes are found with Notes' own search and changed with its own
// guarded update, only when the person presses "Update the link". Board answers for things of this app alone. No other app is read.
import { mini } from "@mini/sdk";
import { api, explain } from "../api";
import { TRASH_DIR } from "../core";
import { WORKSPACE } from "../policy";
import { TASK_LINK_VIEW } from "../toTask";
import type { LookIo, NoteFound, TaskFound } from "./look";
import type { MendIo } from "./mending";
import { ORIGIN_PREFIX, originKey, plain, readOrigin, type Origin } from "./origin";
import type { Go } from "./words";

const NOTES = "notes.search.v1", SAVE_NOTE = "notes.update.v1", TASKS = "teamboard.work.tasks.v1";
const rec = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec) : []);
const text = (v: unknown): string => (typeof v === "string" ? v : "");

let known: { at: number; ids: Promise<Set<string> | null> } | undefined;
/** An action nobody offers is a failed request in Mini's log, so the list is read first. One that cannot be read stops nothing. */
async function offered(action: string): Promise<boolean> {
  if (!known || Date.now() - known.at > 30_000) {
    known = { at: Date.now(), ids: mini.cap<unknown>("actions.invoke", "list", {}).then((r) => { const { actions } = rec(r); return Array.isArray(actions) ? new Set(list(actions).map((a) => text(a.id))) : null; }, () => null) };
  }
  const ids = await known.ids;
  return !ids || ids.has(action);
}

async function notes(query: string): Promise<NoteFound[] | null> {
  if (!await offered(NOTES)) return null;
  const answer = rec(await mini.call<unknown>(NOTES, { query, limit: 50 }));
  if (!Array.isArray(answer.notes)) throw new Error("Notes did not answer.");
  return list(answer.notes).flatMap((n) => (text(n.id) && typeof n.text === "string" ? [{ id: text(n.id), title: plain(n.title) || "Untitled note", text: n.text, updatedAt: typeof n.updatedAt === "number" ? n.updatedAt : 0 }] : []));
}

export const lookIo: LookIo = {
  list: (folder) => api.list(folder),
  text: (path) => mini.fs.read(`${WORKSPACE}/${path}`),
  piece: async (path, offset, length) => { const got = await mini.fs.read(`${WORKSPACE}/${path}`, { encoding: "base64", offset, length }); return { data: got.data, size: got.size }; },
  notes,
  async tasks(path): Promise<TaskFound[] | null> {
    if (!await offered(TASKS)) return null;
    const answer = rec(await mini.call<unknown>(TASKS, { back: { view: TASK_LINK_VIEW, params: { path } } }));
    if (!Array.isArray(answer.tasks)) throw new Error("Board did not answer.");
    return list(answer.tasks).flatMap((t) => (text(t.id) && plain(t.title) ? [{ id: text(t.id), title: plain(t.title), column: plain(t.column, 60), done: t.done === true }] : []));
  },
};

export const mendIo = (holdsDraft: (path: string) => boolean): MendIo => ({
  holdsDraft, words: explain,
  async readFile(path) {
    const got = await api.read(path, { trackRecent: false }), whole = got?.preview?.source ?? got?.preview?.content;
    if (typeof whole !== "string" || !got.revision || ["oversize", "binary"].includes(got.preview.kind)) throw new Error("Files could not read it.");
    return { text: whole, mark: got.revision };
  },
  async writeFile(path, next, mark) {
    const out = await api.write(path, next, mark);
    if (out?.path !== path || !out.revision) throw new Error("Files could not confirm the change. Check it before you try again.");
    return out.revision;
  },
  async readNote(id, word) {
    const note = (await notes(word))?.find((n) => n.id === id);
    return note ? { text: note.text, mark: String(note.updatedAt) } : null;
  },
  async writeNote(id, next, mark) {
    const at = rec(rec(await mini.call<unknown>(SAVE_NOTE, { id, text: next, expectedUpdatedAt: Number(mark) })).note).updatedAt;
    if (typeof at !== "number") throw new Error("Notes could not confirm the change.");
    return String(at);
  },
});

/** What is kept about `path`, and which files were made from it. */
export async function originsOf(path: string, workspace: string | undefined): Promise<{ origin: Origin | null; made: { path: string; at: number }[] }> {
  const rows = mini.kv.getPrefix ? (await mini.kv.getPrefix(ORIGIN_PREFIX, 2000, workspace)).flatMap((row) => readOrigin(row.value) ?? []) : [readOrigin(await mini.kv.get(originKey(path), workspace))].filter((row): row is Origin => !!row);
  return {
    origin: rows.find((row) => row.path === path) ?? null,
    made: rows.flatMap((row) => (row.at && row.path !== path && row.of?.includes(path) ? [{ path: row.path, at: row.at }] : [])).sort((a, b) => b.at - a.at),
  };
}

/** Where the file that was at `path` is now, when it got another name or place here. A later file of that name is not asked about: it is there. */
export async function nowAt(path: string, workspace: string | undefined): Promise<string | undefined> {
  if (!mini.kv.getPrefix) return undefined;
  const rows = (await mini.kv.getPrefix(ORIGIN_PREFIX, 2000, workspace)).flatMap((row) => readOrigin(row.value) ?? []).filter((row) => row.path !== path && !row.path.startsWith(`${TRASH_DIR}/`));
  const last = (row: Origin) => Math.max(0, ...(row.was ?? []).filter((w) => w.path === path).map((w) => w.until));
  for (const row of rows.filter(last).sort((a, b) => last(b) - last(a))) if ((await mini.fs.stat(`${WORKSPACE}/${row.path}`).catch(() => undefined))?.exists !== false) return row.path;
  return undefined;
}

/** Open what a line is about, in the app that has it. */
export function openPlace(go: Extract<Go, { kind: "page" | "note" | "task" }>): void {
  try {
    if (go.kind === "page") mini.ui.openView({ app: "dev.mini.browser", view: "main", params: { url: go.url } });
    else if (go.kind === "note") mini.ui.openView({ app: "dev.mini.notes", view: "main", params: { noteId: go.id, ...(go.line ? { line: go.line } : {}) } });
    else mini.ui.openView({ app: "dev.mini.teamboard", view: "main", params: { task: go.id } });
  } catch { mini.ui.toastError("Mini could not open it. Try again."); }
}
