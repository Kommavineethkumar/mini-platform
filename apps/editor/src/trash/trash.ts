// Move a file or folder to Trash from the Editor. The Files app does it (files.trash.v1), so nothing is deleted: the item waits
// in Files' Trash, and "Put back" on the line that says so brings it back with its tabs where they were. A file with edits not
// saved is refused, as Trash would hold the file without them. No host or view here but what is passed in.
import type { ClosedFile } from "../closed";
import { movedPath } from "../kinMoves";
import { basename, dirname } from "../paths";

export const TRASH = "files.trash.v1", RESTORE = "files.trash.restore.v1";
/** The button on the line that says what went to Trash; the shell sends it back as `toast.action`. */
export const PUT_BACK = "Put back";

export interface TrashView {
  call(action: string, input: unknown): Promise<unknown>;
  /** The open files that are `path` or in it, from the left. */
  open(path: string): string[];
  /** Whether what is typed in an open file is not saved. */
  unsaved(path: string): boolean;
  busy(): boolean;
  /** Close a file that has nothing unsaved; how it was, to bring it back so. */
  close(path: string): ClosedFile | undefined;
  reopen(file: ClosedFile): Promise<void>;
  front(): string | null;
  show(path: string): void;
  /** `path` left the folder, or came back. */
  changed(path: string, gone: boolean): void;
  /** Whether the workspace is still the one it began in. */
  live(): boolean;
  say(text: string, action?: string): void;
  problem(text: string): void;
  explain(e: unknown): string;
}

/** Whether `path` is `at` or inside it. */
export const inside = (path: string, at: string): boolean => movedPath(path, at, at) !== null;

/** The row the keyboard goes to once `path` has left the list: the next one in its folder, the one before it, or the folder. */
export function rowBeside(path: string, names: readonly string[]): string | null {
  const dir = dirname(path), i = names.indexOf(basename(path)), name = names[i + 1] ?? (i > 0 ? names[i - 1] : undefined);
  return name === undefined || i < 0 ? dir || null : dir ? `${dir}/${name}` : name;
}

export interface Trashed { id: string; from: string; name: string; files: ClosedFile[]; front: string | null }

export async function moveToTrash(path: string, v: TrashView): Promise<Trashed | null> {
  const name = basename(path);
  if (v.busy()) { v.say("The Editor is still saving. Try again in a moment."); return null; }
  const edited = v.open(path).find(v.unsaved);
  if (edited) { v.say(`${basename(edited)} has edits you haven’t saved. Save or close it first.`); return null; }
  let id: unknown;
  try { id = (await v.call(TRASH, { path }) as { item?: { id?: unknown } } | null)?.item?.id; }
  catch (e) { if (v.live()) v.problem(`Could not move ${name} to Trash: ${v.explain(e)}`); return null; }
  if (!v.live()) return null;
  const front = v.front(), files: ClosedFile[] = [];
  // From the right, so each knows its own place from the left. One typed in meanwhile stays open: saving it makes the file again.
  for (const p of v.open(path).reverse()) if (!v.unsaved(p)) { const f = v.close(p); if (f) files.unshift(f); }
  v.changed(path, true);
  if (typeof id !== "string") { v.say(`Moved ${name} to Trash`); return null; }
  v.say(`Moved ${name} to Trash`, PUT_BACK);
  return { id, from: path, name, files, front: front !== null && files.some((f) => f.path === front) ? front : null };
}

export async function putBack(t: Trashed, v: TrashView): Promise<void> {
  let to: unknown;
  try { to = (await v.call(RESTORE, { id: t.id }) as { path?: unknown } | null)?.path; }
  catch (e) { if (v.live()) v.problem(`Could not put ${t.name} back: ${v.explain(e)}`); return; }
  if (!v.live()) return;
  // Its name may have been taken meanwhile: Files keeps both, and this one comes back with a number.
  const at = typeof to === "string" ? to : t.from, now = (p: string) => movedPath(p, t.from, at) ?? p;
  v.changed(at, false);
  v.say(at === t.from ? `${t.name} is back` : `${t.name} is back as ${basename(at)}`);
  for (const f of t.files) { const path = now(f.path); await v.reopen({ ...f, path, name: basename(path) }); }
  if (t.front !== null && v.live()) v.show(now(t.front));
}
