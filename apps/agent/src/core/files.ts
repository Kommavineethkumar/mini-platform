// The files a run made (DC3): so that deleting the chat can remove them too. Only what the run created is ever removed:
// an action that replaced something that was already there is listed, never deleted.
import { pathName } from "@mini/kit/src/nativePath";
import type { ActionInfo, FileRecord } from "./types";

const MAX_FILES = 50;
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/** Actions that write a file at a path the caller names: the path must be checked before they run. */
export const PATH_WRITERS = new Set(["editor.write.v1"]);
/** Every action that writes one text file at a path the caller names: what was there is read first, so it can be put back. */
const TEXT_WRITERS = new Set([...PATH_WRITERS, "files.write.v1", "files.create.v1"]);

/** Whether a run keeps a copy of what this action replaces (core/snapshots.ts), so that going back can put it back. */
export const keepsCopy = (action: string): boolean => TEXT_WRITERS.has(action) || /^notes\.update\./.test(action) || action === "notes.create.v1";

/** The path a path-writing action will write, from its input. */
export function writePath(action: string, input: unknown): string | undefined {
  return TEXT_WRITERS.has(action) && isRecord(input) ? str(input.path) : undefined;
}

/**
 * The record for a successful action, or undefined when it did not make a file.
 * - `x.create.v1` with an `id` in its output makes a thing; it can be removed when the app has `x.delete.v1` taking an `id`.
 * - A path writer is recorded with `existed` from the check made before it ran (`undefined` counts as existing: never delete on doubt).
 */
export function fileRecord(action: Pick<ActionInfo, "id" | "appId" | "title">, input: unknown, output: unknown, actions: Pick<ActionInfo, "id" | "input">[], at: number, existed?: boolean): FileRecord | undefined {
  const out = isRecord(output) ? output : {};
  if (TEXT_WRITERS.has(action.id)) {
    const path = str(out.path) ?? writePath(action.id, input);
    if (!path) return undefined;
    const bytes = typeof out.bytes === "number" && Number.isSafeInteger(out.bytes) && out.bytes >= 0 ? out.bytes : undefined;
    return { action: action.id, app: action.appId, path, title: pathName(path) || path, ...(bytes !== undefined ? { bytes } : {}), existed: existed !== false, at };
  }
  // A table made in Tables is a new file of the workspace: a taken name got a number, so nothing was there before.
  if (action.id === "tables.create.v1") {
    const path = str(out.path);
    return path ? { action: action.id, app: action.appId, path, title: pathName(path) || path, existed: false, at } : undefined;
  }
  const m = /^(.+)\.create\.v1$/.exec(action.id);
  if (!m) return undefined;
  const nested = isRecord(out.note) ? out.note : isRecord(out.item) ? out.item : undefined;
  const id = str(out.id) ?? (nested ? str(nested.id) : undefined);
  if (!id) return undefined;
  const del = `${m[1]}.delete.v1`;
  const delAction = actions.find((a) => a.id === del);
  const props = isRecord(delAction?.input) && isRecord((delAction!.input as Record<string, unknown>).properties) ? (delAction!.input as { properties: Record<string, unknown> }).properties : {};
  const title = isRecord(input) ? str(input.text)?.split("\n")[0].slice(0, 60) ?? str(input.title) : undefined;
  return { action: action.id, app: action.appId, id, ...(title ? { title } : {}), existed: false, ...(delAction && "id" in props ? { deleteAction: del } : {}), at };
}

export function addFile(list: FileRecord[] | undefined, rec: FileRecord): FileRecord[] {
  const base = (list ?? []).filter((f) => !(f.app === rec.app && f.id === rec.id && f.path === rec.path));
  // A path replaced a second time keeps what the first write found: if it existed then, it exists.
  const prior = (list ?? []).find((f) => f.path && f.path === rec.path);
  return [...base, prior ? { ...rec, existed: prior.existed || rec.existed } : rec].slice(-MAX_FILES);
}

/** Which of a chat's files can be removed (made by the run, with a delete action), and which stay. */
export function splitFiles(files: FileRecord[]): { removable: FileRecord[]; kept: FileRecord[] } {
  const removable = files.filter((f) => !f.existed && f.deleteAction && f.id);
  return { removable, kept: files.filter((f) => !removable.includes(f)) };
}
